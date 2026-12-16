#!/bin/sh
# Claude 앱(Customize > Plugins > Upload plugin)용 zip 을 dist/ 에 만든다.
# 사용: sh scripts/pack.sh            → 모든 플러그인
#       sh scripts/pack.sh ax-harness → 하나만
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$ROOT/dist"
for dir in "$ROOT"/plugins/*/; do
  name=$(basename "$dir")
  [ -n "$1" ] && [ "$1" != "$name" ] && continue
  rm -f "$ROOT/dist/$name.zip"
  (cd "$dir" && zip -qr "$ROOT/dist/$name.zip" . -x '.DS_Store')
  echo "dist/$name.zip"
done
