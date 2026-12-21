"use client";

import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type FormEvent,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";

import { cn } from "../styles";
import { useControlDepth } from "../control-depth";

type Rest = Record<string, unknown>;

function spread<T>(rest: Rest): T {
  return rest as unknown as T;
}

export interface SwitchProps
  extends Omit<HTMLAttributes<HTMLButtonElement>, "onChange" | "children"> {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  loading?: boolean;
  size?: "default" | "small";
  checkedChildren?: ReactNode;
  unCheckedChildren?: ReactNode;
  value?: boolean;
}

export function Switch({
  checked,
  defaultChecked = false,
  onChange,
  disabled = false,
  loading = false,
  size: _size,
  checkedChildren: _checkedChildren,
  unCheckedChildren: _unCheckedChildren,
  value,
  className,
  onClick,
  ...rest
}: SwitchProps) {
  const [uncontrolled, setUncontrolled] = useState(defaultChecked);
  const isChecked = checked ?? value ?? uncontrolled;
  const depth = useControlDepth();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isChecked}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(
        "ant-switch relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
        isChecked ? "ant-switch-checked bg-primary" : "bg-muted",
        depth.track,
        disabled && "opacity-50",
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        if (disabled || loading) return;
        const next = !isChecked;
        if (checked === undefined && value === undefined) setUncontrolled(next);
        onChange?.(next);
      }}
      {...spread<HTMLAttributes<HTMLButtonElement>>(rest)}
    >
      <span
        className={cn(
          "ant-switch-handle inline-block h-4 w-4 rounded-full bg-card transition-transform",
          depth.part || "shadow-control",
          isChecked ? "translate-x-4" : "translate-x-0",
        )}
      />
    </button>
  );
}

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "type" | "children"> {
  checked?: boolean;
  defaultChecked?: boolean;
  indeterminate?: boolean;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  children?: ReactNode;
  value?: string | number;
}

const CheckboxBase = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  {
    checked,
    defaultChecked,
    indeterminate,
    onChange,
    children,
    className,
    disabled,
    ...rest
  },
  ref,
) {
  const [uncontrolled, setUncontrolled] = useState(defaultChecked ?? false);
  const isChecked = checked ?? uncontrolled;
  return (
    <label
      className={cn(
        "ant-checkbox-wrapper inline-flex cursor-pointer items-center gap-2 text-sm text-foreground",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <input
        ref={ref}
        type="checkbox"
        className="ant-checkbox-input h-4 w-4"
        checked={checked}
        defaultChecked={checked === undefined ? defaultChecked : undefined}
        disabled={disabled}
        aria-checked={indeterminate ? "mixed" : undefined}
        onChange={(event) => {
          if (checked === undefined) setUncontrolled(event.target.checked);
          onChange?.(event);
        }}
        {...spread<InputHTMLAttributes<HTMLInputElement>>(rest)}
      />
      {children !== undefined ? <span className="ant-checkbox-label">{children}</span> : null}
    </label>
  );
});

export interface CheckboxGroupProps extends Omit<HTMLAttributes<HTMLDivElement>, "defaultValue" | "onChange"> {
  value?: (string | number)[];
  defaultValue?: (string | number)[];
  onChange?: (values: (string | number)[]) => void;
  options?: { label: ReactNode; value: string | number; disabled?: boolean }[];
  name?: string;
  disabled?: boolean;
}

function CheckboxGroup({
  value,
  defaultValue = [],
  onChange,
  options = [],
  name,
  disabled,
  className,
  children,
  ...rest
}: CheckboxGroupProps) {
  const [uncontrolled, setUncontrolled] = useState<(string | number)[]>(defaultValue);
  const current = value ?? uncontrolled;
  return (
    <div role="group" className={cn("ant-checkbox-group inline-flex flex-wrap gap-2", className)} {...spread<HTMLAttributes<HTMLDivElement>>(rest)}>
      {options.length
        ? options.map(option => (
            <Checkbox
              key={String(option.value)}
              name={name}
              value={option.value}
              disabled={disabled || option.disabled}
              checked={current.includes(option.value)}
              onChange={(event) => {
                const next = event.target.checked
                  ? [...current, option.value]
                  : current.filter(item => item !== option.value);
                if (value === undefined) setUncontrolled(next);
                onChange?.(next);
              }}
            >
              {option.label}
            </Checkbox>
          ))
        : children}
    </div>
  );
}

export const Checkbox = Object.assign(CheckboxBase, { Group: CheckboxGroup });

export interface RadioProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "type" | "children" | "value"> {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (event: { target: { value: unknown; checked: boolean } }) => void;
  children?: ReactNode;
  value?: string | number | boolean;
}

interface RadioGroupContextValue {
  value?: string | number | boolean | null;
  name?: string;
  disabled?: boolean;
  onChange?: (event: { target: { value: unknown; checked: boolean } }) => void;
}

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null);

