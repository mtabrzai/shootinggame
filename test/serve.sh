# Helpers shared by the test scripts (source this file). Starts one of the two servers on a port.
CLASSES="${CLASSES:-/tmp/bb-classes}"
SRC=android/app/src/main/java/com/mtabrzai/shootinggame
compile_java() { rm -rf "$CLASSES" && mkdir -p "$CLASSES" && javac --release 17 -d "$CLASSES" $SRC/Json.java $SRC/Game.java $SRC/TiltMath.java $SRC/MiniServer.java test/java/*.java; }
# start_server node|java <port>  ->  sets SERVER_PID and ROOM
start_server() {
  local log; log=$(mktemp)
  if [ "$1" = node ]; then ROOM='' node server.js "$2" > "$log" 2>&1 &
  else ROOM='' java -cp "$CLASSES" com.mtabrzai.shootinggame.MiniServer "$2" public "Java TV" > "$log" 2>&1 & fi
  SERVER_PID=$!
  for _ in $(seq 100); do ROOM=$(grep -o 'room=[A-Z0-9]*' "$log" | head -1 | cut -d= -f2); [ -n "$ROOM" ] && return 0; sleep 0.1; done
  echo "the $1 server did not start:"; cat "$log"; return 1
}
stop_server() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; return 0; }
