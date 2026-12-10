import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { LOCALES, MESSAGES, resolveLocale, translate } from '../web/i18n.mjs';

test('every locale has exactly the English keys and the site emoji', () => {
  const keys = Object.keys(MESSAGES.en).sort();
  for (const { code } of LOCALES) assert.deepEqual(Object.keys(MESSAGES[code]).sort(), keys, code);
  assert.deepEqual(LOCALES.map(({ emoji, abbr }) => `${emoji} ${abbr}`), ['🇬🇧 EN', '🇷🇺 RU']);
});

test('every data-i18n key used in the page exists', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const used = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(match => match[1]);
  assert.ok(used.length > 20);
  for (const key of used) assert.ok(key in MESSAGES.en, key);
});

test('placeholders match between languages', () => {
  const names = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort().join();
  for (const key of ['out.dup', 'expiry.past', 'expiry.ok']) assert.equal(names(MESSAGES.ru[key]), names(MESSAGES.en[key]), key);
  assert.equal(translate('ru', 'out.dup', { n: 1 }), 'Повтор строки 1 · пропущена');
  assert.throws(() => translate('en', 'nope'), /Missing UI string/);
});

test('locale resolution prefers the query, then the saved choice, then the browser', () => {
  assert.equal(resolveLocale(), 'en');
  assert.equal(resolveLocale({ languages: ['ru-RU', 'en'] }), 'ru');
  assert.equal(resolveLocale({ languages: ['de-DE'] }), 'en');
  assert.equal(resolveLocale({ stored: 'en', languages: ['ru'] }), 'en');
  assert.equal(resolveLocale({ search: '?lang=ru', stored: 'en' }), 'ru');
  assert.equal(resolveLocale({ search: '?lang=xx', stored: 'bogus', languages: [] }), 'en');
});

test('every ready-made case has a title and description in each language', async () => {
  const cases = JSON.parse(await readFile(new URL('../fixtures/scenarios.json', import.meta.url), 'utf8'));
  for (const { id } of cases) for (const { code } of LOCALES) {
    assert.ok(`sc.${id}.t` in MESSAGES[code] && `sc.${id}.d` in MESSAGES[code], `${code} ${id}`);
  }
});
