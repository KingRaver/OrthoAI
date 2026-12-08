'use client';

// R1-45 (D10, D16): the lessons screen. Each lesson with its checks and how many patients support it (a count, never names).
// Approve, edit, reject, undo. Answers flagged by a "not helpful" vote are listed so a correction can be written from one.
// The autonomy level is shown, not set here: only the operator sets it, outside the app.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import SessionBadge from '@/components/SessionBadge';
import GuidanceReview from './GuidanceReview';

interface Check { checkName: string; passed: boolean; detailCode: string | null }
interface Audit { action: string; actor: string; reasonCode: string | null }
interface DriftCheck { outcome: 'passed' | 'failed' | 'skipped'; reason: string }
interface Lesson {
  id: string;
  status: 'pending' | 'active' | 'retired';
  kind: string;
  origin: string;
  bodyArea: string;
  subspecialty: string;
  situation: string;
  advice: string;
  reason: string;
  checks: Check[];
  driftChecks: DriftCheck[];
  audit: Audit[];
  citations: Array<{ id: string; url: string | null }>;
  supportingPatients: number | null;
}
interface Flagged { id: string; mode: string; modelUsed: string | null; createdAt: string }
interface Payload {
  pending: Lesson[];
  active: Lesson[];
  retired: Lesson[];
  flaggedAnswers: Flagged[];
  autonomy: { real: number; rehearsal: number };
  canManageGuidance: boolean;
  withheldForGuidance: number;
}

const LEVELS = ['0: you approve every lesson', '1: lessons that touch no warnings or treatment choices start on their own', '2: every lesson that passes starts on its own'];

