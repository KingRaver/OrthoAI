# OrthoAI

Local-first orthopedic clinical intelligence for clinicians. OrthoAI provides attending-level decision support for orthopedic workflows including clinical consults, surgical planning, complications/risk assessment, imaging diagnosis, rehabilitation/return-to-play protocols, and evidence briefs.

Built with privacy-first principles using local LLM inference (llama.cpp) and persistent memory with RAG (ChromaDB + SQLite).

**Status: beta testing.** The app runs on one computer, on `127.0.0.1` only, behind a local login with encrypted data storage. Plans and their status are in [plans/README.md](plans/README.md); what changed, and when, is in [CHANGELOG.md](CHANGELOG.md).

## Features

### Clinical Interaction Modes

OrthoAI automatically detects context and adapts to seven specialized workflows:

| Mode | Description |
|------|-------------|
| **Clinical Consult** | Attending-level assessment with specific diagnosis, treatment recommendations, and next steps |
| **Treatment Decision** | Conservative vs surgical decision support with named procedures and evidence-based criteria |
| **Surgical Planning** | Operative approach, technique, implant selection, and contingency planning |
| **Complications & Risk** | Risk stratification, prevention strategies, and complication management algorithms |
| **Imaging Dx** | Imaging interpretation with clinical correlation and next imaging recommendations |
| **Rehab / RTP** | Phase-based rehabilitation protocols with objective progression criteria |
| **Evidence Brief** | Rapid evidence and guideline summaries for clinical decision-making |

### Core Capabilities

