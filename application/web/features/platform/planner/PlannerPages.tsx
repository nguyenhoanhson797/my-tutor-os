"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { loadSession, platformFetch } from "@/shared/api/platform";
import type { PageResult } from "@/shared/contracts/platform";
import type { Goal, Memory, Plan, Profile } from "./types";
import { parseAvailability, serializeAvailability, type AvailabilityRow } from "./availability";
import { Button, Card, EmptyState, Field, IconButton, PageContainer, PageHeader, buttonClass, fieldClass } from "@/shared/ui";
import { Input, InputNumber } from "@/shared/ui/antd";
import { Plus, Trash2 } from "lucide-react";

import { InlineAlert } from "@/shared/ui";
function PlanningNav() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const links = [
    { href: "/goals", label: t("Goals") },
    { href: "/plans", label: t("Plans") },
    { href: "/account/memory", label: t("What your agent knows") },
  ];
  return (
    <nav aria-label={t("Learning planning")} className="flex flex-wrap gap-2">
      {links.map(link => {
        const current = pathname === link.href;
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={current ? "page" : undefined}
            className={buttonClass({ variant: current ? "primary" : "secondary", size: "sm" })}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}

function Frame({ title, description, children, error }: { title: string; description: string; children: ReactNode; error: string }) {
  return (
    <PageContainer className="space-y-6">
      <PageHeader title={title} description={description} actions={<PlanningNav />} />
      {error && <InlineAlert appearance="surface" tone="danger" className="rounded-card bg-destructive-surface p-card text-destructive-soft-foreground">{error}</InlineAlert>}
      {children}
    </PageContainer>
  );
}

// An editor row carries a React key that stays with the row while its values change.
type EditableRow = AvailabilityRow & { key: number };
let lastRowKey = 0;
function editableRow(row: AvailabilityRow = { date: "", minutes: null }): EditableRow {
  lastRowKey += 1;
  return { ...row, key: lastRowKey };
}
/** Rows for the editor: the saved days, or one empty row when nothing is saved. */
function editableRows(rows: readonly AvailabilityRow[]): EditableRow[] {
  return (rows.length ? rows : [{ date: "", minutes: null }]).map(row => editableRow(row));
}

export function GoalsPage() {
  const { t } = useTranslation();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [enrollments, setEnrollments] = useState<{ id: string; course_id: string }[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [rows, setRows] = useState<EditableRow[]>(() => editableRows([]));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const message = (error: unknown) => error instanceof Error ? error.message : t("The request failed. Please retry.");
  useEffect(() => { let active = true; void loadSession().then(() => Promise.all([platformFetch<PageResult<Goal>>("/goals"), platformFetch<PageResult<{ id: string; course_id: string }>>("/enrollments"), platformFetch<Profile>("/learning-profile")])).then(([g, e, p]) => { if (active) { setGoals(g.items); setEnrollments(e.items); setProfile(p); setRows(editableRows(parseAvailability(p.availability))); } }).catch(e => { if (active) setError(message(e)); }); return () => { active = false; }; }, []);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try { const goal = await platformFetch<Goal>("/goals", { method: "POST", body: { title: form.get("title"), enrollment_id: form.get("enrollment"), target_date: form.get("target"), priority: Number(form.get("priority")) } }); setGoals([...goals, goal]); setNotice(t("Goal saved. A schedule will remain a proposal until you accept it.")); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const updateRow = (key: number, patch: Partial<AvailabilityRow>) => setRows(current => current.map(item => item.key === key ? { ...item, ...patch } : item));
  const removeRow = (key: number) => setRows(current => current.filter(item => item.key !== key));
  async function saveAvailability(event: FormEvent) {
    event.preventDefault(); if (!profile) return;
    if (rows.some(row => Boolean(row.date) !== (row.minutes !== null))) { setError(t("Enter both a date and minutes for each day, or remove the row.")); return; }
    setBusy(true); setError("");
    try { const days = serializeAvailability(rows); const result = await platformFetch<Profile>("/learning-profile", { method: "PUT", revision: profile.revision, body: { availability: days, preferences: profile.preferences } }); setProfile(result); setRows(editableRows(parseAvailability(result.availability))); setNotice(t("Availability saved.")); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function propose(goal: Goal) { setBusy(true); setError(""); try { await platformFetch<Plan>(`/goals/${goal.id}/proposals`, { method: "POST", body: { availability: [] } }); setNotice(t("Proposal created. Open Plans to review its rationale and accept or edit it.")); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  async function editGoal(goal: Goal, form: HTMLFormElement) { setBusy(true); setError(""); const data = new FormData(form); try { const result = await platformFetch<Goal>(`/goals/${goal.id}`, { method: "PATCH", revision: goal.revision, body: { title: data.get("title"), target_date: data.get("target"), priority: Number(data.get("priority")) } }); setGoals(goals.map(x => x.id === result.id ? result : x)); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  return (
    <Frame
      title={t("Your learning goals")}
      description={t("Choose a pinned course, a target date and the time you want to make available. Your plan is built from your dates and available time.")}
      error={error}
    >
      {notice && <p role="status" className="rounded-card bg-brand-soft p-card">{notice}</p>}
      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-panel">
          <form onSubmit={create} className="space-y-4">
            <h2 className="text-xl font-strong">{t("Add a goal")}</h2>
            <Field label={t("Goal title")}>
              <Input required name="title" maxLength={500} />
            </Field>
            <Field label={t("Enrolled course")}>
              <select required name="enrollment" className={fieldClass("md")}>
                <option value="">{t("Select enrollment")}</option>
                {enrollments.map(x => <option key={x.id} value={x.id}>{t("Course {{id}}", { id: x.course_id })}</option>)}
              </select>
            </Field>
            <Field label={t("Target date")}>
              <input required name="target" type="date" className={fieldClass("md")} />
            </Field>
            <Field label={t("Priority (1 highest)")}>
              <Input name="priority" type="number" min={1} max={5} defaultValue={1} />
            </Field>
            <Button htmlType="submit" disabled={busy || !enrollments.length}>{t("Save goal")}</Button>
            {!enrollments.length && (
              <p>
                {t("Enroll in a course in")} <Link href="/learn/today" className="underline">{t("your library")}</Link> {t("first.")}
              </p>
            )}
          </form>
        </Card>
        <Card className="p-panel">
          <form onSubmit={saveAvailability} className="space-y-4">
            <h2 className="text-xl font-strong">{t("Your availability")}</h2>
            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-label text-foreground">{t("Available days")}</legend>
              {rows.map((row, index) => (
                <div key={row.key} className="flex flex-wrap items-end gap-3">
                  <Field label={t("Date")} className="min-w-0 flex-1">
                    <input type="date" value={row.date} onChange={e => updateRow(row.key, { date: e.target.value })} className={fieldClass("md")} />
                  </Field>
                  <Field label={t("Minutes")} className="w-field-narrow">
                    <InputNumber min={1} max={1440} step={5} precision={0} value={row.minutes} onChange={value => updateRow(row.key, { minutes: typeof value === "number" ? value : null })} className="w-full" />
                  </Field>
                  <IconButton label={t("Remove day {{index}}", { index: index + 1 })} icon={<Trash2 className="h-4 w-4" aria-hidden="true" />} onClick={() => removeRow(row.key)} />
                </div>
              ))}
            </fieldset>
            <Button type="button" variant="secondary" icon={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setRows(current => [...current, editableRow()])} disabled={busy}>{t("Add day")}</Button>
            <p className="text-sm text-muted-foreground">{t("Each day has a fixed capacity. Lessons may split across days. Missing duration estimates use 25 minutes and are disclosed.")}</p>
            <Button htmlType="submit" disabled={busy || !profile}>{t("Save availability")}</Button>
          </form>
        </Card>
      </div>
      <section className="space-y-4">
        <h2 className="text-xl font-strong">{t("Saved goals")}</h2>
        {!goals.length && <EmptyState compact title={t("No saved goals yet")} description={t("Goals you create appear here.")} />}
        {goals.map(goal => (
          <Card key={goal.id} className="p-panel">
            <form onSubmit={e => { e.preventDefault(); void editGoal(goal, e.currentTarget); }} className="grid gap-3 md:grid-cols-4">
              <Field label={t("Title")}>
                <Input name="title" required defaultValue={goal.title} />
              </Field>
              <Field label={t("Target")}>
                <input type="date" name="target" required defaultValue={goal.target_date} className={fieldClass("md")} />
              </Field>
              <Field label={t("Priority")}>
                <Input type="number" name="priority" min={1} max={5} defaultValue={goal.priority} />
              </Field>
              <Button htmlType="submit" disabled={busy}>{t("Save changes")}</Button>
            </form>
            <Button className="mt-4" variant="secondary" onClick={() => void propose(goal)} disabled={busy}>{t("Propose schedule")}</Button>
          </Card>
        ))}
      </section>
    </Frame>
  );
}

export function PlansPage() {
  const { t } = useTranslation();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const message = (error: unknown) => error instanceof Error ? error.message : t("The request failed. Please retry.");
  useEffect(() => { let active = true; void loadSession().then(() => platformFetch<PageResult<Plan>>("/plans")).then(result => { if (active) setPlans(result.items); }).catch(e => { if (active) setError(message(e)); }); return () => { active = false; }; }, []);
  const replace = (plan: Plan) => setPlans(current => current.map(x => x.id === plan.id ? plan : x));
  async function accept(plan: Plan) { setBusy(true); setError(""); try { replace(await platformFetch<Plan>(`/plans/${plan.id}/accept`, { method: "POST", revision: plan.revision, idempotencyKey: `accept-${plan.id}-${plan.revision}` })); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  async function edit(plan: Plan, index: number, form: HTMLFormElement) { setBusy(true); setError(""); const data = new FormData(form); const action = data.get("action"); try { replace(await platformFetch<Plan>(`/plans/${plan.id}`, { method: "PATCH", revision: plan.revision, body: { item_index: index, action, ...(action === "skip" ? {} : { date: data.get("date"), minutes: Number(data.get("minutes")) }) } })); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  return (
    <Frame
      title={t("Plans you control")}
      description={t("Proposals never change your schedule automatically. Review the assumptions, then accept or make an explicit change.")}
      error={error}
    >
      {!plans.length && (
        <p>
          {t("No proposals yet.")} <Link className="underline" href="/goals">{t("Create a goal and propose a schedule.")}</Link>
        </p>
      )}
      {plans.map(plan => (
        <Card key={plan.id} className="space-y-4 p-panel">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-strong">{plan.state === "proposed" ? t("Proposed schedule") : t("Accepted schedule")}</h2>
            <span className="rounded-full bg-brand-soft px-3 py-1">{t("Revision {{revision}}", { revision: plan.revision })}</span>
          </div>
          <p>{plan.schedule.rationale}</p>
          {!plan.schedule.personalization && <p>{t("Personalization is off. Optional evidence-based reviews are excluded.")}</p>}
          {plan.schedule.assumptions.length > 0 && (
            <details>
              <summary>{t("Assumptions")}</summary>
              <ul className="list-disc pl-6">{plan.schedule.assumptions.map(x => <li key={x}>{x}</li>)}</ul>
            </details>
          )}
          {plan.schedule.unscheduled.map(x => (
            <p key={x.lesson_id} className="text-warning">{t("Unscheduled lesson {{lesson}}: {{reason}}", { lesson: x.lesson_id, reason: x.reason })}</p>
          ))}
          {plan.schedule.items.map((item, index) => (
            <article key={`${item.lesson_id}-${index}`} className="rounded-card border border-border p-card">
              <h3 className="font-strong">{t("{{title}} · {{date}} · {{minutes}} min · {{status}}", { title: item.title, date: item.date, minutes: item.minutes, status: item.status })}</h3>
              <p className="my-2 text-sm text-muted-foreground">{item.rationale}</p>
              <form onSubmit={e => { e.preventDefault(); void edit(plan, index, e.currentTarget); }} className="flex flex-wrap items-end gap-3">
                <Field label={t("Action")}>
                  <select name="action" className={fieldClass("md")}>
                    <option value="reschedule">{t("Reschedule")}</option>
                    <option value="snooze">{t("Snooze")}</option>
                    <option value="edit">{t("Edit")}</option>
                    <option value="skip">{t("Skip")}</option>
                  </select>
                </Field>
                <Field label={t("Date")}>
                  <input type="date" name="date" defaultValue={item.date} className={fieldClass("md")} />
                </Field>
                <Field label={t("Minutes")}>
                  <Input type="number" name="minutes" min={1} max={1440} defaultValue={item.minutes} />
                </Field>
                <Button htmlType="submit" disabled={busy}>{t("Apply change")}</Button>
              </form>
            </article>
          ))}
          {plan.state === "proposed" && <Button onClick={() => void accept(plan)} disabled={busy}>{t("Accept this proposal")}</Button>}
        </Card>
      ))}
    </Frame>
  );
}
