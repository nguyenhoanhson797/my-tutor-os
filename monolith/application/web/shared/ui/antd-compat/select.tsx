"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import { useTranslation } from "react-i18next";

import { cn } from "../styles";

export interface SelectOptionItem<ValueType = unknown> {
  value: ValueType;
  label: ReactNode;
  disabled?: boolean;
  title?: string;
}

export interface SelectOptionGroup<ValueType = unknown> {
  label: ReactNode;
  options: SelectOptionItem<ValueType>[];
}

export type SelectOptionEntry<ValueType = unknown> =
  | SelectOptionItem<ValueType>
  | SelectOptionGroup<ValueType>;

export interface SelectProps<ValueType = string> {
  options?: SelectOptionEntry<unknown>[];
  value?: ValueType | null;
  defaultValue?: ValueType;
  onChange?: (
    value: ValueType,
    option?: SelectOptionItem<ValueType> | SelectOptionItem<ValueType>[],
  ) => void;
  onSelect?: (value: ValueType, option: SelectOptionItem<ValueType>) => void;
  onDeselect?: (value: ValueType, option: SelectOptionItem<ValueType>) => void;
  onSearch?: (value: string) => void;
  onBlur?: () => void;
  onFocus?: () => void;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  defaultOpen?: boolean;
  disabled?: boolean;
  loading?: boolean;
  placeholder?: ReactNode;
  allowClear?: boolean;
  showSearch?: boolean;
  filterOption?: boolean | ((input: string, option?: SelectOptionItem<ValueType>) => boolean);
  optionFilterProp?: string;
  mode?: "multiple" | "tags";
  "aria-label"?: string;
  id?: string;
  name?: string;
  className?: string;
  style?: CSSProperties;
  popupClassName?: string;
  dropdownClassName?: string;
  popupMatchSelectWidth?: boolean | number;
  getPopupContainer?: (trigger: HTMLElement | null) => HTMLElement;
  labelInValue?: boolean;
  size?: "small" | "middle" | "large";
  status?: string;
  variant?: string;
  children?: ReactNode;
}

function isGroup<ValueType>(entry: SelectOptionEntry<ValueType>): entry is SelectOptionGroup<ValueType> {
  return Array.isArray((entry as SelectOptionGroup<ValueType>).options);
}

function flatten(options: SelectOptionEntry<unknown>[]): SelectOptionItem<unknown>[] {
  const result: SelectOptionItem<unknown>[] = [];
  for (const entry of options) {
    if (isGroup(entry)) result.push(...entry.options);
    else result.push(entry);
  }
  return result;
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || (a !== undefined && b !== undefined && String(a) === String(b));
}

function labelText(label: ReactNode, fallback?: string): string | undefined {
  if (typeof label === "string" || typeof label === "number") return String(label);
  if (fallback !== undefined) return fallback;
  return undefined;
}

