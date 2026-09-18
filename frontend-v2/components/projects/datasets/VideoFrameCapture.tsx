"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Film } from "lucide-react";

interface VideoFrameCaptureProps {
  onCapture: (file: File) => void;
}

/**
 * Load a local video file and grab still frames from it — pause on the
 * frame you want, hit "Capture frame", and it's drawn to a canvas and
 * handed up as a JPEG `File`. Entirely client-side; nothing is uploaded
 * from here (the dialog stages captures and uploads them together).
 */
export function VideoFrameCapture({ onCapture }: VideoFrameCaptureProps) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setError("Wait for the video to load a frame first.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError("Could not create the capture canvas.");
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setError("Could not encode the frame.");
        return;
      }
      const stamp = video.currentTime.toFixed(2).replace(".", "_");
      onCapture(new File([blob], `frame_${stamp}s.jpg`, { type: "image/jpeg" }));
    }, "image/jpeg", 0.92);
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="btn btn-sm btn-outline w-fit">
        <Film size={14} />
        {videoUrl ? "Choose a different video" : "Choose a video file"}
        <input
          type="file"
          accept="video/*"
          hidden
          onChange={(e) => {
            pickFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      {videoUrl ? (
        <>
          <video
            ref={videoRef}
            src={videoUrl}
            controls
            className="max-h-80 w-full rounded-box bg-black"
          />
          <button type="button" onClick={capture} className="btn btn-primary btn-sm w-fit">
            <Camera size={14} /> Capture frame
          </button>
        </>
      ) : (
        <div className="flex h-48 items-center justify-center rounded-box border border-dashed border-base-300 text-sm text-base-content/40">
          Pick a video, then scrub to a frame and capture it.
        </div>
      )}
    </div>
  );
}
