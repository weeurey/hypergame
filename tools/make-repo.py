#!/usr/bin/env python3
"""Writes a Homebrew Channel repository for HyperGame into dist/repo.

Layout (same shape as repo.webosbrew.org):
  api/apps.json                         index Homebrew Channel reads
  apps/icons/<id>.png
  apps/<id>/full_description.html
  manifests/<id>.manifest.json          current manifest
  ipks/<id>_<version>_all.ipk           every version kept
  index.html                            human-readable landing page
"""
import hashlib, html, json, os, shutil, sys

base, ipk = sys.argv[1].rstrip('/'), sys.argv[2]
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
app = json.load(open(os.path.join(root, 'app/appinfo.json')))
aid, ver = app['id'], app['version']
out = os.path.join(root, 'dist/repo')
for d in ('api', 'apps/icons', f'apps/{aid}', 'manifests', 'ipks'):
    os.makedirs(os.path.join(out, d), exist_ok=True)

ipk_name = os.path.basename(ipk)
shutil.copy(ipk, os.path.join(out, 'ipks', ipk_name))
shutil.copy(os.path.join(root, 'tools/repo-icon.png'), os.path.join(out, 'apps/icons', aid + '.png'))
data = open(ipk, 'rb').read()

short = 'Game-aware lighting for HyperHDR + PicCap: police lights when GTA VI gives you a wanted level, and your own scripts for other games.'
manifest = {
    'id': aid, 'version': ver, 'type': 'web', 'title': app['title'],
    'appDescription': app['appDescription'],
    'iconUri': f'{base}/apps/icons/{aid}.png',
    'sourceUrl': 'https://github.com/weeurey/hypergame',
    'rootRequired': True,
    'ipkUrl': f'{base}/ipks/{ipk_name}',
    'ipkHash': {'sha256': hashlib.sha256(data).hexdigest()},
    'ipkSize': len(data),
}
json.dump(manifest, open(os.path.join(out, 'manifests', aid + '.manifest.json'), 'w'), indent=2)

pkg = {
    'id': aid, 'title': app['title'], 'iconUri': manifest['iconUri'],
    'manifestUrl': f'{base}/manifests/{aid}.manifest.json',
    'manifest': manifest, 'pool': 'main', 'category': 'amblight',
    'requirements': {'webosRelease': '>=4.0'},
    'shortDescription': short,
    'fullDescriptionUrl': f'{base}/apps/{aid}/full_description.html',
}
apps = {'paging': {'page': 1, 'count': 1, 'maxPage': 1, 'itemsTotal': 1, 'prevUrl': None, 'nextUrl': None}, 'packages': [pkg]}
json.dump(apps, open(os.path.join(out, 'api/apps.json'), 'w'), indent=2)

desc = f"""<p>{html.escape(short)}</p>
<p><b>Needs:</b> a rooted LG TV with Homebrew Channel, PicCap and HyperHDR (both from the official Homebrew Channel repo).</p>
<ul>
<li>Sits between PicCap and HyperHDR and reads the picture; HyperHDR keeps getting it unchanged.</li>
<li>Runs game scripts and plays effects (police lights, pulse, strobe, solid, or any HyperHDR effect) above the normal lighting.</li>
<li>Only runs on the inputs you choose, for example the HDMI input your console is on.</li>
<li>Web interface on port 8095 (PIN shown on the TV) to switch scripts on, tune them on saved captures, and write or upload your own.</li>
</ul>"""
open(os.path.join(out, f'apps/{aid}/full_description.html'), 'w').write(desc)

page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HyperGame repository</title><style>
body{{margin:0;background:#0e1116;color:#e6e9ee;font:16px/1.5 system-ui,sans-serif}}main{{max-width:760px;margin:0 auto;padding:40px 20px}}
h1{{display:flex;align-items:center;gap:14px}}img{{width:64px}}code{{background:#1d232c;padding:3px 8px;border-radius:6px;font-size:15px}}
.card{{background:#161b22;border:1px solid #2a313c;border-radius:10px;padding:18px 22px;margin:18px 0}}a{{color:#4d8dff}}li{{margin:6px 0}}
</style></head><body><main>
<h1><img src="apps/icons/{aid}.png" alt="">HyperGame</h1>
<p>{html.escape(short)}</p>
<div class="card"><h2>Install on your LG TV</h2><ol>
<li>Open <b>Homebrew Channel</b> on the TV, then <b>Settings</b>.</li>
<li>Choose <b>Add repository</b> and enter <code>{html.escape(base)}</code></li>
<li>Go back to the app list, open <b>HyperGame</b> and install it.</li>
<li>Open HyperGame on the TV. It shows the web address and PIN to use from your phone or computer.</li>
</ol></div>
<div class="card"><h2>Current version</h2><p>{html.escape(ver)} · <a href="ipks/{html.escape(ipk_name)}">{html.escape(ipk_name)}</a><br>
<small>SHA-256 {manifest['ipkHash']['sha256']}</small></p></div>
<div class="card"><h2>Needs</h2>{desc}</div>
</main></body></html>"""
open(os.path.join(out, 'index.html'), 'w').write(page)
print(f'repo written to {out} for {base} (version {ver})')
