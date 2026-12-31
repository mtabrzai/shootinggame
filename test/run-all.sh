#!/usr/bin/env bash
# All tests: rules, tilt maths, Node/Java parity, then network and browser tests against BOTH servers.
# Needs Node 20+, a JDK 17+ (javac) and Google Chrome.
set -uo pipefail
cd "$(dirname "$0")/.."
source test/serve.sh
if [ -z "${JAVA_HOME:-}" ] && [ -d .build-tools/jdk ]; then export JAVA_HOME="$PWD/.build-tools/jdk"; fi
[ -n "${JAVA_HOME:-}" ] && export PATH="$JAVA_HOME/bin:$PATH"
command -v javac > /dev/null || { echo "No JDK found: install one (17 or newer) or run scripts/build-apks.sh once"; exit 1; }
[ -d node_modules ] || npm ci --no-audit --no-fund
fail=0
step() { echo; echo "=== $1 ==="; shift; "$@" || fail=1; }

step "rules" node test/rules.mjs
compile_java || exit 1
step "tilt maths" java -cp "$CLASSES" com.mtabrzai.shootinggame.TiltTest
step "Node and Java play the same game" node test/parity.mjs "$CLASSES"
for kind in node java; do
  port=$([ $kind = node ] && echo 8899 || echo 8898)
  start_server $kind $port || { fail=1; continue; }
  export BASE="http://127.0.0.1:$port" ROOM
  step "network, $kind server" node test/smoke.mjs
  step "pages in Chrome, $kind server" node test/pages.mjs
  stop_server
  step "TV app closed and reopened, $kind server" node test/restart.mjs $kind $port "$CLASSES"
done
echo
[ $fail = 0 ] && echo "ALL TESTS PASSED" || echo "SOME TESTS FAILED"
exit $fail
