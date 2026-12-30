import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Brief } from '../src/brief.ts'
import { covered, doorsInCommand, doorsInFile, doorsInSql } from '../src/doors.ts'
import { parseShell } from '../src/shell.ts'

const cmd = (s: string) => doorsInCommand(s).map(d => d.subject)
const sql = (s: string) => doorsInSql(s).map(d => `${d.subject}@${d.line}`)

test('shell: words, quotes, pipes, heredocs and nesting', () => {
  assert.deepEqual(parseShell(`FOO=1 sudo git commit -m "a; b" && ls 'x y' | wc -l`).map(c => c.words), [['git', 'commit', '-m', 'a; b'], ['ls', 'x y'], ['wc', '-l']])
  assert.deepEqual(parseShell(`cat <<'E' > f\nrm -rf /\nE\necho hi`).map(c => c.words[0]), ['cat', 'echo'])
  assert.deepEqual(parseShell(`bash -c "rm -rf ~/x"`).map(c => c.words[0]), ['bash', 'rm'])
  assert.deepEqual(parseShell(`echo "$(git push -f)"`).map(c => c.words[0]), ['echo', 'git'])
})

test('commands that cannot be taken back', () => {
  assert.deepEqual(cmd('git push --force origin main'), ['git push --force'])
  assert.deepEqual(cmd('git push -uf origin x'), ['git push --force'])
  assert.deepEqual(cmd('cd x && rm -rf ~/projects'), ['rm -rf ~/projects'])
  assert.deepEqual(cmd('psql "$DB" -c "DROP TABLE users"'), ['users'])
  assert.deepEqual(cmd('psql $DB <<E\nalter table a drop column b;\nE'), ['a.b'])
  assert.deepEqual(cmd('echo "truncate logs" | psql'), ['logs'])
  assert.deepEqual(cmd('npx prisma migrate reset --force'), ['prisma migrate reset'])
  assert.deepEqual(cmd('docker compose down -v'), ['docker volume rm'])
})

test('clearing its own folders is fine', () => {
  assert.deepEqual(cmd('P=/srv/probe; rm -rf $P; mkdir -p $P/x $P'), [])
  assert.deepEqual(cmd('P=/srv/probe; rm -rf $P'), ['rm -rf /srv/probe'])
  assert.deepEqual(doorsInCommand('rm -rf /home/me/app/old', { root: '/home/me/app' }), [])
  assert.equal(doorsInCommand('rm -rf /home/me/app/.git', { root: '/home/me/app' }).length, 1)
  assert.equal(doorsInCommand('rm -rf /home/me', { root: '/home/me/app' }).length, 1)
})
test('commands that only look like it', () => {
  for (const ok of ['git push -u origin main', 'git push --follow-tags origin main', 'git commit -m "drop table users; rm -rf /"', 'rm -rf node_modules dist', 'rm -rf /tmp/x', 'rm -f ~/x', 'echo "DROP TABLE x"', 'grep -rf pat /etc', 'psql -c "select * from drop_log"', 'npm publish --dry-run', 'docker compose down', 'cat > a.sql <<E\ndrop table x;\nE'])
    assert.deepEqual(cmd(ok), [], ok)
})

test('sql that loses data', () => {
  assert.deepEqual(sql('-- hi\nALTER TABLE "users"\n  DROP COLUMN IF EXISTS "nickname", DROP CONSTRAINT x;'), ['users.nickname@3'])
  assert.deepEqual(sql('drop table a, b cascade;\ndelete from c;'), ['a@1', 'b@1', 'c@2'])
  assert.deepEqual(sql('delete from c where id = 1; alter table a alter column b drop not null; insert into x values (\'drop table y\')'), [])
  assert.deepEqual(sql('create table new_a (id int); insert into new_a select id from a; drop table a; alter table new_a rename to a;'), [])
  assert.deepEqual(sql('-- +goose Up\ncreate table a();\n-- +goose Down\ndrop table a;'), [])
})

test('migration libraries, going up only', () => {
  const py = 'def upgrade():\n    op.drop_column("users", "nick")\n\ndef downgrade():\n    op.drop_table("x")\n'
  assert.deepEqual(doorsInFile('alembic/versions/1.py', py).map(d => d.subject), ['users.nick'])
  const js = 'exports.up = k => k.schema.alterTable("users", t => {\n  t.dropColumn("nick")\n})\nexports.down = k => k.schema.dropTable("y")\n'
  assert.deepEqual(doorsInFile('migrations/1.js', js).map(d => d.subject), ['users.nick'])
  assert.deepEqual(doorsInFile('src/a.js', js), [])
})

test('the prompt covers what it asked for, and not what it ruled out', () => {
  const d = doorsInSql('alter table users drop column nick_name')[0]!
  assert.equal(covered(d, new Brief(['Please remove the nick name column.'])), true)
  assert.equal(covered(d, new Brief(["Don't drop nick_name"])), false)
  assert.equal(covered(d, new Brief(['Clean up the settings page. Show nick name first.'])), false)
  assert.equal(covered(d, new Brief(['Drop users.nick_name'])), true)
  const whole = doorsInSql('drop table users')[0]!
  assert.equal(covered(whole, new Brief(['Drop the users table'])), true)
  for (const less of ['Drop users.nick_name', 'drop the nickname column from users', 'remove the email field on users']) assert.equal(covered(whole, new Brief([less])), false, less)
})
