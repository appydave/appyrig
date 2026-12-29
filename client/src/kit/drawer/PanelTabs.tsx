import type { AgentPanelTab } from '@client/app/types.js';

const TABS: { id: AgentPanelTab; label: string }[] = [
  { id: 'documents', label: 'Documents' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'messages', label: 'Messages' },
];

export function PanelTabs({
  tab,
  onPick,
}: {
  tab: AgentPanelTab;
  onPick: (tab: AgentPanelTab) => void;
}) {
  return (
    <div className="apanel-tabs" role="tablist" aria-label="Agent panel">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          className="apanel-tab"
          data-testid={`apanel-tab-${t.id}`}
          aria-selected={tab === t.id}
          onClick={() => onPick(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
