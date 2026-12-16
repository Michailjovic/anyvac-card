import { test, expect } from "@playwright/test";

/**
 * Card 1.79.0 — "+ Add card" offers only the vacuums AnyVac manages when the
 * integration is installed (a vacuum set to "Not managed by AnyVac" has no
 * AnyVac entity on its device). Without the integration every vacuum, Matter
 * duplicates still left out.
 */

async function stub(page: import("@playwright/test").Page, entities: Record<string, unknown>) {
  await page.goto("/tests/harness/mock-ha.html");
  await page.waitForFunction(() => (window as any).__mockHaReady === true);
  await page.evaluate(async () => { await customElements.whenDefined("anyvac-card"); });
  return page.evaluate((entities) => {
    const states: Record<string, unknown> = {};
    for (const id of ["vacuum.s6", "vacuum.s7_bunker", "vacuum.s8", "vacuum.s8_matter"]) {
      states[id] = { entity_id: id, state: "docked", attributes: { friendly_name: id.slice(7) } };
    }
    const cls = customElements.get("anyvac-card") as any;
    return cls.getStubConfig({ states, entities }).vacuums.map((v: any) => v.entity);
  }, entities);
}

const VACS = {
  "vacuum.s6": { platform: "roborock", device_id: "d6" },
  "vacuum.s7_bunker": { platform: "roborock", device_id: "d7" },
  "vacuum.s8": { platform: "roborock", device_id: "d8" },
  "vacuum.s8_matter": { platform: "matter", device_id: "m8" },
};

test("with AnyVac: the ignored vacuum is not offered", async ({ page }) => {
  const ids = await stub(page, {
    ...VACS,
    "sensor.s6_anyvac_map": { platform: "anyvac", device_id: "d6" },
    "sensor.s8_anyvac_map": { platform: "anyvac", device_id: "d8" },
    "sensor.room_kitchen_dry": { platform: "anyvac" },
  });
  expect(ids).toEqual(["vacuum.s6", "vacuum.s8"]);
});

test("without AnyVac: every non-Matter vacuum", async ({ page }) => {
  expect(await stub(page, VACS)).toEqual(["vacuum.s6", "vacuum.s7_bunker", "vacuum.s8"]);
});
