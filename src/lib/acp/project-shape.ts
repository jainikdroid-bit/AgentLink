export type ProjectFiles = { ok: true; cwd: string; files: string[]; truncated: boolean }
export type ProjectFile = { ok: true; cwd: string; file: string; text: string }
export type ProjectFailure = "offline" | "access" | "missing" | "changed" | "invalid" | "large" | "notText" | "failed"
export type ProjectRead<T = ProjectFiles | ProjectFile> = { kind: "ok"; value: T } | { kind: ProjectFailure }

const relativeFile = (name: unknown): name is string =>
  typeof name === "string" && !/[\\:\x00-\x1f\x7f]/.test(name) &&
  name.split("/").every(part => !!part && part !== "." && part !== "..")

export function projectPath(bridgeId: string, file?: string) {
  return `/acp/${encodeURIComponent(bridgeId)}/project${file === undefined ? "" : `?file=${encodeURIComponent(file)}`}`
}

export function projectFailure(status: number): ProjectFailure {
  switch (status) {
    case 0: return "offline"
    case 400: return "invalid"
    case 401: case 403: return "access"
    case 404: return "missing"
    case 409: return "changed"
    case 413: return "large"
    case 415: return "notText"
    default: return "failed"
  }
}

export function parseProject(status: number, body: unknown): ProjectRead<ProjectFiles>
export function parseProject(status: number, body: unknown, file: string): ProjectRead<ProjectFile>
export function parseProject(status: number, body: unknown, file?: string): ProjectRead {
  if (status !== 200) return { kind: projectFailure(status) }
  if (!body || typeof body !== "object") return { kind: "failed" }
  const b = body as Record<string, unknown>
  if (b.ok !== true || typeof b.cwd !== "string" || !b.cwd) return { kind: "failed" }
  if (file !== undefined) {
    if (b.file !== file || typeof b.text !== "string") return { kind: "failed" }
    return { kind: "ok", value: { ok: true, cwd: b.cwd, file, text: b.text } }
  }
  if (!Array.isArray(b.files) || !b.files.every(relativeFile) || typeof b.truncated !== "boolean") {
    return { kind: "failed" }
  }
  return { kind: "ok", value: { ok: true, cwd: b.cwd, files: [...new Set<string>(b.files)], truncated: b.truncated } }
}
