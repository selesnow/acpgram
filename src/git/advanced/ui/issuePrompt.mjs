// @ts-check
// Запрос агенту по issue: задание пользователя и отдельно — текст issue как недоверенные данные от третьих лиц.
import { randomBytes } from 'node:crypto';
import { t } from '../../../i18n.mjs';

/** Предел длины данных issue в запросе (символы); задание и пояснение в него не входят. */
export const ISSUE_PROMPT_MAX = 12000;
// Описание не занимает всё место, если есть комментарии: решения часто обсуждаются именно в них
const BODY_SHARE = 8000;
const TITLE_MAX = 300;
// Обрезок комментария короче этого ничего не даёт
const COMMENT_MIN = 200;

/**
 * Разрывает «[[слово:» — формат меток, которыми агент управляет ботом ([[git:push]], [[send:…]]): процитированная из
 * чужой issue метка не должна сработать. Индексацию вида x[[1]] это не трогает.
 */
const defuse = (text) => String(text ?? '').replace(/\[\[(?=[ \t]*[a-z][a-z_-]*[ \t]*:)/gi, '[ [');

/**
 * Собирает запрос. issue — карточка из getIssue, comments — последние комментарии по порядку, hasOlder — есть ли более
 * ранние. Метка данных случайная: текст issue не может «закрыть» блок и выдать себя за слова пользователя.
 */
export function issuePrompt({ issue, comments, hasOlder, repo, lang }) {
  const tag = `issue-data-${randomBytes(4).toString('hex')}`;
  const cutMark = t('git.issues.agentCut', lang);
  const cut = (text, max) => {
    const chars = [...text];
    return chars.length > max ? `${chars.slice(0, Math.max(0, max)).join('')}\n${cutMark}` : text;
  };
  const length = (text) => [...text].length;

  const head = [`#${issue.number} ${cut(defuse(issue.title), TITLE_MAX)}`, `${t(`git.issues.state.${issue.state}`, lang)} · ${issue.author ?? '—'}`].join('\n');
  let left = ISSUE_PROMPT_MAX - length(head);
  const body = cut(defuse(issue.body).trim() || t('git.issues.noDesc', lang), comments.length ? Math.min(left, BODY_SHARE) : left);
  left -= length(body);

  // место достаётся самым свежим комментариям: идём с конца, в запрос кладём по порядку
  const blocks = [];
  let omitted = hasOlder;
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const block = `--- ${comments[i].author ?? '—'}, ${comments[i].createdAt ?? '—'}\n${defuse(comments[i].body).trim()}`;
    if (length(block) > left) {
      if (left >= COMMENT_MIN) blocks.unshift(cut(block, left));
      omitted = omitted || i > 0 || left < COMMENT_MIN;
      break;
    }
    blocks.unshift(block);
    left -= length(block);
  }
  if (omitted) blocks.unshift(t('git.issues.agentOmitted', lang));

  return [
    t('git.issues.agentTask', lang, { n: issue.number, repo }),
    t('git.issues.agentWarn', lang, { tag }),
    ...(issue.url ? [issue.url] : []),
    '',
    `<${tag}>`,
    head,
    '',
    body,
    ...(blocks.length ? ['', t('git.issues.commentsHead', lang, { n: issue.comments }), ...blocks] : []),
    `</${tag}>`,
  ].join('\n');
}
