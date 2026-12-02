import React, { useMemo } from "react"
import { Marked, type Tokens } from "marked"
import hljs from "highlight.js"

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function safeHref(href: string | null | undefined): string {
  if (!href) return "#"
  const trimmed = href.trim()
  if (/^(https?:|mailto:)/i.test(trimmed)) return escapeHtml(trimmed)
  return "#"
}

function highlightCode(source: string, rawLang: string | undefined): { html: string; label: string } {
  const lang = (rawLang || "").trim().split(/\s+/)[0].toLowerCase()
  try {
    if (lang && hljs.getLanguage(lang)) {
      return { html: hljs.highlight(source, { language: lang, ignoreIllegals: true }).value, label: lang }
    }
    if (source.length <= 20_000 && source.trim().length > 0) {
      const auto = hljs.highlightAuto(source)
      return { html: auto.value, label: lang || auto.language || "text" }
    }
  } catch {
    // fall back to escaped plain text
  }
  return { html: escapeHtml(source), label: lang || "text" }
}

function renderMarkdownSafe(source: string, copyLabel: string): string {
  const instance = new Marked({
    gfm: true,
    breaks: true,
  })

  instance.use({
    renderer: {
      html(token: Tokens.HTML | Tokens.Tag) {
        return escapeHtml(token.text)
      },
      code(token: Tokens.Code) {
        const { html, label } = highlightCode(token.text, token.lang)
        const encoded = encodeURIComponent(token.text)
        return (
          `<div class="md-code-block">` +
          `<div class="md-code-header">` +
          `<span>${escapeHtml(label)}</span>` +
          `<button type="button" class="md-copy-btn" data-copy-code="${encoded}">${escapeHtml(copyLabel)}</button>` +
          `</div>` +
          `<pre><code class="hljs">${html}</code></pre>` +
          `</div>`
        )
      },
      link(token: Tokens.Link) {
        const href = safeHref(token.href)
        const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : ""
        const inner = this.parser.parseInline(token.tokens)
        return `<a href="${href}" data-external-href="${href}"${titleAttr}>${inner}</a>`
      },
    },
  })

  const rendered = instance.parse(source || "")
  return typeof rendered === "string" ? rendered : ""
}

interface MarkdownViewProps {
  text: string
  copyLabel: string
  copiedLabel: string
  onCopied?: (msg: string) => void
}

export const MarkdownView: React.FC<MarkdownViewProps> = ({ text, copyLabel, copiedLabel, onCopied }) => {
  const html = useMemo(() => renderMarkdownSafe(text, copyLabel), [text, copyLabel])

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (!target) return

    const copyBtn = target.closest<HTMLButtonElement>("[data-copy-code]")
    if (copyBtn) {
      const encoded = copyBtn.getAttribute("data-copy-code") || ""
      try {
        const raw = decodeURIComponent(encoded)
        void window.agentLink.copyText(raw).then(() => {
          const prev = copyBtn.textContent
          copyBtn.textContent = copiedLabel
          onCopied?.(copiedLabel)
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = prev || copyLabel
          }, 1500)
        })
      } catch {
        // ignore malformed payload
      }
      return
    }

    const link = target.closest<HTMLAnchorElement>("a[data-external-href]")
    if (link) {
      event.preventDefault()
      const href = link.getAttribute("data-external-href")
      if (href && /^https?:/i.test(href)) {
        void window.agentLink.openExternal(href)
      }
    }
  }

  return <div className="md-content" onClick={handleClick} dangerouslySetInnerHTML={{ __html: html }} />
}
