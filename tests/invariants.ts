import { db } from "../packages/shared/db";
export async function check() {
  const violations =
    await db.$queryRaw`with snapshot as(select clock_timestamp() as ts)
select distinct h.id from holds h cross join snapshot left join bookings b on h.id=b.id left join payments p on h.id=p.res
where (h.state='CONFIRMED')<>(b.id is not null)
or (h.state='PAYMENT_FAILED')<>coalesce(not p.success,false)
or p.amount<>h.total
or h.qty<>(select count(*) from items where res=h.id)
or h.total<>(select sum(price) from items where res=h.id)
or (h.state='CONFIRMED' and h.qty<>(select count(*) from tickets where res=h.id))
or ((h.state='CONFIRMED' or h.state='ACTIVE' and h.expires>ts) and exists(select from items i join seats s on i.seat=s.id where i.res=h.id and s.owner is distinct from h.id))
union select s.id from seats s join holds h on s.owner=h.id where h.state not in ('CONFIRMED','ACTIVE') or not exists(select from items where res=h.id and seat=s.id)
union select h.uid from holds h join events e on e.id=h.event where h.state='CONFIRMED' or h.state='ACTIVE' and h.expires>statement_timestamp() group by h.uid,e.id having sum(h.qty)>max(e.cap)`;
  if ((violations as unknown[]).length) throw Error(JSON.stringify(violations));
}
