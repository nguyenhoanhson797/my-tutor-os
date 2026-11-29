"use client";

import { useId, useRef } from "react";

import { Checkbox, Field, NativeSelect, RadioGroup, cn, fieldClass } from "@/shared/ui";

import { firstFailedCheck, type A2UIChecks } from "./checks";
import { iconElement } from "./icons";
import type {
  CheckBoxProps as A2UICheckBoxProps,
  RadioGroupProps as A2UIRadioGroupProps,
  SelectProps as A2UISelectProps,
  TextAreaProps as A2UITextAreaProps,
  TextFieldProps as A2UITextFieldProps,
} from "./types";

const FIELD_SIZE = { sm: "sm", md: "md", lg: "lg", xl: "lg" } as const;
const FIELD_INPUT_TYPE = {
  shortText: "text",
  number: "number",
  obscured: "password",
  email: "email",
  url: "url",
  tel: "tel",
} as const;

function CheckMessage({ checks }: { checks: A2UIChecks }) {
  const failed = firstFailedCheck(checks);
  if (!failed) return null;
  return (
    <span
      className={cn(
        "text-xs font-label leading-5",
        failed.severity === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {failed.message}
    </span>
  );
}

export function A2UITextArea(props: A2UITextAreaProps) {
  const {
    label,
    value,
    checks,
    placeholder,
    rows = 3,
    maxRows,
    autoResize,
    name,
    required,
    disabled,
    invalid,
    size = "xl",
    weight,
    setValue,
  } = props;
  const id = useId();
  const resize = (element: HTMLTextAreaElement) => {
    if (!autoResize) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  };
  return (
    <div style={{ flexGrow: weight }}>
      <Field label={label ?? ""} error={<CheckMessage checks={checks as A2UIChecks} />}>
        <textarea
          id={id}
          name={name}
          value={value ?? ""}
          rows={rows}
          required={required}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          placeholder={placeholder}
          onChange={event => {
            setValue?.(event.target.value);
            resize(event.target);
          }}
          className={cn(fieldClass(FIELD_SIZE[size]), "leading-relaxed", autoResize && "resize-none")}
          style={{ maxHeight: maxRows ? `calc(${maxRows} * 1.5em + 2rem)` : undefined }}
        />
      </Field>
    </div>
  );
}

export function A2UITextField(props: A2UITextFieldProps) {
  const {
    label,
    value,
    checks,
    placeholder,
    variant = "shortText",
    name,
    required,
    disabled,
    invalid,
    autoSelect,
    size = "xl",
    pill,
    weight,
    setValue,
  } = props;
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // `longText` is the catalog's multi-line variant of the same control.
  if (variant === "longText") {
    return (
      <A2UITextArea
        component="TextArea"
        label={label}
        value={typeof value === "number" ? String(value) : value}
        checks={checks}
        placeholder={placeholder}
        name={name}
        required={required}
        disabled={disabled}
        invalid={invalid}
        size={size}
        weight={weight}
        setValue={setValue as unknown as A2UITextAreaProps["setValue"]}
      />
    );
  }

  return (
    <div style={{ flexGrow: weight }}>
      <Field label={label ?? ""} error={<CheckMessage checks={checks as A2UIChecks} />}>
        <input
          ref={inputRef}
          id={id}
          type={FIELD_INPUT_TYPE[variant]}
          name={name}
          value={value ?? ""}
          required={required}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          placeholder={placeholder}
          onFocus={autoSelect ? () => inputRef.current?.select() : undefined}
          onChange={event => setValue?.(event.target.value)}
          className={cn(fieldClass(FIELD_SIZE[size]), pill === true && "rounded-full")}
        />
      </Field>
    </div>
  );
}

function normalizeOptions(
  options: A2UISelectProps["options"] | A2UIRadioGroupProps["options"],
): { value: string; label: string; description?: string }[] {
  return (options ?? []).map(option =>
    typeof option === "string"
      ? { value: option, label: option }
      : { value: option.value, label: option.label, description: option.description },
  );
}

export function A2UISelect(props: A2UISelectProps) {
  const {
    label,
    options,
    value = "",
    checks,
    placeholder,
    disabled,
    clearable,
    clearLabel,
    icon,
    block,
    pill,
    weight,
    setValue,
  } = props;
  const needsEmpty = Boolean(placeholder || clearable || value === "");
  const list = [
    ...(needsEmpty ? [{ value: "", label: clearLabel ?? placeholder ?? "" }] : []),
    ...normalizeOptions(options).map(option => ({ value: option.value, label: option.label })),
  ];
  return (
    <div style={{ flexGrow: weight }}>
      <Field label={label ?? ""} error={<CheckMessage checks={checks as A2UIChecks} />}>
        <span className="flex items-center gap-2">
          {iconElement(icon)}
          {/* The platform select brings its own prefix type-ahead, so `searchable` needs no extra control. */}
          <NativeSelect<string>
            aria-label={label ?? placeholder ?? ""}
            value={value ?? ""}
            onChange={next => setValue?.(next)}
            options={list}
            disabled={disabled}
            className={cn(block !== false && "w-full", pill === true && "[&>select]:rounded-full")}
          />
        </span>
      </Field>
    </div>
  );
}

export function A2UICheckBox(props: A2UICheckBoxProps) {
  const { label, value, checks, name, disabled, required, weight, lineThrough, setValue } = props;
  const checked = Boolean(value);
  return (
    <div className="flex flex-col gap-1" style={{ flexGrow: weight }}>
      <Checkbox
        checked={checked}
        onChange={next => setValue?.(next)}
        disabled={disabled}
        name={name}
        required={required}
        aria-label={label}
      >
        <span className={cn(lineThrough && checked && "line-through")}>{label}</span>
      </Checkbox>
      <CheckMessage checks={checks as A2UIChecks} />
    </div>
  );
}

export function A2UIRadioGroup(props: A2UIRadioGroupProps) {
  const {
    label,
    options,
    value = "",
    checks,
    name,
    direction = "row",
    variant = "list",
    disabled,
    required,
    setValue,
  } = props;
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-1.5"
      disabled={disabled}
      aria-required={required || undefined}
    >
      {label ? <legend className="mb-1 p-0 text-sm font-label text-foreground">{label}</legend> : null}
      <RadioGroup<string>
        name={name}
        aria-label={label}
        value={value ?? ""}
        onChange={next => setValue?.(next)}
        options={normalizeOptions(options).map(option => ({
          value: option.value,
          label: option.description ? (
            <span className="flex flex-col">
              <span>{option.label}</span>
              <span className="text-xs text-muted-foreground">{option.description}</span>
            </span>
          ) : (
            option.label
          ),
        }))}
        // The kit has one radio recipe; `pills` and `cards` only choose the flow.
        className={cn(variant !== "list" || direction === "row" ? "flex-row flex-wrap" : "flex-col")}
      />
      <CheckMessage checks={checks as A2UIChecks} />
    </fieldset>
  );
}
