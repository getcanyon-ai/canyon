import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Avatar, TINTS } from "./Avatar";

const tint = (name: string) => {
  const { container, unmount } = render(<Avatar name={name} />);
  const at = TINTS.findIndex((one) => one.split(" ").every((cls) => container.firstElementChild!.classList.contains(cls)));
  unmount();
  return at;
};

// A tint per person from six hues (#404), keyed on their name, which every read that draws an avatar carries: the same
// person has the same tint on every screen, and two people with the same initials can differ.
describe("Avatar", () => {
  it("gives each person one of six tints, and the same one every time", () => {
    expect(TINTS).toHaveLength(6);
    expect(tint("Casey Evans")).toBeGreaterThanOrEqual(0);
    expect(tint("Casey Evans")).toBe(tint("Casey Evans"));
    expect(new Set(["Casey Evans", "Carla Engel", "Cole Ellis", "Cara Eaton", "Chen Er"].map(tint)).size).toBeGreaterThan(1); // "CE" five times
  });

  it("spreads people over all six tints", () => {
    const seen = new Set(Array.from({ length: 60 }, (_, i) => tint(`Person ${i}`)));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
