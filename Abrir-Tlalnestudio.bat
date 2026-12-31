@echo off
title Tlalnestudio
set "EXE=%~dp0apps\desktop\release\win-unpacked\Tlalnestudio.exe"
if exist "%EXE%" (
  start "" "%EXE%"
) else (
  echo Ejecutable no encontrado en %EXE%. Compilando con pnpm build:exe...
  powershell -ExecutionPolicy Bypass -Command "$env:Path = \"$env:LOCALAPPDATA\Programs\nodejs;$env:Path\"; Set-Location '%~dp0apps\desktop'; pnpm build:exe"
  if exist "%EXE%" start "" "%EXE%"
)
