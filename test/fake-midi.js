// Simulated piano for test/demo.html. Never loaded by the real app.
(() => {
  // Demo runs must not end up in the player's real history.
  const store = new Map();
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });

  const input = { name: "Simulated piano", onmidimessage: null };
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([["sim", input]]), onstatechange: null });

  // Small seeded generator, so a given player and seed always gives the same run.
  function random(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // timing: spread in ms. lead: ms the left hand is early. touch: velocity spread.
  // hold: note length as a fraction of the note spacing. drop: [hand, note index] missed.
  // heavy: [hand, note index, extra velocity], a habit that shows up in every run.
  const PLAYERS = {
    typical: {
      label: "Typical player", about: "Mostly fine, with a few habits to find",
      timing: 9, lead: 11, touch: 2.5, soft: 7, hold: 0.9, holdSpread: 0.08, slow: 1.03, heavy: ["R", 3, 14],
    },
    careful: {
      label: "Careful player", about: "Nearly perfect",
      timing: 4, lead: 2, touch: 0.6, soft: 1, hold: 0.99, holdSpread: 0.02, slow: 1.0,
    },
    beginner: {
      label: "Beginner", about: "Slow, uneven, hands apart",
      timing: 45, lead: 24, touch: 8, soft: 14, hold: 0.72, holdSpread: 0.2, slow: 1.12,
    },
    missed: {
      label: "One missed note", about: "Typical player who skips a note",
      timing: 9, lead: 11, touch: 2.5, soft: 7, hold: 0.9, holdSpread: 0.08, slow: 1.03, heavy: ["R", 3, 14], drop: ["R", 10],
    },
  };

  function buildMessages(player, seed) {
    const p = PLAYERS[player];
    const val = (id) => Number(document.getElementById(id).value);
    const T = 60000 / (val("bpm-input") * val("notes-per-beat-select"));
    const octaves = val("octaves-select");
    const interval = val("hand-interval-input");
    const rand = random(seed);
    const noise = () => rand() + rand() + rand() + rand() - 2; // roughly bell-shaped, about ±1
    const major = [0, 2, 4, 5, 7, 9, 11];
    const k = 7 * octaves;
    const messages = [];
    for (let i = 0; i <= 2 * k; i++) {
      const step = i <= k ? i : 2 * k - i;
      const pitch = 60 + 12 * Math.floor(step / 7) + major[step % 7];
      for (const hand of ["L", "R"]) {
        const lead = hand === "L" ? -p.lead : 0;
        const on = 400 + i * T * p.slow + lead + noise() * p.timing;
        const off = on + T * p.slow * (p.hold + noise() * p.holdSpread);
        const velocity = 42 + (step / k) * 52 - (hand === "L" ? p.soft : 0) + noise() * p.touch
          + (p.heavy && p.heavy[0] === hand && p.heavy[1] === i ? p.heavy[2] : 0);
        if (p.drop && p.drop[0] === hand && p.drop[1] === i) continue;
        const note = hand === "L" ? pitch - interval : pitch;
        messages.push({ at: on, data: [0x90, note, Math.max(1, Math.min(127, Math.round(velocity)))] });
        messages.push({ at: off, data: [0x80, note, 0] });
      }
    }
    return messages.sort((a, b) => a.at - b.at);
  }

  // Event times are set from the plan, not from when the browser timer happened to fire.
  function play({ player = "typical", seed = 1, instant = false } = {}) {
    const t0 = performance.now();
    const send = (m) => input.onmidimessage && input.onmidimessage({ data: m.data, timeStamp: t0 + m.at });
    const messages = buildMessages(player, seed);
    if (instant) messages.forEach(send);
    else messages.forEach((m) => setTimeout(() => send(m), m.at));
    return messages[messages.length - 1].at;
  }

  // Puts finished runs into the demo's own history, one a day up to yesterday.
  async function addPastRuns(player, count) {
    const { analyzeRun } = await import("../src/run.js");
    const { saveRun } = await import("../src/storage.js");
    const val = (id) => Number(document.getElementById(id).value);
    const config = {
      root: "C", mode: "major", octaves: val("octaves-select"), bpm: val("bpm-input"),
      notesPerBeat: val("notes-per-beat-select"), handInterval: val("hand-interval-input"), metronome: false,
    };
    for (let n = 0; n < count; n++) {
      const open = new Map();
      const events = [];
      for (const { at, data } of buildMessages(player, 100 + n)) {
        if (data[0] === 0x90) open.set(data[1], { pitch: data[1], velocity: data[2], onset: at });
        else events.push({ ...open.get(data[1]), offset: at });
      }
      const { _detail, ...run } = analyzeRun(config, events, false);
      saveRun({ ...run, timestamp: Date.now() - (count - n) * 86400000 });
    }
  }
  window.simulatedPiano = { play, addPastRuns, players: Object.keys(PLAYERS) };

  // ?bare: no demo controls, for scripts that drive simulatedPiano directly.
  if (new URLSearchParams(location.search).has("bare")) return;

  window.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = `
      .demo-bar { background: var(--gold); color: var(--olive-900); text-align: center; padding: 0.6rem 1rem; }
      .demo-box { border: 2px dashed var(--olive-300); border-radius: 12px; padding: 1rem; margin: 0 0 1.4rem; }
      .demo-box legend { font-weight: 600; padding: 0 0.4rem; }
      .demo-players { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 0.6rem; }
      .demo-box label { display: flex; gap: 0.6rem; align-items: baseline; cursor: pointer; }
      .demo-box small { display: block; }
      .demo-past { margin-top: 0.9rem; padding-top: 0.9rem; border-top: 1px solid var(--border); }
      .demo-status { font-weight: 600; }`;
    document.head.appendChild(style);

    const bar = document.createElement("div");
    bar.className = "demo-bar";
    bar.innerHTML = "<strong>Demo.</strong> A pretend piano is plugged in, so you can try everything without a keyboard. Nothing here is saved.";
    document.body.prepend(bar);

    // The choice appears where it is needed: on the set-up screen, just above Start run.
    const box = document.createElement("fieldset");
    box.className = "demo-box";
    box.innerHTML = `<legend>Demo: who should play the scale?</legend>
      <div class="demo-players">${Object.entries(PLAYERS).map(([key, p], i) =>
        `<label><input type="radio" name="demo-player" value="${key}" ${i ? "" : "checked"} /><span>${p.label}<small>${p.about}</small></span></label>`).join("")}</div>
      <label class="demo-past"><input type="checkbox" id="demo-past" checked /><span>Pretend this player has already done 9 runs<small>The report needs a few runs before it can spot habits.</small></span></label>`;
    const start = document.getElementById("start-btn");
    start.before(box);
    const tempo = document.getElementById("bpm-input");
    tempo.value = 80;

    const status = document.createElement("p");
    status.className = "demo-status";
    const stop = document.getElementById("stop-btn");
    stop.before(status);

    let seed = 1;
    let seededFor = null;
    let timer = null;
    start.addEventListener("click", async () => {
      const player = box.querySelector("[name=demo-player]:checked").value;
      const past = document.getElementById("demo-past").checked;
      const wanted = past ? player : "none";
      if (seededFor !== wanted) {
        store.clear(); // a different player has a different history
        seededFor = wanted;
        if (past) await addPastRuns(player, 9);
      }
      status.textContent = `${PLAYERS[player].label} is playing…`;
      const length = play({ player, seed: seed++ });
      clearTimeout(timer);
      timer = setTimeout(() => { status.textContent = "Finished. Press Stop to see the report."; }, length);
    });
    stop.addEventListener("click", () => clearTimeout(timer));
  });
})();
