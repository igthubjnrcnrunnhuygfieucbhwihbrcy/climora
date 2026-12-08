/* ClimoraWeather — lichte canvas-grafieken (geen dependency). */
(function () {
  "use strict";

  /* Eén palet voor ALLE grafieken — sluit aan op het Glass Sky-thema */
  const PAL = {
    grid: "rgba(37, 99, 235, 0.09)",
    label: "#5b6b8c",
    band: "rgba(59, 130, 246, 0.14)",
    area: "rgba(59, 130, 246, 0.12)",
    bar: "rgba(59, 130, 246, 0.45)",
    barHot: "rgba(37, 99, 235, 0.6)",
    tmaxTop: "#3b82f6", tmaxBottom: "#60a5fa", tmin: "#93c5fd",
    sun: "#f59e0b", sunFill: "rgba(245, 158, 11, 0.16)",
    track: "rgba(37, 99, 235, 0.18)", axis: "rgba(37, 99, 235, 0.10)",
    font: '10px "Nunito", system-ui',
  };

  function setupCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    /* breedte: eerst zichtbare ouder, dan canvas zelf, anders nette fallback
       (belangrijk: nooit negatief — dat drukte de grafiek in elkaar) */
    const pw = canvas.parentElement ? canvas.parentElement.clientWidth : 0;
    const cw = canvas.clientWidth || 0;
    const width = pw > 20 ? pw - 2 : (cw > 20 ? cw : 640);
    const height = parseInt(canvas.getAttribute("height"), 10) || 180;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  /* Temperatuurverloop met onzekerheidsband (P10–P90) */
  function drawTempChart(canvas, points, opts) {
    const o = opts || {};
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    if (!points || points.length < 2) return;

    const padL = 34, padR = 10, padT = 14, padB = 26;
    const iw = width - padL - padR, ih = height - padT - padB;

    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      for (const v of [p.tmin, p.tmax, p.p10, p.p90]) {
        if (v == null) continue;
        lo = Math.min(lo, v); hi = Math.max(hi, v);
      }
    }
    if (!isFinite(lo)) return;
    const pad = Math.max(1, (hi - lo) * 0.12);
    lo -= pad; hi += pad;

    const x = i => padL + (i / (points.length - 1)) * iw;
    const y = v => padT + (1 - (v - lo) / (hi - lo)) * ih;

    const cGrid = PAL.grid, cLabel = PAL.label, cBand = PAL.band, cMin = PAL.tmin;
    const grad = ctx.createLinearGradient(0, padT, 0, padT + ih);
    grad.addColorStop(0, PAL.tmaxTop);
    grad.addColorStop(1, PAL.tmaxBottom);
    const cMax = grad;

    /* gridlijnen */
    ctx.strokeStyle = cGrid;
    ctx.fillStyle = cLabel;
    ctx.font = PAL.font;
    ctx.lineWidth = 1;
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const v = lo + (hi - lo) * s / steps;
      const yy = y(v);
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(width - padR, yy); ctx.stroke();
      ctx.fillText(Math.round(v) + "°", 4, yy + 3);
    }

    /* band */
    const hasBand = points.some(p => p.p10 != null && p.p90 != null);
    if (hasBand) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < points.length; i++) {
        const v = points[i].p90 != null ? points[i].p90 : points[i].tmax;
        if (!started) { ctx.moveTo(x(i), y(v)); started = true; } else ctx.lineTo(x(i), y(v));
      }
      for (let i = points.length - 1; i >= 0; i--) {
        const v = points[i].p10 != null ? points[i].p10 : points[i].tmin;
        ctx.lineTo(x(i), y(v));
      }
      ctx.closePath();
      ctx.fillStyle = cBand;
      ctx.fill();
    }

    /* lijnen */
    const line = (key, color) => {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < points.length; i++) {
        const v = points[i][key];
        if (v == null) continue;
        if (!started) { ctx.moveTo(x(i), y(v)); started = true; } else ctx.lineTo(x(i), y(v));
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    };
    /* Neerslagstaven (24-uursweergave) */
    const hasPrecip = points.some(p => p.precip != null && p.precip > 0);
    if (hasPrecip) {
      const maxP = Math.max(...points.map(p => p.precip || 0));
      const barW = Math.max(2, iw / points.length - 2);
      for (let i = 0; i < points.length; i++) {
        const p = points[i].precip || 0;
        if (p <= 0) continue;
        const bh = Math.max(3, (p / maxP) * ih * 0.35);
        ctx.fillStyle = PAL.bar;
        ctx.fillRect(x(i) - barW / 2, padT + ih - bh, barW, bh);
      }
    }

    /* Enkele reeks (24-uursweergave): vulling onder de lijn */
    const single = points.every(p => p.tmin == null);
    if (single) {
      ctx.beginPath();
      ctx.moveTo(x(0), y(points[0].tmax != null ? points[0].tmax : lo));
      for (let i = 1; i < points.length; i++) ctx.lineTo(x(i), y(points[i].tmax != null ? points[i].tmax : lo));
      ctx.lineTo(x(points.length - 1), padT + ih);
      ctx.lineTo(x(0), padT + ih);
      ctx.closePath();
      ctx.fillStyle = PAL.area;
      ctx.fill();
    }

    line("tmax", cMax);
    line("tmin", cMin);

    /* x-labels */
    ctx.fillStyle = cLabel;
    const step = Math.ceil(points.length / 8);
    for (let i = 0; i < points.length; i += step) {
      const lbl = points[i].label || "";
      ctx.fillText(lbl, x(i) - 10, height - 8);
    }
  }

  /* Uurlijke neerslagstaven + temperatuurlijn */
  function drawHourlyChart(canvas, hours, opts) {
    const o = opts || {};
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    if (!hours || hours.length < 2) return;

    const padL = 34, padR = 10, padT = 12, padB = 24;
    const iw = width - padL - padR, ih = height - padT - padB;

    const temps = hours.map(h => h.temp).filter(v => v != null);
    const maxPrecip = Math.max(1, ...hours.map(h => h.precip || 0));
    let lo = Math.min(...temps), hi = Math.max(...temps);
    const pad = Math.max(1, (hi - lo) * 0.15); lo -= pad; hi += pad;

    const x = i => padL + (i / (hours.length - 1)) * iw;
    const yT = v => padT + (1 - (v - lo) / (hi - lo)) * ih;

    /* neerslagstaven */
    const barW = Math.max(1.5, iw / hours.length - 1);
    for (let i = 0; i < hours.length; i++) {
      const p = hours[i].precip || 0;
      if (p <= 0) continue;
      const bh = (p / maxPrecip) * ih * 0.5;
      ctx.fillStyle = PAL.bar;
      ctx.fillRect(x(i) - barW / 2, padT + ih - bh, barW, bh);
    }

    /* temp-lijn */
    ctx.beginPath();
    for (let i = 0; i < hours.length; i++) {
      if (hours[i].temp == null) continue;
      const px = x(i), py = yT(hours[i].temp);
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    const grad = ctx.createLinearGradient(0, padT, 0, padT + ih);
    grad.addColorStop(0, PAL.tmaxTop);
    grad.addColorStop(1, PAL.tmaxBottom);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();

    /* labels */
    ctx.fillStyle = o.light ? "#64748b" : "#8fa3bf";
    ctx.font = PAL.font;
    const step = Math.ceil(hours.length / 8);
    for (let i = 0; i < hours.length; i += step) {
      ctx.fillText(hours[i].label || "", x(i) - 12, height - 8);
    }
    ctx.fillText(Math.round(hi) + "°", 4, yT(hi) + 3);
    ctx.fillText(Math.round(lo) + "°", 4, yT(lo) + 3);
  }

  /* Zonboog: zonsopgang tot zonsondergang met huidige zonnestand */
  function drawSunArc(canvas, riseMin, setMin, nowMin, opts) {
    const cTrack = PAL.track, cAxis = PAL.axis, cLabel = PAL.label;
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    if (riseMin == null || setMin == null || setMin <= riseMin) return;

    const padX = 18, padT = 16, padB = 22;
    const iw = width - padX * 2, ih = height - padT - padB;
    const baseY = padT + ih;

    ctx.strokeStyle = cAxis;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padX, baseY); ctx.lineTo(width - padX, baseY); ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(padX, baseY);
    ctx.quadraticCurveTo(width / 2, padT - ih * 0.55, width - padX, baseY);
    ctx.strokeStyle = cTrack;
    ctx.lineWidth = 2;
    ctx.stroke();

    const now = nowMin != null ? Math.min(Math.max(nowMin, riseMin), setMin) : riseMin;
    const t = (now - riseMin) / (setMin - riseMin);
    const px = padX + t * iw;
    const py = baseY - (1 - Math.pow(2 * t - 1, 2)) * ih;

    ctx.beginPath();
    ctx.moveTo(padX, baseY);
    ctx.quadraticCurveTo(width / 2, padT - ih * 0.55, px, py);
    ctx.lineTo(px, baseY);
    ctx.closePath();
    ctx.fillStyle = PAL.sunFill;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, 6.5, 0, Math.PI * 2);
    const sg = ctx.createRadialGradient(px - 2, py - 2, 1, px, py, 7);
    sg.addColorStop(0, "#fcd34d");
    sg.addColorStop(1, PAL.sun);
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = cLabel;
    ctx.font = PAL.font;
    ctx.fillText("0 uur", padX, height - 6);
    const lbl = Math.round((setMin - riseMin) / 60 * 10) / 10 + " uur";
    ctx.fillText(lbl, width / 2 - 14, height - 6);
    ctx.fillText("24 uur", width - padX - 28, height - 6);
  }

    /* Monotone kubische spline (Fritsch–Carlson): glad zonder te overshooten. */
  function splineTo(ctx, xs, ys, noMove) {
    const n = xs.length;
    if (n < 2) return;
    if (n === 2) {
      if (!noMove) ctx.moveTo(xs[0], ys[0]);
      ctx.lineTo(xs[1], ys[1]);
      return;
    }
    const d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
      if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    if (!noMove) ctx.moveTo(xs[0], ys[0]);
    for (let i = 0; i < n - 1; i++) {
      const h = xs[i + 1] - xs[i];
      ctx.bezierCurveTo(xs[i] + h / 3, ys[i] + m[i] * h / 3, xs[i + 1] - h / 3, ys[i + 1] - m[i + 1] * h / 3, xs[i + 1], ys[i + 1]);
    }
  }

  function lineVals(points, key, x, y) {
    const xs = [], ys = [];
    points.forEach((p, i) => { const v = p[key]; if (Number.isFinite(v)) { xs.push(x(i)); ys.push(y(v)); } });
    return { xs, ys };
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* 40-daagse meteogram: gladde max/min-lijnen, dagelijkse band, modelspreiding
     (P10–P90) als gradiëntplume, schakelbaar klimaatnormaal, regime-zones,
     neerslagbalkjes en hover/klik-synchronisatie met de dagenlijst. */
  function drawForecastChart(canvas, points, opts) {
    if (!canvas || !points || points.length < 2) return;
    const o = opts || {};
    const st = canvas._fchart || (canvas._fchart = { hover: -1, showClim: true });
    st.showClim = o.showClim !== false;
    st.points = points;
    st.opts = o;
    if (!canvas._fchartWired) {
      canvas._fchartWired = true;
      canvas.addEventListener("mousemove", ev => {
        const s = canvas._fchart;
        if (!s || !s.points) return;
        const r = canvas.getBoundingClientRect();
        if (!r.width) return;
        const rel = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        const idx = Math.round(rel * (s.points.length - 1));
        if (idx !== s.hover) { s.hover = idx; render40(canvas); }
      });
      canvas.addEventListener("mouseleave", () => {
        const s = canvas._fchart;
        if (s && s.hover !== -1) { s.hover = -1; render40(canvas); }
      });
      canvas.addEventListener("click", () => {
        const s = canvas._fchart;
        if (s && s.hover >= 0 && s.opts && typeof s.opts.onSelect === "function") s.opts.onSelect(s.hover);
      });
    }
    render40(canvas);
  }

  function render40(canvas) {
    const st = canvas._fchart;
    if (!st || !st.points) return;
    const o = st.opts, points = st.points;
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    const values = [];
    points.forEach(p => [p.tmin, p.tmax, p.p10, p.p90].forEach(v => { if (Number.isFinite(v)) values.push(v); }));
    (o.clim || []).forEach(v => { if (Number.isFinite(v)) values.push(v); });
    if (!values.length) return;

    let lo = Math.floor((Math.min(...values) - 1) / 5) * 5;
    let hi = Math.ceil((Math.max(...values) + 1) / 5) * 5;
    if (hi <= lo) hi = lo + 5;
    const padL = 39, padR = 14, padT = 18, padB = 44;
    const iw = Math.max(10, width - padL - padR), ih = Math.max(10, height - padT - padB);
    const x = i => padL + (i / (points.length - 1)) * iw;
    const y = v => padT + (1 - (v - lo) / (hi - lo)) * ih;
    const grid = o.light ? "rgba(74,112,163,.13)" : "rgba(151,177,211,.13)";
    const label = o.light ? "#72849c" : "#9aadc6";
    const high = "#f28a45", low = "#438ce8";

    ctx.font = '10px "Nunito", system-ui';
    ctx.lineWidth = 1;
    ctx.strokeStyle = grid;
    ctx.fillStyle = label;
    for (let s = 0; s <= 4; s++) {
      const v = lo + (hi - lo) * s / 4;
      const yy = y(v);
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(width - padR, yy); ctx.stroke();
      ctx.fillText(`${Math.round(v)}°`, 4, yy + 3);
    }

    const split = Number.isFinite(o.splitIndex) ? Math.max(1, Math.min(points.length - 1, o.splitIndex)) : points.length;

    /* Regime-zones (dag 17–40): zachte om-en-om tinting met korte zonelabels. */
    if (typeof o.regimeName === "function" && split < points.length) {
      let s0 = split, zone = 0;
      for (let i = split + 1; i <= points.length; i++) {
        if (i < points.length && points[i].regime === points[s0].regime) continue;
        const x0 = x(Math.max(0, s0 - .5)), x1 = x(i - .5);
        ctx.fillStyle = o.light
          ? (zone % 2 ? "rgba(120,150,200,.05)" : "rgba(120,150,200,.10)")
          : (zone % 2 ? "rgba(160,190,230,.05)" : "rgba(160,190,230,.11)");
        ctx.fillRect(x0, padT, x1 - x0, ih);
        const key0 = points[s0].regime;
        if (x1 - x0 >= 64 && key0) {
          ctx.fillStyle = label;
          ctx.font = '700 9px "Nunito", system-ui';
          ctx.textAlign = "center";
          let nm = String(o.regimeName(key0));
          if (ctx.measureText(nm).width > x1 - x0 - 8) {
            while (nm.length > 4 && ctx.measureText(nm + "…").width > x1 - x0 - 8) nm = nm.slice(0, -1);
            nm += "…";
          }
          ctx.fillText(nm, (x0 + x1) / 2, padT + 10);
        }
        zone++; s0 = i;
      }
    }

    /* Modelspreiding dag 1–16: gladde gradiëntplume (P90 boven, P10 onder). */
    const band = points.slice(0, split);
    const bUp = lineVals(band, "p90", x, y);
    const bDn = lineVals(band, "p10", x, y);
    if (bUp.xs.length > 1 && bDn.xs.length > 1) {
      ctx.beginPath();
      splineTo(ctx, bUp.xs, bUp.ys);
      splineTo(ctx, bDn.xs.slice().reverse(), bDn.ys.slice().reverse(), true);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, padT, 0, padT + ih);
      g.addColorStop(0, o.light ? "rgba(96,152,255,.26)" : "rgba(110,160,255,.30)");
      g.addColorStop(1, o.light ? "rgba(96,152,255,.07)" : "rgba(110,160,255,.10)");
      ctx.fillStyle = g;
      ctx.fill();
    }

    /* Dagelijkse band tussen maximum en minimum over alle 40 dagen. */
    const up = lineVals(points, "tmax", x, y);
    const dn = lineVals(points, "tmin", x, y);
    if (up.xs.length > 1 && dn.xs.length > 1) {
      ctx.beginPath();
      splineTo(ctx, up.xs, up.ys);
      splineTo(ctx, dn.xs.slice().reverse(), dn.ys.slice().reverse(), true);
      ctx.closePath();
      const rg = ctx.createLinearGradient(0, padT, 0, padT + ih);
      rg.addColorStop(0, o.light ? "rgba(242,138,69,.10)" : "rgba(242,138,69,.13)");
      rg.addColorStop(1, o.light ? "rgba(67,140,232,.10)" : "rgba(67,140,232,.13)");
      ctx.fillStyle = rg;
      ctx.fill();
    }

    /* Klimaatnormaal: gestippelde referentiecurve (schakelbaar via de legenda). */
    if (st.showClim && o.clim) {
      const cl = lineVals(points.map((p, i) => ({ clim: o.clim[i] })), "clim", x, y);
      if (cl.xs.length > 1) {
        ctx.beginPath();
        splineTo(ctx, cl.xs, cl.ys);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = o.light ? "rgba(96,116,140,.75)" : "rgba(172,192,216,.8)";
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    const drawLine = key => {
      const lp = lineVals(points, key, x, y);
      if (lp.xs.length < 2) return;
      ctx.beginPath();
      splineTo(ctx, lp.xs, lp.ys);
      ctx.strokeStyle = key === "tmax" ? high : low;
      ctx.lineWidth = 2.8;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    };
    drawLine("tmax");
    drawLine("tmin");

    /* Overgang tussen verwachting en lange-termijnregimes. */
    if (split < points.length) {
      const sx = x(split - .5);
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = o.light ? "rgba(89,116,153,.55)" : "rgba(157,180,210,.55)";
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(sx, padT); ctx.lineTo(sx, padT + ih); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = label;
      ctx.textAlign = "center";
      ctx.font = '700 9px "Nunito", system-ui';
      ctx.fillText(o.splitLabel || "Long range", Math.min(width - 48, sx + 48), padT + 22);
      ctx.restore();
    }

    /* Neerslagkans als subbalkjes langs de onderkant. */
    const barBase = height - 20;
    ctx.fillStyle = o.light ? "rgba(76,145,232,.30)" : "rgba(110,165,255,.34)";
    points.forEach((p, i) => {
      if (!Number.isFinite(p.precip) || p.precip <= 0.01) return;
      const bh = Math.max(2, p.precip * 17);
      ctx.fillRect(x(i) - 2.2, barBase - bh, 4.4, bh);
    });

    /* Hover: markeer de dichtstbijzijnde dag met stippen en een tooltip. */
    if (st.hover >= 0 && st.hover < points.length) {
      const hx = x(st.hover), p = points[st.hover];
      ctx.strokeStyle = o.light ? "rgba(60,90,140,.35)" : "rgba(200,215,235,.4)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, barBase); ctx.stroke();
      [["tmax", high], ["tmin", low]].forEach(([k, c]) => {
        const v = p[k];
        if (!Number.isFinite(v)) return;
        ctx.beginPath(); ctx.arc(hx, y(v), 3.4, 0, Math.PI * 2);
        ctx.fillStyle = c; ctx.fill();
        ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.4; ctx.stroke();
      });
      const lines = [];
      if (p.date) lines.push(p.date.slice(5).replace("-", "/"));
      if (Number.isFinite(p.tmax) && Number.isFinite(p.tmin)) lines.push(`${Math.round(p.tmax)}° / ${Math.round(p.tmin)}°`);
      if (Number.isFinite(p.precip) && p.precip > 0.02) lines.push(`${Math.round(p.precip * 100)}%`);
      if (lines.length) {
        ctx.font = '700 10px "Nunito", system-ui';
        const tw = Math.max(...lines.map(l => ctx.measureText(l).width)) + 14;
        const th = lines.length * 13 + 8;
        let bx = hx + 8;
        if (bx + tw > width - 4) bx = hx - tw - 8;
        const by = padT + 2;
        ctx.fillStyle = o.light ? "rgba(255,255,255,.94)" : "rgba(23,33,51,.94)";
        ctx.strokeStyle = o.light ? "rgba(120,150,190,.4)" : "rgba(150,175,205,.35)";
        rr(ctx, bx, by, tw, th, 7);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = o.light ? "#33455f" : "#dbe6f5";
        ctx.textAlign = "left";
        lines.forEach((l, j) => ctx.fillText(l, bx + 7, by + 15 + j * 13));
      }
    }

    /* x-as labels worden door de aanroeper geselecteerd; zo blijven ze leesbaar op mobiel. */
    ctx.fillStyle = label;
    ctx.font = '10px "Nunito", system-ui';
    ctx.textAlign = "center";
    points.forEach((p, i) => {
      if (!p.label) return;
      const xx = Math.max(padL + 15, Math.min(width - padR - 15, x(i)));
      ctx.fillText(p.label, xx, height - 8);
    });
  }

/* Opnieuw tekenen met de laatst gebruikte data/opties (o.a. voor de klimaatnormaal-schakelaar). */
function redrawForecast(canvas) {
  if (canvas && canvas._fchart && canvas._fchart.points) render40(canvas);
}

window.ClimoraChart = { drawTempChart, drawHourlyChart, drawSunArc, drawForecastChart, redrawForecast };
})();
