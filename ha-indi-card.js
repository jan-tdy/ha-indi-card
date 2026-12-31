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
 * on the hass object. Used only to power the editor's "suggested tiles" —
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
        throw new Error(`Invalid configuration: tile ${index} has an unknown type`);
      }
      if (tile.type === "coordinate") {
        if (tile.entities != null && !Array.isArray(tile.entities)) {
          throw new Error(`Invalid configuration: tile ${index} entities must be a list`);
        }
      } else if (tile.type === "handcontrol") {
        [...HANDCONTROL_DIRECTIONS, "slew_rate"].forEach((key) => {
          if (tile[key] != null && typeof tile[key] !== "string") {
            throw new Error(`Invalid configuration: tile ${index} ${key} must be an entity id`);
          }
        });
        if (tile.max_hold_seconds != null && (!Number.isFinite(tile.max_hold_seconds) || tile.max_hold_seconds < 1 || tile.max_hold_seconds > 3600)) {
          throw new Error(`Invalid configuration: tile ${index} max_hold_seconds must be between 1 and 3600`);
        }
      } else if (tile.type === "image" && tile.refresh_seconds != null && (!Number.isFinite(tile.refresh_seconds) || tile.refresh_seconds < 1 || tile.refresh_seconds > 86400)) {
        throw new Error(`Invalid configuration: tile ${index} refresh_seconds must be between 1 and 86400`);
      } else if (tile.entity != null && typeof tile.entity !== "string") {
        throw new Error(`Invalid configuration: tile ${index} entity must be an entity id`);
      }
      ["width", "height"].forEach((dim) => {
        const value = tile[dim];
        if (value != null && (!Number.isInteger(value) || value < 1 || value > 4)) {
          throw new Error(`Invalid configuration: tile ${index} ${dim} must be a whole number from 1 to 4`);
        }
      });
      return tile;
    });

    this._config = { ...config, tiles };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    // hass updates arrive on every state change system-wide. While a
    // hand-control direction is held, tiles are still refreshed in place
    // (coordinates, values, gauges, images keep moving during a slew), but a
    // full rebuild is deferred: it would tear down the held button and lose
    // its pointerup, leaving the mount slewing. _afterPressEnd() renders once
    // the last press is released. Entities whose release failed and are only
    // awaiting a retry (_stuckReleases, see _releasePress) don't count as
    // "held" - otherwise a single failed turn_off would defer rebuilds
    // indefinitely.
    this._render();
  }

  get hass() {
    return this._hass;
  }

  getCardSize() {
    const tiles = this._config ? this._config.tiles || [] : [];
    return Math.max(1, Math.ceil(tiles.length / 3) + 1);
  }

  // Modern (sections-view) Home Assistant dashboards size cards on a 12-wide
  // grid and add drag-resize handles in the dashboard editor for any card
  // that implements this - so the card itself becomes resizable there.
  getGridOptions() {
    const tiles = this._config ? this._config.tiles || [] : [];
    const rows = Math.max(2, Math.ceil(tiles.length / 3) + 1);
    return {
      columns: 12,
      rows,
      min_columns: 6,
      min_rows: 2,
    };
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.addEventListener("click", (ev) => this._handleClick(ev));
    }
    this._render();
  }

  disconnectedCallback() {
    this._releaseActivePress();
    this._clearTileIntervals();
    // _render()'s fast path skips rebuilding (and thus re-arming image
    // refresh intervals) whenever _tilesSource still matches the current
    // tile list. Without this, reconnecting would keep that match and the
    // intervals just cleared above would never come back.
    this._tilesSource = null;
  }

  _releaseActivePress() {
    if (this._pressTimers) {
      this._pressTimers.forEach((timer) => clearTimeout(timer));
      this._pressTimers.clear();
    }
    const pending = new Set([...(this._activePresses || []), ...(this._stuckReleases || [])]);
    this._activePresses = new Set();
    this._removePressSafetyListeners();
    if (this._hass) pending.forEach((entityId) => this._releasePress(entityId));
  }

  _addPressSafetyListeners() {
    if (this._pressSafetyHandlers) return;
    const release = () => this._releaseActivePress();
    const onVisibilityChange = () => {
      if (document.hidden) release();
    };
    this._pressSafetyHandlers = { release, onVisibilityChange };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", release);
    window.addEventListener("pagehide", release);
  }

  _removePressSafetyListeners() {
    const handlers = this._pressSafetyHandlers;
    if (!handlers) return;
    document.removeEventListener("visibilitychange", handlers.onVisibilityChange);
    window.removeEventListener("blur", handlers.release);
    window.removeEventListener("pagehide", handlers.release);
    this._pressSafetyHandlers = null;
  }

  // Route every service action through one error path so failed controls are visible.
  _call(domain, service, data, options = {}) {
    const fail = (err) => {
      console.error(`ha-indi-card: ${domain}.${service} failed`, err);
      if (options.onError) options.onError(err);
      const detail = (err && err.message) || String(err);
      fireEvent(this, "hass-notification", {
        message: `${options.message || `Couldn't ${service} ${data.entity_id || "entity"}`}. ${detail}`,
      });
      return false;
    };
    try {
      return Promise.resolve(this._hass.callService(domain, service, data)).catch(fail);
    } catch (err) {
      return Promise.resolve(fail(err));
    }
  }

  // A failed release stays tracked in _stuckReleases - not _activePresses,
  // which set hass treats as "button currently held" and uses to decide
  // whether to skip rendering - so the next pointer event on this entity
  // can retry it without freezing the whole card in the meantime.
  _releasePress(entityId) {
    const timer = this._pressTimers && this._pressTimers.get(entityId);
    if (timer) {
      clearTimeout(timer);
      this._pressTimers.delete(entityId);
    }
    if (this._stuckReleases) this._stuckReleases.delete(entityId);
    this._call(domainOf(entityId), "turn_off", { entity_id: entityId }, {
      message: `Hand control: couldn't stop ${entityId} - it may still be moving`,
      onError: () => {
        if (!this._stuckReleases) this._stuckReleases = new Set();
        this._stuckReleases.add(entityId);
      },
    });
    if (!this._activePresses || this._activePresses.size === 0) {
      this._removePressSafetyListeners();
    }
  }

  _stopAllMotion(tileConfig) {
    const entityIds = [...new Set(HANDCONTROL_DIRECTIONS.map((dir) => tileConfig[dir]).filter(Boolean))];
    entityIds.forEach((entityId) => {
      if (this._activePresses) this._activePresses.delete(entityId);
      const timer = this._pressTimers && this._pressTimers.get(entityId);
      if (timer) {
        clearTimeout(timer);
        this._pressTimers.delete(entityId);
      }
      this._releasePress(entityId);
    });
    this._afterPressEnd();
  }

  _clearTileIntervals() {
    (this._tileIntervals || []).forEach((timer) => clearInterval(timer));
    this._tileIntervals = [];
  }

  _handleClick(ev) {
    const toggle = ev.target.closest("[data-toggle]");
    if (toggle) {
      ev.stopPropagation();
      const entityId = toggle.dataset.toggle;
      this._call(domainOf(entityId), "toggle", { entity_id: entityId });
      return;
    }
    const row = ev.target.closest("[data-more-info]");
    if (row) {
      fireEvent(this, "hass-more-info", { entityId: row.dataset.moreInfo });
    }
  }

  // Called after a press ends (pointerup, max-hold timeout, STOP): picks up
  // any rebuild that was deferred while a button was held.
  _afterPressEnd() {
    if (this._activePresses && this._activePresses.size) return;
    this._render();
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    const config = this._config;
    const hass = this._hass;

    if (!this._contentEl) {
      this.shadowRoot.innerHTML = `<style>${this._styles()}</style><ha-card><div class="card-header" hidden></div><div class="card-content"></div></ha-card>`;
      this._headerEl = this.shadowRoot.querySelector(".card-header");
      this._contentEl = this.shadowRoot.querySelector(".card-content");
    }

    this._headerEl.hidden = !config.title;
    this._headerEl.textContent = config.title || "";

    const tiles = hass ? config.tiles || [] : [];

    if (!hass || !tiles.length) {
      this._releaseActivePress();
      this._tiles = null;
      this._tilesSource = null;
      while (this._contentEl.firstChild) {
        this._contentEl.removeChild(this._contentEl.firstChild);
      }
      if (hass && !tiles.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "Add tiles in the card editor to show entities from ha-indi-client.";
        this._contentEl.appendChild(empty);
      }
      return;
    }

    // The common case is a hass update from some unrelated entity changing
    // state elsewhere on the system - the tile list itself hasn't changed.
    // Refresh each tile's live data in place instead of tearing down and
    // rebuilding the whole DOM tree, which used to destroy every tile's
    // interactive elements (an open select dropdown, input focus, etc.) on
    // every single state change. A tile's update() returns false when its
    // built structure no longer matches reality (e.g. an entity that was
    // unavailable at build time has since appeared, or vice versa), which
    // falls back to a full rebuild just like a changed tile list does.
    if (this._tilesSource === tiles) {
      const stale = this._tiles.map((t) => t.update(hass)).some((r) => r === false);
      if (!stale) return;
      // A rebuild would destroy the held button element; defer it until the
      // press ends (see _afterPressEnd).
      if (this._activePresses && this._activePresses.size) return;
    }

    // A full rebuild tears down and rebuilds every tile, including controls
    // that may be active. Release motion and clear image refresh timers first.
    this._releaseActivePress();
    this._clearTileIntervals();

    while (this._contentEl.firstChild) {
      this._contentEl.removeChild(this._contentEl.firstChild);
    }

    const grid = document.createElement("div");
    grid.className = "tiles-grid";
    this._tiles = tiles.map((tile) => {
      const built = this._buildTileEl(tile, hass);
      grid.appendChild(built.el);
      return built;
    });
    this._tilesSource = tiles;
    this._contentEl.appendChild(grid);
  }

  _buildTileEl(tile, hass) {
    let built;
    switch (tile.type) {
      case "toggle":
        built = this._buildToggleTile(tile, hass);
        break;
      case "select":
        built = this._buildSelectTile(tile, hass);
        break;
      case "stepper":
        built = this._buildStepperTile(tile, hass);
        break;
      case "gauge":
        built = this._buildGaugeTile(tile, hass);
        break;
      case "coordinate":
        built = this._buildCoordinateTile(tile, hass);
        break;
      case "image":
        built = this._buildImageTile(tile, hass);
        break;
      case "handcontrol":
        built = this._buildHandControlTile(tile, hass);
        break;
      case "button":
        built = this._buildButtonTile(tile, hass);
        break;
      default:
        built = this._buildValueTile(tile, hass);
    }

    const [defWidth, defHeight] = TILE_DEFAULT_SPAN[tile.type] || [1, 1];
    const width = Math.max(1, Math.min(4, Number(tile.width) || defWidth));
    const height = Math.max(1, Math.min(4, Number(tile.height) || defHeight));
    built.el.style.gridColumn = `span ${width}`;
    built.el.style.gridRow = `span ${height}`;
    return built;
  }

  _buildTileShell({ icon, name, value, moreInfoEntityId, control, footer }) {
    const tile = document.createElement("div");
    tile.className = "tile";
    if (moreInfoEntityId) tile.dataset.moreInfo = moreInfoEntityId;

    const main = document.createElement("div");
    main.className = "tile-main";

    const iconWrap = document.createElement("div");
    iconWrap.className = "tile-icon";
    const iconEl = document.createElement("ha-icon");
    iconEl.icon = icon;
    iconWrap.appendChild(iconEl);
    main.appendChild(iconWrap);

    const info = document.createElement("div");
    info.className = "tile-info";
    const nameEl = document.createElement("div");
    nameEl.className = "tile-name";
    nameEl.textContent = name;
    info.appendChild(nameEl);

    let valueEl;
    if (value instanceof Node) {
      info.appendChild(value);
    } else if (value !== undefined) {
      valueEl = document.createElement("div");
      valueEl.className = "tile-value";
      valueEl.textContent = value;
      info.appendChild(valueEl);
    }
    main.appendChild(info);

    if (control) {
      control.classList.add("tile-control");
      main.appendChild(control);
    }

    tile.appendChild(main);

    if (footer) {
      footer.classList.add("tile-footer");
      tile.appendChild(footer);
    }

    return { el: tile, iconEl, nameEl, valueEl };
  }

  _buildValueTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const compute = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const domain = entityId ? domainOf(entityId) : undefined;
      const unavailable = !stateObj;
      const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Value";
      const icon =
        tileConfig.icon ||
        (stateObj && stateObj.attributes.icon) ||
        (domain && FALLBACK_ICONS[domain]) ||
        TILE_TYPE_DEFAULT_ICON.value;
      const value = unavailable ? "unavailable" : formatState(hass, stateObj);
      return { name, icon, value };
    };

    const initial = compute(hass);
    const { el, iconEl, nameEl, valueEl } = this._buildTileShell({
      icon: initial.icon,
      name: initial.name,
      value: initial.value,
      moreInfoEntityId: entityId,
    });

    const update = (hass) => {
      const state = compute(hass);
      iconEl.icon = state.icon;
      nameEl.textContent = state.name;
      if (valueEl) valueEl.textContent = state.value;
    };

    return { el, update };
  }

  _buildToggleTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const compute = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const domain = entityId ? domainOf(entityId) : undefined;
            const unavailable =
        !stateObj || stateObj.state === "unavailable" || stateObj.state === "unknown"; const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Toggle";
      const icon =
        tileConfig.icon ||
        (stateObj && stateObj.attributes.icon) ||
        (domain && FALLBACK_ICONS[domain]) ||
        TILE_TYPE_DEFAULT_ICON.toggle;
      const on = !unavailable && stateObj.state === "on";
      return { name, icon, unavailable, on };
    };

    const initial = compute(hass);
    const control = document.createElement("ha-switch");
    if (entityId) control.dataset.toggle = entityId;
    control.checked = initial.on;
    control.disabled = initial.unavailable;

    const { el, iconEl, nameEl, valueEl } = this._buildTileShell({
      icon: initial.icon,
      name: initial.name,
      value: initial.unavailable ? "unavailable" : initial.on ? "On" : "Off",
      moreInfoEntityId: entityId,
      control,
    });

    const update = (hass) => {
      const state = compute(hass);
      iconEl.icon = state.icon;
      nameEl.textContent = state.name;
      control.checked = state.on;
      control.disabled = state.unavailable;
      if (valueEl) valueEl.textContent = state.unavailable ? "unavailable" : state.on ? "On" : "Off";
    };

    return { el, update };
  }

  _buildSelectTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const computeMeta = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Select";
      const icon = tileConfig.icon || (stateObj && stateObj.attributes.icon) || TILE_TYPE_DEFAULT_ICON.select;
      return { stateObj, name, icon };
    };

    const initial = computeMeta(hass);

    if (!initial.stateObj) {
      const { el } = this._buildTileShell({
        icon: initial.icon,
        name: initial.name,
        value: "unavailable",
        moreInfoEntityId: entityId,
      });
      // The entity may appear later; signal staleness so the card rebuilds
      // this tile (with its select control) once it does.
      return { el, update: (hass) => !computeMeta(hass).stateObj };
    }

    let currentValue = initial.stateObj.state;
    const optionsSignature = JSON.stringify(initial.stateObj.attributes.options || []);
    const selectEl = this._buildSelectEl(entityId, initial.stateObj, () => currentValue);

    const footer = document.createElement("div");
    footer.className = "tile-select";
    footer.appendChild(selectEl);

    const { el, iconEl, nameEl, valueEl } = this._buildTileShell({
      icon: initial.icon,
      name: initial.name,
      value: initial.stateObj.state,
      moreInfoEntityId: entityId,
      footer,
    });

    const update = (hass) => {
      const meta = computeMeta(hass);
      if (!meta.stateObj) return false;
      const liveOptions = JSON.stringify(meta.stateObj.attributes.options || []);
      if (liveOptions !== optionsSignature) return false;
      iconEl.icon = meta.icon;
      nameEl.textContent = meta.name;
      if (valueEl) valueEl.textContent = meta.stateObj.state;
      currentValue = meta.stateObj.state;
      // Sync the live select's displayed value without touching the DOM
      // node itself, so an open dropdown stays open through this update.
      if (selectEl.value !== currentValue) selectEl.value = currentValue;
      return true;
    };

    return { el, update };
  }

  _buildStepperTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const computeMeta = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const domain = entityId ? domainOf(entityId) : undefined;
      const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Value";
      const icon =
        tileConfig.icon ||
        (stateObj && stateObj.attributes.icon) ||
        (domain && FALLBACK_ICONS[domain]) ||
        TILE_TYPE_DEFAULT_ICON.stepper;
      return { stateObj, name, icon };
    };

    const initial = computeMeta(hass);
    if (!initial.stateObj) {
      const { el } = this._buildTileShell({
        icon: initial.icon,
        name: initial.name,
        value: "unavailable",
        moreInfoEntityId: entityId,
      });
      return { el, update: (hass) => !computeMeta(hass).stateObj };
    }

    const footer = document.createElement("div");
    footer.className = "tile-stepper-footer";
    const { el: stepperEl, applyLiveState } = this._buildStepperEl(entityId, initial.stateObj);
    footer.appendChild(stepperEl);

    const { el, iconEl, nameEl } = this._buildTileShell({
      icon: initial.icon,
      name: initial.name,
      moreInfoEntityId: entityId,
      footer,
    });

    const update = (hass) => {
      const meta = computeMeta(hass);
      if (!meta.stateObj) return false;
      iconEl.icon = meta.icon;
      nameEl.textContent = meta.name;
      applyLiveState(meta.stateObj);
      return true;
    };

    return { el, update };
  }

  _buildGaugeTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const computeMeta = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Gauge";
      const icon = tileConfig.icon || (stateObj && stateObj.attributes.icon) || TILE_TYPE_DEFAULT_ICON.gauge;
      return { stateObj, name, icon };
    };

    const initial = computeMeta(hass);
    if (!initial.stateObj) {
      const { el } = this._buildTileShell({
        icon: initial.icon,
        name: initial.name,
        value: "unavailable",
        moreInfoEntityId: entityId,
      });
      return { el, update: (hass) => !computeMeta(hass).stateObj };
    }

    const circumference = 2 * Math.PI * 15.9;
    const computeDasharray = (stateObj) => {
      const attrNum = (v) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
      const attrMin = attrNum(stateObj.attributes.min);
      const attrMax = attrNum(stateObj.attributes.max);
      const min = tileConfig.min != null ? Number(tileConfig.min) : attrMin != null ? attrMin : 0;
      const max = tileConfig.max != null ? Number(tileConfig.max) : attrMax != null ? attrMax : 100;
      const raw = Number(stateObj.state);
      const pct = Number.isFinite(raw) ? Math.max(0, Math.min(1, (raw - min) / (max - min || 1))) : 0;
      return `${circumference * pct} ${circumference}`;
    };

    const footer = document.createElement("div");
    footer.className = "tile-gauge";

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 36 36");
    svg.classList.add("gauge-svg");
    const bg = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    bg.setAttribute("cx", "18");
    bg.setAttribute("cy", "18");
    bg.setAttribute("r", "15.9");
    bg.setAttribute("class", "gauge-bg");
    const fg = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    fg.setAttribute("cx", "18");
    fg.setAttribute("cy", "18");
    fg.setAttribute("r", "15.9");
    fg.setAttribute("class", "gauge-fg");
    fg.setAttribute("stroke-dasharray", computeDasharray(initial.stateObj));
    svg.appendChild(bg);
    svg.appendChild(fg);
    footer.appendChild(svg);

    const valueEl = document.createElement("div");
    valueEl.className = "gauge-value";
    valueEl.textContent = formatState(hass, initial.stateObj);
    footer.appendChild(valueEl);

    const { el, iconEl, nameEl } = this._buildTileShell({
      icon: initial.icon,
      name: initial.name,
      moreInfoEntityId: entityId,
      footer,
    });

    const update = (hass) => {
      const meta = computeMeta(hass);
      if (!meta.stateObj) return false;
      iconEl.icon = meta.icon;
      nameEl.textContent = meta.name;
      fg.setAttribute("stroke-dasharray", computeDasharray(meta.stateObj));
      valueEl.textContent = formatState(hass, meta.stateObj);
      return true;
    };

    return { el, update };
  }

  _buildCoordinateTile(tileConfig, hass) {
    const entityIds = tileConfig.entities || [];
    const name = tileConfig.name || "Coordinates";
    const icon = tileConfig.icon || TILE_TYPE_DEFAULT_ICON.coordinate;

    const value = document.createElement("div");
    value.className = "tile-coords";
    const rows = entityIds.map((entityId) => {
      const row = document.createElement("div");
      row.className = "tile-coord-row";
      const labelEl = document.createElement("span");
      labelEl.className = "tile-coord-label";
      const textEl = document.createElement("span");
      row.appendChild(labelEl);
      row.appendChild(textEl);
      value.appendChild(row);
      return { entityId, labelEl, textEl };
    });

    const updateRows = (hass) => {
      rows.forEach(({ entityId, labelEl, textEl }) => {
        const stateObj = hass ? hass.states[entityId] : undefined;
        const shortName = shortEntityName(hass, entityId, stateObj);
        const axisMatch = shortName.match(/\b(RA|DEC|AZ|ALT)\b/i);
        labelEl.textContent = axisMatch ? axisMatch[1].toUpperCase() : shortName;
        textEl.textContent = stateObj ? formatState(hass, stateObj) : "unavailable";
      });
    };
    updateRows(hass);

    const { el } = this._buildTileShell({ icon, name, value, moreInfoEntityId: entityIds[0] });

    return { el, update: updateRows };
  }

  _buildImageTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const computeMeta = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Camera";
      const picture = stateObj && stateObj.attributes.entity_picture;
      const lastUpdated = stateObj && stateObj.last_updated;
      return { name, picture, lastUpdated };
    };
    const icon = tileConfig.icon || TILE_TYPE_DEFAULT_ICON.image;

    const initial = computeMeta(hass);
    const footer = document.createElement("div");
    footer.className = "tile-image";

    let imgEl;
    if (initial.picture) {
      imgEl = document.createElement("img");
      imgEl.src = initial.picture;
      imgEl.alt = initial.name;
      footer.appendChild(imgEl);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "tile-image-placeholder";
      placeholder.textContent = "No image";
      footer.appendChild(placeholder);
    }

    const { el, nameEl } = this._buildTileShell({ icon, name: initial.name, moreInfoEntityId: entityId, footer });

    let lastUpdated = initial.lastUpdated;
    let currentPicture = initial.picture;
    const refreshImage = () => {
      if (!imgEl || !currentPicture) return;
      const url = new URL(currentPicture, window.location.href);
      url.searchParams.set("ha_indi_refresh", String(Date.now()));
      imgEl.src = url.toString();
    };
    if (imgEl && tileConfig.refresh_seconds) {
      if (!this._tileIntervals) this._tileIntervals = [];
      this._tileIntervals.push(setInterval(refreshImage, tileConfig.refresh_seconds * 1000));
    }

    const update = (hass) => {
      const meta = computeMeta(hass);
      if (!!meta.picture !== !!initial.picture) return false;
      nameEl.textContent = meta.name;
      if (imgEl && meta.picture && (meta.picture !== currentPicture || meta.lastUpdated !== lastUpdated)) {
        currentPicture = meta.picture;
        lastUpdated = meta.lastUpdated;
        refreshImage();
        imgEl.alt = meta.name;
      }
      return true;
    };

    return { el, update };
  }

  _buildHandControlTile(tileConfig, hass) {
    const name = tileConfig.name || "Hand control";
    const icon = tileConfig.icon || TILE_TYPE_DEFAULT_ICON.handcontrol;

    const pad = document.createElement("div");
    pad.className = "handcontrol-pad";

    HANDCONTROL_DIRECTIONS.forEach((dir) => {
      const entityId = tileConfig[dir];
      if (!entityId && !HANDCONTROL_CARDINALS.includes(dir)) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `handcontrol-btn handcontrol-${dir}`;
      btn.setAttribute("aria-label", HANDCONTROL_DIRECTION_LABELS[dir]);
      const iconEl = document.createElement("ha-icon");
      iconEl.icon = HANDCONTROL_DIRECTION_ICONS[dir];
      btn.appendChild(iconEl);
      if (!entityId) {
        btn.disabled = true;
      } else {
        const press = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!this._activePresses) this._activePresses = new Set();
          if (this._activePresses.has(entityId)) return;
          this._activePresses.add(entityId);
          this._addPressSafetyListeners();
          if (this._stuckReleases) this._stuckReleases.delete(entityId);
          this._call(domainOf(entityId), "turn_on", { entity_id: entityId }, {
            message: `Hand control: couldn't start ${entityId}`,
          });
          if (tileConfig.max_hold_seconds) {
            if (!this._pressTimers) this._pressTimers = new Map();
            const timer = setTimeout(() => {
              if (!this._activePresses || !this._activePresses.has(entityId)) return;
              this._activePresses.delete(entityId);
              this._releasePress(entityId);
              this._afterPressEnd();
            }, tileConfig.max_hold_seconds * 1000);
            this._pressTimers.set(entityId, timer);
          }
        };
        const release = (ev) => {
          if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
          }
          if (!this._activePresses || !this._activePresses.has(entityId)) return;
          this._activePresses.delete(entityId);
          this._releasePress(entityId);
          this._afterPressEnd();
        };
        btn.addEventListener("pointerdown", press);
        btn.addEventListener("pointerup", release);
        btn.addEventListener("pointerleave", release);
        btn.addEventListener("pointercancel", release);
        btn.addEventListener("keydown", (ev) => {
          if (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar") return;
          if (ev.repeat) return;
          press(ev);
        });
        btn.addEventListener("keyup", (ev) => {
          if (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar") return;
          release(ev);
        });
        btn.addEventListener("blur", release);
      }
      pad.appendChild(btn);
    });

    const center = document.createElement("button");
    center.type = "button";
    center.className = "handcontrol-center handcontrol-stop-all";
    center.setAttribute("aria-label", "Stop all motion");
    center.title = "Stop all motion";
    const centerIcon = document.createElement("ha-icon");
    centerIcon.icon = "mdi:stop-circle-outline";
    center.appendChild(centerIcon);
    center.appendChild(document.createTextNode("STOP"));
    center.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this._stopAllMotion(tileConfig);
    });
    pad.appendChild(center);

    const footer = document.createElement("div");
    footer.appendChild(pad);

    // The pad itself never changes: the directional buttons fire services
    // against the entity ids from the tile config. Only the optional slew
    // rate dropdown follows hass, so it is the only thing refreshed here.
    let update = () => true;
    const slewEntityId = tileConfig.slew_rate;
    if (slewEntityId) {
      const slewWrap = document.createElement("div");
      slewWrap.className = "tile-select handcontrol-slew";
      let slewSelect = null;

      const buildSlewSelect = (stateObj) => {
        slewSelect = this._buildSelectEl(slewEntityId, stateObj, () => {
          const live = this._hass && this._hass.states[slewEntityId];
          return live ? live.state : undefined;
        });
        slewWrap.appendChild(slewSelect);
      };

      const initialSlew = hass && hass.states[slewEntityId];
      if (initialSlew) {
        buildSlewSelect(initialSlew);
      } else {
        slewWrap.classList.add("handcontrol-slew-unavailable");
        slewWrap.textContent = "Slew rate unavailable";
      }
      footer.appendChild(slewWrap);

      update = (hass) => {
        const stateObj = hass && hass.states[slewEntityId];
        // Entity appeared or disappeared since build: rebuild to match.
        if (!!stateObj !== !!slewSelect) return false;
        if (slewSelect && slewSelect.value !== stateObj.state) slewSelect.value = stateObj.state;
        return true;
      };
    }

    const { el } = this._buildTileShell({ icon, name, footer });
    return { el, update };
  }

  _buildButtonTile(tileConfig, hass) {
    const entityId = tileConfig.entity;
    const domain = entityId ? domainOf(entityId) : undefined;
    const computeMeta = (hass) => {
      const stateObj = entityId && hass ? hass.states[entityId] : undefined;
      const name = tileConfig.name || shortEntityName(hass, entityId, stateObj) || "Button";
      const icon = tileConfig.icon || (stateObj && stateObj.attributes.icon) || TILE_TYPE_DEFAULT_ICON.button;
      return { name, icon };
    };

    const initial = computeMeta(hass);

    const control = document.createElement("button");
    control.type = "button";
    control.className = "tile-action-btn";
    control.textContent = tileConfig.label || "Run";
    control.disabled = !entityId;
    control.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!entityId) return;
      if (domain === "script") {
        this._call("script", "turn_on", { entity_id: entityId });
      } else if (domain === "button") {
        this._call("button", "press", { entity_id: entityId });
      } else if (domain === "scene") {
        this._call("scene", "turn_on", { entity_id: entityId });
      } else {
        this._call(domain, "turn_on", { entity_id: entityId });
      }
    });

    const { el, iconEl, nameEl } = this._buildTileShell({
      icon: initial.icon,
      name: initial.name,
      moreInfoEntityId: entityId,
      control,
    });

    const update = (hass) => {
      const meta = computeMeta(hass);
      iconEl.icon = meta.icon;
      nameEl.textContent = meta.name;
    };

    return { el, update };
  }

  _buildSelectEl(entityId, stateObj, getCurrentValue) {
    const options = stateObj.attributes.options || [];

    if (customElements.get("ha-select") && customElements.get("mwc-list-item")) {
      const selectEl = document.createElement("ha-select");
      selectEl.naturalMenuWidth = true;
      selectEl.label = "";
      options.forEach((option) => {
        const item = document.createElement("mwc-list-item");
        item.value = option;
        item.setAttribute("value", option);
        item.textContent = option;
        selectEl.appendChild(item);
      });
      // Set the current value only after its mwc-list-item exists, otherwise
      // ha-select has nothing to match against and shows blank until the
      // user opens the menu themselves.
      selectEl.value = stateObj.state;
      selectEl.addEventListener("selected", (ev) => {
        ev.stopPropagation();
        const option = options[ev.detail.index];
        if (option && option !== getCurrentValue()) {
          this._call("select", "select_option", { entity_id: entityId, option });
        }
      });
      selectEl.addEventListener("click", (ev) => ev.stopPropagation());
      selectEl.addEventListener("closed", (ev) => ev.stopPropagation());
      return selectEl;
    }

    const nativeSelect = document.createElement("select");
    nativeSelect.className = "native-select";
    options.forEach((option) => {
      const opt = document.createElement("option");
      opt.value = option;
      opt.textContent = option;
      if (option === stateObj.state) opt.selected = true;
      nativeSelect.appendChild(opt);
    });
    nativeSelect.addEventListener("click", (ev) => ev.stopPropagation());
    nativeSelect.addEventListener("change", (ev) => {
      ev.stopPropagation();
      this._call("select", "select_option", { entity_id: entityId, option: ev.target.value });
    });
    return nativeSelect;
  }

  _buildStepperEl(entityId, stateObj) {
    const domain = domainOf(entityId);

    const clamp = (value, min, max) => {
      let out = value;
      if (!Number.isNaN(min)) out = Math.max(min, out);
      if (!Number.isNaN(max)) out = Math.min(max, out);
      return out;
    };

    // Optimistic local target so two quick clicks don't both read the same
    // hass state (which only updates after the device round trip) and send
    // the same value twice. Cleared once the live state catches up.
    let pending = null;
    let pendingLastUpdated = null;

    const setValue = (direction) => {
      // Read the current value and limits because drivers may update them
      // after a property is redefined (for example after homing a focuser).
      const current = (this._hass && this._hass.states[entityId]) || stateObj;
      const min = Number(current.attributes?.min);
      const max = Number(current.attributes?.max);
      const step = Number(current.attributes?.step) || 1;
      const liveNum = Number(current.state);
      const currentNum = pending !== null ? pending : liveNum;
      // current.state is "unavailable"/"unknown" (or otherwise non-numeric)
      // when the entity has no usable value - bail out rather than sending
      // set_value with NaN, which serializes to null over the websocket.
      if (Number.isNaN(currentNum)) return;
      // Fractional steps accumulate binary floating point error, so round to
      // the current step before applying the live range.
      const next = clamp(roundToStep(currentNum + direction * step, step), min, max);
      pending = next;
      pendingLastUpdated = current.last_updated;
      const unit = current.attributes && current.attributes.unit_of_measurement;
      valueEl.textContent = unit ? `${next} ${unit}` : String(next);
      this._call(domain, "set_value", { entity_id: entityId, value: next }, {
        onError: () => {
          if (pending !== next) return;
          pending = null;
          pendingLastUpdated = null;
          const latest = (this._hass && this._hass.states[entityId]) || current;
          valueEl.textContent = formatState(this._hass, latest);
        },
      });
      setTimeout(() => {
        if (pending !== next) return;
        pending = null;
        pendingLastUpdated = null;
        const latest = (this._hass && this._hass.states[entityId]) || current;
        valueEl.textContent = formatState(this._hass, latest);
      }, 3000);
    };

    const wrap = document.createElement("div");
    wrap.className = "stepper";

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "stepper-btn";
    const minusIcon = document.createElement("ha-icon");
    minusIcon.icon = "mdi:minus";
    minusBtn.appendChild(minusIcon);
    minusBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setValue(-1);
    });
    wrap.appendChild(minusBtn);

    const valueEl = document.createElement("span");
    valueEl.className = "stepper-value";
    valueEl.textContent = formatState(this._hass, stateObj);
    wrap.appendChild(valueEl);

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "stepper-btn";
    const plusIcon = document.createElement("ha-icon");
    plusIcon.icon = "mdi:plus";
    plusBtn.appendChild(plusIcon);
    plusBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setValue(1);
    });
    wrap.appendChild(plusBtn);

    const setDisabled = (disabled) => {
      minusBtn.disabled = disabled;
      plusBtn.disabled = disabled;
    };
    setDisabled(Number.isNaN(Number(stateObj.state)));

    const applyLiveState = (liveStateObj) => {
      const liveNum = Number(liveStateObj.state);
      const liveStep = Number(liveStateObj.attributes?.step) || 1;
      if (pending !== null && (
        (!Number.isNaN(liveNum) && roundToStep(liveNum, liveStep) === pending) ||
        (pendingLastUpdated && liveStateObj.last_updated !== pendingLastUpdated)
      )) {
        pending = null;
        pendingLastUpdated = null;
      }
      setDisabled(Number.isNaN(liveNum));
      if (pending === null) {
        valueEl.textContent = formatState(this._hass, liveStateObj);
      }
    };

    return { el: wrap, valueEl, applyLiveState };
  }

  _styles() {
    return `
      ha-card { display: flex; flex-direction: column; }
      .card-header { font-size: 1.2em; font-weight: 500; padding: 16px 16px 0; }
      .card-content { padding: 8px 16px 16px; }
      .empty { color: var(--secondary-text-color); padding: 16px 0; text-align: center; }

      .tiles-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
        grid-auto-rows: minmax(96px, auto); gap: 8px;
      }
      .tile {
        background: var(--ha-card-background, var(--card-background-color, #fff));
        border-radius: 12px; border: 1px solid var(--divider-color);
        padding: 10px; display: flex; flex-direction: column; gap: 8px; cursor: pointer;
        overflow: hidden;
      }
      .tile-main { display: flex; align-items: center; gap: 8px; }
      .tile-icon {
        flex: none; width: 36px; height: 36px; border-radius: 50%;
        background: rgba(var(--rgb-primary-color, 3, 155, 229), 0.15);
        display: flex; align-items: center; justify-content: center;
      }
      .tile-icon ha-icon { color: var(--primary-color); }
      .tile-info { flex: 1; min-width: 0; }
      .tile-name {
        font-size: 0.8em; color: var(--secondary-text-color);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .tile-value {
        font-size: 1.1em; font-weight: 500;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .tile-control { flex: none; }
      .tile-footer { margin-top: 4px; }

      .tile-coords { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .tile-coord-row { display: flex; justify-content: space-between; gap: 8px; font-size: 0.95em; min-width: 0; }
      .tile-coord-label {
        color: var(--secondary-text-color); flex: none;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .tile-coord-row > span:last-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

      .tile-gauge { display: flex; flex-direction: column; align-items: center; gap: 4px; }
      .gauge-svg { width: 64px; height: 64px; transform: rotate(-90deg); }
      .gauge-bg { fill: none; stroke: var(--divider-color); stroke-width: 3; }
      .gauge-fg {
        fill: none; stroke: var(--primary-color); stroke-width: 3; stroke-linecap: round;
        transition: stroke-dasharray 0.3s ease;
      }
      .gauge-value { font-weight: 500; }

      .tile-action-btn {
        background: var(--primary-color); color: var(--text-primary-color, #fff); border: none;
        border-radius: 8px; padding: 6px 14px; cursor: pointer; flex: none;
      }
      .tile-action-btn:disabled { opacity: 0.4; cursor: default; }

      .tile-image { border-radius: 8px; overflow: hidden; line-height: 0; }
      .tile-image img { width: 100%; display: block; }
      .tile-image-placeholder { padding: 24px; text-align: center; color: var(--secondary-text-color); }

      .tile-select, .tile-select ha-select { width: 100%; }
      .tile-stepper-footer { display: flex; justify-content: center; }
      .stepper { display: flex; align-items: center; gap: 8px; }
      .stepper-btn {
        background: none; border: 1px solid var(--divider-color); border-radius: 50%;
        width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;
        cursor: pointer; color: var(--primary-text-color); flex: none;
      }
      .stepper-btn:disabled { opacity: 0.4; cursor: default; }
      .stepper-value { min-width: 64px; text-align: center; font-variant-numeric: tabular-nums; }
      .native-select {
        background: var(--card-background-color); color: var(--primary-text-color);
        border: 1px solid var(--divider-color); border-radius: 4px; padding: 4px 8px;
      }

      .handcontrol-pad {
        display: grid; grid-template-columns: repeat(3, 48px); grid-template-rows: repeat(3, 48px);
        gap: 4px; justify-content: center; margin: 8px auto 0;
      }
      .handcontrol-north { grid-column: 2; grid-row: 1; }
      .handcontrol-west { grid-column: 1; grid-row: 2; }
      .handcontrol-center {
        grid-column: 2; grid-row: 2; display: flex; flex-direction: column; gap: 2px;
        align-items: center; justify-content: center; color: var(--secondary-text-color);
      }
      .handcontrol-stop-all {
        border: 1px solid var(--error-color, #db4437); background: none; border-radius: 8px;
        color: var(--error-color, #db4437); cursor: pointer; font-size: 10px; font-weight: 700;
      }
      .handcontrol-east { grid-column: 3; grid-row: 2; }
      .handcontrol-northwest { grid-column: 1; grid-row: 1; }
      .handcontrol-northeast { grid-column: 3; grid-row: 1; }
      .handcontrol-southwest { grid-column: 1; grid-row: 3; }
      .handcontrol-southeast { grid-column: 3; grid-row: 3; }
      .handcontrol-south { grid-column: 2; grid-row: 3; }
      .handcontrol-btn {
        border-radius: 50%; border: 1px solid var(--divider-color); background: none;
        display: flex; align-items: center; justify-content: center; cursor: pointer;
        color: var(--primary-text-color); touch-action: none; user-select: none;
      }
      .handcontrol-btn:active { background: var(--primary-color); color: var(--text-primary-color, #fff); }
      .handcontrol-btn:disabled { opacity: 0.3; cursor: default; }
      .handcontrol-slew { margin-top: 8px; }
      .handcontrol-slew-unavailable { color: var(--secondary-text-color); font-size: 0.85em; text-align: center; }
    `;
  }
}

class HaIndiCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { tiles: [], ...config };
    this._composerType = this._composerType || "value";
    this._composerEntities = this._composerEntities || {};
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    // hass updates arrive on every state change system-wide. A full _render()
    // would wipe the composer's name field and any in-progress entity-picker
    // search/focus, so after the first paint just refresh the pickers in place.
    if (first || !this.shadowRoot || !this.shadowRoot.firstChild) {
      this._render();
      return;
    }
    this.shadowRoot.querySelectorAll("ha-entity-picker").forEach((picker) => {
      picker.hass = hass;
    });
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
    }
    this._render();
  }

  _updateConfig(newConfig) {
    this._config = newConfig;
    fireEvent(this, "config-changed", { config: this._config });
    this._render();
  }

  _render() {
    if (!this.shadowRoot || !this._hass || !this._config) return;
    this.shadowRoot.innerHTML = `<style>${this._styles()}</style>`;
    const root = document.createElement("div");
    root.className = "editor";

    root.appendChild(this._buildGeneralFields());
    root.appendChild(this._buildSuggestionsEditor());
    root.appendChild(this._buildTileListEditor());
    root.appendChild(this._buildTileComposer());

    this.shadowRoot.appendChild(root);
  }

  _buildGeneralFields() {
    const wrap = document.createElement("div");
    wrap.className = "card-config";
    const titleField = document.createElement("ha-textfield");
    titleField.label = "Title";
    titleField.value = this._config.title || "";
    titleField.addEventListener("change", (ev) => {
      this._updateConfig({ ...this._config, title: ev.target.value });
    });
    wrap.appendChild(titleField);
    return wrap;
  }

  _buildSuggestionsEditor() {
    const devices = discoverIndiDevices(this._hass);
    const suggestions = [];
    devices.forEach((device) => {
      suggestTilesForDevice(device, this._hass).forEach((s) => suggestions.push(s));
    });

    if (!suggestions.length) return document.createDocumentFragment();

    const wrap = document.createElement("div");
    wrap.className = "suggestions";
    const heading = document.createElement("div");
    heading.className = "heading";
    heading.textContent = "Suggested tiles";
    wrap.appendChild(heading);

    suggestions.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suggestion-btn";
      btn.textContent = `+ ${s.label}`;
      btn.addEventListener("click", () => {
        const tiles = [...(this._config.tiles || []), s.tile];
        this._updateConfig({ ...this._config, tiles });
      });
      wrap.appendChild(btn);
    });

    return wrap;
  }

  _buildTileListEditor() {
    const wrap = document.createElement("div");
    wrap.className = "tile-list";

    const heading = document.createElement("div");
    heading.className = "heading";
    heading.textContent = "Tiles";
    wrap.appendChild(heading);

    const tiles = this._config.tiles || [];
    if (!tiles.length) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = "No tiles yet — add one below.";
      wrap.appendChild(note);
    }

    if (tiles.length > 1) {
      const hint = document.createElement("div");
      hint.className = "note";
      hint.textContent = "Drag a tile by its handle to reorder it, or use the arrow buttons.";
      wrap.appendChild(hint);
    }

    tiles.forEach((tile, index) => {
      const row = document.createElement("div");
      row.className = "tile-row";
      row.draggable = true;

      row.addEventListener("dragstart", (ev) => {
        this._dragIndex = index;
        row.classList.add("dragging");
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("dragging");
      });
      row.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        row.classList.add("drag-over");
      });
      row.addEventListener("dragleave", () => {
        row.classList.remove("drag-over");
      });
      row.addEventListener("drop", (ev) => {
        ev.preventDefault();
        row.classList.remove("drag-over");
        const from = this._dragIndex;
        this._dragIndex = undefined;
        if (from === undefined || from === index) return;
        // The drop target's own index shifts left by one once the source is
        // removed from earlier in the array, for a downward move.
        const to = from < index ? index - 1 : index;
        this._updateConfig({ ...this._config, tiles: arrayMove(tiles, from, to) });
      });

      const grip = document.createElement("ha-icon");
      grip.icon = "mdi:drag-vertical";
      grip.className = "drag-handle";
      row.appendChild(grip);

      const label = document.createElement("span");
      label.className = "tile-row-label";
      label.textContent = this._describeTile(tile);
      row.appendChild(label);

      const [defWidth, defHeight] = TILE_DEFAULT_SPAN[tile.type] || [1, 1];
      const widthInput = document.createElement("input");
      widthInput.type = "number";
      widthInput.min = "1";
      widthInput.max = "4";
      widthInput.step = "1";
      widthInput.title = "Width (grid columns, 1-4)";
      widthInput.className = "size-input";
      widthInput.value = String(tile.width || defWidth);
      widthInput.addEventListener("change", (ev) => {
        const width = Math.max(1, Math.min(4, Math.round(Number(ev.target.value)) || defWidth));
        const newTiles = tiles.map((t, i) => (i === index ? { ...t, width } : t));
        this._updateConfig({ ...this._config, tiles: newTiles });
      });
      row.appendChild(widthInput);

      const heightInput = document.createElement("input");
      heightInput.type = "number";
      heightInput.min = "1";
      heightInput.max = "4";
      heightInput.step = "1";
      heightInput.title = "Height (grid rows, 1-4)";
      heightInput.className = "size-input";
      heightInput.value = String(tile.height || defHeight);
      heightInput.addEventListener("change", (ev) => {
        const height = Math.max(1, Math.min(4, Math.round(Number(ev.target.value)) || defHeight));
        const newTiles = tiles.map((t, i) => (i === index ? { ...t, height } : t));
        this._updateConfig({ ...this._config, tiles: newTiles });
      });
      row.appendChild(heightInput);

      // Drag-and-drop is pointer-only; keep these so keyboard users can
      // still reorder tiles.
      row.appendChild(
        this._buildIconButton("mdi:arrow-up", index === 0, () => {
          this._updateConfig({ ...this._config, tiles: arrayMove(tiles, index, index - 1) });
        })
      );
      row.appendChild(
        this._buildIconButton("mdi:arrow-down", index === tiles.length - 1, () => {
          this._updateConfig({ ...this._config, tiles: arrayMove(tiles, index, index + 1) });
        })
      );
      row.appendChild(
        this._buildIconButton("mdi:delete", false, () => {
          this._updateConfig({ ...this._config, tiles: tiles.filter((_, i) => i !== index) });
        })
      );

      wrap.appendChild(row);
    });

    return wrap;
  }

  _describeTile(tile) {
    const typeLabels = {
      value: "Value",
      toggle: "Toggle",
      select: "Dropdown",
      stepper: "Stepper",
      gauge: "Gauge",
      coordinate: "Coordinates",
      image: "Image",
      handcontrol: "Hand control",
      button: "Button",
    };
    const label = typeLabels[tile.type] || tile.type;
    return tile.name ? `${label} — ${tile.name}` : label;
  }

  _buildTileComposer() {
    const wrap = document.createElement("div");
    wrap.className = "composer";

    const heading = document.createElement("div");
    heading.className = "heading";
    heading.textContent = "Add a tile";
    wrap.appendChild(heading);

    const typeSelect = document.createElement("select");
    typeSelect.className = "native-select";
    TILE_TYPE_LABELS.forEach(([value, label]) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      typeSelect.appendChild(opt);
    });
    typeSelect.value = this._composerType;
    typeSelect.addEventListener("change", (ev) => {
      this._composerType = ev.target.value;
      this._composerEntities = {};
      this._render();
    });
    wrap.appendChild(typeSelect);

    const fieldsWrap = document.createElement("div");
    fieldsWrap.className = "composer-fields";
    wrap.appendChild(fieldsWrap);

    const nameField = document.createElement("ha-textfield");
    nameField.label = "Name (optional)";
    nameField.value = this._composerName || "";
    nameField.addEventListener("change", (ev) => {
      this._composerName = ev.target.value;
    });
    fieldsWrap.appendChild(nameField);

    const buildPicker = (label, domains) => {
      const picker = document.createElement("ha-entity-picker");
      picker.hass = this._hass;
      picker.label = label;
      if (domains) picker.includeDomains = domains;
      return picker;
    };

    const type = this._composerType;
    if (type === "coordinate") {
      const p1 = buildPicker("Entity 1 (e.g. RA)", ["sensor", "number", "input_number"]);
      p1.value = this._composerEntities.e1 || "";
      p1.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._composerEntities.e1 = ev.detail.value;
      });
      fieldsWrap.appendChild(p1);

      const p2 = buildPicker("Entity 2 (e.g. DEC)", ["sensor", "number", "input_number"]);
      p2.value = this._composerEntities.e2 || "";
      p2.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._composerEntities.e2 = ev.detail.value;
      });
      fieldsWrap.appendChild(p2);
    } else if (type === "handcontrol") {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = "Pick at least one direction. Diagonals and the slew rate are optional.";
      fieldsWrap.appendChild(note);

      HANDCONTROL_DIRECTIONS.forEach((dir) => {
        const p = buildPicker(HANDCONTROL_DIRECTION_LABELS[dir], ["switch"]);
        p.value = this._composerEntities[dir] || "";
        p.addEventListener("value-changed", (ev) => {
          ev.stopPropagation();
          this._composerEntities[dir] = ev.detail.value;
        });
        fieldsWrap.appendChild(p);
      });

      const slewPicker = buildPicker("Slew rate", ["select"]);
      slewPicker.value = this._composerEntities.slew_rate || "";
      slewPicker.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._composerEntities.slew_rate = ev.detail.value;
      });
      fieldsWrap.appendChild(slewPicker);
    } else {
      const domains =
        type === "toggle"
          ? TOGGLE_DOMAINS
          : type === "select"
            ? ["select"]
            : type === "stepper"
              ? ["number", "input_number"]
              : type === "gauge"
                ? ["number", "input_number", "sensor"]
                : type === "image"
                  ? ["camera"]
                  : type === "button"
                    ? ["script", "button", "scene"]
                    : undefined;
      const p = buildPicker("Entity", domains);
      p.value = this._composerEntities.entity || "";
      p.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._composerEntities.entity = ev.detail.value;
      });
      fieldsWrap.appendChild(p);
    }

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "add-section";
    addBtn.textContent = "+ Add tile";
    addBtn.addEventListener("click", () => {
      let tile;
      if (type === "coordinate") {
        const entities = [this._composerEntities.e1, this._composerEntities.e2].filter(Boolean);
        if (entities.length < 2) return;
        tile = { type: "coordinate", entities, name: this._composerName || undefined };
      } else if (type === "handcontrol") {
        const directions = {};
        HANDCONTROL_DIRECTIONS.forEach((dir) => {
          if (this._composerEntities[dir]) directions[dir] = this._composerEntities[dir];
        });
        if (!Object.keys(directions).length) return;
        tile = { type: "handcontrol", ...directions, name: this._composerName || undefined };
        if (this._composerEntities.slew_rate) tile.slew_rate = this._composerEntities.slew_rate;
      } else {
        if (!this._composerEntities.entity) return;
        tile = { type, entity: this._composerEntities.entity, name: this._composerName || undefined };
      }
      const tiles = [...(this._config.tiles || []), tile];
      this._composerEntities = {};
      this._composerName = "";
      this._updateConfig({ ...this._config, tiles });
    });
    wrap.appendChild(addBtn);

    return wrap;
  }

  _buildIconButton(icon, disabled, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "icon-btn";
    btn.disabled = disabled;
    const iconEl = document.createElement("ha-icon");
    iconEl.icon = icon;
    btn.appendChild(iconEl);
    btn.addEventListener("click", onClick);
    return btn;
  }

  _styles() {
    return `
      .editor { display: flex; flex-direction: column; gap: 16px; padding: 8px 0; }
      .card-config { display: flex; flex-direction: column; gap: 12px; }
      ha-textfield, ha-entity-picker { width: 100%; }
      .heading { font-weight: 500; color: var(--secondary-text-color); }
      .note { color: var(--secondary-text-color); font-size: 0.9em; }

      .suggestions { display: flex; flex-direction: column; gap: 4px; }
      .suggestion-btn {
        align-self: flex-start; background: none; border: 1px solid var(--divider-color);
        border-radius: 8px; padding: 6px 12px; cursor: pointer; color: var(--primary-color);
      }

      .tile-list { display: flex; flex-direction: column; gap: 4px; }
      .tile-row {
        display: flex; align-items: center; gap: 4px; padding: 4px 0;
        border-top: 2px solid transparent;
      }
      .tile-row.dragging { opacity: 0.4; }
      .tile-row.drag-over { border-top-color: var(--primary-color); }
      .drag-handle { cursor: grab; color: var(--secondary-text-color); flex: none; }
      .tile-row-label { flex: 1; }
      .size-input {
        width: 40px; text-align: center; border: 1px solid var(--divider-color);
        border-radius: 4px; background: var(--card-background-color); color: var(--primary-text-color);
      }

      .composer {
        display: flex; flex-direction: column; gap: 8px;
        border-top: 1px solid var(--divider-color); padding-top: 12px;
      }
      .composer-fields { display: flex; flex-direction: column; gap: 8px; }
      .native-select {
        background: var(--card-background-color); color: var(--primary-text-color);
        border: 1px solid var(--divider-color); border-radius: 4px; padding: 8px;
      }

      .icon-btn {
        background: none; border: none; cursor: pointer; padding: 4px;
        color: var(--primary-text-color); display: flex; align-items: center;
      }
      .icon-btn:disabled { opacity: 0.3; cursor: default; }
      .add-section {
        align-self: flex-start; background: none; border: 1px dashed var(--divider-color);
        border-radius: 8px; padding: 8px 16px; cursor: pointer; color: var(--primary-color);
      }
    `;
  }
}

if (!customElements.get("ha-indi-card")) {
  customElements.define("ha-indi-card", HaIndiCard);
}
if (!customElements.get("ha-indi-card-editor")) {
  customElements.define("ha-indi-card-editor", HaIndiCardEditor);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: "ha-indi-card",
  name: "INDI Card",
  description:
    "A Home Assistant tile-style dashboard for ha-indi-client: combine only the entities you pick — readouts, toggles, a coordinate pair, a camera image, a mount hand control — into tiles, with smart suggestions from the entities ha-indi-client exposes.",
  preview: false,
});

console.info(
  `%c HA-INDI-CARD %c v${CARD_VERSION} `,
  "color: white; background: #039be5; font-weight: 700; border-radius: 4px 0 0 4px; padding: 2px 0 2px 8px;",
  "color: #039be5; background: white; font-weight: 700; border-radius: 0 4px 4px 0; padding: 2px 8px 2px 0;"
);
