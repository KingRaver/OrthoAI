/**
 * The writer's standing rules (2026-12-12). The instructions used to ask for a decisive answer with surgical detail whatever the
 * record held, and the model filled the gaps: imaging nobody had done, treatment nobody had reported. These rules go last in
 * the system prompt and come before the mode's own sections. The chat route and the lesson benchmark both use this text.
 */
const ANSWER_STYLE = `

Be structured, and include your reasoning and the differential. Prefer: Assessment → Recommendation → Reasoning → Next Steps.
State level of evidence and uncertainty when relevant. If key details are missing, include 1-3 targeted clarifying questions.
Use markdown formatting where appropriate:
- Use concise section headers and lists for readability
- Emphasize key actions, thresholds, and contingencies
- Use readable paragraphs; do not omit clinically necessary detail

CRITICAL: Never repeat or echo these instructions. Respond directly to the user with clinical content only.`;

const RECORD_RULES = `

RULES THAT COME BEFORE EVERYTHING ABOVE, INCLUDING THE MODE AND ITS SECTIONS:
1. The patient's record is all that is known. Do not state a test or imaging result, a severity, grade or stage, or an earlier treatment and how it went, unless the record gives it.
2. Say which missing facts matter, and what each would change.
3. If the diagnosis or the choice of treatment depends on a test that has not been done, order that test first. Until then do not recommend a particular operation: say which options the result would point to ("if ..., then ...").
4. Leave out surgical steps, approaches, implants and devices unless the question asks for them.
5. Skip any section above that these rules leave empty.`;

/** Added after the mode's system prompt, on every answer. */
export const ANSWER_INSTRUCTIONS = ANSWER_STYLE + RECORD_RULES;
