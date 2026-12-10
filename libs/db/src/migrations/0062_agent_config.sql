-- Migration 0062: a person's instructions, agent profiles and memory, kept for konnect (Lee, 2026-12-06;
-- docs/plans/konnect-feature-gaps.md, "Instructions, profiles and memory").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- What an agent konnect starts is told was words on a command line. It becomes the person's own,
-- kept here, read by the person and their agents wherever they run, and by nobody else: not a
-- team's other members, not its Admins. It is the person's, not a team's (it names no kolab), as
-- push_device is, so archiving or erasing a kolab doesn't touch it. Deleting an account removes it.
--
--   agent_profile          one row for each profile of a person's, by name, and one with the empty
--                          name for their own instructions, which every agent of theirs reads. A
--                          profile says what it is for (purpose), its instructions, whom an agent
--                          running with it carries out messages from (act_for), which of the
--                          person's other agents direct it (directed_by), the channels that wake
--                          it (wake_on), how far it goes unasked (permissions: { level } and, for
--                          the level `tools`, the harness's own allow rules), and its schedules.
--                          The empty-named row holds instructions alone. `version` counts its
--                          writes, from 1; `removed` marks a profile its person removed, which
--                          stays until Kolab clears it away, so the removal can be put back.
--   agent_profile_version  every state a profile has had: the whole of it as JSON (`content`),
--                          who wrote it and when, and, for a revert, the version put back.
--   agent_note             memory: a named note, markdown, at a scope: the person's (the empty
--                          profile name) or one profile's. `summary` is its one line in the index
--                          an agent is shown. Versioned and removed as a profile is.
--   agent_note_version     every text a note has had.
--
-- A write names the version it read, and a stale one is refused (in the engine), so two agents of
-- one profile don't write over each other. Only a person owns any of it, and only that person or
-- an agent of theirs writes it (kj_agent_config_writer): an agent is always its owner's.
--
-- Kolab reads and writes them as kj_system, after the engine's checks, as it does messages and
-- devices: no session's role is granted any of them.
--
-- Four new tables. No row that exists changes, so it needs no preflight.

create table agent_profile (
  owner        text not null references actor(id) on update cascade,
  name         text not null constraint agent_profile_name_check check (name ~ '^([a-z0-9][a-z0-9-]{0,23})?$'),   -- PROFILE_NAME in @konjir/types; '' is the person's own instructions
  purpose      text not null default ''
                 constraint agent_profile_purpose_check check (char_length(purpose) <= 200 and purpose !~ '[\n\r]'),   -- MAX_PROFILE_PURPOSE
  instructions text not null default ''
                 constraint agent_profile_instructions_check check (char_length(instructions) <= 16000),   -- MAX_PROFILE_INSTRUCTIONS
  act_for      text constraint agent_profile_act_for_check check (act_for in ('nobody', 'me', 'team')),   -- ACT_FOR in @konjir/types
  directed_by  text[] not null default '{}' constraint agent_profile_directed_by_check check (cardinality(directed_by) <= 20),   -- MAX_PROFILE_LIST
  wake_on      text[] not null default '{}' constraint agent_profile_wake_on_check check (cardinality(wake_on) <= 20),
  permissions  jsonb constraint agent_profile_permissions_check check (permissions is null or jsonb_typeof(permissions) = 'object'),
  schedules    jsonb not null default '[]' constraint agent_profile_schedules_check check (jsonb_typeof(schedules) = 'array'),
  removed      boolean not null default false,
  version      integer not null constraint agent_profile_version_check check (version >= 1),
  updated_by   text not null references actor(id) on update cascade,
  updated_at   timestamptz not null default clock_timestamp(),
  primary key (owner, name),
  -- The person's own instructions are words alone: nothing there says whom to obey or what to do unasked.
  constraint agent_profile_own_is_words check (name <> '' or (purpose = '' and act_for is null and directed_by = '{}' and wake_on = '{}'
    and permissions is null and schedules = '[]'::jsonb))
);

