// Core module public API
// Import from here when consuming MemoriaCore in CLI, HTTP server, or SDK.

export { MemoriaCore } from './memoria.js'
export type { MemoryKind, MemoryFilter, MemoryItem, MemoryPage, MemoryDetail, MemoryFacets, MemorySearch } from './types.js'
export { resolveMemoriaPaths, getMemoriaHome, resolveMemoriaHomeInfo, detectLocalMemoriaRoot, existsSync } from './paths.js'
export type { MemoriaHomeSource, MemoriaHomeResolution, PathResolveContext } from './paths.js'
export {
    INSTALL_HOST_AGENTS,
    resolveInstallSettingsPath,
    resolveDefaultGlobalDataRoot,
    loadInstallSettingsSync,
    saveInstallSettings,
    resolveLocalVectorDbPath,
    getExplicitVectorEnv,
    resolveEffectiveVectorEnv,
    applyEffectiveVectorEnv,
    assertIngestDbPathMatchesRoot
} from './install-settings.js'
export type { InstallHostAgent, InstallVectorSettings, InstallSettings, InstallSettingsContext } from './install-settings.js'
export { importSourceFile } from './source-import.js'
export { inspectVectorLayer, measureVectorCoverage, probeDepsLocation, countEmbeddableEntities } from './recall-vector.js'
export type { DepsLocation, VectorLayerReport } from './recall-vector.js'
export { loadMemoriaConfig, defaultMemoriaConfig, CONFIG_FILE_NAME } from './config.js'
export type { MemoriaConfig, MemoriaGitConfig } from './config.js'
export type { MemoryAttributePatch } from './db/index.js'
export { isSupportedNodeVersion, MIN_NODE_VERSION } from './db/connection.js'
export { buildCompiledWiki } from './wiki-build.js'
export { fileQueryResult } from './wiki-query.js'
export { runWikiLint } from './wiki-lint.js'
export {
    wikiPageTypes,
    wikiPageStatuses,
    wikiLintFindingTypes,
    wikiLintSeverities,
    isWikiPageType,
    isWikiPageStatus,
    isWikiLintFindingType,
    isWikiLintSeverity
} from './wiki.js'
export {
    initDatabase,
    importSession,
    syncDailyNote,
    extractDecisions,
    extractSkills,
    queryStats,
    readMemoryIndexCoverage,
    queryRecallTelemetry,
    queryGovernanceReview,
    logRecallTelemetry,
    recordRecallOutcome,
    runVerify,
    runPrune,
    exportMemory,
    upsertSourceRecord,
    listSourceRecords,
    listRecentSessions,
    upsertWikiPage,
    getWikiPageBySlug,
    listWikiPages,
    listWikiPageSourceLinks,
    listWikiPageLinks,
    queryWikiBuildResult,
    upsertWikiPageSourceLink,
    upsertWikiPageLink,
    upsertWikiLintRun,
    getWikiLintRun,
    upsertWikiLintFinding,
    listWikiLintFindings,
    upsertWikiQueryArtifact,
    buildMemoryIndex,
    recallTree,
    recallKeyword,
    querySessionSummary,
    registerRepository,
    listRepositories,
    findRepository,
    relocateRepositoryInstance,
    removeRepository,
    queryBrief,
    renderBrief,
    upsertMemoryAttributes,
    getMemoryAttributes,
    applyMemoryAttributes,
    memoryRefExists,
    findSimilarMemories,
    isDroppedBySummary,
    queryMemoryHistory,
    closeAllConnections
} from './db/index.js'
export { resolveRepositoryIdentity, normalizeRemoteUrl } from './git/identity.js'
export { getHostId } from './git/host.js'
export { measureScanLag } from './git/scan-lag.js'
export type { RepoScanLag } from './git/scan-lag.js'
export { runGit, GitExecError } from './git/git-exec.js'
export { parseGitSummaryPayload, gitSummaryPayloadSchema, parseDismissTypes } from './git/summary-schema.js'
export {
    runSummaryPipeline,
    summarizeBranch,
    summarizeExplicitRange,
    summarizeMergeCommit,
    summarizeTag,
    contextBaseOf,
    RELEASE_TAG_PATTERN
} from './git/summary-pipeline.js'
export {
    safeDate, slugify, skillFileStem, stableStringify, shortHash, deriveScope,
    resolveSessionId, resolveEventId,
    getEventType, getEventContentObject,
    maybeParseJson, normalizeSkillKey,
    parseDaysOption, parseBoundaryDate, TOP_K_RANGE, isValidTopK, parseTopKOption,
    inDateRange, parseCreatedAt,
    isLowValueMemoryText, sanitizeSessionDataForImport,
    effectiveUtility, buildCalibration, buildRouteUtility, tokenCoverage
} from './utils.js'
export type {
    Json, SourceType, SourceStatus, SourceRecord, SessionEvent, SessionData, MemoriaPaths,
    WikiPageType, WikiPageStatus, WikiPage, WikiPageSourceLink, WikiPageLink,
    WikiLintFindingType, WikiLintSeverity, WikiLintFindingStatus, WikiLintFinding, WikiLintRun,
    RecentSessionRecord, WikiBuildResult, WikiQueryArtifactKind, WikiQueryArtifact,
    WikiLintResult, WikiLintOptions,
    VerifyStatus, VerifyCheck,
    ExportType, ExportFormat, ExportDecision, ExportSkill, ExportOptions,
    PruneOptions, MemoriaResult, RecallFilter, RecallHit, RecallHitSource,
    SessionSummary, HealthStatus, StatsData,
    RecallOutcomeInput, RememberNoteInput, RememberNoteData, MemoryHistoryData, MemoryHistoryEntry,
    BriefData, BriefDecision, BriefMemory, BriefRepository,
    MemoryRetention, MemorySensitivity, MemoryAttributes,
    CalibrationSummary, CalibrationBucket, RouteUtilitySummary, RouteUtilityRow,
    RecallTelemetryPoint, RecallTelemetryData, EffectivenessSource, RecallEffectivenessData,
    GovernanceReviewOptions, GovernanceReviewItem, GovernanceReviewData,
    MemoryIndexBuildOptions, MemoryIndexBuildResult,
    UpsertSourceInput, UpsertWikiPageInput, UpsertWikiPageSourceLinkInput,
    UpsertWikiPageLinkInput, UpsertWikiLintRunInput, UpsertWikiLintFindingInput,
    UpsertWikiQueryArtifactInput, ImportSourceInput, ImportedSourceData,
    FileQueryInput, FiledQueryData,
    RepositoryStatus, RepositoryRecord, RepositoryInstanceRecord, GitWorktreeRecord,
    RepoAddInput, RepoRegistrationData, RepoListItem, RepoLiveStatus, RepoStatusData,
    RepoRemoveOptions, RepoRemoveData, RepoSyncOptions, RepoSyncData,
    GitSummaryType, GitSummaryStatus, GitSummaryContent, GitSummaryRangeRecord, GitSummaryRecord,
    RepoSummarizeOptions, RepoSummarizeData, PendingSummaryRequest, PendingSummariesData, DismissPendingData
} from './types.js'

export { memoryFilterSchema, memorySearchSchema } from './db/memory-browser.js'
