// konnect's store of a person's instructions, agent profiles and memory (migration 0062;
// docs/plans/konnect-feature-gaps.md), and their layer for each team over it (migration 0065;
// docs/plans/konnect-links-search-layers.md). It stands apart from the rest of the server's tools, so it
// moves with konnect's server when that has a home of its own, and its words say konnect and
// "your team", never the server's name.
import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect } from '@konjir/engine';
import {
  ACT_FOR, CONFIG_CHANGES_AT_ONCE, CONFIG_LAYERS, PROFILE_FIELDS, CONFIG_REMOVED_KEPT_DAYS, MAX_CONFIG_VERSIONS, MAX_CONFIG_WRITES_PER_HOUR, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_NOTES_PER_SCOPE,
  MAX_PERMISSION_RULES, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE, MAX_PROFILES, MAX_SCHEDULE_WORDS, MAX_SCHEDULES, MIN_SCHEDULE_EVERY_S, PERMISSION_LEVELS,
} from '@konjir/types';
import { args } from './args.js';
import { asAgent } from './results.js';
import { KONNECT } from './tokens.js';

const WHOSE = 'For a person, or an agent of theirs, and always that person\'s own: nobody else reads or writes it, whoever they are in a team, and an organization\'s agent has none.';
/** The two layers, said once for the verbs that read them merged. */
const LAYERS = 'It has two layers: the base, the person\'s own in every team, and their layer for this team, read over the base: the base\'s instructions then the team\'s, each profile field the team\'s layer sets over the base\'s, and the notes of both, a team\'s note hiding the base\'s of its name. Where they disagree, the team\'s wins.';
const readLayer = z.enum(CONFIG_LAYERS).optional().describe('One layer alone: base, the person\'s own in every team, or team, theirs in this team. Left out, both, merged as an agent in this team is given them, each field and note saying which layer it came from (from: base, or the team)');
const profileName = z.string().describe('The profile\'s name: 1 to 24 lowercase letters, digits and \'-\', as an agent\'s label');
const scope = z.string().optional().describe('The profile whose memory it is, by name. Left out, the person\'s own memory, which every agent of theirs reads');
const noteName = z.string().describe('The note\'s name: 1 to 40 lowercase letters, digits and \'-\'');
const versionRead = z.number().int().optional().describe('The version you read. Left out, or 0, for what doesn\'t exist yet. A write over a newer version is refused');

