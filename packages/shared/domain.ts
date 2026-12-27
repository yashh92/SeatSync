import { z } from "zod";
export const selection = z
  .object({
    event: z.string().uuid(),
    seats: z
      .array(z.string().uuid())
      .min(1)
      .max(12)
      .refine((a) => new Set(a).size === a.length)
      .transform((a) => a.sort()),
  })
  .strict();
export const transitions: Record<string, string[]> = {
  DRAFT: ["PUBLISHED", "CANCELLED"],
  PUBLISHED: ["SALES_OPEN", "CANCELLED"],
  SALES_OPEN: ["SALES_CLOSED", "CANCELLED"],
  SALES_CLOSED: ["SALES_OPEN", "COMPLETED", "CANCELLED"],
};
export const eligible = (now: Date, end: Date) => now < end;
export const sum = (items: { price: number }[]) =>
  items.reduce((n, s) => n + s.price, 0);
export const fingerprint = (data: unknown) => JSON.stringify(data);
