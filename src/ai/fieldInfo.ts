import type { FieldDef } from "../elements/types";

/**
 * A field as the model sees it: its kind, options and bounds, and for lists
 * and objects the shape of what's inside, so it can write props of the right
 * shape (a list of lists is { kind: "list", of: { kind: "list", of: { kind: "number" } } }).
 */
export function fieldInfo(f: FieldDef<any>, opts: { label?: boolean; defaults?: boolean } = {}): { kind: string } & Record<string, unknown> {
  const out: { kind: string } & Record<string, unknown> = { kind: f.kind };
  if (opts.label) out.label = f.label;
  if (f.help) out.help = f.help;
  if (opts.defaults && f.default !== undefined) out.default = f.default;
  switch (f.kind) {
    case "select":
      out.options = f.options.map((o) => o.value);
      break;
    case "number":
      if (f.min !== undefined) out.min = f.min;
      if (f.max !== undefined) out.max = f.max;
      break;
    case "list":
      out.of = fieldInfo(f.of, { label: true });
      if (f.min !== undefined) out.minItems = f.min;
      if (f.max !== undefined) out.maxItems = f.max;
      break;
    case "object":
      out.fields = Object.fromEntries(f.fields.map((sub) => [sub.key, fieldInfo(sub, opts)]));
      break;
  }
  return out;
}
