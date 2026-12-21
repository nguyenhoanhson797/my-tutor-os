"use client";

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import { cn } from "../styles";

export interface MenuItem {
  key?: string;
  type?: "divider" | "group" | "item" | "submenu";
  label?: ReactNode;
  icon?: ReactNode;
  children?: MenuItem[];
  disabled?: boolean;
  danger?: boolean;
  className?: string;
  onClick?: () => void;
}

export interface MenuClickInfo {
  key: string;
  keyPath: string[];
  domEvent?: unknown;
}

export interface MenuProps {
  items?: MenuItem[];
  onClick?: (info: MenuClickInfo) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  className?: string;
  triggerSubMenuAction?: "hover" | "click";
  selectable?: boolean;
  selectedKeys?: string[];
}

export interface DropdownProps {
  menu?: MenuProps;
  trigger?: ("click" | "hover" | "contextMenu")[];
  placement?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
  overlay?: ReactNode;
  dropdownRender?: (menu: ReactNode) => ReactNode;
  getPopupContainer?: (trigger: HTMLElement | null) => HTMLElement;
  className?: string;
}

const MENU_ITEM_SELECTOR = '[role="menuitem"]:not([aria-disabled="true"])';

/** Gap kept between the trigger and its menu, matching `mt-1`/`mb-1`. */
const MENU_GAP = 4;
/** A menu shorter than this is worth flipping above the trigger. */
const MENU_MIN_HEIGHT = 120;
/** Menus cap here and scroll; long block and course menus outgrow a phone. */
export const MENU_MAX_HEIGHT = 320;
/** Conservative menu width (`min-w-44` plus a label) for the edge test. */
const MENU_ESTIMATED_WIDTH = 200;

export interface MenuPlacement {
  /** Which trigger edge the menu lines up with. */
  align: "left" | "right";
  /** Whether the menu opens below or above the trigger. */
  direction: "down" | "up";
  /** Scroll height available on that side. */
  maxHeight: number;
}

/**
 * Keeps a dropdown inside the viewport (issue 584): a menu near the right edge
 * lines up with the trigger's right edge, one near the bottom opens upward
 * when there is more room above, and either way it is capped and scrolls.
 * Pure so the geometry is tested without a browser.
 */
export function menuPlacement(
  rect: { top: number; bottom: number; left: number; right: number },
  viewport: { width: number; height: number },
  preferRight = false,
): MenuPlacement {
  const below = viewport.height - rect.bottom - MENU_GAP;
  const above = rect.top - MENU_GAP;
  const direction = below < MENU_MIN_HEIGHT && above > below ? "up" : "down";
  const align = preferRight || rect.left + MENU_ESTIMATED_WIDTH > viewport.width ? "right" : "left";
  const room = Math.max(0, direction === "up" ? above : below);
  const maxHeight = Math.max(MENU_MIN_HEIGHT, Math.min(MENU_MAX_HEIGHT, room));
  return { align, direction, maxHeight };
}

/** A menu holding a submenu keeps its natural height: scrolling would clip it. */
function hasSubmenu(items: MenuItem[] | undefined): boolean {
  return (items ?? []).some(item => Array.isArray(item.children) && item.children.length > 0);
}

function enabledItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter((item) => {
    if (item.getAttribute("aria-disabled") === "true") return false;
    if (item.closest("[hidden]")) return false;
    // Items in a nested submenu belong to that submenu, not the current one.
    return item.closest('ul[role="menu"]') === root;
  });
}

function submenuItems(trigger: HTMLElement): HTMLElement[] {
  const host = trigger.parentElement;
  const nested = host?.querySelector<HTMLElement>(':scope > div > ul[role="menu"]');
  return enabledItems(nested ?? null);
}

function callMenuKeyDown(menu: MenuProps, event: KeyboardEvent<HTMLElement>) {
  if (typeof menu.onKeyDown === "function") menu.onKeyDown(event);
}

