/**
 * A code block's colors (CodeBlock.svelte): lowlight reads the code with highlight.js's grammars
 * and answers a tree, which is kept as nested spans and drawn as elements, never as HTML. Only a
 * block that names a language it knows is colored (```ts, ```py, ```sh: highlight.js's common
 * languages and their short names); no language is guessed. The library is fetched the first time
 * a block asks, in a chunk of its own, so a conversation without code never loads it, and a block
 * shows as plain text until it has. What was colored is kept, so a row scrolled back to shows its
 * colors at once.
 */

/** Colored code: text, and spans of it with highlight.js's class (`hljs-keyword`). */
export type Lit = string | { cls: string; children: Lit[] };

/** Longer code than this stays plain: coloring it would hold the page up. */
export const MAX_HIGHLIGHT = 40_000;
const KEPT = 200;

interface Node { type: string; value?: string; properties?: { className?: unknown }; children?: Node[] }
interface Low { registered(name: string): boolean; highlight(name: string, text: string): { children: Node[] } }

let low: Promise<Low> | undefined;
const kept = new Map<string, Lit[]>();
const keyOf = (text: string, lang: string) => `${lang.toLowerCase()}\n${text}`;

const litOf = (n: Node): Lit => {
  if (n.type === 'text') return n.value ?? '';
  const cls = n.properties?.className;
  return { cls: Array.isArray(cls) ? cls.join(' ') : '', children: (n.children ?? []).map(litOf) };
};

/** What `highlight` answered for this code before, if it is still kept. */
export const highlighted = (text: string, lang: string): Lit[] | undefined => kept.get(keyOf(text, lang));

/** `text` colored as `lang`, or undefined: no language named, one not known, too long, or the library couldn't be fetched. */
export async function highlight(text: string, lang: string): Promise<Lit[] | undefined> {
  const name = lang.trim().toLowerCase();
  if (!name || text.length > MAX_HIGHLIGHT) return undefined;
  const key = keyOf(text, name);
  const before = kept.get(key);
  if (before) return before;
  try {
    low ??= import('lowlight').then(({ createLowlight, common }) => createLowlight(common) as unknown as Low);
    const l = await low;
    if (!l.registered(name)) return undefined;
    const lit = l.highlight(name, text).children.map(litOf);
    if (kept.size >= KEPT) kept.delete(kept.keys().next().value!);
    kept.set(key, lit);
    return lit;
  } catch {
    // Offline with the chunk not yet cached, say: asked again by the next block.
    low = undefined;
    return undefined;
  }
}
