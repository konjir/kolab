/**
 * Docs of statements (migration 0066; docs/plans/kolab-rethink.md): what a write of a doc does to
 * its statements, worked out here with no database, and checked whole before Kolab writes anything
 * (Kolab.writeDoc). A statement keeps its id for good: an edit changes its text or its place, a
 * retiring leaves its id and address where they were, and no id is ever given to another statement.
 */
import { fingerprint, formatAddress, isElementId, isNodeName, parseAddress } from '@konjir/address';
import {
  MARKS_NAMED, MAX_DOC_NAME, MAX_DOC_NOTE, MAX_DOC_OPS, MAX_REFERENCE, MAX_RELIES_ON, MAX_STATEMENT_ID, MAX_STATEMENT_TEXT, MAX_STATEMENTS, MAX_STATEMENTS_EVER, MAX_TEXT, MAX_WRITE_RELIES,
  textLength, type DocMarkReason, type DocOp,
} from '@konjir/types';
import { LimitError } from './page.js';

/** A statement as a doc holds it: as it is now, retired or not. */
export interface StatementState {
  id: string;
  text: string;
  parent: string | null;
  /** Its place among the doc's statements: they read in this order, whatever each sits under. */
  ord: number;
  retired: boolean;
  became: string[] | null;
  /** The doc's version that last changed it. */
  seq: number;
  /** Of its own text. */
  fingerprint: string;
  /** Of its text and of everything under it: what a link pins (treeFingerprints). */
  tree: string;
}

/** What a write did to a doc's statements, before any of it is written. */
export interface Applied {
  /** Every statement the doc holds once the write is done, retired ones too, by id. */
  next: Map<string, StatementState>;
  added: string[];
  /** Statements whose text or parent the write changed. */
  edited: string[];
  retired: string[];
  /** Statements whose place alone the write changed: no version of theirs is written for it. */
  moved: string[];
  /** Statements whose tree fingerprint moved, or that were retired: the links to them are judged again. */
  touched: string[];
  /** What each statement the write gave `relies_on` now relies on: addresses, as given. */
  relies: Map<string, string[]>;
  /** Whether a statement the doc already held has another place: pages of the doc read before no longer line up. */
  replaced: boolean;
}

/** A character no reference, note or title holds, being one line shown to others: controls, and the line and paragraph separators. */
const LINE_UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** Half of a character outside the basic plane: text that holds one isn't well formed, and the database refuses it or keeps another character in its place. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** A doc's name, or refused: a node name's shape, at most MAX_DOC_NAME characters, and not starting as an address does (kj:). */
export function checkDocName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !isNodeName(name) || textLength(name) > MAX_DOC_NAME || name.startsWith('kj:') || LONE_SURROGATE.test(name)) {
    throw new LimitError(`${JSON.stringify(typeof name === 'string' ? name.slice(0, 60) : name ?? null)} is no doc name: a doc is named with 1 to ${MAX_DOC_NAME} characters, none of them a space, a control character, '/', '@', '#' or '~', and not starting with kj: (export-plan, PROJ-123)`);
  }
}

/** One line of at most `max` characters, or refused, naming `what` it is. Null is none. */
export function checkDocLine(what: string, line: unknown, max: number): asserts line is string | null {
  if (line === null) return;
  if (typeof line !== 'string' || !line.trim()) throw new LimitError(`${what} is a line of words: give some, or leave it out`);
  if (LINE_UNSAFE.test(line)) throw new LimitError(`${what} is one line: it holds a line break or a control character`);
  if (LONE_SURROGATE.test(line)) throw new LimitError(`${what} holds half of a character (a lone surrogate), which can't be kept`);
  const n = textLength(line);
  if (n > max) throw new LimitError(`${what} is ${n.toLocaleString('en')} characters; the limit is ${max.toLocaleString('en')}`);
}

/** A reference that holds a link, trimmed, or refused: one line of at most MAX_REFERENCE characters. */
export function referenceOf(ref: unknown): string {
  if (typeof ref !== 'string' || !ref.trim()) throw new LimitError('as says what relies on the statement, in your own words: a pull request, a branch, a file (gh:acme/orders#251, branch export-csv)');
  checkDocLine('as', ref, MAX_REFERENCE);
  return ref.trim();
}

/**
 * The doc and statement an address names, for a kolab's own reader: kj:<doc>#<statement>, or the
 * same with the kolab's own name before it. Another kolab's, one with a quote, and one naming no
 * statement are refused; so is one naming a version, unless `versioned`.
 */
