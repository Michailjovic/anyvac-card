import { test, expect, type Page } from "@playwright/test";

/**
 * Card 1.67.0 — setting presets live in the integration (presets.py).
 *
 * Field 2026-11-28: a clean started from a Room Card ran with the robots'
 * firmware settings, because only this card knew the presets and sent them
 * as `settings`. What would regress silently:
 *  - the card must not send `settings` any more (the planner uses each
 *    vacuum's chosen preset);
 *  - the presets and the chosen one are read from the sensor; picking a chip
 *    goes to `anyvac.select_preset` (shared by every dashboard);
 *  - presets left in the card config are uploaded ONCE, only to a vacuum
 *    whose integration has none (`presets_set: false`), `suction_level`
 *    mapped to `fan_speed`;
 *  - the editor writes the list through `anyvac.set_presets` and drops the
 *    old `presets` key; without the integration it keeps the config.
 */

const BACKEND = [
  { id: "std", label: "Standard", fan_speed: "max_plus" },
  { id: "quiet", label: "Quiet", fan_speed: "quiet", repeat: 2 },
];

interface Opts { set?: boolean; active?: string; configPresets?: any[]; withPresetAttrs?: boolean }

async function mountCard(page: Page, o: Opts = {}): Promise<void> {
  const { set = true, active = "std", configPresets, withPresetAttrs = true } = o;
  await page.setViewportSize({ width: 1270, height: 714 });
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async () => { await customElements.whenDefined("anyvac-card"); });
  await page.evaluate(({ set, active, configPresets, withPresetAttrs, BACKEND }) => {
    const w = window as any;
    w.__calls = [];
    const card = document.createElement("anyvac-card") as any;
    card.setConfig({
      type: "custom:anyvac-card", theme: "dark", map_mode: "merged",
      layout: { orientation: "landscape" },
      image_base: { src: "/tests/harness/_floor.webp" },
      rooms: [{ key: "Bedroom", name: "Bedroom", map_x: 50, map_y: 50, map_w: 30, map_h: 60 }],
      vacuums: [{
        entity: "vacuum.a", name: "S7", integration_entity: "sensor.anyvac_a", clean_action: { type: "native" },
        ...(configPresets ? { presets: configPresets } : {}),
      }],
    });
    const now = new Date().toISOString();
    const attrs: any = { schema_version: 2, role: "dry", role_set: true, role_effective: { dry: true, wet: false } };
    if (withPresetAttrs) Object.assign(attrs, { presets: set ? BACKEND : [], preset_active: set ? active : null, presets_set: set });
    card.hass = {
      states: {
        "vacuum.a": { entity_id: "vacuum.a", state: "docked", attributes: {}, last_changed: now, last_updated: now },
        "sensor.anyvac_a": { entity_id: "sensor.anyvac_a", state: "0", attributes: attrs, last_changed: now, last_updated: now },
      },
      localize: (k: string) => k, language: "en", callWS: async () => ({}),
      callService: async (d: string, s: string, data: unknown) => {
        w.__calls.push({ d, s, data });
        if (d === "anyvac" && s === "plan") return { response: { plan: { dry: { "vacuum.a": ["Bedroom"] }, eta_min: 10 } } };
      },
    };
    w.__mockHa.cardWrap.style.width = "1270px";
    w.__mockHa.cardWrap.style.height = "714px";
    w.__mockHa.cardWrap.appendChild(card);
    w.__card = card;
  }, { set, active, configPresets, withPresetAttrs, BACKEND });
  await page.waitForTimeout(400);
  await page.evaluate(async () => { const c = (window as any).__card; c.requestUpdate(); await c.updateComplete; });
}

const calls = (page: Page) => page.evaluate(() => (window as any).__calls as { d: string; s: string; data: any }[]);

test("presets and the chosen one come from the sensor", async ({ page }) => {
  await mountCard(page, { active: "quiet", configPresets: [{ id: "cfg", label: "Config", suction_level: "max" }] });
  const r = await page.evaluate(() => {
    const c = (window as any).__card; const v = c._config.vacuums[0];
    return { ids: c._settingPresets(v).map((p: any) => p.id), active: c._activePreset(v) };
  });
  expect(r.ids).toEqual(["std", "quiet"]);
  expect(r.active).toEqual({ id: "quiet", label: "Quiet", suction_level: "quiet", repeat: 2 });
});

test("picking a preset is shared: anyvac.select_preset", async ({ page }) => {
  await mountCard(page);
  const active = await page.evaluate(() => {
    const c = (window as any).__card; const v = c._config.vacuums[0];
    c._setActivePreset(v, "quiet");
    return c._activePresetId(v);
  });
  expect(active).toBe("quiet");
  expect((await calls(page)).filter((c) => c.s === "select_preset").map((c) => c.data))
    .toEqual([{ vacuum: "vacuum.a", preset: "quiet" }]);
});

test("clean goes out without settings", async ({ page }) => {
  // A config preset with a suction: before 1.67.0 this card sent it.
  await mountCard(page, { configPresets: [{ id: "cfg", label: "Config", suction_level: "max", repeat: 2 }] });
  await page.evaluate(async () => { await (window as any).__card._runOrchestrated(["Bedroom"], "dry"); });
  const clean = (await calls(page)).filter((c) => c.s === "clean");
  expect(clean).toHaveLength(1);
  expect("settings" in clean[0].data).toBe(false);
});

