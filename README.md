# OrthoAI

Local-first orthopedic clinical intelligence for clinicians. OrthoAI provides attending-level decision support for orthopedic workflows including clinical consults, surgical planning, complications/risk assessment, imaging diagnosis, rehabilitation/return-to-play protocols, and evidence briefs.

Built with privacy-first principles using local LLM inference (llama.cpp) and persistent memory with RAG (ChromaDB + SQLite).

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

- **Multi-Model Strategy System**: Intelligent model selection with ensemble voting, model chaining, and ML-driven quality prediction
- **RAG + Persistent Memory**: Long-term conversation memory with ChromaDB vector store and SQLite
- **Knowledge Base**: Ingest and retrieve orthopedic literature (PDF parsing, chunking, embeddings)
- **Patient Case Management**: Track cases with demographics, history, imaging, labs, and linked conversations
- **DICOM Viewer** (not wired in yet): `components/DicomViewer.tsx` is built on Cornerstone.js, but no page uses it. The case page lists imaging study records
- **Medical Coding**: ICD-10, CPT code lookup, and drug reference database
- **Voice Interface**: Speech-to-text input and text-to-speech output
- **Learning System**: Quality prediction, pattern recognition, and parameter tuning based on feedback
- **Code Execution** (off by default, not sandboxed): JavaScript runs through Node's `node:vm`, which is not a security boundary, so leave it disabled. The Python path runs on the server through Pyodide and cannot load ([REVIEW_02 H8](audits/REVIEW_02.md#r02-h8--the-code-execution-tools-sandbox-is-nodevm-and-its-python-path-cant-run))

## Architecture

```
OrthoAI/
├── app/
│   ├── api/              # Next.js API routes
│   │   ├── llm/          # LLM chat endpoint
│   │   ├── memory/       # Memory and consent APIs
│   │   ├── knowledge/    # Knowledge base APIs
│   │   ├── cases/        # Case management APIs
│   │   ├── codes/        # Medical coding APIs
│   │   ├── analytics/    # Usage analytics
│   │   └── ...
│   ├── lib/
│   │   ├── strategy/     # Multi-model orchestration
│   │   ├── domain/       # Mode detection and system prompts
│   │   ├── memory/       # SQLite + RAG memory system
│   │   ├── knowledge/    # Knowledge base and PDF parsing
│   │   ├── cases/        # Case management
│   │   ├── imaging/      # Imaging study records
│   │   ├── codes/        # ICD-10, CPT, drugs
│   │   ├── learning/     # ML-based quality prediction
│   │   ├── voice/        # Voice input/output
│   │   ├── tools/        # Calculator, code execution
│   │   └── llm/          # LLM configuration
│   ├── page.tsx          # Chat page
│   ├── analytics/        # Analytics page
│   ├── cases/            # Case list and case pages
│   ├── clinical/         # Clinical page
│   └── knowledge/        # Knowledge page
├── components/           # React components
│   ├── Chat.tsx          # Main chat interface
│   ├── CaseForm.tsx      # Case management UI
│   ├── DicomViewer.tsx   # DICOM image viewer (not used by a page yet)
│   ├── LearningDashboard.tsx  # Analytics dashboard
│   └── ...
└── .data/                # Local data storage
    ├── orthoai.db        # Main SQLite database
    ├── *.db              # Analytics and learning databases
    └── chroma/           # Folder mounted into the ChromaDB container
```

## Prerequisites

- **Node.js** 24 (pinned in `.nvmrc` and `engines`; CI reads `.nvmrc`)
- **llama.cpp** (for local LLM inference)
- **Docker Desktop** (for ChromaDB)
- **Hugging Face account** (for model downloads)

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

### 3. Start the LLM Server (BioMistral 7B)

```bash
llama-server \
  --hf-repo tensorblock/BioMistral-7B-GGUF \
  --hf-file BioMistral-7B-Q4_K_M.gguf \
  --alias biomistral-7b-instruct \
  --port 8080
```

Verify the server is running:
```bash
curl http://127.0.0.1:8080/v1/models
```

### 4. Optional: a Second Model Server

The chat workflow runs on BioMistral alone. Meditron was removed from the app (D24) because it gave no answer on any benchmark case (M17). To add a second model to the draft round, start it on its own port with its own alias:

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
  --alias nomic-embed-text \
  --port 8081
