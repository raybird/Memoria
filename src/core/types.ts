// Core types for Memoria
// Centralised type definitions shared between core modules, CLI, HTTP server, and SDK

export type Json = Record<string, unknown>

export type SourceType = 'session' | 'note' | 'article' | 'document' | 'attachment'

export type SourceStatus = 'active' | 'archived'

export type SourceRecord = {
    id: string
    type: SourceType
    scope: string
    title: string
    origin_path?: string
    origin_url?: string
    checksum?: string
    created_at: string
    imported_at: string
    status: SourceStatus
    metadata?: Json
}

export type SessionEvent = {
    id?: string
    timestamp?: string
    type?: string
    event_type?: string
    content?: unknown
    metadata?: unknown
}

export type SessionData = {
    id?: string
    timestamp?: string
    project?: string
    scope?: string
    summary?: string
    events?: SessionEvent[]
}

export type MemoriaPaths = {
    memoriaHome: string
    memoryDir: string
    knowledgeDir: string
    dbPath: string
    sessionsPath: string
    configPath: string
}

export type WikiPageType =
    | 'source-summary'
    | 'entity'
    | 'concept'
    | 'synthesis'
    | 'comparison'
    | 'question'
    | 'index-meta'

export type WikiPageStatus = 'draft' | 'active' | 'archived'

export type WikiPage = {
    id: string
    slug: string
    title: string
    page_type: WikiPageType
    scope: string
    summary: string
    filepath?: string
    status: WikiPageStatus
    confidence?: number
    last_built_at?: string
    last_reviewed_at?: string
    metadata?: Json
}

export type WikiPageSourceLink = {
    page_id: string
    source_id: string
    relation_type: string
    created_at: string
}

export type WikiPageLink = {
    from_page_id: string
    to_page_id: string
    link_type: string
    created_at: string
}

export type WikiLintFindingType =
    | 'orphan-page'
    | 'stale-page'
    | 'missing-page'
    | 'missing-link'
    | 'contradiction'
    | 'low-provenance'
    | 'duplicate-page'
    | 'source-not-compiled'

export type WikiLintSeverity = 'high' | 'medium' | 'low'

export type WikiLintFindingStatus = 'open' | 'resolved' | 'dismissed'

export type WikiLintFinding = {
    id: string
    run_id?: string
    finding_type: WikiLintFindingType
    severity: WikiLintSeverity
    page_id?: string
    related_page_id?: string
    source_id?: string
    status: WikiLintFindingStatus
    summary: string
    details?: string
    created_at: string
    resolved_at?: string
}

export type WikiLintRun = {
    id: string
    status: 'completed' | 'failed'
    summary?: string
    created_at: string
}

export type WikiLintResult = {
    run: WikiLintRun
    findings: WikiLintFinding[]
}

export type VerifyStatus = 'pass' | 'fail'

export type VerifyCheck = {
    id: string
    status: VerifyStatus
    detail: string
}

export type ExportType = 'all' | 'decisions' | 'skills'
export type ExportFormat = 'json' | 'markdown'

export type ExportDecision = {
    id: string
    session_id: string
    timestamp: string
    project: string
    decision: string
    rationale: string
    impact_level: string
}

export type ExportSkill = {
    id: string
    session_id: string
    timestamp: string
    project: string
    skill_name: string
    category: string
    pattern: string
}

export type ExportOptions = {
    from?: string
    to?: string
    project?: string
    scope?: string
    type?: ExportType
    format?: ExportFormat
    out?: string
    redact?: boolean   // issue-5: code-name known entities inside memories marked sensitivity='private'
}

/** What `export --redact` actually covered — surfaced so "unclassified" is never invisible. */
export type ExportRedaction = {
    redacted: number
    unclassified: number
    entities: number
}

export type PruneOptions = {
    exportsDays?: string
    checkpointsDays?: string
    dedupeSkills?: boolean
    consolidateDays?: string
    staleDays?: string
    gitObservationsDays?: string  // issue-1: superseded git_refs/consumed events/finished scan runs
    all?: boolean
    dryRun?: boolean
}

// ─── Runtime API types ───────────────────────────────────────────────────────

/**
 * What produced `meta.confidence` (issue-9). The number alone is not interpretable across routes:
 * lexical routes derive it from query-token coverage, while the vector route has no honest absolute
 * measure to derive it FROM — e5 cosine is range-compressed (measured 0.017–0.049 between rank 1 and
 * rank 2), so no scaling or threshold of it carries meaning. Naming the basis lets a caller decide
 * whether a value is comparable to another recall's instead of assuming every `confidence` is.
 */
