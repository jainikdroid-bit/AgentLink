import { matchesSource, type SourceFilter } from "../../lib/model-source.ts"

export interface ModelProvider {
  id: string
  name: string
  local?: boolean
  models: Array<{ id: string; name: string }>
}

export interface ModelItem {
  providerID: string
  providerName: string
  modelID: string
  modelName: string
}

export function selectedModel(providers: readonly ModelProvider[], selected: { providerID: string; modelID: string } | null): ModelItem | null {
  if (!selected) return null
  const provider = providers.find(p => p.id === selected.providerID)
  const model = provider?.models.find(m => m.id === selected.modelID)
  return {
    ...selected,
    providerName: provider?.name || selected.providerID,
    modelName: model?.name || selected.modelID,
  }
}

export function modelSections(providers: readonly ModelProvider[], source: SourceFilter, search: string, expanded: ReadonlySet<string>) {
  const query = search.trim().toLowerCase()
  return providers.filter(p => matchesSource(p, source))
    .map(p => {
      const title = p.name || p.id
      const open = !!query || expanded.has(p.id)
      const match = !query || title.toLowerCase().includes(query) || p.id.toLowerCase().includes(query)
      const models = match ? p.models : p.models.filter(m => m.id.toLowerCase().includes(query) || m.name.toLowerCase().includes(query))
      return {
        key: p.id, title, local: p.local === true, open, count: models.length,
        data: open ? models.map(m => ({ providerID: p.id, providerName: title, modelID: m.id, modelName: m.name || m.id })) : [],
      }
    })
    .filter(s => s.count > 0)
    .sort((a, b) => Number(b.local) - Number(a.local))
}
