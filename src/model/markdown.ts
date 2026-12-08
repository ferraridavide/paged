/**
 * Markdown in and out of the document model.
 *
 * In: pasted text becomes elements, block by block: `#` headings, paragraphs
 * (with **bold**, *italic*, ~~strike~~ and `code` as inline marks), lists,
 * GitHub-style tables, quotes, fenced code, images on their own line,
 * `---` dividers and `\pagebreak`. A single line break inside a paragraph is
 * kept as a line break, so plain text pastes the way it looks.
 *
 * Out: elements as markdown (the text/plain flavour of a copy) and as simple
 * HTML (for word processors and mail), so copied elements read well anywhere.
 */
import { getDefinition } from "../elements/registry";
import { newId } from "./ids";
import { normalizeRuns, propsRuns, runsText, type Marks, type Run } from "./runs";
import type { ElementNode, StyleMap } from "./types";

export const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/* ---------- Markdown → elements ---------- */

/** A new element of a built-in type: its defaults, overridden by `props`. */
export function newElement(type: string, props: Record<string, unknown>, style: StyleMap = {}): ElementNode {
  const base = getDefinition(type)?.create() ?? { props: {} };
  return { id: newId(), type, props: { ...base.props, ...props }, style: { ...(base.style ?? {}), ...style } };
}

const QUOTE_STYLE: StyleMap = { "border-left": "3px solid #d6d3d1", "padding-left": "4mm", color: "#57534e" };
const CODE_STYLE: StyleMap = { background: "#f5f5f4", padding: "3mm 4mm", "border-radius": "4px" };

const RE = {
  fence: /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/,
  heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  rule: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  pageBreak: /^\s*\\(?:pagebreak|newpage)\s*$/,
  quote: /^ {0,3}> ?(.*)$/,
  item: /^(\s*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/,
  image: /^\s*!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["']([^"']*)["'])?\s*\)\s*$/,
  setext1: /^ {0,3}=+\s*$/,
  setext2: /^ {0,3}-+\s*$/,
  tableDelimiter: /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/,
};

const isBlank = (s: string) => !s.trim();

/** Splits a table row on unescaped pipes. */
function tableCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cell);
      cell = "";
    } else cell += s[i];
  }
  cells.push(cell);
  return cells.map((c) => plain(c.trim()));
}

/** Starts a block that may interrupt a paragraph. */
function interrupts(line: string) {
  if (RE.fence.test(line) || RE.heading.test(line) || RE.rule.test(line) || RE.quote.test(line) || RE.pageBreak.test(line)) return true;
  const item = RE.item.exec(line);
  // Like CommonMark: only a list starting at 1 interrupts a paragraph ("2024. was a year" stays text).
  return !!item && !item[1] && (/^[-*+]$/.test(item[2]) || /^1[.)]$/.test(item[2]));
}

const taskBox = (text: string) => text.replace(/^\[([ xX])\][ \t]+/, (_, x: string) => (x === " " ? "☐ " : "☑ "));

