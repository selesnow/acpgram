import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';

const home = mkdtempSync(join(tmpdir(), 'acpgram-filescan-'));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
const { MAX_TEXT_BYTES, digestOf, prescanFiles, prescannedScanner, scanFile, scanFileAsync, verdictOf } = await import('../src/app/fileScan.mjs');
/** Синхронная проверка для attachFiles({scan}) в тестах (в боте — prescanFiles в отдельном потоке). */
const secretScanner = (finder, onFound = () => {}) => (file) => {
  const r = scanFile(file.buffer, file.name, finder);
  if (r.found.length) onFound(r.found, file);
  return verdictOf(r);
};
const { createMasker } = await import('../src/app/secrets.mjs');
const { attachFiles } = await import('../src/files.mjs');
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const TOKEN = 'sk-live-0123456789ABCDEF';
const masker = createMasker([{ name: 'API_KEY', value: TOKEN }]);

function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.data);
    const body = deflateRawSync(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE((e.flags ?? 0) | 0x800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(raw), 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, body]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE((e.flags ?? 0) | 0x800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc32(raw), 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([ch, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('текстовый файл: секрет найден, чистый проходит', () => {
  assert.deepEqual(scanFile(Buffer.from(`a,b\n1,${TOKEN}`), 'out.csv', masker).found, ['API_KEY']);
  assert.deepEqual(scanFile(Buffer.from('a,b\n1,2'), 'out.csv', masker).found, []);
});

test('xlsx (zip): секрет в sharedStrings найден, в том числе в XML-экранированном виде', () => {
  const m = createMasker([{ name: 'DB_PASS', value: 'p&ss<word>12345' }]);
  const xlsx = makeZip([{ name: 'xl/sharedStrings.xml', data: '<si><t>p&amp;ss&lt;word&gt;12345</t></si>' }, { name: 'xl/workbook.xml', data: '<x/>' }]);
  assert.deepEqual(scanFile(xlsx, 'report.xlsx', m).found, ['DB_PASS']);
  const clean = makeZip([{ name: 'xl/sharedStrings.xml', data: '<si><t>hello</t></si>' }]);
  assert.deepEqual(scanFile(clean, 'report.xlsx', m), { found: [], unchecked: false });
});

test('вложенный zip проверяется; повреждённый архив — unchecked', () => {
  const inner = makeZip([{ name: 'a.txt', data: TOKEN }]);
  assert.deepEqual(scanFile(makeZip([{ name: 'inner.zip', data: inner }]), 'x.zip', masker).found, ['API_KEY']);
  const broken = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('обрезанный архив')]);
  assert.equal(scanFile(broken, 'x.xlsx', masker).unchecked, true);
});

test('тип — по содержимому, а не по расширению: переименованный файл с секретом найден', () => {
  assert.deepEqual(scanFile(Buffer.from(`LIVE=${TOKEN}`), 'pic.png', masker).found, ['API_KEY']);
  assert.deepEqual(scanFile(Buffer.from(`LIVE=${TOKEN}`), 'doc.pdf', masker).found, ['API_KEY']);
  assert.deepEqual(scanFile(Buffer.from('не zip'), 'x.xlsx', masker), { found: [], unchecked: false }, 'файл без сигнатуры zip — текст');
  const xlsxAsTxt = makeZip([{ name: 'xl/sharedStrings.xml', data: `<t>${TOKEN}</t>` }]);
  assert.deepEqual(scanFile(xlsxAsTxt, 'report.txt', masker).found, ['API_KEY'], 'zip под чужим расширением раскрыт');
});

test('gzip (.rds, .gz, .tgz) раскрывается; 7z, xz, bzip2 — непроверенные; UTF-16 найден', async () => {
  const { gzipSync } = await import('node:zlib');
  assert.deepEqual(scanFile(gzipSync(Buffer.from(`X\0\0${TOKEN}\0`)), 'env.rds', masker).found, ['API_KEY']);
  assert.deepEqual(scanFile(gzipSync(Buffer.from('a,b')), 'data.csv.gz', masker), { found: [], unchecked: false });
  assert.equal(scanFile(Buffer.from('not gzip but 1f8b'), 'x.gz', masker).found.length, 0);
  assert.equal(scanFile(Buffer.from([0x1f, 0x8b, 1, 2, 3]), 'bad.gz', masker).unchecked, true);
  for (const sig of [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], [0x42, 0x5a, 0x68]]) {
    const r = scanFile(Buffer.concat([Buffer.from(sig), Buffer.from('payload')]), 'x.bin', masker);
    assert.equal(r.unchecked, true);
    assert.match(r.why, /^opaque:/);
  }
  assert.deepEqual(scanFile(Buffer.from(`LIVE=${TOKEN}`, 'utf16le'), 'out.txt', masker).found, ['API_KEY'], 'вывод PowerShell в UTF-16');
});

test('attachFiles со scan: файл с секретом не отправляется, без секрета — уходит', () => {
  const cwd = join(home, 'proj');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, 'bad.csv'), `k,${TOKEN}`);
  writeFileSync(join(cwd, 'good.csv'), 'k,v');
  const blocked = [];
  const scan = secretScanner(masker, (names, f) => blocked.push([names, f.name]));
  const skips = [];
  const r = attachFiles('\u00000\u0000\n\u00001\u0000', [join(cwd, 'bad.csv'), join(cwd, 'good.csv')], {
    cwd,
    outbox: join(home, 'outbox'),
    failText: (name, reason) => `FAIL ${name} ${reason}`,
    onSkip: (_p, reason) => skips.push(reason),
    scan,
  });
  assert.match(r.text, /FAIL bad\.csv secret/);
  assert.equal(Object.keys(r.media).length, 1);
  assert.equal(Object.values(r.media)[0].name, 'good.csv');
  assert.deepEqual(blocked, [[['API_KEY'], 'bad.csv']]);
  assert.deepEqual(skips, ['secret']);
  assert.equal(r.text.includes(TOKEN), false);
});

