import { db, env, redis } from "../packages/shared/db";
import { venue, create, show } from "../packages/shared/catalog";
import { hash } from "bcryptjs";
if (
  env.NODE_ENV === "production" ||
  !process.env.ADMIN_PASSWORD ||
  process.env.ADMIN_PASSWORD.length < 12
)
  throw Error("Local seed requires ADMIN_PASSWORD of 12+ characters");
const password = await hash(process.env.ADMIN_PASSWORD, 12);
await db.$transaction(async (t) => {
  await t.users.upsert({
    where: { email: "admin@example.test" },
    create: { email: "admin@example.test", password, admin: true },
    update: {},
  });
  if (await t.events.count()) return;
  const v = await venue(t, {
    name: "Meridian Hall",
    sections: [
      { name: "VIP", count: 20 },
      { name: "Premium", count: 40 },
      { name: "Standard", count: 60 },
    ],
  });
  for (const [i, category] of [
    "Concerts",
    "Theatre",
    "Comedy",
    "Sports",
    "Cinema",
    "University",
  ].entries()) {
    const starts = Date.now() + (10 + i * 3) * 86400000;
    const e = await create(
      t,
      show.parse({
        venue: v.id,
        category,
        name: [
          "Afterglow Live",
          "A Winter Tale",
          "Late Checkout",
          "City Finals",
          "Orbit 35mm",
          "Campus Sessions",
        ][i],
        description: [
          "An evening of live synths and atmospheric percussion.",
          "A new production in three acts.",
          "Five comics. One very long night.",
          "Catch the final match of the season.",
          "A special screening followed by a director Q&A.",
          "Student bands from across the city.",
        ][i],
        starts,
        opens: Date.now() - 60000,
        closes: starts - 60000,
        price: 2500 + i * 500,
      }),
    );
    await t.events.update({
      where: { id: e.id },
      data: { state: "SALES_OPEN" },
    });
    await t.seats.updateMany({
      where: {
        event: e.id,
        physical_seats_physical_venueTophysical: { label: { startsWith: "A" } },
      },
      data: { price: 8000 },
    });
  }
});
redis.disconnect();
await db.$disconnect();
