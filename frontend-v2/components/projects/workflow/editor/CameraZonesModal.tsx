"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { useCameraFrame } from "@/hooks/useCameraFrame";
import type { CameraRow } from "@/lib/workflowEditor/cameras";
import { incompleteZones } from "@/lib/workflowEditor/zones";
import { ZoneEditor, type CameraZone } from "./ZoneEditor";

interface CameraZonesModalProps {
  projectKey: string;
  /** The camera whose zones are drawn; null keeps the modal closed. Fixed for as long as it is open. */
  camera: CameraRow | null;
  onClose: () => void;
  onSave: (cameraKey: string, zones: CameraZone[]) => void;
}

const asZones = (value: unknown): CameraZone[] => (Array.isArray(value) ? (value as CameraZone[]) : []);

/**
 * Draw the detection zones of one camera over a still frame of it. The camera is the row the modal was
 * opened from, so there is nothing to choose here. Edits stay in the modal until Save; Cancel, Esc and the
 * backdrop discard them.
 */
export function CameraZonesModal({ projectKey, camera, onClose, onSave }: CameraZonesModalProps) {
  return (
    <Dialog
      open={camera !== null}
      onClose={onClose}
      title={camera ? `Zones · ${camera.camera_key}` : "Zones"}
      description={camera?.node_key ? `Named ${camera.node_key} in your logic` : undefined}
      widthClass="max-w-4xl"
    >
      {camera && <ZonesBody key={camera.camera_key} projectKey={projectKey} camera={camera} onClose={onClose} onSave={onSave} />}
    </Dialog>
  );
}

function ZonesBody({
  projectKey,
  camera,
  onClose,
  onSave,
}: {
  projectKey: string;
  camera: CameraRow;
  onClose: () => void;
  onSave: CameraZonesModalProps["onSave"];
}) {
  const [zones, setZones] = useState<CameraZone[]>(() => asZones(camera.zones));
  // One still frame from this camera only; the stream is closed as soon as the frame is decoded.
  const frame = useCameraFrame(projectKey, camera.edgeCameraId);
  const requested = useRef(false);
  useEffect(() => {
    if (requested.current || !camera.edgeCameraId || frame.frameUrl) return;
    requested.current = true;
    frame.capture();
  }, [camera.edgeCameraId, frame]);

  // The Edge refuses a zone with fewer than three points, so the modal does not save one.
  const incomplete = incompleteZones(zones);

  return (
    <div className="flex flex-col gap-4">
      {!camera.onEdge && (
        <p role="alert" className="rounded-box border border-warning/40 bg-warning/10 p-3 text-xs">
          The Edge no longer reports this camera, so there is no picture to draw on. Zones you already drew stay.
        </p>
      )}
      <ZoneEditor
        cameraLabel={camera.camera_key}
        frame={frame}
        hasLiveCamera={Boolean(camera.edgeCameraId)}
        directRtsp={false}
        zones={zones}
        onChange={setZones}
      />
      <div className="modal-action mt-0">
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <button
          type="button"
          disabled={incomplete.length > 0}
          title={incomplete.length > 0 ? "Finish drawing or remove the zones with fewer than 3 points" : undefined}
          onClick={() => {
            onSave(camera.camera_key, zones);
            onClose();
          }}
          className="btn btn-primary btn-sm"
        >
          Save zones
        </button>
      </div>
    </div>
  );
}
