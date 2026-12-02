/**
 * The scanner belt of the audit-log scene (template "Scanner Comparison"). Rounded cards drift left on a belt. At the centre a
 * glowing line scans them: right of it a card is the readable log entry, at it the card dissolves into a cloud of dithered
 * particles, left of it the same area shows that entry's exact JSON. One requestAnimationFrame loop moves everything, directly
 * on the DOM nodes and one canvas, so React is not involved per frame. Hover slows the belt, a drag scrubs it with inertia
 * (dragging a card back to the right rebuilds it), a horizontal wheel pushes it. Everything here is decoration over the real
 * log below; the loop runs only while the scene is on screen and the tab is visible, and with reduced motion the belt only
 * moves when the person moves it.
 */

/** A small integer hash in [0, 1): the same input always gives the same number (so the dither is fixed to the card). */
const hash3 = (a: number, b: number, c: number): number => {
  let x =
    Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^
    Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^
    Math.imul(c + 0x165667b1, 0x27d4eb2f);
  x ^= x >>> 15;
  x = Math.imul(x, 0x2c1b3c6d);
  x ^= x >>> 12;
  x = Math.imul(x, 0x297a2d39);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
};
const mod = (n: number, m: number) => ((n % m) + m) % m;
const rgb = (hex: string): [number, number, number] => {
  const h = hex.trim().replace("#", "");
  const f = h.length === 3 ? h.replace(/./g, "$&$&") : h;
  return [
    Number.parseInt(f.slice(0, 2), 16) || 0,
    Number.parseInt(f.slice(2, 4), 16) || 0,
    Number.parseInt(f.slice(4, 6), 16) || 0,
  ];
};

export type BeltInfo = { bytes: number; fields: number };
export type Belt = {
  /** The scene is on screen and the tab is visible: the loop may run. */
  setActive(on: boolean): void;
  /** The person paused the drift. */
  setPaused(on: boolean): void;
  /** Re-measure and repaint (after a resize or a change of cards). */
  refresh(): void;
  destroy(): void;
};

type Options = {
  /** Motion is allowed: the belt drifts on its own (otherwise only a drag or a wheel moves it). */
  allowed: boolean;
  onInfo: (info: BeltInfo) => void;
};

