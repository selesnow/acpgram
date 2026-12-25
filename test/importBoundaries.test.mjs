import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = resolve(fileURLToPath(new URL('../src/', import.meta.url)));
const I18N = resolve(SRC, 'i18n');
const ADVANCED = resolve(SRC, 'git', 'advanced');
const DOMAIN = resolve(ADVANCED, 'domain');
const UI = resolve(ADVANCED, 'ui');
const WINREG = resolve(SRC, 'winReg.mjs');
const GIT = resolve(SRC, 'git.mjs');
const GIT_INSPECT = resolve(SRC, 'gitInspect.mjs');
const I18N_FACADE = resolve(SRC, 'i18n.mjs');

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.name.endsWith('.mjs') ? [path] : [];
  });

const files = [...walk(I18N), ...walk(ADVANCED)];

const importsOf = (file) => {
  const text = readFileSync(file, 'utf8');
  const specs = [];
  for (const match of text.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)) specs.push(match[2]);
  for (const match of text.matchAll(/^\s*import\s+(['"])([^'"]+)\1/gm)) specs.push(match[2]);
  return [...new Set(specs)];
};

const inside = (path, dir) => path === dir || path.startsWith(`${dir}${sep}`);
const shown = (path) => relative(SRC, path).split(sep).join('/');

const resolved = (file, spec) => resolve(dirname(file), spec);
const isExternal = (spec) => !spec.startsWith('.');

test('i18n импортирует только node:*, себя и src/winReg.mjs', () => {
  for (const file of walk(I18N)) {
    for (const spec of importsOf(file)) {
      if (spec.startsWith('node:')) continue;
      if (isExternal(spec)) assert.fail(`${shown(file)} -> ${spec}: внешний пакет запрещён`);
      const target = resolved(file, spec);
      assert.ok(inside(target, I18N) || target === WINREG, `${shown(file)} -> ${shown(target)}: i18n не должен зависеть от бота`);
    }
  }
});

test('git/advanced/domain импортирует только node:*, git.mjs, gitInspect.mjs, i18n и domain', () => {
  const allowed = new Set([GIT, GIT_INSPECT, I18N_FACADE]);
  for (const file of walk(DOMAIN)) {
    for (const spec of importsOf(file)) {
      if (spec.startsWith('node:')) continue;
      if (isExternal(spec)) assert.fail(`${shown(file)} -> ${spec}: внешний пакет запрещён`);
      const target = resolved(file, spec);
      assert.ok(inside(target, DOMAIN) || allowed.has(target), `${shown(file)} -> ${shown(target)}: домен не должен зависеть от UI, состояния или Telegram`);
    }
  }
});

test('git/advanced/ui не выходит за пределы src/git/advanced и корневых модулей src', () => {
  for (const file of walk(UI)) {
    for (const spec of importsOf(file)) {
      if (spec.startsWith('node:')) continue;
      if (isExternal(spec)) assert.fail(`${shown(file)} -> ${spec}: внешний пакет запрещён`);
      const target = resolved(file, spec);
      assert.ok(inside(target, ADVANCED) || dirname(target) === SRC, `${shown(file)} -> ${shown(target)}: UI импортирует только src/git/advanced и корневые модули src`);
    }
  }
});

test('внутри src/i18n и src/git/advanced нет циклов относительных импортов', () => {
  const known = new Set(files);
  const graph = new Map();
  for (const file of files) {
    const edges = [];
    for (const spec of importsOf(file)) {
      if (isExternal(spec) || spec.startsWith('node:')) continue;
      const target = resolved(file, spec);
      if (known.has(target)) edges.push(target);
    }
    graph.set(file, edges);
  }
  const state = new Map();
  const stack = [];
  const visit = (file) => {
    state.set(file, 'visiting');
    stack.push(file);
    for (const target of graph.get(file) ?? []) {
      const status = state.get(target);
      if (status === 'visiting') {
        const cycle = [...stack.slice(stack.indexOf(target)), target].map(shown).join(' -> ');
        assert.fail(`цикл импортов: ${cycle}`);
      }
      if (!status) visit(target);
    }
    stack.pop();
    state.set(file, 'done');
  };
  for (const file of files) if (!state.get(file)) visit(file);
});

// Группы модулей src/, связанных циклом импортов (компоненты сильной связности графа). Новые циклы запрещены:
// список может только сокращаться.
const KNOWN_CYCLES = [['agentMarks.mjs', 'files.mjs']];

function cyclesIn(list) {
  const known = new Set(list);
  const edges = new Map(list.map((file) => [file, importsOf(file)
    .filter((spec) => !isExternal(spec) && !spec.startsWith('node:'))
    .map((spec) => resolved(file, spec))
    .filter((target) => known.has(target))]));
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const groups = [];
  const visit = (file) => {
    index.set(file, index.size);
    low.set(file, index.get(file));
    stack.push(file);
    onStack.add(file);
    for (const target of edges.get(file)) {
      if (!index.has(target)) {
        visit(target);
        low.set(file, Math.min(low.get(file), low.get(target)));
      } else if (onStack.has(target)) low.set(file, Math.min(low.get(file), index.get(target)));
    }
    if (low.get(file) !== index.get(file)) return;
    const group = stack.splice(stack.indexOf(file));
    for (const member of group) onStack.delete(member);
    if (group.length > 1) groups.push(group.map(shown).sort());
  };
  for (const file of list) if (!index.has(file)) visit(file);
  return groups.sort((a, b) => a[0].localeCompare(b[0]));
}

test('во всём src/ нет новых циклов импортов', () => {
  assert.deepEqual(cyclesIn(walk(SRC)), KNOWN_CYCLES);
});
