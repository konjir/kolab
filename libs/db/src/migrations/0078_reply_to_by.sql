-- Migration 0078: whose message a channel message answers, kept on it (docs/plans/konnect-activity-grid.md;
-- Lee, 2026-12-17). Never edit this file once released: change the schema in a new migration
-- (README.md, "Changing the schema").
--
-- A person's Activity (konjir_list_activity) has a row for each channel message that answers one of
-- theirs. 0077 found those from the person's own messages (channel_message_by), then each one's
-- answers (channel_message_replies): every message they ever sent, read for each page. Now each
-- answer says whose message it answers, so Activity reads the answers to a person newest first from
-- one index range, as it reads their mentions (channel_mention_in, 0059).
--
--   channel_message.reply_to_by   the sender of the message reply_to names; null when it names
--                                 none. Set by the database as the message is inserted (trigger
--                                 channel_message_reply_to_by, whatever the insert gives), so it
--                                 always agrees with reply_to: a message's sender never changes but
--                                 by a deleted account's re-key (0060), which this column's foreign
--                                 key carries (on update cascade), as it carries sent_by's.
--
-- Messages are never edited (0050, 0052: kj_channel_fixed), so the messages that exist are given
-- theirs here, with channel_message's own triggers off for this one update, in this transaction,
-- as 0070 re-keys its rows: the column is new and no one has read it, and nothing else in a row
-- changes. Every value it writes is a sent_by of a row that exists, so its foreign key can't refuse
-- one, and nothing else it adds can refuse a database: it needs no preflight. It takes channel_message's
-- lock for the update, as long as one pass over its replies takes.

alter table channel_message add column reply_to_by text references actor(id) on update cascade;

alter table channel_message disable trigger user;
update channel_message m set reply_to_by = p.sent_by from channel_message p where p.id = m.reply_to and m.reply_to is not null;
alter table channel_message enable trigger user;

-- Answers to one member in a team, newest first (Activity's reply arm); also what a re-key's cascade looks up.
create index channel_message_replies_to on channel_message(reply_to_by, team_id, id) where reply_to_by is not null;

create function kj_channel_message_reply_to_by() returns trigger
language plpgsql as $$
begin
  new.reply_to_by := case when new.reply_to is null then null
    else (select p.sent_by from public.channel_message p where p.id = new.reply_to) end;
  return new;
end
$$;
revoke execute on function kj_channel_message_reply_to_by() from public;
create trigger channel_message_reply_to_by before insert on channel_message for each row execute function kj_channel_message_reply_to_by();
