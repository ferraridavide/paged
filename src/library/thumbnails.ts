/**
 * Pictures of page 1 for the Library's documents.
 *
 * Each is kept in the browser's Cache Storage under the file's Drive
 * revision, so a document is fetched again only after it changes. Saving
 * from this browser puts the new picture there straight away. Otherwise it
 * comes from Drive's thumbnail link, or, if that can't be read, from the
 * thumbnail.jpg inside the file itself.
 */
import { downloadFile, fetchThumbnail, type RecentFile } from "../drive/google";
import { readThumbnail } from "../model/pdoc";
import { THUMBNAIL_MIME } from "../render/thumbnail";

const CACHE = "paged-editor:thumbnails";
const PREFIX = "/__paged-thumbnails/";
const keyOf = (id: string, revision?: string) =>
  new URL(`${PREFIX}${encodeURIComponent(id)}/${encodeURIComponent(revision ?? "none")}`, location.origin).href;
const hasCache = () => typeof caches !== "undefined";

/** Object URLs handed out this session, by cache key; null for "no picture". */
const urls = new Map<string, Promise<string | null>>();

/** Remembers `blob` as the picture of this revision of a file (after a save), dropping older ones. */
export function storeThumbnail(id: string, revision: string | undefined, blob: Blob) {
  urls.set(keyOf(id, revision), Promise.resolve(URL.createObjectURL(blob)));
  void persist(id, revision, blob);
}

async function persist(id: string, revision: string | undefined, blob: Blob) {
  const key = keyOf(id, revision);
  if (!hasCache()) return;
  try {
    const cache = await caches.open(CACHE);
    const older = (await cache.keys()).filter((r) => r.url.startsWith(keyOf(id, "")) && r.url !== key);
    await Promise.all(older.map((r) => cache.delete(r)));
    await cache.put(key, new Response(blob, { headers: { "Content-Type": blob.type || THUMBNAIL_MIME } }));
  } catch {
    // Just not cached.
  }
}

// At most three downloads at a time, so a long list doesn't flood the connection.
let active = 0;
const waiting: (() => void)[] = [];
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (active >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await task();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

async function load(file: RecentFile): Promise<Blob | null> {
  const key = keyOf(file.id, file.headRevisionId);
  if (hasCache()) {
    const hit = await caches
      .open(CACHE)
      .then((c) => c.match(key))
      .catch(() => undefined);
    if (hit) return hit.blob();
  }
  // No thumbnail in Drive: the file was last saved without one (before
  // pictures were added, or by another app), so it has none inside either.
  if (!file.thumbnailLink) return null;
  const blob = await limited(async () => {
    try {
      return await fetchThumbnail(file.thumbnailLink!);
    } catch {
      // Drive's thumbnail host may not allow this origin: read the file's own copy.
      const bytes = readThumbnail(await downloadFile(file.id, file.resourceKey));
      return bytes ? new Blob([bytes as BlobPart], { type: THUMBNAIL_MIME }) : null;
    }
  });
  if (blob) void persist(file.id, file.headRevisionId, blob);
  return blob;
}

/** An object URL for the file's page-1 picture, or null when it has none. */
export function thumbnailUrl(file: RecentFile): Promise<string | null> {
  const key = keyOf(file.id, file.headRevisionId);
  let url = urls.get(key);
  if (!url) {
    url = load(file)
      .then((blob) => (blob ? URL.createObjectURL(blob) : null))
      .catch(() => {
        urls.delete(key); // try again next time
        return null;
      });
    urls.set(key, url);
  }
  return url;
}
