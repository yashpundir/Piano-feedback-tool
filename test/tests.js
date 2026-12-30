import { test, assert, assertEqual, assertClose, assertDeepEqual } from "./assert.js";
import { generateSequence, generateFingering, deriveCrossings } from "../src/scale.js";
import { analyzeRun } from "../src/run.js";
import { linreg } from "../src/stats.js";
import { idealRamp, alignGreedy, computeDynamics } from "../src/metrics.js";
import { generateFindings } from "../src/findings.js";
import {
  renderSubmetrics,
  renderPerHandTiming,
  renderNoteStrip,
  renderFindings,
  renderFlags,
  renderPatterns,
  renderRunFacts,
} from "../src/ui.js";
import { renderRadar, renderVelocityChart, renderProgress, trend } from "../src/charts.js";
import { analyzeHistory, findPatterns, consistentNotes, MIN_RUNS } from "../src/patterns.js";
import { describeMetrics, level } from "../src/metric-info.js";
import { buildSteps } from "../src/guide.js";
import { showTip, hideTip } from "../src/tooltip.js";
import { dueBeats } from "../src/metronome.js";
import { Recorder } from "../src/midi.js";
import { Piano, sampleFor, gainFor } from "../src/piano.js";

// ---------------------------------------------------------------------------
// Scale generation (§3 / DOCUMENTATION.md §3)
// ---------------------------------------------------------------------------

test("sequence generation: note count and peak index for 2 octaves", () => {
  const seq = generateSequence({ octaves: 2 });
  assertEqual(seq.N, 29, "N = 14n+1");
  assertEqual(seq.k, 14, "k = 7n");
  assertEqual(seq.RH.length, 29);
  assertEqual(seq.LH.length, 29);
});

test("sequence generation: top note is struck once, not twice", () => {
  const seq = generateSequence({ octaves: 2 });
  // index k is the top note; it should not repeat at k+1
  assert(seq.RH[seq.k] !== seq.RH[seq.k + 1], "top note repeated ascending into descending");
  assertEqual(seq.RH[seq.k], seq.RH[0] + 24, "top note is two octaves above root");
});

test("sequence generation: descending is the mirror of ascending", () => {
  const seq = generateSequence({ octaves: 2 });
  // note 1 step below the peak, ascending vs descending, should match
  assertEqual(seq.RH[seq.k - 1], seq.RH[seq.k + 1], "descending doesn't mirror ascending");
});

test("sequence generation: left hand is right hand minus the hand interval", () => {
  const seq = generateSequence({ octaves: 2, handInterval: 12 });
  for (let i = 0; i < seq.N; i++) {
    assertEqual(seq.LH[i], seq.RH[i] - 12, `note ${i}`);
  }
});

// ---------------------------------------------------------------------------
// Fingering and thumb crossings (§3)
//
// NOTE: this data is DORMANT — no metric uses it (see the banner in src/scale.js).
// These tests are kept because the tables are still correct and will be reused as an
// explanation layer later; they protect the data, not any live behaviour. Do not take
// their presence as licence to wire fingering back into the analysis path.
// ---------------------------------------------------------------------------

test("fingering: RH crossings for 1 octave are the thumb-under (asc) and 3rd-over (desc)", () => {
  const fingerRH = generateFingering({ octaves: 1, hand: "RH" });
  const crossings = deriveCrossings(fingerRH);
  assertEqual(crossings.length, 2);
  assertEqual(crossings[0], 3, "ascending thumb crossing at F");
  assertEqual(crossings[1], 12, "descending crossing mirrors the ascending one");
});

test("fingering: LH and RH cross at different indices (they must be computed per hand)", () => {
  const crossRH = deriveCrossings(generateFingering({ octaves: 1, hand: "RH" }));
  const crossLH = deriveCrossings(generateFingering({ octaves: 1, hand: "LH" }));
  assert(JSON.stringify(crossRH) !== JSON.stringify(crossLH), "hands should not cross at the same notes");
});

test("fingering: RH 2 octaves ascending puts the thumb on the octave join, not finger 5", () => {
  // The bug this guards: tiling a one-octave array [1,2,3,1,2,3,4,5] leaves 5 on the
  // joining C5 instead of the thumb. That note IS a thumb crossing, so the old version
  // silently hid a real crossing from the analysis.
  const asc = generateFingering({ octaves: 2, hand: "RH" }).slice(0, 15);
  assertDeepEqual(asc, [1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5]);
  assertEqual(asc[7], 1, "the octave join must be the thumb");
});

test("fingering: LH 2 octaves ascending uses 5 only on the lowest note", () => {
  const asc = generateFingering({ octaves: 2, hand: "LH" }).slice(0, 15);
  assertDeepEqual(asc, [5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1]);
  assertEqual(asc.slice(1).includes(5), false, "5 should appear only on the first note");
});

test("fingering: 2-octave crossings include the octave joins", () => {
  const crossRH = deriveCrossings(generateFingering({ octaves: 2, hand: "RH" }));
  const crossLH = deriveCrossings(generateFingering({ octaves: 2, hand: "LH" }));
  assertDeepEqual(crossRH, [3, 7, 10, 19, 22, 26], "RH: thumb under at F4, C5, F5 then mirrored");
  assertDeepEqual(crossLH, [5, 8, 12, 17, 21, 24]);
  assert(crossRH.includes(7), "C5 (the octave join) must be detected as a crossing");
});

