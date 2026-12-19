-- Migration 0068: one web sign-in across a person's teams (docs/plans/konnect-pwa-self-hosting.md; Lee, 2026-12-12).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
-- PROTOTYPE (branch konnect-pwa): the shape the real migration will take, not yet reviewed for release.
--
-- A person signed in to Kolab's web pages or to konnect in a browser holds one web session (a
-- grant of Kolab's own client, konjir-web), in the kolab they signed in to, behind Kolab's cookie.
-- A request from either app may name another kolab of theirs; Kolab then works there through a
-- team session made from the web session (Kolab.teamSession): a session of its own, in that kolab,
-- on the same grant, machine and role, its access checked on every call as any session's is, whose
-- access token Kolab derives from the web session's and never hands out. There is one for each web
-- session and kolab, renewed in place as the web session's access token rotates.
--
--   session.team_of  the web session a team session was made from; null for every other session.
--
-- A team session is part of its web session: the one open session per machine (0040) counts the
-- web session alone, a web session holds at most one open team session in each kolab, and a team
-- session ends when its web session does (the trigger below), however that ends: signing out, a
-- new sign-in in the same browser, its grant revoked, a switch. Ending a team session alone (its
-- person removed from that kolab) leaves the web session as it is.
--
-- A new column, null on every row there is, and indexes and a trigger over it: nothing that
-- exists changes, and it needs no preflight.

alter table session add column team_of text references session(id) on delete set null;
alter table session add constraint session_team_of_not_own check (team_of is distinct from id);

drop index one_open_session_per_machine;
create unique index one_open_session_per_machine on session(actor_id, machine_key) where ended_at is null and team_of is null;
create unique index one_open_team_session on session(team_of, kolab_id) where ended_at is null and team_of is not null;

create function kj_session_end_teams() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update public.session set ended_at = new.ended_at, ended_by = new.ended_by where team_of = new.id and ended_at is null;
  return null;
end
$$;
revoke execute on function kj_session_end_teams() from public;
create trigger session_end_teams after update of ended_at on session
  for each row when (old.ended_at is null and new.ended_at is not null) execute function kj_session_end_teams();
