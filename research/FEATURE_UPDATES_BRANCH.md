# `feature/updates` Branch Record

Type: research
Status: complete
Last verified: 2026-12-01 at `2e049a0`

A description of the work that existed only on the local `feature/updates` branch. The operator has decided to delete the branch and not to keep its code. This record keeps the information about it; it is not a copy of the code. After deletion, the branch's commit IDs may stop resolving.

## Identity

| Item | Value |
|---|---|
| Tip | `2e049a0f19eaf775d577ee5314f0e7fe4cab96f7`, 2026-02-12, "first REVIEW_01.md test" |
| Earlier unpushed commit | `4f7deaaec9f6c9a4f3c6c82502bde322f7e37828`, 2026-02-08, "Update README with comprehensive implementation status and chunking fixes" |
| Fork point | `f915d1b`, 2026-02-08, merge of PR #3 |
| `main` compared against | `96d3f04` |
| Copy on GitHub | `origin/feature/updates` stops at `f915d1b` |
| Trial merge into `main` | 27 conflicts |

- `4f7deaa` changed 2 files (+359 −192): a README rewrite, and chunk metadata storing an empty string instead of null for the language.
- `2e049a0` changed 58 files (+7,582 −3,115).
- Net of both: 58 files, +7,937 −3,303.
- The GitHub copy of the branch is fully contained in `main`'s history. Deleting it removes no content from GitHub.

## How this record was made

The complete diff `f915d1b..2e049a0` (12,483 lines, 458,322 bytes, SHA-256 `c19bfa29e3846fb5aaa9cfaf794a07fb650b12e579d462c5846720d4c25082af`) was read from line 1 to line 12,483, along with both commit messages and the six README lines that the second commit rewrote. Nothing on the branch was run. Unchanged parts of modified files, and `main`'s newer versions of the same features, were not read in full.

---

## Fixes that `main` lacks

[REVIEW_02](../audits/REVIEW_02.md) H1 lists these as missing. Progress on them belongs to that review, not to this record.

| Patch | What the branch did |
|---|---|
| P02 | In `/api/llm`, added `conversationId` (the current conversation ID) to the workflow branch's JSON response |
| P03 | In the same branch, changed the fourth argument of `saveMessage` from the model string to an object with `model_used` set to the model |
| P05 | In `/api/analytics`, reduced the strategy list to `workflow` only |
| P08 | In `components/Chat.tsx`, removed the streaming response parser, the `StreamMetadata` type and its guard, leaving only the JSON response path |
| P11 | In `app/lib/dl-codegen/index.ts`, required `ENABLE_DL_CODEGEN=true` for `getInstance()`, `predict()` and `train()`, and made `getInstance()` return one shared instance |
| P10 (partly done on `main`) | Replaced the toolbar, mode voting and voice docs with short current versions |

