# Login, roles, ownership and encryption (design)

Type: spec
Status: approved by the operator 2026-12-07 (R1-52, R1-53, R1-54); built the same day. Section 11 lists where the build differs from this design
Written: 2026-12-07 on `feat/review-01-phase-8-login-and-roles`, from `main` at `8361d0c`

Nothing in this document is built yet. The approval of this design is the first step of [R1-52](../plans/REVIEW_01_REMEDIATION.md). Section 9 lists what still needs a decision.

## 1. Decisions already made

| Source | Decision |
|--------|----------|
| Q11, D15 | Several users from day one; no second user until this phase is done |
| Q13 | US market; scope the work to US rules |
| Q14 | Review in three tiers: developers and AI, then medical-field reviewers, then clinicians |
| Q23 | Only this computer can reach the app until login passes its tests |
| Q26 | Encrypt the app's own files before anyone else uses it |
| D1, D2 | One chat per patient; Memory searches only that patient's chats |
| D10, D11, D19 | The operator approves lessons; a lesson needs 7 patients, counted within one user's patients |
| D28 | Approval levels are set by the operator outside the app; no request can raise one |
| Operator, 2026-12-07 | **Reviewers see no patient data.** **Encrypted disk image for the data folder.** **Local accounts, created by the operator with a script, no sign-up page.** |

## 2. What exists today

- 47 `route.ts` files under `app/api` and 7 pages. There is no `proxy.ts`, no `middleware.ts`, no password, no session and no cookie. Anyone who can reach the port can read every patient.
- `package.json` starts `next dev` and `next start` on all interfaces. [R02-C3](../plans/REVIEW_02_REMEDIATION.md) (bind to loopback) is still unchecked, so this phase finishes it first.
- A patient owns its chats through `conversations.owner_case_id` (migration 018) and `validateChatScope` in `app/lib/cases/scope.ts`. Nothing says which person owns a patient.
- The memory store already has a `sessions` table with a `user_id`. It tracks chat context, not login, and stays as it is. Login sessions get their own table.
- Patient data lives in `.data/orthoai.db` and the Chroma folder `.data/chroma` (a Docker server, `npm run chroma-start`). The lessons are in `.data/lessons.db`. Smaller learning and analytics databases (`mode_analytics.db`, `learning_patterns.db`, `parameter_tuning.db`, `quality_predictions.db`, `strategy_analytics.db`) sit beside them; `lessons.db` is created on first use.

## 3. Users and roles

Three roles, stored on the user row. A user has exactly one.

| Role | Can do | Cannot do |
|------|--------|-----------|
| `clinician` | Everything about their own patients: cases, chat, imaging, knowledge upload, decision support, feedback, corrections, voice, codes | See another clinician's patients; approve lessons; see other users |
| `reviewer` | Open the lessons screen, read lessons with their checks and the **count** of supporting patients, read flagged answers (answer text with no patient link) | Open any patient, chat, imaging study or correction text; call any patient or chat route |
| `operator` | Everything a reviewer can, plus approve, reject, undo and edit lessons (D10) | Raise an approval level (that stays outside the app, D28); read a patient's data unless they also own it |

An operator who is also treating patients has two accounts, one for each job. This keeps "who may approve a lesson" apart from "who owns patients".

**Accounts.** There is no sign-up page and no admin screen. The operator runs `scripts/auth/create-user.mjs --name ... --role ...` in a terminal on this computer. The script asks for a password twice without echoing it and never accepts one on the command line. A second script resets a password and disables or deletes a user. The first run for an existing database can claim every existing patient for the new user (section 5).

## 4. Passwords and sessions

- **Hash:** `scrypt` from Node's `crypto` (no new dependency), a random 16-byte salt per user, cost parameters stored beside the hash so they can be raised later, compared with `timingSafeEqual`. Minimum length 12.
- **Session:** a random 32-byte token sent in a cookie named `orthoai_session`: `HttpOnly`, `SameSite=Strict`, `Path=/`, and `Secure` whenever the request is HTTPS. Only the SHA-256 of the token is stored (`auth_sessions`: token hash, user id, created, last seen, expires). A stolen database copy does not give a usable session.
- **Lifetime:** 12 hours idle timeout and 7 days absolute. Logging out, disabling a user, or a password reset deletes that user's sessions.
- **Sign-in limits:** after 5 failed attempts for one user name, further attempts wait with a doubling delay (up to 15 minutes). Every failure and success is written to `auth_events` (user name, time, result; never the password).
- **Cross-site requests:** every request that changes anything (POST, PUT, PATCH, DELETE) must carry an `Origin` header that matches the host, or it is refused with 403. `SameSite=Strict` is the second layer.
- **Tables:** `users` (id, name, role, password hash and parameters, disabled flag, created) and `auth_sessions` and `auth_events`, in a new migration in the patient store.

## 5. Guarding every route and page

Two layers, so a forgotten route cannot be open:

