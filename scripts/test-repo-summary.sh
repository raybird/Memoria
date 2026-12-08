#!/usr/bin/env bash
# issue-1 Phase 4: summary pipeline (spec §29 "摘要" acceptance).
#
# Key contracts:
#   1. multiple commits group into ONE commit_range summary; range_fingerprint dedupes re-runs
#   2. trivial changes (lockfile-only) are filtered; important files (migrations) override size gates
#   3. merge → merge summary; release tag → release summary (first from root, next from prev tag)
#   4. summaries carry key_changes/decisions/limitations/risks and trace to base/head SHA
#   5. sensitive paths are excluded and secrets masked in pending-request context
#   6. agent write-back enriches the SAME row (no duplicate), validated via Zod
#   7. enriching a merge dismisses the commit-range skeletons it covers, and only those

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLI="$ROOT_DIR/cli"
TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

export MEMORIA_HOME="$TMP_DIR/home"
DB_PATH="$MEMORIA_HOME/.memory/sessions.db"
GIT_ID=(-c user.name=memoria-test -c user.email=test@memoria.local)

json_get() {
    node -e "const d=JSON.parse(process.argv[1]); const v=($2); process.stdout.write(String(v))" "$1"
}
db_get() {
    (cd "$ROOT_DIR" && node -e "
      const Database = require('$ROOT_DIR/scripts/lib/sqlite.cjs');
      const db = new Database(process.argv[2], { readonly: true });
      const row = db.prepare(process.argv[1]).get();
      process.stdout.write(String(row === undefined ? '' : Object.values(row)[0]));
    " "$1" "$DB_PATH")
}
assert_eq() {
    if [ "$2" != "$3" ]; then echo "  ✗ $1: expected '$3', got '$2'"; exit 1; fi
    echo "  ✓ $1"
}
summaries_of_type() { db_get "SELECT COUNT(*) FROM git_summaries WHERE summary_type = '$1'"; }

echo "[repo-summary] fixture + register"
REPO="$TMP_DIR/proj"
git init -q -b main "$REPO"
mkdir -p "$REPO/src"
seq 1 30 > "$REPO/src/app.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c1: bootstrap app"
"$CLI" repo add "$REPO" --json >/dev/null
REPO_ID=$("$CLI" repo list --json | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data[0].repository.id)")

echo "[repo-summary] commit range: multiple commits → one summary; dedupe on re-sync"
seq 1 40 > "$REPO/src/service.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c2: add booking service"
seq 1 25 > "$REPO/src/validator.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c3: add conflict validator"
SYNC1=$("$CLI" repo sync "$REPO_ID" --json)
assert_eq "one range summary from two commits" "$(json_get "$SYNC1" "d.data.summaries_created")" "1"
assert_eq "type commit_range" "$(summaries_of_type commit_range)" "1"
assert_eq "range traces base/head" \
    "$(db_get "SELECT COUNT(*) FROM git_summary_ranges WHERE base_sha IS NOT NULL AND head_sha IS NOT NULL")" "1"
SYNC1B=$("$CLI" repo sync "$REPO_ID" --json)
assert_eq "re-sync creates nothing (fingerprint dedupe)" "$(json_get "$SYNC1B" "d.data.summaries_created")" "0"

echo "[repo-summary] trivial filter: lockfile-only change skipped"
printf 'lockfileVersion: 9\n%s\n' "$(seq 1 40)" > "$REPO/pnpm-lock.yaml"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "chore: lockfile bump"
SYNC2=$("$CLI" repo sync "$REPO_ID" --json)
assert_eq "lockfile-only commit not summarized" "$(json_get "$SYNC2" "d.data.summaries_created")" "0"
assert_eq "its event marked ignored" \
    "$(db_get "SELECT COUNT(*) FROM git_events WHERE event_type = 'commit_discovered' AND status = 'ignored'")" "1"

echo "[repo-summary] important-file exception: tiny migration change IS summarized"
mkdir -p "$REPO/migrations"
echo "ALTER TABLE bookings ADD COLUMN tz TEXT;" > "$REPO/migrations/0002_tz.sql"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "feat: add tz column migration"
SYNC3=$("$CLI" repo sync "$REPO_ID" --json)
assert_eq "1-line migration summarized" "$(json_get "$SYNC3" "d.data.summaries_created")" "1"

echo "[repo-summary] merge summary"
git -C "$REPO" switch -q -c feature/pricing
seq 1 30 > "$REPO/src/pricing.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c5: pricing engine"
git -C "$REPO" switch -q main
git -C "$REPO" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feature/pricing'" feature/pricing
SYNC4=$("$CLI" repo sync "$REPO_ID" --json)
assert_eq "merge produces merge summary" "$(json_get "$SYNC4" "d.data.summaries_created >= 1")" "true"
assert_eq "merge summary exists" "$(db_get "SELECT COUNT(*) FROM git_summaries WHERE summary_type = 'merge'")" "1"
assert_eq "merge source_ref recovered" \
    "$(db_get "SELECT source_ref FROM git_summary_ranges WHERE summary_type = 'merge'")" "feature/pricing"

echo "[repo-summary] --merge after sync returns the sync-created summary (issue-20 AC-1)"
MERGE_SHA=$(git -C "$REPO" rev-parse HEAD)
SYNC_MERGE_ID=$(db_get "SELECT s.id FROM git_summaries s JOIN git_summary_ranges r ON r.id = s.summary_range_id WHERE r.summary_type = 'merge' AND r.head_sha = '$MERGE_SHA'")
TOTAL_BEFORE_MERGE=$(db_get "SELECT COUNT(*) FROM git_summaries")
MERGE_AFTER=$("$CLI" repo summarize "$REPO_ID" --merge "$MERGE_SHA" --json)
assert_eq "--merge after sync creates nothing" "$(json_get "$MERGE_AFTER" "d.data.created")" "0"
assert_eq "--merge returns the sync summary" "$(json_get "$MERGE_AFTER" "d.data.summaries[0].id")" "$SYNC_MERGE_ID"
assert_eq "no duplicate merge row" "$(db_get "SELECT COUNT(*) FROM git_summaries")" "$TOTAL_BEFORE_MERGE"

echo "[repo-summary] --merge before sync: sync adds no second summary (issue-20 AC-2/AC-3)"
git -C "$REPO" switch -q -c feature/coupons
seq 1 30 > "$REPO/src/coupons.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c5b: coupons"
git -C "$REPO" switch -q main
git -C "$REPO" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feature/coupons' into 'main'" feature/coupons
MERGE2_SHA=$(git -C "$REPO" rev-parse HEAD)
MERGE_FIRST=$("$CLI" repo summarize "$REPO_ID" --merge "$MERGE2_SHA" --json)
assert_eq "--merge first creates the summary" "$(json_get "$MERGE_FIRST" "d.data.created")" "1"
assert_eq "--merge parses source_ref from a GitLab-style message" \
    "$(db_get "SELECT source_ref FROM git_summary_ranges WHERE summary_type = 'merge' AND head_sha = '$MERGE2_SHA'")" "feature/coupons"
"$CLI" repo sync "$REPO_ID" --json >/dev/null
assert_eq "sync after --merge adds no second summary for that merge" \
    "$(db_get "SELECT COUNT(*) FROM git_summary_ranges WHERE summary_type = 'merge' AND head_sha = '$MERGE2_SHA'")" "1"

echo "[repo-summary] release summaries: first from root, second from previous tag"
git -C "$REPO" "${GIT_ID[@]}" tag -a v1.0.0 -m "v1"
"$CLI" repo sync "$REPO_ID" --json >/dev/null
assert_eq "first release summary (root base)" \
    "$(db_get "SELECT COUNT(*) FROM git_summary_ranges WHERE summary_type = 'release' AND base_sha IS NULL")" "1"
seq 1 35 > "$REPO/src/notify.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c6: notifications"
git -C "$REPO" "${GIT_ID[@]}" commit -q --allow-empty -m "c7: docs touch-up"
git -C "$REPO" "${GIT_ID[@]}" tag -a v1.1.0 -m "v1.1"
"$CLI" repo sync "$REPO_ID" --json >/dev/null
V1_SHA=$(git -C "$REPO" rev-parse 'v1.0.0^{commit}')
assert_eq "second release based on v1.0.0" \
    "$(db_get "SELECT base_sha FROM git_summary_ranges WHERE summary_type = 'release' AND tag_name = 'v1.1.0'")" "$V1_SHA"
assert_eq "non-release tag names would be ignored (2 releases total)" "$(summaries_of_type release)" "2"

echo "[repo-summary] non-semver tag: previous tag via creatordate, not root (issue-3 Phase 1)"
# Distinct tagger dates — annotated-tag creatordate has 1-second resolution, and two tags created
# in the same second would sort unstably.
seq 1 20 > "$REPO/src/audit.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c8a: audit log"
GIT_COMMITTER_DATE="2026-07-01T10:00:00+08:00" git -C "$REPO" "${GIT_ID[@]}" tag -a build-2026.0701 -m "b1"
seq 1 22 > "$REPO/src/audit2.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c8b: audit filters"
GIT_COMMITTER_DATE="2026-07-15T10:00:00+08:00" git -C "$REPO" "${GIT_ID[@]}" tag -a build-2026.0715 -m "b2"
"$CLI" repo sync "$REPO_ID" --json >/dev/null   # ingest the tags; non-semver names create no summaries
assert_eq "sync still ignores non-semver tags" "$(summaries_of_type release)" "2"
"$CLI" repo summarize "$REPO_ID" --tag build-2026.0715 --json >/dev/null
B1_SHA=$(git -C "$REPO" rev-parse 'build-2026.0701^{commit}')
assert_eq "non-semver release based on previous tag by creatordate" \
    "$(db_get "SELECT base_sha FROM git_summary_ranges WHERE summary_type = 'release' AND tag_name = 'build-2026.0715'")" "$B1_SHA"

echo "[repo-summary] context caps: commits/files truncated with warnings (issue-3 Phase 2)"
mkdir -p "$MEMORIA_HOME/configs"
echo '{"git":{"summarization":{"maxContextCommits":1,"maxContextFiles":2}}}' > "$MEMORIA_HOME/configs/config.json"
CAPPED=$("$CLI" repo summarize "$REPO_ID" --pending --json)
node -e "
const d = JSON.parse(process.argv[1]);
const reqs = d.data.requests;
if (!reqs.length) { console.error('  ✗ no pending requests to test caps'); process.exit(1); }
const over = reqs.find(r => r.context.diffstat.files > 2);
if (!over) { console.error('  ✗ no request with more files than the cap'); process.exit(1); }
if (over.context.commits.length > 1) { console.error('  ✗ commits not capped: ' + over.context.commits.length); process.exit(1); }
if (over.context.changed_files.length > 2) { console.error('  ✗ changed_files not capped: ' + over.context.changed_files.length); process.exit(1); }
if (over.context.diffstat.files <= over.context.changed_files.length) { console.error('  ✗ diffstat no longer reflects the full range'); process.exit(1); }
const warns = over.context.warnings.join(' | ');
if (!warns.includes('commit list truncated') || !warns.includes('changed file list truncated')) {
  console.error('  ✗ truncation warnings missing: ' + warns); process.exit(1);
}
console.log('  ✓ caps applied, diffstat full-range, warnings explicit');
" "$CAPPED"
rm "$MEMORIA_HOME/configs/config.json"   # back to defaults for the remaining sections

echo "[repo-summary] secret filtering in pending-request context"
mkdir -p "$REPO/conf"
echo "SECRET_TOKEN=verysecretvalue12345" > "$REPO/.env"
{ echo "const apiKey = \"sk-live1234567890abcdefghij\""; seq 1 30; } > "$REPO/conf/client.js"
git -C "$REPO" add -f . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c8: client config"
"$CLI" repo sync "$REPO_ID" --json >/dev/null
# Masking must be asserted against a context that ACTUALLY carries the diff — since issue-2 Phase 1
# the diff is opt-in, so without --with-diff this check would pass vacuously.
PENDING=$("$CLI" repo summarize "$REPO_ID" --pending --with-diff --json)
assert_eq "pending requests exist" "$(json_get "$PENDING" "d.data.requests.length > 0")" "true"
assert_eq "--with-diff carries a diff" "$(json_get "$PENDING" "d.data.requests.some(r => typeof r.context.diff === 'string' && r.context.diff.length > 0)")" "true"
node -e "
const d = JSON.parse(process.argv[1]);
const text = JSON.stringify(d);
if (text.includes('verysecretvalue12345')) { console.error('  ✗ .env secret leaked into context'); process.exit(1); }
if (text.includes('sk-live1234567890abcdefghij')) { console.error('  ✗ api key not masked in diff'); process.exit(1); }
const anyEnv = d.data.requests.some(r => r.context.changed_files.some(f => f.path === '.env'));
if (anyEnv) { console.error('  ✗ .env listed in changed files'); process.exit(1); }
console.log('  ✓ secrets excluded/masked in context');
" "$PENDING"

echo "[repo-summary] --pending context level (issue-2 Phase 1)"
PENDING_MIN=$("$CLI" repo summarize "$REPO_ID" --pending --json)
assert_eq "default omits diff" "$(json_get "$PENDING_MIN" "d.data.requests.every(r => r.context.diff === undefined)")" "true"
assert_eq "default keeps commits" "$(json_get "$PENDING_MIN" "d.data.requests.every(r => Array.isArray(r.context.commits))")" "true"
assert_eq "default keeps changed_files" "$(json_get "$PENDING_MIN" "d.data.requests.every(r => Array.isArray(r.context.changed_files))")" "true"
assert_eq "default keeps diffstat" "$(json_get "$PENDING_MIN" "d.data.requests.every(r => typeof r.context.diffstat.files === 'number')")" "true"
assert_eq "default payload smaller than --with-diff" \
    "$(node -e "process.stdout.write(String(process.argv[1].length < process.argv[2].length))" "$PENDING_MIN" "$PENDING")" "true"
assert_eq "--limit caps the request count" "$(json_get "$("$CLI" repo summarize "$REPO_ID" --pending --limit 1 --json)" "d.data.requests.length <= 1")" "true"

echo "[repo-summary] agent write-back enriches in place (no duplicate row)"
SUM_ID=$(json_get "$PENDING" "d.data.requests[0].summary_id")
TOTAL_BEFORE=$(db_get "SELECT COUNT(*) FROM git_summaries")
cat > "$TMP_DIR/payload.json" <<'EOF'
{
  "title": "完成預訂衝突驗證流程",
  "summary": "此範圍完成預訂建立流程的衝突判斷與資料庫防護。",
  "key_changes": ["新增預訂時段衝突檢查", "加入資料庫唯一約束"],
  "decisions": [{ "decision": "衝突判斷放置於 application service", "reason": "避免 controller 承擔業務規則" }],
  "known_limitations": ["尚未支援跨時區預訂"],
  "risks": ["高併發下仍需依賴資料庫約束"],
  "affected_domains": ["reservation"],
  "importance": 0.84,
  "confidence": 0.88,
  "generator_version": "test-agent/1"
}
EOF
SUBMIT=$("$CLI" repo summarize "$REPO_ID" --submit "$SUM_ID" --file "$TMP_DIR/payload.json" --json)
assert_eq "submit ok" "$(json_get "$SUBMIT" "d.ok")" "true"
assert_eq "generator flips to agent" "$(json_get "$SUBMIT" "d.data.summary.generator")" "agent"
assert_eq "status enriched" "$(json_get "$SUBMIT" "d.data.summary.status")" "enriched"
assert_eq "no duplicate summary row" "$(db_get "SELECT COUNT(*) FROM git_summaries")" "$TOTAL_BEFORE"
assert_eq "decision persisted" \
    "$(db_get "SELECT json_extract(decisions_json, '\$[0].decision') FROM git_summaries WHERE id = '$SUM_ID'")" \
    "衝突判斷放置於 application service"

echo "[repo-summary] invalid payload rejected by schema"
echo '{"title": "x"}' > "$TMP_DIR/bad.json"
if "$CLI" repo summarize "$REPO_ID" --submit "$SUM_ID" --file "$TMP_DIR/bad.json" --json >/dev/null 2>&1; then
    echo "  ✗ invalid payload accepted"; exit 1
fi
echo "  ✓ invalid payload rejected"

echo "[repo-summary] branch summary via CLI"
git -C "$REPO" switch -q -c feature/reports
seq 1 45 > "$REPO/src/reports.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c9: reports module"
git -C "$REPO" switch -q main
BRANCH=$("$CLI" repo summarize "$REPO_ID" --branch feature/reports --json)
assert_eq "branch summary created" "$(json_get "$BRANCH" "d.data.created")" "1"
assert_eq "branch range source_ref" \
    "$(db_get "SELECT source_ref FROM git_summary_ranges WHERE summary_type = 'branch'")" "feature/reports"
BRANCH2=$("$CLI" repo summarize "$REPO_ID" --branch feature/reports --json)
assert_eq "branch summarize idempotent" "$(json_get "$BRANCH2" "d.data.created")" "0"

echo "[repo-summary] dismiss: single pending summary (issue-21 SCN-001)"
status_of() { db_get "SELECT status FROM git_summaries WHERE id = '$1'"; }
DISMISS_ID=$(db_get "SELECT id FROM git_summaries WHERE summary_type = 'merge' AND status = 'pending' LIMIT 1")
assert_eq "fixture has a pending merge" "$(test -n "$DISMISS_ID" && echo yes)" "yes"
"$CLI" repo summarize "$REPO_ID" --dismiss "$DISMISS_ID" --json >/dev/null
assert_eq "dismissed merge status" "$(status_of "$DISMISS_ID")" "dismissed"
assert_eq "dismissed summary leaves --pending" \
    "$(json_get "$("$CLI" repo summarize "$REPO_ID" --pending --limit 100 --json)" "d.data.requests.some(r => r.summary_id === '$DISMISS_ID')")" "false"

echo "[repo-summary] dismiss refuses an enriched summary (issue-21 SCN-002)"
ENRICHED_ID=$(db_get "SELECT id FROM git_summaries WHERE status = 'enriched' LIMIT 1")
PROMOTED_BEFORE=$(db_get "SELECT COUNT(*) FROM memory_sources WHERE source_id = '$ENRICHED_ID'")
if "$CLI" repo summarize "$REPO_ID" --dismiss "$ENRICHED_ID" --json >"$TMP_DIR/dismiss-enriched.out" 2>&1; then
    echo "  ✗ dismissing an enriched summary succeeded"; exit 1
fi
assert_eq "error names the enriched state" "$(grep -c 'enriched' "$TMP_DIR/dismiss-enriched.out" | tr -d ' ' | sed 's/^[1-9][0-9]*$/yes/')" "yes"
assert_eq "enriched summary untouched" "$(status_of "$ENRICHED_ID")" "enriched"
assert_eq "its promoted memory untouched" "$(db_get "SELECT COUNT(*) FROM memory_sources WHERE source_id = '$ENRICHED_ID'")" "$PROMOTED_BEFORE"

echo "[repo-summary] dismiss-pending by type (issue-21 SCN-003)"
# SCN-001 used up the only pending merge, so make a fresh one: the batch must be seen turning a
# pending MERGE into dismissed, not just releases (review 3764a9f M-1).
git -C "$REPO" switch -q -c feature/batch
seq 1 30 > "$REPO/src/batch.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c10: batch export"
git -C "$REPO" switch -q main
git -C "$REPO" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feature/batch'" feature/batch
"$CLI" repo sync "$REPO_ID" --json >/dev/null
BATCH_MERGE_ID=$(db_get "SELECT s.id FROM git_summaries s JOIN git_summary_ranges r ON r.id = s.summary_range_id WHERE r.source_ref = 'feature/batch'")
BATCH_RELEASE_ID=$(db_get "SELECT id FROM git_summaries WHERE status = 'pending' AND summary_type = 'release' LIMIT 1")
# issue-20's --merge-before-sync case above leaves its feature/coupons merge pending too.
COUPONS_MERGE_ID=$(db_get "SELECT s.id FROM git_summaries s JOIN git_summary_ranges r ON r.id = s.summary_range_id WHERE r.source_ref = 'feature/coupons'")
MILESTONES_PENDING=$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'pending' AND summary_type IN ('merge','release')")
RANGES_PENDING=$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'pending' AND summary_type = 'commit_range'")
ENRICHED_COUNT=$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'enriched'")
assert_eq "fixture: 2 pending merges + 2 pending releases" "$MILESTONES_PENDING" "4"
[ "$RANGES_PENDING" -gt 0 ] || { echo "  ✗ fixture lacks pending ranges"; exit 1; }
BATCH=$("$CLI" repo summarize "$REPO_ID" --dismiss-pending --type merge,release --json)
assert_eq "reports how many were dismissed" "$(json_get "$BATCH" "d.data.dismissed")" "4"
assert_eq "the pending merge is dismissed" "$(status_of "$BATCH_MERGE_ID")" "dismissed"
assert_eq "the other pending merge is dismissed" "$(status_of "$COUPONS_MERGE_ID")" "dismissed"
assert_eq "a pending release is dismissed" "$(status_of "$BATCH_RELEASE_ID")" "dismissed"
assert_eq "no pending merge/release left" \
    "$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'pending' AND summary_type IN ('merge','release')")" "0"
