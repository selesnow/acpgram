import { DEFAULT_LANG, t } from './i18n.mjs';
import { escHtml } from './telegram.mjs';
import { defuseTgTags, hBold, neutralizeTgTags, th } from './uiShared.mjs';

/**
 * Экран /engine: текущий движок и кнопки выбора (eng:<id>). Текст — HTML.
 * @param {{engines: {id:string,label:string}[], current: string, defaultId: string, unavailable?: string[], versionBlocked?: string[], versionWarn?: string[], proxyUnavailable?: string[], needLogin?: string[], lang?: string}} o
 *   engines — доступные движки; unavailable — названия движков, которые не запустились на сервере;
 *   versionBlocked — пункты о слишком старой версии; versionWarn — о непроверенной версии;
 *   proxyUnavailable — названия движков, недоступных из-за режима API_KEY_PROXY
 */
export function engineMenu({ engines, current, defaultId, unavailable = [], versionBlocked = [], versionWarn = [], proxyUnavailable = [], needLogin = [], lang = DEFAULT_LANG }) {
  const cur = engines.find((e) => e.id === current);
  const text = [
    th('engine.current', lang, { engine: hBold(cur?.label ?? current) }),
    '',
    `<i>${th('engine.pick', lang)}</i>`,
    ...(unavailable.length ? ['', th('engine.unavailable', lang, { list: unavailable.join(', ') })] : []),
    ...(versionBlocked.length ? ['', th('engine.versionBlocked', lang, { list: versionBlocked.join(', ') })] : []),
    ...(proxyUnavailable.length ? ['', th('engine.proxyUnavailable', lang, { list: proxyUnavailable.join(', ') })] : []),
    ...(versionWarn.length ? ['', th('engine.versionWarn', lang, { list: versionWarn.join(', ') })] : []),
    ...(needLogin.length ? ['', th('engine.needLogin', lang, { list: engines.filter((e) => needLogin.includes(e.id)).map((e) => e.label).join(', ') })] : []),
  ].join('\n');
  return {
    text,
    markup: {
      inline_keyboard: engines.map((e) => [
        {
          text: `${e.id === current ? '✓ ' : ''}${e.label}${e.id === defaultId ? t('engine.default', lang) : ''}${needLogin.includes(e.id) ? t('engine.needLoginTag', lang) : ''}`,
          callback_data: `eng:${e.id}`,
          ...(e.id === current ? { style: 'primary' } : {}), // текущий движок выделен цветом
        },
      ]),
    },
  };
}

const button = (text, data) => `<tg-button type="callback_data" data="${data}">${text}</tg-button>`;

/**
 * Экран /start: rich-сообщение с кнопками. Кнопки присылают callback_data ui:<команда>.
 * @param {{level: string, project: string, engine: string, model?: string, isAdmin: boolean, note?: string, lang?: string}} o
 *   level, engine, model — уже переведённые названия (уровень доступа, движок, модель; по умолчанию «Авто»)
 * app — экран пользователя приложения: {name, welcome, showModel, quick}; quick — готовые ряды кнопок частых запросов; вместо уровня и пути — название приложения, приветствие
 * разработчика и (если разрешено) движок и модель.
 */
export function startView({ level, project, engine, model, isAdmin, note, topics = null, lang = DEFAULT_LANG, allow = () => true, app = null }) {
  // allow(имя команды) — маска команд пользователя приложения: закрытые команды не показываются ни кнопкой, ни в списке
  const cmd = (key) => (allow(key) ? t(`help.${key}`, lang) : null);
  const commands = [
    cmd('help'),
    cmd('project'),
    cmd('files'),
    cmd('git'),
    cmd('engine'),
    cmd('model'),
    cmd('new'),
    cmd('sessions'),
    cmd('stop'),
    cmd('close'),
    ...(topics ? [cmd('topics')] : []),
    cmd('profile'),
    ...(app ? [cmd('templates'), cmd('support')] : []),
    cmd('language'),
    cmd('keyboard'),
    ...(isAdmin ? [cmd('users'), cmd('active'), cmd('invite'), cmd('usage'), cmd('groups'), cmd('settings')] : []),
  ].filter(Boolean);
  const row = (items) => (items.length ? `<tg-button-row>${items.join('')}</tg-button-row>` : '');
  const btn = (name, text) => (allow(name) ? button(text, `ui:${name}`) : null);
  const rows = [
    row([btn('project', t('start.btn.project', lang)), btn('new', t('start.btn.new', lang)), btn('sessions', t('start.btn.sessions', lang))].filter(Boolean)),
    row([btn('engine', t('start.btn.engine', lang)), btn('model', t('start.btn.model', lang)), btn('close', t('start.btn.close', lang))].filter(Boolean)),
    // topics: 'on' | 'off' — режим «диалоги» (если у бота включены темы), null — кнопки нет
    row(
      [
        btn('files', t('start.btn.files', lang)),
        btn('git', t('start.btn.git', lang)),
        btn('profile', t('start.btn.profile', lang)),
        ...(app ? [btn('templates', t('start.btn.templates', lang)), btn('support', t('start.btn.support', lang))] : []),
        btn('language', t('btn.language', lang)),
        ...(topics ? [btn('topics', t(topics === 'on' ? 'start.btn.topicsOn' : 'start.btn.topicsOff', lang))] : []),
      ].filter(Boolean),
    ),
  ].filter(Boolean);
  if (isAdmin) {
    rows.push(row([button(t('start.btn.users', lang), 'ui:users'), button(t('start.btn.invite', lang), 'ui:invite'), button(t('start.btn.active', lang), 'ui:active')]));
    rows.push(row([button(t('start.btn.settings', lang), 'ui:settings')]));
  }
  const head = app
    ? [
        t('app.start.title', lang, { name: escHtml(app.name) }),
        app.welcome ? neutralizeTgTags(app.welcome) : t('app.start.intro', lang),
        ...(app.showModel ? [t('app.start.info', lang, { engine: escHtml(engine), model: escHtml(model ?? t('auto', lang)) })] : []),
      ]
    : [
        t('start.title', lang),
        t('start.intro', lang, { engine: escHtml(engine) }),
        t('start.info', lang, { engine: escHtml(engine), model: escHtml(model ?? t('auto', lang)), level: escHtml(level), project: defuseTgTags(project) }), // путь — внутри кода
      ];
  return [
    ...head,
    ...(app?.quick ?? []),
    ...(topics === 'on' ? [t('start.topics', lang)] : []),
    ...rows,
    `<details><summary>${t('start.commands', lang)}</summary>\n\n${commands.map((c) => `- ${c}`).join('\n')}\n\n</details>`,
    ...(note ? [`<footer>${escHtml(note)}</footer>`] : []),
  ].join('\n\n');
}