export function Dropdown({
  menu,
  trigger = ["click"],
  placement,
  open: openProp,
  onOpenChange,
  disabled = false,
  children,
  overlay,
  dropdownRender,
  getPopupContainer: _getPopupContainer,
  className,
  ..._rest
}: DropdownProps) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const menuId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [measured, setMeasured] = useState<MenuPlacement | null>(null);
  const pendingFocus = useRef<"first" | "last" | null>(null);
  const isOpen = openProp ?? uncontrolledOpen;
  const clickTrigger = trigger.includes("click");
  const hoverTrigger = trigger.includes("hover");
  const alignsRight =
    typeof placement === "string" && placement.toLowerCase().includes("right");

  const layout: MenuPlacement = measured ?? {
    align: alignsRight ? "right" : "left",
    direction: "down",
    maxHeight: MENU_MAX_HEIGHT,
  };

  // Measured from the opening gesture (never in an effect): the trigger's
  // position decides the edge, the side and the scroll height. jsdom reports a
  // zero rect, which keeps the defaults.
  function measure() {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMeasured(
      menuPlacement(rect, { width: window.innerWidth, height: window.innerHeight }, alignsRight),
    );
  }

  function setOpen(next: boolean) {
    if (disabled && next) return;
    if (next) measure();
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  function focusTrigger() {
    const root = rootRef.current;
    if (!root) return;
    const focusable = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).find(
      (element) =>
        !element.closest('.ant-dropdown-menu') && !element.closest('[role="menu"]'),
    );
    if (focusable) {
      focusable.focus();
      return;
    }
    const first = root.firstElementChild;
    if (first instanceof HTMLElement && typeof first.focus === "function") first.focus();
  }

  function closeAndFocusTrigger() {
    setOpen(false);
    focusTrigger();
  }

  function focusMenuItem(which: "first" | "last") {
    const root = rootRef.current;
    if (!root) return;
    const menuRoot = root.querySelector<HTMLElement>('ul[role="menu"]');
    const items = enabledItems(menuRoot);
    if (items.length === 0) return;
    (which === "last" ? items[items.length - 1] : items[0])?.focus();
  }

  useEffect(() => {
    if (!isOpen || !pendingFocus.current) return;
    const which = pendingFocus.current;
    pendingFocus.current = null;
    focusMenuItem(which);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointer = (event: globalThis.MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      closeAndFocusTrigger();
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  });

  const triggerChild = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        "aria-haspopup": "menu",
        "aria-expanded": isOpen,
        "aria-controls": isOpen ? menuId : undefined,
      })
    : children;

  const menuNode = menu ? (
    <MenuPanel
      menu={menu}
      menuId={menuId}
      align={layout.align}
      maxHeight={layout.maxHeight}
      scrollable={!hasSubmenu(menu.items)}
      onClose={() => setOpen(false)}
      onDismiss={closeAndFocusTrigger}
    />
  ) : overlay ? (
    overlay
  ) : null;

  const content = dropdownRender ? dropdownRender(menuNode) : menuNode;

  return (
    <span
      ref={rootRef}
      className={cn("ant-dropdown-trigger relative inline-flex", className)}
      onClick={(event: MouseEvent<HTMLSpanElement>) => {
        if (!clickTrigger || disabled) return;
        const target = event.target as HTMLElement;
        if (isOpen && target.closest(".ant-dropdown-menu")) return;
        if (target.closest(".ant-popconfirm")) return;
        setOpen(!isOpen);
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        const target = event.target as HTMLElement;
        if (target.closest(".ant-dropdown-menu")) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (!isOpen) {
            pendingFocus.current = event.key === "ArrowUp" ? "last" : "first";
            setOpen(true);
          } else {
            focusMenuItem(event.key === "ArrowUp" ? "last" : "first");
          }
        } else if (event.key === "Escape" && isOpen) {
          event.preventDefault();
          closeAndFocusTrigger();
        }
      }}
      onMouseEnter={() => {
        if (hoverTrigger) setOpen(true);
      }}
      onMouseLeave={() => {
        if (hoverTrigger && openProp === undefined) setOpen(false);
      }}
      onContextMenu={(event) => {
        if (trigger.includes("contextMenu")) {
          event.preventDefault();
          setOpen(true);
        }
      }}
    >
      {triggerChild}
      {isOpen && content ? (
        <div
          data-menu-align={layout.align}
          data-menu-direction={layout.direction}
          className={cn(
            "ant-dropdown-content absolute z-50 min-w-44",
            layout.direction === "up" ? "bottom-full mb-1" : "top-full mt-1",
            layout.align === "right" ? "right-0" : "left-0",
          )}
        >
          {content}
        </div>
      ) : null}
    </span>
  );
}

