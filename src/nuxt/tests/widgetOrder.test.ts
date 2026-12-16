import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moveWidget, normalizeWidgetOrder, splitWidgetColumns } from '../app/utils/widgetOrder.ts'

const WIDGETS = ['uptime', 'flux', 'pxe', 'talos', 'tokens']

test('använder standardordningen när inget är sparat', () => {
  assert.deepEqual(normalizeWidgetOrder(undefined, WIDGETS), WIDGETS)
  assert.deepEqual(normalizeWidgetOrder([], WIDGETS), WIDGETS)
  assert.deepEqual(normalizeWidgetOrder(null, WIDGETS), WIDGETS)
})

test('behåller den sparade ordningen', () => {
  const saved = ['tokens', 'uptime', 'talos', 'flux', 'pxe']

  assert.deepEqual(normalizeWidgetOrder(saved, WIDGETS), saved)
})

test('lägger nya widgets sist utan att röra den sparade ordningen', () => {
  const saved = ['pxe', 'uptime']
  const available = ['uptime', 'flux', 'pxe', 'talos', 'tokens', 'nagot-nytt']

  assert.deepEqual(normalizeWidgetOrder(saved, available), [
    'pxe',
    'uptime',
    'flux',
    'talos',
    'tokens',
    'nagot-nytt'
  ])
})

test('delar widgetarna i kolumner så jämnt som möjligt, i given ordning', () => {
  assert.deepEqual(splitWidgetColumns(WIDGETS, 3), [
    ['uptime', 'flux'],
    ['pxe', 'talos'],
    ['tokens']
  ])
  assert.deepEqual(splitWidgetColumns(WIDGETS, 2), [
    ['uptime', 'flux', 'pxe'],
    ['talos', 'tokens']
  ])
  assert.deepEqual(splitWidgetColumns(WIDGETS, 10), WIDGETS.map(id => [id]))
})

test('splitWidgetColumns tål tom lista och ogiltiga kolumnantal', () => {
  assert.deepEqual(splitWidgetColumns([], 3), [[]])
  assert.deepEqual(splitWidgetColumns(WIDGETS, 0), [WIDGETS])
  assert.deepEqual(splitWidgetColumns(WIDGETS, 100), WIDGETS.map(id => [id]))
})

test('hoppar över sparade id:n som inte längre finns', () => {
  const saved = ['borttagen', 'flux', 'uptime']

  assert.deepEqual(normalizeWidgetOrder(saved, WIDGETS), [
    'flux',
    'uptime',
    'pxe',
    'talos',
    'tokens'
  ])
})

test('ignorerar dubbletter i den sparade listan', () => {
  const saved = ['flux', 'flux', 'uptime']

  assert.deepEqual(normalizeWidgetOrder(saved, WIDGETS), [
    'flux',
    'uptime',
    'pxe',
    'talos',
    'tokens'
  ])
})

test('flyttar en widget framåt till målwidgetens plats', () => {
  assert.deepEqual(moveWidget(WIDGETS, 'uptime', 'pxe'), [
    'flux',
    'pxe',
    'uptime',
    'talos',
    'tokens'
  ])
})

test('flyttar en widget bakåt till målwidgetens plats', () => {
  assert.deepEqual(moveWidget(WIDGETS, 'tokens', 'flux'), [
    'uptime',
    'tokens',
    'flux',
    'pxe',
    'talos'
  ])
})

test('lämnar ordningen orörd när widgeten släpps på sig själv', () => {
  assert.deepEqual(moveWidget(WIDGETS, 'flux', 'flux'), WIDGETS)
})

test('lämnar ordningen orörd när ett id inte finns', () => {
  assert.deepEqual(moveWidget(WIDGETS, 'okänd', 'flux'), WIDGETS)
  assert.deepEqual(moveWidget(WIDGETS, 'flux', 'okänd'), WIDGETS)
})

test('returnerar en ny lista så att anroparens lista inte muteras', () => {
  const order = [...WIDGETS]
  const next = moveWidget(order, 'uptime', 'talos')

  assert.notEqual(next, order)
  assert.deepEqual(order, WIDGETS)
})
