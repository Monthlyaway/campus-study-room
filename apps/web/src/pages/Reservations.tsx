import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  DatePicker,
  Drawer,
  Pagination,
  Select,
  Space,
  Tabs,
  Descriptions,
} from "antd";
import {
  ReloadOutlined,
  ArrowRightOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import { history } from "umi";
import { can } from "../access";
import { useCourse } from "../course";
import {
  WorkflowHeading,
  WorkflowCard,
  WorkflowSwitch,
  setWorkflowLocation,
} from "./WorkflowParts";
import { useSession } from "../services/session";
import { items, query } from "../services/api";
import {
  useData,
  useAction,
  LoadingBlock,
  Failure,
  EmptyState,
  Status,
  dateTime,
  slotLabel,
  Identifier,
  statusLabels,
  shanghai,
} from "../components/business/common";
import type { Page, RecordData } from "../services/types";
function reservationNextStep(record: RecordData) {
  const start = shanghai(record.startAt);
  if (record.status === "RESERVED")
    return record.allowedActions?.includes("check-in")
      ? `请在 ${start.add(15, "minute").format("HH:mm")} 前输入教室签到码`
      : `签到时段 ${start.format("HH:mm")} – ${start.add(15, "minute").format("HH:mm")} 前`;
  if (record.status === "CHECKED_IN") return "已签到，到时自动结束";
  if (record.cancelReason === "MAINTENANCE" || record.status === "INTERRUPTED")
    return "因维修停止使用，不计未签到";
  if (record.status === "NO_SHOW") return "签到已超时，座位已释放";
  if (record.cancelReason === "ADMIN_CANCEL") return "管理员已取消预约";
  return null;
}

function CheckInGuide({ record }: { record: RecordData }) {
  const course = useCourse();
  const { user } = useSession();
  const [busy, setBusy] = useState(false);
  if (!course.active) return null;
  if (record.status === "CHECKED_IN")
    return (
      <Button type="primary" onClick={() => history.push("/applications")}>
        去申请整间教室
      </Button>
    );
  if (record.status !== "RESERVED") return null;
  const person = course.people.find((p) => p.id === user.userId);
  if (!person) return null;
  const start = shanghai(record.startAt);
  if (start.isAfter(shanghai(course.time))) {
    return (
      <Button
        type="primary"
        icon={<ClockCircleOutlined aria-hidden="true" />}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await course.advance(start.format());
          } finally {
            setBusy(false);
          }
        }}
      >
        推进到{" "}
        {start.format(start.isSame(shanghai(course.time), "day") ? "HH:mm" : "MM月DD日 HH:mm")}
      </Button>
    );
  }
  if (!record.allowedActions?.includes("check-in")) return null;
  return (
    <WorkflowSwitch
      role="ROOM_ADMIN"
      path={`/display/${record.roomId}?${query({ reservation: record.id, actor: person.code })}`}
    >
      查看签到屏
    </WorkflowSwitch>
  );
}
export default function Reservations() {
  const { user } = useSession();
  const course = useCourse();
  const maySearch = can(user, "seat:search");
  const [tab, setTab] = useState("bookings");
  const [status, setStatus] = useState<string>();
  const [range, setRange] = useState<any>();
  const [page, setPage] = useState(1);
  const [id, setId] = useState<string | undefined>(
    new URLSearchParams(window.location.search).get("id") || undefined
  );
  const data = useData<Page<RecordData>>(
    `${tab === "violations" ? "/violations" : "/reservations"}?${query({
      page,
      size: 12,
      status: tab === "bookings" ? status : undefined,
      startFrom:
        tab === "bookings" && range?.[0]
          ? range[0].format("YYYY-MM-DD") + "T00:00:00+08:00"
          : undefined,
      startTo:
        tab === "bookings" && range?.[1]
          ? range[1].add(1, "day").format("YYYY-MM-DD") + "T00:00:00+08:00"
          : undefined,
    })}`
  );
  const detail = useData<RecordData>(id ? `/reservations/${encodeURIComponent(id)}` : null);
  const showDetail = (next?: string) => {
    setId(next);
    setWorkflowLocation({ id: next });
  };
  // Refresh permissions at time boundaries without guessing allowed actions locally.
  useEffect(() => {
    if (course.active) return;
    const now = shanghai();
    const records = [...items<RecordData>(data.data), ...(detail.data ? [detail.data] : [])];
    const times = records.flatMap((r) =>
      r.status === "RESERVED"
        ? [shanghai(r.startAt), shanghai(r.startAt).add(15, "minute")]
        : r.status === "CHECKED_IN"
        ? [shanghai(r.endAt)]
        : []
    );
    const next = Math.min(...times.map((t) => t.diff(now)).filter((ms) => ms > 0));
    if (!Number.isFinite(next)) return;
    const interval = window.setTimeout(() => {
      data.reload();
      detail.reload();
    }, next + 500);
    return () => window.clearTimeout(interval);
  }, [course.active, data.data, detail.data, data.reload, detail.reload]);
  const action = useAction(() => {
    data.reload();
    detail.reload();
  });
  const controls = (r: RecordData) => (
    <Space wrap>
      <CheckInGuide record={r} />
      {r.allowedActions?.includes("check-in") && (
        <Button
          type="primary"
          onClick={() =>
            action.open({
              title: "输入教室签到码",
              confirmText: "确认签到",
              path: `/reservations/${r.id}/check-in`,
              body: { expectedVersion: r.version },
              fields: [
                {
                  name: "roomCode",
                  label: "教室当日签到码",
                  required: true,
                  max: 32,
                  placeholder: "输入教室屏幕上的 8 位编码…",
                },
              ],
              description: (
                <p>
                  {r.roomName} · {r.seatCode} 号座位
                  <br />
                  {slotLabel(r.startAt, r.endAt)}
                </p>
              ),
              success: "签到成功，祝你学习顺利",
            })
          }
        >
          立即签到
        </Button>
      )}
      {r.allowedActions?.includes("cancel") && (
        <Button
          danger
          onClick={() =>
            action.open({
              title: "取消这次预约？",
              confirmText: "确认取消预约",
              success: "预约已取消，座位已释放",
              path: `/reservations/${r.id}/cancel`,
              body: { expectedVersion: r.version },
              danger: true,
              description: (
                <p>
                  {r.roomName} · {r.seatCode} 号座位
                  <br />
                  {slotLabel(r.startAt, r.endAt)}
                  <br />
                  取消后会释放这个座位，其他同学可以预约。
                </p>
              ),
            })
          }
        >
          取消预约
        </Button>
      )}
      {maySearch && can(user, "reservation:create") && (
        <Button
          onClick={() => {
            history.push(`/seats?roomId=${r.roomId}&seatId=${r.seatId}`);
          }}
        >
          再次预约
        </Button>
      )}
    </Space>
  );
  return (
    <>
      <WorkflowHeading
        title="我的座位预约"
        action={
          maySearch ? (
            <Button type="primary" onClick={() => history.push("/seats")}>
              去选座 <ArrowRightOutlined />
            </Button>
          ) : undefined
        }
      />
      <Tabs
        activeKey={tab}
        onChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        items={[
          { key: "bookings", label: "预约记录" },
          { key: "violations", label: "未签到记录" },
        ]}
      />
      {tab === "bookings" && (
        <div className="list-toolbar wf-toolbar">
          <Select
            aria-label="预约状态"
            placeholder="全部状态"
            allowClear
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              "RESERVED",
              "CHECKED_IN",
              "COMPLETED",
              "CANCELLED",
              "NO_SHOW",
              "INTERRUPTED",
            ].map((v) => ({ value: v, label: statusLabels[v] }))}
          />
          <DatePicker.RangePicker
            value={range}
            aria-label="预约开始日期范围"
            placeholder={["开始日期", "结束日期"]}
            onChange={(v) => {
              setRange(v);
              setPage(1);
            }}
          />
          {(status || range) && (
            <Button
              onClick={() => {
                setStatus(undefined);
                setRange(undefined);
                setPage(1);
              }}
            >
              清除筛选
            </Button>
          )}
          <Button icon={<ReloadOutlined />} onClick={data.reload}>
            刷新
          </Button>
        </div>
      )}
      {tab === "violations" && (
        <Alert className="mb-20" type="info" showIcon title="维修取消或中断不计入未签到" />
      )}
      <Failure error={data.error} onRetry={data.reload} />
      <LoadingBlock loading={data.loading}>
        <div className="wf-list">
          {items<RecordData>(data.data).map((r) => (
            <WorkflowCard
              key={r.id}
              reservationId={r.id}
              title={
                r.roomName
                  ? r.roomName + (r.seatCode ? " · " + r.seatCode + " 号座位" : "")
                  : "未签到记录"
              }
              status={<Status value={r.status || "NO_SHOW"} />}
              mark={<CalendarOutlined aria-hidden="true" />}
              actions={
                <>
                  {tab === "bookings" && controls(r)}
                  <Button onClick={() => showDetail(r.reservationId || r.id)}>查看详情</Button>
                </>
              }
            >
              <p>
                {r.buildingName && r.buildingName + " · "}
                {r.startAt ? slotLabel(r.startAt, r.endAt) : dateTime(r.occurredAt)}
              </p>
              {tab === "bookings" && reservationNextStep(r) && (
                <p className="wf-next">{reservationNextStep(r)}</p>
              )}
            </WorkflowCard>
          ))}
        </div>
        {!data.loading && !data.error && items(data.data).length === 0 && (
          <div className="panel">
            <EmptyState
              title={
                tab === "violations"
                  ? "没有未签到记录"
                  : status || range
                  ? "没有符合筛选条件的预约"
                  : "还没有预约记录"
              }
              description={
                tab === "violations"
                  ? ""
                  : status || range
                  ? "试试其他状态或日期，也可以清除筛选查看全部记录。"
                  : ""
              }
              action={
                tab === "bookings" && (status || range) ? (
                  <Button
                    onClick={() => {
                      setStatus(undefined);
                      setRange(undefined);
                      setPage(1);
                    }}
                  >
                    清除筛选
                  </Button>
                ) : tab === "bookings" && maySearch ? (
                  <Button type="primary" onClick={() => history.push("/seats")}>
                    查找座位
                  </Button>
                ) : undefined
              }
            />
          </div>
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
        title="预约详情"
        className="wf-drawer"
        open={!!id}
        onClose={() => showDetail()}
        size={520}
      >
        <Failure error={detail.error} onRetry={detail.reload} />
        <LoadingBlock loading={detail.loading}>
          {detail.data && (
            <>
              <Status value={detail.data.status} />
              <h2>
                {detail.data.roomName} · {detail.data.seatCode} 号
              </h2>
              <Descriptions
                column={1}
                items={[
                  {
                    key: "id",
                    label: "预约编号",
                    children: <Identifier value={detail.data.id} />,
                  },
                  {
                    key: "time",
                    label: "使用时段",
                    children: slotLabel(detail.data.startAt, detail.data.endAt),
                  },
                  {
                    key: "in",
                    label: "签到时间",
                    children: detail.data.checkedInAt
                      ? dateTime(detail.data.checkedInAt)
                      : "尚未签到",
                  },
                  ...(detail.data.cancelReason
                    ? [
                        {
                          key: "reason",
                          label: "取消原因",
                          children:
                            (
                              {
                                USER_CANCEL: "本人取消",
                                MAINTENANCE: "教室维修",
                                ADMIN_CANCEL: "管理取消",
                              } as Record<string, string>
                            )[detail.data.cancelReason] || detail.data.cancelReason,
                        },
                      ]
                    : []),
                ]}
              />
              {reservationNextStep(detail.data) && (
                <p className="wf-tip">{reservationNextStep(detail.data)}</p>
              )}
              {controls(detail.data)}
            </>
          )}
        </LoadingBlock>
      </Drawer>
      {action.dialog}
    </>
  );
}
