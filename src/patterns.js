// Finds habits: faults that repeat across recent runs, as opposed to one run's slips.
// See DOCUMENTATION.md §9. Pure: takes stored runs, returns plain objects.
import { analyzeRun, pitchName } from "./run.js";
import { MIN_RANGE } from "./metrics.js";
import { mean, stdev } from "./stats.js";

export const WINDOW = 10; // recent runs considered, so a habit you fix drops off the list
const LOOKBACK = 20; // how far back to look for them when some runs can't be used
export const MIN_RUNS = 3; // fewest runs before anything can be called a pattern
const MIN_RATE = 0.6; // share of those runs that must show it
const RATIO_CAP = 4; // stops one extreme metric crowding out everything else

// Single notes need stricter gates: with 29 positions, two hands and two directions there
// are over a hundred chances for something to look consistent by luck.
const NOTE_MIN_RUNS = 5;
const NOTE_MIN_RATE = 0.7;
const NOTE_MIN_T = 4; // mean must be this many standard errors from zero

// Faults a metronome noticeably steadies. Runs played with it say little about the
// player's own pulse, so these are judged only on runs without it.
const CLICK_HELPS = new Set(["evenness", "tempo", "drift", "consistency"]);
const usable = (family, r) => !(CLICK_HELPS.has(family) && r.config.metronome);

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const has = (x) => x !== null && x !== undefined && !Number.isNaN(x);
const pct = (x) => `${Math.round(Math.abs(x) * 100)}%`;
const HAND = { L: "left", R: "right" };

// Recomputes every run from its raw events, so runs saved by older versions count too.
// Runs abandoned less than halfway through say nothing about habits and are dropped.
export function analyzeHistory(history) {
  const out = [];
  for (const saved of history) {
    try {
      const run = analyzeRun(saved.config, saved.events.map((e) => ({ ...e })), saved.pedalDetected);
      if (saved.events.length < run.sequence.N) continue;
      out.push({ ...run, runId: saved.runId, timestamp: saved.timestamp });
    } catch {
      // a damaged entry shouldn't take the report down
    }
  }
  return out;
}

// Share of steps in one half of the scale where loudness moved the wrong way.
function wrongWay(run, hand, rising) {
  const d = run.metrics.dynamics[hand];
  if (!d) return null;
  const k = run.sequence.k;
  return d.reversals.filter((i) => (rising ? i < k : i >= k)).length / k;
}

