@echo off
rem 週1回の自動更新（タスクスケジューラ「re-corp-map-update」から実行する想定）
rem ログ: ..\re-corp-map-work\out\update.log
cd /d "%~dp0.."
echo ==== %date% %time% >> "..\re-corp-map-work\out\update.log"
call npm run update >> "..\re-corp-map-work\out\update.log" 2>&1