test('непроверяемое не считается чистым: глубже двух уровней, большая запись, зашифрованная запись', () => {
  const lvl3 = makeZip([{ name: 'a.txt', data: TOKEN }]);
  const lvl2 = makeZip([{ name: 'l3.zip', data: lvl3 }]);
  const lvl1 = makeZip([{ name: 'l2.zip', data: lvl2 }]);
  assert.deepEqual(scanFile(lvl1, 'top.zip', masker).found, ['API_KEY'], 'верхний архив и два вложенных проверяются');
  const lvl0 = makeZip([{ name: 'l1.zip', data: lvl1 }]);
  const deep = scanFile(lvl0, 'top.zip', masker);
  assert.equal(deep.unchecked, true);
  assert.match(deep.why, /^deep:/);
  const big = makeZip([{ name: 'big.csv', data: Buffer.alloc(MAX_TEXT_BYTES + 1, 0x41) }]);
  assert.match(scanFile(big, 'x.zip', masker).why, /^large:/);
  const enc = makeZip([{ name: 'secret.csv', data: TOKEN, flags: 1 }]);
  const r = scanFile(enc, 'x.zip', masker);
  assert.equal(r.unchecked, true);
  assert.match(r.why, /^unreadable:/);
  assert.equal(secretScanner(masker)({ path: 'x', name: 'x.zip', buffer: enc }), 'unchecked');
});

test('проверка в отдельном потоке даёт тот же результат', async () => {
  const xlsx = makeZip([{ name: 'xl/sharedStrings.xml', data: `<t>${TOKEN}</t>` }]);
  const r = await scanFileAsync(xlsx, 'r.xlsx', masker.entries);
  assert.deepEqual(r.found, ['API_KEY']);
  const clean = await scanFileAsync(Buffer.from('a,b'), 'r.csv', masker.entries);
  assert.deepEqual(clean, { found: [], unchecked: false });
});

test('предпроверка: файл, изменённый после неё или не проверенный, не отправляется', async () => {
  const good = { path: '/p/good.csv', name: 'good.csv', buffer: Buffer.from('k,v') };
  const bad = { path: '/p/bad.csv', name: 'bad.csv', buffer: Buffer.from(`k,${TOKEN}`) };
  const results = await prescanFiles([good, bad], masker.entries);
  const found = [];
  const scan = prescannedScanner(results, (names) => found.push(...names));
  assert.equal(scan(good), null);
  assert.equal(scan(bad), 'secret');
  assert.deepEqual(found, ['API_KEY']);
  assert.equal(scan({ ...good, buffer: Buffer.from(`k,${TOKEN}`) }), 'unchecked', 'подмена после проверки');
  assert.equal(scan({ path: '/p/other.csv', name: 'other.csv', buffer: Buffer.from('x') }), 'unchecked');
  assert.equal(results.get('/p/good.csv').digest, digestOf(good.buffer));
});

test('проверка в отдельном потоке: не уложилась в таймаут — файл непроверенный, поток остановлен', async () => {
  const { scanFileAsync } = await import('../src/app/fileScan.mjs');
  const r = await scanFileAsync(Buffer.from('plain text'), 'slow.txt', [{ name: 'K_TOKEN', value: 'some-secret-value' }], { timeoutMs: 1 });
  assert.equal(r.unchecked, true);
  assert.match(r.why, /^timeout:slow\.txt$/);
  assert.deepEqual(r.found, []);
});
