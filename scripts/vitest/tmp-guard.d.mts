/** Types for tmp-guard.mjs: the vitest globalSetup that fails a run leaving temp dirs behind. */
/** @public vitest calls this (globalSetup); test/root/ci/tmp-guard.test.ts imports it */
export default function setup(project?: { config?: { root?: string } }): () => void;
