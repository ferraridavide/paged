import { ArrowLeft, CircleHelp, Ellipsis, Eye, FileText, Pencil, Plus, Puzzle, Type, type LucideIcon } from "lucide-react";
import { useDrive } from "../drive/DriveContext";
import { useEditor } from "../model/store";
import { formatShortcut, tidy, useMenu, type MenuItem, type PanelApi } from "../ui/Menu";
import { insertPanel, insertTarget } from "./InsertPanel";
import { item, type Command, type Commands } from "./commands";
import { useUi, ZOOM_STEPS } from "./ui";

/** A submenu of the ··· menu: a list of items, or a panel (Insert). */
export type AppMenu = { title: string } & ({ items: () => MenuItem[] } | { panel: (api: PanelApi) => React.ReactNode });

/** The app's menus, shown as submenus of the ··· menu beside the document title. */
export function useAppMenus(c: Commands): AppMenu[] {
  const { state } = useEditor();
  const ui = useUi();
  const drive = useDrive();
  const { doc, selectedId } = state;
  const after = (() => {
    const i = doc.elements.findIndex((n) => n.id === selectedId);
    return i >= 0 ? i + 1 : undefined;
  })();

  return [
    {
      title: "File",
      items: () =>
        tidy([
        item(c.library),
        { type: "separator" },
        item(c.newDocument),
        item(c.open),
        item(c.openDrive),
        { type: "separator" },
        item(c.save),
        item(c.saveDriveAs),
        drive.link && item(c.download),
        { type: "separator" },
        item(c.loadSample),
        { type: "separator" },
        item(c.pageSetup),
        item(c.print),
      ]),
    },
    {
      title: "Edit",
      items: () => [
        item(c.undo),
        item(c.redo),
        { type: "separator" },
        item(c.cut),
        item(c.copy),
        item(c.paste),
        item(c.duplicate),
        { type: "separator" },
        item(c.moveUp),
        item(c.moveDown),
        { type: "separator" },
        item(c.copyStyle),
        item(c.pasteStyle),
        item(c.clearStyle),
        { type: "separator" },
        item(c.remove),
        item(c.deselect),
      ],
    },
    // Below the selection, in its zone; else at the end.
    { title: "Insert", panel: insertPanel(insertTarget(doc, after, doc.elements.find((n) => n.id === selectedId)?.zone), c.textBelow) },
    {
      title: "Format",
      items: () => [
        { type: "header", label: c.bold.enabled ? "Selected text" : "Select text in a paragraph" },
        item(c.bold),
        item(c.italic),
        item(c.underline),
        item(c.strike),
        { type: "separator" },
        item(c.clearFormatting),
      ],
    },
    {
      title: "View",
      items: () => [
        item(c.editMode),
        item(c.previewMode),
        { type: "separator" },
        item(c.boxModel),
        item(c.hoverOutlines),
        item(c.inspector),
        { type: "separator" },
        item(c.zoomIn),
        item(c.zoomOut),
        item(c.zoomReset),
        {
          label: "Zoom",
          submenu: ZOOM_STEPS.map((z) => ({
            label: `${Math.round(z * 100)}%`,
            checked: Math.abs(ui.settings.zoom - z) < 0.001,
            onSelect: () => ui.set({ zoom: z }),
          })),
        },
      ],
    },
    { title: "Help", items: () => [item(c.shortcuts), { type: "separator" }, item(c.github), item(c.privacy), item(c.terms), item(c.commit)] },
  ];
}

const MENU_ICONS: Record<string, LucideIcon> = {
  File: FileText,
  Edit: Pencil,
  Insert: Plus,
  Format: Type,
  View: Eye,
  Help: CircleHelp,
};

/**
 * Top bar, floating over the canvas: ¶ / document title ··· on the left, then
 * undo/redo, Edit/Preview and Print on the right. It has no background: its two
 * pills are filled with the canvas grey and lift off a page that scrolls under
 * them (data-float, see useLiftOverPages). In the component studio a
 * "Back to document" button takes the right-hand pill's place. The Library
 * comes before the document, so it has no way back other than opening one.
 */
