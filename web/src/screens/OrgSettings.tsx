import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { endSession, getPeople, listSessions, putPreferences, said, type ListedSession, type Overridable, type Person, type Preferences, type PreferencesEdit } from "../api";
import { AUTH, PEOPLE, S, SESSIONS } from "../strings";
import { Button } from "../ui/Button";
import { EnterpriseLine, unlocks, useLicence } from "../ui/Enterprise";
import { AskFirst } from "../ui/AskFirst";
import { ago, stamp, until } from "../ui/Age";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";
import { useSaveChoice } from "../ui/Saved";
import { CELL, HEAD, TableWrap, WRAP_CELL } from "../ui/Table";
import { SaveSection } from "../ui/SaveSection";

const H2 = "mt-5 text-lg font-semibold";
const SUB = "mt-1 text-md text-text-dim";
const LABEL = "mb-1 block text-md font-semibold text-text-dim";
const FIELD = "rounded-lg border border-border bg-surface px-2.5 py-1.5 text-base";
const NOTE = "mt-2 text-md text-text-dim";

// adminsLine names the org's admins by address to a member, as the no-access page does (design/PERMISSIONS.md, The model,
// Who to ask): admin_emails and bootstrap_admins together, each once, sorted; null when no admin is listed by address.
export const adminsLine = (record: Preferences) => {
  const admins = [...new Set([...record.admin_emails, ...record.bootstrap_admins])].sort();
  return admins.length === 0 ? null : S.needAdmins.replace("<admins>", () => admins.join(", "));
};

// AdminOnly is a line telling a member that only an admin does something, then who the admins are (adminsLine).
export function AdminOnly({ line, record, className = SUB }: { line: string; record: Preferences; className?: string }) {
  const admins = adminsLine(record);
  return <p className={className}><span>{line}</span>{admins !== null && <> <span>{admins}</span></>}</p>;
}
// A Sign-ins time: one line, never wrapped into a column of fragments (#415).
const TIME = "py-2 pr-3 whitespace-nowrap max-[600px]:hidden";
const PINNED = "mt-3 rounded-xl border border-border bg-surface-2 px-3.5 py-3";

// The variable each pinned key is set from (design/ONBOARDING.md §1). A read-only field names it,
// so nobody edits a value that will not take, or guesses why the box will not accept typing.
const VARIABLE: Record<Overridable, string> = {
  org_name: "CANYON_ORG",
  allowed_domains: "CANYON_OIDC_ALLOWED_DOMAINS",
  allowed_emails: "CANYON_OIDC_ALLOWED_EMAILS",
  admin_claim: "CANYON_ADMIN_CLAIM",
  admin_value: "CANYON_ADMIN_VALUE",
  responder_claim: "CANYON_RESPONDER_CLAIM",
  responder_value: "CANYON_RESPONDER_VALUE",
  groups_claim: "CANYON_GROUPS_CLAIM",
};

const pinnedIn = (record: Preferences, key: Overridable) => record.overridden.includes(key);
// A demo host answers no viewer and every caller on it is an admin, which is what the server
// decides too — so an absent viewer is not a member.
export const isAdmin = (record: Preferences) => (record.viewer?.role ?? "admin") === "admin";
// The bare domain of an address, or null for a string with no `@` — a half-typed row is not a domain.
export function domainOf(email: string): string | null {
  const at = email.indexOf("@");
  return at === -1 ? null : email.slice(at + 1).toLowerCase();
}

// The domains as a sentence names them: a, a or b, a, b or c.
const listed = (domains: string[]) => (domains.length < 2 ? domains.join("") : `${domains.slice(0, -1).join(", ")} or ${domains.at(-1)}`);

// Values is a list nobody on this screen can change: an operator-pinned key, the bootstrap admins,
// or every list when a member is reading. An empty one says what it is rather than rendering as a gap: a list of people
// holds nobody, and a list of anything else says what it doesn't hold (#140).
function Values({ values, empty = "Nobody." }: { values: string[]; empty?: string }) {
  if (values.length === 0) return <p className="text-base text-text-dim">{empty}</p>;
  return <ul className="flex flex-col gap-1">{values.map((one) => <li key={one} className="font-mono text-base">{one}</li>)}</ul>;
}

