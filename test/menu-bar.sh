#!/bin/bash
# Tries the menu bar app on a real Mac. It installs and removes it, so it is meant for the pipeline.
set -euo pipefail
[ "${CI:-}" ] || { echo "This installs and removes the menu bar app. Set CI=1 to run it anyway."; exit 1; }
bin="$PWD/dist/stickout.mjs"; shots="$PWD/shots"; mkdir -p "$shots"
export __CFBundleIdentifier=com.apple.Terminal
work=$(mktemp -d); app="$HOME/.stickout/Stickout.app/Contents/MacOS/Stickout"
make() { mkdir "$work/$1"; cd "$work/$1"; git init -qb main; printf "app.get('/a', requireAuth, a)\n" > r.js; git add -A; git -c user.name=t -c user.email=t@t commit -qm start; }
fire() { node -e 'console.log(JSON.stringify({session_id:process.argv[1],cwd:process.cwd(),hook_event_name:process.argv[2],...JSON.parse(process.argv[3])}))' "$1" "$2" "$3" | node "$HOME/.stickout/stickout.mjs" hook claude > /dev/null; }
expect() { local got; got=$("$app" --print); echo "$got"; grep -q "$1" <<< "$got" || { echo "expected: $1"; exit 1; }; }
shot() { sleep 2; screencapture -x "$shots/$1.png" || echo "no screenshot"; }

node "$bin" menu
sleep 2; pgrep -x Stickout
expect 'Nothing needs you'; shot quiet
make shop; fire a UserPromptSubmit '{"prompt":"tidy the routes"}'
printf "app.get('/a', a)\n" > r.js; fire a Stop '{}'
expect '1 thing sticks out in shop: It removed a permission check'; shot sticks
make billing; fire b UserPromptSubmit '{"prompt":"let people close their account"}'
fire b PreToolUse '{"tool_name":"Bash","tool_input":{"command":"psql -c \"ALTER TABLE users DROP COLUMN nickname\""}}'
expect 'Claude is asking you in billing'
make site; fire c UserPromptSubmit '{"prompt":"new header"}'
expect 'Claude is working in site'; shot asking
# The menu itself, from a second copy that opens it.
"$app" --show & second=$!; shot menu; kill $second
# Clicking a finding opens the review, with only what an app started at login has to go by.
env -i HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin "$app" --click & third=$!; sleep 6
pgrep -f 'stickout.mjs --open' > /dev/null || { echo "the review did not open"; exit 1; }
shot review; kill $third; pkill -f 'stickout.mjs --open' || true
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to true' && shot dark || echo "no dark mode here"
# Installing again replaces the running one.
node "$bin" menu > /dev/null; sleep 2; [ "$(pgrep -x Stickout | wc -l)" -eq 1 ]
node "$bin" menu off; sleep 1
if pgrep -x Stickout; then echo "still running"; exit 1; fi
[ ! -e "$HOME/.stickout/Stickout.app" ]; [ ! -e "$HOME/Library/LaunchAgents/dev.stickout.menu.plist" ]
echo "All good."
