import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AppStatus, Need } from "../api";
import { StatusPill, statusLabel } from "./StatusPill";

// The app's one status in D5's words (contracts/routes.md, *The app's status*; the big-moves design, A): a label for each
// of the sixteen states, refined by the first need and the stage where the state says so; an icon and a colour, never
// filled; a state this dashboard doesn't know, Couldn't check, never green.
describe("the app's status chip", () => {
  const of = (state: string, env: AppStatus["env"] = null): AppStatus => ({ state, env });
  const down = (env: "preview" | "prod", state: "stopped" | "restarting"): Need => ({ kind: "down", env, rank: env === "prod" ? 2 : 7, since: null, you: true, ask: [], state });
  it.each([
    [of("held", "prod"), [], undefined, "Production held"],
    [of("down", "prod"), [down("prod", "stopped")], undefined, "Down in production"],
    [of("down", "prod"), [down("prod", "restarting")], undefined, "Keeps restarting in production"],
    [of("refused", "prod"), [], undefined, "Calls refused in production"],
    [of("blocked"), [], undefined, "Blocked"],
    [of("waiting"), [], undefined, "Waiting for approval"],
    [of("didnt_deploy"), [], undefined, "Didn't deploy"],
    [of("preview_trouble", "preview"), [down("preview", "stopped")], undefined, "Down in preview"],
    [of("preview_trouble", "preview"), [down("preview", "restarting")], undefined, "Keeps restarting in preview"],
    [of("preview_trouble", "preview"), [], undefined, "Calls refused in preview"],
    [of("unchecked_env"), [], undefined, "Couldn't check"],
    [of("live"), [], undefined, "Live"],
    [of("working"), [], "awaiting_review", "Waiting for review"],
    [of("working"), [], "reviewing", "Reviewing"],
    [of("working"), [], "building", "Building"],
    [of("approved"), [], undefined, "Approved to deploy"],
    [of("in_preview"), [], undefined, "In preview"],
    [of("platform_pending"), [], undefined, "Waiting for your platform"],
    [of("checked"), [], undefined, "Reviewed, not deployed"],
    [of("never_reviewed"), [], undefined, "Not reviewed yet"],
    [of("empty"), [], undefined, "No version yet"],
    [of("brand_new"), [], undefined, "Couldn't check"],
  ] as const)("%o reads its words", (status, needs, stage, said) => {
    expect(statusLabel({ status, needs: [...needs], stage })).toBe(said);
  });

  it("draws an icon, a colour and the label, never filled, and never green for a state it doesn't know", () => {
    const { container, rerender } = render(<StatusPill status={of("live")} />);
    const pill = container.firstElementChild!;
    expect(pill.textContent).toBe("Live");
    expect(pill.querySelector("svg")).not.toBeNull();
    expect(pill.className).toContain("text-ok");
    expect(pill.className).not.toMatch(/\bbg-/);
    rerender(<StatusPill status={of("brand_new")} />);
    expect(container.firstElementChild!.className).not.toContain("text-ok");
    rerender(<StatusPill status={of("in_preview")} label="Ready to promote" />);
    expect(container.firstElementChild!.textContent).toBe("Ready to promote");
  });

  // A status is never the accent, which is what you can act on (the visual review): on its way is the info tone.
  it.each(["working", "approved", "in_preview", "platform_pending"])("draws %s in the info tone, never the accent", (state) => {
    const { container } = render(<StatusPill status={of(state)} />);
    expect(container.firstElementChild!.className).toContain("text-info");
    expect(container.firstElementChild!.className).not.toContain("accent");
  });
});
