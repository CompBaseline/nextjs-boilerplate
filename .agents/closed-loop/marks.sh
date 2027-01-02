#!/usr/bin/env sh
# 作業の窓の段の境界を打刻し、各段が実際にどれだけ掛かったかを後から言えるようにする。
#
# 段の境界は、それを越えたワークフロー以外のどこにも存在しない。だから越えた側がここで刻む。
#
# 単位はセッションではなく**窓**なので、打刻は checkout ごとではなく窓ごとに綴じる。何が窓を開き
# 何が閉じるかは下の ROTATING_SOURCES が持つ。なぜ打刻なのか、なぜ窓なのかは [README](../README.md)。
#
# 打刻はすべて**イベントの列**である。1 つの名前に 1 ファイル、1 行 1 epoch で、届いた順に増える
# （読む側がどう取るかは [README](../README.md)）。1 行 1 epoch なら、解析せずに比較でき、
# どの言語からも読め、取り違える timezone が無い。
#
# 打刻は複数のプロセスから届く。git の hook はセッションの途中で発火し、2 つのセッションが 1 つの
# checkout を共有することもある。書き込みは、ポインタも打刻も下のロックの中で行う。
#
# 打刻は checkout の追跡外 `tmp/` に住む（[README](../README.md)）。
#
# **名前の集合は閉じている。**知らない名前は、黙ってファイルを作らずに拒む。防いでいる失敗は
# 「打ち間違いが、誰も読まない打刻になる」こと —— なぜその段にデータが無いのかと誰かが問うまで
# 見えない。
#
# フック側の呼び出しは打刻の失敗を吸収する。開閉の条件は .agents/README.md を参照。

set -eu

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(CDPATH='' cd -- "${SCRIPT_DIR}/../.." && pwd)
LOCAL_LOOP_DIR="${REPO_ROOT}/tmp/closed-loop"
LOOP_DIR="${LOCAL_LOOP_DIR}"
worker=0
CURRENT_FILE="${LOOP_DIR}/current"
session_id=""
session_client=""
transcript_path=""

# ループが報告する段。ここへ足すことが、書けるようにすることである。
KNOWN_MARKS='openedAt planApprovedAt implStartedAt commitAt reviewStartedAt prOpenedAt mergedAt closedAt'

# 窓を終わらせるのは、人が「それは終わった」と言うこと —— 文脈の明示的な破棄、あるいは人が
# 自分で打った圧縮。`startup` と `resume` は既に開いているものを続ける。**`compact` をここへ足さない**
# —— SessionStart は自動の圧縮と手動の圧縮を区別せずに報告し、境界なのは手動のほうだけである。
# だから手動側は、`trigger` を持つ PreCompact で捕まえる。

# 現在の窓を指すポインタは、その窓に打刻するすべての処理で共有する。
# ローテーションは複数のコマンドに跨る read-modify-write で、2 つのプロセスが同時に行うと窓が
# 1 つ孤児になる。
#
# ロックの中には印のディレクトリが常に 1 つ在り、名前が状態を表す（`free` か `held.<epoch>.<持ち主>`）。
# 取得も解放も引き継ぎも、印の rename 1 回で行う。**古い印を消して作り直さない** —— 2 つのプロセスが
# 同時に消すと、両方が取れたことになる。保持中はローカルの短いコマンドしか走らないので、
# LOCK_STALE_SECONDS を超えた印は、持ち主が止まったとみなす。
#
# `.lock` は印を持たない古い版のロック。LOCK_DIR は残り続けるので、同じ名前にすると、古い版の
# ブランチへ切り替えたときに、その `mkdir` が失敗し続ける。
LOCK_DIR="${LOOP_DIR}/.rotate.slot"
LEGACY_LOCK_DIR="${LOOP_DIR}/.rotate.lock"
LOCK_HELD=""
LOCK_ATTEMPTS=50
LOCK_STALE_SECONDS=60

acquire_lock() {
  lock_owner="$$-$(random_suffix)"
  attempt=0
  while [ "${attempt}" -lt "${LOCK_ATTEMPTS}" ]; do
    if try_lock; then
      return 0
    fi
    attempt=$((attempt + 1))
    sleep 0.1
  done
  return 1
}

