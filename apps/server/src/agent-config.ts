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
import { PersonOnly } from './person-only.js';

const WHOSE = 'A person\'s own, read and written by them and their agents alone; an organization\'s agent has none.';
/** The two layers, said once for the verbs that read them merged. */
const LAYERS = 'Two layers: the base, the person\'s in every team, and theirs for this team, read over it; where they disagree, the team\'s wins.';
const readLayer = z.enum(CONFIG_LAYERS).optional().describe('One layer alone, base or team; left out, both, merged');
const profileName = z.string().describe('The profile\'s name: 1 to 24 lowercase letters, digits and \'-\', as an agent\'s label');
const scope = z.string().optional().describe('The profile whose memory it is; left out, the person\'s own');
const noteName = z.string().describe('The note\'s name: 1 to 40 lowercase letters, digits and \'-\'');
const versionRead = z.number().int().optional().describe('The version you read; 0 or left out for a new one');

const readAgentConfig = args({ profile: profileName.optional().describe('A profile to read with it, by name. Left out, none'), layer: readLayer });
const listProfiles = args({ layer: readLayer });
const setProfile = args({
  name: z.string().describe('The profile\'s name; empty for the person\'s own instructions'),
  version: versionRead,
  layer: z.enum(CONFIG_LAYERS).optional().describe('Where it is written: base (left out) or team'),
  use_base: z.array(z.enum(PROFILE_FIELDS)).optional().describe('With layer team: fields this team\'s layer leaves to the base again'),
  purpose: z.string().optional().describe(`One line saying what the profile is for, at most ${MAX_PROFILE_PURPOSE} characters`),
  instructions: z.string().optional().describe(`What an agent that runs with it is told, at most ${MAX_PROFILE_INSTRUCTIONS.toLocaleString('en-US')} characters`),
  act_for: z.enum(ACT_FOR).nullable().optional().describe('Whose messages its agent carries out: nobody, me or team; null, where it starts decides'),
  directed_by: z.array(z.string()).optional().describe(`Their other agents whose messages it also carries out, by label, at most ${MAX_PROFILE_LIST}`),
  wake_on: z.array(z.string()).optional().describe(`The channels whose every message wakes its agent, by name, at most ${MAX_PROFILE_LIST}`),
  permissions: z.object({
    level: z.enum(PERMISSION_LEVELS).describe('ask, edits, tools (with allow) or all'),
    allow: z.array(z.string()).optional().describe(`For the level tools: the harness's own allow rules, at most ${MAX_PERMISSION_RULES}`),
  }).nullable().optional().describe('How far its agent goes unasked; null, where it starts decides'),  schedules: z.array(z.object({
    name: z.string().describe('Its name in the profile: 1 to 40 lowercase letters, digits and \'-\''),
    cron: z.string().optional().describe('Five fields: minute, hour, day, month, weekday ("0 9 * * 1"). With tz'),
    tz: z.string().optional().describe('The time zone cron is read in, such as Europe/Paris or UTC. Needed with cron'),
    every: z.string().optional().describe('Instead of cron: 30m, 2h or 1d, from 5 minutes to 365 days'),
    while_idle: z.boolean().optional().describe('With every: the heartbeat, which fires only while the agent has nothing to do'),
    words: z.string().describe(`What the agent does when it fires, at most ${MAX_SCHEDULE_WORDS.toLocaleString('en-US')} characters of plain text`),
  })).optional().describe(`The profile's schedules, the whole list, at most ${MAX_SCHEDULES}: each fires by cron (with tz) or every`),
});
const ranSchedule = args({ profile: profileName, name: z.string().describe('The schedule\'s name in that profile'), layer: z.enum(CONFIG_LAYERS).optional().describe('The layer whose schedule fired; left out, the one an agent here runs with') });
const removeProfile = args({ name: profileName, layer: z.enum(CONFIG_LAYERS).optional().describe('base (left out), or team: your layer for this team, after which the base\'s is what agents here run with') });
const listNotes = args({ profile: scope, layer: readLayer });
const readNote = args({ name: noteName, profile: scope, layer: readLayer });
const writeLayer = z.enum(CONFIG_LAYERS).optional().describe('Where it is written, base or team; left out, the layer the note is in');
const writeNote = args({
  name: noteName, profile: scope, version: versionRead, layer: writeLayer,
  summary: z.string().describe(`Its line in the index, at most ${MAX_NOTE_SUMMARY} characters`),
  text: z.string().describe(`The note, whole, in markdown, at most ${MAX_NOTE_TEXT.toLocaleString('en-US')} characters`),
});
const removeNote = args({ name: noteName, profile: scope, layer: z.enum(CONFIG_LAYERS).optional().describe('The layer to remove it from; left out, the one it is read from') });
const target = {
  profile: z.string().optional().describe('A profile, by name, the empty string for the person\'s instructions; with note, the note\'s profile'),
  note: z.string().optional().describe('A note, by name'),
  layer: z.enum(CONFIG_LAYERS).optional().describe('The layer it is in, base or team'),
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
    description: `What an agent of a person's is told and remembers: the person's own instructions, one profile when profile names one, and the memory index, each note by name with its one line (konjir_read_note reads one). Read it as a session starts; each part's version is what a write names. ${WHOSE} ${LAYERS}`,
    schema: readAgentConfig,
    annotations: { readOnlyHint: true },
  })
  readAgentConfig({ profile, layer }: z.infer<typeof readAgentConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readAgentConfig(s, profile, layer));
  }

  @McpTool({
    name: 'konjir_list_profiles',
    description: `The person's profiles, by name, each saying how an agent that runs with it behaves (konnect agent run --profile <name>), without its instructions (konjir_read_agent_config gives one whole). ${LAYERS}`,
    schema: listProfiles,
    annotations: { readOnlyHint: true },
  })
  listProfiles({ layer }: z.infer<typeof listProfiles>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listProfiles(s, layer));
  }

  @McpTool({
    name: 'konjir_set_profile',
    description: `Write a profile of the person's, or with the empty name their own instructions: only what you name changes. version is the one you read; a write over a newer one is refused, so read again. layer team writes this team's layer. act_for, directed_by and permissions are the person's alone. Each write is kept as a version. ${WHOSE} At most ${MAX_PROFILES} profiles, ${MAX_CONFIG_WRITES_PER_HOUR} writes an hour.`,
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
  @PersonOnly()
  removeProfile({ name, layer }: z.infer<typeof removeProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeProfile(s, name, layer));
  }

  @McpTool({
    name: 'konjir_list_notes',
    description: `The memory index at one scope, the person's own or a profile's: each note by name with its one line (konjir_read_note reads one). ${LAYERS}`,
    schema: listNotes,
    annotations: { readOnlyHint: true },
  })
  listNotes({ profile, layer }: z.infer<typeof listNotes>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listNotes(s, profile, layer));
  }

  @McpTool({
    name: 'konjir_read_note',
    description: `One note of memory, whole: the team's layer's when both layers have one of its name, unless layer names one.`,
    schema: readNote,
    annotations: { readOnlyHint: true },
  })
  readNote({ name, profile, layer }: z.infer<typeof readNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readNote(s, name, profile, layer));
  }

  @McpTool({
    name: 'konjir_write_note',
    description: `Write a note of memory, whole, at the person's own scope or a profile's: what is worth keeping across sessions and machines. summary is its line in the index. version is the one you read (left out for a new note); a write over a newer one is refused. An agent's new note goes in this team's layer unless layer is base. At most ${MAX_NOTES_PER_SCOPE} a scope in each layer.`,
    schema: writeNote,
  })
  writeNote(input: z.infer<typeof writeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.writeNote(s, input));
  }

  @McpTool({
    name: 'konjir_remove_note',
    description: `Remove a note of memory, from the layer it is read from unless layer names one. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so its person can put it back (konjir_revert_config). removed is false when there was no such note.`,
    schema: removeNote,
    annotations: { idempotentHint: true },
  })
  removeNote({ name, profile, layer }: z.infer<typeof removeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeNote(s, name, profile, layer));
  }

  @McpTool({
    name: 'konjir_list_config_versions',
    description: `The history of the person's instructions, profiles and memory, newest first, each write with who made it and when, to see what changed and what to put back (konjir_revert_config). Naming a profile (empty for their instructions) or a note, its versions in one layer; with version too, that one, with what it held.`,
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
  @PersonOnly()
  revertConfig(input: z.infer<typeof revertConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.revertConfig(s, input));
  }
}
