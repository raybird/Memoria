#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_MEMORIA_HOME="$(mktemp -d)"
TMP_LIBSQL_DB="$(mktemp -u).db"
trap 'rm -rf "$TMP_MEMORIA_HOME"; rm -f "$TMP_LIBSQL_DB"' EXIT

SESSION_FILE="$ROOT_DIR/examples/session.sample.json"

if [ ! -f "$SESSION_FILE" ]; then
  echo "Missing sample session: $SESSION_FILE"
  exit 1
fi

echo "[mcp-e2e] run hybrid sync"
LIBSQL_URL="file:$TMP_LIBSQL_DB" \
  MEMORIA_MCP_STRICT=1 \
  bash "$ROOT_DIR/skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh" "$SESSION_FILE" "$TMP_MEMORIA_HOME"

echo "[mcp-e2e] run hybrid sync again (incremental)"
LIBSQL_URL="file:$TMP_LIBSQL_DB" \
  MEMORIA_MCP_STRICT=1 \
  bash "$ROOT_DIR/skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh" "$SESSION_FILE" "$TMP_MEMORIA_HOME"

MCP_EXPORT_DIR="$TMP_MEMORIA_HOME/.memory/exports/mcp-bridge"
if [ ! -d "$MCP_EXPORT_DIR" ]; then
  echo "MCP bridge export dir missing: $MCP_EXPORT_DIR"
  exit 1
fi

