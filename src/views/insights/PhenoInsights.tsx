/**
 * Phenometrics "Insights": widgets chosen for the layer you picked. A date
 * layer asks when and how consistently; a greenness layer asks how much and
 * what drives it; QA asks how far to trust the rest; NumCycles asks how often
 * a second season happens; numObs asks whether there were enough clear days.
 *
 * Every number is computed over the site's cells for every imported year at
 * full resolution, optionally keeping only cells of a chosen QA class.
 */
import { useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { baseLayerName, layerInfo, layerLabel } from '@/lib/layers';
import { formatCount } from '@/lib/format';
import type { SiteManifest } from '@/lib/types';
import { Segmented } from '@/components/ui';
import { ErrorPanel } from '../shared';
import {
  doyLabel,
  Empty,
  Ridges,
  SeasonArc,
  SeasonProfile,
  SeasonSkeleton,
  TIMING,
  type YearSummary,
} from '../PhenoSeason';
import {
  QA_CLASSES,
  classShares,
  medianByClass,
  pairs,
  planInsights,
  qualityMask,
  summarize,
  summarizeDiff,
  unitsOf,
  useInsightData,
  valueFormat,
  type CellMask,
  type InsightData,
  type InsightPlan,
  type Paired,
  type Summary,
} from './data';

type Quality = 'all' | '2' | '1';

export function PhenoInsights({
  manifest,
  layer,
  available,
}: {
  manifest: SiteManifest;
  layer: string | null;
  available: string[];
}) {
  const plan = useMemo(() => (layer ? planInsights(layer, available) : null), [layer, available]);
  const data = useInsightData(manifest, plan);
  const [quality, setQuality] = useState<Quality>('all');
  const [focus, setFocus] = useState<number | null>(null);

  if (!layer || !plan) return <Empty text="Pick a layer in the details panel to see its insights." />;
  if (data.error && !data.data) return <ErrorPanel message={data.error} onRetry={data.reload} />;
  if (!data.data || data.loading) return <SeasonSkeleton detail={data.progress?.detail} />;

  const d = data.data;
  const filterable = Boolean(plan.qaLayer) && (plan.kind === 'timing' || plan.kind === 'greenness' || plan.kind === 'other');
  const maxClass = filterable && quality !== 'all' ? Number(quality) : null;
  const masks: Record<number, CellMask> = Object.fromEntries(
    d.years.map((y) => [y, qualityMask(plan.qaLayer ? d.byYear[y][plan.qaLayer] : null, maxClass)]),
  );
  const withData = d.years.filter((y) => d.byYear[y][layer]?.some(Number.isFinite));
  // Prefer the latest year with real cycles: a year whose cells are nearly all
  // QA 4 has values but no seasons, and would make a misleading first view.
  const seasonal = withData.filter((y) => (plan.kind === 'cycles' ? zeroShare(d.byYear[y][layer]) : (noCycleShare(d, plan, y) ?? 0)) < 0.5);
  const fallback = seasonal[seasonal.length - 1] ?? withData[withData.length - 1] ?? d.years[d.years.length - 1];
  const focusYear = focus !== null && d.years.includes(focus) ? focus : fallback;
  const noCycle = plan.kind !== 'qa' ? noCycleShare(d, plan, focusYear) : null;
  const ctx: Ctx = { plan, data: d, masks, focusYear, layer };

  return (
    <div className="panel-reveal @container h-full min-h-0 overflow-auto p-3">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-1">
        <div className="min-w-0">
          <div className="eyebrow">Insights for</div>
          <h3 className="mt-0.5 text-[17px] font-medium tracking-[-0.02em]">
            {layerLabel(layer)}
            <span className="ml-2 text-[12.5px] font-normal text-[var(--text-muted)]">{layerInfo(layer).description}</span>
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filterable && (
            <Segmented
              size="sm"
              value={quality}
              onChange={setQuality}
              options={[
                { value: 'all', label: 'All cells', title: 'Every cell with a valid estimate' },
                { value: '2', label: 'QA 1–2', title: 'High and moderate quality only' },
                { value: '1', label: 'QA 1', title: 'High quality only: spline fit r > 0.75, no gap over 30 days' },
              ]}
            />
          )}
          <div className="flex gap-1" role="group" aria-label="Focus year">
            {d.years.map((y) => (
              <button
                key={y}
                type="button"
                aria-pressed={y === focusYear}
                onClick={() => setFocus(y)}
                className={clsx(
                  'h-7 rounded-[8px] px-2.5 text-[12px] font-medium tabular-nums transition-colors',
                  y === focusYear ? 'bg-[var(--accent-fill)] text-[var(--accent-fill-text)]' : 'bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text)]',
                )}
              >
                {y}
              </button>
            ))}
          </div>
        </div>
      </div>

      {noCycle !== null && noCycle >= 0.5 && (
        <div role="note" className="mb-3 rounded-[12px] border border-[color-mix(in_oklab,#d9a441_45%,transparent)] bg-[color-mix(in_oklab,#d9a441_12%,transparent)] px-4 py-2.5 text-[12.5px]">
          <span className="font-medium">{pct(noCycle)} of {focusYear}’s cells are QA 4: no cycle detected, or the algorithm was not run.</span>{' '}
          <span className="text-[var(--text-muted)]">
            Their {layerLabel(layer)} values are not seasonal estimates, so comparisons with other years mostly reflect that, not a real change.
          </span>
        </div>
      )}

      {plan.kind === 'timing' && <TimingInsights {...ctx} onFocus={setFocus} />}
      {plan.kind === 'greenness' && <GreennessInsights {...ctx} />}
      {plan.kind === 'qa' && <QaInsights {...ctx} />}
      {plan.kind === 'cycles' && <CycleInsights {...ctx} />}
      {plan.kind === 'observations' && <ObservationInsights {...ctx} />}
      {plan.kind === 'other' && <GenericInsights {...ctx} />}
    </div>
  );
}