// List is one editable list of addresses or domains. Nothing is checked here: the shapes, the
// bounds and the three refusals are the server's, and the admin reads them in the server's own
// sentence (contracts/routes.md row 219). `mine` marks the reader's own row `you`.
function List({ name, values, onChange, add, mine = null }: { name: string; values: string[]; onChange: (next: string[]) => void; add: string; mine?: string | null }) {
  const [added, setAdded] = useState(false); // a row the button added takes the cursor; one drawn from the read doesn't
  return (
    <>
      {/* Ordinal labels, so a row keeps its name while its address is being typed; wide enough for a whole address. */}
      {values.map((one, i) => (
        <span key={i} className="mt-1.5 flex items-center gap-1">
          <input aria-label={`${name} ${i + 1}`} className={`${FIELD} max-w-md min-w-0 flex-1`} value={one} autoFocus={added && i === values.length - 1}
            onChange={(event) => onChange(values.map((was, at) => (at === i ? event.target.value : was)))} />
          {/* Named by the address it removes, so a screen reader hears which (#332); a row still empty by its number. */}
          <button type="button" className="text-base text-link" aria-label={one.trim() === "" ? `Remove ${name.toLowerCase()} ${i + 1}` : `Remove ${one.trim()}`}
            onClick={() => onChange(values.filter((_, at) => at !== i))}>×</button>
          {one === mine && <span className="text-md text-text-dim">you</span>}
        </span>
      ))}
      <span className="mt-2 flex">
        <button type="button" className="text-md font-medium text-link hover:underline" onClick={() => { setAdded(true); onChange([...values, ""]); }}><span aria-hidden="true">+ </span>{add}</button>
      </span>
    </>
  );
}

// Pinned is a key the environment sets: read-only, naming the variable it comes from, so it is an admin's alone; a member
// reads what the key holds, plain (#118). An empty
// list shows the variable and no values, never "Nobody." — a member's read redacts the admin claim
// while `overridden` still names the pair, and a reader who cannot tell a redacted field from an
// unset one reads an operator-pinned claim as no claim at all (contracts/routes.md row 219).
function Pinned({ keys, values }: { keys: Overridable[]; values: string[] }) {
  return (
    <div className={PINNED}>
      {values.length > 0 && <Values values={values} />}
      <p className={NOTE}>Set in Canyon's server configuration, as {keys.map((key) => VARIABLE[key]).join(" and ")}, so it can't be changed here.</p>
    </div>
  );
}

// The draft the three sections edit, held by whoever draws them rather than by any one of them:
// this page saves each section on its own, and onboarding's four steps write the row once at the
// end. Seeded from the record, so the form holds what the server stored, never what was typed at it.
export function useOrgDraft(record: Preferences) {
  const [orgName, setOrgName] = useState(record.org_name);
  const [emails, setEmails] = useState(record.allowed_emails);
  const [domains, setDomains] = useState(record.allowed_domains);
  const [admins, setAdmins] = useState(record.admin_emails);
  const [claim, setClaim] = useState(record.admin_claim ?? "");
  const [value, setValue] = useState(record.admin_value ?? "");
  // A section's Save takes the server's answer back into its own keys alone, so another section's typing stays (D16).
  const took = {
    org: (r: Preferences) => setOrgName(r.org_name),
    signIn: (r: Preferences) => { setEmails(r.allowed_emails); setDomains(r.allowed_domains); },
    admins: (r: Preferences) => { setAdmins(r.admin_emails); setClaim(r.admin_claim ?? ""); setValue(r.admin_value ?? ""); },
  };
  return { orgName, setOrgName, emails, setEmails, domains, setDomains, admins, setAdmins, claim, setClaim, value, setValue, took };
}

const differs = (was: unknown, now: unknown) => JSON.stringify(was) !== JSON.stringify(now);
const has = (edit: PreferencesEdit) => Object.keys(edit).length > 0;

// The props every section takes. A section draws its own fields and nothing around them: the
// heading above it and the Save under it belong to whoever is drawing it. `mine` is the reader's
// own address on the screen setting this host up for the first time, and null on the settings
// page: it is what marks a row `you` and what the domain box is about.
// people stands in for the People list where a screen draws who may sign in its own way: Settings › People's table.
interface Fields { record: Preferences; draft: ReturnType<typeof useOrgDraft>; admin: boolean; mine?: string | null; people?: ReactNode }

