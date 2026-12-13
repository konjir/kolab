-- Migration 0071: no session role, and no write layers (Lee, 2026-12-13: "yes, remove the role and
-- the layers").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- Kolab's documents had two layers, functional and technical, and a session worked in one role,
-- product or engineer, which wrote its layer. konnect writes neither, and nothing in it behaves
-- differently by them, so they go:
--
--   session.active_role       dropped (with session_active_role_check)
--   oauth_code.role           dropped (with oauth_code_role_check)
--   oauth_setup.agents        each agent's role, inside the JSON, dropped
--   team_grant.functional,
--   team_grant.technical      dropped (with team_grant_layers): a Write grant is simply Write
--   kj_session_role()         dropped: nothing calls it
--   kj_session_belongs()      dropped: no policy calls it since 0069
--   kj_person_access, kj_agent_cap and kj_access
--                             made again, returning the rank alone, with who may run them as before
--                             (0070): an agent's is still its own grant's, capped at its owner's
--
-- The audit log's rows stay as they were written, `layers` in a grant's detail included.

-- 1. The functions that return a layer, made again without one.
drop function kj_session_belongs();
drop function kj_session_role();
drop function kj_access(text, text);
drop function kj_person_access(text, text);
drop function kj_agent_cap(text, text);

create function kj_person_access(p_user text, p_team text, out rank int)
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  with recursive teams(id) as (
    select tm.org_team_id from org_team_member tm where tm.user_id = p_user
    union
    select t.parent_id from org_team t join teams on t.id = teams.id where t.parent_id is not null
  ), k as (
    select k.owner_id, k.visibility, k.base_permission, m.role as member_role
      from team k left join org_member m on m.org_id = k.owner_id and m.user_id = p_user
     where k.id = p_team
  ), src(rank) as (
    select 5 from k where k.owner_id = p_user or k.member_role = 'owner'
    union all
    select kj_level_rank(k.base_permission) from k where k.member_role is not null and k.base_permission is not null
    union all
    select 1 from k where k.visibility = 'public' or (k.visibility = 'internal' and k.member_role is not null)
    union all
    select kj_level_rank(g.level)
      from team_grant g
     where g.team_id = p_team
       and (g.user_id = p_user
            -- An org team's grant counts only on its own organization's teams, even if the team
            -- has since moved to another owner.
            or g.org_team_id in (select t.id from teams join org_team t on t.id = teams.id join k on t.org_id = k.owner_id))
  )
  select coalesce(max(src.rank), 0) from src
$$;

create function kj_agent_cap(p_owner text, p_team text, out rank int)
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
  ), src(rank) as (
    select 5 from k, o where k.owner_id = p_owner
    union all
    select 5 from k, o where o.kind = 'user' and k.member_role = 'owner'
    union all
    select public.kj_level_rank(k.base_permission)
      from k, o where o.kind = 'user' and k.member_role is not null and k.base_permission is not null
    union all
    -- An internal team is read through the organization, not its visibility alone.
    select 1 from k, o where o.kind = 'user' and k.visibility = 'internal' and k.member_role is not null
    union all
    select public.kj_level_rank(g.level)
      from public.team_grant g, o
     where o.kind = 'user' and g.team_id = p_team
       and (g.user_id = p_owner
            or g.org_team_id in (select t.id from teams join public.org_team t on t.id = teams.id join k on t.org_id = k.owner_id))
  )
  select coalesce(max(src.rank), 0) from src
$$;

create function kj_access(p_actor text, p_team text, out rank int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  a_kind text; a_owner text;
begin
  rank := 0;
  if kj_actor_archived(p_actor) or kj_team_archived(p_team) then return; end if;
  select a.kind, a.owner_id into a_kind, a_owner from actor a where a.id = p_actor;
  if a_kind is null then return; end if;
  if a_kind = 'person' then
    select p.rank into rank from kj_person_access(p_actor, p_team) p;
    return;
  end if;
  select kj_level_rank(g.level) into rank from team_grant g where g.team_id = p_team and g.agent_id = p_actor;
  if not found then
    rank := 0;
    return;
  end if;
  rank := least(rank, (select c.rank from kj_agent_cap(a_owner, p_team) c));
end
$$;

revoke execute on function kj_access(text, text), kj_person_access(text, text), kj_agent_cap(text, text) from public;
grant execute on function kj_access(text, text) to kj_system;

-- 2. The columns.
alter table team_grant drop constraint team_grant_layers;
alter table team_grant drop column functional, drop column technical;
alter table session drop column active_role;
alter table oauth_code drop column role;
update oauth_setup set agents = (select coalesce(jsonb_agg(a - 'role' order by n), '[]'::jsonb) from jsonb_array_elements(agents) with ordinality x(a, n))
 where jsonb_typeof(agents) = 'array';
