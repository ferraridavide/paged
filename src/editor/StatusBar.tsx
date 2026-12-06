import { Minus, Plus } from "lucide-react";
import { DriveStatus } from "../drive/DriveUi";
import { useEditor } from "../model/store";
import { sectionsOf } from "../layout/sections";
import { useMenu } from "../ui/Menu";
import { useUi, ZOOM_STEPS } from "./ui";

/**
 * Bottom bar, floating over the canvas as two pills: pages (and sections) on the
 * left; Drive status and zoom on the right. Like the top bar's pills they
 * lift off a page that passes under them (data-float, see useLiftOverPages).
 */
export function StatusBar() {
  const { state } = useEditor();
  const ui = useUi();
  const menu = useMenu();
  const sectionCount = sectionsOf(state.doc).length;
  const zoom = Math.round(ui.settings.zoom * 100);

  return (
    <footer className="status-bar">
      <div className="status-group" data-float>
      <span>
        {!ui.docReady || !ui.layout ? (
          "Loading…"
        ) : (
          <>
            {`${ui.layout.pages} page${ui.layout.pages === 1 ? "" : "s"}`}
            {sectionCount > 1 && <span className="status-dim"> · {sectionCount} sections</span>}
          </>
        )}
      </span>
      </div>
      <span className="status-spacer" />
      <div className="status-group" data-float>
      <DriveStatus />
      <div className="zoom-control">
        <button onClick={() => ui.zoomBy(-1)} disabled={ui.settings.zoom <= ZOOM_STEPS[0]} title="Zoom out">
          <Minus size={12} />
        </button>
        <button
          className="zoom-value"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            menu.open({
              x: r.left,
              y: r.top - 8 - ZOOM_STEPS.length * 28,
              items: ZOOM_STEPS.map((z) => ({
                label: `${Math.round(z * 100)}%`,
                checked: Math.abs(ui.settings.zoom - z) < 0.001,
                onSelect: () => ui.set({ zoom: z }),
              })),
            });
          }}
        >
          {zoom}%
        </button>
        <button onClick={() => ui.zoomBy(1)} disabled={ui.settings.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} title="Zoom in">
          <Plus size={12} />
        </button>
      </div>
      </div>
    </footer>
  );
}