export function OrganisationFields({ record, draft, admin }: Fields) {
  return (
    <>
      <label className={`${LABEL} mt-3`} htmlFor="org-name">Organization name</label>
      {admin && pinnedIn(record, "org_name")
        ? <Pinned keys={["org_name"]} values={[record.org_name]} />
        : admin
          ? <input id="org-name" className={FIELD} value={draft.orgName} onChange={(event) => draft.setOrgName(event.target.value)} />
          : <p className="text-base">{record.org_name}</p>}
      <p className={NOTE}>Shown on every app's go-live checklist.</p>
    </>
  );
}

export function SignInFields({ record, draft, admin, mine = null, people }: Fields) {
  const myDomain = mine === null ? null : domainOf(mine);
  // The box owns the reader's own domain and the list below owns every other one, so one domain is
  // never two controls that can disagree about it.
  const others = myDomain === null ? draft.domains : draft.domains.filter((one) => one !== myDomain);
  const ticked = myDomain !== null && draft.domains.includes(myDomain);
  const box = myDomain !== null && admin && !pinnedIn(record, "allowed_domains");
  return (
    <>
      <p className={`${LABEL} mt-3`}>People</p>
      {people !== undefined ? people : admin && pinnedIn(record, "allowed_emails")
        ? <Pinned keys={["allowed_emails"]} values={record.allowed_emails} />
        : admin
          ? <List name="Address" values={draft.emails} onChange={draft.setEmails} add="Add person" mine={mine} />
          : record.allowed_emails.length === 0 && record.allowed_domains.length > 0
            // no one by address is not nobody while a domain lets people in (#118)
            ? <p className="text-base text-text-dim">{`No one by address; anyone at ${listed(record.allowed_domains)} can sign in.`}</p>
            : <Values values={record.allowed_emails} />}
      <p className={`${LABEL} mt-3`}>Domains</p>
      {admin && pinnedIn(record, "allowed_domains")
        ? <Pinned keys={["allowed_domains"]} values={record.allowed_domains} />
        : admin
          ? (
            <>
              {/* Never prefilled and never ticked: the reader's address proves their account works,
                  it does not prove the domain is a company's. An admin on a consumer mail provider
                  must not admit that whole provider on one Continue click, and there is no list of
                  consumer domains here to decide that for them (design/ONBOARDING.md §3). */}
              {box && (
                <div className={PINNED}>
                  <label className="flex items-center gap-2 text-base">
                    <input type="checkbox" checked={ticked}
                      onChange={(event) => draft.setDomains(event.target.checked ? [myDomain, ...others] : others)} />
                    {`Allow everyone at ${myDomain}`}
                  </label>
                  <p className={NOTE}>Anyone at this domain who can sign in to your sign-in provider can sign in to Canyon.</p>
                </div>
              )}
              <List name="Domain" values={others} onChange={(next) => draft.setDomains(ticked ? [myDomain, ...next] : next)} add="Add domain" />
            </>
          )
          : <Values values={record.allowed_domains} empty="No domain is allowed." />}
      {/* The box already carries the consequence; without a box the lists need it said once. */}
      {!box && <p className={NOTE}>Anyone at an allowed domain who can sign in to your sign-in provider can sign in to Canyon.</p>}
      {/* Only where the reader can add one: a list the server pins offers no Add. */}
      {admin && !pinnedIn(record, "allowed_emails") && <p className={NOTE}>Canyon does not send invitations. Add an address, then tell that person to open Canyon and sign in.</p>}
    </>
  );
}

