export const CARD_NAME = "anyvac-card";
export const EDITOR_NAME = "anyvac-card-editor";
export const CARD_VERSION = "1.84.1";

/** Hold duration in ms required to trigger START / PAUSE actions */
export const HOLD_DURATION_MS = 600;
/** docs/54: `anyvac.live_view` heartbeat period. The integration keeps the
 *  signal for 90 s, so one late beat does not stop the cloud live map. */
export const LIVE_VIEW_EVERY_MS = 60_000;
/** docs/58 A17: how often an idle card words its times again. */
export const CLOCK_EVERY_MS = 30_000;
/** docs/58 A16: the plan is asked again this long after a failed answer. */
export const PLAN_RETRY_MS = 5_000;

/** docs/25 §10 field report (2026-07-25): Android's swipe-up-from-bottom-edge
 *  gesture (app switcher / gesture nav) starts its touch on whatever's under
 *  the finger — often the START bar in portrait, since it sits flush against
 *  the screen's bottom edge. Touch pointers get implicit capture to their
 *  initial target, so `pointerleave`/`pointercancel` never fire as the finger
 *  slides upward mid-swipe; only `pointermove` does. This is the movement
 *  threshold (px) beyond which a hold-in-progress is treated as a drag/swipe
 *  and cancelled instead of left to fire after HOLD_DURATION_MS. */
export const HOLD_MOVE_CANCEL_PX = 12;

/**
 * Maps Roborock status strings to [human-readable label, accent colour, mdi icon].
 * docs/44 F1 (K4): no emoji in labels any more — they rendered as each
 * platform's own colour emoji (different on Windows/Android/iOS) and were the
 * last "hobby dashboard" signal; the icon is rendered as an <ha-icon> instead.
 * This unified map covers S6 / S7 / S8 MaxV Ultra.
 */
/** Ring colours of the map's per-room progress gauges, by the KIND of pass
 *  (field 2026-12-21): coloured by the vacuum, a vacuum that does both passes
 *  (S8, blue) showed two blue rings — both read as mopping. Wet stays the
 *  mop blue used for the wet trail; dry is a warm sand, clear of the blue and
 *  of the green / amber / red of the room-age dots. */
export const RUN_KIND_COLOR = { dry: "#D9A55B", wet: "#40a9ff" } as const;