interface Ctx {
  plan: InsightPlan;
  data: InsightData;
  masks: Record<number, CellMask>;
  focusYear: number;
  layer: string;
}

/* =============================================================== timing */

function TimingInsights({ plan, data, masks, focusYear, layer, onFocus }: Ctx & { onFocus: (y: number) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const sx = plan.suffix;
  const base = baseLayerName(layer);
  const get = (y: number, l: string) => data.byYear[y][`${l}${sx}`];
  const per = data.years.map((y) => ({ year: y, s: summarize(data.byYear[y][layer], masks[y]) }));
  const rows: YearSummary[] = data.years.map((y) => ({
    year: y,
    timing: Object.fromEntries(TIMING.map((t) => [t, summarize(get(y, t), masks[y])]).filter(([, s]) => s)),
    layer: per.find((p) => p.year === y)!.s,
  }));
  const focusRow = rows.find((r) => r.year === focusYear) ?? null;
  const cur = per.find((p) => p.year === focusYear)?.s ?? null;
  const prevYear = previous(per, focusYear);

  // One calendar axis for the profile: the central 80% of every timing value.
  let lo = 1;
  let hi = 366;
  for (const r of rows) for (const t of TIMING) {
    const s = r.timing[t];
    if (!s) continue;
    lo = Math.min(lo, s.q10);
    hi = Math.max(hi, s.q90);
  }
  lo = Math.floor(lo / 15) * 15;
  hi = Math.ceil(hi / 15) * 15;

  const phases = data.years.map((y) => ({
    year: y,
    parts: [
      { key: 'up', label: 'Green-up', detail: 'OGI → OGMx', s: summarizeDiff(get(y, 'OGI'), get(y, 'OGMx'), masks[y]), color: 'var(--season-rise)' },
      { key: 'mat', label: 'Maturity', detail: 'OGMx → OGD', s: summarizeDiff(get(y, 'OGMx'), get(y, 'OGD'), masks[y]), color: 'var(--series-spline)' },
      { key: 'down', label: 'Green-down', detail: 'OGD → OGMn', s: summarizeDiff(get(y, 'OGD'), get(y, 'OGMn'), masks[y]), color: 'var(--season-fall)' },
    ],
    length: summarizeDiff(get(y, 'OGI'), get(y, 'OGMn'), masks[y]),
  }));
  const focusLength = phases.find((p) => p.year === focusYear)?.length ?? null;

  return (
    <>
      <KpiRow>
        <Kpi label={`Median ${base} · ${focusYear}`} value={cur ? doyLabel(cur.q50, focusYear) : '—'} sub={cur ? `Day of year ${Math.round(cur.q50)}` : 'No valid cells'} />
        <Kpi
          label={prevYear ? `Shift vs ${prevYear.year}` : 'Shift vs previous year'}
          value={cur && prevYear ? shiftDays(cur.q50 - prevYear.s.q50) : '—'}
          sub={prevYear ? 'Median, positive is later' : 'No earlier year'}
        />
        <Kpi label="Spread across cells" value={cur ? `${Math.round(cur.q75 - cur.q25)} d` : '—'} sub="Middle 50% of cells (IQR)" />
        <Kpi
          label="Season length"
          value={focusLength ? `${Math.round(focusLength.q50)} d` : '—'}
          sub={focusLength ? `OGI → OGMn, IQR ${Math.round(focusLength.q25)}–${Math.round(focusLength.q75)} d` : 'Needs OGI and OGMn'}
        />
      </KpiRow>
      <Grid>
        <Widget title={`Where ${base} sits in the season`} hint="Median per year · click a year" className="min-h-[250px]">
          <SeasonProfile rows={rows} lo={lo} hi={hi} active={focusYear} onPick={onFocus} hover={hover} onHover={setHover} highlight={base} />
        </Widget>
        <Widget title={`Season ring · ${focusYear}`} hint="Medians · January at the top" className="min-h-[250px]">
          {focusRow ? <SeasonArc row={focusRow} /> : <Empty text="No timing layers with valid cells." />}
        </Widget>
        <Widget title={`${base} anomaly`} hint="Median minus the all-year average · days">
          <AnomalyBars items={anomalies(per)} format={(v) => shiftDays(v)} positive="Later" negative="Earlier" />
        </Widget>
        <Widget title="Season phases" hint="Median days in each phase, cell by cell">
          <PhaseBars rows={phases} />
        </Widget>
        <Widget title={`${base} across years`} hint={`Distribution of ${unitsOf(layer) || 'values'} over cells`} wide className="min-h-[210px]">
          <Ridges rows={rows} layer={layer} />
        </Widget>
      </Grid>
    </>
  );
}

/* ============================================================ greenness */

function GreennessInsights({ plan, data, masks, focusYear, layer }: Ctx) {
  const sx = plan.suffix;
  const fmt = valueFormat(layer);
  const per = data.years.map((y) => ({ year: y, s: summarize(data.byYear[y][layer], masks[y]) }));
  const rows: YearSummary[] = per.map((p) => ({ year: p.year, timing: {}, layer: p.s }));
  const cur = per.find((p) => p.year === focusYear)?.s ?? null;
  const prevYear = previous(per, focusYear);
  const yr = data.byYear[focusYear];
  const length = seasonLength(yr[`OGI${sx}`], yr[`OGMn${sx}`]);
  const vsLength = pairs(length, yr[layer], masks[focusYear]);
  const byQa = plan.qaLayer ? medianByClass(yr[layer], yr[plan.qaLayer], [1, 2, 3, 4]) : null;
  const base = baseLayerName(layer);

  return (
    <>
      <KpiRow>
        <Kpi label={`Median ${base} · ${focusYear}`} value={cur ? fmt(cur.q50) : '—'} sub={cur ? `Mean ${fmt(cur.mean)}` : 'No valid cells'} />
        <Kpi
          label={prevYear ? `Change vs ${prevYear.year}` : 'Change vs previous year'}
          value={cur && prevYear && prevYear.s.q50 !== 0 ? pct((cur.q50 - prevYear.s.q50) / Math.abs(prevYear.s.q50), true) : '—'}
          sub="Median"
        />
        <Kpi
          label="Spatial variability"
          value={cur && cur.q50 !== 0 ? pct((cur.q75 - cur.q25) / Math.abs(cur.q50)) : '—'}
          sub="IQR as a share of the median"
        />
        <Kpi label="Valid cells" value={cur ? pct(cur.n / cur.total) : '—'} sub={cur ? `${formatCount(cur.n)} of ${formatCount(cur.total)}` : ''} />
      </KpiRow>
      <Grid>
        <Widget title={`${base} across years`} hint="Distribution over cells · median and 25–75%" wide className="min-h-[210px]">
          <Ridges rows={rows} layer={layer} />
        </Widget>
        <Widget title={`${base} anomaly`} hint="Median relative to the all-year average">
          <AnomalyBars items={anomalies(per, true)} format={(v) => pct(v, true)} positive="Above" negative="Below" />
        </Widget>
        <Widget
          title={`${base} vs season length · ${focusYear}`}
          hint={vsLength?.r !== null && vsLength?.r !== undefined ? `Pearson r = ${vsLength.r.toFixed(2)} · ${formatCount(vsLength.xs.length)} cells` : 'Cell by cell'}
        >
          {vsLength ? (
            <Density pair={vsLength} xLabel="Season length, OGI → OGMn (days)" yLabel={base} xfmt={(v) => Math.round(v).toString()} yfmt={fmt} />
          ) : (
            <Empty text="Needs OGI and OGMn for this year." />
          )}
        </Widget>
        {byQa && (
          <Widget title={`${base} by quality · ${focusYear}`} hint="Median and 25–75% per QA class">
            <ClassBars
              items={byQa.map((c) => ({ ...c, label: `QA ${c.value} · ${QA_CLASSES[c.value - 1].label}`, color: QA_CLASSES[c.value - 1].color }))}
              fmt={fmt}
              note="If low-quality cells differ a lot, filter to QA 1–2 above."
            />
          </Widget>
        )}
      </Grid>
    </>
  );
}

/* =================================================================== QA */

function QaInsights({ data, focusYear, layer }: Ctx) {
  const classes = QA_CLASSES.map((c) => c.value);
  const shares = data.years.map((y) => ({ year: y, s: classShares(data.byYear[y][layer], [...classes]) }));
  const share = (y: number, v: number) => shares.find((s) => s.year === y)?.s?.shares.find((c) => c.value === v)?.share ?? null;
  const cur = shares.find((s) => s.year === focusYear)?.s ?? null;
  const prevYear = [...shares].reverse().find((s) => s.year < focusYear && s.s);
  const high = share(focusYear, 1);
  const usable = high !== null ? high + (share(focusYear, 2) ?? 0) : null;
  const obs = data.byYear[focusYear].numObs ? medianByClass(data.byYear[focusYear].numObs, data.byYear[focusYear][layer], [...classes]) : null;

  return (
    <>
      <KpiRow>
        <Kpi label={`High quality · ${focusYear}`} value={high !== null ? pct(high) : '—'} sub="QA 1" />
        <Kpi label="Usable" value={usable !== null ? pct(usable) : '—'} sub="QA 1 or 2" />
        <Kpi label="No cycle" value={share(focusYear, 4) !== null ? pct(share(focusYear, 4)!) : '—'} sub="QA 4: none detected or not run" />
        <Kpi
          label={prevYear ? `High quality vs ${prevYear.year}` : 'High quality vs previous'}
          value={high !== null && prevYear ? points(high - share(prevYear.year, 1)!) : '—'}
          sub={cur ? `${formatCount(cur.n)} cells this year` : ''}
        />
      </KpiRow>
      <Grid>
        <Widget title="Quality mix by year" hint="Share of cells in each QA class" wide>
          <ShareBars rows={shares.map((s) => ({ year: s.year, s: s.s }))} classes={QA_CLASSES.map((c) => ({ value: c.value, label: `${c.value} ${c.label}`, color: c.color }))} />
        </Widget>
        {obs && (
          <Widget title={`Clear observations by QA class · ${focusYear}`} hint="Median days with clear views">
            <ClassBars
              items={obs.map((c) => ({ ...c, label: `QA ${c.value} · ${QA_CLASSES[c.value - 1].label}`, color: QA_CLASSES[c.value - 1].color }))}
              fmt={(v) => `${Math.round(v)} d`}
              note="Fewer clear days usually means wider gaps in the spline and a lower QA class."
            />
          </Widget>
        )}
        <Widget title="What the classes mean" hint="Per pixel and cycle">
          <dl className="space-y-2.5 px-4 pb-4 pt-1 text-[12.5px]">
            {QA_CLASSES.map((c) => (
              <div key={c.value} className="flex gap-3">
                <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: c.color }} />
                <div>
                  <dt className="font-medium">
                    {c.value} · {c.label}
                  </dt>
                  <dd className="text-[var(--text-muted)]">{c.detail}</dd>
                </div>
              </div>
            ))}
            <p className="pt-1 text-[11px] text-[var(--text-faint)]">Moon et al. 2023, ORNL DAAC, doi:10.3334/ORNLDAAC/2033.</p>
          </dl>
        </Widget>
      </Grid>
    </>
  );
}

