#!/usr/bin/env bash
# HTTP contract coverage for endpoints not exercised by other tests:
#   GET /v1/sessions/:id/summary, POST/GET /v1/sources, POST /v1/wiki/build,
#   POST /v1/wiki/file-query, POST /v1/wiki/lint — plus their 400/404 error paths.
# Also covers the address `serve` binds (issue-50: 127.0.0.1 by default, --host / MEMORIA_HOST).
# Also covers the plain-mode request guard (issue-51: Origin / Host -> 403, non-JSON body -> 415).
# Also covers the SDK read methods behind these routes (summarizeSession, listSources).

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
PORT=$((20000 + RANDOM % 10000))
SERVER_URL="http://localhost:${PORT}"
SERVER_PID=""

BIND_PIDS=""
cleanup() {
    [ -n "${SERVER_PID:-}" ] && kill "$SERVER_PID" 2>/dev/null || true
    for pid in $BIND_PIDS; do kill "$pid" 2>/dev/null || true; done
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "[http] start server"
# MEMORIA_MAX_BODY_BYTES kept small so the 413 oversized-body case below stays cheap.
MEMORIA_HOME="$TMP_DIR/home" MEMORIA_PORT="$PORT" MEMORIA_MAX_BODY_BYTES=2048 "$ROOT_DIR/cli" setup --serve --json >"$TMP_DIR/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 30); do curl -sf "$SERVER_URL/v1/health" >/dev/null 2>&1 && break; sleep 0.2; done
curl -sf "$SERVER_URL/v1/health" >/dev/null || { echo "[http] server failed to start"; cat "$TMP_DIR/server.log"; exit 1; }

assert_ok() {
    node -e "const d=JSON.parse(process.argv[1]); if(!d||d.ok!==true){throw new Error('expected ok=true, got: '+process.argv[1])}" "$1"
}
assert_status() {
    local want="$1"; shift
    local code
    code=$(curl -s -o /dev/null -w '%{http_code}' "$@")
    [ "$code" = "$want" ] || { echo "  ✗ expected HTTP $want, got $code"; exit 1; }
}

echo "[http] POST /v1/remember -> capture session id"
REMEMBER=$(curl -sf -X POST "$SERVER_URL/v1/remember" -H 'Content-Type: application/json' \
    -d '{"project":"http","summary":"HTTP contract test session","events":[{"event_type":"DecisionMade","timestamp":"2026-06-01T00:00:00Z","content":{"decision":"cover HTTP endpoints with tests"}}]}')
assert_ok "$REMEMBER"
SID=$(node -e "process.stdout.write(String(JSON.parse(process.argv[1]).data.sessionId))" "$REMEMBER")
echo "  session_id=$SID"

echo "[http] GET /v1/sessions/:id/summary"
SUMMARY=$(curl -sf "$SERVER_URL/v1/sessions/$SID/summary")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok || d.data.sessionId!=='$SID' || !(d.data.eventCount>=1)){throw new Error('bad summary: '+process.argv[1])}" "$SUMMARY"
echo "  summary ok (eventCount>=1)"

echo "[http] GET /v1/sessions/:id/summary (unknown -> 404)"
assert_status 404 "$SERVER_URL/v1/sessions/does-not-exist-xyz/summary"
echo "  404 ok"

echo "[http] GET /v1/brief (issue-13)"
# The endpoint exists so a sidecar deployment can read the brief without shipping the CLI. Two
# properties carry that: the markdown must come from Memoria (a caller re-rendering BriefData would
# be a second renderer free to drift from the CLI's), and the server must NOT write BRIEF.md — in
# that deployment the knowledge dir belongs to the server container, not the agent asking for it.
# days spans the seeded event deliberately: the fixture's decision is dated well outside the 30-day
# default, so a content assertion on a plain GET would only be testing the window, not the endpoint.
BRIEF=$(curl -sf "$SERVER_URL/v1/brief?days=3650")
assert_ok "$BRIEF"
node -e "
const d=JSON.parse(process.argv[1]);
if(!Array.isArray(d.data.decisions)) throw new Error('structured brief missing decisions[]');
if(typeof d.data.markdown!=='string'||!d.data.markdown.includes('# Memoria Brief')) throw new Error('rendered markdown missing');
if(!d.data.markdown.includes('cover HTTP endpoints with tests')) throw new Error('brief did not pick up the seeded decision');
if(!d.data.decisions.some(x=>x.decision.includes('cover HTTP endpoints with tests'))) throw new Error('structured half disagrees with the markdown half');
if(typeof d.meta.latency_ms!=='number'||!Array.isArray(d.meta.evidence)) throw new Error('MemoriaResult envelope not preserved');
" "$BRIEF"
[ ! -e "$TMP_DIR/home/knowledge/BRIEF.md" ] || { echo "  ✗ GET must not write BRIEF.md"; exit 1; }
echo "  structured + markdown agree, nothing written"

echo "[http] GET /v1/brief?project= filters, bad params -> 400"
SCOPED=$(curl -sf "$SERVER_URL/v1/brief?project=http&days=30&top_k=5")
node -e "
const d=JSON.parse(process.argv[1]);
if(d.data.project!=='http') throw new Error('project filter not applied');
if(d.data.days!==30) throw new Error('days not applied');
" "$SCOPED"
assert_status 400 "$SERVER_URL/v1/brief?days=0"
assert_status 400 "$SERVER_URL/v1/brief?days=abc"
assert_status 400 "$SERVER_URL/v1/brief?top_k=-1"
echo "  filters applied, invalid days/top_k rejected"

echo "[http] POST /v1/sources"
SRCFILE="$TMP_DIR/note.md"
printf '# Research Note\n\nMemoria HTTP source ingest coverage.\n' > "$SRCFILE"
SRC=$(curl -sf -X POST "$SERVER_URL/v1/sources" -H 'Content-Type: application/json' -d "{\"filePath\":\"$SRCFILE\",\"title\":\"HTTP Note\"}")
assert_ok "$SRC"
echo "  source added"

echo "[http] POST /v1/sources (missing filePath -> 400)"
assert_status 400 -X POST "$SERVER_URL/v1/sources" -H 'Content-Type: application/json' -d '{}'
echo "  400 ok"

echo "[http] GET /v1/sources"
LIST=$(curl -sf "$SERVER_URL/v1/sources")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok || !Array.isArray(d.data) || d.data.length<1){throw new Error('expected >=1 source: '+process.argv[1])}" "$LIST"
echo "  list ok (>=1)"

echo "[http] POST /v1/wiki/build"
assert_ok "$(curl -sf -X POST "$SERVER_URL/v1/wiki/build")"
echo "  wiki build ok"

echo "[http] POST /v1/wiki/file-query"
assert_ok "$(curl -sf -X POST "$SERVER_URL/v1/wiki/file-query" -H 'Content-Type: application/json' -d '{"query":"HTTP endpoints","title":"HTTP Coverage Brief","kind":"synthesis"}')"
echo "  file-query ok"

echo "[http] POST /v1/wiki/file-query (missing query -> 400)"
assert_status 400 -X POST "$SERVER_URL/v1/wiki/file-query" -H 'Content-Type: application/json' -d '{"title":"x"}'
echo "  400 ok"

echo "[http] POST /v1/wiki/lint"
assert_ok "$(curl -sf -X POST "$SERVER_URL/v1/wiki/lint" -H 'Content-Type: application/json' -d '{}')"
echo "  wiki lint ok"

