import { useEffect, useState } from "react";
import { Alert, Button, Space } from "antd";
import { BookOutlined, ReloadOutlined } from "@ant-design/icons";
import { Failure, useData, LoadingBlock, shanghai } from "../components/business/common";
import { useCourse } from "../course";
import { WorkflowSwitch } from "./WorkflowParts";

export default function Display({ roomId }: { roomId: string }) {
  const course = useCourse();
  const params = new URLSearchParams(window.location.search);
  const reservation = params.get("reservation");
  const requested = params.get("actor") || "";
  const actor = ["STUDENT", "STUDENT2", "ROOM_APPLICANT"].includes(requested)
    ? requested
    : "STUDENT";
  const [visible, setVisible] = useState(true);
  const [localDay, setLocalDay] = useState(() => shanghai().format("YYYY-MM-DD"));
  const today = course.active ? shanghai(course.time).format("YYYY-MM-DD") : localDay;
  const code = useData<{ code: string; localDate: string }>(
    visible ? `/rooms/${encodeURIComponent(roomId)}/display-code` : null
  );
  const room = useData<{ name: string }>(`/rooms/${encodeURIComponent(roomId)}`);
  useEffect(() => {
    if (course.active) return;
    const now = shanghai();
    const timer = setTimeout(() => {
      setLocalDay(shanghai().format("YYYY-MM-DD"));
      code.reload();
    }, now.add(1, "day").startOf("day").diff(now) + 50);
    return () => clearTimeout(timer);
  }, [course.active, localDay, code.reload]);
  useEffect(() => {
    if (code.loading || !visible) return;
    const timer = setTimeout(code.reload, 60000);
    return () => clearTimeout(timer);
  }, [visible, code.loading, code.reload]);
  useEffect(() => {
    const hide = () => {
      setVisible(false);
      code.setData(undefined);
    };
    const restore = () => {
      if (document.hidden) return hide();
      setLocalDay(shanghai().format("YYYY-MM-DD"));
      setVisible(true);
      code.reload();
    };
    document.addEventListener("visibilitychange", restore);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      document.removeEventListener("visibilitychange", restore);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [code.reload, code.setData]);
  return (
    <div className="display-page wf-display">
      <BookOutlined aria-hidden="true" />
      <h1>{room.data?.name || "教室"} · 签到码</h1>
      <Failure error={room.error} onRetry={room.reload} />
      <Failure error={code.error} onRetry={code.reload} />
      <LoadingBlock loading={code.loading}>
        {visible && code.data && !code.error && code.data.localDate !== today && (
          <Alert type="warning" showIcon title="签到码已过期，请刷新" />
        )}
        {visible && code.data && !code.error && code.data.localDate === today && (
          <>
            <p>{shanghai(today + "T00:00:00+08:00").format("YYYY 年 M 月 D 日")}</p>
            <div className="display-code" aria-label={`今日签到码 ${code.data.code}`}>
              {code.data.code}
            </div>
            <h2>请在预约开始后 15 分钟内签到</h2>
          </>
        )}
      </LoadingBlock>
      <Space wrap>
        {course.active && (
          <WorkflowSwitch
            role={actor}
            path={
              reservation
                ? `/reservations?id=${encodeURIComponent(reservation)}`
                : "/reservations"
            }
          >
            切回学生签到
          </WorkflowSwitch>
        )}
        <Button
          aria-label="刷新签到码"
          icon={<ReloadOutlined aria-hidden="true" />}
          onClick={code.reload}
        >
          刷新签到码
        </Button>
        <Button href="/">返回工作台</Button>
      </Space>
    </div>
  );
}
