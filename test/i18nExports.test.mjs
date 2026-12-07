import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import * as cliI18n from '../src/cli-i18n.mjs';
import * as i18n from '../src/i18n.mjs';
import { CLI_I18N_KEYS } from './fixtures/cli-i18n-keys.mjs';
import { I18N_KEYS } from './fixtures/i18n-keys.mjs';

const loadParts = async (url) => {
  const files = readdirSync(url).filter((name) => name.endsWith('.mjs'));
  const modules = await Promise.all(files.map((name) => import(new URL(name, url).href)));
  return modules.flatMap((mod) => Object.values(mod).filter((value) => value && typeof value === 'object'));
};

const i18nParts = await loadParts(new URL('../src/i18n/messages/', import.meta.url));
const cliParts = await loadParts(new URL('../src/i18n/cli/messages/', import.meta.url));

const I18N_EXPORTS = [
  'DEFAULT_LANG',
  'LANGS',
  'LANG_CODES',
  'LANG_PICK',
  'LOCALES',
  'MESSAGES',
  'errText',
  'grokError',
  'i18nError',
  'maskErrorPaths',
  'normLang',
  'pickLang',
  'plural',
  't',
];

const CLI_I18N_EXPORTS = [
  'CLI_LANGS',
  'CLI_MESSAGES',
  'detectLang',
  'getCliLang',
  'langFromLocale',
  'parseRegValue',
  'setCliLang',
  'tc',
];

test('i18n.mjs: набор публичных экспортов не меняется', () => {
  assert.deepEqual(Object.keys(i18n).sort(), I18N_EXPORTS);
});

test('cli-i18n.mjs: набор публичных экспортов не меняется', () => {
  assert.deepEqual(Object.keys(cliI18n).sort(), CLI_I18N_EXPORTS);
});

test('MESSAGES: набор ключей совпадает с фикстурой', () => {
  assert.deepEqual(Object.keys(i18n.MESSAGES).sort(), I18N_KEYS);
});

test('CLI_MESSAGES: набор ключей совпадает с фикстурой', () => {
  assert.deepEqual(Object.keys(cliI18n.CLI_MESSAGES).sort(), CLI_I18N_KEYS);
});

const assertNoDuplicates = (parts, label) => {
  const seen = new Set();
  for (const part of parts) {
    for (const key of Object.keys(part)) {
      assert.ok(!seen.has(key), `${label}: ключ «${key}» объявлен в двух доменных файлах`);
      seen.add(key);
    }
  }
};

test('i18n: доменные файлы не дублируют ключи', () => {
  assertNoDuplicates(i18nParts, 'i18n');
});

test('cli-i18n: доменные файлы не дублируют ключи', () => {
  assertNoDuplicates(cliParts, 'cli-i18n');
});
