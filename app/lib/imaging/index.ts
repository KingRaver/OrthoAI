import { getStorage } from '@/app/lib/memory';
import { createHash } from 'crypto';
import type {
  ImagingStudy,
  ImagingAnnotation,
  FindingTemplate,
  StudyComparison,
  StudyInput,
  AnnotationInput,
  StudySearchOptions,
  DicomMetadata,
  AnnotationData,
  AnnotationType
} from './types';

type DbStudyRow = {
  id: string;
  case_id: string | null;
  study_type: string;
  modality: string | null;
  body_part: string | null;
  laterality: 'left' | 'right' | 'bilateral' | null;
  study_date: string | null;
  description: string | null;
  file_path: string | null;
  dicom_metadata: string | null;
  findings: string | null;
  impression: string | null;
  created_at: string;
  updated_at: string;
};

type DbAnnotationRow = {
  id: string;
  study_id: string;
  annotation_type: string;
  label: string | null;
  data: string | null;
  created_at: string;
  updated_at: string;
};

type DbTemplateRow = {
  id: string;
  name: string;
  category: string | null;
  modality: string | null;
  body_part: string | null;
  template_text: string;
  variables: string | null;
  created_at: string;
};

type DbComparisonRow = {
  id: string;
  study_id_1: string;
  study_id_2: string;
  comparison_type: 'pre_post' | 'left_right' | 'serial' | null;
  notes: string | null;
  created_at: string;
};

const isAnnotationType = (value: string): value is AnnotationType =>
  value === 'length' ||
  value === 'angle' ||
  value === 'ellipse' ||
  value === 'rectangle' ||
  value === 'freehand' ||
  value === 'arrow' ||
  value === 'text' ||
  value === 'landmark';

function generateId(prefix: string): string {
  const hash = createHash('sha1');
  hash.update(`${prefix}-${Date.now()}-${Math.random()}`);
  return `${prefix}_${hash.digest('hex').slice(0, 16)}`;
}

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

/** Raised when a study, annotation or patient named in a request is not the user's (R1-53). It reads as "not found". */
export class ImagingNotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = 'ImagingNotFoundError';
  }
}

export class ImagingManager {
  // R1-53: every method takes the signed-in user first and sees only that user's studies.
  // A study, annotation or patient that belongs to someone else is treated like one that does not exist.

  private db = getStorage().getDatabase();

  // ============================================================
  // IMAGING STUDIES
  // ============================================================

  listStudies(userId: string, options: StudySearchOptions = {}): ImagingStudy[] {
    const limit = options.limit || 50;
    const conditions: string[] = ['owner_user_id = ?'];
    const params: Array<string | number> = [userId];

    if (options.case_id) {
      conditions.push('case_id = ?');
      params.push(options.case_id);
    }
    if (options.study_type) {
      conditions.push('study_type = ?');
      params.push(options.study_type);
    }
    if (options.modality) {
      conditions.push('modality = ?');
      params.push(options.modality);
    }
    if (options.body_part) {
      conditions.push('body_part = ?');
      params.push(options.body_part);
    }

    let sql = 'SELECT * FROM imaging_studies';
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY study_date DESC, created_at DESC LIMIT ?';
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as DbStudyRow[];
    return rows.map(row => this.mapStudy(row));
  }

  getStudy(userId: string, id: string): ImagingStudy | null {
    const row = this.db
      .prepare('SELECT * FROM imaging_studies WHERE id = ? AND owner_user_id = ?')
      .get(id, userId) as DbStudyRow | undefined;
    return row ? this.mapStudy(row) : null;
  }

  private assertOwnsPatient(userId: string, caseId: string | null | undefined): void {
    if (!caseId) return;
    const row = this.db
      .prepare('SELECT 1 AS ok FROM patient_cases WHERE id = ? AND owner_user_id = ?')
      .get(caseId, userId);
    if (!row) throw new ImagingNotFoundError('patient case');
  }

  createStudy(userId: string, input: StudyInput): ImagingStudy {
    this.assertOwnsPatient(userId, input.case_id);
    const id = generateId('study');
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO imaging_studies
      (id, case_id, study_type, modality, body_part, laterality, study_date,
       description, file_path, dicom_metadata, findings, impression, created_at, updated_at, owner_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.case_id || null,
      input.study_type,
      input.modality || null,
      input.body_part || null,
      input.laterality || null,
      input.study_date || null,
      input.description || null,
      input.file_path || null,
      stringify(input.dicom_metadata),
      input.findings || null,
      input.impression || null,
      now,
      now,
      userId
    );

    return this.getStudy(userId, id)!;
  }

