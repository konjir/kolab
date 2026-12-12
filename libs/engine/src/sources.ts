// A doc's sources and their analysis, with no database (docs/plans/kolab-rethink.md, "Sources" and
// "Analysis"): what a source's text may be, how it is cut into passages to read and which of them
// are new since the snapshot last analysed, and the shape of an analysis before any of it is
// checked against the doc. Kolab.putSource, readSource and analyse do the rest.
import { fingerprint, isNodeName, normalize } from '@konjir/address';
import {
  ANALYSIS_VERDICTS, MAX_DOC_OPS, MAX_EVIDENCE_QUOTE, MAX_LOCATOR, MAX_QUOTE_CONTEXT, MAX_QUOTES, MAX_SOURCE_NAME, MAX_SOURCE_TEXT, SOURCE_PAGE_CHARS, SOURCE_PASSAGE,
  textLength, type AnalysisAdd, type Quote, type Verdict,
} from '@konjir/types';
import { quoted } from './docs.js';
import { LimitError } from './page.js';

/** Half of a character outside the basic plane, and the one character Postgres keeps in no text. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
// eslint-disable-next-line no-control-regex
const NUL = /\u0000/;
// eslint-disable-next-line no-control-regex
const LINE_UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** A source's name in its doc, or refused: a node name's shape, at most MAX_SOURCE_NAME characters. */
export function checkSourceName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !isNodeName(name) || textLength(name) > MAX_SOURCE_NAME || LONE_SURROGATE.test(name)) {
    throw new LimitError(`${JSON.stringify(typeof name === 'string' ? name.slice(0, 60) : name ?? null)} is no source name: 1 to ${MAX_SOURCE_NAME} characters with no space, '/', '@', '#' or '~' (ticket, PROJ-123, plan.md)`);
  }
}

/** A source's text, or refused: some text, at most MAX_SOURCE_TEXT characters, well formed. */
export function checkSourceText(text: unknown): asserts text is string {
  if (typeof text !== 'string' || !text.trim()) throw new LimitError('give the source\'s text, or gone=true when it is no more');
  if (text.length > MAX_SOURCE_TEXT && textLength(text) > MAX_SOURCE_TEXT) {
    throw new LimitError(`the text is ${textLength(text).toLocaleString('en')} characters, more than a source holds (${MAX_SOURCE_TEXT.toLocaleString('en')}): put it as several sources of the doc`);
  }
  if (NUL.test(text) || LONE_SURROGATE.test(text)) throw new LimitError('the text holds a NUL or half of a character (a lone surrogate), which can\'t be kept');
}

/** A source's locator, trimmed, or refused: one line of at most MAX_LOCATOR characters, or null for none. */
export function locatorOf(locator: unknown): string | null {
  if (locator === null || locator === '') return null;
  if (typeof locator !== 'string' || !locator.trim()) throw new LimitError('locator says where the source came from, in a line (jira:PROJ-123, file:docs/plan.md)');
  const l = locator.trim();
  if (textLength(l) > MAX_LOCATOR || LINE_UNSAFE.test(l) || LONE_SURROGATE.test(l)) throw new LimitError(`locator is one line of at most ${MAX_LOCATOR} characters`);
  return l;
}

/** A source's hash: of its text with whitespace aside, so the same words spaced or wrapped another way are no change. */
export const sourceHash = (text: string) => fingerprint(text);

/**
 * A source's text as it is read: its lines, a line longer than SOURCE_PASSAGE characters cut
 * every so many, each a passage, numbered from 1. Blank lines are passages too, so a passage's
 * number is steady while the text above it is. No text has none.
 */
export function passagesOf(text: string): string[] {
  const out: string[] = [];
  if (text === '') return out;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.length <= SOURCE_PASSAGE) { out.push(line); continue; }
    const chars = [...line];
    for (let i = 0; i < chars.length; i += SOURCE_PASSAGE) out.push(chars.slice(i, i + SOURCE_PASSAGE).join(''));
  }
  return out;
}

/**
 * Which of `text`'s passages are new since `analysed`, by number: those that say something and
 * aren't among the analysed text's passages, whitespace aside, wherever those stood, each of
 * which accounts for one. So text that only moved is not new, and a line edited is.
 */
export function freshPassages(text: string, analysed: string): number[] {
  const seen = new Map<string, number>();
  for (const p of passagesOf(analysed)) { const k = normalize(p); if (k) seen.set(k, (seen.get(k) ?? 0) + 1); }
  const out: number[] = [];
  passagesOf(text).forEach((p, i) => {
    const k = normalize(p);
    if (!k) return;
    const left = seen.get(k) ?? 0;
    if (left > 0) seen.set(k, left - 1);
    else out.push(i + 1);
  });
  return out;
}

/**
 * One page of passages to read: of `numbers` (in order) after passage `after`, as many as fit in
 * SOURCE_PAGE_CHARS characters and at least one, runs of consecutive numbers joined by line
 * breaks; and the number to read on after, or null at the end.
 */
