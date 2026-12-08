/**
 * The document session: which document this tab has open, and its link to
 * a Google Drive file.
 *
 * - Address: the editor is at /editor/?doc=<id>, the Library at /library.
 *   Every tab can have its own document; Back and Forward move between them
 *   and the Library. /editor/ alone reopens the most recent document (the
 *   sample on a first visit).
 * - Saving: the open document is written to the browser's list (localDocs)
 *   as you edit, with its Drive link and whether it has changes not in Drive.
 * - One tab per document (locks): opening one that another tab has asks
 *   where to continue. The tab that gives it up saves, closes it and says so.
 * - Closing: going to the Library, or opening another document, closes this
 *   one. With changes not saved to Drive it asks first, as closing the tab does.
 * - Drive: File → Save writes back to the linked file, with a picture of
 *   page 1 that Drive and the Library show.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { atLibrary, editorPath, LIBRARY_PATH, useUi } from "../editor/ui";
import { acquire, onTakenOver, openDocumentIds, release, takeOver } from "../library/locks";
import {
  findByDriveId,
  getLocal,
  listLocal,
  migrateLegacy,
  newLocalId,
  putLocal,
  readLocal,
  setLocalThumbnail,
  writeRescue,
  type Opened,
} from "../library/localDocs";
import { storeThumbnail } from "../library/thumbnails";
import { blankDocument } from "../model/blank";
import { packDocument, PDOC_MIME, readDocumentBytes } from "../model/pdoc";
import { sampleDocument } from "../model/sample";
import { useEditor } from "../model/store";
import type { DocumentModel } from "../model/types";
import { firstPageOf, renderPageImage, THUMBNAIL_MIME } from "../render/thumbnail";
import {
  createFile,
  downloadFile,
  DriveCancelled,
  driveConfigured,
  DriveError,
  getAccessToken,
  getFile,
  hasAccessToken,
  pickDocument,
  pickFolder,
  preloadDrive,
  takeDriveLaunch,
  updateFile,
  type DriveFile,
  type DriveLaunch,
  type Thumbnail,
} from "./google";

export interface DriveLink {
  /** The Drive file. Unset for a document started from Drive's "New" menu, until its first save. */
  id?: string;
  name: string;
  mimeType: string;
  /** Where a not-yet-saved "New" document goes. */
  folderId?: string;
  resourceKey?: string;
  /** The Drive revision this document was opened from or last saved as. */
  revision?: string;
  canEdit: boolean;
}

type Status = "idle" | "opening" | "saving";

/**
 * - booting: finding and opening a document (spinner)
 * - open: a document is in the editor
 * - library: the Library is showing; no document is open
 * - taken: another tab took this tab's document
 */
export type Phase = "booting" | "open" | "library" | "taken";

/** Asked when the document being opened is open in another tab. */
export interface Conflict {
  title: string;
  choose: (where: "here" | "there") => void;
}

interface DriveContextValue {
  /** .env.local has the Google settings. */
  configured: boolean;
  link: DriveLink | null;
  status: Status;
  /** The document differs from what was last opened from or saved to Drive. */
  dirty: boolean;
  /** A request from Drive's "Open with" / "New" menu, waiting for the user's click. */
  launch: DriveLaunch | null;
  acceptLaunch: () => void;
  dismissLaunch: () => void;
  /** Open from Google Drive (the Picker). */
  open: () => void;
  /** Opens a file from the Library's list. */
  openFile: (file: { id: string; resourceKey?: string }) => void;
  save: () => void;
  saveAs: () => void;
  /** Stop saving to Drive. */
  unlink: () => void;

