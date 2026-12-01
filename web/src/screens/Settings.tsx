import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { allowDestination, ApiError, disallowDestination, caOf, getAuthConfig, getEgress, getFrontDoor, getPreferences, getProject, getProjectEgress, listProjectIds, putEgress, putFrontDoor, recreateNetwork, reduced, said, type AddressForm, type EgressDestination, type EgressCaps, type EgressMode, type EgressSetting, type FrontDoor, type FrontDoorEdit, type FrontDoorRead, type Preferences } from "../api";
import { AUTH, S } from "../strings";
import { actorName } from "../ui/Actor";
import { age, ago } from "../ui/Age";
import { AskFirst } from "../ui/AskFirst";
import { Button, buttonClass } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { Chip } from "../ui/Chip";
import { shownIntoView } from "../ui/media";
import { PageHeader } from "../ui/PageHeader";
import { Rail, RailContext } from "../ui/Rail";
import { GitHubSettings } from "./GitHub";
import { IntegrationsSettings } from "./Integrations";
import { HandOff } from "./HandOff";
import { AdminOnly, adminsLine, isAdmin, OrganisationSettings, PeopleSettings, Sessions } from "./OrgSettings";
import { pendingLine } from "../ui/pending";
import { Saved } from "../ui/Saved";
import { useUnsaved } from "../ui/Unsaved";
import { allowedLine, Refusals, SaidLine, wouldRefuse } from "./Outbound";
import { DatabasesSettings } from "./Databases";
import { OutboundKeys, subCAEnding } from "./OutboundKeys";
import { PatchingSettings } from "./Patching";
import { TelemetrySettings } from "./Telemetry";
import { LicenceSettings } from "./Licence";
import { EnterpriseLine, unlocks, useLicence } from "../ui/Enterprise";

const LABEL = "mt-3 mb-1 block text-xs tracking-caps text-text-faint uppercase";
const FIELD = "w-full max-w-[520px] rounded-lg border border-border bg-surface px-2.5 py-1.5 text-base";
const NOTE = "mt-1 text-md text-text-dim wrap-anywhere"; // a note can name an address longer than a narrow window is wide (#129)
const CARD = "mt-3 rounded-xl border border-border bg-surface-2 px-3.5 py-3";

// The load balancer's own session cookie, which a PUT leaves out (contracts/routes.md, the front-door row).
const ALB_COOKIE = "AWSELBAuthSessionCookie";
const SAMPLE = "<app>"; // the example address names no app this host may not have (#331)
const CHOICES = [[1, S.gateway, S.gatewayNote], [2, S.proxy, S.proxyNote]] as const;
const GATEWAYS = [["oidc", "A sign-in proxy that speaks OpenID Connect (OIDC)"], ["alb", "AWS load balancer sign-in"]] as const;
const FORMS: AddressForm[] = ["app.env.domain", "app-env.domain"];

// An app's address under each form, and the names the probe says its certificate must cover
// (contracts/executor.md, POST /probe).
const address = (form: AddressForm, app: string, env: string, domain: string) => (form === "app.env.domain" ? `${app}.${env}.${domain}` : `${app}-${env}.${domain}`);
const certificate = (form: AddressForm, domain: string) => S.certificate.replace("<names>", () => (form === "app.env.domain" ? `*.preview.${domain} and *.prod.${domain}` : `*.${domain}`));
const example = (form: AddressForm, domain: string) => `https://${address(form, SAMPLE, "preview", domain)}`;

// The form holds strings, one per field, seeded from what the server stored and never from the
// secret, which the read does not carry. `replacing` is an admin asking to type a new one.
function draftOf({ default_domain, front_door: door }: FrontDoorRead) {
  return {
    choice: door?.choice ?? null, gateway: door?.gateway ?? "oidc",
    issuer: door?.issuer ?? "", audience: door?.audience ?? "", jwks_url: door?.jwks_url ?? "",
    cookie: door?.cookie ?? (door?.gateway === "alb" ? ALB_COOKIE : ""), alb_arn: door?.alb_arn ?? "",
    signin_issuer: door?.signin?.issuer ?? "", client_id: door?.signin?.client_id ?? "", secret: "", replacing: false,
    domain: door?.domain ?? default_domain, form: door?.form ?? ("app.env.domain" as AddressForm),
  };
}
type Draft = ReturnType<typeof draftOf>;
type Text = "issuer" | "audience" | "jwks_url" | "cookie" | "alb_arn" | "signin_issuer" | "client_id" | "domain";

// The front door goes whole, with only the chosen way's keys. A domain equal to the default is the
// key left out, which the server reads as the default.
function bodyOf(draft: Draft, defaultDomain: string): FrontDoorEdit {
  const where = { ...(draft.domain === "" || draft.domain === defaultDomain ? {} : { domain: draft.domain }), form: draft.form };
  if (draft.choice === 2) {
    return { choice: 2, signin: { issuer: draft.signin_issuer, client_id: draft.client_id, ...(draft.secret === "" ? {} : { client_secret: draft.secret }) }, ...where };
  }
  if (draft.gateway === "alb") return { choice: 1, gateway: "alb", alb_arn: draft.alb_arn, ...(draft.cookie === ALB_COOKIE ? {} : { cookie: draft.cookie }), ...where };
  return { choice: 1, gateway: "oidc", issuer: draft.issuer, audience: draft.audience, jwks_url: draft.jwks_url, cookie: draft.cookie, ...where };
}

// The docs on closing an app's way to its own node, Host firewall (#118).
const FIREWALL_DOCS = "https://www.getcanyon.ai/docs/self-host/kubernetes/#host-firewall";

// The pages of Settings under three headings (big move C): what is the reader's own, the organization's, and this
// Canyon server's. Each is #/settings/<page>; the bare route is General, and Shell sends an old page's address to the page
// that holds it now. Longer keys first where one begins another, so github-account is never read as github.
const GROUPS = [
  ["You", [
    ["sign-ins", "Sign-ins"], // every member's: their sessions, with Disconnect (an admin's: everyone's)
    ["github-account", "GitHub account"], // every member's: their own GitHub link, and why it matters
  ]],
  ["Organization", [
    ["general", "General"], // the org's name, and whether AI review is on
    ["people", "People"], // who may sign in, who administers Canyon, the security responders
    ["database-sessions", "Database sessions"], // every member reads it, an admin changes it (#2835)
    ["notifications", "Notifications"], // admins' alone (design/INTEGRATIONS.md; #2725)
    ["outbound", "Outbound calls"], // every member reads it, an admin changes it (design/EGRESS.md §8.3; #2422)
    ["patching", "Patching"], // admins' alone (design/PERMISSIONS.md, Platform patches)
  ]],
  ["This Canyon", [
    ["hosting", "Hosting"], // where apps run and how people reach them: every member reads it, an admin changes it
    ["github", "GitHub"], // admins' alone (#1914)
    ["licence", "Licence"], // admins' alone (#2879): a member's screen never asks its routes
    ["telemetry", "Telemetry"], // admins' alone (#2807): a member's screen never asks its routes
  ]],
] as const;
type Page = (typeof GROUPS)[number][1][number][0];
const ADMINS: readonly Page[] = ["notifications", "patching", "github", "licence", "telemetry"];
const BETA: readonly Page[] = ["outbound", "patching"];
const KEYS = GROUPS.flatMap(([, pages]) => pages.map(([key]) => key as Page)).sort((a, b) => b.length - a.length);
const pageOf = (hash: string): Page => KEYS.find((key) => hash === `#/settings/${key}` || hash.startsWith(`#/settings/${key}?`) || hash.startsWith(`#/settings/${key}/`)) ?? "general";


