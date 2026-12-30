import { isSupported, requestAccess, listInputs, Recorder } from "./midi.js";
import { analyzeRun, pitchName } from "./run.js";
import { saveRun, exportHistoryBlob } from "./storage.js";
import {
  renderDeviceOptions,
  appendRawLogLine,
  renderSubmetrics,
  renderPerHandTiming,
  renderNoteStrip,
  renderFindings,
  renderFlags,
  renderPatterns,
  renderRunFacts,
} from "./ui.js";
import { generateFindings } from "./findings.js";
import { Metronome } from "./metronome.js";
import { Piano } from "./piano.js";
import { renderRadar, renderVelocityChart, renderProgress } from "./charts.js";
import { analyzeHistory, findPatterns, MIN_RUNS } from "./patterns.js";
import { openGuide, closeGuide } from "./guide.js";
import { initTooltips } from "./tooltip.js";
import { generateSequence } from "./scale.js";

const screens = {
  unsupported: document.getElementById("unsupported-screen"),
  onboarding: document.getElementById("onboarding-screen"),
  config: document.getElementById("config-screen"),
  run: document.getElementById("run-screen"),
  report: document.getElementById("report-screen"),
};

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => {
    el.hidden = key !== name;
  });
  window.scrollTo(0, 0);
}

let midiAccess = null;
let inputs = [];
let recorder = null;
let lastRun = null;
let noteCount = 0;
const metronome = new Metronome();
const piano = new Piano();

function currentConfig() {
  return {
    root: "C",
    mode: "major",
    octaves: Number(document.getElementById("octaves-select").value),
    bpm: Number(document.getElementById("bpm-input").value),
    notesPerBeat: Number(document.getElementById("notes-per-beat-select").value),
    handInterval: Number(document.getElementById("hand-interval-input").value),
    metronome: document.getElementById("metronome-checkbox").checked,
  };
}

function validateConfig() {
  const bpmInput = document.getElementById("bpm-input");
  const startBtn = document.getElementById("start-btn");
  const errorEl = document.getElementById("config-error");
  const deviceSelect = document.getElementById("device-select");
  const hasDevice = inputs.length > 0 && deviceSelect.value !== "";
  const bpmOk = bpmInput.value !== "" && bpmInput.checkValidity();
  const valid = bpmOk && hasDevice;
  startBtn.disabled = !valid;
  errorEl.textContent = !hasDevice
    ? "Connect your piano to start."
    : bpmOk ? "" : `Enter a tempo from ${bpmInput.min} to ${bpmInput.max} BPM to start.`;
  errorEl.hidden = valid;
  return valid;
}

async function connectMidi() {
  const errorEl = document.getElementById("connect-error");
  errorEl.hidden = true;
  try {
    midiAccess = await requestAccess();
    inputs = listInputs(midiAccess);
    renderDeviceOptions(document.getElementById("device-select"), inputs);
    listen();
    midiAccess.onstatechange = () => {
      inputs = listInputs(midiAccess);
      renderDeviceOptions(document.getElementById("device-select"), inputs);
      listen();
      validateConfig();
    };
    showScreen("config");
    validateConfig();
  } catch (err) {
    errorEl.textContent = "Couldn't get access to your piano. Click Allow when Chrome asks, then try again.";
    errorEl.hidden = false;
  }
}

// Listens to the chosen piano from the moment it is chosen, not just during a run, so it
// can be heard while warming up. A run in progress keeps the piano it started with.
function listen() {
  if (recorder?.recording) return;
  const input = inputs[Number(document.getElementById("device-select").value)];
  if (recorder && recorder.input === input) {
    input.open?.().catch(() => {}); // in case it was unplugged and put back
    return;
  }
  if (recorder) recorder.input.onmidimessage = null;
  piano.silence();
  recorder = input ? new Recorder(input) : null;
  if (!recorder) return;

  const rawLog = document.getElementById("raw-log");
  recorder.onRaw = (raw) => {
    piano.handle(raw);
    if (!recorder.recording) return;
    if (raw.type === "on") appendRawLogLine(rawLog, `note on  ${pitchName(raw.pitch)} vel ${raw.velocity}`);
    else if (raw.type === "off") appendRawLogLine(rawLog, `note off ${pitchName(raw.pitch)}`);
    else if (raw.type === "pedal") appendRawLogLine(rawLog, `pedal ${raw.value}`);
  };
  recorder.onEvent = () => {
    noteCount++;
    document.getElementById("live-count").textContent = `${noteCount} note${noteCount === 1 ? "" : "s"}`;
  };
}

