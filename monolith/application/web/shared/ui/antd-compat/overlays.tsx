"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useTranslation } from "react-i18next";

import { cn } from "../styles";
import { Button as KitButton } from "../Button";

type NoticeKind = "success" | "error" | "info" | "warning" | "loading";

interface ConfirmConfig {
  title?: ReactNode;
  content?: ReactNode;
  icon?: ReactNode;
  okText?: ReactNode;
  cancelText?: ReactNode;
  okType?: string;
  okButtonProps?: { disabled?: boolean; loading?: boolean; danger?: boolean };
  cancelButtonProps?: { disabled?: boolean; loading?: boolean };
  onOk?: (() => unknown) | undefined;
  onCancel?: (() => void) | undefined;
  centered?: boolean;
  width?: number | string;
  className?: string;
  [key: string]: unknown;
}

interface NoticeApi {
  success: (content: ReactNode) => void;
  error: (content: ReactNode) => void;
  info: (content: ReactNode) => void;
  warning: (content: ReactNode) => void;
  loading: (content: ReactNode) => void;
  open: (config: { type?: NoticeKind; content?: ReactNode; duration?: number; [key: string]: unknown }) => void;
  destroy: () => void;
}

interface ModalApi {
  confirm: (config: ConfirmConfig) => { destroy: () => void };
  info: (config: ConfirmConfig) => { destroy: () => void };
  success: (config: ConfirmConfig) => { destroy: () => void };
  error: (config: ConfirmConfig) => { destroy: () => void };
  warning: (config: ConfirmConfig) => { destroy: () => void };
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (node === null || node === undefined || typeof node === "boolean") return "";
  return String(node);
}

function makeElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function createAppApi(registerNode: (node: HTMLElement) => void, t: (key: string) => string) {
  const show = (kind: NoticeKind, content: ReactNode) => {
    if (typeof document === "undefined") return;
    const host = makeElement("div", `ant-message ant-message-${kind} fixed left-1/2 top-4 z-dialog -translate-x-1/2`);
    host.setAttribute("role", "status");
    const notice = makeElement("div", "ant-message-notice rounded-card border border-border bg-card px-3 py-2 text-sm text-foreground shadow-popover", textOf(content));
    host.appendChild(notice);
    document.body.appendChild(host);
    registerNode(host);
    const remove = () => host.remove();
    window.setTimeout(remove, 3000);
  };

  const message: NoticeApi = {
    success: content => show("success", content),
    error: content => show("error", content),
    info: content => show("info", content),
    warning: content => show("warning", content),
    loading: content => show("loading", content),
    open: config => show(config.type ?? "info", config.content),
    destroy: () => {
      document.querySelectorAll(".ant-message").forEach(node => node.remove());
    },
  };

  const confirm = (config: ConfirmConfig, kind: "confirm" | "info" = "confirm") => {
    if (typeof document === "undefined") return { destroy: () => undefined };
    const overlay = makeElement(
      "div",
      "ant-modal-root fixed inset-0 z-dialog flex items-center justify-center bg-overlay p-4",
    );
    const dialog = makeElement(
      "div",
      cn(
        "ant-modal-container surface-raised w-full max-w-md rounded-card border border-border bg-card p-4 text-foreground shadow-popover",
        config.className,
      ),
    );
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    if (config.title !== undefined) {
      const title = makeElement("h2", "ant-modal-title text-base font-strong text-foreground", textOf(config.title));
      dialog.appendChild(title);
    }
    if (config.content !== undefined) {
      const content = makeElement("p", "ant-modal-content mt-2 text-sm text-muted-foreground", textOf(config.content));
      dialog.appendChild(content);
    }
    const footer = makeElement("div", "ant-modal-footer mt-4 flex justify-end gap-2");
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      overlay.remove();
    };
    if (kind === "confirm") {
      const cancel = makeElement(
        "button",
        "ant-btn rounded-control border border-border bg-card px-3 py-1.5 text-sm text-foreground",
        textOf(config.cancelText ?? t("Cancel")),
      );
      cancel.type = "button";
      if (config.cancelButtonProps?.disabled) cancel.disabled = true;
      cancel.addEventListener("click", () => {
        remove();
        config.onCancel?.();
      });
      footer.appendChild(cancel);
    }
    const ok = makeElement(
      "button",
      cn(
        "ant-btn ant-btn-primary rounded-control px-3 py-1.5 text-sm",
        config.okType === "danger" || config.okButtonProps?.danger
          ? "bg-destructive text-destructive-foreground"
          : "bg-primary text-primary-foreground",
      ),
      textOf(config.okText ?? t("OK")),
    );
    ok.type = "button";
    if (config.okButtonProps?.disabled) ok.disabled = true;
    ok.addEventListener("click", () => {
      if (ok.disabled) return;
      const result = config.onOk?.();
      if (result && typeof (result as Promise<unknown>).then === "function") {
        ok.disabled = true;
        void (result as Promise<unknown>).then(
          () => remove(),
          () => {
            ok.disabled = false;
          },
        );
      } else {
        remove();
      }
    });
    footer.appendChild(ok);
    dialog.appendChild(footer);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    registerNode(overlay);
    return { destroy: remove };
  };

  const modal: ModalApi = {
    confirm: config => confirm(config, "confirm"),
    info: config => confirm({ ...config, onCancel: () => undefined }, "info"),
    success: config => confirm({ ...config, onCancel: () => undefined }, "info"),
    error: config => confirm({ ...config, onCancel: () => undefined }, "info"),
    warning: config => confirm({ ...config, onCancel: () => undefined }, "info"),
  };

  const notification = {
    success: () => undefined,
    error: () => undefined,
    info: () => undefined,
    warning: () => undefined,
    open: () => undefined,
    destroy: () => undefined,
  };

  return { message, modal, notification };
}

