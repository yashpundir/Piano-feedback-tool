// One shared tooltip. Anything with a data-tip attribute gets it on hover, tap or focus.
let el = null;

export function showTip(text, x, y) {
  if (!el) {
    el = document.createElement("div");
    el.className = "tooltip";
    el.setAttribute("role", "tooltip");
    document.body.appendChild(el);
  }
  // Each line is its own paragraph. A blank line starts the notes, set apart by a divider.
  el.replaceChildren(...text.split("\n\n").map((section, i) => {
    const div = document.createElement("div");
    if (i > 0) div.className = "tip-notes";
    div.append(...section.split("\n").map((line) => {
      const p = document.createElement("p");
      p.textContent = line;
      return p;
    }));
    return div;
  }));
  el.hidden = false;
  const { width, height } = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(x - width / 2, document.documentElement.clientWidth - width - 8));
  const above = y - height - 10;
  el.style.left = `${left}px`;
  el.style.top = `${above < 8 ? y + 22 : above}px`;
}

export function hideTip() {
  if (el) el.hidden = true;
}

export function initTooltips() {
  const show = (e) => {
    const target = e.target.closest?.("[data-tip]");
    if (!target) return;
    const r = target.getBoundingClientRect();
    showTip(target.dataset.tip, r.left + r.width / 2, r.top);
  };
  const hide = (e) => e.target.closest?.("[data-tip]") && hideTip();
  document.addEventListener("pointerover", show);
  document.addEventListener("pointerout", hide);
  document.addEventListener("focusin", show);
  document.addEventListener("focusout", hide);
  document.addEventListener("scroll", hideTip, true);
  document.addEventListener("keydown", (e) => e.key === "Escape" && hideTip());
}
