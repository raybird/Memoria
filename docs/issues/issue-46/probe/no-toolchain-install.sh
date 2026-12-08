#!/usr/bin/env bash
# issue-46 Task 4.1 / SCN-003: the packaged CLI installs and runs where nothing can compile a native
# module. Builds the npm tarball and the no-clone release artifact from this checkout, then, inside
# a `node:22-slim` container that is first shown to have no gcc / g++ / make / python3, installs each
# one, runs a smoke pass and both skill scripts. Usage (needs docker and network for npm):
#   bash docs/issues/issue-46/probe/no-toolchain-install.sh [image]
set -euo pipefail

IMAGE="${1:-node:22-slim}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
unset NODE_OPTIONS
fail() { echo "FAIL: $*"; exit 1; }

# 1. Build both delivery forms from this checkout.
(cd "$ROOT_DIR" && pnpm run build >/dev/null && pnpm run release:package > "$WORK/release.log")
NPM_TGZ="$(cd "$ROOT_DIR" && npm pack --silent --pack-destination "$WORK" | tail -1)"
cp "$(grep '^release_artifact=' "$WORK/release.log" | cut -d= -f2)" "$WORK/release.tar.gz"
mv "$WORK/$NPM_TGZ" "$WORK/memoria.tgz"

# 2. Neither ships better-sqlite3: not as a module, and not named by any code or manifest. README and
#    CHANGELOG mention it on purpose (they explain the change), so only code and package.json count.
grep -q "better-sqlite3" "$ROOT_DIR/dist/cli.mjs" && fail "dist/cli.mjs names better-sqlite3"
for tgz in memoria.tgz release.tar.gz; do
    mkdir -p "$WORK/x-$tgz" && tar -xzf "$WORK/$tgz" -C "$WORK/x-$tgz"
    if find "$WORK/x-$tgz" -path '*node_modules/better-sqlite3*' | grep -q .; then fail "$tgz bundles better-sqlite3"; fi
    if find "$WORK/x-$tgz" \( -name '*.mjs' -o -name '*.js' -o -name '*.cjs' -o -name 'package.json' \) -not -path '*/node_modules/*' \
        -exec grep -l "better-sqlite3" {} + | grep -q .; then fail "$tgz has code naming better-sqlite3"; fi
done
echo "packages: dist/cli.mjs, npm tarball and release artifact carry no better-sqlite3"

# 3. Inside the container.
cat > "$WORK/inside.sh" <<'SH'
set -euo pipefail
fail() { echo "FAIL: $*"; exit 1; }
for tool in gcc g++ cc make python3 python; do
    if command -v "$tool" >/dev/null 2>&1; then fail "toolchain present in the image: $tool"; fi
done
echo "container: node $(node -v), no gcc/g++/cc/make/python3/python"
export HOME=/tmp/home && mkdir -p "$HOME"

smoke() { # $1 label, $2 memoria executable, $3 package root (where skills/ lives)
    local label="$1" bin="$2" pkg="$3" home="/tmp/data-$1" err="/tmp/err-$1"
    : > "$err"
    m() { MEMORIA_HOME="$home" "$bin" "$@" 2>>"$err"; }
    m init >/dev/null
    m sync "$pkg/examples/session.sample.json" >/dev/null
    m remember "container probe: no toolchain needed" --project ctr --rationale "node:sqlite is built in" >/dev/null
    m recall "container probe toolchain" --project ctr --json \
      | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(!d.ok||d.data.length===0) process.exit(1)" \
      || fail "$label: recall found nothing"
    m brief --global --stdout | grep -q "Memoria Brief" || fail "$label: brief"
    m verify --json | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(!(d.ok ?? d.data?.ok)) process.exit(1)" \
      || fail "$label: verify"
    local scripts="$pkg/skills/memoria-memory-sync/scripts"
    local payload
    payload=$(node "$scripts/build-mcp-bridge-payload.mjs" --memoria-home "$home" --sync-target ctr --payload-mode full --out /tmp/out-$label 2>>"$err") \
      || fail "$label: build-mcp-bridge-payload"
    node "$scripts/update-mcp-sync-state.mjs" --payload "$payload" >/dev/null 2>>"$err" || fail "$label: update-mcp-sync-state"
    node --no-warnings -e "
      const p = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
      if (!p.entities.length) throw new Error('payload has no entities');
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      const db = new DatabaseSync(process.argv[2], { readOnly: true });
      const row = db.prepare('SELECT cursor_updated_at c FROM memory_sync_state WHERE target = ?').get('ctr');
      if (!row || row.c !== p.sync.cursor_after) throw new Error('cursor not advanced');
    " "$payload" "$home/.memory/sessions.db" || fail "$label: sync cursor"
    if grep -q "ExperimentalWarning: SQLite" "$err"; then cat "$err"; fail "$label: SQLite ExperimentalWarning on stderr"; fi
    if find "$pkg" -path '*node_modules/better-sqlite3' | grep -q .; then fail "$label: better-sqlite3 got installed"; fi
    echo "$label: install, smoke (init/sync/remember/recall/brief/verify), payload + cursor ok, stderr has no SQLite warning"
}

# npm route
npm install -g --prefix "$HOME/npm-global" /work/memoria.tgz --no-audit --no-fund --loglevel=error >/dev/null
smoke npm "$HOME/npm-global/bin/memoria" "$HOME/npm-global/lib/node_modules/@raybird.chen/memoria"

# no-clone route (install.sh from the artifact itself)
mkdir -p /tmp/rel && tar -xzf /work/release.tar.gz -C /tmp/rel
bash /tmp/rel/*/install.sh --artifact /work/release.tar.gz --install-dir "$HOME/memoria" >/dev/null
cp -r /tmp/rel/*/examples "$HOME/memoria/" 2>/dev/null || mkdir -p "$HOME/memoria/examples" && cp /work/session.sample.json "$HOME/memoria/examples/"
smoke no-clone "$HOME/memoria/bin/memoria" "$HOME/memoria"
echo "PASS"
SH
cp "$ROOT_DIR/examples/session.sample.json" "$WORK/"
docker run --rm -v "$WORK:/work:ro" "$IMAGE" bash /work/inside.sh
