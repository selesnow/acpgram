// Что стоит за кнопкой списка в /git (файл, ветка, репозиторий, место публикации).
// Кнопка не должна ссылаться на номер в списке: список перерисовывается, и старая кнопка указала бы на другой элемент —
// для «Отменить изменения» это значило бы потерю не того файла. Поэтому каждому элементу при показе выдаётся ключ,
// который больше никогда не повторяется: старая кнопка ведёт либо к тому же элементу, либо никуда («кнопка устарела»).
import { createKeyRegistry } from './keyRegistry.mjs';
import { dialogSlot } from './dialogData.mjs';

const keys = createKeyRegistry({ slot: dialogSlot(), limit: 600, eviction: 'clear', full: true, keyOf: (n) => n.toString(36) });

/** Запоминает значение за кнопкой и возвращает её ключ (короткая строка для callback_data). */
export function remember(st, value) {
  return keys.add(value, st);
}

/** Значение за кнопкой по её ключу или null, если кнопка устарела. */
export const recall = (st, key) => keys.get(key, st) ?? null;

/** Сколько кнопок диалога сейчас помнится. */
export const keyCount = (st) => keys.size(st);
