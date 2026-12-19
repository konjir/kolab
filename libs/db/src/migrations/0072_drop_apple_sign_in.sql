-- Migration 0072: no Sign in with Apple (Lee, 2026-12-13: "drop the apple sign-in feature").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- konnect signs people in with GitHub alone. What only Sign in with Apple used goes:
--
--   identity rows of provider 'apple'   deleted: konnect no longer reads them, and no sign-in can
--                                       find them. The people they named stay, with everything
--                                       of theirs; one who had no other identity can't sign in
--                                       again (a session they hold lasts until it ends).
--   oauth_request.pending_subject       dropped (with oauth_request_pending_or_person, 0061): a
--                                       first Apple sign-in waited there for its person to choose
--                                       a username, which only an account with no username needed.
--
-- A sign-in begun with Apple and not finished expires as any does; Apple's callback is refused.

delete from identity where provider = 'apple';

alter table oauth_request
  drop constraint oauth_request_pending_or_person,
  drop column pending_subject;
