-- Migration 0083: a profile's reminder.
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing
-- the schema").
--
-- An agent is given its instructions once, as it starts, and in a long session a few hundred words
-- from the start weigh little against what was said since. A reminder is the few rules of a
-- profile that matter most, which konnect repeats in every notice that wakes its agent, whatever
-- harness it runs in:
--
--   reminder  the text: empty for none, which is what every profile has until one is written; at
--             most 600 characters (MAX_PROFILE_REMINDER in @konjir/types), since an agent reads it
--             at every wake
--
-- The person's own instructions, the row with the empty name, hold none: the engine refuses it, as
-- it does every field but instructions there.
--
-- It adds one column with a default and changes no row's meaning. The release before it neither
-- reads nor writes the column: a profile it writes keeps the reminder it had.

alter table agent_profile
  add column reminder text not null default '' constraint agent_profile_reminder_check check (char_length(reminder) <= 600);
