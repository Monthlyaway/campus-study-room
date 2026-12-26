import { useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Modal,
  Pagination,
  Select,
  Space,
  Tag,
} from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { history, useLocation } from "umi";
import { api, ApiError, items, query } from "../services/api";
import { roleLabel, permissionLabel } from "../access";
import { Failure, useData } from "../components/business/common";
import { useCourse } from "../course";
import type { Page, RecordData } from "../services/types";
import "../admin.css";

export type Scope = {
  scopeType: string;
  roomId?: string;
  departmentId?: string;
  roomName?: string;
  departmentName?: string;
};
type Binding = { roleId: string; scopes: Scope[] };
type Role = RecordData & { permissionCodes: string[] };
const labels: Record<string, string> = {
  SELF: "仅本人",
  ROOM: "指定教室",
  DEPARTMENT: "指定院系",
  SHARED: "共享教室",
  ALL: "全校",
};
const globalCodes = ["user:manage", "role:manage", "config:manage"];
const departmentCode = "room_application:review_dept";
const scopedCodes = [
  "statistics:read",
  "reservation:read_scope",
  "violation:read_scope",
  "repair:assign",
  "repair:read_scope",
  "repair:cancel_scope",
  "repair:accept_scope",
  "repair:retry_sync",
  "room:manage",
  "room:display_code",
  "room_application:review_space",
  "room_application:cancel_scope",
  "notification:manage",
  "audit:read",
];
export const scopeLabel = (s: Scope) =>
  s.roomName || s.departmentName || labels[s.scopeType] || "未指定";
export const scopePayload = (s: Scope) => ({
  scopeType: s.scopeType,
  ...(s.scopeType === "ROOM"
    ? { roomId: s.roomId }
    : s.scopeType === "DEPARTMENT"
    ? { departmentId: s.departmentId }
    : {}),
});
const scopeKinds = (codes: string[]) => {
  if (codes.some((c) => scopedCodes.includes(c)))
    return ["ROOM", "DEPARTMENT", "SHARED", "ALL"];
  if (codes.includes(departmentCode)) return ["DEPARTMENT", "ALL"];
  return codes.some((c) => globalCodes.includes(c)) ? ["ALL"] : ["SELF"];
};
export const suggested = (codes: string[]): Scope => {
  const first = scopeKinds(codes)[0];
  return { scopeType: first === "ALL" ? "" : first };
};
export const validScopes = (scopes: Scope[]) =>
  scopes.length > 0 &&
  scopes.every(
    (s) =>
      s.scopeType &&
      (s.scopeType !== "ROOM" || s.roomId) &&
      (s.scopeType !== "DEPARTMENT" || s.departmentId)
  );

export function useGrantTarget() {
  const { people } = useCourse();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const key = params.get("grant") || params.get("preview");
  return (
    (key === "STUDENT" ? people.find((p) => p.code === key)?.id : key) || ""
  );
}

