import { useRef } from "react";
import { useWebMcp } from "./ai/webmcp";
import { useComponentCompiler } from "./custom/useComponentCompiler";
import { DriveLaunchBanner } from "./drive/DriveUi";
import { AppHeader } from "./editor/AppHeader";
import { useCommands, useKeyboardShortcuts } from "./editor/commands";
import { FormatBar } from "./editor/FormatBar";
import { Inspector } from "./editor/Inspector";
import { useRichFormat } from "./editor/richFormat";
import { ShortcutsDialog } from "./editor/ShortcutsDialog";
import { StatusBar } from "./editor/StatusBar";
import { useUi } from "./editor/ui";
import { useClipboardEvents } from "./editor/useClipboard";
import { useLiftOverPages } from "./editor/useLiftOverPages";
import { Workspace } from "./editor/Workspace";
import { useDrive } from "./drive/DriveContext";
import { Library } from "./library/Library";
import { ConflictDialog, SessionScreen } from "./library/SessionScreens";
import { ComponentStudio } from "./studio/ComponentStudio";

/**
 * Three views under one top bar: the document (using components), the
 * component studio (building one) and the Library (choosing a document).
 * Components compile in the background in all of them.
 *
 * In the document, the top bar, the status bar and the inspector float over the
 * canvas, so the pages stay centred; pinning the inspector docks it instead.
 */
export default function App() {
  const ui = useUi();
  const drive = useDrive();
  const commands = useCommands();
  const format = useRichFormat();
  const ref = useRef<HTMLDivElement>(null);
  useKeyboardShortcuts(commands);
  useClipboardEvents();
  useWebMcp();
  useComponentCompiler();
  useLiftOverPages(ref);

  return (
    <div
      ref={ref}
      className={`app${ui.settings.inspectorPinned ? " is-pinned" : ""}${ui.library ? " is-library" : ui.studio ? " is-studio" : ""}${ui.settings.inspector ? "" : " no-inspector"}`}
      style={{ ["--inspector-width" as string]: `${ui.settings.inspectorWidth}px` }}
    >
      <AppHeader commands={commands} />
      {ui.library ? (
        <Library commands={commands} />
      ) : drive.phase !== "open" ? (
        <main className="workspace">
          <SessionScreen />
        </main>
      ) : ui.studio ? (
        <ComponentStudio componentId={ui.studio} onOpen={ui.openStudio} onClose={() => ui.openStudio(null)} />
      ) : (
        <>
          <main className="workspace">
            <Workspace />
          </main>
          {ui.settings.inspector && <Inspector />}
          <StatusBar />
          <FormatBar format={format} />
        </>
      )}
      <ShortcutsDialog commands={commands} />
      <ConflictDialog />
      <DriveLaunchBanner />
    </div>
  );
}
