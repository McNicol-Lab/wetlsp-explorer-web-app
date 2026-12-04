/** Above every view: where you are, what the view is for, and the active site's extent. */
import { useAppStore } from '@/store/useAppStore';
import { formatCount } from '@/lib/format';
import { VIEWS } from './TopBar';

export function PageHeader() {
  const view = useAppStore((s) => s.view);
  const activeSiteId = useAppStore((s) => s.activeSiteId);
  const site = useAppStore((s) => (s.activeSiteId ? s.sites[s.activeSiteId] : undefined));
  const selection = useAppStore((s) => s.selection.length);
  const catalogCount = useAppStore((s) => s.catalog.length);
  const current = VIEWS.find((v) => v.id === view)!;

  const years = site?.facts?.years.length
    ? site.facts.years
    : (site?.manifest.netcdf.map((n) => n.year) ?? []);
  const sorted = [...years].sort((a, b) => a - b);
  const span = sorted.length ? (sorted.length === 1 ? `${sorted[0]}` : `${sorted[0]}–${sorted[sorted.length - 1]}`) : null;
  const pixels = site?.facts?.pixelCount;
  const meta = [span, pixels ? `${formatCount(pixels)} pixels` : null].filter(Boolean);

  const pill =
    view === 'catalog'
      ? catalogCount > 0 && `${formatCount(catalogCount)} sites`
      : selection > 0 && `${formatCount(selection)} selected`;

  return (
    <div className="flex shrink-0 items-start justify-between gap-6 px-6 pb-4 pt-5 max-[700px]:px-4">
      <div className="min-w-0">
        <nav aria-label="Breadcrumb" className="eyebrow flex items-center gap-1.5">
          <span>Research workspace</span>
          <span aria-hidden>/</span>
          <span className="truncate text-[var(--text)]">{activeSiteId ?? 'No site open'}</span>
        </nav>
        <h1 className="mt-2.5 truncate text-[28px] font-medium leading-[1.15] tracking-[-0.03em]">{current.label}</h1>
        <p className="mt-1.5 text-[13px] text-[var(--text-muted)] max-[760px]:hidden">{current.subtitle}</p>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-3 pt-px">
        {meta.length > 0 && (
          <div className="text-[12px] tabular-nums text-[var(--text-muted)]">{meta.join(' · ')}</div>
        )}
        {pill && (
          <span
            className="selection-pop rounded-[9px] bg-[var(--accent-fill)] px-3.5 py-2 text-[13px] font-medium tabular-nums text-[var(--accent-fill-text)]"
            title={view === 'catalog' ? 'Sites in the catalog' : 'Pixels currently selected on the Pixel Map'}
          >
            {pill}
          </span>
        )}
      </div>
    </div>
  );
}
