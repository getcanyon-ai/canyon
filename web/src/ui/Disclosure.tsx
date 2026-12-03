import { useId, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

// Whether a disclosure the viewer opened or closed stays so (D16: collapse is navigation, kept per viewer, never "Saved."):
// in this browser's storage, under the key the caller names; none read, the caller's default. Storage that can't be read
// or written (a private window, blocked site data) leaves it to the default, every time.
const KEY = "canyon.disclosure.";
function kept(key: string | undefined): boolean | null {
  if (key === undefined) return null;
  try {
    const at = window.localStorage.getItem(KEY + key);
    return at === "open" ? true : at === "closed" ? false : null;
  } catch {
    return null;
  }
}
function keep(key: string | undefined, open: boolean) {
  if (key === undefined) return;
  try {
    window.localStorage.setItem(KEY + key, open ? "open" : "closed");
  } catch {
    // a browser that keeps nothing: it opens as its default next time
  }
}

// One way to fold anything on the page (big move B): a button that says whether it's open, a chevron that turns, and what it
// folds, hidden while closed. It stands in for the browser's own details, whose triangle and spacing differ by browser.
// persist names it for this viewer's storage; omitted, it opens as `open` says on every visit.
export function Disclosure({ summary, lead, children, open: initially = false, persist, className = "", summaryClass = "", label, onToggle }: {
  summary: ReactNode; children: ReactNode; open?: boolean; persist?: string; className?: string; summaryClass?: string;
  label?: string; // the folded region's name, where its summary isn't one
  lead?: ReactNode; // shown under the summary, open or folded: what a link in it does can't sit in the button
  onToggle?: (open: boolean) => void; // given, the caller holds whether it's open (`open`), as Outbound's Advanced does (#426)
}) {
  const [own, setOwn] = useState(() => kept(persist) ?? initially);
  const open = onToggle === undefined ? own : initially;
  const id = useId();
  const toggle = () => { if (onToggle !== undefined) onToggle(!open); else { setOwn(!open); keep(persist, !open); } };
  return (
    <div className={className} data-disclosure data-open={open ? "" : undefined}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={toggle}
        className={`flex w-full min-w-0 items-baseline gap-1.5 text-left ${summaryClass}`}>
        <span aria-hidden="true" className={`shrink-0 self-center text-text-faint transition-transform duration-(--ds-motion-duration-short) ${open ? "rotate-90" : ""}`}><Icon name="chevron" size={14} /></span>
        <span className="min-w-0 flex-1">{summary}</span>
      </button>
      {lead}
      <div id={id} role={label === undefined ? undefined : "region"} aria-label={label} hidden={!open}>{children}</div>
    </div>
  );
}
