import type { ReactNode } from "react";

// The heading every screen opens with, and the line under it that says what the screen is for, when it needs one.
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="grid gap-1">
      <h1 className="text-title font-semibold tracking-tight">{title}</h1>
      {children !== undefined && <p className="max-w-[760px] text-md text-text-dim">{children}</p>}
    </header>
  );
}
