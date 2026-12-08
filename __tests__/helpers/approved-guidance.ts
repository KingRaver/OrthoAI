import { searchGuidanceReviews, saveGuidanceApproval } from '@/app/lib/learning/guidance';
import { getStorage } from '@/app/lib/memory';

export function approveFixtureGuidance(id: string, title: string, sentences: readonly string[]) {
  getStorage().getDatabase().prepare(`
    INSERT INTO knowledge_evidence (id, source_key, external_id, title, abstract_text)
    VALUES (?, 'pubmed', ?, ?, ?)
  `).run(id, id, title, sentences.join(' '));
  const article = searchGuidanceReviews(id).find(candidate => candidate.id === id);
  if (!article) throw new Error('Expected to find the test article.');
  return saveGuidanceApproval(id, article.revision, article.sentences.map((_sentence, index) => index), 'fixture-operator');
}
