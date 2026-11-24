#!/usr/bin/env python3
"""A stand-in for the browser, for verifying the Edge's WebRTC preview.

Speaks the same signalling the frontend will: reads the manager's NDJSON
`preview_offer`/`preview_ice` from stdin, writes `preview_answer`/`preview_ice`
control lines to stdout, and — the part that matters — actually decodes the
media and reports how many frames arrived.

A test that only checks the SDP exchange proves nothing: ICE can complete and
DTLS can hand shake while zero video is delivered, which is precisely the
failure mode a preview regression produces. So the exit status here is driven
by decoded frame count, not by connection state.

  ai-edge-ingest-manager ... | webrtc_test_viewer.py --session S --seconds 20

Prints RESULT PASS/FAIL and a FRAMES count on stderr; exits non-zero on FAIL.
"""
import argparse
import json
import sys
import threading

import gi

gi.require_version("Gst", "1.0")
gi.require_version("GstWebRTC", "1.0")
gi.require_version("GstSdp", "1.0")
from gi.repository import GLib, Gst, GstSdp, GstWebRTC  # noqa: E402

Gst.init(None)


class Viewer:
    def __init__(self, session_id, out):
        self.session_id = session_id
        self.out = out
        self.out_lock = threading.Lock()
        self.frames = 0
        self.ice_state = "new"
        self.frame_probe_pad = None
        self.frame_probe_id = None
        self.pipe = Gst.Pipeline.new("viewer")
        self.webrtc = Gst.ElementFactory.make("webrtcbin", "wb")
        # max-bundle to match what the Edge offers, so the answer does not
        # force a renegotiation round-trip.
        self.webrtc.set_property("bundle-policy", 3)
        self.webrtc.set_property("latency", 40)
        self.pipe.add(self.webrtc)
        self.webrtc.connect("on-ice-candidate", self.on_ice_candidate)
        self.webrtc.connect("pad-added", self.on_pad_added)
        self.webrtc.connect("notify::ice-connection-state", self.on_ice_state)
        self.pipe.set_state(Gst.State.PLAYING)

    def send(self, obj):
        with self.out_lock:
            self.out.write(json.dumps(obj) + "\n")
            self.out.flush()

    # --- signalling ---------------------------------------------------------

    def on_ice_candidate(self, _elem, mline, candidate):
        self.send({"op": "preview_ice", "session_id": self.session_id,
                   "mline": int(mline), "candidate": candidate})

    def on_ice_state(self, _elem, _param):
        self.ice_state = self.webrtc.get_property("ice-connection-state").value_nick

    def handle_offer(self, sdp_text):
        _res, sdp = GstSdp.SDPMessage.new()
        GstSdp.sdp_message_parse_buffer(sdp_text.encode(), sdp)
        offer = GstWebRTC.WebRTCSessionDescription.new(
            GstWebRTC.WebRTCSDPType.OFFER, sdp)
        promise = Gst.Promise.new_with_change_func(
            lambda p, _: self.on_remote_set(p), None)
        self.webrtc.emit("set-remote-description", offer, promise)

    # Note: do NOT call promise.wait() in these change callbacks. The promise is
    # already settled when the change func runs, and waiting on it from inside
    # loses the reply — create-answer then yields None and the viewer silently
    # reports zero frames, which looks exactly like a broken Edge.
    def on_remote_set(self, _promise):
        promise = Gst.Promise.new_with_change_func(
            lambda p, _: self.on_answer(p), None)
        self.webrtc.emit("create-answer", None, promise)

    def on_answer(self, promise):
        reply = promise.get_reply()
        answer = reply.get_value("answer") if reply else None
        if answer is None:
            print("ANSWER_FAILED: webrtcbin produced no answer", file=sys.stderr)
            return
        self.webrtc.emit("set-local-description", answer, Gst.Promise.new())
        self.send({"op": "preview_answer", "session_id": self.session_id,
                   "sdp": answer.sdp.as_text()})

    def handle_ice(self, mline, candidate):
        self.webrtc.emit("add-ice-candidate", mline, candidate)

    # --- media --------------------------------------------------------------

    def on_pad_added(self, _elem, pad):
        if pad.direction != Gst.PadDirection.SRC:
            return
        # Decode rather than counting RTP packets: RTP arriving proves the
        # transport works, but only a successful decode proves the Edge sent a
        # stream a browser could actually render.
        sink = Gst.parse_bin_from_description(
            "queue ! rtph264depay ! h264parse ! avdec_h264 ! videoconvert "
            "! identity name=count ! fakesink sync=false", True)
        self.pipe.add(sink)
        sink.sync_state_with_parent()
        counter = sink.get_by_name("count")
        self.frame_probe_pad = counter.get_static_pad("src")
        self.frame_probe_id = self.frame_probe_pad.add_probe(Gst.PadProbeType.BUFFER, self.on_frame)
        pad.link(sink.get_static_pad("sink"))

    def on_frame(self, _pad, _info):
        self.frames += 1
        return Gst.PadProbeReturn.OK

    def stop(self):
        if self.pipe is None:
            return
        self.pipe.set_state(Gst.State.NULL)
        # Bound-method signal/probe closures otherwise retain this viewer and
        # its pipeline across repeated joins, exhausting the test client's fds.
        if self.frame_probe_pad is not None:
            self.frame_probe_pad.remove_probe(self.frame_probe_id)
            self.frame_probe_pad = self.frame_probe_id = None
        for callback in (self.on_ice_candidate, self.on_pad_added, self.on_ice_state):
            self.webrtc.disconnect_by_func(callback)
        self.pipe.remove(self.webrtc)
        self.webrtc = self.pipe = None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--session", required=True)
    ap.add_argument("--seconds", type=int, default=25)
    ap.add_argument("--min-frames", type=int, default=10)
    args = ap.parse_args()

    viewer = Viewer(args.session, sys.stdout)
    loop = GLib.MainLoop()

    def read_stdin():
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("session_id") != args.session:
                continue
            kind = msg.get("type")
            if kind == "preview_offer":
                GLib.idle_add(viewer.handle_offer, msg.get("sdp", ""))
            elif kind == "preview_ice":
                GLib.idle_add(viewer.handle_ice, int(msg.get("mline", 0)),
                              msg.get("candidate", ""))
            elif kind == "preview_state" and msg.get("state") in ("failed", "closed"):
                print(f"EDGE_STATE {msg.get('state')}: {msg.get('reason', '')}",
                      file=sys.stderr)

    threading.Thread(target=read_stdin, daemon=True).start()
    GLib.timeout_add_seconds(args.seconds, lambda: loop.quit())
    loop.run()
    viewer.stop()

    ok = viewer.frames >= args.min_frames
    print(f"ICE_STATE {viewer.ice_state}", file=sys.stderr)
    print(f"FRAMES {viewer.frames}", file=sys.stderr)
    print(f"RESULT {'PASS' if ok else 'FAIL'}", file=sys.stderr)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
