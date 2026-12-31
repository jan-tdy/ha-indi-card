# Changelog

## Unreleased

- Fixed tiles (coordinates, values, gauges, images) freezing for the whole duration of a held `handcontrol` button, and staying stale after release until an unrelated entity changed. While a direction is held, tiles now keep refreshing in place and only a full rebuild (which would destroy the held button and lose its release) is deferred; the card renders once as soon as the last press ends.
- Fixed the `gauge` tile ignoring an entity `max` (or `min`) attribute of `0` and falling back to `100`, which made ranges such as -50..0 fill incorrectly. Only a missing or non-numeric attribute now falls back to the default.
- Fixed `image` tile `refresh_seconds` auto-refresh stopping permanently after the card is detached and reattached (e.g. moved between dashboard views). Reconnecting now rebuilds the tiles so the refresh timer is re-armed instead of staying cleared.
- Fixed the whole card freezing after a `handcontrol` release's `turn_off` call failed: the failed entity was tracked in the same set that `set hass` checks to decide whether a direction is currently held, so it kept skipping every re-render until that same button happened to be pressed again. Failed releases now stay tracked separately for retry and no longer block rendering.

## v1.5.0

- `handcontrol` tile: four optional diagonal entities (`northeast`, `northwest`, `southeast`, `southwest`). A diagonal button is drawn only when its entity is set, so existing four-way configs look the same. Stop-all releases diagonals too.
- `handcontrol` tile: optional `slew_rate` entity (a `select`), shown as a dropdown under the pad. It follows the live state and appears or disappears with its entity.
- Fixed the editor's mount suggestion mapping directions by plain substring: a "Motion North East" switch was taken as both `north` and `east`. Names are now classified with diagonals checked first, and the suggestion also picks up diagonal switches and a "Slew rate" select when present.
- The editor's hand-control composer offers the diagonal and slew rate pickers as well; at least one direction is still required.

## v1.4.2

- Fixed the `image` tile reassigning `img.src` on every Home Assistant state change: the update compared the resolved absolute `img.src` URL against a typically relative `entity_picture`, so they never matched and the snapshot was refetched/flickered continuously. The update now compares against the `src` attribute.
- Fixed the `stepper` tile sending float-error values such as `0.30000000000000004` for fractional steps (which `set_value` step validation may reject), and losing the second of two quick clicks because both read the same pre-round-trip hass state. Values are rounded to the step's decimals, and a pending target is kept until the live state catches up.

## v1.4.1

- Fixed the `stepper` tile's +/- buttons sending `set_value` with a `NaN` value (serialized as `null` over the websocket) when the backing entity's state was `unavailable`/`unknown` or otherwise non-numeric. The buttons are now disabled whenever the entity has no usable numeric value, instead of silently issuing a bad service call.

## v1.1.4

- Fixed the `handcontrol` tile's directional buttons having an `aria-label` but doing nothing when activated from the keyboard (Enter/Space): they only listened for `pointerdown`/`pointerup`, which keyboard activation never fires. They now also respond to keyboard press-and-hold, and release if focus moves away while held.

## v1.1.3

- Fixed the card fully tearing down and rebuilding every tile's DOM on every single `hass` update (i.e. on every Home Assistant state change system-wide, not just ones relevant to this card), which closed any open `select` tile dropdown, dropped input focus, etc. mid-use. Tiles are now built once and their live values updated in place; a full rebuild only happens when the tile list itself changes, or when a tile's entity crosses the available/unavailable boundary.

## v1.1.2

- Fixed the `handcontrol` tile silently giving up if the `turn_off` service call failed on release: the button already looked released (and a re-render would even forget the direction was ever held) while the mount could still be slewing with no way to stop it. Release now keeps retrying the direction until `turn_off` actually succeeds, and shows a notification so it's obvious something needs attention.

## v1.1.1

- Fixed the tile composer offering read-only `sensor` entities for stepper tiles, whose +/- controls require writable `number` or `input_number` entities. Gauge tiles continue to support sensors.

## v1.1.0

- Fixed the `handcontrol` tile blocking diagonal slewing: holding one direction (e.g. north) prevented any other direction's button from responding, because a single `_activePress` field tracked at most one pressed button card-wide. Each direction is now tracked independently, so e.g. north+east can be held together.
- Fixed a related issue that would have undermined the above: `hass` updates arrive on every Home Assistant state change system-wide, and the card fully tore down and rebuilt every tile (including a hand-control button mid-press) on each one - so any unrelated state change elsewhere could cut a slew short seconds after it started. The rebuild is now skipped while a direction is actively held.

