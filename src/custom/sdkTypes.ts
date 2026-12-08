/**
 * Type declarations for "@paged/sdk", given to Monaco for autocompletion in
 * the component editor. Keep in sync with src/custom/sdk.tsx.
 */
export const SDK_TYPES = `
declare module "@paged/sdk" {
  export type FieldKind = "text" | "textarea" | "number" | "select" | "boolean" | "color" | "image" | "lines" | "list" | "object";

  export interface FieldSpec {
    kind: FieldKind;
    /** Shown in the sidebar. Defaults to the field name. */
    label?: string;
    help?: string;
    /** Value for newly inserted elements. */
    default?: unknown;
    /** For "select": values, or { value, label } pairs. */
    options?: (string | { value: string; label: string })[];
    /** For "number": the value's bounds. For "list": how many items. */
    min?: number;
    max?: number;
    step?: number;
    placeholder?: string;
    /**
     * For "list": what one item is, any FieldSpec (a list of lists is
     * { kind: "list", of: { kind: "list", of: { kind: "number" } } }).
     * Its label names one item ("Series"); its default is a new item's value.
     */
    of?: FieldSpec;
    /**
     * For "object": its named sub-fields, stored as one object. For "list":
     * shorthand for of: { kind: "object", fields }, a list of records.
     */
    fields?: Record<string, FieldSpec>;
  }

  export interface RenderProps<P> {
    /** The element's parameters, edited in the sidebar or in place. */
    props: P;
    /** "edit" on the canvas, "print" in Preview and print. */
    mode: "edit" | "print";
  }

  export interface ElementSpec<P = Record<string, any>> {
    /** Name in the palette and sidebar. */
    label: string;
    /** One character for the palette. */
    icon?: string;
    /** Parameters, shown in the sidebar's Content tab. */
    fields?: Record<string, FieldSpec>;
    /** CSS for the component, applied in every mode. */
    css?: string;
    /** Keep on the same page as the next element. */
    keepWithNext?: boolean;
    render: (args: RenderProps<P>) => any;
  }

  /** Declares a custom element. Use it as the module's default export. */
  export function defineElement<P = Record<string, any>>(spec: ElementSpec<P>): ElementSpec<P>;

  /** Text bound to one of the element's props: plain in print, editable in place in Edit mode. */
  export function Editable(props: {
    as?: string;
    field: string;
    multiline?: boolean;
    placeholder?: string;
    className?: string;
    style?: Record<string, string | number>;
  }): any;

  /**
   * State the component manages itself, saved with the element in the document
   * (not shown in the sidebar). Setting it is undoable. Read-only in print.
   */
  export function useElementState<T>(key: string, initial: T): [T, (value: T) => void];

  /** The element being rendered, and update(patch) to change its props. */
  export function useElement(): {
    node: { id: string; type: string; props: Record<string, any> };
    mode: "edit" | "print";
    update(patch: Record<string, unknown>): void;
    page?: PageInfo;
  };

  export interface PageInfo {
    /** 1-based page number in the document. */
    number: number;
    total: number;
    /** The section this page belongs to, and where the page falls in it (1-based). */
    section?: { index: number; page: number; pages: number };
    /** The latest top-level heading (h1) starting on or before this page. number is 1-based. */
    chapter?: { id: string; title: string; number: number };
    /** How many top-level headings the document has. */
    chapters?: number;
  }

  /**
   * The page this copy of the element is on. Header/footer elements are drawn
   * once per page. Undefined while the paginator measures the element, so
   * keep the element's size the same either way.
   */
  export function usePageInfo(): PageInfo | undefined;

  /** An element as other elements see it: read-only. */
  export interface DocumentElement {
    id: string;
    type: string;
    props: Readonly<Record<string, any>>;
    state: Readonly<Record<string, any>>;
    classes: readonly string[];
    zone?: "header" | "footer";
    /** Its text, for built-in text elements (heading, text, list, table). */
    text: string;
  }

  export interface OutlineEntry {
    id: string;
    text: string;
    level: number;
    /** 1-based page the heading starts on; undefined before the first layout. */
    page?: number;
  }

  export interface DocumentView {
    title: string;
    page: Record<string, any>;
    /** Total pages, once laid out (0 before the first layout). */
    pages: number;
    /** Every heading, with the page it starts on. */
    outline: OutlineEntry[];
    elements: readonly DocumentElement[];
    stats: { words: number; characters: number; elements: number; components: number };
    /** The first element with this class (added in the inspector), or this id. */
    find(classOrId: string): DocumentElement | undefined;
  }

  /**
   * The whole document, read-only: other elements (link a chart to a table by
   * its class), the outline with page numbers, and word counts. Re-renders
   * when the document or its layout changes.
   */
  export function useDocument(): DocumentView;
}
`;
