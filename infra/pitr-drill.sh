#!/usr/bin/env bash
# Use only on a disposable Linux Docker host with synthetic test data.
set -euo pipefail
source_db=${1:?Supply the synthetic CI PostgreSQL container name}
[[ "$source_db" == ci-pg ]] || exit 2
tag="seatsync-drill-$(openssl rand -hex 6)"
vol="$tag-wal"
primary="$tag-primary"
replay="$tag-replay"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker volume create "$vol" >/dev/null
cleanup(){
  docker rm -fv "$primary" "$replay" >/dev/null 2>&1 || true
  docker volume rm "$vol" >/dev/null
}
trap cleanup EXIT
sql(){
  local name=$1; shift
  docker exec "$name" psql -XAtq -U seat -d seat_test -v ON_ERROR_STOP=1 -c "$*"
}
ready(){
  for _ in $(seq 1 90); do
    if docker exec "$1" pg_isready -q -U seat -d seat_test -h 127.0.0.1 && [[ "$(sql "$1" 'select pg_is_in_recovery()')" == f ]];then return;fi
    sleep 1
  done
  docker logs --tail 20 "$1" >&2
  exit 1
}
docker run -d --name "$primary" -e POSTGRES_PASSWORD -e POSTGRES_USER=seat -e POSTGRES_DB=seat_test -v "$vol:/drill" postgres:17 -c archive_mode=on -c "archive_command=test ! -f /drill/wal/%f && cp %p /drill/wal/%f" >/dev/null
docker exec "$primary" sh -ec 'mkdir /drill/wal; chown postgres:postgres /drill /drill/wal'
ready "$primary"
docker exec "$source_db" pg_dump -U seat -d seat_test -Fc | docker exec -i "$primary" pg_restore --exit-on-error --no-owner -U seat -d seat_test
digest="select count(*),md5(string_agg(id,',' order by id)) from bookings"
before=$(sql "$primary" "$digest")
[[ "$before" != "0|" ]]
# Interrupt an isolated transaction while its new table is uncommitted.
docker exec -e PGAPPNAME=drill_only "$primary" psql -U seat -d seat_test -c 'BEGIN; CREATE TABLE uncommitted_probe(id int); SELECT pg_sleep(40); COMMIT;' >/dev/null 2>&1 &
client=$!
for _ in $(seq 1 40);do
  [[ "$(sql "$primary" "select count(*) from pg_stat_activity where application_name='drill_only' and wait_event='PgSleep'")" == 1 ]] && break
  sleep .2
done
[[ "$(sql "$primary" "select pg_terminate_backend(pid) from pg_stat_activity where application_name='drill_only' and wait_event='PgSleep'")" == t ]]
if wait "$client";then exit 1;fi
[[ "$(sql "$primary" "select to_regclass('uncommitted_probe') is null")" == t ]]
echo 'PASS interrupted transactional DDL rolled back'
docker exec -u postgres "$primary" pg_basebackup -U seat -D /drill/base -X stream -c fast
docker exec -u postgres "$primary" pg_verifybackup /drill/base
sql "$primary" "create table recovery_probe(id int primary key); insert into recovery_probe values (1)"
sql "$primary" "select pg_create_restore_point('seatsync_marker')"
sql "$primary" "insert into recovery_probe values(2)"
segment=$(sql "$primary" "select pg_walfile_name(pg_current_wal_lsn())")
sql "$primary" 'select pg_switch_wal()'
for _ in $(seq 1 60);do
  docker exec "$primary" test -s "/drill/wal/$segment" && break
  sleep 1
done
docker exec "$primary" test -s "/drill/wal/$segment"
docker exec -u postgres "$primary" touch /drill/base/recovery.signal
docker stop "$primary" >/dev/null
start=$SECONDS
docker run -d --name "$replay" -e PGDATA=/drill/base -v "$vol:/drill" postgres:17 -c "restore_command=cp /drill/wal/%f %p" -c "recovery_target_name=seatsync_marker" -c recovery_target_action=promote >/dev/null
ready "$replay"
[[ "$(sql "$replay" 'select string_agg(id::text, chr(44) order by id) from recovery_probe')" == 1 ]]
[[ "$(sql "$replay" "$digest")" == "$before" ]]
echo "PASS PostgreSQL point-in-time recovery, marker retained, later write excluded, booking digest matched, replay readiness $((SECONDS-start))s"
