$ErrorActionPreference='Stop'
if($env:NODE_ENV -ne 'test' -or $env:PGDATABASE -ne 'verification_test' -or $env:PGPORT -ne '55472' -or $env:PGHOST -ne '127.0.0.1'){throw 'Use test-profile.ps1 first'}
$original=$env:DATABASE_URL
$restore="restore_"+[guid]::NewGuid().ToString('N').Substring(0,10)+"_test"
$archive=Join-Path $env:RESULTS "$restore.dump"
function Invoke-FixtureCommand([string]$program,[string[]]$options){
& (Join-Path $env:PG_BIN "$program.exe") @options
if($LASTEXITCODE){throw "$program failed"}
}
Invoke-FixtureCommand pg_dump @('--format=custom','--file',$archive,'verification_test')
Get-FileHash -LiteralPath $archive
Invoke-FixtureCommand pg_restore @('--list',$archive) | Out-Null
Invoke-FixtureCommand createdb @($restore)
Invoke-FixtureCommand pg_restore @('--exit-on-error','--no-owner','--dbname',$restore,$archive)
$compare="select count(*), coalesce(md5(string_agg(row_to_json(x)::text,'' order by x.id)), '') from bookings x"
$before=Invoke-FixtureCommand psql @('-At','-d','verification_test','-c',$compare)
$after=Invoke-FixtureCommand psql @('-At','-d',$restore,'-c',$compare)
if(!$after -or $before -ne $after){throw 'Booking comparison failed. Quiesce writers before comparing.'}
try{
$env:DATABASE_URL=$original.Replace('/verification_test',"/$restore")
node node_modules/prisma/build/index.js migrate deploy
if($LASTEXITCODE){throw 'migration failed'}
node --import tsx tests/check.ts
if($LASTEXITCODE){throw 'invariants failed'}
node --import tsx tests/restore.ts
if($LASTEXITCODE){throw 'smoke test failed'}
Write-Output "Verified $restore with booking digest $after"
}finally{$env:DATABASE_URL=$original}
