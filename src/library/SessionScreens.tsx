import { useEffect, useRef } from "react";
import { useDrive } from "../drive/DriveContext";

/**
 * Asked when the document being opened is open in another tab: a document is
 * edited in one tab at a time. Escape keeps it in the other tab, the choice
 * that changes nothing.
 */
export function ConflictDialog() {
  const { conflict } = useDrive();
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!conflict) return;
    primary.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && conflict.choose("there");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [conflict]);
  if (!conflict) return null;

  return (
    <div className="dialog-backdrop">
      <div className="dialog session-dialog" role="alertdialog" aria-modal="true" aria-labelledby="conflict-title" aria-describedby="conflict-body">
        <h2 id="conflict-title">“{conflict.title}” is open in another tab</h2>
        <p id="conflict-body">
          A document can be open in one tab at a time. Continue here and the other tab saves it and closes it, or keep
          working there.
        </p>
        <div className="session-actions">
          <button type="button" className="btn" onClick={() => conflict.choose("there")}>
            Keep it in the other tab
          </button>
          <button ref={primary} type="button" className="btn btn-primary" onClick={() => conflict.choose("here")}>
            Continue here
          </button>
        </div>
      </div>
    </div>
  );
}

/** In place of the pages while there is no document: opening one, or after another tab took it. */
export function SessionScreen() {
  const drive = useDrive();
  if (drive.phase !== "taken")
    return (
      <div className="canvas-loading" role="status">
        <span className="spinner" aria-hidden />
        <span className="visually-hidden">Opening the document</span>
      </div>
    );
  return (
    <div className="session-screen" role="alert">
      <h2>“{drive.takenTitle}” was opened in another tab</h2>
      <p>It's saved, and closed here so your changes stay in one place.</p>
      <button type="button" className="btn btn-primary" onClick={drive.goToLibrary}>
        Go to the Library
      </button>
    </div>
  );
}
