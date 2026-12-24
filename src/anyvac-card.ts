import { LitElement, html, svg, css, nothing, render, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { styleMap } from "lit/directives/style-map.js";

import type {
  HomeAssistant,
  VacuumConfig,
  AnyVacCardConfig,
  RoomConfig,
  RoomThreshold,
  NativeCleanAction,
  NativeAreaCleanAction,
  NativeAutoCleanAction,
  ScriptCleanAction,
  SettingPreset,
  GlobalPreset,
  GlobalAction,
  GlobalActionCall,
  HomeFrameAnchor,
} from "./types";
import {
  CARD_NAME,
  EDITOR_NAME,
  CARD_VERSION,
  HOLD_DURATION_MS,
  CLOCK_EVERY_MS,
  LIVE_VIEW_EVERY_MS,
  PLAN_RETRY_MS,
  HOLD_MOVE_CANCEL_PX,
  STATUS_MAP,
  RUN_KIND_COLOR,
  STATUS_MUTED,
  COLOR_HEX,
  COLOR_BG,
  COLOR_BG_ACTIVE,
  DEFAULT_VACUUM_PALETTE,
  hexToRgba,
  hexToRgbChannel,
  DEFAULT_THEME,
  CLEANING_STATES,
} from "./const";
import { tr, plural, fmtClock, fmtDay } from "./i18n";
import {
  resolveSeat,
  resolveStaticRooms,
  resolveImageBaseSrc,
  roomBboxToRect,
  homeFrameCropFor,
  pointInCrop,
  pctToCropPoint,
  outlineInCrop,
  placeRoomInCrop,
  homeAnchorFit,
  projectHomePxThroughFit,
  unprojectPctThroughFit,
  outlineThroughFit,
  seatRotateScaleCss,
  seatScaleYRatio,
  computeSeatFit,
  buildCalibrationAnchors,
  recropFromGesture,
  cropBoxToYaml,
  canvasScaleForCrop,
  mapPxDims,
  type SeatParams,
  type SeatFitResult,
  type CropBox,
} from "./seatfit";
import {
  applyFloorplanSeats,
  seatToMatrix,
  translateSeat,
  scaleSeatAbout,
  scaleSeatCornerAniso,
  stretchSeatX,
  stretchSeatY,
  stretchSeatAxisAbout,
  contentBoxFrac,
  localAxisScaleRatio,
  rotateSeatAbout,
  pinchSeat,
  defaultAlignView,
  defaultAlignLayers,
  nudgeOffset,
  nudgeRotation,
  nudgeScale,
  nudgeTierMultiplier,
  seatToYaml,
  effectiveAppearance,
  effectiveRoomStyle,
  roomsSessionToYaml,
  effectiveFloorplanGeometry,
  floorplanGeometryToYaml,
  type AlignSession,
  type AlignViewState,
  type AppearanceOverride,
  type FloorplanEditSession,
  type FloorplanSeats,
  type NudgeTier,
  type RoomDraft,
  type RoomsEditSession,
  type SeatEditConfigLike,
  type VisualEditorTool,
  type FurnitureEditSession,
} from "./seatedit";
import { clampPct, moveRect, resizeRect, round1, type Corner, type RectPct } from "./rectdrag";
import { mountVisualEditor, unmountVisualEditor, type AnyVacVisualEditorHost } from "./visual-editor";
import {
  pickProfile,
  resolveProfile,
  gridRootStyles,
  regionStyles,
  shouldRotateMap,
  shouldStackLayout,
  STACK_PORTRAIT_PROFILE,
  RAIL_MIN_PX,
  withoutRegion,
  type LayoutProfile,
  type LayoutConfig,
  type ProfileGridConfig,
  type ResolvedProfileGrid,
} from "./layout";
import { fmtPts, trailTail, traceSince, pointAtFraction, glideKeyframes, arcLength, type Pt } from "./trail";
import { mergeLive } from "./live";
import {
  normalizeFurniture, toUnit, fromUnit, moveBox, resizeBoxCorner, rotateBoxTo, groupTransform,
  newFurnitureItem, remapFurnitureCrop, furnitureToYaml, cornerSign,
  type FurnitureItem, type FurnitureCorner, type UnitBox,
} from "./furniture";
import { planOrder } from "./startseq";
import { fromBackend, toBackend, meaningful, type BackendPreset } from "./presets";
import { hexToRgb, tintMapImage } from "./maptint";

/** docs/25 §10 follow-up: one auto-discovered "care" row (consumable time-left +
 *  reset button, or a dock tank binary status). See `_careItems()` for how these
 *  are found — purely from the official `roborock` integration's own entities, no
 *  new config keys. */
type CareRow = {
  key: string;
  label: string;
  entity?: string;
  reset?: string;
  binary?: string;
  /** Nominal total lifespan in hours, when known — enables a % readout
   *  instead of raw remaining time. See `_careItems()` for sourcing. */
  totalHours?: number;
};

/** docs/25 §10 third follow-up: nominal total consumable lifespans, used to
 *  turn a "time left" sensor into a "% remaining" readout. NOT from any
 *  Roborock API field (the protocol only ever reports remaining time) —
 *  triangulated from THREE independent live data points (S6/S7 MaxV/S8
 *  MaxV Ultra all converge on the same round totals once time-left is
 *  divided out) and cross-checked against Roborock's own published HEPA
 *  filter service interval ("every 150 hours of runtime"). Deliberately
 *  covers only the 4 consumables with this convergent evidence — the two
 *  dock-mounted ones (cleaning brush, strainer) had just one data point
 *  each with no round-number pattern to anchor on, so those stay in hours
 *  rather than showing a guessed percentage. */
const CARE_TOTAL_HOURS: Record<string, number> = {
  main_brush_time_left: 300,
  side_brush_time_left: 200,
  filter_time_left: 150,
  sensor_time_left: 30,
};

/** docs/42 §9 fáze J2 — soft cap on calibration point-pairs in the Visual
 *  editor's Floorplan & Calibrate tool, same value and same purpose as
 *  editor.ts's own `MAX_CALIB_PAIRS` (docs/39 §8): plenty of pairs to
 *  average out click imprecision, mainly guards the UI against an
 *  unbounded marker list. Named distinctly (not imported from editor.ts —
 *  the two editors don't share a module) to avoid any suggestion the two
 *  are meant to be kept byte-identical; they're independent UI policy that
 *  happens to agree. */
const FLOOR_CALIB_MAX_PAIRS = 6;

console.info(
  `%c ANYVAC-CARD %c v${CARD_VERSION} `,
  "background:#2196F3;color:#fff;font-weight:700;padding:2px 4px;border-radius:3px 0 0 3px",
  "background:#1a1a1a;color:#fff;font-weight:400;padding:2px 4px;border-radius:0 3px 3px 0"
);

/** docs/44 F4 (trail C): length of the highlighted trail head, along the
 *  line, in marker radii (`rr` = 1/55 of the map's longer side). 3.2 rr is
 *  the marker itself plus ~2.2 rr of visible head beyond it — about 26–30
 *  screen px on a typical phone/tablet map, the length the approved mockup
 *  used, while still scaling with the map the way the marker does. */
const TRAIL_HEAD_RR = 3.2;
/** docs/44 marker-on-trail (1.47.0): default and ceiling of `marker_glide_s`.
 *  The ceiling stays under the integration's 30 s poll so a glide normally
 *  finishes before the next position lands (an early one still continues
 *  smoothly — see `_runMarkerGlides`). */
const MARKER_GLIDE_DEFAULT_S = 1.5;
/** docs/46 G1: a body consumable at or below this % marks its robot as
 *  needing care (config `care_warn_pct`, Global editor). */
const CARE_WARN_DEFAULT_PCT = 10;
type RobotSheetTab = "clean" | "dock" | "care";
const MARKER_GLIDE_MAX_S = 25;

/** docs/44 F5 start sequence timing: rooms light up one step apart (at most
 *  0.3 s; long plans compress so the last one starts by 1.6 s), each light is
 *  0.9 s, avatars fly 0.2 s in for 1.9 s — the whole thing ends by 2.5 s. */
const START_SEQ_STEP_S = 0.3;
const START_SEQ_SPREAD_S = 1.6;
const START_SEQ_TOTAL_MS = 2600;

/** docs/45: a finished room whose footprint reached less than this % of its
 *  reachable floor gets a warning next to its "last clean" badge. A normal clean
 *  reads 95-99 %; clearly below that, part of the room was not reachable. */
const COVERAGE_FLOOR_WARN = 80;


@customElement(CARD_NAME)
export class AnyVacCard extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  /** Set by Lovelace when the dashboard is in edit mode */
  @property({ attribute: false }) editMode = false;
  @state() private _config!: AnyVacCardConfig;
  /** docs/41 §4.6: the config exactly as `setConfig()` received it, before
   *  `_syncEffectiveConfig()` merges backend Align-mode overrides on top.
   *  `_config` (above) is what the rest of the card reads everywhere — this
   *  field exists purely so the merge has an un-merged base to recompute
   *  from on every hass update. */
  private _rawConfig?: AnyVacCardConfig;
  @state() private _shownSet = new Set<number>([0]);
  /** ID of the button currently being held — drives the fill animation */
  @state() private _holdId: string | null = null;
  @state() private _mapMode: "normal" | "pin" | "zone" = "normal";
  /** docs/25 §7b: hold-to-inspect on a room — the room key whose detail
   *  popup (age/pin) is currently open, or null. Set by a hold gesture on
   *  the room overlay; a tap while open dismisses it instead of toggling
   *  selection (see `_renderRoomOverlay`'s pointer handlers). */
  @state() private _inspectKey: string | null = null;
  /** docs/44 F2: index of the vacuum whose robot sheet is open (null = closed). */
  @state() private _robotSheet: number | null = null;
  /** docs/46 G1: which tab of the robot sheet is showing, for which robot.
   *  Any other robot (or none recorded) opens on Clean. */
  @state() private _robotSheetTab: { idx: number; tab: RobotSheetTab } | null = null;
  /** 1.47.1: vacuum whose Visual editor was requested on a screen it doesn't
   *  fit (`_veFitsScreen`) — the notice sheet is showing instead. */
  @state() private _veNotice: VacuumConfig | null = null;
  /** A tile hold just toggled map visibility — swallow the click that follows. */
  private _tileHoldFired = false;
  /** docs/25 §10 follow-up (2026-07-25): the START bar's left segment mirrors
   *  the manufacturer app's 3-section bottom bar (mode / START / Dock, see
   *  docs/25 §10) — mode picker sheet, in-flow in the dock region. (The dock
   *  sheet it used to alternate with moved into the robot sheet, docs/46.) */
  @state() private _modeSheetOpen = false;
  /** docs/25 §10 field-caught (2026-07-25): reset-button visual feedback.
   *  Live diagnosis on the field-reporting user's real HA found the reset
   *  DOES work — the official `roborock` integration's own consumable
   *  sensor just takes up to one poll cycle (~30s, live-measured) to reflect
   *  it, and (separately, now fixed above in `_watchedEntities`) the card
   *  wasn't even re-rendering on that entity's change. A 30s silent wait
   *  after tapping reads as broken even once the card DOES re-render
   *  promptly — so the tapped button shows a spinner until the watched
   *  sensor's `last_changed` moves past the press time, with a hard-timeout
   *  fallback (`_careResetPending` cleanup in `updated()`) in case the
   *  vacuum is offline and the poll never lands. Keyed by the row's sensor
   *  entity id when there is one (globally unique, unlike `CareRow.key`
   *  which is a translation_key shared across vacuums), else the reset
   *  button's own entity id. */
  @state() private _careResetPending = new Map<string, number>();
  @state() private _modeEntity: string | null = null;
  @state() private _dbg = "";
  @state() private _zoneDrag: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** Frozen copy of `_zoneDrag` at drop time, in the same wrap-relative % — kept
   *  around purely so the drawn rectangle stays visible while `_zonePending` is
   *  awaiting a per-vacuum confirm (drag itself is cleared right away to fix the
   *  "won't let go" bug, but the box shouldn't just vanish on release). */
  @state() private _zoneRectShown: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** Pending zone(s) awaiting per-vacuum confirmation, keyed by entity_id (docs/19
   *  §Pin&Go/Zone fix). Legacy single-target flow (split mode / per-vacuum tools)
   *  only ever populates one key; the merged multi-candidate flow (meta bar) may
   *  populate several at once — the user confirms on whichever vacuum's own
   *  status card they want to execute it. */
  /** `frame: "home"` marks a capture taken via `_clickToHomePx` (docs/40 §4.4,
   *  Fáze 3) — x1/y1/x2/y2 are then home-frame PX, not `*_pct`, and
   *  `_confirmZone` calls `zone_clean` with `frame: "home"` + `*_home_px`
   *  instead of the legacy `*_pct` fields. Absent (legacy) for anything
   *  captured through a per-vacuum seat (`_clickToContent`). */
  @state() private _zonePending: Record<string, { x1: number; y1: number; x2: number; y2: number; frame?: "home" }> | null = null;
  /** Whether the current `_zoneRectShown`/`_zonePending` capture is the merged
   *  multi-candidate flow (meta bar, "*") vs. the legacy single-target flow
   *  (per-vacuum tools / split mode). Set once at draw time so post-drop editing
   *  (move/resize, docs/19 follow-up) knows how to recompute `_zonePending`
   *  without depending on `_modeEntity`, which is already reset to null by then. */
  private _zoneMulti = false;
  /** Active move/resize drag on an already-drawn `_zoneRectShown`, distinct from
   *  `_zoneDrag` (drawing a brand new rectangle). `move` carries the grab offset
   *  from the box's top-left corner plus its fixed width/height; the corner
   *  variants just say which corner is being dragged. */
  @state() private _zoneEdit:
    | { type: "move"; offsetX: number; offsetY: number; width: number; height: number }
    | { type: "nw" | "ne" | "sw" | "se" }
    | null = null;
  /** Pending pin(s) awaiting per-vacuum confirmation, keyed by entity_id — same
   *  shape/reasoning as `_zonePending`, but for Pin & Go (`frame: "home"` same
   *  meaning: x/y are home-frame PX, and `_confirmPin` calls `goto` with
   *  `frame: "home"` + `x_home_px`/`y_home_px` instead of `x_pct`/`y_pct`). */
  @state() private _pinPending: Record<string, { x: number; y: number; frame?: "home" }> | null = null;
  /** docs/52 (card 1.62.0): queue view toggle (per browser; null = config). */
  @state() private _queueView: "robots" | "time" | null = null;
  /** Queue item whose actions are open. */
  @state() private _queueSel: string | null = null;
  /** The "Add a room" panel of the running job. */
  @state() private _queueAdd: { room: string | null; mode: "dry" | "wet" | "both" } | null = null;
  /** Portrait: the queue sheet is open. */
  @state() private _queueSheet = false;
  /** Placing / renaming a service point (docs/52 §5 item 7). */
  @state() private _spSet: {
    idx: number; name: string; from?: string; renameOnly?: boolean;
    point?: { x: number; y: number; frame?: "home" };
  } | null = null;
  @state() private _spMenu: string | null = null;
  /** Saved service points are drawn only when this is on (toolbar flag
   *  button, per browser) — a point being placed is always drawn. */
  @state() private _spShow = false;
  /** 1.83.0 (docs/57 §12): camera obstacles on the map (toolbar button, per
   *  browser, on by default) and the one whose label is open. */
  @state() private _obsShow = true;
  @state() private _obsTip: string | null = null;
  /** Tapped a service point on the map: confirm sending the robot there. */
  @state() private _spGo: { entity: string; name: string } | null = null;
  @state() private _spDelete: string | null = null;
  /** docs/54 B5: naming a drawn zone to save, or renaming a saved one. */
  @state() private _zoneSave: { idx: number; name: string; from?: string } | null = null;
  @state() private _zoneMenu: string | null = null;
  @state() private _zoneDelete: string | null = null;
  /** A refused edit / service point call, shown for a few seconds. */
  @state() private _notice: string | null = null;
  private _noticeTimer: number | null = null;
  @state() private _layers: { dry: boolean; wet: boolean } = { dry: true, wet: false };
  @state() private _layerMenu: "dry" | "wet" | null = null;
  private _layerHoldTimer: number | null = null;
  private _layerHeld = false;
  /** Výběr místností — drží se lokálně v kartě (bez potřeby input_boolean helper entity) */
  @state() private _localRoomSel = new Map<string, boolean>();
  /** Active setting preset per vacuum (Manual mode): vac.entity -> preset id. */
  @state() private _activePresets = new Map<string, string>();
  /** Plan preview mode (Auto): which passes to plan/run. */
  @state() private _planMode: "dry" | "wet" | "both" = "both";
  /** Currently selected global preset id (Auto): tiles select, the plan runs. */
  @state() private _activeGlobalPreset: string | null = null;
  /** Responsive: measured card width + map aspect ratio (W/H) for portrait rotation. */
  @state() private _cardW = 0;
  @state() private _mapAR = 3.636;
  /** docs/41 §4.2/§4.1 — the open Align-mode session (null = overlay closed).
   *  `@state` so opening/closing/gizmo edits re-render the card's own
   *  template, which is what actually produces `_renderVisualEditor()`'s
   *  markup (the portal itself owns no Lit reactivity of its own). */
  @state() private _alignSession: AlignSession | null = null;
  @state() private _alignView: AlignViewState = defaultAlignView();
  /** In-overlay Cancel confirmation panel (docs/41 §4.4: "s in-overlay
   *  potvrzením při neuloženém draftu — ne window.confirm"). */
  @state() private _alignCancelConfirm = false;
  /** Brief "Copied" flash on the Copy YAML button. */
  @state() private _alignCopiedFlash = false;
  /** docs/42 §1/§4.3/§8 bod 4 — which of the Visual editor's three tools is
   *  showing. Set from localStorage ("last used tool") each time the editor
   *  opens (`_openAlign`), not at field-init time — the stored value is
   *  per-fleet-scope (`_storeKey`), which needs `_config` to exist first. */
  @state() private _veTool: VisualEditorTool = "seat";
  /** docs/42 §3.3/§4.3 (fáze I) — the open Rooms-tool session, mirroring
   *  `_alignSession` above (null = nothing open for this tool yet — a
   *  session is created lazily on first switching to the Rooms tab, see
   *  `_openRooms`, not eagerly alongside `_alignSession` at overlay-open
   *  time, since the overlay can be entered straight into Seat & Appearance
   *  without ever touching Rooms). */
  @state() private _roomsSession: RoomsEditSession | null = null;
  /** docs/51 §1.3 — Furniture tool session, opened lazily like Rooms. */
  @state() private _furnSession: FurnitureEditSession | null = null;
  private _furnGesture: {
    pointerId: number; kind: "move" | "resize" | "rotate"; id: string; corner?: FurnitureCorner;
    startBox: UnitBox; startPt: [number, number]; moved: boolean;
  } | null = null;
  @state() private _furnAssets: Array<{ name: string; url: string; width: number | null; height: number | null }> | null = null;
  @state() private _furnAssetsBusy = false;
  @state() private _furnAssetsError = "";
  @state() private _furnUrlDraft = "";
  @state() private _furnCopiedFlash = false;
  @state() private _furnSaveError = "";
  /** docs/51 §2.6 — reach masks under the pieces as a placement guide. */
  @state() private _furnShowReach = true;
  /** docs/51 §1.3 — mm per floorplan unit from `anyvac.floorplan_scale`
   *  (null = this floorplan has no known scale; sizes stay in %). */
  @state() private _furnScale: number | null = null;
  @state() private _furnUploadBusy = false;
  /** In-progress room rect drag/resize gesture — mirrors `_alignGesture`'s
   *  own "start captured once, deltas computed against it" discipline
   *  (docs/38 §3.3's frozen-`orig` pattern, reused via `rectdrag.ts`'s pure
   *  `moveRect`/`resizeRect` rather than a second geometry implementation).
   *  `startPt`/latest pointer are wrap-relative % (via `_alignPointToWrapPct`,
   *  NOT raw client px) since the Rooms canvas shares the Seat tool's
   *  pannable/zoomable/rotatable view (docs/42 §4.1) — deltas must be taken
   *  in the same transformed space the rect's own x/y/w/h live in. */
  private _roomsGesture: {
    key: string;
    mode: "move" | "resize";
    corner?: Corner;
    orig: RectPct;
    startPt: { x: number; y: number };
  } | null = null;
  /** "Draw a new room" gesture — armed by `_roomsSession.drawingNew`, then
   *  tracks the corner-to-corner drag that defines the new rect. Separate
   *  from `_roomsGesture` (that one always drags an EXISTING draft rect by
   *  its centre/corner; this one has no rect yet until pointerup). Both
   *  points are wrap-relative % (`_alignPointToWrapPct`). */
  private _roomsDrawGesture: {
    startPt: { x: number; y: number };
    curPt?: { x: number; y: number };
  } | null = null;
  /** In-overlay delete confirmation for a room (docs/41 §4.4's "in-overlay
   *  confirmation, not window.confirm" — same precedent as
   *  `_alignCancelConfirm`). Holds the room_key pending deletion, or null. */
  @state() private _roomsDeleteConfirm: string | null = null;
  /** Brief "Copied" flash on the Rooms tool's own Copy YAML button —
   *  independent of `_alignCopiedFlash` (each tool's toolbar button flashes
   *  on its own click, not the other tool's). */
  @state() private _roomsCopiedFlash = false;
  /** Same brief "Copied" flash, for the Floorplan & Calibrate tool's own
   *  Copy YAML button (docs/42 §9 fáze J1). */
  @state() private _floorplanCopiedFlash = false;
  /** docs/42 §9 fáze J2 — which of the Floorplan & Calibrate tool's two
   *  sub-views is showing: the fáze J1 geometry gizmo, or the docs/39
   *  point-pair calibration flow ported from the Config editor's `_calib`
   *  state machine (`editor.ts`). Deliberately NOT reset on a plain VE-tool
   *  switch away and back (docs/42 risk #10's confirm-guard only tracks
   *  GEOMETRY changes, `_floorplanHasChanges()`) — only a fresh
   *  `_openAlign()`/`_closeAlign()` (new vacuum or overlay close) or an
   *  explicit Cancel inside the calibration screen resets it, same
   *  granularity `_floorCalib` itself uses right below. */
  @state() private _floorplanMode: "geo" | "calib" | "home" = "geo";
  /** docs/39 point-pair calibration, ported into the Visual editor (fáze
   *  J2) — same shape as editor.ts's now-removed `CalibState`, minus `vacIdx`: the
   *  reference vacuum here is always whichever one the Visual editor's own
   *  vac-picker has selected (`_alignVac()`), so switching vacuums already
   *  tears down the whole overlay (`_openAlign`) and this along with it,
   *  same as `CalibState.vacIdx` being tied to `_mapVac` there. `phase`
   *  says which surface accepts the next click: "raw" = the reference
   *  vacuum's own map (the inset panel, `_floorCalibRawClick`), "floor" =
   *  the floorplan on the main canvas (`_floorCalibFloorClick`, which goes
   *  through `_alignPointToWrapPct` so a panned/zoomed/rotated view still
   *  maps correctly — the one thing the old fixed full-viewport overlay in
   *  editor.ts never had to account for). A pair completes once
   *  `floorPts.length` catches up with `rawPts.length`, same convention. */
  @state() private _floorCalib: {
    phase: "raw" | "floor";
    rawPts: { x: number; y: number }[];
    floorPts: { x: number; y: number }[];
  } | null = null;
  /** Natural pixel size of the reference vacuum's raw map while calibrating
   *  — same role as editor.ts's `_refNat`, needed to convert an inset-panel
   *  click into the pixel space `buildCalibrationAnchors` expects (same
   *  space as `bbox_px`). Captured by the inset `<img>`'s own `@load`. */
  @state() private _floorCalibRefNat: { w: number; h: number } | null = null;
  /** Outcome of the last completed calibration Save — a result banner
   *  (mirrors `_placeRoomsResult` in editor.ts) or an error, cleared
   *  implicitly on the next attempt. Save itself closes the whole overlay
   *  on success (same as `_alignSave`/`_roomsSave`/`_floorplanSave`), so in
   *  practice only the error case is ever seen while still open. */
  @state() private _floorCalibResult: { residual_pct: number } | null = null;
  @state() private _floorCalibError = "";
  /** docs/40 §5.B / docs/42 §9 fáze J3 — home-frame N-point pairing, ported
   *  from editor.ts's `HomeCalibState`/`_homeCalib`. Unlike fáze J2's
   *  per-vacuum `_floorCalib` (always something to calibrate, seeded the
   *  instant the sub-tab opens), this is `null` until the user explicitly
   *  clicks "Calibrate against home frame" (`_startHomeCalibration`) —
   *  calibrating the whole card-level floorplan against the shared home
   *  frame is optional and one-shot, so the "Home frame" sub-tab's own
   *  landing view (existing `home_anchors` status + this button + the
   *  fiducial workflow below) is shown first. `phase` mirrors editor.ts's
   *  own: "frame" = the home-frame snapshot inset accepts the next click
   *  (`_onHomeCalibFrameClick`, async — each click snaps to the nearest
   *  wall corner via `anyvac.snap_wall_corner` before being recorded),
   *  "floor" = the floorplan on the main canvas (`_onHomeCalibFloorClick`,
   *  through `_alignPointToWrapPct` same as J2's floor clicks). */
  @state() private _homeCalib: {
    phase: "frame" | "floor";
    homePts: { x: number; y: number }[];
    floorPts: { x: number; y: number }[];
  } | null = null;
  /** True while `_startHomeCalibration`/`_onHomeCalibFrameClick` are
   *  awaiting a service response — disables the frame inset's click handler
   *  and the "Calibrate against home frame" entry button so a slow
   *  `snap_wall_corner` round-trip can't be double-fired by an impatient
   *  second click (mirrors editor.ts's own `_homeCalibBusy` gate). */
  @state() private _homeCalibBusy = false;
  @state() private _homeCalibError = "";
  /** Outcome of the last completed manual calibration Save — shown inline
   *  (unlike J1/J2's Save, `_finishHomeCalibration` does NOT close the
   *  overlay: calibrating the shared floorplan is a card-level setting the
   *  user may revisit/redo, not a per-vacuum edit that's "done" once
   *  saved — same reasoning editor.ts's own Config-editor form follows by
   *  leaving its result banner inline instead of closing anything). */
  @state() private _homeCalibResult: { residual_pct: number } | null = null;
  /** The on-demand home-frame snapshot fetched for THIS calibration attempt
   *  to click against — a SCRATCH reference only (mirrors editor.ts's
   *  `_homeCalibSnapshotUrl` doc comment): never written to `image_base`,
   *  discarded once the flow ends (Save, Cancel, or a fresh
   *  `_openAlign`/`_closeAlign`). */
  @state() private _homeCalibSnapshotUrl = "";
  /** The above snapshot's own crop extent in home-frame px (`{x0,y0,x1,y1}`)
   *  — needed to convert a click on that image into `x_home_px`/`y_home_px`
   *  (`pctToCropPoint`) for `anyvac.snap_wall_corner`, and to place the
   *  recorded `homePts` markers back onto it. */
  @state() private _homeCalibCrop: CropBox | null = null;
  @state() private _homeCalibFrameId = "";
  /** True while `_snapshotHomeFrameWithFiducials` is awaiting its service
   *  response. */
  @state() private _fiducialSnapshotBusy = false;
  @state() private _fiducialSnapshotError = "";
  /** docs/40 §5.A.2 / docs/42 §9 fáze J3 — step 1's own snapshot path,
   *  shown as plain informational text (unlike editor.ts's config-editor
   *  form, the Visual editor never writes this straight into `image_base.
   *  src`: doing so from here would silently fork the stored override onto
   *  a NEW `floorplan_seats` key on the NEXT session open — `resolveImage
   *  BaseSrc` computes that key from the CURRENT effective `image_base.src`
   *  at open time, not the original YAML-declared one, so a src the Visual
   *  editor itself just changed would no longer match the key everything
   *  else in this same session keeps writing under. The Config editor's
   *  Global tab has no such risk — it edits `image_base.src` directly in the
   *  dashboard YAML, so that's still where the user points the floorplan at
   *  this file, same one-time step "Use this vacuum's current map as
   *  floorplan" already asks for in the non-fiducial case). */
  @state() private _fiducialSnapshotPath = "";
  /** The 4 markers' known home-frame positions from step 1 — mirrors
   *  editor.ts's `_fiducialKnown` exactly, including never being persisted
   *  to config (re-derivable any time by re-running step 1). */
  @state() private _fiducialKnown: {
    frameId: string;
    markers: { id: string; home_px: { x: number; y: number } }[];
  } | null = null;
  @state() private _fiducialDetectBusy = false;
  @state() private _fiducialDetectError = "";
  @state() private _fiducialDetectResult: { found: number; missing: string[] } | null = null;
  // ── Floorplan & Calibrate tool: snapshot/acquisition (docs/42 §9 fáze J4)
  // Ported from editor.ts's `_snapshotFloorplan`/`_snapshotHomeFrame`/
  // `_exportMapGuide` — see `_snapshotMapAsFloorplan`'s own doc comment for
  // why these live here (re-snapshot only, once a card-level floorplan
  // already exists) rather than on `_renderVePlaceholder`'s bootstrap-from-
  // nothing screen.
  /** True while `_snapshotMapAsFloorplan` is awaiting its service response. */
  @state() private _floorplanSnapshotBusy = false;
  @state() private _floorplanSnapshotError = "";
  /** True while `_snapshotHomeFrameAsFloorplan` is awaiting its response. */
  @state() private _homeFrameSnapshotBusy = false;
  @state() private _homeFrameSnapshotError = "";
  /** True while `_exportGuideLayers` is awaiting its response. */
  @state() private _guideExportBusy = false;
  @state() private _guideExportError = "";
  /** Last successful "Export guide layers" result — mirrors editor.ts's own
   *  `_guideExportResult` (paths per layer + the pixel size they were
   *  rendered at), shown as a plain link list since this tool has no config
   *  side effect to apply it to (docs/37 §2.4). */
  @state() private _guideExportResult: {
    paths: Record<string, string>; size: { w: number; h: number };
  } | null = null;
  /** Outcome of `_snapshotMapAsFloorplan`'s room-placement side effect
   *  (mirrors editor.ts's own `_placeRoomsResult`) — `null` when the last
   *  snapshot returned no crop (nothing to place against) or hasn't run yet. */
  @state() private _placeRoomsResult: { placed: number; added: number } | null = null;
  /** docs/42 §9 fáze I, risk #10 "Tool-switch state leak" — redirects what
   *  the shared `_alignCancelConfirm` panel's "Discard" button does: `null`
   *  means the panel is guarding a full overlay close (`_alignCancel`'s own
   *  job before this phase); a `VisualEditorTool` means it's guarding a
   *  SWITCH away from the tool currently open (`_setVeTool`), and discarding
   *  should only reset that one tool's session, then complete the switch —
   *  never close the whole overlay out from under the other tool's own
   *  (unrelated, still-unsaved) edits. */
  @state() private _veToolSwitchTarget: VisualEditorTool | null = null;
  /** docs/42 §9 fáze J1 — the Floorplan & Calibrate tool's own session
   *  (geometry sub-phase only so far). `null` until `_openFloorplan()` seeds
   *  it — lazily, the first time the tool is actually switched to, same
   *  "opened on demand" precedent `_roomsSession` set in fáze I — and stays
   *  `null` in split mode / when there's no card-level `image_base` to edit
   *  (see `FloorplanEditSession`'s own doc comment on that scope boundary),
   *  in which case the tool renders an explanatory placeholder instead. */
  @state() private _floorplanSession: FloorplanEditSession | null = null;
  /** The mounted portal host, or null when the overlay is closed. Plain
   *  field, not `@state` — it's DOM plumbing, not render input. */
  private _alignHost: AnyVacVisualEditorHost | null = null;
  /** In-progress gizmo gesture, if any — `null` between gestures. Pointer ids
   *  are tracked so a two-finger pinch can tell its two live pointers apart
   *  from a stray third touch (docs/41 §4.4/§6 risk 2). */
  private _alignGesture: {
    kind: "drag" | "scale" | "rotate" | "pinch" | "stretchX" | "stretchY";
    /** Seat the gesture (or, for a pinch, the pinch itself) started from —
     *  deltas are computed against this, not accumulated step-by-step, so a
     *  gesture can't drift from floating-point error across many
     *  pointermove events. */
    startSeat: SeatParams;
    /** Layer-space (percent) pivot for scale/rotate — the opposite corner /
     *  the layer's own centre, fixed for the lifetime of one gesture. */
    pivotPct?: { x: number; y: number };
    /** Side-handle stretch only: the content box's centre — the pivot used
     *  while Alt is held (symmetric stretch about the visible map, not about
     *  the much larger image canvas). */
    altPivotPct?: { x: number; y: number };
    /** pointerId -> wrap-percent position captured when that pointer joined
     *  the gesture (or when a pinch was (re-)baselined). */
    startPos: Map<number, { x: number; y: number }>;
    /** pointerId -> most recent live wrap-percent position, updated on
     *  every pointermove. */
    livePos: Map<number, { x: number; y: number }>;
  } | null = null;
  /** docs/42 §9 fáze J1 — in-progress Floorplan geometry gizmo gesture.
   *  Mirrors `_alignGesture` but scoped to `_floorplanSession.draft`, and
   *  without the pinch/anisotropic-stretch kinds `_alignGesture` supports:
   *  `image_base` geometry has no independent Y scale (no `scale_y` field,
   *  `types.ts`), so there is nothing for a stretch/pinch gesture to unlock
   *  — corner handles always scale uniformly (`scaleSeatAbout`), same as
   *  the Seat tool's own corner handles whenever `scaleY` is unset. */
  private _floorGesture: {
    kind: "drag" | "scale" | "rotate";
    startSeat: SeatParams;
    pivotPct?: { x: number; y: number };
    startPos: Map<number, { x: number; y: number }>;
    livePos: Map<number, { x: number; y: number }>;
  } | null = null;
  /** docs/42 §9 fáze N (docs/41 §4.5 "cesta A") — the Re-crop tool's own
   *  gesture draft: how far the OLD ghost overlay (every home-frame vacuum's
   *  rooms/markers, placed via the CURRENT saved `crop_box`) has been
   *  dragged/scaled to line up with a re-cropped/re-exported floorplan
   *  FILE. Lives independently of `_floorplanSession.draft` (that one is
   *  `image_base`'s own rotation/scale/offset, which cesta A's room/marker
   *  placement never consults at all — `placeRoomInCrop`/`pointInCrop` go
   *  straight from `crop_box`, seatfit.ts) — this is scratch-only and never
   *  written to config directly; `recropFromGesture` (seatfit.ts) turns it
   *  into a corrected `crop_box` on Save. Identity (`{0,0,100,0}`) means "no
   *  re-crop attempted yet"; reset alongside the rest of
   *  `_resetFloorplanSubmodes`. No rotation handle is ever offered for it
   *  (cesta A has no fit/rotation, `placeRoomInCrop`'s own doc comment), so
   *  `rotation` here is always 0 — kept only because `SeatParams`/
   *  `_alignCornerPct`/`translateSeat`/`scaleSeatAbout` all require the full
   *  shape (docs/14 rule 1: reuse the one gizmo primitive set, don't fork a
   *  rotation-less variant of it). */
  @state() private _recropDraft: SeatParams = { rotation: 0, scale: 100, offset_x: 0, offset_y: 0 };
  @state() private _recropHistory: SeatParams[] = [];
  @state() private _recropFuture: SeatParams[] = [];
  /** In-progress Re-crop gizmo gesture — mirrors `_floorGesture` exactly,
   *  minus "rotate" (see `_recropDraft`'s own doc comment). */
  private _recropGesture: {
    kind: "drag" | "scale";
    startSeat: SeatParams;
    pivotPct?: { x: number; y: number };
    startPos: Map<number, { x: number; y: number }>;
    livePos: Map<number, { x: number; y: number }>;
  } | null = null;
  /** Natural pixel size of the currently-loaded (possibly re-cropped)
   *  floorplan file, for the Re-crop tool's own `canvasScaleForCrop`
   *  mismatch diagnostic — same "capture off the `<img>`'s own `load`
   *  event" convention `_pvNat` (editor.ts) already uses for the analogous
   *  per-vacuum crop_box hint. */
  @state() private _recropNat: { w: number; h: number } | null = null;
  /** Natural size of the map image the Seat tool is moving, learned from
   *  its own `load` event — the gizmo box's real proportions (see
   *  `_alignMapAspect`). */
  @state() private _alignMapNat: { w: number; h: number } | null = null;
  /** Active layout profile (docs/18) — picked by viewport aspect ratio. */
  @state() private _profile: LayoutProfile = "landscape";
  /** Measured inner box of the map region (grid mode) for the exact rotated fit. */
  @state() private _mapRegW = 0;
  @state() private _mapRegH = 0;
  /** docs/25 §7c: measured combined map+dock content box (portrait grid root
   *  minus the START row) — the box the split-vs-stack topology choice is
   *  computed against, BEFORE that choice picks map's own (narrower/shorter)
   *  region. Distinct from `_mapRegW`/`_mapRegH`, which measure the map
   *  region AFTER a topology is already applied. */
  @state() private _mapAvailW = 0;
  @state() private _mapAvailH = 0;
  /** docs/25 §7c: last computed split-vs-stack decision, same "keep the
   *  previous answer while unmeasured" convention as `_lastRotate`. Defaults
   *  to `false` (split) — matches today's shipped default until real
   *  measurements correct it. */
  private _lastStack = false;
  /** Portrait only: the map's last computed fitted width (`_renderResponsive`),
   *  fed into `_refineGridColumns` to override the map/dock column split so the
   *  sidebar gets whatever width the height-fitted map doesn't need. Plain
   *  field (not @state) — read post-render in `updated()`, never drives a
   *  render itself. */
  private _lastPortraitFitW = 0;
  /** docs/44 F4 W1 memo + sheen bookkeeping (see `_roomFill`). */
  private _fillJp: Record<string, any> | null = null;
  private _fillMap: Map<string, { frac: number; done: boolean; color: string; sheen: boolean }> | null = null;
  private _doneSeen: Set<string> | null = null;
  private _sheenRooms = new Set<string>();
  /** docs/44 F7 (V3): tint the raw maps in the Seat tool into each vacuum's
   *  colour. A view preference of the Visual editor, never written anywhere. */
  @state() private _veTint = true;
  /** url|colour → tinted object URL (null = couldn't be tinted). */
  private _tintCache = new Map<string, string | null>();
  private _tintPending = new Set<string>();
  /** docs/44 F5: the start sequence being played (see `_playStartSeq`). */
  @state() private _startSeq: {
    id: number; delay: Map<string, number>; first: Array<{ entity: string; room: string }>;
  } | null = null;
  /** docs/44 F4 W2: last rendered marker per overlay (see `_renderVectorLayers`). */
  private _markerPrev = new Map<string, {
    pose: string; x: number; y: number;
    /** Trail the marker sat at the end of: layer, its segment count and the
     *  arc length of its last segment — bounds the next `traceSince` search. */
    trail: { layer: "dry" | "wet"; n: number; len: number } | null;
  }>();
  /** Glides queued by the last render, started in `updated()` (1.47.0). */
  private _markerMoves = new Map<string, { route: Pt[]; digits: number }>();
  /** Marker re-projected (not moved) this render — stop any running glide. */
  private _markerStops = new Set<string>();
  /** Running glide per marker, to continue it if the next position lands early. */
  private _markerAnims = new Map<string, { anim: Animation; route: Pt[] }>();
  /** Grid gap as last measured (portrait), for the rail's width budget. */
  private _gridGapPx = 6;
  /** docs/25 §4: last computed map-rotation decision, kept as the answer while
   *  the map region hasn't been measured yet (`shouldRotateMap` returns
   *  `undefined`) so the map doesn't flicker between orientations on first
   *  paint. Defaults to `true` — matches the old fixed "portrait rotates"
   *  behavior until real measurements correct it, one render later. */
  private _lastRotate = true;
  /** docs/32 follow-up (2026-08-03): ephemeral, per-browser-tab override for
   *  the "this looks upside down on THIS screen" flip — separate from the
   *  persisted `layout.<profile>.crop.flip` config default. Not backend-shared
   *  (unlike `view_layers`) and not written to the dashboard config: a quick
   *  "try it on this device right now" toggle, reset on reload. `null` = no
   *  override, defer to config; `true`/`false` = explicit override for the
   *  current session. Applies to whichever profile is active when tapped. */
  @state() private _flipLive: boolean | null = null;
  private _ro: ResizeObserver | null = null;
  private _onWinResize: (() => void) | null = null;
  private _measureRaf = 0;
  /** docs/21 §5a: `setTimeout` handle used instead of `_measureRaf` when the
   *  tab is backgrounded (`document.hidden`) — `requestAnimationFrame` never
   *  fires on an inactive tab (kiosk/wall-mounted tablets, `browser_mod`
   *  popups), so a card measure scheduled while hidden would otherwise hang
   *  forever. Only one of `_measureRaf`/`_measureTimer` is ever active. */
  private _measureTimer: number | null = null;
  /** docs/21 §5b follow-up (2026-07-17, ported from `room-overlay-card`
   *  v5.0): one late-settling remeasure after every render, NOT tied to any
   *  DOM mutation or resize. Fonts/images (the floorplan `image_base`,
   *  per-vacuum `image`, map images) can finish loading and shift the
   *  card's own position on the page — without changing the card's own box
   *  size and without any observable DOM mutation — leaving the grid pinned
   *  to a stale height (dead scroll space below it) until *something else*
   *  happens to trigger a remeasure. Cleared and rescheduled every render,
   *  so it never piles up timers. */
  private _settleTimer: number | null = null;
  /** docs/21 §5b/§5c: nearest `hui-panel-view` ancestor observer. HA
   *  reparents the card into `hui-card-options` on edit-mode toggle without
   *  firing any event, and the host's own box doesn't always change size
   *  when that happens — `ResizeObserver(this)` alone can miss it. `_warned`
   *  is a one-shot flag so a missing ancestor (internal HA DOM, not public
   *  API) logs once, not on every failed lookup. */
  private _panelViewMo: MutationObserver | null = null;
  private _panelViewWarned = false;
  /** docs/21 §5b third follow-up (2026-07-17): the panel-view node the current
   *  `_panelViewMo` is actually watching. HA can rebuild `hui-panel-view`'s
   *  node identity across a hard refresh in multiple DOM-construction phases
   *  — once `_panelViewMo` was set, the old code never re-checked whether the
   *  watched node was still the live one, so a stale reference silently
   *  stopped receiving edit-mode mutations (fixed only by a second toggle,
   *  which happened to trigger a remeasure some other way). Reported live by
   *  the user after a hard refresh. Ported from room-overlay-card v5.0, which
   *  always re-verifies liveness instead of trusting a once-set flag. */
  private _panelViewNode: Element | null = null;
  /** docs/21 §5b third follow-up: one-shot observer for the edit-mode actions
   *  bar mounting AFTER the transition mutation `_panelViewMo` reacts to (see
   *  `_watchEditBar`). */
  private _barMo: MutationObserver | null = null;
  /** docs/21 §5b third follow-up: watches the actions bar's OWN box once
   *  found, to catch its height CSS-transitioning in after it mounts (see
   *  `_observeEditBar`) — confirmed live, not just in theory. */
  private _editBarRo: ResizeObserver | null = null;
  /** Per-second clock for the debug progress timers (mm:ss). Only ticks while a vacuum is
   *  cleaning/paused and debug_room_progress is on, so it does not re-render otherwise. */
  @state() private _now = Date.now();
  private _tickTimer: number | null = null;
  private _clockTimer: number | null = null;
  private _planRetry: number | null = null;
  // docs/54 A2.1: `anyvac.live_view` heartbeat while the card is visible.
  private _liveViewTimer: number | null = null;
  private _liveViewAt = 0;
  private _onVisibility: (() => void) | null = null;
  // NOTE (docs/14 canon): the card holds NO cleaning-session state. Tracking, history,
  // estimates and room detection live in the anyvac integration — the card only renders
  // sensor data and sends intents.

  private _holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** docs/25 §10 field report: pointerdown position for the in-progress hold,
   *  used by `_holdMove` to detect a drag/swipe starting on a hold button
   *  (see `HOLD_MOVE_CANCEL_PX` doc comment). Null when no hold is active. */
  private _holdStartPos: { x: number; y: number } | null = null;
  private _initialized = false;
  /** Entities whose state changes should trigger a re-render */
  private _watched: Set<string> | null = null;

  // ── Lovelace card API ───────────────────────────────────────────────────

  static getConfigElement(): HTMLElement {
    return document.createElement(EDITOR_NAME);
  }

  /** HA passes (hass, entities, entitiesFallback) when building the "+ Add card"
   *  preview — auto-detecting the user's actual first vacuum entity here means a
   *  freshly dropped card already works instead of showing a nonexistent
   *  placeholder the user must find and replace by hand. Falls back to the old
   *  placeholder if hass isn't supplied (defensive — some call sites/older HA
   *  versions may not pass it). */
  static getStubConfig(hass?: HomeAssistant): AnyVacCardConfig {
    const vacuumIds = hass ? Object.keys(hass.states).filter((id) => id.startsWith("vacuum.")) : [];
    // Entity registry, when available, lets us skip Matter-bridged vacuum
    // entities entirely — Matter's vacuum feature set is far more limited
    // than a native integration's (no rooms/segments/zones), so a Matter
    // entity is never useful alongside (or instead of) a native one. This
    // matters more now that the stub auto-loads EVERY vacuum (field report
    // 2026-07-31, extending the single-vacuum Matter fix from 2026-07-30):
    // without it, any physical vacuum with a Matter bridge would show up
    // twice — once crippled.
    const reg = (hass as any)?.entities as Record<string, { platform?: string; device_id?: string }> | undefined;
    const nonMatter = reg ? vacuumIds.filter((id) => reg[id]?.platform !== "matter") : vacuumIds;
    let ids = nonMatter.length > 0 ? nonMatter : vacuumIds;
    // 1.79.0: with the AnyVac integration installed, only the vacuums it
    // manages — a vacuum set to "Not managed by AnyVac" has no AnyVac entity
    // on its device. Without the integration (degraded mode) every vacuum.
    if (reg) {
      const managed = new Set(
        Object.values(reg)
          .filter((e) => e?.platform === "anyvac" && e.device_id)
          .map((e) => e.device_id as string),
      );
      const own = ids.filter((id) => managed.has(reg[id]?.device_id ?? ""));
      if (managed.size > 0 && own.length > 0) ids = own;
    }
    if (ids.length === 0) {
      return {
        type: `custom:${CARD_NAME}`,
        vacuums: [{ entity: "vacuum.my_roborock", name: "Roborock", rooms: [], clean_action: { type: "native" } }],
      };
    }
    // No explicit `color` here on purpose — leaving it unset means each
    // vacuum picks up its position-based DEFAULT_VACUUM_PALETTE colour
    // (see `_defaultColor`), so a fresh multi-vacuum card gets visually
    // distinct vehicles immediately, and stays that way if the user later
    // reorders the `vacuums` list in YAML.
    return {
      type: `custom:${CARD_NAME}`,
      vacuums: ids.map((id) => ({
        entity: id,
        name: (hass!.states[id]?.attributes["friendly_name"] as string | undefined) ?? id.replace(/^vacuum\./, ""),
        rooms: [],
        clean_action: { type: "native" },
      })),
    };
  }

  setConfig(config: AnyVacCardConfig): void {
    if (!config.vacuums || !Array.isArray(config.vacuums) || config.vacuums.length === 0) {
      throw new Error("[anyvac-card] 'vacuums' must be a non-empty array");
    }
    this._rawConfig = config;
    this._config = config;
    this._watched = null;
    // A config edit can change which entities a vacuum resolves to (explicit
    // `integration_entity`/`map.entity` overrides, a renamed or reordered
    // vacuum), so every auto-resolved answer keyed on `vac.entity` is suspect —
    // these were previously never cleared anywhere at all (2026-08-08 fix).
    this._intCache.clear();
    this._mapCandCache.clear();
    this._autoCache.clear();
    this._careCache.clear();
    // Room geometry and seats derive from the config as well as from hass, so
    // the hass-identity check in `_memoSync()` alone wouldn't catch a config edit.
    this._roomsMemo.clear();
    this._seatMemo.clear();
    if (!this._initialized) {
      this._initialized = true;
      this._shownSet = this._loadShown();
      this._localRoomSel = this._loadRoomSel();
      this._flipLive = this._loadFlipLive();
      this._spShow = this._loadSpShow();
      this._obsShow = this._loadObsShow();
      this._queueView = this._loadQueueView();
    } else {
      const valid = new Set<number>();
      for (const i of this._shownSet) { if (i < config.vacuums.length) valid.add(i); }
      this._shownSet = valid.size > 0 ? valid : new Set(config.vacuums.map((_, i) => i));
    }
  }

  getCardSize(): number {
    return 6;
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────

  connectedCallback(): void {
    super.connectedCallback();
    this.style.setProperty("--hold-ms", HOLD_DURATION_MS + "ms");
    if (!this._ro && typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(() => this._scheduleMeasure());
      this._ro.observe(this);
    }
    if (!this._onWinResize) {
      this._onWinResize = () => this._scheduleMeasure();
      window.addEventListener("resize", this._onWinResize, { passive: true });
      window.addEventListener("orientationchange", this._onWinResize, { passive: true });
    }
    this._setupPanelViewObserver();
    this._scheduleMeasure();
    this.addEventListener("keydown", this._onHoldKey);
    this.addEventListener("keyup", this._onHoldKey);
    if (!this._liveViewTimer) {
      this._liveViewTimer = window.setInterval(() => this._sendLiveView(), LIVE_VIEW_EVERY_MS);
    }
    if (!this._onVisibility) {
      this._onVisibility = () => { this._sendLiveView(true); if (!document.hidden) this.requestUpdate(); };
      document.addEventListener("visibilitychange", this._onVisibility);
    }
    if (!this._tickTimer) {
      this._tickTimer = window.setInterval(() => {
        // Only re-render (update the clock) when debug progress is on AND a vacuum is
        // mid-clean or paused — otherwise stay idle to avoid needless re-renders.
        if (this._config?.debug_room_progress &&
            (this._config.vacuums ?? []).some((v) => this._isCleaning(v) || this._isPaused(v))) {
          this._now = Date.now();
        }
      }, 1000);
    }
    if (!this._clockTimer) {
      // docs/58 A17: "Done around", ages and waiting minutes are worded from
      // the time of the render, and a home where nothing happens never renders
      // again — a wall tablet showed a finish time hours old. ~14 ms per render.
      this._clockTimer = window.setInterval(() => {
        if (!document.hidden) this.requestUpdate();
      }, CLOCK_EVERY_MS);
    }
  }

  /** Coalesce all width re-measures into one tick (RO + window resize +
   *  orientationchange + edit-mode reparenting, docs/21 §5b). Also re-picks
   *  the layout profile (docs/18) and refines the grid height.
   *
   *  docs/21 §5a: `requestAnimationFrame` never fires on a backgrounded tab
   *  (kiosk/wall-mounted tablets, `browser_mod` popups, a second window) —
   *  confirmed live, not just in theory. Fall back to `setTimeout(fn, 0)`
   *  while `document.hidden`, so a measure scheduled in the background still
   *  actually runs instead of hanging until the tab regains focus. */
  private _scheduleMeasure(): void {
    if (this._measureRaf || this._measureTimer !== null) return;
    const run = (): void => {
      this._measureRaf = 0;
      this._measureTimer = null;
      this._doMeasure();
    };
    if (typeof document !== "undefined" && document.hidden) {
      this._measureTimer = window.setTimeout(run, 0);
    } else {
      this._measureRaf = requestAnimationFrame(run);
    }
  }

  /** docs/21 §5f: pick the layout profile from the card's OWN measured box,
   *  not `window.innerWidth`/`innerHeight`. The card previously used the
   *  full browser viewport for this — correct only when the card happens to
   *  span the whole window. On any dashboard where it doesn't (two cards
   *  side by side, a sections/grid view, a sidebar, split-screen), the
   *  viewport's aspect ratio can disagree with the card's own box, picking
   *  the wrong profile regardless of how correct the profile's own grid math
   *  is. `_cardW` already tracks the real width (ResizeObserver on `this`);
   *  this adds the matching height side. */
  private _doMeasure(): void {
    const rect = this.getBoundingClientRect();
    const w = Math.round(rect.width);
    if (w && Math.abs(w - this._cardW) >= 2) this._cardW = w;
    const lay = this._config?.layout;
    if (lay) {
      const availW = this._cardW || w || window.innerWidth;
      const availH = this._availableHeight(lay, rect);
      const p = pickProfile(lay, availW, availH);
      if (p !== this._profile) this._profile = p;
      this._refineGridHeight();
    }
  }

  /** Available height for profile picking (docs/21 §5f) — mirrors the height
   *  mode `resolveHeightCss`/`_refineGridHeight` already use, just applied
   *  one tick earlier (profile choice happens before the grid root can be
   *  measured on first paint, so it can't read `.avc-grid` yet). `"container"`
   *  = the card's own rendered height (whatever its parent actually gave
   *  it). `"viewport"` (default) and any custom CSS length: window bottom
   *  minus the card's own top — the same technique `_refineGridHeight` uses
   *  for the grid height itself, so profile picking and final sizing agree. */
  private _availableHeight(lay: LayoutConfig, rect: DOMRect): number {
    if ((lay.height ?? "viewport") === "container") {
      return rect.height > 1 ? Math.round(rect.height) : window.innerHeight;
    }
    const top = rect.top;
    if (top >= 0 && top < window.innerHeight) {
      return Math.max(1, Math.round(window.innerHeight - top - this._editBarHeight()));
    }
    return window.innerHeight;
  }

  /** docs/21 §5b follow-up (2026-07-17, ported from a sibling project's
   *  battle-tested fix — room-overlay-card v5.0): HA's edit-mode "Move /
   *  Edit / Delete" actions bar renders as a REAL sibling inside
   *  `hui-card-options`' OWN shadow root — a separate shadow tree from both
   *  the card's own and `hui-panel-view`'s, and NOT an overlay. A card
   *  pinned to the full viewport height without reserving room for it gets
   *  its content pushed under/behind that bar. Measure the bar's REAL
   *  rendered height (never hardcoded — it isn't a constant across HA
   *  versions/themes) so callers can subtract exactly that much. Internal
   *  HA DOM, best-effort: any miss just returns 0 (today's behavior). */
  private _editBarHeight(): number {
    try {
      const opts = this._findCardOptionsAncestor();
      if (!opts?.shadowRoot) return 0;
      const bar = opts.shadowRoot.querySelector(".card-actions") as HTMLElement | null;
      if (!bar) return 0;
      const br = bar.getBoundingClientRect();
      if (!(br.height > 0)) return 0;
      const bcs = getComputedStyle(bar);
      return Math.ceil(br.height + (parseFloat(bcs.marginTop) || 0) + (parseFloat(bcs.marginBottom) || 0));
    } catch {
      return 0;
    }
  }

  /** docs/21 §5b, widened 2026-07-17: find the nearest `hui-panel-view` OR
   *  `hui-view` ancestor across shadow root boundaries (HA nests the card
   *  several shadow roots deep). Watching both, not just `hui-panel-view`,
   *  is a lesson learned the hard way in a sibling project — which HA
   *  dashboard/view type resolves to which tag varies, and a card that only
   *  ever checks one can silently never find its ancestor. Internal HA DOM,
   *  not public API — callers must degrade loudly (§5c), not assume it's
   *  always found. */
  private _findPanelViewAncestor(): Element | null {
    let node: Node | null = this.parentElement ?? (this.getRootNode() as ShadowRoot).host ?? null;
    let hops = 0;
    while (node && hops++ < 20) {
      if (node instanceof Element && (node.tagName === "HUI-PANEL-VIEW" || node.tagName === "HUI-VIEW")) return node;
      const el = node as Element;
      node = el.parentElement ?? (el.getRootNode() as ShadowRoot)?.host ?? null;
    }
    return null;
  }

  /** Nearest `hui-card-options` ancestor, if the card is currently wrapped
   *  in one (edit mode). Its actions bar lives in ITS OWN shadow root — a
   *  separate tree from `hui-panel-view`'s — so it needs to be watched
   *  (and re-found) independently; see `_setupPanelViewObserver`. */
  private _findCardOptionsAncestor(): Element | null {
    let node: Node | null = this.parentElement ?? (this.getRootNode() as ShadowRoot).host ?? null;
    let hops = 0;
    while (node && hops++ < 12) {
      if (node instanceof Element && node.tagName === "HUI-CARD-OPTIONS") return node;
      const el = node as Element;
      node = el.parentElement ?? (el.getRootNode() as ShadowRoot)?.host ?? null;
    }
    return null;
  }

  /** docs/21 §5b: HA reparents the card into `hui-card-options` on edit-mode
   *  toggle without firing any event, and the host's own box doesn't always
   *  change size when it happens — `ResizeObserver(this)` can miss it. Watch
   *  the nearest panel-view ancestor (and its shadow root, if any) for DOM
   *  mutations and force a remeasure on any change. `_scheduleMeasure` is
   *  itself coalesced, so an extra call here is cheap.
   *
   *  2026-07-17: also (re-)adopt `hui-card-options`' own shadow root on every
   *  mutation — its actions bar (whose height `_editBarHeight` reserves) is
   *  a separate shadow tree that can appear/change after the wrapper itself
   *  shows up, and re-observing an already-observed target is a cheap
   *  no-op, so this is safe to do unconditionally rather than only once. */
  private _setupPanelViewObserver(): void {
    if (typeof MutationObserver === "undefined") return;
    // docs/21 §5b third follow-up: re-verify liveness on every call instead of
    // early-returning forever once `_panelViewMo` is non-null — a stale
    // watched node is otherwise indistinguishable from a healthy one until an
    // edit-mode mutation silently fails to reach it.
    if (this._panelViewMo && this._panelViewNode?.isConnected) return;
    if (this._panelViewMo) {
      this._panelViewMo.disconnect();
      this._panelViewMo = null;
      this._panelViewNode = null;
    }
    const panelView = this._findPanelViewAncestor();
    if (!panelView) {
      if (!this._panelViewWarned) {
        this._panelViewWarned = true;
        try {
          console.warn(
            "[anyvac-card] hui-panel-view/hui-view ancestor not found (HA internal DOM may " +
            "have changed) — edit-mode layout refresh via MutationObserver is disabled; " +
            "resize-based refresh still works."
          );
        } catch { /* noop */ }
      }
      return;
    }
    const mo = new MutationObserver(() => {
      this._scheduleMeasure();
      this._watchEditBar();
      const opts = this._findCardOptionsAncestor();
      if (opts?.shadowRoot) {
        try { mo.observe(opts.shadowRoot, { childList: true, subtree: true }); } catch { /* noop */ }
      }
    });
    try { mo.observe(panelView, { childList: true, subtree: true }); } catch { /* noop */ }
    if (panelView.shadowRoot) {
      try { mo.observe(panelView.shadowRoot, { childList: true, subtree: true }); } catch { /* noop */ }
    }
    const initialOpts = this._findCardOptionsAncestor();
    if (initialOpts?.shadowRoot) {
      try { mo.observe(initialOpts.shadowRoot, { childList: true, subtree: true }); } catch { /* noop */ }
    }
    this._panelViewMo = mo;
    this._panelViewNode = panelView;
    this._watchEditBar();
  }

  /** docs/21 §5b third follow-up (2026-07-17, ported from room-overlay-card
   *  v5.0 + confirmed live, 2026-07-17, on the user's real dashboard): two
   *  separate races around the edit-mode actions bar, not one.
   *
   *  (1) `hui-card-options` itself can appear in the DOM BEFORE it has been
   *  upgraded to a custom element — its `shadowRoot` reads `null` for a beat
   *  even though the wrapper node already exists. Confirmed live: instrumented
   *  the real dashboard and captured `hui-card-options appeared, shadowRoot=
   *  false` at the moment of the reparenting mutation. `_setupPanelViewObserver`
   *  already re-checks on every mutation, but this dedicated one-shot watcher
   *  is what specifically waits for the shadow root (and then the bar inside
   *  it) to actually exist.
   *
   *  (2) Once `.card-actions` exists, HA animates its height in — it does NOT
   *  just appear at full size. Confirmed live: the bar's own settled height
   *  was 64.8px, but the grid only ever reserved 54px and stayed there
   *  indefinitely (no further remeasure was ever triggered, since nothing
   *  else on the card changed state) — a single remeasure right after the bar
   *  *appears* races the transition and can permanently under-reserve. Fixed
   *  by watching the bar's own box with a `ResizeObserver` once found: it
   *  fires on every frame of the height transition, so whichever remeasure
   *  runs last after the transition settles gets the real height — no fixed
   *  delay, no guessing at a transition duration. */
  private _watchEditBar(): void {
    if (this._barMo) { this._barMo.disconnect(); this._barMo = null; }
    const opts = this._findCardOptionsAncestor();
    if (!opts?.shadowRoot) return;
    const existing = opts.shadowRoot.querySelector(".card-actions") as HTMLElement | null;
    if (existing) { this._observeEditBar(existing); return; }
    const root = opts.shadowRoot;
    const mo = new MutationObserver(() => {
      const bar = root.querySelector(".card-actions") as HTMLElement | null;
      if (bar) {
        mo.disconnect();
        this._barMo = null;
        this._observeEditBar(bar);
      }
    });
    try { mo.observe(root, { childList: true, subtree: true }); } catch { return; }
    this._barMo = mo;
  }

  /** Remeasure now, and keep remeasuring on every box change of the actions
   *  bar itself until it's disconnected (edit-mode exit, or the card itself
   *  disconnects) — see `_watchEditBar`'s doc comment for why a one-shot
   *  measurement isn't enough. */
  private _observeEditBar(bar: HTMLElement): void {
    this._scheduleMeasure();
    if (typeof ResizeObserver === "undefined") return;
    if (this._editBarRo) { this._editBarRo.disconnect(); this._editBarRo = null; }
    const ro = new ResizeObserver(() => this._scheduleMeasure());
    try { ro.observe(bar); } catch { return; }
    this._editBarRo = ro;
  }

  /** Measured refinement of the grid height: innerHeight − rootTop beats the raw
   *  `calc(100svh − header)` when the root is offset (padding, safe-area). Applied
   *  directly to the element on top of `gridRootStyles()`'s declarative fallback
   *  (see that function's doc comment re: the 0.59.0 mobile-crash revert — this
   *  layered approach, not sole JS ownership, is the confirmed-stable one).
   *  2026-07-17: also reserves room for the edit-mode actions bar (`_editBarHeight`)
   *  so entering edit mode doesn't push it under/behind the pinned-height grid. */
  private _refineGridHeight(): void {
    const lay = this._config?.layout;
    if (!lay) return;
    const root = this.renderRoot?.querySelector<HTMLElement>(".avc-grid");
    if (!root) return;
    if ((lay.height ?? "viewport") === "viewport") {
      const top = root.getBoundingClientRect().top;
      if (top >= 0 && top < window.innerHeight) {
        const h = Math.round(window.innerHeight - top - this._editBarHeight());
        if (h > 120) root.style.height = h + "px";
      }
    }
    // Measure the map region for the exact rotated-map fit (docs/18 §7). Guarded
    // by a ±2 px threshold so the update→measure cycle settles instead of looping.
    const reg = this.renderRoot?.querySelector<HTMLElement>(".avc-region--map");
    if (reg) {
      const w = Math.round(reg.clientWidth);
      const h2 = Math.round(reg.clientHeight);
      if (w && Math.abs(w - this._mapRegW) >= 2) this._mapRegW = w;
      if (h2 && Math.abs(h2 - this._mapRegH) >= 2) this._mapRegH = h2;
    }
    // docs/25 §7c: measure the combined map+dock box (root minus the START
    // row) for the split-vs-stack topology decision — independent of which
    // topology is currently rendered, so it stays correct across the switch.
    if (this._profile === "portrait") {
      const startEl = this.renderRoot?.querySelector<HTMLElement>(".avc-region--start");
      const heroEl = this.renderRoot?.querySelector<HTMLElement>(".avc-region--hero");
      const gapPx = parseFloat(getComputedStyle(root).rowGap || getComputedStyle(root).gap || "0") || 0;
      const startH = startEl ? Math.round(startEl.getBoundingClientRect().height) : 0;
      // docs/44 F3: the hero row sits above map+dock in both topologies, so it
      // comes off the box the same way the START row does.
      const heroH = heroEl ? Math.round(heroEl.getBoundingClientRect().height) : 0;
      this._gridGapPx = gapPx;
      const aw = Math.round(root.clientWidth);
      const ah = Math.round(root.clientHeight - startH - (startH ? gapPx : 0) - heroH - (heroH ? gapPx : 0));
      if (aw && Math.abs(aw - this._mapAvailW) >= 2) this._mapAvailW = aw;
      if (ah > 0 && Math.abs(ah - this._mapAvailH) >= 2) this._mapAvailH = ah;
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener("keydown", this._onHoldKey);
    this.removeEventListener("keyup", this._onHoldKey);
    this._holdKey = null;
    this._cancelHold();
    if (this._measureRaf) { cancelAnimationFrame(this._measureRaf); this._measureRaf = 0; }
    if (this._measureTimer !== null) { clearTimeout(this._measureTimer); this._measureTimer = null; }
    if (this._settleTimer !== null) { clearTimeout(this._settleTimer); this._settleTimer = null; }
    if (this._tickTimer) { clearInterval(this._tickTimer); this._tickTimer = null; }
    if (this._clockTimer) { clearInterval(this._clockTimer); this._clockTimer = null; }
    if (this._planRetry !== null) { clearTimeout(this._planRetry); this._planRetry = null; }
    if (this._liveViewTimer) { clearInterval(this._liveViewTimer); this._liveViewTimer = null; }
    if (this._onVisibility) {
      document.removeEventListener("visibilitychange", this._onVisibility);
      this._onVisibility = null;
    }
    this._liveViewAt = 0; // a reconnect announces itself again at once
    if (this._onWinResize) {
      window.removeEventListener("resize", this._onWinResize);
      window.removeEventListener("orientationchange", this._onWinResize);
      this._onWinResize = null;
    }
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    // _panelViewWarned is intentionally NOT reset here — if the panel-view
    // ancestor lookup already failed once, a reconnect (HA can disconnect +
    // reconnect the card) shouldn't spam a second identical warning.
    if (this._panelViewMo) { this._panelViewMo.disconnect(); this._panelViewMo = null; }
    this._panelViewNode = null;
    if (this._barMo) { this._barMo.disconnect(); this._barMo = null; }
    if (this._editBarRo) { this._editBarRo.disconnect(); this._editBarRo = null; }
    // docs/41 §4.1: the portal lives on `document.body`, outside this
    // element's own DOM subtree — Lit/the browser will never garbage-collect
    // or detach it on their own just because the card itself disconnects
    // (HA can disconnect/reconnect a card, e.g. a dashboard tab switch).
    unmountVisualEditor(this._alignHost);
    this._alignHost = null;
  }

  protected firstUpdated(): void {
    // Seed the width immediately; the ResizeObserver may not fire before the
    // first paint (and never fires if the host has no layout box yet).
    const w = Math.round(this.getBoundingClientRect().width);
    if (w) this._cardW = w;
    this._scheduleMeasure();
  }

  /** docs/41 §4.1/§4.3 — ALSO mounts/unmounts the Align-mode portal as
   *  `_alignSession` opens/closes, and (whenever the portal is mounted)
   *  Lit-`render()`s the overlay's template straight into its shadow root —
   *  folded into this method (rather than a second `updated()` override,
   *  which Lit/TS won't allow two of anyway) since it belongs in the same
   *  "runs after every render" spot as everything else here. This is the
   *  ONE place that template is ever rendered — the portal has no reactive
   *  lifecycle of its own ("portal je jen hostitel + styly"). Adopted
   *  stylesheets are read off the class once, at mount time — the card's
   *  OWN `static styles` (docs/14 rule 1: one stylesheet, not a forked copy
   *  for the portal). */
  protected updated(): void {
    this._runMarkerGlides();
    this._sendLiveView();
    this._migrateToIntegration();
    if (this._alignSession && !this._alignHost) {
      const raw = (this.constructor as typeof AnyVacCard).elementStyles;
      const sheets: CSSStyleSheet[] = [];
      for (const r of raw) {
        const sheet = r instanceof CSSStyleSheet ? r : r.styleSheet;
        if (sheet) sheets.push(sheet);
      }
      this._alignHost = mountVisualEditor(sheets, this);
    } else if (!this._alignSession && this._alignHost) {
      unmountVisualEditor(this._alignHost);
      this._alignHost = null;
    }
    if (this._alignHost?.shadowRoot) {
      render(this._renderVisualEditor(), this._alignHost.shadowRoot);
    }
    // docs/25 §10 field-caught (2026-07-25): clear a reset spinner as soon as
    // the watched sensor/button it's keyed on actually moves past the press
    // time — the 40s timeout in the reset click handler is only the hard
    // fallback for an offline vacuum whose poll never lands. Cheap (a
    // handful of entries at most) so it runs on every render unconditionally
    // rather than gating on `changed.has("hass")` — this override doesn't
    // currently take a `PropertyValues` param and adding one just for this
    // check isn't worth it.
    if (this._careResetPending.size) {
      let next: Map<string, number> | null = null;
      for (const [key, pressedAt] of this._careResetPending) {
        const st = this.hass?.states[key];
        const changedMs = st ? Date.parse(st.last_changed) : NaN;
        if (Number.isFinite(changedMs) && changedMs > pressedAt) {
          if (!next) next = new Map(this._careResetPending);
          next.delete(key);
        }
      }
      if (next) this._careResetPending = next;
    }
    // Grid mode: re-apply the measured height after every render (the declarative
    // svh calc stays as the pre-measure fallback).
    this._refineGridHeight();
    this._refineGridColumns();
    // docs/21 §5b: re-attempt the panel-view observer hookup on every render,
    // not just connectedCallback — HA can disconnect/reconnect the card, and
    // the ancestor may not have been in the tree yet on the very first
    // connectedCallback. docs/21 §5b third follow-up: no longer gated on
    // `!this._panelViewMo` — the call itself now re-verifies liveness (a
    // stale watched node needs the exact same re-hookup as never having
    // found one), so this must run every render, not just until first set.
    this._setupPanelViewObserver();
    // docs/21 §5b follow-up: one 250ms late-settling remeasure, see
    // `_settleTimer`'s doc comment. Cleared + rescheduled every render.
    if (this._settleTimer !== null) clearTimeout(this._settleTimer);
    this._settleTimer = window.setTimeout(() => {
      this._settleTimer = null;
      this._scheduleMeasure();
    }, 250);
  }

  /** Portrait only (docs/19 follow-up): the map is height-fit
   *  (`_renderResponsive`), which usually leaves it narrower than the fixed
   *  72% column — override the actual column split so `dock` picks up
   *  whatever `map` doesn't need, instead of that width sitting empty. A CSS
   *  "auto" track can't do this on its own: the fitted width lives on an
   *  absolutely-positioned inner div specifically so it doesn't feed back
   *  into layout, which also means it carries no intrinsic-size signal for
   *  track auto-sizing — so the split is measured and applied directly, same
   *  as `_refineGridHeight` does for the root height.
   *
   *  History (2026-07-16, all same day): tried capping `dock` to its own
   *  content width (first via live `width:max-content`, then via a detached
   *  clone measurement) because a flat `1fr` handed it every px the map's
   *  fit didn't need. Neither showed any visible effect in the field, which
   *  led to a theory that Lit's `styleMap` (which also lists
   *  `gridTemplateColumns` in `gridRootStyles()`) was re-applying the
   *  static declarative value over this function's override on every
   *  render — so `gridTemplateColumns`/`height` were pulled out of
   *  `gridRootStyles()` entirely to make this function+`_refineGridHeight`
   *  the sole owners. That "fix" (0.59.0) is what crashed the HA mobile
   *  companion app (user-confirmed bisection: 0.55.0–0.58.0 fine, 0.59.0
   *  first to crash) — reverted back to layering on top of the declarative
   *  value (see `gridRootStyles()`'s doc comment), and the dock-content-cap
   *  measurement is dropped too (parked, not reproduced as the crash cause
   *  but not worth the added DOM-clone risk while re-verifying). Net effect
   *  right now: same simple map-only fit as 0.56.0 (`mapW = rW`, `dock`
   *  stays `1fr`) — the sidebar-overshoot cosmetic issue is back, on
   *  purpose, in exchange for confirmed mobile stability. */
  /** 2026-07-16 addendum: dropped the idea of auto-shrinking `dock` to its
   *  own "natural" content width entirely — `.dock-row` uses `flex-wrap:
   *  wrap` in portrait (deliberately, so long room names/badges reflow
   *  instead of overflowing), which means it doesn't HAVE a fixed natural
   *  width the way non-wrapping content would: any max-content-style
   *  measurement returns the *unwrapped* single-line size, which is often
   *  wider than the space actually available, i.e. never smaller than
   *  what's already allocated — that's almost certainly why every earlier
   *  attempt measured "no room to spare" and left the split unchanged, not
   *  a bug in the measurement itself. There's no single objectively-right
   *  split to compute here; it's a visual trade-off. So: respect an
   *  explicit `layout.portrait.columns` in the user's own config as a
   *  manual override (skip the dynamic fit entirely, let the declarative
   *  value stand) — that's the fast, safe way to actually tune this to
   *  taste, instead of chasing an auto-computed number that doesn't really
   *  exist for wrapping content. */
  private _refineGridColumns(): void {
    if (this._profile !== "portrait" || !this._lastPortraitFitW) return;
    if (this._config.layout?.portrait?.columns?.length) return;
    // Stack topology has a single 100%-width column — no split to refine.
    if (this._stackTopology) return;
    const root = this.renderRoot?.querySelector<HTMLElement>(".avc-grid");
    if (!root) return;
    const total = root.clientWidth;
    const gapPx = parseFloat(getComputedStyle(root).columnGap || "0") || 0;
    const avail = total - gapPx;
    let mapW = Math.round(this._lastPortraitFitW);
    if (avail > 0) mapW = Math.min(mapW, avail);
    // docs/44 F3: never squeeze the rail below its usable minimum. The map
    // region then simply measures narrower and `_renderResponsive` fits the
    // floorplan into that (contain), so the two settle on the same width.
    if (this._isRail() && avail > RAIL_MIN_PX * 2) mapW = Math.min(mapW, avail - RAIL_MIN_PX);
    const want = Math.round(mapW) + "px 1fr";
    if (root.style.gridTemplateColumns !== want) root.style.gridTemplateColumns = want;
  }

  /**
   * Re-render only when a relevant entity changed — the hass object is
   * replaced on every state change anywhere in HA.
   */
  protected shouldUpdate(changed: PropertyValues): boolean {
    // docs/41 §4.6: must run before `_watchedEntities()`/`_roomsFor()` below
    // (and on every path through this method, including the early-return
    // ones) — those already run INSIDE `shouldUpdate`, before `willUpdate`
    // ever would, per `_memoSync`'s own doc comment; `_config` has to carry
    // any backend floorplan_seats override by the time they read it, or a
    // probe-only pass (no full render) would see stale room/seat geometry.
    this._syncEffectiveConfig();
    if (!changed.has("hass") || changed.size > 1) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old || !this._config) return true;
    for (const id of this._watchedEntities()) {
      if (old.states[id] !== this.hass.states[id]) return true;
    }
    return false;
  }

  /** docs/41 §4.6 — applies the backend's per-floorplan Align-mode overrides
   *  on top of `_rawConfig` (precedence: override > config manual > auto).
   *  Pulled from whichever vacuum's integration sensor happens to carry it
   *  first — `floorplan_seats` is coordinator-scoped/shared, so every
   *  vacuum on the same coordinator publishes the identical dict (docs/41
   *  §4.6, same precedent as `view_layers`/`room_pins`). Re-run on every
   *  hass update (cheap: `applyFloorplanSeats` is a pure function that
   *  returns the SAME object when nothing applies) but only actually swaps
   *  `_config` — and clears the memos that are keyed on its identity — when
   *  the merged JSON genuinely differs, so an unrelated hass update (no
   *  floorplan_seats change at all) never forces every `_config`-keyed memo
   *  to be seen as invalidated by callers comparing by reference. */
  private _syncEffectiveConfig(): void {
    // `hass` can still be unset the very first time this runs (setConfig()
    // alone already triggers an update cycle, possibly before HA has handed
    // the card its first `hass`) — every reader below assumes it exists.
    if (!this._rawConfig || !this.hass) return;
    const seats = this._floorplanSeatsRaw();
    // `applyFloorplanSeats` is typed against `seatedit.ts`'s dependency-free
    // structural shapes (SeatEditConfigLike/SeatEditVacuumLike, deliberately
    // NOT importing the real card types — see that module's own doc
    // comment), which carry an open index signature the real, closed
    // `AnyVacCardConfig`/`ImageBaseConfig` interfaces don't — structurally
    // compatible at runtime (every field it actually reads exists), not
    // nominally, hence the cast through `unknown` here rather than loosening
    // the shared module's own types.
    const next = applyFloorplanSeats(this._rawConfig as unknown as SeatEditConfigLike, seats) as unknown as AnyVacCardConfig;
    if (next === this._config) return;
    if (JSON.stringify(next) === JSON.stringify(this._config)) return;
    this._config = next;
    this._roomsMemo.clear();
    this._seatMemo.clear();
  }

  /** The raw, un-merged `floorplan_seats` dict as published by whichever
   *  vacuum's integration sensor carries it (coordinator-scoped, identical
   *  across every vacuum on the same coordinator — see `_syncEffectiveConfig`'s
   *  own doc comment). Split out as its own method (rather than inlined only
   *  there) so `_roomsSave()`'s merged-mode branch can also read the current
   *  raw `image_base` override to resend it (docs/41 §4.6 / docs/42 §4.4's
   *  "no sentinel" contract — omitting `image_base` on save would clear it). */
  private _floorplanSeatsRaw(): FloorplanSeats | undefined {
    for (const vac of this._rawConfig?.vacuums ?? []) {
      const at = this._intAttrs(vac);
      const fs = at?.floorplan_seats as FloorplanSeats | undefined;
      if (fs) return fs;
    }
    return undefined;
  }

  private _watchedEntities(): Set<string> {
    // Before the early return, not after: `_registry()` is what drops `_watched`
    // when the entity registry changes, and every other caller of it sits behind
    // this cache — so without this line a registry change (integration reload,
    // a vacuum gaining its AnyVac sensor) would not reach the watched set until
    // some unrelated render happened to run first.
    this._registry();
    if (this._watched) return this._watched;
    const s = new Set<string>();
    for (const vac of this._config?.vacuums ?? []) {
      for (const id of [vac.entity, vac.status_entity, vac.battery_entity,
        vac.last_clean_entity, vac.progress_entity, vac.current_room_entity,
        vac.error_entity, this._mapEntityFor(vac), this._intEntity(vac),
        ...Object.values(this._autoEntities(vac))]) {
        if (id) s.add(id);
      }
      for (const r of this._roomsFor(vac)) {
        if (r.last_clean_entity) s.add(r.last_clean_entity);
        if (r.clean_time_entity) s.add(r.clean_time_entity);
      }
      // docs/25 §10 field-caught (2026-07-25): the dock sheet's care rows
      // (`_careItems`) are auto-discovered from the official `roborock`
      // integration's OWN entities and were never added here — pressing a
      // reset button DID work (live-verified: the underlying sensor updates
      // within one ~30s roborock poll cycle) but the card only re-renders on
      // a watched-entity change (`shouldUpdate` above), so the refreshed %
      // silently sat in `hass.states` until some UNRELATED watched entity
      // (battery tick, status change, ...) happened to trigger a render —
      // which read as "reset doesn't work". Care items aren't computed yet
      // this early in some code paths (entity registry may still be
      // loading), so this reads `_careItems` defensively — it already
      // no-ops safely without a loaded registry.
      for (const row of this._careItems(vac)) {
        if (row.entity) s.add(row.entity);
        if (row.reset) s.add(row.reset);
        if (row.binary) s.add(row.binary);
      }
    }
    for (const ga of this._config?.global_actions ?? []) {
      for (const e of ga.watch_entities ?? []) if (e) s.add(e);
    }
    // Don't freeze the list before the entity registry is loaded — the auto-resolved
    // sibling sensors (status/battery/room/error) would otherwise never be watched.
    if ((this.hass as any)?.entities) this._watched = s;
    return s;
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  /** Resolves a VacuumColor (or GlobalAction colour) to a CSS colour string.
   *  The three legacy preset names go through COLOR_HEX unchanged; anything
   *  else (a custom hex the user picked) passes straight through. */
  private _resolveColor(raw: string | undefined, fallback: string): string {
    const c = raw ?? fallback;
    return COLOR_HEX[c] ?? c;
  }

  /** Resolves the translucent background wash for a colour. Legacy presets
   *  keep their exact, independently-tuned COLOR_BG/COLOR_BG_ACTIVE values
   *  (unchanged look for existing configs); a custom hex is tinted on the
   *  fly via hexToRgba so any colour gets a matching wash. */
  private _resolveBg(raw: string | undefined, fallback: string, active: boolean): string {
    const c = raw ?? fallback;
    const table = active ? COLOR_BG_ACTIVE : COLOR_BG;
    return table[c] ?? hexToRgba(this._resolveColor(raw, fallback), active ? 0.3 : 0.18);
  }

  /** Position of `vac` within the configured vacuums array, used to pick its
   *  default palette colour when `color` isn't explicitly set. Matched by
   *  entity id rather than object identity, since that's the only stable key
   *  across any future re-derivation of the vacuum list. */
  private _vacIndex(vac: VacuumConfig): number {
    const i = this._config?.vacuums?.findIndex((v) => v.entity === vac.entity) ?? -1;
    return i < 0 ? 0 : i;
  }

  /** Default accent colour for a vacuum with no explicit `color` — cycles
   *  through DEFAULT_VACUUM_PALETTE by array position, so every vacuum in a
   *  fresh multi-vacuum config is visually distinct instead of all defaulting
   *  to the same green (field report 2026-07-31). */
  private _defaultColor(vac: VacuumConfig): string {
    return DEFAULT_VACUUM_PALETTE[this._vacIndex(vac) % DEFAULT_VACUUM_PALETTE.length];
  }

  private _color(vac: VacuumConfig): string {
    return this._resolveColor(vac.color, this._defaultColor(vac));
  }

  private _colorBg(vac: VacuumConfig): string {
    return this._resolveBg(vac.color, this._defaultColor(vac), false);
  }

  private _colorBgActive(vac: VacuumConfig): string {
    return this._resolveBg(vac.color, this._defaultColor(vac), true);
  }

  /** Single access point for the entity registry, which every auto-resolver below
   *  derives its cached answer from — and the one place those caches are dropped.
   *
   *  HA replaces `hass.entities` only when the entity registry actually changes
   *  (it is not rebuilt on ordinary state updates, unlike `hass` itself), so a
   *  reference comparison is a precise, cheap invalidation signal: it fires on an
   *  integration load/reload/rename and essentially never otherwise. Before this,
   *  `_intCache`/`_mapCandCache`/`_autoCache`/`_careCache` were populated once and
   *  never cleared — not even in `setConfig()` — so anything resolved while the
   *  registry was still filling in (e.g. reloading the anyvac integration with the
   *  dashboard open) stayed wrong until a full page reload. Worst case, if some HA
   *  version did replace the object more eagerly, the cost is a registry rescan
   *  per render — which is what `editor.ts` already does unconditionally today. */
  private _regRef: unknown;
  private _registry(): Record<string, any> | undefined {
    const reg = (this.hass as any)?.entities as Record<string, any> | undefined;
    if (reg !== this._regRef) {
      this._regRef = reg;
      this._intCache.clear();
      this._mapCandCache.clear();
      this._autoCache.clear();
      this._careCache.clear();
      this._watched = null;
    }
    return reg;
  }

  /** Integration sensor for a vacuum: explicit config, else auto-resolved from the
   *  entity registry — the AnyVac map sensor sits on the SAME device as the vacuum
   *  entity (platform "anyvac"), so no manual plumbing is needed (docs/14 Fáze 3). */
  private _intCache = new Map<string, string | undefined>();
  private _intEntity(vac: VacuumConfig): string | undefined {
    if (vac.integration_entity) return vac.integration_entity;
    const reg = this._registry();
    if (!reg || !vac.entity) return undefined;
    if (this._intCache.has(vac.entity)) return this._intCache.get(vac.entity);
    const dev = reg[vac.entity]?.device_id;
    const found = dev
      ? Object.keys(reg).find(
          (id) => reg[id]?.device_id === dev && reg[id]?.platform === "anyvac" && id.startsWith("sensor.")
        )
      : undefined;
    this._intCache.set(vac.entity, found);
    return found;
  }

  /** The vacuum's rendered-map `image.*` entity: explicit config, else auto-resolved
   *  from the entity registry (2026-07-30 onboarding audit, docs/30 §2.1) — this was
   *  previously the one config field with no auto-resolve at all, unlike
   *  `integration_entity`/`_autoEntities` above, so a fresh install showed no map
   *  whatsoever until the user hunted down the right entity by hand.
   *  No `translation_key` to match on here (live-verified: the official `roborock`
   *  integration's map image entities carry none — confirmed empty on a real
   *  registry, 2026-07-30) and a multi-map vacuum can have ONE image entity PER
   *  SAVED FLOOR (e.g. `image.kitchen_map_0` / `image.kitchen_map_2`), so picking
   *  "the only image.* on this device" isn't safe in general. Instead: prefer
   *  whichever candidate is actually live (state isn't unavailable/unknown AND has
   *  `entity_picture` — the same liveness signal `_mapUrl` already reads) since the
   *  Roborock integration only backs the CURRENTLY selected map's image entity with
   *  a live state; the rest sit at "unavailable" (live-verified: a 2-map vacuum's
   *  inactive map entity has no `entity_picture` attribute at all). Falls back to
   *  "the only candidate, whatever its state" when there's exactly one — covers a
   *  freshly added vacuum whose first poll hasn't landed yet. Ambiguous cases (0 or
   *  2+ simultaneously-live candidates) fall through to undefined — same as today,
   *  the user picks manually. */
  /** Only the REGISTRY-derived half is cached (2026-08-08 fix): the candidate
   *  list per vacuum is stable and expensive (a scan of every entity), while
   *  liveness is volatile and cheap (a couple of state lookups), so they must
   *  not share a cache entry. Caching the finished answer meant a vacuum with
   *  2+ saved maps — exactly the S6 case this resolver was written for — that
   *  was first asked before the Roborock integration's first poll saw
   *  `live.length === 0`, fell through to `undefined`, and cached THAT
   *  permanently: no map at all until the page was reloaded. */
  private _mapCandCache = new Map<string, string[]>();
  private _mapEntityFor(vac: VacuumConfig): string | undefined {
    if (vac.map?.entity) return vac.map.entity;
    // Integration ≥ 1.62.1 names the image entity of the robot's CURRENT map.
    // Roborock makes one per saved floor and keeps every one of them "live"
    // (same picture timestamp) — an S7 MaxV with two maps had no map at all
    // here, so Pin & Go, zones and service points could not place a point.
    const cur = this._intAttrs(vac)?.map_entity;
    if (typeof cur === "string" && this.hass.states[cur]) return cur;
    const reg = this._registry();
    if (!reg || !vac.entity) return undefined;
    let candidates = this._mapCandCache.get(vac.entity);
    if (!candidates) {
      const dev = reg[vac.entity]?.device_id;
      if (!dev) return undefined;  // registry not ready for this vacuum yet — don't cache
      candidates = Object.keys(reg).filter(
        (id) => reg[id]?.device_id === dev && id.startsWith("image.")
      );
      this._mapCandCache.set(vac.entity, candidates);
    }
    if (candidates.length === 1) return candidates[0];  // unambiguous, liveness irrelevant
    const live = candidates.filter((id) => {
      const st = this.hass.states[id];
      return !!st && st.state !== "unavailable" && st.state !== "unknown" && !!st.attributes["entity_picture"];
    });
    return live.length === 1 ? live[0] : undefined;
  }

  /** docs/51 §2.6 — the robot's reach mask image (served by the integration's
   *  `image` entity, on the robot's own map canvas, so it stacks on the map with
   *  the same seat). Undefined until the integration has recorded at least one
   *  room that still matches the robot's map. */
  private _reachUrl(vac: VacuumConfig): string | undefined {
    const r = this._intAttrs(vac)?.reach as { entity_id?: string; updated?: string; rooms?: Record<string, { stale?: boolean }> } | undefined;
    if (!r?.entity_id || !r.updated || !Object.values(r.rooms ?? {}).some((x) => !x?.stale)) return undefined;
    const pic = this.hass?.states?.[r.entity_id]?.attributes?.entity_picture as string | undefined;
    return pic ? (this.hass.hassUrl ? this.hass.hassUrl(pic) : pic) : undefined;
  }

  /** Same mask on the robot's home-frame canvas (integration ≥ 1.57.0). */
  private _reachHomeUrl(vac: VacuumConfig): string | undefined {
    const r = this._intAttrs(vac)?.reach as { home_entity_id?: string; home_ready?: boolean; rooms?: Record<string, { stale?: boolean }> } | undefined;
    if (!r?.home_entity_id || !r.home_ready || !Object.values(r.rooms ?? {}).some((x) => !x?.stale)) return undefined;
    const pic = this.hass?.states?.[r.home_entity_id]?.attributes?.entity_picture as string | undefined;
    return pic ? (this.hass.hassUrl ? this.hass.hassUrl(pic) : pic) : undefined;
  }

  /** docs/51 §2.6 — one vacuum's reach mask placed the way that vacuum is
   *  rendered on the floorplan: through the home frame's identity crop
   *  (cesta A), through the drawing's home-frame fit (cesta B), or — the
   *  ordinary case — with the vacuum's seat, like its map image. `wrapW`/
   *  `wrapH` are the scene's px size (only the cesta-B matrix needs them). */
  private _renderReachImg(vac: VacuumConfig, seat: SeatParams, wrapW: number, wrapH: number, cls: string, opacity?: number) {
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const crop = this._homeFrameCropFor(vac);
    const fitted = crop ? null : this._homeAnchorFitFor(vac, ar);
    const op = opacity !== undefined ? { opacity: String(opacity) } : {};
    if (crop || fitted) {
      const url = this._reachHomeUrl(vac);
      const hf = this._intAttrs(vac)?.home_frame as { width_px?: number; height_px?: number } | undefined;
      const W = fitted ? fitted.dims.NW : hf?.width_px ?? 0;
      const H = fitted ? fitted.dims.NH : hf?.height_px ?? 0;
      if (!url || !(W > 0) || !(H > 0)) return nothing;
      if (crop) {
        const cw = crop.x1 - crop.x0, ch = crop.y1 - crop.y0;
        if (!(cw > 0) || !(ch > 0)) return nothing;
        return html`<img class="reach-home-img ${cls}" src=${url} alt="" style=${styleMap({
          ...op, position: "absolute", left: (-crop.x0 / cw) * 100 + "%", top: (-crop.y0 / ch) * 100 + "%",
          width: (W / cw) * 100 + "%", height: (H / ch) * 100 + "%", maxWidth: "none",
        })} />`;
      }
      const f = fitted!;
      const P = (x: number, y: number) => {
        const q = projectHomePxThroughFit({ x, y }, f.dims, f.fit, ar);
        return { x: (q.x / 100) * wrapW, y: (q.y / 100) * wrapH };
      };
      const o = P(0, 0), ex = P(W, 0), ey = P(0, H);
      const m = [(ex.x - o.x) / W, (ex.y - o.y) / W, (ey.x - o.x) / H, (ey.y - o.y) / H, o.x, o.y];
      return html`<img class="reach-home-img ${cls}" src=${url} alt="" style=${styleMap({
        ...op, position: "absolute", left: "0", top: "0", width: W + "px", height: H + "px", maxWidth: "none",
        transformOrigin: "0 0", transform: "matrix(" + m.join(",") + ")",
      })} />`;
    }
    const url = this._reachUrl(vac);
    if (!url) return nothing;
    return html`<img class="align-seat-img align-reach-img ${cls}" src=${url} alt="" style=${styleMap({
      ...op, left: (50 + seat.offset_x) + "%", top: (50 + seat.offset_y) + "%", width: seat.scale + "%",
      transform: "translate(-50%,-50%) " + seatRotateScaleCss(seat.rotation, seat.scale, seat.scaleY),
    })} />`;
  }

  /** Whether `vac` has any reach mask to show (either canvas). */
  private _hasReach(vac: VacuumConfig): boolean {
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const home = !!this._homeFrameCropFor(vac) || !!this._homeAnchorFitFor(vac, ar);
    return home ? !!this._reachHomeUrl(vac) : !!this._reachUrl(vac);
  }

  /** Kontrakt v2 gate: attributes of the vacuum's integration sensor, only when the
   *  integration speaks schema_version ≥ 2. Older backends → smart features off. */
  /** docs/54 A2.1: tell the integration that someone is looking at the shown
   *  vacuums, so a cleaning vacuum without the local live position gets its
   *  map from the cloud faster. Sent only while the page is visible, at most
   *  once per minute (`force` = the page just became visible). Older
   *  integrations without the service are left alone. Not a write: the
   *  backend decides what to fetch (docs/14 rule 1). */
  private _sendLiveView(force = false): void {
    if (!this.hass || !this._config || !this.isConnected) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (!this.hass.services?.["anyvac"]?.["live_view"]) return;
    const now = Date.now();
    if (!force && now - this._liveViewAt < LIVE_VIEW_EVERY_MS - 5000) return;
    const vacuums = this._shownOrdered()
      .map((i) => this._config.vacuums[i])
      .filter((v) => v && this._intAttrs(v))
      .map((v) => v.entity);
    if (!vacuums.length) return;
    this._liveViewAt = now;
    void (this.hass as any).callService("anyvac", "live_view", { vacuums }).catch(() => undefined);
  }

  private _intAttrs(vac: VacuumConfig): Record<string, any> | undefined {
    const ent = this._intEntity(vac);
    const at = ent ? (this.hass.states[ent]?.attributes as Record<string, any> | undefined) : undefined;
    if (!at) return undefined;
    return (at.schema_version ?? 0) >= 2 ? at : undefined;
  }

  /** Human-readable warning when an integration sensor exists but speaks an old schema. */
  private _schemaWarning(): string | null {
    for (const v of this._config?.vacuums ?? []) {
      const ent = this._intEntity(v);
      const at = ent ? (this.hass.states[ent]?.attributes as Record<string, any> | undefined) : undefined;
      if (at && (at.schema_version ?? 0) < 2) {
        return `AnyVac integration is too old for this card (schema ${at.schema_version ?? 1} < 2). ` +
          "Update the anyvac integration to ≥ 0.18.0.";
      }
    }
    return null;
  }

  private _autoCache = new Map<string, Record<string, string | undefined>>();
  /** Resolve a vacuum's sibling entities (battery/status/last-clean/progress/room/error) from its
   *  device, so the user does not have to fill them in. Matched by translation_key / device_class. */
  private _autoEntities(vac: VacuumConfig): Record<string, string | undefined> {
    const reg = this._registry();
    if (!reg || !vac.entity) return {};
    const cached = this._autoCache.get(vac.entity);
    if (cached) return cached;
    const dev = reg[vac.entity]?.device_id;
    if (!dev) return {};
    const sibs = Object.keys(reg).filter((id) => reg[id]?.device_id === dev);
    const byTk = (tk: string) => sibs.find((id) => reg[id]?.translation_key === tk);
    const byDc = (dc: string) => sibs.find((id) => this.hass.states[id]?.attributes?.device_class === dc);
    const out: Record<string, string | undefined> = {
      status: byTk("status"),
      battery: byDc("battery"),
      last_clean: byTk("last_clean_end"),
      progress: byTk("clean_percent"),
      current_room: byTk("current_room"),
      error: byTk("vacuum_error"),
    };
    this._autoCache.set(vac.entity, out);
    return out;
  }
  private _ent(vac: VacuumConfig, kind: "status" | "battery" | "last_clean" | "progress" | "current_room" | "error"): string | undefined {
    const explicit = (vac as any)[kind + "_entity"] as string | undefined;
    return explicit ?? this._autoEntities(vac)[kind];
  }

  private _statusInfo(vac: VacuumConfig): readonly [string, string, string] {
    const raw = this.hass.states[this._ent(vac, "status") ?? vac.entity]?.state ?? "unknown";
    const info = STATUS_MAP[raw] ?? [raw, "rgba(var(--avc-ink-rgb),0.5)", "mdi:robot-vacuum"];
    // docs/44 F2 (K4, second half): themed cards use a calmer, equally
    // distinguishable status palette. Contrast was checked for text on the
    // tile surface (dark) and, through the light-theme brightness filter on
    // `.status-label`/`.tile-status`, on light surfaces. Legacy unchanged.
    const muted = this._themed() ? STATUS_MUTED[info[1]] : undefined;
    return muted ? [this._t(info[0]), muted, info[2]] : [this._t(info[0]), info[1], info[2]];
  }

  /** docs/25 §10 follow-up (2026-07-24): consumable/"care" rows auto-discovered from
   *  the official `roborock` integration's OWN entities — zero new config keys, zero
   *  new backend code, same spirit as `_intEntity`/`_autoEntities` above. Two device
   *  scopes are involved: the vacuum's own device carries brush/filter/sensor
   *  consumables; dock-mounted consumables (cleaning brush, strainer) and the S7/S8
   *  water-tank binary sensors live on a SEPARATE `"<name> Dock"` HA device. That
   *  second device is found not by name-matching (fragile, user-renamable) but via
   *  its `identifiers` — live-verified on the user's HA (2026-07-24): the dock
   *  device's `roborock` identifier is always the vacuum's own duid with `_dock`
   *  appended (e.g. vacuum id `7bUI4dOp7O1qnECi7UfFW3` → dock id
   *  `7bUI4dOp7O1qnECi7UfFW3_dock`), which is a backend-assigned id, not a slug.
   *  Rows are matched by `translation_key` (not entity_id substring) — the same
   *  robust-to-renaming approach `_autoEntities` already uses, and confirmed stable
   *  across S6/S7 MaxV/S8 MaxV Ultra live registries. A vacuum/dock lacking a given
   *  entity (e.g. S6 has no dock device at all; S7's dock lacks reset buttons for its
   *  own consumables) simply omits that row — no guessing, no placeholders. */
  /** Cache key is `entity|tier`, not just the entity (2026-08-08 fix): the row
   *  set BRANCHES on `_dockCaps(vac)` below, which reads live dock capability
   *  off the integration sensor — live state, not registry data. Before the
   *  first AnyVac poll lands, the tier reads "none", so the dock-mounted rows
   *  (dock brush, strainer, tank sensors) were skipped and that incomplete list
   *  was cached forever: those rows only ever appeared if a page reload happened
   *  to land after a poll. Keying on the tier makes a tier change compute a
   *  fresh list instead, while still caching every distinct answer exactly once. */
  private _careCache = new Map<string, CareRow[]>();
  private _careItems(vac: VacuumConfig): CareRow[] {
    const reg = this._registry();
    const devs = (this.hass as any)?.devices as Record<string, any> | undefined;
    if (!reg || !devs || !vac.entity) return [];
    const caps = this._dockCaps(vac);
    const cacheKey = vac.entity + "|" + this._dockCapsKey(vac);
    if (this._careCache.has(cacheKey)) return this._careCache.get(cacheKey)!;

    const devId = reg[vac.entity]?.device_id as string | undefined;
    const vacDevice = devId ? devs[devId] : undefined;
    const duid = (vacDevice?.identifiers as [string, string][] | undefined)?.find(
      ([domain]) => domain === "roborock"
    )?.[1];
    const dockDevice = duid
      ? Object.values(devs).find((d: any) =>
          (d.identifiers as [string, string][] | undefined)?.some(
            ([domain, id]) => domain === "roborock" && id === `${duid}_dock`
          )
        )
      : undefined;
    const dockDevId = (dockDevice as any)?.id as string | undefined;

    const byTk = (deviceId: string | undefined, tk: string, domain: string) =>
      deviceId
        ? Object.keys(reg).find(
            (id) => reg[id]?.device_id === deviceId && reg[id]?.translation_key === tk && id.startsWith(domain + ".")
          )
        : undefined;

    const rows: CareRow[] = [];
    const consumable = (label: string, tk: string, resetTk: string, deviceId: string | undefined) => {
      const entity = byTk(deviceId, tk, "sensor");
      const reset = byTk(deviceId, resetTk, "button");
      if (entity || reset) rows.push({ key: tk, label: this._t(label), entity, reset, totalHours: CARE_TOTAL_HOURS[tk] });
    };
    consumable("Main brush", "main_brush_time_left", "reset_main_brush_consumable", devId);
    consumable("Side brush", "side_brush_time_left", "reset_side_brush_consumable", devId);
    consumable("Filter", "filter_time_left", "reset_air_filter_consumable", devId);
    consumable("Sensors", "sensor_time_left", "reset_sensor_consumable", devId);
    // Dock-mounted consumables/tank status only apply to a wash-capable dock —
    // an empty-only dock's entities can still exist in HA's registry (created
    // per device model, not per physically-installed accessory) but always
    // report "unavailable"; gate on capability instead of just checking entity
    // presence (docs/25 §10 3rd follow-up, live-confirmed on the field-reporting
    // user's S7 MaxV). Since 2026-09-02 that gate is the dock's own
    // `is_washable` flag where the backend reports it, with the old dock_type
    // tier as fallback — see `_dockCaps`.
    if (caps.wash) {
      consumable("Dock brush", "cleaning_brush_time_left", "reset_dock_cleaning_brush_consumable", dockDevId);
      consumable("Strainer", "strainer_time_left", "reset_dock_strainer_consumable", dockDevId);

      const binary = (label: string, tk: string) => {
        const entity = byTk(dockDevId, tk, "binary_sensor");
        if (entity) rows.push({ key: tk, label: this._t(label), binary: entity });
      };
      binary("Dirty water tank", "dirty_box_full");
      binary("Clean water tank", "clean_box_empty");
      binary("Cleaning fluid", "clean_fluid_empty");
    }

    this._careCache.set(cacheKey, rows);
    return rows;
  }

  /** Formats a consumable row: a % of nominal lifespan when the total is known
   *  (`CARE_TOTAL_HOURS`), else a plain hour figure — always normalized to
   *  hours regardless of the sensor's own unit (HA's `roborock` integration
   *  reports some consumables in seconds and others already in hours for no
   *  documented reason; live-confirmed inconsistent across S6 (`s`) vs S7/S8
   *  (`h`) on the field-reporting user's own entities). Falls back to a dash
   *  when the entity is unavailable/unknown. */
  private _careValue(row: CareRow): string {
    if (!row.entity) return "—";
    const st = this.hass.states[row.entity];
    if (!st || st.state === "unavailable" || st.state === "unknown") return "—";
    const hours = this._careHours(row);
    if (hours === null) return st.state;
    const pct = this._carePct(row);
    if (pct !== null) return `${pct} %`;
    return `${Math.round(hours)} h left`;
  }

  /** Remaining life of a consumable row in hours (unit-normalized, see
   *  `_careValue`), null when unknown. */
  private _careHours(row: CareRow): number | null {
    if (!row.entity) return null;
    const st = this.hass.states[row.entity];
    if (!st || st.state === "unavailable" || st.state === "unknown") return null;
    const raw = Number(st.state);
    if (Number.isNaN(raw)) return null;
    const unit = st.attributes?.unit_of_measurement;
    return unit === "s" ? raw / 3600 : unit === "min" ? raw / 60 : raw;
  }

  /** % of nominal lifespan left, only for rows with a known total. */
  private _carePct(row: CareRow): number | null {
    const hours = this._careHours(row);
    if (hours === null || !row.totalHours) return null;
    return Math.max(0, Math.min(100, Math.round((hours / row.totalHours) * 100)));
  }

  private _careWarnPct(): number {
    const v = Number(this._config.care_warn_pct ?? CARE_WARN_DEFAULT_PCT);
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : CARE_WARN_DEFAULT_PCT;
  }

  /** docs/46 G1: what about THIS robot needs a look. dock = the dock reports
   *  an error or a tank flag is up; care = a body consumable is at or below
   *  `care_warn_pct`. Read from the integration / official entities only. */
  private _vacAttention(vac: VacuumConfig): { dock: boolean; care: boolean } {
    const ds = this._intAttrs(vac)?.dock_status as Record<string, unknown> | undefined;
    const err = ds?.dock_error_status;
    const rows = this._careItems(vac);
    const tank = rows.some((r) => r.binary && this.hass.states[r.binary]?.state === "on");
    const warn = this._careWarnPct();
    const care = rows.some((r) => {
      if (r.binary) return false;
      const p = this._carePct(r);
      return p !== null && p <= warn;
    }) || this._batteryHealth(vac)?.state === "replace";
    return { dock: (err !== null && err !== undefined && err !== 0 && err !== "0") || tank, care };
  }

  /** docs/54 B4: the integration's `battery_health` of one robot. */
  private _batteryHealth(vac: VacuumConfig): Record<string, any> | null {
    const h = this._intAttrs(vac)?.battery_health;
    return h && typeof h === "object" ? (h as Record<string, any>) : null;
  }

  /** docs/54 B4: the Battery row of the Care tab — health against the
   *  robot's own start, cycles since measuring began. Numbers from the
   *  integration only (docs/14). */
  private _renderBatteryHealthRow(vac: VacuumConfig) {
    const h = this._batteryHealth(vac);
    if (!h) return nothing;
    const pct = typeof h.health_pct === "number" ? Math.round(h.health_pct) : null;
    const since = typeof h.since === "string" ? fmtDay(this.hass, new Date(h.since)) : "";
    const cycles = typeof h.cycles === "number" ? h.cycles : 0;
    const head = pct === null ? this._t("Learning") : this._t("Health {pct} %", { pct });
    const tail = since ? this._t("{n} cycles since {date}", { n: cycles.toLocaleString(), date: since }) : "";
    const low = h.state === "replace";
    const tip = pct === null
      ? this._t("Health compares the drain of the last cleans with the robot's first ones; it needs a few more cleans.")
      : this._t("Battery drain of the last cleans compared with the robot's first ones.");
    return html`
      <div class="dock-sheet-care-row rs-bat ${low ? "low" : ""}" title=${tip}>
        <span class="rs-care-main">
          <span class="rs-care-line">
            ${low ? html`<ha-icon class="rs-care-warn" icon="mdi:alert-outline"></ha-icon>` : nothing}
            <span class="dock-sheet-care-label">${this._t("Battery")}</span>
            <span class="dock-sheet-care-value">${[head, tail].filter(Boolean).join(" · ")}</span>
          </span>
          ${pct !== null ? html`<span class="rs-care-bar"><span style=${styleMap({ width: Math.min(100, pct) + "%" })}></span></span>` : nothing}
        </span>
      </div>`;
  }

  /** Small "needs attention" dot on a robot's avatar (docs/46 G1). */
  private _attnDot(vac: VacuumConfig) {
    const a = this._vacAttention(vac);
    if (!a.dock && !a.care) return nothing;
    const what = this._t(a.dock && a.care ? "dock and care" : a.dock ? "dock" : "care");
    const tip = this._t("Needs attention: {what}", { what });
    return html`<span class="vac-attn-dot" role="img" aria-label=${tip} title=${tip}></span>`;
  }

  private _openRobotSheet(idx: number, tab: RobotSheetTab = "clean"): void {
    this._robotSheet = idx;
    this._robotSheetTab = { idx, tab };
  }

  private _isCleaning(vac: VacuumConfig): boolean {
    return CLEANING_STATES.has(this.hass.states[vac.entity]?.state ?? "");
  }

  /** True when the vacuum's error entity/attribute reports an active error
   *  (shared by the status card error row and the map robot-error halo). */
  private _hasError(vac: VacuumConfig): boolean {
    const erid = this._ent(vac, "error");
    const errState = erid ? this.hass.states[erid]?.state : null;
    return !!errState && errState !== "none" && errState !== "unknown" && errState !== "unavailable";
  }

  private _isPaused(vac: VacuumConfig): boolean {
    return this.hass.states[vac.entity]?.state === "paused";
  }

  private _battery(vac: VacuumConfig): number | null {
    const bid = this._ent(vac, "battery");
    if (!bid) return null;
    const n = parseInt(this.hass.states[bid]?.state ?? "");
    return isNaN(n) ? null : n;
  }

  private _lastCleanStr(vac: VacuumConfig): string {
    const lid = this._ent(vac, "last_clean");
    const raw = lid ? this.hass.states[lid]?.state : undefined;
    if (!raw || raw === "unavailable" || raw === "unknown") return "—";
    const d = new Date(raw);
    const diff = Math.floor((Date.now() - d.getTime()) / 86_400_000);
    const t = fmtClock(this.hass, d);
    if (diff === 0) return this._t("Today · {time}", { time: t });
    if (diff === 1) return this._t("Yesterday · {time}", { time: t });
    return this._t("{date} · {time}", { date: fmtDay(this.hass, d), time: t });
  }

  private _progress(vac: VacuumConfig): number | null {
    const pid = this._ent(vac, "progress");
    if (!pid) return null;
    const n = parseInt(this.hass.states[pid]?.state ?? "");
    return isNaN(n) || n === 0 ? null : n;
  }

  /** First integration sensor that exposes the shared (backend) selection. */
  private _selSensor(): string | undefined {
    for (const v of this._config.vacuums) {
      const ent = this._intEntity(v);
      if (ent && Array.isArray(this.hass.states[ent]?.attributes?.selected_rooms)) return ent;
    }
    return undefined;
  }
  /** Shared room selection (card-level, by room key) from the backend, or null when
   *  no integration is available (then the card falls back to local state). */
  private _backendSel(): Set<string> | null {
    const ent = this._selSensor();
    if (!ent) return null;
    return new Set((this.hass.states[ent]?.attributes?.selected_rooms as string[]) ?? []);
  }
  private _setBackendSel(rooms: string[], mode: "set" | "toggle" | "clear"): void {
    this._call("anyvac", "select_rooms", { rooms, mode });
  }

  private _isRoomSelected(room: RoomConfig, vac: VacuumConfig): boolean {
    const be = this._backendSel();
    if (be) return be.has(room.key);
    return this._localRoomSel.get(vac.entity + ":" + room.key) ?? false;
  }

  /** Effective dry/wet layer visibility: the backend-shared state when the integration
   *  provides it (persists refreshes + syncs across devices, like the room selection),
   *  else the local component state. */
  private _layersEff(): { dry: boolean; wet: boolean } {
    const ent = this._selSensor();
    const vl = ent ? (this.hass.states[ent]?.attributes?.view_layers as any) : undefined;
    if (vl && typeof vl.dry === "boolean" && typeof vl.wet === "boolean") {
      return { dry: vl.dry, wet: vl.wet };
    }
    return this._layers;
  }

  /** Static (config-authored) rooms for a vacuum: card-level `rooms` if defined
   *  (merged config), else the vacuum's own. Never touches the integration —
   *  also the anchor source for auto-seating (see `_effectiveSeat`). Shared with
   *  the editor via `seatfit.ts` since 1.1.0 so the two can't drift. */
  private _staticRoomsFor(vac: VacuumConfig): RoomConfig[] {
    return resolveStaticRooms(this._config, vac) as RoomConfig[];
  }

  /** Per-render memo for `_roomsFor`/`_effectiveSeat` (1.1.0).
   *
   *  A single render of a three-vacuum, ten-room merged card calls `_roomsFor()`
   *  around 90 times (`_allRoomKeys()` twice in each of four regions, plus
   *  `_pinCandidates()` per room per pass), each rebuilding the seat fit and a
   *  fresh array of room objects. Measured, that's only ~0.19 ms on a desktop
   *  and ~1 ms on a phone — this is NOT a hot spot and is not being sold as a
   *  performance fix. What it does buy: ~900 fewer object allocations per render
   *  (GC pressure matters with the 1 s debug tick running), and one consistent
   *  answer per render instead of 90 independent recomputations that could in
   *  principle disagree if `hass` changed underneath them.
   *
   *  Keyed on `hass` OBJECT IDENTITY rather than cleared from a lifecycle hook.
   *  HA replaces `hass` wholesale on every state change, so this drops the memo
   *  exactly when its inputs could have changed — and, unlike clearing in
   *  `willUpdate()`, it stays correct on the paths where no render happens at
   *  all: `shouldUpdate()` calls `_watchedEntities()` -> `_roomsFor()` BEFORE
   *  `willUpdate()` would run, and doesn't run it at all when it returns false.
   *  `setConfig()` clears both maps too, for the config half of the inputs.
   *
   *  ALSO keyed on `_mapAR`: both `_effectiveSeat` and (docs/40 §5.B)
   *  `_computeRoomsFor`'s anchor-fit branch resolve `ar` via `_wrapAspect`,
   *  which falls back to `_mapAR` whenever no `base_height` is configured —
   *  and `_mapAR` only learns the floorplan's real aspect asynchronously,
   *  off the base image's own `load` event (`_onFloorplanLoad`), completely
   *  independently of `hass` changing. Without this, a room placed before
   *  that `load` fires would cache its geometry at the fallback 3.636 ratio
   *  and never recompute — masked in real HA usage only because `hass` is
   *  typically replaced again within a poll or two, self-correcting the
   *  memo as an accidental side effect rather than a real fix (caught via
   *  `tests/home-anchor-render.spec.ts`, whose single static `hass` never
   *  changes again after mount). */
  private _memoHass: unknown;
  private _memoMapAR = 0;
  private _roomsMemo = new Map<string, RoomConfig[]>();
  private _seatMemo = new Map<string, ReturnType<typeof resolveSeat>>();
  /** docs/40 §4.4 (Fáze 3) — per-vacuum home-frame identity crop, memoized the
   *  same way as `_seatMemo` (`null` is a valid cached "not home-frame right
   *  now" result, so the map's own `.has()` — not a falsy check — gates the
   *  cache hit; see `_homeFrameCropFor`). */
  private _homeFrameMemo = new Map<string, CropBox | null>();
  private _memoSync(): void {
    if (this.hass !== this._memoHass || this._mapAR !== this._memoMapAR) {
      this._memoHass = this.hass;
      this._memoMapAR = this._mapAR;
      this._roomsMemo.clear();
      this._seatMemo.clear();
      this._homeFrameMemo.clear();
    }
  }

  /** Rooms z integrace (docs/20, RATIFIKOVÁNO 2026-07-22): live-merged view for
   *  RENDERING — a room the integration reports this poll gets its geometry
   *  computed on the fly from `bbox_px` at the vacuum's current effective seat
   *  (`roomBboxToRect`, same maths the one-shot Import already used, just called
   *  every render instead of once) UNLESS a matching static config room pins an
   *  explicit `map_x`/`map_y` — that override always wins outright (and doubles
   *  as an auto-seating anchor, see `_effectiveSeat`). Icon/name/threshold fields
   *  from a matching static room are layered on top either way. A config room
   *  with no live counterpart this poll (custom room, or the integration briefly
   *  missing data) still renders as configured — never silently dropped. Falls
   *  back to the plain static list whenever there's no usable integration data
   *  or no floorplan seat yet (degraded mode, schema < 2, fresh install). */
  private _roomsFor(vac: VacuumConfig): RoomConfig[] {
    this._memoSync();
    const memo = this._roomsMemo.get(vac.entity);
    if (memo) return memo;
    const out = this._computeRoomsFor(vac);
    this._roomsMemo.set(vac.entity, out);
    return out;
  }
  private _computeRoomsFor(vac: VacuumConfig): RoomConfig[] {
    const at = this._intAttrs(vac);
    const intRooms: Array<Record<string, any>> = Array.isArray(at?.rooms) ? at!.rooms : [];
    if (!at || !intRooms.length) return this._staticRoomsFor(vac);
    // docs/40 §4.4 (Fáze 3): a home-frame-registered vacuum places rooms from
    // the shared bbox_home_px/outline_home_px through its own identity crop
    // (placeRoomInCrop/outlineInCrop — the exact same crop-normalise maths the
    // one-shot "place rooms from crop box" import already uses, docs/14 rule 1
    // — no fit/rotation) instead of roomBboxToRect's per-vacuum bbox_px + seat.
    const crop = this._homeFrameCropFor(vac);
    const ar = this._wrapAspect(this._baseHeightFor(vac));
    const anchorFit = crop ? null : this._homeAnchorFitFor(vac, ar);
    const seat = crop || anchorFit ? null : this._effectiveSeat(vac);
    const staticRooms = this._staticRoomsFor(vac);
    const byKey = new Map(staticRooms.filter((r) => r.key).map((r) => [r.key, r]));
    const seen = new Set<string>();
    const out: RoomConfig[] = [];
    for (const ir of intRooms) {
      const nm = ir?.name as string | undefined;
      if (!nm) continue;
      seen.add(nm);
      const cfg = byKey.get(nm);
      if (cfg && cfg.map_x != null && cfg.map_y != null) { out.push(cfg); continue; } // explicit override/anchor wins
      // docs/40 §5.B: reuses `roomBboxToRect` UNCHANGED for a cesta-B room too
      // (docs/14 rule 1) — its bbox-centre-projection maths is exactly what
      // "place a home-px bbox through a solved fit" needs; only the inputs it
      // normally reads off `ir`/`at` are reshaped to source home_px/frame dims
      // instead of a vacuum's own bbox_px/image_dims.
      const rect = crop
        ? (ir?.bbox_home_px ? placeRoomInCrop(ir.bbox_home_px, crop) : null)
        : anchorFit
          ? (ir?.bbox_home_px
              ? roomBboxToRect(
                  { bbox_px: ir.bbox_home_px },
                  { image_dims: { width: anchorFit.dims.NW, height: anchorFit.dims.NH, scale: 1, rotation: 0 } },
                  anchorFit.fit, ar,
                )
              : null)
          : roomBboxToRect(ir, at, seat!, ar);
      if (!rect) { if (cfg) out.push(cfg); continue; } // no seat/frame yet -> whatever static has, if anything
      // Additive only (types.ts `RoomConfig.outline_pct` doc) — the rectangle
      // above stays the click/select hit-target and icon anchor either way;
      // an outline just draws the room's real traced shape on top of it.
      const outline = crop
        ? outlineInCrop(ir?.outline_home_px, crop)
        : anchorFit
          ? outlineThroughFit(ir?.outline_home_px, anchorFit.dims, anchorFit.fit, ar)
          : null;
      out.push({ ...(cfg ?? { key: nm, name: nm, icon: "mdi:floor-plan" }), ...rect, outline_pct: outline ?? undefined });
    }
    for (const cfg of staticRooms) if (cfg.key && !seen.has(cfg.key)) out.push(cfg);
    return out;
  }
  private _hasSelectedRooms(vac: VacuumConfig): boolean {
    return (this._roomsFor(vac)).some((r) => this._isRoomSelected(r, vac));
  }

  /** Resolve a vacuum to a single current clean type ("dry"/"wet").
   *  Prefers the backend (the running run's `clean_type`, else the `mode_signal`
   *  knob — docs/49), then the configured clean_action. This is
   *  what makes a dual-capable vacuum (clean_type: both) pick the right estimate. */
  private _liveCleanType(vac: VacuumConfig): "dry" | "wet" {
    // 1) When the vacuum has selectable presets, the active one is the user's
    //    current intent — derive its mode from its values (so picking "Mokrý"
    //    flips the estimate to wet immediately, before the clean even starts).
    if (this._settingPresets(vac).length >= 2) {
      const ap = this._activePreset(vac);
      const wet = (ap.mop_intensity != null && ap.mop_intensity !== "" && ap.mop_intensity !== "off")
        || (ap.mop_mode != null && ap.mop_mode !== "");
      return wet ? "wet" : "dry";
    }
    // 2) Backend (docs/49). While a run is going, its verdict (`clean_type`: backend
    //    evidence, then the job plan, then the knob captured during cleaning). Before
    //    a start the only hint is the knob itself (`mode_signal`); integrations older
    //    than 1.52.0 published the knob as `clean_type`.
    const at = this._intAttrs(vac);
    const verdict = at?.clean_type as string | undefined;
    if (at?.in_cleaning && (verdict === "wet" || verdict === "dry")) return verdict;
    const knob = (at?.mode_signal ?? at?.clean_type) as string | undefined;
    if (knob === "wet" || knob === "dry") return knob;
    // 3) Fallback: the vacuum's configured role (wet-only robots default to wet).
    const role = this._vacCleanType(vac);
    return role.wet && !role.dry ? "wet" : "dry";
  }

  /** Vacuums whose `clean_type` / presets were already sent this page load. */
  private _rolesSent = new Set<string>();
  private _presetsUploaded = new Set<string>();
  /** One-time upload of the card's old `clean_type` config to the integration
   *  (1.66.0). Only for a vacuum whose integration publishes roles and has
   *  none set (`role_set: false`); once the integration has one — from here,
   *  another card, the options or a service call — the config value is
   *  ignored for good (`_vacCleanType`). The editor drops the key the next
   *  time the role is changed there. Presets follow the same rule (1.67.0). */
  private _migrateToIntegration(): void {
    for (const v of this._config?.vacuums ?? []) {
      if (!v.clean_type || this._rolesSent.has(v.entity)) continue;
      const at = this._intAttrs(v);
      if (!at || at.role === undefined || at.role_set) continue;
      this._rolesSent.add(v.entity);
      void (this.hass as any).callService("anyvac", "set_vacuum_role", { vacuum: v.entity, role: v.clean_type })
        .catch((err: unknown) => console.warn("[anyvac-card] could not upload the role of", v.entity, err));
    }
    // Setting presets (1.67.0): the same once-only rule, keyed on
    // `presets_set`. The choice made in this card so far goes along.
    for (const v of this._config?.vacuums ?? []) {
      if (this._presetsUploaded.has(v.entity)) continue;
      const at = this._intAttrs(v);
      if (!at || at.presets_set === undefined || at.presets_set) continue;
      const list = this._configPresets(v);
      if (!meaningful(list, !!v.presets?.length)) continue;
      this._presetsUploaded.add(v.entity);
      const active = this._activePresetId(v);
      void (this.hass as any).callService("anyvac", "set_presets", {
        vacuum: v.entity, presets: list.map(toBackend),
        ...(list.some((p) => p.id === active) ? { active } : {}),
      }).catch((err: unknown) => console.warn("[anyvac-card] could not upload the presets of", v.entity, err));
    }
  }

  /** Self-calibrated clean-time estimate learned by the backend integration,
   *  per room name + type (dry/wet). Null when no integration / no learned value. */
  private _backendEstimate(vac: VacuumConfig, room: RoomConfig, kind: "dry" | "wet"): number | null {
    const re = this._intAttrs(vac)?.rooms_estimate as Record<string, any> | undefined;
    if (!re) return null;
    const rec = re[room.name ?? ""] ?? re[room.key];
    const v = rec ? rec[kind] : undefined;
    return (typeof v === "number" && v > 0) ? v : null;
  }

  private _roomCleanMins(room: RoomConfig, vac: VacuumConfig): number {
    const ct = this._vacCleanType(vac);
    // Dual-capable vacuum (both dry+wet) must resolve to the CURRENT live mode,
    // otherwise a dry run falls back to the wet estimate (and vice versa).
    const useWet = (ct.wet && !ct.dry) ? true
                 : (ct.dry && !ct.wet) ? false
                 : (this._liveCleanType(vac) === "wet");
    // 1) Backend self-calibrated estimate (learned from real single-room cleans).
    const learned = this._backendEstimate(vac, room, useWet ? "wet" : "dry");
    if (learned != null) return learned;
    // 2) Static config for the matching type, then the other type as a last resort.
    const primary = useWet ? room.clean_time_wet : room.clean_time_dry;
    if (primary != null && primary > 0) return primary;
    const alt = useWet ? room.clean_time_dry : room.clean_time_wet;
    if (alt != null && alt > 0) return alt;
    if (room.clean_time_entity) {
      const val = parseFloat(this.hass.states[room.clean_time_entity]?.state ?? "");
      if (!isNaN(val) && val > 0) return val;
    }
    return room.clean_time_mins ?? 0;
  }

  private _totalCleanMins(vac: VacuumConfig): number {
    return (this._roomsFor(vac)).reduce((sum, r) => {
      if (!this._isRoomSelected(r, vac)) return sum;
      return sum + this._roomCleanMins(r, vac);
    }, 0);
  }

  private _intRoomRec(vac: VacuumConfig, room: RoomConfig): Record<string, string> | null {
    const rlc = this._intAttrs(vac)?.rooms_last_cleaned as Record<string, any> | undefined;
    if (!rlc) return null;
    return (rlc[room.key] ?? rlc[room.name ?? ""] ?? null) as Record<string, string> | null;
  }
  /** Persistent "last completed clean covered X%" per room (docs/29) — durable across
   *  restarts/dock trips, unlike `_roomProgForType`'s live in-session gauge (which reads
   *  `rooms_progress` and goes blank the moment the vacuum docks). Missing kind = no
   *  completed clean with an established baseline yet; the caller renders "—", never a
   *  misleading 0%/100%. */
  private _roomCoverageRec(vac: VacuumConfig, room: RoomConfig): Record<string, number> | null {
    const rc = this._intAttrs(vac)?.rooms_coverage as Record<string, any> | undefined;
    if (!rc) return null;
    return (rc[room.key] ?? rc[room.name ?? ""] ?? null) as Record<string, number> | null;
  }
  private _ageDaysFromIso(iso?: string): number | null {
    if (!iso) return null;
    const t = new Date(iso).getTime();
    return isNaN(t) ? null : (Date.now() - t) / 86_400_000;
  }
  /** Room age in days. With an integration sensor, uses last_dry/last_wet/any per the active
   *  layer(s) (both on -> the worse/older); otherwise falls back to the last_clean helper entity. */
  private _roomAgeDays(room: RoomConfig, vac?: VacuumConfig): number | null {
    if (vac) {
      const rec = this._intRoomRec(vac, room);
      if (rec) {
        const dry = this._ageDaysFromIso(rec.dry);
        const wet = this._ageDaysFromIso(rec.wet);
        const any = this._ageDaysFromIso(rec.any);
        const L = this._layersEff();
        const dOn = L.dry, wOn = L.wet;
        let d: number | null;
        if (dOn && wOn) d = Math.max(dry ?? 9999, wet ?? 9999);
        else if (dOn) d = dry;
        else if (wOn) d = wet;
        else d = any;
        if (d !== null) return d;
      }
    }
    if (!room.last_clean_entity) return null;
    const raw = this.hass.states[room.last_clean_entity]?.state;
    if (!raw || raw === "unavailable" || raw === "unknown") return null;
    return (Date.now() - new Date(raw).getTime()) / 86_400_000;
  }

  private _colorForAgeDays(d: number | null): string {
    if (d === null) return "rgba(255,77,77,0.85)";
    const ths: RoomThreshold[] = this._config.room_thresholds ?? [
      { days: 2, color: "rgba(46,204,113,0.85)" },
      { days: 5, color: "rgba(250,173,20,0.85)" },
      { days: 10, color: "rgba(255,152,0,0.85)" },
    ];
    const sorted = [...ths].sort((a, b) => a.days - b.days);
    for (const th of sorted) { if (d <= th.days) return th.color; }
    return "rgba(255,77,77,0.85)";
  }
  /** A vacuum's role: which passes the planner gives it by default (dry/wet).
   *  Since integration 1.66.0 the role lives in the integration
   *  (`anyvac.set_vacuum_role`, roles.py) and the sensor publishes what the
   *  planner will actually use — `role_effective`, the role AND the hardware —
   *  so this card, any other card and an automation all see one answer.
   *  The card's own `clean_type` config is read only where the integration
   *  has nothing: degraded mode (no integration, docs/14 §8), an integration
   *  before 1.66.0, and the moment before the one-time upload of that config
   *  lands (`_migrateToIntegration`, `role_set: false`). Without a config value,
   *  degraded mode keeps the old guess from the Clean action (docs/31). */
  private _vacCleanType(vac: VacuumConfig): { dry: boolean; wet: boolean } {
    const at = this._intAttrs(vac);
    const eff = at?.role_effective as { dry?: boolean; wet?: boolean } | undefined;
    if (eff && typeof eff === "object" && (at?.role_set || !vac.clean_type)) {
      return { dry: !!eff.dry, wet: !!eff.wet };
    }
    if (vac.clean_type === "dry") return { dry: true, wet: false };
    if (vac.clean_type === "wet") return { dry: false, wet: true };
    if (vac.clean_type === "both") return { dry: true, wet: true };
    const sig = at?.mop_signal as Record<string, any> | undefined;
    if (sig) {
      const wet = sig.water_box_mode != null || !!sig.water_mode_name;
      return { dry: true, wet };
    }
    const ca = vac.clean_action as any;
    const wet = !!(ca && (ca.mop_mode || ca.mop_mode_entity || ca.mop_intensity || ca.mop_intensity_entity));
    const dry = !wet || (ca?.suction_level != null && ca.suction_level !== "off");
    return { dry, wet };
  }

  /** Per-room live progress from the integration (rooms_progress). Since integration
   *  1.45.0 (docs/45) `*_pct` is the share of the ORDERED work done (passes included),
   *  `*_floor` the reachable floor covered, `*_pass`/`passes` which pass is running. */
  private _roomProgress(vac: VacuumConfig, room: RoomConfig): {
    spatial_pct: number | null; time_pct: number | null;
    dry_pct?: number | null; wet_pct?: number | null;
    dry_calibrating?: boolean; wet_calibrating?: boolean;
    dry_floor?: number | null; wet_floor?: number | null;
    dry_pass?: number | null; wet_pass?: number | null; passes?: number | null;
    active?: boolean; done?: boolean;
    elapsed_s?: number | null; est_s?: number | null;
  } | null {
    const rp = this._intAttrs(vac)?.rooms_progress as Record<string, any> | undefined;
    if (!rp) return null;
    return (rp[room.key] ?? rp[room.name ?? ""] ?? null) as any;
  }

  /** Per-clean-type completion for a room (dry from the vacuum trace, wet from the mop
   *  trace), taken from whichever vacuum has the highest value and coloured by it. Used
   *  by the per-layer (dry/wet) room menus, the dock rows and the map gauges. */
  private _roomProgForType(
    room: RoomConfig, vacs: VacuumConfig[], type: "dry" | "wet",
  ): {
    pct: number; kind: "S" | "T"; title: string; color: string; calibrating: boolean;
    pass: number | null; passes: number | null;
  } | null {
    let best: number | null = null;
    let bestVac: VacuumConfig | null = null;
    let bestCal = false;
    let bestP: ReturnType<AnyVacCard["_roomProgress"]> = null;
    for (const v of vacs) {
      const p = this._roomProgress(v, room);
      if (!p) continue;
      const val = type === "dry" ? p.dry_pct : p.wet_pct;
      if (val === null || val === undefined) continue;
      // `*_calibrating` only exists on integrations older than 1.45.0 (a raw bbox %
      // before a baseline was learned) — a real value still beats it (docs/36).
      const cal = !!(type === "dry" ? p.dry_calibrating : p.wet_calibrating);
      if (best === null || (bestCal && !cal) || (bestCal === cal && val > best)) {
        best = val; bestVac = v; bestCal = cal; bestP = p;
      }
    }
    if (best === null || !bestVac) return null;
    const passes = bestP?.passes ?? null;
    const pass = (type === "dry" ? bestP?.dry_pass : bestP?.wet_pass) ?? null;
    const floor = (type === "dry" ? bestP?.dry_floor : bestP?.wet_floor) ?? null;
    const multi = passes != null && passes > 1 && pass != null;
    const title = `${type} · ${best}% done`
      + (multi ? ` · pass ${pass} of ${passes}` : "")
      + (floor != null ? ` · ${floor}% of the reachable floor covered` : "");
    return {
      pct: best, kind: "S", title, color: this._color(bestVac), calibrating: bestCal,
      pass: multi ? pass : null, passes: multi ? passes : null,
    };
  }

  /** The dock row's "last clean" badge (docs/45): completion of the last run that
   *  cleaned the room (shown per `fmt`, i.e. only below 100 % on themed rows), plus a
   *  warning when the robot finished but reached clearly less of the room's reachable
   *  floor than usual — a closed door or a blocked corner, a different message from
   *  "not finished". `*_floor` only exists from integration 1.45.0 on. */
  private _renderCovBadge(
    cov: Record<string, number> | null, kind: "dry" | "wet",
    fmt: (pct: number | null | undefined) => string,
  ) {
    const pct = cov?.[kind];
    const floor = cov?.[`${kind}_floor`];
    const low = floor != null && floor < COVERAGE_FLOOR_WARN;
    const done = pct == null ? "" : `${pct}% of the ordered work done`;
    const title = `Last ${kind} clean: ${done || "not measured yet"}`
      + (floor != null ? ` · ${floor}% of the reachable floor covered` : "");
    return html`<small class="dock-cov" title=${title}>${fmt(pct)}</small>${low ? html`<ha-icon class="dock-cov-warn" icon="mdi:alert-outline"
      title=${`Only ${floor}% of the room's reachable floor was covered — was a door closed or part of the room blocked?`}></ha-icon>` : nothing}`;
  }

  private _progColor(pct: number): string {
    return pct >= 90 ? "rgb(var(--avc-ok-rgb))" : pct >= 50 ? "rgb(var(--avc-warn-rgb))" : "rgb(var(--avc-info-rgb))";
  }

  /** Dry + wet mini gauges in the room's corner (debug_room_progress). Values are
   *  aggregated ACROSS the given vacuums — in merged mode the old single gauge read
   *  only the representative (first) vacuum, so most rooms showed nothing (docs/16 §1).
   *  Dry ring wears the best dry vacuum's colour; wet ring is always wet-blue. */
  private _renderRoomGauge(vacs: VacuumConfig[], room: RoomConfig) {
    if (!this._config.debug_room_progress) return nothing;
    const dry = this._roomProgForType(room, vacs, "dry");
    const wet = this._roomProgForType(room, vacs, "wet");
    if (!dry && !wet) return nothing;
    const g = (pct: number, title: string, ring: string, calibrating: boolean) => html`
      <span class="room-gauge" title=${title}
        style=${styleMap({ background: `conic-gradient(${ring} ${pct * 3.6}deg, rgba(255,255,255,0.12) 0)` })}>
        <span>${pct}${calibrating ? "~" : ""}</span>
      </span>`;
    return html`<div class="room-gauges">
      ${dry ? g(dry.pct, "dry · " + dry.title, RUN_KIND_COLOR.dry, dry.calibrating) : nothing}
      ${wet ? g(wet.pct, "wet · " + wet.title, RUN_KIND_COLOR.wet, wet.calibrating) : nothing}
    </div>`;
  }

  /** Inline % chip for the room menus/dock rows — live in-session coverage while a room
   *  is actively (or was just) being cleaned. Promoted out of the debug gate (docs/29
   *  §4.4): it's the same data as the persistent post-clean % (`_roomCoverageRec`), just
   *  live during the session, so there's no reason to show one and hide the other.
   *  `debug_room_progress` still gates the rest of the debug strip (map corner gauges,
   *  the status card's mm:ss timer) — this chip alone is production UI now. Coloured by
   *  the vacuum when provided. */
  private _renderProgChip(p: {
    pct: number; kind: "S" | "T"; title: string; color?: string; calibrating?: boolean;
    pass?: number | null; passes?: number | null;
  } | null) {
    if (!p) return nothing;
    // docs/45: with more than one pass ordered the chip says which one is running
    // ("50% 1/2") — otherwise a room reading 50 % after a full first pass looks wrong.
    const suffix = p.passes ? `${p.pass}/${p.passes}` : p.kind;
    return html`<span class="rl-prog" title=${p.title}
      style=${styleMap({ color: p.color ?? this._progColor(p.pct) })}>${p.pct}${p.calibrating ? "~" : ""}%<small>${suffix}</small></span>`;
  }

  private _batIcon(pct: number): string {
    if (pct > 80) return "mdi:battery";
    if (pct > 50) return "mdi:battery-60";
    if (pct > 20) return "mdi:battery-30";
    return "mdi:battery-10";
  }

  private _batColor(pct: number): string {
    if (pct > 50) return "rgb(var(--avc-ok-rgb))";
    if (pct > 20) return "rgb(var(--avc-warn-rgb))";
    return "rgb(var(--avc-err-rgb))";
  }

  private _mapUrl(entity: string): string {
    const state = this.hass.states[entity];
    if (!state) return "";
    const pic = state.attributes["entity_picture"] as string;
    if (!pic) return "";
    const ts = new Date(state.last_updated).getTime();
    const sep = pic.includes("?") ? "&" : "?";
    return this.hass.hassUrl(pic + sep + "_t=" + ts);
  }

  private _timeStr(mins: number): string {
    const total = Math.round(mins);
    if (total <= 0) return "";
    if (total >= 60) {
      const h = Math.floor(total / 60);
      const m = total % 60;
      return m > 0 ? this._t("~{h} h {m} min", { h, m }) : this._t("~{h} h", { h });
    }
    return this._t("~{n} min", { n: total });
  }

  // ── Global action helpers ───────────────────────────────────────────────

  /** True if any watched entity is in a cleaning state */
  private _isGlobalActive(ga: GlobalAction): boolean {
    return (ga.watch_entities ?? []).some((e) =>
      CLEANING_STATES.has(this.hass.states[e]?.state ?? "")
    );
  }

  private async _triggerGlobal(ga: GlobalAction): Promise<void> {
    const action = ga.action;
    try {
      if (action.type === "script") {
        await this.hass.callService("script", "turn_on", {
          entity_id: action.entity_id,
          variables: action.variables ?? {},
        });
      } else {
        const [domain, svc] = action.service.split(".");
        await this.hass.callService(domain, svc, action.data ?? {});
      }
    } catch (err) {
      console.error("[anyvac-card] global action failed:", err);
    }
  }

  // ── Hold-action helpers ─────────────────────────────────────────────────

  private _cancelHold(): void {
    if (this._holdTimer !== null) {
      clearTimeout(this._holdTimer);
      this._holdTimer = null;
    }
    this._holdId = null;
    this._holdStartPos = null;
  }

  /**
   * Returns a pointerdown handler that:
   *  1. Sets _holdId to `id` (triggers fill animation)
   *  2. Fires `action` after HOLD_DURATION_MS
   *  Pair with `@pointermove=${this._holdMove}` alongside the usual
   *  pointerup/leave/cancel bindings — see `HOLD_MOVE_CANCEL_PX` doc comment
   *  for why `pointermove` needs its own explicit cancel path (touch capture
   *  means leave/cancel don't fire during a swipe starting on the button).
   */
  private _holdStart(id: string, action: () => void) {
    return (e: PointerEvent): void => {
      e.preventDefault();
      this._cancelHold();
      this._holdId = id;
      this._holdStartPos = { x: e.clientX, y: e.clientY };
      this._holdTimer = setTimeout(() => {
        this._holdTimer = null;
        this._holdId = null;
        this._holdStartPos = null;
        action();
      }, HOLD_DURATION_MS);
    };
  }

  private _holdEnd = (): void => {
    this._cancelHold();
  };

  /** docs/58 A20: Enter / Space held on a hold button (every one carries the
   *  `.hold-ring`) works like a finger held on it. One listener for the card,
   *  so no button can be forgotten. */
  private _holdKey: HTMLElement | null = null;
  private _onHoldKey = (e: KeyboardEvent): void => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.type === "keyup") {
      if (this._holdKey) { this._holdKey = null; this._cancelHold(); }
      return;
    }
    const el = e.composedPath()[0] as HTMLElement | undefined;
    if (!(el instanceof HTMLButtonElement) || el.disabled || !el.querySelector(":scope > .hold-ring")) return;
    e.preventDefault();
    if (e.repeat || this._holdKey) return;
    this._holdKey = el;
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: false, cancelable: true }));
  };

  /** docs/25 §10 field report (2026-07-25): see `HOLD_MOVE_CANCEL_PX` doc
   *  comment — cancels an in-progress hold once the pointer has moved past
   *  the threshold from its start position, catching the Android
   *  swipe-up-from-bottom-edge case where leave/cancel never fire. */
  private _holdMove = (e: PointerEvent): void => {
    if (!this._holdStartPos || this._holdTimer === null) return;
    const dx = e.clientX - this._holdStartPos.x;
    const dy = e.clientY - this._holdStartPos.y;
    if (dx * dx + dy * dy > HOLD_MOVE_CANCEL_PX * HOLD_MOVE_CANCEL_PX) {
      this._cancelHold();
    }
  };

  private _toggleShown(index: number): void {
    // Portrait grid = single-vacuum focus (docs/18 §7b): a badge tap SWITCHES the
    // focused vacuum instead of toggling set membership — no room for more on a phone.
    if (this._config.layout && this._profile === "portrait") {
      this._shownSet = new Set([index]);
      this._saveShown();
      return;
    }
    this._toggleShownMulti(index);
  }

  /** Plain multi-select membership toggle (add/remove from `_shownSet`, never
   *  collapsing to single-focus) — always keeps at least one vacuum shown.
   *  Used directly by contexts that need "hide just this one" regardless of
   *  profile, e.g. the portrait vac-icon-strip hold gesture, which must be
   *  able to hide one of three merged-map vacuums while leaving the other
   *  two visible (docs/19 follow-up, field feedback 2026-07-17). */
  private _toggleShownMulti(index: number): void {
    const next = new Set(this._shownSet);
    if (next.has(index)) { if (next.size > 1) next.delete(index); }
    else { next.add(index); }
    this._shownSet = next;
    this._saveShown();
  }

  // ── Service calls ───────────────────────────────────────────────────────

  private async _call(domain: string, service: string, data: Record<string, unknown>): Promise<void> {
    try {
      await this.hass.callService(domain, service, data);
    } catch (err) {
      console.error("[anyvac-card] " + domain + "." + service + " failed:", err);
    }
  }

  private _fireMoreInfo(entityId: string): void {
    this.dispatchEvent(new CustomEvent("hass-more-info", {
      bubbles: true, composed: true, detail: { entityId },
    }));
  }

  // ── localStorage persistence ──────────────────────────────────────────────

  /** Per-card storage key (1.1.0).
   *
   *  Two problems with the old flat `roborock-card:*` keys, fixed together:
   *
   *  1. **They were global.** Every AnyVac card in the browser shared one
   *     `shown` set and one `flip` value, so two cards on different dashboards
   *     (different floorplans, different orientations) overwrote each other.
   *     That directly contradicted the flip toggle's own premise — "how THIS
   *     screen likes its map" — since the key was per browser, not per card.
   *  2. **The prefix was the predecessor's name.** `roborock-vacuum-card`, which
   *     AnyVac was rebased on, is still installed alongside on this setup, so a
   *     shared key namespace was a real collision risk, not a cosmetic one.
   *
   *  `scope` is derived from the configured vacuum entities rather than a
   *  position or a random id: it is stable across restarts and dashboard edits,
   *  distinct between cards showing different fleets, and deliberately SHARED
   *  between two cards showing the same fleet (e.g. the same dashboard opened on
   *  phone and tablet) — which is the behaviour you'd want there anyway. */
  private _storeKey(what: string): string {
    const scope = (this._config?.vacuums ?? []).map((v) => v.entity).join(",");
    return `anyvac-card:${what}:${scope}`;
  }

  /** Read a key, falling back once to the pre-1.1.0 global `roborock-card:*`
   *  name so an existing setup keeps its shown-set / selection / flip on
   *  upgrade instead of silently resetting. Write-back happens naturally on the
   *  next change, which is when the new key starts winning; the legacy key is
   *  left in place rather than deleted, so downgrading still works. */
  private _readStored(what: string, legacyKey: string): string | null {
    try {
      return localStorage.getItem(this._storeKey(what)) ?? localStorage.getItem(legacyKey);
    } catch {
      return null;
    }
  }

  private _saveShown(): void {
    try {
      const ids = [...this._shownSet].map(i => this._config.vacuums[i]?.entity).filter(Boolean);
      localStorage.setItem(this._storeKey("shown"), JSON.stringify(ids));
    } catch { /* storage unavailable */ }
  }

  private _loadShown(): Set<number> {
    try {
      const raw = this._readStored("shown", "roborock-card:shown");
      if (raw) {
        const ids: string[] = JSON.parse(raw);
        const indices = ids
          .map(id => this._config.vacuums.findIndex(v => v.entity === id))
          .filter(i => i >= 0);
        if (indices.length > 0) return new Set(indices);
      }
    } catch { /* ignore */ }
    return new Set(this._config.vacuums.map((_, i) => i));
  }

  /** docs/32 §5 follow-up (field feedback, 2026-08-03): the live flip toggle
   *  was deliberately in-memory-only ("try it on this screen right now") —
   *  but a page refresh (common on wall-mounted tablets/kiosk dashboards)
   *  reset it to the config default every time, which read as "doesn't
   *  stick" rather than "session-scoped by design". Persisted via
   *  localStorage instead (same mechanism as `_shownSet`/room selection) —
   *  survives reload, but stays per-BROWSER like those, not backend-shared
   *  like `view_layers`: this is "how THIS screen likes its map", which can
   *  legitimately differ from another screen showing the same dashboard. */
  private _saveFlipLive(): void {
    try {
      if (this._flipLive === null) localStorage.removeItem(this._storeKey("flip"));
      else localStorage.setItem(this._storeKey("flip"), JSON.stringify(this._flipLive));
    } catch { /* storage unavailable */ }
  }

  private _loadFlipLive(): boolean | null {
    const raw = this._readStored("flip", "roborock-card:flip");
    if (raw === null) return null;
    try {
      return JSON.parse(raw) === true;
    } catch {
      return null;
    }
  }

  /** docs/42 §8 bod 4 — "entry button opens last-used tool", per-browser
   *  via localStorage (same mechanism/scope as `_flipLive`/`_shownSet`
   *  above). No legacy key: `_veTool` postdates the `roborock-card:*`
   *  predecessor entirely, so there is nothing to fall back to. */
  private _saveVeTool(tool: VisualEditorTool): void {
    try {
      localStorage.setItem(this._storeKey("ve-tool"), tool);
    } catch { /* storage unavailable */ }
  }

  private _loadVeTool(): VisualEditorTool {
    try {
      const raw = localStorage.getItem(this._storeKey("ve-tool"));
      if (raw === "seat" || raw === "rooms" || raw === "floorplan" || raw === "furniture") return raw;
    } catch { /* ignore */ }
    return "seat";
  }

  private _saveRoomSel(vacEntity: string): void {
    try {
      const prefix = vacEntity + ":";
      const sel: Record<string, boolean> = {};
      for (const [k, v] of this._localRoomSel.entries()) {
        if (k.startsWith(prefix)) sel[k.slice(prefix.length)] = v;
      }
      localStorage.setItem(this._storeKey("sel:" + vacEntity), JSON.stringify(sel));
    } catch { /* ignore */ }
  }

  private _loadRoomSel(): Map<string, boolean> {
    const map = new Map<string, boolean>();
    try {
      for (const vac of this._config.vacuums) {
        const raw = this._readStored("sel:" + vac.entity, "roborock-card:sel:" + vac.entity);
        if (raw) {
          const sel: Record<string, boolean> = JSON.parse(raw);
          for (const [k, v] of Object.entries(sel)) {
            if (v) map.set(vac.entity + ":" + k, true);
          }
        }
      }
    } catch { /* ignore */ }
    return map;
  }

  private _pause(vac: VacuumConfig): void {
    this._call("vacuum", "pause", { entity_id: vac.entity });
  }

  private _resume(vac: VacuumConfig): void {
    this._call("vacuum", "start", { entity_id: vac.entity });
  }

  private _dock(vac: VacuumConfig): void {
    this._call("vacuum", "return_to_base", { entity_id: vac.entity });
  }

  private _toggleRoom(room: RoomConfig, vac: VacuumConfig): void {
    if (this._backendSel()) { this._setBackendSel([room.key], "toggle"); return; }
    const k = vac.entity + ":" + room.key;
    const next = new Map(this._localRoomSel);
    next.set(k, !(next.get(k) ?? false));
    this._localRoomSel = next;
    this._saveRoomSel(vac.entity);
  }
  private _isRoomSelectedAny(key: string, vacs: VacuumConfig[]): boolean {
    const be = this._backendSel();
    if (be) return be.has(key);
    return vacs.some((v) => this._localRoomSel.get(v.entity + ":" + key) ?? false);
  }
  /** Merged mode: toggle a room across every shown vacuum that has it (one rectangle -> both controllers). */
  private _toggleRoomAcross(key: string, vacs: VacuumConfig[]): void {
    // docs/18 §7e follow-up (field report 2026-07-25): a manual pin
    // (`_cycleRoomPin` → `anyvac.pin_room`) only ever auto-clears once the
    // room is actually cleaned — pick a vacuum once, and it "sticks" through
    // every future selection until a clean happens, even across
    // deselect/reselect. Clearing it here too — the moment the room is
    // DEselected — gives the user an obvious, always-available way back to
    // auto: untick the room, tick it again. Both `kind` and `vacuum` omitted
    // from the call data is the documented unpin-both-passes shorthand
    // (`coordinator.set_room_pin`: "kind None = unpin the room entirely"),
    // same as a fresh room that was never pinned — deselecting clears
    // whatever dry/wet pins it had, not just one pass.
    // Computed from `_isRoomSelectedAny` BEFORE either selection-storage
    // path below mutates state, so it covers both the backend-tracked and
    // local-selection branches with one check.
    if (this._isRoomSelectedAny(key, vacs) && vacs.some((v) => this._intAttrs(v))) {
      void this._call("anyvac", "pin_room", { room: key });
    }
    if (this._backendSel()) { this._setBackendSel([key], "toggle"); return; }
    const target = !this._isRoomSelectedAny(key, vacs);
    const next = new Map(this._localRoomSel);
    for (const v of vacs) {
      if (this._roomsFor(v).some((r) => r.key === key)) next.set(v.entity + ":" + key, target);
    }
    this._localRoomSel = next;
    for (const v of vacs) this._saveRoomSel(v.entity);
  }

  // ── Auto mode: orchestrated cleans (naive fan-out v1) ─────────────────────
  /** All distinct room keys across vacuums. */
  private _allRoomKeys(): string[] {
    const keys = new Set<string>();
    for (const v of this._config.vacuums) for (const r of this._roomsFor(v)) keys.add(r.key);
    return [...keys];
  }
  // NOTE (docs/28 §3): `_planVacuums()` — "restrict the orchestrated plan to the
  // currently SHOWN vacuums" — lived here without a single caller and was deleted
  // 2026-08-08. The idea itself is still open, deliberately: hiding a robot on the
  // map (a display action) silently dropping it from a whole-home plan is a real
  // footgun in portrait, where hold-to-hide is easy to trigger. If it comes back it
  // needs that decision made first, not a dangling helper waiting to be wired up.
  // ── Clean intent → backend planner (kontrakt v2, docs/14 §3.7) ─────────────
  // `_v2Vacuums()` (the card's roles sent as a `vacuums` restriction) was
  // deleted in 1.66.0: the integration owns the roles and the planner uses
  // them whenever a call has no `vacuums` (roles.py) — so a Room Card, an
  // automation or a voice assistant get the same plan as this card.
  /** Rooms the backend plan (anyvac.plan) could NOT assign a robot to for the
   *  current mode — e.g. the mode needs a wet pass but every vacuum with a wet
   *  role (the integration's vacuum roles, 1.66.0) can't/didn't take the room.
   *  Found live 2026-07-18: a "Both" run where the card's `clean_type` config
   *  restricted wet to a single vacuum produced ZERO visible feedback when
   *  that vacuum's assignment came back empty — the user just watched dry
   *  finish and nothing else happen, with no error anywhere. This is derived
   *  from the SAME plan preview already fetched for the ETA/avatars (a
   *  selected room missing from `dryOf`/`wetOf` for a kind the mode requires
   *  IS the unassigned signal) — no new backend call, no new event plumbing.
   *  `plan.unassigned` also exists server-side (planner.py) but isn't needed
   *  here; that field is for `anyvac.plan`/`anyvac.clean` callers outside the
   *  card (automations), not for this. */
  private _unassignedRooms(selKeys: string[], mode: "dry" | "wet" | "both", hasInt: boolean): string[] {
    if (!hasInt || selKeys.length === 0) return [];
    const preview = this._planPreview;
    if (!preview || preview.key !== this._planKey(selKeys, mode)) return [];
    const needDry = mode !== "wet";
    const needWet = mode !== "dry";
    const out: string[] = [];
    for (const k of selKeys) {
      if (preview.skipped?.has(k)) continue;  // held by a room rule, not without a robot
      if ((needDry && !preview.dry.has(k)) || (needWet && !preview.wet.has(k))) out.push(k);
    }
    return out;
  }
  // `_v2Settings()` (each vacuum's active preset sent as `settings`) was
  // deleted in 1.67.0: the integration keeps the presets and the chosen one,
  // and the planner uses it whenever a call has no `settings` (presets.py) —
  // so a Room Card, an automation or a voice assistant clean with the same
  // settings as this card.
  /** Backend plan preview (anyvac.plan, response-only): room key -> vacuum entity,
   *  plus the sequence-aware ETA (docs/19) computed server-side from the real
   *  per-robot assignment + the Roborock app's room order (room_sequence). */
  @state() private _planPreview: {
    key: string; dry: Map<string, string>; wet: Map<string, string>;
    eta: number | null; unsequenced: string[];
    /** docs/44 F5: rooms in the backend timeline's order (earliest finish
     *  first) and each robot's first room — the start sequence's script. */
    order?: string[]; first?: Map<string, string>;
    /** docs/46 G2: minutes from start until each room's last pass is done. */
    finish?: Map<string, number>;
    /** docs/54 B3: ± minutes and the weakest estimate in the plan. */
    band?: number; conf?: string | null;
    /** docs/54 B1: rooms a room rule leaves out now → why. */
    skipped?: Map<string, Record<string, any>>;
    /** docs/57 §12 (1.81.0): mop robots that cannot mop right now → reason. */
    station?: Map<string, string>;
  } | null = null;
  private _planFetchKey = "";
  private _planFailedKey = "";
  /** Identity of a plan preview: everything the backend's answer depends on.
   *
   *  room_pins is part of it (not just selKeys/mode/roles) so that tapping an
   *  avatar to cycle a room's pin (_cycleRoomPin → anyvac.pin_room) invalidates
   *  the cached plan and re-fetches as soon as the backend's room_pins attribute
   *  updates — without it the dock avatar stayed stuck on the old assignment
   *  until something else (e.g. deselecting/reselecting the room) happened to
   *  change selKeys and force a refetch (field-caught 2026-07-23).
   *
   *  Extracted into one method 2026-08-08: `_unassignedRooms` built the same key
   *  inline but was never updated when room_pins was added here, so its
   *  three-element key could never equal this four-element one — it returned []
   *  unconditionally, silently disabling the whole unassigned-rooms warning
   *  (card 0.66.5: the red `mdi:robot-off` markers in dock rows, the dock footer
   *  summary and the landscape meta bar count). Both callers now share this, so
   *  they cannot drift apart again. */
  private _planKey(selKeys: string[], mode: "dry" | "wet" | "both"): string {
    // The effective roles stand in for the old `vacuums` restriction: a role
    // changed (here, in another card or in the options) re-fetches the plan.
    const roles = this._config.vacuums.map((v) => this._vacCleanType(v));
    // The chosen presets set passes (and so the times) of the plan.
    const presets = this._config.vacuums.map((v) => this._activePresetId(v));
    // docs/54 B1: a room rule that takes hold or lets go changes the plan.
    const held = selKeys.filter((k) => this._roomRules(k).some((r) => r.active));
    // docs/58 A18: a robot that cannot mop now (`mop_blocked`: empty tank, no
    // mop) or can again; and a job that ended (it may have taught new times).
    const blocked = this._config.vacuums.map((v) => (this._intAttrs(v)?.mop_blocked as string | null | undefined) ?? null);
    const job = !!this._jobProgress();
    return JSON.stringify([selKeys, mode, roles, presets, this._pinsAttr(), held, blocked, job]);
  }
  /** docs/57 §12 (1.81.0): words for a station reason (`station.py` REASONS). */
  private _stationText(reason: unknown): string {
    const t: Record<string, string> = {
      mop_missing: "the mop is not attached",
      water_box_missing: "the water tank is not in",
      water_shortage: "the robot is out of water",
      clean_water_empty: "the clean water tank is empty",
      clean_water_refill_error: "the clean water does not refill",
      dirty_water_full: "the dirty water tank is full",
      dirty_water_drain_error: "the dirty water does not drain",
      dirty_tank_open: "the dirty water tank is not closed",
      dock_tray_blocked: "the dock tray is full or blocked",
    };
    const key = String(reason ?? "");
    return t[key] ? this._t(t[key]) : key.replace(/_/g, " ");
  }

  /** docs/54 B3: "±N min" beside a finish time when the backend's band is
   *  at least 2 min; a dash while some room's time is still being learned
   *  (confidence none/low). The card computes nothing (docs/14). */
  private _etaBand(band: unknown, conf: unknown): unknown {
    if (conf === "none" || conf === "low") {
      return html`<span class="eta-band eta-band--learning" title=${this._t("Time estimates are still being learned")}>±–</span>`;
    }
    const n = typeof band === "number" ? Math.round(band) : 0;
    if (n < 2) return nothing;
    return html`<span class="eta-band" title=${this._t("How far the finish time can move")}>±${n} min</span>`;
  }
  private _fetchPlan(selKeys: string[], mode: "dry" | "wet" | "both"): void {
    const key = this._planKey(selKeys, mode);
    if (key === this._planFetchKey || (this._planRetry !== null && this._planFailedKey === key)) return;
    this._planFailedKey = "";
    this._planFetchKey = key;
    void (async () => {
      try {
        const res = await (this.hass as any).callService(
          "anyvac", "plan",
          { rooms: selKeys, mode },
          undefined, false, true,
        ) as { response?: { plan?: Record<string, any> } } | void;
        if (this._planFetchKey !== key) return;  // stale response
        const plan = (res as any)?.response?.plan ?? {};
        const inv = (m: Record<string, string[]> | undefined) => {
          const out = new Map<string, string>();
          for (const [ent, rooms] of Object.entries(m ?? {})) for (const r of rooms) out.set(r, ent);
          return out;
        };
        this._planPreview = {
          key, dry: inv(plan.dry), wet: inv(plan.wet),
          eta: typeof plan.eta_min === "number" ? plan.eta_min : null,
          unsequenced: Array.isArray(plan.unsequenced) ? plan.unsequenced : [],
          band: typeof plan.eta_band_min === "number" ? plan.eta_band_min : undefined,
          conf: typeof plan.confidence === "string" ? plan.confidence : null,
          skipped: new Map(((Array.isArray(plan.skipped) ? plan.skipped : []) as Array<Record<string, any>>)
            .map((x) => [String(x.room), x] as const)),
          station: new Map(Object.entries((plan.station ?? {}) as Record<string, string>)),
          ...planOrder(plan),
        };
      } catch (err) {
        console.warn("[anyvac-card] anyvac.plan preview failed:", err);
        if (this._planFetchKey !== key) return;
        // docs/58 A16: no answer is not "no robot for any room" (the red
        // markers) — forget the question and ask again in a moment. Typical
        // case: the card is open while Home Assistant starts.
        this._planFetchKey = "";
        this._planFailedKey = key;
        if (this._planRetry === null) {
          this._planRetry = window.setTimeout(() => { this._planRetry = null; this.requestUpdate(); }, PLAN_RETRY_MS);
        }
      }
    })();
  }
  /** Selection time estimate: prefer the backend's sequence-aware ETA (anyvac.plan,
   *  docs/19) when the integration is present; otherwise (degraded mode — no
   *  backend to ask) fall back to the rough client-side sum (docs/14 §8, direct
   *  vac.* calls / local estimates are the accepted degraded-mode behavior). */
  private _etaFor(selKeys: string[], mode: "dry" | "wet" | "both", hasInt: boolean): number {
    if (hasInt && selKeys.length) this._fetchPlan(selKeys, mode);
    const fromPlan = this._planPreview?.eta;
    if (hasInt && fromPlan != null) return fromPlan;
    return this._selEstMins(selKeys);
  }
  /** Send the clean intent — planning (capability, LPT assignment, segment resolve,
   *  dry→wet gating, repeat) is entirely backend-side now (anyvac.clean, docs/14
   *  §3.7). The old client-side plan builder + run_job assembly was deleted. */
  private async _runOrchestrated(roomKeys: string[], mode: "dry" | "wet" | "both"): Promise<void> {
    if (!roomKeys.length) return;
    // docs/44 F5: the service call goes out FIRST (synchronously, inside
    // `_call` before its first await); the start sequence only plays
    // alongside it and can never delay or gate the command.
    const sent = this._call("anyvac", "clean", {
      rooms: roomKeys,
      mode,
    });
    this._playStartSeq(roomKeys, mode);
    await sent;
  }

  /** docs/44 F5 (W7): after the hold-START, the planned rooms light up in the
   *  order of the backend's timeline and each robot's avatar flies onto its
   *  first room — the plan shown instead of described. ≤ 2.5 s, then the
   *  card simply is in its cleaning state. Needs the matching `anyvac.plan`
   *  preview (already fetched for the START label); without it — or on
   *  `legacy`, or with reduced motion — nothing plays. */
  private _playStartSeq(roomKeys: string[], mode: "dry" | "wet" | "both"): void {
    if (!this._themed() || this._reducedMotion()) return;
    const pv = this._planPreview;
    if (!pv || pv.key !== this._planKey(roomKeys, mode) || !pv.order?.length) return;
    const n = pv.order.length;
    const step = Math.min(START_SEQ_STEP_S, n > 1 ? START_SEQ_SPREAD_S / (n - 1) : START_SEQ_STEP_S);
    const id = (this._startSeq?.id ?? 0) + 1;
    this._startSeq = {
      id,
      delay: new Map(pv.order.map((r, i) => [r, +(i * step).toFixed(3)] as const)),
      first: [...(pv.first ?? new Map()).entries()].map(([entity, room]) => ({ entity, room })),
    };
    window.setTimeout(() => { if (this._startSeq?.id === id) this._startSeq = null; }, START_SEQ_TOTAL_MS);
  }

  private _reducedMotion(): boolean {
    if (this._config.reduce_motion) return true;
    try { return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false; } catch { return false; }
  }
  /** 1.47.0: how long the marker takes to drive the trail since the last
   *  position update (`marker_glide_s`), 0 when it should just jump. */
  private _glideS(): number {
    if (this._reducedMotion()) return 0;
    const v = Number(this._config.marker_glide_s ?? MARKER_GLIDE_DEFAULT_S);
    return Number.isFinite(v) ? Math.min(MARKER_GLIDE_MAX_S, Math.max(0, v)) : MARKER_GLIDE_DEFAULT_S;
  }

  /** 1.47.0: start the glides `_renderVectorLayers` queued. Compositor-driven
   *  transform keyframes (one per trail vertex, offset by arc length → even
   *  speed); no per-frame JS. The element's own inline transform already
   *  holds the final position, so the animation (fill: none) simply ends
   *  there. A position landing mid-glide continues from where the marker IS
   *  (rest of the old route + the new one) instead of snapping. */
  private _runMarkerGlides(): void {
    for (const id of this._markerStops) {
      this._markerAnims.get(id)?.anim.cancel();
      this._markerAnims.delete(id);
    }
    this._markerStops.clear();
    if (!this._markerMoves.size) return;
    const dur = this._glideS() * 1000;
    for (const [id, mv] of this._markerMoves) {
      const el = this.renderRoot.querySelector(`.avc-marker[data-mk="${CSS.escape(id)}"]`) as (SVGGElement & { animate?: unknown }) | null;
      if (!el || typeof el.animate !== "function" || !(dur > 0)) continue;
      let route = mv.route;
      const run = this._markerAnims.get(id);
      if (run) {
        const st = run.anim.playState;
        if (st === "running" || st === "paused") {
          const total = Number((run.anim.effect as KeyframeEffect | null)?.getTiming().duration) || dur;
          const at = pointAtFraction(run.route, Number(run.anim.currentTime ?? 0) / total);
          route = [at.pt, ...run.route.slice(at.next), ...route];
        }
        run.anim.cancel();
      }
      const anim = el.animate(glideKeyframes(route, mv.digits), { duration: dur, easing: "linear", fill: "none" });
      this._markerAnims.set(id, { anim, route });
    }
    this._markerMoves.clear();
  }


  /** The avatars' flight (merged map): from just outside the map's bottom edge
   *  AS SEEN ON SCREEN — un-rotated into the wrap's own frame, so a rotated
   *  or flipped map still launches them from below — onto the centre of each
   *  robot's first room. Counter-rotated so the avatar stays upright. */
  private _renderStartSeqAvatars(defs: Array<{ r: RoomConfig; v: VacuumConfig }>) {
    const seq = this._startSeq;
    if (!seq || !seq.first.length) return nothing;
    const d = this._unrotateDelta(0, 1);
    const fx = 50 + d.dx * 62, fy = 50 + d.dy * 62;
    // Robots sharing a first room land side by side (screen-horizontal), not
    // on top of each other.
    const side = this._unrotateDelta(1, 0);
    const perRoom = new Map<string, number>();
    for (const f of seq.first) perRoom.set(f.room, (perRoom.get(f.room) ?? 0) + 1);
    const seen = new Map<string, number>();
    return html`${seq.first.map(({ entity, room }, k) => {
      const vac = this._config.vacuums.find((v) => v.entity === entity);
      const def = defs.find(({ r }) => r.key === room);
      if (!vac || !def || def.r.map_x === undefined || def.r.map_y === undefined) return nothing;
      const j = seen.get(room) ?? 0;
      seen.set(room, j + 1);
      const off = (j - ((perRoom.get(room) ?? 1) - 1) / 2) * 40;
      return html`<div class="seq-avatar" style=${styleMap({
          "--fx": fx.toFixed(2) + "%", "--fy": fy.toFixed(2) + "%",
          "--tx": def.r.map_x + "%", "--ty": def.r.map_y + "%",
          marginLeft: Math.round(side.dx * off) + "px", marginTop: Math.round(side.dy * off) + "px",
          "--c": this._color(vac), animationDelay: (0.2 + k * 0.12).toFixed(2) + "s",
        })} data-entity=${entity} data-room=${room}>
        <span class="seq-avatar-in">${vac.image
          ? html`<img src=${vac.image} alt="" />`
          : html`<ha-icon icon="mdi:robot-vacuum"></ha-icon>`}</span>
      </div>`;
    })}`;
  }
  /** Select a global preset (does NOT run): set the plan mode + apply its room scope,
   *  so the plan preview reflects it. The user runs it via the plan's "Start · hold". */
  private _selectGlobalPreset(gp: GlobalPreset): void {
    this._activeGlobalPreset = gp.id;
    if (gp.mode) this._planMode = gp.mode;
    if (gp.scope === "all" || Array.isArray(gp.scope)) {
      const keys = gp.scope === "all" ? this._allRoomKeys() : gp.scope;
      // Backend-shared selection first (docs/14 §3.11); local only without integration.
      if (this._backendSel()) { this._setBackendSel(keys, "set"); return; }
      const sel = new Map(this._localRoomSel);
      for (const v of this._config.vacuums) for (const r of this._roomsFor(v)) sel.delete(v.entity + ":" + r.key);
      for (const k of keys) for (const v of this._config.vacuums) {
        if (this._roomsFor(v).some((r) => r.key === k)) sel.set(v.entity + ":" + k, true);
      }
      this._localRoomSel = sel;
      for (const v of this._config.vacuums) this._saveRoomSel(v.entity);
    }
    // scope "select" → keep the user's current room selection
  }
  /** Two-letter abbreviation for a vacuum (fallback when no icon). */
  private _vacAbbrev(vac: VacuumConfig): string {
    const n = vac.name ?? vac.entity.split(".")[1] ?? "";
    return (n.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "??").toUpperCase();
  }
  /** Plan preview: per selected room, which vacuum cleans it dry / wet, with a
   *  dry/wet/both mode toggle and a hold-to-run button. Reacts to the selected
   *  (held) vacuum badges and the currently selected rooms. */
  private _renderPlanPreview() {
    if (this._config.ui_mode !== "auto") return nothing;
    const selKeys = this._allRoomKeys().filter((k) => this._isRoomSelectedAny(k, this._config.vacuums));
    if (!selKeys.length) return nothing;
    const mode = this._planMode;
    const apLabel = (this._config.global_presets ?? []).find((g) => g.id === this._activeGlobalPreset)?.label;
    const showDry = mode === "dry" || mode === "both";
    const showWet = mode === "wet" || mode === "both";
    // The preview is the BACKEND's real assignment (anyvac.plan, response-only) —
    // the card no longer computes plans locally (docs/14 §3.7). Debounced by key;
    // until the response lands the cells show "—".
    this._fetchPlan(selKeys, mode);
    const dryOf = this._planPreview?.dry ?? new Map<string, string>();
    const wetOf = this._planPreview?.wet ?? new Map<string, string>();
    const roomDef = (k: string) => {
      for (const v of this._config.vacuums) { const r = this._roomsFor(v).find((x) => x.key === k); if (r) return r; }
      return undefined;
    };
    const cell = (entity?: string) => {
      const v = this._config.vacuums.find((x) => x.entity === entity);
      if (!v) return html`<span style="font-size:var(--avc-th-fs-xs,11px);opacity:.25">—</span>`;
      const c = this._color(v);
      return html`<span style="display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:17px;padding:0 5px;border-radius:var(--avc-th-r-pill,9px);font-size:var(--avc-th-fs-xs,10px);font-weight:700;color:rgb(var(--avc-ink-rgb));background:${c}30;border:1px solid ${c}">${this._vacAbbrev(v)}</span>`;
    };
    const modeBtn = (m: "dry" | "wet" | "both", label: string) => {
      const on = mode === m;
      return html`<button @click=${(e: Event) => { e.stopPropagation(); this._planMode = m; }}
        style="padding:2px 8px;border-radius:var(--avc-th-r-m,8px);font-size:var(--avc-th-fs-xs,10px);font-weight:700;cursor:pointer;font-family:inherit;border:1px solid ${on ? "rgba(var(--avc-ink-rgb),0.5)" : "rgba(var(--avc-ink-rgb),0.15)"};background:${on ? "rgba(var(--avc-ink-rgb),0.12)" : "transparent"};color:${on ? "rgb(var(--avc-ink-rgb))" : "rgba(var(--avc-ink-rgb),0.72)"}">${this._t(label)}</button>`;
    };
    const runHid = "plan-run";
    return html`
      <div style="margin:0 4px 6px;padding:6px 8px;background:rgba(var(--avc-ink-rgb),0.03);border:1px solid rgba(var(--avc-ink-rgb),0.08);border-radius:var(--avc-th-r-l,12px);display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <span style="font-size:var(--avc-th-fs-xs,9px);font-weight:600;letter-spacing:.6px;color:rgba(var(--avc-ink-rgb),.35)">CLEAN PLAN${apLabel ? " · " + apLabel.toUpperCase() : ""}</span>
          <div style="display:flex;gap:4px">${modeBtn("dry", "Dry")}${modeBtn("wet", "Wet")}${modeBtn("both", "Both")}</div>
        </div>
        <div style="display:flex;gap:6px;overflow-x:auto;align-items:center">
          <div style="display:flex;flex-direction:column;gap:3px;align-items:center;flex-shrink:0;padding-right:2px">
            <span style="height:18px"></span>
            ${showDry ? html`<ha-icon icon="mdi:broom" style="--mdc-icon-size:14px;color:rgba(var(--avc-ink-rgb),.4)"></ha-icon>` : nothing}
            ${showWet ? html`<ha-icon icon="mdi:water" style="--mdc-icon-size:14px;color:rgba(var(--avc-info-rgb),.7)"></ha-icon>` : nothing}
          </div>
          ${selKeys.map((k) => {
            const r = roomDef(k);
            return html`<div style="display:flex;flex-direction:column;align-items:center;gap:3px;min-width:32px;flex-shrink:0" title=${r?.name ?? k}>
              <ha-icon icon=${r?.icon || "mdi:floor-plan"} style="--mdc-icon-size:18px;color:rgba(var(--avc-ink-rgb),.7)"></ha-icon>
              ${showDry ? cell(dryOf.get(k)) : nothing}
              ${showWet ? cell(wetOf.get(k)) : nothing}
            </div>`;
          })}
        </div>
        <button class="action-btn ${this._holdId === runHid ? "action-btn--holding" : ""}"
          style="flex:0 0 auto;align-self:flex-end;flex-direction:row;gap:6px;padding:7px 16px;background:rgba(var(--avc-ok-rgb),0.14);border:1px solid rgba(var(--avc-ok-rgb),0.55);color:rgb(var(--avc-ink-rgb))"
          @pointerdown=${this._holdStart(runHid, () => this._runOrchestrated(selKeys, this._planMode))}
          @pointermove=${this._holdMove}
          @pointerup=${this._holdEnd}
          @pointerleave=${this._holdEnd}
          @pointercancel=${this._holdEnd}>
          <div class="hold-ring"></div>
          <ha-icon icon="mdi:play" style="--mdc-icon-size:18px"></ha-icon>
          <span style="font-size:var(--avc-th-fs-s,12px)">Start · hold</span>
        </button>
      </div>
    `;
  }
  private _renderAutoBar() {
    if (this._config.ui_mode !== "auto") return nothing;
    const gps = this._config.global_presets ?? [];
    if (!gps.length) return nothing;
    return html`
      <div style="display:flex;flex-wrap:wrap;gap:8px;padding:2px 4px 4px">
        ${gps.map((gp) => {
          const active = this._activeGlobalPreset === gp.id;
          return html`<button
            @click=${() => this._selectGlobalPreset(gp)}
            style="flex:0 1 auto;min-width:128px;display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:10px;padding:9px 14px;border-radius:var(--avc-th-r-m,14px);cursor:pointer;font-family:inherit;color:rgb(var(--avc-ink-rgb));background:${active ? "rgba(var(--avc-ok-rgb),0.14)" : "rgba(var(--avc-ink-rgb),0.05)"};border:1px solid ${active ? "rgba(var(--avc-ok-rgb),0.6)" : "rgba(var(--avc-ink-rgb),0.12)"}">
            <ha-icon icon=${gp.icon || "mdi:robot-vacuum-variant"} style="--mdc-icon-size:24px"></ha-icon>
            <div style="display:flex;flex-direction:column;align-items:flex-start;line-height:1.15">
              <span style="font-size:var(--avc-th-fs-m,13px);font-weight:700">${gp.label}</span>
              <small style="font-size:var(--avc-th-fs-xs,9px);font-weight:600;letter-spacing:.4px;color:rgba(var(--avc-ink-rgb),0.4)">${
                gp.scope === "all" ? "WHOLE HOME" : gp.scope === "select" ? "SELECTED" : "ROOMS"
              }${gp.mode ? " · " + (gp.mode === "dry" ? "DRY" : gp.mode === "wet" ? "WET" : "BOTH") : ""}</small>
            </div>
          </button>`;
        })}
      </div>
    `;
  }

  // ── Dock & START regions (docs/18 Fáze B) ────────────────────────────────

  /** Shared per-room, per-pass vacuum pins from the integration sensor
   *  (anyvac.pin_room). Per-kind since 2026-07-25 — dry and wet are stored
   *  independently, see `_cycleRoomPin`. Only consumed here as a plan-preview
   *  cache-key input (any change must trigger a refetch), so its exact shape
   *  doesn't otherwise matter to callers. */
  private _pinsAttr(): Record<string, { dry?: string; wet?: string }> {
    const ent = this._selSensor();
    const rp = ent ? (this.hass.states[ent]?.attributes?.room_pins as Record<string, { dry?: string; wet?: string }> | undefined) : undefined;
    return rp && typeof rp === "object" ? rp : {};
  }
  /** Vacuums that could clean this room for the given pass (know the room key
   *  AND are actually capable of that clean type). Field-caught 2026-07-25:
   *  a fleet where no single vacuum can do both (dry-only S6/S7 + a wet-only
   *  S8, this user's real setup) broke pin-cycling if candidates weren't
   *  type-filtered — see `_cycleRoomPin` for the full failure mode. */
  private _pinCandidates(key: string, kind: "dry" | "wet"): VacuumConfig[] {
    return this._config.vacuums.filter(
      (v) => this._roomsFor(v).some((r) => r.key === key) && this._vacCleanType(v)[kind],
    );
  }
  /** Cycle the room's DRY or WET assignment: vac1 → vac2 → … → vac1 (docs/18
   *  §7e, simplified 2026-07-23 — field feedback: the old auto→vac1→vac2→auto
   *  cycle's "pinned" indicator (a 1.5px ring + a 10px pin glyph inside a 17px
   *  chip) was practically unreadable, and the auto/pinned distinction itself
   *  wasn't a concept the user found useful — tap just reassigns to the next
   *  candidate, full stop; a room with only one capable vacuum has nothing to
   *  cycle to, so the tap handler isn't even attached (see `_pinCandidates`).
   *  Still stored backend-side (anyvac.pin_room) so every browser sees the same
   *  override, and the planner still auto-clears it after the room is cleaned
   *  (docs/18 §7e) — only the manual "back to auto" UI step is gone, not the
   *  automatic one.
   *
   *  `kind` (2026-07-25 fix): the dry chip and the wet chip must cycle
   *  independently, each only among vacuums capable of THAT type — before
   *  this fix both chips cycled through every vacuum that merely knows the
   *  room, capability-blind. At the time, `room_pins` was also still a single
   *  per-room override (one vacuum, not one per type), so cycling the dry
   *  chip through a fleet that includes a wet-only vacuum could silently pin
   *  the room to that wet-only vacuum: the dry display ignored it (can't
   *  dry-clean) and kept showing the old assignee — no visible change —
   *  while the wet chip's own display jumped to it unannounced. Worse, if
   *  that wet-only vacuum was ALREADY the stored pin, cycling the dry chip
   *  was a permanent fixed point: shown (dry-capable, one slot before the
   *  wet-only one in candidate order) always resolved to the same "next" =
   *  the wet-only vacuum = the pin's current value already, so nothing ever
   *  changed no matter how many times you tapped (field report 2026-07-25,
   *  reproduced live: dry-only-fleet room stuck on a wet-only pin for Living
   *  room while other rooms merely looked flaky/needed a manual refresh —
   *  same root cause, different coincidence of indices). Filtering
   *  candidates by `kind` up front removed the cross-type write for THIS
   *  chip's own tap.
   *
   *  Same-day follow-up: filtering candidates alone didn't stop the dry and
   *  wet chip from clobbering EACH OTHER, since both still wrote the same
   *  single `room_pins[room]` value — pinning dry then pinning wet (or vice
   *  versa) silently discarded whichever was set first, and the planner's
   *  automatic-fallback WARNING for the now-mismatched pass fired on every
   *  plan/clean call for that room (visible in the HA log as "pin X -> Y not
   *  applicable for Z pass"). `room_pins` and `anyvac.pin_room` are now
   *  per-kind ({room: {dry, wet}}, backend `coordinator.set_room_pin`/
   *  `planner._pin_for_kind`) — dry and wet are genuinely independent, no
   *  fallback needed for a correctly-pinned fleet like this one.
   *
   *  `shown` is the vacuum the tapped chip is CURRENTLY displaying — i.e. the
   *  planner's live assignment (auto or already-pinned), not the raw
   *  `room_pins` store. Cycling from the stored pin instead of the displayed
   *  value was the bug reported 2026-07-23: right after a room is selected
   *  there's usually no stored pin yet, so the first tap resolved index -1 →
   *  candidate 0 — which is a no-op whenever candidate 0 happens to already be
   *  the auto-assigned (displayed) vacuum, making the cycle feel random
   *  (S6→S7→S6→S6→S7). Cycling from what's actually shown always advances by
   *  exactly one candidate on every tap. */
  private _cycleRoomPin(key: string, kind: "dry" | "wet", shown: string | undefined): void {
    const cands = this._pinCandidates(key, kind);
    if (cands.length < 2) return; // nothing to switch to
    const idx = cands.findIndex((v) => v.entity === shown);
    const next = cands[(idx + 1) % cands.length];
    void this._call("anyvac", "pin_room", { room: key, kind, vacuum: next.entity });
  }
  /** Small vacuum-abbrev chip showing who's assigned to clean this room/pass. */
  private _vacChip(entity: string | undefined, onTap?: (e: Event) => void) {
    const v = this._config.vacuums.find((x) => x.entity === entity);
    if (!v) {
      return html`<span class="dock-chip dock-chip--empty" @click=${onTap ?? nothing}>—</span>`;
    }
    const c = this._color(v);
    return html`<span class="dock-chip"
      style="color:rgb(var(--avc-ink-rgb));background:${c}30;border-color:${c}"
      title=${(v.name ?? v.entity) + (onTap ? " · tap to assign a different vacuum" : "")}
      @click=${onTap ?? nothing}>${this._vacAbbrev(v)}</span>`;
  }

  /** DEGRADED-MODE FALLBACK ONLY (no integration → no backend to ask): per room
   *  the worst (max) estimate across vacuums, summed with no notion of sequence,
   *  parallelism or dry→wet gating. With the integration present, `_etaFor` uses
   *  the backend's sequence-aware `eta_min` instead (docs/19) — this function
   *  assumes a simultaneous dry/wet start, which is wrong, but there is no
   *  backend to compute the real timeline for in degraded mode. */
  private _selEstMins(selKeys: string[]): number {
    let sum = 0;
    for (const k of selKeys) {
      let best = 0;
      for (const v of this._config.vacuums) {
        const r = this._roomsFor(v).find((x) => x.key === k);
        if (r) best = Math.max(best, this._roomCleanMins(r, v));
      }
      sum += best;
    }
    return Math.round(sum);
  }
  /** Dock region (docs/12 §3 + docs/18 §3): selection, plan preview and pinning in
   *  one block. Row = room (tap toggles selection); the avatar shows the BACKEND's
   *  real assignment per pass; tapping the avatar cycles the room's vacuum pin.
   *  `withRun` adds the orchestrated run footer (landscape — no `start` region). */
  /** Emergency manual-control strip (portrait-only, docs/19 follow-up): small
   *  icon-only vacuum buttons at the top of the dock column, spread across the
   *  full width (one equal-width slot per vacuum, same idea as the mode
   *  buttons in `.dock-head` right below). Tap opens that vacuum's more-info
   *  dialog (glanceable status, not a pseudo-controller — docs/18 §10b field
   *  note). Hold toggles it in/out of `_shownSet` — merged mode's map DOES
   *  filter its overlaid map/path/room layers by `_shownSet` (`_renderMergedMap`),
   *  so this is a real "hide this robot's clutter off the shared floorplan"
   *  action (field feedback 2026-07-17: 3 overlaid maps in portrait is too
   *  much to read at once), not just a focus switch — deliberately NOT routed
   *  through `_toggleShown`, whose portrait branch collapses to a single
   *  shown vacuum (that's for split mode's per-vacuum status-card focus,
   *  docs/18 §7b, a different concern). Landscape keeps the full `picker`
   *  region instead (name + live status, docs/19 A5). */
  private _renderVacuumIconStrip() {
    if (this._profile !== "portrait") return nothing;
    const vacs = this._config.vacuums;
    if (!vacs.length) return nothing;
    return html`
      <div class="vac-icon-strip">
        ${vacs.map((v, i) => {
          const shown = this._shownSet.has(i);
          const holdId = "vacicon-" + i;
          const holding = this._holdId === holdId;
          return html`
            <div class="vac-icon-slot">
              <button class="vac-icon-btn ${holding ? "vac-icon-btn--holding" : ""} ${shown ? "" : "vac-icon-btn--hidden"}"
                style=${styleMap({ borderColor: this._statusInfo(v)[1] })}
                @pointerdown=${(e: PointerEvent) => {
                  e.preventDefault();
                  this._cancelHold();
                  this._holdId = holdId;
                  this._holdTimer = setTimeout(() => {
                    this._holdTimer = null;
                    this._holdId = null;
                    this._toggleShownMulti(i);
                  }, HOLD_DURATION_MS);
                }}
                @pointerup=${() => {
                  if (this._holdTimer !== null) {
                    this._cancelHold();
                    // docs/44 F2: tap opens the robot sheet (which carries the
                    // HA more-info escape hatch as its (i) button).
                    this._robotSheet = i;
                  } else {
                    this._holdId = null;
                  }
                }}
                @pointerleave=${this._holdEnd}
                @pointercancel=${this._holdEnd}
                title=${v.name ?? v.entity} aria-label=${v.name ?? v.entity}
                aria-pressed=${shown ? "true" : "false"}>
                <div class="hold-ring"></div>
                ${v.image
                  ? html`<img src=${v.image} alt="" />`
                  : html`<ha-icon icon="mdi:robot-vacuum" style=${styleMap({ color: this._color(v) })}></ha-icon>`}
                ${this._attnDot(v)}
              </button>
            </div>
          `;
        })}
      </div>
    `;
  }

  /** docs/44 F3: is the portrait split column rendered as the rail? */
  private _isRail(): boolean {
    return this._profile === "portrait" && !!this._config.layout && this._themed()
      && !this._config.debug_dense_dock && !this._stackTopology;
  }

  /** docs/44 F3 ("rail"): the portrait split column, top to bottom — one
   *  compact tile per robot, the selection / running-plan card, and a small
   *  tools grid pinned to the bottom. Replaces the icon strip + `dock-layers`
   *  row, which left most of the column empty (the reason `stackBias` had to
   *  be 1.5, docs/25 §7c). The START bar's mode / dock sheets take over the
   *  rail while open instead of being squeezed in below the tiles — still
   *  in-flow in the dock region, never a floating layer (docs/21 §5b). */
  private _renderRail(vacs: VacuumConfig[]) {
    if (this._modeSheetOpen) {
      return html`<div class="dock rail rail--sheet">${this._renderModeSheet()}</div>`;
    }
    return html`
      <div class="dock rail">
        <div class="rail-tiles">${vacs.map((v, i) => this._renderRailTile(v, i))}</div>
        ${this._renderRailPlan(vacs)}
        ${this._renderRailTools(vacs)}
      </div>`;
  }

  /** One robot in the rail. Same gestures as the icon strip it replaces: tap
   *  opens the robot sheet (F2), hold hides/shows the robot's layers on the
   *  shared map (`_toggleShownMulti`, deliberately not `_toggleShown`). */
  private _renderRailTile(v: VacuumConfig, i: number) {
    const shown = this._shownSet.has(i);
    const holdId = "vacicon-" + i;
    const holding = this._holdId === holdId;
    const name = this._vacName(v);
    const color = this._color(v);
    const cleaning = this._isCleaning(v);
    const [label, labelColor, statusIcon] = this._statusInfo(v);
    const errState = this._hasError(v) ? this.hass.states[this._ent(v, "error")!]?.state : null;
    const jv = (this._jobProgress()?.vacuums ?? {})[v.entity] as Record<string, any> | undefined;
    const crid = this._ent(v, "current_room");
    const crState = crid ? this.hass.states[crid]?.state : undefined;
    const room = (jv?.room as string | undefined)
      ?? (cleaning && crState && crState !== "unknown" && crState !== "unavailable" ? crState : undefined);
    const pct = typeof jv?.pct === "number" ? jv.pct : cleaning ? this._progress(v) : null;
    const bat = this._battery(v);
    const sub = errState ? errState : room ? room : bat !== null ? bat + "\u2009%" : "";
    return html`
      <button class="rail-tile ${holding ? "rail-tile--holding" : ""} ${shown ? "" : "rail-tile--hidden"} ${cleaning ? "rail-tile--live" : ""}"
        style=${styleMap({ "--vac": color })}
        @pointerdown=${(e: PointerEvent) => {
          e.preventDefault();
          this._cancelHold();
          this._holdId = holdId;
          this._holdTimer = setTimeout(() => {
            this._holdTimer = null;
            this._holdId = null;
            this._toggleShownMulti(i);
          }, HOLD_DURATION_MS);
        }}
        @pointerup=${() => {
          if (this._holdTimer !== null) { this._cancelHold(); this._robotSheet = i; }
          else this._holdId = null;
        }}
        @keydown=${(e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._robotSheet = i; } }}
        @pointerleave=${this._holdEnd}
        @pointercancel=${this._holdEnd}
        title=${this._t(shown ? "{name} — tap for controls, hold to hide it on the map" : "{name} — tap for controls, hold to show it on the map", { name })}
        aria-label=${this._t("{name} — open controls", { name })} aria-pressed=${shown ? "true" : "false"}>
        <div class="hold-ring"></div>
        ${this._renderBattRing(v, 36)}
        <span class="rail-tile-text">
          <span class="rail-tile-name">${name}${shown ? nothing : html`<ha-icon icon="mdi:eye-off-outline"></ha-icon>`}</span>
          <span class="tile-status" style=${styleMap({ color: errState ? "rgb(var(--avc-err-rgb))" : labelColor })}>
            <ha-icon icon=${errState ? "mdi:alert-circle-outline" : statusIcon}></ha-icon>${label}
          </span>
          ${sub ? html`<span class="tile-sub">${sub}</span>` : nothing}
        </span>
        ${cleaning && pct !== null ? html`<span class="rail-tile-bar"><span style=${styleMap({ width: Math.min(100, pct) + "%" })}></span></span>` : nothing}
      </button>`;
  }

  /** Middle card of the rail. While an orchestrated job runs it lists the
   *  job's passes exactly as the integration publishes them (`job_progress`,
   *  docs/14 — no local re-planning); otherwise it states what START will
   *  clean: the picked rooms (with Clear) or the whole home. */
  private _renderRailPlan(vacs: VacuumConfig[]) {
    const hasInt = vacs.some((v) => this._intAttrs(v));
    const jp = this._jobProgress();
    const byEnt = new Map(this._config.vacuums.map((v) => [v.entity, v] as const));
    if (jp && Array.isArray(jp.rooms)) {
      const rows = jp.rooms as Array<Record<string, any>>;
      const lanes = this._jobLanes(jp);
      const open = lanes ? () => { this._queueSheet = true; } : undefined;
      return html`
        <div class="rail-card rail-plan ${open ? "rail-plan--open" : ""}" role=${open ? "button" : nothing} tabindex=${open ? "0" : nothing}
          aria-label=${open ? this._t("Open the queue") : nothing}
          @click=${open ?? nothing}
          @keydown=${open ? (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } : nothing}>
          <div class="rail-card-head"><ha-icon icon="mdi:format-list-checks"></ha-icon><span>${this._t("Plan")}</span>
            <small>${this._t("{done} of {total} passes", { done: jp.passes_done ?? 0, total: jp.passes_total ?? rows.length })}</small></div>
          ${rows.map((r) => {
            const vc = byEnt.get(r.vacuum);
            const st = r.state === "done" ? "done" : r.state === "active" ? "active" : "queued";
            return html`
              <div class="rail-plan-row rail-plan-row--${st}">
                <ha-icon icon=${r.kind === "wet" ? "mdi:water" : "mdi:broom"} style=${styleMap({ color: vc ? this._color(vc) : "inherit" })}></ha-icon>
                <span class="rail-plan-name">${r.room}</span>
                ${st === "done" ? html`<ha-icon class="rail-plan-state" icon="mdi:check"></ha-icon>`
                  : st === "active" ? html`<b>${Math.round(Number(r.pct ?? 0))}\u2009%</b>` : nothing}
              </div>`;
          })}
        </div>`;
    }
    const keys = this._allRoomKeys();
    if (!keys.length) return nothing;
    const names = new Map(this._mergedRoomDefs(vacs).map(({ r }) => [r.key, r.name ?? r.key] as const));
    const selKeys = keys.filter((k) => this._isRoomSelectedAny(k, vacs));
    const runKeys = selKeys.length ? selKeys : keys;
    if (hasInt) this._fetchPlan(runKeys, this._planMode);
    const est = this._etaFor(runKeys, this._planMode, hasInt);
    const unassigned = this._unassignedRooms(runKeys, this._planMode, hasInt);
    return html`
      <div class="rail-card rail-sel">
        <div class="rail-card-head">
          <ha-icon icon=${selKeys.length ? "mdi:checkbox-multiple-marked-outline" : "mdi:home-outline"}></ha-icon>
          <span>${selKeys.length ? this._t("{n} {rooms}", { n: selKeys.length, rooms: this._pl(selKeys.length, "room|rooms") }) : this._t("Whole home")}</span>
          ${est ? html`<small>${this._t("~{n} min", { n: est })}</small>` : nothing}
        </div>
        ${selKeys.length
          ? html`<div class="rail-chips">${selKeys.map((k) => html`<span class="rail-chip">${names.get(k) ?? k}</span>`)}</div>
              <button class="mtbtn rail-clear" @click=${() => this._clearRoomSelection()}>
                <ha-icon icon="mdi:close"></ha-icon><span>${this._t("Clear")}</span></button>`
          : html`<span class="rail-hint">${this._t("Tap rooms on the map to pick them")}</span>`}
        ${unassigned.length && selKeys.length ? html`<span class="rail-warn"><ha-icon icon="mdi:robot-off"></ha-icon>${this._t("{n} without a robot for this mode", { n: unassigned.length })}</span>` : nothing}
      </div>`;
  }

  /** Bottom of the rail: map-view tools that portrait has no meta bar for —
   *  dry/wet trail visibility, refresh, flip and Align. Icon-only, labelled. */
  private _renderRailTools(vacs: VacuumConfig[]) {
    const withMap = vacs.filter((v) => this._mapEntityFor(v));
    const alignCand = this._alignCandidates(vacs);
    const refreshTap = (e: Event) => {
      const btn = e.currentTarget as HTMLElement;
      btn.classList.remove("mtbtn--spin");
      void btn.offsetWidth;
      btn.classList.add("mtbtn--spin");
      for (const v of withMap) this._refreshMap(v);
    };
    return html`
      <div class="rail-tools">
        ${this._renderLayerToggleCompact(vacs)}
        ${this._renderSpToggle(vacs, true)}
        ${this._renderObsToggle(vacs, true)}
        ${withMap.length ? html`<button class="mtbtn mtbtn--icon" title=${this._t("Refresh map")} aria-label=${this._t("Refresh map")} @click=${refreshTap}>
            <ha-icon icon="mdi:refresh"></ha-icon></button>` : nothing}
        ${this._config.layout ? html`<button class="mtbtn mtbtn--icon ${this._flipEff ? "on" : ""}"
            title=${this._t("Flip map 180° for this screen (this session only)")} aria-label=${this._t("Flip map")}
            aria-pressed=${this._flipEff ? "true" : "false"} @click=${() => this._toggleFlipLive()}>
            <ha-icon icon="mdi:flip-vertical"></ha-icon></button>` : nothing}
        ${alignCand.length ? html`<button class="mtbtn mtbtn--icon" title=${this._t("Align — full-screen manual floorplan seating")} aria-label=${this._t("Align")}
            @click=${() => this._requestVisualEditor(alignCand[0])}>
            <ha-icon icon="mdi:vector-square-edit"></ha-icon></button>` : nothing}
      </div>`;
  }

  /** Clear every explicit room pick (the rail's Clear button). Mirrors what
   *  deselecting each room by hand does, including dropping manual pins
   *  (`_toggleRoomAcross`), but as one backend call when selection is shared. */
  private _clearRoomSelection(): void {
    const vacs = this._config.vacuums;
    const sel = this._allRoomKeys().filter((k) => this._isRoomSelectedAny(k, vacs));
    if (!sel.length) return;
    if (this._backendSel()) {
      if (vacs.some((v) => this._intAttrs(v))) for (const k of sel) void this._call("anyvac", "pin_room", { room: k });
      this._setBackendSel([], "clear");
      return;
    }
    for (const k of sel) this._toggleRoomAcross(k, vacs);
  }

  /** `withPicker` (v1.1.0 follow-up, docs/33): the landscape vacuum picker
   *  used to be its own grid region, sitting in a SEPARATE row above dock —
   *  `status` spanned both rows so its column height matched theirs
   *  combined, but that span inflated the picker's row past its own short
   *  content whenever status was taller, leaving a visible gap between the
   *  picker pills and the room list below (field-caught 2026-08-03). Now
   *  picker renders as the first thing INSIDE dock instead, so both are one
   *  naturally-stacked flow with no cross-row sizing to create a gap.
   *  Gated on the CALLER checking `!("picker" in prof.place)` — a manual
   *  config that still explicitly places its own `picker` region keeps
   *  getting that (unchanged), and doesn't also get a duplicate here. */
  private _renderDock(withRun: boolean, withPicker = false) {
    const vacs = this._config.vacuums;
    // docs/44 F3: portrait split column = the rail in every non-legacy theme.
    // Stack keeps its full-width row, landscape its picker + room list, and
    // `debug_dense_dock` (§7e) its dense view.
    if (this._isRail()) return this._renderRail(vacs);
    // docs/46 G2: the landscape column answers "what happens when I press
    // START" — mode, the plan, START. `legacy` and `debug_dense_dock` keep the
    // old picker + room list (same split as the F3 rail).
    if (withRun && this._usesPlanColumn()) return this._renderPlanColumn(vacs);
    const rooms = this._mergedRoomDefs(vacs);
    // Room-less configs (e.g. a fresh install before any rooms exist, docs/30)
    // used to make the WHOLE picker region disappear too, back when picker
    // was its own independent grid region — now that it renders from inside
    // here (see `withPicker` doc above), bail out only on the room-list
    // content, not on the picker/icon-strip above it, so it doesn't regress
    // that case. Mirrors the main return's `withPicker` + icon-strip pair
    // below (each self-gates to its own profile, so exactly one renders).
    if (!rooms.length)
      return html`${withPicker ? this._renderVacuumPicker() : nothing}${this._renderVacuumIconStrip()}`;
    const hasInt = vacs.some((v) => this._intAttrs(v));
    const mode = this._planMode;
    const selKeys = this._allRoomKeys().filter((k) => this._isRoomSelectedAny(k, vacs));
    // docs/25 §5: no explicit selection = whole home, not an empty plan. Feeds
    // the footer run button/ETA below; per-row "selected" styling stays tied
    // to explicit selKeys, so this doesn't make every row look hand-picked.
    const runKeys = selKeys.length ? selKeys : this._allRoomKeys();
    if (hasInt && runKeys.length) this._fetchPlan(runKeys, mode);
    const dryOf = this._planPreview?.dry ?? new Map<string, string>();
    const wetOf = this._planPreview?.wet ?? new Map<string, string>();
    // Sequence hint (docs/19 follow-up, TODO #2) — see _renderMetaBar for the
    // same idea in the landscape meta bar; here it's per-row instead of a count.
    const unsequenced = new Set(hasInt ? (this._planPreview?.unsequenced ?? []) : []);
    const unassigned = new Set(this._unassignedRooms(runKeys, mode, hasInt));
    const showDry = mode !== "wet";
    const showWet = mode !== "dry";
    const badge = (d: number | null) => (d === null ? "—" : d < 1 ? "<1d" : Math.round(d) + "d");
    const modeBtn = (m: "dry" | "wet" | "both", icon: string, label: string) => html`
      <button class="dock-mode ${mode === m ? "on" : ""}"
        @click=${(e: Event) => { e.stopPropagation(); this._planMode = m; }}>
        <ha-icon icon=${icon}></ha-icon><span>${this._t(label)}</span>
      </button>`;
    const runHid = "dock-run";
    // docs/25 §7c (field diskuze 2026-07-24): portrait cockpit minimalism drops
    // the permanent room list — selection stays map-tap-only, per-room detail
    // (age/pin) moves to hold-to-inspect on the room (§7b, not yet shipped).
    // `debug_dense_dock` (§7e) is the escape hatch back to today's dense view.
    // Deliberately a SEPARATE flag from `debug_room_progress` (field-caught
    // 2026-07-24: a user who keeps `debug_room_progress` on for coverage-%
    // debugging — the map gauges it draws, `_renderRoomGauge`, are dock-
    // independent — would otherwise never see the new minimalist cockpit at
    // all, defeating the point of shipping it). Landscape's dock/picker
    // sidebar is a separate, established design (docs/18/19 A5) and keeps the
    // room list unconditionally — this gate only ever hides it in portrait.
    const showRoomList = this._profile !== "portrait" || !!this._config.debug_dense_dock;
    const themedRows = this._themed();
    return html`
      <div class="dock">
        ${withPicker ? this._renderVacuumPicker() : nothing}
        ${this._renderVacuumIconStrip()}
        ${/* Dry/wet PATH visibility on the map (view_layers) — a different concern
             from the dock-mode buttons below (which pick what to CLEAN). Landscape
             already gets this from the meta bar's `tools` region (docs/19 A4), but
             portrait has no `tools` region at all, so it silently had no way to
             toggle path visibility (field feedback 2026-07-17). Reuses the same
             compact toggle, just placed in the dock column instead of a meta bar. */
          this._profile === "portrait" ? html`
            <div class="dock-layers">${this._renderLayerToggleCompact(vacs)}${this._renderSpToggle(vacs)}${this._renderObsToggle(vacs)}
              ${this._config.layout ? html`<button class="mtbtn ${this._flipEff ? "on" : ""}"
                  title=${this._t("Flip map 180° for this screen (this session only)")} aria-label=${this._t("Flip map")}
                  aria-pressed=${this._flipEff ? "true" : "false"}
                  @click=${() => this._toggleFlipLive()}>
                <ha-icon icon="mdi:flip-vertical"></ha-icon>
              </button>` : nothing}
              ${(() => {
                const alignCand = this._alignCandidates(vacs);
                return alignCand.length ? html`<button class="mtbtn" title=${this._t("Align — full-screen manual floorplan seating")}
                    @click=${() => this._requestVisualEditor(alignCand[0])}>
                  <ha-icon icon="mdi:vector-square-edit"></ha-icon>
                </button>` : nothing;
              })()}
            </div>
          ` : nothing}
        ${withRun ? html`
          <div class="dock-head">
            ${modeBtn("dry", "mdi:broom", "Dry")}${modeBtn("wet", "mdi:water", "Wet")}${modeBtn("both", "mdi:water-plus", "Both")}
          </div>` : nothing}
        ${this._renderModeSheet()}
        ${!showRoomList ? nothing : html`<div class="dock-rows">
          ${rooms.map(({ r, v }) => {
            const rec = this._intRoomRec(v, r);
            const dry = this._ageDaysFromIso(rec?.dry);
            const wet = this._ageDaysFromIso(rec?.wet);
            const cov = this._roomCoverageRec(v, r);
            // docs/44 F1 (K6): themed rows only show coverage when it's actually
            // informative (< 100 %); "—"/100 % on every row was pure noise.
            const covBadge = (pct: number | null | undefined) => themedRows
              ? (pct == null || pct >= 100 ? "" : pct + "%")
              : (pct == null ? "—" : pct + "%");
            const sel = this._isRoomSelectedAny(r.key, vacs);
            // Cycle relative to what THIS chip currently shows (dry vs. wet
            // can differ), not the raw pin store — see _cycleRoomPin. Each
            // chip cycles only among vacuums capable of ITS OWN type
            // (2026-07-25 fix) — a room with dry-only + wet-only vacuums
            // must not let the dry chip's cycle land on the wet-only one.
            const canCycleDry = this._pinCandidates(r.key, "dry").length > 1;
            const canCycleWet = this._pinCandidates(r.key, "wet").length > 1;
            const pinTap = (kind: "dry" | "wet", shown: string | undefined) =>
              (kind === "dry" ? canCycleDry : canCycleWet)
                ? (e: Event) => { e.stopPropagation(); this._cycleRoomPin(r.key, kind, shown); }
                : undefined;
            const locked = this._mapMode !== "normal";
            return html`
              <button class="dock-row ${sel ? "on" : ""} ${locked ? "room-overlay--locked" : ""}" ?disabled=${locked}
                title=${locked ? this._t("Room selection is off while placing a pin/zone") : ""}
                @click=${() => { if (!locked) this._toggleRoomAcross(r.key, vacs); }}>
                <ha-icon class="dock-ric" icon=${r.icon ?? "mdi:square"}></ha-icon>
                <span class="dock-name">${r.name ?? r.key}</span>
                <span class="dock-info">
                  ${sel && unassigned.has(r.key) ? html`<ha-icon class="dock-unassigned" icon="mdi:robot-off"
                    title=${this._t("No available robot for this room's {mode} pass — check that a vacuum is configured with the right role and knows this room.", { mode: this._t(mode) })}></ha-icon>` : nothing}
                  ${sel && unsequenced.has(r.key) ? html`<ha-icon class="dock-unseq" icon="mdi:sort-variant-off"
                    title=${this._t("No cleaning order set for this room — the time estimate may be off. Set the order in the card editor's Global tab.")}></ha-icon>` : nothing}
                  <span class="dock-ages">
                    <span class="dock-age">${this._renderProgChip(this._roomProgForType(r, vacs, "dry"))}<ha-icon icon="mdi:broom"></ha-icon><b style=${styleMap({ color: this._colorForAgeDays(dry) })}>${badge(dry)}</b>${this._renderCovBadge(cov, "dry", covBadge)}</span>
                    <span class="dock-age">${this._renderProgChip(this._roomProgForType(r, vacs, "wet"))}<ha-icon icon="mdi:water"></ha-icon><b style=${styleMap({ color: this._colorForAgeDays(wet) })}>${badge(wet)}</b>${this._renderCovBadge(cov, "wet", covBadge)}</span>
                  </span>
                  ${hasInt && sel ? html`
                    <span class="dock-avatars">
                      ${showDry ? this._vacChip(dryOf.get(r.key), pinTap("dry", dryOf.get(r.key))) : nothing}
                      ${showWet ? this._vacChip(wetOf.get(r.key), pinTap("wet", wetOf.get(r.key))) : nothing}
                    </span>` : nothing}
                </span>
              </button>`;
          })}
        </div>`}
        ${withRun && hasInt ? html`
          <div class="dock-foot">
            <span class="dock-est">${selKeys.length ? this._t("{n} {rooms} · ~{min} min", { n: selKeys.length, rooms: this._pl(selKeys.length, "room|rooms"), min: this._etaFor(runKeys, mode, hasInt) ?? 0 }) : this._t("Whole home · ~{min} min", { min: this._etaFor(runKeys, mode, hasInt) ?? 0 })}
              ${unassigned.size ? html`<ha-icon class="dock-unassigned" icon="mdi:robot-off"
                title=${this._t("{n} selected {rooms} without an available robot for the {mode} pass — skipped. Check vacuum roles/config.", { n: unassigned.size, rooms: this._pl(unassigned.size, "room|rooms"), mode: this._t(mode) })}></ha-icon>` : nothing}
              ${unsequenced.size ? html`<ha-icon class="dock-unseq" icon="mdi:sort-variant-off"
                title=${this._t("{n} selected {rooms} without a cleaning order — the time above may be off. Set the order in the card editor's Global tab.", { n: unsequenced.size, rooms: this._pl(unsequenced.size, "room|rooms") })}></ha-icon>` : nothing}</span>
            <button class="action-btn dock-run ${this._holdId === runHid ? "action-btn--holding" : ""}"
              ?disabled=${!runKeys.length}
              @pointerdown=${runKeys.length ? this._holdStart(runHid, () => this._runOrchestrated(runKeys, this._planMode)) : nothing}
              @pointermove=${this._holdMove}
              @pointerup=${this._holdEnd}
              @pointerleave=${this._holdEnd}
              @pointercancel=${this._holdEnd}>
              <div class="hold-ring"></div>
              <ha-icon icon="mdi:play" style="--mdc-icon-size:16px"></ha-icon>
              <span style="font-size:var(--avc-th-fs-s,12px)">Start · hold</span>
            </button>
          </div>` : nothing}
      </div>
    `;
  }



  // ── docs/52: the room-by-room queue while a job runs (card 1.62.0) ──────────
  //
  // Everything shown comes from `job_progress.queues` (integration ≥ 1.60):
  // item state, start / finish times, live %, `waits_for` (≥ 1.62) — the card
  // only lays it out and turns taps into `anyvac.edit_job` calls (docs/14).

  /** Effective queue view: the per-browser toggle, else the config default. */
  private _queueViewEff(): "robots" | "time" {
    return this._queueView ?? (this._config.queue_view === "time" ? "time" : "robots");
  }
  private _setQueueView(v: "robots" | "time"): void {
    this._queueView = v;
    try { localStorage.setItem(this._storeKey("queue-view"), v); } catch { /* storage unavailable */ }
  }
  private _loadQueueView(): "robots" | "time" | null {
    try {
      const raw = localStorage.getItem(this._storeKey("queue-view"));
      return raw === "robots" || raw === "time" ? raw : null;
    } catch {
      return null;
    }
  }

  /** A service call whose failure the user should read (an edit the backend
   *  refused, a service point it won't drive to): the message shows for a few
   *  seconds instead of only reaching the console. */
  private async _callNoted(domain: string, service: string, data: Record<string, unknown>): Promise<boolean> {
    try {
      await this.hass.callService(domain, service, data);
      return true;
    } catch (err) {
      console.error("[anyvac-card] " + domain + "." + service + " failed:", err);
      const msg = String((err as { message?: string })?.message ?? err).replace(/^anyvac(\.[a-z_]+)?:\s*/, "");
      this._notice = msg;
      if (this._noticeTimer !== null) window.clearTimeout(this._noticeTimer);
      this._noticeTimer = window.setTimeout(() => { this._notice = null; this._noticeTimer = null; }, 7000);
      return false;
    }
  }

  private _renderNotice() {
    if (!this._notice) return nothing;
    return html`<div class="avc-notice" role="alert"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>${this._notice}</span>
      <button class="avc-notice-x" aria-label=${this._t("Close")} @click=${() => { this._notice = null; }}><ha-icon icon="mdi:close"></ha-icon></button></div>`;
  }

  private _editJob(data: Record<string, unknown>): void {
    this._queueSel = null;
    void this._callNoted("anyvac", "edit_job", data);
  }

  /** Queues of the running job, in the card's vacuum order. Null = an
   *  integration that publishes no `queues` (older than 1.60). */
  private _jobLanes(jp: Record<string, any>): Array<{ ent: string; vac?: VacuumConfig; items: Array<Record<string, any>>; stops?: Array<Record<string, any>>; error?: string | null }> | null {
    const queues = jp.queues as Record<string, any> | undefined;
    if (!queues || typeof queues !== "object") return null;
    const order = new Map(this._config.vacuums.map((v, i) => [v.entity, i] as const));
    return Object.entries(queues)
      .map(([ent, q]) => ({
        ent, vac: this._config.vacuums.find((v) => v.entity === ent), items: (q?.items ?? []) as Array<Record<string, any>>,
        // Charging stops the integration's timing model put in (≥ 1.65.3).
        stops: (Array.isArray(q?.planned_stops) ? q.planned_stops : []) as Array<Record<string, any>>,
        // The robot stopped on its own error (≥ 1.65.4), e.g. "no_dustbin".
        error: typeof q?.robot_error === "string" ? q.robot_error : null,
      }))
      .sort((a, b) => (order.get(a.ent) ?? 99) - (order.get(b.ent) ?? 99));
  }

  private _blockedReason(reason: unknown, error?: unknown, it?: Record<string, any>): string {
    const r = String(reason ?? "");
    if (r === "rule" && it?.rule_unknown) {
      // docs/58 A9: the rule's sensor cannot be read — held to be safe.
      const ent = String(it.rule_entity ?? "");
      return this._t("held — {name} is not available", { name: (this.hass.states[ent]?.attributes?.friendly_name as string | undefined) ?? ent });
    }
    // docs/55: the robot's own error that stopped the room, readable.
    if (r === "error" && typeof error === "string" && error && error !== "error") {
      return `${this._t("robot error")} · ${this._robotErrorLabel(error)}`;
    }
    const map: Record<string, string> = {
      water_shortage: "water tank empty",
      error: "robot error",
      offline: "robot offline",
      "command not accepted": "the robot did not take the command",
      "command failed": "the command failed",
      "could not reach the room": "could not reach the room",
      "robot runs another clean": "the robot runs another clean",
      rule: "held by a room rule",
      "dry pass failed": "vacuuming did not finish",
      "stopped early": "left the room unfinished",
      interrupted: "interrupted before the room was done",
      timeout: "the job ran out of time",
    };
    return this._t(map[r] ?? (r.replace(/_/g, " ") || "blocked"));
  }

  /** The robot's own error, readable: "no_dustbin" → "Dustbin missing". */
  private _robotErrorLabel(code: string): string {
    const map: Record<string, string> = {
      no_dustbin: "Dustbin missing",
      main_brush_jammed: "Main brush jammed",
      side_brush_jammed: "Side brush jammed",
      wheels_suspended: "Wheels suspended",
      robot_trapped: "Robot trapped",
      robot_tilted: "Robot tilted",
      wheels_jammed: "Wheels jammed",
      bumper_stuck: "Bumper stuck",
      filter_blocked: "Filter blocked",
      low_battery: "Battery low",
      error: "Robot error",
    };
    const label = map[code];
    if (label) return this._t(label);
    const words = code.replace(/_/g, " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  private _roomLabel(it: Record<string, any>, names: Map<string, string>): string {
    if (it.type === "wait") return this._waitLabel(it);
    if (it.type === "zone") {
      return this._t("Zone: {names}", { names: ((it.zones ?? []) as string[]).join(", ") });
    }
    const rooms = (Array.isArray(it.rooms) && it.rooms.length ? it.rooms : [it.room]) as string[];
    return rooms.map((r) => names.get(r) ?? r).join(", ");
  }

  /** docs/54 B6: "Wait · 20 min" / "Wait for Dinner: off". */
  private _waitLabel(it: Record<string, any>): string {
    const until = it.until as { entity_id?: string; state?: string } | undefined;
    if (until?.entity_id) {
      const st = this.hass.states[until.entity_id];
      const name = (st?.attributes?.friendly_name as string | undefined) ?? until.entity_id;
      return this._t("Wait for {name}: {state}", { name, state: String(until.state ?? "") });
    }
    return this._t("Wait · {min} min", { min: Math.round(Number(it.wait_min ?? 0)) });
  }

  /** docs/54 B6: minutes left of a running wait (from the integration's
   *  `wait_until`), null for an entity-only wait. */
  private _waitLeftMin(it: Record<string, any>): number | null {
    const t = it.wait_until ? Date.parse(String(it.wait_until)) : NaN;
    return Number.isFinite(t) ? Math.max(0, Math.ceil((t - Date.now()) / 60000)) : null;
  }

  /** docs/54 B6: a wait or a zone in the queue. Tap a waiting one to remove
   *  it; a running wait has Continue right in the row. */
  private _renderTypedQueueRow(
    lane: { ent: string; vac?: VacuumConfig; items: Array<Record<string, any>> },
    it: Record<string, any>,
    names: Map<string, string>,
    withRobot: boolean,
  ) {
    const st = String(it.state ?? "queued");
    const wait = it.type === "wait";
    const sel = this._queueSel === it.id;
    const color = lane.vac ? this._color(lane.vac) : "rgb(var(--avc-accent-rgb))";
    const editable = st === "queued";
    const icon = st === "done" ? "mdi:check" : wait ? "mdi:timer-sand" : "mdi:select-drag";
    let right: unknown;
    if (wait && st === "active") {
      const left = this._waitLeftMin(it);
      right = html`${left !== null ? html`<span>${this._t("{min} min left", { min: left })}</span>` : nothing}
        <button class="q-retry q-continue" @click=${(e: Event) => { e.stopPropagation(); this._editJob({ end_wait: [String(it.id)] }); }}>
          <ha-icon icon="mdi:play"></ha-icon><span>${this._t("Continue")}</span></button>`;
    } else if (st === "active") right = html`<span>${this._t("cleaning")}</span>`;
    else if (st === "sent") right = html`<span>${this._t("starting")}</span>`;
    else if (st === "done") right = html`<span>${it.finish_at ? this._clockStr(it.finish_at) : ""}</span>`;
    else right = html`<span>${it.start_at ? this._clockStr(it.start_at) : ""}</span>`;
    return html`
      <div class="q-item q-item--${wait ? "wait" : "zone"} ${sel ? "q-item--sel" : ""}">
        <div class="q-row q-row--${st}" role=${editable ? "button" : nothing} tabindex=${editable ? "0" : nothing}
          aria-expanded=${editable ? (sel ? "true" : "false") : nothing}
          @click=${editable ? () => { this._queueSel = sel ? null : String(it.id); } : nothing}
          @keydown=${editable ? (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._queueSel = sel ? null : String(it.id); } } : nothing}>
          <ha-icon class="q-lead ${st === "done" ? "q-lead--ok" : ""}" icon=${icon}
            style=${styleMap(st === "active" || st === "sent" ? { color } : {})}></ha-icon>
          ${withRobot ? this._vacChip(lane.ent) : nothing}
          <span class="q-name">${this._roomLabel(it, names)}${!wait && withRobot ? html` <small>· ${this._t(it.kind === "wet" ? "wet" : "dry")}</small>` : nothing}</span>
          <span class="q-right">${right}</span>
        </div>
        ${sel && editable ? html`
          <div class="q-actions" @click=${(e: Event) => e.stopPropagation()}>
            <button class="q-act q-act--wide q-act--err" @click=${() => this._editJob({ remove_items: [String(it.id)] })}>
              <ha-icon icon="mdi:delete-outline"></ha-icon><span>${this._t("Remove from the queue")}</span></button>
          </div>` : nothing}
      </div>`;
  }

  /** One queue item. `withRobot` (time view) adds the robot's chip. */
  private _renderQueueRow(
    lane: { ent: string; vac?: VacuumConfig; items: Array<Record<string, any>>; stops?: Array<Record<string, any>>; error?: string | null },
    it: Record<string, any>,
    names: Map<string, string>,
    withRobot: boolean,
  ) {
    if (it.type === "wait" || it.type === "zone") return this._renderTypedQueueRow(lane, it, names, withRobot);
    const st = String(it.state ?? "queued");
    const kind = it.kind === "wet" ? "wet" : "dry";
    const color = lane.vac ? this._color(lane.vac) : "rgb(var(--avc-accent-rgb))";
    const sel = this._queueSel === it.id;
    const single = !Array.isArray(it.rooms) || it.rooms.length <= 1;
    const editable = single && (st === "queued" || st === "sent" || st === "active");
    const room = String(it.room ?? (it.rooms ?? [])[0] ?? "");
    const waits = (Array.isArray(it.waits_for) ? it.waits_for : []) as string[];
    const waitNames = waits.map((e) => {
      const v = this._config.vacuums.find((x) => x.entity === e);
      return v ? this._vacName(v) : e.split(".")[1] ?? e;
    });
    const pct = Math.round(Number(it.pct ?? 0));
    const lead = st === "done" ? html`<ha-icon class="q-lead q-lead--ok" icon="mdi:check"></ha-icon>`
      : st === "blocked" ? html`<ha-icon class="q-lead q-lead--err" icon="mdi:alert-outline"></ha-icon>`
      : html`<ha-icon class="q-lead" icon=${kind === "wet" ? "mdi:water" : "mdi:broom"}
          style=${styleMap(st === "active" || st === "sent" ? { color } : {})}></ha-icon>`;
    let right: unknown = nothing;
    // Why the row waits (or what is wrong) goes under the room: beside it, it
    // left one letter of the name in a narrow column (field 2026-12-24).
    let note: unknown = nothing;
    if (st === "active" && lane.error) {
      note = html`<span class="q-err"><ha-icon icon="mdi:alert-circle-outline"></ha-icon>${this._robotErrorLabel(lane.error)}</span>`;
    } else if (st === "active") right = html`<b class="q-pct">${pct}&thinsp;%</b>`;
    else if (st === "sent") right = html`<span>${this._t("starting")}</span>`;
    else if (st === "done") right = html`<span>${it.finish_at ? this._clockStr(it.finish_at) : ""}</span>`;
    else if (st === "blocked") {
      right = html`<button class="q-retry" @click=${(e: Event) => { e.stopPropagation(); this._editJob({ retry: [room], mode: kind }); }}>
        <ha-icon icon="mdi:refresh"></ha-icon><span>${this._t("Retry")}</span></button>`;
    } else if (it.held === "station") {
      // docs/57 §12 (1.81.0): no water / no mop / dock tank — the mop goes on
      // its own once that is fixed; nothing to retry.
      note = html`<span class="q-wait" title=${this._t("Mopping goes on by itself once this is fixed")}>
        <ha-icon icon="mdi:water-off"></ha-icon>${this._stationText(it.held_reason)}</span>`;
    } else if (it.held === "dry_failed") {
      // docs/55 §8 (1.80.0): the vacuuming of this room failed — the mop waits
      // for it (Retry = vacuum again, then mop; or the robot finishes the room
      // from the app; or Cancel the job).
      note = html`<span class="q-wait"><ha-icon icon="mdi:timer-sand"></ha-icon>${this._t("waits for the vacuuming")}</span>`;
      right = html`<button class="q-retry" @click=${(e: Event) => { e.stopPropagation(); this._editJob({ retry: [room], mode: kind }); }}>
        <ha-icon icon="mdi:refresh"></ha-icon><span>${this._t("Retry")}</span></button>`;
    } else if (waitNames.length) {
      note = html`<span class="q-wait"><ha-icon icon="mdi:lock-outline"></ha-icon>${this._t("after {names}", { names: waitNames.join(", ") })}</span>`;
      right = html`<span>${it.start_at ? this._clockStr(it.start_at) : ""}</span>`;
    } else right = html`<span>${it.start_at ? this._clockStr(it.start_at) : ""}</span>`;
    const queued = lane.items.filter((x) => x.state === "queued");
    const qi = queued.findIndex((x) => x.id === it.id);
    const others = st === "queued" ? this._pinCandidates(room, kind).filter((v) => v.entity !== lane.ent) : [];
    const skipId = "qskip-" + it.id;
    const actions = sel && editable ? html`
      <div class="q-actions" @click=${(e: Event) => e.stopPropagation()}>
        ${st === "queued" ? html`
          <button class="q-act" ?disabled=${qi <= 0} aria-label=${this._t("Move up")} title=${this._t("Move up")}
            @click=${() => this._editJob({ move: { room, kind, index: qi - 1 } })}><ha-icon icon="mdi:arrow-up"></ha-icon></button>
          <button class="q-act" ?disabled=${qi < 0 || qi >= queued.length - 1} aria-label=${this._t("Move down")} title=${this._t("Move down")}
            @click=${() => this._editJob({ move: { room, kind, index: qi + 1 } })}><ha-icon icon="mdi:arrow-down"></ha-icon></button>
          ${others.map((v) => html`<button class="q-act q-act--wide" title=${this._t("Give it to {name}", { name: this._vacName(v) })}
            @click=${() => this._editJob({ pin: { [room]: { [kind]: v.entity } } })}><ha-icon icon="mdi:swap-horizontal"></ha-icon><span>${this._vacAbbrev(v)}</span></button>`)}
          <button class="q-act q-act--err" aria-label=${this._t("Remove from the queue")} title=${this._t("Remove from the queue")}
            @click=${() => this._editJob({ remove: [room], mode: kind })}><ha-icon icon="mdi:delete-outline"></ha-icon></button>`
        : html`
          <button class="q-act q-act--wide q-act--err ${this._holdId === skipId ? "action-btn--holding" : ""}"
            title=${this._t("Stops this room and goes on with the next one")}
            @pointerdown=${this._holdStart(skipId, () => this._editJob({ remove: [room], mode: kind }))}
            @pointermove=${this._holdMove} @pointerup=${this._holdEnd} @pointerleave=${this._holdEnd} @pointercancel=${this._holdEnd}>
            <div class="hold-ring"></div><ha-icon icon="mdi:skip-next"></ha-icon><span>${this._t("Skip · hold")}</span></button>`}
      </div>` : nothing;
    const stop = st === "queued" ? (lane.stops ?? []).find((s) => s.before_item === it.id && s.type === "charge") : undefined;
    const stopRow = stop ? html`
      <div class="q-stop"><ha-icon icon="mdi:battery-charging-outline"></ha-icon>
        <span>${this._t("Charges to {pct} % first", { pct: Math.round(Number(stop.to_pct ?? 0)) })}</span>
        <span class="q-right">~${Math.round(Number(stop.est_min ?? 0))} min</span></div>` : nothing;
    return html`
      <div class="q-item ${sel ? "q-item--sel" : ""}">
        ${stopRow}
        <div class="q-row q-row--${st}" role=${editable ? "button" : nothing} tabindex=${editable ? "0" : nothing}
          aria-expanded=${editable ? (sel ? "true" : "false") : nothing}
          @click=${editable ? () => { this._queueSel = sel ? null : String(it.id); } : nothing}
          @keydown=${editable ? (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._queueSel = sel ? null : String(it.id); } } : nothing}>
          ${lead}
          ${withRobot ? this._vacChip(lane.ent) : nothing}
          <span class="q-name">${this._roomLabel(it, names)}${withRobot ? html` <small>· ${this._t(kind)}</small>` : nothing}
            ${note !== nothing ? html`<small class="q-note">${note}</small>` : nothing}
            ${st === "blocked" ? html`<small class="q-reason">${this._blockedReason(it.reason, it.error, it)}</small>` : nothing}
            ${st === "active" && it.overrun ? html`<small class="q-reason q-reason--warn"
              title=${this._t("Takes clearly longer than this room usually does — check for a cable, a sock or a closed door.")}>${
              this._t("Running long · +{min} min", { min: Math.max(1, Math.round(Number(it.overrun_min ?? 0))) })}</small>` : nothing}</span>
          <span class="q-right">${right}</span>
          ${st === "active" ? html`<span class="q-bar"><span style=${styleMap({ width: Math.min(100, pct) + "%", background: color })}></span></span>` : nothing}
        </div>
        ${actions}
      </div>`;
  }

  /** The "Add a room" panel (docs/52 §5 item 3): from the button or a tap on
   *  a room on the map while a job runs. */
  private _renderQueueAdd(jp: Record<string, any>, names: Map<string, string>) {
    const add = this._queueAdd;
    if (!add) return nothing;
    const lanes = this._jobLanes(jp) ?? [];
    const has = (room: string, kind: string) =>
      lanes.some((l) => l.items.some((it) => it.kind === kind && it.state !== "removed" && it.state !== "blocked"
        && ((it.rooms ?? [it.room]) as string[]).includes(room)));
    const full = (room: string) => (add.mode === "both" ? has(room, "dry") && has(room, "wet") : has(room, add.mode));
    const rooms = this._allRoomKeys();
    const pick = add.room && !full(add.room) ? add.room : null;
    const modeBtn = (m: "dry" | "wet" | "both", label: string) => html`
      <button class="dock-mode ${add.mode === m ? "on" : ""}" aria-pressed=${add.mode === m ? "true" : "false"}
        @click=${(e: Event) => { e.stopPropagation(); this._queueAdd = { ...add, mode: m }; }}><span>${this._t(label)}</span></button>`;
    return html`
      <div class="q-add" role="group" aria-label=${this._t("Add a room")} @click=${(e: Event) => e.stopPropagation()}>
        <div class="q-add-head"><b>${this._t("Add a room")}</b>
          <button class="robot-sheet-icon q-add-x" aria-label=${this._t("Close")} @click=${() => { this._queueAdd = null; }}><ha-icon icon="mdi:close"></ha-icon></button></div>
        <div class="dock-head">${modeBtn("dry", "Dry")}${modeBtn("wet", "Wet")}${modeBtn("both", "Both")}</div>
        <div class="q-add-rooms">
          ${rooms.map((k) => html`<button class="q-room ${pick === k ? "on" : ""}" ?disabled=${full(k)} aria-pressed=${pick === k ? "true" : "false"}
            title=${full(k) ? this._t("Already in the queue") : ""}
            @click=${() => { this._queueAdd = { ...add, room: k }; }}>${names.get(k) ?? k}</button>`)}
        </div>
        <span class="q-add-hint">${this._t("or tap a room on the map")}</span>
        <button class="action-btn dock-run q-add-go" ?disabled=${!pick}
          @click=${() => { if (!pick) return; this._queueAdd = null; void this._callNoted("anyvac", "edit_job", { add: [pick], mode: add.mode }); }}>
          <ha-icon icon="mdi:plus"></ha-icon><span>${this._t("Add to the queue")}</span></button>
      </div>`;
  }

  /** The queue body: alerts, then lanes (by robot) or Now / Next / Done (by
   *  time). `place` = the landscape column (lanes side by side) or the
   *  portrait sheet (stacked). */
  private _renderQueueBody(jp: Record<string, any>, place: "column" | "sheet") {
    const lanes = this._jobLanes(jp);
    if (!lanes) return nothing;
    const names = new Map(this._mergedRoomDefs(this._config.vacuums).map(({ r }) => [r.key, r.name ?? r.key] as const));
    if (this._queueAdd) return this._renderQueueAdd(jp, names);
    const view = this._queueViewEff();
    const blocked = lanes.flatMap((l) => l.items.filter((it) => it.state === "blocked").map((it) => ({ l, it })));
    // Warnings tied to an item are worded from the item itself (its reason or
    // why it is held), in the card's language — not twice (docs/58 A19).
    const tied = new Set((Array.isArray(jp.item_warnings) ? jp.item_warnings : []) as string[]);
    const warnings = ((Array.isArray(jp.warnings) ? jp.warnings : []) as string[]).filter((w) => !tied.has(w));
    const alerts = blocked.length || warnings.length ? html`
      <div class="q-alerts" role="alert">
        ${blocked.map(({ l, it }) => html`<span><ha-icon icon="mdi:alert-outline"></ha-icon>${this._t("{name}: {room} ({kind}) — {reason}", {
          name: l.vac ? this._vacName(l.vac) : l.ent, room: this._roomLabel(it, names), kind: this._t(it.kind === "wet" ? "wet" : "dry"),
          reason: this._blockedReason(it.reason, it.error, it) })}</span>`)}
        ${warnings.map((w) => html`<span class="q-alert--warn"><ha-icon icon="mdi:information-outline"></ha-icon>${w}</span>`)}
      </div>` : nothing;
    const visible = (l: { items: Array<Record<string, any>> }) => l.items.filter((it) => it.state !== "removed");
    if (view === "robots") {
      return html`${alerts}
        <div class="q-lanes q-lanes--${place}">
          ${lanes.map((l) => {
            const items = visible(l);
            if (!items.length) return nothing;
            const kinds = [...new Set(items.map((it) => (it.kind === "wet" ? "wet" : "dry")))];
            const cur = items.find((it) => it.state === "active" || it.state === "sent");
            const sub = l.error ? this._robotErrorLabel(l.error) : cur ? this._roomLabel(cur, names)
              : items.every((it) => it.state === "done" || it.state === "blocked") ? this._t("done") : this._t("waiting");
            return html`
              <div class="q-lane">
                <div class="q-lane-head">
                  ${this._vacChip(l.ent)}
                  <span class="q-lane-name">${l.vac ? this._vacName(l.vac) : l.ent}<small>${sub}</small></span>
                  ${kinds.map((k) => html`<span class="q-kind">${this._t(k)}</span>`)}
                </div>
                ${items.map((it) => this._renderQueueRow(l, it, names, false))}
              </div>`;
          })}
        </div>`;
    }
    const all = lanes.flatMap((l) => visible(l).map((it) => ({ l, it })));
    const t = (x: { it: Record<string, any> }, k: "start_at" | "finish_at") => (x.it[k] ? Date.parse(x.it[k]) : Infinity);
    const now = all.filter((x) => x.it.state === "active" || x.it.state === "sent");
    const next = all.filter((x) => x.it.state === "queued" || x.it.state === "blocked")
      .sort((a, b) => (a.it.state === "blocked" ? -1 : 0) - (b.it.state === "blocked" ? -1 : 0) || t(a, "start_at") - t(b, "start_at"));
    const done = all.filter((x) => x.it.state === "done").sort((a, b) => t(a, "finish_at") - t(b, "finish_at"));
    const sec = (title: string, rows: typeof all) => rows.length ? html`
      <div class="q-sec"><span class="q-sec-title">${this._t(title)}</span>
        ${rows.map(({ l, it }) => this._renderQueueRow(l, it, names, true))}</div>` : nothing;
    return html`${alerts}
      <div class="q-time q-time--${place}">
        <div class="q-time-col">${sec("Now", now)}${place === "column" ? sec("Done", done) : nothing}</div>
        <div class="q-time-col">${sec("Next", next)}${place === "sheet" ? sec("Done", done) : nothing}</div>
      </div>`;
  }

  private _renderQueueViewToggle() {
    const v = this._queueViewEff();
    const b = (k: "robots" | "time", icon: string, label: string) => html`
      <button class="q-view ${v === k ? "on" : ""}" aria-pressed=${v === k ? "true" : "false"}
        aria-label=${this._t(label)} title=${this._t(label)}
        @click=${(e: Event) => { e.stopPropagation(); this._setQueueView(k); }}><ha-icon icon=${icon}></ha-icon></button>`;
    return html`<span class="q-views" role="group" aria-label=${this._t("Queue view")}>
      ${b("robots", "mdi:view-column-outline", "By robot")}${b("time", "mdi:format-list-bulleted", "By time")}</span>`;
  }

  /** "Add a room" button of the queue footer. */
  private _renderQueueAddBtn() {
    return html`<button class="mtbtn q-add-btn" @click=${(e: Event) => { e.stopPropagation(); this._queueSel = null; this._queueAdd = { room: null, mode: this._planMode }; }}>
      <ha-icon icon="mdi:plus"></ha-icon><span>${this._t("Add a room")}</span></button>`;
  }

  /** Portrait: the queue as a sheet, opened from the hero bar or the rail's
   *  plan card (docs/52 §5 item 3). */
  private _renderQueueSheet() {
    if (!this._queueSheet) return nothing;
    const jp = this._jobProgress();
    const close = () => { this._queueSheet = false; this._queueAdd = null; this._queueSel = null; };
    if (!jp || !this._jobLanes(jp)) { void Promise.resolve().then(close); return nothing; }
    const left = typeof jp.eta_min_left === "number" ? Math.round(jp.eta_min_left) : null;
    const cancelId = "q-cancel";
    return html`
      <div class="robot-sheet-scrim" @click=${close}></div>
      <div class="robot-sheet q-sheet" role="dialog" aria-modal="true" aria-label=${this._t("Queue")}
        @keydown=${(e: KeyboardEvent) => { if (e.key === "Escape") close(); }}>
        <span class="robot-sheet-grip" aria-hidden="true"></span>
        <div class="robot-sheet-head">
          <span class="robot-sheet-id">
            <span class="robot-sheet-name">${this._t("Queue")}</span>
            <span class="tile-sub">${this._t("{done} of {total} {rooms} done", { done: jp.rooms_done ?? 0, total: jp.rooms_total ?? 0, rooms: this._pl(Number(jp.rooms_total ?? 0), "room|rooms") })}${jp.finish_at ? " · " + this._t("done around {time}", { time: this._clockStr(jp.finish_at) }) : ""}</span>
          </span>
          ${this._renderQueueViewToggle()}
          <button class="robot-sheet-icon" aria-label=${this._t("Close")} @click=${close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        ${this._renderNotice()}
        ${this._renderQueueBody(jp, "sheet")}
        ${this._queueAdd ? nothing : html`
          <div class="q-foot">
            ${this._renderQueueAddBtn()}
            <button class="action-btn dock-run plan-cancel ${this._holdId === cancelId ? "action-btn--holding" : ""}"
              @pointerdown=${this._holdStart(cancelId, () => { close(); void this._call("anyvac", "cancel", {}); })}
              @pointermove=${this._holdMove} @pointerup=${this._holdEnd} @pointerleave=${this._holdEnd} @pointercancel=${this._holdEnd}>
              <div class="hold-ring"></div><ha-icon icon="mdi:stop"></ha-icon><span>${this._t("Cancel · hold")}</span></button>
          </div>
          ${left !== null ? html`<span class="q-left">${this._t("~{min} min left", { min: left })}</span>` : nothing}`}
      </div>`;
  }

  // ── service points (docs/52 §5 item 7, card 1.62.0) ──────────────────────

  private _servicePoints(vac: VacuumConfig): Array<Record<string, any>> {
    const sp = this._intAttrs(vac)?.service_points;
    return Array.isArray(sp) ? sp : [];
  }

  /** docs/54 B5: the vacuum's saved zones as the integration publishes them. */
  private _savedZones(vac: VacuumConfig): Array<Record<string, any>> {
    const z = this._intAttrs(vac)?.saved_zones;
    return Array.isArray(z) ? z : [];
  }

  /** docs/54 B5: Clean-tab section — the vacuum's saved zones. */
  private _renderZoneSection(vac: VacuumConfig, idx: number) {
    if (!this.hass.services?.["anyvac"]?.["set_saved_zone"] || !this._intAttrs(vac)) return nothing;
    const zones = this._savedZones(vac);
    if (!zones.length) return nothing;
    const busy = this._spBusy(vac);
    const name = this._vacName(vac);
    // docs/54 B6: during a job the zones join the robot's queue instead.
    const clean = (names: string[]) => void (busy
      ? this._callNoted("anyvac", "edit_job", { zones: { vacuum: vac.entity, names } })
      : this._callNoted("anyvac", "clean_saved_zones", { entity_id: vac.entity, names }));
    const why = this._t("Joins the end of {name}'s queue", { name });
    return html`
      <div class="sp-section zone-section">
        <span class="robot-sheet-label">${this._t("Saved zones")}</span>
        ${zones.map((z) => {
          const key = idx + ":" + z.name;
          const menu = this._zoneMenu === key;
          const del = this._zoneDelete === key;
          const passes = Number(z.repeat) > 1 ? " · " + this._t("{n}× passes", { n: Number(z.repeat) }) : "";
          return html`
            <div class="sp-row zone-row">
              <ha-icon class="sp-flag" icon="mdi:select-drag"></ha-icon>
              <span class="sp-text"><b>${z.name}</b><small>${(z.room ?? this._t("outside the rooms")) + passes}</small></span>
              <button class="sp-go" @click=${() => clean([z.name])}
                title=${busy ? why : this._t("Clean {zone}", { zone: z.name })}>
                <ha-icon icon=${busy ? "mdi:playlist-plus" : "mdi:play"}></ha-icon><span>${busy ? this._t("Add to queue") : this._t("Clean")}</span></button>
              <button class="robot-sheet-icon sp-more" aria-label=${this._t("{zone} — rename or delete", { zone: z.name })} aria-expanded=${menu ? "true" : "false"}
                @click=${() => { this._zoneMenu = menu ? null : key; this._zoneDelete = null; }}><ha-icon icon="mdi:dots-vertical"></ha-icon></button>
            </div>
            ${menu ? html`
              <div class="sp-menu">
                <button class="mtbtn" @click=${() => { this._zoneMenu = null; this._robotSheet = null; this._robotSheetTab = null; this._zoneSave = { idx, name: z.name, from: z.name }; }}>
                  <ha-icon icon="mdi:pencil-outline"></ha-icon><span>${this._t("Rename")}</span></button>
                <button class="mtbtn sp-del" @click=${() => {
                  if (!del) { this._zoneDelete = key; return; }
                  this._zoneMenu = null; this._zoneDelete = null;
                  void this._callNoted("anyvac", "remove_saved_zone", { entity_id: vac.entity, name: z.name });
                }}><ha-icon icon="mdi:delete-outline"></ha-icon><span>${del ? this._t("Tap again to delete") : this._t("Delete")}</span></button>
              </div>` : nothing}`;
        })}
        ${zones.length > 1 ? html`<button class="sp-add zone-all" title=${busy ? why : ""}
            @click=${() => clean(zones.slice(0, 5).map((z) => String(z.name)))}>
          <ha-icon icon=${busy ? "mdi:playlist-plus" : "mdi:play"}></ha-icon><span>${busy
            ? this._t("Add all to queue")
            : zones.length > 5 ? this._t("Clean the first 5") : this._t("Clean all")}</span></button>` : nothing}
      </div>`;
  }

  /** docs/54 B6: during a job, a wait before the robot's next item. */
  private _renderWaitChips(vac: VacuumConfig) {
    if (!this.hass.services?.["anyvac"]?.["edit_job"] || !this._spBusy(vac)) return nothing;
    const jp = this._jobProgress();
    const q = (jp?.queues ?? {})[vac.entity];
    if (q?.mode === "batch") return nothing;
    return html`
      <div class="sp-section wait-section">
        <span class="robot-sheet-label">${this._t("Wait before the next room")}</span>
        <div class="wait-chips">
          ${[15, 30, 60].map((m) => html`<button class="mtbtn wait-chip"
            @click=${() => void this._callNoted("anyvac", "edit_job", { wait: { vacuum: vac.entity, minutes: m, index: 0 } })}>
            <ha-icon icon="mdi:timer-sand"></ha-icon><span>${this._t("{min} min", { min: m })}</span></button>`)}
        </div>
      </div>`;
  }

  /** docs/54 B5: "Save" beside a drawn zone — opens the naming bar. */
  private _startZoneSave(vac: VacuumConfig): void {
    const idx = this._config.vacuums.indexOf(vac);
    if (idx < 0 || !this._zonePending?.[vac.entity]) return;
    const n = this._savedZones(vac).length;
    this._zoneSave = { idx, name: n ? "" : this._t("Zone") };
  }

  private async _saveZone(): Promise<void> {
    const s = this._zoneSave;
    if (!s) return;
    const vac = this._config.vacuums[s.idx];
    const name = s.name.trim();
    if (!vac || !name) return;
    const data: Record<string, unknown> = { entity_id: vac.entity, name };
    if (s.from) {
      data.from_name = s.from;
    } else {
      const z = this._zonePending?.[vac.entity];
      if (!z) return;
      const ca = vac.clean_action as Partial<NativeAutoCleanAction> | undefined;
      data.repeat = ca?.repeat ?? 1;
      if (z.frame === "home") Object.assign(data, { frame: "home", x1_home_px: z.x1, y1_home_px: z.y1, x2_home_px: z.x2, y2_home_px: z.y2 });
      else Object.assign(data, { x1_pct: z.x1, y1_pct: z.y1, x2_pct: z.x2, y2_pct: z.y2 });
    }
    if (!(await this._callNoted("anyvac", "set_saved_zone", data))) return;
    this._zoneSave = null;
    if (!s.from) this._cancelZone();
  }

  /** docs/54 B5: the naming bar of a zone being saved / renamed. */
  private _renderZoneSaveBar() {
    const s = this._zoneSave;
    if (!s) return nothing;
    const vac = this._config.vacuums[s.idx];
    if (!vac) return nothing;
    const title = s.from ? this._t("Rename {zone}", { zone: s.from }) : this._t("Save zone");
    return html`
      <div class="sp-bar zone-bar" role="dialog" aria-label=${title} @keydown=${(e: KeyboardEvent) => { if (e.key === "Escape") this._zoneSave = null; }}>
        <div class="sp-bar-head">${this._vacChip(vac.entity)}<b>${title}</b></div>
        ${this._renderNotice()}
        ${s.from ? nothing : html`<span class="sp-bar-hint"><ha-icon icon="mdi:select-drag"></ha-icon>${this._t("The zone stays where you drew it — {name} can clean it again from its sheet.", { name: this._vacName(vac) })}</span>`}
        <label class="sp-name"><span>${this._t("Name")}</span>
          <input class="sp-name-input zone-name-input" maxlength="40" .value=${s.name}
            @input=${(e: Event) => { this._zoneSave = { ...s, name: (e.target as HTMLInputElement).value }; }}
            @keydown=${(e: KeyboardEvent) => { if (e.key === "Enter") void this._saveZone(); }}></label>
        <div class="sp-bar-btns">
          <span class="sp-bar-gap"></span>
          <button class="mtbtn" @click=${() => { this._zoneSave = null; }}><span>${this._t("Cancel")}</span></button>
          <button class="action-btn dock-run sp-save" ?disabled=${!s.name.trim()} @click=${() => void this._saveZone()}>
            <span>${this._t("Save")}</span></button>
        </div>
      </div>`;
  }

  /** Rooms this vacuum still has in the running job — the backend refuses a
   *  service point then (a goto would end the room it cleans, and the firmware
   *  would not continue where it stopped). */
  private _spBusy(vac: VacuumConfig): boolean {
    const jp = this._jobProgress();
    const items = ((jp?.queues ?? {})[vac.entity]?.items ?? []) as Array<Record<string, any>>;
    return items.some((it) => it.state === "queued" || it.state === "sent" || it.state === "active");
  }

  /** The robot stands at one of its points: not cleaning, its position within
   *  ~0.4 m (in its own map's px) of the point. Only for the "at the point"
   *  look — nothing is decided from it. */
  private _spAt(vac: VacuumConfig): Record<string, any> | null {
    const at = this._intAttrs(vac);
    const vp = at?.vacuum_position_px;
    const d = at?.image_dims;
    const st = this.hass.states[vac.entity]?.state;
    if (!vp || !d || this._isCleaning(vac) || st === "docked" || st === "returning") return null;
    // Within about one robot marker of the point (the marker is 1/55 of the map).
    const tol = (Math.max(Number(d.width) || 0, Number(d.height) || 0) * (Number(d.scale) || 1)) / 40;
    for (const p of this._servicePoints(vac)) {
      const px = p.px;
      if (px && Math.hypot(px.x - vp.x, px.y - vp.y) <= tol) return p;
    }
    return null;
  }

  /** Clean-tab section of the robot sheet. */
  private _renderSpSection(vac: VacuumConfig, idx: number) {
    if (!this.hass.services?.["anyvac"]?.["set_service_point"] || !this._intAttrs(vac)) return nothing;
    const points = this._servicePoints(vac);
    const busy = this._spBusy(vac);
    const here = this._spAt(vac);
    const name = this._vacName(vac);
    const go = (p: Record<string, any>) => void this._callNoted("anyvac", "go_to_service_point", { entity_id: vac.entity, name: p.name });
    return html`
      <div class="sp-section">
        <span class="robot-sheet-label">${this._t(points.length > 1 ? "Service points" : "Service point")}</span>
        ${here ? html`
          <div class="sp-here"><ha-icon icon="mdi:flag-variant"></ha-icon>
            <span><b>${this._t("At {name}", { name: here.name })}</b><small>${this._t("Waiting — send it home when you're done")}</small></span></div>
          <button class="action-btn dock-run sp-home" @click=${() => this._dock(vac)}><ha-icon icon="mdi:home-import-outline"></ha-icon><span>${this._t("Back to dock")}</span></button>` : nothing}
        ${points.map((p) => {
          const key = idx + ":" + p.name;
          const menu = this._spMenu === key;
          const del = this._spDelete === key;
          return html`
            <div class="sp-row">
              <ha-icon class="sp-flag" icon="mdi:flag-variant"></ha-icon>
              <span class="sp-text"><b>${p.name}</b><small>${p.room ?? this._t("outside the rooms")}</small></span>
              <button class="sp-go" ?disabled=${busy || here?.name === p.name} @click=${() => go(p)}
                title=${busy ? this._t("Available when {name} has finished its rooms", { name }) : this._t("Go to {point}", { point: p.name })}>
                <ha-icon icon="mdi:play"></ha-icon><span>${this._t("Go")}</span></button>
              <button class="robot-sheet-icon sp-more" aria-label=${this._t("{point} — rename, move or delete", { point: p.name })} aria-expanded=${menu ? "true" : "false"}
                @click=${() => { this._spMenu = menu ? null : key; this._spDelete = null; }}><ha-icon icon="mdi:dots-vertical"></ha-icon></button>
            </div>
            ${menu ? html`
              <div class="sp-menu">
                <button class="mtbtn" @click=${() => this._spStart(idx, p.name, p.name, true)}><ha-icon icon="mdi:pencil-outline"></ha-icon><span>${this._t("Rename")}</span></button>
                <button class="mtbtn" @click=${() => this._spStart(idx, p.name, p.name, false)}><ha-icon icon="mdi:cursor-move"></ha-icon><span>${this._t("Move")}</span></button>
                <button class="mtbtn sp-del" @click=${() => {
                  if (!del) { this._spDelete = key; return; }
                  this._spMenu = null; this._spDelete = null;
                  void this._callNoted("anyvac", "remove_service_point", { entity_id: vac.entity, name: p.name });
                }}><ha-icon icon="mdi:delete-outline"></ha-icon><span>${del ? this._t("Tap again to delete") : this._t("Delete")}</span></button>
              </div>` : nothing}`;
        })}
        ${busy && points.length ? html`<span class="sp-why"><ha-icon icon="mdi:clock-outline"></ha-icon>${this._t("Available when {name} has finished its rooms — going there now would end the room it is cleaning, and it could not continue where it stopped.", { name })}</span>` : nothing}
        ${points.length < 8 ? html`<button class="sp-add" @click=${() => this._spStart(idx, points.length ? "" : this._t("Service point"))}>
          <ha-icon icon="mdi:plus"></ha-icon><span>${this._t("Add a service point")}</span></button>` : nothing}
      </div>`;
  }

  /** Enter the setting mode: the sheet steps aside, a bar at the bottom holds
   *  the name and the buttons, and a tap on the map places the point (the
   *  Pin & Go capture, `_onMapClick`). `renameOnly` keeps the point. */
  private _spStart(idx: number, name: string, from?: string, renameOnly = false): void {
    const vac = this._config.vacuums[idx];
    if (!vac) return;
    this._robotSheet = null; this._robotSheetTab = null; this._spMenu = null; this._spDelete = null;
    this._pinPending = null;
    this._spSet = { idx, name, from, renameOnly };
    if (!renameOnly) { this._mapMode = "pin"; this._modeEntity = vac.entity; }
  }

  private _spEnd(): void {
    this._spSet = null;
    if (this._mapMode === "pin") { this._mapMode = "normal"; this._modeEntity = null; }
  }

  private async _spSave(here: boolean): Promise<void> {
    const s = this._spSet;
    if (!s) return;
    const vac = this._config.vacuums[s.idx];
    const name = s.name.trim();
    if (!vac || !name) return;
    const data: Record<string, unknown> = { entity_id: vac.entity, name };
    if (s.from) data.from_name = s.from;
    if (here) data.here = true;
    else if (s.point) {
      if (s.point.frame === "home") Object.assign(data, { frame: "home", x_home_px: s.point.x, y_home_px: s.point.y });
      else Object.assign(data, { x_pct: s.point.x, y_pct: s.point.y });
    } else if (!s.renameOnly) return;
    if (await this._callNoted("anyvac", "set_service_point", data)) this._spEnd();
  }

  /** Toolbar flag button: show / hide the saved service points on the map. */
  private _renderSpToggle(vacs: VacuumConfig[], icon = false) {
    if (!vacs.some((v) => this._servicePoints(v).length)) return nothing;
    const on = this._spShow;
    return html`<button class="mtbtn ${icon ? "mtbtn--icon" : ""} ${on ? "on" : ""}"
        title=${this._t(on ? "Hide service points" : "Show service points")} aria-label=${this._t("Service points")}
        aria-pressed=${on ? "true" : "false"}
        @click=${() => { this._spShow = !on; this._spGo = null; this._saveSpShow(); }}>
      <ha-icon icon="mdi:flag-variant${on ? "" : "-outline"}"></ha-icon></button>`;
  }

  /** 1.83.0: obstacles the robot's camera saw, in one of the px spaces. */
  private _obstacleList(vac: VacuumConfig, key: "obstacles_px" | "obstacles_home_px" = "obstacles_px"): Array<Record<string, any>> {
    const raw = this._intAttrs(vac)?.[key];
    return Array.isArray(raw) ? raw : [];
  }

  private _hasObstacles(vac: VacuumConfig): boolean {
    return this._obstacleList(vac).length > 0 || this._obstacleList(vac, "obstacles_home_px").length > 0;
  }

  /** Toolbar button: show / hide the camera obstacles (1.83.0). */
  private _renderObsToggle(vacs: VacuumConfig[], icon = false) {
    if (!vacs.some((v) => this._hasObstacles(v))) return nothing;
    const on = this._obsShow;
    return html`<button class="mtbtn ${icon ? "mtbtn--icon" : ""} ${on ? "on" : ""}"
        title=${this._t(on ? "Hide obstacles" : "Show obstacles")} aria-label=${this._t("Obstacles")}
        aria-pressed=${on ? "true" : "false"}
        @click=${() => { this._obsShow = !on; this._obsTip = null; this._saveObsShow(); }}>
      <ha-icon icon="mdi:alert-rhombus${on ? "" : "-outline"}"></ha-icon></button>`;
  }

  /** Obstacles of `vac` for one overlay, projected into its SVG space. */
  private _obsMarks(
    vac: VacuumConfig,
    raw: unknown,
    proj: (p: { x: number; y: number }) => Pt,
  ): Array<{ pt: Pt; key: string; label: string }> {
    if (!this._obsShow || !Array.isArray(raw)) return [];
    const out: Array<{ pt: Pt; key: string; label: string }> = [];
    raw.forEach((o: any, i: number) => {
      if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return;
      out.push({ pt: proj({ x: o.x, y: o.y }), key: vac.entity + ":" + i + ":" + o.x + "," + o.y, label: this._obstacleLabel(o) });
    });
    return out;
  }

  private _obstacleLabel(o: Record<string, any>): string {
    const known = ["cable", "pet waste", "shoes", "poop", "pedestal", "extension cord", "weighting scale",
      "clothes", "dustpan", "furniture with a crossbar", "pet", "fabric/paper balls"];
    const l = typeof o.label === "string" ? o.label : "";
    const word = known.includes(l) ? this._t(l) : this._t("Obstacle");
    return word.charAt(0).toUpperCase() + word.slice(1);
  }

  private _saveObsShow(): void {
    try { localStorage.setItem(this._storeKey("obs-show"), this._obsShow ? "1" : "0"); } catch { /* storage unavailable */ }
  }

  private _loadObsShow(): boolean {
    try { return localStorage.getItem(this._storeKey("obs-show")) !== "0"; } catch { return true; }
  }

  private _saveSpShow(): void {
    try { localStorage.setItem(this._storeKey("sp-show"), this._spShow ? "1" : "0"); } catch { /* storage unavailable */ }
  }

  private _loadSpShow(): boolean {
    try { return localStorage.getItem(this._storeKey("sp-show")) === "1"; } catch { return false; }
  }

  /** Tapped a flag on the map: send the robot there (or explain why not). */
  private _renderSpGoBar() {
    const g = this._spGo;
    if (!g) return nothing;
    const vac = this._config.vacuums.find((v) => v.entity === g.entity);
    const point = vac ? this._servicePoints(vac).find((p) => p.name === g.name) : undefined;
    if (!vac || !point) return nothing;
    const name = this._vacName(vac);
    const busy = this._spBusy(vac);
    const here = this._spAt(vac)?.name === point.name;
    const go = async () => {
      if (await this._callNoted("anyvac", "go_to_service_point", { entity_id: vac.entity, name: point.name })) this._spGo = null;
    };
    return html`
      <div class="sp-bar" role="dialog" aria-label=${point.name} @keydown=${(e: KeyboardEvent) => { if (e.key === "Escape") this._spGo = null; }}>
        <div class="sp-bar-head">${this._vacChip(vac.entity)}<b>${point.name}</b></div>
        ${this._renderNotice()}
        <span class="sp-bar-hint"><ha-icon icon="mdi:flag-variant"></ha-icon>${here
          ? this._t("{name} is already there", { name })
          : busy ? this._t("Available when {name} has finished its rooms — going there now would end the room it is cleaning, and it could not continue where it stopped.", { name })
          : this._t("Send {name} to {point}?", { name, point: point.name })}</span>
        <div class="sp-bar-btns">
          <span class="sp-bar-gap"></span>
          <button class="mtbtn" @click=${() => { this._spGo = null; }}><span>${this._t("Cancel")}</span></button>
          <button class="action-btn dock-run sp-save" ?disabled=${busy || here} @click=${() => void go()}>
            <ha-icon icon="mdi:play"></ha-icon><span>${this._t("Go")}</span></button>
        </div>
      </div>`;
  }

  /** The setting bar (instead of the robot sheet while a point is placed). */
  private _renderSpBar() {
    const s = this._spSet;
    if (!s) return nothing;
    const vac = this._config.vacuums[s.idx];
    if (!vac) return nothing;
    const name = this._vacName(vac);
    const title = s.renameOnly ? this._t("Rename {point}", { point: s.from ?? "" })
      : s.from ? this._t("Move {point}", { point: s.from }) : this._t("New service point");
    return html`
      <div class="sp-bar" role="dialog" aria-label=${title} @keydown=${(e: KeyboardEvent) => { if (e.key === "Escape") this._spEnd(); }}>
        <div class="sp-bar-head">${this._vacChip(vac.entity)}<b>${title}</b></div>
        ${this._renderNotice()}
        ${s.renameOnly ? nothing : html`<span class="sp-bar-hint">${s.point
          ? html`<ha-icon icon="mdi:flag-variant"></ha-icon>${this._t("Point placed — tap again to adjust")}`
          : this._t("Tap the spot on the map where {name} should park — or save where it stands now.", { name })}</span>`}
        <label class="sp-name"><span>${this._t("Name")}</span>
          <input class="sp-name-input" maxlength="40" .value=${s.name}
            @input=${(e: Event) => { this._spSet = { ...s, name: (e.target as HTMLInputElement).value }; }}
            @keydown=${(e: KeyboardEvent) => { if (e.key === "Enter") void this._spSave(false); }}></label>
        <div class="sp-bar-btns">
          ${s.renameOnly ? nothing : html`<button class="mtbtn" @click=${() => void this._spSave(true)}>
            <ha-icon icon="mdi:crosshairs-gps"></ha-icon><span>${this._t("Use where {name} stands", { name })}</span></button>`}
          <span class="sp-bar-gap"></span>
          <button class="mtbtn" @click=${() => this._spEnd()}><span>${this._t("Cancel")}</span></button>
          <button class="action-btn dock-run sp-save" ?disabled=${!s.renameOnly && !s.point || !s.name.trim()} @click=${() => void this._spSave(false)}>
            <span>${this._t("Save")}</span></button>
        </div>
      </div>`;
  }

  /** docs/46 G2: does the landscape right column render as the plan column
   *  (themed, integration present, not the `debug_dense_dock` dense view)? */
  private _usesPlanColumn(): boolean {
    return this._profile === "landscape" && !!this._config.layout && this._themed() && !this._config.debug_dense_dock
      && this._config.vacuums.some((v) => this._intAttrs(v));
  }

  /** docs/46 G2: the landscape right column. Top to bottom: the pass mode;
   *  the plan — the picked rooms (or the whole home) in the order they get
   *  done, each with the robot assigned to its dry / wet pass (tap = pin, as
   *  before) and the time it's done; while a job runs, its passes exactly as
   *  `job_progress` publishes them; and the footer with the finish time and
   *  the one hold-START (CANCEL while running). Every number comes from the
   *  integration (`anyvac.plan` timeline, `job_progress`), docs/14. */
  private _renderPlanColumn(vacs: VacuumConfig[]) {
    const mode = this._planMode;
    const allKeys = this._allRoomKeys();
    const selKeys = allKeys.filter((k) => this._isRoomSelectedAny(k, vacs));
    const runKeys = selKeys.length ? selKeys : allKeys;
    if (runKeys.length) this._fetchPlan(runKeys, mode);
    const pv = this._planPreview && this._planPreview.key === this._planKey(runKeys, mode) ? this._planPreview : null;
    const names = new Map(this._mergedRoomDefs(vacs).map(({ r }) => [r.key, r.name ?? r.key] as const));
    const byEnt = new Map(this._config.vacuums.map((v) => [v.entity, v] as const));
    const jp = this._jobProgress();
    const runHid = "dock-run";
    // docs/49 F1: the list reserves room for the rooms the card is configured
    // with (2..6 rows, scrolling inside beyond that), whatever is selected or
    // planned. Its height used to follow the row count, and in a fixed-height
    // card the map is what gives way: 323 → 434 → 393 → 323 px for 0 / 1 / 3 / 5
    // picked rooms.
    const planRows = String(Math.min(6, Math.max(2, allKeys.length)));
    const holdBtn = (cls: string, icon: string, text: string, enabled: boolean, fn: () => void) => html`
      <button class="action-btn dock-run ${cls} ${enabled && this._holdId === runHid ? "action-btn--holding" : ""}"
        ?disabled=${!enabled}
        @pointerdown=${enabled ? this._holdStart(runHid, fn) : nothing}
        @pointermove=${this._holdMove}
        @pointerup=${this._holdEnd} @pointerleave=${this._holdEnd} @pointercancel=${this._holdEnd}>
        <div class="hold-ring"></div>
        <ha-icon icon=${icon}></ha-icon><span>${text}</span>
      </button>`;

    if (jp && this._jobLanes(jp)) {
      const left = typeof jp.eta_min_left === "number" ? Math.round(jp.eta_min_left) : null;
      return html`
        <div class="dock plan-col q-col">
          <div class="plan-head">
            <span>${this._t("Queue · {done} of {total} {rooms} done", { done: jp.rooms_done ?? 0, total: jp.rooms_total ?? 0, rooms: this._pl(Number(jp.rooms_total ?? 0), "room|rooms") })}</span>
            ${this._queueAdd ? nothing : this._renderQueueViewToggle()}
          </div>
          ${this._renderNotice()}
          <div class="q-scroll">${this._renderQueueBody(jp, "column")}</div>
          ${this._queueAdd ? nothing : html`
          <div class="plan-foot">
            ${this._renderQueueAddBtn()}
            <span class="plan-sum">
              <b>${jp.finish_at ? this._t(jp.open_wait ? "Done not before {time}" : "Done around {time}", { time: this._clockStr(jp.finish_at) }) : this._t("Cleaning")}${jp.finish_at ? this._etaBand(jp.finish_band_min, jp.confidence) : nothing}</b>
              <small>${left !== null ? this._t("~{min} min left", { min: left }) : ""}</small>
            </span>
            ${holdBtn("plan-cancel", "mdi:stop", this._t("Cancel · hold"), true, () => void this._call("anyvac", "cancel", {}))}
          </div>`}
        </div>`;
    }
    if (jp && Array.isArray(jp.rooms)) {
      const rows = jp.rooms as Array<Record<string, any>>;
      const left = typeof jp.eta_min_left === "number" ? Math.round(jp.eta_min_left) : null;
      return html`
        <div class="dock plan-col">
          <div class="plan-head">
            <span>${this._t("Plan · {done} of {total} passes done", { done: jp.passes_done ?? 0, total: jp.passes_total ?? rows.length })}</span>
          </div>
          <div class="plan-rows" style=${styleMap({ "--plan-n": planRows })}>
            ${rows.map((r) => {
              const vc = byEnt.get(r.vacuum);
              const st = r.state === "done" ? "done" : r.state === "active" ? "active" : "queued";
              return html`
                <div class="plan-row plan-row--${st}">
                  <ha-icon class="plan-kind" icon=${r.kind === "wet" ? "mdi:water" : "mdi:broom"}></ha-icon>
                  <span class="plan-name">${names.get(r.room) ?? r.room}</span>
                  <span class="dock-avatars">${vc ? this._vacChip(vc.entity) : nothing}</span>
                  <span class="plan-when">${st === "done" ? html`<ha-icon icon="mdi:check"></ha-icon>`
                    : st === "active" ? html`<b>${Math.round(Number(r.pct ?? 0))} %</b>` : nothing}</span>
                </div>`;
            })}
          </div>
          <div class="plan-foot">
            <span class="plan-sum">
              <b>${jp.finish_at ? this._t(jp.open_wait ? "Done not before {time}" : "Done around {time}", { time: this._clockStr(jp.finish_at) }) : this._t("Cleaning")}${jp.finish_at ? this._etaBand(jp.finish_band_min, jp.confidence) : nothing}</b>
              <small>${left !== null ? this._t("~{min} min left", { min: left }) : ""}</small>
            </span>
            ${holdBtn("plan-cancel", "mdi:stop", this._t("Cancel · hold"), true, () => void this._call("anyvac", "cancel", {}))}
          </div>
        </div>`;
    }

    const dryOf = pv?.dry ?? new Map<string, string>();
    const wetOf = pv?.wet ?? new Map<string, string>();
    const unsequenced = new Set(pv?.unsequenced ?? []);
    const unassigned = new Set(this._unassignedRooms(runKeys, mode, true));
    const fin = pv?.finish;
    const order = [...runKeys].sort((a, b) => (fin?.get(a) ?? Infinity) - (fin?.get(b) ?? Infinity));
    const now = Date.now();
    const at = (min: number | undefined) =>
      min === undefined ? "" : this._clockStr(new Date(now + min * 60000).toISOString());
    const pinTap = (key: string, kind: "dry" | "wet", shown: string | undefined) =>
      this._pinCandidates(key, kind).length > 1
        ? (e: Event) => { e.stopPropagation(); this._cycleRoomPin(key, kind, shown); }
        : undefined;
    const modeBtn = (m: "dry" | "wet" | "both", icon: string, label: string) => html`
      <button class="dock-mode ${mode === m ? "on" : ""}" aria-pressed=${mode === m ? "true" : "false"}
        @click=${(e: Event) => { e.stopPropagation(); this._planMode = m; }}>
        <ha-icon icon=${icon}></ha-icon><span>${this._t(label)}</span>
      </button>`;
    const who = (m: Map<string, string>) => [...new Set(runKeys.map((k) => m.get(k)).filter((e): e is string => !!e))]
      .map((e) => (byEnt.get(e) ? this._vacName(byEnt.get(e)!) : e)).join(" + ");
    const dryWho = mode !== "wet" ? who(dryOf) : "";
    const wetWho = mode !== "dry" ? who(wetOf) : "";
    const how = [dryWho && this._t("dry {who}", { who: dryWho }), wetWho && this._t("wet {who}", { who: wetWho })].filter(Boolean).join(this._t(", then "));
    const eta = pv?.eta ?? null;
    return html`
      <div class="dock plan-col">
        <div class="dock-head">
          ${modeBtn("dry", "mdi:broom", "Dry")}${modeBtn("wet", "mdi:water", "Wet")}${modeBtn("both", "mdi:water-plus", "Both")}
        </div>
        <div class="plan-head">
          <span>${selKeys.length ? this._t("Selected · {n} {rooms}", { n: selKeys.length, rooms: this._pl(selKeys.length, "room|rooms") }) : this._t("Whole home · {n} {rooms}", { n: allKeys.length, rooms: this._pl(allKeys.length, "room|rooms") })}</span>
          ${selKeys.length ? html`<button class="plan-clear" @click=${() => this._clearRoomSelection()}>${this._t("Clear · whole home")}</button>` : nothing}
        </div>
        <div class="plan-rows" style=${styleMap({ "--plan-n": planRows })}>
          ${order.map((k) => html`
            <div class="plan-row">
              <span class="plan-name">${names.get(k) ?? k}</span>
              ${unassigned.has(k) ? html`<ha-icon class="dock-unassigned" icon="mdi:robot-off"
                title=${this._t("No available robot for this room's {mode} pass — check that a vacuum is configured with the right role and knows this room.", { mode: this._t(mode) })}></ha-icon>` : nothing}
              ${pv?.skipped?.has(k) ? html`<ha-icon class="dock-rule" icon="mdi:hand-back-left"
                title=${this._ruleText(pv.skipped.get(k)!)}></ha-icon>` : nothing}
              ${unsequenced.has(k) ? html`<ha-icon class="dock-unseq" icon="mdi:sort-variant-off"
                title=${this._t("No cleaning order set for this room — the time estimate may be off. Set the order in the card editor's Global tab.")}></ha-icon>` : nothing}
              <span class="dock-avatars">
                ${mode !== "wet" ? this._vacChip(dryOf.get(k), pinTap(k, "dry", dryOf.get(k))) : nothing}
                ${mode !== "dry" ? this._vacChip(wetOf.get(k), pinTap(k, "wet", wetOf.get(k))) : nothing}
              </span>
              <span class="plan-when">${pv?.skipped?.has(k) ? this._t("skipped") : at(fin?.get(k))}</span>
            </div>`)}
        </div>
        ${mode !== "dry" && pv?.station?.size ? html`
          <div class="plan-note">
            ${[...pv.station].map(([ent, reason]) => html`<span>
              <ha-icon icon="mdi:water-off"></ha-icon>${this._t("{name}: mopping will wait · {reason}", {
                name: byEnt.get(ent) ? this._vacName(byEnt.get(ent)!) : ent, reason: this._stationText(reason) })}</span>`)}
          </div>` : nothing}
        <div class="plan-foot">
          <span class="plan-sum">
            <b>${eta !== null ? this._t("Done around {time}", { time: at(eta) }) : this._t("Whole plan")}${eta !== null ? this._etaBand(pv?.band, pv?.conf) : nothing}</b>
            <small>${[how, eta !== null ? "~" + this._timeStr(eta).replace(/^~/, "") : ""].filter(Boolean).join(" · ")}</small>
          </span>
          ${holdBtn("", "mdi:play", this._t("Start · hold"), runKeys.length > 0, () => this._runOrchestrated(runKeys, this._planMode))}
        </div>
      </div>`;
  }

  /** docs/25 §10 third follow-up (2026-07-24): dock hardware tier, read from
   *  `dock_status.dock_type` (already flowing through the integration sensor,
   *  zero new backend work). `dock_type` maps to `python-roborock`'s
   *  `RoborockDockTypeCode` — live-verified against the user's real HA
   *  (dock_type null/absent → S6, `1` → S7 MaxV, `10` → S8 MaxV Ultra):
   *    null/undefined/0  → no dock at all (S6 — not even auto-empty)
   *    1 (auto_empty_dock) / 5 (auto_empty_dock_pure) → empty-only dock
   *    everything else (3 empty_wash_fill, 6 s7_max_ultra, 7 s8, 10
   *      s8_maxv_ultra, ...) → full wash+dry(+plumbing) dock
   *  "empty" tier gets ONLY the Empty action and none of the dock-mounted
   *  consumables (dock brush/strainer) — those entities can technically
   *  exist in HA's registry even on an empty-only unit (the integration
   *  creates them per device *model*, not per physically-installed
   *  accessory) but report "unavailable"; confirmed live on the user's S7
   *  MaxV before this fix shipped. */
  private _dockTier(vac: VacuumConfig): "none" | "empty" | "full" {
    const dt = this._intAttrs(vac)?.dock_status?.dock_type as number | null | undefined;
    if (dt === null || dt === undefined || dt === 0) return "none";
    if (dt === 1 || dt === 5) return "empty";
    return "full";
  }

  /** Which dock cycles this vacuum's dock can actually run (2026-09-02).
   *
   *  Preferred source is `dock_status.features` — the backend reads
   *  `properties_api.device_features.dock_features`, the very same
   *  `RoborockDockFeatures` flags HA 2026.9's own dock switches gate on. That
   *  retires the guesswork docs/26 §3 recorded ("HA has no documented way to
   *  report which dock accessories are installed") and the hand-maintained
   *  `dock_type` tier table it forced (`_dockTier` above).
   *
   *  `_dockTier` stays as the fallback for an older integration paired with this
   *  card — the tier is a coarser answer, not a wrong one, so degrading to it is
   *  honest. `has_dock` is only trusted when the backend actually reported it;
   *  an all-null `features` block (library renamed something) falls back too,
   *  rather than silently hiding every dock button.
   *
   *  Pump and self-clean have no capability flag of their own; both act on the
   *  cleaning sink, which only exists on a washable dock, so they follow `wash`. */
  private _dockCaps(vac: VacuumConfig): { hasDock: boolean; collect: boolean; wash: boolean; dry: boolean } {
    const f = this._intAttrs(vac)?.dock_status?.features as
      | Record<string, boolean | null> | undefined;
    if (f && (f.has_dock !== null && f.has_dock !== undefined)) {
      return {
        hasDock: !!f.has_dock,
        collect: !!f.is_collectable,
        wash: !!f.is_washable,
        dry: !!f.is_dryable,
      };
    }
    const tier = this._dockTier(vac);
    return {
      hasDock: tier !== "none",
      collect: tier !== "none",
      wash: tier === "full",
      dry: tier === "full",
    };
  }

  /** Cache key for anything that branches on dock capabilities — see `_careItems`. */
  private _dockCapsKey(vac: VacuumConfig): string {
    const c = this._dockCaps(vac);
    return `${c.hasDock ? 1 : 0}${c.collect ? 1 : 0}${c.wash ? 1 : 0}${c.dry ? 1 : 0}`;
  }

  /** Is a dock cycle running right now? Backend-derived (`dock_status.running`,
   *  mirroring HA 2026.9's dock switches); `null` when this integration version
   *  does not publish it, which the caller renders as a plain start button. */
  private _dockRunning(vac: VacuumConfig, kind: "empty" | "wash" | "dry"): boolean | null {
    const r = this._intAttrs(vac)?.dock_status?.running as
      | Record<string, boolean | null> | undefined;
    if (!r) return null;
    const v = r[kind];
    return v === null || v === undefined ? null : !!v;
  }

  /** docs/46 G1: the robot sheet's Dock tab — this robot's dock only (was
   *  the global Dock sheet with a tab per robot, docs/25 §10). A one-line
   *  state first (error / a tank flag / a running cycle / ready), then the
   *  tank flags, then the actions the dock can do (`_dockCaps`: an
   *  empty-only dock gets Empty alone). Everything in-flow inside the sheet
   *  — no floating layer (docs/21 §5b). Raw `dock_status` only behind
   *  `debug`: its encodings aren't documented upstream. */
  private _renderDockTab(vac: VacuumConfig) {
    const caps = this._dockCaps(vac);
    const dock = this._intAttrs(vac)?.dock_status as Record<string, unknown> | undefined;
    const act = (service: string, action?: "start" | "stop") => () =>
      void this._call("anyvac", service, {
        entity_id: vac.entity,
        ...(action ? { action } : {}),
      });
    /** Empty/wash/dry are cycles the dock ends on its own, so the button is a
     *  toggle: it starts one, and turns into Stop while one is running
     *  (`anyvac.dock_*` grew an `action` parameter for this, mirroring the
     *  start/stop pairs HA 2026.9's own dock switches use). Running state comes
     *  from the backend, never re-derived here (docs/14 rule 1); when the paired
     *  integration is too old to publish it, `_dockRunning` returns null and the
     *  button stays a plain start — no guessing, no dead Stop button. */
    const cycle = (
      service: string,
      kind: "empty" | "wash" | "dry",
      icon: string,
      label: string
    ) => {
      const running = this._dockRunning(vac, kind);
      return html`
        <button class="dock-sheet-action ${running ? "running" : ""}"
          title=${running ? this._t("Stop {what}", { what: this._t(label).toLowerCase() }) : this._t(label)}
          @click=${act(service, running ? "stop" : "start")}>
          <ha-icon icon=${running ? "mdi:stop" : icon}></ha-icon>
          <span>${running ? this._t("Stop") : this._t(label)}</span>
        </button>`;
    };
    const tanks = this._careItems(vac).filter((r) => r.binary);
    const badTanks = tanks.filter((r) => this.hass.states[r.binary!]?.state === "on");
    const err = dock?.dock_error_status;
    const hasErr = err !== null && err !== undefined && err !== 0 && err !== "0";
    const runningLabel = (["empty", "wash", "dry"] as const)
      .filter((k) => this._dockRunning(vac, k))
      .map((k) => this._t({ empty: "Emptying the bin", wash: "Washing the mop", dry: "Drying the mop" }[k]));
    const bad = hasErr || badTanks.length > 0;
    // docs/47 §3: the backend names the error (`dock_status.dock_error`, an
    // enum name like "water_empty"); older integrations only send the code.
    const errName = typeof dock?.dock_error === "string" ? dock.dock_error.replace(/_/g, " ") : "";
    const stateText = hasErr ? (errName ? this._t("Dock error: {name}", { name: errName }) : this._t("The dock reports an error"))
      : badTanks.length ? badTanks.map((r) => r.label).join(", ") + " — " + this._t("check")
      : runningLabel.length ? runningLabel.join(" · ")
      : this._t("Dock ready");
    return html`
      <div class="rs-pane">
        <div class="rs-dock-state ${bad ? "bad" : ""}">
          <ha-icon icon=${bad ? "mdi:alert-circle-outline" : runningLabel.length ? "mdi:progress-clock" : "mdi:check-circle-outline"}></ha-icon>
          <span>${stateText}</span>
          ${hasErr ? html`
            <button class="rs-dock-resolve" title=${this._t("Confirm the error is fixed, like Resolved in the Roborock app")}
              @click=${act("dock_resolve_error")}>
              <ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${this._t("Resolved")}</span>
            </button>` : nothing}
        </div>
        ${tanks.length ? html`
          <div class="dock-sheet-care">
            ${tanks.map((row) => {
              const on = this.hass.states[row.binary!]?.state === "on";
              return html`
                <div class="dock-sheet-care-row">
                  <span class="dock-sheet-care-label">${row.label}</span>
                  <span class="dock-sheet-care-badge ${on ? "warn" : ""}">${on ? this._t("Check") : "OK"}</span>
                </div>`;
            })}
          </div>` : nothing}
        ${this._config.debug && dock ? html`
          <div class="dock-sheet-debug">
            ${
              // `dock_status` was all scalars until 1.3.0 added the nested
              // `features` and `running` objects — `String(val)` turned those
              // into "[object Object]", which is exactly the information the
              // debug strip exists to show (field-caught 2026-09-06). Nested
              // objects are flattened one level into `parent.key` rows and
              // their false/null entries are KEPT: for a capability flag,
              // "reported false" and "not reported" are different answers, and
              // telling them apart is the whole point of looking here.
              Object.entries(dock).flatMap(([k, val]) =>
                val !== null && typeof val === "object" && !Array.isArray(val)
                  ? Object.entries(val as Record<string, unknown>)
                      .map(([sk, sv]) => [`${k}.${sk}`, sv] as const)
                  : [[k, val] as const]
              )
                .filter(([k, val]) => val !== undefined && (val !== null || k.includes(".")))
                .map(([k, val]) => html`<span>${k}: ${val === null ? "null" : String(val)}</span>`)
            }
          </div>` : nothing}
        ${caps.hasDock ? html`
          <div class="dock-sheet-actions">
            ${caps.collect ? cycle("dock_empty", "empty", "mdi:delete-empty", "Empty") : nothing}
            ${caps.wash ? cycle("dock_wash", "wash", "mdi:water", "Wash") : nothing}
            ${caps.dry ? cycle("dock_dry", "dry", "mdi:hair-dryer", "Dry") : nothing}
            ${caps.wash ? html`
              <button class="dock-sheet-action" @click=${act("dock_pump")}>
                <ha-icon icon="mdi:water-pump"></ha-icon><span>${this._t("Pump")}</span>
              </button>
              <button class="dock-sheet-action" @click=${act("dock_self_clean")}>
                <ha-icon icon="mdi:autorenew"></ha-icon><span>${this._t("Self-clean")}</span>
              </button>` : nothing}
          </div>` : nothing}
      </div>
    `;
  }

  /** docs/46 G1: the robot sheet's Care tab — this robot's consumables (body
   *  parts from its own device, brush/strainer from its dock), worst first:
   *  % rows ascending, then hour-only rows in their usual order. A bar shows
   *  % left; a row at or below `care_warn_pct` is marked. Reset keeps the
   *  docs/25 §10 spinner until the watched sensor actually moves. */
  private _renderCareTab(vac: VacuumConfig) {
    const warn = this._careWarnPct();
    const rows = this._careItems(vac).filter((r) => !r.binary)
      .map((r, i) => ({ r, i, pct: this._carePct(r) }))
      .sort((a, b) => (a.pct ?? 1e9) - (b.pct ?? 1e9) || a.i - b.i);
    // docs/25 §10 field-caught: `pendingKey` is the entity we actually WATCH
    // for the reset to land (the sensor, when we have one — falls back to
    // the button's own id for rows with no time-left sensor).
    const reset = (row: CareRow) => (e: Event) => {
      e.stopPropagation();
      const pendingKey = row.entity ?? row.reset!;
      const next = new Map(this._careResetPending);
      next.set(pendingKey, Date.now());
      this._careResetPending = next;
      // Hard fallback: clear the spinner even if the poll never lands
      // (offline vacuum, entity removed, ...) — see `_careResetPending` doc.
      setTimeout(() => {
        if (this._careResetPending.get(pendingKey) === next.get(pendingKey)) {
          const cleared = new Map(this._careResetPending);
          cleared.delete(pendingKey);
          this._careResetPending = cleared;
        }
      }, 40000);
      void this._call("button", "press", { entity_id: row.reset! });
    };
    return html`
      <div class="rs-pane">
        <div class="dock-sheet-care rs-care">
          ${rows.map(({ r: row, pct }) => {
            const low = pct !== null && pct <= warn;
            const pending = !!row.reset && this._careResetPending.has(row.entity ?? row.reset);
            return html`
              <div class="dock-sheet-care-row ${low ? "low" : ""}">
                <span class="rs-care-main">
                  <span class="rs-care-line">
                    ${low ? html`<ha-icon class="rs-care-warn" icon="mdi:alert-outline"></ha-icon>` : nothing}
                    <span class="dock-sheet-care-label">${row.label}</span>
                    <span class="dock-sheet-care-value">${this._careValue(row)}</span>
                  </span>
                  ${pct !== null ? html`<span class="rs-care-bar"><span style=${styleMap({ width: pct + "%" })}></span></span>` : nothing}
                </span>
                ${row.reset ? html`
                  <button class="dock-sheet-care-reset ${pending ? "pending" : ""}"
                    title=${this._t("Reset {label}", { label: row.label })} aria-label=${this._t("Reset {label}", { label: row.label })} ?disabled=${pending} @click=${reset(row)}>
                    <ha-icon icon=${pending ? "mdi:loading" : "mdi:refresh"}></ha-icon>
                  </button>` : nothing}
              </div>`;
          })}
          ${this._renderBatteryHealthRow(vac)}
        </div>
        <span class="rs-note">Worst first · marked at ${warn} % or less</span>
      </div>
    `;
  }

  /** docs/25 §10 follow-up (2026-07-25): mode picker sheet — the START bar's
   *  left segment opens this (see `_renderStartBar`) as an in-flow panel,
   *  reusing the `.dock-mode` button look (dry/wet/both). Picking a mode
   *  closes the sheet immediately — there's nothing else to configure here. */
  private _renderModeSheet() {
    if (!this._modeSheetOpen) return nothing;
    const mode = this._planMode;
    const pick = (m: "dry" | "wet" | "both") => (e: Event) => {
      e.stopPropagation();
      this._planMode = m;
      this._modeSheetOpen = false;
    };
    const modeBtn = (m: "dry" | "wet" | "both", icon: string, label: string) => html`
      <button class="dock-mode ${mode === m ? "on" : ""}" @click=${pick(m)}>
        <ha-icon icon=${icon}></ha-icon><span>${this._t(label)}</span>
      </button>`;
    return html`
      <div class="dock-sheet">
        <div class="dock-head">
          ${modeBtn("dry", "mdi:broom", "Dry")}${modeBtn("wet", "mdi:water", "Wet")}${modeBtn("both", "mdi:water-plus", "Both")}
        </div>
      </div>
    `;
  }

  /** START region (portrait bottom bar, docs/18 §7d): ALWAYS the orchestrated
   *  intent (anyvac.clean); while anything runs it flips to a cancel bar.
   *  docs/25 §5 (cockpit minimalism): no explicit room selection is NOT a dead
   *  end — it means "whole home", and START stays immediately pressable from
   *  the moment the card opens. Room selection / Dry-Wet-Both stay on screen
   *  as refinement, not as a gate the user has to clear first.
   *  docs/25 §10 follow-up (2026-07-25): the mode buttons that used to live
   *  in `.dock-head` above the bar sit in the bar itself (`_renderDock` only
   *  still renders `.dock-head` when there's no separate `start` region,
   *  i.e. landscape); the mode segment toggles `_renderModeSheet` in the
   *  `dock` region. docs/46 G1: the bar's Dock segment is gone — the dock is
   *  per robot now, in the robot sheet's Dock tab. */
  private _renderStartBar() {
    const vacs = this._config.vacuums;
    const hasInt = vacs.some((v) => this._intAttrs(v));
    const selKeys = this._allRoomKeys().filter((k) => this._isRoomSelectedAny(k, vacs));
    const runKeys = selKeys.length ? selKeys : this._allRoomKeys();
    // docs/58 A1: a job that is under way decides, not the robots' states — a
    // robot washing its mop, charging or waiting reads "docked", and the bar
    // offered START, which replaced the running job (docs/14 rule 4).
    const job = !!this._jobProgress();
    const anyCleaning = job || vacs.some((v) => this._isCleaning(v));
    const hid = "startbar";
    const modeIcon = { dry: "mdi:broom", wet: "mdi:water", both: "mdi:water-plus" }[this._planMode];
    const modeLabel = this._t({ dry: "Dry", wet: "Wet", both: "Both" }[this._planMode]);
    const modeSeg = html`
      <button class="start-seg start-seg--mode ${this._modeSheetOpen ? "on" : ""}"
        title=${this._t("Clean type — tap to change")}
        @click=${(e: Event) => { e.stopPropagation(); this._modeSheetOpen = !this._modeSheetOpen; }}>
        <ha-icon icon=${modeIcon}></ha-icon>
        <span>${modeLabel}</span>
      </button>`;
    if (anyCleaning) {
      return html`
        <div class="start-row">
          ${modeSeg}
          <button class="start-bar start-bar--cancel ${this._holdId === hid ? "action-btn--holding" : ""}"
            @pointerdown=${this._holdStart(hid, () => {
              if (job) void this._call("anyvac", "cancel", {});
              // A clean started elsewhere (the Roborock app) is no job of ours:
              // `anyvac.cancel` has nothing to stop there.
              else for (const v of vacs) {
                if (!this._isCleaning(v)) continue;
                if (hasInt) void this._call("vacuum", "return_to_base", { entity_id: v.entity });
                else void this._pause(v);
              }
            })}
            @pointermove=${this._holdMove}
            @pointerup=${this._holdEnd} @pointerleave=${this._holdEnd} @pointercancel=${this._holdEnd}>
            <div class="hold-ring"></div>
            <ha-icon icon="mdi:stop"></ha-icon>
            <span>${this._t("Cancel · hold")}</span>
          </button>
        </div>`;
    }
    const canStart = hasInt && runKeys.length > 0;
    const scopeLabel = selKeys.length ? selKeys.length + " " + this._pl(selKeys.length, "room|rooms") : this._t("whole home");
    return html`
      <div class="start-row">
        ${modeSeg}
        <button class="start-bar ${canStart && this._holdId === hid ? "action-btn--holding" : ""}"
          ?disabled=${!canStart}
          title=${hasInt ? "" : this._t("Requires the AnyVac integration")}
          @pointerdown=${canStart ? this._holdStart(hid, () => this._runOrchestrated(runKeys, this._planMode)) : nothing}
          @pointermove=${this._holdMove}
          @pointerup=${this._holdEnd} @pointerleave=${this._holdEnd} @pointercancel=${this._holdEnd}>
          <div class="hold-ring"></div>
          <ha-icon icon="mdi:play"></ha-icon>
          <span>${this._t("Start · {scope} · hold", { scope: scopeLabel })}</span>
        </button>
      </div>`;
  }

  /** Setting presets for a vacuum; falls back to a single default synthesized from clean_action. */
  /** The card config's own presets (before 1.67.0 the only ones): the list,
   *  or a single default synthesized from clean_action. Read only in degraded
   *  mode, with an integration older than 1.67.0, and until the one-time
   *  upload lands (`_migrateToIntegration`). */
  private _configPresets(vac: VacuumConfig): SettingPreset[] {
    if (vac.presets && vac.presets.length) return vac.presets;
    const ca = vac.clean_action as Partial<NativeAutoCleanAction> | undefined;
    return [{
      id: "default",
      label: this._t("Default"),
      suction_level: ca?.suction_level,
      mop_mode: ca?.mop_mode,
      mop_intensity: ca?.mop_intensity,
      repeat: ca?.repeat,
    }];
  }
  /** The vacuum's presets as the integration keeps them (1.67.0), when it
   *  does: `presets_set` true. Undefined → the card's own config applies. */
  private _intPresets(vac: VacuumConfig): { presets: SettingPreset[]; active: string | null } | undefined {
    const at = this._intAttrs(vac);
    if (!at || !at.presets_set || !Array.isArray(at.presets)) return undefined;
    return { presets: (at.presets as BackendPreset[]).map(fromBackend), active: (at.preset_active as string) ?? null };
  }
  /** Setting presets for a vacuum. With the integration (1.67.0+) they live
   *  there (presets.py) and the planner uses the chosen one for every caller;
   *  the card only shows them and changes the choice. */
  private _settingPresets(vac: VacuumConfig): SettingPreset[] {
    const ip = this._intPresets(vac);
    if (ip) return ip.presets.length ? ip.presets : [{ id: "default", label: this._t("Default") }];
    return this._configPresets(vac);
  }
  /** Preset chosen here and sent (`anyvac.select_preset`), shown until the
   *  sensor reports it. */
  @state() private _presetSent = new Map<string, string>();
  private _activePresetId(vac: VacuumConfig): string {
    const presets = this._settingPresets(vac);
    const ip = this._intPresets(vac);
    if (ip) {
      const sent = this._presetSent.get(vac.entity);
      if (sent && sent !== ip.active && presets.some((p) => p.id === sent)) return sent;
      if (ip.active && presets.some((p) => p.id === ip.active)) return ip.active;
      return presets[0]?.id ?? "default";
    }
    const sel = this._activePresets.get(vac.entity);
    if (sel && presets.some((p) => p.id === sel)) return sel;
    return presets[0]?.id ?? "default";
  }
  private _activePreset(vac: VacuumConfig): SettingPreset {
    const presets = this._settingPresets(vac);
    const id = this._activePresetId(vac);
    return presets.find((p) => p.id === id) ?? presets[0];
  }
  /** With the integration's presets the choice is shared — every dashboard
   *  and caller uses it (`anyvac.select_preset`); otherwise it is this card's. */
  private _setActivePreset(vac: VacuumConfig, id: string): void {
    if (this._intPresets(vac)) {
      const sent = new Map(this._presetSent);
      sent.set(vac.entity, id);
      this._presetSent = sent;
      void (this.hass as any).callService("anyvac", "select_preset", { vacuum: vac.entity, preset: id })
        .catch((err: unknown) => {
          console.warn("[anyvac-card] select_preset failed:", err);
          const back = new Map(this._presetSent); back.delete(vac.entity); this._presetSent = back;
        });
      return;
    }
    const next = new Map(this._activePresets);
    next.set(vac.entity, id);
    this._activePresets = next;
  }

  /** v1.1.0 (2026-08-03): sits INLINE beside the START button now
   *  (`.actions--idle`, `_renderActions`) instead of stacked above it as its
   *  own full-width wrapping row — was the single caller (only used from
   *  the idle branch of `_renderActions`), so repurposing its own layout in
   *  place is safe. `overflow-x:auto` degrades gracefully for 3+ presets
   *  (scrolls) instead of wrapping to a second row, which would reintroduce
   *  the extra vertical row this redesign removes; `flex-shrink:0` on each
   *  chip keeps them from being squashed illegibly narrow by the sibling
   *  START button's own `flex:1`. */
  private _renderPresetChips(vac: VacuumConfig) {
    const presets = this._settingPresets(vac);
    if (presets.length < 2) return nothing;  // only when there is a real choice
    const activeId = this._activePresetId(vac);
    const color = this._color(vac);
    return html`
      <div class="preset-chip-row">
        ${presets.map((p) => {
          const active = p.id === activeId;
          return html`<button
            @click=${(e: Event) => { e.stopPropagation(); this._setActivePreset(vac, p.id); }}
            style=${styleMap({
              display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: "0",
              padding: "4px 10px", borderRadius: "var(--avc-th-r-pill, 14px)", cursor: "pointer",
              fontSize: "var(--avc-th-fs-s, 12px)", lineHeight: "1",
              border: "1px solid " + (active ? color : "rgba(var(--avc-ink-rgb),0.15)"),
              background: active ? this._colorBg(vac) : "rgba(var(--avc-ink-rgb),0.04)",
              color: active ? "rgb(var(--avc-ink-rgb))" : "rgba(var(--avc-ink-rgb),0.55)",
            })}
          >
            ${p.icon ? html`<ha-icon icon=${p.icon} style="--mdc-icon-size:14px"></ha-icon>` : nothing}
            <span>${p.label}</span>
          </button>`;
        })}
      </div>
    `;
  }

  private async _startClean(vac: VacuumConfig): Promise<void> {
    const selected = (this._roomsFor(vac)).filter((r) => this._isRoomSelected(r, vac));
    if (selected.length === 0) return;

    // ── Kontrakt v2: with the integration present, the START button sends an
    // INTENT restricted to THIS vacuum — segment resolve, settings application and
    // session tracking are backend-side (anyvac.clean, docs/14 §3.7). No in-flight
    // tracking, events or notifications here (docs/14 §3.1, §3.10).
    if (this._intAttrs(vac)) {
      // The settings come from the vacuum's chosen preset in the integration
      // (1.67.0) — chosen with the chips, so nothing to send here.
      await this._call("anyvac", "clean", {
        rooms: selected.map((r) => r.key),
        mode: this._liveCleanType(vac),
        vacuums: [vac.entity],
      });
      return;
    }

    // ── Degraded mode (no integration, docs/14 §8): dumb direct commands. ──
    if (!vac.clean_action) return;

    // Script strategy
    if (vac.clean_action.type === "script") {
      const action = vac.clean_action as ScriptCleanAction;
      const variables: Record<string, unknown> = {};
      for (const [key, template] of Object.entries(action.variables ?? {})) {
        variables[key] = template
          .replace("{{ entity }}", vac.entity)
          .replace("{{ selected_segments }}", JSON.stringify(selected.map((r) => r.segment_id).filter(Boolean)))
          .replace("{{ selected_room_keys }}", JSON.stringify(selected.map((r) => r.key)))
          .replace("{{ selected_area_ids }}", JSON.stringify(selected.map((r) => r.area_id).filter(Boolean)));
      }
      await this._call("script", "turn_on", { entity_id: action.entity_id, variables });
      return;
    }

    // Native variants: pre-set fan / mop from the active setting preset (default
    // preset = the values from clean_action, so behaviour is unchanged when no
    // custom presets are defined), then call vacuum.
    const nativeAction = vac.clean_action as NativeCleanAction | NativeAreaCleanAction | NativeAutoCleanAction;
    const ap = this._activePreset(vac);
    const apMopMode = ap.mop_mode ?? nativeAction.mop_mode;
    const apMopInt = ap.mop_intensity ?? nativeAction.mop_intensity;
    const apSuction = ap.suction_level ?? nativeAction.suction_level;
    if (nativeAction.mop_mode_entity && apMopMode) {
      await this._call("select", "select_option", { entity_id: nativeAction.mop_mode_entity, option: apMopMode });
    }
    if (nativeAction.mop_intensity_entity && apMopInt) {
      await this._call("select", "select_option", { entity_id: nativeAction.mop_intensity_entity, option: apMopInt });
    }
    if (apSuction) {
      await this._call("vacuum", "set_fan_speed", { entity_id: vac.entity, fan_speed: apSuction });
    }

    if (vac.clean_action.type === "native-area") {
      // Uses HA vacuum.clean_area — area_id resolved via area_mappings. No repeat
      // (docs/13 A1); repeat lives server-side in anyvac.clean (docs/14 §3.8).
      try {
        await this.hass.callService(
          "vacuum", "clean_area",
          { cleaning_area_id: selected.map((r) =>
              r.area_id ?? this._config.area_mappings?.[r.key] ?? r.key) },
          { entity_id: vac.entity },
        );
      } catch (err) {
        console.error("[anyvac-card] vacuum.clean_area failed:", err);
      }
    } else {
      // "native" / "native-auto" — segment IDs from the room config. The old
      // native-auto dynamic resolve (roborock.get_maps) was DELETED with the plan
      // builder (docs/14 §3.7): with an integration the backend resolves segments,
      // without one the card only knows its configured segment_ids.
      const action = vac.clean_action as NativeCleanAction | NativeAutoCleanAction;
      const segments = selected.map((r) => r.segment_id).filter((id): id is number => id !== undefined);
      if (!segments.length) {
        console.error("[anyvac-card] no configured segment_ids for the selection; aborting");
        return;
      }
      await this._call("vacuum", "send_command", {
        entity_id: vac.entity,
        command: "app_segment_clean",
        params: [{ segments, repeat: action.repeat ?? 1 }],
      });
    }
  }

  // ── Render: badges ──────────────────────────────────────────────────────

  private _renderBadge(vac: VacuumConfig, index: number) {
    const active = this._shownSet.has(index);
    const cleaning = this._isCleaning(vac);
    const color = this._color(vac);
    const name = vac.name ?? vac.entity.split(".")[1] ?? vac.entity;
    const holding = this._holdId === "badge-" + index;
    // docs/25 §7a / docs/28 §5: ring + glow now read STATE ("what is it
    // doing"), not identity — mirrors the portrait icon strip (0.69.0,
    // `_renderVacuumIconStrip`'s `_statusInfo(v)[1]`). Only this landscape
    // picker badge kept the identity ring until now (0.69.0's changelog
    // explicitly left it alone). Background wash + the icon/photo still
    // carry identity, unchanged — same split as the icon strip: one visual
    // language for "what it's doing", a separate one for "which one is it".
    // Not hex-alpha-suffixed like the old identity `color + "80"` trick was —
    // several very common statuses (docked/idle/charging) are `rgba(...)`
    // literals in STATUS_MAP (const.ts), not hex, so appending a hex alpha
    // suffix to those would produce an invalid CSS value (silently dropped
    // border). Border WIDTH and glow RADIUS carry the active/cleaning
    // distinction instead — works identically for hex or rgba input.
    const statusColor = this._statusInfo(vac)[1];

    const bg = cleaning ? this._colorBgActive(vac) : active ? this._colorBg(vac) : "rgba(var(--avc-scrim-2-rgb),0.85)";
    const border = cleaning
      ? "3px solid " + statusColor
      : active
      ? "2px solid " + statusColor
      : "2px solid rgba(var(--avc-ink-rgb),0.18)";
    const shadow = cleaning
      ? "0 0 18px " + statusColor
      : active
      ? "0 0 6px " + statusColor
      : "none";

    return html`
      <button
        class="badge ${holding ? "badge--holding" : ""}"
        style=${styleMap({ background: bg, border, boxShadow: shadow })}
        @pointerdown=${(e: PointerEvent) => {
          e.preventDefault();
          this._cancelHold();
          this._holdId = "badge-" + index;
          this._holdTimer = setTimeout(() => {
            this._holdTimer = null;
            this._holdId = null;
            this._toggleShown(index);
          }, HOLD_DURATION_MS);
        }}
        @pointerup=${() => {
          if (this._holdTimer !== null) {
            this._cancelHold();
            this._shownSet = new Set([index]);
            this._saveShown();
          } else {
            this._holdId = null;
          }
        }}
        @pointerleave=${this._holdEnd}
        @pointercancel=${this._holdEnd}
        aria-pressed=${active ? "true" : "false"}
        aria-label=${name}
      >
        <div class="hold-ring"></div>
        ${vac.image
          ? html`<img class="badge-img" src=${vac.image} alt=${name} />`
          : html`<ha-icon class="badge-icon" icon="mdi:robot-vacuum" style=${styleMap({ color })}></ha-icon>`}
        <span class="badge-name" style=${styleMap({ color: active ? "rgb(var(--avc-ink-rgb))" : "rgba(var(--avc-ink-rgb),0.55)" })}>
          ${name}
        </span>
      </button>
    `;
  }

  /** Landscape-only `picker` region (docs/19 A5): slim vertical vacuum
   *  selector, right column, directly above the room-list `dock`. Reuses
   *  `_renderBadge` (same tap-to-focus / hold-to-multiselect behaviour as the
   *  old horizontal badge-row tabs) just stacked vertically instead. */
  private _renderVacuumPicker() {
    const vacs = this._config.vacuums;
    if (!vacs.length) return nothing;
    return html`<div class="vac-picker">${vacs.map((v, i) => this._renderBadge(v, i))}</div>`;
  }

  private _renderGlobalBadge(ga: GlobalAction, idx: number) {
    const active = this._isGlobalActive(ga);
    const color = this._resolveColor(ga.color, "orange");
    const holdId = "global-" + idx;
    const holding = this._holdId === holdId;

    const bg = active ? this._resolveBg(ga.color, "orange", true) : "rgba(var(--avc-scrim-2-rgb),0.85)";
    const border = active ? "3px solid " + color : "2px solid rgba(var(--avc-ink-rgb),0.18)";
    const shadow = active ? "0 0 18px " + color + "B0" : "none";

    return html`
      <button
        class="badge badge--global ${holding ? "badge--holding" : ""}"
        style=${styleMap({ background: bg, border, boxShadow: shadow })}
        @pointerdown=${this._holdStart(holdId, () => this._triggerGlobal(ga))}
        @pointermove=${this._holdMove}
        @pointerup=${this._holdEnd}
        @pointerleave=${this._holdEnd}
        @pointercancel=${this._holdEnd}
        aria-label=${ga.name}
        title=${this._t("Hold to trigger: {name}", { name: ga.name })}
      >
        <div class="hold-ring"></div>
        ${ga.image
          ? html`<img class="badge-img" src=${ga.image} alt=${ga.name} />`
          : html`<ha-icon class="badge-icon" icon="mdi:home-floor-a" style=${styleMap({ color })}></ha-icon>`}
        <span class="badge-name" style=${styleMap({ color: active ? "rgb(var(--avc-ink-rgb))" : "rgba(var(--avc-ink-rgb),0.55)" })}>
          ${ga.name}
        </span>
      </button>
    `;
  }

  // ── Render: map ─────────────────────────────────────────────────────────

  // ── Pin & go / zone (integration-only; docs/14 §3.6, kontrakt v2) ────────────
  // The card sends clicks as PERCENT of the map image to anyvac.goto /
  // anyvac.zone_clean; the pct→px→mm conversion is backend-side. All client-side
  // affine math (solve3 / _affine / _intMapToVac / _gotoMm) was deleted — mm no
  // longer exist in the card.
  private _toggleMode(entity: string, mode: "pin" | "zone"): void {
    if (this._mapMode === mode && this._modeEntity === entity) { this._mapMode = "normal"; this._modeEntity = null; }
    else { this._mapMode = mode; this._modeEntity = entity; }
  }
  /** Arm Pin & Go / Zone from the consolidated meta bar (docs/19) — a "*" sentinel
   *  instead of one hard-coded vacuum. In merged mode this defers the target choice:
   *  the capture (click/drag) happens once on the shared map, then the user picks
   *  which vacuum executes it on that vacuum's own status card (`_confirmPin`/
   *  `_confirmZone`). In split mode each vacuum has its own separate map region, so
   *  "*" just means "whichever map you click into" — unambiguous, same immediate
   *  execution as the legacy per-vacuum tools. Distinct from `_toggleMode`, which
   *  still drives the legacy single-target flow untouched. */
  private _armMode(mode: "pin" | "zone"): void {
    if (this._mapMode === mode && this._modeEntity === "*") { this._mapMode = "normal"; this._modeEntity = null; }
    else {
      this._mapMode = mode; this._modeEntity = "*"; this._pinPending = null;
      this._zonePending = null; this._zoneRectShown = null; this._zoneEdit = null;
    }
  }
  /** Candidate vacuums for a merged-mode multi-candidate Pin & Go / Zone capture —
   *  anything with the integration + its own map entity (each has its own
   *  auto-seated transform, so one screen point/rectangle translates independently
   *  per vacuum via `_clickToContent`). */
  private _modeCandidates(): VacuumConfig[] {
    return this._config.vacuums.filter((v) => this._intAttrs(v) && this._mapEntityFor(v));
  }
  /** Whether this vacuum's map should render the click-catch / zone-rect layer:
   *  either it's the legacy hard-coded single target, or mode is armed "*" (meta
   *  bar) and this vacuum is a valid candidate. */
  private _isModeCandidate(v: VacuumConfig): boolean {
    return this._modeEntity === v.entity || (this._modeEntity === "*" && !!this._intAttrs(v) && !!this._mapEntityFor(v));
  }
  /** Whether `v` still has a stake in the current zone capture once arming has
   *  already ended — i.e. it's awaiting confirm (`_zonePending`) or it's still
   *  mid-draw (`_isModeCandidate`). Needed because move/resize editing of an
   *  already-drawn box (below) must keep working after the merged multi-candidate
   *  flow resets `_mapMode`/`_modeEntity` to normal/null on drop. */
  private _hasZoneEditTarget(v: VacuumConfig): boolean {
    return this._isModeCandidate(v) || !!this._zonePending?.[v.entity];
  }
  /** Hit-test a point (wrap-relative %) against a frozen zone box: a corner
   *  (within `H` percent) wins for resize, otherwise inside the box means move,
   *  otherwise null (click missed the box — caller should start a fresh draw). */
  private _zoneHit(
    box: { x0: number; y0: number; x1: number; y1: number }, x: number, y: number
  ): "nw" | "ne" | "sw" | "se" | "move" | null {
    const minX = Math.min(box.x0, box.x1), maxX = Math.max(box.x0, box.x1);
    const minY = Math.min(box.y0, box.y1), maxY = Math.max(box.y0, box.y1);
    const H = 4;
    const corners: Array<["nw" | "ne" | "sw" | "se", number, number]> = [
      ["nw", minX, minY], ["ne", maxX, minY], ["sw", minX, maxY], ["se", maxX, maxY],
    ];
    for (const [name, cx, cy] of corners) {
      if (Math.abs(x - cx) <= H && Math.abs(y - cy) <= H) return name;
    }
    if (x >= minX && x <= maxX && y >= minY && y <= maxY) return "move";
    return null;
  }
  /** Purely visual corner squares on a drawn zone box — the actual drag/resize
   *  hit-testing happens in `_onZoneDown` via `_zoneHit` against the overlaying
   *  `.map-clickcatch`, so these carry no pointer handlers of their own
   *  (`pointer-events: none`, same as `.zone-rect` itself). */
  private _renderZoneHandles() {
    return html`
      <div class="zone-handle zone-handle--nw"></div>
      <div class="zone-handle zone-handle--ne"></div>
      <div class="zone-handle zone-handle--sw"></div>
      <div class="zone-handle zone-handle--se"></div>
    `;
  }
  /** The rectangle to draw for this vacuum's map: the live drag while dragging,
   *  or the frozen box while a zone is pending confirm. Merged mode's multi
   *  candidate capture resets `_mapMode`/`_modeEntity` the instant the drag ends
   *  (§`_onZoneUp`), so the frozen box can't reuse `_isModeCandidate` — it's no
   *  longer "armed", it's "awaiting confirm". All candidates share the exact
   *  same on-screen rect there (that's the premise of merged mode), so it's
   *  drawn once, on the first shown vacuum; split mode draws it on whichever
   *  vacuum's own map it was actually dragged on. */
  private _zoneRectFor(v: VacuumConfig, isFirstShown: boolean): { x0: number; y0: number; x1: number; y1: number } | null {
    if (this._mapMode === "zone" && this._isModeCandidate(v) && this._zoneDrag) return this._zoneDrag;
    if (!this._zoneRectShown) return null;
    if (this._config.map_mode === "merged") return isFirstShown ? this._zoneRectShown : null;
    return this._zonePending?.[v.entity] ? this._zoneRectShown : null;
  }
  private _refreshMap(vac: VacuumConfig): void {
    const ent = this._mapEntityFor(vac);
    if (ent) void this.hass.callService("homeassistant", "update_entity", { entity_id: ent });
  }
  private _clampPct(v: number): number {
    return Math.min(100, Math.max(0, v));
  }
  private _onMapClick(vac: VacuumConfig, e: MouseEvent): void {
    if (this._mapMode !== "pin") return;
    if (!this._isModeCandidate(vac)) return;
    const sp = this._spSet;
    if (sp && this._config.vacuums[sp.idx]?.entity === vac.entity) {
      // Placing a service point (docs/52 §5 item 7): the same capture as
      // Pin & Go, kept on the bar until Save — and the tool stays armed so a
      // second tap moves it.
      const crop = this._homeFrameCropFor(vac);
      const ar = this._wrapAspect(this._baseHeightFor(vac));
      const af = crop ? null : this._homeAnchorFitFor(vac, ar);
      const p = crop ? this._clickToHomePx(crop, e.clientX, e.clientY)
        : af ? this._clickToHomeAnchorPx(af.fit, af.dims, ar, e.clientX, e.clientY)
        : this._clickToContent(vac, e.clientX, e.clientY);
      if (p) this._spSet = { ...sp, point: crop || af ? { x: p.x, y: p.y, frame: "home" } : { x: this._clampPct(p.x), y: this._clampPct(p.y) } };
      return;
    }
    if (this._modeEntity === "*" && this._config.map_mode === "merged") {
      // Merged multi-candidate: capture the SAME screen point through every
      // candidate vacuum's own map transform (docs/40 §4.4: home px through the
      // shared identity crop for a home-frame candidate, legacy per-vacuum seat
      // otherwise — a mixed fleet may have both at once). Nothing is sent yet —
      // the user picks who actually goes there next, on that vacuum's own
      // status card.
      const pts: Record<string, { x: number; y: number; frame?: "home" }> = {};
      for (const cand of this._modeCandidates()) {
        const crop = this._homeFrameCropFor(cand);
        if (crop) {
          const hp = this._clickToHomePx(crop, e.clientX, e.clientY);
          if (hp) pts[cand.entity] = { x: hp.x, y: hp.y, frame: "home" };
          continue;
        }
        // docs/40 §5.B: no identity crop, but a live cesta-B fit exists —
        // invert through IT instead of falling to a legacy per-vacuum seat
        // that has no bearing on a foreign floorplan calibrated this way.
        const af = this._homeAnchorFitFor(cand, this._wrapAspect(this._baseHeightFor(cand)));
        if (af) {
          const hp = this._clickToHomeAnchorPx(af.fit, af.dims, this._wrapAspect(this._baseHeightFor(cand)), e.clientX, e.clientY);
          if (hp) pts[cand.entity] = { x: hp.x, y: hp.y, frame: "home" };
          continue;
        }
        const c = this._clickToContent(cand, e.clientX, e.clientY);
        if (c) pts[cand.entity] = { x: this._clampPct(c.x), y: this._clampPct(c.y) };
      }
      this._pinPending = Object.keys(pts).length ? pts : null;
      this._mapMode = "normal"; this._modeEntity = null;
      return;
    }
    // Legacy single-target immediate send (per-vacuum tools, and "*" in split mode
    // where each map is its own on-screen region — clicking it IS the unambiguous
    // choice of vacuum, so there's nothing to defer). docs/40 §4.4: a home-frame
    // candidate sends home px + frame: "home" instead of x_pct/y_pct.
    const crop = this._homeFrameCropFor(vac);
    const af = crop ? null : this._homeAnchorFitFor(vac, this._wrapAspect(this._baseHeightFor(vac)));
    const homeFrame = !!crop || !!af;
    const content = crop
      ? this._clickToHomePx(crop, e.clientX, e.clientY)
      : af
        ? this._clickToHomeAnchorPx(af.fit, af.dims, this._wrapAspect(this._baseHeightFor(vac)), e.clientX, e.clientY)
        : this._clickToContent(vac, e.clientX, e.clientY);
    this._dbg = content
      ? (homeFrame ? "goto (home) " + content.x.toFixed(1) + "px, " + content.y.toFixed(1) + "px" : "goto " + content.x.toFixed(1) + "%, " + content.y.toFixed(1) + "%")
      : "(map element not found)";
    if (content) {
      void this._call("anyvac", "goto", homeFrame
        ? { entity_id: vac.entity, frame: "home", x_home_px: content.x, y_home_px: content.y }
        : { entity_id: vac.entity, x_pct: this._clampPct(content.x), y_pct: this._clampPct(content.y) });
    }
    this._mapMode = "normal"; this._modeEntity = null;
  }
  /** Total ambient rotation (CSS degrees, clockwise) that `_renderResponsive`
   *  ACTUALLY applies to the map right now — 0, 90, 180 or 270. The single
   *  source of truth for "which way is the map turned": the renderer, the
   *  on-map assign-chip anchor and the click geometry below all read this one
   *  answer, so they can never disagree.
   *
   *  Note the two cases where the answer is 0 even though `_narrow` is true:
   *  the legacy path never flips, and the grid path bails out of rotating
   *  entirely while the map region is still unmeasured (`_mapRegW/_mapRegH`).
   *  Deriving rotation from `_narrow` alone — which several call sites used to
   *  do — is wrong in exactly those windows. */
  private _mapRotationDeg(): number {
    if (!this._config.layout) return this._narrow ? 90 : 0;   // legacy: 90° or nothing
    if (this._mapRegW <= 4 || this._mapRegH <= 4) return 0;   // region unmeasured -> renderer does not rotate
    return (this._narrow ? 90 : 0) + (this._flipEff ? 180 : 0);
  }

  /** Undo the ambient map rotation on a VIEWPORT-SPACE DELTA.
   *
   *  `.avc-rot`'s wrapper applies a pure rotation (plus a translate, which a
   *  delta is immune to, and never a scale), so a screen delta measured from
   *  an element's own centre is the pre-rotation delta turned by
   *  `_mapRotationDeg()`. Turning it back by the same angle recovers the
   *  element's own local frame — that is the whole of what Pin & Go and zone
   *  drawing were missing while the map was rotated (docs/13 A5). */
  private _unrotateDelta(dx: number, dy: number): { dx: number; dy: number } {
    const rot = ((this._mapRotationDeg() % 360) + 360) % 360;
    if (!rot) return { dx, dy };
    const t = (rot * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    return { dx: c * dx + s * dy, dy: -s * dx + c * dy };
  }

  /** Viewport point -> percent of `el`'s OWN, pre-rotation layout box.
   *  `getBoundingClientRect()` is the AXIS-ALIGNED box of the rotated element
   *  (width/height swapped at 90°/270°), so its centre is still the element's
   *  true centre — usable — but its width/height are not. Hence
   *  `offsetWidth`/`offsetHeight`, which are always the untransformed layout
   *  size, together with the un-rotated delta. */
  private _wrapPct(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
    const r = el.getBoundingClientRect();
    const d = this._unrotateDelta(clientX - (r.left + r.right) / 2, clientY - (r.top + r.bottom) / 2);
    const w = el.offsetWidth || 1, h = el.offsetHeight || 1;
    return { x: (d.dx / w + 0.5) * 100, y: (d.dy / h + 0.5) * 100 };
  }

  /** Inverse of `_wrapPct`: percent of `el`'s own box -> viewport point.
   *  Used to hand a drawn zone box back to `_clickToContent` as two screen
   *  corners, the way it has always worked — just rotation-aware now. */
  private _wrapPoint(el: HTMLElement, xPct: number, yPct: number): { x: number; y: number } {
    const r = el.getBoundingClientRect();
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const w = el.offsetWidth || 1, h = el.offsetHeight || 1;
    const lx = (xPct / 100 - 0.5) * w, ly = (yPct / 100 - 0.5) * h;
    const rot = ((this._mapRotationDeg() % 360) + 360) % 360;
    if (!rot) return { x: cx + lx, y: cy + ly };
    const t = (rot * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    return { x: cx + (c * lx - s * ly), y: cy + (s * lx + c * ly) };
  }

  // Map a viewport click into THIS vacuum's map content space (undo the ambient
  // map rotation first, then its own seat rotation/scale/offset) so pin&go /
  // zones are both seating-independent AND rotation-independent.
  private _clickToContent(vac: VacuumConfig, clientX: number, clientY: number): { x: number; y: number } | null {
    // The map is the coordinate authority (mm live there). Select this vacuum's own
    // map element — with several vacuums shown there are several .map-img and the
    // first one may belong to a different robot with different seating (docs/13 A4).
    // The floorplan is NOT a valid fallback: its content space has no mm mapping.
    const el = this._mapEntityFor(vac)
      ? (this.renderRoot?.querySelector(
          `.map-img[data-entity="${vac.entity.replace(/"/g, '\\"')}"]`
        ) as HTMLElement | null)
      : null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const tr = getComputedStyle(el).transform;
    const m = new DOMMatrix(tr === "none" ? undefined : tr);
    const det = m.a * m.d - m.b * m.c;
    if (Math.abs(det) < 1e-9) return null;
    // Ambient wrapper rotation first (map-wide), then this vacuum's own seat
    // matrix — they compose in that order on screen, so they invert in reverse.
    const d = this._unrotateDelta(clientX - cx, clientY - cy);
    const lx = (m.d * d.dx - m.c * d.dy) / det;
    const ly = (-m.b * d.dx + m.a * d.dy) / det;
    const w = el.offsetWidth || 1, h = el.offsetHeight || 1;
    return { x: (lx / w + 0.5) * 100, y: (ly / h + 0.5) * 100 };
  }
  /** docs/40 §4.4 (Fáze 3) home-frame twin of `_clickToContent`: viewport point
   *  -> floorplan-% (the shared base image's OWN content space — that image
   *  itself may carry a user offset/rotation/scale, `image_base.*`, same
   *  DOMMatrix-inversion technique as `_clickToContent`, just against
   *  `.image-base-img` instead of a per-vacuum `.map-img`) -> home px via
   *  `pctToCropPoint`. No per-vacuum seat enters this at all — every vacuum
   *  sharing `crop` gets the exact same point, which is the whole premise of
   *  the home frame (Fáze 1 registration already agrees them). `crop` is
   *  `_homeFrameCropFor(vac)`'s result for whichever vacuum(s) this capture is
   *  for; the caller re-derives it per candidate since a mixed fleet may have
   *  some vacuums home-frame-eligible and others still on the legacy path. */
  private _clickToHomePx(crop: CropBox, clientX: number, clientY: number): { x: number; y: number } | null {
    const pct = this._clickToImageBasePct(clientX, clientY);
    return pct ? pctToCropPoint(pct, crop) : null;
  }
  /** Shared floorplan-% extraction behind `_clickToHomePx` (cesta A) and
   *  `_clickToHomeAnchorPx` below (cesta B) — same DOMMatrix-inversion
   *  technique as `_clickToContent`, just against the shared `.image-base-
   *  img` instead of a per-vacuum `.map-img`. Factored out so both "known
   *  crop" and "solved fit" paths invert the SAME click geometry, not two
   *  slightly different copies of it (docs/14 rule 1). */
  private _clickToImageBasePct(clientX: number, clientY: number): { x: number; y: number } | null {
    const el = this.renderRoot?.querySelector(".image-base-img") as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const tr = getComputedStyle(el).transform;
    const m = new DOMMatrix(tr === "none" ? undefined : tr);
    const det = m.a * m.d - m.b * m.c;
    if (Math.abs(det) < 1e-9) return null;
    const d = this._unrotateDelta(clientX - cx, clientY - cy);
    const lx = (m.d * d.dx - m.c * d.dy) / det;
    const ly = (-m.b * d.dx + m.a * d.dy) / det;
    const w = el.offsetWidth || 1, h = el.offsetHeight || 1;
    return { x: (lx / w + 0.5) * 100, y: (ly / h + 0.5) * 100 };
  }
  /** docs/40 §5.B twin of `_clickToHomePx`: viewport point -> floorplan-%
   *  (same shared extraction) -> home px via the INVERSE of the live-solved
   *  cesta-B fit (`unprojectPctThroughFit`, seatfit.ts) instead of a known
   *  crop's inverse. `fit`/`dims`/`ar` must be the SAME triple
   *  `_homeAnchorFitFor` just produced for this vacuum (one render pass). */
  private _clickToHomeAnchorPx(
    fit: SeatFitResult, dims: { NW: number; NH: number }, ar: number, clientX: number, clientY: number,
  ): { x: number; y: number } | null {
    const pct = this._clickToImageBasePct(clientX, clientY);
    return pct ? unprojectPctThroughFit(pct, dims, fit, ar) : null;
  }
  private _onZoneDown(vac: VacuumConfig, e: PointerEvent): void {
    const editing = !!this._zoneRectShown && this._hasZoneEditTarget(vac);
    if (!editing && (this._mapMode !== "zone" || !this._isModeCandidate(vac))) return;
    const el = e.currentTarget as HTMLElement;
    (el as any).setPointerCapture?.(e.pointerId);
    const { x, y } = this._wrapPct(el, e.clientX, e.clientY);
    if (this._zoneRectShown) {
      const hit = this._zoneHit(this._zoneRectShown, x, y);
      if (hit) {
        const b = this._zoneRectShown;
        const minX = Math.min(b.x0, b.x1), maxX = Math.max(b.x0, b.x1);
        const minY = Math.min(b.y0, b.y1), maxY = Math.max(b.y0, b.y1);
        // Normalize to x0<x1 / y0<y1 so resize below can address each corner
        // as one fixed field instead of re-deriving min/max on every move.
        this._zoneRectShown = { x0: minX, y0: minY, x1: maxX, y1: maxY };
        this._zoneEdit = hit === "move"
          ? { type: "move", offsetX: x - minX, offsetY: y - minY, width: maxX - minX, height: maxY - minY }
          : { type: hit };
        return;
      }
      // Missed the box. Once dropped and awaiting confirm, `_mapMode` may
      // already be back to "normal" (merged multi-candidate flow) — a stray
      // click there shouldn't silently discard the pending zone, Cancel is
      // explicit for that. Only actively-armed drawing (`_mapMode === "zone"`)
      // may start a fresh rectangle over an old one.
      if (this._mapMode !== "zone") return;
    }
    // Start a fresh rectangle, same as before move/resize existed.
    this._zonePending = null;
    this._zoneRectShown = null;
    this._zoneEdit = null;
    this._zoneMulti = this._modeEntity === "*" && this._config.map_mode === "merged";
    this._zoneDrag = { x0: x, y0: y, x1: x, y1: y };
  }
  private _onZoneMove(vac: VacuumConfig, e: PointerEvent): void {
    if (this._zoneEdit && this._zoneRectShown) {
      const el = e.currentTarget as HTMLElement;
      const { x, y } = this._wrapPct(el, e.clientX, e.clientY);
      const MIN = 3; // smallest box side, in %, so a resize can't collapse to a point
      const edit = this._zoneEdit;
      if (edit.type === "move") {
        const { offsetX, offsetY, width, height } = edit;
        const nx0 = Math.min(100 - width, Math.max(0, x - offsetX));
        const ny0 = Math.min(100 - height, Math.max(0, y - offsetY));
        this._zoneRectShown = { x0: nx0, y0: ny0, x1: nx0 + width, y1: ny0 + height };
      } else {
        let { x0, y0, x1, y1 } = this._zoneRectShown;
        const cx = this._clampPct(x), cy = this._clampPct(y);
        if (edit.type === "nw") { x0 = Math.min(cx, x1 - MIN); y0 = Math.min(cy, y1 - MIN); }
        else if (edit.type === "ne") { x1 = Math.max(cx, x0 + MIN); y0 = Math.min(cy, y1 - MIN); }
        else if (edit.type === "sw") { x0 = Math.min(cx, x1 - MIN); y1 = Math.max(cy, y0 + MIN); }
        else /* se */ { x1 = Math.max(cx, x0 + MIN); y1 = Math.max(cy, y0 + MIN); }
        this._zoneRectShown = { x0, y0, x1, y1 };
      }
      return;
    }
    if (!this._zoneDrag || this._mapMode !== "zone" || !this._isModeCandidate(vac)) return;
    const el = e.currentTarget as HTMLElement;
    const p = this._wrapPct(el, e.clientX, e.clientY);
    this._zoneDrag = { x0: this._zoneDrag.x0, y0: this._zoneDrag.y0, x1: p.x, y1: p.y };
  }
  private _onZoneUp(vac: VacuumConfig, e: PointerEvent): void {
    const el = e.currentTarget as HTMLElement;
    if (this._zoneEdit) {
      this._zoneEdit = null;
      this._commitZoneRect(vac, el);
      return;
    }
    if (!this._zoneDrag || this._mapMode !== "zone" || !this._isModeCandidate(vac)) return;
    const big = Math.abs(this._zoneDrag.x1 - this._zoneDrag.x0) > 2 || Math.abs(this._zoneDrag.y1 - this._zoneDrag.y0) > 2;
    // Freeze the drawn box (so it stays visible while pending) before dropping
    // the LIVE drag state — the live state is what used to only clear on cancel,
    // so releasing the pointer left `_zoneDrag` set and `_onZoneMove` (which only
    // gates on it being non-null, not on the button still being down) kept
    // resizing the rectangle on every subsequent mouse move (bugfix, docs/19).
    this._zoneRectShown = big ? this._zoneDrag : null;
    this._zoneDrag = null;
    if (!big) return;
    const multi = this._zoneMulti;
    if (multi) { this._mapMode = "normal"; this._modeEntity = null; }
    this._commitZoneRect(vac, el);
  }
  /** Convert the current `_zoneRectShown` (wrap-relative %) back to screen
   *  coordinates via `el`'s rect, then project through each relevant vacuum's
   *  own map transform (`_clickToContent`) into `_zonePending`. Shared by the
   *  initial draw-drop and by every subsequent move/resize edit, so a box can
   *  be nudged into place after the fact without redrawing it from scratch. */
  private _commitZoneRect(vac: VacuumConfig, el: HTMLElement): void {
    const box = this._zoneRectShown; if (!box) return;
    const pa = this._wrapPoint(el, Math.min(box.x0, box.x1), Math.min(box.y0, box.y1));
    const pb = this._wrapPoint(el, Math.max(box.x0, box.x1), Math.max(box.y0, box.y1));
    const ax = pa.x, ay = pa.y, bx = pb.x, by = pb.y;
    if (this._zoneMulti) {
      // Merged multi-candidate: same two screen corners, translated through every
      // candidate vacuum's own map transform (docs/40 §4.4: home px through the
      // shared identity crop for a home-frame candidate, legacy per-vacuum seat
      // otherwise). Nothing sent yet — confirm per vacuum on its own status card.
      const rects: Record<string, { x1: number; y1: number; x2: number; y2: number; frame?: "home" }> = {};
      for (const cand of this._modeCandidates()) {
        const crop = this._homeFrameCropFor(cand);
        if (crop) {
          const ha = this._clickToHomePx(crop, ax, ay);
          const hb = this._clickToHomePx(crop, bx, by);
          if (ha && hb) {
            rects[cand.entity] = {
              x1: Math.min(ha.x, hb.x), y1: Math.min(ha.y, hb.y),
              x2: Math.max(ha.x, hb.x), y2: Math.max(ha.y, hb.y),
              frame: "home",
            };
          }
          continue;
        }
        // docs/40 §5.B: same fallback as `_onMapClick` above.
        const candAr = this._wrapAspect(this._baseHeightFor(cand));
        const af = this._homeAnchorFitFor(cand, candAr);
        if (af) {
          const ha = this._clickToHomeAnchorPx(af.fit, af.dims, candAr, ax, ay);
          const hb = this._clickToHomeAnchorPx(af.fit, af.dims, candAr, bx, by);
          if (ha && hb) {
            rects[cand.entity] = {
              x1: Math.min(ha.x, hb.x), y1: Math.min(ha.y, hb.y),
              x2: Math.max(ha.x, hb.x), y2: Math.max(ha.y, hb.y),
              frame: "home",
            };
          }
          continue;
        }
        const ca = this._clickToContent(cand, ax, ay);
        const cb = this._clickToContent(cand, bx, by);
        if (ca && cb) {
          rects[cand.entity] = {
            x1: this._clampPct(Math.min(ca.x, cb.x)), y1: this._clampPct(Math.min(ca.y, cb.y)),
            x2: this._clampPct(Math.max(ca.x, cb.x)), y2: this._clampPct(Math.max(ca.y, cb.y)),
          };
        }
      }
      this._zonePending = Object.keys(rects).length ? rects : null;
      return;
    }
    // Legacy single-target (per-vacuum tools, and "*" in split mode — each map is
    // its own on-screen region, so the vacuum that received the drag IS the
    // unambiguous choice). docs/40 §4.4: a home-frame vacuum gets home px instead.
    const crop = this._homeFrameCropFor(vac);
    if (crop) {
      const ha = this._clickToHomePx(crop, ax, ay);
      const hb = this._clickToHomePx(crop, bx, by);
      if (ha && hb) {
        this._zonePending = {
          [vac.entity]: {
            x1: Math.min(ha.x, hb.x), y1: Math.min(ha.y, hb.y),
            x2: Math.max(ha.x, hb.x), y2: Math.max(ha.y, hb.y),
            frame: "home",
          },
        };
      }
      return;
    }
    // docs/40 §5.B: same fallback as `_onMapClick` above.
    const vacAr = this._wrapAspect(this._baseHeightFor(vac));
    const af = this._homeAnchorFitFor(vac, vacAr);
    if (af) {
      const ha = this._clickToHomeAnchorPx(af.fit, af.dims, vacAr, ax, ay);
      const hb = this._clickToHomeAnchorPx(af.fit, af.dims, vacAr, bx, by);
      if (ha && hb) {
        this._zonePending = {
          [vac.entity]: {
            x1: Math.min(ha.x, hb.x), y1: Math.min(ha.y, hb.y),
            x2: Math.max(ha.x, hb.x), y2: Math.max(ha.y, hb.y),
            frame: "home",
          },
        };
      }
      return;
    }
    const ca = this._clickToContent(vac, ax, ay);
    const cb = this._clickToContent(vac, bx, by);
    if (ca && cb) {
      this._zonePending = {
        [vac.entity]: {
          x1: this._clampPct(Math.min(ca.x, cb.x)), y1: this._clampPct(Math.min(ca.y, cb.y)),
          x2: this._clampPct(Math.max(ca.x, cb.x)), y2: this._clampPct(Math.max(ca.y, cb.y)),
        },
      };
    }
  }
  private _confirmZone(vac: VacuumConfig): void {
    const z = this._zonePending?.[vac.entity]; if (!z) return;
    // Bugfix 2026-07-16 (field test): this hardcoded `repeat: 1`, silently
    // ignoring the vacuum's own configured pass count (`clean_action.repeat`,
    // e.g. 2) — a zone clean ran with only one pass regardless of what the
    // user set up. Zone clean is a WHERE action (docs/07 UX canon), it should
    // still run with the vacuum's normal HOW settings, same as room cleaning
    // does via `_settingPresets`/`clean_action`.
    const ca = vac.clean_action as Partial<NativeAutoCleanAction> | undefined;
    void this._call("anyvac", "zone_clean", z.frame === "home"
      ? {
          entity_id: vac.entity, frame: "home",
          x1_home_px: z.x1, y1_home_px: z.y1, x2_home_px: z.x2, y2_home_px: z.y2,
          repeat: ca?.repeat ?? 1,
        }
      : {
          entity_id: vac.entity,
          x1_pct: z.x1, y1_pct: z.y1, x2_pct: z.x2, y2_pct: z.y2,
          repeat: ca?.repeat ?? 1,
        });
    if (this._zonePending) {
      const next = { ...this._zonePending };
      delete next[vac.entity];
      this._zonePending = Object.keys(next).length ? next : null;
      if (!this._zonePending) this._zoneRectShown = null;
    }
    this._zoneDrag = null;
    this._zoneEdit = null;
    this._mapMode = "normal"; this._modeEntity = null;
  }
  private _confirmPin(vac: VacuumConfig): void {
    const p = this._pinPending?.[vac.entity]; if (!p) return;
    void this._call("anyvac", "goto", p.frame === "home"
      ? { entity_id: vac.entity, frame: "home", x_home_px: p.x, y_home_px: p.y }
      : { entity_id: vac.entity, x_pct: p.x, y_pct: p.y });
    if (this._pinPending) {
      const next = { ...this._pinPending };
      delete next[vac.entity];
      this._pinPending = Object.keys(next).length ? next : null;
    }
  }
  private _cancelPin(): void { this._pinPending = null; }
  private _cancelZone(): void {
    this._zonePending = null; this._zoneDrag = null; this._zoneRectShown = null; this._zoneEdit = null;
  }

  /** Grid mode's consolidated meta bar (docs/19 A4) — replaces the old per-vacuum
   *  Refresh/Pin & Go/Zone header rows (one row × N vacuums) AND the badges
   *  region's stats-trio + refresh button with ONE row: Pin & Go, Zone, dry/wet
   *  layer visibility + oldest age, selected room count, ETA, refresh. Legacy
   *  (no `layout:` block) keeps `_renderMapTools`; the old `_renderStatsTrio`/
   *  `_renderBadgesRefresh`/`_renderRoomList` were deleted 2026-08-08 — the
   *  comment here claimed legacy still used them, but `render()`'s legacy path
   *  never called any of the three, so they had been dead since docs/19 A4. */
  private _renderMetaBar(vacs: VacuumConfig[]) {
    const withMap = vacs.filter((v) => this._mapEntityFor(v));
    if (!withMap.length) {
      // No map entity: no map tools, but the hero (docs/44 F2) still belongs here.
      const hero = this._renderHero(vacs);
      const sp = this._renderSpToggle(vacs);
      const obs = this._renderObsToggle(vacs);
      return hero === nothing && sp === nothing && obs === nothing ? nothing
        : html`<div class="meta-bar">${hero}${sp === nothing && obs === nothing ? nothing : html`<div class="meta-bar-spacer"></div>
            <div class="meta-bar-cluster meta-bar-cluster--right">${sp}${obs}</div>`}</div>`;
    }
    // Pin & Go / Zone here is armed for ALL candidates at once ("*", `_armMode`) —
    // in merged mode the capture (click/drag) happens once on the shared map and
    // the choice of WHICH vacuum executes it is made afterwards on that vacuum's
    // own status card (`_confirmPin`/`_confirmZone`, docs/19). No single
    // auto-picked target here anymore — that was the bug (immediate send with no
    // way to choose the robot).
    const candidates = this._modeCandidates();
    // No longer gated on `_narrow`: the click geometry undoes the ambient map
    // rotation itself now (`_unrotateDelta`), so a rotated map is just a map.
    const canCmd = candidates.length > 0;
    const cmdTitle = canCmd ? "" : "Requires the AnyVac integration (≥ 0.18) + map entity";
    const mode = this._modeEntity === "*" ? this._mapMode : "normal";
    // docs/28 §2: room count + ETA dropped from this bar — the dock footer right
    // below already carries both (`_renderDock`'s `.dock-foot`), so this was a
    // pure duplicate. `_fetchPlan` still runs here (cheap no-op once the dock's
    // own call already populated `_planPreview` for the same key) purely so
    // `unassigned`/`unsequenced` — genuine WARNINGS, not stats, kept here on
    // purpose — don't flash empty on a render where dock hasn't fired yet.
    const selKeys = this._allRoomKeys().filter((k) => this._isRoomSelectedAny(k, vacs));
    const runKeys = selKeys.length ? selKeys : this._allRoomKeys();
    const hasInt = vacs.some((v) => this._intAttrs(v));
    if (hasInt && runKeys.length) this._fetchPlan(runKeys, this._planMode);
    // Sequence hint (docs/19 follow-up, TODO #2): the backend's ETA is only as
    // good as `room_sequence` (the Roborock app's own room order, which the
    // firmware follows regardless of what order HA sends). Rooms missing from
    // it come back in `plan.unsequenced` — surface that instead of silently
    // showing a number the user has no reason to trust.
    const unsequenced = hasInt ? (this._planPreview?.unsequenced ?? []) : [];
    // Unassigned-rooms warning (found live 2026-07-18): see `_unassignedRooms`'s
    // doc comment — a "Both" run silently skipped wet cleaning with zero
    // feedback when the config-restricted wet vacuum couldn't take the rooms.
    const unassigned = this._unassignedRooms(runKeys, this._planMode, hasInt);
    const pinCount = this._pinPending ? Object.keys(this._pinPending).length : 0;
    const zoneCount = this._zonePending ? Object.keys(this._zonePending).length : 0;
    // docs/28 §2: brief spin on tap as press feedback — refresh has no other
    // observable completion signal (unlike the care-reset spinner, 0.79.1,
    // which waits for a confirmed sensor change), so a pure "tap registered"
    // acknowledgement is all it needs. Toggled imperatively on the actual DOM
    // node rather than via `@state` — a one-shot cosmetic effect that doesn't
    // need to survive/react to the next render.
    const refreshTap = (e: Event) => {
      const btn = e.currentTarget as HTMLElement;
      btn.classList.remove("mtbtn--spin");
      void btn.offsetWidth;
      btn.classList.add("mtbtn--spin");
      for (const v of withMap) this._refreshMap(v);
    };
    return html`
      <div class="meta-bar">
        ${this._renderHero(vacs)}
        <div class="meta-bar-cluster">
          <button class="mtbtn ${mode === "pin" ? "on" : ""}" ?disabled=${!canCmd}
            @click=${() => this._armMode("pin")} title=${cmdTitle || this._t("Pin & Go")}>
            <ha-icon icon="mdi:map-marker-radius"></ha-icon><span>${this._t("Pin & Go")}</span>
          </button>
          <button class="mtbtn ${mode === "zone" ? "on" : ""}" ?disabled=${!canCmd}
            @click=${() => this._armMode("zone")} title=${cmdTitle || this._t("Zone clean")}>
            <ha-icon icon="mdi:select-drag"></ha-icon><span>${this._t("Zone")}</span>
          </button>
        </div>
        <div class="meta-bar-spacer"></div>
        <div class="meta-bar-cluster meta-bar-cluster--right">
          ${unassigned.length ? html`<span class="mtbtn mtbtn--stat mtbtn--err"
              title="${unassigned.length} selected room${unassigned.length > 1 ? "s have" : " has"} no available robot for the ${this._planMode} pass — it/they will be silently skipped. Check vacuum roles/config.">
            <ha-icon icon="mdi:robot-off"></ha-icon><b>${unassigned.length}</b>
          </span>` : nothing}
          ${unsequenced.length ? html`<span class="mtbtn mtbtn--stat mtbtn--warn"
              title="${unsequenced.length} selected room${unsequenced.length > 1 ? "s have" : " has"} no cleaning order set — the time may be off. Set the order in the card editor's Global tab.">
            <ha-icon icon="mdi:sort-variant-off"></ha-icon><b>${unsequenced.length}</b>
          </span>` : nothing}
          ${this._renderLayerToggleCompact(vacs)}
          ${this._renderSpToggle(vacs)}
          ${this._renderObsToggle(vacs)}
          ${this._config.layout ? html`<button class="mtbtn ${this._flipEff ? "on" : ""}"
              title=${this._t("Flip map 180° for this screen (this session only)")} aria-label=${this._t("Flip map")}
              aria-pressed=${this._flipEff ? "true" : "false"}
              @click=${() => this._toggleFlipLive()}>
            <ha-icon icon="mdi:flip-vertical"></ha-icon>
          </button>` : nothing}
          ${(() => {
            const alignCand = this._alignCandidates(vacs);
            return alignCand.length ? html`<button class="mtbtn" title=${this._t("Align — full-screen manual floorplan seating")}
                @click=${() => this._requestVisualEditor(alignCand[0])}>
              <ha-icon icon="mdi:vector-square-edit"></ha-icon>
            </button>` : nothing;
          })()}
          <div class="meta-bar-divider"></div>
          <button class="mtbtn mtbtn--ghost" title=${this._t("Refresh maps")} @click=${refreshTap}>
            <ha-icon icon="mdi:refresh"></ha-icon>
          </button>
        </div>
      </div>
      ${/* Capture finishes (and resets _mapMode to normal) the instant a click/drag
           lands — so pending state, not the armed mode, drives this panel. Only the
           "arm but haven't captured yet" hint depends on `mode`. */
        zoneCount ? html`<div class="calib-panel">
          <div>${this._t("Zone ready for {n} {vacuums} — drag the box or its corners to adjust, then pick one on its status card below.", { n: zoneCount, vacuums: this._pl(zoneCount, "vacuum|vacuums") })}</div>
          <div class="calib-actions"><button class="mtbtn" @click=${() => this._cancelZone()}>${this._t("Cancel")}</button></div>
        </div>` : mode === "zone" ? html`<div class="calib-panel">${this._t("Drag a rectangle on the map to set a cleaning zone.")}</div>` : nothing}
      ${pinCount ? html`<div class="calib-panel">
          <div>${this._t("Pin ready for {n} {vacuums} — pick one on its status card below.", { n: pinCount, vacuums: this._pl(pinCount, "vacuum|vacuums") })}</div>
          <div class="calib-actions"><button class="mtbtn" @click=${() => this._cancelPin()}>${this._t("Cancel")}</button></div>
        </div>` : mode === "pin" ? html`<div class="calib-panel">${this._t("Tap the map to drop a pin.")}</div>` : nothing}
    `;
  }

  private _renderMapTools(vac: VacuumConfig) {
    if (!vac.map && !vac.image_base && !this._mapEntityFor(vac)) return nothing;
    // Map commands need the integration's calibration AND this vacuum's map
    // element for the click geometry. A rotated map is no longer a blocker
    // (docs/13 A5 lifted) — the click inversion undoes the wrapper rotation.
    const mapEnt = this._mapEntityFor(vac);
    const canCmd = !!this._intAttrs(vac) && !!mapEnt;
    const cmdTitle = canCmd ? "" : "Requires the AnyVac integration (≥ 0.18) + map entity";
    const mode = this._modeEntity === vac.entity ? this._mapMode : "normal";
    return html`
      <div class="map-tools">
        ${this._config.layout && this._config.vacuums.length > 1
          ? html`<span class="map-tools-label">${vac.name ?? vac.entity}</span>` : nothing}
        ${mapEnt ? html`<button class="mtbtn" @click=${() => this._refreshMap(vac)} title=${this._t("Refresh map")}>
          <ha-icon icon="mdi:refresh"></ha-icon><span>${this._t("Refresh")}</span>
        </button>` : nothing}
        <button class="mtbtn ${mode === "pin" ? "on" : ""}" ?disabled=${!canCmd}
          @click=${() => this._toggleMode(vac.entity, "pin")} title=${cmdTitle || this._t("Pin & Go")}>
          <ha-icon icon="mdi:map-marker-radius"></ha-icon><span>${this._t("Pin & Go")}</span>
        </button>
        <button class="mtbtn ${mode === "zone" ? "on" : ""}" ?disabled=${!canCmd}
          @click=${() => this._toggleMode(vac.entity, "zone")} title=${cmdTitle || this._t("Zone clean")}>
          <ha-icon icon="mdi:select-drag"></ha-icon><span>${this._t("Zone")}</span>
        </button>
        ${this._dbg && (this._config.debug || !this._config.layout) ? html`<span style="font-size:var(--avc-th-fs-xs,11px);opacity:0.65;align-self:center;font-family:monospace">${this._dbg}</span>` : nothing}
      </div>
      ${mode === "pin" ? html`<div class="calib-panel">${this._t("Tap the map to send the robot there.")}</div>` : nothing}
      ${mode === "zone" ? html`<div class="calib-panel">
        ${this._zonePending?.[vac.entity]
          ? html`<div>${this._t("Clean this zone? Drag the box or its corners to adjust.")}</div>
              <div class="calib-actions">
                <button class="mtbtn on" @click=${() => this._confirmZone(vac)}>${this._t("Clean zone")}</button>
                ${this.hass.services?.["anyvac"]?.["set_saved_zone"] ? html`<button class="mtbtn zone-save" @click=${() => this._startZoneSave(vac)}>
                  <ha-icon icon="mdi:content-save-outline"></ha-icon><span>${this._t("Save")}</span></button>` : nothing}
                <button class="mtbtn" @click=${() => this._cancelZone()}>${this._t("Cancel")}</button>
              </div>`
          : html`${this._t("Drag a rectangle on the map to set a cleaning zone.")}`}
      </div>` : nothing}
    `;
  }

  // ── Auto-seating (docs/15) ──────────────────────────────────────────────

  /** Configured base_height for a vacuum's map wrap (merged config wins, mirrors
   *  every other merged/per-vacuum config fallback in this file). */
  private _baseHeightFor(vac: VacuumConfig): number | undefined {
    const merged = this._config.map_mode === "merged";
    return merged
      ? (this._config.base_height ?? this._config.vacuums.find((v) => v.base_height)?.base_height)
      : vac.base_height;
  }

  /** Aspect ratio (W/H) of the map wrap, for the seat fit's unit conversions. */
  private _wrapAspect(baseHeight?: number): number {
    if (typeof baseHeight === "number" && baseHeight > 0 && this._cardW > 0) {
      return Math.max(0.2, (this._cardW - 16) / baseHeight);
    }
    return this._mapAR > 0.1 ? this._mapAR : 3.636;
  }

  /** Effective map seating: auto-fitted from room anchors (rooms drawn on the
   *  floorplan matched by name against the integration's room bboxes) whenever
   *  possible, else the manual slider values. Recomputed from live attributes,
   *  so it self-heals when the robot remaps / the map trim changes. */
  private _effectiveSeat(vac: VacuumConfig): SeatParams & {
    auto: boolean; residual?: number; anchorCount?: number;
  } {
    this._memoSync();
    const memo = this._seatMemo.get(vac.entity);
    if (memo) return memo;
    // Kontrakt v2: anchors come from rooms[].bbox_px (integration ≥ 0.18), which
    // `_intAttrs` already gates on schema_version. The fit itself lives in
    // `seatfit.ts` so the editor's preview resolves it identically (1.1.0).
    const out = resolveSeat(
      this._config, vac, this._intAttrs(vac), this._wrapAspect(this._baseHeightFor(vac)),
    );
    this._seatMemo.set(vac.entity, out);
    return out;
  }

  // ── Align mode (docs/41, Fáze C / Krok 2, C2a batch) ──────────────────────
  // Portal shell, view transform, entry gating and a basic transform gizmo
  // (drag/scale/rotate/pinch) wired straight onto the already-shipped pure
  // math in `seatedit.ts`. Deliberately NOT here yet (C2b): numeric side-panel
  // fields, keyboard nudges, undo/redo, Save/Reset/Cancel/Copy-YAML, and
  // integration-version degradation handling — see docs/41 §7. The overlay
  // NEVER reads `_effectiveSeat`/`_seatMemo` for the draft (docs/41 risk #5):
  // `_alignSession.start` is captured once, in `_openAlign`, and `draft`
  // evolves independently from there for the life of the session.

  /** Vacuums the "Align" entry button should even be offered for (docs/41
   *  §4.7): a floorplan to align against AND a live integration (no
   *  integration → no trases/bboxy → nothing to seat), gated off entirely by
   *  `visual_editor_mode: false` (kiosk tablets). */
  private _alignCandidates(vacs: VacuumConfig[]): VacuumConfig[] {
    if (this._config.visual_editor_mode === false) return [];
    return vacs.filter((v) => !!resolveImageBaseSrc(this._config, v) && !!this._intAttrs(v));
  }

  private _alignVac(): VacuumConfig | undefined {
    const s = this._alignSession;
    return s ? this._config.vacuums.find((v) => v.entity === s.vacuum) : undefined;
  }

  /** 1.47.1 (field report 2026-10-01): the Visual editor is precision work
   *  — sub-percent nudges, corner handles, side-panel fields — and does not
   *  fit a phone. It's opened only where it fits: wide enough and with a
   *  fine pointer somewhere (mouse / trackpad / pen). Elsewhere the entry
   *  button explains that instead, with a way through for a big touch-only
   *  tablet. */
  private _veFitsScreen(): boolean {
    try {
      if (window.innerWidth < 760) return false;
      const mm = window.matchMedia?.bind(window);
      return !mm || mm("(any-pointer: fine)").matches;
    } catch { return true; }
  }

  private _requestVisualEditor(vac: VacuumConfig): void {
    if (this._veFitsScreen()) this._openAlign(vac);
    else this._veNotice = vac;
  }

  private _renderVeNotice() {
    const vac = this._veNotice;
    if (!vac) return nothing;
    const close = () => { this._veNotice = null; };
    return html`
      <div class="robot-sheet-scrim" @click=${close}></div>
      <div class="robot-sheet ve-notice" role="dialog" aria-modal="true" aria-label="Visual editor"
        @keydown=${(e: KeyboardEvent) => { if (e.key === "Escape") close(); }}>
        <span class="robot-sheet-grip" aria-hidden="true"></span>
        <div class="ve-notice-head">
          <ha-icon icon="mdi:monitor-screenshot"></ha-icon>
          <span class="robot-sheet-name">Made for a bigger screen</span>
        </div>
        <p class="ve-notice-text">The Visual editor is precise mouse work — aligning maps, dragging room
          corners, typing exact values. Open this dashboard on a computer to use it.</p>
        <div class="robot-sheet-foot">
          <button class="mtbtn ve-notice-anyway" @click=${() => { close(); this._openAlign(vac); }}>
            <ha-icon icon="mdi:open-in-new"></ha-icon><span>Open anyway</span></button>
          <button class="mtbtn on ve-notice-ok" @click=${close}><span>OK</span></button>
        </div>
      </div>`;
  }

  private _openAlign(vac: VacuumConfig): void {
    if (this._alignSession) return;
    this._alignMapNat = null; // re-learned from the new map's own <img> load
    const src = resolveImageBaseSrc(this._config, vac);
    if (!src || !this._intAttrs(vac)) return;
    // ONE-TIME read of the effective seat — the draft below is an independent
    // copy from this point on (docs/41 risk #5).
    const s = this._effectiveSeat(vac);
    const seat: SeatParams = {
      rotation: s.rotation, scale: s.scale, scaleY: s.scaleY,
      offset_x: s.offset_x, offset_y: s.offset_y,
    };
    // Same one-time-capture discipline for Appearance (docs/42 §9 fáze H) —
    // `vac` itself already reflects any existing override (`applyFloorplanSeats`
    // ran before render), so this seeds from whatever is CURRENTLY effective,
    // defaulted the same way the pre-H Config editor's Maps tab was.
    const appearance = effectiveAppearance(vac);
    // docs/42 §9 fáze J4: the STABLE identity key, resolved from `_rawConfig`
    // — see `AlignSession.floorplanKey`'s own doc comment. Falls back to the
    // live `src` only as a defensive belt-and-braces (in practice `_rawConfig`
    // always resolves SOME src here too, since `_alignCandidates` already
    // gates entry on one existing — split or merged — before this can run).
    const floorplanKey = resolveImageBaseSrc(this._rawConfig ?? this._config, vac) ?? src;
    this._alignSession = {
      vacuum: vac.entity, floorplan: src, floorplanKey,
      start: { ...seat }, draft: { ...seat },
      history: [], future: [],
      appearanceStart: { ...appearance }, appearanceDraft: { ...appearance },
      layers: defaultAlignLayers(),
      snap90: false,
      nudgeTier: "normal",
    };
    this._alignView = defaultAlignView();
    this._alignGesture = null;
    this._roomsSession = null;
    this._roomsGesture = null;
    this._roomsDrawGesture = null;
    this._roomsDeleteConfirm = null;
    this._floorplanSession = null;
    this._floorGesture = null;
    this._furnSession = null;
    this._furnGesture = null;
    this._resetFloorplanSubmodes();
    this._veToolSwitchTarget = null;
    // docs/42 §8 bod 4: entry opens the last tool used on THIS browser.
    this._veTool = this._loadVeTool();
    if (this._veTool === "rooms") this._openRooms();
    else if (this._veTool === "floorplan") this._openFloorplan();
    else if (this._veTool === "furniture") this._openFurniture();
    // Autofocus so keyboard nudges (docs/41 SS4.4, this session's C2b) work
    // immediately without the user first clicking into the overlay.
    requestAnimationFrame(() => this._alignRefocusOverlay());
  }

  /** Returns keyboard focus to the overlay root so `_alignKeyDown`'s nudges
   *  keep working — called once on open (above) and again at the START of
   *  every canvas/gizmo pointer gesture (`_alignStartGesture`,
   *  `_alignBgPointerDown`). Needed because those both call
   *  `e.preventDefault()` on the pointerdown, which ALSO suppresses the
   *  browser's own default "clicking elsewhere blurs the focused input"
   *  behavior — so a side-panel field (e.g. the opacity slider, field
   *  report 2026-09-18: had to be dragged down just to see the floorplan
   *  at all) kept keyboard focus even once the user started interacting
   *  with the canvas/gizmo again, silently eating arrow-key nudges with no
   *  visible feedback that anything was wrong. */
  private _alignRefocusOverlay(): void {
    const el = this._alignHost?.shadowRoot?.querySelector(".align-overlay") as HTMLElement | null;
    el?.focus();
  }

  /** Unconditional close — no confirmation. Used after a successful Save,
   *  and by the in-overlay Cancel-confirmation panel's own "Discard"
   *  action. Anything the USER triggers directly (the toolbar × / Esc)
   *  goes through `_alignCancel()` instead, which decides whether to ask
   *  first. */
  private _closeAlign(): void {
    this._alignSession = null;
    this._alignGesture = null;
    this._alignCancelConfirm = false;
    this._roomsSession = null;
    this._roomsGesture = null;
    this._roomsDrawGesture = null;
    this._roomsDeleteConfirm = null;
    this._floorplanSession = null;
    this._floorGesture = null;
    this._furnSession = null;
    this._furnGesture = null;
    this._resetFloorplanSubmodes();
    this._veToolSwitchTarget = null;
  }

  /** Resets every Floorplan & Calibrate sub-mode's scratch state back to
   *  "just entered the Geometry view" — shared by every teardown site that
   *  already resets `_floorplanSession`/`_floorGesture` (`_openAlign`,
   *  `_closeAlign`, `_alignConfirmDiscard`'s floorplan branch), so fáze J2's
   *  calibration state and fáze J3's home-frame/fiducial state don't
   *  accumulate stale points/errors/busy-flags across a vacuum switch or an
   *  overlay re-open (docs/14 rule 1: one reset routine, not the same
   *  growing field list copy-pasted at every call site). Does NOT reset
   *  `_floorplanSession` itself — callers that need that gone (a real
   *  close/re-open) always set it right next to this call, same as before
   *  this was extracted. */
  private _resetFloorplanSubmodes(): void {
    this._floorplanMode = "geo";
    this._floorCalib = null;
    this._floorCalibRefNat = null;
    this._floorCalibResult = null;
    this._floorCalibError = "";
    this._homeCalib = null;
    this._homeCalibBusy = false;
    this._homeCalibError = "";
    this._homeCalibResult = null;
    this._homeCalibSnapshotUrl = "";
    this._homeCalibCrop = null;
    this._homeCalibFrameId = "";
    this._fiducialSnapshotBusy = false;
    this._fiducialSnapshotError = "";
    this._fiducialSnapshotPath = "";
    this._fiducialKnown = null;
    this._fiducialDetectBusy = false;
    this._fiducialDetectError = "";
    this._fiducialDetectResult = null;
    this._floorplanSnapshotBusy = false;
    this._floorplanSnapshotError = "";
    this._homeFrameSnapshotBusy = false;
    this._homeFrameSnapshotError = "";
    this._guideExportBusy = false;
    this._guideExportError = "";
    this._guideExportResult = null;
    this._placeRoomsResult = null;
    this._recropDraft = { rotation: 0, scale: 100, offset_x: 0, offset_y: 0 };
    this._recropHistory = [];
    this._recropFuture = [];
    this._recropGesture = null;
    this._recropNat = null;
  }

  /** docs/41 §4.8: a home-frame registered vacuum is shown as a read-only
   *  ghost in Align mode (MVP has no home-frame edit path yet — Faze G).
   *  Single source of truth for every gesture/keyboard/Save guard below, so
   *  the three can't drift out of sync with each other. */
  private _alignReadOnly(): boolean {
    const vac = this._alignVac();
    return !!vac && !!this._homeFrameCropFor(vac);
  }

  private _alignHasChanges(): boolean {
    const s = this._alignSession;
    if (!s) return false;
    const a = s.draft, b = s.start;
    if (a.rotation !== b.rotation || a.scale !== b.scale || (a.scaleY ?? null) !== (b.scaleY ?? null)
      || a.offset_x !== b.offset_x || a.offset_y !== b.offset_y) return true;
    const ap = s.appearanceDraft, bp = s.appearanceStart;
    return (Object.keys(ap) as (keyof AppearanceOverride)[]).some((k) => (ap[k] ?? null) !== (bp[k] ?? null));
  }

  /** Toolbar ×/Esc entry point (docs/41 §4.4's "Cancel"): closes right away
   *  when the draft never diverged from the opening seat, otherwise shows
   *  the in-overlay confirmation panel instead of an OS `window.confirm`
   *  (docs/41 risk #3: a bottom-edge swipe/back gesture must not be
   *  mistaken for confirming a destructive dialog). */
  private _alignCancel(): void {
    if (this._alignHasChanges() || this._roomsHasUnsavedChanges() || this._floorplanHasChanges() || this._furnHasUnsavedChanges()) {
      this._veToolSwitchTarget = null;
      this._alignCancelConfirm = true;
    } else this._closeAlign();
  }
  /** Shared confirmation panel's "Discard" button — closes the whole overlay
   *  when `_veToolSwitchTarget` is null (toolbar ×/Esc, `_alignCancel`'s own
   *  job), or, when it's set (`_setVeTool`'s tool-switch guard), discards
   *  only the tool being LEFT and completes the switch (docs/42 risk #10 —
   *  the other tool's own session, if any, is untouched either way). */
  private _alignConfirmDiscard(): void {
    const target = this._veToolSwitchTarget;
    if (!target) { this._closeAlign(); return; }
    if (this._veTool === "seat" && this._alignSession) {
      const s = this._alignSession;
      this._alignSession = {
        ...s, draft: { ...s.start }, appearanceDraft: { ...s.appearanceStart },
        history: [], future: [],
      };
    } else if (this._veTool === "rooms") {
      this._roomsSession = null;
    } else if (this._veTool === "floorplan") {
      this._floorplanSession = null;
      this._resetFloorplanSubmodes();
    } else if (this._veTool === "furniture") {
      this._furnSession = null;
      this._furnGesture = null;
    }
    this._veTool = target;
    this._saveVeTool(target);
    this._veToolSwitchTarget = null;
    this._alignCancelConfirm = false;
    if (target === "rooms" && !this._roomsSession) this._openRooms();
    if (target === "floorplan" && !this._floorplanSession) this._openFloorplan();
    if (target === "furniture" && !this._furnSession) this._openFurniture();
  }
  private _alignDismissCancelConfirm(): void {
    this._alignCancelConfirm = false;
    this._veToolSwitchTarget = null;
  }

  private _alignReset(): void {
    const session = this._alignSession;
    if (!session || this._alignReadOnly()) return;
    this._alignSession = {
      ...session, draft: { ...session.start },
      history: [...session.history, session.draft], future: [],
      // Appearance has no undo/redo (plain form fields, not gestures — see
      // `AlignSession.appearanceDraft`'s own doc comment), so Reset just
      // snaps it straight back, same as `layers`/`nudgeTier` would if they
      // had a Reset control at all.
      appearanceDraft: { ...session.appearanceStart },
    };
  }

  private async _alignCopyYaml(): Promise<void> {
    const session = this._alignSession;
    if (!session) return;
    const yaml = seatToYaml(session.draft, session.appearanceDraft);
    try {
      await navigator.clipboard.writeText(yaml);
      this._alignCopiedFlash = true;
      setTimeout(() => { this._alignCopiedFlash = false; }, 1500);
    } catch (err) {
      // Copy YAML is the docs/41 §4.6 ALWAYS-available fallback (works with
      // no service, no HA version requirement) — a silent failure here
      // would leave the user thinking it worked, so at least log it.
      console.warn("[anyvac-card] Align: clipboard write failed", err);
    }
  }

  /** docs/41 §4.6/§4.8 degradation gate: Save needs an integration new
   *  enough to speak `anyvac.set_floorplan_seat` — `hass.services` is the
   *  same existence-check HA's own more-info dialogs use for "is this
   *  service registered right now". */
  private _alignServiceAvailable(): boolean {
    return !!this.hass.services?.["anyvac"]?.["set_floorplan_seat"];
  }

  private async _alignSave(): Promise<void> {
    const session = this._alignSession;
    const vac = this._alignVac();
    if (!session || !vac || !this._alignServiceAvailable() || this._alignReadOnly()) return;
    const d = session.draft;
    const map: Record<string, number> = {
      rotation: Math.round(d.rotation * 100) / 100,
      scale: Math.round(d.scale * 100) / 100,
      offset_x: Math.round(d.offset_x * 100) / 100,
      offset_y: Math.round(d.offset_y * 100) / 100,
    };
    if (d.scaleY != null) map.scale_y = Math.round(d.scaleY * 100) / 100;
    // docs/42 §8 bod 3 "no sentinel": appearance is ALWAYS sent in full
    // alongside map, whether or not it actually changed this session — an
    // omitted `appearance` key is indistinguishable from an explicit
    // `appearance: null` (clear) on the backend, so a partial Save would
    // silently wipe out an unrelated field nobody touched.
    const appearance: Record<string, unknown> = { ...session.appearanceDraft };
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", {
        floorplan: session.floorplanKey, vacuum: vac.entity, map, appearance,
      });
      this._closeAlign();
    } catch (err) {
      // Left open on failure (network blip, HA restart mid-save) — the
      // draft is not lost, the user can just try Save again.
      console.warn("[anyvac-card] Align: set_floorplan_seat call failed", err);
    }
  }

  /** Numeric side-panel commit (docs/41 §4.3 "side panel: numerika"). Bound
   *  to each `<input>`'s `change` event (fires on blur/Enter), not `input`
   *  — same one-push-per-commit philosophy as gestures/keyboard bursts, so
   *  a user retyping a value doesn't spam `history` per keystroke. A NaN
   *  (mid-edit empty field, stray text) or a no-op value is silently
   *  ignored rather than corrupting the draft. */
  private _alignSetField(
    field: "rotation" | "scale" | "scaleY" | "offset_x" | "offset_y", raw: string,
  ): void {
    const session = this._alignSession;
    if (!session || this._alignReadOnly()) return;
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    const d = session.draft;
    if (d[field] === n) return;
    const next: SeatParams = { ...d, [field]: n };
    this._alignSession = { ...session, draft: next, history: [...session.history, d], future: [] };
  }

  /** The "Independent Y scale" checkbox — on, `scaleY` starts at the
   *  current `scale` (so toggling it never itself changes what's on
   *  screen); off, `scaleY` is cleared back to isotropic (`undefined`,
   *  per `SeatParams`'s own doc comment on the field). */
  private _alignToggleScaleY(on: boolean): void {
    const session = this._alignSession;
    if (!session || this._alignReadOnly()) return;
    const d = session.draft;
    const next: SeatParams = { ...d };
    if (on) {
      if (next.scaleY == null) next.scaleY = next.scale;
    } else {
      delete next.scaleY;
    }
    this._alignSession = { ...session, draft: next, history: [...session.history, d], future: [] };
  }

  /** Live view-only layer opacity (docs/41 SS4.2/SS4.3 `layers.floor` /
   *  `layers.rawMap`) — 0..1 multipliers applied straight to the floorplan's
   *  and the edited vacuum's raw-map <img> opacity, so both layers can be
   *  seen through each other while eyeballing the alignment. Purely a
   *  display preference: NOT pushed onto history/future (no undo, same as
   *  `_alignView`) and NOT gated by `_alignReadOnly()` — seeing through the
   *  raw map is just as useful in a read-only (home-frame) session. */
  private _alignSetLayerOpacity(field: "floor" | "rawMap" | "reach", raw: string): void {
    const session = this._alignSession;
    if (!session) return;
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    const v = Math.min(1, Math.max(0, n / 100));
    if (session.layers[field] === v) return;
    this._alignSession = { ...session, layers: { ...session.layers, [field]: v } };
  }

  /** Contain-fits the floorplan's own aspect ratio (`_mapAR`) into the
   *  viewport at view zoom = 1 (docs/41 §4.3). The overlay is always
   *  full-screen (docs/41 §4.1), so the viewport itself is the available
   *  box; a live ResizeObserver refinement (rotation/resize while open) is
   *  left for C2b along with the rest of the toolbar/side-panel chrome. */
  private _alignSceneSize(): { w: number; h: number } {
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const availW = Math.max(100, window.innerWidth - 32);
    const availH = Math.max(100, window.innerHeight - 140);
    let w = availW, h = w / ar;
    if (h > availH) { h = availH; w = h * ar; }
    return { w, h };
  }

  private _alignViewTransformCss(): string {
    const v = this._alignView;
    return `translate(${v.panX}px,${v.panY}px) scale(${v.zoom}) rotate(${v.rot}deg)`;
  }

  private _alignRotateView(): void {
    this._alignView = { ...this._alignView, rot: (((this._alignView.rot + 90) % 360) as 0 | 90 | 180 | 270) };
  }

  /** Pointer (client px) -> wrap-relative PERCENT (same units as
   *  `offset_x`/`offset_y`: x = %wrap-width, y = %wrap-height) — inverts the
   *  scene's own view transform first (docs/41 §4.3: "`new
   *  DOMMatrix(getComputedStyle(scene).transform).inverse()` +
   *  `getBoundingClientRect()`"), same approach `_clickToContent` already
   *  uses for pin&go clicks. `.align-scene`'s OWN layout box (no extra
   *  chrome around it) is exactly the wrap these percentages are relative
   *  to, so its `offsetWidth`/`offsetHeight` double as wrapW/wrapH. */
  private _alignPointToWrapPct(clientX: number, clientY: number): { x: number; y: number } | null {
    // The overlay lives in the `_alignHost` PORTAL's own shadow root, not
    // this card's `renderRoot` (docs/41 §4.1) — a C2a bug (fixed in C2b,
    // caught by tests/visual-editor.spec.ts) had this querying `renderRoot`
    // instead, which meant `.align-scene` could never be found and every
    // gizmo gesture silently no-opped (`_alignStartGesture` bails on a
    // `null` point below).
    const scene = this._alignHost?.shadowRoot?.querySelector(".align-scene") as HTMLElement | null;
    if (!scene) return null;
    const r = scene.getBoundingClientRect();
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const tr = getComputedStyle(scene).transform;
    const m = new DOMMatrix(tr === "none" ? undefined : tr);
    const det = m.a * m.d - m.b * m.c;
    if (Math.abs(det) < 1e-9) return null;
    const dx = clientX - cx, dy = clientY - cy;
    const lx = (m.d * dx - m.c * dy) / det;
    const ly = (-m.b * dx + m.a * dy) / det;
    const sw = scene.offsetWidth || 1, sh = scene.offsetHeight || 1;
    return { x: (lx / sw + 0.5) * 100, y: (ly / sh + 0.5) * 100 };
  }

  /** A point of the seated layer's own box (`cx`/`cy` in 0..1, (0,0) =
   *  NW .. (1,1) = SE) projected through `seat`, in wrap-relative PERCENT.
   *  Reuses `seatToMatrix` (docs/14 rule 1 — the one shared geometry
   *  primitive, not a second implementation) with a 1 × `aspect` "natural
   *  size", so the box has the layer's REAL proportions.
   *
   *  `aspect` = layer height / width (NH/NW). It used to be a fixed 1×1
   *  unit square, so for any non-square map the gizmo box (and every handle
   *  on it) sat inside/outside the real image instead of on its edges —
   *  field report 2026-10-08: with the side handles now anchored to the
   *  opposite edge, dragging the top handle still visibly moved the map's
   *  bottom, because the "opposite edge" was the square box's edge, ~40 px
   *  inside the real bottom of a tall map. Defaults to 1 (old behaviour)
   *  when the real proportions aren't known. */
  private _alignCornerPct(
    seat: SeatParams, cx: number, cy: number, wrapW: number, wrapH: number, aspect = 1,
  ): { x: number; y: number } {
    const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
    const m = seatToMatrix(seat, wrapW, wrapH, 1, a);
    const p = m.transformPoint({ x: cx, y: cy * a });
    return { x: (p.x / wrapW) * 100, y: (p.y / wrapH) * 100 };
  }

  /** NH/NW of the map image the Seat tool moves: the loaded `<img>`'s own
   *  natural size first (it IS what the user sees and drags), else the
   *  integration's `image_dims` (what the overlay renderer sizes itself by —
   *  the two agree on a real Roborock map), else 1 (old square box). */
  private _alignMapAspect(vac: VacuumConfig): number {
    const n = this._alignMapNat;
    if (n && n.w > 0 && n.h > 0) return n.h / n.w;
    const d = mapPxDims(this._intAttrs(vac)?.image_dims);
    return d ? d.NH / d.NW : 1;
  }

  /** Fractions of the map image that hold the home (`contentBoxFrac` over
   *  the integration's room bboxes) — what the Seat tool's gizmo box wraps.
   *  Whole image when no room bbox is known yet. */
  private _alignContentBox(vac: VacuumConfig): { x0: number; y0: number; x1: number; y1: number } {
    const at = this._intAttrs(vac);
    const d = mapPxDims(at?.image_dims);
    return (d && contentBoxFrac(at?.rooms, d.NW, d.NH)) || { x0: 0, y0: 0, x1: 1, y1: 1 };
  }

  private _onAlignMapLoad(e: Event): void {
    const im = e.currentTarget as HTMLImageElement;
    if (!im.naturalWidth || !im.naturalHeight) return;
    if (this._alignMapNat?.w === im.naturalWidth && this._alignMapNat?.h === im.naturalHeight) return;
    this._alignMapNat = { w: im.naturalWidth, h: im.naturalHeight };
  }

  /** A resize cursor for a side handle whose UNROTATED axis is horizontal
   *  (`baseAxisDeg` 0, the west/east — Scale X — handles) or vertical (90,
   *  north/south — Scale Y). Scale X/Y are the seat's own LOCAL axes
   *  (`seatToMatrix` rotates them with the seat, docs/41 §4.2), so at a
   *  rotation like 90° the "Scale X" handles sit top/bottom on screen and
   *  actually drag vertically — a fixed `ew-resize`/`ns-resize` CSS class
   *  would then point the wrong way (field report 2026-09-18, the same
   *  "which arrow is really X once you've rotated" confusion the new
   *  handle icons below fix visually).
   *
   *  Callers must pass `draft.rotation + this._alignView.rot` combined, not
   *  `draft.rotation` alone: `_alignView.rot` is the separate, screen-only
   *  "Rotate view 90°" toolbar rotation applied to the whole `.align-scene`
   *  via CSS `transform`. A `transform: rotate()` on a handle's own `<ha-icon>`
   *  composes with that ancestor transform automatically (CSS transforms
   *  nest), so the icon's own `rotate(draft.rotation)` already looks right
   *  on screen without listing `_alignView.rot` explicitly — but `cursor`
   *  is a plain CSS property, not a transform, and does not compose with
   *  ancestor transforms at all. Omitting `_alignView.rot` here left the
   *  cursor (and, before this fix, nothing else) pointing the pre-view-
   *  rotation direction once the user rotated the view — a real gap in the
   *  1.11.4 fix (field report 2026-09-18 follow-up), distinct from
   *  `nudgeOffset` in seatedit.ts, which already un-rotates keyboard nudges
   *  by `_alignView.rot` for exactly the same reason. Snapped to the 4
   *  cursor shapes CSS actually has (`ew`/`nwse`/`ns`/`nesw`), 45° each. */
  private _alignResizeCursor(baseAxisDeg: number, rotationDeg: number): string {
    const eff = (((baseAxisDeg + rotationDeg) % 180) + 180) % 180;
    if (eff < 22.5 || eff >= 157.5) return "ew-resize";
    if (eff < 67.5) return "nwse-resize";
    if (eff < 112.5) return "ns-resize";
    return "nesw-resize";
  }

  /** A small rotation-aware arrow icon for a side-panel field LABEL (field
   *  report 2026-09-19: the user didn't want the static "Scale X"/"Offset Y"
   *  TEXT — that's fixed and doesn't reflect what the field actually does on
   *  screen once anything is rotated — they want "Scale"/"Offset" plus an
   *  arrow that always points the way that field actually moves the seat on
   *  screen, in ANY combination of the seat's own `rotation` and the
   *  separate view rotation (`_alignView.rot`). Continuous `rotate()`, not
   *  the 4-bucket snap `_alignResizeCursor` uses — CSS `cursor` only has 4
   *  shapes to snap into, but an `<ha-icon>` can point at the exact angle.
   *  `horizontal` is the field's own axis at rotation 0: true for Scale X /
   *  Offset X (mdi:arrow-left-right), false for Scale Y / Offset Y
   *  (mdi:arrow-up-down). `rotationDeg` is the CALLER's job to get right:
   *  Scale X/Y are the seat's own local axes, so they rotate with BOTH
   *  `draft.rotation` and `_alignView.rot` combined; Offset X/Y are wrap-
   *  relative (never rotated by the seat itself, docs/41 §4.2), so only
   *  `_alignView.rot` applies — same split `_alignResizeCursor`'s callers
   *  and `nudgeOffset()` already observe. The side panel lives OUTSIDE
   *  `.align-scene` (it's not a descendant), so — unlike the on-canvas
   *  handle icons — no ancestor transform does any of this for free; the
   *  full angle has to be passed in explicitly every time. */
  private _alignFieldArrow(horizontal: boolean, rotationDeg: number) {
    return html`<ha-icon class="align-field-arrow" icon=${horizontal ? "mdi:arrow-left-right" : "mdi:arrow-up-down"}
      style=${styleMap({ transform: "rotate(" + rotationDeg + "deg)" })}></ha-icon>`;
  }

  /** Isotropic (aspect-corrected) distance/angle between two wrap-percent
   *  points — the same "divide y by `ar`" convention `seatedit.ts`'s
   *  internal `pctToFrac` uses, so a corner-handle scale factor or a
   *  rotation-handle angle delta agrees with what `scaleSeatAbout`/
   *  `rotateSeatAbout` themselves expect. */
  private _alignIsoDist(a: { x: number; y: number }, b: { x: number; y: number }, ar: number): number {
    return Math.hypot(a.x - b.x, (a.y - b.y) / ar);
  }
  private _alignIsoAngleDeg(pivot: { x: number; y: number }, p: { x: number; y: number }, ar: number): number {
    return (Math.atan2((p.y - pivot.y) / ar, p.x - pivot.x) * 180) / Math.PI;
  }

  /** Starts (or upgrades an existing single-pointer gesture to) a gizmo
   *  gesture. `kind` drives which `seatedit.ts` primitive `_alignApplyGesture`
   *  below calls; `pivotPct` is fixed for the whole gesture (the opposite
   *  corner for scale, the layer's own centre for rotate). */
  private _alignStartGesture(
    e: PointerEvent, kind: "drag" | "scale" | "rotate" | "stretchX" | "stretchY",
    pivotPct?: { x: number; y: number }, altPivotPct?: { x: number; y: number },
  ): void {
    const session = this._alignSession;
    if (!session || this._alignReadOnly()) return;
    this._alignRefocusOverlay();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    const g = this._alignGesture;
    if (g && g.startPos.size === 1 && !g.startPos.has(e.pointerId)) {
      // Second finger landing on the layer mid-gesture -> upgrade to pinch,
      // re-baselined from the CURRENT draft (docs/41 §4.4).
      const [[firstId, firstPos]] = g.startPos;
      this._alignGesture = {
        kind: "pinch", startSeat: { ...session.draft },
        startPos: new Map([[firstId, g.livePos.get(firstId) ?? firstPos], [e.pointerId, pt]]),
        livePos: new Map([[firstId, g.livePos.get(firstId) ?? firstPos], [e.pointerId, pt]]),
      };
      return;
    }
    // A NEW gesture (not a pinch upgrade, handled above) is the point to
    // snapshot for undo — one history entry per drag/scale/rotate/pinch,
    // not per pointermove (docs/41 SS4.4 undo/redo).
    this._alignPushHistory(session.draft);
    this._alignGesture = {
      kind, startSeat: { ...session.draft }, pivotPct, altPivotPct,
      startPos: new Map([[e.pointerId, pt]]),
      livePos: new Map([[e.pointerId, pt]]),
    };
  }

  private _alignGestureMove(e: PointerEvent): void {
    const session = this._alignSession, g = this._alignGesture;
    if (!session || !g || !g.startPos.has(e.pointerId)) return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    g.livePos.set(e.pointerId, pt);
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    let next: SeatParams | null = null;
    if (g.kind === "drag") {
      const id = e.pointerId;
      const s0 = g.startPos.get(id)!, s1 = g.livePos.get(id)!;
      next = translateSeat(g.startSeat, s1.x - s0.x, s1.y - s0.y);
    } else if (g.kind === "scale" && g.pivotPct) {
      const id = e.pointerId;
      const s0 = g.startPos.get(id)!, s1 = g.livePos.get(id)!;
      if (g.startSeat.scaleY != null) {
        // Independent Y scale is on -> corner handles unlock into an
        // anisotropic (X/Y independent) drag instead of staying
        // aspect-locked (field report 2026-09-18).
        next = scaleSeatCornerAniso(g.startSeat, s0, s1, g.pivotPct, ar);
      } else {
        const d0 = this._alignIsoDist(s0, g.pivotPct, ar);
        const d1 = this._alignIsoDist(s1, g.pivotPct, ar);
        if (d0 > 1e-6) next = scaleSeatAbout(g.startSeat, d1 / d0, g.pivotPct, ar);
      }
    } else if (g.kind === "stretchX" || g.kind === "stretchY") {
      // Side handles move ONLY their own edge — the opposite edge
      // (`pivotPct`) stays put (field report 2026-10-08). Holding Alt
      // switches live to a symmetric stretch about the content box's centre
      // (`altPivotPct`), same modifier convention design tools use; a
      // gesture started without any pivot keeps the old image-centred
      // stretch.
      const id = e.pointerId;
      const s0 = g.startPos.get(id)!, s1 = g.livePos.get(id)!;
      const axis = g.kind === "stretchX" ? "x" : "y";
      const pivot = e.altKey ? g.altPivotPct : g.pivotPct;
      if (pivot) {
        next = stretchSeatAxisAbout(g.startSeat, axis, s0, s1, pivot, ar);
      } else {
        const k = localAxisScaleRatio(g.startSeat, axis, s0, s1, ar);
        next = axis === "x" ? stretchSeatX(g.startSeat, k) : stretchSeatY(g.startSeat, k);
      }
    } else if (g.kind === "rotate" && g.pivotPct) {
      const id = e.pointerId;
      const s0 = g.startPos.get(id)!, s1 = g.livePos.get(id)!;
      const a0 = this._alignIsoAngleDeg(g.pivotPct, s0, ar);
      const a1 = this._alignIsoAngleDeg(g.pivotPct, s1, ar);
      next = rotateSeatAbout(g.startSeat, a1 - a0, g.pivotPct, ar);
    } else if (g.kind === "pinch" && g.startPos.size === 2) {
      const ids = [...g.startPos.keys()];
      const p0a = g.startPos.get(ids[0])!, p0b = g.startPos.get(ids[1])!;
      const p1a = g.livePos.get(ids[0])!, p1b = g.livePos.get(ids[1])!;
      next = pinchSeat(g.startSeat, p0a, p0b, p1a, p1b, ar);
    }
    if (next) this._alignSession = { ...session, draft: next };
  }

  private _alignGestureEnd(e: PointerEvent): void {
    const g = this._alignGesture;
    if (!g) return;
    g.startPos.delete(e.pointerId);
    g.livePos.delete(e.pointerId);
    if (g.startPos.size === 0) {
      this._alignGesture = null;
    } else if (g.kind === "pinch" && g.startPos.size === 1) {
      // Down to one finger -> back to a plain drag, re-baselined so the
      // remaining finger doesn't jump the layer (docs/41 §4.4).
      const [[id, pos]] = g.startPos;
      const session = this._alignSession;
      this._alignGesture = {
        kind: "drag", startSeat: session ? { ...session.draft } : g.startSeat,
        startPos: new Map([[id, pos]]), livePos: new Map([[id, pos]]),
      };
    }
  }

  /** Snapshots `seat` onto the undo stack and clears redo (any new edit
   *  invalidates a previously-undone future, same convention every other
   *  undo/redo stack uses). Called once per user-initiated change — a whole
   *  gesture (`_alignStartGesture`) or a whole keyboard nudge burst
   *  (`_alignKeyDown`, gated on `!e.repeat`) — never per intermediate step,
   *  so one Undo reverts the WHOLE gesture/burst, not one pixel of it. */
  private _alignPushHistory(seat: SeatParams): void {
    const session = this._alignSession;
    if (!session) return;
    this._alignSession = { ...session, history: [...session.history, seat], future: [] };
  }

  private _alignUndo(): void {
    const session = this._alignSession;
    if (!session || !session.history.length) return;
    const prev = session.history[session.history.length - 1];
    this._alignSession = {
      ...session, draft: prev,
      history: session.history.slice(0, -1),
      future: [session.draft, ...session.future],
    };
  }

  private _alignRedo(): void {
    const session = this._alignSession;
    if (!session || !session.future.length) return;
    const next = session.future[0];
    this._alignSession = {
      ...session, draft: next,
      history: [...session.history, session.draft],
      future: session.future.slice(1),
    };
  }

  private _alignSetNudgeTier(tier: NudgeTier): void {
    const session = this._alignSession;
    if (session) this._alignSession = { ...session, nudgeTier: tier };
  }

  /** docs/42 §1/§4.3 toolbar tool-switcher. Persists as "last used tool"
   *  (§8 bod 4) — every switch counts as a preference, not just the one at
   *  entry, so returning to Rooms next time is one click sooner. */
  /** Whether the given tool has edits that would be lost by leaving it right
   *  now — `"floorplan"` has no session yet (fáze J), so it never gates. */
  private _veToolHasUnsavedChanges(tool: VisualEditorTool): boolean {
    if (tool === "seat") return this._alignHasChanges();
    if (tool === "rooms") return this._roomsHasUnsavedChanges();
    if (tool === "floorplan") return this._floorplanHasChanges();
    if (tool === "furniture") return this._furnHasUnsavedChanges();
    return false;
  }

  private _setVeTool(tool: VisualEditorTool): void {
    if (this._veTool === tool) return;
    // docs/42 risk #10 "Tool-switch state leak": switching away from a tool
    // with unsaved edits asks first, via the SAME in-overlay panel the
    // toolbar ×/Esc uses (`_alignCancelConfirm`) — `_veToolSwitchTarget`
    // tells its "Discard" button this is a tool switch, not a full close.
    if (this._veToolHasUnsavedChanges(this._veTool)) {
      this._veToolSwitchTarget = tool;
      this._alignCancelConfirm = true;
      return;
    }
    this._veTool = tool;
    this._saveVeTool(tool);
    // Rooms/Floorplan have no entry button of their own (docs/42 §4.3) —
    // their sessions are opened lazily, the first time each tab is actually
    // switched to.
    if (tool === "rooms" && !this._roomsSession) this._openRooms();
    if (tool === "floorplan" && !this._floorplanSession) this._openFloorplan();
    if (tool === "furniture" && !this._furnSession) this._openFurniture();
  }

  /** `Ctrl`/`Shift` held MOMENTARILY override the toolbar's persistent
   *  Fine/Step/Jump selection to fine/jump — see `NudgeTier`'s doc comment
   *  in `seatedit.ts` for why this replaced a Ctrl+WASD-style scheme. */
  private _alignEffectiveNudgeTier(e: KeyboardEvent): NudgeTier {
    if (e.ctrlKey || e.metaKey) return "fine";
    if (e.shiftKey) return "jump";
    return this._alignSession?.nudgeTier ?? "normal";
  }

  /** Keyboard nudges (docs/41 SS4.4): arrows = offset, `[`/`]` = rotation,
   *  `,`/`.` = scale — base step 0.1%/0.5deg/0.5%, scaled by the effective
   *  tier. `Ctrl+Z`/`Ctrl+Y` undo/redo are guarded off whenever focus is in
   *  an actual form field (the numeric side-panel inputs, in C2b) so typing
   *  there keeps the browser's own normal text-undo instead of hijacking it
   *  for the seat. `Escape` routes through `_alignCancel()`, same as the
   *  toolbar's X button, so an in-progress edit asks for confirmation
   *  instead of silently discarding it. */
  private _alignKeyDown(e: KeyboardEvent): void {
    // docs/42 §9 fáze J1: while the Floorplan & Calibrate tool is active,
    // nudges/undo/redo target ITS OWN session instead of the (invisible)
    // Seat & Appearance one — Escape still closes the whole overlay either
    // way (`_alignCancel` itself is tool-agnostic). The Rooms tool has no
    // keyboard nudges of its own yet (toolbar-button Undo/Redo only, a
    // pre-existing fáze I scope limit this doesn't change), so it falls
    // through to the branch below unaffected.
    if (this._veTool === "floorplan") {
      this._floorplanKeyDown(e);
      return;
    }
    if (this._veTool === "furniture") {
      this._furnKeyDown(e);
      return;
    }
    const session = this._alignSession;
    if (!session) return;
    const target = e.target as HTMLElement | null;
    const inField = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");

    if (e.key === "Escape") {
      e.preventDefault();
      this._alignCancel();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === "z" || e.key === "Z")) {
      if (inField) return;
      e.preventDefault();
      this._alignUndo();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && (e.key === "y" || e.key === "Y")) {
      if (inField) return;
      e.preventDefault();
      this._alignRedo();
      return;
    }
    // Arrow keys have real native meaning in a focused number/range
    // input (caret move / value step) — defer to that. `,`/`.`/`[`/`]`
    // don't, so they still reach the gizmo below even while a side-panel
    // field has focus (field report 2026-09-18 — see `_alignRefocusOverlay`
    // for the other half of this fix).
    if (inField && e.key.startsWith("Arrow")) return;
    if (this._alignReadOnly()) return;

    const mult = nudgeTierMultiplier(this._alignEffectiveNudgeTier(e));
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const d = session.draft;
    let next: SeatParams | null = null;
    switch (e.key) {
      case "ArrowUp": next = nudgeOffset(d, 0, -0.1 * mult, this._alignView.rot, ar); break;
      case "ArrowDown": next = nudgeOffset(d, 0, 0.1 * mult, this._alignView.rot, ar); break;
      case "ArrowLeft": next = nudgeOffset(d, -0.1 * mult, 0, this._alignView.rot, ar); break;
      case "ArrowRight": next = nudgeOffset(d, 0.1 * mult, 0, this._alignView.rot, ar); break;
      case "[": next = nudgeRotation(d, -0.5 * mult); break;
      case "]": next = nudgeRotation(d, 0.5 * mult); break;
      case ",": next = nudgeScale(d, -0.5 * mult); break;
      case ".": next = nudgeScale(d, 0.5 * mult); break;
      default: return;
    }
    e.preventDefault();
    const history = e.repeat ? session.history : [...session.history, d];
    this._alignSession = { ...session, draft: next, history, future: [] };
  }

  /** docs/42 §9 fáze J1 — `_alignKeyDown`'s floorplan-tool branch, same
   *  key layout (arrows/`[`/`]`/`,`/`.`, Ctrl+Z/Y, Escape) minus the
   *  Independent-Y-scale-only nuances that don't apply to `image_base`
   *  geometry (no `scaleY`, hence plain `nudgeScale` for both `,`/`.`). */
  private _floorplanKeyDown(e: KeyboardEvent): void {
    if (e.key === "Escape") { e.preventDefault(); this._alignCancel(); return; }
    // docs/42 §9 fáze J2/J3: neither calibration sub-view has keyboard nudges
    // of its own (editor.ts's own `_calib`/`_homeCalib` flows never had any
    // either, clicks only) — bail before any of the geometry-session nudge/
    // undo/redo logic below, which would otherwise silently edit the
    // (hidden) gizmo draft while the user is looking at a calibration screen.
    if (this._floorplanMode === "calib" || this._floorplanMode === "home") return;
    const session = this._floorplanSession;
    if (!session) return;
    const target = e.target as HTMLElement | null;
    const inField = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === "z" || e.key === "Z")) {
      if (inField) return;
      e.preventDefault();
      this._floorGeoUndo();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && (e.key === "y" || e.key === "Y")) {
      if (inField) return;
      e.preventDefault();
      this._floorGeoRedo();
      return;
    }
    if (inField && e.key.startsWith("Arrow")) return;

    const mult = nudgeTierMultiplier(this._alignEffectiveNudgeTier(e));
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const d = session.draft;
    let next: SeatParams | null = null;
    switch (e.key) {
      case "ArrowUp": next = nudgeOffset(d, 0, -0.1 * mult, this._alignView.rot, ar); break;
      case "ArrowDown": next = nudgeOffset(d, 0, 0.1 * mult, this._alignView.rot, ar); break;
      case "ArrowLeft": next = nudgeOffset(d, -0.1 * mult, 0, this._alignView.rot, ar); break;
      case "ArrowRight": next = nudgeOffset(d, 0.1 * mult, 0, this._alignView.rot, ar); break;
      case "[": next = nudgeRotation(d, -0.5 * mult); break;
      case "]": next = nudgeRotation(d, 0.5 * mult); break;
      case ",": next = nudgeScale(d, -0.5 * mult); break;
      case ".": next = nudgeScale(d, 0.5 * mult); break;
      default: return;
    }
    e.preventDefault();
    const history = e.repeat ? session.history : [...session.history, d];
    this._floorplanSession = { ...session, draft: next, history, future: [] };
  }

  /** Background pan (view, not seat) — drag anywhere on the canvas OUTSIDE
   *  the seated layer/gizmo. Kept separate from the gizmo's own pointer
   *  tracking (`_alignGesture`) since it moves `_alignView`, never the
   *  draft. */
  private _alignViewDrag: { pointerId: number; x0: number; y0: number; panX0: number; panY0: number } | null = null;
  private _alignBgPointerDown(e: PointerEvent): void {
    if (this._alignGesture) return;
    this._alignRefocusOverlay();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this._alignViewDrag = {
      pointerId: e.pointerId, x0: e.clientX, y0: e.clientY,
      panX0: this._alignView.panX, panY0: this._alignView.panY,
    };
  }
  private _alignBgPointerMove(e: PointerEvent): void {
    const d = this._alignViewDrag;
    if (!d || d.pointerId !== e.pointerId) return;
    this._alignView = { ...this._alignView, panX: d.panX0 + (e.clientX - d.x0), panY: d.panY0 + (e.clientY - d.y0) };
  }
  private _alignBgPointerUp(e: PointerEvent): void {
    if (this._alignViewDrag?.pointerId === e.pointerId) this._alignViewDrag = null;
  }

  /** Wheel = zoom of the VIEW (docs/41 §5 bod 3), anchored on the cursor —
   *  the point under the pointer stays put as you zoom (field report
   *  2026-09-19: with a huge/offset seat, zooming in to inspect one edge or
   *  corner in detail — and reach its handles — used to always re-centre on
   *  the viewport middle, pulling the very spot you zoomed in on back out
   *  of view; this was flagged as a deferred "C2b gesture refinement" in
   *  this docstring from the start).
   *
   *  Standard "zoom to point" algebra: `_alignViewTransformCss` applies
   *  `translate(panX,panY) scale(zoom) rotate(rot)`, and CSS composes
   *  transform functions left-to-right as nested application of the
   *  RIGHTMOST first (`rotate` then `scale` then `translate`), so
   *  `translate` is the OUTERMOST step — a plain screen-space pixel offset,
   *  never itself scaled or rotated. That makes "keep screen point S fixed
   *  while zoom goes old→new" reduce to one line, independent of the
   *  current rotation: `pan' = pan + (S − centre) * (1 − zoomNew/zoomOld)`
   *  (`centre` = the scene's on-screen centre with the CURRENT, pre-change
   *  pan already applied, i.e. its live `getBoundingClientRect()` centre).
   *  Falls back to the old centre-anchored behaviour if the scene node
   *  isn't found (shouldn't happen — wheel only fires once it's mounted). */
  private _alignWheel(e: WheelEvent): void {
    e.preventDefault();
    const zoomOld = this._alignView.zoom;
    const k = Math.exp(-e.deltaY * 0.001);
    const zoom = Math.min(8, Math.max(0.25, zoomOld * k));
    const scene = this._alignHost?.shadowRoot?.querySelector(".align-scene") as HTMLElement | null;
    if (!scene || zoom === zoomOld) {
      this._alignView = { ...this._alignView, zoom };
      return;
    }
    const r = scene.getBoundingClientRect();
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const ratio = zoom / zoomOld;
    const panX = this._alignView.panX + (e.clientX - cx) * (1 - ratio);
    const panY = this._alignView.panY + (e.clientY - cy) * (1 - ratio);
    this._alignView = { ...this._alignView, zoom, panX, panY };
  }

  // ── Rooms mode (docs/42 §9 fáze I) ────────────────────────────────────────
  // Room rect create/move/resize/delete + area_id + the global border-width
  // sliders, sharing `_alignSession`'s vacuum/floorplan identity and
  // `_alignView`'s pan/zoom/rotate (docs/42 §4.1/§4.3 — one view, three
  // tools). Geometry is ALWAYS `rectdrag.ts`'s pure `moveRect`/`resizeRect`
  // (docs/14 rule 1 — the same functions `editor.ts`'s older Maps-tab room
  // editor already uses, not a second implementation), and every gesture's
  // coordinates come from `_alignPointToWrapPct` rather than raw client px,
  // since this canvas is transformed by the same shared view.

  /** Seeds a fresh Rooms-tool session from whatever is CURRENTLY effective
   *  for the Visual editor's vacuum/floorplan (`_alignSession`) — there is no
   *  separate entry point for Rooms (docs/42 §4.3); it opens lazily the
   *  first time this tab is switched to (`_setVeTool`, `_openAlign`). Only
   *  rectangle-mode rooms (`map_w`/`map_h` set) are editable here — a room
   *  with no size is drawn from `bbox_px` alone and has nothing for this
   *  tool's rect gestures to grab; it stays visible/editable only via the
   *  Config editor's Maps tab. `isNew` is decided against `resolveStaticRooms`
   *  on `_rawConfig` (the true pre-override, pre-integration-merge list) —
   *  a room_key absent there exists ONLY via the override layer (created by
   *  a previous Rooms-tool session, or this one), so it's the one case this
   *  tool is allowed to delete outright (see `RoomDraft.isNew`'s own doc
   *  comment for why a config-authored room's delete stays a Config editor
   *  action). Split vs merged mirrors `image_base`'s own precedent exactly
   *  (docs/42 §4.4): `map_mode: "merged"` -> card-level session (`vacuum`
   *  undefined), else per-vacuum (`vacuum` = this session's entity). */
  private _openRooms(): void {
    const session = this._alignSession;
    const vac = this._alignVac();
    if (!session || !vac) return;
    const merged = this._config.map_mode === "merged";
    // Same call shape as `_staticRoomsFor` — `resolveStaticRooms`'s param
    // types are structural/unexported, so no cast is needed here either;
    // `_rawConfig` (falling back to `_config`) is what makes this the TRUE
    // pre-override list, unlike `_staticRoomsFor` itself which always reads
    // the already-merged `_config`.
    const staticRooms = resolveStaticRooms(this._rawConfig ?? this._config, vac) as RoomConfig[];
    const staticKeys = new Set(staticRooms.filter((r) => r.key).map((r) => r.key));
    const rooms: Record<string, RoomDraft> = {};
    for (const r of this._roomsFor(vac)) {
      if (r.map_x == null || r.map_y == null || r.map_w == null || r.map_h == null) continue;
      rooms[r.key] = {
        x: r.map_x, y: r.map_y, w: r.map_w, h: r.map_h,
        areaId: r.area_id ?? null,
        isNew: !staticKeys.has(r.key),
      };
    }
    const style = effectiveRoomStyle(this._config);
    this._roomsSession = {
      floorplan: session.floorplan,
      floorplanKey: session.floorplanKey,
      vacuum: merged ? undefined : vac.entity,
      rooms, start: { ...rooms },
      selected: null,
      history: [], future: [],
      styleStart: { ...style }, styleDraft: { ...style },
      drawingNew: false,
    };
    this._roomsGesture = null;
    this._roomsDrawGesture = null;
    this._roomsDeleteConfirm = null;
  }

  private _roomsHasUnsavedChanges(): boolean {
    const s = this._roomsSession;
    if (!s) return false;
    if (JSON.stringify(s.rooms) !== JSON.stringify(s.start)) return true;
    return JSON.stringify(s.styleDraft) !== JSON.stringify(s.styleStart);
  }

  private _roomsSelect(key: string | null): void {
    const s = this._roomsSession;
    if (s) this._roomsSession = { ...s, selected: key };
  }

  /** Mirrors `_alignPushHistory` — snapshots the WHOLE `rooms` record onto
   *  the undo stack once per user-initiated change (a gesture, a create, a
   *  delete, a rename), never per intermediate pointermove. Style (the
   *  border-width sliders) deliberately has NO undo/redo, same precedent as
   *  `AlignSession.appearanceDraft` — see `RoomsEditSession.styleDraft`. */
  private _roomsPushHistory(rooms: Record<string, RoomDraft>): void {
    const s = this._roomsSession;
    if (!s) return;
    this._roomsSession = { ...s, history: [...s.history, rooms], future: [] };
  }

  private _roomsUndo(): void {
    const s = this._roomsSession;
    if (!s || !s.history.length) return;
    const prev = s.history[s.history.length - 1];
    this._roomsSession = {
      ...s, rooms: prev,
      history: s.history.slice(0, -1),
      future: [s.rooms, ...s.future],
    };
  }

  private _roomsRedo(): void {
    const s = this._roomsSession;
    if (!s || !s.future.length) return;
    const next = s.future[0];
    this._roomsSession = {
      ...s, rooms: next,
      history: [...s.history, s.rooms],
      future: s.future.slice(1),
    };
  }

  private _roomsReset(): void {
    const s = this._roomsSession;
    if (!s) return;
    this._roomsSession = {
      ...s, rooms: { ...s.start },
      history: [...s.history, s.rooms], future: [],
      // Style has no undo/redo (see doc comment above) — Reset just snaps it
      // straight back, same as Appearance's own Reset in the Seat tool.
      styleDraft: { ...s.styleStart },
    };
  }

  private _roomsSetAreaId(key: string, value: string): void {
    const s = this._roomsSession;
    const d = s?.rooms[key];
    if (!s || !d) return;
    const areaId = value === "" ? null : value;
    if (d.areaId === areaId) return;
    this._roomsSession = {
      ...s, rooms: { ...s.rooms, [key]: { ...d, areaId } },
      history: [...s.history, s.rooms], future: [],
    };
  }

  /** docs/44 F7: exact geometry for the selected room from the side panel —
   *  one undoable step per committed value, same as a drag. Centre stays in
   *  0–100 %, size at least 1 %. */
  private _roomsSetGeom(key: string, field: "x" | "y" | "w" | "h", raw: string): void {
    const s = this._roomsSession;
    const d = s?.rooms[key];
    const n = parseFloat(raw);
    if (!s || !d || !Number.isFinite(n)) return;
    const v = field === "w" || field === "h" ? Math.min(100, Math.max(1, n)) : Math.min(100, Math.max(0, n));
    if (d[field] === v) return;
    this._roomsSession = {
      ...s, rooms: { ...s.rooms, [key]: { ...d, [field]: v } },
      history: [...s.history, s.rooms], future: [],
    };
  }

  /** Display name for a Rooms-tool key (the config room's name when it has
   *  one) — labels on the canvas and the side panel's title. */
  private _roomDisplayName(key: string): string {
    const all = [...(this._config.rooms ?? []), ...this._config.vacuums.flatMap((v) => v.rooms ?? [])];
    return all.find((r) => r.key === key)?.name || key;
  }

  private _roomsSetStyle(field: "border_normal" | "border_selected", raw: string): void {
    const s = this._roomsSession;
    if (!s) return;
    const n = parseFloat(raw);
    if (!Number.isFinite(n) || n < 0 || n > 12) return;
    if (s.styleDraft[field] === n) return;
    this._roomsSession = { ...s, styleDraft: { ...s.styleDraft, [field]: n } };
  }

  /** Toolbar "Add room" toggle — arms/disarms draw mode; the next
   *  click-drag on empty canvas (`_roomsCanvasPointerDown/Move/Up`) defines
   *  the new rect, or Escape/re-clicking the button cancels it. */
  private _roomsArmDraw(): void {
    const s = this._roomsSession;
    if (!s) return;
    this._roomsSession = { ...s, drawingNew: !s.drawingNew };
    this._roomsDrawGesture = null;
  }

  private _roomsGenerateKey(s: RoomsEditSession): string {
    let n = 1;
    while (s.rooms["new_room_" + n]) n++;
    return "new_room_" + n;
  }

  /** Starts a move/resize gesture on an EXISTING room rect — mirrors
   *  `_alignStartGesture`'s "snapshot history once, then track the gesture
   *  in a separate plain field" split. `orig` freezes the rect's state at
   *  gesture start (`rectdrag.ts`'s own frozen-`orig` contract — deltas are
   *  always taken against this, never a previous intermediate result). */
  private _roomsStartGesture(e: PointerEvent, key: string, mode: "move" | "resize", corner?: Corner): void {
    const s = this._roomsSession;
    const d = s?.rooms[key];
    if (!s || !d) return;
    this._alignRefocusOverlay();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    this._roomsPushHistory(s.rooms);
    this._roomsSession = { ...this._roomsSession!, selected: key };
    this._roomsGesture = { key, mode, corner, orig: { x: d.x, y: d.y, w: d.w, h: d.h }, startPt: pt };
  }

  private _roomsGestureMove(e: PointerEvent): void {
    const s = this._roomsSession, g = this._roomsGesture;
    if (!s || !g) return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    const dx = pt.x - g.startPt.x, dy = pt.y - g.startPt.y;
    const d = s.rooms[g.key];
    if (!d) return;
    let patch: Partial<RoomDraft>;
    if (g.mode === "move") {
      const r = moveRect(g.orig, dx, dy);
      patch = { x: r.map_x, y: r.map_y };
    } else {
      const r = resizeRect(g.orig, g.corner!, dx, dy);
      patch = { x: r.map_x, y: r.map_y, w: r.map_w, h: r.map_h };
    }
    this._roomsSession = { ...s, rooms: { ...s.rooms, [g.key]: { ...d, ...patch } } };
  }

  private _roomsGestureEnd(): void {
    this._roomsGesture = null;
  }

  /** Canvas-level pointer handlers: fall back to the shared view's own
   *  background pan (`_alignBgPointerDown/Move/Up`) unless `drawingNew` is
   *  armed, in which case they instead track the "draw a new room"
   *  corner-to-corner drag and finalize it into a brand-new `isNew` room on
   *  pointerup. Kept separate from `_roomsStartGesture` (that one always
   *  drags an EXISTING rect by its centre/corner handle; this one has no
   *  rect at all until the drag ends). */
  private _roomsCanvasPointerDown(e: PointerEvent): void {
    const s = this._roomsSession;
    if (!s?.drawingNew) { this._alignBgPointerDown(e); return; }
    if (this._roomsGesture) return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    this._alignRefocusOverlay();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
    this._roomsDrawGesture = { startPt: pt, curPt: pt };
  }
  private _roomsCanvasPointerMove(e: PointerEvent): void {
    if (this._roomsDrawGesture) {
      const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
      if (pt) this._roomsDrawGesture = { ...this._roomsDrawGesture, curPt: pt };
      return;
    }
    this._alignBgPointerMove(e);
  }
  private _roomsCanvasPointerUp(e: PointerEvent): void {
    const g = this._roomsDrawGesture;
    const s = this._roomsSession;
    if (!g || !s) { this._alignBgPointerUp(e); return; }
    this._roomsDrawGesture = null;
    const a = g.startPt, b = g.curPt ?? g.startPt;
    const x = round1(clampPct((a.x + b.x) / 2));
    const y = round1(clampPct((a.y + b.y) / 2));
    const w = round1(Math.min(100, Math.max(2, Math.abs(b.x - a.x))));
    const h = round1(Math.min(100, Math.max(2, Math.abs(b.y - a.y))));
    const key = this._roomsGenerateKey(s);
    const draft: RoomDraft = { x, y, w, h, areaId: null, isNew: true };
    this._roomsSession = {
      ...s, drawingNew: false, selected: key,
      rooms: { ...s.rooms, [key]: draft },
      history: [...s.history, s.rooms], future: [],
    };
  }

  /** Renames an `isNew` room's key (its only "name" — a synthesized room has
   *  no `name` field of its own, see `mergeRoomOverrides`'s doc comment).
   *  Slugified the same way a room_key is expected to look; a collision or
   *  an empty result is silently ignored, same NaN-guard posture
   *  `_alignSetField` already uses for a bad numeric commit. A config-
   *  authored room's key is fixed here (rename needs a YAML write). */
  private _roomsRenameKey(oldKey: string, newKeyRaw: string): void {
    const s = this._roomsSession;
    const d = s?.rooms[oldKey];
    if (!s || !d || !d.isNew) return;
    const newKey = newKeyRaw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (!newKey || newKey === oldKey || s.rooms[newKey]) return;
    const next = { ...s.rooms };
    delete next[oldKey];
    next[newKey] = d;
    this._roomsSession = {
      ...s, rooms: next, selected: newKey,
      history: [...s.history, s.rooms], future: [],
    };
  }

  /** Delete is gated on `isNew` both here and by the confirmation panel
   *  itself only ever being reachable from a delete button that's gated the
   *  same way (docs/42 §3.3/§8 bod 5 — see `RoomDraft.isNew`). In-overlay
   *  confirmation, not `window.confirm` (same precedent as
   *  `_alignCancelConfirm`). */
  private _roomsRequestDelete(key: string): void {
    const d = this._roomsSession?.rooms[key];
    if (!d?.isNew) return;
    this._roomsDeleteConfirm = key;
  }
  private _roomsConfirmDelete(): void {
    const s = this._roomsSession;
    const key = this._roomsDeleteConfirm;
    this._roomsDeleteConfirm = null;
    if (!s || !key || !s.rooms[key]) return;
    const next = { ...s.rooms };
    delete next[key];
    this._roomsSession = {
      ...s, rooms: next,
      selected: s.selected === key ? null : s.selected,
      history: [...s.history, s.rooms], future: [],
    };
  }
  private _roomsDismissDelete(): void {
    this._roomsDeleteConfirm = null;
  }

  private async _roomsCopyYaml(): Promise<void> {
    const session = this._roomsSession;
    if (!session) return;
    const yaml = roomsSessionToYaml(session.rooms, session.styleDraft);
    try {
      await navigator.clipboard.writeText(yaml);
      this._roomsCopiedFlash = true;
      setTimeout(() => { this._roomsCopiedFlash = false; }, 1500);
    } catch (err) {
      console.warn("[anyvac-card] Rooms: clipboard write failed", err);
    }
  }

  /** docs/42 §4.4 (fáze K/I addendum) "no sentinel, resend to keep": Save
   *  always sends the FULL current state of every OTHER field sharing this
   *  session's override branch alongside the `rooms` diff, or an omitted key
   *  would be silently cleared by `AnyVacCoordinator.set_floorplan_seat`'s
   *  own contract (see that method's docstring) — split mode resends
   *  map+appearance (the exact payload `_alignSave` itself sends, since this
   *  is the OTHER tool touching that SAME per-vacuum override record);
   *  merged mode resends the raw `image_base` override and the full
   *  `room_style` draft. `rooms` itself is the one exception: it's a
   *  PER-KEY merge (docs/42 §4.4), so only keys that actually changed need
   *  to be sent (a dict to set/replace that room, `null` to clear a deleted
   *  one) — but per-key means per-key REPLACE, not per-field merge
   *  (`_merge_room_overrides`), so any changed room sends all four geometry
   *  fields plus `area_id`, never a partial patch. */
  private async _roomsSave(): Promise<void> {
    const session = this._roomsSession;
    if (!session || !this._alignServiceAvailable()) return;
    const roomsPayload: Record<string, unknown> = {};
    for (const key of Object.keys(session.rooms)) {
      const d = session.rooms[key];
      const before = session.start[key];
      if (!before || before.x !== d.x || before.y !== d.y || before.w !== d.w
        || before.h !== d.h || before.areaId !== d.areaId) {
        roomsPayload[key] = { map_x: d.x, map_y: d.y, map_w: d.w, map_h: d.h, area_id: d.areaId };
      }
    }
    for (const key of Object.keys(session.start)) {
      if (!(key in session.rooms)) roomsPayload[key] = null;
    }
    try {
      if (session.vacuum) {
        const vac = this._config.vacuums.find((v) => v.entity === session.vacuum);
        if (!vac) return;
        const s = this._effectiveSeat(vac);
        const map: Record<string, number> = {
          rotation: Math.round(s.rotation * 100) / 100, scale: Math.round(s.scale * 100) / 100,
          offset_x: Math.round(s.offset_x * 100) / 100, offset_y: Math.round(s.offset_y * 100) / 100,
        };
        if (s.scaleY != null) map.scale_y = Math.round(s.scaleY * 100) / 100;
        const appearance = effectiveAppearance(vac);
        await this.hass.callService("anyvac", "set_floorplan_seat", {
          floorplan: session.floorplanKey, vacuum: session.vacuum,
          map, appearance, rooms: roomsPayload,
        });
      } else {
        const raw = this._floorplanSeatsRaw();
        const entry = raw?.[session.floorplanKey];
        await this.hass.callService("anyvac", "set_floorplan_seat", {
          floorplan: session.floorplanKey,
          rooms: roomsPayload,
          image_base: entry?.image_base ?? null,
          room_style: { ...session.styleDraft },
        });
      }
      this._roomsSession = {
        ...session, start: { ...session.rooms },
        styleStart: { ...session.styleDraft }, history: [], future: [],
      };
    } catch (err) {
      // Left open on failure, same as `_alignSave` — the draft isn't lost.
      console.warn("[anyvac-card] Rooms: set_floorplan_seat call failed", err);
    }
  }

  // ── Furniture tool (docs/51 §1.3) ──────────────────────────────────────────
  //
  // Same editing lifecycle as the Rooms tool (draft, undo/redo, Reset, Copy
  // YAML, Save through `anyvac.set_floorplan_seat`), on the card-level
  // floorplan only (merged mode — same scope boundary as the Floorplan tool,
  // `_floorplanCardImageBase`). Pieces are stored in `image_base.furniture`;
  // the override contract already treats `image_base` as an opaque record,
  // so no backend change is needed for Save. All geometry is `furniture.ts`.

  private _furnAr(): number {
    return this._mapAR > 0.1 ? this._mapAR : 3.636;
  }

  /** Live `image_base.furniture` of the card-level floorplan, or undefined
   *  when there is none. Every OTHER tool that resends `image_base` merges
   *  this in at send time (`_withLiveFurniture`) instead of the copy it
   *  captured when its own session opened — otherwise saving the floorplan
   *  geometry after saving furniture would silently restore stale pieces. */
  private _liveFurniture(): FurnitureItem[] | undefined {
    const f = this._floorplanCardImageBase()?.furniture;
    return f === undefined ? undefined : normalizeFurniture(f);
  }

  private _withLiveFurniture(rest: Record<string, unknown>, newCrop?: unknown): Record<string, unknown> {
    const { furniture: _f, ...r } = rest;
    let live = this._liveFurniture();
    if (live === undefined) return r;
    if (newCrop) {
      const oldCrop = this._floorplanCardImageBase()?.crop_box;
      live = remapFurnitureCrop(live, oldCrop as never, newCrop as never);
    }
    return { ...r, furniture: live };
  }

  private _openFurniture(): void {
    if (this._furnSession) return;
    const ib = this._floorplanCardImageBase();
    const src = this._alignSession?.floorplan;
    const floorplanKey = this._alignSession?.floorplanKey;
    if (!ib || !src || !floorplanKey) return;
    const items = normalizeFurniture(ib.furniture);
    this._furnSession = {
      floorplan: src, floorplanKey, items, start: items,
      selected: null, history: [], future: [],
    };
    this._furnGesture = null;
    this._furnSaveError = "";
    if (this._furnAssets === null && !this._furnAssetsBusy) void this._furnLoadAssets();
    void this._furnLoadScale();
  }

  /** Asks the integration how many mm one floorplan unit is — from the
   *  floorplan's crop box (cut from a vacuum map or a home frame) or its
   *  home-frame calibration. The card only multiplies by the answer; the
   *  geometry stays in the backend (docs/14 §1). */
  private async _furnLoadScale(): Promise<void> {
    this._furnScale = null;
    const ib = this._floorplanCardImageBase();
    if (!ib || !(this.hass?.services as any)?.["anyvac"]?.["floorplan_scale"]) return;
    const data: Record<string, unknown> = {};
    if (ib.crop_box) data.crop_box = ib.crop_box;
    if (ib.home_anchors?.length) {
      data.home_anchors = ib.home_anchors;
      data.aspect = this._furnAr();
      if (ib.home_anchors_frame_id) data.home_anchors_frame_id = ib.home_anchors_frame_id;
    }
    if (!data.crop_box && !data.home_anchors) return;
    try {
      const res = (await (this.hass as any).callService("anyvac", "floorplan_scale", data, undefined, false, true)) as
        { response?: { mm_per_unit?: number | null } } | undefined;
      const v = res?.response?.mm_per_unit;
      this._furnScale = typeof v === "number" && v > 0 ? v : null;
    } catch (err) {
      console.warn("[anyvac-card] Furniture: floorplan_scale failed", err);
    }
  }

  /** Size of a piece in centimetres (`axis` w = across its width, h = its length). */
  private _furnCm(it: FurnitureItem, axis: "w" | "h"): number | null {
    if (!this._furnScale) return null;
    const unit = axis === "w" ? it.w : it.h / this._furnAr();
    return Math.round((unit * this._furnScale) / 10);
  }

  private _furnSetCm(id: string, axis: "w" | "h", raw: string): void {
    const n = parseFloat(raw);
    if (!this._furnScale || !Number.isFinite(n) || n <= 0) return;
    const unit = (n * 10) / this._furnScale;
    const ar = this._furnAr();
    this._furnUpdate(id, (it) => ({ ...it, [axis]: Math.round((axis === "w" ? unit : unit * ar) * 100) / 100 }));
  }

  /** docs/51 §1.4 — upload an image into the furniture folder through the
   *  integration, then add it as a piece. */
  private async _furnUpload(file: File | undefined): Promise<void> {
    if (!file) return;
    this._furnUploadBusy = true;
    this._furnAssetsError = "";
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result ?? ""));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      const res = (await (this.hass as any).callService(
        "anyvac", "upload_asset", { name: file.name, data: dataUrl }, undefined, false, true,
      )) as { response?: { url?: string; width?: number | null; height?: number | null } } | undefined;
      const a = res?.response;
      if (!a?.url) throw new Error("no url in response");
      await this._furnLoadAssets();
      await this._furnAdd(a.url, a.width, a.height);
    } catch (err) {
      this._furnAssetsError = "Upload failed — " + ((err as { message?: string })?.message ?? "see the log") + ".";
      console.warn("[anyvac-card] Furniture: upload_asset failed", err);
    } finally {
      this._furnUploadBusy = false;
    }
  }

  private _furnHasUnsavedChanges(): boolean {
    const s = this._furnSession;
    return !!s && JSON.stringify(s.items) !== JSON.stringify(s.start);
  }

  /** One user-initiated change: snapshot the current list onto the undo
   *  stack, then apply `items` (never per pointermove — gestures push once
   *  when they start). */
  private _furnCommit(items: FurnitureItem[], selected?: string | null): void {
    const s = this._furnSession;
    if (!s) return;
    this._furnSession = {
      ...s, items, history: [...s.history, s.items], future: [],
      selected: selected === undefined ? s.selected : selected,
    };
  }

  private _furnUndo(): void {
    const s = this._furnSession;
    if (!s?.history.length) return;
    const prev = s.history[s.history.length - 1];
    this._furnSession = {
      ...s, items: prev, history: s.history.slice(0, -1), future: [s.items, ...s.future],
      selected: prev.some((i) => i.id === s.selected) ? s.selected : null,
    };
  }

  private _furnRedo(): void {
    const s = this._furnSession;
    if (!s?.future.length) return;
    const next = s.future[0];
    this._furnSession = {
      ...s, items: next, history: [...s.history, s.items], future: s.future.slice(1),
      selected: next.some((i) => i.id === s.selected) ? s.selected : null,
    };
  }

  private _furnReset(): void {
    const s = this._furnSession;
    if (!s || JSON.stringify(s.items) === JSON.stringify(s.start)) return;
    this._furnCommit(s.start, s.start.some((i) => i.id === s.selected) ? s.selected : null);
  }

  private _furnSelect(id: string | null): void {
    const s = this._furnSession;
    if (s && s.selected !== id) this._furnSession = { ...s, selected: id };
  }

  /** Adds a piece in the middle of the floorplan, 15 % of its width wide,
   *  keeping the file's own aspect ratio. Size comes from `list_assets`
   *  when known, otherwise from loading the image once. */
  private async _furnAdd(url: string, nw?: number | null, nh?: number | null): Promise<void> {
    const s = this._furnSession;
    if (!s || !url) return;
    if (!(nw && nh)) {
      const dims = await new Promise<{ w: number; h: number } | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null);
        img.onerror = () => resolve(null);
        img.src = url;
      });
      nw = dims?.w ?? null;
      nh = dims?.h ?? null;
    }
    const cur = this._furnSession;
    if (!cur) return;
    const item = newFurnitureItem(url, this._furnAr(), cur.items, { nw, nh });
    this._furnCommit([...cur.items, item], item.id);
  }

  private _furnAddFromUrl(): void {
    const url = this._furnUrlDraft.trim();
    if (!url) return;
    this._furnUrlDraft = "";
    void this._furnAdd(url);
  }

  private _furnDelete(id: string): void {
    const s = this._furnSession;
    if (!s) return;
    this._furnCommit(s.items.filter((i) => i.id !== id), s.selected === id ? null : s.selected);
  }

  private _furnDuplicate(id: string): void {
    const s = this._furnSession;
    const it = s?.items.find((i) => i.id === id);
    if (!s || !it) return;
    const copy = newFurnitureItem(it.src, this._furnAr(), s.items, {});
    const dup: FurnitureItem = { ...it, id: copy.id, x: Math.round((it.x + 3) * 100) / 100, y: Math.round((it.y + 3) * 100) / 100 };
    this._furnCommit([...s.items, dup], dup.id);
  }

  /** Draw order: later pieces are drawn on top. */
  private _furnReorder(id: string, dir: -1 | 1): void {
    const s = this._furnSession;
    if (!s) return;
    const i = s.items.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= s.items.length) return;
    const items = [...s.items];
    [items[i], items[j]] = [items[j], items[i]];
    this._furnCommit(items);
  }

  private _furnUpdate(id: string, patch: (it: FurnitureItem) => FurnitureItem): void {
    const s = this._furnSession;
    if (!s) return;
    const items = s.items.map((it) => (it.id === id ? patch(it) : it));
    if (JSON.stringify(items) !== JSON.stringify(s.items)) this._furnCommit(items);
  }

  private _furnSetField(id: string, field: "x" | "y" | "w" | "h" | "rot" | "opacity", raw: string): void {
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    this._furnUpdate(id, (it) => {
      const next = { ...it };
      if (field === "w" || field === "h") next[field] = Math.max(0.1, Math.round(n * 100) / 100);
      else if (field === "opacity") {
        const o = Math.min(100, Math.max(0, n)) / 100;
        if (o >= 1) delete next.opacity; else next.opacity = Math.round(o * 100) / 100;
      } else if (field === "rot") {
        const r = Math.round((((n % 360) + 540) % 360 - 180) * 100) / 100;
        if (r) next.rot = r; else delete next.rot;
      } else next[field] = Math.round(n * 100) / 100;
      return next;
    });
  }

  private _furnToggleFlip(id: string): void {
    this._furnUpdate(id, (it) => {
      const next = { ...it };
      if (it.flip) delete next.flip; else next.flip = true;
      return next;
    });
  }

  /** Pointer -> floorplan unit space through the furniture SVG's own screen
   *  matrix, which already folds in the view pan/zoom/rotation, the scene
   *  box, `image_base`'s transform and the `meet` letterbox — no second copy
   *  of any of those here. */
  private _furnClientToUnit(clientX: number, clientY: number): [number, number] | null {
    const el = this._alignHost?.shadowRoot?.querySelector(".furn-svg") as SVGSVGElement | null;
    const m = el?.getScreenCTM();
    if (!el || !m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  }

  private _furnStartGesture(e: PointerEvent, id: string, kind: "move" | "resize" | "rotate", corner?: FurnitureCorner): void {
    const s = this._furnSession;
    const it = s?.items.find((i) => i.id === id);
    if (!s || !it || e.button > 0) return;
    e.stopPropagation();
    e.preventDefault();
    this._alignRefocusOverlay();
    const pt = this._furnClientToUnit(e.clientX, e.clientY);
    if (!pt) return;
    const group = (e.currentTarget as Element).closest(".furn-item") ?? (e.currentTarget as Element);
    try { (group as Element).setPointerCapture(e.pointerId); } catch { /* detached */ }
    const startBox = toUnit(it, this._furnAr());
    this._furnSession = { ...s, selected: id, history: [...s.history, s.items], future: [] };
    this._furnGesture = { pointerId: e.pointerId, kind, id, corner, startBox, startPt: pt, moved: false };
  }

  private _furnGestureMove(e: PointerEvent): void {
    const g = this._furnGesture;
    const s = this._furnSession;
    if (!g || !s || g.pointerId !== e.pointerId) return;
    const p = this._furnClientToUnit(e.clientX, e.clientY);
    if (!p) return;
    let b: UnitBox;
    if (g.kind === "move") b = moveBox(g.startBox, p[0] - g.startPt[0], p[1] - g.startPt[1]);
    else if (g.kind === "resize" && g.corner) b = resizeBoxCorner(g.startBox, g.corner, p, !e.shiftKey);
    else b = rotateBoxTo(g.startBox, p, !e.altKey);
    const ar = this._furnAr();
    g.moved = true;
    this._furnSession = { ...s, items: s.items.map((it) => (it.id === g.id ? fromUnit(it, b, ar) : it)) };
  }

  private _furnGestureEnd(e: PointerEvent): void {
    const g = this._furnGesture;
    if (!g || g.pointerId !== e.pointerId) return;
    this._furnGesture = null;
    const s = this._furnSession;
    // A plain click (no movement) only selects — drop the history entry the
    // gesture pushed when it started, so undo doesn't need an extra press.
    if (s && !g.moved) this._furnSession = { ...s, history: s.history.slice(0, -1) };
  }

  private _furnCanvasPointerDown(e: PointerEvent): void {
    this._furnSelect(null);
    this._alignBgPointerDown(e);
  }

  private _furnKeyDown(e: KeyboardEvent): void {
    const s = this._furnSession;
    const target = e.target as HTMLElement | null;
    const inField = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
    if (e.key === "Escape") { e.preventDefault(); this._alignCancel(); return; }
    if (!s || inField) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && (e.key === "z" || e.key === "Z")) { e.preventDefault(); this._furnUndo(); return; }
    if (mod && (e.key === "y" || e.key === "Y" || (e.shiftKey && (e.key === "z" || e.key === "Z")))) {
      e.preventDefault(); this._furnRedo(); return;
    }
    const id = s.selected;
    if (!id) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); this._furnDelete(id); return; }
    const step = 0.5 * nudgeTierMultiplier(this._alignEffectiveNudgeTier(e));
    const ar = this._furnAr();
    let du = 0, dv = 0, drot = 0;
    if (e.key === "ArrowLeft") du = -step;
    else if (e.key === "ArrowRight") du = step;
    else if (e.key === "ArrowUp") dv = -step;
    else if (e.key === "ArrowDown") dv = step;
    else if (e.key === "[") drot = -Math.max(1, step * 2);
    else if (e.key === "]") drot = Math.max(1, step * 2);
    else return;
    e.preventDefault();
    this._furnUpdate(id, (it) => {
      const b = toUnit(it, ar);
      return fromUnit(it, { ...moveBox(b, du, dv), rot: b.rot + drot }, ar);
    });
  }

  private async _furnLoadAssets(): Promise<void> {
    if (!(this.hass?.services as any)?.["anyvac"]?.["list_assets"]) {
      this._furnAssets = null;
      this._furnAssetsError = "Update the AnyVac integration to 1.55.0 to list your files — or paste a /local/ URL below.";
      return;
    }
    this._furnAssetsBusy = true;
    this._furnAssetsError = "";
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "list_assets", { kind: "furniture" }, undefined, false, true,
      )) as { response?: { assets?: Array<{ name: string; url: string; width: number | null; height: number | null }> } } | undefined;
      this._furnAssets = res?.response?.assets ?? [];
    } catch (err) {
      this._furnAssets = null;
      this._furnAssetsError = "Couldn't list the furniture folder (administrators only) — you can still paste a /local/ URL below.";
      console.warn("[anyvac-card] Furniture: list_assets failed", err);
    } finally {
      this._furnAssetsBusy = false;
    }
  }

  private async _furnSave(): Promise<void> {
    const s = this._furnSession;
    const ib = this._floorplanCardImageBase();
    if (!s || !ib || !this._alignServiceAvailable()) return;
    const entry = this._floorplanSeatsRaw()?.[s.floorplanKey];
    // Whole `image_base` record, same "no sentinel" contract every other
    // card-level Save follows. An empty list is sent as `[]`, not omitted:
    // the override is spread over the YAML `image_base`, so omitting the key
    // could not clear pieces that came from YAML.
    const image_base: Record<string, unknown> = { ...ib, src: s.floorplan, furniture: s.items.map((it) => ({ ...it })) };
    const payload: Record<string, unknown> = { floorplan: s.floorplanKey, image_base };
    if (entry?.room_style) payload.room_style = entry.room_style;
    this._furnSaveError = "";
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      this._furnSession = { ...s, start: s.items, history: [], future: [] };
    } catch (err) {
      this._furnSaveError = "Save failed — your changes are still here, try again.";
      console.warn("[anyvac-card] Furniture: set_floorplan_seat call failed", err);
    }
  }

  private async _furnCopyYaml(): Promise<void> {
    const s = this._furnSession;
    if (!s) return;
    try {
      await navigator.clipboard.writeText(furnitureToYaml(s.items));
      this._furnCopiedFlash = true;
      setTimeout(() => { this._furnCopiedFlash = false; }, 1200);
    } catch (err) {
      console.warn("[anyvac-card] Furniture: clipboard write failed", err);
    }
  }

  private _renderFurnitureTool(session: AlignSession, vac: VacuumConfig) {
    const fs = this._furnSession;
    const ib = this._floorplanCardImageBase();
    if (!fs || !ib) {
      return this._renderVePlaceholder(
        this._config.map_mode !== "merged"
          ? "Furniture is only available for a shared (merged-mode) floorplan."
          : "No card-level floorplan image to place furniture on — set one from the Config editor's Global tab → Floorplan section first.",
      );
    }
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const ar = this._furnAr();
    // Constant on-screen handle size whatever the view zoom.
    const unitPx = Math.max(0.01, (wrapW / 100) * (this._alignView.zoom || 1));
    const hr = 7 / unitPx;
    const sel = fs.items.find((i) => i.id === fs.selected) ?? null;
    const rooms = this._roomsFor(vac).filter((r) => r.map_x != null && r.map_y != null && r.map_w != null && r.map_h != null);
    const assets = this._furnAssets;
    const fileName = (src: string) => decodeURIComponent(src.split("?")[0].split("/").pop() ?? src);
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._furnCanvasPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._alignBgPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._alignBgPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._alignBgPointerUp(e)}>
            <div class="align-scene" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              <img class="align-floorplan-img" src=${ib.src} alt="Floorplan"
                @load=${this._onFloorplanLoad}
                style=${styleMap({ transform: this._floorplanImgTransform(ib) })} />
              ${this._furnShowReach
                ? this._config.vacuums.map((v) => this._renderReachImg(v, this._effectiveSeat(v), wrapW, wrapH, "furn-reach-img"))
                : nothing}
              ${rooms.map((r) => html`
                <div class="rooms-rect furn-room-ref" style=${styleMap({
                  left: r.map_x + "%", top: r.map_y + "%", width: r.map_w + "%", height: r.map_h + "%",
                })}><span class="rooms-rect-label">${r.name ?? r.key}</span></div>`)}
              <div class="furniture-layer furniture-layer--edit" style=${styleMap({ transform: this._floorplanImgTransform(ib) })}>
                <svg class="furn-svg" viewBox="0 0 100 ${100 / ar}" preserveAspectRatio="xMidYMid meet">
                  ${fs.items.map((it) => {
                    const b = toUnit(it, ar);
                    const isSel = it.id === fs.selected;
                    const overlay = svg`
                      <rect class="furn-hit" x=${-b.w / 2} y=${-b.h / 2} width=${b.w} height=${b.h}
                        @pointerdown=${(e: PointerEvent) => this._furnStartGesture(e, it.id, "move")}></rect>
                      ${isSel ? svg`
                        <rect class="furn-outline" x=${-b.w / 2} y=${-b.h / 2} width=${b.w} height=${b.h}></rect>
                        <line class="furn-rot-line" x1="0" y1=${-b.h / 2} x2="0" y2=${-b.h / 2 - hr * 4}></line>
                        <circle class="furn-handle furn-handle--rot" cx="0" cy=${-b.h / 2 - hr * 4} r=${hr}
                          @pointerdown=${(e: PointerEvent) => this._furnStartGesture(e, it.id, "rotate")}></circle>
                        ${(["nw", "ne", "sw", "se"] as const).map((c) => {
                          const [sx, sy] = cornerSign(c);
                          return svg`<circle class="furn-handle furn-handle--${c}" cx=${(sx * b.w) / 2} cy=${(sy * b.h) / 2} r=${hr}
                            @pointerdown=${(e: PointerEvent) => this._furnStartGesture(e, it.id, "resize", c)}></circle>`;
                        })}
                      ` : nothing}`;
                    return svg`<g class="furn-edit-item ${isSel ? "furn-edit-item--sel" : ""}"
                      @pointermove=${(e: PointerEvent) => this._furnGestureMove(e)}
                      @pointerup=${(e: PointerEvent) => this._furnGestureEnd(e)}
                      @pointercancel=${(e: PointerEvent) => this._furnGestureEnd(e)}>
                      ${this._furnitureImage(it, b, overlay)}
                    </g>`;
                  })}
                </svg>
              </div>
            </div>
          </div>
          <div class="align-side-panel">
            <div class="section-title">Add furniture</div>
            <div class="rooms-side-note">Put .webp/.png files into <code>config/www/anyvac/furniture/</code>, then pick one here.</div>
            ${this._furnAssetsBusy ? html`<div class="rooms-side-note">Loading…</div>` : nothing}
            ${this._furnAssetsError ? html`<div class="rooms-side-note">${this._furnAssetsError}</div>` : nothing}
            ${assets && !assets.length ? html`<div class="rooms-side-note">The folder is empty.</div>` : nothing}
            ${assets?.length ? html`
              <div class="furn-assets">
                ${assets.map((a) => html`
                  <button class="furn-asset" title=${"Add " + a.name}
                    @click=${() => this._furnAdd(a.url, a.width, a.height)}>
                    <img src=${a.url} alt="" loading="lazy" /><span>${a.name}</span>
                  </button>`)}
              </div>` : nothing}
            ${(this.hass?.services as any)?.["anyvac"]?.["upload_asset"] ? html`
              <label class="align-btn furn-upload" title="Upload an image into config/www/anyvac/furniture/ and add it">
                <ha-icon icon=${this._furnUploadBusy ? "mdi:loading" : "mdi:upload"}></ha-icon>
                <span>${this._furnUploadBusy ? "Uploading…" : "Upload image…"}</span>
                <input type="file" class="furn-file-input" accept=".webp,.png,.svg,.jpg,.jpeg,image/webp,image/png,image/svg+xml,image/jpeg"
                  ?disabled=${this._furnUploadBusy}
                  @change=${(e: Event) => { const inp = e.target as HTMLInputElement; void this._furnUpload(inp.files?.[0]); inp.value = ""; }} />
              </label>` : nothing}
            <div class="furn-url-row">
              <input type="text" class="align-color-text" placeholder="/local/anyvac/furniture/sofa.webp"
                .value=${this._furnUrlDraft}
                @input=${(e: Event) => { this._furnUrlDraft = (e.target as HTMLInputElement).value; }}
                @keydown=${(e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); this._furnAddFromUrl(); } }} />
              <button class="align-btn" title="Add from URL" ?disabled=${!this._furnUrlDraft.trim()}
                @click=${() => this._furnAddFromUrl()}><ha-icon icon="mdi:plus"></ha-icon></button>
              <button class="align-btn" title="Reload the file list" ?disabled=${this._furnAssetsBusy}
                @click=${() => this._furnLoadAssets()}><ha-icon icon="mdi:refresh"></ha-icon></button>
            </div>
            ${this._config.vacuums.some((v) => this._hasReach(v)) ? html`
              <label class="furn-check" title="Where the vacuums' bodies have been in their last complete clean of each room — the holes are furniture">
                <input type="checkbox" .checked=${this._furnShowReach}
                  @change=${(e: Event) => { this._furnShowReach = (e.target as HTMLInputElement).checked; }} /> Show reach
              </label>` : nothing}
            <div class="align-side-panel-divider"></div>
            ${sel ? html`
              <div class="section-title">${sel.id}</div>
              <div class="rooms-side-note furn-file" title=${sel.src}>${fileName(sel.src)}</div>
              ${([["x", "Centre X", "%"], ["y", "Centre Y", "%"], ["w", "Width", "%"], ["h", "Height", "%"], ["rot", "Rotation", "°"]] as const).map(([f, label, unit]) => html`
                <div class="align-field-row">
                  <label>${label}<span>${unit}</span></label>
                  <input type="number" step=${f === "rot" ? 1 : 0.1}
                    .value=${String(f === "rot" ? (sel.rot ?? 0) : sel[f])}
                    @change=${(e: Event) => this._furnSetField(sel.id, f, (e.target as HTMLInputElement).value)} />
                </div>`)}
              ${this._furnScale ? ([["w", "Width"], ["h", "Length"]] as const).map(([axis, label]) => html`
                <div class="align-field-row" title="Real size — from the floorplan's scale">
                  <label>${label}<span>cm</span></label>
                  <input type="number" step="1" min="1" .value=${String(this._furnCm(sel, axis) ?? "")}
                    @change=${(e: Event) => this._furnSetCm(sel.id, axis, (e.target as HTMLInputElement).value)} />
                </div>`) : nothing}
              <div class="align-field-row">
                <label>Opacity<span>%</span></label>
                <input type="number" step="5" min="0" max="100" .value=${String(Math.round((sel.opacity ?? 1) * 100))}
                  @change=${(e: Event) => this._furnSetField(sel.id, "opacity", (e.target as HTMLInputElement).value)} />
              </div>
              <label class="furn-check"><input type="checkbox" .checked=${!!sel.flip}
                @change=${() => this._furnToggleFlip(sel.id)} /> Mirror</label>
              <div class="furn-actions">
                <button class="align-btn" title="Duplicate" @click=${() => this._furnDuplicate(sel.id)}><ha-icon icon="mdi:content-duplicate"></ha-icon></button>
                <button class="align-btn" title="Send backward" @click=${() => this._furnReorder(sel.id, -1)}><ha-icon icon="mdi:arrange-send-backward"></ha-icon></button>
                <button class="align-btn" title="Bring forward" @click=${() => this._furnReorder(sel.id, 1)}><ha-icon icon="mdi:arrange-bring-forward"></ha-icon></button>
                <button class="align-btn" title="Delete (Del)" @click=${() => this._furnDelete(sel.id)}><ha-icon icon="mdi:delete"></ha-icon></button>
              </div>
              <div class="rooms-side-note">Drag to move, corners to resize (Shift = free proportions), top handle to rotate (Alt = no snap). Arrows nudge, [ ] rotate.</div>
            ` : html`<div class="rooms-side-note">Click a piece on the map to edit it.</div>`}
            ${fs.items.length ? html`
              <div class="align-side-panel-divider"></div>
              <div class="section-title">Pieces</div>
              <div class="furn-list">
                ${[...fs.items].reverse().map((it) => html`
                  <button class="furn-list-item ${it.id === fs.selected ? "on" : ""}" @click=${() => this._furnSelect(it.id)}>
                    <img src=${it.src} alt="" /><span>${it.id}</span>
                  </button>`)}
              </div>` : nothing}
            ${this._furnSaveError ? html`<div class="rooms-side-note furn-error">${this._furnSaveError}</div>` : nothing}
          </div>
        </div>
    `;
  }

  // ── Floorplan & Calibrate tool: geometry (docs/42 §9 fáze J1) ─────────────

  /** Card-level `image_base` currently in effect — the SAME merged/split +
   *  first-vacuum-fallback resolution `resolveImageBaseSrc` already applies,
   *  restated here only to get the whole OBJECT (not just its `src`) back.
   *  `null` whenever there's nothing at card level for this session's
   *  floorplan identity to edit (split mode, or a merged config that only
   *  ever set `image_base` on a vacuum, never at the top level) — see
   *  `FloorplanEditSession`'s own doc comment on why that's this tool's
   *  scope boundary for fáze J1, not a bug to work around here. */
  private _floorplanCardImageBase(): NonNullable<VacuumConfig["image_base"]> | null {
    const src = this._alignSession?.floorplan;
    if (!src || this._config.map_mode !== "merged") return null;
    const ib = this._config.image_base;
    return ib?.src === src ? ib : null;
  }

  /** Seeds the Floorplan & Calibrate tool's geometry session from the
   *  current card-level `image_base` — one-time capture, same "start once,
   *  draft evolves independently" discipline `_openAlign`/`_openRooms`
   *  already follow (docs/41 risk #5). Opened lazily, the first time this
   *  tool is actually switched to (`_setVeTool`, `_openAlign`), same as
   *  `_openRooms` — neither tool has an entry button of its own (docs/42
   *  §4.3), both piggyback on whichever vacuum's "Align" button was
   *  clicked. Leaves `_floorplanSession` `null` (placeholder rendered
   *  instead) when this session's floorplan has no card-level `image_base`
   *  to edit — see `_floorplanCardImageBase`. */
  private _openFloorplan(): void {
    if (this._floorplanSession) return;
    const ib = this._floorplanCardImageBase();
    const src = this._alignSession?.floorplan;
    const floorplanKey = this._alignSession?.floorplanKey;
    if (!ib || !src || !floorplanKey) return;
    const { src: _src, rotation: _r, scale: _s, offset_x: _ox, offset_y: _oy, ...rest } = ib;
    const seat = effectiveFloorplanGeometry(ib);
    this._floorplanSession = {
      floorplan: src, floorplanKey,
      start: { ...seat }, draft: { ...seat }, history: [], future: [], rest,
    };
    this._floorGesture = null;
  }

  private _floorplanHasChanges(): boolean {
    const s = this._floorplanSession;
    if (!s) return false;
    const a = s.draft, b = s.start;
    if (a.rotation !== b.rotation || a.scale !== b.scale
      || a.offset_x !== b.offset_x || a.offset_y !== b.offset_y) return true;
    // docs/42 §9 fáze N: an in-progress Re-crop gesture is just as much an
    // unsaved edit as a Geometry-gizmo drag, even though it never touches
    // `s.draft` itself (see `_recropDraft`'s own doc comment).
    const r = this._recropDraft;
    return r.offset_x !== 0 || r.offset_y !== 0 || r.scale !== 100;
  }

  private _floorplanReset(): void {
    const session = this._floorplanSession;
    if (!session) return;
    this._floorplanSession = {
      ...session, draft: { ...session.start },
      history: [...session.history, session.draft], future: [],
    };
  }

  private async _floorplanCopyYaml(): Promise<void> {
    const session = this._floorplanSession;
    if (!session) return;
    try {
      await navigator.clipboard.writeText(floorplanGeometryToYaml(session.draft));
      this._floorplanCopiedFlash = true;
      setTimeout(() => { this._floorplanCopiedFlash = false; }, 1500);
    } catch (err) {
      console.warn("[anyvac-card] Floorplan: clipboard write failed", err);
    }
  }

  /** Saves `image_base` as a card-level `set_floorplan_seat` call (no
   *  `vacuum` key — docs/41 §4.6's "omitted = card-level" contract). Resends
   *  the WHOLE `image_base` record (`session.rest` + the edited geometry,
   *  docs/42 §8 bod 3 "no sentinel") and, when the Rooms tool (fáze I) has
   *  already saved a `room_style` for this same card-level floorplan entry,
   *  resends THAT too — `room_style` is a sibling of `image_base` on the
   *  same entry and clears on omission by the SAME "no sentinel" contract
   *  (`services.py`'s `SET_FLOORPLAN_SEAT_SCHEMA` docstring), so a pure
   *  geometry Save would otherwise silently wipe it out. `rooms` needs no
   *  such resend — unlike `image_base`/`room_style` it has its own per-key
   *  merge semantics and is left completely untouched when omitted. */
  private async _floorplanSave(): Promise<void> {
    const session = this._floorplanSession;
    if (!session || !this._alignServiceAvailable()) return;
    const d = session.draft;
    const image_base: Record<string, unknown> = {
      ...this._withLiveFurniture(session.rest),
      src: session.floorplan,
      rotation: Math.round(d.rotation * 100) / 100,
      scale: Math.round(d.scale * 100) / 100,
      offset_x: Math.round(d.offset_x * 100) / 100,
      offset_y: Math.round(d.offset_y * 100) / 100,
    };
    const entry = this._floorplanSeatsRaw()?.[session.floorplanKey];
    const payload: Record<string, unknown> = { floorplan: session.floorplanKey, image_base };
    if (entry?.room_style) payload.room_style = entry.room_style;
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      this._closeAlign();
    } catch (err) {
      // Left open on failure, same as `_alignSave`/`_roomsSave` — the draft
      // isn't lost.
      console.warn("[anyvac-card] Floorplan: set_floorplan_seat call failed", err);
    }
  }

  /** Starts (or upgrades) a floorplan geometry gizmo gesture — mirrors
   *  `_alignStartGesture` exactly, minus the pivot-less pinch upgrade path
   *  (no independent Y scale to unlock via a two-finger gesture here, see
   *  `_floorGesture`'s own doc comment) and minus the read-only gate (the
   *  floorplan session only exists at all when it's editable — split mode/
   *  no-card-level-image_base is a placeholder, not a read-only session). */
  private _floorGeoStartGesture(
    e: PointerEvent, kind: "drag" | "scale" | "rotate", pivotPct?: { x: number; y: number },
  ): void {
    const session = this._floorplanSession;
    if (!session) return;
    this._alignRefocusOverlay();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    this._floorGeoPushHistory(session.draft);
    this._floorGesture = {
      kind, startSeat: { ...session.draft }, pivotPct,
      startPos: new Map([[e.pointerId, pt]]),
      livePos: new Map([[e.pointerId, pt]]),
    };
  }

  private _floorGeoGestureMove(e: PointerEvent): void {
    const session = this._floorplanSession, g = this._floorGesture;
    if (!session || !g || !g.startPos.has(e.pointerId)) return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    g.livePos.set(e.pointerId, pt);
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const id = e.pointerId;
    const s0 = g.startPos.get(id)!, s1 = g.livePos.get(id)!;
    let next: SeatParams | null = null;
    if (g.kind === "drag") {
      next = translateSeat(g.startSeat, s1.x - s0.x, s1.y - s0.y);
    } else if (g.kind === "scale" && g.pivotPct) {
      const d0 = this._alignIsoDist(s0, g.pivotPct, ar);
      const d1 = this._alignIsoDist(s1, g.pivotPct, ar);
      if (d0 > 1e-6) next = scaleSeatAbout(g.startSeat, d1 / d0, g.pivotPct, ar);
    } else if (g.kind === "rotate" && g.pivotPct) {
      const a0 = this._alignIsoAngleDeg(g.pivotPct, s0, ar);
      const a1 = this._alignIsoAngleDeg(g.pivotPct, s1, ar);
      next = rotateSeatAbout(g.startSeat, a1 - a0, g.pivotPct, ar);
    }
    if (next) this._floorplanSession = { ...session, draft: next };
  }

  private _floorGeoGestureEnd(e: PointerEvent): void {
    const g = this._floorGesture;
    if (!g) return;
    g.startPos.delete(e.pointerId);
    g.livePos.delete(e.pointerId);
    if (g.startPos.size === 0) this._floorGesture = null;
  }

  private _floorGeoPushHistory(seat: SeatParams): void {
    const session = this._floorplanSession;
    if (!session) return;
    this._floorplanSession = { ...session, history: [...session.history, seat], future: [] };
  }

  private _floorGeoUndo(): void {
    const session = this._floorplanSession;
    if (!session || !session.history.length) return;
    const prev = session.history[session.history.length - 1];
    this._floorplanSession = {
      ...session, draft: prev,
      history: session.history.slice(0, -1),
      future: [session.draft, ...session.future],
    };
  }

  private _floorGeoRedo(): void {
    const session = this._floorplanSession;
    if (!session || !session.future.length) return;
    const next = session.future[0];
    this._floorplanSession = {
      ...session, draft: next,
      history: [...session.history, session.draft],
      future: session.future.slice(1),
    };
  }

  /** Numeric side-panel commit — mirrors `_alignSetField` exactly, scoped to
   *  the 4 geometry fields `image_base` actually has (no `scaleY`). */
  private _floorGeoSetField(
    field: "rotation" | "scale" | "offset_x" | "offset_y", raw: string,
  ): void {
    const session = this._floorplanSession;
    if (!session) return;
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    const d = session.draft;
    if (d[field] === n) return;
    const next: SeatParams = { ...d, [field]: n };
    this._floorplanSession = { ...session, draft: next, history: [...session.history, d], future: [] };
  }

  // ── Floorplan & Calibrate tool: Re-crop (docs/42 §9 fáze N, docs/41 §4.5
  // "cesta A") ────────────────────────────────────────────────────────────
  //
  // A cesta-A floorplan (`image_base.crop_box.frame_id` set — "Snapshot home
  // frame as floorplan") is "exact by construction" (docs/41 §4.5): its
  // rooms/markers are placed straight from `crop_box` (`placeRoomInCrop`/
  // `pointInCrop`, seatfit.ts), with no per-vacuum seat and no reference at
  // all to `image_base`'s own rotation/scale/offset — so the normal Geometry
  // gizmo (which edits exactly those fields) cannot fix anything here, and
  // would only desync the picture from an already-correct overlay if used.
  // The one thing that CAN go stale is the FILE itself (re-exported/
  // re-cropped externally); this tool recovers a corrected `crop_box` for
  // that case, replacing the Geometry sub-tab's body whenever the floorplan
  // is cesta-A identity (`_recropEligible`, checked by `_renderFloorplanTool`
  // /`_renderFloorplanGeoTool`).

  /** The saved `crop_box` this tool re-derives from — `null` for a
   *  foreign-origin floorplan (no `frame_id`) or a malformed record, either
   *  of which means there's nothing for the Re-crop tool to do (falls back
   *  to the normal Geometry gizmo instead, see `_renderFloorplanGeoTool`). */
  private _recropOldCrop(session: FloorplanEditSession): (CropBox & { frame_id: string }) | null {
    const cb = session.rest?.crop_box as
      { frame_id?: string; x0?: number; y0?: number; x1?: number; y1?: number } | undefined;
    if (!cb?.frame_id || cb.x0 == null || cb.y0 == null || cb.x1 == null || cb.y1 == null) return null;
    return { frame_id: cb.frame_id, x0: cb.x0, y0: cb.y0, x1: cb.x1, y1: cb.y1 };
  }

  /** Gate for the Geometry sub-tab rendering the Re-crop tool instead of the
   *  normal free-drag gizmo — see this section's own header comment. */
  private _recropEligible(session: FloorplanEditSession): boolean {
    return !!this._recropOldCrop(session);
  }

  /** Every currently-configured vacuum actually registered into the crop's
   *  own frame right now (`_homeFrameCropFor` re-checks the LIVE
   *  `home_frame.id` against `crop_box.frame_id`, not just that a crop_box
   *  is configured) — the "group of registered robots" docs/41 §4.5 has the
   *  user drag/scale as one. Empty when every registered vacuum happens to
   *  be offline/unregistered right now — the tool still renders (there's
   *  still a `crop_box` to fix), just with nothing to preview against. */
  private _recropGhostVacuums(): VacuumConfig[] {
    return this._config.vacuums.filter((v) => this._homeFrameCropFor(v));
  }

  private _recropHasChanges(): boolean {
    const r = this._recropDraft;
    return r.offset_x !== 0 || r.offset_y !== 0 || r.scale !== 100;
  }

  private _recropReset(): void {
    if (!this._recropHasChanges() && !this._recropHistory.length && !this._recropFuture.length) return;
    this._recropHistory = [...this._recropHistory, this._recropDraft];
    this._recropFuture = [];
    this._recropDraft = { rotation: 0, scale: 100, offset_x: 0, offset_y: 0 };
  }

  private async _recropCopyYaml(): Promise<void> {
    const session = this._floorplanSession;
    const oldCrop = session ? this._recropOldCrop(session) : null;
    if (!oldCrop) return;
    const newCrop = recropFromGesture(oldCrop, this._recropDraft);
    if (!newCrop) return;
    try {
      await navigator.clipboard.writeText(cropBoxToYaml({ ...newCrop, frame_id: oldCrop.frame_id }));
      this._floorplanCopiedFlash = true;
      setTimeout(() => { this._floorplanCopiedFlash = false; }, 1500);
    } catch (err) {
      console.warn("[anyvac-card] Re-crop: clipboard write failed", err);
    }
  }

  /** Writes the corrected `crop_box` as a card-level `set_floorplan_seat`
   *  call — same "resend the WHOLE `image_base` record" discipline
   *  `_floorplanSave`/`_saveHomeAnchors` already follow (docs/42 §8 bod 3
   *  "no sentinel"): `session.draft`'s rotation/scale/offset (untouched by
   *  this tool, see `_recropDraft`'s own doc comment) are resent verbatim,
   *  only `crop_box` itself changes. */
  private async _recropSave(): Promise<void> {
    const session = this._floorplanSession;
    if (!session || !this._alignServiceAvailable()) return;
    const oldCrop = this._recropOldCrop(session);
    if (!oldCrop) return;
    const newCrop = recropFromGesture(oldCrop, this._recropDraft);
    if (!newCrop) return;
    const d = session.draft;
    const cropBox = { frame_id: oldCrop.frame_id, x0: Math.round(newCrop.x0), y0: Math.round(newCrop.y0),
      x1: Math.round(newCrop.x1), y1: Math.round(newCrop.y1) };
    const image_base: Record<string, unknown> = {
      ...this._withLiveFurniture(session.rest, cropBox),
      crop_box: cropBox,
      src: session.floorplan,
      rotation: Math.round(d.rotation * 100) / 100,
      scale: Math.round(d.scale * 100) / 100,
      offset_x: Math.round(d.offset_x * 100) / 100,
      offset_y: Math.round(d.offset_y * 100) / 100,
    };
    const entry = this._floorplanSeatsRaw()?.[session.floorplanKey];
    const payload: Record<string, unknown> = { floorplan: session.floorplanKey, image_base };
    if (entry?.room_style) payload.room_style = entry.room_style;
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      this._closeAlign();
    } catch (err) {
      console.warn("[anyvac-card] Re-crop: set_floorplan_seat call failed", err);
    }
  }

  /** Starts (or upgrades) a Re-crop gizmo gesture — mirrors
   *  `_floorGeoStartGesture` exactly, minus "rotate" (`_recropDraft`'s own
   *  doc comment) and operating on `_recropDraft`/`_recropHistory`/
   *  `_recropFuture` instead of `_floorplanSession`. */
  private _recropStartGesture(e: PointerEvent, kind: "drag" | "scale", pivotPct?: { x: number; y: number }): void {
    this._alignRefocusOverlay();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    this._recropHistory = [...this._recropHistory, this._recropDraft];
    this._recropFuture = [];
    this._recropGesture = {
      kind, startSeat: { ...this._recropDraft }, pivotPct,
      startPos: new Map([[e.pointerId, pt]]),
      livePos: new Map([[e.pointerId, pt]]),
    };
  }

  private _recropGestureMove(e: PointerEvent): void {
    const g = this._recropGesture;
    if (!g || !g.startPos.has(e.pointerId)) return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    g.livePos.set(e.pointerId, pt);
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const id = e.pointerId;
    const s0 = g.startPos.get(id)!, s1 = g.livePos.get(id)!;
    let next: SeatParams | null = null;
    if (g.kind === "drag") {
      next = translateSeat(g.startSeat, s1.x - s0.x, s1.y - s0.y);
    } else if (g.kind === "scale" && g.pivotPct) {
      const d0 = this._alignIsoDist(s0, g.pivotPct, ar);
      const d1 = this._alignIsoDist(s1, g.pivotPct, ar);
      if (d0 > 1e-6) next = scaleSeatAbout(g.startSeat, d1 / d0, g.pivotPct, ar);
    }
    if (next) this._recropDraft = next;
  }

  private _recropGestureEnd(e: PointerEvent): void {
    const g = this._recropGesture;
    if (!g) return;
    g.startPos.delete(e.pointerId);
    g.livePos.delete(e.pointerId);
    if (g.startPos.size === 0) this._recropGesture = null;
  }

  private _recropUndo(): void {
    if (!this._recropHistory.length) return;
    const prev = this._recropHistory[this._recropHistory.length - 1];
    this._recropFuture = [this._recropDraft, ...this._recropFuture];
    this._recropHistory = this._recropHistory.slice(0, -1);
    this._recropDraft = prev;
  }

  private _recropRedo(): void {
    if (!this._recropFuture.length) return;
    const next = this._recropFuture[0];
    this._recropHistory = [...this._recropHistory, this._recropDraft];
    this._recropFuture = this._recropFuture.slice(1);
    this._recropDraft = next;
  }

  private _recropSetField(field: "offset_x" | "offset_y" | "scale", raw: string): void {
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    const d = this._recropDraft;
    if (d[field] === n) return;
    this._recropHistory = [...this._recropHistory, d];
    this._recropFuture = [];
    this._recropDraft = { ...d, [field]: n };
  }

  // ── Floorplan & Calibrate tool: 2/N-point calibration (docs/42 §9 fáze
  // J2, docs/39) ─────────────────────────────────────────────────────────
  //
  // Consolidates editor.ts's `_calib` state machine into this tool, per the
  // scope ratified in conversation: (1) the floorplan click surface shares
  // this Visual editor's own pan/zoom/rotate view transform via
  // `_alignPointToWrapPct`, rather than the Config editor's separate fixed
  // full-viewport overlay with its own un-transformed click math — there is
  // no separate "calibration overlay" here at all, it's a sub-mode of the
  // SAME canvas fáze J1 already renders; (2) the reference vacuum's raw map
  // gets its own small inset panel with its own (simple, un-transformed)
  // click mapping, since that image is never part of the pannable floorplan
  // scene. The actual maths — `buildCalibrationAnchors` + `computeSeatFit`
  // — is reused completely unchanged from `seatfit.ts` (docs/14 rule 1);
  // this only changes how the anchors are collected (clicks on this tool's
  // own canvas + inset, vs. editor.ts's fixed overlay) and where the solved
  // result is written (the SAME `anyvac.set_floorplan_seat` `map` key
  // `_alignSave` already writes, since a calibrated seat is just a computed
  // manual one — no new backend contract).

  /** Enters/leaves a sub-view. Leaving "calib"/"home" back to "geo" does NOT
   *  clear their own state (see `_floorCalib`/`_homeCalib`'s doc comments)
   *  — only an explicit Cancel inside that screen, a vacuum switch, or
   *  closing the whole overlay does. Entering "calib" when read-only
   *  (home-frame registered vacuum, `_alignReadOnly()`) is a no-op: there is
   *  nothing to calibrate FOR — that vacuum's seat is derived automatically,
   *  and `_floorCalibSave` refuses the same way `_alignSave` does. "home" is
   *  deliberately NOT gated by `_alignReadOnly()` — it's a card-level
   *  action, unaffected by which vacuum the vac-picker happens to have
   *  selected (same reasoning "geo" itself isn't gated either); its own
   *  eligibility is `_homeCalibEligible`/`_anyHomeFrameCard`, checked by the
   *  sub-tab's own visibility instead of here. Unlike "calib", entering
   *  "home" does not auto-seed a click flow — see `_homeCalib`'s doc
   *  comment on why its landing view comes first. */
  private _setFloorplanMode(mode: "geo" | "calib" | "home"): void {
    if (mode === "calib" && this._alignReadOnly()) return;
    this._floorplanMode = mode;
    if (mode === "calib" && !this._floorCalib) {
      this._floorCalib = { phase: "raw", rawPts: [], floorPts: [] };
      this._floorCalibResult = null;
      this._floorCalibError = "";
    }
  }

  /** Cancels an in-progress (or completed-but-unsaved) calibration and
   *  drops back to the geometry sub-view — the calibration screen's own
   *  Cancel button. */
  private _floorCalibCancel(): void {
    this._floorCalib = null;
    this._floorCalibRefNat = null;
    this._floorCalibResult = null;
    this._floorCalibError = "";
    this._floorplanMode = "geo";
  }

  /** Click on the reference vacuum's raw-map inset panel (`phase ===
   *  "raw"`) — mirrors editor.ts's `_onCalibRawClick` exactly: records the
   *  click in the map's own natural pixel space via `_floorCalibRefNat`,
   *  the convention `buildCalibrationAnchors` expects. A plain ratio of the
   *  clicked element's own rect — this panel is never part of the pannable
   *  `.align-scene`, so there is no view transform to invert here (unlike
   *  the floorplan click below). Silently ignored before the inset image's
   *  `@load` has reported a natural size, or once the pair cap is hit. */
  private _floorCalibRawClick(e: MouseEvent): void {
    const c = this._floorCalib;
    if (!c || c.phase !== "raw" || !this._floorCalibRefNat || c.rawPts.length >= FLOOR_CALIB_MAX_PAIRS) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const pt = { x: nx * this._floorCalibRefNat.w, y: ny * this._floorCalibRefNat.h };
    this._floorCalib = { ...c, rawPts: [...c.rawPts, pt], phase: "floor" };
  }

  /** Click on the floorplan (`phase === "floor"`), on the SAME main canvas
   *  fáze J1's gizmo uses — routed through `_alignPointToWrapPct` so a
   *  panned/zoomed/rotated view still lands on the physically correct spot
   *  (the one thing editor.ts's fixed full-viewport overlay never had to
   *  handle, since it never offered pan/zoom). Result is already
   *  wrap-relative percent, the exact convention `buildCalibrationAnchors`
   *  expects for `floorPts` (same units as `map_x`/`map_y`/`offset_x`/
   *  `offset_y`) — clamped/rounded the same way editor.ts's own click
   *  handler was, for the same reason (keep marker math well-behaved at
   *  the very edge of the wrap). */
  private _floorCalibFloorClick(e: MouseEvent): void {
    const c = this._floorCalib;
    if (!c || c.phase !== "floor") return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    const x = round1(clampPct(pt.x)), y = round1(clampPct(pt.y));
    this._floorCalib = { ...c, floorPts: [...c.floorPts, { x, y }], phase: "raw" };
  }

  /** Removes the last clicked point, whichever surface it's on — mirrors
   *  editor.ts's `_undoCalibPoint`. */
  private _floorCalibUndoPoint(): void {
    const c = this._floorCalib;
    if (!c) return;
    if (c.phase === "floor" && c.rawPts.length > c.floorPts.length) {
      this._floorCalib = { ...c, rawPts: c.rawPts.slice(0, -1), phase: "raw" };
    } else if (c.floorPts.length > 0) {
      this._floorCalib = { ...c, floorPts: c.floorPts.slice(0, -1) };
    }
  }

  /** Live fit-error preview over whatever complete pairs exist so far —
   *  mirrors editor.ts's `_calibPreview`. `null` below 2 complete pairs. */
  private _floorCalibPreview(c: {
    rawPts: { x: number; y: number }[]; floorPts: { x: number; y: number }[];
  }): { residual_pct: number } | null {
    const n = Math.min(c.rawPts.length, c.floorPts.length);
    if (n < 2 || !this._floorCalibRefNat) return null;
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const anchors = buildCalibrationAnchors(
      c.rawPts.slice(0, n), c.floorPts.slice(0, n),
      { NW: this._floorCalibRefNat.w, NH: this._floorCalibRefNat.h }, ar,
    );
    const fit = computeSeatFit(anchors, ar);
    return fit ? { residual_pct: Math.round(fit.residual_pct * 10) / 10 } : null;
  }

  /** Solves the similarity transform from every complete pair and writes it
   *  as a manual seat via the SAME `anyvac.set_floorplan_seat` `map` key
   *  `_alignSave` uses — a calibrated seat is just a computed manual one,
   *  no new backend contract. `appearance` is resent in full alongside it
   *  from the (always-open) Seat & Appearance session's own draft, same
   *  "no sentinel" discipline `_alignSave` follows — an omitted `appearance`
   *  would otherwise silently clear whatever that tool already holds for
   *  this vacuum, edited or not. Closes the whole overlay on success, same
   *  as every other Save in this editor. */
  private async _floorCalibSave(): Promise<void> {
    const c = this._floorCalib;
    const session = this._alignSession;
    const vac = this._alignVac();
    if (!c || !session || !vac || !this._alignServiceAvailable() || this._alignReadOnly()) return;
    const n = Math.min(c.rawPts.length, c.floorPts.length);
    if (!this._floorCalibRefNat || n < 2) {
      this._floorCalibError = "Need at least 2 complete point pairs — try again.";
      return;
    }
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const anchors = buildCalibrationAnchors(
      c.rawPts.slice(0, n), c.floorPts.slice(0, n),
      { NW: this._floorCalibRefNat.w, NH: this._floorCalibRefNat.h }, ar,
    );
    const fit = computeSeatFit(anchors, ar);
    if (!fit) {
      this._floorCalibError = "Couldn't compute a calibration from those points — " +
        "make sure they're clearly apart, then try again.";
      return;
    }
    this._floorCalibError = "";
    const map: Record<string, number> = {
      rotation: fit.rotation,
      scale: Math.round(fit.scale * 10) / 10,
      offset_x: Math.round(fit.offset_x * 10) / 10,
      offset_y: Math.round(fit.offset_y * 10) / 10,
    };
    const appearance: Record<string, unknown> = { ...session.appearanceDraft };
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", {
        floorplan: session.floorplanKey, vacuum: vac.entity, map, appearance,
      });
      this._closeAlign();
    } catch (err) {
      // Left open on failure, same as every other Save in this editor — the
      // clicked points aren't lost.
      console.warn("[anyvac-card] Floorplan calibration: set_floorplan_seat call failed", err);
    }
  }

  // ── Floorplan & Calibrate tool: home-frame N-point pairing + fiducials
  // (docs/40 §5.B, §5.A.2; docs/42 §9 fáze J3) ───────────────────────────
  //
  // Unlike fáze J2's `_floorCalib` (a per-vacuum SEAT, solved once and
  // written to that vacuum's own `map` override), this calibrates the
  // shared card-level FLOORPLAN ITSELF against the home frame's stable
  // mm-space px — `image_base.home_anchors`/`home_anchors_frame_id`
  // (types.ts, seatfit.ts's `homeAnchorFit`). Ported from editor.ts's
  // `_homeCalib`/`_fiducialKnown` state machines, reusing `homeAnchorFit`/
  // `pctToCropPoint` completely unchanged (docs/14 rule 1) — this only
  // changes how the anchors are collected (this tool's own canvas + inset,
  // vs. editor.ts's fixed overlay, same J2 precedent) and where the solved
  // result is written (`anyvac.set_floorplan_seat`'s card-level `image_base`
  // key, `_saveHomeAnchors` below, instead of a direct YAML mutation — the
  // Visual editor has no YAML-write path at all).

  /** Gate for the "Home frame" sub-tab: eligible only when this floorplan
   *  is a FOREIGN-origin one — no home-frame identity crop already set on
   *  it (mirrors editor.ts's own `homeFrameCrop` check: a `crop_box` that
   *  carries `frame_id` means cesta A already IS this floorplan's origin,
   *  so there is nothing left to calibrate) — and at least one configured
   *  vacuum currently reports a home-frame registration to calibrate
   *  against (`_anyHomeFrameCard()`). */
  private _homeCalibEligible(session: FloorplanEditSession): boolean {
    const cb = session.rest?.crop_box as { frame_id?: string } | undefined;
    if (cb && "frame_id" in cb) return false;
    return !!this._anyHomeFrameCard();
  }

  /** docs/41 §4.6/§4.8-style degradation gate, mirroring `_alignServiceAvailable`
   *  — the manual click flow additionally needs `anyvac.snap_wall_corner`
   *  (docs/40 §5.B), not just the snapshot service. */
  private _homeCalibServiceAvailable(): boolean {
    return !!this.hass.services?.["anyvac"]?.["snapshot_map_as_floorplan"]
      && !!this.hass.services?.["anyvac"]?.["snap_wall_corner"];
  }
  private _fiducialServiceAvailable(): boolean {
    return !!this.hass.services?.["anyvac"]?.["snapshot_map_as_floorplan"]
      && !!this.hass.services?.["anyvac"]?.["detect_floorplan_fiducials"];
  }

  /** Writes `home_anchors`/`home_anchors_frame_id` as a card-level
   *  `set_floorplan_seat` call (no `vacuum` key), resending the WHOLE
   *  `image_base` record — same "no sentinel" discipline `_floorplanSave`
   *  already follows (docs/42 §8 bod 3), and for the same reason: omitting
   *  any of `session.rest`/the current geometry/`room_style` here would
   *  silently clear it, even though this Save never touched it. Shared by
   *  both the manual click flow (`_finishHomeCalibration`) and fiducial
   *  detection (`_detectFiducials`) — one write path for the one thing they
   *  both ultimately produce (an anchor-pair array), docs/14 rule 1. */
  private async _saveHomeAnchors(anchors: HomeFrameAnchor[], frameId: string): Promise<boolean> {
    const session = this._floorplanSession;
    if (!session || !this._alignServiceAvailable()) return false;
    const d = session.draft;
    const image_base: Record<string, unknown> = {
      ...this._withLiveFurniture(session.rest),
      src: session.floorplan,
      rotation: Math.round(d.rotation * 100) / 100,
      scale: Math.round(d.scale * 100) / 100,
      offset_x: Math.round(d.offset_x * 100) / 100,
      offset_y: Math.round(d.offset_y * 100) / 100,
      home_anchors: anchors,
      home_anchors_frame_id: frameId,
    };
    const entry = this._floorplanSeatsRaw()?.[session.floorplanKey];
    const payload: Record<string, unknown> = { floorplan: session.floorplanKey, image_base };
    if (entry?.room_style) payload.room_style = entry.room_style;
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      return true;
    } catch (err) {
      console.warn("[anyvac-card] Home calibration: set_floorplan_seat call failed", err);
      return false;
    }
  }

  /** The "Clear" link next to an existing calibration status — resends
   *  `image_base` WITHOUT `home_anchors`/`home_anchors_frame_id` (dropping a
   *  key from the resent record is how an override sheds a field, since
   *  `image_base` itself is a single whole-record override — there is no
   *  separate "clear this one field" call, unlike `map`/`appearance`). */
  private async _clearHomeAnchors(): Promise<void> {
    const session = this._floorplanSession;
    if (!session || !this._alignServiceAvailable()) return;
    const { home_anchors: _ha, home_anchors_frame_id: _hafi, ...rest } = session.rest;
    const d = session.draft;
    const image_base: Record<string, unknown> = {
      ...this._withLiveFurniture(rest), src: session.floorplan,
      rotation: Math.round(d.rotation * 100) / 100, scale: Math.round(d.scale * 100) / 100,
      offset_x: Math.round(d.offset_x * 100) / 100, offset_y: Math.round(d.offset_y * 100) / 100,
    };
    const entry = this._floorplanSeatsRaw()?.[session.floorplanKey];
    const payload: Record<string, unknown> = { floorplan: session.floorplanKey, image_base };
    if (entry?.room_style) payload.room_style = entry.room_style;
    try {
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      this._floorplanSession = { ...session, rest };
      this._homeCalibResult = null;
    } catch (err) {
      console.warn("[anyvac-card] Home calibration: clear failed", err);
    }
  }

  /** docs/40 §5.B/§5.A.2's one-shot side effect, once the shared floorplan
   *  is calibrated against the home frame (either flow): every vacuum
   *  sharing it now renders through that calibration instead of its own raw
   *  map overlay, so this turns "Hide vacuum map" on for all of them —
   *  mirrors editor.ts's `_finishHomeCalibration`/`_detectFiducials`
   *  side effect exactly. Unlike editor.ts's single direct-YAML `{...v,
   *  hide_map: true}` spread across the whole `vacuums:` array (the Visual
   *  editor has no YAML-write path, only `set_floorplan_seat`), this fires
   *  one call PER vacuum, each resending that vacuum's own existing `map`
   *  override VERBATIM when one exists (docs/14 rule 1 "no sentinel" — an
   *  omitted `map` would otherwise silently clear a manually-placed seat
   *  that has nothing to do with this) and its full `effectiveAppearance`
   *  with `hide_map` forced on. Best-effort: a failure partway through is
   *  logged and left for the user to fix individually via that vacuum's own
   *  Seat & Appearance tool — the calibration write itself already
   *  succeeded by the time this runs, so it's never worth undoing that.
   *  `floorplan` must be the STABLE identity key (`session.floorplanKey`,
   *  docs/42 §9 fáze J4) — every caller already passes that, never the live
   *  `session.floorplan`. */
  private async _hideMapCascade(floorplan: string): Promise<void> {
    const raw = this._floorplanSeatsRaw();
    for (const vac of this._config.vacuums ?? []) {
      const existingMap = raw?.[floorplan]?.vacuums?.[vac.entity]?.map;
      const appearance: Record<string, unknown> = { ...effectiveAppearance(vac), hide_map: true };
      const payload: Record<string, unknown> = { floorplan, vacuum: vac.entity, appearance };
      if (existingMap) payload.map = existingMap;
      try {
        await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      } catch (err) {
        console.warn(`[anyvac-card] Home calibration: hide_map cascade failed for ${vac.entity}`, err);
      }
    }
  }

  /** Starts the manual click flow: fetches an on-demand home-frame snapshot
   *  to click against (SCRATCH reference, never saved to `image_base` — see
   *  `_homeCalibSnapshotUrl`'s own doc comment) via the same
   *  `anyvac.snapshot_map_as_floorplan` / `frame: "home"` call editor.ts's
   *  `_startHomeCalibration` uses. */
  private async _startHomeCalibration(): Promise<void> {
    const session = this._floorplanSession;
    if (!session || !this._homeCalibEligible(session) || !this._homeCalibServiceAvailable()) return;
    this._homeCalibError = "";
    this._homeCalibResult = null;
    this._homeCalibBusy = true;
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "snapshot_map_as_floorplan",
        { frame: "home", name: "home_frame_calib" },
        undefined, false, true,
      )) as {
        response?: { path?: string; frame_id?: string; crop?: CropBox };
      } | undefined;
      const path = res?.response?.path;
      const frameId = res?.response?.frame_id;
      const crop = res?.response?.crop;
      if (!path || !frameId || !crop) throw new Error("incomplete response — integration too old?");
      this._homeCalibSnapshotUrl = path;
      this._homeCalibCrop = crop;
      this._homeCalibFrameId = frameId;
      this._homeCalib = { phase: "frame", homePts: [], floorPts: [] };
    } catch (err) {
      this._homeCalibError =
        "Couldn't snapshot the home frame for calibration — make sure at least one vacuum has a " +
        "home-frame registration and the anyvac integration is at least 1.9.0, then try again.";
      console.warn("[anyvac-card] Home calibration: snapshot_map_as_floorplan failed", err);
    } finally {
      this._homeCalibBusy = false;
    }
  }

  /** Cancels an in-progress (or completed-but-unsaved) manual calibration —
   *  the flow's own Cancel button, dropping back to the "Home frame"
   *  sub-tab's landing view. */
  private _cancelHomeCalibration(): void {
    this._homeCalib = null;
    this._homeCalibSnapshotUrl = "";
    this._homeCalibCrop = null;
    this._homeCalibFrameId = "";
    this._homeCalibError = "";
  }

  /** Click on the home-frame snapshot (`phase === "frame"`) — converts the
   *  click into home-frame px via `pctToCropPoint` against `_homeCalibCrop`,
   *  then snaps it to the nearest wall corner via `anyvac.snap_wall_corner`
   *  (docs/40 §5.B) before recording it, same as editor.ts's
   *  `_onHomeCalibFrameClick`. A failed/unavailable snap falls back to the
   *  unsnapped point rather than losing the click outright. */
  private async _onHomeCalibFrameClick(e: MouseEvent): Promise<void> {
    const c = this._homeCalib;
    const crop = this._homeCalibCrop;
    if (!c || c.phase !== "frame" || !crop || c.homePts.length >= FLOOR_CALIB_MAX_PAIRS || this._homeCalibBusy) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pct = { x: ((e.clientX - rect.left) / rect.width) * 100, y: ((e.clientY - rect.top) / rect.height) * 100 };
    const raw = pctToCropPoint(pct, crop);
    if (!raw) return;
    this._homeCalibBusy = true;
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "snap_wall_corner",
        { frame_id: this._homeCalibFrameId, x_home_px: raw.x, y_home_px: raw.y },
        undefined, false, true,
      )) as { response?: { x_home_px?: number; y_home_px?: number } } | undefined;
      const px = res?.response?.x_home_px ?? raw.x;
      const py = res?.response?.y_home_px ?? raw.y;
      this._homeCalib = { ...c, homePts: [...c.homePts, { x: px, y: py }], phase: "floor" };
    } catch (err) {
      this._homeCalib = { ...c, homePts: [...c.homePts, raw], phase: "floor" };
      console.warn("[anyvac-card] Home calibration: snap_wall_corner failed, using unsnapped click", err);
    } finally {
      this._homeCalibBusy = false;
    }
  }

  /** Click on the floorplan (`phase === "floor"`), on the SAME main canvas
   *  fáze J1/J2 use — routed through `_alignPointToWrapPct` so a panned/
   *  zoomed/rotated view still lands on the physically correct spot, same
   *  design principle fáze J2 established for its own floor click. */
  private _onHomeCalibFloorClick(e: MouseEvent): void {
    const c = this._homeCalib;
    if (!c || c.phase !== "floor") return;
    const pt = this._alignPointToWrapPct(e.clientX, e.clientY);
    if (!pt) return;
    const x = round1(clampPct(pt.x)), y = round1(clampPct(pt.y));
    this._homeCalib = { ...c, floorPts: [...c.floorPts, { x, y }], phase: "frame" };
  }

  /** Removes the last clicked point, whichever surface it's on — mirrors
   *  editor.ts's `_undoHomeCalibPoint`. */
  private _undoHomeCalibPoint(): void {
    const c = this._homeCalib;
    if (!c) return;
    if (c.phase === "floor" && c.homePts.length > c.floorPts.length) {
      this._homeCalib = { ...c, homePts: c.homePts.slice(0, -1), phase: "frame" };
    } else if (c.floorPts.length > 0) {
      this._homeCalib = { ...c, floorPts: c.floorPts.slice(0, -1) };
    }
  }

  /** Live fit-error preview over whatever complete pairs exist so far —
   *  mirrors editor.ts's `_homeCalibPreview`, calling `homeAnchorFit`
   *  directly (the exact function the card re-solves live every render)
   *  instead of `buildCalibrationAnchors`+`computeSeatFit` separately, since
   *  the persisted shape here already IS `{home_px, floor_pct}` pairs. */
  private _homeCalibPreview(c: {
    homePts: { x: number; y: number }[]; floorPts: { x: number; y: number }[];
  }): { residual_pct: number } | null {
    const n = Math.min(c.homePts.length, c.floorPts.length);
    const frame = this._anyHomeFrameCard();
    if (n < 2 || !frame) return null;
    const anchors: HomeFrameAnchor[] = c.homePts.slice(0, n).map((p, i) => ({ home_px: p, floor_pct: c.floorPts[i] }));
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const fit = homeAnchorFit(anchors, { NW: frame.w, NH: frame.h }, ar);
    return fit ? { residual_pct: Math.round(fit.residual_pct * 10) / 10 } : null;
  }

  /** Solves every complete pair collected so far and writes them as
   *  `image_base.home_anchors`/`home_anchors_frame_id` (`_saveHomeAnchors`)
   *  — the raw PAIRS, never a solved seat (docs/40 §5.B: the fit is
   *  re-run live every render against the frame's CURRENT size, so it
   *  survives the frame growing without re-clicking). Unlike J1/J2's Save,
   *  this does NOT close the overlay on success (see `_homeCalibResult`'s
   *  own doc comment) — it drops back to the landing view with the result
   *  banner shown, and triggers the `hide_map` cascade the same one-shot
   *  side effect editor.ts's own form applies. */
  private async _finishHomeCalibration(): Promise<void> {
    const c = this._homeCalib;
    const session = this._floorplanSession;
    if (!c || !session) return;
    const n = Math.min(c.homePts.length, c.floorPts.length);
    if (n < 2) {
      this._homeCalibError = "Need at least 2 complete point pairs — try again.";
      return;
    }
    const frame = this._anyHomeFrameCard();
    if (!frame) {
      this._homeCalibError = "No home frame available anymore — try again.";
      return;
    }
    const anchors: HomeFrameAnchor[] = c.homePts.slice(0, n).map((p, i) => ({ home_px: p, floor_pct: c.floorPts[i] }));
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    const fit = homeAnchorFit(anchors, { NW: frame.w, NH: frame.h }, ar);
    if (!fit) {
      this._homeCalibError = "Couldn't compute a calibration from those points — " +
        "make sure they're clearly apart, then try again.";
      return;
    }
    const ok = await this._saveHomeAnchors(anchors, frame.id);
    if (!ok) {
      this._homeCalibError = "Couldn't save the calibration — try again.";
      return;
    }
    await this._hideMapCascade(session.floorplanKey);
    this._homeCalib = null;
    this._homeCalibSnapshotUrl = "";
    this._homeCalibCrop = null;
    this._homeCalibFrameId = "";
    this._homeCalibError = "";
    this._homeCalibResult = { residual_pct: Math.round(fit.residual_pct * 10) / 10 };
  }

  /** Step 1 of the fiducial-marker workflow (docs/40 §5.A.2): snapshots the
   *  home frame the SAME way `_startHomeCalibration` does, but with
   *  `fiducials: true` — the response's `fiducials` list (where the 4
   *  markers were actually placed, in home px) is remembered in
   *  `_fiducialKnown` for `_detectFiducials` below. Unlike editor.ts's own
   *  version, the returned path is shown as plain text rather than written
   *  into `image_base.src` — see `_fiducialSnapshotPath`'s doc comment for
   *  why the Visual editor deliberately leaves that one step to the Config
   *  editor's Global tab. */
  private async _snapshotHomeFrameWithFiducials(): Promise<void> {
    if (!this._fiducialServiceAvailable()) return;
    this._fiducialSnapshotBusy = true;
    this._fiducialSnapshotError = "";
    this._fiducialDetectResult = null;
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "snapshot_map_as_floorplan",
        { frame: "home", name: "home_frame_fiducial", fiducials: true },
        undefined, false, true,
      )) as {
        response?: {
          path?: string; frame_id?: string;
          fiducials?: { id: string; home_px: { x: number; y: number } }[];
        };
      } | undefined;
      const path = res?.response?.path;
      const frameId = res?.response?.frame_id;
      const markers = res?.response?.fiducials;
      if (!path || !frameId || !markers?.length) throw new Error("incomplete response — integration too old?");
      this._fiducialKnown = { frameId, markers };
      this._fiducialSnapshotPath = path;
    } catch (err) {
      this._fiducialSnapshotError =
        "Couldn't snapshot the home frame with markers — requires anyvac integration ≥ 1.9.0 " +
        "with at least one registered vacuum.";
      console.warn("[anyvac-card] Fiducials: snapshot_map_as_floorplan failed", err);
    } finally {
      this._fiducialSnapshotBusy = false;
    }
  }

  /** Step 2: scans the floorplan's CURRENT `image_base.src` (whatever the
   *  user has since pointed it at from the Config editor, after cropping/
   *  resizing/rotating the step-1 file externally) for the markers step 1
   *  says were embedded, and writes whatever it finds via `_saveHomeAnchors`
   *  — the exact shape the manual click flow produces, so nothing
   *  downstream needs to know which of the two ever produced it. Reads the
   *  LIVE effective src (`_floorplanCardImageBase()`), not the session's
   *  own `floorplan` identity key, since (unlike that key) the src is
   *  exactly the thing this whole workflow expects to have moved by now. */
  private async _detectFiducials(): Promise<void> {
    const known = this._fiducialKnown;
    const session = this._floorplanSession;
    const src = this._floorplanCardImageBase()?.src ?? session?.floorplan;
    if (!known || !session || !src) return;
    this._fiducialDetectBusy = true;
    this._fiducialDetectError = "";
    this._fiducialDetectResult = null;
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "detect_floorplan_fiducials",
        { path: src, fiducials: known.markers },
        undefined, false, true,
      )) as {
        response?: {
          home_anchors?: { home_px: { x: number; y: number }; floor_pct: { x: number; y: number } }[];
          found?: number; missing?: string[];
        };
      } | undefined;
      const anchors = res?.response?.home_anchors;
      if (!anchors?.length) throw new Error("no markers detected");
      const ok = await this._saveHomeAnchors(anchors as HomeFrameAnchor[], known.frameId);
      if (!ok) throw new Error("couldn't save the detected anchors");
      await this._hideMapCascade(session.floorplanKey);
      this._fiducialDetectResult = {
        found: res?.response?.found ?? anchors.length,
        missing: res?.response?.missing ?? [],
      };
    } catch (err) {
      this._fiducialDetectError =
        "Couldn't detect markers — make sure the file above still has its alpha channel " +
        "(stayed PNG, wasn't flattened/re-exported as JPEG) and at least 2 of the 4 " +
        "corners survived the crop.";
      console.warn("[anyvac-card] Fiducials: detect_floorplan_fiducials failed", err);
    } finally {
      this._fiducialDetectBusy = false;
    }
  }

  // ── Floorplan & Calibrate tool: snapshot/acquisition (docs/42 §9 fáze J4) ──
  // Ports editor.ts's three Maps-tab buttons ("Snapshot map as floorplan",
  // "Snapshot home frame as floorplan", "Export guide layers") into this
  // tool's Geometry sub-tab side panel (`_renderFloorplanGeoTool`) —
  // reachable only once a card-level `image_base` already exists
  // (`_floorplanSession` non-null), NOT from `_renderVePlaceholder`'s
  // bootstrap-from-nothing screen: a config with no card-level `image_base`
  // at all also has no raw `src` for `applyFloorplanSeats`'s merged-mode
  // branch to key an override under (`config.map_mode === "merged" &&
  // config.image_base?.src` — seatedit.ts), so a snapshot fired from there
  // could never actually persist. Bootstrapping a brand new merged floorplan
  // from zero stays a Config editor action (its Global tab writes `image_base`
  // straight into YAML, which needs no lookup key at all) until a later
  // phase extends that backend contract — same kind of scope boundary
  // `FloorplanEditSession`'s own doc comment already draws.

  /** Gate for both snapshot buttons below — they share the same two
   *  services (the snapshot itself, then the `set_floorplan_seat` write
   *  that persists it), mirroring `_homeCalibServiceAvailable`'s own
   *  two-service check. */
  private _floorplanSnapshotServiceAvailable(): boolean {
    return !!this.hass.services?.["anyvac"]?.["snapshot_map_as_floorplan"] && this._alignServiceAvailable();
  }
  /** "Export guide layers" has no config side effect at all (docs/37 §2.4),
   *  so it needs only the one service, not `set_floorplan_seat` too. */
  private _guideExportServiceAvailable(): boolean {
    return !!this.hass.services?.["anyvac"]?.["export_map_guide"];
  }

  /** Re-snapshots `_alignVac()`'s currently-resolved map image entity as the
   *  shared card-level floorplan (docs/30 §8/§38 §4.2, editor.ts's own
   *  `_snapshotFloorplan`) — through `set_floorplan_seat`'s `image_base`
   *  override rather than a direct YAML write, since the Visual editor has
   *  none. Resends the WHOLE `image_base` record (`_floorplanSession.rest`
   *  + the CURRENT geometry, docs/42 §8 bod 3 "no sentinel") with only
   *  `src`/`crop_box` actually changed — mirroring editor.ts's own
   *  merge-not-replace `_setEditedImageBase`, including its one quirk: an
   *  existing `home_anchors` calibration is carried through untouched even
   *  though it was solved against the OLD file's pixel space (same as
   *  there — re-run "Calibrate against home frame" afterwards if needed).
   *  Bundles the room-placement side effect into the SAME write, then the
   *  `hide_map` cascade (`_hideMapCascade`, same J3 precedent), then updates
   *  every open session's LIVE `floorplan` field in place so the overlay
   *  keeps showing the right picture without a close/reopen —
   *  `floorplanKey` (the STABLE identity the write itself used) never
   *  changes, see `AlignSession.floorplanKey`'s own doc comment for why. */
  private async _snapshotMapAsFloorplan(): Promise<void> {
    const session = this._alignSession;
    const fs = this._floorplanSession;
    const vac = this._alignVac();
    if (!session || !fs || !vac || this._config.map_mode !== "merged"
      || !this._floorplanSnapshotServiceAvailable()) return;
    const entity = this._mapEntityFor(vac);
    if (!entity) return;
    this._floorplanSnapshotBusy = true;
    this._floorplanSnapshotError = "";
    this._placeRoomsResult = null;
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "snapshot_map_as_floorplan",
        { image_entity: entity, name: vac.name || vac.entity },
        undefined, false, true,
      )) as { response?: { path?: string; crop?: CropBox } } | undefined;
      const path = res?.response?.path;
      if (!path) throw new Error("no path in service response");
      const crop = res?.response?.crop;
      const d = fs.draft;
      const image_base: Record<string, unknown> = {
        ...this._withLiveFurniture(fs.rest, crop ? { entity: vac.entity, ...crop } : undefined),
        src: path,
        rotation: Math.round(d.rotation * 100) / 100,
        scale: Math.round(d.scale * 100) / 100,
        offset_x: Math.round(d.offset_x * 100) / 100,
        offset_y: Math.round(d.offset_y * 100) / 100,
        ...(crop ? { crop_box: { entity: vac.entity, ...crop } } : {}),
      };
      // docs/30 §8/§38 §4.2: place this vacuum's own rooms onto the crop we
      // just got back, same as editor.ts's `_placeOwnRooms` — built directly
      // as a `set_floorplan_seat` `rooms` DIFF (geometry + area_id only)
      // rather than a whole re-written array: the override contract has no
      // slot for `icon`/`name` at all (`RoomOverride`, seatedit.ts — the
      // same limitation the Rooms tool's own "Add room" already lives
      // with), so a brand new room lands with just its key/geometry,
      // refinable from the Config editor afterwards like any other
      // Rooms-tool-created room.
      const roomsPayload: Record<string, unknown> = {};
      let placed = 0, added = 0;
      if (crop) {
        const at = this._intAttrs(vac);
        const intRooms: Array<Record<string, any>> = Array.isArray(at?.rooms) ? at!.rooms : [];
        const existingByKey = new Map((this._config.rooms ?? []).map((r) => [r.key, r] as const));
        for (const ir of intRooms) {
          const nm = ir?.name as string | undefined;
          const bp = ir?.bbox_px as { x0: number; y0: number; x1: number; y1: number } | undefined | null;
          if (!nm || !bp) continue;
          const rect = placeRoomInCrop(bp, crop);
          if (!rect) continue;
          roomsPayload[nm] = { ...rect, area_id: existingByKey.get(nm)?.area_id ?? null };
          if (existingByKey.has(nm)) placed++; else added++;
        }
      }
      const entry = this._floorplanSeatsRaw()?.[session.floorplanKey];
      const payload: Record<string, unknown> = { floorplan: session.floorplanKey, image_base };
      if (Object.keys(roomsPayload).length) payload.rooms = roomsPayload;
      if (entry?.room_style) payload.room_style = entry.room_style;
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      // Live picture update — see this method's own doc comment on why
      // `floorplan` (not `floorplanKey`) is what moves here.
      this._alignSession = { ...session, floorplan: path };
      if (this._roomsSession) this._roomsSession = { ...this._roomsSession, floorplan: path };
      const { src: _s, rotation: _r, scale: _sc, offset_x: _ox, offset_y: _oy, ...restAfter } = image_base;
      this._floorplanSession = { ...fs, floorplan: path, rest: restAfter };
      if (crop) this._placeRoomsResult = { placed, added };
      await this._hideMapCascade(session.floorplanKey);
    } catch (err) {
      this._floorplanSnapshotError =
        "Couldn't snapshot this vacuum's map — make sure the anyvac integration " +
        "is updated to at least 0.88.0, then try again.";
      console.warn("[anyvac-card] Floorplan: snapshot_map_as_floorplan failed", err);
    } finally {
      this._floorplanSnapshotBusy = false;
    }
  }

  /** Home-frame equivalent of `_snapshotMapAsFloorplan` above (docs/40 §4.4
   *  Fáze 3, editor.ts's own `_snapshotHomeFrame`) — no `image_entity`: the
   *  backend renders a composite of every vacuum currently registered into
   *  the shared home frame instead of one vacuum's own map. No room
   *  placement afterwards, unlike the map version above — a home-frame
   *  vacuum's rooms are computed LIVE from `bbox_home_px`/`outline_home_px`
   *  every render (`homeFrameCropFor`, seatfit.ts), never a one-shot static
   *  placement, so there is nothing here to diff into a `rooms` override. */
  private async _snapshotHomeFrameAsFloorplan(): Promise<void> {
    const session = this._alignSession;
    const fs = this._floorplanSession;
    if (!session || !fs || this._config.map_mode !== "merged"
      || !this._floorplanSnapshotServiceAvailable()) return;
    this._homeFrameSnapshotBusy = true;
    this._homeFrameSnapshotError = "";
    try {
      const res = (await (this.hass as any).callService(
        "anyvac", "snapshot_map_as_floorplan",
        { frame: "home", name: "home_frame" },
        undefined, false, true,
      )) as {
        response?: { path?: string; frame_id?: string; crop?: CropBox };
      } | undefined;
      const path = res?.response?.path;
      const frameId = res?.response?.frame_id;
      const crop = res?.response?.crop;
      if (!path || !frameId || !crop) throw new Error("incomplete response — integration too old?");
      const d = fs.draft;
      const image_base: Record<string, unknown> = {
        ...this._withLiveFurniture(fs.rest, { frame_id: frameId, ...crop }),
        src: path,
        crop_box: { frame_id: frameId, ...crop },
        rotation: Math.round(d.rotation * 100) / 100,
        scale: Math.round(d.scale * 100) / 100,
        offset_x: Math.round(d.offset_x * 100) / 100,
        offset_y: Math.round(d.offset_y * 100) / 100,
      };
      const entry = this._floorplanSeatsRaw()?.[session.floorplanKey];
      const payload: Record<string, unknown> = { floorplan: session.floorplanKey, image_base };
      if (entry?.room_style) payload.room_style = entry.room_style;
      await this.hass.callService("anyvac", "set_floorplan_seat", payload);
      this._alignSession = { ...session, floorplan: path };
      if (this._roomsSession) this._roomsSession = { ...this._roomsSession, floorplan: path };
      const { src: _s, rotation: _r, scale: _sc, offset_x: _ox, offset_y: _oy, ...restAfter } = image_base;
      this._floorplanSession = { ...fs, floorplan: path, rest: restAfter };
      await this._hideMapCascade(session.floorplanKey);
    } catch (err) {
      this._homeFrameSnapshotError =
        "Couldn't snapshot the home frame — make sure at least two vacuums have a " +
        "home-frame registration (integration ≥ 1.8.0, check the 'registration' " +
        "sensor attribute), then try again.";
      console.warn("[anyvac-card] Floorplan: snapshot_map_as_floorplan (frame: home) failed", err);
    } finally {
      this._homeFrameSnapshotBusy = false;
    }
  }

  /** Calls `anyvac.export_map_guide` (docs/37) for `_alignVac()`'s currently
   *  resolved map image entity — same entity `_snapshotMapAsFloorplan` above
   *  uses. No config side effects at all (docs/37 §2.4): never touches
   *  `image_base`/`hide_map`/`rooms`, so this needs no `set_floorplan_seat`
   *  call and no identity key at all — just a busy/error/result display,
   *  mirroring editor.ts's own `_exportMapGuide`. docs/38 §4.3: when this
   *  floorplan's existing `crop_box` was cut from THIS SAME entity, that
   *  exact crop is sent along so the layers line up with the saved PNG even
   *  if the robot has remapped since; otherwise the backend derives its own. */
  private async _exportGuideLayers(): Promise<void> {
    const fs = this._floorplanSession;
    const vac = this._alignVac();
    if (!fs || !vac || !this._guideExportServiceAvailable()) return;
    const entity = this._mapEntityFor(vac);
    if (!entity) return;
    this._guideExportBusy = true;
    this._guideExportError = "";
    this._guideExportResult = null;
    const cropBox = fs.rest?.crop_box as
      { entity?: string; x0: number; y0: number; x1: number; y1: number } | undefined;
    const sendCrop = cropBox && cropBox.entity === vac.entity
      ? { x0: cropBox.x0, y0: cropBox.y0, x1: cropBox.x1, y1: cropBox.y1 }
      : undefined;
    try {
      const data: Record<string, unknown> = { image_entity: entity, name: vac.name || vac.entity };
      if (sendCrop) data.crop = sendCrop;
      const res = (await (this.hass as any).callService(
        "anyvac", "export_map_guide", data, undefined, false, true,
      )) as {
        response?: { paths?: Record<string, string>; size?: { w: number; h: number } };
      } | undefined;
      const paths = res?.response?.paths;
      const size = res?.response?.size;
      if (!paths || !size || !Object.keys(paths).length) throw new Error("no guide layers in service response");
      this._guideExportResult = { paths, size };
    } catch (err) {
      this._guideExportError =
        "Couldn't export guide layers — make sure the anyvac integration " +
        "is updated to at least 1.4.0, then try again.";
      console.warn("[anyvac-card] Floorplan: export_map_guide failed", err);
    } finally {
      this._guideExportBusy = false;
    }
  }

  /** docs/42 §9 fáze H — the Visual editor's own top-level render (renamed
   *  from `_renderAlignOverlay`, docs/42 §8 bod 2). Owns the portal's outer
   *  chrome (toolbar + tool-switcher row) common to all three tools; the
   *  actual tool body is `_renderSeatTool()` (the only one implemented
   *  through fáze H) or `_renderVePlaceholder()` (Rooms/Floorplan &
   *  Calibrate, fáze I/J). */
  /** docs/44 F7 (V3): the tinted version of a raw map image, once it's
   *  ready (the original until then, and whenever tinting is off, the card
   *  is on `legacy`, the colour isn't a plain hex, or the image can't be
   *  read back). Map URLs change with every map refresh, so the cache is
   *  kept small and its object URLs are released. */
  private _tinted(url: string, color: string): string {
    if (!this._veTint || !this._themed() || !hexToRgb(color)) return url;
    const key = url + "|" + color.toLowerCase();
    const hit = this._tintCache.get(key);
    if (hit) return hit;
    if (hit === null || this._tintPending.has(key)) return url;
    this._tintPending.add(key);
    void tintMapImage(url, color).then((out) => {
      this._tintPending.delete(key);
      this._tintCache.set(key, out);
      while (this._tintCache.size > 12) {
        const [oldKey, oldUrl] = this._tintCache.entries().next().value as [string, string | null];
        this._tintCache.delete(oldKey);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
      }
      if (out) this.requestUpdate();
    });
    return url;
  }

  private _veAvatar(v: VacuumConfig) {
    return v.image
      ? html`<img class="ve-chip-avatar" src=${v.image} alt="" />`
      : html`<span class="ve-chip-avatar ve-chip-avatar--dot" style=${styleMap({ background: this._color(v) })}></span>`;
  }

  private _renderVisualEditor() {
    const session = this._alignSession;
    if (!session) return nothing;
    const vac = this._alignVac();
    if (!vac) return nothing;
    const candidates = this._alignCandidates(this._config.vacuums);
    const readOnly = this._alignReadOnly();
    const canSave = !readOnly && this._alignServiceAvailable();
    const canUndo = session.history.length > 0;
    const canRedo = session.future.length > 0;
    const rs = this._roomsSession;
    const roomsCanUndo = !!rs && rs.history.length > 0;
    const roomsCanRedo = !!rs && rs.future.length > 0;
    const roomsCanSave = !!rs && this._alignServiceAvailable();
    const fs = this._floorplanSession;
    // docs/42 §9 fáze N: a cesta-A floorplan swaps the Geometry sub-tab's
    // free-drag gizmo for the Re-crop tool (`_recropEligible`) — its own
    // undo/redo/reset/save history lives in `_recropHistory`/`_recropFuture`/
    // `_recropDraft` instead of `fs.history`/`fs.future`/`fs.draft`.
    const isRecrop = !!fs && this._recropEligible(fs);
    const floorCanUndo = isRecrop ? this._recropHistory.length > 0 : (!!fs && fs.history.length > 0);
    const floorCanRedo = isRecrop ? this._recropFuture.length > 0 : (!!fs && fs.future.length > 0);
    const floorCanSave = !!fs && this._alignServiceAvailable();
    // docs/42 §9 fáze J2: the calibration sub-view's own Save gate — at
    // least 2 complete point-pairs, same as editor.ts's own `pairs >= 2`.
    const fc = this._floorCalib;
    const calibPairs = fc ? Math.min(fc.rawPts.length, fc.floorPts.length) : 0;
    const calibCanSave = calibPairs >= 2 && this._alignServiceAvailable() && !this._alignReadOnly();
    // docs/42 §9 fáze J3: the "Home frame" sub-view's own Save gate — only
    // meaningful once a manual click flow is actually in progress (the
    // landing view's own buttons — "Calibrate against home frame", the two
    // fiducial steps — are inline side-panel actions, not this shared
    // toolbar Save).
    const hc = this._homeCalib;
    const homeCalibPairs = hc ? Math.min(hc.homePts.length, hc.floorPts.length) : 0;
    const homeCalibCanSave = !!hc && homeCalibPairs >= 2 && this._alignServiceAvailable();
    const tier = session.nudgeTier;
    const tierBtn = (t: NudgeTier, label: string, title: string) => html`
      <button class="align-tier-btn ${tier === t ? "on" : ""}" title=${title}
        @click=${() => this._alignSetNudgeTier(t)}>${label}</button>`;
    const toolTab = (tool: VisualEditorTool, label: string, icon: string) => html`
      <button class="ve-tool-tab ${this._veTool === tool ? "on" : ""}" role="tab"
        aria-selected=${this._veTool === tool ? "true" : "false"} title=${label}
        @click=${() => this._setVeTool(tool)}><ha-icon icon=${icon}></ha-icon><span>${label}</span></button>`;
    // docs/44 F7: one top bar — vacuum chips (with avatars) left, the tool
    // tabs in the middle, the active tool's actions + Cancel/Save right.
    return html`
      <div class="align-overlay ${this._rootClasses()}" tabindex="0" role="dialog" aria-label="Visual editor — ${vac.name ?? vac.entity}"
        @keydown=${(e: KeyboardEvent) => this._alignKeyDown(e)}>
        <div class="align-toolbar ve-topbar">
          <div class="align-vac-picker">
            ${candidates.length > 1 ? candidates.map((v) => html`
              <button class="align-vac-chip ${v.entity === vac.entity ? "on" : ""}"
                aria-pressed=${v.entity === vac.entity ? "true" : "false"}
                @click=${() => {
                  // Switching vacuum via this chip keeps whatever tool is
                  // currently open (docs/42 §8 bod 4 only covers a FRESH entry
                  // via the entry button — `_openAlign` itself always reloads
                  // from localStorage, so that reload is overridden right back
                  // here for the switch-in-place case).
                  const tool = this._veTool;
                  this._closeAlign(); this._openAlign(v);
                  this._veTool = tool;
                  if (tool === "rooms") this._openRooms();
                  if (tool === "floorplan") this._openFloorplan();
                  if (tool === "furniture") this._openFurniture();
                }}>
                ${this._veAvatar(v)}<span>${v.name ?? v.entity}</span>
              </button>
            `) : html`<span class="align-vac-chip align-vac-chip--static on">${this._veAvatar(vac)}<span>${vac.name ?? vac.entity}</span></span>`}
          </div>
          <div class="ve-tool-row" role="tablist" aria-label="Tool">
            ${toolTab("seat", "Seat & Appearance", "mdi:vector-square-edit")}
            ${toolTab("rooms", "Rooms", "mdi:select-group")}
            ${toolTab("floorplan", "Floorplan & Calibrate", "mdi:image-edit-outline")}
            ${toolTab("furniture", "Furniture", "mdi:sofa-outline")}
          </div>
          <div class="ve-topbar-actions">
          ${this._veTool === "seat" ? html`
            <div class="align-tier-group" title="Nudge step size — hold Ctrl for Fine, Shift for Jump">
              ${tierBtn("fine", "Fine", "Fine step (0,1×) — or hold Ctrl")}
              ${tierBtn("normal", "Step", "Normal step (1×)")}
              ${tierBtn("jump", "Jump", "Jump step (10×) — or hold Shift")}
            </div>
            <button class="align-btn" title="Undo (Ctrl+Z)" ?disabled=${!canUndo} @click=${() => this._alignUndo()}>
              <ha-icon icon="mdi:undo"></ha-icon>
            </button>
            <button class="align-btn" title="Redo (Ctrl+Y)" ?disabled=${!canRedo} @click=${() => this._alignRedo()}>
              <ha-icon icon="mdi:redo"></ha-icon>
            </button>
            <button class="align-btn" title="Rotate view 90°" @click=${() => this._alignRotateView()}>
              <ha-icon icon="mdi:screen-rotation"></ha-icon>
            </button>
            <button class="align-btn" title="Reset to the values the editor was opened with"
              ?disabled=${readOnly} @click=${() => this._alignReset()}>
              <ha-icon icon="mdi:restore"></ha-icon>
            </button>
            <button class="align-btn ${this._alignCopiedFlash ? "align-btn--flash" : ""}"
              title="Copy as YAML (map:/appearance: blocks, paste into the card config)" @click=${() => this._alignCopyYaml()}>
              <ha-icon icon=${this._alignCopiedFlash ? "mdi:check" : "mdi:content-copy"}></ha-icon>
            </button>
          ` : nothing}
          ${this._veTool === "rooms" ? html`
            <button class="align-btn" title="Undo" ?disabled=${!roomsCanUndo} @click=${() => this._roomsUndo()}>
              <ha-icon icon="mdi:undo"></ha-icon>
            </button>
            <button class="align-btn" title="Redo" ?disabled=${!roomsCanRedo} @click=${() => this._roomsRedo()}>
              <ha-icon icon="mdi:redo"></ha-icon>
            </button>
            <button class="align-btn" title="Rotate view 90°" @click=${() => this._alignRotateView()}>
              <ha-icon icon="mdi:screen-rotation"></ha-icon>
            </button>
            <button class="align-btn" title="Reset to the values this tab was opened with" @click=${() => this._roomsReset()}>
              <ha-icon icon="mdi:restore"></ha-icon>
            </button>
            <button class="align-btn ${this._roomsCopiedFlash ? "align-btn--flash" : ""}"
              title="Copy as YAML (rooms: block, paste into the card config)" @click=${() => this._roomsCopyYaml()}>
              <ha-icon icon=${this._roomsCopiedFlash ? "mdi:check" : "mdi:content-copy"}></ha-icon>
            </button>
          ` : nothing}
          ${this._veTool === "furniture" && this._furnSession ? html`
            <button class="align-btn" title="Undo (Ctrl+Z)" ?disabled=${!this._furnSession.history.length} @click=${() => this._furnUndo()}>
              <ha-icon icon="mdi:undo"></ha-icon>
            </button>
            <button class="align-btn" title="Redo (Ctrl+Y)" ?disabled=${!this._furnSession.future.length} @click=${() => this._furnRedo()}>
              <ha-icon icon="mdi:redo"></ha-icon>
            </button>
            <button class="align-btn" title="Rotate view 90°" @click=${() => this._alignRotateView()}>
              <ha-icon icon="mdi:screen-rotation"></ha-icon>
            </button>
            <button class="align-btn" title="Reset to the values this tab was opened with" @click=${() => this._furnReset()}>
              <ha-icon icon="mdi:restore"></ha-icon>
            </button>
            <button class="align-btn ${this._furnCopiedFlash ? "align-btn--flash" : ""}"
              title="Copy as YAML (image_base.furniture: block, paste into the card config)" @click=${() => this._furnCopyYaml()}>
              <ha-icon icon=${this._furnCopiedFlash ? "mdi:check" : "mdi:content-copy"}></ha-icon>
            </button>
          ` : nothing}
          ${this._veTool === "floorplan" && fs && this._floorplanMode === "geo" ? html`
            <button class="align-btn" title="Undo (Ctrl+Z)" ?disabled=${!floorCanUndo}
              @click=${() => isRecrop ? this._recropUndo() : this._floorGeoUndo()}>
              <ha-icon icon="mdi:undo"></ha-icon>
            </button>
            <button class="align-btn" title="Redo (Ctrl+Y)" ?disabled=${!floorCanRedo}
              @click=${() => isRecrop ? this._recropRedo() : this._floorGeoRedo()}>
              <ha-icon icon="mdi:redo"></ha-icon>
            </button>
            <button class="align-btn" title="Rotate view 90°" @click=${() => this._alignRotateView()}>
              <ha-icon icon="mdi:screen-rotation"></ha-icon>
            </button>
            <button class="align-btn" title="Reset to the values this tab was opened with"
              @click=${() => isRecrop ? this._recropReset() : this._floorplanReset()}>
              <ha-icon icon="mdi:restore"></ha-icon>
            </button>
            <button class="align-btn ${this._floorplanCopiedFlash ? "align-btn--flash" : ""}"
              title=${isRecrop ? "Copy as YAML (image_base.crop_box: block, paste into the card config)"
                : "Copy as YAML (image_base: block, paste into the card config)"}
              @click=${() => isRecrop ? this._recropCopyYaml() : this._floorplanCopyYaml()}>
              <ha-icon icon=${this._floorplanCopiedFlash ? "mdi:check" : "mdi:content-copy"}></ha-icon>
            </button>
          ` : nothing}
          ${this._veTool === "floorplan" && fs && this._floorplanMode === "calib" ? html`
            <button class="align-btn" title="Rotate view 90°" @click=${() => this._alignRotateView()}>
              <ha-icon icon="mdi:screen-rotation"></ha-icon>
            </button>
          ` : nothing}
          ${this._veTool === "floorplan" && fs && this._floorplanMode === "home" ? html`
            <button class="align-btn" title="Rotate view 90°" @click=${() => this._alignRotateView()}>
              <ha-icon icon="mdi:screen-rotation"></ha-icon>
            </button>
          ` : nothing}
          <button class="align-btn align-close-btn" title="Cancel" @click=${() => this._alignCancel()}>
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
          ${this._veTool === "seat" ? html`
            <button class="align-btn align-save-btn" ?disabled=${!canSave}
              title=${canSave ? "Save" : readOnly ? "Read-only — aligned by home frame" : "Update the AnyVac integration to 2.0.0 — or Copy YAML"}
              @click=${() => this._alignSave()}>
              <ha-icon icon="mdi:content-save"></ha-icon><span>Save</span>
            </button>
          ` : nothing}
          ${this._veTool === "rooms" ? html`
            <button class="align-btn align-save-btn" ?disabled=${!roomsCanSave}
              title=${roomsCanSave ? "Save" : "Update the AnyVac integration to 2.0.0 — or Copy YAML"}
              @click=${() => this._roomsSave()}>
              <ha-icon icon="mdi:content-save"></ha-icon><span>Save</span>
            </button>
          ` : nothing}
          ${this._veTool === "furniture" && this._furnSession ? html`
            <button class="align-btn align-save-btn" ?disabled=${!this._alignServiceAvailable() || !this._furnHasUnsavedChanges()}
              title=${this._alignServiceAvailable() ? "Save" : "Update the AnyVac integration — or Copy YAML"}
              @click=${() => this._furnSave()}>
              <ha-icon icon="mdi:content-save"></ha-icon><span>Save</span>
            </button>
          ` : nothing}
          ${this._veTool === "floorplan" && fs && this._floorplanMode === "geo" ? html`
            <button class="align-btn align-save-btn" ?disabled=${!floorCanSave}
              title=${floorCanSave ? "Save" : "Update the AnyVac integration to 2.0.0 — or Copy YAML"}
              @click=${() => isRecrop ? this._recropSave() : this._floorplanSave()}>
              <ha-icon icon="mdi:content-save"></ha-icon><span>Save</span>
            </button>
          ` : nothing}
          ${this._veTool === "floorplan" && fs && this._floorplanMode === "calib" ? html`
            <button class="align-btn align-save-btn" ?disabled=${!calibCanSave}
              title=${calibCanSave ? "Save calibrated seat"
                : this._alignReadOnly() ? "Read-only — aligned by home frame"
                : calibPairs < 2 ? "Click at least 2 point pairs first"
                : "Update the AnyVac integration to 2.0.0"}
              @click=${() => this._floorCalibSave()}>
              <ha-icon icon="mdi:content-save"></ha-icon><span>Save</span>
            </button>
          ` : nothing}
          ${this._veTool === "floorplan" && fs && this._floorplanMode === "home" && this._homeCalib ? html`
            <button class="align-btn align-save-btn" ?disabled=${!homeCalibCanSave}
              title=${homeCalibCanSave ? "Save calibration"
                : homeCalibPairs < 2 ? "Click at least 2 point pairs first"
                : "Update the AnyVac integration to 2.0.0"}
              @click=${() => this._finishHomeCalibration()}>
              <ha-icon icon="mdi:content-save"></ha-icon><span>Save</span>
            </button>
          ` : nothing}
          </div>
        </div>
        ${this._veTool === "seat" ? this._renderSeatTool(session, vac)
          : this._veTool === "rooms" ? this._renderRoomsTool(session, vac)
          : this._veTool === "furniture" ? this._renderFurnitureTool(session, vac)
          : fs ? this._renderFloorplanTool(fs)
          : this._renderVePlaceholder(
              this._config.map_mode !== "merged"
                ? "Only available for a shared (merged-mode) floorplan right now — this config's own per-vacuum image_base stays editable from the Config editor's Vacuums tab → Map & floorplan section."
                : "No card-level floorplan image to edit — set one from the Config editor's Global tab → Floorplan section first.",
            )}
        ${this._alignCancelConfirm ? html`
          <div class="align-confirm-backdrop">
            <div class="align-confirm-panel">
              <div class="align-confirm-title">Discard changes?</div>
              <div class="align-confirm-body">
                ${this._veToolSwitchTarget
                  ? "The edits you made in this tab haven't been saved."
                  : "The edits you made in this session haven't been saved."}
              </div>
              <div class="align-confirm-actions">
                <button class="align-btn align-confirm-keep" @click=${() => this._alignDismissCancelConfirm()}>Keep editing</button>
                <button class="align-btn align-confirm-discard" @click=${() => this._alignConfirmDiscard()}>Discard</button>
              </div>
            </div>
          </div>
        ` : nothing}
      </div>
    `;
  }

  /** docs/42 §9 fáze H — the ONLY implemented Visual editor tool: today's
   *  seat gizmo/side-panel body (unchanged from the pre-fáze-H overlay)
   *  plus the Appearance section moved here from the Config editor's Maps
   *  tab (docs/42 §3/§9 — same `_intAttrs`-gated availability the rest of
   *  this tool already has, per docs/42 §8 bod 3: Appearance gating is the
   *  same as Seat gating, no separate check needed). */
  private _renderSeatTool(session: AlignSession, vac: VacuumConfig) {
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const others = this._config.vacuums.filter(
      (v) => v.entity !== vac.entity && resolveImageBaseSrc(this._config, v) === session.floorplan && this._intAttrs(v),
    );
    // Match by `src` against the identity captured at `_openAlign` time
    // rather than re-deriving merged-vs-split precedence here (docs/14 rule
    // 1 — `resolveImageBaseSrc` already owns that logic; this only needs
    // to find WHICH `image_base` object produced the src it returned).
    const ib = this._config.image_base?.src === session.floorplan
      ? this._config.image_base
      : (this._config.vacuums.find((v) => v.image_base?.src === session.floorplan)?.image_base ?? vac.image_base);
    const mapEnt = this._mapEntityFor(vac);
    const mapUrl = mapEnt ? this._mapUrl(mapEnt) : null;
    const reachUrl = this._hasReach(vac);
    const draft = session.draft;
    const appearance = session.appearanceDraft;
    // Live preview (docs/42 §9 fáze H): the paths/marker layer reads its
    // colours/widths/robot-image straight off the `vac` object it's given
    // (`_renderIntegrationOverlay`, docs/14 rule 1 — no second copy of that
    // logic here), so spreading the in-progress appearance draft onto a
    // copy of `vac` is enough to preview every field that layer actually
    // uses (path/mop colours+widths, robot image/size/rotation). `hide_map`/
    // `overlay_opacity`/`overlay_blend` affect the MAIN dashboard's own
    // raw-map image styling, not this overlay's independent layer-opacity
    // sliders below, so there is nothing further to preview for those here.
    const previewVac: VacuumConfig = {
      ...vac, ...appearance,
      path_color: appearance.path_color ?? undefined,
      mop_path_color: appearance.mop_path_color ?? undefined,
    };
    const aspect = this._alignMapAspect(vac);
    // The box wraps the CONTENT (union of room bboxes), not the whole image
    // canvas — Roborock pads the map with lots of empty space, which put
    // every handle far away from the actual home (field report 2026-10-08).
    const cb = this._alignContentBox(vac);
    const corner = (u: number, v: number) => this._alignCornerPct(
      draft, cb.x0 + u * (cb.x1 - cb.x0), cb.y0 + v * (cb.y1 - cb.y0), wrapW, wrapH, aspect);
    const nw = corner(0, 0), ne = corner(1, 0), sw = corner(0, 1), se = corner(1, 1);
    const nMid = corner(0.5, 0), sMid = corner(0.5, 1), wMid = corner(0, 0.5), eMid = corner(1, 0.5);
    const centre = corner(0.5, 0.5);
    // 18 % of the content's WIDTH above its top edge, whatever its proportions.
    const rotateHandle = corner(0.5, -0.18 * ((cb.x1 - cb.x0) / (cb.y1 - cb.y0)) / aspect);
    const readOnly = this._alignReadOnly();
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._alignBgPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._alignBgPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._alignBgPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._alignBgPointerUp(e)}>
            <div class="align-scene" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              ${ib?.src ? html`<img class="align-floorplan-img" src=${ib.src} alt="Floorplan"
                  @load=${this._onFloorplanLoad}
                  style=${styleMap({
                    opacity: String(session.layers.floor),
                    transform: "translate(" + (ib.offset_x ?? 0) + "%," + (ib.offset_y ?? 0) + "%) rotate(" + (ib.rotation ?? 0) + "deg) scale(" + ((ib.scale ?? 100) / 100) + ")",
                  })} />` : nothing}
              ${others.map((v) => {
                const gm = this._mapEntityFor(v);
                const gUrl = gm ? this._tinted(this._mapUrl(gm), this._color(v)) : null;
                const gs = this._effectiveSeat(v);
                return html`
                  <div class="align-ghost">
                    ${gUrl ? html`<img class="align-seat-img" src=${gUrl} alt=""
                        style=${styleMap({
                          left: (50 + gs.offset_x) + "%", top: (50 + gs.offset_y) + "%", width: gs.scale + "%",
                          transform: "translate(-50%,-50%) " + seatRotateScaleCss(gs.rotation, gs.scale, gs.scaleY),
                        })} />` : nothing}
                    ${this._renderIntegrationOverlay(v, gs, "both")}
                  </div>`;
              })}
              <div class="align-seat-layer ${readOnly ? "align-seat-layer--readonly" : ""}"
                @pointerdown=${(e: PointerEvent) => this._alignStartGesture(e, "drag")}
                @pointermove=${(e: PointerEvent) => this._alignGestureMove(e)}
                @pointerup=${(e: PointerEvent) => this._alignGestureEnd(e)}
                @pointercancel=${(e: PointerEvent) => this._alignGestureEnd(e)}>
                ${mapUrl ? html`<img class="align-seat-img" src=${this._tinted(mapUrl, this._color(vac))} alt="Vacuum map"
                    @load=${(e: Event) => this._onAlignMapLoad(e)}
                    style=${styleMap({
                      opacity: String(session.layers.rawMap),
                      left: (50 + draft.offset_x) + "%", top: (50 + draft.offset_y) + "%", width: draft.scale + "%",
                      transform: "translate(-50%,-50%) " + seatRotateScaleCss(draft.rotation, draft.scale, draft.scaleY),
                    })} />` : nothing}
                ${reachUrl && session.layers.reach > 0 ? this._renderReachImg(vac, draft, wrapW, wrapH, "", session.layers.reach) : nothing}
                ${this._renderIntegrationOverlay(previewVac, draft, "both")}
              </div>
              ${readOnly ? html`
                <div class="align-readonly-note">
                  <ha-icon icon="mdi:lock-outline"></ha-icon>
                  <span>aligned by home frame — nothing to adjust</span>
                </div>
              ` : html`
                <svg class="align-gizmo" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <line x1=${centre.x} y1=${centre.y} x2=${rotateHandle.x} y2=${rotateHandle.y} class="align-gizmo-arm" />
                  <polygon points="${nw.x},${nw.y} ${ne.x},${ne.y} ${se.x},${se.y} ${sw.x},${sw.y}" class="align-gizmo-box" />
                </svg>
                ${([["nw", nw], ["ne", ne], ["se", se], ["sw", sw]] as const).map(([key, pos]) => html`
                  <div class="align-handle align-handle--corner" data-corner=${key}
                    style=${styleMap({ left: pos.x + "%", top: pos.y + "%" })}
                    @pointerdown=${(e: PointerEvent) => {
                      const opp = key === "nw" ? se : key === "ne" ? sw : key === "se" ? nw : ne;
                      this._alignStartGesture(e, "scale", opp);
                    }}
                    @pointermove=${(e: PointerEvent) => this._alignGestureMove(e)}
                    @pointerup=${(e: PointerEvent) => this._alignGestureEnd(e)}
                    @pointercancel=${(e: PointerEvent) => this._alignGestureEnd(e)}>
                  </div>
                `)}
                ${([
                  ["n", nMid, sMid, "stretchY", 90, "mdi:arrow-up-down"],
                  ["s", sMid, nMid, "stretchY", 90, "mdi:arrow-up-down"],
                  ["w", wMid, eMid, "stretchX", 0, "mdi:arrow-left-right"],
                  ["e", eMid, wMid, "stretchX", 0, "mdi:arrow-left-right"],
                ] as const).map(([key, pos, opp, kind, baseAxisDeg, icon]) => html`
                  <div class="align-handle align-handle--side align-handle--${key}" data-side=${key}
                    title=${(kind === "stretchX" ? "Scale X" : "Scale Y") + " — opposite edge stays put (hold Alt to scale from the centre)"}
                    style=${styleMap({
                      left: pos.x + "%", top: pos.y + "%",
                      cursor: this._alignResizeCursor(baseAxisDeg, draft.rotation + this._alignView.rot),
                    })}
                    @pointerdown=${(e: PointerEvent) => this._alignStartGesture(e, kind, opp, centre)}
                    @pointermove=${(e: PointerEvent) => this._alignGestureMove(e)}
                    @pointerup=${(e: PointerEvent) => this._alignGestureEnd(e)}
                    @pointercancel=${(e: PointerEvent) => this._alignGestureEnd(e)}>
                    <ha-icon icon=${icon} style=${styleMap({ transform: "rotate(" + draft.rotation + "deg)" })}></ha-icon>
                  </div>
                `)}
                <div class="align-axis-hint align-axis-hint--x" title="Offset X"
                  style=${styleMap({ left: (centre.x + 7) + "%", top: centre.y + "%" })}>
                  <ha-icon icon="mdi:arrow-left-right"></ha-icon>
                </div>
                <div class="align-axis-hint align-axis-hint--y" title="Offset Y"
                  style=${styleMap({ left: centre.x + "%", top: (centre.y - 7) + "%" })}>
                  <ha-icon icon="mdi:arrow-up-down"></ha-icon>
                </div>
                <div class="align-handle align-handle--rotate"
                  style=${styleMap({ left: rotateHandle.x + "%", top: rotateHandle.y + "%" })}
                  @pointerdown=${(e: PointerEvent) => this._alignStartGesture(e, "rotate", centre)}
                  @pointermove=${(e: PointerEvent) => this._alignGestureMove(e)}
                  @pointerup=${(e: PointerEvent) => this._alignGestureEnd(e)}
                  @pointercancel=${(e: PointerEvent) => this._alignGestureEnd(e)}>
                  <ha-icon icon="mdi:rotate-3d-variant"></ha-icon>
                </div>
              `}
            </div>
          </div>
          <div class="align-side-panel">
            <div class="align-field-row align-field-row--opacity">
              <label>Floorplan<span>%</span></label>
              <input type="range" min="0" max="100" step="5"
                .value=${String(Math.round(session.layers.floor * 100))}
                @input=${(e: Event) => this._alignSetLayerOpacity("floor", (e.target as HTMLInputElement).value)}
                @change=${() => this._alignRefocusOverlay()} />
            </div>
            <div class="align-field-row align-field-row--opacity">
              <label>Vacuum map<span>%</span></label>
              <input type="range" min="0" max="100" step="5"
                .value=${String(Math.round(session.layers.rawMap * 100))}
                @input=${(e: Event) => this._alignSetLayerOpacity("rawMap", (e.target as HTMLInputElement).value)}
                @change=${() => this._alignRefocusOverlay()} />
            </div>
            ${reachUrl ? html`
              <div class="align-field-row align-field-row--opacity" title="Where this vacuum's body has been in its last complete clean of each room — line its edges up with the walls, the holes are furniture">
                <label>Reach<span>%</span></label>
                <input type="range" min="0" max="100" step="5"
                  .value=${String(Math.round(session.layers.reach * 100))}
                  @input=${(e: Event) => this._alignSetLayerOpacity("reach", (e.target as HTMLInputElement).value)}
                  @change=${() => this._alignRefocusOverlay()} />
              </div>` : nothing}
            ${this._themed() ? html`
              <div class="align-field-row align-field-row--check">
                <label title="Each vacuum's map in its own colour, background removed — easier to see what lines up with what">
                  <input type="checkbox" .checked=${this._veTint}
                    @change=${(e: Event) => { this._veTint = (e.target as HTMLInputElement).checked; this._alignRefocusOverlay(); }} />
                  Tint maps in vacuum colour
                </label>
              </div>` : nothing}
            <div class="align-field-row">
              <label>Rotation<span>°</span></label>
              <input type="number" step="0.1" .value=${String(Math.round(draft.rotation * 100) / 100)}
                ?disabled=${readOnly} @change=${(e: Event) => this._alignSetField("rotation", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Scale${draft.scaleY != null ? this._alignFieldArrow(true, draft.rotation + this._alignView.rot) : nothing}<span>%</span></label>
              <input type="number" step="0.1" min="1" .value=${String(Math.round(draft.scale * 100) / 100)}
                ?disabled=${readOnly} @change=${(e: Event) => this._alignSetField("scale", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row align-field-row--check">
              <label>
                <input type="checkbox" .checked=${draft.scaleY != null} ?disabled=${readOnly}
                  @change=${(e: Event) => this._alignToggleScaleY((e.target as HTMLInputElement).checked)} />
                Independent Y scale
              </label>
            </div>
            ${draft.scaleY != null ? html`
              <div class="align-field-row">
                <label>Scale${this._alignFieldArrow(false, draft.rotation + this._alignView.rot)}<span>%</span></label>
                <input type="number" step="0.1" min="1" .value=${String(Math.round(draft.scaleY * 100) / 100)}
                  ?disabled=${readOnly} @change=${(e: Event) => this._alignSetField("scaleY", (e.target as HTMLInputElement).value)} />
              </div>
            ` : nothing}
            <div class="align-field-row">
              <label>Offset${this._alignFieldArrow(true, this._alignView.rot)}<span>%</span></label>
              <input type="number" step="0.01" .value=${String(Math.round(draft.offset_x * 10000) / 10000)}
                ?disabled=${readOnly} @change=${(e: Event) => this._alignSetField("offset_x", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Offset${this._alignFieldArrow(false, this._alignView.rot)}<span>%</span></label>
              <input type="number" step="0.01" .value=${String(Math.round(draft.offset_y * 10000) / 10000)}
                ?disabled=${readOnly} @change=${(e: Event) => this._alignSetField("offset_y", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-side-panel-divider"></div>
            <div class="section-title">Appearance</div>
            <div class="align-field-row align-field-row--check">
              <label>
                <input type="checkbox" .checked=${!!appearance.hide_map} ?disabled=${readOnly}
                  @change=${(e: Event) => this._alignSetAppearanceField("hide_map", (e.target as HTMLInputElement).checked)} />
                Hide vacuum map (show only floorplan + robot/path)
              </label>
            </div>
            <div class="align-field-row align-field-row--opacity">
              <label>Overlay opacity<span>%</span></label>
              <input type="range" min="0" max="100" step="5"
                ?disabled=${readOnly} .value=${String(appearance.overlay_opacity ?? 55)}
                @input=${(e: Event) => this._alignSetAppearanceField("overlay_opacity", Number((e.target as HTMLInputElement).value))} />
            </div>
            <div class="align-field-row">
              <label>Overlay blend</label>
              <select ?disabled=${readOnly} .value=${appearance.overlay_blend ?? "normal"}
                @change=${(e: Event) => this._alignSetAppearanceField("overlay_blend", (e.target as HTMLSelectElement).value)}>
                <option value="normal">normal</option>
                <option value="lighten">lighten</option>
                <option value="screen">screen</option>
                <option value="plus-lighter">plus-lighter</option>
              </select>
            </div>
            ${this._veHexColorField("Path colour", appearance.path_color ?? undefined, readOnly,
              (v) => this._alignSetAppearanceField("path_color", v || null), this._color(vac))}
            <div class="align-field-row align-field-row--opacity">
              <label>Path width<span>%</span></label>
              <input type="range" min="20" max="300" step="10"
                ?disabled=${readOnly} .value=${String(appearance.path_width ?? 100)}
                @input=${(e: Event) => this._alignSetAppearanceField("path_width", Number((e.target as HTMLInputElement).value))} />
            </div>
            ${this._veHexColorField("Mop band colour", appearance.mop_path_color ?? undefined, readOnly,
              (v) => this._alignSetAppearanceField("mop_path_color", v || null), "#40a9ff")}
            <div class="align-field-row align-field-row--opacity">
              <label>Mop band opacity<span>%</span></label>
              <input type="range" min="0" max="100" step="5"
                ?disabled=${readOnly} .value=${String(appearance.mop_band_opacity ?? 28)}
                @input=${(e: Event) => this._alignSetAppearanceField("mop_band_opacity", Number((e.target as HTMLInputElement).value))} />
            </div>
            <div class="align-field-row align-field-row--opacity">
              <label>Mop band width<span>%</span></label>
              <input type="range" min="20" max="400" step="10"
                ?disabled=${readOnly} .value=${String(appearance.mop_band_width ?? 100)}
                @input=${(e: Event) => this._alignSetAppearanceField("mop_band_width", Number((e.target as HTMLInputElement).value))} />
            </div>
            ${vac.image ? html`
              <div class="align-field-row align-field-row--check">
                <label>
                  <input type="checkbox" .checked=${!!appearance.robot_image_on_map} ?disabled=${readOnly}
                    @change=${(e: Event) => this._alignSetAppearanceField("robot_image_on_map", (e.target as HTMLInputElement).checked)} />
                  Robot image on map (uses status image)
                </label>
              </div>
              ${appearance.robot_image_on_map ? html`
                <div class="align-field-row align-field-row--opacity">
                  <label>Robot image size<span>%</span></label>
                  <input type="range" min="40" max="220" step="10"
                    ?disabled=${readOnly} .value=${String(appearance.robot_size ?? 100)}
                    @input=${(e: Event) => this._alignSetAppearanceField("robot_size", Number((e.target as HTMLInputElement).value))} />
                </div>
                <div class="align-field-row align-field-row--opacity">
                  <label>Robot image rotation<span>°</span></label>
                  <input type="range" min="-180" max="180" step="15"
                    ?disabled=${readOnly} .value=${String(appearance.robot_image_rotation ?? 0)}
                    @input=${(e: Event) => this._alignSetAppearanceField("robot_image_rotation", Number((e.target as HTMLInputElement).value))} />
                </div>
              ` : nothing}
            ` : nothing}
          </div>
        </div>
    `;
  }

  /** docs/42 §9 fáze I — room rect create/move/resize/delete, area_id, and
   *  the two global border-width sliders. Structurally mirrors
   *  `_renderSeatTool` (`.align-body` = `.align-canvas` + `.align-side-panel`,
   *  same `.align-scene` sharing the view transform) but every gesture is
   *  routed through `_rooms*` rather than `_align*`, and the canvas falls
   *  back to plain view-panning (`_alignBgPointerDown/Move/Up`, via
   *  `_roomsCanvasPointerDown/Move/Up`) whenever no room drag/draw is in
   *  progress. */
  private _renderRoomsTool(session: AlignSession, vac: VacuumConfig) {
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const rs = this._roomsSession;
    if (!rs) return html`<div class="align-body"></div>`;
    // Same floorplan-identity lookup `_renderSeatTool` uses — matched by
    // `src` against the identity captured at `_openAlign` time (docs/14
    // rule 1: `resolveImageBaseSrc` already owns the merged-vs-split
    // precedence, this only finds WHICH `image_base` object produced it).
    const ib = this._config.image_base?.src === session.floorplan
      ? this._config.image_base
      : (this._config.vacuums.find((v) => v.image_base?.src === session.floorplan)?.image_base ?? vac.image_base);
    const style = rs.styleDraft;
    const areas = Object.values((this.hass as any)?.areas ?? {}) as Array<{ area_id: string; name: string }>;
    const selectedKey = rs.selected;
    const selected = selectedKey ? rs.rooms[selectedKey] : undefined;
    const draw = this._roomsDrawGesture;
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._roomsCanvasPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._roomsCanvasPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._roomsCanvasPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._roomsCanvasPointerUp(e)}>
            <div class="align-scene ${rs.drawingNew ? "align-scene--drawing" : ""}" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              ${ib?.src ? html`<img class="align-floorplan-img" src=${ib.src} alt="Floorplan"
                  @load=${this._onFloorplanLoad}
                  style=${styleMap({
                    transform: "translate(" + (ib.offset_x ?? 0) + "%," + (ib.offset_y ?? 0) + "%) rotate(" + (ib.rotation ?? 0) + "deg) scale(" + ((ib.scale ?? 100) / 100) + ")",
                  })} />` : nothing}
              ${Object.entries(rs.rooms).map(([key, d]) => {
                const isSel = key === selectedKey;
                const label = this._roomDisplayName(key);
                return html`
                  <div class="rooms-rect ${isSel ? "rooms-rect--selected" : ""}" title=${label}
                    style=${styleMap({
                      left: d.x + "%", top: d.y + "%", width: d.w + "%", height: d.h + "%",
                      borderWidth: (isSel ? style.border_selected : style.border_normal) + "px",
                    })}
                    @pointerdown=${(e: PointerEvent) => this._roomsStartGesture(e, key, "move")}
                    @pointermove=${(e: PointerEvent) => this._roomsGestureMove(e)}
                    @pointerup=${() => this._roomsGestureEnd()}
                    @pointercancel=${() => this._roomsGestureEnd()}>
                    <span class="rooms-rect-label">${label}</span>
                    ${isSel ? (["nw", "ne", "sw", "se"] as const).map((corner) => html`
                      <div class="align-handle align-handle--corner rooms-handle--${corner}"
                        @pointerdown=${(e: PointerEvent) => this._roomsStartGesture(e, key, "resize", corner)}
                        @pointermove=${(e: PointerEvent) => this._roomsGestureMove(e)}
                        @pointerup=${() => this._roomsGestureEnd()}
                        @pointercancel=${() => this._roomsGestureEnd()}>
                      </div>
                    `) : nothing}
                  </div>`;
              })}
              ${draw ? (() => {
                const a = draw.startPt, b = draw.curPt ?? draw.startPt;
                const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
                const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
                return html`<div class="rooms-rect rooms-rect--drawing"
                  style=${styleMap({ left: x + "%", top: y + "%", width: w + "%", height: h + "%" })}></div>`;
              })() : nothing}
            </div>
          </div>
          <div class="align-side-panel">
            <button class="align-btn ${rs.drawingNew ? "align-btn--armed" : ""}"
              style="width:auto;align-self:flex-start;padding:0 10px;gap:6px" @click=${() => this._roomsArmDraw()}>
              <ha-icon icon="mdi:vector-square-plus"></ha-icon>
              <span>${rs.drawingNew ? "Click-drag on the map…" : "Add room"}</span>
            </button>
            <div class="align-side-panel-divider"></div>
            <div class="section-title">Border width</div>
            <div class="align-field-row">
              <label>Normal<span>px</span></label>
              <input type="number" step="0.5" min="0" max="12" .value=${String(style.border_normal)}
                @change=${(e: Event) => this._roomsSetStyle("border_normal", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Selected<span>px</span></label>
              <input type="number" step="0.5" min="0" max="12" .value=${String(style.border_selected)}
                @change=${(e: Event) => this._roomsSetStyle("border_selected", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-side-panel-divider"></div>
            ${selectedKey && selected ? html`
              <div class="section-title">${this._roomDisplayName(selectedKey)}</div>
              ${(["x", "y", "w", "h"] as const).map((f) => html`
                <div class="align-field-row">
                  <label>${{ x: "Centre X", y: "Centre Y", w: "Width", h: "Height" }[f]}<span>%</span></label>
                  <input type="number" step="0.1" min=${f === "w" || f === "h" ? 1 : 0} max="100"
                    .value=${String(Math.round(selected[f] * 10) / 10)}
                    @change=${(e: Event) => this._roomsSetGeom(selectedKey, f, (e.target as HTMLInputElement).value)} />
                </div>`)}
              ${selected.isNew ? html`
                <div class="align-field-row align-field-row--color">
                  <label>Key</label>
                  <input type="text" class="align-color-text" .value=${selectedKey}
                    @change=${(e: Event) => this._roomsRenameKey(selectedKey, (e.target as HTMLInputElement).value)} />
                </div>
              ` : nothing}
              <div class="align-field-row align-field-row--color">
                <label>Area</label>
                <select class="align-color-text"
                  @change=${(e: Event) => this._roomsSetAreaId(selectedKey, (e.target as HTMLSelectElement).value)}>
                  <option value="">— not mapped —</option>
                  ${[...areas].sort((a, b) => a.name.localeCompare(b.name)).map((a) => html`
                    <option value=${a.area_id} ?selected=${a.area_id === selected.areaId}>${a.name}</option>
                  `)}
                </select>
              </div>
              ${selected.isNew ? html`
                <button class="align-btn" style="width:auto;align-self:flex-start;padding:0 10px;gap:6px"
                  @click=${() => this._roomsRequestDelete(selectedKey)}>
                  <ha-icon icon="mdi:delete"></ha-icon><span>Delete room</span>
                </button>
              ` : html`<div class="rooms-side-note">A config-defined room's key can't be renamed or deleted here — use the Config editor.</div>`}
            ` : html`<div class="rooms-side-note">Click a room to select it, or "Add room" to draw a new one.</div>`}
          </div>
        </div>
        ${this._roomsDeleteConfirm ? html`
          <div class="align-confirm-backdrop">
            <div class="align-confirm-panel">
              <div class="align-confirm-title">Delete room?</div>
              <div class="align-confirm-body">"${this._roomsDeleteConfirm}" will be removed once you Save.</div>
              <div class="align-confirm-actions">
                <button class="align-btn align-confirm-keep" @click=${() => this._roomsDismissDelete()}>Cancel</button>
                <button class="align-btn align-confirm-discard" @click=${() => this._roomsConfirmDelete()}>Delete</button>
              </div>
            </div>
          </div>
        ` : nothing}
    `;
  }

  /** docs/42 §9 fáze J — Floorplan & Calibrate doesn't exist yet; this is
   *  the toolbar's third state until it does (docs/42 §9 phasing table).
   *  Kept intentionally minimal — a placeholder needs no test coverage
   *  beyond "it renders and doesn't crash". */
  /** docs/42 §9 fáze J1 — the Floorplan & Calibrate tool's geometry gizmo:
   *  drag/rotate/scale `image_base` itself. The mirror image of
   *  `_renderSeatTool`: THERE the floorplan is the fixed reference and one
   *  vacuum's seat is edited; HERE the floorplan is what's edited and every
   *  vacuum sharing it renders as a read-only reference ghost (its own
   *  already-effective seat, `_effectiveSeat` — never touched from this
   *  tool) — same `.align-scene`/`.align-gizmo`/`.align-handle` mechanics
   *  either way (docs/14 rule 1), just swapped which layer gets the gizmo.
   *  No side (stretch) handles and no pinch gesture: `image_base` has no
   *  independent Y scale for either to unlock (`_floorGesture`'s own doc
   *  comment) — corner handles always scale uniformly. */
  /** docs/42 §9 fáze J2 — the Floorplan & Calibrate tool's own entry point:
   *  a small sub-tab row (geometry gizmo / point-pair calibration) above
   *  whichever body is currently showing. Both sub-views share the SAME
   *  `FloorplanEditSession` (calibration only READS `session.floorplan`/
   *  the ghosts list, it never touches `session.draft` — its own state
   *  lives in `_floorCalib`), so there is nothing to seed or tear down on
   *  a pure sub-tab switch beyond what `_setFloorplanMode` already does. */
  private _renderFloorplanTool(session: FloorplanEditSession) {
    const mode = this._floorplanMode;
    const readOnly = this._alignReadOnly();
    // docs/42 §9 fáze J3: the "Home frame" sub-tab only makes sense for a
    // FOREIGN-origin floorplan with a home frame to calibrate against —
    // same gate `_homeCalibEligible`/`_startHomeCalibration` enforce, kept
    // in sync here (docs/14 rule 1) so a disabled/no-op pill never shows up
    // at all instead of sitting there greyed out with nothing to explain
    // why (cesta A's own identity crop already covers this floorplan, or no
    // vacuum currently reports a home-frame registration).
    const homeEligible = this._homeCalibEligible(session);
    // docs/42 §9 fáze N: a cesta-A floorplan (`crop_box.frame_id` set) gets
    // the Re-crop tool under this SAME pill instead of the normal free-drag
    // gizmo — see `_recropEligible`'s own doc comment for why the two are
    // mutually exclusive (a cesta-A floorplan's rooms/markers never consult
    // `image_base`'s rotation/scale/offset at all, so there is nothing for
    // the ordinary gizmo to usefully edit there).
    const recropEligible = this._recropEligible(session);
    return html`
      <div class="ve-subtab-row">
        <button class="ve-subtab ${mode === "geo" ? "on" : ""}"
          @click=${() => this._setFloorplanMode("geo")}>${recropEligible ? "Re-crop" : "Geometry"}</button>
        <button class="ve-subtab ${mode === "calib" ? "on" : ""}" ?disabled=${readOnly}
          title=${readOnly ? "Read-only — aligned by home frame, nothing to calibrate" : ""}
          @click=${() => this._setFloorplanMode("calib")}>Calibrate (2+ points)</button>
        ${homeEligible ? html`
          <button class="ve-subtab ${mode === "home" ? "on" : ""}"
            @click=${() => this._setFloorplanMode("home")}>Home frame</button>
        ` : nothing}
      </div>
      ${mode === "calib" ? this._renderFloorplanCalibTool(session)
        : mode === "home" ? this._renderFloorplanHomeTool(session)
        : recropEligible ? this._renderRecropTool(session)
        : this._renderFloorplanGeoTool(session)}
    `;
  }

  private _renderFloorplanGeoTool(session: FloorplanEditSession) {
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const draft = session.draft;
    // The floorplan <img> fills the whole scene (`.align-floorplan-img`
    // inset:0), so its real box is wrapW × wrapH, not a square.
    const aspect = wrapH / wrapW;
    const corner = (cx: number, cy: number) => this._alignCornerPct(draft, cx, cy, wrapW, wrapH, aspect);
    const nw = corner(0, 0), ne = corner(1, 0), sw = corner(0, 1), se = corner(1, 1);
    const centre = { x: 50 + draft.offset_x, y: 50 + draft.offset_y };
    const rotateHandle = this._alignCornerPct(draft, 0.5, -0.18 / aspect, wrapW, wrapH, aspect);
    const ghosts = this._config.vacuums.filter(
      (v) => resolveImageBaseSrc(this._config, v) === session.floorplan && this._intAttrs(v),
    );
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._alignBgPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._alignBgPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._alignBgPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._alignBgPointerUp(e)}>
            <div class="align-scene" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              ${ghosts.map((v) => {
                const gm = this._mapEntityFor(v);
                const gUrl = gm ? this._tinted(this._mapUrl(gm), this._color(v)) : null;
                const gs = this._effectiveSeat(v);
                return html`
                  <div class="align-ghost">
                    ${gUrl ? html`<img class="align-seat-img" src=${gUrl} alt=""
                        style=${styleMap({
                          left: (50 + gs.offset_x) + "%", top: (50 + gs.offset_y) + "%", width: gs.scale + "%",
                          transform: "translate(-50%,-50%) " + seatRotateScaleCss(gs.rotation, gs.scale, gs.scaleY),
                        })} />` : nothing}
                    ${this._renderIntegrationOverlay(v, gs, "both")}
                  </div>`;
              })}
              <div class="align-seat-layer"
                @pointerdown=${(e: PointerEvent) => this._floorGeoStartGesture(e, "drag")}
                @pointermove=${(e: PointerEvent) => this._floorGeoGestureMove(e)}
                @pointerup=${(e: PointerEvent) => this._floorGeoGestureEnd(e)}
                @pointercancel=${(e: PointerEvent) => this._floorGeoGestureEnd(e)}>
                <img class="align-seat-img" src=${session.floorplan} alt="Floorplan"
                  @load=${this._onFloorplanLoad}
                  style=${styleMap({
                    left: (50 + draft.offset_x) + "%", top: (50 + draft.offset_y) + "%", width: draft.scale + "%",
                    transform: "translate(-50%,-50%) rotate(" + draft.rotation + "deg)",
                  })} />
              </div>
              <svg class="align-gizmo" viewBox="0 0 100 100" preserveAspectRatio="none">
                <line x1=${centre.x} y1=${centre.y} x2=${rotateHandle.x} y2=${rotateHandle.y} class="align-gizmo-arm" />
                <polygon points="${nw.x},${nw.y} ${ne.x},${ne.y} ${se.x},${se.y} ${sw.x},${sw.y}" class="align-gizmo-box" />
              </svg>
              ${([["nw", nw], ["ne", ne], ["se", se], ["sw", sw]] as const).map(([key, pos]) => html`
                <div class="align-handle align-handle--corner" data-corner=${key}
                  style=${styleMap({ left: pos.x + "%", top: pos.y + "%" })}
                  @pointerdown=${(e: PointerEvent) => {
                    const opp = key === "nw" ? se : key === "ne" ? sw : key === "se" ? nw : ne;
                    this._floorGeoStartGesture(e, "scale", opp);
                  }}
                  @pointermove=${(e: PointerEvent) => this._floorGeoGestureMove(e)}
                  @pointerup=${(e: PointerEvent) => this._floorGeoGestureEnd(e)}
                  @pointercancel=${(e: PointerEvent) => this._floorGeoGestureEnd(e)}>
                </div>
              `)}
              <div class="align-axis-hint align-axis-hint--x" title="Offset X"
                style=${styleMap({ left: (centre.x + 7) + "%", top: centre.y + "%" })}>
                <ha-icon icon="mdi:arrow-left-right"></ha-icon>
              </div>
              <div class="align-axis-hint align-axis-hint--y" title="Offset Y"
                style=${styleMap({ left: centre.x + "%", top: (centre.y - 7) + "%" })}>
                <ha-icon icon="mdi:arrow-up-down"></ha-icon>
              </div>
              <div class="align-handle align-handle--rotate"
                style=${styleMap({ left: rotateHandle.x + "%", top: rotateHandle.y + "%" })}
                @pointerdown=${(e: PointerEvent) => this._floorGeoStartGesture(e, "rotate", centre)}
                @pointermove=${(e: PointerEvent) => this._floorGeoGestureMove(e)}
                @pointerup=${(e: PointerEvent) => this._floorGeoGestureEnd(e)}
                @pointercancel=${(e: PointerEvent) => this._floorGeoGestureEnd(e)}>
                <ha-icon icon="mdi:rotate-3d-variant"></ha-icon>
              </div>
            </div>
          </div>
          <div class="align-side-panel">
            <div class="align-field-row">
              <label>Rotation<span>°</span></label>
              <input type="number" step="0.1" .value=${String(Math.round(draft.rotation * 100) / 100)}
                @change=${(e: Event) => this._floorGeoSetField("rotation", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Scale<span>%</span></label>
              <input type="number" step="0.1" min="1" .value=${String(Math.round(draft.scale * 100) / 100)}
                @change=${(e: Event) => this._floorGeoSetField("scale", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Offset ↔<span>%</span></label>
              <input type="number" step="0.01" .value=${String(Math.round(draft.offset_x * 10000) / 10000)}
                @change=${(e: Event) => this._floorGeoSetField("offset_x", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Offset ↕<span>%</span></label>
              <input type="number" step="0.01" .value=${String(Math.round(draft.offset_y * 10000) / 10000)}
                @change=${(e: Event) => this._floorGeoSetField("offset_y", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="rooms-side-note">Drag the floorplan itself, or a corner/rotate handle. Every vacuum
              sharing this floorplan is shown dimmed underneath, unedited, as a reference.</div>
            ${this._renderFloorplanSnapshotSection(session)}
          </div>
        </div>
    `;
  }

  /** docs/42 §9 fáze N (docs/41 §4.5 "cesta A") — replaces
   *  `_renderFloorplanGeoTool`'s free-drag gizmo whenever this floorplan is
   *  cesta-A identity (`_recropEligible`): the NEW file sits fixed at the
   *  scene's own identity placement (never dragged — cesta A never touches
   *  `image_base`'s own rotation/scale/offset, `_recropDraft`'s own doc
   *  comment), and the draggable/scalable layer is instead the OLD ghost
   *  overlay — every home-frame-registered vacuum's rooms/markers, placed
   *  via the STILL-SAVED `crop_box` (`_renderHomeFrameOverlay`, same
   *  function the main dashboard uses, docs/14 rule 1) — which the user
   *  drags/scales as one rigid group until it lines up with the new
   *  picture. `_recropSave` turns that gesture into a corrected `crop_box`
   *  via `recropFromGesture`'s linear inverse; nothing here writes anything
   *  until then. */
  private _renderRecropTool(session: FloorplanEditSession) {
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const draft = this._recropDraft;
    const oldCrop = this._recropOldCrop(session);
    const ghosts = this._recropGhostVacuums();
    const repVac = ghosts[0];
    const rooms = repVac ? this._roomsFor(repVac) : [];
    const corner = (cx: number, cy: number) => this._alignCornerPct(draft, cx, cy, wrapW, wrapH);
    const nw = corner(0, 0), ne = corner(1, 0), sw = corner(0, 1), se = corner(1, 1);
    const scaleHint = oldCrop ? canvasScaleForCrop(this._recropNat, oldCrop) : null;
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._alignBgPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._alignBgPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._alignBgPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._alignBgPointerUp(e)}>
            <div class="align-scene" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              <img class="align-floorplan-img" src=${session.floorplan} alt="Floorplan"
                @load=${(e: Event) => {
                  const im = e.target as HTMLImageElement;
                  if (im.naturalWidth && im.naturalHeight
                    && (this._recropNat?.w !== im.naturalWidth || this._recropNat?.h !== im.naturalHeight)) {
                    this._recropNat = { w: im.naturalWidth, h: im.naturalHeight };
                  }
                }} />
              ${oldCrop && ghosts.length ? html`
                <div class="recrop-ghost"
                  style=${styleMap({
                    transform: `translate(${draft.offset_x}%, ${draft.offset_y}%) scale(${draft.scale / 100})`,
                  })}
                  @pointerdown=${(e: PointerEvent) => this._recropStartGesture(e, "drag")}
                  @pointermove=${(e: PointerEvent) => this._recropGestureMove(e)}
                  @pointerup=${(e: PointerEvent) => this._recropGestureEnd(e)}
                  @pointercancel=${(e: PointerEvent) => this._recropGestureEnd(e)}>
                  ${rooms.map((r) => (r.map_x == null || r.map_y == null || r.map_w == null || r.map_h == null)
                    ? nothing : html`
                    <div class="rooms-rect recrop-rect"
                      style=${styleMap({ left: r.map_x + "%", top: r.map_y + "%", width: r.map_w + "%", height: r.map_h + "%" })}>
                      <span class="rooms-rect-label">${r.name ?? r.key}</span>
                    </div>
                  `)}
                  ${ghosts.map((v) => this._renderHomeFrameOverlay(v, oldCrop, "both"))}
                </div>
                <svg class="align-gizmo" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <polygon points="${nw.x},${nw.y} ${ne.x},${ne.y} ${se.x},${se.y} ${sw.x},${sw.y}" class="align-gizmo-box" />
                </svg>
                ${([["nw", nw], ["ne", ne], ["se", se], ["sw", sw]] as const).map(([key, pos]) => html`
                  <div class="align-handle align-handle--corner" data-corner=${key}
                    style=${styleMap({ left: pos.x + "%", top: pos.y + "%" })}
                    @pointerdown=${(e: PointerEvent) => {
                      const opp = key === "nw" ? se : key === "ne" ? sw : key === "se" ? nw : ne;
                      this._recropStartGesture(e, "scale", opp);
                    }}
                    @pointermove=${(e: PointerEvent) => this._recropGestureMove(e)}
                    @pointerup=${(e: PointerEvent) => this._recropGestureEnd(e)}
                    @pointercancel=${(e: PointerEvent) => this._recropGestureEnd(e)}>
                  </div>
                `)}
              ` : nothing}
            </div>
          </div>
          <div class="align-side-panel">
            ${!oldCrop ? html`
              <div class="rooms-side-note">No usable <code>crop_box</code> found on this floorplan — nothing
                to re-crop.</div>
            ` : !ghosts.length ? html`
              <div class="rooms-side-note">No vacuum is currently registered into this home frame — there's
                nothing live to drag against right now. Re-open this tool once at least one is back online.</div>
            ` : nothing}
            ${this._recropNat && oldCrop ? html`
              <div class="rooms-side-note">
                ${scaleHint == null
                  ? html`⚠️ This file (${this._recropNat.w}×${this._recropNat.h}px) no longer matches its
                      recorded crop (${Math.round(oldCrop.x1 - oldCrop.x0)}×${Math.round(oldCrop.y1 - oldCrop.y0)}px)
                      — it was re-cropped or re-exported at a different extent. Drag/scale the rooms below onto
                      their real spots in the picture, then Save.`
                  : Math.abs(scaleHint - 1) < 0.01
                    ? html`✅ This file still matches its recorded crop exactly.`
                    : html`ℹ️ This file is a ${scaleHint.toFixed(2)}× uniform re-export of its recorded crop —
                        still valid, no re-crop needed.`}
              </div>
            ` : nothing}
            <div class="align-field-row">
              <label>Shift ↔<span>%</span></label>
              <input type="number" step="0.01" .value=${String(Math.round(draft.offset_x * 10000) / 10000)}
                @change=${(e: Event) => this._recropSetField("offset_x", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Shift ↕<span>%</span></label>
              <input type="number" step="0.01" .value=${String(Math.round(draft.offset_y * 10000) / 10000)}
                @change=${(e: Event) => this._recropSetField("offset_y", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="align-field-row">
              <label>Scale<span>%</span></label>
              <input type="number" step="0.1" min="1" .value=${String(Math.round(draft.scale * 100) / 100)}
                @change=${(e: Event) => this._recropSetField("scale", (e.target as HTMLInputElement).value)} />
            </div>
            <div class="rooms-side-note">The picture stays fixed — drag/scale the rooms &amp; robots on top of
              it instead, until they sit exactly where they really are, then Save. This recomputes
              <code>crop_box</code> alone; nothing else about this floorplan changes.</div>
            ${this._renderFloorplanSnapshotSection(session)}
          </div>
        </div>
    `;
  }

  /** docs/42 §9 fáze J4 — the Geometry sub-tab's own "Snapshot" section,
   *  below the geometry fields: re-run either of the two snapshot buttons
   *  (map or home frame) to replace this floorplan's `image_base.src`, or
   *  export guide layers for the currently-selected vacuum's map without
   *  touching config at all. See `_snapshotMapAsFloorplan`'s doc comment for
   *  why this only exists here (a card-level floorplan must already exist)
   *  and never on `_renderVePlaceholder`'s bootstrap screen. */
  private _renderFloorplanSnapshotSection(session: FloorplanEditSession) {
    const vac = this._alignVac();
    const vacName = vac?.name || vac?.entity || "this vacuum";
    const snapshotOk = this._floorplanSnapshotServiceAvailable();
    return html`
      <div class="align-side-panel-divider"></div>
      <div class="section-title">Snapshot / acquisition</div>
      <button class="align-btn" style="width:auto;padding:0 10px;gap:6px"
        ?disabled=${this._floorplanSnapshotBusy || !snapshotOk || !vac || !this._mapEntityFor(vac)}
        @click=${() => this._snapshotMapAsFloorplan()}>
        <ha-icon icon="mdi:camera"></ha-icon>
        <span>${this._floorplanSnapshotBusy ? "Snapshotting…" : `Re-snapshot ${vacName}'s map as floorplan`}</span>
      </button>
      <div class="rooms-side-note">Replaces this floorplan's Image src with a fresh capture of
        ${vacName}'s current map, re-places its own rooms onto the new crop by name, and turns
        "Hide vacuum map" on for every vacuum sharing this floorplan. Geometry above and any
        existing calibration are carried through unchanged — re-align/re-calibrate afterwards
        if the new capture doesn't line up.</div>
      ${this._floorplanSnapshotError ? html`<div class="floor-calib-error">${this._floorplanSnapshotError}</div>` : nothing}
      ${this._placeRoomsResult ? html`
        <div class="rooms-side-note">✅ Rooms placed: <strong>${this._placeRoomsResult.placed}</strong> updated,
          <strong>${this._placeRoomsResult.added}</strong> added.</div>
      ` : nothing}
      <button class="align-btn" style="width:auto;padding:0 10px;gap:6px"
        ?disabled=${this._homeFrameSnapshotBusy || !snapshotOk}
        @click=${() => this._snapshotHomeFrameAsFloorplan()}>
        <ha-icon icon="mdi:home-map-marker"></ha-icon>
        <span>${this._homeFrameSnapshotBusy ? "Snapshotting…" : "Re-snapshot home frame as floorplan"}</span>
      </button>
      <div class="rooms-side-note">Replaces this floorplan's Image src with a fresh composite of every
        vacuum currently registered into the shared home frame. No room placement (home-frame rooms
        compute live) — just the image and its identity crop.</div>
      ${this._homeFrameSnapshotError ? html`<div class="floor-calib-error">${this._homeFrameSnapshotError}</div>` : nothing}
      <div class="align-side-panel-divider"></div>
      <button class="align-btn" style="width:auto;padding:0 10px;gap:6px"
        ?disabled=${this._guideExportBusy || !this._guideExportServiceAvailable() || !vac || !this._mapEntityFor(vac)}
        @click=${() => this._exportGuideLayers()}>
        <ha-icon icon="mdi:layers-outline"></ha-icon>
        <span>${this._guideExportBusy ? "Exporting…" : `Export ${vacName}'s guide layers`}</span>
      </button>
      <div class="rooms-side-note">Renders wall/floor guide layers for a photo overlay in an external
        image editor — no config changes at all.</div>
      ${this._guideExportError ? html`<div class="floor-calib-error">${this._guideExportError}</div>` : nothing}
      ${this._guideExportResult ? html`
        <div class="rooms-side-note">✅ ${Object.keys(this._guideExportResult.paths).length} layer(s) at
          ${this._guideExportResult.size.w}×${this._guideExportResult.size.h}px:
          ${Object.entries(this._guideExportResult.paths).map(([name, path]) => html`
            <div><code>${name}</code>: ${path}</div>
          `)}
        </div>
      ` : nothing}
    `;
  }

  /** docs/42 §9 fáze J2 — canvas-level pointer handlers for the calibration
   *  sub-view, replacing the geometry gizmo's on the SAME `.align-canvas`
   *  element (mirrors `_roomsCanvasPointerDown`'s own "fall back to
   *  background pan unless armed" shape). A tap on the floorplan while
   *  `phase === "floor"` places the next point; everything else — `phase
   *  === "raw"` (nothing to click on the main canvas yet), or a genuine
   *  drag rather than a tap — falls through to the ordinary view pan, so
   *  the user can still zoom/pan to place a point precisely (docs/39 §9's
   *  "bigger preview, less click error") before actually clicking it.
   *  Tap-vs-drag is told apart by total pointer movement against
   *  `HOLD_MOVE_CANCEL_PX`, the same small-threshold idea this file
   *  already uses to tell a deliberate press from an accidental drag
   *  elsewhere (docs/25 §10). */
  private _floorCalibDragStart: { pointerId: number; x0: number; y0: number } | null = null;
  private _floorCalibCanvasPointerDown(e: PointerEvent): void {
    if (!(this._floorplanMode === "calib" && this._floorCalib?.phase === "floor")) {
      this._alignBgPointerDown(e);
      return;
    }
    this._alignRefocusOverlay();
    this._floorCalibDragStart = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY };
    this._alignBgPointerDown(e);
  }
  private _floorCalibCanvasPointerMove(e: PointerEvent): void {
    this._alignBgPointerMove(e);
  }
  private _floorCalibCanvasPointerUp(e: PointerEvent): void {
    const start = this._floorCalibDragStart;
    this._floorCalibDragStart = null;
    this._alignBgPointerUp(e);
    if (!start || start.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.x0, e.clientY - start.y0) <= HOLD_MOVE_CANCEL_PX) {
      this._floorCalibFloorClick(e);
    }
  }

  /** docs/42 §9 fáze J3 — the SAME tap-vs-drag/fall-through-to-pan shape as
   *  `_floorCalibCanvasPointerDown` above, for the "Home frame" sub-view's
   *  own floor click (`_onHomeCalibFloorClick`). A tap only registers while
   *  `_homeCalib?.phase === "floor"` — otherwise (no calibration in
   *  progress, or `phase === "frame"`, nothing to click on THIS canvas yet)
   *  every pointer event falls through to the ordinary view pan. */
  private _homeCalibDragStart: { pointerId: number; x0: number; y0: number } | null = null;
  private _homeCalibCanvasPointerDown(e: PointerEvent): void {
    if (!(this._floorplanMode === "home" && this._homeCalib?.phase === "floor")) {
      this._alignBgPointerDown(e);
      return;
    }
    this._alignRefocusOverlay();
    this._homeCalibDragStart = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY };
    this._alignBgPointerDown(e);
  }
  private _homeCalibCanvasPointerMove(e: PointerEvent): void {
    this._alignBgPointerMove(e);
  }
  private _homeCalibCanvasPointerUp(e: PointerEvent): void {
    const start = this._homeCalibDragStart;
    this._homeCalibDragStart = null;
    this._alignBgPointerUp(e);
    if (!start || start.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.x0, e.clientY - start.y0) <= HOLD_MOVE_CANCEL_PX) {
      this._onHomeCalibFloorClick(e);
    }
  }

  /** docs/42 §9 fáze J2 — the Floorplan & Calibrate tool's calibration
   *  sub-view. The main canvas shows the floorplan at its current
   *  (committed) geometry — no gizmo, view pan/zoom/rotate still work — and
   *  accepts a click once `_floorCalib.phase === "floor"`
   *  (`_floorCalibCanvasPointerDown` above). The reference vacuum's own raw
   *  map gets its own small inset panel in the side column, with its own
   *  plain click mapping (`_floorCalibRawClick`) — it is never part of the
   *  pannable `.align-scene`, so there is no view transform to invert
   *  there, unlike the floorplan click. */
  private _renderFloorplanCalibTool(session: FloorplanEditSession) {
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const draft = session.draft;
    const c = this._floorCalib;
    const vac = this._alignVac();
    const mapEnt = vac ? this._mapEntityFor(vac) : undefined;
    const mapUrl = mapEnt ? this._mapUrl(mapEnt) : null;
    const readOnly = this._alignReadOnly();
    const pairs = c ? Math.min(c.rawPts.length, c.floorPts.length) : 0;
    const preview = c ? this._floorCalibPreview(c) : null;
    const atCap = !!c && c.rawPts.length >= FLOOR_CALIB_MAX_PAIRS;
    const isRaw = !c || c.phase === "raw";
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._floorCalibCanvasPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._floorCalibCanvasPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._floorCalibCanvasPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._floorCalibCanvasPointerUp(e)}>
            <div class="align-scene" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              <img class="align-seat-img" src=${session.floorplan} alt="Floorplan"
                @load=${this._onFloorplanLoad}
                style=${styleMap({
                  left: (50 + draft.offset_x) + "%", top: (50 + draft.offset_y) + "%", width: draft.scale + "%",
                  transform: "translate(-50%,-50%) rotate(" + draft.rotation + "deg)",
                })} />
              ${(c?.floorPts ?? []).map((p, i) => html`
                <div class="calib-marker" style=${styleMap({ left: p.x + "%", top: p.y + "%" })}>${i + 1}</div>
              `)}
            </div>
          </div>
          <div class="align-side-panel">
            ${readOnly ? html`
              <div class="rooms-side-note">Read-only — this vacuum is aligned by the home frame, there's
                nothing to calibrate here.</div>
            ` : !c ? nothing : html`
              <div class="floor-calib-banner ${isRaw ? "floor-calib-banner--raw" : "floor-calib-banner--floor"}">
                ${isRaw
                  ? (atCap
                      ? html`<strong>${FLOOR_CALIB_MAX_PAIRS} points</strong> — that's the max. Save below, or undo a point.`
                      : html`<strong>Point ${pairs + 1}:</strong> click a distinctive spot (e.g. a room corner)
                        on this vacuum's OWN map below.`)
                  : html`<strong>Point ${pairs + 1}:</strong> click the SAME physical point on the floorplan
                    on the left — zoom/pan it first if you need to.`}
                ${preview ? html`<div>Fit error with ${pairs} point${pairs === 1 ? "" : "s"}:
                  <strong>${preview.residual_pct}%</strong></div>` : nothing}
              </div>
              <div class="section-title">This vacuum's own map</div>
              ${mapUrl ? html`
                <div class="floor-calib-inset ${isRaw ? "floor-calib-inset--active" : ""}"
                  @click=${(e: MouseEvent) => this._floorCalibRawClick(e)}>
                  <img src=${mapUrl} alt="Vacuum map"
                    @load=${(e: Event) => {
                      const im = e.target as HTMLImageElement;
                      if (im.naturalWidth && im.naturalHeight
                        && (this._floorCalibRefNat?.w !== im.naturalWidth || this._floorCalibRefNat?.h !== im.naturalHeight)) {
                        this._floorCalibRefNat = { w: im.naturalWidth, h: im.naturalHeight };
                      }
                    }} />
                  ${c.rawPts.map((p, i) => this._floorCalibRefNat ? html`
                    <div class="calib-marker" style=${styleMap({
                      left: (p.x / this._floorCalibRefNat!.w * 100) + "%",
                      top: (p.y / this._floorCalibRefNat!.h * 100) + "%",
                    })}>${i + 1}</div>
                  ` : nothing)}
                </div>
              ` : html`<div class="rooms-side-note">No map image for this vacuum right now.</div>`}
              <div class="align-side-panel-divider"></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                ${(c.rawPts.length > 0 || c.floorPts.length > 0) ? html`
                  <button class="align-btn" style="width:auto;padding:0 10px;gap:6px" @click=${() => this._floorCalibUndoPoint()}>
                    <ha-icon icon="mdi:undo"></ha-icon><span>Undo point</span>
                  </button>
                ` : nothing}
                <button class="align-btn" style="width:auto;padding:0 10px;gap:6px" @click=${() => this._floorCalibCancel()}>
                  <ha-icon icon="mdi:close"></ha-icon><span>Cancel</span>
                </button>
              </div>
              ${this._floorCalibError ? html`
                <div class="floor-calib-error">${this._floorCalibError}</div>
              ` : nothing}
              <div class="align-side-panel-divider"></div>
              <div class="rooms-side-note">Click the SAME physical point twice — once on this vacuum's own
                map, once on the floorplan — for at least 2 pairs (up to ${FLOOR_CALIB_MAX_PAIRS}). More,
                well-spread pairs average out click imprecision. Save writes a manual seat for THIS vacuum
                only — other vacuums sharing this floorplan are unaffected.</div>
            `}
          </div>
        </div>
    `;
  }

  /** docs/40 §5.B/§5.A.2, docs/42 §9 fáze J3 — the "Home frame" sub-view.
   *  Same canvas/side-panel split as `_renderFloorplanCalibTool` (fáze J2's
   *  own ratified design point): the floorplan stays the primary, pannable
   *  main canvas (this tool's persistent editing focus throughout the whole
   *  Floorplan & Calibrate tool), while the home-frame snapshot — the
   *  REFERENCE surface here, playing the role the reference vacuum's own
   *  raw map plays in J2 — gets its own small un-transformed inset panel in
   *  the side column. Three states share this one body: no `_homeCalib` yet
   *  (the landing view — existing calibration status + the two entry
   *  points), `phase === "frame"`/`"floor"` (the manual click flow itself,
   *  same banner/preview/undo/cancel shape J2 uses). */
  private _renderFloorplanHomeTool(session: FloorplanEditSession) {
    const { w: wrapW, h: wrapH } = this._alignSceneSize();
    const draft = session.draft;
    const c = this._homeCalib;
    const ib = this._floorplanCardImageBase();
    const homeAnchors = ib?.home_anchors;
    const pairs = c ? Math.min(c.homePts.length, c.floorPts.length) : 0;
    const preview = c ? this._homeCalibPreview(c) : null;
    const atCap = !!c && c.homePts.length >= FLOOR_CALIB_MAX_PAIRS;
    const isFrame = !c || c.phase === "frame";
    const crop = this._homeCalibCrop;
    return html`
        <div class="align-body">
          <div class="align-canvas"
            @wheel=${(e: WheelEvent) => this._alignWheel(e)}
            @pointerdown=${(e: PointerEvent) => this._homeCalibCanvasPointerDown(e)}
            @pointermove=${(e: PointerEvent) => this._homeCalibCanvasPointerMove(e)}
            @pointerup=${(e: PointerEvent) => this._homeCalibCanvasPointerUp(e)}
            @pointercancel=${(e: PointerEvent) => this._homeCalibCanvasPointerUp(e)}>
            <div class="align-scene" style=${styleMap({
              width: wrapW + "px", height: wrapH + "px",
              transform: this._alignViewTransformCss(),
            })}>
              <img class="align-seat-img" src=${session.floorplan} alt="Floorplan"
                @load=${this._onFloorplanLoad}
                style=${styleMap({
                  left: (50 + draft.offset_x) + "%", top: (50 + draft.offset_y) + "%", width: draft.scale + "%",
                  transform: "translate(-50%,-50%) rotate(" + draft.rotation + "deg)",
                })} />
              ${(c?.floorPts ?? []).map((p, i) => html`
                <div class="calib-marker" style=${styleMap({ left: p.x + "%", top: p.y + "%" })}>${i + 1}</div>
              `)}
            </div>
          </div>
          <div class="align-side-panel">
            ${!c ? html`
              ${homeAnchors?.length ? html`
                <div class="rooms-side-note">Calibrated: <strong>${homeAnchors.length}</strong>
                  anchor point${homeAnchors.length > 1 ? "s" : ""} against frame
                  <code>${ib?.home_anchors_frame_id}</code>
                  <span class="footer-link" style="margin-left:6px" @click=${() => this._clearHomeAnchors()}>Clear</span>
                </div>
              ` : nothing}
              ${this._homeCalibResult ? html`
                <div class="rooms-side-note">✅ Calibrated — fit error ${this._homeCalibResult.residual_pct}%.</div>
              ` : nothing}
              <div class="section-title">Calibrate against home frame</div>
              <button class="align-btn" style="width:auto;padding:0 10px;gap:6px"
                ?disabled=${this._homeCalibBusy || !this._homeCalibServiceAvailable()}
                @click=${() => this._startHomeCalibration()}>
                <ha-icon icon="mdi:crosshairs-gps"></ha-icon>
                <span>${this._homeCalibBusy ? "Snapshotting…" : "Calibrate against home frame"}</span>
              </button>
              <div class="rooms-side-note">Click the same physical point once on a live snapshot of the
                shared home frame (each click snaps to the nearest wall corner automatically) and once on
                the floorplan, repeated for at least 2 points — corners of different rooms work well. This
                re-fits itself automatically as the home frame grows over time, so there's no need to
                re-click later. Also turns "Hide vacuum map" on for every vacuum sharing this floorplan.</div>
              ${this._homeCalibError ? html`<div class="floor-calib-error">${this._homeCalibError}</div>` : nothing}
              <div class="align-side-panel-divider"></div>
              <div class="section-title">or, fiducial markers (advanced)</div>
              <button class="align-btn" style="width:auto;padding:0 10px;gap:6px"
                ?disabled=${this._fiducialSnapshotBusy || !this._fiducialServiceAvailable()}
                @click=${() => this._snapshotHomeFrameWithFiducials()}>
                <ha-icon icon="mdi:crosshairs"></ha-icon>
                <span>${this._fiducialSnapshotBusy ? "Snapshotting…" : "1. Snapshot home frame with markers"}</span>
              </button>
              <div class="rooms-side-note">A third way to calibrate — skip this unless clicking through
                calibration above isn't precise enough (e.g. you need to rotate the file, not just crop or
                resize it). Saves a home-frame snapshot with 4 invisible markers baked into its border.
                ${this._fiducialSnapshotPath ? html`If this floorplan's Image src isn't already
                  <code>${this._fiducialSnapshotPath}</code>, set it from the Config editor's Global tab
                  first.` : nothing}
                Then crop, resize and/or rotate that file in an external image editor as needed (GIMP etc.),
                keep it as PNG, don't flatten it, and run step 2.</div>
              ${this._fiducialSnapshotError ? html`<div class="floor-calib-error">${this._fiducialSnapshotError}</div>` : nothing}
              ${this._fiducialKnown ? html`
                <button class="align-btn" style="width:auto;padding:0 10px;gap:6px"
                  ?disabled=${this._fiducialDetectBusy}
                  @click=${() => this._detectFiducials()}>
                  <ha-icon icon="mdi:crosshairs-gps"></ha-icon>
                  <span>${this._fiducialDetectBusy ? "Detecting…" : "2. Detect markers in edited file"}</span>
                </button>
                <div class="rooms-side-note">Scans the floorplan's current Image src for the markers step 1
                  embedded and, once at least 2 of the 4 are found, calibrates from them — no clicking.</div>
                ${this._fiducialDetectError ? html`<div class="floor-calib-error">${this._fiducialDetectError}</div>` : nothing}
                ${this._fiducialDetectResult ? html`
                  <div class="rooms-side-note">✅ Found ${this._fiducialDetectResult.found}/4
                    marker${this._fiducialDetectResult.found === 1 ? "" : "s"}${
                      this._fiducialDetectResult.missing.length
                        ? html` (missing: ${this._fiducialDetectResult.missing.join(", ")})` : nothing}.</div>
                ` : nothing}
              ` : nothing}
            ` : html`
              <div class="floor-calib-banner ${isFrame ? "floor-calib-banner--raw" : "floor-calib-banner--floor"}">
                ${isFrame
                  ? (atCap
                      ? html`<strong>${FLOOR_CALIB_MAX_PAIRS} points</strong> — that's the max. Save below, or undo a point.`
                      : html`<strong>Point ${pairs + 1}:</strong> click a distinctive spot (e.g. a wall corner)
                        on the home frame below.${this._homeCalibBusy ? " Snapping…" : ""}`)
                  : html`<strong>Point ${pairs + 1}:</strong> click the SAME physical point on the floorplan
                    on the left — zoom/pan it first if you need to.`}
                ${preview ? html`<div>Fit error with ${pairs} point${pairs === 1 ? "" : "s"}:
                  <strong>${preview.residual_pct}%</strong></div>` : nothing}
              </div>
              <div class="section-title">Home frame (live snapshot)</div>
              <div class="floor-calib-inset ${isFrame ? "floor-calib-inset--active" : ""}"
                @click=${(e: MouseEvent) => this._onHomeCalibFrameClick(e)}>
                <img src=${this._homeCalibSnapshotUrl} alt="Home frame" />
                ${crop ? c.homePts.map((p, i) => html`
                  <div class="calib-marker" style=${styleMap({
                    left: (((p.x - crop.x0) / (crop.x1 - crop.x0)) * 100) + "%",
                    top: (((p.y - crop.y0) / (crop.y1 - crop.y0)) * 100) + "%",
                  })}>${i + 1}</div>
                `) : nothing}
              </div>
              <div class="align-side-panel-divider"></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                ${(c.homePts.length > 0 || c.floorPts.length > 0) ? html`
                  <button class="align-btn" style="width:auto;padding:0 10px;gap:6px" @click=${() => this._undoHomeCalibPoint()}>
                    <ha-icon icon="mdi:undo"></ha-icon><span>Undo point</span>
                  </button>
                ` : nothing}
                <button class="align-btn" style="width:auto;padding:0 10px;gap:6px" @click=${() => this._cancelHomeCalibration()}>
                  <ha-icon icon="mdi:close"></ha-icon><span>Cancel</span>
                </button>
              </div>
              ${this._homeCalibError ? html`
                <div class="floor-calib-error">${this._homeCalibError}</div>
              ` : nothing}
              <div class="align-side-panel-divider"></div>
              <div class="rooms-side-note">Click the SAME physical point twice — once on the home frame,
                once on the floorplan — for at least 2 pairs (up to ${FLOOR_CALIB_MAX_PAIRS}). Save
                calibrates the WHOLE shared floorplan — every vacuum registered into this home frame draws
                through it automatically, no per-vacuum seating needed.</div>
            `}
          </div>
        </div>
    `;
  }

  /** docs/42 §9 fáze J1 — the Floorplan & Calibrate tool's fallback body
   *  whenever there's no `_floorplanSession` to show `_renderFloorplanTool`
   *  instead: split mode's own per-vacuum `image_base`, or a merged config
   *  with no card-level `image_base` at all yet (see
   *  `FloorplanEditSession`'s own doc comment on that scope boundary).
   *  `reason` names WHICH of the two, so the user isn't left guessing. */
  private _renderVePlaceholder(reason: string) {
    return html`
      <div class="align-body ve-placeholder-body">
        <div class="ve-placeholder">
          <ha-icon icon="mdi:hammer-wrench"></ha-icon>
          <div class="ve-placeholder-title">Floorplan & Calibrate — not available here</div>
          <div class="ve-placeholder-sub">${reason}</div>
        </div>
      </div>
    `;
  }

  /** Hex colour field with a native colour-picker swatch alongside the text
   *  input — same UX as the Config editor's own `_hexColorField` (editor.ts),
   *  reimplemented here (not imported — the two are separate custom
   *  elements/modules, docs/14 rule 1 is about not re-deriving GEOMETRY/
   *  DATA logic, not about sharing every UI widget) since this field moved
   *  from there into the Visual editor (docs/42 §9 fáze H). Falls back to
   *  `placeholder` for the swatch when the current value isn't a valid
   *  `#rrggbb`. */
  private _veHexColorField(
    label: string, value: string | undefined, disabled: boolean,
    onChange: (v: string) => void, placeholder: string,
  ) {
    const swatch = /^#[0-9a-fA-F]{6}$/.test(value ?? "") ? (value as string) : placeholder;
    return html`
      <div class="align-field-row align-field-row--color">
        <label>${label}</label>
        <div class="align-color-row">
          <input type="color" class="align-color-swatch" .value=${swatch} ?disabled=${disabled}
            @input=${(e: Event) => onChange((e.target as HTMLInputElement).value)} />
          <input type="text" class="align-color-text" .value=${value ?? ""} placeholder=${placeholder} ?disabled=${disabled}
            @change=${(e: Event) => onChange((e.target as HTMLInputElement).value)} />
        </div>
      </div>`;
  }

  /** docs/42 §9 fáze H — the Seat & Appearance tool's Appearance field
   *  setter, symmetric with `_alignSetField` (seat geometry) above: commits
   *  straight into `appearanceDraft`, no undo/redo (see `AlignSession
   *  .appearanceDraft`'s own doc comment for why). */
  private _alignSetAppearanceField<K extends keyof AppearanceOverride>(
    field: K, value: AppearanceOverride[K],
  ): void {
    const session = this._alignSession;
    if (!session || this._alignReadOnly()) return;
    if (session.appearanceDraft[field] === value) return;
    this._alignSession = {
      ...session,
      appearanceDraft: { ...session.appearanceDraft, [field]: value },
    };
  }

  /** docs/40 §4.4 (Fáze 3): is `vac` currently rendered via the shared home
   *  frame (one identity crop, no per-vacuum fit) instead of `_effectiveSeat`?
   *  `null` whenever not — different/no frame, not registered yet, or the
   *  config simply doesn't name one (`homeFrameCropFor`, seatfit.ts, is the
   *  single source of truth for the eligibility check; this just memoizes
   *  it the same way `_effectiveSeat` memoizes `resolveSeat`). */
  private _homeFrameCropFor(vac: VacuumConfig): CropBox | null {
    this._memoSync();
    if (this._homeFrameMemo.has(vac.entity)) return this._homeFrameMemo.get(vac.entity)!;
    const out = homeFrameCropFor(this._config, vac, this._intAttrs(vac));
    this._homeFrameMemo.set(vac.entity, out);
    return out;
  }

  /** docs/40 §5.B: the home frame's own CURRENT `{width_px, height_px}` —
   *  read live off whatever configured vacuum's `home_frame` sensor
   *  attribute reports it, so `homeAnchorFit` always fits against the
   *  frame's present size, not a stale one (the whole self-healing point of
   *  storing raw anchor pairs instead of a solved seat). `image_base.
   *  home_anchors_frame_id` picks a specific frame by id when more than one
   *  is active (a real multi-floor home); omitted, this picks whichever
   *  frame the most configured vacuums are currently registered into — the
   *  same default policy the backend's `_select_home_frame` uses for
   *  `frame: "home"` calls with no explicit `frame_id` (docs/14 rule 1: one
   *  selection policy, mirrored here since the card has no service call to
   *  delegate this particular choice to). */
  private _homeFrameDims(): { NW: number; NH: number } | null {
    const wantId = this._config.image_base?.home_anchors_frame_id;
    const byId = this._homeFrameRegistry();
    if (wantId) { const f = byId.get(wantId); if (f) return { NW: f.w, NH: f.h }; }
    let best: { w: number; h: number; count: number } | null = null;
    for (const f of byId.values()) if (!best || f.count > best.count) best = f;
    return best ? { NW: best.w, NH: best.h } : null;
  }

  /** Shared scan every configured vacuum's live `home_frame` sensor
   *  attribute and tallies which frame id(s) they're currently registered
   *  into, alongside each frame's own `{width_px, height_px}` — the common
   *  groundwork `_homeFrameDims()` (live per-vacuum render, honors
   *  `image_base.home_anchors_frame_id`) and `_anyHomeFrameCard()` (docs/42
   *  §9 fáze J3's calibration entry point, no override — that field doesn't
   *  exist until calibration first runs) both build on, so the two can
   *  never read the attribute two different ways (docs/14 rule 1). */
  private _homeFrameRegistry(): Map<string, { w: number; h: number; count: number }> {
    const byId = new Map<string, { w: number; h: number; count: number }>();
    for (const v of this._config.vacuums ?? []) {
      const hf = this._intAttrs(v)?.home_frame as
        | { id?: string; width_px?: number; height_px?: number }
        | null
        | undefined;
      if (!hf?.id || !(hf.width_px! > 0) || !(hf.height_px! > 0)) continue;
      const cur = byId.get(hf.id);
      if (cur) cur.count++;
      else byId.set(hf.id, { w: hf.width_px!, h: hf.height_px!, count: 1 });
    }
    return byId;
  }

  /** docs/40 §5.B / docs/42 §9 fáze J3: the home frame to calibrate a NEW
   *  card-level floorplan against — mirrors editor.ts's own `_anyHomeFrame()`
   *  exactly, minus the `image_base.home_anchors_frame_id` override
   *  `_homeFrameDims()` honors (that field only exists once cesta B has
   *  already been calibrated once; this is what establishes it in the first
   *  place). Returns the frame's `id` too (unlike `_homeFrameDims`), needed
   *  to write `home_anchors_frame_id`. `null` when no configured vacuum
   *  currently reports a `home_frame` registration — nothing to calibrate
   *  against yet. */
  private _anyHomeFrameCard(): { id: string; w: number; h: number } | null {
    const byId = this._homeFrameRegistry();
    let best: { id: string; w: number; h: number; count: number } | null = null;
    for (const [id, f] of byId) if (!best || f.count > best.count) best = { id, ...f };
    return best ? { id: best.id, w: best.w, h: best.h } : null;
  }

  /** docs/40 §5.B: `vac`'s live cesta-B fit — a FOREIGN-origin floorplan
   *  (`image_base.home_anchors`) calibrated against the home frame, used
   *  only when cesta A's identity crop does NOT already apply (that always
   *  takes priority — no fit needed there at all) and `vac` is currently
   *  registered into a home frame (so its `*_home_px` fields are valid).
   *  `null` whenever ineligible or under 2 anchors — caller falls back to
   *  `_effectiveSeat`, same automatic "no extra config" fallback chain
   *  cesta A already established. Re-solved on every call (a 2-6 point
   *  least-squares fit is negligible cost — no memo needed, unlike
   *  `_effectiveSeat`/`_homeFrameCropFor`, which cache to skip a live
   *  integration-attribute walk on every access instead). */
  private _homeAnchorFitFor(
    vac: VacuumConfig, ar: number,
  ): { fit: SeatFitResult; dims: { NW: number; NH: number } } | null {
    // docs/40 §4.4/§5.B: cesta B, like cesta A, is a MERGED-mode-only concept
    // (a home frame is inherently shared across vacuums) — split mode stays
    // untouched ("Split mód beze změny"), so this never reads a per-vacuum
    // `image_base` as if it were the card-level one.
    if (this._config.map_mode !== "merged") return null;
    if (this._homeFrameCropFor(vac)) return null;
    if (!this._intAttrs(vac)?.home_frame) return null;
    const anchors = this._config.image_base?.home_anchors;
    const dims = this._homeFrameDims();
    const fit = homeAnchorFit(anchors, dims, ar);
    return fit && dims ? { fit, dims } : null;
  }

  /** Integration mode: draw the robot + cleaning path as a vector overlay from the
   *  px-space attributes (kontrakt v2: vacuum_position_px, path_dry_px, path_wet_px
   *  — already in rendered-map pixels, no client-side mm math). */
  /** `part` lets merged mode (multiple vacuums stacked in one map, docs/19)
   *  z-order paths and markers as two separate GROUPS across ALL vacuums,
   *  instead of interleaved per vacuum. Each vacuum's own <svg> already put
   *  its robot marker after its own paths (top within itself), but merged
   *  mode stacks a whole such <svg> per vacuum one after another in DOM
   *  order — so vacuum #2's translucent wet-mop band (~28% opacity, wide)
   *  still visually sat OVER vacuum #1's robot marker, since #1's entire
   *  <svg> (marker included) is earlier in the DOM than #2's paths (field
   *  report 2026-07-26: S6's marker disappearing under S8's wet trace).
   *  Split mode's `_renderMap` renders one fully independent box per vacuum
   *  (no shared stacking context), so it keeps using the default "both". */
  private _renderIntegrationOverlay(vac: VacuumConfig, m: any, part: "both" | "paths" | "marker" | "sp" = "both") {
    const at = mergeLive(this._intAttrs(vac)); // docs/48 live position
    if (!at) return nothing;
    const dims = at.image_dims;
    if (!dims) return nothing;
    const sc = dims.scale ?? 1;
    let NW = (dims.width ?? 0) * sc;
    let NH = (dims.height ?? 0) * sc;
    const rot = dims.rotation ?? 0;
    if (rot === 90 || rot === 270) { const tmp = NW; NW = NH; NH = tmp; }
    if (!NW || !NH) return nothing;
    const rr = Math.max(NW, NH) / 55;
    const vp = at.vacuum_position_px;
    const rob = vp ? { x: vp.x as number, y: vp.y as number } : null;
    let head: Pt | null = null;
    if (rob && vp.a != null) {
      // Heading: the angle is reported in vacuum space; the mm→px transform flips
      // the y axis, so the px-space direction is (cos a, −sin a).
      const arad = (vp.a * Math.PI) / 180;
      head = { x: rob.x + rr * 1.3 * Math.cos(arad), y: rob.y - rr * 1.3 * Math.sin(arad) };
    }
    const seat = {
      left: (50 + (m?.offset_x ?? 0)) + "%",
      top: (50 + (m?.offset_y ?? 0)) + "%",
      width: (m?.scale ?? 100) + "%",
      aspectRatio: NW + " / " + NH,
      transform: "translate(-50%,-50%) " + seatRotateScaleCss(m?.rotation ?? 0, m?.scale ?? 100, m?.scaleY),
    };
    // 2026-09-17 field report: the extra Y-only `scale(1,r)` `scaleY` adds to
    // the SVG's OWN CSS transform (`seatRotateScaleCss`, in `seat` above)
    // stretches EVERYTHING drawn in its `viewBox` space uniformly — paths
    // and rooms are meant to stretch (that's the whole point of `scaleY`),
    // but the robot marker/icon is not: a plain circle would render as an
    // ellipse, and `robot_image_on_map` would visibly squash. The marker is
    // counter-scaled by the reciprocal ratio (`_renderVectorLayers`),
    // anchored at the robot's own position. `seatScaleYRatio` is 1 (a no-op)
    // for every config written before `scale_y` existed.
    const inner = this._renderVectorLayers(vac, {
      dry: this._vecSegs(at.path_dry_px),
      wet: this._vecSegs(at.path_wet_px),
      rob, head, rr, digits: 1, pose: vp ? vp.x + "," + vp.y : "",
      imageRot: (vp && vp.a != null ? vp.a : 0) + (vac.robot_image_rotation ?? 0),
      filterId: "avc-err-blur-" + vac.entity.replace(/[^a-zA-Z0-9]/g, "-"),
      scaleYRatio: seatScaleYRatio(m?.scale ?? 100, m?.scaleY),
      spRot: m?.rotation ?? 0,
      sp: this._spMarks(vac, (p) => p.px, (q) => ({ x: (q.x / 100) * NW, y: (q.y / 100) * NH })),
      obs: part === "sp" ? this._obsMarks(vac, at.obstacles_px, (q) => q) : [],
    }, part);
    return html`<svg class="map-vector" viewBox="0 0 ${NW} ${NH}" preserveAspectRatio="none" style=${styleMap(seat)}>${inner}</svg>`;
  }

  /** 1.83.0 (docs/57 §12): the camera obstacles — a small warning diamond
   *  per spot, upright on screen like the service-point flags; a tap opens its
   *  label (what the camera thinks it is), another tap closes it. */
  private _obsSvg(g: { obs?: Array<{ pt: Pt; key: string; label: string }>; rr: number; digits: number; scaleYRatio?: number; spRot?: number }) {
    const list = g.obs ?? [];
    if (!list.length) return nothing;
    const { rr, digits: dg } = g;
    const r = rr * 0.5;
    const upright = -(this._mapRotationDeg() + (g.spRot ?? 0));
    const ry = g.scaleYRatio && g.scaleYRatio !== 1 ? g.scaleYRatio : 1;
    const fs = rr * 0.7;
    return svg`${list.map(({ pt, key, label }) => {
      const open = this._obsTip === key;
      const w = (label.length * 0.56 + 1.2) * fs;
      const tap = (e: Event) => { e.stopPropagation(); this._obsTip = open ? null : key; };
      return svg`<g class="avc-obs" transform=${"translate(" + pt.x.toFixed(dg) + " " + pt.y.toFixed(dg) + ")" + (ry !== 1 ? " scale(1," + (1 / ry).toFixed(4) + ")" : "")}
          @click=${tap}>
        <title>${label}</title>
        <circle r=${(r * 1.8).toFixed(2)} fill="transparent"></circle>
        <g transform=${"rotate(" + upright + ")"}>
          <rect x=${(-r).toFixed(2)} y=${(-r).toFixed(2)} width=${(2 * r).toFixed(2)} height=${(2 * r).toFixed(2)} rx=${(r * 0.25).toFixed(2)}
            transform="rotate(45)" fill="#E8684A" stroke="#ffffff" stroke-width=${(rr * 0.12).toFixed(2)}></rect>
          <path d=${"M0 " + (-r * 0.55).toFixed(2) + "V" + (r * 0.15).toFixed(2) + "M0 " + (r * 0.5).toFixed(2) + "v0.01"}
            stroke="#ffffff" stroke-width=${(rr * 0.16).toFixed(2)} stroke-linecap="round"></path>
          ${open ? svg`<g class="avc-obs-tip" transform=${"translate(0 " + (-(r * 1.6 + fs * 0.9)).toFixed(2) + ")"}>
            <rect x=${(-w / 2).toFixed(2)} y=${(-fs * 0.85).toFixed(2)} width=${w.toFixed(2)} height=${(fs * 1.6).toFixed(2)} rx=${(fs * 0.4).toFixed(2)}
              fill="rgba(18,18,18,0.92)"></rect>
            <text x="0" y=${(fs * 0.3).toFixed(2)} text-anchor="middle" font-size=${fs.toFixed(2)} fill="#ffffff">${label}</text>
          </g>` : nothing}
        </g>
      </g>`;
    })}`;
  }

  /** Backend segment list (`path_*_px` / `path_*_home_px`: a list of
   *  contiguous segments, docs/14 §3.9 / docs/27) → projected points. The
   *  backend never bridges an excluded gap (transit, mop wash, a dock trip)
   *  with a straight line, so neither may the card: one polyline per
   *  segment, never one flat polyline across all of them (the 2026-07-15
   *  "scribble" bug). */
  /** Service points of `vac` for the overlay: the saved ones (`saved` picks
   *  their px for this renderer) plus the one being placed. `pending` comes as
   *  the capture stored it — robot-map % for the legacy renderer, home px for
   *  the home-frame ones (`homeSpace`). */
  /** Does this vacuum have anything to draw in the service-point pass? */
  private _spMarksWanted(vac: VacuumConfig): boolean {
    const s = this._spSet;
    if (s && this._config.vacuums[s.idx]?.entity === vac.entity) return true;
    if (this._obsShow && this._hasObstacles(vac)) return true; // 1.83.0: same pass
    return this._spShow && this._servicePoints(vac).length > 0;
  }

  private _spMarks(
    vac: VacuumConfig,
    saved: (p: Record<string, any>) => { x: number; y: number } | null | undefined,
    pending: (q: { x: number; y: number }) => Pt,
    homeSpace = false,
  ): Array<{ pt: Pt; pending?: boolean; name?: string }> {
    const out: Array<{ pt: Pt; pending?: boolean; name?: string }> = [];
    const s = this._spSet;
    const placing = s && this._config.vacuums[s.idx]?.entity === vac.entity ? s : null;
    const saved_on = this._spShow || !!placing;
    for (const p of saved_on ? this._servicePoints(vac) : []) {
      if (placing?.point && placing.from === p.name) continue; // shown at its new place instead
      const q = saved(p);
      if (q && Number.isFinite(q.x) && Number.isFinite(q.y)) out.push({ pt: { x: q.x, y: q.y }, name: p.name });
    }
    if (placing?.point && (placing.point.frame === "home") === homeSpace) {
      out.push({ pt: pending(placing.point), pending: true, name: placing.name });
    }
    return out;
  }

  private _vecSegs(raw: unknown, proj?: (p: { x: number; y: number }) => Pt): Pt[][] {
    if (!Array.isArray(raw)) return [];
    // No projection (legacy px contract: already in this SVG's space) → the
    // backend's own point objects, uncopied — thousands of points per poll.
    return raw.map((seg: any) => (Array.isArray(seg) ? (proj ? seg.map(proj) : seg) : []));
  }

  /**
   * docs/44 F4 — the ONE renderer for everything drawn on the map from a
   * vacuum's projected points: the dry trace (+ soft underglow on themed
   * cards, docs/35 §6), the wet mop band + centre line, the robot marker
   * (circle + heading tick, or `robot_image_on_map`) and the error halo.
   * The three overlay renderers (legacy seat, home-frame crop, home-anchor
   * fit) only project points into their own SVG user space and hand them
   * here, so a visual change to the trail or marker happens in one place
   * instead of three copies that had already started to drift.
   *
   * Layer visibility (dry/wet toggles × the vacuum's clean type) is applied
   * here too. `digits` keeps each caller's historical output precision.
   * `part` lets merged mode z-order all vacuums' paths below all markers
   * (field report 2026-07-26, see `_renderIntegrationOverlay`).
   */
  private _renderVectorLayers(
    vac: VacuumConfig,
    g: {
      dry: Pt[][]; wet: Pt[][];
      rob: Pt | null; head: Pt | null; imageRot: number;
      rr: number; digits: number; filterId: string; scaleYRatio?: number;
      /** Raw backend pose, only to tell robot movement from re-projection. */
      pose?: string;
      /** Service points (docs/52 §5 item 7), projected; `pending` = being placed. */
      sp?: Array<{ pt: Pt; pending?: boolean; name?: string }>;
      /** 1.83.0: camera obstacles, projected (drawn in the `sp` pass). */
      obs?: Array<{ pt: Pt; key: string; label: string }>;
      /** Rotation the SVG itself gets from its seat (merged mode seats each
       *  vacuum's map at its own angle) — undone on the service-point flag. */
      spRot?: number;
    },
    part: "both" | "paths" | "marker" | "sp",
  ) {
    const { rob, head, rr, digits: dg } = g;
    // Service points have their OWN pass (`part: "sp"`), drawn after the room
    // buttons, so a tap on a flag reaches it (card 1.62.1: tap = send the robot).
    const spT = (g.sp ?? []).length && part === "sp"
      ? svg`${(g.sp ?? []).map(({ pt, pending, name }) => {
          // Upright on screen: undo the map's rotation AND this vacuum's seat
          // rotation (each map in merged mode has its own), and the seat's
          // y-only stretch (field 2026-11-26: every flag pointed elsewhere).
          const r = rr * 0.7, k = (r * 1.25) / 24, upright = -(this._mapRotationDeg() + (g.spRot ?? 0));
          const ry = g.scaleYRatio && g.scaleYRatio !== 1 ? g.scaleYRatio : 1;
          const tap = !pending && name && !this._spSet
            ? (e: Event) => { e.stopPropagation(); this._spGo = { entity: vac.entity, name }; }
            : undefined;
          return svg`<g class="avc-sp ${pending ? "avc-sp--pending" : ""} ${tap ? "avc-sp--tap" : ""}" transform=${"translate(" + pt.x.toFixed(dg) + " " + pt.y.toFixed(dg) + ")" + (ry !== 1 ? " scale(1," + (1 / ry).toFixed(4) + ")" : "")}
              @click=${tap ?? nothing}>
            ${tap ? svg`<circle r=${(r * 1.4).toFixed(2)} fill="transparent"></circle>` : nothing}
            ${name ? svg`<title>${name}</title>` : nothing}
            ${pending ? svg`<circle class="avc-sp-ring" r=${(r * 1.6).toFixed(2)} fill="none" stroke="#E0A84A" stroke-width=${(rr * 0.2).toFixed(2)}></circle>` : nothing}
            <circle r=${r.toFixed(2)} fill="#E0A84A" stroke="#ffffff" stroke-width=${(rr * 0.16).toFixed(2)}></circle>
            <path d="M-5 9V-9M-5 -9h10l-2.5 4L5 -1H-5" transform=${"rotate(" + upright + ") scale(" + k.toFixed(4) + ")"} fill="none" stroke="#2a1d05" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"></path>
          </g>`;
        })}`
      : nothing;
    if (part === "sp") return svg`${this._obsSvg(g)}${spT}`;
    const color = this._color(vac);
    const ct = this._vacCleanType(vac);
    const layersOn = this._layersEff();
    const drySegs = layersOn.dry && ct.dry ? g.dry.map((sg) => fmtPts(sg, dg)).filter((x) => x.length > 0) : [];
    const wetSegs = layersOn.wet && ct.wet ? g.wet.map((sg) => fmtPts(sg, dg)).filter((x) => x.length > 0) : [];
    const pw = rr * 0.35 * ((vac.path_width ?? 100) / 100);
    const sw = pw.toFixed(2);
    const bw = (pw * 2.6 * ((vac.mop_band_width ?? 100) / 100)).toFixed(2);
    const bandOp = ((vac.mop_band_opacity ?? 28) / 100).toFixed(2);
    const wetColor = vac.mop_path_color || "#40a9ff";
    const mopBand = wetSegs.length
      ? svg`${wetSegs.map((x) => svg`<polyline points=${x} fill="none" stroke=${wetColor} stroke-width=${bw} stroke-linejoin="round" stroke-linecap="round" opacity=${bandOp}></polyline>`)}`
      : nothing;
    // Thin centre line down the mop band, so the wet trace reads as a path inside the sheen.
    const mopLine = wetSegs.length
      ? svg`${wetSegs.map((x) => svg`<polyline points=${x} fill="none" stroke=${wetColor} stroke-width=${sw} stroke-linejoin="round" stroke-linecap="round" opacity="0.9"></polyline>`)}`
      : nothing;
    // v1.2.0 (docs/35 §6): the dry trace was a single hairline, which reads as
    // a scribble once a whole flat has been covered. A much wider, very faint
    // pass underneath turns it into a lit trail instead — same geometry drawn
    // twice. Skipped on `legacy` so that theme stays exactly as it was.
    const dryColor = vac.path_color || color;
    const softMap = (this._config.theme ?? DEFAULT_THEME) !== "legacy";
    const glowW = (pw * 3).toFixed(2);
    const traceT = drySegs.length
      ? svg`${softMap ? drySegs.map((x) => svg`<polyline points=${x} fill="none" stroke=${dryColor} stroke-width=${glowW} stroke-linejoin="round" stroke-linecap="round" opacity="0.12"></polyline>`) : nothing}${drySegs.map((x) => svg`<polyline points=${x} fill="none" stroke=${dryColor} stroke-width=${sw} stroke-linejoin="round" stroke-linecap="round" opacity="0.85"></polyline>`)}`
      : nothing;
    const useImg = !!(vac.robot_image_on_map && vac.image);
    const robSize = rr * 2.6 * ((vac.robot_size ?? 100) / 100);
    const ry = g.scaleYRatio ?? 1;
    // docs/44 F4 — the "living" map, every non-legacy theme. Legacy keeps the
    // previous marker markup byte for byte (verified by the F4 refactor
    // snapshot: the legacy cases stay identical).
    if (!this._themed()) {
      const robotT = rob
        ? (useImg
            ? svg`<image href=${vac.image!} x=${(rob.x - robSize / 2).toFixed(dg)} y=${(rob.y - robSize / 2).toFixed(dg)} width=${robSize.toFixed(dg)} height=${robSize.toFixed(dg)} preserveAspectRatio="xMidYMid meet" transform=${"rotate(" + g.imageRot + " " + rob.x.toFixed(dg) + " " + rob.y.toFixed(dg) + ")"}></image>`
            : svg`${head ? svg`<line x1=${rob.x.toFixed(dg)} y1=${rob.y.toFixed(dg)} x2=${head.x.toFixed(dg)} y2=${head.y.toFixed(dg)} stroke="#ffffff" stroke-width=${(rr * 0.3).toFixed(2)} stroke-linecap="round"></line>` : nothing}<circle cx=${rob.x.toFixed(dg)} cy=${rob.y.toFixed(dg)} r=${rr.toFixed(dg)} fill=${color} stroke="#ffffff" stroke-width=${(rr * 0.18).toFixed(2)}></circle>`)
        : nothing;
      // Robot-error halo: a soft pulsing red glow behind the robot marker, so an
      // active error is visible directly on the map, not just in the status card.
      // Filter id is per-vacuum-entity (and per renderer) to avoid collisions
      // between the several <svg> overlays in one shadow root.
      const errHalo = rob && this._hasError(vac)
        // (template whitespace kept exactly as before the F4 refactor)
        ? svg`<defs><filter id=${g.filterId} x="-150%" y="-150%" width="400%" height="400%">
              <feGaussianBlur stdDeviation=${(rr * 0.5).toFixed(2)}></feGaussianBlur>
            </filter></defs>
            <circle class="avc-err-halo" cx=${rob.x.toFixed(dg)} cy=${rob.y.toFixed(dg)} r=${(rr * 2.2).toFixed(dg)}
              fill="#ff3b30" filter=${"url(#" + g.filterId + ")"}></circle>`
        : nothing;
      const markerContent = svg`${errHalo}${robotT}`;
      const markerInner = (ry !== 1 && rob)
        ? svg`<g transform=${"translate(" + rob.x.toFixed(1) + "," + rob.y.toFixed(1) + ") scale(1," + (1 / ry).toFixed(4) + ") translate(" + (-rob.x).toFixed(1) + "," + (-rob.y).toFixed(1) + ")"}>${markerContent}</g>`
        : markerContent;
      const pathsInner = svg`${mopBand}${mopLine}${traceT}`;
      return part === "paths" ? pathsInner : part === "marker" ? markerInner : svg`${pathsInner}${markerInner}`;
    }
    const cleaning = this._isCleaning(vac);
    // Trail C (docs/43 §5, chosen over the fading comet): the whole history
    // stays as it is; only the newest stretch of the robot that is cleaning
    // RIGHT NOW is lifted out — measured along the line (`trailTail`), and
    // in marker radii so it scales with the map like the marker does.
    const headLen = rr * TRAIL_HEAD_RR;
    const lastTail = (segs: Pt[][]): Pt[] => {
      for (let i = segs.length - 1; i >= 0; i--) if (segs[i].length >= 2) return trailTail(segs[i], headLen);
      return [];
    };
    const headOf = (tail: Pt[], col: string) => {
      if (tail.length < 2) return nothing;
      const pts = fmtPts(tail, dg);
      return svg`<polyline class="avc-trail-head-glow" points=${pts} fill="none" stroke=${col} stroke-width=${(pw * 4).toFixed(2)} stroke-linejoin="round" stroke-linecap="round" opacity="0.3"></polyline><polyline class="avc-trail-head" points=${pts} fill="none" stroke=${col} stroke-width=${(pw * 1.7).toFixed(2)} stroke-linejoin="round" stroke-linecap="round"></polyline>`;
    };
    const heads = cleaning
      ? svg`${wetSegs.length ? headOf(lastTail(g.wet), wetColor) : nothing}${drySegs.length ? headOf(lastTail(g.dry), dryColor) : nothing}`
      : nothing;
    // W2: the marker is drawn around the origin and MOVED by a transform, so
    // a new position can glide there (1.47.0: along the trail, driven by the
    // Web Animations API in `_runMarkerGlides`) instead of jumping. No
    // extrapolation between polls — the glide never shows the robot anywhere
    // the backend hasn't reported it. A sonar ring pulses while cleaning.
    let liveMarker: unknown = nothing;
    if (rob && part !== "paths") {
      const hx = head ? head.x - rob.x : 0, hy = head ? head.y - rob.y : 0;
      const dot = useImg
        ? svg`<image href=${vac.image!} x=${(-robSize / 2).toFixed(dg)} y=${(-robSize / 2).toFixed(dg)} width=${robSize.toFixed(dg)} height=${robSize.toFixed(dg)} preserveAspectRatio="xMidYMid meet" transform=${"rotate(" + g.imageRot + ")"}></image>`
        : svg`${head ? svg`<line x1="0" y1="0" x2=${hx.toFixed(dg)} y2=${hy.toFixed(dg)} stroke="#ffffff" stroke-width=${(rr * 0.3).toFixed(2)} stroke-linecap="round"></line>` : nothing}<circle class="avc-marker-dot" cx="0" cy="0" r=${rr.toFixed(dg)} fill=${color} stroke="#ffffff" stroke-width=${(rr * 0.18).toFixed(2)}></circle>`;
      const halo = this._hasError(vac)
        ? svg`<defs><filter id=${g.filterId} x="-150%" y="-150%" width="400%" height="400%">
                <feGaussianBlur stdDeviation=${(rr * 0.5).toFixed(2)}></feGaussianBlur>
              </filter></defs>
              <circle class="avc-err-halo" cx="0" cy="0" r=${(rr * 2.2).toFixed(dg)} fill="#ff3b30" filter=${"url(#" + g.filterId + ")"}></circle>`
        : nothing;
      const sonar = cleaning
        ? svg`<circle class="avc-sonar" cx="0" cy="0" r=${rr.toFixed(dg)} fill="none" stroke=${color} stroke-width=${(rr * 0.22).toFixed(2)}></circle>`
        : nothing;
      const body = svg`${halo}${sonar}${dot}`;
      // Ease only real robot movement. When the SAME backend pose lands
      // somewhere else (floorplan aspect learned on load, re-seat, rotation,
      // flip) the marker jumps: gliding across the map there would show a
      // move the robot never made. Class is set for exactly that render.
      const prev = this._markerPrev.get(g.filterId);
      const pose = g.pose ?? "";
      const jump = !!prev && prev.pose === pose && (Math.abs(prev.x - rob.x) > 1e-6 || Math.abs(prev.y - rob.y) > 1e-6);
      // The trail the robot is drawing right now: the layer whose last
      // segment ends nearest the marker (dry and wet can both exist).
      let trail: { layer: "dry" | "wet"; n: number; len: number; seg: Pt[] } | null = null;
      let trailEnd = Infinity;
      for (const [layer, segs] of [["dry", g.dry], ["wet", g.wet]] as const) {
        let k = segs.length - 1;
        while (k >= 0 && segs[k].length < 2) k--;
        if (k < 0) continue;
        const seg = segs[k];
        const e = seg[seg.length - 1];
        const d = Math.hypot(e.x - rob.x, e.y - rob.y);
        if (d < trailEnd) { trailEnd = d; trail = { layer, n: k + 1, len: arcLength(seg), seg }; }
      }
      // 1.47.0: a real move glides ALONG the drawn trail (`traceSince`), not
      // straight across the room; no trail near the old position → straight.
      // Never extrapolated — the route ends exactly at the reported position.
      if (jump) this._markerStops.add(g.filterId);
      else if (prev && prev.pose !== pose && this._glideS() > 0) {
        const from = { x: prev.x, y: prev.y };
        let route: Pt[] | null = null;
        if (trail) {
          const pt = prev.trail;
          const grown = pt && pt.layer === trail.layer && pt.n === trail.n ? trail.len - pt.len : trail.len;
          route = traceSince(trail.seg, from, rob, Math.max(grown, 0) + rr * 2, rr * 0.6);
        }
        this._markerMoves.set(g.filterId, { route: route ?? [from, { x: rob.x, y: rob.y }], digits: dg });
      }
      this._markerPrev.set(g.filterId, { pose, x: rob.x, y: rob.y,
        trail: trail ? { layer: trail.layer, n: trail.n, len: trail.len } : null });
      liveMarker = svg`<g class="avc-marker ${jump ? "avc-marker--jump" : ""}" data-mk=${g.filterId} style=${"transform: translate(" + rob.x.toFixed(dg) + "px, " + rob.y.toFixed(dg) + "px)"}>${
        ry !== 1 ? svg`<g transform=${"scale(1," + (1 / ry).toFixed(4) + ")"}>${body}</g>` : body}</g>`;
    }
    const livePaths = svg`${mopBand}${mopLine}${traceT}${heads}`;
    return part === "paths" ? livePaths : part === "marker" ? liveMarker : svg`${livePaths}${liveMarker}`;
  }

  /** docs/40 §4.4 (Fáje 3) home-frame twin of `_renderIntegrationOverlay` —
   *  same visual language (dry/wet trace, marker, error halo) but sourcing
   *  the ALREADY-CO-REGISTERED `*_home_px` fields through `crop` (this
   *  vacuum's own `homeFrameCropFor` result) instead of this vacuum's own
   *  `*_px`/seat. No fit, no rotation, no per-vacuum CSS seat at all — the
   *  crop already agrees across every vacuum sharing this frame (Fáze 1
   *  registration), so it's the exact same "known crop, no rotation"
   *  re-normalisation `placeRoomInCrop`/`outlineInCrop` do for rooms
   *  (seatfit.ts), just for a point/polyline. The `<svg>`'s own viewBox is
   *  the crop's OWN px extent (not a 0..100 square) so it inherits the
   *  wrap's aspect ratio exactly (that wrap was itself sized off the same
   *  crop's `image_base`, docs/40 §4.5) — keeping the robot-marker circle
   *  actually circular instead of stretched.
   *
   *  Heading: `vacuum_position_home_px.a` is `_home_px_heading`'s OWN
   *  self-consistent convention (coordinator.py, integration 1.8.1 bugfix)
   *  — standard atan2 in this exact px space (0°=+x/right, 90°=+y/down) —
   *  unlike the legacy `vacuum_position_px` contract, where the card negates
   *  `sin` to undo a flip baked into THAT contract's solved affine. Since
   *  home-px space needs no such correction, this uses `+sin`. */
  private _renderHomeFrameOverlay(vac: VacuumConfig, crop: CropBox, part: "both" | "paths" | "marker" | "sp" = "both") {
    const at = mergeLive(this._intAttrs(vac)); // docs/48 live position
    if (!at) return nothing;
    const cropW = crop.x1 - crop.x0;
    const cropH = crop.y1 - crop.y0;
    if (!(cropW > 0) || !(cropH > 0)) return nothing;
    const rr = Math.max(cropW, cropH) / 55;
    const local = (p: { x: number; y: number }): Pt => ({ x: p.x - crop.x0, y: p.y - crop.y0 });
    const vp = at.vacuum_position_home_px;
    const rob = vp ? local(vp) : null;
    let head: Pt | null = null;
    if (rob && vp.a != null) {
      const arad = (vp.a * Math.PI) / 180;
      head = { x: rob.x + rr * 1.3 * Math.cos(arad), y: rob.y + rr * 1.3 * Math.sin(arad) };
    }
    const style = { left: "0", top: "0", width: "100%", height: "100%" };
    const inner = this._renderVectorLayers(vac, {
      dry: this._vecSegs(at.path_dry_home_px, local),
      wet: this._vecSegs(at.path_wet_home_px, local),
      rob, head, rr, digits: 1, pose: vp ? vp.x + "," + vp.y : "",
      imageRot: (vp && vp.a != null ? vp.a : 0) + (vac.robot_image_rotation ?? 0),
      filterId: "avc-hf-err-blur-" + vac.entity.replace(/[^a-zA-Z0-9]/g, "-"),
      sp: this._spMarks(vac, (p) => (p.home_px ? local(p.home_px) : null), (q) => local(q), true),
      obs: part === "sp" ? this._obsMarks(vac, at.obstacles_home_px, local) : [],
    }, part);
    return html`<svg class="map-vector" viewBox="0 0 ${cropW} ${cropH}" preserveAspectRatio="none" style=${styleMap(style)}>${inner}</svg>`;
  }

  /** docs/40 §5.B ("cesta B") twin of `_renderHomeFrameOverlay` above — for a
   *  FOREIGN-origin floorplan (photo/drawing) calibrated against the home
   *  frame instead of snapshotted from it, so there is no identity crop:
   *  every `*_home_px` point is projected through the live-solved
   *  `homeAnchorFit` (seatfit.ts) onto the floorplan wrap directly, one
   *  point at a time, via `projectHomePxThroughFit` — no CSS-transformed
   *  "raw content rectangle" the way a per-vacuum seat or an identity crop
   *  both place, since there is no single rectangle of raw content here to
   *  place, only individual points.
   *
   *  The `<svg>` covers the WHOLE wrap (`viewBox="0 0 100 ${100/ar}"`,
   *  `preserveAspectRatio="none"`, full-cover style) rather than being
   *  itself positioned/sized/rotated by CSS — that viewBox's own aspect
   *  ratio is chosen to equal `ar` (the wrap's own), so the anisotropic CSS
   *  stretch to 100%/100% is actually a UNIFORM scale on both axes and
   *  circles (the robot marker, its error halo) stay circular, same
   *  motivation as `_renderHomeFrameOverlay`'s crop-shaped viewBox, just
   *  achieved by picking the viewBox's shape directly instead of inheriting
   *  it from a crop. `projectHomePxThroughFit`'s output is plain 0..100
   *  wrap-percent, so a projected point's own SVG coordinate is `(pct.x,
   *  pct.y / ar)` — dividing y by `ar` is the same "wrap units" convention
   *  `seatfit.ts` already uses internally (`SeatAnchor.a`), just carried
   *  one step further out into this file.
   *
   *  Heading: home-px space's own heading convention already composes
   *  cleanly with the fit's rotation — `fit.rotation` (snapped to 0/90/
   *  180/270 by `computeSeatFit`) rotates every point/vector the SAME way,
   *  so a heading direction `(cos a, sin a)` in home-px axes becomes
   *  `(cos(a+rot), sin(a+rot))` in the projected (also x-right/y-down)
   *  output axes — no separate point projection needed for the heading
   *  tick, just this one angle addition. */
  private _renderHomeAnchorOverlay(
    vac: VacuumConfig,
    fit: SeatFitResult,
    dims: { NW: number; NH: number },
    ar: number,
    part: "both" | "paths" | "marker" | "sp" = "both",
  ) {
    const at = mergeLive(this._intAttrs(vac)); // docs/48 live position
    if (!at || !(ar > 0)) return nothing;
    const proj = (p: { x: number; y: number }): Pt => {
      const pct = projectHomePxThroughFit(p, dims, fit, ar);
      return { x: pct.x, y: pct.y / ar };
    };
    const rr = Math.max(100, 100 / ar) / 55;
    const vp = at.vacuum_position_home_px;
    const rob = vp ? proj(vp) : null;
    let head: Pt | null = null;
    if (rob && vp.a != null) {
      const arad = ((vp.a + fit.rotation) * Math.PI) / 180;
      head = { x: rob.x + rr * 1.3 * Math.cos(arad), y: rob.y + rr * 1.3 * Math.sin(arad) };
    }
    const style = { left: "0", top: "0", width: "100%", height: "100%" };
    const inner = this._renderVectorLayers(vac, {
      dry: this._vecSegs(at.path_dry_home_px, proj),
      wet: this._vecSegs(at.path_wet_home_px, proj),
      rob, head, rr, digits: 2, pose: vp ? vp.x + "," + vp.y : "",
      imageRot: (vp && vp.a != null ? vp.a + fit.rotation : 0) + (vac.robot_image_rotation ?? 0),
      filterId: "avc-ha-err-blur-" + vac.entity.replace(/[^a-zA-Z0-9]/g, "-"),
      sp: this._spMarks(vac, (p) => (p.home_px ? proj(p.home_px) : null), (q) => proj(q), true),
      obs: part === "sp" ? this._obsMarks(vac, at.obstacles_home_px, proj) : [],
    }, part);
    return html`<svg class="map-vector" viewBox=${"0 0 100 " + (100 / ar).toFixed(3)} preserveAspectRatio="none" style=${styleMap(style)}>${inner}</svg>`;
  }

  private _onLayerDown(type: "dry" | "wet"): void {
    this._layerHeld = false;
    this._layerHoldTimer = window.setTimeout(() => {
      this._layerHeld = true;
      this._layerMenu = this._layerMenu === type ? null : type;
    }, 380);
  }
  private _onLayerUp(): void {
    if (this._layerHoldTimer !== null) { window.clearTimeout(this._layerHoldTimer); this._layerHoldTimer = null; }
  }
  private _onLayerClick(type: "dry" | "wet"): void {
    if (this._layerHeld) { this._layerHeld = false; return; }
    const cur = this._layersEff();
    const next = { ...cur, [type]: !cur[type] };
    const ent = this._selSensor();
    if (ent && this.hass.states[ent]?.attributes?.view_layers) {
      // Backend-shared view state — persists refreshes, syncs across devices.
      this._call("anyvac", "set_layers", next);
    } else {
      this._layers = next;
    }
    this._layerMenu = null;
  }
  /** Hold-expanded per-room ages for one layer (dry/wet). */
  private _renderLayerMenu(vacs: VacuumConfig[], type: "dry" | "wet") {
    const rooms = this._mergedRoomDefs(vacs);
    const badge = (d: number | null) => (d === null ? "\u2014" : d < 1 ? "<1d" : Math.round(d) + "d");
    return html`
      <div class="layer-menu">
        <div class="layer-menu-head">
          <ha-icon icon=${type === "dry" ? "mdi:broom" : "mdi:water"}></ha-icon>
          <span>${type === "dry" ? "Dry" : "Wet"} \u00b7 last cleaned</span>
        </div>
        ${rooms.map(({ r, v }) => {
          const rec = this._intRoomRec(v, r);
          const d = this._ageDaysFromIso(rec?.[type]);
          const sel = this._isRoomSelectedAny(r.key, vacs);
          return html`
            <button class="layer-menu-row ${sel ? "on" : ""}" @click=${() => this._toggleRoomAcross(r.key, vacs)}>
              <ha-icon icon=${r.icon ?? "mdi:square"}></ha-icon>
              <span class="lm-name">${r.name ?? r.key}</span>
              ${this._renderProgChip(this._roomProgForType(r, vacs, type))}
              <b style=${styleMap({ color: this._colorForAgeDays(d) })}>${badge(d)}</b>
            </button>
          `;
        })}
      </div>
    `;
  }

  /** Oldest per-type (dry/wet) last-cleaned age across a set of vacuums \u2014 shared
   *  by the legacy floating pill and the grid meta bar's compact toggle. */
  private _oldestAgeDays(vacs: VacuumConfig[], type: "dry" | "wet"): number | null {
    let max: number | null = null;
    for (const v of vacs) {
      if (!this._intAttrs(v)) continue;
      const rlc = this._intAttrs(v)?.rooms_last_cleaned as Record<string, any> | undefined;
      if (!rlc) continue;
      for (const rec of Object.values(rlc)) {
        const d = this._ageDaysFromIso((rec as any)?.[type]);
        if (d !== null && (max === null || d > max)) max = d;
      }
    }
    return max;
  }
  private _ageBadgeStr(d: number | null): string {
    return d === null ? "\u2014" : d < 1 ? "<1d" : Math.round(d) + "d";
  }
  /** Compact dry/wet visibility toggle for the grid meta bar (docs/19 A4) \u2014 a
   *  plain click-to-toggle icon+age chip, no hold-to-open per-room menu: that
   *  menu duplicated the always-visible dock room list in landscape. The
   *  legacy floating `_renderLayerToggles` (below) keeps its hold-menu \u2014 the
   *  canon commitment is that render without a `layout:` block never changes. */
  private _renderLayerToggleCompact(vacs: VacuumConfig[]) {
    const withInt = vacs.filter((v) => this._intAttrs(v));
    if (!withInt.length) return nothing;
    const L = this._layersEff();
    // docs/44 F1 (K5): icon-only visibility toggles. The oldest-room age used
    // to sit inside the button ("9d"/"15d"), which made a visibility switch
    // read like a status readout — it now lives in the tooltip (and moves to
    // the F2 hero bar).
    const ageTip = (t: "dry" | "wet") => {
      const a = this._ageBadgeStr(this._oldestAgeDays(withInt, t));
      return a && a !== "—" ? ` \u00b7 oldest room ${a}` : "";
    };
    return html`
      <button class="mtbtn mtbtn--icon ${L.dry ? "on" : ""}" title="${this._t("Show dry trail — tap to toggle")}${ageTip("dry")}"
        aria-label=${this._t("Dry trail")} aria-pressed=${L.dry ? "true" : "false"}
        @click=${() => this._onLayerClick("dry")}>
        <ha-icon icon="mdi:broom"></ha-icon>
      </button>
      <button class="mtbtn mtbtn--icon ${L.wet ? "on" : ""}" title="${this._t("Show wet trail — tap to toggle")}${ageTip("wet")}"
        aria-label=${this._t("Wet trail")} aria-pressed=${L.wet ? "true" : "false"}
        @click=${() => this._onLayerClick("wet")}>
        <ha-icon icon="mdi:water"></ha-icon>
      </button>
    `;
  }

  private _renderLayerToggles(vacs: VacuumConfig[]) {
    const withInt = vacs.filter((v) => this._intAttrs(v));
    if (!withInt.length) return nothing;
    const oldestTip = (type: "dry" | "wet") => {
      const a = this._ageBadgeStr(this._oldestAgeDays(withInt, type));
      return a && a !== "—" ? ` \u00b7 oldest room ${a}` : "";
    };
    const L = this._layersEff();
    return html`
      <div class="layer-toggles">
        <button class="layer-btn ${L.dry ? "on" : ""}" title="${this._t("Dry trail — tap to toggle, hold for rooms")}${oldestTip("dry")}" aria-label=${this._t("Dry trail")}
          @pointerdown=${() => this._onLayerDown("dry")} @pointerup=${() => this._onLayerUp()} @pointerleave=${() => this._onLayerUp()}
          @click=${() => this._onLayerClick("dry")}>
          <ha-icon icon="mdi:broom"></ha-icon>
        </button>
        <button class="layer-btn ${L.wet ? "on" : ""}" title="${this._t("Wet trail — tap to toggle, hold for rooms")}${oldestTip("wet")}" aria-label=${this._t("Wet trail")}
          @pointerdown=${() => this._onLayerDown("wet")} @pointerup=${() => this._onLayerUp()} @pointerleave=${() => this._onLayerUp()}
          @click=${() => this._onLayerClick("wet")}>
          <ha-icon icon="mdi:water"></ha-icon>
        </button>
        ${this._layerMenu ? this._renderLayerMenu(withInt, this._layerMenu) : nothing}
      </div>
    `;
  }

  /** Merged mode rooms: one rectangle per room key (deduped across vacuums); click selects across all. */
  /** Deduped room defs for merged mode: card-level rooms (rep = first vacuum) or per-vacuum dedup by key. */
  private _mergedRoomDefs(shown: VacuumConfig[]): Array<{ r: RoomConfig; v: VacuumConfig }> {
    const rep = shown[0];
    if (this._config.rooms?.length && rep) return this._roomsFor(rep).map((r) => ({ r, v: rep }));
    const seen = new Set<string>();
    const out: Array<{ r: RoomConfig; v: VacuumConfig }> = [];
    for (const v of shown) for (const r of this._roomsFor(v)) {
      if (r.key && !seen.has(r.key)) { seen.add(r.key); out.push({ r, v }); }
    }
    return out;
  }
  private _renderMergedRooms(shown: VacuumConfig[]) {
    const defs = this._mergedRoomDefs(shown);
    const wholeHome = !defs.some(({ r }) => this._isRoomSelectedAny(r.key, shown));
    return defs.map(({ r, v }) => this._renderRoomOverlay(r, v, { vacs: shown, wholeHome }));
  }

  /** docs/40 §4.4 (Fáze 3) — additive layer drawing each room's REAL traced
   *  shape (`outline_pct`, only ever set for a home-frame-rendered room, see
   *  `_computeRoomsFor`) on top of the existing rectangle buttons. Its own
   *  full-wrap `<svg>` (0..100 viewBox, matching `outline_pct`'s own units)
   *  rather than nested inside each room's `<button>` — `outline_pct` is
   *  already wrap-relative percent, so no per-room re-basing is needed, and
   *  `pointer-events: none` keeps it purely visual: the rectangle stays the
   *  one and only click/select hit-target either way. */
  private _renderRoomOutlines(defs: Array<{ r: RoomConfig; v: VacuumConfig }>, vacs: VacuumConfig[]) {
    const withOutline = defs.filter(({ r }) => r.outline_pct && r.outline_pct.length >= 3);
    if (!withOutline.length) return nothing;
    const polys = svg`${withOutline.map(({ r }) => {
      const selected = this._isRoomSelectedAny(r.key, vacs);
      const pts = r.outline_pct!.map((p) => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" ");
      return svg`<polygon points=${pts}
        fill=${selected ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)"}
        stroke=${selected ? "#ffffff" : "rgba(255,255,255,0.35)"}
        stroke-width="0.35" stroke-linejoin="round"></polygon>`;
    })}`;
    return html`<svg class="room-outline-layer" viewBox="0 0 100 100" preserveAspectRatio="none"
      style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;">${polys}</svg>`;
  }

  /** Narrow → rotate the map 90° (auto, unless disabled). With a `layout:`
   *  block this is a COMPUTED choice (docs/25 §4) in BOTH profiles —
   *  whichever orientation (upright vs. rotated) fits the floorplan bigger
   *  inside the measured map region — not just portrait. A very tall/narrow
   *  floorplan on a wide landscape box benefits from this exactly the same
   *  way a wide floorplan on a portrait phone does (field report 2026-07-27:
   *  a new tall floorplan rendered as a thin letterboxed strip in landscape
   *  because rotation was hard-gated to portrait only). `layout.portrait
   *  .crop.mapOrientation` / `layout.landscape.crop.mapOrientation` override
   *  the computed choice manually, per profile. Without a `layout:` block
   *  the legacy card-width heuristic applies, completely unchanged (that
   *  path never rotated in landscape either, and still doesn't). NOTE: this
   *  getter answers "would rotating fit better", NOT "is the map rotated right
   *  now" — for the latter (click geometry, on-map chip anchors) read
   *  `_mapRotationDeg()`, which also folds in flip and the still-unmeasured
   *  map region. Pin & Go / Zone used to be hard-disabled whenever this was
   *  true (docs/13 A5); that limitation is lifted — the click inversion now
   *  undoes the rotation wrapper itself. */
  private get _narrow(): boolean {
    const mr = this._config.mobile_rotate as string | undefined;
    if (mr === "off") return false;
    if (mr === "always" || mr === "on") return true;  // force (good for testing)
    if (this._config.layout) {
      const profileCfg = this._profile === "portrait" ? this._config.layout.portrait : this._config.layout.landscape;
      const override = profileCfg?.crop?.mapOrientation;
      if (override === "normal") return false;
      if (override === "rotated") return true;
      const computed = shouldRotateMap(this._mapAR, this._mapRegW, this._mapRegH);
      if (computed !== undefined) { this._lastRotate = computed; return computed; }
      return this._lastRotate;   // region not measured yet — keep the previous answer
    }
    return this._cardW > 0 && this._cardW < 500;       // auto: by card width
  }

  /** docs/32 follow-up: effective flip for the CURRENT profile — `_flipLive`
   *  override if set this session, otherwise the persisted config default.
   *  Only meaningful with a `layout:` block (legacy render never flips). */
  private get _flipEff(): boolean {
    if (this._flipLive !== null) return this._flipLive;
    if (!this._config.layout) return false;
    const profileCfg = this._profile === "portrait" ? this._config.layout.portrait : this._config.layout.landscape;
    return profileCfg?.crop?.flip === true;
  }

  /** Meta bar / dock-layers "Flip map" button handler — toggles `_flipLive`
   *  off the CURRENTLY DISPLAYED orientation (not the raw config value), so
   *  one tap always visibly flips regardless of whether a config default or
   *  an earlier tap this session set the current state. Purely local — never
   *  touches the dashboard config or backend, resets on reload (docs/32). */
  private _toggleFlipLive(): void {
    this._flipLive = !this._flipEff;
    this._saveFlipLive();
  }

  /** docs/25 §7c: split (today's default) vs. stack portrait topology, computed
   *  from `shouldStackLayout()` — mirrors `_narrow`'s structure (manual override
   *  → computed → settle-on-previous-answer while unmeasured). Only active with
   *  a `layout:` config block; only meaningful in portrait. A manual `topology`
   *  override, or any explicit `columns`/`rows`/`place` on `layout.portrait`
   *  (the user has already hand-tuned the split), opts out of the computed
   *  choice entirely — same "manual config wins" rule `resolveProfile` already
   *  applies to columns/rows/place individually. */
  private get _stackTopology(): boolean {
    if (this._profile !== "portrait" || !this._config.layout) return false;
    const p = this._config.layout.portrait;
    if (p?.topology === "split" || p?.topology === "rail") return false;
    if (p?.topology === "stack") return true;
    if (p?.columns?.length || p?.rows?.length || (p?.place && Object.keys(p.place).length)) return false;
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    // Effective floorplan AR honoring the current rotation state (`_narrow`) —
    // shouldStackLayout wants "whatever will actually get rendered", not the
    // raw un-rotated floorplan. Same bootstrapping approximation as `_narrow`
    // itself: on the very first render this reads last render's decision, not
    // this one's, and converges within a render or two, same as elsewhere in
    // this settle-based system.
    const effAr = this._narrow ? 1 / ar : ar;
    // docs/44 F3: themed cards fill the split column with the rail, so the
    // decision uses the new defaults; legacy keeps the old mostly-empty
    // column and with it the old bias (see shouldStackLayout, point 4).
    const computed = shouldStackLayout(effAr, this._mapAvailW, this._mapAvailH,
      this._themed() ? {} : { stackBias: 1.5, dockMinPx: 0 });
    if (computed !== undefined) { this._lastStack = computed; return computed; }
    return this._lastStack;
  }

  /** Learn the floorplan's aspect ratio once it loads, for the rotation maths. */
  /** The floorplan `<img>`'s own transform (`image_base` rotation/scale/
   *  offset) — one copy, shared by the image itself and by the furniture
   *  layer drawn in the image's own space (docs/51 §1.2). */
  private _floorplanImgTransform(ib?: { offset_x?: number; offset_y?: number; rotation?: number; scale?: number } | null): string {
    return "translate(" + (ib?.offset_x ?? 0) + "%," + (ib?.offset_y ?? 0) + "%) rotate(" + (ib?.rotation ?? 0)
      + "deg) scale(" + ((ib?.scale ?? 100) / 100) + ")";
  }

  /** docs/51 §1.2 — furniture pieces as one SVG over the floorplan, in the
   *  floorplan image's own space: same box and transform as the `<img>`, and
   *  a `viewBox` of the image's unit space (100 × 100/ar) with `meet`, which
   *  reproduces the image's `object-fit: contain` letterboxing exactly when
   *  `base_height` is set and is a no-op otherwise. `pointer-events: none` —
   *  never in the way of room selection, Pin&Go or zones. */
  private _renderFurnitureLayer(ib: { src?: string; furniture?: unknown; offset_x?: number; offset_y?: number; rotation?: number; scale?: number } | null | undefined) {
    const items = normalizeFurniture(ib?.furniture);
    if (!ib?.src || !items.length) return nothing;
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    return html`
      <div class="furniture-layer" style=${styleMap({ transform: this._floorplanImgTransform(ib) })}>
        <svg viewBox="0 0 100 ${100 / ar}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          ${items.map((it) => this._furnitureImage(it, toUnit(it, ar)))}
        </svg>
      </div>`;
  }

  /** One piece's group — shared by the card layer and the Furniture tool. */
  private _furnitureImage(it: FurnitureItem, b: UnitBox, extra: unknown = nothing) {
    return svg`<g class="furn-item" data-id=${it.id} transform=${groupTransform(b)}>
      <image href=${it.src} x=${-b.w / 2} y=${-b.h / 2} width=${b.w} height=${b.h}
        preserveAspectRatio="none" opacity=${it.opacity ?? 1}
        transform=${it.flip ? "scale(-1 1)" : ""}></image>
      ${extra}
    </g>`;
  }

  private _onFloorplanLoad = (e: Event): void => {
    const img = e.target as HTMLImageElement;
    if (img?.naturalWidth && img.naturalHeight) {
      const ar = img.naturalWidth / img.naturalHeight;
      if (ar > 0.1 && Math.abs(ar - this._mapAR) > 0.01) this._mapAR = ar;
    }
  };
  /** Wrap a map render in a 90° portrait rotation when the card is narrow. The map
   *  fills the card width and goes tall (capped), so the floorplan is readable on a
   *  phone instead of a thin letterbox. Controls outside the map-wrap stay upright.
   *  In grid mode (docs/18 §7) the rotated map is fitted EXACTLY into the measured
   *  map-region box instead of the legacy width × cap heuristic — no scroll, no cap. */
  private _renderResponsive(mapHtml: unknown) {
    if (!this._config.layout) {
      // Legacy (no `layout:` block) — completely unchanged, width×cap heuristic.
      if (!this._narrow) return mapHtml;
      const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
      const W = this._cardW || this.clientWidth || 360;
      const capH = (typeof window !== "undefined" ? window.innerHeight : 800) * 1.4;
      const visH = W * ar;
      const scale = visH > capH ? capH / visH : 1;
      const rW = Math.round(W * scale);
      const rH = Math.round(visH * scale);
      return html`
        <div class="avc-rot" style="position:relative;width:${rW}px;height:${rH}px;margin:0 auto;overflow:hidden;--map-rot:90deg">
          <div style="position:absolute;top:0;left:0;width:${rH}px;height:${rW}px;transform-origin:top left;transform:translateX(${rW}px) rotate(90deg)">
            ${mapHtml}
          </div>
        </div>
      `;
    }

    // Grid mode (docs/19 follow-up): fit the map into the measured region box —
    // exact, since the box is whatever the grid ACTUALLY allocated, not a guess
    // (this is what fixes landscape cropping content that didn't fit the "auto"
    // row's real height). Either profile rotates 90° first when `_narrow`
    // computes it fits better that way (docs/25 §4, extended to landscape
    // 2026-07-27) — `rotate` below already carries the right answer either way.
    if (this._mapRegW <= 4 || this._mapRegH <= 4) return mapHtml; // not measured yet
    const ar = this._mapAR > 0.1 ? this._mapAR : 3.636;
    // Single source for "how far is the map actually turned" — the click
    // geometry reads the same `_mapRotationDeg()`, so the renderer and the
    // hit-testing can never disagree (they did, silently, at every angle
    // other than 0 — which is why Pin & Go was simply disabled here instead).
    const totalRotationDeg = this._mapRotationDeg();
    const rotate = totalRotationDeg === 90 || totalRotationDeg === 270;
    // Content aspect AS IT SITS IN THE BOX: rotating a wide (ar > 1) floorplan
    // makes it tall, i.e. 1/ar. General contain/cover formula below is the same
    // shape either way with this one term swapped (verified against the
    // previously-shipped rotated-only version, which is the ar_eff = 1/ar case).
    const arEff = rotate ? 1 / ar : ar;
    // "contain" (default) sizes the content to exactly fit the box — no
    // cropping, but a mismatched aspect ratio leaves empty bars on whichever
    // axis isn't the constraining one. "cover" makes the content the box's
    // size or BIGGER in both axes so it always fills the region; offset_x/
    // offset_y then pick what gets cropped (0 = centered) — note this can
    // ONLY move the crop, not remove it: filling the previously-short axis
    // necessarily overflows the other one when the aspect ratios don't match
    // (uniform scaling can't do otherwise without distorting the image).
    const crop = this._config.layout[this._profile]?.crop;
    const cover = crop?.fit === "cover";
    let boxW = this._mapRegW;
    const boxH = this._mapRegH;
    // docs/44 F3: in the rail topology the map may never take the width the
    // rail needs. The region is always MEASURED at the declarative column
    // split (Lit's styleMap re-applies `gridTemplateColumns` on every render,
    // docs/21 §5b, and `_refineGridColumns` only narrows it afterwards), so
    // the budget is applied here, to the fit, instead of trusting the box.
    if (this._isRail() && this._mapAvailW > RAIL_MIN_PX * 2) {
      boxW = Math.min(boxW, this._mapAvailW - this._gridGapPx - RAIL_MIN_PX);
    }
    let rW: number, rH: number;
    if (cover) { rW = Math.max(boxW, boxH * arEff); rH = Math.max(boxH, rW / arEff); }
    else { rW = Math.min(boxW, boxH * arEff); rH = Math.min(boxH, rW / arEff); }
    rW = Math.floor(rW);
    rH = Math.floor(rH);
    // The content (rW×rH on screen) may now be bigger than the clipping box
    // (boxW×boxH) in one axis — center it there by default, offset by the
    // configured pan. When rW===boxW and rH===boxH (the default contain case,
    // whichever axis is the constraining one) this is exactly 0, so nothing
    // shifts.
    const panX = -(rW - boxW) / 2 + ((crop?.offset_x ?? 0) / 100) * ((rW - boxW) / 2);
    const panY = -(rH - boxH) / 2 + ((crop?.offset_y ?? 0) / 100) * ((rH - boxH) / 2);

    // docs/32 — `rotate` (90°-for-fit, above) and `flip` (180°, manual "this
    // is upside down for me") are independent and compose into one of the
    // four right angles. `.avc-rot`'s counter-rotation CSS reads the total
    // back off `--map-rot` (single computed source, not per-angle classes).
    // Shared with the rotated branch below — see the docs/44 F3 note there.
    const tight = !cover && this._profile === "portrait";
    const outer = tight
      ? `width:${rW}px;height:${rH}px;margin:${Math.max(0, Math.floor((boxH - rH) / 2))}px auto 0`
      : `width:${boxW}px;height:${boxH}px;margin:0 auto`;
    const pan = tight ? "0px,0px" : `${panX}px,${panY}px`;
    // docs/44 F3: the rail takes whatever width the fitted map leaves, in
    // every orientation (not just the quarter turns the legacy split refined).
    if (this._isRail()) this._lastPortraitFitW = rW;
    if (totalRotationDeg !== 0) {
      if (rotate) {
        // Stashed for `_refineGridColumns` (portrait's map/dock column
        // split) — only meaningful when the axes actually swap (90°/270°);
        // a flip-only 180° keeps native width/height and already fits the
        // static grid template on its own, same as the unrotated 0° case.
        this._lastPortraitFitW = rW;
      }
      // Content div dimensions: swapped (rH×rW) for a quarter turn (90°/
      // 270°, same as the original 90°-only code), native (rW×rH) for a
      // flip-only 180° (no axis swap — rotating 180° maps a box onto
      // itself, centered rotation needs no translate at all).
      const innerW = rotate ? rH : rW;
      const innerH = rotate ? rW : rH;
      let rotTransform: string;
      if (totalRotationDeg === 90) {
        rotTransform = "transform-origin:top left;transform:translateX(" + rW + "px) rotate(90deg)";
      } else if (totalRotationDeg === 180) {
        rotTransform = "transform-origin:center;transform:rotate(180deg)";
      } else {
        // 270° = 90° (rotate) + 180° (flip) combined — derived by symmetry
        // with the field-proven 90° formula (translateX↔translateY mirrors
        // the clockwise↔counter-clockwise direction); not yet field-verified
        // on its own, unlike 90°/180° individually.
        rotTransform = "transform-origin:top left;transform:translateY(" + rH + "px) rotate(270deg)";
      }
      // .avc-rot lets CSS counter-rotate small on-map chips (gauges, prog
      // chips, room icons) so their text stays upright while the map itself
      // is rotated — `--map-rot` feeds the same counter-rotation to all
      // four angles from one place (anyvac-card.ts CSS block).
      // docs/44 F3 (found with the rail preview): in portrait "contain" the
      // clip box is the fitted content itself, not the measured region. The
      // region is measured at the declarative column split and then narrowed
      // to the fitted width by `_refineGridColumns`; a region-sized clip box
      // with the content centred inside it (pan) therefore ended up wider than
      // its own column and cut the map off on the right. A content-sized box
      // centred by margins lands in the same place whatever the column does.
      return html`
        <div class="avc-rot" style="position:relative;${outer};overflow:hidden;--map-rot:${totalRotationDeg}deg">
          <div style="position:absolute;top:0;left:0;width:100%;height:100%;transform:translate(${pan})">
            <div style="position:absolute;top:0;left:0;width:${innerW}px;height:${innerH}px;${rotTransform}">
              ${mapHtml}
            </div>
          </div>
        </div>
      `;
    }
    return html`
      <div style="position:relative;${outer};overflow:hidden">
        <div style="position:absolute;top:0;left:0;width:${rW}px;height:${rH}px;transform:translate(${pan})">
          ${mapHtml}
        </div>
      </div>
    `;
  }

  private _renderMergedMap() {
    const shown = this._shownOrdered().map((i) => this._config.vacuums[i]);
    if (!shown.length) return nothing;
    const primary = shown.find((v) => v.image_base?.src) ?? shown[0];
    const ib = this._config.image_base ?? primary.image_base;
    const hasImage = !!ib?.src;
    const bh = this._config.base_height ?? primary.base_height;
    const fixedH = typeof bh === "number" && bh > 0;
    const wrapClass = fixedH ? "map-wrap--fixed" : (hasImage ? "map-wrap--image" : "");
    const wrapStyle = styleMap(fixedH ? { height: (bh ?? 0) + "px" } : {});
    const imgClass = "image-base-img" + (fixedH ? " image-base-img--fit" : "");
    return html`
      <div class="map-wrap ${wrapClass}" style=${wrapStyle}>
        ${hasImage ? html`
          <img class="${imgClass}" src=${ib!.src!} alt="Floorplan" @load=${this._onFloorplanLoad}
            style=${styleMap({
              transform: this._floorplanImgTransform(ib),
            })} />
        ` : nothing}
        ${hasImage ? this._renderFurnitureLayer(ib) : nothing}
        ${shown.map((v, idx) => {
          const mapEnt = this._mapEntityFor(v);
          const mUrl = mapEnt ? this._mapUrl(mapEnt) : null;
          if (!mUrl) return nothing;
          const seat = this._effectiveSeat(v);
          const overlay = hasImage || idx > 0;
          // hide_map renders the element at opacity 0 instead of skipping it — the
          // element IS the click-geometry anchor for pin&go / zones (docs/13 A4).
          return html`<img class="map-img ${overlay ? "map-img--overlay" : ""}" src=${mUrl} alt="Vacuum map"
            data-entity=${v.entity}
            style=${styleMap({
              left: (50 + seat.offset_x) + "%",
              top: (50 + seat.offset_y) + "%",
              width: seat.scale + "%",
              transform: "translate(-50%,-50%) " + seatRotateScaleCss(seat.rotation, seat.scale, seat.scaleY),
              opacity: v.hide_map ? "0" : String((v.overlay_opacity ?? (overlay ? 55 : 100)) / 100),
              mixBlendMode: v.overlay_blend ?? "normal",
            })} />`;
        })}
        ${/* docs/40 §4.4 (Fáze 3): a home-frame-registered vacuum draws from
           `*_home_px` through its own identity crop (no fit/rotation) instead
           of `_effectiveSeat` — automatic per vacuum (`_homeFrameCropFor`),
           so a mixed fleet (some registered, some not yet) renders each with
           whichever path is actually valid for it right now. */
          shown.map((v) => {
            if (!this._intAttrs(v)) return nothing;
            const crop = this._homeFrameCropFor(v);
            if (crop) return this._renderHomeFrameOverlay(v, crop, "paths");
            const af = this._homeAnchorFitFor(v, this._wrapAspect(this._baseHeightFor(v)));
            if (af) return this._renderHomeAnchorOverlay(v, af.fit, af.dims, this._wrapAspect(this._baseHeightFor(v)), "paths");
            return this._renderIntegrationOverlay(v, this._effectiveSeat(v), "paths");
          })}
        ${/* Markers in their OWN pass, after every vacuum's paths (not one
           interleaved pass per vacuum) — a vacuum's wide translucent wet-mop
           band can no longer sit on top of ANOTHER vacuum's robot marker
           regardless of shown/DOM order (field report 2026-07-26). */
          shown.map((v) => {
            if (!this._intAttrs(v)) return nothing;
            const crop = this._homeFrameCropFor(v);
            if (crop) return this._renderHomeFrameOverlay(v, crop, "marker");
            const af = this._homeAnchorFitFor(v, this._wrapAspect(this._baseHeightFor(v)));
            if (af) return this._renderHomeAnchorOverlay(v, af.fit, af.dims, this._wrapAspect(this._baseHeightFor(v)), "marker");
            return this._renderIntegrationOverlay(v, this._effectiveSeat(v), "marker");
          })}
        ${this._config.layout ? nothing : this._renderLayerToggles(shown)}
        ${this._renderRoomOutlines(this._mergedRoomDefs(shown), shown)}
        ${this._renderMergedRooms(shown)}
        ${shown.map((v) => {
            if (!this._intAttrs(v) || !this._spMarksWanted(v)) return nothing;
            const crop = this._homeFrameCropFor(v);
            if (crop) return this._renderHomeFrameOverlay(v, crop, "sp");
            const af = this._homeAnchorFitFor(v, this._wrapAspect(this._baseHeightFor(v)));
            if (af) return this._renderHomeAnchorOverlay(v, af.fit, af.dims, this._wrapAspect(this._baseHeightFor(v)), "sp");
            return this._renderIntegrationOverlay(v, this._effectiveSeat(v), "sp");
          })}
        ${this._renderStartSeqAvatars(this._mergedRoomDefs(shown))}
        ${/* Pin & Go / Zone interaction layer — merged mode used to render NONE of
           this (only split-mode _renderMap had it), so clicks fell straight through
           to room-select regardless of the active mode (bugfix, docs/19). Mirrors
           _renderMap 1:1, just scoped per shown vacuum since merged mode overlays
           several .map-img elements in one wrapper. Also stays mounted once a zone
           box exists and is still awaiting confirm (`_hasZoneEditTarget`), even
           after mode resets to normal, so the box can still be dragged/resized. */
        shown.map((v) => (this._mapMode !== "normal" && this._isModeCandidate(v)) || (this._zoneRectShown && this._hasZoneEditTarget(v))
          ? html`<div class="map-clickcatch" style="touch-action:none"
              @click=${(e: MouseEvent) => this._onMapClick(v, e)}
              @pointerdown=${(e: PointerEvent) => this._onZoneDown(v, e)}
              @pointermove=${(e: PointerEvent) => this._onZoneMove(v, e)}
              @pointerup=${(e: PointerEvent) => this._onZoneUp(v, e)}></div>`
          : nothing)}
        ${shown.map((v, idx) => {
          const box = this._zoneRectFor(v, idx === 0);
          return box ? html`<div class="zone-rect" style=${styleMap({
              left: Math.min(box.x0, box.x1) + "%",
              top: Math.min(box.y0, box.y1) + "%",
              width: Math.abs(box.x1 - box.x0) + "%",
              height: Math.abs(box.y1 - box.y0) + "%",
            })}>${this._renderZoneHandles()}</div>` : nothing;
        })}
      </div>
    `;
  }

  private _renderMap(vac: VacuumConfig) {
    // Deliberately the RAW config value here (not the auto-resolved one below) —
    // this infers intent when `base` itself is unset: "configured a floorplan but
    // never mentioned a map entity" should still default to showing just the
    // floorplan, even though `_mapEntityFor` would now likely find one anyway.
    const base = vac.base ?? (vac.image_base?.src && !vac.map?.entity ? "image" : "map");
    const ib = vac.image_base;
    const imgSrc = ib?.src;
    const mapEntity = this._mapEntityFor(vac);
    const mapUrl = mapEntity ? this._mapUrl(mapEntity) : null;
    const showImage = (base === "image" || base === "combined") && !!imgSrc;
    const showMap = (base === "map" || base === "combined") && !!mapUrl;
    if (!showImage && !showMap) return nothing;

    const seat = this._effectiveSeat(vac);
    const fixedH = typeof vac.base_height === "number" && vac.base_height > 0;
    const wrapClass = fixedH ? "map-wrap--fixed" : (showImage ? "map-wrap--image" : "");
    const wrapStyle = styleMap(fixedH ? { height: (vac.base_height ?? 0) + "px" } : {});
    const imgClass = "image-base-img" + (fixedH ? " image-base-img--fit" : "");
    return html`
      <div class="map-wrap ${wrapClass}" style=${wrapStyle}>
        ${showImage ? html`
          <img class="${imgClass}" src=${imgSrc!} alt="Floorplan" @load=${this._onFloorplanLoad}
            style=${styleMap({
              transform: this._floorplanImgTransform(ib),
            })} />
        ` : nothing}
        ${showImage ? this._renderFurnitureLayer(ib) : nothing}
        ${showMap ? html`
          <img class="map-img ${showImage ? "map-img--overlay" : ""}" src=${mapUrl!} alt="Vacuum map"
            data-entity=${vac.entity}
            style=${styleMap({
              left: (50 + seat.offset_x) + "%",
              top:  (50 + seat.offset_y) + "%",
              width: seat.scale + "%",
              transform: "translate(-50%,-50%) " + seatRotateScaleCss(seat.rotation, seat.scale, seat.scaleY),
              ...(vac.hide_map ? { opacity: "0" } : (showImage ? { opacity: String((vac.overlay_opacity ?? 55) / 100), mixBlendMode: vac.overlay_blend ?? "normal" } : {})),
            })} />
        ` : nothing}
        ${showMap ? this._renderIntegrationOverlay(vac, seat) : nothing}
        ${this._config.layout ? nothing : this._renderLayerToggles([vac])}
        ${(() => {
          const rooms = this._roomsFor(vac);
          const wholeHome = !rooms.some((r) => this._isRoomSelected(r, vac));
          return rooms.map((r) => this._renderRoomOverlay(r, vac, { wholeHome }));
        })()}
        ${showMap && this._spMarksWanted(vac) ? this._renderIntegrationOverlay(vac, seat, "sp") : nothing}
        ${(this._mapMode !== "normal" && this._isModeCandidate(vac)) || (this._zoneRectShown && this._hasZoneEditTarget(vac))
          ? html`<div class="map-clickcatch" style="touch-action:none"
              @click=${(e: MouseEvent) => this._onMapClick(vac, e)}
              @pointerdown=${(e: PointerEvent) => this._onZoneDown(vac, e)}
              @pointermove=${(e: PointerEvent) => this._onZoneMove(vac, e)}
              @pointerup=${(e: PointerEvent) => this._onZoneUp(vac, e)}></div>`
          : nothing}
        ${(() => {
          const box = this._zoneRectFor(vac, true);
          return box ? html`<div class="zone-rect" style=${styleMap({
              left: Math.min(box.x0, box.x1) + "%",
              top: Math.min(box.y0, box.y1) + "%",
              width: Math.abs(box.x1 - box.x0) + "%",
              height: Math.abs(box.y1 - box.y0) + "%",
            })}>${this._renderZoneHandles()}</div>` : nothing;
        })()}
      </div>
    `;
  }

  /** docs/25 §7d: per-room dry/wet age as two small corner dots, replacing
   *  the old age-colored border/icon. Dry always left, wet always right —
   *  same order as everywhere else in the card. Gated on the representative
   *  vacuum's clean-type capability, not on whether a timestamp happens to
   *  exist yet, so a dry-only vacuum's rooms don't grow a permanent "never
   *  wet cleaned" red dot they can never clear.
   *
   *  KNOWN ISSUE (field-reported 2026-07-23, deferred — not root-caused
   *  yet): in merged mode, `vac` here is `_mergedRoomDefs`'s representative
   *  owner of the room definition, not necessarily every vacuum that can
   *  actually clean it (same class of gap already noted elsewhere in this
   *  file re: identity color). If the representative happens to be
   *  dry-only, `_vacCleanType` gates off the wet dot even when another
   *  configured vacuum does mop the room — user saw one dot where two were
   *  expected. Likely fix: gate on capability across `opts.vacs`, not just
   *  `vac` — needs its own pass, not bundled into this one. */
  /** Dry/wet age-dot colours for a room, in the card-wide dry→wet order —
   *  shared by the legacy corner dots and the docs/44 room label. */
  private _roomAgeDotColors(room: RoomConfig, vac: VacuumConfig, vacs?: VacuumConfig[]): Array<{ kind: string; color: string; days: number | null }> {
    const rec = this._intRoomRec(vac, room);
    if (rec) {
      // Merged map: the room's freshness is the fleet's (dry-only + wet-only
      // robots together still clean a room both ways), not just whichever
      // vacuum happened to define the room.
      const ct = (vacs?.length ? vacs : [vac]).map((v) => this._vacCleanType(v))
        .reduce((a, c) => ({ dry: a.dry || c.dry, wet: a.wet || c.wet }), { dry: false, wet: false });
      const out: Array<{ kind: string; color: string; days: number | null }> = [];
      if (ct.dry) { const d = this._ageDaysFromIso(rec.dry); out.push({ kind: "dry", color: this._colorForAgeDays(d), days: d }); }
      if (ct.wet) { const d = this._ageDaysFromIso(rec.wet); out.push({ kind: "wet", color: this._colorForAgeDays(d), days: d }); }
      return out;
    }
    if (!room.last_clean_entity) return [];
    const d = this._roomAgeDays(room);
    return [{ kind: "any", color: this._colorForAgeDays(d), days: d }];
  }

  /** docs/44 F1 (K3/W5): one calm pill per room — optional icon, the room's
   *  name and its dry/wet freshness dots — replacing the bare icon plus the
   *  7px corner dots. Sits where the icon used to sit (the room's
   *  `icon_anchor`), counter-rotated with the map like every other on-map
   *  chip. Name/icon collapse via container queries when the room is too
   *  narrow ON SCREEN — which on a quarter-turned map is the room's LOCAL
   *  height, hence the `--q` variant querying height instead of width. */
  /** docs/54 B1: the integration's rules of a room (`room_rules`), each with
   *  `active` — read from any vacuum's sensor (the table is the same). */
  private _roomRules(roomKey: string): Array<Record<string, any>> {
    for (const v of this._config.vacuums) {
      const t = this._intAttrs(v)?.room_rules;
      if (t && typeof t === "object") return ((t as Record<string, any>)[roomKey] ?? []) as Array<Record<string, any>>;
    }
    return [];
  }

  private _ruleText(r: Record<string, any>): string {
    const ent = String(r.entity_id ?? "");
    const name = (this.hass.states[ent]?.attributes?.friendly_name as string | undefined) ?? ent;
    if (r.unknown) return this._t("Skipped — {name} is not available, so the rule cannot be checked", { name });
    return this._t(r.action === "stop" ? "Stops while {name} is {state}" : "Skipped while {name} is {state}", { name, state: String(r.state ?? "") });
  }

  private _renderRoomLabel(room: RoomConfig, vac: VacuumConfig, anchor: string, vacs?: VacuumConfig[]) {
    const dots = this._roomAgeDotColors(room, vac, vacs);
    const q = this._mapRotationDeg() % 180 !== 0;
    const nameless = anchor === "none";
    const held = this._roomRules(room.key).filter((r) => r.active);
    if (nameless && !dots.length && !held.length) return nothing;
    const tip = [
      ...held.map((r) => this._ruleText(r)),
      ...dots.map((d) => (d.kind === "any" ? "" : d.kind + " ") + this._ageBadgeStr(d.days)),
    ].join(" · ");
    return html`
      <span class="room-label ${q ? "room-label--q" : ""} ${nameless ? "room-label--dots" : ""}" title=${tip}>
        ${held.length ? html`<ha-icon class="room-label-rule" icon="mdi:hand-back-left"></ha-icon>` : nothing}
        ${!nameless && !this._config.room_icon_hidden && room.icon ? html`<ha-icon icon=${room.icon}></ha-icon>` : nothing}
        ${!nameless ? html`<span class="room-label-name">${room.name ?? room.key}</span>` : nothing}
        ${dots.length ? html`<span class="room-label-dots">${dots.map((d) => html`<span class="room-label-dot" style=${styleMap({ background: d.color })}></span>`)}</span>` : nothing}
      </span>`;
  }

  private _renderRoomAgeDots(room: RoomConfig, vac: VacuumConfig) {
    const rec = this._intRoomRec(vac, room);
    if (rec) {
      const ct = this._vacCleanType(vac);
      if (!ct.dry && !ct.wet) return nothing;
      const dry = this._ageDaysFromIso(rec.dry);
      const wet = this._ageDaysFromIso(rec.wet);
      return html`
        <span class="room-age-dots">
          ${ct.dry ? html`<span class="room-age-dot" style=${styleMap({ background: this._colorForAgeDays(dry) })}></span>` : nothing}
          ${ct.wet ? html`<span class="room-age-dot" style=${styleMap({ background: this._colorForAgeDays(wet) })}></span>` : nothing}
        </span>
      `;
    }
    // Degraded mode (no integration rec, docs/14 §8 — card still works
    // without the companion integration, just loses the dry/wet split):
    // a single dot from the legacy `last_clean_entity` helper, if configured.
    if (!room.last_clean_entity) return nothing;
    return html`
      <span class="room-age-dots">
        <span class="room-age-dot" style=${styleMap({ background: this._colorForAgeDays(this._roomAgeDays(room)) })}></span>
      </span>
    `;
  }

  /** docs/25 §7b: pointerdown for hold-to-inspect on a room overlay — raw
   *  pointer events (not `_holdStart`), same reason as the vac-icon-strip
   *  hold gesture: tap and hold drive genuinely different actions, and
   *  mixing `_holdStart`'s `preventDefault()` with a separate `@click`
   *  handler is unreliable across browsers. */
  private _onRoomPointerDown(room: RoomConfig, locked: boolean) {
    return (e: PointerEvent): void => {
      if (locked) return;
      e.preventDefault();
      this._cancelHold();
      this._holdId = "room-" + room.key;
      this._holdTimer = setTimeout(() => {
        this._holdTimer = null;
        this._holdId = null;
        this._inspectKey = this._inspectKey === room.key ? null : room.key;
      }, HOLD_DURATION_MS);
    };
  }

  /** Released before the hold fired → tap. If an inspect popup is open
   *  (for this room or another), the tap just dismisses it instead of
   *  toggling selection — avoids an accidental selection change on the
   *  same tap that closes the popup. Released after the hold already fired
   *  (popup just opened by the timer above) → swallow it, nothing to do. */
  private _onRoomPointerUp(room: RoomConfig, vac: VacuumConfig, vacs: VacuumConfig[] | undefined, locked: boolean) {
    return (): void => {
      if (locked) return;
      if (this._holdTimer !== null) {
        this._cancelHold();
        if (this._inspectKey !== null) { this._inspectKey = null; return; }
        // docs/52: while a job runs a tap adds the room to it (the queue's
        // "Add a room" panel, pre-filled) instead of changing the selection.
        const jp = this._jobProgress();
        if (jp && this._jobLanes(jp) && this.hass.services?.["anyvac"]?.["edit_job"]) {
          this._queueSel = null;
          this._queueAdd = { room: room.key, mode: this._queueAdd?.mode ?? this._planMode };
          if (!this._usesPlanColumn()) this._queueSheet = true;
          return;
        }
        if (vacs) this._toggleRoomAcross(room.key, vacs); else this._toggleRoom(room, vac);
      } else {
        this._holdId = null;
      }
    };
  }

  /** docs/25 §7b: the per-room detail (age, assigned vacuum) that used to
   *  live permanently in the portrait dock room list, which the minimalist
   *  cockpit now hides by default (§7c/§7e). `stopPropagation` on the popup
   *  itself so a tap inside it (e.g. the pin-cycle chip) doesn't also reach
   *  the room button underneath and re-toggle/dismiss.
   *
   *  Field-caught (2026-07-24, third round): rendered as a SIBLING of the
   *  room's `<button>`, not a child — earlier attempts nested it inside the
   *  button and fought the selected room's own border-image/box-shadow
   *  (glow visibly bleeding through even at 99% opaque background +
   *  `isolation: isolate`, see 0.72.4's doc comment for the failed
   *  theory). Positioning it as an independent sibling at the room's own
   *  `map_x`/`map_y` point (same coordinates the button itself uses)
   *  sidesteps the whole question — there is no parent/child relationship
   *  left for the button's paint to interact with, by construction, not by
   *  fighting z-index/stacking-context edge cases.
   *  KNOWN LIMITATION (v1): not edge-aware on the horizontal axis, and the
   *  map region still clips overflow — a room very close to the left/right
   *  edge can get its popup partly cut off. Revisit after field feedback. */
  private _renderRoomInspect(room: RoomConfig, vac: VacuumConfig, selected: boolean, opts?: { vacs?: VacuumConfig[] }) {
    const rec = this._intRoomRec(vac, room);
    const dry = this._ageDaysFromIso(rec?.dry);
    const wet = this._ageDaysFromIso(rec?.wet);
    const badge = (d: number | null) => (d === null ? "—" : d < 1 ? "<1d" : Math.round(d) + "d");
    // docs/46 G2: how complete the last clean was (+ the "part of the room was
    // not reached" warning) — moved here from the landscape room list. Only
    // below 100 %, like the themed rows showed it.
    const cov = this._roomCoverageRec(vac, room);
    const covFmt = (pct: number | null | undefined) => (pct == null || pct >= 100 ? "" : pct + "%");
    const dryEnt = selected ? this._planPreview?.dry.get(room.key) : undefined;
    const wetEnt = selected ? this._planPreview?.wet.get(room.key) : undefined;
    // Each chip cycles only among vacuums capable of ITS OWN type — see the
    // 2026-07-25 fix note on `_cycleRoomPin`.
    const canCycleDry = this._pinCandidates(room.key, "dry").length > 1;
    const canCycleWet = this._pinCandidates(room.key, "wet").length > 1;
    const pinTap = (kind: "dry" | "wet", shown: string | undefined) =>
      (kind === "dry" ? canCycleDry : canCycleWet)
        ? (e: Event) => { e.stopPropagation(); this._cycleRoomPin(room.key, kind, shown); }
        : undefined;
    // Same point the room's own <button> is anchored at (see the doc comment
    // above) — centering here, rather than below/above the room, is ALSO
    // still correct for size/rotation reasons (0.72.3): a rotation's center
    // point never moves under that rotation, so this lands on the same
    // screen spot regardless of room size or map orientation.
    return html`
      <div class="room-inspect" style=${styleMap({ left: (room.map_x ?? 0) + "%", top: (room.map_y ?? 0) + "%" })}
        @click=${(e: Event) => e.stopPropagation()}>
        <div class="room-inspect-inner">
          <div class="room-inspect-name">${room.name ?? room.key}</div>
          <div class="room-inspect-ages">
            <span class="dock-age"><ha-icon icon="mdi:broom"></ha-icon><b style=${styleMap({ color: this._colorForAgeDays(dry) })}>${badge(dry)}</b>${this._renderCovBadge(cov, "dry", covFmt)}</span>
            <span class="dock-age"><ha-icon icon="mdi:water"></ha-icon><b style=${styleMap({ color: this._colorForAgeDays(wet) })}>${badge(wet)}</b>${this._renderCovBadge(cov, "wet", covFmt)}</span>
          </div>
          ${dryEnt || wetEnt ? html`
            <div class="dock-avatars">
              ${dryEnt ? this._vacChip(dryEnt, pinTap("dry", dryEnt)) : nothing}
              ${wetEnt ? this._vacChip(wetEnt, pinTap("wet", wetEnt)) : nothing}
            </div>` : nothing}
          ${this._roomRules(room.key).map((r) => html`
            <div class="room-inspect-rule ${r.active ? "room-inspect-rule--on" : ""}">
              <ha-icon icon=${r.active ? "mdi:hand-back-left" : "mdi:hand-back-left-outline"}></ha-icon><span>${this._ruleText(r)}</span>
            </div>`)}
        </div>
      </div>
    `;
  }

  /** docs/44 F4 (W1): per-room fill state of the running orchestrated job,
   *  straight from `job_progress.rooms` (docs/14 — the card derives nothing
   *  but a mean of the published pass percentages). Recomputed only when the
   *  published object changes. Also tracks which rooms turned `done` while
   *  this card was watching — only those get the one-shot sheen, so opening
   *  the dashboard mid-job doesn't flash every finished room at once. */
  private _roomFill(): Map<string, { frac: number; done: boolean; color: string; sheen: boolean }> {
    const jp = this._jobProgress();
    if (jp === this._fillJp && this._fillMap) return this._fillMap;
    this._fillJp = jp;
    const out = new Map<string, { frac: number; done: boolean; color: string; sheen: boolean }>();
    if (!jp || !Array.isArray(jp.rooms)) {
      this._doneSeen = null;
      this._sheenRooms.clear();
      this._fillMap = out;
      return out;
    }
    const byRoom = new Map<string, Array<Record<string, any>>>();
    for (const r of jp.rooms as Array<Record<string, any>>) {
      if (typeof r?.room !== "string") continue;
      const list = byRoom.get(r.room) ?? [];
      list.push(r);
      byRoom.set(r.room, list);
    }
    const colorOf = (ent: unknown) => {
      const v = this._config.vacuums.find((x) => x.entity === ent);
      return v ? this._color(v) : "#8a8f98";
    };
    const firstSight = this._doneSeen === null;
    const seen = this._doneSeen ?? new Set<string>();
    for (const [name, rows] of byRoom) {
      const done = rows.every((r) => r.state === "done");
      const sum = rows.reduce((a, r) => a + (r.state === "done" ? 100 : Math.max(0, Math.min(100, Number(r.pct) || 0))), 0);
      const pick = rows.find((r) => r.state === "active") ?? [...rows].reverse().find((r) => r.state === "done") ?? rows[0];
      if (done && !seen.has(name)) {
        seen.add(name);
        if (!firstSight) this._sheenRooms.add(name);
      }
      out.set(name, { frac: sum / (100 * rows.length), done, color: colorOf(pick?.vacuum), sheen: this._sheenRooms.has(name) });
    }
    this._doneSeen = seen;
    this._fillMap = out;
    return out;
  }

  private _renderRoomFill(room: RoomConfig) {
    const f = this._roomFill().get(room.key) ?? (room.name ? this._roomFill().get(room.name) : undefined);
    if (!f || (!f.done && f.frac <= 0)) return nothing;
    // Tone rises with coverage (max 0.22); a finished room keeps the full,
    // calm tone after its one-shot sheen.
    const op = f.done ? 0.22 : 0.04 + 0.18 * f.frac;
    return html`<span class="room-fill ${f.done ? "room-fill--done" : ""}" style=${styleMap({ background: f.color, opacity: op.toFixed(3) })}></span>${
      f.sheen ? html`<span class="room-sheen"></span>` : nothing}`;
  }

  private _renderRoomOverlay(room: RoomConfig, vac: VacuumConfig, opts?: { vacs?: VacuumConfig[]; wholeHome?: boolean }) {
    const selected = opts?.vacs ? this._isRoomSelectedAny(room.key, opts.vacs) : this._isRoomSelected(room, vac);
    // docs/25 §5: nothing explicitly selected = whole home is the implicit
    // plan (START is already meaningful, see _renderDock/_renderStartBar).
    // The map should say so too, but *gently* — this is a glanceable "this is
    // what will run", one weight class below an actual selected room (no
    // gradient border, no glow, no white icon — those stay reserved for
    // explicit picks so "who's assigned" info isn't implied here).
    const wholeHome = !selected && !!opts?.wholeHome;
    // docs/25 §7d: border/icon color is reserved for interaction state only
    // (normal/whole-home/selected, one white-family channel) — age used to
    // share this channel (`_colorForAgeDays` painting the border/icon) and
    // fought both the selection highlight and the room icon's own stable
    // identity (an icon painted a different color every day by how stale
    // the room is isn't actually recognizable at a glance). Age moved to
    // `_renderRoomAgeDots` below.
    const NEUTRAL_BORDER = "rgba(255,255,255,0.22)";
    const NEUTRAL_ICON = "rgba(255,255,255,0.55)";
    const anchor = room.icon_anchor ?? "c";
    // Mutual exclusion (docs/19 A3): while Pin & Go / Zone is active, room
    // selection is a different, contradictory intent (targeting a point/zone,
    // not a whole room) — disable it entirely rather than let both interpret
    // the same click.
    const locked = this._mapMode !== "normal";
    // Selection = a neutral highlight, never a vacuum's identity color (docs/19
    // A1): the old `this._color(vac)` fill collided with the age-gradient (S6's
    // green == "cleaned <2 days ago" green) and, in merged mode, was arbitrary
    // anyway — `vac` here is whichever vacuum's room list happened to define
    // this room, not necessarily who actually cleans it. Who's assigned is now
    // shown via avatar chips (reused from the dock) instead of area tinting.
    const SEL = "#ffffff";
    // Selected border as white with a crisp light-blue accent right in the
    // middle (user's revived idea, refined: a thin bright seam reads better at
    // this size than a broad 50% blend) — via `border-image` (needs a real
    // border shorthand for width/style first; unselected rooms keep a flat colour).
    const SEL_GRADIENT = "linear-gradient(135deg, #ffffff 0%, #ffffff 46%, #8ecbff 50%, #ffffff 54%, #ffffff 100%) 1";

    if (room.map_w !== undefined && room.map_h !== undefined) {
      // ── Rectangle mód ──────────────────────────────────────────
      const ANCHOR: Record<string, [string, string]> = {
        tl: ["flex-start","flex-start"], t:  ["center","flex-start"], tr: ["flex-end","flex-start"],
        l:  ["flex-start","center"],     c:  ["center","center"],     r:  ["flex-end","center"],
        bl: ["flex-start","flex-end"],   b:  ["center","flex-end"],   br: ["flex-end","flex-end"],
      };
      const [jc, ai] = ANCHOR[anchor] ?? ["center", "center"];
      const themed = this._themed();
      const borderW = (selected
        ? (this._config.room_border_selected ?? 4)
        : wholeHome && !themed ? Math.max(3, this._config.room_border_normal ?? 2)
        : (this._config.room_border_normal ?? 2)) + "px";
      // First pass at this (0.68.2) was too subtle to read at a glance on a
      // real floorplan image (field feedback 2026-07-23: "if I didn't know
      // about it, I wouldn't see it at all") — bumped border/bg opacity and
      // added a soft glow so whole-home clearly reads as "highlighted",
      // while still staying a visible notch below `selected`'s crisp
      // gradient border + strong glow.
      let borderC = selected ? SEL + "E0" : wholeHome ? "rgba(255,255,255,0.75)" : NEUTRAL_BORDER;
      let bg = selected ? SEL + "22" : wholeHome ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.06)";
      let shadow = selected ? "0 0 18px rgba(255,255,255,0.7)" : wholeHome ? "0 0 10px rgba(255,255,255,0.4)" : "none";
      // docs/44 F1 (K3): themed map is calm by default. Whole-home stops
      // outlining every room (that "this is what START runs" message now lives
      // in text — dock footer / START bar, later the F2 hero), and an explicit
      // pick becomes an accent inner edge + tint instead of a white glowing
      // frame, so five selected rooms no longer read as five alarms. Border
      // WIDTHS still come from room_border_normal/selected. Legacy unchanged.
      if (themed) {
        borderC = selected ? "rgb(var(--avc-accent-rgb))" : NEUTRAL_BORDER;
        bg = selected ? "rgba(var(--avc-accent-rgb), 0.14)" : "rgba(0,0,0,0.04)";
        shadow = selected ? "inset 0 0 22px rgba(var(--avc-accent-rgb), 0.32)" : "none";
      }
      // Who's assigned (dry/wet), from the backend plan preview — only known
      // once selected (the preview is computed for the current selection).
      const dryEnt = selected ? this._planPreview?.dry.get(room.key) : undefined;
      const wetEnt = selected ? this._planPreview?.wet.get(room.key) : undefined;
      const holdId = "room-" + room.key;
      return html`
        <button
          class="room-overlay ${locked ? "room-overlay--locked" : ""} ${this._holdId === holdId ? "room-overlay--holding" : ""}"
          ?disabled=${locked}
          style=${styleMap({
            left: (room.map_x ?? 0) + "%", top: (room.map_y ?? 0) + "%",
            width: room.map_w + "%", height: room.map_h + "%",
            border: borderW + " solid " + borderC,
            borderImage: selected && !themed ? SEL_GRADIENT : "none",
            background: bg, boxShadow: shadow,
            justifyContent: jc, alignItems: ai,
          })}
          @pointerdown=${this._onRoomPointerDown(room, locked)}
          @pointerup=${this._onRoomPointerUp(room, vac, opts?.vacs, locked)}
          @pointerleave=${this._holdEnd}
          @pointercancel=${this._holdEnd}
          title=${locked ? this._t("Room selection is off while placing a pin/zone") : room.name} aria-label=${room.name}
          aria-pressed=${selected ? "true" : "false"}
        >
          ${themed ? this._renderRoomFill(room) : nothing}
          ${this._startSeq?.delay.has(room.key) ? html`<span class="room-seq"
              style=${styleMap({ animationDelay: this._startSeq.delay.get(room.key) + "s" })}></span>` : nothing}
          <div class="hold-ring"></div>
          ${themed ? this._renderRoomLabel(room, vac, anchor, opts?.vacs) : html`
            ${!this._config.room_icon_hidden && anchor !== "none" && room.icon ? html`
              <ha-icon icon=${room.icon}
                style=${styleMap({ color: selected ? "white" : NEUTRAL_ICON, "--mdc-icon-size": "16px" })}>
              </ha-icon>
            ` : nothing}
            ${this._renderRoomAgeDots(room, vac)}`}
          ${/* Field fixes same day (2026-08-03), full history in CHANGELOG
               1.0.1-1.0.6: the edge-anchored approach (CSS top/bottom/left/
               right, counter-rotated via .avc-rot's --map-rot rule) picked
               the CORRECT local room corner for all four right angles
               (verified by matrix simulation, see below — that part was
               never wrong) but was still off for 90°/270° specifically:
               those two ALSO apply a ±90° SELF-rotation to the chip itself
               (to cancel the ambient rotation and keep its text upright),
               and a ±90° self-rotation SWAPS the chip's own effective
               width/height before the ambient rotation carries it further —
               a "2px from local top/right" edge inset doesn't account for
               that swap, so the chip landed roughly chip-height px off from
               the intended corner (matches the field-reported "overflows
               past the top/right of the map" symptom exactly: ~21px
               overshoot ≈ 2px inset + 19px chip height). 0°/180° never had
               this problem (a 0° or 180° self-rotation never swaps width/
               height), which is why 1.0.4/1.0.5 field-tested fine for those
               two despite the same root gap existing latently for 90/270.
               Fix: a rotation-proof anchoring trick instead of edge insets.
               A zero-size OUTER anchor point sits at the local room corner
               that maps to visual bottom-right (same corner table as
               before, just expressed as a point instead of a CSS edge).
               The INNER chip pins to that point via its OWN bottom-right
               corner as transform-origin (100% 100%) — the pivot a
               rotation turns around is invariant under that SAME rotation
               regardless of angle, sidestepping the width/height-swap
               problem entirely — plus a small translate for the 2px visual
               inset, pre-solved per angle so it always reads as "2px up-
               and-left of the room's true corner" in FINAL screen space.
               Verified by simulating the full CSS transform chain as 2D
               affine matrices (Python), checked against the live-measured
               DOM geometry from the actual bug report, for all four angles
               and multiple room/chip sizes — not just reasoned by hand, since
               the earlier hand-derived fixes (1.0.4/1.0.5) had already gone
               wrong twice. Dropped 1.0.6's max-width/wrap-reverse narrow-room
               guard: the live measurement that motivated it (~21px overflow
               on rooms of very different widths, including a 990px-wide one)
               turned out to be fully explained by this same rotation bug,
               not a real content-width problem — simplifying back out rather
               than keep an untested fix for an invalidated hypothesis. */
            (dryEnt || wetEnt) ? (() => {
              const totalRot = this._mapRotationDeg();
              // Local room corner that maps to visual bottom-right — same
              // table as 1.0.5, now a point instead of an edge inset.
              const outerPos =
                totalRot === 90  ? { top: "0%", left: "100%" }    // local TR
                : totalRot === 180 ? { top: "0%", left: "0%" }      // local TL
                : totalRot === 270 ? { top: "100%", left: "0%" }    // local BL
                : { top: "100%", left: "100%" };                    // local BR (0°)
              // 2px visual inset, pre-solved per angle (dx,dy in the chip's
              // own pre-ambient-rotation local frame) so it lands as exactly
              // 2px up-and-left of the room's true corner on screen — see
              // comment above for how this was derived/verified.
              const INSET = 2;
              const rad = (totalRot * Math.PI) / 180;
              const dx = (-INSET * (Math.cos(rad) + Math.sin(rad))).toFixed(2);
              const dy = (-INSET * (Math.cos(rad) - Math.sin(rad))).toFixed(2);
              return html`
                <span class="room-overlay-assign-anchor ${totalRot % 180 !== 0 ? "room-overlay-assign-anchor--q" : ""}" style=${styleMap(outerPos)}>
                  <span class="room-overlay-assign"
                    style=${styleMap({ transform: `translate(${dx}px, ${dy}px) rotate(calc(-1 * var(--map-rot)))` })}>
                    ${dryEnt ? this._vacChip(dryEnt) : nothing}
                    ${wetEnt ? this._vacChip(wetEnt) : nothing}
                  </span>
                </span>
              `;
            })() : nothing}
          ${this._renderRoomGauge(opts?.vacs ?? [vac], room)}
        </button>
        ${this._inspectKey === room.key ? this._renderRoomInspect(room, vac, selected, opts) : nothing}
      `;
    }

    // ── Point mód (legacy) ──────────────────────────────────────
    const bg = selected ? SEL + "A8" : wholeHome ? "rgba(255,255,255,0.32)" : "rgba(0,0,0,0.55)";
    const shadow = selected ? "0 0 12px rgba(255,255,255,0.8)" : wholeHome ? "0 0 8px rgba(255,255,255,0.45)" : "none";
    const holdIdPt = "room-" + room.key;
    return html`
      <button
        class="room-btn ${locked ? "room-overlay--locked" : ""} ${this._holdId === holdIdPt ? "room-overlay--holding" : ""}"
        ?disabled=${locked}
        style=${styleMap({
          left: (room.map_x ?? 0) + "%", top: (room.map_y ?? 0) + "%",
          background: bg,
          border: "4px solid " + (selected ? SEL : wholeHome ? "rgba(255,255,255,0.7)" : NEUTRAL_BORDER),
          borderImage: selected ? SEL_GRADIENT : "none",
          boxShadow: shadow,
        })}
        @pointerdown=${this._onRoomPointerDown(room, locked)}
        @pointerup=${this._onRoomPointerUp(room, vac, opts?.vacs, locked)}
        @pointerleave=${this._holdEnd}
        @pointercancel=${this._holdEnd}
        title=${locked ? this._t("Room selection is off while placing a pin/zone") : room.name} aria-label=${room.name}
        aria-pressed=${selected ? "true" : "false"}
      >
        <div class="hold-ring"></div>
        ${!this._config.room_icon_hidden ? html`
          <ha-icon icon=${room.icon || "mdi:square"}
            style=${styleMap({ color: selected ? "white" : "rgba(255,255,255,0.5)" })}>
          </ha-icon>
        ` : nothing}
        ${this._renderRoomAgeDots(room, vac)}
        ${this._renderRoomGauge(opts?.vacs ?? [vac], room)}
      </button>
      ${this._inspectKey === room.key ? this._renderRoomInspect(room, vac, selected, opts) : nothing}
    `;
  }

  // ── Render: status card ─────────────────────────────────────────────────

  /** v1.1.0 (2026-08-03, user-approved mockup): condensed two-line info block
   *  that sits BESIDE the small circular avatar (`.status-avatar`,
   *  `_renderStatusCard`) instead of the old wide `.status-left`/`.status-right`
   *  split — name+status on line 1, room+battery+last-clean on line 2. The
   *  live cleaning percentage folds into line 1 next to the status label
   *  (`_renderProgress` below still renders the actual bar; this is just the
   *  number, so it's visible even where the bar's thin track is easy to miss). */
  private _renderStatusRow(vac: VacuumConfig) {
    const [label, labelColor, statusIcon] = this._statusInfo(vac);
    const bat = this._battery(vac);
    const lastClean = this._lastCleanStr(vac);
    const name = vac.name ?? vac.entity.split(".")[1] ?? vac.entity;
    const prog = this._progress(vac);

    // Current room
    const crid = this._ent(vac, "current_room");
    const roomState = crid ? this.hass.states[crid]?.state : null;
    const currentRoom = roomState && roomState !== "unknown" && roomState !== "unavailable"
      ? roomState : null;

    // Error
    const erid = this._ent(vac, "error");
    const errState = erid ? this.hass.states[erid]?.state : null;
    const hasError = this._hasError(vac);

    return html`
      ${hasError ? html`
        <div class="error-row">
          <ha-icon icon="mdi:alert-circle" style="color:rgb(var(--avc-err-rgb))"></ha-icon>
          <span style="color:rgb(var(--avc-err-rgb));font-size:var(--avc-th-fs-xs,11px);font-weight:600">${errState}</span>
        </div>
      ` : nothing}
      <div class="status-line1">
        <span class="model-label">${name}</span>
        <span class="status-label" style=${styleMap({ color: labelColor })}>
          <ha-icon class="status-icon" icon=${statusIcon}></ha-icon>${label}${prog !== null ? html` &middot; ${prog}&thinsp;%` : nothing}
        </span>
      </div>
      <div class="status-line2">
        ${currentRoom ? html`
          <span class="current-room">
            <ha-icon icon="mdi:map-marker" style="--mdc-icon-size:12px;color:rgba(var(--avc-ink-rgb),0.4)"></ha-icon>
            ${currentRoom}
          </span>
        ` : html`<span></span>`}
        <span class="status-meta">
          ${bat !== null ? html`
            <span class="battery">
              <ha-icon icon=${this._batIcon(bat)} style=${styleMap({ color: this._batColor(bat) })}></ha-icon>
              <span style=${styleMap({ color: this._batColor(bat) })}>${bat}&thinsp;%</span>
            </span>
          ` : nothing}
          <span class="last-clean">
            <ha-icon icon="mdi:history"></ha-icon>
            <span>${lastClean}</span>
          </span>
        </span>
      </div>
    `;
  }

  private _renderProgress(vac: VacuumConfig) {
    const prog = this._progress(vac);
    if (prog === null) return nothing;
    const color = this._color(vac);
    return html`
      <div class="progress">
        <div class="progress-track">
          <div class="progress-fill" style=${styleMap({ width: prog + "%", background: color })}></div>
        </div>
        <span class="progress-label" style=${styleMap({ color })}>${prog}&thinsp;%</span>
      </div>
    `;
  }

  private _renderActions(vac: VacuumConfig, vacIdx: number) {
    const color = this._color(vac);

    // Pending Pin & Go / Zone for THIS vacuum (docs/19 meta bar fix): the START
    // slot itself becomes the mode-aware action — "send here" / "clean zone
    // here" — instead of a separate banner stacked above the controller. Takes
    // priority over the normal start/pause/resume states: picking a vacuum for
    // a pin/zone is itself the intent, and in practice the vacuum is idle
    // whenever this is relevant.
    const pin = this._pinPending?.[vac.entity];
    const zone = this._zonePending?.[vac.entity];
    if (pin || zone) {
      const hId = "modeaction-" + vacIdx;
      const label = zone ? "Clean zone" : "Send here";
      const icon = zone ? "mdi:select-drag" : "mdi:map-marker-radius";
      const action = () => { if (zone) this._confirmZone(vac); else this._confirmPin(vac); };
      return html`
        <div class="actions">
          <button
            class="action-btn ${this._holdId === hId ? "action-btn--holding" : ""}"
            style=${styleMap({ background: this._colorBg(vac), border: "1px solid " + color + "80" })}
            @pointerdown=${this._holdStart(hId, action)}
            @pointermove=${this._holdMove}
            @pointerup=${this._holdEnd}
            @pointerleave=${this._holdEnd}
            @pointercancel=${this._holdEnd}
          >
            <div class="hold-ring"></div>
            <ha-icon icon=${icon} style=${styleMap({ color })}></ha-icon>
            <span>${label}</span>
          </button>
          ${zone && this.hass.services?.["anyvac"]?.["set_saved_zone"] ? html`
            <button class="mtbtn zone-save" title=${this._t("Save this zone")} aria-label=${this._t("Save this zone")}
              @click=${(e: Event) => { e.stopPropagation(); this._startZoneSave(vac); }}>
              <ha-icon icon="mdi:content-save-outline"></ha-icon></button>` : nothing}
        </div>
      `;
    }

    const cleaning = this._isCleaning(vac);
    const paused = this._isPaused(vac);
    const hasRooms = this._hasSelectedRooms(vac);
    const mins = this._totalCleanMins(vac);
    const timeStr = this._timeStr(mins);


    if (paused) {
      const hId = "resume-" + vacIdx;
      return html`
        <div class="actions">
          <button
            class="action-btn ${this._holdId === hId ? "action-btn--holding" : ""}"
            style=${styleMap({ background: this._colorBg(vac), border: "1px solid " + color + "80" })}
            @pointerdown=${this._holdStart(hId, () => this._resume(vac))}
            @pointermove=${this._holdMove}
            @pointerup=${this._holdEnd}
            @pointerleave=${this._holdEnd}
            @pointercancel=${this._holdEnd}
          >
            <div class="hold-ring"></div>
            <ha-icon icon="mdi:play" style=${styleMap({ color })}></ha-icon>
            <span>Resume</span>
          </button>
          <button
            class="action-btn action-btn--secondary"
            @click=${() => this._dock(vac)}
          >
            <ha-icon icon="mdi:home" style="color:rgba(var(--avc-info-rgb),0.6)"></ha-icon>
            <span>Dock</span>
          </button>
        </div>
      `;
    }

    if (cleaning) {
      const hId = "pause-" + vacIdx;
      return html`
        <div class="actions">
          <button
            class="action-btn action-btn--warn ${this._holdId === hId ? "action-btn--holding" : ""}"
            @pointerdown=${this._holdStart(hId, () => this._pause(vac))}
            @pointermove=${this._holdMove}
            @pointerup=${this._holdEnd}
            @pointerleave=${this._holdEnd}
            @pointercancel=${this._holdEnd}
          >
            <div class="hold-ring"></div>
            <ha-icon icon="mdi:pause" style="color:rgb(var(--avc-warn-rgb))"></ha-icon>
            <span>Pause</span>
          </button>
        </div>
      `;
    }

    const hId = "start-" + vacIdx;
    const startBg = hasRooms ? this._colorBg(vac) : "var(--avc-disabled)";
    const startBorder = hasRooms ? "1px solid " + color + "80" : "1px solid rgba(var(--avc-ink-rgb),0.1)";
    const startIconColor = hasRooms ? color : "rgba(var(--avc-ink-rgb),0.2)";
    const startTextColor = hasRooms ? "rgb(var(--avc-ink-rgb))" : "rgba(var(--avc-ink-rgb),0.25)";
    // v1.1.0 (2026-08-03, user-approved mockup): the old per-room icon strip
    // (every configured room as its own tiny icon, colored if selected) was
    // read-only display, not a control — replaced with a plain "N/M rooms"
    // count. Selection itself still happens on the map / via the room list,
    // unchanged; this just stopped being the tallest thing in the idle state.
    const rooms = this._roomsFor(vac);
    const selCount = rooms.filter((r) => this._isRoomSelected(r, vac)).length;
    const roomsStr = rooms.length > 0 ? `${selCount}/${rooms.length} ${this._pl(rooms.length, "room|rooms")}` : "";
    const metaStr = [roomsStr, timeStr].filter(Boolean).join(" · ");

    return html`
      <div class="actions actions--idle">
        ${this._renderPresetChips(vac)}
        <button
          class="action-btn ${hasRooms && this._holdId === hId ? "action-btn--holding" : ""}"
          style=${styleMap({ background: startBg, border: startBorder, flex: "1" })}
          ?disabled=${!hasRooms}
          @pointerdown=${hasRooms ? this._holdStart(hId, () => this._startClean(vac)) : nothing}
          @pointermove=${this._holdMove}
          @pointerup=${this._holdEnd}
          @pointerleave=${this._holdEnd}
          @pointercancel=${this._holdEnd}
        >
          <div class="hold-ring"></div>
          <ha-icon icon="mdi:play" style=${styleMap({ color: startIconColor })}></ha-icon>
          <div class="start-body">
            <span style=${styleMap({ color: startTextColor })}>${hasRooms ? this._t("START") : this._t("Select rooms")}</span>
            ${metaStr ? html`<small style="color:rgba(var(--avc-ink-rgb),0.4)">${metaStr}</small>` : nothing}
          </div>
        </button>
      </div>
    `;
  }

  /** docs/44 F2: the running orchestrated job's progress, as published by the
   *  integration (coordinator-wide, so any vacuum's sensor carries it). */
  private _jobProgress(): Record<string, any> | null {
    for (const v of this._config.vacuums) {
      const jp = this._intAttrs(v)?.job_progress as Record<string, any> | undefined;
      if (jp?.active) return jp;
    }
    return null;
  }

  /** The one place clock times are formatted (docs/50): follows hass.locale,
   *  including the user's 12/24 h profile setting. */
  private _clockStr(iso: string | undefined): string {
    return fmtClock(this.hass, iso);
  }

  /** docs/50: English source text is the key; `{name}` placeholders. */
  private _t(key: string, params?: Record<string, string | number>): string {
    return tr(this.hass, key, params);
  }

  /** Noun form for a count: `_pl(3, "room|rooms")`. */
  private _pl(n: number, key: string): string {
    return plural(this.hass, n, key);
  }

  private _vacName(vac: VacuumConfig): string {
    return vac.name ?? vac.entity.split(".")[1] ?? vac.entity;
  }

  /** docs/44 F2 (W6): avatar inside a battery ring; the ring pulses while charging. */
  private _renderBattRing(vac: VacuumConfig, size: number) {
    const bat = this._battery(vac);
    const status = this.hass.states[this._ent(vac, "status") ?? vac.entity]?.state ?? "";
    const charging = status === "charging";
    const r = size / 2 - 2.5;
    const c = 2 * Math.PI * r;
    const pct = bat ?? 0;
    const ringCol = bat === null ? "rgba(var(--avc-ink-rgb),0.2)" : pct <= 20 ? "rgb(var(--avc-err-rgb))" : pct <= 40 ? "rgb(var(--avc-warn-rgb))" : "rgb(var(--avc-ok-rgb))";
    const inner = size - 10;
    return html`
      <span class="batt-ring" style=${styleMap({ width: size + "px", height: size + "px" })}
        title=${bat !== null ? `Battery ${bat} %` : ""}>
        <svg width=${size} height=${size} viewBox="0 0 ${size} ${size}" aria-hidden="true">
          <circle cx=${size / 2} cy=${size / 2} r=${r} fill="none" style="stroke: rgba(var(--avc-ink-rgb),0.1)" stroke-width="3"></circle>
          ${bat !== null ? svg`<circle class=${charging ? "batt-ring-arc batt-ring-arc--charging" : "batt-ring-arc"} cx=${size / 2} cy=${size / 2} r=${r} fill="none"
            style=${"stroke: " + ringCol} stroke-width="3" stroke-linecap="round"
            stroke-dasharray="${((c * pct) / 100).toFixed(1)} ${c.toFixed(1)}"></circle>` : nothing}
        </svg>
        ${vac.image
          ? html`<img src=${vac.image} alt="" style=${styleMap({ width: inner + "px", height: inner + "px" })}>`
          : html`<ha-icon icon="mdi:robot-vacuum" style=${styleMap({ color: this._color(vac), "--mdc-icon-size": inner * 0.6 + "px" })}></ha-icon>`}
        ${charging ? html`<span class="batt-ring-bolt"><ha-icon icon="mdi:lightning-bolt"></ha-icon></span>` : nothing}
        ${this._attnDot(vac)}
      </span>`;
  }

  /** docs/44 F2 (W4): left half of the landscape meta bar — what the home is
   *  doing right now, in one glance. All numbers come from the integration
   *  (`job_progress`, room ages); the card only formats them. */
  private _renderHero(vacs: VacuumConfig[]) {
    const withInt = vacs.filter((v) => this._intAttrs(v));
    if (!withInt.length) return nothing;
    const jp = this._jobProgress();
    if (jp) {
      const done = Number(jp.rooms_done ?? 0);
      const total = Math.max(1, Number(jp.rooms_total ?? 0));
      const pct = Math.round((100 * done) / total);
      const r = 17, c = 2 * Math.PI * r;
      const who = Object.entries((jp.vacuums ?? {}) as Record<string, any>)
        .filter(([, v]) => v?.room)
        .map(([ent, v]) => {
          const vc = this._config.vacuums.find((x) => x.entity === ent);
          const nm = vc ? this._vacName(vc) : ent.split(".")[1];
          return this._t(v.kind === "wet" ? "{name} mopping {room}" : "{name} in {room}", { name: nm, room: v.room });
        });
      const left = Math.round(Number(jp.eta_min_left ?? 0));
      const open = this._jobLanes(jp) && !this._usesPlanColumn() ? () => { this._queueSheet = true; } : undefined;
      return html`
        <div class="meta-hero ${open ? "meta-hero--open" : ""}" role=${open ? "button" : nothing} tabindex=${open ? "0" : nothing}
          aria-label=${open ? this._t("Open the queue") : nothing}
          @click=${open ?? nothing}
          @keydown=${open ? (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } : nothing}>
          <span class="hero-ring" aria-hidden="true">
            <svg width="40" height="40" viewBox="0 0 40 40">
              <circle cx="20" cy="20" r=${r} fill="none" style="stroke: rgba(var(--avc-ink-rgb),0.1)" stroke-width="3.5"></circle>
              <circle cx="20" cy="20" r=${r} fill="none" style="stroke: rgb(var(--avc-accent-rgb))" stroke-width="3.5" stroke-linecap="round"
                stroke-dasharray="${((c * pct) / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 20 20)"></circle>
            </svg>
            <b>${done}/${jp.rooms_total ?? 0}</b>
          </span>
          <span class="hero-text">
            <span class="hero-title">${this._t(jp.open_wait ? "Cleaning · done not before {time}" : "Cleaning · done around {time}", { time: this._clockStr(jp.finish_at) })}${this._etaBand(jp.finish_band_min, jp.confidence)}</span>
            <span class="hero-sub">${this._t("{n} min left", { n: left })}${who.length ? " · " + who.join(" · ") : ""}</span>
          </span>
        </div>`;
    }
    const busy = vacs.filter((v) => this._isCleaning(v));
    const age = (t: "dry" | "wet") => {
      const d = this._oldestAgeDays(withInt, t);
      return d === null ? null : d < 1 ? this._t("today") : this._t("{n} d ago", { n: Math.round(d) });
    };
    const dry = age("dry"), wet = age("wet");
    const sub = [dry ? this._t("vacuumed {when}", { when: dry }) : "", wet ? this._t("mopped {when}", { when: wet }) : ""].filter(Boolean).join(" · ");
    return html`
      <div class="meta-hero">
        <span class="hero-badge"><ha-icon icon=${busy.length ? "mdi:broom" : "mdi:home-outline"}></ha-icon></span>
        <span class="hero-text">
          <span class="hero-title">${busy.length ? this._t(busy.length > 1 ? "{names} are cleaning" : "{names} is cleaning", { names: busy.map((v) => this._vacName(v)).join(", ") }) : this._t("Home is calm")}</span>
          ${sub ? html`<span class="hero-sub">${this._t("Oldest room: {sub}", { sub })}</span>` : nothing}
        </span>
      </div>`;
  }

  /** docs/44 F2 (K2): per-robot controls moved out of the always-visible tiles
   *  into one sheet per robot — presets, "start just this robot", send home,
   *  care, and the HA more-info escape hatch. The whole-home START stays the
   *  single primary action on the card. */
  private _renderRobotSheet() {
    const idx = this._robotSheet;
    if (idx === null) return nothing;
    const vac = this._config.vacuums[idx];
    if (!vac) return nothing;
    const name = this._vacName(vac);
    const [label, labelColor, statusIcon] = this._statusInfo(vac);
    const bat = this._battery(vac);
    const close = () => { this._robotSheet = null; this._robotSheetTab = null; };
    const rooms = this._roomsFor(vac).filter((r) => this._isRoomSelected(r, vac));
    const mins = this._totalCleanMins(vac);
    // docs/46 G1: Clean / Dock / Care, per robot. A tab exists only when it
    // has something to show (no dock → no Dock tab, e.g. S6); the sheet always
    // opens on Clean and a dot marks the tab that needs a look.
    const hasDockTab = this._dockCaps(vac).hasDock;
    const hasCareTab = this._careItems(vac).some((r) => !r.binary) || !!this._batteryHealth(vac);
    const attn = this._vacAttention(vac);
    let tab: RobotSheetTab = this._robotSheetTab?.idx === idx ? this._robotSheetTab.tab : "clean";
    if ((tab === "dock" && !hasDockTab) || (tab === "care" && !hasCareTab)) tab = "clean";
    const tabBtn = (t: RobotSheetTab, text: string, icon: string, dot: boolean) => html`
      <button class="rs-tab ${tab === t ? "on" : ""}" role="tab" aria-selected=${tab === t ? "true" : "false"}
        @click=${(e: Event) => { e.stopPropagation(); this._robotSheetTab = { idx, tab: t }; }}>
        <ha-icon icon=${icon}></ha-icon><span>${text}</span>
        ${dot ? html`<span class="rs-tab-dot" role="img" aria-label=${this._t("needs attention")}></span>` : nothing}
      </button>`;
    const clean = html`
      <div class="robot-sheet-rooms">
        <span class="robot-sheet-label">${this._t("Rooms")}</span>
        <span>${rooms.length
          ? html`${rooms.map((r) => r.name ?? r.key).join(", ")}${mins ? html` <small>· ${this._timeStr(mins)}</small>` : nothing}`
          : html`<small>${this._t("Pick rooms on the map first")}</small>`}</span>
      </div>
      ${this._renderActions(vac, idx)}
      ${this._renderSpSection(vac, idx)}
      ${this._renderZoneSection(vac, idx)}
      ${this._renderWaitChips(vac)}
      <div class="robot-sheet-foot">
        <button class="mtbtn" @click=${() => this._dock(vac)}><ha-icon icon="mdi:home-import-outline"></ha-icon><span>${this._t("Send to dock")}</span></button>
      </div>`;
    return html`
      <div class="robot-sheet-scrim" @click=${close}></div>
      <div class="robot-sheet" role="dialog" aria-modal="true" aria-label=${this._t("{name} controls", { name })}
        @keydown=${(e: KeyboardEvent) => { if (e.key === "Escape") close(); }}>
        <span class="robot-sheet-grip" aria-hidden="true"></span>
        <div class="robot-sheet-head">
          ${this._renderBattRing(vac, 60)}
          <span class="robot-sheet-id">
            <span class="robot-sheet-name">${name}</span>
            <span class="tile-status" style=${styleMap({ color: labelColor })}>
              <ha-icon icon=${statusIcon}></ha-icon>${label}${bat !== null ? html` · ${bat}&thinsp;%` : nothing}
            </span>
            <span class="tile-sub">${this._t("Last clean {when}", { when: this._lastCleanStr(vac) })}</span>
          </span>
          <button class="robot-sheet-icon" aria-label=${this._t("Open {name} in Home Assistant", { name })} title=${this._t("Home Assistant details")}
            @click=${() => this._fireMoreInfo(vac.entity)}><ha-icon icon="mdi:information-outline"></ha-icon></button>
          <button class="robot-sheet-icon" aria-label=${this._t("Close")} @click=${close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        ${hasDockTab || hasCareTab ? html`
          <div class="rs-tabs" role="tablist" aria-label=${this._t("{name} sections", { name })}>
            ${tabBtn("clean", this._t("Clean"), "mdi:broom", false)}
            ${hasDockTab ? tabBtn("dock", this._t("Dock"), "mdi:home-outline", attn.dock) : nothing}
            ${hasCareTab ? tabBtn("care", this._t("Care"), "mdi:toolbox-outline", attn.care) : nothing}
          </div>` : nothing}
        ${tab === "dock" ? this._renderDockTab(vac) : tab === "care" ? this._renderCareTab(vac) : clean}
      </div>`;
  }

  /** v1.1.0 (2026-08-03): compact header replaces the old 150px-image /
   *  1fr-info grid split — a small circular avatar (mirrors `.vac-icon-btn`'s
   *  established look, docs/25 §7) beside the condensed two-line info block
   *  (`_renderStatusRow`). The avatar keeps the SAME click target as before
   *  (`_fireMoreInfo`, opens HA's stock more-info dialog) — user-requested
   *  "rescue control" for whatever this card's own actions don't cover — but
   *  a small `.avatar-info-badge` now marks it visually so shrinking the
   *  avatar doesn't also make that escape hatch less discoverable. */
  private _renderStatusCard(vac: VacuumConfig, vacIdx: number) {
    // docs/44 F2 (K1/K2): a compact robot tile. Tapping it opens the robot
    // sheet (`_renderRobotSheet`) where the per-robot START, presets and the
    // HA more-info escape hatch now live. Only states that need an immediate
    // answer keep their button on the tile itself: a pending Pin & Go / Zone
    // confirmation (docs/19 — the pick happens here), Pause while cleaning and
    // Resume/Dock while paused.
    const cleaning = this._isCleaning(vac);
    const paused = this._isPaused(vac);
    const color = this._color(vac);
    const name = this._vacName(vac);
    const [label, labelColor, statusIcon] = this._statusInfo(vac);
    const bat = this._battery(vac);
    const jp = this._jobProgress();
    const jv = (jp?.vacuums ?? {})[vac.entity] as Record<string, any> | undefined;
    const crid = this._ent(vac, "current_room");
    const crState = crid ? this.hass.states[crid]?.state : undefined;
    const room = (jv?.room as string | undefined)
      ?? (crState && crState !== "unknown" && crState !== "unavailable" ? crState : undefined)
      ?? (this._intAttrs(vac)?.vacuum_room_name as string | undefined);
    const pct = typeof jv?.pct === "number" ? jv.pct : this._progress(vac);
    const erid = this._ent(vac, "error");
    const errState = this._hasError(vac) ? this.hass.states[erid!]?.state : null;
    const sub = errState ? errState
      : cleaning && jv?.next_room ? this._t("Next: {room}", { room: jv.next_room })
      : this._t("Last clean {when}", { when: this._lastCleanStr(vac) });
    const urgent = !!(this._pinPending?.[vac.entity] || this._zonePending?.[vac.entity] || paused);
    // Cleaning: Pause is a compact hold button beside the tile instead of a
    // full-width bar — three robots cleaning used to mean three big Pause bars.
    const pauseId = "pause-" + vacIdx;
    const showPause = cleaning && !urgent;
    const tileHold = "tile-" + vacIdx;
    const shown = this._shownSet.has(vacIdx);
    const cardBorder = cleaning ? "1.5px solid " + color : "1px solid var(--avc-panel-line)";
    return html`
      <div class="status-card status-tile ${cleaning ? "status-tile--live" : ""}" style=${styleMap({ border: cardBorder })}>
        <div class="tile-row">
        <button class="tile-main ${this._holdId === tileHold ? "tile-main--holding" : ""} ${shown ? "" : "tile-main--hidden"}"
          aria-label="${name} — open controls" aria-pressed=${shown ? "true" : "false"}
          title="${name} — tap for controls, hold to ${shown ? "hide it on" : "show it on"} the map"
          @pointerdown=${(e: PointerEvent) => {
            // docs/46 G2: hold hides/shows the robot on the shared map (the
            // job the picker pills did); a tap still opens the robot sheet.
            this._cancelHold();
            this._tileHoldFired = false;
            this._holdId = tileHold;
            this._holdStartPos = { x: e.clientX, y: e.clientY };
            this._holdTimer = setTimeout(() => {
              this._holdTimer = null;
              this._holdId = null;
              this._tileHoldFired = true;
              this._toggleShownMulti(vacIdx);
            }, HOLD_DURATION_MS);
          }}
          @pointermove=${this._holdMove}
          @pointerup=${() => { if (this._holdId === tileHold) this._cancelHold(); }}
          @pointerleave=${() => { if (this._holdId === tileHold) this._cancelHold(); }}
          @pointercancel=${() => { if (this._holdId === tileHold) this._cancelHold(); }}
          @click=${() => {
            if (this._tileHoldFired) { this._tileHoldFired = false; return; }
            this._robotSheet = vacIdx;
          }}>
          <div class="hold-ring"></div>
          ${this._renderBattRing(vac, 50)}
          <span class="tile-text">
            <span class="tile-name"><span class="tile-dot" style=${styleMap({ background: color })}></span>${name}${shown ? nothing : html`<ha-icon class="tile-hidden-ico" icon="mdi:eye-off-outline"></ha-icon>`}</span>
            <span class="tile-status" style=${styleMap({ color: errState ? "rgb(var(--avc-err-rgb))" : labelColor })}>
              <ha-icon icon=${errState ? "mdi:alert-circle-outline" : statusIcon}></ha-icon>${label}${room ? html`<span class="tile-room"> · ${room}</span>` : nothing}
            </span>
            <span class="tile-sub">${sub}</span>
          </span>
          <span class="tile-right">
            ${cleaning && pct !== null ? html`
              <b>${pct}&thinsp;%</b>
              <span class="tile-bar"><span style=${styleMap({ width: Math.min(100, pct) + "%", background: color })}></span></span>`
            : bat !== null ? html`<small>${bat}&thinsp;%</small>` : nothing}
          </span>
          <ha-icon class="tile-chev" icon="mdi:chevron-right"></ha-icon>
        </button>
        ${showPause ? html`<button class="tile-pause ${this._holdId === pauseId ? "action-btn--holding" : ""}"
            aria-label=${this._t("Pause {name} (hold)", { name })} title=${this._t("Hold to pause")}
            @pointerdown=${this._holdStart(pauseId, () => this._pause(vac))}
            @pointermove=${this._holdMove}
            @pointerup=${this._holdEnd}
            @pointerleave=${this._holdEnd}
            @pointercancel=${this._holdEnd}>
            <div class="hold-ring"></div><ha-icon icon="mdi:pause"></ha-icon>
          </button>` : nothing}
        </div>
        ${urgent ? this._renderActions(vac, vacIdx) : nothing}
        ${this._renderDebugProgress(vac)}
      </div>
    `;
  }

  /** Small circular gauge for the debug strip (dry / wet coverage). `calibrating` adds a
   *  ~ to mark that it is still the raw bbox % (no learned baseline yet). */
  private _renderMiniGauge(pct: number, color: string, icon: string, calibrating: boolean) {
    return html`
      <span class="mini-gauge-wrap">
        <ha-icon class="mini-gauge-ico" icon=${icon} style=${styleMap({ color })}></ha-icon>
        <span class="mini-gauge" style=${styleMap({ background: `conic-gradient(${color} ${pct * 3.6}deg, rgba(var(--avc-ink-rgb),0.12) 0)` })}>
          <span>${pct}${calibrating ? "~" : ""}</span>
        </span>
      </span>`;
  }

  /** Room the vacuum is currently in, per the integration (for live-ticking its timer). */
  private _currentRoomName(vac: VacuumConfig): string | undefined {
    return this._intAttrs(vac)?.vacuum_room_name as string | undefined;
  }

  private _mmss(sec: number): string {
    const s = Math.max(0, Math.round(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  /** Debug strip inside the status card: per-room dry + wet coverage gauges and the live
   *  time spent (mm:ss / mm:ss estimate). Shown whenever debug_room_progress is on. */
  private _renderDebugProgress(vac: VacuumConfig) {
    if (!this._config.debug_room_progress) return nothing;
    const rows = (this._roomsFor(vac))
      .map((r) => ({ r, p: this._roomProgress(vac, r) }))
      .filter((x) => x.p && (x.p!.dry_pct != null || x.p!.wet_pct != null || x.p!.elapsed_s != null));
    if (!rows.length) return nothing;
    const ent = this._intEntity(vac);
    const sensorTs = ent ? Date.parse(this.hass.states[ent]?.last_updated ?? "") : NaN;
    const curRoom = this._currentRoomName(vac);
    const cleaning = this._isCleaning(vac);
    const paused = this._isPaused(vac);
    // Seconds since the sensor last updated — while cleaning this is live cleaning time;
    // while paused the sensor is frozen so it measures the pause length.
    const since = (cleaning || paused) && !isNaN(sensorTs) ? Math.max(0, (this._now - sensorTs) / 1000) : 0;
    return html`
      <div class="dbg-prog">
        ${rows.map(({ r, p }) => {
          const isCur = (r.key === curRoom || r.name === curRoom) && (cleaning || paused);
          // Elapsed ticks every second for the active room (and keeps moving while paused);
          // the estimate grows equally during a pause so "remaining" stays put.
          const elapsed = (p!.elapsed_s ?? 0) + (isCur ? since : 0);
          let est = p!.est_s ?? null;
          if (isCur && paused && est != null) est = est + since;
          const timeStr = est != null ? `${this._mmss(elapsed)}/${this._mmss(est)}` : this._mmss(elapsed);
          // docs/45: which pass is running when more than one was ordered.
          const pass = p!.passes && p!.passes > 1 ? (p!.dry_pass ?? p!.wet_pass) : null;
          const floorTip = [p!.dry_floor != null ? `dry floor ${p!.dry_floor}%` : "", p!.wet_floor != null ? `wet floor ${p!.wet_floor}%` : ""]
            .filter(Boolean).join(" · ");
          return html`
            <span class="dbg-prog-item" title=${`dry ${p!.dry_pct ?? "—"}% · wet ${p!.wet_pct ?? "—"}%${floorTip ? " · " + floorTip : ""}`}>
              ${r.icon ? html`<ha-icon icon=${r.icon}></ha-icon>` : nothing}
              <span class="dbg-prog-name">${r.name ?? r.key}</span>
              ${p!.dry_pct != null ? this._renderMiniGauge(p!.dry_pct, RUN_KIND_COLOR.dry, "mdi:broom", !!p!.dry_calibrating) : nothing}
              ${p!.wet_pct != null ? this._renderMiniGauge(p!.wet_pct, RUN_KIND_COLOR.wet, "mdi:water", !!p!.wet_calibrating) : nothing}
              ${pass != null ? html`<small title="Pass">${pass}/${p!.passes}</small>` : nothing}
              ${p!.elapsed_s != null ? html`<small>${timeStr}</small>` : nothing}
            </span>
          `;
        })}
      </div>
    `;
  }

  // ── Main render ─────────────────────────────────────────────────────────

  /** Ordered, deduped snapshot of `_shownSet` as configured-array indices.
   *  `Set` preserves INSERTION order, not numeric order — `_toggleShownMulti`
   *  deletes then later re-`add`s an index when a vacuum is hidden and shown
   *  again, which moves it to the END of the set's iteration order (field
   *  feedback 2026-08-03: "S7 hidden then shown again jumps to last place").
   *  Every place that turns `_shownSet` into a displayed list should go
   *  through this instead of spreading the Set directly, so the vacuums
   *  always render in their configured order regardless of show/hide
   *  history. */
  private _shownOrdered(): number[] {
    return [...this._shownSet].filter((i) => i < this._config.vacuums.length).sort((a, b) => a - b);
  }

  /** Vacuum indexes shown in the grid. Portrait split = single-vacuum focus
   *  (docs/18 §7b): only the first of the shown set renders; badges switch it. */
  private _gridShown(): number[] {
    const shown = this._shownOrdered();
    if (this._profile === "portrait" && this._config.map_mode !== "merged" && shown.length > 1) {
      return shown.slice(0, 1);
    }
    return shown;
  }

  /** Named region template (docs/18 §3), built on demand — a region not placed
   *  in the active profile is never even computed. */
  private _regionTemplate(name: string, prof: ResolvedProfileGrid): unknown {
    const shown = this._gridShown();
    const merged = this._config.map_mode === "merged";
    const vacsOf = (idxs: number[]) => idxs.map((i) => this._config.vacuums[i]);
    switch (name) {
      case "badges":
        // Stats/refresh/layer-toggles moved into the consolidated meta bar
        // (docs/19 A4, `tools` region). Landscape also moves vacuum picking
        // into the vertical `picker` region (docs/19 A5) — badges there is
        // global actions only; portrait keeps vacuum badges as its
        // single-focus switcher (no `picker` region placed there).
        return html`<div class="badges-row badges-row--grid">
          ${this._profile === "landscape" ? nothing : this._config.vacuums.map((v, i) => this._renderBadge(v, i))}
          ${(this._config.global_actions ?? []).map((ga, i) => this._renderGlobalBadge(ga, i))}
        </div>`;
      case "autobar":
        return this._renderAutoBar();
      case "plan":
        return this._renderPlanPreview();
      case "picker":
        return this._renderVacuumPicker();
      case "map": {
        // Layer toggles + refresh + Pin&go/zone all moved into the `tools`
        // region's consolidated meta bar (docs/19 A4) — the map region is
        // just the map(s) now.
        return merged
          ? this._renderResponsive(this._renderMergedMap())
          : html`${shown.map((i) => this._renderResponsive(this._renderMap(this._config.vacuums[i])))}`;
      }
      case "tools":
        return this._renderMetaBar(vacsOf(shown));
      case "hero": {
        // docs/44 F3: portrait's own full-width hero bar (landscape carries the
        // hero inside the `tools` meta bar instead). No integration → nothing,
        // and `_renderGrid` then drops the row entirely (`withoutRegion`).
        const hero = this._renderHero(this._config.vacuums);
        return hero === nothing ? nothing : html`<div class="meta-bar meta-bar--hero">${hero}</div>`;
      }
      case "dock":
        // The dock carries the orchestrated run footer when no `start` region is
        // placed in this profile (landscape, docs/18 §7d). `withPicker`:
        // fold the vacuum picker into dock's own flow (docs/33 follow-up)
        // UNLESS this profile still explicitly places its own `picker`
        // region (manual config, kept working unchanged).
        // Field-caught 2026-08-04: `!("picker" in prof.place)` alone is also
        // true for BOTH portrait profiles (`DEFAULT_PROFILES.portrait` and
        // `STACK_PORTRAIT_PROFILE`) — neither has ever placed a `picker`
        // region, because portrait deliberately uses the vacuum ICON STRIP
        // instead (0.69.0, docs/25 §7a) as its single "show/hide vacuums"
        // control. Without the `_profile === "landscape"` guard, portrait
        // rendered the pill-list picker AND the icon strip at once — two
        // redundant controls for the same thing, stacked on top of each
        // other. Only landscape (and a manual profile that structurally
        // mirrors it) gets the auto-folded picker; portrait keeps relying
        // on the icon strip alone, same as before docs/33.
        return this._renderDock(!("start" in prof.place), this._profile === "landscape" && !("picker" in prof.place));
      case "start":
        return this._renderStartBar();
      case "status":
        // docs/46 G2: with the plan column the tiles ARE the show/hide control
        // (hold), so a hidden robot keeps its (dimmed) tile — else it could
        // never be brought back.
        return this._usesPlanColumn()
          ? html`${this._config.vacuums.map((v, i) => this._renderStatusCard(v, i))}`
          : html`${shown.map((i) => this._renderStatusCard(this._config.vacuums[i], i))}`;
      default:
        return null;
    }
  }

  /* ── Theming (v1.2.0, docs/35) ───────────────────────────────────────── */

  /**
   * Class list for the card root. `legacy` deliberately yields an EMPTY string:
   * the stylesheet's `:host` block already carries the pre-1.2.0 values, so the
   * old look is what you get when none of the theme classes apply. That makes
   * `theme: legacy` an escape hatch with no code path of its own to rot —
   * there is nothing to keep in sync, only something to leave off.
   *
   * `avc-still` is the config-level motion opt-out; `prefers-reduced-motion`
   * covers the OS-level one on its own, in CSS.
   */
  /** Any theme except `legacy` (docs/35). docs/44 F1+ visual changes are
   *  gated on this so `theme: legacy` keeps the exact previous map look. */
  private _themed(): boolean {
    return (this._config.theme ?? DEFAULT_THEME) !== "legacy";
  }

  /**
   * `auto` resolved to a concrete palette (docs/49 E3). Home Assistant's own
   * verdict wins (`hass.themes.darkMode` — the profile's theme choice, which is
   * what the dashboard behind the card actually looks like); the browser's
   * `prefers-color-scheme` is only the fallback when the frontend does not say.
   * The old pure-CSS `@media (prefers-color-scheme)` flip followed the OS, so a
   * light OS with a dark HA theme (or the reverse) put a light card on a dark
   * dashboard and vice versa.
   */
  private _resolvedPalette(): "dark" | "light" {
    const theme = this._config.theme ?? DEFAULT_THEME;
    if (theme === "light") return "light";
    if (theme !== "auto") return "dark";
    const ha = (this.hass as { themes?: { darkMode?: unknown } } | undefined)?.themes?.darkMode;
    if (typeof ha === "boolean") return ha ? "dark" : "light";
    try {
      return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
    } catch {
      return "dark";
    }
  }

  private _rootClasses(): string {
    const theme = this._config.theme ?? DEFAULT_THEME;
    const cls: string[] = [];
    if (theme !== "legacy") {
      // `auto` carries its own class AND the resolved palette's, so every
      // `.avc-theme--light …` rule applies to it with no restated copy.
      cls.push("avc-theme", "avc-theme--" + theme);
      if (theme === "auto") cls.push("avc-theme--" + this._resolvedPalette());
    }
    if (this._config.reduce_motion) cls.push("avc-still");
    if (this._isCalm()) cls.push("avc-calm");
    return cls.join(" ");
  }

  /**
   * Inline custom properties for the card root: just the accent channel, and
   * only when it actually differs from the token default. Anything that fails
   * to parse as a hex is dropped rather than written through — an invalid
   * custom-property value would poison every rule referencing it, which on
   * this card includes START itself.
   */
  private _rootVars(): Record<string, string> {
    const accent = this._config.accent;
    if (!accent) return {};
    const ch = hexToRgbChannel(accent);
    return ch ? { "--avc-accent-rgb": ch } : {};
  }

  /**
   * Resting state (docs/35 §7): nothing is running, nothing is explicitly
   * selected, no map tool is armed and no sheet is open. Read as "the user is
   * looking at the card, not operating it" — the CSS then steps the leftover
   * trace and the secondary metadata back so the primary action is the one
   * thing that reads. Deliberately NOT a state machine: it is derived fresh on
   * every render from state the card already tracks, so it can never get stuck
   * out of sync with what is actually happening.
   */
  private _isCalm(): boolean {
    if (this._config.calm_state === false) return false;
    if (this._mapMode !== "normal") return false;
    if (this._modeSheetOpen) return false;
    const vacs = this._config.vacuums;
    if (vacs.some((v) => this._isCleaning(v) || this._hasError(v))) return false;
    return !this._allRoomKeys().some((k) => this._isRoomSelectedAny(k, vacs));
  }

  /** Grid render path (docs/18): active only with a `layout:` config block. */
  private _renderGrid(lay: LayoutConfig) {
    // docs/25 §7c: stack topology substitutes the whole resolved profile —
    // `_stackTopology` already refuses to fire when the user has hand-set
    // columns/rows/place, so this never overrides a manual layout.
    const stack = this._profile === "portrait" && this._stackTopology;
    let prof = stack ? STACK_PORTRAIT_PROFILE : resolveProfile(lay, this._profile);
    // docs/44 F3: an empty hero must not leave an empty track (+ its gap).
    const heroTpl = "hero" in prof.place ? this._regionTemplate("hero", prof) : nothing;
    if (heroTpl == null || heroTpl === nothing) prof = withoutRegion(prof, "hero");
    const schemaWarn = this._schemaWarning();
    // The split/stack line that used to sit in this chip was TEMP diagnostics
    // for the 0.73.1–0.73.7 topology work (screenshots weren't precise enough
    // to debug it); the model was confirmed in the field in 0.73.7, so it went
    // away with the 2026-08-08 cleanup. The `debug` config flag still exposes
    // the same numbers where they're actually useful, and it isn't limited to
    // edit mode the way this chip was.
    return html`
      <ha-card class=${this._rootClasses()} style=${styleMap({ padding: "0", display: "block", ...this._rootVars() })}>
        ${this.editMode ? html`<div class="version-chip">
          <div>v${CARD_VERSION} · ${Math.round(this._cardW)}w · ${this._profile}</div>
          ${this._config.debug ? html`<div>${stack ? "stack" : this._themed() ? "rail" : "split"} · box:${Math.round(this._mapAvailW)}x${Math.round(this._mapAvailH)}</div>` : nothing}
        </div>` : nothing}
        <div class="avc-grid avc-grid--${this._profile}" style=${styleMap(gridRootStyles(lay, prof))}>
          ${schemaWarn ? html`<div class="avc-schemawarn">
            <ha-icon icon="mdi:alert" style="--mdc-icon-size:18px"></ha-icon><span>${schemaWarn}</span>
          </div>` : nothing}
          ${Object.entries(prof.place).map(([name, pl]) => {
            const tpl = name === "hero" ? heroTpl : this._regionTemplate(name, prof);
            if (tpl == null || tpl === nothing) return nothing;
            return html`<div class="avc-region avc-region--${name}" style=${styleMap(regionStyles(pl))}>${tpl}</div>`;
          })}
        </div>
        ${this._renderRobotSheet()}${this._renderQueueSheet()}${this._renderSpBar()}${this._renderZoneSaveBar()}${this._renderSpGoBar()}${this._renderVeNotice()}
      </ha-card>
    `;
  }

  render() {
    if (!this._config || !this.hass) return nothing;
    if (this._config.layout) return this._renderGrid(this._config.layout);

    const schemaWarn = this._schemaWarning();
    return html`
      <ha-card class=${this._rootClasses()} style=${styleMap(this._rootVars())}>
        ${this.editMode ? html`<div class="version-chip">v${CARD_VERSION} · ${Math.round(this._cardW)}w</div>` : nothing}
        ${schemaWarn ? html`<div style="margin:0 4px;padding:8px 12px;border-radius:var(--avc-th-r-l,12px);border:1px solid rgba(var(--avc-warn-rgb),0.55);background:rgba(var(--avc-warn-rgb),0.12);color:rgb(var(--avc-warn-rgb));font-size:var(--avc-th-fs-s,12px);display:flex;align-items:center;gap:8px">
          <ha-icon icon="mdi:alert" style="--mdc-icon-size:18px"></ha-icon><span>${schemaWarn}</span>
        </div>` : nothing}
        <div class="badges-row">
          ${this._config.vacuums.map((v, i) => this._renderBadge(v, i))}
          ${(this._config.global_actions ?? []).map((ga, i) => this._renderGlobalBadge(ga, i))}
        </div>
        ${this._renderAutoBar()}
        ${this._renderPlanPreview()}
        ${this._config.map_mode === "merged"
          ? html`
              ${this._renderResponsive(this._renderMergedMap())}
              ${this._shownOrdered().map(i => html`
                ${this._renderMapTools(this._config.vacuums[i])}
                ${this._renderStatusCard(this._config.vacuums[i], i)}
              `)}
            `
          : this._shownOrdered()
              .map(i => html`
                ${this._renderResponsive(this._renderMap(this._config.vacuums[i]))}
                ${this._renderMapTools(this._config.vacuums[i])}
                ${this._renderStatusCard(this._config.vacuums[i], i)}
              `)}
        ${this._renderRobotSheet()}${this._renderQueueSheet()}${this._renderSpBar()}${this._renderZoneSaveBar()}${this._renderSpGoBar()}${this._renderVeNotice()}
      </ha-card>
    `;
  }

  // ── Styles ──────────────────────────────────────────────────────────────

  static styles = css`
    /* ══ Design tokens (v1.2.0, docs/35) ═══════════════════════════════════
     * Every colour in this stylesheet resolves through one of the channel
     * bases below, so a theme is a handful of numbers rather than the ~130
     * literals this file used to carry — and, more importantly, a theme can
     * no longer MISS a spot the way a find-and-replace pass would.
     *
     * :host holds the LEGACY values verbatim: with no theme class applied
     * the card renders exactly as 1.1.0 did. .avc-theme-* further down
     * layers the real themes on top of that baseline, so theme: legacy
     * costs nothing but the absence of a class name.
     *
     * The one deliberate exception is .map-wrap, which pins the ink/shade
     * channels back to white-on-black regardless of theme — everything
     * inside it is painted on the vacuum's own map bitmap, not on the card's
     * surface, so a light theme must not reach in there (it would turn every
     * on-map label invisible). Derived tokens re-resolve per element, so
     * that one reset covers all of them without listing any.
     */
    :host {
      display: block;
      width: 100%;

      /* docs/44 K8 (card 1.46.0): ONE type and ONE radius scale.
       *
       * --avc-fs-* / --avc-r-* are the scale itself, live in every theme
       * (hero, tiles, rail and sheets are structural, not a theme choice).
       *
       * Every older rule states BOTH values in one place:
       *   font-size: var(--avc-th-fs-xs, 10px);
       * --avc-th-* is defined ONLY under .avc-theme (right below :host), so
       * theme: legacy falls through to the literal — the exact 1.1.0 value —
       * and every other theme lands on a scale step. That keeps legacy
       * pixel-identical without a second set of override selectors, and
       * tests/type-scale.spec.ts walks the rendered card to prove no themed
       * element sits off the scale.
       *
       * micro (10px) is for numerals and chips painted ON the map or inside
       * a gauge ring, where 11px does not fit a small room; nothing else. */
      --avc-fs-micro: 10px;
      --avc-fs-xs: 11px;
      --avc-fs-s: 12px;
      --avc-fs-m: 13px;
      --avc-fs-l: 15px;
      --avc-fs-xl: 20px;
      --avc-r-s: 6px;
      --avc-r-m: 10px;
      --avc-r-l: 16px;
      --avc-r-pill: 999px;

      /* Channel bases */
      --avc-ink-rgb: 255, 255, 255;
      --avc-shade-rgb: 0, 0, 0;
      --avc-scrim-rgb: 18, 18, 18;
      --avc-scrim-2-rgb: 30, 30, 30;

      /* Semantic palette. accent is intent (START, selection, focus);
       * ok/warn/err/hint/tool/info are meaning and stay out of the accent's
       * reach on purpose (docs/25 §6). */
      --avc-accent-rgb: 111, 191, 115;
      --avc-ok-rgb: 82, 196, 26;
      --avc-warn-rgb: 250, 173, 20;
      --avc-err-rgb: 255, 77, 79;
      --avc-hint-rgb: 212, 160, 23;
      --avc-tool-rgb: 59, 130, 246;
      --avc-info-rgb: 64, 169, 255;
      /* Only the CHANNELS live here, never a ready-made
       * --avc-ink: rgb(var(--avc-ink-rgb)) alias. A custom property whose
       * value contains var() is substituted at computed-value time on the
       * element it is DECLARED on, and the already-substituted result is what
       * inherits — so such an alias would freeze at the :host value and quietly
       * ignore both the theme classes and the .map-wrap reset below. Rules
       * therefore spell out rgb(var(--avc-x-rgb)) at the point of use, where it
       * resolves against that element's channels. Caught by
       * tests/theme.spec.ts, not by reading the spec. */

      /* Surfaces — named separately from the raw shade channel so a theme can
       * LIFT a panel off the background instead of only tinting it. */
      --avc-surface: rgba(var(--avc-shade-rgb), 0.6);
      --avc-panel: rgba(var(--avc-ink-rgb), 0.03);
      --avc-panel-line: rgba(var(--avc-ink-rgb), 0.08);
      --avc-panel-strong: rgba(var(--avc-ink-rgb), 0.06);
      --avc-panel-strong-line: rgba(var(--avc-ink-rgb), 0.16);
      --avc-sunken: rgba(var(--avc-shade-rgb), 0.25);
      --avc-disabled: rgba(60, 60, 60, 0.4);

      /* Elevation. Legacy has none: hairline borders did the whole job, which
       * is the single loudest "instrument panel" tell in the old look. */
      --avc-elev-1: none;
      --avc-elev-2: none;

      /* Motion. --avc-press is the scale a pressable element takes while
       * held — 1 means no feedback at all, i.e. 1.1.0's behaviour. */
      --avc-ease: cubic-bezier(0.2, 0.8, 0.2, 1);
      --avc-press: 1;
      --avc-press-ms: 0s;
      --avc-live: none;
    }

    /* K8 scale switch (see the --avc-fs-* comment in :host). Only themed
     * roots define these, so legacy rules fall back to their literal. */
    .avc-theme {
      --avc-th-fs-micro: var(--avc-fs-micro);
      --avc-th-fs-xs: var(--avc-fs-xs);
      --avc-th-fs-s: var(--avc-fs-s);
      --avc-th-fs-m: var(--avc-fs-m);
      --avc-th-fs-l: var(--avc-fs-l);
      --avc-th-fs-xl: var(--avc-fs-xl);
      --avc-th-r-s: var(--avc-r-s);
      --avc-th-r-m: var(--avc-r-m);
      --avc-th-r-l: var(--avc-r-l);
      --avc-th-r-pill: var(--avc-r-pill);
    }
    /* micro numerals need a slightly larger disc than legacy's 8px did. */
    .avc-theme .mini-gauge span { width: 18px; height: 18px; }

    /* docs/49 E1: the card root carries its OWN ink. Titles and names that set
     * no colour used to inherit --primary-text-color from Home Assistant — white
     * on a dark HA theme, dark on a light one — whatever palette the card itself
     * was painting (measured: theme dark on a light HA gave unreadable titles).
     * rgb(var(--avc-ink-rgb)) is spelled out here, at the use site, on purpose
     * (see the channel note in :host). */
    ha-card.avc-theme { color: rgb(var(--avc-ink-rgb)); }
    /* ...and what is painted on the vacuum's own map bitmap stays white-on-dark:
     * .map-wrap resets the channels, this resets the colour that would otherwise
     * be inherited from the root. */
    .avc-theme .map-wrap { color: rgb(var(--avc-ink-rgb)); }

    ha-card {
      position: relative;
      background: transparent;
      border: none;
      box-shadow: none;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .version-chip {
      position: absolute;
      top: 4px;
      right: 8px;
      max-width: calc(100% - 16px);
      text-align: right;
      font-size: var(--avc-th-fs-xs, 10px);
      line-height: 1.5;
      font-weight: 600;
      color: rgba(var(--avc-ink-rgb), 0.85);
      background: rgba(var(--avc-shade-rgb), 0.75);
      border-radius: var(--avc-th-r-s, 6px);
      padding: 3px 6px;
      pointer-events: none;
      z-index: 20;
    }

    /* ── Grid layout (docs/18) ───────────────────────────────────────── */
    .badges-row--grid {
      align-items: center;
      padding: 4px 6px;
    }

    /* Emergency manual-control icon strip (docs/19 follow-up, portrait only).
       Full-width, one flex slot per vacuum (mirrors .dock-head/.dock-mode
       below it). The slot shares available width equally (n=2 → wide slots,
       n=4 → narrower) and the button fills its slot (width: 100%, capped by
       min/max-width) with aspect-ratio 1:1 keeping it a circle at any size —
       so the strip actually uses the space it has instead of staying pinned
       at a fixed 34px regardless of vacuum count (field feedback
       2026-07-17). */
    .vac-icon-strip { display: flex; gap: 6px; margin-bottom: 6px; }
    .vac-icon-slot { flex: 1; min-width: 0; display: flex; justify-content: center; }
    .vac-icon-btn {
      position: relative;
      width: 100%; min-width: 28px; max-width: 64px; aspect-ratio: 1 / 1; height: auto;
      border-radius: 50%; padding: 0; overflow: hidden;
      display: flex; align-items: center; justify-content: center;
      /* docs/25 §6: thinner ring (was 2px) — reads calmer, still clearly a
       * status indicator, without competing for visual weight with START. */
      background: rgba(var(--avc-ink-rgb), 0.05); border: 1.5px solid rgba(var(--avc-ink-rgb), 0.2); cursor: pointer;
      transition: opacity 0.15s ease;
      /* Mobile hold-gesture fix: without these, iOS/Android WebViews race our
       * 600ms pointerdown timer against their own long-press affordances
       * (image-save callout, text selection, Haptic Touch preview) — the
       * native gesture wins right at the deadline, firing pointercancel a
       * moment before our setTimeout callback, so the ring animation still
       * visually completes but _toggleShownMulti() never runs. Mirrors the
       * fix already applied to .layer-btn. */
      touch-action: manipulation;
      -webkit-touch-callout: none;
      user-select: none;
    }
    .vac-icon-btn img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; -webkit-touch-callout: none; user-select: none; pointer-events: none; }
    .vac-icon-btn ha-icon { --mdc-icon-size: 20px; }
    .vac-icon-btn--hidden { opacity: 0.35; }

    /* Vacuum picker (docs/19 A5): landscape's vertical replacement for the
     *  horizontal badge-row tabs, sits right above the dock room-list. */
    .vac-picker {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 5px;
      box-sizing: border-box;
      background: var(--avc-panel);
      border: 1px solid var(--avc-panel-line);
      border-radius: var(--avc-th-r-l, 12px);
    }
    /* v1.1.0 follow-up (2026-08-03): field feedback that the picker column's
     * full-size badges (same .badge used by the legacy/portrait horizontal
     * badge row, 44px avatar + generous padding) were too large for what's
     * just a vertical vacuum switcher, right above an already-compact dock.
     * Scoped to .vac-picker only — the legacy/portrait badge row keeps its
     * established size unchanged. */
    .vac-picker .badge { width: 100%; box-sizing: border-box; padding: 4px 12px 4px 4px; gap: 8px; }
    .vac-picker .badge-img, .vac-picker .badge-icon { width: 26px; height: 26px; --mdc-icon-size: 18px; }
    .vac-picker .badge-name { font-size: var(--avc-th-fs-s, 12px); }

    /* Dock (docs/12 §3): selection + plan + pinning in one column */
    .dock {
      display: flex;
      flex-direction: column;
      /* docs/25 §6 (visual language pass, 2026-07-24): a bit more breathing
       * room between the icon strip / layer toggle / mode row — "generous
       * whitespace" was one of the agreed directions, mocked up and
       * confirmed against the card's actual dark theme before landing here. */
      gap: 9px;
      height: 100%;
      padding: 8px;
      box-sizing: border-box;
      background: var(--avc-panel);
      border: 1px solid var(--avc-panel-line);
      border-radius: var(--avc-th-r-l, 12px);
    }
    /* Portrait-only dry/wet path visibility row (see _renderDock) — reuses
       .mtbtn from the meta bar, wrapped to full width like .dock-head below. */
    .dock-layers { display: flex; gap: 4px; margin-bottom: 4px; }
    .dock-layers .mtbtn { flex: 1; justify-content: center; }
    .dock-head { display: flex; gap: 4px; }
    .dock-mode {
      flex: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding: 7px 4px;
      border-radius: var(--avc-th-r-m, 10px);
      cursor: pointer;
      font-family: inherit;
      font-size: var(--avc-th-fs-xs, 11px);
      /* docs/25 §6: 700 read as one more hard-edged/technical accent among
       * several — the mode row is a secondary control next to START, not a
       * second primary action, so its resting weight steps down a notch.
       * The .on state keeps its own distinct (bolder) weight below, so the
       * active/inactive contrast doesn't shrink. */
      font-weight: 600;
      color: rgba(var(--avc-ink-rgb), 0.5);
      background: transparent;
      border: 1px solid rgba(var(--avc-ink-rgb), 0.15);
    }
    .dock-mode ha-icon { --mdc-icon-size: 15px; }
    .dock-mode.on {
      color: rgb(var(--avc-ink-rgb));
      font-weight: 700;
      background: rgba(var(--avc-ink-rgb), 0.12);
      border-color: rgba(var(--avc-ink-rgb), 0.5);
    }
    .dock-sheet {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 8px;
      background: var(--avc-sunken);
      border: 1px solid var(--avc-panel-line);
      border-radius: var(--avc-th-r-l, 10px);
    }
    /* ── docs/46 G1: robot sheet tabs (Clean / Dock / Care) ─────────────── */
    .rs-tabs {
      display: flex; gap: 2px; padding: 3px; border-radius: var(--avc-r-m);
      background: rgba(var(--avc-ink-rgb), 0.06);
    }
    .rs-tab {
      flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px;
      min-height: 38px; border: none; border-radius: var(--avc-r-m); cursor: pointer;
      background: transparent; color: rgba(var(--avc-ink-rgb), 0.6);
      font-family: inherit; font-size: var(--avc-fs-m); font-weight: 500; --mdc-icon-size: 16px;
    }
    .rs-tab.on {
      background: rgba(var(--avc-ink-rgb), 0.12); color: rgb(var(--avc-ink-rgb)); font-weight: 600;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    }
    .rs-tab-dot, .vac-attn-dot {
      width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
      background: rgb(var(--avc-err-rgb));
    }
    .vac-attn-dot {
      position: absolute; top: 0; right: 0; width: 11px; height: 11px;
      box-shadow: 0 0 0 2px var(--avc-surface, rgb(var(--avc-scrim-2-rgb)));
    }
    .vac-icon-btn .vac-attn-dot { top: 12%; right: 12%; }
    .rs-pane { display: flex; flex-direction: column; gap: 10px; }
    .rs-dock-state {
      display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: var(--avc-r-m);
      background: rgba(var(--avc-ink-rgb), 0.05); font-size: var(--avc-fs-m); --mdc-icon-size: 18px;
    }
    .rs-dock-state ha-icon { color: rgb(var(--avc-ok-rgb)); }
    .rs-dock-state.bad ha-icon { color: rgb(var(--avc-err-rgb)); }
    /* docs/47 §3: confirm a latched dock error. */
    .rs-dock-resolve {
      margin-left: auto; display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
      padding: 6px 12px; border-radius: var(--avc-r-pill); border: 1px solid rgba(var(--avc-ink-rgb), 0.16);
      background: rgba(var(--avc-ink-rgb), 0.06); color: inherit; font: inherit; font-size: var(--avc-fs-m);
      cursor: pointer; --mdc-icon-size: 16px;
    }
    .rs-dock-state .rs-dock-resolve ha-icon { color: rgb(var(--avc-ok-rgb)); }
    .rs-dock-resolve:active { transform: scale(0.97); }
    .rs-care { gap: 0; }
    .rs-care .dock-sheet-care-row { padding: 8px 2px; border-bottom: 1px solid rgba(var(--avc-ink-rgb), 0.06); }
    .rs-care-main { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 0; }
    .rs-care-line { display: flex; align-items: center; gap: 6px; }
    .rs-care-line .dock-sheet-care-label { flex: 1; }
    .rs-care-warn { color: rgb(var(--avc-err-rgb)); --mdc-icon-size: 14px; }
    .rs-care .low .dock-sheet-care-value { color: rgb(var(--avc-err-rgb)); font-weight: 600; }
    .rs-care-bar { display: block; height: 4px; border-radius: var(--avc-r-pill); background: rgba(var(--avc-ink-rgb), 0.08); overflow: hidden; }
    .rs-care-bar > span { display: block; height: 100%; border-radius: inherit; background: rgb(var(--avc-ok-rgb)); }
    .rs-care .low .rs-care-bar > span { background: rgb(var(--avc-err-rgb)); }
    .rs-note { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.55); }
    .dock-sheet-debug {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: var(--avc-th-fs-xs, 10px);
      color: rgba(var(--avc-ink-rgb), 0.4);
    }
    .dock-sheet-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .dock-sheet-action {
      flex: 1 1 27%;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 10px 0;
      border-radius: var(--avc-th-r-m, 9px);
      cursor: pointer;
      font-family: inherit;
      font-size: var(--avc-th-fs-xs, 11px);
      color: rgba(var(--avc-ink-rgb), 0.8);
      background: rgba(var(--avc-ink-rgb), 0.05);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.12);
    }
    .dock-sheet-action ha-icon { --mdc-icon-size: 18px; }
    /* A dock cycle that is currently running: the button now stops it, so it
       reads as active rather than as another thing to start. */
    .dock-sheet-action.running {
      color: rgba(var(--avc-ink-rgb), 0.95);
      background: rgba(var(--avc-accent-rgb), 0.18);
      border-color: rgba(var(--avc-accent-rgb), 0.5);
    }
    .dock-sheet-care {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid rgba(var(--avc-ink-rgb), 0.08);
    }
    .dock-sheet-care-row {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: var(--avc-th-fs-s, 12px);
    }
    .dock-sheet-care-label {
      flex: 1;
      color: rgba(var(--avc-ink-rgb), 0.75);
    }
    .dock-sheet-care-value {
      color: rgba(var(--avc-ink-rgb), 0.5);
      font-variant-numeric: tabular-nums;
    }
    .dock-sheet-care-badge {
      font-size: var(--avc-th-fs-xs, 10px);
      font-weight: 600;
      padding: 2px 7px;
      border-radius: var(--avc-th-r-pill, 20px);
      background: rgba(var(--avc-ok-rgb), 0.18);
      color: rgb(var(--avc-ok-rgb));
    }
    .dock-sheet-care-badge.warn {
      background: rgba(var(--avc-warn-rgb), 0.2);
      color: rgb(var(--avc-warn-rgb));
    }
    .dock-sheet-care-reset {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      cursor: pointer;
      color: rgba(var(--avc-ink-rgb), 0.6);
      background: rgba(var(--avc-ink-rgb), 0.06);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.1);
    }
    .dock-sheet-care-reset ha-icon { --mdc-icon-size: 14px; }
    /* docs/25 §10 field-caught (2026-07-25): spinner while waiting for the
     * roborock integration's own poll to reflect the reset — see
     * _careResetPending's doc comment for why this is needed. */
    .dock-sheet-care-reset.pending { cursor: default; opacity: 0.55; }
    .dock-sheet-care-reset.pending ha-icon { animation: avc-spin 0.9s linear infinite; }
    @keyframes avc-spin { to { transform: rotate(360deg); } }
    .dock-rows {
      display: flex;
      flex-direction: column;
      gap: 3px;
      overflow-y: auto;
      min-height: 0;
      flex: 1;
    }
    .dock-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 7px;
      border-radius: var(--avc-th-r-m, 9px);
      cursor: pointer;
      font-family: inherit;
      text-align: left;
      color: rgba(var(--avc-ink-rgb), 0.85);
      background: rgba(var(--avc-ink-rgb), 0.03);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.07);
    }
    .dock-row.on {
      background: rgba(var(--avc-ok-rgb), 0.1);
      border-color: rgba(var(--avc-ok-rgb), 0.5);
    }
    .dock-ric { --mdc-icon-size: 16px; color: rgba(var(--avc-ink-rgb), 0.55); flex-shrink: 0; }
    /* docs/28 §4: wraps to a second line instead of truncating — an unusually
     * long room name stays fully readable, it just costs that one row a bit
     * more height. Deliberately NOT flex:1 (that would make this the
     * growable part of the row, fighting the landscape column's own
     * content-driven max-content sizing, docs/28 §4) — a fixed max-width
     * bounds this element's own max-content contribution, which is what lets
     * the grid column settle on the row's TYPICAL width instead of whatever
     * the single longest name would need unwrapped. */
    .dock-name {
      flex: 0 1 auto;
      max-width: 128px;
      min-width: 0;
      overflow-wrap: break-word;
      white-space: normal;
      font-size: var(--avc-th-fs-s, 12px);
      font-weight: 600;
      line-height: 1.25;
    }
    /* Sequence hint (docs/19 follow-up, TODO #2) — amber, not red: it's a
       heads-up about ETA accuracy, not an error blocking the clean. */
    .dock-unseq { --mdc-icon-size: 13px; color: rgb(var(--avc-hint-rgb)); flex-shrink: 0; margin: 0 2px; }
    .dock-rule { --mdc-icon-size: 13px; color: rgb(255, 196, 0); flex-shrink: 0; margin: 0 2px; }
    .dock-unassigned { --mdc-icon-size: 13px; color: rgb(var(--avc-err-rgb)); flex-shrink: 0; margin: 0 2px; }
    /* 2026-07-25 field feedback: the trailing warning icons + ages + avatars
     * used to be flat siblings of .dock-ric/.dock-name in the row's own
     * flex flow — with no growing element and no justify-content, they
     * packed left along with the name instead of anchoring to the row's
     * right edge, so a room WITHOUT the optional unassigned/unsequenced
     * icon (extra width before .dock-ages) landed its avatars at a
     * different x-position than a room WITH one, and a short room name left
     * a gap before the info block on rows narrower than the column's
     * settled width (docs/28 §4) — looked "scattered" row-to-row instead of
     * two clean columns. Grouping them into one .dock-info block with
     * margin-left: auto makes icon+name the fixed left column and
     * everything else one right-anchored block, regardless of which
     * optional icons are present or how long the name is. */
    .dock-info { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; flex-shrink: 0; }
    .dock-ages { display: inline-flex; gap: 6px; flex-shrink: 0; }
    .dock-age { display: inline-flex; align-items: center; gap: 2px; font-size: var(--avc-th-fs-xs, 10px); }
    .dock-age ha-icon { --mdc-icon-size: 12px; color: rgba(var(--avc-ink-rgb), 0.3); }
    /* Persistent last-clean coverage % (docs/29) — deliberately dimmer/smaller than the
       age badge next to it: age is the primary "should I clean this?" signal, coverage
       is supporting detail. */
    .dock-cov { font-size: var(--avc-th-fs-micro, 9px); opacity: 0.45; margin-left: 1px; }
    /* docs/45: finished, but part of the reachable floor was never reached. */
    .dock-age ha-icon.dock-cov-warn { --mdc-icon-size: 11px; color: rgb(var(--avc-warn-rgb)); }
    .dock-avatars { display: inline-flex; gap: 3px; flex-shrink: 0; }
    .dock-chip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 1px;
      min-width: 24px;
      height: 17px;
      padding: 0 5px;
      border-radius: var(--avc-th-r-pill, 9px);
      font-size: var(--avc-th-fs-xs, 10px);
      font-weight: 700;
      border: 1px solid transparent;
      cursor: pointer;
    }
    .dock-chip--empty { color: rgba(var(--avc-ink-rgb), 0.25); border-color: rgba(var(--avc-ink-rgb), 0.15); }
    .dock-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      border-top: 1px solid rgba(var(--avc-ink-rgb), 0.08);
      padding-top: 6px;
    }
    .dock-est { font-size: var(--avc-th-fs-xs, 11px); color: rgba(var(--avc-ink-rgb), 0.45); }
    .dock-run {
      flex: 0 0 auto;
      padding: 7px 14px;
      background: rgba(var(--avc-accent-rgb), 0.24);
      border: 1px solid rgba(var(--avc-accent-rgb), 0.65);
      color: rgb(var(--avc-ink-rgb));
    }

    /* START bar (portrait bottom, docs/18 §7d). docs/25 §6 (visual language
     * pass, 2026-07-24): the one thing this whole screen is FOR, so it
     * should read as unambiguously the heaviest element on it — bigger,
     * rounder, and a calmer sage green instead of the same saturated
     * "technical" green used for status accents elsewhere (cleaning state,
     * battery, etc.) — reserving that vivid green for status meaning and
     * giving START its own, purely intentional color instead of borrowing
     * one. Mocked up and confirmed against the actual dark card theme
     * before landing here; the room-count/ETA text stays inline in the
     * button (already was — the mockup's separate line under the button
     * was an artifact of the mockup, not a real proposal to split it out). */
    /* docs/25 §10 follow-up (2026-07-25): the START bar is now a 3-segment
     * row (mode / START / Dock, mirrors the manufacturer app's bottom bar) —
     * .start-row is the flex container, .start-bar keeps its own look
     * but stretches to fill the middle slot instead of the whole region. */
    .start-row {
      display: flex;
      align-items: stretch;
      width: 100%;
      height: 100%;
      min-height: 52px;
      gap: 8px;
    }
    .start-row .start-bar { width: auto; flex: 1; min-width: 0; }
    .start-bar {
      position: relative;
      overflow: hidden;
      width: 100%;
      height: 100%;
      min-height: 52px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      border-radius: var(--avc-th-r-l, 18px);
      cursor: pointer;
      font-family: inherit;
      font-size: var(--avc-th-fs-l, 16px);
      font-weight: 700;
      color: rgb(var(--avc-ink-rgb));
      background: rgba(var(--avc-accent-rgb), 0.24);
      border: 1px solid rgba(var(--avc-accent-rgb), 0.65);
    }
    .start-bar:disabled {
      cursor: default;
      color: rgba(var(--avc-ink-rgb), 0.25);
      background: var(--avc-disabled);
      border-color: rgba(var(--avc-ink-rgb), 0.1);
    }
    .start-bar ha-icon { --mdc-icon-size: 22px; position: relative; z-index: 1; }
    .start-bar span { position: relative; z-index: 1; }
    .start-bar--cancel {
      background: rgba(var(--avc-err-rgb), 0.16);
      border-color: rgba(var(--avc-err-rgb), 0.6);
    }
    /* Side segments (mode / dock) — same family as .start-bar but a fixed
     * narrow width so the middle START segment keeps most of the bar. */
    .start-seg {
      flex: 0 0 auto;
      width: 54px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      border-radius: var(--avc-th-r-l, 16px);
      cursor: pointer;
      font-family: inherit;
      font-size: var(--avc-th-fs-xs, 10px);
      font-weight: 600;
      color: rgba(var(--avc-ink-rgb), 0.65);
      background: rgba(var(--avc-ink-rgb), 0.05);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.15);
    }
    .start-seg ha-icon { --mdc-icon-size: 20px; }
    .start-seg.on {
      color: rgb(var(--avc-ink-rgb));
      font-weight: 700;
      background: rgba(var(--avc-ink-rgb), 0.14);
      border-color: rgba(var(--avc-ink-rgb), 0.5);
    }

    .map-tools-label {
      font-size: var(--avc-th-fs-xs, 11px);
      font-weight: 700;
      color: rgba(var(--avc-ink-rgb), 0.45);
      align-self: center;
      min-width: 64px;
    }

    /* Counter-rotate small on-map chips inside the rotated map so their text
     *  stays upright (the rotation wrapper adds .avc-rot). --map-rot is set
     *  inline on the .avc-rot wrapper to the actual total angle (docs/32 —
     *  90/180/270 degrees, not just the old fixed 90° case), so one rule now
     *  covers all of them instead of a hardcoded -90deg. */
    .avc-rot .room-gauge { transform: rotate(calc(-1 * var(--map-rot))); }
    .avc-rot .rl-prog { transform: rotate(calc(-1 * var(--map-rot))); }
    .avc-rot .room-btn > ha-icon,
    .avc-rot .room-overlay > ha-icon { transform: rotate(calc(-1 * var(--map-rot))); }
    /* Field-caught 2026-08-03, superseded 1.0.7: the assign chip used to be
     * counter-rotated via this shared .avc-rot rule like every other on-map
     * label (room-gauge, rl-prog, room icons above). That's fine for SQUARE
     * elements (a 90° self-rotation doesn't change a square's footprint),
     * but the assign chip is a non-square pill row — a 90°/270° self-
     * rotation swaps its own width/height before the ambient rotation
     * carries it further, which broke its edge-anchored position (see the
     * render fn's comment for the full story). Now handled by an inline
     * transform (translate + rotate together) computed per-render, so this
     * shared rule no longer applies to it. */

    /* Portrait grid: compact badges (horizontal scroll, no wrap) + compact dock */
    .avc-grid--portrait .badges-row--grid {
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .avc-grid--portrait .badges-row--grid::-webkit-scrollbar { display: none; }
    .avc-grid--portrait .badge { padding: 4px 10px 4px 4px; gap: 6px; flex-shrink: 0; }
    .avc-grid--portrait .badge-img { width: 30px; height: 30px; }
    .avc-grid--portrait .badge-icon { --mdc-icon-size: 26px; }
    .avc-grid--portrait .badge-name { font-size: var(--avc-th-fs-s, 11px); }
    .avc-grid--portrait .dock { padding: 4px; gap: 4px; }
    .avc-grid--portrait .dock-mode { padding: 6px 2px; }
    .avc-grid--portrait .dock-mode span { display: none; }
    .avc-grid--portrait .dock-name { display: none; }
    .avc-grid--portrait .dock-row { padding: 5px 5px; gap: 4px; flex-wrap: wrap; justify-content: center; }
    /* .dock-name is hidden in portrait (below), so .dock-info's
     * margin-left: auto has no left column to push away from — with
     * justify-content: center on the row, an auto margin would eat the
     * would-be-centered free space and shove the block hard right instead.
     * Neutralised here; portrait's own centered-wrap look is unaffected. */
    .avc-grid--portrait .dock-info { margin-left: 0; }
    .avc-grid--portrait .dock-ages { gap: 3px; }
    .avc-grid--portrait .dock-age { font-size: var(--avc-th-fs-micro, 9px); }
    .avc-grid--portrait .dock-age ha-icon { --mdc-icon-size: 10px; }
    .avc-grid--portrait .dock-cov { font-size: var(--avc-th-fs-micro, 8px); }

    .avc-schemawarn {
      position: absolute;
      top: 4px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 5;
      padding: 8px 12px;
      border-radius: var(--avc-th-r-l, 12px);
      border: 1px solid rgba(var(--avc-warn-rgb), 0.55);
      background: rgba(var(--avc-warn-rgb), 0.12);
      color: rgb(var(--avc-warn-rgb));
      font-size: var(--avc-th-fs-s, 12px);
      display: flex;
      align-items: center;
      gap: 8px;
      max-width: 90%;
    }

    /* ── Badges ──────────────────────────────────────────────────────── */
    .badges-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .badge {
      position: relative;
      overflow: hidden;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 18px 6px 6px;
      border-radius: var(--avc-th-r-pill, 99px);
      cursor: pointer;
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      transition: background 0.3s, border 0.3s, box-shadow 0.3s;
      /* Same mobile hold-gesture fix as .vac-icon-btn — badges use the
       * identical tap-vs-hold pointer pattern (short tap = focus, hold =
       * show/hide toggle). */
      touch-action: manipulation;
      -webkit-touch-callout: none;
      user-select: none;
    }

    .badge-img {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      object-fit: cover;
      flex-shrink: 0;
      position: relative;
      z-index: 1;
      -webkit-touch-callout: none;
      user-select: none;
      pointer-events: none;
    }

    .badge-icon {
      width: 44px;
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      z-index: 1;
    }

    .badge-name {
      font-size: var(--avc-th-fs-l, 15px);
      font-weight: 700;
      white-space: nowrap;
      transition: color 0.3s;
      position: relative;
      z-index: 1;
    }

    /* ── Hold ring (shared by badges and action buttons) ─────────────── */
    .hold-ring {
      position: absolute;
      inset: 0;
      border-radius: inherit;
      background: rgba(var(--avc-ink-rgb), 0.18);
      transform: scaleX(0);
      transform-origin: left;
      pointer-events: none;
      z-index: 0;
    }

    .action-btn--holding .hold-ring,
    .badge--holding .hold-ring,
    .vac-icon-btn--holding .hold-ring,
    .rail-tile--holding .hold-ring,
    .tile-main--holding .hold-ring,
    .room-overlay--holding .hold-ring {
      animation: hold-fill var(--hold-ms) linear forwards;
    }

    @keyframes hold-fill {
      from { transform: scaleX(0); }
      to   { transform: scaleX(1); }
    }

    /* ── Map ─────────────────────────────────────────────────────────── */
    .map-wrap {
      position: relative;
      width: 100%;
      padding-top: 27.5%;
      overflow: hidden;
      border-radius: var(--avc-th-r-l, 12px);
    }

    .map-img {
      position: absolute;
      transform-origin: center center;
      object-fit: cover;
    }

    .map-wrap--image { padding-top: 0; }
    .furniture-layer { position: absolute; inset: 0; pointer-events: none; transform-origin: center center; }
    .furniture-layer svg { display: block; width: 100%; height: 100%; overflow: visible; }
    .image-base-img { position: relative; display: block; width: 100%; height: auto; transform-origin: center center; }
    .map-img--overlay { opacity: 0.55; pointer-events: none; }
    .map-vector { position: absolute; transform-origin: center center; pointer-events: none; overflow: visible; }
    .avc-err-halo { animation: avc-err-pulse 1.3s ease-in-out infinite; }
    @keyframes avc-err-pulse { 0%,100% { opacity: 0.18; } 50% { opacity: 0.6; } }
    .zone-rect { position: absolute; border: 2px solid rgb(var(--avc-ink-rgb)); background: rgba(var(--avc-ink-rgb), 0.15); border-radius: var(--avc-th-r-s, 4px); pointer-events: none; box-shadow: 0 0 0 1px rgba(var(--avc-shade-rgb), 0.45); }
    /* Move/resize handles (docs/19 follow-up) — decoration only, no pointer
       handlers: the overlaying .map-clickcatch does the actual hit-testing
       (_zoneHit) so a drag anywhere near a corner resizes, and inside the box
       moves the whole rectangle. */
    .zone-handle { position: absolute; width: 12px; height: 12px; margin: -6px; border-radius: 50%; background: rgb(var(--avc-ink-rgb)); border: 2px solid rgba(var(--avc-shade-rgb), 0.45); pointer-events: none; }
    .zone-handle--nw { left: 0; top: 0; }
    .zone-handle--ne { left: 100%; top: 0; }
    .zone-handle--sw { left: 0; top: 100%; }
    .zone-handle--se { left: 100%; top: 100%; }
    .layer-toggles { position: absolute; top: 8px; right: 8px; display: flex; gap: 6px; z-index: 3; }
    .layer-btn { display: flex; align-items: center; gap: 3px; padding: 3px 8px; border-radius: var(--avc-th-r-pill, 999px); border: 1px solid rgba(var(--avc-ink-rgb), 0.2); background: rgba(var(--avc-shade-rgb), 0.45); color: rgba(var(--avc-ink-rgb), 0.55); font-size: var(--avc-th-fs-xs, 11px); font-weight: 600; cursor: pointer; --mdc-icon-size: 16px; user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
    .layer-btn.on { color: rgb(var(--avc-ink-rgb)); border-color: rgba(var(--avc-ink-rgb), 0.55); background: rgba(var(--avc-shade-rgb), 0.7); }
    .layer-menu { position: absolute; top: 38px; right: 0; min-width: 200px; max-width: 86vw; max-height: 60vh; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding: 6px; border-radius: var(--avc-th-r-l, 12px); background: rgba(var(--avc-scrim-rgb), 0.96); border: 1px solid rgba(var(--avc-ink-rgb), 0.15); box-shadow: 0 8px 24px rgba(var(--avc-shade-rgb), 0.5); }
    .layer-menu-head { display: flex; align-items: center; gap: 6px; font-size: var(--avc-th-fs-xs, 11px); color: rgba(var(--avc-ink-rgb), 0.5); padding: 2px 6px 5px; --mdc-icon-size: 14px; }
    .layer-menu-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--avc-th-r-m, 8px); border: 1px solid transparent; background: transparent; color: rgba(var(--avc-ink-rgb), 0.88); cursor: pointer; font-size: var(--avc-th-fs-m, 13px); --mdc-icon-size: 16px; }
    .layer-menu-row.on { background: rgba(var(--avc-ink-rgb), 0.12); border-color: rgba(var(--avc-ink-rgb), 0.4); }
    .lm-name { flex: 1; text-align: left; }
    .layer-menu-row b { font-weight: 700; }
    /* .rl-prog is the live coverage chip (_renderProgChip) and is still used —
       the rest of the old .room-list/.rl-* set went with _renderRoomList
       (dead since docs/19 A4, deleted 2026-08-08). */
    .rl-prog { font-size: var(--avc-th-fs-s, 12px); font-weight: 700; display: flex; align-items: baseline; gap: 1px; }
    .rl-prog small { font-size: var(--avc-th-fs-micro, 8px); opacity: 0.55; }
    .map-wrap--fixed { padding-top: 0; }
    .image-base-img--fit { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }

    /* ── Room buttons ────────────────────────────────────────────────── */
    .room-btn {
      position: absolute;
      width: 46px;
      height: 46px;
      border-radius: var(--avc-th-r-m, 12px);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transform: translate(-50%, -50%);
      transition: background 0.2s, box-shadow 0.2s;
      /* Same mobile hold-gesture fix as .vac-icon-btn/.badge (field-caught
       * 2026-07-24, docs/25 §7b): without this the browser's own long-press
       * handling (context menu / scroll-intent detection) can win the race
       * against our JS hold timer and fire pointercancel before it completes
       * — the room's own hold-to-inspect gesture then silently does nothing,
       * reported specifically on large (near full-map-width) rooms, where a
       * bigger touch target makes that native-gesture race more likely to
       * be won by the browser. */
      touch-action: manipulation;
      -webkit-touch-callout: none;
      user-select: none;
    }

    .room-btn ha-icon {
      --mdc-icon-size: 22px;
      pointer-events: none;
    }

    .room-overlay {
      position: absolute;
      transform: translate(-50%, -50%);
      border-radius: var(--avc-th-r-m, 6px);
      cursor: pointer;
      display: flex;
      padding: 3px;
      transition: background 0.2s, border 0.3s, box-shadow 0.3s;
      /* Same mobile hold-gesture fix as .room-btn above. */
      touch-action: manipulation;
      -webkit-touch-callout: none;
      user-select: none;
    }
    .room-overlay > ha-icon { pointer-events: none; }
    /* Mutual exclusion: room selection disabled while Pin & Go / Zone is active
       (docs/19 A3) — dim + not-allowed cursor, no color-only distinction so it
       reads even on the age-gradient border colors. */
    .room-overlay--locked { opacity: 0.4; cursor: not-allowed; }
    /* docs/25 §7d: room age lives here now, not in the border/icon color —
       those are reserved for interaction state (normal/whole-home/selected)
       so a stable, always-recognizable icon doesn't get repainted by how
       long ago the room was cleaned. Two small dots (dry/wet, same order as
       everywhere else in the card) in the corner instead — a double ring
       around the whole room was tried and rejected (splits into one blurry
       edge at real room size, field-tested). */
    .room-age-dots { position: absolute; top: -3px; right: -3px; display: flex; gap: 1.5px; }
    .room-age-dot { width: 7px; height: 7px; border-radius: 50%; border: 1px solid rgba(var(--avc-shade-rgb), 0.5); }
    /* Who's assigned to a selected room (docs/19 A1) — small chips, not area
       tinting, so assignment doesn't fight with the selection highlight or the
       age-gradient colors. */
    /* Field feedback (2026-08-03): moved from bottom-left to bottom-right —
     * user's judgment call after seeing it live, no functional reason for
     * either corner. Also given a drop shadow (.room-overlay-assign
     * .dock-chip) since the chip's own background is a fairly transparent
     * color30-alpha (works fine in the dense dock list it's shared with,
     * but needed more contrast sitting directly on top of busy path
     * colors on the map). */
    /* Rotation-proof anchoring (1.0.7, see render fn comment for the full
     * derivation/history): .room-overlay-assign-anchor is a zero-size point
     * positioned (via the render fn's inline top/left) at the local room
     * corner that maps to visual bottom-right, for whichever of the four
     * right angles is currently active. .room-overlay-assign itself pins to
     * that point via its OWN bottom-right corner as transform-origin — the
     * pivot a rotation turns around never moves under that SAME rotation,
     * so this stays correct regardless of the chip's own self-rotation
     * swapping its width/height (the thing that broke the old edge-anchored
     * 2px insets specifically for 90°/270°). The actual rotate()+translate()
     * is set inline per-render (computed from totalRot), not here. */
    .room-overlay-assign-anchor {
      position: absolute;
      pointer-events: none;
      z-index: 4;
    }
    .room-overlay-assign {
      position: absolute;
      bottom: 0;
      right: 0;
      transform-origin: 100% 100%;
      display: flex;
      gap: 2px;
      pointer-events: none;
      z-index: 4;
    }
    .room-overlay-assign .dock-chip { box-shadow: 0 1px 4px rgba(var(--avc-shade-rgb), 0.7); }

    /* docs/25 §7b: hold-to-inspect popup — per-room detail moved out of the
       (now hidden-by-default) portrait dock room list. cursor:default plus
       its own click stopPropagation (in the render fn) so tapping the
       popup itself doesn't re-toggle the room underneath it. */
    /* .room-inspect is a bare positioning wrapper (anchor + centering
       transform only) — NO border/background/padding here. Field-caught
       bug (0.72.1 first pass): those were on this outer div while only
       -inner rotated in .avc-rot, so the visible box (border/background)
       stayed in its pre-rotation wide/short shape while the text inside
       visually rotated within it, badly mismatched. Fix: the whole visual
       box (border/background/padding included) lives on -inner instead, so
       it rotates as one rigid unit — box and text always agree, upright or
       rotated. Anchored dead-center on the room (see the render fn's doc
       comment, 0.72.3) rather than below/above it — the only anchor that
       stays correct at any room size under the map's rotation.
       left/top come from an inline style (the room's own map_x/map_y, same
       coordinates its <button> uses) — this div is now a SIBLING of that
       button, not a child (0.72.5 field fix, see the render fn's doc
       comment), so it needs its own absolute position rather than
       inheriting one relative to the button's box. */
    .room-inspect {
      position: absolute;
      transform: translate(-50%, -50%);
      z-index: 20;
      cursor: default;
      pointer-events: auto;
    }
    .room-inspect-inner {
      min-width: 84px;
      /* Field-caught (2026-07-24): 0.94 opacity let the selected room's
       * white gradient border/glow (box-shadow 0 0 18px, painted on the
       * same button this popup sits centered on top of) bleed faintly
       * through the background, reading as "the ring crosses the popup"
       * even though the popup is already the topmost paint layer
       * (z-index: 20). Bumped near-opaque + isolation:isolate so no
       * ancestor glow/blend can show through at all. */
      background: rgba(var(--avc-scrim-rgb), 0.99);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.25);
      border-radius: var(--avc-th-r-m, 8px);
      padding: 6px 8px;
      font-size: var(--avc-th-fs-xs, 11px);
      white-space: nowrap;
      box-shadow: 0 4px 14px rgba(var(--avc-shade-rgb), 0.45);
      isolation: isolate;
    }
    .room-inspect-name { font-weight: 600; margin-bottom: 4px; color: rgb(var(--avc-ink-rgb)); }
    .room-inspect-ages { display: flex; gap: 8px; margin-bottom: 4px; }
    /* Unlike the small icon/gauges, a whole popup of TEXT read sideways is
       genuinely unreadable, not just a minor legibility ding — worth the
       counter-rotation the icon/gauges already get elsewhere in .avc-rot
       (rotated portrait map). Whole box (see -inner above), not just text,
       so border/background rotate together with the content they wrap.
       --map-rot (docs/32) — same one variable as the other counter-rotation
       rules, covers all four total angles, not just the old fixed 90 degrees. */
    .avc-rot .room-inspect-inner { transform: rotate(calc(-1 * var(--map-rot))); }

    /* ── Debug per-room progress gauges (dry + wet) ──────────────────── */
    .room-gauges {
      position: absolute;
      top: 2px;
      right: 2px;
      display: flex;
      gap: 2px;
      pointer-events: none;
      z-index: 4;
    }
    .room-gauge {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .room-gauge span {
      width: 19px;
      height: 19px;
      border-radius: 50%;
      background: rgba(var(--avc-shade-rgb), 0.82);
      color: rgb(var(--avc-ink-rgb));
      font-size: var(--avc-th-fs-micro, 9px);
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    /* ── Status card (v1.1.0, 2026-08-03 — compact redesign, docs/33) ──── */
    .status-card {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 10px 12px;
      background: var(--avc-surface);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-radius: var(--avc-th-r-l, 16px);
      overflow: hidden;
      transition: border 0.4s, box-shadow 0.4s;
    }

    .status-header { display: flex; align-items: center; gap: 10px; }

    /* Mirrors .vac-icon-btn's established circular-avatar look (docs/25 §7)
     * — same ring/fallback-icon language, reused here so the two places a
     * vacuum gets a small round portrait in this card stay visually
     * consistent. The info badge marks the "tap for HA's native more-info
     * dialog" escape hatch (user-requested "rescue control" — shrinking the
     * avatar shouldn't make this less discoverable, just smaller). */
    .status-avatar {
      position: relative;
      flex-shrink: 0;
      width: 44px; height: 44px;
      border-radius: 50%;
      border: 1.5px solid rgba(var(--avc-ink-rgb), 0.2);
      background: rgba(var(--avc-ink-rgb), 0.05);
      display: flex; align-items: center; justify-content: center;
      overflow: hidden;
      cursor: pointer;
    }
    .status-avatar img {
      width: 100%; height: 100%; object-fit: cover;
      transition: opacity 0.5s, filter 0.5s;
    }
    .avatar-info-badge {
      position: absolute; bottom: -2px; right: -2px;
      width: 14px; height: 14px; border-radius: 50%;
      background: rgba(var(--avc-scrim-2-rgb), 0.95); border: 1px solid rgba(var(--avc-shade-rgb), 0.6);
      display: flex; align-items: center; justify-content: center;
    }
    .avatar-info-badge ha-icon { --mdc-icon-size: 9px; color: rgba(var(--avc-ink-rgb), 0.6); }

    .status-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }

    .error-row {
      display: flex; align-items: center; gap: 6px;
      padding-bottom: 2px; animation: pulse-error 2s ease-in-out infinite;
    }
    @keyframes pulse-error { 0%,100% { opacity:1; } 50% { opacity:0.6; } }

    .status-line1 { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .model-label { font-size: var(--avc-th-fs-m, 13px); font-weight: 500; color: rgba(var(--avc-ink-rgb), 0.85); }
    .status-label { font-size: var(--avc-th-fs-s, 12px); font-weight: 600; text-align: right; }

    .status-line2 { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .current-room { display: flex; align-items: center; gap: 3px; font-size: var(--avc-th-fs-xs, 11px); color: rgba(var(--avc-ink-rgb), 0.45); }

    .status-meta { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .battery { display: flex; align-items: center; gap: 3px; font-size: var(--avc-th-fs-xs, 11px); font-weight: 600; }
    .battery ha-icon { --mdc-icon-size: 13px; }
    .last-clean { display: flex; align-items: center; gap: 3px; font-size: var(--avc-th-fs-xs, 11px); color: rgba(var(--avc-ink-rgb), 0.45); }
    .last-clean ha-icon { --mdc-icon-size: 11px; color: rgba(var(--avc-ink-rgb), 0.25); }

    /* ── Progress bar ────────────────────────────────────────────────── */
    .progress { display: flex; align-items: center; gap: 8px; }
    .progress-track {
      flex: 1; height: 3px;
      background: rgba(var(--avc-ink-rgb), 0.08); border-radius: var(--avc-th-r-pill, 2px); overflow: hidden;
    }
    .progress-fill { height: 100%; border-radius: var(--avc-th-r-pill, 2px); transition: width 0.5s ease; }
    .progress-label { font-size: var(--avc-th-fs-xs, 11px); font-weight: 600; flex-shrink: 0; }

    /* ── Debug per-room progress strip ───────────────────────────────── */
    .dbg-prog { display: flex; flex-wrap: wrap; gap: 6px 12px; padding-top: 2px; }
    .dbg-prog-item { display: flex; align-items: center; gap: 3px; font-size: var(--avc-th-fs-xs, 11px); color: rgba(var(--avc-ink-rgb), 0.55); --mdc-icon-size: 14px; }
    .dbg-prog-name { color: rgba(var(--avc-ink-rgb), 0.45); }
    .dbg-prog-item b { font-weight: 700; }
    .dbg-prog-item small { color: rgba(var(--avc-ink-rgb), 0.4); font-size: var(--avc-th-fs-xs, 10px); }
    .mini-gauge-wrap { display: inline-flex; align-items: center; gap: 2px; }
    .mini-gauge-ico { --mdc-icon-size: 12px; opacity: 0.8; }
    .mini-gauge { width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; }
    .mini-gauge span { width: 16px; height: 16px; border-radius: 50%; background: rgba(var(--avc-shade-rgb), 0.82); color: rgb(var(--avc-ink-rgb)); font-size: var(--avc-th-fs-micro, 8px); font-weight: 700; display: flex; align-items: center; justify-content: center; }

    /* ── Action buttons ──────────────────────────────────────────────── */
    .actions { display: flex; gap: 8px; }
    /* v1.1.0: preset chips sit INLINE beside START (was its own stacked row
     * above it) — overflow-x:auto lets a long preset list scroll instead
     * of wrapping to a second row, which is exactly the extra height this
     * redesign removes. flex-shrink:0 keeps it from being squeezed by
     * START's flex:1 on narrow cards; a hard max-width caps how much of
     * the row it can claim even when there's room, so START never shrinks
     * to an unreadable sliver with many presets. */
    .preset-chip-row {
      display: flex; gap: 6px; flex-shrink: 0; max-width: 45%;
      overflow-x: auto; scrollbar-width: none;
    }
    .preset-chip-row::-webkit-scrollbar { display: none; }

    .action-btn {
      position: relative;
      overflow: hidden;
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 8px 12px;
      border-radius: var(--avc-th-r-l, 12px);
      cursor: pointer;
      transition: opacity 0.2s;
      font-family: inherit;
    }

    .action-btn:disabled { cursor: default; opacity: 0.7; }

    .action-btn ha-icon { --mdc-icon-size: 18px; flex-shrink: 0; position: relative; z-index: 1; }
    .action-btn span { font-size: var(--avc-th-fs-m, 13px); font-weight: 700; color: rgb(var(--avc-ink-rgb)); position: relative; z-index: 1; }

    .action-btn--secondary {
      background: rgba(var(--avc-info-rgb), 0.08);
      border: 1px solid rgba(var(--avc-info-rgb), 0.2) !important;
    }

    .action-btn--warn {
      background: rgba(var(--avc-warn-rgb), 0.18);
      border: 1px solid rgba(var(--avc-warn-rgb), 0.5) !important;
    }

    /* ── Start button body ───────────────────────────────────────────── */
    .start-body {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      position: relative;
      z-index: 1;
    }

    .start-body small { font-size: var(--avc-th-fs-xs, 10px); }

    .map-clickcatch { position: absolute; inset: 0; cursor: crosshair; z-index: 5; }
    .map-tools { display: flex; gap: 6px; margin: 6px 0 0; }
    .mtbtn { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: var(--avc-th-r-m, 8px); border: 1px solid rgba(var(--avc-ink-rgb), 0.18); background: rgba(var(--avc-ink-rgb), 0.06); color: inherit; cursor: pointer; font-size: var(--avc-th-fs-s, 12px); font-weight: 600; }
    .mtbtn.on { background: rgba(var(--avc-tool-rgb), 0.25); border-color: rgb(var(--avc-tool-rgb)); }
    .mtbtn:disabled { opacity: 0.4; cursor: default; }
    .mtbtn ha-icon { --mdc-icon-size: 16px; }
    .mtbtn--stat { cursor: default; background: transparent; border-color: transparent; gap: 3px; padding: 5px 6px; }
    .mtbtn--stat b { font-weight: 700; }
    .mtbtn--stat small { opacity: 0.7; font-weight: 500; }
    /* Sequence hint (docs/19 follow-up, TODO #2) — amber to read as "heads up",
       distinct from the neutral stat pills either side of it. */
    .mtbtn--warn { color: rgb(var(--avc-hint-rgb)); }
    .mtbtn--warn ha-icon { color: rgb(var(--avc-hint-rgb)); }
    .mtbtn--err { color: rgb(var(--avc-err-rgb)); }
    .mtbtn--err ha-icon { color: rgb(var(--avc-err-rgb)); }
    /* docs/28 §2: own panel (was transparent, flush with the map above and the
     * dock below) — background + radius visually lifts it off both neighbors
     * instead of reading as a loose row of same-weight buttons. */
    /* docs/28 §2 follow-up (field-verified 2026-07-25, live A/B via Claude in
     * Chrome on the user's own dashboard against a "modest"/"strong"/
     * "hairline-only" candidate — see docs/28 for the comparison): the
     * original 0.03/0.08 values (shared with .vac-picker/.dock elsewhere)
     * were too subtle against a near-black card background to read as a
     * distinct panel at all — the specific goal this section was built for.
     * Bumped just for .meta-bar/.meta-bar-divider, not the other panels,
     * which weren't reported as a problem. */
    .meta-bar { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding: 6px 8px; background: var(--avc-panel-strong); border: 1px solid var(--avc-panel-strong-line); border-radius: var(--avc-th-r-l, 12px); }
    .meta-bar-cluster { display: flex; align-items: center; gap: 4px; }
    .meta-bar-spacer { flex: 1 1 auto; }
    .meta-bar-divider { width: 0.5px; align-self: stretch; background: rgba(var(--avc-ink-rgb), 0.22); margin: 0 4px; }
    /* Refresh: a quiet icon, not a bordered button on par with Pin & Go/Zone —
     * it shouldn't compete with the actual map-interaction tools for attention. */
    .mtbtn--ghost { border: none; background: transparent; color: rgba(var(--avc-ink-rgb), 0.45); padding: 5px; }
    .mtbtn--ghost:hover { color: rgba(var(--avc-ink-rgb), 0.75); }
    .mtbtn--spin ha-icon { animation: avc-refresh-spin 0.6s ease; }
    @keyframes avc-refresh-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    .mode-action { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
    .mode-action .mtbtn { width: 100%; justify-content: center; box-sizing: border-box; animation: avc-mode-action-pulse 1.6s ease-in-out infinite; }
    @keyframes avc-mode-action-pulse { 0%,100% { box-shadow: 0 0 0 rgba(var(--avc-tool-rgb), 0); } 50% { box-shadow: 0 0 12px rgba(var(--avc-tool-rgb), 0.55); } }
    .calib-panel { margin-top: 4px; font-size: var(--avc-th-fs-s, 12px); opacity: 0.9; padding: 6px 8px; background: rgba(var(--avc-tool-rgb), 0.12); border-radius: var(--avc-th-r-m, 8px); }
    .calib-panel > div { margin-bottom: 4px; }
    .calib-actions { display: flex; gap: 6px; flex-wrap: wrap; }

    /* ══ On-map channel reset ══════════════════════════════════════════════
     * Everything inside .map-wrap is painted on the vacuum's own map bitmap,
     * not on the card's surface, so it must keep white-on-black regardless of
     * the card's theme — a light theme reaching in here would erase every
     * on-map label. Derived tokens (--avc-ink, the panel/surface set) re-
     * resolve per element against these, so resetting the three channel bases
     * is enough; nothing has to be listed individually. */
    .map-wrap {
      --avc-ink-rgb: 255, 255, 255;
      --avc-shade-rgb: 0, 0, 0;
      --avc-scrim-rgb: 18, 18, 18;
    }

    /* ══ Theme: dark (the v1.2.0 default) ══════════════════════════════════
     * Off pure black and off pure white: a near-black surface swallows any
     * low-alpha accent laid over it, which is exactly why docs/25 §6's sage
     * START read as "no change" in the field. Surfaces are lifted, the ink is
     * very slightly cool, and the semantic palette steps down from the Ant
     * Design defaults it inherited — same hues, same meanings, less shout. */
    .avc-theme--dark,
    .avc-theme--auto {
      --avc-ink-rgb: 234, 238, 245;
      --avc-shade-rgb: 5, 7, 12;
      --avc-scrim-rgb: 24, 26, 33;
      --avc-scrim-2-rgb: 38, 41, 51;

      --avc-ok-rgb: 108, 197, 118;
      --avc-warn-rgb: 226, 170, 82;
      --avc-err-rgb: 230, 110, 116;
      --avc-hint-rgb: 208, 168, 96;
      --avc-tool-rgb: 116, 158, 232;
      --avc-info-rgb: 112, 176, 224;

      --avc-surface: rgba(30, 33, 42, 0.78);
      --avc-panel: rgba(var(--avc-ink-rgb), 0.05);
      --avc-panel-line: transparent;
      --avc-panel-strong: rgba(var(--avc-ink-rgb), 0.075);
      --avc-panel-strong-line: transparent;
      --avc-sunken: rgba(var(--avc-shade-rgb), 0.45);
      --avc-disabled: rgba(var(--avc-ink-rgb), 0.07);

      --avc-elev-1: 0 1px 2px rgba(0, 0, 0, 0.45), 0 8px 22px rgba(0, 0, 0, 0.3);
      --avc-elev-2: 0 2px 6px rgba(0, 0, 0, 0.5), 0 18px 44px rgba(0, 0, 0, 0.38);

      --avc-press: 0.972;
      --avc-press-ms: 0.12s;
      --avc-live: avc-live-breathe 3.4s ease-in-out infinite;
    }

    /* ══ Theme: light ══════════════════════════════════════════════════════
     * Before 1.2.0 the card painted white text and white-alpha panels
     * unconditionally, so on a light HA theme it was not merely ugly but
     * unreadable. The palette darkens rather than just inverting: the same
     * hue at the same lightness that reads as "calm" on near-black reads as
     * "washed out" on porcelain. */
    /* docs/49 E2 (below, with the structural pass): the themed root paints its own
     * opaque base from --avc-scrim-rgb, so the palette never depends on what
     * dashboard colour happens to sit behind the card. */
    .avc-theme--light {
      --avc-ink-rgb: 26, 29, 37;
      --avc-shade-rgb: 30, 36, 48;
      --avc-scrim-rgb: 252, 252, 253;
      --avc-scrim-2-rgb: 244, 245, 248;

      --avc-ok-rgb: 52, 131, 70;
      --avc-warn-rgb: 154, 106, 21;
      --avc-err-rgb: 197, 58, 66;
      --avc-hint-rgb: 147, 110, 28;
      --avc-tool-rgb: 42, 104, 210;
      --avc-info-rgb: 34, 121, 184;

      --avc-surface: rgba(255, 255, 255, 0.93);
      --avc-panel: rgba(255, 255, 255, 0.68);
      --avc-panel-line: rgba(var(--avc-ink-rgb), 0.07);
      --avc-panel-strong: rgba(255, 255, 255, 0.94);
      --avc-panel-strong-line: rgba(var(--avc-ink-rgb), 0.09);
      --avc-sunken: rgba(var(--avc-ink-rgb), 0.045);
      --avc-disabled: rgba(var(--avc-ink-rgb), 0.06);

      --avc-elev-1: 0 1px 2px rgba(24, 30, 45, 0.06), 0 8px 20px rgba(24, 30, 45, 0.08);
      --avc-elev-2: 0 2px 6px rgba(24, 30, 45, 0.08), 0 18px 40px rgba(24, 30, 45, 0.12);

      --avc-press: 0.972;
      --avc-press-ms: 0.12s;
      --avc-live: avc-live-breathe 3.4s ease-in-out infinite;
    }

    /* auto = the dark palette, or the light one: _resolvedPalette() adds the
     * matching .avc-theme--dark / .avc-theme--light class next to
     * .avc-theme--auto (Home Assistant's own dark-mode verdict first, the
     * browser's preference as the fallback), so no palette is restated here and
     * a transition is a class swap, not a media query (docs/49 E3). */

    /* ══ Structural pass — every theme except legacy ═════════════════════
     * The token flip above only changes colour. This is the part that changes
     * the card's genre: panels carry elevation instead of a hairline outline.
     * Corners and type sizes are NOT set here any more — they come from the
     * one K8 scale (--avc-th-*, see the token block at the top). legacy
     * simply never gets the .avc-theme class, so none of this applies to it. */
    ha-card.avc-theme { background: rgb(var(--avc-scrim-rgb)); }
    .avc-theme .status-card { box-shadow: var(--avc-elev-1); }
    .avc-theme .dock,
    .avc-theme .vac-picker { box-shadow: var(--avc-elev-1); }
    .avc-theme .meta-bar { box-shadow: var(--avc-elev-1); }
    .avc-theme .map-wrap { box-shadow: var(--avc-elev-1); }
    .avc-theme .room-inspect-inner { box-shadow: var(--avc-elev-2); }
    .avc-theme .layer-menu { box-shadow: var(--avc-elev-2); }

    /* ── docs/44 F1: calm map ─────────────────────────────────────────
     * Room label pill (name + dry/wet freshness dots) replaces the bare icon
     * and corner dots in every non-legacy theme. Sizes are queried on the
     * room itself (container-type: size — the room already has an explicit
     * size, so containment changes nothing about its own layout). On a
     * quarter-turned map the ON-SCREEN width is the room's local height,
     * hence the --q variants querying height. */
    .avc-theme .room-overlay { container-type: size; }
    .room-label {
      display: inline-flex; align-items: center; gap: 5px;
      max-width: calc(100cqw - 8px);
      padding: 3px 8px; box-sizing: border-box;
      border-radius: var(--avc-r-pill);
      background: rgba(10, 12, 15, 0.8);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
      color: rgba(255, 255, 255, 0.92);
      font-size: var(--avc-fs-s); font-weight: 500; line-height: 1.25;
      white-space: nowrap; pointer-events: none;
    }
    .room-label--q { max-width: calc(100cqh - 8px); }
    .room-label ha-icon { --mdc-icon-size: 14px; color: rgba(255, 255, 255, 0.72); flex-shrink: 0; }
    .room-label-name { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .room-label-dots { display: inline-flex; gap: 3px; flex-shrink: 0; }
    .room-label .room-label-rule { color: rgb(255, 196, 0); }
    .room-inspect-rule { display: flex; align-items: center; gap: 6px; font-size: 12px; opacity: 0.75; margin-top: 4px; }
    .room-inspect-rule ha-icon { --mdc-icon-size: 14px; }
    .room-inspect-rule--on { opacity: 1; color: rgb(255, 196, 0); }
    .room-label-dot { width: 7px; height: 7px; border-radius: 50%; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35); }
    .room-label--dots { padding: 4px 6px; }
    .avc-rot .room-overlay > .room-label { transform: rotate(calc(-1 * var(--map-rot))); }
    @container (max-width: 92px) {
      .room-label:not(.room-label--q) ha-icon,
      .room-label:not(.room-label--q) .room-label-name { display: none; }
      .room-label:not(.room-label--q) { padding: 4px 6px; }
      .room-overlay-assign-anchor:not(.room-overlay-assign-anchor--q) { display: none; }
    }
    @container (max-height: 92px) {
      .room-label--q ha-icon,
      .room-label--q .room-label-name { display: none; }
      .room-label--q { padding: 4px 6px; }
      .room-overlay-assign-anchor--q { display: none; }
    }
    @container (max-width: 28px) { .room-label:not(.room-label--q) { display: none; } }
    @container (max-height: 28px) { .room-label--q { display: none; } }

    /* Status icon replaces the emoji that used to prefix every status label. */
    .status-icon { --mdc-icon-size: 14px; margin-right: 4px; vertical-align: -2px; }

    /* Icon-only trail toggles (K5). */
    .mtbtn--icon { padding: 5px 9px; }

    /* ── docs/44 F2: hero, robot tiles, robot sheet ──────────────────── */
    .meta-hero { display: flex; align-items: center; gap: 10px; min-width: 0; margin-right: 10px; }
    .hero-badge {
      width: 36px; height: 36px; border-radius: var(--avc-r-m); flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      background: rgba(var(--avc-accent-rgb), 0.14); color: rgb(var(--avc-accent-rgb));
    }
    .hero-badge ha-icon { --mdc-icon-size: 20px; }
    .hero-ring { position: relative; width: 40px; height: 40px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
    .hero-ring svg { position: absolute; inset: 0; }
    .hero-ring b { position: relative; font-size: var(--avc-fs-xs); font-variant-numeric: tabular-nums; }
    .hero-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .eta-band {
      margin-left: 6px;
      font-weight: 500;
      font-size: 0.85em;
      opacity: 0.7;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .eta-band--learning {
      cursor: help;
      text-decoration: underline dotted;
    }
    .hero-title { font-size: var(--avc-fs-l); font-weight: 600; white-space: nowrap; }
    .hero-sub {
      font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.62);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums;
    }

    .status-tile { padding: 8px 10px; gap: 8px; }
    .tile-main {
      display: flex; align-items: center; gap: 12px; width: 100%;
      padding: 0; border: none; background: none; color: inherit; font: inherit;
      text-align: left; cursor: pointer;
    }
    .tile-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
    .tile-name { display: flex; align-items: center; gap: 7px; font-size: var(--avc-fs-l); font-weight: 600; }
    .tile-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .tile-status {
      display: flex; align-items: center; gap: 4px; min-width: 0;
      font-size: var(--avc-fs-s); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .tile-status ha-icon { --mdc-icon-size: 14px; flex-shrink: 0; }
    .tile-room { color: rgba(var(--avc-ink-rgb), 0.6); font-weight: 500; }
    .tile-sub { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tile-right { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; width: 96px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
    .tile-right b { font-size: var(--avc-fs-m); }
    .tile-right small { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); }
    .tile-bar { display: block; width: 100%; height: 4px; border-radius: var(--avc-r-pill); background: rgba(var(--avc-ink-rgb), 0.1); overflow: hidden; }
    .tile-bar > span { display: block; height: 100%; border-radius: inherit; transition: width 0.6s var(--avc-ease, ease); }
    .tile-chev { --mdc-icon-size: 18px; color: rgba(var(--avc-ink-rgb), 0.4); flex-shrink: 0; }
    .status-tile .actions { margin-top: 0; }
    .tile-row { display: flex; align-items: center; gap: 10px; }
    .tile-row .tile-main { flex: 1; min-width: 0; }
    .tile-pause {
      position: relative; overflow: hidden; flex-shrink: 0;
      width: 44px; height: 44px; border-radius: var(--avc-r-m); cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      border: 1px solid rgba(var(--avc-warn-rgb), 0.45);
      background: rgba(var(--avc-warn-rgb), 0.12); color: rgb(var(--avc-warn-rgb));
      touch-action: manipulation; -webkit-touch-callout: none; user-select: none;
    }

    .batt-ring { position: relative; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .batt-ring svg { position: absolute; inset: 0; transform: rotate(-90deg); }
    .batt-ring img { border-radius: 50%; object-fit: cover; }
    .batt-ring-bolt {
      position: absolute; right: -2px; bottom: -2px; width: 18px; height: 18px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      background: var(--avc-surface); color: rgb(var(--avc-warn-rgb));
    }
    .batt-ring-bolt ha-icon { --mdc-icon-size: 12px; }
    .batt-ring-arc--charging { animation: avc-charge 2.2s ease-in-out infinite; }
    @keyframes avc-charge { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }

    .robot-sheet-scrim { position: absolute; inset: 0; z-index: 40; background: rgba(0, 0, 0, 0.5); }
    .ve-notice-head { display: flex; align-items: center; gap: 10px; --mdc-icon-size: 24px; }
    .ve-notice-head ha-icon { color: rgb(var(--avc-accent-rgb)); }
    .ve-notice-text { margin: 0; font-size: var(--avc-fs-m); line-height: 1.45; color: rgba(var(--avc-ink-rgb), 0.75); }
    .ve-notice .robot-sheet-foot { justify-content: flex-end; }
    .robot-sheet {
      position: absolute; left: 50%; bottom: 0; z-index: 41;
      width: min(480px, 100%); box-sizing: border-box; transform: translateX(-50%);
      display: flex; flex-direction: column; gap: 14px; padding: 10px 16px 16px;
      border-radius: var(--avc-th-r-l, 22px) var(--avc-th-r-l, 22px) 0 0;
      background: rgb(var(--avc-scrim-2-rgb)); color: rgb(var(--avc-ink-rgb));
      box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.45);
      animation: avc-sheet-in 0.22s var(--avc-ease, ease-out);
      max-height: 100%; overflow-y: auto; overscroll-behavior: contain;
    }
    @keyframes avc-sheet-in { from { transform: translate(-50%, 24px); opacity: 0; } to { transform: translate(-50%, 0); opacity: 1; } }
    .robot-sheet-grip { align-self: center; width: 38px; height: 4px; border-radius: var(--avc-r-pill); background: rgba(var(--avc-ink-rgb), 0.18); }
    .robot-sheet-head { display: flex; align-items: center; gap: 14px; }
    .robot-sheet-id { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
    .robot-sheet-name { font-size: var(--avc-fs-xl); font-weight: 600; }
    .robot-sheet-icon {
      width: 40px; height: 40px; flex-shrink: 0; border: none; border-radius: var(--avc-r-m); cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      background: rgba(var(--avc-ink-rgb), 0.06); color: rgba(var(--avc-ink-rgb), 0.7);
    }
    .robot-sheet-rooms { display: flex; flex-direction: column; gap: 4px; font-size: var(--avc-fs-m); }
    .robot-sheet-rooms small { color: rgba(var(--avc-ink-rgb), 0.6); font-size: var(--avc-fs-s); }
    .robot-sheet-label { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); }
    .robot-sheet-foot { display: flex; gap: 8px; flex-wrap: wrap; padding-top: 10px; border-top: 1px solid rgba(var(--avc-ink-rgb), 0.08); }
    .robot-sheet .actions { margin: 0; }
    .avc-still .robot-sheet, .avc-still .batt-ring-arc--charging { animation: none; }
    @media (prefers-reduced-motion: reduce) {
      .robot-sheet, .batt-ring-arc--charging { animation: none; }
    }
    /* Status colours are tuned for dark surfaces; on light themes darken them
     * as text (the same approach docs/35 §9b took for the age colours). */
    .avc-theme--light .status-label,
    .avc-theme--light .tile-status { filter: brightness(0.6) saturate(1.2); }
    /* docs/49 F4: secondary text was tuned on the dark panel (ink at 0.5–0.6);
     * on a light panel that is 3.3–4.4:1. One step stronger there, same hue. */
    .avc-theme--light .tile-sub,
    .avc-theme--light .tile-room,
    .avc-theme--light .plan-when,
    .avc-theme--light .plan-sum small,
    .avc-theme--light .rail-hint,
    .avc-theme--light .rail-card-head small,
    .avc-theme--light .plan-kind { color: rgba(var(--avc-ink-rgb), 0.74); }
    .avc-theme--light .plan-row--done .plan-name { color: rgba(var(--avc-ink-rgb), 0.7); }
    .avc-theme--light .plan-row--done .plan-when,
    .avc-theme--light .plan-row--active .plan-when { color: rgb(var(--avc-ok-rgb)); }
    .avc-theme--light .plan-clear { color: rgb(var(--avc-ink-rgb)); text-decoration: underline; }

    /* ── docs/44 F4: living map ───────────────────────────────────────── */
    /* The marker's glide is a Web Animation along the trail (1.47.0,
     * _runMarkerGlides), not a CSS transition — a transition could only
     * cut straight across the room. */
    .avc-sonar {
      transform-box: fill-box; transform-origin: center;
      animation: avc-sonar 2.4s ease-out infinite;
    }
    @keyframes avc-sonar {
      0% { transform: scale(1); opacity: 0.75; }
      100% { transform: scale(3.4); opacity: 0; }
    }
    .room-fill {
      position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
      transition: opacity 1.2s ease, background-color 0.6s ease;
    }
    .room-sheen { position: absolute; inset: 0; border-radius: inherit; overflow: hidden; pointer-events: none; }
    .room-sheen::after {
      content: ""; position: absolute; inset: 0;
      background: linear-gradient(105deg, transparent 25%, rgba(255, 255, 255, 0.5) 50%, transparent 75%);
      transform: translateX(-110%); opacity: 0;
      animation: avc-sheen 1.3s ease-out 1 forwards;
    }
    @keyframes avc-sheen {
      0% { transform: translateX(-110%); opacity: 1; }
      85% { opacity: 1; }
      100% { transform: translateX(110%); opacity: 0; }
    }
    .avc-theme .room-overlay > .room-label { position: relative; z-index: 1; }
    .avc-still .avc-sonar, .avc-still .room-sheen { display: none; }
    @media (prefers-reduced-motion: reduce) {
      .avc-sonar, .room-sheen { display: none; }
    }

    /* ── docs/44 F5: start sequence ──────────────────────────────────── */
    .room-seq {
      position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0;
      background: rgba(var(--avc-accent-rgb), 0.2);
      box-shadow: inset 0 0 0 2px rgb(var(--avc-accent-rgb)), inset 0 0 26px rgba(var(--avc-accent-rgb), 0.55);
      animation: avc-seq-light 0.9s ease-out 1 both;
    }
    @keyframes avc-seq-light { 0% { opacity: 0; } 30% { opacity: 1; } 100% { opacity: 0; } }
    .seq-avatar {
      position: absolute; z-index: 6; width: 34px; height: 34px; pointer-events: none;
      transform: translate(-50%, -50%); left: var(--tx); top: var(--ty); opacity: 0;
      animation: avc-seq-fly 1.9s cubic-bezier(0.22, 0.8, 0.3, 1) 1 both;
    }
    @keyframes avc-seq-fly {
      0% { left: var(--fx); top: var(--fy); opacity: 0; transform: translate(-50%, -50%) scale(0.6); }
      15% { opacity: 1; }
      60% { left: var(--tx); top: var(--ty); transform: translate(-50%, -50%) scale(1.1); }
      70% { transform: translate(-50%, -50%) scale(1); }
      85% { opacity: 1; }
      100% { left: var(--tx); top: var(--ty); opacity: 0; transform: translate(-50%, -50%) scale(1); }
    }
    .seq-avatar-in {
      display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;
      border-radius: 50%; overflow: hidden; box-sizing: border-box;
      background: rgb(var(--avc-scrim-2-rgb)); border: 2px solid var(--c);
      box-shadow: 0 0 0 4px rgba(0, 0, 0, 0.25), 0 4px 14px rgba(0, 0, 0, 0.45);
    }
    .seq-avatar-in img { width: 100%; height: 100%; object-fit: cover; }
    .seq-avatar-in ha-icon { --mdc-icon-size: 20px; color: var(--c); }
    .avc-rot .seq-avatar-in { transform: rotate(calc(-1 * var(--map-rot))); }
    .avc-still .room-seq, .avc-still .seq-avatar { display: none; }
    @media (prefers-reduced-motion: reduce) { .room-seq, .seq-avatar { display: none; } }

    /* ── docs/44 F3: portrait hero bar + rail ─────────────────────────── */
    .meta-bar--hero { flex-wrap: nowrap; min-height: 52px; box-sizing: border-box; }
    .meta-bar--hero .meta-hero { flex: 1; margin-right: 0; }
    .meta-bar--hero .hero-title { overflow: hidden; text-overflow: ellipsis; }
    .avc-grid--portrait .rail { padding: 6px; gap: 8px; overflow: hidden; }
    .rail-tiles { display: flex; flex-direction: column; gap: 6px; }
    .rail-tile {
      position: relative; overflow: hidden;
      display: flex; align-items: center; gap: 8px;
      width: 100%; min-height: 52px; padding: 6px 8px; box-sizing: border-box;
      border-radius: var(--avc-r-m); border: 1px solid var(--avc-panel-line);
      background: rgba(var(--avc-ink-rgb), 0.04); color: inherit; font: inherit;
      text-align: left; cursor: pointer; transition: opacity 0.15s ease, border-color 0.2s ease;
      touch-action: manipulation; -webkit-touch-callout: none; user-select: none;
    }
    .rail-tile > :not(.hold-ring) { position: relative; z-index: 1; }
    .rail-tile--live { border-color: var(--vac); }
    .rail-tile--hidden { opacity: 0.4; }
    /* docs/46 G2: landscape tile hold = hide/show on the map */
    .tile-main { position: relative; border-radius: var(--avc-r-m); touch-action: manipulation; -webkit-touch-callout: none; user-select: none; }
    .tile-main--hidden { opacity: 0.45; }
    .tile-hidden-ico { --mdc-icon-size: 14px; color: rgba(var(--avc-ink-rgb), 0.55); }
    /* ── docs/46 G2: the landscape plan column ─────────────────────────── */
    .plan-col { gap: 10px; min-width: 340px; }
    .plan-head {
      min-height: 22px; display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 2px 4px 0;
      font-size: var(--avc-fs-m); font-weight: 600;
    }
    .plan-clear {
      border: none; background: none; padding: 0; cursor: pointer; font: inherit;
      font-size: var(--avc-fs-s); font-weight: 500; color: rgb(var(--avc-accent-rgb));
    }
    /* F1: a fixed height (rows reserved, docs/49), not one that follows the row
     * count — the map next to it must not move when the selection changes. */
    .plan-rows {
      display: flex; flex-direction: column; min-height: 0; overflow-y: auto;
      flex: 0 0 auto; height: calc(var(--plan-n, 3) * 35px);
    }
    .plan-row {
      display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 4px;
      border-bottom: 1px solid rgba(var(--avc-ink-rgb), 0.06); font-size: var(--avc-fs-m);
    }
    .plan-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .plan-kind { --mdc-icon-size: 15px; color: rgba(var(--avc-ink-rgb), 0.55); flex-shrink: 0; }
    .plan-when {
      min-width: 52px; display: flex; justify-content: flex-end; text-align: right;
      font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); font-variant-numeric: tabular-nums; --mdc-icon-size: 16px;
    }
    .plan-row--done .plan-name { color: rgba(var(--avc-ink-rgb), 0.5); }
    .plan-row--done .plan-when, .plan-row--active .plan-when { color: rgb(var(--avc-ok-rgb)); font-weight: 600; }
    .plan-foot { margin-top: auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    /* docs/57 §12 (1.81.0): a mop robot that cannot mop right now. */
    .plan-note { display: flex; flex-direction: column; gap: 4px; margin: 6px 0 4px; font-size: var(--avc-fs-sm, 12px);
      color: rgb(var(--avc-warn-rgb, 250, 173, 20)); }
    .plan-note span { display: flex; align-items: center; gap: 6px; }
    .plan-note ha-icon { --mdc-icon-size: 16px; flex: none; }
    .plan-sum { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .plan-sum b { font-size: var(--avc-fs-m); font-weight: 600; }
    .plan-sum small { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); }
    .plan-foot .dock-run { flex: 0 0 auto; min-width: 180px; }
    .plan-foot .dock-run span { font-size: var(--avc-fs-m); }
    .plan-foot .dock-run { padding: 12px 18px; justify-content: center; }
    .avc-theme .dock-run.plan-cancel:not(:disabled) {
      background: rgba(var(--avc-err-rgb), 0.16); border-color: rgba(var(--avc-err-rgb), 0.5);
      color: rgb(var(--avc-err-rgb)); box-shadow: none;
    }
    /* ── docs/52 (card 1.62.0): the room-by-room queue ────────────────── */
    .q-col .plan-head { align-items: center; }
    /* A stable width: the column must not change size (and move the map) when
     * a row opens its actions, the view switches or the Add panel opens. */
    .q-col { width: 520px; max-width: 48vw; box-sizing: border-box; }
    .q-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
    .q-views { display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--avc-r-m); background: rgba(var(--avc-ink-rgb), 0.07); }
    .q-view {
      width: 32px; height: 28px; border: none; border-radius: var(--avc-r-s, 8px); cursor: pointer; padding: 0;
      display: flex; align-items: center; justify-content: center; --mdc-icon-size: 17px;
      background: transparent; color: rgba(var(--avc-ink-rgb), 0.6);
    }
    .q-view.on { background: rgba(var(--avc-ink-rgb), 0.14); color: rgb(var(--avc-ink-rgb)); }
    .q-lanes { display: flex; gap: 8px; min-height: 0; }
    .q-lanes--sheet { flex-direction: column; }
    .q-lane {
      flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 2px;
      padding: 8px; border-radius: var(--avc-r-m); background: rgba(var(--avc-ink-rgb), 0.04);
    }
    .q-lane-head { display: flex; align-items: center; gap: 8px; padding: 0 2px 4px; }
    .q-lane-name { display: flex; flex-direction: column; min-width: 0; flex: 1; font-size: var(--avc-fs-m); font-weight: 600; }
    .q-lane-name small, .q-name small { font-size: var(--avc-fs-s); font-weight: 400; color: rgba(var(--avc-ink-rgb), 0.6); }
    .q-kind {
      font-size: var(--avc-fs-xs); padding: 1px 7px; border-radius: var(--avc-r-pill);
      background: rgba(var(--avc-ink-rgb), 0.08); color: rgba(var(--avc-ink-rgb), 0.7);
    }
    .q-item--sel { border-radius: var(--avc-r-m); background: rgba(var(--avc-ink-rgb), 0.06); box-shadow: inset 0 0 0 1px rgba(var(--avc-ink-rgb), 0.14); }
    .q-row {
      position: relative; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 8px;
      border-radius: var(--avc-r-m); font-size: var(--avc-fs-m); outline-offset: -2px;
    }
    .q-row[role="button"] { cursor: pointer; }
    .q-lead { --mdc-icon-size: 15px; flex-shrink: 0; color: rgba(var(--avc-ink-rgb), 0.5); }
    .q-lead--ok { color: rgb(var(--avc-ok-rgb)); }
    .q-lead--err { color: rgb(var(--avc-err-rgb)); }
    .q-name { flex: 1; min-width: 0; padding: 4px 0; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .q-row--done .q-name { color: rgba(var(--avc-ink-rgb), 0.5); }
    .q-row--active .q-name { font-weight: 600; }
    /* The progress bar sits at the row's bottom edge: keep the text clear of
       it, or a second line ("Running long") runs into it (field 2026-12-21). */
    .q-row--active { padding-top: 3px; padding-bottom: 10px; }
    .q-row--blocked { background: rgba(var(--avc-err-rgb), 0.09); }
    small.q-note { display: block; white-space: normal; --mdc-icon-size: 14px; }
    small.q-reason { display: block; white-space: normal; color: rgb(var(--avc-err-rgb)); }
    small.q-reason--warn { color: rgb(var(--avc-warn-rgb)); }
    .q-right {
      display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-variant-numeric: tabular-nums;
      font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.62); --mdc-icon-size: 14px;
    }
    .q-pct { color: rgb(var(--avc-ok-rgb)); font-weight: 600; }
    .q-wait { display: inline-flex; align-items: center; gap: 3px; }
    .q-err { display: inline-flex; align-items: center; gap: 3px; color: rgb(var(--avc-err-rgb)); font-weight: 600; }
    .q-err ha-icon { --mdc-icon-size: 14px; }
    .q-stop { display: flex; align-items: center; gap: 6px; padding: 2px 8px 2px 10px;
      font-size: var(--avc-th-fs-micro, 10px); color: rgba(var(--avc-ink-rgb), 0.6); }
    .q-stop ha-icon { --mdc-icon-size: 14px; color: rgb(var(--avc-warn-rgb)); }
    .q-stop .q-right { margin-left: auto; }
    .q-bar { position: absolute; left: 8px; right: 8px; bottom: 3px; height: 3px; border-radius: 2px; background: rgba(var(--avc-ink-rgb), 0.08); overflow: hidden; }
    .q-bar span { display: block; height: 100%; }
    .q-retry, .q-act {
      height: 30px; padding: 0 10px; border: none; border-radius: var(--avc-r-s, 8px); cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 5px; --mdc-icon-size: 16px;
      font: inherit; font-size: var(--avc-fs-s); font-weight: 600;
      background: rgba(var(--avc-ink-rgb), 0.1); color: rgb(var(--avc-ink-rgb));
    }
    .q-retry { background: rgba(var(--avc-err-rgb), 0.16); color: rgb(var(--avc-err-rgb)); }
    .q-act { width: 36px; padding: 0; position: relative; overflow: hidden; }
    .q-act--wide { width: auto; padding: 0 10px; flex: 1; }
    .q-act--err { background: rgba(var(--avc-err-rgb), 0.14); color: rgb(var(--avc-err-rgb)); }
    .q-act:disabled { opacity: 0.35; cursor: default; }
    .q-actions { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 6px 6px; }
    .q-alerts { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: var(--avc-r-m); background: rgba(var(--avc-err-rgb), 0.12); font-size: var(--avc-fs-s); }
    .q-alerts span { display: flex; align-items: flex-start; gap: 6px; --mdc-icon-size: 15px; }
    .q-alerts ha-icon { color: rgb(var(--avc-err-rgb)); flex-shrink: 0; }
    .q-alerts .q-alert--warn ha-icon { color: rgb(var(--avc-warn-rgb, 224, 168, 74)); }
    .q-time { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 14px; align-content: start; }
    .q-time--sheet { grid-template-columns: 1fr; }
    .q-time-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .q-sec { display: flex; flex-direction: column; gap: 1px; }
    .q-sec-title { font-size: var(--avc-fs-xs); text-transform: uppercase; letter-spacing: 0.05em; color: rgba(var(--avc-ink-rgb), 0.5); padding: 0 8px 3px; }
    .q-add-btn { flex-shrink: 0; }
    .q-add { display: flex; flex-direction: column; gap: 10px; padding: 10px; border-radius: var(--avc-r-m); background: rgba(var(--avc-ink-rgb), 0.04); }
    .q-add-head { display: flex; align-items: center; justify-content: space-between; font-size: var(--avc-fs-m); }
    .q-add-x { width: 32px; height: 32px; }
    .q-add-rooms { display: flex; flex-wrap: wrap; gap: 6px; }
    .q-room {
      min-height: 34px; padding: 0 12px; border-radius: var(--avc-r-m); cursor: pointer; font: inherit; font-size: var(--avc-fs-m);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.16); background: transparent; color: rgb(var(--avc-ink-rgb));
    }
    .q-room.on { border-color: rgb(var(--avc-accent-rgb)); background: rgba(var(--avc-accent-rgb), 0.16); font-weight: 600; }
    .q-room:disabled { opacity: 0.35; cursor: default; }
    .q-add-hint { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.55); }
    .q-add-go { justify-content: center; }
    .q-foot { display: flex; align-items: center; gap: 8px; }
    .q-foot .dock-run { flex: 1; justify-content: center; padding: 12px 14px; }
    .q-left { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); text-align: center; }
    .q-sheet .robot-sheet-head { align-items: center; }
    .rail-plan--open, .meta-hero--open { cursor: pointer; }
    .avc-notice {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: var(--avc-r-m);
      background: rgba(var(--avc-err-rgb), 0.14); font-size: var(--avc-fs-s); --mdc-icon-size: 16px;
    }
    .avc-notice > ha-icon { color: rgb(var(--avc-err-rgb)); flex-shrink: 0; }
    .avc-notice span { flex: 1; }
    .avc-notice-x { border: none; background: none; color: inherit; cursor: pointer; padding: 2px; display: flex; }
    /* ── service points (docs/52 §5 item 7) ─────────────────────────────── */
    .sp-section { display: flex; flex-direction: column; gap: 8px; }
    .actions .zone-save { flex: 0 0 auto; align-self: stretch; }
    .wait-chips { display: flex; gap: 8px; flex-wrap: wrap; }
    .q-continue { margin-left: 8px; }
    .sp-row {
      display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 12px;
      border-radius: var(--avc-r-m); background: rgba(var(--avc-ink-rgb), 0.05);
    }
    .sp-flag { --mdc-icon-size: 20px; color: #E0A84A; flex-shrink: 0; }
    .sp-text { display: flex; flex-direction: column; flex: 1; min-width: 0; font-size: var(--avc-fs-m); }
    .sp-text small { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); }
    .sp-go {
      height: 38px; padding: 0 14px; border: none; border-radius: var(--avc-r-m); cursor: pointer;
      display: inline-flex; align-items: center; gap: 5px; --mdc-icon-size: 16px;
      font: inherit; font-weight: 700; font-size: var(--avc-fs-m);
      background: rgba(224, 168, 74, 0.18); color: #E0A84A;
    }
    .avc-theme--light .sp-go { color: #8a5a00; }
    .sp-go:disabled { background: rgba(var(--avc-ink-rgb), 0.07); color: rgba(var(--avc-ink-rgb), 0.4); cursor: not-allowed; }
    .sp-more { width: 36px; height: 38px; background: transparent; }
    .sp-menu { display: flex; gap: 6px; flex-wrap: wrap; padding: 0 4px; }
    .sp-del { color: rgb(var(--avc-err-rgb)); }
    .sp-why { display: flex; gap: 7px; align-items: flex-start; font-size: var(--avc-fs-s); line-height: 1.4; color: rgba(var(--avc-ink-rgb), 0.6); --mdc-icon-size: 15px; }
    .sp-add {
      min-height: 40px; border: 1px dashed rgba(var(--avc-ink-rgb), 0.2); border-radius: var(--avc-r-m); cursor: pointer;
      background: transparent; color: rgba(var(--avc-ink-rgb), 0.7); font: inherit; font-size: var(--avc-fs-m);
      display: flex; align-items: center; justify-content: center; gap: 6px; --mdc-icon-size: 16px;
    }
    .sp-here {
      display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: var(--avc-r-m);
      background: rgba(224, 168, 74, 0.1); box-shadow: inset 0 0 0 1px rgba(224, 168, 74, 0.35); --mdc-icon-size: 20px;
    }
    .sp-here > ha-icon { color: #E0A84A; }
    .sp-here span { display: flex; flex-direction: column; font-size: var(--avc-fs-m); }
    .sp-here small { font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); }
    .sp-home { justify-content: center; }
    .sp-bar {
      position: absolute; left: 50%; bottom: 0; z-index: 41; transform: translateX(-50%);
      width: min(520px, 100%); box-sizing: border-box; display: flex; flex-direction: column; gap: 10px;
      padding: 12px 16px 14px; border-radius: var(--avc-th-r-l, 22px) var(--avc-th-r-l, 22px) 0 0;
      background: rgb(var(--avc-scrim-2-rgb)); color: rgb(var(--avc-ink-rgb)); box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.45);
    }
    .sp-bar-head { display: flex; align-items: center; gap: 8px; font-size: var(--avc-fs-l, 15px); }
    .sp-bar-hint { display: flex; align-items: center; gap: 6px; font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.7); --mdc-icon-size: 16px; }
    .sp-bar-hint ha-icon { color: #E0A84A; }
    .sp-name { display: flex; align-items: center; gap: 10px; font-size: var(--avc-fs-s); color: rgba(var(--avc-ink-rgb), 0.6); }
    .sp-name-input {
      flex: 1; height: 38px; box-sizing: border-box; padding: 0 10px; border-radius: var(--avc-r-m);
      border: 1px solid rgba(var(--avc-ink-rgb), 0.18); background: rgba(var(--avc-ink-rgb), 0.04);
      color: rgb(var(--avc-ink-rgb)); font: inherit; font-size: var(--avc-fs-m);
    }
    .sp-bar-btns { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .sp-bar-gap { flex: 1; }
    .sp-save { padding: 10px 18px; }
    .avc-sp--tap { pointer-events: auto; cursor: pointer; }
    /* 1.83.0: camera obstacles — tappable like the flags. */
    .avc-obs { pointer-events: auto; cursor: pointer; }
    .avc-obs-tip text { font-family: inherit; font-weight: 600; }
    .avc-sp-ring { animation: avc-sp-pulse 1.8s ease-out infinite; transform-box: fill-box; transform-origin: center; }
    @keyframes avc-sp-pulse { from { opacity: 0.9; transform: scale(0.7); } to { opacity: 0; transform: scale(1.4); } }
    @media (prefers-reduced-motion: reduce) { .avc-sp-ring { animation: none; } }
    .rail-tile-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1; }
    .rail-tile-name {
      display: flex; align-items: center; gap: 4px; min-width: 0;
      font-size: var(--avc-fs-m); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .rail-tile-name ha-icon { --mdc-icon-size: 14px; opacity: 0.7; flex-shrink: 0; }
    .rail-tile .tile-status, .rail-tile .tile-sub { font-size: var(--avc-fs-xs); }
    .rail-tile .tile-status ha-icon { --mdc-icon-size: 12px; }
    .rail-tile-bar {
      position: absolute !important; left: 8px; right: 8px; bottom: 3px; height: 3px;
      border-radius: var(--avc-r-pill); background: rgba(var(--avc-ink-rgb), 0.1); overflow: hidden;
    }
    .rail-tile-bar > span { display: block; height: 100%; background: var(--vac); border-radius: inherit; transition: width 0.6s var(--avc-ease, ease); }
    .rail-card {
      display: flex; flex-direction: column; gap: 6px; min-height: 0; overflow: auto;
      padding: 8px; border-radius: var(--avc-r-m);
      background: var(--avc-sunken); border: 1px solid var(--avc-panel-line);
      font-size: var(--avc-fs-s); scrollbar-width: none;
    }
    .rail-card::-webkit-scrollbar { display: none; }
    .rail-card-head { display: flex; align-items: center; gap: 6px; font-size: var(--avc-fs-m); font-weight: 600; }
    .rail-card-head ha-icon { --mdc-icon-size: 16px; color: rgb(var(--avc-accent-rgb)); flex-shrink: 0; }
    .rail-card-head small { margin-left: auto; font-size: var(--avc-fs-xs); font-weight: 500; color: rgba(var(--avc-ink-rgb), 0.6); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rail-chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .rail-chip {
      max-width: 100%; box-sizing: border-box; padding: 2px 8px; border-radius: var(--avc-r-pill);
      background: rgba(var(--avc-accent-rgb), 0.16); font-size: var(--avc-fs-xs);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .rail-hint { color: rgba(var(--avc-ink-rgb), 0.55); font-size: var(--avc-fs-xs); }
    .rail-clear { align-self: flex-start; padding: 4px 12px; min-height: 44px; }
    .rail-warn { display: flex; align-items: center; gap: 4px; color: rgb(var(--avc-err-rgb)); font-size: var(--avc-fs-xs); }
    .rail-warn ha-icon { --mdc-icon-size: 14px; flex-shrink: 0; }
    .rail-plan-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .rail-plan-row ha-icon { --mdc-icon-size: 14px; flex-shrink: 0; }
    .rail-plan-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .rail-plan-row b { font-size: var(--avc-fs-xs); font-variant-numeric: tabular-nums; }
    .rail-plan-row--done { opacity: 0.5; }
    .rail-plan-row--done .rail-plan-state { color: rgb(var(--avc-ok-rgb)); }
    .rail-plan-row--active .rail-plan-name { font-weight: 600; }
    .rail-tools { display: grid; grid-template-columns: repeat(auto-fit, minmax(44px, 1fr)); gap: 4px; margin-top: auto; flex-shrink: 0; }
    .rail-tools .mtbtn { justify-content: center; padding: 8px 0; min-width: 44px; min-height: 44px; box-sizing: border-box; } /* F5: touch target */
    .rail--sheet { overflow: auto; }
    .rail--sheet .dock-mode span { display: inline; }
    .rail--sheet .dock-head { flex-direction: column; }

    /* Dock rows without a box per row (K6): hairline separators, selection is
     * a soft accent wash, and the list fades out instead of showing a
     * platform scrollbar (wheel/touch scrolling unchanged). */
    .avc-theme .dock-rows {
      scrollbar-width: none;
      padding-bottom: 10px;
      -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 16px), transparent);
      mask-image: linear-gradient(to bottom, #000 calc(100% - 16px), transparent);
    }
    .avc-theme .dock-rows::-webkit-scrollbar { display: none; }
    .avc-theme .dock-row {
      background: transparent;
      border: none;
      border-bottom: 1px solid rgba(var(--avc-ink-rgb), 0.06);
    }
    /* The age dots were the most instrument-like detail on the map: two 7px
     * discs with a hard 1px black stroke. Same information, softer edge. */
    .avc-theme .room-age-dot {
      width: 8px; height: 8px; border: none;
      box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.45);
    }

    /* START is the one thing the whole screen exists for. docs/25 §6 gave it
     * its own sage green but at 24% over near-black, where the hue simply
     * disappeared (the user's verdict at the time: "looks unchanged"). On the
     * lifted surface it can finally carry a gradient, a stronger edge and a
     * soft cast without shouting. */
    .avc-theme .start-bar:not(:disabled) {
      background: linear-gradient(180deg, rgba(var(--avc-accent-rgb), 0.34), rgba(var(--avc-accent-rgb), 0.2));
      border-color: rgba(var(--avc-accent-rgb), 0.55);
      box-shadow: 0 6px 18px rgba(var(--avc-accent-rgb), 0.14);
      letter-spacing: 0.2px;
    }
    .avc-theme .start-bar--cancel:not(:disabled) {
      background: linear-gradient(180deg, rgba(var(--avc-err-rgb), 0.28), rgba(var(--avc-err-rgb), 0.16));
      border-color: rgba(var(--avc-err-rgb), 0.55);
      box-shadow: 0 6px 18px rgba(var(--avc-err-rgb), 0.14);
      animation: var(--avc-live);
    }
    /* Landscape's primary action lives in the dock footer, not in the START
     * bar (that one is portrait's). Same promotion, same reason. */
    .avc-theme .dock-run:not(:disabled) {
      background: linear-gradient(180deg, rgba(var(--avc-accent-rgb), 0.34), rgba(var(--avc-accent-rgb), 0.2));
      border-color: rgba(var(--avc-accent-rgb), 0.55);
      box-shadow: 0 4px 14px rgba(var(--avc-accent-rgb), 0.16);
    }
    .avc-theme.avc-calm .dock-run:not(:disabled) {
      box-shadow: 0 0 0 1px rgba(var(--avc-accent-rgb), 0.4),
                  0 8px 20px rgba(var(--avc-accent-rgb), 0.16);
    }

    .avc-theme .dock-row.on {
      background: rgba(var(--avc-accent-rgb), 0.14);
      border-bottom-color: transparent;
    }

    /* Everything whose value ticks gets tabular figures, so a live ETA or
     * battery reading stops shoving its neighbours sideways on every poll.
     * (The type floor that used to live here is now the K8 scale.) */
    .avc-theme .dock-age,
    .avc-theme .dock-est,
    .avc-theme .dock-cov,
    .avc-theme .battery,
    .avc-theme .status-label,
    .avc-theme .progress-label,
    .avc-theme .last-clean,
    .avc-theme .rl-prog,
    .avc-theme .mtbtn--stat { font-variant-numeric: tabular-nums; }

    /* ══ Micro-interactions (docs/35 §5) ═══════════════════════════════════
     * Transform/opacity only, declarative only — no JS, nothing per frame.
     * The mobile companion app has real crash history around anything that
     * takes imperative ownership of layout (docs/21 §5b), so this stays
     * entirely in CSS.
     *
     * Deliberately NOT applied to .room-btn / .room-overlay: those carry a
     * positioning transform of their own (translate(-50%, -50%)), and a
     * scale() here would replace it and throw the room off its anchor. */
    .avc-theme .action-btn,
    .avc-theme .start-bar,
    .avc-theme .start-seg,
    .avc-theme .dock-mode,
    .avc-theme .dock-row,
    .avc-theme .dock-sheet-action,
    .avc-theme .rs-tab,
    .avc-theme .dock-sheet-care-reset,
    .avc-theme .mtbtn,
    .avc-theme .badge,
    .avc-theme .vac-icon-btn,
    .avc-theme .layer-btn {
      transition: transform var(--avc-press-ms) var(--avc-ease),
                  opacity 0.15s ease,
                  background 0.25s var(--avc-ease),
                  border-color 0.25s var(--avc-ease),
                  box-shadow 0.25s var(--avc-ease);
    }
    .avc-theme .action-btn:active:not(:disabled),
    .avc-theme .start-bar:active:not(:disabled),
    .avc-theme .start-seg:active,
    .avc-theme .dock-mode:active,
    .avc-theme .dock-row:active:not(:disabled),
    .avc-theme .dock-sheet-action:active,
    .avc-theme .rs-tab:active,
    .avc-theme .dock-sheet-care-reset:active:not(.pending),
    .avc-theme .mtbtn:active:not(:disabled),
    .avc-theme .badge:active,
    .avc-theme .vac-icon-btn:active,
    .avc-theme .layer-btn:active { transform: scale(var(--avc-press)); }

    /* Keyboard focus. The card had no focus styling at all before 1.2.0 — not
     * suppressed, just never considered, so keyboard users got the browser's
     * default ring over a design that had moved on. :focus-visible is the
     * right primitive: it matches keyboard focus and stays out of the way on
     * tap and click, where the press feedback above already answers.
     *
     * outline (not box-shadow) on purpose. Several of these elements carry a
     * box-shadow of their own, some of it set inline — the selected room's
     * glow, START's cast, the panels' elevation — and an inline value wins,
     * so a box-shadow ring would be silently missing exactly on the elements
     * that matter most. outline also never disturbs layout, which is why it
     * is safe here on .room-btn/.room-overlay, unlike the scale() press
     * feedback (those carry their own positioning transform).
     *
     * Scoped to .avc-theme like every other 1.2.0 rule, so legacy keeps the
     * browser default — unstyled, but accessible on its own. */
    .avc-theme .action-btn:focus-visible,
    .avc-theme .tile-main:focus-visible,
    .avc-theme .rail-tile:focus-visible,
    .avc-theme .tile-pause:focus-visible,
    .avc-theme .robot-sheet-icon:focus-visible,
    .avc-theme .start-bar:focus-visible,
    .avc-theme .start-seg:focus-visible,
    .avc-theme .dock-mode:focus-visible,
    .avc-theme .dock-row:focus-visible,
    .avc-theme .dock-chip:focus-visible,
    .avc-theme .dock-sheet-action:focus-visible,
    .avc-theme .rs-tab:focus-visible,
    .avc-theme .dock-sheet-care-reset:focus-visible,
    .avc-theme .mtbtn:focus-visible,
    .avc-theme .badge:focus-visible,
    .avc-theme .vac-icon-btn:focus-visible,
    .avc-theme .layer-btn:focus-visible,
    .avc-theme .layer-menu-row:focus-visible,
    .avc-theme .room-btn:focus-visible,
    .avc-theme .room-overlay:focus-visible {
      outline: 2px solid rgb(var(--avc-accent-rgb));
      outline-offset: 2px;
    }
    /* On the map the accent can land on anything the floorplan happens to be,
     * so the ring switches to the on-map ink channel — which the .map-wrap
     * reset already guarantees is white, in every theme — and steps further
     * off the element so it reads against a busy path underneath. */
    .avc-theme .map-wrap .room-btn:focus-visible,
    .avc-theme .map-wrap .room-overlay:focus-visible,
    .avc-theme .map-wrap .layer-btn:focus-visible,
    .avc-theme .map-wrap .layer-menu-row:focus-visible {
      outline: 3px solid rgb(var(--avc-ink-rgb));
      outline-offset: 3px;
    }

    @keyframes avc-live-breathe {
      0%, 100% { box-shadow: 0 6px 18px rgba(var(--avc-warn-rgb), 0.12); }
      50%      { box-shadow: 0 6px 26px rgba(var(--avc-warn-rgb), 0.3); }
    }

    /* A slow highlight travelling along the progress bar — the difference
     * between "a bar that happens to be partly filled" and "something is
     * happening right now". White on purpose: it is a specular highlight on
     * a coloured bar, not ink, so it does not follow the theme. */
    .avc-theme .progress-track { height: 4px; }
    .avc-theme .progress-fill { position: relative; overflow: hidden; }
    .avc-theme .progress-fill::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.45), transparent);
      transform: translateX(-100%);
      animation: avc-sheen 2.6s ease-in-out infinite;
    }
    @keyframes avc-sheen {
      0%        { transform: translateX(-100%); }
      60%, 100% { transform: translateX(100%); }
    }

    /* ══ Calm resting state (docs/35 §7) ═══════════════════════════════════
     * Applied when nothing is running, nothing is selected and no map tool is
     * armed — which is most of the time. Purely de-emphasis: every control
     * stays present, tappable and in place, the leftover trace and the
     * secondary metadata just stop competing with the one thing worth
     * touching. calm_state: false opts out. */
    .avc-calm .map-vector { opacity: 0.5; }
    .avc-calm .room-age-dots { opacity: 0.55; }
    .avc-calm .dock-cov { opacity: 0.35; }
    .avc-calm .dbg-prog { opacity: 0.55; }
    .avc-theme.avc-calm .meta-bar { background: var(--avc-panel); box-shadow: none; }
    .avc-theme.avc-calm .start-bar:not(:disabled) {
      box-shadow: 0 0 0 1px rgba(var(--avc-accent-rgb), 0.4),
                  0 10px 26px rgba(var(--avc-accent-rgb), 0.16);
    }
    .avc-theme .map-vector,
    .avc-theme .room-age-dots { transition: opacity 0.6s var(--avc-ease); }


    /* ══ Light-theme legibility (docs/35 §9b) ══════════════════════════════
     * The dim ink tiers were tuned as white-on-near-black, where 45% still
     * reads. Flipped to black-on-porcelain the same 45% lands at 2.8:1 —
     * below WCAG AA for the 11px text it is used on. Rather than change ~40
     * shared use sites (and with them the dark theme they were tuned for),
     * the light themes lift the tiers on the elements that actually carry
     * text. Measured, not eyeballed: 0.61 alpha is where black-on-panel
     * crosses 4.5:1, 0.68 leaves headroom for the lighter dashboards a user
     * might sit the card on.
     *
     * The threshold colours are a separate problem: they come from
     * room_thresholds, a documented user-editable default, and from inline
     * styles, so they cannot be re-mapped here without overriding what the
     * user configured. They are also correct where they are primarily used —
     * on the map, which stays dark in every theme. Darkening them at the
     * point of use keeps the configured hue and the map untouched, and only
     * fixes the one place they are unreadable. brightness(0.45) is the value
     * at which all four defaults clear 4.5:1 (amber is the binding one). */
    .avc-theme--light .dock-est,
    .avc-theme--light .last-clean,
    .avc-theme--light .current-room,
    .avc-theme--light .map-tools-label,
    .avc-theme--light .mtbtn--ghost,
    .avc-theme--light .dock-mode,
    .avc-theme--light .dock-sheet-debug,
    .avc-theme--light .dock-sheet-care-value,
    .avc-theme--light .dbg-prog-item,
    .avc-theme--light .dbg-prog-name,
    .avc-theme--light .layer-menu-head { color: rgba(var(--avc-ink-rgb), 0.68); }
    .avc-theme--light .last-clean ha-icon,
    .avc-theme--light .dock-age ha-icon,
    .avc-theme--light .dbg-prog-item small { color: rgba(var(--avc-ink-rgb), 0.55); }
    .avc-theme--light .dock-cov { opacity: 0.72; }
    .avc-theme--light.avc-calm .dock-cov { opacity: 0.6; }
    .avc-theme--light .dock-age b,
    .avc-theme--light .dock-cov,
    .avc-theme--light .dbg-prog-item b { filter: brightness(0.45) saturate(1.4); }

    /* Motion opt-outs. The OS preference wins unconditionally; .avc-still
     * is the config-level equivalent (reduce_motion: true) for people who
     * want them off without changing an OS setting. */
    .avc-still,
    .avc-still .start-bar--cancel { --avc-press: 1; --avc-press-ms: 0s; --avc-live: none; }
    .avc-still .progress-fill::after { display: none; }
    @media (prefers-reduced-motion: reduce) {
      .avc-theme,
      .avc-theme .start-bar--cancel { --avc-press: 1; --avc-press-ms: 0s; --avc-live: none; }
      .avc-theme .progress-fill::after { display: none; }
      .avc-theme .avc-err-halo { animation: none; opacity: 0.45; }
      .avc-theme .error-row { animation: none; }
      .avc-theme .mode-action .mtbtn { animation: none; }
    }

    /* == Align mode overlay (docs/41, Faze C - C2a batch) ==================
     * Rendered inside the document.body portal (visual-editor.ts), NOT
     * inside this card's own shadow root -- the SAME adopted stylesheet
     * reaches both (docs/14 rule 1: one stylesheet), so these rules just
     * need to exist once, here. .align-overlay carries the SAME theme
     * class this card's own <ha-card> does (_rootClasses()), so every
     * --avc-* token above resolves identically inside the portal. */
    .align-overlay {
      position: fixed; inset: 0; display: flex; flex-direction: column;
      background: rgba(var(--avc-shade-rgb), 0.92);
      color: rgb(var(--avc-ink-rgb));
      font-family: inherit;
      touch-action: none;
    }
    .align-toolbar {
      display: flex; align-items: center; gap: 8px;
      padding: max(10px, env(safe-area-inset-top)) 12px 10px 12px;
      background: var(--avc-surface);
      box-shadow: var(--avc-elev-1);
      flex-wrap: wrap;
    }
    .align-toolbar-title {
      display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: var(--avc-th-fs-m, 13px);
    }
    .align-toolbar-spacer { flex: 1 1 auto; }
    .align-vac-picker { display: flex; gap: 6px; flex-wrap: wrap; }
    .align-vac-chip {
      font: inherit; font-size: var(--avc-th-fs-xs, 11px); font-weight: 600; cursor: pointer;
      padding: 5px 10px; border-radius: var(--avc-th-r-pill, 999px); color: rgb(var(--avc-ink-rgb));
      background: var(--avc-panel); border: 1px solid var(--avc-panel-line);
    }
    .align-vac-chip.on { background: rgba(var(--avc-tool-rgb), 0.22); border-color: rgba(var(--avc-tool-rgb), 0.6); }
    .align-btn {
      display: inline-flex; align-items: center; justify-content: center;
      width: 34px; height: 34px; border-radius: var(--avc-th-r-m, 10px); cursor: pointer;
      color: rgb(var(--avc-ink-rgb)); background: var(--avc-panel);
      border: 1px solid var(--avc-panel-line);
    }
    .align-close-btn:hover { background: rgba(var(--avc-err-rgb), 0.18); border-color: rgba(var(--avc-err-rgb), 0.5); }
    .align-canvas {
      position: relative; flex: 1 1 auto; overflow: hidden;
      display: flex; align-items: center; justify-content: center;
      touch-action: none; user-select: none; -webkit-user-select: none;
      padding-bottom: env(safe-area-inset-bottom);
    }
    .align-scene {
      position: relative; flex: 0 0 auto; transform-origin: center center;
    }
    .align-floorplan-img {
      position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;
      transform-origin: center center; pointer-events: none; -webkit-touch-callout: none;
    }
    .align-ghost { position: absolute; inset: 0; opacity: 0.28; pointer-events: none; }
    /* == Floorplan & Calibrate tool: Re-crop (docs/42 §9 fáze N) =========== */
    .recrop-ghost { position: absolute; inset: 0; cursor: grab; touch-action: none; }
    .recrop-rect { pointer-events: none; cursor: inherit; }
    .align-seat-layer { position: absolute; inset: 0; pointer-events: none; }
    .align-seat-img {
      position: absolute; height: auto; pointer-events: auto; touch-action: none;
      -webkit-touch-callout: none; -webkit-user-select: none; user-select: none;
      cursor: grab;
    }
    .align-gizmo { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
    .align-gizmo-box { fill: none; stroke: rgb(var(--avc-tool-rgb)); stroke-width: 0.4; vector-effect: non-scaling-stroke; }
    .align-gizmo-arm { stroke: rgb(var(--avc-tool-rgb)); stroke-width: 0.3; stroke-dasharray: 1.2 1; vector-effect: non-scaling-stroke; }
    .align-handle {
      position: absolute; width: 26px; height: 26px; margin: -13px 0 0 -13px;
      border-radius: 50%; background: rgb(var(--avc-tool-rgb)); border: 2px solid rgb(var(--avc-ink-rgb));
      box-shadow: var(--avc-elev-1); touch-action: none; cursor: pointer;
      display: flex; align-items: center; justify-content: center; color: rgb(var(--avc-ink-rgb));
      --mdc-icon-size: 16px;
    }
    .align-handle--rotate { background: rgba(var(--avc-tool-rgb), 0.85); }
    .align-handle--side {
      width: 20px; height: 20px; margin: -10px 0 0 -10px; opacity: 0.85;
      --mdc-icon-size: 13px;
    }
    .align-handle--side ha-icon { pointer-events: none; }
    .align-axis-hint {
      position: absolute; margin: -8px 0 0 -8px; width: 16px; height: 16px;
      display: flex; align-items: center; justify-content: center;
      color: rgba(var(--avc-ink-rgb), 0.55); pointer-events: none;
      --mdc-icon-size: 13px;
    }
    .align-btn[disabled] { opacity: 0.35; cursor: default; pointer-events: none; }
    .align-btn--flash { background: rgba(var(--avc-ok-rgb), 0.22); border-color: rgba(var(--avc-ok-rgb), 0.6); }
    .align-save-btn {
      width: auto; padding: 0 12px; gap: 6px; font-weight: 700; font-size: var(--avc-th-fs-s, 12px);
      background: rgba(var(--avc-tool-rgb), 0.22); border-color: rgba(var(--avc-tool-rgb), 0.6);
    }
    .align-tier-group {
      display: flex; border-radius: var(--avc-th-r-m, 10px); overflow: hidden;
      border: 1px solid var(--avc-panel-line);
    }
    .align-tier-btn {
      font: inherit; font-size: var(--avc-th-fs-xs, 11px); font-weight: 600; cursor: pointer;
      padding: 0 10px; height: 34px; color: rgba(var(--avc-ink-rgb), 0.6);
      background: var(--avc-panel); border: none; border-right: 1px solid var(--avc-panel-line);
    }
    .align-tier-btn:last-child { border-right: none; }
    .align-tier-btn.on {
      color: rgb(var(--avc-ink-rgb)); font-weight: 700;
      background: rgba(var(--avc-tool-rgb), 0.22);
    }
    /* == Align mode: body row (canvas + numeric side panel, C2b) ========= */
    .align-body { display: flex; flex: 1 1 auto; min-height: 0; }
    .align-side-panel {
      flex: 0 0 208px; display: flex; flex-direction: column; gap: 10px;
      padding: 14px 12px; overflow-y: auto;
      background: var(--avc-surface); box-shadow: var(--avc-elev-1);
    }
    .align-field-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .align-field-row label {
      font-size: var(--avc-th-fs-s, 12px); font-weight: 600; color: rgba(var(--avc-ink-rgb), 0.75);
      display: flex; align-items: center; gap: 3px;
    }
    .align-field-row label span { font-size: var(--avc-th-fs-xs, 10.5px); font-weight: 500; color: rgba(var(--avc-ink-rgb), 0.5); }
    .align-field-arrow {
      --mdc-icon-size: 13px; color: rgb(var(--avc-tool-rgb));
      flex-shrink: 0;
    }
    .align-field-row input[type="number"] {
      width: 84px; font: inherit; font-size: var(--avc-th-fs-s, 12px); text-align: right;
      color: rgb(var(--avc-ink-rgb)); background: var(--avc-panel);
      border: 1px solid var(--avc-panel-line); border-radius: var(--avc-th-r-m, 8px); padding: 5px 7px;
    }
    .align-field-row input[disabled] { opacity: 0.4; }
    .align-field-row--opacity { flex-direction: column; align-items: stretch; gap: 2px; }
    .align-field-row--opacity input[type="range"] {
      width: 100%; accent-color: rgb(var(--avc-tool-rgb)); cursor: pointer;
    }
    .align-field-row--check label { flex: 1 1 auto; display: flex; align-items: center; gap: 6px; }
    .align-field-row--check input[type="checkbox"] { width: 15px; height: 15px; }
    @media (max-width: 700px) {
      .align-body { flex-direction: column-reverse; }
      .align-side-panel {
        flex: 0 0 auto; width: 100%; max-height: 32vh;
        flex-direction: row; flex-wrap: wrap; align-items: center;
      }
      .align-field-row { flex: 1 1 45%; }
    }
    /* == Align mode: home-frame degradation (docs/41 §4.8) =============== */
    /* == Visual editor: tool-switcher row (docs/42 §9 fáze H) ============ */
    .ve-tool-row {
      display: flex; gap: 6px; padding: 8px 12px;
      background: var(--avc-surface); border-top: 1px solid var(--avc-panel-line);
      flex-wrap: wrap;
    }
    .ve-tool-tab {
      font: inherit; font-size: var(--avc-th-fs-s, 12px); font-weight: 600; cursor: pointer;
      padding: 7px 14px; border-radius: var(--avc-th-r-pill, 999px); color: rgba(var(--avc-ink-rgb), 0.7);
      background: var(--avc-panel); border: 1px solid var(--avc-panel-line);
    }
    .ve-tool-tab.on {
      color: rgb(var(--avc-ink-rgb)); font-weight: 700;
      background: rgba(var(--avc-tool-rgb), 0.22); border-color: rgba(var(--avc-tool-rgb), 0.6);
    }
    .ve-placeholder-body { align-items: center; justify-content: center; }
    .ve-placeholder {
      display: flex; flex-direction: column; align-items: center; gap: 8px;
      color: rgba(var(--avc-ink-rgb), 0.6); text-align: center; padding: 24px;
      --mdc-icon-size: 40px;
    }
    .ve-placeholder-title { font-size: var(--avc-th-fs-l, 15px); font-weight: 700; color: rgb(var(--avc-ink-rgb)); }
    .ve-placeholder-sub { font-size: var(--avc-th-fs-s, 12px); }
    /* == Visual editor: Floorplan & Calibrate tool's sub-tabs (fáze J2) ==== */
    .ve-subtab-row {
      display: flex; gap: 6px; padding: 8px 12px 0;
    }
    .ve-subtab {
      font: inherit; font-size: var(--avc-th-fs-s, 11.5px); font-weight: 600; cursor: pointer;
      padding: 5px 12px; border-radius: var(--avc-th-r-pill, 999px); color: rgba(var(--avc-ink-rgb), 0.65);
      background: transparent; border: 1px solid var(--avc-panel-line);
    }
    .ve-subtab.on {
      color: rgb(var(--avc-ink-rgb)); font-weight: 700;
      background: rgba(var(--avc-warn-rgb), 0.2); border-color: rgba(var(--avc-warn-rgb), 0.55);
    }
    .ve-subtab:disabled { opacity: 0.4; cursor: not-allowed; }
    /* == Visual editor: 2/N-point calibration sub-view (docs/39, fáze J2) = */
    .calib-marker {
      position: absolute; transform: translate(-50%, -50%);
      width: 24px; height: 24px; border-radius: 50%;
      background: rgba(var(--avc-warn-rgb), 0.9); border: 2px solid white;
      display: flex; align-items: center; justify-content: center;
      color: #000; font-size: var(--avc-th-fs-s, 12px); font-weight: 700;
      pointer-events: none; z-index: 2;
    }
    .floor-calib-banner {
      font-size: var(--avc-th-fs-s, 12px); line-height: 1.4; padding: 8px 10px; border-radius: var(--avc-th-r-m, 8px);
      background: rgba(var(--avc-warn-rgb), 0.14); border: 1px solid rgba(var(--avc-warn-rgb), 0.4);
      display: flex; flex-direction: column; gap: 4px;
    }
    .floor-calib-inset {
      position: relative; border-radius: var(--avc-th-r-m, 8px); overflow: hidden; cursor: crosshair;
      background: rgba(var(--avc-ink-rgb), 0.06); border: 1px solid var(--avc-panel-line);
    }
    .floor-calib-inset:not(.floor-calib-inset--active) { cursor: default; opacity: 0.55; }
    .floor-calib-inset img { display: block; width: 100%; height: auto; pointer-events: none; }
    .floor-calib-error { font-size: var(--avc-th-fs-s, 12px); color: rgb(var(--avc-err-rgb)); }
    /* == Visual editor: Seat & Appearance tool's Appearance section ======= */
    .align-side-panel-divider {
      height: 1px; background: var(--avc-panel-line); margin: 4px 0;
    }
    .align-side-panel .section-title {
      font-size: var(--avc-th-fs-xs, 11px); font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase;
      color: rgba(var(--avc-ink-rgb), 0.5);
    }
    .align-field-row--color { flex-direction: column; align-items: stretch; gap: 4px; }
    .align-color-row { display: flex; gap: 6px; align-items: center; }
    .align-color-swatch {
      width: 30px; height: 30px; padding: 0; border-radius: var(--avc-th-r-m, 8px); cursor: pointer;
      border: 1px solid var(--avc-panel-line); background: none;
    }
    .align-color-text {
      flex: 1 1 auto; font: inherit; font-size: var(--avc-th-fs-s, 12px); color: rgb(var(--avc-ink-rgb));
      background: var(--avc-panel); border: 1px solid var(--avc-panel-line);
      border-radius: var(--avc-th-r-m, 8px); padding: 5px 7px;
    }
    .align-field-row select {
      font: inherit; font-size: var(--avc-th-fs-s, 12px); color: rgb(var(--avc-ink-rgb)); background: var(--avc-panel);
      border: 1px solid var(--avc-panel-line); border-radius: var(--avc-th-r-m, 8px); padding: 5px 7px;
    }
    /* == Rooms tool (docs/42 §9 fáze I) ==================================== */
    .align-btn--armed { background: rgba(var(--avc-tool-rgb), 0.28); border-color: rgba(var(--avc-tool-rgb), 0.7); }
    .align-scene--drawing { cursor: crosshair; }
    .rooms-rect {
      position: absolute; box-sizing: border-box; transform: translate(-50%, -50%);
      border-style: solid; border-color: rgb(var(--avc-tool-rgb));
      background: rgba(var(--avc-tool-rgb), 0.1); cursor: move; touch-action: none;
    }
    .rooms-rect--selected { background: rgba(var(--avc-tool-rgb), 0.2); }
    .rooms-rect--drawing {
      border: 2px dashed rgb(var(--avc-tool-rgb)); background: rgba(var(--avc-tool-rgb), 0.14);
      pointer-events: none;
    }
    .rooms-rect-label {
      position: absolute; top: 2px; left: 4px; max-width: calc(100% - 8px);
      font-size: var(--avc-th-fs-xs, 11px); font-weight: 700; color: rgb(var(--avc-ink-rgb)); background: var(--avc-surface);
      padding: 1px 5px; border-radius: var(--avc-th-r-s, 6px); pointer-events: none; white-space: nowrap; overflow: hidden;
      text-overflow: ellipsis;
    }
    .rooms-handle--nw { left: 0; top: 0; }
    .rooms-handle--ne { left: 100%; top: 0; }
    .rooms-handle--sw { left: 0; top: 100%; }
    .rooms-handle--se { left: 100%; top: 100%; }
    .rooms-side-note { font-size: var(--avc-th-fs-s, 12px); color: rgba(var(--avc-ink-rgb), 0.6); line-height: 1.4; }
    /* == docs/44 F7: Visual editor — canvas, top bar, room labels ========= */
    /* V1: an opaque canvas with a fine dot grid — the dashboard no longer
     * shows through behind the editor. Themed only; legacy keeps its scrim. */
    .avc-theme.align-overlay { background: rgb(var(--avc-scrim-2-rgb)); }
    .avc-theme .align-canvas {
      background-image: radial-gradient(rgba(var(--avc-ink-rgb), 0.09) 1px, transparent 1.4px);
      background-size: 22px 22px;
    }
    /* One top bar: vacuums left, tools centre, actions right (wraps to two
     * rows on narrow screens, tools then take the whole second row). */
    .ve-topbar {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center; gap: 8px 12px;
    }
    .ve-topbar .ve-tool-row { justify-self: center; }
    .ve-topbar .align-vac-picker { justify-self: start; min-width: 0; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
    .ve-topbar .align-vac-picker::-webkit-scrollbar { display: none; }
    .ve-topbar-actions { justify-self: end; display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
    .align-vac-chip {
      display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
      padding: 3px 12px 3px 3px; font-size: var(--avc-th-fs-s, 12px);
    }
    .align-vac-chip--static { cursor: default; }
    .ve-chip-avatar { width: 24px; height: 24px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
    .ve-chip-avatar--dot { display: inline-block; width: 12px; height: 12px; margin: 0 2px 0 6px; }
    .ve-topbar .ve-tool-row {
      padding: 3px; gap: 2px; border: 1px solid var(--avc-panel-line); border-top: 1px solid var(--avc-panel-line);
      border-radius: var(--avc-th-r-pill, 999px); background: var(--avc-panel); flex-wrap: nowrap;
    }
    .ve-topbar .ve-tool-tab {
      display: inline-flex; align-items: center; gap: 6px; border: none; background: transparent;
      padding: 6px 14px; white-space: nowrap;
    }
    .ve-topbar .ve-tool-tab ha-icon { --mdc-icon-size: 16px; }
    .ve-topbar .ve-tool-tab.on { background: rgba(var(--avc-accent-rgb), 0.2); color: rgb(var(--avc-ink-rgb)); }
    @media (max-width: 1180px) {
      .ve-topbar { grid-template-columns: minmax(0, 1fr) auto; }
      .ve-topbar .ve-tool-row { grid-column: 1 / -1; grid-row: 2; justify-self: stretch; }
      .ve-topbar .ve-tool-tab { flex: 1; justify-content: center; }
    }
    @media (max-width: 520px) {
      .ve-topbar .ve-tool-tab span { display: none; }
    }
    /* V2: room labels whole — inside the room at the top; a room too narrow
     * for its name shows it on hover/selection above the rectangle, and
     * always as a tooltip (title). */
    .rooms-rect { container-type: size; }
    /* == Visual editor: Furniture tool (docs/51 §1.3) ===================== */
    .furn-room-ref { pointer-events: none; cursor: default; border-width: 1px; border-style: dashed; background: transparent; opacity: 0.55; }
    .furniture-layer--edit { pointer-events: none; }
    .furn-svg .furn-hit { fill: transparent; pointer-events: all; cursor: move; touch-action: none; }
    .furn-svg .furn-outline { fill: none; stroke: rgb(var(--avc-tool-rgb)); stroke-width: 1.5; vector-effect: non-scaling-stroke; pointer-events: none; }
    .furn-svg .furn-rot-line { stroke: rgb(var(--avc-tool-rgb)); stroke-width: 1.5; vector-effect: non-scaling-stroke; pointer-events: none; }
    .furn-svg .furn-handle { fill: #fff; stroke: rgb(var(--avc-tool-rgb)); stroke-width: 2; vector-effect: non-scaling-stroke; pointer-events: all; touch-action: none; }
    .furn-svg .furn-handle--nw, .furn-svg .furn-handle--se { cursor: nwse-resize; }
    .furn-svg .furn-handle--ne, .furn-svg .furn-handle--sw { cursor: nesw-resize; }
    .furn-svg .furn-handle--rot { cursor: grab; }
    .furn-svg image { pointer-events: none; }
    .align-seat-img.align-reach-img { pointer-events: none; cursor: default; }
    .furn-reach-img { opacity: 0.45; }
    .reach-home-img { pointer-events: none; }
    .furn-assets, .furn-list, .furn-url-row, .furn-actions, .furn-check { flex: 0 0 auto; }
    .furn-file { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .furn-assets { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px; max-height: 220px; overflow: auto; }
    .furn-asset, .furn-list-item {
      display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px; min-width: 0;
      border: 1px solid rgba(var(--avc-ink-rgb), 0.12); border-radius: var(--avc-th-r-s, 6px);
      background: rgba(var(--avc-ink-rgb), 0.04); color: inherit; font: inherit; font-size: var(--avc-th-fs-xs, 11px); cursor: pointer;
    }
    .furn-asset img, .furn-list-item img { width: 48px; height: 36px; object-fit: contain; }
    .furn-asset span, .furn-list-item span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .furn-list { display: flex; flex-direction: column; gap: 4px; }
    .furn-list-item { flex-direction: row; justify-content: flex-start; }
    .furn-list-item.on { border-color: rgb(var(--avc-tool-rgb)); background: rgba(var(--avc-tool-rgb), 0.12); }
    .furn-url-row { display: flex; gap: 6px; align-items: center; }
    .furn-url-row input { flex: 1 1 auto; min-width: 0; }
    .furn-actions { display: flex; gap: 6px; }
    .furn-upload { width: auto; align-self: flex-start; padding: 0 10px; gap: 6px; position: relative; cursor: pointer; flex: 0 0 auto; }
    .furn-file-input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; }
    .furn-check { display: flex; gap: 6px; align-items: center; font-size: var(--avc-th-fs-s, 12px); }
    .furn-error { color: rgb(var(--avc-err-rgb)); }
    .rooms-rect-label { max-width: none; overflow: visible; text-overflow: clip; }
    @container (max-width: 76px) {
      .rooms-rect-label { display: none; }
      .rooms-rect--selected > .rooms-rect-label, .rooms-rect:hover > .rooms-rect-label {
        /* clear of the 26 px corner handles a selected room carries */
        display: block; top: auto; bottom: calc(100% + 18px); left: 50%; transform: translateX(-50%);
        box-shadow: var(--avc-elev-1); z-index: 2;
      }
    }
    /* == Align mode: home-frame degradation (docs/41 §4.8) =============== */
    .align-seat-layer--readonly { cursor: default; }
    .align-seat-layer--readonly .align-seat-img { cursor: default; }
    .align-readonly-note {
      position: absolute; left: 50%; bottom: 6%; transform: translateX(-50%);
      display: flex; align-items: center; gap: 6px; font-size: var(--avc-th-fs-s, 12px); font-weight: 600;
      padding: 7px 12px; border-radius: var(--avc-th-r-pill, 999px); white-space: nowrap;
      color: rgb(var(--avc-ink-rgb)); background: var(--avc-surface); box-shadow: var(--avc-elev-1);
    }
    /* == Align mode: Cancel confirmation (docs/41 §4.4, Esc/X row) ======== */
    .align-confirm-backdrop {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(var(--avc-shade-rgb), 0.55); z-index: 1;
    }
    .align-confirm-panel {
      width: min(320px, 86vw); padding: 18px; border-radius: var(--avc-th-r-l, 14px);
      background: var(--avc-surface); box-shadow: var(--avc-elev-1);
      color: rgb(var(--avc-ink-rgb));
    }
    .align-confirm-title { font-size: var(--avc-th-fs-l, 14px); font-weight: 700; margin-bottom: 6px; }
    .align-confirm-body { font-size: var(--avc-th-fs-m, 12.5px); color: rgba(var(--avc-ink-rgb), 0.7); margin-bottom: 14px; }
    .align-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
    .align-confirm-keep, .align-confirm-discard {
      width: auto; height: 32px; padding: 0 12px; font-size: var(--avc-th-fs-s, 12px); font-weight: 700;
    }
    .align-confirm-discard { background: rgba(var(--avc-err-rgb), 0.18); border-color: rgba(var(--avc-err-rgb), 0.5); }
  `;
}

const customCards =
  ((window as Window & { customCards?: Array<Record<string, unknown>> }).customCards ??= []);
if (!customCards.some((c) => c["type"] === CARD_NAME)) {
  customCards.push({
    type: CARD_NAME,
    name: "AnyVac Card",
    description: "Feature-rich card for Roborock vacuums — map, room selection, multi-vacuum tabs, global actions.",
    preview: false,
    documentationURL: "https://github.com/Michailjovic/anyvac-card",
  });
}
