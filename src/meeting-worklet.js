// Batch near pauses for low-latency transcription. Runtime performs speech detection;
// the full mixed recording keeps silence and the original capture clock.
class MeetingAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = new Float32Array(Math.round(sampleRate * 30));
    this.length = 0;
    this.quietFrames = 0;
    this.heardSound = false;
    this.paused = false;
    this.closed = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'flush') {
        this.send();
        this.closed = true;
        this.port.postMessage('flushed');
      }
      if (data === 'pause') {
        this.send();
        this.paused = true;
      }
      if (data === 'resume') this.paused = false;
    };
  }
  send() {
    if (!this.length) return;
    const audio = this.frames.slice(0, this.length);
    this.port.postMessage(audio, [audio.buffer]);
    this.length = 0;
    this.quietFrames = 0;
    this.heardSound = false;
  }
  process(inputs) {
    if (this.closed) return false;
    const channel = inputs[0]?.[0];
    if (this.paused || !channel) return true;
    let at = 0;
    while (at < channel.length) {
      const count = Math.min(channel.length - at, this.frames.length - this.length);
      const frames = channel.subarray(at, at + count);
      this.frames.set(frames, this.length);
      let energy = 0;
      for (const sample of frames) energy += sample * sample;
      if (energy / count > 0.000025) {
        this.quietFrames = 0;
        this.heardSound = true;
      } else this.quietFrames += count;
      this.length += count;
      at += count;
      if (
        this.length === this.frames.length ||
        (this.heardSound && this.quietFrames >= sampleRate * 0.5)
      )
        this.send();
    }
    return true;
  }
}
registerProcessor('meeting-pcm', MeetingAudio);
