#!/bin/bash
# 스킬 허브 스킬을 이 컴퓨터의 Claude Code 에 설치 · 삭제 · 나열한다.
#   install.sh install <name> <url> <sha256> [version]
#   install.sh remove  <name>
#   install.sh list
# 허브 설치 표시는 각 스킬 폴더의 .hub.json 이다 (이게 없는 폴더는 사용자가 만든 스킬 → 건드리지 않는다).
set -euo pipefail

SKILLS="${AX_SKILLS_DIR:-$HOME/.claude/skills}"
MARK=.hub.json

die() { echo "skill-hub: $*" >&2; exit 1; }
check_name() { [[ "$1" =~ ^[a-z0-9][a-z0-9-]{0,63}$ ]] || die "스킬 이름이 올바르지 않습니다: $1"; }
trash() { # 지우지 않고 휴지통으로
  mkdir -p "$SKILLS/.trash"
  local base="$SKILLS/.trash/$1-$(date +%Y%m%d%H%M%S)" n=1
  local to="$base"
  while [ -e "$to" ]; do to="$base-$n"; n=$((n + 1)); done # 같은 초에 두 번이면 안에 들어가 버린다
  mv "$SKILLS/$1" "$to"
  echo "$to"
}

cmd="${1:-}"
case "$cmd" in
  install)
    [ $# -ge 4 ] || die "사용법: install.sh install <name> <url> <sha256> [version]"
    name=$2 url=$3 sha=$4 version=${5:-}
    check_name "$name"
    [[ "$url" =~ ^https:// ]] || die "https 링크만 받습니다"
    [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "sha256 형식이 아닙니다"
    dest="$SKILLS/$name"
    if [ -e "$dest" ] && [ ! -f "$dest/$MARK" ]; then
      die "$dest 가 이미 있고 허브로 설치한 것이 아닙니다. 덮어쓰지 않습니다"
    fi
    mkdir -p "$SKILLS"
    work=$(mktemp -d)
    stage=$(mktemp -d "$SKILLS/.$name.XXXXXX")
    trap 'rm -rf "$work" "$stage"' EXIT
    curl -fsS --max-time 60 "$url" -o "$work/s.zip" || die "내려받기 실패 (링크가 이미 쓰였거나 만료) → install_skill 을 다시 부르세요"
    got=$(shasum -a 256 "$work/s.zip" | awk '{print $1}')
    [ "$got" = "$sha" ] || die "해시가 다릅니다 (기대 $sha, 받은 $got). 설치하지 않습니다"
    if unzip -Z1 "$work/s.zip" | grep -Eq '^/|(^|/)\.\.(/|$)'; then die "압축 안에 위험한 경로가 있습니다"; fi
    if unzip -Z "$work/s.zip" | grep -q '^l'; then die "압축 안에 심볼릭 링크가 있습니다"; fi
    chmod 755 "$stage"
    unzip -q "$work/s.zip" -d "$stage"
    [ -z "$(find "$stage" -type l)" ] || die "압축 안에 심볼릭 링크가 있습니다"
    [ -f "$stage/SKILL.md" ] || die "SKILL.md 가 없습니다"
    printf '{"name":"%s","version":"%s","sha256":"%s","installed_at":"%s"}\n' \
      "$name" "$version" "$sha" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$stage/$MARK"
    if [ -e "$dest" ]; then echo "이전 버전 → $(trash "$name")"; fi
    mv "$stage" "$dest"
    echo "설치: $dest (${version:-버전 없음})"
    (cd "$dest" && find . -type f ! -name "$MARK" | sort)
    ;;
  remove)
    [ $# -ge 2 ] || die "사용법: install.sh remove <name>"
    check_name "$2"
    [ -f "$SKILLS/$2/$MARK" ] || die "$2 는 허브로 설치한 스킬이 아닙니다. 지우지 않습니다"
    echo "휴지통으로 옮김: $(trash "$2")"
    ;;
  list)
    shopt -s nullglob
    for m in "$SKILLS"/*/"$MARK"; do cat "$m"; done
    ;;
  *)
    die "사용법: install.sh install|remove|list"
    ;;
esac