try_lock() {
  if [ -d "${LEGACY_LOCK_DIR}" ]; then
    # find は、ロックが直前に解放されたときも失敗する。すぐに古いとみなすと、入れ替わりに取られた
    # ロックを消してしまうので、-mmin の無い find のための引き継ぎは最後の試行だけにする。
    old=$(find "${LEGACY_LOCK_DIR}" -prune -mmin +1 2>/dev/null) || {
      [ "$((attempt + 1))" -ge "${LOCK_ATTEMPTS}" ] || return 1
      old=unknown
    }
    [ -n "${old}" ] || return 1
    rmdir "${LEGACY_LOCK_DIR}" 2>/dev/null || return 1
  fi
  [ -d "${LOCK_DIR}" ] || init_lock
  now=$(date +%s) || return 1
  seen=0
  for slot in "${LOCK_DIR}/free" "${LOCK_DIR}"/held.*; do
    [ -d "${slot}" ] || continue
    seen=1
    is_takeable "${slot##*/}" "${now}" || continue
    LOCK_HELD="${LOCK_DIR}/held.${now}.${lock_owner}"
    if mv "${slot}" "${LOCK_HELD}" 2>/dev/null; then
      clear_held
      return 0
    fi
    LOCK_HELD=""
  done
  [ "${seen}" -eq 1 ] || init_lock
  return 1
}

# 移動先は LOCK_DIR ではなくその親にする。既に在る LOCK_DIR を移動先にすると、中へ入ってしまう。
init_lock() {
  staging="${LOOP_DIR}/.slot.${lock_owner}"
  name=${LOCK_DIR##*/}
  mkdir -p "${staging}/${name}/free" 2>/dev/null || return 0
  mv "${staging}/${name}" "${LOOP_DIR}/" 2>/dev/null || :
  rmdir "${staging}/${name}/free" "${staging}/${name}" "${staging}" 2>/dev/null || :
}

is_takeable() {
  marker_name=$1
  now_epoch=$2
  [ "${marker_name}" != free ] || return 0
  since=${marker_name#held.}
  since=${since%%.*}
  case "${since}" in
    '' | 0* | *[!0-9]* | ????????????*) return 0 ;;
    *) ;;
  esac
  age=$((now_epoch - since))
  [ "${age}" -gt "${LOCK_STALE_SECONDS}" ] || [ "${age}" -lt "-${LOCK_STALE_SECONDS}" ]
}

