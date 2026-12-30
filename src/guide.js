// "How do I read this?": walks through the report one part at a time, pointing at each
// part on the page and explaining it using the player's own numbers.
import { describeMetrics, level } from "./metric-info.js";

export function buildSteps(run) {
  const metrics = describeMetrics(run).map((m) => ({
    target: `[data-metric="${m.key}"]`,
    title: m.label,
    status: level(m),
    paragraphs: m.closeness === null
      ? [m.what, "This one couldn't be measured for this run, so it's left blank. That isn't a bad result."]
      : [m.what, ...m.yours.split("\n")],
    tip: m.closeness === null ? null : m.tip,
  }));

  return [
    {
      target: "#findings-card",
      title: "Start here",
      paragraphs: [
        "These are your habits: up to three things that keep happening across your last 10 full runs, with the strongest first. If you only read one part of the report, read this one.",
        "It takes at least 3 runs to call something a habit, and 5 before the app will point to a single note, because anyone can slip once. When you fix a habit, it drops off the list. Slips from this run alone are under the heading below the list.",
      ],
    },
    {
      target: "#radar-card",
      title: "The big picture",
      paragraphs: [
        "Each spoke is one part of your playing. A point near the outer edge is close to the target, and a point near the middle is further away. Look for the dents.",
        "The edge is exact: every note right, hands 0 ms apart, perfectly even spacing. Nobody needs to reach it. What isn't known yet is how close is good for a real player, so how quickly a point moves inwards, and the On track, Getting there and Needs work labels, are sensible guesses. Read it as a guide, not a grade.",
      ],
    },
    ...metrics,
    {
      target: "#strip-card",
      title: "Note by note",
      paragraphs: [
        "This shows where things happened. Read it left to right, in the order you played. Pale squares were close to the target, amber ones were off, and dark red ones were furthest off. Grey means there was nothing to measure.",
        "Hover over a square, or tap it, to see the numbers. Timing looks at the space between that note and the next one, so the last note has none.",
      ],
    },
    {
      target: "#dynamics-card",
      title: "Your loudness, drawn out",
      paragraphs: [
        "Each line is one hand. The dashed line is the shape to aim for, stretched between the softest and loudest notes you played.",
        "The two solid lines should rise and fall with the dashed one. If a whole line sits below it but has the same shape, that hand is quieter, not badly shaped.",
      ],
    },
    {
      target: "#perhand-card",
      title: "Each hand on its own",
      paragraphs: [
        "Use this to see which hand a timing problem comes from. Tempo is average speed: plus means slower than you set, minus means faster. Drift is change during the run: plus means slowing down, minus means speeding up. Jitter is uneven spacing, where smaller is steadier.",
        "Compare one hand with the other. Don't compare them with Timing evenness above, which normally comes out lower because it averages the two hands.",
      ],
    },
    {
      target: "#history-card",
      title: "Your progress",
      paragraphs: [
        "What to work on tells you what to fix. This tells you whether it's working. Each small chart follows one measure over your last 20 full runs, and higher is closer to the target. A gap means it couldn't be measured that time.",
        "Improving and Slipping only appear when your last 3 runs differ from the earlier ones by more than your usual ups and downs.",
        "Runs played with the metronome don't count towards Timing evenness, Tempo or Connection consistency here, because the clicks do part of that work for you. They count for everything else.",
        "Your runs are saved only in this browser. Export them if you want a copy.",
      ],
    },
  ];
}

export function openGuide(run) {
  document.querySelector(".guide")?.close();
  const steps = buildSteps(run);
  const opener = document.activeElement;
  let index = 0;

  const panel = document.createElement("section");
  panel.className = "guide";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "guide-title");
  panel.innerHTML = `
    <div class="guide-top"><span class="guide-progress"></span><button class="guide-close" aria-label="Close guide">✕</button></div>
    <div class="guide-body" aria-live="polite">
      <div class="guide-heading"><h2 id="guide-title"></h2><span class="status"></span></div>
      <div class="guide-text"></div>
    </div>
    <div class="guide-nav"><button class="guide-back">Back</button><button class="guide-next primary"></button></div>`;
  const $ = (sel) => panel.querySelector(sel);

  const clearFocus = () => document.querySelectorAll(".guide-target").forEach((el) => el.classList.remove("guide-target"));
  const close = () => {
    clearFocus();
    panel.remove();
    document.body.classList.remove("guide-open");
    document.removeEventListener("keydown", onKey);
    opener?.focus?.({ preventScroll: true });
  };
  panel.close = close;

  const show = (i) => {
    index = i;
    const step = steps[i];
    $(".guide-progress").textContent = `${i + 1} of ${steps.length}`;
    $("#guide-title").textContent = step.title;
    const status = $(".status");
    status.hidden = !step.status;
    status.className = `status ${step.status?.key ?? ""}`;
    status.textContent = step.status?.text ?? "";
    const text = $(".guide-text");
    text.innerHTML = "";
    step.paragraphs.forEach((p) => {
      const el = document.createElement("p");
      el.textContent = p;
      text.appendChild(el);
    });
    if (step.tip) {
      const el = document.createElement("p");
      el.className = "guide-tip";
      el.textContent = `Try this: ${step.tip}`;
      text.appendChild(el);
    }
    $(".guide-body").scrollTop = 0;
    $(".guide-back").disabled = i === 0;
    $(".guide-next").textContent = i === steps.length - 1 ? "Done" : "Next";
    clearFocus();
    const target = document.querySelector(step.target);
    if (target) {
      target.classList.add("guide-target");
      target.scrollIntoView({ block: "start" });
    }
  };
  const next = () => (index === steps.length - 1 ? close() : show(index + 1));
  const back = () => index > 0 && show(index - 1);
  const onKey = (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") back();
  };

  $(".guide-close").addEventListener("click", close);
  $(".guide-next").addEventListener("click", next);
  $(".guide-back").addEventListener("click", back);
  document.addEventListener("keydown", onKey);
  document.body.appendChild(panel);
  document.body.classList.add("guide-open");
  show(0);
  $(".guide-next").focus({ preventScroll: true });
}

export function closeGuide() {
  document.querySelector(".guide")?.close();
}
