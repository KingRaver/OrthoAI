/** Build a literal FTS5 search, including terms that also spell FTS operators. */
export function buildFtsQuery(query: string): string {
  const tokens = query.match(/[A-Za-z0-9]{2,}/g) ?? [];
  return [...new Set(tokens)].map(token => `"${token}"`).join(' OR ');
}
