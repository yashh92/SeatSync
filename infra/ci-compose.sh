#!/usr/bin/env bash
# Runs only in a disposable checkout. Preserve any existing project or profile.
set -euo pipefail
export COMPOSE_PROJECT_NAME=seatsync-ci
if [[ -e .env || -L .env ]] || [[ -n $(docker ps -aq --filter label=com.docker.compose.project=seatsync-ci) ]] || [[ -n $(docker volume ls -q --filter label=com.docker.compose.project=seatsync-ci) ]]; then
  echo "Use a fresh checkout and isolated Docker engine." >&2
  exit 2
fi
umask 077
printf 'NODE_ENV=development\nORIGIN=http://localhost:5173\nPOSTGRES_PASSWORD=%s\nADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > .env
cleanup(){
  docker compose down --volumes --timeout 20
  rm -f -- .env
}
trap cleanup EXIT
docker compose config -q
docker compose up --build -d --scale api=2 --scale worker=2 --wait --wait-timeout 150
docker compose exec -T api npm run seed
node tests/compose.mjs
docker compose exec -T api npm run verify
docker compose ps
