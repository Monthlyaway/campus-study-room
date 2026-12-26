import { useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Dropdown,
  Popover,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
} from "antd";
import {
  DeleteOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
  MoreOutlined,
} from "@ant-design/icons";
import { ApiError, api, items, query } from "../services/api";
import {
  AccessEditor,
  RoleList,
  PreviewPane,
  studentQualification,
  useGrantTarget,
} from "./AdminAccess";
import { AuthorizationTabs } from "./AdminRoles";
import { useCourse } from "../course";
import { history, useLocation } from "umi";
export { Roles } from "./AdminRoles";
import { can } from "../access";
import { useSession } from "../services/session";
import {
  PageHeading,
  useData,
  useAction,
  LoadingBlock,
  Failure,
  EmptyState,
  Status,
  dateTime,
  Identifier,
  shanghai,
} from "../components/business/common";
import type { RecordData, Page, Room } from "../services/types";

export function Users() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [binding, setBinding] = useState<{
    target: RecordData;
    quick?: boolean;
  }>();
  const [canContinue, setCanContinue] = useState(false);
  const { active, people, switchTo } = useCourse();
  const { user } = useSession();
  const { search: params } = useLocation();
  const targetId = useGrantTarget();
  const preview =
    new URLSearchParams(params).has("preview") && can(user, "role:manage");
  const users = useData<Page<RecordData>>(
    "/users?" +
      query({
        q: targetId || (preview ? "" : search),
        page: targetId || preview ? 1 : page,
        size: 20,
      })
  );
  const roles = useData<Page<RecordData>>(
    can(user, "role:manage") ? "/roles" : null
  );
  const departments = useData<Page<RecordData>>("/departments?size=100");
  const allRoles = items<RecordData>(roles.data);
  const rows = items<RecordData>(users.data);
  const action = useAction(() => users.reload());
  const refresh = () => {
    users.reload();
    roles.reload();
    departments.reload();
  };
  const ready =
    !!roles.data &&
    !!departments.data &&
    !roles.loading &&
    !departments.loading;
  const student = people.find((p) => p.code === "STUDENT");
  const showQualification = active && rows.find((r) => r.id === student?.id);
  const onSaved = (apply: boolean) => {
    if (binding?.target.id === student?.id) setCanContinue(apply);
    setBinding(undefined);
    refresh();
  };
  const previewUser = (p: RecordData) =>
    history.push("/admin/users?preview=" + p.id);
  const accountMenu = (r: RecordData) => (
    <Dropdown
      trigger={["click"]}
      menu={{
        items: [
          { key: "edit", label: "编辑账号", onClick: () => edit(r) },
          {
            key: "reset",
            label: "重置密码",
            onClick: () =>
              action.open({
                title: "重置密码",
                path: "/users/" + r.id + "/reset-password",
                body: { expectedVersion: r.version },
                fields: [
                  {
                    name: "newPassword",
                    label: "新密码",
                    type: "password",
                    required: true,
                    help: "12–64 个字符，重置后原会话全部失效。",
                  },
                ],
              }),
          },
          {
            key: "toggle",
            danger: r.enabled,
            label: r.enabled ? "停用账号" : "启用账号",
            onClick: () =>
              action.open({
                title: r.enabled ? "停用账号" : "启用账号",
                path: "/users/" + r.id,
                method: "PATCH",
                danger: r.enabled,
                body: { enabled: !r.enabled, expectedVersion: r.version },
                description: (
                  <p>
                    {r.displayName}
                    {r.enabled ? " 将立即退出登录。" : " 将可以重新登录。"}
                  </p>
                ),
              }),
          },
        ],
      }}
    >
      <Button
        type="text"
        aria-label={"管理账号 " + r.username}
        icon={<MoreOutlined />}
      />
    </Dropdown>
  );
  const fields = (edit = false) => [
    ...(!edit
      ? [
          { name: "username", label: "账号", required: true, max: 64 },
          {
            name: "password",
            label: "初始密码",
            type: "password" as const,
            required: true,
            help: "12–64 个字符，UTF-8 不超过 72 字节。",
          },
        ]
      : []),
    { name: "displayName", label: "姓名", required: true, max: 64 },
    { name: "email", label: "邮箱", required: true, max: 254 },
    {
      name: "departmentId",
      label: "所属院系",
      type: "select" as const,
      required: true,
      options: items(departments.data).map((d) => ({
        value: d.id,
        label: d.name,
      })),
    },
    ...(!edit
      ? [{ name: "schoolNo", label: "学号（学生必填）", max: 32 }]
      : []),
  ];
  const edit = (r: RecordData) =>
    action.open({
      title: "编辑账号",
      path: `/users/${r.id}`,
      method: "PATCH",
      body: { expectedVersion: r.version },
      fields: fields(true).map((f) => ({ ...f, initial: r[f.name] })),
    });
  return (
    <>
      <PageHeading
        eyebrow=""
        title="账号与授权"
        description=""
        action={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!departments.data || !!departments.error}
            onClick={() =>
              action.open({
                title: "创建账号",
                path: "/users",
                fields: fields(),
              })
            }
          >
            创建账号
          </Button>
        }
      />
      <AuthorizationTabs
        active={preview ? "/admin/users?preview=" : "/admin/users"}
      />
      <Failure
        error={users.error || roles.error || departments.error}
        onRetry={refresh}
      />
      {preview ? (
        <PreviewPane
          people={rows}
          roles={allRoles}
          edit={(target) => setBinding({ target })}
        />
      ) : (
        <>
          {targetId ? (
            <div className="list-toolbar">
              <Button onClick={() => history.push("/admin/users")}>
                全部人员
              </Button>
            </div>
          ) : (
            <div className="list-toolbar">
              <Input.Search
                aria-label="搜索账号或姓名"
                placeholder="搜索账号或姓名"
                allowClear
                onSearch={(v) => {
                  setSearch(v);
                  setPage(1);
                }}
                style={{ maxWidth: 360 }}
              />
              <Button onClick={refresh} icon={<ReloadOutlined />}>
                刷新
              </Button>
              {showQualification && can(user, "role:manage") && (
                <Button
                  icon={<PlusOutlined />}
                  onClick={() => history.push("/admin/roles?grant=STUDENT")}
                >
                  新建统计角色
                </Button>
              )}
            </div>
          )}
          {canContinue && showQualification && (
            <div className="qx-next">
              <strong>
                {showQualification.displayName} 已获得整室申请资格
              </strong>
              <Button
                type="primary"
                onClick={() => switchTo("STUDENT", "/applications")}
              >
                切回学生申请教室
              </Button>
            </div>
          )}
          <div className="panel table-panel qx-grid">
            <Table<RecordData>
              rowKey="id"
              dataSource={rows}
              loading={users.loading}
              pagination={false}
              columns={[
                {
                  title: "姓名 / 账号",
                  render: (_, r) => (
                    <div className="qx-who">
                      <strong>{r.displayName}</strong>
                      <span>{r.username}</span>
                      {!r.enabled && <Tag>已停用</Tag>}
                    </div>
                  ),
                },
                {
                  title: "院系",
                  responsive: ["lg"],
                  render: (_, r) =>
                    r.departmentName ||
                    items(departments.data).find((d) => d.id === r.departmentId)
                      ?.name,
                },
                can(user, "role:manage")
                  ? {
                      title: "职责与范围",
                      render: (_, r) => (
                        <RoleList person={r} roles={allRoles} />
                      ),
                    }
                  : { title: "邮箱", dataIndex: "email" },
                {
                  title: "操作",
                  render: (_, r) => {
                    const quick = studentQualification(r, allRoles);
                    return (
                      <div className="qx-actions">
                        {can(user, "role:manage") && (
                          <>
                            {quick && (
                              <Button
                                type={quick.has ? "default" : "primary"}
                                disabled={!ready}
                                onClick={() =>
                                  setBinding({ target: r, quick: true })
                                }
                              >
                                {quick.has
                                  ? "撤销申请资格"
                                  : "开通整室申请资格"}
                              </Button>
                            )}
                            <Button
                              disabled={!ready}
                              onClick={() => setBinding({ target: r })}
                            >
                              设置职责
                            </Button>
                            <Button
                              type="text"
                              disabled={!ready}
                              onClick={() => previewUser(r)}
                            >
                              预览权限
                            </Button>
                          </>
                        )}
                        {accountMenu(r)}
                      </div>
                    );
                  },
                },
              ]}
            />
          </div>
          {!targetId && (
            <Pagination
              className="pagination"
              current={page}
              pageSize={20}
              total={users.data?.total || 0}
              onChange={setPage}
              hideOnSinglePage
              showSizeChanger={false}
            />
          )}
        </>
      )}
      {binding && (
        <AccessEditor
          {...binding}
          roles={allRoles}
          departments={items(departments.data)}
          onClose={() => {
            setBinding(undefined);
            refresh();
          }}
          onSaved={onSaved}
        />
      )}
      {action.dialog}
    </>
  );
}

