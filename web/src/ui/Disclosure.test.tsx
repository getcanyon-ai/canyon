import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Disclosure } from "./Disclosure";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// A browser's storage, as far as a Disclosure reads it.
const storage = () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
  return kept;
};

describe("Disclosure", () => {
  // One way to fold anything (big move B): a button that says whether it's open, what it folds hidden until it is.
  it("folds what it holds behind a button that says whether it's open", () => {
    render(<Disclosure summary="List them"><p>libssl3</p></Disclosure>);
    const button = screen.getByRole("button", { name: "List them" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(button.getAttribute("aria-controls")!)!.hidden).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("libssl3")).toBeDefined();
    expect(document.getElementById(button.getAttribute("aria-controls")!)!.hidden).toBe(false);
  });

  // D16: collapse is navigation, kept for this viewer in this browser, never saved anywhere else nor said "Saved.".
  it("keeps a named one as this viewer left it, and opens as asked where storage keeps nothing", () => {
    const kept = storage();
    const { unmount } = render(<Disclosure summary="Doesn't block" persist="doesnt-block"><p>three warnings</p></Disclosure>);
    fireEvent.click(screen.getByRole("button", { name: "Doesn't block" }));
    expect(kept.get("canyon.disclosure.doesnt-block")).toBe("open");
    expect(screen.queryByText("Saved.")).toBeNull();
    unmount();
    render(<Disclosure summary="Doesn't block" persist="doesnt-block"><p>three warnings</p></Disclosure>);
    expect(screen.getByRole("button", { name: "Doesn't block" }).getAttribute("aria-expanded")).toBe("true");
    cleanup();
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    render(<Disclosure summary="Doesn't block" persist="doesnt-block" open><p>three warnings</p></Disclosure>);
    const button = screen.getByRole("button", { name: "Doesn't block" });
    expect(button.getAttribute("aria-expanded")).toBe("true"); // its default, the storage unread
    fireEvent.click(button); // and a write that throws changes nothing but the fold
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
