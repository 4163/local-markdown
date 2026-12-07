@echo off
setlocal
cd /d "%~dp0"

set "CSC_EXE=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC_EXE%" (
    echo Error: .NET Framework C# compiler not found at %CSC_EXE%
    exit /b 1
)

if not exist "dist\reader\images\logo-stroke.png" (
    echo Error: dist\reader\images\logo-stroke.png not found. Run "npm run build" first.
    exit /b 1
)

set "NEED_ICON=1"
if exist "dist\reader\images\icon.ico" (
    powershell -NoProfile -Command "if ((Get-Item 'dist\reader\images\icon.ico').LastWriteTimeUtc -ge (Get-Item 'dist\reader\images\logo-stroke.png').LastWriteTimeUtc) { exit 0 } else { exit 1 }"
    if not errorlevel 1 set "NEED_ICON=0"
)

if "%NEED_ICON%"=="1" (
    echo Generating multi-size icon...
    powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\make-icon.ps1" -InputPng "dist\reader\images\logo-stroke.png" -OutputIco "dist\reader\images\icon.ico"
    if errorlevel 1 (
        echo Failed to generate dist\reader\images\icon.ico
        exit /b 1
    )
)

echo Compiling local-markdown.exe...
"%CSC_EXE%" /nologo /target:winexe /optimize+ /win32icon:"dist\reader\images\icon.ico" /out:"local-markdown.exe" "tools\LocalMarkdownLauncher.cs"
if %ERRORLEVEL% neq 0 (
    echo Failed to compile local-markdown.exe
    exit /b %ERRORLEVEL%
)

echo.
echo Built local-markdown.exe in repository root.
