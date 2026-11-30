/**
 * EVI time series. The default is a line chart of the daily mean per series,
 * its interquartile band, and the season's key dates, with the per-pixel
 * "spaghetti" one toggle away. "Compare years" overlays every year's mean on
 * one calendar; "3D ribbon" shows the same rows as a surface.
 *
 * The aggregates come back from SQL already reduced to one row per date x
 * series, so the band costs the same whether it summarises 250 pixels or 5000.
 *
 * "Compare regions" swaps the single pixel set for the Pixel Map's regions:
 * one mean and band per region (regionCompare.tsx).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { PlotData } from 'plotly.js-dist-min';
import { Boxes, FileImage, LineChart, Presentation, RefreshCw, Shapes, Shuffle, Table } from 'lucide-react';
import {
  MODEBAR_BAND,
  PLOT_CONFIG,
  PlotlyChart,
  dataUrlToBlob,
  plotTheme,
  type ExportOptions,
  type PlotlyHandle,
} from '@/components/PlotlyChart';
import { Button, Card, Chip, EmptyState, Field, Segmented, Slider, Toggle } from '@/components/ui';
import { FigureMenu } from '@/components/FigureMenu';
import { useAppStore, useActiveSite, type TimeseriesChart } from '@/store/useAppStore';
import { ErrorPanel, LoadingPanel, seriesColor, useAsyncData, useDark } from './shared';
import {
  getDailySummary,
  getTimeseries,
  samplePixelIds,
  type TimeseriesBundle,
} from '@/engine/queries';
import { DEFAULT_PIXEL_SAMPLE, MAX_PIXEL_SAMPLE } from '@/engine/sql';
import { downloadBlob, downloadCsv, exportBackground, timestampedName } from '@/lib/export';
import { copyImage, elementToBlob } from '@/lib/figure';
import { formatCount, isoFromMs } from '@/lib/format';
import { DEFAULT_SAMPLE_SEED, newSeed } from '@/lib/sampling';
import type { DailySummaryRow } from '@/lib/types';
import { pixelLines, type PixelLine } from './timeseriesPlot';
import { keyDates, peakLabel, type KeyDates } from './keyDates';
import { SeasonRibbon } from '@/components/viz/SeasonRibbon';
import { YearMultiples } from '@/components/viz/YearMultiples';
import { CalendarHeatmap } from '@/components/viz/CalendarHeatmap';
import {
  RegionSeasonCard,
  buildRegionTraces,
  describeRegions,
  exportRegionObservations,
  exportRegionSummary,
  useComparedRegions,
  useRegionResults,
  useRegionsData,
  type RegionsLoaded,
} from './regionCompare';

interface Loaded {
  bundle: TimeseriesBundle;
  summary: DailySummaryRow[];
  requestedPixels: number;
  /** Pixels with data; null while the year is still being prepared. */
  availablePixels: number | null;
  usedSelection: boolean;
}

interface YearsLoaded {
  summary: DailySummaryRow[];
  years: number[];
  pixels: number;
  availablePixels: number | null;
  usedSelection: boolean;
}

/** "250 of 700,434", or "250" while the number with data is not yet known. */
function ofAvailable(shown: number, available: number | null): string {
  return available === null ? formatCount(shown) : `${formatCount(shown)} of ${formatCount(available)}`;
}

/** Up to this many selected pixels are drawn as individual, labelled lines. */
const LABELLED_PIXEL_LIMIT = 12;

/** Distinguishable line colours for pixels and years (Okabe–Ito plus two). */
const LINE_PALETTE = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#e69f00', '#56b4e9', '#6b4c9a', '#8c6d31', '#333333', '#f0439a', '#1b9e77', '#7570b3'];
const LINE_PALETTE_DARK = ['#56b4e9', '#ff8c42', '#34d399', '#f0a3d0', '#fbbf24', '#93c5fd', '#b39ddb', '#d4b483', '#e5e7eb', '#f472b6', '#5eead4', '#a5b4fc'];

function lineColor(i: number, dark: boolean): string {
  const p = dark ? LINE_PALETTE_DARK : LINE_PALETTE;
  return p[i % p.length];
}

async function pixelIdsFor(
  manifest: NonNullable<ReturnType<typeof useActiveSite>>['manifest'],
  years: number[],
  series: string[],
  useSelection: boolean,
  selection: number[],
  maxPixels: number,
  seed: number,
  candidates: Int32Array | null,
  ctx: { signal: AbortSignal; onProgress: (p: import('@/lib/types').ProgressEvent) => void },
): Promise<{ ids: Int32Array; available: number | null }> {
  if (useSelection) {
    if (selection.length === 0) {
      throw new Error(
        'No pixels are selected. Draw a selection on the Pixel Map, or switch back to a random sample.',
      );
    }
    return { ids: Int32Array.from(selection), available: selection.length };
  }
  return samplePixelIds(manifest, years, series, maxPixels, { ...ctx, seed, candidates });
}

function useTimeseriesData() {
  const site = useActiveSite();
  const ts = useAppStore((s) => s.timeseries);
  const selection = useAppStore((s) => s.selection);
  const setPlottedPixels = useAppStore((s) => s.setPlottedPixels);

  const manifest = site?.manifest ?? null;
  // The mapped pixels: a sample drawn from them can be read without a year scan.
  const candidates = site?.geometry?.pixelId ?? null;
  const year = ts.year;
  const seriesKey = ts.series.join(',');
  const selectionKey = ts.useSelection ? selection.join(',') : '';
  const rangeKey = ts.dateRange ? ts.dateRange.join('..') : '';

  const enabled = Boolean(
    manifest?.timeseries && year !== null && ts.series.length > 0 && !usesYears(ts.chart) &&
      !(ts.compareRegions && ts.chart === 'line'),
  );

  return useAsyncData<Loaded>(
    async ({ signal, onProgress }) => {
      if (!manifest || year === null) throw new Error('No site selected.');
      const years = [year];
      const { ids: pixelIds, available } = await pixelIdsFor(
        manifest, years, ts.series, ts.useSelection, selection, ts.maxPixels, ts.sampleSeed, candidates, { signal, onProgress },
      );
      if (pixelIds.length === 0) {
        throw new Error(`No pixels carry ${ts.series.join(' or ')} data for ${year}.`);
      }

      const filters = { years, series: ts.series, pixelIds, dateRange: ts.dateRange };
      const [bundle, summary] = await Promise.all([
        getTimeseries(manifest, filters, { signal, onProgress }),
        getDailySummary(manifest, filters, { signal, onProgress }),
      ]);

      setPlottedPixels(pixelIds);
      return {
        bundle,
        summary,
        requestedPixels: pixelIds.length,
        availablePixels: available,
        usedSelection: ts.useSelection,
      };
    },
    [manifest?.siteId, year, seriesKey, ts.maxPixels, selectionKey, rangeKey, ts.useSelection, ts.sampleSeed, candidates],
    { enabled, keepPrevious: true },
  );
}

