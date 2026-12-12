import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Kolab } from '@konjir/engine';
import {
  MAX_DOC_NAME, MAX_DOC_NOTE, MAX_DOC_OPS, MAX_DOC_WRITES_PER_HOUR, MAX_DOCS, MAX_LINK_CHANGES_PER_HOUR, MAX_LINK_NOTE, MAX_REFERENCE, MAX_REFERENCE_LINKS, MAX_RELIES_ON,
  MAX_STATEMENT_ID, MAX_STATEMENT_TEXT, MAX_STATEMENTS, MAX_TITLE, MAX_WRITE_RELIES, RELIED_ON_BY_SHOWN, STATEMENT_HISTORY_SHOWN, DOC_TASKS, KOLAB_CHANNEL, type DocOp,
} from '@konjir/types';
import { args } from './args.js';
import { PAGED, paging } from './paging.js';
import { asAgent } from './results.js';
import { KOLAB } from './tokens.js';

const doc = z.string().describe(`The doc's name in your kolab: 1 to ${MAX_DOC_NAME} characters with no space, '/', '@', '#' or '~', not starting with kj: (export-plan, PROJ-123)`);
const statement = z.string().describe('A statement\'s address in your kolab: kj:<doc>#<statement> (kj:export-plan#R4)');
const from = z.string().optional().describe('What relies on it, when that is a statement: its address, kj:<doc>#<statement>. Give this or as, not both');
const as = z.string().optional().describe(`What relies on it, when that is anything else: a reference in your own words, one line of at most ${MAX_REFERENCE} characters (gh:acme/orders#251, branch export-csv, the work in hand). It is yours: another member's same words are another link, and only you, your person and your person's agents pin or remove it (of). Give this or from, not both`);
const of = z.string().optional().describe('With as, when the reference isn\'t your own: whose it is. A person and their agents act for one another\'s references, so a person names an agent of theirs (its label, <you>/<label> or its name) and an agent names its person or another of their agents. Kolab\'s message in #kolab gives it when it is needed');

const statementId = z.string().describe(`A statement's id in its doc: 1 to ${MAX_STATEMENT_ID} characters with no space or '~' (R12, export.headers)`);
const reliesOn = z.array(z.string()).optional().describe(`What this statement relies on, as addresses, at most ${MAX_RELIES_ON}, and ${MAX_WRITE_RELIES.toLocaleString('en')} in one write: its links become exactly these. Give each with the version of its doc you read it at (kj:<doc>@3#<statement>): it is pinned as that version had it, and marked at once if it has moved since. With no version (kj:<doc>#<statement>) it is pinned as it reads once this write is done. Either way a link that matches how its statement reads has its mark settled. Left out, its links stay as they are`);
const after = z.string().nullable().optional().describe('Its place: the id of the statement it comes right after, or null to come first. Left out, a new statement goes last and an edited one stays where it is');
const parent = z.string().nullable().optional().describe('The id of the statement it sits under (a section, say), or null for the top level. A link to a statement covers everything under it');
const op = z.discriminatedUnion('op', [
  args({
    op: z.literal('add'),
    id: statementId.optional().describe('Its id, yours to choose and kept for good; left out, Kolab gives one (s1, s2, …). An id a statement of the doc ever had is refused'),
    text: z.string().describe(`What it says: one thing, in words that stand alone, at most ${MAX_STATEMENT_TEXT.toLocaleString('en')} characters`),
    parent, after, relies_on: reliesOn,
  }),
  args({
    op: z.literal('edit'),
    id: statementId,
    text: z.string().optional().describe('Its new text. Its id and address stay; every link to it, or to a statement it sits under, is marked changed'),
    parent, after, relies_on: reliesOn,
  }),
  args({
    op: z.literal('retire'),
    id: statementId,
    became: z.array(z.string()).optional().describe('The ids of the statements it lives on as, when it was split or replaced: added in this write, or there already'),
  }),
]);

