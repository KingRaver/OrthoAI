// R02-M1: the largest uploads the app accepts. Plain JavaScript because next.config.ts reads it too:
// Next's proxy keeps only the first part of a larger body, so its limit has to be above these.

function bytes(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Room for the multipart boundaries and text fields around a file. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

/** @param {Record<string, string | undefined>} [env] */
export function maxAudioBytes(env = process.env) {
  return bytes(env.STT_MAX_AUDIO_BYTES, 15 * 1024 * 1024);
}

/** @param {Record<string, string | undefined>} [env] */
export function maxKnowledgeUploadBytes(env = process.env) {
  return bytes(env.KNOWLEDGE_MAX_UPLOAD_BYTES, 25 * 1024 * 1024);
}

/** @param {Record<string, string | undefined>} [env] */
export function proxyBodyLimitBytes(env = process.env) {
  return Math.max(maxAudioBytes(env), maxKnowledgeUploadBytes(env)) + 1024 * 1024;
}
