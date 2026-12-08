#!/bin/bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_MEMORIA_HOME="$(mktemp -d)"
trap 'rm -rf "$TMP_MEMORIA_HOME"' EXIT

SESSION_FILE="$ROOT_DIR/examples/session.sample.json"

if [ ! -f "$SESSION_FILE" ]; then
  echo "Missing sample session: $SESSION_FILE"
  exit 1
fi

echo "[smoke] init"
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" init

echo "[smoke] sync"
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" sync "$SESSION_FILE"

echo "[smoke] quality guardrails"
GUARDRAIL_FILE="$TMP_MEMORIA_HOME/guardrail-session.json"
cat > "$GUARDRAIL_FILE" <<'JSON'
{
  "id": "session_guardrail_001",
  "timestamp": "2026-03-16T10:00:00Z",
  "project": "Memoria",
  "summary": "hi",
  "events": [
    {
      "timestamp": "2026-03-16T10:00:01Z",
      "type": "UserMessage",
      "content": { "text": "Need to remember TS-first migration guardrails" },
      "metadata": { "channel": "cli" }
    },
    {
      "timestamp": "2026-03-16T10:00:01Z",
      "type": "UserMessage",
      "content": { "text": "Need to remember TS-first migration guardrails" },
      "metadata": { "channel": "cli" }
    }
  ]
}
JSON
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" sync "$GUARDRAIL_FILE" >/dev/null
node - <<'NODE' "$TMP_MEMORIA_HOME/.memory/sessions.db" "$ROOT_DIR"
const Database = require(process.argv[3] + '/scripts/lib/sqlite.cjs')
const db = new Database(process.argv[2], { readonly: true })
const session = db.prepare('SELECT event_count, summary FROM sessions WHERE id = ?').get('session_guardrail_001')
if (!session) throw new Error('guardrail session missing')
if (session.event_count !== 1) throw new Error(`expected duplicate suppression to keep 1 event, got ${session.event_count}`)
if (!String(session.summary).includes('TS-first migration guardrails')) {
  throw new Error(`expected derived summary from signal event, got: ${session.summary}`)
}
db.close()
NODE

echo "[smoke] scope isolation"
SCOPE_FILE="$TMP_MEMORIA_HOME/scope-session.json"
cat > "$SCOPE_FILE" <<'JSON'
{
  "id": "session_scope_001",
  "timestamp": "2026-03-16T11:00:00Z",
  "project": "Memoria",
  "scope": "agent:alpha",
  "summary": "Agent alpha remembers scope-filtered planning",
  "events": [
    {
      "timestamp": "2026-03-16T11:00:01Z",
      "type": "UserMessage",
      "content": { "text": "Agent alpha planning memory" },
      "metadata": { "channel": "cli" }
    }
  ]
}
JSON
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" sync "$SCOPE_FILE" >/dev/null

