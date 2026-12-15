// Экраны журнала аудита пользователя приложения (только для администратора): /users → карточка → «📜 Журнал».
// Только чтение: данные в базе уже без секретов (маскирование идёт до записи). Здесь только оформление.
import { DEFAULT_LANG, t } from './i18n.mjs';
import { pageInfo, pageNav } from './pagination.mjs';
import { trunc } from './uiShared.mjs';
import { fmtCost } from './uiProgress.mjs';

export const AUDIT_PAGE = 8;
const SCREEN_MAX = 3800; // запас до лимита сообщения Telegram в 4096 знаков

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const when = (iso) => String(iso ?? '').replace('T', ' ').slice(5, 16);
/** Время с пометкой пояса: в базе хранится UTC, у пользователя бота свой часовой пояс. */
const whenUtc = (iso) => `${when(iso)} UTC`;
const mark = (r) => (r.error || r.stop_reason === 'error' ? '❌' : r.stop_reason === 'cancelled' ? '⏹' : r.finished_at === null ? '⏳' : '✅');

/** Событие журнала одной строкой: «Файл не отправлен — report.csv (secret)». */
export function eventLine(e, lang = DEFAULT_LANG) {
  let detail = {};
  try {
    detail = e.detail ? JSON.parse(e.detail) : {};
  } catch {
    /* повреждённая запись: показываем только вид */
  }
  const parts = Object.entries(detail).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : v}`);
  return `${t(`audit.kind.${e.kind}`, lang)}${parts.length ? ` — ${trunc(parts.join(' '), 160)}` : ''}`;
}

/**
 * Список последних запросов пользователя, постранично.
 * @param {{userId: number, name: string, rows: object[], total: number, page: number, events: object[], lang?: string}} o
 */
export function auditListView({ userId, name, rows, total, page, events = [], lang = DEFAULT_LANG }) {
  const { pages } = pageInfo(total, AUDIT_PAGE, page);
  const lines = events.length ? ['', t('audit.loose', lang), ...events.map((e) => `• ${whenUtc(e.at)} ${eventLine(e, lang)}`)] : [];
  const text = total
    ? [t('audit.listHead', lang, { name, total, page: page + 1, pages }), ...lines].join('\n')
    : [t('audit.listEmpty', lang, { name }), ...lines].join('\n');
  const buttons = rows.map((r) => [
    { text: trunc(`${mark(r)} ${when(r.started_at)} · ${oneLine(r.user_text) || '—'}${Number.isFinite(r.cost_usd) && r.cost_usd > 0 ? ` · $${fmtCost(r.cost_usd)}` : ''}`, 60), callback_data: `adm:jr:${r.id}` },
  ]);
  return {
    text,
    markup: { inline_keyboard: [...buttons, ...pageNav(page, pages, (p) => `adm:jl:${userId}:${p}`), [{ text: t('adm.toCard', lang), callback_data: `adm:u:${userId}` }]] },
  };
}

/** Шаги запроса: «• Команда — Rscript run.R · completed». */
function toolLines(tools, { max, clip, lang }) {
  const shown = tools.slice(0, max).map((x) => `• ${trunc(oneLine(x.description || x.title || x.tool), clip)}${x.status ? ` · ${x.status}` : ''}`);
  if (tools.length > max) shown.push(t('final.more', lang, { n: tools.length - max }));
  return shown;
}

/** Оценка ответа пользователем: «Оценка: 👎 — комментарий». Нет оценки — пустая строка. */
const ratingLine = (rating, lang) => (rating ? `${t('fb.cardHead', lang)}: ${rating.rating > 0 ? '👍' : '👎'}${rating.comment ? ` — ${trunc(oneLine(rating.comment), 300)}` : ''}` : '');

const permLine = (p) => `• ${trunc(oneLine(p.title), 140)} → ${p.outcome ?? '—'}`;

/**
 * Карточка запроса: текст, ответ (сокращённо), шаги с командами, решения по разрешениям и события.
 * @param {{req: object, tools: object[], perms: object[], events: object[], name: string, lang?: string}} o
 */
export function auditRequestView({ req, tools, perms, events, rating = null, name, lang = DEFAULT_LANG }) {
  const head = t('audit.reqHead', lang, {
    id: req.id,
    name,
    at: whenUtc(req.started_at),
    state: `${mark(req)} ${req.stop_reason ?? '…'}`,
    usage: [Number.isFinite(req.total_tokens) ? `${req.total_tokens} tok.` : '', Number.isFinite(req.cost_usd) && req.cost_usd > 0 ? `$${fmtCost(req.cost_usd)}` : ''].filter(Boolean).join(' · ') || '—',
  });
  const sections = [
    head,
    `${t('audit.request', lang)}:\n${trunc(String(req.user_text ?? ''), 500)}`,
    `${t('audit.answer', lang)}:\n${trunc(String(req.answer ?? req.error ?? '—'), 700)}`,
    ratingLine(rating, lang),
    tools.length ? `${t('audit.steps', lang, { n: tools.length })}:\n${toolLines(tools, { max: 12, clip: 110, lang }).join('\n')}` : '',
    perms.length ? `${t('audit.perms', lang)}:\n${perms.slice(0, 8).map(permLine).join('\n')}` : '',
    events.length ? `${t('audit.events', lang)}:\n${events.map((e) => `• ${eventLine(e, lang)}`).join('\n')}` : '',
  ].filter(Boolean);
  const text = trunc(sections.join('\n\n'), SCREEN_MAX);
  return {
    text,
    markup: {
      inline_keyboard: [
        [{ text: t('audit.exportReq', lang), callback_data: `adm:jx:${req.id}:r` }, { text: t('audit.exportSession', lang), callback_data: `adm:jx:${req.id}:s` }],
        [{ text: t('audit.back', lang), callback_data: `adm:jl:${req.user_id}:0` }],
      ],
    },
  };
}

/**
 * Полный текст запроса и сессии для выгрузки файлом Markdown (без сокращений ответа, вывод шагов — до 1500 знаков).
 * @param {{name: string, userId: number, items: {req: object, tools: object[], perms: object[], events: object[]}[], lang?: string}} o
 */
export function auditMarkdown({ name, userId, items, lang = DEFAULT_LANG }) {
  const out = [`# ${t('audit.mdTitle', lang, { name, id: userId })}`, ''];
  for (const { req, tools, perms, events, rating } of items) {
    out.push(`## #${req.id} · ${String(req.started_at ?? '')} · ${req.stop_reason ?? '…'}`, '');
    if (Number.isFinite(req.total_tokens) || Number.isFinite(req.cost_usd)) out.push(`${t('audit.usage', lang)}: ${req.total_tokens ?? '—'} tok., $${Number.isFinite(req.cost_usd) ? fmtCost(req.cost_usd) : '—'}`, '');
    out.push(`### ${t('audit.request', lang)}`, '', String(req.user_text ?? ''), '', `### ${t('audit.answer', lang)}`, '', String(req.answer ?? '—'));
    if (req.error) out.push('', `${t('audit.error', lang)}: ${req.error}`);
    if (rating) out.push('', ratingLine(rating, lang));
    if (tools.length) {
      out.push('', `### ${t('audit.steps', lang, { n: tools.length })}`, '');
      for (const x of tools) {
        out.push(`- **${x.tool ?? ''}** ${oneLine(x.description || '')} \`${oneLine(x.title || '')}\` · ${x.status ?? '—'}`);
        if (x.output) out.push('', '  ```', ...String(x.output).slice(0, 1500).split('\n').map((l) => `  ${l}`), '  ```', '');
      }
    }
    if (perms.length) out.push('', `### ${t('audit.perms', lang)}`, '', ...perms.map(permLine));
    if (events.length) out.push('', `### ${t('audit.events', lang)}`, '', ...events.map((e) => `- ${whenUtc(e.at)} ${eventLine(e, lang)}`));
    out.push('');
  }
  return out.join('\n');
}