function useAppApi() {
  const { t } = useTranslation();
  const nodes = useRef<HTMLElement[]>([]);
  const registerNode = (node: HTMLElement) => {
    nodes.current.push(node);
  };
  useEffect(() => {
    const owned = nodes.current;
    return () => {
      for (const node of owned) node.remove();
      owned.length = 0;
    };
  }, []);
  return useMemo(() => createAppApi(registerNode, t), [t]);
}

function AppRoot({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

export const App = Object.assign(AppRoot, { useApp: useAppApi });

export interface ConfigProviderProps {
  theme?: unknown;
  locale?: unknown;
  componentSize?: string;
  direction?: string;
  children?: ReactNode;
  [key: string]: unknown;
}

export function ConfigProvider({ children }: ConfigProviderProps) {
  return <>{children}</>;
}

export interface PopconfirmProps {
  title?: ReactNode;
  description?: ReactNode;
  okText?: ReactNode;
  cancelText?: ReactNode;
  onConfirm?: () => unknown;
  onCancel?: () => void;
  disabled?: boolean;
  okButtonProps?: { disabled?: boolean; loading?: boolean; danger?: boolean };
  cancelButtonProps?: { disabled?: boolean };
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  placement?: string;
  [key: string]: unknown;
}

export function Popconfirm({
  title,
  description,
  okText,
  cancelText,
  onConfirm,
  onCancel,
  disabled = false,
  okButtonProps,
  cancelButtonProps,
  icon: _icon,
  children,
  className,
  style,
}: PopconfirmProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <span
      className={cn("ant-popover-trigger relative inline-flex", className)}
      style={style}
      onClick={(event) => {
        if (disabled) return;
        const target = event.target as HTMLElement;
        if (target.closest(".ant-popconfirm")) return;
        if (target.closest("button:disabled, [aria-disabled='true']")) return;
        setOpen(value => !value);
      }}
    >
      {children}
      {open ? (
        <span className="ant-popconfirm absolute right-0 top-full z-50 mt-1 block w-64 rounded-card border border-border bg-card p-3 text-sm shadow-popover">
          {title !== undefined ? (
            <span className="block font-strong text-foreground">{title}</span>
          ) : null}
          {description !== undefined ? (
            <span className="mt-1 block text-xs text-muted-foreground">{description}</span>
          ) : null}
          <span className="mt-3 flex justify-end gap-2">
            <KitButton
              size="sm"
              variant="secondary"
              disabled={cancelButtonProps?.disabled}
              onClick={() => {
                setOpen(false);
                onCancel?.();
              }}
            >
              {cancelText ?? t("Cancel")}
            </KitButton>
            <KitButton
              size="sm"
              variant={okButtonProps?.danger ? "danger" : "primary"}
              disabled={okButtonProps?.disabled}
              loading={Boolean(okButtonProps?.loading)}
              onClick={() => {
                setOpen(false);
                void onConfirm?.();
              }}
            >
              {okText ?? t("OK")}
            </KitButton>
          </span>
        </span>
      ) : null}
    </span>
  );
}
