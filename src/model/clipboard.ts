/**
 * What Paged puts on the system clipboard, and how a paste merges it into a
 * document.
 *
 * A copy writes three flavours:
 * - `application/vnd.paged+json`: the elements and every custom component
 *   they use (files, entry, packages), for pasting into any Paged editor.
 * - `text/html`: the elements as plain HTML for other apps, with the same
 *   payload in a data attribute, because some browsers drop custom clipboard
 *   types (Safari between sites, the async Clipboard API everywhere).
 * - `text/plain`: the elements as markdown.
 */
import { newId } from "./ids";
import { nodesToHtml, nodesToMarkdown } from "./markdown";
import { customType, type ComponentSource, type DocumentModel, type ElementNode } from "./types";

export const PAGED_MIME = "application/vnd.paged+json";
const HTML_ATTR = "data-paged-clipboard";

export interface ClipboardPayload {
  /** Format marker and version. */
  paged: 1;
  nodes: ElementNode[];
  components: ComponentSource[];
}

/** The payload for copying `nodes`: they carry every component they use. */
export function makePayload(doc: DocumentModel, nodes: ElementNode[], extra: ComponentSource[] = []): ClipboardPayload {
  const types = new Set(nodes.map((n) => n.type));
  const components = doc.components.filter((c) => types.has(customType(c.id)));
  for (const c of extra) if (!components.some((x) => x.id === c.id)) components.push(c);
  return { paged: 1, nodes: structuredClone(nodes), components: structuredClone(components) };
}

/** A payload parsed from clipboard text, or null if it isn't one. */
export function parsePayload(json: string | undefined | null): ClipboardPayload | null {
  if (!json) return null;
  try {
    const data = JSON.parse(json) as Partial<ClipboardPayload>;
    if (data?.paged !== 1 || !Array.isArray(data.nodes)) return null;
    const nodes = data.nodes.filter((n): n is ElementNode => !!n && typeof n.type === "string" && typeof n.props === "object");
    const components = (Array.isArray(data.components) ? data.components : []).filter(
      (c): c is ComponentSource => !!c && typeof c.id === "string" && typeof c.files === "object" && c.files !== null,
    );
    return {
      paged: 1,
      nodes: nodes.map((n) => ({ ...n, style: n.style ?? {} })),
      components: components.map((c) => ({ ...c, name: c.name || "Component", entry: c.entry || "index.tsx", dependencies: c.dependencies ?? {} })),
    };
  } catch {
    return null;
  }
}

/* ---------- Encoding for the clipboard ---------- */

function toBase64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export interface EncodedPayload {
  json: string;
  html: string;
  text: string;
}

/**
 * The three clipboard flavours for a payload. `text` replaces the markdown,
 * e.g. with the plain words of a selection inside a paragraph.
 */
export function encodePayload(payload: ClipboardPayload, text?: string): EncodedPayload {
  const json = JSON.stringify(payload);
  // An empty span carries the payload: it survives HTML clean-up better than comments or <meta>.
  const html = `<meta charset="utf-8"><span ${HTML_ATTR}="${toBase64(json)}"></span>${nodesToHtml(payload.nodes)}`;
  return { json, html, text: text ?? nodesToMarkdown(payload.nodes) };
}

/** The payload embedded in copied HTML, if any. */
export function payloadFromHtml(html: string | undefined | null): ClipboardPayload | null {
  if (!html?.includes(HTML_ATTR)) return null;
  const m = new RegExp(`${HTML_ATTR}="([A-Za-z0-9+/=]+)"`).exec(html);
  if (!m) return null;
  try {
    return parsePayload(fromBase64(m[1]));
  } catch {
    return null;
  }
}

/* ---------- Pasting components ---------- */

/** A stable JSON form: object keys sorted, so equal sources compare equal. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Same code, assets, entry file and packages. The name doesn't matter: a renamed component is still the same one. */
export function sameSource(a: ComponentSource, b: ComponentSource) {
  return a.entry === b.entry && stable(a.files) === stable(b.files) && stable(a.dependencies) === stable(b.dependencies);
}

function uniqueName(name: string, taken: Set<string>) {
  if (!taken.has(name)) return name;
  const base = name.replace(/ \d+$/, "");
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * Merges pasted components into the document's:
 * - one with the same source already there (same id first, else any) is used
 *   as is, not duplicated;
 * - one whose id is taken by a different component is added as a copy, with a
 *   new id (and a distinct name);
 * - any other is added as it is.
 * Returns the components to add and how pasted element types map to the
 * document's.
 */
export function mergeComponents(existing: ComponentSource[], pasted: ComponentSource[]) {
  const added: ComponentSource[] = [];
  const types = new Map<string, string>();
  const all = () => [...existing, ...added];
  for (const comp of pasted) {
    const sameId = all().find((c) => c.id === comp.id);
    const match = sameId && sameSource(sameId, comp) ? sameId : all().find((c) => sameSource(c, comp));
    if (match) {
      types.set(customType(comp.id), customType(match.id));
      continue;
    }
    const names = new Set(all().map((c) => c.name));
    if (!sameId) {
      added.push({ ...structuredClone(comp), name: uniqueName(comp.name, names) });
      continue;
    }
    const id = newId().replace("el_", "c_");
    added.push({ ...structuredClone(comp), id, name: uniqueName(comp.name, names) });
    types.set(customType(comp.id), customType(id));
  }
  return { added, types };
}
