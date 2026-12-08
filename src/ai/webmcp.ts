/**
 * WebMCP: when the browser has an agent (document.modelContext /
 * navigator.modelContext), the editor registers its tools with it as
 * paged_*, so the agent can read and change the document. Each tool call is
 * one undo step. Mount once, in <App>.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useUi } from "../editor/ui";
import { useEditor, type Action, type EditorState } from "../model/store";
import { ALL_TOOLS } from "./tools";
import type { EditorHandle, Tool, ToolContext } from "./types";

interface ModelContext {
  registerTool(tool: object, options?: { signal?: AbortSignal }): { unregister?: () => void } | undefined | void;
}

function modelContext(): ModelContext | null {
  const d = document as unknown as { modelContext?: ModelContext };
  const n = navigator as unknown as { modelContext?: ModelContext };
  return d.modelContext ?? n.modelContext ?? null;
}

export function useWebMcp() {
  const { state, dispatch } = useEditor();
  const ui = useUi();
  const stateRef = useRef(state);
  stateRef.current = state;
  const pagesRef = useRef(0);
  pagesRef.current = ui.layout?.pages ?? 0;
  const waiters = useRef<((s: EditorState) => void)[]>([]);
  const [handle] = useState<EditorHandle>(() => ({
    getState: () => stateRef.current,
    pages: () => pagesRef.current,
    apply: (action: Action) =>
      new Promise<EditorState>((resolve) => {
        const before = stateRef.current;
        waiters.current.push(resolve);
        dispatch(action);
        // An action that changes nothing doesn't re-render: resolve anyway.
        setTimeout(() => {
          if (stateRef.current === before) {
            waiters.current = waiters.current.filter((w) => w !== resolve);
            resolve(before);
          }
        }, 250);
      }),
  }));

  // Resolve apply() promises once React has committed the new state.
  useLayoutEffect(() => {
    const pending = waiters.current;
    waiters.current = [];
    pending.forEach((w) => w(state));
  }, [state]);

  useEffect(() => {
    const mc = modelContext();
    if (!mc) return;
    const controller = new AbortController();
    const context: ToolContext = { editor: handle, signal: controller.signal, progress: () => {} };
    // One undo step per call that changes the document.
    const run = async (tool: Tool, input: unknown) => {
      if (tool.readOnly || stateRef.current.group) return tool.run(input, context);
      await handle.apply({ type: "beginGroup" });
      try {
        return await tool.run(input, context);
      } finally {
        await handle.apply({ type: "endGroup" });
      }
    };
    const registrations: { unregister?: () => void }[] = [];
    for (const tool of ALL_TOOLS) {
      try {
        const reg = mc.registerTool(
          {
            name: `paged_${tool.name}`,
            description: `Paged Editor: ${tool.description}`,
            inputSchema: tool.inputSchema,
            annotations: { readOnlyHint: !!tool.readOnly },
            async execute(input: Record<string, unknown>) {
              const out = await run(tool, input ?? {});
              return { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out, null, 1) }] };
            },
          },
          { signal: controller.signal },
        );
        if (reg) registrations.push(reg);
      } catch (err) {
        console.warn("WebMCP: couldn't register", tool.name, err);
      }
    }
    return () => {
      controller.abort();
      registrations.forEach((r) => r.unregister?.());
    };
  }, [handle]);
}
