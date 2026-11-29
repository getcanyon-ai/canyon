import { expect, type Page } from "@playwright/test";
import { journey } from "../harness/factory";
import { api } from "../harness/seed";

const rule = "No hand-built SQL from user input";
// The rule's row before preview, and its one control there, a segmented choice: its words are labels over visually
// hidden radios. exact: its AI review twin is named "… (AI review)".
const row = (page: Page) => page.getByRole("region", { name: "Before preview" }).getByRole("region", { name: rule, exact: true });
const dial = (page: Page) => row(page).getByRole("radiogroup", { name: rule, exact: true });
const pick = (page: Page, word: string) => dial(page).getByText(word, { exact: true }).click();
const state = (page: Page, word: string) => dial(page).getByRole("radio", { name: word });
// The question a change asks under its rule (D16), in place of a save bar.
const question = (page: Page) => row(page).getByRole("group", { name: `Change ${rule}?` });

journey("change a rule, then change it back", {
  given: async () => {
    await api(null, "PUT", "/api/v1/policies/sql.string-concat?apply=true", { state: "blocking" }); // a run stopped midway may have left it advisory
    return {};
  },
  steps: [
    {
      name: "open the guardrails",
      do: async (page) => { await page.goto("/#/guardrails/rules"); },
      see: async (page) => {
        await expect(state(page, "Blocking")).toBeChecked();
        await expect(page.getByRole("region", { name: "Unsaved changes" })).toHaveCount(0);
      },
    },
    {
      name: "pick advisory: the question under the rule, nothing written",
      do: async (page) => { await pick(page, "Advisory"); },
      see: async (page) => {
        await expect(question(page).getByText(`${rule}, Blocking → Advisory`)).toBeVisible();
        await expect(question(page).getByText("Apps with these findings will be able to reach production.")).toBeVisible();
      },
    },
    {
      name: "cancel: still nothing written",
      do: async (page) => { await question(page).getByRole("button", { name: "Cancel" }).click(); },
      see: async (page) => {
        await expect(question(page)).toBeHidden();
        await expect(state(page, "Blocking")).toBeChecked();
      },
    },
    {
      name: "set it to advisory",
      do: async (page) => {
        await pick(page, "Advisory");
        await question(page).getByRole("button", { name: "Change now" }).click();
      },
      see: async (page) => {
        await expect(row(page).getByText("Saved.")).toBeVisible();
        await expect(state(page, "Advisory")).toBeChecked();
      },
      changes: { policy_edits: { added: 1 }, audit_events: { added: 1, actions: ["policy.set"] } },
    },
    {
      name: "set it back to blocking, now",
      do: async (page) => {
        await pick(page, "Blocking");
        await expect(question(page).getByRole("button", { name: "Change in 14 days" })).toBeVisible();
        await question(page).getByRole("button", { name: "Change now" }).click();
      },
      see: async (page) => {
        await expect(row(page).getByText("Saved.")).toBeVisible();
        await expect(state(page, "Blocking")).toBeChecked();
      },
      changes: { policy_edits: { added: 1 }, audit_events: { added: 1, actions: ["policy.set"] } },
    },
  ],
});
