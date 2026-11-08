param([string]$TflexRoot='D:\Program Files\T-FLEX CAD')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$backup=Join-Path $root ('backups\legacy-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup -Force | Out-Null
$legacy='76E1DCB8-4336-4B3A-B775-FD4E67F54A21'
$files=@((Join-Path $TflexRoot 'Program\Applications.ini'),(Join-Path $TflexRoot 'API\TflexCodexBridge\TflexCodexBridge.tfa'))
$manifest=@()
foreach($file in $files){
 if(-not(Test-Path -LiteralPath $file)){continue}
 $dest=Join-Path $backup ([guid]::NewGuid().ToString()+'.bak')
 Copy-Item -LiteralPath $file -Destination $dest
 $manifest+=@{target=$file;backup=$dest}
 $body=[System.IO.File]::ReadAllText($file,[System.Text.Encoding]::Default)
 $pattern='(?ims)(^\['+[regex]::Escape($legacy)+'\]\r?\n)(.*?)(?=^\[|\z)'
 $body=[regex]::Replace($body,$pattern,[System.Text.RegularExpressions.MatchEvaluator]{param($match)
  $section=$match.Groups[2].Value
  if($section -match '(?im)^autostart\s*='){$section=[regex]::Replace($section,'(?im)^autostart\s*=.*$','AutoStart=0')}
  else{$section+="`r`nAutoStart=0`r`n"}
  return $match.Groups[1].Value+$section
 })
 [System.IO.File]::WriteAllText($file,$body,[System.Text.Encoding]::Default)
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backup 'manifest.json') -Encoding utf8
Write-Host "Legacy fixed-port bridge autostart disabled. Backup: $backup. Restart T-FLEX normally."
