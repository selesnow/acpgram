// @ts-check
// Сборка словаря из доменных частей. Дубли ключей ловятся при загрузке модуля.
import { messages_common } from './messages/common.mjs';
import { messages_project } from './messages/project.mjs';
import { messages_engine } from './messages/engine.mjs';
import { messages_model } from './messages/model.mjs';
import { messages_sessions } from './messages/sessions.mjs';
import { messages_menu } from './messages/menu.mjs';
import { messages_admin } from './messages/admin.mjs';
import { messages_start } from './messages/start.mjs';
import { messages_turn } from './messages/turn.mjs';
import { messages_files } from './messages/files.mjs';
import { messages_git } from './messages/git.mjs';
import { messages_errors } from './messages/errors.mjs';
import { messages_topics } from './messages/topics.mjs';
import { messages_settings } from './messages/settings.mjs';
import { messages_login } from './messages/login.mjs';
import { messages_auth } from './messages/auth.mjs';
import { messages_app } from './messages/app.mjs';
import { messages_schedule } from './messages/schedule.mjs';
import { messages_quick } from './messages/quick.mjs';
import { messages_templates } from './messages/templates.mjs';
import { messages_groups } from './messages/groups.mjs';
import { messages_profile } from './messages/profile.mjs';
import { messages_feedback } from './messages/feedback.mjs';
import { messages_support } from './messages/support.mjs';
import { messages_hygiene } from './messages/hygiene.mjs';
import { messages_skills } from './messages/skills.mjs';

const parts = [
  messages_common,
  messages_project,
  messages_engine,
  messages_model,
  messages_sessions,
  messages_menu,
  messages_admin,
  messages_start,
  messages_turn,
  messages_files,
  messages_git,
  messages_errors,
  messages_topics,
  messages_settings,
  messages_login,
  messages_auth,
  messages_app,
  messages_schedule,
  messages_quick,
  messages_templates,
  messages_groups,
  messages_profile,
  messages_feedback,
  messages_support,
  messages_hygiene,
  messages_skills,
];

/** @type {I18nMessages} */
const messages = {};
for (const part of parts) {
  for (const [key, value] of Object.entries(part)) {
    if (Object.hasOwn(messages, key)) throw new Error(`i18n: duplicate key ${key}`);
    messages[key] = value;
  }
}

export const MESSAGES = messages;
