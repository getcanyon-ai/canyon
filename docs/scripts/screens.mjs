// make docs-screens: the admin guides' dashboard screenshots and the README's, taken from the laptop demo
// (docker compose --profile demo-apps up, at http://localhost:7777) with the e2e/ui harness's Playwright, in light
// and dark: the guides' as WebP in docs/public/screens/, the README's as PNG in .github/assets/, with the README's
// terminal GIF of the fix loop. Between the two rounds of shots it fixes claims-portal's blocked version with the CLI
// (bin/canyon), as an agent would, so it needs a demo as up starts it: on one it has run on already, claims-portal
// has no blocked version left and it stops. Re-run it when a screen the guides or the README show changes.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const { chromium } = createRequire(here("../../e2e/ui/package.json"))("playwright");
const sharp = createRequire(here("../package.json"))("sharp");
const base = process.env.CANYON_DEMO_URL ?? "http://localhost:7777";
const assets = here("../../.github/assets/");

// Each shot: the page, what to do before it, and which band of the page to keep. Every shot drops
// the rail (x < 224), and the fleet drops the demo's no-sign-in banner above the org's name. A shot
// with a shows waits for that text first, so a demo in another state fails the run rather than its picture.
const shots = [
  { name: "fleet", path: "/#/fleet", top: 80, height: 1000, before: openPanel, fixed: true },
  { name: "app-blocked", path: "/#/apps/claims-portal", top: 0, height: 1000, shows: /is blocked: 1 blocking finding/ },
  { name: "guardrails-policies", path: "/#/guardrails/rules", top: 0, height: 900 },
  { name: "audit", path: "/#/audit", top: 0, height: 800 },
];

// The README's, each the whole window, rail and all, as README.md's alt text says it: the blocked version and the
// fleet before the fix, the fixed version and its promotion after it.
const before = [
  { name: "01-blocked", path: "/#/apps/claims-portal", shows: /is blocked: 1 blocking finding/ },
  { name: "04-fleet", path: "/#/fleet", before: hideChecklist },
];
const after = [
  { name: "02-passed", path: "/#/apps/claims-portal", shows: /is ready for production/ },
  { name: "03-promote", path: "/#/apps/claims-portal", shows: /is ready for production/, before: askPromote },
];

// The getting-started checklist hidden, as an org that has set Canyon up reads the fleet (once; the demo keeps it
// hidden), then the page read again, so no "Saved. Undo" stands in its place and the grouped list shows under the
// health bar.
async function hideChecklist(page) {
  const hide = page.getByRole("button", { name: "Hide this checklist" });
  if ((await hide.count()) > 0) {
    await hide.click();
    await hide.waitFor({ state: "detached" });
    await page.reload({ waitUntil: "networkidle" });
  }
}

// Then claims-portal's peek: the button scrolls the list sideways to show itself, so scroll it back so the app names
// show.
async function openPanel(page) {
  await hideChecklist(page);
  await page.getByRole("button", { name: "Details for claims-portal" }).click();
  await page.evaluate(() => {
    document.activeElement.blur();
    for (const el of document.querySelectorAll("*")) el.scrollLeft = 0;
  });
}

// Promote's question, as a person who pressed it reads it: the button that promotes, once production's secrets are
// read, and Cancel. Nothing is pressed after it.
async function askPromote(page) {
  await page.getByRole("button", { name: /^Promote \S+ to production$/ }).first().click();
  await page.getByRole("button", { name: /^Promote \S+$/ }).waitFor();
  await page.evaluate(() => document.activeElement.blur());
}

async function settle(page, shot) {
  await page.goto(base + shot.path, { waitUntil: "networkidle" });
  if (shot.shows) await page.getByText(shot.shows).first().waitFor({ timeout: 60_000 });
  if (shot.before) await shot.before(page);
  await page.waitForTimeout(500);
}

