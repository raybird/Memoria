#!/usr/bin/env bash
# issue-50 步驟 1：localhost 先解析到 ::1 時，只聽 127.0.0.1 的伺服器連不連得上。
#
# 隔離方式：只用 bwrap 把自訂 hosts 檔唯讀綁到 /etc/hosts（只影響 bwrap 裡的行程），
# 不改這台機器的 /etc/hosts 或任何系統設定。bwrap 不另開網路 namespace，
# 所以 bwrap 外起的伺服器在裡面連得到。
#   環境 a：::1 localhost 在 127.0.0.1 localhost 前面
#   環境 b：只有 ::1 localhost
# 伺服器模式：
#   v4   只聽 127.0.0.1（改動後的行為）
#   dual 聽 ::（Node 預設 ipv6Only=false，等於改動前 listen(port) 的雙堆疊；對照組）
# 呼叫端：curl、Node fetch（SDK 的傳輸方式）、memoria adapter claude-code（真的走 SDK
# MemoriaClient；目標是只在該模式位址監聽的 node:net 轉發器，轉發到以現行程式啟動的
# memoria serve）。fetch 與 adapter 另以 --no-network-family-autoselection 跑一次（失敗對照組）。
#
# 用法：NODE_22_16=/path/to/node-22.16.0 bash run-probe.sh [輸出目錄]
# 需要先在 repo 根目錄 pnpm run build（使用 dist/cli.mjs）。
set -euo pipefail

PROBE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$PROBE_DIR/../../../.." && pwd)"
OUT_DIR="${1:-$(mktemp -d)}"
mkdir -p "$OUT_DIR"
NODE_NEW="$(command -v node)"
NODE_OLD="${NODE_22_16:-}"

command -v bwrap >/dev/null || { echo "bwrap not found; stop" >&2; exit 1; }
[ -f "$ROOT_DIR/dist/cli.mjs" ] || { echo "dist/cli.mjs missing; run pnpm run build" >&2; exit 1; }

NODES=("$NODE_NEW")
if [ -n "$NODE_OLD" ] && [ -x "$NODE_OLD" ]; then NODES=("$NODE_OLD" "$NODE_NEW"); else echo "NOTE: NODE_22_16 not given; only $("$NODE_NEW" --version)"; fi

TMP="$OUT_DIR/tmp"; mkdir -p "$TMP"
printf '::1 localhost\n127.0.0.1 localhost\n' >"$TMP/hosts-a"
printf '::1 localhost\n' >"$TMP/hosts-b"
RESULTS="$OUT_DIR/results.tsv"
printf 'env\tserver\tclient\tnode\tresult\tdetail\n' >"$RESULTS"

