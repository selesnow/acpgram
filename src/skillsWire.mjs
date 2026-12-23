// Навыки в боте: связь skillsUi с диалогами, агентами и Telegram.
import { appRoot } from './app/config.mjs';
import { DATA_DIR, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { appEnvHomeOf } from './engineAuth.mjs';
import { errText, t } from './i18n.mjs';
import { HOME } from './projects.mjs';
import { skillHomes, skillRoots } from './skills/catalog.mjs';
import { createSkillsUi } from './skillsUi.mjs';
import { ensureAgent, engineOf, sandboxed } from './state.mjs';
import { dest, tg } from './telegram.mjs';
import { drainQueue, enqueue, runTurn } from './turn.mjs';

/** Каталоги навыков диалога: проект и домашние папки, которые видит агент этого пользователя. */
function rootsOf(st) {
  const appUser = isAppUser(st.userId);
  const project = appUser ? (appRoot() ?? st.project) : st.project;
  const inSandbox = sandboxed(st.userId, project);
  const { configDirs = [], skillDirs = [], skillEnvDirs = [] } = engineOf(st);
  const homes = skillHomes({ userId: st.userId, dataDir: DATA_DIR, home: HOME, appHome: appEnvHomeOf(st.userId), sandboxed: inSandbox });
  const envDirs = inSandbox ? [] : skillEnvDirs.map((name) => process.env[name]).filter((dir) => typeof dir === 'string' && dir !== '');
  return skillRoots({ project, homes, configDirs, skillDirs, envDirs, appOnly: appUser });
}

export const { handleSkills, onSkillsCallback, onSkillSearchInput, takeSkillTask } = createSkillsUi({
  db,
  say,
  tg,
  t,
  langOf,
  log,
  errText,
  engineOf,
  ensureAgent,
  runTurn,
  enqueue,
  drainQueue,
  rootsOf,
  sendRichHtml: (to, html, markup) => tg('sendRichMessage', { ...dest(to), rich_message: { html }, reply_markup: markup }),
});
