import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Pagination,
  Select,
  Space,
  Tabs,
  Timeline,
} from "antd";
import { PlusOutlined, ReloadOutlined, ToolOutlined } from "@ant-design/icons";
import { can, canAny } from "../access";
import { useSession } from "../services/session";
import { items, query } from "../services/api";
import {
  shanghai,
  useData,
  useAction,
  LoadingBlock,
  Failure,
  EmptyState,
  Status,
  dateTime,
  Identifier,
  statusLabels,
} from "../components/business/common";
import type { RecordData, Page, Room } from "../services/types";
import {
  WorkflowCard,
  WorkflowHeading,
  WorkflowSteps,
  type WorkflowStep,
  WorkflowSwitch,
  setWorkflowLocation,
} from "./WorkflowParts";
import { useCourse } from "../course";
import { history } from "umi";
import "./repairs.css";

const repairStates = [
  "SUBMITTED",
  "ASSIGNED",
  "BLOCK_PENDING",
  "IN_REPAIR",
  "AWAITING_ACCEPTANCE",
  "RELEASE_PENDING",
  "CLOSED",
  "CANCELLED",
];
const nextSteps: Record<string, string> = {
  SUBMITTED: "等待物业调度员派单",
  ASSIGNED: "开始维修后，整间教室将暂停使用",
  IN_REPAIR: "教室已暂停使用",
  AWAITING_ACCEPTANCE: "已提交完工，等待现场验收",
  CLOSED: "本次维修占用已解除，已取消的预约不会恢复",
};
const historyLabels: Record<string, string> = {
  "请求封禁教室，等待资源服务确认": "已申请暂停教室使用，等待系统确认",
  资源服务确认BLOCK: "系统已确认教室暂停使用，可以开始维修",
  资源服务确认RELEASE: "本次维修造成的暂停使用已解除",
  手动重试原同步命令: "已请求系统重新确认教室使用状态",
};
const deadline = (record: RecordData) => {
  if (record.status === "SUBMITTED") return { label: "派单截止", at: record.assignDueAt };
  if (["ASSIGNED", "BLOCK_PENDING", "IN_REPAIR"].includes(record.status || ""))
    return { label: "完工截止", at: record.workDueAt };
  if (record.status === "AWAITING_ACCEPTANCE")
    return { label: "验收截止", at: record.acceptDueAt };
  return undefined;
};
const taskLabel = (record: RecordData) => {
  const actions = record.allowedActions || [];
  if (actions.includes("assign"))
    return record.status === "SUBMITTED" ? "安排维修" : "查看 / 改派";
  if (actions.includes("start")) return "去开始维修";
  if (actions.includes("complete")) return "去提交完工";
  if (actions.includes("accept")) return "去验收";
  if (actions.includes("rate")) return "评价维修";
  return "查看进展";
};
function RepairGuide({ record: r }: { record: RecordData }) {
  const course = useCourse();
  const { user } = useSession();
  const path = "/repairs?id=" + r.id;
  const reporter = course.people.find((p) => p.id === r.reporterId)?.code;
  const worker = course.people.find((p) => p.id === r.assignedTo)?.code;
  if (!course.active) return null;
  if (r.status === "SUBMITTED")
    return (
      <WorkflowSwitch role="PROPERTY_DISPATCHER" path={path}>
        切换到物业调度员
      </WorkflowSwitch>
    );
  if (r.status === "ASSIGNED" || r.status === "IN_REPAIR")
    return (
      <WorkflowSwitch role={worker} path={path}>
        切换到维修人员
      </WorkflowSwitch>
    );
  if (r.status === "AWAITING_ACCEPTANCE" && !r.allowedActions?.includes("accept"))
    return r.reporterId !== r.assignedTo && reporter ? (
      <WorkflowSwitch role={reporter} path={path}>
        切回报修人验收
      </WorkflowSwitch>
    ) : (
      <WorkflowSwitch role="PROPERTY_ADMIN" path={path}>
        切换到物业管理员验收
      </WorkflowSwitch>
    );
  if (r.status === "CLOSED" && !r.rating && r.reporterId !== user.userId)
    return (
      <WorkflowSwitch role={reporter} path={path}>
        切回报修人评价
      </WorkflowSwitch>
    );
  if (r.status === "CLOSED" && r.rating)
    return (
      <WorkflowSwitch role="SYSTEM_ADMIN" path="/admin/users">
        前往人员与权限
      </WorkflowSwitch>
    );
  return null;
}