export function AdminFields({ record, draft, admin, mine = null }: Fields) {
  // The claim and its value are present together or absent together, and both are absent on a
  // member's read: the pair is whatever the read carries, never a blank standing in for one.
  const pair = [record.admin_claim, record.admin_value].filter((one) => one !== undefined);
  const everyone = [...new Set([...record.admin_emails, ...record.bootstrap_admins])];
  return (
    <>
      {/* Two groups, never one merged list. The environment's admins are answered apart from the
          row's and are not a key a PUT can write, so a single list would let somebody remove one,
          see the save succeed, and have that person still be an admin. */}
      {/* Who the environment makes an admin is everyone's to read, the variable's name an admin's alone (#118): a member
          reads every admin in one list. */}
      {admin && record.bootstrap_admins.length > 0 && (
        <>
          <p className={`${LABEL} mt-3`}>From the environment</p>
          <div className={PINNED}>
            <Values values={record.bootstrap_admins} />
            <p className={NOTE}>Made admins in Canyon's server configuration, as CANYON_ADMINS, so they can't be removed here.</p>
          </div>
        </>
      )}
      <p className={`${LABEL} mt-3`}>By email</p>
      {admin
        ? <List name="Admin" values={draft.admins} onChange={draft.setAdmins} add="Add an admin" mine={mine} />
        : everyone.length === 0 ? <p className="text-base text-text-dim">No admin is listed by email address.</p> : <Values values={everyone} />}
      {/* The sign-in group is an admin's alone (#118): a member is answered neither the claim nor its value, and the
          variables that pin them are an admin's to read. */}
      {admin && (<>
        <p className={`${LABEL} mt-3`}>By a group in your sign-in provider (optional)</p>
        {pinnedIn(record, "admin_claim")
          ? <Pinned keys={["admin_claim", "admin_value"]} values={pair} />
          : (
            <span className="flex flex-wrap items-center gap-2">
              <input aria-label="Claim" placeholder="Claim (such as groups)" className={FIELD} value={draft.claim} onChange={(event) => draft.setClaim(event.target.value)} />
              <input aria-label="Value" placeholder="Value it must have" className={FIELD} value={draft.value} onChange={(event) => draft.setValue(event.target.value)} />
            </span>
          )}
        <p className={NOTE}>Anyone whose sign-in has this claim set to this value is an admin. Canyon reads it each time someone signs in, so it takes effect at your next sign-in.</p>
      </>)}
      <p className={NOTE}>Admins change these settings and the rules. On each app, its owners and contributors deploy and promote it, its read-only members can only open it, and only an admin or a security responder approves a blocking finding.</p>
    </>
  );
}

// The security responders (design/PERMISSIONS.md, Security responders), an admin's alone: the read answers
// the three keys to an admin only, so whoever else reads the page is shown none of it. Like the admins,
// by address or by the sign-in claim whose pair is set both or neither.
function ResponderFields({ record, emails, setEmails, claim, setClaim, value, setValue }: {
  record: Preferences; emails: string[]; setEmails: (next: string[]) => void; claim: string; setClaim: (next: string) => void; value: string; setValue: (next: string) => void;
}) {
  const pair = [record.responder_claim, record.responder_value].filter((one) => one !== undefined);
  return (
    <>
      <p className={SUB}>{S.responders}</p>
      <p className={`${LABEL} mt-3`}>By email</p>
      <List name="Responder" values={emails} onChange={setEmails} add="Add a responder" />
      <p className={`${LABEL} mt-3`}>By a group in your sign-in provider (optional)</p>
      {pinnedIn(record, "responder_claim")
        ? <Pinned keys={["responder_claim", "responder_value"]} values={pair} />
        : (
          <span className="flex flex-wrap items-center gap-2">
            <input aria-label="Responder claim" placeholder="Claim (such as groups)" className={FIELD} value={claim} onChange={(event) => setClaim(event.target.value)} />
            <input aria-label="Responder value" placeholder="Value it must have" className={FIELD} value={value} onChange={(event) => setValue(event.target.value)} />
          </span>
        )}
      <p className={NOTE}>Anyone whose sign-in has this claim set to this value is a security responder. Canyon reads it each time someone signs in, so it takes effect at their next sign-in.</p>
    </>
  );
}

// Settings › General: the org's name, saved on its own. A pinned name has no Save: its only answer is set_by_operator.
export function OrganisationSettings({ record, adopt }: { record: Preferences; adopt: (answer: Preferences) => void }) {
  const draft = useOrgDraft(record);
  const admin = isAdmin(record);
  const edit: PreferencesEdit = admin && !pinnedIn(record, "org_name") && draft.orgName !== record.org_name ? { org_name: draft.orgName } : {};
  return (
    <>
      {!admin && <AdminOnly line={S.settingsAdmin} record={record} />}
      <section aria-label="Organization">
        <OrganisationFields record={record} draft={draft} admin={admin} />
        <SaveSection label="Save the organization name" changed={has(edit)} save={() => putPreferences(edit).then((answer) => { adopt(answer); draft.took.org(answer); })} />
      </section>
    </>
  );
}

