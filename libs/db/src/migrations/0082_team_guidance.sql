-- Migration 0082: a team's guidance (docs/plans/konnect-control-board.md, step 5; Lee, 2026-12-19).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing
-- the schema").
--
-- The guidance is one text a team, told to every agent in it, whoever owns the agent: the second
-- part of an agent's prompt, after konnect's own and before its owner's instructions. The team's
-- owner writes it, as they set agent_reply_cap, and it is kept where that is, on team_chat:
--
--   guidance          the text: empty until it is first written, and again once it is cleared;
--                     at most 16,000 characters, as a person's instructions are
--                     (MAX_TEAM_GUIDANCE in @konjir/types)
--   guidance_version  counts its writes, from 0 for one never written: a write names the version
--                     it read, so one never lands over a text its writer hasn't seen
--   guidance_set_by   who wrote it last; null until it is first written. It follows a change of
--                     their id, as every column that names an actor does since 0060: deleting
--                     an account re-keys its actor, and a key that didn't follow would refuse it
--   guidance_set_at   when
--
-- No history is kept: the version, who and when. konnect reads and writes team_chat as kj_system,
-- which holds select, insert and update on it already (0052), and an archived team's row changes
-- no more (0052's triggers), so nothing is granted here.
--
-- It adds four columns, each with a default or null, and changes no row's meaning, so it can't
-- refuse a database and needs no preflight.

alter table team_chat
  add column guidance         text not null default '' constraint team_chat_guidance_check check (char_length(guidance) <= 16000),
  add column guidance_version int not null default 0 constraint team_chat_guidance_version_check check (guidance_version >= 0),
  add column guidance_set_by  text references actor(id) on update cascade,
  add column guidance_set_at  timestamptz,
  add constraint team_chat_guidance_set check ((guidance_version = 0) = (guidance_set_by is null) and (guidance_set_by is null) = (guidance_set_at is null));
