/**
 * Tools: things an agent may do to the editor (read the document, insert
 * elements, write a component's files…). Browser agents reach them through
 * WebMCP (see webmcp.ts).
 */
import type { Action, EditorState } from "../model/store";

/** JSON Schema for a tool's input (an object). */
export interface JsonSchema {
  type: "object";
  description?: string;
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

/** What an agent is told about a tool. */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

/** How tools reach the editor. Tools run outside React, so edits resolve once committed. */
export interface EditorHandle {
  getState(): EditorState;
  /** Dispatches and resolves with the state after React has committed it. */
  apply(action: Action): Promise<EditorState>;
  /** Current pagination, for page numbers and layout checks. */
  pages(): number;
}

export interface ToolContext {
  editor: EditorHandle;
  signal: AbortSignal;
  /** One line of progress ("Compiling Callout…"). */
  progress(line: string): void;
}

export interface Tool<I = any> extends ToolSpec {
  /** Read-only tools never change the document. */
  readOnly?: boolean;
  run(input: I, ctx: ToolContext): Promise<string | object>;
}
