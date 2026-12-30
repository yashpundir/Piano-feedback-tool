// Plays what the player plays, for keyboards with no speakers of their own.
// Sound only: scoring uses the MIDI timestamps, so nothing here can change a result.
// The samples are described in samples/README.md.

const NOTES = [24, 30, 36, 39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84, 90, 96, 102, 108];
const LAYERS = [["soft", 50], ["medium", 80], ["loud", 127]]; // name, hardest velocity it covers
const HEADROOM = 0.45; // several loud notes at once must not distort
const RELEASE_S = 0.07; // how quickly a note dies away once its key is up
const MAX_VOICES = 48;

export function sampleFor(pitch, velocity) {
  const note = NOTES.reduce((best, n) => (Math.abs(n - pitch) < Math.abs(best - pitch) ? n : best));
  const layer = LAYERS.find(([, hardest]) => velocity <= hardest)[0];
  return { name: `${note}-${layer}`, rate: 2 ** ((pitch - note) / 12) };
}

// Heard loudness grows roughly with amplitude^0.6, so this power makes equal steps in
// velocity sound like equal steps in loudness: a crescendo that scores as even sounds even.
export const gainFor = (velocity) => (velocity / 127) ** (1 / 0.6);

export class Piano {
  constructor() {
    this.on = false;
    this.ctx = null;
    this.volume = 0.7;
    this._buffers = null;
    this._loading = null;
    this._voices = new Set();
    this._pedal = false;
  }

  // Must be called from a user gesture, or the browser keeps the audio suspended.
  // Resolves once every sample is ready; rejects if any can't be loaded.
  async enable() {
    this.on = true;
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this._out = this.ctx.createGain();
      this._out.connect(this.ctx.destination);
      this.setVolume(this.volume);
    }
    this.ctx.resume();
    this._loading ??= this._load();
    try {
      this._buffers = await this._loading;
    } catch (err) {
      this._loading = null; // so switching it on again retries
      this.on = false;
      throw err;
    }
  }

  disable() {
    this.on = false;
    this.silence();
    this.ctx?.suspend();
  }

  setVolume(volume) {
    this.volume = volume;
    if (this._out) this._out.gain.value = volume ** 2 * HEADROOM;
  }

  // Takes the recorder's raw messages. Ignored until switched on and loaded.
  handle({ type, pitch, velocity, value }) {
    if (!this.on || !this._buffers) return;
    if (type === "on") this._start(pitch, velocity);
    else if (type === "off") this._keyUp(pitch);
    else if (type === "pedal") this._setPedal(value > 63);
  }

  silence() {
    this._pedal = false;
    this._voices.forEach((v) => this._release(v));
  }

  async _load() {
    const names = NOTES.flatMap((n) => LAYERS.map(([layer]) => `${n}-${layer}`));
    const entries = await Promise.all(names.map(async (name) => {
      const res = await fetch(new URL(`../samples/piano/${name}.ogg`, import.meta.url));
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return [name, await this.ctx.decodeAudioData(await res.arrayBuffer())];
    }));
    return new Map(entries);
  }

  _start(pitch, velocity) {
    // A string can only sound once: striking it again replaces what was ringing.
    this._voices.forEach((v) => v.pitch === pitch && this._release(v));
    if (this._voices.size >= MAX_VOICES) this._release(this._voices.values().next().value);
    const { name, rate } = sampleFor(pitch, velocity);
    const source = this.ctx.createBufferSource();
    source.buffer = this._buffers.get(name);
    source.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = gainFor(velocity);
    source.connect(gain).connect(this._out);
    const voice = { pitch, source, gain, held: true };
    source.onended = () => this._voices.delete(voice);
    source.start();
    this._voices.add(voice);
  }

  _keyUp(pitch) {
    this._voices.forEach((v) => {
      if (v.pitch !== pitch) return;
      v.held = false;
      if (!this._pedal) this._release(v);
    });
  }

  _setPedal(down) {
    this._pedal = down;
    if (!down) this._voices.forEach((v) => !v.held && this._release(v));
  }

  _release(voice) {
    this._voices.delete(voice);
    const now = this.ctx.currentTime;
    voice.gain.gain.setTargetAtTime(0, now, RELEASE_S);
    voice.source.stop(now + RELEASE_S * 8);
  }
}
