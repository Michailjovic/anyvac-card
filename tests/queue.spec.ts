import { test, expect, type Page } from "@playwright/test";

/**
 * docs/52 (card 1.62.0) — the room-by-room queue while a job runs, and
 * service points.
 *
 * What would regress silently:
 *  - the queue stops reading `job_progress.queues` (lanes or times the card
 *    made up, a wet room not marked as waiting for its dry pass);
 *  - a row action calls the wrong `anyvac.edit_job` shape (move index, pin,
 *    remove, retry) — the backend would refuse it or edit the wrong room;
 *  - a tap on a room during a job selects it instead of offering to add it;
 *  - Go is offered while the robot still has rooms (the backend refuses it).
 */

const FLOOR = "/tests/harness/_floor.webp";
const Q = (id: string, room: string, kind: string, state: string, extra: Record<string, unknown> = {}) => ({
  id, room, rooms: [room], kind, state, pct: state === "done" ? 100 : 0,
  start_at: "2030-01-01T16:10:00Z", finish_at: "2030-01-01T16:20:00Z", ...extra,
});
const JOB = {
  active: true, schema: 2, job_id: "j1", finish_at: "2030-01-01T16:40:00Z", eta_min_left: 31,
  rooms_total: 3, rooms_done: 1, passes_total: 6, passes_done: 1,
  vacuums: { "vacuum.s7": { room: "Kitchen", kind: "dry", pct: 64 } },
  rooms: [],
  warnings: [],
  queues: {
    "vacuum.s6": { mode: "rooms", state: "idle", items: [Q("d1", "Hall", "dry", "done")] },
    "vacuum.s7": { mode: "rooms", state: "cleaning", items: [
      Q("d2", "Kitchen", "dry", "active", { pct: 64 }),
      Q("d3", "Bathroom", "dry", "queued", { start_at: "2030-01-01T16:12:00Z" }),
      Q("d4", "Hall", "dry", "removed"),
    ] },
    "vacuum.s8": { mode: "rooms", state: "idle", items: [
      Q("w1", "Hall", "wet", "blocked", { reason: "water_shortage" }),
      Q("w2", "Kitchen", "wet", "queued", { waits_for: ["vacuum.s7"], start_at: "2030-01-01T16:25:00Z" }),
      Q("w3", "Bathroom", "wet", "queued", { waits_for: ["vacuum.s7"], start_at: "2030-01-01T16:30:00Z" }),
    ], planned_stops: [{ type: "charge", before_item: "w3", est_min: 36.4, to_pct: 72,
      start_at: "2030-01-01T16:28:00Z", finish_at: "2030-01-01T17:04:00Z" }] },
  },
};
const SP = [{ name: "Trash bin", x: 1200, y: 900, px: { x: 200, y: 150 }, home_px: null, room: "Kitchen" }];
const OBS = [
  { x: 200, y: 150, type: 2, label: "shoes", confidence: 8.5, photo: true },
  { x: 260, y: 170, type: 99, label: null, confidence: null, photo: false },
];