export function createBelt(root: HTMLElement, canvas: HTMLCanvasElement, cards: readonly BeltInfo[], o: Options): Belt {
  const g = canvas.getContext("2d");
  let cardEls: HTMLElement[] = [];
  let codeEls: HTMLElement[] = [];
  let xs: number[] = [];
  let cuts: number[] = [];
  let W = 0;
  let H = 0;
  let cw = 0;
  let ch = 0;
  let top = 70;
  let radius = 0;
  let span = 0;
  let period = 1;
  let Lx = 0;
  let dpr = 1;
  let off = 0;
  let vel = 0;
  let hover = 0;
  let hovering = false;
  let dragging = false;
  let paused = false;
  let active = false;
  // destroy() is final: a late setActive or setPaused from a stale effect must not start the loop again
  let dead = false;
  let inited = false;
  let raf = 0;
  let last = 0;
  let lastX = 0;
  let lastT = 0;
  let shown = "";
  let hot = "#8248f3";
  let soft = "#d4bffe";
  let hr = 130;
  let hg = 72;
  let hb = 243;
  const buckets: number[][] = [[], [], []];

  function measure() {
    const box = root.getBoundingClientRect();
    W = box.width;
    H = box.height;
    const cs = getComputedStyle(root);
    hot = cs.getPropertyValue("--ad-hot").trim() || hot;
    soft = cs.getPropertyValue("--ad-spark").trim() || soft;
    [hr, hg, hb] = rgb(hot);
    cardEls = [...root.querySelectorAll<HTMLElement>(".ad-card")];
    codeEls = [...root.querySelectorAll<HTMLElement>(".ad-code")];
    xs = new Array(cardEls.length).fill(0);
    cuts = new Array(cardEls.length).fill(0);
    const c0 = cardEls[0];
    if (!c0 || W < 2) return;
    cw = c0.offsetWidth;
    ch = c0.offsetHeight;
    top = c0.offsetTop;
    radius = Number.parseFloat(getComputedStyle(c0).borderTopLeftRadius) || 0;
    span = cw + cw * (W < 760 ? 0.0833 : 0.1033);
    period = Math.max(span, span * cardEls.length);
    Lx = W / 2;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    if (!inited) {
      off = Lx - 0.38 * cw;
      inited = true;
    }
  }

  function paint() {
    const n = cardEls.length;
    if (!n || cw < 2) return;
    let crossing = -1;
    let crossCut = 0;
    for (let i = 0; i < n; i++) {
      const x = mod(off + i * span + span, period) - span;
      const cut = Math.min(cw, Math.max(0, Lx - x));
      const card = cardEls[i];
      const code = codeEls[i];
      xs[i] = x;
      cuts[i] = cut;
      const tf = `translate3d(${x.toFixed(2)}px,0,0)`;
      card.style.transform = tf;
      if (code) code.style.transform = tf;
      if (cut > 0) {
        const mask = `linear-gradient(90deg, transparent ${cut.toFixed(1)}px, #000 ${(cut + 26).toFixed(1)}px)`;
        card.style.clipPath = `inset(0 0 0 ${cut.toFixed(1)}px round 0 ${radius}px ${radius}px 0)`;
        card.style.maskImage = mask;
        card.style.webkitMaskImage = mask;
        if (code) {
          code.style.visibility = "visible";
          code.style.clipPath = `inset(0 ${(cw - cut).toFixed(1)}px 0 0)`;
        }
        if (cut < cw && crossing < 0) {
          crossing = i;
          crossCut = cut;
        }
      } else {
        card.style.clipPath = "";
        card.style.maskImage = "";
        card.style.webkitMaskImage = "";
        if (code) code.style.visibility = "hidden";
      }
    }
    if (crossing >= 0) {
      const info = cards[crossing % cards.length];
      if (info) {
        const bytes = Math.round(info.bytes * (crossCut / cw));
        const key = `${bytes}|${info.fields}`;
        if (key !== shown) {
          shown = key;
          o.onInfo({ bytes, fields: info.fields });
        }
      }
    }
    draw();
  }

  function draw() {
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const cell = 3;
    for (let i = 0; i < cardEls.length; i++) {
      const cut = cuts[i];
      const x = xs[i];
      if (cut <= 0 || x + cw <= Lx) continue;
      // haze: the line's glow spilling onto the card side
      const hw = Math.min(150, x + cw - Lx);
      const grad = g.createLinearGradient(Lx, 0, Lx + 150, 0);
      grad.addColorStop(0, `rgba(${hr},${hg},${hb},0.42)`);
      grad.addColorStop(1, `rgba(${hr},${hg},${hb},0)`);
      g.fillStyle = grad;
      g.fillRect(Lx, top, hw, ch);
      // dither: a grid fixed to the card, thinning out with the distance from the line
      const reach = 0.3 * cw;
      const rows = Math.ceil(ch / cell);
      const from = Math.max(0, Math.floor(cut / cell));
      const to = Math.min(Math.floor(cw / cell), Math.ceil((cut + reach) / cell));
      for (const b of buckets) b.length = 0;
      for (let gx = from; gx <= to; gx++) {
        const sx = x + gx * cell;
        const d = sx - Lx;
        if (d < 0 || d > reach) continue;
        const p = (1 - d / reach) ** 1.7;
        for (let row = -5; row < rows + 5; row++) {
          const inside = row >= 0 && row < rows;
          const limit = inside ? p * 0.92 : p * 0.08;
          const h = hash3(gx, row, i);
          if (h >= limit) continue;
          const t = h / limit;
          buckets[t < 0.22 ? 0 : t < 0.68 ? 1 : 2].push(sx, top + row * cell);
        }
      }
      const paints: [string, number][] = [
        [soft, 1],
        [hot, 0.95],
        [hot, 0.55],
      ];
      for (let k = 0; k < 3; k++) {
        const b = buckets[k];
        if (!b.length) continue;
        g.fillStyle = paints[k][0];
        g.globalAlpha = paints[k][1];
        for (let j = 0; j < b.length; j += 2) g.fillRect(b[j], b[j + 1], 2, 2);
      }
      g.globalAlpha = 1;
    }
    // sparks drift off the line, only while the belt is allowed to move on its own
    if (o.allowed && !paused && cuts.some((c) => c > 0 && c < cw)) {
      const t = performance.now() / 1000;
      g.fillStyle = soft;
      for (let k = 0; k < 18; k++) {
        const ph = (t * 0.5 + k / 18) % 1;
        g.globalAlpha = (1 - ph) * 0.85;
        g.fillRect(Lx + 3 + ph * 46 * (0.4 + hash3(k, 3, 9)), top + hash3(k, 5, 2) * ch, 2, 2);
      }
      g.globalAlpha = 1;
    }
  }

  function frame(now: number) {
    raf = 0;
    if (dead) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    const auto = o.allowed && !paused ? -0.075 * W : 0;
    hover += ((hovering ? 1 : 0) - hover) * Math.min(1, 4 * dt);
    if (!dragging) {
      // a pause brings the belt to rest within half a second; otherwise it eases back to the drift
      const k = paused ? 9 : 2.2;
      vel += (auto * (1 - 0.65 * hover) - vel) * (1 - Math.exp(-k * dt));
      off += vel * dt;
    }
    paint();
    if (active && (dragging || auto !== 0 || Math.abs(vel) > 0.4 || Math.abs((hovering ? 1 : 0) - hover) > 0.01)) {
      raf = requestAnimationFrame(frame);
    }
  }
  function schedule() {
    if (!dead && active && !raf) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  const enter = () => {
    hovering = true;
    schedule();
  };
  const leave = () => {
    hovering = false;
    schedule();
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    dragging = true;
    lastX = e.clientX;
    lastT = e.timeStamp;
    vel = 0;
    root.setPointerCapture(e.pointerId);
    root.dataset.drag = "";
    schedule();
  };
  const move = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    off += dx;
    vel = (dx / Math.max(8, e.timeStamp - lastT)) * 1000 * 0.8 + vel * 0.2;
    lastX = e.clientX;
    lastT = e.timeStamp;
    schedule();
  };
  const up = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
    delete root.dataset.drag;
    schedule();
  };
  const wheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    vel += -e.deltaX * 6;
    schedule();
  };
  root.addEventListener("pointerenter", enter);
  root.addEventListener("pointerleave", leave);
  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", up);
  root.addEventListener("wheel", wheel, { passive: true });

  measure();
  paint();

  return {
    setActive(on) {
      if (dead) return;
      active = on;
      if (on) schedule();
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    setPaused(on) {
      if (dead) return;
      paused = on;
      schedule();
      paint();
    },
    refresh() {
      if (dead) return;
      measure();
      paint();
    },
    destroy() {
      dead = true;
      active = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      root.removeEventListener("pointerenter", enter);
      root.removeEventListener("pointerleave", leave);
      root.removeEventListener("pointerdown", down);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerup", up);
      root.removeEventListener("pointercancel", up);
      root.removeEventListener("wheel", wheel);
    },
  };
}
