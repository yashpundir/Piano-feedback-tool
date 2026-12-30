import { pitchName } from "./run.js";
import { describeMetrics, level } from "./metric-info.js";
import { MIN_RANGE } from "./metrics.js";

export function renderDeviceOptions(select, inputs) {
  select.innerHTML = "";
  if (inputs.length === 0) {
    const opt = document.createElement("option");
    opt.textContent = "No MIDI devices found — check the USB cable";
    select.appendChild(opt);
    return;
  }
  inputs.forEach((input, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = input.name || `Device ${i + 1}`;
    select.appendChild(opt);
  });
}

export function appendRawLogLine(container, line) {
  const div = document.createElement("div");
  div.textContent = line;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  while (container.childElementCount > 200) {
    container.removeChild(container.firstChild);
  }
}

// The exact figure behind every point on the spider chart, with a plain-English tooltip.
export function renderSubmetrics(container, run) {
  container.innerHTML = "";
  for (const m of describeMetrics(run)) {
    const row = document.createElement("div");
    row.className = "metric-row";
    row.dataset.metric = m.key;
    row.innerHTML = `
      <div class="metric-name"><span></span><button class="info" type="button">?</button></div>
      <div class="metric-value"></div>
      <span class="status"></span>`;
    row.querySelector(".metric-name span").textContent = m.label;
    const info = row.querySelector(".info");
    info.dataset.tip = m.short;
    info.setAttribute("aria-label", `${m.label}: ${m.short.replace(/\n+/g, " ")}`);
    row.querySelector(".metric-value").textContent = m.value ?? "–";
    const status = level(m);
    const statusEl = row.querySelector(".status");
    statusEl.classList.add(status.key);
    statusEl.textContent = status.text;
    container.appendChild(row);
  }
}

// Per-hand timing drill-down. Deliberately a table of raw numbers rather than bars:
// per-hand jitter is NOT comparable to the paired jitter above it (averaging two
// independent onsets halves the noise variance, so paired jitter reads ~1/√2 of
// per-hand jitter even when nothing is wrong). Bars side by side would invite exactly
// that false comparison.
export function renderPerHandTiming(container, run) {
  container.innerHTML = "";
  const ph = run.metrics.timingPerHand;
  if (!ph || (!ph.L && !ph.R)) {
    container.textContent = "Not enough notes in one hand to measure each hand separately.";
    return;
  }

  const table = document.createElement("table");
  table.className = "perhand-table";
  table.innerHTML = `
    <thead><tr><th></th><th>Tempo (offset)</th><th>Drift</th><th>Jitter</th></tr></thead>
    <tbody></tbody>`;
  const tbody = table.querySelector("tbody");

  const signed = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
  for (const [key, label] of [["R", "Right hand"], ["L", "Left hand"]]) {
    const t = ph[key];
    const tr = document.createElement("tr");
    tr.innerHTML = t
      ? `<th>${label}</th><td>${signed(t.offset)}</td><td>${signed(t.drift)}</td><td>${(t.jitter * 100).toFixed(1)}%</td>`
      : `<th>${label}</th><td colspan="3">not enough notes</td>`;
    tbody.appendChild(tr);
  }
  container.appendChild(table);

  if (ph.driftDifference !== null) {
    const diff = ph.driftDifference;
    const note = document.createElement("p");
    note.className = "hint";
    if (Math.abs(diff) > 0.1) {
      const slowing = diff > 0 ? "left" : "right";
      note.textContent = `Drift difference ${signed(diff)} — your ${slowing} hand is losing tempo relative to the other over the run.`;
    } else {
      note.textContent = `Drift difference ${signed(diff)} — both hands are holding tempo about equally.`;
    }
    container.appendChild(note);
  }

  const caveat = document.createElement("p");
  caveat.className = "hint caveat";
  caveat.textContent =
    "These are each hand measured against its own pulse, so they don't line up with Timing evenness above — averaging two hands cancels some of the noise, which makes the combined figure read lower by design. Compare each hand to the other, not to the headline number.";
  container.appendChild(caveat);

  // On a mismatched run the hands were separated unreliably, so these per-hand streams
  // may contain notes attributed to the wrong hand. Reporting large drift/jitter without
  // saying so would present a separation failure as a playing fault.
  if (run.handMismatch) {
    const warn = document.createElement("p");
    warn.className = "hint caveat";
    warn.textContent =
      "Treat these with caution for this run: the two hands came out with different note counts, which usually means notes were assigned to the wrong hand. Large drift or jitter figures here are more likely a sign of that than of your playing.";
    container.appendChild(warn);
  }
}