create table agent_profile_version (
  owner         text not null,
  name          text not null,
  version       integer not null,
  content       jsonb not null constraint agent_profile_version_content_check check (jsonb_typeof(content) = 'object'),
  written_by    text not null references actor(id) on update cascade,
  written_at    timestamptz not null default clock_timestamp(),
  reverted_from integer,
  primary key (owner, name, version),
  foreign key (owner, name) references agent_profile(owner, name) on update cascade on delete cascade
);
-- A person's writes in the last hour, as the budget counts them, and their latest, as the app lists them.
create index agent_profile_version_owner_at on agent_profile_version(owner, written_at);

create table agent_note (
  owner      text not null references actor(id) on update cascade,
  profile    text not null constraint agent_note_profile_check check (profile ~ '^([a-z0-9][a-z0-9-]{0,23})?$'),   -- '' is the person's scope
  name       text not null constraint agent_note_name_check check (name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),   -- NOTE_NAME in @konjir/types
  summary    text not null constraint agent_note_summary_check check (char_length(summary) between 1 and 200 and summary !~ '[\n\r]'),   -- MAX_NOTE_SUMMARY
  body       text not null constraint agent_note_body_check check (char_length(body) <= 8000),   -- MAX_NOTE_TEXT
  removed    boolean not null default false,
  version    integer not null constraint agent_note_version_check check (version >= 1),
  updated_by text not null references actor(id) on update cascade,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner, profile, name)
);

create table agent_note_version (
  owner         text not null,
  profile       text not null,
  name          text not null,
  version       integer not null,
  summary       text not null,
  body          text not null,
  removed       boolean not null default false,
  written_by    text not null references actor(id) on update cascade,
  written_at    timestamptz not null default clock_timestamp(),
  reverted_from integer,
  primary key (owner, profile, name, version),
  foreign key (owner, profile, name) references agent_note(owner, profile, name) on update cascade on delete cascade
);
create index agent_note_version_owner_at on agent_note_version(owner, written_at);

-- Only a person owns instructions, profiles and memory, and only they or an agent of theirs writes
-- them: whatever the engine checked, no row says otherwise.
create function kj_agent_config_writer() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  writer text := to_jsonb(new) ->> tg_argv[0];
begin
  if not exists (select 1 from public.actor a where a.id = new.owner and a.kind = 'person') then
    raise exception '%: % is no person: only a person has instructions, profiles and memory', tg_table_name, new.owner using errcode = 'check_violation';
  end if;
  if writer <> new.owner and not exists (select 1 from public.actor a where a.id = writer and a.kind = 'agent' and a.owner_id = new.owner) then
    raise exception '%: % is neither % nor an agent of theirs', tg_table_name, writer, new.owner using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke execute on function kj_agent_config_writer() from public;
create trigger agent_config_writer before insert or update of owner, updated_by on agent_profile
  for each row execute function kj_agent_config_writer('updated_by');
create trigger agent_config_writer before insert or update of owner, written_by on agent_profile_version
  for each row execute function kj_agent_config_writer('written_by');
create trigger agent_config_writer before insert or update of owner, updated_by on agent_note
  for each row execute function kj_agent_config_writer('updated_by');
create trigger agent_config_writer before insert or update of owner, written_by on agent_note_version
  for each row execute function kj_agent_config_writer('written_by');

alter table agent_profile enable row level security;
alter table agent_profile_version enable row level security;
alter table agent_note enable row level security;
alter table agent_note_version enable row level security;
create policy system_all on agent_profile for all to kj_system using (true) with check (true);
create policy system_all on agent_profile_version for all to kj_system using (true) with check (true);
create policy system_all on agent_note for all to kj_system using (true) with check (true);
create policy system_all on agent_note_version for all to kj_system using (true) with check (true);
grant select, insert, update, delete on agent_profile, agent_profile_version, agent_note, agent_note_version to kj_system;