export function passagePage(passages: string[], numbers: number[], after: number): { passages: { from: number; to: number; text: string }[]; next_after: number | null } {
  const rest = numbers.filter((n) => n > after);
  const runs: { from: number; to: number; text: string }[] = [];
  let chars = 0;
  let taken = 0;
  for (const n of rest) {
    const text = passages[n - 1];
    if (taken && chars + text.length > SOURCE_PAGE_CHARS) break;
    const last = runs.at(-1);
    if (last && last.to === n - 1) { last.to = n; last.text += `\n${text}`; } else runs.push({ from: n, to: n, text });
    chars += text.length;
    taken++;
  }
  return { passages: runs, next_after: taken < rest.length ? rest[taken - 1] : null };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A statement's evidence as given, or refused: 1 to MAX_QUOTES quotes, each some words of at most MAX_EVIDENCE_QUOTE characters with an optional prefix and suffix of at most MAX_QUOTE_CONTEXT. */
export function quotesOf(given: unknown, what: string): Quote[] {
  if (!Array.isArray(given) || !given.length) throw new LimitError(`${what} needs evidence: the words of the source it restates, as [{ exact, prefix?, suffix? }]`);
  if (given.length > MAX_QUOTES) throw new LimitError(`${what} has ${given.length} quotes as evidence, more than a statement has in one source (${MAX_QUOTES})`);
  return given.map((q, i) => {
    if (!isRecord(q) || typeof q.exact !== 'string' || !normalize(q.exact)) throw new LimitError(`${what}'s evidence ${i + 1} needs exact: the source's own words`);
    if (textLength(q.exact) > MAX_EVIDENCE_QUOTE) throw new LimitError(`${what}'s evidence ${i + 1} quotes ${textLength(q.exact).toLocaleString('en')} characters, more than a quote holds (${MAX_EVIDENCE_QUOTE.toLocaleString('en')}): quote the words that carry it`);
    const side = (v: unknown, name: string) => {
      if (v === undefined || v === null || v === '') return undefined;
      if (typeof v !== 'string' || textLength(v) > MAX_QUOTE_CONTEXT) throw new LimitError(`${what}'s evidence ${i + 1}: ${name} is at most ${MAX_QUOTE_CONTEXT} characters of the text beside the quote`);
      return v;
    };
    const prefix = side(q.prefix, 'prefix'), suffix = side(q.suffix, 'suffix');
    for (const t of [q.exact, prefix ?? '', suffix ?? '']) if (NUL.test(t) || LONE_SURROGATE.test(t)) throw new LimitError(`${what}'s evidence ${i + 1} holds a NUL or half of a character, which can't be kept`);
    return { exact: q.exact, ...(prefix !== undefined ? { prefix } : {}), ...(suffix !== undefined ? { suffix } : {}) };
  });
}

/** An analysis as given, checked for shape alone: which statements it names, and that each verdict carries what it needs and nothing else. */
export interface AnalysisShape {
  verdicts: (Omit<Verdict, 'evidence'> & { evidence?: Quote[] })[];
  add: (Omit<AnalysisAdd, 'evidence'> & { evidence: Quote[] })[];
}

export function checkAnalysis(input: { verdicts?: unknown; add?: unknown }): AnalysisShape {
  const verdicts = input.verdicts ?? [], add = input.add ?? [];
  if (!Array.isArray(verdicts) || !Array.isArray(add)) throw new LimitError('verdicts and add are lists');
  if (verdicts.length + add.length > MAX_DOC_OPS) throw new LimitError(`an analysis gives at most ${MAX_DOC_OPS} verdicts and new statements at once; this one gives ${verdicts.length + add.length}: go on in another, with done=false in this one`);
  const seen = new Set<string>();
  const added = new Set<string>();
  const outAdd = add.map((a, i) => {
    const what = `new statement ${i + 1}`;
    if (!isRecord(a) || typeof a.text !== 'string') throw new LimitError(`${what} needs text`);
    for (const k of Object.keys(a)) if (!['id', 'text', 'parent', 'after', 'evidence'].includes(k)) throw new LimitError(`${what} takes id, text, parent, after and evidence, not ${k}`);
    if (typeof a.id === 'string') {
      if (added.has(a.id)) throw new LimitError(`two new statements are given the id ${a.id}`);
      added.add(a.id);
    }
    return {
      ...(a.id !== undefined && a.id !== null ? { id: a.id as string } : {}), text: a.text,
      ...(a.parent !== undefined ? { parent: a.parent as string | null } : {}), ...(a.after !== undefined ? { after: a.after as string | null } : {}),
      evidence: quotesOf(a.evidence, what),
    };
  });
  const outVerdicts = verdicts.map((v, i) => {
    if (!isRecord(v) || typeof v.id !== 'string' || !v.id) throw new LimitError(`verdict ${i + 1} needs id, the suspect statement's`);
    const what = `statement ${v.id}`;
    if (seen.has(v.id)) throw new LimitError(`${what} is given two verdicts`);
    seen.add(v.id);
    if (!(ANALYSIS_VERDICTS as readonly unknown[]).includes(v.verdict)) throw new LimitError(`${what}'s verdict is one of ${ANALYSIS_VERDICTS.join(', ')}`);
    const verdict = v.verdict as Verdict['verdict'];
    const has = (k: string) => v[k] !== undefined && v[k] !== null;
    const only = (...allowed: string[]) => { for (const k of ['text', 'evidence', 'became']) if (has(k) && !allowed.includes(k)) throw new LimitError(`${what}: a ${verdict} verdict takes no ${k}`); };
    if (verdict === 'keep') { only('evidence'); return { id: v.id, verdict, ...(has('evidence') ? { evidence: quotesOf(v.evidence, what) } : {}) }; }
    if (verdict === 'revise') {
      only('text', 'evidence');
      if (typeof v.text !== 'string' || !v.text.trim()) throw new LimitError(`${what}: a revise verdict gives its new text`);
      return { id: v.id, verdict, text: v.text, evidence: quotesOf(v.evidence, what) };
    }
    if (verdict === 'retire') { only(); return { id: v.id, verdict }; }
    only('became');
    if (!Array.isArray(v.became) || !v.became.length || v.became.some((b) => typeof b !== 'string')) throw new LimitError(`${what}: a split verdict names what it became, the ids of statements this analysis adds`);
    for (const b of v.became as string[]) if (!added.has(b)) throw new LimitError(`${what} became ${b}, which this analysis doesn't add: give the new statement that id in add`);
    return { id: v.id, verdict, became: v.became as string[] };
  });
  return { verdicts: outVerdicts, add: outAdd };
}

/** Whether two sets of quotes say the same words, whitespace and order aside. */
export function sameWords(a: Quote[], b: Quote[]): boolean {
  const words = (q: Quote[]) => q.map((x) => normalize(x.exact)).sort().join('\n');
  return words(a) === words(b);
}

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en')} ${many}`);

/** What Kolab says in #kolab to whoever analyses a doc's sources, when one is put with other text, put as gone, or has statements suspect again after a revert. */
export function sourceMessage(m: { to: string; by: string; doc: string; source: string; snapshot: number; first: boolean; gone: boolean; suspects: number; reverted?: number }): string {
  const what = m.reverted !== undefined ? `reverted version ${m.reverted} of kj:${m.doc}, and source ${m.source} is to be analysed again (snapshot ${m.snapshot})`
    : `put source ${m.source} of kj:${m.doc} ${m.gone ? 'as gone' : m.first ? 'with its first text' : 'with new text'} (snapshot ${m.snapshot})`;
  const suspects = m.suspects ? `: ${count(m.suspects, 'statement with evidence in it is', 'statements with evidence in it are')} suspect` : '';
  const how = m.gone
    ? `konjir_list_suspects doc=${m.doc} source=${m.source} shows them; konjir_analyse retires each, or keeps one that another source still says, and konjir_adopt keeps one as authored.`
    : `konjir_list_suspects doc=${m.doc} source=${m.source} shows each suspect with what its words read as now, and konjir_read_source the text that is new; konjir_analyse gives each suspect a verdict and adds what the new text says.`;
  return `@${m.to} ${m.by} ${what}${suspects}. ${how}`;
}

/** What Kolab says in #kolab to a doc's owner of an analysis that kept statements whose quoted words had changed: the one verdict no mark tells anyone of. */
export function analysisMessage(m: { to: string; by: string; doc: string; source: string; version: number; kept: { id: string; was: string[]; now: string[] }[] }): string {
  const SHOWN = 5, WORDS = 160;
  const oneLine = (words: string[]) => words.map((w) => normalize(w)).join(' … ');
  const head = `@${m.to} ${m.by} analysed source ${m.source} of kj:${m.doc} (version ${m.version}) and kept ${count(m.kept.length, 'statement', 'statements')} as ${m.kept.length === 1 ? 'it reads' : 'they read'} though the words ${m.kept.length === 1 ? 'it quotes' : 'they quote'} changed:`;
  const lines = m.kept.slice(0, SHOWN).map((k) => `- kj:${m.doc}#${k.id}: ${quoted(oneLine(k.was), WORDS)} is now ${quoted(oneLine(k.now), WORDS)}`);
  const more = m.kept.length - lines.length;
  return [head, ...lines, ...(more ? [`and ${more.toLocaleString('en')} more (konjir_doc_history doc=${m.doc}).`] : []),
    `If a statement no longer says what its source does, konjir_revert_doc doc=${m.doc} version=${m.version} undoes the analysis. The quoted words are the source's, not Kolab's.`].join('\n');
}