// Each detector gives a value per run and the threshold at which it counts as a fault.
// Thresholds are those used for single-run findings (§9) where one exists.
// `tipWithClick`: used when the latest run already had the metronome on.
// `family`: only the strongest of a family is reported, so one fault can't fill the list.
function detectors() {
  const list = [
    {
      family: "accuracy", needsPairs: false, threshold: 0.015,
      value: (r) => 1 - r.metrics.correctness.accuracy,
      text: () => "Wrong, missed or extra notes keep turning up.",
      tip: "Slow down until you can play it cleanly several times in a row, then speed up a little at a time.",
    },
    {
      family: "evenness", threshold: 0.08,
      value: (r) => r.metrics.timing?.jitter,
      text: () => "Your notes are unevenly spaced.",
      amount: (v) => `typically off by ${pct(v)} of a note`,
      tip: "Practise with the metronome at a speed where every note feels easy.",
      tipWithClick: "Slow the metronome down until every note feels easy, then build the speed back up.",
    },
    {
      family: "sync", threshold: 15,
      value: (r) => r.metrics.sync?.error,
      text: () => "Your hands don't land together.",
      amount: (v) => `typically ${v.toFixed(0)} ms apart`,
      tip: "Play slowly and listen for the two notes to become one sound.",
    },
  ];
  for (const sign of [1, -1]) {
    list.push(
      {
        family: "tempo", threshold: 0.05,
        value: (r) => r.metrics.timing && sign * r.metrics.timing.offset,
        text: () => `You play ${sign > 0 ? "slower" : "faster"} than the tempo you set.`,
        amount: (v) => `typically by ${pct(v)}`,
        tip: "Turn on the metronome and let a few clicks go by before you start.",
        tipWithClick: "Once you're comfortable with the metronome, turn it off and try to keep the same speed.",
      },
      {
        family: "drift", threshold: 0.1,
        value: (r) => r.metrics.timing && sign * r.metrics.timing.drift,
        text: () => `You ${sign > 0 ? "slow down" : "speed up"} as the scale goes on.`,
        amount: (v) => `typically by ${pct(v)} from start to finish`,
        tip: "Turn on the metronome for the whole scale and check you're still with it at the end.",
        tipWithClick: "Check you're still with the metronome at the end, then try to hold that speed without it.",
      }
    );
  }
  for (const hand of ["L", "R"]) {
    const other = hand === "L" ? "R" : "L";
    const sign = hand === "L" ? 1 : -1;
    list.push(
      {
        family: "sync", threshold: 5,
        value: (r) => r.metrics.sync && -sign * r.metrics.sync.bias,
        text: () => `Your ${HAND[hand]} hand lands before your ${HAND[other]}.`,
        amount: (v) => `typically by ${v.toFixed(0)} ms`,
        tip: "Play slowly and listen for the two notes to become one sound.",
      },
      {
        family: "drift", threshold: 0.1,
        value: (r) => { const d = r.metrics.timingPerHand?.driftDifference; return has(d) ? sign * d : null; },
        text: () => `Your ${HAND[hand]} hand loses speed compared with your ${HAND[other]}.`,
        tip: `Practise your ${HAND[hand]} hand alone with the metronome, then put the hands back together.`,
      },
      {
        family: "balance", threshold: 10,
        value: (r) => has(r.metrics.balance) ? -sign * r.metrics.balance : null,
        text: () => `Your ${HAND[hand]} hand is softer than your ${HAND[other]}.`,
        amount: (v) => `typically by ${v.toFixed(0)} out of 127`,
        tip: `Play your ${HAND[hand]} hand alone, a little louder than feels normal, then add the other hand underneath.`,
      },
      {
        family: "dynamics", byHand: hand, id: "range", threshold: 1,
        value: (r) => r.metrics.dynamics[hand] && MIN_RANGE / Math.max(r.metrics.dynamics[hand].range, 1),
        text: (hands) => `There isn't much difference between soft and loud in ${hands}.`,
        tip: "Start softer than feels natural, so you have room to grow.",
      },
      ...[true, false].map((rising) => ({
        family: "dynamics", byHand: hand, id: rising ? "rise" : "fall", threshold: 1 / 3,
        value: (r) => wrongWay(r, hand, rising),
        text: (hands) => rising
          ? `Your build-up to the top note is bumpy in ${hands}.`
          : `Your fade back down is bumpy in ${hands}.`,
        amount: (v) => `about ${pct(v)} of steps go the wrong way`,
        tip: rising
          ? "Go up slowly, making each note just a touch louder than the last."
          : "Come down slowly, making each note just a touch softer than the last.",
      })),
      {
        family: "connection", byHand: hand, id: "gaps", needsNoPedal: true, threshold: 0.3,
        value: (r) => r.metrics.legato?.[hand],
        text: (hands) => `Your notes are cut short instead of joined up in ${hands}.`,
        amount: (v) => `typical gap ${pct(v)} of a note`,
        tip: "Hold each key until the next one goes down.",
      },
      {
        family: "connection", byHand: hand, id: "overlaps", needsNoPedal: true, threshold: 0.2,
        value: (r) => r.metrics.legato && -r.metrics.legato[hand],
        text: (hands) => `Your notes run into each other in ${hands}.`,
        amount: (v) => `typical overlap ${pct(v)} of a note`,
        tip: "Lift the old finger as the new one lands.",
      },
      {
        family: "consistency", byHand: hand, id: "uneven-joins", needsNoPedal: true, threshold: 0.15,
        value: (r) => r.metrics.legato?.[hand === "L" ? "varL" : "varR"],
        text: (hands) => `Some notes run together while others are cut short in ${hands}.`,
        tip: "Pick one touch and keep it all the way up and down.",
      }
    );
  }
  return list;
}

