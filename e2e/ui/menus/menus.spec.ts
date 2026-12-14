import { expect, test, type Locator, type Page } from "@playwright/test";
import { opensInside } from "../harness/menu";
import { answered, unbroken } from "./host";

// Every menu and dialog opens inside the window, or scrolls to its end inside itself (#126): on a phone, on a phone held
// sideways and on a laptop. A box off the left edge widens no page, so each is measured, never the page's scrollWidth.
const WINDOWS = [[360, 740], [390, 844], [390, 560], [667, 375], [1280, 900]] as const;

// The box on screen, and each of the controls in it reachable: on screen once the box has scrolled to it.
async function opensOnScreen(page: Page, box: Locator) {
  await expect(box).toBeVisible();
  const { width, height } = page.viewportSize()!;
  const at = await box.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const own = getComputedStyle(el);
    const over = (el.scrollHeight > el.clientHeight && /auto|scroll/.test(own.overflowY));
    let fixed = false;
    for (let up: Element | null = el; up !== null; up = up.parentElement) fixed ||= getComputedStyle(up).position === "fixed";
    const room = document.documentElement.scrollHeight - document.documentElement.scrollTop; // what the page itself can scroll to
    return { left, right, top, bottom, over, fixed, room };
  });
  expect(at.left, `its left edge, in a ${width}x${height} window`).toBeGreaterThanOrEqual(0);
  expect(at.right, `its right edge, in a ${width}x${height} window`).toBeLessThanOrEqual(width);
  expect(at.top, `its top edge, in a ${width}x${height} window`).toBeGreaterThanOrEqual(0);
  expect(at.bottom, `its bottom edge, in a ${width}x${height} window`).toBeLessThanOrEqual(at.fixed ? height : Math.max(height, at.room));
  for (const control of await box.locator("button, select, input, textarea").all()) {
    if (!await control.isVisible()) continue;
    await control.scrollIntoViewIfNeeded();
    await expect(control, `a control of the box, in a ${width}x${height} window`).toBeInViewport({ ratio: 1 });
  }
}

