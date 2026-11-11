"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { platformFetch } from "@/shared/api/platform";
import { usePlatformSession } from "../identity/SessionProvider";
import type { PageResult } from "@/shared/contracts/platform";
import { Button, Card, Field, InlineAlert, PageContainer, PageHeader, buttonClass } from "@/shared/ui";
import { Input, Select } from "@/shared/ui/antd";
import { IdSelect, useReleaseOptions } from "./IdSelect";

interface LibraryRelease { id: string; title: string; release_number: number }
interface Assignment { id: string; release_id: string; title: string; due_at: string | null }

export function OrganizationWorkspace() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("learner");
  const [token, setToken] = useState("");
  const [releaseId, setReleaseId] = useState("");
  const [learnerId, setLearnerId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [groupName, setGroupName] = useState("");
  const [name, setName] = useState("");
  const [library, setLibrary] = useState<LibraryRelease[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const organization = session?.tenant?.kind === "organization";
  const membership = session?.memberships.find(item => item.tenant_id === session.tenant?.id);
  const manager = organization && ["owner", "admin"].includes(membership?.role ?? "");
  const releases = useReleaseOptions(manager);
  const roleOptions = [
    { value: "learner", label: "Learner" },
    { value: "viewer", label: "Viewer" },
    { value: "creator", label: "Creator" },
    ...(membership?.role === "owner" ? [{ value: "admin", label: "Admin" }] : []),
  ];
  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Organization request failed."); } finally { setBusy(false); }
  }
  async function load() {
    const [courses, assigned] = await Promise.all([platformFetch<PageResult<LibraryRelease>>("/organizations/library"), platformFetch<PageResult<Assignment>>("/organizations/assignments")]);
    setLibrary(courses.items); setAssignments(assigned.items);
  }
  return (
    <PageContainer className="space-y-6">
      <PageHeader
        eyebrow={t("Organization workspace")}
        title={organization ? session?.tenant?.name : t("Learn together. Keep boundaries clear.")}
        description={t("Organization libraries and assignments never expose private learner notes, reflections or memory.")}
        actions={<Link href="/course-packages" className={buttonClass({ variant: "secondary", size: "md" })}>Sharing & course packages</Link>}
      />
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-card-lg">
          <h2 className="text-xl font-heading text-foreground">Create an organization</h2>
          <p className="text-sm leading-6 text-muted-foreground">You become its owner. Your current workspace does not change automatically.</p>
          <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<{ id: string; name: string }>("/organizations", { method: "POST", body: { name } }); setNotice(`Created ${result.name}. Open Workspaces to refresh memberships and select the organization.`); }); }}>
            <Field label="Organization name" className="w-full">
              <Input required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button htmlType="submit" disabled={busy}>Create organization</Button>
              <Link className="font-label text-brand-text underline" href="/workspaces">Choose active workspace</Link>
            </div>
          </form>
        </Card>
        <Card className="space-y-4 p-card-lg">
          <h2 className="text-xl font-heading text-foreground">Accept an invitation</h2>
          <p className="text-sm leading-6 text-muted-foreground">Invitations are tied to your verified email address and expire after seven days.</p>
          <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch("/organizations/invitations/accept", { method: "POST", body: { token } }); setToken(""); setNotice("Invitation accepted. Open Workspaces to select the organization."); }); }}>
            <Field label="Invitation token" className="w-full">
              <Input required value={token} onChange={event => setToken(event.target.value)} autoComplete="off" />
            </Field>
            <Button htmlType="submit" disabled={busy}>Accept invitation</Button>
          </form>
        </Card>
      </div>
      {organization ? <>
        <Card className="space-y-4 p-card-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-heading text-foreground">Library & your assignments</h2>
            <Button variant="secondary" disabled={busy} onClick={() => void run(load)}>Refresh library</Button>
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <div>
              <h3 className="font-heading text-foreground">Organization library</h3>
              {library.length ? (
                <ul className="grid gap-3">
                  {library.map(course => (
                    <li key={course.id} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                      <div className="min-w-0 break-words">
                        <strong>{course.title}</strong>
                        <p className="text-sm text-muted-foreground">Release {course.release_number}</p>
                      </div>
                      <Link className={buttonClass({ variant: "secondary", size: "sm" })} href={`/learn?release_id=${encodeURIComponent(course.id)}`}>Open learning library</Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">Refresh to see releases you can still access.</p>}
            </div>
            <div>
              <h3 className="font-heading text-foreground">Assigned to you</h3>
              {assignments.length ? (
                <ul className="grid gap-3">
                  {assignments.map(item => (
                    <li key={item.id} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                      <div className="min-w-0 break-words">
                        <strong>{item.title}</strong>
                        <p className="text-sm text-muted-foreground">{item.due_at ? `Due ${new Date(item.due_at).toLocaleDateString()}` : "No due date"}</p>
                      </div>
                      <Link className={buttonClass({ variant: "secondary", size: "sm" })} href={`/learn?release_id=${encodeURIComponent(item.release_id)}`}>Open learning library</Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">Your private learning progress stays in Learn.</p>}
            </div>
          </div>
        </Card>
        {manager && <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-4 p-card-lg">
            <h2 className="text-xl font-heading text-foreground">Invite a member</h2>
            <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<{ token: string; expires_at: string }>("/organizations/invitations", { method: "POST", body: { email, role } }); setNotice(`Invitation token: ${result.token}. Send it securely to ${email}. Expires ${new Date(result.expires_at).toLocaleDateString()}.`); }); }}>
              <Field label="Email" className="w-full">
                <Input type="email" required value={email} onChange={event => setEmail(event.target.value)} />
              </Field>
              <Field label="Scoped role" className="w-full">
                <Select value={role} onChange={(value: string) => setRole(value)} options={roleOptions} className="w-full" />
              </Field>
              <Button htmlType="submit" disabled={busy}>Create invitation</Button>
            </form>
          </Card>
          <Card className="space-y-4 p-card-lg">
            <h2 className="text-xl font-heading text-foreground">Curate & assign</h2>
            <p className="text-sm leading-6 text-muted-foreground">Adding a release to the library does not grant access. The source owner must grant the organization or learner access first.</p>
            <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch("/organizations/library", { method: "POST", body: { release_id: releaseId } }); await load(); setNotice("Added authorized release to the library."); }); }}>
              <IdSelect kind="release" label="Release ID" className="w-full" value={releaseId} onChange={setReleaseId} picker={releases} />
              <Button htmlType="submit" disabled={busy || releases.status !== "ready" || !releaseId}>Add to library</Button>
            </form>
            <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch("/organizations/assignments", { method: "POST", body: { release_id: releaseId, learner_id: learnerId } }); setNotice("Assigned release. The learner must retain source access."); }); }}>
              <Field label="Learner account ID" className="w-full">
                <Input required value={learnerId} onChange={event => setLearnerId(event.target.value)} />
              </Field>
              <Button htmlType="submit" disabled={busy || !releaseId}>Assign release</Button>
            </form>
          </Card>
          <Card className="space-y-4 p-card-lg">
            <h2 className="text-xl font-heading text-foreground">Groups</h2>
            <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<{ id: string }>("/organizations/groups", { method: "POST", body: { name: groupName } }); setGroupId(result.id); setNotice(`Created group ${result.id}. Use this ID for group-scoped course grants.`); }); }}>
              <Field label="Group name" className="w-full">
                <Input required value={groupName} onChange={event => setGroupName(event.target.value)} />
              </Field>
              <Button htmlType="submit" disabled={busy}>Create group</Button>
            </form>
            <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch(`/organizations/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`, { method: "PUT" }); setNotice("Active organization member added to group."); }); }}>
              <Field label="Group ID" className="w-full">
                <Input required value={groupId} onChange={event => setGroupId(event.target.value)} />
              </Field>
              <Field label="Member account ID" className="w-full">
                <Input required value={memberId} onChange={event => setMemberId(event.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-3">
                <Button htmlType="submit" disabled={busy}>Add group member</Button>
                <Button variant="secondary" disabled={busy || !groupId || !memberId} onClick={() => void run(async () => { await platformFetch(`/organizations/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`, { method: "DELETE" }); setNotice("Removed group access."); })}>Remove group member</Button>
              </div>
            </form>
          </Card>
          <Card className="space-y-4 p-card-lg">
            <h2 className="text-xl font-heading text-foreground">Revoke membership</h2>
            <p className="text-sm leading-6 text-muted-foreground">Revocation removes organization and group access. Owners cannot be removed here. Admins cannot remove other admins.</p>
            <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); if (!window.confirm("Revoke this member’s organization access?")) return; void run(async () => { await platformFetch(`/organizations/members/${encodeURIComponent(memberId)}`, { method: "DELETE" }); setNotice("Membership revoked."); }); }}>
              <Field label="Member account ID" className="w-full">
                <Input required value={memberId} onChange={event => setMemberId(event.target.value)} />
              </Field>
              <Button variant="secondary" htmlType="submit" disabled={busy}>Revoke membership</Button>
            </form>
          </Card>
        </div>}
      </> : <InlineAlert tone="info">Select an organization in Workspaces to manage its library and members.</InlineAlert>}
    </PageContainer>
  );
}