test("config presets are uploaded once, mapped, with the choice", async ({ page }) => {
  await mountCard(page, { set: false, configPresets: [
    { id: "p1", label: "Quick", suction_level: "balanced" },
    { id: "p2", label: "Deep", suction_level: "max", repeat: 2 },
  ] });
  await page.evaluate(async () => { const c = (window as any).__card; c.requestUpdate(); await c.updateComplete; });
  const up = (await calls(page)).filter((c) => c.s === "set_presets").map((c) => c.data);
  expect(up).toEqual([{ vacuum: "vacuum.a", active: "p1", presets: [
    { id: "p1", label: "Quick", fan_speed: "balanced" },
    { id: "p2", label: "Deep", fan_speed: "max", repeat: 2 },
  ] }]);
});

test("no upload when the integration has presets, or nothing is worth it, or it is too old", async ({ page }) => {
  await mountCard(page, { set: true, configPresets: [{ id: "p1", label: "Quick", suction_level: "max" }] });
  expect((await calls(page)).filter((c) => c.s === "set_presets")).toEqual([]);
  await mountCard(page, { set: false });  // only the empty default from clean_action
  expect((await calls(page)).filter((c) => c.s === "set_presets")).toEqual([]);
  await mountCard(page, { withPresetAttrs: false, configPresets: [{ id: "p1", label: "Quick", suction_level: "max" }] });
  expect((await calls(page)).filter((c) => c.s === "set_presets")).toEqual([]);
  // …and an integration before 1.67.0 still gets the card's own presets.
  const ids = await page.evaluate(() => { const c = (window as any).__card; return c._settingPresets(c._config.vacuums[0]).map((p: any) => p.id); });
  expect(ids).toEqual(["p1"]);
});

async function mountEditor(page: Page, withPresets: boolean): Promise<void> {
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async ({ withPresets, BACKEND }) => {
    const w = window as any;
    await customElements.whenDefined("anyvac-card-editor");
    w.__fired = []; w.__calls = [];
    const editor = document.createElement("anyvac-card-editor") as any;
    const now = new Date().toISOString();
    editor.hass = {
      states: {
        "vacuum.a": { entity_id: "vacuum.a", state: "docked", attributes: { fan_speed_list: ["quiet", "max", "max_plus"] }, last_changed: now, last_updated: now },
        "sensor.anyvac_a": { entity_id: "sensor.anyvac_a", state: "0", last_changed: now, last_updated: now,
          attributes: withPresets ? { schema_version: 2, presets: BACKEND, preset_active: "std", presets_set: true } : { schema_version: 2 } },
      },
      entities: {}, areas: {}, services: {}, hassUrl: (p: string) => p,
      callService: async (d: string, s: string, data: unknown) => { w.__calls.push({ d, s, data }); }, callWS: async () => ({}),
    };
    editor.setConfig({ type: "custom:anyvac-card", vacuums: [
      { entity: "vacuum.a", name: "S7", integration_entity: "sensor.anyvac_a", clean_action: { type: "native" },
        presets: [{ id: "old", label: "Old" }] },
    ] });
    editor.addEventListener("config-changed", (e: CustomEvent) => w.__fired.push(e.detail.config));
    w.__mockHa.cardWrap.appendChild(editor);
    w.__editor = editor;
    await editor.updateComplete;
  }, { withPresets, BACKEND });
}

test("editor writes the integration's presets and drops the config key", async ({ page }) => {
  await mountEditor(page, true);
  const before = await page.evaluate(() => { const e = (window as any).__editor; return e._presetsOf(e._config.vacuums[0]).map((p: any) => p.id); });
  expect(before).toEqual(["std", "quiet"]);
  await page.evaluate(() => {
    const e = (window as any).__editor;
    e._setPreset(0, 0, { label: "S" }); e._setPreset(0, 0, { label: "St" }); e._setPreset(0, 0, { label: "Std" });
    e._addPreset(0);
  });
  await page.waitForTimeout(900);
  const st = await page.evaluate(() => ({ calls: (window as any).__calls, fired: (window as any).__fired }));
  const sets = st.calls.filter((c: any) => c.s === "set_presets");
  expect(sets).toHaveLength(1);  // debounced: one call for the whole burst
  expect(sets[0].data.presets.map((p: any) => [p.id, p.label])).toEqual([["std", "Std"], ["quiet", "Quiet"], ["preset3", "New preset"]]);
  expect(sets[0].data.presets[0].fan_speed).toBe("max_plus");
  expect("presets" in st.fired.at(-1).vacuums[0]).toBe(false);
});

test("editor without a preset-aware integration keeps the config", async ({ page }) => {
  await mountEditor(page, false);
  await page.evaluate(() => { (window as any).__editor._setPreset(0, 0, { label: "Renamed" }); });
  await page.waitForTimeout(700);
  const st = await page.evaluate(() => ({ calls: (window as any).__calls, fired: (window as any).__fired }));
  expect(st.calls).toEqual([]);
  expect(st.fired.at(-1).vacuums[0].presets).toEqual([{ id: "old", label: "Renamed" }]);
});