echo "[smoke] governance review"
GOV1_FILE="$TMP_MEMORIA_HOME/governance-1.json"
GOV2_FILE="$TMP_MEMORIA_HOME/governance-2.json"
cat > "$GOV1_FILE" <<'JSON'
{
  "id": "session_govern_001",
  "timestamp": "2026-03-16T12:00:00Z",
  "project": "Memoria",
  "summary": "Governance candidate one",
  "events": [
    {
      "timestamp": "2026-03-16T12:00:05Z",
      "type": "DecisionMade",
      "content": {
        "decision": "Prefer deterministic governance review",
        "impact_level": "high"
      },
      "metadata": {}
    },
    {
      "timestamp": "2026-03-16T12:00:10Z",
      "type": "SkillLearned",
      "content": {
        "skill_name": "Governance Review",
        "category": "process"
      },
      "metadata": {}
    }
  ]
}
JSON
cat > "$GOV2_FILE" <<'JSON'
{
  "id": "session_govern_002",
  "timestamp": "2026-03-16T13:00:00Z",
  "project": "Memoria",
  "summary": "Governance candidate two",
  "events": [
    {
      "timestamp": "2026-03-16T13:00:05Z",
      "type": "DecisionMade",
      "content": {
        "decision": "Prefer deterministic governance review",
        "impact_level": "medium"
      },
      "metadata": {}
    },
    {
      "timestamp": "2026-03-16T13:00:10Z",
      "type": "SkillLearned",
      "content": {
        "skill_name": "Governance Review",
        "category": "process"
      },
      "metadata": {}
    }
  ]
}
JSON
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" sync "$GOV1_FILE" >/dev/null
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" sync "$GOV2_FILE" >/dev/null
GOVERN_JSON=$(MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" govern review --json)
node -e "const data=JSON.parse(process.argv[1]); const items=data?.data?.items ?? []; if(items.length < 2) throw new Error('expected governance candidates'); if(!items.some((x)=>x.kind==='decision' && x.normalized_title==='prefer_deterministic_governance_review')) throw new Error('missing decision candidate'); if(!items.some((x)=>x.kind==='skill' && x.normalized_title==='governance_review')) throw new Error('missing skill candidate');" "$GOVERN_JSON"

echo "[smoke] verify"
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" verify

echo "[smoke] export"
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" export --type all --format json --out "$TMP_MEMORIA_HOME/.memory/exports"

echo "[smoke] prune(dry-run)"
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" prune --all --dry-run

echo "[smoke] stats(json)"
STATS_JSON=$(MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" stats --json)
node -e "const data=JSON.parse(process.argv[1]); if(!data?.data?.recallRouting){ throw new Error('missing recallRouting in stats') }" "$STATS_JSON"

echo "[smoke] adaptive recall skip"
MEMORIA_HOME="$TMP_MEMORIA_HOME" "$ROOT_DIR/cli" serve --port 3941 --json >/tmp/memoria-smoke-serve.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true; rm -rf "$TMP_MEMORIA_HOME"' EXIT
sleep 1
SKIP_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"hi"}')
node -e "const data=JSON.parse(process.argv[1]); if(data?.meta?.route_mode!=='skipped'){ throw new Error('expected skipped route_mode') }" "$SKIP_JSON"
# CJK-aware adaptive gate: a short but meaningful CJK query must NOT be skipped (info-dense);
# a short Chinese confirmation still skips.
CJK_RECALL_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"連線池設定"}')
node -e "const d=JSON.parse(process.argv[1]); if(d?.meta?.route_mode==='skipped'){ throw new Error('short CJK query was wrongly skipped: '+process.argv[1]) }" "$CJK_RECALL_JSON"
CJK_SKIP_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"好的"}')
node -e "const d=JSON.parse(process.argv[1]); if(d?.meta?.route_mode!=='skipped'){ throw new Error('Chinese confirmation should skip: '+process.argv[1]) }" "$CJK_SKIP_JSON"
SCOPE_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"planning","scope":"agent:alpha","mode":"keyword"}')
node -e "const data=JSON.parse(process.argv[1]); if(!Array.isArray(data?.data) || data.data.length<1){ throw new Error('expected scoped recall hits') }" "$SCOPE_JSON"
WRONG_SCOPE_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"planning","scope":"agent:beta","mode":"keyword"}')
node -e "const data=JSON.parse(process.argv[1]); if(!Array.isArray(data?.data) || data.data.length!==0){ throw new Error('expected empty recall hits for wrong scope') }" "$WRONG_SCOPE_JSON"
# FTS5/BM25 keyword route + calibrated confidence: a full-coverage multi-word query reports match
# quality (~1.0, decay-free), not the old bm25×decay score. Hits carry a decay-free `relevance`.
FTS_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"scope-filtered planning","scope":"agent:alpha","mode":"keyword"}')
node -e "const d=JSON.parse(process.argv[1]); if(d?.meta?.route_mode!=='keyword' || !(d?.data?.length>=1) || !(Number(d?.meta?.confidence)>=0.99) || !(Number(d?.data?.[0]?.relevance)>=0.99)){ throw new Error('expected FTS keyword hit with calibrated confidence≈1.0 and relevance, got '+process.argv[1]) }" "$FTS_JSON"
# Sub-trigram / 2-char CJK query must still resolve through the LIKE fallback (no regression)
CJK_JSON=$(curl -sf -X POST http://localhost:3941/v1/recall -H 'Content-Type: application/json' -d '{"query":"示範","mode":"keyword"}')
node -e "const d=JSON.parse(process.argv[1]); if(!(d?.data?.length>=1)){ throw new Error('expected CJK fallback recall hit, got '+process.argv[1]) }" "$CJK_JSON"
# Recall telemetry enrichment: stats exposes zero-hit rate + avg confidence; telemetry rows carry query metrics
STATS2_JSON=$(curl -sf http://localhost:3941/v1/stats)
node -e "const d=JSON.parse(process.argv[1])?.data?.recallRouting; if(typeof d?.zeroHitRate!=='number' || typeof d?.avgConfidence!=='number'){ throw new Error('stats.recallRouting missing zeroHitRate/avgConfidence, got '+process.argv[1]) }" "$STATS2_JSON"
TEL_JSON=$(curl -sf 'http://localhost:3941/v1/telemetry/recall?window=P7D&limit=20')
node -e "const rows=JSON.parse(process.argv[1])?.data?.rows||[]; const kw=rows.find(r=>r.route_mode==='keyword'); if(!kw || typeof kw.query_hash!=='string' || typeof kw.token_count!=='number'){ throw new Error('telemetry rows missing query_hash/token_count, got '+process.argv[1]) }" "$TEL_JSON"
kill $SERVER_PID 2>/dev/null || true
wait $SERVER_PID 2>/dev/null || true
trap 'rm -rf "$TMP_MEMORIA_HOME"' EXIT

if [ ! -f "$TMP_MEMORIA_HOME/.memory/sessions.db" ]; then
  echo "sessions.db was not created"
  exit 1
fi

DAILY_COUNT=$(ls "$TMP_MEMORIA_HOME/knowledge/Daily"/*.md 2>/dev/null | wc -l | tr -d ' ')
DECISION_COUNT=$(ls "$TMP_MEMORIA_HOME/knowledge/Decisions"/*.md 2>/dev/null | wc -l | tr -d ' ')
SKILL_COUNT=$(ls "$TMP_MEMORIA_HOME/knowledge/Skills"/*.md 2>/dev/null | wc -l | tr -d ' ')

if [ "$DAILY_COUNT" -lt 1 ] || [ "$DECISION_COUNT" -lt 1 ] || [ "$SKILL_COUNT" -lt 1 ]; then
  echo "Expected synced markdown outputs were not created"
  echo "Daily: $DAILY_COUNT Decisions: $DECISION_COUNT Skills: $SKILL_COUNT"
  exit 1
fi

# issue-6: re-importing the same session id must not duplicate recall_fts rows. Under the old
# INSERT OR REPLACE the implicit DELETE skipped the FTS delete trigger, so every re-sync added a
# stale row and recall returned the same memory twice.
HITS_ONCE=$(MEMORIA_HOME="$TMP_MEMORIA_HOME" node "$ROOT_DIR/dist/cli.mjs" recall "TypeScript CLI migration" --json 2>/dev/null | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).data.length")
MEMORIA_HOME="$TMP_MEMORIA_HOME" node "$ROOT_DIR/dist/cli.mjs" sync "$ROOT_DIR/examples/session.sample.json" >/dev/null
HITS_TWICE=$(MEMORIA_HOME="$TMP_MEMORIA_HOME" node "$ROOT_DIR/dist/cli.mjs" recall "TypeScript CLI migration" --json 2>/dev/null | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).data.length")
node -e "
const D = require('$ROOT_DIR/scripts/lib/sqlite.cjs');
const db = new D('$TMP_MEMORIA_HOME/.memory/sessions.db', { readonly: true });
const dupes = db.prepare('SELECT count(*) c FROM (SELECT kind, ref_id FROM recall_fts GROUP BY kind, ref_id HAVING count(*) > 1)').get().c;
db.close();
if (dupes !== 0) { console.error('re-sync produced ' + dupes + ' duplicated recall_fts refs'); process.exit(1); }
if (process.argv[1] !== process.argv[2]) { console.error('recall hit count changed after re-sync: ' + process.argv[1] + ' -> ' + process.argv[2]); process.exit(1); }
" "$HITS_ONCE" "$HITS_TWICE"

# issue-46 SCN-004: loading node:sqlite prints an ExperimentalWarning on Node 22. The CLI drops that
# one warning and nothing else: stdout stays parseable, stderr carries no SQLite warning, and a
# warning raised after the database was opened (beforeExit, via NODE_OPTIONS) still reaches stderr —
# raising it earlier would pass even with a filter that swallowed everything.
echo "[smoke] SQLite ExperimentalWarning is filtered, other warnings are not"
if node -e "process.getBuiltinModule('node:sqlite')" 2>&1 | grep -q "ExperimentalWarning: SQLite"; then
  WARN_DIR="$TMP_MEMORIA_HOME/warn46"
  mkdir -p "$WARN_DIR/repo"
  cat > "$WARN_DIR/other-warning.mjs" <<'JS'
let sent = false
process.on('beforeExit', () => {
  if (sent) return
  sent = true
  process.emitWarning('raised after the database was opened', 'Issue46OtherWarning')
  process.emitWarning('issue-46 probe feature is experimental', 'ExperimentalWarning')
})
JS
  git -C "$WARN_DIR/repo" init -q
  git -C "$WARN_DIR/repo" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
  MEMORIA_HOME="$TMP_MEMORIA_HOME" node "$ROOT_DIR/dist/cli.mjs" repo add "$WARN_DIR/repo" --name warn46 >/dev/null 2>&1
  check_quiet() { # $1 label, $2 'json'|'text', rest: CLI args
    local label="$1" kind="$2"; shift 2
    MEMORIA_HOME="$TMP_MEMORIA_HOME" NODE_OPTIONS="--import $WARN_DIR/other-warning.mjs" \
      node "$ROOT_DIR/dist/cli.mjs" "$@" >"$WARN_DIR/out" 2>"$WARN_DIR/err"
    if grep -q "ExperimentalWarning: SQLite" "$WARN_DIR/err"; then
      echo "  ✗ $label: stderr carries the SQLite ExperimentalWarning"; cat "$WARN_DIR/err"; exit 1
    fi
    if ! grep -q "Issue46OtherWarning: raised after the database was opened" "$WARN_DIR/err"; then
      echo "  ✗ $label: a non-SQLite warning no longer reaches stderr"; cat "$WARN_DIR/err"; exit 1
    fi
    # The filter keys on the message, not just the type: another ExperimentalWarning still shows.
    if ! grep -q "ExperimentalWarning: issue-46 probe feature is experimental" "$WARN_DIR/err"; then
      echo "  ✗ $label: a non-SQLite ExperimentalWarning no longer reaches stderr"; cat "$WARN_DIR/err"; exit 1
    fi
    if [ "$kind" = json ]; then
      node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$WARN_DIR/out" \
        || { echo "  ✗ $label: stdout is not JSON"; cat "$WARN_DIR/out"; exit 1; }
    else
      grep -q "Memoria Brief" "$WARN_DIR/out" || { echo "  ✗ $label: stdout lacks the brief"; cat "$WARN_DIR/out"; exit 1; }
    fi
  }
  check_quiet "recall --json" json recall "TypeScript CLI migration" --json
  check_quiet "brief" text brief --global --stdout
  check_quiet "repo status --json" json repo status warn46 --json
else
  echo "  (this Node prints no SQLite ExperimentalWarning — nothing to filter, check skipped)"
fi

echo "[smoke] ok"
