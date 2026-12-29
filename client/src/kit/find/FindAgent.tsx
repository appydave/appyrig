import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { FleetMachine } from '@appydave/shared';
import type { AgentEntry } from '@client/domain/fleet/seats.js';
import { useFindList } from './useFindList.js';
import './find.css';

interface RowProps {
  agent: AgentEntry;
  selected: boolean;
  hidden: boolean;
  onPoint: (key: string) => void;
  onPick: (e: AgentEntry) => void;
}

function FindRow({ agent, selected, hidden, onPoint, onPick }: RowProps) {
  return (
    <li
      id={`find-${agent.key}`}
      role="option"
      aria-selected={selected}
      className="find-row"
      data-testid="find-row"
      data-agent-key={agent.key}
      // move, not enter: rows arriving under a still pointer must not take the selection
      onPointerMove={() => onPoint(agent.key)}
      onClick={() => onPick(agent)}
    >
      <b className="find-name">{agent.name}</b>
      <span className="find-rig">{agent.rig ? (agent.rigTitle ?? agent.rig) : 'plain tmux'}</span>
      <span className="find-mac">
        {agent.machineLabel}
        {hidden && <small> · hidden Mac</small>}
      </span>
      <span className="find-state" data-pip={agent.pip}>
        {agent.state}
      </span>
    </li>
  );
}

function FindInput({
  input,
  find,
}: {
  input: RefObject<HTMLInputElement | null>;
  find: ReturnType<typeof useFindList>;
}) {
  return (
    <input
      ref={input}
      className="find-input"
      data-testid="find-input"
      role="combobox"
      aria-expanded="true"
      aria-controls="find-list"
      aria-activedescendant={find.current ? `find-${find.current.key}` : undefined}
      aria-label="Agent name, rig or Mac"
      placeholder="Agent name, rig or Mac"
      autoComplete="off"
      spellCheck={false}
      value={find.query}
      onChange={(e) => find.type(e.target.value)}
    />
  );
}

function FindResults({
  find,
  off,
  onPick,
}: {
  find: ReturnType<typeof useFindList>;
  off: ReadonlySet<string>;
  onPick: (e: AgentEntry) => void;
}) {
  return (
    <>
      <ul className="find-list" id="find-list" role="listbox" aria-label="Agents" ref={find.list}>
        {find.found.map((e) => (
          <FindRow
            key={e.key}
            agent={e}
            selected={e.key === find.current?.key}
            hidden={off.has(e.machineId)}
            onPoint={find.point}
            onPick={onPick}
          />
        ))}
      </ul>
      {find.found.length === 0 && (
        <p className="find-none" data-testid="find-none">
          {find.total ? 'No agent matches.' : 'No agents reported yet.'}
        </p>
      )}
    </>
  );
}

interface Props {
  machines: FleetMachine[];
  off: ReadonlySet<string>;
  onPick: (e: AgentEntry) => void;
  onClose: () => void;
}

/** Find agent: type part of a name, press Enter. It looks on every Mac, switched off or not. */
function FindBox({ machines, off, onPick, onClose }: Props) {
  const find = useFindList(machines, { onPick, onClose });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  return (
    <div
      className="find-veil"
      data-testid="find-veil"
      onMouseDown={(e) => {
        // a press anywhere but the box's input leaves the focus in the input
        if (e.target !== input.current) {
          e.preventDefault();
        }
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="find-box"
        role="dialog"
        aria-modal="true"
        aria-label="Find agent"
        data-testid="find-agent"
        onKeyDown={find.onKeyDown}
      >
        <FindInput input={input} find={find} />
        <FindResults find={find} off={off} onPick={onPick} />
      </div>
    </div>
  );
}

const isFindKey = (e: KeyboardEvent) =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';

/** Open or shut, Command-K or Control-K from anywhere, and the focus handed back on closing. */
function useFindOpen() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const show = useCallback(() => {
    const active = document.activeElement;

    opener.current = active instanceof HTMLElement ? active : null;
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    opener.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isFindKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        (open ? close : show)();
      }
    };

    // capture: a terminal or field with its own Control-K must not swallow it
    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, show, close]);

  return { open, show, close, dismiss: () => setOpen(false) };
}

/** The header's "Find agent" button and the box it opens. */
export function FindAgentControl({
  machines,
  off,
  onPick,
}: {
  machines: FleetMachine[];
  off: ReadonlySet<string>;
  onPick: (target: { machineId: string; seatKey: string }) => void;
}) {
  const { open, show, close, dismiss } = useFindOpen();

  return (
    <>
      <button
        type="button"
        className="pill-btn"
        data-testid="find-open"
        aria-keyshortcuts="Meta+K Control+K"
        title="Find an agent by name (Command-K or Control-K)"
        onClick={show}
      >
        Find agent<span className="find-key">⌘K</span>
      </button>
      {open &&
        createPortal(
          <FindBox
            machines={machines}
            off={off}
            onClose={close}
            onPick={(e) => {
              dismiss();
              onPick({ machineId: e.machineId, seatKey: e.key });
            }}
          />,
          document.body
        )}
    </>
  );
}
