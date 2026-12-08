import { Cloud, ExternalLink, FileText, FolderOpen, Monitor, Plus, RotateCw, Trash, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDrive } from "../drive/DriveContext";
import { DriveCancelled, driveFileUrl, hasAccessToken, listRecent, type RecentFile } from "../drive/google";
import type { Commands } from "../editor/commands";
import { BLANK, TEMPLATES, type Template } from "../model/templates";
import { firstPageOf, renderPageImage } from "../render/thumbnail";
import { useContextMenu, type MenuItem } from "../ui/Menu";
import { deleteLocal, listLocal, type LocalEntry } from "./localDocs";
import { openDocumentIds } from "./locks";
import { thumbnailUrl } from "./thumbnails";

/**
 * The Library, at /library or from the ¶ in the top bar. It comes before the
 * editor: going there closes the document. Start one (blank or from a
 * template), or pick up a recent one: autosaved in this browser or opened
 * from Google Drive. Pages sit on the same grey desk as in the editor.
 */
export function Library({ commands: c }: { commands: Commands }) {
  const drive = useDrive();

  return (
    <main className="library">
      <div className="library-inner">
        <section className="library-section" aria-labelledby="library-start">
          <h2 id="library-start" className="library-heading">
            Start a document
          </h2>
          <div className="library-grid">
            <Card
              title={BLANK.title}
              meta={BLANK.description}
              page={
                <span className="lib-page lib-page-new">
                  <Plus size={22} strokeWidth={1.5} aria-hidden />
                </span>
              }
              onOpen={() => drive.startNew(BLANK.create())}
            />
            {TEMPLATES.map((t) => (
              <Card key={t.id} title={t.title} meta={t.description} page={<TemplatePage template={t} />} onOpen={() => drive.startNew(t.create())} />
            ))}
          </div>
        </section>

        <section className="library-section" aria-labelledby="library-recent">
          <div className="library-head">
            <h2 id="library-recent" className="library-heading">
              Recent
            </h2>
            <div className="library-actions">
              <button type="button" className="btn btn-ghost" onClick={c.open.run}>
                <FolderOpen size={14} strokeWidth={1.75} aria-hidden /> Open file…
              </button>
              {drive.configured && (
                <button type="button" className="btn btn-ghost" onClick={c.openDrive.run} disabled={!c.openDrive.enabled}>
                  <Cloud size={14} strokeWidth={1.75} aria-hidden /> Browse Google Drive…
                </button>
              )}
            </div>
          </div>
          <Recent />
        </section>
      </div>
    </main>
  );
}

/** A page and its name. The whole card is one button. */
function Card({
  title,
  meta,
  source,
  page,
  busy,
  onOpen,
  onContextMenu,
}: {
  title: string;
  meta?: string;
  /** Where the document is kept, as an icon before the meta line. */
  source?: { icon: LucideIcon; label: string };
  page: React.ReactNode;
  busy?: boolean;
  onOpen: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  return (
    <button type="button" className={`lib-card${busy ? " is-busy" : ""}`} onClick={onOpen} onContextMenu={onContextMenu} aria-busy={busy}>
      <span className="lib-frame">
        {page}
        {busy && <span className="spinner lib-spinner" aria-hidden />}
      </span>
      <span className="lib-name">{title}</span>
      {meta && (
        <span className="lib-meta">
          {source && (
            <>
              <source.icon size={12} strokeWidth={1.75} aria-hidden />
              <span className="visually-hidden">{source.label}: </span>
            </>
          )}
          <span className="lib-meta-text" title={source ? `${source.label} · ${meta}` : undefined}>
            {meta}
          </span>
        </span>
      )}
    </button>
  );
}

/** A page picture, faded in once loaded; a blank page until then, or if there is none. */
function PageImage({ src }: { src: string | null | undefined }) {
  const [loaded, setLoaded] = useState(false);
  if (!src)
    return (
      <span className={`lib-page lib-page-empty${src === null ? " has-icon" : ""}`}>
        {src === null && <FileText size={20} strokeWidth={1.5} aria-hidden />}
      </span>
    );
  return <img className={`lib-page${loaded ? " is-loaded" : ""}`} src={src} alt="" onLoad={() => setLoaded(true)} draggable={false} />;
}

// Template pictures are drawn once per session.
const templateImages = new Map<string, Promise<string | null>>();
function templateImage(t: Template) {
  let url = templateImages.get(t.id);
  if (!url) {
    const doc = t.create();
    url = t.preview
      ? Promise.resolve(t.preview)
      : renderPageImage(doc, firstPageOf(doc)).then((blob) => (blob ? URL.createObjectURL(blob) : null));
    templateImages.set(t.id, url);
  }
  return url;
}

/** Resolves a picture promise; undefined while it loads, null when there is none. */
function usePicture(get: () => Promise<string | null>, key: string) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setSrc(undefined);
    get().then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
    // `key` names the picture; `get` is a new closure every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return src;
}

