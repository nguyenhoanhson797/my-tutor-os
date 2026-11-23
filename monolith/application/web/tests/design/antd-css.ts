import { readFileSync } from "node:fs";
import path from "node:path";

/** The antd override stylesheet with comments removed. Vitest runs from the web app root. */
export const ANTD_CSS = readFileSync(
  path.resolve(process.cwd(), "shared/ui/antd-overrides.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

interface Rule {
  selectors: string[];
  body: string;
}

/** Splits a selector list on commas that sit outside parentheses. */
function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function rules(): Rule[] {
  return [...ANTD_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => ({
    selectors: splitSelectors(match[1]),
    body: match[2],
  }));
}

/** Every selector in the stylesheet, in source order, without repeats. */
export function allSelectors(): string[] {
  return [...new Set(rules().flatMap(rule => rule.selectors))];
}

/**
 * Declarations of every rule whose selector list contains `selector` exactly.
 * Throws when no rule matches, so an assertion can never pass against nothing.
 */
export function declarationsFor(selector: string): string {
  const bodies = rules()
    .filter(rule => rule.selectors.includes(selector))
    .map(rule => rule.body);
  if (bodies.length === 0) throw new Error(`no antd override rule has the selector ${selector}`);
  return bodies.join("\n");
}

/** The value of one property in a declaration block. Throws when it is absent. */
export function valueOf(body: string, property: string): string {
  const match = new RegExp(`(?:^|[;\\s{])${property}:\\s*([^;]+);`).exec(body);
  if (!match) throw new Error(`no ${property} declaration in: ${body.trim()}`);
  return match[1].trim();
}

/** Replaces each `name( ... )` call with `replace(inner)`, matching parentheses. */
function rewriteCalls(selector: string, name: string, replace: (inner: string) => string): string {
  let out = selector;
  let start = out.indexOf(name);
  while (start !== -1) {
    let depth = 0;
    let end = -1;
    for (let i = start + name.length - 1; i < out.length; i += 1) {
      if (out[i] === "(") depth += 1;
      if (out[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) throw new Error(`unbalanced ${name} in ${selector}`);
    out = out.slice(0, start) + replace(out.slice(start + name.length, end)) + out.slice(end + 1);
    start = out.indexOf(name);
  }
  return out;
}

/**
 * The selector a rendered element must match. `:where()` is unwrapped. `:not()` clauses are
 * dropped because they only narrow a match, so the positive part is what must exist. State
 * and pseudo-element parts are dropped too, since jsdom does not track pointer or focus state
 * except where a test puts the element into that state; the element that carries them is
 * still required to exist.
 */
export function staticSelector(selector: string): string {
  const unwrapped = rewriteCalls(selector, ":where(", inner => inner);
  const positive = rewriteCalls(unwrapped, ":not(", () => "");
  return positive.replace(/::?(?:hover|active|focus-visible|focus-within|focus|disabled|before|after)\b/g, "").trim();
}

/** Selector specificity as [ids, classes]. Attributes and pseudo-classes count as classes. */
export function specificity(selector: string): [number, number] {
  const flat = rewriteCalls(selector, ":where(", () => "")
    .replace(/\\:/g, "_")
    .replace(/:not\(|:is\(/g, "(");
  const ids = (flat.match(/#[\w-]+/g) ?? []).length;
  const classes =
    (flat.match(/\.[\w-]+/g) ?? []).length +
    (flat.match(/\[[^\]]*\]/g) ?? []).length +
    (flat.match(/(?<!:):[\w-]+/g) ?? []).length;
  return [ids, classes];
}
