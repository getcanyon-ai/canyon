import type { ReactNode } from "react";

// A note that wants attention beside what it is about: something to know or to act on, amber, never colour alone (the
// words carry it). It is a note to assistive tech, as each amber line was.
export function Callout({ children }: { children: ReactNode }) {
  return <p role="note" className="text-md text-amber">{children}</p>;
}
