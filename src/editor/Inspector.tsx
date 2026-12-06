import { FileText, Pin, PinOff, SeparatorHorizontal, StickyNote, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { elementIcon } from "./icons";
import { INSPECTOR_WIDTH, useUi } from "./ui";
import { getDefinition, useRegistryVersion } from "../elements/registry";
import { useEditor, useSelectedNode } from "../model/store";
import type { ElementNode } from "../model/types";
import { FieldInput } from "./fields/FieldInput";
import { StyleEditor } from "./fields/StyleEditor";
import { ClassInput } from "./fields/ClassInput";
import { CssEditor } from "./fields/CssEditor";
import { PageSettingsForm } from "./PageSettingsForm";
import { resolvePage, sectionsOf } from "../layout/sections";
import { newId } from "../model/ids";
import { SectionField } from "./fields/SectionField";
import { knownClasses } from "../model/css";
import { Row, TextInput } from "./fields/inputs";

/**
 * Right sidebar: the selected element's parameters and styles, a page's
 * settings, or the document's.
 *
 * It floats over the canvas and opens only for a selection or a focused page or
 * document; pinned, it docks and stays open (showing the document when nothing
 * is selected). It stays mounted so it can animate out (see app.css).
 */
export function Inspector() {
  useRegistryVersion();
  const node = useSelectedNode();
  const ui = useUi();
  const { dispatch } = useEditor();
  const focus = ui.focus;
  const pinned = ui.settings.inspectorPinned;
  const open = !!node || !!focus || pinned;

  const closable = !!node || !!focus;
  const actions = (
    <span className="panel-actions">
      <button
        className="icon-button"
        aria-label={pinned ? "Unpin panel" : "Pin panel"}
        aria-pressed={pinned}
        data-tip={pinned ? "Unpin: show only for a selection" : "Pin: keep the panel open"}
        onClick={() => ui.set({ inspectorPinned: !pinned })}
      >
        {pinned ? <PinOff size={15} strokeWidth={1.6} /> : <Pin size={15} strokeWidth={1.6} />}
      </button>
      {closable && (
        <button
          className="icon-button"
          aria-label="Close"
          data-tip="Close  Esc"
          onClick={() => {
            dispatch({ type: "select", id: null });
            ui.setFocus(null);
          }}
        >
          <X size={15} />
        </button>
      )}
    </span>
  );

  const content = node ? (
    <ElementPanel node={node} actions={actions} />
  ) : focus?.kind === "page" ? (
    <PageFocusPanel page={focus.page} actions={actions} />
  ) : (
    <PagePanel actions={actions} />
  );
  // While animating out, keep showing what was there instead of an empty panel.
  const last = useRef<ReactNode>(null);
  if (open) last.current = content;

  return (
    <aside className="panel inspector" data-open={open} inert={!open || undefined} aria-hidden={!open || undefined}>
      <PanelResizer />
      {open ? content : last.current}
    </aside>
  );
}

/**
 * The inspector's left edge: drag to resize, double-click to restore the
 * default width, or focus it and use the arrow keys.
 */
function PanelResizer() {
  const ui = useUi();
  const width = ui.settings.inspectorWidth;
  const clamp = (w: number) =>
    Math.round(Math.min(INSPECTOR_WIDTH.max, window.innerWidth - 360, Math.max(INSPECTOR_WIDTH.min, w)));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startWidth = width;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("is-resizing");
    const onMove = (ev: PointerEvent) => ui.set({ inspectorWidth: clamp(startWidth + (startX - ev.clientX)) });
    const onUp = () => {
      document.body.classList.remove("is-resizing");
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      className="panel-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize inspector"
      aria-valuenow={width}
      aria-valuemin={INSPECTOR_WIDTH.min}
      aria-valuemax={INSPECTOR_WIDTH.max}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => ui.set({ inspectorWidth: INSPECTOR_WIDTH.default })}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === "ArrowLeft") ui.set({ inspectorWidth: clamp(width + step) });
        else if (e.key === "ArrowRight") ui.set({ inspectorWidth: clamp(width - step) });
        else if (e.key === "Enter") ui.set({ inspectorWidth: INSPECTOR_WIDTH.default });
        else return;
        e.preventDefault();
      }}
    />
  );
}