export function statementAddress(given: unknown, kolab: string, what: string, versioned = false): { doc: string; id: string; version?: number } {
  if (typeof given !== 'string' || !given.trim()) throw new LimitError(`${what} is a statement's address: kj:<doc>#<statement>`);
  let a;
  try { a = parseAddress(given.trim()); } catch (e) { throw new LimitError(`${what}: ${(e as Error).message.replace(/<node>/g, '<doc>').replace(/<element>/g, '<statement>')}`); }
  if (a.kolab !== undefined && a.kolab !== kolab) throw new LimitError(`${what} names kolab ${a.kolab}: a statement is read and relied on in its own kolab, ${kolab}`);
  if (a.selector) throw new LimitError(`${what} quotes words inside a statement (~q): name the statement, kj:${a.node}#${a.element}`);
  if (!a.element) throw new LimitError(`${what} names the doc ${a.node} and no statement of it: kj:${a.node}#<statement>. A link is to one statement, since one to a whole doc would be marked by every change in it`);
  if (a.version !== undefined && !versioned) throw new LimitError(`${what} names version ${a.version}: leave the version out here, kj:${a.node}#${a.element}`);
  return { doc: a.node, id: a.element, ...(a.version !== undefined ? { version: a.version } : {}) };
}

/** kj:<doc>#<statement>, as the doc's own kolab reads it; with `version`, as that version had it. */
export function addressOf(doc: string, id: string, version?: number): string {
  return formatAddress({ node: doc, element: id, ...(version !== undefined ? { version } : {}) });
}

function checkId(id: unknown, what: string): asserts id is string {
  if (!isElementId(id) || textLength(id) > MAX_STATEMENT_ID || LONE_SURROGATE.test(id)) {
    throw new LimitError(`${what} ${JSON.stringify(typeof id === 'string' ? id.slice(0, 60) : id ?? null)} is no statement id: 1 to ${MAX_STATEMENT_ID} characters with no space, control character or '~' (R12, export.headers)`);
  }
}

function checkStatementText(id: string, text: unknown): asserts text is string {
  if (typeof text !== 'string' || !text.trim()) throw new LimitError(`statement ${id} has no text: a statement says one thing, in words`);
  if (text.includes('\u0000')) throw new LimitError(`statement ${id}'s text holds a NUL character, which can't be kept`);
  if (LONE_SURROGATE.test(text)) throw new LimitError(`statement ${id}'s text holds half of a character (a lone surrogate), which can't be kept`);
  const n = textLength(text);
  if (n > MAX_STATEMENT_TEXT) throw new LimitError(`statement ${id}'s text is ${n.toLocaleString('en')} characters; the limit is ${MAX_STATEMENT_TEXT.toLocaleString('en')}. Split it into statements`);
}

/** The ops of a write as given, checked for shape alone: an array of at most `max` (MAX_DOC_OPS), each an add, an edit or a retire. */
export function checkOps(ops: unknown, max: number = MAX_DOC_OPS): asserts ops is DocOp[] {
  if (!Array.isArray(ops)) throw new LimitError('ops is the list of changes to the doc: [{ "op": "add", "text": "…" }, { "op": "edit", "id": "…", "text": "…" }, { "op": "retire", "id": "…" }]');
  if (ops.length > max) throw new LimitError(`that is ${ops.length} changes in one write; the limit is ${max}. Write the doc in several writes`);
  let relied = 0;
  ops.forEach((o, i) => {
    const n = `change ${i + 1}`;
    if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new LimitError(`${n} is not a change: give { "op": "add" | "edit" | "retire", … }`);
    const op = o as Record<string, unknown>;
    const takes = op.op === 'add' ? ['op', 'id', 'text', 'parent', 'after', 'relies_on'] : op.op === 'edit' ? ['op', 'id', 'text', 'parent', 'after', 'relies_on'] : op.op === 'retire' ? ['op', 'id', 'became'] : null;
    if (!takes) throw new LimitError(`${n} has op ${JSON.stringify(op.op ?? null)}: an op is add, edit or retire`);
    const extra = Object.keys(op).filter((k) => !takes.includes(k));
    if (extra.length) throw new LimitError(`${n} (${op.op}) takes ${takes.slice(1).join(', ')}, not ${extra.join(', ')}`);
    if (op.op !== 'add' || op.id !== undefined) checkId(op.id, `${n}'s id`);
    for (const k of ['parent', 'after'] as const) if (op[k] !== undefined && op[k] !== null) checkId(op[k], `${n}'s ${k}`);
    for (const k of ['relies_on', 'became'] as const) {
      const list = op[k];
      if (list === undefined) continue;
      if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new LimitError(`${n}'s ${k} is a list of ${k === 'became' ? 'statement ids' : 'addresses'}`);
      if (list.length > MAX_RELIES_ON) throw new LimitError(`${n}'s ${k} names ${list.length}; the limit is ${MAX_RELIES_ON}`);
      if (new Set(list).size !== list.length) throw new LimitError(`${n}'s ${k} names one twice`);
      if (k === 'relies_on') relied += list.length;
    }
  });
  if (relied > MAX_WRITE_RELIES) throw new LimitError(`that write's relies_on name ${relied.toLocaleString('en')} statements in all; the limit is ${MAX_WRITE_RELIES.toLocaleString('en')}. Write the doc in several writes`);
}

