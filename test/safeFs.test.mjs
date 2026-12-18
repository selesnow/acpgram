import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileSafetyError, openRegular, readRegularBuffer, readRegularText, writeNewText, writeTextAtomic } from '../src/safeFs.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'acpsafe-'));

test('readRegularText / readRegularBuffer: обычный файл читается, большой — tooBig', () => {
  const dir = tmp();
  try {
    const file = join(dir, 'a.txt');
    writeFileSync(file, 'привет');
    assert.equal(readRegularText(file), 'привет');
    assert.deepEqual(readRegularBuffer(file), Buffer.from('привет'));
    assert.throws(() => readRegularText(file, { maxBytes: 2 }), (e) => e instanceof FileSafetyError && e.reason === 'tooBig');
    assert.throws(() => readRegularText(join(dir, 'gone.txt')), (e) => e?.code === 'ENOENT');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('openRegular: ссылка отклоняется, если только не разрешено не проверять путь', (t) => {
  const dir = tmp();
  try {
    const file = join(dir, 'a.txt');
    const link = join(dir, 'link.txt');
    writeFileSync(file, 'данные');
    try {
      symlinkSync(file, link);
    } catch {
      t.diagnostic('ссылки недоступны — проверка пропущена');
      return;
    }
    assert.throws(() => openRegular(link), (e) => e instanceof FileSafetyError && e.reason === 'link');
    const opened = openRegular(link, { checkPath: false });
    try {
      assert.equal(opened.stat.isFile(), true);
    } finally {
      closeSync(opened.fd);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeNewText: создаёт новый файл и не перезаписывает существующий', () => {
  const dir = tmp();
  try {
    const file = join(dir, 'new.txt');
    writeNewText(file, 'новый');
    assert.equal(readFileSync(file, 'utf8'), 'новый');
    assert.throws(() => writeNewText(file, 'другой'), (e) => e?.code === 'EEXIST');
    assert.equal(readFileSync(file, 'utf8'), 'новый');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeTextAtomic: заменяет содержимое и не оставляет временных файлов', () => {
  const dir = tmp();
  try {
    const file = join(dir, 'settings.json');
    writeFileSync(file, '{"a":1}');
    writeTextAtomic(file, '{"b":2}');
    assert.equal(readFileSync(file, 'utf8'), '{"b":2}');
    assert.deepEqual(readdirSync(dir), ['settings.json']);
    const fresh = join(dir, 'fresh.txt');
    writeTextAtomic(fresh, 'новый');
    assert.equal(existsSync(fresh), true);
    assert.equal(readFileSync(fresh, 'utf8'), 'новый');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