function ElementPanel({ node, actions }: { node: ElementNode; actions: ReactNode }) {
  const { state, dispatch } = useEditor();
  const [tab, setTab] = useState<"content" | "style">("content");
  const def = getDefinition(node.type);
  const styleCount = Object.keys(node.style).length;
  const Icon = elementIcon(node.type);

  return (
    <>
      <header className="panel-header">
        <span className="panel-icon">
          <Icon size={15} />
        </span>
        <div className="panel-title">
          <strong>{def?.label ?? node.type}</strong>
          <code>{node.zone ? `in the ${node.zone} · ` : ""}{node.id}</code>
        </div>
        {actions}
      </header>
      <div className="class-field">
        <span className="row-label">Classes</span>
        <ClassInput
          classes={node.classes ?? []}
          known={knownClasses(state.doc)}
          onChange={(classes) => dispatch({ type: "setClasses", id: node.id, classes })}
        />
      </div>
      <nav className="tabs">
        <button className={tab === "content" ? "is-on" : ""} onClick={() => setTab("content")}>
          Content
        </button>
        <button className={tab === "style" ? "is-on" : ""} onClick={() => setTab("style")}>
          Style{styleCount > 0 && <span className="count">{styleCount}</span>}
        </button>
      </nav>
      <div className="panel-body">
        {tab === "content" ? (
          <>
            {def?.fields.length ? (
              def.fields.map((field) => (
                <FieldInput
                  key={field.key}
                  field={field}
                  value={node.props[field.key]}
                  onChange={(value) => dispatch({ type: "updateProps", id: node.id, patch: { [field.key]: value } })}
                />
              ))
            ) : (
              <p className="muted">This element has no parameters. Use the Style tab to change how it looks.</p>
            )}
            <div className="row-buttons danger-zone">
              <button className="btn" onClick={() => dispatch({ type: "duplicate", id: node.id })}>
                Duplicate
              </button>
              <button className="btn btn-danger" onClick={() => dispatch({ type: "remove", id: node.id })}>
                Delete
              </button>
            </div>
          </>
        ) : (
          <StyleEditor elementId={node.id} style={node.style} onChange={(style) => dispatch({ type: "updateStyle", id: node.id, style })} />
        )}
      </div>
    </>
  );
}

function PagePanel({ actions }: { actions: ReactNode }) {
  const { state, dispatch } = useEditor();
  const { doc } = state;

  return (
    <>
      <header className="panel-header">
        <span className="panel-icon">
          <FileText size={15} />
        </span>
        <div className="panel-title">
          <strong>Document</strong>
          <span className="muted">Title, default page settings and CSS</span>
        </div>
        {actions}
      </header>
      <div className="panel-body">
        <PageSettingsForm
          value={resolvePage(doc.page)}
          onChange={(patch) => dispatch({ type: "updatePage", patch })}
          cssPath="inmemory://paged/sections/default.css"
          intro={
            <Row label="Title" help="Used by the {title} token in headers and footers.">
              <TextInput value={doc.title} onChange={(title) => dispatch({ type: "updateDoc", patch: { title } })} />
            </Row>
          }
        />
        <p className="muted section-note">
          Sections can change any of these for some pages: select a page break and turn on “Start a new section”, or
          right-click a page.
        </p>

        <details className="section" open>
          <summary>Document CSS</summary>
          <p className="muted">
            Rules for the whole document, scoped to the pages, e.g. <code>.hd-heading {"{"} color: navy; {"}"}</code>.
          </p>
          <CssEditor
            kind="stylesheet"
            path="inmemory://paged/document.css"
            height={260}
            value={doc.customCss}
            onChange={(customCss) => customCss !== doc.customCss && dispatch({ type: "updateDoc", patch: { customCss } })}
          />
        </details>
      </div>
    </>
  );
}

/** One page: its section's settings, or the document's page settings for the first section. */
function PageFocusPanel({ page, actions }: { page: number; actions: ReactNode }) {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const { doc } = state;
  const sections = useMemo(() => sectionsOf(doc), [doc]);
  const pages = ui.layout?.layout ?? [];
  const layout = pages[page - 1];
  const section = sections[layout?.section ?? 0] ?? sections[0];
  const numbers = pages.flatMap((p, i) => (p.section === section.index ? [i + 1] : []));
  const range = numbers.length > 1 ? `pages ${numbers[0]}–${numbers[numbers.length - 1]}` : `page ${numbers[0] ?? page}`;
  const first = layout?.fragments[0];
  const firstIndex = first ? doc.elements.findIndex((n) => n.id === first.nodeId) : -1;

  return (
    <>
      <header className="panel-header">
        <span className="panel-icon">
          <StickyNote size={15} />
        </span>
        <div className="panel-title">
          <strong>Page {page}</strong>
          <span className="muted">
            {section.breakId ? `Section ${section.index + 1} · ${range}` : sections.length > 1 ? `Section 1 · ${range}` : "Document page settings"}
          </span>
        </div>
        {actions}
      </header>
      <div className="panel-body">
        {section.breakId ? (
          <SectionField
            value={section.overrides}
            onChange={(value) => dispatch({ type: "updateProps", id: section.breakId!, patch: { section: value } })}
          />
        ) : (
          <>
            <p className="muted section-note">
              {sections.length > 1
                ? "These are the document's page settings: they apply to every page outside a section of its own."
                : "These are the document's page settings: they apply to every page."}
            </p>
            <PageSettingsForm
              value={resolvePage(doc.page)}
              onChange={(patch) => dispatch({ type: "updatePage", patch })}
              cssPath="inmemory://paged/sections/default.css"
            />
            {page > 1 && firstIndex >= 0 && (
              <button
                className="btn"
                onClick={() =>
                  dispatch({
                    type: "insertNode",
                    node: { id: newId(), type: "page-break", props: { section: {} }, style: {} },
                    index: firstIndex,
                  })
                }
              >
                <SeparatorHorizontal size={14} /> Start a new section on this page
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Keeps the inspector's focus in step with the selection: selecting an element replaces it. */
export function useFocusFollowsSelection() {
  const { state } = useEditor();
  const ui = useUi();
  const { setFocus } = ui;
  useEffect(() => {
    if (state.selectedId) setFocus(null);
  }, [state.selectedId, setFocus]);
}
