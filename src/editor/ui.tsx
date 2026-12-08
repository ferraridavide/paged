import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { PageLayout } from "../layout/paginate";
import type { StyleMap } from "../model/types";

/** View settings, remembered between sessions. */
export interface UiSettings {
  mode: "edit" | "preview";
  /** Devtools-style margin/border/padding overlay on the selected element. */
  boxModel: boolean;
  /** Outline elements under the pointer in Edit mode. */
  hoverOutlines: boolean;
  inspector: boolean;
  /** Keep the inspector docked and open; otherwise it floats over the canvas and shows only for a selection. */
  inspectorPinned: boolean;
  /** Width of the inspector panel in px (drag its left edge; double-click resets). */
  inspectorWidth: number;
  zoom: number;
}

export const INSPECTOR_WIDTH = { default: 304, min: 240, max: 640 };

const DEFAULTS: UiSettings = {
  mode: "edit",
  boxModel: false,
  hoverOutlines: true,
  inspector: true,
  inspectorPinned: false,
  inspectorWidth: INSPECTOR_WIDTH.default,
  zoom: 1,
};
const KEY = "paged-editor:ui";
/** The Library has its own address; the editor's is /editor/. Both are the same app (see vite.config.ts). */
/** The Library's address; the editor's is /editor/?doc=<id>. Both are the same app (see vite.config.ts). */
export const LIBRARY_PATH = `${import.meta.env.BASE_URL}library`;
export const editorPath = (id: string) => `${import.meta.env.BASE_URL}editor/?doc=${encodeURIComponent(id)}`;
export const atLibrary = () => /\/library(\/|\.html)?$/.test(location.pathname);
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];

/**
 * What the inspector shows when no element is selected: the whole document or
 * one page (its section's settings). Null closes the floating inspector.
 */
export type PanelFocus = { kind: "document" } | { kind: "page"; page: number } | null;

export interface LayoutInfo {
  layout: PageLayout[];
  pages: number;
  ms: number;
}

interface UiContextValue {
  settings: UiSettings;
  set: (patch: Partial<UiSettings>) => void;
  toggle: (key: "boxModel" | "hoverOutlines" | "inspector") => void;
  zoomBy: (dir: 1 | -1) => void;
  /** The component open in the studio, or null for the document. */
  studio: string | null;
  openStudio: (id: string | null) => void;
  /**
   * The Library (recent documents and templates) is showing instead of the
   * document. Only the document session changes it, with the address (see
   * DriveProvider): going to the Library closes the document.
   */
  library: boolean;
  setLibrary: (open: boolean) => void;
  /** Latest pagination result, for printing and the status bar. */
  layout: LayoutInfo | null;
  setLayout: (info: LayoutInfo) => void;
  focus: PanelFocus;
  setFocus: (focus: PanelFocus) => void;
  /** False while a freshly loaded document is still settling (see useDocumentSettled). */
  docReady: boolean;
  setDocReady: (ready: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  /**
   * The style copied with Copy style, for Paste style. Elements themselves go
   * through the system clipboard (see useClipboard).
   */
  copiedStyle: StyleMap | null;
  setCopiedStyle: (style: StyleMap | null) => void;
}

const UiContext = createContext<UiContextValue | null>(null);

function load(): UiSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<UiSettings>(load);
  const [studio, openStudio] = useState<string | null>(null);
  const [library, setLibrary] = useState(atLibrary);
  const [layout, setLayoutState] = useState<LayoutInfo | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [focus, setFocus] = useState<PanelFocus>(null);
  const [docReady, setDocReady] = useState(false);
  const [copiedStyle, setCopiedStyle] = useState<StyleMap | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      // Settings just won't persist.
    }
  }, [settings]);

  const set = useCallback((patch: Partial<UiSettings>) => setSettings((s) => ({ ...s, ...patch })), []);
  const toggle = useCallback(
    (key: "boxModel" | "hoverOutlines" | "inspector") => setSettings((s) => ({ ...s, [key]: !s[key] })),
    [],
  );
  const zoomBy = useCallback(
    (dir: 1 | -1) =>
      setSettings((s) => {
        const next = dir > 0 ? ZOOM_STEPS.find((z) => z > s.zoom + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < s.zoom - 0.001);
        return { ...s, zoom: next ?? s.zoom };
      }),
    [],
  );
  useEffect(() => {
    document.title = library ? "Library · Paged Editor" : "Paged Editor";
  }, [library]);

  const setLayout = useCallback((info: LayoutInfo) => {
    const prev = layoutRef.current;
    if (prev && prev.layout === info.layout && prev.ms === info.ms) return;
    setLayoutState(info);
  }, []);

  return (
    <UiContext.Provider
      value={{
        settings,
        set,
        toggle,
        zoomBy,
        studio,
        openStudio,
        library,
        setLibrary,
        layout,
        setLayout,
        focus,
        setFocus,
        docReady,
        setDocReady,
        shortcutsOpen,
        setShortcutsOpen,
        copiedStyle,
        setCopiedStyle,
      }}
    >
      {children}
    </UiContext.Provider>
  );
}

export function useUi() {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error("useUi must be used inside <UiProvider>");
  return ctx;
}
