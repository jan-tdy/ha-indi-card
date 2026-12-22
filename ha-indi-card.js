const CARD_VERSION = "1.5.0";
const INDI_PLATFORM = "indi_client";

const FALLBACK_ICONS = {
  camera: "mdi:camera",
  switch: "mdi:toggle-switch-outline",
  input_boolean: "mdi:toggle-switch-outline",
  light: "mdi:lightbulb-outline",
  fan: "mdi:fan",
  binary_sensor: "mdi:checkbox-blank-circle-outline",
  sensor: "mdi:gauge",
  number: "mdi:tune-variant",
  input_number: "mdi:tune-variant",
  select: "mdi:format-list-bulleted",
  input_select: "mdi:format-list-bulleted",
  text: "mdi:form-textbox",
  input_text: "mdi:form-textbox",
  cover: "mdi:window-shutter",
  lock: "mdi:lock-outline",
  climate: "mdi:thermostat",
};

const TOGGLE_DOMAINS = ["switch", "input_boolean", "light", "fan"];

const TILE_TYPES = new Set([
  "value",
  "toggle",
  "select",
  "stepper",
  "coordinate",
  "image",
  "handcontrol",
  "gauge",
  "button",
]);

const TILE_TYPE_LABELS = [
  ["value", "Value / sensor readout"],
  ["toggle", "Toggle (switch/light/fan)"],
  ["select", "Dropdown (select)"],
  ["stepper", "Number stepper"],
  ["gauge", "Gauge (numeric, circular)"],
  ["coordinate", "Coordinates (2 entities)"],
  ["image", "Camera image"],
  ["handcontrol", "Hand control (mount slew)"],
  ["button", "Button (run a script/scene)"],
];

const TILE_TYPE_DEFAULT_ICON = {
  value: "mdi:information-outline",
  toggle: "mdi:toggle-switch-outline",
  select: "mdi:format-list-bulleted",
  stepper: "mdi:tune-variant",
  gauge: "mdi:gauge",
  coordinate: "mdi:crosshairs-gps",
  image: "mdi:camera",
  handcontrol: "mdi:telescope",
  button: "mdi:gesture-tap-button",
};

// Default grid span [columns, rows] per tile type, used unless a tile sets
// its own width/height (both 1-4). Image and hand-control need more room to
// stay legible; everything else fits comfortably in a single cell.
const TILE_DEFAULT_SPAN = {
  image: [2, 2],
  handcontrol: [2, 2],
};

// Hand-control directions. The four cardinals are always drawn; a diagonal
// button is drawn only when its entity is configured, so a four-way mount
// keeps the original pad.
const HANDCONTROL_CARDINALS = ["north", "south", "east", "west"];
const HANDCONTROL_DIRECTIONS = [...HANDCONTROL_CARDINALS, "northeast", "northwest", "southeast", "southwest"];
const HANDCONTROL_DIRECTION_LABELS = {
  north: "North",
  south: "South",
  east: "East",
  west: "West",
  northeast: "North-east",
  northwest: "North-west",
  southeast: "South-east",
  southwest: "South-west",
};
const HANDCONTROL_DIRECTION_ICONS = {
  north: "mdi:chevron-up",
  south: "mdi:chevron-down",
  east: "mdi:chevron-right",
  west: "mdi:chevron-left",
  northeast: "mdi:arrow-top-right",
  northwest: "mdi:arrow-top-left",
  southeast: "mdi:arrow-bottom-right",
  southwest: "mdi:arrow-bottom-left",
};

function domainOf(entityId) {
  return entityId.split(".", 1)[0];
}

