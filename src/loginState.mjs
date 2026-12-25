// Идущий вход из бота: процесс CLI, ожидаемый ответ агента и решение пользователя. Ведёт его loginUi.mjs;
// состояние диалогов отменяет вход при смене режима, отзыве доступа и остановке бота.
import { log } from './log.mjs';
import { dialogSlot } from './dialogData.mjs';

export const loginSlot = dialogSlot({
  onDrop(login, st) {
    if (login.timer) clearTimeout(login.timer);
    try {
      login.decide?.({ action: 'cancel' });
      login.cancel?.();
      login.agent?.close();
    } catch {
      /* процесс мог завершиться сам */
    }
    log('начатый вход отменён | пользователь', st.userId, '| движок', login.engineId);
  },
});
