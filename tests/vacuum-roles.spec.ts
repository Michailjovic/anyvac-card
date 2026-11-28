import { test, expect, type Page } from "@playwright/test";

/**
 * Card 1.66.0 — vacuum roles live in the integration (roles.py).
 *
 * What would regress silently:
 *  - the card must not send `vacuums` with `anyvac.plan` / `anyvac.clean`
 *    any more: the planner applies the roles itself, so every caller gets
 *    the same plan;
 *  - the card reads which passes a vacuum does from the sensor
 *    (`role_effective`), not from its own `clean_type` config;
 *  - a `clean_type` left in the config is uploaded ONCE, only to a vacuum
 *    whose integration has no role set yet;
 *  - the editor's Role writes through `anyvac.set_vacuum_role` and drops the
 *    old key; without the integration it keeps the config behaviour.
 */

interface Opts { roleSet?: boolean; roleOf?: Record<string, string>; effOf?: Record<string, { dry: boolean; wet: boolean }> }

const EFF = {
  dry: { dry: true, wet: false }, wet: { dry: false, wet: true },
  both: { dry: true, wet: true }, auto: { dry: true, wet: true },
};

async function mountCard(page: Page, o: Opts = {}): Promise<void> {
  const { roleSet = true, roleOf = { a: "dry", b: "wet" } } = o;
  await page.setViewportSize({ width: 1270, height: 714 });
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async () => { await customElements.whenDefined("anyvac-card"); });
  await page.evaluate(({ roleSet, roleOf, EFF }) => {
    const w = window as any;
    w.__calls = [];
    const card = document.createElement("anyvac-card") as any;
    card.setConfig({
      type: "custom:anyvac-card", theme: "dark", map_mode: "merged",
      layout: { orientation: "landscape" },
      image_base: { src: "/tests/harness/_floor.webp" },
      rooms: [{ key: "Bedroom", name: "Bedroom", map_x: 50, map_y: 50, map_w: 30, map_h: 60 }],
      vacuums: [
        // Config says the opposite of the integration: the sensor must win.
        { entity: "vacuum.a", name: "S6", clean_type: "wet", integration_entity: "sensor.anyvac_a", clean_action: { type: "native" } },
        { entity: "vacuum.b", name: "S8", clean_type: "dry", integration_entity: "sensor.anyvac_b", clean_action: { type: "native" } },
      ],
    });
    const now = new Date().toISOString();
    const st: any = {};
    for (const id of ["a", "b"]) {
      const role = roleOf[id];
      st["vacuum." + id] = { entity_id: "vacuum." + id, state: "docked", attributes: {}, last_changed: now, last_updated: now };
      st["sensor.anyvac_" + id] = {
        entity_id: "sensor.anyvac_" + id, state: "0", last_changed: now, last_updated: now,
        attributes: { schema_version: 2, role, role_set: roleSet, role_effective: (EFF as any)[role], mop_signal: { water_box_mode: 200 } },
      };
    }
    card.hass = {
      states: st, localize: (k: string) => k, language: "en", callWS: async () => ({}),
      callService: async (d: string, s: string, data: unknown) => {
        w.__calls.push({ d, s, data });
        if (d === "anyvac" && s === "plan") {
          return { response: { plan: { dry: { "vacuum.a": ["Bedroom"] }, wet: { "vacuum.b": ["Bedroom"] }, eta_min: 20 } } };
        }
      },
    };
    w.__mockHa.cardWrap.style.width = "1270px";
    w.__mockHa.cardWrap.style.height = "714px";
    w.__mockHa.cardWrap.appendChild(card);
    w.__card = card;
  }, { roleSet, roleOf, EFF });
  await page.waitForFunction(() => (window as any).__card?.updateComplete);
  await page.waitForTimeout(400);
}

const calls = (page: Page) => page.evaluate(() => (window as any).__calls as { d: string; s: string; data: any }[]);

test("the role comes from the sensor, not from the card's clean_type", async ({ page }) => {
  await mountCard(page);
  const ct = await page.evaluate(() => {
    const c = (window as any).__card;
    return c._config.vacuums.map((v: any) => c._vacCleanType(v));
  });
  expect(ct).toEqual([{ dry: true, wet: false }, { dry: false, wet: true }]);
});

test("plan and clean go out without `vacuums`", async ({ page }) => {
  await mountCard(page);
  await page.evaluate(async () => {
    const c = (window as any).__card;
    c._fetchPlan(["Bedroom"], "both");
    await c._runOrchestrated(["Bedroom"], "both");
  });
  await page.waitForTimeout(100);
  const sent = (await calls(page)).filter((c) => c.d === "anyvac" && (c.s === "plan" || c.s === "clean"));
  expect(sent.map((c) => c.s).sort()).toEqual(["clean", "plan"]);
  for (const c of sent) expect("vacuums" in c.data).toBe(false);
});

