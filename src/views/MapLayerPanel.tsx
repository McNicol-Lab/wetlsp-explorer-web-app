/**
 * Pixel Map layer controls. The full layer list lives in the details panel
 * (LayersCard), with what each layer holds for the year; the two-year
 * comparison sits on the map toolbar (CompareYears); the legend is a small
 * chip on the map (MetricLegend). Layers with no valid cells can't be chosen,
 * and a layer whose cells all hold one value is flagged.
 */
import clsx from 'clsx';
import { Columns2, Eye, EyeOff } from 'lucide-react';
import type { ColorScale } from '@/lib/colorscales';
import { GREENNESS_RAMP, rampToCssGradient } from '@/lib/colorscales';
import { layerInfo } from '@/lib/layers';
import { describeState, layerStateOf, useLayerAvailability } from '@/lib/layerAvailability';
import { formatCount, formatValue } from '@/lib/format';
import type { SiteManifest } from '@/lib/types';
import { Button, Card } from '@/components/ui';
import { useActiveSite, useAppStore } from '@/store/useAppStore';
import { PIXEL_LAYERS, usePixelMetric } from './pixelMetric';

/** The details-panel card listing everything the pixels can be coloured by. */
export function LayersCard() {
  const site = useActiveSite();
  const ts = useAppStore((s) => s.timeseries);
  const metric = usePixelMetric((s) => s.metric);
  const setMetric = usePixelMetric((s) => s.setMetric);
  const pixelsVisible = usePixelMetric((s) => s.pixelsVisible);
  const setPixelsVisible = usePixelMetric((s) => s.setPixelsVisible);
  const manifest = site?.manifest ?? null;
  const ncYears = [...new Set(manifest?.netcdf.map((f) => f.year) ?? [])].sort((a, b) => a - b);
  const ncYear = ts.year !== null && ncYears.includes(ts.year) ? ts.year : (ncYears[ncYears.length - 1] ?? null);
  const states = useLayerAvailability(manifest && ncYear !== null ? [{ manifest, year: ncYear }] : [], ncYear !== null ? PIXEL_LAYERS : []);
  if (!manifest) return null;
  const hasEvi = Boolean(manifest.timeseries);
  const series = ts.series[0] ?? 'spline';

  return (
    <Card
      title="Layers"
      subtitle={pixelsVisible ? 'What colours the pixels' : 'Pixels hidden'}
      actions={
        <Button
          size="sm"
          variant="ghost"
          aria-label={pixelsVisible ? 'Hide pixels' : 'Show pixels'}
          aria-pressed={!pixelsVisible}
          title={pixelsVisible ? 'Hide the pixels to see the basemap or a raster overlay underneath' : 'Show the pixels again'}
          onClick={() => setPixelsVisible(!pixelsVisible)}
        >
          {pixelsVisible ? <Eye size={13} /> : <EyeOff size={13} />}
        </Button>
      }
    >
      {!pixelsVisible && (
        <p className="mb-2 text-[11.5px] leading-snug text-[var(--text-muted)]">
          Pixels are off, in 2D and in Skyline. Regions, selected pixels and the raster overlay still show.{' '}
          <button className="font-medium text-[var(--accent)] underline-offset-2 hover:underline" onClick={() => setPixelsVisible(true)}>
            Show pixels
          </button>
        </p>
      )}
      <ul className={clsx('-mx-2 space-y-px', !pixelsVisible && 'opacity-60')} role="radiogroup" aria-label="Pixel colour">
        <Option active={metric === 'none'} onClick={() => setMetric('none')} label="Plain" note="no colour" />
        <Option
          active={metric === 'evi'}
          disabled={!hasEvi}
          onClick={() => setMetric('evi')}
          label="Mean EVI"
          description={hasEvi ? `Mean ${series} EVI per pixel` : undefined}
          note={hasEvi ? String(ts.year ?? '—') : 'no time series'}
        />
        {ncYear === null ? (
          <li className="px-2 pt-2 text-[11px] text-[var(--text-faint)]">No NetCDF imported for this site.</li>
        ) : (
          <>
            <li className="px-2 pb-0.5 pt-3 text-[10.5px] font-medium text-[var(--text-faint)]">Phenometrics · {ncYear}</li>
            {PIXEL_LAYERS.map((l) => {
              const st = layerStateOf(states, manifest.siteId, ncYear, l);
              return (
                <Option
                  key={l}
                  active={metric === l}
                  disabled={st?.kind === 'empty'}
                  warn={st?.kind === 'constant'}
                  onClick={() => setMetric(l)}
                  label={l}
                  description={layerInfo(l).description}
                  note={!st ? '…' : describeState(st) ?? `${formatCount(st.kind === 'varying' ? st.cells : 0)} cells`}
                />
              );
            })}
          </>
        )}
      </ul>
    </Card>
  );
}

