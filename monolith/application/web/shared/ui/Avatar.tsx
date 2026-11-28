"use client";

import { useState, type ReactNode } from "react";

import { cn } from "./styles";

export type AvatarSize = "sm" | "md" | "lg";

export interface AvatarProps {
  /** The person or creator the avatar stands for; its first letter is the fallback. */
  name?: string;
  /** Image URL. When absent, or when it fails to load, the initials render instead. */
  src?: string | null;
  /** Shown instead of initials when there is no name (e.g. an anonymous author). */
  icon?: ReactNode;
  size?: AvatarSize;
  /** Decorative avatars sit next to the name they repeat: pass `aria-hidden`. */
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}

const SIZES: Record<AvatarSize, string> = {
  sm: "size-avatar-xs text-size-micro",
  md: "size-avatar-md text-size-xs",
  lg: "size-avatar-3xl text-size-sm",
};

/**
 * A round avatar: the image when there is one, otherwise initials on the soft accent surface,
 * otherwise the caller's icon.
 *
 * This is the market and authoring avatar — a picture and a fallback. Journal avatars with stored
 * markers, an admin ring and a badge are `features/multi-user/components/UserAvatar`, which is a
 * different contract (deterministic per username, with profile-image resolution).
 */
export function Avatar({ name, src, icon, size = "md", className, ...rest }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  const initial = name?.trim().slice(0, 1).toUpperCase();

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent font-strong text-brand-soft-foreground",
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {src && !broken ? (
        /* Backend URLs are cookie-authenticated, so next/image cannot optimize them. */
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setBroken(true)}
        />
      ) : initial ? (
        initial
      ) : (
        (icon ?? null)
      )}
    </span>
  );
}