async function mount(page: Page, o: { width?: number; height?: number; job?: boolean; points?: boolean; view?: string; obs?: boolean } = {}) {
  const { width = 1270, height = 714, job = true, points = false, view, obs = false } = o;
  await page.setViewportSize({ width, height });
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async () => { await customElements.whenDefined("anyvac-card"); });
  await page.evaluate(({ width, height, job, points, view, obs, FLOOR, JOB, SP, OBS }) => {
    const win = window as any;
    win.__calls = [];
    try { localStorage.clear(); } catch { /* */ }
    const card = document.createElement("anyvac-card") as any;
    const vac = (id: string, name: string, ct: string) => ({
      entity: "vacuum." + id, name, clean_type: ct, integration_entity: "sensor.anyvac_" + id, clean_action: { type: "native" },
    });
    card.setConfig({
      type: "custom:anyvac-card", theme: "dark", map_mode: "merged", layout: {}, image_base: { src: FLOOR },
      ...(view ? { queue_view: view } : {}),
      rooms: [
        { key: "Hall", name: "Hall", map_x: 20, map_y: 50, map_w: 30, map_h: 90 },
        { key: "Kitchen", name: "Kitchen", map_x: 55, map_y: 50, map_w: 30, map_h: 90 },
        { key: "Bathroom", name: "Bathroom", map_x: 85, map_y: 50, map_w: 20, map_h: 90 },
      ],
      vacuums: [vac("s6", "S6", "dry"), vac("s7", "S7", "dry"), vac("s8", "S8", "wet")],
    });
    const now = new Date().toISOString();
    const st: Record<string, unknown> = {};
    for (const id of ["s6", "s7", "s8"]) {
      st["vacuum." + id] = { entity_id: "vacuum." + id, state: job && id === "s7" ? "cleaning" : "docked", attributes: { battery_level: 80 }, last_changed: now, last_updated: now };
      st["sensor.anyvac_" + id] = { entity_id: "sensor.anyvac_" + id, state: "0", last_changed: now, last_updated: now,
        attributes: { schema_version: 2, job_progress: job ? JOB : { active: false },
          ...(points && id === "s6" ? { service_points: SP, vacuum_position_px: { x: 200, y: 200 }, image_dims: { width: 400, height: 300, scale: 1 } } : {}),
          ...(obs && id === "s6" ? { obstacles_px: OBS, vacuum_position_px: { x: 200, y: 200 }, image_dims: { width: 400, height: 300, scale: 1 } } : {}) } };
    }
    card.hass = { states: st, localize: (k: string) => k, language: "en",
      services: { anyvac: { edit_job: {}, set_service_point: {}, go_to_service_point: {}, remove_service_point: {}, plan: {} } },
      callService: async (d: string, s: string, data: any) => { win.__calls.push([d, s, data]); },
      callWS: async () => ({}) };
    win.__mockHa.cardWrap.style.width = width + "px";
    win.__mockHa.cardWrap.style.height = height + "px";
    win.__mockHa.cardWrap.appendChild(card);
    win.__card = card;
  }, { width, height, job, points, view, obs, FLOOR, JOB, SP, OBS });
  await page.waitForFunction(() => (window as any).__card?._mapAR > 1);
  await page.waitForTimeout(500);
}

const q = (page: Page) => page.evaluate(() => {
  const root = (window as any).__card.shadowRoot as ShadowRoot;
  const t = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  return {
    head: t(root.querySelector(".q-col .plan-head span")),
    lanes: Array.from(root.querySelectorAll(".q-lane")).map((l) => ({
      name: (() => { const n = l.querySelector(".q-lane-name")?.cloneNode(true) as Element | undefined; n?.querySelector("small")?.remove(); return t(n); })(),
      sub: t(l.querySelector(".q-lane-name small")),
      rows: Array.from(l.querySelectorAll(".q-row")).map((r) => ({ name: t(r.querySelector(".q-name")).replace(t(r.querySelector(".q-note")), "").trim(), note: t(r.querySelector(".q-note")), right: t(r.querySelector(".q-right")), cls: r.className })),
    })),
    secs: Array.from(root.querySelectorAll(".q-sec")).map((s) => ({
      title: t(s.querySelector(".q-sec-title")),
      rows: Array.from(s.querySelectorAll(".q-name")).map((n) => t(n)),
    })),
    alerts: t(root.querySelector(".q-alerts")),
  };
});
const calls = (page: Page, svc: string) => page.evaluate((svc) => (window as any).__calls.filter((c: any) => c[1] === svc).map((c: any) => c[2]), svc);
const shadow = (page: Page, sel: string) => page.locator("anyvac-card").locator(sel);

test("lanes by robot: states from job_progress.queues, removed rows gone, wet waits for its dry pass", async ({ page }) => {
  await mount(page);
  const s = await q(page);
  expect(s.head).toBe("Queue · 1 of 3 rooms done");
  expect(s.lanes.map((l) => l.name)).toEqual(["S6", "S7", "S8"]);
  expect(s.lanes.map((l) => l.sub)).toEqual(["done", "Kitchen", "waiting"]);
  expect(s.lanes[1].rows.map((r) => r.name)).toEqual(["Kitchen", "Bathroom"]); // d4 removed
  expect(s.lanes[1].rows[0].right).toBe("64 %");
  expect(s.lanes[2].rows[1].note).toBe("after S7");
  expect(s.lanes[2].rows[0].cls).toContain("q-row--blocked");
  expect(s.alerts).toContain("S8: Hall (wet) — water tank empty");
});

