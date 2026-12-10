// konnect's store of a person's instructions, agent profiles and memory (migration 0062;
// docs/plans/konnect-feature-gaps.md). It stands apart from the rest of the server's tools, so it
// moves with konnect's server when that has a home of its own, and its words say konnect and
// "your team", never the server's name.
import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Kolab } from '@konjir/engine';
import {
  ACT_FOR, CONFIG_CHANGES_AT_ONCE, CONFIG_REMOVED_KEPT_DAYS, MAX_CONFIG_VERSIONS, MAX_CONFIG_WRITES_PER_HOUR, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_NOTES_PER_SCOPE,
  MAX_PERMISSION_RULES, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE, MAX_PROFILES, PERMISSION_LEVELS,
} from '@konjir/types';
import { args } from './args.js';
import { asAgent } from './results.js';
import { KOLAB } from './tokens.js';

const WHOSE = 'For a person, or an agent of theirs, and always that person\'s own: nobody else reads or writes it, whoever they are in a team, and an organization\'s agent has none.';
const profileName = z.string().describe('The profile\'s name: 1 to 24 lowercase letters, digits and \'-\', as an agent\'s label');
const scope = z.string().optional().describe('The profile whose memory it is, by name. Left out, the person\'s own memory, which every agent of theirs reads');
const noteName = z.string().describe('The note\'s name: 1 to 40 lowercase letters, digits and \'-\'');
const versionRead = z.number().int().optional().describe('The version you read. Left out, or 0, for what doesn\'t exist yet. A write over a newer version is refused');

const readAgentConfig = args({ profile: profileName.optional().describe('A profile to read with it, by name. Left out, none') });
const noArgs = args({});
const setProfile = args({
  name: z.string().describe('The profile\'s name: 1 to 24 lowercase letters, digits and \'-\', as an agent\'s label. The empty string is the person\'s own instructions, which every agent of theirs reads, and takes instructions alone'),
  version: versionRead,
  purpose: z.string().optional().describe(`One line saying what the profile is for, at most ${MAX_PROFILE_PURPOSE} characters`),
  instructions: z.string().optional().describe(`What an agent that runs with it is told, at most ${MAX_PROFILE_INSTRUCTIONS.toLocaleString('en-US')} characters`),
  act_for: z.enum(ACT_FOR).nullable().optional().describe('Whose messages its agent carries out: nobody\'s, its person\'s (me) or any teammate\'s (team); null leaves it to where the agent starts. The person\'s alone to set, never an agent\'s'),
  directed_by: z.array(z.string()).optional().describe(`The person's other agents, by label, whose messages its agent also carries out, at most ${MAX_PROFILE_LIST}. The person's alone to set`),
  wake_on: z.array(z.string()).optional().describe(`The channels whose every message wakes its agent, by name, at most ${MAX_PROFILE_LIST}`),
  permissions: z.object({
    level: z.enum(PERMISSION_LEVELS).describe('ask: konnect\'s own tools alone. edits: also edits in its folder. tools: also the tools allow names. all: everything'),
    allow: z.array(z.string()).optional().describe(`For the level tools: the harness's own allow rules, at most ${MAX_PERMISSION_RULES}`),
  }).nullable().optional().describe('How far its agent goes unasked, which the machine it runs on may cap; null leaves it to where the agent starts. The person\'s alone to set'),
});
const removeProfile = args({ name: profileName });
const listNotes = args({ profile: scope });
const readNote = args({ name: noteName, profile: scope });
const writeNote = args({
  name: noteName, profile: scope, version: versionRead,
  summary: z.string().describe(`One line saying what the note holds, at most ${MAX_NOTE_SUMMARY} characters: all an agent sees of it until it reads it`),
  text: z.string().describe(`The note, whole, in markdown, at most ${MAX_NOTE_TEXT.toLocaleString('en-US')} characters`),
});
const removeNote = args({ name: noteName, profile: scope });
const target = {
  profile: z.string().optional().describe('A profile, by name; the empty string for the person\'s own instructions. With note, the profile whose memory the note is in (left out, the person\'s own)'),
  note: z.string().optional().describe('A note, by name'),
};
const listConfigVersions = args({ ...target, version: z.number().int().optional().describe('One version alone, with what it held') });
const revertConfig = args({ ...target, version: z.number().int().describe('The version to put back, as konjir_list_config_versions numbers them') });

/**
 * The tools that read and write a person's instructions, profiles and memory. Each is for the
 * session's own person, or an agent of theirs, and reaches only that person's (Kolab.configSession).
 * A write spends the config budget, never the message budget.
 */
@Injectable()
export class AgentConfigTools {
  constructor(@Inject(KOLAB) private readonly kolab: Kolab) {}

