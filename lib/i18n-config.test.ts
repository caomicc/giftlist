import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLocale } from './i18n-config.ts'

test('Accept-Language picks the supported locale with the highest weight', () => {
  assert.equal(matchLocale('ru-RU,ru;q=0.9,en;q=0.8'), 'ru')
  assert.equal(matchLocale('de, en;q=0.5, ru;q=0.9'), 'ru') // weight, not position
  assert.equal(matchLocale('ru;q=0, en'), 'en') // q=0 means "not this one"
  assert.equal(matchLocale('EN-us'), 'en')
})

test('no supported language falls back to English', () => {
  for (const header of [null, '', '*', 'de, fr;q=0.8']) assert.equal(matchLocale(header), 'en')
})
