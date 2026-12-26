import { useState } from "react";
import {
  App,
  Button,
  Checkbox,
  Collapse,
  Input,
  Modal,
  Space,
  Table,
  Tabs,
  Tag,
} from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { history, useLocation } from "umi";
import { can, roleLabel, permissionLabel } from "../access";
import { useSession } from "../services/session";
import { items, query } from "../services/api";
import {
  PageHeading,
  Failure,
  useAction,
  useData,
} from "../components/business/common";
import type { Page, RecordData } from "../services/types";
import {
  PersonChoice,
  Preview,
  ScopeEditor,
  type Scope,
  scopePayload,
  suggested,
  useGrantSave,
  useGrantTarget,
  validScopes,
} from "./AdminAccess";

export function AuthorizationTabs({ active }: { active: string }) {
  const { user } = useSession();
  if (!can(user, "role:manage") || !can(user, "user:manage")) return null;
  return (
    <Tabs
      activeKey={active}
      onChange={(key) => history.push(key)}
      items={[
        { key: "/admin/users", label: "人员授权" },
        { key: "/admin/roles", label: "角色与范围" },
        { key: "/admin/users?preview=", label: "权限预览" },
      ]}
    />
  );
}

function group(code: string) {
  if (
    [
      "statistics:read",
      "reservation:read_scope",
      "violation:read_scope",
    ].includes(code)
  )
    return "使用统计";
  if (code.startsWith("room_application:")) return "教室申请与审批";
  if (code.startsWith("repair:")) return "报修与维修";
  if (code.startsWith("room:")) return "教室管理";
  if (code.startsWith("notification:")) return "通知";
  if (/^(seat|reservation|violation):/.test(code)) return "个人预约";
  return "系统管理";
}
const categories = [
  "使用统计",
  "个人预约",
  "教室申请与审批",
  "报修与维修",
  "教室管理",
  "通知",
  "系统管理",
];