  updateStudy(userId: string, id: string, updates: Partial<StudyInput>): ImagingStudy | null {
    const existing = this.getStudy(userId, id);
    if (!existing) return null;
    if (updates.case_id !== undefined) this.assertOwnsPatient(userId, updates.case_id);

    const stmt = this.db.prepare(`
      UPDATE imaging_studies SET
        case_id = ?,
        study_type = ?,
        modality = ?,
        body_part = ?,
        laterality = ?,
        study_date = ?,
        description = ?,
        file_path = ?,
        dicom_metadata = ?,
        findings = ?,
        impression = ?,
        updated_at = ?
      WHERE id = ? AND owner_user_id = ?
    `);

    stmt.run(
      updates.case_id !== undefined ? updates.case_id : existing.case_id,
      updates.study_type !== undefined ? updates.study_type : existing.study_type,
      updates.modality !== undefined ? updates.modality : existing.modality,
      updates.body_part !== undefined ? updates.body_part : existing.body_part,
      updates.laterality !== undefined ? updates.laterality : existing.laterality,
      updates.study_date !== undefined ? updates.study_date : existing.study_date,
      updates.description !== undefined ? updates.description : existing.description,
      updates.file_path !== undefined ? updates.file_path : existing.file_path,
      updates.dicom_metadata !== undefined
        ? stringify(updates.dicom_metadata)
        : stringify(existing.dicom_metadata),
      updates.findings !== undefined ? updates.findings : existing.findings,
      updates.impression !== undefined ? updates.impression : existing.impression,
      new Date().toISOString(),
      id,
      userId
    );

    return this.getStudy(userId, id);
  }

  deleteStudy(userId: string, id: string): boolean {
    const result = this.db.prepare('DELETE FROM imaging_studies WHERE id = ? AND owner_user_id = ?').run(id, userId);
    return result.changes > 0;
  }

  private mapStudy(row: DbStudyRow): ImagingStudy {
    return {
      id: row.id,
      case_id: row.case_id,
      study_type: row.study_type,
      modality: row.modality,
      body_part: row.body_part,
      laterality: row.laterality,
      study_date: row.study_date,
      description: row.description,
      file_path: row.file_path,
      dicom_metadata: parseJson<DicomMetadata>(row.dicom_metadata),
      findings: row.findings,
      impression: row.impression,
      created_at: row.created_at,
      updated_at: row.updated_at
    };
  }

  // ============================================================
  // ANNOTATIONS
  // ============================================================

  listAnnotations(userId: string, studyId: string): ImagingAnnotation[] {
    if (!this.getStudy(userId, studyId)) return [];
    const rows = this.db.prepare(
      'SELECT * FROM imaging_annotations WHERE study_id = ? ORDER BY created_at ASC'
    ).all(studyId) as DbAnnotationRow[];
    return rows.map(row => this.mapAnnotation(row));
  }

  getAnnotation(userId: string, id: string): ImagingAnnotation | null {
    const row = this.db
      .prepare(`
        SELECT a.* FROM imaging_annotations a
        JOIN imaging_studies s ON s.id = a.study_id
        WHERE a.id = ? AND s.owner_user_id = ?
      `)
      .get(id, userId) as DbAnnotationRow | undefined;
    return row ? this.mapAnnotation(row) : null;
  }

  createAnnotation(userId: string, input: AnnotationInput): ImagingAnnotation {
    if (!this.getStudy(userId, input.study_id)) throw new ImagingNotFoundError('study');
    const id = generateId('annot');
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO imaging_annotations
      (id, study_id, annotation_type, label, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.study_id,
      input.annotation_type,
      input.label || null,
      stringify(input.data),
      now,
      now
    );

    return this.getAnnotation(userId, id)!;
  }

  updateAnnotation(userId: string, id: string, updates: Partial<Omit<AnnotationInput, 'study_id'>>): ImagingAnnotation | null {
    const existing = this.getAnnotation(userId, id);
    if (!existing) return null;

    const stmt = this.db.prepare(`
      UPDATE imaging_annotations SET
        annotation_type = ?,
        label = ?,
        data = ?,
        updated_at = ?
      WHERE id = ?
    `);

    stmt.run(
      updates.annotation_type !== undefined ? updates.annotation_type : existing.annotation_type,
      updates.label !== undefined ? updates.label : existing.label,
      updates.data !== undefined ? stringify(updates.data) : stringify(existing.data),
      new Date().toISOString(),
      id
    );

    return this.getAnnotation(userId, id);
  }

