# Memory Release Checklist (Track E)

Type: guide
Status: complete-with-open-items (C-06)
Last verified: 2026-12-01 at `531386f`

This checklist is the release gate for memory feature rollout in OrthoAI.

## 1) SLO Targets (24h canary window)

- `avg latency <= 180ms`
- `p95 latency <= 450ms`
- `p99 latency <= 700ms`

These thresholds apply to:
- `dense_only` (`RAG_HYBRID=false`, `RAG_CHUNKING=false`)
- `hybrid` (`RAG_HYBRID=true`, `RAG_CHUNKING=false`)
- `chunked` (`RAG_HYBRID=true`, `RAG_CHUNKING=true`)

## 2) Benchmark Gate

Run:

```zsh
npm run memory:benchmark:retrieval -- --hours=24 --min-samples=20
```

Pass criteria:
- Script exits `0`
- All three modes have at least `20` samples
- All three modes meet avg/p95/p99 thresholds

## 3) Release Checklist

1. Verify migrations applied:
   - `014_summary_operational_health.sql`
   - `015_message_chunking.sql`
2. Verify FTS integrity:
   - `npm run memory:fts:check`
   - duplicate extra rows must remain `0`
3. Verify summary/profile reliability:
   - `npm run memory:canary:report -- --hours=24`
   - summary success rate target remains `>=99%`
4. Run retrieval benchmark:
   - `npm run memory:benchmark:retrieval -- --hours=24 --min-samples=20`
5. Confirm runtime controls in toolbar:
   - Hybrid toggle
   - Chunking toggle
   - Token budget selector
   - Summary frequency selector
6. Confirm ops visibility endpoint:
   - `GET /api/memory/ops`
   - queue depth + recent failures present

## 4) Rollback Procedure

The four retrieval settings are **not** rolled back by `.env.local`. Preferences saved in SQLite replace those variables when memory initializes, and the values sent with each chat request replace them for the whole server.

| Setting | Variable | Full rollback value |
|---------|----------|---------------------|
| Hybrid | `RAG_HYBRID` | OFF |
| Chunking | `RAG_CHUNKING` | OFF |
| Token Budget | `RAG_TOKEN_BUDGET` | 800 |
| Summary Frequency | `RAG_SUMMARY_FREQUENCY` | Disabled (`0`) |

### Step 1: Save the rollback values

Either set the four controls under **Memory Runtime** in the toolbar, or, with the app running:

```zsh
curl -X POST http://127.0.0.1:3000/api/memory/preferences \
  -H 'Content-Type: application/json' \
  -d '{"preferences":{"rag_hybrid":false,"rag_chunking":false,"rag_token_budget":800,"rag_summary_frequency":0}}'
```

Both save the values in SQLite and apply them at once. No restart is needed.

Partial rollback: change only the setting concerned.
- Disable chunking only: Chunking OFF (keep Hybrid)
- Disable hybrid only: Hybrid OFF (dense-only retrieval)
- Disable summaries if the model server is unstable: Summary Frequency Disabled

### Step 2: Reload every open chat tab

Each tab sends its own toolbar values with every message, so a tab loaded before the change puts the old values back. Reloading makes it read the saved values. Any other client that sends `memoryPreferences` to `/api/llm` must be updated too.

Chunking OFF stops new chunks. Chunks already embedded can still be retrieved.

### Step 3 (optional): Reduce analytics overhead

These variables are not saved preferences. Set them in `.env.local` and restart the app:

```env
RAG_METRICS_ENABLED=false
RAG_SEARCH_QUERY_LOGGING=false
```

To keep metrics on but sample them instead:

```env
RAG_METRICS_ENABLED=true
RAG_METRICS_SAMPLE_RATE=0.25
RAG_SEARCH_QUERY_LOGGING=true
RAG_SEARCH_QUERY_SAMPLE_RATE=0.1
```

With metrics off, the canary report and the retrieval benchmark get no new data.

## 5) Post-Rollback Verification

1. Call `GET /api/memory/metrics?type=config` and confirm `ragHybrid`, `ragChunking`, `ragTokenBudget` and `ragSummaryFrequency`. This shows the values in use.
2. Call `GET /api/memory/preferences` and confirm the saved values match.
3. If Step 3 was applied, call `GET /api/memory/ops` and check the analytics values under `controls`.
4. Send a chat message, then repeat check 1.
5. Re-run:
   - `npm run memory:canary:report -- --hours=1`
6. Confirm latency regression and error rate stabilize before re-enabling features.