test("a charging stop the timing model put in shows before the room it is for", async ({ page }) => {
  await mount(page);
  const stops = await page.evaluate(() => {
    const root = (window as any).__card.shadowRoot as ShadowRoot;
    return Array.from(root.querySelectorAll(".q-item")).filter((i) => i.querySelector(".q-stop")).map((i) => ({
      stop: (i.querySelector(".q-stop")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      room: (i.querySelector(".q-name")?.textContent ?? "").trim().split(/\s+/)[0],
    }));
  });
  expect(stops).toEqual([{ stop: "Charges to 72 % first ~36 min", room: "Bathroom" }]);
});

test("a robot stopped on its own error says so in its lane and on the room under way", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => {
    const card = (window as any).__card;
    const st = { ...card.hass.states };
    const s = st["sensor.anyvac_s7"];
    const jp = JSON.parse(JSON.stringify(s.attributes.job_progress));
    jp.queues["vacuum.s7"].robot_error = "no_dustbin";
    st["sensor.anyvac_s7"] = { ...s, attributes: { ...s.attributes, job_progress: jp } };
    for (const id of ["s6", "s8"]) {
      const o = st["sensor.anyvac_" + id];
      st["sensor.anyvac_" + id] = { ...o, attributes: { ...o.attributes, job_progress: jp } };
    }
    card.hass = { ...card.hass, states: st };
  });
  await page.waitForTimeout(300);
  const s = await q(page);
  expect(s.lanes[1].sub).toBe("Dustbin missing");
  expect(s.lanes[1].rows[0].note).toBe("Dustbin missing");
  expect(s.lanes[1].rows[1].note).not.toContain("Dustbin");
});

test("a room running long says so on its row (docs/54 B2)", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => {
    const card = (window as any).__card;
    const st = { ...card.hass.states };
    const jp = JSON.parse(JSON.stringify(st["sensor.anyvac_s7"].attributes.job_progress));
    Object.assign(jp.queues["vacuum.s7"].items[0], { overrun: true, overrun_min: 6.4 });
    for (const id of ["s6", "s7", "s8"]) {
      const o = st["sensor.anyvac_" + id];
      st["sensor.anyvac_" + id] = { ...o, attributes: { ...o.attributes, job_progress: jp } };
    }
    card.hass = { ...card.hass, states: st };
  });
  await page.waitForTimeout(300);
  const s = await q(page);
  expect(s.lanes[1].rows[0].name).toBe("Kitchen Running long · +6 min");
  expect(s.lanes[1].rows[1].name).toBe("Bathroom"); // only the room under way
  expect(s.lanes[1].rows[0].right).toBe("64 %");
  // The second line must not run into the progress bar under it (field 2026-12-21).
  const gap = await page.evaluate(() => {
    const root = (window as any).__card.shadowRoot;
    const row = root.querySelectorAll(".q-lane")[1].querySelector(".q-row--active");
    const text = row.querySelector(".q-reason").getBoundingClientRect();
    const bar = row.querySelector(".q-bar").getBoundingClientRect();
    return bar.top - text.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(1);
});

test("the view toggle switches to Now / Next / Done and is remembered", async ({ page }) => {
  await mount(page);
  await shadow(page, '.q-view[aria-label="By time"]').click();
  const s = await q(page);
  expect(s.secs.map((x) => x.title)).toEqual(["Now", "Done", "Next"]);
  expect(s.secs[2].rows[0]).toContain("Hall"); // blocked first
  expect(s.secs[2].rows.slice(1).map((r) => r.split(" ")[0])).toEqual(["Bathroom", "Kitchen", "Bathroom"]);
  const stored = await page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith("anyvac-card:queue-view:")));
  expect(stored).toBeTruthy();
});

test("config queue_view: time is the default", async ({ page }) => {
  await mount(page, { view: "time" });
  expect((await q(page)).secs.length).toBeGreaterThan(0);
});