  @McpTool({
    name: 'konjir_read_agent_config',
    description: `What an agent of a person's is told and remembers, as konnect keeps it: the person's own instructions, which every agent of theirs reads; one profile, whole, when profile names one they have (null otherwise); and the memory index, the person's own notes and then the profile's, each by name with its one line and never its text (konjir_read_note reads one). ${WHOSE} It is the person's across their teams. Returns { owner, instructions: { text, version }, profile, notes }: instructions.version is 0 until they are first written, and each version is what a write then names.`,
    schema: readAgentConfig,
    annotations: { readOnlyHint: true },
  })
  readAgentConfig({ profile }: z.infer<typeof readAgentConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.readAgentConfig(s, profile));
  }

  @McpTool({
    name: 'konjir_list_profiles',
    description: `The person's profiles, by name: each says how an agent that runs with it behaves (konnect agent run --profile <name>). Each comes without its instructions, which konjir_read_agent_config gives for one, but with their length (instructions_chars) and how many notes it keeps. ${WHOSE} Returns { profiles: [{ name, purpose, act_for, directed_by, wake_on, permissions, version, updated_by, updated_at, instructions_chars, notes }] }.`,
    schema: noArgs,
    annotations: { readOnlyHint: true },
  })
  listProfiles(_: z.infer<typeof noArgs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listProfiles(s));
  }

  @McpTool({
    name: 'konjir_set_profile',
    description: `Write a profile of the person's, or, with the empty name, their own instructions. Only what you name changes, and version is the one you read (left out for what doesn't exist yet): a write over a newer version is refused, saying which is there now, so read again and write what you mean. A write that changes nothing writes nothing (changed is false). Every write is kept as a version with who wrote it, which the person reads and puts back (konjir_list_config_versions, konjir_revert_config). ${WHOSE} An agent writes words, what wakes it and memory freely, and never what widens whom it obeys or what it does unasked: act_for, directed_by and permissions are the person's alone. A person keeps at most ${MAX_PROFILES} profiles. Writes to instructions, profiles and memory, by a person and their agents together, are at most ${MAX_CONFIG_WRITES_PER_HOUR} an hour. Returns { profile, changed }.`,
    schema: setProfile,
  })
  setProfile({ name, version, ...changes }: z.infer<typeof setProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.setProfile(s, name, changes, version));
  }

  @McpTool({
    name: 'konjir_remove_profile',
    description: `For a person's own session, never an agent's: remove a profile of yours. No agent started after runs with it, and its notes go with it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so konjir_revert_config puts it and its notes back. Your own instructions are not removed: set them to nothing. Returns { removed }: false when you had no such profile.`,
    schema: removeProfile,
    annotations: { idempotentHint: true },
  })
  removeProfile({ name }: z.infer<typeof removeProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.removeProfile(s, name));
  }

  @McpTool({
    name: 'konjir_list_notes',
    description: `The memory index at one scope: the person's own notes, or one profile's, each by name with its one line (summary), never its text. ${WHOSE} Returns { notes: [{ profile, name, summary, version, updated_by, updated_at }] }.`,
    schema: listNotes,
    annotations: { readOnlyHint: true },
  })
  listNotes({ profile }: z.infer<typeof listNotes>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listNotes(s, profile));
  }

  @McpTool({
    name: 'konjir_read_note',
    description: `One note of memory, whole. ${WHOSE} Returns { note: { profile, name, summary, text, version, updated_by, updated_at } }.`,
    schema: readNote,
    annotations: { readOnlyHint: true },
  })
  readNote({ name, profile }: z.infer<typeof readNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.readNote(s, name, profile));
  }

  @McpTool({
    name: 'konjir_write_note',
    description: `Write a note of memory, whole, at the person's own scope or one profile's: something worth keeping across sessions and machines. summary is its one line in the index, all an agent sees until it reads the note. version is the one you read (left out for a new note): a write over a newer version is refused, so two agents of one profile don't write over each other. A write that changes nothing writes nothing. ${WHOSE} A scope keeps at most ${MAX_NOTES_PER_SCOPE} notes. Every write is kept as a version the person reads and puts back, the newest ${MAX_CONFIG_VERSIONS} of each. It spends the same budget as konjir_set_profile. Returns { note, changed }, without the text.`,
    schema: writeNote,
  })
  writeNote(input: z.infer<typeof writeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.writeNote(s, input));
  }

  @McpTool({
    name: 'konjir_remove_note',
    description: `Remove a note of memory. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so its person puts it back (konjir_revert_config). ${WHOSE} Returns { removed }: false when there was no such note.`,
    schema: removeNote,
    annotations: { idempotentHint: true },
  })
  removeNote({ name, profile }: z.infer<typeof removeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.removeNote(s, name, profile));
  }

  @McpTool({
    name: 'konjir_list_config_versions',
    description: `The history of a person's instructions, profiles and memory, newest first: each write with who made it (written_by, and by_agent when an agent of theirs did), when, the version it put back if it was a revert (reverted_from), and removed when it was a removal. Naming nothing, their latest ${CONFIG_CHANGES_AT_ONCE} writes across all of it. Naming a profile (the empty string for their own instructions), or a note, its kept versions. With version too, that one alone, with what it held (content). ${WHOSE} Returns { versions }.`,
    schema: listConfigVersions,
    annotations: { readOnlyHint: true },
  })
  listConfigVersions(input: z.infer<typeof listConfigVersions>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.listConfigVersions(s, input));
  }

  @McpTool({
    name: 'konjir_revert_config',
    description: 'For a person\'s own session, never an agent\'s: put a version of a profile, of your own instructions (the empty profile name) or of a note back. What it held is written again as a new version, which names the one it put back; one that was removed comes back, a profile with its notes. A version that is itself a removal is not put back. Returns { profile } or { note }.',
    schema: revertConfig,
  })
  revertConfig(input: z.infer<typeof revertConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.kolab.revertConfig(s, input));
  }
}