export default function LessonsPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; situation: string; advice: string; reason: string } | null>(null);
  const [approving, setApproving] = useState<string | null>(null);

  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch('/api/lessons')
      .then(response => response.json())
      .then((body: Payload) => {
        if (alive) setData(body);
      })
      .catch(() => {
        if (alive) setMessage('The lessons could not be loaded.');
      });
    return () => {
      alive = false;
    };
  }, [reloads]);

  async function act(action: string, lessonId: string, extra: Record<string, string> = {}) {
    setMessage(null);
    if (action === 'approve') setApproving(lessonId);
    try {
      const response = await fetch('/api/lessons', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, lessonId, ...extra }) });
      const body = await response.json();
      if (!response.ok) setMessage(body.layer ? `The edit did not pass the checks (${body.layer}: ${body.code}).` : body.error || 'That did not work.');
      else if (action === 'edit') setEditing(null);
    } catch {
      setMessage('The lesson request could not be completed.');
    } finally {
      if (action === 'approve') setApproving(null);
      setReloads(count => count + 1);
    }
  }

  const card = (lesson: Lesson, buttons: React.ReactNode) => (
    <li key={lesson.id} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-semibold text-slate-500">
        {lesson.bodyArea} · {lesson.subspecialty} · {lesson.kind}
        {lesson.supportingPatients !== null ? ` · ${lesson.supportingPatients} supporting patients` : ` · from ${lesson.origin}`}
      </div>
      {editing?.id === lesson.id ? (
        <div className="mt-2 grid gap-2">
          {(['situation', 'advice', 'reason'] as const).map(field => (
            <label key={field} className="text-xs font-semibold text-slate-600">
              {field}
              <textarea className="mt-1 w-full rounded border border-slate-300 p-2 text-sm font-normal" rows={2} value={editing[field]} onChange={event => setEditing({ ...editing, [field]: event.target.value })} />
            </label>
          ))}
          <div className="flex gap-2">
            <button className="rounded bg-teal-600 px-3 py-1 text-sm text-white" onClick={() => act('edit', lesson.id, { situation: editing.situation, advice: editing.advice, reason: editing.reason })}>Save and check again</button>
            <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <dl className="mt-2 space-y-1 text-sm text-slate-800">
          <div><dt className="inline font-semibold">When: </dt><dd className="inline">{lesson.situation}</dd></div>
          <div><dt className="inline font-semibold">Check: </dt><dd className="inline">{lesson.advice}</dd></div>
          <div><dt className="inline font-semibold">Because: </dt><dd className="inline">{lesson.reason}</dd></div>
        </dl>
      )}
      {lesson.citations.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
          <span>Citations</span>
          {lesson.citations.map(({ id, url }, index) => url
            ? <a key={`${id}-${index}`} className="text-teal-800 underline" href={url} target="_blank" rel="noreferrer">{id}</a>
            : <span key={`${id}-${index}`}>{id}</span>)}
        </p>
      )}
      <ul className="mt-2 flex flex-wrap gap-2 text-xs">
        {lesson.checks.map((check, index) => (
          <li key={index} className={`rounded px-2 py-0.5 ${check.passed ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
            {check.checkName}: {check.passed ? 'passed' : 'failed'}{check.detailCode ? ` (${check.detailCode})` : ''}
          </li>
        ))}
        {lesson.driftChecks.slice(-1).map(check => (
          <li key="drift" className={`rounded px-2 py-0.5 ${check.outcome === 'passed' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
            Drift check {check.outcome} ({check.reason.replaceAll('_', ' ')}).
          </li>
        ))}
        {lesson.audit.length > 0 && <li className="text-slate-500">last: {lesson.audit[lesson.audit.length - 1].action.replace(/_/g, ' ')} by {lesson.audit[lesson.audit.length - 1].actor}</li>}
      </ul>
      <div className="mt-3 flex gap-2">{buttons}</div>
    </li>
  );

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-50 via-cyan-50/30 to-slate-50">
      <div className="mx-auto max-w-5xl px-8 py-6">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-xl font-bold text-slate-800">Lessons</h1>
          <div className="flex items-center gap-4">
            <SessionBadge />
            <Link href="/" className="text-sm text-teal-700 hover:underline">Back to chat</Link>
          </div>
        </div>
        {message && <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}
        {!data ? <p className="text-sm text-slate-500">Loading…</p> : (
          <div className="grid gap-8">
            <p className="text-xs text-slate-600">
              Rehearsal approval level {LEVELS[data.autonomy.rehearsal]}. Learning uses recreated cases. The approval level is set outside the app.
            </p>
            {data.canManageGuidance && <GuidanceReview onSaved={() => setReloads(count => count + 1)} />}
            {data.withheldForGuidance > 0 && <p className="text-sm text-slate-700">Lessons withheld pending approved guidance ({data.withheldForGuidance}).</p>}
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-600">Waiting for you ({data.pending.length})</h2>
              <ul className="grid gap-3">
                {data.pending.length === 0 && <li className="text-sm text-slate-500">Nothing is waiting.</li>}
                {data.pending.map(lesson => card(lesson, <>
                  <button className="rounded bg-teal-600 px-3 py-1 text-sm text-white disabled:opacity-60" disabled={approving !== null} onClick={() => act('approve', lesson.id)}>
                    {approving === lesson.id ? 'Checking drift…' : 'Approve'}
                  </button>
                  <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setEditing({ id: lesson.id, situation: lesson.situation, advice: lesson.advice, reason: lesson.reason })}>Edit</button>
                  <button className="rounded border border-red-300 px-3 py-1 text-sm text-red-700" onClick={() => act('reject', lesson.id)}>Reject</button>
                </>))}
              </ul>
            </section>
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-600">In use ({data.active.length})</h2>
              <ul className="grid gap-3">
                {data.active.length === 0 && <li className="text-sm text-slate-500">No lesson is in use.</li>}
                {data.active.map(lesson => card(lesson, <button className="rounded border border-red-300 px-3 py-1 text-sm text-red-700" onClick={() => act('undo', lesson.id)}>Undo (takes effect on the next question)</button>))}
              </ul>
            </section>
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-600">Answers flagged by a &ldquo;not helpful&rdquo; vote ({data.flaggedAnswers.length})</h2>
              <p className="mb-2 text-xs text-slate-500">A flag is not a lesson and changes no setting. Write a correction from one on the patient&apos;s page.</p>
              <ul className="text-sm text-slate-700">
                {data.flaggedAnswers.map(flag => <li key={flag.id}>{new Date(flag.createdAt).toLocaleString()} · {flag.mode} · {flag.modelUsed ?? 'unknown model'}</li>)}
              </ul>
            </section>
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-600">Recently retired ({data.retired.length})</h2>
              <ul className="grid gap-3">{data.retired.map(lesson => card(lesson, null))}</ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
