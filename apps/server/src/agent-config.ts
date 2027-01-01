// konnect's store of a person's instructions, agent profiles and memory (migrations 0062 and 0081;
// docs/plans/konnect-agent-config.md): one copy in each team the person is in, read and written in
// the session's team. It stands apart from the rest of the server's tools, so it
// moves with konnect's server when that has a home of its own, and its words say konnect and
// "your team", never the server's name.
import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect, LimitError } from '@konjir/engine';
import {
  ACT_FOR, CONFIG_CHANGES_AT_ONCE, CONFIG_REMOVED_KEPT_DAYS, MAX_CONFIG_VERSIONS, MAX_CONFIG_WRITES_PER_HOUR, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_NOTES_PER_SCOPE,
  MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE, MAX_PROFILE_REMINDER, MAX_PROFILES, MAX_SCHEDULE_WORDS, MAX_SCHEDULES, MIN_SCHEDULE_EVERY_S, PERMISSION_LEVELS, MAX_PROFILE_MCP, HARNESSES,
  MAX_TEAM_GUIDANCE,
} from '@konjir/types';
import { args } from './args.js';
import { asAgent } from './results.js';
import { KONNECT } from './tokens.js';
import { PersonOnly } from './person-only.js';

const WHOSE = 'A person\'s own, read and written by them and their agents alone; an organization\'s agent has none.';
/** Said once for the verbs that read. */
const HERE = 'Each team has its own.';
/**
 * `layer`, which installed konnect releases send (docs/plans/konnect-agent-config.md, 4): kept so
 * they aren't refused for it, and read as this team, whichever they name. Removed once those
 * releases are no longer supported.
 */
const layer = z.enum(['base', 'team']).optional().describe('Older konnects\' word: ignored');
const profileName = z.string().describe('The profile\'s name: 1 to 24 lowercase letters, digits and \'-\', as an agent\'s label');
const scope = z.string().optional().describe('The profile whose memory it is; left out, the person\'s own');
const noteName = z.string().describe('The note\'s name: 1 to 40 lowercase letters, digits and \'-\'');
const versionRead = z.number().int().optional().describe('The version you read; 0 or left out for a new one');

const readAgentConfig = args({
  profile: profileName.optional().describe('A profile to read with it, by name. Left out, the one agent runs with, or none'),
  agent: z.string().optional().describe('An agent of the person\'s, for its profile; an agent names itself'),
  layer,
});
const setAgentProfile = args({
  agent: z.string().describe('An agent of yours, by name'),
  profile: z.string().describe('A profile of yours in this team, by name; empty for none'),
});
const copyAgentConfig = args({
  from: z.string().describe('Another team of yours, by name'),
  profile: z.string().optional().describe('A profile of yours there; none for your instructions'),
});
const setTeamGuidance = args({
  text: z.string().describe(`The guidance, whole, at most ${MAX_TEAM_GUIDANCE.toLocaleString('en-US')} characters; empty clears it`),
  version: z.number().int().optional().describe('The version you read (guidance.version); 0 or left out before the first'),
});
const listProfiles = args({ layer });
const setProfile = args({
  name: z.string().describe('The profile\'s name; empty for the person\'s own instructions'),
  version: versionRead,
  layer,
  use_base: z.array(z.string()).optional().describe('Older konnects\' word: refused'),
  purpose: z.string().optional().describe(`One line saying what the profile is for, at most ${MAX_PROFILE_PURPOSE} characters`),
  instructions: z.string().optional().describe(`Told to its agent, at most ${MAX_PROFILE_INSTRUCTIONS.toLocaleString('en-US')} characters`),
  reminder: z.string().optional().describe(`The few rules that matter most, repeated to its agent whenever konnect wakes it, at most ${MAX_PROFILE_REMINDER} characters; empty for none`),
  act_for: z.enum(ACT_FOR).nullable().optional().describe('Whose messages it carries out; null: where it starts decides'),
  directed_by: z.array(z.string()).optional().describe(`Agents, by label, whose messages it also carries out; at most ${MAX_PROFILE_LIST}`),
  wake_on: z.array(z.string()).optional().describe(`Channels whose every message wakes it; at most ${MAX_PROFILE_LIST}`),
  // level is any string, and allow is kept, so that an installed konnect's tools, or its allow
  // rules, are told the levels there are (Konnect.setProfile), not that the argument is unknown.
  permissions: z.object({
    level: z.string().describe(`${PERMISSION_LEVELS.join(', ')}`),
    allow: z.array(z.string()).optional().describe('Older konnects\' word: refused'),
  }).nullable().optional().describe('How far its agent goes unasked; null, where it starts decides'),
  schedules: z.array(z.object({
    name: z.string().describe('1 to 40 of a-z, 0-9 and -'),
    cron: z.string().optional().describe('"0 9 * * 1": minute, hour, day, month, weekday'),
    tz: z.string().optional().describe('With cron: a time zone, as Europe/Paris'),
    every: z.string().optional().describe('30m, 2h or 1d: 5m to 365d'),
    while_idle: z.boolean().optional().describe('With every: fires only while it is idle'),
    words: z.string().describe(`What to do, at most ${MAX_SCHEDULE_WORDS.toLocaleString('en-US')} characters`),
  })).optional().describe(`Schedules, the whole list, at most ${MAX_SCHEDULES}: cron (with tz) or every`),
  // A person's alone (the engine refuses an agent's): a secret is named, as ${NAME}, never given.
  mcp: z.array(z.record(z.string(), z.unknown())).optional().describe(`MCP servers, at most ${MAX_PROFILE_MCP}: { name, url|command, headers|args, env, unasked }; a secret as \${NAME}`),
  models: z.record(z.string(), z.string()).optional().describe(`{ ${HARNESSES.join(', ')} }: a model each`),
});
const ranSchedule = args({ profile: profileName, name: z.string().describe('The schedule\'s name in that profile'), layer });
const removeProfile = args({ name: profileName, layer });
const listNotes = args({ profile: scope, layer });
const readNote = args({ name: noteName, profile: scope, layer });
const writeNote = args({
  name: noteName, profile: scope, version: versionRead, layer,
  summary: z.string().describe(`Its line in the index, at most ${MAX_NOTE_SUMMARY} characters`),
  text: z.string().describe(`The note, whole, in markdown, at most ${MAX_NOTE_TEXT.toLocaleString('en-US')} characters`),
});
const removeNote = args({ name: noteName, profile: scope, layer });
const target = {
  profile: z.string().optional().describe('A profile, by name, the empty string for the person\'s instructions; with note, the note\'s profile'),
  note: z.string().optional().describe('A note, by name'),
  layer,
};
const listConfigVersions = args({ ...target, version: z.number().int().optional().describe('One version alone, with what it held') });
const revertConfig = args({ ...target, version: z.number().int().describe('The version to put back, as konjir_list_config_versions numbers them') });

