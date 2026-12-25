// Экран администратора «Папка проектов» в карточке сотрудника: весь корень, личная папка по ID, своя папка (навигатор,
// создание папки, ввод пути) или общая настройка. Назначение и проверки — userRoots.mjs.
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { canManageUsers } from './abilities.mjs';
import { DATA_DIR, ENV_PATH } from './app.mjs';
import { ADMIN_ID, db, langOf, say, who } from './ctx.mjs';
import { t } from './i18n.mjs';
import { createKeyRegistry } from './keyRegistry.mjs';
import { clearPendingInput, isPendingExpired, pendingKindMatches, renewPendingInput, setPendingInput } from './pendingInput.mjs';
import { pageInfo, pageNav } from './pagination.mjs';
import { ROOT, ROOT_MODES, USER_WORKSPACES, createDir, folderName, insideRoot, isWithin, listDirs, pathKey, prefOfUser, rootModeOf, samePath } from './projects.mjs';
import { getState } from './state.mjs';
import { btnText } from './uiActions.mjs';
import { assignRoot, checkCustomRoot, checkRootDir, overlaps } from './userRoots.mjs';

const PAGE = 20;
const keys = createKeyRegistry({ scope: 'global', limit: 2000, eviction: 'clear', stable: true });
const tok = (p) => keys.add(p);
/** Папка из токена кнопки: только внутри корня проектов (токен мог устареть). */
const dirOf = (token) => insideRoot(keys.get(Number(token)), ROOT);

/** Что сейчас у сотрудника: «весь корень проектов», «личная папка 123», «папка team/anna» (+ «по умолчанию»). */
export function rootValue(u, lang) {
  const mode = rootModeOf(prefOfUser(u), USER_WORKSPACES);
  const p = mode === 'custom' ? u.root_path : mode === 'id' ? String(u.user_id) : '';
  return t(`adm.rootV.${mode}`, lang, { p }) + (ROOT_MODES.includes(u.root_mode) ? '' : t('adm.rootDefaultSfx', lang));
}

/**
 * Пересечения папки rel с папками других сотрудников, строками с переводом строки в начале: кто увидит эту папку
 * (она лежит внутри их пространства или совпадает с ним) и чьи пространства окажутся внутри неё.
 */
const overlapLines = (userId, rel, lang) => {
  const { outer, inner } = overlaps(userId, rel);
  return (outer.length ? `\n${t('adm.rootInside', lang, { who: outer.map(who).join(', ') })}` : '') + (inner.length ? `\n${t('adm.rootContains', lang, { who: inner.map(who).join(', ') })}` : '');
};

/** Предупреждения о папке проектов сотрудника (каждое с переводом строки в начале): папка пропала, пересечения, файлы бота. */
export function rootExtra(u, lang) {
  if (!ROOT) return '';
  const mode = rootModeOf(prefOfUser(u), USER_WORKSPACES);
  if (mode === 'custom') {
    const check = checkCustomRoot(u.root_path ?? '');
    return check.ok ? overlapLines(u.user_id, check.rel, lang) : `\n⚠️ ${t(`adm.rootErr.${check.code}`, lang)}`;
  }
  if (mode === 'id') return overlapLines(u.user_id, String(u.user_id), lang);
  return isWithin(ENV_PATH, ROOT) || isWithin(DATA_DIR, ROOT) ? `\n⚠️ ${t('adm.rootWarnBot', lang)}` : '';
}

/** Строки карточки сотрудника о папке проектов (пусто — режима корня нет). */
export const rootLines = (u, lang) => (ROOT ? `\n${t('adm.rootLine', lang, { v: rootValue(u, lang) })}${rootExtra(u, lang)}` : '');

/** Кнопка в карточке сотрудника (нужен корень проектов). */
export const rootButtons = (u, lang) => (ROOT && u.user_id !== ADMIN_ID ? [[{ text: t('adm.rootBtn', lang), callback_data: `adm:rt:${u.user_id}` }]] : []);

const menuView = (u, lang) => {
  const id = u.user_id;
  const now = u.root_mode;
  const mark = (on) => (on ? '✅ ' : '');
  const dflt = rootModeOf(null, USER_WORKSPACES);
  return {
    text: `${t('adm.rootMenu', lang, { name: who(u), v: rootValue(u, lang) })}${rootExtra(u, lang)}`,
    markup: {
      inline_keyboard: [
        [{ text: `${mark(now === 'shared')}${t('adm.rootBtnShared', lang)}`, callback_data: `adm:rm:${id}:shared` }],
        [{ text: `${mark(now === 'id')}${t('adm.rootBtnId', lang)}`, callback_data: `adm:rm:${id}:id` }],
        [{ text: `${mark(now === 'custom')}${t('adm.rootBtnPick', lang)}`, callback_data: `adm:rn:${id}:${tok(ROOT)}:0` }],
        [{ text: `${mark(!ROOT_MODES.includes(now))}${t('adm.rootBtnDefault', lang, { v: t(`adm.rootV.${dflt}`, lang, { p: '' }) })}`, callback_data: `adm:rm:${id}:default` }],
        [{ text: t('btn.back', lang), callback_data: `adm:u:${id}` }],
      ],
    },
  };
};