// ---------------------------------------------------------------------------
// Pure math helpers (§7.1, §7.3)
// ---------------------------------------------------------------------------

test("linreg: recovers a known slope and intercept exactly", () => {
  const a = 10;
  const b = 0.5;
  const y = Array.from({ length: 20 }, (_, i) => a + b * i);
  const fit = linreg(y);
  assertClose(fit.a, a, 1e-9);
  assertClose(fit.b, b, 1e-9);
  assert(fit.residuals.every((r) => Math.abs(r) < 1e-9), "a perfect line should have ~0 residuals");
});

test("idealRamp: rises to exactly 1 at the peak and falls back to 0 at the end", () => {
  const u = idealRamp(29, 14);
  assertEqual(u.length, 29);
  assertClose(u[0], 0, 1e-9, "starts at 0");
  assertClose(u[14], 1, 1e-9, "peaks at 1");
  assertClose(u[28], 0, 1e-9, "ends at 0");
});

// ---------------------------------------------------------------------------
// Note-correctness alignment (§7.2) — the "one wrong note shouldn't tank the score" guarantee
// ---------------------------------------------------------------------------

test("alignGreedy: exact match scores 100%", () => {
  const r = alignGreedy([60, 62, 64], [60, 62, 64]);
  assertEqual(r.M, 3);
  assertEqual(r.S + r.I + r.D, 0);
});

test("alignGreedy: one inserted note is an insertion, not a cascade of substitutions", () => {
  // this is the exact failure mode §4.2 warns about: index-by-index comparison would
  // score every note after the insertion as wrong.
  const r = alignGreedy([60, 62, 64], [60, 61, 62, 64]);
  assertEqual(r.M, 3, "the three real notes should still match");
  assertEqual(r.I, 1);
  assertEqual(r.S, 0, "must not be reported as substitutions");
});

test("alignGreedy: one missed note is a deletion", () => {
  const r = alignGreedy([60, 62, 64, 65], [60, 64, 65]);
  assertEqual(r.M, 3);
  assertEqual(r.D, 1);
  assertEqual(r.S, 0);
});

test("alignGreedy: one wrong note is a substitution", () => {
  const r = alignGreedy([60, 62, 64], [60, 63, 64]);
  assertEqual(r.M, 2);
  assertEqual(r.S, 1);
  assertEqual(r.I, 0);
  assertEqual(r.D, 0);
});

// ---------------------------------------------------------------------------
// Full pipeline via analyzeRun — synthetic MIDI events in, metrics object out.
// See DOCUMENTATION.md §16 for how these numbers were derived by hand.
// ---------------------------------------------------------------------------

function buildCleanRunEvents(config, expected, syncOffsetMs = 3, balanceOffset = 5) {
  const T = 60000 / (config.bpm * config.notesPerBeat);
  const events = [];
  for (let i = 0; i < expected.N; i++) {
    const onsetBase = i * T;
    const u = i <= expected.k ? i / expected.k : (expected.N - 1 - i) / (expected.N - 1 - expected.k);
    const vel = Math.round(40 + u * 60);
    events.push({ pitch: expected.RH[i], velocity: vel, onset: onsetBase, offset: onsetBase + T * 0.9 });
    events.push({
      pitch: expected.LH[i],
      velocity: vel - balanceOffset,
      onset: onsetBase + syncOffsetMs,
      offset: onsetBase + syncOffsetMs + T * 0.9,
    });
  }
  return { events, T };
}

const CONFIG = { root: "C", mode: "major", octaves: 2, bpm: 80, notesPerBeat: 2, handInterval: 12, metronome: false };

test("analyzeRun: a clean, correct run scores as clean across every metric", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);

  assertEqual(run.handMismatch, false);
  assertClose(run.metrics.correctness.accuracy, 1, 1e-9);
  assertClose(run.metrics.timing.offset, 0, 1e-6);
  assertClose(run.metrics.timing.drift, 0, 1e-6);
  assertClose(run.metrics.timing.jitter, 0, 1e-6);
  assertClose(run.metrics.sync.bias, 3, 0.5, "L onsets were 3ms after R");
  assertClose(run.metrics.dynamics.R.score, 1, 0.05);
  assertClose(run.metrics.dynamics.R.range, 60, 0.1);
  assertClose(run.metrics.balance, -5, 0.1, "L was 5 velocity units quieter");
});

test("analyzeRun: hand-pitch-range overlap does not break separation (the §6 regression)", () => {
  // At this config the left hand climbs to MIDI 72 while the right hand starts at 60 —
  // their ranges overlap by a full octave. A fixed pitch-threshold split (the literal
  // §3 algorithm) misclassifies every LH note at or above the threshold. This test
  // exists specifically to catch a regression back to that approach: if someone
  // "simplifies" splitHandsByOnset back to splitHands, this drops from 1.0 to ~0.72.
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);
  assertClose(run.metrics.correctness.accuracy, 1, 1e-9, "hand overlap should not cause misclassification");
});