function ReferenceTable({
  kind,
}: {
  kind: "departments" | "campuses" | "buildings";
}) {
  const data = useData<any>(`/${kind}?size=100`);
  const campus = useData<any>(
    kind === "buildings" ? "/campuses?size=100" : null
  );
  const action = useAction(data.reload);
  const label = { departments: "院系", campuses: "校区", buildings: "楼宇" }[
    kind
  ];
  return (
    <>
      <div className="list-toolbar">
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() =>
            action.open({
              title: `添加${label}`,
              path: `/${kind}`,
              fields: [
                ...(kind === "buildings"
                  ? [
                      {
                        name: "campusId",
                        label: "校区",
                        type: "select" as const,
                        required: true,
                        options: items(campus.data).map((c) => ({
                          value: c.id,
                          label: c.name,
                        })),
                      },
                    ]
                  : []),
                { name: "code", label: "编号", required: true, max: 32 },
                { name: "name", label: "名称", required: true, max: 100 },
              ],
            })
          }
        >
          添加{label}
        </Button>
      </div>
      <Failure error={data.error} />
      <Table
        rowKey="id"
        dataSource={items(data.data)}
        loading={data.loading}
        pagination={false}
        scroll={{ x: 500 }}
        columns={[
          { title: "编号", dataIndex: "code" },
          { title: "名称", dataIndex: "name" },
          {
            title: "状态",
            dataIndex: "enabled",
            render: (v) => (
              <Tag color={v ? "success" : "default"}>{v ? "启用" : "停用"}</Tag>
            ),
          },
          {
            title: "操作",
            render: (_, r) => (
              <Space>
                <Button
                  onClick={() =>
                    action.open({
                      title: `编辑${label}`,
                      path: `/${kind}/${r.id}`,
                      method: "PATCH",
                      body: { expectedVersion: r.version },
                      fields: [
                        {
                          name: "name",
                          label: "名称",
                          required: true,
                          max: 100,
                          initial: r.name,
                        },
                      ],
                    })
                  }
                >
                  编辑
                </Button>
                <Button
                  danger={r.enabled}
                  onClick={() =>
                    action.open({
                      title: r.enabled ? "停用资源" : "启用资源",
                      path: `/${kind}/${r.id}`,
                      method: "PATCH",
                      body: { enabled: !r.enabled, expectedVersion: r.version },
                      danger: r.enabled,
                      description: <p>有启用资源或账号引用时，将拒绝停用。</p>,
                    })
                  }
                >
                  {r.enabled ? "停用" : "启用"}
                </Button>
              </Space>
            ),
          },
        ]}
      />
      {action.dialog}
    </>
  );
}

