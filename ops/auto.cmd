@echo off
rem Registered by ops/schedule.ps1. Fetch and review only (no publish).
cd /d "%~dp0.."
if not exist ops\state\logs mkdir ops\state\logs
node ops\run.mjs auto >> ops\state\logs\auto.log 2>&1