const dialog = (page: Page) => page.getByRole("dialog");
// Rename and Delete are the Settings tab's (big move B): opened from their own buttons there, as an owner or an admin does.
const settings = async (page: Page, app: string, button: RegExp) => {
  await page.goto(`/#/apps/${app}/settings`);
  await page.getByRole("button", { name: button }).click();
};
const more = async (page: Page, app: string, item: RegExp) => {
  await page.goto(`/#/apps/${app}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

const OPEN: Record<string, (page: Page) => Promise<Locator>> = {
  "Stop production": async (page) => { await more(page, "premium-ledger", /^Stop production/); return dialog(page); },
  "Hold production": async (page) => { await more(page, "endorsement-hub", /^Hold production/); return dialog(page); },
  "Rename": async (page) => { await settings(page, "premium-ledger", /^Rename/); return page.getByRole("region", { name: "Rename this app" }); },
  "Take production offline": async (page) => { await more(page, "premium-ledger", /^Take production offline/); return dialog(page); },
  "Delete app": async (page) => { await settings(page, "premium-ledger", /^Delete app/); await expect(dialog(page).getByRole("textbox")).toBeVisible(); return dialog(page); },
  "Lift the hold": async (page) => { await page.goto("/#/apps/held"); await page.getByRole("button", { name: /^Lift the hold/ }).first().click(); return dialog(page); },
  "the fleet's Filter": async (page) => { await page.goto("/#/fleet"); await page.getByRole("button", { name: /^Filter/ }).click(); return page.locator("#fleet-filter"); },
  "the hand-off's one-time values": async (page) => {
    await page.goto("/#/settings/hosting");
    await page.getByRole("button", { name: "Replace the platform token" }).first().click();
    await page.getByRole("button", { name: "Replace the platform token" }).last().click();
    return dialog(page);
  },
};

for (const [width, height] of WINDOWS) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });
    test.beforeEach(async ({ page }) => { await answered(page); });
    for (const [name, open] of Object.entries(OPEN)) {
      test(`${name} opens on screen`, async ({ page }) => { await opensOnScreen(page, await open(page)); });
    }

    // On the Settings tab (big move B) Rename's panel opens where its button was, on a page scrolled too.
    test("Rename opens where its button was on a scrolled page", async ({ page }) => {
      await page.goto("/#/apps/blocked/settings");
      const opener = page.getByRole("button", { name: /^Rename/ });
      await expect(opener).toBeVisible();
      await page.evaluate(() => scrollTo(0, 60));
      // where each is on the page, never in the window: clicking scrolls a button that is off screen into it first
      const onPage = async (at: Locator) => (await at.boundingBox())!.y + await page.evaluate(() => scrollY);
      const button = await onPage(opener);
      await opener.click();
      const box = await onPage(page.getByRole("region", { name: "Rename this app" }));
      expect(Math.abs(box - button), "from where its button was to it").toBeLessThanOrEqual(30);
      await opensOnScreen(page, page.getByRole("region", { name: "Rename this app" }));
    });

    // From a button at the window's bottom edge, its panel comes up clear of the edge, every control whole on screen.
    test("Rename opens on screen from a button at the window's bottom edge", async ({ page }) => {
      await page.goto("/#/apps/premium-ledger/settings");
      const opener = page.getByRole("button", { name: /^Rename/ });
      await opener.evaluate((el) => el.scrollIntoView({ block: "end" }));
      await opener.click();
      const box = page.getByRole("region", { name: "Rename this app" });
      for (const control of await box.locator("button, input").all()) await expect(control, "a control of the box, as it opens").toBeInViewport({ ratio: 1 });
    });

    for (const length of [30, 48]) {
      test(`an app's name of ${length} unbroken letters leaves the page its width, and its ⋯ on screen`, async ({ page }) => {
        await page.goto(`/#/apps/${unbroken(length)}`);
        const opener = page.getByRole("button", { name: "More actions" });
        await expect(opener).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(width);
        const at = (await opener.boundingBox())!;
        expect(at.x, "the ⋯'s left edge").toBeGreaterThanOrEqual(0);
        expect(at.x + at.width, "the ⋯'s right edge").toBeLessThanOrEqual(width);
      });
    }
    // The fleet names every app in its list and in Needs you, and on a host with sign-in off the first
    // blocked one in its Start here; the audit in its rows and its App filter.
    for (const [at, role, banner] of [["fleet", "admin", "none"], ["fleet", "admin", "exposed"], ["fleet", "responder", "none"], ["fleet", "member", "none"], ["audit", "admin", "none"]] as const) {
      test(`an app's name of 48 unbroken letters leaves the ${at} its width, as ${role}${banner === "none" ? "" : ", told where to start"}`, async ({ page }) => {
        await answered(page, role, banner);
        await page.goto(`/#/${at}`);
        await expect(page.getByText(unbroken(48)).first()).toBeAttached();
        if (at === "fleet") {
          const needs = page.getByRole("region", { name: "Needs you" }); // everyone's title (the UX review, 2026-12-01)
          await needs.getByRole("button", { name: /^Show \d+ more/ }).click();
          await expect(needs.getByText(unbroken(48)).first()).toBeVisible();
          await expect(page.getByRole("link", { name: `Open ${unbroken(48)} →` })).toHaveCount(banner === "none" ? 0 : 1);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(width);
      });
    }

    test("a finding's long path leaves the page its width", async ({ page }) => {
      await page.goto("/#/apps/blocked/review"); // the findings are the Review tab's (big move B)
      await page.getByRole("button", { name: /^Warnings/ }).click(); // the warnings wait behind their fold beside what blocks
      await expect(page.getByText(/apps\/web\/src\/app\/api\/admin\/policies\/route\.ts/).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(width);
    });

    // The tab shown is whole in its strip once the fonts, wider than what stood in for them, are in.
    test("the tab shown is whole", async ({ page }) => {
      // the fonts late, as on a first load: the strip is drawn, and its tab brought in, before they come
      await page.route(/\.woff2?(\?|$)/, async (route) => { await new Promise((done) => setTimeout(done, 700)); await route.continue(); });
      await page.goto("/#/settings/licence");
      const strip = page.getByRole("navigation", { name: "Settings" });
      await expect(strip.getByRole("link", { name: "Licence" })).toBeVisible();
      await page.evaluate(async () => { await document.fonts.ready; await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
      const at = await strip.evaluate((nav) => {
        const words = document.createRange();
        words.selectNodeContents(nav.querySelector("[aria-current=page]")!);
        const [text, box] = [words.getBoundingClientRect(), nav.getBoundingClientRect()];
        return { left: text.left - box.left, right: box.right - text.right };
      });
      expect(at.left, "room left of the tab's text in its strip").toBeGreaterThanOrEqual(0);
      expect(at.right, "room right of the tab's text in its strip").toBeGreaterThanOrEqual(0);
    });

    // The app page's tabs are each whole on screen, inside their column, the longest labels among them (Review with its
    // count, Outbound with Beta and its refusals): the bar wraps rather than cut one off under the rail (#432).
    for (const app of ["claims-portal", "blocked"]) {
      test(`the app page's tabs are each on screen, inside their column (${app})`, async ({ page }) => {
        await page.goto(`/#/apps/${app}/review`);
        const bar = page.getByRole("tablist", { name: "This app's sections" });
        await expect(bar.getByRole("tab", { name: /^Settings/ })).toBeVisible();
        const strip = (await bar.boundingBox())!;
        for (const tab of await bar.getByRole("tab").all()) {
          const box = (await tab.boundingBox())!;
          const name = await tab.getAttribute("id");
          expect(box.x, `${name}'s left edge`).toBeGreaterThanOrEqual(Math.max(0, strip.x) - 0.5);
          expect(box.x + box.width, `${name}'s right edge, inside its column, in a ${width}px window`).toBeLessThanOrEqual(Math.min(width, strip.x + strip.width) + 0.5);
        }
      });
    }

    // What acts on a grant or an organization is on screen where its row is: never past the edge of a table that scrolls.
    test("who can open an app: its selects and Remove are on screen", async ({ page }) => {
      await page.goto("/#/apps/claims-portal/access"); // the Access tab (big move B), open on it (the second pass)
      const card = page.getByRole("region", { name: "Access" });
      await expect(card.getByRole("button", { name: /^Remove / }).first()).toBeVisible();
      for (const one of [...await card.getByRole("combobox", { name: /^Access for / }).all(), ...await card.getByRole("button", { name: /^Remove / }).all()]) {
        const box = (await one.boundingBox())!;
        expect(box.x, "its left edge").toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `its right edge, in a ${width}px window`).toBeLessThanOrEqual(width);
      }
    });
    test("a connected GitHub organization: what it does with new repositories is on screen", async ({ page }) => {
      await page.goto("/#/settings/github");
      const box = (await page.getByRole("combobox", { name: /^New repositories in / }).boundingBox())!;
      expect(box.x, "its left edge").toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `its right edge, in a ${width}px window`).toBeLessThanOrEqual(width);
      // each repository's buttons, and the form one opens
      await page.getByRole("button", { name: "Add another folder" }).click();
      for (const one of await page.getByRole("button", { name: /^(Make it an app|Link to an app|Unlink billing|Add another folder|Make the app|Cancel)$/ }).all()) {
        const at = (await one.boundingBox())!;
        expect(at.x, `${await one.textContent()}: its left edge`).toBeGreaterThanOrEqual(0);
        expect(at.x + at.width, `${await one.textContent()}: its right edge, in a ${width}px window`).toBeLessThanOrEqual(width);
      }
      const last = (await page.getByText("Receiving events").boundingBox())!;
      expect(last.x + last.width, `the row's end, in a ${width}px window`).toBeLessThanOrEqual(width);
    });
  });
}

