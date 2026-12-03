import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Dial } from "./Dial";

describe("Dial", () => {
  // Two rules may share a name (a custom rule named as a shipped one); their radios never share a group.
  it("gives each control its own radio group", () => {
    render(<><Dial name="Same" value="off" change={() => {}} /><Dial name="Same" value="blocking" change={() => {}} /></>);
    const [one, two] = screen.getAllByRole("radiogroup", { name: "Same" }).map((group) => (within(group).getAllByRole("radio")[0] as HTMLInputElement).name);
    expect(one).not.toBe(two);
  });
  // A reader who can't change it reads the value alone, a pill in its words, with nothing that looks pressable (#418).
  it("draws a read-only rule's value as a pill, with no radio", () => {
    render(<Dial name="Every route needs sign-in" value="advisory" />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText("Warn").getAttribute("title")).toBe("Every route needs sign-in");
  });
});
