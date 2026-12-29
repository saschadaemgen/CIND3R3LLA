/** The embedder of the demo: texts that share words are close. The packed documents were read with it too. */
const DIMENSIONS = 768;

export function sampleEmbedding(text: string): number[] {
  const v = new Array<number>(DIMENSIONS).fill(0);
  // The prefixes of the real model say what kind of text it is and not what it is about.
  for (const token of text.replace(/^search_(?:query|document): /, '').toLowerCase().match(/[a-z0-9]{4,}/g) ?? []) {
    let h = 0;
    for (const c of token.slice(0, 6)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    v[h % DIMENSIONS] = (v[h % DIMENSIONS] ?? 0) + 1;
  }
  const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / norm);
}
