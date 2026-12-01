// An on/off control, named by its label and saying which it is. Turning it is a choice the screen handles as D16 says:
// one that saves on click, or one that asks first, where the screen shows its question and the switch keeps what is saved
// until the yes.
export function Switch({ label, on, onChange, disabled = false }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      className="inline-flex items-center gap-2.5 py-1 text-base disabled:opacity-60">
      <span aria-hidden="true" className={`relative h-5 w-9 rounded-full transition-colors ${on ? "bg-accent" : "bg-border-strong"}`}>
        <span className={`absolute top-0.5 size-4 rounded-full bg-surface transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
      </span>
      {label}
    </button>
  );
}