export const STATUS_MAP: Readonly<Record<string, readonly [string, string, string]>> = {
  // ── Dry cleaning ──────────────────────────────────────────────────────
  cleaning:                         ["Cleaning",                "#52c41a", "mdi:broom"],
  segment_cleaning:                 ["Cleaning rooms",          "#52c41a", "mdi:broom"],
  zoned_cleaning:                   ["Zone cleaning",           "#52c41a", "mdi:broom"],
  spot_cleaning:                    ["Spot cleaning",           "#52c41a", "mdi:target"],
  starting:                         ["Starting",                "#52c41a", "mdi:play"],
  // ── Wet / mop ────────────────────────────────────────────────────────
  segment_mopping:                  ["Mopping rooms",           "#40a9ff", "mdi:water"],
  zoned_mopping:                    ["Zone mopping",            "#40a9ff", "mdi:water"],
  robot_status_mopping:             ["Mopping",                 "#40a9ff", "mdi:water"],
  // ── Combined dry + wet ───────────────────────────────────────────────
  clean_mop_cleaning:               ["Vacuuming+mopping",       "#52c41a", "mdi:water-plus"],
  clean_mop_mopping:                ["Vacuuming+mopping",       "#52c41a", "mdi:water-plus"],
  segment_clean_mop_cleaning:       ["Rooms (vac)",             "#52c41a", "mdi:water-plus"],
  segment_clean_mop_mopping:        ["Rooms (mop)",             "#52c41a", "mdi:water-plus"],
  zoned_clean_mop_cleaning:         ["Zones (vac)",             "#52c41a", "mdi:water-plus"],
  zoned_clean_mop_mopping:          ["Zones (mop)",             "#52c41a", "mdi:water-plus"],
  // ── Mop washing ──────────────────────────────────────────────────────
  washing_the_mop:                  ["Washing mop",             "#9254de", "mdi:shower-head"],
  washing_the_mop_2:                ["Washing mop",             "#9254de", "mdi:shower-head"],
  going_to_wash_the_mop:            ["Going to wash mop",       "#9254de", "mdi:shower-head"],
  air_drying_stopping:              ["Drying mop",              "#9254de", "mdi:weather-windy"],
  back_to_dock_washing_duster:      ["Dock + washing",          "#faad14", "mdi:home-import-outline"],
  // ── Navigation ───────────────────────────────────────────────────────
  returning_home:                   ["Returning home",          "#faad14", "mdi:home-import-outline"],
  docking:                          ["Docking",                 "#faad14", "mdi:home-import-outline"],
  going_to_target:                  ["Going to target",         "#40a9ff", "mdi:target"],
  // ── Docked / idle ────────────────────────────────────────────────────
  // The neutral (non-semantic) states resolve through the ink channel token
  // instead of a hardcoded white, so they stay legible when the card runs on a
  // light theme (v1.2.0). `--avc-ink-rgb` is `255,255,255` on every dark theme
  // including `legacy`, so this is byte-identical to the old literal there.
  // Safe as a CSS var specifically because `_statusInfo(...)[1]` is only ever
  // consumed as a whole colour value (borderColor / labelColor / statusColor) —
  // the `+ "80"` hex-alpha suffix trick elsewhere in the card operates on the
  // vacuum's IDENTITY colour (`_color`), never on this one.
  charging:                         ["Charging",                "rgba(var(--avc-ink-rgb),0.75)", "mdi:lightning-bolt"],
  charging_complete:                ["Fully charged",           "#52c41a", "mdi:check-circle-outline"],
  docked:                           ["Docked",                  "rgba(var(--avc-ink-rgb),0.75)", "mdi:check-circle-outline"],
  charger_disconnected:             ["Charger disconnected",    "#faad14", "mdi:power-plug-off-outline"],
  emptying_the_bin:                 ["Emptying bin",            "#faad14", "mdi:delete-empty-outline"],
  idle:                             ["Idle",                    "rgba(var(--avc-ink-rgb),0.45)", "mdi:sleep"],
  paused:                           ["Paused",                  "#faad14", "mdi:pause"],
  // ── Special ──────────────────────────────────────────────────────────
  mapping:                          ["Mapping",                 "#40a9ff", "mdi:map-search-outline"],
  remote_control_active:            ["Remote control",          "#40a9ff", "mdi:gamepad-variant-outline"],
  manual_mode:                      ["Manual mode",             "#40a9ff", "mdi:gamepad-variant-outline"],
  updating:                         ["Updating",                "#faad14", "mdi:update"],
  in_call:                          ["In call",                 "#faad14", "mdi:phone"],
  shutting_down:                    ["Shutting down",           "rgba(var(--avc-ink-rgb),0.4)", "mdi:power"],
  // ── Error states ─────────────────────────────────────────────────────
  error:                            ["Error",                   "#ff4d4f", "mdi:alert-circle-outline"],
  charging_problem:                 ["Charging problem",        "#ff4d4f", "mdi:alert-outline"],
  locked:                           ["Locked",                  "#ff4d4f", "mdi:lock-outline"],
  device_offline:                   ["Offline",                 "#ff4d4f", "mdi:wifi-off"],
};

/**
 * docs/44 F2: calmer status palette for themed (non-legacy) cards — same five
 * meanings, less saturation, each still clearly apart in lightness. Keyed by the
 * STATUS_MAP colour it replaces; the neutral ink-channel states are untouched.
 * Contrast: every value is >= 4.5:1 as text on the dark tile surface; on light
 * themes `.status-label`/`.tile-status` darken it through a brightness filter.
 */
export const STATUS_MUTED: Readonly<Record<string, string>> = {
  "#52c41a": "#5DBB6A",
  "#40a9ff": "#4DA3E8",
  "#9254de": "#A48BE0",
  "#faad14": "#E0A84A",
  "#ff4d4f": "#E5675F",
};

/** Colour hex values for VacuumColor variants */
export const COLOR_HEX: Record<string, string> = {
  green:  "#52c41a",
  blue:   "#2196F3",
  orange: "#faad14",
};

/**
 * Default accent-colour palette assigned by a vacuum's position in the
 * `vacuums` array when it has no explicit `color` set — so a fresh
 * multi-vacuum config gets visually distinct vehicles out of the box instead
 * of every vacuum silently falling back to the same "green" (field report
 * 2026-07-31). Since 1.54.0 (R5) the defaults deliberately avoid the status
 * colours (ok green / info blue / warn orange), so a robot's colour is never
 * mistaken for a state. Legacy `color: green|blue|orange` presets still work. `color` on a vacuum always overrides
 * this — it's purely a starting point, same spirit as `_hexColorField`'s
 * placeholder swatches.
 */
export const DEFAULT_VACUUM_PALETTE: string[] = [
  "#13c2c2", // cyan
  "#eb2f96", // magenta
  "#9254de", // purple
  "#ff7a45", // coral
  "#a0d911", // lime
  "#2f54eb", // indigo
  "#c41d7f", // raspberry
  "#8c8c8c", // grey
];

