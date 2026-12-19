// Сборка закреплённых скриптов (подписки — этап 5B, кнопки-шаблоны — этап 5E) на живой системе: окружение, песочница, страж, учёт
// запроса, доставка. Скрипт принадлежит владельцу (подписка или шаблон) и лежит в общей таблице scripts; копия — в DATA_DIR/pinned/<id скрипта>.
// Логика без побочных эффектов — в schedulePin.mjs (манифест, копия, хеш) и pinnedRun.mjs (запуск процесса).
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './app.mjs';
import { inOtherUserFolder, userWorkdir, userWritable } from './app/config.mjs';
import { appIsolationEnv, stripIsolationEnv } from './app/environment.mjs';
import { prescanFiles, prescannedScanner } from './app/fileScan.mjs';
import { audit } from './appAudit.mjs';
import { guardBegin, guardEnd } from './appGuard.mjs';
import { limitsOf } from './appLimits.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { appEnvHomeOf } from './engineAuth.mjs';
import { agentEnv, stripProviderKeys } from './engines/core.mjs';
import { outboxDir, resolveSendable } from './files.mjs';
import { t } from './i18n.mjs';
import { isPersonalRoot, ROOT } from './projects.mjs';
import { runPinned as execPinned } from './pinnedRun.mjs';
import { agentSandbox, findCommand } from './sandbox.mjs';
import { installPin, pinFailureOutcome, pinNote, pinnedDir, removePinnedCopy, runtimeCommand, templatePinNote, validatePin, verifyPin } from './schedulePin.mjs';
import { scheduleAccess } from './scheduleAccess.mjs';
import { secretMasker } from './secretMask.mjs';
import { engineOf, rootOf, sandboxed, userIdentityEnv } from './state.mjs';
import { sendFile, tg } from './telegram.mjs';

/** Закрепление включено для пользователя (app.json → schedule.pinScripts, у разработчиков SCHEDULE_PIN=1). */
export const pinEnabled = (/** @type {number} */ userId) => {
  const acc = scheduleAccess(userId);
  return acc.ok && acc.pinScripts === true;
};

/**
 * Папка, где агент пишет скрипт и куда скрипт пишет результаты: личная папка пользователя приложения или каталог исходящих.
 * kind — владелец скрипта: подписка (schedule) или шаблон-кнопка (template).
 */
export function pinSourceDir(/** @type {number} */ userId, /** @type {number} */ ownerId, /** @type {'schedule'|'template'} */ kind = 'schedule') {
  const group = kind === 'template' ? 'templates' : 'schedules';
  if (isAppUser(userId)) {
    const work = userWorkdir(userId);
    if (work) return join(work, group, String(ownerId));
    const root = rootOf(userId);
    const first = userWritable(userId)[0];
    if (root && first) return join(root, ...first.split('/').filter(Boolean), group, String(ownerId));
  }
  return join(outboxDir(userId), 'pin', kind === 'template' ? `t${ownerId}` : String(ownerId));
}

/** Открепление скрипта владельца: строка в базе и копия. @returns {boolean} был ли скрипт */
function unpinOwner(/** @type {'schedule'|'template'} */ kind, /** @type {number} */ ownerId, /** @type {number|undefined} */ userId, /** @type {number|string} */ by) {
  const pin = db.getScript(kind, ownerId);
  if (!pin) return false;
  db.deleteScript(kind, ownerId);
  removePinnedCopy(pinnedDir(DATA_DIR, pin.id));
  if (userId != null) audit(userId, kind === 'template' ? 'template_unpinned' : 'schedule_unpinned', { id: ownerId, by });
  return true;
}

/** Открепление подписки: строка в базе и копия скрипта. */
export function unpinSchedule(/** @type {number} */ scheduleId, /** @type {{userId?: number, by?: number|string}} */ { userId, by = 'user' } = {}) {
  return unpinOwner('schedule', scheduleId, userId, by);
}