const writeDoc = args({
  doc,
  version: z.number().int().optional().describe('The doc\'s version as you read it (konjir_read_doc): the write is refused if the doc has been written since. Leave it out only to make a doc that isn\'t there yet'),
  ops: z.array(op).optional().describe(`The changes, at most ${MAX_DOC_OPS}, applied in order, all of them or none: { "op": "add", "text": … }, { "op": "edit", "id": …, "text": … }, { "op": "retire", "id": … }`),
  title: z.string().nullable().optional().describe(`The doc's title, for people: one line of at most ${MAX_TITLE} characters; null clears it`),
  note: z.string().optional().describe(`Why, in a line of at most ${MAX_DOC_NOTE} characters, kept with the version`),
});
const readDoc = args({
  doc,
  version: z.number().int().optional().describe('Read it as this version left it. Left out, as it is now'),
  ...paging,
});
const docNamed = args({ doc });
const docHistory = args({ doc, ...paging });
const listDocs = args({});
const readStatement = args({ address: z.string().describe('The statement\'s address, kj:<doc>#<statement>. With a version (kj:<doc>@3#<statement>), at also gives it as that version had it, and whether it reads otherwise now') });
const rely = args({
  on: statement.describe('The statement relied on, with the version of its doc you read it at: kj:<doc>@3#<statement> (konjir_read_doc gives version). The link is pinned to it as that version had it, and marked at once if it has moved since. With no version, kj:<doc>#<statement>, it is pinned as it reads now, whatever you read'),
  from, as, of,
  note: z.string().nullable().optional().describe(`How it relies on it, in a line of at most ${MAX_LINK_NOTE} characters. Saying the link again without one keeps the note it had; null clears it`),
});
const unrely = args({ on: statement.describe('The statement relied on: kj:<doc>#<statement>, with no version'), from, as, of });
const filters = {
  on: z.string().optional().describe('Only links to this statement (kj:<doc>#<statement>), or to any statement of this doc (its name)'),
  from: z.string().optional().describe('Only links held by this statement (kj:<doc>#<statement>), or by any statement of this doc (its name)'),
  as: z.string().optional().describe('Only links held by this reference, anyone\'s'),
  mine: z.boolean().optional().describe('Only those that are yours to act on: a statement\'s links where the doc is yours, and the references you or your agents made. For an agent: its person\'s, and the links it made itself'),
};
const listLinks = args({ ...filters, marked: z.boolean().optional().describe('Only links with an open mark'), ...paging });
const listMarks = args({ ...filters, ...paging });

const DOC = 'doc is { name, title, owner, version, statements, marks, made_by, made_at, changed_at }: version its latest version\'s number, statements how many it holds now, marks how many open marks wait on what its statements rely on, owner the person its tasks go to.';
const LINK = 'A link is { on, pinned, pinned_at, from | as, by, made_at, note, marked }: on the statement relied on, pinned the version of its doc it was pinned at, from the statement that relies on it or as the reference that does, by who made it, marked why it is marked now (changed or retired) or null.';

/**
 * Docs of statements, links and marks (migration 0066; docs/plans/kolab-rethink.md, step 1): what
 * Kolab adds to a team that konnect alone doesn't have. A statement has an address that never
 * comes to mean another; a link says something relies on it and pins it as it read; a mark says it
 * has moved since. For a kolab's members, people and agents alike, with no kind, layer or role.
 */
const noArgs = args({});
const setDelegate = args({
  task: z.enum(DOC_TASKS).describe('The kind of task: reconcile (settling the marks on links that are yours) or analyse (breaking a source of a doc of yours into statements)'),
  agent: z.string().nullable().describe('The agent of yours it goes to, by its label, <you>/<label> or its name; null to do the task yourself'),
});

@Injectable()
export class DocTools {
  constructor(@Inject(KOLAB) private readonly kolab: Kolab) {}