function RoleEditor({
  role,
  person,
  onClose,
  onSaved,
}: {
  role?: RecordData;
  person?: RecordData;
  onClose: () => void;
  onSaved: (person?: RecordData) => void;
}) {
  const { user } = useSession();
  const { message } = App.useApp();
  const [code] = useState(
    () => "CUSTOM_" + crypto.randomUUID().replaceAll("-", "").toUpperCase()
  );
  const [name, setName] = useState(role?.name || (person ? "统计观察员" : ""));
  const [target, setTarget] = useState<RecordData | undefined>(person);
  const [valid, setValid] = useState(false);
  const [codes, setCodes] = useState<string[]>(
    role?.permissionCodes || (person ? ["statistics:read"] : [])
  );
  const [scopes, setScopes] = useState<Scope[]>([suggested(codes)]);
  const permissions = useData<Page<RecordData>>("/permissions");
  const departments = useData<Page<RecordData>>(
    !role ? "/departments?size=100" : null
  );
  const action = useGrantSave(onClose);
  const complete = validScopes(scopes) && !!codes.length;
  const ready =
    !permissions.error &&
    !!permissions.data &&
    !!name.trim() &&
    (role || !target || (complete && valid));
  const updateCodes = (next: string[]) => {
    action.changed();
    setValid(false);
    if (suggested(codes).scopeType !== suggested(next).scopeType)
      setScopes([suggested(next)]);
    setCodes(next);
  };
  const save = () => {
    const body = role
      ? {
          permissionCodes: codes,
          expectedVersion: role.version,
          expectedMemberCount: role.memberCount,
        }
      : {
          code,
          name: name.trim(),
          permissionCodes: codes,
          ...(target
            ? {
                assignment: {
                  userId: target.id,
                  expectedVersion: target.version,
                  scopes: scopes.map(scopePayload),
                },
              }
            : {}),
        };
    action.save(
      {
        path: role ? "/roles/" + role.id + "/permissions" : "/roles",
        method: role ? "PUT" : "POST",
        body,
      },
      () => {
        message.success(
          role ? "角色权限已保存" : target ? "已创建角色并授权" : "已创建角色"
        );
        onSaved(target);
      }
    );
  };
  const selectedCategories = categories.filter((g) =>
    codes.some((c) => group(c) === g)
  );
  const before: string[] = role?.permissionCodes || [];
  return (
    <Modal
      open
      width={1020}
      title={role ? "配置权限 · " + roleLabel(role) : "新建角色"}
      onCancel={action.close}
      onOk={save}
      confirmLoading={action.busy}
      okText={
        action.pending
          ? "重试原请求"
          : role
          ? "保存角色权限"
          : target
          ? "创建角色并授权"
          : "创建角色"
      }
      okButtonProps={{ disabled: !action.pending && (action.locked || !ready) }}
      cancelText="取消"
    >
      <Failure error={action.error || permissions.error || departments.error} />
      <div className="qx-draft" inert={action.locked || undefined}>
        <div className="qx-editor">
          {!role && (
            <label className="qx-field">
              角色名称
              <Input
                value={name}
                placeholder="例如，统计观察员"
                maxLength={100}
                onChange={(e) => {
                  action.changed();
                  setName(e.target.value);
                }}
              />
            </label>
          )}
          <h3>功能权限 · 已选 {codes.length} 项</h3>
          {permissions.data && (
            <Collapse
              defaultActiveKey={
                selectedCategories.length ? selectedCategories : ["使用统计"]
              }
              items={categories.map((key) => {
                const groupItems = items(permissions.data).filter(
                  (p) => group(p.code) === key
                );
                const count = groupItems.filter((p) =>
                  codes.includes(p.code)
                ).length;
                return {
                  key,
                  label: key,
                  extra: count ? <Tag color="green">{count} 项</Tag> : null,
                  children: (
                    <div className="qx-checks">
                      {groupItems.map((p) => (
                        <Checkbox
                          key={p.code}
                          checked={codes.includes(p.code)}
                          disabled={
                            role?.code === "SYSTEM_ADMIN" &&
                            ["role:manage", "user:manage"].includes(p.code)
                          }
                          onChange={(e) =>
                            updateCodes(
                              e.target.checked
                                ? [...codes, p.code]
                                : codes.filter((c) => c !== p.code)
                            )
                          }
                        >
                          {permissionLabel(p)}
                        </Checkbox>
                      ))}
                    </div>
                  ),
                };
              })}
            />
          )}
        </div>
        <div className="qx-editor">
          {role ? (
            <section className="qx-preview">
              <h3>影响 {role.memberCount} 人</h3>
              {!!role.memberCount && <p>保存后，关联人员需要重新登录。</p>}
              <div className="qx-changes">
                {codes
                  .filter((c) => !before.includes(c))
                  .map((c) => (
                    <Tag color="green" key={c}>
                      新增 {permissionLabel(c)}
                    </Tag>
                  ))}
                {before
                  .filter((c) => !codes.includes(c))
                  .map((c) => (
                    <Tag color="red" key={c}>
                      撤销 {permissionLabel(c)}
                    </Tag>
                  ))}
              </div>
              <h3>生效权限</h3>
              <div className="qx-checks">
                {codes.map((c) => (
                  <span key={c}>{permissionLabel(c)}</span>
                ))}
              </div>
            </section>
          ) : (
            <>
              {can(user, "user:manage") && (
                <>
                  <h3>同时授权给</h3>
                  <PersonChoice
                    value={target}
                    clear
                    onChange={(person) => {
                      action.changed();
                      setValid(false);
                      setTarget(person);
                    }}
                  />
                </>
              )}
              {target && (
                <>
                  <h3>{target.displayName} 的负责范围</h3>
                  {!codes.length ? (
                    "请选择功能权限"
                  ) : (
                    <ScopeEditor
                      codes={codes}
                      scopes={scopes}
                      departments={items(departments.data)}
                      change={(next) => {
                        action.changed();
                        setValid(false);
                        setScopes(next);
                      }}
                    />
                  )}
                  {complete && (
                    <Preview
                      target={target}
                      primary={scopes.find((s) => s.roomId)}
                      onValid={setValid}
                      draft={{
                        permissionCodes: codes,
                        scopes: scopes.map(scopePayload),
                      }}
                    />
                  )}
                </>
              )}
              {!target && (
                <section className="qx-preview">
                  <h3>保存前预览 · 影响 0 人</h3>
                  <div className="qx-checks">
                    {codes.map((c) => (
                      <span key={c}>{permissionLabel(c)}</span>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function Roles() {
  const { user } = useSession();
  const roles = useData<Page<RecordData>>("/roles");
  const grant = useGrantTarget();
  const location = useLocation();
  const assigning =
    !!grant &&
    can(user, "user:manage") &&
    new URLSearchParams(location.search).has("grant");
  const people = useData<Page<RecordData>>(
    assigning ? "/users?" + query({ q: grant, size: 20 }) : null
  );
  const person = items<RecordData>(people.data).find((r) => r.id === grant);
  const [open, setOpen] = useState<{ role?: RecordData }>();
  const action = useAction(roles.reload);
  const close = () => {
    setOpen(undefined);
    if (assigning) history.replace("/admin/roles");
    roles.reload();
  };
  return (
    <>
      <PageHeading
        eyebrow=""
        title="角色与职责"
        description=""
        action={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setOpen({})}
          >
            新建角色
          </Button>
        }
      />
      <AuthorizationTabs active="/admin/roles" />
      <Failure
        error={roles.error || people.error}
        onRetry={() => {
          roles.reload();
          people.reload();
        }}
      />
      <div className="panel table-panel qx-grid">
        <Table
          rowKey="id"
          loading={roles.loading}
          dataSource={items<RecordData>(roles.data)}
          pagination={{
            pageSize: 12,
            hideOnSinglePage: true,
            showSizeChanger: false,
          }}
          columns={[
            {
              title: "角色",
              render: (_, r) => <strong>{roleLabel(r)}</strong>,
            },
            {
              title: "业务",
              responsive: ["md"],
              render: (_, r) =>
                [...new Set<string>(r.permissionCodes.map(group))].join("、") ||
                "未分配",
            },
            {
              title: "权限",
              responsive: ["sm"],
              render: (_, r) => r.permissionCodes.length + " 项",
            },
            { title: "人员", render: (_, r) => r.memberCount + " 人" },
            {
              title: "操作",
              render: (_, r) => (
                <Space wrap>
                  <Button onClick={() => setOpen({ role: r })}>配置权限</Button>
                  <Button
                    type="text"
                    danger
                    disabled={r.code === "SYSTEM_ADMIN" || !!r.memberCount}
                    onClick={() =>
                      action.open({
                        title: "停用角色",
                        path: "/roles/" + r.id,
                        method: "DELETE",
                        body: { expectedVersion: r.version },
                        danger: true,
                        description: <p>确认停用 “{roleLabel(r)}”？</p>,
                      })
                    }
                  >
                    停用
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </div>
      {(open || person) && (
        <RoleEditor
          role={open?.role}
          person={person}
          onClose={close}
          onSaved={(target) => {
            if (target) history.replace("/admin/users?preview=" + target.id);
            else close();
          }}
        />
      )}
      {action.dialog}
    </>
  );
}