/** Parses markdown (or plain text) into elements. */
export function markdownToNodes(markdown: string): ElementNode[] {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const out: ElementNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }

    // Fenced code: kept verbatim, in a monospaced paragraph.
    const fence = RE.fence.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`).test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // the closing fence
      const text = body.join("\n");
      out.push(newElement("text", { runs: text ? [{ text, marks: { family: MONO } }] : [] }, CODE_STYLE));
      continue;
    }

    const heading = RE.heading.exec(line);
    if (heading) {
      out.push(newElement("heading", { text: plain(heading[2] ?? ""), level: heading[1].length }));
      i++;
      continue;
    }

    if (RE.rule.test(line)) {
      out.push(newElement("divider", {}));
      i++;
      continue;
    }

    if (RE.pageBreak.test(line)) {
      out.push(newElement("page-break", {}));
      i++;
      continue;
    }

    const image = RE.image.exec(line);
    if (image) {
      out.push(newElement("image", { src: image[2], alt: image[1], caption: image[3] ?? "" }));
      i++;
      continue;
    }

    // Table: a header row, then a delimiter row with as many cells.
    if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("|") && RE.tableDelimiter.test(lines[i + 1])) {
      const header = tableCells(line);
      if (tableCells(lines[i + 1]).length === header.length) {
        const rows = [header];
        i += 2;
        while (i < lines.length && !isBlank(lines[i]) && lines[i].includes("|")) {
          const cells = tableCells(lines[i]);
          rows.push(header.map((_, c) => cells[c] ?? ""));
          i++;
        }
        out.push(newElement("table", { rows, headerRow: true }));
        continue;
      }
    }

    // Quote: its inside is markdown too; paragraphs in it get a quote style.
    if (RE.quote.test(line)) {
      const body: string[] = [];
      while (i < lines.length && RE.quote.test(lines[i])) {
        body.push(RE.quote.exec(lines[i])![1]);
        i++;
      }
      for (const n of markdownToNodes(body.join("\n"))) {
        out.push(n.type === "text" ? { ...n, style: { ...QUOTE_STYLE, ...n.style } } : n);
      }
      continue;
    }

    // List: consecutive items of one kind. Nested items are flattened into it,
    // since a list element is one level; indented lines continue an item.
    const first = RE.item.exec(line);
    if (first) {
      const ordered = /\d/.test(first[2]);
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = RE.item.exec(l);
        if (m) {
          // A different kind of list at the top level starts a new list.
          if (!m[1] && /\d/.test(m[2]) !== ordered) break;
          items.push(m[3]);
          i++;
        } else if (!isBlank(l) && /^\s+\S/.test(l) && items.length) {
          items[items.length - 1] += ` ${l.trim()}`;
          i++;
        } else if (isBlank(l)) {
          // A blank line between items keeps the list going (a "loose" list).
          let j = i + 1;
          while (j < lines.length && isBlank(lines[j])) j++;
          const next = j < lines.length ? RE.item.exec(lines[j]) : null;
          if (!next || (!next[1] && /\d/.test(next[2]) !== ordered)) break;
          i = j;
        } else break;
      }
      out.push(newElement("list", { items: items.map((t) => taskBox(plain(t))), ordered }));
      continue;
    }

    // Paragraph: lines up to a blank line or another block. A line of === or
    // --- under it makes it a heading instead.
    const para: string[] = [];
    while (i < lines.length && !isBlank(lines[i]) && (para.length === 0 || !interrupts(lines[i]))) {
      if (para.length && (RE.setext1.test(lines[i]) || RE.setext2.test(lines[i]))) break;
      para.push(lines[i]);
      i++;
    }
    if (i < lines.length && para.length && (RE.setext1.test(lines[i]) || RE.setext2.test(lines[i]))) {
      out.push(newElement("heading", { text: plain(para.join(" ").trim()), level: RE.setext1.test(lines[i]) ? 1 : 2 }));
      i++;
      continue;
    }
    // Hard-break markers (two trailing spaces, a backslash) are line breaks like any other.
    const text = para.map((l) => l.trim().replace(/\\$/, "")).join("\n");
    out.push(newElement("text", { runs: parseInline(text) }));
  }
  return out;
}

/* ---------- Inline markdown → runs ---------- */

const PUNCT = /[!-/:-@[-`{-~]/;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

function runLength(s: string, at: number) {
  let k = 0;
  while (s[at + k] === s[at]) k++;
  return k;
}

/** Index of a closing delimiter run of exactly `k` × `ch` after `from`, or -1. */
function findClose(s: string, from: number, ch: string, k: number): number {
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "`") {
      const n = runLength(s, j);
      const close = s.indexOf("`".repeat(n), j + n);
      if (close > 0) j = close + n - 1;
      continue;
    }
    if (c !== ch) continue;
    const n = runLength(s, j);
    // Closing runs follow text, and an `_` closes only at the end of a word.
    if (n === k && !isSpace(s[j - 1]) && (ch !== "_" || !isWord(s[j + n]))) return j;
    j += n - 1;
  }
  return -1;
}

