import { expect } from "@playwright/test";
import { journey } from "../harness/factory";

// Reading the fleet writes nothing: every line of what needs a person, filter and panel is a request, never a change.
journey("narrow the fleet with the health bar, filters and the peek", {
  steps: [
    {
      name: "open the fleet",
      do: async (page) => { await page.goto("/#/fleet"); },
      // What needs a person heads the fleet, one line a need (D15), whoever reads it; a table, or cards on a phone.
      see: async (page) => { await expect(page.getByRole("region", { name: /^Needs (attention|you)$/ })).toBeVisible(); },
    },
    {
      name: "the health bar narrows to the apps that need a person",
      // A legend item is its address: group=needs_person selects exactly the apps in the bar's red section (the big-moves
      // design, D2), one flat list of them, each with a red state's chip.
      do: async (page) => { await page.getByRole("region", { name: "Apps by status" }).getByRole("link", { name: /^[\d,]+ apps? needs? a person$/ }).click(); },
      see: async (page) => {
        await expect(page).toHaveURL(/group=needs_person/);
        const latest = page.locator("tr[data-app], [aria-label='Apps'] > li");
        const red = /Production held|Down in|Keeps restarting in|Calls refused|Blocked|Waiting for approval|Didn't deploy|Couldn't check/;
        // until the filtered page replaces the one the click left: rows in no red state, none
        await expect.poll(async () => (await latest.allInnerTexts()).filter((row) => !red.test(row)).length).toBe(0);
        await expect(latest.first()).toContainText(red);
        await expect(page.getByRole("columnheader", { name: /^Needs a person · / })).toHaveCount(0); // one group: no sections
      },
    },
    {
      name: "Needs you, then clear the filters",
      do: async (page) => {
        await page.getByRole("button", { name: /^Filter/ }).click();
        await page.getByRole("checkbox", { name: "Only apps that need you" }).click(); // the address is the state: it ticks once the query lands
        await expect(page).toHaveURL(/needs_you=true/);
        await page.keyboard.press("Escape");
        await page.getByRole("link", { name: "Clear filters" }).click();
      },
      see: async (page) => { await expect(page).toHaveURL(/#\/fleet$|#\/fleet\?$/); },
    },
    {
      // A phone draws cards that open the app page; the peek is the wide screen's.
      name: "open a row's details",
      do: async (page) => { if ((page.viewportSize()?.width ?? 1440) > 700) await page.getByRole("button", { name: /^Details for / }).first().click(); },
      see: async (page) => { if ((page.viewportSize()?.width ?? 1440) > 700) await expect(page.getByRole("complementary").first()).toBeVisible(); },
    },
  ],
});
