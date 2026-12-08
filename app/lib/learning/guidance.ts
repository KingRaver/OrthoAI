import { createHash, randomUUID } from 'node:crypto';
import { getStorage } from '@/app/lib/memory';
import { guidanceSentences, sourceSupport } from '@/app/lib/lessons/sourceSupport';
import type { PrivacyInput, PrivacyVerdict } from '@/app/lib/lessons/validator';

interface EvidenceRow {
  id: string;
  title: string;
  abstract_text: string | null;
  url: string | null;
  content_hash: string | null;
  sentence_indices: string | null;
  revision: string | null;
}

export interface GuidanceReview {
  id: string;
  title: string;
  url: string | null;
  revision: string;
  sentences: string[];
  approved: number[];
}

const db = () => getStorage().getDatabase();
const fields = `e.id, e.title, e.abstract_text, e.url, a.content_hash, a.sentence_indices, a.revision`;
const from = `FROM knowledge_evidence e LEFT JOIN lesson_guidance_approvals a ON a.evidence_id = e.id`;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Include the sentence format version so existing approvals cannot move to different sentences if segmentation changes.
const contentHash = (row: EvidenceRow) => hash([1, row.title, row.abstract_text, row.url]);

function approvedIndices(row: EvidenceRow, sentences: readonly string[]): number[] {
  if (!row.sentence_indices || row.content_hash !== contentHash(row)) return [];
  const indices: unknown = JSON.parse(row.sentence_indices);
  return Array.isArray(indices) && indices.every(index => Number.isInteger(index) && index >= 0 && index < sentences.length)
    ? indices as number[]
    : [];
}

function approvedExcerpts(row: EvidenceRow): string[] {
  const sentences = guidanceSentences(row.abstract_text ?? '');
  return approvedIndices(row, sentences).map(index => sentences[index]);
}

function publicUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function review(row: EvidenceRow): GuidanceReview {
  const sentences = guidanceSentences(row.abstract_text ?? '');
  return {
    id: row.id,
    title: row.title,
    url: publicUrl(row.url),
    revision: hash([contentHash(row), row.revision]),
    sentences,
    approved: approvedIndices(row, sentences),
  };
}

export function searchGuidanceReviews(query: string): GuidanceReview[] {
  const rows = db().prepare(`
    SELECT ${fields} ${from}
    WHERE (
      (? = '' AND a.evidence_id IS NOT NULL)
      OR (? <> '' AND (e.id = ? OR e.external_id = ? OR instr(lower(e.title), lower(?)) > 0))
    )
    ORDER BY (e.id = ? OR e.external_id = ?) DESC, a.updated_at DESC, e.evidence_score DESC, e.id LIMIT 15
  `).all(query, query, query, query, query, query, query) as EvidenceRow[];
  return rows.map(review);
}

export class GuidanceRefusal extends Error {
  constructor(public readonly status: 400 | 404 | 409, message: string) {
    super(message);
  }
}

/** Approve the exact cached sentences selected by the operator. An empty selection withdraws the approval. */
export function saveGuidanceApproval(id: string, revision: string, indices: readonly number[], userId: string): GuidanceReview {
  const database = db();
  return database.transaction(() => {
    const row = database.prepare(`SELECT ${fields} ${from} WHERE e.id = ?`).get(id) as EvidenceRow | undefined;
    if (!row) throw new GuidanceRefusal(404, 'The article is unavailable.');
    const current = review(row);
    if (revision !== current.revision) throw new GuidanceRefusal(409, 'The article or its approvals changed. Search again to review the current version.');
    if (indices.some(index => !Number.isInteger(index) || index < 0 || index >= current.sentences.length)) {
      throw new GuidanceRefusal(400, 'Select sentences from the current article.');
    }
    const selected = [...new Set(indices)].sort((a, b) => a - b);
    const next = randomUUID();
    database.prepare(`
      INSERT INTO lesson_guidance_approvals (evidence_id, content_hash, sentence_indices, revision, approved_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(evidence_id) DO UPDATE SET
        content_hash = excluded.content_hash, sentence_indices = excluded.sentence_indices,
        revision = excluded.revision, approved_by = excluded.approved_by, updated_at = excluded.updated_at
    `).run(id, contentHash(row), JSON.stringify(selected), next, userId, new Date().toISOString());
    return { ...current, revision: hash([contentHash(row), next]), approved: selected };
  }).immediate();
}

export function listApprovedGuidance(): Array<{ id: string; guidance: string[] }> {
  const rows = db().prepare(`SELECT ${fields} ${from} WHERE a.evidence_id IS NOT NULL ORDER BY e.evidence_score DESC, e.id`).all() as EvidenceRow[];
  return rows.flatMap(row => {
    const guidance = approvedExcerpts(row);
    return guidance.length ? [{ id: row.id, guidance }] : [];
  });
}

/** Fetch active excerpts for only the citations named by the draft. */
export function checkApprovedGuidance(draft: PrivacyInput, sources: readonly string[]): PrivacyVerdict {
  const query = db().prepare(`SELECT ${fields} ${from} WHERE e.id = ?`);
  const excerpts: string[] = [];
  if (sources.length === 0) return { ok: false, layer: 'L4c', code: 'guidance_missing' };
  for (const id of new Set(sources)) {
    const row = query.get(id) as EvidenceRow | undefined;
    const approved = row ? approvedExcerpts(row) : [];
    if (!approved.length) return { ok: false, layer: 'L4c', code: 'guidance_missing' };
    excerpts.push(...approved);
  }
  return sourceSupport(excerpts, 'phrases')(draft)
    ? { ok: true }
    : { ok: false, layer: 'L4c', code: 'unsupported_claim' };
}

export function lessonCitationLinks(sources: readonly string[]): Array<{ id: string; url: string | null }> {
  const lookup = db().prepare('SELECT url FROM knowledge_evidence WHERE id = ?');
  return sources.map(id => {
    const row = lookup.get(id) as { url: string | null } | undefined;
    return { id, url: publicUrl(row?.url ?? null) };
  });
}
