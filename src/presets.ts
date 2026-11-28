import type { SettingPreset } from "./types";

/** Setting presets in the AnyVac integration (1.67.0, presets.py).
 *
 *  The integration stores each vacuum's presets and the chosen one and uses it
 *  whenever a clean comes without `settings` — from this card, another card,
 *  an automation or a voice assistant. Its field for the suction is
 *  `fan_speed` (the `settings` vocabulary of `anyvac.clean`); the card's
 *  config and UI call it `suction_level`. These two functions are the only
 *  place that maps between them. */

export interface BackendPreset {
  id: string;
  label?: string;
  icon?: string;
  fan_speed?: string | null;
  mop_mode?: string | null;
  mop_intensity?: string | null;
  repeat?: number | null;
}

export function fromBackend(p: BackendPreset): SettingPreset {
  const out: SettingPreset = { id: p.id, label: p.label || p.id };
  if (p.icon) out.icon = p.icon;
  if (p.fan_speed) out.suction_level = p.fan_speed;
  if (p.mop_mode) out.mop_mode = p.mop_mode;
  if (p.mop_intensity) out.mop_intensity = p.mop_intensity;
  if (p.repeat) out.repeat = p.repeat;
  return out;
}

export function toBackend(p: SettingPreset): BackendPreset {
  const out: BackendPreset = { id: p.id, label: p.label || p.id };
  if (p.icon) out.icon = p.icon;
  if (p.suction_level) out.fan_speed = p.suction_level;
  if (p.mop_mode) out.mop_mode = p.mop_mode;
  if (p.mop_intensity) out.mop_intensity = p.mop_intensity;
  if (p.repeat) out.repeat = Math.max(1, Math.min(3, Math.round(p.repeat)));
  return out;
}

/** Does a list carry anything worth uploading (a real preset, not just the
 *  empty default the card synthesizes from an empty Clean action)? */
export function meaningful(list: SettingPreset[], explicit: boolean): boolean {
  if (explicit && list.length) return true;
  return list.some((p) => !!(p.suction_level || p.mop_mode || p.mop_intensity || (p.repeat && p.repeat > 1)));
}

/** A preset id not used in the list yet. */
export function freshId(list: { id: string }[]): string {
  const used = new Set(list.map((p) => p.id));
  for (let n = list.length + 1; ; n++) if (!used.has("preset" + n)) return "preset" + n;
}