/* =========================================================== NumCycles */

const CYCLE_CLASSES = [
  { value: 0, label: 'None', color: 'var(--border-strong)' },
  { value: 1, label: 'One', color: 'var(--season-rise)' },
  { value: 2, label: 'Two', color: 'var(--series-spline)' },
  { value: 3, label: 'Three or more', color: 'var(--accent-strong)' },
];

function CycleInsights({ data, focusYear, layer }: Ctx) {
  const shares = data.years.map((y) => ({ year: y, s: classShares(data.byYear[y][layer], [0, 1, 2, 3], 3) }));
  const share = (y: number, v: number) => shares.find((s) => s.year === y)?.s?.shares.find((c) => c.value === v)?.share ?? null;
  const multi = (y: number) => (share(y, 2) ?? 0) + (share(y, 3) ?? 0);
  const cur = shares.find((s) => s.year === focusYear)?.s ?? null;
  const prevYear = [...shares].reverse().find((s) => s.year < focusYear && s.s);
  const peaks = data.years.map((y) => ({
    year: y,
    a: summarize(data.byYear[y].Peak),
    b: summarize(data.byYear[y].Peak_2),
  }));
  const hasSecond = peaks.some((p) => p.b);

  return (
    <>
      <KpiRow>
        <Kpi label={`Two or more cycles · ${focusYear}`} value={cur ? pct(multi(focusYear)) : '—'} sub="Cells with a second season" />
        <Kpi label="One cycle" value={cur ? pct(share(focusYear, 1) ?? 0) : '—'} sub="A single growing season" />
        <Kpi label="No cycle" value={cur ? pct(share(focusYear, 0) ?? 0) : '—'} sub="No seasonality detected" />
        <Kpi
          label={prevYear ? `Second seasons vs ${prevYear.year}` : 'Second seasons vs previous'}
          value={cur && prevYear ? points(multi(focusYear) - multi(prevYear.year)) : '—'}
          sub={cur ? `${formatCount(cur.n)} cells this year` : ''}
        />
      </KpiRow>
      <Grid>
        <Widget title="Cycles per cell, by year" hint="Share of cells by number of detected cycles" wide>
          <ShareBars rows={shares} classes={CYCLE_CLASSES} />
        </Widget>
        {hasSecond && (
          <Widget title="When each cycle peaks" hint="Median peak date per year · cycle 1 and 2">
            <Dumbbell rows={peaks} aLabel="Cycle 1 peak" bLabel="Cycle 2 peak" />
          </Widget>
        )}
        <Widget title="Reading this layer" hint="From the product definition">
          <div className="space-y-2 px-4 pb-4 pt-1 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
            <p>
              Cycle 1 is the cycle with the largest EVI2 amplitude in the year, cycle 2 the second largest. When more than two are found, only those two
              keep their metrics.
            </p>
            <p>
              A rise in second seasons between years points to a change in the cells themselves, such as flooding, drawdown, mowing or regrowth. Check
              the cells on the Map before reading it as an ecological shift.
            </p>
            <p className="text-[11px] text-[var(--text-faint)]">Moon et al. 2023, ORNL DAAC, doi:10.3334/ORNLDAAC/2033.</p>
          </div>
        </Widget>
      </Grid>
    </>
  );
}