  deleteAnnotation(userId: string, id: string): boolean {
    if (!this.getAnnotation(userId, id)) return false;
    const result = this.db.prepare('DELETE FROM imaging_annotations WHERE id = ?').run(id);
    return result.changes > 0;
  }

  private mapAnnotation(row: DbAnnotationRow): ImagingAnnotation {
    const annotationType: AnnotationType = isAnnotationType(row.annotation_type)
      ? row.annotation_type
      : 'text';
    return {
      id: row.id,
      study_id: row.study_id,
      annotation_type: annotationType,
      label: row.label,
      data: parseJson<AnnotationData>(row.data) || {},
      created_at: row.created_at,
      updated_at: row.updated_at
    };
  }

  // ============================================================
  // FINDING TEMPLATES
  // ============================================================

  listTemplates(options: { category?: string; modality?: string; body_part?: string } = {}): FindingTemplate[] {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (options.category) {
      conditions.push('category = ?');
      params.push(options.category);
    }
    if (options.modality) {
      conditions.push('modality = ?');
      params.push(options.modality);
    }
    if (options.body_part) {
      conditions.push('body_part = ?');
      params.push(options.body_part);
    }

    let sql = 'SELECT * FROM finding_templates';
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY name ASC';

    const rows = this.db.prepare(sql).all(...params) as DbTemplateRow[];
    return rows.map(row => this.mapTemplate(row));
  }

  getTemplate(id: string): FindingTemplate | null {
    const row = this.db.prepare('SELECT * FROM finding_templates WHERE id = ?').get(id) as DbTemplateRow | undefined;
    return row ? this.mapTemplate(row) : null;
  }

  applyTemplate(templateId: string, variables: Record<string, string>): string | null {
    const template = this.getTemplate(templateId);
    if (!template) return null;

    let result = template.template_text;
    for (const [key, value] of Object.entries(variables)) {
      result = result.replace(new RegExp(`\\{${key}\\}`, 'g'), value);
    }
    return result;
  }

  private mapTemplate(row: DbTemplateRow): FindingTemplate {
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      modality: row.modality,
      body_part: row.body_part,
      template_text: row.template_text,
      variables: parseJson<string[]>(row.variables) || [],
      created_at: row.created_at
    };
  }

  // ============================================================
  // STUDY COMPARISONS
  // ============================================================

  createComparison(userId: string, studyId1: string, studyId2: string, type?: 'pre_post' | 'left_right' | 'serial', notes?: string): StudyComparison {
    if (!this.getStudy(userId, studyId1) || !this.getStudy(userId, studyId2)) throw new ImagingNotFoundError('study');
    const id = generateId('comp');
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO study_comparisons
      (id, study_id_1, study_id_2, comparison_type, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    stmt.run(id, studyId1, studyId2, type || null, notes || null, now);

    return this.getComparison(userId, id)!;
  }

  getComparison(userId: string, id: string): StudyComparison | null {
    const row = this.db
      .prepare(`
        SELECT c.* FROM study_comparisons c
        JOIN imaging_studies s ON s.id = c.study_id_1
        WHERE c.id = ? AND s.owner_user_id = ?
      `)
      .get(id, userId) as DbComparisonRow | undefined;
    return row ? this.mapComparison(row) : null;
  }

  listComparisonsForStudy(userId: string, studyId: string): StudyComparison[] {
    if (!this.getStudy(userId, studyId)) return [];
    const rows = this.db.prepare(
      'SELECT * FROM study_comparisons WHERE study_id_1 = ? OR study_id_2 = ? ORDER BY created_at DESC'
    ).all(studyId, studyId) as DbComparisonRow[];
    return rows.map(row => this.mapComparison(row));
  }

  private mapComparison(row: DbComparisonRow): StudyComparison {
    return {
      id: row.id,
      study_id_1: row.study_id_1,
      study_id_2: row.study_id_2,
      comparison_type: row.comparison_type,
      notes: row.notes,
      created_at: row.created_at
    };
  }
}

let sharedImagingManager: ImagingManager | null = null;

export function getImagingManager(): ImagingManager {
  if (!sharedImagingManager) {
    sharedImagingManager = new ImagingManager();
  }
  return sharedImagingManager;
}