export type ConfidenceBasis =
    | 'lexical_coverage'  // fraction of query tokens present in the top hit (0–1, comparable)
    | 'unavailable'       // top hit came from the semantic index alone; `confidence` is null
    | 'no_hits'           // nothing matched; `confidence` is 0 — a fact, not a low score

/** Standard envelope for all MemoriaCore API responses */
export type MemoriaResult<T> = {
    ok: boolean
    data?: T
    error?: string
    meta: {
        source: string       // 'sqlite' | 'markdown' | 'mcp'
        evidence: string[]   // IDs of sessions/events/skills supporting this result
        // 0–1; 1.0 for writes, match quality for reads. NULL means the route cannot judge match
        // quality at all (issue-9) — distinct from 0, which asserts a genuinely poor match.
        // `confidence_basis` says which case you are looking at.
        confidence: number | null
        confidence_basis?: ConfidenceBasis // issue-9; recall only, absent on other operations
        reasoning_path?: string[] // Optional retrieval path for tree/hybrid recall
        route_mode?: string  // Optional routing mode used by recall
        fallback_used?: boolean // Whether hybrid route fell back to keyword recall
        recall_id?: string   // Correlates a recall to a later utility outcome (UFL); success recall only
        // issue-35, recall only. vector_hits: memories among the semantic rows the final pass fused
        // (2 × top_k after an issue-34 refill), counted as in `data`: superseded ones excluded, a note's
        // session/event pair once; present only in vector mode when the helper answered (a degraded
        // route_mode already names the cause). project_known: whether the filtered project has any
        // memory; present only with a project filter, absent if the check failed.
        vector_hits?: number
        project_known?: boolean
        timestamp: string    // ISO8601
        latency_ms: number   // end-to-end operation time
    }
}

export type RecallFilter = {
    query: string
    project?: string
    scope?: string
    top_k?: number         // default 5
    time_window?: string   // ISO duration, e.g. 'P7D'
    mode?: 'keyword' | 'tree' | 'hybrid' | 'vector'  // vector: opt-in semantic route (LIBSQL_URL-gated)
    include_superseded?: boolean  // issue-5: superseded memories are hidden unless asked for
}

/** Long-term memory markers (docs/issues/issue-5). Sparse by design: an unmarked memory has no row,
 *  and every consumer treats "no row" as pre-issue-5 behaviour. */
export type MemoryRetention = 'durable' | 'episodic'
export type MemorySensitivity = 'private' | 'shareable'

export type MemoryAttributes = {
    ref_id: string
    retention: MemoryRetention | null
    sensitivity: MemorySensitivity | null
    superseded_by: string | null
    note: string | null
    verify: string | null   // issue-32: state memory — the read-only command that re-checks it
}

/** Git provenance attached to hits that came from a promoted git summary (issue-1 §21). */
export type RecallHitSource = {
    type: string           // git_commit_range | git_branch_summary | git_merge_summary | git_release_summary
    repository: string
    branch?: string
    tag?: string
    base_sha?: string
    head_sha?: string
    summary_id: string
}

export type RecallHit = {
    type: 'session' | 'decision' | 'skill'
    id: string
    session_id: string
    timestamp: string
    project: string
    snippet: string
    score: number          // ranking score = relevance × time-decay (drives ordering)
    // Decay-free LEXICAL match quality (0–1); basis for meta.confidence. ABSENT on a hit that only
    // the semantic index found (issue-9): token coverage would report ~0 for exactly the paraphrased
    // query a vector hit exists to answer, so filling it there was worse than leaving it empty.
    relevance?: number
    node_id?: string
    reasoning_path?: string[]
    source?: RecallHitSource
    retention?: MemoryRetention   // issue-5: present only when marked (durable = decay exempt)
    superseded_by?: string        // issue-5: set when surfaced via --include-superseded
    supersedes_count?: number     // issue-54: how many memories this one replaced, directly or further back; absent for none
    // issue-32: present only on a state memory — the read-only command that re-checks it, verbatim.
    // Memoria stores and shows it; it never runs it. The agent decides whether to.
    verify?: string
}

