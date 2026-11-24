#!/usr/bin/env python3
"""Decode late-join preview frames from an isolated runtime and synthetic RTSP.

Run on a Jetson with the existing GStreamer Python bindings and x264/x265:
  python3 verify_preview_join.py --runtime /path/to/ai-edge-ingest-manager
  python3 verify_preview_join.py --runtime /path/to/runtime --codec h265
  python3 verify_preview_join.py --runtime /path/to/runtime --passthrough

The default warms a model-free Workflow decoder before joining a long-GOP
H.264 source. A successful ICE handshake without decoded frames fails.
No real camera, service restart, credentials or root access is needed.
"""
import argparse
import ctypes
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import uuid

from webrtc_test_viewer import GLib, Viewer


def synthetic_server(port, codec, long_gop):
    library = ctypes.CDLL("libgstrtspserver-1.0.so.0")
    signatures = [
        ("gst_rtsp_server_new", [], ctypes.c_void_p),
        ("gst_rtsp_server_set_service", [ctypes.c_void_p, ctypes.c_char_p], None),
        ("gst_rtsp_server_set_address", [ctypes.c_void_p, ctypes.c_char_p], None),
        ("gst_rtsp_server_get_mount_points", [ctypes.c_void_p], ctypes.c_void_p),
        ("gst_rtsp_media_factory_new", [], ctypes.c_void_p),
        ("gst_rtsp_media_factory_set_launch", [ctypes.c_void_p, ctypes.c_char_p], None),
        ("gst_rtsp_media_factory_set_shared", [ctypes.c_void_p, ctypes.c_int], None),
        ("gst_rtsp_mount_points_add_factory", [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p], None),
        ("gst_rtsp_server_attach", [ctypes.c_void_p, ctypes.c_void_p], ctypes.c_uint),
    ]
    for name, arguments, result in signatures:
        function = getattr(library, name)
        function.argtypes, function.restype = arguments, result
    server = library.gst_rtsp_server_new()
    library.gst_rtsp_server_set_address(server, b"127.0.0.1")
    library.gst_rtsp_server_set_service(server, str(port).encode())
    factory = library.gst_rtsp_media_factory_new()
    gop = 1000 if long_gop else 10
    encoder = (f"x264enc tune=zerolatency key-int-max={gop} "
               "! video/x-h264,profile=constrained-baseline")
    if codec == "h265":
        encoder = "x265enc tune=zerolatency key-int-max=10 speed-preset=ultrafast"
    launch = ("( videotestsrc is-live=true ! "
              "video/x-raw,format=I420,width=320,height=240,framerate=10/1 ! "
              f"{encoder} ! {codec}parse ! rtp{codec}pay name=pay0 pt=96 config-interval=-1 )")
    library.gst_rtsp_media_factory_set_launch(factory, launch.encode())
    library.gst_rtsp_media_factory_set_shared(factory, 1)
    mounts = library.gst_rtsp_server_get_mount_points(server)
    library.gst_rtsp_mount_points_add_factory(mounts, b"/test", factory)
    source_id = library.gst_rtsp_server_attach(server, None)
    if not source_id:
        raise RuntimeError("could not bind synthetic RTSP server")
    return library, server, source_id


