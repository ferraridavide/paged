/**
 * The Insert panel, the one place to add something to the document: the
 * built-in elements, then the document's components with small live
 * previews, and "New component…". Each component's cog opens it in the
 * component studio. The ··· menu and the right-click menus open it.
 *
 * Previews render the component as it prints: like its first use in the
 * document, or with its default props when the document doesn't use it.
 * They render only once scrolled into view, and any WebGL context they
 * create is released when the panel closes, so opening it repeatedly can't
 * use up the browser's contexts and blank the 3D on the pages.
 */
import { Plus, Puzzle, Settings } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import documentCss from "../styles/document.css?raw";
import { componentsCss, ELEMENTS, getCompileStatus, getDefinition, GROUPS, useRegistryVersion } from "../elements/registry";
import type { PageInfo } from "../elements/types";
import { buildOutline, buildPageInfos, LayoutContext } from "../layout/pageInfo";
import { emptyPage } from "../layout/paginate";
import { sectionAttrs, sectionBox, sectionsCss, sectionsOf } from "../layout/sections";
import { scopedCustomCss } from "../model/css";
import { newId } from "../model/ids";
import { useEditor } from "../model/store";
import { customType, type ComponentSource, type DocumentModel, type ElementNode, type Zone } from "../model/types";
import { DocContext } from "../render/DocContext";
import { ElementView } from "../render/ElementView";
import { newComponent } from "../studio/files";
import { formatShortcut, type PanelApi } from "../ui/Menu";
import type { Command } from "./commands";
import { elementIcon } from "./icons";
import { useUi } from "./ui";

/** A thumbnail's box, in px. */
const THUMB = { width: 148, height: 100 };

/**
 * Where inserted elements go: before index `at` (the end when omitted), in
 * `zone` (the body when omitted). `prev` and `next` are the ids of the
 * elements around `at` when the menu opened; they win over `at`, which goes
 * stale when an element leaves before the insert (opening the menu blurs, and
 * so drops, an empty ephemeral paragraph).
 */
export interface InsertTarget {
  at?: number;
  zone?: Zone;
  prev?: string;
  next?: string;
}

/** The target before index `at` of `doc`, anchored to its neighbours. */
export function insertTarget(doc: DocumentModel, at: number | undefined, zone?: Zone): InsertTarget {
  if (at === undefined) return { zone };
  return { at, zone, prev: doc.elements[at - 1]?.id, next: doc.elements[at]?.id };
}

/** `target`'s index in `doc` as it is now. */
function targetIndex(doc: DocumentModel, target: InsertTarget) {
  const prev = target.prev ? doc.elements.findIndex((n) => n.id === target.prev) : -1;
  if (prev >= 0) return prev + 1;
  const next = target.next ? doc.elements.findIndex((n) => n.id === target.next) : -1;
  if (next >= 0) return next;
  return target.at === undefined ? undefined : Math.min(target.at, doc.elements.length);
}

/** Frees a canvas's WebGL context now instead of whenever it's garbage collected. */
function releaseWebGl(canvas: HTMLCanvasElement) {
  // Asking for a context type the canvas doesn't have returns null (a 2D canvas stays untouched).
  for (const type of ["webgl2", "webgl"] as const) {
    const gl = canvas.getContext(type) as WebGLRenderingContext | null;
    if (gl) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return;
    }
  }
}

/**
 * Arrow keys move to the nearest control in that direction, across the
 * element grid, the component grid and the rows around them. Left with
 * nothing to the left steps back to the menu the panel opened from.
 */
