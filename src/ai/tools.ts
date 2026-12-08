/**
 * The editor's tools, as agents see them (offered over WebMCP).
 *
 * Elements are described to agents in a simple form ({ type, props, style,
 * classes }); paragraphs may be given as `text` with inline markdown.
 */
import { getLogs } from "../custom/logs";
import { getCompileStatus, getDefinition, customDefinitions, ELEMENTS } from "../elements/registry";
import { plainText } from "../layout/pageInfo";
import { newId } from "../model/ids";
import { parseInline } from "../model/markdown";
import { customType, type ComponentFile, type ComponentSource, type ElementNode, type StyleMap } from "../model/types";
import { fetchVersions, newComponent } from "../studio/files";
import { checkComponent } from "./componentCheck";
import type { JsonSchema, Tool, ToolContext } from "./types";
import { fieldInfo } from "./fieldInfo";

/* ---------- Elements in and out ---------- */

interface ElementInput {
  type: string;
  props?: Record<string, unknown>;
  text?: string;
  style?: StyleMap;
  classes?: string[];
}

const ELEMENT_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", description: 'Element type: "heading", "text", "list", "table", "image", "divider", "spacer", "page-break", or "custom:<componentId>".' },
    props: { type: "object", description: "The element's props (see list_element_types). Missing props get their defaults." },
    text: { type: "string", description: 'For "text" and "heading": the text. Paragraphs accept **bold**, *italic*, ~~strikethrough~~ and `code`.' },
    style: { type: "object", description: 'Optional CSS declarations, kebab-case: { "font-size": "14pt" }.' },
    classes: { type: "array", items: { type: "string" }, description: "Optional CSS classes, styled from the document CSS." },
  },
  required: ["type"],
};

/** Turns a model's element into a node, filling in defaults. Throws on unknown types. */
export function toNode(input: ElementInput): ElementNode {
  const def = getDefinition(input.type);
  if (!def) throw new Error(`Unknown element type "${input.type}". Call list_element_types.`);
  const created = def.create();
  const props: Record<string, unknown> = { ...created.props, ...(input.props ?? {}) };
  if (input.type === "text") {
    const text = input.text ?? (typeof props.text === "string" ? props.text : undefined);
    if (text !== undefined) props.runs = parseInline(text);
    delete props.text;
    if (!Array.isArray(props.runs)) props.runs = [];
  } else if (input.text !== undefined && "text" in created.props) {
    props.text = input.text;
  }
  if (input.type === "heading") props.level = Math.min(6, Math.max(1, Number(props.level ?? 2)));
  const node: ElementNode = { id: newId(), type: def.type, props, style: { ...(created.style ?? {}), ...(input.style ?? {}) } };
  if (input.classes?.length) node.classes = input.classes;
  return node;
}

/** One line per element, for get_document. */
function brief(n: ElementNode, index: number) {
  const def = getDefinition(n.type);
  const text = plainText(n) || def?.summary?.(n.props as never) || "";
  return {
    id: n.id,
    index,
    type: n.type,
    ...(def && n.type.startsWith("custom:") ? { label: def.label } : {}),
    ...(n.zone ? { zone: n.zone } : {}),
    ...(n.classes?.length ? { classes: n.classes } : {}),
    ...(text ? { text: text.length > 160 ? `${text.slice(0, 160)}…` : text } : {}),
  };
}

function nodeOut(n: ElementNode) {
  const { id, type, props, style, classes, zone, state } = n;
  // State can hold large data URLs (saved stills): only list its keys.
  return { id, type, props, style, classes, zone, ...(state ? { stateKeys: Object.keys(state) } : {}) };
}

function findIndex(ctx: ToolContext, id: string) {
  const i = ctx.editor.getState().doc.elements.findIndex((n) => n.id === id);
  if (i < 0) throw new Error(`No element with id "${id}". Call get_document for the current ids.`);
  return i;
}

/* ---------- Components ---------- */

