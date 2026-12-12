-- Migration 0066: docs of statements, links and marks (docs/plans/kolab-rethink.md, step 1).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- A doc is a named set of statements in a kolab. A statement has an id, text and an optional parent,
-- and the address kj:<kolab>/<doc>#<statement>. A link says that something relies on a statement and
-- pins the statement's fingerprint as it was then; when the fingerprint moves, the link gets a mark.
-- No kind, layer or role is in any of it, and nothing here blocks anything.
--
--   doc                one row per doc. name is unique in its kolab and kept for good, so an address
--                      is never another doc's. seq is its latest version's number, 0 before the first;
--                      placed_seq the latest that put a statement it already held in another place.
--                      owner is the person it belongs to (their agent's maker counts as them), who
--                      decides nothing but where its tasks go. A removed doc keeps its row and name.
--   doc_version        one row per change to a doc: who, when, and a line on why.
--   doc_statement      one row per statement ever in a doc, never deleted, so an id is never given
--                      to another statement. It repeats the statement as it is now: its text, parent,
--                      whether it is retired and what it became, the version that last changed it,
--                      its fingerprint (of its own text) and tree_fingerprint (of its text and
--                      everything under it, which is what a link pins). ord is its place among the
--                      doc's statements, which is the doc's now and isn't kept by version.
--   doc_statement_rev  one row per statement per version that changed it: the statement as that
--                      version left it. A doc at version n is each statement's newest row up to n.
--   doc_link           something relies on a statement (target_doc, target_statement), pinned to its
--                      tree fingerprint at pinned_seq, by pinned_by. Its holder is a statement (holder_doc,
--                      holder_statement) or a reference: any words, with the member who made it
--                      (ref, made_by), such as a pull request or a branch. Kolab never reads a ref.
--   doc_mark           a link whose target moved since it was pinned (changed) or was retired. At most
--                      one is open for a link. It is settled when the link is pinned again, or when
--                      the target reads again as it was pinned (restored); a link removed takes its
--                      marks with it.
--
--   doc_link_removal   one row per link a member removed (konjir_unrely), under the link's id: the
--                      statement it relied on, the statement that held it if one did, who removed
--                      it and when. Never a reference's words, which go with the link.
--
-- Kolab reads and writes all seven as kj_system, after the engine's checks, as it does messages and
-- leases: no session's role is granted any of them. An archived kolab's docs change no more
-- (kolab_writable, 0014), but by the re-key of a deleted account (kolab_rekeyed, 0060).
--
-- Seven new tables. No row that exists changes, so it can neither refuse a database nor change what is
-- in one, and needs no preflight.

create table doc (
  id         text primary key,
  kolab_id   text not null references kolab(id),
  name       text not null constraint doc_name_check check (name ~ '^[^/@#~[:space:][:cntrl:]]{1,100}$' and name !~ '^kj:'),   -- NODE_NAME in @konjir/address, at most MAX_DOC_NAME, and never read as an address
  title      text constraint doc_title_check check (title is null or length(title) between 1 and 200),   -- MAX_TITLE
  owner      text not null references actor(id) on update cascade,
  seq        integer not null default 0 constraint doc_seq_check check (seq >= 0),
  placed_seq integer not null default 0,
  made_by    text not null references actor(id) on update cascade,
  made_at    timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  removed_by text references actor(id) on update cascade,
  constraint doc_kolab_name_key unique (kolab_id, name),
  constraint doc_removed check ((removed_at is null) = (removed_by is null))
);

create table doc_version (
  doc_id   text not null references doc(id),
  seq      integer not null constraint doc_version_seq_check check (seq >= 1),
  kolab_id text not null references kolab(id),
  by       text not null references actor(id) on update cascade,
  at       timestamptz not null default clock_timestamp(),
  note     text constraint doc_version_note_check check (note is null or length(note) between 1 and 500),   -- MAX_DOC_NOTE
  primary key (doc_id, seq)
);
-- A person's and their agents' writes in the last hour, which MAX_DOC_WRITES_PER_HOUR counts.
create index doc_version_by on doc_version(by, at);

create table doc_statement (
  doc_id           text not null references doc(id),
  id               text not null constraint doc_statement_id_check check (id ~ '^[^~[:space:][:cntrl:]]{1,100}$'),   -- isElementId in @konjir/address, at most MAX_STATEMENT_ID
  kolab_id         text not null references kolab(id),
  seq              integer not null,
  ord              double precision not null,
  text             text not null constraint doc_statement_text_check check (length(text) between 1 and 8000),   -- MAX_STATEMENT_TEXT
  parent_id        text,
  retired          boolean not null default false,
  became           text[],
  fingerprint      text not null,
  tree_fingerprint text not null,
  primary key (doc_id, id),
  foreign key (doc_id, seq) references doc_version(doc_id, seq),
  foreign key (doc_id, parent_id) references doc_statement(doc_id, id),
  constraint doc_statement_not_own_parent check (parent_id is null or parent_id <> id),
  constraint doc_statement_became check (became is null or retired)
);
-- A doc's statements in order, as it is read a page at a time.
create index doc_statement_ord on doc_statement(doc_id, ord, id);
-- What sits under a statement.
create index doc_statement_parent on doc_statement(doc_id, parent_id) where parent_id is not null;

create table doc_statement_rev (
  doc_id       text not null,
  statement_id text not null,
  seq          integer not null,
  kolab_id     text not null references kolab(id),
  text         text not null,
  parent_id    text,
  retired      boolean not null default false,
  became       text[],
  fingerprint  text not null,
  primary key (doc_id, statement_id, seq),
  foreign key (doc_id, statement_id) references doc_statement(doc_id, id),
  foreign key (doc_id, seq) references doc_version(doc_id, seq)
);
-- What one version changed, as a doc's history lists it.
create index doc_statement_rev_version on doc_statement_rev(doc_id, seq);

create table doc_link (
  id                 text primary key,
  kolab_id           text not null references kolab(id),
  target_doc         text not null,
  target_statement   text not null,
  pinned_fingerprint text not null,
  pinned_seq         integer not null,
  pinned_at          timestamptz not null default clock_timestamp(),
  pinned_by          text not null references actor(id) on update cascade,
  holder_doc         text,
  holder_statement   text,
  ref                text constraint doc_link_ref_check check (ref is null or length(ref) between 1 and 300),   -- MAX_REFERENCE
  made_by            text not null references actor(id) on update cascade,
  made_at            timestamptz not null default clock_timestamp(),
  note               text constraint doc_link_note_check check (note is null or length(note) between 1 and 200),   -- MAX_LINK_NOTE
  foreign key (target_doc, target_statement) references doc_statement(doc_id, id),
  foreign key (holder_doc, holder_statement) references doc_statement(doc_id, id),
  constraint doc_link_holder check ((holder_doc is null) = (holder_statement is null) and (holder_doc is null) <> (ref is null)),
  constraint doc_link_not_itself check (holder_doc is null or holder_doc <> target_doc or holder_statement <> target_statement)
);
-- One link from a statement to a statement, and one from a member's reference to a statement.
create unique index doc_link_statement on doc_link(holder_doc, holder_statement, target_doc, target_statement) where holder_doc is not null;
create unique index doc_link_ref on doc_link(kolab_id, made_by, ref, target_doc, target_statement) where ref is not null;
-- What relies on a statement, which a change to it marks.
create index doc_link_target on doc_link(target_doc, target_statement);
-- A member's references in a kolab, which MAX_REFERENCE_LINKS counts, and those that go when they do.
create index doc_link_made_by on doc_link(kolab_id, made_by) where ref is not null;
-- Every link a member made, which a re-key of their id carries.
create index doc_link_maker on doc_link(made_by);
-- A kolab's links, newest first, as they are listed.
create index doc_link_kolab on doc_link(kolab_id, id);
-- A person's and their agents' pins in the last hour, which MAX_LINK_CHANGES_PER_HOUR counts.
create index doc_link_pinned_by on doc_link(pinned_by, pinned_at);

create table doc_mark (
  id          text primary key,
  kolab_id    text not null references kolab(id),
  link_id     text not null references doc_link(id) on delete cascade,
  reason      text not null constraint doc_mark_reason_check check (reason in ('changed', 'retired')),   -- DOC_MARK_REASONS in @konjir/types
  seq         integer not null,
  opened_at   timestamptz not null default clock_timestamp(),
  settled_at  timestamptz,
  settled_by  text references actor(id) on update cascade,
  settled_how text constraint doc_mark_settled_how_check check (settled_how is null or settled_how in ('repinned', 'restored')),   -- DOC_MARK_SETTLED in @konjir/types
  constraint doc_mark_settled check ((settled_at is null) = (settled_how is null) and (settled_by is null or settled_at is not null))
);
-- At most one open mark for a link.
create unique index doc_mark_open on doc_mark(link_id) where settled_at is null;
-- A kolab's open marks, newest first, as they are listed.
create index doc_mark_kolab_open on doc_mark(kolab_id, id) where settled_at is null;
-- A link's marks, settled ones too, which go when it does.
create index doc_mark_link on doc_mark(link_id);
-- A person's and their agents' settled marks in the last hour, counted with their pins.
create index doc_mark_settled_by on doc_mark(settled_by, settled_at) where settled_by is not null;

create table doc_link_removal (
  id               text primary key,                           -- the id the link had
  kolab_id         text not null references kolab(id),
  target_doc       text not null,
  target_statement text not null,
  holder_doc       text,
  holder_statement text,
  removed_by       text not null references actor(id) on update cascade,
  removed_at       timestamptz not null default clock_timestamp(),
  foreign key (target_doc, target_statement) references doc_statement(doc_id, id),
  foreign key (holder_doc, holder_statement) references doc_statement(doc_id, id),
  constraint doc_link_removal_holder check ((holder_doc is null) = (holder_statement is null))
);
create index doc_link_removal_target on doc_link_removal(target_doc, target_statement);
-- A person's and their agents' removals in the last hour, counted with their pins.
create index doc_link_removal_by on doc_link_removal(removed_by, removed_at);
create index doc_link_removal_holder on doc_link_removal(holder_doc, holder_statement) where holder_doc is not null;

do $$
declare t text;
begin
  foreach t in array array['doc', 'doc_version', 'doc_statement', 'doc_statement_rev', 'doc_link', 'doc_mark', 'doc_link_removal'] loop
    execute format('create trigger kolab_writable_insert after insert on %I referencing new table as kj_rows for each statement execute function kj_kolab_writable()', t);
    execute format('create trigger kolab_writable_update after update on %I referencing new table as kj_rows for each statement execute function kj_kolab_writable()', t);
    execute format('create trigger kolab_writable_delete after delete on %I referencing old table as kj_rows for each statement execute function kj_kolab_writable()', t);
    execute format('create trigger kolab_rekeyed before update on %I for each row
                      when (coalesce(current_setting(''kj.rekey'', true), '''') <> '''') execute function kj_kolab_rekeyed()', t);
    execute format('alter table %I enable row level security', t);
    execute format('create policy system_all on %I for all to kj_system using (true) with check (true)', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to kj_system', t);
  end loop;
end $$;
