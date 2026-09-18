"use client";

import { useEffect, useRef, type ReactNode } from "react";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Rendered inside `.modal-action` — usually Cancel/Save buttons. */
  actions?: ReactNode;
  widthClass?: string;
}

/**
 * Canonical dialog shell — every dialog in this app was hand-rolling this
 * same `<dialog class="modal"><div class="modal-box">...` boilerplate
 * (open/close via a ref + effect, the `modal-backdrop` close-on-click-outside
 * form). This is the single place that pattern lives now; new dialogs should
 * build on this rather than re-deriving it. `onClose` is called once, either
 * by the caller's own submit-success handler or by the backdrop/ESC — the
 * parent owning `open` state is the single source of truth for whether the
 * dialog is open, not an imperative `.close()` call from inside a submit
 * handler (that pattern predates this component and still exists in a few
 * older dialogs — not wrong, just inconsistent; migrate opportunistically).
 */
export function Dialog({ open, onClose, title, description, children, actions, widthClass }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [open]);

  return (
    <dialog ref={dialogRef} className="modal" onClose={onClose}>
      <div className={`modal-box border border-base-300 ${widthClass ?? ""}`}>
        <h3 className="text-lg font-bold">{title}</h3>
        {description && <p className="mt-0.5 text-sm font-medium text-base-content/70">{description}</p>}
        <div className="mt-4">{children}</div>
        {actions && <div className="modal-action">{actions}</div>}
      </div>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Close">close</button>
      </form>
    </dialog>
  );
}