/* =============================================================== numObs */

function ObservationInsights({ data, focusYear, layer }: Ctx) {
  const per = data.years.map((y) => ({ year: y, s: summarize(data.byYear[y][layer]) }));
  const rows: YearSummary[] = per.map((p) => ({ year: p.year, timing: {}, layer: p.s }));
  const cur = per.find((p) => p.year === focusYear)?.s ?? null;
  const prevYear = previous(per, focusYear);
  const bins = qualityByObservations(data.byYear[focusYear][layer], data.byYear[focusYear].QA);

  return (
    <>
      <KpiRow>
        <Kpi label={`Median clear days · ${focusYear}`} value={cur ? `${Math.round(cur.q50)}` : '—'} sub="Per cell, in the calendar year" />
        <Kpi label="Sparsest 10% of cells" value={cur ? `< ${Math.round(cur.q10)} d` : '—'} sub="10th percentile" />
        <Kpi label={prevYear ? `Change vs ${prevYear.year}` : 'Change vs previous year'} value={cur && prevYear ? signed(Math.round(cur.q50 - prevYear.s.q50), ' d') : '—'} sub="Median" />
        <Kpi label="Valid cells" value={cur ? pct(cur.n / cur.total) : '—'} sub={cur ? `${formatCount(cur.n)} of ${formatCount(cur.total)}` : ''} />
      </KpiRow>
      <Grid>
        <Widget title="Clear observations across years" hint="Distribution over cells" wide className="min-h-[210px]">
          <Ridges rows={rows} layer={layer} />
        </Widget>
        {bins && (
          <Widget title={`High-quality share by observation count · ${focusYear}`} hint="Cells split into five equal groups by clear days">
            <ClassBars
              items={bins.map((b, i) => ({ value: i, label: `${b.lo}–${b.hi} d`, color: 'var(--series-spline)', median: b.share, q25: null, q75: null, n: b.n }))}
              fmt={(v) => pct(v)}
              max={1}
              note="Where the share drops, there were too few clear days for a reliable season."
            />
          </Widget>
        )}
      </Grid>
    </>
  );
}

