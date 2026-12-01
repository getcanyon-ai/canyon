import { useEffect, useState } from "react";
import { getTelemetry, putTelemetry, said, type TelemetryState } from "../api";
import { S } from "../strings";
import { ago } from "../ui/Age";
import { AskFirst } from "../ui/AskFirst";
import { Switch } from "../ui/Switch";
import { useSaveChoice } from "../ui/Saved";

// Telemetry (#2807; contracts/routes.md, Telemetry): Settings › Telemetry, an admin's alone: a member's screen never asks
// the routes, which would answer 403. It is on by default, and no screen marks it seen (the owner, 2026-11-12).

const FIELDS = "https://www.getcanyon.ai/docs/org/usage-reports/";
const CARD = "rounded-xl border border-border bg-surface-2 px-3.5 py-3";

const OFF: Record<NonNullable<TelemetryState["off_because"]>, string> = {
  env: S.telemetryOffEnv, admin: S.telemetryOffAdmin, unreachable: S.telemetryOffUnreachable,
};

const day = (at: string, more: Intl.DateTimeFormatOptions = {}) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", ...more });

// retrying is the line while no report has reached the collector: the next try and the last day, in the reader's time.
const retrying = (next: string, until: string) =>
  S.telemetryRetrying.replace("<when>", () => day(next, { hour: "2-digit", minute: "2-digit" })).replace("<day>", () => day(until));

export const statusLine = (s: TelemetryState) => (s.enabled ? (s.next_try_at && s.gives_up_at ? retrying(s.next_try_at, s.gives_up_at) : S.telemetryOn) : s.off_because === undefined ? S.telemetryOffDone : OFF[s.off_because]);

// Report is a report one field to a line, its keys in the order and its values as the host's string holds the send's
// bytes, in a box that scrolls (wave 1); one it can't read as JSON stays as the string holds it.
const fields = (sent: string) => {
  try {
    return JSON.stringify(JSON.parse(sent), null, 2);
  } catch {
    return sent;
  }
};
function Report({ sent }: { sent: string }) {
  return <pre className="mt-1 max-h-80 overflow-auto rounded-lg bg-surface px-2.5 py-2 font-mono text-sm whitespace-pre">{fields(sent)}</pre>;
}

// TelemetrySettings is Settings › Telemetry: on or off and why, what a report holds and when the last went, Turn off
// or Turn on, then the next report and the last one sent, one field to a line.
export function TelemetrySettings() {
  const [state, setState] = useState<TelemetryState | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const turn = useSaveChoice(); // a choice: it saves as it is made, and says so (D16)
  const [asking, setAsking] = useState(false);
  const load = () => getTelemetry().then(setState, (err: unknown) => setFailure(said(err)));
  useEffect(() => { void load(); }, []);
  if (state === null) return failure === null ? null : <p className="text-base text-critical">{failure}</p>;
  const set = (enabled: boolean) => void turn.save(() => putTelemetry(enabled).then(setState)).then(() => setAsking(false));
  const canTurnOn = !state.enabled && (state.off_because === "admin" || state.off_because === "unreachable");
  return (
    <section aria-label="Telemetry" className="grid gap-3">
      <div className="grid gap-1">
        <p className="text-base">{statusLine(state)}</p>
        <p className="text-md text-text-dim">{S.telemetrySummary}</p>
        <p className="text-md text-text-dim">{state.last_sent_at === null ? S.telemetryNotSent : S.telemetryLastSent.replace("<when>", () => ago(state.last_sent_at))}</p>
      </div>
      {/* A switch, drawn as a control, never as text (#332; big move C): off saves as it is turned, on asks first. It can't be
          turned on where the server's configuration turns telemetry off. The answer asked shows while its question is open. */}
      <div><Switch label="Telemetry" on={asking || state.enabled} disabled={asking || turn.sending || (!state.enabled && !canTurnOn)}
        onChange={(to) => { turn.clear(); if (to) setAsking(true); else set(false); }} /></div>
      {/* Turning it on sends counts out of this host, so it asks first, saying what starts; turning it off saves on click (D16). */}
      {asking && (
        <AskFirst question={S.telemetryOnAsk} yes={S.telemetryTurnOn} busy={turn.sending} onYes={() => set(true)} onNo={() => setAsking(false)}>
          <p className="text-md">{S.telemetryOnMeans}</p>
        </AskFirst>
      )}
      {turn.line()}
      {/* The reports themselves, folded under the summary that says what they hold (big move C). */}
      <details className="grid gap-3">
        <summary className="cursor-pointer text-md text-link">{S.telemetryShow}</summary>
        <div className={`${CARD} mt-3`}>
          <p className="text-md text-text-dim">{S.telemetryNext}</p>
          <Report sent={state.report} />
        </div>
        {state.last_sent_at !== null && state.last_report !== null && (
          <div className={`${CARD} mt-3`}>
            <p className="text-md text-text-dim">{S.telemetryLast.replace("<when>", () => ago(state.last_sent_at))}</p>
            <Report sent={state.last_report} />
          </div>
        )}
      </details>
      <p className="text-md text-text-dim"><a className="text-link" href={FIELDS}>{S.telemetryFields}</a></p>
    </section>
  );
}