// Settings › People: who may sign in, who administers Canyon, and the groups claim — the
// same fields as onboarding's steps, in the same order and the same words, because an org changing
// its membership a year later should meet the form it already filled in (design/ONBOARDING.md §3).
// One Save for the page, sending only the keys that changed: a key the environment pins is never
// sent, since its only answer is set_by_operator, and an untouched list is not re-judged by the
// server's membership checks. The record is the page's: a Save's answer is the record.
export function PeopleSettings({ record, adopt }: { record: Preferences; adopt: (answer: Preferences) => void }) {
  const draft = useOrgDraft(record);
  const admin = isAdmin(record);
  const [groups, setGroups] = useState(record.groups_claim);
  const groupsPinned = pinnedIn(record, "groups_claim");
  // Setting or changing the groups claim is Canyon Enterprise's (#2879); clearing it never is.
  const licence = useLicence();
  const groupsUnlocked = unlocks(licence, "group_sync");
  const [responders, setResponders] = useState(record.responder_emails ?? []);
  const [responderClaim, setResponderClaim] = useState(record.responder_claim ?? "");
  const [responderValue, setResponderValue] = useState(record.responder_value ?? "");
  // Each section saves its own keys and only the ones that changed (D16): a key the environment pins is never sent, since
  // its only answer is set_by_operator, and an untouched list is not re-judged by the server's membership checks.
  // Who may sign in by address is the table's, saved by each Add and each removal; the section's Save holds the domains.
  const table = admin && !pinnedIn(record, "allowed_emails");
  const signIn: PreferencesEdit = {};
  if (admin && !pinnedIn(record, "allowed_domains") && differs(record.allowed_domains, draft.domains)) signIn.allowed_domains = draft.domains;
  const admins: PreferencesEdit = {};
  if (admin && differs(record.admin_emails, draft.admins)) admins.admin_emails = draft.admins;
  if (admin && !pinnedIn(record, "admin_claim") && differs([record.admin_claim ?? "", record.admin_value ?? ""], [draft.claim, draft.value])) {
    admins.admin_claim = draft.claim === "" ? null : draft.claim;
    admins.admin_value = draft.claim === "" ? null : draft.value;
  }
  const responding: PreferencesEdit = {};
  if (admin && differs(record.responder_emails ?? [], responders)) responding.responder_emails = responders;
  if (admin && !pinnedIn(record, "responder_claim") && differs([record.responder_claim ?? "", record.responder_value ?? ""], [responderClaim, responderValue])) {
    responding.responder_claim = responderClaim === "" ? null : responderClaim;
    responding.responder_value = responderClaim === "" ? null : responderValue;
  }
  const grouping: PreferencesEdit = admin && !groupsPinned && differs(record.groups_claim, groups) ? { groups_claim: groups } : {};
  const send = (edit: PreferencesEdit, took: (answer: Preferences) => void) => () => putPreferences(edit).then((answer) => { adopt(answer); took(answer); });

  return (
    <>
      {!admin && <AdminOnly line={S.settingsAdmin} record={record} />}
      <section aria-label="People and sign-in">
        <section aria-label="Who may sign in">
          <h2 className={H2}>Who may sign in</h2>
          <SignInFields record={record} draft={draft} admin={admin} people={table ? <PeopleTable record={record} adopt={(answer) => { draft.setEmails(answer.allowed_emails); adopt(answer); }} /> : undefined} />
          <p className={NOTE}>A removal takes effect on that person's next request.</p>
          <SaveSection label="Save who may sign in" changed={has(signIn)} save={send(signIn, draft.took.signIn)} />
        </section>
        <section aria-label="Who administers Canyon">
          <h2 className={H2}>Who administers Canyon</h2>
          <AdminFields record={record} draft={draft} admin={admin} />
          <SaveSection label="Save the admins" changed={has(admins)} save={send(admins, draft.took.admins)} />
        </section>
        {admin && (
          <section aria-label="Security responders">
            <h2 className={H2}>Security responders</h2>
            <ResponderFields record={record} emails={responders} setEmails={setResponders} claim={responderClaim} setClaim={setResponderClaim} value={responderValue} setValue={setResponderValue} />
            <SaveSection label="Save the security responders" changed={has(responding)} save={send(responding, (answer) => {
              setResponders(answer.responder_emails ?? []); setResponderClaim(answer.responder_claim ?? ""); setResponderValue(answer.responder_value ?? "");
            })} />
          </section>
        )}
        <section aria-label="Groups">
          <h2 className={H2}>Groups</h2>
          <label className={`${LABEL} mt-3`} htmlFor="groups-claim">Group claim</label>
          {admin && groupsPinned
            ? <Pinned keys={["groups_claim"]} values={[record.groups_claim]} />
            : admin && groupsUnlocked
              ? <input id="groups-claim" className={FIELD} value={groups} onChange={(event) => setGroups(event.target.value)} />
              : admin && licence !== null
                ? (<>
                  <Values values={groups === "" ? [] : [groups]} empty="No group claim is set." />
                  {groups !== "" && <span className="mt-1 flex"><Button size="sm" variant="ghost" label="Clear the group claim" onClick={() => setGroups("")}>Clear</Button></span>}
                  <div className="mt-1"><EnterpriseLine feature="group_sync" /></div>
                </>)
                : <Values values={record.groups_claim === "" ? [] : [record.groups_claim]} empty="No group claim is set." />}
          <p className={NOTE}>The claim in a person's sign-in that lists their groups, often groups. Once it's set, owners can share an app with a group. Canyon reads it each time someone signs in.</p>
          <SaveSection label="Save the group claim" changed={has(grouping)} save={send(grouping, (answer) => setGroups(answer.groups_claim))} />
        </section>
      </section>
    </>
  );
}