assert_eq "commit_range skeletons untouched" \
    "$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'pending' AND summary_type = 'commit_range'")" "$RANGES_PENDING"
assert_eq "enriched summaries untouched" "$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'enriched'")" "$ENRICHED_COUNT"

echo "[repo-summary] dismiss-pending requires --type (issue-21 SCN-004)"
DISMISSED_BEFORE=$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'dismissed'")
if "$CLI" repo summarize "$REPO_ID" --dismiss-pending --json >/dev/null 2>&1; then
    echo "  ✗ --dismiss-pending without --type succeeded"; exit 1
fi
echo "  ✓ --dismiss-pending without --type rejected"
assert_eq "nothing dismissed by the rejected call" \
    "$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'dismissed'")" "$DISMISSED_BEFORE"

echo "[repo-summary] dismiss refuses a summary already in recall (issue-21 SCN-008)"
git -C "$REPO" switch -q -c feature/forced
seq 1 45 > "$REPO/src/forced.js"
git -C "$REPO" add . && git -C "$REPO" "${GIT_ID[@]}" commit -q -m "c11: forced keep"
git -C "$REPO" switch -q main
FORCED_ID=$(json_get "$("$CLI" repo summarize "$REPO_ID" --branch feature/forced --promote --json)" "d.data.summaries[0].id")
assert_eq "force-promoted summary is still pending" "$(status_of "$FORCED_ID")" "pending"
if "$CLI" repo summarize "$REPO_ID" --dismiss "$FORCED_ID" --json >"$TMP_DIR/dismiss-promoted.out" 2>&1; then
    echo "  ✗ dismissing a promoted summary succeeded"; exit 1
