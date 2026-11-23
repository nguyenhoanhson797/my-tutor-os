import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./styles";

/**
 * Soft callout box (mockup 2026-11-04): "Key Takeaway" (info), the agent's
 * "Personalized recommendation" (warning), AI tips (violet), success notes.
 * Tinted surface, tone-coloured icon and title, no border.
 */
export type CalloutTone = "info" | "success" | "warning" | "violet" | "danger";

export interface CalloutProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  tone?: CalloutTone;
  icon?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
}

const toneClasses: Record<CalloutTone, { box: string; text: string }> = {
  info: { box: "bg-info-surface", text: "text-info-foreground" },
  success: { box: "bg-success-surface", text: "text-success-foreground" },
  warning: { box: "bg-warning-surface", text: "text-warning-foreground" },
  violet: { box: "bg-violet-surface", text: "text-violet-foreground" },
  danger: { box: "bg-[color:var(--color-danger-soft)]", text: "text-[color:var(--color-danger)]" },
};

export function Callout({ tone = "info", icon, title, children, className, ...props }: CalloutProps) {
  const toneCls = toneClasses[tone];
  return (
    <div className={cn("rounded-card p-card", toneCls.box, className)} {...props}>
      {(title || icon) && (
        <div className={cn("flex items-center gap-2 text-sm font-strong", toneCls.text)}>
          {icon}
          {title ? <span>{title}</span> : null}
        </div>
      )}
      {children ? (
        <div className={cn("text-sm leading-relaxed", title || icon ? "mt-2" : undefined, toneCls.text)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
