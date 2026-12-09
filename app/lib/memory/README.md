# Memory System

Type: spec
Status: complete
Last verified: 2026-12-01 at `531386f`

A local-first memory system with persistent conversation history, semantic and optional full-text retrieval, conversation summaries and a consent-gated user profile.

## Overview

The OrthoAI memory system provides long-term memory for the local LLM:

1. **SQLite Storage**: Conversations, messages, chunks, summaries, profile, preferences and metrics (17 migrations)
2. **RAG**: Vector search through ChromaDB, with an OpenAI-compatible embedding server
3. **Hybrid Retrieval** (off by default): Adds FTS5/BM25 full-text search and code identifier matching, then reranks
4. **Chunking** (off by default): Chunk-level retrieval for long messages
5. **Conversation Summaries**: Every 5 assistant messages by default, only with profile consent
6. **User Profile**: Five fields, only with consent

Memory data is stored on this machine, and text is sent to the model and embedding servers set by `LLM_BASE_URL` and `EMBEDDING_BASE_URL`. Outside the memory system, Research mode sends medical terms taken from a chat message to PubMed and Cochrane, only after you approve them. See [Security & Privacy](#security--privacy).

## Architecture

```
┌─────────────────────────────────────────────────┐
│       User Message through Chat UI              │
└────────────────────┬────────────────────────────┘
                     │
     ┌───────────────▼───────────────┐
     │  MemoryManager (Orchestrator) │
     │  - Coordinates subsystems     │
     │  - Routes requests            │
     └───────────────┬───────────────┘
                     │
     ┌───────────────┼───────────────┐
     │               │               │
     ▼               ▼               ▼
┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│   Storage    │ │     RAG      │ │  Analytics   │
│  (SQLite)    │ │  (Chroma +   │ │ (Retrieval   │
│              │ │  llama.cpp)  │ │  Metrics)    │
│ • Messages   │ │              │ │              │
│ • Chats      │ │ • Embeddings │ │ • Latency    │
│ • Metadata   │ │ • Similarity │ │ • Sources    │
│ • Prefs      │ │ • Search     │ │ • Queries    │
└──────────────┘ └──────────────┘ └──────────────┘
     │               │               │
     └───────────────┼───────────────┘
                     │
     ┌───────────────▼───────────────┐
     │  Enhanced LLM Prompt          │
     │  System + Retrieved Context   │
     └───────────────┬───────────────┘
                     │
     ┌───────────────▼───────────────┐
     │  llama.cpp LLM (Inference)    │
     └───────────────┬───────────────┘
                     │
     ┌───────────────▼───────────────┐
     │  Response + Save to Memory    │
     └───────────────────────────────┘
```

## Directory Structure

```
app/lib/memory/
├── index.ts                      # MemoryManager (main public API)
├── schemas.ts                    # TypeScript types & interfaces
├── config.ts                     # Variables and defaults
├── preferences.ts                # Saved retrieval preferences
├── chunking.ts                   # Message chunking
├── metrics.ts                    # Retrieval metrics
├── ops.ts                        # Operation counters
├── fetch.ts                      # Timeouts and retries
├── debug.ts                      # Debug logging
│
├── storage/
│   ├── index.ts                  # Storage singleton
│   └── sqlite.ts                 # SQLite implementation
│
├── rag/
│   ├── index.ts                  # RAGManager (orchestrator)
│   ├── embeddings.ts             # LocalEmbeddings (text → vectors)
│   ├── retrieval.ts              # ChromaRetrieval (vector and full-text search)
│   └── rerank.ts                 # Hybrid reranking
│
├── migrations/                   # init.sql first, then 002–017 in name order
│
└── README.md                     # This file
```

`MemoryManager.initialize()` applies pending migrations. The folder also creates tables used by other modules (cases, knowledge, codes, imaging, clinical learning, benchmarks).

## Core Features

### 1. Conversation Management

Store and retrieve conversation history:

```typescript
import { getMemoryManager } from '@/app/lib/memory';

const memory = getMemoryManager();
await memory.initialize();

// Create a new conversation
const conversation = memory.createConversation(
  'ACL reconstruction consult',
  'biomistral-7b-instruct'
);

// Save messages (each one is queued for embedding)
await memory.saveMessage(
  conversation.id,
  'user',
  'Graft options for a revision ACL reconstruction?'
);

await memory.saveMessage(
  conversation.id,
  'assistant',
  'Options include ...',
  { model_used: 'biomistral-7b-instruct', tokens_used: 150 }
);

// Retrieve messages
const messages = memory.getConversationMessages(conversation.id);
const recent = memory.getConversationMessages(conversation.id, { limit: 10, order: 'desc' });
```

### 2. Semantic Search (RAG)

Retrieve related messages for a query:

```typescript
const augmented = await memory.augmentWithMemory(
  'rehab after meniscal repair',
  5,               // topK
  conversation.id  // optional
);

// Append the retrieved context to your own system prompt
systemPrompt += memory.buildMemoryContextBlock(augmented);
```

Retrieval is limited to one owner's conversations (R1-06). The owner is found from the conversation ID, never from the question:

- A conversation that belongs to a patient searches only that patient's conversations.
- A conversation with no patient, or no conversation ID, searches only the conversations that have no patient and are not excluded from search.
- An unknown conversation ID finds nothing.
- There is no search across everything, and no fallback to one when the owner's conversations have no match.

The saved profile (with consent) is a separate search. Dense results below a similarity of 0.3 are dropped.

Every reply from `/api/llm`, including a combined workflow reply and an error reply, carries `conversationId` (R1-08), and the chat keeps a separate conversation for each patient (R1-07). A request whose patient and conversation do not match is refused before anything is saved or searched (R1-04). [REVIEW_02 C2](../../../audits/REVIEW_02.md#r02-c2--workflow-replies-drop-conversationid-so-memory-searches-every-conversation) is addressed by R1-04, R1-06 and R1-08.

### 3. Strategy Analytics

Strategy decisions and outcomes are recorded by [`strategy/analytics/tracker.ts`](../strategy/analytics/tracker.ts) in `.data/strategy_analytics.db`, not by `MemoryManager`. The memory database has strategy tables and `SQLiteStorage` methods for them, which nothing calls.

### 4. User Preferences

Preferences are stored through `SQLiteStorage`, not `MemoryManager`:

```typescript
import { getStorage } from '@/app/lib/memory';

const storage = getStorage();
storage.setPreference('memory_rag_token_budget', 1200, 'number');
const preference = storage.getPreference('memory_rag_token_budget');
const all = storage.getAllPreferences();
```

The saved retrieval preferences (`memory_rag_hybrid`, `memory_rag_chunking`, `memory_rag_token_budget`, `memory_rag_summary_frequency`) replace the matching variables when memory initializes. The values sent with a chat request replace them for the whole server. `GET` and `POST /api/memory/preferences` read and save them.

### 5. Conversation Summaries

Summaries are generated in the background, from the last 10 messages, after every N assistant messages in a conversation. They require profile consent.

```typescript
const summary = memory.getConversationSummary(conversation.id);
console.log(summary?.summary);
```

A summary is embedded and retrieved with its conversation.

**Configuration:**
```env
RAG_SUMMARY_FREQUENCY=5  # Every N assistant messages (0 = disabled)
```

### 6. User Profile Management

A single profile, stored as text, used only with consent:

```typescript
// Grant memory consent
await fetch('/api/memory/consent', {
  method: 'POST',
  body: JSON.stringify({ consent: true })
});

// Create or update the profile
await fetch('/api/profile', {
  method: 'POST',
  body: JSON.stringify({
    consent: true,
    profile: [
      'clinicalFocus: sports medicine',
      'researchFocus: tendon healing',
      'preferredEvidence: RCTs',
      'dataSources: PubMed',
      'notes: ...'
    ].join('\n')
  })
});

// Read and clear it
await fetch('/api/profile').then(r => r.json());
await fetch('/api/profile', { method: 'DELETE' });
```

Turning consent off deletes the profile and its embedding.

**UI Integration:**
- Profile editor and consent toggle in the LeftToolbar component
- Persisted in SQLite (`user_profile` table)

### 7. Hybrid Retrieval System

Combines dense and lexical search. Off by default.

1. Dense search: vector similarity through ChromaDB
2. Full-text search: BM25 through SQLite FTS5
3. Code matching: identifiers such as camelCase, snake_case and function names
4. Reranking: `α × dense + β × bm25 + γ × code_match`

**Configuration:**
```env
RAG_HYBRID=true             # Default: false
RAG_RERANK_ALPHA=0.6        # Dense (semantic) weight
RAG_RERANK_BETA=0.3         # BM25 (lexical) weight
RAG_RERANK_GAMMA=0.1        # Code identifier weight
```

Triggers keep the FTS5 index up to date. Queries containing uppercase `OR`, `AND` or `NOT` can fail ([REVIEW_02 H4](../../../audits/REVIEW_02.md#r02-h4--full-text-search-fails-on-uppercase-or-and-and-not)).

### 8. Retrieval Metrics

Each retrieval can record its latency, source counts and **query text**.

```typescript
const { summary } = await fetch('/api/memory/metrics?days=7').then(r => r.json());
console.log(summary.totalQueries, summary.avgLatencyMs, summary.maxLatencyMs);

// Delete metrics older than METRICS_RETENTION_DAYS (nothing runs this automatically)
await fetch('/api/memory/metrics', {
  method: 'POST',
  body: JSON.stringify({ action: 'cleanup' })
});
```

**Configuration:**
```env
METRICS_RETENTION_DAYS=30   # Age limit used by the cleanup action
```

## Installation & Setup

The full setup, including the model servers and ChromaDB, is in [`guides/SETUP.md`](../../../guides/SETUP.md).

### 1. Install Dependencies

```bash
npm ci
```

### 2. Configure Environment Variables

Create or update `.env.local`:

```env
MEMORY_DB_PATH=./.data/orthoai.db
CHROMA_HOST=127.0.0.1
CHROMA_PORT=8000
EMBEDDING_BASE_URL=http://127.0.0.1:8081/v1
EMBEDDING_MODEL=nomic-embed-text
```

Retrieval defaults:

| Variable | Default |
|----------|---------|
| `RAG_HYBRID` | `false` |
| `RAG_CHUNKING` | `false` |
| `RAG_TOKEN_BUDGET` | `1000` |
| `RAG_SUMMARY_FREQUENCY` | `5` |
| `RAG_METRICS_ENABLED` | `true` |
| `RAG_METRICS_SAMPLE_RATE` | `1` |
| `RAG_SEARCH_QUERY_LOGGING` | `true` |
| `RAG_SEARCH_QUERY_SAMPLE_RATE` | `1` |
| `RAG_RERANK_ALPHA` / `BETA` / `GAMMA` | `0.6` / `0.3` / `0.1` |
| `METRICS_RETENTION_DAYS` | `30` |

All memory variables are listed in [`guides/CONFIGURATION.md`](../../../guides/CONFIGURATION.md#memory).

### Track E release gate commands

```bash
# 24h runtime reliability report
npm run memory:canary:report -- --hours=24

# Dense-only vs hybrid vs chunked latency benchmark
npm run memory:benchmark:retrieval -- --hours=24 --min-samples=20
```

Release checklist and rollback procedure:
- [`guides/MEMORY_RELEASE_CHECKLIST.md`](../../../guides/MEMORY_RELEASE_CHECKLIST.md)

### 3. Start the Embedding Server

```bash
llama-server \
  --hf-repo nomic-ai/nomic-embed-text-v1.5-GGUF \
  --hf-file nomic-embed-text-v1.5.Q5_K_M.gguf \
  --embedding \
  --alias nomic-embed-text \
  --port 8081
```

### 4. Initialize Memory System

The app calls this at startup ([`instrumentation.ts`](../../../instrumentation.ts)). Elsewhere:

```typescript
import { initializeMemory } from '@/app/lib/memory';

await initializeMemory();
```

Initialization errors are logged, not thrown.

## How It Works

### Vector Normalization

Embeddings are vectors of numbers (e.g., `[0.245, -0.891, 0.123, ...]`). The system automatically normalizes them to unit length for consistent similarity scoring:

```
Normalized = Vector / ||Vector||
where ||Vector|| = sqrt(sum(x_i^2))
```

**Benefits:**
- Consistent similarity scores (cosine similarity ranges from -1 to 1)
- Fair comparisons regardless of input length
- Numerical stability

### Conversation Flow Example

```
User: "How should I stage rehab after a rotator cuff repair?"
  │
  ├─► Memory augments the query
  │   Searches only that owner's conversations (the patient's, or those with no patient)
  │   Finds: an earlier related message
  │
  ├─► Enhanced system prompt is created
  │   [Memory Context] block goes in a delimited context message before the question (R02-M3), not in the system prompt
  │
  ├─► llama.cpp generates the response
  │   Uses the system prompt with memory context
  │
  └─► Response is saved and embedded
      For future retrieval
```

### Component Details

#### SQLite Storage ([storage/sqlite.ts](storage/sqlite.ts))

**Stores:**
- Conversation metadata (title, model, date, tags)
- Individual messages (content, role, tokens)
- User preferences (settings, system config)
- Embedding tracking (which messages are in Chroma)
- Message chunks, summaries, the user profile and retrieval metrics

**Why SQLite?**
- No external services (fully local)
- ACID compliance (data integrity)
- Easy to extend with PostgreSQL
- Familiar SQL for queries

#### RAG System ([rag/](rag/))

**How it works:**

```
Step 1: Text → Embedding (768 dimensions with nomic-embed-text)
  "How should I stage rehab?"
  → [0.245, -0.891, 0.123, ..., 0.456]

Step 2: Store in Chroma
  ID: msg_12345
  Embedding: [0.245, -0.891, ...]
  Metadata: { role: 'user', conversation_id: 'conv_1', ... }

Step 3: Similarity Search
  Query: "Rehab phases after cuff repair"
  → Embedding: [0.234, -0.879, ...]

  Similarity Score = Cosine similarity of normalized vectors
                   = 0.87 (very similar!)

  Result: the earlier message (87% match)
```

**Why Chroma?**
- Hybrid storage (embeddings + metadata)
- Built-in SQLite persistence
- Easy PostgreSQL migration with pgvector
- Simple API for scaling

## Database Schema

### Core Tables

**conversations**: Chat sessions
```sql
id, title, created_at, updated_at, model_used, total_tokens, summary, tags
```

**messages**: Individual messages
```sql
id, conversation_id, role, content, created_at, tokens_used,
tool_calls, tool_results, model_used, temperature
```

**user_preferences**: Key-value settings
```sql
key, value, created_at, updated_at, data_type
```

**embedding_metadata**: Track embedded messages
```sql
id, message_id, conversation_id, chroma_id,
created_at, embedding_status, error_message
```

`messages` also has `code_identifiers`.

**message_chunks**: Chunks of long messages
```sql
id, parent_message_id, conversation_id, chunk_index, chunk_kind,
content, language, token_estimate, created_at
```

**conversation_summaries** and **user_profile**
```sql
conversation_id, summary, updated_at, content_hash, embedding_status, error_message
id, profile, updated_at, content_hash, embedding_status, error_message
```

Other memory tables include `retrieval_metrics`, `search_queries`, `summary_health`, `summary_events` and the FTS5 indexes `messages_fts` and `chunks_fts`. See [`migrations/`](migrations/).

## Performance

### Latency (M4 MacBook Air 16GB)

| Operation | Time | Notes |
|-----------|------|-------|
| Embed text | 50-200ms | Depends on text length |
| RAG search | 10-50ms | Chroma is very fast |
| Save message | 5-10ms | SQLite is synchronous |
| Load last 10 msgs | <1ms | In-memory after first load |
| Total per request | +100-250ms | Added to LLM latency |

### Storage

| Data | Size per 1000 messages |
|------|----------------------|
| SQLite DB | ~5-10 MB |
| Chroma vectors | ~500 MB (768-dim) |
| Total | ~510 MB |

**Capacity**: Safely store **5,000+ conversations** with **100,000+ messages** locally.

## Configuration & Tuning

### Number of Similar Messages and Match Quality

The chat route asks for 5 results, and dense results need a similarity of at least 0.3. Neither has an environment variable; `RAG_TOP_K` and `RAG_SIMILARITY_THRESHOLD` are not read.

### Embedding Model Selection

`EMBEDDING_MODEL` (default `nomic-embed-text`) names the model served at `EMBEDDING_BASE_URL`.

**Warning:** when the embedding model or its dimension differs from the stored value, or no value is stored (for example with a new SQLite database), initialization **deletes the Chroma collection** and creates an empty one. Nothing rebuilds it.

## API Reference

```typescript
import { getMemoryManager } from '@/app/lib/memory';
const memory = getMemoryManager();

// === Initialization ===
await memory.initialize();

// === Conversations ===
memory.createConversation(title, model?)
memory.getConversation(id)
memory.getAllConversations(limit?, offset?)
memory.updateConversation(id, updates)
memory.deleteConversation(id)            // Deletes from SQLite and queues search cleanup

// === Messages ===
await memory.saveMessage(convId, role, content, metadata?)
memory.getConversationMessages(convId, options?)   // { limit?, order? }
memory.getConversationMessageCount(convId, role?)

// === RAG ===
await memory.augmentWithMemory(query, topK?, conversationId?)
memory.buildMemoryContextBlock(augmented)
memory.formatContextForLogging(augmented)

// === Summaries ===
await memory.generateConversationSummary(convId)
await memory.saveConversationSummary(convId, summary)
memory.getConversationSummary(convId)
memory.getSummaryHealth(convId)
memory.getSummaryEvents(limit?, conversationId?)

// === Profile and consent ===
await memory.saveUserProfile(profile, consent)
memory.getUserProfile()
await memory.clearUserProfile()
await memory.updateProfileConsent(consent)
memory.setProfileConsent(consent)
memory.isProfileConsentGranted()

// === System ===
await memory.getStats()
memory.getQueueDepths()
memory.getSummaryOperationalSnapshot(limit?)
await memory.waitForBackgroundIdle(timeoutMs?)
```

## Integration

The memory system is already wired into [`app/api/llm/route.ts`](../../api/llm/route.ts). For each request the route:

1. Applies any retrieval preferences sent with the request
2. Initializes memory, and creates a conversation if the request has no ID
3. When `useMemory` is on, puts retrieved context in a delimited context message in front of the newest question (not in the system prompt, R02-M3)
4. Saves the user message and the reply, **whether or not `useMemory` is on**

## PostgreSQL Migration

Not implemented: there is no PostgreSQL storage, and `DATABASE_URL` is not read. The schema is designed for a later migration:

### 1. Install pgvector Extension

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

### 2. Add Embedding Column

```sql
ALTER TABLE embedding_metadata
ADD COLUMN embedding vector(768);

CREATE INDEX ON embedding_metadata
USING ivfflat (embedding vector_cosine_ops);
```

### 3. Swap Storage Implementation

Create `storage/postgres.ts`:

```typescript
export class PostgresStorage {
  // Implement same interface as SQLiteStorage
  // But use node-postgres instead of better-sqlite3
}
```

Update `storage/index.ts`:

```typescript
const usePostgres = process.env.DATABASE_URL?.includes('postgres');
const storage = usePostgres
  ? new PostgresStorage(process.env.DATABASE_URL!)
  : new SQLiteStorage(dbPath);
```

**The beauty:** Code above storage layer needs zero changes!

## Security & Privacy

### Data Sensitivity

The memory system stores:
- User queries (exact questions to the LLM), in the conversation's messages. Since R1-40 the metrics and search tables no longer hold question text; rows written before then still do
- LLM responses (full conversation history)
- Metadata (topics, models used, timestamps)

Storage is on this machine, in SQLite and ChromaDB. Text goes to the model and embedding servers you configure. Outside this module:

- Research mode sends at most 8 medical terms taken from the message, never the message itself, and only after you approve them once per browser session (R1-51). If the term check cannot run, nothing is sent. The date-cursor problem in [REVIEW_02 H3](../../../audits/REVIEW_02.md#r02-h3--research-mode-sends-raw-messages-to-pubmed-and-a-date-cursor-starves-later-searches) is still open
- Scheduled literature jobs with a custom query store the approved medical terms and check that the terms still match before contacting the source (R1-63). Older custom jobs without an approval record show a review message and need to be submitted again. Jobs using the built-in public query still run.
- Feedback votes no longer copy your message into `.data/learning_patterns.db` (R1-40); the theme record holds the theme, model, quality score and the vote. Rows written before then still hold message text
- The app has no authentication, and the default run commands and `chroma-start` listen on every network interface; see [`guides/SETUP.md`](../../../guides/SETUP.md#7-start-chromadb-vector-store)

Turning memory off stops retrieval. It does **not** stop messages being saved and embedded.

### Best Practices

```bash
# .gitignore already excludes .data/ and *.db

# Control file permissions
chmod 600 .data/orthoai.db

# Back up with the app stopped (copy any -wal and -shm files too)
cp .data/orthoai.db .data/orthoai.db.backup
```

### Data Deletion

**A patient's chats are deleted with the patient (R1-38). There is still no way to delete one conversation on its own** ([REVIEW_02 H2](../../../audits/REVIEW_02.md#r02-h2--the-memory-toggle-doesnt-control-what-is-stored-and-theres-no-way-to-delete-data) is partly done).

`DELETE /api/cases/[id]?confirm=true` (`deleteCaseWithChats`, `app/lib/cases/deletion.ts`) deletes the patient, their conversations with the messages, chunks and summaries, the logged search text, and their imaging records in one transaction, then the logged question text in `theme_feedback` that is linked to those conversations. Without `confirm=true` nothing is deleted and the reply is a preview (HTTP 409). The SQLite transaction queues Chroma cleanup before it commits. The app attempts it immediately, retries at startup and periodically, and reports pending copies as a warning. Affected lessons are withheld from prompts until their support is rechecked.

`memory.deleteConversation(id)` removes the chat from SQLite and schedules the same search-copy cleanup. Clinicians can use **Manage saved chats** or call `GET /api/memory/conversations?page=1` and `DELETE /api/memory/conversations?id=<conversationId>`. The delete response contains `searchCopyPending` to report queued Chroma cleanup. The conversation allowlist excludes deleted and search-excluded messages, chunks and summaries while cleanup is pending. The R02-H2 migration scrubs query text from legacy search and retrieval metrics, and the theme-feedback store scrubs legacy user text on open. Earlier backups are outside this cleanup.

The profile and its embedding can be removed from the toolbar, by clearing it or turning memory off. Deleting the saved profile and recording its embedding removal happen in the same transaction. If Chroma is unavailable, the removal is retried, and `DELETE /api/profile` answers HTTP 502 with a message that the toolbar shows (R1-11).

## Troubleshooting

### "SQLITE_CANTOPEN: unable to open database file"

**Fix:**
```bash
mkdir -p .data
```

### "Cannot find module 'better-sqlite3'"

**Fix:**
```bash
npm ci
```

After switching Node versions, run `npm rebuild better-sqlite3`.

### "Embedding model not available" or "Connection refused"

**Fix:** start the embedding server (step 3 above), then check it:
```bash
curl http://127.0.0.1:8081/v1/models
```

The model `id` must match `EMBEDDING_MODEL`. Check that ChromaDB is running too (`docker ps`).

### "No similar context found"

It means:
1. No past conversations yet
2. Nothing reached the 0.3 similarity threshold

## Debugging

Set in `.env.local` and restart:

```env
DEBUG_MEMORY=true
```

Check logs for:
- `[ChromaRetrieval]` - Vector and full-text search
- `[LocalEmbeddings]` - Embedding generation
- `[RAGManager]` - RAG operations
- `[MemoryManager]` - High-level operations
- `[SQLite]` - Database operations

## Related Files

- **API Usage**: [app/api/llm/route.ts](../../api/llm/route.ts)
- **Domain Context**: [../domain/README.md](../domain/README.md)
- **Superseded guides**: [MEMORY_INTEGRATION_GUIDE.md](../../../guides/MEMORY_INTEGRATION_GUIDE.md), [MEMORY_FILE_MANIFEST.md](../../../guides/MEMORY_FILE_MANIFEST.md)
