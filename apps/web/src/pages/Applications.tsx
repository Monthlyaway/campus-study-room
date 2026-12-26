import { useState } from "react";
import { Alert, Button, Descriptions, Drawer, Pagination, Space, Tabs, Select } from "antd";
import { PlusOutlined, ReloadOutlined, TeamOutlined } from "@ant-design/icons";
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
  slotLabel,
  Identifier,
} from "../components/business/common";
import { TimeFilter } from "./Seats";
import { useCourse } from "../course";
import { history } from "umi";
import {
  WorkflowCard,
  WorkflowHeading,
  WorkflowSteps,
  WorkflowSwitch,
  setWorkflowLocation,
} from "./WorkflowParts";
import type { RecordData, Page, Room } from "../services/types";
const approvalStage = (record: RecordData) =>
  record.status === "PENDING"
    ? record.currentStep === 2
      ? "等待教室审批"
      : "等待院系审批"
    : "审批已结束";
function ApplicationProgress({ record }: { record: RecordData }) {
  const course = useCourse();
  const applicant = course.people.find((p) => p.id === record.applicantId);
  const steps = (record.steps || []).map((step: any) => {
    const decision = (record.actions || []).find((a: any) => a.stepNo === step.stepNo);
    const pending = record.status === "PENDING" && step.status === "PENDING";
    const state =
      step.status === "APPROVED"
        ? "complete"
        : step.status === "REJECTED"
        ? "stopped"
        : pending
        ? "current"
        : "waiting";
    const label = step.stepNo === 1 ? "院系初审" : "教室复审";
    const result = decision
      ? decision.decision === "APPROVE"
        ? "已通过"
        : "已驳回"
      : pending
      ? "等待处理"
      : record.status === "PENDING"
      ? "待初审通过"
      : "未进行";
    return {
      title: label + " · " + result,
      state,
      detail: decision && (
        <>
          <p>
            {decision.actorName || "审批人"} · {dateTime(decision.occurredAt)}
          </p>
          {decision.comment && <p className="wf-comment">{decision.comment}</p>}
        </>
      ),
    };
  });
  return (
    <WorkflowSteps
      label="审批进度"
      steps={[
        {
          title: "提交申请",
          state: "complete",
          detail: (
            <p>
              {applicant && course.active ? applicant.name + " · " : ""}
              {dateTime(record.createdAt)}
            </p>
          ),
        },
        ...steps,
      ]}
    />
  );
}

function ApplicationGuide({ record }: { record: RecordData }) {
  const course = useCourse();
  const { user } = useSession();
  const applicant = course.people.find((p) => p.id === record.applicantId);
  const path = "/applications?id=" + record.id;
  if (record.status === "PENDING") {
    const second = record.currentStep === 2;
    if (record.allowedActions?.includes("approve")) return null;
    return (
      <WorkflowSwitch role={second ? "SPACE_APPROVER" : "DEPT_APPROVER"} path={path}>
        {second ? "切换到教室审批员" : "切换到院系审批员"}
      </WorkflowSwitch>
    );
  }
  if (record.applicantId !== user.userId) {
    return (
      <WorkflowSwitch role={applicant?.code} path={path}>
        切回申请人查看结果
      </WorkflowSwitch>
    );
  }
  if (record.status !== "APPROVED") return null;
  const start = shanghai(record.startAt);
  const end = shanghai(record.endAt);
  const seatEnd = start.add(user.bookingLimits?.reservationMaxHours || 4, "hour");
  const period = {
    roomId: record.roomId,
    startAt: start.format(),
    endAt: (seatEnd.isBefore(end) ? seatEnd : end).format(),
  };
  return (
    <>
      {can(user, "seat:search") &&
        start.isAfter(shanghai(course.active ? course.time : undefined)) && (
          <Button onClick={() => history.push("/seats?" + query(period))}>查看座位占用</Button>
        )}
      {course.active && can(user, "repair:create") && (
        <Button
          type="primary"
          onClick={() => history.push("/repairs?" + query({ roomId: record.roomId }))}
        >
          前往报修
        </Button>
      )}
    </>
  );
}