/** Открепление скрипта шаблона (сам шаблон остаётся обычным запросом). */
export function unpinTemplate(/** @type {number} */ templateId, /** @type {{userId?: number, by?: number|string}} */ { userId, by = 'user' } = {}) {
  return unpinOwner('template', templateId, userId, by);
}

/** Отправка файлов результата: проверка на секреты заранее, как у ответа агента; чужие личные папки не отправляются. */
async function sendOutputs(st, files) {
  const lang = langOf(st.userId);
  const cwd = rootOf(st.userId) ?? st.project;
  const outbox = outboxDir(st.userId);
  const deny = isAppUser(st.userId) ? (/** @type {string} */ file) => inOtherUserFolder(file, st.userId) : null;
  const masker = secretMasker(st.userId);
  const ok = files.map((p) => resolveSendable(p, { cwd, outbox, deny })).filter((r) => r.ok);
  const scan = masker && ok.length ? prescannedScanner(await prescanFiles(ok, masker.entries)) : null;
  for (const f of ok) {
    const verdict = scan ? scan(f) : null;
    if (verdict) {
      // как у ответа агента: пользователю — причина, в журнал — событие, администратору — имена переменных (без значений)
      log(`файл закреплённого скрипта не отправлен (${verdict}):`, f.name, '| пользователь', st.userId);
      audit(st.userId, 'file_blocked', { file: f.name, reason: verdict, pinned: true });
      await say(st.to, t('file.sendFail', lang, { name: f.name, why: t(`file.why.${verdict}`, lang) }));
      continue;
    }
    try {
      await sendFile(st.to, { buffer: f.buffer, name: f.name, size: f.size }, { size: f.size, retryTransient: true });
    } catch (e) {
      log('отправка файла закреплённого скрипта:', e.message);
    }
  }
}

/**
 * Запуск скрипта (подписки или шаблона): окружение, песочница, страж, учёт и доставка. Возвращает итог.
 * @param {{pin: any, userId: number, title: string, st: any}} o
 */
async function runScriptLive({ pin, userId, title, st }) {
  const lang = langOf(userId);
  const copyDir = pinnedDir(DATA_DIR, pin.id);
  const srcDir = pin.src_dir || pinSourceDir(userId, pin.owner_id, pin.owner_kind);
  // запускается проверенная копия по абсолютному пути, а рабочая папка — папка вывода пользователя: результаты по относительным
  // путям попадают туда, где их ищет outputFiles, а не в данные бота
  const cmd = runtimeCommand(pin.runtime, join(copyDir, pin.entry), { find: findCommand });
  if (!cmd) return { status: /** @type {const} */ ('error'), error: `${pin.runtime} not found` };
  const engine = engineOf(st);
  const masker = secretMasker(userId);
  const mask = (/** @type {string} */ text) => (masker ? masker.mask(text) : text);
  mkdirSync(srcDir, { recursive: true });
  // ключи моделей скрипту не нужны; остальное окружение — как у агента, плюс личность пользователя и папка вывода
  const envHome = appEnvHomeOf(userId);
  const inherited = stripProviderKeys(agentEnv(engine, process.env));
  if (envHome) stripIsolationEnv(inherited);
  const env = { ...inherited, ...(envHome ? appIsolationEnv(envHome) : {}), ...userIdentityEnv(userId), ACPGRAM_PIN_OUT: srcDir };
  const root = rootOf(userId);
  const sessionId = db.startSession(`pinned:${pin.id}:${Date.now()}`, userId, st.chatId, 'pinned', copyDir, engine.id);
  const requestId = db.startRequest(sessionId, `📌 ${title}`);
  const ticket = await guardBegin(st).catch((e) => {
    log('страж перед закреплённым скриптом:', e.message);
    return null;
  });
  let result;
  try {
    result = await execPinned({
      command: cmd.command,
      args: cmd.args,
      cwd: srcDir,
      srcDir,
      outputs: pin.outputs ?? [],
      env,
      timeoutMs: ((limitsOf(userId).turnMinutes ?? 0) || 10) * 60_000,
      mask,
      wrap: sandboxed(userId, copyDir)
        ? ({ args, env: base }) => {
            const rwOnly = isAppUser(userId) ? [srcDir, ...userWritable(userId).map((w) => join(root ?? '', ...w.split('/').filter(Boolean)))] : [srcDir];
            const sb = agentSandbox({ userId, cwd: srcDir, root, command: cmd.command, roTrusted: [copyDir], rwOnly, protect: isPersonalRoot(root) ? [ROOT] : [], ...(envHome ? { home: envHome } : {}) });
            return { command: sb.command, args: [...sb.args, ...args], env: sb.env(base) };
          }
        : null,
    });
  } finally {
    await guardEnd(st, ticket, { request: `pinned:${pin.id}` }).catch((e) => log('страж после закреплённого скрипта:', e.message));
  }
  if (result.status === 'ok') {
    if (result.text) await say(st.to, result.text);
    else if (!result.files.length) await say(st.to, t('sch.pin.noOutput', lang));
    await sendOutputs(st, result.files);
  } else {
    log('закреплённый скрипт: сбой |', pin.owner_kind, pin.owner_id, '| пользователь', userId, '|', result.error);
  }
  db.finishRequest(requestId, { stopReason: result.status === 'ok' ? 'end_turn' : 'error', answer: result.status === 'ok' ? result.text : null, error: result.error ?? null, usage: {} });
  db.endSession(sessionId, 'pinned');
  audit(userId, 'pinned_run', { kind: pin.owner_kind, id: pin.owner_id, status: result.status }, requestId);
  return { ...result, requestId };
}