> **Update 2026-12-07.** `main` now has each of these, written separately from the branch: P02 (R1-08), P03 (R1-14) and P05 (R1-24) in `1757fc9`; P08 (R1-29, streaming built rather than removed) in `f9f637d`; P11 (R1-34) in `f91c93e`. P10 is finished by R1-36. See [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md#review_01-patch-status). The table above stays as recorded.

## Other changes that `main` lacks

These are not among the five fixes above. Whether `main` needs them was not tested.

| Area | Branch behavior | `main` at `96d3f04` |
|---|---|---|
| Chroma collection setup (`rag/retrieval.ts`) | Checks whether the collection exists, then keeps, rebuilds or creates it | Different logic |
| Chunk metadata (same file) | `chunk_language` is an empty string when unknown | Null when unknown |
| Maximum LLM timeout | 120 minutes | 20 minutes |
| Connection settings (`instrumentation.ts`) | 5-minute connect timeout; keep-alive equal to the request timeout | Connect capped at 30 seconds; keep-alive capped at 10 minutes |

The branch's other fixes (dynamic route signatures, mode interaction logging, the `treatment-decision` mode in analytics, dashboard wording, the `scripts/legacy` type-check exclusion, and the BioGPT to Meditron rename) have counterparts on `main`.

> **Correction 2026-12-07 (R1-36).** That sentence overstates what `main` had. When `main` was checked on 2026-12-02 (`f6ae4dd`, tests F4 and F15 in [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md)), two of the fixes it names were only partly there:
> - **Mode interaction logging (P04).** On `main`, saving a vote for a mode interaction whose record was missing changed no rows and reported nothing, so the vote was lost. The branch had a create-or-update version; `main` did not.
> - **Dashboard wording (P06).** On `main`, the Strategy tab was blank when there was no data, and the sentence "Enable adaptive mode", which names a mode that does not exist, remained.
>
> Both were fixed on `main` later, by different code: R1-21 and R1-26 in [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md), landed in `1757fc9` (PR #54, 2026-12-05).

---

## Feature: clinical decision support

- **Files:** `app/lib/decision-support/index.ts` (1,769 lines) and `types.ts` (174), `components/ClinicalDecisionSupportPanel.tsx` (793), `app/api/cases/[id]/decision-support/route.ts`
- **Method:** rules only, no model calls. Builds one lowercase text from the case and its events, then scores conditions by substring matches. Shows the top five with likelihoods proportional to score; falls back to a generic condition if the top one is under 20%.
- **Screen** (on the case detail page), four tabs:
  - *Diagnostic Workup:* ranked differentials, a clickable flowchart per condition, exam guidance, recommended workup, red flags
  - *Treatment Planning:* conservative vs surgical decision tree, approach comparison, preoperative checklist with progress bar, complication risk, recovery timeline
  - *Outcome Prediction:* WOMAC, KOOS and ODI sliders, surgical success probability, return-to-activity weeks, comparative effectiveness
  - *Clinical Dashboard:* key metrics, milestone progress, pain and function trends, alerts

All numbers below are constants written in the code. No source for them is recorded.

### Condition scoring signals

Each group adds its weight once if any term matches. Baseline score is 0.1 unless shown.

| Condition (baseline) | Terms (weight) |
|---|---|
| ACL tear | pivot, twist, noncontact (1.2); pop, gave way, instability (1.1); lachman, anterior drawer, pivot shift (1.3); sports, soccer, basketball, ski (0.4) |
| Meniscal tear | joint line, locking, catching (1.2); twisting injury, squat pain (0.9); mcmurray, thessaly (1.1); effusion (0.4) |
| Knee osteoarthritis | osteoarthritis, oa, degenerative (1.1); morning stiffness, crepitus, activity pain (0.9); varus, valgus, joint space narrowing (0.8); older, retired (0.3) |
| Lumbar radiculopathy | radiculopathy, sciatica, shooting pain (1.1); below knee, dermatomal, paresthesia (1.0); slr positive, straight leg raise (0.9); foot drop, weakness (0.8) |
| Rotator cuff tear | overhead pain, night pain (1.0); weakness, drop arm, empty can (1.1); fall on outstretched, lifting injury (0.8); supraspinatus, infraspinatus (0.7) |
| Lateral ankle sprain (0.08) | inversion, rolled ankle (1.2); lateral swelling, atfl, cfl (1.0); unable to bear weight (0.5) |
| Acute fracture (0.06) | fracture, break, deformity (1.5); high energy, fall, motor vehicle (0.9); point tenderness, unable to bear weight (0.9); crepitus (0.7) |
| Fallback: nonspecific musculoskeletal | none |

### Exam, workup and surgical options

| Condition | Exam | Workup | Surgical options |
|---|---|---|---|
| ACL tear | Lachman, pivot shift, effusion | X-ray; MRI without contrast; ligament exam record; sports referral | Arthroscopic reconstruction (hamstring or BTB autograft); primary repair |
| Meniscal tear | Joint-line palpation, McMurray, Thessaly | Weight-bearing X-rays; MRI; mechanical symptom inventory | Repair; partial meniscectomy |
| Knee OA | Gait and alignment, crepitus, effusion and range of motion | Weight-bearing AP, lateral and sunrise X-rays; WOMAC or KOOS baseline; labs only if atypical | Unicompartmental or total knee arthroplasty |
| Lumbar radiculopathy | Motor exam, dermatomes, SLR or slump | MRI if persistent or progressive; serial neuro exams; spine referral | Microdiscectomy; decompression with or without fusion |
| Rotator cuff tear | Empty can, external rotation strength, drop arm | X-rays; MRI or ultrasound; strength and motion baseline | Arthroscopic repair; debridement or biceps procedures |
| Ankle sprain | Anterior drawer, talar tilt, Ottawa rule | X-rays if Ottawa positive; severity grade; referral if instability persists | Broström-Gould repair; tendon-augmented reconstruction |
| Fracture | Inspection, neurovascular exam, point tenderness | Urgent orthogonal radiographs; CT for complex patterns; trauma consult | ORIF; external or staged fixation |

The wording of flowchart questions, decision trees and recovery phases is not reproduced here.

### Outcome constants

Return weeks are light duty / full duty / non-contact sport / full-contact sport. Comparison values are pain relief / function gain / complication rate (percent).

| Condition | Base complication risk | Base surgical success | Return weeks | Conservative | Surgical |
|---|---|---|---|---|---|
| ACL tear | 0.16 | 0.82 | 4 / 16 / 28 / 40 | 58 / 52 / 6 | 72 / 78 / 12 |
| Meniscal tear | 0.12 | 0.78 | 2 / 10 / 14 / 20 | 62 / 60 / 4 | 70 / 68 / 9 |
| Knee OA | 0.20 | 0.80 | 6 / 18 / 26 / 40 | 64 / 58 / 5 | 82 / 74 / 14 |
| Lumbar radiculopathy | 0.18 | 0.76 | 3 / 12 / 18 / 28 | 60 / 57 / 5 | 75 / 70 / 13 |
| Rotator cuff tear | 0.14 | 0.79 | 4 / 14 / 20 / 32 | 60 / 56 / 4 | 74 / 72 / 10 |
| Ankle sprain | 0.10 | 0.81 | 1 / 6 / 8 / 14 | 70 / 68 / 3 | 76 / 74 / 8 |
| Fracture | 0.24 | 0.74 | 4 / 16 / 20 / 32 | 55 / 50 / 8 | 72 / 70 / 16 |
| Fallback | 0.12 | 0.70 | 2 / 8 / 12 / 18 | 58 / 54 / 4 | 66 / 62 / 10 |

### Adjustments

- **Severity index:** matches among eight terms (unable to bear weight, severe pain, night pain, progressive weakness, locked, instability, dislocation, deformity), divided by 8, times 2.5, limited to 0.05–0.70.
- **Complication risk:** base + severity × 0.12; age 70+ +0.12, or 55+ +0.06; diabetes +0.08; tobacco +0.07; obesity or BMI +0.06; prior surgery or revision +0.05; any critical red flag +0.12. Limited to 5–85%. High at 35%+, moderate at 20%+.
- **Surgical success:** base − risk × 0.22; athlete wording +0.04 (not if revision or chronic); diabetes, smoker or obesity −0.05; critical red flag −0.06. Limited to 35–95%.
- **Return weeks:** × 1.25 at age 65+ or 1.12 at 50+; × (1 + risk × 0.6); × 0.95 for athletes.
- **Calculators:** WOMAC = 100 − (pain 0–20 + stiffness 0–8 + function 0–68) / 96 × 100. KOOS = mean of five 0–100 domains. ODI = 100 − total (0–50) × 2.

### Red flags and alerts

| Alert | Level | Terms or condition |
|---|---|---|
| Cauda equina | Critical | saddle anesthesia, urinary retention, bowel incontinence, bladder incontinence, cauda equina |
| Septic joint or infection | Critical | hot swollen, septic, fever, chills, erythema, purulent |
| Compartment syndrome | Critical | pain out of proportion, paresthesia, pulseless, pallor, tense compartment |
| Progressive neurologic deficit | Warning | progressive weakness, foot drop, numbness worsening, new weakness |
| DVT or PE | Warning | calf swelling, shortness of breath, pleuritic, dvt, pulmonary embolism |
| Diagnosis lagging | Warning | No diagnosis event more than 14 days after case creation |
| Treatment lagging | Warning | No treatment or surgery event after 42 days |
| Follow-up gap | Warning | Diagnosis older than 56 days with no follow-up, outcome or rehab event |
| High complication risk | Warning | Risk tier is high |

**Preoperative checklist:** diagnosis confirmation; goals and consent; medication reconciliation; infection screen; anesthesia evaluation; implant availability; rehab plan. Added when relevant: anticoagulant plan (warfarin, apixaban, rivaroxaban, clopidogrel, aspirin), glucose control, antibiotic choice when allergies are recorded.

---

## Feature: clinical learning

- **Files:** `app/lib/clinical-learning/index.ts` (847 lines) and `types.ts` (117), `components/ClinicalLearningPanel.tsx` (207), `app/api/cases/[id]/learning/route.ts`, `.../learning/corrections/route.ts`
- **Database:** `.data/clinical_learning.db` (override `CLINICAL_LEARNING_DB_PATH`). Tables: `case_outcome_learning`, `diagnostic_ab_assignments`, `diagnostic_ab_outcomes`, `user_preference_profile`, `recommendation_corrections`.
- **Screen:** outcome score, successful and failed interventions, A/B results, similar cases, preference scores, and a form to record a correction.

| Part | Behavior |
|---|---|
| A/B testing | Each user message gets "broad-first" or "hypothesis-first" from a SHA-1 hash of case or conversation ID, theme and the first 160 characters. The guidance is added to the system prompt. A winner is named after 6+ rated samples with a quality gap of 0.03+ |
| Outcome score | 0.5 + 0.07 per success event − 0.09 per failure event, +0.05 if closed, +0.03 with 4+ events; limited to 0.05–0.98 |
| Success words | improved, improving, resolved, recovered, return to sport, return to work, pain reduced, stable, healed, met milestones |
| Failure words | worse, worsening, persistent pain, reinjury, infection, failed, no improvement, progressive deficit, revision required, nonunion, malunion |
| Intervention groups | physical therapy (physical therapy, pt, rehab, home exercise); bracing (brace, splint, boot, orthosis); injection (injection, corticosteroid, prp, viscosupplementation); arthroscopy (arthroscopy, arthroscopic, scope); open reconstruction (reconstruction, repair, graft, fixation, orif); arthroplasty (arthroplasty, joint replacement, prosthesis); spine (decompression, fusion, laminectomy, discectomy); activity modification (activity modification, load management, relative rest) |
| Preferences | Five scores starting at 0.5 (treatment aggression, operative, conservative, evidence, follow-up), moved by 0.075 per vote according to words in the exchange. Aggression is then averaged with 0.5 + (operative − conservative) × 0.65 |
| Prompt adaptation | For case chats: operative-forward above 0.62, conservative-first below 0.38, otherwise balanced; evidence and follow-up instructions above 0.55; up to three past corrections (300 characters) |
| Similar cases | Compares the 60 most frequent words (0.7 weight) and shared tags (0.3); minimum 0.12; top 5 of up to 200 cases |

## Feature: subspecialty engine

- **Files:** `app/lib/subspecialty/index.ts` (760 lines) and `types.ts` (63), `app/api/subspecialty/route.ts` (actions `queue-fine-tune`, `evaluate`, `activate`, `rollback`, `optimize-weights`)
- **Database:** `.data/subspecialty_specialization.db` (override `SUBSPECIALTY_DB_PATH`). Tables: `fine_tune_jobs`, `model_versions`, `benchmark_results`, `ensemble_weight_profiles`.
- **No screen.**
- **Fine-tuning is simulated.** No model is trained. A job completes immediately with a score of 0.72–0.89 derived from a hash. Evaluation without supplied answers also simulates coverage.
- **Ensemble weights are live:** the workflow strategy reads them. Defaults for BioMistral / Meditron: surgical 0.80 / 0.20, imaging 0.62 / 0.38, evidence 0.68 / 0.32, rehab 0.70 / 0.30, other 0.74 / 0.26. A positive vote moves 0.02 toward BioMistral and a negative vote 0.02 toward Meditron, whichever model wrote the answer. An active version scoring 0.82+ adds 0.03 to BioMistral at each update. BioMistral is limited to 0.45–0.90, then both are normalized. The Meditron column is still named `biogpt_weight`.

### Benchmark cases

| Subspecialty | Prompt | Required concepts |
|---|---|---|
| spine | Lumbar radiculopathy with progressive weakness and failed conservative therapy | neurologic deficit; mri; surgical indication; red flags |
| spine | Adult deformity with sagittal imbalance and severe disability | alignment parameters; fusion strategy; complication risk |
| sports-medicine | Pivot injury with ACL rupture and meniscal tear in competitive athlete | instability; return-to-sport criteria; graft options |
| sports-medicine | Rotator cuff tear with night pain and weakness after failed PT | tear morphology; operative indications; rehab timeline |
| trauma | Open tibial fracture with soft tissue compromise | debridement; antibiotics; stabilization; infection prevention |
| trauma | Polytrauma patient with pelvic instability and hypotension | damage control; hemorrhage control; multidisciplinary coordination |
| arthroplasty | End-stage knee osteoarthritis with severe functional limitation | nonoperative failure criteria; implant selection; alignment |
| arthroplasty | Painful total hip arthroplasty with concern for loosening | infection workup; revision planning; bone loss management |
| hand-upper-extremity | Distal radius fracture with intra-articular displacement | reduction criteria; fixation strategy; median nerve assessment |
| hand-upper-extremity | Chronic thumb CMC arthritis refractory to splinting | joint-preserving options; arthroplasty options; rehab |
| foot-ankle | Achilles rupture in active adult with delayed presentation | operative versus nonoperative; rerupture risk; functional rehab |
| foot-ankle | Ankle fracture with syndesmotic instability | syndesmosis assessment; fixation choice; weight-bearing protocol |
| pediatric-orthopedics | Slipped capital femoral epiphysis with acute pain and limp | urgent stabilization; bilateral risk; physeal protection |
| pediatric-orthopedics | Supracondylar fracture with neurovascular concerns | vascular exam; urgent reduction; compartment monitoring |
| oncology | Metastatic femoral lesion with impending pathologic fracture | fracture risk scoring; stabilization; oncology coordination |
| oncology | Primary bone tumor workup in adolescent | biopsy principles; staging imaging; multidisciplinary planning |

## Feature: code-generation module upgrades

The module stayed disabled in the app (both routes return 410).

- **Vocabulary from a file:** `models/dl-vocab.json` or `DL_VOCAB_PATH`, replacing 9 hard-coded tokens, which remain the fallback. The file held 66 entries:
  `def`, `async`, `function`, `import`, `class`, `return`, `if`, `for`, `while`, `try:`, `except`, `finally:`, `await`, `const`, `let`, `var`, `interface`, `type`, `enum`, `export`, `from`, `switch`, `case`, `default:`, `break`, `continue`, `public`, `private`, `protected`, `static`, `new`, `extends`, `implements`, `raise`, `with`, `yield`, `lambda`, `match`, `elif`, `else:`, `None`, `true`, `false`, `null`, `undefined`, `Promise<`, `Array<`, `Record<`, `Map<`, `Set<`, `fetch(`, `JSON.stringify(`, `JSON.parse(`, `console.log(`, `throw new Error(`, `useEffect(`, `useState(`, `useMemo(`, `useCallback(`, `describe(`, `it(`, `expect(`, `SELECT`, `INSERT INTO`, `UPDATE`, `DELETE FROM` (most carried a trailing space)
- **Model kept in memory:** a `/model/load` endpoint, loaded once per path.
- **Batched embeddings:** 16 at a time, falling back to one at a time if a batch fails.
- **Binary training upload:** a 4-byte little-endian length, JSON metadata (rows, columns, model path, settings), then 32-bit floats; header `X-DL-Transport: binary-v1`; JSON fallback on HTTP 415.

## Changes wiring the features into the app

- `/api/llm`: added the A/B guidance and learned preferences to the system prompt; logged mode interactions; returned the variant, experiment ID and case ID.
- `/api/feedback`: accepted those fields and correction text; fed the learning engine and the ensemble weight optimizer; created the mode record if missing.
- `components/Chat.tsx`: sent those fields with votes.
- `app/cases/[id]/page.tsx`: added both panels and safer handling of demographic fields.
- `main` has its own routes at the same four new API paths, backed by `app/lib/clinical/`. Those store data in the main database and were not compared with the branch's versions.

## Tests

Four files, 30 tests. The branch's improvements log records them passing on 2026-02-08; they were not rerun.

| File | Tests | Covers |
|---|---|---|
| `__tests__/decision-support.test.ts` | 21 | Ranking, red flags, milestones, planning, outcomes, dashboard, workup |
| `__tests__/phase7-learning.test.ts` | 3 | Outcome and similar-case learning, A/B and preferences, corrections |
| `__tests__/subspecialty.test.ts` | 3 | Job, evaluation and activation; rollback; weights |
| `__tests__/dl-codegen-phase7.test.ts` | 3 | Vocabulary, binary payload, batch fallback |

## Documentation on the branch

- `README.md`: rewritten around what was implemented as of 2026-02-07.
- `docs/TOOLBAR.md`, `docs/MODE_VOTING.md`, `app/lib/voice/README.md`: shortened to current behavior.
- Both code-generation docs: reduced to short "archived" notices.
- `docs/audits/ROADMAP.md`: Phases 6 and 7, including the module upgrades, ticked.
- `docs/audits/IMPROVEMENTS.md`: added Phase 6 and Phase 7 entries.
- `docs/audits/REVIEW_01.md`: first added here; `main` received its own copy later.
- `CHANGELOG.md`: added entries for 2026-02-12 (review fixes) and 2026-02-09 (model rename).
- Three planning docs (`docs/BUILD_DECISIONS.md`, `docs/FUTURE_STRATEGY.md`, `docs/REFACTOR.md`): model-name updates.

## Data left on this machine

Deleting the branch does not delete these ignored files. `main` does not use them. They were listed, not opened.

| File | Size (bytes) | Last modified |
|---|---|---|
| `.data/clinical_learning.db` | 61,440 | 2026-02-09 |
| `.data/clinical_learning.test.db` | 61,440 | 2026-02-12 |
| `.data/subspecialty_specialization.db` | 45,056 | 2026-02-09 |
| `.data/subspecialty.test.db` | 45,056 | 2026-02-12 |

## Problems seen while reading

Found by reading; none was reproduced. This is relevant if any of the work is rebuilt.

- The dashboard **invents pain and function trend points** when a case has none.
- Matching is by substring: `oa` matches "load"; "no fever" raises the septic joint flag; "unstable" counts as the success word "stable"; `pt` matches "symptoms".
- Calculator starting values come from keyword severity, not patient answers. Slider changes and checklist ticks are not saved.
- Subspecialty training and evaluation scores are simulated.
- Code-generation training uses random targets, as the earlier version did.
- Loading a learning report writes to the database.
- Corrections recorded without a case apply to every case.
- The chat label reads "Quantum Planning", while the changelog says it was set to "Meditron 7B + BioMistral".
- The improvements log says Phase 7 has no API routes or screen, although the same commit adds both, and calls decision support "Ready for Clinical Use".

## Not checked

Whether the code builds or passes its tests, whether any clinical content is accurate, and how it compares in quality with `main`.

## File inventory

Net change from `f915d1b` to `2e049a0`.

| File | Added | Removed |
|---|---|---|
| `CHANGELOG.md` | 96 | 0 |
| `README.md` | 358 | 191 |
| `__tests__/decision-support.test.ts` | 592 | 0 |
| `__tests__/dl-codegen-phase7.test.ts` | 72 | 0 |
| `__tests__/phase7-learning.test.ts` | 156 | 0 |
| `__tests__/subspecialty.test.ts` | 85 | 0 |
| `app/api/analytics/route.ts` | 2 | 2 |
| `app/api/cases/[id]/decision-support/route.ts` | 25 | 0 |
| `app/api/cases/[id]/events/route.ts` | 8 | 6 |
| `app/api/cases/[id]/export/route.ts` | 6 | 5 |
| `app/api/cases/[id]/learning/corrections/route.ts` | 43 | 0 |
| `app/api/cases/[id]/learning/route.ts` | 31 | 0 |
| `app/api/cases/[id]/link/route.ts` | 5 | 4 |
| `app/api/feedback/route.ts` | 55 | 3 |
| `app/api/llm/route.ts` | 104 | 8 |
| `app/api/subspecialty/route.ts` | 106 | 0 |
| `app/cases/[id]/page.tsx` | 29 | 7 |
| `app/lib/clinical-learning/index.ts` | 847 | 0 |
| `app/lib/clinical-learning/types.ts` | 117 | 0 |
| `app/lib/decision-support/index.ts` | 1769 | 0 |
| `app/lib/decision-support/types.ts` | 174 | 0 |
| `app/lib/dl-codegen/INTEGRATION.md` | 12 | 351 |
| `app/lib/dl-codegen/README.md` | 27 | 630 |
| `app/lib/dl-codegen/index.ts` | 18 | 2 |
| `app/lib/dl-codegen/model.ts` | 93 | 8 |
| `app/lib/dl-codegen/preprocess.ts` | 56 | 35 |
| `app/lib/dl-codegen/server.py` | 165 | 62 |
| `app/lib/dl-codegen/train.ts` | 85 | 16 |
| `app/lib/domain/modeAnalytics.ts` | 35 | 11 |
| `app/lib/learning/README.md` | 1 | 1 |
| `app/lib/learning/patternRecognition.ts` | 1 | 1 |
| `app/lib/learning/qualityPredictor.ts` | 10 | 1 |
| `app/lib/llm/config.ts` | 4 | 4 |
| `app/lib/memory/rag/retrieval.ts` | 27 | 19 |
| `app/lib/strategy/baseStrategy.ts` | 1 | 1 |
| `app/lib/strategy/context.ts` | 6 | 6 |
| `app/lib/strategy/implementations/adaptiveStrategy.ts` | 9 | 6 |
| `app/lib/strategy/implementations/complexityStrategy.ts` | 1 | 1 |
| `app/lib/strategy/implementations/workflowStrategy.ts` | 21 | 5 |
| `app/lib/strategy/resources/constraints.ts` | 2 | 2 |
| `app/lib/subspecialty/index.ts` | 760 | 0 |
| `app/lib/subspecialty/types.ts` | 63 | 0 |
| `app/lib/voice/README.md` | 49 | 928 |
| `components/Chat.tsx` | 46 | 197 |
| `components/ClinicalDecisionSupportPanel.tsx` | 793 | 0 |
| `components/ClinicalLearningPanel.tsx` | 207 | 0 |
| `components/LearningDashboard.tsx` | 4 | 3 |
| `docs/BUILD_DECISIONS.md` | 1 | 1 |
| `docs/FUTURE_STRATEGY.md` | 3 | 3 |
| `docs/MODE_VOTING.md` | 51 | 588 |
| `docs/REFACTOR.md` | 1 | 2 |
| `docs/TOOLBAR.md` | 59 | 153 |
| `docs/audits/IMPROVEMENTS.md` | 235 | 1 |
| `docs/audits/REVIEW_01.md` | 300 | 0 |
| `docs/audits/ROADMAP.md` | 39 | 35 |
| `instrumentation.ts` | 3 | 3 |
| `models/dl-vocab.json` | 68 | 0 |
| `tsconfig.json` | 1 | 1 |
