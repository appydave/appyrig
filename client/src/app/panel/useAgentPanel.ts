import { useCallback, useMemo, useRef, useState } from 'react';
import type { AgentPanelTab, AgentPanelTarget } from '@client/app/types.js';
import {
  PANEL_ENTRY,
  agentToParam,
  readPanelTab,
  readUrlState,
  tabToParam,
  writeParams,
} from '@client/shell/urlState.js';

function panelFromUrl(): AgentPanelTarget | null {
  const u = readUrlState();

  return u.agent && u.page !== 'agent'
    ? {
        machineId: u.agent.slice(0, u.agent.indexOf('/')),
        seatKey: u.agent,
        tab: readPanelTab(),
      }
    : null;
}

/** The panel's address is cleared: the agent it was on and the tab showing. */
const CLEARED = { agent: null, tab: null };

/**
 * A new history entry, so Back closes the panel. Opening the agent already open rewrites its entry
 * instead, so one Close still closes; no mark is added, or an entry loaded from a link would make
 * Close go Back off the page.
 */
function writeAgent(key: string, tab: AgentPanelTab): void {
  const params = { agent: agentToParam(key), tab: tabToParam(tab) };

  if (readUrlState().agent === key) {
    writeParams(params, 'replace');

    return;
  }

  writeParams(params, 'push', PANEL_ENTRY);
}

/** The two ways out: going Back to before it opened, or rewriting the entry in place. */
function useClosePanel(setPanel: (panel: AgentPanelTarget | null) => void) {
  const closeQuiet = useCallback(() => {
    if (readUrlState().agent) {
      writeParams(CLEARED, 'replace');
    }

    setPanel(null);
  }, [setPanel]);
  const close = useCallback(() => {
    const st: { ar?: string } | null = window.history.state;

    if (st?.ar === PANEL_ENTRY && readUrlState().agent) {
      // the entry that opened it is the one before: go Back, and the pop handler closes it
      window.history.back();

      return;
    }

    writeParams(CLEARED, 'replace');
    setPanel(null);
  }, [setPanel]);

  return { close, closeQuiet };
}

/**
 * The Agent panel's state: which agent and which tab. Both are in the address, so Back and reload
 * restore them; the tab also carries over to the next agent opened, unless the caller names one.
 */
export function useAgentPanel() {
  const [panel, setPanel] = useState<AgentPanelTarget | null>(panelFromUrl);
  const last = useRef<AgentPanelTab>(panel?.tab ?? 'documents');
  const setTab = useCallback((tab: AgentPanelTab) => {
    last.current = tab;
    setPanel((p) => p && { ...p, tab });
    writeParams({ tab: tabToParam(tab) }, 'replace');
  }, []);
  const open = useCallback((t: AgentPanelTarget) => {
    const key = t.seatKey.startsWith(`${t.machineId}/`) ? t.seatKey : `${t.machineId}/${t.seatKey}`;
    const tab = t.tab ?? last.current;

    last.current = tab;
    // Opening an agent never changes the focused rig: the panel opens on a new entry, `rig=` stays.
    setPanel({ machineId: t.machineId, seatKey: key, tab });
    writeAgent(key, tab);
  }, []);
  const { close, closeQuiet } = useClosePanel(setPanel);
  /** A new page: the panel belongs to the one it was opened on. */
  const drop = useCallback(() => setPanel(null), []);
  /** Back or Forward: the panel as the entry we land on left it. */
  const restore = useCallback(() => {
    const next = panelFromUrl();

    last.current = next?.tab ?? last.current;
    setPanel(next);
  }, []);
  const target = useMemo(() => panel && { ...panel, onTab: setTab }, [panel, setTab]);

  return { target, open, close, closeQuiet, drop, restore };
}
