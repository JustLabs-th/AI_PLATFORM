import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPlaintextRtspCredentials } from './cameraSecurity';

test('detects plaintext credentials embedded in RTSP URLs', () => {
  assert.equal(hasPlaintextRtspCredentials('rtsp://admin:password@camera.local/stream'), true);
  assert.equal(hasPlaintextRtspCredentials('rtsp://admin:${CAMERA_PASSWORD}@camera.local/stream'), true);
});

test('allows credential-free URLs and secret references', () => {
  assert.equal(hasPlaintextRtspCredentials('rtsp://camera.local/stream'), false);
  assert.equal(hasPlaintextRtspCredentials('rtsp://${CAMERA_USER}:${CAMERA_PASSWORD}@camera.local/stream'), false);
  assert.equal(hasPlaintextRtspCredentials('${CAMERA_RTSP_URL}'), false);
});
