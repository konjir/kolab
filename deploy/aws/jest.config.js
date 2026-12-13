import preset from '../../jest.preset.js';

// Synthesizing the stack takes a few seconds the first time.
export default { ...preset, testTimeout: 120_000 };
