"use client";

import {
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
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
  onClick?: () => void;
  [key: string]: unknown;
}

export interface MenuClickInfo {
  key: string;
  keyPath: string[];
  domEvent?: unknown;
}

export interface MenuProps {
  items?: MenuItem[];
  onClick?: (info: MenuClickInfo) => void;
  className?: string;
  triggerSubMenuAction?: "hover" | "click";
  selectable?: boolean;
  selectedKeys?: string[];
  [key: string]: unknown;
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
  [key: string]: unknown;
}

export function Dropdown({
  menu,
  trigger = ["click"],
  placement: _placement,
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
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = openProp ?? uncontrolledOpen;
  const clickTrigger = trigger.includes("click");
  const hoverTrigger = trigger.includes("hover");

  function setOpen(next: boolean) {
    if (disabled) return;
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  useEffect(() => {
    if (!isOpen) return;
    const handlePointer = (event: globalThis.MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  });

  const menuNode = menu ? (
    <MenuPanel
      menu={menu}
      onClose={() => setOpen(false)}
    />
  ) : overlay ? (
    overlay
  ) : null;

  const content = dropdownRender ? dropdownRender(menuNode) : menuNode;

  const triggerChild = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        "aria-haspopup": "menu",
        "aria-expanded": isOpen,
      })
    : children;

  return (
    <span
      ref={rootRef}
      className={cn("ant-dropdown-trigger relative inline-flex", className)}
      onClick={(event: MouseEvent<HTMLSpanElement>) => {
        if (!clickTrigger || disabled) return;
        const target = event.target as HTMLElement;
        if (isOpen && target.closest(".ant-dropdown-menu")) return;
        setOpen(!isOpen);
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
        <div className="absolute left-0 top-full z-50 mt-1 min-w-44">{content}</div>
      ) : null}
    </span>
  );
}

function MenuPanel({ menu, onClose }: { menu: MenuProps; onClose: () => void }) {
  const items = menu.items ?? [];
  const selected = new Set(menu.selectedKeys ?? []);
  return (
    <ul
      role="menu"
      className={cn(
        "ant-dropdown-menu m-0 min-w-44 list-none rounded-card border border-border-strong bg-card p-1 text-sm text-foreground shadow-popover",
        menu.className,
      )}
    >
      {items.map((item, index) => (
        <MenuEntry
          key={String(item.key ?? index)}
          item={item}
          parentKeys={[]}
          menu={menu}
          selected={selected}
          onClose={onClose}
        />
      ))}
    </ul>
  );
}

function MenuEntry({
  item,
  parentKeys,
  menu,
  selected,
  onClose,
}: {
  item: MenuItem;
  parentKeys: string[];
  menu: MenuProps;
  selected: Set<string>;
  onClose: () => void;
}) {
  const [submenuOpen, setSubmenuOpen] = useState(false);
  if (item.type === "divider") {
    return <li role="separator" className="ant-dropdown-menu-item-divider my-1 h-px bg-border" />;
  }
  if (item.type === "group") {
    return (
      <li role="presentation" className="ant-dropdown-menu-item-group">
        {item.label !== undefined ? (
          <div className="ant-dropdown-menu-item-group-title px-2 pb-1 pt-1.5 text-xs text-muted-foreground">
            {item.label}
          </div>
        ) : null}
        <ul role="group" className="m-0 list-none p-0">
          {(item.children ?? []).map((child, index) => (
            <MenuEntry
              key={String(child.key ?? `${item.key ?? "group"}-${index}`)}
              item={child}
              parentKeys={[...parentKeys, item.key ?? ""].filter(Boolean)}
              menu={menu}
              selected={selected}
              onClose={onClose}
            />
          ))}
        </ul>
      </li>
    );
  }
  const key = String(item.key ?? "");
  const isSubmenu = Array.isArray(item.children);
  const isSelected = selected.has(key);
  return (
    <li
      role="menuitem"
      aria-disabled={item.disabled ? "true" : undefined}
      aria-haspopup={isSubmenu ? "menu" : undefined}
      aria-expanded={isSubmenu ? submenuOpen : undefined}
      className={cn(
        "ant-dropdown-menu-item relative flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-sm hover:bg-muted",
        item.disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
        item.danger && "text-destructive-soft-foreground",
        isSelected && "ant-dropdown-menu-item-selected bg-muted font-strong",
      )}
      onClick={(event) => {
        if (item.disabled) return;
        if (isSubmenu) {
          event.stopPropagation();
          setSubmenuOpen(open => !open);
          return;
        }
        item.onClick?.();
        menu.onClick?.({ key, keyPath: [...parentKeys, key], domEvent: event });
        onClose();
      }}
    >
      {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
      <span className="ant-dropdown-menu-title-content min-w-0 flex-1">{item.label}</span>
      {isSubmenu ? (
        <span aria-hidden="true" className="text-xs text-muted-foreground">
          ›
        </span>
      ) : null}
      {isSubmenu && submenuOpen ? (
        <div className="absolute left-full top-0 z-50 ml-1">
          <ul role="menu" className="ant-dropdown-menu m-0 min-w-44 list-none rounded-card border border-border-strong bg-card p-1 shadow-popover">
            {item.children!.map((child, index) => (
              <MenuEntry
                key={String(child.key ?? `${key}-${index}`)}
                item={child}
                parentKeys={[...parentKeys, key]}
                menu={menu}
                selected={selected}
                onClose={onClose}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}