/** Parses inline markdown into runs. */
export function parseInline(text: string, marks: Marks = {}): Run[] {
  const out: Run[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ text: buf, marks: { ...marks } });
    buf = "";
  };
  const nest = (inner: string, extra: Marks) => {
    flush();
    out.push(...parseInline(inner, { ...marks, ...extra }));
  };

  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === "\\" && PUNCT.test(text[i + 1] ?? "")) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const n = runLength(text, i);
      const close = text.indexOf("`".repeat(n), i + n);
      if (close > 0 && runLength(text, close) === n) {
        let code = text.slice(i + n, close);
        if (code.startsWith(" ") && code.endsWith(" ") && code.trim()) code = code.slice(1, -1);
        flush();
        out.push({ text: code, marks: { ...marks, family: MONO } });
        i = close + n;
        continue;
      }
      buf += text.slice(i, i + n);
      i += n;
      continue;
    }
    // Links and images keep their text (runs have no links); bare URLs in <> too.
    if (c === "[" || (c === "!" && text[i + 1] === "[")) {
      const m = /^!?\[((?:\\.|[^\]\\])*)\]\(\s*<?[^)\s>]*>?(?:\s+["'][^"']*["'])?\s*\)/.exec(text.slice(i));
      if (m) {
        nest(m[1], {});
        i += m[0].length;
        continue;
      }
    }
    if (c === "<") {
      const auto = /^<((?:https?|mailto):[^>\s]+)>/.exec(text.slice(i));
      if (auto) {
        buf += auto[1];
        i += auto[0].length;
        continue;
      }
      const br = /^<br\s*\/?>/i.exec(text.slice(i));
      if (br) {
        buf += "\n";
        i += br[0].length;
        continue;
      }
      const tag = /^<(u|b|strong|i|em|s|del)>([\s\S]*?)<\/\1>/i.exec(text.slice(i));
      if (tag) {
        const t = tag[1].toLowerCase();
        nest(tag[2], t === "u" ? { underline: true } : t === "b" || t === "strong" ? { weight: "700" } : t === "s" || t === "del" ? { strike: true } : { italic: true });
        i += tag[0].length;
        continue;
      }
    }
    if (c === "~" && text[i + 1] === "~") {
      const n = runLength(text, i);
      const close = n === 2 && !isSpace(text[i + 2]) ? findClose(text, i + 2, "~", 2) : -1;
      if (close > 0) {
        nest(text.slice(i + 2, close), { strike: true });
        i = close + 2;
        continue;
      }
      buf += text.slice(i, i + n);
      i += n;
      continue;
    }
    if (c === "*" || c === "_") {
      const n = runLength(text, i);
      // Opening runs precede text; an `_` inside a word (snake_case) is just a character.
      const opens = !isSpace(text[i + n]) && (c !== "_" || !isWord(text[i - 1]));
      const k = Math.min(n, 3);
      const close = opens ? findClose(text, i + n, c, k) : -1;
      if (close > 0 && n === k) {
        const extra: Marks = k === 1 ? { italic: true } : k === 2 ? { weight: "700" } : { weight: "700", italic: true };
        nest(text.slice(i + k, close), extra);
        i = close + k;
        continue;
      }
      buf += text.slice(i, i + n);
      i += n;
      continue;
    }
    buf += c;
    i++;
  }
  flush();
  return normalizeRuns(out);
}

/** Inline markdown as plain text, for fields without formatting (headings, list items, cells). */
export function plain(text: string) {
  return parseInline(text)
    .map((r) => r.text)
    .join("");
}

/* ---------- Elements → markdown ---------- */

const isBold = (m: Marks) => m.weight === "bold" || Number(m.weight) >= 600;

const escapeInline = (s: string) =>
  s
    .replace(/([\\*`[\]])/g, "\\$1")
    .replace(/~~/g, "\\~\\~")
    .replace(/(^|[^\p{L}\p{N}])_|_(?=[^\p{L}\p{N}]|$)/gu, (m) => m.replace("_", "\\_"));

/** Escapes what would start a block at the beginning of a line. */
const escapeLineStart = (s: string) =>
  s
    .split("\n")
    .map((l) => l.replace(/^(\s*)(#{1,6}\s|>|[-+]\s|\d+[.)]\s)/, "$1\\$2"))
    .join("\n");

function runsToMarkdown(runs: Run[]): string {
  return escapeLineStart(
    runs
      .map((r) => {
        const m = r.marks ?? {};
        if (m.family === MONO && !r.text.includes("`")) return `\`${r.text}\``;
        let t = escapeInline(r.text);
        // Markers wrap the text, not the spaces around it ("** x **" isn't bold).
        const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!;
        if (!core) return t;
        t = core;
        if (m.strike) t = `~~${t}~~`;
        if (m.italic) t = `*${t}*`;
        if (isBold(m)) t = `**${t}**`;
        return lead + t + trail;
      })
      .join(""),
  );
}

const cellText = (s: string) => escapeInline(s).replace(/\|/g, "\\|").replace(/\n/g, "<br>");

