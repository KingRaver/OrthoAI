# REVIEW_02

Type: audit
Status: complete-with-open-items (R02-C1 to R02-L7; carried by `plans/REVIEW_02_REMEDIATION.md` from R4)
Last verified: 2026-12-01 at `5cbffd3`
Remediation plan: plans/REVIEW_02_REMEDIATION.md

- **Date**: 2026-11-30
- **Reviewer**: Claude Code
- **Baseline**: `main` at `9b3ae72`, checked on 2026-11-30. The review was first carried out at `17c7b84`; between the two, only `package.json`, `package-lock.json` and the two workflow files changed, so code line numbers apply to both. Build, test, lint, audit and GitHub results below were re-run on `9b3ae72`.
- **Stack**: Next.js 16.2.9 (App Router, Turbopack build) · React 19 · TypeScript (strict) · Tailwind 4 · better-sqlite3 (six database files under `.data/`) · ChromaDB client 3.2.2 with `chromadb/chroma:latest` in Docker · llama.cpp `llama-server` (BioMistral-7B, Meditron-7B, nomic-embed) · Python voice workers · Vitest 4 · GitHub Actions
- **Scope**: the whole repository (`app/`, `components/`, `scripts/`, `__tests__/`, `docs/`, build and CI config), the repository's GitHub Actions and Dependabot state, and aggregate counts from the local `.data/` databases.
- **Method**: read-only. Each gap was confirmed in the code, or by running a command, before it was listed. Databases were opened read-only (`?mode=ro&immutable=1`) for counts only; no row contents were read. `npm run lint` was not run because it rewrites files (`--fix`); `npx eslint .` was used instead.

## Summary

- The production build fails from a clean checkout. CI and CodeQL are switched off; their only runs were on 2026-05-01 (C1).
- On the main clinical path, replies drop `conversationId`. Every turn then starts a new conversation, and with Memory on, retrieval falls back to searching all conversations (C2).
- The app and Chroma listen on every network interface with no authentication. The locked `next` has critical remote-code-execution advisories, including in the image optimizer, which a wildcard config that no feature uses opens to any HTTPS host (C3, C4).
- REVIEW_01's fixes for P02, P03, P05, P08 and P11 sit in a local commit that was never pushed or merged, yet its checklist reached `main` fully ticked (H1).

## Severity basis

[COMPLIANCE_AUDIT.md](COMPLIANCE_AUDIT.md) says the app is single-user, still under development, and that many decisions are intentional. Severity here is graded against that. Two things raise it: the repository is public, and its defaults (network binding, setup docs, README claims) are what anyone who clones it gets.

## How to use this checklist

> **Note 2026-12-01 (R02-C1 to R02-L7):** progress is tracked in [`plans/REVIEW_02_REMEDIATION.md`](../plans/REVIEW_02_REMEDIATION.md). The checkboxes in this audit are not updated.

- Findings are numbered `R02-C1` to `R02-L7` by phase (Critical, High, Medium, Low). Cross-references below use the short form (C1, H4).
- Each finding has a task checkbox, **Evidence**, **Why** and **Done when**.
- Tick a box only together with the SHA of the commit on `main` that lands it, e.g. `- [x] … (landed in abc1234)`. REVIEW_01's boxes were ticked for changes that never reached `main`; see H1 and the [reconciliation table](#review_01-reconciliation).

## Validation snapshot

| Check | Result |
|---|---|
| `npm run type-check` | ✅ pass |
| `npm run test:run`, clean `npm ci`, Node 20 | ✅ 18 files, 91/91 tests |
| `npm run test:run`, local install, Node 24 (measured at `17c7b84`, before the Vitest 4 update) | ⚠️ 2 of 18 files fail and 9 tests skip: `better-sqlite3` was built for Node 23 |
| `npx eslint .` | ❌ 13 errors, 6 warnings |
| `npm run build` (Turbopack), clean checkout, Node 20 | ❌ fails in `@chroma-core/default-embed` |
| `npx next build --webpack`, same checkout | ✅ all routes compile |
| GitHub Actions | ❌ CI and CodeQL are `disabled_manually`; their only runs were on 2026-05-01 (CI 0 of 16 passed, CodeQL 15 of 15) |
| `npm audit --omit=dev` | ❌ 3 critical, 17 high, 9 moderate, 4 low |

## Phase 1 — Critical

### R02-C1 — The build fails from a clean checkout, and CI and CodeQL are switched off

