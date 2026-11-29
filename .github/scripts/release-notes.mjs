import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCALES = ['en', 'ru', 'ua'];

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function inline(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
}

export function notesTemplate() {
  return '<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->\n';
}

export function parseNotes(raw) {
  const groups = { high: [], normal: [], low: [] };
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('- ')) continue;
    let body = trimmed.slice(2);
    const marker = /^\[(high|normal|low)\]\s*/i.exec(body);
    const priority = marker ? marker[1].toLowerCase() : 'normal';
    if (marker) body = body.slice(marker[0].length);
    if (/^\[skip\]/i.test(body)) continue;
    groups[priority].push(`• ${inline(body)}`);
  }
  return [...groups.high, ...groups.normal, ...groups.low];
}

export async function readNotes(root, locale) {
  const path = join(root, '.github', 'release-notes', `${locale}.md`);
  return parseNotes(await readFile(path, 'utf8'));
}

export async function clearLocalNotes(root) {
  for (const locale of LOCALES) {
    await writeFile(join(root, '.github', 'release-notes', `${locale}.md`), notesTemplate(), 'utf8');
  }
}

export const notesRoot = fileURLToPath(new URL('../../', import.meta.url));
