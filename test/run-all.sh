#!/usr/bin/env bash
# Runs the smoke suite + page E2E against BOTH the Node server and the Java MiniServer (JVM).
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
TOOLS="$ROOT/.build-tools"
export JAVA_HOME="${JAVA_HOME:-$TOOLS/jdk}"
[ -x "$JAVA_HOME/bin/java" ] || { echo "JDK missing — run scripts/build-apks.sh first"; exit 1; }
export PATH="$JAVA_HOME/bin:$PATH"

mkdir -p /tmp/bb-classes
javac -d /tmp/bb-classes android/app/src/main/java/com/mtabrzai/shootinggame/Json.java \
  android/app/src/main/java/com/mtabrzai/shootinggame/Game.java \
  android/app/src/main/java/com/mtabrzai/shootinggame/MiniServer.java || exit 1

fail=0
run_suite() { # name port room logfile
  local name=$1 port=$2 room=$3 log=$4
  echo "=== $name (room=$room) ==="
  BASE="http://127.0.0.1:$port" ROOM="$room" node test/smoke.mjs || fail=1
  BASE="http://127.0.0.1:$port" ROOM="$room" node test/pages.mjs || fail=1
}

# Node server
PORT=8899 nohup node server.js > /tmp/bb-node.log 2>&1 & NODE_PID=$!
sleep 1.2
ROOM=$(grep -o 'room=[A-Z0-9]*' /tmp/bb-node.log | cut -d= -f2)
run_suite "node server.js" 8899 "$ROOM" /tmp/bb-node.log
kill $NODE_PID 2>/dev/null
sleep 0.6

# Java MiniServer on the JVM
java -cp /tmp/bb-classes com.mtabrzai.shootinggame.MiniServer 8898 public "Java TV" > /tmp/bb-java.log 2>&1 & JAVA_PID=$!
sleep 1.5
ROOM=$(grep -o 'room=[A-Z0-9]*' /tmp/bb-java.log | cut -d= -f2)
run_suite "java MiniServer" 8898 "$ROOM" /tmp/bb-java.log
kill $JAVA_PID 2>/dev/null

[ $fail -eq 0 ] && echo "ALL SUITES PASSED" || echo "FAILURES PRESENT"
exit $fail
