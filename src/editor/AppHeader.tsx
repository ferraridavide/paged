import { ArrowLeft, CircleHelp, Ellipsis, Eye, FileText, Pencil, Plus, Puzzle, Type, type LucideIcon } from "lucide-react";
import { useDrive } from "../drive/DriveContext";
import { getCompileStatus } from "../elements/registry";
import { useEditor } from "../model/store";
import { customType } from "../model/types";
import { formatShortcut, tidy, useMenu, type MenuItem } from "../ui/Menu";
import { item, useInsertItems, type Command, type Commands } from "./commands";
import { useUi, ZOOM_STEPS } from "./ui";

export type AppMenu = { title: string; items: () => MenuItem[] };

/** The app's menus, shown as submenus of the ··· menu beside the document title. */
export function useAppMenus(c: Commands): AppMenu[] {
  const { state } = useEditor();
  const ui = useUi();
  const drive = useDrive();
  const insertItems = useInsertItems();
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
    { title: "Insert", items: () => [item(c.textBelow), { type: "separator" }, ...insertItems(after, doc.elements.find((n) => n.id === selectedId)?.zone)] },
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
    {
      title: "Components",
      items: () =>
        tidy([
          doc.components.length > 0 && { type: "header", label: "Open in the component studio" },
          ...doc.components.map(
            (comp): MenuItem => ({
              label: getCompileStatus(customType(comp.id))?.state === "error" ? `${comp.name} (failing)` : comp.name,
              icon: Puzzle,
              checked: ui.studio === comp.id,
              onSelect: () => ui.openStudio(comp.id),
            }),
          ),
          { type: "separator" },
          item(c.newComponent),
          ui.studio !== null && item(c.backToDocument),
        ]),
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
  Components: Puzzle,
  Help: CircleHelp,
};

/**
 * Top bar, floating over the canvas: ¶ / document title ··· on the left, then
 * undo/redo, Edit/Preview and Print on the right. It has no background: its two
 * pills are filled with the canvas grey and lift off a page that scrolls under
 * them (data-float, see useLiftOverPages). In the component studio a
 * "Back to document" button takes the right-hand pill's place.
 */
export function AppHeader({ commands: c }: { commands: Commands }) {
  const ui = useUi();
  const menus = useAppMenus(c);
  const menuItems = (): MenuItem[] =>
    tidy([
      ...menus.filter((m) => m.title !== "Help").map((m): MenuItem => ({ label: m.title, icon: MENU_ICONS[m.title], submenu: m.items() })),
      { type: "separator" },
      ...menus.filter((m) => m.title === "Help").map((m): MenuItem => ({ label: m.title, icon: MENU_ICONS.Help, submenu: m.items() })),
    ]);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <Crumbs menu={<MenuButton id="app" icon={Ellipsis} label="Menu" items={menuItems} />} />
      </div>
      <div className="topbar-right">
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

/** ¶ / [document] title ··· — or ¶ / document / component in the studio. */
function Crumbs({ menu }: { menu: React.ReactNode }) {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const title = state.doc.title;
  const component = ui.studio ? state.doc.components.find((comp) => comp.id === ui.studio) : undefined;

  return (
    <nav className="crumbs bar-float" aria-label="Location" data-float>
      <span className="crumb-mark" aria-hidden>
        ¶
      </span>
      <span className="crumb-sep" aria-hidden>
        /
      </span>
      {component ? (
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
          <DocumentButton />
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
    </nav>
  );
}

/** The document icon in the breadcrumb: opens the document's settings in the inspector. */
function DocumentButton() {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const on = ui.focus?.kind === "document" && !state.selectedId;
  return (
    <button
      type="button"
      className="crumb-doc"
      aria-label="Document settings"
      aria-pressed={on}
      data-tip="Document settings"
      onClick={() => {
        ui.set({ inspector: true });
        dispatch({ type: "select", id: null });
        ui.setFocus(on ? null : { kind: "document" });
      }}
    >
      <FileText size={15} strokeWidth={1.6} aria-hidden />
    </button>
  );
}
