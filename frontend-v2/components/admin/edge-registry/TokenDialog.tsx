"use client";

import { Copy, TriangleAlert } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";

interface TokenDialogProps {
  token: string;
  onClose: () => void;
}

/**
 * Shows a freshly issued/rotated Edge bearer token exactly once — the
 * backend never returns it again after this response, so closing this
 * dialog without copying it means generating a new one from scratch.
 */
export function TokenDialog({ token, onClose }: TokenDialogProps) {
  return (
    <Dialog
      open={Boolean(token)}
      onClose={onClose}
      title="One-time Edge Token"
      actions={
        <>
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(token)}
            className="btn btn-outline btn-sm"
          >
            <Copy size={14} /> Copy
          </button>
          <button type="button" onClick={onClose} className="btn btn-primary btn-sm">
            Done
          </button>
        </>
      }
    >
      <div role="alert" className="alert alert-warning">
        <TriangleAlert size={16} />
        <span className="text-sm">Copy this token now. It cannot be displayed again.</span>
      </div>

      <textarea
        readOnly
        value={token}
        rows={3}
        className="textarea mt-3 w-full font-mono text-xs"
        onFocus={(e) => e.currentTarget.select()}
      />
    </Dialog>
  );
}
