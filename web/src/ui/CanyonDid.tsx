import { useEffect, useState } from "react";
import { listAudit, type AuditEvent } from "../api";
import { S } from "../strings";
import { Age } from "./Age";
import { sentence } from "./Audit";

// Canyon's own work on the app (#366): its patches, reverts and promotions of its patch, newest first, each with when,
// from the app's audit trail, beside the environments they changed. The trail answers the app's contributors and up
// (contracts/routes.md, the audit read): a reader it refuses, or an app Canyon hasn't touched, gets nothing here.
const ACTIONS = ["patch preview", "patch prod", "revert patch preview", "revert patch prod"];

export function CanyonDid({ id, after }: { id: string; after: string }) {
  const [rows, setRows] = useState<{ key: string; events: AuditEvent[] } | null>(null);
  const key = `${id} ${after}`;
  useEffect(() => {
    let live = true;
    const query = `project=${encodeURIComponent(id)}&actor=canyon&action=${encodeURIComponent(ACTIONS.join(","))}&limit=3`;
    listAudit(query).then((page) => { if (live) setRows({ key, events: Array.isArray(page?.events) ? page.events : [] }); }, () => { if (live) setRows({ key, events: [] }); }); // an answer it can't read draws nothing
    return () => { live = false; };
  }, [key]); // read again when an environment changes: a patch, a revert or a promotion moves one
  if (rows === null || rows.key !== key || rows.events.length === 0) return null;
  return (
    <section aria-label={S.canyonDid} className="grid gap-1">
      <h2 className="text-sm font-semibold tracking-wide text-text-faint uppercase">{S.canyonDid}</h2>
      <ul className="grid gap-0.5 text-sm text-text-dim">
        {rows.events.map((event) => <li key={event.id}>{`Canyon ${sentence(event)} · `}<Age at={event.ts} long /></li>)}
      </ul>
    </section>
  );
}
