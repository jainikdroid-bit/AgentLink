// i18next setup. Kept separate from locale-resolve.ts (the pure, testable
// piece) because this module pulls in expo-localization + i18next, which
// have no resolver outside Metro/RN — the same split used for buildAuth()
// in auth.ts and the settings store's clamp/merge helpers.
import i18next from "i18next"
import { initReactI18next } from "react-i18next"
import * as Localization from "expo-localization"
import en from "./en.json"
import zhHans from "./zh-Hans.json"
import ru from "./ru.json"
import es from "./es.json"
import de from "./de.json"
import fr from "./fr.json"
import pt from "./pt.json"
import ja from "./ja.json"
import ko from "./ko.json"
import uk from "./uk.json"
import tr from "./tr.json"
import { resolveLocale, FALLBACK_LOCALE, type LocalePreference } from "./locale-resolve"

import { hardwareText } from "./hardware"

const resources = {
  en: { translation: { ...en, hardware: hardwareText["en"] } },
  "zh-Hans": { translation: { ...zhHans, hardware: hardwareText["zh-Hans"] } },
  ru: { translation: { ...ru, hardware: hardwareText["ru"] } },
  es: { translation: { ...es, hardware: hardwareText["es"] } },
  de: { translation: { ...de, hardware: hardwareText["de"] } },
  fr: { translation: { ...fr, hardware: hardwareText["fr"] } },
  pt: { translation: { ...pt, hardware: hardwareText["pt"] } },
  ja: { translation: { ...ja, hardware: hardwareText["ja"] } },
  ko: { translation: { ...ko, hardware: hardwareText["ko"] } },
  uk: { translation: { ...uk, hardware: hardwareText["uk"] } },
  tr: { translation: { ...tr, hardware: hardwareText["tr"] } },
}

/** Device locale tags in priority order, e.g. ["zh-Hans-CN", "en-US"]. */
export function deviceLocaleTags(): string[] {
  return Localization.getLocales().map((locale) => locale.languageTag)
}

i18next.use(initReactI18next).init({
  resources,
  lng: resolveLocale("system", deviceLocaleTags()),
  fallbackLng: FALLBACK_LOCALE,
  interpolation: { escapeValue: false }, // React already escapes output
})

/** Apply a locale preference immediately. Persisting it is the caller's job. */
export function setAppLocale(preference: LocalePreference): void {
  const resolved = resolveLocale(preference, deviceLocaleTags())
  if (i18next.language !== resolved) i18next.changeLanguage(resolved)
}

export default i18next