function TemplatePage({ template }: { template: Template }) {
  return <PageImage src={usePicture(() => templateImage(template), template.id)} />;
}

function RecentPage({ file }: { file: RecentFile }) {
  return <PageImage src={usePicture(() => thumbnailUrl(file), `${file.id}:${file.headRevisionId}`)} />;
}

type DriveState =
  | { status: "off" }
  | { status: "signed-out" }
  | { status: "loading" }
  | { status: "ready"; files: RecentFile[] }
  | { status: "error"; message: string };

/** One card in Recent: a document in this browser (maybe saving to Drive), or a Drive file not in this browser. */
type Entry =
  | { kind: "local"; key: string; time: number; entry: LocalEntry; file?: RecentFile }
  | { kind: "drive"; key: string; time: number; file: RecentFile };

const driveTime = (f: RecentFile) => Date.parse(f.modifiedByMeTime ?? f.viewedByMeTime ?? f.modifiedTime ?? "") || 0;

/**
 * Documents autosaved in this browser and documents opened from Google Drive,
 * most recent first. A Drive file that is also in the browser shows once and
 * opens the browser's copy, which may have changes not yet in Drive. Drive
 * files are listed only when already signed in (in this tab): the Library
 * doesn't ask for a sign-in itself.
 */
function Recent() {
  const drive = useDrive();
  const contextMenu = useContextMenu();
  const [local, setLocal] = useState<LocalEntry[] | null>(null);
  const [remote, setRemote] = useState<DriveState>(() =>
    !drive.configured ? { status: "off" } : hasAccessToken() ? { status: "loading" } : { status: "signed-out" },
  );
  const [opening, setOpening] = useState<string | null>(null);
  // Documents other tabs have open: they say so, and can't be deleted from here.
  const [elsewhere, setElsewhere] = useState<Set<string>>(new Set());
  const { whenClosed } = drive;

  const loadLocal = useCallback(async () => {
    const [all, open] = await Promise.all([listLocal().catch(() => []), openDocumentIds().catch(() => new Set<string>())]);
    setElsewhere(open);
    setLocal(all.filter((e) => e.listed !== false));
    // Clear out documents never worth listing (a template opened and left untouched).
    const stale = Date.now() - 60 * 60 * 1000;
    for (const e of all) if (e.listed === false && !open.has(e.id) && e.updated < stale) void deleteLocal(e.id).catch(() => {});
  }, []);
  // The document just closed is saved, with a picture of its first page, before listing.
  useEffect(() => {
    void whenClosed().finally(loadLocal);
  }, [whenClosed, loadLocal]);

  const loadDrive = useCallback(async () => {
    setRemote({ status: "loading" });
    try {
      setRemote({ status: "ready", files: await listRecent() });
    } catch (err) {
      if (err instanceof DriveCancelled) setRemote({ status: "signed-out" });
      else setRemote({ status: "error", message: (err as Error).message || String(err) });
    }
  }, []);
  useEffect(() => {
    if (drive.configured && hasAccessToken()) void loadDrive();
  }, [drive.configured, loadDrive]);

  // Opening failed, was cancelled, or stays in another tab: the Library is still here, so clear the spinner.
  useEffect(() => {
    if (drive.status === "idle") setOpening(null);
  }, [drive.status]);
  useEffect(() => {
    if (!drive.conflict) setOpening(null);
  }, [drive.conflict]);

  const entries = useMemo(() => {
    const files = remote.status === "ready" ? remote.files : [];
    const byDriveId = new Map(files.map((f) => [f.id, f]));
    const list: Entry[] = (local ?? []).map((entry) => {
      const file = entry.link?.id ? byDriveId.get(entry.link.id) : undefined;
      return { kind: "local", key: entry.id, time: entry.updated, entry, file };
    });
    const inBrowser = new Set((local ?? []).map((e) => e.link?.id).filter(Boolean));
    for (const file of files) if (!inBrowser.has(file.id)) list.push({ kind: "drive", key: file.id, time: driveTime(file), file });
    return list.sort((a, b) => b.time - a.time);
  }, [local, remote]);

  const remove = async (entry: LocalEntry) => {
    const inDrive = !!entry.link?.id;
    const message = inDrive
      ? entry.dirty
        ? `Remove “${entry.title}” from this browser? Its changes that aren't saved to Google Drive are lost; the file in Drive stays.`
        : `Remove “${entry.title}” from this browser? The file in Google Drive stays.`
      : `Delete “${entry.title}”? It's saved only in this browser, so it can't be brought back.`;
    if (!confirm(message)) return;
    await deleteLocal(entry.id).catch(() => {});
    void loadLocal();
  };

  const status = (() => {
    switch (remote.status) {
      case "error":
        return (
          <div className="library-note">
            <p>Couldn't list your Google Drive documents: {remote.message}</p>
            <button type="button" className="btn" onClick={loadDrive}>
              <RotateCw size={14} strokeWidth={1.75} aria-hidden /> Try again
            </button>
          </div>
        );
      default:
        return null;
    }
  })();

  if (local === null) return <PlaceholderGrid />;

  return (
    <>
      {entries.length > 0 ? (
        <div className="library-grid">
          {entries.map((item) => {
            if (item.kind === "local") {
              const { entry, file } = item;
              const isCurrent = elsewhere.has(entry.id);
              const meta = isCurrent ? "Open in another tab" : entry.link && entry.dirty ? "Unsaved changes" : when("Edited", entry.updated);
              const open = () => {
                setOpening(item.key);
                drive.openLocal(entry.id);
              };
              const items: MenuItem[] = [{ label: "Open", icon: FolderOpen, onSelect: open }];
              if (entry.link?.id) items.push(showInDrive(entry.link.id));
              if (!isCurrent)
                items.push(
                  { type: "separator" },
                  { label: entry.link?.id ? "Remove from this browser" : "Delete", icon: Trash, danger: true, onSelect: () => void remove(entry) },
                );
              return (
                <Card
                  key={item.key}
                  title={entry.title}
                  meta={meta}
                  source={entry.link ? DRIVE : BROWSER}
                  page={<LocalPage entry={entry} file={file} />}
                  busy={opening === item.key}
                  onOpen={open}
                  onContextMenu={(e) => contextMenu(e, items)}
                />
              );
            }
            const { file } = item;
            const open = () => {
              setOpening(item.key);
              drive.openFile(file);
            };
            return (
              <Card
                key={item.key}
                title={file.name.replace(/\.pdoc$/i, "")}
                meta={whenDrive(file)}
                source={DRIVE}
                page={<RecentPage file={file} />}
                busy={opening === item.key}
                onOpen={open}
                onContextMenu={(e) => contextMenu(e, [{ label: "Open", icon: FolderOpen, onSelect: open }, showInDrive(file.id)])}
              />
            );
          })}
          {remote.status === "loading" && <PlaceholderCard />}
        </div>
      ) : remote.status === "loading" ? (
        <PlaceholderGrid />
      ) : (
        !status && <p className="library-note">Documents you work on here, or open from Google Drive, show up here.</p>
      )}
      {status && <div className={entries.length ? "library-after" : undefined}>{status}</div>}
    </>
  );
}

