import { ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronRight, CircleCheck, CircleDashed, CircleSmall, CircleX, Clock, Ellipsis, Funnel, Info, LayoutGrid, List, ListChecks, LoaderCircle, Lock, Menu, Plug, Search, Shield, Signal, SignalHigh, SignalLow, SignalMedium, SlidersVertical, Terminal, TriangleAlert, User, X, type LucideIcon } from "lucide-react";

// The dashboard's icons, from Lucide by name: a 24-unit grid, a 2-unit stroke in the current colour,
// so an icon takes the colour of the word beside it. Decorative — the word carries the meaning
// (screens.md: never colour or a glyph alone), so every icon is aria-hidden. An icon joins this list
// when a screen draws it, and only the icons listed reach the bundle.
const ICONS = {
  passed: CircleCheck,
  blocked: CircleX,
  waiting: Clock,
  never: CircleDashed,
  working: LoaderCircle,
  alert: TriangleAlert,
  live: CircleSmall,
  start: ListChecks,
  fleet: LayoutGrid,
  guardrails: Shield,
  audit: List,
  connect: Plug,
  settings: SlidersVertical,
  menu: Menu,
  search: Search,
  filter: Funnel,
  external: ArrowUpRight,
  chevron: ChevronRight,
  more: Ellipsis,
  person: User,
  close: X,
  locked: Lock,
  info: Info,
  done: Check,
  terminal: Terminal,
  arrow: ArrowRight,
  production: ArrowUp,
  critical: Signal, // a finding's severity, as bars: the word beside it says it
  high: SignalHigh,
  medium: SignalMedium,
  low: SignalLow,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: 14 | 16 | 20 }) {
  const Drawn = ICONS[name];
  // A live dot is solid; every other icon is a line.
  return <Drawn size={size} aria-hidden="true" className="flex-none" fill={name === "live" ? "currentColor" : "none"} />;
}

// Canyon's mark, the getcanyon.ai landing page's own (#2885): a disc cut by the canyon, in the colour
// of the word beside it. It is the brand wherever the word "Canyon" stands at the top of a page, and it
// is decorative there too: the word beside it is the name.
export function Mark({ size = 24 }: { size?: 16 | 24 | 32 }) {
  return (
    <svg viewBox="0 0 382 382" width={size} height={size} aria-hidden="true" className="flex-none">
      <path fillRule="evenodd" clipRule="evenodd" fill="currentColor" d="M191 382C296.486 382 382 296.486 382 191C382 85.5136 296.486 0 191 0C85.5136 0 0 85.5136 0 191C0 296.486 85.5136 382 191 382ZM319.989 217.861C319.78 217.302 319.455 216.776 319.005 216.329L242.051 139.375C241.373 138.697 240.518 138.297 239.631 138.163C239.285 138.073 238.921 138.019 238.546 138.019H217.238C214.858 138.019 212.91 139.967 212.91 142.347V163.655C212.91 164.03 212.964 164.39 213.054 164.74C213.184 165.627 213.584 166.482 214.266 167.16L291.223 244.117C291.67 244.564 292.197 244.889 292.756 245.102C293.409 245.495 294.166 245.726 294.981 245.726H316.289C318.669 245.726 320.617 243.778 320.617 241.398V220.09C320.617 219.279 320.386 218.518 319.993 217.865L319.989 217.861ZM243.199 216.33L166.242 139.377C165.564 138.699 164.709 138.298 163.822 138.165C163.476 138.075 163.111 138.021 162.736 138.021H141.429C141.053 138.021 140.693 138.075 140.343 138.165C139.456 138.295 138.601 138.695 137.923 139.377L60.9732 216.33C60.526 216.777 60.2014 217.304 59.9886 217.863C59.5955 218.516 59.3646 219.273 59.3646 220.088V241.396C59.3646 243.776 61.3122 245.724 63.6925 245.724H85.0002C85.8116 245.724 86.5726 245.493 87.2254 245.1C87.7844 244.891 88.311 244.566 88.7582 244.115L152.086 180.788L215.414 244.115C215.861 244.563 216.388 244.887 216.947 245.1C217.599 245.493 218.357 245.724 219.172 245.724H240.479C242.86 245.724 244.807 243.776 244.807 241.396V220.088C244.807 219.277 244.577 218.516 244.183 217.863C243.974 217.304 243.65 216.777 243.199 216.33Z" />
    </svg>
  );
}

// The name beside the mark, in the landing page's face.
export const Wordmark = () => <span className="font-display">Canyon</span>;

// The mark and the name, heading a page that has no rail: no access and setup; the sign-in and
// approval pages carry it above their card (AuthCard).
export function Brand() {
  return <div className="flex items-center gap-2.5 text-base font-semibold"><Mark size={32} /><Wordmark /></div>;
}
