import type { MeetingClient } from './workspace-client.js';

function base64(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export async function startCapture(
  client: MeetingClient,
  createMeeting: () => Promise<string>,
  deviceId: string,
  system: boolean,
  language: string,
  saveAudio: boolean,
  changed: () => void,
  report: (message: string) => void,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const tracks: MediaStreamTrack[] = [];
  const context = new AudioContext();
  let recorder: MediaRecorder | undefined;
  let writes = Promise.resolve(),
    recognition = Promise.resolve();
  let fileOffset = 0,
    offset = 0;
  let failed = false,
    paused = false;
  const sources: MediaStreamAudioSourceNode[] = [];
  const destination = context.createMediaStreamDestination();
  let worklet: AudioWorkletNode | undefined;
  let flushed: (() => void) | undefined;
  let recorderStopped: (() => void) | undefined;
  function stopTracks() {
    for (const track of tracks.splice(0)) track.stop();
  }
  function dispose() {
    failed = true;
    for (const source of sources.splice(0)) source.disconnect();
    if (worklet) {
      worklet.port.onmessage = null;
      worklet.disconnect();
    }
    stopTracks();
    flushed?.();
    recorderStopped?.();
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
    }
    if (context.state !== 'closed') void context.close();
  }
  signal.addEventListener('abort', dispose, { once: true });
  const reportFailure = (error: unknown) => {
    failed = true;
    if (!signal.aborted) report(error instanceof Error ? error.message : String(error));
  };
  try {
    // Request system capture during the user's Record gesture.
    const display = system
      ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      : null;
    if (display) {
      // The display picker requires video, but the meeting uses audio only.
      for (const track of display.getVideoTracks()) track.stop();
      tracks.push(...display.getAudioTracks());
      signal.throwIfAborted();
      if (!tracks.length)
        throw new Error(
          'No system audio was shared. Select an audio source or record microphone only.',
        );
    }
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      video: false,
    });
    tracks.push(...mic.getTracks());
    signal.throwIfAborted();
    const mix = context.createDynamicsCompressor();
    for (const stream of [mic, display].filter((s): s is MediaStream => !!s)) {
      const source = context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      sources.push(source);
      source.connect(mix);
    }
    mix.connect(destination);
    await context.audioWorklet.addModule(new URL('./meeting-worklet.js', import.meta.url).href);
    signal.throwIfAborted();
    worklet = new AudioWorkletNode(context, 'meeting-pcm', {
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    mix.connect(worklet);
    const mute = context.createGain();
    mute.gain.value = 0;
    worklet.connect(mute);
    mute.connect(context.destination);
    const id = await createMeeting();
    signal.throwIfAborted();
    const flush = new Promise<void>((resolve) => {
      flushed = resolve;
    });
    worklet.port.onmessage = (event) => {
      if (event.data === 'flushed') {
        flushed?.();
        return;
      }
      const pcm: Float32Array = event.data;
      const start = offset / context.sampleRate;
      offset += pcm.length;
      if (failed) return;
      recognition = recognition
        .then(async () => {
          if (failed) return;
          const offline = new OfflineAudioContext(
            1,
            Math.max(1, Math.round((pcm.length * 16000) / context.sampleRate)),
            16000,
          );
          const buffer = offline.createBuffer(1, pcm.length, context.sampleRate);
          buffer.getChannelData(0).set(pcm);
          const source = offline.createBufferSource();
          source.buffer = buffer;
          source.connect(offline.destination);
          source.start();
          const samples = (await offline.startRendering()).getChannelData(0);
          const bytes = new Uint8Array(44 + samples.length * 2);
          const view = new DataView(bytes.buffer);
          const str = (s: string, at: number) => bytes.set(new TextEncoder().encode(s), at);
          str('RIFF', 0);
          view.setUint32(4, bytes.length - 8, true);
          str('WAVEfmt ', 8);
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, 1, true);
          view.setUint32(24, 16000, true);
          view.setUint32(28, 32000, true);
          view.setUint16(32, 2, true);
          view.setUint16(34, 16, true);
          str('data', 36);
          view.setUint32(40, bytes.length - 44, true);
          for (let i = 0; i < samples.length; i++)
            view.setInt16(
              44 + i * 2,
              Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767),
              true,
            );
          signal.throwIfAborted();
          await client.call('meetily.transcribe', { id, start, language, bytes: base64(bytes) });
          changed();
        })
        .catch(reportFailure);
    };
    if (saveAudio) {
      recorder = new MediaRecorder(destination.stream, { mimeType: 'audio/webm;codecs=opus' });
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        writes = writes
          .then(async () => {
            const data = base64(new Uint8Array(await event.data.arrayBuffer()));
            signal.throwIfAborted();
            const result = await client.call<{ offset: number }>('meetily.audio.append', {
              id,
              offset: fileOffset,
              bytes: data,
            });
            fileOffset = result.offset;
          })
          .catch(reportFailure);
      };
      recorder.start(1000);
    }
    await context.resume();
    signal.throwIfAborted();
    let stopped: Promise<void> | undefined;
    return {
      pause() {
        paused = !paused;
        worklet!.port.postMessage(paused ? 'pause' : 'resume');
        if (recorder) {
          if (paused) recorder.pause();
          else recorder.resume();
        }
        return paused;
      },
      stop() {
        return (stopped ??= (async () => {
          for (const source of sources.splice(0)) source.disconnect();
          stopTracks();
          worklet!.port.postMessage('flush');
          const ended =
            recorder && recorder.state !== 'inactive'
              ? new Promise<void>((resolve) => {
                  recorderStopped = resolve;
                  recorder!.onstop = () => resolve();
                  recorder!.stop();
                })
              : Promise.resolve();
          await Promise.all([ended, flush]);
          signal.throwIfAborted();
          await context.close();
          await Promise.all([writes, recognition]);
          if (!signal.aborted) changed();
        })().finally(() => signal.removeEventListener('abort', dispose)));
      },
    };
  } catch (error) {
    signal.removeEventListener('abort', dispose);
    // A device prompt can resolve after the meeting was closed.
    if (signal.aborted) stopTracks();
    else dispose();
    throw error;
  }
}
