"use client";

import {
  forwardRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import { useTranslation } from "react-i18next";

import { cn } from "../styles";

type Rest = Record<string, unknown>;

function spread<T>(rest: Rest): T {
  return rest as unknown as T;
}

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "prefix" | "onChange"> {
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onPressEnter?: (event: KeyboardEvent<HTMLInputElement>) => void;
  allowClear?: boolean;
  prefix?: ReactNode;
  suffix?: ReactNode;
  addonBefore?: ReactNode;
  addonAfter?: ReactNode;
  size?: "small" | "middle" | "large";
  status?: "error" | "warning" | "success";
  variant?: "outlined" | "borderless" | "filled" | "underlined";
  bordered?: boolean;
  [key: string]: unknown;
}

function clearEvent(onChange: InputProps["onChange"]) {
  onChange?.({
    target: { value: "" },
    currentTarget: { value: "" },
  } as unknown as ChangeEvent<HTMLInputElement>);
}

const InputBase = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    value,
    defaultValue,
    onChange,
    onPressEnter,
    onKeyDown,
    onFocus,
    onBlur,
    allowClear,
    prefix,
    suffix,
    addonBefore,
    addonAfter,
    size: _size,
    status: _status,
    variant,
    bordered,
    className,
    style,
    disabled,
    ...rest
  },
  ref,
) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? "");
  const current = value !== undefined ? value : uncontrolled;
  const hasAffix = prefix !== undefined || suffix !== undefined || Boolean(allowClear);
  const inputClass = cn(
    "ant-input",
    variant === "borderless" && "ant-input-borderless",
    bordered === false && "ant-input-borderless",
    !hasAffix && "h-control w-full rounded-control border border-border bg-card px-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none",
    className,
  );
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (value === undefined) setUncontrolled(event.target.value);
    onChange?.(event);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.key === "Enter") onPressEnter?.(event);
  };
  const input = (
    <input
      ref={ref}
      className={hasAffix ? cn("ant-input min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-foreground outline-none placeholder:text-muted-foreground", className) : inputClass}
      style={hasAffix ? undefined : style}
      value={value}
      defaultValue={value === undefined ? defaultValue : undefined}
      disabled={disabled}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      {...spread<InputHTMLAttributes<HTMLInputElement>>(rest)}
    />
  );
  const body = hasAffix ? (
    <span
      className={cn(
        "ant-input-affix-wrapper inline-flex min-h-control w-full items-center gap-2 rounded-control border border-border bg-card px-2.5 text-sm",
        focused && "ant-input-affix-wrapper-focused",
        disabled && "ant-input-affix-wrapper-disabled",
        className,
      )}
      style={style}
    >
      {prefix ? <span className="ant-input-prefix inline-flex shrink-0 items-center">{prefix}</span> : null}
      {input}
      {allowClear && !disabled && current !== "" && current !== undefined && current !== null ? (
        <button
          type="button"
          aria-label={t("Clear")}
          className="inline-flex shrink-0 items-center text-muted-foreground hover:text-foreground"
          onClick={() => {
            if (value === undefined) setUncontrolled("");
            clearEvent(onChange);
          }}
        >
          ×
        </button>
      ) : null}
      {suffix ? <span className="ant-input-suffix inline-flex shrink-0 items-center">{suffix}</span> : null}
    </span>
  ) : (
    input
  );
  if (addonBefore !== undefined || addonAfter !== undefined) {
    return (
      <span className="ant-input-group-wrapper inline-flex w-full items-center">
        {addonBefore ? <span className="ant-input-group-addon">{addonBefore}</span> : null}
        {body}
        {addonAfter ? <span className="ant-input-group-addon">{addonAfter}</span> : null}
      </span>
    );
  }
  return body;
});

export interface TextAreaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "prefix"> {
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onPressEnter?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  autoSize?: boolean | { minRows?: number; maxRows?: number };
  showCount?: boolean | { formatter?: (info: { count: number; maxLength?: number }) => ReactNode };
  allowClear?: boolean;
  variant?: string;
  [key: string]: unknown;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  {
    value,
    defaultValue,
    onChange,
    onPressEnter,
    onKeyDown,
    autoSize,
    showCount,
    allowClear: _allowClear,
    variant: _variant,
    className,
    rows,
    maxLength,
    ...rest
  },
  ref,
) {
  const [uncontrolled, setUncontrolled] = useState(String(defaultValue ?? ""));
  const current = value !== undefined ? String(value) : uncontrolled;
  const minRows = typeof autoSize === "object" ? autoSize.minRows : undefined;
  const maxRows = typeof autoSize === "object" ? autoSize.maxRows : undefined;
  const textarea = (
    <textarea
      ref={ref}
      rows={rows ?? minRows}
      maxLength={maxLength}
      className={cn(
        "ant-input ant-input-textarea w-full rounded-control border border-border bg-card px-2.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none",
        className,
      )}
      style={{ resize: autoSize ? "none" : undefined, maxHeight: maxRows ? `${maxRows * 24}px` : undefined }}
      value={value}
      defaultValue={value === undefined ? defaultValue : undefined}
      onChange={(event) => {
        if (value === undefined) setUncontrolled(event.target.value);
        onChange?.(event);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.key === "Enter") onPressEnter?.(event);
      }}
      {...spread<TextareaHTMLAttributes<HTMLTextAreaElement>>(rest)}
    />
  );
  if (!showCount) return textarea;
  const count = current.length;
  const formatted =
    typeof showCount === "object" && showCount.formatter
      ? showCount.formatter({ count, maxLength })
      : maxLength !== undefined
        ? `${count} / ${maxLength}`
        : String(count);
  return (
    <span className="ant-input-textarea-show-count relative block w-full">
      {textarea}
      <span className="mt-1 block text-right text-xs text-muted-foreground">{formatted}</span>
    </span>
  );
});

