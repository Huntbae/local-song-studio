#!/bin/zsh
# 송작가 서버를 켜고 끄는 도우미 (앱 안에서만 쓰인다)
#   start : 서버를 켠다 (이미 켜져 있으면 그대로 둔다)
#   alive : 서버가 살아 있으면 0
#   stop  : 이 앱이 켠 서버를 끈다
RES="$(cd "$(dirname "$0")" && pwd)"
# 저장 폴더: 새 이름(SongJakga)을 쓰되, 예전 이름(LocalSongStudio)으로 쓰던 폴더만 있으면 그대로 이어 쓴다
if [ -z "$STUDIO_HOME" ]; then
  STUDIO_HOME="$HOME/Library/Application Support/SongJakga"
  OLD_HOME="$HOME/Library/Application Support/LocalSongStudio"
  [ ! -d "$STUDIO_HOME" ] && [ -d "$OLD_HOME" ] && STUDIO_HOME="$OLD_HOME"
fi
export STUDIO_HOME
PORT="${STUDIO_PORT:-4170}"
URL="http://localhost:$PORT"
PIDFILE="$STUDIO_HOME/server.pid"
LOG="$STUDIO_HOME/logs/server.log"
NODE="$RES/node/bin/node"
mkdir -p "$STUDIO_HOME/logs"

up() { curl -s -m 3 "$URL/api/status" >/dev/null 2>&1; }
mine() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

case "$1" in
  start)
    if up; then echo "running"; exit 0; fi
    # 인터넷에서 받은 앱에 붙는 격리 표시를 지운다 (안에 든 실행 파일이 막히지 않도록)
    xattr -dr com.apple.quarantine "${RES%/Contents/Resources}" 2>/dev/null
    # 모델 서버(MLX-Serve)가 설치되어 있으면 뒤에서 켠다
    curl -s -m 2 http://127.0.0.1:11234/health >/dev/null 2>&1 || open -g -a "MLX-Serve" 2>/dev/null
    [ -f "$LOG" ] && [ "$(stat -f%z "$LOG")" -gt 5000000 ] && mv -f "$LOG" "$LOG.old"
    cd "$RES/app" || { echo "앱 파일을 찾지 못했습니다." >&2; exit 1; }
    PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" PORT="$PORT" nohup "$NODE" server/server.mjs >> "$LOG" 2>&1 &
    echo $! > "$PIDFILE"
    for i in {1..60}; do
      up && { echo "started"; exit 0; }
      mine || break
      sleep 0.5
    done
    echo "서버가 켜지지 않았습니다. 기록 파일: $LOG" >&2
    tail -n 6 "$LOG" >&2
    exit 1
    ;;
  alive)
    if [ -f "$PIDFILE" ]; then mine; else up; fi
    ;;
  stop)
    mine && kill "$(cat "$PIDFILE")" 2>/dev/null
    rm -f "$PIDFILE"
    ;;
  *) echo "사용법: start.sh start|alive|stop" >&2; exit 2 ;;
esac
