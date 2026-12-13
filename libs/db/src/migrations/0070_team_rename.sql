-- Migration 0070: an organization's teams are org teams (Lee, 2026-12-13: konnect's team is a team).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- An organization's teams (TEN9: groups of its members that a grant can name) were the tables team
-- and team_member, and a grant to one named it in kolab_grant.team_id. They become org teams, so
-- that "team" is free for konnect's team:
--
--   team         -> org_team
--   team_member  -> org_team_member, its team_id -> org_team_id
--   kolab_grant.team_id -> org_team_id
--
-- Their indexes, constraints and triggers are renamed with them, and the functions that read them
-- (who may do what, kj_access's sources, and the audit check on a change of access) are written
-- again with the new names: Postgres follows a rename in a foreign key, an index or a trigger, but
-- not in a function's text. Nothing else changes, row for row; the audit log's actions
-- (team_member.added, team_member.removed) and its detail (`team`) stay as they were written.

alter table team rename to org_team;
alter table team_member rename to org_team_member;
alter table org_team_member rename column team_id to org_team_id;
alter table kolab_grant rename column team_id to org_team_id;

-- Their names: every index, constraint and trigger on org_team and org_team_member, team_... to
-- org_team_..., and kolab_grant's for its org_team_id. Those an index backs are renamed with it, and
-- a constraint trigger's constraint (team_created_by, team_member_audited) as well as its trigger.
do $$
declare
  c record;
begin
  for c in select conrelid::regclass::text as tbl, conname from pg_constraint
            where connamespace = 'public'::regnamespace
              and conrelid in ('public.org_team'::regclass, 'public.org_team_member'::regclass) and conname like 'team%' loop
    execute format('alter table %I rename constraint %I to %I', c.tbl, c.conname, 'org_' || replace(c.conname, 'team_member_team_id', 'team_member_org_team_id'));
  end loop;
  for c in select conname from pg_constraint
            where conrelid = 'public.kolab_grant'::regclass and contype <> 't' and conname like '%team_id%' loop
    execute format('alter table kolab_grant rename constraint %I to %I', c.conname, replace(c.conname, 'team_id', 'org_team_id'));
  end loop;
  for c in select i.relname from pg_index x join pg_class i on i.oid = x.indexrelid
            where x.indrelid in ('public.org_team'::regclass, 'public.org_team_member'::regclass) and i.relname like 'team%' loop
    execute format('alter index %I rename to %I', c.relname, 'org_' || c.relname);
  end loop;
  for c in select tgrelid::regclass::text as tbl, tgname from pg_trigger
            where not tgisinternal and tgrelid in ('public.org_team'::regclass, 'public.org_team_member'::regclass) and tgname like 'team%' loop
    execute format('alter trigger %I on %I rename to %I', c.tgname, c.tbl, 'org_' || c.tgname);
  end loop;
end
$$;
alter index kolab_grant_team rename to kolab_grant_org_team;

-- The functions that name them.
create or replace function kj_access_audited() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  r jsonb;
begin
  if kj_migrating() then return null; end if;
  if tg_op in ('INSERT', 'UPDATE') and not public.kj_access_recorded(tg_table_name, to_jsonb(new), false) then
    r := to_jsonb(new);
  elsif tg_op in ('UPDATE', 'DELETE') and not public.kj_access_recorded(tg_table_name, to_jsonb(old), tg_op = 'DELETE') then
    r := to_jsonb(old);
  end if;
  if r is not null then
    raise exception '%: a change of access to % must be recorded in the audit log, with who made it (W2.20)',
      tg_table_name, coalesce(r ->> 'user_id', r ->> 'agent_id', r ->> 'org_team_id')
      using errcode = 'check_violation';
  end if;
  return null;
end
$$;

create or replace function kj_access_recorded(tbl text, r jsonb, removed boolean) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select exists (
    select 1 from public.audit_event a
     where a.tx = pg_current_xact_id()
       and a.subject = coalesce(r ->> 'user_id', r ->> 'agent_id', r ->> 'org_team_id')
       and case tbl
         when 'kolab_grant' then a.kolab_id = r ->> 'kolab_id'
                                 and a.action = case when removed then 'grant.removed' else 'grant.set' end
         when 'org_member' then a.detail ->> 'org' = r ->> 'org_id'
                                and a.action = case when removed then 'member.removed' else 'member.set' end
         when 'org_team_member' then case when removed
                                   then (a.action = 'team_member.removed' and a.detail ->> 'team' = r ->> 'org_team_id')
                                     or (a.action = 'member.removed' and coalesce(a.detail -> 'teams', '[]'::jsonb) ? (r ->> 'org_team_id'))
                                   else a.action = 'team_member.added' and a.detail ->> 'team' = r ->> 'org_team_id' end
         else false
       end)
$$;

create or replace function kj_actor_columns() returns table (tbl text, col text, key text)
language sql immutable as $$
  values ('account', 'created_by', null::text), ('actor', 'created_by', null),
         ('archive_event', 'target_id', null), ('archive_event', 'done_by', null),
         ('audit_event', 'subject', null), ('audit_event', 'done_by', null), ('audit_event', 'detail', 'owner'),
         ('identity', 'linked_by', null),
         ('kolab', 'created_by', null),
         ('konjir_admin', 'granted_by', null), ('oauth_grant', 'revoked_by', null),
         ('session', 'opened_by', null), ('session', 'ended_by', null), ('org_team', 'created_by', null)
$$;

create or replace function kj_agent_cap(p_owner text, p_kolab text, out rank int, out functional boolean, out technical boolean)
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  with recursive teams(id) as (
    select tm.org_team_id from public.org_team_member tm where tm.user_id = p_owner
    union
    select t.parent_id from public.org_team t join teams on t.id = teams.id where t.parent_id is not null
  ), o as (
    select a.kind from public.account a where a.id = p_owner
  ), k as (
    select k.owner_id, k.visibility, k.base_permission, m.role as member_role
      from public.kolab k left join public.org_member m on m.org_id = k.owner_id and m.user_id = p_owner
     where k.id = p_kolab
  ), src(rank, functional, technical) as (
    select 5, true, true from k, o where k.owner_id = p_owner
    union all
    select 5, true, true from k, o where o.kind = 'user' and k.member_role = 'owner'
    union all
    select public.kj_level_rank(k.base_permission), public.kj_level_rank(k.base_permission) >= 3, public.kj_level_rank(k.base_permission) >= 3
      from k, o where o.kind = 'user' and k.member_role is not null and k.base_permission is not null
    union all
    -- An internal kolab is read through the organization, not its visibility alone.
    select 1, false, false from k, o where o.kind = 'user' and k.visibility = 'internal' and k.member_role is not null
    union all
    select public.kj_level_rank(g.level), g.functional, g.technical
      from public.kolab_grant g, o
     where o.kind = 'user' and g.kolab_id = p_kolab
       and (g.user_id = p_owner
            or g.org_team_id in (select t.id from teams join public.org_team t on t.id = teams.id join k on t.org_id = k.owner_id))
  )
  select coalesce(max(src.rank), 0), coalesce(bool_or(src.functional), false), coalesce(bool_or(src.technical), false) from src
$$;

create or replace function kj_person_access(p_user text, p_kolab text, out rank int, out functional boolean, out technical boolean)
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  with recursive teams(id) as (
    select tm.org_team_id from org_team_member tm where tm.user_id = p_user
    union
    select t.parent_id from org_team t join teams on t.id = teams.id where t.parent_id is not null
  ), k as (
    select k.owner_id, k.visibility, k.base_permission, m.role as member_role
      from kolab k left join org_member m on m.org_id = k.owner_id and m.user_id = p_user
     where k.id = p_kolab
  ), src(rank, functional, technical) as (
    select 5, true, true from k where k.owner_id = p_user or k.member_role = 'owner'
    union all
    select kj_level_rank(k.base_permission), kj_level_rank(k.base_permission) >= 3, kj_level_rank(k.base_permission) >= 3
      from k where k.member_role is not null and k.base_permission is not null
    union all
    select 1, false, false from k where k.visibility = 'public' or (k.visibility = 'internal' and k.member_role is not null)
    union all
    select kj_level_rank(g.level), g.functional, g.technical
      from kolab_grant g
     where g.kolab_id = p_kolab
       and (g.user_id = p_user
            -- An org team's grant counts only on its own organization's kolabs, even if the kolab
            -- has since moved to another owner.
            or g.org_team_id in (select t.id from teams join org_team t on t.id = teams.id join k on t.org_id = k.owner_id))
  )
  select coalesce(max(src.rank), 0), coalesce(bool_or(src.functional), false), coalesce(bool_or(src.technical), false) from src
$$;