function onArrowKeys(e: KeyboardEvent<HTMLElement>, back: () => void) {
  const dirs: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
  const dir = dirs[e.key];
  const current = document.activeElement as HTMLElement | null;
  if (!dir || !current?.matches("[data-nav]")) return;
  e.preventDefault();
  const r = current.getBoundingClientRect();
  const [dx, dy] = dir;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of e.currentTarget.querySelectorAll<HTMLElement>("[data-nav]:not(:disabled)")) {
    if (el === current) continue;
    const c = el.getBoundingClientRect();
    let score: number;
    if (dx) {
      // Same row only, the nearest one that way.
      if (c.top >= r.bottom || c.bottom <= r.top) continue;
      const gap = dx > 0 ? c.left - r.right : r.left - c.right;
      if (gap < -1) continue;
      score = gap;
    } else {
      // The nearest row that way, then the nearest column in it.
      const gap = dy > 0 ? c.top - r.bottom : r.top - c.bottom;
      if (gap < -1) continue;
      score = gap * 1000 + Math.abs(c.left + c.width / 2 - (r.left + r.width / 2));
    }
    if (score < bestScore) [best, bestScore] = [el, score];
  }
  if (best) best.focus();
  else if (e.key === "ArrowLeft") back();
}

export function InsertPanel({ api, target, textBelow }: { api: PanelApi; target: InsertTarget; textBelow?: Command }) {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  useRegistryVersion();
  const { doc } = state;
  const rootRef = useRef<HTMLDivElement>(null);

  // What the previews see of the document: its first section's page and the last layout.
  const sections = useMemo(() => sectionsOf(doc), [doc]);
  const section = sections[0];
  const layout = ui.layout?.layout;
  const outline = useMemo(() => buildOutline(doc, layout ?? []), [doc, layout]);
  const layoutInfo = useMemo(() => ({ pages: layout?.length ?? 0, outline }), [layout, outline]);
  const firstPage = useMemo(() => buildPageInfos(layout?.length ? layout : [emptyPage(section)], outline)[0], [layout, outline, section]);
  const attrs = sectionAttrs(section, "");
  const sheetStyle = { ...attrs.style, width: sectionBox(section).contentWidth };

  // Before React removes the previews (their own cleanup runs after), free their GPU contexts.
  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => root?.querySelectorAll("canvas").forEach(releaseWebGl);
  }, []);

  // Inserting shows the document (also when chosen from the studio), with the new element in it.
  const insert = (elementType: string) => {
    api.close();
    ui.openStudio(null);
    ui.set({ mode: "edit" });
    dispatch({ type: "insert", elementType, index: targetIndex(doc, target), zone: target.zone });
  };
  const configure = (id: string) => {
    api.close();
    ui.openStudio(id);
  };
  const create = () => {
    api.close();
    const id = newId().replace("el_", "c_");
    dispatch({ type: "addComponent", component: newComponent(id, `Component ${doc.components.length + 1}`) });
    ui.openStudio(id);
  };

  const elements = GROUPS.flatMap((g) => ELEMENTS.filter((d) => d.group === g));

  return (
    <div className="insert-panel" ref={rootRef} onKeyDown={(e) => onArrowKeys(e, api.back)}>
      {textBelow && (
        <button type="button" className="menu-item" data-nav onClick={() => (api.close(), textBelow.run())}>
          <span className="menu-icon">{textBelow.icon && <textBelow.icon size={14} />}</span>
          <span className="menu-label">{textBelow.label}</span>
          {textBelow.keys?.[0] && <span className="menu-shortcut">{formatShortcut(textBelow.keys[0])}</span>}
        </button>
      )}
      <div className="menu-header insert-head">Elements</div>
      <div className="insert-elements">
        {elements.map((d, i) => {
          const Icon = elementIcon(d.type);
          return (
            <button key={d.type} type="button" className="insert-element" data-nav data-autofocus={(!textBelow && i === 0) || undefined} onClick={() => insert(d.type)}>
              <Icon size={14} className="insert-element-icon" aria-hidden />
              <span>{d.label}</span>
            </button>
          );
        })}
      </div>
      <div className="menu-separator" role="separator" />
      <div className="menu-header insert-head">Components</div>
      {doc.components.length ? (
        <div className="gallery-scroll">
          <style>{documentCss}</style>
          <style>{componentsCss()}</style>
          <style>{scopedCustomCss(doc)}</style>
          <style>{sectionsCss(sections)}</style>
          <div className="gallery-grid">
            <DocContext.Provider value={doc}>
              <LayoutContext.Provider value={layoutInfo}>
                {doc.components.map((comp) => (
                  <Tile
                    key={comp.id}
                    comp={comp}
                    instance={doc.elements.find((n) => n.type === customType(comp.id))}
                    sheetStyle={sheetStyle}
                    sheetClass={attrs.className}
                    page={firstPage}
                    current={ui.studio === comp.id}
                    onInsert={() => insert(customType(comp.id))}
                    onConfigure={() => configure(comp.id)}
                  />
                ))}
              </LayoutContext.Provider>
            </DocContext.Provider>
          </div>
        </div>
      ) : (
        <p className="gallery-empty">No components yet. A component is a small React project that draws something on the page: a chart, a diagram, a cover.</p>
      )}
      <div className="insert-foot">
        <button type="button" className="menu-item" data-nav onClick={create}>
          <span className="menu-icon">
            <Plus size={14} />
          </span>
          <span className="menu-label">New component…</span>
        </button>
      </div>
    </div>
  );
}

