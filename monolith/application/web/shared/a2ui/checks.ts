/**
 * The A2UI `checks` rule, as an adapter needs it.
 *
 * The catalog resolves each check's `condition` before a component renders, so
 * a component only reads booleans and validation results. This mirrors
 * `firstFailedCheck` from the library without importing its runtime: the
 * adapters that show checks must stay importable by the product gallery, which
 * must not pull the CopilotKit bundle into a product route.
 */
export type A2UICheckCondition =
  | boolean
  | {
      valid: boolean;
      message?: string;
      severity?: "error" | "warning" | "info";
      code?: string;
    };

export type A2UICheck = {
  condition?: A2UICheckCondition;
  message?: string;
};

export type A2UIChecks = readonly A2UICheck[] | undefined;

export type FailedA2UICheck = {
  message: string;
  severity: "error" | "warning" | "info";
  code?: string;
};

/**
 * The failed check to show, or `undefined` when every check passes: the first
 * error, else the first warning or info. A check whose condition is still
 * `undefined` passes; a `false` condition is an error.
 */
export function firstFailedCheck(checks: A2UIChecks): FailedA2UICheck | undefined {
  if (!checks?.length) return undefined;
  let fallback: FailedA2UICheck | undefined;
  for (const check of checks) {
    const condition = check.condition;
    if (condition === undefined) continue;
    const result =
      typeof condition === "boolean"
        ? condition
          ? undefined
          : { valid: false, severity: "error" as const }
        : condition;
    if (!result || result.valid) continue;
    const message = check.message ?? result.message;
    if (!message) continue;
    const failed: FailedA2UICheck = {
      message,
      severity: result.severity ?? "error",
      code: result.code,
    };
    if (failed.severity === "error") return failed;
    fallback ??= failed;
  }
  return fallback;
}
