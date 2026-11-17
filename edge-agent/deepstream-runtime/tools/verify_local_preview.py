#!/usr/bin/env python3
"""Decode frames through the running Agent's shared local preview API.

  python3 verify_local_preview.py --camera order-cam1

No camera credentials, second acquisition handle, or backend session is used.
"""
import argparse
import json
import queue
import threading
import time
import urllib.parse
import urllib.request

from webrtc_test_viewer import GLib, Viewer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera", required=True)
    parser.add_argument("--seconds", type=int, default=20)
    args = parser.parse_args()
    base = "http://127.0.0.1:9090"
    loop = GLib.MainLoop()
    outgoing = queue.Queue()
    viewer = None
    failure = None
    started = time.monotonic()
    first_frame = None

    class ApiViewer(Viewer):
        def send(self, message):
            outgoing.put(message)

        def on_frame(self, pad, info):
            nonlocal first_frame
            if first_frame is None:
                first_frame = time.monotonic() - started
            return super().on_frame(pad, info)

    def fail(label):
        nonlocal failure
        failure = label
        loop.quit()
        return False

    def post_signals():
        while True:
            message = outgoing.get()
            payload = {key: value for key, value in message.items() if key not in ("op", "session_id")}
            payload["kind"] = message["op"].removeprefix("preview_")
            request = urllib.request.Request(
                base + "/api/live/sessions/" + urllib.parse.quote(message["session_id"], safe="") + "/signals",
                data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(request, timeout=5):
                    pass
            except Exception as error:
                GLib.idle_add(fail, "signal POST failed: " + type(error).__name__)
                return

    def event(kind, data):
        nonlocal viewer
        if kind == "session":
            viewer = ApiViewer(data["id"], None)
        elif viewer and kind == "offer":
            viewer.handle_offer(data["sdp"])
        elif viewer and kind == "ice":
            viewer.handle_ice(data.get("mline", 0), data.get("candidate", ""))
        elif kind == "failure" or (kind == "state" and data.get("state") in ("failed", "closed")):
            fail("Edge preview failed or closed")
        return False

    def read_stream():
        try:
            path = "/api/live/stream?" + urllib.parse.urlencode({"camera": args.camera, "mode": "raw"})
            with urllib.request.urlopen(base + path, timeout=args.seconds + 5) as response:
                kind = ""
                for raw in response:
                    line = raw.decode().strip()
                    if line.startswith("event:"):
                        kind = line[6:].strip()
                    elif line.startswith("data:"):
                        GLib.idle_add(event, kind, json.loads(line[5:]))
        except Exception as error:
            GLib.idle_add(fail, "preview stream failed: " + type(error).__name__)

    def tick():
        if viewer and viewer.frames >= 10:
            loop.quit()
            return False
        return True

    threading.Thread(target=post_signals, daemon=True).start()
    threading.Thread(target=read_stream, daemon=True).start()
    GLib.timeout_add(100, tick)
    GLib.timeout_add_seconds(args.seconds, lambda: fail("frame deadline exceeded"))
    loop.run()
    frames = viewer.frames if viewer else 0
    ok = failure is None and frames >= 10
    print(json.dumps({"result": "PASS" if ok else "FAIL", "camera": args.camera,
                      "frames": frames, "first_frame_seconds": first_frame,
                      "failure": failure}), flush=True)
    if viewer:
        viewer.stop()
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
