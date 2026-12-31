// Run: npm i jsdom && node test/hold-update.test.js
const { JSDOM } = require("jsdom");
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.eval(fs.readFileSync(path.join(__dirname, "..", "ha-indi-card.js"), "utf8"));

const calls = [];
const mkHass = (ra, extra = {}) => ({
  states: {
    "sensor.ra": { entity_id: "sensor.ra", state: ra, attributes: { friendly_name: "RA" } },
    "switch.north": { entity_id: "switch.north", state: "off", attributes: { friendly_name: "North" } },
    ...extra,
  },
  callService: (d, s, data) => { calls.push(`${d}.${s}:${data.entity_id}`); return Promise.resolve(); },
  entities: {}, devices: {}, formatEntityState: undefined,
});

const card = w.document.createElement("ha-indi-card");
w.document.body.appendChild(card);
card.setConfig({ tiles: [
  { type: "coordinate", entities: ["sensor.ra"] },
  { type: "handcontrol", north: "switch.north", slew_rate: "select.slew" },
] });
card.hass = mkHass("1");
const btn = () => card.shadowRoot.querySelector(".handcontrol-north");
const coords = () => card.shadowRoot.querySelector(".tile-coord-row span:last-child").textContent;
const held = btn();
held.dispatchEvent(new w.Event("pointerdown", { bubbles: true, cancelable: true }));
assert.strictEqual(coords(), "1");
card.hass = mkHass("2");
assert.strictEqual(coords(), "2", "tiles keep updating while held");
assert.strictEqual(btn(), held, "held button element is not rebuilt");
// the slew entity appearing makes the tile's update() return false (rebuild fallback)
card.hass = mkHass("3", { "select.slew": { entity_id: "select.slew", state: "a", attributes: { options: ["a", "b"] } } });
assert.strictEqual(btn(), held, "rebuild deferred while held");
held.dispatchEvent(new w.Event("pointerup", { bubbles: true, cancelable: true }));
assert.notStrictEqual(btn(), held, "deferred rebuild runs after release");
assert.strictEqual(coords(), "3");
assert.deepStrictEqual(calls, ["switch.turn_on:switch.north", "switch.turn_off:switch.north"]);
console.log("ok");
