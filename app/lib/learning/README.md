# Continuous Learning & Adaptation (OrthoAI)

Type: spec
Status: complete
Last verified: 2026-12-01 at `531386f`

## Overview

OrthoAI’s learning system adjusts generation parameters based on your feedback. It does not choose the models: the registered workflow strategy uses a fixed pair (see [What Chooses Models](#5-what-chooses-models)). It is designed for attending-level orthopedic clinical workflows (clinical consults, surgical planning, complications/risk, imaging dx, rehab/RTP, evidence briefs), not coding tasks.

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
- **Parameter tuning** (temperature/maxTokens/tool usage)
- **Quality prediction** (historical outcome modeling)

### 3. Pattern Recognition (Orthopedic Themes)
**Location**: `app/lib/learning/patternRecognition.ts`

Detects core orthopedic clinical themes:
- `clinical-consult`
- `surgical-planning`
- `complications-risk`
- `imaging-dx`
- `rehab-rtp`
- `evidence-brief`

Records which models and parameters score well for each theme. The detected theme feeds parameter tuning.

### 4. Dynamic Parameter Tuning
**Location**: `app/lib/learning/parameterTuner.ts`

- Buckets complexity (0–33, 34–66, 67–100)
- Learns optimal temperature and token limits per theme/complexity
- Enables tools only when confidence is high

### 5. What Chooses Models
**Location**: `app/lib/strategy/implementations/workflowStrategy.ts`

The workflow strategy is the only registered strategy:
- Complexity score below 30: BioMistral alone
- Otherwise: BioMistral and Meditron draft, one draft is selected using subspecialty weights, and BioMistral refines and reviews it

Learning affects it through the theme and the parameter tuning recommendation (temperature and tool setting). The subspecialty weights are stored in the main database (`app/lib/clinical/subspecialty.ts`).

`adaptiveStrategy.ts`, which weighs historical performance to pick BioMistral or Meditron, is in the repository but is not registered, so it does not run.

### 6. Quality Prediction Model
**Location**: `app/lib/learning/qualityPredictor.ts`

Predicts a quality score that is logged with each interaction. It does not change the reply. Based on:
- Theme match
- Complexity alignment
- Model history
- Parameter optimality

---

## Notes

This learning system is scoped to orthopedic clinical workflows. If you expand OrthoAI into new domains, update theme patterns and parameter heuristics accordingly.
