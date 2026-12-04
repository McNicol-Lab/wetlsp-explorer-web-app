/**
 * Map-style navigation for canvas figures: zoom in/out, fit, and full screen,
 * stacked in the corner the way the basemap views show theirs.
 */
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import clsx from 'clsx';
import { Expand, Maximize, Minimize, Minus, Plus } from 'lucide-react';
import {
  IDENTITY_VIEW,
  MAX_ZOOM,
  MIN_ZOOM,
  isIdentityView,
  zoomView,
  type FigureView,
} from './RasterFigure';

const STEP = 1.5;

export function FigureControls({
  view,
  onView,
  fullscreenTarget,
  className,
}: {
  view: FigureView;
  onView: (v: FigureView) => void;
  /** The element to show full screen: include the legend so it stays readable. */
  fullscreenTarget?: RefObject<HTMLElement | null>;
  className?: string;
}) {
  const fullscreen = useFullscreen(fullscreenTarget);
  const pct = `${Math.round(view.k * 100)}%`;

  return (
    <div
      className={clsx('pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col items-end gap-2', className)}
      // Keep drags and wheel turns on the controls from panning the figure beneath.
      onPointerDown={(e) => e.stopPropagation()}
    >
      {fullscreen.supported && (
        <Group>
          <Control
            label={fullscreen.active ? 'Exit full screen' : 'Full screen'}
            onClick={fullscreen.toggle}
          >
            {fullscreen.active ? <Minimize size={14} /> : <Expand size={14} />}
          </Control>
        </Group>
      )}
      <Group>
        <Control label={`Zoom in (${pct})`} disabled={view.k >= MAX_ZOOM - 1e-6} onClick={() => onView(zoomView(view, STEP))}>
          <Plus size={15} />
        </Control>
        <Control label={`Zoom out (${pct})`} disabled={view.k <= MIN_ZOOM + 1e-6} onClick={() => onView(zoomView(view, 1 / STEP))}>
          <Minus size={15} />
        </Control>
        <Control label="Fit to panel (0)" disabled={isIdentityView(view)} onClick={() => onView(IDENTITY_VIEW)}>
          <Maximize size={13} />
        </Control>
      </Group>
    </div>
  );
}

function Group({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-auto flex flex-col overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-elevated)] shadow-[var(--shadow-pop)] [&>*+*]:border-t [&>*+*]:border-[var(--border)]">
      {children}
    </div>
  );
}

function Control({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-[30px] w-[30px] place-items-center text-[var(--text)] transition-colors hover:bg-[var(--bg-hover)] disabled:text-[var(--text-faint)] disabled:opacity-50 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function useFullscreen(target?: RefObject<HTMLElement | null>) {
  const [active, setActive] = useState(false);
  const supported = Boolean(target) && typeof document !== 'undefined' && document.fullscreenEnabled;
  useEffect(() => {
    if (!supported) return;
    const sync = () => setActive(Boolean(target?.current) && document.fullscreenElement === target?.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [supported, target]);
  const toggle = () => {
    const el = target?.current;
    if (!el) return;
    if (document.fullscreenElement === el) void document.exitFullscreen();
    else void el.requestFullscreen().catch(() => undefined);
  };
  return { supported, active, toggle };
}
