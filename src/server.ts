// Memoria HTTP Server
// Serves the MemoriaCore API over HTTP (node:http, zero extra deps)
// Default port: 3917 (override with MEMORIA_PORT env var)
// Default host: 127.0.0.1 (override with --host or MEMORIA_HOST; --ui always binds 127.0.0.1)
//
// Routes (the list below IS the inventory — it previously carried a hand-maintained count that had
// drifted to "12" while listing 19):
//   GET  /v1/health
//   GET  /v1/stats
//   GET  /v1/telemetry/recall?window=P7D&limit=100&zero_utility=true
//   GET  /v1/brief?project=&days=30&top_k=10   → BriefData + rendered markdown; never writes BRIEF.md
//   POST /v1/remember              body: SessionData JSON
//   POST /v1/recall                body: RecallFilter JSON
//   POST /v1/recall/:id/outcome    body: { signal, utility_score?, used? }  (UFL write-back)
//   POST /v1/sources               body: { filePath, type?, title?, scope? }
//   GET  /v1/sources?type=&scope=&limit=
//   POST /v1/wiki/build
//   POST /v1/wiki/file-query       body: { query, title, kind?, scope?, top_k?, ... }
//   POST /v1/wiki/lint             body: { stale_days?, limit? } (empty body allowed)
//   GET  /v1/sessions/:id/summary
//   POST /v1/repos                 body: { path, name?, default_branch?, scan_history?, history_limit? }
//   GET  /v1/repos
//   GET  /v1/repos/:ref/status
//   POST /v1/repos/:ref/sync       body: { generate_summaries?, dry_run?, force_summary?, from?, to? } (empty ok; 409 repository_sync_busy, issue-33)
//   POST /v1/repos/:ref/summarize  body: { branch?, range?, merge?, tag?, type?, force?, promote? } (empty ok)
//   GET  /v1/repos/:ref/summaries/pending?with_diff=true&limit=20
//   POST /v1/repos/:ref/summaries/:summaryId   body: §7.5 summary payload (agent write-back)
//   POST /v1/repos/:ref/summaries/:summaryId/dismiss   (issue-21; 409 if enriched or already in recall)
//   POST /v1/repos/:ref/summaries/dismiss      body: { types: GitSummaryType[] } (required, non-empty)

import http from 'node:http'
import { BlockList, isIP } from 'node:net'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import { MemoriaCore } from './core/index.js'
import { renderBrief, resolveMemoriaPaths, existsSync, isValidTopK, TOP_K_RANGE } from './core/index.js'
import type { IncomingMessage, ServerResponse } from 'node:http'

const DEFAULT_PORT = 3917

// Cap request body size to avoid unbounded memory growth from a malicious/oversized
// payload. Override with MEMORIA_MAX_BODY_BYTES (bytes); falls back to 1 MiB.
function resolveMaxBodyBytes(): number {
    const raw = process.env.MEMORIA_MAX_BODY_BYTES
    const parsed = raw ? Number(raw) : NaN
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1024 * 1024
}
const MAX_BODY_BYTES = resolveMaxBodyBytes()

// ─── Request body schemas (validate at the HTTP boundary; unknown → parse) ──────
// Known fields are type-checked; extra fields pass through for forward compatibility.

const recallModeSchema = z.enum(['keyword', 'tree', 'hybrid', 'vector'])

const rememberSchema = z
    .object({
        id: z.string().optional(),
        timestamp: z.string().optional(),
        project: z.string().optional(),
        scope: z.string().optional(),
        summary: z.string().optional(),
        events: z
            .array(z.object({
                id: z.string().optional(),
                timestamp: z.string().optional(),
                type: z.string().optional(),
                event_type: z.string().optional(),
                content: z.unknown().optional(),
                metadata: z.unknown().optional()
            }).passthrough())
            .optional()
    })
    .passthrough()

// issue-43: same rule as the CLI's --top-k (isValidTopK); the message names the range.
const topKSchema = z.number().refine(isValidTopK, { message: `must be ${TOP_K_RANGE}` })

const recallSchema = z
    .object({
        query: z.string(),
        project: z.string().optional(),
        scope: z.string().optional(),
        top_k: topKSchema.optional(),
        time_window: z.string().optional(),
        mode: recallModeSchema.optional(),
        include_superseded: z.boolean().optional()  // issue-5: default hides superseded memories
    })
    .passthrough()

