import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Avatar, TINTS } from "./Avatar";

const tint = (who: string, name = "Casey Evans") => {
  const { container, unmount } = render(<Avatar who={who} name={name} />);
  const at = TINTS.findIndex((one) => one.split(" ").every((cls) => container.firstElementChild!.classList.contains(cls)));
  unmount();
  return at;
};

// A tint per person from six hues (#404), keyed on who they are, never on the name a screen shows: the same person has the
// same tint everywhere and whatever their name becomes, and two people with the same initials can differ.
describe("Avatar", () => {
  it("gives each person one of six tints, and the same one every time", () => {
    expect(TINTS).toHaveLength(6);
    expect(tint("sub-casey")).toBeGreaterThanOrEqual(0);
    expect(tint("sub-casey", "Casey E.")).toBe(tint("sub-casey"));
  });

  it("spreads people over all six tints", () => {
    const seen = new Set(Array.from({ length: 60 }, (_, i) => tint(`sub-${i}`)));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
