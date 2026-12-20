-- Migration 0074: uploads, files attached to a message (docs/plans/konnect-uploads.md; Lee,
-- 2026-12-17). Never edit this file once released: change the schema in a new migration
-- (README.md, "Changing the schema").
--
-- An upload is one file, kept as it was sent, attached to one message in a conversation: a channel
-- or a direct conversation between two members, as an artifact's (0073). Its bytes are kept apart
-- from the database, in the installation's store (the artifacts' bucket, or a folder in
-- development), under its storage_key; the database keeps what it is, who sent it and where.
-- konnect's uploads module (libs/uploads) reads and writes these tables; the engine erases them with
-- their team (ERASED_WITH_TEAM) and re-keys their actors with a deleted account, as it does every
-- team's data.
--
-- An upload is pending (message_id null) from its bytes' arrival until the message it goes with is
-- sent; one never sent is swept after a day. Deleted, its bytes go and its row stays, so the
-- message says "File deleted". Its row deleted, by whatever deletes it (the sweep, a team erased),
-- queues its stored object in upload_purge, from which the module's sweep removes it from the
-- store: nothing in the store is ever left without a row that leads to it.

create table upload (
  id            text primary key,
  team_id       text not null references team(id),
  -- Its conversation: a channel, or a direct conversation between two members (in order, dm_a <
  -- dm_b, until a deleted account's re-key renames one), never both.
  channel_id    text references channel(id),
  dm_a          text references actor(id) on update cascade,
  dm_b          text references actor(id) on update cascade,
  uploaded_by   text not null references actor(id) on update cascade,
  file_name     text not null check (length(file_name) between 1 and 200),
  content_type  text not null check (length(content_type) between 3 and 200),
  bytes         bigint not null check (bytes >= 0),
  storage_key   text not null unique,
  -- The message it was sent with: null while it is pending.
  message_id    text,
  made_at       timestamptz not null default now(),
  sent_at       timestamptz,
  deleted_at    timestamptz,
  deleted_by    text references actor(id) on update cascade,
  -- Its bytes are gone from the store's queue (the sweep): the row stays so its message says so.
  purged_at     timestamptz,
  constraint upload_conversation check (
    (channel_id is not null and dm_a is null and dm_b is null)
    or (channel_id is null and dm_a is not null and dm_b is not null)),
  constraint upload_sent check ((message_id is null) = (sent_at is null)),
  constraint upload_deleted check ((deleted_at is null) = (deleted_by is null))
);

create index upload_team on upload (team_id, id desc);
create index upload_message on upload (message_id) where message_id is not null;
create index upload_pending on upload (made_at) where message_id is null;
create index upload_unpurged on upload (deleted_at) where deleted_at is not null and purged_at is null;
create index upload_channel on upload (channel_id) where channel_id is not null;
create index upload_uploaded_by on upload (uploaded_by);
create index upload_dm_a on upload (dm_a) where dm_a is not null;
create index upload_dm_b on upload (dm_b) where dm_b is not null;
create index upload_deleted_by on upload (deleted_by) where deleted_by is not null;

-- Stored objects whose rows are gone, or whose bytes were deleted, for the sweep to remove from the store.
create table upload_purge (
  storage_key text primary key,
  queued_at   timestamptz not null default now()
);

create function kj_upload_gone() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if old.purged_at is null then
    insert into public.upload_purge(storage_key) values (old.storage_key) on conflict do nothing;
  end if;
  return old;
end
$$;
revoke execute on function kj_upload_gone() from public;
create trigger upload_gone after delete on upload for each row execute function kj_upload_gone();

-- A team's data: refused while the team is archived, a deleted account's re-key let through (0060, 0070).
create trigger team_writable_insert after insert on upload referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_update after update on upload referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_delete after delete on upload referencing old table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_rekeyed before update on upload for each row
  when (coalesce(current_setting('kj.rekey', true), '') <> '') execute function kj_team_rekeyed();

alter table upload enable row level security;
create policy system_all on upload for all to kj_system using (true) with check (true);
grant select, insert, update, delete on upload to kj_system;

-- What uploads write to the audit log (AUDIT_ACTIONS in @konjir/types).
alter table audit_event drop constraint audit_event_action_check;
alter table audit_event add constraint audit_event_action_check check (action in
  ('grant.set', 'grant.removed', 'member.set', 'member.removed',
   'team_member.added', 'team_member.removed', 'outbox.retried',
   'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
   'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
   'host.ended', 'team.erased', 'push_device.unregistered', 'account.deleted', 'web_push.unregistered',
   'artifact.made', 'artifact.version_added', 'artifact.edit_changed', 'artifact.deleted', 'artifact.published', 'artifact.unpublished',
   'setting.changed',
   'upload.sent', 'upload.deleted'));
