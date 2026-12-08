import { ChevronRight, GripVertical, Plus, X } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import type { FieldDef } from "../../elements/types";
import { FieldControl } from "./FieldInput";
import { ColorInput, Select, TextInput } from "./inputs";

/**
 * Editors for the "list" and "object" field kinds. Both recurse through
 * FieldControl, so a list can hold objects, lists of lists, and so on.
 */

type ListDef = Extract<FieldDef<any>, { kind: "list" }>;
type ObjectDef = Extract<FieldDef<any>, { kind: "object" }>;

/** Kinds that fit on one line without a label: list items of these kinds sit in a plain row. */
const INLINE = new Set(["text", "number", "select", "boolean", "color"]);

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asObject = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A fresh copy of an item's default, so items never share an object. */
const freshItem = (of: FieldDef<any>) => structuredClone(of.default ?? null) ?? (of.kind === "number" ? 0 : "");

/* ---------- One value without a label (list items, grid cells) ---------- */

function BareControl({ field, value, onChange, cell }: { field: FieldDef<any>; value: unknown; onChange: (v: unknown) => void; cell?: boolean }) {
  const label = field.label;
  switch (field.kind) {
    case "number":
      return (
        <input
          className="input"
          type="number"
          aria-label={label}
          min={field.min}
          max={field.max}
          step={field.step}
          value={Number(value ?? 0)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      );
    case "select":
      return <Select value={String(value ?? "")} options={field.options} onChange={(v) => onChange(typeof value === "number" ? Number(v) : v)} />;
    case "boolean":
      return <input type="checkbox" aria-label={label} checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />;
    case "color":
      return cell ? (
        <input type="color" className="list-swatch" aria-label={label} value={/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : "#000000"} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <ColorInput value={String(value ?? "")} onChange={onChange} placeholder="default" />
      );
    default:
      return <TextInput value={String(value ?? "")} placeholder={"placeholder" in field ? field.placeholder : undefined} onChange={onChange} />;
  }
}

/* ---------- Reordering: drag the grip, or focus it and press ↑/↓ ---------- */

function useReorder(items: unknown[], onChange: (v: unknown[]) => void) {
  const [armed, setArmed] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const grips = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, next.splice(from, 1)[0]);
    onChange(next);
  };
  const reset = () => {
    setArmed(null);
    setDrag(null);
    setOver(null);
  };

  const rowProps = (i: number) => ({
    draggable: armed === i,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", "");
      setDrag(i);
    },
    onDragOver: (e: React.DragEvent) => {
      if (drag === null) return; // another list's drag: let it bubble
      e.preventDefault();
      e.stopPropagation();
      setOver(i);
    },
    onDrop: (e: React.DragEvent) => {
      if (drag === null) return;
      e.preventDefault();
      e.stopPropagation();
      move(drag, i);
      reset();
    },
    onDragEnd: reset,
    "data-drop": drag !== null && over === i && over !== drag ? (over < drag ? "before" : "after") : undefined,
  });

  const gripProps = (i: number, name: string) => ({
    ref: (el: HTMLButtonElement | null) => {
      grips.current[i] = el;
    },
    type: "button" as const,
    className: "list-grip",
    "aria-label": `Move ${name} (drag, or press the up and down arrow keys)`,
    onPointerDown: () => setArmed(i),
    onPointerUp: () => setArmed(null),
    onKeyDown: (e: KeyboardEvent) => {
      const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : null;
      if (to === null || to < 0 || to >= items.length) return;
      e.preventDefault();
      move(i, to);
      requestAnimationFrame(() => grips.current[to]?.focus());
    },
  });

  return { rowProps, gripProps };
}

/* ---------- list ---------- */

