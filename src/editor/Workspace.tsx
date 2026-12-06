import { useRef } from "react";
import { useEditor } from "../model/store";
import { PagedDocument } from "../render/PagedDocument";
import { useFocusFollowsSelection } from "./Inspector";
import { useUi } from "./ui";

/**
 * The pages. Edit and Preview render the same layout; Preview drops the editing chrome.
 *
 * Clicking the backdrop clears the selection (and closes a floating inspector);
 * clicking a page's bare margin, or its label above it, selects that page.
 */
export function Workspace() {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const pagesRef = useRef<HTMLDivElement>(null);
  const mode = ui.settings.mode === "edit" ? "edit" : "print";
  useFocusFollowsSelection();

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.matches(".canvas, .pd-pages")) {
      dispatch({ type: "select", id: null });
      ui.setFocus(null);
    } else if (mode === "edit" && t.matches(".pd-page")) {
      dispatch({ type: "select", id: null });
      ui.setFocus({ kind: "page", page: Number(t.dataset.page) });
    } else if (mode === "edit" && t.matches(".pd-content, .pd-margin")) {
      dispatch({ type: "select", id: null });
    }
  };

  const focusedPage = ui.focus?.kind === "page" && !state.selectedId && mode === "edit" ? ui.focus.page : null;

  return (
    <div className="canvas" onMouseDown={onMouseDown}>
      {focusedPage !== null && (
        <style>{`.canvas .pd-page[data-page="${focusedPage}"] { box-shadow: 0 0 0 1.5px var(--accent), var(--shadow-page); }`}</style>
      )}
      <PagedDocument mode={mode} pagesRef={pagesRef} onLayout={ui.setLayout} pageLabels={mode === "edit"} />
    </div>
  );
}
