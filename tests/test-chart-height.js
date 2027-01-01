/* Climora — regressietest: canvas-hoogte mag niet met dpr vermenigvuldigen bij
 * elke redraw.setupCanvas leest de oorspronkelijke CSS-hoogte uit
 * canvas.dataset.baseHeight; het height-attribuut wordt door canvas.height
 * overschreven en mag dus nooit de meetbron zijn. Zonder deze fix groeide de
 * grafiek op smartphones (dpr 2/3) bij elke redraw exponentieel in hoogte.
 * Uitvoeren: node tests/test-chart-height.js
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");

const gradient = { addColorStop() {} };
const ctx = new Proxy({}, {
  get(t, prop) {
    if (prop === "createLinearGradient" || prop === "createRadialGradient") return () => gradient;
    if (prop === "measureText") return () => ({ width: 10 });
    return () => {};
  },
  set() { return true; },
});

function makeCanvas() {
  const attrs = { height: "150" };
  const canvas = {
    style: {},
    dataset: {},
    parentElement: { clientWidth: 600 },
    clientWidth: 600,
    getAttribute: n => (attrs[n] !== undefined ? attrs[n] : null),
    setAttribute: (n, v) => { attrs[n] = String(v); },
    addEventListener: () => {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 150 }),
  };
  Object.defineProperty(canvas, "width", {
    get: () => Number(attrs.width || 0),
    set: v => { attrs.width = String(v); },
  });
  Object.defineProperty(canvas, "height", {
    get: () => Number(attrs.height || 0),
    set: v => { attrs.height = String(v); },
  });
  return canvas;
}

const context = vm.createContext({ console, devicePixelRatio: 3 });
context.window = context;
vm.runInContext(fs.readFileSync(path.join(root, "js/chart.js"), "utf8"), context);
const Chart = context.ClimoraChart;

const points = Array.from({ length: 40 }, (_, i) => ({
  tmax: 10 + (i % 5), tmin: 2 + (i % 3), p10: 8, p90: 14, precip: 0.3,
  date: "2027-01-" + String(i + 1).padStart(2, "0"), label: "",
}));

const canvas = makeCanvas();
for (let i = 0; i < 8; i++) {
  Chart.drawForecastChart(canvas, points, { light: true, splitIndex: 16, clim: points.map(() => 7) });
  assert.equal(canvas.style.height, "150px", "redraw " + i + ": css-hoogte mag niet groeien, was " + canvas.style.height);
  assert.equal(canvas.getAttribute("height"), "450", "redraw " + i + ": bitmap-hoogte moet 150*3=450 blijven, was " + canvas.getAttribute("height"));
}
console.log("OK  40-daagse grafiek: 8 redraws bij dpr=3, css-hoogte blijft 150px");

const hourCanvas = makeCanvas();
for (let i = 0; i < 5; i++) {
  Chart.drawTempChart(hourCanvas, [{ temp: 10 + i, precip: 0.2, label: i + ":00" }, { temp: 12, precip: 0.1, label: "1:00" }], { light: true, sel: -1 });
  assert.equal(hourCanvas.style.height, "150px", "uurgrafiek redraw " + i + ": css-hoogte mag niet groeien, was " + hourCanvas.style.height);
}
console.log("OK  24-uurs grafiek: 5 redraws bij dpr=3, css-hoogte blijft 150px");

console.log("\n2 hoogte-regressietests geslaagd");
