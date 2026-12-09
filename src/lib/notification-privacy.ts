type LockState = { preferencesLoaded: boolean; settings: { requireBiometric: boolean } }

// EN: Notification readers and inline action buttons are outside the app lock boundary.
// RU: Содержимое уведомлений и кнопки в них доступны за пределами блокировки приложения.
export function notificationDetailsAllowed(state: LockState): boolean {
  return state.preferencesLoaded === true && state.settings.requireBiometric === false
}

// EN: Construct a new minimal payload rather than copying and trying to remove private fields.
// RU: Собираем минимальный объект с нуля, а не пытаемся удалить личные поля из копии.
export function privateNotificationFields<Category extends string>(category: Category, localizedCategory: string) {
  return { title: "AgentLink", body: localizedCategory, data: { category, privateNotice: true } }
}
