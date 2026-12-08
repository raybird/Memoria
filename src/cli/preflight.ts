import fs from 'node:fs/promises'
import path from 'node:path'
import { existsSync } from '../core/index.js'
import type { RuntimeLayout } from './runtime.js'

export type PreflightCheck = { id: string; status: 'pass' | 'fail'; detail: string; fix?: string }

/** Whether `version` (as in `process.versions.node`) meets the supported floor: 22.16, the first
 *  release whose node:sqlite has FTS5 and the busy timeout option (issue-46). */
export function nodeVersionCheck(version: string): PreflightCheck {
    const [major = 0, minor = 0] = version.split('.').map(Number)
    const ok = major > 22 || (major === 22 && minor >= 16)
    return {
        id: 'node_version',
        status: ok ? 'pass' : 'fail',
        detail: `v${version}`,
        fix: ok ? undefined : 'Install Node.js >= 22.16 via nvm/fnm: https://github.com/nvm-sh/nvm'
    }
}

export async function runPreflight(
    memoriaHome: string,
    layout: RuntimeLayout
): Promise<{ ok: boolean; checks: PreflightCheck[] }> {
    const checks: PreflightCheck[] = []

    checks.push(nodeVersionCheck(process.versions.node))

    if (layout.canSelfInstallDeps) {
        try {
            const { execSync } = await import('node:child_process')
            const pnpmVer = execSync('pnpm --version', { stdio: 'pipe' }).toString().trim()
            checks.push({ id: 'pnpm', status: 'pass', detail: pnpmVer })
        } catch {
            checks.push({
                id: 'pnpm',
                status: 'fail',
                detail: 'not found',
                fix: 'Install pnpm: npm install -g pnpm'
            })
        }
    } else {
        checks.push({ id: 'pnpm', status: 'pass', detail: 'not required in installed mode' })
    }

    const probePath = existsSync(memoriaHome) ? memoriaHome : path.dirname(memoriaHome)

    try {
        const { statfs } = await import('node:fs/promises')
        const st = await statfs(probePath)
        const availMB = Math.floor((st.bavail * st.bsize) / (1024 * 1024))
        checks.push({
            id: 'disk_space',
            status: availMB >= 100 ? 'pass' : 'fail',
            detail: `${availMB}MB available`,
            fix: availMB < 100 ? 'Free up disk space.' : undefined
        })
    } catch {
        checks.push({ id: 'disk_space', status: 'pass', detail: 'unknown (skipping check)' })
    }

    try {
        const testPath = path.join(probePath, `.memoria_preflight_${Date.now()}`)
        await fs.writeFile(testPath, '')
        await fs.unlink(testPath)
        checks.push({ id: 'write_permission', status: 'pass', detail: memoriaHome })
    } catch {
        checks.push({
            id: 'write_permission',
            status: 'fail',
            detail: `Cannot write to ${memoriaHome}`,
            fix: `Fix permissions: chmod u+w "${memoriaHome}"`
        })
    }

    return { ok: checks.every((c) => c.status === 'pass'), checks }
}
