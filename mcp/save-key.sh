#!/bin/sh
# 앱에서 만든 키를 화면에 드러내지 않고 ~/.config/minb/<이름>.key (권한 600)에 저장한다.
# 사용: sh save-key.sh claude
set -eu
case "${1:-}" in ''|*[!a-z0-9-]*) echo '이름을 영문 소문자로 적어 주세요. 예: sh save-key.sh claude' >&2; exit 1;; esac
umask 077
mkdir -p "$HOME/.config/minb"
trap 'stty echo 2>/dev/null || true' EXIT INT TERM
printf '키를 붙여 넣고 Enter: '
stty -echo 2>/dev/null || true
IFS= read -r key
stty echo 2>/dev/null || true
echo
case "$key" in minb_*) ;; *) echo '키는 minb_ 로 시작합니다. 저장하지 않았습니다.' >&2; exit 1;; esac
printf '%s\n' "$key" > "$HOME/.config/minb/$1.key"
chmod 600 "$HOME/.config/minb/$1.key"
echo "저장했습니다: ~/.config/minb/$1.key"