const sourcesSchema = z
    .object({
        filePath: z.string(),
        type: z.enum(['note', 'article', 'document']).optional(),
        title: z.string().optional(),
        scope: z.string().optional()
    })
    .passthrough()

const fileQuerySchema = z
    .object({
        query: z.string(),
        title: z.string(),
        kind: z.enum(['synthesis', 'comparison']).optional(),
        scope: z.string().optional(),
        top_k: topKSchema.optional(),
        time_window: z.string().optional(),
        mode: recallModeSchema.optional()
    })
    .passthrough()

const wikiLintSchema = z
    .object({
        stale_days: z.number().optional(),
        limit: z.number().optional()
    })
    .passthrough()

const recallOutcomeSchema = z
    .object({
        signal: z.string(),
        utility_score: z.number().optional(),
        used: z.boolean().optional(),
        hits: z
            .array(z.object({ id: z.string(), utility_score: z.number() }).passthrough())
            .optional()
    })
    .passthrough()

const repoAddSchema = z
    .object({
        path: z.string(),
        name: z.string().optional(),
        default_branch: z.string().optional(),
        scan_history: z.boolean().optional(),
        history_limit: z.number().int().positive().optional()
    })
    .passthrough()

const repoSyncSchema = z
    .object({
        generate_summaries: z.boolean().optional(), // §20: false → skip summary planning
        dry_run: z.boolean().optional(),
        force_summary: z.boolean().optional(),
        from: z.string().optional(),
        to: z.string().optional()
    })
    .passthrough()

const repoSummarizeSchema = z
    .object({
        branch: z.string().optional(),
        range: z.string().optional(),
        merge: z.string().optional(),
        tag: z.string().optional(),
        type: z.enum(['commit_range', 'branch', 'merge', 'release']).optional(),
        force: z.boolean().optional(),
        promote: z.boolean().optional()
    })
    .passthrough()

// types is validated by the core (parseDismissTypes) so CLI and HTTP share one rule.
const repoDismissPendingSchema = z.object({ types: z.unknown().optional() }).passthrough()

// Reads the request body, capped at MAX_BODY_BYTES. On overflow it sends a 413 itself
// (the caller must NOT write another response) and rejects with { statusCode: 413,
// responded: true }. Remaining inbound data is drained and discarded — memory stays
// bounded — so the client reliably receives the 413 instead of a connection reset.
function readBody(req: IncomingMessage, res: ServerResponse): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        let size = 0
        let overflowed = false
        req.on('data', (c: Buffer) => {
            if (overflowed) return
            size += c.length
            if (size > MAX_BODY_BYTES) {
                overflowed = true
                sendError(res, 413, `Request body exceeds ${MAX_BODY_BYTES} bytes`)
                reject(Object.assign(new Error('Request body too large'), { statusCode: 413, responded: true }))
                req.resume() // drain and discard the rest so the socket closes cleanly
                return
            }
            chunks.push(c)
        })
        req.on('end', () => { if (!overflowed) resolve(Buffer.concat(chunks).toString('utf8')) })
        req.on('error', (err) => { if (!overflowed) reject(err) })
    })
}

function send(res: ServerResponse, status: number, body: unknown): void {
    const json = JSON.stringify(body, null, 2)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(json)
}

function sendError(res: ServerResponse, status: number, message: string): void {
    send(res, status, { ok: false, error: message })
}

function formatZodError(error: z.ZodError): string {
    return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
}

// Map git-integration error codes (spec §24) onto HTTP statuses.
function gitErrorStatus(error?: string): number {
    if (!error) return 500
    // First: the message embeds the repository name, which may itself contain another code.
    if (error.startsWith('repository_sync_busy')) return 409
    if (error.includes('not_found')) return 404
    if (error.startsWith('invalid summary payload') || error.startsWith('invalid --range') ||
        error.startsWith('invalid dismiss types')) return 400
    if (error.includes('summary_not_pending') || error.includes('summary_already_promoted')) return 409
    if (error.includes('not_a_git_repository') || error.includes('identity_mismatch') ||
        error.includes('repository_disabled') || error.includes('unborn_branch')) return 422
    return 500
}

/**
 * Read a JSON request body and validate it against a Zod schema. Sends a 400 and
 * returns null on invalid JSON or schema failure; otherwise returns the parsed value.
 * When allowEmpty is set, an empty body validates as `{}`.
 */
