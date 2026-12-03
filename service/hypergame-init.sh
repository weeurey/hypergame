#!/bin/sh
# HyperGame boot script (installed to /var/lib/webosbrew/init.d/80-hypergame).
# Runs before PicCap's autostart so the relay is listening when PicCap connects.
# Usage: 80-hypergame [start|stop]   (no argument = start, as Homebrew Channel does at boot)

DIR=/media/developer/apps/usr/palm/services/uk.co.alpacasarecool.hypergame.service
DATA=/home/root/.config/HyperGame
PIDFILE=/tmp/hypergame-supervisor.pid
LOG=/tmp/hypergame.log
NODE=/usr/bin/node

restore_piccap() {
  luna-send -n 1 -w 8000 luna://org.webosbrew.piccap.service/setSettings '{"address":"127.0.0.1","port":19400}' >/dev/null 2>&1
  luna-send -n 1 -w 8000 luna://org.webosbrew.piccap.service/stop '{}' >/dev/null 2>&1
  sleep 1
  luna-send -n 1 -w 8000 luna://org.webosbrew.piccap.service/start '{}' >/dev/null 2>&1
}

stop() {
  if [ -f "$PIDFILE" ]; then
    SUP=$(cat "$PIDFILE")
    kill "$SUP" 2>/dev/null
    rm -f "$PIDFILE"
  fi
  for P in $(pgrep -f "$DIR/daemon/hypergame.js"); do kill "$P" 2>/dev/null; done
}

case "$1" in
  stop)
    mkdir -p "$DATA"; touch "$DATA/disabled"
    stop
    restore_piccap
    exit 0
    ;;
esac

# HyperGame was uninstalled: hand PicCap back to HyperHDR and remove this script.
if [ ! -f "$DIR/daemon/hypergame.js" ]; then
  restore_piccap
  rm -f "$0"
  exit 0
fi

# switched off from the app: leave PicCap going straight to HyperHDR
[ -f "$DATA/disabled" ] && exit 0

# already running?
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then exit 0; fi

# supervisor: restart the daemon if it ever exits
(
  trap 'exit 0' TERM
  while [ -f "$DIR/daemon/hypergame.js" ] && [ ! -f "$DATA/disabled" ]; do
    [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1000000 ] && mv "$LOG" "$LOG.old"
    "$NODE" "$DIR/daemon/hypergame.js" >> "$LOG" 2>&1 &
    CHILD=$!
    trap 'kill $CHILD 2>/dev/null; exit 0' TERM
    wait $CHILD
    sleep 3
  done
) </dev/null >/dev/null 2>&1 &
echo $! > "$PIDFILE"
exit 0
