/* ClimoraWeather — Weather FX: geanimeerde hero-scènes (canvas-deeltjes).
 * Gelaagd zoals Apple Weather / One UI: kleurgradiënt als basis, daarboven
 * drijvende wolken, regen/sneeuw-deeltjes, mist, sterren en bliksem.
 * Respecteert prefers-reduced-motion en pauzeert als de hero verborgen is. */
(function () {
  "use strict";

  const canvas = () => document.getElementById("hero-fx");
  const reducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const state = {
    kind: null, night: false, raf: 0, last: 0, t: 0,
    w: 0, h: 0, dpr: 1,
    clouds: [], drops: [], flakes: [], stars: [], bands: [],
    flash: 0, nextFlash: 0,
  };

  function kindFor(code, day) {
    if (!day) return "night";
    if (code === 0) return "clear";
    if (code === 1 || code === 2) return "partly";
    if (code === 45 || code === 48) return "fog";
    if (code === 3) return "cloudy";
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
    if (code >= 95) return "storm";
    if (code >= 51 && code <= 57) return "drizzle";
    return "rain";
  }

  const rand = (a, b) => a + Math.random() * (b - a);

  function makeCloud(dark) {
    return { x: rand(-0.2, 1), y: rand(0.02, 0.5), s: rand(0.16, 0.34), v: rand(0.004, 0.012), dark: !!dark, a: rand(0.10, 0.22) };
  }
  function makeDrop(fast) {
    return { x: Math.random(), y: Math.random(), v: fast ? rand(0.9, 1.5) : rand(0.45, 0.8), l: rand(8, 18), a: rand(0.25, 0.5) };
  }
  function makeFlake() {
    return { x: Math.random(), y: Math.random(), v: rand(0.03, 0.08), r: rand(1, 2.6), p: rand(0, Math.PI * 2), a: rand(0.4, 0.85) };
  }
  function makeStar() {
    return { x: Math.random(), y: rand(0, 0.75), r: rand(0.5, 1.5), p: rand(0, Math.PI * 2), s: rand(0.4, 1.4), a: rand(0.3, 0.8) };
  }

  function build() {
    const k = state.kind;
    state.clouds = []; state.drops = []; state.flakes = []; state.stars = []; state.bands = [];
    state.flash = 0; state.nextFlash = state.t + rand(3, 7);
    const wet = k === "rain" || k === "drizzle" || k === "storm" || k === "snow";
    if (k === "partly") state.clouds = [makeCloud(), makeCloud(), makeCloud()];
    if (k === "cloudy") state.clouds = Array.from({ length: 5 }, () => makeCloud(true));
    if (k === "rain" || k === "drizzle") state.clouds = [makeCloud(true), makeCloud(true)];
    if (k === "snow" || k === "storm") state.clouds = Array.from({ length: 4 }, () => makeCloud(true));
    if (k === "drizzle") state.drops = Array.from({ length: 30 }, () => makeDrop(false));
    if (k === "rain") state.drops = Array.from({ length: 80 }, () => makeDrop(false));
    if (k === "storm") state.drops = Array.from({ length: 130 }, () => makeDrop(true));
    if (k === "snow") state.flakes = Array.from({ length: 60 }, makeFlake);
    if (k === "fog") state.bands = Array.from({ length: 4 }, () => ({ y: rand(0.1, 0.9), h: rand(0.08, 0.2), v: rand(0.005, 0.015), x: Math.random(), a: rand(0.05, 0.12) }));
    if (state.night || k === "clear" || k === "partly") state.stars = state.night ? Array.from({ length: 70 }, makeStar) : [];
    if (wet && state.night) state.stars = Array.from({ length: 30 }, makeStar);
  }

  function resize() {
    const c = canvas();
    if (!c) return;
    const rect = c.getBoundingClientRect();
    state.dpr = Math.min(2, window.devicePixelRatio || 1);
    state.w = Math.max(1, rect.width);
    state.h = Math.max(1, rect.height);
    c.width = Math.round(state.w * state.dpr);
    c.height = Math.round(state.h * state.dpr);
    const ctx = c.getContext("2d");
    if (ctx) ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  }

  function drawCloud(ctx, cl) {
    const x = cl.x * state.w, y = cl.y * state.h, r = cl.s * state.w;
    const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
    const col = cl.dark ? "30,41,59" : "255,255,255";
    g.addColorStop(0, `rgba(${col},${cl.a})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function frame(now) {
    state.raf = requestAnimationFrame(frame);
    const c = canvas();
    if (!c || c.offsetParent === null) { state.last = now; return; }
    const dt = Math.min(0.05, (now - (state.last || now)) / 1000);
    state.last = now;
    state.t += dt;
    const ctx = c.getContext("2d");
    if (!ctx || !state.w) return;
    ctx.clearRect(0, 0, state.w, state.h);
    const k = state.kind, W = state.w, H = state.h, t = state.t;

    if (k === "clear" || k === "partly") {
      const pulse = 0.10 + Math.sin(t * 0.5) * 0.03;
      const g = ctx.createRadialGradient(W * 0.82, H * 0.12, 10, W * 0.82, H * 0.12, W * 0.55);
      g.addColorStop(0, `rgba(255,224,150,${pulse})`);
      g.addColorStop(1, "rgba(255,224,150,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    if (state.night) {
      const g = ctx.createRadialGradient(W * 0.15, H * 0.15, 8, W * 0.15, H * 0.15, W * 0.4);
      g.addColorStop(0, "rgba(200,215,255,0.10)");
      g.addColorStop(1, "rgba(200,215,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      for (const s of state.stars) {
        const a = s.a * (0.55 + 0.45 * Math.sin(t * s.s + s.p));
        ctx.fillStyle = `rgba(255,255,255,${Math.max(0, a)})`;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (const b of state.bands) {
      b.x += b.v * dt;
      if (b.x > 1.4) b.x = -0.4;
      const x = b.x * W, y = b.y * H, hh = b.h * H;
      const g = ctx.createLinearGradient(x - W * 0.4, 0, x + W * 0.4, 0);
      g.addColorStop(0, "rgba(226,232,240,0)");
      g.addColorStop(0.5, `rgba(226,232,240,${b.a})`);
      g.addColorStop(1, "rgba(226,232,240,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - W * 0.4, y, W * 0.8, hh);
    }
    for (const cl of state.clouds) {
      cl.x += cl.v * dt;
      if (cl.x > 1.35) { cl.x = -0.35; cl.y = rand(0.02, 0.5); }
      drawCloud(ctx, cl);
    }
    ctx.lineCap = "round";
    for (const d of state.drops) {
      d.y += d.v * dt;
      d.x += d.v * dt * 0.06;
      if (d.y > 1.05) { d.y = -0.05; d.x = Math.random(); }
      if (d.x > 1.05) d.x = 0;
      const x = d.x * W, y = d.y * H;
      ctx.strokeStyle = `rgba(190,220,255,${d.a})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - d.l * 0.18, y + d.l);
      ctx.stroke();
    }
    for (const f of state.flakes) {
      f.y += f.v * dt;
      f.p += dt;
      if (f.y > 1.05) { f.y = -0.05; f.x = Math.random(); }
      const x = (f.x + Math.sin(f.p) * 0.02) * W, y = f.y * H;
      ctx.fillStyle = `rgba(255,255,255,${f.a})`;
      ctx.beginPath();
      ctx.arc(x, y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (k === "storm") {
      if (t > state.nextFlash) { state.flash = 0.85; state.nextFlash = t + rand(4, 9); }
      if (state.flash > 0.01) {
        ctx.fillStyle = `rgba(255,255,255,${state.flash})`;
        ctx.fillRect(0, 0, W, H);
        state.flash *= Math.exp(-dt * 7);
      }
    }
  }

  function start() {
    if (state.raf || reducedMotion()) return;
    state.last = 0;
    state.raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
  }

  let ro = null;
  function observe() {
    const c = canvas();
    if (!c || ro || typeof ResizeObserver === "undefined") return;
    ro = new ResizeObserver(() => { if (state.kind) resize(); });
    ro.observe(c);
  }

  function setScene(code, isDay) {
    const kind = kindFor(code, isDay);
    const night = !isDay;
    if (!canvas()) return;
    observe();
    if (kind === state.kind && night === state.night && state.raf) return;
    state.kind = kind; state.night = night;
    resize();
    build();
    const c = canvas();
    const ctx = c && c.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, state.w, state.h);
    if (reducedMotion()) { stop(); return; }
    start();
  }

  window.addEventListener("resize", () => { if (state.kind) resize(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else if (state.kind && !reducedMotion()) start();
  });

  window.ClimoraWeatherFX = { setScene, stop };
})();
