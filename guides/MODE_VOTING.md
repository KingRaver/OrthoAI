# 🗳️ Mode Voting & Feedback System

Type: guide
Status: complete
Last verified: 2026-12-01 at `531386f`

## Overview

Assistant replies have voting buttons (👍 **Helpful** / 👎 **Not Helpful**). Votes are recorded against the interaction mode used for that reply and against the strategy decision.

## Modes

| Mode ID | Name | Focus |
|---------|------|-------|
| `clinical-consult` | Clinical Consult | Assessment and recommendation |
| `treatment-decision` | Treatment Decision | Conservative vs surgical decision |
| `surgical-planning` | Surgical Planning | Operative planning and technique |
| `complications-risk` | Complications & Risk | Risk stratification and complication management |
| `imaging-dx` | Imaging Dx | Imaging interpretation and next imaging |
| `rehab-rtp` | Rehab / RTP | Rehabilitation and return-to-play |
| `evidence-brief` | Evidence Brief | Evidence and guideline summary |

**Auto** (the default in the selector) detects the mode from the message. The interaction is recorded under the detected mode, or `clinical-consult` when nothing is detected. The analytics code also accepts `auto`.

Definitions are in [`modeDefinitions.ts`](../app/lib/domain/modeDefinitions.ts).

Modes are tracked, but their prompts do not change based on votes.

## How It Works

1. Pick a mode in the **toolbar** selector, or leave **Auto**.
2. Send a message. [`/api/llm`](../app/api/llm/route.ts) creates a mode interaction ID (`mode_…`) and logs the interaction.
3. Vote on the reply. The buttons appear when the message has a decision ID, and are disabled after one vote. Answers restored from a saved chat have no buttons.
4. The chat sends the vote to [`/api/feedback`](../app/api/feedback/route.ts). If nothing was saved, the chat puts the button back and shows the reason (R1-22).
5. The dashboard reads the results through [`/api/analytics`](../app/api/analytics/route.ts).

There is no switch for strategies. Every message goes through the combined workflow strategy.

## Where Votes Go

| ID | Created by | Recorded in |
|----|------------|-------------|
| `mode_…` | The LLM route | `mode_interactions` table |
| `dec_…` | A strategy decision | `strategy_decisions` and `strategy_outcomes` tables |
| `fallback_…` | The strategy manager, when a decision fails | Treated like `dec_` by the feedback route |

The tables are in the main database, `.data/orthoai.db` (R02-L2).

When the reply has a detected theme, the vote also updates the theme record in the `theme_feedback` table. The record holds the theme, model, quality score and the vote, not the text of your message (R1-40).

A vote never changes a setting. It does not change temperature, token limit or tool use, and it no longer writes to the parameter-tuning or quality-prediction tables (R1-50, D16). Old rows in them stay as they are. A "not helpful" vote that was stored flags the answer for your review: the feedback reply has `flaggedForReview: true`, and the answer appears on the `/lessons` screen (R1-45).

The feedback reply says which parts were saved (`strategyOutcome`, `themePattern`, `modeTracking`). When some were saved it is HTTP 200 with `partial: true` and the failures. When none was saved it is HTTP 422 if no record matched, or 500 if saving was tried and failed, both with `success: false` (R1-22).

## Database

**Table:** `mode_interactions` in `.data/orthoai.db` ([`modeAnalytics.ts`](../app/lib/domain/modeAnalytics.ts))

```sql
CREATE TABLE IF NOT EXISTS mode_interactions (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  model_used TEXT,
  response_quality REAL,
  response_time_ms INTEGER,
  tokens_used INTEGER,
  user_feedback TEXT,           -- 'positive', 'negative', 'neutral' or NULL
  created_at TEXT NOT NULL
);
```

`response_quality` starts as a predicted or default value. A vote replaces it: `0.95` for helpful, `0.3` for not helpful, `0.7` for neutral. If the interaction record is missing when the vote arrives, it is created from the mode and model sent with the vote, and its response time and token count stay empty (R1-21). A real quality of `0` is kept.

## Dashboard

Open it with the **📊 Analytics** link in the toolbar or the **🦴 OrthoAI** logo, then select the **Mode Performance** tab. Only modes with at least one interaction are listed.

For each mode:

- **Interactions**: number logged
- **Quality** and **Success**: both show the average `response_quality` of the interactions that have a vote
- **Satisfaction**: average of helpful = 1, not helpful = 0, neutral = 0.5, over the interactions that have a vote
- **User Feedback**: counts of helpful, not helpful and no feedback
- **Last 10 Interactions**: one bar each; green for helpful, red for not helpful, gray for no vote or neutral

A mode with no votes shows "No votes yet" instead of a percentage (R1-25). A score of exactly 0 is shown as 0% (R1-19, R1-20).

**🔄 Refresh Data** reloads the numbers.

## Strategy vs. Mode Voting

| Aspect | Strategy | Mode |
|--------|----------|------|
| Controls | Which models run, and parameters | System prompt and clinical focus |
| Selected by | Always the combined workflow | Toolbar selector or detection |
| Tables | `strategy_decisions`, `strategy_outcomes` | `mode_interactions` |

One vote is recorded in both.

## FAQ

### What if I don't select a mode?

Auto detects one. The vote counts toward the detected mode.

### Can I see mode and strategy combinations?

No. They are stored separately.

### How do I reset mode data?

Stop the app, then empty the table. This removes all mode history:

```bash
sqlite3 .data/orthoai.db "DELETE FROM mode_interactions;"
```

Do not delete `.data/orthoai.db`: it also holds your patients and chats.

## Troubleshooting

### Voting buttons do not show

1. Check that the message is from the assistant. Error messages have no buttons.
2. Buttons require `msg.decisionId` ([`Chat.tsx`](../components/Chat.tsx)).

### A vote does not change the dashboard

1. In the browser Network tab, check the `POST /api/feedback` request and its response. The mode is updated only when the request carries `mode` and an ID starting with `mode_`.
2. If the chat shows that the vote was not saved, the reason is in the message: no record matched (HTTP 422), or saving failed (HTTP 500).
3. Check the server log for:

   ```
   [Feedback] Mode {mode} feedback: {feedback} (quality: {score}) via {modeInteractionId}
   ```

4. Press **🔄 Refresh Data**.

## Related Documentation

- [Toolbar Guide](TOOLBAR.md)
- [README.md](../README.md) - Getting started
