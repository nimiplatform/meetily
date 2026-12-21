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

test('disposes active microphone, system audio, worklet, recorder, and AudioContext on window close or session invalidation', async (t) => {
  const controller = new AbortController();
  const audio = { stop: t.mock.fn() };
  const video = { stop: t.mock.fn() };
  const mic = { stop: t.mock.fn() };
  const sourceDisconnects = [];
  const workletDisconnect = t.mock.fn();
  const recorderStop = t.mock.fn();
  const close = t.mock.fn();
  let createdWorklet;
  let createdRecorder;

  const mediaDevices = {
    getDisplayMedia: t.mock.fn(async () => ({
      getTracks: () => [video, audio],
      getAudioTracks: () => [audio],
      getVideoTracks: () => [video],
    })),
    getUserMedia: t.mock.fn(async () => ({
      getTracks: () => [mic],
      getAudioTracks: () => [mic],
    })),
  };
  class FakeMediaStream {
    constructor(items) { this.items = items; }
  }
  class FakeAudioWorkletNode {
    port = { onmessage: null, postMessage: t.mock.fn() };
    constructor() { createdWorklet = this; }
    connect() {}
    disconnect() { workletDisconnect(); }
  }
  class FakeMediaRecorder {
    state = 'inactive';
    ondataavailable = null;
    onstop = null;
    constructor() { createdRecorder = this; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; recorderStop(); }
  }
  class FakeAudioContext {
    state = 'suspended';
    sampleRate = 48000;
    destination = {};
    audioWorklet = { addModule: t.mock.fn(async () => {}) };
    createMediaStreamDestination() { return { stream: {} }; }
    createDynamicsCompressor() { return { connect() {} }; }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createMediaStreamSource() {
      const disconnect = t.mock.fn();
      sourceDisconnects.push(disconnect);
      return { connect() {}, disconnect };
    }
    async resume() { this.state = 'running'; }
    async close() { close(); this.state = 'closed'; }
  }

  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: mediaDevices });
  globalThis.AudioContext = FakeAudioContext;
  globalThis.MediaStream = FakeMediaStream;
  globalThis.AudioWorkletNode = FakeAudioWorkletNode;
  globalThis.MediaRecorder = FakeMediaRecorder;
  t.after(() => {
    delete navigator.mediaDevices;
    delete globalThis.AudioContext;
    delete globalThis.MediaStream;
    delete globalThis.AudioWorkletNode;
    delete globalThis.MediaRecorder;
  });

  const handle = await startCapture(
    { call: async () => ({}) },
    async () => 'meeting-active-1',
    '',
    true,
    'en',
    true,
    () => {},
    () => {},
    controller.signal,
  );
  assert.ok(handle);
  assert.equal(video.stop.mock.callCount(), 1);
  assert.equal(createdRecorder.state, 'recording');
  assert.equal(sourceDisconnects.length, 2);

  controller.abort();

  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(audio.stop.mock.callCount(), 1);
  assert.equal(sourceDisconnects[0].mock.callCount(), 1);
  assert.equal(sourceDisconnects[1].mock.callCount(), 1);
  assert.equal(workletDisconnect.mock.callCount(), 1);
  assert.equal(createdWorklet.port.onmessage, null);
  assert.equal(recorderStop.mock.callCount(), 1);
  assert.equal(createdRecorder.ondataavailable, null);
  assert.equal(close.mock.callCount(), 1);
});
