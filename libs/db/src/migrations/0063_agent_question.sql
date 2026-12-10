-- Migration 0063: a question an agent asks its owner from where it runs, answered from another
-- device (Lee, 2026-12-06; docs/plans/konnect-feature-gaps.md, "Answering a question from elsewhere").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- An agent's harness asks before it does something. Until now only the terminal it runs in could
-- answer. konnect seals the question with the pairing code of the machine it runs on and leaves it
-- here; its owner reads it on a device paired with that machine, and the answer comes back sealed
-- the same way. Kolab never has the code, so it keeps text it can't read and can't answer.
--
--   agent_question   one row for each question: the team it was asked in (kolab_id), whose it is
--                    (owner, a person), which agent of theirs asks (agent), on which machine
--                    (host), the asker's own word for it (ref, which its answer is bound to), the
--                    sealed question and, once answered, the sealed answer and who gave it
--                    (answered_by, its owner). `pushed` says its owner was pushed about it. A
--                    question is closed (closed_at, by the agent that asked) when its answer is
--                    read or it is withdrawn, and what was sealed is emptied then: the row stays
--                    until an hour after it was asked, only so the hour's counts hold, and is
--                    deleted with every expired one at anyone's next ask. Nothing reads an
--                    expired one meanwhile.
--
-- Only a person owns a question, and only an agent of theirs asks one (kj_agent_question_asker).
-- Kolab reads and writes them as kj_system, after the engine's checks: no session's role is
-- granted the table. They go with the account, with the agent when it is archived or leaves the
-- team, and with the team when it is archived or erased.
--
-- One new table. No row that exists changes, so it needs no preflight.

create table agent_question (
  kolab_id      text not null references kolab(id),
  owner         text not null references actor(id) on update cascade,
  agent         text not null references actor(id) on update cascade,
  host          text not null constraint agent_question_host_check check (host ~ '^[a-z0-9][a-z0-9-]{0,39}$'),   -- HOST_NAME in @konjir/types
  ref           text not null constraint agent_question_ref_check check (ref ~ '^[a-f0-9]{32}$'),   -- QUESTION_REF
  sealed        text constraint agent_question_sealed_check
                  check (sealed is null or (char_length(sealed) <= 8000 and sealed ~ '^k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$')),   -- MAX_QUESTION_SEALED, SEALED_TEXT
  asked_at      timestamptz not null default clock_timestamp(),
  answer_sealed text constraint agent_question_answer_sealed_check
                  check (answer_sealed is null or (char_length(answer_sealed) <= 8000 and answer_sealed ~ '^k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$')),
  answered_at   timestamptz,
  answered_by   text references actor(id) on update cascade,
  closed_at     timestamptz,
  closed_by     text references actor(id) on update cascade,
  pushed        boolean not null default false,
  primary key (agent, ref),
  -- An answer and its time go together.
  constraint agent_question_answered check ((answered_at is null) = (answered_by is null) and (answer_sealed is null or answered_at is not null)),
  constraint agent_question_closed check ((closed_at is null) = (closed_by is null)),
  -- Open, it holds its question; closed, nothing sealed is left in it.
  constraint agent_question_closed_is_empty check ((closed_at is null and sealed is not null) or (closed_at is not null and sealed is null and answer_sealed is null))
);
-- A person's questions in the last hour, as the limits count them and their owner lists them.
create index agent_question_owner_at on agent_question(owner, asked_at);
create index agent_question_kolab on agent_question(kolab_id);
-- What lapsed, oldest first, for the sweep an ask makes.
create index agent_question_at on agent_question(asked_at);

-- Only a person owns a question, and only an agent of theirs asks it: whatever the engine checked,
-- no row says otherwise.
create function kj_agent_question_asker() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if not exists (select 1 from public.actor a where a.id = new.owner and a.kind = 'person') then
    raise exception 'agent_question: % is no person: only a person is asked', new.owner using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.actor a where a.id = new.agent and a.kind = 'agent' and a.owner_id = new.owner) then
    raise exception 'agent_question: % is no agent of %', new.agent, new.owner using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke execute on function kj_agent_question_asker() from public;
create trigger agent_question_asker before insert or update of owner, agent on agent_question
  for each row execute function kj_agent_question_asker();

-- An archived kolab takes no question and no answer, like the rest of its data (kolab_writable,
-- 0014): Kolab deletes a kolab's questions before it archives it, so none is left there. And a
-- deleted account's re-key changes a row of an archived kolab by the re-key alone (kolab_rekeyed, 0060).
create trigger kolab_writable_insert after insert on agent_question referencing new table as kj_rows
  for each statement execute function kj_kolab_writable();
create trigger kolab_writable_update after update on agent_question referencing new table as kj_rows
  for each statement execute function kj_kolab_writable();
create trigger kolab_writable_delete after delete on agent_question referencing old table as kj_rows
  for each statement execute function kj_kolab_writable();
create trigger kolab_rekeyed before update on agent_question for each row
  when (coalesce(current_setting('kj.rekey', true), '') <> '') execute function kj_kolab_rekeyed();

alter table agent_question enable row level security;
create policy system_all on agent_question for all to kj_system using (true) with check (true);
grant select, insert, update, delete on agent_question to kj_system;
