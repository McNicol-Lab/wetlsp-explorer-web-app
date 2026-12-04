import { useEffect } from 'react';
import clsx from 'clsx';
import { useAppStore, watchOnline, watchSystemTheme } from '@/store/useAppStore';
import { LeftRail } from '@/components/LeftRail';
import { TopBar, VIEWS } from '@/components/TopBar';
import { PageHeader } from '@/components/PageHeader';
import { Hero } from '@/components/Hero';
import { Toasts } from '@/components/Toasts';
import { CommandPalette } from '@/components/CommandPalette';
import { SettingsPanel } from '@/components/SettingsPanel';
import { DropOverlay, useGlobalDrop } from '@/components/DropTarget';
import { BootLoader } from '@/components/BootLoader';
import { SpaceDialog } from '@/components/StoragePanel';
import { runFigureAction } from '@/lib/figure';
import { ImportProgress } from '@/components/ImportProgress';
import { OverviewInspector, OverviewView } from '@/views/OverviewView';
import { TimeSeriesInspector, TimeSeriesView } from '@/views/TimeSeriesView';
import { PixelMapInspector, PixelMapView } from '@/views/PixelMapView';
import { PhenometricsInspector, PhenometricsView } from '@/views/PhenometricsView';
import { CatalogInspector, CatalogView } from '@/views/CatalogView';
import { PhenologyClassesInspector, PhenologyClassesView } from '@/views/phenoclass/PhenologyClassesView';

const CANVASES = {
  overview: OverviewView,
  timeseries: TimeSeriesView,
  pixelmap: PixelMapView,
  phenometrics: PhenometricsView,
  catalog: CatalogView,
  phenoclasses: PhenologyClassesView,
} as const;

const INSPECTORS = {
  overview: OverviewInspector,
  timeseries: TimeSeriesInspector,
  pixelmap: PixelMapInspector,
  phenometrics: PhenometricsInspector,
  catalog: CatalogInspector,
  phenoclasses: PhenologyClassesInspector,
} as const;

export default function App() {
  const boot = useAppStore((s) => s.boot);
  const booted = useAppStore((s) => s.booted);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen);
  const siteCount = useAppStore((s) => s.siteOrder.length);
  const heroDismissed = useAppStore((s) => s.heroDismissed);
  const inspectorCollapsed = useAppStore((s) => s.inspectorCollapsed);
  const ingest = useAppStore((s) => s.ingest);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const { dragging } = useGlobalDrop();

  useEffect(() => {
    void boot();
    const stopTheme = watchSystemTheme();
    const stopOnline = watchOnline();
    return () => {
      stopTheme();
      stopOnline();
    };
  }, [boot]);

  // Keyboard: ⌘K for the palette, ⌘1–6 for views, Esc closes overlays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(!useAppStore.getState().paletteOpen);
        return;
      }
      if (meta && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void runFigureAction('save');
        return;
      }
      if (meta && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void runFigureAction('copy');
        return;
      }
      if (meta && /^[1-6]$/.test(e.key)) {
        e.preventDefault();
        setView(VIEWS[Number(e.key) - 1].id);
        return;
      }
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPaletteOpen, setView, setSettingsOpen]);

  const showHero = booted && siteCount === 0 && !heroDismissed;
  const Canvas = CANVASES[view];
  const Inspector = INSPECTORS[view];

  return (
    <div className="flex h-full w-full overflow-hidden">
      {showHero ? (
        <Hero />
      ) : (
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <div className="flex min-h-0 flex-1">
            <LeftRail onOpenSettings={() => setSettingsOpen(true)} />
            <div className="flex min-w-0 flex-1 flex-col">
              {ingest.active && (
                <div className="border-b border-[var(--border)] bg-[var(--bg-elevated)] px-6 py-2">
                  <ImportProgress inline />
                </div>
              )}
              <PageHeader />
              <main className="relative flex min-h-0 flex-1 px-6 pb-6 max-[700px]:px-4 max-[700px]:pb-4">
                <div className="min-w-0 flex-1 panel-transition">
                  <Canvas />
                </div>
                <aside
                  aria-label="Details"
                  className={clsx(
                    'workspace-inspector shrink-0 overflow-y-auto overflow-x-hidden',
                    'transition-[width,opacity,margin] duration-150 ease-[var(--ease-calm)]',
                    // Narrow windows: the inspector overlays the canvas instead of squeezing the chart.
                    'max-[1199px]:absolute max-[1199px]:inset-y-0 max-[1199px]:right-0 max-[1199px]:z-30 max-[1199px]:ml-0 max-[1199px]:border-l max-[1199px]:border-[var(--border)] max-[1199px]:bg-[var(--bg)] max-[1199px]:px-3 max-[1199px]:pt-3 max-[1199px]:shadow-[var(--shadow-sheet)]',
                    inspectorCollapsed ? 'ml-0 w-0 opacity-0 max-[1199px]:border-l-0' : 'ml-4 w-[320px] opacity-100',
                  )}
                  aria-hidden={inspectorCollapsed}
                  {...(inspectorCollapsed ? { inert: '' } : {})}
                >
                  <div className="w-[320px] max-[1199px]:w-[296px] pb-4">
                    <Inspector />
                  </div>
                </aside>
              </main>
            </div>
          </div>
        </div>
      )}

      {!booted && (
        <div className="boot-screen fixed inset-0 z-[80] grid place-items-center bg-[var(--bg)]">
          <BootLoader />
        </div>
      )}

      <DropOverlay visible={dragging} />
      <CommandPalette />
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      <SpaceDialog />
      <Toasts />
    </div>
  );
}
