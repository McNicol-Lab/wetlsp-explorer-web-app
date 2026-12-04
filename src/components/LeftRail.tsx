/**
 * Sidebar: workspace navigation, the loaded datasets, and utilities. The only
 * place views are switched from with the mouse (the header shows context).
 */
import { useState } from 'react';
import clsx from 'clsx';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  FolderOpen,
  Moon,
  Plus,
  Search,
  Settings as SettingsIcon,
  Sun,
  Trash2,
} from 'lucide-react';
import { useAppStore, type SiteState } from '@/store/useAppStore';
import { useImportActions } from './DropTarget';
import { VIEWS } from './TopBar';
import { formatBytes } from '@/lib/format';
import { useDark } from '@/views/shared';

const SEARCH_ABOVE = 5;

export function LeftRail({ onOpenSettings }: { onOpenSettings: () => void }) {
  const collapsed = useAppStore((s) => s.railCollapsed);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const siteOrder = useAppStore((s) => s.siteOrder);
  const sites = useAppStore((s) => s.sites);
  const activeSiteId = useAppStore((s) => s.activeSiteId);
  const selectSite = useAppStore((s) => s.selectSite);
  const setTheme = useAppStore((s) => s.setTheme);
  const dark = useDark();
  const { openFolder } = useImportActions();
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const shown = q ? siteOrder.filter((id) => id.toLowerCase().includes(q)) : siteOrder;

  return (
    <aside
      aria-label="Sidebar"
      className={clsx(
        'relative flex shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)]',
        'transition-[width] duration-150 ease-[var(--ease-calm)]',
        collapsed ? 'w-[60px]' : 'w-[232px]',
      )}
    >
      <div className={clsx('min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-4', collapsed ? 'px-2' : 'px-3')}>
        {/* Workspace */}
        <SectionLabel collapsed={collapsed} first>
          Workspace
        </SectionLabel>
        <nav aria-label="Views" className="space-y-1">
          {VIEWS.map((v, i) => (
            <NavItem
              key={v.id}
              collapsed={collapsed}
              active={view === v.id}
              icon={<v.icon size={17} strokeWidth={1.6} />}
              label={v.label}
              hint={`⌘${i + 1}`}
              onClick={() => setView(v.id)}
            />
          ))}
        </nav>

        {/* Datasets */}
        <SectionLabel collapsed={collapsed} action={
          <button
            onClick={openFolder}
            aria-label="Import a dataset folder"
            title="Import a dataset folder"
            className="grid h-5 w-5 place-items-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            <Plus size={13} />
          </button>
        }>
          Sites
        </SectionLabel>

        {collapsed ? (
          <button
            onClick={openFolder}
            aria-label="Import a dataset folder"
            title="Import a dataset folder"
            className="mb-1 grid h-9 w-full place-items-center rounded-[9px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            <Plus size={15} />
          </button>
        ) : (
          siteOrder.length > SEARCH_ABOVE && (
            <label className="mb-2 flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 text-[12px] text-[var(--text-muted)] focus-within:border-[var(--accent)]">
              <Search size={12} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter sites"
                aria-label="Filter loaded sites"
                className="min-w-0 flex-1 bg-transparent text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
              />
            </label>
          )
        )}

        {siteOrder.length === 0 && !collapsed && (
          <p className="px-3 py-1.5 text-[12px] text-[var(--text-faint)]">No sites imported yet.</p>
        )}
        {q && shown.length === 0 && (
          <p className="px-3 py-1.5 text-[12px] text-[var(--text-faint)]">No match.</p>
        )}
        <ul className="space-y-1">
          {shown.map((id) => (
            <SiteRow
              key={id}
              state={sites[id]}
              active={id === activeSiteId}
              collapsed={collapsed}
              onSelect={() => void selectSite(id)}
            />
          ))}
        </ul>
      </div>

      {/* Import, then utilities */}
      {!collapsed && (
        <div className="shrink-0 px-3 pb-2">
          <div className="rounded-[14px] border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
            <div className="text-[13px] font-medium tracking-[-0.01em]">Add a site</div>
            <p className="mt-1 text-[12px] leading-snug text-[var(--text-muted)]">
              Drop a WetLSP dataset folder anywhere, or choose one.
            </p>
            <button
              onClick={openFolder}
              className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--accent-fill)] px-3 text-[12.5px] font-medium text-[var(--accent-fill-text)] transition-[filter,transform] hover:brightness-[0.96] active:scale-[0.97]"
            >
              <FolderOpen size={13} /> Import folder
            </button>
          </div>
        </div>
      )}
      <div className={clsx('shrink-0 space-y-1 border-t border-[var(--border)] py-2', collapsed ? 'px-2' : 'px-3')}>
        <NavItem
          collapsed={collapsed}
          icon={dark ? <Sun size={17} strokeWidth={1.6} /> : <Moon size={17} strokeWidth={1.6} />}
          label={dark ? 'Light theme' : 'Dark theme'}
          onClick={() => setTheme(dark ? 'light' : 'dark')}
        />
        <NavItem
          collapsed={collapsed}
          icon={<SettingsIcon size={17} strokeWidth={1.6} />}
          label="Settings"
          onClick={onOpenSettings}
        />
      </div>
    </aside>
  );
}

function SectionLabel({
  collapsed,
  children,
  action,
  first,
}: {
  collapsed: boolean;
  children: string;
  action?: React.ReactNode;
  first?: boolean;
}) {
  if (collapsed) return first ? <div className="h-4" /> : <div className="mx-2 my-4 border-t border-[var(--border)]" />;
  return (
    <div className={clsx('eyebrow flex items-center justify-between px-0 pb-2.5', first ? 'pt-6' : 'pt-7')}>
      <span>{children}</span>
      {action}
    </div>
  );
}