async function docsShots(browser, scheme) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: scheme, timezoneId: "UTC" });
  for (const shot of shots) {
    // A shot with something fixed to the window, the fleet's peek, is the window itself: as tall as the band, scrolled
    // to its top, so what is fixed starts where the band does. The rest are bands of the whole page.
    await page.setViewportSize({ width: 1280, height: shot.fixed ? shot.height : 900 });
    await settle(page, shot);
    let png;
    if (shot.fixed) {
      const at = await page.evaluate((top) => { window.scrollTo(0, top); return window.scrollY; }, shot.top);
      if (at !== shot.top) throw new Error(`${shot.name}: the page scrolls to ${at}, not ${shot.top}: too short for its band`);
      await page.waitForTimeout(200);
      png = await sharp(await page.screenshot()).extract({ left: 224, top: 0, width: 1280 - 224, height: shot.height }).png().toBuffer();
    } else {
      png = await page.screenshot({ clip: { x: 224, y: shot.top, width: 1280 - 224, height: shot.height }, fullPage: true });
    }
    const out = here(`../public/screens/${shot.name}-${scheme}.webp`);
    await sharp(png).webp({ quality: 72 }).toFile(out);
    console.log(out);
  }
  await page.close();
}

// The README's: 1600 × 1240, the size its two-up rows were made at, from a 1280-wide window.
async function readmeShots(browser, scheme, list) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 992 }, deviceScaleFactor: 1.25, colorScheme: scheme, timezoneId: "UTC" });
  for (const shot of list) {
    await settle(page, shot);
    const out = `${assets}${shot.name}-${scheme}.png`;
    await sharp(await page.screenshot()).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile(out);
    console.log(out);
  }
  await page.close();
}

// canyon <dir> <exit code> <args>: the CLI as a person runs it in a terminal, colour and all (FORCE_COLOR, cli.md §5.1),
// its output and errors in the order it printed them. Its HOME is the run's own, and nothing in its environment says an
// agent or CI is reading, so it prints what a person reads.
const work = mkdtempSync(join(tmpdir(), "canyon-screens-"));
const app = join(work, "claims-portal");
mkdirSync(join(work, "home"));
function canyon(dir, want, ...args) {
  const env = { PATH: process.env.PATH, HOME: join(work, "home"), LANG: "C.UTF-8", FORCE_COLOR: "1" };
  const run = spawnSync("sh", ["-c", '"$0" "$@" 2>&1', here("../../bin/canyon"), ...args], { cwd: dir, env, encoding: "utf8" });
  if (run.error) throw run.error;
  if (run.status !== want) throw new Error(`canyon ${args.join(" ")} exited ${run.status}, not ${want}:\n${run.stdout}`);
  console.log(`\n$ canyon ${args.join(" ")}\n${plain(run.stdout)}`);
  return run.stdout;
}

