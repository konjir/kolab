-- Migration 0073: artifacts, and the installation's own settings (docs/plans/konnect-artifacts.md;
-- Lee, 2026-12-16). Never edit this file once released: change the schema in a new migration
-- (README.md, "Changing the schema").
--
-- An artifact is a team's file with versions, posted into a conversation: a channel or a direct
-- conversation between two members. Its bytes are kept apart from the database, in the
-- installation's artifact store (S3, or a folder in development), each version's under its
-- storage_key; the database keeps what it is, who made each version and who may see and change it.
-- konnect's artifacts module (libs/artifacts) reads and writes these tables; the engine erases them
-- with their team (ERASED_WITH_TEAM) and re-keys their actors with a deleted account, as it does
-- every team's data.
--
-- A version's row deleted, by whatever deletes it (an artifact's sweep, a team erased), queues its
-- stored object in artifact_purge, from which the module's sweep removes it from the store: nothing
-- in the store is ever left without a row that leads to it.

create table artifact (
  id              text primary key,
  team_id         text not null references team(id),
  -- The conversation it was posted in: a channel, or a direct conversation between two members
  -- (written in order, dm_a < dm_b, until a deleted account's re-key renames one), never both.
  channel_id      text references channel(id),
  dm_a            text references actor(id) on update cascade,
  dm_b            text references actor(id) on update cascade,
  title           text not null check (length(title) between 1 and 200),
  kind            text not null check (kind in ('markdown', 'code', 'html', 'svg', 'mermaid', 'image', 'pdf', 'file')),
  language        text check (language is null or length(language) <= 40),
  -- Who may add a version: its maker (with the maker's owner, for an agent, and the team's owner),
  -- or anyone who can send in its conversation.
  edit            text not null default 'maker' check (edit in ('maker', 'members')),
  made_by         text not null references actor(id) on update cascade,
  made_at         timestamptz not null default now(),
  latest_version  integer not null default 1 check (latest_version >= 1),
  deleted_at      timestamptz,
  deleted_by      text references actor(id) on update cascade,
  -- Its versions' rows and stored bytes are gone (the sweep): the row stays so its cards say so.
  purged_at       timestamptz,
  -- A public link: its token, the version it shows (as Claude's published artifacts, the version
  -- published, until it is published again), and who published it when.
  public_token    text unique,
  public_version  integer,
  public_by       text references actor(id) on update cascade,
  public_at       timestamptz,
  constraint artifact_conversation check (
    (channel_id is not null and dm_a is null and dm_b is null)
    or (channel_id is null and dm_a is not null and dm_b is not null)),
  constraint artifact_public check ((public_token is null) = (public_version is null)),
  constraint artifact_deleted check ((deleted_at is null) = (deleted_by is null))
);

create index artifact_team on artifact (team_id, id desc) where deleted_at is null;
create index artifact_channel on artifact (channel_id, id desc) where deleted_at is null and channel_id is not null;
create index artifact_dm on artifact (team_id, dm_a, dm_b, id desc) where deleted_at is null and dm_a is not null;
create index artifact_unpurged on artifact (deleted_at) where deleted_at is not null and purged_at is null;
create index artifact_made_by on artifact (made_by);
create index artifact_dm_b on artifact (dm_b) where dm_b is not null;
create index artifact_deleted_by on artifact (deleted_by) where deleted_by is not null;
create index artifact_public_by on artifact (public_by) where public_by is not null;

create table artifact_version (
  artifact_id   text not null references artifact (id) on delete cascade,
  n             integer not null check (n >= 1),
  bytes         bigint not null check (bytes >= 0),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  content_type  text not null,
  file_name     text,
  storage_key   text not null unique,
  made_by       text not null references actor(id) on update cascade,
  made_at       timestamptz not null default now(),
  -- The message that announced it, in the artifact's conversation, when one did.
  message_id    text,
  primary key (artifact_id, n)
);
create index artifact_version_made_by on artifact_version (made_by);

-- Stored objects whose version rows are gone, for the sweep to remove from the store.
create table artifact_purge (
  storage_key text primary key,
  queued_at   timestamptz not null default now()
);

create function kj_artifact_version_gone() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  insert into public.artifact_purge(storage_key) values (old.storage_key) on conflict do nothing;
  return old;
end
$$;
revoke execute on function kj_artifact_version_gone() from public;
create trigger artifact_version_gone after delete on artifact_version for each row execute function kj_artifact_version_gone();

-- A team's data: refused while the team is archived, a deleted account's re-key let through (0060, 0070).
create trigger team_writable_insert after insert on artifact referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_update after update on artifact referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_delete after delete on artifact referencing old table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_rekeyed before update on artifact for each row
  when (coalesce(current_setting('kj.rekey', true), '') <> '') execute function kj_team_rekeyed();

alter table artifact enable row level security;
alter table artifact_version enable row level security;
create policy system_all on artifact for all to kj_system using (true) with check (true);
create policy system_all on artifact_version for all to kj_system using (true) with check (true);
grant select, insert, update, delete on artifact, artifact_version to kj_system;

-- The installation's own settings, set by its admins (konjir_admin_set_setting): each a JSON value
-- under a key a module of konnect's defines, with its default in the code. A key with no row has
-- its default. Who set one is in the audit log (setting.changed).
create table installation_setting (
  key     text primary key check (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  value   jsonb not null,
  set_at  timestamptz not null default now()
);

-- What artifacts and settings write to the audit log (AUDIT_ACTIONS in @konjir/types).
alter table audit_event drop constraint audit_event_action_check;
alter table audit_event add constraint audit_event_action_check check (action in
  ('grant.set', 'grant.removed', 'member.set', 'member.removed',
   'team_member.added', 'team_member.removed', 'outbox.retried',
   'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
   'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
   'host.ended', 'team.erased', 'push_device.unregistered', 'account.deleted', 'web_push.unregistered',
   'artifact.made', 'artifact.version_added', 'artifact.edit_changed', 'artifact.deleted', 'artifact.published', 'artifact.unpublished',
   'setting.changed'));