fi
assert_eq "error says it is already in recall" "$(grep -c 'already_promoted' "$TMP_DIR/dismiss-promoted.out" | sed 's/^[1-9][0-9]*$/yes/')" "yes"
OTHER_BRANCHES=$(db_get "SELECT COUNT(*) FROM git_summaries WHERE status = 'pending' AND summary_type = 'branch' AND id <> '$FORCED_ID'")
FORCED_BATCH=$("$CLI" repo summarize "$REPO_ID" --dismiss-pending --type branch --json)
assert_eq "batch skips the promoted one" "$(json_get "$FORCED_BATCH" "d.data.skipped_promoted")" "1"
assert_eq "batch still dismisses the others" "$(json_get "$FORCED_BATCH" "d.data.dismissed")" "$OTHER_BRANCHES"
assert_eq "promoted summary stays pending" "$(status_of "$FORCED_ID")" "pending"

echo "[repo-summary] enriching a milestone dismisses the commit-range skeletons it covers"
COV="$TMP_DIR/covered"
git init -q -b main "$COV"
seq 1 30 > "$COV/base.txt"
git -C "$COV" add . && git -C "$COV" "${GIT_ID[@]}" commit -q -m "base"
"$CLI" repo add "$COV" --json >/dev/null
COV_ID=$("$CLI" repo list --json | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.find((r)=>r.repository.name==='covered').repository.id)")
add_commits() { # $1=file prefix — two commits, enough to pass the triviality gate
    for n in 1 2; do
        seq 1 40 > "$COV/$1-$n.txt"
        git -C "$COV" add . && git -C "$COV" "${GIT_ID[@]}" commit -q -m "$1 $n"
    done
}
newest_range() { # the commit_range the last sync created; commits made in one second leave its head unpredictable
    db_get "SELECT id FROM git_summaries WHERE repository_id = '$COV_ID' AND summary_type = 'commit_range' ORDER BY rowid DESC LIMIT 1"
}

