/** Header: the brand, live status, search, and the sidebar and details toggles. */
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import {
  Database,
  Globe,
  Layers,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Shapes,
  Waves,
  WifiOff,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { Chip, Kbd } from './ui';
import { onEngineStatus, type EngineStatus } from '@/engine/duckdb';
import { formatBytes } from '@/lib/format';
import type { ViewId } from '@/lib/types';

export const VIEWS: Array<{ id: ViewId; label: string; subtitle: string; icon: typeof Globe }> = [
  { id: 'overview', label: 'Overview', subtitle: 'Your wetland research, in one place.', icon: Globe },
  { id: 'timeseries', label: 'Time Series', subtitle: 'Understand seasonal change across years.', icon: Waves },
  { id: 'pixelmap', label: 'Pixel Map', subtitle: 'From spatial patterns to individual pixels.', icon: MapIcon },
  { id: 'phenometrics', label: 'Phenometrics', subtitle: 'Measure the rhythm of the growing season.', icon: Layers },
  { id: 'catalog', label: 'Catalog', subtitle: 'Discover sites. Keep your research connected.', icon: Database },
  {
    id: 'phenoclasses',
    label: 'Phenology Classes',
    subtitle: 'Explore seasonal patterns with reproducible models.',
    icon: Shapes,
  },
];

export function TopBar() {
  const online = useAppStore((s) => s.online);
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen);
  const inspectorCollapsed = useAppStore((s) => s.inspectorCollapsed);
  const toggleInspector = useAppStore((s) => s.toggleInspector);
  const railCollapsed = useAppStore((s) => s.railCollapsed);
  const toggleRail = useAppStore((s) => s.toggleRail);

  const [engine, setEngine] = useState<EngineStatus>({
    state: 'idle',
    bytesLoaded: 0,
    bytesTotal: 0,
  });
  useEffect(() => onEngineStatus(setEngine), []);

  return (
    <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--bg)] pl-3 pr-4">
      <button
        onClick={toggleRail}
        aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        title={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-[var(--text-faint)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
      >
        {railCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
      </button>

      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <Waves size={19} strokeWidth={2} className="shrink-0 text-[var(--series-spline)]" aria-hidden />
        <span className="text-[17px] font-medium tracking-[-0.03em]">WetLSP</span>
        <span className="eyebrow hidden pt-0.5 min-[560px]:inline">Explorer</span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {!online && (
          <Chip tone="warning" title="You're offline. Imported sites still work.">
            <WifiOff size={11} /> Offline
          </Chip>
        )}
        {engine.state === 'loading' && (
          <Chip title="DuckDB-WASM is loading">
            Engine {engine.bytesTotal ? formatBytes(engine.bytesLoaded) : ''}…
          </Chip>
        )}
        {engine.state === 'error' && (
          <Chip tone="danger" title={engine.error}>
            Engine failed
          </Chip>
        )}

        <button
          onClick={() => setPaletteOpen(true)}
          className="flex h-9 items-center gap-2 rounded-[9px] bg-[var(--bg-hover)] pl-3 pr-1.5 text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-active)] hover:text-[var(--text)]"
          title="Search sites, views and actions"
          aria-label="Search and commands"
        >
          <Search size={14} />
          <span className="hidden min-[1000px]:inline">Search sites and actions</span>
          <Kbd>⌘K</Kbd>
        </button>

        <button
          onClick={toggleInspector}
          className={clsx(
            'flex h-9 items-center gap-2 rounded-[9px] px-3 text-[13px] transition-colors',
            inspectorCollapsed
              ? 'bg-[var(--bg-hover)] text-[var(--text-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--text)]'
              : 'bg-[var(--accent-fill)] text-[var(--accent-fill-text)] hover:brightness-[0.96]',
          )}
          title={inspectorCollapsed ? 'Show details' : 'Hide details'}
          aria-label={inspectorCollapsed ? 'Show details panel' : 'Hide details panel'}
          aria-pressed={!inspectorCollapsed}
        >
          {inspectorCollapsed ? <PanelRightOpen size={15} /> : <PanelRightClose size={15} />}
          <span className="hidden min-[760px]:inline">Details</span>
        </button>
      </div>
    </header>
  );
}
