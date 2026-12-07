/** Types for tmp-guard.mjs: the vitest globalSetup that fails a run leaving temp dirs behind. */
export default function setup(project?: { config?: { root?: string } }): () => void;