git -C "$COV" switch -q -c feature
add_commits feature
"$CLI" repo sync "$COV_ID" >/dev/null
INSIDE_ID=$(newest_range)
git -C "$COV" switch -q main
add_commits outside
"$CLI" repo sync "$COV_ID" >/dev/null
OUTSIDE_ID=$(newest_range)
assert_eq "both ranges start pending" "$(status_of "$INSIDE_ID")$(status_of "$OUTSIDE_ID")" "pendingpending"

# A commit-range write-back is not a milestone, so it must not sweep anything.
RANGE_SUBMIT=$("$CLI" repo summarize "$COV_ID" --submit "$OUTSIDE_ID" --file "$TMP_DIR/payload.json" --json)
assert_eq "a commit-range write-back dismisses nothing" "$(json_get "$RANGE_SUBMIT" "d.data.dismissed_covered")" "0"
assert_eq "the covered range is still pending" "$(status_of "$INSIDE_ID")" "pending"

add_commits later
"$CLI" repo sync "$COV_ID" >/dev/null
LATER_ID=$(newest_range)
git -C "$COV" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feature'" feature
"$CLI" repo sync "$COV_ID" >/dev/null
MERGE_ID=$(db_get "SELECT id FROM git_summaries WHERE repository_id = '$COV_ID' AND summary_type = 'merge'")
MERGE_SUBMIT=$("$CLI" repo summarize "$COV_ID" --submit "$MERGE_ID" --file "$TMP_DIR/payload.json" --json)
assert_eq "merge write-back reports what it covered" "$(json_get "$MERGE_SUBMIT" "d.data.dismissed_covered")" "1"
assert_eq "the range inside the merge is dismissed" "$(status_of "$INSIDE_ID")" "dismissed"
assert_eq "a range outside the merge stays pending" "$(status_of "$LATER_ID")" "pending"
assert_eq "an enriched range is left alone" "$(status_of "$OUTSIDE_ID")" "enriched"
"$CLI" repo summarize "$COV_ID" --submit "$INSIDE_ID" --file "$TMP_DIR/payload.json" --json >/dev/null
assert_eq "a dismissed skeleton can still be written back" "$(status_of "$INSIDE_ID")" "enriched"

