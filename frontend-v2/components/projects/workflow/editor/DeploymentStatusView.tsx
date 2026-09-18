"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { subscribeToDeploymentStatus, type DeploymentStatusEvent } from "@/lib/deploymentStatusStream";

const DEPLOYING_STATUSES = new Set(["deploying", "building_runtime", "downloading", "installing", "starting"]);
const READY_STATUSES = new Set(["deployed", "running"]);

function eventProgress(event: DeploymentStatusEvent): number {
  return event.type === "failed" ? 0 : event.progress || 0;
}

interface DeploymentStatusViewProps {
  deploymentId: string;
  onClose?: () => void;
}

/**
 * Live install/runtime progress for one deployment — real-time replacement
 * for the previous static "Deployment queued" confirmation. Ported from
 * frontend's `DeploymentStatusView.tsx`; the queued/deploying/ready stepper
 * groups the backend's more granular statuses
 * (pending/deploying/building_runtime/downloading/installing/starting/
 * deployed/running) into 3 visual steps.
 */
export function DeploymentStatusView({ deploymentId, onClose }: DeploymentStatusViewProps) {
  const [status, setStatus] = useState("pending");
  const [failed, setFailed] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [connected, setConnected] = useState(false);
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<DeploymentStatusEvent[]>([]);
  const terminalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    Promise.resolve().then(() => {
      setStatus("pending");
      setFailed(false);
      setErrorMessage("");
      setConnected(false);
      setProgress(0);
      setLogs([]);
    });

    const handleEvent = (event: DeploymentStatusEvent) => {
      setLogs((current) => {
        const key = `${event.timestamp || ""}|${event.type}|${event.status}|${
          event.type === "failed" ? event.error : event.type === "progress" ? event.message : ""
        }|${eventProgress(event)}`;
        const duplicate = current.some(
          (item) =>
            `${item.timestamp || ""}|${item.type}|${item.status}|${
              item.type === "failed" ? item.error : item.type === "progress" ? item.message : ""
            }|${eventProgress(item)}` === key
        );
        return duplicate ? current : [...current, event].slice(-500);
      });
      if (event.type === "failed") {
        setFailed(true);
        setErrorMessage(event.error);
        return;
      }
      setStatus(event.status);
      setProgress(event.progress || 0);
    };

    return subscribeToDeploymentStatus(deploymentId, handleEvent, setConnected);
  }, [deploymentId]);

  useEffect(() => {
    terminalRef.current?.scrollTo({ top: terminalRef.current.scrollHeight, behavior: "smooth" });
  }, [logs]);

  const isDeploying = DEPLOYING_STATUSES.has(status);
  const isReady = READY_STATUSES.has(status);
  const displayProgress = failed ? progress : isReady ? 100 : progress;

  const terminalLines = useMemo(
    () =>
      logs.map((event, index) => {
        const text =
          event.type === "failed"
            ? event.error || "Deployment failed"
            : event.type === "complete"
              ? `Deployment ${event.status}`
              : event.message || event.status;
        const time = event.timestamp
          ? new Date(event.timestamp).toLocaleTimeString([], { hour12: false })
          : "--:--:--";
        return { event, index, text, time };
      }),
    [logs]
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Edge deployment</p>
          <p className="text-xs text-base-content/50">Live build and runtime output</p>
        </div>
        <span
          className={`badge badge-sm badge-outline ${
            failed ? "badge-error" : isReady ? "badge-success" : connected ? "badge-info" : "badge-ghost"
          }`}
        >
          {failed ? "failed" : isReady ? status : connected ? "live" : "reconnecting"}
        </span>
      </div>

      <progress
        className={`progress w-full ${failed ? "progress-error" : "progress-primary"}`}
        value={displayProgress}
        max={100}
      />

      <ul className="steps steps-horizontal">
        <li className={`step ${isDeploying || isReady ? "step-primary" : ""}`}>Queued</li>
        <li className={`step ${isReady ? "step-primary" : failed && isDeploying ? "step-error" : ""}`}>Deploying</li>
        <li className={`step ${isReady ? "step-primary" : ""}`}>Ready</li>
      </ul>

      <div
        ref={terminalRef}
        className="max-h-[480px] min-h-[260px] overflow-auto rounded-field border border-base-300 bg-neutral p-3 font-mono text-xs text-neutral-content"
      >
        {terminalLines.length === 0 ? (
          <span className="text-neutral-content/50">Waiting for Edge output...</span>
        ) : (
          terminalLines.map(({ event, index, text, time }) => (
            <div key={`${time}-${index}`} className="grid grid-cols-[72px_14px_1fr] gap-2 py-0.5">
              <span className="text-neutral-content/50">{time}</span>
              <span
                className={
                  event.type === "failed"
                    ? "text-error"
                    : event.type === "complete"
                      ? "text-success"
                      : "text-info"
                }
              >
                {event.type === "failed" ? "x" : event.type === "complete" ? "✓" : "›"}
              </span>
              <span className="break-words whitespace-pre-wrap">{text}</span>
            </div>
          ))
        )}
      </div>

      {failed && (
        <div role="alert" className="alert alert-error">
          <span className="text-sm">{errorMessage || "Deployment failed."}</span>
        </div>
      )}
      {isReady && !failed && (
        <div role="alert" className="alert alert-success">
          <span className="text-sm">Deployment is {status}.</span>
        </div>
      )}
      {!connected && !failed && !isReady && (
        <p className="text-xs text-base-content/50">Connecting to live status…</p>
      )}

      {onClose && (
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="btn btn-primary btn-sm">
            Close
          </button>
        </div>
      )}
    </div>
  );
}