/** Daily means for every year the site has, from one shared pixel sample. */
function useYearsData() {
  const site = useActiveSite();
  const ts = useAppStore((s) => s.timeseries);
  const selection = useAppStore((s) => s.selection);
  const manifest = site?.manifest ?? null;
  // The mapped pixels: a sample drawn from them can be read without a year scan.
  const candidates = site?.geometry?.pixelId ?? null;
  const years = site?.facts?.years ?? [];
  const selectionKey = ts.useSelection ? selection.join(',') : '';
  const enabled = Boolean(
    manifest?.timeseries && years.length > 0 && ts.series.length > 0 && usesYears(ts.chart),
  );

  return useAsyncData<YearsLoaded>(
    async ({ signal, onProgress }) => {
      if (!manifest) throw new Error('No site selected.');
      const { ids, available } = await pixelIdsFor(
        manifest, years, ts.series, ts.useSelection, selection, ts.maxPixels, ts.sampleSeed, candidates, { signal, onProgress },
      );
      if (ids.length === 0) throw new Error(`No pixels carry ${ts.series.join(' or ')} data.`);
      const summary = await getDailySummary(
        manifest,
        { years, series: ts.series, pixelIds: ids },
        { signal, onProgress },
      );
      return {
        summary,
        years,
        pixels: ids.length,
        availablePixels: available,
        usedSelection: ts.useSelection,
      };
    },
    [manifest?.siteId, years.join(','), ts.series.join(','), ts.maxPixels, selectionKey, ts.useSelection, ts.sampleSeed, candidates],
    { enabled, keepPrevious: true },
  );
}

/** Charts drawn from the every-year summary rather than the selected year. */
function usesYears(chart: TimeseriesChart): boolean {
  return chart === 'years' || chart === 'multiples';
}

/** The series key dates are read from: spline when present (smooth), else the first. */
function primarySeries(series: string[]): string | null {
  return series.includes('spline') ? 'spline' : (series[0] ?? null);
}

export function useKeyDates(summary: DailySummaryRow[] | undefined, series: string[]): KeyDates | null {
  return useMemo(() => {
    const name = primarySeries(series);
    if (!summary || !name) return null;
    return keyDates(summary.filter((r) => r.series === name));
  }, [summary, series]);
}

/** The chart publishes its key dates here so the inspector never re-queries. */
const useSeason = create<{ kd: KeyDates | null; series: string | null; loaded: boolean }>(() => ({
  kd: null,
  series: null,
  loaded: false,
}));