// A table on a phone scrolls inside its own box, and nothing in it widens the page (#439): Settings › People's menu
// column held an sr-only label whose containing block was the body, so the whole page scrolled sideways.
test.describe("a table on a phone", () => {
  test.beforeEach(async ({ page }) => { await answered(page); });
  for (const width of [390, 320]) {
    test(`Settings › People at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/#/settings/people");
      const box = page.getByRole("table").first().locator("xpath=ancestor::div[contains(@class, 'overflow-x-auto')][1]");
      await expect(box).toBeVisible();
      const escaped = await box.evaluate((el) => [...el.querySelectorAll("*")].filter((one) => getComputedStyle(one).position === "absolute")
        .filter((one) => !(one as HTMLElement).offsetParent || !el.contains((one as HTMLElement).offsetParent) && (one as HTMLElement).offsetParent !== el).length);
      expect(escaped, "absolutely positioned things in the table placed outside its box").toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(width);
    });
  }
});

// Menus, at every width and on a scrolled page (harness/menu.ts): the dialogs above cover their buttons, so not they.
test.describe("a menu at every width", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.setTimeout(180_000);
  test.beforeEach(async ({ page }) => { await answered(page); });
  test("the app's ⋯", async ({ page }) => {
    await page.goto("/#/apps/premium-ledger");
    await opensInside(page, page.getByRole("button", { name: "More actions" }), page.getByRole("menu").getByRole("menuitem"));
  });
  test("the audit's Export", async ({ page }) => {
    await page.goto("/#/audit");
    await opensInside(page, page.locator("summary", { hasText: "Export" }), page.locator("details[open]").filter({ hasText: "Export" }).getByRole("button"));
  });
  test("the fleet's Filter", async ({ page }) => {
    await page.goto("/#/fleet");
    await opensInside(page, page.getByRole("button", { name: /^Filter/ }), page.locator("#fleet-filter"));
  });
});

// Settings › Hosting at 320px, an admin's narrowest window or a laptop at 400%: the page is no wider than the window (#129).
// The fleet holds its layout while it loads (#444, the owner's review: the page drew its feed first, then the fleet's
// sections pushed it far down): its header stays where it is first drawn, and the first section lands where its place was
// held, with the fleet's reads answering late, as a large fleet's do.
test.describe("the fleet while it loads", () => {
  for (const [width, height] of [[1280, 900], [390, 844]] as const) {
    test(`holds its header and first section in place at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await answered(page, "admin", "none", 1500);
      await page.goto("/#/fleet");
      const header = page.getByRole("heading", { level: 1 });
      const first = page.locator("main > :nth-child(2)"); // under the header: the bar's place, then the bar
      await expect(header).toBeVisible();
      await expect(page.locator("main[aria-busy='true']")).toBeAttached(); // still loading: the places are held
      const held = { header: (await header.boundingBox())!.y, first: (await first.boundingBox())!.y };
      await expect(page.getByRole("region", { name: "Apps by status" })).toBeVisible({ timeout: 10_000 });
      await expect(page.locator("main[aria-busy='true']")).toHaveCount(0);
      expect((await header.boundingBox())!.y, "the header's top once the data landed").toBe(held.header);
      expect((await page.getByRole("region", { name: "Apps by status" }).boundingBox())!.y, "the bar's top where its place was held").toBe(held.first);
    });
  }
});

