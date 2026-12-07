// @ts-check
// Просмотр merge request advanced-Git.
import { mergeRequestStatus } from '../../../gitApi.mjs';
import { recall } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { th } from '../../../ui.mjs';
import { backRow, esc, mark } from './shared.mjs';

async function onMrAction(st, h, ctx) {
  const { arg, lang, ack, edit } = h;
  const number = recall(st, arg)?.number;
  if (!number) return ack(t('proj.stale', lang));
  await ack();
  if (!ctx.repo?.account) return edit({ text: th('git.needAccount', lang, { host: ctx.repo?.host?.label ?? 'Git' }) });
  const status = await mergeRequestStatus(ctx.repo.host, ctx.repo.account.token, ctx.repo.state.remote, number);
  return edit({
    text: th('git.adv.mrStatus', lang, { n: number, state: `${mark(status.state)} ${esc(status.state)}`, checks: esc(status.checks ?? '—') }),
    markup: { inline_keyboard: [backRow(lang, 'gt:adv:m')] },
  });
}

export { onMrAction };
