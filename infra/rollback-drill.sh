#!/usr/bin/env bash
# Run from the disposable 'stack' checkout after the separate seatsync-ci build.
set -euo pipefail
[[ "$(basename "$PWD")" == stack && -e .env ]] || exit 2
base=(docker compose -p stack -f docker-compose.yml)
[[ "$("${base[@]}" ps -q db | wc -l)" == 1 ]] || exit 2
digest(){
  "${base[@]}" exec -T db psql -U seat -d seat -Atqc "select count(*),md5(string_agg(id,',' order by id)) from bookings"
}
before=$(digest)
[[ "$before" != "0|" ]]
overlay=$(mktemp --suffix=.yml)
trap 'rm -f -- "$overlay"' EXIT
echo 'services:' > "$overlay"
for name in api worker web;do
  old=$(docker image inspect "stack-$name" -f '{{.Id}}')
  next=$(docker image inspect "seatsync-ci-$name" -f '{{.Id}}')
  [[ "$old" != "$next" ]]
  echo "  $name: { image: seatsync-ci-$name }" >> "$overlay"
done
check(){
  local prefix=$1
  for name in api worker web;do
    expected=$(docker image inspect "$prefix-$name" -f '{{.Id}}')
    replicas=2
    if [[ $name == web ]]; then replicas=1; fi
    ids=$("${base[@]}" ps -q "$name")
    [[ "$(wc -w <<< "$ids")" == "$replicas" ]]
    for id in $ids;do
      [[ "$(docker inspect "$id" -f '{{.Image}}')" == "$expected" ]]
    done
  done
  curl --retry 6 --retry-delay 2 --retry-connrefused -fsS http://localhost:5173/ready | grep -q '"ready":true'
  curl -fsS http://localhost:5173/api/v1/events | grep -q 'Afterglow Live'
  [[ "$(digest)" == "$before" ]]
  "${base[@]}" exec -T api npm run verify
  echo "PASS $prefix images, two APIs, two workers, HTTP gateway and persisted bookings"
}
args=(up -d --no-deps --no-build --pull never --scale api=2 --scale worker=2 --wait --wait-timeout 100 api worker web)
"${base[@]}" -f "$overlay" "${args[@]}"
check seatsync-ci
"${base[@]}" "${args[@]}"
check stack