/** Elements as markdown. Elements markdown can't express (spacers, custom components) are left out. */
export function nodesToMarkdown(nodes: ElementNode[]): string {
  const blocks: string[] = [];
  for (const n of nodes) {
    const p = n.props as Record<string, unknown>;
    switch (n.type) {
      case "heading":
        blocks.push(`${"#".repeat(Math.min(6, Math.max(1, Number(p.level) || 2)))} ${escapeInline(String(p.text ?? ""))}`);
        break;
      case "text": {
        const runs = propsRuns(p);
        // A paragraph all in code is a code block; one with a left border, a quote (as pasting made them).
        if (runs.length && runs.every((r) => r.marks?.family === MONO) && (n.style.background || runsText(runs).includes("\n"))) {
          blocks.push(`\`\`\`\n${runsText(runs)}\n\`\`\``);
        } else if (n.style["border-left"]) {
          blocks.push(runsToMarkdown(runs).split("\n").map((l) => `> ${l}`).join("\n"));
        } else blocks.push(runsToMarkdown(runs));
        break;
      }
      case "list": {
        const items = (p.items as string[]) ?? [];
        blocks.push(items.map((it, i) => `${p.ordered ? `${i + 1}.` : "-"} ${escapeInline(it)}`).join("\n"));
        break;
      }
      case "table": {
        const rows = (p.rows as string[][]) ?? [];
        if (!rows.length) break;
        const cols = rows[0].length;
        // Markdown tables always have a header row: an empty one when the table has none.
        const [head, ...body] = p.headerRow ? rows : [Array<string>(cols).fill(""), ...rows];
        blocks.push(
          [head, Array<string>(cols).fill("---"), ...body]
            .map((r, i) => `| ${r.map((c) => (i === 1 ? c : cellText(c))).join(" | ")} |`)
            .join("\n"),
        );
        break;
      }
      case "image": {
        const src = String(p.src ?? "");
        const caption = String(p.caption ?? "");
        // Embedded images (data: URLs) are too long for text; the HTML flavour carries them.
        if (src && !src.startsWith("data:")) blocks.push(`![${escapeInline(String(p.alt ?? ""))}](${src}${caption ? ` "${caption.replace(/"/g, "'")}"` : ""})`);
        else if (caption) blocks.push(`*${escapeInline(caption)}*`);
        break;
      }
      case "divider":
        blocks.push("---");
        break;
      case "running-text":
        blocks.push([p.left, p.center, p.right].filter(Boolean).map((s) => escapeInline(String(s))).join(" · "));
        break;
    }
  }
  return blocks.filter(Boolean).join("\n\n");
}

/* ---------- Elements → HTML ---------- */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textHtml = (s: string) => esc(s).replace(/\n/g, "<br>");

function runsToHtml(runs: Run[]): string {
  return runs
    .map((r) => {
      const m = r.marks;
      if (!m) return textHtml(r.text);
      const css = [
        m.family && `font-family: ${m.family}`,
        m.size && `font-size: ${m.size}`,
        m.color && `color: ${m.color}`,
        m.background && `background-color: ${m.background}`,
      ].filter(Boolean);
      let t = textHtml(r.text);
      if (isBold(m)) t = `<strong>${t}</strong>`;
      if (m.italic) t = `<em>${t}</em>`;
      if (m.underline) t = `<u>${t}</u>`;
      if (m.strike) t = `<s>${t}</s>`;
      return css.length ? `<span style="${esc(css.join("; "))}">${t}</span>` : t;
    })
    .join("");
}

/** Elements as plain HTML, for pasting into word processors, mail and the like. */
export function nodesToHtml(nodes: ElementNode[]): string {
  return nodes
    .map((n) => {
      const p = n.props as Record<string, unknown>;
      switch (n.type) {
        case "heading": {
          const level = Math.min(6, Math.max(1, Number(p.level) || 2));
          return `<h${level}>${textHtml(String(p.text ?? ""))}</h${level}>`;
        }
        case "text":
          return `<p>${runsToHtml(propsRuns(p))}</p>`;
        case "list": {
          const tag = p.ordered ? "ol" : "ul";
          return `<${tag}>${((p.items as string[]) ?? []).map((it) => `<li>${textHtml(it)}</li>`).join("")}</${tag}>`;
        }
        case "table": {
          const rows = (p.rows as string[][]) ?? [];
          const [head, ...body] = p.headerRow ? rows : [null, ...rows];
          const row = (r: string[], tag: string) => `<tr>${r.map((c) => `<${tag}>${textHtml(c)}</${tag}>`).join("")}</tr>`;
          return `<table>${head ? `<thead>${row(head, "th")}</thead>` : ""}<tbody>${body.map((r) => row(r!, "td")).join("")}</tbody></table>`;
        }
        case "image": {
          const src = String(p.src ?? "");
          const caption = String(p.caption ?? "");
          if (!src) return caption ? `<p><em>${textHtml(caption)}</em></p>` : "";
          return `<figure><img src="${esc(src)}" alt="${esc(String(p.alt ?? ""))}">${caption ? `<figcaption>${textHtml(caption)}</figcaption>` : ""}</figure>`;
        }
        case "divider":
          return "<hr>";
        case "running-text":
          return `<p>${[p.left, p.center, p.right].filter(Boolean).map((s) => textHtml(String(s))).join(" · ")}</p>`;
        default:
          return "";
      }
    })
    .join("");
}
