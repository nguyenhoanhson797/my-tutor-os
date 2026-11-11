/**
 * The compiled shell context from the platform context endpoint
 * (`.domain-ui-plan/09-context-contract.md`).
 *
 * The server compiles modes, sections, labels and capabilities; the client
 * never derives a capability from a role name and never invents a nav row.
 * `unsupported` carries explicit negative facts the UI asserts absence against.
 */

export interface UiContextSection {
  key: string;
  label: string;
  href: string;
  population: string;
}

export interface UiContextMode {
  key: "learn" | "create" | "discover" | "operate" | (string & {});
  label: string;
  sections: UiContextSection[];
}

export interface UiAgentCapability {
  available: boolean;
  reason: string | null;
  states: string[];
}

export interface UiOrganizationCapability {
  library: boolean;
  assignments: boolean;
  report: boolean;
  manage: boolean;
}

export interface UiCatalogCapability {
  preview: boolean;
  review: string;
  report: boolean;
}

export interface UiContextCapabilities {
  learn: boolean;
  create: boolean;
  publish: boolean;
  discover: boolean;
  operate: boolean;
  agent: UiAgentCapability;
  organization: UiOrganizationCapability;
  catalog: UiCatalogCapability;
  commerce_available: boolean;
}

/**
 * Whether the server compiled authoring for this actor: the `create` mode is
 * present, or it is absent. Never derived from a role name.
 */
export function canAuthor(context: UiContextView | null): boolean {
  return context?.modes.some(mode => mode.key === "create") ?? false;
}

export interface UiContextView {
  schema_version: number;
  as_of: string;
  etag: string;
  ttl_seconds: number;
  actor: { user_id: string; display_name: string; email_verified: boolean; is_operator: boolean };
  tenant: { id: string; kind: string; name: string; role: string };
  memberships: { tenant_id: string; name: string; kind: string; role: string }[];
  capabilities: UiContextCapabilities;
  modes: UiContextMode[];
  labels: Record<string, { one: string; other: string }>;
  unsupported: { key: string; reason: string }[];
}
