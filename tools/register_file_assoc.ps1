param(
    [string]$ExePath = "",
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$ProgId = 'LocalMarkdown.Document'
$AppKeyName = 'local-markdown.exe'
$CapKeyPath = 'HKCU:\Software\LocalMarkdown\Capabilities'
$RegAppsPath = 'HKCU:\Software\RegisteredApplications'
$Extensions = @('.md', '.markdown', '.mkd', '.mdx')

function Notify-ShellAssocChanged {
    $sig = @'
[DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
public static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
'@
    if (-not ('LocalMarkdownShellNotify' -as [type])) {
        Add-Type -MemberDefinition $sig -Name 'LocalMarkdownShellNotify' -Namespace 'Win32' | Out-Null
    }
    [Win32.LocalMarkdownShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
}

if ($Uninstall) {
    Remove-Item -Path "HKCU:\Software\Classes\$ProgId" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path "HKCU:\Software\Classes\Applications\$AppKeyName" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path 'HKCU:\Software\LocalMarkdown' -Recurse -Force -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $RegAppsPath -Name 'LocalMarkdown' -ErrorAction SilentlyContinue

    foreach ($ext in $Extensions) {
        $openWithPath = "HKCU:\Software\Classes\$ext\OpenWithProgids"
        if (Test-Path $openWithPath) {
            Remove-ItemProperty -Path $openWithPath -Name $ProgId -ErrorAction SilentlyContinue
        }
        $extPath = "HKCU:\Software\Classes\$ext"
        if (Test-Path $extPath) {
            $currentDefault = (Get-ItemProperty -Path $extPath -ErrorAction SilentlyContinue).'(default)'
            if ($currentDefault -eq $ProgId) {
                Remove-ItemProperty -Path $extPath -Name '(default)' -ErrorAction SilentlyContinue
            }
        }
    }

    Notify-ShellAssocChanged
    Write-Output 'Removed Local Markdown per-user file associations.'
    exit 0
}

if (-not $ExePath) {
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $ExePath = Join-Path $repoRoot 'local-markdown.exe'
}

if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
    Write-Error "Executable not found at $ExePath. Run build_binary.bat first."
    exit 1
}

$resolvedExe = (Resolve-Path -LiteralPath $ExePath).Path
$iconValue = "$resolvedExe,0"
$openCommand = "`"$resolvedExe`" `"%1`""

# ProgID
New-Item -Path "HKCU:\Software\Classes\$ProgId\DefaultIcon" -Force | Out-Null
New-Item -Path "HKCU:\Software\Classes\$ProgId\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Classes\$ProgId" -Name '(default)' -Value 'Markdown Document'
Set-ItemProperty -Path "HKCU:\Software\Classes\$ProgId\DefaultIcon" -Name '(default)' -Value $iconValue
Set-ItemProperty -Path "HKCU:\Software\Classes\$ProgId\shell\open\command" -Name '(default)' -Value $openCommand

# Applications\<exe>
$appBase = "HKCU:\Software\Classes\Applications\$AppKeyName"
New-Item -Path "$appBase\DefaultIcon" -Force | Out-Null
New-Item -Path "$appBase\shell\open\command" -Force | Out-Null
New-Item -Path "$appBase\SupportedTypes" -Force | Out-Null
Set-ItemProperty -Path $appBase -Name 'FriendlyAppName' -Value 'Local Markdown'
Set-ItemProperty -Path "$appBase\DefaultIcon" -Name '(default)' -Value $iconValue
Set-ItemProperty -Path "$appBase\shell\open\command" -Name '(default)' -Value $openCommand

# RegisteredApplications + Capabilities (surfaces Local Markdown in Windows Default Apps)
New-Item -Path "$CapKeyPath\FileAssociations" -Force | Out-Null
Set-ItemProperty -Path $CapKeyPath -Name 'ApplicationName' -Value 'Local Markdown'
Set-ItemProperty -Path $CapKeyPath -Name 'ApplicationDescription' -Value 'Minimal desktop Markdown viewer'
New-Item -Path $RegAppsPath -Force | Out-Null
Set-ItemProperty -Path $RegAppsPath -Name 'LocalMarkdown' -Value 'Software\LocalMarkdown\Capabilities'

foreach ($ext in $Extensions) {
    Set-ItemProperty -Path "$appBase\SupportedTypes" -Name $ext -Value ''
    Set-ItemProperty -Path "$CapKeyPath\FileAssociations" -Name $ext -Value $ProgId

    $extOpenWith = "HKCU:\Software\Classes\$ext\OpenWithProgids"
    New-Item -Path $extOpenWith -Force | Out-Null
    Set-ItemProperty -Path $extOpenWith -Name $ProgId -Value ''
}

Notify-ShellAssocChanged
Write-Output "Registered Local Markdown file associations for $resolvedExe."