function RepairProgress({ record: r }: { record: RecordData }) {
  const course = useCourse();
  const actor = course.active
    ? course.people.find((p) => p.id === r.reporterId)?.name
    : undefined;
  const waiting = ["AWAITING_ACCEPTANCE", "RELEASE_PENDING", "CLOSED"].includes(r.status || "");

  const cancelled = r.status === "CANCELLED";
  const stage = cancelled
    ? r.assignedTo
      ? 2
      : 1
    : waiting
    ? r.status === "CLOSED"
      ? 5
      : 4
    : r.status === "IN_REPAIR"
    ? 3
    : r.status === "SUBMITTED"
    ? 1
    : 2;
  const steps = [
    { title: "上报故障", detail: [actor, dateTime(r.submittedAt)].filter(Boolean).join(" · ") },
    { title: "物业派单", detail: r.assignedToName },
    { title: r.status === "BLOCK_PENDING" ? "等待教室暂停使用" : "开始维修" },
    {
      title: r.status === "IN_REPAIR" && r.acceptanceRound > 0 ? "返修后重新提交" : "提交完工",
      detail: waiting ? dateTime(r.workCompletedAt) : undefined,
    },
    {
      title: r.status === "RELEASE_PENDING" ? "验收通过，等待恢复" : "现场验收",
      detail: r.acceptedAt ? dateTime(r.acceptedAt) : undefined,
    },
  ];
  return (
    <WorkflowSteps
      label="处理进度"
      steps={steps
        .map<WorkflowStep>(({ title, detail }, i) => ({
          title: cancelled && i === stage ? "工单已取消" : title,
          state:
            i < stage ? "complete" : i !== stage ? "waiting" : cancelled ? "stopped" : "current",
          detail: detail && <p>{detail}</p>,
        }))
        .slice(0, cancelled ? stage + 1 : steps.length)}
    />
  );
}

