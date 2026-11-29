-- 2026-11-29：無料で見られる件数を変える（未会員 月20件・同じ接続元からはブラウザを合わせて月20件・無料会員 月100件・採用された指摘1件ごとに +20件）
-- 件数を変えたいときは、この value の数字を書き換えて実行する（公開し直さなくてよい）。guest_ip を足すと未会員の接続元ごとの上限も変えられる（既定は guest×3）
insert into public.app_settings (key, value)
values ('free_limits', '{"guest": 20, "member": 100, "report_bonus": 20, "guest_ip": 20}')
on conflict (key) do update set value = excluded.value, updated_at = now();
select key, value from public.app_settings;
