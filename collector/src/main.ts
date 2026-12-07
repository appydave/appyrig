import { readFileSync } from 'node:fs';
import { pid } from 'node:process';
import { createSources } from './adapters/index.js';
import { buildSnapshot } from './builder.js';
import { loadSettings } from './config.js';
import { startPusher } from './pusher.js';
import { collectorOptions } from './entry/wiring.js';
import { quietLog } from '@collector/pusher/quietLog.js';
import { errorMessage } from '@collector/adapters/narrow/errors.js';

/** Entry point for launchd: `node dist/main.js`. Settings come from APPYRIG_* environment variables. */
const VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

const stamped = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

function main() {
  const settings = loadSettings();
  const sources = createSources(settings.sources);
  const config = { machine: settings.machine, version: VERSION, pid, note: quietLog(stamped).note };
  // The readers and their wiring live in entry/wiring.ts, where a test calls them (audit #5).
  const pusher = startPusher(
    collectorOptions({ settings, sources, config, buildSnapshot, log: stamped })
  );

  console.log(
    `${new Date().toISOString()} appyrig collector ${VERSION} for ${settings.machine.id} -> ${settings.hubUrl}`
  );

  const shutdown = async () => {
    await pusher.stop();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

try {
  main();
} catch (e) {
  console.error(`${new Date().toISOString()} collector not started: ${errorMessage(e)}`);
  process.exit(2);
}
