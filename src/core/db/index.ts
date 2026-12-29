export { initDatabase } from './schema.js'
export { importSession, listRecentSessions, querySessionSummary } from './session.js'
export { upsertSourceRecord, listSourceRecords } from './source.js'
export {
    upsertWikiPage,
    getWikiPageBySlug,
    listWikiPages,
    queryWikiBuildResult,
    upsertWikiPageSourceLink,
    listWikiPageSourceLinks,
    upsertWikiPageLink,
    listWikiPageLinks,
    upsertWikiQueryArtifact
} from './wiki.js'
export { upsertWikiLintRun, getWikiLintRun, upsertWikiLintFinding, listWikiLintFindings } from './lint.js'
export { syncDailyNote, extractDecisions, extractSkills } from './sync.js'
export { logRecallTelemetry, recordRecallOutcome, queryStats, readMemoryIndexCoverage, queryRecallTelemetry, queryRecallEffectiveness, queryGovernanceReview } from './telemetry.js'
export { runVerify } from './verify.js'
export { runPrune, exportMemory } from './prune-export.js'
export { buildMemoryIndex, dropSessionFromIndex, recallTree, recallKeyword, applyUtilityWeighting, projectHasMemories } from './recall.js'
export {
    registerRepository,
    listRepositories,
    findRepository,
    relocateRepositoryInstance,
    removeRepository,
    resolveProjectForPath
} from './git-repo.js'
export {
    tryAcquireSyncLease,
    renewSyncLease,
    releaseSyncLease,
    peekSyncLease,
    type SyncLease,
    type SyncLeaseHolder
} from './git-sync-lease.js'
export {
    getCurrentRefObservations,
    insertCommits,
    applyRefSnapshot,
    beginScanRun,
    completeScanRun,
    failScanRun,
    updateWorktreeScanState,
    insertGitEvents
} from './git-scan.js'
export {
    listPendingEvents,
    markEvents,
    loadCommitFacts,
    listCurrentTags,
    upsertSummaryRange,
    insertSummaryIfMissing,
    listSummaries,
    getSummaryById,
    submitAgentSummary,
    dismissSummary,
    dismissPendingSummaries
} from './git-summary.js'
export {
    isPromotable,
    promotionExists,
    promoteSummary,
    updatePromotedSummary,
    lookupGitSources
} from './git-promote.js'
export { noteFingerprint, noteExists, discardNewNote, recordNoteProvenance, CLI_NOTE_SOURCE_TYPE } from './memory-note.js'
export { queryBrief, renderBrief } from './brief.js'
export {
    upsertMemoryAttributes,
    getMemoryAttributes,
    loadAttributes,
    loadDurableRefs,
    applyMemoryAttributes,
    loadSupersededRefs,
    attributesTableExists,
    memoryRefExists,
    memoryKeyOf,
    readReplacement,
    recordReplacement,
    undoReplacement,
    normalizeVerifyCommand,
    hasVerifyDurableConflict,
    VERIFY_DURABLE_CONFLICT
} from './memory-attributes.js'
export type { MemoryAttributePatch } from './memory-attributes.js'
export { findSimilarMemories } from './similar-notes.js'
export { countReplaced, queryMemoryHistory } from './memory-history.js'
export { isDroppedBySummary } from './memory-attributes.js'
export type { BriefOptions } from './brief.js'
export { closeAllConnections } from './connection.js'
export { queryMemoryPage, queryMemoryDetail, queryMemoryFacets } from './memory-browser.js'