- **Workflow Strategy**: One registered strategy. Simple requests use the primary model (`LLM_DEFAULT_MODEL`). Others get a draft round (with an optional second model), a refine step and a review step. Votes do not change its settings (D16, [app/lib/learning/README.md](app/lib/learning/README.md))
- **Accounts and Roles**: Local accounts made by the operator with a script (`clinician`, `reviewer`, `operator`), a signed-in session for every page and API route, and patient data owned per clinician ([specs/LOGIN_AND_ROLES.md](specs/LOGIN_AND_ROLES.md))
- **Encrypted Data**: `.data` lives on an encrypted disk image that the app requires to be mounted ([guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md))
- **RAG + Persistent Memory**: Long-term conversation memory with ChromaDB and SQLite. Use **No-store chat** for a temporary conversation without saved messages, metrics or feedback. Open **Manage saved chats** to delete an individual conversation and its search copies.
- **Knowledge Base**: On the Knowledge page, upload PDF, text or Markdown files or paste text, search it, and delete your own documents. Bundled references and guideline frameworks are loaded at the first start
- **Patient Case Management**: Track cases with demographics, history, imaging study records and linked conversations
- **DICOM Viewer**: Open an uncompressed grayscale DICOM file on a case page and zoom it. The file is not saved. Pan, window/level adjustment and measurements are not built yet
- **Medical Coding**: The Codes page searches ICD-10, CPT and drugs. The data is imported by you ([guides/SETUP.md](guides/SETUP.md#medical-codes)); none ships with the app
- **Chat tools**: Calculator and optional weather lookup. Removed the JavaScript and Python chat executors.
- **Voice Interface**: Speech-to-text input and text-to-speech output
- **Feedback and Pattern Tracking**: Thumbs up/down votes are stored, and a "not helpful" vote flags the answer for review. Quality scores come from explicit votes. Answer latency is measured on the server. Parameter tuning is stopped (R1-50)
- **Lessons (private learning)**: Reviewers' corrections become general lessons. Each one passes a local privacy check, a support check across at least 7 patients of one clinician, and a benchmark drift check before use. The operator approves lessons on the `/lessons` page. Real patients stay out of learning unless switched in on the case page ([specs/PRIVATE_LEARNING.md](specs/PRIVATE_LEARNING.md))

## Architecture

```
OrthoAI/
├── app/
│   ├── api/              # Next.js API routes
│   │   ├── auth/         # Login, logout, current user
│   │   ├── llm/          # LLM chat endpoint
│   │   ├── memory/       # Memory, consent and preferences APIs
│   │   ├── knowledge/    # Knowledge base, evidence and sync APIs
│   │   ├── cases/        # Case management, case chat, learning, export, deletion
│   │   ├── lessons/      # Lessons, guidance and learning runs
│   │   ├── imaging/      # Imaging study records, annotations, comparisons
│   │   ├── codes/        # Medical coding APIs
│   │   ├── clinical/     # Decision support
│   │   ├── analytics/    # Usage analytics
│   │   ├── stt/, tts/, piper-tts/  # Voice
│   │   └── ...           # feedback, profile, health, performance, subspecialty, dl-codegen
│   ├── lib/
│   │   ├── auth/         # Users, sessions, route guards
│   │   ├── strategy/     # Workflow strategy and model orchestration
│   │   ├── domain/       # Mode detection and system prompts
│   │   ├── memory/       # SQLite + RAG memory system
│   │   ├── knowledge/    # Knowledge base and PDF parsing
│   │   ├── cases/        # Case management
│   │   ├── clinical/     # Decision support, subspecialty weights
│   │   ├── imaging/      # Imaging study records
│   │   ├── codes/        # ICD-10, CPT, drugs
│   │   ├── learning/     # Votes, pattern tracking, learning runs, research terms
│   │   ├── lessons/      # Lesson store, privacy and support checks, approval
│   │   ├── benchmarks/   # Clinical reasoning benchmark and scorer
│   │   ├── voice/        # Voice input/output
│   │   ├── tools/        # Calculator and weather
│   │   ├── system/       # Encrypted-data guard
│   │   └── llm/          # LLM configuration
│   ├── page.tsx          # Chat page
│   ├── login/            # Sign-in page
│   ├── analytics/        # Analytics page
│   ├── cases/            # Case list and case pages
│   ├── clinical/         # Clinical page
│   ├── codes/            # Medical code lookup page
│   ├── knowledge/        # Knowledge page
│   └── lessons/          # Lessons review page (reviewer and operator)
├── components/           # React components
│   ├── Chat.tsx          # Main chat interface
│   ├── CaseForm.tsx      # Case management UI
│   ├── DicomViewer.tsx   # DICOM image viewer, opened from a case page (DicomPanel.tsx)
│   ├── LearningDashboard.tsx  # Analytics dashboard
│   └── ...
├── proxy.ts              # Guards every page and API request (host check, session cookie)
├── scripts/              # auth, data (encrypted image, Chroma), privacy helper, benchmarks, review loop
├── __tests__/            # Vitest tests
├── guides/, specs/, plans/, audits/, research/, incidents/  # Documentation (see Documentation)
└── .data/                # Local data storage (on the encrypted image)
    ├── orthoai.db        # Main SQLite database
    ├── lessons.db        # General lessons, nothing about any patient
    ├── *.db              # Analytics and learning databases
    └── chroma/           # Folder mounted into the ChromaDB container
```

## Prerequisites

- **Node.js** 24 (pinned in `.nvmrc` and `engines`; CI reads `.nvmrc`)
- **llama.cpp** (for local LLM inference)
- **Docker Desktop** (for ChromaDB)
- **Hugging Face account** (for model downloads)
- **macOS** for the encrypted data image (`npm run data:setup` uses a disk image and the Keychain)
- **Python 3** for the privacy helper, which is optional. Without it no lesson passes the privacy check, so none is created ([guides/SETUP.md](guides/SETUP.md#9-optional-the-privacy-helper-for-learning))

## Installation

### 1. Clone and Install Dependencies

```bash
git clone <repo-url>
cd OrthoAI
npm install
```

### 2. Install llama.cpp

```bash
brew install llama.cpp
```

### 3. Start the LLM Server (Qwen3.5-9B)

```bash
llama-server \
  --hf-repo unsloth/Qwen3.5-9B-GGUF \
  --hf-file Qwen3.5-9B-Q4_K_M.gguf \
  --no-mmproj \
  --alias qwen3.5-9b \
  --port 8080 \
  -c 16384 \
  --reasoning off
```

`-c 16384` is the largest size the app allows for this model ([Context size](guides/CONFIGURATION.md#context-size)), and `--reasoning off` matches how it was scored (M28). `--no-mmproj` skips the image add-on, which the app does not use.

Verify the server is running:
```bash
curl http://127.0.0.1:8080/v1/models
```

### 4. Optional: a Second Model Server

The chat workflow runs on the primary model alone. Meditron was removed from the app (D24) because it gave no answer on any benchmark case (M17). To add a second model to the draft round, start it on its own port with its own alias:

```bash
llama-server \
  -m /path/to/your-second-model.gguf \
  --alias my-second-model \
  --port 8082
```

Verify:
```bash
curl http://127.0.0.1:8082/v1/models
```

Then set `LLM_SECOND_MODEL=my-second-model` and `LLM_BASE_URL_MY_SECOND_MODEL=http://127.0.0.1:8082/v1` (step 6). Skip this step to run without one.

### 5. Start the Embedding Server (Nomic Embed)

```bash
llama-server \
  --hf-repo nomic-ai/nomic-embed-text-v1.5-GGUF \
  --hf-file nomic-embed-text-v1.5.Q5_K_M.gguf \
  --embedding \
  -ub 2048 \
  --alias nomic-embed-text \
  --port 8081
```

### 6. Configure Environment

Create `.env.local` in the project root ([.env.example](.env.example) lists every variable):

```bash
# LLM Configuration
LLM_BASE_URL=http://127.0.0.1:8080/v1
# Without these two lines the app asks for biomistral-7b-instruct.
LLM_DEFAULT_MODEL=qwen3.5-9b
LLM_FALLBACK_MODELS=qwen3.5-9b
# Optional second model (step 4). Leave both lines out to run on the primary model alone.
# LLM_SECOND_MODEL=my-second-model
# LLM_BASE_URL_MY_SECOND_MODEL=http://127.0.0.1:8082/v1
EMBEDDING_BASE_URL=http://127.0.0.1:8081/v1
EMBEDDING_MODEL=nomic-embed-text

# Storage Configuration
MEMORY_DB_PATH=./.data/orthoai.db
CHROMA_HOST=127.0.0.1
CHROMA_PORT=8000
```

### 7. Start ChromaDB (Vector Store)

> **Network exposure (changed 2026-12-07):** `npm run dev` and `npm run start` listen on `127.0.0.1` only, and every page and API route needs a signed-in user ([guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md)).

Mount the encrypted data image (`npm run data:mount`), then:

```bash
npm run chroma-start
```

This creates a `chromadb` container from `chromadb/chroma:1.4.1` on `127.0.0.1:8000` with `.data/chroma` mounted at `/data`. If a `chromadb` container already exists, it is checked first and refused if its image, mount, data path or port differ. Do not remove an existing container until you have backed it up: see [guides/SETUP.md](guides/SETUP.md#replacing-a-container-that-was-refused).

### 8. Run the Application

```bash
npm run auth:users -- create <name> --role clinician   # once. Add --claim-existing if the computer already has data
npm run data:setup                                      # once: an encrypted disk image for .data
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and sign in. `npm run dev` refuses to run unless `.data` is on the mounted encrypted image (`npm run data:mount`); see [guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md).

## Configuration

Every environment variable is listed in [guides/CONFIGURATION.md](guides/CONFIGURATION.md).

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `LLM_BASE_URL` | `http://localhost:8080/v1` | OpenAI-compatible LLM server URL |
| `LLM_DEFAULT_MODEL` | `biomistral-7b-instruct` | Primary model. Set it to `qwen3.5-9b` (step 6) |
| `LLM_FALLBACK_MODELS` | `biomistral-7b-instruct` | Models tried when the primary one fails. Set it to `qwen3.5-9b` (step 6) |
| `LLM_SECOND_MODEL` | unset | Alias of an optional second model for the draft round. Unset: the primary model drafts alone |
| `LLM_BASE_URL_<MODEL>` | unset (uses `LLM_BASE_URL`) | Server for one model, for example `LLM_BASE_URL_MY_SECOND_MODEL` |
| `LLM_LESSON_DRAFT_MODEL` | `qwen3.5-9b` | Model that drafts lessons from corrections |
| `LLM_API_KEY` | `llama.cpp` | API key (if required) |
| `LLM_REQUEST_TIMEOUT_MS` | `1800000` | Time limit for each model call, limited to 600000–1800000 (10 to 30 minutes). A larger value is reported and cut to 30 minutes |
| `EMBEDDING_BASE_URL` | Same as `LLM_BASE_URL` | Embedding server URL |
| `EMBEDDING_MODEL` | `nomic-embed-text` | Embedding model name |
| `MEMORY_DB_PATH` | `./.data/orthoai.db` | SQLite database path |
| `CHROMA_HOST` | `localhost` | ChromaDB host |
| `CHROMA_PORT` | `8000` | ChromaDB port |

### Recommended Models

**Primary (clinical decision support)**:
- Qwen3.5-9B Q4_K_M (`qwen3.5-9b`), chosen by the operator on 2026-12-07 after scoring four local models (M28 in [plans/REVIEW_01_REMEDIATION.md](plans/REVIEW_01_REMEDIATION.md))

**Second ensemble model**: none by default. Set `LLM_SECOND_MODEL` to add one (see step 4).

**Lesson drafting**: Qwen3.5-9B Q4_K_M (`qwen3.5-9b`), chosen by the operator on 2026-12-07. Used only when learning runs. See [guides/CONFIGURATION.md](guides/CONFIGURATION.md#learning-lessons).

**Embeddings**:
- Nomic Embed Text v1.5

## Scripts

Tests, checks and benchmarks are described in [guides/TESTING.md](guides/TESTING.md).

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development server on `127.0.0.1`. Needs a signed-in user, and `.data` on the encrypted image |
| `npm run build` | Build for production |
| `npm run start` | Start production server on `127.0.0.1`. Same rules as `dev` |
| `npm run auth:users -- <command>` | Create, disable, reset or list users (the only way to make an account) |
| `npm run data:setup`, `data:mount`, `data:unmount`, `data:status`, `data:backup` | The encrypted data image |
| `npm run lint` | Check files with ESLint |
| `npm run lint:fix` | Apply ESLint autofixes |
| `npm run type-check` | TypeScript type checking |
| `npm run test` | Run tests in watch mode |
| `npm run test:run` | Run tests once |
| `npm run test:coverage` | Run tests once with a coverage report |
| `npm run preview` | Build, then start the production server |
| `npm run codes:import -- icd10\|cpt\|drugs <file>` | Load medical codes ([guides/SETUP.md](guides/SETUP.md#medical-codes)) |
| `npm run memory:reindex` | Rebuild the vector database from SQLite ([guides/SETUP.md](guides/SETUP.md#rebuilding-the-vector-database)) |
| `npm run chroma-start` | Create or start the ChromaDB container. Refuses unless `.data` is on the encrypted image, and refuses an existing container whose image, mount, data path or port is not the expected one (R1-60) |
| `npm run chroma-stop` | Stop ChromaDB container |
| `npm run memory:fts:check` | Check full-text index integrity |
| `npm run memory:fts:rebuild` | Rewrite the full-text index, after a backup |
| `npm run memory:canary:report` | Retrieval and summary report |
| `npm run memory:benchmark:retrieval` | Retrieval latency gate |
| `npm run benchmark:clinical:decision-support` | Run deterministic clinical benchmark against `/api/clinical/decision-support` |
| `npm run benchmark:clinical:llm` | Run LLM clinical benchmark against `/api/llm` |
| `npm run benchmark:clinical:all` | Run both benchmark targets and write report to `audits/reports/` |
| `npm run benchmark:clinical:gate` | Release gate: fail on threshold miss or regression |
| `npm run benchmark:cases:lint` | Check the benchmark case files |
| `npm run review-loop` | Build-time review loop for developers ([guides/REVIEW_LOOP.md](guides/REVIEW_LOOP.md)) |
| `npm run analyze` | Build and write bundle size reports to `.next/analyze/` |

## Key Modules

### Strategy System (`app/lib/strategy/`)
Model orchestration with:
- **Workflow Strategy** (the only registered strategy): complexity below 30 goes to the primary model alone. Otherwise the primary model (and the optional second model) draft, one draft is selected using subspecialty weights, and the primary model refines and reviews it
- **Fixed settings**: temperature, token limit and tool use are fixed rules; votes do not change them
- Other strategies in `implementations/` (adaptive, cost, speed, quality, complexity) are in the repository but not registered, so they do not run

### Memory System (`app/lib/memory/`)
Persistent conversation memory:
- **SQLite Storage**: Conversations, messages, summaries, user profiles
- **RAG Retrieval**: Semantic search via ChromaDB embeddings
- **Auto-Summarization**: Periodic conversation summaries for long-term recall
- **Profile Memory**: User preferences with explicit consent

### Domain Detection (`app/lib/domain/`)
Automatic context detection:
- Mode classification based on keywords and patterns
- Domain-specific system prompts
- Complexity scoring for model selection

### Knowledge Base (`app/lib/knowledge/`)
Literature management:
- PDF parsing and chunking
- Document metadata (subspecialty, diagnosis tags)
- Hybrid search (FTS + vector similarity)

### Learning System (`app/lib/learning/`)
- **Votes and flags**: a vote is stored and a "not helpful" vote flags the answer for review
- **Pattern recognition**: orthopedic themes in interactions
- **Quality prediction**: logged with each interaction, and does not change the reply
- **Parameter tuning**: stopped (R1-50, D16)
- **Learning runs**: a weekly scheduler, started only when the app is idle, drafts lessons from corrections; `POST /api/lessons/run` starts one by hand
- **Research terms** (`researchTerms.ts`): cuts a question down to approved medical terms before anything is sent to PubMed

### Lessons (`app/lib/lessons/`)
General lessons drawn from corrections, kept in `.data/lessons.db`:
- **Privacy checks**: a local detector (OpenMed), rules and word lists keep patient details out
- **Support and drift checks**: a lesson needs at least 7 supporting patients of one clinician, passes a source check, and must not lower benchmark scores. Lessons stay pending until the checks pass
- **Approval**: set by `LESSON_AUTONOMY_LEVEL` outside the app (`0` by default: the operator approves every lesson). Active lessons are added to answers, at most 5 and 1,200 characters each answer
- Reviewers see lessons and a count of supporting patients, never patient records

## Technology Stack

- **Framework**: Next.js 16 (App Router)
- **UI**: React 19, Tailwind CSS 4
- **LLM**: llama.cpp (OpenAI-compatible API)
- **Vector Store**: ChromaDB
- **Database**: SQLite (better-sqlite3)
- **Imaging**: Cornerstone.js, dicom-parser
- **Math**: math.js
- **3D Rendering**: Three.js
- **Validation**: Zod

## API Routes

| Endpoint | Method | Description |
|----------|--------|-------------|
Every route needs a signed-in user, except `/api/auth/login`. Each route also limits the roles that may call it ([specs/LOGIN_AND_ROLES.md](specs/LOGIN_AND_ROLES.md)).

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/auth/login`, `/api/auth/logout` | POST | Sign in and out |
| `/api/auth/me` | GET | The signed-in user |
| `/api/llm` | POST | Chat completions with streaming |
| `/api/memory/consent` | GET/POST | Memory consent management |
| `/api/memory/preferences` | GET/POST | Memory preferences |
| `/api/memory/metrics` | GET/POST | Memory system statistics and metrics cleanup |
| `/api/memory/ops` | GET | Memory operations status |
| `/api/knowledge` | GET/POST | Knowledge base list and entry |
| `/api/knowledge/[id]` | GET/DELETE | One knowledge record |
| `/api/knowledge/upload`, `/search`, `/references`, `/sources` | POST, POST, GET/POST, GET/POST | Upload, search, references and sources |
| `/api/knowledge/evidence`, `/api/knowledge/sync` | GET/POST | Evidence search and sync. Remote queries send only approved terms |
| `/api/memory/conversations` | GET/DELETE | List your saved chats and delete one by `id` |
| `/api/cases` | GET/POST | Case list and creation |
| `/api/cases/[id]` | GET/PATCH/DELETE | One case |
| `/api/cases/[id]/chat`, `/dashboard`, `/events`, `/export`, `/link`, `/deletion-preview` | mixed | Case chat history, dashboard, timeline events, export, conversation link, and a preview of what deleting the patient removes |
| `/api/cases/[id]/decision-support` | GET/POST | Decision support for the case |
| `/api/cases/[id]/learning`, `/learning/corrections` | GET/POST | The case's learning summary, corrections and experiments, and recording a correction |
| `/api/clinical/decision-support` | POST | Decision support (used by the benchmark) |
| `/api/lessons` | GET/POST | List lessons, and approve, edit, reject or undo (operator) |
| `/api/lessons/guidance` | GET/POST | Operator: search cached evidence articles, and approve the exact sentences lessons may cite |
| `/api/lessons/run` | POST | Start a learning run by hand |
| `/api/imaging`, `/api/imaging/[id]` | GET/POST, GET/PATCH/DELETE | Imaging study records |
| `/api/imaging/[id]/annotations`, `/annotations/[id]`, `/comparisons`, `/templates` | mixed | Annotations, comparisons and report templates |
| `/api/codes/icd10` | GET/POST | ICD-10 code lookup and entry |
| `/api/codes/cpt` | GET/POST | CPT code lookup and entry |
| `/api/codes/drugs` | GET/POST | Drug reference lookup and entry |
| `/api/analytics` | GET | Usage analytics |
| `/api/feedback` | POST | User feedback submission |
| `/api/profile` | GET/POST/DELETE | User profile management |
| `/api/subspecialty` | GET/POST | Subspecialty weights |
| `/api/stt`, `/api/tts`, `/api/piper-tts` | POST, POST, GET/POST | Speech-to-text and text-to-speech |
| `/api/health`, `/api/performance` | GET | Health and performance reports |
| `/api/dl-codegen/train`, `/predict` | POST | Code-completion module. Off by default (HTTP 410) |

## Privacy

OrthoAI is designed for local-first operation:
- All LLM inference runs locally via llama.cpp, when the model URLs point at servers on this machine
- Data stored locally in SQLite and ChromaDB, in `.data` on an encrypted disk image the app requires to be mounted
- The app listens on `127.0.0.1` only. Every page and API route needs a signed-in user, and a clinician sees only their own patients
- No external API calls for core functionality
- A Content-Security-Policy lets the browser load from and send to this app only
- Explicit consent required for profile memory features
- Real patients are out of learning unless switched in on the case page. A lesson never holds patient details, and reviewers see no patient data

Some features do send data off the machine:
- **Research mode** (off by default) cuts each message down to at most 8 medical terms, shows them, and sends only those to PubMed (NCBI), and only after you allow it for the session. Names, numbers, dates and codes are dropped, and if the terms cannot be checked the search stays local. Cochrane results are searched through the same service (R1-51; the original finding is [REVIEW_02 H3](audits/REVIEW_02.md#r02-h3--research-mode-sends-raw-messages-to-pubmed-and-a-date-cursor-starves-later-searches))
- **Remote evidence search** on the Knowledge page, and evidence sync, send only approved terms to PubMed. A scheduled custom query runs only with a recorded approval (R1-63)
- **Tools** (off by default): the weather tool sends a city name to OpenWeather

Sign-in, roles and the encrypted data image are described in [guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md). Remote access is not supported. See the network exposure note under [Installation](#7-start-chromadb-vector-store).

## Documentation

| Folder | What it holds |
|--------|---------------|
| [guides/](guides/README.md) | Setup, configuration, testing, accounts and encrypted data, and operation runbooks |
| [specs/](specs/README.md) | How the system must behave: login and roles, private learning, the clinical reasoning benchmark |
| [plans/](plans/README.md) | Open and closed plans, including the REVIEW_01 and REVIEW_02 remediation |
| [audits/](audits/README.md) | Review and audit findings, with evidence |
| [research/](research/) | Model and feature research |
| [incidents/](incidents/) | Incident write-ups |
| [CHANGELOG.md](CHANGELOG.md) | What changed, and when |

Module notes sit beside the code: [memory](app/lib/memory/README.md), [strategy](app/lib/strategy/README.md), [learning](app/lib/learning/README.md) and [domain](app/lib/domain/README.md).

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs lint, type-check, tests and build on Node 24 for pull requests to `main`.

## Legal Disclaimer

See [DISCLAIMER.md](DISCLAIMER.md). OrthoAI is not medical advice and does not replace independent clinical judgment.

## License

See [LICENSE.md](LICENSE.md) for details.
