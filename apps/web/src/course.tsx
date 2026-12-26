import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Alert, App, Button, Drawer, Modal, Spin } from "antd";
import {
  ArrowRightOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
  DownOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
  TeamOutlined,
  ToolOutlined,
} from "@ant-design/icons";
import { Link } from "umi";
import {
  getApiV1AuthCourse,
  postApiV1AuthSwitch,
  postApiV1AuthRound,
  postApiV1AuthTime,
} from "./services/generated/core/api/auth";
import { clearCsrf, items } from "./services/api";
import {
  shanghai,
  slotLabel,
  Status,
  useData,
} from "./components/business/common";
import { useSession } from "./services/session";
import "./course.css";

const labels: Record<string, string> = {
  STUDENT: "学生",
  STUDENT2: "人文学院学生",
  ROOM_APPLICANT: "整室申请人",
  DEPT_APPROVER: "院系初审",
  SPACE_APPROVER: "教室复审",
  ROOM_ADMIN: "教室管理",
  PROPERTY_DISPATCHER: "维修调度",
  REPAIRER: "维修人员",
  PROPERTY_ADMIN: "物业验收",
  OPERATOR: "运营统计",
  SYSTEM_ADMIN: "权限管理",
};
export const roleTitle = (code: string) => labels[code] || code;
const destinations: Record<string, string> = {
  STUDENT: "/",
  STUDENT2: "/",
  ROOM_APPLICANT: "/applications",
  DEPT_APPROVER: "/applications",
  SPACE_APPROVER: "/applications",
  ROOM_ADMIN: "/admin/spaces",
  PROPERTY_DISPATCHER: "/repairs",
  REPAIRER: "/repairs",
  PROPERTY_ADMIN: "/repairs",
  OPERATOR: "/admin/statistics",
  SYSTEM_ADMIN: "/admin/users",
};
type Context = CoreAPI.CourseInfo & {
  active: boolean;
  busy: boolean;
  refresh: () => void;
  start: () => Promise<void>;
  switchTo: (code: string, path: string) => Promise<void>;
  advance: (iso: string) => Promise<void>;
};
const context = createContext<Context | null>(null);
export function useCourse() {
  return useContext(context)!;
}
export function CourseProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<CoreAPI.CourseInfo>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const gate = useRef(false);
  const { message } = App.useApp();
  const refresh = () =>
    getApiV1AuthCourse()
      .then((value) => {
        setState(value);
        setError(undefined);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    refresh();
    const update = (e: StorageEvent) => {
      if (e.key === "qixue.changed") window.location.replace("/");
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  if (error)
    return (
      <div className="initial-loading">
        <Alert title={error} type="error" />
        <Button onClick={refresh}>重新连接</Button>
      </div>
    );
  if (!state)
    return (
      <div className="initial-loading">
        <Spin />
      </div>
    );
  const transition = async (call: () => Promise<unknown>, to: string) => {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    try {
      await call();
      clearCsrf();
      try {
        localStorage.setItem("qixue.changed", crypto.randomUUID());
      } catch {}
      window.location.replace(
        to.startsWith("/") && !to.startsWith("//") ? to : "/"
      );
    } catch (e) {
      message.error((e as Error).message);
      gate.current = false;
      setBusy(false);
    }
  };
  const roundId = state.roundId || "";
  const value: Context = {
    ...state,
    busy,
    refresh,
    active: state.enabled && state.authorized,
    start: () => transition(() => postApiV1AuthRound({ roundId }), "/"),
    switchTo: (code, path) =>
      transition(() => postApiV1AuthSwitch({ code, roundId }), path),
    advance: (to) =>
      transition(
        () => postApiV1AuthTime({ roundId, from: state.time, to }),
        window.location.pathname + window.location.search
      ),
  };
  return <context.Provider value={value}>{children}</context.Provider>;
}

export function People({
  selected,
  choose,
}: {
  selected?: string;
  choose: (code: string) => void;
}) {
  const { people } = useCourse();
  return (
    <div className="qx-people">
      {Object.keys(labels).map((code) => {
        const p = people.find((p) => p.code === code);
        return p ? (
          <button
            type="button"
            key={code}
            aria-pressed={selected === code}
            onClick={() => choose(code)}
          >
            <span>{p.name}</span>
            {labels[code]}
          </button>
        ) : null;
      })}
    </div>
  );
}
export function NewRound() {
  const { start, busy } = useCourse();
  const { modal } = App.useApp();
  return (
    <Button
      icon={<ReloadOutlined />}
      disabled={busy}
      onClick={() =>
        modal.confirm({
          title: "开始新一轮？",
          content: "上轮记录将封存。新一轮从 08:00 开始，恢复初始座位与权限。",
          okText: "确认开始",
          cancelText: "继续本轮",
          onOk: start,
        })
      }
    >
      开始新一轮
    </Button>
  );
}
export function CourseTools() {
  const c = useCourse();
  const { user } = useSession();
  const [panel, open] = useState("");
  const now = shanghai(c.time);
  const next = now.add(1, "hour").startOf("hour");
  const times = [
    ...new Set(
      [5, 10, 15, 30, 60, 120, 1440]
        .map((m) => now.add(m, "minute").valueOf())
        .concat(next.valueOf())
    ),
  ].sort((a, b) => a - b);
  const selected = c.people.find((p) => p.id === user.userId)?.code;
  return (
    <div className="qx-tools">
      <Button icon={<ClockCircleOutlined />} onClick={() => open("clock")}>
        <span className="qx-date">{now.format("M月D日")}</span>
        {now.format("HH:mm")}
        <DownOutlined />
      </Button>
      <Button icon={<SwapOutlined />} onClick={() => open("who")}>
        <span>{user.displayName}</span>
        <span className="qx-role">{labels[selected || ""]}</span>
      </Button>
      <Drawer
        title="切换身份"
        size={496}
        open={panel === "who"}
        onClose={() => open("")}
      >
        <People
          selected={selected}
          choose={(code) => c.switchTo(code, destinations[code])}
        />
        <div className="qx-round">
          <Button
            onClick={() =>
              c.switchTo("SYSTEM_ADMIN", "/admin/roles?grant=STUDENT")
            }
            icon={<SafetyCertificateOutlined />}
          >
            新建角色并授权
          </Button>
          <NewRound />
        </div>
      </Drawer>
      <Modal
        title="推进演示时间"
        open={panel === "clock"}
        footer={null}
        onCancel={() => open("")}
      >
        <div className="qx-time">{now.format("M月D日 HH:mm")}</div>
        <div className="qx-times">
          {times.map((t) => (
            <Button
              key={t}
              disabled={c.busy}
              onClick={() => c.advance(shanghai(t).toISOString())}
            >
              {shanghai(t).format(
                now.isSame(shanghai(t), "day") ? "HH:mm" : "明天 HH:mm"
              )}
              　+
              {(t - now.valueOf()) / 60000 < 60
                ? (t - now.valueOf()) / 60000 + " 分钟"
                : (t - now.valueOf()) / 3600000 + " 小时"}
            </Button>
          ))}
        </div>
      </Modal>
    </div>
  );
}
export function CourseHome() {
  const c = useCourse();
  const { user } = useSession();
  const records = useData<any>("/reservations?page=1&size=12");
  const now = shanghai(c.time);
  const current = items(records.data)
    .filter((r) => ["CHECKED_IN", "RESERVED"].includes(r.status))
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  return (
    <div className="qx-home">
      <div className="qx-hero">
        <h1>
          {now.hour() < 12 ? "上午好" : now.hour() < 18 ? "下午好" : "晚上好"}，
          {user.displayName}
        </h1>
        <Link to="/seats">
          查找空座 <ArrowRightOutlined />
        </Link>
      </div>
      <div className="qx-quick">
        <Link to="/reservations">
          <CalendarOutlined />
          我的预约
        </Link>
        <Link to="/applications">
          <TeamOutlined />
          整室申请
        </Link>
        <Link to="/repairs">
          <ToolOutlined />
          设施报修
        </Link>
      </div>
      <section className="panel qx-arrange">
        <h2>近期预约</h2>
        {records.error ? (
          <Alert type="error" title={records.error.message} />
        ) : records.loading ? (
          <Spin />
        ) : current.length ? (
          current.map((r) => (
            <Link key={r.id} to={"/reservations?id=" + r.id}>
              <b>
                {r.roomName} · {r.seatCode}
              </b>
              <span>{slotLabel(r.startAt, r.endAt)}</span>
              <Status value={r.status} />
              <ArrowRightOutlined />
            </Link>
          ))
        ) : (
          <p>暂无预约</p>
        )}
      </section>
      <div className="qx-round">
        <Button
          icon={<SafetyCertificateOutlined />}
          onClick={() =>
            c.switchTo("SYSTEM_ADMIN", "/admin/roles?grant=STUDENT")
          }
        >
          新建角色并授权
        </Button>
        <NewRound />
      </div>
    </div>
  );
}
