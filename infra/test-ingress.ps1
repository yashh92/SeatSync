param([Parameter(Mandatory)][string]$Nginx)
$ErrorActionPreference='Stop'
if($env:NODE_ENV -ne 'test' -or $env:PGDATABASE -ne 'verification_test'){throw 'Use test-profile.ps1 first'}
$env:HTTPS_ORIGIN='https://127.0.0.1:34568'
$env:TLS_DIR=$env:RESULTS
& "$env:RESULTS\compose.exe" -f docker-compose.yml -f compose.tls.yml config -q
if($LASTEXITCODE){throw 'Invalid compose'}
$dir=Split-Path $Nginx
$root=$env:RESULTS.Replace('\','/')
$conf=(Get-Content infra/tls.conf -Raw).Replace('listen 8443','listen 127.0.0.1:34568').Replace('/run/tls',$root).Replace('api:3000','127.0.0.1:34569').Replace('resolver 127.0.0.11 valid=10s;','')
"events {} http { $conf }" | Set-Content "$dir\conf\test.conf" -Encoding ascii
$env:ORIGIN=$env:HTTPS_ORIGIN
$env:NODE_ENV='production'
$env:PORT=34569
$env:PROXY_HOPS=1
$env:REDIS_URL='redis://127.0.0.1:56472/8'
$env:NODE_EXTRA_CA_CERTS="$env:RESULTS\fullchain.pem"
$proc=Start-Process -WindowStyle Hidden -PassThru -FilePath node.exe -ArgumentList '--import tsx apps/api/main.ts' -RedirectStandardOutput "$env:RESULTS\tls-api.log"
$ng=Start-Process -WindowStyle Hidden -PassThru -FilePath $Nginx -WorkingDirectory $dir -ArgumentList '-c conf/test.conf'
try{
Start-Sleep 4
node tests/ingress.mjs
if($LASTEXITCODE){throw 'TLS test failed'}
}finally{
Start-Process -FilePath $Nginx -WindowStyle Hidden -WorkingDirectory $dir -ArgumentList '-c conf/test.conf -s quit' -Wait
if(!$proc.HasExited){Stop-Process -InputObject $proc}
}