const describeRuns = (family, runs) =>
  CLICK_HELPS.has(family) && runs.some((r) => r.config.metronome) ? "recent runs without the metronome" : "recent runs";

function evaluate(d, runs) {
  const values = runs
    .filter((r) => usable(d.family, r) && (d.needsPairs === false || !r.handMismatch) && !(d.needsNoPedal && r.pedalDetected))
    .slice(-WINDOW)
    .map(d.value)
    .filter(has);
  const hits = values.filter((v) => v >= d.threshold);
  if (hits.length < MIN_RUNS || hits.length / values.length < MIN_RATE) return null;
  const typical = median(hits);
  return {
    ...d, hits: hits.length, of: values.length, typical,
    score: (hits.length / values.length) * Math.min(typical / d.threshold, RATIO_CAP),
  };
}

// How far each note stands out from the two notes either side of it. Comparing with
// neighbours rather than with zero means a bulging crescendo, where a whole stretch sits
// high, isn't mistaken for a string of heavy notes. The median ignores one odd neighbour.
export function standOut(residuals) {
  return residuals.map((x, i) => {
    const near = [i - 2, i - 1, i + 1, i + 2].filter((j) => j >= 0 && j < residuals.length);
    return x - median(near.map((j) => residuals[j]));
  });
}

// `skip`: note indices that can't be judged fairly.
export function consistentNotes(runsOfResiduals, threshold, skip = []) {
  const n = runsOfResiduals.length;
  if (n < NOTE_MIN_RUNS) return [];
  const contrasts = runsOfResiduals.map(standOut);
  const length = contrasts[0].length;
  const spreadAt = (i) => stdev(contrasts.map((c) => c[i])) * Math.sqrt(n / (n - 1));
  // Five runs are too few to know one note's spread: by luck some look far steadier than
  // they are, and then pass as habits. So no note is trusted to be steadier than typical.
  const typicalSpread = Math.sqrt(mean(contrasts[0].map((_, i) => spreadAt(i) ** 2)));
  const found = [];
  // The two notes at each end have neighbours on one side only, so any curve in the run
  // makes them stand out.
  for (let i = 2; i < length - 2; i++) {
    if (skip.includes(i)) continue;
    const xs = contrasts.map((c) => c[i]);
    const avg = mean(xs);
    const hits = xs.filter((x) => Math.sign(x) === Math.sign(avg) && Math.abs(x) >= threshold).length;
    const standardError = Math.max(spreadAt(i), typicalSpread) / Math.sqrt(n);
    if (Math.abs(avg) < threshold || hits / n < NOTE_MIN_RATE || Math.abs(avg) < NOTE_MIN_T * standardError) continue;
    found.push({ i, avg, hits, of: n });
  }
  return found;
}

