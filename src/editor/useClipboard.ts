/**
 * Copy, cut and paste through the system clipboard.
 *
 * The keyboard goes through the browser's own copy/cut/paste events (they
 * can read and write any clipboard type without asking for permission).
 * Menu items write by firing a copy event themselves, and read with the
 * async Clipboard API, which the browser may ask the user to allow.
 *
 * What a paste does depends on where it lands:
 * - nothing being typed in: the elements go below the selected element (in
 *   its header/footer zone), or at the end of the document;
 * - inside a paragraph: a single paragraph's text goes in at the caret with
 *   its formatting; several blocks split the paragraph around them;
 * - inside other text (a heading, list item, cell…): text goes in at the
 *   caret, lines become list items, anything else goes below the element.
 *
 * The clipboard holds Paged elements (with their components), markdown or
 * plain text, or an image.
 */
import { useEffect, useRef } from "react";
import { getSelectionOffsets, requestCaret } from "../layout/caret";
import { encodePayload, makePayload, parsePayload, payloadFromHtml, PAGED_MIME, type ClipboardPayload, type EncodedPayload } from "../model/clipboard";
import { newId } from "../model/ids";
import { markdownToNodes, newElement, parseInline } from "../model/markdown";
import { marksAt, normalizeRuns, propsRuns, replaceRange, runsText, sliceRuns, type Run } from "../model/runs";
import { useEditor, type Action, type EditorState } from "../model/store";
import type { ComponentSource, ElementNode, Zone } from "../model/types";
import { useUi } from "./ui";

/** What was on the clipboard. */
interface ClipboardContent {
  payload: ClipboardPayload | null;
  text: string;
  images: Blob[];
}

/** Elements to paste, and the components they need. */
interface Pasted {
  nodes: ElementNode[];
  components: ComponentSource[];
  /** From plain text or markdown, not copied Paged elements. */
  fromText: boolean;
}

/* ---------- Writing ---------- */

let pendingCopy: EncodedPayload | null = null;

function writeTransfer(data: DataTransfer, encoded: EncodedPayload) {
  data.setData("text/plain", encoded.text);
  data.setData("text/html", encoded.html);
  data.setData(PAGED_MIME, encoded.json);
}

/**
 * Puts a payload on the system clipboard from a menu click. A copy event,
 * fired with execCommand, writes the same types the keyboard does; where the
 * browser won't fire one, the async API writes HTML (which carries the
 * payload) and markdown.
 */
export async function writeClipboard(payload: ClipboardPayload) {
  const encoded = encodePayload(payload);
  pendingCopy = encoded;
  let fired = false;
  try {
    fired = document.execCommand("copy") && pendingCopy === null;
  } catch {
    // Not supported: use the async API.
  }
  pendingCopy = null;
  if (fired) return;
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": new Blob([encoded.text], { type: "text/plain" }),
      "text/html": new Blob([encoded.html], { type: "text/html" }),
    }),
  ]);
}

/* ---------- Reading ---------- */

function fromTransfer(data: DataTransfer): ClipboardContent {
  return {
    payload: parsePayload(data.getData(PAGED_MIME)) ?? payloadFromHtml(data.getData("text/html")),
    text: data.getData("text/plain"),
    images: [...data.files].filter((f) => f.type.startsWith("image/")),
  };
}

