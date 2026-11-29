"use client";

import { useState } from "react";

import { assetContentUrl } from "@/shared/blocks/assetUrl";
import { cn } from "@/shared/ui";

import type { ImageProps as A2UIImageProps } from "./types";

const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VARIANT_CLASS = {
  icon: "h-6 w-6",
  avatar: "h-10 w-10 rounded-full",
  smallFeature: "w-40",
  mediumFeature: "max-w-full",
  largeFeature: "w-full",
  header: "w-full",
} as const;

const FIT_CLASS = {
  cover: "object-cover",
  contain: "object-contain",
  fill: "object-fill",
  none: "object-none",
  scaleDown: "object-scale-down",
} as const;

/**
 * `Image` under the asset rule (`docs/design/81-a2ui-threat-review.md`, V8):
 * `url` is an asset id the server minted, never a remote URL — the one path the
 * authorized proxy serves is built by `assetContentUrl`, and anything that is
 * not an id draws nothing. That is what stops a remote image from telling a
 * third party that a named learner opened a lesson (R2).
 *
 * `lightbox`, `actionOverlay` and `onOverlayClick` are accepted but not drawn:
 * V11 refuses overlay actions, so v1 renders the image and nothing that can be
 * clicked. `fallback` replaces the image when the proxy has no bytes for it.
 */
export function A2UIImage(props: A2UIImageProps) {
  const {
    url,
    description,
    variant = "mediumFeature",
    fit = "cover",
    frame,
    position,
    fallback,
    hoverZoom,
    hideOnFailure,
  } = props;
  const [broken, setBroken] = useState<string | null>(null);
  // A model-authored value is an asset id or nothing: a URL, a path or a
  // binding is not something the proxy can serve, so it draws no image.
  const src =
    typeof url === "string" && ASSET_ID.test(url) ? assetContentUrl(url) : undefined;
  const unavailable = src === undefined || broken === src;

  if (unavailable) {
    if (hideOnFailure || !fallback) return null;
    return <span className="text-xs leading-5 text-muted-foreground">{fallback}</span>;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- an asset from the authorized proxy, not a content image Next can optimize.
    <img
      src={src}
      alt={description ?? ""}
      loading="lazy"
      onError={() => setBroken(src)}
      className={cn(
        VARIANT_CLASS[variant],
        FIT_CLASS[fit],
        frame && "rounded-card border border-border",
        hoverZoom && "transition-transform hover:scale-105",
      )}
      style={{ objectPosition: position }}
    />
  );
}
