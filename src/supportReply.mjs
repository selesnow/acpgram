// Ответ разработчика пользователю через бота (двусторонний /support, этап 5D): разработчик отвечает реплаем на карточку
// обращения в чате поддержки (feedback.escalate), бот пересылает ответ автору обращения. Карточку находит по паре
// (чат, сообщение), которую supportUi сохранил в feedback.tg_chat / tg_message. Чужие реплаи игнорируются.
// Зависимости приходят аргументами (тесты не поднимают бота).

/**
 * @typedef {object} SupportReplyDeps
 * @property {any} db @property {(method: string, body?: any) => Promise<any>} tg
 * @property {(key: string, lang: string, vars?: any) => string} t @property {(userId: number) => string} langOf
 * @property {() => {id: number}} bot @property {(userId: number, kind: string, detail?: any, requestId?: number|null) => void} audit
 * @property {(...a: any[]) => void} log
 */

/** @param {SupportReplyDeps} d */
export function createSupportReply(d) {
  /**
   * Сообщение — ответ на карточку обращения? Тогда ответ уходит пользователю. true — сообщение обработано здесь.
   * @param {any} msg
   */
  async function onSupportReply(msg) {
    const reply = msg?.reply_to_message;
    if (!reply || !msg.chat || !msg.from || msg.from.is_bot) return false;
    if (reply.from?.id !== d.bot().id) return false; // отвечать нужно на сообщение бота
    const row = d.db.feedbackByMessage(msg.chat.id, reply.message_id);
    if (!row || row.user_id === msg.from.id) return false; // не карточка или автор обращения отвечает сам себе
    const userId = row.user_id;
    const lang = d.langOf(userId);
    const head = d.t('support.reply', lang);
    try {
      if (typeof msg.text === 'string' && msg.text.trim()) {
        await d.tg('sendMessage', { chat_id: userId, text: `${head}\n\n${msg.text}` });
      } else {
        // вложение (файл, фото, голосовое): пересылается как есть, без скачивания
        await d.tg('sendMessage', { chat_id: userId, text: head });
        await d.tg('copyMessage', { chat_id: userId, from_chat_id: msg.chat.id, message_id: msg.message_id });
      }
    } catch (e) {
      d.log('ответ разработчика не доставлен | пользователь', userId, ':', /** @type {Error} */ (e).message);
      await d.tg('sendMessage', { chat_id: msg.chat.id, text: d.t('support.reply.fail', d.langOf(msg.from.id)), reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } }).catch(() => {});
      return true;
    }
    // подтверждение доставки: реакция на сообщение разработчика (✅ среди разрешённых Telegram реакций нет — 👌)
    await d.tg('setMessageReaction', { chat_id: msg.chat.id, message_id: msg.message_id, reaction: [{ type: 'emoji', emoji: '👌' }] }).catch(() => {});
    d.audit(userId, 'support_reply', { by: msg.from.id, withFile: !msg.text }, row.request_id ?? null);
    d.log('ответ разработчика доставлен | пользователь', userId, '| от', msg.from.id);
    return true;
  }
  return { onSupportReply };
}