export function Spaces() {
  const { user } = useSession();
  const canManageRooms = can(user, "room:manage");
  const [tab, setTab] = useState(canManageRooms ? "rooms" : "departments");
  const [room, setRoom] = useState<RecordData>();
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesForm] = Form.useForm();
  const [rulesBusy, setRulesBusy] = useState(false);
  const [rulesError, setRulesError] = useState<Error>();
  const [rulesKey, setRulesKey] = useState(crypto.randomUUID());
  const [roomPage, setRoomPage] = useState(1);
  const rooms = useData<Page<Room>>(
    canManageRooms ? "/rooms?page=" + roomPage + "&size=20" : null
  );
  const buildings = useData<any>("/buildings?size=100");
  const departments = useData<any>("/departments?size=100");
  const seats = useData<any>(room ? `/rooms/${room.id}/seats?size=100` : null);
  const detail = useData<any>(room ? `/rooms/${room.id}` : null);
  const [claimPage, setClaimPage] = useState(1);
  const claims = useData<any>(
    room ? `/rooms/${room.id}/resource-claims?page=${claimPage}&size=10` : null
  );
  useEffect(() => setClaimPage(1), [room?.id]);
  const action = useAction(() => {
    rooms.reload();
    seats.reload();
    detail.reload();
  });
  const { message } = App.useApp();
  const saveRules = async () => {
    if (!room) return;
    try {
      const value = await rulesForm.validateFields();
      setRulesBusy(true);
      setRulesError(undefined);
      await api(`/rooms/${room.id}/opening-rules`, {
        method: "PUT",
        body: {
          rules: value.rules || [],
          expectedVersion: detail.data?.version ?? room.version,
        },
        key: rulesKey,
      });
      message.success("开放时间已更新");
      setRulesOpen(false);
      detail.reload();
      rooms.reload();
    } catch (e) {
      if (e instanceof Error) setRulesError(e);
    } finally {
      setRulesBusy(false);
    }
  };
  return (
    <>
      <PageHeading eyebrow="" title="教室与座位" description="" />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          ...(canManageRooms ? [{ key: "rooms", label: "教室与座位" }] : []),
          ...(can(user, "user:manage")
            ? [
                { key: "departments", label: "院系" },
                { key: "campuses", label: "校区" },
                { key: "buildings", label: "楼宇" },
              ]
            : []),
        ]}
      />
      {tab !== "rooms" ? (
        <div className="panel table-panel">
          <ReferenceTable kind={tab as any} />
        </div>
      ) : (
        <>
          <div className="list-toolbar">
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={
                buildings.loading ||
                departments.loading ||
                !!buildings.error ||
                !!departments.error
              }
              onClick={() =>
                action.open({
                  title: "添加教室",
                  path: "/rooms",
                  fields: [
                    {
                      name: "buildingId",
                      label: "楼宇",
                      type: "select",
                      required: true,
                      options: items(buildings.data).map((b) => ({
                        value: b.id,
                        label: b.name,
                      })),
                    },
                    {
                      name: "code",
                      label: "教室编号",
                      required: true,
                      max: 32,
                    },
                    {
                      name: "name",
                      label: "教室名称",
                      required: true,
                      max: 100,
                    },
                    {
                      name: "departmentId",
                      label: "所属院系（留空为全校共享）",
                      type: "select",
                      options: items(departments.data).map((d) => ({
                        value: d.id,
                        label: d.name,
                      })),
                    },
                  ],
                })
              }
            >
              添加教室
            </Button>
            <Button onClick={rooms.reload} icon={<ReloadOutlined />}>
              刷新
            </Button>
          </div>
          <Failure error={rooms.error} onRetry={rooms.reload} />
          <Failure error={buildings.error} onRetry={buildings.reload} />
          <Failure error={departments.error} onRetry={departments.reload} />
          <div className="panel table-panel">
            <Table
              rowKey="id"
              dataSource={items(rooms.data)}
              loading={rooms.loading}
              pagination={false}
              scroll={{ x: 700 }}
              columns={[
                {
                  title: "教室",
                  render: (_, r) => (
                    <>
                      <strong>{r.name}</strong>
                      <p className="muted">{r.code}</p>
                    </>
                  ),
                },
                {
                  title: "位置",
                  render: (_, r) =>
                    `${r.campusName || ""} · ${r.buildingName || ""}`,
                },
                {
                  title: "谁可以预约",
                  render: (_, r) =>
                    r.departmentId
                      ? items(departments.data).find(
                          (d) => d.id === r.departmentId
                        )?.name || "院系专属"
                      : "全校共享",
                },
                { title: "座位", dataIndex: "seatCount" },
                {
                  title: "状态",
                  dataIndex: "enabled",
                  render: (v) => (
                    <Tag color={v ? "success" : "default"}>
                      {v ? "启用" : "停用"}
                    </Tag>
                  ),
                },
                {
                  title: "操作",
                  render: (_, r) => (
                    <Button onClick={() => setRoom(r)}>管理教室</Button>
                  ),
                },
              ]}
            />
          </div>
          <Pagination
            className="pagination"
            current={roomPage}
            pageSize={20}
            total={rooms.data?.total || 0}
            onChange={setRoomPage}
            hideOnSinglePage
            showSizeChanger={false}
          />
        </>
      )}
      <Drawer
        title={`管理教室 · ${room?.name || ""}`}
        open={!!room}
        onClose={() => setRoom(undefined)}
        size={700}
      >
        <Failure error={detail.error} onRetry={detail.reload} />
        {detail.data &&
          ((!items(seats.data).some((s) => s.enabled) && seats.data) ||
            !detail.data.openingRules?.length) && (
            <Alert
              type="warning"
              showIcon
              title="开放预约前，请设置开放时间并启用座位"
              className="mb-20"
            />
          )}
        <Space wrap className="mb-20">
          <Button
            onClick={() =>
              action.open({
                title: "编辑教室",
                path: `/rooms/${room?.id}`,
                method: "PATCH",
                body: {
                  expectedVersion: detail.data?.version ?? room?.version,
                },
                fields: [
                  {
                    name: "name",
                    label: "教室名称",
                    required: true,
                    max: 100,
                    initial: detail.data?.name || room?.name,
                  },
                ],
              })
            }
          >
            编辑名称
          </Button>
          <Button
            disabled={detail.loading || !!detail.error}
            onClick={() => {
              setRulesOpen(true);
              setRulesError(undefined);
              setRulesKey(crypto.randomUUID());
              rulesForm.setFieldsValue({
                rules: detail.data?.openingRules || detail.data?.rules || [],
              });
            }}
          >
            开放时间
          </Button>
          <Button
            danger={detail.data?.enabled ?? room?.enabled}
            onClick={() =>
              action.open({
                title:
                  detail.data?.enabled ?? room?.enabled
                    ? "停用教室"
                    : "启用教室",
                path: `/rooms/${room?.id}`,
                method: "PATCH",
                body: {
                  enabled: !(detail.data?.enabled ?? room?.enabled),
                  expectedVersion: detail.data?.version ?? room?.version,
                },
                danger: detail.data?.enabled ?? room?.enabled,
                description: (
                  <p>
                    存在有效预约、整室占用或维修封禁时，系统会拒绝停用。停用不会删除历史。
                  </p>
                ),
              })
            }
          >
            {detail.data?.enabled ?? room?.enabled ? "停用教室" : "启用教室"}
          </Button>
          {can(user, "room:display_code") && (
            <Button href={`/display/${room?.id}`} target="_blank">
              打开签到屏幕
            </Button>
          )}
        </Space>
        <div className="section-line">
          <h3>座位管理</h3>
          <Button
            icon={<PlusOutlined />}
            onClick={() =>
              action.open({
                title: "新增座位",
                path: `/rooms/${room?.id}/seats`,
                fields: [
                  { name: "code", label: "座位编号", required: true, max: 32 },
                  {
                    name: "hasPower",
                    label: "电源插座",
                    type: "select",
                    required: true,
                    initial: false,
                    options: [
                      { value: false, label: "无插座" },
                      { value: true, label: "有插座" },
                    ],
                  },
                ],
              })
            }
          >
            新增座位
          </Button>
        </div>
        <Failure error={seats.error} />
        <Table
          rowKey="id"
          dataSource={items(seats.data)}
          loading={seats.loading}
          pagination={false}
          scroll={{ x: 450 }}
          columns={[
            { title: "编号", dataIndex: "code" },
            {
              title: "插座",
              dataIndex: "hasPower",
              render: (v) => (v ? "有" : "无"),
            },
            {
              title: "状态",
              dataIndex: "enabled",
              render: (v) => (v ? "启用" : "停用"),
            },
            {
              title: "操作",
              render: (_, s) => (
                <Space wrap>
                  <Button
                    size="small"
                    onClick={() =>
                      action.open({
                        title: "更改插座标记",
                        path: `/seats/${s.id}`,
                        method: "PATCH",
                        body: {
                          expectedVersion: s.version,
                          hasPower: !s.hasPower,
                        },
                        description: (
                          <p>
                            确认将 {s.code} 标记为{s.hasPower ? "无" : "有"}
                            插座？
                          </p>
                        ),
                      })
                    }
                  >
                    {s.hasPower ? "改为无插座" : "改为有插座"}
                  </Button>
                  <Button
                    size="small"
                    danger={s.enabled}
                    onClick={() =>
                      action.open({
                        title: s.enabled ? "停用座位" : "启用座位",
                        path: `/seats/${s.id}`,
                        method: "PATCH",
                        body: {
                          expectedVersion: s.version,
                          enabled: !s.enabled,
                        },
                        danger: s.enabled,
                      })
                    }
                  >
                    {s.enabled ? "停用" : "启用"}
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        <div className="section-line">
          <h3>资源占用记录</h3>
          <Button icon={<ReloadOutlined />} onClick={claims.reload}>
            刷新
          </Button>
        </div>
        <Failure error={claims.error} onRetry={claims.reload} />
        <Table
          rowKey="id"
          size="small"
          loading={claims.loading}
          dataSource={items(claims.data)}
          pagination={false}
          scroll={{ x: 560 }}
          columns={[
            {
              title: "来源",
              dataIndex: "sourceType",
              render: (v) =>
                (({ M1: "个人预约", M2: "教室申请", M3: "维修封禁" } as any)[
                  v
                ] || v),
            },
            {
              title: "业务编号",
              dataIndex: "sourceId",
              render: (v) => <Identifier value={v} />,
            },
            { title: "开始", dataIndex: "startAt", render: dateTime },
            {
              title: "结束",
              dataIndex: "endAt",
              render: (v) => (v ? dateTime(v) : "恢复前持续"),
            },
            {
              title: "状态",
              dataIndex: "releasedAt",
              render: (v) => (
                <Tag color={v ? "default" : "processing"}>
                  {v ? "已释放" : "生效中"}
                </Tag>
              ),
            },
          ]}
        />
        <Pagination
          className="pagination"
          current={claimPage}
          pageSize={10}
          total={claims.data?.total || 0}
          onChange={setClaimPage}
          hideOnSinglePage
          showSizeChanger={false}
        />
      </Drawer>
      <Modal
        zIndex={1200}
        forceRender
        title="每周开放时间"
        open={rulesOpen}
        onCancel={() => setRulesOpen(false)}
        onOk={saveRules}
        confirmLoading={rulesBusy}
        width={640}
        okText="保存"
        cancelText="取消"
      >
        <Failure error={rulesError} />
        <Form
          layout="vertical"
          form={rulesForm}
          onValuesChange={() => setRulesKey(crypto.randomUUID())}
        >
          <Form.List name="rules">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name }) => (
                  <div className="rule-row" key={key}>
                    <Form.Item
                      name={[name, "weekday"]}
                      label="星期"
                      rules={[{ required: true }]}
                    >
                      <Select
                        aria-label="星期"
                        options={["一", "二", "三", "四", "五", "六", "日"].map(
                          (d, i) => ({ value: i + 1, label: `周${d}` })
                        )}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[name, "startMinute"]}
                      label="开放开始"
                      rules={[{ required: true }]}
                    >
                      <Select
                        aria-label="开放开始"
                        options={Array.from({ length: 24 }, (_, i) => ({
                          value: i * 60,
                          label: `${String(i).padStart(2, "0")}:00`,
                        }))}
                      />
                    </Form.Item>
                    <span>至</span>
                    <Form.Item
                      name={[name, "endMinute"]}
                      label="开放结束"
                      rules={[{ required: true }]}
                    >
                      <Select
                        aria-label="开放结束"
                        options={Array.from({ length: 24 }, (_, i) => ({
                          value: (i + 1) * 60,
                          label: `${String(i + 1).padStart(2, "0")}:00`,
                        }))}
                      />
                    </Form.Item>
                    <Button
                      danger
                      type="text"
                      aria-label="移除时间段"
                      icon={<DeleteOutlined />}
                      onClick={() => remove(name)}
                    />
                  </div>
                ))}
                <Button
                  block
                  type="dashed"
                  onClick={() =>
                    add({ weekday: 1, startMinute: 480, endMinute: 1320 })
                  }
                >
                  添加开放区间
                </Button>
              </>
            )}
          </Form.List>
        </Form>
      </Modal>
      {action.dialog}
    </>
  );
}