1. **`proxy.ts`** (Next 16's replacement for `middleware.ts`) runs for every page and API request. It rejects a request whose `Host` is not the loopback address or a configured name, passes the public paths in the next point, and answers 401 for an API request (or redirects a page to `/login`) when the session cookie is missing. It only checks that a cookie is present. It does not trust it.
2. **Each route handler** calls `requireUser(request, { roles: [...] })` first. That function looks up the token hash, checks expiry and the disabled flag, checks the role against the route's list, and returns the user or a 401 or 403 response. Roles are listed per route in code, not by a naming convention.

**Public paths:** `/login`, `/api/auth/login`, `/api/health` (it must return no patient or user data; this is checked in a test) and the static files Next serves. Nothing else.

**A test that cannot be skipped:** it reads every `route.ts` under `app/api`, and fails if any exported handler does not call `requireUser` and the file is not on the public list. It then calls every route with no cookie and expects 401, and with a wrong-role cookie and expects 403. A new route cannot be added without passing it.

**Route to role map** (the first draft, finished when building):

| Routes | Roles |
|--------|-------|
| `cases`, `imaging`, `llm`, `feedback`, `knowledge`, `memory`, `profile`, `subspecialty`, `analytics`, `performance`, `clinical/decision-support`, `codes`, `stt`, `tts`, `piper-tts` | `clinician` |
| `lessons` GET | `reviewer`, `operator` |
| `lessons` POST, `lessons/run` | `operator` |
| `dl-codegen` | `operator` (it stays off by default) |
| `auth/login`, `health` | public |
| `auth/logout`, `auth/me` | any signed-in role |

## 6. Ownership (R1-53)

- **Patients.** `patient_cases` gets `owner_user_id` (not null after the migration). Every `CaseManager` method takes the user and filters by it. Opening, listing, linking, exporting, deleting, imaging, events, decision support and learning corrections for a patient that is not the user's return 404, not 403, so a user cannot learn which ids exist.
- **Chats.** A chat's owner is its patient's owner. `validateChatScope` gets the user and refuses when the patient's owner is someone else. A no-patient chat gets `owner_user_id` on `conversations`, so it is not shared either.
- **Memory and search.** Both the SQLite search and the Chroma copy carry the owner user id in their metadata. `resolveSearchableConversationIds` limits to the user's conversations first, then applies D2. Knowledge documents a clinician uploads belong to that clinician; the published reference sources are shared.
- **Lessons.** `lesson_sources` already links a lesson to patients. The 7-patient count is within one user's patients (D19), so each patient-origin lesson records the user whose patients support it, and only that user's chats receive it. A benchmark-origin lesson (made-up cases, D22) has no owner and applies to everyone. Making a lesson shared across users is not part of this phase: it needs the operator's approval of a separate rule.
- **Analytics.** `mode_analytics` and the other learning databases get the user id on each row they write, and read only that user's rows. Reviewers see the lessons screen's flagged answers without any patient or user link.
- **Existing data.** Migration step one adds the column as nullable. Running `create-user.mjs --claim-existing` sets every existing patient, conversation and analytics row to the first user. The app refuses to start the patient store while any owner is null.

**Tests (the "done when" of R1-53).** Two clinicians, A and B, each with patients, chats and a Chroma copy. For every route that takes or returns patient data, A's session gets 404 for B's patient. A's list, open, search, Memory retrieval, export, delete and learning call return none of B's rows. A lesson supported only by B's patients is not in A's prompt, and a lesson store listing for a reviewer shows no patient names or text.

## 7. Encryption (R1-54, Q26)

Patient data lives in one folder, so one mechanism covers all of it.

- **What is encrypted.** The whole `.data` folder, including `orthoai.db`, `lessons.db`, the smaller learning and analytics databases, `.data/chroma`, backups, and the model-run logs, lives on an AES-256 encrypted macOS disk image (a sparse bundle created with `hdiutil`). `npm run data:setup` creates it and moves the folder in. The path stays `.data`, as a link to the mounted image, so no code path changes.
- **Key.** A random 256-bit passphrase is stored in the macOS Keychain, in the login keychain item `orthoai-data`. It is never written to the repository, to `.env`, or to the data folder. The image file is `~/OrthoAIData.sparsebundle`, outside the repository.
- **Start-up.** `npm run data:mount` reads the key from the Keychain and mounts the image. The app and the Chroma container refuse to start if `.data` is not the mounted image, so they can never create a second, unencrypted copy by accident. The check is a marker file inside the image.
- **What it protects against.** A copied database file, a copied `.data` folder, a stolen or imaged disk with the image closed, and a backup sent somewhere else. **What it does not protect against:** another process or person using this account while the image is mounted. Login (sections 4 and 5) covers that.
- **Backup.** `npm run data:backup` copies the closed `.sparsebundle` and writes a separate, printed recovery passphrase. A backup is unreadable without that passphrase. The recovery passphrase is stored away from this computer, by the operator.
- **Key loss.** If the Keychain item is lost and no recovery passphrase exists, the data cannot be read by anyone, and the answer is to restore from a backup and the passphrase that goes with it. This is written in a short runbook in `guides/`.
- **Tests and checks.** A script test mounts a throw-away image created in a temp folder, opens it with the wrong passphrase (must fail), with the right one (must succeed), and shows the raw image bytes contain none of a known marker string. The start-up refusal is tested with a folder that is not the image. The app tests run unchanged against a plain folder, because the guard is controlled by `ORTHOAI_REQUIRE_ENCRYPTED_DATA`, which is on in the npm start scripts and off only under `vitest`.

## 8. Binding to this computer (finishes R02-C3)

- `next dev` and `next start` run with `-H 127.0.0.1`. Chroma is published as `-p 127.0.0.1:8000:8000`.
- The `proxy.ts` host check refuses any other `Host`.
- Done when `lsof -nP -iTCP -sTCP:LISTEN` shows the app and port 8000 on `127.0.0.1` only. This stays true after login lands: remote access is a separate decision, made only after the sign-in tests pass (R1-52, "keep binding to this computer").

## 9. Needs a decision before building

These are my choices, in the doc so you can overrule them:

1. **Operator and clinician are separate accounts** (section 3). The other option is one account with both roles.
2. **Patient-origin lessons apply only to the user whose patients support them** (section 6). A shared lesson needs a separate approval rule later.
3. **12-hour idle and 7-day absolute session limits, minimum password length 12** (section 4).
4. **404, not 403, for another user's patient** (section 6).
5. **Disk image is created at `~/OrthoAIData.sparsebundle`** (section 7). A different location is fine.

## 10. Build order, if approved

1. R02-C3 loopback binding and the host check.
2. Migration: `users`, `auth_sessions`, `auth_events`, nullable `owner_user_id` columns. The `create-user` script. Login and logout routes, the login page, `requireUser`, `proxy.ts`, and the every-route test (R1-52).
3. Ownership: filters on every query, Chroma metadata, lesson source user, analytics user. The two-clinician tests (R1-53).
4. Disk image scripts, start-up guard, tests, and the key-loss and backup runbook (R1-54).
5. In a browser, on a copy with separate data (as the plan's closing checks require): sign in as each role, and try the forbidden pages and another user's patient.

## 11. As built (2026-12-07): differences from the design above

The approved choices (roles, local accounts, encrypted disk image, reviewer sees no patient data, and the five items in section 9) were built as written. These details changed or were decided while building. Operator: please overrule any you disagree with.

1. **Cross-site check.** A present `Origin` header must match the host. With no `Origin` (command line, tests) a request is refused only if the browser marks it `Sec-Fetch-Site: cross-site`. Section 4 said an `Origin` was always required; that would block `curl`, the account tests and the benchmark scripts. `SameSite=Strict` is the second layer.
2. **50 routes, not 47.** The three login routes (`/api/auth/login`, `logout`, `me`) are new. Public: `/login`, `/api/auth/login`, and `/api/health`, which tells a visitor with no session only the status and the time.
3. **Analytics databases are not per user.** `mode_analytics.db`, `learning_patterns.db`, `parameter_tuning.db`, `quality_predictions.db` and `strategy_analytics.db` hold counts, modes, model names, scores and times, no patient ids or question text, and stay shared. Section 6 said each row would carry a user id. The one exception to look at: `theme_feedback` has a legacy `user_message` column, and the older rows are the 175 that R1-40 clears. Say if you want these split by user anyway.
4. **Memory settings stay shared.** The retrieval settings (`rag_*` preferences: hybrid search, chunking, token budget, summary frequency) are one set for the app. The profile and its consent are per user.
5. **Message search copies carry no owner label.** The vector search for messages is limited to a list of conversation ids that SQLite builds from the signed-in user's chats, so a copy of another user's chat is never named. Only a profile copy carries `owner_user_id` in its metadata (section 6 said all copies would).
6. **Shared guidelines.** The guidelines the app installs (`knowledge_guideline_versions`) have owner `shared`: every user can read them, none can delete them. The app's own storage-limit cleanup still removes any document, as before.
7. **One key, no separate recovery passphrase.** `data:setup` makes one random key, keeps it in the Keychain, and shows it once for the operator to store away. A backup is a copy of the closed image and needs that same key (section 7 said "a separate, printed recovery passphrase").
8. **Reviewer pages.** A reviewer who opens a clinician page sees the page, and every request that page makes is refused with 403. Only the sign-in page sends each role to its own screen.
9. **Lessons.** A lesson gets `owner_user_id` in `lessons.db` (a user id, never a patient id). The learning round groups corrections by user and topic, so the 7-patient count never mixes users. The lessons screen does not send the owner to the browser.
10. **Not part of this phase:** `chroma-start` cannot change a container made before this change (its port stays on every interface until the operator removes and recreates it: see the guide). A pre-existing bug found on the way: `chunkText` in `app/lib/knowledge/index.ts` never ends once its last chunk reaches the end of the text, so uploading a document fails; the ownership tests write document rows directly.
