import { useEffect, useState } from "react";
import { Alert, Button, DatePicker, Pagination, Select, Switch, Tooltip } from "antd";
import {
  EnvironmentOutlined,
  ThunderboltFilled,
  SearchOutlined,
  ClockCircleOutlined,
  CalendarOutlined,
  ArrowRightOutlined,
} from "@ant-design/icons";
import { history } from "umi";
import { can } from "../access";
import { items, query } from "../services/api";
import { useSession } from "../services/session";
import { useCourse } from "../course";
import {
  useData,
  useAction,
  LoadingBlock,
  Failure,
  EmptyState,
  dayjs,
  shanghai,
  slotLabel,
} from "../components/business/common";
import { WorkflowHeading } from "./WorkflowParts";
import type { Seat, Room, Page } from "../services/types";

type Slot = { startAt: string; endAt: string };
function defaultSlot(active: boolean, time: string, maxHours: number): Slot {
  const now = shanghai(active ? time : undefined);
  const next = now.startOf("hour").add(1, "hour");
  const start =
    active && next.isSame(now, "day") && next.hour() < 22
      ? next.hour(Math.max(8, next.hour()))
      : now.add(1, "day").startOf("day").hour(9);
  const hours = active ? 1 : Math.min(2, maxHours);
  return { startAt: start.format(), endAt: start.add(hours, "hour").format() };
}

export function TimeFilter({
  onSearch,
  onDraftChange,
  searchLabel = "查询可预约座位",
  loading,
  maxHours = 4,
  initial,
}: {
  onSearch: (value: Slot) => void;
  onDraftChange?: () => void;
  searchLabel?: string;
  loading?: boolean;
  maxHours?: number;
  initial?: Slot;
}) {
  const course = useCourse();
  const now = shanghai(course.active ? course.time : undefined);
  const [preset] = useState(() => initial || defaultSlot(course.active, course.time, maxHours));
  const [date, setDate] = useState(() => shanghai(preset.startAt));
  const [start, setStart] = useState(() => shanghai(preset.startAt).hour());
  const [duration, setDuration] = useState(() =>
    shanghai(preset.endAt).diff(shanghai(preset.startAt), "hour")
  );
  useEffect(() => {
    setDuration((d) => Math.min(d, maxHours));
  }, [maxHours]);
  const startAt = dayjs.tz(
    `${date.format("YYYY-MM-DD")} ${String(start).padStart(2, "0")}:00`,
    "Asia/Shanghai"
  );
  const endAt = startAt.add(duration, "hour");
  const timeError = !startAt.isAfter(now)
    ? "请选择未来的整点"
    : endAt.isAfter(now.add(14, "day"))
    ? "结束时间须在未来 14 天内"
    : undefined;
  return (
    <>
      <div className="time-filter wf-time">
        <label>
          使用日期
          <DatePicker
            aria-label="使用日期"
            value={date}
            onChange={(v) => {
              if (!v) return;
              setDate(v);
              if (v.format("YYYY-MM-DD") === now.format("YYYY-MM-DD") && start <= now.hour()) {
                setStart(Math.min(23, now.hour() + 1));
              }
              onDraftChange?.();
            }}
            allowClear={false}
            showNow={false}
            disabledDate={(v) =>
              v.format("YYYY-MM-DD") < now.format("YYYY-MM-DD") ||
              v.format("YYYY-MM-DD") > now.add(14, "day").format("YYYY-MM-DD")
            }
            format="MM月DD日 ddd"
          />
        </label>
        <label>
          开始时间
          <Select
            aria-label="开始时间"
            value={start}
            onChange={(value) => {
              setStart(value);
              onDraftChange?.();
            }}
            options={Array.from({ length: 24 }, (_, i) => ({
              label: `${String(i).padStart(2, "0")}:00`,
              value: i,
              disabled: !startAt.hour(i).isAfter(now),
            }))}
          />
        </label>
        <label>
          使用时长
          <Select
            aria-label="使用时长"
            value={duration}
            onChange={(value) => {
              setDuration(value);
              onDraftChange?.();
            }}
            options={Array.from({ length: maxHours }, (_, i) => ({
              label: `${i + 1} 小时`,
              value: i + 1,
              disabled: startAt.add(i + 1, "hour").isAfter(now.add(14, "day")),
            }))}
          />
        </label>
        <Button
          type="primary"
          icon={<SearchOutlined aria-hidden="true" />}
          aria-label={searchLabel}
          loading={loading}
          disabled={!!timeError}
          onClick={() => onSearch({ startAt: startAt.format(), endAt: endAt.format() })}
        >
          {searchLabel}
        </Button>
      </div>
      {timeError && (
        <div className="wf-warning" role="alert">
          {timeError}
        </div>
      )}
    </>
  );
}