test("analyzeRun: an inserted wrong note is counted as an insertion, full run still scores near 1", () => {
  const expected = generateSequence(CONFIG);
  const { events, T } = buildCleanRunEvents(CONFIG, expected);
  const withExtra = events.slice();
  withExtra.push({ pitch: expected.RH[5] + 1, velocity: 50, onset: 5 * T + T / 2, offset: 5 * T + T / 2 + 50 });
  withExtra.sort((a, b) => a.onset - b.onset);

  const run = analyzeRun(CONFIG, withExtra, false);
  assert(run.metrics.correctness.I >= 1, "extra note should be an insertion");
  assert(run.metrics.correctness.accuracy > 0.9, "one wrong note shouldn't tank the whole score");
});

test("analyzeRun: mismatched hand note-counts flags the run and skips timing/sync, not dynamics", () => {
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  for (let i = 0; i < expected.N; i++) {
    const onsetBase = i * T;
    events.push({ pitch: expected.LH[i], velocity: 60, onset: onsetBase + 3, offset: onsetBase + 3 + T * 0.9 });
    if (i < expected.N - 3) {
      events.push({ pitch: expected.RH[i], velocity: 60, onset: onsetBase, offset: onsetBase + T * 0.9 });
    }
  }
  const run = analyzeRun(CONFIG, events, false);
  assertEqual(run.handMismatch, true);
  assertEqual(run.metrics.timing, null);
  assertEqual(run.metrics.sync, null);
  assert(run.metrics.dynamics.L !== null, "dynamics should still be computed per-hand on a mismatched run");
});

test("analyzeRun: per-hand timing is computed for both hands on a clean run", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);
  const ph = run.metrics.timingPerHand;
  assert(ph !== null, "per-hand timing should exist");
  assertClose(ph.L.jitter, 0, 1e-6, "LH played exactly on time");
  assertClose(ph.R.jitter, 0, 1e-6, "RH played exactly on time");
  assertClose(ph.driftDifference, 0, 1e-6, "neither hand drifts relative to the other");
});

test("analyzeRun: per-hand timing catches one hand slowing relative to the other", () => {
  // The §7.1 gap this was added to close: LH decelerates while RH holds steady.
  // Paired timing sees only half the drift and blames hand sync; per-hand timing
  // names the hand.
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  let lhClock = 0;
  for (let i = 0; i < expected.N; i++) {
    const rhOnset = i * T; // steady
    lhClock += T + i * 1.5; // each LH gap a little longer than the last
    events.push({ pitch: expected.RH[i], velocity: 64, onset: rhOnset, offset: rhOnset + T * 0.5 });
    events.push({ pitch: expected.LH[i], velocity: 64, onset: lhClock, offset: lhClock + T * 0.5 });
  }
  const run = analyzeRun(CONFIG, events, false);
  const ph = run.metrics.timingPerHand;
  assertClose(ph.R.drift, 0, 1e-6, "RH held tempo");
  assert(ph.L.drift > 0.05, `LH should show positive drift (slowing), got ${ph.L.drift}`);
  assert(ph.driftDifference > 0.05, "drift difference should flag the left hand");
});

test("analyzeRun: per-hand timing survives a hand-count mismatch (it needs no pairing)", () => {
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  for (let i = 0; i < expected.N; i++) {
    const onsetBase = i * T;
    events.push({ pitch: expected.LH[i], velocity: 60, onset: onsetBase + 3, offset: onsetBase + 3 + T * 0.9 });
    if (i < expected.N - 3) {
      events.push({ pitch: expected.RH[i], velocity: 60, onset: onsetBase, offset: onsetBase + T * 0.9 });
    }
  }
  const run = analyzeRun(CONFIG, events, false);
  assertEqual(run.handMismatch, true);
  assertEqual(run.metrics.timing, null, "paired timing is skipped");
  assert(run.metrics.timingPerHand !== null, "per-hand timing should still be available");
  assert(run.metrics.timingPerHand.L !== null && run.metrics.timingPerHand.R !== null);
});

test("stored metrics carry timing scalars only, not the IOI/residual arrays (§10 schema)", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);
  assertDeepEqual(Object.keys(run.metrics.timing).sort(), ["drift", "jitter", "offset"]);
  assert(run._detail.timing.residuals.length > 0, "residuals stay available in _detail for the UI");
});

test("analyzeRun: sustain pedal flag propagates through to the stored run", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, true);
  assertEqual(run.pedalDetected, true);
});

// ---------------------------------------------------------------------------
// Report rendering smoke tests. The pure-function tests above can't catch a typo in
// DOM code, so each renderer is called once against a real run object and checked for
// having produced something. Not assertions about layout — just "it runs and emits".
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The peak-step sign convention (§7.3). d_i is the step FROM note i TO note i+1, so
// the step INTO the peak (i = k-1) must expect +1 and the step OUT of it (i = k) must
// expect -1. These two tests pin that boundary from both sides.
// ---------------------------------------------------------------------------

test("dynamics: a correct triangle has no reversals at all, including at the peak", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);
  assertDeepEqual(run.metrics.dynamics.R.reversals, [], "an ideal triangle should flag nothing");
  assertDeepEqual(run.metrics.dynamics.L.reversals, []);
});

