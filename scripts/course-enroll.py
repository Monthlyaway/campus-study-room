#!/usr/bin/env python3
"""Enroll only the existing classroom roster. Reads a private password via stdin."""
import argparse
import getpass
import re
import subprocess
import sys

import bcrypt

ROSTER = {
    'STUDENT': ('STUDENT','林同学'), 'STUDENT2': ('STUDENT2','沈同学'),
    'APPLICANT': ('ROOM_APPLICANT','宋同学'), 'DEPT-APPROVER': ('DEPT_APPROVER','陈老师'),
    'SPACE-APPROVER': ('SPACE_APPROVER','周老师'), 'DISPATCHER': ('PROPERTY_DISPATCHER','吴老师'),
    'REPAIRER': ('REPAIRER','王师傅'), 'PROPERTY-ADMIN': ('PROPERTY_ADMIN','唐老师'),
    'ROOM-ADMIN': ('ROOM_ADMIN','郑老师'), 'OPERATOR': ('OPERATOR','刘老师'),
    'ADMIN': ('SYSTEM_ADMIN','许老师'),
}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--container',required=True)
    parser.add_argument('--database',required=True)
    parser.add_argument('--activate',action='store_true')
    args=parser.parse_args()
    if not re.fullmatch('studyroom-(prod|local)-postgres-1',args.container):
        parser.error('Expected the classroom PostgreSQL container')
    if ((args.container=='studyroom-prod-postgres-1' and args.database!='studyroom') or
        (args.container=='studyroom-local-postgres-1' and not re.fullmatch('studyroom_qixue_[0-9]+',args.database))):
        parser.error('Invalid classroom database')
    def execute(sql):
        proc=subprocess.run(['docker','exec','-i',args.container,'psql','-XqAtv','ON_ERROR_STOP=1',
            '-U','studyroom_bootstrap','-d',args.database],input=sql,text=True,capture_output=True)
        if proc.returncode:
            # psql SQL diagnostics could contain password hashes.
            sys.exit('Enrollment transaction failed. Check migrations, roster and existing context.')
        return proc.stdout.strip()
    missing=execute("""select count(*) from session.business_context
        where business_time is null and to_regclass('core.course_device') is not null
        and not exists(select 1 from core.course_directory)""")
    if missing!='1':
        sys.exit('Not an uninitialized classroom database')
    codes=execute("select school_no from core.app_user where enabled and school_no like 'COURSE-%'").splitlines()
    if set(codes)!={'COURSE-'+key for key in ROSTER}:
        sys.exit('Unexpected course roster')
    if not args.activate:
        print('Ready. 11 existing classroom accounts. No writes.')
        return
    value=getpass.getpass() if sys.stdin.isatty() else sys.stdin.readline().rstrip('\r\n')
    if not 9<=len(value)<=64 or len(value.encode())>72:
        sys.exit('Invalid course password length')
    statements=['BEGIN;', "SET LOCAL lock_timeout='5s';", 'LOCK TABLE session.business_context IN EXCLUSIVE MODE;']
    for suffix,(role,name) in ROSTER.items():
        encoded=bcrypt.hashpw(value.encode(),bcrypt.gensalt(rounds=12)).decode()
        statements.append(f"""INSERT INTO core.course_directory(original_id,code,name,password_hash)
            SELECT id,'{role}','{name}','{{course}}{encoded}' FROM core.app_user WHERE school_no='COURSE-{suffix}' AND enabled;""")
    statements.extend(["UPDATE core.app_user SET auth_version=auth_version+1 WHERE id IN (SELECT original_id FROM core.course_directory);",
        "SELECT core.open_course('00000000-0000-0000-0000-000000000000',NULL,'enrollment');","COMMIT;"])
    execute('\n'.join(statements))
    print('Enrolled 11 course accounts. Confirm access using an approved browser.')
if __name__=='__main__':
    main()