/**
 * Each statement's tree fingerprint: of its own text for one with nothing under it, and for any
 * other of its own text and of each live statement under it, by id, whatever their order. So it
 * moves when the statement's text does, when anything under it changes, comes or goes, and never
 * for a change of order alone. A retired statement's is its own text's.
 */
export function treeFingerprints(statements: Iterable<Pick<StatementState, 'id' | 'parent' | 'retired' | 'fingerprint'>>): Map<string, string> {
  const all = [...statements];
  const under = new Map<string, string[]>();
  for (const s of all) if (!s.retired && s.parent !== null) under.set(s.parent, [...(under.get(s.parent) ?? []), s.id]);
  const own = new Map(all.map((s) => [s.id, s.fingerprint]));
  const tree = new Map<string, string>();
  const of = (id: string): string => {
    const done = tree.get(id);
    if (done !== undefined) return done;
    const kids = (under.get(id) ?? []).sort();
    const fp = kids.length ? fingerprint([own.get(id)!, ...kids.map((k) => `${k} ${of(k)}`)].join('\n')) : own.get(id)!;
    tree.set(id, fp);
    return fp;
  };
  // No cycle reaches here: applyOps refuses one before it asks.
  for (const s of all) of(s.id);
  return tree;
}

/** The ids under `root` among `statements`, by their parents as they are now, retired ones too; not `root` itself. */
export function idsUnder(statements: Iterable<Pick<StatementState, 'id' | 'parent'>>, root: string): string[] {
  const kids = new Map<string, string[]>();
  for (const s of statements) if (s.parent !== null) kids.set(s.parent, [...(kids.get(s.parent) ?? []), s.id]);
  const out: string[] = [];
  const seen = new Set<string>([root]);
  const walk = (id: string) => { for (const k of kids.get(id) ?? []) if (!seen.has(k)) { seen.add(k); out.push(k); walk(k); } };
  walk(root);
  return out;
}

/**
 * `ops` applied in order to a doc's statements as they are (`current`), giving the doc as the
 * write leaves it, or refused, naming the change, with nothing applied. `seq` is the version the
 * write would be. An id is the subject of one change in a write at most. `max` is the most changes
 * taken: MAX_DOC_OPS for a member's write, more only for Kolab's own (removing a doc).
 */
