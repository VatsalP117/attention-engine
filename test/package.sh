#!/usr/bin/env bash
# Packs Stickout, installs the package into an empty project, and reviews a change with it.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'cd /; rm -rf "$work" || true' EXIT
cd "$here"
npm pack --silent --pack-destination "$work" >/dev/null
mkdir "$work/project" && cd "$work/project"
git init -q
git config user.name t && git config user.email t@example.com
echo '{"private":true}' > package.json
echo node_modules > .gitignore
npm install --silent --no-audit --no-fund --save-dev "$(ls ../stickout-*.tgz)"
printf "test('pays once', () => {\n  expect(pay()).toBe(1)\n})\n" > pay.test.js
git add -A && git commit -qm start
rm pay.test.js
npx --no-install stickout --version
out=$(npx --no-install stickout HEAD --print)
echo "$out"
grep -q 'pay.test.js' <<<"$out" || { echo 'The deleted test was not reported.'; exit 1; }
npx --no-install stickout on
npx --no-install stickout off
echo 'The package works.'