function colorClass(value, greenMax, amberMax) {
  if (value === null || value === undefined || Number.isNaN(value)) return "na";
  const v = Math.abs(value);
  if (v < greenMax) return "g";
  if (v < amberMax) return "a";
  return "r";
}

function loudnessTip(i, played, ideal) {
  const diff = Math.round(played - ideal);
  const verdict = diff === 0 ? "Right on target" : `${Math.abs(diff)} too ${diff > 0 ? "loud" : "soft"}`;
  return `Note ${i + 1}\nPlayed ${played}, target ${Math.round(ideal)}\n${verdict}`;
}

export function renderNoteStrip(container, run) {
  container.innerHTML = "";
  const { expected, L, R, T } = run._detail;
  const timing = run._detail.timing;
  const N = expected.N;

  const grid = document.createElement("div");
  grid.className = "strip-grid";
  grid.style.gridTemplateColumns = `92px repeat(${N}, minmax(20px, 1fr))`;

  const rows = [
    { name: "Right-hand note", cells: expected.RH.map((p) => pitchName(p)), isLabel: true },
    {
      name: "Timing",
      cells: Array.from({ length: N }, (_, i) => {
        if (!timing || i >= timing.residuals.length) return null;
        return timing.residuals[i] / T;
      }),
      thresholds: [0.05, 0.15],
      title: (i, v) => (v === null
          ? "Not measured"
          : `Note ${i + 1}\n${Math.abs(v * T).toFixed(0)} ms ${v >= 0 ? "longer" : "shorter"} than your steady pace before the next note`),
    },
    {
      name: "Loudness, right",
      cells: Array.from({ length: N }, (_, i) => {
        if (!run._detail.dynamicsR || i >= R.length) return null;
        return R[i].velocity - run._detail.dynamicsR.idealVelocities[i];
      }),
      thresholds: [8, 20],
      title: (i, v) =>
        v === null
          ? "Not measured"
          : loudnessTip(i, R[i].velocity, run._detail.dynamicsR.idealVelocities[i]),
    },
    {
      name: "Loudness, left",
      cells: Array.from({ length: N }, (_, i) => {
        if (!run._detail.dynamicsL || i >= L.length) return null;
        return L[i].velocity - run._detail.dynamicsL.idealVelocities[i];
      }),
      thresholds: [8, 20],
      title: (i, v) =>
        v === null
          ? "Not measured"
          : loudnessTip(i, L[i].velocity, run._detail.dynamicsL.idealVelocities[i]),
    },
    {
      name: "Hand sync",
      cells: Array.from({ length: N }, (_, i) => {
        if (!run._detail.paired || i >= run._detail.paired.length) return null;
        return run._detail.paired[i].L.onset - run._detail.paired[i].R.onset;
      }),
      thresholds: [10, 25],
      title: (i, v) => (v === null ? "Not measured" : `Note ${i + 1}\nLeft hand ${Math.abs(v).toFixed(0)} ms ${v >= 0 ? "after" : "before"} right`),
    },
  ];

  for (const row of rows) {
    const label = document.createElement("div");
    label.className = "strip-label";
    label.textContent = row.name;
    grid.appendChild(label);
    row.cells.forEach((v, i) => {
      const cell = document.createElement("div");
      if (row.isLabel) {
        cell.className = i === expected.k ? "strip-note top" : "strip-note";
        cell.textContent = v;
      } else {
        cell.className = `strip-cell ${colorClass(v, row.thresholds[0], row.thresholds[1])}`;
        cell.dataset.tip = row.title(i, v);
      }
      grid.appendChild(cell);
    });
  }

  container.appendChild(grid);
}