export type MemoryKind = 'decision' | 'skill' | 'session'
export type MemoryFilter = {
    type?: MemoryKind
    project?: string
    environment?: boolean
    durable?: boolean
    include_superseded?: boolean
    page?: number
    page_size?: number
}
export type MemoryItem = {
    id: string; type: MemoryKind; session_id: string; timestamp: string; project: string
    title: string; snippet: string; retention: MemoryRetention | null; sensitivity: MemorySensitivity | null; superseded_by: string | null
}
export type MemoryPage = { items: MemoryItem[]; total: number; page: number; page_size: number }
export type MemoryFacets = { repositories: string[]; environment_projects: string[] }
export type MemorySearch = { query: string; mode?: 'keyword' | 'vector'; project?: string; environment?: boolean; include_superseded?: boolean }
export type MemoryDetail = MemoryItem & {
    body: string; rationale: string; content: unknown; scope: string; note: string | null
    session: { id: string; summary: string } | null; source?: RecallHitSource; source_missing: boolean
}

export type MemoryIndexBuildOptions = {
    project?: string
    scope?: string
    since?: string
    dryRun?: boolean
    sessionId?: string
}

export type MemoryIndexBuildResult = {
    sessionsConsidered: number
    sessionsIndexed: number
    nodesUpserted: number
    linksUpserted: number
}

export type SessionSummary = {
    sessionId: string
    timestamp: string
    project: string
    scope: string
    eventCount: number
    summary: string
    decisions: Array<{ id: string; decision: string; impact_level: string }>
    skills: Array<{ id: string; skill_name: string; category: string }>
}

export type HealthStatus = {
    ok: boolean
    db: 'ok' | 'missing' | 'error'
    dirs: 'ok' | 'partial' | 'missing'
    checks: VerifyCheck[]
}

// ─── Confidence×utility calibration (UFL Phase 2) ────────────────────────────
// Presentational only: buckets recall telemetry rows that carry an observed
// utility_score by their top_confidence, so you can see whether confidence tracks
// real utility. Never feeds back into the confidence calculation.
export type CalibrationBucket = {
    range: string          // e.g. "[0.50,0.75)"
    lower: number          // bucket lower bound (inclusive)
    upper: number          // bucket upper bound
    count: number          // scored rows in this bucket
    meanConfidence: number // mean top_confidence in this bucket
    meanUtility: number    // mean utility_score in this bucket
}

export type CalibrationSummary = {
    scoredQueries: number             // rows with both top_confidence and utility_score
    buckets: CalibrationBucket[]      // non-empty buckets, ascending by confidence
    monotonic: boolean | null         // does meanUtility rise with confidence? null if <2 buckets
}

/** Observed utility grouped by the route that served the query — the direct measure of whether one
 *  recall route actually outperforms another (RFC-semantic-recall §14: "用 utility uplift 說話").
 *  Routes with no scored outcome are omitted, so this stays empty until real feedback exists. */
export type RouteUtilityRow = {
    route_mode: string
    scoredQueries: number    // rows on this route carrying an observed utility_score
    meanUtility: number
    meanConfidence: number
}

export type RouteUtilitySummary = {
    scoredQueries: number         // total across all routes
    routes: RouteUtilityRow[]     // descending by meanUtility
    best: string | null           // highest meanUtility; null unless ≥2 routes are scored
    uplift: number | null         // best minus runner-up; null unless ≥2 routes are scored
}

export type StatsData = {
    sessions: number
    events: number
    skills: number
    /** Tree-index coverage (issue-7). `missing > 0` means `tree` recall and the MCP bridge payload
     *  cannot see those sessions until `memoria index build` runs. */
    memoryIndex: {
        sessions: number
        indexed: number
        missing: number
    }
    lastSession?: {
        id: string
        timestamp: string
        project: string
    }
    topSkills: Array<{
        name: string
        use_count: number
        success_rate: number
    }>
    recallRouting?: {
        window: string
        totalQueries: number
        routeCounts: {
            skipped: number
            keyword: number
            tree: number
            hybrid_tree: number
            hybrid_fallback: number
            vector: number             // semantic-only hits served
            hybrid_vector: number      // semantic + lexical fused
            vector_unavailable: number // LIBSQL_URL unset / helper missing / helper error → lexical floor
            vector_timeout: number     // helper exceeded MEMORIA_VECTOR_TIMEOUT_MS → lexical floor
        }
        fallbackRate: number
        avgLatencyMs: number
        p95LatencyMs: number
        avgHitCount: number
        zeroHitRate: number      // fraction of non-skipped queries that returned no hits
        avgConfidence: number    // mean calibrated top confidence over non-skipped queries
        calibration?: CalibrationSummary  // confidence×utility buckets (UFL Phase 2), present only if any row is scored
        routeUtility?: RouteUtilitySummary // observed utility per route (semantic vs lexical), present only if any row is scored
    }
}