const RadioBase = forwardRef<HTMLInputElement, RadioProps>(function Radio(
  {
    checked,
    defaultChecked,
    onChange,
    children,
    className,
    disabled,
    value,
    name,
    ...rest
  },
  ref,
) {
  const group = useContext(RadioGroupContext);
  const isChecked =
    checked ?? (group ? group.value !== undefined && group.value === value : defaultChecked);
  return (
    <label
      className={cn(
        "ant-radio-wrapper inline-flex cursor-pointer items-center gap-2 text-sm text-foreground",
        (disabled || group?.disabled) && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <input
        ref={ref}
        type="radio"
        className="ant-radio-input h-4 w-4"
        name={name ?? group?.name}
        value={value === undefined ? undefined : String(value)}
        checked={isChecked}
        defaultChecked={checked === undefined && !group ? defaultChecked : undefined}
        disabled={disabled || group?.disabled}
        onChange={(event) => {
          const next = { target: { value, checked: event.target.checked } };
          group?.onChange?.(next);
          onChange?.(next);
        }}
        {...spread<InputHTMLAttributes<HTMLInputElement>>(rest)}
      />
      {children !== undefined ? <span className="ant-radio-label">{children}</span> : null}
    </label>
  );
});

export interface RadioGroupProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange" | "defaultValue"> {
  value?: string | number | boolean | null;
  defaultValue?: string | number | boolean | null;
  onChange?: (event: { target: { value: unknown; checked: boolean } }) => void;
  options?: (string | number | { label: ReactNode; value: string | number | boolean; disabled?: boolean })[];
  name?: string;
  disabled?: boolean;
  buttonStyle?: string;
  optionType?: string;
  size?: string;
}

function RadioGroup({
  value,
  defaultValue,
  onChange,
  options,
  name,
  disabled,
  className,
  children,
  ...rest
}: RadioGroupProps) {
  const generated = useId();
  const [uncontrolled, setUncontrolled] = useState<string | number | boolean | null | undefined>(defaultValue);
  const current = value !== undefined ? value : uncontrolled;
  const groupName = name ?? generated;
  return (
    <RadioGroupContext.Provider
      value={{
        value: current,
        name: groupName,
        disabled,
        onChange: (event) => {
          if (value === undefined) setUncontrolled(event.target.value as string | number | boolean);
          onChange?.(event);
        },
      }}
    >
      <div
        role="radiogroup"
        className={cn("ant-radio-group inline-flex flex-wrap gap-2", className)}
        {...spread<HTMLAttributes<HTMLDivElement>>(rest)}
      >
        {options
          ? options.map(option => {
              const item =
                typeof option === "object" && option !== null && "value" in option
                  ? option
                  : { label: String(option), value: option, disabled: false };
              return (
                <Radio
                  key={String(item.value)}
                  value={item.value}
                  disabled={item.disabled}
                >
                  {item.label}
                </Radio>
              );
            })
          : children}
      </div>
    </RadioGroupContext.Provider>
  );
}

export const Radio = Object.assign(RadioBase, { Group: RadioGroup });
export interface FormProps extends Omit<ComponentProps<"form">, "onSubmit"> {
  layout?: "horizontal" | "vertical" | "inline";
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onFinish?: (values?: Record<string, unknown>) => void;
  onFinishFailed?: (info: unknown) => void;
  initialValues?: Record<string, unknown>;
}

function FormBase({ layout: _layout, onFinish, onFinishFailed: _onFinishFailed, initialValues: _initialValues, className, onSubmit, children, ...rest }: FormProps) {
  return (
    <form
      className={cn("ant-form", className)}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.(event as unknown as FormEvent<HTMLFormElement>);
        onFinish?.({});
      }}
      {...spread<ComponentProps<"form">>(rest)}
    >
      {children}
    </form>
  );
}

export interface FormItemProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  label?: ReactNode;
  htmlFor?: string;
  required?: boolean;
  help?: ReactNode;
  extra?: ReactNode;
  validateStatus?: string;
  name?: string | (string | number)[];
  rules?: unknown[];
}

function FormItem({
  label,
  htmlFor,
  required: _required,
  help,
  extra,
  validateStatus: _validateStatus,
  name: _name,
  rules: _rules,
  className,
  children,
  ...rest
}: FormItemProps) {
  return (
    <div className={cn("ant-form-item flex flex-col gap-1", className)} {...spread<HTMLAttributes<HTMLDivElement>>(rest)}>
      {label !== undefined ? (
        <label htmlFor={htmlFor} className="ant-form-item-label block text-sm font-label text-foreground">
          {label}
        </label>
      ) : null}
      <div className="ant-form-item-control">{children}</div>
      {help ? <div className="text-xs text-destructive-soft-foreground">{help}</div> : null}
      {extra ? <div className="text-xs text-muted-foreground">{extra}</div> : null}
    </div>
  );
}

export const Form = Object.assign(FormBase, {
  Item: FormItem,
  useForm: () => [{ getFieldsValue: () => ({}), setFieldsValue: () => undefined, resetFields: () => undefined, validateFields: async () => ({}) }, {}],
  useFormInstance: () => ({ getFieldsValue: () => ({}), setFieldsValue: () => undefined, resetFields: () => undefined }),
});

export type FormInstance = {
  getFieldsValue?: () => Record<string, unknown>;
  setFieldsValue?: (values: Record<string, unknown>) => void;
  resetFields?: () => void;
  validateFields?: () => Promise<Record<string, unknown>>;
};
