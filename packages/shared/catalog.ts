import type { Tx } from "./db";
import { z } from "zod";
export const title = z.string().trim().min(1).max(100);
export const layout = z.object({
  name: title,
  sections: z
    .array(z.object({ name: title, count: z.number().int().min(1).max(500) }))
    .min(1)
    .max(10),
});
export const metadata = z.object({
  name: title,
  category: title,
  poster: z.string().max(500).default(""),
  description: z.string().max(1500),
  starts: z.coerce.date(),
  opens: z.coerce.date(),
  closes: z.coerce.date(),
  duration: z.number().int().min(1).max(3600).default(300),
  cap: z.number().int().min(1).max(100).default(6),
  room: z.number().int().min(0).max(5000).default(0),
  rate: z.number().int().min(1).max(500).default(2),
});
export const price = z.number().int().min(0).max(10000000);
export const show = metadata.extend({ venue: z.string().uuid(), price });
export async function venue(t: Tx, data: z.infer<typeof layout>) {
  const v = await t.venues.create({ data: { name: data.name } });
  for (const [i, s] of data.sections.entries()) {
    const section = await t.sections.create({
      data: { venue: v.id, name: s.name },
    });
    await t.physical.createMany({
      data: Array.from({ length: s.count }, (_, j) => ({
        venue: v.id,
        section: section.id,
        label: String.fromCharCode(65 + i) + String(j + 1).padStart(3, "0"),
      })),
    });
  }
  return v;
}
export async function create(t: Tx, { price, ...data }: z.infer<typeof show>) {
  const e = await t.events.create({ data });
  await t.$executeRaw`insert into seats(venue,event,physical,price) select venue,${e.id},id,${price} from physical where venue=${e.venue}`;
  return e;
}
