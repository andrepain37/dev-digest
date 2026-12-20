/* RunStatus — live SSE status for in-flight review runs. Subscribes to the
   run event streams and renders the shared LiveLogStream. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, LiveLogStream, type LogLine } from "@devdigest/ui";
import { useRunEvents, type ActiveRun } from "../../../../../../../lib/hooks/reviews";
import { LOG_HEIGHT } from "./constants";
import { s } from "./styles";

export function RunStatus({
  runs,
  onDone,
  onTrace,
  onCancel,
}: {
  runs: ActiveRun[];
  onDone?: () => void;
  onTrace?: (id: string) => void;
  onCancel?: (id: string) => void;
}) {
  const t = useTranslations("prReview.runStatus");
  // Leave browser connections free for polling and cancellation during large batches.
  const active = runs.filter((run) => !run.queued);
  const streams = active.slice(0, 4).map((run) => run.run_id);
  const { events, running, offline } = useRunEvents(streams, onDone);
  const [now, setNow] = React.useState(Date.now);

  React.useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  if (!runs.length) return null;

  const names = new Map(runs.map((run) => [run.run_id, run.agent_name ?? run.run_id.slice(0, 8)]));
  const latest = new Map(events.map((event) => [event.runId, event]));
  const log: LogLine[] = [...events]
    .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))
    .map((e) => ({
      t: e.t,
      k: e.kind as LogLine["k"],
      m: `[${names.get(e.runId) ?? e.runId.slice(0, 8)}] ${e.msg}`,
    }));

  return (
    <div style={s.wrap}>
      {runs.map(({ run_id: id, queued }) => {
        const event = queued ? undefined : latest.get(id);
        const data = event?.data;
        const limit = data && typeof data === "object" && "timeoutMs" in data ? data.timeoutMs : null;
        const warning = data && typeof data === "object" && "warnAfterMs" in data ? data.warnAfterMs : null;
        const elapsed = Math.max(0, Math.floor((now - (event?.timestamp ?? now)) / 1000));
        const long = typeof warning === "number" && elapsed * 1000 >= warning;
        const duration = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
        const disconnected = offline.includes(id);
        const stage = queued ? t("queued") : disconnected ? t("reconnecting") : event?.msg ?? t("connecting");
        return (
          <div key={id} style={s.row}>
            <strong>{names.get(id)}</strong>
            <span style={s.stage}>{stage}</span>
            {!disconnected && typeof limit === "number" && (
              <span style={s.timer}>{t("waiting", { elapsed, limit: limit / 1000 })}</span>
            )}
            {!disconnected && typeof warning === "number" && (
              <span style={long ? { ...s.timer, color: "var(--warn)" } : s.timer}>
                {long && <strong role="status">{t("longGeneration")} · </strong>}
                {t("generationTime", { duration })}
              </span>
            )}
            {onTrace && <Button kind="ghost" size="sm" icon="FileText" onClick={() => onTrace(id)}>{t("trace")}</Button>}
            {onCancel && <Button kind="danger" size="sm" icon="X" onClick={() => onCancel(id)}>{t("cancel")}</Button>}
          </div>
        );
      })}
      <LiveLogStream
        log={log}
        running={running}
        height={LOG_HEIGHT}
        elapsedLabel={running ? t("elapsed", { count: active.length }) : undefined}
      />
    </div>
  );
}
