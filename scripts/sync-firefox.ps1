# Copia o código compartilhado (src e icons) para a pasta firefox.
# Rode depois de qualquer mudança em src/ para manter as duas versões iguais.
# O único arquivo próprio do Firefox é firefox/manifest.json.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root 'firefox'

foreach ($dir in 'src', 'icons') {
    $dest = Join-Path $target $dir
    if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
    Copy-Item -Recurse (Join-Path $root $dir) $dest
}

Write-Host "Pasta firefox atualizada."