function qualityByObservations(obs: Float32Array | null | undefined, qa: Float32Array | null | undefined) {
  if (!obs || !qa || obs.length !== qa.length) return null;
  const cells: Array<[number, number]> = [];
  for (let i = 0; i < obs.length; i++) if (Number.isFinite(obs[i]) && Number.isFinite(qa[i])) cells.push([obs[i], qa[i]]);
  if (cells.length < 50) return null;
  cells.sort((a, b) => a[0] - b[0]);
  return Array.from({ length: 5 }, (_, k) => {
    const part = cells.slice(Math.floor((k * cells.length) / 5), Math.floor(((k + 1) * cells.length) / 5));
    const high = part.filter((c) => Math.round(c[1]) === 1).length;
    return { lo: Math.round(part[0][0]), hi: Math.round(part[part.length - 1][0]), n: part.length, share: high / part.length };
  });
}

/* ============================================================== generic */

function GenericInsights({ data, masks, focusYear, layer }: Ctx) {
  const fmt = valueFormat(layer);
  const per = data.years.map((y) => ({ year: y, s: summarize(data.byYear[y][layer], masks[y]) }));
  const rows: YearSummary[] = per.map((p) => ({ year: p.year, timing: {}, layer: p.s }));
  const cur = per.find((p) => p.year === focusYear)?.s ?? null;
  const prevYear = previous(per, focusYear);
  return (
    <>
      <KpiRow>
        <Kpi label={`Median · ${focusYear}`} value={cur ? fmt(cur.q50) : '—'} sub={unitsOf(layer)} />
        <Kpi label={prevYear ? `Change vs ${prevYear.year}` : 'Change vs previous year'} value={cur && prevYear ? fmt(cur.q50 - prevYear.s.q50) : '—'} sub="Median" />
        <Kpi label="Spread across cells" value={cur ? fmt(cur.q75 - cur.q25) : '—'} sub="IQR" />
        <Kpi label="Valid cells" value={cur ? pct(cur.n / cur.total) : '—'} sub={cur ? `${formatCount(cur.n)} of ${formatCount(cur.total)}` : ''} />
      </KpiRow>
      <Grid>
        <Widget title={`${layer} across years`} hint="Distribution over cells" wide className="min-h-[210px]">
          <Ridges rows={rows} layer={layer} />
        </Widget>
        <Widget title={`${layer} anomaly`} hint="Median minus the all-year average">
          <AnomalyBars items={anomalies(per)} format={(v) => signed(Number(fmt(v)), '')} positive="Above" negative="Below" />
        </Widget>
      </Grid>
    </>
  );
}

/* ============================================================ helpers */

/** Share of valid cells equal to 0 (for NumCycles: no cycle detected). */
function zeroShare(v: Float32Array | null | undefined): number {
  if (!v) return 1;
  let n = 0;
  let z = 0;
  for (const x of v) {
    if (!Number.isFinite(x)) continue;
    n++;
    if (x === 0) z++;
  }
  return n ? z / n : 1;
}

/** Share of cells holding a value of the layer whose QA is 4 (no cycle), or null without QA. */
function noCycleShare(d: InsightData, plan: InsightPlan, year: number): number | null {
  const v = d.byYear[year]?.[plan.layer];
  const qa = plan.qaLayer ? d.byYear[year]?.[plan.qaLayer] : null;
  if (!v || !qa || v.length !== qa.length) return null;
  let n = 0;
  let four = 0;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i]) || !Number.isFinite(qa[i])) continue;
    n++;
    if (Math.round(qa[i]) === 4) four++;
  }
  return n ? four / n : null;
}

function previous(per: Array<{ year: number; s: Summary | null }>, year: number) {
  const p = [...per].reverse().find((x) => x.year < year && x.s);
  return p ? { year: p.year, s: p.s! } : null;
}

/** Each year's median against the mean of all years' medians; `relative` gives a fraction. */
function anomalies(per: Array<{ year: number; s: Summary | null }>, relative = false) {
  const meds = per.filter((p) => p.s).map((p) => p.s!.q50);
  if (meds.length === 0) return per.map((p) => ({ year: p.year, value: null }));
  const mean = meds.reduce((a, b) => a + b, 0) / meds.length;
  return per.map((p) => ({
    year: p.year,
    value: p.s ? (relative ? (mean !== 0 ? (p.s.q50 - mean) / Math.abs(mean) : null) : p.s.q50 - mean) : null,
  }));
}