const readAgentConfig = args({ profile: profileName.optional().describe('A profile to read with it, by name. Left out, none'), layer: readLayer });
const listProfiles = args({ layer: readLayer });
const setProfile = args({
  name: z.string().describe('The profile\'s name: 1 to 24 lowercase letters, digits and \'-\', as an agent\'s label. The empty string is the person\'s own instructions, which every agent of theirs reads, and takes instructions alone'),
  version: versionRead,
  layer: z.enum(CONFIG_LAYERS).optional().describe('Where it is written: base (left out), the person\'s own in every team, or team, their layer for this team, whose fields named are set over the base\'s. version is that layer\'s'),
  use_base: z.array(z.enum(PROFILE_FIELDS)).optional().describe('With layer team: fields this team\'s layer leaves to the base again'),
  purpose: z.string().optional().describe(`One line saying what the profile is for, at most ${MAX_PROFILE_PURPOSE} characters`),
  instructions: z.string().optional().describe(`What an agent that runs with it is told, at most ${MAX_PROFILE_INSTRUCTIONS.toLocaleString('en-US')} characters`),
  act_for: z.enum(ACT_FOR).nullable().optional().describe('Whose messages its agent carries out: nobody\'s, its person\'s (me) or any teammate\'s (team); null leaves it to where the agent starts. The person\'s alone to set, never an agent\'s'),
  directed_by: z.array(z.string()).optional().describe(`The person's other agents, by label, whose messages its agent also carries out, at most ${MAX_PROFILE_LIST}. The person's alone to set`),
  wake_on: z.array(z.string()).optional().describe(`The channels whose every message wakes its agent, by name, at most ${MAX_PROFILE_LIST}`),
  permissions: z.object({
    level: z.enum(PERMISSION_LEVELS).describe('ask: konnect\'s own tools alone. edits: also edits in its folder. tools: also the tools allow names. all: everything'),
    allow: z.array(z.string()).optional().describe(`For the level tools: the harness's own allow rules, at most ${MAX_PERMISSION_RULES}`),
  }).nullable().optional().describe('How far its agent goes unasked, which the machine it runs on may cap; null leaves it to where the agent starts. The person\'s alone to set'),  schedules: z.array(z.object({
    name: z.string().describe('Its name in the profile: 1 to 40 lowercase letters, digits and \'-\''),
    cron: z.string().optional().describe('Five fields of numbers: minute, hour, day of the month, month, day of the week ("0 9 * * 1" is nine on Mondays), firing five minutes apart at least. With tz'),
    tz: z.string().optional().describe('The time zone cron is read in, such as Europe/Paris or UTC. Needed with cron'),
    every: z.string().optional().describe('Instead of cron: a count of minutes, hours or days, as 30m, 2h or 1d; five minutes at least, 365 days at most'),
    while_idle: z.boolean().optional().describe('With every: the heartbeat, which fires only while the agent has nothing to do'),
    words: z.string().describe(`What the agent does when it fires, at most ${MAX_SCHEDULE_WORDS.toLocaleString('en-US')} characters of plain text`),
  })).optional().describe(`A profile's schedules, the whole list: what is left out is removed. At most ${MAX_SCHEDULES}, each with one time, cron (with tz) or every. Every firing is a turn the person pays their model for. Not for the person's own instructions`),
});
const ranSchedule = args({ profile: profileName, name: z.string().describe('The schedule\'s name in that profile'), layer: z.enum(CONFIG_LAYERS).optional().describe('The layer whose schedule fired. Left out, the one whose schedules an agent here runs with: the team\'s when its layer sets them, else the base\'s') });
const removeProfile = args({ name: profileName, layer: z.enum(CONFIG_LAYERS).optional().describe('base (left out), or team: your layer for this team, after which the base\'s is what agents here run with') });
const listNotes = args({ profile: scope, layer: readLayer });
const readNote = args({ name: noteName, profile: scope, layer: readLayer });
const writeLayer = z.enum(CONFIG_LAYERS).optional().describe('Where it is written: base, the person\'s own in every team, or team, theirs in this team alone. Left out, the layer the note is in (the team\'s when both have it); for a new note, the team\'s when an agent writes it, so nothing an agent learns in one team reaches another unless its person moves it, and the base when the person does. version is that layer\'s');
const writeNote = args({
  name: noteName, profile: scope, version: versionRead, layer: writeLayer,
  summary: z.string().describe(`One line saying what the note holds, at most ${MAX_NOTE_SUMMARY} characters: all an agent sees of it until it reads it`),
  text: z.string().describe(`The note, whole, in markdown, at most ${MAX_NOTE_TEXT.toLocaleString('en-US')} characters`),
});
const removeNote = args({ name: noteName, profile: scope, layer: z.enum(CONFIG_LAYERS).optional().describe('The layer to remove it from. Left out, the one it is read from: the team\'s when both have it, after which the base\'s of its name is read again') });
const target = {
  profile: z.string().optional().describe('A profile, by name; the empty string for the person\'s own instructions. With note, the profile whose memory the note is in (left out, the person\'s own)'),
  note: z.string().optional().describe('A note, by name'),
  layer: z.enum(CONFIG_LAYERS).optional().describe('The layer it is in: base or team. Left out, the base for a profile, and for a note the team\'s layer when it has that note'),
};
const listConfigVersions = args({ ...target, version: z.number().int().optional().describe('One version alone, with what it held') });
const revertConfig = args({ ...target, version: z.number().int().describe('The version to put back, as konjir_list_config_versions numbers them') });