export function renderFindings(container, findings) {
  container.innerHTML = "";
  if (findings.length === 0) {
    const li = document.createElement("li");
    li.textContent = "No standout issues this run. Nice and even.";
    container.appendChild(li);
    return;
  }
  findings.forEach((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    container.appendChild(li);
  });
}

export function renderFlags(container, run) {
  container.innerHTML = "";
  if (run.pedalDetected) {
    const div = document.createElement("div");
    div.className = "flag pedal";
    div.textContent = "Sustain pedal detected — articulation and evenness scores are unreliable for this run.";
    container.appendChild(div);
  }
  if (run.handMismatch) {
    const div = document.createElement("div");
    div.className = "flag mismatch";
    div.textContent = "Left and right hand note counts didn't match, so timing and hand sync were skipped for this run. One missed or extra note can also throw off the loudness, connection and balance results, so treat those with caution.";
    container.appendChild(div);
  }
  const narrow = ["R", "L"].filter((h) => run.metrics.dynamics[h] && run.metrics.dynamics[h].range < MIN_RANGE);
  if (narrow.length) {
    const div = document.createElement("div");
    div.className = "flag range";
    const ranges = narrow.map((h) => `${run.metrics.dynamics[h].range} in your ${h === "R" ? "right" : "left"} hand`);
    div.textContent = `Your loudness barely changed: from softest to loudest you covered only ${ranges.join(" and ")}. Aim for at least ${MIN_RANGE}. Start softer than feels natural, so you have room to grow.`;
    container.appendChild(div);
  }
}

export function renderRunFacts(container, run) {
  const { root, mode, octaves, bpm, metronome } = run.config;
  const when = new Date(run.timestamp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  container.textContent = `${root} ${mode} · ${octaves} octave${octaves === 1 ? "" : "s"} · ${bpm} BPM${metronome ? " · metronome on" : ""} · ${when}`;
}

// The headline section: habits seen across recent runs. This run's own slips sit behind a
// toggle, except while there is too little history, when they are all there is to show.
export function renderPatterns({ note, list, thisRun }, result, minRuns) {
  list.innerHTML = "";
  const missing = minRuns - result.runs;
  const learning = missing > 0;
  thisRun.open = learning;
  if (learning) {
    note.textContent = `Play ${missing} more ${missing === 1 ? "run" : "runs"} and this will show your habits: the things that keep happening, not one-off slips.`;
  } else if (result.patterns.length === 0) {
    note.textContent = "Nothing keeps going wrong across your recent runs. Nice work.";
  } else {
    note.textContent = "The habits that show up most across your recent runs.";
  }
  if (!learning && result.leftOut > 0) {
    note.textContent += ` ${result.leftOut} recent ${result.leftOut === 1 ? "run" : "runs"} had missed or extra notes, so only note accuracy was counted from ${result.leftOut === 1 ? "it" : "them"}.`;
  }
  if (!learning && result.withClick > 0) {
    note.textContent += ` ${result.withClick} recent ${result.withClick === 1 ? "run" : "runs"} used the metronome, so evenness, tempo and connection consistency weren't judged from ${result.withClick === 1 ? "it" : "them"}.`;
  }
  for (const p of result.patterns) {
    const li = document.createElement("li");
    for (const [cls, text] of [["pattern", p.text], ["evidence", p.evidence], ["try", `Try this: ${p.tip}`]]) {
      const div = document.createElement("div");
      div.className = cls;
      div.textContent = text;
      li.appendChild(div);
    }
    list.appendChild(li);
  }
}
