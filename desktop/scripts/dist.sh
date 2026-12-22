#!/usr/bin/env bash
# 建置未簽章的 Mac 安裝檔。快取與產出放在外接硬碟（內建硬碟空間不足），可用環境變數覆寫。
set -euo pipefail
cd "$(dirname "$0")/.."
VOL="${INTERVIEWLOOP_VOLUME:-/Volumes/InterviewLoopDev}"
export ELECTRON_CACHE="${ELECTRON_CACHE:-$VOL/cache/electron}"
export ELECTRON_BUILDER_CACHE="${ELECTRON_BUILDER_CACHE:-$VOL/cache/electron-builder}"
OUT="${INTERVIEWLOOP_DIST:-$VOL/desktop-dist}"
mkdir -p "$ELECTRON_CACHE" "$ELECTRON_BUILDER_CACHE" "$OUT"
npm run build
# 不簽章、不公證、不上傳
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --config electron-builder.yml --config.directories.output="$OUT" --publish never
ls -la "$OUT"
