#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALLER="$ROOT_DIR/install.sh"
VERSION="$(node -e "const fs=require('node:fs');process.stdout.write(JSON.parse(fs.readFileSync(process.argv[1],'utf8')).version)" "$ROOT_DIR/package.json")"
BASE_URL="https://github.com/raybird/Memoria/releases/download"
EXPECTED_URL="$BASE_URL/v${VERSION}/memoria-v${VERSION}.tar.gz"

# A fake `node` first on PATH answers only the question under test (which platform, which version) and
# hands every other call to the real one.
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
REAL_NODE="$(command -v node)"
FAKE_NODE_DIR="$TMP_DIR/bin"
mkdir -p "$FAKE_NODE_DIR"
cat > "$FAKE_NODE_DIR/node" <<SH
#!/usr/bin/env bash
case "\$*" in
  *process.versions.node*) echo "\${FAKE_NODE_VERSION:-22.16.0}" ;;
  *process.platform*) echo "\${FAKE_NODE_PLATFORM:-linux-x64}" ;;
  *) exec "$REAL_NODE" "\$@" ;;
esac
SH
chmod +x "$FAKE_NODE_DIR/node"

# issue-55: SQLite comes from Node itself, so one package runs everywhere. sunos-x64 stands for a
# platform the installer used to refuse.
echo "[installer-platform] every platform downloads the same package"
for platform in linux-x64 linux-arm64 darwin-x64 darwin-arm64 sunos-x64; do
  for raw_version in "$VERSION" "v$VERSION"; do
    ACTUAL="$(FAKE_NODE_PLATFORM="$platform" PATH="$FAKE_NODE_DIR:$PATH" bash "$INSTALLER" --version "$raw_version" --print-release-url)" || {
      echo "Installer refused $platform"
      exit 1
    }
    [ "$ACTUAL" = "$EXPECTED_URL" ] || {
      echo "URL mismatch on $platform for $raw_version: expected $EXPECTED_URL, got $ACTUAL"
      exit 1
    }
  done
done

echo "[installer-platform] --platform is accepted, says it has no effect, and changes nothing"
ACTUAL="$(bash "$INSTALLER" --platform darwin-arm64 --print-release-url 2>"$TMP_DIR/platform.err")"
[ "$ACTUAL" = "$EXPECTED_URL" ] || {
  echo "--platform should not change the URL: expected $EXPECTED_URL, got $ACTUAL"
  exit 1
}
grep -q -- "--platform has no effect" "$TMP_DIR/platform.err" || {
  echo "--platform should say it has no effect, stderr was: $(cat "$TMP_DIR/platform.err")"
  exit 1
}
if bash "$INSTALLER" --platform >/dev/null 2>&1; then
  echo "--platform without a value should still fail"
  exit 1
fi

echo "[installer-platform] reject artifact/URL-print conflict"
if bash "$INSTALLER" --artifact ./local.tar.gz --print-release-url >/dev/null 2>&1; then
  echo "--artifact with --print-release-url should fail"
  exit 1
fi

echo "[installer-platform] help works without resolving an artifact"
bash "$INSTALLER" --help >/dev/null

# issue-46: Memoria runs on node:sqlite, usable from Node 22.16 (FTS5, busy timeout).
echo "[installer-platform] enforce the Node 22.16 floor"
for rejected in 20.19.0 22.15.1; do
  if OUT="$(FAKE_NODE_VERSION="$rejected" PATH="$FAKE_NODE_DIR:$PATH" bash "$INSTALLER" --version "$VERSION" --print-release-url 2>&1)"; then
    echo "Node $rejected should be rejected, installer printed: $OUT"
    exit 1
  fi
  printf '%s\n' "$OUT" | grep -q "Node.js >= 22.16 is required (found $rejected)" || {
    echo "Rejection for Node $rejected should name the floor and the version found, got: $OUT"
    exit 1
  }
done
ACCEPTED_URL="$(FAKE_NODE_VERSION=22.16.0 PATH="$FAKE_NODE_DIR:$PATH" bash "$INSTALLER" --version "$VERSION" --print-release-url)"
[ "$ACCEPTED_URL" = "$EXPECTED_URL" ] || {
  echo "Node 22.16.0 should be accepted: expected $EXPECTED_URL, got $ACCEPTED_URL"
  exit 1
}

echo "[installer-platform] ok"
