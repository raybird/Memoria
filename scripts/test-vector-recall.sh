#!/usr/bin/env bash
# Semantic recall (mode:'vector') contract coverage — docs/RFC-semantic-recall.md.
#
# Uses the deterministic 'stub' embedding provider so CI exercises the FULL plumbing
# (embed -> libSQL F32_BLOB upsert -> vector_top_k -> prefixed-id mapping -> local authoritative
# re-read -> RRF fusion -> degradation matrix) without downloading the real model. Real-model
# semantic quality was proven by the Phase 0' spike; run with MEMORIA_VECTOR_E2E_REAL=1 for an
# optional live-model assertion (downloads ~120MB on first use; not part of CI).
#
# Key contracts:
#   1. vector hits can surface memories the lexical route cannot (index text != local summary)
#   2. surfaced fields come from the LOCAL SQLite re-read, never the libSQL copy
#   3. unknown/stale index ids are dropped silently
#   4. LIBSQL_URL unset  -> route_mode=vector_unavailable, lexical floor still served, ok:true
#   5. helper timeout    -> route_mode=vector_timeout, lexical floor still served
#   6. stats gains vector route counters (and hides them at zero usage)
#   7. issue-18 AC-2: LIBSQL_URL unset -> doctor stays ok (an opt-in feature that is OFF is not unhealthy)
#   8. issue-18 AC-1: doctor reports vector coverage (embedded/expected/missing) + the ingest fix

set -euo pipefail

# This script asserts the DEGRADATION matrix, so it must control every vector env var itself —
# an inherited one silently turns a "not configured" case into a configured one. A developer with
# semantic recall wired up in their shell profile has all four of these exported, and the
# "LIBSQL_URL unset -> vector_unavailable" case then reached their REAL vector store, returned ids
# that map to no local row, and fell through to route_mode=keyword. CI never sets them, so this
# only bites locally — same failure mode as the inherited MEMORIA_HOME fixed in v1.22.0.
# MEMORIA_VECTOR_E2E_REAL is deliberately NOT unset: it is the opt-in switch for the live-model
# assertion below, and the caller sets it on purpose.
unset LIBSQL_URL MEMORIA_EMBED_PROVIDER MEMORIA_VECTOR_RECALL_CMD MEMORIA_VECTOR_TIMEOUT_MS MEMORIA_VECTOR_EXACT_MAX_ROWS
unset MEMORIA_HOME MEMORIA_DB_PATH MEMORIA_SESSIONS_PATH MEMORIA_CONFIG_PATH

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HELPER_DIR="$ROOT_DIR/skills/memoria-vector"
TMP_DIR="$(mktemp -d)"
SERVER_PID=""

cleanup() { [ -n "${SERVER_PID:-}" ] && kill "$SERVER_PID" 2>/dev/null || true; rm -rf "$TMP_DIR"; }
trap cleanup EXIT

# Light install: the stub path needs @libsql/client only. The local-provider model runtime
# (@huggingface/transformers, ~700MB) sits in devDependencies so a plain user `npm install` gets a
# working local provider, while CI omits it here.
echo "[vector] helper deps (--omit=dev: @libsql/client only)"
if [ ! -d "$HELPER_DIR/node_modules/@libsql/client" ]; then
    (cd "$HELPER_DIR" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1)
fi
[ -d "$HELPER_DIR/node_modules/@libsql/client" ] || { echo "  ✗ helper deps install failed"; exit 1; }

# issue-11: `local` is the DEFAULT provider while its runtime is a devDependency, so the standard
# production install recipes install cleanly and then fail at the first query. The message has to
# name that cause — "run npm install" alone reads as a contradiction to someone who just ran it with
# --omit=dev and watched it succeed. Copied somewhere with no node_modules above it so the import
# genuinely fails, rather than mocking the failure.
echo "[vector] local provider names the cause when the embedder is absent (issue-11)"
ISO_DIR="$TMP_DIR/embed-isolated"
mkdir -p "$ISO_DIR"
cp "$HELPER_DIR/embed.mjs" "$HELPER_DIR/deps.mjs" "$ISO_DIR/"
ERR_OUT=$(cd "$ISO_DIR" && MEMORIA_EMBED_PROVIDER=local node --input-type=module -e "
const { embedTexts } = await import('./embed.mjs')
try { await embedTexts(['x'], 'query'); console.log('NO_ERROR') }
catch (e) { console.log(e.message) }
" 2>&1)
case "$ERR_OUT" in
    *"--omit=dev"*) ;;
    *) echo "  ✗ error message must name --omit=dev as the cause, got: $ERR_OUT"; exit 1 ;;
esac
case "$ERR_OUT" in
    *"NODE_ENV=production"*) ;;
    *) echo "  ✗ error message must name NODE_ENV=production, got: $ERR_OUT"; exit 1 ;;
esac
echo "  cause named, not just the cure"

start_server() { # $1=port, rest: env pairs
    local port="$1"; shift
    env MEMORIA_HOME="$TMP_DIR/home" MEMORIA_PORT="$port" "$@" "$ROOT_DIR/cli" setup --serve --json >"$TMP_DIR/server-$port.log" 2>&1 &
    SERVER_PID=$!
    for _ in $(seq 1 30); do curl -sf "http://localhost:$port/v1/health" >/dev/null 2>&1 && break; sleep 0.2; done
    curl -sf "http://localhost:$port/v1/health" >/dev/null || { echo "  ✗ server :$port failed"; cat "$TMP_DIR/server-$port.log"; exit 1; }
}
stop_server() { kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; SERVER_PID=""; }

PORT=$((21000 + RANDOM % 9000))
URL="http://localhost:$PORT"
VECDB="$TMP_DIR/vectors.db"

echo "[vector] seed memoria (2 sessions: lexical-visible + lexical-invisible)"
start_server "$PORT" LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub
SID_A=$(curl -sf -X POST "$URL/v1/remember" -H 'Content-Type: application/json' \
    -d '{"project":"vec","summary":"quantum flux capacitor calibration alpha","events":[]}' \
    | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.sessionId)")
SID_C=$(curl -sf -X POST "$URL/v1/remember" -H 'Content-Type: application/json' \
    -d '{"project":"vec","summary":"totally unrelated zebra housekeeping notes","events":[]}' \
    | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.sessionId)")
echo "  A=$SID_A (summary matches query) C=$SID_C (summary does NOT match query)"

