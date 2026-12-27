alter table bookings add unique(id,paid);
alter table tickets add unique(res,seat);