function MenuPanel({
  menu,
  menuId,
  align,
  maxHeight,
  scrollable,
  onClose,
  onDismiss,
}: {
  menu: MenuProps;
  menuId: string;
  align: "left" | "right";
  maxHeight: number;
  scrollable: boolean;
  onClose: () => void;
  onDismiss: () => void;
}) {
  const items = menu.items ?? [];
  const selected = new Set(menu.selectedKeys ?? []);
  const rootRef = useRef<HTMLUListElement>(null);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const pendingSubFocus = useRef<string | null>(null);

  function openSubmenu(path: string, focusFirst: boolean) {
    if (focusFirst) pendingSubFocus.current = path;
    setOpenPath(path);
  }

  function closeSubmenu() {
    setOpenPath(null);
  }

  useEffect(() => {
    const pending = pendingSubFocus.current;
    if (!pending) return;
    pendingSubFocus.current = null;
    const root = rootRef.current;
    if (!root) return;
    const trigger = Array.from(
      root.querySelectorAll<HTMLElement>("[data-submenu-path]"),
    ).find((element) => element.dataset.submenuPath === pending);
    if (trigger) submenuItems(trigger)[0]?.focus();
  }, [openPath]);

  function activateItem(itemEl: HTMLElement) {
    const anchor = itemEl.querySelector<HTMLElement>("a[href]");
    if (anchor) anchor.click();
    else itemEl.click();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    const itemEl = target?.closest<HTMLElement>('[role="menuitem"]') ?? null;
    if (!itemEl) {
      callMenuKeyDown(menu, event);
      return;
    }
    const disabled = itemEl.getAttribute("aria-disabled") === "true";
    const isSubmenu = itemEl.getAttribute("aria-haspopup") === "menu";
    const submenuPath = itemEl.dataset.submenuPath ?? null;
    const currentMenu = itemEl.closest<HTMLElement>('ul[role="menu"]');
    const list = enabledItems(currentMenu);
    const index = list.indexOf(itemEl);
    const key = event.key;
    const isSpace = key === " " || key === "Spacebar" || event.code === "Space";

    if (key === "Enter") {
      if (disabled) {
        event.preventDefault();
        callMenuKeyDown(menu, event);
        return;
      }
      event.preventDefault();
      if (isSubmenu && submenuPath) {
        if (openPath === submenuPath) closeSubmenu();
        else openSubmenu(submenuPath, true);
        callMenuKeyDown(menu, event);
        return;
      }
      // Dispatch the item first: LessonChrome's menu.onKeyDown expects Enter to
      // have already run the item action, and only prevents the browser default.
      activateItem(itemEl);
      callMenuKeyDown(menu, event);
      return;
    }

    if (isSpace) {
      // Space is handled by the consumer first (LessonChrome runs the action
      // itself); only activate here when the consumer did not claim the key.
      callMenuKeyDown(menu, event);
      if (event.defaultPrevented || disabled) return;
      event.preventDefault();
      if (isSubmenu && submenuPath) {
        if (openPath === submenuPath) closeSubmenu();
        else openSubmenu(submenuPath, true);
        return;
      }
      activateItem(itemEl);
      return;
    }

    if (key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      return;
    }

    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (list.length > 0) {
        const delta = key === "ArrowDown" ? 1 : -1;
        const base = index < 0 ? (delta > 0 ? -1 : 0) : index;
        const next = (base + delta + list.length) % list.length;
        list[next]?.focus();
      }
      callMenuKeyDown(menu, event);
      return;
    }

    if (key === "Home" || key === "End") {
      event.preventDefault();
      event.stopPropagation();
      if (list.length > 0) {
        (key === "Home" ? list[0] : list[list.length - 1])?.focus();
      }
      callMenuKeyDown(menu, event);
      return;
    }

    if (key === "ArrowRight") {
      if (isSubmenu && !disabled && submenuPath) {
        event.preventDefault();
        event.stopPropagation();
        if (openPath !== submenuPath) openSubmenu(submenuPath, true);
        else submenuItems(itemEl)[0]?.focus();
      }
      callMenuKeyDown(menu, event);
      return;
    }

    if (key === "ArrowLeft") {
      if (currentMenu && currentMenu !== rootRef.current) {
        event.preventDefault();
        event.stopPropagation();
        const host = currentMenu.closest<HTMLElement>('li[role="presentation"]');
        const trigger = Array.from(
          host?.children ?? [],
        ).find(
          (child): child is HTMLElement =>
            child instanceof HTMLElement &&
            child.getAttribute("role") === "menuitem" &&
            child.getAttribute("aria-haspopup") === "menu",
        );
        closeSubmenu();
        trigger?.focus();
      }
      callMenuKeyDown(menu, event);
      return;
    }

    if (key === "Tab") {
      onClose();
      callMenuKeyDown(menu, event);
      return;
    }

    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const char = key.toLowerCase();
      if (list.length > 0) {
        const start = index >= 0 ? index + 1 : 0;
        const ordered = [...list.slice(start), ...list.slice(0, start)];
        const match = ordered.find((item) =>
          (item.textContent ?? "").trim().toLowerCase().startsWith(char),
        );
        if (match) {
          event.preventDefault();
          match.focus();
        }
      }
    }

    callMenuKeyDown(menu, event);
  }

  function renderItems(
    entries: MenuItem[],
    parentKeys: string[],
    parentPath: string,
  ): ReactNode {
    return entries.map((item, index) => (
      <MenuEntry
        key={String(item.key ?? `${parentPath}-${index}`)}
        item={item}
        parentKeys={parentKeys}
        parentPath={parentPath}
        menu={menu}
        selected={selected}
        align={align}
        openPath={openPath}
        openSubmenu={openSubmenu}
        closeSubmenu={closeSubmenu}
        onClose={onClose}
        renderItems={renderItems}
      />
    ));
  }

  return (
    <div onKeyDown={handleKeyDown}>
      <ul
        ref={rootRef}
        id={menuId}
        role="menu"
        style={scrollable ? { maxHeight, overflowY: "auto" } : undefined}
        className={cn(
          "ant-dropdown-menu m-0 min-w-44 list-none rounded-card border border-border-strong bg-card p-1 text-sm text-foreground shadow-popover",
          scrollable && "overscroll-contain",
          menu.className,
        )}
      >
        {renderItems(items, [], "")}
      </ul>
    </div>
  );
}