// Every word in the fleet's table is whole in its cell, or says it was cut with an ellipsis: at a laptop's 1280 the demo cut
// "Dana Whitfield", "3 months ago" and "Not reviewed yet" mid-word with no mark (#453). Hidden columns and words a screen
// reader alone reads are not on screen to cut.
test.describe("the fleet's cells", () => {
  test("cut no word without an ellipsis at 1280x900", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await answered(page);
    await page.goto("/#/fleet");
    const table = page.getByRole("group", { name: "Apps" }).locator("table");
    await expect(table.locator("tr[data-app]").first()).toBeVisible();
    await page.evaluate(async () => { await document.fonts.ready; });
    const cut = await table.evaluate((el) => {
      const cut: string[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent?.trim() ?? "";
        const cell = node.parentElement!.closest("td, th");
        if (text === "" || cell === null || cell.getClientRects().length === 0) continue;
        // the nearest box that clips it, or its cell, past which it would run into the next
        let clip = node.parentElement!;
        while (clip !== cell && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement!;
        const box = clip.getBoundingClientRect();
        if (box.width <= 1) continue; // a screen reader's words
        const words = document.createRange();
        words.selectNodeContents(node);
        const at = words.getBoundingClientRect();
        if (at.left >= box.left - 0.5 && at.right <= box.right + 0.5) continue;
        // cut: shown so only where the box that clips it ends in an ellipsis, and the words are its own line's
        let marked = getComputedStyle(clip).textOverflow === "ellipsis";
        for (let up = node.parentElement!; marked && up !== clip; up = up.parentElement!) marked = getComputedStyle(up).display === "inline";
        if (!marked) cut.push(text);
      }
      return cut;
    });
    expect(cut, "words cut in the fleet's cells with no ellipsis").toEqual([]);
  });

  // At a phone's width the fleet is its cards; at 320 too they leave the page its width.
  test("leave the page its width at 320x640", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await answered(page);
    await page.goto("/#/fleet");
    await expect(page.getByRole("list", { name: "Apps" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(320);
  });
});

test.describe("Settings › Hosting at 320px", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.beforeEach(async ({ page }) => { await answered(page); });
  test("leaves the page its width", async ({ page }) => {
    await page.goto("/#/settings/hosting");
    await expect(page.getByText("Who signs people in", { exact: true })).toBeVisible(); // the legend, not the line above it that says the same words
    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(320);
  });
});

// Share on the app page's head opens the Access card at Share with (EXPERIENCE.md D5): the card is drawn on its tab before
// Share shows the tab, and a browser focuses nothing hidden, so the keyboard lands once the tab is shown (#462).
test("Share puts the keyboard in Share with", async ({ page }) => {
  await answered(page);
  await page.goto("/#/apps/claims-portal");
  await expect(page.getByRole("combobox", { name: "Share with", includeHidden: true })).toBeAttached(); // drawn, its tab hidden
  await page.getByRole("button", { name: "Share claims-portal" }).click();
  await expect(page.getByRole("combobox", { name: "Share with" })).toBeFocused();
});

// What Canyon checked at 320px, light and dark: each tool's name is clear of the word beside it (#508). Opengrep's
// "nothing found · 2 not checked" took the row, and the name ran on under it. The review's timeline is answered here:
// no golden run has a scanner with something not checked.
test.describe("What Canyon checked at 320px", () => {
  const sarif = (tool: string, notes: string[], results = 0) => ({ version: "2.1.0", runs: [{
    tool: { driver: { name: tool } }, results: Array.from({ length: results }, (_, at) => ({ ruleId: "deps.known-vuln", message: { text: `finding ${at}` } })),
    invocations: [{ executionSuccessful: true, toolExecutionNotifications: notes.map((text) => ({ level: "warning", message: { text } })) }],
  }] });
  const rows = [
    { id: 1, kind: "producer.sarif", data: { producer: "sarif/opengrep", sarif: sarif("sarif/opengrep", ["not checked: sql.string-concat: no scanner rule reads Ruby", "not checked: code.injection: no scanner rule reads Ruby"]) } },
    { id: 2, kind: "producer.sarif", data: { producer: "sarif/gitleaks", sarif: sarif("sarif/gitleaks", ["gitleaks · report attached by Canyon"]) } },
    { id: 3, kind: "producer.sarif", data: { producer: "sarif/trivy", sarif: sarif("sarif/trivy", [], 2) } },
  ];
  for (const scheme of ["light", "dark"] as const) {
    test(`no tool's name runs under its word (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 320, height: 900 });
      await answered(page);
      await page.route(/\/api\/v1\/gate-runs\/[^/]+\/timeline/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ rows, next: null }) }));
      await page.goto("/#/apps/blocked");
      const list = page.getByRole("region", { name: "What Canyon checked" }).getByRole("list", { name: "Review gate" });
      await expect(list.getByText("Opengrep", { exact: true })).toBeVisible();
      await page.evaluate(async () => { await document.fonts.ready; });
      const lines = await list.evaluate((ul) => [...ul.querySelectorAll(":scope > li > p:first-child")].map((line) => {
        const [, name, word] = [...line.children];
        const words = document.createRange();
        words.selectNodeContents(name!);
        return { name: name!.textContent, ends: words.getBoundingClientRect().right, word: word!.getBoundingClientRect().left };
      }));
      expect(lines.map((one) => one.name)).toEqual(["Opengrep", "Gitleaks", "Trivy"]);
      for (const one of lines) expect(one.ends, `${one.name}'s name ends before its word starts`).toBeLessThanOrEqual(one.word);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page's width").toBeLessThanOrEqual(320);
    });
  }
});