echo "[repo-summary] merge context holds only what the merge brought in (issue-44)"
MCTX="$TMP_DIR/mctx"
git init -q -b main "$MCTX"
seq 1 30 > "$MCTX/base.txt"
git -C "$MCTX" add . && git -C "$MCTX" "${GIT_ID[@]}" commit -q -m "base"
"$CLI" repo add "$MCTX" --json >/dev/null
MCTX_ID=$("$CLI" repo list --json | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.find((r)=>r.repository.name==='mctx').repository.id)")
mctx_commit() { # $1=file and subject — one 40-line file per commit
    seq 1 40 > "$MCTX/$1.txt"
    git -C "$MCTX" add . && git -C "$MCTX" "${GIT_ID[@]}" commit -q -m "$1"
}
mctx_merge_id() {
    db_get "SELECT s.id FROM git_summaries s JOIN git_summary_ranges r ON r.id = s.summary_range_id WHERE r.repository_id = '$MCTX_ID' AND r.summary_type = 'merge' AND r.head_sha = '$1'"
}
# ctx_of <summary id> <js expr over r = that pending request>
ctx_of() {
    node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); const r=d.data.requests.find((x)=>x.summary_id===process.argv[1]); process.stdout.write(String(r ? ($2) : 'missing'))" "$1"
}

