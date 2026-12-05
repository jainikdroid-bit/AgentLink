import { isLocalProvider } from "../../../src/lib/model-source.ts"

export type PickerModel = {
  providerID: string
  providerName: string
  providerLocal?: boolean
  modelID: string
  name: string
}

export type ModelGroup<T extends PickerModel = PickerModel> = {
  id: string
  name: string
  local: boolean
  models: T[]
}

export function desktopModelKey(model: PickerModel) {
  return model.providerID + "::" + model.modelID
}

export function groupDesktopModels<T extends PickerModel>(models: readonly T[], lang: string, search = ""): ModelGroup<T>[] {
  const groups = new Map<string, ModelGroup<T>>()
  const collator = new Intl.Collator(lang, { sensitivity: "base", numeric: true })
  const words = search.toLocaleLowerCase(lang).trim().split(/\s+/).filter(Boolean)
  const seen = new Set<string>()
  for (const model of models) {
    const key = desktopModelKey(model)
    if (seen.has(key)) continue
    seen.add(key)
    const provider = model.providerName.trim() || model.providerID
    const searchable = [provider, model.providerID, model.name, model.modelID].join(" ").toLocaleLowerCase(lang)
    if (!words.every((word) => searchable.includes(word))) continue
    let group = groups.get(model.providerID)
    if (!group) {
      group = {
        id: model.providerID,
        name: provider,
        local: model.providerLocal ?? isLocalProvider(model.providerID),
        models: [],
      }
      groups.set(model.providerID, group)
    }
    group.models.push(model)
  }
  return [...groups.values()].sort((a, b) =>
    Number(b.local) - Number(a.local) || collator.compare(a.name, b.name) || collator.compare(a.id, b.id))
}