async function readValidatedBody<S extends z.ZodTypeAny>(
    req: IncomingMessage,
    res: ServerResponse,
    schema: S,
    opts: { allowEmpty?: boolean } = {}
): Promise<z.infer<S> | null> {
    let raw: string
    try {
        raw = await readBody(req, res)
    } catch (error) {
        // readBody already sent the 413 response on overflow; just stop here.
        if (error && typeof error === 'object' && (error as { responded?: boolean }).responded) {
            return null
        }
        throw error
    }
    let value: unknown
    if (!raw.trim()) {
        if (!opts.allowEmpty) {
            sendError(res, 400, 'Invalid JSON body')
            return null
        }
        value = {}
    } else {
        try {
            value = JSON.parse(raw)
        } catch {
            sendError(res, 400, 'Invalid JSON body')
            return null
        }
    }
    const result = schema.safeParse(value)
    if (!result.success) {
        sendError(res, 400, `Invalid request body: ${formatZodError(result.error)}`)
        return null
    }
    return result.data
}

// ─── Request guard (issue-51) ──────────────────────────────────────────────────
// Plain mode has no authentication, so a web page open in a browser on this machine must not be able
// to drive it. Three checks run before routing, none of which reads the body:
//   - any Origin header → 403. Browsers attach Origin to every cross-origin write (fetch, no-cors fetch,
//     form posts), while the SDK, the adapters and curl never send one (issue-51 step 1 probe).
//   - bound to loopback, a Host whose name is not localhost / 127.0.0.1 / [::1] / the bound address → 403.
//     That is what stops DNS rebinding, whose same-origin GETs carry no Origin and whose Host is always
//     the attacker's domain name. Only the name is compared, so port forwarding to another local port
//     keeps working (TBD-9); the port must still be digits. The bound address is accepted so the URL
//     serve prints works on any loopback bind (TBD-10). A non-loopback bind is deliberate exposure
//     (containers connect by service name), so Host is not checked there.
//   - a POST with a body must be application/json → 415, so any cross-origin write would need a CORS
//     preflight, which this server never answers.
export type RequestFacts = {
    method: string
    origin?: string
    host?: string
    contentType?: string
    hasBody: boolean
    /** True when the server is bound to a loopback address, or its address is unknown (see bindFacts). */
    checkHost: boolean
    /** The bound address as a Host name (IPv6 in brackets), accepted besides localhost / 127.0.0.1 / [::1]. */
    boundHost?: string
}

export type RequestRejection = { status: 403 | 415; error: string }

const LOCAL_HOST_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

// The bound address is accepted as Node spells it, which is what serve prints, and as the URL standard
// spells it, which is the Host that fetch (the SDK, the adapters) and browsers send for the printed URL:
// http://[::ffff:127.0.0.1]:P goes out as [::ffff:7f00:1]:P (review-365e8d3). Both are the same IP
// literal, which no attacker page can make a browser send. Only the bound address gets this second
// spelling; the Host name itself is never normalized, so 127.1 or [0:0:0:0:0:0:0:1] stay refused.
function acceptedHostNames(boundHost: string | undefined): string[] {
    const names = new Set(LOCAL_HOST_NAMES)
    if (boundHost !== undefined) {
        names.add(boundHost.toLowerCase())
        try {
            names.add(new URL(`http://${boundHost}`).hostname)
        } catch {
            // not a valid URL host: Node's spelling alone
        }
    }
    return [...names]
}

// Host is `name` or `name:digits`, the name an IPv6 literal in brackets or anything without a colon.
// The port is not compared; the name is compared as text, case-insensitively.
function isLocalHostHeader(host: string, boundHost: string | undefined): boolean {
    const match = /^(\[[^\]]*\]|[^:]*)(?::\d+)?$/.exec(host)
    if (!match) return false
    return acceptedHostNames(boundHost).includes(match[1].toLowerCase())
}

function isJsonContentType(contentType: string | undefined): boolean {
    return contentType !== undefined && contentType.split(';')[0].trim().toLowerCase() === 'application/json'
}