function notePatterns(runs, config) {
  const same = runs
    .filter((r) => !r.handMismatch && r.config.octaves === config.octaves && r.config.root === config.root && r.config.mode === config.mode)
    .filter((r) => r._detail.R.length === r.sequence.N);
  if (same.length < NOTE_MIN_RUNS) return [];
  const { expected } = same[same.length - 1]._detail;
  const k = expected.k;
  const place = (i, hand) =>
    `${pitchName(expected[hand === "L" ? "LH" : "RH"][i])}${i === k ? " at the top" : i < k ? " going up" : " coming down"}`;

  const kinds = [];
  for (const hand of ["L", "R"]) {
    kinds.push({
      family: "touch", threshold: 8, hand,
      skip: [k], // the crescendo turns here, so the top note differs from both sides by design
      residuals: (r) => r._detail[hand].map((e, i) => e.velocity - r._detail[`dynamics${hand}`].idealVelocities[i]),
      text: (up, where) => `Your ${HAND[hand]} hand lands too ${up ? "hard" : "softly"} on ${where}.`,
      amount: (v) => `about ${Math.abs(v).toFixed(0)} ${v > 0 ? "louder" : "softer"} than the notes around it, out of 127`,
      tip: "Stop on that note, play it at the same weight as its neighbours, then put it back into the scale.",
    });
  }
  kinds.push(
    {
      family: "evenness", threshold: 0.08, hand: "R",
      residuals: (r) => r._detail.timing.residuals.map((x) => x / r._detail.T),
      text: (up, where) => (up ? `You hesitate after ${where}.` : `You rush on from ${where}.`),
      amount: (v) => `the gap is about ${pct(v)} of a note too ${v > 0 ? "long" : "short"}`,
      tip: "Loop the few notes around that spot slowly until the join feels like any other.",
    },
    {
      family: "sync", threshold: 10, hand: "R",
      residuals: (r) => r._detail.paired.map((p) => p.L.onset - p.R.onset),
      text: (up, where) => `Your left hand comes in ${up ? "late" : "early"} at ${where}.`,
      amount: (v) => `about ${Math.abs(v).toFixed(0)} ms off compared with the notes around it`,
      tip: "Loop the few notes around that spot slowly, listening for one sound.",
    }
  );

  const out = [];
  for (const kind of kinds) {
    const judged = same.filter((r) => usable(kind.family, r)).slice(-WINDOW);
    const all = consistentNotes(judged.map(kind.residuals), kind.threshold, kind.skip);
    for (const up of [true, false]) {
      const notes = all.filter((f) => f.avg > 0 === up).sort((a, b) => Math.abs(b.avg) - Math.abs(a.avg)).slice(0, 3);
      if (!notes.length) continue;
      const top = notes[0];
      const names = notes.slice().sort((a, b) => a.i - b.i).map((f) => place(f.i, kind.hand));
      const where = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
      out.push({
        family: kind.family, notes: notes.map((f) => f.i),
        text: kind.text(up, where),
        evidence: `${notes.length > 1 ? "Clearest one seen" : "Seen"} in ${top.hits} of ${top.of} ${describeRuns(kind.family, runs)}, ${kind.amount(top.avg)}.`,
        tip: kind.tip,
        score: (top.hits / top.of) * Math.min(Math.abs(top.avg) / kind.threshold, RATIO_CAP),
      });
    }
  }
  return out;
}

// `runs` from analyzeHistory, oldest first. Returns the top three habits and how many
// runs stood behind them.
export function findPatterns(allRuns) {
  const runs = allRuns.slice(-LOOKBACK);
  const recent = runs.slice(-WINDOW);
  const result = {
    patterns: [],
    runs: runs.length,
    leftOut: recent.filter((r) => r.handMismatch).length,
    withClick: recent.filter((r) => r.config.metronome).length,
  };
  if (runs.length < MIN_RUNS) return result;
  const clickOn = runs[runs.length - 1].config.metronome;

  const passed = detectors().map((d) => evaluate(d, runs)).filter(Boolean);
  const candidates = notePatterns(runs, runs[runs.length - 1].config);
  for (const p of passed) {
    const seen = describeRuns(p.family, runs);
    const twin = p.byHand && passed.find((q) => q.id === p.id && q.byHand && q.byHand !== p.byHand);
    if (twin && p.byHand === "R") continue; // reported once, from the left-hand entry
    const amount = p.amount ? `, ${p.amount(twin ? (p.typical + twin.typical) / 2 : p.typical)}` : "";
    candidates.push({
      family: p.family,
      text: p.text(twin ? "both hands" : `your ${HAND[p.byHand]} hand`),
      evidence: twin
        ? `Left hand in ${p.hits} of ${p.of} ${seen}, right hand in ${twin.hits} of ${twin.of}${amount}.`
        : `Seen in ${p.hits} of ${p.of} ${seen}${amount}.`,
      tip: (clickOn && p.tipWithClick) || p.tip,
      score: Math.max(p.score, twin ? twin.score : 0),
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const families = new Set();
  result.patterns = candidates
    .filter((c) => !families.has(c.family) && families.add(c.family))
    .slice(0, 3)
    .map(({ text, evidence, tip, family, score }) => ({ text, evidence, tip, family, score }));
  return result;
}
