import type { Konnect } from '@konjir/engine';
import type { AgentStates } from './agent-states.js';
import type { ListenStreams } from './listen-streams.js';

/**
 * A person's own agents in their session's team, each with its state as konjir_list_members gives
 * it and what waits on them: konjir_list_my_agents_status's answer, and what the agents' resource
 * (konjir://agents/<team>/<owner>) reads as.
 */
export async function agentsStatus(konnect: Konnect, states: AgentStates, streams: ListenStreams, session: string) {
  const { team, agents } = await konnect.myAgentsStatus(session);
  // Each one's state as konjir_list_members gives it: what its sessions told this process, only while one is open here.
  const said = new Map(agents.filter((a) => a.here).map((a) => [a.agent, states.stateOf(team, a.agent)]));
  const listening = [...said.values()].includes(null) ? await konnect.agentsListeningIn(team, streams.listeningSessions()) : new Set<string>();
  return {
    team,
    agents: agents.map((a) => {
      const state = a.here ? said.get(a.agent) ?? (listening.has(a.agent) ? 'running' as const : null) : null;
      // Its harnesses that wait for their owner, or failed: every session that said so lately, whatever state wins.
      const needing = a.here ? states.needing(team, a.agent) : { blocked: 0, failed: 0, note: null };
      return { ...a, state, note: needing.note, runs: a.here ? states.runsOf(team, a.agent) : null, needs_you: { ...a.needs_you, not_running_with_unread: state === null ? a.unread : 0, blocked: needing.blocked, failed: needing.failed } };
    }),
  };
}
