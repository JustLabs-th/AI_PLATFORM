"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Imperative confirm dialog: `confirm(message)` returns a promise that
 * resolves true/false, so a delete handler can `if (!(await confirm(...)))
 * return;` instead of threading dialog-open state through every caller.
 * Render `{dialog}` once near the root of the page that uses this.
 */
export function useConfirmDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const resolveRef = useRef<((value: boolean) => void) | null>(null);
  const [message, setMessage] = useState("");

  const confirm = useCallback((text: string): Promise<boolean> => {
    setMessage(text);
    dialogRef.current?.showModal();
    return new Promise((resolve) => {
      resolveRef.current = resolve;
    });
  }, []);

  const settle = (value: boolean) => {
    dialogRef.current?.close();
    resolveRef.current?.(value);
    resolveRef.current = null;
  };

  const dialog = (
    <dialog ref={dialogRef} className="modal" onCancel={() => settle(false)}>
      <div className="modal-box">
        <p className="text-sm">{message}</p>
        <div className="modal-action">
          <button type="button" onClick={() => settle(false)} className="btn btn-ghost btn-sm">
            Cancel
          </button>
          <button type="button" onClick={() => settle(true)} className="btn btn-error btn-sm">
            Delete
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button onClick={() => settle(false)} aria-label="Close">close</button>
      </form>
    </dialog>
  );

  return { confirm, dialog };
}