export function Config() {
  const config = useData<any>("/system-config");
  const action = useAction(config.reload);
  return (
    <>
      <PageHeading eyebrow="" title="系统参数" description="" />
      <Failure error={config.error} onRetry={config.reload} />
      <LoadingBlock loading={config.loading}>
        <div className="settings-grid">
          {items(config.data).map((c: any) => (
            <section className="panel setting-card" key={c.key}>
              <span className="setting-icon">
                <SettingOutlined />
              </span>
              <h3>
                {/m1|reservation/i.test(c.key)
                  ? "个人预约最长时长"
                  : /m2|application/i.test(c.key)
                  ? "整教室申请最长时长"
                  : c.description || c.key}
              </h3>
              <div className="setting-value">
                {c.value ?? c.valueJson}
                <small>小时</small>
              </div>
              <Button
                onClick={() =>
                  action.open({
                    title: "调整最长时长",
                    path: "/system-config",
                    method: "PATCH",
                    body: { expectedVersion: config.data.version },
                    transform: (body) => ({
                      expectedVersion: body.expectedVersion,
                      changes: [{ key: c.key, value: body.newValue }],
                    }),
                    fields: [
                      {
                        name: "newValue",
                        label: "最长时长",
                        type: "select",
                        required: true,
                        initial: c.value ?? c.valueJson,
                        options: Array.from({ length: 12 }, (_, i) => ({
                          value: i + 1,
                          label: `${i + 1} 小时`,
                        })),
                      },
                    ],
                    description: (
                      <p>调整后，后续创建的预约将使用新时长限制。</p>
                    ),
                  })
                }
              >
                调整参数
              </Button>
            </section>
          ))}
        </div>
      </LoadingBlock>
      {action.dialog}
    </>
  );
}

