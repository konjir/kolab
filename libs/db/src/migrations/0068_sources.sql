-- Migration 0068: a doc's sources, statements' evidence, and suspects (docs/plans/kolab-rethink.md, step 3).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- A doc takes text from anywhere (konjir_put_source): a ticket, a file, a page. Kolab keeps the
-- text and nothing else about where it came from, and an analysis turns it into statements, each
-- with the words of the source it restates. When the source is put again with other text, the
-- statements whose words are no longer there are suspect until an analysis says what became of them.
--
--   doc_source    a doc's source by name: its latest text (a snapshot, numbered by seq), a hash of
--                 it with whitespace aside, an opaque locator, and whether it is gone; and the
--                 snapshot last analysed through, with its text, so that text passed over before
--                 and unchanged is not shown again.
--   doc_source_put  each put that changed a source: who, when, and the hash it left, never the
--                 text, which only the latest snapshot and the last analysed keep. What a person
--                 and their agents put in an hour is counted from it.
--   doc_evidence  a quote of a source that a statement restates (W3C TextQuoteSelector: exact,
--                 prefix, suffix), from the doc's version that gave it (from_seq) until the one
--                 that took it away (to_seq, null while it holds). A statement with evidence that
--                 holds is derived: its source changes it, through an analysis, and nothing else
--                 does until it is adopted, which takes its evidence away.
--   doc_suspect   a statement whose evidence in a source no longer reads there exactly, since
--                 the snapshot named: it still reads as it did, and its links are marked only by
--                 the verdict an analysis gives it.
--
-- Four new tables. Nothing that exists changes, so it can neither refuse a database nor change
-- what is in one, and needs no preflight.
create table doc_source (
  doc_id        text not null references doc(id),
  name          text not null constraint doc_source_name_check check (name ~ '^[^/@#~[:space:][:cntrl:]]{1,100}$'),   -- NODE_NAME in @konjir/address, at most MAX_SOURCE_NAME
  kolab_id      text not null references kolab(id),
  locator       text constraint doc_source_locator_check check (locator is null or (length(locator) between 1 and 500 and locator !~ '[[:cntrl:]]')),
  seq           integer not null constraint doc_source_seq_check check (seq >= 1),
  text          text not null,
  hash          text not null,
  gone          boolean not null default false,
  put_by        text not null references actor(id) on update cascade,
  put_at        timestamptz not null default clock_timestamp(),
  analysed_seq  integer not null default 0 constraint doc_source_analysed_check check (analysed_seq between 0 and seq),
  analysed_text text not null default '',
  analysed_by   text references actor(id) on update cascade,
  analysed_at   timestamptz,
  primary key (doc_id, name),
  constraint doc_source_gone_empty check (not gone or text = '')
);
create index doc_source_kolab on doc_source(kolab_id);
create index doc_source_by on doc_source(put_by);
create index doc_source_analysed_by on doc_source(analysed_by) where analysed_by is not null;

create table doc_source_put (
  doc_id   text not null,
  source   text not null,
  seq      integer not null,
  kolab_id text not null references kolab(id),
  hash     text not null,
  gone     boolean not null default false,
  put_by   text not null references actor(id) on update cascade,
  put_at   timestamptz not null default clock_timestamp(),
  primary key (doc_id, source, seq),
  foreign key (doc_id, source) references doc_source(doc_id, name)
);
create index doc_source_put_by on doc_source_put(put_by, put_at);
create index doc_source_put_kolab on doc_source_put(kolab_id);

create table doc_evidence (
  doc_id       text not null,
  statement_id text not null,
  from_seq     integer not null,
  n            smallint not null constraint doc_evidence_n_check check (n >= 0),
  to_seq       integer constraint doc_evidence_span_check check (to_seq is null or to_seq > from_seq),
  kolab_id     text not null references kolab(id),
  source       text not null,
  exact        text not null constraint doc_evidence_exact_check check (btrim(exact) <> ''),
  prefix       text not null default '',
  suffix       text not null default '',
  primary key (doc_id, statement_id, from_seq, n),
  foreign key (doc_id, statement_id) references doc_statement(doc_id, id),
  foreign key (doc_id, from_seq) references doc_version(doc_id, seq),
  foreign key (doc_id, to_seq) references doc_version(doc_id, seq),
  foreign key (doc_id, source) references doc_source(doc_id, name)
);
-- A source's evidence that holds, which a put reads against its new text; and a kolab's, erased with it.
create index doc_evidence_source on doc_evidence(doc_id, source) where to_seq is null;
create index doc_evidence_kolab on doc_evidence(kolab_id);
create index doc_evidence_to on doc_evidence(doc_id, to_seq) where to_seq is not null;
create index doc_evidence_from on doc_evidence(doc_id, from_seq);

create table doc_suspect (
  doc_id       text not null,
  statement_id text not null,
  source       text not null,
  kolab_id     text not null references kolab(id),
  since        integer not null,
  primary key (doc_id, source, statement_id),
  foreign key (doc_id, statement_id) references doc_statement(doc_id, id),
  foreign key (doc_id, source) references doc_source(doc_id, name)
);
create index doc_suspect_statement on doc_suspect(doc_id, statement_id);
create index doc_suspect_kolab on doc_suspect(kolab_id);

-- Kolab's own, as docs are (0066): written by Kolab alone, as kj_system, after its own checks; not
-- in an archived kolab; and carried by a re-key of a deleted account's ids.
do $$
declare t text;
begin
  foreach t in array array['doc_source', 'doc_source_put', 'doc_evidence', 'doc_suspect'] loop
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