/** Запуск скрипта подписки (планировщик). */
const runPinnedLive = (/** @type {any} */ s, /** @type {any} */ pin, /** @type {{st: any}} */ { st }) => runScriptLive({ pin, userId: s.user_id, title: s.title, st });

/**
 * Установка скрипта владельца: копия в данные бота (по id скрипта) и запись с хешем. Всё синхронно, без ожиданий: планировщик
 * не успеет увидеть запись без копии. @returns {{ok: true, id: number} | {ok: false, error: string}}
 */
function installOwnerScript(/** @type {'schedule'|'template'} */ kind, /** @type {number} */ ownerId, /** @type {string} */ dir, /** @type {any} */ manifest, /** @type {number} */ by) {
  const base = { kind, ownerId, ...manifest, srcDir: dir, pinnedBy: by };
  const prev = db.getScript(kind, ownerId);
  // повторное закрепление не трогает действующие копию и запись, пока новая копия не готова: раньше запись сначала получала
  // sha256 'pending', а installPin удалял старую копию, и неудачное копирование оставляло скрипт, который при следующем запуске
  // выглядел подменённым (тревога администратору и открепление без причины)
  const id = prev?.id ?? db.saveScript({ ...base, sha256: 'pending' });
  const dest = pinnedDir(DATA_DIR, id);
  const fresh = `${dest}.new`;
  const copy = installPin(dir, fresh, manifest.entry);
  if (!copy.ok) {
    rmSync(fresh, { recursive: true, force: true });
    if (!prev) db.deleteScript(kind, ownerId);
    return { ok: false, error: copy.error };
  }
  try {
    rmSync(dest, { recursive: true, force: true });
    renameSync(fresh, dest);
  } catch {
    rmSync(fresh, { recursive: true, force: true });
    if (!prev) db.deleteScript(kind, ownerId);
    return { ok: false, error: 'copyFail' };
  }
  db.saveScript({ ...base, sha256: copy.sha256 });
  return { ok: true, id };
}

