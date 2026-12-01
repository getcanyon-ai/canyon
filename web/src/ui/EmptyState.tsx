import type { ReactNode } from "react";

// What a list says when it has nothing in it, in the list's place: one line, and what to do about it when there is
// something to do.
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-2 rounded-xl border border-dashed border-border px-3.5 py-3">
      <p className="text-base text-text-dim">{children}</p>
      {action}
    </div>
  );
}