test("a role changed elsewhere re-fetches the plan preview", async ({ page }) => {
  await mountCard(page);
  const keys = await page.evaluate(() => {
    const c = (window as any).__card;
    const k1 = c._planKey(["Bedroom"], "both");
    const at = c.hass.states["sensor.anyvac_a"].attributes;
    c.hass.states["sensor.anyvac_a"] = { ...c.hass.states["sensor.anyvac_a"], attributes: { ...at, role: "both", role_effective: { dry: true, wet: true } } };
    return [k1, c._planKey(["Bedroom"], "both")];
  });
  expect(keys[0]).not.toEqual(keys[1]);
});

test("clean_type is uploaded once, only while the integration has no role", async ({ page }) => {
  await mountCard(page, { roleSet: false, roleOf: { a: "auto", b: "auto" } });
  await page.evaluate(async () => { const c = (window as any).__card; c.requestUpdate(); await c.updateComplete; c.requestUpdate(); await c.updateComplete; });
  const up = (await calls(page)).filter((c) => c.s === "set_vacuum_role").map((c) => c.data);
  expect(up).toEqual([{ vacuum: "vacuum.a", role: "wet" }, { vacuum: "vacuum.b", role: "dry" }]);
  // Until it lands the card uses the config value it is uploading.
  const ct = await page.evaluate(() => { const c = (window as any).__card; return c._vacCleanType(c._config.vacuums[0]); });
  expect(ct).toEqual({ dry: false, wet: true });
});

test("no upload once the integration has a role", async ({ page }) => {
  await mountCard(page, { roleSet: true });
  await page.evaluate(async () => { const c = (window as any).__card; c.requestUpdate(); await c.updateComplete; });
  expect((await calls(page)).filter((c) => c.s === "set_vacuum_role")).toEqual([]);
});

async function mountEditor(page: Page, withRole: boolean): Promise<void> {
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async ({ withRole }) => {
    const w = window as any;
    await customElements.whenDefined("anyvac-card-editor");
    w.__fired = []; w.__calls = [];
    const editor = document.createElement("anyvac-card-editor") as any;
    const now = new Date().toISOString();
    editor.hass = {
      states: {
        "vacuum.a": { entity_id: "vacuum.a", state: "docked", attributes: {}, last_changed: now, last_updated: now },
        "sensor.anyvac_a": { entity_id: "sensor.anyvac_a", state: "0", last_changed: now, last_updated: now,
          attributes: withRole ? { schema_version: 2, role: "dry", role_set: true, role_effective: { dry: true, wet: false } } : { schema_version: 2 } },
      },
      entities: {}, areas: {}, services: {}, hassUrl: (p: string) => p,
      callService: async (d: string, s: string, data: unknown) => { w.__calls.push({ d, s, data }); }, callWS: async () => ({}),
    };
    editor.setConfig({ type: "custom:anyvac-card", vacuums: [
      { entity: "vacuum.a", name: "S6", clean_type: "wet", integration_entity: "sensor.anyvac_a", clean_action: { type: "native" } },
    ] });
    editor.addEventListener("config-changed", (e: CustomEvent) => w.__fired.push(e.detail.config));
    w.__mockHa.cardWrap.appendChild(editor);
    w.__editor = editor;
    editor._openVac = 0;
    await editor.updateComplete;
  }, { withRole });
}

const segs = (page: Page) => page.evaluate(() => Array.from((window as any).__editor.shadowRoot.querySelectorAll(".acc-body .segmented")[0].querySelectorAll(".seg"))
  .map((b: any) => b.textContent.trim() + (b.getAttribute("aria-checked") === "true" ? "*" : "")));
const clickSeg = (page: Page, i: number) => page.evaluate(async (i) => {
  const ed = (window as any).__editor;
  (ed.shadowRoot.querySelectorAll(".acc-body .segmented .seg")[i] as HTMLElement).click();
  await ed.updateComplete;
}, i);

test("editor Role shows and sets the integration's role, dropping clean_type", async ({ page }) => {
  await mountEditor(page, true);
  expect(await segs(page)).toEqual(["Auto", "Dry*", "Wet", "Both"]);
  await clickSeg(page, 3);
  const st = await page.evaluate(() => ({ calls: (window as any).__calls, fired: (window as any).__fired }));
  expect(st.calls).toEqual([{ d: "anyvac", s: "set_vacuum_role", data: { vacuum: "vacuum.a", role: "both" } }]);
  expect("clean_type" in st.fired.at(-1).vacuums[0]).toBe(false);
  expect(await segs(page)).toEqual(["Auto", "Dry", "Wet", "Both*"]);
});

test("editor Role without a role-aware integration keeps the config", async ({ page }) => {
  await mountEditor(page, false);
  expect(await segs(page)).toEqual(["Auto", "Dry", "Wet*", "Both"]);
  await clickSeg(page, 1);
  const st = await page.evaluate(() => ({ calls: (window as any).__calls, fired: (window as any).__fired }));
  expect(st.calls).toEqual([]);
  expect(st.fired.at(-1).vacuums[0].clean_type).toBe("dry");
});
