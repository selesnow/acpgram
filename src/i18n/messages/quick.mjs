// @ts-check
// Домен словаря: частые запросы приложения (app.json → quickPrompts)
export const messages_quick = {
  'qp.title': { en: '💡 Quick requests — tap a button or just write your own:', ru: '💡 Частые запросы — нажмите кнопку или просто напишите свой:', uk: '💡 Часті запити — натисніть кнопку або просто напишіть свій:' },
  'qp.stale': { en: 'This button is out of date.', ru: 'Эта кнопка устарела.', uk: 'Ця кнопка застаріла.' },
  'qp.updated': { en: 'The quick requests have been updated — here are the new buttons.', ru: 'Частые запросы обновились — вот новые кнопки.', uk: 'Часті запити оновилися — ось нові кнопки.' },
  'qp.askField': { en: '✏️ {field} ({n}/{total}): send the value as a message. Any command cancels the input.', ru: '✏️ {field} ({n}/{total}): пришлите значение сообщением. Любая команда отменит ввод.', uk: '✏️ {field} ({n}/{total}): надішліть значення повідомленням. Будь-яка команда скасує введення.' },
  'app.err.tooMany': { en: 'no more than {max} items are allowed', ru: 'допускается не больше {max} элементов', uk: 'допускається не більше {max} елементів' },
  'app.err.notPrompt': { en: 'a string or an object {"text": …, "label": …} is expected', ru: 'ожидается строка или объект {"text": …, "label": …}', uk: 'очікується рядок або об’єкт {"text": …, "label": …}' },
  'app.err.textRequired': { en: 'specify the request text', ru: 'укажите текст запроса', uk: 'вкажіть текст запиту' },
  'app.err.notString': { en: 'a string or a translation object {"en", "ru", "uk"} is expected', ru: 'ожидается строка или объект переводов {"en", "ru", "uk"}', uk: 'очікується рядок або об’єкт перекладів {"en", "ru", "uk"}' },
  'app.err.tooLong': { en: 'longer than {max} characters', ru: 'длиннее {max} символов', uk: 'довше за {max} символів' },
  'app.err.unknownLang': { en: 'unknown language (en, ru, uk are supported)', ru: 'неизвестный язык (поддерживаются en, ru, uk)', uk: 'невідома мова (підтримуються en, ru, uk)' },
  'app.err.tooManyFields': { en: 'no more than {max} input fields per request', ru: 'не больше {max} полей ввода в запросе', uk: 'не більше {max} полів введення в запиті' },
  'app.err.fieldTooLong': { en: 'a field name is longer than {max} characters', ru: 'название поля длиннее {max} символов', uk: 'назва поля довша за {max} символів' },
};
