#!/usr/bin/env bash

set -euo pipefail

# This script exercises `setup` choosing its own data root, so an inherited MEMORIA_HOME both breaks
# the "separated data root" assertion AND makes the test operate on the developer's real memory
# database — installing the skill and starting a server against it. CI never sets the variable, so
# the hazard only shows up locally (a shell whose profile exports MEMORIA_HOME). Drop it up front.
unset MEMORIA_HOME

# Same hazard, one layer up: this script asserts issue-12's boundary — with the vector layer switched
# OFF, `every(check.ok)` must still hold, because an opt-in layer nobody enabled is not an unhealthy
# install. An inherited LIBSQL_URL switches it ON, and an inherited MEMORIA_EMBED_PROVIDER=local then
# demands @huggingface/transformers from a no-clone artifact that deliberately ships the helper
# without its ~700MB runtime. The check is right and the subject is wrong, and the assertion cannot
# tell those apart. The probe at "doctor resolves the helper once LIBSQL_URL is set" sets the variable
# per-command, so it is unaffected by dropping the ambient one here.
unset LIBSQL_URL MEMORIA_EMBED_PROVIDER MEMORIA_VECTOR_RECALL_CMD MEMORIA_VECTOR_TIMEOUT_MS
unset MEMORIA_DB_PATH MEMORIA_SESSIONS_PATH MEMORIA_CONFIG_PATH

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(node -e "const fs=require('node:fs');process.stdout.write(JSON.parse(fs.readFileSync(process.argv[1],'utf8')).version);" "$ROOT_DIR/package.json")"
ARTIFACT_PATH="${1:-$ROOT_DIR/dist/release/memoria-v${VERSION}.tar.gz}"
TMP_DIR="$(mktemp -d)"
TMP_DIR="$(cd "$TMP_DIR" && pwd -P)"
INSTALL_DIR="$TMP_DIR/opt/memoria" # neither level exists before the first install
WORK_DIR="$TMP_DIR/work"
DATA_DIR="$WORK_DIR/memoria"
SESSION_FILE="$TMP_DIR/session.json"
PORT=13918

