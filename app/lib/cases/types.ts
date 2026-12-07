export interface PatientCase {
  id: string;
  title: string;
  status: 'active' | 'closed';
  demographics: Record<string, unknown> | null;
  history: string | null;
  complaints: string | null;
  imaging: Record<string, unknown> | null;
  labs: Record<string, unknown> | null;
  medications: string | null;
  allergies: string | null;
  tags: string[];
  /** The operator marked this patient as invented (a recreated or mock case). Real unless marked (D27). */
  made_up: boolean;
  /** Out of learning: the patient's corrections are not read and do not count (D18). On by default for real patients. */
  exclude_from_learning: boolean;
  created_at: string;
  updated_at: string;
}

export interface CaseEvent {
  id: string;
  case_id: string;
  event_type: string;
  summary: string | null;
  details: Record<string, unknown> | null;
  occurred_at: string | null;
  created_at: string;
}

export interface CaseConversationLink {
  case_id: string;
  conversation_id: string;
  created_at: string;
}
