// MemoriaCore – the central API class
// Provides: remember(), recall(), summarizeSession(), health()
// All methods return MemoriaResult<T> with structured evidence/confidence fields.

import fs from 'node:fs/promises'
import path from 'node:path'
import { existsSync } from './paths.js'
import {
    initDatabase,
    importSession,
    syncDailyNote,
    extractDecisions,
    extractSkills,
    queryStats,
    queryRecallTelemetry,
    queryRecallEffectiveness,
    queryGovernanceReview,
    logRecallTelemetry,
    recordRecallOutcome,
    runVerify,
    buildMemoryIndex,
    dropSessionFromIndex,
    recallTree,
    recallKeyword,
    projectHasMemories,
    applyUtilityWeighting,
    querySessionSummary,
    listSourceRecords,
    registerRepository,
    listRepositories,
    findRepository,
    relocateRepositoryInstance,
    removeRepository,
    getCurrentRefObservations,
    insertCommits,
    applyRefSnapshot,
    beginScanRun,
    completeScanRun,
    failScanRun,
    updateWorktreeScanState,
    insertGitEvents,
    listSummaries,
    getSummaryById,
    submitAgentSummary,
    dismissSummary,
    dismissPendingSummaries,
    isPromotable,
    promotionExists,
    promoteSummary,
    updatePromotedSummary,
    lookupGitSources,
    noteFingerprint,
    noteExists,
    discardNewNote,
    recordNoteProvenance,
    CLI_NOTE_SOURCE_TYPE,
    queryBrief,
    applyMemoryAttributes,
    loadSupersededRefs,
    upsertMemoryAttributes,
    memoryRefExists,
    memoryKeyOf,
    readReplacement,
    recordReplacement,
    undoReplacement,
    countReplaced,
    queryMemoryHistory,
    normalizeVerifyCommand,
    hasVerifyDurableConflict,
    VERIFY_DURABLE_CONFLICT,
    resolveProjectForPath,
    tryAcquireSyncLease,
    renewSyncLease,
    releaseSyncLease,
    peekSyncLease,
    type SyncLease,
    type SyncLeaseHolder,
    type BriefOptions,
    type MemoryAttributePatch
} from './db/index.js'
import { CJK_CHAR, collapseNoteHits, hybridUsedKeyword, notePairOf } from './utils.js'
import { queryMemoryPage, queryMemoryDetail, queryMemoryFacets } from './db/index.js'
import type { MemoryFilter, MemoryPage, MemoryDetail, MemoryFacets, MemoryKind, MemorySearch } from './types.js'
import { memorySearchSchema } from './db/memory-browser.js'
import { importSourceFile } from './source-import.js'
import { loadMemoriaConfig } from './config.js'
import { resolveRepositoryIdentity } from './git/identity.js'
import { getHostId } from './git/host.js'
import { measureScanLag } from './git/scan-lag.js'
import { scanSnapshot, listNewCommits, getCommitStats } from './git/scanner.js'
import { detectChanges } from './git/change-detector.js'
import { planCommitRanges, classifyTriviality } from './git/range-planner.js'
import { buildRangeContext } from './git/summary-context.js'
import { parseGitSummaryPayload, parseDismissTypes } from './git/summary-schema.js'
import {
    runSummaryPipeline,
    summarizeBranch,
    summarizeExplicitRange,
    summarizeMergeCommit,
    summarizeTag,
    RELEASE_TAG_PATTERN,
    dismissCoveredCommitRanges,
    contextBaseOf,
    type SummaryPipelineInput
} from './git/summary-pipeline.js'
import { recallVector, rrfFuse } from './recall-vector.js'
import { buildCompiledWiki } from './wiki-build.js'
import { fileQueryResult } from './wiki-query.js'
import { runWikiLint } from './wiki-lint.js'
import type {
    FiledQueryData,
    FileQueryInput,
    MemoriaPaths,
    ImportSourceInput,
    ImportedSourceData,
    SessionData,
    MemoriaResult,
    RecallFilter,
    RecallHit,
    SessionSummary,
    HealthStatus,
    StatsData,
    RecallTelemetryData,
    RecallEffectivenessData,
    GovernanceReviewData,
    GovernanceReviewOptions,
    RecallOutcomeInput,
    RememberNoteInput,
    RememberNoteData,
    MemoryHistoryData,
    BriefData,
    WikiBuildResult,
    WikiLintOptions,
    WikiLintResult,
    RepoAddInput,
    RepoRegistrationData,
    RepoListItem,
    RepoStatusData,
    RepoRemoveOptions,
    RepoRemoveData,
    RepoSyncOptions,
    RepoSyncData,
    RepoSummarizeOptions,
    RepoSummarizeData,
    PendingSummariesData,
    DismissPendingData,
    PendingSummariesOptions,
    PendingSummaryRequest,
    GitSummaryRecord,
    SubmitSummaryData,
    SummaryPromotion,
    ConfidenceBasis
} from './types.js'

// Payload a producer hands back to withResult; the wrapper stamps source/timestamp/latency
// and folds `extra` (e.g. route_mode, fallback_used, reasoning_path) into the success meta.
type ResultPayload<T> = {
    data: T
    evidence: string[]
    // null = this operation cannot judge quality at all (issue-9); see MemoriaResult.confidence.
    confidence: number | null
    extra?: Record<string, unknown>
}

// First `repo sync` after registration only ingests recent history unless told otherwise —
// registering a huge repo must not trigger a full-history walk (spec §28).
const DEFAULT_FIRST_SCAN_COMMITS = 200

// How many pending summaries one `--pending` call returns (issue-2 Phase 1). Each one rebuilds its
// own context, so this is the multiplier on response size — callers can lower it per call.
const DEFAULT_PENDING_SUMMARY_LIMIT = 20

// Per-repository sync serialization (issue-1 Phase 6): the scan's read-compare-write against the
// previous state is not atomic, so concurrent syncs of the SAME repository queue behind each other.
// Two layers: this in-process promise chain (HTTP requests in one server), then a lease row in the
// shared DB for syncs from separate processes — one CLI per worktree (issue-33; without it two
// processes each recorded every event). See withCrossProcessSyncLease.
const repoSyncLocks = new Map<string, Promise<void>>()

const DEFAULT_SYNC_LEASE_TTL_MS = 60_000
const SYNC_LEASE_POLL_MS = 200
const DEFAULT_SYNC_WAIT_MS = 120_000
// setInterval's ceiling: Node replaces a longer delay with 1 ms, which would renew every tick.
const MAX_TIMER_MS = 2 ** 31 - 1

/** Only the fields that have something to say, so a result reads as it did before issue-54 otherwise. */
function standingFields(
    standing: ReturnType<typeof recordReplacement>
): Pick<RememberNoteData, 'revived' | 'supersededBy' | 'stillLive'> {
    return {
        ...(standing.revived ? { revived: true } : {}),
        ...(standing.supersededBy ? { supersededBy: standing.supersededBy } : {}),
        ...(standing.stillLive.length > 0 ? { stillLive: standing.stillLive } : {})
    }
}

// A positive number of milliseconds from the environment, else the default.
function envMs(name: string, fallback: number): number {
    const fromEnv = Number(process.env[name])
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : fallback
}

