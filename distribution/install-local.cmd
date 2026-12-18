@echo off
rem HERDR Korean edition: installs Herdr from this folder (and herdr-core if missing). See install.ps1.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
pause
