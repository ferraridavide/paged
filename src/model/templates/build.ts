import { newId } from "../ids";
import type { ElementNode, PageSettings, StyleMap, Zone } from "../types";

/** Small builders for the templates' elements. */
export function el<P>(type: string, props: P, classes?: string[], style: StyleMap = {}): ElementNode {
  return { id: newId(), type, props: props as Record<string, unknown>, style, ...(classes?.length ? { classes } : {}) };
}

export const p = (text: string, ...classes: string[]) => el("text", { runs: [{ text }] }, classes);
export const h = (level: number, text: string, ...classes: string[]) => el("heading", { text, level }, classes);
export const list = (items: string[], ...classes: string[]) => el("list", { items, ordered: false, marker: "" }, classes);
export const rule = (...classes: string[]) => el("divider", { thickness: 1, color: "#e2e2de", lineStyle: "solid" }, classes);
export const zone = (node: ElementNode, z: Zone): ElementNode => ({ ...node, zone: z });

export const SANS = 'ui-sans-serif, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
export const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';

export const a4 = (patch: Partial<PageSettings> = {}): PageSettings => ({
  size: "A4",
  orientation: "portrait",
  margin: { top: "22mm", right: "22mm", bottom: "22mm", left: "22mm" },
  fontFamily: SANS,
  fontSize: "10.5pt",
  lineHeight: "1.5",
  color: "#141414",
  ...patch,
});
