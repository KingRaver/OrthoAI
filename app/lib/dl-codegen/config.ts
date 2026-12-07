// app/lib/dl-codegen/config.ts
// R1-34: one switch for the whole module. Off unless ENABLE_DL_CODEGEN is exactly "true".

export function isDlCodegenEnabled(): boolean {
  return process.env.ENABLE_DL_CODEGEN?.trim().toLowerCase() === 'true';
}