test("dynamics: still rising after the peak flags a reversal exactly at step k", () => {
  // Velocity keeps climbing past the top note instead of turning around. The step out
  // of the peak (i = k) is the first one that's wrong, so it must be the one flagged.
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  for (let i = 0; i < expected.N; i++) {
    const onsetBase = i * T;
    // monotonically increasing the whole way through - no turnaround
    const vel = 40 + i * 2;
    events.push({ pitch: expected.RH[i], velocity: vel, onset: onsetBase, offset: onsetBase + T * 0.9 });
    events.push({ pitch: expected.LH[i], velocity: vel, onset: onsetBase + 3, offset: onsetBase + 3 + T * 0.9 });
  }
  const run = analyzeRun(CONFIG, events, false);
  const rev = run.metrics.dynamics.R.reversals;
  assert(rev.includes(expected.k), `step k=${expected.k} should be a reversal, got ${JSON.stringify(rev)}`);
  assert(!rev.includes(expected.k - 1), "the step INTO the peak was correctly rising and must not be flagged");
});

test("dynamics score: flat, backwards and narrow playing can't pass for a crescendo", () => {
  const ramp = idealRamp(29, 14);
  const score = (velocity) => computeDynamics(ramp.map(velocity), 14).score;
  assertClose(score((u) => 40 + 50 * u), 1, 1e-9);
  assertEqual(score(() => 60), 0);
  assertEqual(score((u) => 90 - 50 * u), 0);
  assert(score((u, i) => (i === 5 ? 45 : i === 20 ? 75 : 60)) < 0.15, "two odd notes are not a crescendo");
  assertClose(score((u) => 55 + 15 * u), 0.5, 1e-9); // perfect shape, half the range
  assertClose(score((u, i) => 40 + 50 * Math.min(1, i / 14)), 0.5, 1e-9); // grows, then never fades
});

test("dynamics score: a run stopped before the top is judged on the way up only", () => {
  assertClose(computeDynamics([40, 50, 60, 70, 80], 4).score, 1, 1e-9);
});

test("range warning: shows below 30 however many other faults there are, and not at 30", () => {
  const expected = generateSequence(CONFIG);
  const ramp = idealRamp(expected.N, expected.k);
  const warned = (range) => {
    const { events } = buildCleanRunEvents(CONFIG, expected);
    const run = analyzeRun(CONFIG, events, false);
    for (const hand of ["L", "R"]) {
      run.metrics.dynamics[hand] = computeDynamics(ramp.map((u, i) => (range === 15 ? 55 + (i * 7) % 16 : 50 + range * u)), expected.k);
    }
    const flags = document.createElement("div");
    renderFlags(flags, run);
    return flags.querySelector(".flag.range") !== null;
  };
  assertEqual(warned(15), true);
  assertEqual(warned(29), true);
  assertEqual(warned(30), false);
});

test("labels: note accuracy is held to a stricter standard than the rest", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);
  const labelAt = (accuracy) => {
    run.metrics.correctness.accuracy = accuracy;
    return level(describeMetrics(run).find((m) => m.key === "accuracy")).text;
  };
  assertEqual(labelAt(0.95), "On track");
  assertEqual(labelAt(0.9), "Getting there");
  assertEqual(labelAt(0.71), "Needs work");
  assertEqual(level({ closeness: 0.71 }).text, "On track");
});

test("findings: a dip before the peak and a swell after it are reported as different faults", () => {
  const base = {
    sequence: { N: 29, k: 14 },
    metrics: {
      timing: null,
      timingPerHand: null,
      sync: null,
      legato: null,
      balance: null,
      correctness: { M: 1, S: 0, I: 0, D: 0, accuracy: 1 },
      dynamics: {
        R: { score: 0.9, range: 60, reversals: [3, 20], lumpiness: 0.2 },
        L: null,
      },
    },
  };
  const findings = generateFindings(base);
  assert(
    findings.some((f) => f.includes("crescendo dipped") && f.includes("5")),
    `step 3 should be reported as a crescendo dip at note 5, got: ${JSON.stringify(findings)}`
  );
  assert(
    findings.some((f) => f.includes("diminuendo") && f.includes("22")),
    `step 20 should be reported as a diminuendo swell at note 22, got: ${JSON.stringify(findings)}`
  );
});

test("legato: alternating overlap and gap cancels in the mean but is caught by var and reported", () => {
  // The §7.6 blind spot: every odd note overlaps by 0.2T, every even note gaps by 0.2T.
  // Signed mean lands near 0 - textbook legato by that measure alone - while the run
  // actually alternates mush and chop.
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  for (let i = 0; i < expected.N; i++) {
    const onsetBase = i * T;
    const hold = i % 2 === 0 ? T * 1.2 : T * 0.8; // overlap, then gap
    // proper triangle velocities, so dynamics findings stay quiet and legato is isolated
    const u = i <= expected.k ? i / expected.k : (expected.N - 1 - i) / (expected.N - 1 - expected.k);
    const vel = Math.round(40 + u * 60);
    events.push({ pitch: expected.RH[i], velocity: vel, onset: onsetBase, offset: onsetBase + hold });
    events.push({ pitch: expected.LH[i], velocity: vel, onset: onsetBase + 3, offset: onsetBase + 3 + hold });
  }
  const run = analyzeRun(CONFIG, events, false);

  assertClose(run.metrics.legato.R, 0, 0.05, "signed mean should cancel to about zero");
  assert(run.metrics.legato.varR > 0.15, `var should expose it, got ${run.metrics.legato.varR}`);
  assert(run.metrics.legato.absR > 0.15, `unsigned mean should expose it, got ${run.metrics.legato.absR}`);
  assert(
    generateFindings(run).some((f) => f.includes("articulation is uneven")),
    `the uneven-articulation finding should fire, got: ${JSON.stringify(generateFindings(run))}`
  );
});

