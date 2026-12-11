# Strategy System

Type: spec
Status: complete
Last verified: 2026-12-01 at `531386f`

Chooses the models and parameters for each chat request. One strategy is registered, `workflow`, and every request uses it. There is no strategy or model selector.

## Overview

The workflow strategy takes one of two paths:

- **Single model**, for requests with a complexity score below 30: BioMistral answers alone.
- **Combined workflow**, for everything else: BioMistral drafts a reply (and so does the optional second model from `LLM_SECOND_MODEL`, if set; ensemble), one draft is selected, and BioMistral refines and then reviews it (chain).

## Architecture

```
┌─────────────────────────────────────────────────┐
│         User Request + Context                  │
└────────────────────┬────────────────────────────┘
                     │
     ┌───────────────▼───────────────┐
     │   StrategyManager             │
     │   - Builds context            │
     │   - Runs 'workflow'           │
     │   - Caps tokens, logs         │
     └───────────────┬───────────────┘
                     │
     ┌───────────────▼───────────────┐
     │   WorkflowStrategy            │
     │   - Theme detection           │
     │   - Parameter recommendation  │
     │   - Subspecialty weights      │
     └───────┬───────────────┬───────┘
             │               │
   score < 30│               │score >= 30
             ▼               ▼
     ┌──────────────┐ ┌─────────────────────────┐
     │ Single model │ │ MultiModelOrchestrator  │
     │ (BioMistral) │ │ ensemble → chain        │
     └──────────────┘ └─────────────────────────┘
```

## Directory Structure

```
app/lib/strategy/
├── types.ts                      # Core TypeScript interfaces
├── manager.ts                    # StrategyManager
├── baseStrategy.ts               # Abstract base class for strategies
├── context.ts                    # Builds StrategyContext; model list; complexity score
├── orchestrator.ts               # Multi-model workflow execution
│
├── implementations/
│   ├── workflowStrategy.ts       # The registered strategy
│   ├── complexityStrategy.ts     # Not registered
│   ├── speedStrategy.ts          # Not registered
│   ├── qualityStrategy.ts        # Not registered
│   ├── costStrategy.ts           # Not registered
│   └── adaptiveStrategy.ts       # Not registered
│
├── workflows/
│   ├── chain.ts                  # Sequential refinement
│   └── ensemble.ts               # Parallel drafts and selection
│
├── resources/
│   ├── monitor.ts                # System resource detection
│   └── constraints.ts            # Present; the app applies no resource constraints
│
└── analytics/
    └── tracker.ts                # SQLite-based performance tracking
```

## Core Concepts

### 1. Models

| Model | Role |
|-------|------|
| `biomistral-7b-instruct` | Single-model replies, first ensemble draft, both chain steps |
| `LLM_SECOND_MODEL` (optional) | Second ensemble draft. Unset by default; Meditron was removed (D24, R1-56) |