const DRIVE = { icon: Cloud, label: "Google Drive" };
const BROWSER = { icon: Monitor, label: "In this browser" };

const showInDrive = (id: string): MenuItem => ({
  label: "Show in Google Drive",
  icon: ExternalLink,
  onSelect: () => window.open(driveFileUrl(id), "_blank", "noopener"),
});

function PlaceholderCard() {
  return (
    <span className="lib-card is-placeholder" aria-hidden>
      <span className="lib-frame">
        <span className="lib-page lib-page-empty" />
      </span>
      <span className="lib-name">&nbsp;</span>
      <span className="lib-meta">&nbsp;</span>
    </span>
  );
}

function PlaceholderGrid() {
  return (
    <div className="library-grid" aria-busy="true" aria-label="Loading recent documents">
      <PlaceholderCard />
      <PlaceholderCard />
      <PlaceholderCard />
    </div>
  );
}

/** The picture saved with the browser's copy; else Drive's, for a document that saves there. */
function LocalPage({ entry, file }: { entry: LocalEntry; file?: RecentFile }) {
  const own = useMemo(() => (entry.thumbnail ? URL.createObjectURL(entry.thumbnail) : null), [entry.thumbnail]);
  useEffect(() => () => void (own && URL.revokeObjectURL(own)), [own]);
  if (own || !file) return <PageImage src={own} />;
  return <RecentPage file={file} />;
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "Edited 3 hours ago", "Opened yesterday" or "Edited 12 Nov", for a Drive file. */
function whenDrive(f: RecentFile) {
  if (f.modifiedByMeTime) return when("Edited", Date.parse(f.modifiedByMeTime));
  if (f.viewedByMeTime) return when("Opened", Date.parse(f.viewedByMeTime));
  return when("Changed", Date.parse(f.modifiedTime ?? ""));
}

function when(verb: string, time: number) {
  if (!time) return verb;
  const date = new Date(time);
  const seconds = (time - Date.now()) / 1000; // negative: in the past
  const ago = -seconds;
  if (ago < 60) return `${verb} just now`;
  if (ago < 3600) return `${verb} ${relative.format(Math.round(seconds / 60), "minute")}`;
  if (ago < 86400) return `${verb} ${relative.format(Math.round(seconds / 3600), "hour")}`;
  if (ago < 7 * 86400) return `${verb} ${relative.format(Math.round(seconds / 86400), "day")}`;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return `${verb} ${date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })}`;
}