export function PersonChoice({
  value,
  onChange,
  clear,
}: {
  value?: RecordData;
  onChange: (person?: RecordData) => void;
  clear?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const users = useData<Page<RecordData>>(
    "/users?" + query({ q: term, page, size: 20 })
  );
  const records = items<RecordData>(users.data);
  const choices = records.map((r) => ({
    label: r.displayName + " · " + r.username,
    value: r.id,
  }));
  if (value && !choices.some((o) => o.value === value.id))
    choices.unshift({
      value: value.id,
      label: value.displayName + " · " + value.username,
    });
  return (
    <>
      <Select
        aria-label="选择人员"
        placeholder="搜索姓名或账号"
        value={value?.id}
        allowClear={clear}
        loading={users.loading}
        options={choices}
        virtual={false}
        onChange={(id) =>
          onChange(
            records.find((r) => r.id === id) ||
              (value?.id === id ? value : undefined)
          )
        }
        showSearch={{
          filterOption: false,
          onSearch: (next) => {
            setTerm(next);
            setPage(1);
          },
        }}
        popupRender={(menu) => (
          <>
            {menu}
            <Pagination
              simple
              current={page}
              total={users.data?.total || 0}
              pageSize={20}
              onChange={setPage}
              showSizeChanger={false}
              hideOnSinglePage
            />
          </>
        )}
      />
      <Failure error={users.error} onRetry={users.reload} />
    </>
  );
}

function RoomChoice({
  value,
  onChange,
}: {
  value: Scope;
  onChange: (scope: Scope) => void;
}) {
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const rooms = useData<Page<RecordData>>(
    "/role-scope-rooms?" + query({ q: term, page, size: 20 })
  );
  const options = items(rooms.data).map((r) => ({
    value: r.id,
    label: r.name + " · " + r.buildingName + (r.enabled ? "" : "（已停用）"),
  }));
  if (value.roomId && !options.some((o) => o.value === value.roomId))
    options.unshift({
      value: value.roomId,
      label: value.roomName || "已选教室",
    });
  return (
    <>
      <Select
        aria-label="选择教室"
        placeholder="搜索教室"
        virtual={false}
        value={value.roomId}
        options={options}
        loading={rooms.loading}
        onChange={(roomId) =>
          onChange({
            scopeType: "ROOM",
            roomId,
            roomName: options.find((o) => o.value === roomId)?.label,
          })
        }
        showSearch={{
          filterOption: false,
          onSearch: (next) => {
            setTerm(next);
            setPage(1);
          },
        }}
        popupRender={(menu) => (
          <>
            {menu}
            <Pagination
              simple
              current={page}
              total={rooms.data?.total || 0}
              pageSize={20}
              onChange={setPage}
              showSizeChanger={false}
              hideOnSinglePage
            />
          </>
        )}
      />
      <Failure error={rooms.error} onRetry={rooms.reload} />
    </>
  );
}

export function ScopeEditor({
  codes,
  departments,
  scopes,
  change,
}: {
  codes: string[];
  departments: RecordData[];
  scopes: Scope[];
  change: (next: Scope[]) => void;
}) {
  const kinds = scopeKinds(codes);
  const dept = codes.includes(departmentCode) && !kinds.includes("ROOM");
  const simple =
    kinds[0] === "SELF" &&
    scopes.length === 1 &&
    scopes[0].scopeType === "SELF";
  if (simple) return <Tag color="green">仅本人</Tag>;
  const changeOne = (i: number, next: Scope) =>
    change(scopes.map((s, n) => (n === i ? next : s)));
  return (
    <div className="qx-ranges">
      {codes.some((c) => globalCodes.includes(c)) && (
        <Alert
          type="warning"
          showIcon
          title="账号、角色和系统参数管理权限对全校生效"
        />
      )}
      {scopes.map((s, i) => {
        const options = Array.from(
          new Set([...kinds, ...(s.scopeType ? [s.scopeType] : [])])
        );
        return (
          <div key={i} className="qx-range">
            <Select
              value={s.scopeType || undefined}
              aria-label="授权范围"
              placeholder="选择范围"
              options={options.map((value) => ({
                value,
                label:
                  dept && value === "DEPARTMENT" ? "申请人院系" : labels[value],
              }))}
              onChange={(scopeType) => changeOne(i, { scopeType })}
            />
            {s.scopeType === "ROOM" && (
              <RoomChoice value={s} onChange={(next) => changeOne(i, next)} />
            )}
            {s.scopeType === "DEPARTMENT" && (
              <Select
                aria-label="选择院系"
                placeholder="选择院系"
                value={
                  s.departmentId &&
                  (departments.some((d) => d.id === s.departmentId)
                    ? s.departmentId
                    : {
                        value: s.departmentId,
                        label: s.departmentName || "已选院系",
                      })
                }
                showSearch={{ optionFilterProp: "label" }}
                options={departments.map((d) => ({
                  value: d.id,
                  label: d.name,
                }))}
                onChange={(id: any) =>
                  changeOne(i, {
                    scopeType: "DEPARTMENT",
                    departmentId: id,
                    departmentName: departments.find((d) => d.id === id)?.name,
                  })
                }
              />
            )}
            {scopes.length > 1 && (
              <Button
                type="text"
                danger
                aria-label="移除范围"
                icon={<DeleteOutlined />}
                onClick={() => change(scopes.filter((_, n) => n !== i))}
              />
            )}
          </div>
        );
      })}
      {(!scopes.length ||
        (kinds.length > 1 && !scopes.some((s) => s.scopeType === "ALL"))) && (
        <Button
          type="link"
          icon={<PlusOutlined />}
          onClick={() => change([...scopes, suggested(codes)])}
        >
          添加范围
        </Button>
      )}
    </div>
  );
}

// Retain the original key AND body after transport failures, even if other data reloads.
type Command = { path: string; method: string; body: unknown };
export function useGrantSave(onClose: () => void) {
  const [pending, setPending] = useState<{
    request: Command;
    key: string;
    at: number;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const [dirty, setDirty] = useState(false);
  const { modal } = App.useApp();
  const conflict =
    error instanceof ApiError &&
    error.status === 409 &&
    error.code === "VERSION_CONFLICT";
  useEffect(() => {
    if (!dirty && !pending) return;
    const leave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty, pending]);
  const close = () => {
    if (busy) return;
    if (!pending && !dirty) return onClose();
    modal.confirm({
      title: pending
        ? "保存结果尚未确认，关闭后请刷新核对。"
        : "放弃未保存的更改？",
      okText: "关闭",
      cancelText: "返回",
      onOk: onClose,
    });
  };
  const save = async (request: Command, done: (result: RecordData) => void) => {
    if (busy || conflict) return;
    const sending = pending || {
      request,
      key: crypto.randomUUID(),
      at: Date.now(),
    };
    if (Date.now() - sending.at >= 86400000)
      return setError(new Error("原请求已过期，请关闭并刷新核对授权。"));
    setBusy(true);
    setError(undefined);
    try {
      const result = await api(sending.request.path, {
        ...sending.request,
        key: sending.key,
      });
      setPending(undefined);
      setDirty(false);
      done(result);
    } catch (e) {
      setPending(e instanceof ApiError && e.status === 0 ? sending : undefined);
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    locked: busy || !!pending || conflict,
    pending,
    error,
    save,
    close,
    changed: () => {
      setError(undefined);
      setDirty(true);
    },
  };
}

type Preview = {
  enabled: boolean;
  permissionCodes: string[];
  rooms: { roomId: string; permissionCodes: string[] }[];
};
type PreviewProps = {
  target: RecordData;
  draft?: object;
  primary?: Scope;
  onValid?: (valid: boolean) => void;
  verify?: boolean;
};

export function Preview({
  target,
  draft,
  primary,
  onValid,
  verify,
}: PreviewProps) {
  const directory = useData<Page<RecordData>>("/role-scope-rooms?size=100");
  const [picked, setPicked] = useState<Scope>();
  const [other, setOther] = useState<Scope>();
  const [result, setResult] = useState<{
    key: string;
    data?: Preview;
    error?: Error;
  }>();
  const { active, people, switchTo } = useCourse();
  const persona = active && people.find((p) => p.id === target.id);
  const choices = items<RecordData>(directory.data).filter((r) => r.enabled);
  const named = (r?: RecordData): Scope | undefined =>
    r && { scopeType: "ROOM", roomId: r.id, roomName: r.name };
  const first = picked || primary || named(choices[0]);
  const second =
    (other?.roomId !== first?.roomId && other) ||
    named(choices.find((r) => r.id !== first?.roomId));
  const list = [first, second].filter((v): v is Scope => !!v?.roomId);
  const body = JSON.stringify({
    expectedVersion: target.version,
    roomIds: list.map((s) => s.roomId),
    ...draft,
  });
  const path = "/users/" + target.id + "/role-preview";
  const key = path + body;
  const current = result?.key === key ? result : undefined;
  useEffect(() => {
    onValid?.(false);
    if (!directory.data) return;
    let mounted = true;
    const timer = window.setTimeout(() => {
      api<Preview>(path, { method: "POST", body: JSON.parse(body) })
        .then((data) => {
          if (mounted) {
            setResult({ key, data });
            onValid?.(true);
          }
        })
        .catch((error) => {
          if (mounted) setResult({ key, error });
        });
    }, 120);
    return () => {
      mounted = false;
      window.clearTimeout(timer);
    };
  }, [key, directory.data]);
  const checks = current?.data;
  const rows = [
    "statistics:read",
    "reservation:read_scope",
    "repair:assign",
    ...scopedCodes.filter(
      (c) =>
        ![
          "statistics:read",
          "reservation:read_scope",
          "repair:assign",
        ].includes(c) && checks?.permissionCodes.includes(c)
    ),
  ];
  const applied = checks?.permissionCodes.includes("room_application:create");
  return (
    <section className="qx-preview">
      <h3>{verify ? "实际权限" : "保存前预览"}</h3>
      <Failure
        error={directory.error || current?.error}
        onRetry={directory.reload}
      />
      {!checks && !directory.error && !current?.error && (
        <span role="status">核对权限中…</span>
      )}
      {checks && !checks.enabled && <Alert type="warning" title="账号已停用" />}
      {checks && (
        <div className="qx-decision">
          <span>申请整间教室</span>
          <Verdict allow={!!applied} />
        </div>
      )}
      {checks &&
        list.map((s, i) => {
          const allowed =
            checks.rooms.find((c) => c.roomId === s.roomId)?.permissionCodes ||
            [];
          return (
            <div className="qx-room-check" key={i}>
              {verify ? (
                <RoomChoice
                  value={s}
                  onChange={(next) =>
                    i === 0 ? setPicked(next) : setOther(next)
                  }
                />
              ) : (
                <strong>{s.roomName}</strong>
              )}
              {rows.map((code) => (
                <div key={code} className="qx-decision">
                  <span>{permissionLabel(code)}</span>
                  <Verdict allow={allowed.includes(code)} />
                </div>
              ))}
              {verify &&
                persona &&
                checks.permissionCodes.includes("statistics:read") && (
                  <Button
                    block
                    type={
                      allowed.includes("statistics:read")
                        ? "primary"
                        : "default"
                    }
                    onClick={() =>
                      switchTo(
                        persona.code,
                        "/admin/statistics?roomId=" + s.roomId
                      )
                    }
                  >
                    {allowed.includes("statistics:read") ? "查看" : "尝试查看"}
                    {s.roomName}统计
                  </Button>
                )}
            </div>
          );
        })}
      {checks && verify && (
        <details>
          <summary>全部功能权限（{checks.permissionCodes.length}）</summary>
          <Space wrap>
            {checks.permissionCodes.map((code) => (
              <Tag key={code}>{permissionLabel(code)}</Tag>
            ))}
          </Space>
        </details>
      )}
    </section>
  );
}

function Verdict({ allow }: { allow: boolean }) {
  return (
    <span className={allow ? "qx-allow" : "qx-deny"}>
      {allow ? "允许" : "拒绝"}
    </span>
  );
}

export function RoleList({
  person,
  roles,
}: {
  person: RecordData;
  roles: RecordData[];
}) {
  const grants: Binding[] = person.roleBindings || [];
  return (
    <div className="qx-bound">
      {grants.length
        ? grants.map((g) => (
            <div key={g.roleId}>
              <strong>
                {roleLabel(roles.find((r) => r.id === g.roleId)) ||
                  "未启用角色"}
              </strong>
              <span>{g.scopes.map(scopeLabel).join("、") || "未指定"}</span>
            </div>
          ))
        : "未授权"}
    </div>
  );
}

export function studentQualification(person: RecordData, roles: RecordData[]) {
  const grants: Binding[] = person.roleBindings || [];
  const held = roles.filter((r) => grants.some((g) => g.roleId === r.id));
  const role = roles.find((r) => r.code === "ROOM_APPLICANT");
  // The shortcut is only safe while this mutable role has exactly the applicant capabilities.
  if (
    !role ||
    !held.some((r) => r.code === "STUDENT") ||
    !role.permissionCodes.includes("room_application:create") ||
    !role.permissionCodes.every((c: string) =>
      [
        "room_application:create",
        "room_application:read_own",
        "room_application:cancel_own",
      ].includes(c)
    )
  )
    return;
  if (
    held.some(
      (r) =>
        r.permissionCodes.includes("room_application:create") &&
        r.id !== role.id
    )
  )
    return;
  return { role, has: held.includes(role) };
}

export function AccessEditor({
  target,
  roles,
  departments,
  onClose,
  onSaved,
  quick,
}: {
  target: RecordData;
  roles: RecordData[];
  departments: RecordData[];
  onClose: () => void;
  onSaved: (canApply: boolean) => void;
  quick?: boolean;
}) {
  const original: Binding[] = target.roleBindings || [];
  const qualification = studentQualification(target, roles);
  const [bindings, setBindings] = useState<Binding[]>(() => {
    if (!quick || !qualification) return original;
    if (qualification.has)
      return original.filter((g) => g.roleId !== qualification.role.id);
    return [
      ...original,
      { roleId: qualification.role.id, scopes: [{ scopeType: "SELF" }] },
    ];
  });
  const [valid, setValid] = useState(false);
  const action = useGrantSave(onClose);
  const { message } = App.useApp();
  const lookup = (id: string) =>
    roles.find((r) => r.id === id) as Role | undefined;
  const update = (next: Binding[]) => {
    action.changed();
    setValid(false);
    setBindings(next);
  };
  const edit = (i: number, value: Binding) =>
    update(bindings.map((g, n) => (n === i ? value : g)));
  const complete = bindings.every(
    (g) => lookup(g.roleId) && validScopes(g.scopes)
  );
  const body = {
    expectedVersion: target.version,
    bindings: bindings.map((g) => ({
      roleId: g.roleId,
      roleVersion: lookup(g.roleId)?.version,
      scopes: g.scopes.map(scopePayload),
    })),
  };
  const grants = bindings.map((b) => lookup(b.roleId));
  const primary = bindings.flatMap((b) => b.scopes).find((s) => s.roomId);
  const added = grants.filter(
    (role) => role && !original.some((g) => g.roleId === role.id)
  );
  const removed = original.filter(
    (g) => !bindings.some((b) => b.roleId === g.roleId)
  );
  const save = () =>
    action.save(
      { path: "/users/" + target.id + "/role-bindings", method: "PUT", body },
      () => {
        message.success("已保存授权");
        onSaved(
          grants.some(
            (r) => !!r?.permissionCodes.includes("room_application:create")
          )
        );
      }
    );
  return (
    <Modal
      open
      width={960}
      title={"设置职责 · " + target.displayName}
      onCancel={action.close}
      onOk={save}
      confirmLoading={action.busy}
      cancelText="返回账号列表"
      okText={action.pending ? "重试原请求" : "保存授权"}
      okButtonProps={{
        disabled: !action.pending && (!complete || !valid || action.locked),
      }}
    >
      <Failure error={action.error} />
      <div className="qx-draft">
        <div className="qx-editor" inert={action.locked || undefined}>
          <h3>能做什么</h3>
          {bindings.map((g, i) => {
            const role = grants[i];
            return (
              <section className="qx-grant" key={i}>
                <div className="qx-line">
                  <Select
                    aria-label={"第 " + (i + 1) + " 项职责"}
                    placeholder="选择职责"
                    value={role?.id}
                    showSearch={{ optionFilterProp: "label" }}
                    options={roles.map((r) => ({
                      value: r.id,
                      label: roleLabel(r),
                      disabled:
                        (r.code === "STUDENT" && !target.schoolNo) ||
                        bindings.some((b, n) => i !== n && r.id === b.roleId),
                    }))}
                    onChange={(roleId) =>
                      edit(i, {
                        roleId,
                        scopes: [
                          suggested(lookup(roleId)?.permissionCodes || []),
                        ],
                      })
                    }
                  />
                  <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    aria-label={"移除第 " + (i + 1) + " 项职责"}
                    onClick={() => update(bindings.filter((_, n) => n !== i))}
                  >
                    移除
                  </Button>
                </div>
                {role && (
                  <>
                    <strong>负责哪些对象</strong>
                    <ScopeEditor
                      codes={role.permissionCodes}
                      departments={departments}
                      scopes={g.scopes}
                      change={(scopes) => edit(i, { ...g, scopes })}
                    />
                    <details>
                      <summary>
                        包含 {role.permissionCodes.length} 项权限
                      </summary>
                      <Space wrap>
                        {role.permissionCodes.map((c) => (
                          <Tag key={c}>{permissionLabel(c)}</Tag>
                        ))}
                      </Space>
                    </details>
                  </>
                )}
              </section>
            );
          })}
          <Button
            block
            type="dashed"
            icon={<PlusOutlined />}
            disabled={!complete}
            onClick={() => update([...bindings, { roleId: "", scopes: [] }])}
          >
            添加职责
          </Button>
          {qualification &&
            !bindings.some((g) => g.roleId === qualification.role.id) &&
            !qualification.has && (
              <Button
                block
                type="primary"
                onClick={() =>
                  update([
                    ...bindings,
                    {
                      roleId: qualification.role.id,
                      scopes: [{ scopeType: "SELF" }],
                    },
                  ])
                }
              >
                开通整室申请资格
              </Button>
            )}
          <div className="qx-changes">
            {added.map((r) => (
              <Tag color="green" key={r?.id}>
                新增 {roleLabel(r)}
              </Tag>
            ))}
            {removed.map((g) => (
              <Tag color="red" key={g.roleId}>
                撤销 {roleLabel(lookup(g.roleId))}
              </Tag>
            ))}
            {bindings.map((g) => {
              const before = original.find((b) => b.roleId === g.roleId);
              if (
                !before ||
                JSON.stringify(before.scopes.map(scopePayload)) ===
                  JSON.stringify(g.scopes.map(scopePayload))
              )
                return null;
              return (
                <div key={g.roleId}>
                  {roleLabel(lookup(g.roleId))} ·{" "}
                  {before.scopes.map(scopeLabel).join("、") || "未指定"}
                  {" → "}
                  {g.scopes.map(scopeLabel).join("、")}
                </div>
              );
            })}
          </div>
        </div>
        {complete ? (
          <Preview
            target={target}
            draft={body}
            primary={primary}
            onValid={setValid}
          />
        ) : (
          <Alert type="warning" title="请选择职责并补全负责范围" showIcon />
        )}
      </div>
    </Modal>
  );
}

export function PreviewPane({
  people,
  roles,
  edit,
}: {
  people: RecordData[];
  roles: RecordData[];
  edit: (p: RecordData) => void;
}) {
  const targetId = useGrantTarget();
  const target =
    people.find((p) => p.id === targetId) ||
    (!targetId ? people[0] : undefined);
  const bindings: Binding[] = target?.roleBindings || [];
  const primary = bindings
    .filter((b) =>
      roles
        .find((r) => r.id === b.roleId)
        ?.permissionCodes.includes("statistics:read")
    )
    .flatMap((b) => b.scopes)
    .find((s) => s.roomId);
  return (
    <div className="qx-draft qx-overview">
      <section className="panel qx-editor">
        <h3>授权人员</h3>
        <PersonChoice
          value={target}
          onChange={(r) => r && history.push("/admin/users?preview=" + r.id)}
        />
        {target && (
          <>
            <RoleList person={target} roles={roles} />
            <Button onClick={() => edit(target)}>调整或撤销授权</Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => history.push("/admin/roles?grant=" + target.id)}
            >
              新建角色并授权
            </Button>
          </>
        )}
      </section>
      {target && (
        <Preview key={target.id} target={target} primary={primary} verify />
      )}
    </div>
  );
}
