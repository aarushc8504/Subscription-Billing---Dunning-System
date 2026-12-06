param(
    [Parameter(Mandatory)] [string] $AndroidJar,
    [Parameter(Mandatory)] [string] $BuildTools,
    [Parameter(Mandatory)] [string] $Jdk,
    [Parameter(Mandatory)] [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
$AndroidJar = (Resolve-Path -LiteralPath $AndroidJar).Path
$BuildTools = (Resolve-Path -LiteralPath $BuildTools).Path
$Jdk = (Resolve-Path -LiteralPath $Jdk).Path
$env:JAVA_HOME = $Jdk
$env:Path = "$Jdk/bin;$env:Path"
$output = (New-Item -ItemType Directory -Path $OutputDirectory -Force).FullName
$scratch = (New-Item -ItemType Directory -Path (Join-Path $output ([guid]::NewGuid().ToString()))).FullName

function Invoke-BuildTool($Executable, $Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE" }
}

$resources = Join-Path $scratch 'resources.zip'
$unsigned = Join-Path $scratch 'unsigned.apk'
$aligned = Join-Path $scratch 'aligned.apk'
$classes = Join-Path $scratch 'classes'
$classpath = Join-Path $scratch 'classes.jar'
$webAssets = Join-Path $scratch 'assets'
$key = Join-Path $output 'ledger-preview.keystore'
$apk = Join-Path $output 'Ledger-Android-preview.apk'
New-Item -ItemType Directory -Path $classes | Out-Null

$vite = Join-Path $PSScriptRoot '../node_modules/vite/bin/vite.js'
Invoke-BuildTool 'node.exe' @($vite, 'build', "$PSScriptRoot/mobile", '--config',
    "$PSScriptRoot/mobile/vite.config.mjs", '--outDir', $webAssets)

Invoke-BuildTool "$Jdk/bin/javac.exe" @('--release', '8', '-classpath', $AndroidJar, '-d', $classes, "$PSScriptRoot/MainActivity.java")
Invoke-BuildTool "$Jdk/bin/jar.exe" @('cf', $classpath, '-C', $classes, '.')
Invoke-BuildTool "$BuildTools/d8.bat" @('--lib', $AndroidJar, '--min-api', '26', '--output', $scratch, $classpath)
Invoke-BuildTool "$BuildTools/aapt2.exe" @('compile', '--dir', "$PSScriptRoot/res", '-o', $resources)
Invoke-BuildTool "$BuildTools/aapt2.exe" @('link', '-I', $AndroidJar, '--manifest', "$PSScriptRoot/AndroidManifest.xml",
    '-o', $unsigned, $resources)
Invoke-BuildTool "$Jdk/bin/jar.exe" @('uf', $unsigned, '-C', $scratch, 'classes.dex', '-C', $scratch, 'assets')
Invoke-BuildTool "$BuildTools/zipalign.exe" @('-f', '4', $unsigned, $aligned)

# This key is for preview builds only. Share the APK and keep the key local.
if (!(Test-Path -LiteralPath $key)) {
    Invoke-BuildTool "$Jdk/bin/keytool.exe" @('-genkeypair', '-keystore', $key, '-storepass', 'android',
        '-keypass', 'android', '-alias', 'ledger-preview', '-keyalg', 'RSA', '-keysize', '2048',
        '-validity', '3650', '-dname', 'CN=Ledger Android Preview')
}
Invoke-BuildTool "$BuildTools/apksigner.bat" @('sign', '--ks', $key, '--ks-pass', 'pass:android',
    '--out', $apk, $aligned)
Invoke-BuildTool "$BuildTools/apksigner.bat" @('verify', '--verbose', $apk)
Get-Item -LiteralPath $apk | Select-Object FullName, Length
