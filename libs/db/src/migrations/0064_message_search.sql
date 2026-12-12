-- Migration 0064: indexes for searching a member's messages by their words (Lee, 2026-12-11;
-- docs/plans/konnect-links-search-layers.md, "Search").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- konjir_search_messages finds the messages a member can read whose words match a query, with
-- Postgres's own full-text search: websearch_to_tsquery('simple', …) against each body's
-- to_tsvector('simple', body). 'simple' only lowercases, with no stemming and no stop words, so a
-- search finds the words as written, in any language, and needs no extension: RDS and PGlite both
-- have it. The indexes below are on that expression, which the engine's query names exactly, so a
-- search reads the matching messages from the index, not every message of the kolab.
--
--   message_body_search          direct messages (0050), by the words of their body
--   channel_message_body_search  channel messages (0052), by the words of their body
--   channel_message_kolab        channel messages by kolab, newest last
--
-- A search reads a few thousand matches from the words' index at most. Words common enough to
-- match more are found sooner by walking the messages newest first: a kolab's channel messages by
-- the last index, as direct messages already are by message_by and message_to (0050).
--
-- Both tables are append-only (message_fixed, channel_message_fixed), so an index is all a search
-- needs: no column to keep in step. Building them holds writes to the two tables while it runs,
-- once, as any index made in the runner's transaction does.
--
-- Three new indexes. No row or table changes, so it needs no preflight.

create index message_body_search on message using gin (to_tsvector('simple', body));
create index channel_message_body_search on channel_message using gin (to_tsvector('simple', body));
create index channel_message_kolab on channel_message(kolab_id, id);