  phase: Phase;
  /** The open document's id in the browser's list; null when none is open. */
  currentId: string | null;
  conflict: Conflict | null;
  /** The title of the document another tab took, for the message shown here. */
  takenTitle: string | null;
  /** Closes the document (asking first if it has changes not in Drive) and shows the Library; false if the user stayed. */
  goToLibrary: () => boolean;
  /** Opens a document autosaved in this browser. */
  openLocal: (id: string) => void;
  /** Opens a document read from a local .pdoc file. */
  openDocument: (doc: DocumentModel) => void;
  /**
   * Starts `doc` (blank or a template) in place of the open document. When
   * signed in to Drive it saves there: the first ⌘S asks for a folder.
   */
  startNew: (doc: DocumentModel) => void;
  /** Settles when the document last closed is saved and let go of (the Library lists after it). */
  whenClosed: () => Promise<void>;
}

const DriveContext = createContext<DriveContextValue | null>(null);

// Read once, before React renders twice in StrictMode.
const LAUNCH = takeDriveLaunch();

const fileName = (doc: DocumentModel) => `${doc.title.trim() || "Untitled"}.pdoc`;
const docIdInAddress = () => new URLSearchParams(location.search).get("doc");

const linkTo = (file: DriveFile, extra?: Partial<DriveLink>): DriveLink => ({
  id: file.id,
  name: file.name,
  mimeType: file.mimeType,
  folderId: file.parents?.[0],
  resourceKey: file.resourceKey,
  revision: file.headRevisionId,
  canEdit: file.capabilities?.canEdit !== false,
  ...extra,
});

/** Keeps the picture just sent with a save, so the Library shows it without fetching it back. */
function remember(file: DriveFile, thumbnail: { blob: Blob } | null) {
  if (thumbnail) storeThumbnail(file.id, file.headRevisionId, thumbnail.blob);
}

/** Runs a Drive action, reporting errors; closing a Google popup is not an error. */
async function report(task: () => Promise<void>) {
  try {
    await task();
  } catch (err) {
    if (err instanceof DriveCancelled) return;
    console.error(err);
    alert(`Google Drive: ${err instanceof DriveError ? err.message : (err as Error).message || String(err)}`);
  }
}

/** How opening a document or the Library changes the address: a new history entry, this one, or none (Back/Forward got there). */
type How = "push" | "replace" | "none";
function go(url: string, how: How) {
  if (how === "push") history.pushState(null, "", url);
  else if (how === "replace") history.replaceState(null, "", url);
}

