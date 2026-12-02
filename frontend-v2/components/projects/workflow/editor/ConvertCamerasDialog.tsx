"use client";

import { Dialog } from "@/components/ui/Dialog";
import type { CameraConversion } from "@/lib/workflowEditor/convertCameras";

interface ConvertCamerasDialogProps {
  /** The plan to show; null keeps the dialog closed. */
  plan: CameraConversion | null;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * Review the conversion of the Camera nodes into one Cameras node before it happens. The names the logic
 * uses, the cameras and the zones stay; what changes or cannot be carried over is listed first. It is one
 * undo step, and nothing is saved or published until the author does that.
 */
export function ConvertCamerasDialog({ plan, onClose, onConfirm }: ConvertCamerasDialogProps) {
  return (
    <Dialog
      open={plan !== null}
      onClose={onClose}
      title="Convert to one Cameras node"
      description="The names your logic uses, the cameras and the zones stay the same."
      widthClass="max-w-xl"
    >
      {plan && (
        <div className="flex flex-col gap-3">
          {plan.blockers.length > 0 ? (
            <div role="alert" className="alert alert-error flex-col items-start gap-1 text-sm">
              <span className="font-semibold">This workflow cannot be converted yet</span>
              <ul className="list-disc pl-5">
                {plan.blockers.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-box border border-base-300">
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>Name in logic</th>
                      <th>Camera</th>
                      <th>Zones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.cameras.map((camera) => (
                      <tr key={camera.nodeKey}>
                        <td className="font-mono text-xs">{camera.nodeKey}</td>
                        <td className="font-mono text-xs">{camera.cameraKey}</td>
                        <td>{camera.zones}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-base-content/60">
                Settings for every camera: {plan.settings.fps} fps, {plan.settings.transport}, reconnect after{" "}
                {plan.settings.reconnect_delay_sec} s.
              </p>
              {plan.warnings.length > 0 && (
                <div role="alert" className="alert alert-warning flex-col items-start gap-1 text-sm">
                  <span className="font-semibold">Check before you convert</span>
                  <ul className="list-disc pl-5">
                    {plan.warnings.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-base-content/50">
                Nothing is saved or deployed by this. The next time you deploy, the Edge gets a new version of the
                workflow; turning a camera on or off later makes it rebuild its model engine.
              </p>
            </>
          )}
          <div className="modal-action mt-0">
            <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
              {plan.blockers.length > 0 ? "Close" : "Cancel"}
            </button>
            {plan.blockers.length === 0 && (
              <button type="button" onClick={onConfirm} className="btn btn-primary btn-sm">
                Convert
              </button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