test("row actions send edit_job: move, give to another robot, remove, retry", async ({ page }) => {
  await mount(page);
  const bath = shadow(page, ".q-lane").nth(1).locator(".q-row").nth(1);
  await bath.click();
  await expect(shadow(page, ".q-actions")).toHaveCount(1);
  await expect(shadow(page, '.q-act[aria-label="Move up"]')).toBeDisabled(); // first queued
  await shadow(page, '.q-act[title="Give it to S6"]').click();
  expect((await calls(page, "edit_job")).pop()).toEqual({ pin: { Bathroom: { dry: "vacuum.s6" } } });
  await shadow(page, ".q-lane").nth(2).locator(".q-row").nth(2).click();
  await shadow(page, '.q-act[aria-label="Move up"]').click();
  expect((await calls(page, "edit_job")).pop()).toEqual({ move: { room: "Bathroom", kind: "wet", index: 0 } });
  await shadow(page, ".q-lane").nth(2).locator(".q-row").nth(1).click();
  await shadow(page, '.q-act[aria-label="Remove from the queue"]').click();
  expect((await calls(page, "edit_job")).pop()).toEqual({ remove: ["Kitchen"], mode: "wet" });
  await shadow(page, ".q-retry").click();
  expect((await calls(page, "edit_job")).pop()).toEqual({ retry: ["Hall"], mode: "wet" });
});

test("a tap on a room during a job opens Add a room for it", async ({ page }) => {
  await mount(page);
  await page.evaluate(async () => {
    const c = (window as any).__card;
    const vac = c._config.vacuums[0];
    const room = c._roomsFor(vac).find((r: any) => r.key === "Bathroom");
    c._holdTimer = setTimeout(() => {}, 1000);
    c._onRoomPointerUp(room, vac, c._config.vacuums, false)();
    await c.updateComplete;
  });
  await expect(shadow(page, ".q-add")).toHaveCount(1);
  // Bathroom has both passes queued → nothing to add in Both; Dry is taken too.
  await expect(shadow(page, '.q-room:has-text("Bathroom")')).toBeDisabled();
  await shadow(page, '.q-add .dock-mode:has-text("Wet")').click();
  await shadow(page, '.q-room:has-text("Hall")').click(); // the blocked wet Hall may be added again
  await shadow(page, ".q-add-go").click();
  expect((await calls(page, "edit_job")).pop()).toEqual({ add: ["Hall"], mode: "wet" });
  const sel = await calls(page, "select_rooms");
  expect(sel.length).toBe(0);
});

test("portrait: the hero opens the queue as a sheet", async ({ page }) => {
  await mount(page, { width: 390, height: 844 });
  const opener = shadow(page, ".meta-hero--open, .rail-plan--open").first();
  await opener.click();
  await expect(shadow(page, ".q-sheet")).toHaveCount(1);
  await expect(shadow(page, ".q-sheet .q-lanes--sheet")).toHaveCount(1);
});

test("service point: Go is refused in the card while the robot has rooms, offered when it has none", async ({ page }) => {
  await mount(page, { points: true });
  await page.evaluate(async () => { const c = (window as any).__card; c._robotSheet = 1; await c.updateComplete; }); // S7 (no points)
  await expect(shadow(page, ".sp-row")).toHaveCount(0);
  await expect(shadow(page, ".sp-add")).toHaveCount(1);
  await page.evaluate(async () => { const c = (window as any).__card; c._robotSheet = 0; await c.updateComplete; }); // S6, done
  await expect(shadow(page, ".sp-row")).toHaveCount(1);
  await expect(shadow(page, ".sp-go")).toBeEnabled();
  await shadow(page, ".sp-go").click();
  expect((await calls(page, "go_to_service_point")).pop()).toEqual({ entity_id: "vacuum.s6", name: "Trash bin" });
});