export function checkRequest(facts: RequestFacts): RequestRejection | null {
    if (facts.origin !== undefined) {
        return { status: 403, error: `Forbidden: cross-origin request rejected; requests with an Origin header (${JSON.stringify(facts.origin)}) are not accepted, send the request without Origin from a non-browser client` }
    }
    if (facts.checkHost && facts.host !== undefined && !isLocalHostHeader(facts.host, facts.boundHost)) {
        return { status: 403, error: `Forbidden: Host header ${JSON.stringify(facts.host)} does not name this server; while bound to loopback only the host names ${acceptedHostNames(facts.boundHost).join(', ')} are accepted (any port)` }
    }
    if (facts.method === 'POST' && facts.hasBody && !isJsonContentType(facts.contentType)) {
        return { status: 415, error: `Unsupported Media Type: a POST body must be sent with Content-Type: application/json (got ${facts.contentType === undefined ? 'none' : JSON.stringify(facts.contentType)})` }
    }
    return null
}

// Decided from the headers so the guard never reads (or waits for) the body.
export function requestHasBody(headers: http.IncomingHttpHeaders): boolean {
    if (headers['transfer-encoding'] !== undefined) return true
    const length = Number(headers['content-length'] ?? 0)
    return Number.isFinite(length) && length > 0
}

// Takes server.address(), so the Host check follows where the server actually listens rather than
// what a caller meant to pass. The bound address is kept in the form Node reports it, which is the
// form serve prints (serveUrl); other spellings of the same address are not normalized (TBD-10).
// An unknown address (not listening, or a pipe) keeps the check on.
export function bindFacts(address: string | AddressInfo | null): Pick<RequestFacts, 'checkHost' | 'boundHost'> {
    if (address === null || typeof address === 'string') return { checkHost: true }
    if (!isLoopbackHost(address.address)) return { checkHost: false }
    return { checkHost: true, boundHost: isIP(address.address) === 6 ? `[${address.address}]` : address.address }
}

function requestFacts(req: IncomingMessage, server: http.Server): RequestFacts {
    return {
        method: req.method ?? 'GET',
        origin: req.headers.origin,
        host: req.headers.host,
        contentType: req.headers['content-type'],
        hasBody: requestHasBody(req.headers),
        ...bindFacts(server.address())
    }
}

