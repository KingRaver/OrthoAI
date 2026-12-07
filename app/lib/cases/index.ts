import { getStorage } from '@/app/lib/memory';
import type { PatientCase, CaseEvent, CaseConversationLink } from './types';
import { createHash } from 'crypto';

export interface CaseCreateInput {
  title: string;
  status?: 'active' | 'closed';
  demographics?: Record<string, unknown> | null;
  history?: string | null;
  complaints?: string | null;
  imaging?: Record<string, unknown> | null;
  labs?: Record<string, unknown> | null;
  medications?: string | null;
  allergies?: string | null;
  tags?: string[];
  /** Mark the patient as invented. Real unless marked (D27). */
  made_up?: boolean;
  /** Default: excluded for a real patient, included for a made-up one (D18). */
  exclude_from_learning?: boolean;
}

export type CaseUpdateInput = Partial<CaseCreateInput>;

export interface CaseEventInput {
  event_type: string;
  summary?: string | null;
  details?: Record<string, unknown> | null;
  occurred_at?: string | null;
}

type DbCaseRow = {
  id: string;
  title: string;
  status: string;
  demographics: string | null;
  history: string | null;
  complaints: string | null;
  imaging: string | null;
  labs: string | null;
  medications: string | null;
  allergies: string | null;
  tags: string | null;
  made_up: number;
  exclude_from_learning: number;
  created_at: string;
  updated_at: string;
};

type DbEventRow = {
  id: string;
  case_id: string;
  event_type: string;
  summary: string | null;
  details: string | null;
  occurred_at: string | null;
  created_at: string;
};

type DbConversationRow = {
  case_id: string;
  conversation_id: string;
  created_at: string;
};

function stringify(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
}

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function generateId(prefix: string): string {
  const hash = createHash('sha1');
  hash.update(`${prefix}-${Date.now()}-${Math.random()}`);
  return `${prefix}_${hash.digest('hex').slice(0, 16)}`;
}

export type CaseLinkErrorCode = 'case_not_found' | 'conversation_not_found' | 'conflict';

/** Raised when a conversation cannot be linked to a patient (R1-05). */
export class CaseLinkError extends Error {
  constructor(public readonly code: CaseLinkErrorCode, message: string) {
    super(message);
    this.name = 'CaseLinkError';
  }

  get status(): 404 | 409 {
    return this.code === 'conflict' ? 409 : 404;
  }
}

export class CaseManager {
  // Read on every use so a closed and reopened database is never held stale.
  private get db() {
    return getStorage().getDatabase();
  }

  // R1-53: every method takes the signed-in user first and sees only that user's patients.
  // A patient that belongs to someone else is treated exactly like one that does not exist.

