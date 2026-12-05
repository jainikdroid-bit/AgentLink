import React, { useId, useMemo, useRef, useState } from "react"
import { Check, ChevronDown, ChevronRight, Cpu, Search, X } from "lucide-react"
import { t, type Lang } from "../i18n"
import { desktopModelKey, groupDesktopModels, type PickerModel } from "../lib/model-picker"
import "./DesktopModelPicker.css"

type Props = {
  lang: Lang
  models: readonly PickerModel[]
  selectedKey: string
  onSelect: (key: string) => void
}

export function DesktopModelPicker({ lang, models, selectedKey, onSelect }: Props) {
  const ru = lang === "ru"
  const title = ru ? "Выбрать модель" : "Choose a model"
  const searchLabel = ru ? "Поиск моделей и провайдеров" : "Search models and providers"
  const defaultLabel = t(lang, "defaultModel")
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(() => new Set())
  const groupResults = useMemo(() => groupDesktopModels(models, lang, query), [models, lang, query])
  const selected = models.find((model) => desktopModelKey(model) === selectedKey)
  const selectedText = selected ? selected.name : defaultLabel
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const dialogID = useId()
  const queryActive = query.trim().length > 0

  function open() {
    setQuery("")
    setExpanded(new Set())
    setSearchCollapsed(new Set())
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal()
      search.current?.focus()
    }
  }

  function close() {
    dialog.current?.close()
    trigger.current?.focus()
  }

  function select(key: string) {
    onSelect(key)
    close()
  }

  return (
    <>
      <button ref={trigger} className="select desktop-model-trigger" type="button" onClick={open} aria-haspopup="dialog"
        aria-controls={dialogID} title={title + (selected ? ": " + selected.providerName + " / " + selected.name : "")}
        aria-label={title + ": " + selectedText + (selected ? " (" + selected.providerName + ")" : "")}>
        <Cpu size={13} aria-hidden="true" />
        <span>{selectedText}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      <dialog ref={dialog} className="desktop-model-dialog" id={dialogID} aria-labelledby={dialogID + "-title"}
        onCancel={(event) => { event.preventDefault(); close() }}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey) event.stopPropagation()
        }}
        onClick={(event) => { if (event.target === event.currentTarget) close() }}>
        <div className="desktop-model-panel">
          <header className="desktop-model-head">
            <h2 id={dialogID + "-title"}>{title}</h2>
            <button type="button" className="btn btn-icon btn-ghost" onClick={close}
              aria-label={ru ? "Закрыть список моделей" : "Close model picker"} title={ru ? "Закрыть (Esc)" : "Close (Esc)"}>
              <X size={17} aria-hidden="true" />
            </button>
          </header>
          <label className="desktop-model-search">
            <Search size={16} aria-hidden="true" />
            <input ref={search} aria-label={searchLabel} placeholder={searchLabel} value={query} type="search" autoComplete="off"
              onChange={(event) => { setQuery(event.currentTarget.value); setSearchCollapsed(new Set()) }} />
          </label>
          <div className="desktop-model-list">
            {!queryActive && (
              <button type="button" className="desktop-model-option desktop-model-default" onClick={() => select("")}
                aria-pressed={!selectedKey}>
                <span>{defaultLabel}</span>{!selectedKey && <Check size={16} aria-hidden="true" />}
              </button>
            )}
            {groupResults.map((group, index) => {
              const show = queryActive ? !searchCollapsed.has(group.id) : expanded.has(group.id)
              const groupID = dialogID + "-group-" + index
              return (
                <section key={group.id} className="desktop-model-group" aria-labelledby={groupID + "-heading"}>
                  <button type="button" id={groupID + "-heading"} className="desktop-model-provider"
                    aria-expanded={show} aria-controls={groupID}
                    onClick={() => {
                      const update = queryActive ? setSearchCollapsed : setExpanded
                      update((old) => {
                        const next = new Set(old)
                        if (next.has(group.id)) next.delete(group.id)
                        else next.add(group.id)
                        return next
                      })
                    }}>
                    {show ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                    <strong>{group.name}</strong>
                    {group.local && <small className="desktop-model-source">{ru ? "Локальный" : "Local"}</small>}
                    <small className="desktop-model-total">{group.models.length}</small>
                  </button>
                  <ul id={groupID} className="desktop-model-options" hidden={!show}>
                    {show && group.models.map((model) => {
                      const key = desktopModelKey(model)
                      return (
                        <li key={key}>
                          <button type="button" className="desktop-model-option" aria-pressed={key === selectedKey} onClick={() => select(key)}
                            title={model.name !== model.modelID ? model.modelID : undefined}>
                            <span>{model.name}</span>{key === selectedKey && <Check size={16} aria-hidden="true" />}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
            {groupResults.length === 0 && <p className="desktop-model-empty" role="status">{queryActive
              ? (ru ? "По запросу ничего не найдено." : "No models match your search.")
              : (ru ? "Нет доступных моделей. Проверь подключение к серверу." : "No models are available. Check the server connection.")}</p>}
          </div>
        </div>
      </dialog>
    </>
  )
}
