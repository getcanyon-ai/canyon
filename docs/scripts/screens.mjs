// make docs-screens: the admin guides' dashboard screenshots, taken from the laptop demo
// (docker compose --profile demo-apps up, at http://localhost:7777) with the e2e/ui harness's
// Playwright, in light and dark, and written as WebP to docs/public/screens/. Re-run it when a screen
// the guides show changes.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const { chromium } = createRequire(here("../../e2e/ui/package.json"))("playwright");
const sharp = createRequire(here("../package.json"))("sharp");
const base = process.env.CANYON_DEMO_URL ?? "http://localhost:7777";

// Each shot: the page, what to do before it, and which band of the page to keep. Every shot drops
// the rail (x < 224), and the fleet drops the demo's no-sign-in banner above the org's name.
const shots = [
  { name: "fleet", path: "/#/fleet", top: 80, height: 1000, before: openPanel, fixed: true },
  { name: "app-blocked", path: "/#/apps/claims-portal", top: 0, height: 1000 },
  { name: "guardrails-policies", path: "/#/guardrails/rules", top: 0, height: 900 },
  { name: "audit", path: "/#/audit", top: 0, height: 800 },
];

// The fleet as an org that has set Canyon up reads it: its getting-started checklist hidden (once; the demo keeps it
// hidden), then the page read again, so no "Saved. Undo" stands in its place and the grouped list shows under the
// health bar. Then claims-portal's peek: the button scrolls the list sideways to show itself, so scroll it back so
// the app names show.
async function openPanel(page) {
  const hide = page.getByRole("button", { name: "Hide this checklist" });
  if ((await hide.count()) > 0) {
    await hide.click();
    await hide.waitFor({ state: "detached" });
    await page.reload({ waitUntil: "networkidle" });
  }
  await page.getByRole("button", { name: "Details for claims-portal" }).click();
  await page.evaluate(() => {
    document.activeElement.blur();
    for (const el of document.querySelectorAll("*")) el.scrollLeft = 0;
  });
}

const browser = await chromium.launch();
for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: scheme, timezoneId: "UTC" });
  for (const shot of shots) {
    // A shot with something fixed to the window, the fleet's peek, is the window itself: as tall as the band, scrolled
    // to its top, so what is fixed starts where the band does. The rest are bands of the whole page.
    await page.setViewportSize({ width: 1280, height: shot.fixed ? shot.height : 900 });
    await page.goto(base + shot.path, { waitUntil: "networkidle" });
    if (shot.before) await shot.before(page);
    await page.waitForTimeout(500);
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
await browser.close();
