param([Parameter(Mandatory)][string]$Work,[Parameter(Mandatory)][string]$PgBin,[Parameter(Mandatory)][string]$RedisExe)
$ErrorActionPreference="Stop"
$env:RESULTS=$Work
$env:TEMP=$Work
$env:TMP=$Work
$env:PGDATA=Join-Path $Work 'verification-cluster'
$env:PGHOST='127.0.0.1'
$env:PGPORT='55472'
$env:PGUSER='fixture'
$env:PGDATABASE='verification_test'
$env:NODE_ENV='test'
$env:ORIGIN='http://localhost:5218'
$env:PORT='3298'
$env:REDIS_URL='redis://127.0.0.1:56472'
$env:PLAYWRIGHT_BROWSERS_PATH=Join-Path $Work 'browsers'
New-Item -ItemType Directory -Force $Work | Out-Null
$pass=Join-Path $Work 'fixture.secret'
if(!(Test-Path $pass)){[guid]::NewGuid().ToString('N') | Set-Content -Encoding ascii $pass}
$env:PGPASSWORD=(Get-Content $pass -Raw).Trim()
$env:ADMIN_PASSWORD="admin-$env:PGPASSWORD"
$env:DATABASE_URL="postgresql://fixture:$env:PGPASSWORD@127.0.0.1:55472/verification_test?connection_limit=10&pool_timeout=5"
$env:PG_BIN=$PgBin
$env:REDIS_EXE=$RedisExe
if(!(Test-Path "$env:PGDATA\PG_VERSION")){
& "$PgBin\initdb.exe" -U fixture -A scram-sha-256 --pwfile=$pass -D $env:PGDATA -E UTF8 --locale=C
if($LASTEXITCODE){throw 'initdb failed'}
}
if(!(Test-Path "$env:PGDATA\postmaster.pid")){
& "$PgBin\pg_ctl.exe" start -w -D $env:PGDATA -l "$Work\postgres.log" -o "-p 55472 -h 127.0.0.1 -c shared_buffers=32MB"
if($LASTEXITCODE){throw 'postgres failed'}
}
if(!(Get-NetTCPConnection -State Listen -LocalPort 56472 -ErrorAction SilentlyContinue)){
Start-Process -WindowStyle Hidden -FilePath $RedisExe -WorkingDirectory $Work -ArgumentList '--bind 127.0.0.1 --port 56472 --dbfilename fixture.rdb'
}
if(!(& "$PgBin\psql.exe" -d postgres -Atc "select 1 from pg_database where datname='verification_test'")){
& "$PgBin\createdb.exe" verification_test
if($LASTEXITCODE){throw 'createdb failed'}
}
