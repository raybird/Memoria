#!/usr/bin/env bash
# issue-51 SCN-003 與 DNS rebinding 的手動證據：對真的 memoria serve（預設 127.0.0.1）跑 browser-check.mjs，
# 前後比對 /v1/stats 的 sessions、events 與 knowledge 目錄（wiki 頁面）的檔案與修改時間。
#
# 用法（repo 根目錄，先 pnpm run build，並清掉指向真實資料的環境變數）：
#   env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST \
#     bash docs/issues/issue-51/probe/run-browser-check.sh OUTPUT_DIR
# 結束碼：0 表示三種跨來源寫入與 rebinding 的讀寫都回 403 且狀態沒變；1 表示有請求被接受或狀態變了。
# CI 沒有 Chrome，這支只在本機跑；自己起的 memoria 以 PID 關掉。
set -euo pipefail

OUT="${1:?usage: run-browser-check.sh OUTPUT_DIR (empty)}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
PROBE_DIR="$ROOT_DIR/docs/issues/issue-51/probe"
mkdir -p "$OUT"
if [ -n "$(ls -A "$OUT")" ]; then echo "output dir must be empty: $OUT" >&2; exit 2; fi
[ -f "$ROOT_DIR/dist/cli.mjs" ] || { echo "run pnpm run build first" >&2; exit 2; }

export MEMORIA_HOME="$OUT/memoria-home"
node "$ROOT_DIR/dist/cli.mjs" init >/dev/null
SERVER_PID=""
cleanup() { if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then kill "$SERVER_PID"; wait "$SERVER_PID" 2>/dev/null || true; fi; }
trap cleanup EXIT

node "$ROOT_DIR/dist/cli.mjs" serve --port 0 --json > "$OUT/serve.out" 2> "$OUT/serve.err" &
SERVER_PID=$!
for _ in $(seq 1 100); do [ -s "$OUT/serve.out" ] && break; sleep 0.1; done
PORT=$(node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8').split('\n')[0]).port))" "$OUT/serve.out")
echo "[browser] memoria serve pid=$SERVER_PID port=$PORT（$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8').split('\n')[0]).host)" "$OUT/serve.out")）"
ps -o pid=,args= -p "$SERVER_PID"
API="http://127.0.0.1:$PORT"

# 先建 wiki 頁面，被拒的 wiki/build 才有修改時間可比
curl -sf -X POST "$API/v1/wiki/build" >/dev/null
state() {
    local stats
    stats=$(curl -sf "$API/v1/stats" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write(d.data.sessions+'/'+d.data.events)")
    node -e "
const fs=require('fs'),path=require('path');const out=[];
const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else out.push(path.relative(process.argv[1],p)+'@'+fs.statSync(p).mtimeMs)}};
walk(process.argv[1]);process.stdout.write(process.argv[2]+' '+out.sort().join(','))" "$MEMORIA_HOME/knowledge" "$stats"
}
BEFORE=$(state)
node "$PROBE_DIR/browser-check.mjs" "$PORT" "$OUT/chrome" > "$OUT/browser-check.stdout"
AFTER=$(state)

echo "[browser] 送到 memoria 的請求（Chrome net log）："
node -e "
const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
for(const q of r.requests) console.log('  '+q.method+' '+q.url.replace(':'+r.api_port,':P')+'  Origin='+(q.origin??'（無）')+'  Host='+String(q.host).replace(':'+r.api_port,':P')+'  -> '+q.status_line);
console.log('[browser] 攻擊頁：'+JSON.stringify(r.attack_page_log)+' done='+r.attack_page_done);
console.log('[browser] rebinding：'+JSON.stringify(r.rebind));
console.log('[browser] Chrome pid='+r.chrome_pid+' 自行結束='+r.chrome_exited_by_itself+(r.error?' error='+r.error:''));
" "$OUT/chrome/browser-check.json"
echo "[browser] stats 與 knowledge 前：$BEFORE"
echo "[browser] stats 與 knowledge 後：$AFTER"
echo "[browser] 殘留 Chrome 行程："
ps -eo pid=,args= | grep -F -- "$OUT/chrome/chrome-profile" | grep -v -F grep || echo "  （無）"

cleanup
SERVER_PID=""

node -e "
const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
const fail=[];
const want=['fetch-nocors-textplain','fetch-nocors-nobody','form-textplain','rebind-navigate','rebind-get','rebind-post-json'];
for(const v of want){const q=r.requests.filter(x=>x.url.includes('via='+v));if(!q.length)fail.push(v+'：net log 沒有這個請求');for(const x of q)if(!/^HTTP\/1\.1 403/.test(x.status_line??''))fail.push(v+'：'+x.status_line)}
if(r.rebind?.get_status!==403)fail.push('rebinding 的 GET 讀到狀態 '+r.rebind?.get_status);
if(process.argv[2]!==process.argv[3])fail.push('stats 或 wiki 頁面改變了');
if(fail.length){for(const f of fail)console.error('FAIL '+f);process.exit(1)}
console.error('OK 三種跨來源寫入與 rebinding 的讀寫都回 403，stats 與 wiki 頁面沒有改變');
" "$OUT/chrome/browser-check.json" "$BEFORE" "$AFTER"
