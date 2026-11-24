const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync(require('node:path').join(__dirname, '../web/live_socket.js'), 'utf8');

function fixture() {
  const sockets = [], peers = [], intervals = new Map(), timeouts = new Map();
  let now = 0, timer = 0;
  class Socket {
    static OPEN = 1; static CLOSING = 2;
    constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.readyState = 3; this.onclose?.(); }
    open() { this.readyState = 1; this.onopen(); }
    receive(m) { this.onmessage({ data: JSON.stringify(m) }); }
  }
  class Peer {
    constructor() { peers.push(this); }
    async setRemoteDescription(d) { this.remoteDescription = d; }
    async addIceCandidate() {}
    async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    close() { this.closed = true; }
  }
  const window = {};
  runInNewContext(source, {
    window, WebSocket: Socket, RTCPeerConnection: Peer, location: { protocol: 'http:', host: 'edge:9090' },
    performance: { now: () => now }, MediaStream: class {},
    setInterval: (f) => { const id = ++timer; intervals.set(id, f); return id; },
    clearInterval: (id) => intervals.delete(id),
    setTimeout: (f) => { const id = ++timer; timeouts.set(id, f); return id; },
    clearTimeout: (id) => timeouts.delete(id),
  });
  const video = () => ({
    currentTime: 0, readyState: 0, srcObject: null, play: async () => {},
    requestVideoFrameCallback(f) { this.frame = f; return 1; },
    cancelVideoFrameCallback() { this.frame = null; },
  });
  return { start: window.startLocalPreview, sockets, peers, video, intervals, timeouts, setTime: (t) => now = t };
}

test('eight previews share one socket and return all answers without HTTP requests', async () => {
  const f = fixture(), handles = [];
  for (let i = 0; i < 8; i++) handles.push(f.start(f.video(), { camera: `cam${i}`, mode: 'ai', deployment: 'd' }));
  assert.equal(f.sockets.length, 1);
  const ws = f.sockets[0]; ws.open();
  assert.equal(ws.sent.filter((m) => m.kind === 'start').length, 8);
  for (const m of [...ws.sent]) ws.receive({ key: m.key, event: 'offer', data: { sdp: 'offer' } });
  await new Promise(setImmediate);
  assert.equal(ws.sent.filter((m) => m.kind === 'answer').length, 8);
  handles.forEach((h) => h.close());
  assert.equal(ws.sent.filter((m) => m.kind === 'stop').length, 8);
  assert.ok(f.peers.every((p) => p.closed));
  assert.equal(ws.readyState, 3);
  assert.equal(f.intervals.size, 0);
});

test('connected transport becomes live only after a presented video frame', () => {
  const f = fixture(), states = [], video = f.video();
  const handle = f.start(video, { camera: 'cam', onState: (s) => states.push(s) });
  f.peers[0].connectionState = 'connected';
  f.peers[0].onconnectionstatechange();
  assert.ok(!states.includes('live'));
  video.frame();
  assert.equal(states.at(-1), 'live');
  handle.close();
});

test('no frames fails with a reason and releases the session before retry', () => {
  const f = fixture(), states = [];
  const handle = f.start(f.video(), { camera: 'cam', onState: (...s) => states.push(s) });
  f.sockets[0].open();
  f.setTime(21000);
  for (const tick of [...f.intervals.values()]) tick();
  assert.equal(states.at(-1)[0], 'error');
  assert.match(states.at(-1)[1], /No video frames/);
  assert.ok(f.peers[0].closed);
  assert.equal(f.timeouts.size, 1);
  handle.close();
  assert.equal(f.timeouts.size, 0);
});
