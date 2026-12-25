/**
 * konnect's team items (docs/plans/konnect-references.md): the things a message can point at, a
 * channel, an artifact, an upload, or a kind a fork adds, as one contract. Each kind is its
 * module's: the module registers it (ItemKind for what reads links, ItemProvider for the server's
 * searches and reads), and nothing here knows any of them. Pure: konnect's app imports it as it is.
 *
 * A reference is the item's app link in a message's text, `<origin>/<team>/<…>`, usually as a
 * markdown link whose label is the item's title when it was written: `[Deploy runbook](https://
 * konnect.example.com/hub/artifacts/01J…)`. A channel's is also its name, `#deploy`.
 */

/**
 * One item, as a session sees it: what a picker lists and a chip draws. Everything in it is for a
 * reader who may open it; one who may not is told `forbidden`, and nothing else.
 */
export interface Item {
  /** Its kind: `channel`, `artifact`, `upload`, or a fork's own. */
  kind: string;
  /** Its id in its kind: a channel's name, an artifact's or an upload's ULID. */
  id: string;
  /** What it is called now: a channel's name (without `#`), an artifact's title, an upload's file name. */
  title: string;
  /** Its app link, with the installation's origin: where it opens. */
  href: string;
  /** What goes into a message to point at it: `#deploy` for a channel, `[title](href)` for anything else. */
  ref: string;
  /** The conversation it lives in, as the reader names it (`#general`, `@bo`, `@ann and @bo`), and where they'd send to it (null where they can't); null for a channel, which is its own. */
  where: { label: string; to: string | null } | null;
  /** Who made it (an upload: who sent it); null for a channel the team was made with. */
  by: string | null;
  /** When it was made (an upload: when it was sent), as an ISO time. */
  at: string;
  /** What draws it: `channel`; an artifact's kind (`markdown`, `code`, `html`, `svg`, `mermaid`, `image`, `pdf`, `file`); an upload's shape (`image`, `video`, `audio`, `file`). */
  glyph: string;
  /** For an image: where a small preview loads from, a path on the installation's origin that the reader's session opens. */
  thumb?: string;
  /** A few words more: `Document · v3`, `1.2 MB`. */
  detail?: string;
  /** An upload not yet sent: only its sender sees it. */
  pending?: true;
}

/** What a reference is, for the session reading it. */
export type ItemState = 'ok' | 'forbidden' | 'gone' | 'unknown';

/**
 * One reference read (konjir_read_items): the item, or why there is none. `forbidden`: it is
 * there, in a conversation the reader can't read, and nothing more is said of it; `gone`: it was
 * deleted; `unknown`: not a link to anything of this team on this installation (malformed, another
 * team's, another host's, or never there).
 */
export type ItemRead = { link: string; state: 'ok'; item: Item } | { link: string; state: 'forbidden' | 'gone' | 'unknown' };

/**
 * A kind of item as links name it, which the server and the app both read. `link` matches one of
 * its app links: group 1 its team, group 2 its id, and an optional group 3 a version (an
 * artifact's `?v=n`). `tag`, when the kind has one, matches a whole bare name that stands for one
 * (a channel's `#deploy`): group 1 its id.
 */
export interface ItemKind {
  kind: string;
  link: RegExp;
  tag?: RegExp;
}

/** What a session's search asks of a kind: words its items' titles have (none: the newest), the conversation whose come first, and how many. */
export interface ItemQuery {
  query: string;
  /** A conversation, as sending names it: `#channel`, or a member for the session's DM with them. */
  in?: string;
  limit: number;
}

/** A kind the server serves: its links, and how it searches and reads its items for a session. */
export interface ItemProvider extends ItemKind {
  /** Up to `q.limit` items the session can open whose titles have `q.query`: those in `q.in` first, then the newest. */
  search(token: string, q: ItemQuery): Promise<Item[]>;
  /** What each id is for the session: an item, or `forbidden` or `gone`; an id it has no item for is left out (unknown). */
  resolve(token: string, ids: string[]): Promise<Map<string, Item | 'forbidden' | 'gone'>>;
}

/** A link a message carries to an item of a registered kind: its kind, team and id, the link as written, and where it starts in the text. */
export interface ItemRef {
  kind: string; team: string; id: string;
  /** An artifact's `?v=n`, when the link names a version. */
  version: number | null;
  link: string;
  index: number;
}

/** Where links are read: the installation's origin (`https://konnect.example.com`) and the reader's team. Only links to that origin, in that team, count. */
export interface LinkScope { origin: string; team: string }

