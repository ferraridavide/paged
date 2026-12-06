import { useEffect, useState } from "react";
import { getCompileStatus, useRegistryVersion } from "../elements/registry";
import { useEditor } from "../model/store";
import { customType } from "../model/types";
import { useUi } from "./ui";

/** The layout must hold still this long before the pages are shown. */
const QUIET_MS = 200;
/** Show the pages anyway after this long (say, a component stuck on a slow package). */
const MAX_WAIT_MS = 6000;

/**
 * Whether the document loaded last has settled: its custom components have all
 * compiled (or failed), web fonts are ready, and pagination has stopped changing
 * for QUIET_MS. Until then every compile and font swap re-paginates, so the pages
 * would jump around as they appear. Resets on every load (New, Open, sample, Drive);
 * editing afterwards never hides the pages again.
 */
export function useDocumentSettled() {
  const { state } = useEditor();
  const ui = useUi();
  useRegistryVersion();
  const load = state.loads;
  const [settledLoad, setSettledLoad] = useState<number | null>(null);
  const [fonts, setFonts] = useState(false);
  const settled = settledLoad === load;

  useEffect(() => {
    if (document.fonts) document.fonts.ready.then(() => setFonts(true));
    else setFonts(true);
  }, []);

  const compiling = state.doc.components.some((c) => {
    const status = getCompileStatus(customType(c.id));
    return !status || status.state === "compiling";
  });

  // Every new layout (ui.layout changes identity) restarts the quiet period.
  useEffect(() => {
    if (settled || compiling || !fonts || !ui.layout) return;
    const t = setTimeout(() => setSettledLoad(load), QUIET_MS);
    return () => clearTimeout(t);
  }, [settled, compiling, fonts, ui.layout, load]);

  useEffect(() => {
    const t = setTimeout(() => setSettledLoad(load), MAX_WAIT_MS);
    return () => clearTimeout(t);
  }, [load]);

  const { setDocReady } = ui;
  useEffect(() => setDocReady(settled), [settled, setDocReady]);
  return settled;
}
