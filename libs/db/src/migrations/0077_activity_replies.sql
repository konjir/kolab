-- Migration 0077: the replies to a channel message, by index (docs/plans/konnect-activity-grid.md;
-- Lee, 2026-12-17). Never edit this file once released: change the schema in a new migration
-- (README.md, "Changing the schema").
--
-- A person's Activity (konjir_list_activity) has a row for each channel message that answers one of
-- theirs. Their own messages come from channel_message_by (0059); the answers to each, from this
-- index, as message_replies (0050) finds a direct message's. Only messages that answer one are in
-- it.
--
-- One new index. No row changes, so it can neither refuse a database nor change what is in one, and
-- needs no preflight.

create index channel_message_replies on channel_message(reply_to) where reply_to is not null;