export type RecallTelemetryPoint = {
    id: string
    route_mode: string
    fallback_used: boolean
    hit_count: number
    latency_ms: number
    created_at: string
    query_hash?: string       // privacy-preserving hash of the normalized query (not raw text)
    query_text?: string       // masked, capped query; only with telemetry.storeQueryText (opt-in)
    token_count?: number      // number of distinct query tokens
    top_confidence?: number   // calibrated top-hit confidence for this query
    utility_score?: number    // observed lexical-reuse utility of this recall [0,1] (UFL), if reported
    outcome_kind?: string     // signal source for utility_score, e.g. 'reuse' | 'explicit'
    observed_at?: string      // ISO8601 when the outcome was written back
}

export type RecallOutcomeInput = {
    signal: string            // outcome source, e.g. 'reuse'
    utility_score?: number    // observed utility [0,1]
    used?: boolean            // derives a score only when utility_score is absent (true → 1, false → 0)
    hits?: Array<{            // per-hit utility attribution (UFL Phase 3); accrues into memory_utility
        id: string            // RecallHit.id the utility is attributed to (session/event id)
        utility_score: number // observed utility [0,1] for this specific hit
    }>
}

/** One memory in a chain of replacements (issue-54). A deleted one keeps its place: `missing`, no text. */
export type MemoryHistoryEntry = {
    id: string
    type: 'decision' | 'skill' | 'session' | null
    project: string | null
    timestamp: string | null
    text: string | null
    rationale: string | null
    superseded_by: string | null
    note: string | null    // why it was replaced (--supersede-note, mark --superseded-by --note)
    missing?: true
}

export type MemoryHistoryData = {
    id: string
    entries: MemoryHistoryEntry[]   // the memory in force first, then what it replaced, newest first
}

/** A single atomic note written straight from the CLI (docs/issues/issue-4 Phase 1, Q1/Q2).
 *  Q1: no new event types — a note lands as DecisionMade or SkillLearned, so the whole existing
 *  extract/recall/export machinery picks it up unchanged. */
export type RememberNoteInput = {
    text: string
    type?: 'decision' | 'skill'  // default: 'decision'
    project?: string
    scope?: string
    rationale?: string           // decision only
    category?: string            // skill only
    // issue-5 markers, all optional — omitting them leaves the memory unmarked (pre-issue-5 behaviour)
    retention?: MemoryRetention
    sensitivity?: MemorySensitivity
    supersedes?: string          // ref_id this note replaces; must already exist
    supersedeNote?: string       // why it was replaced
    verify?: string              // issue-32: state memory — read-only command that re-checks it; never run
}

export type RememberNoteData = {
    noteId: string      // deterministic content fingerprint shared by the session/event ids
    sessionId: string
    eventId: string
    type: 'decision' | 'skill'
    created: boolean    // false = an identical note already existed (idempotent re-run)
    superseded?: string[]  // ref ids marked as replaced by this note
    revived?: true         // issue-54: this note had been replaced by what it now replaces, and is live again
    supersededBy?: string  // issue-54: this note is itself hidden from recall, replaced by this memory
    stillLive?: string[]   // issue-54: had replaced the same memory before, and stay live beside this note
}

/** Memory brief (docs/issues/issue-4 Phase 2): the derived view CLAUDE.md pulls in for
 *  zero-execution context injection. Read-only aggregate — never a source of truth. */
export type BriefDecision = {
    id: string
    timestamp: string
    project: string
    decision: string
    rationale: string
    /** issue-32: present only on a state memory — the read-only command that re-checks it,
     *  verbatim. Its as-of date is `timestamp`. */
    verify?: string
}

export type BriefMemory = {
    ref_id: string
    project: string
    utility: number
    observations: number
    signal: 'explicit' | 'reuse'
    snippet: string
    /** issue-32: present only on a state memory, together with the memory's own timestamp. */
    verify?: string
    verify_as_of?: string
}

