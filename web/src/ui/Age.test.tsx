import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Age, age, ago as said, day, stamp, until } from "./Age";

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe("age", () => {
  it("reads seconds as a whole minute — nothing reads 0m", () => expect(age(ago(30_000))).toBe("1m"));
  it("reads minutes", () => expect(age(ago(14 * 60_000))).toBe("14m"));
  it("reads hours", () => expect(age(ago(6 * 3_600_000))).toBe("6h"));
  it("reads days", () => expect(age(ago(3 * 86_400_000))).toBe("3d"));
  it("reads months past sixty days", () => expect(age(ago(70 * 86_400_000))).toBe("2mo"));
  it("clamps a future timestamp instead of going negative", () => expect(age(ago(-86_400_000))).toBe("1m"));
  it("has no answer for no timestamp", () => expect(age(null)).toBe("—"));

  it("says the span out loud for a column with room: one, many, and nothing to say", () => {
    expect(said(ago(86_400_000 + 60_000))).toBe("1 day ago");
    expect(said(ago(29 * 86_400_000))).toBe("29 days ago");
    expect(said(ago(70 * 86_400_000))).toBe("2 months ago");
    expect(said(null)).toBe("—");
  });

  // An expiry says how long until it, in the same units (#415): Sign-ins' Expires column.
  it("says a span to come as how long until it, never a negative one", () => {
    expect(until(ago(-(11 * 3_600_000 + 60_000)))).toBe("in 11 hours");
    expect(until(ago(-(86_400_000 + 60_000)))).toBe("in 1 day");
    expect(until(ago(-(3 * 86_400_000 + 60_000)))).toBe("in 3 days");
    expect(until(ago(-90_000))).toBe("in 1 minute");
    expect(until(ago(60_000))).toBe("in 1 minute"); // already past: the least there is, as age clamps the future
    expect(until(null)).toBe("—");
  });
});

// One way to say a moment (#404): the reader's own time, 24-hour, the year only when it isn't this year; a day that isn't a
// moment says no time, in UTC, so a stored date never shifts a day.
describe("stamp and day", () => {
  afterEach(() => { vi.useRealTimers(); });
  const local = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).toISOString();

  it("says a moment this year as 1 Dec, 10:24, and another year's with its year", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 2, 9, 0) });
    expect(stamp(local(2026, 12, 1, 10, 24))).toBe("1 Dec, 10:24");
    expect(stamp(local(2026, 3, 9, 7, 5))).toBe("9 Mar, 07:05");
    expect(stamp(local(2025, 12, 1, 22, 24))).toBe("1 Dec 2025, 22:24");
    expect(stamp("not a time")).toBe("—");
  });

  it("says a day with no time, in UTC, and its year when it isn't this year", () => {
    vi.useFakeTimers({ now: new Date(Date.UTC(2026, 11, 2, 9, 0)) });
    expect(day("2026-10-02T23:30:00Z")).toBe("2 Oct");
    expect(day("2027-10-02")).toBe("2 Oct 2027");
    expect(day("nope")).toBe("—");
  });

  it("shows every relative age's moment on hover", () => {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    render(<Age at={at} long />);
    expect(screen.getByText("3 days ago").getAttribute("title")).toBe(stamp(at));
  });
});
