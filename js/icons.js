/* ClimoraWeather — Weericonen v2: eigen, eigentijdse SVG-set.
 * Zachte vormen, kleurverlopen en subtiele animatie — geen dependency.
 * API: ClimoraIcons.svg(wmoCode, isDay) → inline <svg> (viewBox 64). */
(function () {
  "use strict";

  let uid = 0;

  /* Kleuren */
  const K = {
    sunA: "#fcd34d", sunB: "#f59e0b", sunGlow: "rgba(245,158,11,0.35)",
    moonA: "#f1f5f9", moonB: "#cbd5e1",
    cloudA: "#ffffff", cloudB: "#cbd5e1", cloudDarkA: "#e2e8f0", cloudDarkB: "#94a3b8",
    rain: "#3b82f6", rainDeep: "#2563eb", snow: "#bae6fd",
    bolt: "#fde047", boltEdge: "#f59e0b", fog: "#94a3b8",
  };

  function defs(id) {
    return `<defs>
      <linearGradient id="sun${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${K.sunA}"/><stop offset="1" stop-color="${K.sunB}"/>
      </linearGradient>
      <linearGradient id="moon${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${K.moonA}"/><stop offset="1" stop-color="${K.moonB}"/>
      </linearGradient>
      <linearGradient id="cl${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${K.cloudA}"/><stop offset="1" stop-color="${K.cloudB}"/>
      </linearGradient>
      <linearGradient id="cld${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${K.cloudDarkA}"/><stop offset="1" stop-color="${K.cloudDarkB}"/>
      </linearGradient>
      <radialGradient id="glow${id}">
        <stop offset="0" stop-color="${K.sunGlow}"/><stop offset="1" stop-color="rgba(245,158,11,0)"/>
      </radialGradient>
    </defs>`;
  }

  /* Zon met gloed + ronde stralen */
  function sun(id, cx, cy, r) {
    const rays = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * 45) * Math.PI / 180;
      const x1 = cx + Math.cos(a) * (r + 5), y1 = cy + Math.sin(a) * (r + 5);
      const x2 = cx + Math.cos(a) * (r + 10), y2 = cy + Math.sin(a) * (r + 10);
      rays.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="url(#sun${id})" stroke-width="3.4" stroke-linecap="round"><animate attributeName="opacity" values="1;0.55;1" dur="3.2s" begin="${(i * 0.2).toFixed(1)}s" repeatCount="indefinite"/></line>`);
    }
    return `<circle cx="${cx}" cy="${cy}" r="${(r + 12).toFixed(1)}" fill="url(#glow${id})"/>` +
      rays.join("") +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#sun${id})"/>` +
      `<circle cx="${cx - r * 0.3}" cy="${cy - r * 0.3}" r="${r * 0.35}" fill="rgba(255,255,255,0.45)"/>`;
  }

  /* Maan met sterretjes */
  function moon(id, cx, cy, r) {
    return `<circle cx="${cx}" cy="${cy}" r="${(r + 10).toFixed(1)}" fill="rgba(148,163,184,0.18)"/>` +
      `<path d="M ${cx + r * 0.35} ${cy - r} a ${r} ${r} 0 1 0 ${r * 0.55} ${r * 1.65} a ${r * 0.82} ${r * 0.82} 0 1 1 ${-r * 0.55} ${-r * 1.65}z" fill="url(#moon${id})"/>` +
      `<circle cx="${cx + r + 7}" cy="${cy - r - 3}" r="1.6" fill="${K.moonA}" opacity="0.9"><animate attributeName="opacity" values="0.9;0.3;0.9" dur="2.6s" repeatCount="indefinite"/></circle>` +
      `<circle cx="${cx + r + 12}" cy="${cy - r + 5}" r="1.1" fill="${K.moonA}" opacity="0.7"><animate attributeName="opacity" values="0.3;0.9;0.3" dur="3.4s" repeatCount="indefinite"/></circle>`;
  }

  /* Wolk: zachte tweedelige vorm */
  function cloud(id, cx, cy, s, dark) {
    const g = dark ? `cld${id}` : `cl${id}`;
    return `<g transform="translate(${cx} ${cy}) scale(${s})">
      <ellipse cx="-7" cy="2" rx="13" ry="10" fill="url(#${g})"/>
      <circle cx="3" cy="-6" r="11" fill="url(#${g})"/>
      <ellipse cx="12" cy="3" rx="11" ry="8.5" fill="url(#${g})"/>
      <rect x="-18" y="0" width="38" height="11" rx="5.5" fill="url(#${g})"/>
    </g>`;
  }

  /* Druppels (schuin, afgerond) */
  function drops(cx, cy, n, opts) {
    opts = opts || {};
    const color = opts.color || K.rain, w = opts.w || 3.2, len = opts.len || 9, spread = opts.spread || 11;
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = cx - ((n - 1) * spread) / 2 + i * spread;
      out.push(`<g transform="translate(${x} ${cy}) rotate(12)"><line x1="0" y1="0" x2="0" y2="${len}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"><animate attributeName="opacity" values="1;0.25;1" dur="1.15s" begin="${(i * 0.16).toFixed(2)}s" repeatCount="indefinite"/></line></g>`);
    }
    return out.join("");
  }

  /* Vlokken */
  function flakes(cx, cy, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = cx - ((n - 1) * 11) / 2 + i * 11;
      out.push(`<circle cx="${x}" cy="${cy}" r="2.6" fill="${K.snow}" stroke="#7dd3fc" stroke-width="0.8"><animate attributeName="cy" values="${cy};${cy + 7};${cy}" dur="1.9s" begin="${(i * 0.28).toFixed(2)}s" repeatCount="indefinite"/></circle>`);
    }
    return out.join("");
  }

  /* Bliksemschicht */
  function bolt(cx, cy, s) {
    return `<g transform="translate(${cx} ${cy}) scale(${s})"><animate attributeName="opacity" values="1;0.5;1" dur="2.4s" repeatCount="indefinite"/>
      <path d="M 2 -8 L -5 4 L -0.5 4 L -3 12 L 6 0 L 1 0 Z" fill="${K.bolt}" stroke="${K.boltEdge}" stroke-width="1" stroke-linejoin="round"/></g>`;
  }

  /* Nevellijnen (mist) */
  function fog(cx, cy) {
    return `<g stroke="${K.fog}" stroke-width="3.2" stroke-linecap="round">
      <line x1="${cx - 16}" y1="${cy}" x2="${cx + 14}" y2="${cy}" opacity="0.75"><animate attributeName="x1" values="${cx - 16};${cx - 12};${cx - 16}" dur="3.4s" repeatCount="indefinite"/></line>
      <line x1="${cx - 12}" y1="${cy + 7}" x2="${cx + 18}" y2="${cy + 7}" opacity="0.55"><animate attributeName="x2" values="${cx + 18};${cx + 13};${cx + 18}" dur="4s" repeatCount="indefinite"/></line>
      <line x1="${cx - 14}" y1="${cy + 14}" x2="${cx + 10}" y2="${cy + 14}" opacity="0.4"/></g>`;
  }

  /* WMO-code → icoon-compositie */
  function svg(code, isDay) {
    isDay = isDay !== false;
    code = (typeof code === "number" && !isNaN(code)) ? code : 3;
    const id = ++uid;
    const b = [];
    const dayOrb = (cx, cy, r) => (isDay ? sun(id, cx, cy, r) : moon(id, cx, cy, r));

    if (code === 0) {
      b.push(dayOrb(32, 30, 13));
    } else if (code === 1) {
      b.push(dayOrb(22, 20, 11), cloud(id, 42, 40, 0.85, false));
    } else if (code === 2) {
      b.push(dayOrb(18, 17, 10), cloud(id, 40, 38, 1.0, false));
    } else if (code === 3) {
      b.push(cloud(id, 32, 26, 1.25, false), cloud(id, 26, 38, 1.0, true));
    } else if (code === 45 || code === 48) {
      b.push(cloud(id, 32, 22, 1.1, true), fog(32, 44));
    } else if (code >= 51 && code <= 57) {
      b.push(cloud(id, 32, 22, 1.15, false), drops(32, 40, 3, { w: 2.6, len: 7 }));
    } else if (code === 61 || code === 63) {
      b.push(cloud(id, 32, 22, 1.2, false), drops(32, 40, 3));
    } else if (code >= 64 && code <= 67) {
      b.push(cloud(id, 32, 22, 1.25, true), drops(32, 40, 4, { color: K.rainDeep, w: 3.6, len: 11 }));
    } else if (code >= 71 && code <= 77) {
      b.push(cloud(id, 32, 22, 1.2, false), flakes(32, 42, 3));
    } else if (code >= 80 && code <= 82) {
      b.push(dayOrb(16, 14, 8), cloud(id, 38, 26, 1.1, true), drops(38, 42, 3, { w: 3.4, len: 10 }));
    } else if (code === 85 || code === 86) {
      b.push(cloud(id, 32, 22, 1.2, false), flakes(32, 42, 4));
    } else if (code >= 95) {
      b.push(cloud(id, 32, 20, 1.25, true), bolt(34, 40, 1.25), drops(18, 38, 2, { w: 2.8, len: 8 }));
    } else {
      b.push(cloud(id, 32, 28, 1.2, false));
    }

    return `<svg viewBox="0 0 64 60" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${defs(id)}${b.join("")}</svg>`;
  }

  window.ClimoraIcons = { svg };
})();
