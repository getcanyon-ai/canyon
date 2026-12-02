import { useEffect, useRef, useState } from "react";
import { askForAccess, getPreferences, getProject, said, type App, type Reduced } from "../api";
import { S } from "../strings";
import { Button } from "../ui/Button";
import { Rail } from "../ui/Rail";

// The org's admins by address, as the preferences read answers every member (design/PERMISSIONS.md, *Who to ask*; #103):
// admin_emails and bootstrap_admins together, each once, sorted. None until read, and none when the read is refused, as
// it is to a person who isn't a member. `read` false reads nothing.
export function useAdmins(read: boolean): string[] {
  const [admins, setAdmins] = useState<string[]>([]);
  useEffect(() => {
    if (!read) return;
    let live = true;
    getPreferences().then((row) => { if (live) setAdmins([...new Set([...row.admin_emails, ...row.bootstrap_admins])].sort()); }, () => undefined);
    return () => { live = false; };
  }, [read]);
  return admins;
}

// #/no-access/<app>: where an app surface sends a signed-in person with no access to it
// (contracts/routes.md, App surfaces). The app's name, its owner and one button that asks; the
// project read answers every member those, and nothing else of the app is read or shown. A share
// reaches this read at once and the app's own sign-in about a minute later, so a person the read
// already counts in is told to open the app's link again, and asked nothing. Drawn in the app shell, the rail beside it
// with the fleet current, so the rest of Canyon stays a click away (the second pass, 2026-12-02).
export function NoAccess({ id, auth }: { id: string; auth: "oidc" | "off" | null }) {
  const [project, setProject] = useState<App | Reduced | null>(null);
  const [asked, setAsked] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const answer = useRef<HTMLParagraphElement>(null);
  const admins = useAdmins(auth !== "off").join(", ");
  useEffect(() => {
    // With sign-in off everyone can open every app, so there is nothing to ask for: go to the app.
    if (auth === "off") { window.location.replace(`#/apps/${encodeURIComponent(id)}`); return; }
    let live = true;
    getProject(id).then(({ project: read }) => { if (live) setProject(read); }, (err: unknown) => { if (live) setFailure(said(err)); });
    return () => { live = false; };
  }, [id, auth]);
  // The button gives way to the answer, which takes the keyboard with it.
  useEffect(() => { if (asked) answer.current?.focus(); }, [asked]);

  const ask = () => askForAccess(id).then(() => setAsked(true), (err: unknown) => setFailure(said(err)));
  // Whom to ask: the first person who owns it, else the first group that does, else an admin.
  const owner = project?.owners[0]?.display;
  const group = project?.owner_groups[0];
  const fill = (line: string) => line.replace("<owner>", () => owner ?? "").replace("<group>", () => group ?? "").replace("<app>", () => project?.name ?? "").replace("<admins>", () => admins);
  return (
    <div className="flex min-h-screen items-start max-[860px]:block">
    <Rail current="fleet" />
    <main className="flex min-h-screen flex-1 flex-col items-center justify-center gap-4 px-4 text-center max-[860px]:min-h-0 max-[860px]:py-12">
      {project !== null && project.access.level !== "none" && (
        <p role="status" className="max-w-[440px] text-md">
          {S.accessNow.replace("<app>", () => project.name)}{" "}
          <a className="text-link no-underline hover:underline" href={`#/apps/${id}`}>{project.name}</a>
        </p>
      )}
      {project !== null && project.access.level === "none" && (
        <>
          <h1 className="text-title font-semibold">{S.noAccess.replace("<app>", () => project.name)}</h1>
          <p className="max-w-[440px] text-md text-text-dim">{fill(owner !== undefined ? S.noAccessOwner : group !== undefined ? S.noAccessGroup : admins === "" ? S.noAccessNoOwner : S.noAccessNoOwnerAdmins)}</p>
          {/* Whom to ask past the owners: every admin's address, plain text to copy (#103). */}
          {admins !== "" && (owner !== undefined || group !== undefined) && <p className="max-w-[440px] text-md text-text-dim">{S.noAccessAdmins.replace("<admins>", () => admins)}</p>}
          {asked
            ? <p ref={answer} tabIndex={-1} role="status" className="text-base text-ok">{fill(owner !== undefined ? S.asked : group !== undefined ? S.askedGroup : S.askedNoOwner)}</p>
            : <Button variant="primary" onClick={() => void ask()}>{S.askForAccess}</Button>}
        </>
      )}
      {failure !== null && <p className="text-base text-critical">{failure}</p>}
      <a className="text-md text-link no-underline hover:underline" href="#/fleet">{S.backToFleet}</a>
    </main>
    </div>
  );
}