test("service point: busy robot gets a disabled Go with the reason", async ({ page }) => {
  await mount(page, { points: true });
  await page.evaluate(async () => {
    const c = (window as any).__card;
    const st = c.hass.states["sensor.anyvac_s6"];
    st.attributes.job_progress = { ...st.attributes.job_progress, queues: { ...st.attributes.job_progress.queues,
      "vacuum.s6": { items: [{ id: "x", room: "Kitchen", rooms: ["Kitchen"], kind: "dry", state: "queued" }] } } };
    for (const id of ["s7", "s8"]) c.hass.states["sensor.anyvac_" + id].attributes.job_progress = st.attributes.job_progress;
    c.hass = { ...c.hass };
    c._robotSheet = 0;
    await c.updateComplete;
  });
  await expect(shadow(page, ".sp-go")).toBeDisabled();
  await expect(shadow(page, ".sp-why")).toHaveCount(1);
});

test("service point: placing one — map tap, name, Save sends set_service_point; rename keeps the point", async ({ page }) => {
  await mount(page, { points: true, job: false });
  await page.evaluate(async () => { const c = (window as any).__card; c._spStart(0, "Door"); await c.updateComplete; });
  await expect(shadow(page, ".sp-bar")).toHaveCount(1);
  await expect(shadow(page, ".sp-save")).toBeDisabled();
  await page.evaluate(async () => { const c = (window as any).__card; c._spSet = { ...c._spSet, point: { x: 12.5, y: 40 } }; await c.updateComplete; });
  await shadow(page, ".sp-save").click();
  expect((await calls(page, "set_service_point")).pop()).toEqual({ entity_id: "vacuum.s6", name: "Door", x_pct: 12.5, y_pct: 40 });
  await expect(shadow(page, ".sp-bar")).toHaveCount(0);
  await page.evaluate(async () => { const c = (window as any).__card; c._spStart(0, "Trash bin", "Trash bin", true); await c.updateComplete; });
  await shadow(page, ".sp-name-input").fill("Bin");
  await shadow(page, ".sp-save").click();
  expect((await calls(page, "set_service_point")).pop()).toEqual({ entity_id: "vacuum.s6", name: "Bin", from_name: "Trash bin" });
});

test("service points: hidden until the toolbar flag shows them; a tap on one offers to send the robot", async ({ page }) => {
  await mount(page, { points: true, job: false });
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* */ } });
  await expect(shadow(page, "g.avc-sp")).toHaveCount(0);
  const toggle = shadow(page, 'button[aria-label="Service points"]');
  await expect(toggle).toHaveCount(1);
  await toggle.click();
  await expect(shadow(page, "g.avc-sp")).toHaveCount(1);
  // A real tap reaches the flag (the room buttons are below it).
  const hit = await page.evaluate(() => {
    const r = (window as any).__card.shadowRoot as ShadowRoot;
    const g = r.querySelector("g.avc-sp--tap") as SVGGElement;
    const b = g.getBoundingClientRect();
    const el = r.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return !!el && g.contains(el) ? true : [el?.tagName, (el as any)?.className?.baseVal ?? (el as any)?.className, b.x, b.y, b.width];
  });
  expect(hit).toBe(true);
  await shadow(page, "g.avc-sp--tap").dispatchEvent("click");
  await expect(shadow(page, ".sp-bar")).toHaveCount(1);
  await shadow(page, ".sp-bar .sp-save").click();
  expect((await calls(page, "go_to_service_point")).pop()).toEqual({ entity_id: "vacuum.s6", name: "Trash bin" });
  await toggle.click();
  await expect(shadow(page, "g.avc-sp")).toHaveCount(0);
});

test("map entity: the integration's map_entity picks between two live maps", async ({ page }) => {
  await mount(page, { job: false });
  const got = await page.evaluate(() => {
    const c = (window as any).__card;
    const now = new Date().toISOString();
    const img = (id: string) => ({ entity_id: id, state: now, attributes: { entity_picture: "/api/image_proxy/" + id }, last_changed: now, last_updated: now });
    c.hass.states["image.s7_a"] = img("image.s7_a");
    c.hass.states["image.s7_b"] = img("image.s7_b");
    c.hass.entities = { "vacuum.s7": { device_id: "d7" }, "image.s7_a": { device_id: "d7" }, "image.s7_b": { device_id: "d7" } };
    const vac = c._config.vacuums[1];
    const before = c._mapEntityFor(vac);
    c.hass.states["sensor.anyvac_s7"].attributes.map_entity = "image.s7_b";
    return [before, c._mapEntityFor(vac)];
  });
  expect(got).toEqual([undefined, "image.s7_b"]);
});