echo "[vector] ingest vectors (C indexed under query-matching text; + unknown id; + skipped project entity)"
cat > "$TMP_DIR/payload.json" <<EOF
{"entities":[
  {"id":"session:$SID_A","type":"session","name":"$SID_A","text":"quantum flux capacitor calibration alpha"},
  {"id":"session:$SID_C","type":"session","name":"$SID_C","text":"quantum flux capacitor special variant"},
  {"id":"session:does-not-exist-xyz","type":"session","name":"ghost","text":"quantum flux capacitor ghost"},
  {"id":"project:vec","type":"project","name":"vec","text":"should be skipped"}
]}
EOF
INGEST=$(LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload.json")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==3||d.skipped!==1) throw new Error('ingest counts wrong: '+process.argv[1])" "$INGEST"
echo "  embedded=3 skipped=1 ok"

# issue-31 SCN-004: every repair used to re-embed the whole corpus — 2183 rows, ~3.5 min, 2.6GB — to
# fill 2 gaps, and several agents wrapping up at once each did it. Its own store keeps this case
# away from $VECDB, which the recall assertions below read.
echo "[vector] SCN-004 ingest embeds only new or changed rows"
VEC31="$TMP_DIR/vectors-31.db"
ingest31() { LIBSQL_URL="file:$VEC31" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$1"; }
stamps31() { (cd "$HELPER_DIR" && LIBSQL_URL="file:$VEC31" node --input-type=module -e "
const { importDep } = await import('./deps.mjs')
const { createClient } = await importDep('@libsql/client')
const db = createClient({ url: process.env.LIBSQL_URL })
const r = await db.execute('SELECT name, updated_at, text FROM memoria_vectors ORDER BY name')
console.log(JSON.stringify(r.rows.map((x) => [x.name, x.updated_at, x.text])))
db.close()
"); }
ingest31 "$TMP_DIR/payload.json" >/dev/null
BEFORE31=$(stamps31)
sleep 0.01
AGAIN31=$(ingest31 "$TMP_DIR/payload.json")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==0||d.unchanged!==3||d.skipped!==1) throw new Error('re-ingest of the same payload must embed nothing: '+process.argv[1])" "$AGAIN31"
[ "$(stamps31)" = "$BEFORE31" ] || { echo "  ✗ unchanged rows were rewritten"; exit 1; }
sed -e 's/quantum flux capacitor ghost/quantum flux capacitor ghost revised/' \
    -e 's/"type":"project","name":"vec","text":"should be skipped"}/&,\n  {"id":"session:brand-new-31","type":"session","name":"new","text":"freshly added entity"}/' \
    "$TMP_DIR/payload.json" > "$TMP_DIR/payload-31.json"
grep -q 'ghost revised' "$TMP_DIR/payload-31.json" && grep -q 'brand-new-31' "$TMP_DIR/payload-31.json" \
    || { echo "  ✗ payload-31 fixture was not built"; exit 1; }
DELTA31=$(ingest31 "$TMP_DIR/payload-31.json")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==2||d.unchanged!==2||d.skipped!==1) throw new Error('one changed + one new must embed exactly 2: '+process.argv[1])" "$DELTA31"
node -e "
const rows=new Map(JSON.parse(process.argv[1]).map(([n,u,t])=>[n,{u,t}]));
const before=new Map(JSON.parse(process.argv[2]).map(([n,u,t])=>[n,{u,t}]));
if(rows.get('session:does-not-exist-xyz')?.t!=='ghost\nquantum flux capacitor ghost revised') throw new Error('changed row keeps its old text');
if(rows.get('session:brand-new-31')?.t!=='new\nfreshly added entity') throw new Error('new row missing');
if(rows.get('session:$SID_A').u!==before.get('session:$SID_A').u) throw new Error('unchanged row A was rewritten');
" "$(stamps31)" "$BEFORE31"
echo "  same payload -> embedded=0 unchanged=3; one changed + one new -> embedded=2 unchanged=2"

# issue-48: libSQL's vector index is approximate, and on a small store the same query against the
# same file can return a different subset each time (issue-35's 4-row shape: 6 of 24 builds flipped
# between 2 and 4 rows with the stub provider, 2 of 12 with the real e5 model). A store at or below
# EXACT_SCAN_MAX_ROWS is therefore searched exactly; the helper's `search` field says which path ran.
echo "[vector] issue-48 SCN-001 小向量庫每次查詢都回傳全部相符的列"
VEC48="$TMP_DIR/vectors-48.db"
cat > "$TMP_DIR/payload-48.json" <<'JSON'
{"entities":[
{"id":"session:note-x1","type":"session","name":"note 1","text":"okapi grassland census 1"},
{"id":"decision:noteev-x1","type":"decision","name":"note 1","text":"okapi grassland census record 1"},
{"id":"session:note-x2","type":"session","name":"note 2","text":"okapi grassland census 2"},
{"id":"decision:noteev-x2","type":"decision","name":"note 2","text":"okapi grassland census record 2"}]}
JSON
helper48() { # $1 = extra env assignment (or ""), stdout = the helper's JSON
    echo '{"query":"okapi grassland census","topK":15}' \
        | env $1 LIBSQL_URL="file:$VEC48" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-recall.mjs"
}
FIRST48=""
for b in $(seq 1 12); do
    rm -f "$VEC48"*
    LIBSQL_URL="file:$VEC48" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload-48.json" >/dev/null
    for _ in $(seq 1 10); do
        R48=$(helper48 "")
        NAMES48=$(node -e "process.stdout.write(JSON.parse(process.argv[1]).hits.map(h=>h.name).join(' '))" "$R48")
        [ -n "$FIRST48" ] || FIRST48="$NAMES48"
        [ "$NAMES48" = "$FIRST48" ] || { echo "  ✗ build $b: hits differ from the first query: [$NAMES48] vs [$FIRST48]"; exit 1; }
        node -e "const d=JSON.parse(process.argv[1]); if(d.search!=='exact') throw new Error('a 4-row store must be searched exactly, got search='+d.search)" "$R48"
    done
done
[ "$(wc -w <<< "$FIRST48")" -eq 4 ] || { echo "  ✗ expected all 4 rows, got [$FIRST48]"; exit 1; }
echo "  12 builds x 10 queries: the same 4 rows in the same order, search=exact"

echo "[vector] issue-48 SCN-003 超過門檻走近似索引，索引不能用時退回精確掃描"
# The threshold is overridden so a 4-row store counts as large; building a store past the default
# 10000 rows takes the stub provider over a minute.
for case48 in "MEMORIA_VECTOR_EXACT_MAX_ROWS=3 index" "MEMORIA_VECTOR_EXACT_MAX_ROWS=4 exact" \
              "MEMORIA_VECTOR_EXACT_MAX_ROWS=abc exact" "MEMORIA_VECTOR_EXACT_MAX_ROWS=-1 exact"; do
    set -- $case48
    R48=$(helper48 "$1")
    node -e "
const d=JSON.parse(process.argv[1]); const want=process.argv[2]; const all=new Set(process.argv[3].split(' '));
if(d.search!==want) throw new Error('$1: search should be '+want+', got '+d.search);
if(d.hits.length===0||d.hits.some(h=>!all.has(h.name))) throw new Error('$1: hits must be a non-empty subset of the store: '+process.argv[1]);
if(d.hits.some((h,i)=>i>0&&h.distance<d.hits[i-1].distance)) throw new Error('$1: hits must be ordered by distance');
if(want==='exact'&&d.hits.length!==4) throw new Error('$1: an exact search returns all 4 rows');
" "$R48" "$2" "$FIRST48"
done
(cd "$HELPER_DIR" && LIBSQL_URL="file:$VEC48" node --input-type=module -e "
const { importDep } = await import('./deps.mjs')
const { createClient } = await importDep('@libsql/client')
const db = createClient({ url: process.env.LIBSQL_URL })
await db.execute('DROP INDEX memoria_vectors_idx')
db.close()
")
R48=$(helper48 "MEMORIA_VECTOR_EXACT_MAX_ROWS=0")
node -e "const d=JSON.parse(process.argv[1]); if(d.search!=='exact'||d.hits.length!==4) throw new Error('without the index a large store must fall back to an exact search: '+process.argv[1])" "$R48"
echo "  above the threshold search=index; at it, or with an invalid override, exact; no index -> exact"

# Ingest commits row by row, and another session's ingest or recall reaches the same file meanwhile.
# Both helpers must wait for the lock: the lock is taken before each one starts, so without a busy
# timeout they fail with SQLITE_BUSY every time rather than only when a real race lines up.
hold_vector_lock() { # $1 = BEGIN statement, $2 = hold time in ms
    rm -f "$TMP_DIR/lock-held"
    (cd "$HELPER_DIR" && LIBSQL_URL="file:$VECDB" HELD_MARKER="$TMP_DIR/lock-held" node --input-type=module -e "
import fs from 'node:fs'
const { importDep } = await import('./deps.mjs')
const { createClient } = await importDep('@libsql/client')
const db = createClient({ url: process.env.LIBSQL_URL })
await db.execute('$1')
fs.writeFileSync(process.env.HELD_MARKER, '')
await new Promise((r) => setTimeout(r, $2))
await db.execute('ROLLBACK')
db.close()
") &
    HOLD_PID=$!
    for _ in $(seq 1 200); do [ -f "$TMP_DIR/lock-held" ] && return 0; sleep 0.05; done
    echo "  ✗ lock holder never took the lock"; exit 1
}

echo "[vector] ingest waits for a lock held by another process"
# Since issue-31 an ingest with nothing new writes nothing and never reaches the lock, so this case
# would pass without testing a wait. Dropping one row first gives it exactly one write to queue.
(cd "$HELPER_DIR" && LIBSQL_URL="file:$VECDB" node --input-type=module -e "
const { importDep } = await import('./deps.mjs')
const { createClient } = await importDep('@libsql/client')
const db = createClient({ url: process.env.LIBSQL_URL })
await db.execute(\"DELETE FROM memoria_vectors WHERE name = 'session:does-not-exist-xyz'\")
db.close()
")
hold_vector_lock "BEGIN IMMEDIATE" 1500
if ! INGEST_LOCKED=$(LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload.json" 2>&1); then
    echo "  ✗ ingest failed behind a held lock: $INGEST_LOCKED"; exit 1
fi
wait "$HOLD_PID"
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==1||d.unchanged!==2) throw new Error('ingest counts wrong: '+process.argv[1])" "$INGEST_LOCKED"
echo "  ingest finished after the lock was released"

# $1 = store, $2 = journal mode to set (optional); prints the store's journal mode.
journal_mode48() {
    (cd "$HELPER_DIR" && LIBSQL_URL="file:$1" node --input-type=module -e "
const { importDep } = await import('./deps.mjs')
const { createClient } = await importDep('@libsql/client')
const db = createClient({ url: process.env.LIBSQL_URL })
if (process.argv[1]) await db.execute('PRAGMA journal_mode=' + process.argv[1])
process.stdout.write(String((await db.execute('PRAGMA journal_mode')).rows[0].journal_mode))
db.close()
" "${2:-}")
}

# Ingest leaves a local store in WAL (issue-48), where a commit never blocks this recall, so the store
# is put back in rollback-journal mode first: a local store that no ingest has switched yet still
# depends on the recall's busy timeout, and only this case guards it.
echo "[vector] recall waits out the exclusive lock of a commit"
[ "$(journal_mode48 "$VECDB" delete)" = "delete" ] || { echo "  ✗ could not put the store in rollback-journal mode"; exit 1; }
hold_vector_lock "BEGIN EXCLUSIVE" 700
if ! RECALL_LOCKED=$(echo '{"query":"quantum flux capacitor","topK":3}' | LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-recall.mjs" 2>&1); then
    echo "  ✗ recall failed behind a commit's lock: $RECALL_LOCKED"; exit 1
fi
wait "$HOLD_PID"
node -e "const d=JSON.parse(process.argv[1]); if(!d.hits||d.hits.length===0) throw new Error('no hits: '+process.argv[1])" "$RECALL_LOCKED"
echo "  recall answered after the lock was released"

# issue-48 SCN-005: a local store with a rollback journal locks readers out for every commit, and
# when fsync is slow a row-by-row ingest keeps the lock for most of the time: CI saw a recall give up
# with SQLITE_BUSY after its 1.5s wait, and under fsync load 466 of 1041 recalls failed (0 of 9872 in
# WAL). Ingest therefore switches a file: store to WAL, where a write transaction does not block
# readers at all — this hold outlasts the recall's whole busy timeout.
echo "[vector] issue-48 SCN-005 ingest 把本機向量庫切成 WAL，寫入交易進行中 recall 照常回應"
# The store starts in rollback-journal mode, as an older release left it; an ingest with nothing new
# to embed must still switch it.
[ "$(journal_mode48 "$VECDB" delete)" = "delete" ] || { echo "  ✗ could not put the store in rollback-journal mode"; exit 1; }
INGEST_WAL=$(LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload.json")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==0) throw new Error('premise: this ingest should have nothing new to embed: '+process.argv[1])" "$INGEST_WAL"
[ "$(journal_mode48 "$VECDB")" = "wal" ] || { echo "  ✗ ingest should leave a file: store in WAL, got $(journal_mode48 "$VECDB")"; exit 1; }
hold_vector_lock "BEGIN EXCLUSIVE" 3000
T48=$(date +%s%3N)
if ! RECALL_WAL=$(echo '{"query":"quantum flux capacitor","topK":3}' | LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-recall.mjs" 2>&1); then
    echo "  ✗ recall failed while another process held a write transaction: $RECALL_WAL"; exit 1
fi
T48=$(( $(date +%s%3N) - T48 ))
kill -0 "$HOLD_PID" 2>/dev/null || { echo "  ✗ the write transaction ended before the recall answered (${T48} ms); the case tested nothing"; exit 1; }
wait "$HOLD_PID"
node -e "const d=JSON.parse(process.argv[1]); if(!d.hits||d.hits.length===0) throw new Error('no hits: '+process.argv[1])" "$RECALL_WAL"
echo "  a rollback-journal store switches to WAL on an ingest with nothing new; recall answered in ${T48} ms during a 3 s write transaction"

# issue-31 review M-1: wrapping a large ingest in one write transaction kept readers out for its whole
# length, so semantic recall during it ran past its 1.5s busy timeout and fell back to lexical
# (2500 rows: 7 of 9 recalls failed). Row-by-row commits leave gaps a recall can get through.
echo "[vector] recall keeps answering while a large ingest writes"
VECBIG="$TMP_DIR/vectors-big.db"
LIBSQL_URL="file:$VECBIG" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload.json" >/dev/null
node -e '
const n = Number(process.argv[2]); const e = []
for (let i = 0; i < n; i++) e.push({ id: `session:bulk-${i}`, type: "session", name: `bulk ${i}`, text: `bulk entity number ${i} about topic ${i % 37}` })
require("fs").writeFileSync(process.argv[1], JSON.stringify({ entities: e }))
' "$TMP_DIR/payload-big.json" 1500
LIBSQL_URL="file:$VECBIG" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload-big.json" >"$TMP_DIR/ingest-big.out" 2>&1 &
BIG_PID=$!
# issue-48: CI saw "2 of 274 recalls failed" here with no way to tell why, so each failed call keeps
# its exit code, stderr and stdout, and the search path of the ones that answered is counted.
BIG_OK=0; BIG_FAIL=0
: > "$TMP_DIR/big-fail.log"; : > "$TMP_DIR/big-search.log"
while kill -0 "$BIG_PID" 2>/dev/null; do
    if BIG_OUT=$(echo '{"query":"bulk entity topic","topK":3}' | LIBSQL_URL="file:$VECBIG" MEMORIA_EMBED_PROVIDER=stub \
        node "$HELPER_DIR/vector-recall.mjs" 2>"$TMP_DIR/big-err.txt"); then BIG_RC=0; else BIG_RC=$?; fi
    if [ "$BIG_RC" -eq 0 ] && grep -q '"hits"' <<< "$BIG_OUT"; then
        BIG_OK=$((BIG_OK + 1))
        grep -o '"search":"[a-z]*"' <<< "$BIG_OUT" >> "$TMP_DIR/big-search.log" || true
    else
        BIG_FAIL=$((BIG_FAIL + 1))
        { echo "recall $((BIG_OK + BIG_FAIL)): exit $BIG_RC"; sed 's/^/  stderr: /' "$TMP_DIR/big-err.txt"; echo "  stdout: $BIG_OUT"; } >> "$TMP_DIR/big-fail.log"
    fi
done
wait "$BIG_PID" || { echo "  ✗ large ingest failed: $(cat "$TMP_DIR/ingest-big.out")"; exit 1; }
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==1500) throw new Error('large ingest counts wrong: '+process.argv[1])" "$(cat "$TMP_DIR/ingest-big.out")"
[ $((BIG_OK + BIG_FAIL)) -ge 2 ] || { echo "  ✗ the ingest ended before recall could overlap it ($BIG_OK ok, $BIG_FAIL failed); the case tested nothing"; exit 1; }
[ "$BIG_FAIL" -eq 0 ] || {
    echo "  ✗ $BIG_FAIL of $((BIG_OK + BIG_FAIL)) recalls failed during a large ingest:"
    head -n 60 "$TMP_DIR/big-fail.log" | sed 's/^/    /'
    exit 1
}
echo "  $BIG_OK recalls during a 1500-row ingest, none failed (search: $(sed 's/.*:"\([a-z]*\)"/\1/' "$TMP_DIR/big-search.log" | sort | uniq -c | awk '{print $2"="$1}' | paste -sd' ' -))"

echo "[vector] mode:'vector' fuses semantic + lexical; authoritative fields from local SQLite"
RES=$(curl -sf -X POST "$URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"quantum flux capacitor","mode":"vector"}')
node -e "
const d=JSON.parse(process.argv[1]);
if(!d.ok) throw new Error('recall failed: '+process.argv[1]);
if(d.meta.route_mode!=='hybrid_vector') throw new Error('expected hybrid_vector, got '+d.meta.route_mode);
if(d.meta.fallback_used!==false) throw new Error('fallback_used should be false');
if(!d.meta.recall_id) throw new Error('recall_id missing (UFL correlation)');
const ids=d.data.map(h=>h.id);
if(!ids.includes('$SID_A')) throw new Error('lexical hit A missing: '+ids);
if(!ids.includes('$SID_C')) throw new Error('vector-only hit C missing (semantic surface failed): '+ids);
if(ids.includes('does-not-exist-xyz')) throw new Error('stale index id must be dropped');
const c=d.data.find(h=>h.id==='$SID_C');
if(!c.snippet.includes('zebra')) throw new Error('C snippet must be the LOCAL summary (authoritative re-read), got: '+c.snippet);
" "$RES"
echo "  hybrid_vector ok: C surfaced beyond lexical, snippet re-read locally, ghost dropped"

# issue-9: `relevance` means LEXICAL match quality, so a hit only the vector index found must not
# carry one — and `confidence` must be null rather than 0 whenever the top hit is such a hit. The
# same response carries both kinds, which is why this asserts per-hit and envelope-level together.
echo "[vector] issue-9: semantic-only hits carry no lexical relevance; confidence names its basis"
node -e "
const d=JSON.parse(process.argv[1]);
const c=d.data.find(h=>h.id==='$SID_C');
if(c.relevance!==undefined) throw new Error('vector-only hit must have NO relevance, got '+c.relevance);
const a=d.data.find(h=>h.id==='$SID_A');
if(typeof a.relevance!=='number') throw new Error('lexical hit must keep its relevance, got '+a.relevance);
if(!['lexical_coverage','unavailable'].includes(d.meta.confidence_basis)) throw new Error('confidence_basis missing/unknown: '+d.meta.confidence_basis);
const topIsLexical = typeof d.data[0].relevance === 'number';
if(topIsLexical){
  if(d.meta.confidence_basis!=='lexical_coverage') throw new Error('lexical top hit must report lexical_coverage, got '+d.meta.confidence_basis);
  if(typeof d.meta.confidence!=='number') throw new Error('lexical top hit must report a numeric confidence, got '+d.meta.confidence);
} else {
  if(d.meta.confidence_basis!=='unavailable') throw new Error('semantic top hit must report unavailable, got '+d.meta.confidence_basis);
  if(d.meta.confidence!==null) throw new Error('semantic top hit must report confidence null, got '+d.meta.confidence);
}
" "$RES"
echo "  relevance absent on vector-only hit, confidence_basis matches the top hit's origin"

# issue-52 SCN-001: the telemetry row of that same recall lists what the caller received, in order,
# and marks C — the hit with no relevance — as found by the semantic index alone.
echo "[vector] issue-52 SCN-001 召回紀錄的 hit_refs 依序列出命中，只有語意找到的標 vector_only"
node -e "
const d=JSON.parse(process.argv[1]);
const db=new (require('$ROOT_DIR/scripts/lib/sqlite.cjs'))(process.argv[2], { readonly: true });
const row=db.prepare('SELECT hit_refs FROM recall_telemetry WHERE id = ?').get(d.meta.recall_id);
db.close();
if(!row||typeof row.hit_refs!=='string') throw new Error('SCN-001 召回紀錄沒有 hit_refs：'+JSON.stringify(row));
const want=d.data.map(h=>({id:h.id,vector_only:h.relevance===undefined}));
if(JSON.stringify(JSON.parse(row.hit_refs))!==JSON.stringify(want)) throw new Error('SCN-001 hit_refs 應為 '+JSON.stringify(want)+'，實際 '+row.hit_refs);
const c=want.find(r=>r.id==='$SID_C'), a=want.find(r=>r.id==='$SID_A');
if(!c||c.vector_only!==true||!a||a.vector_only!==false) throw new Error('前提：C 應為語意獨有、A 不是：'+row.hit_refs);
" "$RES" "$TMP_DIR/home/.memory/sessions.db"
echo "  hit_refs 與回傳順序相同；C vector_only=true，A false"

echo "[vector] issue-9: zero hits report confidence 0 with basis no_hits (measured, not unmeasurable)"
RES0=$(curl -sf -X POST "$URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"zzzznothingmatchesthisquery","mode":"keyword"}')
node -e "
const d=JSON.parse(process.argv[1]);
if(!d.ok) throw new Error('recall failed');
if(d.data.length!==0) throw new Error('expected zero hits, got '+d.data.length);
if(d.meta.confidence!==0) throw new Error('zero hits must report confidence 0, got '+d.meta.confidence);
if(d.meta.confidence_basis!=='no_hits') throw new Error('expected basis no_hits, got '+d.meta.confidence_basis);
" "$RES0"
echo "  no_hits ok"

echo "[vector] project filter is enforced on vector hits"
RES=$(curl -sf -X POST "$URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"quantum flux capacitor","mode":"vector","project":"other-project"}')
node -e "
const d=JSON.parse(process.argv[1]);
if(!d.ok) throw new Error('recall failed');
if(d.data.some(h=>h.project==='vec')) throw new Error('project filter leaked: '+JSON.stringify(d.data));
" "$RES"
echo "  filter ok"
stop_server

echo "[vector] degradation: LIBSQL_URL unset -> vector_unavailable + lexical floor"
PORT2=$((PORT+1)); URL2="http://localhost:$PORT2"
start_server "$PORT2" MEMORIA_EMBED_PROVIDER=stub
RES=$(curl -sf -X POST "$URL2/v1/recall" -H 'Content-Type: application/json' -d '{"query":"quantum flux capacitor","mode":"vector"}')
node -e "
const d=JSON.parse(process.argv[1]);
if(!d.ok) throw new Error('must stay ok:true');
if(d.meta.route_mode!=='vector_unavailable') throw new Error('expected vector_unavailable, got '+d.meta.route_mode);
if(d.meta.fallback_used!==true) throw new Error('fallback_used should be true');
if(!d.data.map(h=>h.id).includes('$SID_A')) throw new Error('lexical floor missing');
" "$RES"
echo "  vector_unavailable ok"
stop_server

echo "[vector] degradation: helper timeout -> vector_timeout + lexical floor"
cat > "$TMP_DIR/slow.mjs" <<'EOF'
await new Promise((r) => setTimeout(r, 60000))
EOF
PORT3=$((PORT+2)); URL3="http://localhost:$PORT3"
start_server "$PORT3" LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub MEMORIA_VECTOR_RECALL_CMD="$TMP_DIR/slow.mjs" MEMORIA_VECTOR_TIMEOUT_MS=300
RES=$(curl -sf -X POST "$URL3/v1/recall" -H 'Content-Type: application/json' -d '{"query":"quantum flux capacitor","mode":"vector"}')
node -e "
const d=JSON.parse(process.argv[1]);
if(!d.ok) throw new Error('must stay ok:true');
if(d.meta.route_mode!=='vector_timeout') throw new Error('expected vector_timeout, got '+d.meta.route_mode);
if(!d.data.map(h=>h.id).includes('$SID_A')) throw new Error('lexical floor missing');
" "$RES"
echo "  vector_timeout ok"

echo "[vector] doctor reports the vector layer without punishing an install that opted out (issue-12)"
# The degradation matrix above is silent by design — every one of those routes still answers ok:true.
# doctor is the only place that says which of them the operator is actually in, so it gets the same
# three states asserted here.
DOC_OFF=$(env MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const v=d.checks.find(c=>c.name==='vector recall');
if(!v) throw new Error('vector recall check missing');
if(!v.ok||!v.value.includes('not enabled')) throw new Error('opt-out must read as not enabled, got '+JSON.stringify(v));
if(d.checks.some(c=>c.name.startsWith('vector')&&!c.ok)) throw new Error('an opt-out install must not fail any vector check');
if(!d.ok) throw new Error('doctor overall ok must survive an unset LIBSQL_URL');
" "$DOC_OFF"
echo "  LIBSQL_URL unset -> not enabled, still healthy"

DOC_GONE=$(env MEMORIA_HOME="$TMP_DIR/home" LIBSQL_URL="file:$VECDB" \
  MEMORIA_VECTOR_RECALL_CMD="$TMP_DIR/does-not-exist.mjs" "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const h=d.checks.find(c=>c.name==='vector helper');
if(!h) throw new Error('vector helper check missing');
if(h.ok) throw new Error('a helper path that does not exist must not report healthy');
if(!h.fix||!h.fix.includes('vector_unavailable')) throw new Error('fix must name the silent degradation');
const o=d.checks.find(c=>c.name==='vector helper (overridden)');
if(!o||!o.value.includes('does-not-exist.mjs')) throw new Error('override must be surfaced so the reader knows which helper was diagnosed');
if(d.ok) throw new Error('an enabled-but-broken vector layer must fail doctor');
" "$DOC_GONE"
echo "  enabled + missing helper -> fails, names the override"

# The people most likely to be missing the embedder are the ones running an override, and that is
# precisely the case the probe cannot judge. Skipping it is right; skipping it SILENTLY is not —
# an absent line reads as "nothing to report" rather than "not checked".
DOC_OVERRIDE=$(env MEMORIA_HOME="$TMP_DIR/home" LIBSQL_URL="file:$VECDB" \
  MEMORIA_VECTOR_RECALL_CMD="$ROOT_DIR/skills/memoria-vector/vector-recall.mjs" "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const e=d.checks.find(c=>c.name==='vector embedder');
if(!e) throw new Error('a skipped embedder probe must still be reported, not omitted');
if(!e.ok) throw new Error('an unprobeable embedder must not be reported as broken');
if(!e.value.includes('not checked')) throw new Error('the line must say it was skipped, got '+e.value);
if(!d.ok) throw new Error('an overridden helper is not by itself an unhealthy install');
" "$DOC_OVERRIDE"
echo "  enabled + overridden helper -> embedder reported as skipped, not omitted"

DOC_OK=$(env MEMORIA_HOME="$TMP_DIR/home" LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const h=d.checks.find(c=>c.name==='vector helper');
if(!h||!h.ok||!h.value.endsWith('vector-recall.mjs')) throw new Error('shipped helper should resolve, got '+JSON.stringify(h));
if(d.checks.some(c=>c.name==='vector embedder')) throw new Error('stub provider needs no embedder check');
" "$DOC_OK"
echo "  enabled + stub provider -> helper resolves, embedder not applicable"

# issue-23: the embedder lives in the helper's node_modules inside the global package, so every
# `npm i -g` upgrade wipes it (and the model cache with it) — the fix has to say so, or nobody thinks
# to rerun it after an upgrade. A checkout may carry the full install, so assemble a layout whose
# helper has no node_modules rather than depend on how this machine installed it.
# doctor reports the realpath (macOS mktemp lands under /var -> /private/var), so compare against it.
ISO_PKG="$(cd "$TMP_DIR" && pwd -P)/pkg-no-embedder"
mkdir -p "$ISO_PKG/dist" "$ISO_PKG/skills/memoria-vector"
cp "$ROOT_DIR/dist/cli.mjs" "$ISO_PKG/dist/"
cp "$ROOT_DIR/package.json" "$ISO_PKG/"
ln -s "$ROOT_DIR/node_modules" "$ISO_PKG/node_modules"
cp "$HELPER_DIR"/*.mjs "$HELPER_DIR/package.json" "$HELPER_DIR/package-lock.json" "$ISO_PKG/skills/memoria-vector/"
# issue-25: the dependencies may now live in the user cache, so every doctor probe below pins
# XDG_CACHE_HOME to a temp dir — the maintainer's real ~/.cache must not decide a test outcome.
DOC_XDG="$(cd "$TMP_DIR" && pwd -P)/xdg-doctor"
doctor_iso() { env MEMORIA_HOME="$TMP_DIR/home" LIBSQL_URL="file:$VECDB" XDG_CACHE_HOME="$DOC_XDG" node "$ISO_PKG/dist/cli.mjs" doctor --json || true; }
ISO_HASH=$(node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex').slice(0,16))" "$ISO_PKG/skills/memoria-vector/package-lock.json")
ISO_CACHE="$DOC_XDG/memoria/vector/$ISO_HASH"
DOC_NOEMB=$(doctor_iso)
node -e "
const d=JSON.parse(process.argv[1]);
const e=d.checks.find(c=>c.name==='vector embedder');
if(!e||e.ok) throw new Error('a helper without @huggingface/transformers must fail the embedder check, got '+JSON.stringify(e));
const f=e.fix||'';
for (const s of ['memoria setup --vector','npm i -g','vector_timeout','MEMORIA_EMBED_PROVIDER=stub',process.argv[2]])
  if(!f.includes(s)) throw new Error('embedder fix must mention '+JSON.stringify(s)+', got: '+f);
" "$DOC_NOEMB" "$ISO_CACHE"
# Doctor reads that directory from deps.mjs rather than hashing on its own, and ISO_CACHE was hashed
# independently above — the fix naming it is what pins "one implementation".
echo "  enabled + embedder missing (global-install shape) -> fix names setup --vector and \$XDG_CACHE_HOME/memoria/vector/<lock hash>"

echo "[vector] issue-25: doctor follows the helper's resolution order"
mkdir -p "$ISO_CACHE/node_modules/@huggingface/transformers"
DOC_INCOMPLETE=$(doctor_iso)
node -e "
const e=JSON.parse(process.argv[1]).checks.find(c=>c.name==='vector embedder');
if(!e||e.ok) throw new Error('a cache dir without .complete must not count as installed, got '+JSON.stringify(e));
" "$DOC_INCOMPLETE"
echo "  cache dir without .complete -> still failing"

touch "$ISO_CACHE/.complete"
DOC_CACHE=$(doctor_iso)
node -e "
const d=JSON.parse(process.argv[1]);
const e=d.checks.find(c=>c.name==='vector embedder');
if(!e||!e.ok) throw new Error('a completed cache install must pass, got '+JSON.stringify(e));
if(!e.value.includes(process.argv[2])) throw new Error('embedder value must name the cache dir it uses, got '+e.value);
" "$DOC_CACHE" "$ISO_CACHE"
echo "  completed cache install -> embedder ok, names the cache dir"

rm -rf "$ISO_CACHE/node_modules/@huggingface"
DOC_CACHE_NODEV=$(doctor_iso)
node -e "
const e=JSON.parse(process.argv[1]).checks.find(c=>c.name==='vector embedder');
if(!e||e.ok) throw new Error('a cache install without transformers must fail, got '+JSON.stringify(e));
if(!(e.fix||'').includes('memoria setup --vector')) throw new Error('fix must name setup --vector, got '+e.fix);
" "$DOC_CACHE_NODEV"
echo "  cache install without transformers -> failing, fix names setup --vector"

# Sibling node_modules wins even over a completed cache install — the downstream-image and
# developer-checkout shape — and keeps the pre-issue-25 judgement and remedy (SCN-004).
mkdir -p "$ISO_PKG/skills/memoria-vector/node_modules"
mkdir -p "$ISO_CACHE/node_modules/@huggingface/transformers"
DOC_SIB=$(doctor_iso)
node -e "
const d=JSON.parse(process.argv[1]);
const e=d.checks.find(c=>c.name==='vector embedder');
if(!e||e.ok) throw new Error('sibling node_modules without transformers must fail even with a cache install, got '+JSON.stringify(e));
if(e.value.includes('/memoria/vector/')) throw new Error('sibling must win over the cache, got '+e.value);
const f=e.fix||'';
for (const s of ['--omit=dev','NODE_ENV=production','npm i -g','vector-recall.mjs','vector_timeout','inside '+process.argv[2]])
  if(!f.includes(s)) throw new Error('sibling fix must mention '+JSON.stringify(s)+', got: '+f);
" "$DOC_SIB" "$ISO_PKG/skills/memoria-vector"
echo "  sibling node_modules wins over the cache; fix keeps the in-place npm install remedy"

# issue-25: a global `npm i -g` upgrade replaces the helper's directory, so its dependencies now live
# in the user cache under a hash of the helper's lockfile. Exercised on a helper copy with NO sibling
# node_modules (the shape of a fresh global install) and only @libsql/client in the cache, which is
# all the stub provider needs.
echo "[vector] issue-25: helper without sibling node_modules loads deps from the user cache"
ISO_HELPER="$TMP_DIR/helper-cache-deps"
XDG="$TMP_DIR/xdg"
mkdir -p "$ISO_HELPER"
cp "$HELPER_DIR"/*.mjs "$HELPER_DIR/package.json" "$HELPER_DIR/package-lock.json" "$ISO_HELPER/"
LOCK_HASH=$(node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex').slice(0,16))" "$ISO_HELPER/package-lock.json")
CACHE_DEPS="$XDG/memoria/vector/$LOCK_HASH"
mkdir -p "$CACHE_DEPS"
cp "$HELPER_DIR/package.json" "$HELPER_DIR/package-lock.json" "$CACHE_DEPS/"
(cd "$CACHE_DEPS" && npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1) || { echo "  ✗ cache deps install failed"; exit 1; }
VEC25="$TMP_DIR/vectors-25.db"
run25() { env XDG_CACHE_HOME="$XDG" LIBSQL_URL="file:$VEC25" MEMORIA_EMBED_PROVIDER=stub "$@"; }

if run25 node "$ISO_HELPER/vector-ingest.mjs" "$TMP_DIR/payload.json" >/dev/null 2>&1; then
    echo "  ✗ an install without .complete must not be used (an interrupted setup --vector would look installed)"; exit 1
fi
echo "  cache dir without .complete -> not used"

touch "$CACHE_DEPS/.complete"
INGEST25=$(run25 node "$ISO_HELPER/vector-ingest.mjs" "$TMP_DIR/payload.json")
node -e "const d=JSON.parse(process.argv[1]); if(!d.ok||d.embedded!==3) throw new Error('ingest from cache deps failed: '+process.argv[1])" "$INGEST25"
REC25=$(echo '{"query":"quantum flux capacitor","topK":5}' | run25 node "$ISO_HELPER/vector-recall.mjs")
node -e "const d=JSON.parse(process.argv[1]); if(!d.hits.some(h=>h.name==='session:$SID_A')) throw new Error('recall from cache deps missing A: '+process.argv[1])" "$REC25"
echo "  ingest + recall resolve @libsql/client from \$XDG_CACHE_HOME/memoria/vector/<lock hash>"

# A newer helper whose lockfile differs must not load a cache built for another dependency set.
printf '\n' >> "$ISO_HELPER/package-lock.json"
if echo '{"query":"quantum flux capacitor"}' | run25 node "$ISO_HELPER/vector-recall.mjs" >/dev/null 2>&1; then
    echo "  ✗ a lockfile change must not reuse the cache built for the old one"; exit 1
fi
echo "  changed lockfile -> old cache dir ignored"

# Sibling node_modules wins and keeps today's behaviour, model cache location included (SCN-004).
node --input-type=module -e "
const { resolveDepsLocation } = await import(process.argv[1])
const loc = resolveDepsLocation(process.argv[2])
if (loc.source !== 'sibling') throw new Error('sibling node_modules must win, got '+JSON.stringify(loc))
if (loc.modelCacheDir !== null) throw new Error('sibling deps must keep transformers.js default model cache, got '+loc.modelCacheDir)
" "$HELPER_DIR/deps.mjs" "$HELPER_DIR"
echo "  sibling node_modules -> source=sibling, model cache untouched"
# deps.mjs prints its resolution only when run directly; importing it with an argv[1] that is not a
# real path (`node -e '…' foo`) must stay silent and must not throw out of every helper import.
DEPS_IMPORT=$(cd "$HELPER_DIR" && node --input-type=module -e "await import('./deps.mjs'); process.stdout.write('ok')" no-such-file)
[ "$DEPS_IMPORT" = "ok" ] || { echo "  ✗ importing deps.mjs with a bogus argv[1] must neither throw nor print, got: $DEPS_IMPORT"; exit 1; }
echo "  deps.mjs import with a non-path argv[1] -> silent, no throw"

# Review 1ffc3a2 S-4: the model cache location is set by embed.mjs, per source — exercised here with an
# offline stand-in for @huggingface/transformers that records the env.cacheDir it was handed.
FAKE_TF_PKG="$TMP_DIR/fake-tf-pkg"
mkdir -p "$FAKE_TF_PKG"
printf '{"name":"@huggingface/transformers","version":"0.0.0-fake","main":"index.cjs","exports":{".":{"import":"./index.mjs","require":"./index.cjs"}}}\n' > "$FAKE_TF_PKG/package.json"
cat > "$FAKE_TF_PKG/index.cjs" <<'EOF'
const fs = require('node:fs')
exports.env = {}
exports.pipeline = async () => {
  fs.writeFileSync(process.env.FAKE_TF_LOG, JSON.stringify({ cacheDir: exports.env.cacheDir ?? null }))
  return async (texts) => ({ dims: [texts.length, 384], data: new Float32Array(texts.length * 384) })
}
EOF
printf "import cjs from './index.cjs'\nexport const env = cjs.env\nexport const pipeline = cjs.pipeline\nexport default cjs\n" > "$FAKE_TF_PKG/index.mjs"
embed_once() { (cd "$1" && env XDG_CACHE_HOME="$2" FAKE_TF_LOG="$3" MEMORIA_EMBED_PROVIDER=local node --input-type=module -e "const { embedTexts } = await import('./embed.mjs'); await embedTexts(['x'], 'query')"); }

SIB_HELPER="$TMP_DIR/helper-sibling-fake"
mkdir -p "$SIB_HELPER/node_modules/@huggingface"
cp "$HELPER_DIR"/*.mjs "$HELPER_DIR/package.json" "$HELPER_DIR/package-lock.json" "$SIB_HELPER/"
cp -R "$FAKE_TF_PKG" "$SIB_HELPER/node_modules/@huggingface/transformers"
embed_once "$SIB_HELPER" "$TMP_DIR/xdg-sib" "$TMP_DIR/tf-sib.log"
node -e "const l=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(l.cacheDir!==null) throw new Error('sibling deps must leave env.cacheDir at the transformers.js default, got '+l.cacheDir)" "$TMP_DIR/tf-sib.log"
echo "  sibling deps -> embed.mjs leaves the model cache at transformers.js's default"

CACHE_HELPER="$TMP_DIR/helper-cache-fake"
mkdir -p "$CACHE_HELPER"
cp "$HELPER_DIR"/*.mjs "$HELPER_DIR/package.json" "$HELPER_DIR/package-lock.json" "$CACHE_HELPER/"
XDG_FAKE="$(cd "$TMP_DIR" && pwd -P)/xdg-fake-tf"
FAKE_CACHE="$XDG_FAKE/memoria/vector/$LOCK_HASH"
mkdir -p "$FAKE_CACHE/node_modules/@huggingface"
cp "$HELPER_DIR/package.json" "$FAKE_CACHE/"
cp -R "$FAKE_TF_PKG" "$FAKE_CACHE/node_modules/@huggingface/transformers"
touch "$FAKE_CACHE/.complete"
embed_once "$CACHE_HELPER" "$XDG_FAKE" "$TMP_DIR/tf-cache.log"
node -e "const l=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(l.cacheDir!==process.argv[2]) throw new Error('cache deps must put the model in '+process.argv[2]+', got '+l.cacheDir)" "$TMP_DIR/tf-cache.log" "$XDG_FAKE/memoria/vector/models"
echo "  cache deps -> embed.mjs points the model cache at \$XDG_CACHE_HOME/memoria/vector/models"

# Review 1ffc3a2 S-3: the sibling path must not newly depend on a resolvable home directory.
cat > "$TMP_DIR/no-home.mjs" <<'EOF'
import os from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
os.homedir = () => { throw new Error('uv_os_homedir: no home') }
syncBuiltinESMExports()
EOF
NOHOME=$(env -u XDG_CACHE_HOME node --import "$TMP_DIR/no-home.mjs" --input-type=module -e "
const { resolveDepsLocation } = await import(process.argv[1]); process.stdout.write(resolveDepsLocation(process.argv[2]).source)
" "$HELPER_DIR/deps.mjs" "$SIB_HELPER")
[ "$NOHOME" = "sibling" ] || { echo "  ✗ sibling resolution must survive an unresolvable home directory, got: $NOHOME"; exit 1; }
echo "  sibling resolution -> independent of os.homedir()"

# Review 1ffc3a2 N-2: a relative XDG_CACHE_HOME is invalid per XDG and must be ignored.
REL=$(cd "$TMP_DIR" && env XDG_CACHE_HOME=relcache HOME="$TMP_DIR/fakehome" node "$CACHE_HELPER/deps.mjs")
node -e "const d=JSON.parse(process.argv[1]); if(!d.cacheDir.startsWith(process.argv[2]+'/.cache/memoria/vector/')) throw new Error('relative XDG_CACHE_HOME must fall back to ~/.cache, got '+d.cacheDir)" "$REL" "$TMP_DIR/fakehome"
echo "  relative XDG_CACHE_HOME -> ignored, falls back to ~/.cache"

echo "[vector] stats exposes vector route counters"
STATS=$(env MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" stats --json)
node -e "
const d=JSON.parse(process.argv[1]);
const rc=d.data.recallRouting.routeCounts;
for (const k of ['vector','hybrid_vector','vector_unavailable','vector_timeout']) if(typeof rc[k]!=='number') throw new Error('routeCounts missing '+k);
if(rc.hybrid_vector<1||rc.vector_unavailable<1||rc.vector_timeout<1) throw new Error('vector routes not counted: '+JSON.stringify(rc));
" "$STATS"
env MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" stats | grep -q "vector_routes:" || { echo "  ✗ stats text missing vector_routes line"; exit 1; }
echo "  stats counters ok"
stop_server

if [ "${MEMORIA_VECTOR_E2E_REAL:-0}" = "1" ]; then
    echo "[vector] REAL model semantic assertion (lexically-disjoint query)"
    PORT4=$((PORT+3)); URL4="http://localhost:$PORT4"
    VECDB2="$TMP_DIR/vectors-real.db"
    start_server "$PORT4" LIBSQL_URL="file:$VECDB2" MEMORIA_EMBED_PROVIDER=local MEMORIA_VECTOR_TIMEOUT_MS=120000
    SID_R=$(curl -sf -X POST "$URL4/v1/remember" -H 'Content-Type: application/json' \
        -d '{"project":"vec","summary":"Q3 budget and revenue forecast","events":[]}' \
        | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.sessionId)")
    cat > "$TMP_DIR/payload-real.json" <<EOF
{"entities":[{"id":"session:$SID_R","type":"session","name":"$SID_R","text":"Q3 budget and revenue forecast"}]}
EOF
    LIBSQL_URL="file:$VECDB2" MEMORIA_EMBED_PROVIDER=local node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload-real.json" >/dev/null
    RES=$(curl -sf -X POST "$URL4/v1/recall" -H 'Content-Type: application/json' -d '{"query":"money planning and financial projections","mode":"vector"}')
    node -e "
const d=JSON.parse(process.argv[1]);
if(!d.data.map(h=>h.id).includes('$SID_R')) throw new Error('semantic recall failed to surface lexically-disjoint memory: '+JSON.stringify(d.data));
if(!['vector','hybrid_vector'].includes(d.meta.route_mode)) throw new Error('unexpected route: '+d.meta.route_mode);
" "$RES"
    echo "  real-model semantic hit ok"
    stop_server
fi

echo "[vector] (AC-2/issue-18) 向量層未啟用時 doctor 不得變紅"
# 這是 characterization 守門:它現在就該是綠的,價值在「加了覆蓋率之後仍然綠」。
# issue-12 明文立過這條——讓沒開這個選用功能的人看到紅燈,會訓練所有人忽略 doctor。
DOC_OFF=$(env -u LIBSQL_URL MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.ok !== true) throw new Error('doctor 在未啟用向量層時變紅了: '+JSON.stringify(d.checks.filter(c=>!c.ok)));
const cov=d.checks.find(c=>/coverage|覆蓋/.test(c.name));
if(cov && cov.ok !== true) throw new Error('未啟用時覆蓋率檢查不得為 false: '+JSON.stringify(cov));
" "$DOC_OFF"
echo "  ok=true，未啟用不算不健康"

echo "[vector] (AC-1/issue-18) doctor 報出向量覆蓋率與補救指令"
# 此時 $VECDB 只 ingest 了少數實體,而 home 裡的 sessions/decisions/nodes 更多——天然的缺口。
DOC_ON=$(env LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub MEMORIA_HOME="$TMP_DIR/home" \
    "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const cov=d.checks.find(c=>c.name==='vector coverage');
if(!cov) throw new Error('沒有 vector coverage 這一項: '+d.checks.map(c=>c.name).join(', '));
const m=/embedded=(\\d+).*expected=(\\d+).*missing=(\\d+)/.exec(cov.value);
if(!m) throw new Error('coverage 的 value 沒有三個數字: '+cov.value);
const [,e,x,ms]=m.map(Number);
if(x <= 0) throw new Error('expected 必須 > 0,實得 '+x);
if(e + ms !== x) throw new Error('embedded + missing 應等於 expected: '+cov.value);
if(ms > 0 && cov.ok !== false) throw new Error('missing>0 時應為 not ok');
if(ms > 0 && !/vector-ingest/.test(cov.fix||'')) throw new Error('fix 未指出 ingest 步驟: '+cov.fix);
" "$DOC_ON"
echo "  embedded/expected/missing 齊備，缺口時附上 ingest 指令"

# 設了 LIBSQL_URL 但從未 ingest——向量庫檔案根本不存在。那不是「量不到」,那是量到 0,
# 而且正是語意召回會安靜回空的那個狀態,必須亮紅燈並給出補救。
DOC_NEVER=$(env LIBSQL_URL="file:$TMP_DIR/never-ingested.db" MEMORIA_HOME="$TMP_DIR/home" \
    MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const cov=d.checks.find(c=>c.name==='vector coverage');
if(!cov) throw new Error('未 ingest 時仍須報出覆蓋率');
if(!/embedded=0 /.test(cov.value)) throw new Error('應為量到 0，而非 not measured: '+cov.value);
if(cov.ok !== false) throw new Error('從未 ingest 是紅燈狀態');
if(!/vector-ingest/.test(cov.fix||'')) throw new Error('未給出補救指令');
" "$DOC_NEVER"
echo "  從未 ingest -> 量到 0 並亮紅燈，非 not measured"

# override 時該向量庫可能根本不是我們的 ingest 在填的,量了也不代表什麼,而印出的補救指令
# 更可能不適用——跳過是對的,但要具名說「沒量」,不能靜默省略那一行。
DOC_OVR=$(env LIBSQL_URL="file:$VECDB" MEMORIA_HOME="$TMP_DIR/home" \
    MEMORIA_VECTOR_RECALL_CMD="$ROOT_DIR/skills/memoria-vector/vector-recall.mjs" \
    "$ROOT_DIR/cli" doctor --json)
node -e "
const d=JSON.parse(process.argv[1]);
const cov=d.checks.find(c=>c.name==='vector coverage');
if(!cov) throw new Error('override 時仍須報出這一行（具名跳過，不得省略）');
if(cov.ok !== true) throw new Error('無法量測不等於不健康');
if(!/not measured/.test(cov.value)) throw new Error('必須說明是沒量，而非量到 0: '+cov.value);
" "$DOC_OVR"
echo "  override -> 具名跳過，未誤報為不健康"

echo "[vector] (issue-27) doctor 的覆蓋率修法可原樣執行，執行後 missing=0"
# 修法原本是兩行說明：相對於套件根目錄的 skills/... 路徑加上 <home>、<payload.json> 佔位符，照著打跑不起來。
# 這裡把 "Run: " 之後的命令原樣交給 bash -c，工作目錄刻意不在 repo 裡。
fix_cmd() {
  node -e "
const cov=JSON.parse(process.argv[1]).checks.find(c=>c.name==='vector coverage');
const i=(cov&&cov.fix||'').lastIndexOf('Run: ');
if(cov.ok!==false||i<0) throw new Error('missing>0 時 fix 必須以 Run: <命令> 結尾: '+JSON.stringify(cov));
process.stdout.write(cov.fix.slice(i+5));
" "$1"
}
EXPORTS_BEFORE=$(find "$TMP_DIR/home" -path '*exports*' -type f 2>/dev/null | wc -l)
# 審查 d22e5cb S-1：run-sync-with-enhancement.sh 會在 MCP ingest 成功後推進 memory_sync_state 的游標，向量庫卻可能
# 沒跟上。產生器只取游標之後的節點，所以照修法跑會 rc=0、embedded=0、missing 不變。這裡先放一個未來的游標。
node -e "
const db=new (require('$ROOT_DIR/scripts/lib/sqlite.cjs'))(process.argv[1]);
db.prepare('INSERT OR REPLACE INTO memory_sync_state (target, cursor_updated_at, updated_at) VALUES (?, ?, ?)').run('mcp-memory-libsql','2999-01-01T00:00:00.000Z',new Date().toISOString());
db.close();
" "$TMP_DIR/home/.memory/sessions.db"
FIX_CMD=$(fix_cmd "$DOC_ON")
(cd "$TMP_DIR" && env LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub bash -c "$FIX_CMD") >/dev/null \
  || { echo "✗ doctor 的修法執行失敗: $FIX_CMD"; exit 1; }
DOC_FIXED=$(env LIBSQL_URL="file:$VECDB" MEMORIA_EMBED_PROVIDER=stub MEMORIA_HOME="$TMP_DIR/home" "$ROOT_DIR/cli" doctor --json)
node -e "
const cov=JSON.parse(process.argv[1]).checks.find(c=>c.name==='vector coverage');
if(!/missing=0\$/.test(cov.value)||cov.ok!==true) throw new Error('照修法執行後仍有缺口: '+cov.value);
" "$DOC_FIXED"
EXPORTS_AFTER=$(find "$TMP_DIR/home" -path '*exports*' -type f 2>/dev/null | wc -l)
[ "$EXPORTS_AFTER" -eq "$EXPORTS_BEFORE" ] || { echo "✗ 修法在資料根留下 payload 檔（$EXPORTS_BEFORE -> $EXPORTS_AFTER）"; exit 1; }
echo "  修法原樣執行後 missing=0（即使已有 sync 游標），資料根沒有多出檔案"

# 失敗路徑：ingest 失敗時整串命令必須以非 0 結束，不能被最後的清理吞掉。
FIX_NEVER=$(fix_cmd "$DOC_NEVER")
FIX_RC=0
# 用 sh 執行：agent 貼上命令的 shell 不一定是 bash（Debian 系的 sh 是 dash）。
(cd "$TMP_DIR" && env LIBSQL_URL="file:$TMP_DIR/no-such-dir/x.db" MEMORIA_EMBED_PROVIDER=stub sh -c "$FIX_NEVER") >/dev/null 2>&1 || FIX_RC=$?
[ "$FIX_RC" -ne 0 ] || { echo "✗ ingest 失敗時修法仍以 0 結束: $FIX_NEVER"; exit 1; }
echo "  ingest 失敗時修法以非 0 結束（sh，rc=$FIX_RC）"

# 審查 d22e5cb S-2：產生器固定讀 <home>/.memory/sessions.db。MEMORIA_DB_PATH 指向別處時，可執行的命令會把另一份語料
# 寫進向量庫，筆數剛好相符時還會變成 missing=0 的假綠燈，所以這時不能印 Run:。
cp "$TMP_DIR/home/.memory/sessions.db" "$TMP_DIR/elsewhere.db"
DOC_DBP=$(env LIBSQL_URL="file:$TMP_DIR/never-ingested.db" MEMORIA_EMBED_PROVIDER=stub MEMORIA_HOME="$TMP_DIR/home" \
    MEMORIA_DB_PATH="$TMP_DIR/elsewhere.db" "$ROOT_DIR/cli" doctor --json)
node -e "
const cov=JSON.parse(process.argv[1]).checks.find(c=>c.name==='vector coverage');
if(cov.ok!==false) throw new Error('前提：這個情況應該有缺口: '+cov.value);
if(/Run: /.test(cov.fix||'')) throw new Error('MEMORIA_DB_PATH 與資料根不一致時不得印出可執行命令: '+cov.fix);
if(!/MEMORIA_DB_PATH/.test(cov.fix||'')) throw new Error('fix 必須說明是 MEMORIA_DB_PATH 的緣故: '+cov.fix);
" "$DOC_DBP"
echo "  MEMORIA_DB_PATH 指向別處 -> 不印可執行命令，改為說明"

# issue-31 SCN-005：payload 產生器只帶有記憶節點的 session，沒有節點的 session 永遠進不了向量庫。
# doctor 原本只印 ingest 修法，照做永遠補不完，各 agent 收尾就一直重跑。
echo "[vector] SCN-005 doctor 對沒有記憶節點的 session 給出補得齊的修法"
H31V="$TMP_DIR/home-31v"
VEC31V="$TMP_DIR/vectors-31v.db"
cli31v() { env MEMORIA_HOME="$H31V" LIBSQL_URL="file:$VEC31V" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" "$@"; }
cli31v init >/dev/null
cli31v remember "有節點的決策 alpha" --project vec >/dev/null
MEMORIA_INDEX_AUTOBUILD=0 cli31v remember "沒有節點的決策 beta" --project vec >/dev/null
DOC31=$(cli31v doctor --json || true)
node -e "
const d=JSON.parse(process.argv[1]);
const tree=d.checks.find(c=>c.name==='tree index');
if(!tree) throw new Error('沒有 tree index 這一項: '+d.checks.map(c=>c.name).join(', '));
if(tree.ok!==false||!/missing=1\b/.test(tree.value)) throw new Error('tree index 應失敗且 missing=1: '+JSON.stringify(tree));
const cov=d.checks.find(c=>c.name==='vector coverage');
const i=(cov.fix||'').lastIndexOf('Run: ');
const cmd=(cov.fix||'').slice(i+5);
if(i<0||!/^\(?MEMORIA_HOME=.* index build && /.test(cmd)) throw new Error('vector coverage 修法應以 index build 開頭: '+cov.fix);
if(cmd.indexOf('index build')>cmd.indexOf('vector-ingest')) throw new Error('index build 必須在 ingest 之前: '+cmd);
" "$DOC31"
FIX31=$(fix_cmd "$DOC31")
(cd "$TMP_DIR" && env -u MEMORIA_HOME LIBSQL_URL="file:$VEC31V" MEMORIA_EMBED_PROVIDER=stub sh -c "$FIX31") >/dev/null \
    || { echo "  ✗ SCN-005 修法執行失敗: $FIX31"; exit 1; }
DOC31_FIXED=$(cli31v doctor --json || true)
node -e "
const d=JSON.parse(process.argv[1]);
const tree=d.checks.find(c=>c.name==='tree index');
if(tree&&tree.ok!==true) throw new Error('照修法執行後 tree index 仍有缺口: '+tree.value);
const cov=d.checks.find(c=>c.name==='vector coverage');
if(!/missing=0\$/.test(cov.value)||cov.ok!==true) throw new Error('照修法執行後 vector coverage 仍有缺口: '+cov.value);
" "$DOC31_FIXED"
# 沒有 tree index 缺口、只缺向量時，修法與變更前相同：不帶 index build。
(cd "$HELPER_DIR" && LIBSQL_URL="file:$VEC31V" node --input-type=module -e "
const { importDep } = await import('./deps.mjs')
const { createClient } = await importDep('@libsql/client')
const db = createClient({ url: process.env.LIBSQL_URL })
await db.execute(\"DELETE FROM memoria_vectors WHERE name LIKE 'session:%'\")
db.close()
")
DOC31_VEC=$(cli31v doctor --json || true)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.checks.some(c=>c.name==='tree index')) throw new Error('沒有缺口時不應出現 tree index 失敗項');
const cov=d.checks.find(c=>c.name==='vector coverage');
if(cov.ok!==false) throw new Error('前提：應有向量缺口: '+cov.value);
if(/index build/.test(cov.fix||'')) throw new Error('沒有 tree index 缺口時修法不應帶 index build: '+cov.fix);
" "$DOC31_VEC"
echo "  有缺口 -> tree index 失敗、修法先 index build，執行後兩者 missing=0；只缺向量 -> 修法不變"

# issue-34: a note is indexed twice (session:note-{fp}, decision:noteev-{fp}), so the semantic route
# returned both halves too. The index text below matches the query while the local text does not,
# so only the vector route can fill the slots a collapsed pair frees — and it must do so from the
# helper run it already made (a counting wrapper stands in for the helper).
echo "[vector] issue-34 AC-2 成對筆記只佔一格，語意路由補滿 top-k 且不重跑 helper"
H34V="$TMP_DIR/home-34v"
VEC34V="$TMP_DIR/vectors-34v.db"
COUNT34="$TMP_DIR/helper-runs-34"
cat > "$TMP_DIR/count-helper.mjs" <<EOF
import { appendFileSync } from 'node:fs'
appendFileSync('$COUNT34', 'run\n')
await import('$HELPER_DIR/vector-recall.mjs')
EOF
cli34v() { env MEMORIA_HOME="$H34V" LIBSQL_URL="file:$VEC34V" MEMORIA_EMBED_PROVIDER=stub MEMORIA_VECTOR_RECALL_CMD="$TMP_DIR/count-helper.mjs" "$ROOT_DIR/cli" "$@"; }
cli34v init >/dev/null
ENTITIES34=""
for i in 1 2 3 4 5; do
    FP=$(cli34v remember "本機文字不含查詢詞的第 $i 則筆記" --project vec34 --rationale "理由 $i" --json \
        | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.noteId)")
    ENTITIES34="$ENTITIES34{\"id\":\"session:note-$FP\",\"type\":\"session\",\"name\":\"note $i\",\"text\":\"wombat burrow survey $i\"},"
    ENTITIES34="$ENTITIES34{\"id\":\"decision:noteev-$FP\",\"type\":\"decision\",\"name\":\"note $i\",\"text\":\"wombat burrow survey $i\"},"
done
echo "{\"entities\":[${ENTITIES34%,}]}" > "$TMP_DIR/payload-34.json"
LIBSQL_URL="file:$VEC34V" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$TMP_DIR/payload-34.json" >/dev/null
rm -f "$COUNT34"
RES34=$(cli34v recall "wombat burrow survey" --project vec34 --mode vector --top-k 3 --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.meta.route_mode!=='vector') throw new Error('前提：只有語意路由命中，route_mode 應為 vector，實際 '+d.meta.route_mode);
const fp=d.data.map(h=>h.id.replace(/^noteev-/,'').replace(/^note-/,''));
if(d.data.length!==3||new Set(fp).size!==3) throw new Error('--top-k 3 應回 3 則不同筆記，實際 '+d.data.map(h=>h.id).join(' '));
" "$RES34"
[ "$(wc -l < "$COUNT34")" = "1" ] || { echo "  ✗ 一次 recall 應只跑一次 helper，實際 $(wc -l < "$COUNT34") 次"; exit 1; }
echo "  route_mode=vector、3 則不同筆記，helper 只跑一次"

# issue-35: a semantic query that ran but matched nothing used to read route_mode=keyword with no
# other trace, so callers concluded --mode vector was broken. route_mode keeps its value (it is the
# key routeUtility groups by); meta.vector_hits says how many rows the semantic route contributed.
# Index text matches the query, local text does not, so only the vector route can find vec35 —
# and vec35bare has no vectors at all, which makes the helper answer ok with nothing that maps.
# Each vec35 note is indexed as both halves, as the real payload does: 4 semantic rows, 2 notes.
echo "[vector] issue-35 SCN-001／SCN-002 meta.vector_hits 說明語意查詢有沒有命中"
H35V="$TMP_DIR/home-35v"
VEC35V="$TMP_DIR/vectors-35v.db"
cli35v() { env MEMORIA_HOME="$H35V" LIBSQL_URL="file:$VEC35V" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" "$@"; }
cli35v init >/dev/null
ENTITIES35=""
for i in 1 2; do
    FP=$(cli35v remember "本機文字不含查詢詞的第 $i 則筆記" --project vec35 --rationale "理由 $i" --json \
        | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.noteId)")
    ENTITIES35="$ENTITIES35{\"id\":\"session:note-$FP\",\"type\":\"session\",\"name\":\"note $i\",\"text\":\"okapi grassland census $i\"},"
    ENTITIES35="$ENTITIES35{\"id\":\"decision:noteev-$FP\",\"type\":\"decision\",\"name\":\"note $i\",\"text\":\"okapi grassland census record $i\"},"
done
cli35v remember "沒有向量的一則筆記" --project vec35bare --rationale "只用來讓 project 存在" >/dev/null
echo "{\"entities\":[${ENTITIES35%,}]}" > "$TMP_DIR/payload-35.json"
# A store this small is searched exactly (issue-48), so one build returns every row; the premise
# "the helper returns all N rows" is still checked with the k recall itself sends (top_k 5 ×
# overfetch 3 = 15). Before issue-48 the approximate index missed a whole note in about 1 build in
# 4, and this helper rebuilt the store until it held. $1 = store, $2 = payload, $3 = query, $4 = rows.
build_full_index35() {
    rm -f "$1"*
    LIBSQL_URL="file:$1" MEMORIA_EMBED_PROVIDER=stub node "$HELPER_DIR/vector-ingest.mjs" "$2" >/dev/null
    local rows
    rows=$(echo "{\"query\":\"$3\",\"topK\":15}" | LIBSQL_URL="file:$1" MEMORIA_EMBED_PROVIDER=stub \
        node "$HELPER_DIR/vector-recall.mjs" | node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8')).hits.length))")
    [ "$rows" = "$4" ] || { echo "  ✗ 前提：helper 應回 $4 列語意命中，實際 $rows"; exit 1; }
}
build_full_index35 "$VEC35V" "$TMP_DIR/payload-35.json" "okapi grassland census" 4

RES35A=$(cli35v recall "okapi grassland census" --project vec35bare --mode vector --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.meta.route_mode!=='keyword') throw new Error('SCN-001 route_mode 應維持 keyword，實際 '+d.meta.route_mode);
if(d.meta.fallback_used!==false) throw new Error('SCN-001 fallback_used 應維持 false');
if(d.meta.vector_hits!==0) throw new Error('SCN-001 語意查詢沒有命中時 vector_hits 應為 0，實際 '+d.meta.vector_hits);
" "$RES35A"
OUT35A=$(cli35v recall "okapi grassland census" --project vec35bare --mode vector)
printf '%s\n' "$OUT35A" | grep -q "語意查詢有執行，沒有命中" \
    || { echo "  ✗ SCN-001 人讀輸出應說明語意查詢有執行但沒有命中："; printf '%s\n' "$OUT35A"; exit 1; }

RES35B=$(cli35v recall "okapi grassland census" --project vec35 --mode vector --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.meta.route_mode!=='vector') throw new Error('SCN-002 route_mode 應維持 vector，實際 '+d.meta.route_mode);
if(d.meta.vector_hits!==2) throw new Error('SCN-002 兩則筆記（4 列語意命中）時 vector_hits 應為 2，實際 '+d.meta.vector_hits+'；命中 '+d.data.map(h=>h.id).join(' '));
if(d.data.length!==2) throw new Error('前提：應回 2 則筆記，實際 '+d.data.length);
" "$RES35B"
OUT35B=$(cli35v recall "okapi grassland census" --project vec35 --mode vector)
if printf '%s\n' "$OUT35B" | grep -q "語意查詢有執行，沒有命中"; then echo "  ✗ SCN-002 有命中時不應印沒有命中的說明"; exit 1; fi
# SCN-005: a semantic-only hit has no relevance (issue-9), so it is unmeasured, not weak.
printf '%s\n' "$OUT35B" | grep -q "^- \[ n/a \]" || { echo "  ✗ 前提：只靠語意命中的列應印 n/a"; printf '%s\n' "$OUT35B"; exit 1; }
if printf '%s\n' "$OUT35B" | grep -q "弱命中"; then echo "  ✗ SCN-005 沒有 relevance 的命中不應標弱命中"; exit 1; fi
for MODE35 in keyword hybrid tree; do
    RES35M=$(cli35v recall "okapi grassland census" --project vec35 --mode "$MODE35" --json)
    node -e "if('vector_hits' in JSON.parse(process.argv[1]).meta) throw new Error('SCN-002 mode=$MODE35 不應有 vector_hits')" "$RES35M"
done
# Degraded: route_mode already names the cause, so the field stays absent.
RES35D=$(env -u LIBSQL_URL MEMORIA_HOME="$H35V" "$ROOT_DIR/cli" recall "okapi grassland census" --project vec35 --mode vector --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.meta.route_mode!=='vector_unavailable') throw new Error('前提：未設定 LIBSQL_URL 應降級為 vector_unavailable，實際 '+d.meta.route_mode);
if('vector_hits' in d.meta) throw new Error('降級時不應有 vector_hits');
" "$RES35D"
echo "  語意 0 筆 -> vector_hits=0 且人讀輸出說明；2 筆 -> 2；非 vector 模式與降級時沒有這個欄位"

# SCN-006 for vector_hits sits here rather than in test-http-api.sh: this script installs the
# helper's deps, and the http-mcp group runs test-http-api first. project_known is covered there.
echo "[vector] issue-35 SCN-006 POST /v1/recall 帶與 CLI 相同的 vector_hits"
PORT35=$((PORT + 35))
env MEMORIA_HOME="$H35V" MEMORIA_PORT="$PORT35" LIBSQL_URL="file:$VEC35V" MEMORIA_EMBED_PROVIDER=stub \
    "$ROOT_DIR/cli" serve >"$TMP_DIR/server-$PORT35.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 30); do curl -sf "http://localhost:$PORT35/v1/health" >/dev/null 2>&1 && break; sleep 0.2; done
for PROJ35 in vec35bare vec35; do
    HTTP35=$(curl -sf -X POST "http://localhost:$PORT35/v1/recall" -H 'Content-Type: application/json' \
        -d "{\"query\":\"okapi grassland census\",\"mode\":\"vector\",\"project\":\"$PROJ35\"}")
    CLI35=$(cli35v recall "okapi grassland census" --project "$PROJ35" --mode vector --json)
    node -e "
const h=JSON.parse(process.argv[1]).meta, c=JSON.parse(process.argv[2]).meta;
const want=process.argv[3]==='vec35'?2:0;
if(h.vector_hits!==want) throw new Error('HTTP project=$PROJ35 vector_hits 應為 '+want+'，實際 '+h.vector_hits);
if(c.vector_hits!==h.vector_hits||c.project_known!==h.project_known||h.project_known!==true)
  throw new Error('CLI 與 HTTP 的 meta 不同：'+JSON.stringify([c.vector_hits,c.project_known,h.vector_hits,h.project_known]));
" "$HTTP35" "$CLI35" "$PROJ35"
done
stop_server
echo "  HTTP 與 CLI 的 vector_hits、project_known 相同（0 筆與 2 筆）"

# review-14b4625 S1: vector_hits counted the helper's first top_k rows even when an issue-34 refill
# fused 2 × top_k of them, so 5 notes returned from the semantic route read vector_hits=3. It also
# counted superseded memories, which the result drops. Five notes, each indexed as both halves:
# both halves carry the same text. The helper embeds name + text, so under the stub embedding note 1's
# two rows sit closest (0.2333) and the other 8 rows tie (0.2454): the first 5 rows are note 1's pair
# plus any 3 of the 8, which is 3 or 4 notes. The refill therefore always runs, and the old count
# (3 or 4, never 5) failed every run. In the superseded case the old count is the same 3 or 4 against
# an expected 4, so it fails only when the tie order gives 3; a mutation test (dropping the superseded
# filter reads 5) is what shows that assertion guards it.
echo "[vector] issue-35 vector_hits 計入補位那一輪的語意候選，扣掉被取代的"
H35R="$TMP_DIR/home-35r"
VEC35R="$TMP_DIR/vectors-35r.db"
cli35r() { env MEMORIA_HOME="$H35R" LIBSQL_URL="file:$VEC35R" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" "$@"; }
cli35r init >/dev/null
ENTITIES35R=""
for i in 1 2 3 4 5; do
    FP=$(cli35r remember "本機文字不含查詢詞的補位筆記 $i" --project vec35r --rationale "理由 $i" --json \
        | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.noteId)")
    [ "$i" = 5 ] && FP35R_LAST="$FP"
    ENTITIES35R="$ENTITIES35R{\"id\":\"session:note-$FP\",\"type\":\"session\",\"name\":\"note $i\",\"text\":\"pangolin night survey $i\"},"
    ENTITIES35R="$ENTITIES35R{\"id\":\"decision:noteev-$FP\",\"type\":\"decision\",\"name\":\"note $i\",\"text\":\"pangolin night survey $i\"},"
done
echo "{\"entities\":[${ENTITIES35R%,}]}" > "$TMP_DIR/payload-35r.json"
build_full_index35 "$VEC35R" "$TMP_DIR/payload-35r.json" "pangolin night survey" 10
RES35R=$(cli35r recall "pangolin night survey" --project vec35r --mode vector --top-k 5 --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.meta.route_mode!=='vector') throw new Error('前提：只有語意路由命中，route_mode 應為 vector，實際 '+d.meta.route_mode);
if(d.data.length!==5) throw new Error('前提：補位後應回 5 則筆記，實際 '+d.data.length);
if(d.meta.vector_hits!==5) throw new Error('補位後 5 則都來自語意命中，vector_hits 應為 5，實際 '+d.meta.vector_hits);
" "$RES35R"
# The superseding note matches nothing, so the result and the count each lose one memory.
cli35r remember "取代第 5 則的新筆記" --project vec35r --rationale "取代" --supersedes "note-$FP35R_LAST" >/dev/null
RES35R=$(cli35r recall "pangolin night survey" --project vec35r --mode vector --top-k 5 --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.data.length!==4) throw new Error('前提：第 5 則被取代後應回 4 則，實際 '+d.data.length);
if(d.meta.vector_hits!==4) throw new Error('被取代的記憶不應計入，vector_hits 應為 4，實際 '+d.meta.vector_hits);
" "$RES35R"
RES35R=$(cli35r recall "pangolin night survey" --project vec35r --mode vector --top-k 5 --include-superseded --json)
node -e "
const d=JSON.parse(process.argv[1]);
if(d.meta.vector_hits!==d.data.length||d.data.length!==5) throw new Error('--include-superseded 時應回 5 則且 vector_hits 相同，實際 '+d.data.length+'/'+d.meta.vector_hits);
" "$RES35R"
echo "  補位後 5 則 -> vector_hits=5；被取代 1 則 -> 4；--include-superseded -> 5"

echo "[vector] issue-37 remember 寫入後向量庫有缺口時當下提示"
# remember 會建 tree index，但不寫向量庫；補上之前語意召回查不到，只有收尾的 doctor 才看得出來。
# 提示的筆數必須和 doctor 的 missing 一致，否則兩邊說的缺口對不起來。
H37="$TMP_DIR/home-37"; V37="$TMP_DIR/vectors-37.db"; I37_FAILS=0
fail37() { echo "  ✗ $1"; I37_FAILS=$((I37_FAILS + 1)); }
r37() { env MEMORIA_HOME="$H37" "$@"; }
r37 "$ROOT_DIR/cli" init >/dev/null
# AC-1：啟用語意召回、向量庫從未 ingest（量到 0），寫入一則新筆記。
OUT37=$(r37 LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" remember "okapi census uses drone transects" --project vec37)
D37H=$(r37 LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" doctor --json)
J37=$(r37 LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" remember "okapi census second season plan" --project vec37 --json)
D37=$(r37 LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" doctor --json)
doc_missing37() { node -e "
const cov=JSON.parse(process.argv[1]).checks.find(c=>c.name==='vector coverage');
const m=/missing=(\\d+)/.exec(cov&&cov.value||''); process.stdout.write(m?m[1]:'none');" "$1"; }
DOC_MISSING=$(doc_missing37 "$D37")
J37_MISSING=$(node -e "const d=JSON.parse(process.argv[1]).data; process.stdout.write(String(d.vector_missing))" "$J37")
[ "$DOC_MISSING" != none ] && [ "$DOC_MISSING" -ge 1 ] || fail37 "前提：doctor 應量到缺口，實得 $DOC_MISSING"
[ "$J37_MISSING" = "$DOC_MISSING" ] || fail37 "AC-1：--json 的 data.vector_missing ($J37_MISSING) 應等於 doctor 的 missing ($DOC_MISSING)"
OUT37_LINE=$(printf '%s\n' "$OUT37" | grep -F -- '- vector coverage: 缺 ' || true)
[ -n "$OUT37_LINE" ] || fail37 "AC-1：人讀輸出沒有缺口提示: $OUT37"
printf '%s' "$OUT37_LINE" | grep -qF 'memoria doctor' || fail37 "AC-1：提示沒有指向 memoria doctor: $OUT37_LINE"
OUT37_N=$(printf '%s' "$OUT37_LINE" | sed -E 's/.*缺 ([0-9]+) 筆.*/\1/')
[ "$OUT37_N" -ge 1 ] 2>/dev/null || fail37 "AC-1：提示沒有寫出缺幾筆: $OUT37_LINE"
# 人讀那則寫完當下就量 doctor，兩邊的筆數要相同（review-8705ad3 N2）。
[ "$OUT37_N" = "$(doc_missing37 "$D37H")" ] || fail37 "AC-1：人讀提示的筆數 ($OUT37_N) 應等於當下 doctor 的 missing ($(doc_missing37 "$D37H"))"
# AC-2：照 doctor 的修法補完之後，重寫同一則（created:false）不再提示，--json 也沒有 vector_missing。
FIX37=$(fix_cmd "$D37")
(cd "$TMP_DIR" && env LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub bash -c "$FIX37") >/dev/null || fail37 "前提：doctor 修法執行失敗"
AGAIN37=$(r37 LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" remember "okapi census second season plan" --project vec37 --json)
node -e "const d=JSON.parse(process.argv[1]).data; if(d.created!==false) throw new Error('前提：應為 created:false '+process.argv[1]); if('vector_missing' in d) throw new Error('補完後不應有 vector_missing: '+process.argv[1])" "$AGAIN37" || fail37 "AC-2：補完向量後仍帶 vector_missing"
AGAIN37H=$(r37 LIBSQL_URL="file:$V37" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" remember "okapi census uses drone transects" --project vec37)
printf '%s' "$AGAIN37H" | grep -qF 'vector coverage' && fail37 "AC-2：補完向量後人讀輸出仍有提示: $AGAIN37H"
# AC-2：未啟用語意召回、helper 被覆寫（覆蓋率無法判定）時都不提示。
NOV37=$(r37 "$ROOT_DIR/cli" remember "okapi note without vector" --project vec37 --json)
node -e "if('vector_missing' in JSON.parse(process.argv[1]).data) throw new Error(process.argv[1])" "$NOV37" || fail37 "AC-2：未啟用語意召回卻帶 vector_missing"
OVR37=$(r37 LIBSQL_URL="file:$TMP_DIR/never-37.db" MEMORIA_VECTOR_RECALL_CMD="$HELPER_DIR/vector-recall.mjs" "$ROOT_DIR/cli" remember "okapi note with override" --project vec37)
printf '%s' "$OVR37" | grep -qF 'vector coverage' && fail37 "AC-2：helper 被覆寫時不應提示: $OVR37"
# 遠端 libSQL 量不到覆蓋率（只讀得到 file:），不連線、不提示（review-8705ad3 N3）。
RC37R=0
REM37=$(r37 LIBSQL_URL="libsql://memoria-37.invalid" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" remember "okapi note with remote store" --project vec37 --json 2>&1) || RC37R=$?
[ "$RC37R" -eq 0 ] || fail37 "AC-2：遠端 libSQL 時 remember 結束碼 $RC37R: $REM37"
node -e "if('vector_missing' in JSON.parse(process.argv[1]).data) throw new Error(process.argv[1])" "$REM37" || fail37 "AC-2：遠端 libSQL 時不應有 vector_missing"
# AC-3：向量庫讀不到（不是 SQLite 的檔案、目錄）時 remember 照常成功，筆記已寫入，不提示。
printf 'not a database' > "$TMP_DIR/garbage-37.db"; mkdir -p "$TMP_DIR/dir-37.db"
for bad in "$TMP_DIR/garbage-37.db" "$TMP_DIR/dir-37.db"; do
  RC37=0
  BAD37=$(r37 LIBSQL_URL="file:$bad" MEMORIA_EMBED_PROVIDER=stub "$ROOT_DIR/cli" remember "okapi note beside $(basename "$bad")" --project vec37 --json 2>&1) || RC37=$?
  [ "$RC37" -eq 0 ] || { fail37 "AC-3：向量庫讀不到（$bad）時 remember 結束碼 $RC37: $BAD37"; continue; }
  node -e "const d=JSON.parse(process.argv[1]).data; if(d.created!==true) throw new Error('筆記未寫入'); if('vector_missing' in d) throw new Error('讀不到時不應有 vector_missing')" "$BAD37" \
    || fail37 "AC-3：向量庫讀不到（$bad）時輸出不對: $BAD37"
  SID37=$(node -e "process.stdout.write(JSON.parse(process.argv[1]).data.sessionId)" "$BAD37")
  r37 "$ROOT_DIR/cli" recall "okapi note beside $(basename "$bad")" --project vec37 --json | grep -qF "$SID37" \
    || fail37 "AC-3：向量庫讀不到（$bad）時筆記沒有留在資料庫"
done
[ "$I37_FAILS" -eq 0 ] || { echo "  ✗ issue-37：$I37_FAILS 項失敗"; exit 1; }
echo "  有缺口時提示且筆數與 doctor 一致；補完、未啟用、覆寫、遠端時不提示；向量庫讀不到時照常寫入"

echo "[vector] ok"
