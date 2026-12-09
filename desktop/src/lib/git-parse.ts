// EN: Convert Git's machine-readable output into display rows without running commands or opening files.
// RU: Преобразуем машиночитаемый вывод Git в строки интерфейса, не запуская команды и не открывая файлы.
export interface GitChange {
  status: string
  indexStatus: string
  worktreeStatus: string
  path: string
  original?: string
  staged: boolean
  unstaged: boolean
}

// EN: Read porcelain v1 with NUL separators; rename and copy consume an additional original-path record.
// RU: Читаем формат porcelain v1 с нулевыми разделителями. У переименования и копирования исходный путь занимает дополнительную запись.
export function parseGitStatus(raw: string): GitChange[] {
  const rows = raw.split("\0")
  const out: GitChange[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || row.startsWith("##") || row.length < 4) continue
    const status = row.slice(0, 2)
    const filePath = row.slice(3)
    const original = /[RC]/.test(status) ? rows[++i] : undefined
    if (!filePath) continue
    const indexStatus = status[0] || " "
    const worktreeStatus = status[1] || " "
    const isUntracked = status === "??"
    out.push({
      status,
      indexStatus,
      worktreeStatus,
      path: filePath,
      ...(original ? { original } : {}),
      staged: !isUntracked && indexStatus !== " " && indexStatus !== "?",
      unstaged: isUntracked || (worktreeStatus !== " " && worktreeStatus !== ""),
    })
  }
  return out
}

// EN: The branch header may include upstream information or describe an empty repository. Return only the branch label.
// RU: Заголовок может содержать имя удалённой ветки или описывать пустой репозиторий. Возвращаем только имя текущей ветки.
export function parseCurrentBranch(raw: string): string {
  const first = raw.split("\0")[0] || ""
  if (!first.startsWith("## ")) return ""
  const head = first.slice(3).trim()
  if (head.startsWith("No commits yet on ")) return head.slice("No commits yet on ".length)
  const dots = head.indexOf("...")
  return dots >= 0 ? head.slice(0, dots) : head
}

export interface FileTreeNode {
  name: string
  path: string
  type: "dir" | "file"
  children?: FileTreeNode[]
}

// EN: Group repository-relative paths by directory, then sort directories before files at each level.
// RU: Группируем пути относительно репозитория по каталогам. На каждом уровне каталоги идут перед файлами.
export function buildFileTree(files: string[]): FileTreeNode[] {
  const root: FileTreeNode[] = []
  const dirMap = new Map<string, FileTreeNode>()

  for (const rel of files) {
    const parts = rel.split("/").filter(Boolean)
    let parentList = root
    let currentPath = ""

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      currentPath = currentPath ? `${currentPath}/${part}` : part
      const isFile = i === parts.length - 1

      if (isFile) {
        parentList.push({ name: part, path: currentPath, type: "file" })
      } else {
        let dir = dirMap.get(currentPath)
        if (!dir) {
          dir = { name: part, path: currentPath, type: "dir", children: [] }
          dirMap.set(currentPath, dir)
          parentList.push(dir)
        }
        parentList = dir.children!
      }
    }
  }

  const sortNodes = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const node of nodes) {
      if (node.children) sortNodes(node.children)
    }
  }
  sortNodes(root)
  return root
}

export interface DiffLine {
  type: "meta" | "hunk" | "add" | "del" | "context"
  text: string
  oldNum?: number
  newNum?: number
}

// EN: Initialize line counters at every hunk. Additions advance only the new side, deletions only the old side.
// RU: В каждом блоке заново задаём номера строк. Добавление меняет номер только в новой версии, удаление только в старой.
export function parseUnifiedDiff(diffText: string): DiffLine[] {
  if (!diffText.trim()) return []
  const lines = diffText.replace(/\r\n/g, "\n").split("\n")
  const out: DiffLine[] = []
  let oldLine = 0
  let newLine = 0

  for (const line of lines) {
    if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ ")) {
      out.push({ type: "meta", text: line })
      continue
    }
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1])
      newLine = Number(hunkMatch[2])
      out.push({ type: "hunk", text: line })
      continue
    }
    if (line.startsWith("+")) {
      out.push({ type: "add", text: line, newNum: newLine++ })
    } else if (line.startsWith("-")) {
      out.push({ type: "del", text: line, oldNum: oldLine++ })
    } else if (line.startsWith("\\")) {
      out.push({ type: "meta", text: line })
    } else {
      out.push({
        type: "context",
        text: line,
        ...(oldLine > 0 ? { oldNum: oldLine++ } : {}),
        ...(newLine > 0 ? { newNum: newLine++ } : {}),
      })
    }
  }
  return out
}
