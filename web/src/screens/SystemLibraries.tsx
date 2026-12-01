import { useContext, useEffect, useState } from "react";
import { ApiError, getImage, getPreferences, said, waiting, type ImageFinding, type ImageRead, type Status } from "../api";
import { KNOWN_VULN, LIBRARIES as L, S } from "../strings";
import { ago } from "../ui/Age";
import { Chip } from "../ui/Chip";
import { Disclosure } from "../ui/Disclosure";
import { RailContext } from "../ui/Rail";

const H2 = "text-base font-semibold";
const ENVS = [["preview", "Preview"], ["prod", "Production"]] as const;
type EnvKey = (typeof ENVS)[number][0];
// What an environment's read answered: the read, nothing to show (nothing deployed there, or not the reader's), or why it failed.
type Answer = ImageRead | "none" | { failed: string };

const STATES = new Set(["checked", "could_not_check", "not_scanned"]);
// Fail closed: a read whose shape the card does not know is not read, never shown as nothing found.
const whole = (read: ImageRead) => STATES.has(read?.state) && typeof read.why === "string" && Array.isArray(read.findings) && Array.isArray(read.notes);

// Where a package is, in a developer's words: system libraries for the os class, build tools for the rest (#2605, #2079).
const placeOf = (cls: string) => (cls === "os" ? L.inOs : L.inTools);
const fill = (text: string, values: Record<string, string>) => text.replace(/<(\w+)>/g, (all, key: string) => values[key] ?? all);

// A package's counted findings together, in the read's order: most severe first, so its first is its severity.
// Each package by its name and version, each of its vulnerabilities once (#326): one package two layers hold, as Go's
// standard library in two binaries, is one finding per layer, and one vulnerability to a person.
function byPackage(findings: ImageFinding[]): ImageFinding[][] {
  const out = new Map<string, ImageFinding[]>();
  for (const one of findings) {
    const key = `${one.dependency.name}\u0000${one.dependency.version}`;
    const held = out.get(key) ?? [];
    if (!held.some((other) => other.dependency.vulnerability === one.dependency.vulnerability)) out.set(key, [...held, one]);
  }
  return [...out.values()];
}

// What fixes it, in D5's words (#326): the system libraries' own fix as the server says it, and the build tools' next
// update, never the buildpack or launcher that brings it.
const fixOf = (one: ImageFinding) => (one.class === "os" ? one.properties.canyon.fix : KNOWN_VULN.toolsFix);

// What Canyon's patches fixed, one line per package, its vulnerabilities together and where it was (#2631): patched[]
// names one fix per vulnerability.
function fixedLines(patched: NonNullable<ImageRead["patched"]>): string[] {
  const lines = new Map<string, { one: (typeof patched)[number]; vulnerabilities: string[] }>();
  for (const one of patched) {
    const key = `${one.name}\u0000${one.from}\u0000${one.to}\u0000${one.class}`;
    const line = lines.get(key) ?? { one, vulnerabilities: [] };
    if (!line.vulnerabilities.includes(one.vulnerability)) line.vulnerabilities.push(one.vulnerability);
    lines.set(key, line);
  }
  return [...lines.values()].map(({ one, vulnerabilities }) =>
    fill(L.fixed, { name: one.name, from: one.from, to: one.to, vulnerability: vulnerabilities.join(", "), place: placeOf(one.class) }));
}

function PackageCard({ findings }: { findings: ImageFinding[] }) {
  const [first] = findings as [ImageFinding];
  const { name, version } = first.dependency;
  const { severity } = first.properties.canyon;
  const head = fill(findings.length === 1 ? L.headOne : L.head, { name, version, n: String(findings.length) });
  const places = [...new Set(findings.map((one) => placeOf(one.class)))];
  const fixes = [...new Set(findings.map(fixOf))];
  return (
    <article aria-label={head} className="rounded-xl border border-border bg-surface px-3.5 py-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <Chip tone={severity}>{severity[0]!.toUpperCase() + severity.slice(1)}</Chip>
        <span className="text-lg font-semibold">{head}</span>
        <span className="text-md text-text-dim">{places.join(" · ")}</span>
      </div>
      <ul className="mt-2 grid gap-1 text-md text-text-dim">
        {findings.map((one) => <li key={one.dependency.vulnerability}>{fill(L.advisory, { vulnerability: one.dependency.vulnerability, fixed: one.dependency.fixed })}</li>)}
      </ul>
      {fixes.map((fix) => <p key={fix} className="mt-2 text-base">{fix}</p>)}
    </article>
  );
}