- [ ] Fix the build: switch `build` to `next build --webpack`, or remove the unused `@chroma-core/default-embed` and re-test Turbopack. Fix the 13 lint errors, and make `lint` check-only by moving `--fix` into a `lint:fix` script. Then re-enable the CI and CodeQL workflows.
  - **Evidence**:
    - On a clean checkout with Node 20, `npm ci && npm run build` fails under Turbopack in `@chroma-core/default-embed` (`default-embed.d.cts`). The app never uses that package: every Chroma collection passes `embeddingFunction: undefined` ([retrieval.ts:114](../app/lib/memory/rag/retrieval.ts#L114)). `npx next build --webpack` on the same checkout succeeds.
    - `npx eslint .` reports 13 errors and 6 warnings, in:
      - `app/api/analytics/route.ts` (4)
      - `app/lib/memory/metrics.ts:172` and `:211`
      - two mode-analytics test files (`prefer-const`, `no-assign-module-variable`)
      - `scripts/legacy/test-phase3-hybrid.ts` (3)

      `--fix` clears only 3 of them. The `lint` script itself passes `--fix` ([package.json:10](../package.json#L10)), and CI runs that script ([ci.yml:24](../.github/workflows/ci.yml#L24)).
    - GitHub lists both workflows as `disabled_manually`. Their only runs were on 2026-05-01: all 16 CI runs failed, and all 15 CodeQL runs passed. In the CI run checked (PR #24), Lint and Build failed; Type check and both Test jobs passed.
    - 11 Dependabot PRs are open (nine npm, two GitHub Actions). Only #24 has check results, from 2026-05-01. The other ten have none.
    - Dependabot's last run was 2026-09-28; why it hasn't run since wasn't established. #27 (the `next` group) now has merge conflicts.
  - **Why**: No automated check runs on any change. Dependency updates sit unmerged because nothing validates them, including the mathjs security fix open since 2026-05-01 (PR #24, see C4).
  - **Done when**:
    - On a clean checkout under Node 20, `npm run build` and `npx eslint .` exit 0.
    - `gh workflow enable CI` and `gh workflow enable CodeQL` have been run, and both workflows pass on `main`.

### R02-C2 — Workflow replies drop `conversationId`, so memory searches every conversation

- [ ] Return `conversationId` from the workflow branch of `/api/llm`. Make cross-conversation retrieval opt-in, or limit it to the active case.
  - **Evidence**:
    - Any message that mentions anatomy, pathology or surgery gets a complexity score of at least 35 ([context.ts:228-230](../app/lib/strategy/context.ts#L228-L230)). A score of 30 or more selects the combined workflow ([workflowStrategy.ts:37](../app/lib/strategy/implementations/workflowStrategy.ts#L37)), so nearly every orthopedic question takes this branch.
    - The workflow branch's JSON ([llm/route.ts:495-510](../app/api/llm/route.ts#L495-L510)) is the only response without `conversationId`. The other two include it ([:610](../app/api/llm/route.ts#L610), [:938](../app/api/llm/route.ts#L938)).
    - The client learns the ID only from the response ([Chat.tsx:316](../components/Chat.tsx#L316)). Without it, the server starts a new conversation on every turn ([llm/route.ts:129-135](../app/api/llm/route.ts#L129-L135)).
    - For an empty conversation, retrieval falls back to searching all conversations: [rag/index.ts:213-230](../app/lib/memory/rag/index.ts#L213-L230) (hybrid) and [:282-286](../app/lib/memory/rag/index.ts#L282-L286) (dense). The results go into the system prompt ([llm/route.ts:224](../app/api/llm/route.ts#L224)).
    - The local data fits this: 30 of 35 conversations have two messages or fewer, and no conversation summaries exist.
    - The one-line fix already exists in the unmerged commit `2e049a0` (H1).
  - **Why**: With Memory on, each clinical turn can pull other patients' conversations into the prompt (COMPLIANCE_AUDIT risk 4). It also breaks summaries, conversation-scoped memory and case linking.
  - **Done when**:
    - A route test sends two turns that take the workflow branch, and both land in one conversation.
    - A retrieval test gets nothing from other conversations unless that is explicitly enabled.

### R02-C3 — The app and Chroma listen on every network interface, with no authentication

- [ ] Bind to loopback:
  - `next dev -H 127.0.0.1` and `next start -H 127.0.0.1` ([package.json:7](../package.json#L7), [:9](../package.json#L9)).
  - Publish Chroma as `-p 127.0.0.1:8000:8000` ([package.json:25](../package.json#L25)).
  - Optionally, add a `proxy.ts` (Next 16's replacement for `middleware.ts`) that rejects requests whose `Host` or `Origin` isn't loopback.
  - **Evidence**:
    - `next dev` and `next start` listen on `0.0.0.0` unless `-H` is given.
    - There is no `proxy.ts` or middleware, and none of the 43 API routes checks authentication. That includes `GET /api/cases`, `GET /api/cases/[id]/export`, `DELETE /api/cases/[id]` and the bulk inserts at `POST /api/codes/{icd10,cpt,drugs}`.
    - Chroma is published on all interfaces and stores full message text ([retrieval.ts:150](../app/lib/memory/rag/retrieval.ts#L150)).
  - **Why**: Anyone on the same network can list, export or delete cases, write to the code tables, or query Chroma directly. COMPLIANCE_AUDIT risk 6 proposed binding to loopback. It fits the single-user model and takes two script edits.
  - **Done when**: `lsof -nP -iTCP -sTCP:LISTEN` shows the app's port and port 8000 bound to `127.0.0.1` only.

### R02-C4 — Known-vulnerable dependencies, and an image optimizer open to any host

- [ ] Delete `images.remotePatterns` ([next.config.ts:20](../next.config.ts#L20)). Upgrade `next` to a release that `npm audit` reports clean, and `mathjs` to 15.2.0 or later (PR #24). Remove the unused `ai` dependency, and `zod` too unless M1 adopts it.
  - **Evidence**:
    - `remotePatterns: [{ protocol: 'https', hostname: '**' }]` lets the image optimizer fetch from any HTTPS host, yet nothing imports `next/image`.
    - For the locked `next` 16.2.9, `npm audit` reports critical remote-code-execution advisories, including two in the image optimizer, for AVIF files ([GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4)) and SVG files ([GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw)), plus an image-optimizer SSRF ([GHSA-cjq9-62q9-8jv4](https://github.com/advisories/GHSA-cjq9-62q9-8jv4)). The combined vulnerable range it reports runs up to 16.4.4.
    - The local `node_modules` still held 16.1.6 during the audit, so run `npm ci` after upgrading.
    - Dependabot's `next` PR (#27) only moves to 16.2.10, which is still inside that range.
    - `mathjs` 15.1.0 has GHSA-29qv-4j9f-fjw5 and GHSA-jvff-x2qm-6286, both fixed in 15.2.0. The calculator tool passes model-written expressions to `evaluate()` ([calc.ts:18](../app/lib/tools/handlers/calc.ts#L18)), though that path can't run today (H8).
    - Nothing in the repo imports `ai` or `zod`.
  - **Why**: Until C3 is fixed, this is an unauthenticated surface reachable from the network, with published remote-code-execution advisories, and it serves no feature.
  - **Done when**: `npm audit --omit=dev` lists no critical or high advisory for `next` or `mathjs`, and `next.config.ts` has no `remotePatterns`.

## Phase 2 — High

### R02-H1 — REVIEW_01's fixes sit in an unpushed local commit, while its checklist reached `main` marked done

- [ ] Push `feature/updates` so the work exists somewhere other than one disk. Then port these from `2e049a0` onto `main`:
  - the P02, P03, P05, P08 and P11 changes
  - the four test files `main` lacks

  Finish P10 too. Port hunk by hunk rather than merging: `main` has 28 commits (including merges) that the branch lacks, and the commit touches 58 files.
  - **Evidence**:
    - REVIEW_01's patch commit `2e049a0` ("first REVIEW_01.md test", 2026-02-12; 58 files, +7,582/−3,115) exists only on the local branch `feature/updates`. It isn't an ancestor of `main`, and GitHub's API returns "No commit found" for it. The remote `feature/updates` stops at `f915d1b` (2026-02-08), two commits behind the local branch.
    - `REVIEW_01.md` reached `main` separately, in `9652e66` (2026-02-27), with every box ticked. Its own patch log says "local working tree changes (not committed in this step)".
    - `2e049a0` contains what `main` is missing:
      - `conversationId` in the workflow response, and `{ model_used: model }` metadata (P02, P03)
      - analytics reporting only the workflow strategy (P05)
      - Chat.tsx without the dead streaming code (P08)
      - the `ENABLE_DL_CODEGEN` gate (P11)
      - four test files: `decision-support`, `dl-codegen-phase7`, `phase7-learning` and `subspecialty`
    - At HEAD, [llm/route.ts:480](../app/api/llm/route.ts#L480) still passes `model`, a string, as the metadata object, so `model_used` is never stored for workflow replies. It compiles only because `model` comes untyped from `req.json()` ([llm/route.ts:103](../app/api/llm/route.ts#L103)).
    - [analytics/route.ts:41](../app/api/analytics/route.ts#L41) still queries the six legacy strategies, and the dead streaming code remains in Chat.tsx ([:120-136](../components/Chat.tsx#L120-L136), [:284](../components/Chat.tsx#L284), [:352-507](../components/Chat.tsx#L352-L507)).
    - P10 is partial. `docs/TOOLBAR.md` is clean, but "Hacker Reign" remains in:
      - [MODE_VOTING.md:82](../guides/MODE_VOTING.md#L82) and [:391](../guides/MODE_VOTING.md#L391)
      - [voice/README.md:1](../app/lib/voice/README.md#L1), [:5](../app/lib/voice/README.md#L5) and [:930](../app/lib/voice/README.md#L930)
      - six more non-audit files: `app/lib/memory/README.md`, `app/lib/memory/INTEGRATION_GUIDE.md`, `app/lib/strategy/README.md`, `app/lib/dl-codegen/index.ts`, `app/lib/dl-codegen/INTEGRATION.md` and `scripts/legacy/README.md`
    - `main` re-implemented P01, P04, P06 and P07 separately (see the [reconciliation table](#review_01-reconciliation)).
  - **Why**: The fixes exist on one disk only, and the audit trail reports them as verified, so the next reviewer will trust it.
  - **Done when**: every row in the reconciliation table names a commit on `main`, and `feature/updates` is either on GitHub or deliberately deleted.

### R02-H2 — The Memory toggle doesn't control what is stored, and there's no way to delete data

- [ ] Make persistence follow the Memory setting, or add an explicit no-store mode. Stop storing raw query text in metrics tables. Add a conversation list and delete that also removes Chroma vectors, and make deleting a case delete its linked conversations.
  - **Evidence**:
    - `saveMessage` runs on every request whatever `useMemory` says ([llm/route.ts:436-446](../app/api/llm/route.ts#L436-L446)), and always queues a Chroma embedding ([memory/index.ts:165](../app/lib/memory/index.ts#L165)). The toggle only controls retrieval ([llm/route.ts:211-236](../app/api/llm/route.ts#L211-L236)).
    - Raw query text is stored in `search_queries` (122 rows) and `retrieval_metrics` (36 rows). `/api/feedback` copies full user messages into `theme_feedback` in `learning_patterns.db` (17 rows).
    - `deleteConversation` ([memory/index.ts:704](../app/lib/memory/index.ts#L704)) has no API route and leaves the Chroma vectors behind. `deleteConversationEmbeddings` ([retrieval.ts:546](../app/lib/memory/rag/retrieval.ts#L546)) has no callers.
    - Deleting a case removes its conversation links but not the conversations.
  - **Why**: With Memory off, everything is still stored, and turning Memory on later makes all of it retrievable. Removing one patient's data means hand-editing several SQLite files plus Chroma (COMPLIANCE_AUDIT risk 5).
  - **Done when**:
    - With Memory off, a chat turn adds no rows to messages, metrics or Chroma (route test).
    - A delete endpoint removes a conversation from both SQLite and Chroma.

### R02-H3 — Research mode sends raw messages to PubMed, and a date cursor starves later searches

- [ ] Build PubMed queries from extracted clinical terms instead of the raw message. Stop using the sync cursor as `mindate` for ad-hoc searches, and surface fetch failures.
  - **Evidence**:
    - Research mode turns on remote evidence ([llm/route.ts:344-348](../app/api/llm/route.ts#L344-L348)). The PubMed client sends the user's message as `term` ([pubmedClient.ts:157](../app/lib/knowledge/evidence/pubmedClient.ts#L157)), with `mindate` set at [:160-163](../app/lib/knowledge/evidence/pubmedClient.ts#L160-L163).
    - After a fetch, the source's `sync_cursor` becomes the newest publication date fetched ([clinicalKnowledgeBase.ts:571-581](../app/lib/knowledge/clinicalKnowledgeBase.ts#L571-L581)).
    - Every later ad-hoc search, on any topic, passes `sinceDate: source.sync_cursor` ([:663](../app/lib/knowledge/clinicalKnowledgeBase.ts#L663), [:674](../app/lib/knowledge/clinicalKnowledgeBase.ts#L674)), and failures are silently converted to `null` ([:675](../app/lib/knowledge/clinicalKnowledgeBase.ts#L675)).
  - **Why**: Patient details leave the machine inside request URLs. After the first query, research mode quietly returns little or nothing.
  - **Done when**:
    - A unit test shows that a second, unrelated search isn't date-limited by the first.
    - The outgoing `term` contains no free-text narrative.

### R02-H4 — Full-text search fails on uppercase "OR", "AND" and "NOT"

- [ ] Add one shared FTS5 query builder that wraps each token in double quotes, and use it in all six places.
  - **Evidence**:
    - Each builder extracts `[A-Za-z0-9]{2,}` tokens and escapes `"` as if it were going to quote them. It then joins the tokens with `' OR '` without quoting them.
    - FTS5 treats uppercase `OR`, `AND` and `NOT` as operators. So "taken to the OR for ORIF" becomes `… to OR OR OR for OR ORIF`, which fails with `fts5: syntax error near "OR"`. Quoting each token returns results ([Appendix A](#appendix-a--reproducing-the-evidence)).
    - The builders:
      - [retrieval.ts:623-630](../app/lib/memory/rag/retrieval.ts#L623-L630)
      - [knowledge/index.ts:327-330](../app/lib/knowledge/index.ts#L327-L330)
      - [clinicalKnowledgeBase.ts:122-127](../app/lib/knowledge/clinicalKnowledgeBase.ts#L122-L127)
      - [codes/index.ts:81-83](../app/lib/codes/index.ts#L81-L83), [:179-181](../app/lib/codes/index.ts#L179-L181) and [:277-279](../app/lib/codes/index.ts#L277-L279)
    - What happens on the error:
      - Memory search logs it and returns `[]` ([retrieval.ts:780-784](../app/lib/memory/rag/retrieval.ts#L780-L784)).
      - Knowledge and evidence searches throw, and `/api/llm` then drops the whole knowledge block for that turn ([llm/route.ts:324-416](../app/api/llm/route.ts#L324-L416)).
      - Code lookups (`GET /api/codes/*`) return HTTP 500.
  - **Why**: "OR" (operating room) is everyday orthopedic shorthand. Turns that contain it silently lose memory and grounding.
  - **Done when**: unit tests run every builder on input containing `OR`, `AND`, `NOT` and `"` with no error.

### R02-H5 — The ensemble's confidence signals overstate certainty

- [ ] Do all of the following:
  - Document and health-check the Meditron server.
  - Fail, or label the run, when a model has no configured URL.
  - Report agreement as unknown when fewer than two models answered.
  - Show the low-consensus flag in the UI.
  - **Evidence**:
    - The combined workflow calls `['biomistral-7b-instruct', 'meditron-7b']` ([workflowStrategy.ts:95](../app/lib/strategy/implementations/workflowStrategy.ts#L95)). README.md and docs/SETUP.md never mention Meditron; the setup for its server exists only in the git-ignored `docs/STARTUP.md` ([.gitignore:77](../.gitignore#L77)).
    - A model with no configured URL falls back to `LLM_BASE_URL` ([config.ts:47-62](../app/lib/llm/config.ts#L47-L62)). So a setup that follows only the README runs BioMistral twice while the UI says "Meditron + BioMistral" ([Chat.tsx:140](../components/Chat.tsx#L140)).
    - `modelAgreement` is 1 when at most one model succeeded ([ensemble.ts:184-185](../app/lib/strategy/workflows/ensemble.ts#L184-L185)).
    - The orchestrator computes `lowConsensus`, but the client ignores `workflowMetadata`.
    - `/api/health` ([health.ts](../app/lib/system/health.ts)) checks `LLM_BASE_URL`, embeddings, memory and knowledge. It checks neither Meditron nor Chroma.
  - **Why**: The signals for judging an answer report best-case values exactly when the system is degraded (COMPLIANCE_AUDIT risk 8).
  - **Done when**: with the Meditron server stopped, `/api/health` reports degraded, the response flags its agreement, and the UI shows low consensus.

### R02-H6 — A red-flag detector exists, but chat never runs it

- [ ] Make `detectRedFlags` ([decisionSupport.ts:231](../app/lib/clinical/decisionSupport.ts#L231)) negation- and context-aware. Then run it on chat input before generation, and show what it finds in the reply and the UI.
  - **Evidence**:
    - It detects cauda equina, septic joint, compartment syndrome and neurovascular compromise from free text ([decisionSupport.ts:240-270](../app/lib/clinical/decisionSupport.ts#L240-L270)). Only the decision-support API uses it; `/api/llm` never calls it.
    - It matches plain substrings, which produces false positives:
      - "no fever, knee pain" flags a septic joint.
      - "denies numbness or weakness" flags neurovascular compromise.
      - "medial compartment osteoarthritis" flags compartment syndrome.
    - The benchmark's strictest threshold is for red-flag detection: `redFlagMin: 3.5`, against 3.0 for the others ([types.ts:72-74](../app/lib/benchmarks/clinicalReasoning/types.ts#L72-L74)). COMPLIANCE_AUDIT risk 2 asks for exactly this layer.
  - **Why**: A small change makes the benchmark's strictest dimension deterministic. It adds clinical content, not a disclaimer. Without negation handling, false alarms would teach users to ignore the flag.
  - **Done when**:
    - A route test describing saddle anesthesia with urinary retention gets a red-flag block.
    - Unit tests cover the three false-positive phrasings above.

### R02-H7 — The learning loop trains on constants and on broken latency figures

- [ ] Measure latency on the server, learn quality only from explicit feedback, and remove the hard-coded quality scores.
  - **Evidence**:
    - Quality is hard-coded at 0.9 ([llm/route.ts:470](../app/api/llm/route.ts#L470)) and 0.8 ([:687](../app/api/llm/route.ts#L687), [:896](../app/api/llm/route.ts#L896)). Feedback maps positive, negative and anything else to 0.95, 0.3 and 0.7 ([feedback/route.ts:50](../app/api/feedback/route.ts#L50)).
    - `strategy_analytics.db` holds 45 outcomes with exactly four quality values: 0.9 (17), 0.95 (16), 0.8 (7) and 0.3 (5).
    - The client starts its timer after the response has arrived ([Chat.tsx:310-311](../components/Chat.tsx#L310-L311)). So the 16 stored latencies range from 1 to 42 ms (mean 8 ms). They measure response parsing, not generation.
    - `updateFromFeedback` logs `responseTime: 0` ([workflowStrategy.ts:186](../app/lib/strategy/implementations/workflowStrategy.ts#L186)).
  - **Why**: The parameter tuner and quality predictor are optimizing on constants.
  - **Done when**: stored latencies match server-side timings, and no quality constants remain on the request path.

### R02-H8 — The code-execution tool's "sandbox" is `node:vm`, and its Python path can't run

> **Note 2026-12-01 (R02-H8):** "Nothing can reach it today", below, may be wrong. **This has not been reproduced**; it comes from reading the code at `647b381`.
>
> - If the combined workflow throws, the request falls through to the single-model path ([llm/route.ts:514-517](../app/api/llm/route.ts#L514-L517)).
> - That path keeps the strategy's `enableTools`, which the combined decision sets when complexity is over 50 or the parameter tuner recommends tools ([workflowStrategy.ts:137](../app/lib/strategy/implementations/workflowStrategy.ts#L137)).
> - With `ENABLE_CODE_EXEC=true`, a model reply that calls `code_exec` would then reach the handler. `ENABLE_GENERIC_TOOLS` would not need to be on, because the executor doesn't check `getTools()` (M3).

- [ ] Do this before tools are re-enabled (M3):
  - Remove the JavaScript executor, or move it to a separate process with no host bindings.
  - Fix or remove the Pyodide path.
  - Correct the README's "Sandboxed" claim.
  - **Evidence**:
    - JavaScript runs through `vm.createContext` and `vm.runInContext` ([code-exec.ts:99-102](../app/lib/tools/handlers/code-exec.ts#L99-L102)). Node's documentation says `node:vm` is not a security mechanism. The injected `console.log` is a host function: its `constructor` is the host's `Function`, which can reach `process`.
    - The file header claims `isolated-vm` ([code-exec.ts:2](../app/lib/tools/handlers/code-exec.ts#L2)), which isn't installed.
    - Python loads Pyodide 0.24.1 from a CDN ([code-exec.ts:27](../app/lib/tools/handlers/code-exec.ts#L27)), but `pyodide` 0.29.2 is installed, and the package throws "Pyodide version does not match" on a mismatch. So Python never runs. If it did, the CDN fetch would break the local-only design.
    - Nothing can reach it today:
      - The handler checks `ENABLE_CODE_EXEC`, which is off by default ([code-exec.ts:139](../app/lib/tools/handlers/code-exec.ts#L139)).
      - The tool loop runs only when `enableTools` is set ([llm/route.ts:759](../app/api/llm/route.ts#L759)), and the strategy always overrides that flag ([:194](../app/api/llm/route.ts#L194)).
      - The simple path sets `enableTools: false` ([workflowStrategy.ts:73](../app/lib/strategy/implementations/workflowStrategy.ts#L73)), and the combined workflow returns from its own branch before the loop.
    - Once tools run, any text in the system prompt could trigger it: uploaded documents, PubMed abstracts or case text (M3). The text-based parser treats any JSON-shaped reply as a tool call ([llm/route.ts:795-860](../app/api/llm/route.ts#L795-L860)).
  - **Why**: A crafted document could run code on the host for anyone who trusts the README and enables the flag once tools are back.
  - **Done when**: no tool handler imports `node:vm`, and the README describes the isolation that actually exists.

## Phase 3 — Medium

### R02-M1 — Request bodies aren't validated

- [ ] Add schemas for request bodies, starting with `/api/llm`: require a `messages` array, accept only `user` and `assistant` roles, and type `model`. Enforce size limits before reading upload and audio bodies.
  - **Evidence**:
    - 31 route files destructure `await req.json()` without validation. In `/api/llm` this leaves `model` typed `any` ([llm/route.ts:103](../app/api/llm/route.ts#L103)), which is how the P03 bug compiled.
    - Client messages, including `system` roles, are passed to the model unchecked ([llm/route.ts:430](../app/api/llm/route.ts#L430)).
    - Speech-to-text reads the whole body ([stt/route.ts:16-27](../app/api/stt/route.ts#L16-L27)) before its 15 MB check ([:68](../app/api/stt/route.ts#L68)). Knowledge upload has no size limit at all ([upload/route.ts:13](../app/api/knowledge/upload/route.ts#L13)).
  - **Why**: Validation turns a class of runtime bugs into 400 responses or compile errors, and stops clients from supplying their own system prompt.
  - **Done when**:
    - `/api/llm` returns 400 for a `system` role or a missing `messages` array.
    - Oversized uploads are rejected before the body is read.

### R02-M2 — Requests rewrite server-wide settings

- [ ] Pass RAG preferences as per-request options instead of writing them to `process.env`.
  - **Evidence**: [llm/route.ts:105-111](../app/api/llm/route.ts#L105-L111) calls `applyMemoryRuntimePreferencesToEnv`. That function sets `RAG_HYBRID`, `RAG_CHUNKING`, `RAG_TOKEN_BUDGET` and `RAG_SUMMARY_FREQUENCY` ([preferences.ts:73-80](../app/lib/memory/preferences.ts#L73-L80)).
  - **Why**: The most recent request sets behavior for the whole server, including background work already running.
  - **Done when**: no request-handling code under `app/` assigns to `process.env`.

### R02-M3 — Retrieved text carries system-prompt authority, and the tool allowlist only controls what the model is told

- [ ] Move memory, case, knowledge and evidence blocks out of the system prompt into a clearly delimited context message. Make the executor refuse tools that `getTools()` doesn't list, and respect the user's Tools toggle.
  - **Evidence**:
    - Retrieved content is appended to the system prompt at:
      - [llm/route.ts:224](../app/api/llm/route.ts#L224) (memory)
      - [:302](../app/api/llm/route.ts#L302) (case)
      - [:372](../app/api/llm/route.ts#L372) (knowledge)
      - [:393](../app/api/llm/route.ts#L393) (evidence)
      - [:413](../app/api/llm/route.ts#L413) (references)
    - [executor.ts:35-42](../app/lib/tools/executor.ts#L35-L42) runs any tool name in its handler map without checking `getTools()`. So `ENABLE_GENERIC_TOOLS` only controls what the model is told about. When the loop runs, the calculator and weather handlers execute regardless; only code-exec checks its own flag.
    - The strategy overrides the UI's Tools toggle (`enableTools = strategyDecision.enableTools`, [llm/route.ts:194](../app/api/llm/route.ts#L194)).
  - **Why**: This shares a root cause with H8: untrusted text carries instruction-level authority, and "disabled" tools can still run (COMPLIANCE_AUDIT risk 3). Fix H8 before honoring the toggle.
  - **Done when**: a test shows the executor refusing a tool that `getTools()` doesn't list, and the system prompt contains no retrieved text.

### R02-M4 — Token budgets ignore the model's context window

- [ ] Read each `llama-server`'s `n_ctx` from `/props`, size `max_tokens` and injected context to fit, and truncate knowledge chunks.
  - **Evidence**:
    - The workflow requests `maxTokens: 16000` ([workflowStrategy.ts:135](../app/lib/strategy/implementations/workflowStrategy.ts#L135)). The ensemble uses `Math.max(4000, maxTokens || 8000)` ([ensemble.ts:107](../app/lib/strategy/workflows/ensemble.ts#L107)), so each model is asked for 16,000 output tokens. Meditron-7B is built on Llama-2-7B, whose context window is 4,096 tokens.
    - Knowledge chunks are inserted untruncated ([llm/route.ts:368](../app/api/llm/route.ts#L368)); only memory has a token budget. Nothing reads `/props`.
  - **Why**: Overflow shows up as silently truncated output, not as an error.
  - **Done when**: each request logs that prompt tokens plus `max_tokens` fit within that server's `n_ctx`.

### R02-M5 — Chroma's data is probably not persisted to `.data/chroma`, and there's no way to rebuild it

- [ ] Confirm where the container writes (`docker inspect chromadb`), fix the volume mount, and pin the image tag. Add a `memory:reindex` script built on the existing `getPendingEmbeddings` ([sqlite.ts:1101](../app/lib/memory/storage/sqlite.ts#L1101)).
  - **Evidence**:
    - All 82 messages are marked `success` in `embedding_metadata`, yet `.data/chroma` is empty.
    - `chroma-start` mounts `.data/chroma` at `/chroma/chroma` on `chromadb/chroma:latest` ([package.json:25](../package.json#L25)). Chroma 1.x images store data under `/data`, so the vectors are probably inside the container's own filesystem. Docker wasn't running during the audit, so this wasn't confirmed.
    - `getPendingEmbeddings` and the `BACKFILL_CHUNKS` setting have no callers.
  - **Why**: Removing the container would lose every vector, with no way to rebuild them from SQLite.
  - **Done when**: `.data/chroma` grows after a chat turn, and `npm run memory:reindex` rebuilds the collection from SQLite.

### R02-M6 — The reference data is empty out of the box

- [ ] Seed the bundled reference items and guideline templates at startup, idempotently (for example from `instrumentation.ts`). Ship an import script for ICD-10-CM, which is public domain. Document an import path for CPT, which is AMA-licensed (import it, don't bundle it), and for drugs.
  - **Evidence**:
    - `ensureDefaults` seeds only `knowledge_sources` ([clinicalKnowledgeBase.ts:144-176](../app/lib/knowledge/clinicalKnowledgeBase.ts#L144-L176)).
    - `seedReferenceItems` and `seedGuidelineTemplates` run only from `POST /api/knowledge/references` and `POST /api/knowledge/sync` ([sync/route.ts:36-37](../app/api/knowledge/sync/route.ts#L36-L37)). [instrumentation.ts](../instrumentation.ts) doesn't seed anything.
    - The code tables accept bulk inserts (`POST /api/codes/{icd10,cpt,drugs}`), but no data ships for them.
    - The local database has 0 rows in `icd10_codes`, `cpt_codes`, `drug_formulary`, `knowledge_documents`, `knowledge_evidence` and `clinical_reference_items`. So the knowledge, evidence and reference sections of the prompt never fire.
  - **Why**: Out of the box, code lookup returns nothing and every answer is ungrounded.
  - **Done when**: a fresh `.data/` has rows in `clinical_reference_items` after the first start, and `GET /api/codes/icd10` returns results after the import script runs.

### R02-M7 — Dead code, and features the README advertises that don't exist

- [ ] Remove the following, or wire them up, and make the README match:
  - [DicomViewer.tsx](../components/DicomViewer.tsx) (459 lines), with its `@cornerstonejs/core`, `@cornerstonejs/tools` and `dicom-parser` dependencies
  - [VoiceOrb.tsx](../components/VoiceOrb.tsx) (215 lines)
  - the dl-codegen module
  - the `analyze` and `test:coverage` scripts (fix or delete)
  - **Evidence**:
    - Neither component is imported anywhere. DicomViewer is the only importer of the cornerstone and dicom-parser packages, which still get Dependabot PRs (#22). The README advertises a DICOM viewer, but the case page stores only imaging metadata.
    - dl-codegen: both API routes return 410 ([predict/route.ts](../app/api/dl-codegen/predict/route.ts)). Nothing outside `app/lib/dl-codegen/` (TypeScript, a Python server and a `requirements.txt`) calls into it.
    - `analyze` ([package.json:23](../package.json#L23)) runs `npx @next/bundle-analyzer dist`, but that package has no CLI and isn't wired into `next.config.ts`. `test:coverage` ([package.json:14](../package.json#L14)) fails with `MISSING DEPENDENCY @vitest/coverage-v8`.
    - Tools never run on today's request paths (H8).
  - **Why**: Extra code and dependencies to maintain, plus documentation a public reader will believe.
  - **Done when**: every feature in the README is reachable from the UI, and every `package.json` script runs.

### R02-M8 — The setup can't be reproduced from the repo

- [ ] Make a fresh clone reproducible:
  - Add `.nvmrc`, pinned to a Node version CI tests (20.19 or later, or 22.13 or later), and `"engines": { "node": "^20.19.0 || ^22.13.0 || >=24.0.0" }`.
  - Fix the README's "Node.js 18+" ([README.md:74](../README.md#L74)).
  - Commit a `.env.example`, adding `!.env.example` after `.env*` in [.gitignore:34](../.gitignore#L34).
  - Move the multi-model setup out of the git-ignored `docs/STARTUP.md` into tracked docs.
  - Add a `requirements.txt` for the voice workers.
  - **Evidence**:
    - Next 16 requires Node 20.9.0 or later, and the test stack is stricter: `jsdom` 29.1.1 requires `^20.19.0 || ^22.13.0 || >=24.0.0`.
    - The local `node_modules` was built under Node 23 (`NODE_MODULE_VERSION 131`), so two test files fail under Node 24 (137) and the Track-C tests skip (L6).
    - The code reads 82 environment variables, and 72 of them aren't documented in the README or SETUP.
    - [ROADMAP_VERIFICATION.md](ROADMAP_VERIFICATION.md) cites the git-ignored `docs/STARTUP.md` as evidence (E5, E102).
    - The voice workers (`scripts/voice/*.py`) have no requirements file. The only install instruction is `pip install openai-whisper` in `app/lib/voice/README.md`.
  - **Why**: A fresh clone can't reproduce the working setup, and native-module drift silently disables tests.
  - **Done when**: `nvm use && npm ci && npm run test:run` passes on a fresh clone, and `.env.example` lists every variable the code reads.

### R02-M9 — No error boundaries, errors are hidden, and requests can't be cancelled

- [ ] Add `app/error.tsx`, `app/global-error.tsx` and `app/not-found.tsx`. Show the server's error message in Chat ([Chat.tsx:308](../components/Chat.tsx#L308)). Add a Cancel button backed by `AbortController`, and pass `req.signal` through to model calls.
  - **Evidence**:
    - `app/` has no `error.tsx`, `global-error.tsx`, `loading.tsx` or `not-found.tsx`.
    - Chat throws a generic `'API error'`, discarding the server's JSON `error`.
    - The `/api/llm` fetch has no abort signal ([Chat.tsx:286-306](../components/Chat.tsx#L286-L306)). The server doesn't watch `req.signal`, so an abandoned run keeps the GPU busy until the 10–20-minute timeout ([config.ts:4-6](../app/lib/llm/config.ts#L4-L6)).
    - The error status is chosen by matching message strings ([llm/route.ts:972-977](../app/api/llm/route.ts#L972-L977)).
  - **Why**: Every clinical query takes the slowest path, and that path gives the least feedback.
  - **Done when**: a thrown render error shows the boundary, and Cancel aborts the upstream `llama-server` request.

### R02-M10 — No tests at the API-route level

- [ ] Add route tests for `/api/llm` covering:
  - the response shape, including `conversationId` on every branch
  - `saveMessage` metadata
  - persistence with Memory off
  - conversation scoping

  Add unit tests for `decisionSupport.ts` and the shared FTS builder.
  - **Evidence**: none of the 43 API routes has a test, including the 981-line LLM route where P02 and P03 regressed. `decisionSupport.ts` (745 lines of deterministic rules) has no tests. `2e049a0` has a `decision-support.test.ts` for an earlier version of the module that could be adapted.
  - **Why**: The tests held up where the checklist didn't.
  - **Done when**: these tests run in CI.

## Phase 4 — Low / Enhancements

### R02-L1 — Modernize the security headers

- [ ] Drop the deprecated `X-XSS-Protection` header ([next.config.ts:38](../next.config.ts#L38)). Add `Content-Security-Policy`, `Referrer-Policy: no-referrer` and `Permissions-Policy: microphone=(self), camera=(), geolocation=()`.
  - **Why**: Defense in depth for a UI that displays patient data; voice input needs only the microphone.

### R02-L2 — Consolidate the six SQLite files

- [ ] Move the auxiliary stores into `orthoai.db`, or at least honor `MEMORY_DB_PATH`. Close connections on shutdown, reuse one connection in analytics, and delete the orphaned files.
  - **Evidence**:
    - Five modules open hard-coded `.data/*.db` paths and never close them:
      - [patternRecognition.ts:11](../app/lib/learning/patternRecognition.ts#L11)
      - [qualityPredictor.ts:11](../app/lib/learning/qualityPredictor.ts#L11)
      - [parameterTuner.ts:11](../app/lib/learning/parameterTuner.ts#L11)
      - [modeAnalytics.ts:18](../app/lib/domain/modeAnalytics.ts#L18)
      - [tracker.ts:34](../app/lib/strategy/analytics/tracker.ts#L34)
    - The strategy tables in `orthoai.db` have 0 rows; the data is in `strategy_analytics.db` (31 decisions, 45 outcomes).
    - [analytics/route.ts:46](../app/api/analytics/route.ts#L46) opens a new connection per strategy on every request.
    - `clinical_learning.db`, `subspecialty_specialization.db` and their `.test.db` copies were written by modules and tests that exist only on `feature/updates` (H1).
  - **Why**: One schema, migration, backup and deletion story instead of six.

### R02-L3 — Split the LLM route handler, and delete the dead client code

- [ ] Split the `POST` handler ([llm/route.ts:77-981](../app/api/llm/route.ts#L77-L981)) into separate modules:
  - request parsing
  - context assembly
  - the workflow branch
  - the streaming branch
  - the tool loop
  - persistence

  Remove Chat.tsx's dead streaming branch (P08, H1), and use the shared FTS builder (H4).
  - **Why**: The P02 and P03 regressions sit in a function of about 900 lines, too long to review reliably.

### R02-L4 — Bring the streaming path up to parity

- [ ] Send the `Authorization` header on streaming fetches ([llm/route.ts:561-569](../app/api/llm/route.ts#L561-L569)). Support streamed tool calls. Keep `temperature`, `top_p` and `tools` on tool-loop follow-up calls ([llm/route.ts:783-788](../app/api/llm/route.ts#L783-L788)).
  - **Evidence**: `stream` defaults to `true` ([llm/route.ts:94](../app/api/llm/route.ts#L94)) for non-workflow requests ([:191](../app/api/llm/route.ts#L191)). The UI always sends non-streaming requests ([Chat.tsx:284](../components/Chat.tsx#L284)), so only API clients that omit `stream` take this path.
  - **Why**: The least-tested path is the default for every caller other than the UI.

### R02-L5 — The consensus score measures topic similarity, not agreement

- [ ] Compare the diagnosis and plan extracted from each ensemble answer, instead of the similarity of the whole responses.
  - **Evidence**: the consensus score is the cosine similarity of whole-response embeddings, with a Jaccard fallback when embedding fails ([ensemble.ts](../app/lib/strategy/workflows/ensemble.ts)).
  - **Why**: Two answers about the same knee embed close together even when one says "operate" and the other says "don't".

### R02-L6 — Extra CI checks

- [ ] Add these checks:
  - Run `npm run benchmark:clinical:decision-support` in CI. It scores the rule-based engine and makes no model calls.
  - Add `python` to CodeQL's language matrix ([codeql.yml:22](../.github/workflows/codeql.yml#L22)).
  - Add a `pip` entry to Dependabot once M8 adds a requirements file.
  - Make the Track-C tests fail in CI instead of skipping.
  - **Evidence**:
    - CodeQL analyzes only `javascript-typescript`, while `scripts/voice/` and `app/lib/dl-codegen/` contain Python. Dependabot covers only `npm` and `github-actions`.
    - Track-C uses `describe.skip` when the SQLite binding fails to load ([memory.track-c.test.ts:82](../__tests__/memory.track-c.test.ts#L82)), which is what happens locally under Node 24 (9 skipped).
  - **Why**: These are cheap checks for code nothing checks today.

### R02-L7 — Small fixes

- [ ] Add a delete action for knowledge documents in the UI, and log case titles only in debug mode ([llm/route.ts:303](../app/api/llm/route.ts#L303)).
  - **Evidence**: `DELETE /api/knowledge/[id]` exists, but the UI only sends DELETE for profiles and cases (`LeftToolbar.tsx`, `CaseForm.tsx`).
  - **Why**: Removing a bad document shouldn't need a raw API call, and patient-identifying case titles shouldn't reach the server logs by default.

## REVIEW_01 reconciliation

> **Note 2026-12-01 (R02-H1):** current patch states are in [`plans/REVIEW_02_REMEDIATION.md`](../plans/REVIEW_02_REMEDIATION.md#review_01-reconciliation).

REVIEW_01 ticks all twelve patches as done. Their state at `9b3ae72`:

| Patch | State at `9b3ae72` | Evidence |
|---|---|---|
| P01 — route context signatures (R01-001) | Landed | `4b4d866` (2026-02-27) |
| P02 — workflow `conversationId` (R01-002) | **Missing** | [llm/route.ts:495-510](../app/api/llm/route.ts#L495-L510); fix only in `2e049a0` |
| P03 — `saveMessage` metadata (R01-003) | **Missing** | [llm/route.ts:480](../app/api/llm/route.ts#L480); fix only in `2e049a0` |
| P04 — mode interaction logging (R01-004, R01-005) | Landed | `0e72b7d` (2026-02-27); [llm/route.ts:483](../app/api/llm/route.ts#L483) |
| P05 — workflow-only analytics (R01-006) | **Missing** | [analytics/route.ts:41](../app/api/analytics/route.ts#L41); fix only in `2e049a0` |
| P06 — dashboard copy (R01-007) | Landed | `0e72b7d` (2026-02-27) |
| P07 — exclude `scripts/legacy` from type-check (R01-008) | Landed | `4b4d866` (2026-02-27) |
| P08 — remove dead streaming client code (R01-009) | **Missing** | [Chat.tsx:352-507](../components/Chat.tsx#L352-L507); fix only in `2e049a0` |
| P09 — timeout defaults (R01-010) | Landed | `26c89ec` (2026-02-06); [config.ts:4-6](../app/lib/llm/config.ts#L4-L6) and the README agree on 10–20 minutes |
| P10 — stale docs (R01-011) | **Partial** | `docs/TOOLBAR.md` is clean; [MODE_VOTING.md:82](../guides/MODE_VOTING.md#L82) and [voice/README.md:1](../app/lib/voice/README.md#L1) still say "Hacker Reign" |
| P11 — DL codegen gate (R01-012) | **Missing** | `ENABLE_DL_CODEGEN` and `dl-codegen-phase7.test.ts` exist only in `2e049a0` |
| P12 — rebuild `better-sqlite3` (R01-013) | **Drifted** | The local `node_modules` was built for Node 23, but Node 24 is active (2 test files fail) |

## What's solid

- **SQL and data integrity**: SQL is parameterized throughout, with no string-built queries. `orthoai.db` runs in WAL mode with `foreign_keys = ON` and cascading deletes ([sqlite.ts:186-187](../app/lib/memory/storage/sqlite.ts#L186-L187)).
- **Process handling**: voice workers are spawned with argument arrays and no shell ([jsonLineWorker.ts:118](../app/lib/voice/server/jsonLineWorker.ts#L118), [sttService.ts:347](../app/lib/voice/server/sttService.ts#L347)). The DL server binds to `127.0.0.1`.
- **No injection surfaces**: nothing uses `dangerouslySetInnerHTML` or `rehype-raw`. Model and knowledge-source endpoints come only from environment config, so request fields can't redirect server-side fetches.
- **Resilience**: circuit breakers, fallback models, bounded timeouts, and a shutdown registry that drains memory and voice services ([instrumentation.ts](../instrumentation.ts)).
- **Benchmarks**: the benchmark harness has explicit pass thresholds and a gating script (`npm run benchmark:clinical:gate`).
- **Baseline health**: all 91 tests pass on a clean install, and the type-check is clean.
- **No committed secrets**: no database or `.env` file has ever been committed.

## Appendix A — Reproducing the evidence

Build, lint and audit (clean checkout, Node 20):

```bash
npm ci
npm run build                 # fails: Turbopack, @chroma-core/default-embed
npx next build --webpack      # succeeds
npx eslint .                  # 13 errors, 6 warnings; without --fix, no files change
npm audit --omit=dev
```

GitHub and git state:

```bash
gh api 'repos/{owner}/{repo}/actions/workflows' --jq '.workflows[] | "\(.name)\t\(.state)"'
gh run list --limit 500 --json workflowName,conclusion \
  --jq 'group_by(.workflowName)[] | "\(.[0].workflowName): \(length) runs, \([.[].conclusion] | unique)"'
git merge-base --is-ancestor 2e049a0 main || echo "2e049a0 is not on main"
git branch -a --contains 2e049a0            # feature/updates only
git ls-remote --heads origin feature/updates # remote tip f915d1b
git rev-list --count f915d1b..feature/updates # 2 unpushed commits
```

The FTS5 operator bug:

```bash
sqlite3 :memory: <<'SQL'
CREATE VIRTUAL TABLE t USING fts5(content);
INSERT INTO t VALUES ('Patient was taken to the OR for ORIF of a distal radius fracture');
INSERT INTO t VALUES ('Nonoperative management; not a candidate for ORIF');
-- What the builders produce today:
SELECT count(*) FROM t WHERE t MATCH 'Patient OR taken OR to OR OR OR for OR ORIF';
--   → Runtime error: fts5: syntax error near "OR"
-- With each token quoted:
SELECT count(*) FROM t WHERE t MATCH '"Patient" OR "taken" OR "to" OR "OR" OR "for" OR "ORIF"';
--   → 2
SQL
```

The local data counts (read-only, aggregate counts only):

```bash
q() { sqlite3 "file:.data/$1.db?mode=ro&immutable=1" "$2"; }
q orthoai "SELECT n, count(*) FROM (SELECT conversation_id, count(*) n FROM messages GROUP BY conversation_id) GROUP BY n;"
q orthoai "SELECT (SELECT count(*) FROM conversation_summaries), (SELECT count(*) FROM icd10_codes), (SELECT count(*) FROM clinical_reference_items), (SELECT count(*) FROM search_queries), (SELECT count(*) FROM retrieval_metrics);"
q orthoai "SELECT embedding_status, count(*) FROM embedding_metadata GROUP BY 1;"
q strategy_analytics "SELECT response_quality, count(*) FROM strategy_outcomes GROUP BY 1;"
q quality_predictions "SELECT count(response_time_ms), min(response_time_ms), avg(response_time_ms), max(response_time_ms) FROM quality_history;"
q learning_patterns "SELECT count(*) FROM theme_feedback WHERE length(user_message) > 0;"
```

| Measure (2026-11-30) | Value |
|---|---|
| Conversations / messages | 35 / 82 |
| Conversations with two messages or fewer | 30 |
| Conversation summaries | 0 |
| `icd10_codes` / `cpt_codes` / `drug_formulary` rows | 0 / 0 / 0 |
| `knowledge_documents` / `knowledge_evidence` / `clinical_reference_items` rows | 0 / 0 / 0 |
| `search_queries` / `retrieval_metrics` rows (raw query text) | 122 / 36 |
| `theme_feedback` rows with full message text | 17 |
| Embeddings marked `success` / entries in `.data/chroma` | 82 / 0 |
| Strategy outcomes in `strategy_analytics.db` | 45, with four distinct quality values |
| Client-reported latency in `quality_history` | 16 rows, 1–42 ms, mean 8 ms |

---
**Total findings**: 4 critical, 8 high, 10 medium, 7 low
