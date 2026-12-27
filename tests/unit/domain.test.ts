import { test, expect } from "vitest";
import {
  selection,
  eligible,
  transitions,
  sum,
  fingerprint,
} from "../../packages/shared/domain";
test("strict decision boundary", () => {
  expect(eligible(new Date(1), new Date(1))).toBe(false);
  expect(eligible(new Date(0), new Date(1))).toBe(true);
});
test("selection", () => {
  const a = crypto.randomUUID(),
    b = crypto.randomUUID(),
    parse = (...seats: string[]) => selection.parse({ event: a, seats });
  expect(() => parse(a, a)).toThrow();
  expect(fingerprint(parse(a, b))).toEqual(fingerprint(parse(b, a)));
  expect(sum([{ price: 100 }, { price: 50 }])).toEqual(150);
  expect(transitions.DRAFT).not.toContain("SALES_OPEN");
});
