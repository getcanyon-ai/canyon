import type { ReactNode } from "react";
import { Icon } from "./Icon";

// A note that wants attention beside what it is about: something to know or to act on, amber, never colour alone (the
// words carry it). One way everywhere (the visual review): its icon and words on amber-dim. It is a note to assistive tech,
// as each amber line was.
export function Callout({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <p role="note" className={`flex items-start gap-2 rounded-lg bg-amber-dim px-3 py-2 text-md text-amber ${className}`}>
      <span className="mt-0.5"><Icon name="alert" size={14} /></span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