function stepDecimalPlaces(step) {
  if (!Number.isFinite(step)) return 0;
  const text = String(step);
  if (/e-/i.test(text)) {
    return Number(text.split(/e-/i)[1]) || 0;
  }
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

function roundToStep(value, step) {
  const places = stepDecimalPlaces(step);
  return Number((Math.round(value / step) * step).toFixed(places));
}

function fireEvent(node, type, detail = {}) {
  const event = new CustomEvent(type, {
    bubbles: true,
    cancelable: false,
    composed: true,
    detail,
  });
  node.dispatchEvent(event);
  return event;
}

function formatState(hass, stateObj) {
  const unit = stateObj.attributes.unit_of_measurement;
  const value =
    hass && typeof hass.formatEntityState === "function"
      ? hass.formatEntityState(stateObj)
      : stateObj.state;
  return unit && !String(value).includes(unit) ? `${value} ${unit}` : value;
}

function arrayMove(arr, from, to) {
  const copy = arr.slice();
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

/**
 * ha-indi-client's own entity names are "<device> <property>" (e.g.
 * "EQMod Mount Celestial RA (hh:mm:ss)"), which is fine in the entity list
 * but wraps or gets truncated to nothing useful inside a small tile. Prefer
 * the entity registry's own (device-relative) name, strip a leading device
 * name if the state's friendly_name still carries one, and drop a trailing
 * parenthetical unit hint - so a tile shows "Celestial RA" instead.
 */
function shortEntityName(hass, entityId, stateObj) {
  const entry = hass && hass.entities && hass.entities[entityId];
  let name = (entry && (entry.name || entry.original_name)) || (stateObj && stateObj.attributes.friendly_name) || entityId || "";
  const device = entry && hass.devices && hass.devices[entry.device_id];
  const deviceName = device && (device.name_by_user || device.name);
  if (deviceName && name.toLowerCase().startsWith(deviceName.toLowerCase())) {
    const rest = name.slice(deviceName.length).trim();
    if (rest) name = rest;
  }
  return name.replace(/\s*\([^)]*\)\s*$/, "") || name;
}

/**
 * Groups every entity belonging to the ha-indi-client integration by its
 * INDI device, using the entity/device registry data Home Assistant exposes
 * on the hass object. Used only to power the editor's "suggested tiles" â€”
 * a real installation can have thousands of entities, so nothing here is
 * ever rendered on the card itself without the user explicitly adding it.
 */
function discoverIndiDevices(hass, configEntryId) {
  if (!hass || !hass.entities || !hass.devices) return [];
  const byDevice = new Map();
  Object.keys(hass.entities).forEach((entityId) => {
    const entry = hass.entities[entityId];
    if (!entry || entry.platform !== INDI_PLATFORM) return;
    if (configEntryId && entry.config_entry_id !== configEntryId) return;
    const deviceId = entry.device_id || `_no_device_${entityId}`;
    if (!byDevice.has(deviceId)) byDevice.set(deviceId, []);
    byDevice.get(deviceId).push(entityId);
  });

  return Array.from(byDevice.entries())
    .map(([deviceId, entityIds]) => {
      const deviceEntry = hass.devices[deviceId];
      const name = (deviceEntry && (deviceEntry.name_by_user || deviceEntry.name)) || "INDI Device";
      entityIds.sort();
      return { id: deviceId, name, entityIds };
    })
    .filter((d) => !/server/i.test(d.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function findEntityByNamePattern(entityIds, hass, pattern, domains) {
  return entityIds.find((id) => {
    if (domains && !domains.includes(domainOf(id))) return false;
    const stateObj = hass.states[id];
    const name = shortEntityName(hass, id, stateObj);
    return pattern.test(name);
  });
}

/**
 * Classifies an entity name as a hand-control direction, or undefined.
 * Diagonals are tested first: "Motion North East" contains both "north" and
 * "east" and must not be taken for either cardinal. Abbreviated diagonals
 * ("N/E", "NE", "S-W") are accepted; single letters are never accepted for
 * cardinals, so an "N" or "E" elsewhere in a name is not a direction.
 */
function directionOf(name) {
  const text = String(name || "").toLowerCase().replace(/[\/_-]+/g, " ");
  if (/\bnorth\s*east\b|\bn\s*e\b/.test(text)) return "northeast";
  if (/\bnorth\s*west\b|\bn\s*w\b/.test(text)) return "northwest";
  if (/\bsouth\s*east\b|\bs\s*e\b/.test(text)) return "southeast";
  if (/\bsouth\s*west\b|\bs\s*w\b/.test(text)) return "southwest";
  if (/\bnorth\b/.test(text)) return "north";
  if (/\bsouth\b/.test(text)) return "south";
  if (/\beast\b/.test(text)) return "east";
  if (/\bwest\b/.test(text)) return "west";
  return undefined;
}

function findEntityByDirection(entityIds, hass, direction, domains) {
  return entityIds.find((id) => {
    if (domains && !domains.includes(domainOf(id))) return false;
    const stateObj = hass.states[id];
    return directionOf(shortEntityName(hass, id, stateObj)) === direction;
  });
}

function suggestTilesForDevice(device, hass) {
  const suggestions = [];

  const ra = findEntityByNamePattern(device.entityIds, hass, /\b(ra|right ascension)\b/i, ["sensor", "number"]);
  const dec = findEntityByNamePattern(device.entityIds, hass, /\b(dec|declination)\b/i, ["sensor", "number"]);
  if (ra && dec) {
    suggestions.push({
      label: `Coordinates (${device.name})`,
      tile: { type: "coordinate", entities: [ra, dec], name: device.name },
    });
  }

  const directions = {};
  HANDCONTROL_DIRECTIONS.forEach((dir) => {
    directions[dir] = findEntityByDirection(device.entityIds, hass, dir, ["switch"]);
  });
  if (HANDCONTROL_CARDINALS.every((dir) => directions[dir])) {
    const tile = { type: "handcontrol" };
    HANDCONTROL_DIRECTIONS.forEach((dir) => {
      if (directions[dir]) tile[dir] = directions[dir];
    });
    const slewRate = findEntityByNamePattern(device.entityIds, hass, /\bslew\s*rate\b/i, ["select"]);
    if (slewRate) tile.slew_rate = slewRate;
    tile.name = device.name;
    suggestions.push({ label: `Hand control (${device.name})`, tile });
  }

  const camera = device.entityIds.find((id) => domainOf(id) === "camera");
  if (camera) {
    suggestions.push({
      label: `Camera image (${device.name})`,
      tile: { type: "image", entity: camera, name: device.name },
    });
  }

  return suggestions;
}

class HaIndiCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement("ha-indi-card-editor");
  }

  static getStubConfig() {
    return {
      type: "custom:ha-indi-card",
      title: "INDI Observatory",
      tiles: [],
    };
  }

  setConfig(config) {
    if (!config || typeof config !== "object") {
      throw new Error("Invalid configuration");
    }
    if (config.tiles != null && !Array.isArray(config.tiles)) {
      throw new Error("Invalid configuration: tiles must be a list");
    }
    const tiles = (config.tiles || []).map((tile, index) => {
      if (!tile || typeof tile !== "object") {
        throw new Error(`Invalid configuration: tile ${index} must be an object`);
      }
      if (!TILE_TYPES.has(tile.type)) {
        throw new Error(`Invalid configuration: unknown tile type '${tile.type}' at index ${index}`);
      }
      return tile;
    });
    this._config = {
      ...config,
      tiles,
    };
    if (this._root) {
      this._render();
    }
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._root) {
      this._createRoot();
    }
    this._updateStates();
  }

  _createRoot() {
    this._root = this.attachShadow({ mode: "open" });
    this._root.innerHTML = `
      <style>
        :host {
          display: block;
        }
        ha-card {
          padding: 16px;
        }
        .card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: var(--ha-card-header-font-size, 24px);
          font-weight: normal;
          color: var(--primary-text-color);
          padding: 0 0 16px 0;
          line-height: normal;
        }
        .grid {
          display: grid;
          grid-template-columns: repeat(var(--ha-indi-card-columns, 2), minmax(0, 1fr));
          gap: 12px;
        }
        .tile {
          background: var(--card-background-color, var(--primary-background-color));
          border-radius: var(--ha-card-border-radius, 12px);
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
          padding: 12px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          box-sizing: border-box;
          min-height: 80px;
          grid-column: span var(--tile-col-span, 1);
          grid-row: span var(--tile-row-span, 1);
        }
        .tile.span-2-col { --tile-col-span: 2; }
        .tile.span-3-col { --tile-col-span: 3; }
        .tile.span-4-col { --tile-col-span: 4; }
        .tile.span-2-row { --tile-row-span: 2; }
        .tile.span-3-row { --tile-row-span: 3; }
        .tile.span-4-row { --tile-row-span: 4; }

        .tile-header {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 8px;
        .tile-header ha-icon {
          color: var(--paper-item-icon-color, var(--secondary-text-color));
        }
        .tile-name {
          font-weight: 500;
          font-size: 14px;
          color: var(--primary-text-color);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        /* Gauge tile specific styles */
        .gauge-container {
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          flex: 1;
          padding: 4px 0;
        }
        .gauge-svg {
          width: 100%;
          max-width: 140px;
          height: auto;
          overflow: visible;
        }
        .gauge-bg {
          fill: none;
          stroke: var(--divider-color, rgba(0, 0, 0, 0.12));
          stroke-width: 10;
          stroke-linecap: round;
        }
        .gauge-value-path {
          fill: none;
          stroke: var(--accent-color, #03a9f4);
          stroke-width: 10;
          stroke-linecap: round;
          transition: stroke-dasharray 0.3s ease;
        }
        .gauge-text {
          position: absolute;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -30%);
          font-size: 18px;
          font-weight: bold;
          color: var(--primary-text-color);
        }
        .gauge-unit {
          font-size: 11px;
          font-weight: normal;
          color: var(--secondary-text-color);
        }
      </style>
      <ha-card>
        <div class="card-header" id="header" style="display: none;"></div>
        <div class="grid" id="grid"></div>
      </ha-card>
    `;
    this._render();
  }

  _render() {
    if (!this._root || !this._config) return;
    const headerEl = this._root.getElementById("header");
    if (this._config.title) {
      headerEl.style.display = "flex";
      headerEl.textContent = this._config.title;
    } else {
      headerEl.style.display = "none";
    }

    const gridEl = this._root.getElementById("grid");
    gridEl.innerHTML = "";

    const columns = Number(this._config.columns) || 2;
    gridEl.style.setProperty("--ha-indi-card-columns", columns);

    (this._config.tiles || []).forEach((tileConfig, index) => {
      const tileEl = document.createElement("div");
      tileEl.className = "tile";
      tileEl.dataset.index = index;

      const span = TILE_DEFAULT_SPAN[tileConfig.type] || [1, 1];
      const colSpan = tileConfig.width != null ? Number(tileConfig.width) : span[0];
      const rowSpan = tileConfig.height != null ? Number(tileConfig.height) : span[1];
      if (colSpan > 1) tileEl.classList.add(`span-${Math.min(colSpan, 4)}-col`);
      if (rowSpan > 1) tileEl.classList.add(`span-${Math.min(rowSpan, 4)}-row`);

      if (tileConfig.type === "gauge") {
        this._buildGaugeTile(tileEl, tileConfig);
      } else {
        // Fallback placeholder for other types in this snippet snippet check
        tileEl.innerHTML = `<div class="tile-name">${tileConfig.type}</div>`;
      }

      gridEl.appendChild(tileEl);
    });

    this._updateStates();
  }

  _buildGaugeTile(tileEl, tileConfig) {
    tileEl.innerHTML = `
      <div class="tile-header">
        <ha-icon icon="mdi:gauge"></ha-icon>
        <span class="tile-name">Gauge</span>
      </div>
      <div class="gauge-container">
        <svg class="gauge-svg" viewBox="0 0 100 60">
          <path class="gauge-bg" d="M 10 50 A 40 40 0 0 1 90 50" />
          <path class="gauge-value-path" id="gauge-path" d="M 10 50 A 40 40 0 0 1 90 50" stroke-dasharray="0 125.66" />
        </svg>
        <div class="gauge-text">
          <span id="gauge-val">-</span>
          <span class="gauge-unit" id="gauge-unit"></span>
        </div>
      </div>
    `;
  }

  _updateStates() {
    if (!this._root || !this._hass || !this._config) return;
    // Update gauge values using robust min/max parsing
    (this._config.tiles || []).forEach((tileConfig, index) => {
      if (tileConfig.type !== "gauge") return;
      const tileEl = this._root.querySelector(`.tile[data-index="${index}"]`);
      if (!tileEl) return;
      const entityId = tileConfig.entity;
      const stateObj = entityId ? this._hass.states[entityId] : null;

      const nameEl = tileEl.querySelector(".tile-name");
      if (nameEl) {
        nameEl.textContent = tileConfig.name || (stateObj ? shortEntityName(this._hass, entityId, stateObj) : entityId || "Gauge");
      }

      const valEl = tileEl.querySelector("#gauge-val");
      const unitEl = tileEl.querySelector("#gauge-unit");
      const pathEl = tileEl.querySelector("#gauge-path");

      if (!stateObj) {
        if (valEl) valEl.textContent = "—";
        return;
      }

      const rawVal = Number(stateObj.state);
      const val = Number.isFinite(rawVal) ? rawVal : 0;

      const attrMin = Number(stateObj.attributes.min);
      const attrMax = Number(stateObj.attributes.max);

      const min = tileConfig.min != null ? Number(tileConfig.min) : Number.isFinite(attrMin) ? attrMin : 0;
      const max = tileConfig.max != null ? Number(tileConfig.max) : Number.isFinite(attrMax) ? attrMax : 100;

      const span = max - min;
      const clamped = span > 0 ? Math.max(min, Math.min(max, val)) : val;
      const pct = span > 0 ? (clamped - min) / span : 0;

      const arcLength = 125.66; // approx pi * 40
      const dashLength = pct * arcLength;
      if (pathEl) {
        pathEl.setAttribute("stroke-dasharray", `${dashLength} ${arcLength}`);
      }

      if (valEl) {
        valEl.textContent = stateObj.state;
      }
      if (unitEl) {
        unitEl.textContent = stateObj.attributes.unit_of_measurement || "";
      }
    });
  }
}

customElements.define("ha-indi-card", HaIndiCard);