test("service point flags stay upright whatever angle the vacuum's map is seated at", async ({ page }) => {
  await mount(page, { points: true, job: false });
  const angles = await page.evaluate(async () => {
    const c = (window as any).__card;
    c._spShow = true;
    const out: number[] = [];
    for (const rot of [0, 37, 90, 180, 251]) {
      c._effectiveSeat = () => ({ offset_x: 0, offset_y: 0, scale: 100, rotation: rot, scaleY: rot === 37 ? 130 : undefined });
      c.requestUpdate();
      await c.updateComplete;
      const path = c.shadowRoot.querySelector("g.avc-sp path") as SVGGraphicsElement;
      const m = path.getScreenCTM()!;
      // Upright: no rotation and no shear in the flag's own screen matrix.
      out.push(Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI) + 0, Math.round(Math.abs(m.a * m.c + m.b * m.d) * 1000) + 0);
    }
    return out;
  });
  expect(angles).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test("the finish time carries the backend's band (docs/54 B3)", async ({ page }) => {
  await mount(page);
  const set = async (extra: Record<string, unknown>) => {
    await page.evaluate((extra) => {
      const card = (window as any).__card;
      const st = { ...card.hass.states };
      const jp = { ...st["sensor.anyvac_s7"].attributes.job_progress, ...extra };
      for (const id of ["s6", "s7", "s8"]) {
        const o = st["sensor.anyvac_" + id];
        st["sensor.anyvac_" + id] = { ...o, attributes: { ...o.attributes, job_progress: jp } };
      }
      card.hass = { ...card.hass, states: st };
    }, extra);
    await page.waitForTimeout(300);
    return page.evaluate(() =>
      [...(window as any).__card.shadowRoot.querySelectorAll(".eta-band")].map((e: HTMLElement) => ({
        text: e.textContent!.trim(), learning: e.classList.contains("eta-band--learning"), title: e.title,
      })),
    );
  };
  const high = await set({ finish_band_min: 4, confidence: "high" });
  expect(high.length).toBeGreaterThan(0);
  expect(high.every((b) => b.text === "±4 min" && !b.learning)).toBe(true);
  expect(await set({ finish_band_min: 1, confidence: "high" })).toEqual([]);
  const low = await set({ finish_band_min: 9, confidence: "low" });
  expect(low.length).toBeGreaterThan(0);
  expect(low.every((b) => b.text === "±–" && b.learning && b.title.includes("learned"))).toBe(true);
});

test("a wait and a saved zone in the queue (docs/54 B6)", async ({ page }) => {
  await mount(page);
  const until = new Date(Date.now() + 12.5 * 60000).toISOString();
  await page.evaluate((until) => {
    const card = (window as any).__card;
    const st = { ...card.hass.states };
    const jp = JSON.parse(JSON.stringify(st["sensor.anyvac_s8"].attributes.job_progress));
    jp.open_wait = true;
    jp.queues["vacuum.s8"].items = [
      { id: "wt1", type: "wait", kind: "wait", room: null, rooms: [], state: "active", wait_min: 20, wait_until: until },
      { id: "wt2", type: "wait", kind: "wait", room: null, rooms: [], state: "queued",
        until: { entity_id: "input_boolean.dinner", state: "off" }, start_at: "2030-01-01T16:30:00Z" },
      { id: "z1", type: "zone", kind: "wet", room: null, rooms: [], state: "queued", zones: ["Sofa", "Rug"],
        start_at: "2030-01-01T16:40:00Z" },
    ];
    st["input_boolean.dinner"] = { entity_id: "input_boolean.dinner", state: "on", attributes: { friendly_name: "Dinner" } };
    for (const id of ["s6", "s7", "s8"]) {
      const o = st["sensor.anyvac_" + id];
      st["sensor.anyvac_" + id] = { ...o, attributes: { ...o.attributes, job_progress: jp } };
    }
    card.hass = { ...card.hass, states: st };
  }, until);
  await page.waitForTimeout(300);
  const s = await q(page);
  expect(s.lanes[2].rows.map((r) => r.name)).toEqual(["Wait · 20 min", "Wait for Dinner: off", "Zone: Sofa, Rug"]);
  expect(s.lanes[2].rows[0].right).toMatch(/^1[23] min left Continue$/);
  expect(await page.evaluate(() => (window as any).__card.shadowRoot.querySelector(".hero-title")?.textContent)).toContain("done not before");
  await shadow(page, ".q-continue").click();
  expect((await calls(page, "edit_job")).at(-1)).toEqual({ end_wait: ["wt1"] });
  await shadow(page, ".q-item--zone .q-row").click();
  await shadow(page, ".q-item--zone .q-act--err").click();
  expect((await calls(page, "edit_job")).at(-1)).toEqual({ remove_items: ["z1"] });
});

test("robot sheet during a job: zones join the queue, a wait goes before the next room (docs/54 B6)", async ({ page }) => {
  await mount(page);
  await page.evaluate(async () => {
    const card = (window as any).__card;
    const st = { ...card.hass.states };
    const o = st["sensor.anyvac_s7"];
    st["sensor.anyvac_s7"] = { ...o, attributes: { ...o.attributes,
      saved_zones: [{ name: "Sofa", room: "Kitchen", repeat: 1, x1: 0, y1: 0, x2: 900, y2: 900, px: null, home_px: null }] } };
    card.hass = { ...card.hass, states: st, services: { anyvac: { ...card.hass.services.anyvac, set_saved_zone: {}, clean_saved_zones: {} } } };
    card._openRobotSheet(1);
    await card.updateComplete;
  });
  await page.waitForTimeout(200);
  await shadow(page, ".zone-row .sp-go").click();
  expect((await calls(page, "edit_job")).at(-1)).toEqual({ zones: { vacuum: "vacuum.s7", names: ["Sofa"] } });
  expect(await calls(page, "clean_saved_zones")).toEqual([]);
  await shadow(page, ".wait-chip").nth(1).click();
  expect((await calls(page, "edit_job")).at(-1)).toEqual({ wait: { vacuum: "vacuum.s7", minutes: 30, index: 0 } });
});

test("room rules: a held room shows the hand, the queue names the rule (docs/54 B1)", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => {
    const card = (window as any).__card;
    const st = { ...card.hass.states };
    const rules = { Bathroom: [{ entity_id: "binary_sensor.bath_door", state: "off", action: "skip", resume: true, active: true }],
      Kitchen: [{ entity_id: "binary_sensor.kitchen_presence", state: "on", action: "stop", resume: true, active: false }] };
    const jp = JSON.parse(JSON.stringify(st["sensor.anyvac_s8"].attributes.job_progress));
    jp.queues["vacuum.s7"].items[1] = { ...jp.queues["vacuum.s7"].items[1], state: "blocked", reason: "rule" };
    st["binary_sensor.bath_door"] = { entity_id: "binary_sensor.bath_door", state: "off", attributes: { friendly_name: "Bath door" } };
    for (const id of ["s6", "s7", "s8"]) {
      const o = st["sensor.anyvac_" + id];
      st["sensor.anyvac_" + id] = { ...o, attributes: { ...o.attributes, room_rules: rules, job_progress: jp } };
    }
    card.hass = { ...card.hass, states: st };
  });
  await page.waitForTimeout(300);
  const labels = await page.evaluate(() => Array.from((window as any).__card.shadowRoot.querySelectorAll(".room-label"))
    .map((l: any) => ({ name: l.querySelector(".room-label-name")?.textContent, rule: !!l.querySelector(".room-label-rule"), title: l.title })));
  const bath = labels.find((l) => l.name === "Bathroom")!;
  expect(bath.rule).toBe(true);
  expect(bath.title).toContain("Skipped while Bath door is off");
  expect(labels.find((l) => l.name === "Kitchen")!.rule).toBe(false);
  const s = await q(page);
  expect(s.lanes[1].rows[1].name).toContain("held by a room rule");
});

