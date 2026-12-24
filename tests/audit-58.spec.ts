/** docs/58 — faults of the card found in the 2026-12-24 audit (1.84.0). */
import { test, expect, type Page } from "@playwright/test";
const FLOOR = "/tests/harness/_floor.webp";
async function mount(page: Page, o: any = {}) {
  const { width = 390, height = 780, jp = { active: false }, lang = "en", states = {} , attrs = {}, planFail = 0, station = {} } = o;
  await page.setViewportSize({ width, height });
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async () => { await customElements.whenDefined("anyvac-card"); });
  await page.evaluate(({ width, height, jp, lang, states, attrs, planFail, station, FLOOR }) => {
    const win = window as any; win.__calls = []; win.__fail = planFail; win.__station = station;
    try { localStorage.clear(); } catch {}
    const card = document.createElement("anyvac-card") as any;
    const vac = (id: string, name: string, ct: string) => ({ entity: "vacuum." + id, name, clean_type: ct, integration_entity: "sensor.anyvac_" + id, clean_action: { type: "native" } });
    card.setConfig({ type: "custom:anyvac-card", theme: "dark", map_mode: "merged", layout: {}, image_base: { src: FLOOR },
      rooms: [ { key: "Hall", name: "Hall", map_x: 20, map_y: 50, map_w: 30, map_h: 90 }, { key: "Kitchen", name: "Kitchen", map_x: 55, map_y: 50, map_w: 30, map_h: 90 } ],
      vacuums: [vac("s6", "S6", "dry"), vac("s8", "S8", "wet")] });
    win.__mk = (over: any = {}) => {
      const now = new Date().toISOString(); const st: any = {};
      for (const id of ["s6", "s8"]) {
        st["vacuum." + id] = { entity_id: "vacuum." + id, state: (states as any)[id] ?? "docked", attributes: { battery_level: 80 }, last_changed: now, last_updated: now };
        st["sensor.anyvac_" + id] = { entity_id: "sensor.anyvac_" + id, state: "0", last_changed: now, last_updated: now, attributes: { schema_version: 3, job_progress: jp, role_effective: { dry: id === "s6", wet: id === "s8" }, role_set: true, presets_set: true, ...attrs, ...(over[id] ?? {}) } };
      }
      return { states: st, localize: (k: string) => k, language: lang, locale: { language: lang },
        callService: async (d: string, s: string, data: any) => {
          win.__calls.push([d, s, data]);
          if (s === "plan") { if (win.__fail > 0) { win.__fail--; throw new Error("service not found"); }
            return { response: { plan: { dry: { "vacuum.s6": data.rooms }, wet: { "vacuum.s8": data.rooms }, eta_min: 52, timeline: { dry: { Hall: 12, Kitchen: 31 }, wet: { Hall: 24, Kitchen: 52 } }, unsequenced: [], station: win.__station } } }; }
        }, callWS: async () => ({}) };
    };
    card.hass = win.__mk();
    win.__mockHa.cardWrap.style.width = width + "px"; win.__mockHa.cardWrap.style.height = height + "px";
    win.__mockHa.cardWrap.appendChild(card); win.__card = card;
  }, { width, height, jp, lang, states, attrs, planFail, station, FLOOR });
  await page.waitForFunction(() => (window as any).__card?._mapAR > 1);
  await page.waitForTimeout(600);
}
const txt = (page: Page, sel: string) => page.evaluate((s) => Array.from((window as any).__card.shadowRoot.querySelectorAll(s)).map((e: any) => (e.textContent ?? "").replace(/\s+/g, " ").trim()), sel);
const it = (id: string, room: string, kind: string, state: string, x: any = {}) => ({ id, room, rooms: [room], kind, state, pct: 0, ...x });
const HELD = { active: true, schema: 2, job_id: "j1", rooms_total: 2, rooms_done: 1, passes_total: 2, passes_done: 1, vacuums: {}, rooms: [], finish_at: null, open_wait: true,
  warnings: ["S6: Kitchen — stopped on an error (robot_trapped)"], item_warnings: ["S6: Kitchen — stopped on an error (robot_trapped)"],
  queues: { "vacuum.s6": { mode: "rooms", state: "idle", items: [it("d1", "Kitchen", "dry", "blocked", { reason: "error", error: "robot_trapped" })] },
            "vacuum.s8": { mode: "rooms", state: "idle", items: [it("w1", "Kitchen", "wet", "queued", { held: "dry_failed" })] } } };

