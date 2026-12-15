import { test, expect, type Page } from "@playwright/test";

/**
 * docs/54 A2.1 — `anyvac.live_view` heartbeat (card 1.70.0).
 *
 * What would regress silently:
 *  - a heartbeat from a hidden tab (cloud traffic nobody watches);
 *  - a call on every re-render instead of once a minute;
 *  - a call to an integration that has no such service (older backend);
 *  - hidden-on-the-map vacuums still listed.
 */

async function mount(page: Page, withService: boolean): Promise<void> {
  await page.setViewportSize({ width: 1270, height: 714 });
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async () => { await customElements.whenDefined("anyvac-card"); });
  await page.evaluate((withService) => {
    const w = window as any;
    w.__calls = [];
    const card = document.createElement("anyvac-card") as any;
    card.setConfig({
      type: "custom:anyvac-card", theme: "dark", map_mode: "merged",
      vacuums: [
        { entity: "vacuum.a", name: "S6", integration_entity: "sensor.anyvac_a", clean_action: { type: "native" } },
        { entity: "vacuum.b", name: "S7", integration_entity: "sensor.anyvac_b", clean_action: { type: "native" } },
        { entity: "vacuum.c", name: "Other", clean_action: { type: "native" } },
      ],
    });
    const now = new Date().toISOString();
    const vac = (id: string) => ({ entity_id: id, state: "cleaning", attributes: {}, last_changed: now, last_updated: now });
    const sensor = (id: string) => ({ entity_id: id, state: "0", last_changed: now, last_updated: now,
      attributes: { schema_version: 3, path_points: 0, job_progress: { active: false } } });
    card.hass = {
      states: {
        "vacuum.a": vac("vacuum.a"), "vacuum.b": vac("vacuum.b"), "vacuum.c": vac("vacuum.c"),
        "sensor.anyvac_a": sensor("sensor.anyvac_a"), "sensor.anyvac_b": sensor("sensor.anyvac_b"),
      },
      services: withService ? { anyvac: { live_view: {} } } : { anyvac: {} },
      localize: (k: string) => k, language: "en",
      callService: async (d: string, s: string, data: unknown) => { w.__calls.push([d, s, data]); },
      callWS: async () => ({}),
    };
    w.__mockHa.cardWrap.style.width = "1270px";
    w.__mockHa.cardWrap.style.height = "714px";
    w.__mockHa.cardWrap.appendChild(card);
    w.__card = card;
  }, withService);
  await page.waitForTimeout(300);
}

const liveViews = (page: Page) =>
  page.evaluate(() => (window as any).__calls.filter((c: unknown[]) => c[1] === "live_view"));

const setVisibility = (page: Page, state: "visible" | "hidden") =>
  page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

test("announces the shown integration vacuums once, not on every render", async ({ page }) => {
  await mount(page, true);
  let calls = await liveViews(page);
  expect(calls.length).toBe(1);
  expect(calls[0][2]).toEqual({ vacuums: ["vacuum.a", "vacuum.b"] }); // vacuum.c: no integration
  await page.evaluate(() => { const c = (window as any).__card; c.hass = { ...c.hass }; });
  await page.waitForTimeout(200);
  calls = await liveViews(page);
  expect(calls.length).toBe(1); // a re-render is not a heartbeat
});

test("a hidden tab sends nothing; becoming visible sends at once", async ({ page }) => {
  await mount(page, true);
  await setVisibility(page, "hidden");
  await page.evaluate(() => (window as any).__card._sendLiveView(true));
  expect((await liveViews(page)).length).toBe(1); // only the one from mounting
  await setVisibility(page, "visible");
  await page.waitForTimeout(100);
  expect((await liveViews(page)).length).toBe(2);
});

test("hidden-on-the-map vacuums are left out", async ({ page }) => {
  await mount(page, true);
  await page.evaluate(() => {
    const c = (window as any).__card;
    c._shownSet = new Set([1]);
    c._sendLiveView(true);
  });
  const calls = await liveViews(page);
  expect(calls[calls.length - 1][2]).toEqual({ vacuums: ["vacuum.b"] });
});

test("an integration without the service is not called", async ({ page }) => {
  await mount(page, false);
  expect((await liveViews(page)).length).toBe(0);
});