export default function Repairs() {
  const { user } = useSession();
  const course = useCourse();
  const requestedRoom = new URLSearchParams(window.location.search).get("roomId");
  const [view, setView] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("view");
    const manage = canAny(user, ["repair:read_scope", "repair:assign"]);
    const assigned = can(user, "repair:read_assigned");
    if (
      requested === "mine" ||
      (requested === "manage" && manage) ||
      (requested === "assigned" && assigned)
    )
      return requested;
    return manage ? "manage" : assigned ? "assigned" : "mine";
  });
  const [status, setStatus] = useState<string | undefined>(() => {
    const requested = new URLSearchParams(window.location.search).get("status");
    return requested && repairStates.includes(requested) ? requested : undefined;
  });
  const [page, setPage] = useState(1);
  const [id, setId] = useState<string | undefined>(
    new URLSearchParams(window.location.search).get("id") || undefined
  );
  const openDetail = (nextId?: string) => {
    setId(nextId);
    setWorkflowLocation({ id: nextId });
  };
  const [pollEnded, setPollEnded] = useState(false);
  const [pollGeneration, setPollGeneration] = useState(0);
  const started = useRef(Date.now());
  const data = useData<Page<RecordData>>(`/repairs?${query({ view, status, page, size: 12 })}`);
  const detail = useData<RecordData>(id ? `/repairs/${encodeURIComponent(id)}` : null);
  const rooms = useData<Page<Room>>(can(user, "repair:create") ? "/rooms?size=100" : null);
  const r = detail.data;
  const workerState = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      workerState.current &&
      workerState.current !== r?.status &&
      r &&
      ["BLOCK_PENDING", "RELEASE_PENDING"].includes(workerState.current)
    )
      data.reload();
    workerState.current = r?.status;
  }, [r?.status, data.reload]);
  const workers = useData<any>(
    r?.allowedActions?.includes("assign")
      ? `/repairs/assignable-workers?roomId=${r.roomId}&size=100`
      : null
  );
  const action = useAction((result) => {
    data.reload();
    detail.reload();
    if (result?.id) {
      openDetail(result.id);
      started.current = Date.now();
      setPollEnded(false);
      // A retry can retain the same pending status after the previous timer expired.
      setPollGeneration((generation) => generation + 1);
    }
  });
  useEffect(() => {
    started.current = Date.now();
    setPollEnded(false);
  }, [id]);
  useEffect(() => {
    if (!["BLOCK_PENDING", "RELEASE_PENDING"].includes(r?.status || "")) return;
    const remaining = 60000 - (Date.now() - started.current);
    if (remaining <= 0) {
      setPollEnded(true);
      return;
    }
    // Wait for the current detail request before scheduling another. Slow requests
    // must not accumulate every two seconds while the services are recovering.
    if (detail.loading) return;
    const timer = setTimeout(() => {
      if (Date.now() - started.current >= 60000) setPollEnded(true);
      else detail.reload();
    }, Math.min(2000, remaining));
    return () => clearTimeout(timer);
  }, [id, r?.status, detail.loading, detail.reload, pollGeneration]);
  const roomName = (roomId: string) =>
    items<Room>(rooms.data).find((room) => room.id === roomId)?.name || "教室名称暂不可用";
  const roomsPending = rooms.loading || (!rooms.data && !rooms.error);
  const roomsReady = !roomsPending && !rooms.error && items(rooms.data).length > 0;
  const create = () => {
    if (!roomsReady) return;
    action.open({
      title: "上报设施故障",

      path: "/repairs",
      fields: [
        {
          name: "roomId",
          initial: items<Room>(rooms.data).find((r) => r.id === requestedRoom)?.id,
          label: "故障教室",
          type: "select",
          required: true,
          options: items<Room>(rooms.data).map((r) => ({
            value: r.id,
            label: `${r.name} · ${r.buildingName || ""}`,
          })),
        },
        {
          name: "title",
          label: "哪里出了问题",
          required: true,
          max: 100,
          placeholder: "靠窗座位插座无法供电",
        },
        {
          name: "description",
          label: "问题描述",
          type: "textarea",
          required: true,
          max: 2000,
          placeholder: "具体位置、故障现象和影响",
        },
      ],
      success: "报修已提交，我们会尽快安排处理",
    });
  };
  const act = (name: string) => {
    if (!r) return;
    const spec: any = {
      path: `/repairs/${r.id}/${name}`,
      body: { expectedVersion: r.version },
    };
    if (name === "assign" && (workers.loading || workers.error || !items(workers.data).length))
      return;
    if (name === "assign")
      Object.assign(spec, {
        title: r.status === "SUBMITTED" ? "分配维修人员" : "更换维修人员",
        fields: [
          {
            name: "assignedTo",
            label: "维修人员",
            type: "select",
            required: true,
            options: items(workers.data).map((w) => ({
              value: w.userId,
              label: w.displayName,
            })),
          },
        ],
        description: (
          <p>
            {r.status === "SUBMITTED" ? "派单后，维修人员将收到通知。" : "改派后完工期限不变。"}
          </p>
        ),
        success: "维修人员已安排，可在工单中查看负责人和进展",
      });
    if (name === "start")
      Object.assign(spec, {
        title: "开始维修",
        description: <p>整间教室将暂停使用，受影响的座位预约和整室申请将取消或中断。</p>,
        success: "正在暂停教室使用，请等待系统确认",
      });
    if (name === "complete")
      Object.assign(spec, {
        title: "提交完工说明",
        success: "完工说明已提交，请等待报修人或物业管理员验收",
        fields: [
          {
            name: "workNote",
            label: "维修处理情况",
            placeholder: "修复内容和检查结果",
            type: "textarea",
            required: true,
            max: 2000,
          },
        ],
        description: <p>验收通过并完成同步前，教室仍暂停使用。</p>,
      });
    if (name === "accept" || name === "reject")
      Object.assign(spec, {
        title: name === "accept" ? "验收通过" : "验收不通过",
        path: `/repairs/${r.id}/acceptance`,
        body: {
          ...spec.body,
          decision: name === "accept" ? "ACCEPT" : "REJECT",
        },
        fields: [
          {
            name: "comment",
            label: name === "accept" ? "验收意见（选填）" : "请说明仍存在的问题",
            type: "textarea",
            required: name === "reject",
            max: 500,
          },
        ],
        success:
          name === "accept" ? "验收已通过，正在确认教室使用状态" : "已退回维修，教室继续暂停使用",
        description: (
          <p>
            {name === "accept"
              ? "确认现场已修复后，将解除本次维修占用。"
              : "工单将退回维修，教室继续暂停使用。"}
          </p>
        ),
        danger: name === "reject",
      });
    if (name === "cancel")
      Object.assign(spec, {
        title: "取消工单",
        description: <p>工单取消后无法恢复。</p>,
        success: "工单已取消",
        fields: [
          {
            name: "reason",
            label: "取消原因",
            type: "textarea",
            required: true,
            max: 500,
          },
        ],
        danger: true,
      });
    if (name === "rate")
      Object.assign(spec, {
        title: "评价这次维修",
        path: `/repairs/${r.id}/rating`,
        fields: [
          {
            name: "score",
            label: "满意度",
            type: "select",
            required: true,
            options: [1, 2, 3, 4, 5].map((n) => ({
              value: n,
              label: `${"★".repeat(n)} · ${n} 分`,
            })),
          },
          {
            name: "comment",
            label: "补充评价（选填）",
            type: "textarea",
            max: 500,
          },
        ],
        description: <p>评价只能提交一次，提交后不能修改。</p>,
      });
    if (name === "retry-sync")
      Object.assign(spec, {
        title: "重新确认教室使用状态",
        description: <p>立即重试本次同步。</p>,
        success: "已安排重试，请稍后刷新查看",
      });
    action.open(spec);
  };
  const labels: Record<string, string> = {
    assign: r?.status === "SUBMITTED" ? "分配维修人员" : "更换维修人员",
    start: "开始维修",
    complete: "提交完工",
    accept: "验收通过",
    reject: "验收不通过",
    cancel: "取消工单",
    rate: "评价维修",
    "retry-sync": "重新确认使用状态",
  };
  const tabs = [
    { key: "mine", label: "我的报修" },
    ...(can(user, "repair:read_assigned") ? [{ key: "assigned", label: "我的维修任务" }] : []),
    ...(canAny(user, ["repair:read_scope", "repair:assign"])
      ? [{ key: "manage", label: "工单管理" }]
      : []),
  ];
  const emptyTitle = status
    ? "没有符合条件的工单"
    : view === "assigned"
    ? "暂无维修任务"
    : view === "manage"
    ? "暂无待处理工单"
    : "暂无报修记录";
  const lastCheck = r?.acceptances?.at(-1);
  const seatPath = "/seats?" + query({ roomId: r?.roomId });
  return (
    <>
      <WorkflowHeading
        title={
          canAny(user, ["repair:read_scope", "repair:assign", "repair:read_assigned"])
            ? "维修工作台"
            : "设施报修"
        }
        action={
          can(user, "repair:create") ? (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={create}
              loading={roomsPending}
              disabled={!roomsReady}
              aria-label="上报故障"
              aria-busy={roomsPending}
            >
              上报故障
            </Button>
          ) : undefined
        }
      />
      {can(user, "repair:create") && (
        <>
          <Failure error={rooms.error} onRetry={rooms.reload} />
          {!roomsPending && !rooms.error && rooms.data && !items(rooms.data).length && (
            <Alert
              className="mb-20"
              type="info"
              showIcon
              title="暂无可报修教室"
              description="请联系教室管理员完善教室信息。"
              action={
                <Button size="small" onClick={rooms.reload}>
                  重新加载教室
                </Button>
              }
            />
          )}
        </>
      )}
      <Tabs
        activeKey={view}
        onChange={(v) => {
          setView(v);
          setPage(1);
          setWorkflowLocation({ view: v });
        }}
        items={tabs}
        tabBarExtraContent={
          <Button icon={<ReloadOutlined />} onClick={data.reload}>
            刷新
          </Button>
        }
      />
      <div className="repair-toolbar">
        <Select
          aria-label="工单状态"
          placeholder="全部状态"
          allowClear
          value={status}
          options={repairStates.map((value) => ({ value, label: statusLabels[value] }))}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
            setWorkflowLocation({ status: value });
          }}
        />
      </div>
      <Failure error={data.error} onRetry={data.reload} />
      <LoadingBlock loading={data.loading}>
        <div className="wf-list">
          {items<RecordData>(data.data).map((record) => {
            const due = deadline(record);
            const overdue =
              due?.at &&
              !shanghai(due.at).isAfter(shanghai(course.active ? course.time : undefined));
            return (
              <WorkflowCard
                key={record.id}
                title={record.title}
                mark={<ToolOutlined aria-hidden="true" />}
                status={<Status value={record.status} />}
                actions={
                  <Button
                    type={
                      record.allowedActions?.some((name) => name !== "cancel")
                        ? "primary"
                        : "default"
                    }
                    onClick={() => openDetail(record.id)}
                  >
                    {taskLabel(record)}
                  </Button>
                }
              >
                <p>
                  {record.roomName || roomName(record.roomId)} · {dateTime(record.submittedAt)}
                  {record.assignedToName && " · " + record.assignedToName}
                </p>
                {due?.at && (
                  <p className={overdue ? "wf-warning" : "wf-next"}>
                    {due.label} {dateTime(due.at)}
                    {overdue && " · 已超时"}
                  </p>
                )}
              </WorkflowCard>
            );
          })}
        </div>
        {!data.loading && !data.error && !items(data.data).length && (
          <section className="panel">
            <EmptyState title={emptyTitle} description="" />
          </section>
        )}
      </LoadingBlock>
      <Pagination
        className="pagination"
        current={page}
        pageSize={12}
        total={data.data?.total || 0}
        onChange={setPage}
        hideOnSinglePage
        showSizeChanger={false}
      />
      <Drawer
        title="工单详情"
        className="wf-drawer"
        open={!!id}
        onClose={() => openDetail(undefined)}
        size={600}
        extra={
          <Button icon={<ReloadOutlined />} onClick={detail.reload}>
            刷新
          </Button>
        }
      >
        <Failure error={detail.error} onRetry={detail.reload} />
        <LoadingBlock loading={detail.loading}>
          {r && (
            <>
              <div className="wf-title">
                <h2>{r.title}</h2>
                <Status value={r.status} />
              </div>
              <p className="wf-comment">{r.description}</p>
              <Descriptions
                column={1}
                items={[
                  {
                    key: "id",
                    label: "工单编号",
                    children: <Identifier value={r.id} />,
                  },
                  {
                    key: "room",
                    label: "教室",
                    children: r.roomName || roomName(r.roomId),
                  },
                  {
                    key: "reported",
                    label: "上报时间",
                    children: dateTime(r.submittedAt),
                  },
                  ...(deadline(r)?.at
                    ? [
                        {
                          key: "due",
                          label: deadline(r)?.label,
                          children: dateTime(deadline(r)?.at),
                        },
                      ]
                    : []),
                  {
                    key: "worker",
                    label: "维修人员",
                    children:
                      r.assignedToName ||
                      (r.assignedTo ? "已安排（历史记录未保存姓名）" : "等待安排维修人员"),
                  },
                ]}
              />
              {nextSteps[r.status || ""] && <p className="wf-tip">{nextSteps[r.status || ""]}</p>}
              {r.status === "IN_REPAIR" && lastCheck?.decision === "REJECT" && (
                <Alert
                  type="warning"
                  title="验收未通过，需返修"
                  description={lastCheck.comment}
                  className="mb-20"
                />
              )}
              {["BLOCK_PENDING", "RELEASE_PENDING"].includes(r.status || "") && (
                <Alert
                  className="mb-20"
                  type="warning"
                  showIcon
                  title={
                    r.status === "BLOCK_PENDING"
                      ? "正在暂停教室使用，尚未开始维修"
                      : "正在恢复教室使用，尚未完成收尾"
                  }
                  description={
                    <>
                      {r.sync?.needsAttention && (
                        <p>
                          <strong>需要人工关注：</strong>
                          教室使用状态多次未能确认，请联系物业管理员检查。系统仍会继续重试。
                        </p>
                      )}
                      {pollEnded
                        ? "仍在等待系统确认，可点击右上角“刷新”查看进展。"
                        : "正在自动刷新进展。"}
                      <details>
                        <summary>查看系统确认进度</summary>
                        尝试次数：{r.sync?.attempts || 0} · 最近尝试：
                        {dateTime(r.sync?.lastAttemptAt)}
                        {r.sync?.nextAttemptAt && (
                          <p>下次重试计划：{dateTime(r.sync.nextAttemptAt)}</p>
                        )}
                        {r.sync?.lastErrorCode && <p>排查用错误代码：{r.sync.lastErrorCode}</p>}
                      </details>
                    </>
                  }
                />
              )}
              {r.status === "AWAITING_ACCEPTANCE" && (
                <Alert
                  className="mb-20"
                  type="info"
                  showIcon
                  title="维修人员提交的完工说明"
                  description={r.lastWorkNote}
                />
              )}
              {r.rating && (
                <div className="rating-summary">
                  <strong>{"★".repeat(r.rating.score)}</strong>
                  <p>{r.rating.comment || "已提交评价"}</p>
                </div>
              )}
              {r.allowedActions?.includes("assign") && (
                <>
                  <Failure error={workers.error} onRetry={workers.reload} />
                  {!workers.loading &&
                    !workers.error &&
                    workers.data &&
                    !items(workers.data).length && (
                      <Alert
                        className="mb-20"
                        showIcon
                        type="warning"
                        title="暂时没有可分配的维修人员"
                        description="请联系系统管理员开通维修人员账号和维修资格，再重新加载候选人员。"
                        action={<Button onClick={workers.reload}>重新加载</Button>}
                      />
                    )}
                </>
              )}
              <Space wrap className="mb-20">
                <RepairGuide record={r} />
                {(r.allowedActions || [])
                  .filter((name) => labels[name])
                  .map((name) => (
                    <Button
                      key={name}
                      type={
                        ["start", "complete", "accept", "assign", "rate"].includes(name)
                          ? "primary"
                          : "default"
                      }
                      danger={["cancel", "reject"].includes(name)}
                      disabled={
                        name === "assign" &&
                        (workers.loading || !!workers.error || !items(workers.data).length)
                      }
                      onClick={() => act(name)}
                    >
                      {labels[name] || name}
                    </Button>
                  ))}
              </Space>
              {["IN_REPAIR", "AWAITING_ACCEPTANCE", "CLOSED"].includes(r.status || "") && (
                <div className="wf-inspect">
                  {can(user, "seat:search") ? (
                    <Button onClick={() => history.push(seatPath)}>查看教室座位</Button>
                  ) : (
                    <WorkflowSwitch role="STUDENT" path={seatPath}>
                      以学生身份查看座位
                    </WorkflowSwitch>
                  )}
                </div>
              )}
              <h3>处理进度</h3>
              <RepairProgress record={r} />
              <details className="wf-history">
                <summary>全部处理记录</summary>
                <Timeline
                  items={(r.history || []).map((h: any) => ({
                    content: (
                      <div>
                        <Status value={h.toStatus} />
                        <span>{dateTime(h.createdAt)}</span>
                        {h.reason && <p>{historyLabels[h.reason] || h.reason}</p>}
                      </div>
                    ),
                  }))}
                />
              </details>
            </>
          )}
        </LoadingBlock>
      </Drawer>
      {action.dialog}
    </>
  );
}