/** Подпись папки в навигаторе: 🔒 — назначить нельзя, рядом — сотрудники, у которых это своя папка (owners — один раз на экран). */
const folderLabel = (dir, owners) => {
  const names = owners.get(pathKey(dir)) ?? [];
  return btnText(`${checkRootDir(dir).ok ? '📁' : '🔒'} ${dir.split(/[\\/]/).pop()}${names.length ? ` · ${names.join(', ')}` : ''}`, 60);
};

/** Кто какой своей папкой владеет: путь (в нижнем регистре) → имена сотрудников; строится один раз на экран. */
const ownersMap = () => {
  const map = new Map();
  if (!ROOT) return map;
  for (const o of db.listUsers()) {
    if (o.status !== 'active' || o.root_mode !== 'custom' || !o.root_path) continue;
    const key = pathKey(join(ROOT, o.root_path));
    map.set(key, [...(map.get(key) ?? []), who(o)]);
  }
  return map;
};

const navView = (u, dir, page, lang) => {
  const id = u.user_id;
  const rel = relative(ROOT, dir).split('\\').join('/');
  const check = samePath(dir, ROOT) ? null : checkRootDir(dir);
  const kids = listDirs(dir);
  const { page: current, pages } = pageInfo(kids.length, PAGE, page);
  const owners = ownersMap();
  const rows = kids.slice(current * PAGE, (current + 1) * PAGE).map((n) => [{ text: folderLabel(join(dir, n), owners), callback_data: `adm:rn:${id}:${tok(join(dir, n))}:0` }]);
  rows.push(...pageNav(current, pages, (p) => `adm:rn:${id}:${tok(dir)}:${p}`));
  const ctl = [];
  if (!samePath(dir, ROOT)) ctl.push({ text: t('proj.up', lang), callback_data: `adm:rn:${id}:${tok(dirname(dir))}:0` });
  if (check?.ok) ctl.push({ text: t('adm.rootAssign', lang), callback_data: `adm:ra:${id}:${tok(dir)}`, style: 'success' });
  if (ctl.length) rows.push(ctl);
  rows.push([
    { text: t('adm.rootNew', lang), callback_data: `adm:rc:${id}:${tok(dir)}` },
    { text: t('adm.rootType', lang), callback_data: `adm:rp:${id}:${tok(dir)}` },
  ]);
  rows.push([{ text: t('btn.back', lang), callback_data: `adm:rt:${id}` }]);
  const status = check && !check.ok ? `\n🔒 ${t(`adm.rootErr.${check.code}`, lang)}` : check?.ok ? overlapLines(id, check.rel, lang) : '';
  const empty = kids.length ? '' : `\n${t('adm.rootNoSub', lang)}`;
  return { text: `${t('adm.rootNav', lang, { name: who(u), dir: rel || t('adm.rootTop', lang) })}${status}${empty}`, markup: { inline_keyboard: rows } };
};

/** Сообщение сотруднику о новой папке; сессии уже закрыты (applyRootChange). */
const notifyUser = (id) => {
  const u = db.getUser(id);
  return u ? say(id, t('access.rootChanged', langOf(id), { v: rootValue(u, langOf(id)) })) : undefined;
};

/** Назначение и отчёт администратору: успех — карточка сотрудника, отказ — причина (экран остаётся). */
async function assignAndReport({ al, id, ack, edit }, card, mode, rel) {
  const r = assignRoot(id, mode, rel);
  if (!r.ok) return ack(t(`adm.rootErr.${r.code}`, al));
  await ack(t(r.unchanged ? 'adm.rootUnchanged' : 'adm.rootSaved', al));
  if (!r.unchanged) await notifyUser(id);
  return edit(card(db.getUser(id)));
}

const noRoot = ({ al, ack }) => ack(t('adm.rootNoRoot', al));

/** adm:rt:<id> — меню выбора. */
export async function rootMenuAction(ctx) {
  if (!ROOT) return noRoot(ctx);
  clearAdminInput(ctx.cb);
  await ctx.ack();
  return ctx.edit(menuView(ctx.user, ctx.al));
}

