// Long-term memory semantics (docs/issues/issue-5): retention class, supersession, sensitivity.
//
// All three markers live in one side table keyed by ref_id — the RecallHit.id (session or event id),
// the same id space memory_utility uses. Marking is sparse and every reader probes the table first,
// so a database where nothing has been marked behaves exactly as it did before issue-5. This mirrors
// the discipline UFL Phase 3 set with applyUtilityWeighting: new capability, zero-data no-op.

import type { DbConnection } from './connection.js'
import { runTransaction, withDb } from './connection.js'
import { computeDecayFactor } from './recall.js'
import { noteFingerprintOf, notePairOf } from '../utils.js'
import type { MemoryAttributes, MemoryRetention, MemorySensitivity, RecallHit } from '../types.js'

function nowIso(): string {
    return new Date().toISOString()
}

export function attributesTableExists(db: DbConnection): boolean {
    return Boolean(db
        .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'memory_attributes' LIMIT 1`)
        .get())
}

export type MemoryAttributePatch = {
    retention?: MemoryRetention
    sensitivity?: MemorySensitivity
    superseded_by?: string
    note?: string
    verify?: string   // issue-32: stored verbatim, never executed
}

/** Upsert the marker(s) on one memory. Only the fields present in `patch` are written — the rest of
 *  the row is preserved, so marking sensitivity later never clears an earlier retention class. */
export function upsertMemoryAttributes(dbPath: string, refId: string, patch: MemoryAttributePatch): void {
    if (Object.keys(patch).length === 0) return
    withDb(dbPath, (db) => writeAttributes(db, refId, patch))
}

function writeAttributes(db: DbConnection, refId: string, patch: MemoryAttributePatch): void {
    const now = nowIso()
    db.prepare(`
      INSERT INTO memory_attributes (ref_id, retention, sensitivity, superseded_by, note, verify_cmd, created_at, updated_at)
      VALUES (@ref_id, @retention, @sensitivity, @superseded_by, @note, @verify_cmd, @now, @now)
      ON CONFLICT(ref_id) DO UPDATE SET
        retention     = COALESCE(excluded.retention, memory_attributes.retention),
        sensitivity   = COALESCE(excluded.sensitivity, memory_attributes.sensitivity),
        superseded_by = COALESCE(excluded.superseded_by, memory_attributes.superseded_by),
        note          = COALESCE(excluded.note, memory_attributes.note),
        verify_cmd    = COALESCE(excluded.verify_cmd, memory_attributes.verify_cmd),
        updated_at    = @now
    `).run({
        ref_id: refId,
        retention: patch.retention ?? null,
        sensitivity: patch.sensitivity ?? null,
        superseded_by: patch.superseded_by ?? null,
        note: patch.note ?? null,
        verify_cmd: patch.verify ?? null,
        now
    })
}

/** issue-42: mark `refId` superseded by `supersededBy`, inside the caller's transaction. A memory that
 *  is already superseded keeps the marker it has — whoever recorded that correction meant it. */
export function markSupersededBy(db: DbConnection, refId: string, supersededBy: string): boolean {
    const now = nowIso()
    return db.prepare(`
      INSERT INTO memory_attributes (ref_id, superseded_by, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(ref_id) DO UPDATE SET superseded_by = excluded.superseded_by, updated_at = excluded.updated_at
      WHERE memory_attributes.superseded_by IS NULL
    `).run(refId, supersededBy, now, now).changes > 0
}

/** issue-42: lift a supersession marker, but only one that points at `supersededBy` — the inverse of
 *  markSupersededBy, so reviving a memory never undoes a correction recorded by anything else.
 *  upsertMemoryAttributes cannot do this: its COALESCE keeps a stored value when the patch is null. */
export function clearSupersededBy(db: DbConnection, refId: string, supersededBy: string): boolean {
    return db.prepare(`
      UPDATE memory_attributes SET superseded_by = NULL, updated_at = ? WHERE ref_id = ? AND superseded_by = ?
    `).run(nowIso(), refId, supersededBy).changes > 0
}

// ─── issue-54: replacements ──────────────────────────────────────────────────

/** One memory, one key. A CLI note's two refs share its session id, which is also the form
 *  `superseded_by` stores; every other ref stands for itself. */
export function memoryKeyOf(refId: string): string {
    const fingerprint = noteFingerprintOf(refId)
    return fingerprint === null ? refId : `note-${fingerprint}`
}

/** The key of the memory that replaced `refId`, or null while it is live. */
function replacementOf(db: DbConnection, refId: string): string | null {
    const attributes = loadAttributes(db, [refId, ...notePairOf(refId)])
    for (const row of attributes.values()) if (row.superseded_by) return memoryKeyOf(row.superseded_by)
    return null
}

/** Git promotion marks a decision its summary no longer lists as replaced by that summary, without a
 *  reason. The summary is no rival decision: replacing it would hide everything else it says. */
export function isDroppedBySummary(refId: string, replacement: string): boolean {
    return replacement.startsWith('gitsum-') && refId.startsWith(`gitdec-${replacement.slice('gitsum-'.length)}-`)
}

/** The memory in force instead of `refId`, or null while `refId` is live: the far end of the chain,
 *  since that is what has to be replaced to go back. Skips memories that no longer exist, unless none
 *  does; in a loop nothing is in force, so the direct replacement is named. A chain that reaches a
 *  decision dropped by its summary ends at the decision. */
function standingReplacement(db: DbConnection, refId: string): string | null {
    const direct = replacementOf(db, refId)
    const seen = new Set([memoryKeyOf(refId)])
    let standing: string | null = null
    for (let at = direct; at !== null; at = replacementOf(db, at)) {
        if (seen.has(at)) return direct
        seen.add(at)
        if (refExists(db, at)) standing = at
        if (isDroppedBySummary(at, replacementOf(db, at) ?? '')) break
    }
    return standing ?? direct
}

export function readReplacement(dbPath: string, refId: string): string | null {
    return withDb(dbPath, { readonly: true }, (db) => standingReplacement(db, refId))
}

/** Lift the replacement marker from both refs, and `note` with it: there it says why the memory was
 *  replaced, which is wrong under a live memory (brief prints it) and under a later replacement. */
function clearReplacement(db: DbConnection, refId: string): void {
    const clear = db.prepare('UPDATE memory_attributes SET superseded_by = NULL, note = NULL, updated_at = ? WHERE ref_id = ?')
    const now = nowIso()
    for (const ref of [refId, ...notePairOf(refId)]) clear.run(now, ref)
}

/** Record that `replacement` replaced the memory `targets` names (both refs of a note).
 *
 *  The latest statement wins: when `replacement` had itself been replaced, directly or further along,
 *  by the target — a decision that went a → b → a — its own marker is lifted (`revived`). Without that
 *  the two hide each other and both leave recall. The same goes for a replacement an older version left
 *  replaced by itself or in a loop, which nothing in force hides. One hidden by something unrelated
 *  stays hidden, and `supersededBy` names what hides it so the caller can say so.
 *
 *  A row holds one replacement, so a target replaced before loses the earlier one: `stillLive` names
 *  the memories in force that way, which this call leaves live beside `replacement`.
 *
 *  `note` is why, for this replacement only: what the row said before goes, whether an earlier reason
 *  or a `mark --note`, unless the same replacement is recorded again. */
export function recordReplacement(
    dbPath: string,
    targets: string[],
    replacement: string,
    note?: string
): { revived: boolean; supersededBy: string | null; stillLive: string[] } {
    const by = memoryKeyOf(replacement)
    const targetKeys = new Set(targets.map(memoryKeyOf))
    return withDb(dbPath, (db) => runTransaction(db, () => {
        const earlier = new Set([...targetKeys].map((target) => {
            const standing = standingReplacement(db, target)
            return standing !== null && isDroppedBySummary(target, standing) ? null : standing
        }))
        for (const ref of targets) {
            if (replacementOf(db, ref) !== by) clearReplacement(db, ref)
            writeAttributes(db, ref, { superseded_by: by, note })
        }

        const seen = new Set<string>()
        let revived = false
        for (let at = replacementOf(db, by); at !== null && !seen.has(at) && !revived; at = replacementOf(db, at)) {
            revived = at === by   // through a target, which now points at `by`, or a loop left in the data
            seen.add(at)
        }
        if (revived) clearReplacement(db, by)

        const supersededBy = standingReplacement(db, by)
        const stillLive = [...earlier].filter((id): id is string =>
            id !== null && id !== by && id !== supersededBy && refExists(db, id) && replacementOf(db, id) === null)
        return { revived, supersededBy, stillLive }
    }, 'immediate'))
}

/** Lift whatever replacement marker `refId` carries and return what it named, or null when the memory
 *  was live and nothing was written. */
export function undoReplacement(dbPath: string, refId: string): string | null {
    return withDb(dbPath, (db) => runTransaction(db, () => {
        const was = replacementOf(db, refId)
        if (was !== null) clearReplacement(db, refId)
        return was
    }, 'immediate'))
}

export function getMemoryAttributes(dbPath: string, refIds: string[]): Map<string, MemoryAttributes> {
    const map = new Map<string, MemoryAttributes>()
    if (refIds.length === 0) return map
    return withDb(dbPath, { readonly: true }, (db) => {
        if (!attributesTableExists(db)) return map
        return loadAttributes(db, refIds)
    })
}

/** Does this database carry migration 17's column? Readonly handles never run migrations, so a
 *  reader can meet a pre-issue-32 file; selecting a missing column there would throw, and the
 *  fail-open recall path would then silently drop every marker — durable included. */
export function verifyColumnExists(db: DbConnection): boolean {
    return (db.prepare('PRAGMA table_info(memory_attributes)').all() as Array<{ name: string }>)
        .some((column) => column.name === 'verify_cmd')
}

export function loadAttributes(db: DbConnection, refIds: string[]): Map<string, MemoryAttributes> {
    const map = new Map<string, MemoryAttributes>()
    if (refIds.length === 0 || !attributesTableExists(db)) return map
    const placeholders = refIds.map(() => '?').join(',')
    const verifySelect = verifyColumnExists(db) ? 'verify_cmd' : 'NULL AS verify_cmd'
    const rows = db.prepare(`
      SELECT ref_id, retention, sensitivity, superseded_by, note, ${verifySelect}
      FROM memory_attributes WHERE ref_id IN (${placeholders})
    `).all(...refIds) as Array<{
        ref_id: string; retention: string | null; sensitivity: string | null
        superseded_by: string | null; note: string | null; verify_cmd: string | null
    }>
    for (const row of rows) {
        map.set(row.ref_id, {
            ref_id: row.ref_id,
            retention: (row.retention as MemoryRetention | null) ?? null,
            sensitivity: (row.sensitivity as MemorySensitivity | null) ?? null,
            superseded_by: row.superseded_by,
            note: row.note,
            verify: row.verify_cmd
        })
    }
    return map
}

// ─── issue-32: state memories ────────────────────────────────────────────────
//
// A state memory ("X is merged", "the helper lives in Y") goes stale the moment someone else acts,
// so it carries the read-only command that re-checks it. Memoria stores and shows that command and
// never runs it — the agent reading it decides. Being stale-by-nature, a state memory must not also
// be durable: durable means "never fades, pinned in every brief", which is exactly how a snapshot
// ends up loaded into every session long after it stopped being true.

export const VERIFY_DURABLE_CONFLICT =
    '--verify marks a state memory, which goes stale, so it cannot be --durable. ' +
    'Split it into two notes: the lasting constraint with --durable, and the snapshot with --verify.'

/** Any character that can start a new line or drive a terminal: CR/LF, NEL, the Unicode line and
 *  paragraph separators, and the remaining C0/C1 controls. Tab is the one control a command may hold. */
const VERIFY_FORBIDDEN = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029]/

/** issue-43: every format character (category Cf). Bidi overrides and isolates reorder what a reader
 *  sees, and zero-width characters, the BOM and the soft hyphen are invisible, so the command shown in
 *  recall and the brief would differ from the one stored. Tested before trim(), which strips U+FEFF. */
const VERIFY_FORMAT_CHARS = /\p{Cf}/u

/** Index in `raw` of the first character `--verify` refuses, or undefined. Format characters are
 *  searched in `raw`; controls only in the trimmed command, so a trailing newline stays acceptable. */
function firstForbiddenIndex(raw: string, command: string): number | undefined {
    const format = VERIFY_FORMAT_CHARS.exec(raw)?.index
    const control = VERIFY_FORBIDDEN.exec(command)
    const controlInRaw = control ? control.index + raw.length - raw.trimStart().length : undefined
    if (format === undefined) return controlInRaw
    return controlInRaw === undefined ? format : Math.min(format, controlInRaw)
}

/** Validate a `--verify` value. undefined stays undefined (no marker requested). The command is
 *  rendered on one line of the brief, so a value that could break or forge a line is refused
 *  rather than mangled. */
export function normalizeVerifyCommand(raw: string | undefined): string | undefined {
    if (raw === undefined) return undefined
    const command = raw.trim()
    const forbidden = firstForbiddenIndex(raw, command)
    if (!command || forbidden !== undefined) {
        let message = '--verify must be a non-empty, single-line command without control or format characters'
        if (forbidden !== undefined) {
            // issue-43: format characters are invisible, so name the first offending one and where it is.
            const codePoint = raw.codePointAt(forbidden)!.toString(16).toUpperCase().padStart(4, '0')
            message += ` (found U+${codePoint} at character ${[...raw.slice(0, forbidden)].length + 1})`
        }
        throw new Error(message)
    }
    return command
}

/** Would applying `patch` leave any of `refIds` both durable and carrying a verify command?
 *  Checked against the stored row, so the conflict is caught whichever half arrives second. */
export function hasVerifyDurableConflict(dbPath: string, refIds: string[], patch: MemoryAttributePatch): boolean {
    if (patch.retention === undefined && patch.verify === undefined) return false
    const existing = getMemoryAttributes(dbPath, refIds)
    return refIds.some((refId) => {
        const stored = existing.get(refId)
        const retention = patch.retention ?? stored?.retention ?? null
        const verify = patch.verify ?? stored?.verify ?? null
        return retention === 'durable' && Boolean(verify)
    })
}

/** Does this ref actually name a memory (a session or an event)? Used to reject `--supersedes`
 *  pointing at nothing rather than silently recording a dangling marker. */
export function memoryRefExists(dbPath: string, refId: string): boolean {
    return withDb(dbPath, { readonly: true }, (db) => refExists(db, refId))
}

function refExists(db: DbConnection, refId: string): boolean {
    return Boolean(db.prepare('SELECT id FROM sessions WHERE id = ? LIMIT 1').get(refId))
        || Boolean(db.prepare('SELECT id FROM events WHERE id = ? LIMIT 1').get(refId))
}

/** Ref ids that must survive stale pruning because they are marked durable. */
export function loadDurableRefs(db: DbConnection, refIds: string[]): Set<string> {
    const durable = new Set<string>()
    for (const [refId, attributes] of loadAttributes(db, refIds)) {
        if (attributes.retention === 'durable') durable.add(refId)
    }
    return durable
}

/** issue-53: every superseded ref, for the recall routes to leave out BEFORE they cut to top-k. Dropped
 *  any later, a superseded memory has already spent a slot that no live one gets back. Same row-level
 *  rule as applyMemoryAttributes below, and the same fail-open: no table, or any error → empty set,
 *  with which every route runs exactly as it did before issue-53. */
export function loadSupersededRefs(dbPath: string): ReadonlySet<string> {
    try {
        return withDb(dbPath, { readonly: true }, (db) => {
            if (!attributesTableExists(db)) return new Set<string>()
            const rows = db.prepare(`
              SELECT ref_id FROM memory_attributes WHERE superseded_by IS NOT NULL AND superseded_by != ''
            `).all() as Array<{ ref_id: string }>
            return new Set(rows.map((row) => row.ref_id))
        })
    } catch {
        return new Set()
    }
}

/** Recall post-processing, applied at the same layer as applyUtilityWeighting so all four modes
 *  (keyword/tree/hybrid/vector) are covered by one implementation:
 *
 *    - superseded memories drop out unless the caller opts in (Q2). The routes already left them out
 *      (issue-53); this stays as the last word for one marked while the recall was running. Only the row's own
 *      superseded_by is consulted — no recursive resolution, so a cyclic chain cannot hang.
 *    - durable memories get their time-decay undone: score was computed as relevance × decay,
 *      so dividing by the same factor restores the decay-free ranking value (Q1). Utility
 *      down-weighting still applies afterwards, which is what keeps a mis-marked memory correctable.
 *
 *  Fail-open: no table, no rows, or any error → hits are returned untouched. */
export function applyMemoryAttributes(
    dbPath: string,
    hits: RecallHit[],
    options: { includeSuperseded?: boolean } = {}
): RecallHit[] {
    if (hits.length === 0) return hits
    try {
        return withDb(dbPath, { readonly: true }, (db) => {
            if (!attributesTableExists(db)) return hits
            const attributes = loadAttributes(db, [...new Set(hits.map((hit) => hit.id))])
            if (attributes.size === 0) return hits

            const kept = options.includeSuperseded
                ? hits
                : hits.filter((hit) => !attributes.get(hit.id)?.superseded_by)

            const adjusted = kept.map((hit) => {
                const attribute = attributes.get(hit.id)
                if (!attribute) return hit
                // Appended after the existing marker fields so a hit with no verify command keeps
                // the exact shape it had before issue-32.
                const markers = {
                    ...(attribute.superseded_by ? { superseded_by: attribute.superseded_by } : {}),
                    ...(attribute.verify ? { verify: attribute.verify } : {})
                }
                if (attribute.retention !== 'durable') {
                    return Object.keys(markers).length > 0 ? { ...hit, ...markers } : hit
                }
                const decay = computeDecayFactor(hit.timestamp)
                const score = decay > 0 ? hit.score / decay : hit.score
                return { ...hit, score, retention: 'durable' as const, ...markers }
            })

            // Restoring decay can reorder; keep ties on the original order for determinism.
            return adjusted
                .map((hit, index) => ({ hit, index }))
                .sort((a, b) => (b.hit.score - a.hit.score) || (a.index - b.index))
                .map((entry) => entry.hit)
        })
    } catch {
        return hits
    }
}