## v1.0.0-beta.3

Fixes the rough edges from real-world testing: entity names were too long for a tile, tiles couldn't be resized or reordered without editing YAML, and the card offered only 7 tile types.

- **Short names**: tiles now prefer the entity registry's own (device-relative) name over `ha-indi-client`'s full "Device + property" friendly name, and strip a trailing `(unit hint)` — so a tile reads "Celestial RA" instead of wrapping/truncating "EQMod Mount Celestial RA (hh:mm:ss)".
- **Resizable tiles**: each tile takes an optional `width`/`height` (1-4 grid cells; `image`/`handcontrol` default to 2×2), editable via number inputs in the editor's tile list.
- **Resizable card**: implements Home Assistant's `getGridOptions()`, so in a sections-view dashboard the whole card gets the standard drag-resize handles.
- **Drag-and-drop reordering**: the editor's tile list is now reordered by dragging a tile by its handle, replacing the previous up/down buttons.
- **Two more tile types**: `gauge` (a numeric entity as a circular gauge) and `button` (one tap runs a `script`/`button`/`scene` entity).
- Fixed the `select` tile's dropdown (`ha-select`) setting its current value before its options existed, which could leave it showing blank on first paint.

## v1.0.0-beta.2

Tile-based rework: a real `ha-indi-client` install can expose thousands of entities, so v1.0.0-beta.1's "auto-render every discovered device" approach didn't scale. This release replaces it with a curated, combinable tile model, styled after Home Assistant's own Tile card.

- New `tiles` config: an ordered list of small tiles, each one a `value`, `toggle`, `select` (dropdown), `stepper` (+/-), `coordinate` (2 entities in one tile), `image` (camera), or `handcontrol` (a compass-style press-and-hold N/S/E/W pad for mount slewing) tile.
- The editor's device auto-discovery is repurposed into one-click "Suggested tiles": it recognizes coordinate pairs, north/south/east/west motion switches, and camera entities per `ha-indi-client` device, and offers to add the matching tile — nothing is ever added without an explicit click.
- Manual tile composer: pick a type, pick its entity/entities via the standard searchable entity picker (fine even with a very large entity count), optionally name it, add it.
- Removed: `auto_discover`, `config_entry_id`, `hidden_devices`, `device_order`, `camera_entity`, `show_camera`, and `sections` — superseded by `tiles`. This is a breaking config change; existing beta.1 cards need to be reconfigured.

## v1.0.0-beta.1

CCDciel-style auto-discovery.

- Auto-discovery: the card now finds every entity belonging to the `ha-indi-client` integration by itself (via the Home Assistant entity/device registry) and groups them by INDI device — no manual entity picking needed to get started.
- Device panels replace the flat entity list: each discovered device gets its own panel with a connection indicator, sized by device kind (mount/camera/focuser/filter wheel/dome, detected from the device name) and a "Last message" footer where available.
- `select` entities (e.g. mount park/unpark, filter wheel selection) now render as a real dropdown (`ha-select`, with a plain `<select>` fallback) that calls `select.select_option`, instead of just showing static text.
- `number`/`input_number` entities render as a +/- stepper that calls `set_value`, respecting `min`/`max`/`step`.
- The editor gained an auto-discovery toggle and a discovered-devices list (show/hide, reorder); the previous manual section/entity picker is kept as an "Extra entities (advanced)" section for anything auto-discovery doesn't cover.
- New config options: `auto_discover`, `config_entry_id`, `hidden_devices`, `device_order`.

## v1.0.0-beta.0

Initial beta release.

- Visual layout editor: add sections, pick any entity via `ha-entity-picker`, reorder entities and sections with up/down controls, and remove what you don't need — no YAML required.
- Optional live camera image: pick a `camera.*` entity to show its current snapshot at the top of the card, with a toggle to hide it.
- Toggleable entities (`switch`, `input_boolean`, `light`, `fan`) get an inline switch; everything else shows its formatted state.
- Clicking any row or the camera image opens the standard Home Assistant more-info dialog.

Note: `ha-indi-client` does not fetch INDI BLOB/image data yet, so it exposes no `camera.*` entity today — `camera_entity` works with any camera entity in your system and is ready for when `ha-indi-client` adds BLOB support.

Planned for a later version: free-form grid placement, a live camera view fed by `ha-indi-client`'s BLOBs, control widgets for numbers/covers/climate, and a CCDciel-style capture sequence builder.
