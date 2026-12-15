# AnyVac Card — Configuration Reference

This is the exhaustive reference for every config key `anyvac-card` accepts. It
is intentionally dense — most people will never need most of it, since the
[GUI editor](README.md#setting-it-up-from-the-gui-editor) writes almost all of this for you, and the
[Quick start](README.md#quick-start) needs only a handful of lines. Come here
when you want to know exactly what a key does, what it defaults to, or
whether it still matters once the [`anyvac` integration](../anyvac/README.md)
is active.

Ready-to-paste configs live in [`examples/`](examples/) — start there if you
just want something that works.

## How to read this document

Every field below is annotated with when it applies:

- **Always** — matters with or without the `anyvac` integration.
- **Degraded only** — only read when the vacuum has no active `anyvac`
  integration sensor. Once the integration takes over, the card calls
  `anyvac.clean`/`anyvac.plan` instead and these fields are ignored (see
  [Card vs. integration](README.md#card--integration-two-halves-of-one-thing)).
- **Integration only** — only meaningful with the integration active
  (server-side rendering data, orchestration).
- **Merged only** — only meaningful when `map_mode: merged`.

Everything is optional unless stated otherwise — the whole card boots from
`vacuums: [{entity: vacuum.your_vacuum}]`.

---

## Top-level card config

| Key | Type | Default | Applies | Notes |
|---|---|---|---|---|
| `type` | string | — | Always | `custom:anyvac-card`. Required, set by the card picker. |
| `vacuums` | `VacuumConfig[]` | — | Always | Required, at least one entry. See [Per-vacuum config](#per-vacuum-config). |
| `map_mode` | `"split" \| "merged"` | `"split"` | Always | `split` = one map per vacuum. `merged` = one shared map for all vacuums — see [Image base / floorplan](#image-base--floorplan) and [cross-vacuum room names](#merged-mode-cross-vacuum-room-names). |
| `image_base` | `ImageBaseConfig` | — | Merged only | The shared floorplan image, set once on the card instead of per vacuum. See [Image base / floorplan](#image-base--floorplan). |
| `base_height` | number (px) | auto | Merged only | Shared card height. `0`/unset = auto height. |
| `rooms` | `RoomConfig[]` | `[]` | Merged only | The shared room list. In `split` mode, rooms are configured per vacuum instead (`vacuums[].rooms`). See [Room config](#room-config). |
| `global_actions` | `GlobalAction[]` | `[]` | Always | Whole-flat / cross-vacuum action badges. See [Global actions](#global-actions). |
| `room_border_normal` | number (px) | `2` | Always | Room overlay border width when not selected. |
| `room_border_selected` | number (px) | `4` | Always | Room overlay border width when selected. |
| `room_thresholds` | `RoomThreshold[]` | see below | Always | Room border colour by last-clean age. Ordered `{days, color}` rules, ascending, first match wins; older than the last rule = red. Default: `≤2d #2ecc71`, `≤5d #faad14`, `≤10d #ff9800`. |
| `room_icon_hidden` | boolean | `false` | Always | Hide every room overlay icon globally. |
| `area_mappings` | `Record<room_key, area_id>` | — | Degraded only, `native-area` strategy | Maps a room key to an HA Area, for the `native-area` clean action. Irrelevant once the integration is active. |
| `ui_mode` | `"auto" \| "manual"` | `"auto"` | Always | `auto` = one orchestrated controller (Dry/Wet/Both + map-tap room selection + Start). `manual` = one controller card per robot. |
| `mobile_rotate` | `"auto" \| "always" \| "off"` | `"auto"` | Always | Map rotation. `always` / `off` are hard overrides and win in every mode, including with `layout` set — useful for forcing a rotation while testing. `auto` (the default) is the legacy width-based heuristic **only without** a `layout` block; with one, it falls through to the per-profile computed choice, so `mobile_rotate: auto` next to `layout:` is a no-op. See [Layout](#layout-responsive-grid). |
| `global_presets` | `GlobalPreset[]` | `[]` | Integration only, `ui_mode: auto` | Card-level targeted cleans ("After dinner", "Whole home", …). See [Presets](#presets). |
| `orchestrator` | `OrchestratorPolicy` | see below | Integration only | Default orchestration policy, overridable per global preset. |
| `debug_room_progress` | boolean | `false` | Integration only | Draws a live per-room coverage gauge on the map. Testing aid, not for everyday use. |
| `debug_dense_dock` | boolean | `false` | Always, portrait only | Restores the pre-1.0 dense portrait room list (age/pin/assigned-vacuum per row) instead of the minimalist map-tap cockpit. Landscape's dock/picker sidebar always shows the room list regardless of this flag. |
| `layout` | `LayoutConfig` | unset | Always | Opts into the responsive percentage-grid layout. See [Layout](#layout-responsive-grid). |
| `theme` | `"dark" \| "light" \| "auto" \| "legacy"` | `"auto"` | Always | Visual theme. `auto` follows Home Assistant's own dark/light theme. `legacy` is the exact pre-1.2.0 appearance. See [Appearance](#appearance-theme-accent-calm-state). |
| `accent` | hex string | `"#6FBF73"` | Always | Accent colour for START, room selection and focus rings. Status colours are unaffected. See [Appearance](#appearance-theme-accent-calm-state). |
| `queue_view` | `"robots" \| "time"` | `"robots"` | Integration ≥ 1.62.0 | How the running job's queue is shown: one lane per vacuum, or one list (Now / Next / Done). The toggle in the queue header overrides it per browser. |
| `calm_state` | boolean | `true` | Always | Step the leftover map trace and secondary numbers back when nothing is running and nothing is selected. Purely de-emphasis — nothing is hidden or disabled. |
| `reduce_motion` | boolean | `false` | Always | Turn off press feedback and live pulses. The OS `prefers-reduced-motion` setting already does this on its own; this is for switching them off without it. |
| `marker_glide_s` | number | `1.5` | Themed (not `legacy`) | Seconds the robot marker takes to drive the stretch of trail since the previous position update, along the drawn line. `0` = jump. Max `25`. |
| `care_warn_pct` | number | `10` | Always | A brush, filter or sensor at or below this % of its life marks its robot with a red dot (on its avatar and on the Care tab of its sheet). Dock errors and tank warnings mark the Dock tab regardless. |
| `debug` | boolean | `false` | Always | Shows raw debug readouts (geometry, plan response, etc.) in the production grid UI. |
| `visual_editor_mode` | boolean | `true` | Always | Shows/hides the card's own entry point into the **Visual editor** (seat fitting + Appearance, and — as they land — Rooms and Floorplan & Calibrate) whenever the `anyvac` integration is otherwise available. `false` hides it, e.g. on a locked-down kiosk tablet where a full-screen editing overlay would be an accidental-tap hazard. Renamed from `align_mode` in card 1.14.0 (**breaking**, not migrated — a config still using `align_mode` is silently ignored and the button defaults back on). On a phone-sized screen (under 760 px wide) or a touch-only device the button shows a "made for a bigger screen" notice instead, with *Open anyway* (card 1.47.1). |

`OrchestratorPolicy`:

| Key | Type | Default | Notes |
|---|---|---|---|
| `avoid_dry_wet_collision` | boolean | `true` | Never run a dry and wet pass on the same room at the same time. |
| `priority` | `"speed" \| "fewer_robots"` | `"speed"` | Load-balancing preference when multiple capable vacuums are available. |

---

## Per-vacuum config

Each entry in `vacuums[]`:

| Key | Type | Default | Applies | Notes |
|---|---|---|---|---|
| `entity` | string | — | Always | Required. The `vacuum.*` entity. |
| `name` | string | entity's friendly name | Always | Display name. |
| `image` | string | — | Always | Path to an avatar image, e.g. `/local/vacuums/s8.png`. |
| `color` | `VacuumColor` (hex string) | position-based, see [`DEFAULT_VACUUM_PALETTE`](src/const.ts) | Always | Any `#rrggbb`/`#rgb` hex, or the legacy names `"green"`/`"blue"`/`"orange"`. Unset vacuums each get a distinct default colour by position in the array. |
| `status_entity` | string | auto-resolved | Always | Raw Roborock status sensor. Auto-resolves from the vacuum's own HA device via `translation_key`; only set to override. |
| `battery_entity` | string | auto-resolved | Always | Same auto-resolve behaviour as `status_entity`. |
| `last_clean_entity` | string | — | Degraded only | Legacy `input_datetime` fallback for "last cleaned" age. The card never writes it. |
| `progress_entity` | string | auto-resolved | Always | Cleaning progress sensor. |
| `current_room_entity` | string | — | Degraded only | Legacy fallback for "which room is being cleaned right now". |
| `error_entity` | string | auto-resolved | Always | Error/fault sensor. |
| `base` | `"image" \| "map" \| "combined"` | `"map"` if `image_base.src` unset, else inferred from what's explicitly configured | Always | Which layer is the card's foundation: your own floorplan photo, the vacuum's own SLAM map, or both stacked. |
| `image_base` | `ImageBaseConfig` | — | Split mode only (merged uses the card-level one) | See [Image base / floorplan](#image-base--floorplan). |
| `base_height` | number (px) | auto | Split mode only | Per-vacuum card height. |
| `overlay_opacity` | number (0–100) | `55` | `base: combined`, or merged with a shared floorplan | Opacity of the vacuum's own raw map drawn over the floorplan. |
| `overlay_blend` | string (CSS `mix-blend-mode`) | `"normal"` | Same as above | E.g. `"lighten"` to isolate the path over the floorplan. |
| `integration_entity` | string | auto-resolved | Integration only | The `sensor.*_anyvac_map` entity. Auto-resolves; override only if you have an unusual setup. |
| `clean_type` | `"dry" \| "wet" \| "both"` | — | Degraded mode only (no integration) | **Legacy.** With the AnyVac integration (1.66.0+) the role lives there: set it in the card editor (Role), in the integration's options, or with `anyvac.set_vacuum_role`. A value left here is uploaded once to a vacuum that has no role in the integration yet, then ignored. Without the integration it is the vacuum's capability for estimates and layers (auto-detected from `clean_action` when unset). |
| `presets` | `SettingPreset[]` | `[]` | Degraded mode only (no integration) | **Legacy with the AnyVac integration (1.67.0+):** the presets live there — edit them in the card editor (Setting presets) or with `anyvac.set_presets`. A list left here is uploaded once to a vacuum that has no presets in the integration yet, then ignored. See [Presets](#presets). |
| `hide_map` | boolean | `false` | Integration only | Hide the vacuum's own raw SLAM map image; show only the floorplan + vector robot/path. |
| `path_color` | string (hex) | the vacuum's own `color` | Integration only | Dry-path stroke colour. |
| `mop_path_color` | string (hex) | a fixed wet blue | Integration only | Wet (mop) trace band colour. Deliberately not defaulted to the vacuum's colour — kept as a universal "this was mopped" signal. |
| `mop_band_opacity` | number (0–100) | `28` | Integration only | |
| `mop_band_width` | number (% of default) | `100` | Integration only | |
| `path_width` | number (% of default) | `100` | Integration only | |
| `robot_image_on_map` | boolean | `false` | Integration only | Draw `image` as the map marker instead of a plain dot. |
| `robot_size` | number (% of default) | `100` | Integration only, needs `robot_image_on_map` | |
| `robot_image_rotation` | number (deg) | `0` | Integration only, needs `robot_image_on_map` | Extra rotation to correct the avatar's own orientation. |
| `map` | `MapConfig` | — | Split mode only | See [Map config](#map-config). |
| `rooms` | `RoomConfig[]` | `[]` | Split mode only (merged uses the card-level one) | See [Room config](#room-config). |
| `clean_action` | `CleanAction` | `{type: "native"}` | Degraded only | See [Clean action strategies](#clean-action-strategies-degraded-mode-only). |

**Appearance fields (`hide_map` through `robot_image_rotation` above, card 1.14.0+):** as of
integration 1.12.0 / card 1.14.0 these are also editable live from the **Visual editor's Seat &
Appearance tool**, which persists them as a backend override via `anyvac.set_floorplan_seat`'s
`appearance` key — the exact same override-always-wins precedence the seat geometry (`map`,
below) already uses, and independent of it: setting one doesn't clear the other, and either can
be cleared on its own. The GUI editor's Maps tab no longer has Appearance controls of its own
(moved out in 1.14.0, breaking); the values above remain in effect as plain YAML **defaults**,
used whenever no backend override exists for that vacuum on the current floorplan.

---

## Map config

`vacuums[].map` (split mode only — merged mode has no per-vacuum map config):

| Key | Type | Default | Notes |
|---|---|---|---|
| `entity` | string | auto-resolved | The `image.*` map entity. Auto-resolves to the currently-live map candidate on the vacuum's HA device (picks the one actually reporting a picture, since multi-floor vacuums can have one `image.*` per saved floor) — override only if auto-resolve picks the wrong one. |
| `rotation` | number (deg) | `0` | Manual seating only. |
| `scale` | number | `1` | Manual seating only. |
| `scale_y` | number | same as `scale` | Manual seating only. Independent Y-axis scale, applied to the robot's own map on its own axes BEFORE `rotation` turns it into place. Undefined means isotropic (identical to `scale`, i.e. today's behavior) — set it only to correct a real aspect distortion in the robot's own map that a single `scale` can't reach (e.g. a precisely-measured external floorplan still doesn't quite match the robot's raw map proportions). These are the robot's own local axes, not the screen's — at 90°/270° rotation `scale`/`scale_y` end up affecting the floorplan's vertical/horizontal extent respectively, not the other way round, since rotation is a separate later step. The **editor** hides this: its two sliders are always labelled/behave as "horizontal"/"vertical" relative to what's currently on screen, swapping which of `scale`/`scale_y` each one reads and writes based on the current `rotation` (`isRot90`, seatfit.ts) — only someone editing this YAML directly needs to think in local axes at all. |
| `offset_x` / `offset_y` | number | `0` | Manual seating only. In the screen's own frame (the floorplan's), unlike `scale`/`scale_y` above — `rotation` never swaps which one is "horizontal". |
| `seat` | `"auto" \| "manual"` | `"auto"` | `auto` fits the vacuum's own map onto the shared floorplan from matching room anchors (needs the integration + a floorplan + at least one room whose name matches). `manual` uses `rotation`/`scale`/`scale_y`/`offset_x`/`offset_y` above. |

**Editor "Swap ↔/↕" toggle (Maps tab, 2026-09-17 field report):** the card can auto-rotate
its whole map area 90° to fit a narrow card box (`layout` config below), independently of
any vacuum's own `rotation`. Home Assistant's card-config dialog renders its live preview in
a box of whatever width *that dialog* happens to use, which is not always the width the same
card renders at on your real dashboard — so the dialog's preview and your dashboard can
legitimately pick different auto-rotations and disagree on which way is "horizontal". The
editor cannot detect your dashboard's real width from inside that dialog, so instead every
↔/↕-labelled slider in the Maps tab (Scale, Offset, Image offset, Room position/size) is
driven by a manual, editor-only "Swap ↔/↕" toggle near the top of the tab (on top of each
field's own `rotation`-based swap, where it has one) — turn it on if a slider marked ↔
visibly moves something ↕ *on your real dashboard*. This toggle is UI-only: it is never saved
to your YAML, and resets the next time you open the editor.

This whole table is **ignored, in merged mode, for a vacuum currently
rendered via a shared [home frame](#home-frame-docs40-fáze-3--one-shared-identity-crop-instead-of-per-vacuum-seating)**
— there's nothing left to seat once the integration has already
co-registered it. It still applies normally in split mode, and as the
automatic fallback for a home-frame-configured merged map whenever a given
vacuum isn't (yet) registered into that frame.

**Auto-fit stuck with a high fit error no matter how the room rectangles are tuned?**
That usually means the rectangles' *shapes* don't match this robot's real rooms yet —
no rotation/scale/offset can reconcile mismatched proportions. The Maps tab's
**"Calibrate from clicked points"** button (docs/39) bootstraps a correct seat instead:
click the same physical point once on this vacuum's own map and once on the floorplan,
repeated for at least 2 point-pairs (2 minimum determines rotation/scale/offset; a few
more, spread out, average down normal click imprecision — the banner shows the live fit
error as each one is added). Writes `seat: "manual"` with the solved values once saved;
use **"Import missing rooms"** afterwards to place this vacuum's rooms from it.

## Image base / floorplan

`image_base` (card-level in merged mode, `vacuums[].image_base` in split mode):

| Key | Type | Default | Notes |
|---|---|---|---|
| `src` | string | — | Required to use a floorplan. URL/path to the image, e.g. `/local/anyvac/s8_maxv_ultra.png`. The Maps tab's **"Use this vacuum's current map as floorplan"** button fills this automatically via `anyvac.snapshot_map_as_floorplan` — no manual file upload needed. |
| `rotation` | number (deg) | `0` | |
| `scale` | number | `1` | |
| `offset_x` / `offset_y` | number | `0` | In the screen's own frame — `rotation` never swaps which one is "horizontal" (editor: **"Image offset ↔/↕"**, subject to the Maps tab's "Swap ↔/↕" toggle, see the per-vacuum `map` table above). |
| `crop_box` | `{entity, x0, y0, x1, y1}` (legacy, per-vacuum) or `{frame_id, x0, y0, x1, y1}` (home frame, docs/40 Fáze 3) | — | The legacy shape is written automatically by **"Use this vacuum's current map as floorplan"** and by **"Use this crop for the floorplan"** (after "Export guide layers") — records exactly which vacuum and which pixel crop (same space as that vacuum's own `rooms[].bbox_px`) this `src` was cut from, valid only for that one vacuum. The `frame_id` shape is written by the newer **"Snapshot home frame as floorplan"** button — records which shared **home frame** (integration `home_frame.id`) this `src` was cut from, in that frame's own px space (same space as `rooms[].bbox_home_px`/`outline_home_px` and `vacuum_position_home_px`/`path_*_home_px`) — valid for *every* vacuum currently registered into that frame, not just one. Either way: read back by **"Place rooms from crop box"** (or automatically after a home-frame snapshot) to place rooms with no dragging or fit ambiguity, and by `anyvac.export_map_guide` so guide layers line up with the saved file. Not meant to be hand-edited; **Clear** it (Maps tab) whenever `src` is replaced by an image that didn't come from one of those buttons — e.g. a hand-entered URL, or a floorplan re-cropped outside the card — so stale geometry isn't assumed to still match. |
| `home_anchors` | `{home_px: {x, y}, floor_pct: {x, y}}[]` (docs/40 §5.B, "cesta B") | — | Written by the editor's **"Calibrate floorplan against home frame"** button (merged mode only) — a foreign-origin floorplan (a photo or drawing, `crop_box` absent) calibrated against the home frame by clicking a handful of matching points, rather than snapshotted directly from it. Unlike `crop_box`, this is not a single fixed rectangle: it's the raw clicked point PAIRS, re-fitted into a live similarity transform (rotation + scale + offset) every render against the frame's *current* `home_frame.width_px`/`height_px` — so it keeps working as the frame's canvas grows (the robots exploring further) without needing to re-click anything. Mutually exclusive with `crop_box` in practice (a floorplan is either a home-frame snapshot, cesta A, or hand-calibrated against one, cesta B — not both); not meant to be hand-edited, use the editor button. |
| `home_anchors_frame_id` | string | — | Which home frame `home_anchors` were calibrated against (integration `home_frame.id`), written alongside `home_anchors`. Only needed to disambiguate a real multi-floor home with more than one active frame; when omitted, the card defaults to the frame with the most currently-registered vacuums (same policy the integration's own `_select_home_frame` uses). |
| `furniture` | list (docs/51) | — | Furniture drawn over the floorplan as separate, movable images — see **Furniture** below. |

**Merged mode without a floorplan** overlays every vacuum's raw map at 1:1
scale, unaligned — the editor warns about this on the Map mode selector. Set
a shared floorplan first.

**Re-exported/re-saved floorplan file, same crop:** the editor's crop-box
mismatch warning (either shape above) only fires for a genuine mismatch — a
stale crop box from a different floorplan, or a file that was actually
re-cropped. Opening the saved PNG in an image editor and re-exporting it at a
different resolution (2×, a different DPI/screenshot scale, …) keeps the
crop's own aspect ratio, and is recognized automatically (docs/40 §5.A.1):
a quiet informational note replaces the warning, and nothing needs
re-snapshotting or re-cropping.

### Furniture (docs/51) — movable pieces instead of drawing them into the floorplan

Draw only the walls into the floorplan and add furniture as separate images
you can move, resize and rotate whenever you move it at home.

1. Put the images (`.webp` or `.png` with a transparent background, `.svg`
   works too) into `config/www/anyvac/furniture/`. The folder is created the
   first time you open the Furniture tool.
2. Open the **Visual editor → Furniture** tab (merged mode, card-level
   floorplan), pick a file — it lands in the middle of the floorplan with its
   own proportions — then drag it into place: corners resize (Shift = free
   proportions), the top handle rotates in 15° steps (Alt = free), arrows
   nudge, `[`/`]` rotate, Delete removes it. **Save**.

Each piece is stored as:

```yaml
image_base:
  src: /local/anyvac/floorplan.webp
  furniture:
    - id: sofa                                   # unique within the floorplan
      src: /local/anyvac/furniture/sofa.webp
      x: 42.5      # centre, % of the floorplan width
      y: 61.0      # centre, % of the floorplan height
      w: 18.0      # % of the floorplan width
      h: 7.5       # % of the floorplan height
      rot: 90      # optional, degrees clockwise about the centre
      opacity: 0.8 # optional, 0-1
      flip: true   # optional, mirror horizontally
```

The pieces live in the floorplan image's own space: they follow
`image_base` rotation/scale/offset and the map's own rotation/flip, and are
drawn above the floorplan and below rooms, paths and robots. They never react
to taps, so room selection, Pin & Go and zones work through them. Later pieces
are drawn on top. Saving from the Visual editor stores the whole list (it
replaces a list written in YAML); **Copy YAML** gives you the same block to
paste. When a snapshot floorplan is re-cut with a different crop (Re-crop, a
new snapshot of the same vacuum or home frame), the pieces are moved with it
so they stay on the same spot. The file list needs integration ≥ 1.55.0 and
an administrator; without it, paste a `/local/...` URL into the tool instead.
With integration ≥ 1.57.0 you can also **Upload image…** straight from the tab,
and when the floorplan has a known scale (a snapshot with `crop_box`, or a
drawing calibrated against the home frame) the tab shows each piece's width
and length in **centimetres** — type the real size of the sofa and it is
drawn to scale.

### Reach mask (docs/51 §2) — calibrating against where the vacuums really drove

With integration ≥ 1.56.0, every finished clean replaces the stored mask of
each room the vacuum cleaned completely (≥ 80 % of the room's reachable
floor): the footprint its body swept. The masks of all rooms together show
the vacuum's whole reach — the outer edge sits a robot-radius inside the
walls, the holes are furniture. Nothing to configure: the Visual editor shows
it as the **Reach** layer in Seat & Appearance (same transform as the vacuum's
map — align it to your floorplan) and under the pieces in Furniture. The mask
fills in from ordinary cleans; after deleting and redrawing a map in the
Roborock app, the old rooms are ignored until they are cleaned again.
`anyvac.reset_reach` clears it by hand. Vacuums drawn through the home frame
(a home-frame snapshot or a home-frame calibration) use the home-frame copy of
the mask (integration ≥ 1.57.0), placed through the same crop or fit as their
rooms.

### Home frame (docs/40, Fáze 3) — one shared identity crop instead of per-vacuum seating

When `image_base.crop_box` names a `frame_id` (via **"Snapshot home frame as
floorplan"**, Maps tab), any vacuum whose own integration sensor currently
reports a *matching* `home_frame.id` is rendered with **no per-vacuum seat at
all** — its marker, dry/wet trace and room geometry are read straight from
that vacuum's `vacuum_position_home_px`/`path_dry_home_px`/`path_wet_home_px`/
`rooms[].bbox_home_px`/`outline_home_px` (kontrakt v3) and placed onto the
floorplan through the shared crop alone — the exact same "known crop, no
rotation" re-normalisation used elsewhere in this file, just shared across
every robot instead of solved per vacuum. This is possible because the
integration itself already co-registers every such vacuum into one frame
(automatic self-calibration, docs/40) — the card has nothing left to fit.

Per-vacuum `map.seat`/`rotation`/`scale`/`offset_*` (see [Map
config](#map-config) below) are simply **ignored** for a vacuum in this
state. A vacuum whose sensor doesn't currently report a matching
`home_frame.id` — a different floor, an older integration, or one that
hasn't finished registering yet — automatically falls back to its own
legacy per-vacuum seat instead, in the very same merged map; there is no
separate config for that case. Split mode is unaffected either way — each
vacuum always renders in its own coordinate system there.

A room's `outline_pct` (drawn as an additive real-shape outline on top of the
usual rectangle hit-target) is likewise only ever populated for a room
computed this way — it is never something you configure by hand.

### Cesta B (docs/40 §5.B) — calibrating a floorplan of your own against the home frame

The home-frame section above covers a floorplan snapshotted *from* the home
frame (cesta A) — the recommended default. When you'd rather use a photo or
drawing of your own instead, and at least one vacuum reports a `home_frame`
sensor attribute, the Maps tab (merged mode) offers a second button:
**"Calibrate floorplan against home frame"**. It walks through clicking the
same handful of physical points once against a scratch snapshot of the home
frame (each click snaps to the nearest wall corner automatically, removing
most click noise) and once against your floorplan photo, then writes
`home_anchors`/`home_anchors_frame_id` above — never a solved seat, so it
self-heals as the frame's canvas grows without asking you to re-click.
Every vacuum registered into that frame then renders through this live fit
exactly the way a home-frame-registered vacuum renders through the identity
crop above (marker, path, room rectangle + real outline, Pin & Go / Zone all
resolve to `frame: "home"` + `x_home_px`/`y_home_px`) — an unregistered
vacuum in the same map falls back to its own legacy per-vacuum seat, same as
in cesta A. Requires anyvac integration ≥ 1.9.0 for the
`anyvac.snap_wall_corner` service the click-snap step calls.

### Fiducial markers (docs/40 §5.A.2) — zero-click calibration, advanced/last resort

A third way to produce `home_anchors`, shown below the calibration button
above and meant to be reached for only when that clicking flow (or the
canvas-scale tolerance check the home-frame section covers) genuinely isn't
enough — e.g. the floorplan file also needs rotating, not just cropping.
Step 1, **"Snapshot home frame with markers"**, saves a home-frame snapshot
with 4 invisible markers baked into its own border and sets it as the
floorplan `src`; crop/resize/rotate that file in an external image editor
as needed (GIMP etc.), keeping it as PNG and without flattening it. Step 2,
**"Detect markers in edited file"**, scans the CURRENT floorplan `src` for
those markers and, once at least 2 of the 4 are found, writes
`home_anchors`/`home_anchors_frame_id` exactly as the manual flow above
would — nothing downstream needs to know which of the two produced it. This
only works if the file's alpha channel survives the edit intact: a
flattened image, or one re-exported as JPEG, loses the markers and step 2
reports which corners it couldn't find (or fails outright if it found
fewer than 2). Requires anyvac integration ≥ 1.10.0 for the
`anyvac.detect_floorplan_fiducials` service step 2 calls.

---

## Room config

Entries in `rooms[]` (card-level for merged, `vacuums[].rooms` for split):

| Key | Type | Default | Applies | Notes |
|---|---|---|---|---|
| `key` | string | — | Always | Required, unique ID. **Must match the room's name in the Roborock app** (case-sensitive) — this is how the integration and, in merged mode, multiple vacuums' room lists are cross-matched. |
| `name` | string | — | Always | Required. Display name (can differ from `key`). |
| `icon` | string (`mdi:*`) | numbered default icon | Always | Optional in rectangle mode. New rooms cycle through numbered icons (`mdi:numeric-1-circle`, …) by default so overlapping rooms stay visually distinct while you place them — change freely. |
| `icon_anchor` | `"none" \| "tl" \| "t" \| "tr" \| "l" \| "c" \| "r" \| "bl" \| "b" \| "br"` | `"c"` | Always | Where the icon sits inside the room's overlay box. `"none"` hides it for this room. |
| `map_x` / `map_y` | number (%) | live from integration | Always | **Omit both** to let the room's position track the integration's live geometry automatically (renames/re-shapes in the Roborock app show up with no manual re-import). **Set both** for a fixed position — required in degraded mode, and doubles as a fit anchor for auto-seating in merged mode. Already in the shared floorplan's own (screen) frame — editor: **"X ↔/↕"**, subject to the Maps tab's "Swap ↔/↕" toggle (see `map.scale_y` above). |
| `map_w` / `map_h` | number (%) | — | Always | Setting either activates rectangle mode (a drawn box instead of a point marker). Drag the box or its corner handles in the editor preview. Same frame/toggle as `map_x`/`map_y` above (editor: **"Width ↔/↕"**). |
| `segment_id` | number | — | Degraded only, `native`/`native-auto` strategy | Roborock segment ID. Find via Developer Tools → the vacuum's `roborock.get_maps` attributes — not needed at all once the integration is active. |
| `area_id` | string | — | Degraded only, `native-area` strategy | Per-room override of the card-level `area_mappings`. |
| `clean_time_mins` | number | — | Degraded only | Legacy flat estimate, superseded by `clean_time_dry`/`clean_time_wet`. |
| `clean_time_dry` | number (minutes) | — | Degraded only | Fallback dry-clean time estimate when there's no `clean_time_entity` and no integration. |
| `clean_time_wet` | number (minutes) | — | Degraded only | Same, for a wet (mop) clean. |
| `clean_time_entity` | string (`input_number`) | — | Degraded only | Legacy read-only fallback estimate. The card never writes it. |
| `last_clean_entity` | string (`input_datetime`) | — | Degraded only | Legacy read-only fallback for room age. The card never writes it. |

With the integration active, per-room timing, coverage %, and history are all
computed and learned server-side (`rooms_estimate`, `rooms_progress`,
`rooms_coverage` on the integration sensor) — none of the `clean_time_*`/
`*_entity` fallbacks above are read.

### Merged mode: cross-vacuum room names

In merged mode, if two vacuums both know a room called `"Kitchen"` (each in
its *own* Roborock app configuration), the card treats them as the same
physical room — this is what makes orchestration (which robot cleans what)
and shared map anchoring work. If your vacuums' apps use different names for
the same room, either rename them to match in the manufacturer app, or add
one room entry per vacuum's own name (they just won't be treated as the same
room for orchestration purposes). The Maps tab flags room names on the
current vacuum that don't match anything already placed.

---

## Clean action strategies (degraded mode only)

`vacuums[].clean_action` — **ignored entirely once the `anyvac` integration
is active for that vacuum** (`anyvac.clean` is called instead, driven by
`ui_mode`/presets/global presets). Only relevant for degraded-mode direct
`vacuum.*` control.

| `type` | Fields | Notes |
|---|---|---|
| `"native"` | `repeat?`, `suction_level?`, `mop_mode_entity?`, `mop_mode?`, `mop_intensity_entity?`, `mop_intensity?` | Sends `vacuum.send_command app_segment_clean` with the room's `segment_id`. |
| `"native-area"` | same fields (`repeat` unused) | Uses `vacuum.clean_area` with the room's `key`/`area_mappings` entry as the area — no `segment_id` needed. No software repeat (removed for being unsafe around mop washing); `repeat` is ignored. |
| `"native-auto"` | same fields | Legacy alias, behaves identically to `"native"`. No longer offered in the editor — existing configs still work, but the editor rewrites this value to `"native"` once touched. |
| `"script"` | `entity_id`, `variables?` | Calls a custom script instead, with an object of template variables (tokens like `{{ entity }}`, `{{ selected_segments }}` are available — see the editor's Clean action section for the full token list). |

---

## Presets

Two different concepts, both called "presets" but scoped differently:

### Setting presets (`vacuums[].presets`, manual mode)

Named **"how"** bundles for a single vacuum, shown as chips on its own
controller card. You pick one, then pick rooms on the map.

**With the AnyVac integration (1.67.0+)** the presets and the chosen one are
stored in the integration, not in this config: every clean that comes without
its own `settings` — from this card, another card, an automation or a voice
assistant — runs with the vacuum's chosen preset, and `anyvac.clean` /
`anyvac.plan` take `preset: "Quick"` (or `{vacuum: preset}`) to pick one by
name. The chips change the choice for every dashboard (`anyvac.select_preset`).
The editor writes the list with `anyvac.set_presets`; there the suction is
called `fan_speed`. The fields below are the card's names for the same thing;
the list in this config is used only without the integration.

| Key | Type | Notes |
|---|---|---|
| `id` | string | Stable ID, required. |
| `label` | string | Required. |
| `icon` | string (`mdi:*`) | |
| `suction_level` | string | |
| `mop_mode` | string | |
| `mop_intensity` | string | |
| `repeat` | number | |

Needs at least 2 entries to render any chips at all. Clean type (dry/wet/
both) is derived from these values, never stored separately.

### Global presets (`global_presets`, auto mode)

Card-level **"what"** targets — the user taps one, the integration decides
who/how. Requires the integration (needs `anyvac.clean`'s orchestration).

| Key | Type | Default | Notes |
|---|---|---|---|
| `id` | string | — | Required. |
| `label` | string | — | Required. |
| `icon` | string (`mdi:*`) | — | |
| `scope` | `"all" \| "select" \| string[]` | — | Required. `"all"` = whole flat, `"select"` = pick rooms on the map at run time, or a fixed list of room keys. |
| `mode` | `"dry" \| "wet" \| "both"` | `"dry"` | `"both"` runs a dry pass then a wet pass, wet gated per-room on that room's own dry completion. |
| `steps` | `CleanStep[]` | — | Optional ordered steps for more complex sequences. |
| `policy` | `OrchestratorPolicy` | card-level `orchestrator` | Per-preset override. |

`CleanStep`: `rooms?` (room keys; empty = whole scope), `suction_level?`,
`mop_mode?`, `mop_intensity?`, `repeat?`.

---

## Global actions

`global_actions[]` — badges that trigger one action across all vacuums
(e.g. a single "Clean whole flat" button wired to your own script):

| Key | Type | Default | Notes |
|---|---|---|---|
| `name` | string | — | Required. |
| `image` | string | — | |
| `color` | `VacuumColor` | `"orange"` | |
| `watch_entities` | string[] | — | Vacuum entities to watch; the badge glows while any is cleaning. |
| `action` | `GlobalActionCall` | — | Required. Either `{type: "script", entity_id, variables?}` or `{type: "service", service: "domain.service", data?}`. |

---

## Layout (responsive grid)

`layout` opts the card into a viewport-sized percentage grid with separate
portrait/landscape profiles, instead of the older unconstrained render.
Easiest path: the editor's Global tab → **"Fit card to available screen
space"** toggle sets `layout: {}`, which activates the system with sensible
built-in defaults — no further YAML needed for the common case.

| Key | Type | Default | Notes |
|---|---|---|---|
| `threshold` | number | `1.0` | Aspect-ratio cutoff (`availW/availH`) below which the card picks the portrait profile. |
| `orientation` | `"auto" \| "portrait" \| "landscape"` | `"auto"` | Force a profile instead of auto-detecting from the card's own box. |
| `gap` | string (CSS length) | — | Grid gap. |
| `height` | `"viewport" \| "container" \| <CSS length>` | `"viewport"` | What the grid's total height is measured against. |
| `portrait` / `landscape` | `ProfileGridConfig` | see `DEFAULT_PROFILES` in [`src/layout.ts`](src/layout.ts) | Per-profile overrides — advanced, YAML-only (no GUI fields beyond the flip toggles below). |

`ProfileGridConfig` (advanced, per profile):

| Key | Type | Notes |
|---|---|---|
| `columns` / `rows` | `Array<number \| string>` | Numbers are treated as a proportional share (`fr`) of the available space; strings pass through as raw CSS track sizes (`"1fr"`, `"auto"`, `"120px"`). Setting any of `columns`/`rows`/`place` opts this profile out of the computed defaults entirely. |
| `place` | object | Manual region placement overrides. |
| `crop` | `MapCropConfig` | See below. |
| `topology` | `"auto" \| "split" \| "stack"` | Portrait only. `auto` (default) computes whether map+dock should sit side-by-side or stacked, from the floorplan's aspect ratio. |

`MapCropConfig`:

| Key | Type | Default | Notes |
|---|---|---|---|
| `fit` | `"contain" \| "cover"` | `"contain"` | |
| `offset_x` / `offset_y` | number (-100..100) | `0` | Only meaningful with `fit: "cover"`. |
| `mapOrientation` | `"auto" \| "normal" \| "rotated"` | `"auto"` | Whether the floorplan rotates 90° to better fill the map region. `auto` picks whichever orientation fits bigger. |
| `flip` | boolean | `false` | An independent further 180° on top of `mapOrientation`, for a floorplan that renders upside-down relative to how you look at the room. Exposed in the editor as **"Flip portrait/landscape map 180°"**; also toggleable live (per-browser, not saved to config) from the meta bar / dock. |

---

## Appearance (theme, accent, calm state)

Added in card 1.2.0. All four keys are optional and available in the GUI
editor's **Global → Appearance** section.

```yaml
type: custom:anyvac-card
theme: auto          # auto (default) | dark | light | legacy
accent: "#6FBF73"    # any hex
calm_state: true     # default
reduce_motion: false # default
marker_glide_s: 1.5  # default, 0 = jump
vacuums: [...]
```

### `theme`

| Value | What it is |
|---|---|
| `dark` | Lifted surfaces, soft elevation instead of hairline outlines, a softened semantic palette. |
| `light` | The same structure on a porcelain surface, for dashboards running a light Home Assistant theme. Before 1.2.0 the card painted white text and white-alpha panels unconditionally, so it was not merely ugly there but unreadable. |
| `auto` | Default since 1.53.0. `dark` or `light` as Home Assistant's own theme says (the profile's dark/light setting, `hass.themes.darkMode`). Only if Home Assistant does not report it does the browser's `prefers-color-scheme` decide. Before 1.53.0 `auto` followed the OS, so a light OS with a dark Home Assistant theme (or the reverse) gave a mismatched card. |
| `legacy` | The pre-1.2.0 appearance, kept as a way back for dashboards already tuned around it. |

Every themed card (all but `legacy`) paints its own opaque base and its own text
colour, so it reads the same on any dashboard background.

Colours drawn **on the vacuum's own map bitmap** (room labels, gauges, the zone
rectangle, the hold-to-inspect popup) stay white-on-dark in every theme,
including `light` — they sit on the floorplan, not on the card's surface.

### `accent`

Drives the primary action (START), room selection and focus rings — the parts
of the card that carry *intent*. Status colours (cleaning / mopping / error)
are deliberately excluded: their saturation carries meaning, not preference.

Any hex works. The editor offers six presets chosen to hold up on both the dark
and the light surface: Sage `#6FBF73` (default), Ocean `#4FA5C7`, Terracotta
`#D98A6A`, Plum `#A87CC0`, Amber `#D9A441`, Graphite `#8E97A8`.

### `calm_state`

On (default), the card enters a resting presentation whenever nothing is
running, nothing is selected, no map tool is armed, no sheet is open and there
is no error — which is most of the time. The leftover cleaning trace and the
secondary metadata step back so the primary action reads clearly.

It is purely de-emphasis. Every control stays present, tappable and in place;
nothing is hidden, disabled or moved. Set `false` to keep the full presentation
at all times.

### `reduce_motion`

Turns off the press feedback and the live pulses added in 1.2.0. The operating
system's own reduce-motion preference already disables them regardless of this
setting — this key is for switching them off without changing that.

### `marker_glide_s`

Added in card 1.47.0. The integration reports the robot's position about every
30 s. After each update the marker drives the stretch of trail the robot drew
since the previous one — along the line, so it follows the lanes and turns
instead of cutting straight across walls and furniture. When the old position
isn't on the trail (the robot drove without drawing, e.g. between rooms), it
moves straight.

The value is how long that takes. Short (1–2 s, default 1.5) replays the new
stretch quickly. Long (up to 25 s) keeps the robot moving almost all the time,
but it then shows where the robot was up to that long ago — the trail itself
is drawn in full as soon as each update lands. A position arriving mid-glide
continues from where the marker is. `0` turns the glide off; `reduce_motion`,
the OS reduce-motion setting and `theme: legacy` do too.

---

## `anyvac` integration services

The card calls these itself — you generally don't need to call them
directly — but they're useful from your own automations/scripts. Full field
docs are in Home Assistant's Developer Tools → Actions (search `anyvac`),
generated from
[`services.yaml`](../anyvac/custom_components/anyvac/services.yaml).

| Service | Purpose |
|---|---|
| `anyvac.clean` | Send a clean intent (rooms + `dry`/`wet`/`both`). The backend resolves capability, load-balances across capable vacuums, applies pins, and runs the job server-side. This is what the Start button calls. |
| `anyvac.plan` | Same planner as `anyvac.clean`, response-only — returns the assignment/ETA preview without starting anything. |
| `anyvac.goto` | Pin & go — send a vacuum to one point, given as % of the map image. |
| `anyvac.zone_clean` | Clean a rectangular zone, given as two opposite corners in % of the map image. |
| `anyvac.cancel` | Stop any running AnyVac job(s), optionally returning vacuums to base. |
| `anyvac.live_view` | "Someone is looking at these vacuums" — the card sends it every 60 s while it is visible (card 1.70.0), so a cleaning vacuum without the local live position (S6, S7 MaxV) gets its map from the cloud at the interval set in the integration options (docs/54). Requires integration ≥ 1.70.0; older integrations are simply not called. |
| `anyvac.select_rooms` | Change the shared room selection (set/add/remove/toggle/clear). |
| `anyvac.pin_room` | Pin a room to a specific vacuum for a given pass (dry/wet), overriding automatic assignment. Auto-clears once that pass is actually cleaned. |
| `anyvac.set_layers` | Set shared dry/wet path visibility on the map (synced across browsers). |
| `anyvac.edit_job` | Change the running job: add / remove rooms, move a room in its vacuum's queue, hand a room's pass to another vacuum (integration 1.60.0, docs/52), retry a blocked room (1.62.0). The queue's row actions and **Add a room** call it. |
| `anyvac.set_service_point` / `go_to_service_point` / `remove_service_point` | Named service points per vacuum (integration ≥ 1.61.0; rename via `from_name` ≥ 1.62.0) — the **Service point** section of each robot's sheet. Go is refused while the vacuum still has rooms in a running job. |
| `anyvac.reset_learning` | Clear learned clean-time estimates and/or coverage baselines, e.g. after moving furniture or resetting a robot's map. |
| `anyvac.dock_resolve_error` | Confirm the dock's latched error, like "Resolved" in the Roborock app (card 1.50.0: the Resolved button in the Dock tab, shown only while the dock reports an error). |
| `anyvac.dock_empty` / `dock_wash` / `dock_dry` / `dock_pump` / `dock_self_clean` | Manual dock control (empty dustbin, wash/dry mop, pump, Fill&Drain self-clean) — the Dock tab of each robot's sheet (card 1.48.0; before that one shared dock sheet). Shown/hidden per vacuum based on detected dock capability. |
| `anyvac.snapshot_map_as_floorplan` | Save a map image entity's current picture as a static file and return its URL — powers the Maps tab's "Use this vacuum's current map as floorplan" button. |
| `anyvac.snap_wall_corner` | Snap a home-frame pixel point to the nearest wall corner (docs/40 §5.B) — powers the click-snap step of the Maps tab's "Calibrate floorplan against home frame" button. Requires integration ≥ 1.9.0. |
| `anyvac.detect_floorplan_fiducials` | Scan a floorplan file for invisible fiducial markers and return `home_anchors` with zero clicking (docs/40 §5.A.2) — powers the Maps tab's "Detect markers in edited file" button. Requires integration ≥ 1.10.0. |
| `anyvac.list_assets` | List the images in `config/www/anyvac/furniture/` (URL + pixel size) for the Visual editor's Furniture tool (docs/51). Administrators only. Requires integration ≥ 1.55.0. |
| `anyvac.reset_reach` | Forget the stored reach mask (docs/51 §2) — `duid` and `room` optional. Requires integration ≥ 1.56.0. |
| `anyvac.floorplan_scale` | mm per floorplan unit for a floorplan's `crop_box` / `home_anchors` — powers the Furniture tab's centimetre fields (docs/51). Requires integration ≥ 1.57.0. |
| `anyvac.upload_asset` | Upload a furniture image into `config/www/anyvac/furniture/` (administrators; ≤ 2 MB) — the Furniture tab's **Upload image…** (docs/51). Requires integration ≥ 1.57.0. |

`anyvac.run_job` also exists but is an internal executor (not documented
here or in the editor) — use `anyvac.clean`/`anyvac.plan` instead.

---

## See also

- [`README.md`](README.md) — quick start, GUI editor walkthrough, screenshots.
- [`examples/`](examples/) — ready-to-paste configs.
- [`../anyvac/README.md`](../anyvac/README.md) — companion integration setup and full attribute/entity reference.