export function AppHeader({ commands: c }: { commands: Commands }) {
  const ui = useUi();
  // No document while one opens, or after another tab took it: just the ¶.
  const docOpen = useDrive().phase === "open" && !ui.library;
  const menus = useAppMenus(c);
  const menuItems = (): MenuItem[] =>
    tidy([
      ...menus
        .filter((m) => m.title !== "Help")
        .map((m): MenuItem => ({ label: m.title, icon: MENU_ICONS[m.title], ...("panel" in m ? { panel: m.panel } : { submenu: m.items() }) })),
      { type: "separator" },
      ...menus.filter((m) => m.title === "Help").map((m): MenuItem => ({ label: m.title, icon: MENU_ICONS.Help, ...("panel" in m ? { panel: m.panel } : { submenu: m.items() }) })),
    ]);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <Crumbs
          onLibrary={c.library.run}
          bare={!docOpen && !ui.library}
          menu={docOpen ? <MenuButton id="app" icon={Ellipsis} label="Menu" items={menuItems} /> : null}
        />
      </div>
      <div className="topbar-right">
        {docOpen && (
          <div className="bar-float" data-float>
            {ui.studio ? (
              <button type="button" className="bar-text" onClick={c.backToDocument.run}>
                <ArrowLeft size={15} strokeWidth={1.75} aria-hidden />
                Back to document
              </button>
            ) : (
              <>
                <CommandButton cmd={c.undo} />
                <CommandButton cmd={c.redo} />
                <span className="bar-divider" aria-hidden />
                <ModeSwitch c={c} />
                <CommandButton cmd={c.print} label="Print or save as PDF" />
              </>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

/** Icon-only button with a tooltip naming it (and its shortcut). */
function BarButton({
  icon: Icon,
  label,
  shortcut,
  pressed,
  disabled,
  onClick,
  onMouseDown,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  onMouseDown?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className="bar-button"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-tip={shortcut ? `${label}  ${formatShortcut(shortcut)}` : label}
      onClick={onClick}
      onMouseDown={onMouseDown}
    >
      <Icon size={17} strokeWidth={1.6} aria-hidden />
    </button>
  );
}

function CommandButton({ cmd, label }: { cmd: Command; label?: string }) {
  return (
    <BarButton
      icon={cmd.icon ?? Ellipsis}
      label={label ?? cmd.label}
      shortcut={cmd.keys?.[0]}
      disabled={cmd.enabled === false}
      onClick={cmd.run}
    />
  );
}

/** A button that opens a menu below it; pressing it again closes the menu. */
function MenuButton({ id, icon, label, items }: { id: string; icon: LucideIcon; label: string; items: () => MenuItem[] }) {
  const menu = useMenu();
  // The "menubar:" source and class let MenuProvider leave a press on the button to it.
  const source = `menubar:${id}`;
  const open = menu.current?.source === source;
  return (
    <span className="menubar bar-menu">
      <BarButton
        icon={icon}
        label={label}
        pressed={open}
        onMouseDown={(e) => {
          e.preventDefault();
          if (open) return menu.close();
          const r = e.currentTarget.getBoundingClientRect();
          menu.open({ items: items(), x: r.left, y: r.bottom + 6, source });
        }}
      />
    </span>
  );
}

/**
 * Edit / Preview, spelled out: the mode you are in is the highlighted one.
 * aria-label keeps the tooltip (CSS generated content) out of the accessible name.
 */
function ModeSwitch({ c }: { c: Commands }) {
  const ui = useUi();
  const mode = ui.settings.mode;
  const tip = `Switch  ${formatShortcut(c.togglePreview.keys[0])}`;
  return (
    <div className="segmented bar-mode" role="group" aria-label="Mode">
      <button type="button" aria-label="Edit" aria-pressed={mode === "edit"} className={mode === "edit" ? "is-on" : ""} data-tip={tip} onClick={c.editMode.run}>
        <Pencil size={13} strokeWidth={1.75} aria-hidden /> Edit
      </button>
      <button type="button" aria-label="Preview" aria-pressed={mode === "preview"} className={mode === "preview" ? "is-on" : ""} data-tip={tip} onClick={c.previewMode.run}>
        <Eye size={13} strokeWidth={1.75} aria-hidden /> Preview
      </button>
    </div>
  );
}

/** ¶ / title ···, ¶ / document / component in the studio, or ¶ / Library. The ¶ opens the Library. */
function Crumbs({ menu, onLibrary, bare }: { menu: React.ReactNode; onLibrary: () => void; bare: boolean }) {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const title = state.doc.title;
  const component = ui.studio ? state.doc.components.find((comp) => comp.id === ui.studio) : undefined;

  return (
    <nav className="crumbs bar-float" aria-label="Location" data-float>
      <button type="button" className="crumb-mark" aria-label="Library" data-tip="Library" onClick={onLibrary}>
        ¶
      </button>
      {!bare && (
        <>
          <span className="crumb-sep" aria-hidden>
            /
          </span>
          {ui.library ? (
            <span className="crumb-current">Library</span>
          ) : component ? (
            <>
              <button type="button" className="crumb-link" onClick={() => ui.openStudio(null)}>
                {title || "Untitled"}
              </button>
              <span className="crumb-sep" aria-hidden>
                /
              </span>
              <span className="crumb-current">
                <Puzzle size={15} strokeWidth={1.6} aria-hidden />
                {component.name}
              </span>
            </>
          ) : (
            <>
              {/* Grows with its text: an invisible copy in the same grid cell sets the width. */}
              <span className="crumb-title" data-value={title || "Untitled"}>
                <input
                  value={title}
                  size={1}
                  placeholder="Untitled"
                  aria-label="Document title"
                  spellCheck={false}
                  onChange={(e) => dispatch({ type: "updateDoc", patch: { title: e.target.value } })}
                />
              </span>
            </>
          )}
          {menu}
        </>
      )}
    </nav>
  );
}