test("docs/55 §8: a mop held by a failed dry pass waits in the queue with Retry", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => {
    const card = (window as any).__card;
    const states = JSON.parse(JSON.stringify(card.hass.states));
    for (const id of ["s6", "s7", "s8"]) {
      const jp = states["sensor.anyvac_" + id].attributes.job_progress;
      const w3 = jp.queues["vacuum.s8"].items.find((x: any) => x.id === "w3");
      w3.held = "dry_failed";
      w3.waits_for = [];
      w3.start_at = null;
      w3.finish_at = null;
    }
    card.hass = { ...card.hass, states };
  });
  await page.waitForTimeout(200);
  const s = await q(page);
  expect(s.lanes[2].rows[2].note).toContain("waits for the vacuuming");
  expect(s.lanes[2].rows[2].cls).not.toContain("q-row--blocked");
  await shadow(page, ".q-lane").nth(2).locator(".q-row").nth(2).locator(".q-retry").click();
  expect(await calls(page, "edit_job")).toEqual([{ retry: ["Bathroom"], mode: "wet" }]);
});

test("a mop held by the station says why and has no Retry (1.81.0)", async ({ page }) => {
  await mount(page);
  await page.evaluate(() => {
    const card = (window as any).__card;
    const states = JSON.parse(JSON.stringify(card.hass.states));
    for (const id of ["s6", "s7", "s8"]) {
      const jp = states["sensor.anyvac_" + id].attributes.job_progress;
      const w3 = jp.queues["vacuum.s8"].items.find((x: any) => x.id === "w3");
      w3.held = "station";
      w3.held_reason = "clean_water_empty";
      w3.waits_for = [];
      w3.start_at = null;
      w3.finish_at = null;
    }
    card.hass = { ...card.hass, states };
  });
  await page.waitForTimeout(200);
  const s = await q(page);
  expect(s.lanes[2].rows[2].note).toContain("the clean water tank is empty");
  expect(s.lanes[2].rows[2].cls).not.toContain("q-row--blocked");
  expect(await shadow(page, ".q-lane").nth(2).locator(".q-row").nth(2).locator(".q-retry").count()).toBe(0);
});


