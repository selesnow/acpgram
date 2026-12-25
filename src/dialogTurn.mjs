// Жизненный цикл хода и очередь диалога. Поля busy, suppress, turnId, requestId, onUpdate, queued, receiving,
// lastActive и stopTimer меняются только здесь; остальные модули их читают.
// Все переходы синхронные: «занят» должен быть выставлен до первого await вызывающего.

/** Начальные значения полей для нового состояния диалога. */
export const turnFields = () => ({
  busy: false,
  suppress: false, // администратор прервал запрос — итоговый ответ не отправляем
  turnId: null,
  requestId: null,
  onUpdate: null, // обработчик событий текущего запроса
  queued: null, // сообщение, пришедшее во время запроса: уйдёт агенту следующим
  receiving: false, // идёт приём вложений
  lastActive: Date.now(),
  stopTimer: null,
});

export const touch = (st) => {
  st.lastActive = Date.now();
};

/** Диалог занят не ходом агента: загрузка сессии, список команд, отправка заголовка подписки. */
export const occupy = (st) => {
  st.busy = true;
};

export const release = (st) => {
  st.busy = false;
};

export function startTurn(st) {
  st.busy = true;
  st.suppress = false;
  st.turnId = Symbol('turn');
  touch(st);
}

export const listen = (st, onUpdate) => {
  st.onUpdate = onUpdate;
};

export const bindRequest = (st, requestId) => {
  st.requestId = requestId;
};

/** Агент закончил: события и запрос отвязываются, но диалог занят до конца доставки ответа. */
export function closeTurn(st, { clearTimer = clearTimeout } = {}) {
  clearStopTimer(st, { clearTimer });
  st.turnId = null;
  st.onUpdate = null;
  st.requestId = null;
}

export function finishTurn(st) {
  st.busy = false;
  touch(st);
}

/** Прерывает идущий ход без показа ответа; сообщение, ждавшее очереди, не отправляется. */
export function abortTurn(st) {
  if (st.busy) {
    st.suppress = true;
    st.agent?.cancel();
  }
  st.queued = null;
}

/** true — ответ этого хода показывать не нужно (отметка снимается). */
export function consumeSuppressed(st) {
  if (!st.suppress) return false;
  st.suppress = false;
  return true;
}

/** Ставит сообщение в очередь и возвращает прежнее (или null). */
export function putQueued(st, item) {
  const previous = st.queued ?? null;
  st.queued = item;
  return previous;
}

export function takeQueued(st) {
  const item = st.queued ?? null;
  st.queued = null;
  return item;
}

export const setReceiving = (st, receiving) => {
  st.receiving = receiving;
};

export function clearStopTimer(st, { clearTimer = clearTimeout } = {}) {
  if (!st) return;
  if (st.stopTimer) clearTimer(st.stopTimer);
  st.stopTimer = null;
}

/** Закрывает агента, если идущий ход не закончился за ms после остановки. */
export function forceStopAfter(st, { ms = 5000, setTimer = setTimeout, clearTimer = clearTimeout, kill = (agent) => agent.close() } = {}) {
  clearStopTimer(st, { clearTimer });
  if (!st?.busy || !st.agent || st.agent.closed) return () => {};
  const turn = st.turnId;
  st.stopTimer = setTimer(() => {
    st.stopTimer = null;
    if (!st.busy || st.turnId !== turn || !st.agent || st.agent.closed) return;
    kill(st.agent);
  }, ms);
  if (typeof st.stopTimer?.unref === 'function') st.stopTimer.unref();
  return () => clearStopTimer(st, { clearTimer });
}