function getComponent(ctx: ToolContext, id: string): ComponentSource {
  const c = ctx.editor.getState().doc.components.find((x) => x.id === id || customType(x.id) === id);
  if (!c) throw new Error(`No component with id "${id}". Call get_document for the list.`);
  return c;
}

/** Resolves "latest" (or a range) to an exact version, as the studio's Configuration does. */
async function pin(name: string, version: string) {
  if (/^\d+\.\d+\.\d+/.test(version)) return version;
  const { latest } = await fetchVersions(name);
  if (!latest) throw new Error(`Couldn't find a version of "${name}" on npm.`);
  return latest;
}

/* ---------- The tools ---------- */

const obj = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({ type: "object", properties, required });

export const getDocument: Tool = {
  name: "get_document",
  description:
    "Read the document: title, page count, page settings, the document CSS, every element (id, type, short text) in order, the selected element, and the custom components. Call this first.",
  inputSchema: obj({}),
  readOnly: true,
  async run(_input, ctx) {
    const { doc, selectedId } = ctx.editor.getState();
    return {
      title: doc.title,
      pages: ctx.editor.pages(),
      page: { size: doc.page.size, orientation: doc.page.orientation, margin: doc.page.margin, fontFamily: doc.page.fontFamily, fontSize: doc.page.fontSize },
      documentCss: doc.customCss.length > 3000 ? `${doc.customCss.slice(0, 3000)}…` : doc.customCss,
      selectedId,
      elements: doc.elements.map(brief),
      components: doc.components.map((c) => ({
        id: c.id,
        type: customType(c.id),
        name: c.name,
        status: getCompileStatus(customType(c.id))?.state ?? "not compiled",
      })),
    };
  },
};

export const getElements: Tool = {
  name: "get_elements",
  description: "Read elements in full (props, style, classes) by id.",
  inputSchema: obj({ ids: { type: "array", items: { type: "string" } } }, ["ids"]),
  readOnly: true,
  async run({ ids }: { ids: string[] }, ctx) {
    const { doc } = ctx.editor.getState();
    return ids.map((id) => {
      const n = doc.elements.find((e) => e.id === id);
      return n ? nodeOut(n) : { id, error: "not found" };
    });
  },
};

export const listElementTypes: Tool = {
  name: "list_element_types",
  description: "List the element types you can insert, with their props (key, kind, default, options).",
  inputSchema: obj({}),
  readOnly: true,
  async run() {
    const describe = (d: (typeof ELEMENTS)[number]) => ({
      type: d.type,
      label: d.label,
      props: d.fields.map((f) => ({ key: f.key, ...fieldInfo(f, { defaults: true }) })),
      example: d.create().props,
    });
    return {
      notes: [
        'text: give "text" (supports **bold**, *italic*, ~~strikethrough~~ and `code`); stored as props.runs.',
        "heading: props.level 1-6 and text. Level 1 starts a chapter.",
        "list: props.items (string array), props.ordered (boolean).",
        "table: props.rows (array of string arrays); the first row is the header when headerRow is true.",
        'page-break: forces a new page. Elements in a header/footer zone repeat on every page; you can\'t insert into zones with these tools.',
      ],
      builtIn: ELEMENTS.filter((d) => d.type !== "running-text").map(describe),
      custom: customDefinitions().map(describe),
    };
  },
};

export const insertElements: Tool = {
  name: "insert_elements",
  description:
    "Insert one or more elements into the document body, in order. Give before_id or after_id to place them; otherwise they go at the end. Returns the new ids.",
  inputSchema: obj(
    {
      elements: { type: "array", items: ELEMENT_SCHEMA },
      before_id: { type: "string" },
      after_id: { type: "string" },
    },
    ["elements"],
  ),
  async run({ elements, before_id, after_id }: { elements: ElementInput[]; before_id?: string; after_id?: string }, ctx) {
    const nodes = elements.map(toNode);
    const { doc } = ctx.editor.getState();
    const index = before_id ? findIndex(ctx, before_id) : after_id ? findIndex(ctx, after_id) + 1 : doc.elements.reduce((last, n, i) => (n.zone ? last : i + 1), 0);
    await ctx.editor.apply({ type: "insertNodes", nodes, index });
    return { inserted: nodes.map((n) => ({ id: n.id, type: n.type })) };
  },
};

