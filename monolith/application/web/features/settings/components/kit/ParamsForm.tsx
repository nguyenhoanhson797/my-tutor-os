"use client";

import {
  SettingRow,
  SettingSection,
  inputClass,
} from "@/features/settings/components/shared";

/**
 * One numeric model parameter (temperature, max_tokens, …). The caller owns
 * the schema and bounds — the same fields the capabilities surfaces edit
 * today — this kit form only renders them as labelled rows.
 */
export interface ParamDef {
  key: string;
  label: string;
  description?: string;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
}

/**
 * A form of numeric parameters as settings rows. Values are controlled by
 * the caller (typically staged via `useStagedSettings`); empty or
 * non-numeric input is ignored rather than stored, so a cleared field
 * cannot put NaN into a staged payload.
 */
export function ParamsForm({
  title,
  description,
  params,
  values,
  onChange,
  disabled = false,
}: {
  title?: string;
  description?: string;
  params: ParamDef[];
  values: Record<string, number>;
  onChange: (key: string, value: number) => void;
  disabled?: boolean;
}) {
  const rows = (
    <>
      {params.map((param) => (
        <SettingRow
          key={param.key}
          title={param.label}
          description={param.description}
          control={
            <input
              aria-label={param.label}
              className={`${inputClass} w-40 max-w-full`}
              type="number"
              value={values[param.key] ?? ""}
              min={param.min}
              max={param.max}
              step={param.step ?? (param.integer ? 1 : "any")}
              disabled={disabled}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (event.target.value.trim() === "" || Number.isNaN(next))
                  return;
                onChange(param.key, param.integer ? Math.trunc(next) : next);
              }}
            />
          }
        />
      ))}
    </>
  );

  if (!title) return rows;
  return (
    <SettingSection title={title} description={description}>
      {rows}
    </SettingSection>
  );
}
