/**
 * Compiles a component and renders it once with its default props, in both
 * modes, so a model writing one gets compile and render errors back as tool
 * results instead of a broken box on the page.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CompileError, compileComponent } from "../custom/compile";
import type { ElementDefinition } from "../elements/types";
import type { ComponentSource } from "../model/types";
import { fieldInfo } from "./fieldInfo";

export interface CheckResult {
  ok: boolean;
  problems: string[];
  /** The fields the component declares, as the inspector will show them. */
  fields?: Record<string, unknown>[];
  label?: string;
}

function render(def: ElementDefinition, mode: "print" | "edit") {
  const { props } = def.create();
  const node = { id: "ai-check", type: def.type, props, style: {} };
  return renderToStaticMarkup(
    createElement(def.Component, { node, mode, root: { "data-node-id": "ai-check", className: "hd-el" }, update: () => {} }),
  );
}

export async function checkComponent(comp: ComponentSource): Promise<CheckResult> {
  let built;
  try {
    built = await compileComponent(comp);
  } catch (err) {
    const e = err as CompileError;
    const where = e.file ? `${e.file}${e.line ? `:${e.line}${e.column ? `:${e.column}` : ""}` : ""}: ` : "";
    return { ok: false, problems: [`Compile error: ${where}${e.message}`] };
  }
  const problems: string[] = [];
  // Rendering logs component errors to the console; keep the page's console quiet.
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const mode of ["print", "edit"] as const) {
      try {
        const html = render(built.def, mode);
        if (!html.trim()) problems.push(`Rendered nothing in ${mode} mode with the default props.`);
      } catch (err) {
        problems.push(`Render error in ${mode} mode with the default props: ${(err as Error).message}`);
      }
    }
  } finally {
    console.error = quiet;
    built.urls.forEach((u) => URL.revokeObjectURL(u));
  }
  return {
    ok: problems.length === 0,
    problems,
    label: built.def.label,
    fields: built.def.fields.map((f) => ({ key: f.key, ...fieldInfo(f, { defaults: true }) })),
  };
}