cleanup() {
  if [ -n "${SERVE_PID:-}" ]; then
    kill "$SERVE_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}

trap cleanup EXIT

if [ ! -f "$ARTIFACT_PATH" ]; then
  echo "Missing release artifact: $ARTIFACT_PATH"
  exit 1
fi

if [ "$INSTALL_DIR" = "$ROOT_DIR" ]; then
  echo "Install dir must not be repo root"
  exit 1
fi

mkdir -p "$WORK_DIR"

# Packaging emits the SHA256 sidecar; generate it for standalone runs so the checksum path is
# always exercised deterministically (the build dir is gitignored, so this is harmless).
if [ ! -f "${ARTIFACT_PATH}.sha256" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    ( cd "$(dirname "$ARTIFACT_PATH")" && sha256sum "$(basename "$ARTIFACT_PATH")" > "$(basename "$ARTIFACT_PATH").sha256" )
  elif command -v shasum >/dev/null 2>&1; then
    ( cd "$(dirname "$ARTIFACT_PATH")" && shasum -a 256 "$(basename "$ARTIFACT_PATH")" > "$(basename "$ARTIFACT_PATH").sha256" )
  else
    echo "sha256sum or shasum is required for this test"
    exit 1
  fi
fi

echo "[no-clone] install artifact into a new directory (with checksum verification)"
INSTALL_OUT="$(bash "$ROOT_DIR/install.sh" --artifact "$ARTIFACT_PATH" --install-dir "$INSTALL_DIR")"
echo "$INSTALL_OUT"
echo "$INSTALL_OUT" | grep -q "checksum verified" || { echo "expected checksum verification during install"; exit 1; }

echo "[no-clone] installing over v3.2.0 or earlier removes its bundled dependencies (issue-55)"
mkdir -p "$INSTALL_DIR/node_modules/zod"
touch "$INSTALL_DIR/node_modules/zod/package.json" "$INSTALL_DIR/pnpm-lock.yaml"
bash "$ROOT_DIR/install.sh" --artifact "$ARTIFACT_PATH" --install-dir "$INSTALL_DIR" >/dev/null
for leftover in node_modules pnpm-lock.yaml; do
  [ ! -e "$INSTALL_DIR/$leftover" ] || { echo "Install dir should not contain $leftover"; exit 1; }
done

echo "[no-clone] tampered checksum is rejected"
BAD_DIR="$TMP_DIR/bad"
mkdir -p "$BAD_DIR"
cp "$ARTIFACT_PATH" "$BAD_DIR/artifact.tar.gz"
printf '%s  artifact.tar.gz\n' "0000000000000000000000000000000000000000000000000000000000000000" > "$BAD_DIR/artifact.tar.gz.sha256"
if bash "$ROOT_DIR/install.sh" --artifact "$BAD_DIR/artifact.tar.gz" --install-dir "$TMP_DIR/bad-install" >/dev/null 2>&1; then
  echo "install should have failed on checksum mismatch"
  exit 1
fi
echo "[no-clone] tampered checksum rejected"

echo "[no-clone] reject malformed --version"
if bash "$ROOT_DIR/install.sh" --version "not-a-version" --install-dir "$TMP_DIR/bad-install2" >/dev/null 2>&1; then
  echo "install should have rejected a malformed --version"
  exit 1
fi
echo "[no-clone] malformed --version rejected"

echo "[no-clone] verify installed launcher"
(cd "$WORK_DIR" && "$INSTALL_DIR/bin/memoria" --help >/dev/null)

echo "[no-clone] a package that cannot be downloaded leaves the install alone (issue-55)"
# A fake curl answers like GitHub does for a release without this package, so the test stays offline.
FAKE_CURL_DIR="$TMP_DIR/fake-curl"
mkdir -p "$FAKE_CURL_DIR"
printf '#!/bin/sh\necho "curl: (22) The requested URL returned error: 404" >&2\nexit 22\n' > "$FAKE_CURL_DIR/curl"
chmod +x "$FAKE_CURL_DIR/curl"
if DOWNLOAD_OUT="$(PATH="$FAKE_CURL_DIR:$PATH" bash "$ROOT_DIR/install.sh" --version 3.2.0 --install-dir "$INSTALL_DIR" 2>&1)"; then
  echo "install should have failed when the package cannot be downloaded"
  exit 1
fi
echo "$DOWNLOAD_OUT" | grep -q "v3.2.0 and earlier.*install.sh attached to that release" || {
  echo "Download failure should say how to install v3.2.0 and earlier, got: $DOWNLOAD_OUT"
  exit 1
}
[ "$("$INSTALL_DIR/bin/memoria" --version)" = "$VERSION" ] || { echo "A failed download should leave the existing install working"; exit 1; }

echo "[no-clone] semantic recall helper is installed (issue-10)"
# Until v1.26.0 this route shipped without the helper at all, so `recall --mode vector` degraded to
# lexical results in silence. File presence is asserted first because it names the failure precisely;
# the doctor probe below is what proves the installed CLI can actually resolve it.
[ -f "$INSTALL_DIR/skills/memoria-vector/vector-recall.mjs" ] || { echo "Expected vector helper at $INSTALL_DIR/skills/memoria-vector/vector-recall.mjs"; exit 1; }
[ -f "$INSTALL_DIR/skills/memoria-vector/embed.mjs" ] || { echo "Expected embed helper at $INSTALL_DIR/skills/memoria-vector/embed.mjs"; exit 1; }
[ -f "$INSTALL_DIR/skills/memoria-vector/deps.mjs" ] && [ -f "$INSTALL_DIR/skills/memoria-vector/package-lock.json" ] || { echo "Expected deps.mjs + package-lock.json beside the helper (issue-25: they name the user-cache dependency dir)"; exit 1; }
[ ! -e "$INSTALL_DIR/skills/memoria-vector/node_modules" ] || { echo "Helper dependencies must stay opt-in, not bundled"; exit 1; }

echo "[no-clone] doctor resolves the helper once LIBSQL_URL is set (issue-12)"
VECTOR_DOCTOR="$(cd "$WORK_DIR" && LIBSQL_URL="file:$WORK_DIR/vectors.db" "$INSTALL_DIR/bin/memoria" doctor --json)"
echo "$VECTOR_DOCTOR" | node -e "
const data = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
const helper = data.checks.find((c) => c.name === 'vector helper')
if (!helper || !helper.ok) { console.error('vector helper unresolved in installed layout'); process.exit(1) }
if (!helper.value.endsWith('vector-recall.mjs')) { console.error('unexpected helper path: ' + helper.value); process.exit(1) }
"

echo "[no-clone] preflight"
PREFLIGHT_OUTPUT="$(cd "$WORK_DIR" && "$INSTALL_DIR/bin/memoria" preflight --json)"
echo "$PREFLIGHT_OUTPUT"
echo "$PREFLIGHT_OUTPUT" | node -e "const fs=require('node:fs');const data=JSON.parse(fs.readFileSync(0,'utf8'));if(!data.ok||data.mode!=='installed') process.exit(1)"

echo "[no-clone] render fixture"
node "$ROOT_DIR/scripts/render-no-clone-fixture.mjs" "$SESSION_FILE"

echo "[no-clone] setup --serve --json"
(cd "$WORK_DIR" && "$INSTALL_DIR/bin/memoria" setup --serve --port "$PORT" --json) &
SERVE_PID=$!

READY=0
for _ in $(seq 1 20); do
  if curl -sf "http://localhost:$PORT/v1/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.5
done

if [ "$READY" -ne 1 ]; then
  echo "Installed server did not become ready"
  exit 1
fi

echo "[no-clone] verify separated data root"
# This also pins issue-12's boundary: no LIBSQL_URL here, and `every(check.ok)` must still hold —
# an opt-in layer that is switched off is not an unhealthy install.
DOCTOR_OUTPUT="$(cd "$WORK_DIR" && "$INSTALL_DIR/bin/memoria" doctor --json)"
echo "$DOCTOR_OUTPUT" | node -e "const fs=require('node:fs');const data=JSON.parse(fs.readFileSync(0,'utf8'));if(data.paths.memoriaHome!==process.argv[1]) process.exit(1);if(!data.checks.every((check)=>check.ok)) process.exit(1)" "$DATA_DIR"
[ -f "$DATA_DIR/.agents/skills/memoria/SKILL.md" ] || { echo "Expected deployed skill at $DATA_DIR/.agents/skills/memoria/SKILL.md"; exit 1; }
[ -f "$DATA_DIR/.agents/skills/memoria/REFERENCE.md" ] || { echo "Expected deployed reference at $DATA_DIR/.agents/skills/memoria/REFERENCE.md"; exit 1; }
if grep -q './cli\|bash skills/\|node skills/\|git clone' "$DATA_DIR/.agents/skills/memoria/SKILL.md"; then
  echo "Deployed SKILL.md should not contain repo-only guidance"
  exit 1
fi
MEMORIA_BIN="$INSTALL_DIR/bin/memoria" bash "$DATA_DIR/.agents/skills/memoria/scripts/run-sync.sh" "$SESSION_FILE" "$DATA_DIR" >/dev/null
[ ! -e "$INSTALL_DIR/.memory" ] || { echo "Install dir should not contain .memory"; exit 1; }
[ ! -e "$INSTALL_DIR/knowledge" ] || { echo "Install dir should not contain knowledge"; exit 1; }

echo "[no-clone] remember"
REMEMBER_OUTPUT="$(curl -sf -X POST "http://localhost:$PORT/v1/remember" -H "Content-Type: application/json" -d "@$SESSION_FILE")"
echo "$REMEMBER_OUTPUT" | node -e "const fs=require('node:fs');const data=JSON.parse(fs.readFileSync(0,'utf8'));if(!data.ok) process.exit(1)"

echo "[no-clone] recall"
RECALL_OUTPUT="$(curl -sf -X POST "http://localhost:$PORT/v1/recall" -H "Content-Type: application/json" -d '{"query":"no-clone installer decision","top_k":3}')"
echo "$RECALL_OUTPUT" | node -e "const fs=require('node:fs');const data=JSON.parse(fs.readFileSync(0,'utf8'));if(!data.ok) process.exit(1)"

node "$ROOT_DIR/scripts/check-installed-ui.mjs" "$INSTALL_DIR/bin/memoria" "$DATA_DIR"
echo "[no-clone] ok"