test("findings: location phrases are grammatical at one, few and many reversals", () => {
  const makeRun = (reversals) => ({
    sequence: { N: 29, k: 14 },
    metrics: {
      timing: null, timingPerHand: null, sync: null, legato: null, balance: null,
      correctness: { M: 1, S: 0, I: 0, D: 0, accuracy: 1 },
      dynamics: { R: { score: 0.9, range: 60, reversals, lumpiness: 0.2 }, L: null },
    },
  });

  const one = generateFindings(makeRun([3]))[0];
  assert(one.includes("at note 5."), `single: ${one}`);

  const few = generateFindings(makeRun([3, 5, 7]))[0];
  assert(few.includes("at notes 5, 7 and 9."), `few: ${few}`);

  const many = generateFindings(makeRun([3, 5, 7, 9, 11]))[0];
  assert(many.includes("at 5 points through the run, starting at note 5."), `many: ${many}`);
  // the bug this guards: "at notes 8 points through the run (first at note 16)"
  assert(!/notes \d+ points/.test(many), `"notes N points" is not English: ${many}`);
});

test("report renderers: all of them run against a real run object without throwing", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);

  const div = () => document.createElement("div");
  const bars = div();
  const perhand = div();
  const strip = div();
  const findingsEl = document.createElement("ul");
  const flags = div();
  const spark = div();
  const chart = div();
  const radar = div();

  renderSubmetrics(bars, run);
  renderPerHandTiming(perhand, run);
  renderNoteStrip(strip, run);
  renderVelocityChart(chart, run);
  renderRadar(radar, run);
  renderFindings(findingsEl, generateFindings(run));
  renderFlags(flags, run);
  renderProgress(spark, analyzeHistory([run, run]));

  assertEqual(bars.childElementCount, 8, "one row per headline metric");
  assertEqual(chart.querySelectorAll("path.series").length, 3, "two hands and the ideal line");
  assertEqual(radar.querySelectorAll(".radar-dot").length, 8, "one point per headline metric");
  assertEqual(spark.childElementCount, 8, "one progress chart per headline metric");
  assert(perhand.querySelector("table") !== null, "per-hand timing table missing");
  assert(strip.childElementCount > 0, "note strip rendered nothing");
  assert(findingsEl.childElementCount > 0, "findings list rendered nothing");
});

test("report renderers: per-hand panel degrades gracefully when a hand is too short", () => {
  const perhand = document.createElement("div");
  renderPerHandTiming(perhand, { metrics: { timingPerHand: null } });
  assert(perhand.textContent.length > 0, "should explain why it's empty, not render blank");
});

test("findings: names the hand when one hand loses tempo relative to the other", () => {
  const findings = generateFindings({
    metrics: {
      timing: null,
      timingPerHand: { L: null, R: null, driftDifference: 0.4 },
      dynamics: { L: null, R: null },
      sync: null,
      legato: null,
      balance: null,
      correctness: { M: 1, S: 0, I: 0, D: 0, accuracy: 1 },
    },
  });
  assert(
    findings.some((f) => f.includes("left") && f.includes("losing tempo")),
    `expected a left-hand tempo finding, got: ${JSON.stringify(findings)}`
  );
});

test("analyzeRun: a run with no crescendo (flat velocity) is reported, not crashed", () => {
  // §12's zero-range guard: span = max-min = 0, so normalised velocity defaults to 0
  // rather than dividing by zero. Every step is flat (d_i = 0), and per §7.3 a flat
  // step never matches the expected non-zero sign, so every index counts as a reversal.
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  for (let i = 0; i < expected.N; i++) {
    const onsetBase = i * T;
    events.push({ pitch: expected.RH[i], velocity: 64, onset: onsetBase, offset: onsetBase + T * 0.9 });
    events.push({ pitch: expected.LH[i], velocity: 64, onset: onsetBase + 3, offset: onsetBase + 3 + T * 0.9 });
  }
  const run = analyzeRun(CONFIG, events, false);
  assertEqual(run.metrics.dynamics.R.range, 0, "flat velocity means zero range");
  assertEqual(run.metrics.dynamics.R.score, 0, "flat playing scores zero, not NaN");
  assertEqual(run.metrics.dynamics.R.reversals.length, expected.N - 1, "every flat step counts as a reversal");
});

// ---------------------------------------------------------------------------
// Deployment shape. These catch faults that are invisible locally and only appear
// once the app is served from a subpath, as GitHub Pages does.
// ---------------------------------------------------------------------------

test("deployment: index.html uses relative asset paths, not absolute ones", async () => {
  // An absolute "/src/main.js" resolves against the DOMAIN root, so on
  // user.github.io/repo-name/ it 404s and the page renders as a bare title with no
  // styling and no JS. Works locally only because the dev server root is the project
  // folder. Relative paths work in both.
  const html = await fetch("../index.html").then((r) => r.text());
  const absolute = [...html.matchAll(/(?:src|href)="(\/[^"]*)"/g)].map((m) => m[1]);
  assertDeepEqual(absolute, [], "absolute asset paths break any non-root deploy");
});

// ---------------------------------------------------------------------------
// Recorder, metronome, and the beginner-facing report layer
// ---------------------------------------------------------------------------