function syncBusyError(repositoryName: string, holder: SyncLeaseHolder): Error {
    return new Error(`repository_sync_busy: another process has been syncing ${repositoryName} since ` +
        `${holder.acquiredAt} (pid ${holder.pid ?? '?'} on ${holder.host ?? '?'}); retry after it finishes`)
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Runs fn holding the repository's cross-process sync lease. A dry run only waits for the lease
 *  to be free and never takes it: taking it is a write, and a dry run writes nothing (§19.4). */
async function withCrossProcessSyncLease<T>(
    dbPath: string,
    repository: { id: string; name: string },
    dryRun: boolean,
    fn: () => Promise<T>
): Promise<T> {
    const deadline = Date.now() + envMs('MEMORIA_REPO_SYNC_WAIT_MS', DEFAULT_SYNC_WAIT_MS)
    if (dryRun) {
        for (;;) {
            const holder = peekSyncLease(dbPath, repository.id)
            if (!holder) return fn()
            if (Date.now() >= deadline) throw syncBusyError(repository.name, holder)
            await sleep(SYNC_LEASE_POLL_MS)
        }
    }

    // MEMORIA_REPO_SYNC_LEASE_TTL_MS is a test hook, deliberately undocumented: it lets
    // scripts/test-repo-edge.sh prove renewal keeps a sync that outlives the TTL from being taken
    // over, without a 60-second test. The lease is renewed four times per TTL.
    const ttlMs = envMs('MEMORIA_REPO_SYNC_LEASE_TTL_MS', DEFAULT_SYNC_LEASE_TTL_MS)
    let lease: SyncLease
    for (;;) {
        const attempt = tryAcquireSyncLease(dbPath, repository.id, ttlMs)
        if ('lease' in attempt) { lease = attempt.lease; break }
        if (Date.now() >= deadline) throw syncBusyError(repository.name, attempt.holder)
        await sleep(SYNC_LEASE_POLL_MS)
    }
    const heartbeat = setInterval(() => {
        // A failed renewal must not abort the sync: the worst case is the lease expiring, which
        // is exactly the pre-issue-33 behaviour, not something worse.
        try {
            if (!renewSyncLease(dbPath, lease, ttlMs)) {
                console.warn(`[memoria] sync lease for ${repository.name} was taken over after it expired`)
            }
        } catch (error) {
            console.warn(`[memoria] could not renew sync lease for ${repository.name}: ${(error as Error).message}`)
        }
    }, Math.min(ttlMs / 4, MAX_TIMER_MS))
    heartbeat.unref()
    try {
        return await fn()
    } finally {
        clearInterval(heartbeat)
        // A failed release must not turn a finished sync into an error: the lease then expires
        // after one TTL, which only delays the next sync.
        try {
            releaseSyncLease(dbPath, lease)
        } catch (error) {
            console.warn(`[memoria] could not release sync lease for ${repository.name}: ${(error as Error).message}`)
        }
    }
}

async function withRepoSyncLock<T>(repositoryId: string, fn: () => Promise<T>): Promise<T> {
    const previous = repoSyncLocks.get(repositoryId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const chained = previous.then(() => gate)
    repoSyncLocks.set(repositoryId, chained)
    await previous
    try {
        return await fn()
    } finally {
        release()
        // Only clear the entry if no later caller queued behind us.
        if (repoSyncLocks.get(repositoryId) === chained) repoSyncLocks.delete(repositoryId)
    }
}

// Wraps a producer in the MemoriaResult envelope: success meta on return, error meta on throw.
// `elapsed()` exposes the same clock the final latency_ms uses, for producers that log latency
// mid-flight (e.g. recall telemetry). Throwing produces the ok:false envelope with this source.
async function withResult<T>(
    source: string,
    producer: (ctx: { elapsed: () => number }) => Promise<ResultPayload<T>>
): Promise<MemoriaResult<T>> {
    const start = Date.now()
    try {
        const payload = await producer({ elapsed: () => Date.now() - start })
        return {
            ok: true,
            data: payload.data,
            meta: {
                source,
                evidence: payload.evidence,
                confidence: payload.confidence,
                ...(payload.extra ?? {}),
                timestamp: new Date().toISOString(),
                latency_ms: Date.now() - start
            }
        }
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            meta: {
                source,
                evidence: [],
                confidence: 0,
                timestamp: new Date().toISOString(),
                latency_ms: Date.now() - start
            }
        }
    }
}

export class MemoriaCore {
    readonly paths: MemoriaPaths

    constructor(paths: MemoriaPaths) {
        this.paths = paths
    }

    async listMemories(filter: MemoryFilter = {}): Promise<MemoriaResult<MemoryPage>> {
        return withResult('sqlite', async () => {
            const data = queryMemoryPage(this.paths.dbPath, filter)
            return { data, evidence: data.items.map(i => i.id), confidence: 1 }
        })
    }

    async getMemory(ref: string, kind?: MemoryKind): Promise<MemoriaResult<MemoryDetail>> {
        return withResult('sqlite', async () => {
            const data = queryMemoryDetail(this.paths.dbPath, ref, kind)
            return { data, evidence: [data.id], confidence: 1 }
        })
    }

    async memoryFacets(): Promise<MemoriaResult<MemoryFacets>> {
        return withResult('sqlite', async () => ({ data: queryMemoryFacets(this.paths.dbPath), evidence: [], confidence: 1 }))
    }

    async searchMemories(filter: MemorySearch): Promise<MemoriaResult<RecallHit[]>> {
        return withResult('sqlite', async () => {
            const input = memorySearchSchema.parse(filter)
            const facets = queryMemoryFacets(this.paths.dbPath)
            // Scope before top-k: project-heavy corpora cannot starve environment candidates.
            const projects: Array<string | undefined> = input.environment ? facets.environment_projects : [input.project]
            const results: MemoriaResult<RecallHit[]>[] = []
            for (const project of projects) {
                const result = await this.recall({ query: input.query, project, mode: input.mode, top_k: 50, include_superseded: input.include_superseded }, { initialize: false })
                if (!result.ok) throw new Error(result.error || 'Search failed')
                results.push(result)
            }
            const hits = [...new Map(results.flatMap(r => r.data ?? []).map(h => [`${h.type}:${h.id}`, h])).values()]
                .sort((a, b) => b.score - a.score).slice(0, 50)
            const modes = [...new Set(results.map(r => String(r.meta.route_mode ?? 'keyword')))]
            return { data: hits, evidence: hits.map(h => h.id), confidence: hits.length ? (hits[0].relevance ?? null) : 0,
                extra: { confidence_basis: hits.length ? (hits[0].relevance === undefined ? 'unavailable' : 'lexical_coverage') : 'no_hits',
                    route_mode: modes.join(',') || 'no_hits', fallback_used: results.some(r => r.meta.fallback_used === true) } }
        })
    }

    // ─── Init ────────────────────────────────────────────────────────────────

    async init(): Promise<void> {
        const dirs = [
            this.paths.memoryDir,
            this.paths.sessionsPath,
            path.join(this.paths.memoryDir, 'sources'),
            path.join(this.paths.memoryDir, 'checkpoints'),
            path.join(this.paths.memoryDir, 'exports'),
            this.paths.knowledgeDir,
            path.join(this.paths.knowledgeDir, 'Daily'),
            path.join(this.paths.knowledgeDir, 'Sources'),
            path.join(this.paths.knowledgeDir, 'Skills'),
            path.join(this.paths.knowledgeDir, 'Decisions'),
            this.paths.configPath
        ]
        await Promise.all(dirs.map((d) => fs.mkdir(d, { recursive: true })))
        initDatabase(this.paths.dbPath)
    }

    async addSource(input: ImportSourceInput): Promise<MemoriaResult<ImportedSourceData>> {
        return withResult('markdown', async () => {
            await this.init()
            const data = await importSourceFile(this.paths, input)
            await buildCompiledWiki(this.paths)
            return { data, evidence: [data.source.id, data.page.id], confidence: 1 }
        })
    }

    async buildWiki(): Promise<MemoriaResult<WikiBuildResult>> {
        return withResult('markdown', async () => {
            await this.init()
            const data = await buildCompiledWiki(this.paths)
            return { data, evidence: Object.values(data.specialPages), confidence: 1 }
        })
    }

    async listSources(options?: { type?: string; scope?: string; limit?: number }): Promise<MemoriaResult<ReturnType<typeof listSourceRecords>>> {
        return withResult('sqlite', async () => {
            if (!existsSync(this.paths.dbPath)) {
                return { data: [], evidence: [], confidence: 1 }
            }
            initDatabase(this.paths.dbPath)
            const data = listSourceRecords(this.paths.dbPath, options)
            return { data, evidence: data.map((item) => item.id), confidence: 1 }
        })
    }

    async fileQuery(input: FileQueryInput): Promise<MemoriaResult<FiledQueryData>> {
        return withResult('markdown', async () => {
            await this.init()
            const recallResult = await this.recall({
                query: input.query,
                scope: input.scope,
                top_k: input.top_k,
                time_window: input.time_window,
                mode: input.mode
            })
            if (!recallResult.ok) {
                throw new Error(recallResult.error)
            }
            const hits = recallResult.data ?? []
            if (hits.length === 0) {
                throw new Error('No recall hits found for file-query')
            }
            const data = await fileQueryResult(this.paths, input, hits)
            await buildCompiledWiki(this.paths)
            return {
                data,
                evidence: [data.artifact.id, data.page.id, ...hits.map((hit) => hit.id)],
                confidence: hits[0]?.score ?? 0
            }
        })
    }

    async wikiLint(options?: WikiLintOptions): Promise<MemoriaResult<WikiLintResult>> {
        return withResult('sqlite', async () => {
            await this.init()
            const data = runWikiLint(this.paths, options)
            return { data, evidence: data.findings.map((finding) => finding.id), confidence: 1 }
        })
    }

    // ─── remember() ──────────────────────────────────────────────────────────

    async remember(data: SessionData): Promise<MemoriaResult<{ sessionId: string }>> {
        return withResult('sqlite', async () => {
            await this.init()
            const sessionId = importSession(this.paths.dbPath, data)
            await syncDailyNote(this.paths.memoriaHome, this.paths.dbPath, sessionId)
            await extractDecisions(this.paths.memoriaHome, this.paths.dbPath, sessionId)
            await extractSkills(this.paths.memoriaHome, this.paths.dbPath, sessionId)

            // Auto-build tree index by default after successful sync.
            // Disable with MEMORIA_INDEX_AUTOBUILD=0.
            if (process.env.MEMORIA_INDEX_AUTOBUILD !== '0') {
                try {
                    buildMemoryIndex(this.paths.dbPath, { sessionId, project: data.project, scope: data.scope })
                } catch {
                    // Keep remember() fail-open for indexing errors.
                }
            }

            try {
                await buildCompiledWiki(this.paths)
            } catch {
                // Keep remember() fail-open for wiki build errors.
            }

            return { data: { sessionId }, evidence: [sessionId], confidence: 1.0 }
        })
    }

    // ─── rememberNote() — single atomic note (docs/issues/issue-4 Phase 1) ────
    //
    // Builds the SessionData a note maps to and hands it to remember(), so daily-note sync,
    // decision/skill extraction, index rebuild and wiki build all run exactly as they do for an
    // imported session. Deterministic ids (Q2) make a re-run collapse onto the same rows.

    async rememberNote(input: RememberNoteInput): Promise<MemoriaResult<RememberNoteData>> {
        return withResult('sqlite', async () => {
            const text = input.text.trim()
            if (!text) throw new Error('note text is empty')
            const type = input.type ?? 'decision'
            // issue-32: refuse an invalid or durable state memory before anything is written.
            const verify = normalizeVerifyCommand(input.verify)
            if (verify !== undefined && input.retention === 'durable') throw new Error(VERIFY_DURABLE_CONFLICT)

            const noteId = noteFingerprint({ text, type, project: input.project, scope: input.scope })
            const sessionId = `note-${noteId}`
            const eventId = `noteev-${noteId}`

            await this.init()

            // issue-5: validate `--supersedes` BEFORE writing anything — a marker pointing at nothing
            // is worse than a rejected command. An atomic note occupies two refs (its session and its
            // event), so superseding one of them supersedes both; otherwise the note's other half
            // would keep surfacing after it was replaced.
            const supersedeTargets: string[] = []
            if (input.supersedes) {
                const target = input.supersedes.trim()
                // issue-54: re-running a note against its own id marked it replaced by itself, and it
                // left recall for good.
                if (memoryKeyOf(target) === sessionId) throw new Error(`--supersedes target is this memory itself: ${target}`)
                if (!memoryRefExists(this.paths.dbPath, target)) {
                    throw new Error(`--supersedes target not found: ${target}`)
                }
                supersedeTargets.push(target)
                for (const pair of notePairOf(target)) {
                    if (memoryRefExists(this.paths.dbPath, pair)) supersedeTargets.push(pair)
                }
            }

            // Idempotent re-run: an identical note already exists, so skip the write entirely.
            // Rewriting is not merely wasteful — importSession uses INSERT OR REPLACE, whose implicit
            // DELETE does not fire the recall_fts delete trigger, so a rewrite leaves a duplicate FTS
            // row and the note comes back twice from recall. (That trigger gap predates this command
            // and also affects re-running `sync` on the same session; tracked separately.)
            // issue-32: an identical re-run is the marking path, so it must also refuse to make an
            // existing durable note a state memory (or an existing state memory durable).
            if (hasVerifyDurableConflict(this.paths.dbPath, [sessionId, eventId], { retention: input.retention, verify })) {
                throw new Error(VERIFY_DURABLE_CONFLICT)
            }

            if (noteExists(this.paths.dbPath, sessionId)) {
                // The write is skipped, but markers still apply — re-running an identical note with
                // `--durable` / `--sensitivity` / `--supersedes` is how an EXISTING memory gets
                // marked, so this doubles as the marking entry point (issue-5, no extra command).
                const standing = this.applyNoteAttributes({ ...input, verify }, sessionId, eventId, supersedeTargets)
                const existing: RememberNoteData = {
                    noteId, sessionId, eventId, type, created: false,
                    ...(supersedeTargets.length > 0 ? { superseded: supersedeTargets } : {}),
                    ...standing
                }
                return { data: existing, evidence: [sessionId, eventId], confidence: 1.0 }
            }

            const content = type === 'decision'
                ? { decision: text, rationale: input.rationale ?? '', impact_level: 'medium' }
                : { skill_name: text, category: input.category ?? 'general', success_rate: 0, pattern: input.rationale ?? '' }

            const result = await this.remember({
                id: sessionId,
                project: input.project,
                scope: input.scope,
                summary: text,
                events: [{
                    id: eventId,
                    type: type === 'decision' ? 'DecisionMade' : 'SkillLearned',
                    content,
                    metadata: { source: CLI_NOTE_SOURCE_TYPE, note_id: noteId }
                }]
            })
            if (!result.ok) {
                // issue-31: noteExists() was false above, so this session is ours alone to undo.
                // The write failure is the cause; a failed undo must not replace it in the message.
                const cause = result.error ?? 'remember failed'
                try {
                    discardNewNote(this.paths.dbPath, sessionId)
                } catch (undoError) {
                    throw new Error(`${cause} (and undoing the partial note ${sessionId} failed: ` +
                        `${undoError instanceof Error ? undoError.message : String(undoError)})`)
                }
                throw new Error(cause)
            }

            recordNoteProvenance(this.paths.dbPath, [sessionId, eventId], noteId)

            const standing = this.applyNoteAttributes({ ...input, verify }, sessionId, eventId, supersedeTargets)

            const created: RememberNoteData = {
                noteId, sessionId, eventId, type, created: true,
                ...(supersedeTargets.length > 0 ? { superseded: supersedeTargets } : {}),
                ...standing
            }
            return { data: created, evidence: [sessionId, eventId], confidence: 1.0 }
        })
    }

    /** issue-5 markers for a note. Both of its refs carry them, so a marker holds whichever ref a
     *  later recall surfaces. Writes nothing when no marker was requested. Returns where that leaves
     *  the note itself (issue-54): live again, or hidden behind the memory that replaced it — also for
     *  a new note, whose text may be one that was replaced and then pruned. */
    private applyNoteAttributes(
        input: RememberNoteInput,
        sessionId: string,
        eventId: string,
        supersedeTargets: string[]
    ): Pick<RememberNoteData, 'revived' | 'supersededBy' | 'stillLive'> {
        if (input.retention || input.sensitivity || input.verify) {
            for (const ref of [sessionId, eventId]) {
                upsertMemoryAttributes(this.paths.dbPath, ref, {
                    retention: input.retention,
                    sensitivity: input.sensitivity,
                    verify: input.verify
                })
            }
        }
        return standingFields(supersedeTargets.length > 0
            ? recordReplacement(this.paths.dbPath, supersedeTargets, sessionId, input.supersedeNote)
            : { revived: false, supersededBy: readReplacement(this.paths.dbPath, sessionId), stillLive: [] })
    }

    /** Which registered repository is `cwd` inside (docs/issues/issue-17)? null when none — the
     *  caller must say so rather than defaulting to some repo. */
    async resolveProjectForCwd(cwd: string): Promise<{ project: string; root: string } | null> {
        await this.init()
        const hostId = await getHostId(this.paths.memoryDir)
        return resolveProjectForPath(this.paths.dbPath, hostId, cwd)
    }

    // ─── markMemory() — mark an EXISTING memory (docs/issues/issue-17) ───────
    //
    // issue-5 made `remember` the only way to mark: re-running a note with identical text applies
    // markers without rewriting, because a note id is a content fingerprint of that text. That
    // mechanism cannot reach a git-promoted decision — its id is `gitdec-<summary>-<n>`, which no
    // note text produces — so the memories most worth pinning were exactly the ones no CLI could
    // mark. `upsertMemoryAttributes` was already ref-agnostic; this is the missing surface, not
    // new capability, and it adds no schema.
    //
    // The ref is verified before writing for the same reason `--supersedes` verifies it: a marker
    // on a ref that names nothing is a silent no-op that still reads as success.

    // issue-54: a mark can also record that another existing memory replaced this one — the same thing
    // `remember --supersedes` records, without retyping a note word for word — and can lift that marker.

    async markMemory(
        refId: string,
        patch: MemoryAttributePatch,
        options: { clearSuperseded?: boolean } = {}
    ): Promise<MemoriaResult<{
        refId: string
        applied: MemoryAttributePatch
        clearedFrom?: string   // issue-54: what had replaced this memory
        revived?: true         // issue-54: the replacement had been replaced by this memory, and is live again
        supersededBy?: string  // issue-54: the replacement is itself hidden, replaced by this memory
        stillLive?: string[]   // issue-54: had replaced the marked memory before, and stay live beside the replacement
    }>> {
        return withResult('sqlite', async () => {
            await this.init()
            const target = refId.trim()
            if (!target) throw new Error('ref id is required')
            if (Object.keys(patch).length === 0 && !options.clearSuperseded) {
                throw new Error('nothing to mark: pass at least one of --durable / --episodic / --sensitivity / --superseded-by / --clear-superseded')
            }
            if (patch.superseded_by !== undefined && options.clearSuperseded) {
                throw new Error('--superseded-by and --clear-superseded are mutually exclusive')
            }
            if (!memoryRefExists(this.paths.dbPath, target)) {
                throw new Error(`memory not found: ${target}`)
            }
            const { superseded_by, note, ...markers } = patch
            const replacement = superseded_by?.trim()
            if (replacement !== undefined) {
                if (!memoryRefExists(this.paths.dbPath, replacement)) {
                    throw new Error(`--superseded-by target not found: ${replacement}`)
                }
                if (memoryKeyOf(replacement) === memoryKeyOf(target)) {
                    throw new Error(`--superseded-by target is this memory itself: ${replacement}`)
                }
            }
            // A CLI note occupies two refs and `remember --durable` marks both, so marking only the
            // one that was named would leave the halves disagreeing — recall's decay exemption is
            // looked up per `hit.id`, so the unmarked half would silently keep decaying (issue-17
            // U-4). Refs with no counterpart (a git-promoted `gitdec-*`) get exactly one row: the
            // pair is written only when it actually names an existing memory.
            const refs = [target, ...notePairOf(target).filter((pair) => memoryRefExists(this.paths.dbPath, pair))]
            // issue-32: a state memory (one carrying a verify command) cannot be pinned as durable.
            if (hasVerifyDurableConflict(this.paths.dbPath, refs, patch)) throw new Error(VERIFY_DURABLE_CONFLICT)

            let clearedFrom: string | null = null
            if (options.clearSuperseded) {
                clearedFrom = undoReplacement(this.paths.dbPath, target)
                if (clearedFrom === null) throw new Error(`memory is not superseded: ${target}`)
            }
            const rest: MemoryAttributePatch = replacement === undefined && note !== undefined ? { ...markers, note } : markers
            for (const ref of refs) upsertMemoryAttributes(this.paths.dbPath, ref, rest)
            const standing = replacement === undefined ? null
                : recordReplacement(this.paths.dbPath, refs, replacement, note)
            const data = {
                refId: target,
                applied: patch,
                ...(clearedFrom ? { clearedFrom } : {}),
                ...(standing ? standingFields(standing) : {})
            }
            return { data, evidence: refs, confidence: 1 }
        })
    }

    // ─── memoryHistory() — what a memory replaced (docs/issues/issue-54) ─────

    async memoryHistory(refId: string): Promise<MemoriaResult<MemoryHistoryData>> {
        return withResult('sqlite', async () => {
            const target = refId.trim()
            // Read-only, so an empty data root stays empty.
            if (!existsSync(this.paths.dbPath) || !memoryRefExists(this.paths.dbPath, target)) {
                throw new Error(`memory not found: ${target}`)
            }
            const data = queryMemoryHistory(this.paths.dbPath, target)
            return { data, evidence: data.entries.map((entry) => entry.id), confidence: 1 }
        })
    }

    // ─── brief() — derived context view (docs/issues/issue-4 Phase 2) ────────
    //
    // Read-only aggregate over decisions / UFL utility / repository state. The CLI writes it to
    // knowledge/BRIEF.md so CLAUDE.md can `@`-import it — context injection without hooks.

    async brief(options?: BriefOptions, runtime: { initialize?: boolean } = {}): Promise<MemoriaResult<BriefData>> {
        return withResult('sqlite', async () => {
            if (runtime.initialize !== false) await this.init()
            const data = queryBrief(this.paths.dbPath, options ?? {})
            await this.attachScanLag(data)
            const evidence = [
                ...data.decisions.map((decision) => decision.id),
                ...data.high_utility.map((memory) => memory.ref_id)
            ]
            return { data, evidence, confidence: 1 }
        })
    }

    // Measured here rather than in queryBrief, which is a pure read of the database. The brief is
    // complete without this, so a git failure leaves the counts unknown instead of failing it.
    private async attachScanLag(data: BriefData): Promise<void> {
        if (data.repositories.length === 0) return
        try {
            const lags = await measureScanLag(this.paths.dbPath, this.paths.memoryDir)
            const byName = new Map(lags.map((lag) => [lag.repository, lag]))
            for (const repo of data.repositories) {
                const lag = byName.get(repo.repository)
                repo.unscanned_commits = lag?.unscanned_commits ?? null
                repo.unscanned_tags = lag?.unscanned_tags ?? null
            }
        } catch { /* stays null */ }
    }

    // ─── recall() ────────────────────────────────────────────────────────────

    async recall(filter: RecallFilter, runtime: { initialize?: boolean } = {}): Promise<MemoriaResult<RecallHit[]>> {
        return withResult('sqlite', async ({ elapsed }) => {
            if (!existsSync(this.paths.dbPath)) {
                return { data: [], evidence: [], confidence: 0 }
            }
            if (runtime.initialize !== false) initDatabase(this.paths.dbPath)

            if (shouldSkipAdaptiveRecall(filter)) {
                try {
                    logRecallTelemetry(this.paths.dbPath, {
                        routeMode: 'skipped',
                        fallbackUsed: false,
                        hitCount: 0,
                        latencyMs: elapsed(),
                        query: filter.query,
                        topConfidence: 0,
                        hits: []
                    })
                } catch {
                    // Keep recall fail-open when telemetry logging fails.
                }

                return {
                    data: [],
                    evidence: [],
                    confidence: 0,
                    extra: { route_mode: 'skipped', fallback_used: false }
                }
            }

            const topK = filter.top_k ?? 5
            const mode = filter.mode ?? 'keyword'
            let afterDate: Date | undefined
            if (filter.time_window) {
                // Parse ISO duration P<n>D (days only, extend as needed)
                const match = /^P(\d+)D$/.exec(filter.time_window)
                if (match) {
                    const days = Number(match[1])
                    afterDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
                }
            }

            // issue-53: read once and handed to every route, so each cuts to top-k among the memories
            // the caller can actually receive. Asking for superseded ones excludes nothing.
            const excludeRefs = filter.include_superseded ? new Set<string>() : loadSupersededRefs(this.paths.dbPath)

            // Opt-in semantic route (LIBSQL_URL-gated, fail-open). Awaited before ranking; the
            // keyword floor is authoritative whenever this degrades. It runs once per recall: a
            // refill pass (issue-34, below) deepens into its `candidates` rather than re-embedding.
            const vectorOutcome = mode === 'vector'
                ? await recallVector(this.paths.dbPath, filter.query, filter.project, filter.scope, topK, afterDate, excludeRefs)
                : null

            type RawRecallRow = {
                type: string
                id: string
                session_id: string
                timestamp: string
                project: string
                snippet: string
                score?: number
                relevance?: number
                node_id?: string
                reasoning_path?: string[]
            }
            type RouteResult = {
                rows: RawRecallRow[]
                routeMode: string
                fallbackUsed: boolean
                /** hybrid only: its label is decided after ranking, from what is returned. */
                treeKeys?: string[]
                /** vector mode with the helper ok: the semantic rows this pass fused (issue-35). */
                vectorRows?: RawRecallRow[]
            }
            const rowKey = (r: { id: string; session_id: string }): string => `${r.id}:${r.session_id}`

            // One pass over the routes with a candidate window of `limit` rows.
            const runRoutes = (limit: number): RouteResult => {
                // Vector mode never touches the tree route: it is lexical floor + semantic index
                // (RFC-semantic-recall §3). All other modes keep their exact pre-vector code paths.
                const treeRaw = (mode !== 'keyword' && mode !== 'vector'
                    ? recallTree(this.paths.dbPath, filter.query, filter.project, filter.scope, limit, excludeRefs)
                    : []) as RawRecallRow[]
                const keywordRaw = (mode === 'tree'
                    ? []
                    : recallKeyword(this.paths.dbPath, filter.query, filter.project, filter.scope, limit, afterDate, excludeRefs)) as RawRecallRow[]

                if (mode === 'tree') return { rows: treeRaw, routeMode: 'tree', fallbackUsed: false }
                if (mode === 'keyword') return { rows: keywordRaw, routeMode: 'keyword', fallbackUsed: false }

                if (mode === 'vector') {
                    // Degradation matrix (RFC-semantic-recall §6): every non-ok status serves the
                    // lexical floor; ok+hits fuses by rank (RRF) so scales never mix.
                    const v = vectorOutcome!
                    if (v.status !== 'ok') {
                        return { rows: keywordRaw, routeMode: v.status === 'timeout' ? 'vector_timeout' : 'vector_unavailable', fallbackUsed: true }
                    }
                    if (v.rows.length === 0) return { rows: keywordRaw, routeMode: 'keyword', fallbackUsed: false, vectorRows: [] }
                    // At limit = topK this is exactly `v.rows`.
                    const vectorRows = v.candidates.slice(0, Math.max(1, limit)) as RawRecallRow[]
                    return {
                        rows: rrfFuse<RawRecallRow>([keywordRaw, vectorRows], limit),
                        routeMode: keywordRaw.length > 0 ? 'hybrid_vector' : 'vector',
                        fallbackUsed: false,
                        vectorRows
                    }
                }

                // hybrid mode: BOTH routes have already run — see the unconditional `treeRaw` /
                // `keywordRaw` above — and both always merge here, tree first so it wins on ties.
                // There is no "if needed": `fallbackUsed` is decided after the fact, from whether
                // anything keyword-only reached the caller, and does not gate the query.
                // (This comment used to say "merge keyword fallback if needed", which described an
                // intent the code does not implement; a hybrid caller that degrades the keyword half
                // is losing that half's contribution right now, not hypothetically.)
                const merged = [...treeRaw, ...keywordRaw].filter((item, index, arr) =>
                    arr.findIndex((x) => x.id === item.id && x.session_id === item.session_id) === index
                )
                return { rows: merged.slice(0, limit), routeMode: 'hybrid', fallbackUsed: false, treeKeys: treeRaw.map(rowKey) }
            }

            const toHits = (rows: RawRecallRow[]): RecallHit[] => rows.map((r) => ({
                type: r.type as RecallHit['type'],
                id: r.id,
                session_id: r.session_id,
                timestamp: r.timestamp,
                project: r.project,
                snippet: r.snippet,
                // score = relevance × time-decay (ranking); relevance is the decay-free match quality
                score: Number.isFinite(r.score) ? Number(r.score) : 0,
                relevance: Number.isFinite(r.relevance) ? Number(r.relevance) : undefined,
                node_id: typeof r.node_id === 'string' ? r.node_id : undefined,
                reasoning_path: Array.isArray(r.reasoning_path) ? r.reasoning_path : undefined
            }))

            const rank = (rows: RawRecallRow[]): RecallHit[] => {
                // issue-5: drop superseded memories and undo time-decay for durable ones. Runs FIRST so
                // that utility weighting below stays the final arbiter — a mis-marked durable memory can
                // still be pushed down by poor observed utility. Byte-identical when nothing is marked.
                const attributed: RecallHit[] = applyMemoryAttributes(this.paths.dbPath, toHits(rows), {
                    includeSuperseded: filter.include_superseded
                })

                // UFL Phase 3: re-rank by accrued per-memory utility (byte-identical when no observations
                // exist). Runs before telemetry so recall_id's top_confidence reflects the surfaced order.
                return applyUtilityWeighting(this.paths.dbPath, attributed)
            }

            // issue-34: one slot per note. A note's session and event rows share a fingerprint, so
            // the lower-ranked of the two (after utility weighting) gives up its slot. When that frees
            // slots and the routes filled their window — there may be more to find — run once more
            // at twice the depth: k distinct notes occupy at most 2k rows. When nothing collapses,
            // this is the pre-issue-34 pipeline row for row, label included.
            let route = runRoutes(topK)
            let ranked = rank(route.rows)
            let distinct = collapseNoteHits(ranked)
            if (distinct.length < ranked.length && distinct.length < topK && route.rows.length >= topK) {
                route = runRoutes(topK * 2)
                ranked = rank(route.rows)
                distinct = collapseNoteHits(ranked)
            }
            const weighted: RecallHit[] = distinct.slice(0, topK)

            let routeMode = route.routeMode
            let fallbackUsed = route.fallbackUsed
            if (route.treeKeys) {
                // Decide the hybrid label from what is RETURNED, not from what was merged.
                //
                // `usedKeyword` used to be computed on the pre-slice set, so a keyword-only row that
                // existed in `merged` but was cut by `slice(0, topK)` still flipped the label. When
                // tree fills topK on its own, that means the answer is 100% tree while the route
                // reads `hybrid_fallback` — a label describing work that never reached the caller.
                //
                // It matters because `routeUtility` groups observed utility BY route: mislabelled
                // rows move tree's good results into the fallback bucket and make it look more useful
                // than it is, which is the one question that metric exists to answer. v1.28.1 made
                // this fire often rather than rarely — widening the LIKE fallback gave the keyword
                // half far more to find, most of it then discarded by the slice.
                //
                // issue-34 applies the same rule to the rows a collapsed note pair or the refill
                // window's final cut leaves behind: they never reach the caller either. Superseded
                // rows are not among the routes' rows at all (issue-53).
                const returned = new Set(weighted.map(rowKey))
                const dropped = new Set(ranked.map(rowKey).filter((key) => !returned.has(key)))
                const usedKeyword = hybridUsedKeyword(route.treeKeys, route.rows.map(rowKey).filter((key) => !dropped.has(key)))
                fallbackUsed = route.treeKeys.length === 0 || usedKeyword
                routeMode = fallbackUsed ? 'hybrid_fallback' : 'hybrid_tree'
            }

            // Git provenance (issue-1 §21): hits promoted from git summaries carry their source
            // (repository/branch/tag + base/head SHA). Fail-open — enrichment never blocks recall.
            let hits: RecallHit[] = weighted
            try {
                const gitSources = lookupGitSources(this.paths.dbPath, weighted.map((h) => h.id))
                if (gitSources.size > 0) {
                    hits = weighted.map((h) => {
                        const source = gitSources.get(h.id)
                        return source ? { ...h, source } : h
                    })
                }
            } catch { /* provenance is optional metadata */ }

            // issue-54: a hit that replaced other memories says how many, so a reader knows there is a
            // past to look up. Attached to what is already chosen: it moves no hit and drops none.
            try {
                const counts = countReplaced(this.paths.dbPath, hits.map((h) => h.id))
                if (counts.size > 0) {
                    hits = hits.map((h) => {
                        const count = counts.get(h.id)
                        return count === undefined ? h : { ...h, supersedes_count: count }
                    })
                }
            } catch { /* optional metadata */ }

            // Confidence reflects decay-free match quality, not recency — and only the LEXICAL
            // routes can measure it. A hit the semantic index alone found carries no `relevance`
            // (issue-9), because token coverage would score ~0 for exactly the paraphrased query
            // that hit exists to answer; reporting that 0 told callers "certainly untrustworthy"
            // about a memory the vector route had found correctly. `null` says "cannot judge",
            // which is a different instruction, and `confidence_basis` names which case this is so
            // a caller never has to infer it from route_mode. Zero hits keeps 0: that is a measured
            // fact, not an unmeasurable one.
            const top: RecallHit | undefined = hits[0]
            const confidence: number | null = top === undefined ? 0 : (top.relevance ?? null)
            const confidenceBasis: ConfidenceBasis =
                top === undefined ? 'no_hits' : top.relevance === undefined ? 'unavailable' : 'lexical_coverage'

            // issue-35: the semantic rows the final pass fused — `topK` rows, or `2 × topK` after an
            // issue-34 refill — counted in the unit of `data`: superseded memories leave, as they do
            // from the result, and a note's session/event pair counts once.
            const vectorHits = route.vectorRows === undefined ? undefined
                : collapseNoteHits(applyMemoryAttributes(this.paths.dbPath, toHits(route.vectorRows), {
                    includeSuperseded: filter.include_superseded
                })).length

            // Fail-open: a failed check leaves the field out rather than failing the recall.
            let projectKnown: boolean | undefined
            if (filter.project) {
                try { projectKnown = projectHasMemories(this.paths.dbPath, filter.project) } catch { /* optional hint */ }
            }

            let recallId: string | null = null
            try {
                recallId = logRecallTelemetry(this.paths.dbPath, {
                    routeMode,
                    fallbackUsed,
                    hitCount: hits.length,
                    latencyMs: elapsed(),
                    query: filter.query,
                    storeQueryText: await this.shouldStoreQueryText(),
                    // Stored as NULL, which buildCalibration already skips — so an unjudgeable
                    // recall drops out of the calibration table instead of piling into its lowest
                    // confidence bucket and faking a "low confidence, high utility" pattern.
                    topConfidence: confidence,
                    hits: hits.map((h) => ({ id: h.id, vectorOnly: h.relevance === undefined }))
                })
            } catch {
                // Keep recall fail-open when telemetry logging fails.
            }

            return {
                data: hits,
                evidence: hits.map((h) => h.id),
                confidence,
                extra: {
                    confidence_basis: confidenceBasis,
                    reasoning_path: hits[0]?.reasoning_path,
                    route_mode: routeMode,
                    fallback_used: fallbackUsed,
                    // UFL: correlates this recall to a later utility outcome. Success branch only.
                    recall_id: recallId ?? undefined,
                    // issue-35: why a recall found little. Added fields only — route_mode keeps its
                    // values because routeUtility groups by it (issue-18).
                    vector_hits: vectorHits,
                    project_known: projectKnown
                }
            }
        })
    }

    // ─── summarizeSession() ──────────────────────────────────────────────────

    async summarizeSession(sessionId: string): Promise<MemoriaResult<SessionSummary>> {
        return withResult('sqlite', async () => {
            if (!existsSync(this.paths.dbPath)) {
                throw new Error('Database not found. Run init first.')
            }
            initDatabase(this.paths.dbPath)

            const raw = querySessionSummary(this.paths.dbPath, sessionId)
            if (!raw) {
                throw new Error(`Session not found: ${sessionId}`)
            }

            const summary: SessionSummary = {
                sessionId: raw.session.id,
                timestamp: raw.session.timestamp,
                project: raw.session.project,
                scope: raw.session.scope,
                eventCount: raw.session.event_count,
                summary: raw.session.summary,
                decisions: raw.decisions,
                skills: raw.skills
            }

            return { data: summary, evidence: [sessionId], confidence: 1.0 }
        })
    }

    // ─── health() ────────────────────────────────────────────────────────────

    async health(): Promise<MemoriaResult<HealthStatus>> {
        return withResult('sqlite', async () => {
            const { ok, checks } = await runVerify(this.paths)
            const dbOk = checks.find((c) => c.id === 'db_connect')?.status === 'pass'
                ? 'ok' as const
                : existsSync(this.paths.dbPath) ? 'error' as const : 'missing' as const
            const dirsOk = checks
                .filter((c) => c.id.endsWith('_exists'))
                .every((c) => c.status === 'pass') ? 'ok' as const
                : checks.some((c) => c.id.endsWith('_exists') && c.status === 'pass') ? 'partial' as const
                    : 'missing' as const

            const status: HealthStatus = { ok, db: dbOk, dirs: dirsOk, checks }

            return { data: status, evidence: [], confidence: 1.0 }
        })
    }

    // ─── stats() ─────────────────────────────────────────────────────────────

    async stats(): Promise<MemoriaResult<StatsData>> {
        return withResult('sqlite', async () => {
            if (!existsSync(this.paths.dbPath)) {
                throw new Error('Database not found. Run init first.')
            }
            initDatabase(this.paths.dbPath)
            const data = queryStats(this.paths.dbPath)
            return { data, evidence: [], confidence: 1.0 }
        })
    }

    // ─── recallTelemetry() ────────────────────────────────────────────────────

    // Fail closed: an unreadable config must not turn on writing query text.
    private async shouldStoreQueryText(): Promise<boolean> {
        try {
            return (await loadMemoriaConfig(this.paths)).telemetry.storeQueryText
        } catch {
            return false
        }
    }

    async recallTelemetry(options?: { window?: string; limit?: number; zeroUtility?: boolean }): Promise<MemoriaResult<RecallTelemetryData>> {
        return withResult('sqlite', async () => {
            if (!existsSync(this.paths.dbPath)) {
                throw new Error('Database not found. Run init first.')
            }
            initDatabase(this.paths.dbPath)
            const data = queryRecallTelemetry(this.paths.dbPath, options)
            return { data, evidence: [], confidence: 1.0 }
        })
    }

    // issue-52: which recalled memories helped, by how they were found and where they came from.
    // Read-only; CLI only (`stats --effectiveness`).
    async recallEffectiveness(options?: { window?: string }): Promise<MemoriaResult<RecallEffectivenessData>> {
        return withResult('sqlite', async () => {
            if (!existsSync(this.paths.dbPath)) {
                throw new Error('Database not found. Run init first.')
            }
            initDatabase(this.paths.dbPath)
            const data = queryRecallEffectiveness(this.paths.dbPath, options)
            return { data, evidence: [], confidence: 1.0 }
        })
    }

    async governanceReview(options?: GovernanceReviewOptions): Promise<MemoriaResult<GovernanceReviewData>> {
        return withResult('sqlite', async () => {
            if (!existsSync(this.paths.dbPath)) {
                throw new Error('Database not found. Run init first.')
            }
            initDatabase(this.paths.dbPath)
            const data = queryGovernanceReview(this.paths.dbPath, options)
            return {
                data,
                evidence: data.items.map((item) => item.id),
                confidence: data.items.length > 0 ? 1.0 : 0.8
            }
        })
    }

    // ─── recordRecallOutcome() — UFL utility feedback write-back ────────────────

    async recordRecallOutcome(recallId: string, outcome: RecallOutcomeInput): Promise<MemoriaResult<{ updated: boolean }>> {
        return withResult('sqlite', async () => {
            const updated = recordRecallOutcome(this.paths.dbPath, recallId, {
                signal: outcome.signal,
                utilityScore: outcome.utility_score,
                used: outcome.used,
                hits: Array.isArray(outcome.hits)
                    ? outcome.hits.map((h) => ({ id: h.id, utilityScore: h.utility_score }))
                    : undefined
            })
            // Not-found is a valid no-op (pruned/unknown id): ok:true, updated:false, low confidence.
            return { data: { updated }, evidence: updated ? [recallId] : [], confidence: updated ? 1 : 0 }
        })
    }

    // ─── Git-Aware Memory (docs/issues/issue-1) ──────────────────────────────

    async repoAdd(input: RepoAddInput): Promise<MemoriaResult<RepoRegistrationData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const identity = await resolveRepositoryIdentity(path.resolve(input.path))
            const hostId = await getHostId(this.paths.memoryDir)
            const registration = registerRepository(this.paths.dbPath, {
                name: input.name ?? path.basename(identity.repositoryRoot),
                nameExplicit: Boolean(input.name),
                fingerprint: identity.fingerprint,
                normalizedRemoteUrl: identity.normalizedRemoteUrl,
                rootCommitSha: identity.rootCommitSha,
                defaultBranch: input.defaultBranch ?? identity.defaultBranch,
                status: identity.isShallow ? 'limited_history' : 'active',
                hostId,
                localPath: identity.repositoryRoot,
                gitCommonDir: identity.gitCommonDir,
                worktreePath: identity.repositoryRoot,
                currentBranch: identity.currentBranch,
                currentHeadSha: identity.headSha,
                isMainWorktree: identity.isMainWorktree
            })
            // Initial metadata scan (spec §19.1): recent commits only by default; --scan-history
            // lifts the cap, --history-limit tunes it. Never summarizes (that is Phase 4, on sync).
            const initialScan = await this.performRepoSync(registration.repository.id, {
                historyLimit: input.historyLimit ?? (input.scanHistory ? 0 : undefined),
                noSummary: true // §19.1: registering never summarizes history
            })
            const data: RepoRegistrationData = { ...registration, initial_scan: initialScan }
            return { data, evidence: [data.repository.id, data.instance.id], confidence: 1 }
        })
    }

    async repoSync(ref: string, options: RepoSyncOptions = {}): Promise<MemoriaResult<RepoSyncData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const data = await this.performRepoSync(ref, options)
            return { data, evidence: [data.repository_id, data.scan_run_id], confidence: 1 }
        })
    }

    // Shared by repoAdd (initial scan) and repoSync. Serialized per repository — see
    // withRepoSyncLock and withCrossProcessSyncLease. Dry runs write nothing but still wait for a
    // sync in progress, so they do not start in the middle of one. Across processes they do not
    // hold the lease, so a sync may start while a dry run is previewing.
    private async performRepoSync(ref: string, options: RepoSyncOptions): Promise<RepoSyncData> {
        const hostId = await getHostId(this.paths.memoryDir)
        const preflight = findRepository(this.paths.dbPath, ref, hostId)
        if (!preflight || !preflight.instance) throw new Error(`repository_not_found: ${ref}`)
        return withRepoSyncLock(preflight.repository.id, () =>
            withCrossProcessSyncLease(this.paths.dbPath, preflight.repository, Boolean(options.dryRun),
                () => this.performRepoSyncLocked(ref, options)))
    }

    private async performRepoSyncLocked(ref: string, options: RepoSyncOptions): Promise<RepoSyncData> {
        const hostId = await getHostId(this.paths.memoryDir)
        // Re-resolve inside the lock: a queued sync must see the state its predecessor wrote.
        const found = findRepository(this.paths.dbPath, ref, hostId)
        if (!found || !found.instance) throw new Error(`repository_not_found: ${ref}`)
        if (found.repository.status === 'disabled') {
            throw new Error('repository_disabled: run `repo add` again to resume scanning')
        }
        const root = found.instance.local_path
        const identity = await resolveRepositoryIdentity(root)
        if (identity.fingerprint !== found.repository.fingerprint) {
            throw new Error('repository_identity_mismatch: the registered path now contains a different repository')
        }

        const snapshot = await scanSnapshot(root)
        const worktreeId = found.worktree?.id ?? null
        const previousHead = found.worktree?.current_head_sha ?? null
        const warnings: string[] = []

        // Gather phase — pure reads, shared by dry-run and real sync.
        const prevRefs = getCurrentRefObservations(this.paths.dbPath, found.repository.id)
        const firstScan = prevRefs.length === 0 && !found.worktree?.last_scanned_at
        const cap = firstScan
            ? (options.historyLimit === undefined ? DEFAULT_FIRST_SCAN_COMMITS : options.historyLimit)
            : undefined
        const excludeShas = [...new Set(prevRefs.map((r) => r.commit_sha))]
        const newCommits = await listNewCommits(root, excludeShas, cap && cap > 0 ? cap : undefined)
        if (firstScan && cap && cap > 0 && newCommits.length === cap) {
            warnings.push(`initial scan capped at ${cap} commits; use \`repo add --scan-history\` for full history`)
        }
        const detected = await detectChanges({
            repositoryRoot: root,
            prevRefs,
            snapshot,
            previousHeadSha: previousHead,
            previousDirty: found.worktree?.working_tree_dirty ?? null,
            firstScan,
            newCommits
        })

        if (options.dryRun) {
            // Report-only: NOTHING is written — no scan run, no commits, no refs, no events (§19.4).
            let predictedSummaries = 0
            try {
                const gitConfig = (await loadMemoriaConfig(this.paths)).git
                if (gitConfig.enabled && gitConfig.summarization.enabled && !options.noSummary) {
                    const nonMerge = newCommits.filter((c) => !c.isMerge)
                    const stats = await getCommitStats(root, nonMerge.map((c) => c.sha))
                    const groups = planCommitRanges(nonMerge.map((c) => ({
                        sha: c.sha, parents: c.parents, committedAt: c.committedAt,
                        message: c.message, files: stats.get(c.sha) ?? []
                    })), gitConfig)
                    predictedSummaries += groups
                        .filter((g) => options.forceSummary || classifyTriviality(g, gitConfig).keep).length
                    predictedSummaries += detected.events.filter((e) => e.eventType === 'merge_commit_discovered').length
                    predictedSummaries += detected.events.filter((e) => e.eventType === 'tag_discovered' &&
                        RELEASE_TAG_PATTERN.test((e.targetRef ?? '').replace(/^refs\/tags\//, ''))).length
                }
            } catch { /* prediction is best-effort */ }
            return {
                repository_id: found.repository.id,
                scan_run_id: '(dry-run)',
                previous_head: previousHead ?? undefined,
                current_head: snapshot.headSha ?? undefined,
                new_commits: newCommits.length,
                new_refs: snapshot.refs.filter((r) => r.refType !== 'head' && r.refType !== 'tag' &&
                    !prevRefs.some((p) => p.ref_type === r.refType && p.ref_name === r.refName)).length,
                new_tags: snapshot.refs.filter((r) => r.refType === 'tag' &&
                    !prevRefs.some((p) => p.ref_type === 'tag' && p.ref_name === r.refName)).length,
                events_created: detected.events.length,
                summaries_created: predictedSummaries,
                memories_promoted: 0,
                warnings: [...warnings, 'dry-run: no changes were written'],
                dry_run: {
                    commits: newCommits.map((c) => c.sha),
                    events: detected.events.map((e) => ({
                        type: e.eventType,
                        ref: e.targetRef ?? e.sourceRef ?? undefined
                    }))
                }
            }
        }

        const scanRunId = beginScanRun(this.paths.dbPath, found.repository.id, worktreeId, previousHead, snapshot.headSha)
        try {
            const inserted = insertCommits(this.paths.dbPath, found.repository.id, newCommits)
            const delta = applyRefSnapshot(
                this.paths.dbPath, found.repository.id, worktreeId, snapshot.refs, prevRefs,
                detected.events, detected.rewritePatches
            )
            if (worktreeId) {
                updateWorktreeScanState(this.paths.dbPath, worktreeId, snapshot.currentBranch, snapshot.headSha, snapshot.workingTreeDirty)
            }
            completeScanRun(this.paths.dbPath, scanRunId, {
                newCommitCount: inserted,
                newRefCount: delta.newBranchCount,
                newTagCount: delta.newTagCount,
                eventCount: delta.eventsCreated
            })

            // Summary phase runs AFTER the metadata scan is committed (§26) and never rolls it
            // back — a summary failure degrades to a warning (§24).
            let summariesCreated = 0
            let memoriesPromoted = 0
            if (!options.noSummary) {
                try {
                    const gitConfig = (await loadMemoriaConfig(this.paths)).git
                    if (gitConfig.enabled && gitConfig.summarization.enabled) {
                        const pipelineInput: SummaryPipelineInput = {
                            dbPath: this.paths.dbPath,
                            repositoryRoot: root,
                            repositoryId: found.repository.id,
                            defaultBranch: found.repository.default_branch ?? null,
                            gitConfig,
                            force: options.forceSummary
                        }
                        const pipeline = await runSummaryPipeline(pipelineInput)
                        summariesCreated += pipeline.summariesCreated
                        warnings.push(...pipeline.warnings)
                        const candidates = [...pipeline.summaries]
                        if (options.from && options.to) {
                            const explicit = await summarizeExplicitRange(pipelineInput, options.from, options.to)
                            if (explicit.created) summariesCreated += 1
                            candidates.push(explicit.summary)
                        }
                        // Promotion (§7.6): new eligible summaries + enriched ones not yet promoted
                        // (a write-back may have landed while summarization was disabled). Promotion
                        // failure never deletes the summary (§24) — it degrades to a warning.
                        try {
                            memoriesPromoted += this.promoteEligible(
                                candidates, found.repository.id, found.repository.name,
                                gitConfig.summarization.promoteImportanceThreshold, false, warnings
                            )
                        } catch (error) {
                            warnings.push(`memory_promotion_failed: ${error instanceof Error ? error.message : String(error)}`)
                        }
                    }
                } catch (error) {
                    warnings.push(`summary_generation_failed: ${error instanceof Error ? error.message : String(error)}`)
                }
            }

            return {
                repository_id: found.repository.id,
                scan_run_id: scanRunId,
                previous_head: previousHead ?? undefined,
                current_head: snapshot.headSha ?? undefined,
                new_commits: inserted,
                new_refs: delta.newBranchCount,
                new_tags: delta.newTagCount,
                events_created: delta.eventsCreated,
                summaries_created: summariesCreated,
                memories_promoted: memoriesPromoted,
                warnings
            }
        } catch (error) {
            // Observations already written stay (spec §24); only the run is marked failed.
            failScanRun(this.paths.dbPath, scanRunId, error instanceof Error ? error.message : String(error))
            throw error
        }
    }

    // Resolve a managed repository into pipeline coordinates (shared by summarize/pending/submit).
    private async resolveManagedRepo(ref: string): Promise<{ repositoryId: string; repositoryName: string; root: string; defaultBranch: string | null }> {
        const hostId = await getHostId(this.paths.memoryDir)
        const found = findRepository(this.paths.dbPath, ref, hostId)
        if (!found || !found.instance) throw new Error(`repository_not_found: ${ref}`)
        return {
            repositoryId: found.repository.id,
            repositoryName: found.repository.name,
            root: found.instance.local_path,
            defaultBranch: found.repository.default_branch ?? null
        }
    }

    // Promote the given candidates (if eligible) plus any enriched-but-unpromoted summaries.
    private promoteEligible(
        candidates: GitSummaryRecord[],
        repositoryId: string,
        repositoryName: string,
        threshold: number,
        force = false,
        warnings?: string[]
    ): number {
        const pool = new Map<string, GitSummaryRecord>()
        for (const summary of candidates) pool.set(summary.id, summary)
        if (!force) {
            // Every enriched summary a promotion missed, however long ago it was written (issue-41).
            for (const summary of listSummaries(this.paths.dbPath, repositoryId, { status: 'enriched', unpromoted: true })) {
                if (!pool.has(summary.id)) pool.set(summary.id, summary)
            }
        }
        let promoted = 0
        for (const summary of pool.values()) {
            if (!summary.range) continue
            if (!force && !isPromotable(summary, threshold)) continue
            if (promotionExists(this.paths.dbPath, summary.id)) continue
            // With `warnings`, one failed promotion is reported and the rest still run — since
            // issue-41 the pool holds every missed promotion, so one bad summary must not hold
            // the others back. Without it (`repo summarize --promote`) the error propagates.
            let outcome: ReturnType<typeof promoteSummary>
            try {
                outcome = promoteSummary(this.paths.dbPath, summary, repositoryName)
            } catch (error) {
                if (!warnings) throw error
                warnings.push(`memory_promotion_failed: ${summary.id}: ${error instanceof Error ? error.message : String(error)}`)
                continue
            }
            if (outcome.promoted) {
                promoted += 1
                this.indexPromotedSession(outcome.memoryIds[0])
            }
        }
        return promoted
    }

    /** Bring a promoted memory into the tree index (docs/issues/issue-7).
     *
     *  issue-1's technical analysis specified that promotion writes into `events` so the memory
     *  "automatically enters FTS and buildMemoryIndex's existing path". Only half of that holds:
     *  FTS is trigger-maintained, while the tree index is a batch command nobody was calling. The
     *  consequence was silent — `tree` recall could not see git memories at all, and the MCP bridge
     *  payload (whose scope is derived from `memory_nodes`) skipped them, so vector ingest covered
     *  a fraction of the corpus while still reporting success.
     *
     *  Deliberately OUTSIDE promoteSummary: that function is a pure DB write wrapped in its own
     *  transaction, and nesting index building inside it would widen both its responsibility and its
     *  lock window. Best-effort by design — a promoted memory is already recallable through FTS, and
     *  `memoria index build` recovers anything missed. */
    private indexPromotedSession(sessionId: string | undefined): void {
        if (!sessionId) return
        try {
            buildMemoryIndex(this.paths.dbPath, { sessionId })
        } catch {
            // Never let indexing failure undo a successful promotion.
        }
    }

    /** Rebuild an updated promotion's tree-index nodes from its new text (issue-42). A failed rebuild
     *  leaves the session unindexed, which `stats`/`doctor` report as a tree-index gap. */
    private reindexPromotedSession(sessionId: string): void {
        try {
            dropSessionFromIndex(this.paths.dbPath, sessionId)
        } catch {
            return // old nodes stay: stale text rather than a gap
        }
        this.indexPromotedSession(sessionId)
    }

    private async buildPipelineInput(ref: string, force?: boolean): Promise<SummaryPipelineInput> {
        const { repositoryId, root, defaultBranch } = await this.resolveManagedRepo(ref)
        const gitConfig = (await loadMemoriaConfig(this.paths)).git
        return { dbPath: this.paths.dbPath, repositoryRoot: root, repositoryId, defaultBranch, gitConfig, force }
    }

    async repoSummarize(ref: string, options: RepoSummarizeOptions = {}): Promise<MemoriaResult<RepoSummarizeData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const input = await this.buildPipelineInput(ref, options.force)
            const warnings: string[] = []
            const collected: GitSummaryRecord[] = []
            let created = 0
            const track = (result: { summary: GitSummaryRecord; created: boolean }) => {
                collected.push(result.summary)
                if (result.created) created += 1
            }

            if (options.branch) track(await summarizeBranch(input, options.branch))
            if (options.range) {
                const match = /^(.+?)\.\.\.?(.+)$/.exec(options.range)
                if (!match) throw new Error(`invalid --range '${options.range}', expected <base>..<head>`)
                track(await summarizeExplicitRange(input, match[1], match[2], options.type ?? 'commit_range'))
            }
            if (options.merge) track(await summarizeMergeCommit(input, options.merge))
            if (options.tag) track(await summarizeTag(input, options.tag))
            if (!options.branch && !options.range && !options.merge && !options.tag) {
                const pipeline = await runSummaryPipeline(input)
                created += pipeline.summariesCreated
                collected.push(...pipeline.summaries)
                warnings.push(...pipeline.warnings)
            }
            // --promote = 使用者手動指定保留 (§7.6): force-promote regardless of eligibility gates.
            let memoriesPromoted = 0
            if (options.promote && collected.length > 0) {
                const { repositoryName } = await this.resolveManagedRepo(ref)
                memoriesPromoted = this.promoteEligible(
                    collected, input.repositoryId, repositoryName,
                    input.gitConfig.summarization.promoteImportanceThreshold, true
                )
            }

            return {
                data: { created, summaries: collected, memories_promoted: memoriesPromoted, warnings },
                evidence: collected.map((s) => s.id),
                confidence: 1
            }
        })
    }

    /** Pending summary requests for agent enrichment (D1): skeleton + freshly rebuilt context.
     *  The diff is omitted unless `options.includeDiff` asks for it (issue-2 Phase 1) — every pending
     *  summary rebuilds its own context, so shipping diffs by default made a full response run to MBs. */
    async repoPendingSummaries(ref: string, options: PendingSummariesOptions = {}): Promise<MemoriaResult<PendingSummariesData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const input = await this.buildPipelineInput(ref)
            const limit = options.limit ?? DEFAULT_PENDING_SUMMARY_LIMIT
            const pending = listSummaries(this.paths.dbPath, input.repositoryId, { status: 'pending', limit })
            const requests: PendingSummaryRequest[] = []
            for (const summary of pending) {
                if (!summary.range) continue
                const context = await buildRangeContext(
                    input.repositoryRoot,
                    contextBaseOf(summary.summary_type, summary.range.base_sha ?? null, summary.range.head_sha),
                    summary.range.head_sha, input.gitConfig,
                    undefined, { includeDiff: options.includeDiff ?? false }
                ).catch(() => null)
                if (!context) continue // range objects gone (rewritten history) — skip, stays pending
                requests.push({
                    summary_id: summary.id,
                    summary_type: summary.summary_type,
                    prompt_version: summary.prompt_version,
                    range: summary.range,
                    current: {
                        title: summary.title,
                        summary: summary.summary,
                        key_changes: summary.key_changes,
                        decisions: summary.decisions,
                        known_limitations: summary.known_limitations,
                        risks: summary.risks,
                        affected_domains: summary.affected_domains,
                        importance: summary.importance,
                        confidence: summary.confidence
                    },
                    context
                })
            }
            return { data: { requests }, evidence: requests.map((r) => r.summary_id), confidence: 1 }
        })
    }

    /** Agent write-back (D1): validate the §7.5 payload, enrich in place, auto-promote if eligible. */
    async repoSubmitSummary(ref: string, summaryId: string, payload: unknown): Promise<MemoriaResult<SubmitSummaryData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const { repositoryId, repositoryName, root } = await this.resolveManagedRepo(ref)
            const parsed = parseGitSummaryPayload(payload)
            const existing = getSummaryById(this.paths.dbPath, summaryId)
            if (!existing || existing.repository_id !== repositoryId) {
                throw new Error(`summary_not_found: ${summaryId}`)
            }
            const summary = submitAgentSummary(this.paths.dbPath, summaryId, {
                content: {
                    title: parsed.title,
                    summary: parsed.summary,
                    key_changes: parsed.key_changes,
                    decisions: parsed.decisions,
                    known_limitations: parsed.known_limitations,
                    risks: parsed.risks,
                    affected_domains: parsed.affected_domains,
                    importance: parsed.importance,
                    confidence: parsed.confidence
                },
                generatorVersion: parsed.generator_version
            })
            // Promotion failure never rolls back the enrichment (§24); the outcome says what happened,
            // with the error when it failed, so a caller can tell a failure from "not eligible" (issue-41).
            let promotion: SummaryPromotion = 'not_eligible'
            let promotionError: string | undefined
            try {
                const gitConfig = (await loadMemoriaConfig(this.paths)).git
                if (promotionExists(this.paths.dbPath, summary.id)) {
                    // Already in recall: bring those memories in line with this write-back (issue-42).
                    const update = updatePromotedSummary(this.paths.dbPath, summary)
                    promotion = update.updated ? 'updated' : 'already_promoted'
                    if (update.updated) this.reindexPromotedSession(update.sessionId)
                } else if (summary.range && isPromotable(summary, gitConfig.summarization.promoteImportanceThreshold)) {
                    const outcome = promoteSummary(this.paths.dbPath, summary, repositoryName)
                    promotion = outcome.promoted ? 'promoted' : 'already_promoted'
                    if (outcome.promoted) this.indexPromotedSession(outcome.memoryIds[0])
                }
            } catch (error) {
                // Summary stays enriched. A first promotion is retried by a resubmit or the next sync;
                // an update (issue-42) only by a resubmit, since sync never revisits a promoted summary.
                promotion = 'failed'
                promotionError = error instanceof Error ? error.message : String(error)
            }
            // Housekeeping after the write that mattered: a failure leaves skeletons pending, and the
            // next milestone written back sweeps the whole repository again.
            let dismissedCovered = 0
            if (summary.summary_type === 'merge' || summary.summary_type === 'release') {
                try {
                    dismissedCovered = (await dismissCoveredCommitRanges(this.paths.dbPath, root, repositoryId)).length
                } catch { /* stays pending */ }
            }
            return {
                data: {
                    summary,
                    promoted: promotion === 'promoted',
                    promotion,
                    ...(promotionError !== undefined ? { promotion_error: promotionError } : {}),
                    dismissed_covered: dismissedCovered
                },
                evidence: [summary.id],
                confidence: 1
            }
        })
    }

    /** issue-21: mark a pending skeleton as reviewed-and-skipped — out of 待增強, never auto-promoted. */
    async repoDismissSummary(ref: string, summaryId: string): Promise<MemoriaResult<{ summary: GitSummaryRecord }>> {
        return withResult('sqlite', async () => {
            await this.init()
            const { repositoryId } = await this.resolveManagedRepo(ref)
            const existing = getSummaryById(this.paths.dbPath, summaryId)
            if (!existing || existing.repository_id !== repositoryId) {
                throw new Error(`summary_not_found: ${summaryId}`)
            }
            const summary = dismissSummary(this.paths.dbPath, summaryId)
            return { data: { summary }, evidence: [summary.id], confidence: 1 }
        })
    }

    async repoDismissPending(ref: string, types: unknown): Promise<MemoriaResult<DismissPendingData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const parsed = parseDismissTypes(types)
            const { repositoryId } = await this.resolveManagedRepo(ref)
            const { dismissed, skippedPromoted } = dismissPendingSummaries(this.paths.dbPath, repositoryId, parsed)
            return {
                data: { dismissed: dismissed.length, summary_ids: dismissed, skipped_promoted: skippedPromoted.length },
                evidence: dismissed,
                confidence: 1
            }
        })
    }

    async repoList(): Promise<MemoriaResult<RepoListItem[]>> {
        return withResult('sqlite', async () => {
            await this.init()
            const hostId = await getHostId(this.paths.memoryDir)
            const data = listRepositories(this.paths.dbPath, hostId)
            return { data, evidence: data.map((item) => item.repository.id), confidence: 1 }
        })
    }

    async repoStatus(ref: string): Promise<MemoriaResult<RepoStatusData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const hostId = await getHostId(this.paths.memoryDir)
            const found = findRepository(this.paths.dbPath, ref, hostId)
            if (!found) throw new Error(`repository_not_found: ${ref}`)

            let live: RepoStatusData['live']
            if (found.instance) {
                try {
                    const identity = await resolveRepositoryIdentity(found.instance.local_path)
                    live = {
                        current_branch: identity.currentBranch ?? undefined,
                        head_sha: identity.headSha ?? undefined,
                        working_tree_dirty: identity.workingTreeDirty,
                        is_shallow: identity.isShallow,
                        head_moved_since_last_seen: Boolean(
                            found.worktree?.current_head_sha &&
                            identity.headSha &&
                            identity.headSha !== found.worktree.current_head_sha
                        )
                    }
                } catch {
                    // Path gone or not a repo anymore: report registry state only (relocate fixes it).
                    live = undefined
                }
            }
            const data: RepoStatusData = { ...found, live }
            return { data, evidence: [found.repository.id], confidence: 1 }
        })
    }

    async repoRelocate(ref: string, newPath: string): Promise<MemoriaResult<RepoStatusData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const hostId = await getHostId(this.paths.memoryDir)
            const found = findRepository(this.paths.dbPath, ref, hostId)
            if (!found) throw new Error(`repository_not_found: ${ref}`)

            const identity = await resolveRepositoryIdentity(path.resolve(newPath))
            if (identity.fingerprint !== found.repository.fingerprint) {
                throw new Error('repository_identity_mismatch: the new path contains a different repository history')
            }
            const previousPath = found.instance?.local_path
            const { instance, worktree } = relocateRepositoryInstance(
                this.paths.dbPath,
                found.repository.id,
                hostId,
                identity.repositoryRoot,
                identity.gitCommonDir
            )
            insertGitEvents(this.paths.dbPath, found.repository.id, worktree?.id ?? null, [{
                eventType: 'repository_relocated',
                metadata: { from: previousPath, to: identity.repositoryRoot }
            }])
            const data: RepoStatusData = { repository: found.repository, instance, worktree }
            return { data, evidence: [found.repository.id, instance.id], confidence: 1 }
        })
    }

    async repoRemove(ref: string, options: RepoRemoveOptions = {}): Promise<MemoriaResult<RepoRemoveData>> {
        return withResult('sqlite', async () => {
            await this.init()
            const hostId = await getHostId(this.paths.memoryDir)
            const found = findRepository(this.paths.dbPath, ref, hostId)
            if (!found) throw new Error(`repository_not_found: ${ref}`)
            const data = removeRepository(this.paths.dbPath, found.repository.id, options)
            return { data, evidence: [data.repository_id], confidence: 1 }
        })
    }
}

