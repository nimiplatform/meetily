import assert from 'node:assert/strict';
import test from 'node:test';
import { startCapture } from '../src/capture.ts';

function captureDevices(t) {
  const controller = new AbortController();
  const microphone = Promise.withResolvers();
  const requested = Promise.withResolvers();
  const audio = { stop: t.mock.fn() };
  const video = { stop: t.mock.fn() };
  const mic = { stop: t.mock.fn() };
  const close = t.mock.fn();
  const create = t.mock.fn();
  const mediaDevices = {
    getDisplayMedia: t.mock.fn(async () => ({
      getTracks: () => [video, audio],
      getAudioTracks: () => [audio],
      getVideoTracks: () => [video],
    })),
    getUserMedia: t.mock.fn(() => {
      requested.resolve();
      return microphone.promise;
    }),
  };
  const context = class {
    state = 'running';
    createMediaStreamDestination() { return {}; }
    async close() { close(); this.state = 'closed'; }
  };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: mediaDevices });
  globalThis.AudioContext = context;
  t.after(() => {
    delete navigator.mediaDevices;
    delete globalThis.AudioContext;
  });
  const start = () => startCapture({}, create, '', true, '', false, () => {}, () => {}, controller.signal);
  const grantMicrophone = () => microphone.resolve({ getTracks: () => [mic] });
  return { controller, requested, grantMicrophone, audio, video, mic, close, create, mediaDevices, start };
}

test('an ended session cannot request screen or microphone access', async (t) => {
  const { start, controller, mediaDevices, grantMicrophone } = captureDevices(t);
  controller.abort();
  grantMicrophone();
  await assert.rejects(start(), { name: 'AbortError' });
  assert.equal(mediaDevices.getDisplayMedia.mock.callCount(), 0);
  assert.equal(mediaDevices.getUserMedia.mock.callCount(), 0);
});

test('releases video immediately and both audio sources when a pending microphone grant outlives the meeting', async (t) => {
  const devices = captureDevices(t);
  const pending = devices.start();
  await devices.requested.promise;
  const stoppedVideo = devices.video.stop.mock.callCount();
  devices.controller.abort();
  const stoppedAudio = devices.audio.stop.mock.callCount();
  devices.grantMicrophone();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(stoppedVideo, 1);
  assert.equal(stoppedAudio, 1);
  assert.equal(devices.mic.stop.mock.callCount(), 1);
  assert.equal(devices.close.mock.callCount(), 1);
  assert.equal(devices.create.mock.callCount(), 0);
});
