import { CheckOutlined, CloseOutlined, SwapOutlined } from "@ant-design/icons";
import { useState, type ReactNode } from "react";
import { Button } from "antd";
import { useCourse } from "../course";
import { useSession } from "../services/session";
import "../workflows.css";

export function WorkflowHeading({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <header className="wf-heading">
      <h1>{title}</h1>
      {action}
    </header>
  );
}

export function WorkflowCard({
  title,
  status,
  mark,
  actions,
  reservationId,
  children,
}: {
  title: ReactNode;
  status: ReactNode;
  mark: ReactNode;
  actions: ReactNode;
  reservationId?: string;
  children: ReactNode;
}) {
  return (
    <article className="panel wf-card" data-reservation-id={reservationId}>
      <div className="wf-mark">{mark}</div>
      <div className="wf-body">
        <div className="wf-title">
          <h3>{title}</h3>
          {status}
        </div>
        {children}
      </div>
      <div className="wf-actions">{actions}</div>
    </article>
  );
}

export type WorkflowStep = {
  title: string;
  state: "complete" | "current" | "waiting" | "stopped";
  detail?: ReactNode;
};
export function WorkflowSteps({ label, steps }: { label: string; steps: WorkflowStep[] }) {
  return (
    <ol className="wf-steps" aria-label={label}>
      {steps.map(({ title, state, detail }, i) => (
        <li key={title} className={state} aria-current={state === "current" ? "step" : undefined}>
          <span className="wf-node" aria-hidden="true">
            {state === "complete" ? (
              <CheckOutlined />
            ) : state === "stopped" ? (
              <CloseOutlined />
            ) : (
              i + 1
            )}
          </span>
          <div>
            <strong>{title}</strong>
            {detail}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function setWorkflowLocation(values: Record<string, string | undefined>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url.pathname + url.search);
}

export function WorkflowSwitch({
  role,
  path,
  children,
}: {
  role?: string;
  path: string;
  children: ReactNode;
}) {
  const course = useCourse();
  const { user } = useSession();
  const [busy, setBusy] = useState(false);
  const person = course.people.find((p) => p.code === role);
  if (!course.active || !person || person.id === user.userId) return null;
  return (
    <Button
      className="wf-switch"
      icon={<SwapOutlined aria-hidden="true" />}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await course.switchTo(person.code, path);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </Button>
  );
}
