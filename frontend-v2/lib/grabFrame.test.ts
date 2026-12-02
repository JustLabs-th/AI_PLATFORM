import assert from "node:assert/strict";
import test from "node:test";
import { grabFrame } from "./grabFrame";

test("captures a decoded frame without a presentation callback and releases the video", async () => {
  let drawn = false;
  const video = { HAVE_CURRENT_DATA: 2, readyState: 0, videoWidth: 1280, videoHeight: 720,
    srcObject: null, play: async () => {}, pause() {} };
  const canvas = { getContext: () => ({ drawImage() { drawn = true; } }), toDataURL: () => "data:image/jpeg,test" };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement: (name: string) => name === "video" ? video : canvas,
  } });
  try {
    const pending = grabFrame({} as MediaStream);
    assert.equal(drawn, false);
    video.readyState = 2;
    assert.equal(await pending, "data:image/jpeg,test");
    assert.equal(drawn, true);
    assert.equal(video.srcObject, null);
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
test("copies the receiver track while the video element has no readable frame", async (t) => {
  const track = { readyState: "live" };
  let closed = false;
  const bitmap = { width: 1280, height: 720, close() { closed = true; } };
  const video = { readyState: 0, HAVE_CURRENT_DATA: 2, play: async () => {}, pause() {} };
  const canvas = { getContext: () => ({ drawImage(source: unknown) { assert.equal(source, bitmap); } }),
    toDataURL: () => "data:image/jpeg,track" };
  for (const [key, value] of Object.entries({
    document: { createElement: (name: string) => name === "video" ? video : canvas },
    ImageCapture: class {
      constructor(source: unknown) { assert.equal(source, track); }
      async grabFrame() { return bitmap; }
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
  }
  const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
  assert.equal(await grabFrame(stream), "data:image/jpeg,track");
  assert.equal(closed, true);
});