test("A portrait bar offers CANCEL while a job is open and every robot is docked", async ({ page }) => {
  await mount(page, { jp: HELD });
  const t = await txt(page, ".start-bar");
  expect(t.join()).toContain("Cancel");
});
test("B the plan is asked again after a failed answer", async ({ page }) => {
  await mount(page, { width: 1270, height: 714, planFail: 1 });
  await page.waitForTimeout(5200);
  for (let i = 0; i < 3; i++) { await page.evaluate((i) => { const w = window as any; w.__card.hass = w.__mk({ s6: { battery: 50 + i } }); }, i); await page.waitForTimeout(150); }
  const n = await page.evaluate(() => (window as any).__calls.filter((c: any) => c[1] === "plan").length);
 
  expect(n).toBeGreaterThan(1);
  expect(await txt(page, ".plan-sum b")).not.toEqual(["Whole plan"]);
  expect(await page.evaluate(() => (window as any).__card.shadowRoot.querySelectorAll(".dock-unassigned").length)).toBe(0);
});
test("B2 a failed answer marks no room as without a robot, and is not asked in a loop", async ({ page }) => {
  await mount(page, { width: 1270, height: 714, planFail: 99 });
  for (let i = 0; i < 5; i++) { await page.evaluate((i) => { const w = window as any; w.__card.hass = w.__mk({ s6: { battery: 50 + i } }); }, i); await page.waitForTimeout(100); }
  expect(await page.evaluate(() => (window as any).__card.shadowRoot.querySelectorAll(".dock-unassigned").length)).toBe(0);
  expect(await page.evaluate(() => (window as any).__calls.filter((c: any) => c[1] === "plan").length)).toBeLessThanOrEqual(2);
});
test("C the station note goes once the tank is filled", async ({ page }) => {
  await mount(page, { width: 1270, height: 714, station: { "vacuum.s8": "clean_water_empty" }, attrs: { mop_blocked: "clean_water_empty" } });
 
  await page.evaluate(() => { const w = window as any; w.__station = {}; w.__card.hass = w.__mk({ s8: { mop_blocked: null }, s6: { mop_blocked: null } }); });
  await page.waitForTimeout(300);
 
  expect(await txt(page, ".plan-note")).toEqual([]);
});
test("D 'Done around' follows the clock on an idle card", async ({ page }) => {
  // The card's 30 s clock, sped up.
  await page.addInitScript(() => { const real = window.setInterval; (window as any).setInterval = (f: any, ms: number, ...a: any[]) => real(f, ms === 30000 ? 200 : ms, ...a); });
  await mount(page, { width: 1270, height: 714 });
  const a = await txt(page, ".plan-sum");
  await page.evaluate(() => { const w = window as any; const real = Date.now.bind(Date); Date.now = () => real() + 2 * 3600e3;
    void w; });
  await page.waitForTimeout(1500);
  const b = await txt(page, ".plan-sum");
  expect(b).not.toEqual(a);
});
test("A2 holding START then replaces the open job", async ({ page }) => {
  await mount(page, { jp: HELD });
  const box = await page.evaluate(() => { const r = (window as any).__card.shadowRoot.querySelector(".start-bar").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.waitForTimeout(1000); await page.mouse.up();
  const c = await page.evaluate(() => (window as any).__calls.filter((x: any) => x[1] !== "plan" && x[1] !== "live_view"));
  expect(c.map((x: any) => x[1])).not.toContain("clean");
});
test.skip("P render cost (a measurement, not a check)", async ({ page }) => {
  const mk = (n: number) => { const segs: any[] = []; for (let s = 0; s < 20; s++) { const seg = []; for (let i = 0; i < n / 20; i++) seg.push({ x: 50 + ((i * 7 + s * 13) % 280), y: 20 + s * 12 + (i % 2) * 6 }); segs.push(seg); } return segs; };
  const at = { path_dry_px: mk(1500), path_wet_px: mk(1500), image_dims: { width: 400, height: 300, scale: 1 }, vacuum_position_px: { x: 100, y: 100, a: 0 }, rooms: [],
    floorplan_seats: { [FLOOR]: { vacuums: { "vacuum.s6": { map: { rotation: 90, scale: 120, offset_x: 1, offset_y: 1 } } } } }, view_layers: { dry: true, wet: true } };
  await mount(page, { width: 1270, height: 714, attrs: at });
  const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const r = await page.evaluate(async () => { const w = window as any, c = w.__card; const t: number[] = [];
    for (let i = 0; i < 30; i++) { const h = w.__mk({ s6: { battery: i } }); const a = performance.now(); c.hass = h; await c.updateComplete; t.push(performance.now() - a); }
    const t2: number[] = []; for (let i = 0; i < 200; i++) { const h = { ...c.hass, states: { ...c.hass.states } }; const a = performance.now(); c.hass = h; await c.updateComplete; t2.push(performance.now() - a); }
    const m = (x: number[]) => x.sort((a, b) => a - b)[x.length >> 1]; return { full: m(t), skipped: m(t2), dom: c.shadowRoot.querySelectorAll("*").length }; });
 
});
test("E one problem is listed once, in the card's language", async ({ page }) => {
  await mount(page, { width: 1270, height: 714, jp: HELD, lang: "cs" });
  const t = await txt(page, ".q-alerts > span"); expect(t.length).toBe(1);
});
test("F START works from the keyboard", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => ((window as any).__card.shadowRoot.querySelector(".start-bar") as HTMLElement).focus());
  await page.keyboard.down("Enter"); await page.waitForTimeout(1200); await page.keyboard.up("Enter");
  await page.keyboard.down("Space"); await page.waitForTimeout(1200); await page.keyboard.up("Space");
  const c = await page.evaluate(() => (window as any).__calls.map((x: any) => x[1]));
  expect(c).toContain("clean");
});
test("G CANCEL sends a robot home that was started elsewhere", async ({ page }) => {
  await mount(page, { states: { s6: "cleaning" } });
  const box = await page.evaluate(() => { const r = (window as any).__card.shadowRoot.querySelector(".start-bar").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.waitForTimeout(1000); await page.mouse.up();
  const c = await page.evaluate(() => (window as any).__calls.filter((x: any) => x[0] === "vacuum"));
  expect(c).toEqual([["vacuum", "return_to_base", { entity_id: "vacuum.s6" }]]);
});
test("H a short press of Enter starts nothing", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => ((window as any).__card.shadowRoot.querySelector(".start-bar") as HTMLElement).focus());
  await page.keyboard.press("Enter"); await page.waitForTimeout(900);
  expect(await page.evaluate(() => (window as any).__calls.map((x: any) => x[1]))).not.toContain("clean");
});
test("I a room held by an unreadable sensor says so", async ({ page }) => {
  const jp = { ...HELD, warnings: [], item_warnings: [], queues: { "vacuum.s6": { mode: "rooms", state: "rule", items: [it("d1", "Kitchen", "dry", "blocked", { reason: "rule", rule_entity: "binary_sensor.kid", rule_unknown: true })] } } };
  await mount(page, { width: 1270, height: 714, jp, lang: "cs" });
  expect((await txt(page, ".q-alerts > span")).join()).toContain("binary_sensor.kid není k dispozici");
});
test("J a waiting row keeps the room name readable in a narrow column (field 2026-12-24)", async ({ page }) => {
  const lane = (items: any[]) => ({ mode: "rooms", state: "cleaning", items });
  const at = new Date(Date.now() + 9e5).toISOString();
  const jp = { ...HELD, warnings: [], item_warnings: [], queues: {
    "vacuum.s6": lane([it("d1", "Kitchen", "dry", "active", { pct: 40 })]),
    "vacuum.s8": lane([it("w1", "Kitchen", "wet", "queued", { waits_for: ["vacuum.s6"], start_at: at })]) } };
  await mount(page, { width: 760, height: 714, jp });
  const r = await page.evaluate(() => {
    const row = (window as any).__card.shadowRoot.querySelector(".q-row--queued"); const n = row.querySelector(".q-name");
    return { over: n.scrollWidth - n.clientWidth, text: n.textContent.replace(/\s+/g, " ").trim(), note: !!n.querySelector(".q-note") };
  });
  expect(r.note).toBe(true); expect(r.text).toContain("after S6"); expect(r.over).toBeLessThanOrEqual(0);
});
