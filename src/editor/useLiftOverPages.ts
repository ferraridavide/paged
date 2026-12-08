import { useEffect, type RefObject } from "react";

/**
 * The top bar and status bar float over the canvas. Their pills (`[data-float]`)
 * are filled with the canvas grey, so they vanish against it; while a page passes
 * under one, this sets `data-over` on it and CSS lifts it with a border and shadow.
 *
 * Pages move on scroll, window resize, zoom, re-pagination and while the docked
 * inspector animates, so all of those schedule a check (at most one per frame).
 */
export function useLiftOverPages(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const app = root.current;
    if (!app) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const pages = [...app.querySelectorAll<HTMLElement>(".canvas .pd-page, .library .lib-page")].map((p) => p.getBoundingClientRect());
      for (const el of app.querySelectorAll<HTMLElement>("[data-float]")) {
        const r = el.getBoundingClientRect();
        const over = pages.some((q) => q.bottom > r.top && q.top < r.bottom && q.right > r.left && q.left < r.right);
        el.toggleAttribute("data-over", over);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    const ro = new ResizeObserver(schedule);
    const watch = () => {
      ro.disconnect();
      for (const el of app.querySelectorAll(".canvas, .canvas .pd-pages, .library, [data-float]")) ro.observe(el);
      schedule();
    };
    watch();
    // The canvas and the bars are replaced when switching to and from the component studio or the Library.
    const mo = new MutationObserver(watch);
    mo.observe(app, { childList: true });
    app.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      app.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [root]);
}