export function TimeSeriesView() {
  const site = useActiveSite();
  const ts = useAppStore((s) => s.timeseries);
  const update = useAppStore((s) => s.updateTimeseries);
  const catalogIndex = useAppStore((s) => s.catalogIndex);
  const dark = useDark();
  const chartRef = useRef<PlotlyHandle>(null);
  const lineState = useTimeseriesData();
  const yearsState = useYearsData();
  const regionsState = useRegionsData();
  const chart = ts.chart;
  const comparing = ts.compareRegions && chart === 'line';
  const state = comparing ? regionsState : usesYears(chart) ? yearsState : lineState;
  useEffect(() => {
    useRegionResults.setState({ loaded: comparing ? regionsState.data : null });
  }, [comparing, regionsState.data]);

  const kd = useKeyDates(lineState.data?.summary, ts.series);
  const domRef = useRef<HTMLDivElement>(null);
  // The plotted date extent, so the ribbon shares the chart's x axis.
  const ribbonDomain = useMemo<[string, string] | null>(() => {
    const rows = lineState.data?.summary;
    if (!rows?.length) return null;
    let a = rows[0].date;
    let b = rows[0].date;
    for (const r of rows) {
      if (r.date < a) a = r.date;
      if (r.date > b) b = r.date;
    }
    return [a, b];
  }, [lineState.data?.summary]);
  useEffect(() => {
    useSeason.setState({ kd, series: primarySeries(ts.series), loaded: Boolean(lineState.data) });
  }, [kd, ts.series, lineState.data]);

  const individual = Boolean(
    lineState.data?.usedSelection && lineState.data.bundle.pixelsLoaded <= LABELLED_PIXEL_LIMIT,
  );

  const pixelPlot = useMemo(
    () =>
      lineState.data && chart === 'line' && ts.showPixels && !individual
        ? pixelLines(lineState.data.bundle)
        : null,
    [lineState.data, chart, ts.showPixels, individual],
  );

  const traces = useMemo<PlotData[]>(() => {
    if (comparing) {
      return regionsState.data ? buildRegionTraces(regionsState.data, { showMean: ts.showMean, showIqr: ts.showIqr }) : [];
    }
    if (chart === 'years') return yearsState.data ? buildYearTraces(yearsState.data, ts.series, dark) : [];
    if (!lineState.data) return [];
    if (chart === '3d') return build3dTraces(lineState.data.bundle, dark);
    return buildLineTraces(lineState.data, {
      seriesOrder: ts.series,
      dark,
      pixelLines: pixelPlot?.lines ?? [],
      individual,
      showMean: ts.showMean,
      showIqr: ts.showIqr,
    });
  }, [chart, yearsState.data, lineState.data, ts.series, dark, pixelPlot, individual, ts.showMean, ts.showIqr, comparing, regionsState.data]);

  const layout = useMemo(() => {
    const base = plotTheme(dark);
    if (chart === '3d') {
      return {
        ...base,
        margin: { l: 0, r: 0, t: MODEBAR_BAND, b: 0 },
        scene: {
          xaxis: { title: { text: 'Date' }, color: dark ? '#98a3b3' : '#666d7a' },
          yaxis: { title: { text: 'Pixel' }, color: dark ? '#98a3b3' : '#666d7a' },
          zaxis: { title: { text: 'EVI' }, color: dark ? '#98a3b3' : '#666d7a' },
          camera: { eye: { x: 1.5, y: -1.6, z: 0.85 } },
          aspectratio: { x: 1.9, y: 1, z: 0.55 },
        },
        showlegend: false,
      };
    }
    const markers = chart === 'line' && !comparing && ts.showKeyDates && ts.showMean && kd ? keyDateMarkers(kd, dark) : null;
    return {
      ...base,
      hovermode: 'x unified',
      xaxis: {
        ...(base.xaxis as object),
        title: { text: chart === 'years' ? 'Day of year' : 'Date' },
        type: 'date',
        ...(chart === 'years' ? { tickformat: '%b', hoverformat: '%b %-d' } : {}),
      },
      yaxis: { ...(base.yaxis as object), title: { text: 'EVI' } },
      ...(markers ?? {}),
    };
  }, [dark, chart, ts.showKeyDates, ts.showMean, kd, comparing]);

  const siteId = site?.manifest.siteId ?? '';
  const siteName = catalogIndex.get(siteId)?.site_name;

  /** What the figure shows, in words: shared by the export title and the caption. */
  const describe = useCallback((): { title: string; subtitle: string; caption: string } | null => {
    if (comparing) {
      const d = regionsState.data;
      if (!d) return null;
      const range = ts.dateRange ? `${ts.dateRange[0]} to ${ts.dateRange[1]}` : `${d.year}`;
      return describeRegions(d, { siteId, siteName, range });
    }
    // Name what is drawn, not what the filters ask for: a reload may still be running.
    const drawn =
      chart === 'years'
        ? [...new Set(yearsState.data?.summary.map((r) => r.series) ?? [])]
        : (lineState.data?.bundle.seriesNames ?? []);
    const seriesLabel = (drawn.length ? drawn : ts.series).join(' + ');
    const place = siteName ? `${siteId} (${siteName})` : siteId;
    if (chart === 'years') {
      const d = yearsState.data;
      if (!d) return null;
      const sample = d.usedSelection
        ? `${formatCount(d.pixels)} selected pixels`
        : `${ofAvailable(d.pixels, d.availablePixels)} pixels (random sample, seed ${ts.sampleSeed})`;
      return {
        title: `${siteId} · ${seriesLabel} EVI · ${d.years[0]}–${d.years[d.years.length - 1]}`,
        subtitle: `${siteName ? `${siteName} · ` : ''}daily mean per year · ${sample}`,
        caption:
          `Daily mean ${seriesLabel} EVI at ${place}, one line per year (${d.years.join(', ')}), ` +
          `plotted on a shared January to December axis. Each line averages the same ${sample}. ` +
          'Source: WetLSP pixels_timeseries.',
      };
    }
    const d = lineState.data;
    if (!d || ts.year === null) return null;
    const range = ts.dateRange ? `${ts.dateRange[0]} to ${ts.dateRange[1]}` : `${ts.year}`;
    const sample = d.usedSelection
      ? `${formatCount(d.bundle.pixelsLoaded)} selected pixels`
      : `${ofAvailable(d.bundle.pixelsLoaded, d.availablePixels)} pixels (random sample, seed ${ts.sampleSeed})`;
    const layers = [
      ts.showMean && 'the daily mean (bold line)',
      ts.showIqr && chart === 'line' && 'the interquartile range across pixels (band)',
      ts.showPixels && chart === 'line' && !individual && 'individual pixel trajectories (thin lines)',
      individual && 'each selected pixel as its own line',
    ].filter(Boolean);
    const kdText =
      kd && ts.showKeyDates && chart === 'line'
        ? ` Estimated from the ${primarySeries(ts.series)} mean at ${kd.fraction * 100}% of amplitude: ` +
          `${kd.greenUp ? `green-up ${kd.greenUp.date}, ` : ''}` +
          (kd.peakAtEdge
            ? `highest value ${kd.peak.value.toFixed(3)} on ${kd.peak.date}, at the ${kd.peakAtEdge} of the data, so the seasonal peak lies outside the range and the dates are provisional`
            : `peak ${kd.peak.value.toFixed(3)} on ${kd.peak.date}`) +
          `${kd.greenDown ? `, green-down ${kd.greenDown.date}` : ''}.`
        : '';
    return {
      title: `${siteId} · ${seriesLabel} EVI · ${range}`,
      subtitle: `${siteName ? `${siteName} · ` : ''}${sample}`,
      caption:
        `${chart === '3d' ? 'Surface of' : 'Time series of'} ${seriesLabel} EVI at ${place}, ${range}, ` +
        `for ${sample}${layers.length && chart !== '3d' ? `, showing ${layers.join(', ')}` : ''}.${kdText} ` +
        'Source: WetLSP pixels_timeseries.',
    };
  }, [chart, yearsState.data, lineState.data, ts, siteId, siteName, individual, kd, comparing, regionsState.data]);

  if (!site) {
    return (
      <div className="card h-full">
        <EmptyState
          icon={<LineChart size={26} />}
          title="No site open"
          body="Import a WetLSP site folder to plot its EVI trajectories."
        />
      </div>
    );
  }

  if (!site.manifest.timeseries) {
    return (
      <div className="card h-full">
        <EmptyState
          icon={<LineChart size={26} />}
          title="This site has no time series table"
          body={`The imported folder had no \`${site.manifest.siteId.replace(/-/g, '_')}_pixels_timeseries.parquet\`, so there is nothing to plot here. Import the site again with that file to see its EVI time series. The Phenometrics and Overview views still work.`}
        />
      </div>
    );
  }

  return (
    <div className="card flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Segmented<TimeseriesChart>
            size="sm"
            value={chart}
            // Region comparison is a line chart; another chart type leaves it.
            onChange={(v) => update(v === 'line' ? { chart: v } : { chart: v, compareRegions: false })}
            options={[
              { value: 'line', label: 'Line', title: 'Daily mean, IQR band and key dates' },
              { value: 'years', label: 'Overlay', title: 'Each year’s daily mean on one calendar' },
              { value: 'multiples', label: 'By year', title: 'One small chart per year, shared scale, linked hover' },
              { value: 'calendar', label: 'Calendar', title: 'The selected year as a day-by-day heatmap' },
              { value: '3d', label: '3D', title: 'The same data as a surface over date × pixel' },
            ]}
          />
          {chart === 'line' && (
            <div className="flex items-center gap-1" role="group" aria-label="Chart layers">
              <LayerChip on={ts.showMean} onClick={() => update({ showMean: !ts.showMean })} label="Mean" />
              <LayerChip on={ts.showIqr} onClick={() => update({ showIqr: !ts.showIqr })} label="IQR band" />
              {!comparing && (
                <>
                  <LayerChip
                    on={ts.showPixels}
                    onClick={() => update({ showPixels: !ts.showPixels })}
                    label="Pixels"
                    title={individual ? 'Selected pixels are already drawn individually' : 'Every sampled pixel as a thin line'}
                  />
                  <LayerChip
                    on={ts.showKeyDates}
                    onClick={() => update({ showKeyDates: !ts.showKeyDates })}
                    label="Key dates"
                    title="Green-up, peak and green-down estimated from the mean line"
                  />
                </>
              )}
              {comparing && (
                <Chip tone="accent" title="Each line is one region from the Pixel Map">
                  <Shapes size={11} /> {regionsState.data?.regions.length ?? '…'} regions
                </Chip>
              )}
            </div>
          )}
          {state.loading && (
            <Chip tone="accent">
              <RefreshCw size={11} className="animate-spin" />
              {state.progress?.detail ?? 'Loading'}
            </Chip>
          )}
        </div>
        <ExportButtons
          chart={chart}
          regionsData={comparing ? regionsState.data : null}
          lineData={lineState.data}
          ready={Boolean(state.data)}
          domRef={domRef}
          chartRef={chartRef}
          describe={describe}
        />
      </div>

      {pixelPlot?.simplified && (
        <div className="border-b border-[var(--border)] px-4 py-1.5 text-[11.5px] text-[var(--text-muted)]">
          Trajectory preview: all {formatCount(lineState.data!.bundle.pixelsLoaded)} pixels, {formatCount(pixelPlot.points)} points preserving endpoints and local extremes. Mean, IQR and CSV include every loaded observation.
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {state.error && !state.data ? (
          <ErrorPanel message={state.error} onRetry={state.reload} />
        ) : !state.data && state.loading ? (
          <LoadingPanel progress={state.progress} onCancel={state.cancel} label="Querying pixels" />
        ) : !state.data ? (
          <EmptyState
            icon={<LineChart size={24} />}
            title="Nothing plotted yet"
            body={comparing ? 'Turn on regions in the Pixel Map inspector.' : 'Choose a year and a series in the inspector.'}
          />
        ) : chart === 'multiples' && yearsState.data ? (
          <div ref={domRef} className="panel-reveal absolute inset-0 bg-[var(--bg-elevated)]">
            <YearMultiples
              summary={yearsState.data.summary}
              years={yearsState.data.years}
              series={primarySeries(ts.series) ?? 'spline'}
              color={seriesColor(primarySeries(ts.series) ?? 'spline', dark)}
              activeYear={ts.year}
              onPick={(y) => update({ year: y, chart: 'line' })}
            />
          </div>
        ) : chart === 'calendar' && lineState.data && ts.year !== null ? (
          <div ref={domRef} className="panel-reveal absolute inset-0 bg-[var(--bg-elevated)]">
            <CalendarHeatmap
              summary={lineState.data.summary}
              year={ts.year}
              series={ts.series.includes('raw') ? 'raw' : (primarySeries(ts.series) ?? 'spline')}
            />
          </div>
        ) : (
          <PlotlyChart
            ref={chartRef}
            data={traces}
            layout={layout}
            config={PLOT_CONFIG}
            className="absolute inset-0 p-1"
          />
        )}
      </div>

      {chart === 'line' && !comparing && kd && ribbonDomain && (
        <SeasonRibbon kd={kd} domain={ribbonDomain} series={primarySeries(ts.series) ?? 'spline'} />
      )}

      <StatusFooter seed={ts.sampleSeed} chart={chart} lineState={lineState} yearsState={yearsState} regionsState={comparing ? regionsState : null} />
    </div>
  );
}

function LayerChip({ on, onClick, label, title }: { on: boolean; onClick: () => void; label: string; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      title={title}
      className={
        on
          ? 'chip border-[color-mix(in_oklab,var(--accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--accent)_12%,transparent)] text-[var(--accent)]'
          : 'chip text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
      }
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: on ? 'var(--accent)' : 'var(--border-strong)' }}
      />
      {label}
    </button>
  );
}

