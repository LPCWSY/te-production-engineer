# Configure the current Windows user's default Feishu destination or bind one project.
[CmdletBinding()]
param(
    [ValidateNotNullOrEmpty()][string]$ProjectDirectory,
    [Parameter(Mandatory)][uri]$FolderUrl,
    [Parameter(Mandatory)][ValidatePattern('^cli_[A-Za-z0-9]+$')][string]$AppId
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Use environment variables for non-Windows hosts.' }
if (-not $env:LOCALAPPDATA -or -not [IO.Path]::IsPathRooted($env:LOCALAPPDATA)) { throw 'LocalAppData must be an absolute path.' }
# Use the modules for this PowerShell version even if a different host launched it.
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security') -ErrorAction Stop
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility') -ErrorAction Stop
if ($FolderUrl.Scheme -ne 'https' -or $FolderUrl.Host -notmatch '(^|\.)feishu\.cn$' -or
    $FolderUrl.UserInfo -or -not $FolderUrl.IsDefaultPort -or
    $FolderUrl.AbsolutePath -notmatch '^/drive/folder/[a-zA-Z0-9]+/?$') {
    throw 'Use an HTTPS Feishu Drive folder link containing /drive/folder/.'
}
$project = $null
if ($PSBoundParameters.ContainsKey('ProjectDirectory')) {
    $project = Get-Item -LiteralPath $ProjectDirectory
    if (-not $project.PSIsContainer -or $project.PSProvider.Name -ne 'FileSystem') { throw 'ProjectDirectory must be a filesystem directory.' }
    Write-Host "Automatic delivery for plans directly inside $($project.FullName)"
} else {
    Write-Host 'Default Feishu connection for the current Windows user'
}
$target = $FolderUrl.GetLeftPart([System.UriPartial]::Path).TrimEnd('/')
Write-Host "Destination: $target"
$secret = Read-Host 'Feishu App Secret (hidden; stored with Windows current-user encryption)' -AsSecureString
try {
    if ($secret.Length -eq 0) { throw 'Empty App Secret.' }
    $storeDir = Join-Path $env:LOCALAPPDATA 'TEProductionEngineer/feishu'
    [void][System.IO.Directory]::CreateDirectory($storeDir)
    $enc = New-Object System.Text.UTF8Encoding($false)
    $keyfile = Join-Path $storeDir ($AppId + '.dpapi')
    function Write-AtomicText([string]$dest, [string]$content) {
        $tmp = "$dest.$([guid]::NewGuid()).tmp"
        try {
            [System.IO.File]::WriteAllText($tmp, $content, $enc)
            if ([System.IO.File]::Exists($dest)) { [System.IO.File]::Replace($tmp, $dest, [NullString]::Value) }
            else { [System.IO.File]::Move($tmp, $dest) }
        } finally {
            if ([System.IO.File]::Exists($tmp)) { [System.IO.File]::Delete($tmp) }
        }
    }
    Write-AtomicText $keyfile (ConvertFrom-SecureString $secret)
    $connection = @{appId=$AppId; folderUrl=$target} | ConvertTo-Json
    if ($project) {
        # Hash the selected absolute directory. Fold ASCII case invariantly on both runtimes.
        $projectKey = [regex]::Replace($project.FullName.TrimEnd('\'), '[A-Z]', { param($m) $m.Value.ToLowerInvariant() })
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try { $hash = [BitConverter]::ToString($sha.ComputeHash($enc.GetBytes($projectKey))).Replace('-','').ToLowerInvariant() }
        finally { $sha.Dispose() }
        $binding = Join-Path $storeDir ('project-' + $hash + '.json')
        $cfg = Join-Path $project.FullName '.te-feishu.json'
        Write-AtomicText $cfg $connection
        Write-AtomicText $binding (@{projectDirectory=$projectKey; appId=$AppId; folderUrl=$target} | ConvertTo-Json)
    } else {
        $cfg = Join-Path $storeDir 'default.json'
        Write-AtomicText $cfg $connection
    }
    Write-Host "Configured: $cfg"
} finally { $secret.Dispose() }
