import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWNER_STALE_MS, claimOwner, defaultIsAlive, ownerPath, releaseOwner, touchOwner } from '../src/app/owner.mjs';
import { appStatus, initApp, releaseAppOwner, reloadApp, setAppOwner, touchAppOwner } from '../src/app/config.mjs';
import { setCliLang } from '../src/cli-i18n.mjs';
import { errorLine } from '../src/app/errorText.mjs';
import { t } from '../src/i18n.mjs';

setCliLang('ru');

const project = ({ git = true } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'acpowner-'));
  if (git) mkdirSync(join(dir, '.git'));
  return dir;
};
const read = (dir) => JSON.parse(readFileSync(ownerPath(dir), 'utf8'));
const A = { home: join(tmpdir(), 'bot-a'), instance: 'a' };
const B = { home: join(tmpdir(), 'bot-b'), instance: 'b' };
const alive = () => true;
const dead = () => false;

test('claimOwner: свободный проект захватывается, запись в .git/acpgram-owner.json', () => {
  const dir = project();
  try {
    assert.deepEqual(claimOwner(dir, { ...A, pid: 11, now: 1000 }), { ok: true });
    assert.deepEqual(read(dir), { home: A.home, instance: 'a', pid: 11, at: 1000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('claimOwner: свой замок обновляется, чужой живой — отказ с данными владельца', () => {
  const dir = project();
  try {
    claimOwner(dir, { ...A, pid: 11, now: 1000, isAlive: alive });
    assert.equal(claimOwner(dir, { ...A, pid: 12, now: 2000, isAlive: alive }).ok, true);
    assert.equal(read(dir).pid, 12);
    const r = claimOwner(dir, { ...B, pid: 21, now: 3000, isAlive: alive });
    assert.equal(r.ok, false);
    assert.equal(r.owner.instance, 'a');
    assert.equal(r.owner.home, A.home);
    assert.equal(read(dir).instance, 'a', 'чужая попытка замок не трогает');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('claimOwner: мёртвый владелец или просроченный heartbeat — замок переходит', () => {
  const dir = project();
  try {
    claimOwner(dir, { ...A, pid: 11, now: 1000 });
    assert.equal(claimOwner(dir, { ...B, pid: 21, now: 1500, isAlive: dead }).ok, true, 'pid не жив');
    assert.equal(read(dir).instance, 'b');
    assert.equal(claimOwner(dir, { ...A, pid: 12, now: 1500 + OWNER_STALE_MS - 1, isAlive: alive }).ok, false, 'heartbeat свежий');
    assert.equal(claimOwner(dir, { ...A, pid: 12, now: 1500 + OWNER_STALE_MS, isAlive: alive }).ok, true, 'heartbeat просрочен');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('claimOwner: повреждённый файл замка — проект свободен; без .git замок не нужен', () => {
  const dir = project();
  const plain = project({ git: false });
  try {
    writeFileSync(ownerPath(dir), '{не json');
    assert.equal(claimOwner(dir, { ...A }).ok, true);
    assert.equal(read(dir).instance, 'a');
    assert.deepEqual(claimOwner(plain, { ...A }), { ok: true, skipped: true });
    assert.ok(!existsSync(join(plain, '.git')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(plain, { recursive: true, force: true });
  }
});

test('defaultIsAlive: свой процесс жив, несуществующий — нет, EPERM считается живым', () => {
  assert.equal(defaultIsAlive(process.pid), true);
  assert.equal(defaultIsAlive(2 ** 22 + 12345), false);
  const kill = process.kill;
  try {
    process.kill = () => {
      throw Object.assign(new Error('x'), { code: 'EPERM' });
    };
    assert.equal(defaultIsAlive(1), true);
  } finally {
    process.kill = kill;
  }
});

test('touchOwner и releaseOwner работают только со своим замком', () => {
  const dir = project();
  try {
    claimOwner(dir, { ...A, pid: 11, now: 1000 });
    assert.equal(touchOwner(dir, { home: B.home, now: 5000 }), false);
    assert.equal(read(dir).at, 1000);
    assert.equal(touchOwner(dir, { home: A.home, now: 5000 }), true);
    assert.equal(read(dir).at, 5000);
    assert.equal(releaseOwner(dir, B.home), false);
    assert.ok(existsSync(ownerPath(dir)));
    assert.equal(releaseOwner(dir, A.home), true);
    assert.ok(!existsSync(ownerPath(dir)));
    assert.equal(releaseOwner(dir, A.home), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const writeApp = (dir) => {
  mkdirSync(join(dir, '.acpgram'), { recursive: true });
  writeFileSync(join(dir, '.acpgram', 'app.json'), JSON.stringify({
    name: 'T',
    engines: { mode: 'fixed', default: 'gemini', allowed: { gemini: { auth: 'shared', models: { mode: 'any' } } } },
    writable: ['out/'],
  }));
};

test('initApp: проект занят другим живым экземпляром — приложение не готово с понятной причиной; после ухода владельца reloadApp пускает', () => {
  const dir = project();
  const prevPid = process.pid;
  try {
    writeApp(dir);
    // владелец «a» — живой процесс (наш pid), мы — экземпляр «b»
    claimOwner(dir, { ...A, pid: prevPid });
    setAppOwner(B);
    const busy = initApp(dir, { engineIds: ['gemini'] });
    assert.equal(busy.enabled, true);
    assert.equal(busy.ready, false);
    assert.equal(busy.errors[0].field, 'project');
    assert.equal(busy.errors[0].code, 'ownedByOther');
    const line = errorLine(busy.errors[0], t, 'ru');
    assert.match(line, /занят другой экземпляр AcpGram «a»/);
    // владелец завершился (замок снят) — после перечитывания проект наш
    releaseOwner(dir, A.home);
    const free = reloadApp({ engineIds: ['gemini'] });
    assert.equal(free.ready, true);
    assert.equal(read(dir).instance, 'b');
    assert.equal(touchAppOwner(9999), true);
    assert.equal(read(dir).at, 9999);
    // смена/выключение проекта отпускает замок
    initApp('', { engineIds: ['gemini'] });
    assert.ok(!existsSync(ownerPath(dir)));
    assert.equal(appStatus().enabled, false);
  } finally {
    setAppOwner(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('initApp: без setAppOwner замок не используется (поведение прежнее)', () => {
  const dir = project();
  try {
    writeApp(dir);
    setAppOwner(null);
    assert.equal(initApp(dir, { engineIds: ['gemini'] }).ready, true);
    assert.ok(!existsSync(ownerPath(dir)));
    assert.equal(releaseAppOwner(), false);
  } finally {
    initApp('', { engineIds: ['gemini'] });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('touchAppOwner: ждали чужой замок — после ухода владельца проект забирается без «Перечитать конфиг»', () => {
  const dir = project();
  try {
    writeApp(dir);
    claimOwner(dir, { ...A, pid: process.pid });
    setAppOwner(B);
    assert.equal(initApp(dir, { engineIds: ['gemini'] }).ready, false);
    assert.equal(touchAppOwner(), false); // владелец ещё жив — остаёмся «не готово»
    assert.equal(appStatus().ready, false);
    releaseOwner(dir, A.home);
    touchAppOwner();
    assert.equal(appStatus().ready, true);
    assert.equal(read(dir).instance, 'b');
  } finally {
    setAppOwner(null);
    initApp('', { engineIds: ['gemini'] });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('touchAppOwner: замок перехватил другой живой экземпляр — приложение уходит в «не готово»', () => {
  const dir = project();
  try {
    writeApp(dir);
    setAppOwner(B);
    assert.equal(initApp(dir, { engineIds: ['gemini'] }).ready, true);
    // наш heartbeat «уснул», и экземпляр «a» перехватил замок как просроченный
    writeFileSync(ownerPath(dir), `${JSON.stringify({ home: A.home, instance: 'a', pid: process.pid, at: Date.now() })}\n`);
    assert.equal(touchAppOwner(), false);
    const s = appStatus();
    assert.equal(s.ready, false);
    assert.equal(s.errors[0].code, 'ownedByOther');
  } finally {
    setAppOwner(null);
    initApp('', { engineIds: ['gemini'] });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('claimOwner: свободный замок создаётся эксклюзивно — файл, появившийся у другого экземпляра, не перезаписывается', () => {
  const dir = project();
  try {
    // другой экземпляр создал замок между нашим чтением и записью: имитация — файл уже есть, а cur для нас был бы null
    assert.deepEqual(claimOwner(dir, { ...A, pid: process.pid, now: Date.now() }), { ok: true });
    const r = claimOwner(dir, { ...B, pid: 22, now: Date.now(), isAlive: alive });
    assert.equal(r.ok, false);
    assert.equal(read(dir).instance, 'a');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
