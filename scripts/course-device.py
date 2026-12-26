#!/usr/bin/env python3
"""Manage classroom browser grants over SSH on the PostgreSQL Docker host."""

import argparse
import re
import subprocess
import sys
import uuid


def request_code(value):
    if not re.fullmatch(r"[0-9A-Fa-f]{10}", value):
        raise argparse.ArgumentTypeError("请输入浏览器显示的 10 位申请码")
    return value.upper()


def duration(value):
    hours = int(value)
    if not 1 <= hours <= 720:
        raise argparse.ArgumentTypeError("有效期须为 1 至 720 小时")
    return hours


def container_name(value):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]*", value):
        raise argparse.ArgumentTypeError("无效的容器名")
    return value


def database_name(value):
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]{0,62}", value):
        raise argparse.ArgumentTypeError("无效的数据库名")
    return value


def parse_args():
    parser = argparse.ArgumentParser(description="在 SSH 主机管理课程浏览器授权。授权前请当面核对申请码。")
    parser.add_argument("--container", type=container_name, default="studyroom-prod-postgres-1")
    parser.add_argument("--database", type=database_name, help="测试数据库名，默认使用容器默认库")
    commands = parser.add_subparsers(dest="command", required=True)
    approve = commands.add_parser("approve", help="批准浏览器显示的申请码")
    approve.add_argument("code", type=request_code)
    approve.add_argument("--hours", type=duration, default=8, help="有效小时数，默认 8，最长 720")
    commands.add_parser("list", help="仅显示有效授权的设备 ID 和到期时间")
    revoke = commands.add_parser("revoke", help="立即撤销设备授权")
    revoke.add_argument("device", type=uuid.UUID)
    return parser.parse_args()


def sql(args):
    # Request codes, UUIDs and durations are restricted to canonical literals
    # before entering SQL. Neither the browser credential nor its hash is read.
    guard = """
BEGIN;
SET LOCAL TIME ZONE 'Asia/Shanghai';
SET LOCAL statement_timeout = '10s';
DO $$
BEGIN
  PERFORM 1 FROM session.business_context WHERE singleton AND business_time IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'course mode is disabled'; END IF;
END $$;
"""
    if args.command == "approve":
        operation = f"""
UPDATE core.course_device
   SET approved_at = statement_timestamp(),
       expires_at = statement_timestamp() + {args.hours} * interval '1 hour'
 WHERE request_code = '{args.code}' AND approved_at IS NULL AND revoked_at IS NULL
   AND requested_at > statement_timestamp() - interval '10 minutes'
 RETURNING id, expires_at;
"""
    elif args.command == "revoke":
        operation = f"""
UPDATE core.course_device SET revoked_at = statement_timestamp()
 WHERE id = '{args.device}' AND approved_at IS NOT NULL AND revoked_at IS NULL
 RETURNING id, revoked_at;
"""
    else:
        operation = """
SELECT id, expires_at FROM core.course_device
 WHERE revoked_at IS NULL AND expires_at > statement_timestamp()
 ORDER BY expires_at;
"""
    return guard + operation + "COMMIT;\n"


def main():
    args = parse_args()
    command = [
        "docker", "exec", "-i", args.container, "sh", "-c",
        'exec psql -U "$POSTGRES_USER" -d "${1:-$POSTGRES_DB}" -XqAtv ON_ERROR_STOP=1',
        "course-device", args.database or "",
    ]
    try:
        result = subprocess.run(command, input=sql(args), capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        print("无法完成操作，请检查 Docker 和数据库服务，并用 list 核对授权状态。", file=sys.stderr)
        return 1
    if result.returncode:
        print("操作失败，请核对 PostgreSQL 容器、迁移和课程模式。", file=sys.stderr)
        return 1
    rows = result.stdout.strip()
    if not rows and args.command != "list":
        print("未找到有效申请或授权，请核对申请码、设备 ID 和有效期。", file=sys.stderr)
        return 2
    print(rows or "暂无有效授权")
    return 0


if __name__ == "__main__":
    sys.exit(main())