export function Statistics() {
  const { active, time, people, switchTo } = useCourse();
  const { user } = useSession();
  const { search } = useLocation();
  const proposedRoom = new URLSearchParams(search).get("roomId") || undefined;
  const [dates, setDates] = useState<any>(() => {
    const today = active && time ? shanghai(time) : shanghai();
    return [today.startOf("month"), today];
  });
  const [roomId, setRoomId] = useState<string | undefined>(proposedRoom);
  const rooms = useData<Page<Room>>("/rooms?size=100");
  const options = items<Room>(rooms.data).map((r) => ({
    value: r.id,
    label: r.name,
  }));
  if (roomId && !options.some((o) => o.value === roomId))
    options.push({ value: roomId, label: "指定教室" });
  const days = dates[1].startOf("day").diff(dates[0].startOf("day"), "day") + 1;
  const validDates = days > 0 && days <= 31;
  const data = useData<any>(
    validDates
      ? "/statistics/usage?" +
          query({
            fromDate: dates[0].format("YYYY-MM-DD"),
            toDate: dates[1].format("YYYY-MM-DD"),
            roomId,
          })
      : null
  );
  const denied = data.error instanceof ApiError && data.error.status === 403;
  const d = data.data;
  return (
    <>
      <PageHeading
        eyebrow=""
        title="使用统计"
        description=""
        action={
          active &&
          user &&
          people.some((p) => p.code === "SYSTEM_ADMIN") && (
            <Button
              onClick={() =>
                switchTo("SYSTEM_ADMIN", "/admin/users?preview=" + user.userId)
              }
            >
              返回管理员检查授权
            </Button>
          )
        }
      />
      <div className="list-toolbar">
        <DatePicker.RangePicker
          aria-label="统计起止日期"
          value={dates}
          allowClear={false}
          onChange={(v) => v && setDates(v)}
        />
        {options.length <= 4 ? (
          <div className="qx-actions">
            {[{ value: undefined, label: "全部负责教室" }, ...options].map(
              (o) => (
                <Button
                  key={o.value || "all"}
                  type={o.value === roomId ? "primary" : "default"}
                  onClick={() => setRoomId(o.value)}
                >
                  {o.label}
                </Button>
              )
            )}
          </div>
        ) : (
          <Select
            aria-label="统计教室"
            showSearch={{ optionFilterProp: "label" }}
            placeholder="全部负责教室"
            allowClear
            value={roomId}
            onChange={setRoomId}
            options={options}
          />
        )}
        <Button icon={<ReloadOutlined />} onClick={data.reload}>
          刷新
        </Button>
      </div>
      {!validDates && (
        <Alert type="warning" title="请选择最多 31 天的日期范围" showIcon />
      )}
      {denied ? (
        <Alert
          type="warning"
          showIcon
          title={
            "无权查看" +
            (options.find((o) => o.value === roomId)?.label || "该教室") +
            "的使用统计"
          }
          action={
            <Button onClick={() => setRoomId(undefined)}>查看负责教室</Button>
          }
        />
      ) : (
        <Failure
          error={data.error || rooms.error}
          onRetry={() => {
            data.reload();
            rooms.reload();
          }}
        />
      )}
      {validDates && !data.error && (
        <LoadingBlock loading={data.loading}>
          <div className="section-line">
            <h3>预约 / 签到记录指标</h3>
            <Popover
              trigger="click"
              title="统计口径"
              content={
                <div className="qx-help">
                  <p>
                    按上海时间的自然日统计，在所选日期内开始的预约计入总数。
                  </p>
                  <p>
                    签到率只统计到达签到截止时刻且未取消的预约，包含签到后因维修中断的记录。
                  </p>
                  <p>
                    座位时长取有效预约与统计日期的交集。维修中断只计中断前的时长，取消和未签到不计。
                  </p>
                </div>
              }
            >
              <Button type="text">统计口径</Button>
            </Popover>
          </div>
          <div className="metric-grid">
            {[
              { label: "预约总数", value: d?.reservationCount },
              {
                label: "签到率",
                value:
                  d?.checkinRate == null
                    ? "无数据"
                    : (d.checkinRate * 100).toFixed(1) + "%",
              },
              { label: "预约座位时长（小时）", value: d?.reservedSeatHours },
              { label: "取消预约", value: d?.cancelledCount },
              { label: "未签到", value: d?.noShowCount },
            ].map((m) => (
              <div className="panel metric" key={m.label}>
                <span>{m.label}</span>
                <strong>{m.value ?? "—"}</strong>
              </div>
            ))}
          </div>
        </LoadingBlock>
      )}
    </>
  );
}

