param(
  [ValidateSet('install', 'uninstall', 'sync-hosts', 'remove-hosts')]
  [string]$Action = 'install'
)

$ErrorActionPreference = 'Stop'
$PluginRoot = Split-Path -Parent $PSScriptRoot
$Entry = Join-Path $PluginRoot 'src\daemon\daemon-entry.mjs'
$RulesPath = Join-Path $PluginRoot 'src\shared\rules.mjs'
$StartupDir = [Environment]::GetFolderPath('Startup')
$VbsPath = Join-Path $StartupDir 'MaomaoFocusGuard.vbs'
$HostsPath = 'C:\Windows\System32\drivers\etc\hosts'
$StartMarker = '# >>> MAOMAO-FOCUS-GUARD-START'
$EndMarker = '# <<< MAOMAO-FOCUS-GUARD-END'

function Read-HostsSafe {
  if (-not (Test-Path $HostsPath)) { return '' }
  $content = [System.IO.File]::ReadAllText($HostsPath, [System.Text.Encoding]::UTF8)
  if ($null -eq $content) { return '' }
  return [string]$content
}

function Write-HostsSafe([string]$Content) {
  if (Test-Path $HostsPath) {
    $item = Get-Item -Path $HostsPath -Force
    if ($item.IsReadOnly) {
      $item.IsReadOnly = $false
    }
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($HostsPath, $Content, $utf8NoBom)
}

if ($Action -eq 'install') {
  $nodePath = (Get-Command node -ErrorAction Stop).Source
  $vbs = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$nodePath"" ""$Entry""", 0, False
"@
  Set-Content -Path $VbsPath -Value $vbs -Encoding ASCII
  Write-Host "已写入开机静默自启脚本：$VbsPath"
  Start-Process -FilePath $nodePath -ArgumentList "`"$Entry`"" -WindowStyle Hidden
  Write-Host "已立即启动猫猫专注守护常驻进程（http://127.0.0.1:17420）"
}
elseif ($Action -eq 'uninstall') {
  if (Test-Path $VbsPath) {
    Remove-Item $VbsPath -Force
    Write-Host "已移除开机自启脚本：$VbsPath"
  } else {
    Write-Host "未检测到开机自启脚本。"
  }
}
elseif ($Action -eq 'sync-hosts') {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) {
    Write-Error '写入系统 hosts 需要以管理员身份运行 PowerShell。'
    exit 1
  }
  $rulesUri = ([System.Uri]$RulesPath).AbsoluteUri
  $domains = @(node --input-type=module -e "import('$rulesUri').then(m => console.log(m.DEFAULT_NSFW_DOMAINS.join('\n')))")
  if ($LASTEXITCODE -ne 0 -or $domains.Count -eq 0) {
    Write-Error "读取护盾域名清单失败（$RulesPath），已中止写入以保护 hosts 文件。"
    exit 1
  }
  $blockLines = @($StartMarker)
  $count = 0
  foreach ($d in $domains) {
    $clean = ([string]$d).Trim()
    if ($clean) {
      $blockLines += "0.0.0.0 $clean"
      $blockLines += "0.0.0.0 www.$clean"
      $count += 1
    }
  }
  $blockLines += $EndMarker
  $raw = Read-HostsSafe
  $pattern = "(?s)\r?\n?$([regex]::Escape($StartMarker)).*?$([regex]::Escape($EndMarker))\r?\n?"
  $cleaned = [regex]::Replace($raw, $pattern, '')
  $prefix = if ($cleaned.TrimEnd()) { $cleaned.TrimEnd() + "`r`n`r`n" } else { '' }
  $updated = $prefix + ($blockLines -join "`r`n") + "`r`n"
  Write-HostsSafe $updated
  ipconfig /flushdns | Out-Null
  Write-Host "已安全同步猫猫 24h hosts 护盾区块（共 $count 个主域名）并刷新 DNS 缓存。"
}
elseif ($Action -eq 'remove-hosts') {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) {
    Write-Error '移除 hosts 区块需要以管理员身份运行 PowerShell。'
    exit 1
  }
  $raw = Read-HostsSafe
  $pattern = "(?s)\r?\n?$([regex]::Escape($StartMarker)).*?$([regex]::Escape($EndMarker))\r?\n?"
  $cleaned = [regex]::Replace($raw, $pattern, '')
  Write-HostsSafe ($cleaned.TrimEnd() + "`r`n")
  ipconfig /flushdns | Out-Null
  Write-Host "已安全移除猫猫 hosts 护盾区块并刷新 DNS 缓存。"
}
