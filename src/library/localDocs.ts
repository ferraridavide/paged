/**
 * Documents autosaved in this browser. Every document open in a tab has an id
 * (in the address: /editor/?doc=<id>) and two IndexedDB records: its entry
 * (title, time, Drive link, a picture of page 1), which the Library lists,
 * and the document itself, read only when it's opened.
 *
 * Every open document is saved, so a reload finds it, but only those worth
 * listing (edited, or opened from Drive or a file) show in the Library: a
 * template nobody typed in isn't. Unlisted ones are cleared out later.
 */
import type { DriveLink } from "../drive/DriveContext";
import type { DocumentModel } from "../model/types";

export interface LocalEntry {
  id: string;
  title: string;
  /** Last change, in ms. */
  updated: number;
  /** The Drive file it saves to, if any, and whether it has changes not in Drive. */
  link: DriveLink | null;
  dirty: boolean;
  /** Shown in the Library's Recent list. */
  listed: boolean;
  /** Page 1, taken when the document was last left for the Library. */
  thumbnail?: Blob;
}

const DB = "paged-editor-library";
const ENTRIES = "entries";
const DOCS = "docs";

let db: Promise<IDBDatabase> | null = null;
function open() {
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(ENTRIES, { keyPath: "id" });
      req.result.createObjectStore(DOCS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      db = null;
      reject(req.error);
    };
  });
  return db;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export const newLocalId = () => `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Every entry (listed or not), most recently changed first. */
export async function listLocal(): Promise<LocalEntry[]> {
  const tx = (await open()).transaction(ENTRIES);
  const all = await result(tx.objectStore(ENTRIES).getAll() as IDBRequest<LocalEntry[]>);
  return all.sort((a, b) => b.updated - a.updated);
}

export async function getLocal(id: string): Promise<{ entry: LocalEntry; doc: DocumentModel } | null> {
  const tx = (await open()).transaction([ENTRIES, DOCS]);
  const [entry, doc] = await Promise.all([
    result(tx.objectStore(ENTRIES).get(id) as IDBRequest<LocalEntry | undefined>),
    result(tx.objectStore(DOCS).get(id) as IDBRequest<DocumentModel | undefined>),
  ]);
  return entry && doc ? { entry, doc } : null;
}

/** The entry saving to this Drive file, if any. */
export async function findByDriveId(driveId: string): Promise<LocalEntry | undefined> {
  return (await listLocal()).find((e) => e.link?.id === driveId);
}

/**
 * Saves a document and its entry. `touched` moves it to the top of the list;
 * otherwise it keeps its time (rewriting the same document after a reload).
 * The picture is kept.
 */
export async function putLocal(
  id: string,
  doc: DocumentModel,
  info: { link: DriveLink | null; dirty: boolean; listed: boolean },
  touched: boolean,
) {
  const tx = (await open()).transaction([ENTRIES, DOCS], "readwrite");
  const entries = tx.objectStore(ENTRIES);
  const old = (await result(entries.get(id) as IDBRequest<LocalEntry | undefined>)) ?? null;
  const entry: LocalEntry = {
    id,
    title: doc.title.trim() || "Untitled",
    updated: touched || !old ? Date.now() : old.updated,
    link: info.link,
    dirty: info.dirty,
    listed: info.listed,
    ...(old?.thumbnail ? { thumbnail: old.thumbnail } : {}),
  };
  entries.put(entry);
  tx.objectStore(DOCS).put(doc, id);
  await done(tx);
}

export async function setLocalThumbnail(id: string, thumbnail: Blob) {
  const tx = (await open()).transaction(ENTRIES, "readwrite");
  const entries = tx.objectStore(ENTRIES);
  const entry = await result(entries.get(id) as IDBRequest<LocalEntry | undefined>);
  if (entry) entries.put({ ...entry, thumbnail });
  await done(tx);
}

export async function deleteLocal(id: string) {
  const tx = (await open()).transaction([ENTRIES, DOCS], "readwrite");
  tx.objectStore(ENTRIES).delete(id);
  tx.objectStore(DOCS).delete(id);
  await done(tx);
}

/* ---------- Rescue copies ----------
   IndexedDB writes started while a tab closes may not finish, so the last state
   also goes to localStorage then, and the next open of the document prefers it
   when it's newer. */

const RESCUE = "paged-editor:rescue:";

export interface Opened {
  doc: DocumentModel;
  link: DriveLink | null;
  dirty: boolean;
  listed: boolean;
}

export function writeRescue(id: string, opened: Opened) {
  try {
    localStorage.setItem(RESCUE + id, JSON.stringify({ ...opened, at: Date.now() }));
  } catch {
    // Too big for localStorage: IndexedDB has the last debounced save.
  }
}

/** The document as last saved, with its Drive link; null when this browser doesn't have it. */
export async function readLocal(id: string): Promise<Opened | null> {
  const saved = await getLocal(id).catch(() => null);
  let rescue: (Opened & { at: number }) | null = null;
  try {
    rescue = JSON.parse(localStorage.getItem(RESCUE + id) ?? "null");
    localStorage.removeItem(RESCUE + id);
  } catch {
    // Unreadable: ignore it.
  }
  if (rescue && (!saved || rescue.at > saved.entry.updated)) {
    const { at: _at, ...opened } = rescue;
    await putLocal(id, opened.doc, opened, true).catch(() => {});
    return opened;
  }
  return saved && { doc: saved.doc, link: saved.entry.link, dirty: saved.entry.dirty, listed: saved.entry.listed !== false };
}

/* ---------- From before the list ----------
   The editor kept one document in localStorage, with its Drive link beside it. */

export async function migrateLegacy() {
  const raw = localStorage.getItem("paged-editor:document");
  if (raw === null) return;
  try {
    const doc = JSON.parse(raw) as DocumentModel;
    const current = JSON.parse(localStorage.getItem("paged-editor:current") ?? "null") as { id?: string } | null;
    const drive = JSON.parse(localStorage.getItem("paged-editor:drive") ?? "null") as { link?: DriveLink; dirty?: boolean } | null;
    const id = current?.id ?? newLocalId();
    if (doc?.version === 1 && Array.isArray(doc.elements) && !(await getLocal(id))) {
      // It may be someone's work: list it.
      await putLocal(id, doc, { link: drive?.link ?? null, dirty: !!drive?.dirty, listed: true }, true);
    }
  } catch {
    // Unreadable: nothing to bring over.
  }
  for (const key of ["paged-editor:document", "paged-editor:current", "paged-editor:drive", "paged-editor:edited"]) localStorage.removeItem(key);
}
