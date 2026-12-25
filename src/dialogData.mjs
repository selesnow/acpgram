// Данные фич, привязанные к диалогу: фича заводит свой слот и хранит в нём то, что нужно только ей, не расширяя общее
// состояние. Остановка бота и отзыв доступа вызывают dropDialogData — слоты освобождают начатое (onDrop).
// Модуль не зависит от бота.

const slots = new Set();

/** @param {{onDrop?: ((value: any, st: any) => void) | null}} [options] */
export function dialogSlot({ onDrop = null } = {}) {
  const values = new WeakMap();
  const slot = {
    /** @returns {any} значение диалога или null */
    get: (st) => values.get(st) ?? null,
    set(st, value) {
      if (value == null) values.delete(st);
      else values.set(st, value);
      return value;
    },
    ensure: (st, create) => values.get(st) ?? slot.set(st, create()),
    drop(st) {
      const value = values.get(st);
      if (value === undefined) return;
      values.delete(st);
      onDrop?.(value, st);
    },
  };
  slots.add(slot);
  return slot;
}

export function dropDialogData(st) {
  for (const slot of slots) slot.drop(st);
}
