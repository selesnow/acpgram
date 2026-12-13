import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_SECRETS_NOTE, appNotes, appRoleNote } from '../src/app/notes.mjs';
import { SECRETS_NOTE } from '../src/files.mjs';

test('подсказка о секретах приложения не отправляет пользователя в /files', () => {
  assert.ok(!APP_SECRETS_NOTE.includes('/files'));
  assert.ok(APP_SECRETS_NOTE.includes('developer of this application'));
  assert.ok(SECRETS_NOTE.includes('/files'), 'подсказка разработчика прежняя');
});

test('appRoleNote: перечисляет writable и запрещает менять приложение', () => {
  const note = appRoleNote({ writable: ['work/', 'output/'] });
  assert.ok(note.startsWith('[AcpGram]'));
  assert.ok(note.includes('"work/", "output/"'));
  assert.ok(note.includes('AGENTS.md'));
  assert.ok(!note.includes('git'), 'про Git пользователю приложения не говорим');
});

test('appRoleNote: без writable запись в проект не предлагается', () => {
  const note = appRoleNote({});
  assert.ok(note.includes('Do not create or change files inside the project folder'));
});

test('appNotes: два сообщения — секреты и роль', () => {
  const notes = appNotes({ writable: ['work/'] });
  assert.equal(notes.length, 2);
  assert.equal(notes[0], APP_SECRETS_NOTE);
});