/**
 * Служебный ход «напиши скрипт», проверка и закрепление за владельцем (подпиской или шаблоном).
 * @param {{kind: 'schedule'|'template', ownerId: number, userId: number, st: any, by: number, note: (dir: string) => string, runTurn: Function, reserveSlot: Function}} o
 * @returns {Promise<{ok: true, manifest: any, id: number} | {ok: false, error: string, names?: string[]}>}
 */
async function pinOwner({ kind, ownerId, userId, st, by, note, runTurn, reserveSlot }) {
  if (st.busy) return { ok: false, error: 'busy' };
  if (!st.agent) {
    try {
      reserveSlot(st);
    } catch (e) {
      if (e?.code === 'LIMIT') return { ok: false, error: 'limit' };
      throw e;
    }
  }
  const dir = pinSourceDir(userId, ownerId, kind);
  mkdirSync(dir, { recursive: true });
  /** @type {any} */
  let outcome = null;
  try {
    await runTurn(st, note(dir), { scheduled: { onDone: (/** @type {any} */ r) => (outcome = r) } });
  } catch (e) {
    outcome = { error: e?.message ?? String(e) };
  }
  if (!outcome || outcome.error || outcome.denied || outcome.limited || outcome.timedOut || outcome.stopReason === 'cancelled') return { ok: false, error: 'turn' };
  const v = validatePin(dir, { find: findCommand, masker: secretMasker(userId) });
  if (!v.ok) return v;
  const done = installOwnerScript(kind, ownerId, dir, v.manifest, by);
  if (!done.ok) return done;
  audit(userId, kind === 'template' ? 'template_pinned' : 'schedule_pinned', { id: ownerId, runtime: v.manifest.runtime, by });
  log(kind === 'template' ? 'шаблон закреплён скриптом' : 'подписка закреплена скриптом', ownerId, '| пользователь', userId, '|', v.manifest.runtime);
  return { ok: true, manifest: v.manifest, id: done.id };
}

/** Закрепление подписки: агент пишет скрипт по последнему запуску. @param {any} s подписка @param {{st: any, by: number, runTurn: Function, reserveSlot: Function}} o */
export async function pinSchedule(s, { st, by, runTurn, reserveSlot }) {
  if (!pinEnabled(s.user_id)) return { ok: false, error: 'off' };
  return pinOwner({ kind: 'schedule', ownerId: s.id, userId: s.user_id, st, by, note: (dir) => pinNote(s.id, dir), runTurn, reserveSlot });
}

/**
 * Закрепление шаблона-кнопки скриптом (этап 5E): агент пишет скрипт, воспроизводящий запрос шаблона. Только личный шаблон без полей {…}.
 * @param {any} tpl шаблон @param {{st: any, by: number, runTurn: Function, reserveSlot: Function}} o
 */
export async function pinTemplate(tpl, { st, by, runTurn, reserveSlot }) {
  if (tpl.owner_id === null || tpl.owner_id !== by) return { ok: false, error: 'owner' };
  return pinOwner({ kind: 'template', ownerId: tpl.id, userId: tpl.owner_id, st, by, note: (dir) => templatePinNote(tpl.id, dir, tpl.text), runTurn, reserveSlot });
}

/**
 * Запуск скрипта шаблона без модели (кнопка tp:<id>). Сбой, пропавшая или изменённая копия — done: false и текст ошибки: запрос тогда
 * выполнит агент; два сбоя подряд откладывают скрипт (шаблон остаётся запросом). Подмена копии — сразу открепление и журнал.
 * @param {any} tpl @param {any} st @param {{scriptOnly?: boolean}} [o]
 * @returns {Promise<{done: true, requestId?: number|null, status: 'ok'|'error'} | {done: false, error: string} | {done: false, error: null}>}
 */
