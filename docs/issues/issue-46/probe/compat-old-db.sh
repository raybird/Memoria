#!/usr/bin/env bash
# issue-46 Task 3.6: a sessions.db written by a better-sqlite3 release is read and written by the
# node:sqlite build without a rebuild. Usage:
#   bash docs/issues/issue-46/probe/compat-old-db.sh <old dist/cli.mjs>
# <old dist/cli.mjs> is the bundle of a release that still runs on better-sqlite3 (v1.41.2 when this
# was written), e.g. <global node_modules>/@raybird.chen/memoria/dist/cli.mjs. Everything runs in a
# temporary HOME / MEMORIA_HOME that is deleted afterwards.
set -euo pipefail

OLD_CLI="${1:?usage: compat-old-db.sh <old dist/cli.mjs>}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
NEW_CLI="$ROOT_DIR/dist/cli.mjs"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
unset LIBSQL_URL MEMORIA_EMBED_PROVIDER MEMORIA_VECTOR_TIMEOUT_MS MEMORIA_DB_PATH MEMORIA_SESSIONS_PATH MEMORIA_CONFIG_PATH NODE_OPTIONS
export HOME="$WORK/user" XDG_CONFIG_HOME="$WORK/user/.config" MEMORIA_HOME="$WORK/home"
mkdir -p "$HOME"

old() { node "$OLD_CLI" "$@"; }
new() { node "$NEW_CLI" "$@"; }
fail() { echo "FAIL: $*"; exit 1; }

echo "old: $(old --version)  new: $(new --version)"
grep -q "better-sqlite3" "$OLD_CLI" || fail "the old bundle does not load better-sqlite3 — not the comparison this needs"
grep -q "better-sqlite3" "$NEW_CLI" && fail "the new bundle still mentions better-sqlite3"

# 1. The old release writes every kind of record core keeps.
old init >/dev/null
old sync "$ROOT_DIR/examples/session.sample.json" >/dev/null
old remember "compat probe: switched the store to SQLite" --project compat --rationale "one file, no server" >/dev/null
old remember "compat probe: always run the smoke test" --project compat --durable >/dev/null
old remember "compat probe: release branch merged" --project compat --verify "git log -1" >/dev/null
OLD_ID=$(old recall "compat probe switched store" --project compat --json | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).data[0].id")
old remember "compat probe: the store is SQLite in WAL mode" --project compat --supersedes "$OLD_ID" >/dev/null
mkdir -p "$WORK/repo"
git -C "$WORK/repo" init -q
git -C "$WORK/repo" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m "feat: first"
git -C "$WORK/repo" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m "fix: second"
old repo add "$WORK/repo" --name compat-repo >/dev/null
old repo sync compat-repo >/dev/null
RID=$(old recall "compat probe" --project compat --json | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).meta.recall_id")
old feedback "$RID" --signal explicit --score 0.9 --used >/dev/null
old wiki build >/dev/null

snapshot() { # $1 = old|new, $2 = output prefix
    "$1" stats --json | node -e "
      const d = JSON.parse(require('fs').readFileSync(0,'utf8')).data;
      const canon = (v) => Array.isArray(v) ? v.map(canon)
        : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
      // recallRouting counts recalls, and every snapshot's own recalls below add to it.
      delete d.dbSizeBytes; delete d.lastUpdated; delete d.generatedAt; delete d.recallRouting;
      process.stdout.write(JSON.stringify(canon(d)))" > "$2.stats"
    for q in "compat probe" "TypeScript CLI migration" "SQLite WAL"; do
        "$1" recall "$q" --json | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).data.map(h => h.id).join(',')"
    done > "$2.recall"
    "$1" brief --global --stdout | grep -v "產生於\|generated" > "$2.brief"
}

# 2. Snapshot with the old release, then read the same file with the new one.
snapshot old "$WORK/old"
VERIFY=$(new verify --json)
node -e "
  const d = JSON.parse(process.argv[1]);
  const bad = (d.data?.checks ?? d.checks ?? []).filter(c => c.status !== 'pass');
  if (!(d.ok ?? d.data?.ok) || bad.length) { console.error(JSON.stringify(bad)); process.exit(1) }
" "$VERIFY" || fail "new verify on the old database"
snapshot new "$WORK/new"
for part in stats recall brief; do
    cmp -s "$WORK/old.$part" "$WORK/new.$part" || { diff "$WORK/old.$part" "$WORK/new.$part" | head -20 || true; fail "$part differs between old and new on the same database"; }
done
echo "same database, same answers: stats $(cat "$WORK/new.stats" | head -c 120)…"
echo "recall hits per query: $(awk -F, '{print NF}' "$WORK/new.recall" | paste -sd' ')"

# 3. The new build writes to it, and the result still verifies.
new remember "compat probe: written by the node:sqlite build" --project compat >/dev/null
new repo sync compat-repo >/dev/null
new recall "written by the node:sqlite build" --project compat --json \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(!d.data.some(h=>h.snippet?.includes('node:sqlite build'))) process.exit(1)" \
  || fail "the new build cannot find its own write"
new verify --json | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(!(d.ok ?? d.data?.ok)) process.exit(1)" \
  || fail "new verify after the new build wrote"
echo "PASS: old database read with identical results, written by the new build, verify ok"