export const replaceElements: Tool = {
  name: "replace_elements",
  description: "Replace elements (given by id) with new ones, at the position of the first. Use it to rework a passage.",
  inputSchema: obj({ ids: { type: "array", items: { type: "string" } }, elements: { type: "array", items: ELEMENT_SCHEMA } }, ["ids", "elements"]),
  async run({ ids, elements }: { ids: string[]; elements: ElementInput[] }, ctx) {
    if (!ids.length) throw new Error("Give at least one id to replace.");
    const nodes = elements.map(toNode);
    const index = Math.min(...ids.map((id) => findIndex(ctx, id)));
    const zone = ctx.editor.getState().doc.elements[index].zone;
    if (zone) nodes.forEach((n) => (n.zone = zone));
    await ctx.editor.apply({ type: "removeMany", ids });
    await ctx.editor.apply({ type: "insertNodes", nodes, index });
    return { replaced: ids, inserted: nodes.map((n) => ({ id: n.id, type: n.type })) };
  },
};

export const updateElement: Tool = {
  name: "update_element",
  description:
    "Change one element: merge `props` into its props (a list or object prop is replaced whole, so send all of it), replace its `style` or `classes`, or set its `text` (paragraphs and headings). Use this to configure a custom component's parameters.",
  inputSchema: obj(
    {
      id: { type: "string" },
      props: { type: "object" },
      text: { type: "string" },
      style: { type: "object" },
      classes: { type: "array", items: { type: "string" } },
    },
    ["id"],
  ),
  async run({ id, props, text, style, classes }: { id: string; props?: Record<string, unknown>; text?: string; style?: StyleMap; classes?: string[] }, ctx) {
    const node = ctx.editor.getState().doc.elements[findIndex(ctx, id)];
    const patch: Record<string, unknown> = { ...(props ?? {}) };
    if (text !== undefined) {
      if (node.type === "text") patch.runs = parseInline(text);
      else patch.text = text;
    }
    if (Object.keys(patch).length) await ctx.editor.apply({ type: "updateProps", id, patch });
    if (style) await ctx.editor.apply({ type: "updateStyle", id, style });
    if (classes) await ctx.editor.apply({ type: "setClasses", id, classes });
    const after = ctx.editor.getState().doc.elements.find((n) => n.id === id);
    return after ? nodeOut(after) : { id };
  },
};

export const deleteElements: Tool = {
  name: "delete_elements",
  description: "Delete elements by id.",
  inputSchema: obj({ ids: { type: "array", items: { type: "string" } } }, ["ids"]),
  async run({ ids }: { ids: string[] }, ctx) {
    ids.forEach((id) => findIndex(ctx, id));
    await ctx.editor.apply({ type: "removeMany", ids });
    return { deleted: ids };
  },
};

export const setDocumentCss: Tool = {
  name: "set_document_css",
  description: "Replace the document CSS (applies to every page). Read the current CSS with get_document first and keep what should stay.",
  inputSchema: obj({ css: { type: "string" } }, ["css"]),
  async run({ css }: { css: string }, ctx) {
    await ctx.editor.apply({ type: "updateDoc", patch: { customCss: css } });
    return "Document CSS updated.";
  },
};

export const getComponentTool: Tool = {
  name: "get_component",
  description: "Read a custom component: its files, entry, pinned npm packages, compile status and recent errors.",
  inputSchema: obj({ id: { type: "string", description: "The component id (or its element type custom:<id>)." } }, ["id"]),
  readOnly: true,
  async run({ id }: { id: string }, ctx) {
    const c = getComponent(ctx, id);
    const status = getCompileStatus(customType(c.id));
    return {
      id: c.id,
      type: customType(c.id),
      name: c.name,
      entry: c.entry,
      dependencies: c.dependencies,
      files: Object.fromEntries(
        Object.entries(c.files).map(([p, f]) => [p, f.kind === "text" ? f.content : `(binary asset, ${f.mime})`]),
      ),
      status: status?.state ?? "not compiled",
      problems: status?.problems.map((p) => `${p.file ?? ""}${p.line ? `:${p.line}` : ""} ${p.message}`) ?? [],
      recentErrors: getLogs(c.id)
        .filter((l) => l.level === "error")
        .slice(-5)
        .map((l) => l.message),
    };
  },
};

