#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
RELEASE_DIR="$DIST_DIR/release"
INSTALL_DIR="$DIST_DIR/install"
VERSION="$(node -e "const fs=require('node:fs');const pkg=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.stdout.write(pkg.version);" "$ROOT_DIR/package.json")"

# One package for every platform (issue-55). There used to be four, because better-sqlite3 was a
# native addon; SQLite has come from Node itself since issue-46, so nothing in here depends on the OS
# or the CPU any more.
ARTIFACT_BASENAME="memoria-v${VERSION}"
STAGE_DIR="$RELEASE_DIR/$ARTIFACT_BASENAME"
ARTIFACT_TAR_PATH="$RELEASE_DIR/${ARTIFACT_BASENAME}.tar"
ARTIFACT_PATH="$RELEASE_DIR/${ARTIFACT_BASENAME}.tar.gz"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm is required to package release artifacts" >&2
  exit 1
fi

rm -rf "$STAGE_DIR" "$ARTIFACT_TAR_PATH" "$ARTIFACT_PATH" "$INSTALL_DIR"
mkdir -p "$STAGE_DIR/bin" "$STAGE_DIR/lib" "$STAGE_DIR/skills" "$INSTALL_DIR"

node "$ROOT_DIR/scripts/check-deployed-skill-sync.mjs" --root "$ROOT_DIR"

pnpm --dir "$ROOT_DIR" run build

cp "$ROOT_DIR/dist/cli.mjs" "$STAGE_DIR/lib/cli.mjs"
cp "$ROOT_DIR/install.sh" "$STAGE_DIR/install.sh"
cp -R "$ROOT_DIR/skills/memoria-memory-sync" "$STAGE_DIR/skills/memoria-memory-sync"

# The semantic-recall helper (issue-10). Without it `resolveHelperScript()` finds nothing and recall
# fails open to lexical results — silently, since that degradation is by design. npm installs have
# shipped it since v1.23.1 via package.json "files"; this path was left behind, so the two install
# routes had the same symptom for different reasons. Copied file-by-file to mirror that "files" list:
# `cp -R` would drag in node_modules (~850MB of devDependencies), which must stay opt-in.
mkdir -p "$STAGE_DIR/skills/memoria-vector"
cp "$ROOT_DIR"/skills/memoria-vector/*.mjs "$STAGE_DIR/skills/memoria-vector/"
cp "$ROOT_DIR/skills/memoria-vector/package.json" \
   "$ROOT_DIR/skills/memoria-vector/package-lock.json" \
   "$ROOT_DIR/skills/memoria-vector/README.md" \
   "$STAGE_DIR/skills/memoria-vector/"

cat <<'EOF' > "$INSTALL_DIR/memoria"
#!/usr/bin/env bash

set -euo pipefail

RUNTIME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec node "$RUNTIME_DIR/lib/cli.mjs" "$@"
EOF

chmod +x "$INSTALL_DIR/memoria" "$STAGE_DIR/install.sh"
cp "$INSTALL_DIR/memoria" "$STAGE_DIR/bin/memoria"
chmod +x "$STAGE_DIR/bin/memoria"

printf '%s\n' "$VERSION" > "$STAGE_DIR/VERSION"

# No dependencies: commander and zod are bundled into cli.mjs.
node -e "const fs=require('node:fs');const pkg=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));const runtimePkg={name:pkg.name,version:pkg.version,private:true,type:pkg.type,bin:{memoria:'./bin/memoria'},engines:pkg.engines};fs.writeFileSync(process.argv[2],JSON.stringify(runtimePkg,null,2)+'\n');" "$ROOT_DIR/package.json" "$STAGE_DIR/package.json"

if tar --version 2>/dev/null | grep -q 'GNU tar'; then
  tar \
    --sort=name \
    --mtime='UTC 2024-01-01' \
    --owner=0 \
    --group=0 \
    --numeric-owner \
    -C "$RELEASE_DIR" \
    -cf "$ARTIFACT_TAR_PATH" \
    "$ARTIFACT_BASENAME"
else
  # macOS ships BSD tar. COPYFILE_DISABLE prevents AppleDouble metadata in release archives.
  COPYFILE_DISABLE=1 tar \
    -C "$RELEASE_DIR" \
    -cf "$ARTIFACT_TAR_PATH" \
    "$ARTIFACT_BASENAME"
fi

gzip -n -f "$ARTIFACT_TAR_PATH"

# Emit a SHA256 sidecar with the tool provided natively by Linux or macOS.
CHECKSUM_PATH="${ARTIFACT_PATH}.sha256"
if command -v sha256sum >/dev/null 2>&1; then
  ( cd "$RELEASE_DIR" && sha256sum "${ARTIFACT_BASENAME}.tar.gz" > "${ARTIFACT_BASENAME}.tar.gz.sha256" )
elif command -v shasum >/dev/null 2>&1; then
  ( cd "$RELEASE_DIR" && shasum -a 256 "${ARTIFACT_BASENAME}.tar.gz" > "${ARTIFACT_BASENAME}.tar.gz.sha256" )
else
  echo "sha256sum or shasum is required to package release artifacts" >&2
  exit 1
fi

# Structural entries only. Everything under skills/ is covered by the derived parity check below —
# listing it here as well would recreate the hand-maintained list that let issue-10 happen.
for required_entry in \
  "$ARTIFACT_BASENAME/bin/memoria" \
  "$ARTIFACT_BASENAME/lib/cli.mjs" \
  "$ARTIFACT_BASENAME/install.sh" \
  "$ARTIFACT_BASENAME/package.json"; do
  if ! grep -Fxq "$required_entry" < <(tar -tf "$ARTIFACT_PATH"); then
    echo "missing required artifact entry: $required_entry" >&2
    exit 1
  fi
done

# No node_modules anywhere. At the root it could bring back a native addon that only runs where it was
# built; beside the vector helper it would add ~850MB of dependencies that stay opt-in.
if tar -tf "$ARTIFACT_PATH" | grep -E "/node_modules(/|$)" >&2; then
  echo "release artifact must not bundle node_modules" >&2
  exit 1
fi

# Every file npm ships must be in here too, or be declared as delivered elsewhere. This is the guard
# issue-10 needed and did not have: the two delivery routes were independent lists, so one could gain
# a file the other never heard about, and nothing failed until a user installed the poorer one.
node "$ROOT_DIR/scripts/check-delivery-parity.mjs" "$ARTIFACT_PATH" "$ARTIFACT_BASENAME"

echo "release_stage=$STAGE_DIR"
echo "release_launcher=$INSTALL_DIR/memoria"
echo "release_artifact=$ARTIFACT_PATH"
echo "release_checksum=$CHECKSUM_PATH"
echo "artifact_layout:"
echo "  $ARTIFACT_BASENAME/bin/memoria"
echo "  $ARTIFACT_BASENAME/lib/cli.mjs"
echo "  $ARTIFACT_BASENAME/skills/memoria-memory-sync/SKILL.md"
echo "  $ARTIFACT_BASENAME/skills/memoria-memory-sync/deployed/DEPLOYED_SKILL.md"
echo "  $ARTIFACT_BASENAME/skills/memoria-memory-sync/deployed/DEPLOYED_REFERENCE.md"
echo "  $ARTIFACT_BASENAME/skills/memoria-vector/vector-recall.mjs"
echo "  $ARTIFACT_BASENAME/skills/memoria-vector/embed.mjs"
echo "  $ARTIFACT_BASENAME/install.sh"
echo "  $ARTIFACT_BASENAME/package.json"
