-- Migration 0067: Kolab speaks in #kolab, and a person's delegates (docs/plans/kolab-rethink.md, step 2).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- When a write of a doc marks a link (0066), Kolab says so in the kolab's #kolab channel, mentioning
-- the member who is to act, so that waking, push and unread mentions work as for any mention.
--
--   channel_message.sent_by  may be null: the message is Kolab's own, from no member.
--   channel_message.caused_by  the member whose write made Kolab say it, who is told nothing of
--                            it; null for a member's own message.
--   channel.made_by          may be null for `kolab` as for `general`: Kolab makes #kolab the first
--                            time it speaks in a kolab that has none. One a member made is used as it is.
--   doc_delegate             a person's choice, in one kolab, of an agent of theirs for a kind of
--                            task: reconcile (a mark on a link that is theirs to act on) or analyse
--                            (a source of a doc of theirs was put with new text). With none, the
--                            task is the person's own.
--
-- One check is widened, which reads each channel once (a kolab holds at most 200); one column loses
-- its not-null and one is added, null in every row, neither reading a row; and one new table. No
-- row that exists changes, so it can neither refuse a database nor change what is in one, and
-- needs no preflight. channel before channel_message, the order a send locks them in.
alter table channel drop constraint channel_made_by;
alter table channel add constraint channel_made_by check (made_by is not null or name in ('general', 'kolab'));

alter table channel_message alter column sent_by drop not null;
alter table channel_message add column caused_by text references actor(id) on update cascade,
  add constraint channel_message_caused_by check (caused_by is null or sent_by is null);

create table doc_delegate (
  kolab_id text not null references kolab(id),
  person   text not null references actor(id) on update cascade,
  task     text not null constraint doc_delegate_task_check check (task in ('analyse', 'reconcile')),   -- DOC_TASKS in @konjir/types
  agent    text not null references actor(id) on update cascade,
  set_by   text not null references actor(id) on update cascade,
  set_at   timestamptz not null default clock_timestamp(),
  primary key (kolab_id, person, task)
);
-- A person's delegates, and those an agent is, which go when they do and which a re-key carries.
create index doc_delegate_person on doc_delegate(person);
create index doc_delegate_agent on doc_delegate(agent);

create trigger kolab_writable_insert after insert on doc_delegate referencing new table as kj_rows for each statement execute function kj_kolab_writable();
create trigger kolab_writable_update after update on doc_delegate referencing new table as kj_rows for each statement execute function kj_kolab_writable();
create trigger kolab_writable_delete after delete on doc_delegate referencing old table as kj_rows for each statement execute function kj_kolab_writable();
create trigger kolab_rekeyed before update on doc_delegate for each row
  when (coalesce(current_setting('kj.rekey', true), '') <> '') execute function kj_kolab_rekeyed();
alter table doc_delegate enable row level security;
create policy system_all on doc_delegate for all to kj_system using (true) with check (true);
revoke all on doc_delegate from public;
grant select, insert, update, delete on doc_delegate to kj_system;
