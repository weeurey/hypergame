#!/bin/bash
# Builds dist/<id>_<version>_all.ipk and a Homebrew Channel repository in dist/repo.
# Usage: tools/build.sh [repo base url]
set -euo pipefail
cd "$(dirname "$0")/.."
BASE_URL="${1:-https://repo.64alpacalane.uk}"
ID=$(python3 -c "import json;print(json.load(open('app/appinfo.json'))['id'])")
VER=$(python3 -c "import json;print(json.load(open('app/appinfo.json'))['version'])")
SVC="$ID.service"

# keep every version string in step with appinfo.json
python3 - "$VER" <<'EOF'
import json, sys
v = sys.argv[1]
for p in ('service/package.json', 'service/daemon/version.json'):
    d = json.load(open(p)); d['version'] = v; json.dump(d, open(p, 'w'), indent=2); open(p, 'a').write('\n')
EOF

for f in service/service.js service/daemon/hypergame.js service/daemon/lib/*.js service/daemon/web/app.js service/daemon/scripts/*.js; do node --check "$f"; done
sh -n service/hypergame-init.sh

rm -rf build && mkdir -p build/data/usr/palm/applications/"$ID" build/data/usr/palm/services/"$SVC" build/data/usr/palm/packages/"$ID" build/control dist
cp -r app/. build/data/usr/palm/applications/"$ID"/
cp -r service/. build/data/usr/palm/services/"$SVC"/
chmod 755 build/data/usr/palm/services/"$SVC"/hypergame-init.sh
cat > build/data/usr/palm/packages/"$ID"/packageinfo.json <<EOF
{
  "app": "$ID",
  "id": "$ID",
  "loc_name": "HyperGame",
  "package_format_version": 2,
  "services": ["$SVC"],
  "vendor": "64 Alpacas Are Cool",
  "version": "$VER"
}
EOF
SIZE=$(du -sk build/data | cut -f1)
cat > build/control/control <<EOF
Package: $ID
Version: $VER
Section: misc
Priority: optional
Architecture: all
Installed-Size: $SIZE
Maintainer: 64 Alpacas Are Cool
Description: HyperGame - game-aware lighting effects for HyperHDR and PicCap
webOS-Package-Format-Version: 2
webOS-Packager-Version: x.y.x
EOF
echo "2.0" > build/debian-binary
TAROPTS=(--owner=0 --group=0 --numeric-owner --sort=name --mtime=@0 --format=gnu)
tar "${TAROPTS[@]}" -czf build/control.tar.gz -C build/control .
tar "${TAROPTS[@]}" -czf build/data.tar.gz -C build/data .
IPK="dist/${ID}_${VER}_all.ipk"
rm -f "$IPK"
(cd build && ar -rc "../$IPK" debian-binary control.tar.gz data.tar.gz)
echo "built $IPK ($(stat -c %s "$IPK") bytes)"

python3 tools/make-repo.py "$BASE_URL" "$IPK"