# AC-1: main moves on after the branch is cut; the merge brings in feat-1 alone.
git -C "$MCTX" switch -q -c feat
mctx_commit feat-1
git -C "$MCTX" switch -q main
mctx_commit tgt-1
mctx_commit tgt-2
git -C "$MCTX" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feat'" feat
M1=$(git -C "$MCTX" rev-parse HEAD)
"$CLI" repo sync "$MCTX_ID" >/dev/null
M1_ID=$(mctx_merge_id "$M1")
M1_PENDING=$("$CLI" repo summarize "$MCTX_ID" --pending --limit 100 --json)
M1_DIFF=$("$CLI" repo summarize "$MCTX_ID" --pending --limit 100 --with-diff --json)
assert_eq "AC-1 context commits are the merge and feat-1" \
    "$(printf '%s' "$M1_PENDING" | ctx_of "$M1_ID" "r.context.commits.map((c)=>c.subject).sort().join(',')")" "Merge branch 'feat',feat-1"
assert_eq "AC-1 changed files are feat-1 only" \
    "$(printf '%s' "$M1_PENDING" | ctx_of "$M1_ID" "r.context.changed_files.map((f)=>f.path).join(',')")" "feat-1.txt"
assert_eq "AC-1 diffstat counts feat-1 only" \
    "$(printf '%s' "$M1_PENDING" | ctx_of "$M1_ID" "[r.context.diffstat.files,r.context.diffstat.additions,r.context.diffstat.deletions].join('/')")" "1/40/0"