/* ------------------------------------------------------------- building */

function buildLineTraces(
  loaded: Loaded,
  opts: {
    seriesOrder: string[];
    dark: boolean;
    pixelLines: PixelLine[];
    individual: boolean;
    showMean: boolean;
    showIqr: boolean;
  },
): PlotData[] {
  const { bundle, summary } = loaded;
  const { seriesOrder, dark } = opts;
  const traces: PlotData[] = [];
  const bySeries = new Map<string, DailySummaryRow[]>();
  for (const r of summary) {
    const list = bySeries.get(r.series);
    if (list) list.push(r);
    else bySeries.set(r.series, [r]);
  }

  // IQR band per series, drawn first so every line sits on top of it.
  if (opts.showIqr) {
    for (const name of seriesOrder) {
      const rows = bySeries.get(name);
      if (!rows?.length) continue;
      const color = seriesColor(name, dark);
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `${name} q25`,
        x: rows.map((r) => r.date),
        y: rows.map((r) => r.q25),
        line: { width: 0 },
        hoverinfo: 'skip',
        showlegend: false,
        legendgroup: `${name}-iqr`,
      });
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `${name} · IQR`,
        x: rows.map((r) => r.date),
        y: rows.map((r) => r.q75),
        line: { width: 0 },
        fill: 'tonexty',
        fillcolor: hexWithAlpha(color, 0.16),
        hoverinfo: 'skip',
        legendgroup: `${name}-iqr`,
      });
    }
  }

  // Spaghetti: one WebGL trace per series, pixels separated by a null gap so a
  // single trace can hold thousands of independent lines.
  for (const { series: name, x, y } of opts.pixelLines) {
    traces.push({
      type: 'scattergl',
      mode: 'lines',
      name: `${name} · pixels`,
      x,
      y,
      line: { color: seriesColor(name, dark), width: 0.7 },
      opacity: 0.09,
      hoverinfo: 'skip',
      showlegend: true,
      legendgroup: `${name}-pixels`,
    });
  }

  // A handful of selected pixels: each its own labelled line.
  if (opts.individual) {
    const colourOf = new Map<number, number>();
    for (let start = 0; start < bundle.rows;) {
      let end = start + 1;
      while (end < bundle.rows && bundle.pixelId[end] === bundle.pixelId[start] &&
        bundle.seriesIdx[end] === bundle.seriesIdx[start]) end++;
      const series = bundle.seriesNames[bundle.seriesIdx[start]];
      const id = bundle.pixelId[start];
      const x: string[] = [];
      const y: number[] = [];
      for (let i = start; i < end; i++) {
        x.push(isoFromMs(bundle.time[i]));
        y.push(bundle.evi[i]);
      }
      traces.push({
        type: 'scatter',
        mode: series === 'raw' ? 'lines+markers' : 'lines',
        name: `pixel ${id}${seriesOrder.length > 1 ? ` · ${series}` : ''}`,
        x,
        y,
        line: { color: lineColor(colourOf.get(id) ?? colourOf.set(id, colourOf.size).get(id)!, dark), width: 1.4, dash: series === 'raw' && seriesOrder.length > 1 ? 'dot' : 'solid' },
        marker: { size: 4 },
        hovertemplate: `pixel ${id} · ${series} %{y:.4f}<extra></extra>`,
      });
      start = end;
    }
  }

  if (opts.showMean) {
    for (const name of seriesOrder) {
      const rows = bySeries.get(name);
      if (!rows?.length) continue;
      const raw = name === 'raw';
      traces.push({
        type: 'scatter',
        mode: raw ? 'lines+markers' : 'lines',
        name: `${name} · daily mean`,
        x: rows.map((r) => r.date),
        y: rows.map((r) => r.mean),
        line: {
          color: opts.individual ? (dark ? '#e8ecf2' : '#14181f') : seriesColor(name, dark),
          width: opts.individual ? 2.2 : 2.4,
          dash: opts.individual ? 'dash' : 'solid',
        },
        marker: { size: 4.5 },
        customdata: rows.map((r) => [r.q25, r.q75, r.n]),
        hovertemplate:
          `<b>${name}</b> mean %{y:.4f}` +
          '<br>IQR %{customdata[0]:.4f} – %{customdata[1]:.4f}' +
          '<br>%{customdata[2]} pixels<extra></extra>',
      });
    }
  }

  return traces;
}

