/* Shared local signalling. Media continues directly between native WebRTC and video. */
(() => {
  let socket = null, nextKey = 0;
  const streams = new Map();
  function send(message) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }
  function subscribe(params, receive) {
    const key = String(++nextKey);
    streams.set(key, { params, receive });
    if (!socket || socket.readyState >= WebSocket.CLOSING) {
      const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/live/socket");
      socket = ws;
      ws.onopen = () => {
        if (socket !== ws) return;
        for (const [key, item] of streams) send({ kind: "start", key, ...item.params });
      };
      ws.onmessage = (e) => {
        if (socket !== ws) return;
        try { const m = JSON.parse(e.data); streams.get(m.key)?.receive(m.event, m.data); } catch (_) { /* invalid message */ }
      };
      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        const previous = [...streams.values()];
        streams.clear();
        for (const item of previous) item.receive("failure", { error: "Signalling connection closed" });
      };
      ws.onerror = () => ws.close();
    } else if (socket.readyState === WebSocket.OPEN) {
      send({ kind: "start", key, ...params });
    }
    return {
      send: (kind, data) => { if (streams.has(key)) send({ kind, key, ...data }); },
      close: () => {
        if (!streams.delete(key)) return;
        send({ kind: "stop", key });
        if (!streams.size && socket) {
          const old = socket; socket = null; old.close();
        }
      },
    };
  }

// A connected ICE transport is not proof that a frame has reached the screen.
// The same lifecycle is used by /live and every /display widget.
window.startLocalPreview = (video, options) => {
  let stopped = false, retry = null, cleanup = () => {};
  const state = (name, detail) => options.onState?.(name, detail);
  function connect() {
    if (stopped) return;
    const peer = new RTCPeerConnection({ bundlePolicy: "max-bundle" });
    let active = true, answered = false, subscription, frameHandle = null;
    let lastFrame = null, previousTime = video.currentTime, hadFrame = false;
    let decodedFrames = video.getVideoPlaybackQuality?.().totalVideoFrames || 0;
    const started = performance.now(), pending = [];
    state("connecting");
    const failed = (message) => {
      if (!active || stopped) return;
      cleanup();
      state("error", message);
      retry = setTimeout(connect, 5000);
    };
    const markFrame = () => {
      if (!active) return;
      lastFrame = performance.now();
      if (!hadFrame) { hadFrame = true; state("live"); }
    };
    const frame = () => {
      if (!active) return;
      markFrame();
      if (video.requestVideoFrameCallback) frameHandle = video.requestVideoFrameCallback(frame);
    };
    if (video.requestVideoFrameCallback) frameHandle = video.requestVideoFrameCallback(frame);
    const monitor = setInterval(() => {
      if (!active) return;
      // Off-screen widgets may not get presentation callbacks. Decoded frame
      // counts still prove that actual video arrived, unlike ICE state.
      const count = video.getVideoPlaybackQuality?.().totalVideoFrames || 0;
      if (count > decodedFrames || (!video.requestVideoFrameCallback && video.readyState >= 2 && video.currentTime !== previousTime)) {
        previousTime = video.currentTime; decodedFrames = count; markFrame();
      }
      const now = performance.now();
      if (lastFrame === null && now - started > 20000) failed("No video frames received within 20 seconds");
      else if (lastFrame !== null && now - lastFrame > 10000) failed("Video frames stopped arriving");
    }, 1000);
    cleanup = () => {
      if (!active) return;
      active = false;
      clearInterval(monitor);
      if (frameHandle !== null && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameHandle);
      subscription?.close();
      peer.onconnectionstatechange = peer.onicecandidate = peer.ontrack = peer.ondatachannel = null;
      peer.close();
      video.srcObject = null;
    };
    peer.ontrack = (e) => {
      if (!active) return;
      video.srcObject = e.streams[0] || new MediaStream([e.track]);
      video.play().catch(() => failed("Video playback was blocked"));
    };
    peer.onicecandidate = (e) => subscription?.send("ice", {
      candidate: e.candidate ? e.candidate.candidate : "", mline: e.candidate?.sdpMLineIndex || 0,
    });
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "failed") failed("WebRTC connection failed");
    };
    peer.ondatachannel = (e) => {
      e.channel.onmessage = (message) => {
        if (active) { try { options.onOverlay?.(JSON.parse(message.data)); } catch (_) { /* invalid metadata */ } }
      };
    };
    subscription = subscribe({ camera: options.camera, mode: options.mode, deployment: options.deployment || "" }, async (kind, data) => {
      if (!active) return;
      try {
        if (kind === "offer" && !answered) {
          answered = true;
          await peer.setRemoteDescription({ type: "offer", sdp: data.sdp });
          if (!active) return;
          for (const candidate of pending.splice(0)) await peer.addIceCandidate(candidate);
          const answer = await peer.createAnswer();
          if (!active) return;
          await peer.setLocalDescription(answer);
          if (active) subscription.send("answer", { sdp: answer.sdp });
        } else if (kind === "ice") {
          const candidate = data.candidate ? { candidate: data.candidate, sdpMLineIndex: data.mline || 0 } : null;
          if (peer.remoteDescription) await peer.addIceCandidate(candidate); else pending.push(candidate);
        } else if (kind === "overlay") options.onOverlay?.(data);
        else if (kind === "failure") failed(data.error || "Preview failed");
        else if (kind === "state" && ["failed", "closed"].includes(data.state)) failed(data.reason || "Preview ended on Edge");
      } catch (_) { failed("WebRTC negotiation failed"); }
    });
  }
  connect();
  return { close: () => { stopped = true; clearTimeout(retry); cleanup(); } };
};
})();
