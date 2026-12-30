import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proven } from '../src/reader.ts'
import { change } from './repo.ts'

test('a finding is thrown away unless its quote is in the change', () => {
  const c = change({ 'a.ts': 'x\n' }, { 'a.ts': 'x\nexport const REFUND_DAYS = 30\n' })
  const g = (quote: string, file = 'a.ts') => proven(c, [{ file, quote, title: 'It gives refunds for 30 days', why: 'You may want another limit.' }]).length
  assert.equal(g('export const REFUND_DAYS = 30'), 1)
  assert.equal(g('+ export  const REFUND_DAYS = 30'), 1)
  assert.equal(g('export const REFUND_DAYS = 60'), 0)
  assert.equal(g('export const REFUND_DAYS = 30', 'b.ts'), 0)
  assert.equal(g('x'), 0)
  assert.equal(proven(c, [null as never, {} as never]).length, 0)
})
