-- Migration 0065: a layer for each team over a person's instructions, profiles and memory (Lee,
-- 2026-12-11; docs/plans/konnect-links-search-layers.md, "A layer per team for instructions, profiles and memory").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- What 0062 keeps is the person's own, the same in every team: it is the base. Each team the person
-- is in may now have a layer of theirs over it, as a subclass has over its base class, and as nested
-- CLAUDE.md and AGENTS.md files are read: every layer that applies is read, the base first, then the
-- team's; nothing is replaced, and where the two disagree, the team's wins. An agent in a team gets:
--
--   instructions   the base's, then the team's layer's, under a heading naming the team
--   a profile      the base's fields, with each field the team's layer sets over them, field by
--                  field; a team's layer may also have a profile the base hasn't
--   memory         both indexes as one: a note of the team's layer hides the base's of the same
--                  name at the same scope
--
-- Each of the four tables gains:
--
--   layer      '' for the base, else the kolab whose layer the row is in. It is the key's own
--              column, so that a version's foreign key to its profile or note keeps its on update
--              cascade, which no generated column takes.
--   kolab_id   that kolab, or null for the base: generated from layer, and referencing kolab on
--              delete cascade, so erasing a kolab removes its layer, history and all. Archiving
--              keeps it, and so does leaving the team: it is there again if the person comes back.
--
-- agent_profile also gains `sets`, the fields a team's layer sets, which are the ones it puts over
-- the base's: null for the base, which sets them all. A field a team's layer doesn't set holds its
-- empty value. The person's own instructions (the empty name) are words alone in every layer.
--
-- The keys become (owner, layer, name) for a profile and (owner, layer, profile, name) for a note,
-- and a version's adds its number. One person's lock, their hourly budget, their history and the
-- clearing away of what they removed stay theirs across all of their layers (in the engine).
--
-- No row changes: every row there now is the base's, so it needs no preflight.

alter table agent_profile_version drop constraint agent_profile_version_owner_name_fkey;
alter table agent_note_version drop constraint agent_note_version_owner_profile_name_fkey;

alter table agent_profile
  add column layer text not null default '',
  add column kolab_id text generated always as (nullif(layer, '')) stored references kolab(id) on delete cascade,
  add column sets text[] constraint agent_profile_sets_check
    check (sets <@ array['purpose', 'instructions', 'act_for', 'directed_by', 'wake_on', 'permissions', 'schedules']::text[]),   -- ProfileContent's fields in @konjir/engine
  -- The base sets every field; a team's layer, those it names.
  add constraint agent_profile_sets_layer check ((layer = '') = (sets is null)),
  -- The person's own instructions are words alone in a team's layer too.
  add constraint agent_profile_own_sets check (name <> '' or sets is null or sets <@ array['instructions']::text[]);
alter table agent_profile drop constraint agent_profile_pkey;
alter table agent_profile add primary key (owner, layer, name);

alter table agent_profile_version
  add column layer text not null default '',
  add column kolab_id text generated always as (nullif(layer, '')) stored references kolab(id) on delete cascade;
alter table agent_profile_version drop constraint agent_profile_version_pkey;
alter table agent_profile_version add primary key (owner, layer, name, version);
alter table agent_profile_version add foreign key (owner, layer, name) references agent_profile(owner, layer, name) on update cascade on delete cascade;

alter table agent_note
  add column layer text not null default '',
  add column kolab_id text generated always as (nullif(layer, '')) stored references kolab(id) on delete cascade;
alter table agent_note drop constraint agent_note_pkey;
alter table agent_note add primary key (owner, layer, profile, name);

alter table agent_note_version
  add column layer text not null default '',
  add column kolab_id text generated always as (nullif(layer, '')) stored references kolab(id) on delete cascade;
alter table agent_note_version drop constraint agent_note_version_pkey;
alter table agent_note_version add primary key (owner, layer, profile, name, version);
alter table agent_note_version add foreign key (owner, layer, profile, name) references agent_note(owner, layer, profile, name) on update cascade on delete cascade;

-- What erasing a kolab finds of its layers.
create index agent_profile_kolab on agent_profile(kolab_id) where kolab_id is not null;
create index agent_profile_version_kolab on agent_profile_version(kolab_id) where kolab_id is not null;
create index agent_note_kolab on agent_note(kolab_id) where kolab_id is not null;
create index agent_note_version_kolab on agent_note_version(kolab_id) where kolab_id is not null;