const EXPLICIT_RECALL_HINTS = [
    'remember',
    'memory',
    'previous',
    'previously',
    'last time',
    'earlier',
    'before',
    'recall',
    'what did we',
    '我們之前',
    '之前',
    '上次',
    '還記得',
    '回憶',
    '記得'
]

function isEmojiOnlyQuery(query: string): boolean {
    const stripped = query.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]/gu, '')
    return stripped.length === 0 && query.trim().length > 0
}

// CJK scripts (ideographs, kana, hangul) are information-dense: a 2–4 character CJK query is
// usually a real question, whereas a 2–4 character ASCII query is often a fragment. Weight CJK
// characters so the length gate treats "連線池設定" (meaningful) differently from "next" (noise).
// ASCII-only queries keep their original character-count behaviour (weight 1 → no regression).
const CJK_WEIGHT = 4

function weightedQueryLength(text: string): number {
    let weight = 0
    for (const ch of text) weight += CJK_CHAR.test(ch) ? CJK_WEIGHT : 1
    return weight
}

function shouldSkipAdaptiveRecall(filter: RecallFilter): boolean {
    if (typeof filter.mode === 'string') return false

    const query = filter.query.trim()
    if (!query) return true

    const lower = query.toLowerCase()
    if (EXPLICIT_RECALL_HINTS.some((hint) => lower.includes(hint))) return false

    if (isEmojiOnlyQuery(query)) return true

    const normalized = lower.replace(/\s+/g, ' ').trim()
    const trivialPhrases = new Set([
        'ok', 'okay', 'thanks', 'thank you', 'got it', 'sounds good', 'cool', 'yes', 'no',
        'hi', 'hello', 'hey', 'yo', 'sure', 'nice', 'great', '👍', '👌',
        // Common short Chinese confirmations (2–4 chars would otherwise pass the CJK-weighted gate).
        '好', '好的', '好喔', '了解', '收到', '知道了', '沒問題', '是的', '對啊', '謝謝', '感謝', '沒事'
    ])
    if (trivialPhrases.has(normalized)) return true

    const greetingPattern = /^(hi|hello|hey|yo|good morning|good afternoon|good evening|哈囉|你好|嗨|安安)[!.!\s]*$/i
    if (greetingPattern.test(query)) return true

    // Script-aware length gate: CJK chars are weighted (see weightedQueryLength) so a short but
    // meaningful CJK query is recalled, while short ASCII fragments are still skipped.
    return weightedQueryLength(normalized) < 8
}
