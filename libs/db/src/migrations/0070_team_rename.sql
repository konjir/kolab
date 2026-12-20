-- Migration 0070: konnect's team is a team, and an organization's teams are org teams (Lee,
-- 2026-12-13: the last of Kolab's names go).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- An organization's teams (TEN9: groups of its members that a grant can name) were the tables team
-- and team_member, and a grant to one named it in kolab_grant.team_id. They become org teams, so
-- that "team" is free for konnect's team, which was a kolab:
--
--   team                 -> org_team
--   team_member          -> org_team_member, its team_id -> org_team_id
--   kolab_grant.team_id  -> org_team_id
--   kolab                -> team, and each kolab_... table -> team_...: team_chat, team_chat_agent,
--                           team_grant, team_host, team_host_request, team_invitation, team_lease
--   every kolab_id       -> team_id
--   oauth_code.kolab, oauth_setup.kolab and oauth_setup.kolab_made -> team, team, team_made
--
-- Their indexes, constraints and triggers are renamed with them (kolab_... to team_..., team_... to
-- org_team_...), and every function that names them is written again with the new names: Postgres
-- follows a rename in a foreign key, an index or a trigger, but not in a function's text.
-- kj_kolab_archived, kj_kolab_fixed, kj_kolab_general, kj_kolab_rekeyed, kj_kolab_writable and
-- kj_session_kolab become kj_team_...; those with a p_kolab parameter take p_team, and keep who may
-- run them.
--
-- And what the rows say:
-- - konnect's own work is recorded as by `system`, no longer `kolab`: every *_by column that says
--   kolab says system. Neither name can be an actor's or an account's (actor_not_doer,
--   account_not_doer); refused if one already is system.
-- - An archived team's archive_event says target_kind team, and an erased team's audit event
--   team.erased.
-- The org teams' audit actions (team_member.added, team_member.removed) and their detail (`team`)
-- stay as they were written, as do the OAuth scopes kept in sign-ins (`kolab:<name>`, `choose:kolab`),
-- which the server still reads.

-- 1. An organization's teams are org teams.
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


-- 2. konnect's team is a team.
alter table kolab rename to team;
alter table kolab_chat rename to team_chat;
alter table kolab_chat_agent rename to team_chat_agent;
alter table kolab_grant rename to team_grant;
alter table kolab_host rename to team_host;
alter table kolab_host_request rename to team_host_request;
alter table kolab_invitation rename to team_invitation;
alter table kolab_lease rename to team_lease;
alter table oauth_code rename column kolab to team;
alter table oauth_setup rename column kolab to team;
alter table oauth_setup rename column kolab_made to team_made;

-- Every kolab_id, and every name with kolab in it: constraints (a constraint trigger's too, and an
-- index a constraint has, with it), then the indexes and triggers left.
do $$
declare
  c record;
begin
  for c in select table_name from information_schema.columns
            where table_schema = 'public' and column_name = 'kolab_id' order by table_name loop
    execute format('alter table %I rename column kolab_id to team_id', c.table_name);
  end loop;
  for c in select conrelid::regclass::text as tbl, conname from pg_constraint
            where connamespace = 'public'::regnamespace and conrelid <> 0 and conname like '%kolab%' order by 1, 2 loop
    execute format('alter table %I rename constraint %I to %I', c.tbl, c.conname, replace(c.conname, 'kolab', 'team'));
  end loop;
  for c in select i.relname from pg_class i
            where i.relnamespace = 'public'::regnamespace and i.relkind in ('i', 'I') and i.relname like '%kolab%' order by 1 loop
    execute format('alter index %I rename to %I', c.relname, replace(c.relname, 'kolab', 'team'));
  end loop;
  for c in select tgrelid::regclass::text as tbl, tgname from pg_trigger
            where not tgisinternal and tgname like '%kolab%' order by 1, 2 loop
    execute format('alter trigger %I on %I rename to %I', c.tgname, c.tbl, replace(c.tgname, 'kolab', 'team'));
  end loop;
end
$$;

-- 3. The functions that name them, written again. Those a parameter of which is renamed are dropped
-- and made again, with who may run them as before (0006, 0014, 0018); the others keep theirs.
alter function kj_kolab_fixed() rename to kj_team_fixed;
alter function kj_kolab_general() rename to kj_team_general;
alter function kj_kolab_rekeyed() rename to kj_team_rekeyed;
alter function kj_kolab_writable() rename to kj_team_writable;
alter function kj_session_kolab() rename to kj_session_team;
drop function kj_access(text, text);
drop function kj_person_access(text, text);
drop function kj_agent_cap(text, text);
drop function kj_kolab_archived(text);
drop function kj_erasing(text);

create function kj_team_archived(p_team text) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select exists (select 1 from public.team k join public.account o on o.id = k.owner_id
                  where k.id = p_team
                    and (k.archived_at is not null or (o.kind = 'organization' and o.archived_at is not null)))
$$;

create function kj_erasing(p_team text) returns boolean
language sql stable as $$
  select p_team is not null and coalesce(current_setting('kj.erasing', true), '') = p_team and current_setting('role') = 'none'
$$;

create function kj_person_access(p_user text, p_team text, out rank int, out functional boolean, out technical boolean)
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  with recursive teams(id) as (
    select tm.org_team_id from org_team_member tm where tm.user_id = p_user
    union
    select t.parent_id from org_team t join teams on t.id = teams.id where t.parent_id is not null
  ), k as (
    select k.owner_id, k.visibility, k.base_permission, m.role as member_role
      from team k left join org_member m on m.org_id = k.owner_id and m.user_id = p_user
     where k.id = p_team
  ), src(rank, functional, technical) as (
    select 5, true, true from k where k.owner_id = p_user or k.member_role = 'owner'
    union all
    select kj_level_rank(k.base_permission), kj_level_rank(k.base_permission) >= 3, kj_level_rank(k.base_permission) >= 3
      from k where k.member_role is not null and k.base_permission is not null
    union all
    select 1, false, false from k where k.visibility = 'public' or (k.visibility = 'internal' and k.member_role is not null)
    union all
    select kj_level_rank(g.level), g.functional, g.technical
      from team_grant g
     where g.team_id = p_team
       and (g.user_id = p_user
            -- An org team's grant counts only on its own organization's teams, even if the team
            -- has since moved to another owner.
            or g.org_team_id in (select t.id from teams join org_team t on t.id = teams.id join k on t.org_id = k.owner_id))
  )
  select coalesce(max(src.rank), 0), coalesce(bool_or(src.functional), false), coalesce(bool_or(src.technical), false) from src
$$;

create function kj_agent_cap(p_owner text, p_team text, out rank int, out functional boolean, out technical boolean)
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  with recursive teams(id) as (
    select tm.org_team_id from public.org_team_member tm where tm.user_id = p_owner
    union
    select t.parent_id from public.org_team t join teams on t.id = teams.id where t.parent_id is not null
  ), o as (
    select a.kind from public.account a where a.id = p_owner
  ), k as (
    select k.owner_id, k.visibility, k.base_permission, m.role as member_role
      from public.team k left join public.org_member m on m.org_id = k.owner_id and m.user_id = p_owner
     where k.id = p_team
  ), src(rank, functional, technical) as (
    select 5, true, true from k, o where k.owner_id = p_owner
    union all
    select 5, true, true from k, o where o.kind = 'user' and k.member_role = 'owner'
    union all
    select public.kj_level_rank(k.base_permission), public.kj_level_rank(k.base_permission) >= 3, public.kj_level_rank(k.base_permission) >= 3
      from k, o where o.kind = 'user' and k.member_role is not null and k.base_permission is not null
    union all
    -- An internal team is read through the organization, not its visibility alone.
    select 1, false, false from k, o where o.kind = 'user' and k.visibility = 'internal' and k.member_role is not null
    union all
    select public.kj_level_rank(g.level), g.functional, g.technical
      from public.team_grant g, o
     where o.kind = 'user' and g.team_id = p_team
       and (g.user_id = p_owner
            or g.org_team_id in (select t.id from teams join public.org_team t on t.id = teams.id join k on t.org_id = k.owner_id))
  )
  select coalesce(max(src.rank), 0), coalesce(bool_or(src.functional), false), coalesce(bool_or(src.technical), false) from src
$$;

create function kj_access(p_actor text, p_team text, out rank int, out functional boolean, out technical boolean)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  a_kind text; a_owner text;
  o_rank int; o_functional boolean; o_technical boolean;
begin
  rank := 0; functional := false; technical := false;
  if kj_actor_archived(p_actor) or kj_team_archived(p_team) then return; end if;
  select a.kind, a.owner_id into a_kind, a_owner from actor a where a.id = p_actor;
  if a_kind is null then return; end if;
  if a_kind = 'person' then
    select p.rank, p.functional, p.technical into rank, functional, technical from kj_person_access(p_actor, p_team) p;
    return;
  end if;
  select kj_level_rank(g.level), g.functional, g.technical into rank, functional, technical
    from team_grant g where g.team_id = p_team and g.agent_id = p_actor;
  if not found then
    rank := 0; functional := false; technical := false;
    return;
  end if;
  select c.rank, c.functional, c.technical into o_rank, o_functional, o_technical from kj_agent_cap(a_owner, p_team) c;
  rank := least(rank, o_rank);
  functional := rank >= 3 and functional and o_functional;
  technical := rank >= 3 and technical and o_technical;
end
$$;

revoke execute on function kj_access(text, text), kj_person_access(text, text), kj_agent_cap(text, text), kj_team_archived(text) from public;
grant execute on function kj_access(text, text) to kj_system;

create or replace function kj_session_team() returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select s.team_id from public.session s
   where s.id = (select public.kj_session_id())
     and (select a.rank from public.kj_access(s.actor_id, s.team_id) a) >= 1
$$;

create or replace function kj_session_belongs() returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select coalesce((select a.functional or a.technical
                     from public.session s cross join lateral public.kj_access(s.actor_id, s.team_id) a
                    where s.id = (select public.kj_session_id())), false)
$$;

create or replace function kj_session_openable() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if new.ended_at is not null or kj_migrating() then return new; end if;
  if kj_team_archived(new.team_id) then
    raise exception 'team % is archived: no session opens in it', new.team_id using errcode = 'check_violation';
  end if;
  if kj_actor_archived(new.actor_id) then
    raise exception 'actor % is archived: it opens no session', new.actor_id using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create or replace function kj_team_fixed() returns trigger
language plpgsql as $$
begin
  if new.team_id is distinct from old.team_id then
    raise exception '%: a row''s team never changes once written', tg_table_name using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create or replace function kj_team_general() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  insert into public.team_chat(team_id) values (new.id);
  insert into public.channel(id, team_id, name, made_by) values ('general:' || new.id, new.id, 'general', null);
  return null;
end
$$;

create or replace function kj_team_rekeyed() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if kj_team_archived(old.team_id) and not kj_rekey_only(tg_table_name, to_jsonb(old), to_jsonb(new)) then
    raise exception 'team % is archived: its data is kept, and nothing in it changes but by the re-key of a deleted account', old.team_id
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create or replace function kj_team_writable() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  k text;
  m jsonb;
begin
  if kj_migrating() then return null; end if;
  m := kj_rekeying();
  if m is not null and tg_op = 'UPDATE' then return null; end if;
  select d.team_id into k from kj_rows d
   where kj_team_archived(d.team_id) and (m is null or tg_op <> 'DELETE' or not kj_rekey_scrubs(tg_table_name, to_jsonb(d), m)) limit 1;
  if k is not null then
    raise exception 'team % is archived: its data is kept, and nothing in it can change until an admin unarchives it', k
      using errcode = 'check_violation';
  end if;
  return null;
end
$$;

create or replace function kj_channel_fixed() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if public.kj_rekey_only(tg_table_name, to_jsonb(old), to_jsonb(new)) then return new; end if;
  end if;
  if tg_op = 'DELETE' and public.kj_erasing(old.team_id) then return old; end if;
  raise exception '%: a channel, its messages and their mentions are never edited or removed', tg_table_name using errcode = 'check_violation';
end
$$;

create or replace function kj_message_fixed() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if public.kj_rekey_only(tg_table_name, to_jsonb(old), to_jsonb(new)) then return new; end if;
  end if;
  if tg_op = 'DELETE' and public.kj_erasing(old.team_id) then return old; end if;
  raise exception '%: a message and its receipt are never edited or removed', tg_table_name using errcode = 'check_violation';
end
$$;

create or replace function kj_rekey_scrubs(tbl text, r jsonb, m jsonb) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select case tbl
    when 'notification_pref' then m ? (r ->> 'actor_id')
    when 'team_invitation' then exists (select 1 from public.identity i where m ? i.actor_id and i.provider = r ->> 'provider' and i.subject = r ->> 'subject')
    else false end
$$;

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
         when 'team_grant' then a.team_id = r ->> 'team_id'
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
         ('team', 'created_by', null),
         ('konjir_admin', 'granted_by', null), ('oauth_grant', 'revoked_by', null),
         ('session', 'opened_by', null), ('session', 'ended_by', null), ('org_team', 'created_by', null)
$$;

-- 4. What the rows say. konnect's own work is by `system`: no actor or account may be called it,
-- as none may be called kolab, which stays refused.
do $$
begin
  if exists (select 1 from actor where lower(id) = 'system') or exists (select 1 from account where lower(id) = 'system') then
    raise exception 'an actor or account is called system, which konnect''s own work is now recorded as: rename it, then migrate again';
  end if;
end
$$;
alter table actor drop constraint actor_not_doer;
alter table actor add constraint actor_not_doer check (lower(id) <> all (array['admin', 'kolab', 'system']));
alter table account drop constraint account_not_doer;
alter table account add constraint account_not_doer check (lower(id) <> all (array['admin', 'kolab', 'system']));

-- Every *_by column that says kolab says system. The audit and archive logs are never edited, so
-- their triggers are off for these updates alone, in this transaction.
do $$
declare
  c record;
  n bigint;
begin
  for c in select table_name, column_name from information_schema.columns
            where table_schema = 'public' and column_name like '%\_by' and data_type = 'text' order by 1, 2 loop
    execute format('select count(*) from %I where %I = %L', c.table_name, c.column_name, 'kolab') into n;
    if n > 0 then
      execute format('alter table %I disable trigger user', c.table_name);
      execute format('update %I set %I = %L where %I = %L', c.table_name, c.column_name, 'system', c.column_name, 'kolab');
      execute format('alter table %I enable trigger user', c.table_name);
    end if;
  end loop;
end
$$;

alter table archive_event drop constraint archive_event_kind_check;
alter table archive_event disable trigger user;
update archive_event set target_kind = 'team' where target_kind = 'kolab';
alter table archive_event enable trigger user;
alter table archive_event add constraint archive_event_kind_check check (target_kind in ('team', 'organization', 'actor'));

alter table audit_event drop constraint audit_event_action_check;
alter table audit_event disable trigger user;
update audit_event set action = 'team.erased' where action = 'kolab.erased';
alter table audit_event enable trigger user;
alter table audit_event add constraint audit_event_action_check check (action in
  ('grant.set', 'grant.removed', 'member.set', 'member.removed',
   'team_member.added', 'team_member.removed', 'outbox.retried',
   'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
   'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
   'host.ended', 'team.erased', 'push_device.unregistered', 'account.deleted', 'web_push.unregistered'));