assert_eq "AC-1 diff touches feat-1 and no target-branch file" \
    "$(printf '%s' "$M1_DIFF" | ctx_of "$M1_ID" "/feat-1\.txt/.test(r.context.diff ?? '') && !/tgt-/.test(r.context.diff ?? '')")" "true"
assert_eq "AC-1 skeleton counts only what the merge brought in" \
    "$(db_get "SELECT summary FROM git_summaries WHERE id = '$M1_ID'" | grep -o '^[0-9]* commit(s), [0-9]* file(s) changed (+[0-9]*/-[0-9]*)')" "2 commit(s), 1 file(s) changed (+40/-0)"
assert_eq "AC-3 stored base is still the merge-base" \
    "$(db_get "SELECT r.base_sha FROM git_summaries s JOIN git_summary_ranges r ON r.id = s.summary_range_id WHERE s.id = '$M1_ID'")" \
    "$(git -C "$MCTX" merge-base "$M1^1" "$M1^2")"
assert_eq "AC-3 --merge after sync returns the same summary" \
    "$(json_get "$("$CLI" repo summarize "$MCTX_ID" --merge "$M1" --json)" "d.data.created + ':' + d.data.summaries[0].id")" "0:$M1_ID"
assert_eq "AC-1 human --pending prints the range its counts come from" \
    "$("$CLI" repo summarize "$MCTX_ID" --pending --limit 100 | grep -F -- "- $M1_ID [merge]" | grep -o '[^ ]*\.\.[^ ]*')" "${M1:0:8}^1..${M1:0:8}"

# AC-1 via `--merge` before sync: the skeleton it creates counts the same way.
git -C "$MCTX" switch -q -c feat3
mctx_commit feat3-1
git -C "$MCTX" switch -q main
mctx_commit tgt-5
git -C "$MCTX" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feat3'" feat3
M3=$(git -C "$MCTX" rev-parse HEAD)
M3_FIRST=$("$CLI" repo summarize "$MCTX_ID" --merge "$M3" --json)
assert_eq "AC-1 --merge skeleton counts only what the merge brought in" \
    "$(json_get "$M3_FIRST" "d.data.created + ' ' + d.data.summaries[0].summary.match(/^\\d+ commit\\(s\\), \\d+ file\\(s\\) changed \\(\\+\\d+\\/-\\d+\\)/)[0]")" \
    "1 2 commit(s), 1 file(s) changed (+40/-0)"
