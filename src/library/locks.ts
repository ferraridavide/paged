/**
 * One tab at a time per document.
 *
 * A tab holds a Web Lock named after the document while it has it open. The
 * browser drops the lock when the tab closes or crashes, so a lock is never
 * left behind. Taking a document over from another tab is a handshake on a
 * BroadcastChannel: the holder saves its last changes, closes the document and
 * lets go; if it doesn't answer (a frozen tab), the lock is stolen anyway,
 * and the holder hears about that too.
 *
 * Without Web Locks (old browsers) every open succeeds, as before.
 */

const supported = typeof navigator !== "undefined" && !!navigator.locks && typeof BroadcastChannel !== "undefined";
const lockName = (id: string) => `paged-editor:doc:${id}`;
const channel = supported ? new BroadcastChannel("paged-editor:documents") : null;

type Message = { type: "take"; id: string } | { type: "released"; id: string };

/** Release functions of the locks this tab holds, by document id. */
const held = new Map<string, () => void>();

/**
 * What this tab does when another tab takes its document: `saveAndClose` runs
 * before the lock is let go (the other tab then reads what it saved); `stolen`
 * when the lock was taken without a handshake.
 */
let handlers: { saveAndClose: (id: string) => Promise<void>; stolen: (id: string) => void } | null = null;
export function onTakenOver(h: typeof handlers) {
  handlers = h;
}

channel?.addEventListener("message", (e: MessageEvent<Message>) => {
  const msg = e.data;
  if (msg.type !== "take" || !held.has(msg.id)) return;
  void (async () => {
    try {
      await handlers?.saveAndClose(msg.id);
    } finally {
      release(msg.id);
      channel.postMessage({ type: "released", id: msg.id } satisfies Message);
    }
  })();
});

/** Holds the lock until release() (or until another tab steals it). Resolves once held. */
function hold(id: string, options: LockOptions): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request(lockName(id), options, (lock) => {
        if (!lock) {
          resolve(false);
          return;
        }
        resolve(true);
        return new Promise<void>((let_go) => held.set(id, let_go));
      })
      .catch(() => {
        // Stolen by another tab that got no answer from this one.
        if (!held.delete(id)) return;
        handlers?.stolen(id);
      });
  });
}

/**
 * Takes the document's lock if no other tab has it; false when another tab
 * does. Tries for a moment first: a tab that is reloading lets go only as its
 * old page goes away.
 */
export async function acquire(id: string): Promise<boolean> {
  if (!supported || held.has(id)) return true;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await hold(id, { ifAvailable: true })) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

// Leaving the page lets go at once, so a reload (or the next tab) gets the
// document straight away. A page brought back from the back-forward cache has
// lost its locks, so it starts over.
if (supported) {
  window.addEventListener("pagehide", () => [...held.keys()].forEach(release));
  window.addEventListener("pageshow", (e) => e.persisted && location.reload());
}

/** Takes the document from the tab that has it: that tab saves and closes it first. */
export async function takeOver(id: string): Promise<void> {
  if (!supported) return;
  const released = new Promise<void>((resolve) => {
    const timer = setTimeout(done, 4000);
    function done() {
      clearTimeout(timer);
      channel!.removeEventListener("message", onMessage);
      resolve();
    }
    function onMessage(e: MessageEvent<Message>) {
      if (e.data.type === "released" && e.data.id === id) done();
    }
    channel!.addEventListener("message", onMessage);
  });
  channel!.postMessage({ type: "take", id } satisfies Message);
  await released;
  // Free by now; if the other tab never answered, steal it.
  await hold(id, { steal: true });
}

export function release(id: string) {
  held.get(id)?.();
  held.delete(id);
}

/** Ids of the documents open in other tabs (or this one). */
export async function openDocumentIds(): Promise<Set<string>> {
  if (!supported) return new Set(held.keys());
  const { held: locks = [] } = await navigator.locks.query();
  const prefix = lockName("");
  return new Set(locks.map((l) => l.name ?? "").filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)));
}
