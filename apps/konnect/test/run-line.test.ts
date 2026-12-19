/**
 * Every line konnect's app's panel builds (runLine, @konjir/types; docs/plans/konnect-agent-config.md,
 * 13) is read by konnect's own parser as the same agent, profile, team and harness.
 */
import { expect, test } from '@jest/globals';
import { HARNESSES, runLine } from '@konjir/types';
import { parseArgs } from '../src/args.js';

test('each line the panel builds is read back as the agent, profile, team and harness it was built from', () => {
  for (const harness of HARNESSES) {
    for (const profile of [undefined, '', 'researcher']) {
      for (const team of [undefined, 'acme-labs']) {
        for (const agent of ['researcher', 'researcher-2', '9']) {
          const line = runLine({ agent, harness, ...(profile === undefined ? {} : { profile }), ...(team === undefined ? {} : { team }) });
          // As a shell reads it: '' is an empty word.
          const argv = line.split(' ').slice(1).map((w) => (w === "''" ? '' : w));
          const a = parseArgs(argv);
          expect([a.words, a.profile, a.team]).toStrictEqual([['agent', 'run', agent, harness], profile, team]);
        }
      }
    }
  }
  expect(() => runLine({ agent: 'Bad Name', harness: 'claude' })).toThrow(/an agent's name/);
});
