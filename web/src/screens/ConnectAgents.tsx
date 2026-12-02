import { useEffect, useState } from "react";
import { getAgentAddress, said } from "../api";
import { CONNECT as T, CONNECTOR_DOCS, S } from "../strings";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { Rail } from "../ui/Rail";

const H3 = "text-base font-semibold";
const SUB = "mt-1 text-md text-text-dim";
const CARD = "mt-4 rounded-xl border border-border bg-surface px-4 py-3.5";
// A line to run scrolls inside itself, never the page (#99: on a phone the install line widened every Settings tab).
// A line longer than its box scrolls, its words fading at the box's end so the cut shows (the visual review); the box keeps
// its fill and edge, and the line's own end, scrolled to, clears the fade.
const CODE = "block min-w-0 flex-1 rounded-lg border border-border bg-surface-2 py-1.5 pl-2.5 font-mono text-sm";
const LINE = "block overflow-x-auto pr-8 whitespace-pre [mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)]";

// The CLI's install line, as the README and the docs give it.
const INSTALL = "curl -fsSL https://github.com/getcanyon-ai/canyon-releases/releases/latest/download/install.sh -o install.sh && sh install.sh";

// Connect an agent, the rail's own page (#/connect, big move C), every member's, the sessions it makes listed on
// Settings › Sign-ins, which its line under the heading links. The page: the rail, and the block below once the host has
// said whether people sign in here.
export function Connect({ auth }: { auth: "oidc" | "off" | null }) {
  return (
    <div className="flex min-h-screen items-start max-[860px]:block">
      <Rail current="connect" />
      <main className="mx-auto grid max-w-[1280px] min-w-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 px-8 pt-7 pb-24 max-[860px]:px-4 max-[860px]:pt-4">
        {auth !== null && <ConnectAgents signIn={auth === "oidc"} />}
      </main>
    </div>
  );
}

// The line under the heading, Settings › Sign-ins a link.
const SIGN_INS = "Settings › Sign-ins";
const about = () => {
  const [before, after] = T.about.split(SIGN_INS);
  return after === undefined ? T.about : <>{before}<a className="text-link no-underline hover:underline" href="#/settings/sign-ins">{SIGN_INS}</a>{after}</>;
};

// Connect an agent, every member's: on a laptop the CLI, for
// this host; in the cloud Canyon's address, where the host serves one, and each cloud agent's way to it. The address is
// never offered for a laptop, by a command, an install link or managed settings, all of which reach laptops: a laptop's
// agents use the server canyon skill install sets up (design/specs/mcp.md §2.4, §12).
export function ConnectAgents({ signIn }: { signIn: boolean }) {
  const [address, setAddress] = useState<string | null | undefined>(undefined); // undefined while it is read
  const [failure, setFailure] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (!signIn) return;
    let live = true;
    getAgentAddress().then((answer) => { if (live) setAddress(answer); }, (err: unknown) => { if (live) setFailure(said(err)); });
    return () => { live = false; };
  }, [signIn]);
  const served = signIn && typeof address === "string" ? address : null;
  // navigator.clipboard is absent outside a secure context: that is a failure too, said in place.
  const copy = (text: string) => Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => true, () => false);
  const [line, setLine] = useState<{ at: number; ok: boolean } | null>(null); // the line to run last copied, and how it went
  const steps: [string, string][] = [[T.stepInstall, INSTALL], [T.stepLogin, `canyon login ${location.origin}`], [T.stepSkill, "canyon skill install"]];

  // Two cards, the laptop's first (#99): the cloud's words send a laptop to "the CLI above", so it stays above.
  return (
    <section aria-label={T.title}>
      <PageHeader title={T.title}>{about()}</PageHeader>
      <section aria-label={T.laptop} className={CARD}>
        <h3 className={H3}>{T.laptop}</h3>
        <ol className="mt-2 grid gap-3 text-md">
          {steps.map(([step, run], at) => (
            <li key={step} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-1">
              <span className="font-semibold text-text-faint">{at + 1}.</span>
              <span className="grid min-w-0 gap-1">
                <span>{step}</span>
                <span className="flex min-w-0 items-center gap-2">
                  <code className={CODE}><span className={LINE}>{run}</span></code>
                  <Button size="sm" label={`${T.copy} ${step}`} onClick={() => void copy(run).then((ok) => setLine({ at, ok }))}>{T.copy}</Button>
                </span>
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-md">{T.askLaptop}</p>
        <p role="status" className="mt-1 text-md text-ok">{line?.ok === true ? "Copied" : ""}</p>
        {line?.ok === false && <p role="alert" className="text-md text-critical">{S.copyFailed}</p>}
        <p className={SUB}>{T.laptopNote}</p>
      </section>
      <section aria-label={T.cloud} className={CARD}>
        <h3 className={H3}>{T.cloud}</h3>
        <p className={SUB}>{T.cloudNote}</p>
        {!signIn && <p className={SUB}>{T.signInOff}</p>}
        {failure !== null && <p className="mt-2 text-md text-critical">{failure}</p>}
        {signIn && address === null && <p className={SUB}>{T.noAddress}</p>}
        {served !== null && (
          <div className="mt-3">
            <label htmlFor="agent-address" className="mb-1 block text-md font-semibold text-text-dim">{T.address}</label>
            <span className="flex flex-wrap items-center gap-2">
              <input id="agent-address" readOnly value={served} spellCheck={false} autoComplete="off" className="min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-sm" />
              <Button variant="secondary" label={`${T.copy} ${T.address.toLowerCase()}`} onClick={() => void copy(served).then(setCopied)}>{T.copy}</Button>
            </span>
            <p className={SUB}>{T.addressNote}</p>
            <p role="status" className="text-md text-ok">{copied === true ? T.copied : ""}</p>
            {copied === false && <p role="alert" className="text-md text-critical">{S.copyFailed}</p>}
            <dl className="mt-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2.5 border-t border-border pt-3 text-md max-[640px]:grid-cols-1 max-[640px]:gap-y-1">
              <dt className="font-semibold">{T.claudeWeb}</dt>
              <dd className="text-text-dim max-[640px]:mb-2">{T.claudeWebHow} <a className="text-link no-underline hover:underline" href={CONNECTOR_DOCS} target="_blank" rel="noreferrer">{T.claudeDocs}</a><span className="mt-1 block text-text">{T.askCloud}</span></dd>
              <dt className="font-semibold">{T.cursorCloud}</dt><dd className="text-text-dim max-[640px]:mb-2">{T.cursorCloudHow}<span className="mt-1 block text-text">{T.askCloud}</span></dd>
              <dt className="font-semibold">Codex</dt><dd className="text-text-dim">{T.codexCloud}</dd>
            </dl>
          </div>
        )}
      </section>
    </section>
  );
}