// One sentence, one set of numbers, where it counted something (#366): the server's why counts High and Critical alone,
// as the go-live check does, and the list every severity, so the two read as one count with its High part.
function sentence(read: ImageRead): string {
  const mark = read.state === "could_not_check" ? "✗ " : read.state === "checked" && read.findings.length === 0 ? "✓ " : "";
  const packages = byPackage(read.findings);
  const high = packages.filter((one) => one.some((finding) => finding.properties.canyon.severity === "high" || finding.properties.canyon.severity === "critical")).length;
  const part = high === 0 ? "" : high === packages.length ? (packages.length === 1 ? L.highOne : L.highAll) : fill(L.high, { h: String(high) });
  return packages.length === 0 ? `${mark}${read.why}` : fill(packages.length === 1 ? L.countedOne : L.counted, { n: String(packages.length), high: part });
}

// What fixes the packages Canyon adds, by the org's patching (#366): on, nothing for the team to do; off, an admin turns
// it on, linked for an admin; unread, nothing is said, so "nothing for you to do" is never said while patching is off.
function WhoFixes({ patching }: { patching: "off" | "ask" | null }) {
  const { admin } = useContext(RailContext);
  if (patching === null) return null;
  if (patching === "ask") return <p className="text-base text-text-dim">{L.patchingOn}</p>;
  if (!admin) return <p className="text-base text-text-dim">{L.patchingOff}</p>;
  const [before, after] = L.patchingOffAdmin.split("<settings>");
  return <p className="text-base text-text-dim">{before}<a className="text-link no-underline hover:underline" href="#/settings/patching">{L.patchingOffSettings}</a>{after}</p>;
}