function Tile({
  comp,
  instance,
  sheetStyle,
  sheetClass,
  page,
  current,
  onInsert,
  onConfigure,
}: {
  comp: ComponentSource;
  instance?: ElementNode;
  /** The document's typography and content width, from its first section. */
  sheetStyle: CSSProperties;
  sheetClass: string;
  page?: PageInfo;
  /** Open in the studio right now. */
  current: boolean;
  onInsert: () => void;
  onConfigure: () => void;
}) {
  const type = customType(comp.id);
  const def = getDefinition(type);
  const status = getCompileStatus(type)?.state;
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [fit, setFit] = useState<{ scale: number; height: number } | null>(null);

  // Render once scrolled into view (and keep it).
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), {
      root: el.closest(".gallery-scroll"),
      rootMargin: "60px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  // Scale the page-width rendering down to fit the thumbnail, whole.
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const measure = () => {
      const w = sheet.offsetWidth;
      const h = sheet.offsetHeight;
      if (!w) return;
      setFit({ scale: Math.min(THUMB.width / w, h ? THUMB.height / h : Infinity), height: h });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(sheet);
    return () => ro.disconnect();
  }, [visible, def]);

  // Like its first use in the document, else with its defaults.
  const node = useMemo<ElementNode | null>(() => {
    if (!def) return null;
    if (instance) return { id: `gallery-${comp.id}`, type, props: instance.props, state: instance.state, style: instance.style, classes: instance.classes };
    return { id: `gallery-${comp.id}`, type, props: def.create().props, style: {} };
  }, [def, instance, comp.id, type]);

  // It can only be inserted once it has compiled.
  const note = status === "error" ? "Failed to compile" : !def ? "Compiling…" : null;

  return (
    <div ref={ref} className="gallery-tile" aria-current={current || undefined}>
      <button type="button" className="gallery-main" data-nav disabled={!def} title={note ? `${comp.name}: ${note.toLowerCase()}` : `Insert ${comp.name}`} onClick={onInsert}>
        <span className="gallery-thumb" aria-hidden>
          {visible && node ? (
            <span
              className="gallery-scaler"
              style={fit ? { transform: `scale(${fit.scale})`, top: Math.max(0, (THUMB.height - fit.height * fit.scale) / 2) } : { visibility: "hidden" }}
            >
              <div ref={sheetRef} className={`pd-doc pd-print gallery-sheet ${sheetClass}`} style={sheetStyle}>
                <ElementView node={node} mode="print" page={page} />
              </div>
            </span>
          ) : (
            <Puzzle size={18} strokeWidth={1.5} className="gallery-placeholder" />
          )}
        </span>
        <span className="gallery-name">{comp.name}</span>
        {note && <span className={`gallery-status${status === "error" ? " is-error" : ""}`}>{note}</span>}
      </button>
      <button
        type="button"
        className="gallery-cog"
        aria-label={`Edit ${comp.name} in the component studio`}
        title="Edit in the component studio"
        onClick={onConfigure}
      >
        <Settings size={14} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** The Insert panel, for a menu item's `panel` or a menu opened with one. */
export const insertPanel = (target: InsertTarget, textBelow?: Command) => (api: PanelApi) => (
  <InsertPanel api={api} target={target} textBelow={textBelow} />
);
