import { ENV_PATH } from './app.mjs';
import { proxyEnabled } from './apiKeyProxy.mjs';
import { ADMIN_ID, db, langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { envAclRisk } from './protect.mjs';
import { ROOT, USER_WORKSPACES, prefOfUser, rootModeOf } from './projects.mjs';
import { SANDBOX } from './sandbox.mjs';
import { newWarningIds, SAFETY_WARNING_IDS, safetyWarningIds } from './safety.mjs';
import { ADMIN_SANDBOX } from './state.mjs';

const KEY = 'safetyWarnings';
const parse = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/** Все сотрудники с доступом ограничены своими папками (ни у кого нет общего корня, где пишут и администратор). */
export const allRestricted = (users = db.listUsers()) =>
  Boolean(ROOT) && users.filter((u) => u.status === 'active').every((u) => rootModeOf(prefOfUser(u), USER_WORKSPACES) !== 'shared');

export function maybeNotifySafety({
  database = db,
  sandbox = SANDBOX,
  activeUsers = db.listUsers().some((u) => u.status === 'active'),
  adminSandbox = ADMIN_SANDBOX,
  personalWorkspaces = allRestricted(),
  aclRisk = envAclRisk(ENV_PATH),
  proxy = proxyEnabled(process.env),
  lang = langOf(ADMIN_ID),
  send = (text) => say(ADMIN_ID, text),
} = {}) {
  const raw = parse(database.getSetting(KEY));
  const seen = Array.isArray(raw) ? raw.filter((id) => SAFETY_WARNING_IDS.includes(id)) : [];
  const ids = safetyWarningIds({ sandbox, activeUsers, adminSandbox, personalWorkspaces, aclRisk, proxy });
  const fresh = newWarningIds(ids, seen);
  if (!fresh.length) return [];
  database.setSetting(KEY, JSON.stringify([...new Set([...seen, ...fresh])]));
  send(`${t('warn.title', lang)}\n\n${fresh.map((id) => t(`warn.${id}`, lang)).join('\n\n')}`);
  log('предупреждения администратору:', fresh.join(', '));
  return fresh;
}
