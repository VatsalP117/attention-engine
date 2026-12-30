import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ownWords, readClaude, readCodex } from '../src/sessions.ts'

const write = (rows: unknown[]) => {
  const file = join(mkdtempSync(join(tmpdir(), 'stickout-test-')), 's.jsonl')
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'))
  return file
}
const T = (s: number) => new Date(Date.UTC(2026, 11, 31, 10, 0, s)).toISOString()

// The new shape matches session files written by Codex 0.180. The scripted call with exec_command is from its source.
test('codex: new prompt shape, old shape, and both at once', () => {
  const item = (text: string, s: number) => ({ timestamp: T(s), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', id: 'x', content: [{ type: 'text', text, text_elements: [] }] } } })
  const old = (text: string, s: number) => ({ timestamp: T(s), type: 'event_msg', payload: { type: 'user_message', message: text } })
  const s = readCodex(write([
    { timestamp: T(0), type: 'session_meta', payload: { id: 'abc', cwd: '/repo' } },
    old('fix the bug', 1), item('fix the bug', 1),
    { timestamp: T(3), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: '{"cmd":"npm test"}' } },
    { timestamp: T(4), type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'Process exited with code 1' } },
    { timestamp: T(9), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'c2', input: 'await tools.exec_command({cmd:"ls \\"a b\\""}); await tools.apply_patch("*** Begin Patch\\n*** Update File: src/a.ts\\n")' } },
    item('now add a test', 60),
  ]))!
  assert.deepEqual(s.prompts.map(p => p.text), ['fix the bug', 'now add a test'])
  assert.deepEqual(s.commands.map(c => [c.cmd, !!c.failed]), [['npm test', true], ['ls "a b"', false]])
  assert.deepEqual(s.edited, ['src/a.ts'])
  assert.equal(s.agentMs, 8000)
})

test('claude: answers are timed and are not counted as agent time', () => {
  const s = readClaude(write([
    { type: 'user', sessionId: 'a', cwd: '/repo', timestamp: T(0), message: { content: 'let people leave' } },
    { type: 'assistant', timestamp: T(5), message: { content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [] } }, { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'false' } }] } },
    { type: 'user', timestamp: T(6), message: { content: [{ type: 'tool_result', tool_use_id: 'b', is_error: true }] } },
    { type: 'user', timestamp: T(25), toolUseResult: { answers: { 'Keep it?': 'Keep' } }, message: { content: [{ type: 'tool_result', tool_use_id: 'q' }] } },
    { type: 'assistant', timestamp: T(30), message: { content: [{ type: 'tool_use', id: 'e', name: 'Edit', input: { file_path: '/repo/a.ts' } }] } },
  ]))!
  assert.equal(s.questions[0]!.ms, 20000)
  assert.equal(s.agentMs, 10000)
  assert.equal(s.commands[0]!.failed, true)
  assert.deepEqual(s.edited, ['/repo/a.ts'])
})

test('harness text is not taken for the person’s words', () => {
  assert.equal(ownWords('<system-reminder>drop table</system-reminder>fix it'), 'fix it')
  assert.equal(ownWords('<command-name>/clear</command-name>'), '')
})