test("recorder: keys still held at Stop are kept, closed at the stop time", () => {
  const input = {};
  const rec = new Recorder(input);
  rec.start();
  input.onmidimessage({ data: [0x90, 60, 50], timeStamp: 100 });
  input.onmidimessage({ data: [0x90, 48, 40], timeStamp: 105 });
  input.onmidimessage({ data: [0x80, 48, 0], timeStamp: 300 });
  const { events } = rec.stop(500);
  assertDeepEqual(events, [
    { pitch: 48, velocity: 40, onset: 105, offset: 300 },
    { pitch: 60, velocity: 50, onset: 100, offset: 500 },
  ]);
});

test("metronome: beats sit exactly on the user's tempo, accented every fourth", () => {
  const { beats, nextBeat } = dueBeats(10, 0, 80, 10, 14);
  assertEqual(beats.length, 6, "80 BPM = 0.75 s apart, so 6 beats start within 4 s");
  beats.forEach((b, i) => assertClose(b.time, 10 + i * 0.75, 1e-9));
  assertDeepEqual(beats.filter((b) => b.accent).map((b) => b.beat), [0, 4]);
  assertEqual(nextBeat, 6);
});

test("metronome: after a stall it rejoins the same grid instead of bunching up clicks", () => {
  const { beats } = dueBeats(0, 1, 60, 5.5, 7.5);
  assertDeepEqual(beats.map((b) => b.time), [6, 7]);
});

test("unmeasured metrics are blank on the spider chart and in the guide, never zero", () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events.slice(0, -1), false);
  assertEqual(run.handMismatch, true);
  const missing = describeMetrics(run).filter((m) => m.closeness === null).map((m) => m.key);
  assertDeepEqual(missing, ["evenness", "tempo", "sync"]);
  const radar = document.createElement("div");
  renderRadar(radar, run);
  assertEqual(radar.querySelectorAll(".radar-dot").length, 5, "no point drawn for an unmeasured metric");
  const text = JSON.stringify(buildSteps(run));
  assert(!/NaN|undefined|null of|false/.test(text), `guide leaked a bad value: ${text}`);
});

test("guide: every step points at something that exists on the report", async () => {
  const expected = generateSequence(CONFIG);
  const { events } = buildCleanRunEvents(CONFIG, expected);
  const run = analyzeRun(CONFIG, events, false);
  const html = await fetch("../index.html").then((r) => r.text());
  const page = new DOMParser().parseFromString(html, "text/html");
  renderSubmetrics(page.getElementById("submetric-bars"), run);
  const broken = buildSteps(run).map((s) => s.target).filter((t) => !page.querySelector(t));
  assertDeepEqual(broken, []);
});

// ---------------------------------------------------------------------------
// Habits across runs (§9). The point is separating what repeats from what doesn't, so
// most of these check that something is NOT reported.
// ---------------------------------------------------------------------------

// A clean run with optional faults: lead (ms the left hand is early) and heavy
// ([note index, extra velocity] in the right hand).
function savedRun({ lead = 0, heavy = null, miss = null, notes = 29, slow = 1, metronome = false } = {}) {
  const expected = generateSequence(CONFIG);
  const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
  const events = [];
  for (let i = 0; i < notes; i++) {
    const u = i <= 14 ? i / 14 : (28 - i) / 14;
    const v = Math.round(40 + u * 56);
    const on = 1000 + i * T * slow;
    events.push({ pitch: expected.LH[i], velocity: v, onset: on - lead, offset: on + T - lead });
    if (i === miss) continue;
    events.push({ pitch: expected.RH[i], velocity: v + (heavy && heavy[0] === i ? heavy[1] : 0), onset: on, offset: on + T });
  }
  return { runId: "t", timestamp: 0, config: { ...CONFIG, metronome }, events, pedalDetected: false };
}
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const habits = (history) => findPatterns(analyzeHistory(history)).patterns.map((p) => p.text);

test("habits: nothing is called a habit before the minimum number of runs", () => {
  assertDeepEqual(habits(times(MIN_RUNS - 1, () => savedRun({ lead: 30 }))), []);
  assertEqual(habits(times(MIN_RUNS, () => savedRun({ lead: 30 }))).length, 1);
});

test("habits: a repeated fault is reported with its evidence, a one-off is not", () => {
  const repeated = findPatterns(analyzeHistory(times(10, (i) => savedRun({ lead: i < 8 ? 20 : 0 })))).patterns;
  assertEqual(repeated[0].text, "Your left hand lands before your right.");
  assert(repeated[0].evidence.includes("8 of 10") && repeated[0].evidence.includes("20 ms"), repeated[0].evidence);
  assertDeepEqual(habits(times(10, (i) => savedRun({ lead: i === 9 ? 40 : 0 }))), [], "one bad run, even the latest");
});

test("habits: a fixed habit drops off once it leaves the recent window", () => {
  assertDeepEqual(habits([...times(20, () => savedRun({ lead: 30 })), ...times(10, () => savedRun())]), []);
});

test("habits: one consistently heavy note is found by name, without using fingering", () => {
  const found = habits(times(6, () => savedRun({ heavy: [3, 14] })));
  assert(found.includes("Your right hand lands too hard on F4 going up."), JSON.stringify(found));
  const early = habits(times(4, () => savedRun({ heavy: [3, 14] })));
  assert(!early.some((t) => t.includes("F4")), "four runs are too few to single out a note");
});

