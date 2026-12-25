// Шаблоны из удачных запросов (этап 5C): кнопка «⭐ В мои кнопки» под 👍, личные и общие кнопки, команда /templates.
// Кнопки: tm:n:<запрос> — предложить сохранить; tm:ok / tm:lb / tm:tx:<запрос> — сохранить, ввести подпись, ввести текст;
// tm:no — отмена; tm:l — список; tm:v / tm:rn / tm:d / tm:y / tm:sh:<шаблон> — карточка, переименование, удаление, «сделать общим»;
// tp:<шаблон> — запуск (по id, а не по номеру: список меняется).
// Текст шаблона — исходный запрос пользователя после маскирования секретов. Шаблон — промпт: идёт через агента, как частые запросы.
import { canManageTemplates } from './abilities.mjs';
import { appConfig } from './app/config.mjs';
import { fillPrompt, promptFields } from './app/quickPrompts.mjs';
import { MAX_SHARED, cleanLabel, labelFromText, templateVisibleTo, validateTemplateText } from './app/templates.mjs';
import { audit } from './appAudit.mjs';
import { db, langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { clearPendingInput, isPendingExpired, pendingKindMatches, setPendingInput } from './pendingInput.mjs';
import { dispatchPrompt } from './quickPromptsUi.mjs';
import { secretMasker } from './secretMask.mjs';
import { btnText, cbCtx } from './uiActions.mjs';
import { pinTemplate, runTemplateScript, unpinTemplate } from './pinnedWire.mjs';
import { reserveSlot } from './state.mjs';
import { templateScriptsEnabled, templatesEnabled } from './templatesView.mjs';
import { runTurn } from './turn.mjs';
import { trunc } from './uiShared.mjs';

const KINDS = ['templateLabel', 'templateText', 'templateRename', 'templateRun'];
const RUNTIME_LABEL = { node: 'Node.js', rscript: 'R', python: 'Python' };
/** Шаблоны, для которых сейчас пишется скрипт: второе нажатие не запускает второй служебный ход. */
const pinning = new Set();

const maxPerUser = () => appConfig()?.templates?.maxPerUser ?? 10;

/** Текст запроса пользователя после маскирования секретов; null — запроса нет или он чужой. */
export function requestTextOf(/** @type {number} */ userId, /** @type {number} */ requestId) {
  const req = Number.isInteger(requestId) ? db.requestRow(requestId) : null;
  if (!req || req.user_id !== userId || !String(req.user_text ?? '').trim()) return null;
  const m = secretMasker(userId);
  return m ? m.mask(String(req.user_text)) : String(req.user_text);
}

/**
 * Создаёт личный шаблон из запроса. Подпись по умолчанию — первые слова текста.
 * @returns {{ok: true, id: number, label: string} | {ok: false, error: string, vars?: Record<string, number>}}
 */
export function createFromRequest(/** @type {number} */ userId, /** @type {number} */ requestId, { label = null, text = null } = {}) {
  if (!templatesEnabled(userId)) return { ok: false, error: 'off' };
  const source = text ?? requestTextOf(userId, requestId);
  if (source === null) return { ok: false, error: 'stale' };
  const v = validateTemplateText(source);
  if (!v.ok) return { ok: false, error: v.error };
  // двойное нажатие «Сохранить» или тот же запрос ещё раз — вторая одинаковая кнопка не нужна
  if ((db.listTemplates(userId) ?? []).some((x) => x.text === v.text)) return { ok: false, error: 'dupOwn' };
  if (db.countTemplates(userId) >= maxPerUser()) return { ok: false, error: 'limit', vars: { max: maxPerUser() } };
  const finalLabel = (label && cleanLabel(label)) || labelFromText(v.text);
  const id = db.createTemplate({ ownerId: userId, label: finalLabel, text: v.text, sourceRequest: requestId, createdBy: userId });
  audit(userId, 'template_created', { id }, requestId);
  log('шаблон создан', id, '| пользователь', userId);
  return { ok: true, id, label: finalLabel };
}

/** Копия личного шаблона в общие (только администратор). @returns {{ok: true, id: number, label: string} | {ok: false, error: string, vars?: Record<string, number>}} */
export function shareTemplate(/** @type {number} */ byUserId, /** @type {number} */ id) {
  if (!canManageTemplates(byUserId)) return { ok: false, error: 'denied' };
  const tpl = db.getTemplate(id);
  if (!tpl || tpl.owner_id === null) return { ok: false, error: 'gone' };
  if (db.listSharedTemplates().some((x) => x.text === tpl.text)) return { ok: false, error: 'dup' };
  if (db.countTemplates(null) >= MAX_SHARED) return { ok: false, error: 'sharedLimit', vars: { max: MAX_SHARED } };
  const newId = db.createTemplate({ ownerId: null, label: tpl.label, text: tpl.text, sourceRequest: tpl.source_request, createdBy: byUserId });
  audit(tpl.owner_id, 'template_shared', { id: newId, from: id, by: byUserId });
  log('шаблон сделан общим', newId, '| из', id, '| владелец', tpl.owner_id);
  return { ok: true, id: newId, label: tpl.label };
}

/** Можно ли менять шаблон: владелец или администратор (общие — только администратор). */
const canManage = (/** @type {number} */ userId, /** @type {any} */ tpl) => Boolean(tpl) && (canManageTemplates(userId) || (tpl.owner_id !== null && tpl.owner_id === userId && templatesEnabled(userId)));

const errText = (/** @type {string} */ error, /** @type {string} */ lang, vars = {}) => t(`tpl.err.${error}`, lang, vars);
/** Понятная причина отказа: свои ключи для limit/empty/…, общие для остального. */
const reasonText = (/** @type {{error: string, vars?: any}} */ r, /** @type {string} */ lang) =>
  r.error === 'off' ? t('tpl.off', lang) : r.error === 'stale' ? t('tpl.stale', lang) : r.error === 'gone' ? t('tpl.gone', lang) : errText(r.error, lang, r.vars ?? {});

// ---------- список и карточка ----------

function listView(/** @type {any} */ st, /** @type {string} */ lang) {
  const admin = canManageTemplates(st.userId);
  const mine = admin ? db.listAllTemplates() : db.listTemplates(st.userId);
  const shared = admin ? [] : db.listSharedTemplates();
  const head = admin ? t('tpl.list.titleAdmin', lang, { n: mine.length }) : t('tpl.list.title', lang, { n: mine.length });
  const lines = [head];
  if (!mine.length && !shared.length) lines.push('', t('tpl.list.empty', lang));
  if (shared.length) lines.push('', t('tpl.list.shared', lang), ...shared.map((x) => `👥 ${x.label}`));
  const rows = mine.slice(0, 30).map((x) => [{ text: btnText(`${x.owner_id === null ? '👥' : '⭐'} ${admin && x.owner_id !== null ? `#${x.owner_id} ` : ''}${x.label}`), callback_data: `tm:v:${x.id}` }]);
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

function cardView(/** @type {any} */ st, /** @type {any} */ tpl, /** @type {string} */ lang) {
  const owner = tpl.owner_id === null ? t('tpl.owner.shared', lang) : tpl.owner_id === st.userId ? t('tpl.owner.own', lang) : t('tpl.owner.user', lang, { user: tpl.owner_id });
  const rows = [[{ text: t('tpl.btn.rename', lang), callback_data: `tm:rn:${tpl.id}` }, { text: t('tpl.btn.delete', lang), callback_data: `tm:d:${tpl.id}` }]];
  const script = tpl.owner_id === null ? null : db.getScript('template', tpl.id);
  if (script) rows.push([{ text: t('tpl.btn.unpin', lang), callback_data: `tm:us:${tpl.id}` }, ...(tpl.owner_id === st.userId ? [{ text: t('tpl.btn.testScript', lang), callback_data: `tm:ts:${tpl.id}` }] : [])]);
  else if (tpl.owner_id === st.userId && templateScriptsEnabled(st.userId) && promptFields(tpl.text).length === 0) rows.push([{ text: t('tpl.btn.script', lang), callback_data: `tm:ps:${tpl.id}` }]);
  if (canManageTemplates(st.userId) && tpl.owner_id !== null) rows.push([{ text: t('tpl.btn.share', lang), callback_data: `tm:sh:${tpl.id}` }]);
  rows.push([{ text: t('tpl.btn.back', lang), callback_data: 'tm:l' }]);
  const scriptLine = script ? `\n${t('tpl.script.line', lang, { runtime: RUNTIME_LABEL[/** @type {'node'|'rscript'|'python'} */ (script.runtime)] ?? script.runtime, n: script.failures })}` : '';
  return { text: t('tpl.card', lang, { label: tpl.label, owner: `${owner}${scriptLine}`, text: trunc(tpl.text, 900) }), markup: { inline_keyboard: rows } };
}

/** Команда /templates: свои кнопки (у администратора — все). */
export async function handleTemplates(/** @type {any} */ st) {
  const lang = langOf(st.userId);
  if (!canManageTemplates(st.userId) && !templatesEnabled(st.userId)) return say(st.to, t('tpl.unavailable', lang));
  const v = listView(st, lang);
  return say(st.to, v.text, { reply_markup: v.markup });
}

// ---------- кнопки ----------

const confirmMarkup = (/** @type {number} */ rid, /** @type {string} */ lang, /** @type {boolean} */ withScript = false) => ({
  inline_keyboard: [
    [{ text: t('tpl.btn.ok', lang), callback_data: `tm:ok:${rid}` }],
    ...(withScript ? [[{ text: t('tpl.btn.scriptNew', lang), callback_data: `tm:sc:${rid}` }]] : []),
    [{ text: t('tpl.btn.label', lang), callback_data: `tm:lb:${rid}` }, { text: t('tpl.btn.text', lang), callback_data: `tm:tx:${rid}` }],
    [{ text: t('btn.cancel', lang), callback_data: 'tm:no' }],
  ],
});

/** Колбэки tm:* и tp:*. */
export async function onTemplateCallback(/** @type {any} */ st, /** @type {any} */ cb) {
  const lang = langOf(st.userId);
  const { ack, edit } = cbCtx(st, cb, { alert: true, notModified: true });
  const [head, action, arg] = String(cb.data ?? '').split(':');
  if (head === 'tp') return runTemplate(st, ack, Number(action), lang);

  const num = Number(arg);
  if (action === 'no') {
    await ack();
    clearIfTemplateInput(st);
    return edit(t('tpl.cancelled', lang), { inline_keyboard: [] });
  }
  if (action === 'l') {
    if (!canManageTemplates(st.userId) && !templatesEnabled(st.userId)) return ack(t('tpl.unavailable', lang));
    await ack();
    const v = listView(st, lang);
    return edit(v.text, v.markup);
  }

  // создание из запроса (после 👍)
  if (action === 'n' || action === 'ok' || action === 'lb' || action === 'tx' || action === 'sc') {
    if (!templatesEnabled(st.userId)) return ack(t('tpl.off', lang));
    const text = requestTextOf(st.userId, num);
    if (text === null) return ack(t('tpl.stale', lang));
    if (action === 'n') {
      const v = validateTemplateText(text);
      if (db.countTemplates(st.userId) >= maxPerUser()) return ack(errText('limit', lang, { max: maxPerUser() }));
      await ack();
      const shown = v.ok ? v.text : text;
      const note = v.ok ? '' : `\n\n⚠️ ${errText(v.error, lang)}`;
      const withScript = templateScriptsEnabled(st.userId) && v.ok && promptFields(v.text).length === 0;
      return say(st.to, t('tpl.confirm', lang, { label: labelFromText(shown) || '—', text: trunc(shown, 600) }) + note, { reply_markup: confirmMarkup(num, lang, withScript) });
    }
    if (action === 'sc') {
      // сохранить как кнопку и сразу попросить агента написать скрипт; не получилось — остаётся обычный шаблон-запрос
      if (!templateScriptsEnabled(st.userId)) return ack(t('tpl.off', lang));
      if (promptFields(text).length) return ack(t('tpl.script.noFields', lang));
      const r = createFromRequest(st.userId, num);
      if (!r.ok) return ack(reasonText(r, lang));
      await ack(t('sch.pin.started', lang));
      await edit(t('tpl.saved', lang, { label: r.label }), { inline_keyboard: [] });
      return startScript(st, r.id, lang);
    }
    if (action === 'ok') {
      const r = createFromRequest(st.userId, num);
      if (!r.ok) return ack(reasonText(r, lang));
      await ack();
      return edit(t('tpl.saved', lang, { label: r.label }), { inline_keyboard: [] });
    }
    await ack();
    setPendingInput(st, action === 'lb' ? 'templateLabel' : 'templateText', { requestId: num });
    return edit(t(action === 'lb' ? 'tpl.askLabel' : 'tpl.askText', lang), { inline_keyboard: [[{ text: t('btn.cancel', lang), callback_data: 'tm:no' }]] });
  }

  // управление: шаблон из базы, права владельца или администратора
  const tpl = db.getTemplate(num);
  if (!tpl) return ack(t('tpl.gone', lang));
  if (!canManage(st.userId, tpl)) return ack(t('tpl.gone', lang));
  switch (action) {
    case 'v': {
      await ack();
      const v = cardView(st, tpl, lang);
      return edit(v.text, v.markup);
    }
    case 'ps': {
      if (tpl.owner_id !== st.userId || !templateScriptsEnabled(st.userId)) return ack(t('tpl.off', lang));
      if (promptFields(tpl.text).length) return ack(t('tpl.script.noFields', lang));
      if (db.getScript('template', tpl.id)) return ack(t('sch.pin.already', lang));
      if (pinning.has(tpl.id)) return ack(t('sch.runBusy', lang));
      await ack(t('sch.pin.started', lang));
      return startScript(st, tpl.id, lang);
    }
    case 'us': {
      await ack();
      unpinTemplate(tpl.id, { userId: tpl.owner_id ?? st.userId, by: st.userId });
      const v = cardView(st, tpl, lang);
      return edit(v.text, v.markup);
    }
    case 'ts': {
      if (tpl.owner_id !== st.userId || !db.getScript('template', tpl.id)) return ack(t('tpl.gone', lang));
      await ack(t('sch.runStarted', lang));
      void runTemplateScript(tpl, st, { scriptOnly: true }).catch((e) => log('шаблон: проверка скрипта:', e.message));
      return undefined;
    }
    case 'rn':
      await ack();
      setPendingInput(st, 'templateRename', { id: tpl.id });
      return edit(t('tpl.askRename', lang, { label: tpl.label }), { inline_keyboard: [[{ text: t('btn.cancel', lang), callback_data: `tm:v:${tpl.id}` }]] });
    case 'd':
      await ack();
      return edit(t('tpl.deleteAsk', lang, { label: tpl.label }), { inline_keyboard: [[{ text: t('tpl.btn.deleteYes', lang), callback_data: `tm:y:${tpl.id}` }, { text: t('btn.cancel', lang), callback_data: `tm:v:${tpl.id}` }]] });
    case 'y': {
      await ack();
      unpinTemplate(tpl.id); // копия скрипта удаляется вместе с шаблоном
      db.deleteTemplate(tpl.id);
      log('шаблон удалён', tpl.id, '| владелец', tpl.owner_id, '| кем', st.userId);
      const v = listView(st, lang);
      return edit(`${t('tpl.deletedOk', lang, { label: tpl.label })}\n\n${v.text}`, v.markup);
    }
    case 'sh': {
      const r = shareTemplate(st.userId, tpl.id);
      if (!r.ok) return ack(reasonText(r, lang));
      await ack();
      return edit(t('tpl.sharedOk', lang, { label: r.label }), { inline_keyboard: [[{ text: t('tpl.btn.back', lang), callback_data: 'tm:l' }]] });
    }
    default:
      return ack();
  }
}

const clearIfTemplateInput = (/** @type {any} */ st) => {
  if (pendingKindMatches(st.pendingInput, KINDS)) clearPendingInput(st);
};

/** Запуск шаблона tp:<id>: поля {…} спрашиваются по очереди, затем запрос уходит агенту. */
async function runTemplate(/** @type {any} */ st, /** @type {(text?: string) => Promise<any>} */ ack, /** @type {number} */ id, /** @type {string} */ lang) {
  const tpl = db.getTemplate(id);
  if (!templatesEnabled(st.userId)) return ack(t('tpl.off', lang));
  if (!tpl || !templateVisibleTo(tpl, st.userId)) return ack(t('tpl.gone', lang));
  await ack();
  // шаблон со скриптом выполняется без модели; сбой или изменённая копия — запрос делает агент (с текстом ошибки)
  let text = tpl.text;
  if (tpl.owner_id === st.userId && db.getScript('template', tpl.id)) {
    const r = await runTemplateScript(tpl, st);
    if (r.done) return undefined;
    if (r.error) text = `${tpl.text}\n\n[AcpGram] The pinned script failed: ${r.error}. Do the task yourself.`;
  }
  const fields = promptFields(tpl.text);
  if (!fields.length) return dispatchPrompt(st, lang, text);
  setPendingInput(st, 'templateRun', { id: tpl.id, fields, values: {} });
  return say(st.to, t('qp.askField', lang, { field: fields[0], n: 1, total: fields.length }));
}

// ---------- ввод текста ----------

/**
 * Текст пользователя, пока бот ждёт подпись, текст, новое имя или значение поля шаблона.
 * true — текст принят здесь. Истёкшее ожидание снимается, текст идёт обычным путём.
 */
export async function onTemplateInput(/** @type {any} */ st, /** @type {string} */ text, { now = Date.now() } = {}) {
  const wait = st.pendingInput;
  if (!pendingKindMatches(wait, KINDS)) return false;
  if (isPendingExpired(wait, now)) {
    clearPendingInput(st);
    return false;
  }
  const lang = langOf(st.userId);
  const value = String(text).trim();
  if (!value) return true;

  if (wait.kind === 'templateRun') {
    const tpl = db.getTemplate(wait.id);
    if (!tpl || !templateVisibleTo(tpl, st.userId) || !templatesEnabled(st.userId)) {
      clearPendingInput(st);
      await say(st.to, t('tpl.gone', lang));
      return true;
    }
    const values = { ...wait.values, [wait.fields[Object.keys(wait.values).length]]: value };
    const done = Object.keys(values).length;
    if (done < wait.fields.length) {
      setPendingInput(st, 'templateRun', { ...wait, values });
      await say(st.to, t('qp.askField', lang, { field: wait.fields[done], n: done + 1, total: wait.fields.length }));
      return true;
    }
    clearPendingInput(st);
    await dispatchPrompt(st, lang, fillPrompt(tpl.text, values));
    return true;
  }

  if (wait.kind === 'templateRename') {
    const tpl = db.getTemplate(wait.id);
    clearPendingInput(st);
    const label = cleanLabel(value);
    if (!tpl || !canManage(st.userId, tpl) || !label) {
      await say(st.to, t('tpl.gone', lang));
      return true;
    }
    db.renameTemplate(tpl.id, label);
    const v = cardView(st, { ...tpl, label }, lang);
    await say(st.to, `${t('tpl.renamed', lang, { label })}\n\n${v.text}`, { reply_markup: v.markup });
    return true;
  }

  // templateLabel / templateText: сохранение с новой подписью или новым текстом
  clearPendingInput(st);
  const r = wait.kind === 'templateLabel' ? createFromRequest(st.userId, wait.requestId, { label: value }) : createFromRequest(st.userId, wait.requestId, { text: maskInput(st.userId, value) });
  await say(st.to, r.ok ? t('tpl.saved', lang, { label: r.label }) : reasonText(r, lang));
  return true;
}

/** Текст, введённый пользователем как шаблон, тоже проходит маскирование секретов. */
function maskInput(/** @type {number} */ userId, /** @type {string} */ value) {
  const m = secretMasker(userId);
  return m ? m.mask(value) : value;
}

/** Служебный ход «напиши скрипт» для шаблона и сообщение с итогом. Шаблон-запрос остаётся при любом исходе. */
async function startScript(/** @type {any} */ st, /** @type {number} */ templateId, /** @type {string} */ lang) {
  const tpl = db.getTemplate(templateId);
  if (!tpl) return undefined;
  pinning.add(templateId);
  try {
    const r = await pinTemplate(tpl, { st, by: st.userId, runTurn, reserveSlot });
    if (r.ok) return await say(st.to, t('tpl.script.done', lang, { label: tpl.label }));
    const names = 'names' in r && r.names?.length ? ` (${r.names.join(', ')})` : '';
    return await say(st.to, `${t(`sch.pin.err.${r.error}`, lang)}${names}\n${t('tpl.script.kept', lang)}`);
  } catch (e) {
    log('шаблон: закрепление скрипта:', /** @type {Error} */ (e).message);
    return undefined;
  } finally {
    pinning.delete(templateId);
  }
}