// The reader's live sessions, and everyone's to an admin (contracts/routes.md, Sessions): how each signed in, an MCP
// client by its name, and Disconnect on every one but the reader's own browser session, which keeps Sign out.
export function Sessions({ admin }: { admin: boolean }) {
  const [sessions, setSessions] = useState<ListedSession[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // An answer without the list draws none: the list is a part of the page, and never takes the rest of it down.
  const read = () => listSessions().then((answer) => setSessions(Array.isArray(answer?.sessions) ? answer.sessions : null), (err: unknown) => setFailure(said(err)));
  useEffect(() => { void read(); }, []);
  // A disconnect ends someone's access, so it asks first, saying what stops (D16), at the row whose Disconnect was
  // pressed (#297): under the table it was off-screen in a long list. Cancel hands the keyboard back to that Disconnect,
  // and a refusal is said in the question, which stays for another try.
  const [ending, setEnding] = useState<ListedSession | null>(null);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const end = (id: string) => {
    setSending(true);
    void endSession(id).then(() => { setEnding(null); return read(); }, (err: unknown) => setRefusal(said(err))).finally(() => setSending(false));
  };
  const cancel = () => {
    const back = ending === null ? undefined : buttons.current.get(ending.id);
    setEnding(null);
    back?.focus();
  };
  const named = (s: ListedSession) => (s.flow === "oauth" ? SESSIONS.flow.oauth.replace("<client>", s.client ?? "") : SESSIONS.flow[s.flow]);
  return (
    <section aria-label={SESSIONS.title}>
      <p className={SUB}>{SESSIONS.line}</p>
      {failure !== null && <p className="mt-2 text-md text-critical">{failure}</p>}
      {sessions !== null && (
        // Below 600px a row is two lines, how over when, with Disconnect beside them (#100's review): the columns are a
        // wide screen's, and the second line says what each date is.
        <table className="mt-3 w-full text-left text-md max-[600px]:block">
          <thead className="text-text-dim max-[600px]:hidden">
            <tr>
              {admin && <th className="py-1.5 font-medium">{SESSIONS.person}</th>}
              <th className="py-1.5 font-medium">{SESSIONS.how}</th>
              <th className="py-1.5 font-medium">{SESSIONS.since}</th>
              <th className="py-1.5 font-medium">{SESSIONS.lastUsed}</th>
              <th className="py-1.5 font-medium">{SESSIONS.expires}</th>
              <th className="py-1.5"><span className="sr-only">{SESSIONS.disconnect}</span></th>
            </tr>
          </thead>
          <tbody className="max-[600px]:block">
            {sessions.map((s) => {
              const how = named(s);
              const own = s.current && s.flow === "browser";
              // Each time how long ago, or how long until it ends, its date and time on hover (#415).
              const dates = [`${SESSIONS.since} ${ago(s.created_at)}`, ...(s.last_seen_at === null ? [] : [`${SESSIONS.lastUsed.toLowerCase()} ${ago(s.last_seen_at)}`]), `${SESSIONS.expires.toLowerCase()} ${until(s.expires_at)}`];
              return (
                <Fragment key={s.id}>
                <tr className="border-t border-border max-[600px]:grid max-[600px]:grid-cols-[minmax(0,1fr)_auto] max-[600px]:items-center max-[600px]:gap-x-3 max-[600px]:py-2">
                  {admin && <td className="py-2 pr-3 max-[600px]:col-start-1 max-[600px]:py-0 max-[600px]:font-medium"><span className="block max-w-[16rem] truncate" title={s.person?.email}>{s.person?.email ?? ""}</span></td>}
                  <td className="py-2 pr-3 max-[600px]:col-start-1 max-[600px]:py-0">
                    <span className="max-[600px]:block">{how}{own && <span className="hidden max-[600px]:inline">{` · ${SESSIONS.current.toLowerCase()}`}</span>}</span>
                    <span className="hidden text-sm text-text-dim max-[600px]:block">{dates.join(" · ")}</span>
                  </td>
                  <td className={TIME} title={stamp(s.created_at)}>{ago(s.created_at)}</td>
                  <td className={TIME} title={s.last_seen_at === null ? undefined : stamp(s.last_seen_at)}>{s.last_seen_at === null ? "" : ago(s.last_seen_at)}</td>
                  <td className={TIME} title={stamp(s.expires_at)}>{until(s.expires_at)}</td>
                  <td className={`py-2 text-right max-[600px]:col-start-2 max-[600px]:row-start-1 max-[600px]:row-span-3 max-[600px]:py-0 ${own ? "max-[600px]:hidden" : ""}`}>
                    {own
                      ? <span className="text-text-dim">{SESSIONS.current}</span>
                      : <Button ref={(el) => { if (el === null) buttons.current.delete(s.id); else buttons.current.set(s.id, el); }} size="sm" variant="ghost"
                        label={`${SESSIONS.disconnect} ${s.id}`} onClick={() => { setRefusal(null); setEnding(s); }}>{SESSIONS.disconnect}</Button>}
                  </td>
                </tr>
                {ending?.id === s.id && (
                  <tr className="max-[600px]:block">
                    <td colSpan={admin ? 6 : 5} className="pb-3 max-[600px]:block">
                      <AskFirst question={(s.person?.email !== undefined && admin ? SESSIONS.disconnectTheirs.replace("<person>", () => s.person!.email) : SESSIONS.disconnectAsk).replace("<how>", () => how)}
                        yes={SESSIONS.disconnect} danger busy={sending} onYes={() => end(s.id)} onNo={cancel}>
                        <p className="text-md">{SESSIONS.disconnectMeans}</p>
                        {refusal !== null && <p role="alert" className="text-md text-critical">{refusal}</p>}
                      </AskFirst>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

// Settings › People's table (big move C; contracts/routes.md, People), an admin's: who may sign in, each with the shared
// avatar, their name over their address, their role and their newest sign-in. Add person saves an address onto the list
// at once; a row on the list has a menu whose Remove asks first, saying what removing does — or, while the address's
// domain is allowed, that it still lets them in (D16: ending access asks first). A row in by a domain alone says so and
// has no menu: there is no address to remove. Read again after each change.
function PeopleTable({ record, adopt }: { record: Preferences; adopt: (answer: Preferences) => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [asking, setAsking] = useState<Person | null>(null);
  const choice = useSaveChoice();
  const read = () => getPeople().then((answer) => setPeople(Array.isArray(answer?.people) ? answer.people : []), (err: unknown) => setFailure(said(err)));
  useEffect(() => { void read(); }, []);
  const save = (emails: string[]) => void choice.save(() => putPreferences({ allowed_emails: emails }).then((answer) => { adopt(answer); setAsking(null); setTyped(""); return read(); }));
  const listed = (email: string) => record.allowed_emails.includes(email);
  const address = typed.trim().toLowerCase();
  const addable = address.includes("@") && !listed(address); // the server judges the address; this only holds back nothing typed
  if (failure !== null) return <p className="text-base text-critical">{failure}</p>;
  if (people === null) return null;
  return (
    <div className="grid gap-2">
      <TableWrap minWidth={560}>
        <table className="w-full border-collapse bg-surface text-base">
          <thead>
            <tr>
              <th className={HEAD}>{PEOPLE.person}</th>
              <th className={HEAD}>{PEOPLE.role}</th>
              <th className={HEAD}>{PEOPLE.lastSignIn}</th>
              <th className={HEAD}><span className="sr-only">{PEOPLE.actionsColumn}</span></th>
            </tr>
          </thead>
          <tbody>
            {people.map((one) => (
              <tr key={one.email}>
                <td className={WRAP_CELL}>
                  <span className="flex items-center gap-2.5">
                    <Avatar name={one.display ?? one.email} />
                    <span className="grid min-w-0 leading-snug">
                      {one.display !== undefined && <span className="font-medium">{one.display}</span>}
                      <span className={one.display === undefined ? "" : "text-sm text-text-dim"}>{one.email}</span>
                      {!listed(one.email) && one.domain !== undefined && <span className="text-sm text-text-faint">{PEOPLE.viaDomain.replace("<domain>", () => one.domain!)}</span>}
                    </span>
                  </span>
                </td>
                <td className={CELL}>{AUTH.role[one.role]}</td>
                <td className={CELL}>{one.last_signed_in_at === undefined ? <span className="text-text-faint">{PEOPLE.never}</span> : ago(one.last_signed_in_at)}</td>
                <td className={`${CELL} relative w-10 text-right`}>
                  {listed(one.email) && (
                    <>
                      <button type="button" aria-label={PEOPLE.actions.replace("<email>", () => one.email)} aria-expanded={menu === one.email}
                        className="grid size-8 place-items-center rounded-[7px] text-text-dim hover:bg-surface-2" onClick={() => setMenu(menu === one.email ? null : one.email)}>
                        <Icon name="more" />
                      </button>
                      {menu === one.email && (
                        <div role="menu" className="absolute top-full right-2 z-10 grid w-[160px] rounded-[10px] border border-border-strong bg-surface p-1.5 shadow-overlay">
                          <button type="button" role="menuitem" className="rounded-[7px] px-2.5 py-2 text-left text-base text-critical hover:bg-surface-2"
                            onClick={() => { setMenu(null); choice.clear(); setAsking(one); }}>{PEOPLE.remove}</button>
                        </div>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {asking !== null && (
        <AskFirst question={PEOPLE.removeAsk.replace("<email>", () => asking.email)} yes={PEOPLE.remove} danger busy={choice.sending}
          onYes={() => save(record.allowed_emails.filter((email) => email !== asking.email))} onNo={() => setAsking(null)}>
          <p className="text-md">{asking.domain !== undefined ? PEOPLE.removeDomain.replace("<domain>", () => asking.domain!) : PEOPLE.removeMeans}</p>
        </AskFirst>
      )}
      <span className="mt-1 flex flex-wrap items-center gap-2">
        <input aria-label={PEOPLE.addLabel} placeholder={PEOPLE.addLabel} className={`${FIELD} max-w-md min-w-0 flex-1`} value={typed} onChange={(event) => setTyped(event.target.value)} />
        {addable && !choice.sending ? <Button variant="secondary" onClick={() => save([...record.allowed_emails, address])}>{PEOPLE.add}</Button>
          : <Button disabled reason={choice.sending ? "Saving…" : PEOPLE.addFirst}>{PEOPLE.add}</Button>}
      </span>
      {choice.line()}
    </div>
  );
}
