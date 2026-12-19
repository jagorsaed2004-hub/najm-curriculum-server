/**
 * Extract a content zip into a filename → text map.
 * Accepts either `content/<id>/file` or `<id>/file` or bare files at the root.
 */
export function normalizeZipEntries(entries: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [raw, text] of Object.entries(entries)) {
    const name = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    if (name.endsWith("/")) continue;
    const base = name.split("/").pop()!;
    out[base] = text;
  }
  return out;
}