test("habits: a bulging crescendo is not mistaken for heavy notes", () => {
  const bulge = times(29, (i) => 18 * Math.sin((Math.PI * (i <= 14 ? i : 28 - i)) / 14));
  assertDeepEqual(consistentNotes(times(10, () => bulge), 8, [14]), []);
});

test("habits: runs with missed notes count towards accuracy and nothing else", () => {
  const result = findPatterns(analyzeHistory(times(5, () => savedRun({ miss: 10 }))));
  assertDeepEqual(result.patterns.map((p) => p.family), ["accuracy"]);
  assertEqual(result.leftOut, 5);
});

test("habits: abandoned and damaged runs are ignored", () => {
  assertEqual(analyzeHistory([savedRun({ notes: 8 }), { runId: "broken" }, savedRun()]).length, 1);
});

test("habits: the panel explains itself with too little history, and lists habits with enough", () => {
  const parts = () => ({ note: document.createElement("p"), list: document.createElement("ol"), thisRun: document.createElement("details") });
  const early = parts();
  renderPatterns(early, findPatterns(analyzeHistory([savedRun()])), MIN_RUNS);
  assert(early.note.textContent.includes("2 more runs") && early.thisRun.open, early.note.textContent);
  const later = parts();
  renderPatterns(later, findPatterns(analyzeHistory(times(5, () => savedRun({ lead: 30 })))), MIN_RUNS);
  assert(later.list.childElementCount === 1 && !later.thisRun.open);
});

test("metronome: runs with it say nothing about tempo habits, but still count for hand sync", () => {
  const find = (history) => findPatterns(analyzeHistory(history));
  const tempo = (result) => result.patterns.find((p) => p.family === "tempo");
  const on = { slow: 1.1, lead: 30, metronome: true };
  const allOn = find(times(5, () => savedRun(on)));
  assertEqual(tempo(allOn), undefined);
  assert(allOn.patterns.some((p) => p.family === "sync"), "hand sync should still be judged");
  assertEqual(allOn.withClick, 5);

  const off = () => savedRun({ slow: 1.1 });
  assert(tempo(find(times(4, off))).tip.startsWith("Turn on the metronome"));
  const mixed = tempo(find([...times(4, off), ...times(3, () => savedRun(on))]));
  assert(mixed.evidence.includes("4 of 4 recent runs without the metronome"), mixed.evidence);
  assert(!mixed.tip.startsWith("Turn on"), "it was already on");
  assertEqual(tempo(find([...times(5, off), ...times(20, () => savedRun(on))])), undefined, "old evidence expires");
});

test("metronome: consistency habits need runs without it, connection habits don't", () => {
  // Every other note is cut very short: on average detached, and joined unevenly.
  const choppy = (metronome) => {
    const run = savedRun({ metronome });
    const T = 60000 / (CONFIG.bpm * CONFIG.notesPerBeat);
    run.events.forEach((e) => {
      const odd = Math.round((e.onset - 1000) / T) % 2;
      e.offset = e.onset + T * (odd ? 0.1 : 0.6);
    });
    return run;
  };
  const families = (metronome) => findPatterns(analyzeHistory(times(5, () => choppy(metronome)))).patterns.map((p) => p.family);
  assert(families(false).includes("consistency") && families(false).includes("connection"), String(families(false)));
  assert(!families(true).includes("consistency") && families(true).includes("connection"), String(families(true)));
});

test("metronome: the tempo tip never says to turn on what was already on", () => {
  const tip = (metronome) => describeMetrics(analyzeHistory([savedRun({ metronome })])[0]).find((m) => m.key === "tempo").tip;
  assert(tip(false).startsWith("Turn on"));
  assert(!tip(true).includes("Turn on"));
});

test("metronome: the run details and the three affected tooltips say it was on", () => {
  const check = (metronome) => {
    const run = analyzeHistory([savedRun({ metronome })])[0];
    const facts = document.createElement("p");
    renderRunFacts(facts, run);
    const noted = describeMetrics(run).filter((m) => m.short.includes("The metronome was on")).map((m) => m.key);
    return { facts: facts.textContent.includes("metronome on"), noted };
  };
  assertDeepEqual(check(true), { facts: true, noted: ["evenness", "tempo", "consistency"] });
  assertDeepEqual(check(false), { facts: false, noted: [] });
});

test("tooltip: each line gets its own paragraph, with notes set apart", () => {
  showTip("What it is.\nHow to read it.\n\nA note.", 100, 100);
  const text = (selector) => [...document.querySelectorAll(selector)].map((p) => p.textContent);
  const all = text(".tooltip p");
  const notes = text(".tooltip .tip-notes p");
  hideTip();
  assertDeepEqual(all, ["What it is.", "How to read it.", "A note."]);
  assertDeepEqual(notes, ["A note."]);
});

test("tooltips: no line on the report runs two sentences together", () => {
  const run = analyzeHistory([savedRun({ metronome: true })])[0];
  const box = document.createElement("div");
  const tips = [];
  for (const draw of [renderSubmetrics, renderNoteStrip, renderRadar, (el) => renderProgress(el, [run, run])]) {
    draw(box, run);
    tips.push(...[...box.querySelectorAll("[data-tip]")].map((el) => el.dataset.tip));
  }
  assert(tips.length > 100, "expected every kind of tooltip");
  assertDeepEqual(tips.filter((t) => /NaN|undefined/.test(t) || t.split("\n").some((line) => /[.:] \S/.test(line))), []);
});

