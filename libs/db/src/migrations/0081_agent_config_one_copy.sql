-- Migration 0081: a person's instructions, profiles and memory are kept once in each team, and an
-- agent has a profile (Lee, 2026-12-18; docs/plans/konnect-agent-config.md, sections 2, 8, 9 and 10).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- 0065 gave each person a base, theirs in every team, and a layer for each team over it, merged as
-- an agent there read them. This undoes the base: what an agent in a team is given is what its
-- person keeps in that team, and nothing else. Each of the four tables is keyed by its team.
--
-- What each team the person is tied to gets (the plan's 2.2), for what an agent there reads today:
--
--   live in the base alone                 copied there, with its version and its history
--   live in the team's layer alone         untouched
--   their own instructions, in both        the base's text, a blank line, the team's; when one is
--                                          empty, the other alone
--   a profile live in both                 each field from the layer that sets it; its schedules,
--                                          with their last runs, from the layer that sets them
--   a note live in both                    the team's; the base's isn't copied
--   a profile's notes in the base          copied where the base's profile is live
--   live in the base, removed in the team  the base's, copied; the team's removed row goes first,
--                                          and for a profile that layer's notes of it too
--   removed in the base, live in the team  the team's alone; the base's notes of it aren't copied
--   removed in the base, the team holding  those notes are deleted: nothing shows them today
--   only notes of that profile
--
-- Then every base row is deleted, its versions with it. Something live in both becomes one version,
-- numbered the two added, by whoever wrote the later of the two and when; its earlier versions
-- aren't kept. Every other removal is final, but one the team's own layer made with nothing live in
-- its place, which can still be put back. Instructions folded over the length limit are kept whole:
-- the check comes back `not valid`, so it holds for every later write. A team may come out with
-- more profiles or notes than a person keeps: nothing is dropped.
--
-- The teams a person is tied to: those they own, those of an organization they are a member of, and
-- those they or one of their organization teams holds a grant in, where kj_person_access gives them
-- a rank (archived or not: archiving is undone); and every team where they have a row already.
--
-- Levels (8): `tools` becomes `edits`, the next narrower, and allow rules go, in every profile and
-- every kept version, so that putting an old version back never writes what the check refuses.
--
-- The schema: the generated team_id goes, `layer` becomes team_id, referencing team on delete
-- cascade; `sets` goes. agent_profile gains `mcp` and `models` (10), which nothing writes yet; the
-- person's own instructions hold neither. agent_runs_with (9) keeps the profile each agent of a
-- person's runs with in a team, set by the person; it starts with the profile named as the agent
-- is, where its owner has one in a team it holds a grant in.
--
-- Lee, 2026-12-18: no snapshot and no preflight. The fold can't be undone, and it is the migration's
-- test that checks it (libs/engine/test/migrations.cases.ts).

-- 1. What the fold would break.
alter table agent_profile drop constraint agent_profile_sets_layer;
alter table agent_profile drop constraint agent_profile_own_sets;
alter table agent_profile drop constraint agent_profile_instructions_check;

-- The teams each person with something in the base is tied to.
create temporary table kj_fold_team (owner text not null, team_id text not null, primary key (owner, team_id)) on commit drop;
with recursive persons(owner) as (
  select owner from agent_profile where layer = ''
  union
  select owner from agent_note where layer = ''
), org_teams(owner, id) as (
  select m.user_id, m.org_team_id from org_team_member m where m.user_id in (select owner from persons)
  union
  select o.owner, t.parent_id from org_team t join org_teams o on t.id = o.id where t.parent_id is not null
), candidates(owner, team_id) as (
  select p.owner, k.id from persons p join team k on k.owner_id = p.owner
  union
  select p.owner, k.id from persons p join org_member m on m.user_id = p.owner join team k on k.owner_id = m.org_id
  union
  select p.owner, g.team_id from persons p join team_grant g on g.user_id = p.owner
  union
  select o.owner, g.team_id from org_teams o join team_grant g on g.org_team_id = o.id
)
insert into kj_fold_team(owner, team_id)
select c.owner, c.team_id from candidates c where (select a.rank from kj_person_access(c.owner, c.team_id) a) >= 1
union
select r.owner, r.layer from agent_profile r where r.layer <> '' and r.owner in (select owner from persons)
union
select n.owner, n.layer from agent_note n where n.layer <> '' and n.owner in (select owner from persons);

-- 2. What the fold replaces.
-- A team's removed profile whose name the base has live, and that layer's notes of it.
delete from agent_note n
 using agent_profile r, agent_profile b
 where r.layer <> '' and r.removed and b.owner = r.owner and b.layer = '' and b.name = r.name and not b.removed
   and n.owner = r.owner and n.layer = r.layer and n.profile = r.name;
delete from agent_profile r
 using agent_profile b
 where r.layer <> '' and r.removed and b.owner = r.owner and b.layer = '' and b.name = r.name and not b.removed;
-- A team's removed note whose name the base has live, at a scope the base shows.
delete from agent_note r
 using agent_note b
 where r.layer <> '' and r.removed and b.owner = r.owner and b.layer = '' and b.profile = r.profile and b.name = r.name and not b.removed
   and (b.profile = '' or exists (select 1 from agent_profile p where p.owner = b.owner and p.layer = '' and p.name = b.profile and not p.removed));
-- A team's notes of a profile the base removed, where the team has no profile of that name.
delete from agent_note n
 using agent_profile b
 where n.layer <> '' and n.profile <> '' and b.owner = n.owner and b.layer = '' and b.name = n.profile and b.removed
   and not exists (select 1 from agent_profile r where r.owner = n.owner and r.layer = n.layer and r.name = n.profile);

-- 3. Fold what is live in both.
create temporary table kj_folded (owner text not null, team_id text not null, name text not null, primary key (owner, team_id, name)) on commit drop;
insert into kj_folded(owner, team_id, name)
select r.owner, r.layer, r.name from agent_profile r join agent_profile b on b.owner = r.owner and b.layer = '' and b.name = r.name
 where r.layer <> '' and not r.removed and not b.removed;

update agent_profile r set
  purpose      = case when 'purpose' = any(coalesce(r.sets, '{}')) then r.purpose else b.purpose end,
  instructions = case
                   when r.name = '' then case when b.instructions = '' then r.instructions when r.instructions = '' then b.instructions
                                              else b.instructions || E'\n\n' || r.instructions end
                   when 'instructions' = any(coalesce(r.sets, '{}')) then r.instructions else b.instructions end,
  act_for      = case when 'act_for' = any(coalesce(r.sets, '{}')) then r.act_for else b.act_for end,
  directed_by  = case when 'directed_by' = any(coalesce(r.sets, '{}')) then r.directed_by else b.directed_by end,
  wake_on      = case when 'wake_on' = any(coalesce(r.sets, '{}')) then r.wake_on else b.wake_on end,
  permissions  = case when 'permissions' = any(coalesce(r.sets, '{}')) then r.permissions else b.permissions end,
  schedules    = case when 'schedules' = any(coalesce(r.sets, '{}')) then r.schedules else b.schedules end,
  version      = b.version + r.version,
  updated_by   = case when b.updated_at > r.updated_at then b.updated_by else r.updated_by end,
  updated_at   = greatest(b.updated_at, r.updated_at),
  sets         = null
  from agent_profile b, kj_folded f
 where f.owner = r.owner and f.team_id = r.layer and f.name = r.name
   and b.owner = r.owner and b.layer = '' and b.name = r.name;

-- Its one version: what it holds now, by whoever wrote it last. A schedule's last run is the row's alone.
delete from agent_profile_version v using kj_folded f where v.owner = f.owner and v.layer = f.team_id and v.name = f.name;
insert into agent_profile_version(owner, layer, name, version, content, written_by, written_at)
select p.owner, p.layer, p.name, p.version,
       jsonb_build_object('purpose', p.purpose, 'instructions', p.instructions, 'act_for', p.act_for, 'directed_by', to_jsonb(p.directed_by),
         'wake_on', to_jsonb(p.wake_on), 'permissions', p.permissions,
         'schedules', (select coalesce(jsonb_agg(s - 'last_run' - 'last_run_by' order by n), '[]'::jsonb)
                         from jsonb_array_elements(case when jsonb_typeof(p.schedules) = 'array' then p.schedules else '[]'::jsonb end) with ordinality x(s, n))),
       p.updated_by, p.updated_at
  from agent_profile p join kj_folded f on f.owner = p.owner and f.team_id = p.layer and f.name = p.name;

-- Then copy what the base alone has: each row before its versions.
create temporary table kj_copied (owner text not null, team_id text not null, name text not null, primary key (owner, team_id, name)) on commit drop;
insert into kj_copied(owner, team_id, name)
select b.owner, t.team_id, b.name
  from agent_profile b join kj_fold_team t on t.owner = b.owner
 where b.layer = '' and not b.removed
   and not exists (select 1 from agent_profile r where r.owner = b.owner and r.layer = t.team_id and r.name = b.name);
insert into agent_profile(owner, layer, name, purpose, instructions, act_for, directed_by, wake_on, permissions, schedules, sets, removed, version, updated_by, updated_at)
select b.owner, c.team_id, b.name, b.purpose, b.instructions, b.act_for, b.directed_by, b.wake_on, b.permissions, b.schedules, null, false, b.version, b.updated_by, b.updated_at
  from kj_copied c join agent_profile b on b.owner = c.owner and b.layer = '' and b.name = c.name;
insert into agent_profile_version(owner, layer, name, version, content, written_by, written_at, reverted_from)
select v.owner, c.team_id, v.name, v.version, v.content, v.written_by, v.written_at, v.reverted_from
  from kj_copied c join agent_profile_version v on v.owner = c.owner and v.layer = '' and v.name = c.name;

create temporary table kj_copied_note (owner text not null, team_id text not null, profile text not null, name text not null, primary key (owner, team_id, profile, name)) on commit drop;
insert into kj_copied_note(owner, team_id, profile, name)
select b.owner, t.team_id, b.profile, b.name
  from agent_note b join kj_fold_team t on t.owner = b.owner
 where b.layer = '' and not b.removed
   and (b.profile = '' or exists (select 1 from agent_profile p where p.owner = b.owner and p.layer = '' and p.name = b.profile and not p.removed))
   and not exists (select 1 from agent_note r where r.owner = b.owner and r.layer = t.team_id and r.profile = b.profile and r.name = b.name);
insert into agent_note(owner, layer, profile, name, summary, body, removed, version, updated_by, updated_at)
select b.owner, c.team_id, b.profile, b.name, b.summary, b.body, false, b.version, b.updated_by, b.updated_at
  from kj_copied_note c join agent_note b on b.owner = c.owner and b.layer = '' and b.profile = c.profile and b.name = c.name;
insert into agent_note_version(owner, layer, profile, name, version, summary, body, removed, written_by, written_at, reverted_from)
select v.owner, c.team_id, v.profile, v.name, v.version, v.summary, v.body, v.removed, v.written_by, v.written_at, v.reverted_from
  from kj_copied_note c join agent_note_version v on v.owner = c.owner and v.layer = '' and v.profile = c.profile and v.name = c.name;

-- 4. Every base row, and its versions with it.
delete from agent_note where layer = '';
delete from agent_profile where layer = '';

-- 5. Levels: tools is edits, and no allow rules are kept, in a profile or a version of one. A level
-- nothing knows is none.
update agent_profile set permissions = case when permissions ->> 'level' = 'tools' then '{"level":"edits"}'::jsonb else permissions - 'allow' end
 where permissions is not null and (permissions ->> 'level' = 'tools' or permissions ? 'allow');
update agent_profile set permissions = null
 where permissions is not null and coalesce(permissions ->> 'level', '') not in ('ask', 'edits', 'all');
update agent_profile_version set content = jsonb_set(content, '{permissions}',
         case when content -> 'permissions' ->> 'level' = 'tools' then '{"level":"edits"}'::jsonb else (content -> 'permissions') - 'allow' end)
 where jsonb_typeof(content -> 'permissions') = 'object' and (content -> 'permissions' ->> 'level' = 'tools' or content -> 'permissions' ? 'allow');

-- 6. The columns. The generated team_id goes with its foreign key and its index; layer is the team.
alter table agent_profile drop column team_id;
alter table agent_profile_version drop column team_id;
alter table agent_note drop column team_id;
alter table agent_note_version drop column team_id;
alter table agent_profile rename column layer to team_id;
alter table agent_profile_version rename column layer to team_id;
alter table agent_note rename column layer to team_id;
alter table agent_note_version rename column layer to team_id;
alter table agent_profile alter column team_id drop default, add foreign key (team_id) references team(id) on delete cascade;
alter table agent_profile_version alter column team_id drop default, add foreign key (team_id) references team(id) on delete cascade;
alter table agent_note alter column team_id drop default, add foreign key (team_id) references team(id) on delete cascade;
alter table agent_note_version alter column team_id drop default, add foreign key (team_id) references team(id) on delete cascade;
-- What erasing a team finds.
create index agent_profile_team on agent_profile(team_id);
create index agent_profile_version_team on agent_profile_version(team_id);
create index agent_note_team on agent_note(team_id);
create index agent_note_version_team on agent_note_version(team_id);

alter table agent_profile drop column sets;
-- Every later write of instructions fits; a folded row longer than that is kept whole.
alter table agent_profile add constraint agent_profile_instructions_check check (char_length(instructions) <= 16000) not valid;   -- MAX_PROFILE_INSTRUCTIONS
alter table agent_profile add constraint agent_profile_permissions_level check (permissions is null or permissions ->> 'level' in ('ask', 'edits', 'all'));   -- PERMISSION_LEVELS

-- MCP servers and a model for each harness (10): nothing writes them yet.
alter table agent_profile
  add column mcp jsonb not null default '[]' constraint agent_profile_mcp_check check (jsonb_typeof(mcp) = 'array'),
  add column models jsonb not null default '{}' constraint agent_profile_models_check check (jsonb_typeof(models) = 'object');
alter table agent_profile drop constraint agent_profile_own_is_words;
alter table agent_profile add constraint agent_profile_own_is_words check (name <> '' or (purpose = '' and act_for is null and directed_by = '{}' and wake_on = '{}'
  and permissions is null and schedules = '[]'::jsonb and mcp = '[]'::jsonb and models = '{}'::jsonb));

-- 7. The profile each agent of a person's runs with in a team (9): the person's own, set by them.
create table agent_runs_with (
  team_id  text not null references team(id) on delete cascade,
  agent_id text not null references actor(id) on update cascade,
  profile  text not null constraint agent_runs_with_profile_check check (profile ~ '^[a-z0-9][a-z0-9-]{0,23}$'),   -- PROFILE_NAME in @konjir/types
  set_by   text not null references actor(id) on update cascade,
  set_at   timestamptz not null default clock_timestamp(),
  primary key (team_id, agent_id)
);
create index agent_runs_with_agent on agent_runs_with(agent_id);
create index agent_runs_with_set_by on agent_runs_with(set_by);

-- Only a person's own agent, and only by that person.
create function kj_agent_runs_with_setter() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if not exists (select 1 from public.actor a join public.actor p on p.id = a.owner_id
                  where a.id = new.agent_id and a.kind = 'agent' and p.kind = 'person' and p.id = new.set_by) then
    raise exception 'agent_runs_with: % is no agent of %''s, so % sets no profile for it', new.agent_id, new.set_by, new.set_by using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke execute on function kj_agent_runs_with_setter() from public;
create trigger agent_runs_with_setter before insert or update of agent_id, set_by on agent_runs_with
  for each row execute function kj_agent_runs_with_setter();

alter table agent_runs_with enable row level security;
create policy system_all on agent_runs_with for all to kj_system using (true) with check (true);
grant select, insert, update, delete on agent_runs_with to kj_system;

-- It starts with the profile named as the agent is (an agent whose id is its owner's, a hyphen and a
-- name), in each team it holds a grant in, where its owner has a live profile of that name there.
insert into agent_runs_with(team_id, agent_id, profile, set_by, set_at)
select g.team_id, a.id, p.name, a.owner_id, clock_timestamp()
  from actor a
  join actor o on o.id = a.owner_id and o.kind = 'person'
  join team_grant g on g.agent_id = a.id
  join agent_profile p on p.owner = a.owner_id and p.team_id = g.team_id and p.name = substr(a.id, char_length(a.owner_id) + 2) and not p.removed
 where a.kind = 'agent' and starts_with(a.id, a.owner_id || '-') and p.name <> ''
on conflict do nothing;

drop table kj_copied_note;
drop table kj_copied;
drop table kj_folded;
drop table kj_fold_team;