"$CLI" repo sync "$MCTX_ID" >/dev/null
assert_eq "AC-3 sync after --merge adds no second summary" \
    "$(db_get "SELECT COUNT(*) FROM git_summary_ranges WHERE repository_id = '$MCTX_ID' AND summary_type = 'merge' AND head_sha = '$M3'")" "1"

# AC-2: the branch merges main back in midway, then main moves on again before the merge.
git -C "$MCTX" switch -q -c feat2
mctx_commit feat2-a
git -C "$MCTX" switch -q main
mctx_commit tgt-3
git -C "$MCTX" switch -q feat2
git -C "$MCTX" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'main' into feat2" main
mctx_commit feat2-b
git -C "$MCTX" switch -q main
mctx_commit tgt-4
git -C "$MCTX" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'feat2'" feat2
M2=$(git -C "$MCTX" rev-parse HEAD)
"$CLI" repo sync "$MCTX_ID" >/dev/null
M2_ID=$(mctx_merge_id "$M2")
M2_PENDING=$("$CLI" repo summarize "$MCTX_ID" --pending --limit 100 --json)
assert_eq "AC-2 context commits are the branch's own work and its back-merge" \
    "$(printf '%s' "$M2_PENDING" | ctx_of "$M2_ID" "r.context.commits.map((c)=>c.subject).sort().join(',')")" \
    "Merge branch 'feat2',Merge branch 'main' into feat2,feat2-a,feat2-b"
assert_eq "AC-2 changed files are the branch's files only" \
    "$(printf '%s' "$M2_PENDING" | ctx_of "$M2_ID" "r.context.changed_files.map((f)=>f.path).sort().join(',')")" "feat2-a.txt,feat2-b.txt"
assert_eq "AC-2 skeleton counts only what the merge brought in" \
    "$(db_get "SELECT summary FROM git_summaries WHERE id = '$M2_ID'" | grep -o '^[0-9]* commit(s), [0-9]* file(s) changed (+[0-9]*/-[0-9]*)')" "4 commit(s), 2 file(s) changed (+80/-0)"

echo "[repo-summary] human --pending shortens SHA-256 ids too (issue-44)"
S256="$TMP_DIR/s256"
git init -q -b main --object-format=sha256 "$S256"
s256_commit() { # $1=file and subject
    seq 1 40 > "$S256/$1.txt"
    git -C "$S256" add . && git -C "$S256" "${GIT_ID[@]}" commit -q -m "$1"
}
s256_commit base
"$CLI" repo add "$S256" --json >/dev/null
S256_ID=$("$CLI" repo list --json | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).data.find((r)=>r.repository.name==='s256').repository.id)")
"$CLI" repo sync "$S256_ID" >/dev/null
s256_commit one
s256_commit two
git -C "$S256" switch -q -c side
s256_commit side
git -C "$S256" switch -q main
git -C "$S256" "${GIT_ID[@]}" merge -q --no-ff -m "Merge branch 'side'" side
S256_MERGE=$(git -C "$S256" rev-parse HEAD)
"$CLI" repo sync "$S256_ID" >/dev/null
S256_PENDING=$("$CLI" repo summarize "$S256_ID" --pending --limit 100)
assert_eq "SHA-256 merge prints its 8-character context range" \
    "$(printf '%s\n' "$S256_PENDING" | grep -F '[merge]' | grep -o '[^ ]*\.\.[^ ]*')" "${S256_MERGE:0:8}^1..${S256_MERGE:0:8}"
# A commit range's ends depend on commits made within one second (see newest_range), so only the
# shape is pinned: every printed range is 8-character ids, a merge's base carrying its ^1.
assert_eq "SHA-256 fixture has a pending commit range to check" \
    "$(printf '%s\n' "$S256_PENDING" | grep -cF '[commit_range]' | sed 's/^[1-9][0-9]*$/yes/')" "yes"
assert_eq "SHA-256 every pending range prints 8-character ids" \
    "$(printf '%s\n' "$S256_PENDING" | grep -F -- '- sum_' | grep -o '[^ ]*\.\.[^ ]*' | grep -cvE '^[0-9a-f]{8}(\^1)?\.\.[0-9a-f]{8}$')" "0"

echo "[repo-summary] non-invasive"
STATUS_OUT="$(git -C "$REPO" status --porcelain)"
if [ -n "$STATUS_OUT" ]; then echo "  ✗ repo has unexpected changes:"; echo "$STATUS_OUT"; exit 1; fi
echo "  ✓ git status clean"

echo "[repo-summary] PASS"