def upstream_sessions(pid, port):
    inodes = set()
    for descriptor in Path(f"/proc/{pid}/fd").iterdir():
        try:
            target = os.readlink(descriptor)
        except FileNotFoundError:
            continue
        if target.startswith("socket:["):
            inodes.add(target[8:-1])
    count = 0
    for line in Path("/proc/net/tcp").read_text().splitlines()[1:]:
        fields = line.split()
        if (fields[3] == "01" and fields[9] in inodes
                and int(fields[2].split(":")[1], 16) == port):
            count += 1
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", required=True)
    parser.add_argument("--codec", choices=["h264", "h265"], default="h264")
    parser.add_argument("--passthrough", action="store_true", help="short-GOP H.264 without a Workflow decoder")
    parser.add_argument("--cycles", type=int, default=2)
    parser.add_argument("--viewers", type=int, default=2)
    parser.add_argument("--cameras", type=int, default=1,
                        help="independent shared-decode camera chains on the synthetic server")
    args = parser.parse_args()
    if args.cycles < 1 or args.viewers < 1 or args.cameras < 1:
        parser.error("--cycles, --viewers and --cameras must be positive")
    camera_keys = [f"synthetic-{i}" for i in range(args.cameras)]
    with socket.socket() as reserve:
        reserve.bind(("127.0.0.1", 0))
        port = reserve.getsockname()[1]
    server_handles = synthetic_server(port, args.codec, not args.passthrough)
    loop = GLib.MainLoop()
    control_lock = threading.Lock()
    viewers = {}
    stats = {}
    completed = []
    started = None
    first_frames = {}
    baseline = None
    failure = None
    next_start = 0
    idle_fds = []

    with tempfile.TemporaryFile(mode="w+t") as log:
        process = subprocess.Popen([args.runtime], stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=log, text=True)

        def send(message):
            with control_lock:
                if process.poll() is not None:
                    return
                try:
                    process.stdin.write(json.dumps(message) + "\n")
                    process.stdin.flush()
                except BrokenPipeError:
                    pass  # tick reports the native exit; cleanup must preserve that verdict

        class ProbeViewer(Viewer):
            def send(self, message):
                send(message)

            def on_frame(self, pad, info):
                if self.session_id not in first_frames:
                    first_frames[self.session_id] = time.monotonic() - started
                return super().on_frame(pad, info)

        def handle(message):
            nonlocal stats
            kind = message.get("type")
            if kind == "ready":
                for source_id, camera in enumerate(camera_keys):
                    send({"op": "add_camera", "camera_key": camera,
                          "uri": f"rtsp://127.0.0.1:{port}/test", "source_id": source_id, "latency_ms": 100})
                if not args.passthrough:
                    send({"op": "add_branch", "deployment_id": "preview-test", "cameras": camera_keys})
            elif kind == "ingest_stats":
                stats[message["camera_key"]] = message
            elif message.get("session_id") in viewers:
                viewer = viewers[message["session_id"]]
                if kind == "preview_offer":
                    viewer.handle_offer(message["sdp"])
                elif kind == "preview_ice":
                    viewer.handle_ice(message.get("mline", 0), message.get("candidate", ""))
            return False

        def read_status():
            for line in process.stdout:
                try:
                    message = json.loads(line)
                except json.JSONDecodeError:
                    continue  # NVIDIA driver diagnostics can also appear on stdout.
                GLib.idle_add(handle, message)

        def tick():
            nonlocal started, baseline, failure, next_start
            if process.poll() is not None:
                failure = "runtime exited unexpectedly"
                loop.quit()
                return False
            if not viewers and time.monotonic() >= next_start and len(stats) == args.cameras and all(s.get("fps", 0) > 0 for s in stats.values()):
                if not args.passthrough and any(s.get("decode_fps", 0) <= 0 for s in stats.values()):
                    return True
                baseline = upstream_sessions(process.pid, port)
                if baseline != args.cameras:
                    failure = f"expected {args.cameras} upstream RTSP connections, got {baseline}"
                    loop.quit()
                    return False
                started = time.monotonic()
                idle_fds.append(len(list(Path(f"/proc/{process.pid}/fd").iterdir())))
                first_frames.clear()
                for camera in camera_keys:
                    for _ in range(args.viewers):
                        viewer = ProbeViewer(str(uuid.uuid4()), process.stdin)
                        viewers[viewer.session_id] = viewer
                        send({"op": "start_preview", "camera_key": camera, "session_id": viewer.session_id})
            if viewers and all(viewer.frames >= 10 for viewer in viewers.values()):
                connections = upstream_sessions(process.pid, port)
                if connections != baseline:
                    failure = "preview opened another upstream RTSP connection"
                    loop.quit()
                    return False
                completed.append({"frames": [viewer.frames for viewer in viewers.values()],
                                  "first_frame_seconds": [round(first_frames[sid], 3) for sid in viewers],
                                  "upstream_connections": connections,
                                  "active_fds": len(list(Path(f"/proc/{process.pid}/fd").iterdir()))})
                for viewer in viewers.values():
                    send({"op": "stop_preview", "session_id": viewer.session_id})
                    viewer.stop()
                viewers.clear()
                next_start = time.monotonic() + 2
                if len(completed) >= args.cycles:
                    loop.quit()
                    return False
            elif viewers and time.monotonic() - started >= 20:
                failure = "20s frame deadline: " + str([(v.ice_state, v.frames) for v in viewers.values()])
                loop.quit()
                return False
            return True

        threading.Thread(target=read_status, daemon=True).start()
        timer = GLib.timeout_add(200, tick)
        deadline = GLib.timeout_add_seconds(30 * args.cycles + 15, lambda: loop.quit() or False)
        try:
            loop.run()
        finally:
            for viewer in viewers.values():
                send({"op": "stop_preview", "session_id": viewer.session_id})
                viewer.stop()
            if process.poll() is None:
                send({"op": "shutdown"})
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=5)
            try:
                process.stdin.close()
            except BrokenPipeError:
                pass
            for source_id in (timer, deadline):
                if GLib.MainContext.default().find_source_by_id(source_id):
                    GLib.source_remove(source_id)
            GLib.source_remove(server_handles[2])
        log.seek(0)
        log_text = log.read()
        transcodes = log_text.count("preview transcode ready")
        expected_transcodes = 0 if args.passthrough else args.cycles * args.cameras
        transform_errors = sum(log_text.count(text) for text in
                               ("buffer transform failed", "NVMAP_IOC_GET_FD failed", "NvVicCompose Failed"))
        ok = failure is None and len(completed) == args.cycles and process.returncode == 0
        ok = ok and transcodes == expected_transcodes and transform_errors == 0
        # ICE may retain a few cached descriptors after the first session, but
        # a per-session reference cycle grows linearly on every subsequent round.
        fd_growth = max(idle_fds[1:], default=0) - min(idle_fds[1:], default=0)
        ok = ok and fd_growth <= 16
        print(json.dumps({"result": "PASS" if ok else "FAIL", "codec": args.codec,
                          "passthrough": args.passthrough, "cycles": completed,
                          "failure": failure, "runtime_exit": process.returncode,
                          "cameras": args.cameras, "transform_errors": transform_errors,
                          "idle_fds": idle_fds, "fd_growth_after_warmup": fd_growth,
                          "transcodes": transcodes, "expected_transcodes": expected_transcodes}), flush=True)
        if not ok:
            print("\n".join(log_text.splitlines()[-8:]))
        return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
