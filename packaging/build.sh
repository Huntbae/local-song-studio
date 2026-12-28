#!/bin/zsh
# 맥용 앱(.app)과 설치 파일(.dmg)을 만든다.
#   zsh packaging/build.sh
# 결과: dist/LocalSongStudio-<버전>-arm64.dmg
# 필요한 것: 맥(애플 실리콘), 인터넷(Node 실행 파일을 처음 한 번 받는다). Xcode는 필요 없다.
set -e
setopt null_glob
cd "$(dirname "$0")/.."
ROOT="$PWD"
NODE_VERSION="v26.15.1"   # 함께 넣는 Node (LTS)
APP_NAME="로컬 작곡 스튜디오"
BUNDLE_ID="io.github.huntbae.localsongstudio"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)"
DIST="$ROOT/dist"; STAGE="$DIST/stage"; APP="$STAGE/$APP_NAME.app"; CACHE="$ROOT/packaging/.cache"
DMG="$DIST/LocalSongStudio-$VERSION-arm64.dmg"

echo "▶ $APP_NAME $VERSION 꾸러미 만들기"
rm -rf "$STAGE" "$DMG"; mkdir -p "$STAGE" "$CACHE"

# 1) Node 실행 파일 (공식 배포본, 검사값 확인)
TARBALL="node-$NODE_VERSION-darwin-arm64.tar.gz"
if [ ! -f "$CACHE/$TARBALL" ]; then
  echo "  Node $NODE_VERSION 받는 중…"
  curl -fsSL -o "$CACHE/$TARBALL.part" "https://nodejs.org/dist/$NODE_VERSION/$TARBALL"
  mv "$CACHE/$TARBALL.part" "$CACHE/$TARBALL"
fi
WANT="$(curl -fsL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" | grep " $TARBALL\$" | cut -d' ' -f1)"
GOT="$(shasum -a 256 "$CACHE/$TARBALL" | cut -d' ' -f1)"
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "Node 파일 검사값이 다릅니다. $CACHE/$TARBALL 을 지우고 다시 실행해 주세요."; exit 1; }
rm -rf "$CACHE/node"; mkdir -p "$CACHE/node"
tar -xzf "$CACHE/$TARBALL" -C "$CACHE/node" --strip-components 1 "node-$NODE_VERSION-darwin-arm64/bin/node" "node-$NODE_VERSION-darwin-arm64/LICENSE"

# 2) 실행기(AppleScript 앱)
echo "  실행기 만드는 중…"
osacompile -s -o "$APP" packaging/launcher.applescript
RES="$APP/Contents/Resources"

# 3) 프로그램 파일
mkdir -p "$RES/app" "$RES/node/bin"
cp -R server web package.json package-lock.json "사용 설명서.md" "$RES/app/"
[ -d node_modules/onnxruntime-node ] || { echo "  부품 설치 중 (npm install)…"; "$CACHE/node/bin/node" "$(command -v npm)" install --no-audit --no-fund; }
mkdir -p "$RES/app/node_modules"
cp -R node_modules/onnxruntime-node node_modules/onnxruntime-common "$RES/app/node_modules/"
# 맥(애플 실리콘)용 말고 다른 운영체제용 부품은 뺀다
for d in "$RES/app/node_modules/onnxruntime-node/bin/"napi-v*/*; do [ "$(basename "$d")" = darwin ] || rm -rf "$d"; done
rm -rf "$RES/app/node_modules/onnxruntime-node/bin/"napi-v*/darwin/x64 "$RES/app/node_modules/onnxruntime-node/script"
cp "$CACHE/node/bin/node" "$RES/node/bin/node"
cp "$CACHE/node/LICENSE" "$RES/node/LICENSE"
cp packaging/start.sh "$RES/start.sh"; chmod +x "$RES/start.sh" "$RES/node/bin/node"

# 4) 아이콘
ICONSET="$CACHE/icon.iconset"; rm -rf "$ICONSET"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s packaging/icon.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) packaging/icon.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$RES/applet.icns"

# 5) 앱 정보
PL="$APP/Contents/Info.plist"; PB=/usr/libexec/PlistBuddy
setp() { $PB -c "Set :$1 $2" "$PL" 2>/dev/null || $PB -c "Add :$1 string $2" "$PL"; }
setp CFBundleName "$APP_NAME"
setp CFBundleDisplayName "$APP_NAME"
setp CFBundleIdentifier "$BUNDLE_ID"
setp CFBundleShortVersionString "$VERSION"
setp CFBundleVersion "$VERSION"
setp LSMinimumSystemVersion "13.5"
setp LSApplicationCategoryType "public.app-category.music"
setp NSHumanReadableCopyright "로컬 작곡 스튜디오 $VERSION"
$PB -c "Delete :LSRequiresCarbon" "$PL" 2>/dev/null || true
rm -f "$RES/Assets.car"; $PB -c "Delete :CFBundleIconName" "$PL" 2>/dev/null || true

# 6) 서명 (개발자 등록 없이 하는 임시 서명. 애플 실리콘에서 실행하려면 필요하다)
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep "$APP" && echo "  서명 확인됨"

# 7) 설치 파일(DMG)
ln -s /Applications "$STAGE/Applications"
cp "packaging/설치 방법.txt" "$STAGE/"
echo "  DMG 만드는 중…"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE" -ov -format UDZO -imagekey zlib-level=9 "$DMG" >/dev/null
echo "✔ 완성: $DMG ($(du -h "$DMG" | cut -f1))"
du -sh "$APP" | sed 's/^/  앱 크기: /'