/** Vertical markers and labels for green-up, peak and green-down. */
function keyDateMarkers(kd: KeyDates, dark: boolean): { shapes: unknown[]; annotations: unknown[] } {
  const ink = dark ? '#cbd5e1' : '#475569';
  const points = [
    kd.greenUp && { ...kd.greenUp, label: 'green-up' },
    { ...kd.peak, label: `${kd.peakAtEdge ? 'highest' : 'peak'} ${kd.peak.value.toFixed(3)}` },
    kd.greenDown && { ...kd.greenDown, label: 'green-down' },
  ].filter((p): p is { date: string; value: number; label: string } => Boolean(p));
  return {
    shapes: points.map((p) => ({
      type: 'line',
      xref: 'x',
      yref: 'paper',
      x0: p.date,
      x1: p.date,
      y0: 0,
      y1: 1,
      line: { color: ink, width: 1, dash: 'dot' },
      layer: 'below',
    })),
    annotations: points.map((p) => ({
      x: p.date,
      y: 1,
      xref: 'x',
      yref: 'paper',
      yanchor: 'bottom',
      showarrow: false,
      text: `${p.label}<br><span style="font-size:10px">${new Date(`${p.date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>`,
      font: { size: 10.5, color: ink },
      bgcolor: dark ? 'rgba(11,15,20,0.75)' : 'rgba(255,255,255,0.8)',
    })),
  };
}

/** One daily-mean line per year, all placed on the calendar of leap year 2000. */
function buildYearTraces(loaded: YearsLoaded, seriesOrder: string[], dark: boolean): PlotData[] {
  const traces: PlotData[] = [];
  const latest = loaded.years[loaded.years.length - 1];
  loaded.years.forEach((year, yi) => {
    for (const name of seriesOrder) {
      const rows = loaded.summary.filter((r) => r.series === name && r.date.startsWith(`${year}-`));
      if (rows.length === 0) continue;
      traces.push({
        type: 'scatter',
        mode: name === 'raw' ? 'lines+markers' : 'lines',
        name: seriesOrder.length > 1 ? `${year} · ${name}` : String(year),
        x: rows.map((r) => `2000${r.date.slice(4)}`),
        y: rows.map((r) => r.mean),
        line: {
          color: lineColor(yi, dark),
          width: year === latest ? 2.6 : 1.6,
          dash: name === 'raw' && seriesOrder.length > 1 ? 'dot' : 'solid',
        },
        marker: { size: 4 },
        customdata: rows.map((r) => [r.date, r.n]),
        hovertemplate: `<b>${year}</b> ${name} %{y:.4f}<br>%{customdata[1]} pixels<extra></extra>`,
      });
    }
  });
  return traces;
}

/** The same filtered rows as a surface over date × pixel. */
function build3dTraces(bundle: TimeseriesBundle, dark: boolean): PlotData[] {
  const MAX_PIXELS = 150;
  const MAX_DATES = 220;

  const times = [...new Set(Array.from(bundle.time))].sort((a, b) => a - b);
  const pixels = [...new Set(Array.from(bundle.pixelId))].sort((a, b) => a - b);
  const tStep = Math.ceil(times.length / MAX_DATES);
  const pStep = Math.ceil(pixels.length / MAX_PIXELS);
  const keptTimes = times.filter((_, i) => i % tStep === 0);
  const keptPixels = pixels.filter((_, i) => i % pStep === 0);
  const tIndex = new Map(keptTimes.map((t, i) => [t, i]));
  const pIndex = new Map(keptPixels.map((p, i) => [p, i]));

  const z: Array<Array<number | null>> = keptPixels.map(() =>
    new Array<number | null>(keptTimes.length).fill(null),
  );
  for (let i = 0; i < bundle.rows; i++) {
    const pi = pIndex.get(bundle.pixelId[i]);
    const ti = tIndex.get(bundle.time[i]);
    if (pi === undefined || ti === undefined) continue;
    z[pi][ti] = bundle.evi[i];
  }

  return [
    {
      type: 'surface',
      z,
      x: keptTimes.map((t) => isoFromMs(t)),
      y: keptPixels,
      colorscale: [
        [0, dark ? '#0b2b2b' : '#f7fcf5'],
        [0.35, '#74c476'],
        [0.7, '#238b45'],
        [1, '#00441b'],
      ],
      showscale: true,
      colorbar: { title: { text: 'EVI' }, thickness: 10, len: 0.6, outlinewidth: 0 },
      contours: { z: { show: true, usecolormap: true, project: { z: false } } },
      hovertemplate: 'pixel %{y}<br>%{x}<br>EVI %{z:.4f}<extra></extra>',
    },
  ];
}

function hexWithAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/* ----------------------------------------------------------------- seed */

/**
 * The sample's seed, editable: type a colleague's seed to plot exactly the
 * pixels their figure used. Committed on Enter or blur, not per keystroke.
 */
function SeedRow({ seed, onChange }: { seed: number; onChange: (seed: number) => void }) {
  const [draft, setDraft] = useState(String(seed));
  useEffect(() => setDraft(String(seed)), [seed]);
  const commit = () => {
    const n = Number(draft.trim());
    if (Number.isInteger(n) && n >= 0 && n <= 0xffff_ffff) {
      if (n !== seed) onChange(n);
    } else {
      setDraft(String(seed));
    }
  };
  return (
    <div className="mt-2 flex items-center gap-2">
      <label htmlFor="ts-sample-seed" className="shrink-0 text-[12px] font-medium text-[var(--text-muted)]">
        Seed
      </label>
      <input
        id="ts-sample-seed"
        name="sample-seed"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        className="h-7 w-0 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[12.5px] tabular-nums text-[var(--text)]"
        aria-describedby="ts-sample-seed-hint"
      />
      <Button size="sm" icon={<Shuffle size={13} />} onClick={() => onChange(newSeed())} title="Plot a different random set of pixels">
        New sample
      </Button>
      {seed !== DEFAULT_SAMPLE_SEED && (
        <Button size="sm" variant="ghost" onClick={() => onChange(DEFAULT_SAMPLE_SEED)} title={`Back to the default seed, ${DEFAULT_SAMPLE_SEED}`}>
          Reset
        </Button>
      )}
      <span id="ts-sample-seed-hint" className="sr-only">
        The same seed always draws the same pixels.
      </span>
    </div>
  );
}

/* --------------------------------------------------------------- footer */

function StatusFooter({
  chart,
  lineState,
  yearsState,
  regionsState,
  seed,
}: {
  seed: number;
  chart: TimeseriesChart;
  lineState: ReturnType<typeof useTimeseriesData>;
  yearsState: ReturnType<typeof useYearsData>;
  regionsState: ReturnType<typeof useRegionsData> | null;
}) {
  const parts: string[] = [];
  let sampled = false;
  const state = regionsState ?? (usesYears(chart) ? yearsState : lineState);
  if (regionsState) {
    const d = regionsState.data;
    if (d) {
      parts.push(`${d.regions.length} regions`);
      parts.push(`${formatCount(d.regions.reduce((n, r) => n + r.sampleSize, 0))} pixels plotted`);
      const big = d.regions.filter((r) => r.sampleSize < r.poolSize).length;
      if (big) parts.push(`${big} sampled at random`);
    }
  } else if (usesYears(chart) && yearsState.data) {
    const d = yearsState.data;
    parts.push(`${d.years.length} years`);
    parts.push(d.usedSelection ? `${formatCount(d.pixels)} selected pixels` : `${ofAvailable(d.pixels, d.availablePixels)} pixels sampled`);
    parts.push(`${formatCount(d.summary.length)} daily means`);
    sampled = !d.usedSelection && (d.availablePixels === null || d.availablePixels > d.pixels);
  } else if (chart !== 'years' && lineState.data) {
    const d = lineState.data;
    parts.push(`${formatCount(d.bundle.rows)} rows`);
    parts.push(
      d.usedSelection
        ? `${formatCount(d.bundle.pixelsLoaded)} selected pixels`
        : `${ofAvailable(d.bundle.pixelsLoaded, d.availablePixels)} pixels sampled`,
    );
    if (d.summary.length) parts.push(`${formatCount(d.summary.length)} daily aggregates`);
    sampled = !d.usedSelection && (d.availablePixels === null || d.availablePixels > d.bundle.pixelsLoaded);
  }

  return (
    <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-2 text-[11.5px] text-[var(--text-muted)]">
      <span className="truncate">{parts.join(' · ') || 'Nothing loaded yet'}</span>
      {sampled && (
        <span className="shrink-0 tabular-nums text-[var(--text-faint)]" title="A random sample of the site's pixels. The same seed always draws the same pixels; change it or raise Max pixels in the details panel.">
          Random sample · seed {seed}
        </span>
      )}
      {state.error && state.data && (
        <span className="shrink-0 text-amber-600 dark:text-amber-400">{state.error}</span>
      )}
    </div>
  );
}

function ExportButtons({
  chart,
  regionsData,
  lineData,
  ready,
  chartRef,
  domRef,
  describe,
}: {
  chart: TimeseriesChart;
  regionsData: RegionsLoaded | null;
  lineData: Loaded | null;
  ready: boolean;
  chartRef: React.RefObject<PlotlyHandle | null>;
  /** The figure element for views drawn in SVG/HTML rather than Plotly. */
  domRef: React.RefObject<HTMLDivElement | null>;
  describe: () => { title: string; subtitle: string; caption: string } | null;
}) {
  const site = useActiveSite();
  const ts = useAppStore((s) => s.timeseries);
  const toast = useAppStore((s) => s.toast);
  const compared = useComparedRegions();
  const d = lineData;

  const baseName = useCallback(
    (ext: string, extra?: string) =>
      timestampedName(
        [site?.manifest.siteId, 'evi', regionsData ? 'regions' : null, chart === 'years' ? 'years' : ts.year, ts.series.join('-'), extra],
        ext,
      ),
    [site, chart, ts.year, ts.series, regionsData],
  );

  const render = useCallback(
    async (opts: ExportOptions = {}) => {
      if (chart === 'multiples' || chart === 'calendar') {
        if (!domRef.current) throw new Error('The figure is not ready to export yet.');
        return elementToBlob(domRef.current, exportBackground());
      }
      const handle = chartRef.current;
      if (!handle) throw new Error('The chart is not ready to export yet.');
      const words = describe();
      return dataUrlToBlob(
        await handle.toImage({
          title: words?.title,
          subtitle: words?.subtitle,
          background: exportBackground(),
          ...opts,
        }),
      );
    },
    [chartRef, describe, chart, domRef],
  );

  const exportRows = useCallback(() => {
    if (!d) return;
    const b = d.bundle;
    const rows: Array<Array<unknown>> = new Array(b.rows);
    for (let i = 0; i < b.rows; i++) {
      // Values are stored as Float32; 7 significant digits is exactly what they hold.
      rows[i] = [b.pixelId[i], b.seriesNames[b.seriesIdx[i]], isoFromMs(b.time[i]), Number(b.evi[i].toPrecision(7))];
    }
    downloadCsv(
      timestampedName([site?.manifest.siteId, 'evi-pixels', ts.year], 'csv'),
      ['pixel_id', 'series', 'date', 'evi'],
      rows,
    );
  }, [d, site, ts.year]);

  const exportSummary = useCallback(() => {
    if (!d) return;
    downloadCsv(
      timestampedName([site?.manifest.siteId, 'evi-daily', ts.year], 'csv'),
      ['date', 'series', 'mean', 'q25', 'q75', 'n_pixels'],
      d.summary.map((r) => [r.date, r.series, r.mean, r.q25, r.q75, r.n]),
    );
  }, [d, site, ts.year]);

  const flat = (chart !== '3d') && chart !== 'multiples' && chart !== 'calendar';
  return (
    <FigureMenu
      disabled={!ready}
      actions={{
        save: async () => downloadBlob(await render(), baseName('png')),
        copy: () => copyImage(render()),
        caption: () => describe()?.caption ?? null,
      }}
      items={[
        ...(flat
          ? [
              {
                label: 'SVG (vector, for papers)',
                hint: '.svg',
                icon: <FileImage size={13} />,
                run: async () => downloadBlob(await render({ format: 'svg', scale: 1 }), baseName('svg')),
              },
            ]
          : []),
        ...(chart === 'multiples' || chart === 'calendar' ? [] : [{
          label: 'PNG for slides',
          hint: '1920×1080',
          icon: <Presentation size={13} />,
          run: async () => downloadBlob(await render({ width: 1920, height: 1080, scale: 1 }), baseName('png', 'slide')),
        }]),
        ...(regionsData
          ? [
              {
                label: 'Daily mean + IQR by region',
                hint: 'CSV',
                icon: <Table size={13} />,
                run: () => exportRegionSummary(regionsData, site?.manifest.siteId ?? 'site'),
              },
              {
                label: 'Every observation by region',
                hint: 'CSV',
                icon: <Boxes size={13} />,
                run: () =>
                  void exportRegionObservations(regionsData, compared, {
                    siteId: site?.manifest.siteId ?? '',
                    dateRange: ts.dateRange,
                  }).catch((err) =>
                    toast({ kind: 'error', title: 'Export failed', detail: err instanceof Error ? err.message : String(err) }),
                  ),
              },
            ]
          : chart !== 'years'
          ? [
              { label: 'Daily mean + IQR', hint: 'CSV', icon: <Table size={13} />, run: exportSummary, disabled: !d },
              { label: 'Every pixel observation', hint: 'CSV', icon: <Boxes size={13} />, run: exportRows, disabled: !d },
            ]
          : []),
      ]}
    />
  );
}

/* ------------------------------------------------------------ inspector */

/** Season numbers read off the plotted mean line. Shares the chart's query cache. */
function SeasonCard() {
  const { kd, series, loaded } = useSeason();
  const fmt = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const doy = (iso: string) =>
    Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(Number(iso.slice(0, 4)), 0, 1)) / 86_400_000) + 1;

  return (
    <Card
      title="Season"
      subtitle={loaded ? `From the ${series} daily mean` : undefined}
    >
      {!loaded ? (
        <p className="text-[12px] text-[var(--text-muted)]">Waiting for the chart…</p>
      ) : !kd ? (
        <p className="text-[12px] leading-snug text-[var(--text-muted)]">
          No clear seasonal rise and fall in this range.
        </p>
      ) : (
        <>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12px]">
          {[
            ['Green-up', kd.greenUp ? `${fmt(kd.greenUp.date)} · DOY ${doy(kd.greenUp.date)}` : '—'],
            [peakLabel(kd), `${fmt(kd.peak.date)} · ${kd.peak.value.toFixed(3)}`],
            ['Green-down', kd.greenDown ? `${fmt(kd.greenDown.date)} · DOY ${doy(kd.greenDown.date)}` : '—'],
            ['Season length', kd.seasonDays !== null ? `${kd.seasonDays} days` : '—'],
            ['Amplitude', `${kd.peakAtEdge ? '≥ ' : ''}${kd.amplitude.toFixed(3)}`],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-[11px] text-[var(--text-faint)]">{k}</dt>
              <dd className="font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        {kd.peakAtEdge && (
          <p className="mt-3 rounded-[6px] bg-amber-500/10 px-2 py-1.5 text-[11.5px] leading-snug text-amber-800 dark:text-amber-300">
            {kd.peakAtEdge === 'end'
              ? `The data stops on ${fmt(kd.lastDate)} while EVI is still near its high, so the real peak is later.`
              : 'EVI is already near its high where the data starts, so the real peak is earlier.'}{' '}
            Treat amplitude and green-up as provisional.
          </p>
        )}
        </>
      )}
    </Card>
  );
}

export function TimeSeriesInspector() {
  const site = useActiveSite();
  const ts = useAppStore((s) => s.timeseries);
  const update = useAppStore((s) => s.updateTimeseries);
  const selection = useAppStore((s) => s.selection);
  const setView = useAppStore((s) => s.setView);
  const compared = useComparedRegions();
  const [pixelDraft, setPixelDraft] = useState<number | null>(null);

  if (!site?.facts) {
    return (
      <EmptyState compact title="No site loaded" body="Import a dataset to see its controls." />
    );
  }

  const facts = site.facts;
  const draft = pixelDraft ?? ts.maxPixels;
  const dateBounds: [string, string] | null =
    facts.dateMin && facts.dateMax ? [facts.dateMin, facts.dateMax] : null;
  const yearBounds: [string, string] | null =
    ts.year !== null ? [`${ts.year}-01-01`, `${ts.year}-12-31`] : dateBounds;

  return (
    <div className="space-y-3">
      <Card title="Filters">
        <div className="space-y-3.5">
          <Field label="Year" htmlFor="ts-year">
            <div className="flex flex-wrap gap-1.5">
              {facts.years.map((y) => (
                <button
                  key={y}
                  onClick={() => update({ year: y, dateRange: null })}
                  className={
                    y === ts.year
                      ? 'chip border-[color-mix(in_oklab,var(--accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--accent)_14%,transparent)] text-[var(--accent)]'
                      : 'chip hover:bg-[var(--bg-hover)]'
                  }
                >
                  {y}
                </button>
              ))}
            </div>
          </Field>

          <Field label="Series">
            <div className="flex flex-wrap gap-1.5">
              {facts.series.map((s) => {
                const on = ts.series.includes(s);
                return (
                  <button
                    key={s}
                    onClick={() =>
                      update({
                        series: on
                          ? ts.series.filter((x) => x !== s)
                          : [...ts.series, s].sort((a, b) =>
                              a === 'spline' ? -1 : b === 'spline' ? 1 : a.localeCompare(b),
                            ),
                      })
                    }
                    className="chip"
                    style={
                      on
                        ? {
                            borderColor: seriesColor(s, document.documentElement.classList.contains('dark')),
                            color: seriesColor(s, document.documentElement.classList.contains('dark')),
                            background: 'transparent',
                          }
                        : undefined
                    }
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        background: on
                          ? seriesColor(s, document.documentElement.classList.contains('dark'))
                          : 'var(--border-strong)',
                      }}
                    />
                    {s}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field
            label="Max pixels"
            hint={`${formatCount(draft)} / ${formatCount(MAX_PIXEL_SAMPLE)}`}
          >
            <Slider
              min={25}
              max={MAX_PIXEL_SAMPLE}
              step={25}
              value={draft}
              disabled={ts.useSelection || ts.compareRegions}
              onChange={(v) => setPixelDraft(v)}
            />
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-[var(--text-faint)]">
                default {DEFAULT_PIXEL_SAMPLE}
              </span>
              {pixelDraft !== null && pixelDraft !== ts.maxPixels && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    update({ maxPixels: pixelDraft });
                    setPixelDraft(null);
                  }}
                >
                  Load {formatCount(pixelDraft)} pixels
                </Button>
              )}
            </div>
          </Field>

          {yearBounds && (
            <Field label="Date range">
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={ts.dateRange?.[0] ?? yearBounds[0]}
                  min={yearBounds[0]}
                  max={ts.dateRange?.[1] ?? yearBounds[1]}
                  onChange={(e) =>
                    update({ dateRange: [e.target.value, ts.dateRange?.[1] ?? yearBounds[1]] })
                  }
                  className="h-8 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[12.5px]"
                />
                <span className="text-[var(--text-faint)]">→</span>
                <input
                  type="date"
                  value={ts.dateRange?.[1] ?? yearBounds[1]}
                  min={ts.dateRange?.[0] ?? yearBounds[0]}
                  max={yearBounds[1]}
                  onChange={(e) =>
                    update({ dateRange: [ts.dateRange?.[0] ?? yearBounds[0], e.target.value] })
                  }
                  className="h-8 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[12.5px]"
                />
              </div>
              {ts.dateRange && (
                <button
                  onClick={() => update({ dateRange: null })}
                  className="pt-1 text-[11.5px] text-[var(--text-muted)] underline underline-offset-2 hover:text-[var(--text)]"
                >
                  Reset to the whole year
                </button>
              )}
            </Field>
          )}
        </div>
      </Card>

      <Card title="Pixel source">
        <Toggle
          checked={ts.useSelection}
          onChange={(v) => update({ useSelection: v, ...(v ? { compareRegions: false } : {}) })}
          label="Use the map selection"
          hint={
            selection.length
              ? `${formatCount(selection.length)} pixels selected`
              : 'Nothing selected yet'
          }
          disabled={selection.length === 0 && !ts.useSelection}
        />
        <Toggle
          checked={ts.compareRegions}
          onChange={(v) => update({ compareRegions: v, ...(v ? { useSelection: false, chart: 'line' as const } : {}) })}
          label="Compare regions"
          hint={
            compared.length
              ? `${compared.length} region${compared.length === 1 ? '' : 's'} switched on`
              : 'No regions yet'
          }
          disabled={compared.length === 0 && !ts.compareRegions}
        />
        {!ts.useSelection && !ts.compareRegions && (
          <SeedRow seed={ts.sampleSeed} onChange={(sampleSeed) => update({ sampleSeed })} />
        )}
        {selection.length === 0 && (
          <button
            onClick={() => setView('pixelmap')}
            className="mt-1.5 px-2 text-[11.5px] text-[var(--accent)] underline underline-offset-2"
          >
            Draw a selection on the Pixel Map →
          </button>
        )}
      </Card>

      {ts.chart === 'line' && (ts.compareRegions ? <RegionSeasonCard /> : <SeasonCard />)}

      <details className="group border-t border-[var(--border)] px-4 py-3">
        <summary className="cursor-pointer list-none text-[12px] font-medium marker:hidden">
          <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span> How to read it
        </summary>
        <ul className="mt-2 space-y-1.5 text-[12px] leading-snug text-[var(--text-muted)]">
          <li>The bold line is the daily mean.</li>
          <li>The shaded band is the interquartile range across the plotted pixels, for each day.</li>
          <li>
            Turn on Pixels to draw every sampled pixel as a thin line. Select 12 or fewer pixels on
            the map to get one labelled line each.
          </li>
          <li>
            Key dates mark the peak and where the mean crosses half its seasonal amplitude. They are
            a quick reading of the line; the Phenometrics layers hold the reference values.
          </li>
          <li>
            Compare regions draws one mean and band per Pixel Map region, in its map colour; n is
            how many of its pixels have data.
          </li>
          <li>
            spline is gap-filled, smoothed daily EVI. raw is EVI from each clear PlanetScope
            acquisition: sparser, unsmoothed and noisier, drawn as points.
          </li>
        </ul>
      </details>
    </div>
  );
}