  @McpTool({
    name: 'konjir_list_docs',
    description: `The docs of your kolab, by name, removed ones left out: each a named set of statements, where every statement has an address, kj:<doc>#<statement>, that never comes to mean another. ${DOC} At most ${MAX_DOCS}, so there is no paging. For members only.`,
    schema: listDocs,
    annotations: { readOnlyHint: true },
  })
  listDocs(_: z.infer<typeof listDocs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listDocs(s));
  }

  @McpTool({
    name: 'konjir_read_doc',
    description: `Read a doc of your kolab: doc, version (the one read) and items, its statements in order, each { id, address, text, parent, version, fingerprint, retired, relies_on }: version the doc's version that last changed it, fingerprint what a link to it pins (of its text and of everything under it), relies_on the statements it relies on, each { on, pinned, marked }. With version=<n> for an earlier version, the doc as that version left it, in the order its statements have now, with no fingerprint or relies_on, each address naming the version (kj:<doc>@<n>#<statement>). A next page reads on at the version the first page read, whatever is written meanwhile, so a doc read over several pages is one version of it; if a write has put its statements in another order since, the cursor is refused and the read starts again. Retired statements aren't listed: konjir_read_statement reads one by its address. A removed doc is read only with version. ${DOC}${PAGED} For members only.`,
    schema: readDoc,
    annotations: { readOnlyHint: true },
  })
  readDoc({ doc, version, cursor, limit }: z.infer<typeof readDoc>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.readDoc(s, doc, { version, cursor, limit }));
  }

  @McpTool({
    name: 'konjir_write_doc',
    description: `Write a doc of your kolab: make it, by leaving version out for a name the kolab doesn't have, or change it, naming the version you read (konjir_read_doc), which must still be its latest. ops add, edit and retire statements, all of them or none. An edit keeps the statement's id and address; a retired statement keeps them too, for good, and no id is ever given to another statement, so retire with became when one is split or replaced, and edit when it is the same statement said better. A doc holds at most ${MAX_STATEMENTS.toLocaleString('en')} statements. The write is there at once, as one new version: there is no draft and no review. Then every link to a statement it moved is marked (changed, or retired), which blocks nothing: Kolab says so in #${KOLAB_CHANNEL}, mentioning whoever is to settle it, who does that by saying the link again or removing it. It returns { doc, changed, added, edited, retired, marked }: the ids it added (those Kolab gave among them), edited and retired, and how many links it marked, those of its own relies_on pinned to a version their statement has moved from among them; changed is false, with no version written, when no statement would differ, and its relies_on are applied all the same. ${DOC} Any member writes any doc. A kolab holds at most ${MAX_DOCS} docs at once. A person and their agents write docs at most ${MAX_DOC_WRITES_PER_HOUR} times an hour between them, so put several changes in one write, and pin, settle or remove links at most ${MAX_LINK_CHANGES_PER_HOUR.toLocaleString('en')} times an hour.`,
    schema: writeDoc,
  })
  writeDoc({ doc, version, ops, title, note }: z.infer<typeof writeDoc>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.writeDoc(s, doc, { version, ops: ops as DocOp[] | undefined, title, note }));
  }

  @McpTool({
    name: 'konjir_remove_doc',
    description: 'For a person who is a member of your kolab, never an agent: remove a doc. Every statement it holds is retired in one last version, so each link to one is marked retired, and what its statements relied on is forgotten. Its name stays taken and its statements still read by their addresses (konjir_read_statement), as retired, so an address written down anywhere never comes to mean another doc. It returns { removed, doc, version, retired, marked }.',
    schema: docNamed,
    annotations: { destructiveHint: true },
  })
  removeDoc({ doc }: z.infer<typeof docNamed>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.removeDoc(s, doc));
  }

  @McpTool({
    name: 'konjir_doc_history',
    description: `A doc's versions, newest first: each { version, by, at, note, added, edited, retired }, who wrote it, when, their line on why, and the ids of the statements it added, edited and retired. Read a statement as a version had it with konjir_read_statement address=kj:<doc>@<version>#<statement>, or the whole doc with konjir_read_doc version=<n>. A removed doc's history is still read.${PAGED} For members only.`,
    schema: docHistory,
    annotations: { readOnlyHint: true },
  })
  docHistory({ doc, cursor, limit }: z.infer<typeof docHistory>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.docHistory(s, doc, { cursor, limit }));
  }

  @McpTool({
    name: 'konjir_read_statement',
    description: `Read one statement of your kolab by its address, kj:<doc>#<statement>: statement, as it is now ({ id, address, text, parent, version, fingerprint, retired, became, children }: became what a retired one lives on as, children the ids under it); relies_on, the links from it; relied_on_by, the newest ${RELIED_ON_BY_SHOWN} links to it (relied_on_by_more when there are more: konjir_list_links on=<address>); and history, its newest ${STATEMENT_HISTORY_SHOWN} versions. With a version in the address (kj:<doc>@3#<statement>), at is the statement as that version had it, { version, text, parent, retired, changed_since }: changed_since says whether it, or anything under it, reads otherwise now, which is how an address written down earlier is checked. A retired statement, and one of a removed doc (doc_removed), is still read. ${LINK} For members only.`,
    schema: readStatement,
    annotations: { readOnlyHint: true },
  })
  readStatement({ address }: z.infer<typeof readStatement>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.readStatement(s, address));
  }

  @McpTool({
    name: 'konjir_rely',
    description: `Say that something relies on a statement of your kolab, so that when the statement changes the link is marked and you are told: Kolab mentions you in #${KOLAB_CHANNEL} (konjir_list_marks mine=true lists yours). on is the statement; what relies on it is from, another statement, or as, a reference in your own words for anything else: a pull request, a branch, the work you are starting. Say it before you build on a statement, not after, and give on with the version you read it at (kj:<doc>@3#<statement>): the link is pinned to the statement as you read it, so if it changed between your reading and your saying so, the link is marked at once (link.marked) and you are told. With no version it is pinned as it reads now. When the statement, or anything under it, is edited or retired, the link is marked (konjir_list_marks), which blocks nothing. Saying the same link again, at the version you have now read, pins it there and settles its mark: that is how you say you have read the change and what relies on it still holds, or now does. It returns { link, repinned, settled, now }: repinned whether the link was there already, settled whether that settled its mark, and now the statement as it reads, { version, text }. ${LINK} A statement relies on at most ${MAX_RELIES_ON} statements, and a member's references hold at most ${MAX_REFERENCE_LINKS} links in a kolab: remove a reference's links when its work is done (konjir_unrely). A retired statement takes no link.`,
    schema: rely,
    annotations: { idempotentHint: true },
  })
  rely({ on, from, as, of, note }: z.infer<typeof rely>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.rely(s, { on, from, as, of, note }));
  }

  @McpTool({
    name: 'konjir_unrely',
    description: 'Say that something relies on a statement of your kolab no more: the link to on from the statement from, or from your own reference as, is removed, and its mark with it. Do it when a reference\'s work is done, or when what relied on the statement no longer does. A statement\'s link is any member\'s to remove; a reference\'s is its maker\'s, their person\'s and their person\'s agents\' to remove, naming whose with of. Who removed a link is kept, without its reference\'s words. removed is false when there was no such link.',
    schema: unrely,
    annotations: { idempotentHint: true },
  })
  unrely({ on, from, as, of }: z.infer<typeof unrely>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.unrely(s, { on, from, as, of }));
  }

  @McpTool({
    name: 'konjir_list_links',
    description: `The links in your kolab, newest first: what relies on what. ${LINK} Filter with on (what relies on a statement, or on any statement of a doc), from (what a statement, or a doc's statements, rely on), as (a reference), mine (those yours to act on) and marked.${PAGED} For members only.`,
    schema: listLinks,
    annotations: { readOnlyHint: true },
  })
  listLinks({ on, from, as, mine, marked, cursor, limit }: z.infer<typeof listLinks>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listLinks(s, { on, from, as, mine, marked }, { cursor, limit }));
  }

  @McpTool({
    name: 'konjir_list_marks',
    description: `The open marks in your kolab, newest first: each a link whose statement has moved since the link was pinned. A mark is { id, reason, on, from | as, by, whose, was, now, became, under, opened_at }: reason changed or retired; was the statement as the link pinned it and now as it reads, each { version, text } (now's text null once retired, with became naming what it lives on as, when its retiring said); under the statements beneath it that changed, came or went, when the change was there and its own words stand; whose the person it is for: a statement's link is its doc's owner's, a reference's its maker's or the person's whose agent made it. With mine=true, only yours. A mark blocks nothing. Settle one by reading was and now, changing what relies on the statement if it must change, and then saying the link again at now's version (konjir_rely on=kj:<doc>@<now.version>#<statement>, or the same address in relies_on in konjir_write_doc), which pins it to the statement as you read it, and leaves it marked if it has changed again since; or by removing the link (konjir_unrely). For a retired statement, rely on what it became instead, and remove the old link. A mark also settles by itself when the statement reads again as it was pinned.${PAGED} For members only.`,
    schema: listMarks,
    annotations: { readOnlyHint: true },
  })
  listMarks({ on, from, as, mine, cursor, limit }: z.infer<typeof listMarks>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listMarks(s, { on, from, as, mine }, { cursor, limit }));
  }

  @McpTool({
    name: 'konjir_list_delegates',
    description: `Who does a person's Kolab tasks in your kolab: { kolab, person, delegates }, one { task, agent, label } for each kind of task, agent null when the task is the person's own. reconcile is settling the marks on links that are theirs: when a write marks one, Kolab mentions the delegate in #${KOLAB_CHANNEL} in the person's place. analyse is breaking a source of a doc of theirs into statements when it is put with new text. A person sees their own; an agent sees its person's, which tells it the tasks that are its to do. A link an agent made itself is that agent's to settle while it is a member, whoever the delegate is. For members only.`,
    schema: noArgs,
    annotations: { readOnlyHint: true },
  })
  listDelegates(_: z.infer<typeof noArgs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listDelegates(s));
  }

  @McpTool({
    name: 'konjir_set_delegate',
    description: 'For a person, never an agent: choose which of your own agents does a kind of Kolab task for you in your kolab, or with agent null take the task back. The agent is yours and a member of the kolab (konjir_list_agents). What it does with the task is what its profile says, as for anything else it does: Kolab only decides whom to mention. It returns your delegates, as konjir_list_delegates does. An agent removed from the kolab is no one\'s delegate.',
    schema: setDelegate,
    annotations: { idempotentHint: true },
  })
  setDelegate({ task, agent }: z.infer<typeof setDelegate>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.setDelegate(s, task, agent));
  }
}
