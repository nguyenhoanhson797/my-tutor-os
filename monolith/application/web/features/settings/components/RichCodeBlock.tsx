"use client";

import { useEffect, useState, type CSSProperties } from "react";
import SyntaxHighlighter from "react-syntax-highlighter/dist/esm/prism-light";
import python from "react-syntax-highlighter/dist/esm/languages/prism/python";

import {
  getCodeBlockThemeBackground,
  type PrismTheme,
} from "@/features/settings/model/code-block-theme-options";
import {
  defaultCodeBlockThemeStyle,
  loadCodeBlockThemeStyle,
} from "@/features/settings/model/code-block-theme-styles";
import { useAppShell } from "@/context/AppShellContext";

// Only the preview's language is registered; every theme style except oneDark
// is loaded on demand by `code-block-theme-styles.ts`. Importing the full Prism
// build or the 46-theme registry here is what made General settings ship
// 836 KB of extra JS, so this module must stay on the light path.
SyntaxHighlighter.registerLanguage("python", python);

const MONOSPACE =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

const PLAIN_LANGS = new Set(["", "text", "txt", "plain", "plaintext", "none"]);
const DEFAULT_CODE_BLOCK_BACKGROUND = "#1f2937"; // design-allow-raw: fixed dark code surface the syntax colours are tuned against
const DEFAULT_CODE_BLOCK_FOREGROUND = "#e5e7eb"; // design-allow-raw: fixed code text colour the syntax colours are tuned against

function getCodeBlockThemeForeground(
  style: PrismTheme,
): string | undefined {
  const codeStyle = style['code[class*="language-"]'];
  if (codeStyle && typeof codeStyle.color === "string") {
    return codeStyle.color;
  }

  const preStyle = style['pre[class*="language-"]'];
  if (preStyle && typeof preStyle.color === "string") {
    return preStyle.color;
  }

  return undefined;
}

export default function RichCodeBlock({
  raw,
  lang,
  className,
}: {
  raw: string;
  lang: string;
  className?: string;
}) {
  const { codeBlockTheme, codeBlockShowLineNumbers, codeBlockWrapLongLines } =
    useAppShell();
  const [syntaxTheme, setSyntaxTheme] = useState<PrismTheme>(() =>
    defaultCodeBlockThemeStyle(),
  );
  const normalizedLang = (lang || "").toLowerCase();
  const isPlain = PLAIN_LANGS.has(normalizedLang);
  const syntaxLanguage = isPlain ? "text" : normalizedLang;

  useEffect(() => {
    let active = true;
    void loadCodeBlockThemeStyle(codeBlockTheme).then((style) => {
      if (active) setSyntaxTheme(style);
    });
    return () => {
      active = false;
    };
  }, [codeBlockTheme]);

  const backgroundColor =
    getCodeBlockThemeBackground(syntaxTheme) ?? DEFAULT_CODE_BLOCK_BACKGROUND;
  const textColor =
    getCodeBlockThemeForeground(syntaxTheme) ?? DEFAULT_CODE_BLOCK_FOREGROUND;
  const customStyle: CSSProperties = {
    margin: 0,
    borderRadius: 0,
    background: backgroundColor,
    color: textColor,
    padding: "1rem",
    fontSize: "0.875rem",
    lineHeight: "1.7",
    overflowX: codeBlockWrapLongLines ? "hidden" : "auto",
    whiteSpace: codeBlockWrapLongLines ? "pre-wrap" : "pre",
    wordWrap: codeBlockWrapLongLines ? "break-word" : "normal",
  };

  return (
    <div
      className={`md-code-block overflow-hidden rounded-card border border-border ${
        className || ""
      }`}
      style={{ backgroundColor, color: textColor }}
    >
      {!isPlain ? (
        <div
          className="border-b border-border px-3 py-2 text-size-micro font-label uppercase tracking-wider"
          style={{ color: textColor, opacity: 0.8 }}
        >
          {normalizedLang}
        </div>
      ) : null}
      <SyntaxHighlighter
        language={syntaxLanguage}
        style={syntaxTheme}
        PreTag="pre"
        customStyle={customStyle}
        codeTagProps={{
          className: "md-code-block__code",
          style: {
            fontFamily: MONOSPACE,
            ...(codeBlockWrapLongLines ? { wordWrap: "break-word" } : {}),
          },
        }}
        showLineNumbers={codeBlockShowLineNumbers}
        wrapLongLines={codeBlockWrapLongLines}
        // react-syntax-highlighter's highlight.js forces `display:flex` onto
        // each per-line span when BOTH wrapLongLines and showLineNumbers are
        // on (so the line-number gutter can align in a column). That flex
        // layout makes each token span a flex item with the default
        // `min-width:auto`, which cannot shrink below content size — so a
        // long unbreakable token overflows the line wrapper and defeats
        // `overflow-wrap:break-word` set on <pre>/<code>. Overriding the
        // per-line wrapper back to `display:block` lets the tokens flow as
        // normal inline content, where `overflow-wrap:break-word` can
        // actually break long tokens.
        lineProps={
          codeBlockWrapLongLines && codeBlockShowLineNumbers
            ? { style: { display: "block" } }
            : undefined
        }
      >
        {raw}
      </SyntaxHighlighter>
    </div>
  );
}
