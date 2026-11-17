# 毎日10時に ops\auto.cmd（取得と点検だけ。反映はしない）を実行するタスクを、Windows のタスク スケジューラに登録する
#   登録： powershell -ExecutionPolicy Bypass -File ops\schedule.ps1
#   解除： powershell -ExecutionPolicy Bypass -File ops\schedule.ps1 -Remove
# ログオン中だけ動く（パスワードは不要）。パソコンが止まっていた日は、次に起動したときに実行する
param([switch]$Remove, [string]$At = "10:00")
$name = "re-corp-map-update"
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "定期実行を解除しました（$name）"
  exit 0
}
$cmd = Join-Path $PSScriptRoot "auto.cmd"
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$cmd`""
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Days 3)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description "re-corp-map: 建物と企業の関係の定期取得と点検（反映は手動）" -Force | Out-Null
Write-Host "定期実行を登録しました：毎日 $At（$name）。解除はメニューの 7"