export const writeComponent: Tool = {
  name: "write_component",
  description:
    "Create a custom component (omit id) or change one (give id). `files` maps paths to full new contents (null deletes a file); files you leave out stay as they are. `dependencies` pins npm packages (name → exact version, or \"latest\" to pin the newest; null removes). The component is compiled and rendered with its default props; the result lists any problems to fix.\n\nComponents end up on a printed page or PDF. Design for paper: no animations or transitions. Interactivity is only for edit mode, to help the author set the component up (e.g. a 3D globe can be panned and zoomed while editing, and the printed page shows the view they left); never add buttons, toggles, tabs or other controls meant for the reader, since they do nothing on paper. Unless the user asks for a different look, the component should blend into the page: transparent background (no card or panel colour), no border or shadow, and the document's font and text colour.",
  inputSchema: obj(
    {
      id: { type: "string" },
      name: { type: "string", description: "Display name, for a new component." },
      files: { type: "object", description: 'Path → file content, e.g. { "index.tsx": "...", "styles.css": "..." }.' },
      dependencies: { type: "object" },
      entry: { type: "string", description: 'Entry file; defaults to "index.tsx".' },
    },
    ["files"],
  ),
  async run(
    { id, name, files, dependencies, entry }: { id?: string; name?: string; files: Record<string, string | null>; dependencies?: Record<string, string | null>; entry?: string },
    ctx,
  ) {
    const existing = id ? getComponent(ctx, id) : null;
    const base: ComponentSource = existing ?? { ...newComponent(newId().replace("el_", "c_"), name || "Component"), files: {} };

    const nextFiles: Record<string, ComponentFile> = { ...base.files };
    for (const [path, content] of Object.entries(files)) {
      if (content === null) delete nextFiles[path];
      else nextFiles[path] = { kind: "text", content: String(content) };
    }
    const nextDeps: Record<string, string> = { ...base.dependencies };
    for (const [pkg, version] of Object.entries(dependencies ?? {})) {
      if (version === null) delete nextDeps[pkg];
      else nextDeps[pkg] = await pin(pkg, String(version));
    }
    const comp: ComponentSource = {
      ...base,
      name: name ?? base.name,
      entry: entry ?? (nextFiles[base.entry] ? base.entry : "index.tsx"),
      files: nextFiles,
      dependencies: nextDeps,
    };

    ctx.progress(`Compiling ${comp.name}…`);
    const check = await checkComponent(comp);

    if (!existing) {
      await ctx.editor.apply({ type: "addComponent", component: comp });
    } else {
      if (comp.name !== existing.name || comp.entry !== existing.entry || comp.dependencies !== existing.dependencies) {
        await ctx.editor.apply({ type: "updateComponent", id: comp.id, patch: { name: comp.name, entry: comp.entry, dependencies: comp.dependencies } });
      }
      for (const [path, content] of Object.entries(files)) {
        if (content === null) await ctx.editor.apply({ type: "deleteFile", id: comp.id, path });
        else await ctx.editor.apply({ type: "writeFile", id: comp.id, path, file: { kind: "text", content: String(content) } });
      }
    }
    return {
      id: comp.id,
      type: customType(comp.id),
      ok: check.ok,
      ...(check.ok ? { label: check.label, fields: check.fields } : { problems: check.problems }),
      pinned: comp.dependencies,
    };
  },
};

/** Every tool, offered over WebMCP. */
export const ALL_TOOLS: Tool[] = [
  getDocument,
  getElements,
  listElementTypes,
  insertElements,
  replaceElements,
  updateElement,
  deleteElements,
  setDocumentCss,
  getComponentTool,
  writeComponent,
];
