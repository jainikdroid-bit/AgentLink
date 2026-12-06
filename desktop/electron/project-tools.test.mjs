import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, describe, it } from "node:test"
import {
  DEFAULT_PROMPT_TEMPLATES,
  fetchUrlText,
  htmlToReadableText,
  MAX_FETCH_URL_BYTES,
  PromptTemplateStore,
  readProjectRules,
  resolveRuleFilePath,
  searchProjectFiles,
  writeProjectRules,
} from "./project-tools.ts"

const tempDirs = []
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentlink-projtools-"))
  tempDirs.push(dir)
  return dir
}

after(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe("project-tools: project rules read/write & path traversal protection", () => {
  it("reads and writes allowlisted rule files including .github/copilot-instructions.md", () => {
    const dir = makeTempDir()
    const initial = readProjectRules({ dir })
    assert.equal(initial.ok, true)
    assert.equal(initial.files.length, 5)
    assert.ok(initial.files.every((f) => f.exists === false))

    const w1 = writeProjectRules({ dir, fileName: "AGENTS.md", text: "# Rules\nKeep it clean.\n" })
    assert.equal(w1.ok, true)
    const w2 = writeProjectRules({
      dir,
      fileName: ".github/copilot-instructions.md",
      text: "Always write unit tests.",
    })
    assert.equal(w2.ok, true)

    const afterWrite = readProjectRules({ dir })
    assert.equal(afterWrite.ok, true)
    const agents = afterWrite.files.find((f) => f.fileName === "AGENTS.md")
    const copilot = afterWrite.files.find((f) => f.fileName === ".github/copilot-instructions.md")
    assert.equal(agents?.exists, true)
    assert.equal(agents?.text, "# Rules\nKeep it clean.\n")
    assert.equal(copilot?.exists, true)
    assert.equal(copilot?.text, "Always write unit tests.")
  })

  it("shares a handoff note through the selected project without changing AGENTS.md", () => {
    const dir = makeTempDir()
    const otherDir = makeTempDir()
    const fileName = ".agentlink-handoff.md"
    const note = "## Done\nChecked the build.\n## Next\nRun the smoke test."
    assert.equal(writeProjectRules({ dir, fileName, text: note }).ok, true)
    const files = readProjectRules({ dir }).files
    assert.equal(files.find((f) => f.fileName === fileName)?.text, note)
    assert.equal(files.find((f) => f.fileName === "AGENTS.md")?.exists, false)
    assert.equal(readProjectRules({ dir: otherDir }).files.find((f) => f.fileName === fileName)?.exists, false)
  })

  it("reads only the requested note and rejects oversized handoff attachments", () => {
    const dir = makeTempDir()
    const fileName = ".agentlink-handoff.md"
    const request = { dir, fileName }
    assert.equal(writeProjectRules({ ...request, text: "Ready for review" }).ok, true)
    assert.deepEqual(readProjectRules(request).files, [{ fileName, exists: true, text: "Ready for review" }])
    assert.equal(writeProjectRules({ ...request, text: "я".repeat(4097) }).ok, true)
    assert.equal(readProjectRules(request).ok, false)
  })

  it("blocks path traversal and non-allowlisted filenames", () => {
    const dir = makeTempDir()
    const forbidden = [
      "../AGENTS.md",
      "..\\CLAUDE.md",
      "../../etc/passwd",
      ".github/../package.json",
      "package.json",
      "C:\\Windows\\win.ini",
      "/etc/hosts",
    ]
    for (const bad of forbidden) {
      assert.throws(() => resolveRuleFilePath(dir, bad))
      const res = writeProjectRules({ dir, fileName: bad, text: "pwned" })
      assert.equal(res.ok, false)
    }
  })
})

describe("project-tools: fetchUrlText scheme guard, HTML stripping, and 200 KiB cap", () => {
  it("blocks file:// and non-http(s) URLs", async () => {
    for (const bad of [
      "file:///C:/Windows/System32/drivers/etc/hosts",
      "javascript:alert(1)",
      "ftp://example.com/file.txt",
      "data:text/plain;base64,aGVsbG8=",
    ]) {
      const res = await fetchUrlText({ url: bad }, async () => {
        throw new Error("fetch must not be called for disallowed scheme")
      })
      assert.equal(res.ok, false)
      assert.match(res.error || "", /http:\/\/ and https:\/\//i)
    }
  })

  it("strips script/style/HTML tags into readable text and decodes entities", async () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>AgentLink &amp; OpenCode</title>
          <style>body { color: red; }</style>
        </head>
        <body>
          <script>const secret = "should_not_appear";</script>
          <h1>Hello World</h1>
          <p>Line &lt;one&gt; &quot;quoted&quot;.</p>
          <div>Line two</div>
        </body>
      </html>`

    const parsed = htmlToReadableText(html)
    assert.equal(parsed.title, "AgentLink & OpenCode")
    assert.ok(parsed.text.includes("Hello World"))
    assert.ok(parsed.text.includes('Line <one> "quoted".'))
    assert.ok(parsed.text.includes("Line two"))
    assert.ok(!parsed.text.includes("should_not_appear"))
    assert.ok(!parsed.text.includes("color: red"))

    const res = await fetchUrlText({ url: "https://example.com/docs" }, async () => {
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      })
    })
    assert.equal(res.ok, true)
    assert.equal(res.title, "AgentLink & OpenCode")
    assert.equal(res.truncated, false)
    assert.ok(res.text.includes("Hello World"))
  })

  it("truncates responses larger than 200 KiB", async () => {
    const bigText = "A".repeat(MAX_FETCH_URL_BYTES + 10_000)
    const res = await fetchUrlText({ url: "https://example.com/big.txt" }, async () => {
      return new Response(bigText, {
        status: 200,
        headers: { "content-type": "text/plain" },
      })
    })
    assert.equal(res.ok, true)
    assert.equal(res.truncated, true)
    assert.equal(res.text.length, MAX_FETCH_URL_BYTES)
  })
})

describe("project-tools: searchProjectFiles", () => {
  it("finds matches while skipping node_modules, .git, dist, release, and binaries", () => {
    const dir = makeTempDir()
    const write = (rel, content) => {
      const full = path.join(dir, rel)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, content)
    }

    write("src/app.ts", "const token = 'FIND_ME_TOKEN'\nconsole.log('find_me_token')\n")
    write("node_modules/pkg/index.js", "const x = 'FIND_ME_TOKEN'\n")
    write(".git/config", "FIND_ME_TOKEN\n")
    write("dist/bundle.js", "FIND_ME_TOKEN\n")
    write("dist-electron/main.cjs", "FIND_ME_TOKEN\n")
    write("release/out.txt", "FIND_ME_TOKEN\n")
    write("build/app.txt", "FIND_ME_TOKEN\n")
    write("assets/pic.png", "FIND_ME_TOKEN\n")
    write("src/binary.dat", Buffer.from([0x61, 0x00, ...Buffer.from("FIND_ME_TOKEN")]))

    const res = searchProjectFiles({ dir, query: "FIND_ME_TOKEN" })
    assert.equal(res.ok, true)
    assert.equal(res.truncated, false)
    assert.equal(res.matches.length, 2)
    assert.equal(res.matches[0].file, "src/app.ts")
    assert.equal(res.matches[0].line, 1)
    assert.equal(res.matches[1].line, 2)
  })
})

describe("project-tools: PromptTemplateStore", () => {
  it("returns 5 built-in templates initially and persists edits", () => {
    const dir = makeTempDir()
    const store = new PromptTemplateStore(dir)
    const defaults = store.list()
    assert.equal(defaults.length, DEFAULT_PROMPT_TEMPLATES.length)
    assert.equal(defaults.length, 5)

    const saved = store.save([
      ...defaults,
      { id: "custom-1", title: "My Prompt", text: "Check performance" },
    ])
    assert.equal(saved.length, 6)
    assert.equal(store.list().length, 6)
    assert.equal(store.list()[5].title, "My Prompt")
  })
})
