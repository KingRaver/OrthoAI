# Configuration

Type: guide
Status: complete
Last verified: 2026-12-01 at `647b381`

Every environment variable the code reads, outside `__tests__/` and `scripts/legacy/`. Defaults and effects are taken from the code.

## How values are set

- The app reads `.env.local` through Next.js. Restart the app after a change.
- `.env*` files are git-ignored, except [`.env.example`](../.env.example), which lists every variable. A test fails if the code reads one it does not list.
- Of the scripts under `scripts/`, only `npm run memory:reindex` and `npm run codes:import` load `.env` and `.env.local`. For the others, export variables in the shell that runs them.
- `NEXT_PUBLIC_*` values are built into the browser bundle, so a production build must be rebuilt after a change.
- Unless a table says otherwise, a switch is on only when its value is exactly `true`.
- Limits shown in the tables are applied by the code. The range checks in [`app/lib/memory/config.ts`](../app/lib/memory/config.ts) are not run by the app, so other memory values are used as given.

A starting `.env.local`:

```bash
# LLM Configuration
LLM_BASE_URL=http://127.0.0.1:8080/v1
LLM_DEFAULT_MODEL=qwen3.5-9b
LLM_FALLBACK_MODELS=qwen3.5-9b
EMBEDDING_BASE_URL=http://127.0.0.1:8081/v1
EMBEDDING_MODEL=nomic-embed-text

# Storage Configuration
MEMORY_DB_PATH=./.data/orthoai.db
CHROMA_HOST=localhost
CHROMA_PORT=8000
```

## Models

