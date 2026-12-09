@echo off
rem Registered by ops/schedule.ps1. Fetch and review only (no publish). Then refresh the inbox board and notify.
cd /d "%~dp0.."
if not exist ops\state\logs mkdir ops\state\logs
node ops\run.mjs auto >> ops\state\logs\auto.log 2>&1
node ops\inbox.mjs >> ops\state\logs\auto.log 2>&1
node scripts\stats\daily.mjs >> ops\state\logs\auto.log 2>&1