# 下書きは、中身を消す前に名前を変える。引き継がれた持ち主の rename が遅れて届いても、中身の揃った窓が
# 出るか失敗するかのどちらかになり、中身の無い窓は出ない。
clear_held() {
  for left in "${LOCK_HELD}"/window.*; do
    [ -d "${left}" ] || continue
    mv "${left}" "${LOCK_HELD}/drop.${left##*/window.}" 2>/dev/null || :
  done
  rm -f "${LOCK_HELD}"/next.* "${LOCK_HELD}"/drop.*/* 2>/dev/null || :
  rmdir "${LOCK_HELD}"/drop.* 2>/dev/null || :
}

release_lock() {
  [ -n "${LOCK_HELD}" ] || return 0
  clear_held
  mv "${LOCK_HELD}" "${LOCK_DIR}/free" 2>/dev/null || :
  LOCK_HELD=""
}

# 共有の状態を差し替えるのはここだけにする。引き継がれた保持者は印の名前を失っているので rename が
# 失敗し、止まっていた後に再開しても、新しい保持者の値を上書きできない。
# 書きかけのファイル名に持ち主を入れるのは、印と一緒に前の持ち主のファイルも引き継ぐため。同じ名前を
# 開くと、前の持ち主が開いたままの記述子から、公開した後の値を書き換えられる。
publish_held() {
  [ -n "${LOCK_HELD}" ] || return 1
  destination=$1
  shift
  next="${LOCK_HELD}/next.${lock_owner}"
  { printf '%s\n' "$@" >"${next}"; } 2>/dev/null || return 1
  mv "${next}" "${destination}" 2>/dev/null
}

stamp_held() {
  stamp_file=$1
  stamped=$(date +%s) || return 1
  if [ -n "${2:-}" ]; then
    stamped="${stamped} $2"
  fi
  if [ -s "${stamp_file}" ]; then
    earlier=$(cat "${stamp_file}") || return 1
    publish_held "${stamp_file}" "${earlier}" "${stamped}"
  else
    publish_held "${stamp_file}" "${stamped}"
  fi
}

trap release_lock EXIT
if [ "${1:-}" = --phase-target ]; then
  trap 'exit 1' INT TERM
else
  trap 'exit 0' INT TERM
fi

usage() {
  cat <<'USAGE'
使い方:
  marks.sh <name>     現在の窓に <name> を打刻する
  marks.sh --list     現在の窓の打刻を `<name> <epoch>` の行で出す
  marks.sh --window   現在の窓の id を出す（無ければ開く）
  marks.sh --names    書ける打刻の名前を出す
  marks.sh --feedback-note
                      現在の Codex の窓に標準入力の所見を保存する
  marks.sh --phase-target <issue|pr> <番号> 以降の段階打刻に対象を付ける
  marks.sh --phase-target none             以降の段階打刻の対象指定を外す
  marks.sh --worker-start              担当窓を開始し ID を出す
  marks.sh --worker-note <window-id>    担当窓の所見を標準入力から保存する
  marks.sh --worker-pr <window-id> <pr> 担当窓に PR 番号を記録する
  marks.sh --worker-finish <window-id>  担当窓を閉じる
  marks.sh --hook <event>
                      hook から呼ばれる。<event> は次のいずれか:
                        session-start  `source` が窓を終わらせるものなら回す。でなければ続ける
                        pre-compact    `trigger` が手動なら回す。でなければ続ける
                        session-end    現在の窓を閉じる

打刻は、この checkout の tmp/closed-loop/marks/<window-id>/ に書かれる。
USAGE
}

is_known() {
  for known in ${KNOWN_MARKS}; do
    [ "$1" = "${known}" ] && return 0
  done
  return 1
}

# 同じ秒に作った窓の id や印の名前が衝突しない程度の乱雑さ。uuid のバイナリが入っていることに依存しない。
random_suffix() {
  suffix=$(od -An -N4 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n') || suffix=""
  printf '%s' "${suffix:-$$}"
}

new_window_id() {
  opened=$(date +%s) || return 1
  printf 'w%s-%s' "${opened}" "$(random_suffix)"
}

# ポインタを先に、窓を後に出す。間で止まると、ポインタは無い窓を指す。次の保持者はそれを窓が無いと読み、
# 開き直す。逆の順では、どこからも指されない窓がレポートに残り続ける。
open_window_locked() {
  close_window || return 1
  id=$(new_window_id) || return 1
  draft="${LOCK_HELD}/window.${lock_owner}"
  mkdir -p "${LOOP_DIR}/marks" && mkdir "${draft}" 2>/dev/null || return 1
  stamp_held "${draft}/openedAt" || return 1
  record_session_source "${draft}" || return 1
  if [ "${worker}" -eq 1 ]; then
    publish_held "${draft}/worker-root" "${REPO_ROOT}" || return 1
  fi
  publish_held "${CURRENT_FILE}" "${id}" || return 1
  mv "${draft}" "${LOOP_DIR}/marks/${id}" 2>/dev/null || return 1
  printf '%s' "${id}"
}

# 出ていく窓に打刻することが、窓を閉区間にする。これが無いと、どの窓も最後の段が無限へ伸び、
# その段の所要時間を計算できない。
close_window() {
  id=$(current_window_unsafe) || return 0
  dir="${LOOP_DIR}/marks/${id}"
  [ -d "${dir}" ] || return 0
  [ -f "${dir}/closedAt" ] || stamp_held "${dir}/closedAt"
}

# 現在の窓を読むだけで、無ければ開かない。診断や一覧のように「見るだけ」の経路が窓を作ってしまうと、
# 誰も打刻しない空の窓がレポートに残り続ける。
current_window_unsafe() {
  [ -f "${CURRENT_FILE}" ] || return 1
  id=$(cat "${CURRENT_FILE}")
  [ -n "${id}" ] && [ -d "${LOOP_DIR}/marks/${id}" ] || return 1
  printf '%s' "${id}"
}

is_window_closed() {
  [ -n "${1:-}" ] || return 1
  [ -f "${LOOP_DIR}/marks/$1/closedAt" ]
}

select_session() {
  case "$1" in
    ''|*[!a-zA-Z0-9_-]*) return 1 ;;
    *) session_id=$1 ;;
  esac
  session_client=$2
  worker_selector="${LOCAL_LOOP_DIR}/worker.${session_client}.${session_id}"
  if [ -f "${worker_selector}" ]; then
    select_worker_storage || return 1
  else
    select_session_paths
  fi
}

resolve_worker_storage() {
  common=$(git -C "${REPO_ROOT}" rev-parse --path-format=absolute --git-common-dir) || return 1
  slug=$(git -C "${REPO_ROOT}" remote get-url origin | normalize_origin) || return 1
  pushed=$(git -C "${REPO_ROOT}" remote get-url --push --all origin | normalize_origin) || return 1
  [ "${slug}" = "${pushed}" ] || return 1
  if [ -f "${worker_selector}" ] && [ "$(cat "${worker_selector}")" != "${slug}" ]; then
    return 1
  fi
}

select_worker_storage() {
  resolve_worker_storage || return 1
  LOOP_DIR="${common}/closed-loop-workers/${slug}/tmp/closed-loop"
  scope=$(printf '%s' "${REPO_ROOT}" | git -C "${REPO_ROOT}" hash-object --stdin) || return 1
  worker=1
  select_session_paths
}

normalize_origin() {
  node -e '
    const raw = require("node:fs").readFileSync(0, "utf8").trim();
    const match = /^(?:https:\/\/github\.com(?::443)?\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/|ssh:\/\/git@ssh\.github\.com:443\/)([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+?)((?:\.git)?\/?$)/i.exec(raw);
    if (!match || /\/\.{1,2}(?:\.git)?\/?$/i.test(raw)) process.exit(1);
    process.stdout.write(match[1].toLowerCase());
  '
}

select_session_paths() {
  session_key="${session_client}.${session_id}"
  if [ "${worker}" -eq 1 ]; then
    session_key="${scope}.${session_key}"
  fi
  CURRENT_FILE="${LOOP_DIR}/current.${session_key}"
  LOCK_DIR="${LOOP_DIR}/.rotate.${session_key}.slot"
  LEGACY_LOCK_DIR="${LOOP_DIR}/.rotate.${session_key}.lock"
}

record_session_source() {
  [ -n "${session_id}" ] || return 0
  source_file="$1/${session_client}"
  [ -n "${transcript_path}" ] || [ ! -f "${source_file}" ] || return 0
  publish_held "${source_file}" "${session_id}" "${transcript_path}"
}

read_session_hook() {
  hook_name=$1
  # シェルへ渡すのは改行を含まない 3 項目だけ。
  node -e '
    const fs = require("node:fs");
    const [event] = process.argv.slice(1);
    const names = {
      "session-start": "SessionStart",
      "pre-compact": "PreCompact",
      "session-end": "SessionEnd",
    };
    try {
      const data = JSON.parse(fs.readFileSync(0, "utf8"));
      if (data?.hook_event_name !== names[event] || typeof data.session_id !== "string" ||
          !/^[a-zA-Z0-9_-]+$/.test(data.session_id)) process.exit(0);
      const action = event === "session-start" ? data.source : data.trigger;
      const value = typeof action === "string" && /^[a-z-]+$/.test(action) ? action : "";
      const file = typeof data.transcript_path === "string" && /^\/[^\r\n\0]+\.jsonl$/.test(data.transcript_path)
        ? data.transcript_path : "";
      process.stdout.write(data.session_id + "\n" + value + "\n" + file);
    } catch {}
  ' "${hook_name}"
}

read_codex_window() {
  current=""
  [ -e "${CURRENT_FILE}" ] || return 0
  current=$(cat "${CURRENT_FILE}") || return 1
  case "${current}" in
    *[!a-zA-Z0-9_-]*) return 1 ;;
    w[0-9]*-*) ;;
    *) return 1 ;;
  esac
  if [ ! -d "${LOOP_DIR}/marks/${current}" ]; then
    current=""
    return 0
  fi
  source_file="${LOOP_DIR}/marks/${current}/codex"
  [ -f "${source_file}" ] && IFS= read -r owner <"${source_file}" && [ "${owner}" = "${session_id}" ]
}

unattributed() {
  mark_name=$1
  reason=$2
  case "${mark_name}" in
    --list|--window) exit 0 ;;
    *) : ;;
  esac
  if mkdir -p "${LOOP_DIR}" 2>/dev/null; then
    printf '%s %s %s\n' "$(date +%s)" "${mark_name}" "${reason}" >>"${LOOP_DIR}/unattributed.log" || :
  fi
  (printf '打刻していません: %s (%s)\n' "${mark_name}" "${reason}" >&2) || :
  case "${mark_name}" in
    --worker-* | --feedback-note | --phase-target) exit 1 ;;
    *) exit 0 ;;
  esac
}

select_direct_session() {
  requested_mark=$1
  if [ "${CLOSED_LOOP_CODEX:-}" != 1 ]; then
    claude_session=${NJBP_CLAUDE_SESSION_ID:-${CLAUDE_CODE_SESSION_ID:-}}
    if [ -n "${claude_session}" ]; then
      select_session "${claude_session}" claude || unattributed "${requested_mark}" invalid-id
      return 0
    fi
    [ -n "${CODEX_THREAD_ID+x}${CODEX_SESSION_ID+x}${CODEX_TOOL_CALL_ID:-}" ] || return 0
  fi
  thread=${CODEX_THREAD_ID:-}
  session=${CODEX_SESSION_ID:-}
  [ -n "${thread}${session}" ] || unattributed "${requested_mark}" missing-id
  if [ -n "${thread}" ] && [ -n "${session}" ] && [ "${thread}" != "${session}" ]; then
    unattributed "${requested_mark}" conflicting-ids
  fi
  select_session "${thread:-${session}}" codex || unattributed "${requested_mark}" invalid-id
}

read_window() {
  if [ "${session_client}" = codex ]; then
    read_codex_window
  else
    current=$(current_window_unsafe) || current=""
  fi
}

save_feedback_note() {
  CLOSED_LOOP_CODEX=1
  select_direct_session --feedback-note
  [ "${worker}" -eq 0 ] || unattributed --feedback-note worker-window
  read_window || unattributed --feedback-note invalid-pointer
  if [ -z "${current}" ] || is_window_closed "${current}"; then
    unattributed --feedback-note no-open-window
  fi
  expected_window=${current}

  input=$(umask 077; mktemp "${LOOP_DIR}/.feedback.XXXXXXXX") ||
    unattributed --feedback-note write-failed
  trap 'rm -f "${input}"; release_lock' EXIT
  head -c 4097 >"${input}" || unattributed --feedback-note write-failed
  [ -s "${input}" ] && [ "$(wc -c <"${input}")" -le 4096 ] ||
    unattributed --feedback-note invalid-note-size

  LOCK_ATTEMPTS=8
  acquire_lock || unattributed --feedback-note lock-timeout
  read_window || unattributed --feedback-note invalid-pointer
  if [ "${current}" != "${expected_window}" ] || is_window_closed "${current}"; then
    unattributed --feedback-note no-open-window
  fi

  note="${LOOP_DIR}/marks/${current}/feedbackNote"
  draft="${LOCK_HELD}/next.${lock_owner}"
  [ ! -L "${note}" ] && [ ! -d "${note}" ] ||
    unattributed --feedback-note invalid-note-file
  mv -f "${input}" "${draft}" || unattributed --feedback-note write-failed
  mv -f "${draft}" "${note}" || unattributed --feedback-note write-failed
}

# 閉じた窓に届いた打刻は、次の窓を開いてそこへ入れる。`closedAt` と `openedAt` は例外。
# 理由は [README](../README.md) を参照。
prepare_direct() {
  operation=$1
  current=""
  select_direct_session "${operation}"
  if [ "${operation}" = --phase-target ] && [ -z "${session_id}" ]; then
    unattributed "${operation}" missing-session-id
  fi
  if [ "${operation}" = --window ]; then
    read_window || exit 0
    [ -z "${current}" ] || return 0
  fi
  [ "${session_client}" != codex ] || LOCK_ATTEMPTS=8
  if ! mkdir -p "${LOOP_DIR}"; then
    [ "${operation}" != --phase-target ] || unattributed "${operation}" storage-unavailable
    exit 0
  fi
  acquire_lock || unattributed "${operation}" lock-timeout
  read_window || unattributed "${operation}" invalid-pointer
  if [ "${operation}" = --phase-target ] && [ "${target:-}" = none ] &&
    { [ -z "${current}" ] || is_window_closed "${current}"; }; then
    exit 0
  fi
  if [ -n "${current}" ]; then
    [ "${operation}" != --window ] && is_window_closed "${current}" || return 0
    [ "${operation}" != closedAt ] || exit 0
  fi
  [ "${worker}" -eq 0 ] || unattributed "${operation}" worker-window-closed
  current=$(open_window_locked) || unattributed "${operation}" open-failed
  [ "${operation}" != openedAt ] || exit 0
}

handle_session_hook() {
  hook_event=$1
  hook_client=$2
  command -v node >/dev/null 2>&1 || return 0
  fields=$(read_session_hook "${hook_event}" 2>/dev/null) || return 0
  {
    IFS= read -r hook_session || :
    IFS= read -r action || :
    IFS= read -r transcript_path || :
  } <<EOF
${fields}
EOF
  select_session "${hook_session}" "${hook_client}" || return 0
  if [ "${session_client}:${hook_event}" = "claude:session-start" ] && [ -n "${CLAUDE_ENV_FILE:-}" ]; then
    printf 'export NJBP_CLAUDE_SESSION_ID=%s\n' "${session_id}" >>"${CLAUDE_ENV_FILE}" || :
  fi
  LOCK_ATTEMPTS=8
  mkdir -p "${LOOP_DIR}"
  acquire_lock || return 0
  read_window || return 0
  if [ -n "${current}" ] && ! is_window_closed "${current}"; then
    record_session_source "${LOOP_DIR}/marks/${current}" || return 0
  fi

  case "${hook_event}:${action}" in
    session-end:*) close_window || : ;;
    session-start:clear|pre-compact:manual)
      if [ "${worker}" -eq 1 ]; then
        close_window || :
      else
        open_window_locked >/dev/null || :
      fi
      ;;
    session-start:startup|session-start:resume)
      if [ "${worker}" -eq 0 ] && { [ -z "${current}" ] || is_window_closed "${current}"; }; then
        open_window_locked >/dev/null || :
      fi
      ;;
    session-start:*)
      if [ "${worker}" -eq 0 ] && { [ -z "${current}" ] || { [ "${session_client}" = "codex" ] && is_window_closed "${current}"; }; }; then
        open_window_locked >/dev/null || :
      fi
      ;;
    *) : ;;
  esac
  release_lock
}

read_bound_source() {
  bound_window=$1
  [ -n "$bound_window" ] || return 0
  source="${LOOP_DIR}/marks/$bound_window/${session_client}"
  [ -f "${source}" ] || return 0
  {
    IFS= read -r bound || return 0
    if [ "${bound}" = "${session_id}" ]; then
      IFS= read -r transcript_path || :
    fi
  } <"${source}"
}

worker_task() {
  operation=$1
  target_window=${2:-}
  pr_number=${3:-}
  select_direct_session "${operation}"
  [ -n "${session_id}" ] || return 1
  umask 077

  if [ "${operation}" = --worker-start ] && [ "${worker}" -eq 0 ]; then
    mkdir -p "${LOCAL_LOOP_DIR}" && acquire_lock || return 1
    resolve_worker_storage || return 1
    previous=$(current_window_unsafe) || previous=''
    read_bound_source "${previous}"
    close_window || return 1
    publish_held "${worker_selector}" "${slug}" || return 1
    release_lock
    select_worker_storage || return 1
  fi

  [ "${worker}" -eq 1 ] || return 1
  mkdir -p "${LOOP_DIR}" && acquire_lock || return 1
  current=$(current_window_unsafe) || current=''
  if [ "${operation}" = --worker-start ]; then
    if [ -z "${current}" ] || is_window_closed "${current}"; then
      read_bound_source "${current}"
      current=$(open_window_locked) || return 1
    fi
    printf '%s\n' "${current}"
    return 0
  fi

  [ -n "${current}" ] && [ "${current}" = "$target_window" ] || return 1
  if [ "${operation}" = --worker-finish ]; then
    close_window || return 1
    mv "${worker_selector}" "${worker_selector}.finished"
    return
  fi

  ! is_window_closed "${current}" || return 1
  if [ "${operation}" = --worker-pr ]; then
    case "$pr_number" in
      ''|0*|*[!0-9]*) return 1 ;;
      *) publish_held "${LOOP_DIR}/marks/${current}/worker-pr" "$pr_number"; return ;;
    esac
  fi
  note="${LOCK_HELD}/next.${lock_owner}"
  head -c 4097 >"${note}" || return 1
  [ "$(wc -c <"${note}")" -le 4096 ] || return 1
  mv "${note}" "${LOOP_DIR}/marks/${current}/worker-note"
}

case "${1:-}" in
  --worker-start | --worker-note | --worker-pr | --worker-finish)
    case "$1:$#" in
      --worker-start:1 | --worker-note:2 | --worker-pr:3 | --worker-finish:2)
        if ! worker_task "$@"; then
          printf '%s\n' '担当窓を操作できません。セッション、窓 ID、所見のサイズを確認してください。' >&2
          exit 1
        fi
        ;;
      *) usage >&2; exit 2 ;;
    esac
    ;;
  -h | --help)
    usage
    ;;
  --names)
    for known in ${KNOWN_MARKS}; do printf '%s\n' "${known}"; done
    ;;
  --feedback-note)
    [ "$#" -eq 1 ] || exit 2
    save_feedback_note
    ;;
  --window)
    prepare_direct "$1"
    printf '%s\n' "${current}"
    ;;
  --phase-target)
    case "${2:-}:$#" in
      none:2)
        target=none
        ;;
      issue:3 | pr:3)
        case "$3" in
          ''|0*|*[!0-9]*) usage >&2; exit 2 ;;
          *)
            [ "${#3}" -le 10 ] || exit 2
            target="$2:$3"
            ;;
        esac
        ;;
      *)
        usage >&2
        exit 2
        ;;
    esac
    prepare_direct "$1"
    [ -n "${session_id}" ] || exit 1
    publish_held "${LOOP_DIR}/marks/${current}/phase-target" "${target}" || exit 1
    ;;
  --list)
    select_direct_session "$1"
    read_window || exit 0
    [ -n "${current}" ] || exit 0
    dir="${LOOP_DIR}/marks/${current}"
    [ -d "${dir}" ] || exit 0
    for known in ${KNOWN_MARKS}; do
      file="${dir}/${known}"
      [ -f "${file}" ] || continue
      while IFS= read -r epoch; do
        [ -n "${epoch}" ] && printf '%s %s\n' "${known}" "${epoch%% *}"
      done <"${file}"
    done
    ;;
  --hook)
    case "${3:-claude}" in
      claude|codex) handle_session_hook "${2:-}" "${3:-claude}" ;;
      *) : ;;
    esac
    exit 0
    ;;
  '')
    usage >&2
    exit 2
    ;;
  *)
    if is_known "$1"; then
      prepare_direct "$1"
      dir="${LOOP_DIR}/marks/${current}"
      target=
      case "$1" in
        openedAt | closedAt) ;;
        *)
          if [ -f "${dir}/phase-target" ]; then
            target=$(cat "${dir}/phase-target") || unattributed "$1" target-unreadable
            [ "${target}" != none ] || target=
          fi
          ;;
      esac
      stamp_held "${dir}/$1" "${target}" || unattributed "$1" stamp-failed
    else
      printf '知らない打刻です: %s\n' "$1" >&2
      printf '書ける名前: %s\n' "${KNOWN_MARKS}" >&2
      exit 2
    fi
    ;;
esac
