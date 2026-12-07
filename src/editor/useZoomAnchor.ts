import { useLayoutEffect, useRef, type RefObject } from "react";

type Anchor = { page: number; fx: number; fy: number };

/**
 * Keeps the point at the centre of the canvas in place when the zoom changes.
 *
 * The canvas has no scroll anchoring (overflow-anchor: none, so switching
 * Edit/Preview doesn't nudge it), so without this a zoom keeps the scroll
 * offset in pixels and lands on a different page.
 *
 * The anchor is the page nearest the centre, and where the centre falls on it
 * as a fraction of its size. It is taken while rendering the new zoom, when
 * the DOM still shows the old one, and restored once the new one is laid out.
 */
export function useZoomAnchor(canvasRef: RefObject<HTMLElement | null>, zoom: number) {
  const last = useRef(zoom);
  const anchor = useRef<Anchor | null>(null);

  if (last.current !== zoom) {
    last.current = zoom;
    anchor.current = canvasRef.current ? takeAnchor(canvasRef.current) : null;
  }

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const a = anchor.current;
    anchor.current = null;
    if (!canvas || !a) return;
    const page = pagesOf(canvas)[a.page];
    if (!page) return;
    const { x, y } = centreOf(canvas);
    const r = page.getBoundingClientRect();
    canvas.scrollBy({ left: r.left + a.fx * r.width - x, top: r.top + a.fy * r.height - y, behavior: "instant" });
  }, [canvasRef, zoom]);
}

function pagesOf(canvas: HTMLElement) {
  return canvas.querySelectorAll<HTMLElement>(".pd-pages > .pd-page");
}

function centreOf(canvas: HTMLElement) {
  const r = canvas.getBoundingClientRect();
  return { x: r.left + canvas.clientWidth / 2, y: r.top + canvas.clientHeight / 2 };
}

function takeAnchor(canvas: HTMLElement): Anchor | null {
  const { x, y } = centreOf(canvas);
  let best: Anchor | null = null;
  let bestDistance = Infinity;
  pagesOf(canvas).forEach((page, i) => {
    const r = page.getBoundingClientRect();
    const distance = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { page: i, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
    }
  });
  return best;
}
