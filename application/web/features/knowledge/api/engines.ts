import { apiFetch, apiUrl } from "@/lib/api";

export type EmbeddingModelSelection = { profile_id: string; model_id: string };

export type EmbeddingUsage = EmbeddingModelSelection & {
  name: string;
  workspace_name: string;
};

// The only knowledge-base transport the product settings surface still uses:
// which collections reference an embedding model, so the delete/disable
// warning can name them. The rest of the upstream knowledge client was
// unreachable and has been removed.
export async function getEmbeddingUsage(): Promise<EmbeddingUsage[]> {
  const res = await apiFetch(apiUrl("/api/knowledge-bases/embedding-usage"), {
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "Failed to load embedding model usage";
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      /* the body was not JSON; keep the fallback */
    }
    throw new Error(detail);
  }
  return (await res.json()).knowledge_bases;
}
