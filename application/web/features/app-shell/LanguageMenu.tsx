"use client";

import { Button, Dropdown, type MenuProps } from "@/shared/ui/antd";
import { Check, Globe } from "lucide-react";

import {
  isAppLanguage,
  LANGUAGE_NATIVE_NAMES,
  PRODUCT_LANGUAGES,
  type AppLanguage,
} from "@/i18n/languages";

const KEY_PREFIX = "language:";

/**
 * The browser-only language choices as one menu group. The avatar menu and the
 * anonymous switcher both use it, so the list and the selected mark stay identical.
 */
export function languageMenuGroup(
  label: string,
  language: AppLanguage | undefined,
): NonNullable<MenuProps["items"]>[number] {
  return {
    type: "group",
    key: "language",
    label,
    children: PRODUCT_LANGUAGES.map((code) => {
      const current = code === language;
      return {
        key: `${KEY_PREFIX}${code}`,
        label: (
          <span className="flex items-center gap-2" aria-current={current ? "true" : undefined}>
            {LANGUAGE_NATIVE_NAMES[code]}
            {current ? <Check aria-hidden="true" size={14} /> : null}
          </span>
        ),
      };
    }),
  };
}

/** The language a menu key selects, or null when the key is not a language choice. */
export function languageFromMenuKey(key: string): AppLanguage | null {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const code = key.slice(KEY_PREFIX.length);
  return isAppLanguage(code) ? code : null;
}

export interface LanguageSwitcherProps {
  label: string;
  language: AppLanguage;
  onLanguageChange: (language: AppLanguage) => void;
}

/** Standalone switcher for visitors without an account menu. */
export function LanguageSwitcher({ label, language, onLanguageChange }: LanguageSwitcherProps) {
  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        items: [languageMenuGroup(label, language)],
        onClick: ({ key }) => {
          const code = languageFromMenuKey(key);
          if (code) onLanguageChange(code);
        },
      }}
    >
      <Button type="text" aria-label={label} icon={<Globe aria-hidden="true" size={16} />} />
    </Dropdown>
  );
}