REQUEST_COUNT=$(ls "$MCP_EXPORT_DIR"/*.mcp-requests.json 2>/dev/null | wc -l | tr -d ' ')
if [ "$REQUEST_COUNT" -lt 1 ]; then
  echo "Expected MCP request bundle was not generated"
  exit 1
fi

PAYLOAD_COUNT=$(ls "$MCP_EXPORT_DIR"/mcp-bridge-*.json 2>/dev/null | grep -v '\.mcp-requests\.json$' | wc -l | tr -d ' ')
if [ "$PAYLOAD_COUNT" -lt 2 ]; then
  echo "Expected at least two bridge payloads for incremental check"
  exit 1
fi

FIRST_PAYLOAD=$(ls "$MCP_EXPORT_DIR"/mcp-bridge-*.json 2>/dev/null | grep -v '\.mcp-requests\.json$' | sort | head -n 1)
LAST_PAYLOAD=$(ls "$MCP_EXPORT_DIR"/mcp-bridge-*.json 2>/dev/null | grep -v '\.mcp-requests\.json$' | sort | tail -n 1)

FIRST_CHANGED=$(node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.stdout.write(String(p?.sync?.changed_node_count ?? -1));" "$FIRST_PAYLOAD")
LAST_CHANGED=$(node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.stdout.write(String(p?.sync?.changed_node_count ?? -1));" "$LAST_PAYLOAD")
LAST_MODE=$(node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.stdout.write(String(p?.payload_mode ?? ''));" "$LAST_PAYLOAD")
LAST_ENTITY_COUNT=$(node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.stdout.write(String(Array.isArray(p?.entities)?p.entities.length:-1));" "$LAST_PAYLOAD")

if [ "$FIRST_CHANGED" -lt 1 ]; then
  echo "Expected first payload to include changed tree nodes, got: $FIRST_CHANGED"
  exit 1
fi

if [ "$LAST_CHANGED" -ne 0 ]; then
  echo "Expected second payload to be incremental no-op, got changed_node_count=$LAST_CHANGED"
  exit 1
fi

if [ "$LAST_MODE" != "incremental" ]; then
  echo "Expected payload_mode=incremental by default, got: $LAST_MODE"
  exit 1
fi

if [ "$LAST_ENTITY_COUNT" -ne 0 ]; then
  echo "Expected second payload entities=0 in incremental no-op, got: $LAST_ENTITY_COUNT"
  exit 1
fi

# issue-46 SCN-003: the two skill scripts ship in the package and run outside dist/cli.mjs, so they
# must work where no better-sqlite3 can be resolved. Copied to a directory with no node_modules
# above it, they build a payload and advance the sync cursor of the same data root, and say
# nothing about SQLite's ExperimentalWarning on stderr.
echo "[mcp-e2e] skill scripts run without better-sqlite3 (issue-46)"
ISO_SKILL="$TMP_MEMORIA_HOME/iso46/skill/scripts"
mkdir -p "$ISO_SKILL"
cp "$ROOT_DIR/skills/memoria-memory-sync/scripts/build-mcp-bridge-payload.mjs" "$ROOT_DIR/skills/memoria-memory-sync/scripts/sqlite.mjs" \
   "$ROOT_DIR/skills/memoria-memory-sync/scripts/update-mcp-sync-state.mjs" "$ISO_SKILL/"
if (cd "$ISO_SKILL" && node --input-type=module -e "await import('better-sqlite3')" >/dev/null 2>&1); then
  echo "  ✗ premise: better-sqlite3 still resolves from $ISO_SKILL"; exit 1
fi
ISO_OUT="$TMP_MEMORIA_HOME/iso46/out"
if ! ISO_PAYLOAD=$(node "$ISO_SKILL/build-mcp-bridge-payload.mjs" --memoria-home "$TMP_MEMORIA_HOME" \
    --sync-target iso46 --payload-mode full --out "$ISO_OUT" 2>"$TMP_MEMORIA_HOME/iso46/build.err"); then
  echo "  ✗ build-mcp-bridge-payload failed:"; cat "$TMP_MEMORIA_HOME/iso46/build.err"; exit 1
fi
if ! node "$ISO_SKILL/update-mcp-sync-state.mjs" --payload "$ISO_PAYLOAD" \
    >/dev/null 2>"$TMP_MEMORIA_HOME/iso46/update.err"; then
  echo "  ✗ update-mcp-sync-state failed:"; cat "$TMP_MEMORIA_HOME/iso46/update.err"; exit 1
fi
if grep -q "ExperimentalWarning: SQLite" "$TMP_MEMORIA_HOME/iso46/build.err" "$TMP_MEMORIA_HOME/iso46/update.err"; then
  echo "  ✗ a skill script printed the SQLite ExperimentalWarning"; cat "$TMP_MEMORIA_HOME/iso46/"*.err; exit 1
fi
node -e "
const fs = require('node:fs');
const p = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
if (!Array.isArray(p.entities) || p.entities.length === 0) throw new Error('payload has no entities');
const Database = require(process.argv[3] + '/scripts/lib/sqlite.cjs');
const db = new Database(process.argv[2], { readonly: true });
const row = db.prepare('SELECT cursor_updated_at FROM memory_sync_state WHERE target = ?').get('iso46');
db.close();
if (!row || row.cursor_updated_at !== p.sync.cursor_after) {
  throw new Error('sync cursor not advanced: ' + JSON.stringify(row) + ' vs ' + p.sync.cursor_after);
}
" "$ISO_PAYLOAD" "$TMP_MEMORIA_HOME/.memory/sessions.db" "$ROOT_DIR"

# better-sqlite3 waited 5 s for another process's lock by default; node:sqlite waits 0 unless told.
# With another process holding the lock for 1.5 s, both scripts wait it out instead of failing with
# "database is locked" (issue-46 review M-1). EXCLUSIVE is what a reader meets while a writer
# commits; IMMEDIATE is what a writer meets while another writer is in a transaction.
echo "[mcp-e2e] skill scripts wait out another process's lock (issue-46)"
hold_lock46() { # $1 BEGIN mode, $2 milliseconds; returns once the lock is held
  local flag="$TMP_MEMORIA_HOME/iso46/locked.$1"
  rm -f "$flag"
  node -e "
const Database = require(process.argv[1] + '/scripts/lib/sqlite.cjs');
const db = new Database(process.argv[2]);
db.exec('BEGIN ' + process.argv[3]);
require('node:fs').writeFileSync(process.argv[4], 'locked');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.argv[5]));
db.exec('COMMIT');
db.close();
" "$ROOT_DIR" "$TMP_MEMORIA_HOME/.memory/sessions.db" "$1" "$flag" "$2" &
  HOLDER46=$!
  for _ in $(seq 1 100); do [ -f "$flag" ] && return 0; sleep 0.05; done
  echo "  ✗ premise: the lock holder never took the $1 lock"; exit 1
}
hold_lock46 EXCLUSIVE 1500
if ! ISO_PAYLOAD2=$(node "$ISO_SKILL/build-mcp-bridge-payload.mjs" --memoria-home "$TMP_MEMORIA_HOME" \
    --sync-target iso46b --payload-mode full --out "$ISO_OUT-locked" 2>"$TMP_MEMORIA_HOME/iso46/build-locked.err"); then
  echo "  ✗ build-mcp-bridge-payload gave up on the lock:"; cat "$TMP_MEMORIA_HOME/iso46/build-locked.err"; exit 1
fi
wait "$HOLDER46"
hold_lock46 IMMEDIATE 1500
if ! node "$ISO_SKILL/update-mcp-sync-state.mjs" --payload "$ISO_PAYLOAD2" \
    >/dev/null 2>"$TMP_MEMORIA_HOME/iso46/update-locked.err"; then
  echo "  ✗ update-mcp-sync-state gave up on the lock:"; cat "$TMP_MEMORIA_HOME/iso46/update-locked.err"; exit 1
fi
wait "$HOLDER46"

echo "[mcp-e2e] ok"