function NavItem({
  collapsed,
  active,
  icon,
  label,
  hint,
  onClick,
}: {
  collapsed: boolean;
  active?: boolean;
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? `${label}${hint ? `  ${hint}` : ''}` : undefined}
      className={clsx(
        'group flex h-10 w-full items-center gap-3 rounded-[10px] text-[13.5px] transition-colors duration-150',
        collapsed ? 'justify-center' : 'px-3',
        active
          ? 'bg-[var(--bg-hover)] font-medium text-[var(--accent)]'
          : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
      )}
    >
      <span className="shrink-0">{icon}</span>
      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{label}</span>}
      {!collapsed && hint && (
        <span className="text-[10.5px] tabular-nums text-[var(--text-faint)] opacity-0 transition-opacity group-hover:opacity-100">
          {hint}
        </span>
      )}
    </button>
  );
}

/** One line of file status: the site is usable only as far as its files allow. */
function fileStatus(state: SiteState): { ok: boolean; text: string; detail: string } {
  const m = state.manifest;
  const missing = [
    !m.geom && 'geometry',
    !m.meta && 'metadata',
    !m.timeseries && 'time series',
    m.netcdf.length === 0 && 'NetCDF',
  ].filter(Boolean) as string[];
  const years = m.netcdf.map((n) => n.year).sort((a, b) => a - b);
  const span = years.length ? (years.length === 1 ? `${years[0]}` : `${years[0]}–${years[years.length - 1]}`) : '';
  const detail = [
    `geometry ${m.geom ? '✓' : 'missing'}`,
    `metadata ${m.meta ? '✓' : 'missing'}`,
    `time series ${m.timeseries ? `✓ ${formatBytes(m.timeseries.totalBytes)}` : 'missing'}`,
    `NetCDF ${m.netcdf.length ? years.join(', ') : 'none'}`,
  ].join('\n');
  if (state.status === 'error') return { ok: false, text: 'Failed to open', detail: state.error ?? detail };
  if (missing.length) return { ok: false, text: `No ${missing.join(', ')}`, detail };
  return { ok: true, text: [span, formatBytes(state.bytesOnDisk)].filter(Boolean).join(' · '), detail };
}

function SiteRow({
  state,
  active,
  collapsed,
  onSelect,
}: {
  state: SiteState;
  active: boolean;
  collapsed: boolean;
  onSelect: () => void;
}) {
  const removeSite = useAppStore((s) => s.removeSite);
  const record = useAppStore((s) => s.catalogIndex.get(state.manifest.siteId));
  const [confirming, setConfirming] = useState(false);
  const { manifest } = state;
  const status = fileStatus(state);
  const dot = clsx(
    'h-1.5 w-1.5 shrink-0 rounded-full',
    state.status === 'error'
      ? 'bg-red-500'
      : state.status === 'loading'
        ? 'animate-pulse bg-amber-400'
        : !status.ok
          ? 'bg-amber-500'
          : state.status === 'ready'
            ? 'bg-[var(--accent)]'
            : 'bg-[var(--border-strong)]',
  );

  if (collapsed) {
    return (
      <li>
        <button
          onClick={onSelect}
          title={`${manifest.siteId}\n${status.detail}`}
          aria-label={manifest.siteId}
          aria-current={active ? 'true' : undefined}
          className={clsx(
            'relative grid h-10 w-full place-items-center rounded-[10px] text-[10.5px] font-semibold transition-colors',
            active ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]',
          )}
        >
          {manifest.siteId.slice(0, 2).toUpperCase()}
          <span className={clsx(dot, 'absolute right-1.5 top-1.5')} />
        </button>
      </li>
    );
  }

  return (
    <li>
      <div
        className={clsx(
          'group flex items-center gap-1 rounded-[10px] pr-1.5 transition-colors',
          active ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]',
        )}
      >
        <button
          onClick={onSelect}
          className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-3 text-left"
          aria-current={active ? 'true' : undefined}
          title={`${record?.site_name ? `${record.site_name}\n` : ''}${status.text}\n${status.detail}`}
        >
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className={clsx('truncate text-[13px]', active ? 'font-medium text-[var(--text)]' : 'text-[var(--text)]')}>
                {manifest.siteId}
              </span>
              <span className={dot} />
            </span>
            {status.ok ? (
              <span className="mt-0.5 block truncate text-[12px] text-[var(--text-muted)]">
                {[record?.site_name, record?.country].filter(Boolean).join(' · ') || status.text}
              </span>
            ) : (
              <span className="mt-0.5 flex items-center gap-1 truncate text-[11.5px] text-amber-600 dark:text-amber-400">
                <AlertTriangle size={10} />
                {status.text}
              </span>
            )}
          </span>
        </button>

        {confirming ? (
          <div className="flex shrink-0 items-center">
            <button
              onClick={() => {
                setConfirming(false);
                void removeSite(manifest.siteId);
              }}
              className="rounded p-1 text-red-500 hover:bg-red-500/10"
              title="Delete permanently"
              aria-label={`Delete ${manifest.siteId} permanently`}
            >
              <Check size={13} />
            </button>
            <button
              onClick={() => setConfirming(false)}
              className="rounded p-1 text-[var(--text-faint)] hover:bg-[var(--bg-hover)]"
              title="Keep"
              aria-label="Keep"
            >
              <ChevronLeft size={13} />
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirming(true)}
            className="shrink-0 rounded p-1 text-[var(--text-faint)] opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100 focus-visible:opacity-100"
            title={`Remove ${manifest.siteId} from offline storage`}
            aria-label={`Remove ${manifest.siteId}`}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
    </li>
  );
}
