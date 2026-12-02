/** Copy the first readable frame, including from a detached preview element. */
export async function grabFrame(stream: MediaStream, signal?: AbortSignal): Promise<string> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  let finished = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      abort = () => reject(new DOMException("Frame capture cancelled.", "AbortError"));
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      const copy = (source: CanvasImageSource, width: number, height: number) => {
        if (finished || !width || !height) return;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not create a canvas for the camera frame.");
        context.drawImage(source, 0, 0);
        resolve(canvas.toDataURL("image/jpeg", 0.92));
      };
      const capture = () => {
        if (video.readyState < video.HAVE_CURRENT_DATA) return;
        try {
          copy(video, video.videoWidth, video.videoHeight);
        } catch (error) {
          reject(error);
        }
      };
      if (typeof ImageCapture === "function") {
        const track = stream.getVideoTracks()[0];
        if (track?.readyState === "live") {
          // A remote receiver may already decode while the video element is still buffering.
          void (async () => {
            const capture = new ImageCapture(track) as ImageCapture & { grabFrame(): Promise<ImageBitmap> };
            const bitmap = await capture.grabFrame();
            try {
              copy(bitmap, bitmap.width, bitmap.height);
            } finally {
              bitmap.close();
            }
          })().catch(() => { /* HTML video remains available as a fallback. */ });
        }
      }
      void video.play().catch(reject);
      timer = setInterval(capture, 50);
      timeout = setTimeout(() => reject(new Error("Could not read a camera frame.")), 20_000);
      capture();
    });
  } finally {
    finished = true;
    clearInterval(timer);
    clearTimeout(timeout);
    if (abort) signal?.removeEventListener("abort", abort);
    video.pause();
    video.srcObject = null;
  }
}

