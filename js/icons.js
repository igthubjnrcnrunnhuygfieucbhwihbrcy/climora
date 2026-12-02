/* ClimoraWeather — Weericonen v3 "Vivid": eigen, moderne SVG-set.
 * Vet gekleurde silhouetten die op élke maat leesbaar zijn:
 * verzadigde blauwgrijze wolken, warme zon, diepe nacht, gekromde mistgolven.
 * API: ClimoraIcons.svg(wmoCode, isDay) → inline <svg> (viewBox 64). */
(function () {
  "use strict";

  let uid = 0;

  /* Palet — bewust verzadigd, zodat iconen ook op 26px knallen */
  const K = {
    sunA: "#fcd34d", sunB: "#f97316", ray: "#f59e0b",
    glow: "rgba(249,115,22,0.38)", glowNight: "rgba(99,102,241,0.30)",
    moonA: "#e0e7ff", moonB: "#818cf8", star: "#c7d2fe",
    clA: "#9db1cd", clB: "#5d7396",        // wolk: verzadigd blauwgrijs
    cldA: "#64748b", cldB: "#334155",      // donkere wolk (regen/storm)
    rain: "#2563eb", driz: "#3b82f6",
    snowA: "#bae6fd", snowB: "#0ea5e9",
    bolt: "#facc15", boltEdge: "#ea580c",
    fog: "#64748b", fogSoft: "#94a3b8",
  };

  function defs(id) {
    return `<defs>
      <linearGradient id="csun${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${K.sunA}"/><stop offset="1" stop-color="${K.sunB}"/>
      </linearGradient>
      <linearGradient id="cmoon${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${K.moonA}"/><stop offset="1" stop-color="${K.moonB}"/>
      </linearGradient>
      <linearGradient id="ccl${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${K.clA}"/><stop offset="1" stop-color="${K.clB}"/>
      </linearGradient>
      <linearGradient id="ccld${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${K.cldA}"/><stop offset="1" stop-color="${K.cldB}"/>
      </linearGradient>
      <radialGradient id="cglow${id}">
        <stop offset="0" stop-color="${K.glow}"/><stop offset="1" stop-color="rgba(249,115,22,0)"/>
      </radialGradient>
      <radialGradient id="nglow${id}">
        <stop offset="0" stop-color="${K.glowNight}"/><stop offset="1" stop-color="rgba(99,102,241,0)"/>
      </radialGradient>
    </defs>`;
  }

  /* Zon: dikke kern, strakke ronde stralen, warme gloed */
  function sun(id, cx, cy, r) {
    const rays = [];
    for (let i = 0; i < 8; i++) {
      const a = i * 45 * Math.PI / 180;
      const x1 = cx + Math.cos(a) * (r + 4.5), y1 = cy + Math.sin(a) * (r + 4.5);
      const x2 = cx + Math.cos(a) * (r + 10.5), y2 = cy + Math.sin(a) * (r + 10.5);
      rays.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${K.ray}" stroke-width="4" stroke-linecap="round"><animate attributeName="opacity" values="1;0.6;1" dur="3.2s" begin="${(i * 0.2).toFixed(1)}s" repeatCount="indefinite"/></line>`);
    }
    return `<circle cx="${cx}" cy="${cy}" r="${(r + 13).toFixed(1)}" fill="url(#cglow${id})"/>` +
      rays.join("") +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#csun${id})"/>` +
      `<circle cx="${cx - r * 0.32}" cy="${cy - r * 0.32}" r="${r * 0.3}" fill="rgba(255,255,255,0.55)"/>`;
  }

  /* Maan: diepe indigo-night met fonkelende sterren */
  function moon(id, cx, cy, r) {
    return `<circle cx="${cx}" cy="${cy}" r="${(r + 12).toFixed(1)}" fill="url(#nglow${id})"/>` +
      `<path d="M ${cx + r * 0.3} ${cy - r} a ${r} ${r} 0 1 0 ${r * 0.58} ${r * 1.62} a ${r * 0.84} ${r * 0.84} 0 1 1 ${-r * 0.58} ${-r * 1.62}z" fill="url(#cmoon${id})"/>` +
      `<circle cx="${cx + r + 7}" cy="${cy - r - 2}" r="1.7" fill="${K.star}"><animate attributeName="opacity" values="1;0.3;1" dur="2.6s" repeatCount="indefinite"/></circle>` +
      `<circle cx="${cx + r + 12}" cy="${cy - r + 6}" r="1.2" fill="${K.star}"><animate attributeName="opacity" values="0.3;1;0.3" dur="3.4s" repeatCount="indefinite"/></circle>` +
      `<circle cx="${cx - r - 6}" cy="${cy + r + 1}" r="1" fill="${K.star}" opacity="0.8"><animate attributeName="opacity" values="0.8;0.2;0.8" dur="4.1s" repeatCount="indefinite"/></circle>`;
  }

  /* Wolk: volle vorm met knalpalet + zachte bodemsluier */
  function cloud(id, cx, cy, s, dark) {
    const g = dark ? `ccld${id}` : `ccl${id}`;
    return `<g transform="translate(${cx} ${cy}) scale(${s})">
      <circle cx="-8" cy="1" r="12.5" fill="url(#${g})"/>
      <circle cx="4" cy="-7" r="11.5" fill="url(#${g})"/>
      <circle cx="13" cy="2" r="10" fill="url(#${g})"/>
      <rect x="-20" y="-1" width="42" height="13" rx="6.5" fill="url(#${g})"/>
      <ellipse cx="1" cy="12" rx="20" ry="3" fill="rgba(15,23,42,0.10)"/>
    </g>`;
  }

  /* Druppels: schuin, afgerond, met kleurverloop per intensiteit */
  function drops(cx, cy, n, opts) {
    opts = opts || {};
    const color = opts.color || K.rain, w = opts.w || 3.6, len = opts.len || 10, spread = opts.spread || 11;
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = cx - ((n - 1) * spread) / 2 + i * spread;
      out.push(`<g transform="translate(${x} ${cy}) rotate(14)"><line x1="0" y1="0" x2="0" y2="${len}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"><animate attributeName="opacity" values="1;0.3;1" dur="1.1s" begin="${(i * 0.15).toFixed(2)}s" repeatCount="indefinite"/></line></g>`);
    }
    return out.join("");
  }

  /* Vlokken: witte kern met blauwe rand, trillend */
  function flakes(cx, cy, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = cx - ((n - 1) * 11) / 2 + i * 11;
      out.push(`<circle cx="${x}" cy="${cy}" r="3" fill="${K.snowA}" stroke="${K.snowB}" stroke-width="1.1"><animate attributeName="cy" values="${cy};${cy + 7};${cy}" dur="1.9s" begin="${(i * 0.28).toFixed(2)}s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="rotate" values="0 ${x} ${cy};360 ${x} ${cy}" dur="6s" repeatCount="indefinite"/></circle>`);
    }
    return out.join("");
  }

  /* Bliksem: hoekige blik met warme rand */
  function bolt(cx, cy, s) {
    return `<g transform="translate(${cx} ${cy}) scale(${s})">
      <animate attributeName="opacity" values="1;0.45;1" dur="2.2s" repeatCount="indefinite"/>
      <path d="M 2.5 -9 L -5.5 4.5 L -0.5 4.5 L -3.5 13 L 6.5 -0.5 L 1.5 -0.5 Z" fill="${K.bolt}" stroke="${K.boltEdge}" stroke-width="1.4" stroke-linejoin="round"/></g>`;
  }

  /* Mist: gekromde golven (géén rechte balken) */
  function fog(cx, cy) {
    const wave = (y, amp, o, delay) =>
      `<path d="M ${cx - 17} ${y} q 6 ${-amp} 12 0 t 12 0 t 12 0" fill="none" stroke="${K.fogSoft}" stroke-width="3.4" stroke-linecap="round" opacity="${o}"><animate attributeName="opacity" values="${o};${(o * 0.5).toFixed(2)};${o}" dur="3s" begin="${delay}s" repeatCount="indefinite"/></path>`;
    return wave(cy, 3, 0.9, 0) + wave(cy + 7.5, 3, 0.65, 0.5) + wave(cy + 15, 3, 0.45, 1);
  }

  /* WMO-code → icoon-compositie */
  function svg(code, isDay) {
    isDay = isDay !== false;
    code = (typeof code === "number" && !isNaN(code)) ? code : 3;
    const id = ++uid;
    const b = [];
    const orb = (cx, cy, r) => (isDay ? sun(id, cx, cy, r) : moon(id, cx, cy, r));

    if (code === 0) {
      b.push(orb(32, 30, 13.5));
    } else if (code === 1) {
      b.push(orb(21, 18, 11), cloud(id, 43, 41, 0.85, false));
    } else if (code === 2) {
      b.push(orb(17, 15, 10), cloud(id, 40, 38, 1.05, false));
    } else if (code === 3) {
      b.push(cloud(id, 30, 22, 1.2, false), cloud(id, 40, 40, 1.0, true));
    } else if (code === 45 || code === 48) {
      b.push(cloud(id, 32, 20, 1.05, true), fog(32, 42));
    } else if (code >= 51 && code <= 57) {
      b.push(cloud(id, 32, 21, 1.15, false), drops(32, 40, 3, { color: K.driz, w: 3, len: 8 }));
    } else if (code === 61 || code === 63) {
      b.push(cloud(id, 32, 21, 1.2, false), drops(32, 40, 3));
    } else if (code >= 64 && code <= 67) {
      b.push(cloud(id, 32, 20, 1.28, true), drops(32, 39, 4, { w: 4, len: 12 }));
    } else if (code >= 71 && code <= 77) {
      b.push(cloud(id, 32, 21, 1.2, false), flakes(32, 42, 3));
    } else if (code >= 80 && code <= 82) {
      b.push(orb(15, 13, 8), cloud(id, 38, 25, 1.1, true), drops(38, 41, 3, { w: 3.8, len: 11 }));
    } else if (code === 85 || code === 86) {
      b.push(cloud(id, 32, 21, 1.2, false), flakes(32, 42, 4));
    } else if (code >= 95) {
      b.push(cloud(id, 32, 19, 1.28, true), bolt(35, 40, 1.3), drops(17, 36, 2, { w: 3, len: 9 }));
    } else {
      b.push(cloud(id, 32, 28, 1.2, false));
    }

    return `<svg viewBox="0 0 64 60" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${defs(id)}${b.join("")}</svg>`;
  }

  window.ClimoraIcons = { svg };
})();