export async function runTemplateScript(tpl, st, { scriptOnly = false } = {}) {
  const pin = db.getScript('template', tpl.id);
  if (!pin) return { done: false, error: null };
  const userId = tpl.owner_id;
  const lang = langOf(userId);
  const check = verifyPin(pin, pinnedDir(DATA_DIR, pin.id));
  /** @type {string} */
  let error;
  if (!check.ok) {
    error = `script copy ${check.reason ?? 'invalid'}`;
    if (check.reason === 'hash') {
      log('⚠️ копия скрипта шаблона изменена — скрипт откреплён |', tpl.id, '| пользователь', userId);
      audit(userId, 'pinned_tamper', { kind: 'template', id: tpl.id });
      unpinTemplate(tpl.id, { userId, by: 'tamper' });
      if (userId !== ADMIN_ID) say(ADMIN_ID, t('tpl.script.tamperAdmin', langOf(ADMIN_ID), { user: userId, id: tpl.id, label: tpl.label }));
      return scriptOnly ? { done: true, status: 'error' } : { done: false, error };
    }
  } else {
    const r = await runScriptLive({ pin, userId, title: tpl.label, st });
    if (r.status === 'ok') {
      if (pin.failures) db.setScriptFailures(pin.id, 0);
      return { done: true, status: 'ok', requestId: r.requestId };
    }
    error = String(r.error ?? 'error').slice(0, 500);
  }
  const out = pinFailureOutcome(pin.failures ?? 0);
  log('скрипт шаблона: сбой', out.failures, 'подряд |', tpl.id, '|', error);
  if (out.unpin) {
    unpinTemplate(tpl.id, { userId, by: 'auto' });
    await say(st.to, t('tpl.script.autoUnpinned', lang, { label: tpl.label }));
  } else db.setScriptFailures(pin.id, out.failures);
  if (scriptOnly) {
    await say(st.to, t('sch.pin.testFail', lang, { error }));
    return { done: true, status: 'error' };
  }
  return { done: false, error };
}

/** Зависимости планировщика для закреплённых скриптов (scheduler.mjs, SchedulerDeps). */
export const pinnedSchedulerDeps = {
  pinOf: (/** @type {number} */ id) => db.getPinnedScript(id),
  verifyPin: (/** @type {any} */ pin) => verifyPin(pin, pinnedDir(DATA_DIR, pin.id)),
  runPinned: runPinnedLive,
  notePinFailure: (/** @type {any} */ s, /** @type {any} */ pin, /** @type {string} */ error) => {
    const out = pinFailureOutcome(pin.failures ?? 0);
    log('закреплённый скрипт: сбой', out.failures, 'подряд |', s.id, '|', error);
    if (out.unpin) {
      unpinSchedule(s.id, { userId: s.user_id, by: 'auto' });
      return { unpinned: true };
    }
    db.setScriptFailures(pin.id, out.failures);
    return { unpinned: false };
  },
  notePinTamper: (/** @type {any} */ s, /** @type {any} */ _pin) => {
    log('⚠️ копия закреплённого скрипта изменена — подписка откреплена |', s.id, '| пользователь', s.user_id);
    audit(s.user_id, 'pinned_tamper', { id: s.id });
    unpinSchedule(s.id, { userId: s.user_id, by: 'tamper' });
    if (s.user_id !== ADMIN_ID) say(ADMIN_ID, t('sch.pin.tamperAdmin', langOf(ADMIN_ID), { user: s.user_id, id: s.id, title: s.title }));
  },
  notePinSuccess: (/** @type {any} */ _s, /** @type {any} */ pin) => {
    if (pin.failures) db.setScriptFailures(pin.id, 0);
  },
  offerPin: (/** @type {any} */ s, /** @type {any} */ _st, /** @type {any} */ header) => {
    if (!pinEnabled(s.user_id) || !header?.message_id) return;
    const lang = langOf(s.user_id);
    void tg('editMessageReplyMarkup', {
      chat_id: header.chat?.id ?? s.chat_id,
      message_id: header.message_id,
      reply_markup: { inline_keyboard: [[{ text: t('sch.btn.pin', lang), callback_data: `sch:pin:${s.id}` }]] },
    }).catch((e) => log('кнопка «Закрепить»:', e.message));
  },
};
