-- Migration 0076: deleting a channel, and clearing a direct conversation for one of its two
-- (docs/plans/konnect-channel-and-chat-removal.md; Lee, 2026-12-17). Never edit this file once
-- released: change the schema in a new migration (README.md, "Changing the schema").
--
-- Deleting a channel. A team's owner deletes any channel but `general`; its maker (or the maker's
-- owner, for an agent's) deletes one nobody else has written in. Deleted, a channel is gone for
-- everyone at once (every read of channels adds `deleted_at is null`), its name kept, until it is
-- purged: after a week (purge_after), or at once when its maker deletes one nobody else wrote in,
-- or when an owner says Delete now. Until then an owner restores it, whole.
--
--   channel.deleted_at, deleted_by, purge_after   set together, cleared together on a restore
--
-- Purging a channel removes its rows for good: its messages, mentions, read positions and follows,
-- then the channel. Those rows are never edited or removed (0050, 0052), but for a team erased
-- (kj_erasing, 0056). A channel purged is the one other exception: in the transaction that purges
-- channel C, konnect's own login (never a session's role) sets kj.erasing_channel to C, and C's rows
-- alone may then be deleted (kj_channel_erasing). Before them, each module of konnect's deletes its
-- own rows of C in the same transaction (the server's channel-purge hooks: artifacts, uploads),
-- whose deletes queue their stored bytes for the modules' sweeps (artifact_purge, upload_purge). A
-- row of anything else that still names C fails the purge on its foreign key, and it rolls back.
--
-- Clearing a conversation. A person clears their direct conversation with an agent: below the mark,
-- they no longer see it, in any list, count or search. Nothing is deleted, and the other side sees
-- everything as before; with `agent_too`, for their own agent, the agent's view of it is cleared too.
--
--   dm_clear   one row per member and conversation: actor_id no longer sees the messages between
--              them and other_id with ids up to before_id (the newest when they cleared it).
--              Clearing again moves it. Its actors re-keyed with a deleted account (on update
--              cascade) and erased with the team (ERASED_WITH_TEAM).
--
-- The audit log says each: channel.deleted, channel.restored, channel.purged (with how many
-- messages, files and artifacts went, never what they said) and conversation.cleared (who, with
-- whom, as its subject).
--
-- Three nullable columns on channel, a new table and replaced trigger functions that refuse less
-- than before. No row changes, and nothing it adds can refuse a database, so it needs no preflight.

alter table channel
  add column deleted_at  timestamptz,
  add column deleted_by  text references actor(id) on update cascade,
  add column purge_after timestamptz,
  add constraint channel_deleted check ((deleted_at is null) = (deleted_by is null) and (deleted_at is null) = (purge_after is null)),
  add constraint channel_general_kept check (deleted_at is null or name <> 'general');
create index channel_deleted_by on channel (deleted_by) where deleted_by is not null;
-- The sweep's: deleted channels by when they are purged; and a team's deleted channels, which every
-- read of its channels' messages leaves out.
create index channel_purge_after on channel (purge_after) where deleted_at is not null;
create index channel_deleted on channel (team_id) where deleted_at is not null;
grant update (deleted_at, deleted_by, purge_after) on channel to kj_system;

create function kj_channel_erasing(p_channel text) returns boolean
language sql stable as $$
  select p_channel is not null and coalesce(current_setting('kj.erasing_channel', true), '') = p_channel and current_setting('role') = 'none'
$$;

-- As 0070 made it, and a delete of the rows of the channel being purged let through.
create or replace function kj_channel_fixed() returns trigger
language plpgsql as $$
declare
  r jsonb;
begin
  if tg_op = 'UPDATE' then
    if public.kj_rekey_only(tg_table_name, to_jsonb(old), to_jsonb(new)) then return new; end if;
  end if;
  if tg_op = 'DELETE' then
    if public.kj_erasing(old.team_id) then return old; end if;
    r := to_jsonb(old);
    if public.kj_channel_erasing(case when tg_table_name = 'channel' then r ->> 'id' else r ->> 'channel_id' end) then return old; end if;
  end if;
  raise exception '%: a channel, its messages and their mentions are never edited or removed', tg_table_name using errcode = 'check_violation';
end
$$;

create table dm_clear (
  team_id    text not null references team(id),
  actor_id   text not null references actor(id) on update cascade,
  other_id   text not null references actor(id) on update cascade,
  before_id  text not null,                                  -- the newest message between them when it was cleared
  cleared_at timestamptz not null default clock_timestamp(),
  primary key (team_id, actor_id, other_id),
  constraint dm_clear_not_self check (actor_id <> other_id)
);
create index dm_clear_actor on dm_clear (actor_id);
create index dm_clear_other on dm_clear (other_id);

-- A team's data: refused while the team is archived, a deleted account's re-key let through (0060, 0070).
create trigger team_writable_insert after insert on dm_clear referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_update after update on dm_clear referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_delete after delete on dm_clear referencing old table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_rekeyed before update on dm_clear for each row
  when (coalesce(current_setting('kj.rekey', true), '') <> '') execute function kj_team_rekeyed();

alter table dm_clear enable row level security;
create policy system_all on dm_clear for all to kj_system using (true) with check (true);
grant select, insert, update on dm_clear to kj_system;

-- conversation.cleared names the member the conversation is with as its subject: re-keyed with their account.
create or replace function kj_audit_subject_is_actor(p_action text) returns boolean
language sql immutable as $$
  select p_action in ('grant.set', 'grant.removed', 'member.set', 'member.removed', 'team_member.added', 'team_member.removed',
                      'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'push_device.unregistered', 'host.ended',
                      'account.deleted', 'web_push.unregistered', 'conversation.cleared')
$$;

-- What deleting channels and clearing conversations write to the audit log (AUDIT_ACTIONS in @konjir/types).
alter table audit_event drop constraint audit_event_action_check;
alter table audit_event add constraint audit_event_action_check check (action in
  ('grant.set', 'grant.removed', 'member.set', 'member.removed',
   'team_member.added', 'team_member.removed', 'outbox.retried',
   'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
   'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
   'host.ended', 'team.erased', 'push_device.unregistered', 'account.deleted', 'web_push.unregistered',
   'artifact.made', 'artifact.version_added', 'artifact.edit_changed', 'artifact.deleted', 'artifact.published', 'artifact.unpublished',
   'setting.changed',
   'upload.sent', 'upload.deleted',
   'pin.added', 'pin.changed', 'pin.removed',
   'channel.deleted', 'channel.restored', 'channel.purged', 'conversation.cleared'));