function EnvRead({ name, read, patching }: { name: string; read: ImageRead; patching: "off" | "ask" | null }) {
  const mark = read.state === "could_not_check" ? "✗ " : read.state === "checked" && read.findings.length === 0 ? "✓ " : ""; // no mark, never a stray "· " (#326)
  const tone = mark === "✗ " ? "text-critical" : mark === "✓ " ? "text-ok" : "text-text-dim";
  const packages = byPackage(read.findings);
  const said = sentence(read);
  return (
    <section aria-label={`${name} system libraries`} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 className="text-md font-semibold">{name}</h3>
      <p className={`text-base ${tone}`}>{said}</p>
      {packages.length > 0 && <WhoFixes patching={patching} />}
      {read.state === "checked" && read.scanned_at !== null && read.db_built_at !== null && (
        <p className="text-md text-text-faint">{fill(L.checked, { listed: ago(read.scanned_at), data: ago(read.db_built_at) })}</p>
      )}
      {fixedLines(read.patched ?? []).map((line) => <p key={line} className="text-md text-ok">{line}</p>)}
      {/* folded, as the notes are (#326): the why above counts them */}
      {packages.length > 0 && (
        <Disclosure summaryClass="text-md text-text-dim" summary={L.list}>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            {packages.map((findings) => <PackageCard key={`${findings[0]!.dependency.name} ${findings[0]!.dependency.version}`} findings={findings} />)}
          </div>
        </Disclosure>
      )}
      {read.notes.length > 0 && (
        <Disclosure summaryClass="text-md text-text-dim" summary={read.notes.length === 1 ? L.notesOne : fill(L.notes, { n: String(read.notes.length) })}>
          <ul className="mt-1.5 grid gap-1 text-md text-text-dim">
            {read.notes.map((one) => (
              <li key={`${one.name} ${one.version} ${one.why}`}>
                {[`${one.name} ${one.version}`, L.note[one.why] ?? one.why, ...(one.class === "unknown" ? [] : [placeOf(one.class)])].join(" · ")}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </section>
  );
}

// The app page's System libraries card (#2079; design/PATCHING.md §8; design/specs/screens.md A2): what the image each
// environment runs holds of Canyon's, as platform.known-vuln reads it. A contributor's and up: the page draws it only on
// the team's read, and a 403 draws nothing. Nothing scanned anywhere draws no card, so an app whose rule is off reads as
// it did; a read that fails or does not read whole says so, never nothing found.
// What the images each environment runs hold of Canyon's, read once per deploy of each, and the org's patching: read once
// by the page, for the card in full on Review and its one line on Overview (big move B), never twice.
export type Images = { answers: { key: string; read: Partial<Record<EnvKey, Answer>> } | null; deployed: string; live: typeof ENVS[number][]; patching: "off" | "ask" | null };
export function useImages(id: string, envs: Status["envs"], on = true): Images {
  const live = ENVS.filter(([key]) => { const env = envs[key]; return env !== undefined && !waiting(env); });
  const deployed = live.map(([key]) => { const env = envs[key]!; return waiting(env) ? "" : `${key}:${env.package}@${env.deployed_at}`; }).join(" ");
  const [answers, setAnswers] = useState<Images["answers"]>(null);
  const [patching, setPatching] = useState<"off" | "ask" | null>(null); // the org's, unread until it answers
  useEffect(() => {
    if (!on) return;
    let live = true;
    getPreferences().then((prefs) => { if (live && (prefs.patching === "off" || prefs.patching === "ask")) setPatching(prefs.patching); }, () => {});
    return () => { live = false; };
  }, [on]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const answer = (key: EnvKey) => getImage(id, key).then(
      (read): [EnvKey, Answer] => [key, whole(read) ? read : { failed: L.notWhole }],
      (err: unknown): [EnvKey, Answer] => [key, err instanceof ApiError && (err.status === 404 || err.status === 403) ? "none" : { failed: said(err) }]);
    void Promise.all(ENVS.filter(([key]) => deployed.includes(`${key}:`)).map(([key]) => answer(key))).then((all) => { if (live) setAnswers({ key: deployed, read: Object.fromEntries(all) }); });
    return () => { live = false; };
  }, [id, deployed, on]); // a new deploy reads again, a re-render does not
  return { answers, deployed, live, patching };
}

// The card: in full, each environment's read; or, on Overview, each environment's one sentence and nothing to open.
export function SystemLibraries({ images, summary = false }: { images: Images; summary?: boolean }) {
  const { answers, deployed, live, patching } = images;
  if (answers === null || answers.key !== deployed) return null;
  // Each environment with something to show: its read, or why it could not be read.
  const shown = live.flatMap(([key, name]) => { const read = answers.read[key]; return read === undefined || read === "none" ? [] : [{ key, name, read }]; });
  if (!shown.some(({ read }) => "failed" in read || read.state !== "not_scanned")) return null;
  const unread = (key: EnvKey, failed: string) => fill(L.unread, { env: key === "preview" ? "preview" : "production", error: failed });
  if (summary) {
    return (
      <section aria-label={L.title} className="grid gap-1.5">
        <h2 className={`flex flex-wrap items-center gap-x-2 ${H2}`}>{L.title}<Chip tone="beta">{S.beta}</Chip></h2>
        {shown.map(({ key, name, read }) => (
          <p key={key} className={`text-base ${"failed" in read || read.state === "could_not_check" ? "text-critical" : "text-text-dim"}`}>
            <span className="font-medium text-text">{name}</span>{` · ${"failed" in read ? unread(key, read.failed) : sentence(read)}`}
          </p>
        ))}
      </section>
    );
  }
  return (
    <section aria-label={L.title} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h2 className={`flex flex-wrap items-center gap-x-2 ${H2}`}>{L.title}<Chip tone="beta">{S.beta}</Chip></h2>
      <p className="text-md text-text-dim">{L.about}</p>
      {shown.map(({ key, name, read }) => ("failed" in read
        ? <p key={key} className="text-base text-critical">{unread(key, read.failed)}</p>
        : <EnvRead key={key} name={name} read={read} patching={patching} />))}
    </section>
  );
}