async function toggleSound() {
  const checkbox = document.getElementById("sound-checkbox");
  const status = document.getElementById("sound-status");
  const error = document.getElementById("sound-error");
  document.getElementById("sound-options").hidden = !checkbox.checked;
  error.hidden = true;
  if (!checkbox.checked) {
    piano.disable();
    return;
  }
  status.textContent = "Loading the piano…";
  try {
    await piano.enable();
    status.textContent = "Ready. Play a few notes to set the volume.";
  } catch {
    checkbox.checked = false;
    document.getElementById("sound-options").hidden = true;
    error.textContent = "Couldn't load the piano sound. Check your connection and switch it on again.";
    error.hidden = false;
  }
}

function startRun() {
  const config = currentConfig();
  listen();
  if (!recorder) return;

  document.getElementById("raw-log").innerHTML = "";
  document.getElementById("live-count").textContent = "0 notes";
  noteCount = 0;
  recorder.start();
  document.getElementById("expected-count").textContent = `of ${generateSequence(config).N * 2} in the full scale`;
  const beats = document.getElementById("beats");
  beats.hidden = !config.metronome;
  if (config.metronome) {
    metronome.onBeat = (beat) => [...beats.children].forEach((dot, i) => dot.classList.toggle("on", i === beat));
    metronome.start(config.bpm);
  }
  showScreen("run");
}

function stopRun() {
  if (!recorder?.recording) return;
  metronome.stop();
  const { events, pedalDetected } = recorder.stop();
  const config = currentConfig();

  if (events.length === 0) {
    showScreen("config");
    return;
  }

  const run = analyzeRun(config, events, pedalDetected);
  const { _detail, ...persistable } = run;
  const history = saveRun(persistable);
  lastRun = run;
  // Shown first: the loudness chart sizes itself to its card, which has no width while hidden.
  showScreen("report");
  renderReport(run, history);
}

function renderReport(run, history) {
  renderRunFacts(document.getElementById("run-facts"), run);
  renderFlags(document.getElementById("report-flags"), run);
  renderRadar(document.getElementById("radar"), run);
  renderSubmetrics(document.getElementById("submetric-bars"), run);
  renderPerHandTiming(document.getElementById("perhand-timing"), run);
  renderNoteStrip(document.getElementById("note-strip"), run);
  renderVelocityChart(document.getElementById("velocity-chart"), run);
  renderFindings(document.getElementById("findings-list"), generateFindings(run));
  const runs = analyzeHistory(history);
  renderPatterns(
    {
      note: document.getElementById("patterns-note"),
      list: document.getElementById("patterns-list"),
      thisRun: document.getElementById("this-run"),
    },
    findPatterns(runs),
    MIN_RUNS
  );
  renderProgress(document.getElementById("progress"), runs);
}

function exportHistory() {
  const blob = exportHistoryBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `scale-practice-history-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function init() {
  if (!isSupported()) {
    showScreen("unsupported");
    return;
  }
  showScreen("onboarding");

  document.getElementById("connect-btn").addEventListener("click", connectMidi);
  document.getElementById("device-select").addEventListener("change", () => {
    listen();
    validateConfig();
  });
  document.getElementById("sound-checkbox").addEventListener("change", toggleSound);
  document.getElementById("volume-input").addEventListener("input", (e) => piano.setVolume(e.target.value / 100));
  document.getElementById("bpm-input").addEventListener("input", validateConfig);
  document.getElementById("start-btn").addEventListener("click", startRun);
  document.getElementById("stop-btn").addEventListener("click", stopRun);
  document.getElementById("export-btn").addEventListener("click", exportHistory);
  document.getElementById("new-run-btn").addEventListener("click", () => {
    closeGuide();
    listen();
    showScreen("config");
  });
  document.getElementById("guide-btn").addEventListener("click", () => openGuide(lastRun));
  window.addEventListener("resize", () => {
    if (lastRun && !screens.report.hidden) renderVelocityChart(document.getElementById("velocity-chart"), lastRun);
  });
  initTooltips();
}

init();