/**
 * The tools that read and write a person's instructions, profiles and memory. Each is for the
 * session's own person, or an agent of theirs, and reaches only that person's (Konnect.configSession).
 * A write spends the config budget. With them, the one that writes the
 * team's guidance (docs/plans/konnect-control-board.md, step 5): the team's, written by its owner
 * alone, and read with a person's own by every member and each of their agents.
 */
@Injectable()
export class AgentConfigTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  @McpTool({
    name: 'konjir_read_agent_config',
    // An agent's whole list is held under 40 kB (person-scope.test.ts), with little to spare: these words were shortened to name the guidance.
    description: `What a person's agent is told and remembers: the team's guidance, the person's own instructions, one profile (the one named, else the one agent runs with), and the memory index, each note by name with its line (konjir_read_note reads one). Read it as a session starts; each part's version is what a write names. ${WHOSE} ${HERE}`,
    schema: readAgentConfig,
    annotations: { readOnlyHint: true },
  })
  readAgentConfig({ profile, agent }: z.infer<typeof readAgentConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readAgentConfig(s, profile, agent));
  }

  @McpTool({
    name: 'konjir_set_agent_profile',
    description: 'For a person\'s own session: the profile an agent of yours runs with here, from its next start; empty for none.',
    schema: setAgentProfile,
    annotations: { idempotentHint: true },
  })
  @PersonOnly()
  setAgentProfile({ agent, profile }: z.infer<typeof setAgentProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.setAgentProfile(s, agent, profile));
  }

  @McpTool({
    name: 'konjir_set_team_guidance',
    description: 'For your team\'s owner: write the team\'s guidance, one text told to every agent in your team, whoever owns the agent, after konnect\'s own words and before its owner\'s instructions. It says how work is done here, and permits nothing an agent\'s owner hasn\'t. version is the one you read (konjir_read_agent_config\'s guidance.version); over a newer one it is refused. Empty text clears it. No history is kept: its version, who wrote it and when.',
    schema: setTeamGuidance,
  })
  @PersonOnly()
  setTeamGuidance({ text, version }: z.infer<typeof setTeamGuidance>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.setTeamGuidance(s, text, version));
  }

  @McpTool({
    name: 'konjir_copy_agent_config',
    description: 'For a person\'s own session: copy your instructions, or a profile, from another team into this one, as a new version; never over what is here, never memory.',
    schema: copyAgentConfig,
  })
  @PersonOnly()
  copyAgentConfig({ from, profile }: z.infer<typeof copyAgentConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.copyAgentConfig(s, from, profile));
  }

  @McpTool({
    name: 'konjir_list_profiles',
    description: `The person's profiles, by name, each saying how an agent that runs with it behaves (konnect agent run --profile <name>), without its instructions (konjir_read_agent_config gives one whole).`,
    schema: listProfiles,
    annotations: { readOnlyHint: true },
  })
  listProfiles(_: z.infer<typeof listProfiles>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listProfiles(s));
  }

  @McpTool({
    name: 'konjir_set_profile',
    description: `Write a profile, or with the empty name the person's own instructions: only what you name changes. version is the one you read; over a newer one it is refused. act_for, directed_by, permissions, mcp and models are the person's alone. Each write is kept as a version. ${WHOSE} ${HERE} At most ${MAX_PROFILES} profiles in a team, ${MAX_CONFIG_WRITES_PER_HOUR} writes an hour.`,
    schema: setProfile,
  })
  setProfile({ name, version, layer: named, use_base, ...changes }: z.infer<typeof setProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => {
      // What installed konnect releases send for layers (docs/plans/konnect-agent-config.md, 4).
      if (use_base?.length) throw new LimitError('there is one copy now: set the field to what you want');
      // `konnect instructions … --here` read no team_instructions, which are no longer sent, so it names no version.
      if (name === '' && named === 'team' && !version) throw new LimitError('there is one copy of your instructions now: run it without --here');
      return this.konnect.setProfile(s, name, changes as Parameters<Konnect['setProfile']>[2], version);
    });
  }

  @McpTool({
    name: 'konjir_ran_schedule',
    description: `Say that a schedule of a profile fired now: what the person sees as its last run. It writes no version and tells nobody, and one schedule's is taken at most once every ${Math.round(MIN_SCHEDULE_EVERY_S / 120)} minutes or so. ${WHOSE} Returns { last_run }.`,
    schema: ranSchedule,
  })
  ranSchedule({ profile, name }: z.infer<typeof ranSchedule>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.ranSchedule(s, profile, name));
  }

  @McpTool({
    name: 'konjir_remove_profile',
    description: `For a person's own session, never an agent's: remove a profile of yours in this team. No agent started after runs with it, and its notes go with it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so konjir_revert_config puts it and its notes back. Your own instructions are not removed: set them to nothing. Returns { removed }: false when you had no such profile.`,
    schema: removeProfile,
    annotations: { idempotentHint: true },
  })
  @PersonOnly()
  removeProfile({ name }: z.infer<typeof removeProfile>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeProfile(s, name));
  }

  @McpTool({
    name: 'konjir_list_notes',
    description: `The memory index at one scope, the person's own or a profile's: each note by name with its one line (konjir_read_note reads one).`,
    schema: listNotes,
    annotations: { readOnlyHint: true },
  })
  listNotes({ profile }: z.infer<typeof listNotes>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listNotes(s, profile));
  }

  @McpTool({
    name: 'konjir_read_note',
    description: 'One note of memory, whole.',
    schema: readNote,
    annotations: { readOnlyHint: true },
  })
  readNote({ name, profile }: z.infer<typeof readNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readNote(s, name, profile));
  }

  @McpTool({
    name: 'konjir_write_note',
    description: `Write a note of memory, whole, at the person's own scope or a profile's: what is worth keeping across sessions and machines. summary is its line in the index. version is the one you read (left out for a new note); a write over a newer one is refused. At most ${MAX_NOTES_PER_SCOPE} a scope.`,
    schema: writeNote,
  })
  writeNote({ layer: _, ...input }: z.infer<typeof writeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.writeNote(s, input));
  }

  @McpTool({
    name: 'konjir_remove_note',
    description: `Remove a note of memory. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days, so its person can put it back (konjir_revert_config). removed is false when there was no such note.`,
    schema: removeNote,
    annotations: { idempotentHint: true },
  })
  removeNote({ name, profile }: z.infer<typeof removeNote>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeNote(s, name, profile));
  }

  @McpTool({
    name: 'konjir_list_config_versions',
    description: `The history of the person's instructions, profiles and memory, newest first, each write with who made it and when, to see what changed and what to put back (konjir_revert_config). Naming a profile (empty for their instructions) or a note, its versions; with version too, that one, with what it held.`,
    schema: listConfigVersions,
    annotations: { readOnlyHint: true },
  })
  listConfigVersions({ layer: _, ...input }: z.infer<typeof listConfigVersions>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listConfigVersions(s, input));
  }

  @McpTool({
    name: 'konjir_revert_config',
    description: 'For a person\'s own session, never an agent\'s: put a version of a profile, of your own instructions (the empty profile name) or of a note back, in this team. What it held is written again as a new version, which names the one it put back; one that was removed comes back, a profile with its notes. A version that is itself a removal is not put back. Returns { profile } or { note }.',
    schema: revertConfig,
  })
  @PersonOnly()
  revertConfig({ layer: _, ...input }: z.infer<typeof revertConfig>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.revertConfig(s, input));
  }
}