const unavailable: Record<string, string> = {
  DISABLED: "已停用",
  OCCUPIED: "已占用",
  OUTSIDE_OPENING_HOURS: "教室未开放",
  USER_CONFLICT: "你在这个时段已有预约",
};

export default function Seats() {
  const { user } = useSession();
  const course = useCourse();
  const mayReserve = can(user, "reservation:create");
  const maxHours = user.bookingLimits?.reservationMaxHours || 4;
  const params = new URLSearchParams(window.location.search);
  const repeatSeatId = params.get("seatId");
  const [room, setRoom] = useState<string | undefined>(params.get("roomId") || undefined);
  const [time, setTime] = useState<Slot | undefined>(() => {
    if (repeatSeatId) return;
    const start = params.get("startAt");
    const end = params.get("endAt");
    if (
      start &&
      end &&
      dayjs(start).isValid() &&
      dayjs(end).isValid() &&
      shanghai(start).isAfter(shanghai(course.active ? course.time : undefined))
    ) {
      const hours = shanghai(end).diff(shanghai(start), "hour", true);
      if (
        hours > 0 &&
        hours <= maxHours &&
        Number.isInteger(hours) &&
        shanghai(start).isSame(shanghai(start).startOf("hour")) &&
        shanghai(end).diff(shanghai(course.active ? course.time : undefined), "day", true) <= 14
      ) {
        return { startAt: shanghai(start).format(), endAt: shanghai(end).format() };
      }
    }
    return defaultSlot(course.active, course.time, maxHours);
  });
  const [manual, setManual] = useState(false);
  const [power, setPower] = useState(false);
  const [campus, setCampus] = useState<string>();
  const [building, setBuilding] = useState<string>();
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string>();
  const rooms = useData<Page<Room>>("/rooms?size=100");
  const campuses = useData("/campuses");
  const buildings = useData("/buildings");
  const inCampus = items(buildings.data).filter((b) => !campus || b.campusId === campus);
  const filtered = items<Room>(rooms.data).filter(
    (r) =>
      (!building || r.buildingId === building) &&
      (!campus || inCampus.some((b) => b.id === r.buildingId))
  );

  // Search across rooms first, then fetch the full map for just the displayed room.
  const results = useData<Page<Seat>>(
    time
      ? "/availability/seats?" +
          query({
            ...time,
            hasPower: power || undefined,
            roomId: room,
            campusId: campus,
            buildingId: building,
            page,
            size: 60,
          })
      : null
  );
  const matches = items<Seat>(results.data);
  const roomId = room || matches[0]?.roomId || (results.data ? filtered[0]?.id : undefined);
  const grid = useData<{ seats: Seat[] }>(
    time && roomId ? `/rooms/${encodeURIComponent(roomId)}/availability?${query(time)}` : null
  );
  const location = filtered.find((r) => r.id === roomId);
  const roomName = location?.name || matches[0]?.roomName || "自习教室";
  const seats = grid.data?.seats || [];
  const free = seats.filter((s) => s.available && (!power || s.hasPower));
  const choice = picked || repeatSeatId;
  const selected = !mayReserve ? undefined : choice ? free.find((s) => s.id === choice) : free[0];
  const seatGone = repeatSeatId && mayReserve && !picked && !selected;
  const action = useAction(() => history.push("/reservations"));
  const pick = (seat: Seat) => {
    if (!mayReserve || !time || !seat.available) return;
    setPicked(seat.id);
    action.open({
      title: "确认预约",
      confirmText: "确认预约这个座位",
      path: "/reservations",
      body: { seatId: seat.seatId || seat.id, ...time },
      success: "预约成功，请按时到教室签到",
      description: (
        <div className="wf-ticket">
          <h3>
            {roomName} · {seat.code} 号座位
          </h3>
          <p>{slotLabel(time.startAt, time.endAt)}</p>
          <p>
            请在 {shanghai(time.startAt).add(15, "minute").format("HH:mm")}{" "}
            前到教室签到，逾时将释放座位。
          </p>
        </div>
      ),
    });
  };
  const reset = () => {
    setPage(1);
    setPicked(undefined);
  };
  const problem = grid.error || results.error;
  const refreshing = grid.loading || results.loading;
  const ready = !!time && !!grid.data && !!results.data && !problem;
  const changeRoom = (value?: string) => {
    setRoom(value);
    reset();
  };
  const options = filtered.map((r) => ({ value: r.id, label: r.name }));
  if (room && !location)
    options.push({ value: room, label: rooms.loading ? "正在加载教室" : "所选教室" });
  for (const match of matches) {
    if (!options.some((r) => r.value === match.roomId)) {
      options.push({ value: match.roomId, label: match.roomName });
    }
  }
  const reasons = new Set(
    seats.filter((s) => !s.available).map((s) => unavailable[s.unavailableReason] || "不可约")
  );
  return (
    <>
      <WorkflowHeading title="查找座位" />
      {!mayReserve && (
        <Alert
          className="mb-20"
          type="info"
          showIcon
          title="可查看空位，预约资格请联系管理员开通"
        />
      )}
      {repeatSeatId && !time && (
        <Alert className="mb-20" type="info" showIcon title="已带入上次使用的教室与座位" />
      )}
      <section className="panel wf-search">
        <TimeFilter
          maxHours={maxHours}
          initial={time}
          onDraftChange={() => {
            setTime(undefined);
            reset();
          }}
          onSearch={(v) => {
            setManual(true);
            setTime(v);
            reset();
            results.reload();
            grid.reload();
          }}
          loading={manual && results.loading}
        />
        <div className="wf-places">
          <Select
            aria-label="校区"
            placeholder="全部校区"
            allowClear
            showSearch
            optionFilterProp="label"
            value={campus}
            onChange={(v) => {
              setCampus(v);
              setBuilding(undefined);
              changeRoom();
            }}
            loading={campuses.loading}
            options={items(campuses.data).map((c) => ({ value: c.id, label: c.name }))}
          />
          <Select
            aria-label="楼宇"
            placeholder="全部楼宇"
            allowClear
            showSearch
            optionFilterProp="label"
            value={building}
            onChange={(v) => {
              setBuilding(v);
              changeRoom();
            }}
            loading={buildings.loading}
            options={inCampus.map((b) => ({ value: b.id, label: b.name }))}
          />
          <Select
            aria-label="教室"
            placeholder="全部教室"
            allowClear
            showSearch
            optionFilterProp="label"
            value={room}
            onChange={changeRoom}
            loading={rooms.loading}
            options={options}
          />
          <label>
            <ThunderboltFilled /> 仅带插座
            <Switch
              aria-label="仅显示带插座的座位"
              checked={power}
              onChange={(v) => {
                setPower(v);
                reset();
              }}
            />
          </label>
        </div>
        <Failure
          error={campuses.error || buildings.error || rooms.error}
          onRetry={() => {
            campuses.reload();
            buildings.reload();
            rooms.reload();
          }}
        />
      </section>
      <Failure
        error={problem}
        onRetry={() => {
          results.reload();
          grid.reload();
        }}
      />
      <LoadingBlock loading={refreshing}>
        {ready && (
          <div className="wf-seat-layout">
            <section className="panel wf-map">
              <div className="wf-map-head">
                <h2>{options.length > 1 ? "座位图" : roomName}</h2>
                <span>
                  可选 {free.length} / {seats.length}
                </span>
              </div>
              <div className="wf-room-tabs">
                {options.length > 1 &&
                  options.map((item) => (
                    <button
                      key={item.value}
                      aria-pressed={roomId === item.value}
                      onClick={() => changeRoom(item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
              </div>
              {seats.length > 0 && (
                <>
                  <div className={seats.length === 10 ? "wf-seats ten" : "wf-seats"}>
                    {seats.map((s) => {
                      const excluded = power && !s.hasPower;
                      const reason = excluded
                        ? "无插座"
                        : !s.available
                        ? unavailable[s.unavailableReason] || "不可约"
                        : "";
                      const name = `${roomName} ${s.code} 号座位${s.hasPower ? "，带插座" : ""}`;
                      return (
                        <Tooltip key={s.id} title={reason || undefined}>
                          <button
                            className={"seat" + (selected?.id === s.id ? " selected" : "")}
                            aria-label={reason ? name + "，" + reason : "预约 " + name}
                            aria-pressed={selected?.id === s.id}
                            disabled={!mayReserve || !!reason || refreshing}
                            onClick={() => pick(s)}
                          >
                            <strong>{s.code}</strong>
                            {s.hasPower && <ThunderboltFilled />}
                          </button>
                        </Tooltip>
                      );
                    })}
                  </div>
                  <div className="wf-legend">
                    <span>
                      <i /> 可预约
                    </span>
                    <span>
                      <i className="chosen" /> 已选
                    </span>
                    <span>
                      <ThunderboltFilled /> 插座
                    </span>
                    {(reasons.size > 0 || power) && (
                      <span>
                        <i className="blocked" />{" "}
                        {[...reasons, ...(power ? ["无插座"] : [])].join(" / ")}
                      </span>
                    )}
                  </div>
                </>
              )}
              {!free.length && (
                <div className="wf-warning" role="status">
                  {seats.length === 0 ? "这间教室还没有座位" : "当前时段没有符合条件的空位"}
                </div>
              )}
              {!room && (results.data?.total || 0) > 60 && (
                <Pagination
                  current={page}
                  pageSize={60}
                  total={results.data?.total}
                  showSizeChanger={false}
                  onChange={(v) => {
                    setPage(v);
                    setPicked(undefined);
                  }}
                />
              )}
            </section>
            <aside className="panel wf-summary">
              <h2>预约信息</h2>
              <div className="wf-number" aria-live="polite">
                {selected?.code || "待选座"}
              </div>
              <p>
                <EnvironmentOutlined /> {location?.buildingName || matches[0]?.buildingName}{" "}
                {roomName}
              </p>
              <p>
                <CalendarOutlined /> {slotLabel(time.startAt, time.endAt)}
              </p>
              {seatGone && <div className="wf-warning">原座位不可用，请重新选座</div>}
              {mayReserve && selected && (
                <Button block type="primary" disabled={refreshing} onClick={() => pick(selected)}>
                  确认预约 <ArrowRightOutlined />
                </Button>
              )}
              <p>
                <ClockCircleOutlined /> 开始后 15 分钟内签到
              </p>
            </aside>
          </div>
        )}
        {!problem && !ready && !refreshing && (
          <section className="panel">
            <EmptyState
              title={time ? "没有符合条件的教室" : "等待查询新时段"}
              description={time ? "试试其他校区或楼宇" : "点击“查询可预约座位”更新座位图"}
            />
          </section>
        )}
      </LoadingBlock>
      {action.dialog}
    </>
  );
}
