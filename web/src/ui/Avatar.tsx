// A person's initials in a circle: the rail's foot, the fleet's owners, the activity and the audit. Decorative — the
// name always sits beside it. Two letters at most, each a whole character (Array.from), not half of one.
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => Array.from(part)[0]!.toUpperCase()).join("");

// Six tints (#404), each a fill and its initials, written whole so Tailwind builds every one.
export const TINTS = [
  "bg-avatar-1 text-avatar-1-ink", "bg-avatar-2 text-avatar-2-ink", "bg-avatar-3 text-avatar-3-ink",
  "bg-avatar-4 text-avatar-4-ink", "bg-avatar-5 text-avatar-5-ink", "bg-avatar-6 text-avatar-6-ink",
] as const;

// A person's tint keys on their name, the one thing every read that draws an avatar carries (an actor has a subject, a
// row of People an address, the rail's viewer neither), so the same person has the same tint on every screen. FNV-1a:
// six tints, so two people share one in six; a person renamed takes the new name's tint.
const tintOf = (who: string) => {
  let hash = 0x811c9dc5;
  for (const char of who) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  return TINTS[(hash >>> 0) % TINTS.length]!;
};

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span aria-hidden="true" className={`grid flex-none place-items-center rounded-full font-semibold text-sm ${tintOf(name)} ${size === "sm" ? "size-6" : "size-7"}`}>
      {initials(name)}
    </span>
  );
}