export function Select<ValueType = string>({
  options = [],
  value,
  defaultValue,
  onChange,
  onSelect,
  onDeselect,
  onSearch,
  onBlur,
  onFocus,
  onOpenChange,
  open: openProp,
  defaultOpen = false,
  disabled = false,
  loading = false,
  placeholder,
  allowClear: _allowClear,
  showSearch = false,
  filterOption,
  optionFilterProp,
  mode,
  "aria-label": ariaLabel,
  id,
  name,
  className,
  style,
  popupClassName,
  dropdownClassName,
  popupMatchSelectWidth: _popupMatchSelectWidth,
  getPopupContainer: _getPopupContainer,
  labelInValue: _labelInValue,
  size: _size,
  status: _status,
  variant: _variant,
  children: _children,
  ..._rest
}: SelectProps<ValueType>) {
  const { t } = useTranslation();
  const listId = useId();
  const triggerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [search, setSearch] = useState("");
  const [focused, setFocused] = useState(false);
  const [uncontrolledValue, setUncontrolledValue] = useState<ValueType | undefined>(defaultValue);
  const [activeIndex, setActiveIndex] = useState(0);
  const isOpen = openProp ?? uncontrolledOpen;
  const current = value !== undefined ? value : uncontrolledValue;
  const multiple = mode === "multiple" || mode === "tags";
  const selectedValues: unknown[] = multiple
    ? Array.isArray(current)
      ? (current as unknown[])
      : []
    : current === undefined
      ? []
      : [current];

  const flat = useMemo(() => flatten(options), [options]);
  const selectedOptions = selectedValues
    .map(selected => flat.find(option => sameValue(option.value, selected)))
    .filter((option): option is SelectOptionItem<unknown> => Boolean(option));

  function setOpen(next: boolean) {
    if (disabled) return;
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  function optionsFor(values: unknown[]): SelectOptionItem<unknown>[] {
    return values
      .map(selected => flat.find(option => sameValue(option.value, selected)))
      .filter((option): option is SelectOptionItem<unknown> => Boolean(option));
  }

  function choose(option: SelectOptionItem<unknown>) {
    if (option.disabled) return;
    const typedOption = option as SelectOptionItem<ValueType>;
    if (multiple) {
      const already = selectedValues.some(selected => sameValue(selected, option.value));
      const next = already
        ? selectedValues.filter(selected => !sameValue(selected, option.value))
        : [...selectedValues, option.value];
      if (value === undefined) setUncontrolledValue(next as unknown as ValueType);
      if (already) onDeselect?.(option.value as ValueType, typedOption);
      else onSelect?.(option.value as ValueType, typedOption);
      onChange?.(
        next as unknown as ValueType,
        optionsFor(next) as SelectOptionItem<ValueType>[],
      );
      setSearch("");
      return;
    }
    if (value === undefined) setUncontrolledValue(option.value as ValueType);
    onChange?.(option.value as ValueType, typedOption);
    onSelect?.(option.value as ValueType, typedOption);
    setSearch("");
    setOpen(false);
    inputRef.current?.focus();
  }

  const visibleOptions = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query || filterOption === false) return options;
    const predicate: (input: string, option?: SelectOptionItem<unknown>) => boolean =
      typeof filterOption === "function"
        ? (input, option) => filterOption(input, option as SelectOptionItem<ValueType>)
        : (input: string, option?: SelectOptionItem<unknown>) => {
            const key =
              optionFilterProp && option
                ? (option as unknown as Record<string, unknown>)[optionFilterProp]
                : option?.label;
            return String(labelText(key as ReactNode, option?.title) ?? "").toLowerCase().includes(input.toLowerCase());
          };
    const filterGroup = (entry: SelectOptionEntry<unknown>): SelectOptionEntry<unknown> | null => {
      if (isGroup(entry)) {
        const children = entry.options.filter(option => !option.disabled && predicate(query, option));
        return children.length ? { ...entry, options: children } : null;
      }
      if (entry.disabled) return null;
      return predicate(query, entry) ? entry : null;
    };
    return options.map(filterGroup).filter((entry): entry is SelectOptionEntry<unknown> => Boolean(entry));
  }, [options, search, filterOption, optionFilterProp]);

  const optionIds = useMemo(() => {
    const ids = new Map<SelectOptionItem<unknown>, string>();
    flatten(visibleOptions).forEach((option, index) => {
      ids.set(option, `${listId}-option-${index}`);
    });
    return ids;
  }, [listId, visibleOptions]);

  const enabledOptions = useMemo(
    () => flatten(visibleOptions).filter(option => !option.disabled),
    [visibleOptions],
  );
  const activeOption =
    enabledOptions.length > 0
      ? enabledOptions[Math.min(activeIndex, enabledOptions.length - 1)]
      : undefined;

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;
    const handlePointer = (event: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    return () => document.removeEventListener("mousedown", handlePointer);
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        setOpen(true);
        if (enabledOptions.length === 0) return;
        if (event.key === "ArrowUp") setActiveIndex(enabledOptions.length - 1);
        else {
          const selectedIndex = enabledOptions.findIndex(option =>
            selectedValues.some(selected => sameValue(selected, option.value)),
          );
          setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        }
        return;
      }
      if (enabledOptions.length === 0) return;
      setActiveIndex(current => {
        const base = Math.min(current, enabledOptions.length - 1);
        const next = event.key === "ArrowDown" ? base + 1 : base - 1;
        return (next + enabledOptions.length) % enabledOptions.length;
      });
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Tab") {
      setOpen(false);
    } else if (event.key === "Enter") {
      if (isOpen && enabledOptions.length) {
        event.preventDefault();
        choose(activeOption ?? enabledOptions[0]);
      } else {
        event.preventDefault();
        setOpen(true);
        if (!activeOption && enabledOptions.length) setActiveIndex(0);
      }
    } else if (event.key === "Home" && isOpen) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End" && isOpen) {
      event.preventDefault();
      setActiveIndex(Math.max(0, enabledOptions.length - 1));
    }
  };

  const selectedLabel = selectedOptions.length
    ? selectedOptions.map(option => labelText(option.label, option.title) ?? String(option.value))
    : [];

  return (
    <div
      ref={triggerRef}
      className={cn(
        "ant-select relative inline-flex min-h-control w-full min-w-0 items-center rounded-control border border-border bg-card text-sm",
        focused && "ant-select-focused",
        isOpen && "ant-select-open",
        disabled && "ant-select-disabled opacity-60",
        className,
      )}
      style={style}
      onMouseDown={(event) => {
        if (disabled) return;
        if ((event.target as HTMLElement).tagName === "INPUT" && isOpen) return;
        setOpen(true);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setFocused(false);
        setOpen(false);
        onBlur?.();
      }}
    >
      <div className="ant-select-selector flex min-w-0 flex-1 flex-wrap items-center gap-1 px-2.5 py-1">
        {multiple
          ? selectedOptions.map(option => (
              <span
                key={String(option.value)}
                className="ant-select-selection-item inline-flex items-center rounded-control bg-muted px-1.5 text-xs"
              >
                {option.label}
              </span>
            ))
          : selectedOptions[0]
            ? (
                <span
                  className="ant-select-selection-item min-w-0 flex-1 truncate"
                  title={labelText(selectedOptions[0].label, selectedOptions[0].title)}
                >
                  {selectedOptions[0].label}
                </span>
              )
            : placeholder !== undefined && !showSearch ? (
                <span className="ant-select-selection-placeholder min-w-0 flex-1 truncate text-muted-foreground">
                  {placeholder}
                </span>
              ) : null}
        <input
          ref={inputRef}
          id={id}
          name={name}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={isOpen && activeOption ? optionIds.get(activeOption) : undefined}
          aria-disabled={disabled || undefined}
          autoComplete="off"
          className={cn(
            "ant-select-selection-search-input min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-foreground outline-none",
            !showSearch && "absolute inset-0 h-full w-full cursor-pointer opacity-0",
          )}
          readOnly={!showSearch}
          disabled={disabled}
          value={showSearch ? search : ""}
          onChange={(event) => {
            setSearch(event.target.value);
            onSearch?.(event.target.value);
            if (!isOpen) setOpen(true);
          }}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {loading ? <span className="pr-2 text-xs text-muted-foreground" aria-hidden="true">…</span> : null}
      {isOpen ? (
        <div
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className={cn(
            "ant-select-dropdown absolute left-0 top-full z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-control border border-border-strong bg-card p-1 shadow-popover",
            dropdownClassName,
            popupClassName,
          )}
        >
          {visibleOptions.length ? (
            visibleOptions.map((entry, index) =>
              isGroup(entry) ? (
                <div key={`group-${index}`} role="group" className="py-1">
                  <div className="px-2 py-1 text-xs text-muted-foreground">{entry.label}</div>
                  {entry.options.map(option => (
                    <OptionRow
                      key={String(option.value)}
                      option={option}
                      selected={selectedValues.some(selected => sameValue(selected, option.value))}
                      multiple={multiple}
                      active={Boolean(activeOption && sameValue(activeOption.value, option.value))}
                      id={optionIds.get(option) ?? `${listId}-option`}
                      onChoose={choose}
                    />
                  ))}
                </div>
              ) : (
                <OptionRow
                  key={String(entry.value)}
                  option={entry}
                  selected={selectedValues.some(selected => sameValue(selected, entry.value))}
                  multiple={multiple}
                  active={Boolean(activeOption && sameValue(activeOption.value, entry.value))}
                  id={optionIds.get(entry) ?? `${listId}-option`}
                  onChoose={choose}
                />
              ),
            )
          ) : (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">{t("No matches")}</div>
          )}
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {selectedLabel.join(", ")}
      </span>
    </div>
  );
}

function OptionRow({
  option,
  selected,
  multiple,
  active,
  id,
  onChoose,
}: {
  option: SelectOptionItem<unknown>;
  selected: boolean;
  multiple: boolean;
  active: boolean;
  id: string;
  onChoose: (option: SelectOptionItem<unknown>) => void;
}) {
  const title = labelText(option.label, option.title);
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={option.disabled ? "true" : undefined}
      className={cn(
        "ant-select-item-option flex cursor-pointer items-center justify-between gap-2 rounded-control px-2 py-1.5 text-sm hover:bg-muted",
        selected && "ant-select-item-option-selected bg-muted font-strong",
        active && "ant-select-item-option-active bg-muted",
        option.disabled && "cursor-not-allowed opacity-50",
      )}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onChoose(option)}
    >
      <span className="min-w-0 flex-1 truncate" title={title}>
        {option.label}
      </span>
      {selected ? <span aria-hidden="true">✓</span> : multiple ? <span aria-hidden="true" className="size-3 rounded-sm border border-border" /> : null}
    </div>
  );
}
