import { logInfo as _ulogInfo, logError as _ulogError } from '@/lib/logging/core'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ALLOWLIST = new Set([
  'src/app/api/auth/[...nextauth]/route.ts',
  'src/app/api/files/[...path]/route.ts',
  'src/app/api/system/boot-id/route.ts',
])

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? routeFiles(file) : entry.name === 'route.ts' ? [file.split(path.sep).join('/')] : []
  })
}

function main() {
  const files = routeFiles('src/app/api')

  const missing: string[] = []

  for (const file of files) {
    if (ALLOWLIST.has(file)) continue
    const hasApiHandler = readFileSync(file, 'utf8').includes('apiHandler')
    if (!hasApiHandler) {
      missing.push(file)
    }
  }

  if (missing.length > 0) {
    _ulogError('[check-api-handler] missing apiHandler in:')
    for (const file of missing) {
      _ulogError(`- ${file}`)
    }
    process.exit(1)
  }

  _ulogInfo(`[check-api-handler] ok total=${files.length} allowlist=${ALLOWLIST.size}`)
}

main()
