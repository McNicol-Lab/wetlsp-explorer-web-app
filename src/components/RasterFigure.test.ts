import { describe, expect, it } from 'vitest';
import { IDENTITY_VIEW, MAX_ZOOM, MIN_ZOOM, isIdentityView, zoomView } from './RasterFigure';

/** Where an image point at offset `u` (panel px from the image centre at k=1) lands on screen. */
const screenX = (v: { k: number; tx: number }, u: number) => v.tx + u * v.k;

describe('zoomView', () => {
  it('keeps the anchored point fixed under the cursor', () => {
    const start = { k: 1.7, tx: 35, ty: -12 };
    const anchor: [number, number] = [120, -40];
    const u = (anchor[0] - start.tx) / start.k; // image point under the cursor
    const next = zoomView(start, 2.3, anchor);
    expect(screenX(next, u)).toBeCloseTo(anchor[0], 9);
    const w = (anchor[1] - start.ty) / start.k;
    expect(next.ty + w * next.k).toBeCloseTo(anchor[1], 9);
  });

  it('zooms about the centre when there is no anchor', () => {
    const next = zoomView({ k: 2, tx: 10, ty: 4 }, 1.5);
    expect(next).toEqual({ k: 3, tx: 15, ty: 6 });
  });

  it('clamps to the zoom limits without moving the view', () => {
    const max = { k: MAX_ZOOM, tx: 5, ty: 5 };
    expect(zoomView(max, 2)).toBe(max);
    const out = zoomView(IDENTITY_VIEW, 0.001, [50, 50]);
    expect(out.k).toBe(MIN_ZOOM);
  });

  it('recognises the fitted view', () => {
    expect(isIdentityView(IDENTITY_VIEW)).toBe(true);
    expect(isIdentityView(zoomView(IDENTITY_VIEW, 1.5))).toBe(false);
  });
});
