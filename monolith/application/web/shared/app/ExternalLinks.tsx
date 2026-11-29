"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Dialog } from "@/shared/ui";
import { isDesktopApp, openExternal } from "./external-links";

/**
 * One click path for every `target="_blank"` link.
 *
 * In a browser the default new tab is correct, so nothing is intercepted. In
 * the Electron window `window.open` is denied: the click goes through the
 * desktop bridge when it is present, and otherwise opens a small dialog with
 * the address and a copy button instead of failing silently.
 */
export function ExternalLinks() {
  const { t } = useTranslation();
  const [pending, setPending] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const address = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!isDesktopApp()) return;

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      const anchor =
        target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor.getAttribute("target") !== "_blank") return;

      const raw = anchor.getAttribute("href")?.trim() ?? "";
      if (!raw || raw.startsWith("#")) return;
      let url: URL;
      try {
        url = new URL(raw, window.location.href);
      } catch {
        return;
      }
      if (!["http:", "https:", "mailto:"].includes(url.protocol)) return;

      event.preventDefault();
      if (!openExternal(url.href)) {
        setCopied(false);
        setCopyFailed(false);
        setPending(url.href);
      }
    };

    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  const copy = async () => {
    if (!pending) return;
    try {
      await navigator.clipboard.writeText(pending);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      setCopied(false);
      setCopyFailed(true);
      const element = address.current;
      if (element) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
  };

  const close = () => {
    setPending(null);
    setCopied(false);
    setCopyFailed(false);
  };

  return (
    <Dialog
      open={pending !== null}
      title={t("Open this link in your browser")}
      description={t(
        "This window cannot open external pages. Copy the address and open it in your browser.",
      )}
      onClose={close}
      size="md"
      footer={
        <>
          {copied ? (
            <span role="status" className="mr-auto text-size-xs text-success">
              {t("Link copied")}
            </span>
          ) : copyFailed ? (
            <span role="status" className="mr-auto text-size-xs text-destructive">
              {t("Copy failed. Select the address and copy it.")}
            </span>
          ) : null}
          <Button variant="secondary" onClick={close}>
            {t("Close")}
          </Button>
          <Button onClick={() => void copy()}>{t("Copy link")}</Button>
        </>
      }
    >
      <code
        ref={address}
        tabIndex={0}
        className="block select-all break-all rounded-control bg-accent/60 px-3 py-2 text-size-micro text-foreground"
      >
        {pending}
      </code>
    </Dialog>
  );
}
