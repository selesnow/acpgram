// /skills: навыки для движка и проекта диалога — список, карточка, поиск, закреплённые и недавние.
// Кнопки: sk:h — первый экран; sk:l:<стр> — все навыки; sk:s — поиск; sk:x — отмена ввода;
// sk:v / sk:r / sk:t / sk:p:<ключ> — карточка, запуск, «дать задачу», закрепить. Ключ — хеш имени, а не номер:
// список меняется вместе с движком, проектом и набором навыков.
// Зависимости передаются снаружи (createSkillsUi), чтобы поведение проверялось без бота и агентов.
import { createHash } from 'node:crypto';
import { clearPendingInput, isPendingExpired, setPendingInput } from './pendingInput.mjs';
import { clamp, pageNav, pagesOf } from './pagination.mjs';
import { matchSkills, scanSkills, searchSkills, shortDescription, skillPrompt } from './skills/catalog.mjs';
import { saveSkillList, skillListKey } from './skills/store.mjs';
import { escHtml as esc } from './telegram.mjs';
import { btnText, cbCtx } from './uiActions.mjs';
import { occupy, release, touch } from './dialogTurn.mjs';

const PAGE = 8;
const RECENT_MAX = 5;
const QUICK_MAX = 10;
const SEARCH_MAX = 16;
const ALL_MAX = 150; // предел строк в раскрывающемся блоке: rich-сообщение не резиновое
const CARD_MAX = 2000;
const COPY_MAX = 256; // предел Telegram для кнопки copy_text

