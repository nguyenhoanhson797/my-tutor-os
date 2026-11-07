"use client";

import Link from "next/link";
import { useState } from "react";
import { platformFetch } from "../api";
import { usePlatformSession } from "../identity/SessionProvider";
import type { PageResult } from "../contracts";
import styles from "./sharing.module.css";

interface LibraryRelease { id: string; title: string; release_number: number }
interface Assignment { id: string; release_id: string; title: string; due_at: string | null }

export function OrganizationWorkspace() {
  const { session } = usePlatformSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("learner");
  const [token, setToken] = useState("");
  const [releaseId, setReleaseId] = useState("");
  const [learnerId, setLearnerId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [groupName, setGroupName] = useState("");
  const [library, setLibrary] = useState<LibraryRelease[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const organization = session?.tenant?.kind === "organization";
  const membership = session?.memberships.find(item => item.tenant_id === session.tenant?.id);
  const manager = organization && ["owner", "admin"].includes(membership?.role ?? "");
  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Organization request failed."); } finally { setBusy(false); }
  }
  async function load() {
    const [courses, assigned] = await Promise.all([platformFetch<PageResult<LibraryRelease>>("/organizations/library"), platformFetch<PageResult<Assignment>>("/organizations/assignments")]);
    setLibrary(courses.items); setAssignments(assigned.items);
  }
  return <div className={styles.page}>
    <header className={styles.header}><div><p className={styles.eyebrow}>Organization workspace</p><h1>{organization ? session?.tenant?.name : "Learn together. Keep boundaries clear."}</h1><p className={styles.muted}>Organization libraries and assignments never expose private learner notes, reflections or memory.</p></div><Link className={styles.link} href="/course-packages">Sharing & course packages</Link></header>
    {error && <p role="alert" className={styles.error}>{error}</p>}{notice && <p role="status" className={styles.notice}>{notice}</p>}
    <div className={styles.grid}>
      <section className={styles.card}><h2>Create an organization</h2><p className={styles.muted}>You become its owner. Your current workspace does not change automatically.</p><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<{ id: string; name: string }>("/organizations", { method: "POST", body: { name } }); setNotice(`Created ${result.name}. Open Workspaces to refresh memberships and select the organization.`); }); }}><label>Organization name<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label><button disabled={busy}>Create organization</button><Link href="/workspaces">Choose active workspace</Link></form></section>
      <section className={styles.card}><h2>Accept an invitation</h2><p className={styles.muted}>Invitations are tied to your verified email address and expire after seven days.</p><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch("/organizations/invitations/accept", { method: "POST", body: { token } }); setToken(""); setNotice("Invitation accepted. Open Workspaces to select the organization."); }); }}><label>Invitation token<input required value={token} onChange={event => setToken(event.target.value)} autoComplete="off" /></label><button disabled={busy}>Accept invitation</button></form></section>
    </div>
    {organization ? <>
      <section className={styles.card}><div className={styles.header}><h2>Library & your assignments</h2><button className={styles.secondary} disabled={busy} onClick={() => void run(load)}>Refresh library</button></div><div className={styles.grid}><div><h3>Organization library</h3>{library.length ? <ul className={styles.list}>{library.map(course => <li key={course.id} className={styles.row}><div><strong>{course.title}</strong><p className={styles.muted}>Release {course.release_number}</p></div><Link href={`/learn?release_id=${encodeURIComponent(course.id)}`}>Open learning library</Link></li>)}</ul> : <p className={styles.muted}>Refresh to see releases you can still access.</p>}</div><div><h3>Assigned to you</h3>{assignments.length ? <ul className={styles.list}>{assignments.map(item => <li key={item.id} className={styles.row}><div><strong>{item.title}</strong><p className={styles.muted}>{item.due_at ? `Due ${new Date(item.due_at).toLocaleDateString()}` : "No due date"}</p></div><Link href={`/learn?release_id=${encodeURIComponent(item.release_id)}`}>Open learning library</Link></li>)}</ul> : <p className={styles.muted}>Your private learning progress stays in Learn.</p>}</div></div></section>
      {manager && <div className={styles.grid}>
        <section className={styles.card}><h2>Invite a member</h2><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<{ token: string; expires_at: string }>("/organizations/invitations", { method: "POST", body: { email, role } }); setNotice(`Invitation token: ${result.token}. Send it securely to ${email}. Expires ${new Date(result.expires_at).toLocaleDateString()}.`); }); }}><label>Email<input type="email" required value={email} onChange={event => setEmail(event.target.value)} /></label><label>Scoped role<select value={role} onChange={event => setRole(event.target.value)}><option value="learner">Learner</option><option value="viewer">Viewer</option><option value="creator">Creator</option>{membership?.role === "owner" && <option value="admin">Admin</option>}</select></label><button disabled={busy}>Create invitation</button></form></section>
        <section className={styles.card}><h2>Curate & assign</h2><p className={styles.muted}>Adding a release to the library does not grant access. The source owner must grant the organization or learner access first.</p><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch("/organizations/library", { method: "POST", body: { release_id: releaseId } }); await load(); setNotice("Added authorized release to the library."); }); }}><label>Release ID<input required value={releaseId} onChange={event => setReleaseId(event.target.value)} /></label><button disabled={busy}>Add to library</button></form><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch("/organizations/assignments", { method: "POST", body: { release_id: releaseId, learner_id: learnerId } }); setNotice("Assigned release. The learner must retain source access."); }); }}><label>Learner account ID<input required value={learnerId} onChange={event => setLearnerId(event.target.value)} /></label><button disabled={busy || !releaseId}>Assign release</button></form></section>
        <section className={styles.card}><h2>Groups</h2><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<{ id: string }>("/organizations/groups", { method: "POST", body: { name: groupName } }); setGroupId(result.id); setNotice(`Created group ${result.id}. Use this ID for group-scoped course grants.`); }); }}><label>Group name<input required value={groupName} onChange={event => setGroupName(event.target.value)} /></label><button disabled={busy}>Create group</button></form><form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { await platformFetch(`/organizations/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`, { method: "PUT" }); setNotice("Active organization member added to group."); }); }}><label>Group ID<input required value={groupId} onChange={event => setGroupId(event.target.value)} /></label><label>Member account ID<input required value={memberId} onChange={event => setMemberId(event.target.value)} /></label><button disabled={busy}>Add group member</button><button className={styles.secondary} type="button" disabled={busy || !groupId || !memberId} onClick={() => void run(async () => { await platformFetch(`/organizations/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`, { method: "DELETE" }); setNotice("Removed group access."); })}>Remove group member</button></form></section>
        <section className={styles.card}><h2>Revoke membership</h2><p className={styles.muted}>Revocation removes organization and group access. Owners cannot be removed here. Admins cannot remove other admins.</p><form className={styles.form} onSubmit={event => { event.preventDefault(); if (!window.confirm("Revoke this member’s organization access?")) return; void run(async () => { await platformFetch(`/organizations/members/${encodeURIComponent(memberId)}`, { method: "DELETE" }); setNotice("Membership revoked."); }); }}><label>Member account ID<input required value={memberId} onChange={event => setMemberId(event.target.value)} /></label><button className={styles.secondary} disabled={busy}>Revoke membership</button></form></section>
      </div>}
    </> : <p className={styles.notice}>Select an organization in Workspaces to manage its library and members.</p>}
  </div>;
}