test("metronome: progress leaves those runs out of evenness, tempo and consistency only", () => {
  const dots = (history) => {
    const box = document.createElement("div");
    renderProgress(box, analyzeHistory(history));
    assert(!/NaN|undefined/.test(box.innerHTML), "bad value in a progress chart");
    return Object.fromEntries([...box.children].map((t) => [t.querySelector("strong").textContent, t.querySelectorAll(".progress-dot").length]));
  };
  const mixed = dots(times(6, (i) => savedRun({ metronome: i % 2 === 0 })));
  assertEqual(mixed["Timing evenness"], 3);
  assertEqual(mixed["Tempo"], 3);
  assertEqual(mixed["Hand sync"], 6);
  assertEqual(mixed["Connection consistency"], 3);
  assertEqual(mixed["Note connection"], 6);
  assertEqual(dots(times(3, () => savedRun({ metronome: true })))["Tempo"], 0);
  assertEqual(dots(times(3, (i) => savedRun({ metronome: i > 0 })))["Tempo"], 1);
});

test("progress: ordinary ups and downs are not called progress", () => {
  assertEqual(trend([0.5, 0.6, 0.5]), null, "too few runs to say");
  assertEqual(trend([0.5, 0.7, 0.4, 0.6, 0.7, 0.5, 0.6]).key, "flat");
  assertEqual(trend([0.4, 0.42, 0.38, 0.4, 0.41, 0.39, 0.9]).key, "flat", "one good run is not progress");
  assertEqual(trend([0.4, 0.42, 0.38, 0.4, 0.8, 0.82, 0.8]).key, "up");
  assertEqual(trend([0.8, 0.82, 0.8, 0.4, 0.42, 0.38]).key, "down");
});

// ---------------------------------------------------------------------------
// Piano sound
// ---------------------------------------------------------------------------

test("piano: picks the nearest sample and retunes it to the note played", () => {
  assertDeepEqual(sampleFor(60, 40), { name: "60-soft", rate: 1 });
  assertEqual(sampleFor(61, 60).name, "60-medium");
  assertClose(sampleFor(61, 60).rate, 1.059463, 1e-6);
  assertClose(sampleFor(62, 127).rate, 0.943874, 1e-6); // from 63, a semitone down
  for (const pitch of [0, 21, 108, 127]) assert(sampleFor(pitch, 1).name, "every key has a sample");
});

test("piano: keys, pedal and switching off each stop the right notes", async () => {
  const piano = new Piano();
  const down = (pitch) => piano.handle({ type: "on", pitch, velocity: 80 });
  const up = (pitch) => piano.handle({ type: "off", pitch });
  const pedal = (value) => piano.handle({ type: "pedal", value });
  const sounding = () => [...piano._voices].map((v) => v.pitch).sort((a, b) => a - b);

  down(60); // before it is switched on: silently ignored, never an error
  await piano.enable();
  down(60); down(64); up(60);
  assertDeepEqual(sounding(), [64]);
  pedal(127); up(64); down(67);
  assertDeepEqual(sounding(), [64, 67], "the pedal holds a released note");
  pedal(0);
  assertDeepEqual(sounding(), [67], "but the key still down keeps ringing");
  down(67);
  assertDeepEqual(sounding(), [67], "striking a key again doesn't pile up");
  piano.disable();
  assertDeepEqual(sounding(), []);
  down(60);
  assertDeepEqual(sounding(), []);
});

test("piano: harder always sounds louder, starts at once, and big chords don't distort", async () => {
  const live = new Piano();
  await live.enable();
  live.disable();
  const render = async (notes) => {
    const ctx = new OfflineAudioContext(2, 24000, 48000);
    const piano = new Piano();
    Object.assign(piano, { ctx, on: true, _buffers: live._buffers, _out: ctx.createGain() });
    piano._out.connect(ctx.destination);
    piano.setVolume(1);
    notes.forEach(([pitch, velocity]) => piano.handle({ type: "on", pitch, velocity }));
    const audio = await ctx.startRendering();
    return [audio.getChannelData(0), audio.getChannelData(1)];
  };
  const power = ([l, r]) => l.slice(0, 7200).reduce((s, x, i) => s + x * x + r[i] * r[i], 0);
  for (const pitch of [48, 61, 84]) {
    let last = 0;
    for (const velocity of [10, 30, 45, 50, 51, 65, 80, 81, 100, 127]) {
      const now = power(await render([[pitch, velocity]]));
      // 50 to 51 and 80 to 81 change recording, whose tone differs a little.
      assert(now > last * 0.9, `velocity ${velocity} on ${pitch} is quieter than the one below it`);
      last = now;
    }
    const [l] = await render([[pitch, 90]]);
    const peak = l.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    assert(l.findIndex((x) => Math.abs(x) > peak * 0.05) < 48 * 4, "a note should be heard within 4 ms");
  }
  const chord = await render([48, 52, 55, 60, 64, 67, 72, 76].map((p) => [p, 100]));
  const loudest = Math.max(...chord.map((c) => c.reduce((m, x) => Math.max(m, Math.abs(x)), 0)));
  assert(loudest < 1, `eight loud notes peak at ${loudest.toFixed(2)}`);
});
