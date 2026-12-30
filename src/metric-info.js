import { MIN_RANGE } from "./metrics.js";

// One description per headline metric, shared by the spider chart, the results list and
// the guided walkthrough, so the three can never disagree about a number or its meaning.
//
// `closeness` (0..1) only decides how far out a point is drawn. The divisors are display
// choices, not calibrated grades (DOCUMENTATION.md §8). It is null when the metric could
// not be measured, which must never be drawn as a zero.
//
// A line break in any text starts a new paragraph. In `short`, which is the tooltip, a blank
// line starts the notes (tooltip.js).
//
// `clickHelps` marks what a metronome noticeably steadies. Runs played with it are left out of
// that metric's history, or switching it on would look like improvement (§8).

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const has = (x) => x !== null && x !== undefined;
const pct = (x, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const other = (hand) => (hand === "left" ? "right" : "left");

export function noteLengthMs(run) {
  return 60000 / (run.config.bpm * run.config.notesPerBeat);
}

// Lowest percentage for "On track" and for "Getting there". Guesses until calibrated (§8).
const CUTS = [71, 41];
const ACCURACY_CUTS = [95, 85]; // 71% would call 17 bad notes in 58 "On track"

export function level({ closeness, cuts = CUTS }) {
  if (!has(closeness)) return { key: "na", text: "Not measured" };
  const p = Math.round(closeness * 100);
  if (p >= cuts[0]) return { key: "g", text: "On track" };
  if (p >= cuts[1]) return { key: "a", text: "Getting there" };
  return { key: "r", text: "Needs work" };
}

export function describeMetrics(run) {
  const m = run.metrics;
  const T = noteLengthMs(run);
  const ms = (fraction) => `${Math.round(Math.abs(fraction) * T)} ms`;
  const out = [];
  const add = (metric) =>
    out.push({
      ...metric,
      closeness: has(metric.closeness) ? clamp01(metric.closeness) : null,
      short: metric.clickHelps && run.config.metronome
        ? `${metric.short}\n\nThe metronome was on, so this shows how you played with the click's help.\nThis run doesn't count towards your habits or progress for this.`
        : metric.short,
    });

  const c = m.correctness;
  add({
    key: "accuracy", label: "Note accuracy", axis: "Accuracy",
    value: pct(c.accuracy), closeness: c.accuracy, cuts: ACCURACY_CUTS,
    short: "How many notes were the right ones.\nWrong, extra and missed notes all count against it.",
    what: "Did you press the right keys? Wrong notes, extra notes and missed notes all bring this down.",
    yours: `${c.M} right, ${c.S} wrong, ${c.I} extra and ${c.D} missed, counting both hands. 100% means every note was there and nothing else was.`,
    tip: "If this is low, sort it out first. Slow down until the notes are secure, then build the speed back up.",
  });

  const t = m.timing;
  add({
    key: "evenness", label: "Timing evenness", axis: "Evenness", clickHelps: true,
    value: t ? `${pct(t.jitter, 1)} of a note` : null, closeness: t ? 1 - t.jitter / 0.2 : null,
    short: "How regularly your notes were spaced, judged against your own pace.\nSmaller is steadier.",
    what: "Were your notes spaced regularly, like a ticking clock? This is judged against your own pace, so playing slower than the tempo you set doesn't count against you here. Neither does slowing down or speeding up gradually, which shows up as drift in the hand-by-hand section.",
    yours: t && `The spacing between your notes typically strayed by about ${ms(t.jitter)}, which is ${pct(t.jitter, 1)} of one note's length (${Math.round(T)} ms at your tempo). 0% would be perfectly regular.`,
    tip: "Look at the Timing row in the note-by-note section to see where the spacing slipped.",
  });

  const onTempo = t && Math.abs(t.offset) < 0.0005;
  add({
    key: "tempo", label: "Tempo", axis: "Tempo", clickHelps: true,
    value: t ? (onTempo ? "On tempo" : `${pct(Math.abs(t.offset), 1)} ${t.offset > 0 ? "slow" : "fast"}`) : null,
    closeness: t ? 1 - Math.abs(t.offset) / 0.2 : null,
    short: "How your average speed compared with the tempo you set.\nCloser to it is better.",
    what: "Was your average speed the one you set? This is separate from evenness: you can play perfectly evenly and still be too slow or too fast.",
    yours: t && (onTempo
      ? `Your average pace matched ${run.config.bpm} BPM.`
      : `On average, each note took ${pct(Math.abs(t.offset), 1)} ${t.offset > 0 ? "longer" : "less time"} than ${run.config.bpm} BPM calls for.`),
    tip: run.config.metronome
      ? "Listen to a few clicks before you start, then stay with them all the way through."
      : "Turn on the metronome before your next run to hear the target speed.",
  });

  const s = m.sync;
  const early = s && (s.bias < 0 ? "left" : "right");
  add({
    key: "sync", label: "Hand sync", axis: "Hand sync",
    value: s ? `${s.error.toFixed(1)} ms apart` : null, closeness: s ? 1 - s.error / 50 : null,
    short: "How far apart your hands landed on notes that should sound together.\n0 ms is exactly together.",
    what: "Did both hands land together? Small gaps are hard to hear as two separate notes, but they can make a scale sound smeared.",
    yours: s && `Your hands were typically ${s.error.toFixed(1)} ms apart. ${Math.abs(s.bias) < 0.5
      ? "Neither hand was ahead on average."
      : `Averaged over the run, your ${early} hand came first by ${Math.abs(s.bias).toFixed(1)} ms.`} 0 ms is exactly together.`,
    tip: "Play slowly and listen for the two notes to become one sound.",
  });

  const dyn = ["R", "L"].filter((h) => m.dynamics[h]);
  const scores = dyn.map((h) => m.dynamics[h].score).filter(has);
  const dynamics = scores.length ? scores.reduce((sum, x) => sum + x, 0) / scores.length : null;
  add({
    key: "dynamics", label: "Dynamics", axis: "Dynamics",
    value: has(dynamics) ? pct(dynamics) : null, closeness: dynamics,
    short: "Whether you grew louder to the top note and softer coming back.\nThe change also has to be big enough to hear.",
    what: "Did you start soft, grow evenly to the top note, and fade evenly back down? Your piano reports how fast each key was struck, and the app uses that as a stand-in for loudness.",
    yours: has(dynamics) && `You scored ${pct(dynamics)}. The way up and the way down count equally, and each is scored on how steadily your loudness moved in the right direction and whether it changed by at least ${MIN_RANGE}. Playing everything at one level scores 0%.\nFrom softest to loudest you covered ${dyn.map((h) => `${m.dynamics[h].range} (${h === "R" ? "right" : "left"} hand)`).join(" and ")}, on a scale that goes up to 127.`,
    tip: "Start softer than feels natural, so you have room to grow.",
  });

  const g = m.legato;
  const lean = (x) => (Math.abs(x) < 0.005 ? "no lean either way" : `${pct(Math.abs(x))} towards ${x > 0 ? "gaps" : "overlaps"}`);
  const avgAbs = g && ((g.absL ?? Math.abs(g.L)) + (g.absR ?? Math.abs(g.R))) / 2;
  add({
    key: "connection", label: "Note connection", axis: "Connection",
    value: g ? `${pct(avgAbs)} of a note off` : null, closeness: g ? 1 - avgAbs / 0.5 : null,
    short: "The typical gap or overlap between one note and the next.\n0% is perfect legato.",
    what: "Did each note flow into the next? Smooth playing, called legato, means letting go of one key just as the next goes down. Letting go early leaves a gap, and letting go late makes notes overlap.",
    yours: g && `Your typical gap or overlap was ${pct(avgAbs)} of one note's length, about ${ms(avgAbs)}. On balance: right hand ${lean(g.R)}, left hand ${lean(g.L)}.`,
    tip: "Gaps: hold each key a little longer. Overlaps: lift the old finger as the new one lands.",
  });

  const avgVar = g && (g.varL + g.varR) / 2;
  add({
    key: "consistency", label: "Connection consistency", axis: "Consistency", clickHelps: true,
    value: g ? `±${pct(avgVar)} of a note` : null, closeness: g ? 1 - avgVar / 0.3 : null,
    short: "Whether you join notes the same way every time.\nSmaller means every note is connected alike.",
    what: "Did you join your notes the same way each time, or did some run together while others were cut short?",
    yours: g && `Your joins typically varied by about ${pct(avgVar)} of a note, or ${ms(avgVar)}. Read this next to Note connection: notes that are all equally detached score well here without being legato.`,
    tip: "Pick one touch and keep it all the way up and down, especially where your hand changes position.",
  });

  const b = m.balance;
  const even = has(b) && Math.abs(b) < 0.5;
  const softer = has(b) && (b < 0 ? "left" : "right");
  add({
    key: "balance", label: "Hand balance", axis: "Balance",
    value: has(b) ? (even ? "Evenly matched" : `${softer === "left" ? "Left" : "Right"} softer by ${Math.abs(b).toFixed(0)}`) : null,
    closeness: has(b) ? 1 - Math.abs(b) / 30 : null,
    short: "The difference in average loudness between your hands.\n0 means evenly matched.",
    what: "Were both hands equally loud? This compares the average key-strike speed of each hand.",
    yours: has(b) && (even
      ? "Your hands were evenly matched on average."
      : `Your ${softer} hand was softer than your ${other(softer)} by ${Math.abs(b).toFixed(0)} on average, on a scale that goes up to 127.`),
    tip: "Play the softer hand alone and listen to it, then bring the other hand in underneath.",
  });

  return out;
}
