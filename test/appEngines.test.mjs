import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { APP_CONFIG_PATH, loadAppConfig } from '../src/app/config.mjs';
import { NEW_ENGINE_POLICY, commitAppConfig, saveAppEngines, updateAppEngines } from '../src/appEngines.mjs';

const ENGINE_IDS = ['gemini', 'claude', 'opencode'];

const baseConfig = () => ({
  name: 'Demo App',
  welcome: 'welcome.md',
  engines: {
    mode: 'fixed',
    default: 'opencode',
    allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } },
  },
  ui: { showSteps: true, showTokens: false, showModel: false },
  writable: ['work/'],
  customField: { keep: true },
});

function makeProject() {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-app-engines-'));
  mkdirSync(join(dir, '.acpgram'), { recursive: true });
  writeFileSync(join(dir, APP_CONFIG_PATH), `${JSON.stringify(baseConfig(), null, 2)}\n`, 'utf8');
  return dir;
}

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });

test('updateAppEngines: включение, выключение и смена основного движка меняют режим и сохраняют остальные поля', () => {
  const dir = makeProject();
  try {
    const opts = { engineIds: ENGINE_IDS, projectDir: dir };
    const raw = baseConfig();
    const added = updateAppEngines(raw, { add: 'claude' }, opts);
    assert.equal(added.ok, true);
    assert.equal(added.changed, true);
    assert.equal(added.raw.engines.mode, 'choice');
    assert.equal(added.raw.engines.default, 'opencode');
    assert.deepEqual(added.raw.engines.allowed.claude, NEW_ENGINE_POLICY);
    assert.deepEqual(added.raw.customField, { keep: true }, 'неизвестные поля файла сохраняются');
    assert.equal(added.config.engines.mode, 'choice');

    const again = updateAppEngines(added.raw, { add: 'claude' }, opts);
    assert.equal(again.ok, false);
    assert.equal(again.code, 'alreadyAdded');

    const unknown = updateAppEngines(added.raw, { add: 'nope' }, opts);
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, 'unknownEngine');

    const defaultRemove = updateAppEngines(added.raw, { remove: 'opencode' }, opts);
    assert.equal(defaultRemove.ok, false);
    assert.equal(defaultRemove.code, 'isDefault');

    const setDefault = updateAppEngines(added.raw, { setDefault: 'claude' }, opts);
    assert.equal(setDefault.ok, true);
    assert.equal(setDefault.raw.engines.default, 'claude');
    assert.equal(setDefault.raw.engines.mode, 'choice');

    const removed = updateAppEngines(setDefault.raw, { remove: 'opencode' }, opts);
    assert.equal(removed.ok, true);
    assert.equal(removed.raw.engines.mode, 'fixed');
    assert.deepEqual(Object.keys(removed.raw.engines.allowed), ['claude']);
    assert.equal(removed.raw.engines.default, 'claude');

    const notAllowedDefault = updateAppEngines(removed.raw, { setDefault: 'gemini' }, opts);
    assert.equal(notAllowedDefault.ok, false);
    assert.equal(notAllowedDefault.code, 'notAllowed');

    const sameDefault = updateAppEngines(removed.raw, { setDefault: 'claude' }, opts);
    assert.equal(sameDefault.ok, true);
    assert.equal(sameDefault.changed, false);

    // Если в сыром app.json с одним движком поле engines.default опущено, remove даёт isDefault, а add проставляет default
    const implicit = baseConfig();
    delete implicit.engines.default;
    const remImplicit = updateAppEngines(implicit, { remove: 'opencode' }, opts);
    assert.equal(remImplicit.ok, false);
    assert.equal(remImplicit.code, 'isDefault');
    const addImplicit = updateAppEngines(implicit, { add: 'claude' }, opts);
    assert.equal(addImplicit.ok, true);
    assert.equal(addImplicit.raw.engines.default, 'opencode');
    assert.equal(addImplicit.raw.engines.mode, 'choice');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('updateAppEngines: некорректный app.json не правится', () => {
  const dir = makeProject();
  try {
    const bad = { ...baseConfig(), engines: { mode: 'fixed', default: 'claude', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } } };
    const r = updateAppEngines(bad, { add: 'gemini' }, { engineIds: ENGINE_IDS, projectDir: dir });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'configInvalid');
    assert.ok(r.errors.some((e) => e.code === 'defaultNotAllowed'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saveAppEngines: пишет app.json атомарно, без git коммита сообщает skipped', async () => {
  const dir = makeProject();
  try {
    const saved = await saveAppEngines(dir, { add: 'claude' }, { engineIds: ENGINE_IDS, commit: true });
    assert.equal(saved.ok, true);
    assert.equal(saved.changed, true);
    assert.deepEqual(saved.commit, { committed: false, skipped: 'no-git' });
    const onDisk = JSON.parse(readFileSync(join(dir, APP_CONFIG_PATH), 'utf8'));
    assert.equal(onDisk.engines.mode, 'choice');
    assert.ok(onDisk.engines.allowed.claude);
    assert.deepEqual(onDisk.customField, { keep: true });
    const loaded = loadAppConfig(dir, { engineIds: ENGINE_IDS });
    assert.equal(loaded.ok, true);
    assert.equal(loaded.config.engines.default, 'opencode');

    const noCommit = await saveAppEngines(dir, { remove: 'claude' }, { engineIds: ENGINE_IDS, commit: false });
    assert.equal(noCommit.ok, true);
    assert.equal(noCommit.commit, null);
    assert.equal(JSON.parse(readFileSync(join(dir, APP_CONFIG_PATH), 'utf8')).engines.mode, 'fixed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('commitAppConfig: путь проекта через символическую ссылку (macOS /var → /private/var)', async (t) => {
  if (git(['--version'], process.cwd()).status !== 0) return t.skip('git недоступен');
  const dir = makeProject();
  const parent = mkdtempSync(join(tmpdir(), 'acpgram-app-engines-link-'));
  const link = join(parent, 'app-link');
  try {
    assert.equal(git(['init', '-q'], dir).status, 0);
    assert.equal(git(['add', '--', '.acpgram/app.json'], dir).status, 0);
    assert.equal(git(['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], dir).status, 0);
    try {
      symlinkSync(dir, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (e) {
      t.skip(`ссылки недоступны: ${e.code ?? e.message}`);
      return;
    }
    const saved = await saveAppEngines(link, { add: 'claude' }, { engineIds: ENGINE_IDS, commit: true });
    assert.equal(saved.ok, true);
    assert.equal(saved.commit?.committed, true, JSON.stringify(saved.commit));
    assert.match(saved.commit.sha ?? '', /^[0-9a-f]{4,}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test('commitAppConfig: коммитит только .acpgram/app.json, прочие изменения остаются в рабочем дереве', async (t) => {
  if (git(['--version'], process.cwd()).status !== 0) return t.skip('git недоступен');
  const dir = makeProject();
  try {
    writeFileSync(join(dir, 'AGENTS.md'), '# initial\n', 'utf8');
    assert.equal(git(['init', '-q'], dir).status, 0);
    assert.equal(git(['add', '--', '.acpgram/app.json', 'AGENTS.md'], dir).status, 0);
    assert.equal(git(['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], dir).status, 0);
    writeFileSync(join(dir, 'AGENTS.md'), '# changed by hand\n', 'utf8');

    const saved = await saveAppEngines(dir, { add: 'claude' }, { engineIds: ENGINE_IDS, commit: true });
    assert.equal(saved.ok, true);
    assert.equal(saved.commit?.committed, true, JSON.stringify(saved.commit));
    assert.match(saved.commit.sha ?? '', /^[0-9a-f]{4,}$/);

    const show = git(['show', '--name-only', '--pretty=format:', 'HEAD'], dir);
    assert.equal(show.status, 0, show.stderr);
    assert.equal(show.stdout.trim(), '.acpgram/app.json');
    const status = git(['status', '--porcelain'], dir);
    assert.match(status.stdout, /^ M AGENTS\.md$/m, 'ручная правка другого файла не закоммичена');
    assert.ok(!/app\.json/.test(status.stdout), 'app.json закоммичен и чист');

    const again = await commitAppConfig(dir, 'no changes');
    assert.deepEqual(again, { committed: false, skipped: 'nochange' });
    assert.equal(existsSync(join(dir, '.acpgram', 'app.json')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