export function applyOps(doc: string, current: StatementState[], ops: DocOp[], seq: number, max: number = MAX_DOC_OPS): Applied {
  checkOps(ops, max);
  const next = new Map(current.map((s) => [s.id, { ...s }]));
  const before = new Map(current.map((s) => [s.id, s]));
  const subject = new Set<string>();
  const added: string[] = [], retired: string[] = [];
  const relies = new Map<string, string[]>();
  let given = current.reduce((n, s) => { const m = /^s(\d{1,9})$/.exec(s.id); return m ? Math.max(n, Number(m[1])) : n; }, 0);
  const live = () => [...next.values()].filter((s) => !s.retired);
  const liveOne = (id: string, what: string) => {
    const s = next.get(id);
    if (!s) throw new LimitError(`${what}: ${doc} has no statement ${id}`);
    if (s.retired) throw new LimitError(`${what}: statement ${id} of ${doc} is retired`);
    return s;
  };
  /** The place for `id` right after `after` (null: first), among the live statements but itself. */
  const placeAfter = (id: string, after: string | null, what: string): number => {
    for (let attempt = 0; ; attempt++) {
      const others = live().filter((s) => s.id !== id).sort((a, b) => a.ord - b.ord || (a.id < b.id ? -1 : 1));
      if (after === null) return others.length ? others[0].ord - 1 : 1;
      if (after === id) throw new LimitError(`${what}: a statement can't come after itself`);
      const at = liveOne(after, what);
      const following = others.find((s) => s.ord > at.ord);
      const ord = following ? (at.ord + following.ord) / 2 : at.ord + 1;
      if (ord > at.ord && (!following || ord < following.ord)) return ord;
      // No number is left between the two: the doc's statements take whole places again, in their order.
      if (attempt) throw new Error(`no place after ${after} in ${doc}`);
      others.forEach((s, i) => { s.ord = i + 1; });
    }
  };
  ops.forEach((op, i) => {
    const what = `change ${i + 1} (${op.op})`;
    if (op.op === 'add') {
      let id = op.id;
      if (id === undefined) { do { id = `s${++given}`; } while (next.has(id)); }
      if (next.has(id)) throw new LimitError(`${what}: ${doc} ${next.get(id)!.retired && before.has(id) ? 'had' : 'has'} a statement ${id} already: an id is never given to another statement. Edit it, or add under another id`);
      checkStatementText(id, op.text);
      const parent = op.parent ?? null;
      if (parent !== null) liveOne(parent, `${what}'s parent`);
      const ord = op.after === undefined ? live().reduce((m, s) => Math.max(m, s.ord), 0) + 1 : placeAfter(id, op.after, `${what}'s after`);
      const fp = fingerprint(op.text);
      next.set(id, { id, text: op.text, parent, ord, retired: false, became: null, seq, fingerprint: fp, tree: fp });
      added.push(id);
      subject.add(id);
      if (op.relies_on) relies.set(id, op.relies_on);
      return;
    }
    if (subject.has(op.id)) throw new LimitError(`${what}: statement ${op.id} is changed twice in this write: put what you mean for it in one change`);
    subject.add(op.id);
    const s = liveOne(op.id, what);
    if (op.op === 'retire') {
      s.retired = true;
      s.became = op.became?.length ? [...op.became] : null;
      retired.push(s.id);
      relies.delete(s.id);
      return;
    }
    if (op.text === undefined && op.parent === undefined && op.after === undefined && op.relies_on === undefined) {
      throw new LimitError(`${what}: nothing of statement ${op.id} is changed: give its text, parent, after or relies_on`);
    }
    if (op.text !== undefined) { checkStatementText(s.id, op.text); s.text = op.text; s.fingerprint = fingerprint(op.text); }
    if (op.parent !== undefined) {
      if (op.parent === s.id) throw new LimitError(`${what}: a statement can't sit under itself`);
      if (op.parent !== null) liveOne(op.parent, `${what}'s parent`);
      s.parent = op.parent;
    }
    if (op.after !== undefined) s.ord = placeAfter(s.id, op.after, `${what}'s after`);
    if (op.relies_on) relies.set(s.id, op.relies_on);
  });

  // The doc as the write leaves it, judged whole.
  const now = live();
  for (const s of now) {
    if (s.parent === null) continue;
    const p = next.get(s.parent);
    if (!p || p.retired) throw new LimitError(`statement ${s.id} sits under ${s.parent}, which ${p ? 'this write retires' : 'is not in the doc'}: retire ${s.id} too, or move it with { "op": "edit", "id": ${JSON.stringify(s.id)}, "parent": … }`);
    const seen = new Set([s.id]);
    for (let at: string | null = s.parent; at !== null; at = next.get(at)!.parent) {
      if (seen.has(at)) throw new LimitError(`statement ${s.id} would sit under itself, through ${at}: a statement's parents never lead back to it`);
      seen.add(at);
    }
  }
  for (const id of retired) {
    for (const b of next.get(id)!.became ?? []) {
      const s = next.get(b);
      if (b === id || !s || s.retired) throw new LimitError(`statement ${id}'s became names ${b}, which ${b === id ? 'is itself' : s ? 'is retired' : 'is not in the doc'}: name the statements it lives on as, added in this write or there already`);
    }
  }
  if (now.length > MAX_STATEMENTS) throw new LimitError(`${doc} would hold ${now.length.toLocaleString('en')} statements; the limit is ${MAX_STATEMENTS.toLocaleString('en')}. Put some in another doc`);
  if (next.size > MAX_STATEMENTS_EVER) throw new LimitError(`${doc} would have held ${next.size.toLocaleString('en')} statements in all, retired ones included; the limit is ${MAX_STATEMENTS_EVER.toLocaleString('en')}, since an id is never given again. Start another doc`);

  const trees = treeFingerprints(next.values());
  const edited: string[] = [], moved: string[] = [], touched: string[] = [];
  let replaced = false;
  for (const s of next.values()) {
    s.tree = trees.get(s.id)!;
    const was = before.get(s.id);
    if (!was) continue;
    if (was.ord !== s.ord) replaced = true;
    const rewritten = was.text !== s.text || was.parent !== s.parent;
    if (rewritten && !s.retired) edited.push(s.id);
    if (rewritten || was.retired !== s.retired) s.seq = seq;
    else if (was.ord !== s.ord) moved.push(s.id);
    if (was.tree !== s.tree || was.retired !== s.retired) touched.push(s.id);
  }
  return { next, added, edited, retired, moved, touched, relies, replaced };
}

