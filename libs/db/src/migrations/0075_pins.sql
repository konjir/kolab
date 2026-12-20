-- Migration 0075: pins, messages a conversation keeps in view (docs/plans/konnect-pins.md; Lee,
-- 2026-12-17). Never edit this file once released: change the schema in a new migration
-- (README.md, "Changing the schema").
--
-- A pin is one message, pinned in its own conversation: a channel, or a direct conversation
-- between two members, as an upload's (0074). It may have a label, and an end date (until), after
-- which it is no longer shown and the module's sweep deletes it. Unpinning deletes the row: the
-- audit log keeps who pinned, changed and unpinned what (pin.added, pin.changed, pin.removed).
-- konnect's pins module (libs/pins) reads and writes this table; the engine erases it with its team
-- (ERASED_WITH_TEAM) and re-keys its actors with a deleted account, as it does every team's data.
--
-- A pin goes with its channel and its message: its foreign keys to them cascade on delete, so
-- whatever removes a channel or a message removes its pins with it.
--
-- One new table and three more audit actions. No row that exists changes, so it can neither refuse a
-- database nor change what is in one, and needs no preflight.

create table pin (
  id                  text primary key,                 -- a ULID: pins sort by when they were pinned
  team_id             text not null references team(id),
  -- Its conversation: a channel, or a direct conversation between two members (in order, dm_a <
  -- dm_b, until a deleted account's re-key renames one), never both.
  channel_id          text,
  dm_a                text references actor(id) on update cascade,
  dm_b                text references actor(id) on update cascade,
  -- The message pinned: a channel's message with channel_id, a direct message with dm_a and dm_b.
  channel_message_id  text,
  dm_message_id       text,
  label               text constraint pin_label check (label is null or (length(label) between 1 and 80 and label !~ '[\r\n]')),
  pinned_by           text not null references actor(id) on update cascade,
  pinned_at           timestamptz not null default now(),
  -- Changed since it was pinned (its label or its end date), and by whom.
  changed_at          timestamptz,
  changed_by          text references actor(id) on update cascade,
  until               timestamptz,
  constraint pin_conversation check (
    (channel_id is not null and channel_message_id is not null and dm_a is null and dm_b is null and dm_message_id is null)
    or (channel_id is null and channel_message_id is null and dm_a is not null and dm_b is not null and dm_message_id is not null)),
  constraint pin_changed check ((changed_at is null) = (changed_by is null)),
  constraint pin_channel_fkey foreign key (channel_id, team_id) references channel(id, team_id) on delete cascade,
  constraint pin_channel_message_fkey foreign key (channel_message_id, channel_id) references channel_message(id, channel_id) on delete cascade,
  constraint pin_dm_message_fkey foreign key (dm_message_id, team_id) references message(id, team_id) on delete cascade,
  -- A message is pinned at most once: a message is in one conversation alone.
  constraint pin_channel_message_key unique (channel_message_id),
  constraint pin_dm_message_key unique (dm_message_id)
);

create index pin_team on pin (team_id, id desc);
create index pin_channel on pin (channel_id, id desc) where channel_id is not null;
create index pin_dm on pin (dm_a, dm_b, id desc) where dm_a is not null;
create index pin_dm_b on pin (dm_b) where dm_b is not null;
create index pin_until on pin (until) where until is not null;
create index pin_pinned_by on pin (pinned_by);
create index pin_changed_by on pin (changed_by) where changed_by is not null;

-- A team's data: refused while the team is archived, a deleted account's re-key let through (0060, 0070).
create trigger team_writable_insert after insert on pin referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_update after update on pin referencing new table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_writable_delete after delete on pin referencing old table as kj_rows
  for each statement execute function kj_team_writable();
create trigger team_rekeyed before update on pin for each row
  when (coalesce(current_setting('kj.rekey', true), '') <> '') execute function kj_team_rekeyed();

alter table pin enable row level security;
create policy system_all on pin for all to kj_system using (true) with check (true);
grant select, insert, update, delete on pin to kj_system;

-- What pins write to the audit log (AUDIT_ACTIONS in @konjir/types).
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
   'pin.added', 'pin.changed', 'pin.removed'));
