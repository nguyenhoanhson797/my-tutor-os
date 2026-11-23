export interface Goal { id: string; title: string; enrollment_id: string; target_date: string; priority: number; revision: number }
export interface PlanItem { lesson_id: string; title: string; date: string; minutes: number; kind: "lesson" | "review"; status: "scheduled" | "snoozed" | "skipped"; rationale: string }
export interface Plan { id: string; goal_id: string; revision: number; state: "proposed" | "accepted"; schedule: { items: PlanItem[]; assumptions: string[]; unscheduled: { lesson_id: string; reason: string }[]; rationale: string; personalization: boolean } }
export interface Profile { revision: number; availability: { date: string; minutes: number }[]; preferences: Record<string, string> }
export interface Memory { id: string; text: string; category: "preference" | "user_fact" | "temporary"; revision: number; confidence: number; user_confirmed: boolean; provenance: Record<string, unknown>; updated_at: string }
