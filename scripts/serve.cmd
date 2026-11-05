@echo off
rem 本番ビルドをこのPCで配信する（127.0.0.1:4173）。Tailscale Serve 経由で自分の端末から開く
cd /d "%~dp0.."
npx vite preview --host 127.0.0.1 --port 4173 --strictPort
