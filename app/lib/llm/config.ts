// app/lib/llm/config.ts

const DEFAULT_LLM_BASE_URL = 'http://localhost:8080/v1';
// D9: the time limit is 30 minutes for each model call.
const DEFAULT_LLM_TIMEOUT_MS = 1800000; // 30 minutes
const MIN_LLM_TIMEOUT_MS = 600000; // 10 minutes
const MAX_LLM_TIMEOUT_MS = 1800000; // 30 minutes

// A setting that is cut is reported once per distinct value, not on every request.
const reportedTimeoutCuts = new Set<string>();

function warnTimeoutCut(raw: number, used: number): void {
  const key = `${raw}->${used}`;
  if (reportedTimeoutCuts.has(key)) return;
  reportedTimeoutCuts.add(key);
  console.warn(
    `[Config] LLM_REQUEST_TIMEOUT_MS=${raw} (${Math.round(raw / 60000)} min) is outside ` +
      `${MIN_LLM_TIMEOUT_MS}-${MAX_LLM_TIMEOUT_MS} ms (10-30 min); using ${used} ms (${Math.round(used / 60000)} min).`
  );
}

/** Test helper: forget which cuts were already reported. */
export function resetLlmTimeoutWarningsForTests(): void {
  reportedTimeoutCuts.clear();
}

function normalizeBaseUrl(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

export function getLlmBaseUrl(): string {
  return normalizeBaseUrl(process.env.LLM_BASE_URL || DEFAULT_LLM_BASE_URL);
}

export function getLlmChatUrl(): string {
  return `${getLlmBaseUrl()}/chat/completions`;
}

/**
 * Model-to-endpoint mapping for multi-server deployments
 *
 * Supported config methods (checked in order):
 * 1. LLM_BASE_URL_<MODEL> env vars (e.g., LLM_BASE_URL_MY_SECOND_MODEL=http://localhost:8082/v1)
 * 2. MODEL_ENDPOINTS JSON env var
 * 3. Falls back to LLM_BASE_URL
 */

function getModelEndpointFromEnv(model: string): string | undefined {
  // Convert model name to env var format: biomistral-7b-instruct -> BIOMISTRAL_7B_INSTRUCT
  const envKey = `LLM_BASE_URL_${model.toUpperCase().replace(/-/g, '_')}`;
  return process.env[envKey];
}

function getModelEndpointsFromJson(): Record<string, string> {
  const envValue = process.env.MODEL_ENDPOINTS;
  if (!envValue) return {};

  try {
    return JSON.parse(envValue) as Record<string, string>;
  } catch {
    console.warn('[Config] Failed to parse MODEL_ENDPOINTS JSON, using individual env vars');
    return {};
  }
}

export function getLlmChatUrlForModel(model: string): string {
  // First check for model-specific env var (LLM_BASE_URL_MY_SECOND_MODEL, etc.)
  const envEndpoint = getModelEndpointFromEnv(model);
  if (envEndpoint) {
    return `${normalizeBaseUrl(envEndpoint)}/chat/completions`;
  }

  // Then check MODEL_ENDPOINTS JSON
  const jsonEndpoints = getModelEndpointsFromJson();
  if (jsonEndpoints[model]) {
    return `${normalizeBaseUrl(jsonEndpoints[model])}/chat/completions`;
  }

  // Fall back to default LLM_BASE_URL
  return `${getLlmBaseUrl()}/chat/completions`;
}

export function getLlmApiKey(): string {
  return process.env.LLM_API_KEY || 'llama.cpp';
}

export function getDefaultModel(): string {
  return process.env.LLM_DEFAULT_MODEL || 'biomistral-7b-instruct';
}

/**
 * The workflow's optional second model (R1-56, D24, D20). Unset by default: the workflow then uses
 * BioMistral alone. Set LLM_SECOND_MODEL to the alias of a second llama-server (for example one started
 * with `--alias my-second-model`) and point `LLM_BASE_URL_<MODEL>` at it. The choice of model waits
 * for the Phase 5 gate (T2).
 */
export function getSecondModel(): string | null {
  const value = process.env.LLM_SECOND_MODEL?.trim();
  if (!value || value === getDefaultModel()) return null;
  return value;
}

/**
 * The model that drafts lessons from corrections (PRIVATE_LEARNING O4, decided by the operator on 2026-12-07: Qwen3.5-9B Q4_K_M).
 * Its server is found like any model's (`LLM_BASE_URL_<MODEL>`). `LLM_LESSON_DRAFT_MODEL` overrides the name. The learning loop may
 * not change this setting (specs/PRIVATE_LEARNING.md section 8.1).
 */
export function getLessonDraftingModel(): string {
  return process.env.LLM_LESSON_DRAFT_MODEL?.trim() || 'qwen3.5-9b';
}

export function getEmbeddingBaseUrl(): string {
  const base = process.env.EMBEDDING_BASE_URL || process.env.LLM_BASE_URL || DEFAULT_LLM_BASE_URL;
  return normalizeBaseUrl(base);
}

export function getEmbeddingUrl(): string {
  return `${getEmbeddingBaseUrl()}/embeddings`;
}

export function getEmbeddingModel(): string {
  return process.env.EMBEDDING_MODEL || 'nomic-embed-text';
}

export function getLlmRequestTimeoutMs(): number {
  const rawText = process.env.LLM_REQUEST_TIMEOUT_MS;
  const raw = parseInt(rawText || `${DEFAULT_LLM_TIMEOUT_MS}`, 10);
  if (Number.isNaN(raw)) {
    console.warn(
      `[Config] LLM_REQUEST_TIMEOUT_MS="${rawText}" is not a number; using ${DEFAULT_LLM_TIMEOUT_MS} ms (30 min).`
    );
    return DEFAULT_LLM_TIMEOUT_MS;
  }
  if (raw < MIN_LLM_TIMEOUT_MS) {
    warnTimeoutCut(raw, MIN_LLM_TIMEOUT_MS);
    return MIN_LLM_TIMEOUT_MS;
  }
  if (raw > MAX_LLM_TIMEOUT_MS) {
    warnTimeoutCut(raw, MAX_LLM_TIMEOUT_MS);
    return MAX_LLM_TIMEOUT_MS;
  }
  return raw;
}