PIDS=()
cleanup() {
    for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
    for pid in "${PIDS[@]}"; do wait "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT

memoria() {
    env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME \
        MEMORIA_HOME="$TMP/home" MEMORIA_ADAPTER_STATE_DIR="$TMP/adapter-state" "$@"
}
in_env() { local hosts="$1"; shift; bwrap --dev-bind / / --ro-bind "$hosts" /etc/hosts -- "$@"; }
wait_ready() { # $1 log file
    for _ in $(seq 1 50); do grep -q '^ready' "$1" 2>/dev/null && return 0; sleep 0.1; done
    echo "server did not start: $1" >&2; cat "$1" >&2; exit 1
}
record() { printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$@" >>"$RESULTS"; }

base=$((30000 + RANDOM % 20000))
BACKEND=$base
# 現行程式的 memoria serve（監聽所有介面，資料是暫存資料夾）。只透過 127.0.0.1 存取。
memoria "$NODE_NEW" "$ROOT_DIR/dist/cli.mjs" init >"$TMP/init.log" 2>&1
# 不經 shell 函式直接以 env 啟動：env 會 exec 成 node，$! 才是伺服器本身的 PID（經函式背景化時 $! 是子 shell，關掉它 node 會留下來）。
env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME MEMORIA_HOME="$TMP/home" \
    "$NODE_NEW" "$ROOT_DIR/dist/cli.mjs" serve --port "$BACKEND" --json >"$TMP/backend.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 50); do curl -sf "http://127.0.0.1:$BACKEND/v1/health" >/dev/null 2>&1 && break; sleep 0.2; done
curl -sf "http://127.0.0.1:$BACKEND/v1/health" >/dev/null || { echo "backend failed"; cat "$TMP/backend.log"; exit 1; }
curl -sf -X POST "http://127.0.0.1:$BACKEND/v1/remember" -H 'Content-Type: application/json' \
    -d '{"timestamp":"2026-12-11T00:00:00Z","project":"probe","summary":"loopback probe seed","events":[{"event_type":"DecisionMade","timestamp":"2026-12-11T00:00:00Z","content":{"decision":"loopback probe seed decision"}}]}' >/dev/null

echo "== resolution" | tee "$OUT_DIR/resolution.txt"
for envname in a b; do
    {
        echo "-- env $envname: hosts file"; cat "$TMP/hosts-$envname"
        echo "-- env $envname: getent ahosts localhost"; in_env "$TMP/hosts-$envname" getent ahosts localhost || echo "(getent rc=$?)"
        for n in "${NODES[@]}"; do echo "-- env $envname: $("$n" --version) dns.lookup"; in_env "$TMP/hosts-$envname" "$n" "$PROBE_DIR/resolve.mjs"; done
    } | tee -a "$OUT_DIR/resolution.txt"
done

seq_id=0
for mode in v4 dual; do
    if [ "$mode" = v4 ]; then host=127.0.0.1; else host=::; fi
    port=$((base + 1 + seq_id * 2)); fwd=$((port + 1)); seq_id=$((seq_id + 1))
    "$NODE_NEW" "$PROBE_DIR/probe-server.mjs" http "$host" "$port" >"$TMP/http-$mode.log" 2>&1 &
    PIDS+=($!)
    "$NODE_NEW" "$PROBE_DIR/probe-server.mjs" forward "$host" "$fwd" "$BACKEND" >"$TMP/fwd-$mode.log" 2>&1 &
    PIDS+=($!)
    wait_ready "$TMP/http-$mode.log"; wait_ready "$TMP/fwd-$mode.log"
    echo "== server $mode: $(head -1 "$TMP/http-$mode.log"), forwarder $(head -1 "$TMP/fwd-$mode.log")"

    for envname in a b; do
        hosts="$TMP/hosts-$envname"
        # curl
        if out=$(in_env "$hosts" curl -sS -v --max-time 5 "http://localhost:$port/" 2>"$TMP/curl.err"); then
            record "$envname" "$mode" curl "-" OK "$out; $(grep -E '^\* +Trying|Connected to' "$TMP/curl.err" | tr '\n' ' ')"
        else
            record "$envname" "$mode" curl "-" FAIL "$(grep -E '^\* +Trying|^curl:|Failed|Immediate connect fail' "$TMP/curl.err" | tr '\n' ' ')"
        fi
        for n in "${NODES[@]}"; do
            v=$("$n" --version)
            for flag in "" "--no-network-family-autoselection"; do
                label=fetch; [ -n "$flag" ] && label=fetch-noauto
                # shellcheck disable=SC2086
                if out=$(in_env "$hosts" "$n" $flag "$PROBE_DIR/client-fetch.mjs" "http://localhost:$port/"); then
                    record "$envname" "$mode" "$label" "$v" OK "$out"
                else
                    record "$envname" "$mode" "$label" "$v" FAIL "$out"
                fi
                label=adapter; [ -n "$flag" ] && label=adapter-noauto
                sid="probe-$envname-$mode-$v-${flag:-auto}"
                payload="{\"hook_event_name\":\"UserPromptSubmit\",\"session_id\":\"$sid\",\"prompt\":\"loopback probe seed\"}"
                # shellcheck disable=SC2086
                out=$(echo "$payload" | in_env "$hosts" env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME \
                    MEMORIA_HOME="$TMP/home" MEMORIA_ADAPTER_STATE_DIR="$TMP/adapter-state" \
                    "$n" $flag "$ROOT_DIR/dist/cli.mjs" adapter claude-code --server "http://localhost:$fwd" --project probe 2>&1 || true)
                # adapter 是 fail-open：連不上時輸出 {} 且結束碼 0，所以以 additionalContext 是否帶出種子記憶判定。
                if echo "$out" | grep -q 'loopback probe seed decision'; then
                    record "$envname" "$mode" "$label" "$v" OK "additionalContext contains seed"
                else
                    record "$envname" "$mode" "$label" "$v" FAIL "output: $out"
                fi
            done
        done
    done
    echo "-- forwarder $mode accepted:"; grep -c 'accepted from' "$TMP/fwd-$mode.log" || true
    grep 'accepted from' "$TMP/fwd-$mode.log" | sort | uniq -c || true
done

echo "== results ($RESULTS)"
column -t -s $'\t' "$RESULTS" | cut -c1-220