echo "[http] Zod boundary rejects malformed bodies with 400"
# wrong type on a required field (query as number) — old hand-validation only checked presence
assert_status 400 -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":123}'
# invalid enum value for recall mode
assert_status 400 -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"x","mode":"bogus"}'
# wrong type on a nested field (events must be an array)
assert_status 400 -X POST "$SERVER_URL/v1/remember" -H 'Content-Type: application/json' -d '{"events":"not-an-array"}'
echo "  malformed bodies rejected (400)"

# issue-35 SCN-006: the same meta a CLI caller gets. The server and the CLI share MemoriaCore, so the
# check is that both entry points report the same project_known for the same query and home.
echo "[http] issue-35 SCN-006 POST /v1/recall 帶 project_known，與 CLI 相同"
for PROJ35 in http no-such-project; do
    HTTP35=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' \
        -d "{\"query\":\"HTTP contract test session\",\"mode\":\"keyword\",\"project\":\"$PROJ35\"}")
    CLI35=$(MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" recall "HTTP contract test session" --mode keyword --project "$PROJ35" --json)
    node -e "
const h=JSON.parse(process.argv[1]).meta, c=JSON.parse(process.argv[2]).meta;
const want=process.argv[3]==='http';
if(h.project_known!==want) throw new Error('HTTP project=$PROJ35 project_known 應為 '+want+'，實際 '+h.project_known);
if(c.project_known!==h.project_known) throw new Error('CLI 與 HTTP 的 project_known 不同：'+c.project_known+' vs '+h.project_known);
" "$HTTP35" "$CLI35" "$PROJ35"
done
HTTP35=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"HTTP contract test session","mode":"keyword"}')
node -e "const m=JSON.parse(process.argv[1]).meta; if('project_known' in m||'vector_hits' in m) throw new Error('沒帶 project 的 keyword recall 不應有新欄位')" "$HTTP35"
echo "  有記憶 -> true、沒有記憶 -> false，CLI 相同；沒帶 project 時沒有欄位"

echo "[http] POST /v1/recall/:id/outcome writes utility back (UFL)"
RID=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"HTTP contract test session","mode":"keyword"}' | node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8')).meta.recall_id||''))")
[ -n "$RID" ] || { echo "  ✗ recall did not return a recall_id"; exit 1; }
OUT=$(curl -sf -X POST "$SERVER_URL/v1/recall/$RID/outcome" -H 'Content-Type: application/json' -d '{"signal":"reuse","utility_score":0.75}')
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.data.updated!==true) throw new Error('outcome not applied: '+process.argv[1])" "$OUT"
curl -sf "$SERVER_URL/v1/telemetry/recall?window=P7D&limit=50" | node -e "
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
const row=d.data.rows.find(r=>r.id==='$RID');
if(!row) throw new Error('telemetry row missing for $RID');
if(row.utility_score!==0.75||row.outcome_kind!=='reuse'||!row.observed_at) throw new Error('utility not persisted: '+JSON.stringify(row));
"
curl -sf "$SERVER_URL/v1/telemetry/recall?window=P7D&limit=50&zero_utility=true" | node -e "
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
if(d.data.rows.some(r=>r.id==='$RID')) throw new Error('zero_utility listed a recall scored 0.75');
if(d.data.calibration) throw new Error('zero_utility must not report calibration over failures only');
"
echo "  outcome persisted (utility_score=0.75)"
echo "[http] telemetry exposes confidence×utility calibration (UFL Phase 2)"
curl -sf "$SERVER_URL/v1/telemetry/recall?window=P7D&limit=50" | node -e "
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
const cal=d.data.calibration;
if(!cal) throw new Error('telemetry calibration missing after outcome write');
if(cal.scoredQueries<1) throw new Error('expected scoredQueries>=1, got '+cal.scoredQueries);
if(!Array.isArray(cal.buckets)||cal.buckets.length<1) throw new Error('expected at least one calibration bucket');
const b=cal.buckets[0];
if(typeof b.meanConfidence!=='number'||typeof b.meanUtility!=='number'||typeof b.count!=='number') throw new Error('bucket shape wrong: '+JSON.stringify(b));
"
echo "[http] stats exposes calibration under recallRouting"
curl -sf "$SERVER_URL/v1/stats" | node -e "
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
const cal=d.data.recallRouting && d.data.recallRouting.calibration;
if(!cal||cal.scoredQueries<1) throw new Error('stats calibration missing/empty after outcome write');
"
echo "  calibration exposed (stats + telemetry)"
echo "[http] outcome hits[] accrue per-memory utility (UFL Phase 3)"
RID2=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"HTTP contract test session","mode":"keyword"}' | node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8')).meta.recall_id||''))")
[ -n "$RID2" ] || { echo "  ✗ no recall_id for phase-3 attribution"; exit 1; }
curl -sf -X POST "$SERVER_URL/v1/recall/$RID2/outcome" -H 'Content-Type: application/json' -d "{\"signal\":\"reuse\",\"utility_score\":0.4,\"hits\":[{\"id\":\"$SID\",\"utility_score\":0.4}]}" >/dev/null
node -e "
const D=require('$ROOT_DIR/scripts/lib/sqlite.cjs'); const db=new D('$TMP_DIR/home/.memory/sessions.db',{readonly:true});
const row=db.prepare('SELECT observations, utility_sum FROM memory_utility WHERE ref_id = ?').get('$SID');
db.close();
if(!row||row.observations<1) throw new Error('memory_utility not accrued for $SID: '+JSON.stringify(row));
if(Math.abs(row.utility_sum-0.4)>1e-9) throw new Error('utility_sum wrong: '+JSON.stringify(row));
"
echo "  per-memory utility accrued (memory_utility ref=$SID)"
echo "[http] explicit signal is high-fidelity + kept separate from reuse (UFL Phase 3(a))"
RID3=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"HTTP contract test session","mode":"keyword"}' | node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8')).meta.recall_id||''))")
OUT3=$(curl -sf -X POST "$SERVER_URL/v1/recall/$RID3/outcome" -H 'Content-Type: application/json' -d "{\"signal\":\"explicit\",\"used\":true,\"hits\":[{\"id\":\"$SID\",\"utility_score\":1}]}")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.data.updated!==true) throw new Error('explicit outcome not applied: '+process.argv[1])" "$OUT3"
node -e "
const D=require('$ROOT_DIR/scripts/lib/sqlite.cjs'); const db=new D('$TMP_DIR/home/.memory/sessions.db',{readonly:true});
const mu=db.prepare('SELECT observations, utility_sum, explicit_observations, explicit_sum FROM memory_utility WHERE ref_id = ?').get('$SID');
const tel=db.prepare('SELECT outcome_kind FROM recall_telemetry WHERE id = ?').get('$RID3');
db.close();
if(!mu||mu.explicit_observations!==1||Math.abs(mu.explicit_sum-1)>1e-9) throw new Error('explicit not accrued to its own columns: '+JSON.stringify(mu));
if(mu.observations!==1) throw new Error('explicit must NOT be mixed into reuse columns (observations should stay 1): '+JSON.stringify(mu));
if(!tel||tel.outcome_kind!=='explicit') throw new Error('telemetry outcome_kind should be explicit: '+JSON.stringify(tel));
"
echo "  explicit accrued separately (explicit_observations=1, reuse observations still 1)"
echo "[http] unknown recall id -> ok:true, updated:false (no-op)"
curl -sf -X POST "$SERVER_URL/v1/recall/rt_does_not_exist/outcome" -H 'Content-Type: application/json' -d '{"signal":"reuse","utility_score":0.5}' | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(!d.ok||d.data.updated!==false) throw new Error('expected no-op ok:true updated:false')"
echo "  no-op ok"
echo "[http] outcome missing required 'signal' -> 400"
assert_status 400 -X POST "$SERVER_URL/v1/recall/$RID/outcome" -H 'Content-Type: application/json' -d '{"utility_score":0.5}'
echo "  400 ok"

