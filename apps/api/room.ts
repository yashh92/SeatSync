import { db, redis } from "../../packages/shared/db";
import { randomUUID } from "node:crypto";
const script = `
local q,a,t,rate=unpack(KEYS)
local uid,action,token=ARGV[1],ARGV[2],ARGV[3]
local now=redis.call('TIME')
local ms=now[1]*1000+math.floor(now[2]/1000)
redis.call('ZREMRANGEBYSCORE',a,0,ms)
redis.call('ZREMRANGEBYSCORE',q,0,ms-600000)
if action=='leave' then redis.call('ZREM',q,uid) redis.call('ZREM',a,uid) redis.call('DEL',t) return {0,0,''} end
local expiry=redis.call('ZSCORE',a,uid)
if expiry then return {0,tonumber(expiry),redis.call('GET',t) or ''} end
if action=='join' then redis.call('ZADD',q,'NX',ms,uid) redis.call('EXPIRE',q,610) end
local rank=redis.call('ZRANK',q,uid)
if rank==0 and redis.call('ZCARD',a)<tonumber(ARGV[4]) and tonumber(redis.call('GET',rate) or 0)<tonumber(ARGV[5]) then
if redis.call('INCR',rate)==1 then redis.call('EXPIRE',rate,1) end
redis.call('ZREM',q,uid)
redis.call('ZADD',a,ms+90000,uid)
redis.call('EXPIRE',a,100)
redis.call('SET',t,token,'PX',90000)
return {0,ms+90000,token}
end
return {rank and rank+1 or -1,0,''}`;
export async function room(event: string, uid: string, action: string) {
  const e = await db.events.findFirstOrThrow({
    where: { id: event, state: "SALES_OPEN" },
  });
  const [position, expires, token] = (await redis.eval(
    script,
    4,
    "q:" + event,
    "a:" + event,
    "token:" + event + uid,
    "rate:" + event,
    uid,
    action,
    randomUUID(),
    e.room,
    e.rate,
  )) as [number, number, string];
  return { position, expires, token };
}
export async function admission(event: string, uid: string, token?: string) {
  if (!token) return 0;
  const key = "token:" + event + uid;
  return Number(
    await redis.eval(
      "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('pexpiretime',KEYS[1]) end return 0",
      1,
      key,
      token,
    ),
  );
}
