// @ts-check
// Сборка словаря из доменных частей. Дубли ключей ловятся при загрузке модуля.
import { cliMessages_errors } from './messages/errors.mjs';
import { cliMessages_update } from './messages/update.mjs';
import { cliMessages_cli } from './messages/cli.mjs';
import { cliMessages_setup } from './messages/setup.mjs';
import { cliMessages_service } from './messages/service.mjs';
import { cliMessages_appInit } from './messages/appInit.mjs';
import { cliMessages_appCheck } from './messages/appCheck.mjs';
import { cliMessages_appLink } from './messages/appLink.mjs';
import { cliMessages_appEngines } from './messages/appEngines.mjs';
import { cliMessages_skill } from './messages/skill.mjs';

const parts = [
  cliMessages_errors,
  cliMessages_update,
  cliMessages_cli,
  cliMessages_setup,
  cliMessages_service,
  cliMessages_appInit,
  cliMessages_appCheck,
  cliMessages_appLink,
  cliMessages_appEngines,
  cliMessages_skill,
];

/** @type {I18nMessages} */
const messages = {};
for (const part of parts) {
  for (const [key, value] of Object.entries(part)) {
    if (Object.hasOwn(messages, key)) throw new Error(`i18n: duplicate key ${key}`);
    messages[key] = value;
  }
}

export const CLI_MESSAGES = messages;
