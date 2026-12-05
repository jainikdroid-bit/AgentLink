import { lstat, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const maxReportBytes = 4 * 1024 * 1024
const table = ["info", "low", "moderate", "high", "critical"]
const namePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i
const object = value => Boolean(value && typeof value === "object" && !Array.isArray(value))

export function summarizeAudit(report) {
  if (!object(report) || report.error || report.auditReportVersion !== 2 ||
      !object(report.vulnerabilities) || !object(report.metadata?.vulnerabilities)) {
    throw Error("not a complete npm audit report")
  }
  const counts = Object.fromEntries(table.map(level => [level, 0]))
  const blockers = []
  for (const [name, finding] of Object.entries(report.vulnerabilities)) {
    if (!namePattern.test(name) || !object(finding) || finding.name !== name || !Object.hasOwn(counts, finding.severity)) {
      throw Error("invalid npm audit finding")
    }
    counts[finding.severity]++
    if (finding.severity === "high" || finding.severity === "critical") blockers.push(name + ":" + finding.severity)
  }
  const total = Object.values(counts).reduce((a,b) => a+b, 0)
  if (report.metadata.vulnerabilities.total !== total || table.some(severity => report.metadata.vulnerabilities[severity] !== counts[severity])) {
    throw Error("inconsistent npm audit summary")
  }
  return { counts, blockers: blockers.sort(), total }
}

async function readAudit(path) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size === 0 || stat.size > maxReportBytes) throw Error("audit input is not a bounded regular file")
  return summarizeAudit(JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, "")))
}

export async function checkAudits(desktopPath, androidPath) {
  const [desktop, android] = await Promise.all([readAudit(desktopPath), readAudit(androidPath)])
  return { ok: !desktop.blockers.length && !android.blockers.length, desktop, android }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw Error("usage: node scripts/check-release-audit.mjs <desktop-report.json> <android-report.json>")
    const verdict = await checkAudits(process.argv[2], process.argv[3])
    console.log(JSON.stringify(verdict))
    if (!verdict.ok) process.exitCode = 1
  } catch {
    // Don't relay registry responses, unknown report fields, or paths.
    console.error("Release audit could not be verified. Supply both complete v2 npm audit JSON reports.")
    process.exitCode = 2
  }
}
