#!/bin/bash
# Needs TV_HOST (and TV_JUMP/JUMP_IP or XFER_IP for tools/tvput); see README "Development".
# Build, copy and install HyperGame on the TV, re-elevate its service and restart the daemon.
set -e
cd "$(dirname "$0")/.."
tools/build.sh "${1:-https://repo.64alpacalane.uk}" >/dev/null
IPK=$(ls -t dist/*.ipk | head -1)
tools/tvput "$IPK" /tmp/hypergame.ipk >/dev/null
tools/tvsh 'luna-send -w 60000 -i luna://com.webos.appInstallService/dev/install "{\"id\":\"com.ares.defaultName\",\"ipkUrl\":\"/tmp/hypergame.ipk\",\"subscribe\":true}" >/tmp/hg-install.log 2>&1 & sleep 15; grep -o "\"state\":\"[^\"]*\"" /tmp/hg-install.log | tail -1
/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service uk.co.alpacasarecool.hypergame.service >/dev/null 2>&1; ls-control scan-services >/dev/null 2>&1
for p in $(pgrep -f "uk.co.alpacasarecool.hypergame.service$"); do kill $p; done
for p in $(pgrep -f "hypergame.service/daemon/hypergame.js"); do kill $p; done
sleep 6; luna-send -n 1 -w 10000 luna://uk.co.alpacasarecool.hypergame.service/start "{}"; grep "starting" /tmp/hypergame.log | tail -1' 40