export function ListField({ field, value, onChange, bare }: { field: ListDef; value: unknown; onChange: (v: unknown) => void; bare?: boolean }) {
  const items = asArray(value);
  const of = field.of;
  const noun = of.label.toLowerCase();
  const canAdd = field.max === undefined || items.length < field.max;
  const canRemove = items.length > (field.min ?? 0);
  const { rowProps, gripProps } = useReorder(items, onChange);
  // Cards start open when there are only a couple of them; a new one opens.
  const [open, setOpen] = useState<Set<number>>(() => new Set(items.length <= 2 ? items.map((_, i) => i) : []));

  const set = (i: number, v: unknown) => onChange(items.map((item, j) => (j === i ? v : item)));
  const remove = (i: number) => {
    onChange(items.filter((_, j) => j !== i));
    setOpen((s) => new Set([...s].filter((j) => j !== i).map((j) => (j > i ? j - 1 : j))));
  };
  const add = () => {
    onChange([...items, freshItem(of)]);
    setOpen((s) => new Set(s).add(items.length));
  };

  // A list of short lists (numbers, words, colours) edits as a grid of cells.
  const grid = of.kind === "list" && INLINE.has(of.of.kind);
  const inline = INLINE.has(of.kind);

  const body = (
    <div className={`list-field${grid ? " is-grid" : ""}`}>
      {items.map((item, i) => {
        const name = `${of.label} ${i + 1}`;
        const removeButton = (
          <button type="button" className="list-remove" aria-label={`Remove ${name}`} title="Remove" disabled={!canRemove} onClick={() => remove(i)}>
            <X size={13} />
          </button>
        );
        const grip = (
          <button {...gripProps(i, name)}>
            <GripVertical size={13} />
          </button>
        );

        if (inline) {
          return (
            <div key={i} className="list-item" {...rowProps(i)}>
              {grip}
              <span className="list-item-control">
                <BareControl field={{ ...of, label: name }} value={item} onChange={(v) => set(i, v)} />
              </span>
              {removeButton}
            </div>
          );
        }

        if (grid && of.kind === "list") {
          return (
            <div key={i} className="list-item" {...rowProps(i)}>
              {grip}
              <GridRow field={of} name={name} value={item} onChange={(v) => set(i, v)} />
              {removeButton}
            </div>
          );
        }

        const isOpen = open.has(i);
        const toggle = () => setOpen((s) => (s.has(i) ? new Set([...s].filter((j) => j !== i)) : new Set(s).add(i)));
        return (
          <div key={i} className="list-card" data-open={isOpen} {...rowProps(i)}>
            <div className="list-card-head">
              {grip}
              <button type="button" className="list-card-toggle" aria-expanded={isOpen} onClick={toggle}>
                <ChevronRight size={13} className="list-chevron" />
                <span className="list-card-title">{summarize(of, item) || name}</span>
              </button>
              {removeButton}
            </div>
            {isOpen && (
              <div className="list-card-body">
                {of.kind === "object" ? (
                  <ObjectFields field={of} value={item} onChange={(v) => set(i, v)} />
                ) : of.kind === "list" ? (
                  <ListField field={of} value={item} onChange={(v) => set(i, v)} bare />
                ) : (
                  <FieldControl field={{ ...of, label: name }} value={item} onChange={(v) => set(i, v)} />
                )}
              </div>
            )}
          </div>
        );
      })}
      <button type="button" className="list-add" disabled={!canAdd} onClick={add}>
        <Plus size={13} /> {grid ? "Add row" : `Add ${noun}`}
      </button>
    </div>
  );

  if (bare) return body;
  return (
    <div className="row row-stack">
      <span className="row-label">{field.label}</span>
      {body}
      {field.help && <span className="row-help is-stacked">{field.help}</span>}
    </div>
  );
}

/** One row of a grid: its cells wrap, with a + to add a cell at the end. */
function GridRow({ field, name, value, onChange }: { field: ListDef; name: string; value: unknown; onChange: (v: unknown) => void }) {
  const cells = asArray(value);
  const canAdd = field.max === undefined || cells.length < field.max;
  const canRemove = cells.length > (field.min ?? 0);
  return (
    <span className="list-cells">
      {cells.map((cell, j) => (
        <span key={j} className={`list-cell is-${field.of.kind}`}>
          <BareControl
            cell
            field={{ ...field.of, label: `${name}, ${field.of.label.toLowerCase()} ${j + 1}` }}
            value={cell}
            onChange={(v) => onChange(cells.map((c, k) => (k === j ? v : c)))}
          />
          {canRemove && (
            <button
              type="button"
              className="list-cell-remove"
              aria-label={`Remove ${field.of.label.toLowerCase()} ${j + 1} from ${name}`}
              onClick={() => onChange(cells.filter((_, k) => k !== j))}
            >
              <X size={10} />
            </button>
          )}
        </span>
      ))}
      <button type="button" className="list-cell-add" aria-label={`Add a ${field.of.label.toLowerCase()} to ${name}`} title="Add" disabled={!canAdd} onClick={() => onChange([...cells, freshItem(field.of)])}>
        <Plus size={12} />
      </button>
    </span>
  );
}

/** A card's title: the item's first piece of text, so "Revenue" rather than "Series 2". */
function summarize(field: FieldDef<any>, value: unknown): string {
  if (field.kind === "object") {
    const obj = asObject(value);
    for (const f of field.fields) {
      const v = obj[f.key];
      if ((f.kind === "text" || f.kind === "select") && typeof v === "string" && v.trim()) return v;
    }
    return "";
  }
  if (field.kind === "list") return `${asArray(value).length} ${field.of.label.toLowerCase()}${asArray(value).length === 1 ? "" : "s"}`;
  return "";
}

/* ---------- object ---------- */

function ObjectFields({ field, value, onChange }: { field: ObjectDef; value: unknown; onChange: (v: unknown) => void }) {
  const obj = asObject(value);
  return (
    <>
      {field.fields.map((f) => (
        <FieldControl key={f.key} field={f} value={obj[f.key] ?? f.default} onChange={(v) => onChange({ ...obj, [f.key]: v })} />
      ))}
    </>
  );
}

export function ObjectField({ field, value, onChange }: { field: ObjectDef; value: unknown; onChange: (v: unknown) => void }) {
  return (
    <div className="row row-stack">
      <span className="row-label">{field.label}</span>
      <div className="object-field">
        <ObjectFields field={field} value={value} onChange={onChange} />
      </div>
      {field.help && <span className="row-help is-stacked">{field.help}</span>}
    </div>
  );
}
