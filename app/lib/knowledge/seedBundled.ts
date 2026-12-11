// R02-M6: load the reference items and guideline templates that ship with the app.
// Safe to run at every start: it only adds what is missing, and never overwrites an edited item.

import { initializeStorage } from '@/app/lib/memory';
import { getClinicalKnowledgeBase } from './clinicalKnowledgeBase';

export async function seedBundledKnowledge(): Promise<{ referencesAdded: number; guidelinesAdded: number }> {
  await initializeStorage();
  const knowledge = getClinicalKnowledgeBase();
  const references = knowledge.seedReferenceItems(false, { keepExisting: true });
  const guidelines = await knowledge.seedGuidelineTemplates();
  return { referencesAdded: references.inserted, guidelinesAdded: guidelines.ingested };
}
