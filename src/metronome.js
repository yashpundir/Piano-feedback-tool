// Audible click at the player's target tempo, one click per beat, accented every fourth.
//
// Clicks are scheduled on the audio clock a little ahead of time; the JS timer only tops
// up the queue. Playing each click straight from a timer would wobble by several ms,
// which is the size of the faults this app measures.

const LOOKAHEAD_S = 0.15;
const TICK_MS = 25;
export const BEATS_PER_BAR = 4;

// Which beats fall due before `until`, given the next unscheduled beat. Beats already in
// the past (a throttled background tab) are skipped without shifting the grid.
export function dueBeats(startTime, nextBeat, bpm, now, until) {
  const spb = 60 / bpm;
  let beat = Math.max(nextBeat, Math.ceil((now - startTime) / spb - 1e-9));
  const beats = [];
  while (startTime + beat * spb < until) {
    beats.push({ beat, time: startTime + beat * spb, accent: beat % BEATS_PER_BAR === 0 });
    beat++;
  }
  return { beats, nextBeat: beat };
}

export class Metronome {
  constructor() {
    this.ctx = null;
    this.timer = null;
    this.onBeat = null; // (beatInBar) => void, roughly when the click sounds
    this._live = new Set();
    this._timeouts = new Set();
  }

  // Must be called from a user gesture, or the browser keeps the audio suspended.
  start(bpm) {
    this.stop();
    this.ctx = this.ctx || new AudioContext();
    this.ctx.resume();
    const startTime = this.ctx.currentTime + 0.3;
    let nextBeat = 0;
    const tick = () => {
      const now = this.ctx.currentTime;
      const due = dueBeats(startTime, nextBeat, bpm, now, now + LOOKAHEAD_S);
      nextBeat = due.nextBeat;
      due.beats.forEach((b) => this._schedule(b, now));
    };
    tick();
    this.timer = setInterval(tick, TICK_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this._timeouts.forEach(clearTimeout);
    this._timeouts.clear();
    this._live.forEach((osc) => osc.stop());
    this._live.clear();
  }

  _schedule({ beat, time, accent }, now) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = accent ? 1500 : 1000;
    gain.gain.setValueAtTime(accent ? 0.5 : 0.3, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(time);
    osc.stop(time + 0.06);
    this._live.add(osc);
    osc.onended = () => this._live.delete(osc);

    const id = setTimeout(() => {
      this._timeouts.delete(id);
      if (this.onBeat) this.onBeat(beat % BEATS_PER_BAR);
    }, (time - now) * 1000);
    this._timeouts.add(id);
  }
}