/** rgba versions with reduced opacity for backgrounds */
export const COLOR_BG: Record<string, string> = {
  green:  "rgba(46,204,113,0.18)",
  blue:   "rgba(33,150,243,0.18)",
  orange: "rgba(250,173,20,0.18)",
};

export const COLOR_BG_ACTIVE: Record<string, string> = {
  green:  "rgba(46,204,113,0.30)",
  blue:   "rgba(33,150,243,0.30)",
  orange: "rgba(250,173,20,0.30)",
};

/**
 * Converts a "#rgb" or "#rrggbb" hex string to an rgba(...) string at the
 * given alpha. Used to derive a background tint for a custom (non-preset)
 * VacuumColor hex, since COLOR_BG/COLOR_BG_ACTIVE above only cover the three
 * legacy named presets. Falls back to a neutral white wash for anything that
 * doesn't parse (e.g. a CSS colour keyword some old config might still use).
 */
export function hexToRgba(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(255,255,255,${alpha})`;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/* ── Theming (v1.2.0, docs/35) ─────────────────────────────────────────── */

/**
 * Theme keys accepted by the `theme` config option.
 *
 *  - `dark`   the v1.2.0 look: lifted surfaces, soft elevation, no hairline
 *             grid.
 *  - `light`  same structure on a porcelain surface, for dashboards running a
 *             light HA theme (before v1.2.0 the card was unusable there — it
 *             painted white text and white-alpha panels unconditionally).
 *  - `auto`   the default (1.52.x): `dark` or `light` as Home Assistant's own
 *             theme says (`hass.themes.darkMode`), the browser's
 *             `prefers-color-scheme` only as the fallback.
 *  - `legacy` the pre-1.2.0 appearance, kept as an escape hatch for dashboards
 *             already tuned around it. Every token in this theme is the exact
 *             literal the 1.1.0 stylesheet used, so it renders unchanged.
 */
export const CARD_THEMES = ["dark", "light", "auto", "legacy"] as const;
export type CardTheme = (typeof CARD_THEMES)[number];
export const DEFAULT_THEME: CardTheme = "auto";

/**
 * Curated accent colours for the `accent` config option. The accent drives the
 * primary action (START), room selection and focus rings — i.e. the parts of
 * the card that carry intent rather than status. Status colours (`STATUS_MAP`)
 * deliberately stay out of it: their saturation is reserved for meaning, per
 * docs/25 §6.
 *
 * Any hex works; these are just the presets offered in the GUI editor, chosen
 * to hold up on both the dark and the light surface (mid-lightness, moderate
 * chroma — a neon accent reads fine on near-black and screams on porcelain).
 */
export const ACCENT_PRESETS: ReadonlyArray<{ id: string; label: string; hex: string }> = [
  { id: "sage",       label: "Sage",       hex: "#6FBF73" },
  { id: "ocean",      label: "Ocean",      hex: "#4FA5C7" },
  { id: "terracotta", label: "Terracotta", hex: "#D98A6A" },
  { id: "plum",       label: "Plum",       hex: "#A87CC0" },
  { id: "amber",      label: "Amber",      hex: "#D9A441" },
  { id: "graphite",   label: "Graphite",   hex: "#8E97A8" },
];

/** Accent used when `accent` is unset — the sage green START has carried since docs/25 §6. */
export const DEFAULT_ACCENT = "#6FBF73";

/**
 * "R, G, B" (no wrapper) for use inside `rgba(var(--x), a)`. Returns null for
 * anything that isn't a plain 3/6-digit hex, so callers can fall back rather
 * than emitting an invalid custom-property value that would poison every rule
 * referencing it.
 */
export function hexToRgbChannel(hex: string): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ");
}

/**
 * States that count as "actively cleaning".
 * NOTE (docs/14 rule 4): since HA 2025 the VACUUM ENTITY state is only ever a
 * VacuumActivity enum value — of these entries it can only match "cleaning", and a
 * mid-clean mop wash even reports "docked". Never use the vacuum entity state for
 * end-of-clean detection. The raw Roborock states below remain for STATUS SENSORS
 * watched via global_actions.watch_entities.
 */
export const CLEANING_STATES = new Set([
  "cleaning",
  "segment_cleaning",
  "zoned_cleaning",
  "spot_cleaning",
  "segment_mopping",
  "zoned_mopping",
  "robot_status_mopping",
  "clean_mop_cleaning",
  "clean_mop_mopping",
  "segment_clean_mop_cleaning",
  "segment_clean_mop_mopping",
  "zoned_clean_mop_cleaning",
  "zoned_clean_mop_mopping",
]);
