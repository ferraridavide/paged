/**
 * A picture of a document's first page, for the Library and for Google
 * Drive's own file previews.
 *
 * The page is rendered as static print-mode HTML (as for printing), wrapped
 * in an SVG <foreignObject> and drawn onto a canvas. Images inside an SVG
 * drawn this way can't load from the network, so the page's images are
 * inlined as data URLs first; web fonts fall back to system fonts.
 */
import documentCss from "../styles/document.css?raw";
import { componentsCss } from "../elements/registry";
import { emptyPage, type PageLayout } from "../layout/paginate";
import { sectionBox, sectionsCss, sectionsOf } from "../layout/sections";
import { baseTypography, declarations, elementsCss, scopedCustomCss } from "../model/css";
import type { DocumentModel } from "../model/types";
import { renderPagesHtml } from "./print";

const PX_PER_MM = 96 / 25.4;
/** Wide enough for a sharp card on a 2× screen; Drive accepts up to 1600px. */
export const THUMBNAIL_WIDTH = 640;
export const THUMBNAIL_MIME = "image/jpeg";

/**
 * A one-page layout without paginating: everything up to the first page
 * break, clipped by the page. Close enough for a template's preview, where
 * the real layout (which needs the document on screen) isn't available.
 */
export function firstPageOf(doc: DocumentModel): PageLayout[] {
  const [section] = sectionsOf(doc);
  const end = section.nodes.findIndex((n) => n.type === "page-break");
  const nodes = end < 0 ? section.nodes : section.nodes.slice(0, end);
  return [{ ...emptyPage(section), fragments: nodes.map((n) => ({ nodeId: n.id, continued: false, continues: false })) }];
}

/** Fetches an image into a data URL; null when the server doesn't allow it (CORS). */
async function inline(src: string): Promise<string | null> {
  try {
    const blob = await (await fetch(src)).blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Draws the first page of `layout`, `width` pixels wide. The whole layout is
 * passed so page numbers and counts on it are right. Null when the browser
 * refuses to draw it (it shouldn't).
 */
export async function renderPageImage(doc: DocumentModel, layout: PageLayout[], width = THUMBNAIL_WIDTH): Promise<Blob | null> {
  const page = layout[0];
  if (!page) return null;
  try {
    const sections = sectionsOf(doc);
    const section = sections[page.section] ?? sections[0];
    const box = sectionBox(section);
    const w = box.width * PX_PER_MM;
    const h = box.height * PX_PER_MM;

    const css = [
      documentCss,
      componentsCss(),
      scopedCustomCss(doc),
      sectionsCss(sections),
      elementsCss(doc),
      `.pd-doc {\n${declarations(baseTypography(doc.page))}\n --pd-content-height: ${sectionBox(sections[0]).contentHeight}; }`,
      "html, body { margin: 0; } .pd-pages { display: block; }",
    ].join("\n");

    // Parse as HTML, then serialize as XHTML: <foreignObject> content must be well-formed XML.
    const parsed = new DOMParser().parseFromString(
      `<div class="pd-doc pd-print" style="width:${w}px;height:${h}px;overflow:hidden;background:white"><style></style>${renderPagesHtml(doc, layout, 0)}</div>`,
      "text/html",
    );
    const root = parsed.body.firstElementChild as HTMLElement;
    root.querySelector("style")!.textContent = css;
    await Promise.all(
      [...root.querySelectorAll("img")].map(async (img) => {
        const src = img.getAttribute("src");
        if (!src || src.startsWith("data:")) return;
        const data = await inline(new URL(src, location.href).href);
        if (data) img.setAttribute("src", data);
        else img.removeAttribute("src");
      }),
    );
    root.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    const xhtml = new XMLSerializer().serializeToString(root);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<foreignObject x="0" y="0" width="${w}" height="${h}">${xhtml}</foreignObject></svg>`;

    const image = new Image();
    image.decoding = "async";
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width);
    canvas.height = Math.round((width * h) / w);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, THUMBNAIL_MIME, 0.86));
  } catch (err) {
    console.warn("Could not draw the page preview", err);
    return null;
  }
}
