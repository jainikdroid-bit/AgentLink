import test from "node:test"
import assert from "node:assert/strict"
import { summarizeAudit } from "./check-release-audit.mjs"
const clean=()=>({auditReportVersion:2,vulnerabilities:{},metadata:{vulnerabilities:{info:0,low:0,moderate:0,high:0,critical:0,total:0}}})
function report(name,severity) { const result=clean();result.vulnerabilities[name]={name,severity};result.metadata.vulnerabilities[severity]=1;result.metadata.vulnerabilities.total=1;return result }

test("complete clean npm report accepted",()=>assert.deepEqual(summarizeAudit(clean()).blockers,[]))
test("blocked runtime dependency and no advisory text projection",()=>assert.deepEqual(summarizeAudit(report("electron","high")).blockers,["electron:high"]))
test("moderate reported independently, no blocker by itself",()=>assert.equal(summarizeAudit(report("@scope/sample","moderate")).counts.moderate,1))
test("rejects absent, invalid, inconsistent and server error rather than green",()=>{
  assert.throws(()=>summarizeAudit({}),/complete/)
  assert.throws(()=>summarizeAudit({...clean(),error:{code:"E503"}}),/complete/)
  assert.throws(()=>summarizeAudit(report("bad package name","high")),/invalid/)
  const broken=report("electron","critical");broken.metadata.vulnerabilities.critical=0
  assert.throws(()=>summarizeAudit(broken),/inconsistent/)
})
