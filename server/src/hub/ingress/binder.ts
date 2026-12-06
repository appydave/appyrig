import type { Server as HttpServer } from 'node:http';
import { listenOnHosts, type BindRetry, type Listening } from './listen.js';

/**
 * The hub's addresses. close() also stops a bind still waiting for an address (see listen.ts
 * retry) and closes the addresses it had already bound.
 */
export function binder(httpServer: HttpServer) {
  const waiting = new AbortController();
  let listening: Listening | undefined;

  return {
    listen: async (port: number, hosts: string[], retry?: BindRetry) => {
      const abortable = retry && { ...retry, signal: waiting.signal };

      listening = await listenOnHosts(httpServer, { port, hosts }, abortable);

      return listening;
    },
    close: async () => {
      waiting.abort();
      await listening?.close();
    },
  };
}
