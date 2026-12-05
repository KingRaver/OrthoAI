# Continuous Learning & Adaptation (OrthoAI)

Type: spec
Status: complete
Last verified: 2026-12-01 at `531386f`

## Overview

A vote does not change any generation setting (D16, R1-50): temperature, token limit and tool use are fixed rules. A vote is stored, and a "not helpful" vote flags the answer for review. The system does not choose the models: the registered workflow strategy uses a fixed pair (see [What Chooses Models](#5-what-chooses-models)). It is designed for attending-level orthopedic clinical workflows (clinical consults, surgical planning, complications/risk, imaging dx, rehab/RTP, evidence briefs), not coding tasks.

## Key Features Implemented

### 1. User Feedback Collection
**Location**: `components/Chat.tsx`

- **Thumbs Up/Down** feedback for every assistant response
- **Immediate UI feedback** and async logging
- **Applies to all modes** (Auto, Clinical Consult, Surgical Planning, Complications/Risk, Imaging Dx, Rehab/RTP, Evidence Brief)

### 2. Feedback API + Learning Integration
**Location**: `app/api/feedback/route.ts`

Records feedback across multiple learning layers:
- **Strategy outcomes** (every reply has a strategy decision)
- **Mode analytics** (tracks which mode performed best)
- **Theme patterns** (learns themes from user prompts)

Votes are no longer written to the parameter tuner or the quality predictor (R1-50). The reply carries `flaggedForReview`, true for a stored "not helpful" vote.

### 3. Pattern Recognition (Orthopedic Themes)
**Location**: `app/lib/learning/patternRecognition.ts`

Detects core orthopedic clinical themes:
- `clinical-consult`
- `surgical-planning`
- `complications-risk`
- `imaging-dx`
- `rehab-rtp`
- `evidence-brief`

Records which models score well for each theme. The detected theme sets the strategy's suggested temperature; no tuner is involved.

### 4. Dynamic Parameter Tuning (stopped)
**Location**: `app/lib/learning/parameterTuner.ts`

Stopped by R1-50 (D16). Nothing writes to it, no strategy reads its recommendations, and the analytics reply and dashboard no longer show it. Old rows are left in place.

### 5. What Chooses Models
**Location**: `app/lib/strategy/implementations/workflowStrategy.ts`

The workflow strategy is the only registered strategy:
- Complexity score below 30: BioMistral alone
- Otherwise: BioMistral drafts (with the optional second model from `LLM_SECOND_MODEL`, if set), one draft is selected using subspecialty weights, and BioMistral refines and reviews it

Votes do not affect its temperature, token limit or tool setting. The subspecialty weights are stored in the main database (`app/lib/clinical/subspecialty.ts`).

`adaptiveStrategy.ts`, which weighs historical performance to pick BioMistral or the optional second model, is in the repository but is not registered, so it does not run.

### 6. Quality Prediction Model
**Location**: `app/lib/learning/qualityPredictor.ts`

Predicts a quality score that is logged with each interaction. It does not change the reply. Votes are no longer written to it (R1-50), and the dashboard no longer shows it. Based on:
- Theme match
- Complexity alignment
- Model history
- Parameter optimality

---

## Notes

This learning system is scoped to orthopedic clinical workflows. If you expand OrthoAI into new domains, update theme patterns and parameter heuristics accordingly.