/** adm:rm:<id>:<shared|id|default> — режим без выбора папки. */
export async function rootSetAction(ctx, card) {
  if (!ROOT) return noRoot(ctx);
  if (!['shared', 'id', 'default'].includes(ctx.b)) return ctx.ack();
  return assignAndReport(ctx, card, ctx.b === 'default' ? null : ctx.b);
}

/** adm:rn:<id>:<токен папки>:<страница> — навигатор. */
export async function rootNavAction(ctx) {
  if (!ROOT) return noRoot(ctx);
  clearAdminInput(ctx.cb);
  const dir = dirOf(ctx.b) ?? ROOT;
  await ctx.ack();
  return ctx.edit(navView(ctx.user, dir, Number(ctx.c) || 0, ctx.al));
}

/** adm:ra:<id>:<токен папки> — назначить открытую папку. */
export async function rootPickAction(ctx, card) {
  if (!ROOT) return noRoot(ctx);
  const dir = dirOf(ctx.b);
  if (!dir) return ctx.ack(t('adm.rootErr.missing', ctx.al));
  return assignAndReport(ctx, card, 'custom', relative(ROOT, dir));
}

/** adm:rc / adm:rp — ждём текст: название новой папки или путь. */
export async function rootAskAction(ctx) {
  if (!ROOT) return noRoot(ctx);
  const dir = dirOf(ctx.b) ?? ROOT;
  const kind = ctx.action === 'rc' ? 'userRootNew' : 'userRootPath';
  const cb = ctx.cb;
  const st = getState(ADMIN_ID, cb.message?.chat?.id, cb.message?.message_thread_id ?? null);
  setPendingInput(st, kind, { target: ctx.id, dir });
  await ctx.ack();
  const rel = relative(ROOT, dir).split('\\').join('/') || t('adm.rootTop', ctx.al);
  return ctx.edit({
    text: kind === 'userRootNew' ? t('adm.rootAskNew', ctx.al, { dir: rel }) : t('adm.rootAskPath', ctx.al),
    markup: { inline_keyboard: [[{ text: t('btn.cancel', ctx.al), callback_data: `adm:rn:${ctx.id}:${tok(dir)}:0` }]] },
  });
}

/** Снимает ожидание названия папки или пути: администратор ушёл на другой экран. */
export function clearAdminInput(cb) {
  const st = getState(ADMIN_ID, cb?.message?.chat?.id, cb?.message?.message_thread_id ?? null);
  if (pendingKindMatches(st.pendingInput, ['userRootNew', 'userRootPath', 'profileEmail'])) clearPendingInput(st);
}

/**
 * Текст администратора, пока ждём название папки или путь (st.pendingInput). true — текст был ответом на вопрос.
 * Ошибка в имени или пути — просим ещё раз, ожидание остаётся.
 */
export async function onUserRootInput(st, text, now = Date.now()) {
  const wait = st.pendingInput;
  if (!pendingKindMatches(wait, ['userRootNew', 'userRootPath'])) return false;
  if (!canManageUsers(st.userId) || isPendingExpired(wait, now)) {
    clearPendingInput(st);
    return false;
  }
  const lang = langOf(st.userId);
  const retry = (key) => (renewPendingInput(st, wait, now), say(st.to, t(key, lang)));
  const u = db.getUser(wait.target);
  if (!u || u.status !== 'active') {
    clearPendingInput(st);
    await say(st.to, t('adm.rootErr.noUser', lang));
    return true;
  }
  if (wait.kind === 'userRootNew') {
    if (!folderName(text)) return (await retry('proj.newBad'), true);
    const dir = (() => {
      try {
        return createDir(wait.dir, text, ROOT);
      } catch {
        return null;
      }
    })();
    if (!dir) return (await retry('adm.rootErr.missing'), true);
    clearPendingInput(st);
    const view = navView(u, dir, 0, lang);
    await say(st.to, view.text, { reply_markup: view.markup });
    return true;
  }
  // путь: от корня проектов или полный путь внутри корня
  const raw = text.trim().replace(/^["']|["']$/g, '');
  const rel = isAbsolute(raw) ? (isWithin(resolve(raw), ROOT) ? relative(ROOT, resolve(raw)) : '') : raw;
  const check = checkCustomRoot(rel);
  if (!check.ok) return (await retry(`adm.rootErr.${check.code}`), true);
  const r = assignRoot(wait.target, 'custom', check.rel);
  if (!r.ok) return (await retry(`adm.rootErr.${r.code}`), true);
  clearPendingInput(st);
  if (!r.unchanged) await notifyUser(wait.target);
  await say(st.to, t(r.unchanged ? 'adm.rootUnchanged' : 'adm.rootSavedFor', lang, { name: who(u), v: rootValue(db.getUser(wait.target), lang) }));
  return true;
}
