#!/bin/bash
# Rebuild the IPK + Homebrew Channel repo and copy it to a web root.
#   REPO_URL   public base URL of the repo   (default: https://repo.64alpacalane.uk)
#   REPO_ROOT  directory your web server serves for it (default: /var/www/hypergame-repo)
set -e
cd "$(dirname "$0")/.."
REPO_URL="${REPO_URL:-https://repo.64alpacalane.uk}"
REPO_ROOT="${REPO_ROOT:-/var/www/hypergame-repo}"
tools/build.sh "$REPO_URL"
sudo rsync -a dist/repo/ "$REPO_ROOT/"
sudo chown -R root:root "$REPO_ROOT"
echo "published: $REPO_URL/api/apps.json"
