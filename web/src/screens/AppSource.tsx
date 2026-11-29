import { useEffect, useRef, useState } from "react";
import { getPreferences, handOver, linkRepositoryByName, said, setAutoDeploy, unlinkRepository, type RepoLink } from "../api";
import { S } from "../strings";
import { AskFirst } from "../ui/AskFirst";
import { Button } from "../ui/Button";
import { Saved } from "../ui/Saved";
import { useUnsaved } from "../ui/Unsaved";
import { isAdmin } from "./OrgSettings";

// Where the app's code lives (design/specs/screens.md, A2; #1917): one line under its name, from the
// project read's repository. Linking and unlinking are a contributor's and up (design/PERMISSIONS.md, Link a repository).
export function AppSource({ id, link, autoDeploy, owner, team, changed }: { id: string; link: RepoLink | null; autoDeploy: boolean; owner: boolean; team: boolean; changed: () => void }) {
  const [admin, setAdmin] = useState(false);
  const [linking, setLinking] = useState(false); // the link form, opened from the line
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false); // the hand-over can't be undone: it asks first
  // Unlinking stops pushes reaching the app, and auto-deploy changes what runs in preview: each asks first (D16).
  const [unlinking, setUnlinking] = useState(false);
  const [flipping, setFlipping] = useState<boolean | null>(null);
  const [saved, setSaved] = useState(false);
  useUnsaved(linking && (name.trim() !== "" || folder.trim() !== "")); // a repository typed and not linked: leaving asks first
  const confirming = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) confirming.current?.focus(); }, [asking]);
  const sending = useRef(false); // a second click while a call is out sends nothing
  useEffect(() => {
    let live = true;
    getPreferences().then((record) => { if (live) setAdmin(isAdmin(record)); }, () => undefined); // no actions without the answer: the line itself stands
    return () => { live = false; };
  }, []);
  // one call at a time, its failure said until the next one succeeds
  const run = (call: () => Promise<unknown>) => {
    if (sending.current) return Promise.resolve();
    sending.current = true;
    setBusy(true);
    return call().then(() => { setFailure(null); setSaved(true); changed(); }, (err: unknown) => setFailure(said(err))).finally(() => { sending.current = false; setBusy(false); });
  };
  const linker = team || admin; // linking and unlinking are a contributor's; GitHub decides which repositories they may link
  const unlink = () => run(() => unlinkRepository(id)).then(() => setUnlinking(false));
  const unlinkButton = linker && !unlinking && <> <Button size="sm" variant="ghost" onClick={() => { setSaved(false); setUnlinking(true); }}>Unlink</Button></>;
  const submit = () => run(() => linkRepositoryByName(id, name.trim(), folder.trim())).then(() => { setLinking(false); setName(""); setFolder(""); });
  let line;
  if (link === null) {
    line = <>{S.sourceKept}{linker && !linking && <> · <Button size="sm" variant="ghost" onClick={() => setLinking(true)}>{S.sourceLink}</Button></>}</>;
  } else if (link.state === "pending") {
    line = S.sourcePending;
  } else if (link.state === "linked") {
    line = (
      <>
        {link.keeps && <>{S.sourceKeptBy} </>}
        <a className="text-link no-underline hover:underline" href={`https://github.com/${link.full_name}`}>github.com/{link.full_name}</a>
        {link.folder !== "" && <> · <span className="font-mono">{link.folder}</span></>}
        {link.keeps && link.kept_commit && <> · commit <span className="font-mono">{link.kept_commit.slice(0, 7)}</span></>}
        {unlinkButton}
      </>
    );
  } else { // GitHub no longer feeds it: a contributor unlinks it, to link it again or to another repository
    line = <>{({ deleted: S.sourceDeleted, archived: S.sourceArchived, removed: S.sourceRemoved } as const)[link.state].replace("<repo>", () => link.full_name)}{unlinkButton}</>;
  }
  const flip = (on: boolean) => run(() => setAutoDeploy(id, on)).then(() => setFlipping(null));
  const hand = () => run(() => handOver(id)).then(() => setAsking(false));
  const kept = link !== null && (link.state === "pending" || link.keeps === true);
  return (
    <div className="grid gap-1">
      <p className="flex flex-wrap items-center gap-x-1.5 text-md text-text-dim">
        <span className="text-text-faint">Source</span> {line}
        {failure !== null && <span role="alert" className="text-critical">{failure}</span>}
      </p>
      {unlinking && link !== null && (
        <AskFirst question={S.githubUnlinkAsk.replace("<app>", () => S.sourceThisApp).replace("<repo>", () => link.full_name)} yes={S.githubUnlinkYes} danger busy={busy}
          onYes={() => void unlink()} onNo={() => setUnlinking(false)}>
          <p className="text-md">{S.githubUnlinkMeans.replace("<app>", () => S.sourceThisApp)}</p>
        </AskFirst>
      )}
      {saved && !unlinking && flipping === null && !linking && failure === null && <Saved />}
      {link === null && linking && (
        <div className="flex flex-col items-start gap-1.5 text-md">
          <label htmlFor="source-repo" className="text-text-faint">{S.sourceLinkName}</label>
          <span className="flex w-full max-w-[520px] items-center rounded-lg border border-border bg-surface text-base">
            <span className="pl-2.5 text-text-faint">github.com/</span>
            <input id="source-repo" className="min-w-0 flex-1 bg-transparent px-1 py-1.5" placeholder="owner/name" aria-describedby="source-repo-note" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && name.trim() !== "") void submit(); }} />
          </span>
          <span id="source-repo-note" className="text-text-dim">{S.sourceLinkNote}</span>
          <label htmlFor="source-folder" className="text-text-faint">{S.sourceLinkFolder}</label>
          <input id="source-folder" className="w-full max-w-[520px] rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-base" value={folder} onChange={(event) => setFolder(event.target.value)} />
          <span className="flex flex-wrap gap-2">
            {name.trim() === ""
              ? <Button size="sm" disabled reason={S.sourceLinkEmpty}>{S.sourceLinkYes}</Button>
              : <Button size="sm" variant="primary" onClick={() => void submit()}>{S.sourceLinkYes}</Button>}
            <Button size="sm" variant="ghost" onClick={() => setLinking(false)}>Cancel</Button>
          </span>
        </div>
      )}
      {kept && link.kept_error && <p className="text-md text-text-dim">{link.kept_error}</p>}
      {/* the kept repository is its owners' to hand to developers (#1938) */}
      {kept && link.state === "linked" && (owner || admin) && (
        asking
          ? (
            <div className="flex flex-col items-start gap-1.5 text-md">
              <p>{S.handOverConfirm.replace("<repo>", () => link.full_name)}</p>
              <span className="flex flex-wrap gap-2">
                <Button ref={confirming} size="sm" variant="primary" onClick={() => void hand()}>{S.handOverYes}</Button>
                <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
              </span>
            </div>
          )
          : (
            <div className="flex flex-wrap items-center gap-x-2 text-md">
              <Button size="sm" onClick={() => setAsking(true)}>{S.handOver}</Button>
              <span className="text-text-dim">{S.handOverNote}</span>
            </div>
          )
      )}
      {/* the switch is a linked app's, and its owners' and admins' to flip (#1923); the rest of the team reads it */}
      {link !== null && link.state === "linked" && (owner || admin
        ? (
          <label className="flex items-start gap-2 text-md">
            <input type="checkbox" className="mt-1" checked={flipping ?? autoDeploy} disabled={busy} onChange={(event) => { setSaved(false); setFlipping(event.target.checked === autoDeploy ? null : event.target.checked); }} />
            <span><span className="font-medium">{S.autoDeploy}</span><span className="block text-text-dim">{S.autoDeployNote}</span></span>
          </label>
        )
        : autoDeploy && <p className="text-md text-text-dim">{S.autoDeployOn}</p>)}
      {flipping !== null && (
        <AskFirst question={flipping ? S.autoDeployAskOn : S.autoDeployAskOff} yes={flipping ? S.autoDeployYesOn : S.autoDeployYesOff} busy={busy}
          onYes={() => void flip(flipping)} onNo={() => setFlipping(null)}>
          <p className="text-md">{flipping ? S.autoDeployMeansOn : S.autoDeployMeansOff}</p>
        </AskFirst>
      )}
    </div>
  );
}
