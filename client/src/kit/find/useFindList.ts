import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { findAgents } from '@client/domain/fleet/find/match.js';
import { agentEntries, type AgentEntry } from '@client/domain/fleet/seats.js';

/** The query and what it finds. */
function useSearch(machines: FleetMachine[]) {
  const [query, setQuery] = useState('');
  const entries = useMemo(() => agentEntries(machines), [machines]);
  const found = useMemo(() => findAgents(entries, query), [entries, query]);

  return { query, setQuery, found, total: entries.length };
}

/**
 * The selection follows its agent, so a push from the hub never moves it onto another one: the first
 * result is held as soon as it shows, so it stays selected if it stops and drops down. The list
 * scrolls to it after a key, never because data arrived.
 */
function useSelection(found: AgentEntry[]) {
  const [selected, setSelected] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const follow = useRef(false);
  const at = Math.max(
    0,
    found.findIndex((e) => e.key === selected)
  );

  if (selected === null && found[0]) {
    setSelected(found[0].key);
  }

  useEffect(() => {
    if (follow.current) {
      follow.current = false;
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [selected]);

  const move = (key: string | null) => {
    follow.current = true;
    setSelected(key);
  };

  const step = (by: number) => {
    if (found.length) {
      move(found[(at + by + found.length) % found.length]!.key);
    }
  };

  return { current: found[at], list, step, reset: () => move(null), point: setSelected };
}

interface Actions {
  onPick: (e: AgentEntry) => void;
  onClose: () => void;
}

export function useFindList(machines: FleetMachine[], { onPick, onClose }: Actions) {
  const search = useSearch(machines);
  const selection = useSelection(search.found);
  const keys: Record<string, () => void> = {
    ArrowDown: () => selection.step(1),
    ArrowUp: () => selection.step(-1),
    Enter: () => selection.current && onPick(selection.current),
    Escape: onClose,
    // the box holds the focus until it closes
    Tab: () => undefined,
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // nothing typed here reaches the page's own shortcuts
    e.stopPropagation();

    const run = keys[e.key];

    if (run && !e.nativeEvent.isComposing) {
      e.preventDefault();
      run();
    }
  };

  const type = (text: string) => {
    search.setQuery(text);
    selection.reset();
  };

  return { ...search, ...selection, type, onKeyDown };
}