BioMistral is listed in [`context.ts`](context.ts) with its allowed context size (2,048, R1-27); see [Context size](../../../guides/CONFIGURATION.md#context-size). Each model's server URL is chosen as described in [`guides/CONFIGURATION.md`](../../../guides/CONFIGURATION.md#model-servers). A model with no URL of its own is sent to `LLM_BASE_URL`, so a second model with no server of its own is answered by the same server ([REVIEW_02 H5](../../../audits/REVIEW_02.md#r02-h5--the-ensembles-confidence-signals-overstate-certainty)).

### 2. Single-Model Path

Used when the score is below 30, or when `FORCE_SIMPLE_WORKFLOW=true`: BioMistral, temperature 0.3, up to 8000 tokens, tools off.

### 3. Combined Workflow

**Ensemble** ([`workflows/ensemble.ts`](workflows/ensemble.ts)):
- Calls both models in parallel
- With two or more drafts, the main model reads them once, writes down each one's diagnosis and plan, and says whether they match ([`workflows/judge.ts`](workflows/judge.ts), R02-L5). The draft that agrees most, multiplied by the model's weight, is selected
- Any difference in diagnosis or plan is reported as low consensus
- Weights come from the subspecialty chosen from the mode: imaging and rehab map to `sports`, surgical to `arthroplasty`, otherwise `general`
- Voting is `weighted`. The strategy switches to `consensus` for themes containing `guideline`, `surgery` or `comparative`, which the current theme detector does not produce
- Agreement is unknown when only one model answers, or when the drafts cannot be compared: they do not fit the main model's context, the call fails, or its reply is unusable

**Chain** ([`workflows/chain.ts`](workflows/chain.ts)):

| Step | Model | Temperature | Max tokens |
|------|-------|-------------|------------|
| `refine` | BioMistral | Tuner recommendation, else 0.4 | 8000 |
| `review` | BioMistral | 0.3 | 8000 |

The last step's output is the reply. A failed step's output is its error text.

The decision asks for 16000 tokens; the manager caps this at the selected model's context window (8192). It enables tools when the parameter tuner recommends them or the score is over 50, but a successful combined workflow returns before the tool loop. If the workflow throws, the route falls back to a single-model request ([REVIEW_02 H8](../../../audits/REVIEW_02.md#r02-h8--the-code-execution-tools-sandbox-is-nodevm-and-its-python-path-cant-run)).

### 4. Complexity Score

[`context.ts`](context.ts) calculates a 0-100 score:

- Base: 25, 55 or 85 for a simple, moderate or complex detection
- Added for matching terms: surgery (15), pathology (15), anatomy (12), complications (10), treatment intent (10), evidence, imaging, rehabilitation and functional goals (8 each)
- Added for length: over 300 characters (8), over 600 (8 more), more than 10 lines (5)
- Anatomy, pathology or surgery terms set a minimum of 35

## Usage

### Integration

[`app/api/llm/route.ts`](../../api/llm/route.ts) calls the manager for every request:

```typescript
import { strategyManager } from '@/app/lib/strategy/manager';

const decision = await strategyManager.executeStrategy('workflow', {
  userMessage: messages[messages.length - 1].content,
  conversationHistory: messages.slice(-10),
  manualModeOverride,
  conversationId
});
```

The decision's model, temperature, token limit and tool setting replace the requested values. The strategy argument is ignored; `workflow` is always run.

### Log Outcomes

```typescript
await strategyManager.logOutcome(decision.id, {
  decisionId: decision.id,
  responseTime: 1250,
  tokensUsed: 420,
  errorOccurred: false,
  retryCount: 0
});
```

The chat route records server-measured answer latency. `/api/feedback` records explicit votes separately and assigns quality from those votes.

### Get Performance Metrics

```typescript
const metrics = await strategyManager.getStrategyPerformance('workflow');
// totalDecisions, successRate, averageResponseTime, averageQuality, userSatisfaction
```

`costEfficiency` is a placeholder, and `getModelPerformance` returns fixed values.

## StrategyDecision Interface

Defined in [`types.ts`](types.ts):

```typescript
interface StrategyDecision {
  id: string;                        // 'dec_...' ('fallback_...' on failure)
  strategyName: string;              // 'workflow'
  timestamp: Date;

  // Model selection
  selectedModel: string;
  fallbackModels?: string[];

  // Workflows
  modelChain?: ModelChainConfig;
  ensembleConfig?: EnsembleConfig;

  // Parameters
  temperature: number;
  maxTokens: number;
  topP?: number;
  repeatPenalty?: number;

  // Execution
  streaming: boolean;
  enableTools: boolean;
  maxToolLoops: number;
  resourceLimits?: ResourceConfig;

  // Analytics
  reasoning: string;
  confidence: number;                // 0-1
  complexityScore: number;           // 0-100

  metadata?: Record<string, unknown>;
}
```

## Analytics & Performance Tracking

### Database

The `strategy_decisions` and `strategy_outcomes` tables in the main database (R02-L2). Rows older than 90 days are deleted automatically.

**strategy_decisions:**
```sql
id, conversation_id, strategy_name, selected_model,
reasoning, confidence, complexity_score, decision_time_ms, created_at
```

**strategy_outcomes:**
```sql
id, decision_id, response_quality, response_time_ms, tokens_used,
error_occurred, retry_count, user_feedback, created_at
```

## Extending the System

A new strategy extends `BaseStrategy` ([`baseStrategy.ts`](baseStrategy.ts)). Registering it is not enough: add its name to `StrategyType` in [`types.ts`](types.ts), register it in [`manager.ts`](manager.ts), and change `executeStrategy`, which always runs `workflow`.

To change the score, edit `calculateComplexityScore` in [`context.ts`](context.ts). To add a model, edit `DEFAULT_MODELS` there and the strategy that should call it.

## Configuration

| Variable | Effect |
|----------|--------|
| `FORCE_SIMPLE_WORKFLOW` | `true` always uses the single-model path |
| `LLM_BASE_URL`, `LLM_BASE_URL_<MODEL>`, `MODEL_ENDPOINTS` | Model servers |
| `LLM_REQUEST_TIMEOUT_MS` | Time limit for each model call (10-30 minutes, default 30) |

`STRATEGY_*`, `MAX_RAM_MB`, `MAX_GPU_LAYERS`, `THERMAL_THRESHOLD` and `BATTERY_AWARE` are not read. `DISABLE_RAM_CONSTRAINTS` changes a RAM estimate that this strategy does not use.

## Troubleshooting

### "Strategy failed - using safe default model"

An exception occurred while building the context or deciding. The log line `[StrategyManager] Error:` has the cause. The request continues with BioMistral.

### "All ensemble models failed"

Check each model server:

```bash
curl http://127.0.0.1:8080/v1/models   # BioMistral
curl http://127.0.0.1:8082/v1/models   # the optional second model, if one is set
```

## Related Systems

- **Domain Context**: [../domain/README.md](../domain/README.md) - Provides mode/domain detection
- **Learning System**: [../learning/README.md](../learning/README.md) - Themes and parameter tuning
- **Memory System**: [../memory/README.md](../memory/README.md) - Stores conversation history
- **LLM API Route**: [../../api/llm/route.ts](../../api/llm/route.ts) - Integration point