function applicationNextStep(r: RecordData) {
  if (r.status === "PENDING")
    return `${approvalStage(r)} · ${dateTime(r.expiresAt)} 前完成，暂不占用教室`;
  if (r.status === "APPROVED") return "两级审批已通过，该时段整间教室已保留";
  if (r.status === "EXPIRED") return "审批超时，未保留教室";
  if (r.status === "CANCELLED")
    return r.cancelReason === "MAINTENANCE" ? "因教室维修，申请已取消" : r.cancelReason;
  return null;
}
export default function Applications() {
  const { user } = useSession();
  const course = useCourse();
  const key = "course.room." + user.userId;
  const [savedSlot] = useState(() => {
    try {
      const slot = JSON.parse(sessionStorage.getItem(key) || "null");
      if (
        course.active &&
        slot &&
        shanghai(slot.startAt).isAfter(shanghai(course.time)) &&
        shanghai(slot.endAt).isAfter(shanghai(slot.startAt))
      )
        return slot;
    } catch {}
    return undefined;
  });
  const [draft, setDraft] = useState<RecordData>();
  const [view, setView] = useState(
    canAny(user, ["room_application:review_dept", "room_application:review_space"])
      ? "pending-review"
      : "mine"
  );
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string>();
  const [availablePage, setAvailablePage] = useState(1);
  const [id, setId] = useState<string | undefined>(
    new URLSearchParams(window.location.search).get("id") || undefined
  );
  const showDetail = (next?: string) => {
    setId(next);
    setWorkflowLocation({ id: next });
  };
  const [creating, setCreating] = useState(false);
  const [time, setTime] = useState<{ startAt: string; endAt: string }>();
  const data = useData<Page<RecordData>>(
    `/room-applications?${query({ view, page, status, size: 12 })}`
  );
  const detail = useData<RecordData>(id ? `/room-applications/${encodeURIComponent(id)}` : null);
  const available = useData<Page<Room>>(
    time
      ? `/availability/rooms?${query({
          ...time,
          page: availablePage,
          size: 12,
        })}`
      : null
  );
  const action = useAction((result) => {
    if (creating && result?.id) {
      if (course.active) sessionStorage.removeItem(key);
      showDetail(result.id);
      setView("mine");
      setPage(1);
      setStatus(undefined);
    }
    data.reload();
    detail.reload();
    setCreating(false);
    setTime(undefined);
  });
  const create = (room: Room) =>
    action.open({
      title: `申请 ${room.name}`,
      confirmText: "提交教室申请",
      path: "/room-applications",
      body: { roomId: room.id, ...time },
      fields: [
        {
          name: "purposeTitle",
          initial: draft?.purposeTitle,
          label: "用途标题",
          placeholder: "例如：课程小组讨论…",
          required: true,
          max: 100,
        },
        {
          name: "purposeDescription",
          initial: draft?.purposeDescription,
          label: "用途说明",
          placeholder: "说明活动内容、参加人数和使用需求…",
          type: "textarea",
          required: true,
          max: 2000,
        },
      ],
      description: (
        <Alert
          className="mb-20"
          type="info"
          showIcon
          title={slotLabel(time?.startAt, time?.endAt)}
          description="院系初审和教室复审通过后保留整间教室。"
        />
      ),
      success: "申请已提交，等待院系审批",
    });
  const decide = (r: RecordData, approve: boolean) =>
    action.open({
      title: approve ? `通过${r.currentStep === 2 ? "教室" : "院系"}审批？` : "驳回申请",
      confirmText: approve
        ? `确认通过${r.currentStep === 2 ? "教室" : "院系"}审批`
        : "确认驳回申请",
      path: `/room-applications/${r.id}/decisions`,
      body: {
        expectedVersion: r.version,
        decision: approve ? "APPROVE" : "REJECT",
      },
      fields: [
        {
          name: "comment",
          label: approve ? "审批意见（选填）" : "驳回理由",
          placeholder: approve ? "可补充使用要求…" : "说明不能通过的原因，方便申请人调整…",
          type: "textarea",
          required: !approve,
          max: 500,
        },
      ],
      description: approve ? (
        <p>
          {r.purposeTitle} · {r.roomName}
          <br />
          {slotLabel(r.startAt, r.endAt)}
          <br />
          {r.currentStep === 2
            ? "通过后保留整间教室。如已有预约，复审无法通过。"
            : "通过后转交教室复审，暂不占用教室。"}
        </p>
      ) : undefined,
      success: approve
        ? r.currentStep === 2
          ? "教室审批已通过，该时段已保留"
          : "院系审批已通过，等待教室审批"
        : "申请已驳回，申请人可查看理由",
      danger: !approve,
    });
  const buttons = (r: RecordData) => (
    <Space wrap>
      <ApplicationGuide record={r} />
      {r.applicantId === user.userId &&
        can(user, "room_application:create") &&
        ["CANCELLED", "REJECTED", "EXPIRED", "COMPLETED"].includes(r.status || "") && (
          <Button
            type="primary"
            onClick={() => {
              showDetail();
              setDraft(r);
              setTime(undefined);
              setAvailablePage(1);
              setCreating(true);
            }}
          >
            重新申请
          </Button>
        )}
      {r.allowedActions?.includes("approve") && (
        <Button type="primary" onClick={() => decide(r, true)}>
          通过{r.currentStep === 2 ? "教室" : "院系"}审批
        </Button>
      )}
      {r.allowedActions?.includes("reject") && (
        <Button danger onClick={() => decide(r, false)}>
          驳回
        </Button>
      )}
      {r.allowedActions?.includes("cancel") && (
        <Button
          danger
          onClick={() =>
            action.open({
              title: "撤销申请",
              confirmText: "确认撤销申请",
              success: "申请已撤销",
              path: `/room-applications/${r.id}/cancel`,
              body: { expectedVersion: r.version },
              fields: [
                {
                  name: "reason",
                  label: "撤销原因",
                  type: "textarea",
                  required: r.applicantId !== user.userId,
                  max: 500,
                },
              ],
              danger: true,
              description: (
                <p>已批准的申请撤销后会释放该时段。需要修改内容时，请撤销后重新申请。</p>
              ),
            })
          }
        >
          撤销申请
        </Button>
      )}
    </Space>
  );
  const tabs = [
    { key: "mine", label: "我的申请" },
    ...(canAny(user, ["room_application:review_dept", "room_application:review_space"])
      ? [
          { key: "pending-review", label: "待我审批" },
          { key: "reviewed", label: "我已处理" },
        ]
      : []),
  ];
  const isReviewer = canAny(user, [
    "room_application:review_dept",
    "room_application:review_space",
  ]);
  const canRequest = can(user, "room_application:create");
  const emptyTitle =
    view === "pending-review"
      ? "目前没有待你审批的申请"
      : view === "reviewed"
      ? "你还没有处理过申请"
      : status
      ? "没有符合状态的申请"
      : "你还没有提交教室申请";
  return (
    <>
      <WorkflowHeading
        title={isReviewer ? "教室申请审批" : "教室申请"}
        action={
          canRequest ? (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setDraft(undefined);
                setTime(undefined);
                setAvailablePage(1);
                setCreating(true);
              }}
            >
              申请教室
            </Button>
          ) : undefined
        }
      />
      {!canRequest && !isReviewer && (
        <>
          {course.active && can(user, "seat:search") && (
            <section className="panel qx-qualification">
              <TimeFilter
                initial={savedSlot}
                maxHours={user.bookingLimits?.applicationMaxHours}
                searchLabel="查询整室空闲"
                loading={available.loading}
                onDraftChange={() => setTime(undefined)}
                onSearch={(value) => {
                  sessionStorage.setItem(key, JSON.stringify(value));
                  setTime(value);
                  available.reload();
                }}
              />
              {available.error && (
                <Alert
                  className="qx-denied"
                  type="warning"
                  showIcon
                  title={
                    (available.error as any).status === 403
                      ? "当前身份无权查询整室，未创建申请"
                      : available.error.message
                  }
                />
              )}
            </section>
          )}
          <section className="panel wf-qualification">
            <TeamOutlined aria-hidden="true" />
            <div>
              <h2>整间教室申请资格未开通</h2>
              <p>请联系管理员开通，已有申请仍可查看。</p>
            </div>
            <WorkflowSwitch role="SYSTEM_ADMIN" path={"/admin/users?grant=" + user.userId}>
              切换到管理员开通资格
            </WorkflowSwitch>
          </section>
        </>
      )}
      <Tabs
        activeKey={view}
        onChange={(v) => {
          setView(v);
          setStatus(undefined);
          setPage(1);
        }}
        items={tabs}
        tabBarExtraContent={
          <Button icon={<ReloadOutlined />} onClick={data.reload}>
            刷新
          </Button>
        }
      />
      <div className="list-toolbar wf-toolbar">
        {view !== "pending-review" && (
          <Select
            aria-label="申请状态"
            placeholder="全部状态"
            allowClear
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            options={[
              { value: "PENDING", label: "审批中" },
              { value: "APPROVED", label: "已批准" },
              { value: "REJECTED", label: "未通过" },
              { value: "EXPIRED", label: "已过期" },
              { value: "CANCELLED", label: "已取消" },
              { value: "COMPLETED", label: "已完成" },
            ]}
          />
        )}
      </div>
      <Failure error={data.error} onRetry={data.reload} />
      <LoadingBlock loading={data.loading}>
        <div className="wf-list">
          {items<RecordData>(data.data).map((record) => (
            <WorkflowCard
              key={record.id}
              title={record.purposeTitle}
              mark={<TeamOutlined aria-hidden="true" />}
              status={<Status value={record.status} />}
              actions={
                <Button
                  type={view === "pending-review" ? "primary" : "default"}
                  onClick={() => showDetail(record.id)}
                >
                  {view === "pending-review" ? "查看并处理" : "查看详情"}
                </Button>
              }
            >
              <p>
                {record.roomName} · {slotLabel(record.startAt, record.endAt)}
              </p>
              {record.status === "PENDING" && (
                <p className="wf-next">
                  {approvalStage(record)} · {dateTime(record.expiresAt)} 截止
                </p>
              )}
            </WorkflowCard>
          ))}
        </div>
        {(canRequest || isReviewer) && !data.loading && !data.error && !items(data.data).length && (
          <section className="panel">
            <EmptyState title={emptyTitle} description="" />
          </section>
        )}
      </LoadingBlock>
      <Pagination
        className="pagination"
        pageSize={12}
        current={page}
        total={data.data?.total || 0}
        onChange={setPage}
        hideOnSinglePage
        showSizeChanger={false}
      />
      <Drawer
        title={draft ? "重新申请教室" : "申请教室"}
        className="wf-drawer"
        destroyOnHidden
        open={creating}
        onClose={() => {
          setCreating(false);
          setTime(undefined);
        }}
        size={720}
      >
        <TimeFilter
          initial={savedSlot}
          searchLabel="查询可申请教室"
          onDraftChange={() => setTime(undefined)}
          onSearch={(value) => {
            setTime(value);
            setAvailablePage(1);
            available.reload();
          }}
          loading={available.loading}
          maxHours={user.bookingLimits?.applicationMaxHours || 8}
        />
        <Failure error={available.error} onRetry={available.reload} />
        {time && <p className="wf-tip">{slotLabel(time.startAt, time.endAt)}</p>}
        <LoadingBlock loading={available.loading}>
          <div className="available-rooms">
            {time &&
              items<Room>(available.data).map((r) => (
                <div className="available-room" key={r.id}>
                  <span className="room-icon">
                    <TeamOutlined />
                  </span>
                  <div>
                    <h3>{r.name}</h3>
                    <p>
                      {r.campusName} · {r.buildingName} · {r.seatCount} 座
                    </p>
                  </div>
                  <Button type="primary" onClick={() => create(r)}>
                    选择教室
                  </Button>
                </div>
              ))}
            {time &&
              !available.loading &&
              items(available.data).length === 0 &&
              !available.error && (
                <EmptyState title="该时段没有可申请的教室" description="请更换时段再试。" />
              )}
          </div>
        </LoadingBlock>
        {time && (
          <Pagination
            current={availablePage}
            pageSize={12}
            total={available.data?.total || 0}
            onChange={setAvailablePage}
            hideOnSinglePage
            showSizeChanger={false}
          />
        )}
      </Drawer>
      <Drawer
        title="申请详情"
        className="wf-drawer"
        open={!!id}
        onClose={() => showDetail()}
        size={580}
      >
        <Failure error={detail.error} onRetry={detail.reload} />
        <LoadingBlock loading={detail.loading}>
          {detail.data && (
            <>
              <div className="wf-title">
                <h2>{detail.data.purposeTitle}</h2>
                <Status value={detail.data.status} />
              </div>
              <p className="wf-place">
                {detail.data.roomName} · {slotLabel(detail.data.startAt, detail.data.endAt)}
              </p>
              <p className="wf-comment">{detail.data.purposeDescription}</p>
              {applicationNextStep(detail.data) && (
                <p className="wf-tip">{applicationNextStep(detail.data)}</p>
              )}
              <div className="wf-actions">{buttons(detail.data)}</div>
              <h3>审批进度</h3>
              <ApplicationProgress record={detail.data} />
              <Descriptions
                column={1}
                items={[
                  {
                    key: "id",
                    label: "申请编号",
                    children: <Identifier value={detail.data.id} />,
                  },
                  {
                    key: "expires",
                    label: "最晚审批时间",
                    children: dateTime(detail.data.expiresAt),
                  },
                ]}
              />
            </>
          )}
        </LoadingBlock>
      </Drawer>
      {action.dialog}
    </>
  );
}