export type BriefPinned = {
    ref_id: string
    project: string
    snippet: string
    /** issue-18: the marker's own note — the "scope / symptom / self-check" text, when one was
     *  recorded. null keeps the entry a single line: a pinned block earns its place by being cheap. */
    note: string | null
    /** issue-32: present only when the pinned memory carries a verify command — something a
     *  pre-issue-32 runtime could still mark durable — together with the memory's own timestamp. */
    verify?: string
    verify_as_of?: string
}

export type BriefRepository = {
    repository: string
    default_branch: string | null
    latest_summary: { id: string; title: string; type: string; created_at: string } | null
    pending_summaries: number
    dismissed_summaries: number
    /** Commits a `repo sync` would add on the registered default branch and tags (all branches when
     *  none is registered or it is not local, issue-38); null when it cannot be measured here. */
    unscanned_commits: number | null
    /** Local tags no sync has observed yet, newest first by tag date (issue-38); null when not measurable. */
    unscanned_tags: string[] | null
}

export type BriefData = {
    generated_at: string
    project: string | null
    days: number
    pinned: BriefPinned[]
    decisions: BriefDecision[]
    environment: BriefDecision[]
    high_utility: BriefMemory[]
    repositories: BriefRepository[]
    totals: {
        sessions: number
        decisions_in_window: number
        pending_summaries: number
        environment_memories: number
        /** Memories with a utility signal below the brief's observation threshold. */
        utility_unproven: number
    }
}

export type RecallTelemetryData = {
    window: string
    total: number
    rows: RecallTelemetryPoint[]
    calibration?: CalibrationSummary  // confidence×utility buckets (UFL Phase 2) over the returned rows
    routeUtility?: RouteUtilitySummary // observed utility per route over the returned rows
}

/** Where a recalled memory came from (issue-52), decided from its id at report time. A note's
 *  `note-`/`noteev-` pair is one memory; a git memory takes its summary's `summary_type`, or
 *  `git:unknown` once that summary is gone. */
export type EffectivenessSource =
    'note' | 'git:merge' | 'git:release' | 'git:commit_range' | 'git:branch' | 'git:unknown' | 'other'

/** `stats --effectiveness` (issue-52). Every rate is `null`, never 0, when its denominator is 0. */
export type RecallEffectivenessData = {
    window: string
    /** A named hit counts as useful at or above this score. */
    useful_threshold: number
    sample: {
        /** Recalls in the window; adaptive-gate skips are not recalls. */
        recalls: number
        with_hit_refs: number
        /** Written before hit_refs existed; left out of every figure below. */
        legacy: number
        /** With hit_refs and an explicit score — the base of every utility figure. */
        explicit_scored: number
        with_outcome_hits: number
        /** Hits a report named that its recall never returned; not counted as useful. */
        named_not_returned: number
    }
    semantic: { useful_hits: number; vector_only: number; vector_only_rate: number | null }
    sources: Array<{ source: EffectivenessSource; returned: number; returned_scored: number; useful: number; useful_rate: number | null }>
    zero_utility: { recalls: number; sources: Array<{ source: EffectivenessSource; returned: number }> }
    /** All time, from memory_utility: memories whose explicit average reached the threshold. */
    coverage: Array<{ source: EffectivenessSource; memories: number; useful: number; useful_rate: number | null }>
}

export type GovernanceReviewOptions = {
    project?: string
    scope?: string
    limit?: number
}

export type GovernanceReviewItem = {
    id: string
    kind: 'decision' | 'skill'
    title: string
    normalized_title: string
    source_count: number
    latest_session_id: string
    latest_timestamp: string
    rationale: 'repeated' | 'high-impact'
    score: number
}

export type GovernanceReviewData = {
    total: number
    items: GovernanceReviewItem[]
}

export type UpsertSourceInput = {
    id: string
    type: SourceType
    scope: string
    title: string
    origin_path?: string
    origin_url?: string
    checksum?: string
    created_at: string
    imported_at?: string
    status?: SourceStatus
    metadata?: Json
}

export type UpsertWikiPageInput = {
    id: string
    slug: string
    title: string
    page_type: WikiPageType
    scope: string
    summary: string
    filepath?: string
    status?: WikiPageStatus
    confidence?: number
    last_built_at?: string
    last_reviewed_at?: string
    metadata?: Json
}

