import { expect, test } from "vitest";
import { spec } from "../../apps/api/spec";
import { metadata } from "../../packages/shared/catalog";
import { eligible } from "../../packages/shared/domain";
test("critical contract is authenticated and requires idempotency", () => {
  for (const path of [
    "/reservations",
    "/reservations/{id}/confirm",
    "/reservations/{id}/cancel",
  ]) {
    expect(spec.paths[path].post).toMatchObject({
      security: [{ session: [] }],
      parameters: expect.arrayContaining([
        expect.objectContaining({ name: "Idempotency-Key", required: true }),
      ]),
    });
  }
});
test("limits and exact timestamp decisions", () => {
  expect(metadata.shape.cap.safeParse(0).success).toBe(false);
  expect(metadata.shape.duration.safeParse(3601).success).toBe(false);
  expect(metadata.shape.room.safeParse(-1).success).toBe(false);
  expect(eligible(new Date(1001), new Date(1000))).toBe(false);
});
