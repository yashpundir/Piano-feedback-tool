import { idealRamp } from "./metrics.js";
import { mean, stdev } from "./stats.js";
import { describeMetrics, level } from "./metric-info.js";
import { showTip, hideTip } from "./tooltip.js";

const NS = "http://www.w3.org/2000/svg";

function svg(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

// Spider chart of the headline metrics: outer edge = on target, centre = far from it.
// A metric that wasn't measured has no point, and the outline breaks around it. Drawing
// it at the centre would claim the player did badly at something nobody measured.
export function renderRadar(container, run) {
  container.innerHTML = "";
  const metrics = describeMetrics(run);
  const n = metrics.length;
  const W = 520;
  const H = 380;
  const cx = W / 2;
  const cy = H / 2;
  const radius = 148;
  const at = (i, r) => {
    const angle = -Math.PI / 2 + (i / n) * 2 * Math.PI;
    return [cx + Math.cos(angle) * r * radius, cy + Math.sin(angle) * r * radius];
  };
  const join = (points) => points.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");

  const summary = metrics.map((m) => `${m.label}: ${m.value ?? "not measured"}`).join("; ");
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "radar", role: "img", "aria-label": `Spider chart. ${summary}` });

  for (const ring of [0.25, 0.5, 0.75, 1]) {
    root.appendChild(svg("polygon", {
      points: join(metrics.map((_, i) => at(i, ring))),
      class: ring === 1 ? "radar-edge" : "radar-ring",
    }));
  }
  metrics.forEach((m, i) => {
    const [x, y] = at(i, 1);
    root.appendChild(svg("line", { x1: cx, y1: cy, x2: x, y2: y, class: "radar-ring" }));
  });

  const measured = metrics.every((m) => m.closeness !== null);
  if (measured) {
    root.appendChild(svg("polygon", { points: join(metrics.map((m, i) => at(i, m.closeness))), class: "radar-area radar-line" }));
  } else {
    metrics.forEach((m, i) => {
      const j = (i + 1) % n;
      const next = metrics[j];
      if (m.closeness === null || next.closeness === null) return;
      const a = at(i, m.closeness);
      const b = at(j, next.closeness);
      root.appendChild(svg("polygon", { points: join([[cx, cy], a, b]), class: "radar-area" }));
      root.appendChild(svg("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: "radar-line" }));
    });
  }

  metrics.forEach((m, i) => {
    const [lx, ly] = at(i, 1.13);
    const dx = lx - cx;
    const missing = m.closeness === null;
    const label = svg("text", {
      x: lx, y: ly + 5,
      "text-anchor": Math.abs(dx) < 5 ? "middle" : dx > 0 ? "start" : "end",
      class: missing ? "radar-label missing" : "radar-label",
    }, m.axis);
    label.dataset.tip = `${m.label}\n${m.value ?? "Not measured this run"}`;
    root.appendChild(label);
    if (missing) return;
    const [x, y] = at(i, m.closeness);
    root.appendChild(svg("circle", { cx: x, cy: y, r: 5, class: `radar-dot ${level(m).key}` }));
    const hit = svg("circle", { cx: x, cy: y, r: 16, fill: "transparent" });
    hit.dataset.tip = `${m.label}\n${m.value}`;
    root.appendChild(hit);
  });
  container.appendChild(root);
}

export function renderVelocityChart(container, run) {
  container.innerHTML = "";
  const { expected, L, R } = run._detail;
  const N = expected.N;
  const W = Math.max(300, container.clientWidth || 680);
  const H = 280;
  const pad = { l: 38, r: 14, t: 12, b: 30 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const x = (i) => pad.l + (i / (N - 1)) * plotW;
  const y = (v) => pad.t + plotH - (v / 127) * plotH;
  const path = (values) => values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");

  const root = svg("svg", {
    viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
    "aria-label": "Loudness of each note for both hands, against the ideal rise and fall",
  });
  for (const v of [0, 40, 80, 120]) {
    root.appendChild(svg("line", { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: "grid" }));
    root.appendChild(svg("text", { x: pad.l - 8, y: y(v) + 4, "text-anchor": "end", class: "tick" }, v));
  }
  for (const [i, text, anchor] of [[0, "First note", "start"], [expected.k, "Top note", "middle"], [N - 1, "Last note", "end"]]) {
    root.appendChild(svg("text", { x: x(i), y: H - 8, "text-anchor": anchor, class: "tick" }, text));
  }

  // ONE ideal line, not one per hand. The target shape is identical for both hands, and
  // two lines rescaled to each hand's own range read as though the targets differed.
  const all = [...R, ...L].map((e) => e.velocity);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const ideal = idealRamp(N, expected.k).map((u) => min + u * (max - min));
  root.appendChild(svg("path", { d: path(ideal), class: "series ideal" }));
  const right = R.slice(0, N).map((e) => e.velocity);
  const left = L.slice(0, N).map((e) => e.velocity);
  if (left.length > 1) root.appendChild(svg("path", { d: path(left), class: "series left" }));
  if (right.length > 1) root.appendChild(svg("path", { d: path(right), class: "series right" }));

  const cursor = svg("line", { y1: pad.t, y2: pad.t + plotH, class: "cursor", visibility: "hidden" });
  root.appendChild(cursor);
  root.addEventListener("pointermove", (e) => {
    const box = root.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(N - 1, Math.round(((px - pad.l) / plotW) * (N - 1))));
    cursor.setAttribute("x1", x(i));
    cursor.setAttribute("x2", x(i));
    cursor.setAttribute("visibility", "visible");
    showTip(
      `Note ${i + 1}\nRight hand: ${right[i] ?? "–"}\nLeft hand: ${left[i] ?? "–"}\nIdeal: ${Math.round(ideal[i])}`,
      box.left + (x(i) / W) * box.width, box.top + 20
    );
  });
  root.addEventListener("pointerleave", () => {
    cursor.setAttribute("visibility", "hidden");
    hideTip();
  });
  container.appendChild(root);
}

const PROGRESS_RUNS = 20;
const RECENT = 3; // latest runs compared with the ones before them

// "Improving" needs the latest runs to beat the earlier ones by more than those earlier
// runs vary among themselves; otherwise ordinary ups and downs would read as progress.
export function trend(values) {
  if (values.length < RECENT * 2) return null;
  const earlier = values.slice(0, -RECENT);
  // The middle of the last three, so a single unusual run can't decide it.
  const typical = values.slice(-RECENT).sort((a, b) => a - b)[1];
  const change = typical - mean(earlier);
  const needed = Math.max(0.05, stdev(earlier));
  if (change > needed) return { key: "up", text: "Improving" };
  if (change < -needed) return { key: "down", text: "Slipping" };
  return { key: "flat", text: "Holding steady" };
}

// One small chart per headline metric, all on the spider chart's 0-to-edge scale.
// `runs` come from analyzeHistory, oldest first. Unmeasured runs leave a gap in the line;
// metronome runs are skipped altogether for the metrics a click helps.
export function renderProgress(container, runs) {
  container.innerHTML = "";
  const shown = runs.slice(-PROGRESS_RUNS);
  if (shown.length < 2) {
    container.textContent = "Your progress will appear here after your second full run.";
    return;
  }
  const described = shown.map(describeMetrics);
  const W = 220;
  const H = 64;
  const y = (c) => H - 6 - c * (H - 12);

  described[0].forEach((metric, mi) => {
    const kept = shown.map((_, i) => i).filter((i) => !(metric.clickHelps && shown[i].config.metronome));
    const series = kept.map((i) => described[i][mi]);
    const x = (i) => (series.length === 1 ? W / 2 : 6 + (i / (series.length - 1)) * (W - 12));
    const tile = document.createElement("div");
    tile.className = "progress-tile";
    const direction = trend(series.map((m) => m.closeness).filter((c) => c !== null));
    tile.innerHTML = `<div class="progress-head"><strong></strong><span class="trend"></span></div>`;
    tile.querySelector("strong").textContent = metric.label;
    const trendEl = tile.querySelector(".trend");
    trendEl.classList.add(direction?.key ?? "none");
    trendEl.textContent = direction?.text ?? "";

    const values = series.map((m) => m.value ?? "not measured").join(", ");
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${metric.label}, oldest to newest: ${values}` });
    root.appendChild(svg("line", { x1: 0, x2: W, y1: y(1), y2: y(1), class: "grid" }));
    root.appendChild(svg("line", { x1: 0, x2: W, y1: y(0), y2: y(0), class: "grid" }));
    let d = "";
    series.forEach((m, i) => {
      if (m.closeness === null) return;
      d += `${i > 0 && series[i - 1].closeness !== null ? "L" : "M"}${x(i).toFixed(1)},${y(m.closeness).toFixed(1)}`;
    });
    if (d) root.appendChild(svg("path", { d, class: "series right" }));
    series.forEach((m, i) => {
      if (m.closeness === null) return;
      const last = i === series.length - 1;
      root.appendChild(svg("circle", { cx: x(i), cy: y(m.closeness), r: last ? 4.5 : 2.5, class: "progress-dot" }));
      const hit = svg("circle", { cx: x(i), cy: y(m.closeness), r: 9, fill: "transparent" });
      const when = new Date(shown[kept[i]].timestamp).toLocaleDateString([], { day: "numeric", month: "short" });
      hit.dataset.tip = `${when}\n${m.value}`;
      root.appendChild(hit);
    });
    tile.appendChild(root);

    const latest = document.createElement("div");
    latest.className = "hint";
    const leftOut = shown.length - kept.length;
    latest.textContent = series.length === 0
      ? "Play without the metronome to track this."
      : `Latest: ${series[series.length - 1].value ?? "not measured"}${leftOut ? ` (${leftOut} metronome ${leftOut === 1 ? "run" : "runs"} not counted)` : ""}`;
    tile.appendChild(latest);
    container.appendChild(tile);
  });
}