/**
 * The tools that read and write a person's instructions, profiles and memory. Each is for the
 * session's own person, or an agent of theirs, and reaches only that person's (Konnect.configSession).
 * A write spends the config budget, never the message budget.
 */
@Injectable()
export class AgentConfigTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  @McpTool({
    name: 'konjir_read_agent_config',
    description: `What an agent of a person's is told and remembers, as konnect keeps it: the person's own instructions, which every agent of theirs reads; one profile, whole, when profile names one they have (null otherwise); and the memory index, the person's own notes and then the profile's, each by name with its one line and never its text (konjir_read_note reads one). ${WHOSE} ${LAYERS} Returns { owner, team, instructions: { text, version }, team_instructions: { text, version }, profile, notes }: instructions are the base's and team_instructions this team's layer's, which an agent is given after them; each version is 0 until first written, and is what a write then names. Merged, a profile says where each field came from (from) and gives both layers' versions (version, the base's; team_version, the team's), and each note its layer (from). A profile's schedules come with it, each with when it last fired (last_run) once it has.`,
    schema: readAgentConfig,
    annotations: { readOnlyHint: true },
  })
  readAgentConfig({ profile, layer }: z.infer<typeof readAgentConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readAgentConfig(s, profile, layer));
  }

  @McpTool({
    name: 'konjir_list_profiles',
    description: `The person's profiles, by name: each says how an agent that runs with it behaves (konnect agent run --profile <name>). Each comes without its instructions, which konjir_read_agent_config gives for one, but with their length (instructions_chars) and how many notes and schedules it keeps. ${WHOSE} ${LAYERS} Returns { profiles: [{ name, purpose, act_for, directed_by, wake_on, permissions, version, updated_by, updated_at, instructions_chars, notes, schedules }] }, merged with from and team_version, or one layer's, the team's with sets, the fields it sets.`,
    schema: listProfiles,
    annotations: { readOnlyHint: true },
  })
  listProfiles({ layer }: z.infer<typeof listProfiles>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listProfiles(s, layer));
  }

  @McpTool({
    name: 'konjir_set_profile',
    description: `Write a profile of the person's, or, with the empty name, their own instructions. Only what you name changes, and version is the one you read (left out for what doesn't exist yet): a write over a newer version is refused, saying which is there now, so read again and write what you mean. It is written in the base, the person's own in every team, unless layer is team: then in their layer for this team, where each field named is set over the base's, and use_base leaves fields to the base again. A profile only this team's layer has is written there: one that names no layer is refused rather than make it in every team, and layer base makes one there on purpose. An agent never makes again, in either layer, a profile its person removed. A write that changes nothing writes nothing (changed is false). Every write is kept as a version with who wrote it, which the person reads and puts back (konjir_list_config_versions, konjir_revert_config). ${WHOSE} An agent writes words, what wakes it, its schedules and memory freely, and never what widens whom it obeys or what it does unasked: act_for, directed_by and permissions are the person's alone. A person keeps at most ${MAX_PROFILES} profiles. Writes to instructions, profiles and memory, by a person and their agents together, are at most ${MAX_CONFIG_WRITES_PER_HOUR} an hour. Returns { profile, changed }.`,
    schema: setProfile,
  })
  setProfile({ name, version, layer, use_base, ...changes }: z.infer<typeof setProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.setProfile(s, name, changes, version, layer, use_base));
  }

  @McpTool({
    name: 'konjir_ran_schedule',
    description: `Say that a schedule of a profile fired now: what the person sees as its last run. It writes no version and tells nobody, and one schedule's is taken at most once every ${Math.round(MIN_SCHEDULE_EVERY_S / 120)} minutes or so. ${WHOSE} Returns { last_run }.`,
    schema: ranSchedule,
  })
  ranSchedule({ profile, name, layer }: z.infer<typeof ranSchedule>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.ranSchedule(s, profile, name, layer));
  }

  @McpTool({
    name: 'konjir_remove_profile',
    description: `For a person's own session, never an agent's: remove a profile of yours, from the base or (layer team) from your layer for this team, after which agents here run with the base's. No agent started after runs with it in that layer, and its notes there go with it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so konjir_revert_config puts it and its notes back. Your own instructions are not removed: set them to nothing. Returns { removed }: false when you had no such profile.`,
    schema: removeProfile,
    annotations: { idempotentHint: true },
  })
  removeProfile({ name, layer }: z.infer<typeof removeProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeProfile(s, name, layer));
  }

  @McpTool({
    name: 'konjir_list_notes',
    description: `The memory index at one scope: the person's own notes, or one profile's, each by name with its one line (summary), never its text. ${WHOSE} ${LAYERS} Returns { notes: [{ profile, name, summary, version, updated_by, updated_at, from }] }: from is the layer the note is in, base or the team.`,
    schema: listNotes,
    annotations: { readOnlyHint: true },
  })
  listNotes({ profile, layer }: z.infer<typeof listNotes>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listNotes(s, profile, layer));
  }

  @McpTool({
    name: 'konjir_read_note',
    description: `One note of memory, whole: the team's layer's when both layers have one of its name, unless layer names one. ${WHOSE} Returns { note: { profile, name, summary, text, version, updated_by, updated_at, from } }.`,
    schema: readNote,
    annotations: { readOnlyHint: true },
  })
  readNote({ name, profile, layer }: z.infer<typeof readNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readNote(s, name, profile, layer));
  }

  @McpTool({
    name: 'konjir_write_note',
    description: `Write a note of memory, whole, at the person's own scope or one profile's: something worth keeping across sessions and machines. summary is its one line in the index, all an agent sees until it reads the note. version is the one you read (left out for a new note): a write over a newer version is refused, so two agents of one profile don't write over each other. A note is written in the layer it is in; a new one in the team's layer when an agent writes it, unless layer is base, and in the base when the person does. A write that changes nothing writes nothing. ${WHOSE} A scope keeps at most ${MAX_NOTES_PER_SCOPE} notes in each layer. Every write is kept as a version the person reads and puts back, the newest ${MAX_CONFIG_VERSIONS} of each. It spends the same budget as konjir_set_profile. Returns { note, changed }, without the text.`,
    schema: writeNote,
  })
  writeNote(input: z.infer<typeof writeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.writeNote(s, input));
  }

  @McpTool({
    name: 'konjir_remove_note',
    description: `Remove a note of memory, from the layer it is read from unless layer names one. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so its person puts it back (konjir_revert_config). ${WHOSE} Returns { removed }: false when there was no such note.`,
    schema: removeNote,
    annotations: { idempotentHint: true },
  })
  removeNote({ name, profile, layer }: z.infer<typeof removeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeNote(s, name, profile, layer));
  }

  @McpTool({
    name: 'konjir_list_config_versions',
    description: `The history of a person's instructions, profiles and memory, in the base and in their layer for this team, newest first: each write with its layer (from), who made it (written_by, and by_agent when an agent of theirs did), when, the version it put back if it was a revert (reverted_from), and removed when it was a removal. Naming nothing, their latest ${CONFIG_CHANGES_AT_ONCE} writes across all of it. Naming a profile (the empty string for their own instructions), or a note, its kept versions in one layer. With version too, that one alone, with what it held (content). ${WHOSE} Returns { versions }.`,
    schema: listConfigVersions,
    annotations: { readOnlyHint: true },
  })
  listConfigVersions(input: z.infer<typeof listConfigVersions>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listConfigVersions(s, input));
  }

  @McpTool({
    name: 'konjir_revert_config',
    description: 'For a person\'s own session, never an agent\'s: put a version of a profile, of your own instructions (the empty profile name) or of a note back, in the layer it was written in. What it held is written again as a new version, which names the one it put back; one that was removed comes back, a profile with its notes. A version that is itself a removal is not put back. Returns { profile } or { note }.',
    schema: revertConfig,
  })
  revertConfig(input: z.infer<typeof revertConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.revertConfig(s, input));
  }
}