const auditActions: Record<string, string> = {
  USER_CREATED: "创建账号",
  USER_UPDATED: "修改账号资料",
  PASSWORD_RESET: "重置密码",
  USER_ROLE_BINDINGS_CHANGED: "调整人员授权",
  ROLE_CREATED: "创建角色",
  ROLE_DISABLED: "停用角色",
  ROLE_PERMISSIONS_CHANGED: "调整角色权限",
  MASTER_CREATED: "添加基础资料",
  MASTER_UPDATED: "修改基础资料",
  OPENING_RULES_UPDATED: "调整开放时间",
  CONFIG_UPDATED: "调整系统参数",
  RESOURCE_DISABLED: "停用资源",
  RESERVATION_CREATED: "创建座位预约",
  RESERVATION_CANCELLED: "取消座位预约",
  RESERVATION_CHECKED_IN: "完成签到",
  RESERVATION_COMPLETED: "预约结束",
  RESERVATION_NO_SHOW: "记录未按时签到",
  APPLICATION_CREATED: "提交教室申请",
  APPLICATION_APPROVE: "通过教室审批",
  APPLICATION_REJECT: "驳回教室申请",
  APPLICATION_CANCELLED: "取消教室申请",
  APPLICATION_EXPIRED: "教室申请过期",
  RESOURCE_CLAIMED: "占用教室或座位",
  RESOURCE_RELEASED: "释放资源占用",
  REPAIR_SUBMITTED: "提交报修",
  REPAIR_ASSIGN: "派发维修任务",
  REPAIR_START: "开始维修",
  REPAIR_COMPLETE: "提交维修完工",
  REPAIR_ACCEPT: "提交验收结果",
  REPAIR_CANCEL: "取消报修",
  REPAIR_RATE: "评价维修",
  REPAIR_RETRY_SYNC: "重试教室状态更新",
  RESOURCE_BLOCK_CONFIRMED: "确认暂停教室使用",
  RESOURCE_RELEASE_CONFIRMED: "确认恢复教室使用",
  LOGIN_SUCCESS: "登录成功",
  LOGIN_FAILURE: "登录失败",
  LOGOUT: "退出登录",
};
const auditSources: Record<string, string> = {
  M1: "座位预约",
  M2: "教室申请",
  M3: "报修维修",
  user: "账号",
  role: "角色",
  room: "教室",
  seat: "座位",
  campus: "校区",
  building: "楼宇",
  department: "院系",
  config: "系统参数",
};