export function createServer(core: MemoriaCore): http.Server {
    const server = http.createServer(async (req, res) => {
        const rejection = checkRequest(requestFacts(req, server))
        if (rejection) {
            req.resume() // discard any body so the connection stays usable
            sendError(res, rejection.status, rejection.error)
            return
        }

        const method = req.method ?? 'GET'
        const rawUrl = req.url ?? '/'
        const parsedUrl = new URL(rawUrl, 'http://localhost')
        const pathname = parsedUrl.pathname

        try {
            // GET /v1/health
            if (method === 'GET' && pathname === '/v1/health') {
                const result = await core.health()
                send(res, result.ok ? 200 : 503, result)
                return
            }

            // GET /v1/stats
            if (method === 'GET' && pathname === '/v1/stats') {
                const result = await core.stats()
                send(res, result.ok ? 200 : 500, result)
                return
            }

            // GET /v1/telemetry/recall
            if (method === 'GET' && pathname === '/v1/telemetry/recall') {
                const window = parsedUrl.searchParams.get('window') ?? undefined
                const limitRaw = parsedUrl.searchParams.get('limit')
                const limit = limitRaw ? Number(limitRaw) : undefined
                if (limitRaw && !Number.isFinite(limit)) {
                    sendError(res, 400, 'Invalid limit query param; expected number')
                    return
                }
                const zeroUtility = parsedUrl.searchParams.get('zero_utility') === 'true'
                const result = await core.recallTelemetry({ window, limit, zeroUtility })
                send(res, result.ok ? 200 : 500, result)
                return
            }

            // GET /v1/brief  (issue-13)
            //
            // Returns the structured brief AND the rendered markdown in one envelope. Returning only
            // `BriefData` would push every caller into re-implementing `renderBrief` — and the caller
            // that needs this endpoint wants the markdown itself, to inject at session start. A second
            // renderer living outside this repo is a replica free to drift from the one the CLI uses,
            // which is the failure mode issue-10 and the bump-version recipe were both instances of.
            //
            // Deliberately does NOT write `<knowledge>/BRIEF.md` the way the CLI does: in the sidecar
            // deployment this endpoint exists for, that path is the *server* container's filesystem,
            // not the agent's, so writing it would produce a file nobody reads.
            if (method === 'GET' && pathname === '/v1/brief') {
                const project = parsedUrl.searchParams.get('project') ?? undefined
                const daysRaw = parsedUrl.searchParams.get('days')
                const topKRaw = parsedUrl.searchParams.get('top_k')
                const days = daysRaw === null ? undefined : Number(daysRaw)
                const topK = topKRaw === null ? undefined : Number(topKRaw)
                if (days !== undefined && (!Number.isFinite(days) || days <= 0)) {
                    sendError(res, 400, 'Invalid days query param; expected a positive number')
                    return
                }
                if (topK !== undefined && !isValidTopK(topK)) {
                    sendError(res, 400, `Invalid top_k query param; expected ${TOP_K_RANGE}`)
                    return
                }
                const result = await core.brief({ project, days, topK })
                if (!result.ok || !result.data) {
                    send(res, 500, result)
                    return
                }
                send(res, 200, { ...result, data: { ...result.data, markdown: renderBrief(result.data) } })
                return
            }

            // POST /v1/remember
            if (method === 'POST' && pathname === '/v1/remember') {
                const body = await readValidatedBody(req, res, rememberSchema)
                if (body === null) return
                const result = await core.remember(body as Parameters<typeof core.remember>[0])
                send(res, result.ok ? 200 : 500, result)
                return
            }

            // POST /v1/recall
            if (method === 'POST' && pathname === '/v1/recall') {
                const body = await readValidatedBody(req, res, recallSchema)
                if (body === null) return
                const result = await core.recall(body as Parameters<typeof core.recall>[0])
                send(res, result.ok ? 200 : 500, result)
                return
            }

            if (method === 'POST' && pathname === '/v1/sources') {
                const body = await readValidatedBody(req, res, sourcesSchema)
                if (body === null) return
                const result = await core.addSource(body as Parameters<typeof core.addSource>[0])
                send(res, result.ok ? 200 : 500, result)
                return
            }

            if (method === 'GET' && pathname === '/v1/sources') {
                const type = parsedUrl.searchParams.get('type') ?? undefined
                const scope = parsedUrl.searchParams.get('scope') ?? undefined
                const limitRaw = parsedUrl.searchParams.get('limit')
                const limit = limitRaw ? Number(limitRaw) : undefined
                if (limitRaw && !Number.isFinite(limit)) {
                    sendError(res, 400, 'Invalid limit query param; expected number')
                    return
                }
                const result = await core.listSources({ type, scope, limit })
                send(res, result.ok ? 200 : 500, result)
                return
            }

            if (method === 'POST' && pathname === '/v1/wiki/build') {
                const result = await core.buildWiki()
                send(res, result.ok ? 200 : 500, result)
                return
            }

            if (method === 'POST' && pathname === '/v1/wiki/file-query') {
                const body = await readValidatedBody(req, res, fileQuerySchema)
                if (body === null) return
                const result = await core.fileQuery(body as Parameters<typeof core.fileQuery>[0])
                send(res, result.ok ? 200 : 500, result)
                return
            }

            if (method === 'POST' && pathname === '/v1/wiki/lint') {
                const body = await readValidatedBody(req, res, wikiLintSchema, { allowEmpty: true })
                if (body === null) return
                const result = await core.wikiLint(body as Parameters<typeof core.wikiLint>[0])
                send(res, result.ok ? 200 : 500, result)
                return
            }

            // POST /v1/recall/:id/outcome  (UFL utility feedback write-back)
            const outcomeMatch = /^\/v1\/recall\/([^/]+)\/outcome$/.exec(pathname)
            if (method === 'POST' && outcomeMatch) {
                const body = await readValidatedBody(req, res, recallOutcomeSchema)
                if (body === null) return
                const recallId = decodeURIComponent(outcomeMatch[1])
                const result = await core.recordRecallOutcome(recallId, body as Parameters<typeof core.recordRecallOutcome>[1])
                send(res, result.ok ? 200 : 500, result)
                return
            }

            // GET /v1/sessions/:id/summary
            const sessionMatch = /^\/v1\/sessions\/([^/]+)\/summary$/.exec(pathname)
            if (method === 'GET' && sessionMatch) {
                const sessionId = decodeURIComponent(sessionMatch[1])
                const result = await core.summarizeSession(sessionId)
                send(res, result.ok ? 200 : (result.error?.includes('not found') ? 404 : 500), result)
                return
            }

            // ─── Git-Aware Memory (docs/issues/issue-1) ─────────────────────

            if (method === 'POST' && pathname === '/v1/repos') {
                const body = await readValidatedBody(req, res, repoAddSchema)
                if (body === null) return
                const result = await core.repoAdd({
                    path: body.path,
                    name: body.name,
                    defaultBranch: body.default_branch,
                    scanHistory: body.scan_history,
                    historyLimit: body.history_limit
                })
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            if (method === 'GET' && pathname === '/v1/repos') {
                const result = await core.repoList()
                send(res, result.ok ? 200 : 500, result)
                return
            }

            const repoStatusMatch = /^\/v1\/repos\/([^/]+)\/status$/.exec(pathname)
            if (method === 'GET' && repoStatusMatch) {
                const result = await core.repoStatus(decodeURIComponent(repoStatusMatch[1]))
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            const repoSyncMatch = /^\/v1\/repos\/([^/]+)\/sync$/.exec(pathname)
            if (method === 'POST' && repoSyncMatch) {
                const body = await readValidatedBody(req, res, repoSyncSchema, { allowEmpty: true })
                if (body === null) return
                const result = await core.repoSync(decodeURIComponent(repoSyncMatch[1]), {
                    noSummary: body.generate_summaries === false,
                    dryRun: body.dry_run,
                    forceSummary: body.force_summary,
                    from: body.from,
                    to: body.to
                })
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            const repoSummarizeMatch = /^\/v1\/repos\/([^/]+)\/summarize$/.exec(pathname)
            if (method === 'POST' && repoSummarizeMatch) {
                const body = await readValidatedBody(req, res, repoSummarizeSchema, { allowEmpty: true })
                if (body === null) return
                const result = await core.repoSummarize(decodeURIComponent(repoSummarizeMatch[1]), body)
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            const repoPendingMatch = /^\/v1\/repos\/([^/]+)\/summaries\/pending$/.exec(pathname)
            if (method === 'GET' && repoPendingMatch) {
                const limitRaw = parsedUrl.searchParams.get('limit')
                const limit = limitRaw ? Number(limitRaw) : undefined
                if (limitRaw && (!Number.isFinite(limit) || (limit as number) <= 0)) {
                    sendError(res, 400, 'Invalid limit query param; expected positive number')
                    return
                }
                const result = await core.repoPendingSummaries(decodeURIComponent(repoPendingMatch[1]), {
                    includeDiff: parsedUrl.searchParams.get('with_diff') === 'true',
                    limit
                })
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            // issue-21 dismiss routes: keep BEFORE the write-back route, whose `/summaries/:id`
            // pattern would otherwise read `dismiss` as a summary id.
            const repoDismissPendingMatch = /^\/v1\/repos\/([^/]+)\/summaries\/dismiss$/.exec(pathname)
            if (method === 'POST' && repoDismissPendingMatch) {
                const body = await readValidatedBody(req, res, repoDismissPendingSchema, { allowEmpty: true })
                if (body === null) return
                const result = await core.repoDismissPending(decodeURIComponent(repoDismissPendingMatch[1]), body.types)
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            const repoDismissMatch = /^\/v1\/repos\/([^/]+)\/summaries\/([^/]+)\/dismiss$/.exec(pathname)
            if (method === 'POST' && repoDismissMatch) {
                const result = await core.repoDismissSummary(
                    decodeURIComponent(repoDismissMatch[1]),
                    decodeURIComponent(repoDismissMatch[2])
                )
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            // Agent write-back: keep AFTER the /summaries/pending route so 'pending' never
            // matches as a summary id.
            const repoSubmitMatch = /^\/v1\/repos\/([^/]+)\/summaries\/([^/]+)$/.exec(pathname)
            if (method === 'POST' && repoSubmitMatch) {
                const raw = await readBody(req, res).catch((error) => {
                    if (error && typeof error === 'object' && (error as { responded?: boolean }).responded) return null
                    throw error
                })
                if (raw === null) return
                let payload: unknown
                try {
                    payload = JSON.parse(raw)
                } catch {
                    sendError(res, 400, 'Invalid JSON body')
                    return
                }
                const result = await core.repoSubmitSummary(
                    decodeURIComponent(repoSubmitMatch[1]),
                    decodeURIComponent(repoSubmitMatch[2]),
                    payload
                )
                send(res, result.ok ? 200 : gitErrorStatus(result.error), result)
                return
            }

            sendError(res, 404, `Not found: ${method} ${rawUrl}`)
        } catch (error) {
            sendError(res, 500, error instanceof Error ? error.message : String(error))
        }
    })
    return server
}

export type ServeHostSource = 'flag' | 'env' | 'default'

const DEFAULT_HOST = '127.0.0.1'

// issue-50: the address `serve` binds. Precedence matches the port's: --host, then a non-empty
// MEMORIA_HOST (compose files often leave it blank), then 127.0.0.1. Only IP literals are accepted so
// that DNS never decides what the unauthenticated API is exposed on. --ui stays on 127.0.0.1 because
// its router requires Host to be 127.0.0.1:{port}; MEMORIA_HOST is ignored there so a container's
// setting cannot stop the workspace from starting.
export function resolveServeHost(input: { flag?: string; env?: string; ui?: boolean }): { host: string; source: ServeHostSource } {
    if (input.ui) {
        if (input.flag !== undefined) throw new Error(`--ui 只監聽 127.0.0.1，不接受 --host（收到 ${JSON.stringify(input.flag)}）`)
        return { host: DEFAULT_HOST, source: 'default' }
    }
    if (input.flag === undefined && !input.env) return { host: DEFAULT_HOST, source: 'default' }
    const source = input.flag !== undefined ? 'flag' : 'env'
    const host = input.flag ?? input.env ?? ''
    if (isIP(host) === 0) {
        throw new Error(`${hostSourceLabel(source)} 的值 ${JSON.stringify(host)} 不是 IP 位址（只接受 IP 字面值，例如 127.0.0.1、0.0.0.0、::1）`)
    }
    return { host, source }
}

function hostSourceLabel(source: ServeHostSource): string {
    return source === 'flag' ? '--host' : source === 'env' ? 'MEMORIA_HOST' : '預設值'
}

const LOOPBACK = new BlockList()
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4')
LOOPBACK.addAddress('::1', 'ipv6')

export function isLoopbackHost(host: string): boolean {
    const family = isIP(host)
    if (family === 0) return false
    try {
        return LOOPBACK.check(host, family === 6 ? 'ipv6' : 'ipv4')
    } catch {
        return false
    }
}

export function serveUrl(host: string, port: number): string {
    return `http://${isIP(host) === 6 ? `[${host}]` : host}:${port}`
}

// Printed on stderr (also in --json mode, so stdout stays pure JSON) whenever the bind address is
// reachable from beyond this machine.
export function nonLoopbackWarning(host: string, port: number): string | undefined {
    if (isLoopbackHost(host)) return undefined
    return `⚠️  Memoria 監聽 ${serveUrl(host, port)}：這個位址沒有認證，連得到的人都能讀寫記憶。只在受信任的網路（例如容器網路）開放。`
}

export async function startServer(port?: number, memoriaHomeOverride?: string, options: { ui?: boolean; host?: string } = {}): Promise<{ server: http.Server; port: number; host: string }> {
    const paths = resolveMemoriaPaths(memoriaHomeOverride)
    const core = new MemoriaCore(paths)
    const actualPort = port ?? Number(process.env.MEMORIA_PORT ?? DEFAULT_PORT)
    // Resolved here, like the port, so `setup --serve` picks up MEMORIA_HOST without its own flag.
    const { host, source } = resolveServeHost({ flag: options.host, env: process.env.MEMORIA_HOST, ui: options.ui })

    if (!Number.isInteger(actualPort) || actualPort < 0 || actualPort > 65535) throw new Error('Invalid port; expected 0–65535')
    let server: http.Server
    if (options.ui) {
        if (!existsSync(paths.dbPath)) throw new Error('Memory is not initialized. Run memoria init with the intended MEMORIA_HOME first.')
        const readiness = await core.memoryFacets()
        const readable = await core.listMemories({page_size:1})
        if (!readiness.ok || !readable.ok) throw new Error('Memory schema is not initialized or readable. Run memoria doctor, then memoria init with the intended MEMORIA_HOME.')
        const { createUiRouter } = await import('./ui/router.js')
        const route = await createUiRouter(core)
        server = http.createServer((req, res) => { void route(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end() }) })
    } else server = createServer(core)
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        const ready = () => { server.off('error', reject); resolve() }
        server.listen(actualPort, host, ready)
    }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') throw new Error(`Port ${actualPort} is in use. Stop that process or choose --port.`)
        if (error.code === 'EADDRNOTAVAIL') throw new Error(`${hostSourceLabel(source)} 的值 ${JSON.stringify(host)} 無法監聽：這台機器沒有這個位址`)
        throw error
    })

    const address = server.address() as AddressInfo
    return { server, port: address.port, host: address.address }
}