interface MenuEntryProps {
  item: MenuItem;
  parentKeys: string[];
  parentPath: string;
  menu: MenuProps;
  selected: Set<string>;
  align: "left" | "right";
  openPath: string | null;
  openSubmenu: (path: string, focusFirst: boolean) => void;
  closeSubmenu: () => void;
  onClose: () => void;
  renderItems: (
    entries: MenuItem[],
    parentKeys: string[],
    parentPath: string,
  ) => ReactNode;
}

function MenuEntry({
  item,
  parentKeys,
  parentPath,
  menu,
  selected,
  align,
  openPath,
  openSubmenu,
  closeSubmenu,
  onClose,
  renderItems,
}: MenuEntryProps) {
  if (item.type === "divider") {
    return (
      <li
        role="separator"
        className="ant-dropdown-menu-item-divider my-1 h-px bg-border"
      />
    );
  }
  if (item.type === "group") {
    const groupPath = `${parentPath}/${item.key ?? ""}`;
    return (
      <li role="presentation" className="ant-dropdown-menu-item-group">
        {item.label !== undefined ? (
          <div className="ant-dropdown-menu-item-group-title px-2 pb-1 pt-1.5 text-xs text-muted-foreground">
            {item.label}
          </div>
        ) : null}
        <ul role="group" className="m-0 list-none p-0">
          {renderItems(
            item.children ?? [],
            [...parentKeys, String(item.key ?? "")].filter(Boolean),
            groupPath,
          )}
        </ul>
      </li>
    );
  }

  const key = String(item.key ?? "");
  const isSubmenu = Array.isArray(item.children);
  const isSelected = selected.has(key);

  if (isSubmenu) {
    const submenuPath = `${parentPath}/${key}`;
    const submenuOpen = openPath === submenuPath;
    return (
      <li role="presentation" className="ant-dropdown-menu-submenu relative">
        <div
          role="menuitem"
          tabIndex={-1}
          aria-disabled={item.disabled ? "true" : undefined}
          aria-haspopup="menu"
          aria-expanded={submenuOpen}
          data-submenu-path={submenuPath}
          className={cn(
            "ant-dropdown-menu-item ant-dropdown-menu-submenu-title relative flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-sm hover:bg-muted",
            item.disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
            item.danger && "text-destructive-soft-foreground",
            item.className,
          )}
          onClick={(event) => {
            event.stopPropagation();
            if (item.disabled) return;
            if (submenuOpen) closeSubmenu();
            else openSubmenu(submenuPath, false);
          }}
        >
          {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
          <span className="ant-dropdown-menu-title-content min-w-0 flex-1">
            {item.label}
          </span>
          <span aria-hidden="true" className="text-xs text-muted-foreground">
            ›
          </span>
        </div>
        {submenuOpen ? (
          <div
            className={cn(
              "absolute top-0 z-50",
              align === "right" ? "right-full mr-1" : "left-full ml-1",
            )}
          >
            <ul
              role="menu"
              className="ant-dropdown-menu m-0 min-w-44 list-none rounded-card border border-border-strong bg-card p-1 shadow-popover"
            >
              {renderItems(item.children!, [...parentKeys, key], submenuPath)}
            </ul>
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <li
      role="menuitem"
      tabIndex={-1}
      aria-disabled={item.disabled ? "true" : undefined}
      className={cn(
        "ant-dropdown-menu-item relative flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-sm hover:bg-muted",
        item.disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
        item.danger && "text-destructive-soft-foreground",
        isSelected && "ant-dropdown-menu-item-selected bg-muted font-strong",
        item.className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        if (item.disabled) {
          event.preventDefault();
          return;
        }
        item.onClick?.();
        menu.onClick?.({ key, keyPath: [...parentKeys, key], domEvent: event });
        onClose();
      }}
    >
      {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
      <span className="ant-dropdown-menu-title-content min-w-0 flex-1">
        {item.label}
      </span>
    </li>
  );
}