echo "[http] oversized body rejected with 413 (MAX_BODY_BYTES=2048)"
BIG=$(node -e "process.stdout.write('{\"query\":\"'+'x'.repeat(4096)+'\"}')")
assert_status 413 -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d "$BIG"
echo "  413 ok"

echo "[http] health survives a write from another process (issue-14)"
# The regression this pins: better-sqlite3 caches connection-level state that a cross-process write
# should invalidate and does not, so the long-lived server handle begins reporting the FTS5 index as
# malformed for a database that is fine — permanently, until restart. Routine maintenance (one CLI
# write into the same home) was enough to make /v1/health claim corruption forever.
#
# It also guards the fix from being "optimised" away: runVerify's integrity check must keep opening
# its own connection and closing it. Pool that connection and this test goes red again, which is the
# only thing standing between a future reader and a very reasonable-looking performance tidy-up.
HEALTH_BEFORE=$(curl -sf "$SERVER_URL/v1/health")
assert_ok "$HEALTH_BEFORE"
MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" remember "外部行程寫入，用來觸發 issue-14" --project http >/dev/null 2>&1
HEALTH_AFTER=$(curl -sf "$SERVER_URL/v1/health")
node -e "
const d = JSON.parse(process.argv[1])
const integrity = d.data.checks.find((c) => c.id === 'db_integrity')
if (!integrity) throw new Error('db_integrity check missing entirely')
if (integrity.status !== 'pass') {
  throw new Error('db_integrity turned to ' + integrity.status + ' after an external write: ' + integrity.detail)
}
if (!d.ok) throw new Error('health went unhealthy after an external write: ' + JSON.stringify(d.data.checks.filter(c => c.status !== 'pass')))
" "$HEALTH_AFTER"
echo "  db_integrity still passes after an external writer touched the same DB"

echo "[http] issue-32 SCN-002: POST /v1/recall 的狀態類 hit 帶 verify，一般 hit 沒有"
VERIFY32="git log main --oneline -1"
MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" remember "http 的 release 分支已併入 main" --project http32 --verify "$VERIFY32" >/dev/null
MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" remember "http 的 release 流程改用 release.sh" --project http32 >/dev/null
RECALL32=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"http release","project":"http32","mode":"keyword","top_k":10}')
node -e "
const d = JSON.parse(process.argv[1]); const want = process.argv[2];
const state = d.data.filter((h) => h.snippet.includes('已併入 main'));
const plain = d.data.filter((h) => !h.snippet.includes('已併入 main'));
if (state.length === 0 || plain.length === 0) throw new Error('fixture not recalled: ' + JSON.stringify(d.data.map((h) => h.snippet)));
for (const h of state) if (h.verify !== want) throw new Error('state hit verify mismatch: ' + JSON.stringify(h));
for (const h of plain) if ('verify' in h) throw new Error('plain hit must not carry verify: ' + JSON.stringify(h));
" "$RECALL32" "$VERIFY32"
echo "  state hit carries verify verbatim, plain hit carries none"

echo "[http] issue-32 SCN-002: GET /v1/brief 的 markdown 含查證行，資料項帶 verify"
BRIEF32=$(curl -sf "$SERVER_URL/v1/brief?project=http32&days=30")
node -e "
const d = JSON.parse(process.argv[1]).data; const want = process.argv[2];
const dec = d.decisions.find((x) => x.decision.includes('已併入 main'));
if (!dec || dec.verify !== want) throw new Error('decision item lacks verify: ' + JSON.stringify(dec));
const plain = d.decisions.find((x) => x.decision.includes('release.sh'));
if (!plain || 'verify' in plain) throw new Error('plain decision must not carry verify: ' + JSON.stringify(plain));
const line = '  - 截至 ' + dec.timestamp.slice(0, 10) + '；據以行動前先跑 \`' + want + '\`';
if (!d.markdown.split('\n').includes(line)) throw new Error('markdown lacks the verify line: ' + line + '\n' + d.markdown);
" "$BRIEF32" "$VERIFY32"
echo "  markdown and structured item both carry the command"

echo "[http] issue-32 SCN-006: 伺服器回應 recall 與 brief 時不執行查證命令"
RAN_HTTP="$TMP_DIR/ran-http"
sh -c "touch $RAN_HTTP"
[ -e "$RAN_HTTP" ] || { echo "  ✗ 對照組沒有建出檔案，斷言無效"; exit 1; }
rm -f "$RAN_HTTP"
MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" remember "http 的 staging 已部署 v2" --project http32 --verify "touch $RAN_HTTP" >/dev/null
for mode in keyword tree hybrid; do
    assert_ok "$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d "{\"query\":\"http staging\",\"project\":\"http32\",\"mode\":\"$mode\"}")"
done
assert_ok "$(curl -sf "$SERVER_URL/v1/brief?project=http32&days=30")"
assert_ok "$(curl -sf "$SERVER_URL/v1/brief")"
[ ! -e "$RAN_HTTP" ] || { echo "  ✗ 伺服器執行了查證命令"; exit 1; }
echo "  /v1/recall（三種模式）與 /v1/brief 之後檔案不存在；對照組會建出"

echo "[http] issue-54 SCN-010: POST /v1/recall 的 hit 帶 supersedes_count，沒取代過的沒有"
note54() { MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" remember "$@" --project http54 --json | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.sessionId)"; }
A54=$(note54 "http54 逾時設為十五分鐘")
B54=$(note54 "http54 逾時改成三十分鐘" --supersedes "$A54")
C54=$(note54 "http54 逾時改成六十分鐘" --supersedes "$B54")
D54=$(note54 "http54 逾時的提示文字由前端決定")
for mode in keyword tree hybrid; do
    RECALL54=$(curl -sf -X POST "$SERVER_URL/v1/recall" -H 'Content-Type: application/json' -d "{\"query\":\"http54 逾時\",\"project\":\"http54\",\"mode\":\"$mode\"}")
    node -e "
const [recall, c, d] = process.argv.slice(1); const hits = JSON.parse(recall).data;
const seen = hits.map((h) => h.id + ':' + ('supersedes_count' in h ? h.supersedes_count : 'absent')).sort();
const want = [c + ':2', d + ':absent'].sort();
if (JSON.stringify(seen) !== JSON.stringify(want)) throw new Error('want ' + want + ', got ' + seen);
" "$RECALL54" "$C54" "$D54"
done
echo "  三種模式都只回現行的兩則，取代過兩則的帶 2，另一則沒有欄位"