const Password = forwardRef<HTMLInputElement, InputProps>(function Password(props, ref) {
  return <InputBase ref={ref} type="password" {...props} />;
});

export interface SearchProps extends InputProps {
  onSearch?: (value: string, event?: KeyboardEvent<HTMLInputElement>) => void;
  enterButton?: ReactNode;
  loading?: boolean;
}

const Search = forwardRef<HTMLInputElement, SearchProps>(function Search(
  { onSearch, enterButton, loading: _loading, suffix, ...props },
  ref,
) {
  const { t } = useTranslation();
  const [local, setLocal] = useState(String(props.defaultValue ?? props.value ?? ""));
  const current = props.value !== undefined ? String(props.value) : local;
  return (
    <span className="ant-input-search inline-flex w-full items-center gap-1">
      <InputBase
        ref={ref}
        type="search"
        {...props}
        value={props.value}
        suffix={suffix}
        onChange={(event) => {
          if (props.value === undefined) setLocal(event.target.value);
          props.onChange?.(event);
        }}
        onPressEnter={(event) => {
          props.onPressEnter?.(event);
          onSearch?.(event.currentTarget.value, event);
        }}
      />
      {enterButton !== undefined && enterButton !== false ? (
        <button
          type="button"
          aria-label={t("Search")}
          className="inline-flex h-control shrink-0 items-center rounded-control border border-border bg-card px-2.5 text-sm"
          onClick={() => onSearch?.(current)}
        >
          {enterButton === true || enterButton === undefined ? t("Search") : enterButton}
        </button>
      ) : null}
    </span>
  );
});

export interface InputNumberProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "prefix" | "onChange" | "value" | "defaultValue"> {
  value?: number | string | null;
  defaultValue?: number | string | null;
  onChange?: (value: number | null) => void;
  onPressEnter?: (event: KeyboardEvent<HTMLInputElement>) => void;
  min?: number;
  max?: number;
  step?: number | string;
  precision?: number;
  size?: "small" | "middle" | "large";
  status?: string;
  prefix?: ReactNode;
  addonBefore?: ReactNode;
  addonAfter?: ReactNode;
  controls?: boolean;
  changeOnWheel?: boolean;
  [key: string]: unknown;
}

export const InputNumber = forwardRef<HTMLInputElement, InputNumberProps>(function InputNumber(
  {
    value,
    defaultValue,
    onChange,
    onPressEnter,
    onKeyDown,
    onFocus,
    onBlur,
    min,
    max,
    step,
    precision: _precision,
    size: _size,
    status: _status,
    prefix: _prefix,
    addonBefore: _addonBefore,
    addonAfter: _addonAfter,
    controls: _controls,
    changeOnWheel: _changeOnWheel,
    className,
    disabled,
    ...rest
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const [uncontrolled, setUncontrolled] = useState(
    defaultValue === undefined || defaultValue === null ? "" : String(defaultValue),
  );
  const shown = value !== undefined ? (value === null ? "" : String(value)) : uncontrolled;
  function emit(raw: string) {
    if (raw.trim() === "") {
      onChange?.(null);
      return;
    }
    const next = Number(raw);
    if (Number.isNaN(next)) return;
    if (min !== undefined && next < min) return;
    if (max !== undefined && next > max) return;
    onChange?.(next);
  }
  return (
    <span
      className={cn(
        "ant-input-number inline-flex h-control items-center rounded-control border border-border bg-card text-sm",
        focused && "ant-input-number-focused",
        disabled && "ant-input-number-disabled",
        className,
      )}
    >
      <input
        ref={ref}
        type="number"
        inputMode="numeric"
        className="ant-input-number-input h-full w-full min-w-0 border-0 bg-transparent px-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground"
        style={{ width: "100%" }}
        value={shown}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(event) => {
          if (value === undefined) setUncontrolled(event.target.value);
          emit(event.target.value);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === "Enter") onPressEnter?.(event);
        }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        {...spread<InputHTMLAttributes<HTMLInputElement>>(rest)}
      />
    </span>
  );
});

const InputWithStatics = Object.assign(InputBase, {
  TextArea,
  Password,
  Search,
  Group: Object.assign(
    forwardRef<HTMLDivElement, ComponentProps<"div">>(function InputGroup({ className, ...props }, ref) {
      return <div ref={ref} className={cn("ant-input-group inline-flex w-full", className)} {...props} />;
    }),
    {},
  ),
});

export { InputWithStatics as Input };