/** Reads the system clipboard for a menu's Paste. */
async function readClipboard(): Promise<ClipboardContent> {
  if (!navigator.clipboard?.read) return { payload: null, text: await navigator.clipboard.readText(), images: [] };
  const content: ClipboardContent = { payload: null, text: "", images: [] };
  for (const item of await navigator.clipboard.read()) {
    const read = async (type: string) => (item.types.includes(type) ? (await item.getType(type)).text() : "");
    content.payload ??= payloadFromHtml(await read("text/html"));
    content.text ||= await read("text/plain");
    for (const type of item.types) if (type.startsWith("image/")) content.images.push(await item.getType(type));
  }
  return content;
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Copied elements or text (as markdown), which can be pasted during the event itself. */
function toPastedNow(content: ClipboardContent): Pasted | null {
  if (content.payload?.nodes.length || content.payload?.components.length) {
    const { nodes, components } = content.payload;
    return { nodes: nodes.map((n) => ({ ...structuredClone(n), id: newId() })), components, fromText: false };
  }
  if (!content.text.trim()) return null;
  const nodes = markdownToNodes(content.text);
  // A few words pasted into a sentence keep the spaces around them.
  if (nodes.length === 1 && nodes[0].type === "text" && !/[\r\n]/.test(content.text)) {
    nodes[0] = { ...nodes[0], props: { runs: parseInline(content.text) } };
  }
  return { nodes, components: [], fromText: true };
}

/** The clipboard as elements: copied elements first, then text, then images. */
async function toPasted(content: ClipboardContent): Promise<Pasted | null> {
  const now = toPastedNow(content);
  if (now || !content.images.length) return now;
  const urls = await Promise.all(content.images.map(dataUrl));
  return { nodes: urls.map((src) => newElement("image", { src })), components: [], fromText: false };
}

/* ---------- Where a paste lands ---------- */

const isField = (el: Element | null) => !!el?.closest("input, textarea, select, .monaco-editor");

/** The editable text field (on the page) holding the caret, if any. */
function focusedText(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  return active?.isContentEditable ? active.closest<HTMLElement>("[data-caret-key]") : null;
}

/** "el_x/items/2" → node id and field path. */
function caretField(host: HTMLElement) {
  const [id, ...path] = (host.dataset.caretKey ?? "").split("/");
  return { id, path };
}

/** Puts the caret at the end of an element's text, or leaves text editing if it has none. */
function caretAtEnd(node: ElementNode | undefined) {
  const p = node?.props as Record<string, unknown> | undefined;
  if (node?.type === "text") return requestCaret(`${node.id}/text`, runsText(propsRuns(p!)).length);
  if (node?.type === "heading") return requestCaret(`${node.id}/text`, String(p!.text ?? "").length);
  if (node?.type === "list" && Array.isArray(p!.items) && p!.items.length) {
    const items = p!.items as string[];
    return requestCaret(`${node.id}/items/${items.length - 1}`, items[items.length - 1].length);
  }
  (document.activeElement as HTMLElement | null)?.blur();
}

/** Plain text of pasted elements that are a single block of text, else null. */
function singleText(p: Pasted): string | null {
  if (p.nodes.length !== 1 || p.components.length) return null;
  const n = p.nodes[0];
  if (n.type === "text") return runsText(propsRuns(n.props));
  if (n.type === "heading") return String((n.props as { text?: string }).text ?? "");
  return null;
}

/** Pasted elements as lines (for list items), or null if some aren't text. */
function asLines(p: Pasted): string[] | null {
  if (p.components.length) return null;
  const lines: string[] = [];
  for (const n of p.nodes) {
    const props = n.props as Record<string, unknown>;
    if (n.type === "list") lines.push(...((props.items as string[]) ?? []));
    else if (n.type === "text") lines.push(...runsText(propsRuns(props)).split("\n"));
    else if (n.type === "heading") lines.push(String(props.text ?? ""));
    else return null;
  }
  return lines;
}

type Dispatch = (action: Action) => void;

/** Pastes at an index in the body or a zone, after the selection, or at the end. */
function pasteElements(state: EditorState, dispatch: Dispatch, pasted: Pasted, at?: { index: number; zone?: Zone }) {
  const { elements } = state.doc;
  let target = at;
  if (!target) {
    const selected = elements.findIndex((n) => n.id === state.selectedId);
    // Below the selection, in its zone; else at the end of the body.
    target =
      selected >= 0
        ? { index: selected + 1, zone: elements[selected].zone }
        : { index: elements.reduce((last, n, i) => (n.zone ? last : i), -1) + 1 };
  }
  dispatch({ type: "paste", nodes: pasted.nodes, components: pasted.components, ...target });
  const last = pasted.nodes.at(-1);
  if (last) requestAnimationFrame(() => document.querySelector(`[data-node-id="${CSS.escape(last.id)}"]`)?.scrollIntoView({ block: "nearest" }));
}

/** Pastes into a paragraph at its selection. */
function pasteIntoParagraph(state: EditorState, dispatch: Dispatch, pasted: Pasted, host: HTMLElement, node: ElementNode) {
  const sel = getSelectionOffsets(host);
  if (!sel) return pasteElements(state, dispatch, pasted);
  const base = Number(host.dataset.caretBase ?? 0);
  const [start, end] = [base + sel.start, base + sel.end];
  const runs = propsRuns(node.props);
  const key = `${node.id}/text`;
  // Text from elsewhere takes on the formatting at the caret, like typing; Paged text keeps its own.
  const runsOf = (n: ElementNode): Run[] =>
    propsRuns(n.props).map((r) => (pasted.fromText && !r.marks ? { ...r, marks: marksAt(runs, start) } : r));
  const plainParagraph = (n: ElementNode | undefined) => n?.type === "text" && !Object.keys(n.style).length && !n.classes?.length;

  // One paragraph: its text goes in at the caret.
  if (pasted.nodes.length === 1 && !pasted.components.length && pasted.nodes[0].type === "text") {
    const insert = runsOf(pasted.nodes[0]);
    dispatch({ type: "updateProps", id: node.id, patch: { runs: replaceRange(runs, start, end, insert) } });
    requestCaret(key, start + runsText(insert).length);
    return;
  }

  // Several blocks: the paragraph splits at the caret. Plain paragraphs at
  // either end join the text before and after it, as in a word processor.
  const middle = [...pasted.nodes];
  let head = sliceRuns(runs, 0, start);
  let tail = sliceRuns(runs, end, runsText(runs).length);
  let caret = 0;
  if (plainParagraph(middle[0])) head = normalizeRuns([...head, ...runsOf(middle.shift()!)]);
  if (middle.length && plainParagraph(middle.at(-1))) {
    const last = runsOf(middle.pop()!);
    caret = runsText(last).length;
    tail = normalizeRuns([...last, ...tail]);
  }
  const out: ElementNode[] = [];
  if (runsText(head)) out.push({ ...node, props: { ...node.props, runs: head } });
  out.push(...middle);
  const after = runsText(tail) ? { ...node, id: newId(), props: { ...node.props, runs: tail } } : null;
  if (after) out.push(after);
  // `index` places them if the paragraph is gone by then (an empty one placed by a click is dropped).
  const index = state.doc.elements.findIndex((n) => n.id === node.id);
  dispatch({ type: "paste", nodes: out, components: pasted.components, index, zone: node.zone, replace: node.id });
  if (after) requestCaret(`${after.id}/text`, caret);
  else caretAtEnd(out.at(-1));
}

/** Pastes into a plain text field: a heading, list item, table cell, caption… Returns false to let the browser paste. */
function pasteIntoField(state: EditorState, dispatch: Dispatch, pasted: Pasted, host: HTMLElement, node: ElementNode): boolean {
  const { path } = caretField(host);
  const multiline = host.hasAttribute("data-multiline");

  // Lines into a list item become items.
  if (node.type === "list" && path[0] === "items") {
    const lines = asLines(pasted);
    const sel = getSelectionOffsets(host);
    if (lines && lines.length > 1 && sel) {
      const i = Number(path[1]);
      const items = (node.props as { items: string[] }).items;
      const current = items[i] ?? "";
      const next = [...lines];
      next[0] = current.slice(0, sel.start) + next[0];
      const caret = next[next.length - 1].length;
      next[next.length - 1] += current.slice(sel.end);
      dispatch({ type: "updateProps", id: node.id, patch: { items: [...items.slice(0, i), ...next, ...items.slice(i + 1)] } });
      requestCaret(`${node.id}/items/${i + next.length - 1}`, caret);
      return true;
    }
  }

  // Text goes in at the caret, without markdown syntax.
  const text = singleText(pasted);
  if (text !== null) {
    document.execCommand("insertText", false, multiline ? text : text.replace(/\s*\n\s*/g, " "));
    return true;
  }
  // A table cell takes copied text as it is.
  if (multiline && pasted.fromText) return false;

  // Anything else goes below the element.
  const index = state.doc.elements.findIndex((n) => n.id === node.id);
  pasteElements(state, dispatch, pasted, { index: index + 1, zone: node.zone });
  caretAtEnd(pasted.nodes.at(-1));
  return true;
}

/* ---------- Hooks ---------- */

/** Copy, cut and paste for menus. */
export function useClipboardActions() {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const latest = useRef(state);
  latest.current = state;

  const copy = (nodes: ElementNode[], extra: ComponentSource[] = []) =>
    writeClipboard(makePayload(latest.current.doc, nodes, extra)).catch((err: Error) => alert(`Could not copy: ${err.message}`));

  return {
    copy: (node: ElementNode) => copy([node]),
    cut: (node: ElementNode) => {
      void copy([node]);
      dispatch({ type: "remove", id: node.id });
    },
    /** Copies a component, with one element using it when it compiles, so pasting shows it. */
    copyComponent: (comp: ComponentSource, instance: ElementNode | null) => copy(instance ? [instance] : [], [comp]),
    /** Pastes at `index` (in `zone`), or after the selection when it's omitted. */
    paste: async (at?: { index: number; zone?: Zone }) => {
      let pasted: Pasted | null;
      try {
        pasted = await toPasted(await readClipboard());
      } catch {
        alert(`The browser didn't allow reading the clipboard. Press ${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘V" : "Ctrl+V"} to paste instead.`);
        return;
      }
      if (!pasted) return;
      ui.set({ mode: "edit" });
      pasteElements(latest.current, dispatch, pasted, at);
    },
  };
}

/** Handles the browser's copy, cut and paste events for the document. Mount once. */
export function useClipboardEvents() {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const latest = useRef({ state, dispatch, ui });
  latest.current = { state, dispatch, ui };

  useEffect(() => {
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      if (!e.clipboardData) return;
      // A menu's Copy, fired through execCommand.
      if (pendingCopy) {
        writeTransfer(e.clipboardData, pendingCopy);
        pendingCopy = null;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const { state, dispatch, ui } = latest.current;
      if (ui.studio !== null || isField(e.target as Element)) return;
      const host = focusedText();
      const selection = window.getSelection();

      // Text selected in a paragraph: its formatting travels with it.
      if (host?.hasAttribute("data-rich")) {
        const sel = getSelectionOffsets(host);
        const node = state.doc.elements.find((n) => n.id === caretField(host).id);
        if (!sel || sel.start === sel.end || !node) return;
        const base = Number(host.dataset.caretBase ?? 0);
        const runs = propsRuns(node.props);
        const part = sliceRuns(runs, base + sel.start, base + sel.end);
        const copied: ElementNode = { id: newId(), type: "text", props: { runs: part }, style: {} };
        writeTransfer(e.clipboardData, encodePayload(makePayload(state.doc, [copied]), runsText(part)));
        e.preventDefault();
        if (cut) {
          dispatch({ type: "updateProps", id: node.id, patch: { runs: replaceRange(runs, base + sel.start, base + sel.end, []) } });
          requestCaret(`${node.id}/text`, base + sel.start);
        }
        return;
      }
      // Other text, or text selected on the page (in Preview): the browser copies it.
      if (host || (selection && !selection.isCollapsed)) return;

      const node = state.doc.elements.find((n) => n.id === state.selectedId);
      if (!node) return;
      writeTransfer(e.clipboardData, encodePayload(makePayload(state.doc, [node])));
      e.preventDefault();
      if (cut) dispatch({ type: "remove", id: node.id });
    };

    const onPaste = (e: ClipboardEvent) => {
      const { state, dispatch, ui } = latest.current;
      if (!e.clipboardData || ui.studio !== null || isField(e.target as Element)) return;
      // Clipboard data is only readable during the event: take it now.
      const content = fromTransfer(e.clipboardData);
      const pasted = toPastedNow(content);
      if (!pasted && !content.images.length) return;
      const host = focusedText();
      const node = host ? state.doc.elements.find((n) => n.id === caretField(host).id) : undefined;
      // Text that isn't an element's field (e.g. inside a component): leave it to the browser.
      if (host ? !node : (e.target as HTMLElement | null)?.isContentEditable) return;

      if (host && node && pasted) {
        if (host.hasAttribute("data-rich")) {
          e.preventDefault();
          pasteIntoParagraph(state, dispatch, pasted, host, node);
        } else if (pasteIntoField(state, dispatch, pasted, host, node)) {
          e.preventDefault();
        }
        return;
      }
      // Elements, or an image: below the element being typed in, else below the selection.
      e.preventDefault();
      ui.set({ mode: "edit" });
      const at = node ? { index: state.doc.elements.indexOf(node) + 1, zone: node.zone } : undefined;
      void toPasted(content).then((p) => p && pasteElements(latest.current.state, dispatch, p, at));
    };

    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    // Capture: decide before an editable field handles the event itself.
    document.addEventListener("copy", copy, true);
    document.addEventListener("cut", cut, true);
    document.addEventListener("paste", onPaste, true);
    return () => {
      document.removeEventListener("copy", copy, true);
      document.removeEventListener("cut", cut, true);
      document.removeEventListener("paste", onPaste, true);
    };
  }, []);
}
