import { MYTUTOROS_A2UI_CATALOG_ID } from "../names";

/**
 * The ```a2ui fences of a chat reply, split from the prose around them.
 *
 * The library's markdown transport parses the same fences, but the chat has to
 * decide two things before it hands a fence over: whether every component name
 * is in `mytutoros/ui@1`, and whether a fence is complete. So this module
 * mirrors the fence rules from `@copilotkit/core`'s markdown parser (column-0
 * fences, 3+ backticks or tildes, first info token exactly `a2ui`, a closer of
 * the same character) and keeps the raw block byte-for-byte for the renderer
 * and for the code-block fallback.
 *
 * It is deliberately not a second validator. It checks only what decides the
 * fallback; the server (`ui.render`) validates every operation against the
 * exported catalog, and the library validates again before applying one. A name
 * this module does not know is never handed to the renderer, which is the
 * threat review's "an omitted name is never drawn, whatever the stored turn
 * says".
 */

/** One assistant reply, as the chat's surface boundary receives it. */
export interface ChatSurfaceMessage {
  id: string;
  content: string;
}

/** Why a fence is drawn as its code block instead of a surface. */
export type ChatFenceRefusal =
  | "malformed"
  | "unknown-component"
  | "foreign-catalog"
  | "target";

export interface ChatFenceSegment {
  kind: "a2ui";
  /** The fence's position among the message's a2ui fences; the library's index. */
  index: number;
  /** The full block, backticks included: what the renderer and fallback show. */
  raw: string;
  /** False when the fence is drawn as a code block. */
  renderable: boolean;
  refusal?: ChatFenceRefusal;
  /** Every component name the fence asks for, in source order. */
  names: string[];
}

export type ChatSegment = { kind: "text"; text: string } | ChatFenceSegment;

const A2UI_LANGUAGE = "a2ui";
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
const TARGET_TOKEN = /^target=(.+)$/;
const OPERATION_KEYS = [
  "createSurface",
  "updateComponents",
  "updateDataModel",
  "deleteSurface",
  "callRendererFunction",
] as const;

/** The message id one fence is synced and rendered under. */
export function chatFenceMessageId(messageId: string, index: number): string {
  return `${messageId}#a2ui-${index}`;
}

/**
 * The fence opener, as the library's markdown parser sees it: column 0, 3+
 * backticks or tildes, first info token exactly `a2ui`.
 *
 * It is deliberately looser than `splitChatFences` — it does not look for the
 * closer or validate the operations — because the boundary uses it only to
 * decide whether the renderer could be needed. A false positive costs one
 * download; a false negative would hide a surface.
 */