| Role | Model | Notes |
|------|-------|-------|
| Primary (clinical decision support) | Qwen3.5-9B Q4_K_M (operator, 2026-12-07) | Model name `qwen3.5-9b`. Set it in `LLM_DEFAULT_MODEL` and `LLM_FALLBACK_MODELS`: unset, both are `biomistral-7b-instruct` |
| Second ensemble model | None by default | Set `LLM_SECOND_MODEL` to the alias of a second server to add one to the draft round ([`workflowStrategy.ts`](../app/lib/strategy/implementations/workflowStrategy.ts)). Meditron was removed (D24) |
| Lesson drafting | Qwen3.5-9B Q4_K_M (operator, 2026-12-07) | Model name `qwen3.5-9b`; `LLM_LESSON_DRAFT_MODEL` names another ([`config.ts`](../app/lib/llm/config.ts)). See [Learning](#learning-lessons) |
| Embeddings | Nomic Embed Text v1.5 | Model name `nomic-embed-text` |

## Model servers

Read in [`app/lib/llm/config.ts`](../app/lib/llm/config.ts).

| Variable | Default | Effect |
|----------|---------|--------|
| `LLM_BASE_URL` | `http://localhost:8080/v1` | OpenAI-compatible server. Used when no per-model URL applies |
| `LLM_BASE_URL_<MODEL>` | unset | Server for one model. `<MODEL>` is the model name in upper case with `-` replaced by `_`, for example `LLM_BASE_URL_MY_SECOND_MODEL` |
| `MODEL_ENDPOINTS` | unset | JSON map of model name to base URL, for example `{"my-second-model":"http://127.0.0.1:8082/v1"}`. Invalid JSON is ignored with a warning |
| `LLM_SECOND_MODEL` | unset | Alias of an optional second model that drafts beside BioMistral (R1-56, D24). Unset, or the same as `LLM_DEFAULT_MODEL`: BioMistral drafts alone. Its server is chosen as above. Which model to use is decided at the Phase 5 gate |
| `LLM_API_KEY` | `llama.cpp` | API key sent with single-model chat requests (streamed or not), the model chain, the call that compares ensemble drafts, and lesson drafting. The ensemble's draft calls, conversation summaries and embeddings send no key |
| `LLM_DEFAULT_MODEL` | `biomistral-7b-instruct` | Model for requests that name none, for summaries when `SUMMARY_MODEL` is unset, and in the health report. The workflow strategy chooses its own models |
| `LLM_REQUEST_TIMEOUT_MS` | `1800000` | Time limit for each model call, limited to 600000–1800000 (10 to 30 minutes). A larger value is reported and cut to 30 minutes |
| `EMBEDDING_BASE_URL` | `LLM_BASE_URL`, then the default above | Embedding server |
| `EMBEDDING_MODEL` | `nomic-embed-text` | Embedding model name |
| `EMBEDDING_CACHE_SIZE` | `1000` | Number of embeddings cached in memory ([`embeddings.ts`](../app/lib/memory/rag/embeddings.ts)) |

For each model, the URL is chosen in this order: `LLM_BASE_URL_<MODEL>`, then `MODEL_ENDPOINTS`, then `LLM_BASE_URL`. The primary model uses `LLM_BASE_URL` when it has no URL of its own. The optional `LLM_SECOND_MODEL` needs its own mapping to participate in the ensemble. `/api/health` reports a degraded LLM subsystem if that configured second model lacks a mapping or its server fails the health check.

Per-model URLs apply to the ensemble (including the call that compares its drafts), the model chain and streaming single-model requests. Non-streaming single-model requests and conversation summaries always use `LLM_BASE_URL`.

## Context size

Read in [`app/lib/llm/contextSize.ts`](../app/lib/llm/contextSize.ts) and [`promptFit.ts`](../app/lib/llm/promptFit.ts) (R1-27).

Every model call fits its prompt and its reply inside the model's context size. The size used is the smaller of what the server reports (`-c`, read from `/props`) and what the app allows for that model: the length it was trained on, or the largest size at which quality has been measured, whichever is smaller. A larger size is allowed only after quality at that size is measured.

| Model | Trained length | Tested to | Allowed |
|-------|---------------|-----------|---------|
| BioMistral 7B | 2,048 (model card "Sequence Length") | 16,384 (M16, M20: no gain) | 2,048 |
| Gemma 4 12B | 262,144 | 16,384 (M20) | 16,384 |
| Gemma 4 E4B | 131,072 | 16,384 (M20) | 16,384 |
| Qwen3.5-9B | 262,144 | 16,384 (M20) | 16,384 |

A model not in this table uses the server's size and logs a warning. Add it to `MODEL_CONTEXT_SPECS`.

When a prompt is too large, whole background blocks are left out first (references, evidence, knowledge, memory, in that order), then the oldest earlier messages. The patient's case, the standing instructions and the newest message are never cut. The reply limit is lowered to what is left, and at least 256 tokens are kept; below that the request is refused with a clear message (HTTP 413). The reply names what was left out (`contextNote`), and each request logs `Prompt and reply fit the context` with the sizes. Token counts come from the model server's own tokenizer (`/tokenize`); if the server cannot be reached, a cautious estimate of 3 characters per token is used.

## Streaming

The chat screen sends `stream: true` (R1-29, D8). A combined workflow then answers with server-sent events: `metadata`, one `progress` event as each step starts, finishes or fails, `text` events as the last step writes the answer, and a last `final` event holding the finished answer, which is exactly what was saved. If the workflow fails, a single-model answer follows in the same stream. Cancel closes the connection, which aborts every model request the workflow has open (`cancelled` event; nothing is saved). Without `stream: true` a workflow replies with one JSON answer.

A single-model reply is streamed unless the request says `stream: false`, with tools on or off (R02-L4). Tool calls run on the server, up to five in a row, and the answer that follows is streamed.

## Retries and circuit breaker

Read in [`app/lib/llm/resilience.ts`](../app/lib/llm/resilience.ts). These apply to single-model requests, not to the ensemble or the model chain.

| Variable | Default | Effect |
|----------|---------|--------|
| `LLM_FALLBACK_MODELS` | `biomistral-7b-instruct` | Comma-separated models tried after the selected model fails |
| `LLM_REQUEST_RETRIES` | `2` | Retries per model for retryable errors |
| `LLM_RETRY_BASE_DELAY_MS` | `500` | First retry delay, doubled each time; at least 50 |
| `LLM_CIRCUIT_BREAKER_FAILURE_THRESHOLD` | `4` | Consecutive failures that stop calls to a model |
| `LLM_CIRCUIT_BREAKER_COOLDOWN_MS` | `30000` | How long calls to that model stay stopped |

## Strategy

| Variable | Default | Effect |
|----------|---------|--------|
| `FORCE_SIMPLE_WORKFLOW` | off | Always use the single-model decision ([`workflowStrategy.ts`](../app/lib/strategy/implementations/workflowStrategy.ts)) |

## Login and encrypted data (R1-52, R1-54, R02-C3)

| Variable | Default | Effect |
|----------|---------|--------|
| `ORTHOAI_REQUIRE_ENCRYPTED_DATA` | `true` in `npm run dev` and `npm run start`, off elsewhere | When exactly `true`, the server and any process that opens the patient store refuse to run unless `.data` is on the mounted encrypted disk image ([`dataGuard.ts`](../app/lib/system/dataGuard.ts)). Set it to `false` only on a copy with made-up data |
| `ORTHOAI_ALLOWED_HOSTS` | unset | Extra `Host` values the app answers to, comma-separated. By default only `127.0.0.1`, `localhost` and `[::1]` ([`host.ts`](../app/lib/auth/host.ts)). Remote access is not supported |
| `ORTHOAI_DATA_IMAGE` | `~/OrthoAIData.sparsebundle` | Where `npm run data:setup` makes the encrypted image |
| `ORTHOAI_DATA_MOUNT` | `~/OrthoAIData` | Where the image is mounted |
| `ORTHOAI_DATA_KEYCHAIN_SERVICE` | `orthoai-data` | Keychain item holding the image key. Change it only for a test |

## Storage

| Variable | Default | Effect |
|----------|---------|--------|
| `MEMORY_DB_PATH` | `./.data/orthoai.db` | Main SQLite database ([`storage/index.ts`](../app/lib/memory/storage/index.ts)). Also read by the benchmark and memory scripts |
| `CHROMA_HOST` | `localhost` | ChromaDB host ([`retrieval.ts`](../app/lib/memory/rag/retrieval.ts)) |
| `CHROMA_PORT` | `8000` | ChromaDB port. `npm run chroma-start` always publishes 8000, on `127.0.0.1` only |

| `KNOWLEDGE_MAX_UPLOAD_BYTES` | `26214400` (25 MiB) | Largest file the knowledge upload accepts. A larger one is refused with HTTP 413 before it is read ([`limits.mjs`](../app/lib/http/limits.mjs)) |
| `LESSONS_DB_PATH` | `./.data/lessons.db` | The lesson store: general lessons and nothing about any patient ([`store.ts`](../app/lib/lessons/store.ts)) |

The strategy, mode and learning data are tables in the main database, so `MEMORY_DB_PATH` moves them with it (R02-L2). Earlier versions kept them in five files beside it: `strategy_analytics.db`, `mode_analytics.db`, `learning_patterns.db`, `quality_predictions.db` and `parameter_tuning.db`. At the first start after upgrading, the rows of any of these found in the main database's folder are copied in, once. Any message text still in `learning_patterns.db` is blanked. The app does not use the old files again.

## Memory

Read in [`app/lib/memory/config.ts`](../app/lib/memory/config.ts) unless noted.

### Retrieval preferences

| Variable | Default | Range | Effect |
|----------|---------|-------|--------|
| `RAG_HYBRID` | off | on / off | Combine vector search with full-text search |
| `RAG_CHUNKING` | off | on / off | Chunk messages for retrieval |
| `RAG_TOKEN_BUDGET` | `1000` | 100–5000 | Token budget for memory context in the prompt |
| `RAG_SUMMARY_FREQUENCY` | `5` | 0–100 | Summarize after this many assistant messages; `0` disables |

These four are starting values only:

1. Preferences saved in the database replace them.
2. The values sent with a chat request replace them for that request only. The chat screen sends its toolbar values with every message. No request changes another's settings (R02-M2).

### Ranking

| Variable | Default | Effect |
|----------|---------|--------|
| `RAG_RERANK_ALPHA` | `0.6` | Vector similarity weight in hybrid ranking |
| `RAG_RERANK_BETA` | `0.3` | Full-text (BM25) weight in hybrid ranking |
| `RAG_RERANK_GAMMA` | `0.1` | Code identifier match weight in hybrid ranking |

### Analytics

| Variable | Default | Effect |
|----------|---------|--------|
| `RAG_METRICS_ENABLED` | `true` | Record retrieval metrics, including the query text. Only `false` turns it off |
| `RAG_METRICS_SAMPLE_RATE` | `1` | Fraction of retrievals recorded, 0 to 1 |
| `RAG_SEARCH_QUERY_LOGGING` | `true` | Record search queries. Only `false` turns it off |
| `RAG_SEARCH_QUERY_SAMPLE_RATE` | `1` | Fraction of searches recorded, 0 to 1 |
| `METRICS_RETENTION_DAYS` | `30` | Age limit used by the cleanup action, `POST /api/memory/metrics` with `{"action":"cleanup"}` |

### Summaries

Summaries are generated only after profile consent is granted.

| Variable | Default | Effect |
|----------|---------|--------|
| `SUMMARY_MODEL` | `LLM_DEFAULT_MODEL` | Model used for summaries ([`memory/index.ts`](../app/lib/memory/index.ts)) |
| `SUMMARY_REQUEST_TIMEOUT_MS` | `45000` | Timeout per summary request |
| `SUMMARY_REQUEST_RETRIES` | `1` | Retries per summary request |
| `SUMMARY_QUEUE_MAX_DEPTH` | `64` | Summary jobs allowed at once; further jobs are dropped |
| `SUMMARY_JOB_MAX_ATTEMPTS` | `3` | Attempts per summary job |
| `SUMMARY_RETRY_BASE_DELAY_MS` | `400` | First delay between job attempts, doubled each time |
| `SUMMARY_CIRCUIT_BREAKER_FAILURE_THRESHOLD` | `5` | Consecutive failures that pause summaries |
| `SUMMARY_CIRCUIT_BREAKER_COOLDOWN_MS` | `60000` | Length of the pause |

### Embedding requests

| Variable | Default | Effect |
|----------|---------|--------|
| `EMBEDDING_REQUEST_TIMEOUT_MS` | `15000` | Timeout per embedding request |
| `EMBEDDING_REQUEST_RETRIES` | `2` | Retries per embedding request |

## Learning (lessons)

The app can turn reviewers' corrections into general lessons, check them, and use the approved ones in answers
([PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md)). Real patients are out of learning unless switched in on the case page.

| Variable | Default | Effect |
|----------|---------|--------|
| `LESSON_AUTONOMY_LEVEL` | `0` | Approval level for anything drawn from a real patient: `0` you approve every lesson, `1` lessons that touch no warnings or treatment choices start on their own, `2` every lesson that passes starts on its own. Anything else means `0` ([`approval.ts`](../app/lib/lessons/approval.ts)). Set here only; no request or learning step can change it |
| `LESSON_AUTONOMY_LEVEL_REHEARSAL` | `2` | The same, for lessons whose every source patient is marked made-up, and for lessons from made-up benchmark cases |
| `LESSONS_ENABLED` | on | `false` stops active lessons from being added to answers ([`read.ts`](../app/lib/lessons/read.ts)) |
| `LESSON_SCHEDULER` | on | `off` stops the weekly learning run, which waits for an idle app and a week since the last run ([`scheduler.ts`](../app/lib/learning/scheduler.ts)). `POST /api/lessons/run` starts one by hand |
| `LESSON_DRIFT_ON_APPROVE` | on | `off` skips the benchmark rerun after you approve a lesson by hand ([`rounds.ts`](../app/lib/learning/rounds.ts)) |
| `LLM_LESSON_DRAFT_MODEL` | `qwen3.5-9b` | The model that drafts lessons; its server is found like any model's (`LLM_BASE_URL_<MODEL>`) |
| `OPENMED_MODEL`, `OPENMED_REVISION`, `OPENMED_THREADS` | the model and revision measured in M25, 4 | The local privacy detector ([`openmed_helper.py`](../scripts/privacy/openmed_helper.py)); set up in [SETUP step 9](SETUP.md#9-optional-the-privacy-helper-for-learning) |

Without the privacy helper installed, no lesson can pass the privacy check, so none is created.

## Tools and external services

Setting any of these can send data off the machine or run code on it.

| Variable | Default | Effect |
|----------|---------|--------|
| `ENABLE_GENERIC_TOOLS` | off | Offer the weather and calculator tools to the model ([`tools/enabled.ts`](../app/lib/tools/enabled.ts)). A request uses tools only when the chat's Tools toggle is on and the workflow strategy allows them (R02-M3); a combined workflow reply returns before the tool loop. The executor runs only tools this list offers, so a tool the model names but was not offered is refused |
| `OPENWEATHER_API_KEY` | unset | Key for the weather tool, which sends the city name to OpenWeather ([`weather.ts`](../app/lib/tools/handlers/weather.ts)) |
| `ENABLE_DL_CODEGEN` | off | Turn on the code-completion module's two API routes, `/api/dl-codegen/train` and `/api/dl-codegen/predict`; while off they return HTTP 410 ([`config.ts`](../app/lib/dl-codegen/config.ts), [module README](../app/lib/dl-codegen/README.md)). Training runs on this machine and writes `.data/dl-model.pt` |
| `DL_SERVER_HOST` | `http://127.0.0.1:5001` | Where the module finds its PyTorch server (`python3 app/lib/dl-codegen/server.py`) |
| `PUBMED_API_KEY` | unset | Optional key for PubMed and Cochrane searches ([`clinicalKnowledgeBase.ts`](../app/lib/knowledge/clinicalKnowledgeBase.ts)). Research mode sends only the medical terms of a question, and only after you approve them for the session ([`researchTerms.ts`](../app/lib/learning/researchTerms.ts)); it searches PubMed with or without a key |

## Voice

### Speech-to-text

Read in [`sttService.ts`](../app/lib/voice/server/sttService.ts); `STT_MAX_AUDIO_BYTES` in [`api/stt/route.ts`](../app/api/stt/route.ts).

| Variable | Default | Effect |
|----------|---------|--------|
| `STT_BACKEND_PREFERENCE` | `auto` | `auto` tries the whisper.cpp server, then the Python worker. `worker` skips the server. `whispercpp` requires the server |
| `STT_MAX_AUDIO_BYTES` | `15728640` (15 MiB) | Largest accepted audio upload |
| `STT_REQUEST_TIMEOUT_MS` | `90000` | Transcription timeout, server and worker |
| `STT_SERVER_HEALTH_TIMEOUT_MS` | `3000` | Timeout for each server reachability probe |
| `STT_SERVER_BOOT_TIMEOUT_MS` | `20000` | Wait for an auto-started server |
| `STT_SERVER_COOLDOWN_MS` | `15000` | After a server failure, how long it is skipped |

### whisper.cpp server

| Variable | Default | Effect |
|----------|---------|--------|
| `WHISPER_SERVER_URL` | `http://127.0.0.1:8178` | Server address |
| `WHISPER_SERVER_ENDPOINT` | `/inference` | Transcription path |
| `WHISPER_SERVER_AUDIO_FIELD` | `file` | Form field that carries the audio |
| `WHISPER_SERVER_AUTO_START` | off | Start the server if it is not reachable |
| `WHISPER_SERVER_COMMAND` | `whisper-server` | Command used to start it. Setting it also turns auto-start on |
| `WHISPER_SERVER_ARGS` | empty | Arguments, split on spaces |

### Whisper Python worker

| Variable | Default | Effect |
|----------|---------|--------|
| `WHISPER_PYTHON_CMD` | `PIPER_PYTHON_CMD`, then `python3` | Python interpreter |
| `WHISPER_MODEL` | `small` | Whisper model |
| `WHISPER_DEVICE` | `cpu` | Device the model runs on |
| `WHISPER_WORKER_STARTUP_TIMEOUT_MS` | `90000` | Wait for the worker to be ready |

### Piper text-to-speech

Read in [`piperService.ts`](../app/lib/voice/server/piperService.ts).

| Variable | Default | Effect |
|----------|---------|--------|
| `PIPER_PYTHON_CMD` | `python3` | Python interpreter |
| `PIPER_MODELS_DIR` | `~/.piper/models` | Folder of `.onnx` voices |
| `PIPER_USE_CUDA` | off | Use CUDA |
| `PIPER_LENGTH_SCALE` | `0.85` | Speech length scale |
| `PIPER_VOLUME` | `1` | Volume |
| `PIPER_TEXT_LIMIT` | `5000` | Longest text, in characters |
| `PIPER_REQUEST_TIMEOUT_MS` | `60000` | Synthesis timeout |
| `PIPER_WORKER_STARTUP_TIMEOUT_MS` | `45000` | Wait for the worker to be ready |

### Browser

| Variable | Default | Effect |
|----------|---------|--------|
| `NEXT_PUBLIC_VOICE_MAX_RECORDING_MS` | `45000` | Longest recording ([`useVoiceInput.ts`](../app/lib/voice/useVoiceInput.ts)) |

## Logging and debugging

| Variable | Default | Effect |
|----------|---------|--------|
| `LOG_LEVEL` | `info` | Minimum level of the structured logger: `debug`, `info`, `warn` or `error` |
| `DEBUG` | off | The structured logger writes every level |
| `DEBUG_METRICS` | off | Server timing logs. Also turns on memory debug logs and every logger level |
| `DEBUG_MEMORY` | off | Memory subsystem logs |
| `DEBUG_CONTEXT` | off | Log mode detection for each request |
| `DEBUG_VOICE_SERVER` | off | Log voice worker and server activity |
| `NEXT_PUBLIC_DEBUG_VOICE` | off | Browser console logs for voice |
| `NEXT_PUBLIC_DEBUG_METRICS` | off | Browser console timing logs for the chat screen |

## Shutdown

Read in [`shutdownRegistry.ts`](../app/lib/system/shutdownRegistry.ts).

| Variable | Default | Effect |
|----------|---------|--------|
| `SHUTDOWN_DRAIN_TIMEOUT_MS` | `15000` | Wait for requests in progress |
| `SHUTDOWN_HANDLER_TIMEOUT_MS` | `8000` | Timeout for each cleanup handler; at least 500 |

## Scripts

See [`TESTING.md`](TESTING.md) for the commands.

| Variable | Default | Used by |
|----------|---------|---------|
| `BENCHMARK_BASE_URL` | `http://127.0.0.1:3000` | Clinical benchmarks: app to test |
| `BENCHMARK_COOKIE` | unset | Clinical benchmarks: the session cookie of a signed-in clinician, sent as a `Cookie` header. The app refuses requests without one (R1-52). See [ACCOUNTS_AND_ENCRYPTED_DATA.md](ACCOUNTS_AND_ENCRYPTED_DATA.md) |
| `BENCHMARK_REQUEST_TIMEOUT_MS` | `120000` | Clinical benchmarks: timeout per case |
| `EMBEDDING_LOAD_REQUESTS` | `50` | `scripts/embedding-load-test.mjs`: total requests |
| `EMBEDDING_LOAD_CONCURRENCY` | `5` | Same: parallel requests |
| `EMBEDDING_LOAD_BATCH_SIZE` | `4` | Same: texts per request |
| `EMBEDDING_LOAD_TEXT` | a sample clinical sentence | Same: text to embed |

The embedding load test also reads `EMBEDDING_BASE_URL`, `LLM_BASE_URL` and `EMBEDDING_MODEL`.

## Set by the app or the framework

Do not set these.

| Variable | Set by | Purpose |
|----------|--------|---------|
| `NEXT_RUNTIME` | Next.js | Startup code runs only in the `nodejs` runtime |
| `ANALYZE` | `npm run analyze` | Writes bundle reports to `.next/analyze/` |
| `PIPER_MODEL_PATH` | The app | Voice file passed to the Piper worker |
| `PIPER_CONFIG_PATH` | The app | Voice config passed to the Piper worker. If the voice has no `.onnx.json` file, a value already in the environment is passed through |

## Read but without effect

| Variable | Why |
|----------|-----|
| `BACKFILL_CHUNKS` | Loaded into the memory config; nothing uses it |
| `DISABLE_RAM_CONSTRAINTS` | Changes a RAM estimate that the registered workflow strategy does not use |
| `PYTHON_BIN` | Fallback interpreter in the worker client; both voice services always pass their own |

## Not read

`CHROMA_DB_PATH` appears in other docs, but no code reads it. `npm run chroma-start` sets the data folder in its Docker volume mount.