// The ANSI the CLI writes (cli/out.go): reset, bold, dim, underline and the eight colours. Any other escape is one this
// drawing doesn't know, and stops the run rather than drawing wrong.
const colours = { 30: "#16181d", 31: "#ff6b6b", 32: "#4ade80", 33: "#fbbf24", 34: "#8b9cf7", 35: "#d8a4f5", 36: "#5ccfe6", 37: "#e6e6e6" };
const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");
const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function ansi(text) {
  return text.replace(/\n$/, "").split("\n").map((line) => {
    let html = "";
    let on = {};
    line.split(/\x1b\[([0-9;]*)m/).forEach((part, i) => {
      if (i % 2 === 1) {
        for (const code of (part || "0").split(";").map(Number)) {
          if (code === 0) on = {};
          else if (code === 1) on.bold = true;
          else if (code === 2) on.dim = true;
          else if (code === 4) on.underline = true;
          else if (code === 22) on.bold = on.dim = false;
          else if (code === 24) on.underline = false;
          else if (code === 39) delete on.colour;
          else if (colours[code]) on.colour = colours[code];
          else throw new Error(`the CLI printed SGR ${code}, which the README's terminal doesn't draw`);
        }
        return;
      }
      if (/[\x00-\x08\x0b-\x1f\x7f]/.test(part)) throw new Error(`the CLI printed a control character the README's terminal doesn't draw: ${JSON.stringify(part)}`);
      if (part === "") return;
      const style = [on.colour && `color:${on.colour}`, on.bold && "font-weight:600", on.dim && "opacity:.62", on.underline && "text-decoration:underline"].filter(Boolean);
      html += style.length > 0 ? `<span style="${style.join(";")}">${escape(part)}</span>` : escape(part);
    });
    return html;
  });
}

// The fix the docs' tour gives the agent, its first js block (scripts/tour-check.sh checks the demo's playbook names it).
const tour = readFileSync(here("../src/content/docs/start/take-the-tour.md"), "utf8");
const fix = tour.match(/^```js\n(.*)\n```$/m)?.[1];
if (!fix) throw new Error("take-the-tour.md has no js block with the fix");

// claims-portal's newest version, as the agent works on it, before any shot: the demo's blocked one, its SQL built
// from the request.
canyon(work, 0, "login", base);
canyon(work, 0, "pull", "--app", "claims-portal", "claims-portal");
const source = readFileSync(join(app, "server.js"), "utf8").split("\n");
const line = source.findIndex((l) => l.includes(`policy_number = '" + req.query.policy + "'`));
if (line < 0) throw new Error("claims-portal's newest version doesn't build its SQL from the request: run this on a demo as canyon demo up starts it");

const browser = await chromium.launch();
for (const scheme of ["light", "dark"]) {
  await docsShots(browser, scheme);
  await readmeShots(browser, scheme, before);
}

// The fix loop: canyon check as the README pastes it, canyon deploy blocked, the one line changed, canyon check
// passing, and canyon deploy sending the fixed version to preview for the shots after it.
canyon(app, 2, "check");
const blocked = canyon(app, 2, "deploy");
const was = source[line];
const now = was.match(/^\s*/)[0] + fix;
writeFileSync(join(app, "server.js"), source.with(line, now).join("\n"));
const passed = canyon(app, 0, "check");
canyon(app, 0, "deploy");

for (const scheme of ["light", "dark"]) await readmeShots(browser, scheme, after);

// The GIF: a terminal drawn in the dashboard's mono face, each frame a screen of what the commands printed.
const font = (weight, file) => `@font-face{font-family:mono;font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(here(`../../web/src/fonts/${file}`)).toString("base64")})}`;
const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, colorScheme: "dark" });
await page.setContent(`<!doctype html><style>${font(400, "JetBrainsMono-Regular.woff2")}${font(600, "JetBrainsMono-SemiBold.woff2")}
  body{margin:0;background:#0d0e12}
  #term{display:inline-block;background:#16181d;color:#e6e6e6;font:15px/21px mono;overflow:hidden}
  #bar{height:36px;background:#21242c;position:relative;color:#8b8f98;font-size:14px;line-height:36px;text-align:center}
  #bar i{position:absolute;top:12px;width:12px;height:12px;border-radius:50%}
  pre{margin:0;padding:30px 28px;font:inherit;white-space:pre}
  .p{color:#c792ea}</style>
  <div id="term"><div id="bar"><i style="left:16px;background:#ff5f57"></i><i style="left:36px;background:#febc2e"></i><i style="left:56px;background:#28c840"></i>claims-portal</div><pre></pre></div>`);
await page.evaluate(() => document.fonts.ready);

const prompt = (text) => `<span class="p">$</span> ${escape(text)}`;
const typing = (above, command) => [2, 6, 9, command.length].map((n) => ({ lines: [...above, prompt(command.slice(0, n))], delay: n === command.length ? 700 : 90 }));
const diff = [
  `  <span style="opacity:.62">server.js, line ${line + 1}</span>`,
  `  <span style="color:#ff6b6b">-  ${escape(was.trim())}</span>`,
  `  <span style="color:#4ade80">+  ${escape(now.trim())}</span>`,
];
const changed = [prompt("# the agent changes one line"), "", ...diff, ""];
const frames = [
  ...typing([], "canyon deploy"),
  { lines: [prompt("canyon deploy"), ...ansi(blocked)], delay: 5200 },
  { lines: changed, delay: 2600 },
  ...typing(changed, "canyon check"),
  { lines: [...changed, prompt("canyon check"), ...ansi(passed)], delay: 5200 },
];
const draw = (lines) => page.evaluate((html) => { document.querySelector("pre").innerHTML = html; }, lines.join("\n"));
let width = 0;
let height = 0;
for (const frame of frames) {
  await draw(frame.lines);
  const box = await page.locator("#term").boundingBox();
  width = Math.max(width, Math.ceil(box.width));
  height = Math.max(height, Math.ceil(box.height));
}
await page.setViewportSize({ width: width + 40, height: height + 40 });
await page.evaluate(([w, h]) => Object.assign(document.querySelector("#term").style, { width: `${w}px`, height: `${h}px` }), [width, height]);
const pictures = [];
for (const frame of frames) {
  await draw(frame.lines);
  pictures.push(await page.locator("#term").screenshot());
}
const gif = `${assets}05-fix-loop.gif`;
await sharp(pictures, { join: { animated: true } }).gif({ delay: frames.map((f) => f.delay), loop: 0, effort: 10, dither: 0 }).toFile(gif);
console.log(gif);
await browser.close();