function seasonLength(ogi: Float32Array | null | undefined, ogmn: Float32Array | null | undefined): Float32Array | null {
  if (!ogi || !ogmn || ogi.length !== ogmn.length) return null;
  const out = new Float32Array(ogi.length);
  for (let i = 0; i < ogi.length; i++) out[i] = ogmn[i] - ogi[i];
  return out;
}

const pct = (v: number, sign = false) => `${sign && v > 0 ? '+' : ''}${(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`;
const points = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)} pts`;
const signed = (v: number, unit: string) => `${v > 0 ? '+' : ''}${v}${unit}`;
function shiftDays(v: number): string {
  const d = Math.round(v);
  if (d === 0) return 'Same';
  return `${Math.abs(d)} d ${d > 0 ? 'later' : 'earlier'}`;
}

/* ============================================================== layout */

function KpiRow({ children }: { children: ReactNode }) {
  return <div className="mb-3 grid grid-cols-2 gap-3 @[860px]:grid-cols-4">{children}</div>;
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[14px] border border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3">
      <div className="eyebrow truncate" title={label}>
        {label}
      </div>
      <div className="mt-1.5 truncate text-[22px] font-medium tabular-nums leading-tight tracking-[-0.02em]">{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]" title={sub}>{sub}</div>}
    </div>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 @[760px]:grid-cols-2">{children}</div>;
}

function Widget({ title, hint, wide, className, children }: { title: string; hint?: string; wide?: boolean; className?: string; children: ReactNode }) {
  return (
    <section
      className={clsx(
        'flex min-h-[190px] min-w-0 flex-col rounded-[14px] border border-[var(--border)] bg-[var(--bg-elevated)]',
        wide && '@[760px]:col-span-2',
        className,
      )}
    >
      <header className="flex items-baseline justify-between gap-3 px-4 pb-2 pt-3">
        <h4 className="shrink-0 whitespace-nowrap text-[13px] font-medium tracking-[-0.01em]">{title}</h4>
        {hint && (
          <span className="truncate text-[11px] text-[var(--text-faint)]" title={hint}>
            {hint}
          </span>
        )}
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
    </section>
  );
}

/* ============================================================== widgets */

function AnomalyBars({
  items,
  format,
  positive,
  negative,
}: {
  items: Array<{ year: number; value: number | null }>;
  format: (v: number) => string;
  positive: string;
  negative: string;
}) {
  const present = items.filter((i) => i.value !== null);
  if (present.length < 2) return <Empty text="Needs at least two years with valid cells." />;
  const max = Math.max(...present.map((i) => Math.abs(i.value!))) || 1;
  return (
    <div className="flex h-full flex-col px-4 pb-3">
      <div className="flex min-h-[120px] flex-1 items-stretch gap-3">
        {items.map((i) => {
          const v = i.value;
          // Leave 12% above and below for the value label.
          const h = v === null ? 0 : (Math.abs(v) / max) * 36;
          return (
            <div key={i.year} className="flex min-w-0 flex-1 flex-col items-center" title={v === null ? `${i.year}: no data` : `${i.year}: ${format(v)}`}>
              <div className="relative w-full flex-1">
                <div className="absolute inset-x-0 top-1/2 border-t border-[var(--border-strong)]" />
                {v !== null && (
                  <div
                    className="absolute left-1/2 w-[56%] max-w-[44px] -translate-x-1/2 rounded-[4px]"
                    style={{
                      background: v >= 0 ? 'var(--series-raw)' : 'var(--series-spline)',
                      opacity: 0.85,
                      height: `${Math.max(h, 0.8)}%`,
                      ...(v >= 0 ? { bottom: '50%' } : { top: '50%' }),
                    }}
                  />
                )}
                {v !== null && (
                  <span
                    className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10.5px] tabular-nums text-[var(--text-muted)]"
                    style={v >= 0 ? { bottom: `calc(50% + ${h}% + 2px)` } : { top: `calc(50% + ${h}% + 2px)` }}
                  >
                    {format(v)}
                  </span>
                )}
              </div>
              <span className={clsx('pt-1 text-[11px] tabular-nums', v === null ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]')}>{i.year}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-4 text-[10.5px] text-[var(--text-muted)]">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[var(--series-raw)]" />{positive} than average</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[var(--series-spline)]" />{negative} than average</span>
      </div>
    </div>
  );
}

function PhaseBars({
  rows,
}: {
  rows: Array<{ year: number; parts: Array<{ key: string; label: string; detail: string; s: Summary | null; color: string }>; length: Summary | null }>;
}) {
  const usable = rows.filter((r) => r.parts.some((p) => p.s));
  if (usable.length === 0) return <Empty text="Needs OGI, OGMx, OGD and OGMn." />;
  const totals = rows.map((r) => r.parts.reduce((a, p) => a + Math.max(0, p.s?.q50 ?? 0), 0));
  const max = Math.max(...totals) || 1;
  const legend = rows[0].parts;
  return (
    <div className="flex h-full flex-col justify-between px-4 pb-3">
      <div className="space-y-2.5 pt-1">
        {rows.map((r, i) => (
          <div key={r.year} className="flex items-center gap-3">
            <span className="w-9 shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--text-muted)]">{r.year}</span>
            <div className="flex h-5 min-w-0 flex-1 overflow-hidden rounded-[5px] bg-[var(--bg-sunken)]">
              {r.parts.map((p) =>
                p.s && p.s.q50 > 0 ? (
                  <div
                    key={p.key}
                    className="grid h-full place-items-center overflow-hidden text-[10px] font-medium tabular-nums text-[var(--accent-fill-text)]"
                    style={{ width: `${(p.s.q50 / max) * 100}%`, background: p.color }}
                    title={`${r.year} ${p.label} (${p.detail}): median ${Math.round(p.s.q50)} d, IQR ${Math.round(p.s.q25)}–${Math.round(p.s.q75)} d`}
                  >
                    {p.s.q50 / max > 0.09 ? Math.round(p.s.q50) : ''}
                  </div>
                ) : null,
              )}
            </div>
            <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-[var(--text-muted)]">
              {totals[i] > 0 ? `${Math.round(totals[i])} d` : '—'}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-[var(--text-muted)]">
        {legend.map((p) => (
          <span key={p.key} className="flex items-center gap-1.5" title={p.detail}>
            <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />
            {p.label}
          </span>
        ))}
        <span className="text-[var(--text-faint)]">Phases are medians of each cell’s own durations, so they need not add up to the season length.</span>
      </div>
    </div>
  );
}

function ShareBars({
  rows,
  classes,
}: {
  rows: Array<{ year: number; s: { n: number; shares: Array<{ value: number; share: number; count: number }> } | null }>;
  classes: Array<{ value: number; label: string; color: string }>;
}) {
  return (
    <div className="px-4 pb-4">
      <div className="space-y-2.5 pt-1">
        {rows.map((r) => (
          <div key={r.year} className="flex items-center gap-3">
            <span className="w-9 shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--text-muted)]">{r.year}</span>
            {r.s ? (
              <div className="flex h-6 min-w-0 flex-1 overflow-hidden rounded-[6px]">
                {classes.map((c) => {
                  const part = r.s!.shares.find((x) => x.value === c.value);
                  if (!part || part.share === 0) return null;
                  return (
                    <div
                      key={c.value}
                      className="grid h-full place-items-center overflow-hidden text-[10.5px] font-medium tabular-nums text-[var(--accent-fill-text)]"
                      style={{ width: `${part.share * 100}%`, background: c.color }}
                      title={`${r.year} · ${c.label}: ${pct(part.share)} (${formatCount(part.count)} cells)`}
                    >
                      {part.share > 0.07 ? pct(part.share) : ''}
                    </div>
                  );
                })}
              </div>
            ) : (
              <span className="text-[11.5px] text-[var(--text-faint)]">no valid cells</span>
            )}
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-[var(--text-muted)]">
        {classes.map((c) => (
          <span key={c.value} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm" style={{ background: c.color }} />
            {c.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ClassBars({
  items,
  fmt,
  note,
  max: fixedMax,
}: {
  items: Array<{ value: number; label: string; color: string; median: number | null; q25: number | null; q75: number | null; n: number }>;
  fmt: (v: number) => string;
  note?: string;
  max?: number;
}) {
  const present = items.filter((i) => i.median !== null);
  if (present.length === 0) return <Empty text="No cells in these classes." />;
  const lo = fixedMax !== undefined ? 0 : Math.min(0, ...present.map((i) => i.q25 ?? i.median!));
  const hi = fixedMax ?? Math.max(...present.map((i) => i.q75 ?? i.median!));
  const x = (v: number) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
  return (
    <div className="flex h-full flex-col justify-between px-4 pb-3">
      <div className="space-y-2.5 pt-1">
        {items.map((i) => (
          <div key={i.value} className="grid grid-cols-[112px_minmax(0,1fr)_56px] items-center gap-3" title={`${i.label}: ${i.median === null ? 'no cells' : fmt(i.median)} · ${formatCount(i.n)} cells`}>
            <span className="truncate text-[11.5px] text-[var(--text-muted)]">{i.label}</span>
            <div className="relative h-4 rounded-[4px] bg-[var(--bg-sunken)]">
              {i.median !== null && (
                <>
                  <div className="absolute inset-y-0 left-0 rounded-[4px] opacity-85" style={{ width: x(i.median), background: i.color }} />
                  {i.q25 !== null && i.q75 !== null && (
                    <div className="absolute top-1/2 h-px bg-[var(--text)] opacity-60" style={{ left: x(i.q25), width: `calc(${x(i.q75)} - ${x(i.q25)})` }} />
                  )}
                </>
              )}
            </div>
            <span className="text-right text-[11.5px] tabular-nums">{i.median === null ? '—' : fmt(i.median)}</span>
          </div>
        ))}
      </div>
      {note && <p className="mt-3 text-[10.5px] text-[var(--text-faint)]">{note}</p>}
    </div>
  );
}

function Dumbbell({ rows, aLabel, bLabel }: { rows: Array<{ year: number; a: Summary | null; b: Summary | null }>; aLabel: string; bLabel: string }) {
  const vals = rows.flatMap((r) => [r.a?.q50, r.b?.q50]).filter((v): v is number => v !== undefined);
  const lo = Math.min(1, ...vals);
  const hi = Math.max(366, ...vals);
  const x = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  const months = [1, 91, 182, 274];
  return (
    <div className="flex h-full flex-col justify-between px-4 pb-3">
      <div className="relative ml-12 space-y-3 pt-1">
        {months.map((m) => (
          <div key={m} className="absolute inset-y-0 border-l border-[var(--grid)]" style={{ left: x(m) }} />
        ))}
        {rows.map((r) => (
          <div key={r.year} className="relative h-5">
            <span className="absolute -left-12 top-0.5 text-[11.5px] font-medium tabular-nums text-[var(--text-muted)]">{r.year}</span>
            {r.a && r.b && (
              <div className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-[var(--border-strong)]" style={{ left: x(Math.min(r.a.q50, r.b.q50)), width: `calc(${x(Math.max(r.a.q50, r.b.q50))} - ${x(Math.min(r.a.q50, r.b.q50))})` }} />
            )}
            {r.a && <Dot left={x(r.a.q50)} color="var(--series-spline)" title={`${r.year} ${aLabel}: ${doyLabel(r.a.q50, r.year)} · ${formatCount(r.a.n)} cells`} />}
            {r.b && <Dot left={x(r.b.q50)} color="var(--series-raw)" title={`${r.year} ${bLabel}: ${doyLabel(r.b.q50, r.year)} · ${formatCount(r.b.n)} cells`} />}
            {!r.a && !r.b && <span className="absolute left-0 top-0.5 text-[11px] text-[var(--text-faint)]">no peaks</span>}
          </div>
        ))}
      </div>
      <div className="relative ml-12 mt-1 h-3 text-[10px] text-[var(--text-faint)]">
        {months.map((m, i) => (
          <span key={m} className="absolute top-0 pl-1" style={{ left: x(m) }}>
            {['Jan', 'Apr', 'Jul', 'Oct'][i]}
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-4 text-[10.5px] text-[var(--text-muted)]">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[var(--series-spline)]" />{aLabel}</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[var(--series-raw)]" />{bLabel}</span>
      </div>
    </div>
  );
}

function Dot({ left, color, title }: { left: string; color: string; title: string }) {
  return (
    <span
      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg-elevated)]"
      style={{ left, background: color }}
      title={title}
    />
  );
}

/** A 2D histogram of cell pairs: thousands of cells stay readable where a scatter would be a blot. */
function Density({ pair, xLabel, yLabel, xfmt, yfmt }: { pair: Paired; xLabel: string; yLabel: string; xfmt: (v: number) => string; yfmt: (v: number) => string }) {
  const NX = 36;
  const NY = 22;
  const q = (arr: Float32Array, p: number) => {
    const s = Float32Array.from(arr).sort();
    return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
  };
  // Clip the axes to the central 98% so a few odd cells cannot flatten the rest.
  const [x0, x1] = [q(pair.xs, 0.01), q(pair.xs, 0.99)];
  const [y0, y1] = [q(pair.ys, 0.01), q(pair.ys, 0.99)];
  const grid = new Uint32Array(NX * NY);
  for (let i = 0; i < pair.xs.length; i++) {
    const bx = Math.floor(((pair.xs[i] - x0) / (x1 - x0 || 1)) * NX);
    const by = Math.floor(((pair.ys[i] - y0) / (y1 - y0 || 1)) * NY);
    if (bx >= 0 && bx < NX && by >= 0 && by < NY) grid[by * NX + bx]++;
  }
  const max = Math.max(...grid) || 1;
  const W = 300;
  const H = 150;
  const p = { l: 40, r: 6, t: 4, b: 22 };
  const cw = (W - p.l - p.r) / NX;
  const ch = (H - p.t - p.b) / NY;
  return (
    <div className="px-3 pb-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto block h-auto w-full max-w-[440px]" role="img" aria-label={`${yLabel} against ${xLabel}`}>
        <rect x={p.l} y={p.t} width={W - p.l - p.r} height={H - p.t - p.b} fill="var(--bg-sunken)" rx={3} />
        {Array.from(grid, (c, i) =>
          c ? (
            <rect
              key={i}
              x={p.l + (i % NX) * cw}
              y={H - p.b - (Math.floor(i / NX) + 1) * ch}
              width={cw + 0.3}
              height={ch + 0.3}
              fill="var(--series-spline)"
              opacity={0.12 + 0.88 * Math.sqrt(c / max)}
            />
          ) : null,
        )}
        <text x={p.l - 4} y={p.t + 8} textAnchor="end" fontSize={8.5} fill="var(--text-faint)" className="tabular-nums">{yfmt(y1)}</text>
        <text x={p.l - 4} y={H - p.b} textAnchor="end" fontSize={8.5} fill="var(--text-faint)" className="tabular-nums">{yfmt(y0)}</text>
        <text x={p.l} y={H - 8} fontSize={8.5} fill="var(--text-faint)" className="tabular-nums">{xfmt(x0)}</text>
        <text x={W - p.r} y={H - 8} textAnchor="end" fontSize={8.5} fill="var(--text-faint)" className="tabular-nums">{xfmt(x1)}</text>
        <text x={(p.l + W - p.r) / 2} y={H - 8} textAnchor="middle" fontSize={8.5} fill="var(--text-muted)">{xLabel}</text>
      </svg>
      <p className="mt-1 text-[10.5px] text-[var(--text-faint)]">
        Each cell’s {yLabel} against its own season length; darker squares hold more cells. Axes show the central 98% of cells.
      </p>
    </div>
  );
}