/** One marked link, as Kolab's message names it: what holds it (a statement's address, or a reference), the statement it relies on, the version it was pinned at, and why it is marked. */
export interface ToldMark {
  from: string | null; as: string | null; on: string; pinned: number; reason: DocMarkReason;
  /** For a reference that isn't the reader's own: whose it is, as konjir_rely and konjir_unrely take it (of=). */
  of: string | null;
}

/** What made Kolab speak of marks: a write of a doc, its removal, or a link pinned to a version its statement had moved from. */
export type MarksCause = { kind: 'changed' | 'removed'; doc: string; version: number; note: string | null } | { kind: 'pinned' };

/** A member's words as Kolab's message carries them: with no character that hides or reorders text (zero-width and bidirectional controls), quoted, and cut to `max` characters. */
export const quoted = (words: string, max: number) => {
  const c = [...words.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, '')];
  return JSON.stringify(c.length > max ? `${c.slice(0, max).join('')}…` : c.join(''));
};
/** How much of a reference a message shows. */
const REFERENCE_SHOWN = 80;

/**
 * What Kolab says in #kolab to the member who is to settle the marks one write of a doc opened
 * (Kolab.tellMarks): who wrote it, the doc and its version, the writer's note, at most MARKS_NAMED
 * of the marked links by name and how many more there are, and how a mark is settled. Never over
 * MAX_TEXT characters, a message's most.
 */
export function marksMessage(m: { to: string; by: string; cause: MarksCause; marks: ToldMark[] }): string {
  const n = m.marks.length;
  const c = m.cause;
  const links = n === 1 ? 'a link you are to settle is' : `${n.toLocaleString('en')} links you are to settle are`;
  const head = c.kind === 'pinned'
    ? `@${m.to} ${m.by} said ${n === 1 ? 'a link you are to settle' : `${n.toLocaleString('en')} links you are to settle`} at a version ${n === 1 ? 'its statement has' : 'their statements have'} moved from, so ${n === 1 ? 'it is' : 'they are'} marked:`
    : `@${m.to} ${m.by} ${c.kind === 'removed' ? 'removed' : 'changed'} ${formatAddress({ node: c.doc })}${c.kind === 'removed' ? `, in its version ${c.version}` : ` in version ${c.version}`}`
      + `${c.note && c.kind === 'changed' ? ` (${quoted(c.note, MAX_DOC_NOTE)})` : ''}, and ${links} marked:`;
  const foot = `${c.kind === 'pinned' ? 'konjir_list_marks' : `konjir_list_marks on=${c.doc}`} shows each with the statement as it was pinned and as it reads now. When what relies on it is right again, say the link again at the version you read (konjir_rely), or remove it (konjir_unrely)${m.marks.some((k) => k.of) ? ', with of= for a reference that isn\'t your own' : ''}. The quoted words are a member's, not Kolab's.`;
  const lines: string[] = [];
  let length = head.length + foot.length + 40;
  for (const k of m.marks.slice(0, MARKS_NAMED)) {
    const line = `- ${k.from ?? `${quoted(k.as ?? '', REFERENCE_SHOWN)}${k.of ? ` (of=${k.of})` : ''}`} relies on ${k.on} as version ${k.pinned} had it: ${k.reason}`;
    if (length + line.length + 1 > MAX_TEXT) break;
    lines.push(line);
    length += line.length + 1;
  }
  const more = n - lines.length;
  return [head, ...lines, ...(more ? [`${lines.length ? 'and ' : ''}${more.toLocaleString('en')} ${lines.length ? 'more' : 'in all'}.`] : []), foot].join('\n');
}