// toFrontDoor takes the checklist's step to the front door below it: scrolled to and focused, never a link, since
// Settings routes on the hash and #front-door is no page of it.
const toFrontDoor = () => {
  const heading = document.getElementById("front-door");
  heading?.scrollIntoView?.({ block: "start" });
  heading?.focus();
};

// Settings. The org's row and the front door are read once, with whether people sign in here: no
// poll, these pages are forms. Who is an admin is the preferences read's, as everywhere.
export function Settings() {
  const [record, setRecord] = useState<Preferences | null>(null);
  const [read, setRead] = useState<FrontDoorRead | null>(null);
  const [auth, setAuth] = useState<"oidc" | "off" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const live = useRef(true);
  // Each read lands on its own: a front door that fails to read leaves the organisation's pages
  // standing, and the failure line names the one that failed.
  const load = () => Promise.allSettled([getFrontDoor(), getPreferences(), getAuthConfig()]).then(([door, row, config]) => {
    if (!live.current) return;
    if (door.status === "fulfilled") setRead(door.value);
    if (row.status === "fulfilled") setRecord(row.value);
    if (config.status === "fulfilled") setAuth(config.value.auth);
    const failed = [door, row, config].find((one) => one.status === "rejected");
    setFailure(failed === undefined ? null : said(failed.reason));
  });
  useEffect(() => { live.current = true; void load(); return () => { live.current = false; }; }, []);
  const page = pageOf(window.location.hash);
  const admin = record !== null && isAdmin(record);
  // The tab shown, centred in its strip once the strip holds every tab it will (an admin's are more), and again for each
  // tab shown: never on another re-render, which would yank the page back up (#100's review).
  useLayoutEffect(() => { shownIntoView("Settings"); }, [page, admin]);

  return (
    <div className="flex min-h-screen items-start max-[860px]:block">
      <Rail current="settings" />
      <main className="mx-auto grid max-w-[1280px] min-w-0 flex-1 grid-cols-[208px_minmax(0,1fr)] content-start gap-x-8 gap-y-4 px-8 pt-7 pb-24 max-[860px]:grid-cols-[minmax(0,1fr)] max-[860px]:px-4 max-[860px]:pt-4">
        <div className="col-span-full"><PageHeader title="Settings" /></div>
        {/* The pages under their headings, a column beside the page; on a phone a strip that scrolls sideways. A heading with
            no page for the reader isn't shown. */}
        <nav aria-label="Settings" className="grid content-start gap-4 max-[860px]:-mx-4 max-[860px]:flex max-[860px]:gap-5 max-[860px]:overflow-x-auto max-[860px]:border-b max-[860px]:border-border max-[860px]:px-4">
          {GROUPS.map(([group, pages]) => [group, pages.filter(([key]) => !ADMINS.includes(key) || admin)] as const).filter(([, pages]) => pages.length > 0).map(([group, pages]) => (
            <div key={group} role="group" aria-label={group} className="grid gap-0.5 max-[860px]:flex max-[860px]:items-center max-[860px]:gap-4">
              <p aria-hidden="true" className="px-2.5 pb-1 text-sm font-semibold text-text-faint max-[860px]:px-0 max-[860px]:pb-0 max-[860px]:whitespace-nowrap">{group}</p>
              {pages.map(([key, label]) => (
                <a key={key} href={`#/settings/${key}`} aria-current={page === key ? "page" : undefined} aria-describedby={BETA.includes(key) ? `settings-${key}-beta` : undefined}
                  className={`flex items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-base font-medium whitespace-nowrap no-underline max-[860px]:rounded-none max-[860px]:px-0 max-[860px]:py-2.5 ${page === key ? "bg-accent-dim text-accent max-[860px]:bg-transparent max-[860px]:text-text max-[860px]:shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-text-dim hover:bg-surface-2 max-[860px]:hover:bg-transparent max-[860px]:hover:text-text"}`}>
                  {label}
                  {BETA.includes(key) && <>{" "}<Chip tone="beta" why={`settings-${key}-beta`}>{S.beta}</Chip></>}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="grid min-w-0 content-start gap-4">
        {failure !== null && (
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-base text-critical">{failure}</span>
            <Button variant="ghost" size="sm" onClick={() => void load()}>Retry</Button>
          </span>
        )}
        {record !== null && page === "general" && (
          <>
            <OrganisationSettings record={record} adopt={setRecord} />
            <section aria-label="AI review">
              <p className={NOTE}>{record.ai_review ? S.aiOn : S.aiOff}</p>
            </section>
          </>
        )}
        {record !== null && page === "people" && (
          <section aria-label="People">
            {/* With sign-in off there is nobody to admit and every caller is an admin: forms here
                would do nothing (the audit's C9). */}
            {auth === "off" ? <p className={NOTE}>{S.signInOff}</p> : <PeopleSettings record={record} adopt={setRecord} />}
          </section>
        )}
        {/* You › Sign-ins, every member's: their sessions, with Disconnect; connecting an agent is the rail's page (big move C).
            With sign-in off nobody is signed in to list. */}
        {page === "sign-ins" && auth !== null && (auth === "off" ? <p className={NOTE}>{S.signInOff}</p> : <Sessions admin={admin} />)}
        {page === "github-account" && auth !== null && (auth === "off" ? <p className={NOTE}>{S.signInOff}</p> : <GitHubAccount />)}
        {/* Hosting has an admin's line in each section: who the admins are is said once, above them (wave 1). */}
        {page === "hosting" && !admin && record !== null && adminsLine(record) !== null && <p className={NOTE}>{adminsLine(record)}</p>}
        {read !== null && record !== null && page === "hosting" && read.runtime === "kubernetes" && (
          <HandOff read={read} record={record} admin={admin} adopt={setRecord} reload={load} toFrontDoor={toFrontDoor} />
        )}
        {read !== null && page === "hosting" && (
          <section aria-label="How people reach apps">
            <h2 id="front-door" tabIndex={-1} className="text-base font-semibold">How people reach apps</h2>
            {read.runtime === "docker"
              ? <p className={NOTE}>{S.frontDoorDocker}</p>
              : (
                <>
                  <p className={NOTE}>{S.frontDoor}</p>
                  {!admin && <p className={NOTE}>{S.frontDoorAdmin}</p>}
                  {read.front_door === null
                    ? <p className={NOTE}>{S.frontDoorNone}</p>
                    : <p className={NOTE}>{S.frontDoorSetBy.replace("<who>", () => actorName(read.front_door!.set_by)).replace("<ago>", () => ago(read.front_door!.set_at))}</p>}
                  {/* The probe's warning in plain words, the docs a link away (#118): its whole text, ports and all, is canyon status's. */}
                  {read.warning !== "" && <Callout>{S.reachesNode} <a className="text-link no-underline hover:underline" href={FIREWALL_DOCS} target="_blank" rel="noreferrer">{S.reachesNodeHow}</a></Callout>}
                  {read.grants_note !== "" && <Callout>{read.grants_note}</Callout>}
                  {read.egress_note !== "" && <Callout>{read.egress_note}</Callout>}
                  {read.discovery_note !== "" && <Callout>{read.discovery_note}</Callout>}
                  {read.probe_note !== "" && <Callout>{read.probe_note}</Callout>}
                  {admin ? <Form read={read} adopt={setRead} /> : read.front_door !== null && <Stored door={read.front_door} />}
                </>
              )}
          </section>
        )}
        {page === "database-sessions" && record !== null && <DatabasesSettings record={record} admin={admin} adopt={setRecord} />}
        {/* Patching is an admin's to read and change (design/PERMISSIONS.md, Platform patches): a member sees none of it. */}
        {record !== null && page === "patching" && (admin ? <PatchingSettings record={record} adopt={setRecord} /> : <AdminOnly line={S.patchingAdmin} record={record} className={NOTE} />)}
        {page === "github" && (admin ? <GitHubSettings /> : record !== null && <AdminOnly line={S.githubAdmin} record={record} className={NOTE} />)}
        {page === "outbound" && record !== null && (admin ? <OutboundSettings /> : <OutboundRead record={record} />)}
        {page === "notifications" && (admin ? <IntegrationsSettings /> : record !== null && <AdminOnly line={S.integrationsAdmin} record={record} className={NOTE} />)}
        {page === "telemetry" && (admin ? <TelemetrySettings /> : record !== null && <AdminOnly line={S.telemetryAdmin} record={record} className={NOTE} />)}
        {page === "licence" && (admin ? <LicenceSettings /> : record !== null && <AdminOnly line={S.licenceAdmin} record={record} className={NOTE} />)}
        </div>
      </main>
    </div>
  );
}

// You › GitHub account (big move C): the reader's own GitHub link, off the rail's foot, as the fleet's viewer says it — the
// accounts linked, else why to link one and the link where this Canyon can make one, else that it can't.
function GitHubAccount() {
  const { viewer } = useContext(RailContext);
  if (viewer === null) return null;
  return (
    <section aria-label="GitHub account" className="grid gap-2">
      {viewer.github_logins.length > 0 ? <p className="text-base">{AUTH.githubLinked.replace("<logins>", () => viewer.github_logins.join(", "))}</p>
        : viewer.github_link ? (
          <>
            <p className={NOTE}>{AUTH.githubWhy}</p>
            <span className="flex"><a href="/api/v1/github/link" className={buttonClass("secondary", "md")}>{AUTH.githubLink}</a></span>
          </>
        ) : <p className={NOTE}>{AUTH.githubNone}</p>}
    </section>
  );
}

// A member's read: what is set, and no control, since the PUT answers them 403. The load balancer's ARN, which names
// the cloud account, and its session cookie are an admin's detail, left out here at the same level (#331).
function Stored({ door }: { door: FrontDoor }) {
  const rows = door.choice === 2
    ? [["Issuer", door.signin?.issuer], ["Client ID", door.signin?.client_id]]
    : [["Sign-in proxy", GATEWAYS.find(([one]) => one === door.gateway)?.[1]], ["Issuer", door.issuer], ["Audience", door.audience], ["JWKS URL", door.jwks_url]];
  return (
    <div className={CARD}>
      <p className="text-base font-semibold">{door.choice === 2 ? S.proxy : S.gateway}</p>
      {rows.filter(([, value]) => value !== undefined).map(([label, value]) => <p key={label} className="mt-1 font-mono text-sm">{`${label}: ${value}`}</p>)}
      <p className="mt-1 font-mono text-sm">{`App addresses: ${example(door.form, door.domain)}`}</p>
      <p className={NOTE}>{certificate(door.form, door.domain)}</p>
    </div>
  );
}

// The admin's form. Saving runs the executor's probe, which can take a minute: the fields stay on
// screen, locked, under the line saying what is being checked, and the keyboard stays on Save. A
// refusal is the server's sentence — for a failed probe, the fix it names — and the form keeps what
// was typed, the secret included, so the admin fixes one thing and saves again.
function Form({ read, adopt }: { read: FrontDoorRead; adopt: (answer: FrontDoorRead) => void }) {
  const [draft, setDraft] = useState(() => draftOf(read));
  const [status, setStatus] = useState<null | "checking" | "saved" | { refusal: string }>(null);
  const [asking, setAsking] = useState(false);
  const checking = status === "checking";
  const domain = draft.domain === "" ? read.default_domain : draft.domain;
  const stored = read.front_door?.signin;
  const secretSet = stored !== undefined && !draft.replacing && stored.issuer === draft.signin_issuer && stored.client_id === draft.client_id;
  // Typed, so it has its own Save, shown only while the form differs from what is saved, and leaving asks first (D16).
  const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(read));
  useUnsaved(changed);

  // Any edit makes "Saved." stale; a refusal stays until the next Save answers.
  const edit = (patch: Partial<Draft>) => {
    setDraft((was) => ({ ...was, ...patch }));
    setStatus((was) => (was === "saved" ? null : was));
  };
  // On a door already saved, a change of who signs people in or of the address shape reaches every app at its next
  // deploy, so its Save asks first, saying what changes (D16; #324). A domain, a field, or a door's first save doesn't.
  const saved = read.front_door;
  const signinChanges = saved !== null && (draft.choice !== saved.choice || (draft.choice === 1 && draft.gateway !== (saved.gateway ?? "oidc")));
  const formChanges = saved !== null && draft.form !== saved.form;
  // The load balancer's cookie is filled in for it and taken out again for an OIDC gateway, unless
  // the admin typed another.
  const gateway = (to: "oidc" | "alb") => edit({ gateway: to, ...(draft.cookie === "" || draft.cookie === ALB_COOKIE ? { cookie: to === "alb" ? ALB_COOKIE : "" } : {}) });
  const save = async () => {
    if (checking) return;
    setAsking(false);
    setStatus("checking");
    try {
      const answer = await putFrontDoor(bodyOf(draft, read.default_domain));
      adopt(answer);
      setDraft(draftOf(answer));
      setStatus("saved");
    } catch (err) {
      setStatus({ refusal: said(err) });
    }
  };
  // A field keeps the name the sign-in provider's console gives it, and says what it is under it.
  const field = (key: Text, label: string, hint?: string) => (
    <>
      <label className={LABEL} htmlFor={`front-door-${key}`}>{label}</label>
      <input id={`front-door-${key}`} className={FIELD} value={draft[key]} aria-describedby={hint === undefined ? undefined : `front-door-${key}-hint`} onChange={(event) => edit({ [key]: event.target.value })} />
      {hint !== undefined && <p id={`front-door-${key}-hint`} className={NOTE}>{hint}</p>}
    </>
  );

  return (
    <>
      <fieldset disabled={checking} className="mt-3 min-w-0">{/* a fieldset is as wide as its content by default: at 320px it widened the page (#129) */}
        <legend className={LABEL}>Who signs people in</legend>
        {CHOICES.map(([value, word, note]) => (
          <div key={value} className="mt-2">
            <label className="flex items-center gap-2 text-base font-semibold">
              <input type="radio" name="front-door-choice" checked={draft.choice === value} aria-describedby={`front-door-choice-${value}`} onChange={() => edit({ choice: value })} />
              {word}
            </label>
            <p id={`front-door-choice-${value}`} className={`${NOTE} ml-6`}>{note}</p>
          </div>
        ))}
        {draft.choice === 1 && (
          <div className={CARD}>
            <fieldset>
              <legend className={LABEL}>Your sign-in proxy</legend>
              <span className="flex flex-wrap gap-4">
                {GATEWAYS.map(([value, word]) => (
                  <label key={value} className="flex items-center gap-1.5 text-base">
                    <input type="radio" name="front-door-gateway" checked={draft.gateway === value} onChange={() => gateway(value)} />
                    {word}
                  </label>
                ))}
              </span>
            </fieldset>
            {draft.gateway === "oidc"
              ? <>{field("issuer", "Issuer", S.issuerHint)}{field("audience", "Audience", S.audienceHint)}{field("jwks_url", "JWKS URL", S.jwksHint)}</>
              : field("alb_arn", "Load balancer ARN", S.albHint)}
            {field("cookie", "Session cookie")}
            <p className={NOTE}>{S.cookieNote}</p>
            {draft.gateway === "alb" && <p className={NOTE}>{S.idpResponse.replace("<app address>", () => address(draft.form, "<app>", "<env>", domain))}</p>}
          </div>
        )}
        {draft.choice === 2 && (
          <div className={CARD}>
            {field("signin_issuer", "Issuer", S.issuerHint)}
            {field("client_id", "Client ID")}
            {secretSet
              ? (
                <span className="mt-3 flex flex-wrap items-center gap-2 text-base">
                  {S.secretSet.replace("<client_id>", () => stored.client_id)}
                  <Button variant="ghost" size="sm" onClick={() => edit({ replacing: true })}>Replace the secret</Button>
                </span>
              )
              : (
                <>
                  <label className={LABEL} htmlFor="front-door-secret">Client secret</label>
                  {/* Never seeded: the read carries no secret, and an admin replacing one starts typing here. */}
                  <input id="front-door-secret" type="password" autoComplete="new-password" autoFocus={draft.replacing} className={FIELD}
                    value={draft.secret} onChange={(event) => edit({ secret: event.target.value })} />
                  <p className={NOTE}>{S.secretAsk}</p>
                </>
              )}
            <p className={NOTE}>{S.callbacks.replace("<address>", () => address(draft.form, "<app>", "<env>", domain))}</p>
          </div>
        )}
        {field("domain", "Domain")}
        <fieldset className="mt-3 min-w-0">
          <legend className={LABEL}>App addresses</legend>
          {FORMS.map((form) => (
            <label key={form} className="mt-1 flex items-center gap-2 font-mono text-base">
              <input type="radio" name="front-door-form" checked={draft.form === form} onChange={() => edit({ form })} />
              <span className="min-w-0 wrap-anywhere">{example(form, domain)}</span>
            </label>
          ))}
        </fieldset>
        <p className={NOTE}>{certificate(draft.form, domain)}</p>
      </fieldset>
      {/* The check is said as it runs, then "Saved." in its place: one status line at a time, announced as it changes. */}
      {draft.choice !== null && changed && (checking ? <p role="status" className="mt-4 text-base text-text-dim">{S.checking}</p> : (
        asking ? (
          <AskFirst question={S.doorAsk} yes={S.doorYes} onYes={() => void save()} onNo={() => setAsking(false)}>
            {signinChanges && <p className="text-md">{S.doorSigninMeans}</p>}
            {formChanges && <p className="text-md">{S.doorFormMeans.replace("<example>", () => example(draft.form, domain))}</p>}
          </AskFirst>
        ) : <span className="mt-4 flex"><Button variant="primary" onClick={() => { if (signinChanges || formChanges) setAsking(true); else void save(); }}>{S.frontDoorSave}</Button></span>
      ))}
      {typeof status === "object" && status !== null && <p role="alert" className="mt-2 text-base text-critical">{status.refusal}</p>}
      {status === "saved" && !changed && <Saved then={S.frontDoorSavedThen} />}
    </>
  );
}

const VIA = [["off", S.viaOff, S.viaOffNote], ["canyon", S.viaCanyon, S.viaCanyonNote]] as const;
// The apps a host's via off still sends through Canyon, their network from before the change: each named, the last two
// joined by "and" (#2723).
const joined = (apps: string[]) => (apps.length === 1 ? apps[0]! : `${apps.slice(0, -1).join(", ")} and ${apps.at(-1)!}`);
const stillThrough = (apps: string[]) => apps.length === 1 ? S.viaOffStillOne.replace("<app>", () => apps[0]!)
  : S.viaOffStill.replace("<apps>", () => joined(apps));
const MODES = [["observe", S.modeObserve, S.modeObserveNote], ["allowlist", S.modeAllowlist, S.modeAllowlistNote]] as const;
// Credentials' two states as a member reads them (#2143), off first, as a host starts.
const ROUTES = [[false, S.routesOff, S.routesOffNote], [true, S.routesOn, S.routesOnNote]] as const;
const known = (mode: unknown): mode is EgressMode => MODES.some(([value]) => value === mode);
const ENV_NAMES = [["preview", "Preview"], ["prod", "Production"]] as const;

// What allowlist would refuse: each app env that follows the org's mode and runs through Canyon, with the rows
// allowlist would refuse there (Outbound's wouldRefuse). Each app's own read holds its envs' destinations, modes
// and allowlists and the platform's; every app the list holds is read but one that runs nothing anywhere (its
// row's envs empty), which refuses nothing. The fleet's destinations read (GET /api/v1/egress/destinations) is
// not served yet (#2345). `anyVia` counts every env that follows the org's mode whatever its via: while the host's
// via is off none runs through Canyon, and each will at its next deploy (#2422's review).
// Fail closed: a read that fails or answers out of shape throws, and the page says it can't say.
type Refused = { app: string; env: "preview" | "prod"; name: string; rows: EgressDestination[] };
async function refusals(anyVia: boolean): Promise<Refused[]> {
  const list = await listProjectIds();
  if (!Array.isArray(list?.projects)) throw new Error("the apps are out of shape");
  const apps = list.projects.filter((project) => project.envs === undefined || Object.keys(project.envs).length > 0).map((project) => project.id).sort();
  const reads = await Promise.all(apps.map(async (app) => [app, await getProjectEgress(app)] as const));
  return reads.flatMap(([app, egress]) => {
    if (!Array.isArray(egress?.platform)) throw new Error(`${app}'s outbound is out of shape`);
    return ENV_NAMES.flatMap(([key, name]) => {
      const env = egress.envs?.[key];
      if (!Array.isArray(env?.destinations) || !Array.isArray(env.allowed) || !(env.app_mode === null || known(env.app_mode))) throw new Error(`${app}'s outbound is out of shape`);
      const rows = env.app_mode === null && (anyVia || env.via === "canyon") ? wouldRefuse(env, egress.platform) : [];
      return rows.length === 0 ? [] : [{ app, env: key, name, rows }];
    });
  });
}

// Settings › Outbound calls (design/EGRESS.md §8.3), an admin's: the host's via, the org's mode, and the networks
// to recreate, each with its Recreate, asked first — it stops the app. One change at a time (a ref, so a
// second click sends nothing), every Save and Recreate off meanwhile; after any recreation's answer the list
// is read again, as a failed one may have changed what is listed, and so is the setting after a Save that
// failed. Where the host would refuse Through Canyon its reason is said before the choice, which is off
// (#2300). The mode is off while the host's via is off (409 floor_not_enforced). Whatever starts refusing calls
// — the mode to allowlist, or Through Canyon while the org's mode is allowlist, which the server keeps while via
// is off — lists what it would refuse, each with Allow, and asks in the page before anything is sent (#2422);
// the question takes the focus Save had.
// Fail closed: a read again that fails shows no choice at all.
function OutboundSettings() {
  const licence = useLicence(); // turning credentials on is Canyon Enterprise's (#2879); turning them off never needs it
  const [read, setRead] = useState<EgressSetting | null>(null);
  const [via, setVia] = useState<EgressSetting["via"]>("off"); // the choice, the host's until changed
  const [mode, setMode] = useState<EgressMode>("observe"); // the same, of the org's mode
  const [routes, setRoutes] = useState(false); // the same, of whether Canyon adds credentials
  const [routesSaved, setRoutesSaved] = useState(false);
  const [routesPending, setRoutesPending] = useState<string | null>(null); // the same, of credential routes (#2789)
  const [impact, setImpact] = useState<null | "reading" | "unread" | Refused[]>(null);
  const [modeSaved, setModeSaved] = useState(false);
  const [viaSaved, setViaSaved] = useState(false);
  // a gateway replica that hadn't taken a saved change, said in place of its confirmation (#2789): via's and the mode's
  const [viaPending, setViaPending] = useState<string | null>(null);
  const [modePending, setModePending] = useState<string | null>(null);
  // Allowed <destination>, once an Allow in the list is saved, with Undo beside it as everywhere an Allow is (D16, D15)
  const [allowed, setAllowed] = useState<{ line: string; undo?: () => Promise<string | null> } | undefined>(undefined);
  const [asking, setAsking] = useState<string | null>(null); // the app whose Recreate asks first
  // The envs Canyon runs of the app asked about, which the recreation starts again (the app's read, #2774): the question
  // names them, and none while the read is unanswered or failed.
  const [restarts, setRestarts] = useState<{ app: string; envs: ("prod" | "preview")[] } | null>(null);
  const askAbout = (app: string) => {
    setAsking(app);
    getProject(app).then(({ project }) => {
      if (!live.current || reduced(project)) return;
      setRestarts({ app, envs: (["prod", "preview"] as const).filter((key) => project.envs[key] !== undefined && project.envs[key]!.run_by !== "org") });
    }, () => {});
  };
  const askLine = (app: string) => {
    const envs = restarts?.app === app ? restarts.envs : [];
    return (envs.length === 2 ? S.recreateAsk : envs[0] === "prod" ? S.recreateAskProd : envs[0] === "preview" ? S.recreateAskPreview : S.recreateAskUnread).replace("<app>", () => app);
  };
  const [busy, setBusy] = useState<string | null>(null); // the line while a change runs
  const [refusal, setRefusal] = useState<string | null>(null);
  const [held, setHeld] = useState<string | null>(null); // the line before the server's when a hold refused the save (409 held)
  const [caps, setCaps] = useState<Record<keyof EgressCaps, string> | null>(null); // the limits as typed, the host's until changed
  const [capsSaved, setCapsSaved] = useState(false);
  const [capsPending, setCapsPending] = useState<string | null>(null); // the same, of the limits (#2789)
  const sending = useRef(false);
  const live = useRef(true);
  const impactRead = useRef(0); // reads overlap: only the newest one's answer is drawn
  // Advanced (#118) opens by itself when a read lands that needs a person, judged as it lands and never again as the page
  // redraws; nothing here closes it. `landed` is when, so a replica's age says what the read said.
  const [advanced, setAdvanced] = useState(false);
  const capsTyped = useRef(false); // limits typed since they were last saved or read
  const [landed, setLanded] = useState(0);
  const adopt = (answer: EgressSetting) => {
    if (!live.current) return;
    const now = Date.now();
    setLanded(now);
    if (needsPerson(answer, now)) setAdvanced(true);
    setRead(answer); setVia(answer.via); setMode(answer.mode); setRoutes(answer.credential_routes);
    // Limits typed and not saved stay as typed: another section's save, or a read again, never takes them (D16).
    if (!capsTyped.current) setCaps(answer.caps === undefined ? null : { new_names: String(answer.caps.new_names), destinations: String(answer.caps.destinations), pending: String(answer.caps.pending) });
  };
  // Each listed app's network, internal, open, or one Canyon can't tell (a recreation under way or one that didn't finish),
  // from this same read (contracts/routes.md, GET /api/v1/egress's networks; #2767). A read that names none, or an
  // app it lists without one, sorts no app (null): fail closed.
  const named = read?.networks;
  const networks = named !== null && named !== undefined && Array.isArray(read?.networks_to_recreate) && read.networks_to_recreate.every((app) => Object.hasOwn(named, app)) ? named : null; // own keys: an app may be called constructor
  const reread = () => getEgress().then(adopt, (err: unknown) => { if (live.current) { setRead(null); setRefusal((was) => was ?? said(err)); } });
  useEffect(() => { live.current = true; void reread(); return () => { live.current = false; }; }, []);
  const change = async (line: string, send: () => Promise<EgressSetting>, after?: () => Promise<void>, heldLine?: string) => {
    if (sending.current) return false;
    sending.current = true;
    setBusy(line);
    setRefusal(null);
    setHeld(null);
    let taken = false;
    try {
      adopt(await send());
      taken = true;
    } catch (err) {
      if (live.current) {
        setRefusal(said(err));
        if (err instanceof ApiError && err.status === 409 && (err.body as { error?: string } | null)?.error === "held") setHeld(heldLine ?? null);
      }
    }
    if (live.current) await after?.(); // a page left meanwhile reads nothing more
    sending.current = false;
    if (live.current) { setBusy(null); setAsking(null); }
    return taken;
  };
  const save = () => putEgress({ via }).then(({ answer, pending }) => { if (live.current) setViaPending(pendingLine(pending)); return answer; })
    .catch(async (err: unknown) => { await reread(); throw err; });
  const saveVia = async () => {
    const taken = await change("Saving…", save, undefined, S.viaHeld);
    if (taken && live.current) setViaSaved(true);
  };
  const recreate = (app: string) => void change(S.recreating.replace("<app>", () => app), () => recreateNetwork(app), reread);
  // Through Canyon under an org on allowlist starts refusing at each app's next deploy: weighed and asked as a mode switch is.
  const viaRefuses = read !== null && read.via === "off" && via === "canyon" && read.mode === "allowlist";
  const weigh = async (anyVia: boolean, quiet = false) => {
    const asked = ++impactRead.current;
    if (!quiet) setImpact("reading");
    const answer = await refusals(anyVia).catch(() => "unread" as const);
    if (live.current && asked === impactRead.current) setImpact(answer);
  };
  const chooseVia = (to: EgressSetting["via"]) => {
    setVia(to);
    setViaSaved(false);
    setAllowed(undefined);
    setViaPending(null);
    if (to === "canyon" && read?.via === "off" && read.mode === "allowlist") void weigh(true);
  };
  const choose = (to: EgressMode) => {
    setMode(to);
    setModeSaved(false);
    setModePending(null);
    setAllowed(undefined);
    if (to === "allowlist" && read?.mode !== "allowlist") void weigh(false);
  };
  const allow = (app: string, env: "preview" | "prod") => async (name: string) => {
    const pending = await allowDestination(app, env, name);
    if (live.current) setAllowed({ line: pendingLine(pending) ?? allowedLine(name), undo: () => disallowDestination(app, env, name) });
    await weigh(viaRefuses, true);
  };
  const saveRoutes = async () => {
    const taken = await change("Saving…", () => putEgress({ credential_routes: routes }).then(({ answer, pending }) => { if (live.current) setRoutesPending(pendingLine(pending)); return answer; })
      .catch(async (err: unknown) => { await reread(); throw err; }));
    if (taken && live.current) setRoutesSaved(true);
  };
  const saveMode = async () => {
    const taken = await change("Saving…", () => putEgress({ mode }).then(({ answer, pending }) => { if (live.current) setModePending(pendingLine(pending)); return answer; })
      .catch(async (err: unknown) => { await reread(); throw err; }), undefined, S.modeHeld);
    if (taken && live.current) setModeSaved(true);
  };
  // The limits that moved, each a whole number in its range, else none: a value out of it is never sent.
  const capsMoved = (): Partial<EgressCaps> | null => {
    if (caps === null || read?.caps === undefined) return null;
    const moved: Partial<EgressCaps> = {};
    for (const [key, , , [min, max]] of CAPS) {
      if (!/^[0-9]+$/.test(caps[key])) return null;
      const n = Number(caps[key]);
      if (n < min || n > max) return null;
      if (n !== read.caps[key]) moved[key] = n;
    }
    return Object.keys(moved).length > 0 ? moved : null;
  };
  // A limit typed and not saved, one Save won't send included: the folded Advanced says so (#139).
  const capsUnsaved = () => {
    const saved = read?.caps;
    return caps !== null && saved !== undefined && CAPS.some(([key]) => !/^[0-9]+$/.test(caps[key]) || Number(caps[key]) !== saved[key]);
  };
  useUnsaved(capsUnsaved());
  const saveCaps = async (moved: Partial<EgressCaps>) => {
    const taken = await change("Saving…", () => putEgress({ caps: moved }).then(({ answer, pending }) => { capsTyped.current = false; if (live.current) setCapsPending(pendingLine(pending)); return answer; })
      .catch(async (err: unknown) => { await reread(); throw err; }));
    if (taken && live.current) setCapsSaved(true);
  };
  const listed = read?.networks_to_recreate; // null on Kubernetes, which has no app network to recreate
  const refused = typeof read?.canyon_refused === "string";
  const through = read?.via === "canyon";
  const count = Array.isArray(impact) ? impact.reduce((sum, group) => sum + group.rows.length, 0) : 0;
  const ask = !Array.isArray(impact) || count === 0 ? S.modeAskNone : count === 1 ? S.modeAskOne : S.modeAsk.replace("<n>", () => String(count));
  // What would be refused, said as it is read (polite: the count changes as Allow narrows it). Under a via change
  // nothing was recorded while via was off, so it never says nothing would be refused: only what it knows.
  const weighed = (unseen: boolean) => (
    <>
      <div aria-live="polite" className="grid gap-2">
        {impact === "reading" || impact === null ? <p className={NOTE}>Reading what apps called…</p>
          : impact === "unread" ? <Callout>{S.modeUnread}</Callout>
            : count === 0 ? !unseen && <p className={NOTE}>{S.modeRefusesNone}</p>
              : <p className="text-base">{count === 1 ? S.modeRefusesOne : S.modeRefuses.replace("<n>", () => String(count))}</p>}
      </div>
      {Array.isArray(impact) && impact.map((group) => (
        <section key={`${group.app}:${group.env}`} aria-label={`${group.app} ${group.name}`} className="mt-1">
          <h3 className="text-md font-medium"><span className="font-mono">{group.app}</span> · {group.name}</h3>
          <Refusals rows={group.rows} allow={allow(group.app, group.env)} />
        </section>
      ))}
      <SaidLine said={allowed} undone={async (pending) => { setAllowed(pendingLine(pending) === null ? undefined : { line: pendingLine(pending)! }); await weigh(viaRefuses, true); }} />
    </>
  );
  const reading = impact === "reading" || impact === null;
  return (
    <section aria-label="Outbound calls">
      {refusal !== null && held !== null && <div role="alert" className="grid gap-1 text-base text-critical"><p>{held}</p><p>{refusal}</p></div>}
      {refusal !== null && held === null && refusal !== read?.canyon_refused && <p role="alert" className="text-base text-critical">{refusal}</p>}
      {read !== null && (
        <fieldset disabled={busy !== null} className="min-w-0">
          <fieldset aria-describedby="egress-via-beta">
            <legend className="text-base font-semibold">{S.via} <Chip tone="beta" why="egress-via-beta">{S.beta}</Chip></legend>
            {refused && <p role={refusal === read.canyon_refused ? "alert" : "note"} className="text-md text-amber">{read.canyon_refused}</p>}
            {VIA.map(([value, word, note]) => (
              <div key={value} className="mt-2">
                <label className="flex items-center gap-2 text-base font-semibold has-disabled:text-text-faint">
                  <input type="radio" name="egress-via" checked={via === value} disabled={refused && value === "canyon" && read.via !== "canyon"} aria-describedby={`egress-via-${value}`} onChange={() => chooseVia(value)} />
                  {word}
                </label>
                <p id={`egress-via-${value}`} className={`${NOTE} ml-6`}>{note}</p>
                {/* Off while apps on their old network still go through Canyon: named, as the list below names them (#2723), and
                    once the map is read, one Canyon can't tell the network of said so, never that it goes through Canyon (D15);
                    while it is read, every listed app as the list says it, never "Apps call out directly." alone. */}
                {value === "off" && read.via === "off" && Array.isArray(listed) && listed.length > 0 && networks === null && <p role="note" className="ml-6 text-md text-amber">{S.networksUnread.replace("<apps>", () => joined(listed))}</p>}
                {value === "off" && read.via === "off" && Array.isArray(listed) && networks !== null && listed.some((app) => networks?.[app] !== "unknown") && <p role="note" className="ml-6 text-md text-amber">{stillThrough(listed.filter((app) => networks?.[app] !== "unknown"))}</p>}
                {value === "off" && read.via === "off" && Array.isArray(listed) && networks !== null && listed.filter((app) => networks?.[app] === "unknown").map((app) => (
                  <p key={app} role="note" className="ml-6 text-md text-amber">{`${S.needRecreateUnknown.replace("<app>", () => app)} ${S.needRecreateUnknownStopped}`}</p>
                ))}
                {/* On Kubernetes (networks_to_recreate null) an app keeps the policy it was deployed under until its next deploy. */}
                {value === "off" && read.via === "off" && listed === null && <p role="note" className="ml-6 text-md text-amber">{S.viaOffKube}</p>}
              </div>
            ))}
          </fieldset>
          {/* A choice that changes what apps can do asks first, saying what changes (D16): nothing is sent before yes. */}
          {via !== read.via && !viaRefuses && (
            <AskFirst question={via === "canyon" ? S.viaAskOn : S.viaAskOff} yes={via === "canyon" ? S.viaYes : S.viaYesOff} danger={via !== "canyon"} onYes={() => void saveVia()} onNo={() => chooseVia(read.via)}>
              {/* Off loosens a protection, so it says what stops and when running apps follow (#328). */}
              <p className="text-md">{via === "canyon" ? S.viaCanyonNote : S.viaOffMeans}</p>
            </AskFirst>
          )}
          {via === read.via && viaSaved && <Saved pending={viaPending} />}
          {viaRefuses && (
            <AskFirst question={S.viaAsk} yes={S.viaYes} wait={reading ? S.readingCalls : null} onYes={() => void saveVia()} onNo={() => chooseVia(read.via)}>
              <p className="text-base">{S.viaUnderAllowlist}</p>
              <Callout>{S.viaUnseen}</Callout>
              {weighed(true)}
            </AskFirst>
          )}
          {!known(read.mode) ? <p className="mt-6 text-md text-critical">What apps may call couldn't be read.</p> : (<>
            <fieldset aria-describedby="egress-mode-beta" disabled={!through} className="mt-6">
              <legend className="text-base font-semibold">{S.mode} <Chip tone="beta" why="egress-mode-beta">{S.beta}</Chip></legend>
              {!through && <p role="note" className={NOTE}>{S.modeViaOff}</p>}
              {MODES.map(([value, word, note]) => (
                <div key={value} className="mt-2">
                  <label className="flex items-center gap-2 text-base font-semibold has-disabled:text-text-faint">
                    <input type="radio" name="egress-mode" checked={mode === value} aria-describedby={`egress-mode-${value}`} onChange={() => choose(value)} />
                    {word}
                  </label>
                  <p id={`egress-mode-${value}`} className={`${NOTE} ml-6`}>{note}</p>
                </div>
              ))}
              <p className={`mt-3 ${NOTE}`}>{S.modeFollowed}</p>
            </fieldset>
            {through && mode !== read.mode && (mode === "observe"
              ? (
                <AskFirst question={S.modeAskObserve} yes={S.modeYesObserve} onYes={() => void saveMode()} onNo={() => choose(read.mode)}>
                  <p className="text-md">{S.modeWiden}</p>
                </AskFirst>
              ) : (
                <AskFirst question={ask} yes={S.modeYes} danger wait={reading ? S.readingCalls : null} onYes={() => void saveMode()} onNo={() => choose(read.mode)}>
                  <p className="text-md">{S.modeNow}</p>
                  {weighed(false)}
                </AskFirst>
              ))}
            {modeSaved && mode === read.mode && <Saved then={S.modeSavedThen} pending={modePending} />}
          </>)}
          {typeof read.credential_routes !== "boolean" ? <p className="mt-6 text-md text-critical">{S.routesUnread}</p> : (<>
            <fieldset aria-describedby="egress-routes-beta" className="mt-6">
              <legend className="text-base font-semibold">{S.routes} <Chip tone="beta" why="egress-routes-beta">{S.beta}</Chip></legend>
              {!read.credential_routes && !unlocks(licence, "outbound_keys") ? licence !== null && <div className="mt-2"><EnterpriseLine feature="outbound_keys" /></div> : <label className="mt-2 flex items-center gap-2 text-base font-semibold">
                <input type="checkbox" checked={routes} aria-describedby="egress-routes-note" onChange={(e) => { setRoutes(e.target.checked); setRoutesSaved(false); setRoutesPending(null); }} />
                {S.routesAdd}
              </label>}
              <p id="egress-routes-note" className={`${NOTE} ml-6`}>{S.routesOnNote}</p>
            </fieldset>
            {routes !== read.credential_routes && (
              <AskFirst question={routes ? S.routesAskOn : S.routesAskOff} yes={routes ? S.routesYesOn : S.routesYesOff} danger={!routes}
                onYes={() => void saveRoutes()} onNo={() => { setRoutes(read.credential_routes); setRoutesSaved(false); }}>
                <p className={routes ? "text-md" : "text-md text-amber"}>{routes ? S.routesOnNote : S.routesTurningOff}</p>
              </AskFirst>
            )}
            {routesSaved && routes === read.credential_routes && <Saved pending={routesPending} />}
          </>)}
          {listed !== null && (<>
            <h2 className="mt-6 text-base font-semibold">{S.recreateHeading}</h2>
            <p className={NOTE}>{S.recreateNote}</p>
            {listed === undefined ? <p className="mt-1 text-md text-critical">The apps to restart couldn't be read.</p>
              : listed.length === 0 ? <p className={NOTE}>None.</p> : (
                <ul className="mt-2 grid gap-2">
                  {listed.map((app) => (
                    <li key={app} className="grid gap-1.5">
                      <span className="flex flex-wrap items-center gap-3">
                        <span className="font-mono text-base">{app}</span>
                        {asking !== app && <Button size="sm" label={`Restart ${app} on the new setting`} onClick={() => askAbout(app)}>Restart</Button>}
                      </span>
                      {asking === app && (
                        <div className={`${CARD} grid gap-2`}>
                          <p className="text-base">{askLine(app)}</p>
                          <span className="flex flex-wrap gap-2">
                            <Button variant="danger" onClick={() => recreate(app)}>{S.recreateYes}</Button>
                            <Button variant="ghost" onClick={() => setAsking(null)}>Cancel</Button>
                          </span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
          </>)}
        </fieldset>
      )}
      {busy !== null && <p role="status" className={NOTE}>{busy}</p>}
      {/* Advanced (#118): the limits, the gateway replicas and the certificates, an admin's, folded away until a read needs
          a person, so a warning is never folded by itself. */}
      {read !== null && ((caps !== null && read.caps !== undefined) || proxiesShown(read) || caOf(read) !== null) && (
        <details className="mt-6 rounded-[10px] border border-border bg-surface px-4 py-3" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
          <summary className="cursor-pointer text-base font-semibold">{S.advanced}<span className="ml-2 font-regular text-text-dim">{S.advancedWhat}</span>
            {!advanced && capsUnsaved() && <span className="ml-2 font-regular text-amber">{S.capsUnsaved}</span>}</summary>
          <fieldset disabled={busy !== null} className="min-w-0">
            {/* The limits, an admin's (#2691): a server from before them names none, and then none is shown. */}
            {caps !== null && read.caps !== undefined && (() => {
              const moved = capsMoved();
              return (
                <section aria-label={S.capsHeading} className="mt-6">
                  <h2 className="text-base font-semibold">{S.capsHeading}</h2>
                  <p className={NOTE}>{S.capsNote}</p>
                  {CAPS.map(([key, label, note, [min, max]]) => (
                    <div key={key} className="mt-2 grid gap-1">
                      <label htmlFor={`egress-cap-${key}`} className="text-base font-semibold">{label}</label>
                      <input id={`egress-cap-${key}`} type="number" inputMode="numeric" min={min} max={max} step={1} value={caps[key]} aria-describedby={`egress-cap-${key}-note`}
                        className="w-32 rounded border border-border bg-surface px-2 py-1 text-base"
                        onChange={(e) => { capsTyped.current = true; setCaps({ ...caps, [key]: e.target.value }); setCapsSaved(false); setCapsPending(null); }} />
                      <p id={`egress-cap-${key}-note`} className={NOTE}>{note} {S.capRange.replace("<min>", () => min.toLocaleString("en")).replace("<max>", () => max.toLocaleString("en"))}.</p>
                    </div>
                  ))}
                  {moved !== null && <span className="mt-3 flex"><Button variant="primary" onClick={() => void saveCaps(moved)}>{S.capsSave}</Button></span>}
                  {capsSaved && moved === null && <Saved pending={capsPending} />}
                </section>
              );
            })()}
            {proxiesShown(read) && (<>
              <h2 className="mt-6 text-base font-semibold">{S.replicasHeading}</h2>
              <p className={NOTE}>{S.replicasNote}</p>
              {noneLive(read) && <p className="mt-2 text-md text-amber">{S.replicasNoneLive}</p>}
              <ul className="mt-2 grid gap-1">
                {read.replicas?.map((one, i) => {
                  const line = policyAge(one.current_at, landed);
                  return (
                    <li key={one.replica} className="flex flex-wrap items-baseline gap-x-3">
                      <span className="text-base" title={one.replica}>{S.replicaName.replace("<n>", String(i + 1))}</span>
                      <span className={line === S.replicaCurrent ? NOTE : "text-md text-amber"}>{line}</span>
                    </li>
                  );
                })}
              </ul>
            </>)}
          </fieldset>
          <OutboundKeys setting={read} adopt={adopt} />
        </details>
      )}
    </section>
  );
}

// The limits Settings › Outbound calls shows, in order, each with its line and its range, 0130's (#2691).
const CAPS: [keyof EgressCaps, string, string, [number, number]][] = [
  ["new_names", S.capNewNames, S.capNewNamesNote, [1, 600]],
  ["destinations", S.capDestinations, S.capDestinationsNote, [50, 5000]],
  ["pending", S.capPending, S.capPendingNote, [1, 500]],
];

// What in a read needs a person, and opens Settings › Outbound calls' Advanced (#118): a replica that doesn't hold the current
// policy, or the org's own sub-CA ending.
const needsPerson = (read: EgressSetting, now: number) => (read.replicas ?? []).some((one) => policyAge(one.current_at, now) !== S.replicaCurrent) || noneLive(read) || subCAEnding(read, now) !== null;

// The read lists only live proxies (#328): with apps' calls through Canyon and none live, every call out is refused, which
// the proxies' heading says; with calls direct and none live, there is nothing to list. A member's read names none.
const noneLive = (read: EgressSetting) => read.via === "canyon" && read.replicas !== undefined && read.replicas.length === 0;
const proxiesShown = (read: EgressSetting) => (read.replicas?.length ?? 0) > 0 || noneLive(read);

// A replica's policy age, now less the last time it held the current one (design/EGRESS.md §3.2): an old one is
// cut off from Canyon, which is why it alarms. Under a minute it asked within its 5 s polls.
const policyAge = (currentAt: string | null, now: number) => {
  if (currentAt === null) return S.replicaNone;
  return now - new Date(currentAt).getTime() < 60_000 ? S.replicaCurrent : S.replicaAge.replace("<age>", () => age(currentAt));
};

// Settings › Outbound calls for a member (design/PERMISSIONS.md, Outbound, Host settings): the host's via and the
// org's mode, read-only (setting_member), under who changes them. The mode only while calls go through Canyon,
// where it applies. Fail closed: a value this build does not know is not read.
function OutboundRead({ record }: { record: Preferences }) {
  const [read, setRead] = useState<EgressSetting | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getEgress().then((answer) => { if (live) setRead(answer); }, (err: unknown) => { if (live) setFailure(said(err)); });
    return () => { live = false; };
  }, []);
  const via = VIA.find(([value]) => value === read?.via);
  const mode = MODES.find(([value]) => value === read?.mode);
  const routes = ROUTES.find(([value]) => value === read?.credential_routes);
  const unread = read !== null && (via === undefined || mode === undefined || routes === undefined);
  const shown = (id: string, legend: string, [, word, note]: readonly [unknown, string, string]) => (
    <div role="group" aria-labelledby={`${id}-legend`} aria-describedby={`${id}-beta`} className="mt-4">
      <p id={`${id}-legend`} className="text-base font-semibold">{legend} <Chip tone="beta" why={`${id}-beta`}>{S.beta}</Chip></p>
      <p className="mt-1.5 text-base font-medium">{word}</p>
      <p className={NOTE}>{note}</p>
    </div>
  );
  return (
    <section aria-label="Outbound calls">
      <AdminOnly line={S.outboundAdmin} record={record} className={NOTE} />
      {(failure !== null || unread) && <p role="alert" className="mt-2 text-base text-critical">{failure ?? "Outbound couldn't be read."}</p>}
      {!unread && via !== undefined && shown("egress-via-read", S.via, via)}
      {!unread && via?.[0] === "canyon" && mode !== undefined && shown("egress-mode-read", S.mode, mode)}
      {!unread && routes !== undefined && shown("egress-routes-read", S.routes, routes)}
    </section>
  );
}