echo "[http] issue-38 GET /v1/brief 的 repository 帶 unscanned_tags，markdown 點名未掃描的 tag"
REPO38="$TMP_DIR/http38"; git init -q "$REPO38"
git -C "$REPO38" -c user.name=memoria-test -c user.email=test@memoria.local commit -q --allow-empty -m "init http38"
assert_ok "$(curl -sf -X POST "$SERVER_URL/v1/repos" -H 'Content-Type: application/json' -d "{\"path\":\"$REPO38\",\"name\":\"http38\"}")"
git -C "$REPO38" -c user.name=memoria-test -c user.email=test@memoria.local tag -a v3.8.0 -m "release 3.8.0"
BRIEF38=$(curl -sf "$SERVER_URL/v1/brief")
node -e "
const d = JSON.parse(process.argv[1]).data;
const repo = d.repositories.find((r) => r.repository === 'http38');
if (!repo || JSON.stringify(repo.unscanned_tags) !== '[\"v3.8.0\"]') throw new Error('unscanned_tags wrong: ' + JSON.stringify(repo));
if (!d.markdown.split('\n').some((l) => l.startsWith('- **http38**') && l.includes('未掃描 tag: v3.8.0'))) throw new Error('markdown does not name the tag:\n' + d.markdown);
" "$BRIEF38"
echo "  structured unscanned_tags and markdown agree"

echo "[http] issue-43 AC-1: top_k 必須是 1～100 的整數"
# Prints "<status> <error>" for a POST; the body is JSON with `error` on a 400.
post43() { curl -s -w '\n%{http_code}' -X POST "$SERVER_URL/v1/$1" -H 'Content-Type: application/json' -d "$2" \
    | node -e "const l=require('fs').readFileSync(0,'utf8').trimEnd().split('\n');const code=l.pop();let e='';try{e=JSON.parse(l.join('\n')).error??''}catch{};process.stdout.write(code+' '+e)"; }
get43() { curl -s -w '\n%{http_code}' "$SERVER_URL/v1/$1" \
    | node -e "const l=require('fs').readFileSync(0,'utf8').trimEnd().split('\n');const code=l.pop();let e='';try{e=JSON.parse(l.join('\n')).error??''}catch{};process.stdout.write(code+' '+e)"; }
names_range() { case "$1" in 400\ *top_k*1*100*) return 0 ;; *) return 1 ;; esac; }
for BAD in -1 0 2.5 101; do
    for EP in "recall|{\"query\":\"http\",\"top_k\":$BAD}" "wiki/file-query|{\"query\":\"HTTP endpoints\",\"title\":\"t43\",\"top_k\":$BAD}"; do
        OUT=$(post43 "${EP%%|*}" "${EP#*|}")
        names_range "$OUT" || { echo "  ✗ POST /v1/${EP%%|*} top_k=$BAD: want 400 naming top_k and 1–100, got: $OUT"; exit 1; }
    done
done
for BAD in -1 0 2.5 101 abc; do
    OUT=$(get43 "brief?top_k=$BAD")
    names_range "$OUT" || { echo "  ✗ GET /v1/brief?top_k=$BAD: want 400 naming top_k and 1–100, got: $OUT"; exit 1; }
done
for OK in 1 100; do
    for EP in "recall|{\"query\":\"http\",\"top_k\":$OK}" "wiki/file-query|{\"query\":\"HTTP endpoints\",\"title\":\"t43-$OK\",\"top_k\":$OK}"; do
        OUT=$(post43 "${EP%%|*}" "${EP#*|}")
        [ "${OUT%% *}" = "200" ] || { echo "  ✗ POST /v1/${EP%%|*} top_k=$OK: want 200, got: $OUT"; exit 1; }
    done
    OUT=$(get43 "brief?top_k=$OK"); [ "${OUT%% *}" = "200" ] || { echo "  ✗ GET /v1/brief?top_k=$OK: want 200, got: $OUT"; exit 1; }
done
for EP in 'recall|{"query":"http"}' 'wiki/file-query|{"query":"HTTP endpoints","title":"t43-none"}'; do
    OUT=$(post43 "${EP%%|*}" "${EP#*|}")
    [ "${OUT%% *}" = "200" ] || { echo "  ✗ POST /v1/${EP%%|*} without top_k: want 200, got: $OUT"; exit 1; }
done
OUT=$(get43 "brief"); [ "${OUT%% *}" = "200" ] || { echo "  ✗ GET /v1/brief without top_k: want 200, got: $OUT"; exit 1; }
echo "  -1、0、2.5、101（與 brief 的 abc）回 400 並指出 top_k 與 1～100；1、100、省略照常 200"

# ---------------------------------------------------------------------------------------------------
# issue-50: which address `serve` binds. The default must keep the unauthenticated API off the network;
# --host / MEMORIA_HOST open it on purpose. Reachability is probed from this machine's own non-loopback
# IPv4 address (LAN_IP): before issue-50 plain `serve` listened on every interface and LAN_IP answered.
# Listening sockets are read with `ss` (E2E runs on Linux only), and every server started here is
# checked to be the process `ss` reports, so cleanup stops exactly what this script started.
echo "[http] issue-50 綁定位址"
LAN_IP=$(node -e "const n=require('os').networkInterfaces();const a=Object.values(n).flat().find(i=>i&&i.family==='IPv4'&&!i.internal);process.stdout.write(a?a.address:'')")
[ -n "$LAN_IP" ] || { echo "  ✗ 找不到非 loopback 的 IPv4 位址，無法驗證只監聽 127.0.0.1（issue-50 SCN-001 的 Background）"; exit 1; }
command -v ss >/dev/null || { echo "  ✗ 需要 ss（iproute2）讀取監聽中的 socket"; exit 1; }
echo "  LAN_IP=$LAN_IP"
BIND_HOME="$TMP_DIR/bind-home"
MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" init >/dev/null
BPORT=$((PORT + 1000))
WARN50='這個位址沒有認證，連得到的人都能讀寫記憶'