/** Year buttons on the map toolbar: swipe the chosen metric against another year. */
export function CompareYears({
  manifest, metric, isLayer, yearA, choices, value, onChange,
}: {
  manifest: SiteManifest;
  metric: string;
  isLayer: boolean;
  yearA: number | null;
  choices: number[];
  value: number | null;
  onChange: (y: number | null) => void;
}) {
  const states = useLayerAvailability(isLayer ? choices.map((year) => ({ manifest, year })) : [], isLayer ? [metric] : []);
  return (
    <div
      className={clsx(
        'flex h-8 items-center gap-0.5 rounded-[10px] border bg-[var(--bg-elevated)] pl-2 pr-0.5 shadow-[var(--shadow-card)]',
        value !== null ? 'border-[var(--accent)]' : 'border-[var(--border)]',
      )}
      role="group"
      aria-label={`Compare ${yearA} with`}
    >
      <Columns2 size={13} className={value !== null ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'} />
      <span className="mr-1 text-[12px] font-medium text-[var(--text-muted)]">Compare</span>
      {choices.map((y) => {
        const st = isLayer ? layerStateOf(states, manifest.siteId, y, metric) : undefined;
        const empty = st?.kind === 'empty';
        const on = value === y;
        return (
          <button
            key={y}
            type="button"
            disabled={empty}
            aria-pressed={on}
            onClick={() => onChange(on ? null : y)}
            title={empty ? `${metric} has no valid cells in ${y}` : on ? 'Stop comparing' : `Swipe ${yearA} against ${y}`}
            className={clsx(
              'h-6 rounded-md px-1.5 text-[11.5px] font-medium tabular-nums transition-colors',
              on ? 'bg-[var(--accent-fill)] text-[var(--accent-fill-text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
              empty && 'cursor-not-allowed line-through opacity-45 hover:bg-transparent',
            )}
          >
            {y}
          </button>
        );
      })}
    </div>
  );
}

/** The colour key for the current metric, as a chip on the map. */
export function MetricLegend({
  label, years, domain, scale, units, missing, loading, error,
}: {
  label: string;
  years: string;
  domain: [number, number] | null;
  scale: ColorScale | null;
  units?: string;
  missing: number;
  loading: boolean;
  error: string | null;
}) {
  const timing = /day/.test(units ?? '');
  const digits = scale ? (timing || scale.discrete ? 0 : 2) : 2;
  const constant = domain !== null && domain[0] + 0.5 === domain[1] - 0.5;
  return (
    <div className="pointer-events-auto absolute bottom-12 left-3 z-10 flex w-fit max-w-[60%] flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] shadow-[var(--shadow-card)]">
      <span className="font-medium">{label} <span className="tabular-nums text-[var(--text-muted)]">{years}</span></span>
      {error ? (
        <span className="text-red-600 dark:text-red-400">could not be read</span>
      ) : loading || !domain ? (
        <span className="skeleton h-2.5 w-24" />
      ) : constant ? (
        <span className="text-[var(--text-muted)]">every pixel = <b className="font-medium text-[var(--text)]">{formatValue(domain[0] + 0.5, 4)}</b></span>
      ) : (
        <span className="flex items-center gap-1.5 tabular-nums text-[var(--text-muted)]" title="2nd–98th percentile; values beyond take the end colours">
          {formatValue(domain[0], digits)}
          <span className="h-2 w-20 rounded-full" style={{ background: scale ? rampToCssGradient(scale.stops, scale.discrete) : rampToCssGradient(GREENNESS_RAMP.slice(1)) }} />
          {formatValue(domain[1], digits)}
          {units && <span className="text-[var(--text-faint)]">{units}</span>}
        </span>
      )}
      {missing > 0 && !loading && (
        <span className="flex items-center gap-1 text-[var(--text-muted)]" title="Pixels without an estimate are drawn light grey, never as zero">
          <span className="h-2 w-2 rounded-full bg-[rgb(186_192_186)]" />
          {formatCount(missing)} no estimate
        </span>
      )}
    </div>
  );
}

function Option({
  active, disabled, warn, onClick, label, description, note,
}: {
  active: boolean;
  disabled?: boolean;
  warn?: boolean;
  onClick: () => void;
  label: string;
  description?: string;
  note?: string;
}) {
  return (
    <li>
      <button
        type="button"
        role="radio"
        aria-checked={active}
        disabled={disabled}
        onClick={onClick}
        title={description}
        className={clsx(
          'flex w-full items-start gap-2 rounded-[8px] px-2 py-1.5 text-left transition-colors',
          active ? 'bg-[var(--pale)]' : 'hover:bg-[var(--bg-hover)]',
          disabled && 'cursor-not-allowed opacity-45 hover:bg-transparent',
        )}
      >
        <span className={clsx('mt-[5px] h-2 w-2 shrink-0 rounded-full border', active ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[var(--border-strong)]')} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={clsx('text-[12.5px]', active ? 'font-medium text-[var(--text)]' : 'text-[var(--text)]')}>{label}</span>
            {note && (
              <span className={clsx('shrink-0 text-[10.5px] tabular-nums', warn ? 'font-medium text-amber-600 dark:text-amber-400' : disabled ? 'font-medium text-[var(--text-muted)]' : 'text-[var(--text-faint)]')}>
                {note}
              </span>
            )}
          </span>
          {description && <span className="block truncate text-[11px] text-[var(--text-muted)]">{description}</span>}
        </span>
      </button>
    </li>
  );
}