export type UpsertWikiPageSourceLinkInput = {
    page_id: string
    source_id: string
    relation_type?: string
    created_at?: string
}

export type UpsertWikiPageLinkInput = {
    from_page_id: string
    to_page_id: string
    link_type?: string
    created_at?: string
}

export type UpsertWikiLintRunInput = {
    id: string
    status?: 'completed' | 'failed'
    summary?: string
    created_at?: string
}

export type UpsertWikiLintFindingInput = {
    id: string
    run_id?: string
    finding_type: WikiLintFindingType
    severity: WikiLintSeverity
    page_id?: string
    related_page_id?: string
    source_id?: string
    status?: WikiLintFindingStatus
    summary: string
    details?: string
    created_at?: string
    resolved_at?: string
}

export type WikiQueryArtifactKind = 'synthesis' | 'comparison'

export type WikiQueryArtifact = {
    id: string
    query: string
    kind: WikiQueryArtifactKind
    page_id: string
    created_at: string
    metadata?: Json
}

export type UpsertWikiQueryArtifactInput = {
    id: string
    query: string
    kind: WikiQueryArtifactKind
    page_id: string
    created_at?: string
    metadata?: Json
}

export type ImportSourceInput = {
    filePath: string
    type?: Extract<SourceType, 'note' | 'article' | 'document'>
    title?: string
    scope?: string
}

export type ImportedSourceData = {
    source: SourceRecord
    page: WikiPage
    deduped: boolean
}

export type FileQueryInput = {
    query: string
    title: string
    kind: WikiQueryArtifactKind
    scope?: string
    top_k?: number
    time_window?: string
    mode?: 'keyword' | 'tree' | 'hybrid' | 'vector'
}

export type FiledQueryData = {
    artifact: WikiQueryArtifact
    page: WikiPage
    hits: RecallHit[]
}

export type WikiLintOptions = {
    stale_days?: number
    limit?: number
}

export type RecentSessionRecord = {
    id: string
    timestamp: string
    project: string
    scope: string
    summary: string
}

export type WikiBuildResult = {
    pagesSynced: number
    sourceCount: number
    pageCount: number
    specialPages: {
        index: string
        log: string
        overview: string
    }
}

// ─── Git-Aware Memory (docs/issues/issue-1) ──────────────────────────────────

export type RepositoryStatus = 'active' | 'disabled' | 'limited_history'

export type RepositoryRecord = {
    id: string
    name: string
    fingerprint: string
    normalized_remote_url?: string
    root_commit_sha?: string
    default_branch?: string
    status: RepositoryStatus
    created_at: string
    updated_at: string
}

export type RepositoryInstanceRecord = {
    id: string
    repository_id: string
    local_path: string
    git_common_dir?: string
    host_id: string
    is_available: boolean
    last_seen_at?: string
    created_at: string
    updated_at: string
}

export type GitWorktreeRecord = {
    id: string
    repository_id: string
    repository_instance_id: string
    worktree_path: string
    current_branch?: string
    current_head_sha?: string
    is_main_worktree: boolean
    last_scanned_at?: string
    working_tree_dirty?: boolean
    created_at: string
    updated_at: string
}

export type RepoAddInput = {
    path: string
    name?: string
    defaultBranch?: string
    scanHistory?: boolean   // Phase 2: scan full history on add
    historyLimit?: number   // Phase 2: cap initial history scan
}

export type RepoRegistrationData = {
    repository: RepositoryRecord
    instance: RepositoryInstanceRecord
    worktree: GitWorktreeRecord
    created: boolean
    initial_scan?: RepoSyncData
}

export type RepoSyncOptions = {
    noSummary?: boolean     // Phase 4: skip summary planning
    forceSummary?: boolean  // Phase 4: summarize even trivial ranges
    from?: string           // Phase 4: explicit range base
    to?: string             // Phase 4: explicit range head
    dryRun?: boolean        // Phase 3: report without writing
    /** First-scan commit cap: undefined → default cap, <=0 → unlimited (--scan-history). */
    historyLimit?: number
}

export type RepoSyncData = {
    repository_id: string
    scan_run_id: string
    previous_head?: string
    current_head?: string
    new_commits: number
    new_refs: number
    new_tags: number
    events_created: number
    summaries_created: number
    memories_promoted: number
    warnings: string[]
    /** Present only for --dry-run: what WOULD be written (nothing was). */
    dry_run?: {
        commits: string[]
        events: Array<{ type: string; ref?: string }>
    }
}