listeners() { ss -ltnH "sport = :$1" | awk '{print $4}' | sort | tr '\n' ' ' | sed 's/ $//'; }
listener_pids() { ss -ltnpH "sport = :$1" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u | tr '\n' ' ' | sed 's/ $//'; }
# bind_start NAME PORT CMD...: start CMD in the background (CMD is env/cli, both exec node, so $! is the
# server itself) and wait until something listens on PORT or the process exits.
bind_start() {
    local name="$1" port="$2"; shift 2
    "$@" </dev/null >"$TMP_DIR/$name.out" 2>"$TMP_DIR/$name.err" &
    BIND_PID=$!
    BIND_PIDS="$BIND_PIDS $BIND_PID"
    for _ in $(seq 1 300); do
        [ -n "$(listeners "$port")" ] && break
        kill -0 "$BIND_PID" 2>/dev/null || break
        sleep 0.1
    done
    [ -n "$(listeners "$port")" ] || { echo "  ✗ $name: port $port 沒有開始監聽"; cat "$TMP_DIR/$name.out" "$TMP_DIR/$name.err"; exit 1; }
    [ "$(listener_pids "$port")" = "$BIND_PID" ] || { echo "  ✗ $name: port $port 的監聽行程是 $(listener_pids "$port")，不是剛啟動的 $BIND_PID"; exit 1; }
    for _ in $(seq 1 50); do curl -s -o /dev/null --max-time 1 "$(probe_url "$port")" && break; sleep 0.1; done
}
probe_url() { local l; l=$(listeners "$1"); case "$l" in *"[::1]"*) echo "http://[::1]:$1/v1/health" ;; *) echo "http://127.0.0.1:$1/v1/health" ;; esac; }
bind_stop() { kill "$BIND_PID" 2>/dev/null || true; wait "$BIND_PID" 2>/dev/null || true; }
expect_listeners() { local got; got=$(listeners "$1"); [ "$got" = "$2" ] || { echo "  ✗ $3: 監聽中的 socket 應為「$2」，實際「$got」"; exit 1; }; }
expect_http() { local code; code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$2" || true); [ "$code" = "$1" ] || { echo "  ✗ $3: $2 應回 $1，實際 $code"; exit 1; }; }
expect_refused() { local rc=0; curl -s -o /dev/null --max-time 3 "$1" || rc=$?; [ "$rc" = 7 ] || { echo "  ✗ $2: $1 應連線被拒（curl 結束碼 7），實際結束碼 $rc"; exit 1; }; }
expect_in() { grep -qF -- "$2" "$1" || { echo "  ✗ $3: $1 應包含「$2」"; cat "$1"; exit 1; }; }
expect_not_in() { ! grep -qF -- "$2" "$1" || { echo "  ✗ $3: $1 不應包含「$2」"; cat "$1"; exit 1; }; }
expect_json_lines() { node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').split('\n').filter(Boolean);if(!l.length)throw new Error('stdout 沒有任何一行');for(const x of l)JSON.parse(x)" "$1" || { echo "  ✗ $2: stdout 有不是 JSON 的行"; cat "$1"; exit 1; }; }
expect_serve_host() { node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').split('\n').filter(Boolean).map(x=>JSON.parse(x));const s=l.find(x=>x.step==='serve');if(!s)throw new Error('沒有 serve 步驟');if(s.host!==process.argv[2])throw new Error('serve 步驟的 host 是 '+JSON.stringify(s.host)+'，應為 '+process.argv[2]);if(s.port!==Number(process.argv[3]))throw new Error('port 不符')" "$1" "$2" "$3" || { echo "  ✗ $4"; exit 1; }; }

echo "[http] issue-50 SCN-001 不指定位址時只監聽 127.0.0.1"
BPORT=$((BPORT + 1)); P=$BPORT
bind_start scn001 "$P" env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --port "$P"
expect_refused "http://$LAN_IP:$P/v1/health" SCN-001
expect_listeners "$P" "127.0.0.1:$P" SCN-001
expect_http 200 "http://127.0.0.1:$P/v1/health" SCN-001
expect_in "$TMP_DIR/scn001.out" "http://127.0.0.1:$P" SCN-001
expect_not_in "$TMP_DIR/scn001.err" "$WARN50" SCN-001
bind_stop
echo "  只有 127.0.0.1:$P；127.0.0.1 回 200，$LAN_IP 連線被拒；啟動訊息寫 127.0.0.1，沒有警告"

echo "[http] issue-50 SCN-002 setup --serve 採用同一個預設"
BPORT=$((BPORT + 1)); P=$BPORT
bind_start scn002 "$P" env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" MEMORIA_PORT="$P" "$ROOT_DIR/cli" setup --serve --json
expect_listeners "$P" "127.0.0.1:$P" SCN-002
expect_refused "http://$LAN_IP:$P/v1/health" SCN-002
expect_json_lines "$TMP_DIR/scn002.out" SCN-002
expect_serve_host "$TMP_DIR/scn002.out" 127.0.0.1 "$P" "SCN-002 setup --serve --json 的 serve 步驟"
bind_stop
echo "  setup --serve 只監聽 127.0.0.1:$P，$LAN_IP 連線被拒，serve 步驟 host=127.0.0.1"

echo "[http] issue-50 SCN-004 --host 0.0.0.0 讓其他介面連得上"
BPORT=$((BPORT + 1)); P=$BPORT
bind_start scn004 "$P" env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --host 0.0.0.0 --port "$P"
expect_listeners "$P" "0.0.0.0:$P" SCN-004
expect_http 200 "http://$LAN_IP:$P/v1/health" SCN-004
expect_http 200 "http://127.0.0.1:$P/v1/health" SCN-004
bind_stop
echo "  $LAN_IP 與 127.0.0.1 都回 200"

echo "[http] issue-50 SCN-005 旗標優先於環境變數，環境變數優先於預設值"
for ROW in "|-|127.0.0.1" "0.0.0.0|-|0.0.0.0" "0.0.0.0|127.0.0.1|127.0.0.1" "127.0.0.1|0.0.0.0|0.0.0.0"; do
    ENV50="${ROW%%|*}"; REST="${ROW#*|}"; FLAG50="${REST%%|*}"; WANT50="${REST#*|}"
    BPORT=$((BPORT + 1)); P=$BPORT
    if [ "$FLAG50" = "-" ]; then
        bind_start scn005 "$P" env MEMORIA_HOST="$ENV50" MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --port "$P"
    else
        bind_start scn005 "$P" env MEMORIA_HOST="$ENV50" MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --host "$FLAG50" --port "$P"
    fi
    expect_listeners "$P" "$WANT50:$P" "SCN-005 MEMORIA_HOST='$ENV50' --host=$FLAG50"
    bind_stop
    echo "  MEMORIA_HOST='$ENV50'、--host=$FLAG50 -> $WANT50"
done

echo "[http] issue-50 SCN-006 setup --serve 讀 MEMORIA_HOST"
BPORT=$((BPORT + 1)); P=$BPORT
bind_start scn006 "$P" env MEMORIA_HOST=0.0.0.0 MEMORIA_HOME="$BIND_HOME" MEMORIA_PORT="$P" "$ROOT_DIR/cli" setup --serve --json
expect_listeners "$P" "0.0.0.0:$P" SCN-006
expect_http 200 "http://$LAN_IP:$P/v1/health" SCN-006
expect_json_lines "$TMP_DIR/scn006.out" SCN-006
expect_serve_host "$TMP_DIR/scn006.out" 0.0.0.0 "$P" "SCN-006/SCN-007 setup --serve --json 的 serve 步驟"
expect_in "$TMP_DIR/scn006.err" "$WARN50" "SCN-007 setup --serve 開放到 0.0.0.0"
bind_stop
echo "  $LAN_IP 回 200，serve 步驟 host=0.0.0.0，stderr 有警告"

echo "[http] issue-50 SCN-007 啟動訊息寫出實際位址，非 loopback 時警告"
for H in 127.0.0.1 ::1 0.0.0.0; do
    case "$H" in *:*) URL50="http://[$H]" ; LST50="[$H]" ;; *) URL50="http://$H" ; LST50="$H" ;; esac
    BPORT=$((BPORT + 1)); P=$BPORT
    bind_start scn007h "$P" env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --host "$H" --port "$P"
    expect_listeners "$P" "$LST50:$P" "SCN-007 --host $H"
    expect_http 200 "$URL50:$P/v1/health" "SCN-007 --host $H"
    expect_in "$TMP_DIR/scn007h.out" "$URL50:$P" "SCN-007 --host $H 人類可讀訊息"
    if [ "$H" = 0.0.0.0 ]; then expect_in "$TMP_DIR/scn007h.err" "$WARN50" "SCN-007 --host $H"
    else expect_not_in "$TMP_DIR/scn007h.err" "$WARN50" "SCN-007 --host $H"; fi
    bind_stop
    BPORT=$((BPORT + 1)); P=$BPORT
    bind_start scn007j "$P" env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --host "$H" --port "$P" --json
    expect_json_lines "$TMP_DIR/scn007j.out" "SCN-007 --host $H --json"
    expect_serve_host "$TMP_DIR/scn007j.out" "$H" "$P" "SCN-007 --host $H --json 的 serve 行"
    if [ "$H" = 0.0.0.0 ]; then expect_in "$TMP_DIR/scn007j.err" "$WARN50" "SCN-007 --host $H --json"
    else expect_not_in "$TMP_DIR/scn007j.err" "$WARN50" "SCN-007 --host $H --json"; fi
    bind_stop
    echo "  --host $H：訊息寫 $URL50:$P，--json 的 host=$H，警告$([ "$H" = 0.0.0.0 ] && echo 有 || echo 沒有)"
done
BPORT=$((BPORT + 1)); P=$BPORT
bind_start scn007s "$P" env MEMORIA_HOST=::1 MEMORIA_HOME="$BIND_HOME" MEMORIA_PORT="$P" "$ROOT_DIR/cli" setup --serve
expect_in "$TMP_DIR/scn007s.out" "http://[::1]:$P" "SCN-007 setup --serve 人類可讀輸出"
expect_not_in "$TMP_DIR/scn007s.err" "$WARN50" "SCN-007 setup --serve ::1"
bind_stop
echo "  setup --serve 人類可讀輸出寫 http://[::1]:$P"

echo "[http] issue-50 SCN-008 無效或不存在的位址在監聽前失敗"
for ROW in "flag|not-an-ip|不是 IP 位址" "env|999.1.1.1|不是 IP 位址" "flag|192.0.2.1|這台機器沒有這個位址"; do
    SRC50="${ROW%%|*}"; REST="${ROW#*|}"; VAL50="${REST%%|*}"; WHY50="${REST#*|}"
    BPORT=$((BPORT + 1)); P=$BPORT
    RC=0
    if [ "$SRC50" = flag ]; then
        LABEL50=--host
        timeout 20 env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --host "$VAL50" --port "$P" </dev/null >"$TMP_DIR/scn008.out" 2>"$TMP_DIR/scn008.err" || RC=$?
    else
        LABEL50=MEMORIA_HOST
        timeout 20 env MEMORIA_HOST="$VAL50" MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --port "$P" </dev/null >"$TMP_DIR/scn008.out" 2>"$TMP_DIR/scn008.err" || RC=$?
    fi
    [ "$RC" = 1 ] || { echo "  ✗ SCN-008 $LABEL50=$VAL50: 結束碼應為 1，實際 $RC"; cat "$TMP_DIR/scn008.out" "$TMP_DIR/scn008.err"; exit 1; }
    for WANT in "$VAL50" "$LABEL50" "$WHY50"; do expect_in "$TMP_DIR/scn008.err" "$WANT" "SCN-008 $LABEL50=$VAL50 stderr"; done
    [ -z "$(listeners "$P")" ] || { echo "  ✗ SCN-008 $LABEL50=$VAL50: port $P 不應有監聽"; exit 1; }
    echo "  $LABEL50=$VAL50 -> 結束碼 1，stderr 指出值、來源與「$WHY50」，port 沒有監聽"
done

echo "[http] issue-50 SCN-009 --ui 維持只聽 127.0.0.1"
BPORT=$((BPORT + 1)); P=$BPORT
RC=0
timeout 20 env -u MEMORIA_HOST MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --ui --host 0.0.0.0 --port "$P" </dev/null >"$TMP_DIR/scn009.out" 2>"$TMP_DIR/scn009.err" || RC=$?
[ "$RC" = 1 ] || { echo "  ✗ SCN-009 --ui --host 0.0.0.0: 結束碼應為 1，實際 $RC"; cat "$TMP_DIR/scn009.out" "$TMP_DIR/scn009.err"; exit 1; }
for WANT in --ui 127.0.0.1 --host; do expect_in "$TMP_DIR/scn009.err" "$WANT" "SCN-009 --ui --host stderr"; done
[ -z "$(listeners "$P")" ] || { echo "  ✗ SCN-009: port $P 不應有監聽"; exit 1; }
BPORT=$((BPORT + 1)); P=$BPORT
bind_start scn009 "$P" env MEMORIA_HOST=0.0.0.0 MEMORIA_HOME="$BIND_HOME" "$ROOT_DIR/cli" serve --ui --port "$P"
expect_listeners "$P" "127.0.0.1:$P" "SCN-009 MEMORIA_HOST=0.0.0.0 serve --ui"
expect_refused "http://$LAN_IP:$P/ui/" SCN-009
expect_http 200 "http://127.0.0.1:$P/ui/" SCN-009
CODE=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: $LAN_IP:$P" "http://127.0.0.1:$P/v1/memories")
[ "$CODE" = 403 ] || { echo "  ✗ SCN-009 Host 防護: 應回 403，實際 $CODE"; exit 1; }
CODE=$(curl -s -o /dev/null -w '%{http_code}' -H 'Origin: https://evil.example' "http://127.0.0.1:$P/v1/memories")
[ "$CODE" = 403 ] || { echo "  ✗ SCN-009 Origin 防護: 應回 403，實際 $CODE"; exit 1; }
bind_stop
echo "  --ui --host 被拒（結束碼 1）；MEMORIA_HOST=0.0.0.0 時 --ui 仍只聽 127.0.0.1:$P，Host 與 Origin 不符回 403"

# ---------------------------------------------------------------------------------------------------
# issue-51: plain-mode guard against browser cross-origin requests and DNS rebinding. Any Origin → 403;
# while bound to loopback, a Host whose name is not localhost / 127.0.0.1 / [::1] / the bound address → 403
# (the port is not compared; TBD-9, TBD-10);
# a POST with a body whose Content-Type is not application/json → 415. Each refused write is compared
# with the state it would have changed, and every state probe is then shown to move under the same
# request without Origin, so "unchanged" can never come from a probe that does not move.
echo "[http] issue-51 cross-origin guard"
GUARD_HOME="$TMP_DIR/guard-home"
MEMORIA_HOME="$GUARD_HOME" "$ROOT_DIR/cli" init >/dev/null
BPORT=$((BPORT + 1)); GP=$BPORT
bind_start guard "$GP" env -u MEMORIA_HOST MEMORIA_HOME="$GUARD_HOME" "$ROOT_DIR/cli" serve --port "$GP"
G="http://127.0.0.1:$GP"
EVIL='https://evil.example'
GBODY="$TMP_DIR/guard.body"
code_of() { curl -s -o "$GBODY" -w '%{http_code}' --max-time 10 "$@" || true; }
expect_code() { local want="$1" label="$2" got; shift 2; got=$(code_of "$@"); [ "$got" = "$want" ] || { echo "  ✗ $label: 應回 $want，實際 $got"; cat "$GBODY"; echo; exit 1; }; }
expect_refusal() { node -e "
const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
if(d.ok!==false||typeof d.error!=='string') throw new Error('不是 {ok:false,error}：'+JSON.stringify(d));
if(!new RegExp(process.argv[2],'i').test(d.error)) throw new Error('error 沒有說明 '+process.argv[2]+'：'+d.error);
if('meta' in d) throw new Error('拒絕的回應不應有 meta');
" "$GBODY" "$1" || { echo "  ✗ $2"; exit 1; }; }
gdb() { node -e "const D=require('$ROOT_DIR/scripts/lib/sqlite.cjs');const db=new D('$GUARD_HOME/.memory/sessions.db',{readonly:true});const r=db.prepare(process.argv[1]).get();db.close();process.stdout.write(r?String(Object.values(r)[0]):'')" "$1"; }
gjson() { curl -sf "$G$1" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write(String((${2})(d)))"; }
stats_now() { gjson /v1/stats "d=>d.data.sessions+'/'+d.data.events"; }
knowledge_now() { node -e "
const fs=require('fs'),path=require('path');const out=[];
const walk=(dir)=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else out.push(path.relative(process.argv[1],p)+'@'+fs.statSync(p).mtimeMs)}};
walk(process.argv[1]);process.stdout.write(out.sort().join(','))" "$GUARD_HOME/knowledge"; }
same() { [ "$2" = "$3" ] || { echo "  ✗ $1: 被拒的請求改變了狀態（前「$2」，後「$3」）"; exit 1; }; }
moved() { [ "$2" != "$3" ] || { echo "  ✗ $1: 對照組沒有改變狀態，這個判準看不出寫入（值「$2」）"; exit 1; }; }

echo "[http] issue-51 SCN-001 協調者實測過的跨來源請求被拒"
BEFORE=$(gdb "SELECT COUNT(*) FROM recall_telemetry")
expect_code 403 SCN-001 -X POST "$G/v1/recall" -H "Origin: $EVIL" -H 'Content-Type: text/plain' -d '{"query":"guard","top_k":1}'
expect_refusal 'cross-origin' "SCN-001 錯誤訊息"
same SCN-001 "$BEFORE" "$(gdb "SELECT COUNT(*) FROM recall_telemetry")"
expect_code 200 "SCN-001 對照" -X POST "$G/v1/recall" -H 'Content-Type: application/json' -d '{"query":"guard","top_k":1}'
moved "SCN-001 對照" "$BEFORE" "$(gdb "SELECT COUNT(*) FROM recall_telemetry")"
echo "  403、{ok:false,error} 說明 cross-origin，telemetry 筆數不變；不帶 Origin 的同一個 recall 會加一筆"

echo "[http] issue-51 SCN-002 每個寫入端點都拒絕帶 Origin 的請求，且沒有留下寫入"
REMEMBER51='{"project":"guard","summary":"guard session","events":[{"event_type":"DecisionMade","timestamp":"2026-12-11T00:00:00Z","content":{"decision":"guard write"}}]}'
BEFORE=$(stats_now)
expect_code 403 "SCN-002 remember" -X POST "$G/v1/remember" -H "Origin: $EVIL" -H 'Content-Type: application/json' -d "$REMEMBER51"
same "SCN-002 remember" "$BEFORE" "$(stats_now)"
expect_code 200 "SCN-002 remember 對照" -X POST "$G/v1/remember" -H 'Content-Type: application/json' -d "$REMEMBER51"
moved "SCN-002 remember 對照" "$BEFORE" "$(stats_now)"
echo "  remember：sessions/events 不變（對照組會變）"

printf '# Guard Note\n\nissue-51 source.\n' > "$TMP_DIR/guard-note.md"
SRC51="{\"filePath\":\"$TMP_DIR/guard-note.md\",\"title\":\"Guard Note\"}"
BEFORE=$(gjson /v1/sources "d=>d.data.length")
expect_code 403 "SCN-002 sources" -X POST "$G/v1/sources" -H "Origin: $EVIL" -H 'Content-Type: application/json' -d "$SRC51"
same "SCN-002 sources" "$BEFORE" "$(gjson /v1/sources "d=>d.data.length")"
expect_code 200 "SCN-002 sources 對照" -X POST "$G/v1/sources" -H 'Content-Type: application/json' -d "$SRC51"
moved "SCN-002 sources 對照" "$BEFORE" "$(gjson /v1/sources "d=>d.data.length")"
echo "  sources：清單不變（對照組會變）"

RID51=$(curl -sf -X POST "$G/v1/recall" -H 'Content-Type: application/json' -d '{"query":"guard write","mode":"keyword"}' | node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8')).meta.recall_id||''))")
[ -n "$RID51" ] || { echo "  ✗ SCN-002 outcome: recall 沒有回 recall_id"; exit 1; }
UTIL51="SELECT COALESCE(utility_score,'none')||'/'||COALESCE(outcome_kind,'none') FROM recall_telemetry WHERE id='$RID51'"
BEFORE=$(gdb "$UTIL51")
expect_code 403 "SCN-002 outcome" -X POST "$G/v1/recall/$RID51/outcome" -H "Origin: $EVIL" -H 'Content-Type: application/json' -d '{"signal":"reuse","utility_score":0.9}'
same "SCN-002 outcome" "$BEFORE" "$(gdb "$UTIL51")"
expect_code 200 "SCN-002 outcome 對照" -X POST "$G/v1/recall/$RID51/outcome" -H 'Content-Type: application/json' -d '{"signal":"reuse","utility_score":0.9}'
moved "SCN-002 outcome 對照" "$BEFORE" "$(gdb "$UTIL51")"
echo "  recall outcome：utility 不變（對照組會變）"

expect_code 200 "SCN-002 wiki build 前置" -X POST "$G/v1/wiki/build"
BEFORE=$(knowledge_now)
expect_code 403 "SCN-002 wiki build" -X POST "$G/v1/wiki/build" -H 'Origin: null'
same "SCN-002 wiki build" "$BEFORE" "$(knowledge_now)"
expect_code 200 "SCN-002 wiki build 對照" -X POST "$G/v1/wiki/build"
moved "SCN-002 wiki build 對照" "$BEFORE" "$(knowledge_now)"
echo "  wiki build（Origin: null、沒有 body）：wiki 頁面的修改時間不變（對照組會變）"

FQ51='{"query":"guard write","title":"Guard Brief","kind":"synthesis"}'
BEFORE=$(knowledge_now)
expect_code 403 "SCN-002 file-query" -X POST "$G/v1/wiki/file-query" -H "Origin: $EVIL" -H 'Content-Type: application/json' -d "$FQ51"
same "SCN-002 file-query" "$BEFORE" "$(knowledge_now)"
expect_code 200 "SCN-002 file-query 對照" -X POST "$G/v1/wiki/file-query" -H 'Content-Type: application/json' -d "$FQ51"
moved "SCN-002 file-query 對照" "$BEFORE" "$(knowledge_now)"
echo "  wiki file-query：wiki 頁面不變（對照組會變）"

REPO51="$TMP_DIR/guard-repo"; git init -q "$REPO51"
git -C "$REPO51" -c user.name=memoria-test -c user.email=test@memoria.local commit -q --allow-empty -m "init guard"
REPOADD51="{\"path\":\"$REPO51\",\"name\":\"guard51\"}"
BEFORE=$(gjson /v1/repos "d=>d.data.length")
expect_code 403 "SCN-002 repos" -X POST "$G/v1/repos" -H 'Origin: http://localhost:8080' -H 'Content-Type: application/json' -d "$REPOADD51"
same "SCN-002 repos" "$BEFORE" "$(gjson /v1/repos "d=>d.data.length")"
expect_code 200 "SCN-002 repos 對照" -X POST "$G/v1/repos" -H 'Content-Type: application/json' -d "$REPOADD51"
moved "SCN-002 repos 對照" "$BEFORE" "$(gjson /v1/repos "d=>d.data.length")"
echo "  repos（Origin: http://localhost:8080）：清單不變（對照組會變）"

# A tag created after registration gives the next sync a pending release summary to dismiss.
git -C "$REPO51" -c user.name=memoria-test -c user.email=test@memoria.local commit -q --allow-empty -m "guard work"
git -C "$REPO51" -c user.name=memoria-test -c user.email=test@memoria.local tag -a v0.5.1 -m "release 0.5.1"
expect_code 200 "SCN-002 dismiss 前置 sync" -X POST "$G/v1/repos/guard51/sync" -H 'Content-Type: application/json' -d '{}'
SUM51=$(gdb "SELECT id FROM git_summaries WHERE status='pending' ORDER BY id LIMIT 1")
[ -n "$SUM51" ] || { echo "  ✗ SCN-002 dismiss: sync 之後沒有 pending 摘要可用"; exit 1; }
STATUS51="SELECT status FROM git_summaries WHERE id='$SUM51'"
BEFORE=$(gdb "$STATUS51")
expect_code 403 "SCN-002 dismiss" -X POST "$G/v1/repos/guard51/summaries/$SUM51/dismiss" -H "Origin: $EVIL"
same "SCN-002 dismiss" "$BEFORE" "$(gdb "$STATUS51")"
expect_code 200 "SCN-002 dismiss 對照" -X POST "$G/v1/repos/guard51/summaries/$SUM51/dismiss"
moved "SCN-002 dismiss 對照" "$BEFORE" "$(gdb "$STATUS51")"
echo "  summary dismiss：摘要狀態維持 $BEFORE（對照組變成 $(gdb "$STATUS51")）"

echo "[http] issue-51 SCN-004 綁在 loopback 時，Host 的名稱不是本機名稱也不是綁定位址的請求被拒，埠號不比對"
for ROW in "evil.example:$GP|403" "evil.example:9000|403" "127.0.0.1.nip.io:$GP|403" "127.0.0.2:$GP|403" \
    "localhost:$GP|200" "127.0.0.1:$GP|200" "[::1]:$GP|200" "localhost:9000|200" "memoria:$GP|403" \
    "127.0.0.1.evil.example:9000|403" "localhost.evil.example:9000|403" "localhost:9000@evil.example|403" "localhost:1:2|403"; do
    H51="${ROW%%|*}"; WANT51="${ROW#*|}"
    expect_code "$WANT51" "SCN-004 Host $H51" -H "Host: $H51" "$G/v1/brief"
    [ "$WANT51" = 200 ] || expect_refusal 'Host' "SCN-004 Host $H51 錯誤訊息"
    echo "  Host $H51 -> $WANT51"
done

echo "[http] issue-51 SCN-006 有 body 的寫入要求 JSON 的 Content-Type"
expect_code 200 "SCN-006 application/json" -X POST "$G/v1/remember" -H 'Content-Type: application/json' -d "$REMEMBER51"
expect_code 200 "SCN-006 application/json; charset=utf-8" -X POST "$G/v1/remember" -H 'Content-Type: application/json; charset=utf-8' -d "$REMEMBER51"
BEFORE=$(stats_now)
expect_code 415 "SCN-006 text/plain" -X POST "$G/v1/remember" -H 'Content-Type: text/plain' -d "$REMEMBER51"
expect_refusal 'Content-Type' "SCN-006 text/plain 錯誤訊息"
expect_code 415 "SCN-006 沒有 Content-Type" -X POST "$G/v1/remember" -H 'Content-Type:' -d "$REMEMBER51"
expect_refusal 'Content-Type' "SCN-006 沒有 Content-Type 錯誤訊息"
same "SCN-006 415" "$BEFORE" "$(stats_now)"
echo "  application/json 與帶 charset 回 200；text/plain 與沒有 Content-Type 回 415，沒有寫入"

echo "[http] issue-51 SCN-007 沒有 body 的 POST 不需要 Content-Type"
expect_code 200 SCN-007 -X POST "$G/v1/wiki/build"
echo "  POST /v1/wiki/build（沒有 Origin、Content-Type 與 body）-> 200"
bind_stop

# TBD-10: on another loopback address the URL serve prints must be accepted, and the attacker's name
# still refused. The URL is read from the startup line, not rebuilt here. curl -g sends the Host as typed,
# while fetch (the SDK, the adapters) sends new URL(...).host, which rewrites ::ffff:127.0.0.1 as
# ::ffff:7f00:1 (review-365e8d3), so both clients are run. The adapter is fail-open, so it must bring back
# the memory written above ("guard write"), not merely exit 0.
for BIND51 in 127.0.0.2 ::ffff:127.0.0.1; do
    echo "[http] issue-51 SCN-004 綁在 $BIND51 時，它印出的網址可用、攻擊者的名稱被拒"
    BPORT=$((BPORT + 1)); P=$BPORT
    bind_start guard04 "$P" env -u MEMORIA_HOST MEMORIA_HOME="$GUARD_HOME" "$ROOT_DIR/cli" serve --host "$BIND51" --port "$P"
    URL51=$(grep -o 'listening on http://[^ ]*' "$TMP_DIR/guard04.out" | sed 's/^listening on //')
    [ -n "$URL51" ] || { echo "  ✗ SCN-004 $BIND51: 啟動訊息沒有印出網址"; cat "$TMP_DIR/guard04.out"; exit 1; }
    expect_code 200 "SCN-004 $BIND51 印出的網址 $URL51" -g "$URL51/v1/brief"
    expect_code 200 "SCN-004 $BIND51 Host localhost:9000" -g -H 'Host: localhost:9000' "$URL51/v1/brief"
    expect_code 403 "SCN-004 $BIND51 Host evil.example:$P" -g -H "Host: evil.example:$P" "$URL51/v1/brief"
    expect_refusal 'Host' "SCN-004 $BIND51 Host evil.example 錯誤訊息"
    FETCH51=$(node -e "fetch(process.argv[1]+'/v1/brief').then(async r=>console.log(new URL(process.argv[1]).host+' '+r.status+' '+(await r.text()).slice(0,160)))" "$URL51" || true)
    case "$FETCH51" in *" 200 "*) ;; *) echo "  ✗ SCN-004 $BIND51 fetch $URL51/v1/brief: 應回 200，實際「$FETCH51」"; exit 1 ;; esac
    ADAPTER51=$(echo '{"hook_event_name":"UserPromptSubmit","session_id":"guard-bind","prompt":"guard write","cwd":"/tmp","transcript_path":"/dev/null"}' \
        | "$ROOT_DIR/cli" adapter claude-code --server "$URL51" --project guard)
    node -e "const c=JSON.parse(process.argv[1]).hookSpecificOutput.additionalContext;if(!c.includes('guard write'))throw new Error('additionalContext 沒有帶出記憶：'+JSON.stringify(c))" "$ADAPTER51" \
        || { echo "  ✗ SCN-004 $BIND51 adapter claude-code --server $URL51: $ADAPTER51"; exit 1; }
    bind_stop
    echo "  $URL51/v1/brief -> 200（curl）；fetch（Host ${FETCH51%% *}）-> 200；adapter 帶出記憶；Host localhost:9000 -> 200；Host evil.example:$P -> 403"
done

echo "[http] issue-51 SCN-008 綁到非 loopback 位址時不檢查 Host，Origin 檢查照舊"
BPORT=$((BPORT + 1)); P=$BPORT
bind_start guard08 "$P" env -u MEMORIA_HOST MEMORIA_HOME="$GUARD_HOME" "$ROOT_DIR/cli" serve --host 0.0.0.0 --port "$P"
expect_code 200 "SCN-008 Host memoria:$P" -H "Host: memoria:$P" "http://127.0.0.1:$P/v1/health"
expect_code 403 "SCN-008 Origin" -X POST "http://127.0.0.1:$P/v1/remember" -H "Host: memoria:$P" -H "Origin: $EVIL" -H 'Content-Type: application/json' -d "$REMEMBER51"
expect_refusal 'cross-origin' "SCN-008 錯誤訊息"
bind_stop
echo "  --host 0.0.0.0：Host memoria:$P 的 GET /v1/health -> 200；帶 Origin 的 POST /v1/remember -> 403（loopback 綁定時同一個 Host 回 403，見 SCN-004）"

echo "[http] ok"