  listCases(userId: string, limit = 50, offset = 0): PatientCase[] {
    const stmt = this.db.prepare(`
      SELECT * FROM patient_cases
      WHERE owner_user_id = ?
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(userId, limit, offset) as DbCaseRow[];
    return rows.map(row => this.mapCase(row));
  }

  createCase(userId: string, input: CaseCreateInput): PatientCase {
    const id = generateId('case');
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO patient_cases
      (id, title, status, demographics, history, complaints, imaging, labs, medications, allergies, tags, made_up, exclude_from_learning, created_at, updated_at, owner_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const madeUp = input.made_up === true;
    // D18: a real patient is out of learning by default; a made-up one is in.
    const excluded = input.exclude_from_learning ?? !madeUp;

    stmt.run(
      id,
      input.title,
      input.status || 'active',
      stringify(input.demographics),
      input.history || null,
      input.complaints || null,
      stringify(input.imaging),
      stringify(input.labs),
      input.medications || null,
      input.allergies || null,
      stringify(input.tags || []),
      madeUp ? 1 : 0,
      excluded ? 1 : 0,
      now,
      now,
      userId
    );

    return this.getCase(userId, id)!;
  }

  getCase(userId: string, caseId: string): PatientCase | null {
    const stmt = this.db.prepare(`SELECT * FROM patient_cases WHERE id = ? AND owner_user_id = ?`);
    const row = stmt.get(caseId, userId) as DbCaseRow | undefined;
    if (!row) return null;
    return this.mapCase(row);
  }

  updateCase(userId: string, caseId: string, updates: CaseUpdateInput): PatientCase | null {
    const existing = this.getCase(userId, caseId);
    if (!existing) return null;

    const next = {
      ...existing,
      ...updates,
      tags: updates.tags ?? existing.tags,
      demographics: updates.demographics ?? existing.demographics,
      imaging: updates.imaging ?? existing.imaging,
      labs: updates.labs ?? existing.labs,
    };

    const stmt = this.db.prepare(`
      UPDATE patient_cases
      SET title = ?,
          status = ?,
          demographics = ?,
          history = ?,
          complaints = ?,
          imaging = ?,
          labs = ?,
          medications = ?,
          allergies = ?,
          tags = ?,
          made_up = ?,
          exclude_from_learning = ?,
          updated_at = ?
      WHERE id = ? AND owner_user_id = ?
    `);

    stmt.run(
      next.title,
      next.status,
      stringify(next.demographics),
      next.history || null,
      next.complaints || null,
      stringify(next.imaging),
      stringify(next.labs),
      next.medications || null,
      next.allergies || null,
      stringify(next.tags || []),
      next.made_up ? 1 : 0,
      next.exclude_from_learning ? 1 : 0,
      new Date().toISOString(),
      caseId,
      userId
    );

    return this.getCase(userId, caseId);
  }

  deleteCase(userId: string, caseId: string): boolean {
    const stmt = this.db.prepare(`DELETE FROM patient_cases WHERE id = ? AND owner_user_id = ?`);
    const result = stmt.run(caseId, userId);
    return result.changes > 0;
  }

  listEvents(userId: string, caseId: string): CaseEvent[] {
    if (!this.getCase(userId, caseId)) return [];
    const stmt = this.db.prepare(`
      SELECT * FROM case_events
      WHERE case_id = ?
      ORDER BY occurred_at ASC, created_at ASC
    `);
    const rows = stmt.all(caseId) as DbEventRow[];
    return rows.map(row => this.mapEvent(row));
  }

  addEvent(userId: string, caseId: string, input: CaseEventInput): CaseEvent {
    if (!this.getCase(userId, caseId)) throw new CaseLinkError('case_not_found', `Patient case not found: ${caseId}`);
    const id = generateId('event');
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO case_events
      (id, case_id, event_type, summary, details, occurred_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      caseId,
      input.event_type,
      input.summary || null,
      stringify(input.details),
      input.occurred_at || null,
      now
    );

    return this.getEvent(userId, id)!;
  }

  getEvent(userId: string, eventId: string): CaseEvent | null {
    const stmt = this.db.prepare(`
      SELECT e.* FROM case_events e
      JOIN patient_cases c ON c.id = e.case_id
      WHERE e.id = ? AND c.owner_user_id = ?
    `);
    const row = stmt.get(eventId, userId) as DbEventRow | undefined;
    if (!row) return null;
    return this.mapEvent(row);
  }

  /**
   * Link a conversation to a patient. An unowned conversation gets this patient
   * as owner. Throws CaseLinkError: 404 if either is missing, 409 if another
   * patient already owns the conversation.
   */
  linkConversation(userId: string, caseId: string, conversationId: string): CaseConversationLink {
    const outcome = getStorage().claimConversation(caseId, conversationId, userId);
    if (outcome === 'case_not_found') {
      throw new CaseLinkError('case_not_found', `Patient case not found: ${caseId}`);
    }
    if (outcome === 'conversation_not_found') {
      throw new CaseLinkError('conversation_not_found', `Conversation not found: ${conversationId}`);
    }
    if (outcome === 'conflict') {
      throw new CaseLinkError(
        'conflict',
        'This conversation already belongs to another patient and cannot be linked.'
      );
    }
    const row = this.db.prepare(`
      SELECT * FROM case_conversations
      WHERE case_id = ? AND conversation_id = ?
    `).get(caseId, conversationId) as DbConversationRow;

    return {
      case_id: row.case_id,
      conversation_id: row.conversation_id,
      created_at: row.created_at
    };
  }

  listLinkedConversations(userId: string, caseId: string): CaseConversationLink[] {
    if (!this.getCase(userId, caseId)) return [];
    const stmt = this.db.prepare(`
      SELECT * FROM case_conversations
      WHERE case_id = ?
      ORDER BY created_at DESC
    `);
    const rows = stmt.all(caseId) as DbConversationRow[];
    return rows.map(row => ({
      case_id: row.case_id,
      conversation_id: row.conversation_id,
      created_at: row.created_at
    }));
  }

  exportSummary(userId: string, caseId: string): string | null {
    const patientCase = this.getCase(userId, caseId);
    if (!patientCase) return null;
    const events = this.listEvents(userId, caseId);

    const lines = [
      `Case: ${patientCase.title}`,
      `Status: ${patientCase.status}`,
      `Created: ${patientCase.created_at}`,
      `Updated: ${patientCase.updated_at}`,
      ''
    ];

    if (patientCase.demographics) {
      lines.push(`Demographics: ${JSON.stringify(patientCase.demographics)}`);
    }
    if (patientCase.complaints) {
      lines.push(`Chief Complaint: ${patientCase.complaints}`);
    }
    if (patientCase.history) {
      lines.push(`History: ${patientCase.history}`);
    }
    if (patientCase.imaging) {
      lines.push(`Imaging: ${JSON.stringify(patientCase.imaging)}`);
    }
    if (patientCase.labs) {
      lines.push(`Labs: ${JSON.stringify(patientCase.labs)}`);
    }
    if (patientCase.medications) {
      lines.push(`Medications: ${patientCase.medications}`);
    }
    if (patientCase.allergies) {
      lines.push(`Allergies: ${patientCase.allergies}`);
    }
    if (patientCase.tags.length > 0) {
      lines.push(`Tags: ${patientCase.tags.join(', ')}`);
    }

    if (events.length > 0) {
      lines.push('', 'Timeline:');
      events.forEach(event => {
        const when = event.occurred_at || event.created_at;
        lines.push(`- ${when} [${event.event_type}] ${event.summary || ''}`.trim());
      });
    }

    return lines.join('\n');
  }

  private mapCase(row: DbCaseRow): PatientCase {
    return {
      id: row.id,
      title: row.title,
      status: row.status === 'closed' ? 'closed' : 'active',
      demographics: parseJson<Record<string, unknown>>(row.demographics),
      history: row.history,
      complaints: row.complaints,
      imaging: parseJson<Record<string, unknown>>(row.imaging),
      labs: parseJson<Record<string, unknown>>(row.labs),
      medications: row.medications,
      allergies: row.allergies,
      tags: parseJson<string[]>(row.tags) || [],
      made_up: row.made_up === 1,
      exclude_from_learning: row.exclude_from_learning !== 0,
      created_at: row.created_at,
      updated_at: row.updated_at
    };
  }

  private mapEvent(row: DbEventRow): CaseEvent {
    return {
      id: row.id,
      case_id: row.case_id,
      event_type: row.event_type,
      summary: row.summary,
      details: parseJson<Record<string, unknown>>(row.details),
      occurred_at: row.occurred_at,
      created_at: row.created_at
    };
  }
}

let sharedCaseManager: CaseManager | null = null;

export function getCaseManager(): CaseManager {
  if (!sharedCaseManager) {
    sharedCaseManager = new CaseManager();
  }
  return sharedCaseManager;
}