export type RepoListItem = {
    repository: RepositoryRecord
    instance?: RepositoryInstanceRecord
    worktree?: GitWorktreeRecord
}

export type RepoLiveStatus = {
    current_branch?: string
    head_sha?: string
    working_tree_dirty: boolean
    is_shallow: boolean
    head_moved_since_last_seen: boolean
}

export type RepoStatusData = {
    repository: RepositoryRecord
    instance?: RepositoryInstanceRecord
    worktree?: GitWorktreeRecord
    live?: RepoLiveStatus
}

export type GitSummaryType = 'commit_range' | 'branch' | 'merge' | 'release'

// dismissed (issue-21): reviewed and deliberately kept out of recall — leaves 待增強, never promotes,
// and can still be enriched later.
export type GitSummaryStatus = 'pending' | 'enriched' | 'dismissed'

/** What a write-back did about recall (issue-41): `promoted` it now, `updated` the memories an earlier
 *  promotion wrote to match this payload (issue-42), it does `not_eligible` (isPromotable said no), it
 *  was `already_promoted` and nothing changed, or the promotion `failed` — the summary itself is
 *  written either way, and `promotion_error` carries the reason for a failure. */
export type SummaryPromotion = 'promoted' | 'updated' | 'not_eligible' | 'already_promoted' | 'failed'

export type SubmitSummaryData = {
    summary: GitSummaryRecord
    /** True exactly when `promotion` is `promoted`; kept for existing callers. */
    promoted: boolean
    promotion: SummaryPromotion
    promotion_error?: string
    dismissed_covered: number
}

/** Structured summary payload (spec §7.5) — what generators produce and agents write back. */
export type GitSummaryContent = {
    title: string
    summary: string
    key_changes: string[]
    decisions: Array<{ decision: string; reason?: string }>
    known_limitations: string[]
    risks: string[]
    affected_domains: string[]
    importance: number
    confidence: number
}

export type GitSummaryRangeRecord = {
    id: string
    repository_id: string
    summary_type: GitSummaryType
    base_sha?: string
    head_sha: string
    source_ref?: string
    target_ref?: string
    tag_name?: string
    range_fingerprint: string
    created_at: string
}

export type GitSummaryRecord = GitSummaryContent & {
    id: string
    repository_id: string
    summary_range_id: string
    summary_type: GitSummaryType
    generator: string
    generator_version?: string
    prompt_version: string
    status: GitSummaryStatus
    metadata?: Json
    created_at: string
    updated_at: string
    range?: GitSummaryRangeRecord
}

export type RepoSummarizeOptions = {
    branch?: string
    range?: string        // "<base>..<head>"
    merge?: string        // merge commit sha
    tag?: string
    type?: GitSummaryType // label override for explicit --range
    force?: boolean       // bypass the trivial filter
    promote?: boolean     // Phase 5: promote resulting summaries
}

export type RepoSummarizeData = {
    created: number
    summaries: GitSummaryRecord[]
    memories_promoted: number
    warnings: string[]
}

export type DismissPendingData = {
    dismissed: number
    summary_ids: string[]
    /** pending summaries left alone because `--promote` already put them in recall */
    skipped_promoted: number
}

export type PendingSummaryRequest = {
    summary_id: string
    summary_type: GitSummaryType
    prompt_version: string
    range: GitSummaryRangeRecord
    current: GitSummaryContent
    context: {
        commits: Array<{ sha: string; subject: string }>
        changed_files: Array<{ path: string; additions: number; deletions: number }>
        diffstat: { files: number; additions: number; deletions: number }
        diff?: string
        warnings: string[]
    }
}

export type PendingSummariesData = {
    requests: PendingSummaryRequest[]
}

/** `--pending` shaping (issue-2 Phase 1). `includeDiff` defaults to **false**: the diff was 63–67%
 *  of a measured payload and enrichment rarely uses it — opt back in per call when needed. */
export type PendingSummariesOptions = {
    includeDiff?: boolean
    limit?: number
}

export type RepoRemoveOptions = {
    deleteObservations?: boolean
    deleteSummaries?: boolean
    deleteMemories?: boolean
}

export type RepoRemoveData = {
    repository_id: string
    status: RepositoryStatus
    deleted: {
        observations: number
        summaries: number
        memories: number
    }
}
