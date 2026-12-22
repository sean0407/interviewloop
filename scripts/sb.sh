#!/usr/bin/env bash
# 用本專案專用的 Docker 環境執行 Supabase CLI（資料庫跑在外接硬碟上的 Colima 虛擬機，見 README「本機啟動」）
# 用法：npm run sb -- start | stop | status | db reset | migration up
set -euo pipefail
: "${INTERVIEWLOOP_DOCKER_HOST:=unix:///Volumes/InterviewLoopDev/colima/interviewloop/docker.sock}"
export DOCKER_HOST="$INTERVIEWLOOP_DOCKER_HOST"
exec supabase "$@"