export function Audit() {
  const [source, setSource] = useState("core");
  const [objectId, setObjectId] = useState("");
  const [page, setPage] = useState(1);
  const data = useData<any>(
    `${source === "repair" ? "/repairs" : ""}/audit-events?${query({
      objectId,
      page,
      size: 20,
    })}`
  );
  return (
    <>
      <PageHeading eyebrow="" title="操作审计" description="" />
      <Tabs
        activeKey={source}
        onChange={(v) => {
          setSource(v);
          setPage(1);
        }}
        items={[
          { key: "core", label: "预约、审批与系统管理" },
          { key: "repair", label: "报修与维修" },
        ]}
      />
      <div className="list-toolbar">
        <Input.Search
          aria-label="按完整业务编号查询"
          placeholder="按业务编号查询"
          onSearch={(v) => {
            setObjectId(v);
            setPage(1);
          }}
          allowClear
          style={{ maxWidth: 400 }}
        />
        <Button icon={<ReloadOutlined />} onClick={data.reload}>
          刷新
        </Button>
      </div>
      <Failure error={data.error} />
      <div className="panel table-panel">
        <Table
          rowKey="id"
          loading={data.loading}
          dataSource={items(data.data)}
          pagination={false}
          scroll={{ x: 1000 }}
          columns={[
            { title: "时间", dataIndex: "createdAt", render: dateTime },
            {
              title: "做了什么",
              dataIndex: "action",
              render: (v) => (
                <details>
                  <summary>{auditActions[v] || "其他系统操作"}</summary>
                  <small>{v}</small>
                </details>
              ),
            },
            {
              title: "业务",
              render: (_, r) =>
                auditSources[r.sourceType || r.objectType] || "系统管理",
            },
            {
              title: "业务编号",
              dataIndex: "objectId",
              render: (v) => <Identifier value={v} />,
            },
            {
              title: "操作人员编号",
              dataIndex: "actorId",
              render: (v) => <Identifier value={v} />,
            },
            {
              title: "请求编号",
              dataIndex: "requestId",
              render: (v) => <Identifier value={v} />,
            },
            { title: "原因", dataIndex: "reason" },
          ]}
        />
      </div>
      <Pagination
        className="pagination"
        current={page}
        pageSize={20}
        total={data.data?.total || 0}
        onChange={setPage}
        hideOnSinglePage
        showSizeChanger={false}
      />
    </>
  );
}