const FENCE_OPEN_LINE = /^(?:`{3,}|~{3,})a2ui(?:[ \t]|$)/m;

/** True when a reply could carry an a2ui fence. */
export function hasChatFence(content: string): boolean {
  return FENCE_OPEN_LINE.test(content);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function operationOf(record: Record<string, unknown>): (typeof OPERATION_KEYS)[number] | null {
  const kinds = OPERATION_KEYS.filter(key => key in record);
  return kinds.length === 1 ? kinds[0] : null;
}

/** Component names in one component array, including inline children. */
function namesIn(nodes: unknown, names: string[]): boolean {
  if (!Array.isArray(nodes)) return false;
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.component !== "string" || !node.component) return false;
    names.push(node.component);
    for (const key of ["children", "child"] as const) {
      const children = node[key];
      if (children === undefined) continue;
      const list = Array.isArray(children) ? children : [children];
      for (const child of list) {
        // A child that is a string is a component id, not a name to check.
        if (typeof child === "string") continue;
        if (!namesIn([child], names)) return false;
      }
    }
  }
  return true;
}

interface FenceOperations {
  names: string[];
  catalogId?: string;
}

/**
 * Reads the operations of a fence body. `null` means the block is not a set of
 * A2UI operations we can prove safe: a bad line, a missing component name, or
 * no operation at all.
 */
function readFenceOperations(body: string): FenceOperations | null {
  const names: string[] = [];
  let catalogId: string | undefined;
  let sawOperation = false;
  let sawSurfaceOperation = false;

  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let operation: unknown;
    try {
      operation = JSON.parse(trimmed);
    } catch {
      return null;
    }
    if (!isRecord(operation)) return null;
    const kind = operationOf(operation);
    if (!kind) return null;
    sawOperation = true;
    if (kind === "callRendererFunction") continue;
    sawSurfaceOperation = true;

    const payload = operation[kind];
    if (!isRecord(payload)) return null;
    if (kind === "createSurface" && typeof payload.catalogId === "string") {
      catalogId = payload.catalogId;
    }
    if (kind !== "createSurface" && kind !== "updateComponents") continue;
    const components = payload.components;
    if (components === undefined) continue;
    if (!namesIn(components, names)) return null;
  }

  if (!sawOperation || !sawSurfaceOperation) return null;
  return { catalogId, names };
}

function refusalFor(operations: FenceOperations, isCatalogName: (name: string) => boolean): ChatFenceRefusal | undefined {
  if (operations.catalogId !== undefined && operations.catalogId !== MYTUTOROS_A2UI_CATALOG_ID) {
    return "foreign-catalog";
  }
  if (!operations.names.every(isCatalogName)) return "unknown-component";
  return undefined;
}

function isCloser(line: string, fence: { char: string; length: number }): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fence.length) return false;
  for (const char of trimmed) if (char !== fence.char) return false;
  return true;
}

interface OpenFence {
  char: string;
  length: number;
  bodyStart: number;
  openerStart: number;
  index: number;
  target?: string;
}

/**
 * Splits one reply into prose and a2ui fences, in source order.
 *
 * A fence that is still open (the closing line has not arrived) stays prose:
 * while a reply streams, the learner sees the text it wrote, not half a
 * surface. Every closed fence gets its operations checked; a fence whose names
 * are not all in the catalog is `renderable: false` and the chat draws its
 * code block instead.
 */
export function splitChatFences(
  content: string,
  isCatalogName: (name: string) => boolean,
): ChatSegment[] {
  const segments: ChatSegment[] = [];
  let proseStart = 0;
  let fence: OpenFence | null = null;
  let a2uiIndex = 0;

  const pushProse = (end: number) => {
    if (end > proseStart) segments.push({ kind: "text", text: content.slice(proseStart, end) });
  };

  const pushFence = (open: OpenFence, bodyEnd: number, rawEnd: number) => {
    const body = content.slice(open.bodyStart, Math.max(open.bodyStart, bodyEnd));
    const operations = readFenceOperations(body);
    const refusal =
      open.target !== undefined
        ? "target"
        : operations === null
          ? "malformed"
          : refusalFor(operations, isCatalogName);
    segments.push({
      kind: "a2ui",
      index: open.index,
      raw: content.slice(open.openerStart, rawEnd),
      renderable: refusal === undefined,
      ...(refusal ? { refusal } : {}),
      names: operations?.names ?? [],
    });
  };

  let lineStart = 0;
  while (lineStart <= content.length) {
    const newline = content.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? content.length : newline;
    const hasCR = lineEnd > lineStart && content[lineEnd - 1] === "\r";
    const line = content.slice(lineStart, hasCR ? lineEnd - 1 : lineEnd);

    if (fence) {
      if (isCloser(line, fence)) {
        if (fence.index >= 0) {
          pushProse(fence.openerStart);
          pushFence(fence, lineStart, hasCR ? lineEnd - 1 : lineEnd);
          proseStart = lineEnd;
        }
        fence = null;
      }
    } else {
      const open = FENCE_OPEN.exec(line);
      if (open) {
        const marker = open[1] ?? "";
        const info = open[2] ?? "";
        const char = marker.charAt(0);
        // A backtick fence cannot carry a backtick in its info string.
        if (!(char === "`" && info.includes("`"))) {
          const [language = "", ...tokens] = info.trim().split(/\s+/);
          const isA2UI = language === A2UI_LANGUAGE;
          const target = isA2UI
            ? tokens.map(token => TARGET_TOKEN.exec(token)?.[1]).find(Boolean)
            : undefined;
          fence = {
            char,
            length: marker.length,
            bodyStart: newline < 0 ? content.length : lineEnd + 1,
            openerStart: lineStart,
            // A fence of another language is tracked only so an `a2ui` marker
            // inside it is not mistaken for a surface.
            index: isA2UI ? a2uiIndex++ : -1,
            ...(target ? { target } : {}),
          };
        }
      }
    }

    if (newline < 0) break;
    lineStart = newline + 1;
  }

  // An open a2ui fence is not a surface yet: it stays in the prose it was cut from.
  pushProse(content.length);
  return segments;
}

/** Every closed, catalog-safe fence in the displayed replies, in order. */
export function collectChatFences(
  messages: readonly ChatSurfaceMessage[],
  isCatalogName: (name: string) => boolean,
): ChatSurfaceMessage[] {
  return messages.flatMap(message =>
    splitChatFences(message.content, isCatalogName)
      .filter(
        (segment): segment is ChatFenceSegment =>
          segment.kind === "a2ui" && segment.renderable,
      )
      .map(segment => ({
        id: chatFenceMessageId(message.id, segment.index),
        content: segment.raw,
      })),
  );
}