export function DriveProvider({ children }: { children: ReactNode }) {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const [link, setLink] = useState<DriveLink | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [launch, setLaunch] = useState<DriveLaunch | null>(LAUNCH);
  // The document as it is in Drive; null when unknown (it had changes when it was opened).
  const [clean, setClean] = useState<DocumentModel | null>(null);
  const [phase, setPhase] = useState<Phase>(() => (atLibrary() ? "library" : "booting"));
  const [current, setCurrent] = useState<{ id: string; listed: boolean } | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [takenTitle, setTakenTitle] = useState<string | null>(null);

  const docRef = useRef(state.doc);
  docRef.current = state.doc;
  const busy = useRef(false);
  const layoutRef = useRef(ui.layout);
  layoutRef.current = ui.layout;
  // After a "load", the reducer normalizes the document: mark the result clean.
  const cleanAfterLoad = useRef(false);
  // Set just before a load: the id and listing of the document being opened.
  const nextLoad = useRef<{ id: string; listed: boolean } | null>(null);

  // Edited since it was opened: every edit adds an undo step, and opening clears history.
  const [edited, setEdited] = useState(false);
  const loaded = useRef({ loads: state.loads, past: state.past });
  useEffect(() => {
    if (state.loads !== loaded.current.loads) {
      loaded.current = { loads: state.loads, past: state.past };
      setEdited(false);
      setCurrent(nextLoad.current);
      nextLoad.current = null;
    } else if (state.past !== loaded.current.past) setEdited(true);
  }, [state.loads, state.past]);

  useEffect(() => {
    if (!cleanAfterLoad.current) return;
    cleanAfterLoad.current = false;
    setClean(state.doc);
  }, [state.doc]);

  const dirty = link !== null && state.doc !== clean;

  // ---- Saving to the browser's list ----

  type Snapshot = { doc: DocumentModel; id: string | null; listed: boolean; link: DriveLink | null; dirty: boolean };
  const latest = useRef<Snapshot>({ doc: state.doc, id: null, listed: false, link, dirty });
  latest.current = { doc: state.doc, id: current?.id ?? null, listed: !!current && (current.listed || edited), link, dirty };
  // The document last written under its id: writing the same one again keeps its place in the list.
  const persisted = useRef<{ id: string | null; doc: DocumentModel | null }>({ id: null, doc: null });

  const write = useCallback(async (snap: Snapshot) => {
    if (!snap.id) return;
    const touched = persisted.current.id !== snap.id || persisted.current.doc !== snap.doc;
    persisted.current = { id: snap.id, doc: snap.doc };
    await putLocal(snap.id, snap.doc, snap, touched).catch((err) => console.warn("Could not save in this browser", err));
  }, []);
  const flush = useCallback(() => write(latest.current), [write]);

  useEffect(() => {
    const t = setTimeout(flush, 500);
    return () => clearTimeout(t);
  }, [state.doc, link, dirty, edited, current, flush]);

  // Hidden or closing: save now, and keep a rescue copy in case that write doesn't finish.
  useEffect(() => {
    const onHide = () => {
      void flush();
      const { id, ...rest } = latest.current;
      if (id) writeRescue(id, rest);
    };
    const onVisibility = () => document.visibilityState === "hidden" && void flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flush]);

  useEffect(preloadDrive, []);

  // Closing the tab: the document stays in this browser, but changes not yet
  // saved to Drive (or still uploading) wouldn't be in the Drive file.
  const unsaved = phase === "open" && (dirty || status === "saving");
  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // older browsers
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsaved]);

  /** Page 1 as a JPEG, from the layout on screen when it's this document's. */
  const snapshot = useCallback(async (doc: DocumentModel): Promise<(Thumbnail & { blob: Blob }) | null> => {
    const layout = layoutRef.current?.layout;
    const blob = await renderPageImage(doc, layout?.length && doc === docRef.current ? layout : firstPageOf(doc));
    return blob ? { blob, bytes: new Uint8Array(await blob.arrayBuffer()), mime: THUMBNAIL_MIME } : null;
  }, []);

  // ---- Opening and closing ----

  /** Before closing the open document: asks if it has changes not saved to Drive (a save in progress finishes anyway). */
  const confirmClose = useCallback(() => {
    if (phase !== "open" || !link || !dirty || status === "saving") return true;
    const name = link.id ? link.name : fileName(docRef.current);
    return confirm(`“${name}” has changes that aren't saved to Google Drive.\n\nLeave it without saving?`);
  }, [dirty, link, phase, status]);

  const closing = useRef<Promise<void>>(Promise.resolve());
  /**
   * Closes the open document: saves it to the list (with a picture of page 1
   * when it's laid out on screen), then lets other tabs have it.
   */
  const closeCurrent = useCallback(() => {
    const snap = latest.current;
    if (!snap.id) return closing.current;
    const id = snap.id;
    const laidOut = !!layoutRef.current?.layout.length && snap.doc === docRef.current;
    latest.current = { ...snap, id: null };
    setCurrent(null);
    setLink(null);
    setClean(null);
    closing.current = (async () => {
      await write(snap);
      if (laidOut && snap.listed) {
        const shot = await snapshot(snap.doc);
        if (shot) await setLocalThumbnail(id, shot.blob).catch(() => {});
      }
      release(id);
    })();
    return closing.current;
  }, [snapshot, write]);

  const showLibrary = useCallback(
    (how: How) => {
      if (!atLibrary()) go(LIBRARY_PATH, how);
      ui.openStudio(null);
      ui.setLibrary(true);
      setPhase("library");
    },
    [ui],
  );

  /** Puts a document in the editor. */
  const loadInto = useCallback(
    (id: string, opened: Opened, how: How) => {
      nextLoad.current = { id, listed: opened.listed };
      cleanAfterLoad.current = !!opened.link && !opened.dirty;
      dispatch({ type: "load", doc: opened.doc });
      setLink(opened.link);
      if (!cleanAfterLoad.current) setClean(null);
      go(editorPath(id), how);
      ui.openStudio(null);
      ui.setLibrary(false);
      setTakenTitle(null);
      setPhase("open");
    },
    [dispatch, ui],
  );

  /**
   * Opens document `id`, read by `read` once this tab has it: if another tab
   * has it open, asks where to continue first.
   */
  const openId = useCallback(
    async (id: string, read: () => Promise<Opened | null>, how: How) => {
      if (!(await acquire(id))) {
        const title = (await getLocal(id).catch(() => null))?.entry.title ?? "This document";
        const where = await new Promise<"here" | "there">((resolve) =>
          setConflict({ title, choose: (w) => (setConflict(null), resolve(w)) }),
        );
        if (where === "there") {
          showLibrary(how === "none" ? "replace" : how);
          return;
        }
        await takeOver(id);
      }
      const opened = await read().catch(() => null);
      if (!opened) {
        release(id);
        alert("This document isn't saved in this browser any more.");
        showLibrary(how === "none" ? "replace" : how);
        return;
      }
      loadInto(id, opened, how);
    },
    [loadInto, showLibrary],
  );

  /** /editor/ with no document: the most recent one not open in another tab, or the sample on a first visit. */
  const openDefault = useCallback(
    async (how: How) => {
      const [entries, elsewhere] = await Promise.all([listLocal().catch(() => []), openDocumentIds().catch(() => new Set<string>())]);
      const listed = entries.filter((e) => e.listed !== false);
      const recent = listed.find((e) => !elsewhere.has(e.id));
      if (recent) return openId(recent.id, () => readLocal(recent.id), how);
      if (listed.length) return showLibrary("replace");
      return openId(newLocalId(), async () => ({ doc: sampleDocument(), link: null, dirty: false, listed: false }), how);
    },
    [openId, showLibrary],
  );

  /** Closes the open document (callers ask first) and opens another. */
  const switchTo = useCallback(
    (id: string, read: () => Promise<Opened | null>) => {
      void closeCurrent();
      setPhase("booting");
      void openId(id, read, "push");
    },
    [closeCurrent, openId],
  );

  // First load: the document (or the Library) in the address.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      await migrateLegacy().catch(() => {});
      if (atLibrary()) return;
      const id = docIdInAddress();
      if (id) await openId(id, () => readLocal(id), "replace");
      else await openDefault("replace");
    })();
  }, [openDefault, openId]);

  // Back and Forward: to the Library closes the document; to another document's address opens it.
  const api = useRef({ confirmClose, closeCurrent, openId, openDefault, showLibrary, phase });
  api.current = { confirmClose, closeCurrent, openId, openDefault, showLibrary, phase };
  useEffect(() => {
    const onPop = () => {
      const a = api.current;
      const here = latest.current.id;
      const target = atLibrary() ? null : docIdInAddress();
      if (a.phase === "open" && target === here) return;
      if (a.phase === "library" && atLibrary()) return;
      if (a.phase === "open" && !a.confirmClose()) {
        // Staying: this history entry becomes the document's again.
        if (here) history.replaceState(null, "", editorPath(here));
        return;
      }
      void a.closeCurrent();
      if (atLibrary()) return a.showLibrary("none");
      setPhase("booting");
      void (target ? a.openId(target, () => readLocal(target), "none") : a.openDefault("replace"));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Another tab takes this tab's document: save, close it and say so.
  useEffect(() => {
    const taken = (title: string) => {
      setTakenTitle(title);
      ui.setLibrary(false);
      setPhase("taken");
    };
    onTakenOver({
      saveAndClose: async (id) => {
        if (latest.current.id !== id) return;
        const title = latest.current.doc.title.trim() || "Untitled";
        await api.current.closeCurrent();
        taken(title);
      },
      stolen: (id) => {
        if (latest.current.id !== id) return;
        latest.current = { ...latest.current, id: null };
        setCurrent(null);
        setLink(null);
        setClean(null);
        taken(latest.current.doc.title.trim() || "Untitled");
      },
    });
    return () => onTakenOver(null);
  }, [ui]);

  const goToLibrary = useCallback(() => {
    if (phase === "library") return true;
    if (!confirmClose()) return false;
    void closeCurrent();
    showLibrary("push");
    return true;
  }, [closeCurrent, confirmClose, phase, showLibrary]);

  const startNew = useCallback(
    (doc: DocumentModel) => {
      if (!confirmClose()) return;
      const link = driveConfigured && hasAccessToken() ? { name: fileName(doc), mimeType: PDOC_MIME, canEdit: true } : null;
      switchTo(newLocalId(), async () => ({ doc, link, dirty: false, listed: false }));
    },
    [confirmClose, switchTo],
  );

  const openDocument = useCallback(
    (doc: DocumentModel) => {
      if (confirmClose()) switchTo(newLocalId(), async () => ({ doc, link: null, dirty: false, listed: true }));
    },
    [confirmClose, switchTo],
  );

  const openLocal = useCallback(
    (id: string) => {
      if (id === latest.current.id) return;
      if (confirmClose()) switchTo(id, () => readLocal(id));
    },
    [confirmClose, switchTo],
  );

  const whenClosed = useCallback(() => closing.current, []);

  // ---- Google Drive ----

  /** One Drive action at a time. */
  const run = useCallback((next: Status, task: () => Promise<void>) => {
    if (busy.current) return;
    if (!driveConfigured) {
      alert(
        "Google Drive isn't set up for this copy of Paged Editor.\n\n" +
          "Add VITE_GOOGLE_CLIENT_ID, VITE_GOOGLE_API_KEY and VITE_GOOGLE_APP_ID to .env.local " +
          "and restart the dev server (see docs/google-drive.md).",
      );
      return;
    }
    busy.current = true;
    void report(async () => {
      setStatus(next);
      try {
        await task();
      } finally {
        busy.current = false;
        setStatus("idle");
      }
    });
  }, []);

  /** Downloads a Drive file and opens it (callers ask before closing the open document). */
  const openById = useCallback(
    async (id: string, resourceKey?: string, userId?: string) => {
      await getAccessToken(userId);
      const file = await getFile(id, resourceKey);
      if (file.mimeType === "application/vnd.google-apps.folder") throw new DriveError(`“${file.name}” is a folder.`);
      if (file.mimeType.startsWith("application/vnd.google-apps."))
        throw new DriveError(`“${file.name}” is a Google Docs file, not a Paged Editor document (.pdoc).`);
      const bytes = await downloadFile(id, resourceKey);
      let doc: DocumentModel;
      try {
        doc = readDocumentBytes(bytes);
      } catch (err) {
        throw new DriveError(`“${file.name}” isn't a Paged Editor document: ${(err as Error).message}`);
      }
      // Opened before: it keeps its place in the browser's list, and if that copy
      // has changes not yet in Drive, it's the one that opens.
      const known = await findByDriveId(file.id).catch(() => undefined);
      const fresh: Opened = { doc, link: linkTo(file, { resourceKey: resourceKey ?? file.resourceKey }), dirty: false, listed: true };
      switchTo(known?.id ?? newLocalId(), async () => {
        const saved = known ? await readLocal(known.id) : null;
        return saved?.dirty ? saved : fresh;
      });
    },
    [switchTo],
  );

  const open = useCallback(() => {
    if (!confirmClose()) return;
    run("opening", async () => {
      const picked = await pickDocument();
      await openById(picked.id, picked.resourceKey);
    });
  }, [confirmClose, openById, run]);

  const openFile = useCallback(
    (file: { id: string; resourceKey?: string }) => {
      if (!confirmClose()) return;
      run("opening", () => openById(file.id, file.resourceKey));
    },
    [confirmClose, openById, run],
  );

  const saveAs = useCallback(() => {
    if (phase !== "open") return;
    run("saving", async () => {
      const name = fileName(docRef.current);
      const folder = await pickFolder(name);
      const doc = docRef.current;
      const thumbnail = await snapshot(doc);
      const file = await createFile(name, packDocument(doc, thumbnail?.bytes), folder.id, thumbnail);
      remember(file, thumbnail);
      setLink(linkTo(file, { folderId: folder.id, canEdit: true }));
      setClean(doc);
    });
  }, [phase, run, snapshot]);

  const save = useCallback(() => {
    if (phase !== "open") return;
    // Started from the Library: no folder yet, so ask for one.
    if (!link || (!link.id && !link.folderId)) return saveAs();
    if (!link.canEdit) {
      if (confirm(`You can view “${link.name}” but not change it in Google Drive. Save a copy to your Drive?`)) saveAs();
      return;
    }
    run("saving", async () => {
      const doc = docRef.current;
      const thumbnail = await snapshot(doc);
      const bytes = packDocument(doc, thumbnail?.bytes);
      if (!link.id) {
        // Started from Drive's "New" menu: the first save creates the file there.
        const file = await createFile(fileName(doc), bytes, link.folderId, thumbnail);
        remember(file, thumbnail);
        setLink(linkTo(file, { folderId: link.folderId, canEdit: true }));
        setClean(doc);
        return;
      }
      const current = await getFile(link.id, link.resourceKey);
      if (
        link.revision &&
        current.headRevisionId &&
        current.headRevisionId !== link.revision &&
        !confirm(
          `“${current.name}” was changed in Google Drive after you opened it, maybe by someone else.\n\n` +
            "Replace it with your version? (Drive keeps the other one in its version history.)",
        )
      )
        return;
      const file = await updateFile(link.id, bytes, current.mimeType || PDOC_MIME, link.resourceKey, thumbnail);
      remember(file, thumbnail);
      setLink(linkTo(file, { folderId: link.folderId, resourceKey: link.resourceKey }));
      setClean(doc);
    });
  }, [link, phase, run, saveAs, snapshot]);

  const acceptLaunch = useCallback(() => {
    const request = launch;
    if (!request || !confirmClose()) return;
    setLaunch(null);
    if (request.action === "open") {
      run("opening", () => openById(request.id, request.resourceKey, request.userId));
      return;
    }
    // "New" in Drive: an empty document that saves into that folder.
    const doc = blankDocument();
    const newLink = { name: fileName(doc), mimeType: PDOC_MIME, folderId: request.folderId, canEdit: true };
    switchTo(newLocalId(), async () => ({ doc, link: newLink, dirty: false, listed: false }));
  }, [confirmClose, launch, openById, run, switchTo]);

  const dismissLaunch = useCallback(() => setLaunch(null), []);

  const unlink = useCallback(() => {
    setLink(null);
    setClean(null);
  }, []);

  const value = useMemo(
    () => ({
      configured: driveConfigured,
      link,
      status,
      dirty,
      launch,
      acceptLaunch,
      dismissLaunch,
      open,
      openFile,
      save,
      saveAs,
      unlink,
      phase,
      currentId: current?.id ?? null,
      conflict,
      takenTitle,
      goToLibrary,
      openLocal,
      openDocument,
      startNew,
      whenClosed,
    }),
    [
      link,
      status,
      dirty,
      launch,
      acceptLaunch,
      dismissLaunch,
      open,
      openFile,
      save,
      saveAs,
      unlink,
      phase,
      current,
      conflict,
      takenTitle,
      goToLibrary,
      openLocal,
      openDocument,
      startNew,
      whenClosed,
    ],
  );
  return <DriveContext.Provider value={value}>{children}</DriveContext.Provider>;
}

export function useDrive() {
  const ctx = useContext(DriveContext);
  if (!ctx) throw new Error("useDrive must be used inside <DriveProvider>");
  return ctx;
}
