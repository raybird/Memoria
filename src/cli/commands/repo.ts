import path from 'node:path'
import fs from 'node:fs/promises'
import type { Command } from 'commander'
import { contextBaseOf, type MemoriaCore, type GitSummaryType } from '../../core/index.js'

async function readJsonPayload(file?: string): Promise<unknown> {
    if (file && file !== '-') {
        return JSON.parse(await fs.readFile(path.resolve(file), 'utf8'))
    }
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function shortSha(sha?: string): string {
    return sha ? sha.slice(0, 8) : '-'
}

/** shortSha for a revision that may carry a suffix, such as a merge's `<sha>^1` context base.
 *  The hex run is matched whole, so a SHA-256 repository's 64-character ids shorten the same way. */
function shortRev(rev: string | null | undefined): string {
    return rev ? rev.replace(/^[0-9a-f]+/, (sha) => sha.slice(0, 8)) : '-'
}

/** Shared by the numeric flags on this command (`--history-limit`, `--limit`). */
function parsePositiveInt(raw: string | undefined, flag: string): number | undefined {
    if (raw === undefined) return undefined
    const value = Number(raw)
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`Invalid ${flag} '${raw}'. Use a positive number`)
    }
    return value
}

export function registerRepoCommand(program: Command, core: MemoriaCore): void {
    const repoCommand = program
        .command('repo')
        .description('Manage git repositories observed by Memoria (read-only scanning)')

    repoCommand
        .command('add')
        .description('Register a local git repository for observation')
        .argument('<path>', 'Path inside the git repository')
        .option('--name <name>', 'Display name (defaults to the repository directory name)')
        .option('--default-branch <branch>', 'Override the detected default branch')
        .option('--scan-history', 'Scan full history on first sync (Phase 2)')
        .option('--history-limit <n>', 'Cap the initial history scan (Phase 2)')
        .option('--json', 'Machine-readable JSON output')
        .action(async (repoPath: string, options: {
            name?: string; defaultBranch?: string; scanHistory?: boolean; historyLimit?: string; json?: boolean
        }) => {
            const historyLimit = parsePositiveInt(options.historyLimit, '--history-limit')
            const result = await core.repoAdd({
                path: path.resolve(repoPath),
                name: options.name,
                defaultBranch: options.defaultBranch,
                scanHistory: options.scanHistory,
                historyLimit
            })
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const d = result.data!
                console.log(`${d.created ? '✓ 已註冊 repository' : '✓ repository 已存在（更新狀態）'}: ${d.repository.id}`)
                console.log(`- name: ${d.repository.name}`)
                console.log(`- path: ${d.instance.local_path}`)
                console.log(`- branch: ${d.worktree.current_branch ?? '(detached)'} @ ${shortSha(d.worktree.current_head_sha)}`)
                console.log(`- status: ${d.repository.status}`)
                if (d.initial_scan) {
                    console.log(`- initial scan: commits=${d.initial_scan.new_commits} refs=${d.initial_scan.new_refs} tags=${d.initial_scan.new_tags}`)
                    for (const warning of d.initial_scan.warnings) console.log(`  ⚠ ${warning}`)
                }
            }
        })

    repoCommand
        .command('sync')
        .description('Incrementally scan a repository for new commits, refs, and tags')
        .argument('<repository>', 'Repository id, name, or local path')
        .option('--dry-run', 'Report what would be recorded without writing anything')
        .option('--no-summary', 'Skip summary planning for this sync')
        .option('--force-summary', 'Summarize even ranges the trivial filter would skip')
        .option('--from <sha>', 'Also summarize an explicit range: base sha (requires --to)')
        .option('--to <sha>', 'Also summarize an explicit range: head sha (requires --from)')
        .option('--json', 'Machine-readable JSON output')
        .action(async (ref: string, options: {
            dryRun?: boolean; summary?: boolean; forceSummary?: boolean; from?: string; to?: string; json?: boolean
        }) => {
            if ((options.from && !options.to) || (!options.from && options.to)) {
                throw new Error('--from and --to must be used together')
            }
            const result = await core.repoSync(ref, {
                dryRun: options.dryRun,
                noSummary: options.summary === false,
                forceSummary: options.forceSummary,
                from: options.from,
                to: options.to
            })
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const d = result.data!
                console.log(`✓ sync ${d.dry_run ? '(dry-run) ' : ''}完成: ${d.repository_id} (${d.scan_run_id})`)
                console.log(`- head: ${shortSha(d.previous_head)} → ${shortSha(d.current_head)}`)
                console.log(`- new: commits=${d.new_commits} refs=${d.new_refs} tags=${d.new_tags} events=${d.events_created} summaries=${d.summaries_created}`)
                if (d.dry_run) {
                    for (const event of d.dry_run.events) console.log(`  · would create event: ${event.type}${event.ref ? ` (${event.ref})` : ''}`)
                }
                for (const warning of d.warnings) console.log(`  ⚠ ${warning}`)
            }
        })

    repoCommand
        .command('list')
        .description('List repositories registered with Memoria')
        .option('--json', 'Machine-readable JSON output')
        .action(async (options: { json?: boolean }) => {
            const result = await core.repoList()
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const items = result.data ?? []
                console.log(`📦 Repositories: ${items.length}`)
                for (const item of items) {
                    const parts = [
                        `${item.repository.id}: ${item.repository.name}`,
                        `path=${item.instance?.local_path ?? '-'}`,
                        `branch=${item.worktree?.current_branch ?? '-'}`,
                        `head=${shortSha(item.worktree?.current_head_sha)}`,
                        `last_scan=${item.worktree?.last_scanned_at ?? 'never'}`,
                        `status=${item.repository.status}`
                    ]
                    console.log(`- ${parts.join(' | ')}`)
                }
            }
        })

    repoCommand
        .command('status')
        .description('Show registry + live git state of a repository')
        .argument('<repository>', 'Repository id, name, or local path')
        .option('--json', 'Machine-readable JSON output')
        .action(async (ref: string, options: { json?: boolean }) => {
            const result = await core.repoStatus(ref)
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const d = result.data!
                console.log(`📦 ${d.repository.name} (${d.repository.id})`)
                console.log(`- status: ${d.repository.status}`)
                console.log(`- remote: ${d.repository.normalized_remote_url ?? '-'}`)
                console.log(`- root commit: ${shortSha(d.repository.root_commit_sha)}`)
                console.log(`- default branch: ${d.repository.default_branch ?? '-'}`)
                console.log(`- path: ${d.instance?.local_path ?? '-'} (available=${d.instance?.is_available ?? false})`)
                console.log(`- last observed: ${d.worktree?.current_branch ?? '-'} @ ${shortSha(d.worktree?.current_head_sha)} | last_scan=${d.worktree?.last_scanned_at ?? 'never'}`)
                if (d.live) {
                    console.log(`- live: ${d.live.current_branch ?? '(detached)'} @ ${shortSha(d.live.head_sha)} | dirty=${d.live.working_tree_dirty} | head_moved=${d.live.head_moved_since_last_seen}${d.live.is_shallow ? ' | shallow' : ''}`)
                } else {
                    console.log('- live: unavailable (path missing or not a git repository — use `repo relocate`)')
                }
            }
        })

    repoCommand
        .command('summarize')
        .description('Generate summaries for a branch/range/merge/tag, or process pending events')
        .argument('<repository>', 'Repository id, name, or local path')
        .option('--branch <branch>', 'Summarize merge-base(default, branch)..branch')
        .option('--range <range>', 'Summarize an explicit <base>..<head> range')
        .option('--merge <sha>', 'Summarize a merge commit')
        .option('--tag <tag>', 'Summarize a release tag')
        .option('--type <type>', 'Summary type label for --range; comma list for --dismiss-pending: commit_range|branch|merge|release')
        .option('--force', 'Bypass the trivial-change filter')
        .option('--promote', 'Promote resulting summaries to memory (Phase 5)')
        .option('--pending', 'List summaries awaiting agent enrichment (with rebuilt context)')
        .option('--with-diff', 'Include the full diff in --pending context (default: messages + file list only)')
        .option('--limit <n>', 'Max pending summaries returned by --pending (default: 20)')
        .option('--submit <summaryId>', 'Write back an agent-generated summary payload')
        .option('--file <path>', 'JSON payload file for --submit (default: stdin, "-" for stdin)')
        .option('--dismiss <summaryId>', 'Mark a pending summary as reviewed and skipped: not auto-promoted (explicit --promote still can), not counted as 待增強')
        .option('--dismiss-pending', 'Dismiss every pending summary of the --type list (--type required); ones already in recall are skipped')
        .option('--json', 'Machine-readable JSON output')
        .action(async (ref: string, options: {
            branch?: string; range?: string; merge?: string; tag?: string; type?: string
            force?: boolean; promote?: boolean; pending?: boolean; withDiff?: boolean; limit?: string
            submit?: string; file?: string; json?: boolean; dismiss?: string; dismissPending?: boolean
        }) => {
            if (options.dismiss) {
                const result = await core.repoDismissSummary(ref, options.dismiss)
                if (!result.ok) throw new Error(result.error)
                if (options.json) {
                    console.log(JSON.stringify(result))
                } else {
                    console.log(`✓ 已略過摘要: ${result.data!.summary.id} [${result.data!.summary.summary_type}]`)
                }
                return
            }
            if (options.dismissPending) {
                const types = options.type ? options.type.split(',').map((t) => t.trim()).filter(Boolean) : []
                const result = await core.repoDismissPending(ref, types)
                if (!result.ok) throw new Error(result.error)
                if (options.json) {
                    console.log(JSON.stringify(result))
                } else {
                    console.log(`✓ 已略過 ${result.data!.dismissed} 筆 pending 摘要 (${types.join(', ')})`)
                    if (result.data!.skipped_promoted > 0) {
                        console.log(`  ⚠ ${result.data!.skipped_promoted} 筆已用 --promote 進入記憶，未略過`)
                    }
                }
                return
            }
            if (options.pending) {
                const result = await core.repoPendingSummaries(ref, {
                    includeDiff: options.withDiff,
                    limit: parsePositiveInt(options.limit, '--limit')
                })
                if (!result.ok) throw new Error(result.error)
                if (options.json) {
                    console.log(JSON.stringify(result))
                } else {
                    const requests = result.data?.requests ?? []
                    console.log(`📝 Pending summaries: ${requests.length}`)
                    for (const request of requests) {
                        console.log(`- ${request.summary_id} [${request.summary_type}] ${shortRev(contextBaseOf(request.summary_type, request.range.base_sha ?? null, request.range.head_sha))}..${shortSha(request.range.head_sha)} | files=${request.context.diffstat.files} (+${request.context.diffstat.additions}/-${request.context.diffstat.deletions})`)
                    }
                    if (requests.length > 0) {
                        if (!options.withDiff) console.log('提示: context 不含 diff，需要完整 diff 請加 --with-diff')
                        console.log(`提示: repo summarize <repository> --submit <summaryId> --file <payload.json>`)
                    }
                }
                return
            }
            if (options.submit) {
                const payload = await readJsonPayload(options.file)
                const result = await core.repoSubmitSummary(ref, options.submit, payload)
                if (!result.ok) throw new Error(result.error)
                if (options.json) {
                    console.log(JSON.stringify(result))
                } else {
                    const s = result.data!.summary
                    console.log(`✓ 已寫回摘要: ${s.id} (generator=${s.generator}, status=${s.status})`)
                    console.log(`- ${s.title}`)
                    const d = result.data!
                    if (d.promotion === 'promoted') console.log('- 已進入 recall')
                    else if (d.promotion === 'updated') console.log('- 已更新 recall 的內容')
                    else if (d.promotion === 'already_promoted') console.log('- 先前已進入 recall，這次沒有更動')
                    else if (d.promotion === 'not_eligible') console.log('- 不符促升條件，沒有進入 recall')
                    else console.log(`⚠ 促升失敗，recall 沒有跟著這次寫回更新：${d.promotion_error ?? '原因不明'}（摘要已寫入；重送同一份內容會再試）`)
                    if (result.data!.dismissed_covered > 0) {
                        console.log(`- 已略過 ${result.data!.dismissed_covered} 筆被已寫回摘要涵蓋的 commit range 骨架`)
                    }
                }
                return
            }
            const result = await core.repoSummarize(ref, {
                branch: options.branch,
                range: options.range,
                merge: options.merge,
                tag: options.tag,
                type: options.type as GitSummaryType | undefined,
                force: options.force,
                promote: options.promote
            })
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const d = result.data!
                console.log(`✓ summaries created: ${d.created} (returned ${d.summaries.length})`)
                for (const s of d.summaries) {
                    console.log(`- ${s.id} [${s.summary_type}] ${s.title} | importance=${s.importance} status=${s.status}`)
                }
                for (const warning of d.warnings) console.log(`  ⚠ ${warning}`)
            }
        })

    repoCommand
        .command('relocate')
        .description('Re-bind a repository to a new local path (same history required)')
        .argument('<repository>', 'Repository id, name, or old local path')
        .argument('<new-path>', 'New local path of the clone')
        .option('--json', 'Machine-readable JSON output')
        .action(async (ref: string, newPath: string, options: { json?: boolean }) => {
            const result = await core.repoRelocate(ref, path.resolve(newPath))
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const d = result.data!
                console.log(`✓ 已重新綁定: ${d.repository.id}`)
                console.log(`- path: ${d.instance?.local_path}`)
            }
        })

    repoCommand
        .command('remove')
        .description('Stop observing a repository (memories/summaries kept unless flags say otherwise)')
        .argument('<repository>', 'Repository id, name, or local path')
        .option('--delete-observations', 'Also delete raw git observations (commits/refs/events/scan runs)')
        .option('--delete-summaries', 'Also delete generated summaries and checkpoints')
        .option('--delete-memories', 'Also delete promoted memories (must be explicit)')
        .option('--json', 'Machine-readable JSON output')
        .action(async (ref: string, options: {
            deleteObservations?: boolean; deleteSummaries?: boolean; deleteMemories?: boolean; json?: boolean
        }) => {
            const result = await core.repoRemove(ref, {
                deleteObservations: options.deleteObservations,
                deleteSummaries: options.deleteSummaries,
                deleteMemories: options.deleteMemories
            })
            if (!result.ok) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const d = result.data!
                console.log(`✓ 已停止掃描: ${d.repository_id} (status=${d.status})`)
                console.log(`- deleted: observations=${d.deleted.observations} summaries=${d.deleted.summaries} memories=${d.deleted.memories}`)
            }
        })
}
