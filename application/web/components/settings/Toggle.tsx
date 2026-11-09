"use client";

export function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-switch-sm-track-height w-switch-sm-track shrink-0 rounded-full transition-colors disabled:opacity-40 ${
        checked ? "bg-foreground" : "bg-border"
      }`}
    >
      <span
        className={`absolute left-0.5 top-0.5 size-switch-sm-knob rounded-full bg-canvas shadow-card transition-transform ${
          checked ? "translate-x-switch-sm-on" : "translate-x-0"
        }`}
      />
    </button>
  );
}