```

### 6. Configure Environment

Create `.env.local` in the project root:

```bash
# LLM Configuration
LLM_BASE_URL=http://127.0.0.1:8080/v1
LLM_DEFAULT_MODEL=biomistral-7b-instruct
# Optional second model (step 4). Leave both lines out to run on BioMistral alone.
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
| `LLM_DEFAULT_MODEL` | `biomistral-7b-instruct` | Default model for inference |
| `LLM_SECOND_MODEL` | unset | Alias of an optional second model for the draft round. Unset: BioMistral drafts alone |
| `LLM_BASE_URL_<MODEL>` | unset (uses `LLM_BASE_URL`) | Server for one model, for example `LLM_BASE_URL_MY_SECOND_MODEL` |
| `LLM_API_KEY` | `llama.cpp` | API key (if required) |
| `LLM_REQUEST_TIMEOUT_MS` | `1800000` | Time limit for each model call, limited to 600000–1800000 (10 to 30 minutes). A larger value is reported and cut to 30 minutes |
| `EMBEDDING_BASE_URL` | Same as `LLM_BASE_URL` | Embedding server URL |
| `EMBEDDING_MODEL` | `nomic-embed-text` | Embedding model name |
| `MEMORY_DB_PATH` | `./.data/orthoai.db` | SQLite database path |
| `CHROMA_HOST` | `localhost` | ChromaDB host |
| `CHROMA_PORT` | `8000` | ChromaDB port |

### Recommended Models

**Primary (clinical decision support)**:
- BioMistral 7B (Q4_K_M or Q5_K_M quantization)

**Second ensemble model**: none by default. Set `LLM_SECOND_MODEL` to add one (see step 4).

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
| `npm run lint` | Run ESLint **and rewrite files** (`--fix`). To check only, run `npx eslint .` |
| `npm run type-check` | TypeScript type checking |
| `npm run test` | Run tests in watch mode |
| `npm run test:run` | Run tests once |
| `npm run test:coverage` | Does not run: `@vitest/coverage-v8` is not declared |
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
| `npm run analyze` | Does not work: it calls `@next/bundle-analyzer`, which has no command |

## Key Modules

### Strategy System (`app/lib/strategy/`)
Multi-model orchestration with:
- **Workflow Strategy**: Combined ensemble + chain execution
- **Quality Prediction**: ML-based response quality forecasting
- **Parameter Tuning**: Automatic temperature/token optimization
- **A/B Testing**: Strategy experiment framework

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
Continuous improvement:
- Pattern recognition for successful interactions
- Quality prediction before generation
- Parameter optimization based on outcomes

## Technology Stack

- **Framework**: Next.js 16 (App Router)
- **UI**: React 19, Tailwind CSS 4
- **LLM**: llama.cpp (OpenAI-compatible API)
- **Vector Store**: ChromaDB
- **Database**: SQLite (better-sqlite3)
- **Imaging**: Cornerstone.js, dicom-parser (viewer not wired in yet)
- **Math**: math.js
- **Code Execution** (off by default): `node:vm` for JavaScript; Pyodide, server-side, for Python (cannot load)
- **3D Rendering**: Three.js
- **Validation**: Zod

## API Routes

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/llm` | POST | Chat completions with streaming |
| `/api/memory/consent` | GET/POST | Memory consent management |
| `/api/memory/metrics` | GET/POST | Memory system statistics and metrics cleanup |
| `/api/knowledge` | GET/POST | Knowledge base CRUD |
| `/api/cases` | GET/POST | Case management |
| `/api/codes/icd10` | GET/POST | ICD-10 code lookup and entry |
| `/api/codes/cpt` | GET/POST | CPT code lookup and entry |
| `/api/codes/drugs` | GET/POST | Drug reference lookup and entry |
| `/api/analytics` | GET | Usage analytics |
| `/api/feedback` | POST | User feedback submission |
| `/api/profile` | GET/POST/DELETE | User profile management |

## Privacy

OrthoAI is designed for local-first operation:
- All LLM inference runs locally via llama.cpp, when the model URLs point at servers on this machine
- Data stored locally in SQLite and ChromaDB
- No external API calls for core functionality
- Explicit consent required for profile memory features

Some features do send data off the machine:
- **Research mode** (off by default) sends the text of each chat message to PubMed (NCBI) as the search term, including any patient details in it. Cochrane results are searched through the same service ([REVIEW_02 H3](audits/REVIEW_02.md#r02-h3--research-mode-sends-raw-messages-to-pubmed-and-a-date-cursor-starves-later-searches))
- **Remote evidence search** on the Knowledge page, and evidence sync, send their query to PubMed
- **Tools** (off by default): the weather tool sends a city name to OpenWeather

The app has no authentication. See the network exposure note under [Installation](#7-start-chromadb-vector-store).

## Legal Disclaimer

See [DISCLAIMER.md](DISCLAIMER.md). OrthoAI is not medical advice and does not replace independent clinical judgment.

## License

See [LICENSE.md](LICENSE.md) for details.