/**
 * A channel's app link: `/<team>/c/channel/<name>`, with its origin before it in a message. The
 * channel's address with a query after it (`?message=<id>`, a message's own link) is an address of
 * something in the channel, not the channel: it isn't one, and stays the whole link it was written as.
 */
export const CHANNEL_LINK = /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/c\/channel\/([a-z0-9][a-z0-9-]{0,39})(?![\w-]|\?[\w%])/;
/** A channel by its name alone, as a message says it: `#deploy`. */
export const CHANNEL_TAG = /^#([a-z0-9][a-z0-9-]{0,39})$/;
/** Channels as konnect's core has them: by link, or by name. */
export const CHANNEL_KIND: ItemKind = { kind: 'channel', link: CHANNEL_LINK, tag: CHANNEL_TAG };

/** A channel's app path. */
export const channelPath = (team: string, name: string) => `/${encodeURIComponent(team)}/c/channel/${encodeURIComponent(name)}`;

/**
 * Every `#name` a text says, in order, each once: a channel's name, when the team has one so
 * called. One inside a word or a link (`a#b`, `/x#y`, `&#35;`) isn't.
 */
export function channelTagsIn(text: string): { name: string; index: number }[] {
  const out: { name: string; index: number }[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/(^|[^\w&/#])#([a-z0-9][a-z0-9-]{0,39})(?![\w-])/g)) {
    if (seen.has(m[2]!)) continue;
    seen.add(m[2]!);
    out.push({ name: m[2]!, index: m.index! + m[1]!.length });
  }
  return out;
}

/** A title as a markdown link's label: one line, its brackets and backslashes escaped. */
export const labelOf = (title: string) => title.replace(/[\r\n]+/g, ' ').replace(/[\\[\]]/g, (c) => `\\${c}`);

/** What a message carries to point at an item: `[title](href)`. */
export const markdownRef = (title: string, href: string) => `[${labelOf(title)}](${href})`;

/**
 * The longest link that is a reference: longer, it is words (scan) and unknown (parse, and so a
 * read). No link konnect writes comes near it.
 */
export const LINK_MAX = 2048;

/** What may stand just before a link in a text: nothing, a space, or the punctuation a link is put in. */
const BEFORE = /[\s(<[\]"'*_`>]/;
/** What a link in a text doesn't end with: the punctuation after it, and a markdown link's `)`. */
const TRAILING = /[)\]>.,;:!?'"*_`]+$/;

/**
 * The kinds a server or an app knows, in the order they were added: the order a picker's headings
 * and a search's results take.
 */
export class ItemKinds<K extends ItemKind = ItemKind> {
  private readonly byKind = new Map<string, K>();

  constructor(kinds: K[] = []) { for (const k of kinds) this.add(k); }

  /** Adds a kind; one of the same name is refused. */
  add(k: K): this {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(k.kind)) throw new Error(`an item's kind is lowercase letters, digits and dashes, not ${JSON.stringify(k.kind)}`);
    if (this.byKind.has(k.kind)) throw new Error(`items of kind ${k.kind} are registered already`);
    this.byKind.set(k.kind, k);
    return this;
  }

  get(kind: string): K | undefined { return this.byKind.get(kind); }
  get list(): K[] { return [...this.byKind.values()]; }
  get names(): string[] { return [...this.byKind.keys()]; }

  /**
   * What `ref` names, when it is wholly a link to one of these kinds' items in `at.team` on
   * `at.origin` (or a kind's bare tag, `#deploy`); else undefined.
   */
  parse(ref: string, at: LinkScope): ItemRef | undefined {
    if (typeof ref !== 'string' || ref.length > LINK_MAX * 2) return undefined;
    const given = ref.trim();
    if (given.length > LINK_MAX) return undefined;
    for (const k of this.byKind.values()) {
      const t = k.tag ? new RegExp(`^(?:${k.tag.source.replace(/^\^/, '').replace(/\$$/, '')})$`, k.tag.flags.replace('g', '')).exec(given) : null;
      if (t) return { kind: k.kind, team: at.team, id: t[1]!, version: null, link: given, index: 0 };
      const m = new RegExp(`^${k.link.source}$`, k.link.flags.replace('g', '')).exec(given);
      if (m) return this.held(k, m, given, 0, at);
    }
    return undefined;
  }

  /**
   * Every link in `text` to an item of these kinds in `at.team` on `at.origin`, in order: inside
   * a sentence, on a line of its own, or as a markdown link's address. A relative link, another
   * host's or another team's, one inside another address, or one longer than LINK_MAX, isn't one.
   */
  scan(text: string, at: LinkScope): ItemRef[] {
    const found: ItemRef[] = [];
    if (typeof text !== 'string' || !text) return found;
    for (const k of this.byKind.values()) {
      const re = new RegExp(k.link.source, `${k.link.flags.replace('g', '')}g`);
      for (const m of text.matchAll(re)) {
        const index = m.index!;
        if (index > 0 && !BEFORE.test(text[index - 1]!)) continue;
        const link = m[0].replace(TRAILING, '');
        if (link.length > LINK_MAX) continue;
        const again = new RegExp(`^${k.link.source}`, k.link.flags.replace('g', '')).exec(link);
        if (!again) continue;
        const ref = this.held(k, again, link, index, at);
        if (ref) found.push(ref);
      }
    }
    return found.sort((a, b) => a.index - b.index);
  }

  /** A match, when it is to `at.origin` and `at.team`. */
  private held(k: K, m: RegExpExecArray, link: string, index: number, at: LinkScope): ItemRef | undefined {
    if (!at.origin || !link.startsWith(`${at.origin}/`)) return undefined;
    if (m[1] !== at.team) return undefined;
    const v = m[3] !== undefined && /^\d{1,6}$/.test(m[3]) ? Number(m[3]) : null;
    return { kind: k.kind, team: m[1]!, id: m[2]!, version: v, link, index };
  }
}

/** The most links one read takes (konjir_read_items): a page of messages' worth. */
export const READ_MAX = 200;
/** The most items of each kind one search gives. */
export const FIND_MAX = 50;

/**
 * The server's side: searches and reads dispatched to each kind's provider. `scope` says, for a
 * session, which origin and team its links are read against.
 */
export class Items {
  /**
   * `has`, when given, says whether `in` names a conversation the session has (a channel of its
   * team, or a member to talk with): a search `in` one it hasn't puts nothing first, as if no `in`
   * were given, rather than failing (a DM's other member may have left the team).
   */
  constructor(readonly kinds: ItemKinds<ItemProvider>, private readonly scope: (token: string) => Promise<LinkScope>, private readonly has?: (token: string, where: string) => Promise<boolean>) {}

  /**
   * Up to `limit` (5) items of each kind asked for (every kind, by default) whose titles have
   * `query`, kind after kind in the order they were registered. A kind this installation hasn't
   * (a fork's without it) gives none. An `in` the session hasn't (see `has`) is let go.
   */
  async find(token: string, q: { query?: string | null; in?: string | null; kinds?: string[] | null; limit?: number | null }): Promise<{ items: Item[]; kinds: string[] }> {
    const limit = Math.min(Math.max(Math.trunc(Number(q.limit ?? 5)) || 5, 1), FIND_MAX);
    const query = typeof q.query === 'string' ? q.query.trim().replace(/^#/, '').slice(0, 200) : '';
    const wanted = Array.isArray(q.kinds) && q.kinds.length ? new Set(q.kinds) : undefined;
    const where = typeof q.in === 'string' && q.in.trim() && (!this.has || await this.has(token, q.in)) ? q.in : undefined;
    const items: Item[] = [];
    for (const k of this.kinds.list) {
      if (wanted && !wanted.has(k.kind)) continue;
      const got = await k.search(token, { query, ...(where ? { in: where } : {}), limit });
      items.push(...got.slice(0, limit));
    }
    return { items, kinds: this.kinds.names };
  }

  /**
   * What each link is for the session, in the order given: one read of each kind for all of its
   * links. One that isn't a reference (too long, malformed, another team's) is unknown: it never
   * fails the others.
   */
  async read(token: string, links: string[]): Promise<{ results: ItemRead[] }> {
    if (!Array.isArray(links)) return { results: [] };
    const at = await this.scope(token);
    const refs = links.slice(0, READ_MAX).map((l) => ({ link: String(l), ref: this.kinds.parse(String(l), at) }));
    const byKind = new Map<string, Set<string>>();
    for (const { ref } of refs) if (ref) (byKind.get(ref.kind) ?? byKind.set(ref.kind, new Set()).get(ref.kind)!).add(ref.id);
    const answers = new Map<string, Map<string, Item | 'forbidden' | 'gone'>>();
    for (const [kind, ids] of byKind) answers.set(kind, await this.kinds.get(kind)!.resolve(token, [...ids]));
    return {
      results: refs.map(({ link, ref }): ItemRead => {
        const got = ref ? answers.get(ref.kind)?.get(ref.id) : undefined;
        if (got === undefined) return { link, state: 'unknown' };
        if (got === 'forbidden' || got === 'gone') return { link, state: got };
        return { link, state: 'ok', item: got };
      }),
    };
  }
}
