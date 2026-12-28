#!/bin/zsh
# 로컬 작곡 스튜디오 실행 (더블클릭)
cd "$(dirname "$0")"
PORT=4170
URL="http://localhost:$PORT"

NODE=""
for c in "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.aside/runtime/bin/node"; do
  if [ -n "$c" ] && [ -x "$c" ]; then NODE="$c"; break; fi
done
if [ -z "$NODE" ]; then
  echo "Node.js를 찾지 못했습니다. https://nodejs.org 에서 설치한 뒤 다시 실행해 주세요."
  read -k 1 "?아무 키나 누르면 닫힙니다."
  exit 1
fi

# 이미 켜져 있으면 화면만 연다
if curl -s -m 2 "$URL/api/status" >/dev/null 2>&1; then
  echo "이미 실행 중입니다. 화면을 엽니다: $URL"
  open "$URL"
  exit 0
fi

# 모델 서버(MLX-Serve)가 꺼져 있으면 켠다
if ! curl -s -m 2 http://127.0.0.1:11234/health >/dev/null 2>&1; then
  echo "모델 서버(MLX-Serve)를 켜는 중…"
  open -a "MLX-Serve" 2>/dev/null
  for i in {1..40}; do
    curl -s -m 2 http://127.0.0.1:11234/health >/dev/null 2>&1 && break
    sleep 1
  done
fi

if [ ! -d node_modules/onnxruntime-node ]; then
  echo "처음 실행 준비 중 (부품 설치)…"
  "$(dirname "$NODE")/npm" install --no-audit --no-fund || echo "설치에 실패했습니다. 인터넷 연결을 확인해 주세요."
fi

echo "로컬 작곡 스튜디오를 시작합니다. 이 창을 닫으면 프로그램이 꺼집니다."
( sleep 1.5; open "$URL" ) &
exec "$NODE" server/server.mjs