test("camera obstacles: shown by default, a tap names one, the toolbar hides them (1.83.0)", async ({ page }) => {
  await mount(page, { obs: true, job: false });
  await expect(shadow(page, "g.avc-obs")).toHaveCount(2);
  // A real tap reaches the mark (above the room buttons, like the flags).
  const hit = await page.evaluate(() => {
    const r = (window as any).__card.shadowRoot as ShadowRoot;
    const g = r.querySelector("g.avc-obs") as SVGGElement;
    const b = g.getBoundingClientRect();
    const el = r.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return !!el && g.contains(el) ? true : [el?.tagName, (el as any)?.className?.baseVal ?? (el as any)?.className, b.x, b.y, b.width, getComputedStyle(g).pointerEvents];
  });
  expect(hit).toBe(true);
  await shadow(page, "g.avc-obs").first().dispatchEvent("click");
  await expect(shadow(page, "g.avc-obs-tip")).toHaveCount(1);
  expect(await shadow(page, "g.avc-obs-tip text").textContent()).toBe("Shoes");
  await shadow(page, "g.avc-obs").nth(1).dispatchEvent("click");
  expect(await shadow(page, "g.avc-obs-tip text").textContent()).toBe("Obstacle");
  const toggle = shadow(page, 'button[aria-label="Obstacles"]');
  await expect(toggle).toHaveCount(1);
  await toggle.click();
  await expect(shadow(page, "g.avc-obs")).toHaveCount(0);
  const stored = await page.evaluate(() => localStorage.getItem(
    Object.keys(localStorage).find((k) => k.includes("obs-show")) ?? ""));
  expect(stored).toBe("0");
});

test("no obstacles, no obstacle button", async ({ page }) => {
  await mount(page, { job: false });
  await expect(shadow(page, 'button[aria-label="Obstacles"]')).toHaveCount(0);
  await expect(shadow(page, "g.avc-obs")).toHaveCount(0);
});