const keyOf = (title) => createHash('sha1').update(title).digest('hex').slice(0, 10);
const readJson = (text) => {
  try {
    const v = JSON.parse(text ?? 'null');
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};
const pairs = (list) => list.reduce((rows, x, i) => (i % 2 ? rows[rows.length - 1].push(x) : rows.push([x]), rows), []);

export function createSkillsUi(d) {
  const waitMs = d.waitMs ?? 8000;
  const L = (st) => d.langOf(st.userId);
  const tx = (st, key, vars) => d.t(`skills.${key}`, L(st), vars);

  const stored = (key) => readJson(d.db.getSetting(key)) ?? [];
  const store = (key, list) => d.db.setSetting(key, JSON.stringify(list));
  const pinsKey = (st) => `skills:pins:${st.userId}`;
  const recentKey = (st) => `skills:recent:${st.userId}`;
  const listKey = (st) => skillListKey(st.userId, d.engineOf(st).id, st.project);
  const remember = (st, title) => store(recentKey(st), [title, ...stored(recentKey(st)).filter((x) => x !== title)].slice(0, RECENT_MAX));

  /** Команды от работающего агента (дожидаясь их) или null — движок список не прислал. */
  async function liveCommands(agent) {
    for (let waited = 0; !agent.commandList && !agent.closed && waited < waitMs; waited += 100) await new Promise((r) => setTimeout(r, 100));
    return agent.commandList ?? null;
  }

  /**
   * Команды агента для движка и проекта диалога: от запущенного агента, из сохранённого списка, а без них — запуск
   * агента (запрос к модели не отправляется). На время запуска диалог «занят»: сообщения встают в очередь.
   * @returns {Promise<{commands?: {name: string}[], error?: string}>}
   */
  async function commandsOf(st) {
    const live = st.agent && !st.agent.closed && st.agent.engine?.id === d.engineOf(st).id ? st.agent : null;
    if (live?.commandList) return save(st, live.commandList);
    const cached = readJson(d.db.getSetting(listKey(st)));
    if (cached?.length) return { commands: cached };
    if (st.busy) return { error: tx(st, 'busy') };
    occupy(st);
    // без этого агент давно молчавшего диалога закрылся бы по неактивности сразу после запуска
    touch(st);
    let notice = null;
    try {
      if (!live) notice = await d.say(st.to, tx(st, 'loading'));
      const agent = await d.ensureAgent(st);
      const commands = await liveCommands(agent);
      return commands ? save(st, commands) : { error: tx(st, 'noList', { engine: d.engineOf(st).label }) };
    } catch (e) {
      d.log('навыки: агент не запустился:', e.message, '| пользователь', st.userId);
      return { error: tx(st, 'startFail', { msg: d.errText(e, L(st)) }) };
    } finally {
      release(st);
      if (notice?.message_id) await d.tg('deleteMessage', { chat_id: st.chatId, message_id: notice.message_id }).catch(() => {});
    }
  }

  function save(st, commands) {
    saveSkillList(d.db, st.userId, d.engineOf(st).id, st.project, commands);
    return { commands };
  }

  async function skillsOf(st) {
    const r = await commandsOf(st);
    // сообщение, присланное во время запуска агента, уходит в очередь и отправляется теперь
    if (st.queued && !st.busy) void Promise.resolve(d.drainQueue(st)).catch((e) => d.log('очередь:', e.message));
    if (!r.commands) return { error: r.error };
    return { skills: matchSkills(r.commands, scanSkills(d.rootsOf(st))) };
  }

  const line = (s) => {
    const short = shortDescription(s.description);
    return `<code>${esc(s.title)}</code>${short ? ` — ${esc(short)}` : ''}`;
  };
  const skillButton = (s, pins) => ({ text: btnText(`${pins.includes(s.title) ? '⭐ ' : ''}${s.title}`, 40), callback_data: `sk:v:${keyOf(s.title)}` });
  const backRow = (st) => [{ text: tx(st, 'btn.back'), callback_data: 'sk:h' }];

  /** Первый экран: закреплённые, недавние, навыки проекта и раскрывающийся список всех. */
  function homeView(st, skills) {
    const pins = stored(pinsKey(st));
    const byTitle = new Map(skills.map((s) => [s.title, s]));
    const shown = new Set();
    const take = (list) => list.filter((s) => s && !shown.has(s.title) && shown.add(s.title));
    const sections = [
      ['pinned', take(pins.map((x) => byTitle.get(x)))],
      ['recent', take(stored(recentKey(st)).map((x) => byTitle.get(x)))],
      ['project', take(skills.filter((s) => s.project))],
    ].filter(([, list]) => list.length);
    const head = tx(st, 'title', { engine: d.engineOf(st).label, n: skills.length });
    const html = [`<h3>${esc(head)}</h3>`];
    const plain = [head];
    for (const [name, list] of sections) {
      const title = tx(st, `section.${name}`);
      html.push(`<p><b>${esc(title)}</b><br>${list.map(line).join('<br>')}</p>`);
      plain.push('', title, ...list.map((s) => s.title));
    }
    const rows = skills.slice(0, ALL_MAX).map((s) => `<tr><td><code>${esc(s.title)}</code></td><td>${esc(shortDescription(s.description))}</td></tr>`);
    html.push(`<details><summary>${esc(tx(st, 'all', { n: skills.length }))}</summary><table>${rows.join('')}</table></details>`);
    const quick = sections.flatMap(([, list]) => list).slice(0, QUICK_MAX);
    const keyboard = [...pairs(quick.map((s) => skillButton(s, pins))), [{ text: tx(st, 'btn.all'), callback_data: 'sk:l:0' }, { text: tx(st, 'btn.search'), callback_data: 'sk:s' }]];
    return { text: plain.join('\n'), richHtml: html.join(''), markup: { inline_keyboard: keyboard } };
  }

  /** Строки «имя — описание» с кнопками под ними. */
  function listView(st, head, skills, extraRows = []) {
    const pins = stored(pinsKey(st));
    const html = `<p><b>${esc(head)}</b></p><p>${skills.map(line).join('<br>')}</p>`;
    const text = [head, '', ...skills.map((s) => `${s.title} — ${shortDescription(s.description)}`)].join('\n');
    return { text, richHtml: html, markup: { inline_keyboard: [...pairs(skills.map((s) => skillButton(s, pins))), ...extraRows, backRow(st)] } };
  }

  function pageView(st, skills, page) {
    const pages = pagesOf(skills.length, PAGE);
    const at = clamp(page, pages);
    const slice = skills.slice(at * PAGE, (at + 1) * PAGE);
    return listView(st, tx(st, 'all', { n: skills.length }), slice, pageNav(at, pages, (p) => `sk:l:${p}`));
  }

  function searchView(st, skills, query) {
    const found = searchSkills(skills, query);
    if (!found.length) return { text: tx(st, 'notFound', { query }), markup: { inline_keyboard: [[{ text: tx(st, 'btn.search'), callback_data: 'sk:s' }], backRow(st)] } };
    const head = tx(st, found.length > SEARCH_MAX ? 'foundMore' : 'found', { query, n: found.length, max: SEARCH_MAX });
    return listView(st, head, found.slice(0, SEARCH_MAX));
  }

  function cardView(st, s) {
    const key = keyOf(s.title);
    const pinned = stored(pinsKey(st)).includes(s.title);
    const full = s.description || tx(st, 'noDescription');
    const description = [...full].length > CARD_MAX ? `${[...full].slice(0, CARD_MAX).join('')}…` : full;
    const mark = s.project ? `\n${tx(st, 'fromProject')}` : '';
    const copy = `${skillPrompt(s.name)} `;
    return {
      text: `🧩 ${s.title}${mark}\n\n${description}`,
      richHtml: `<p>🧩 <b><code>${esc(s.title)}</code></b>${esc(mark).replace('\n', '<br>')}</p><p>${esc(description)}</p>`,
      markup: {
        inline_keyboard: [
          [{ text: tx(st, 'btn.task'), callback_data: `sk:t:${key}` }, { text: tx(st, 'btn.run'), callback_data: `sk:r:${key}` }],
          [...(copy.length <= COPY_MAX ? [{ text: tx(st, 'btn.copy'), copy_text: { text: copy } }] : []), { text: tx(st, pinned ? 'btn.unpin' : 'btn.pin'), callback_data: `sk:p:${key}` }],
          backRow(st),
        ],
      },
    };
  }

  const send = (st, view) => {
    const plain = () => d.say(st.to, view.text, { reply_markup: view.markup });
    if (!view.richHtml) return plain();
    return d.sendRichHtml(st.to, view.richHtml, view.markup).catch((e) => {
      d.log('навыки: rich-сообщение не отправлено:', e.message);
      return plain();
    });
  };

  /** Команда /skills [что искать]. */
  async function handleSkills(st, arg = '') {
    const { skills, error } = await skillsOf(st);
    if (error) return d.say(st.to, error);
    if (!skills.length) return d.say(st.to, tx(st, 'empty', { engine: d.engineOf(st).label }));
    const query = arg.trim();
    return send(st, query ? searchView(st, skills, query) : homeView(st, skills));
  }

  /** Отправляет агенту запрос с навыком (занят — в очередь). */
  async function run(st, s) {
    remember(st, s.title);
    await d.say(st.to, tx(st, 'running', { name: s.title }));
    d.log('навык', s.title, '| пользователь', st.userId);
    const prompt = skillPrompt(s.name);
    return st.busy ? d.enqueue(st, prompt) : d.runTurn(st, prompt);
  }

  async function onSkillsCallback(st, cb) {
    const { ack, edit } = cbCtx(st, cb, { alert: true, notModified: true, api: d.tg, send: d.say, logger: d.log });
    const [, action, arg] = String(cb.data ?? '').split(':');
    if (action === 'x') {
      await ack();
      if (st.pendingInput?.kind === 'skillTask' || st.pendingInput?.kind === 'skillSearch') clearPendingInput(st);
      return edit(tx(st, 'cancelled'));
    }
    if (action === 's') {
      await ack();
      setPendingInput(st, 'skillSearch');
      return d.say(st.to, tx(st, 'askSearch'), { reply_markup: cancelMarkup(st) });
    }
    await ack();
    const { skills, error } = await skillsOf(st);
    if (error) return d.say(st.to, error);
    if (action === 'h') return edit(homeView(st, skills));
    if (action === 'l') return edit(pageView(st, skills, Number(arg)));
    const s = skills.find((x) => keyOf(x.title) === arg);
    if (!s) return d.say(st.to, tx(st, 'stale'));
    if (action === 'v') return edit(cardView(st, s));
    if (action === 'p') {
      const pins = stored(pinsKey(st));
      store(pinsKey(st), pins.includes(s.title) ? pins.filter((x) => x !== s.title) : [...pins, s.title]);
      return edit(cardView(st, s));
    }
    if (action === 'r') return run(st, s);
    if (action === 't') {
      setPendingInput(st, 'skillTask', { name: s.name, title: s.title, engine: d.engineOf(st).id, project: st.project });
      return d.say(st.to, tx(st, 'askTask', { name: s.title }), { reply_markup: cancelMarkup(st) });
    }
    return undefined;
  }

  const cancelMarkup = (st) => ({ inline_keyboard: [[{ text: d.t('btn.cancel', L(st)), callback_data: 'sk:x' }]] });

  /** Слово для поиска после «🔍 Найти». true — текст принят, дальше его не обрабатывать. */
  async function onSkillSearchInput(st, text) {
    const wait = st.pendingInput;
    if (wait?.kind !== 'skillSearch') return false;
    clearPendingInput(st);
    if (isPendingExpired(wait) || text.startsWith('/')) return false;
    await handleSkills(st, text);
    return true;
  }

  /**
   * «✏️ Дать задачу»: следующее сообщение (или подпись к файлу) превращается в запрос с навыком. null — ожидания нет,
   * оно устарело (время, другой движок или проект) или это команда: текст идёт обычным путём.
   */
  function takeSkillTask(st, text) {
    const wait = st.pendingInput;
    if (wait?.kind !== 'skillTask') return null;
    clearPendingInput(st);
    if (isPendingExpired(wait) || wait.engine !== d.engineOf(st).id || wait.project !== st.project || text.startsWith('/')) return null;
    remember(st, wait.title);
    d.log('навык', wait.title, '| пользователь', st.userId);
    return skillPrompt(wait.name, text);
  }

  return { handleSkills, onSkillsCallback, onSkillSearchInput, takeSkillTask };
}
