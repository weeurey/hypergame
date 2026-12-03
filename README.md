<p align="center"><img src="tools/repo-icon.png" width="96" alt=""></p>

# HyperGame

**Game-aware lighting for HyperHDR on LG webOS TVs.** HyperGame watches the picture your TV is already capturing for ambient lighting and reacts to what happens in a game. The built-in script turns your lights into **police lights when you get a wanted level in GTA VI**, slows them down while the cops are searching for you, and hands the lights back to normal screen-matched lighting once you lose them.

You can tune scripts from a web page on your phone, save captures to calibrate against, and write or upload your own scripts for other games.

## What you need

HyperGame is an add-on for an existing ambient lighting setup. You must already have:

- an LG webOS TV that is **rooted** with [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) installed, and Homebrew Channel → Settings showing **Root status: ok**;
- **[HyperHDR](https://github.com/webosbrew/hyperhdr-webos-loader)** installed from Homebrew Channel and driving your LEDs;
- **[PicCap](https://github.com/TBSniller/piccap)** installed from Homebrew Channel, sending the picture to HyperHDR on the TV (the default: address `127.0.0.1`, port `19400`).

If your TV lighting already follows the picture, you're ready.

## Install

### From the HyperGame repository (recommended)

1. On the TV, open **Homebrew Channel** and go to **Settings**.
2. Choose **Add repository** and enter:
   ```
   https://repo.64alpacalane.uk
   ```
3. Go back to the app list, open **HyperGame** and choose **Install**.
4. Open **HyperGame** from the TV's app list. The first launch takes a few seconds while it sets up root access and starts its background service.

The TV then shows the HyperGame page, with a bar across the top like:

> Open **http://192.168.1.50:8095** on your phone or computer · PIN **123456**

Use that address and PIN on your phone, tablet or computer (on the same network) to set things up.

Updates come through Homebrew Channel like any other app. Open HyperGame once after updating so it restarts on the new version.

### Manual install

Download the `.ipk` from the [latest release](https://github.com/weeurey/hypergame/releases/latest) and install it from a root shell on the TV (telnet or SSH from Homebrew Channel settings):

```sh
cd /tmp
wget https://github.com/weeurey/hypergame/releases/latest/download/uk.co.alpacasarecool.hypergame.ipk
luna-send -w 60000 -i luna://com.webos.appInstallService/dev/install \
  '{"id":"com.ares.defaultName","ipkUrl":"/tmp/uk.co.alpacasarecool.hypergame.ipk","subscribe":true}'
```

When it reports `"state":"installed"` (press Ctrl+C to stop watching), open **HyperGame** from the app list. It elevates itself on first launch.

## Setting up GTA VI

1. On your phone or computer, open the HyperGame address and enter the PIN.
2. Go to **Scripts** → **GTA VI: wanted level**.
3. Under **Inputs**, tick the HDMI input your console is on. Scripts only run on the inputs you choose, so YouTube or live TV can't set them off. **Any input** is there if you want it, for example to try it on gameplay videos.
4. Play. When you get a wanted level, the lights switch to police lights. When the stars turn red (the cops have lost sight of you), they change to a slow police effect. When the wanted level is gone, HyperHDR goes back to its normal lighting.

The script was calibrated on real GTA VI footage. It looks at:

- the **6 wanted-star slots** in the top-right corner. Earned stars are bright white, and each slot is checked separately so bright skies don't fool it;
- the **minimap** in the bottom-left, which flashes red and blue while you're wanted.

If your HUD is placed differently (HUD scale, safe-zone settings), take a capture while wanted and redraw **Star row** and **Minimap** over it on the script's page. Each setting shows live what the script sees.

### Changing the lights

On the script's page, each state (**Wanted**, **Searching**) has its own effect:

| Effect | Options |
|---|---|
| Police lights | pattern (double flash, split, whole-strip flash, rotating beacon), speed, both colours, brightness, soft fade |
| Pulse | colour, speed, brightness, lowest level |
| Strobe | colour, flashes per second, brightness |
| Solid colour | colour, brightness |
| HyperHDR built-in effect | any effect HyperHDR has |

You can also set how long a state must be seen before the lights change (**Start after**) and how long they hold after it's gone (**Stop after gone for**). **Try on the TV** plays an effect for 6 seconds.

**Settings → Effect brightness** scales every HyperGame effect at once (default 100%). It doesn't change your normal HyperHDR lighting.

## Captures

**Captures → Capture the TV now** saves the current picture. You can also upload a PNG screenshot (for example from your console's share button). On a script's page, pick a capture from the **Picture** list to tune settings without playing: drag boxes over HUD areas and use **Pick from image** to sample colours.

## Writing your own scripts

**Scripts → New script** opens an editor with a commented template, or you can upload a `.js` file. A script describes its settings (shown as controls in the web page), its states and their default effects, and a `detect()` function that's called several times a second:

```js
script({
  name: 'Low health warning',
  settings: {
    bar: { type: 'region', label: 'Health bar', default: [0.02, 0.02, 0.15, 0.02] },
    color: { type: 'color', label: 'Low-health colour', default: [220, 30, 30] },
  },
  states: {
    low: { label: 'Low health', effect: 'pulse', options: { color: [255, 0, 0], speed: 1 }, enterMs: 300, exitMs: 1500 },
  },
  detect(frame, s, h) {
    const pct = h.matchColor(frame, s.bar, s.color, 50) * 100;
    return { state: pct > 40 ? 'low' : null, debug: { 'red %': pct.toFixed(1) } };
  },
});
```

Helpers include `h.count`, `h.matchColor`, `h.average`, `h.blobs` (counts separate shapes, handy for icons), `h.hsv`, `h.colorDistance`, and `h.memory` for keeping state between frames. Regions are fractions of the screen, so scripts work at any capture size. See [`service/daemon/scripts/template.js`](service/daemon/scripts/template.js) for the full API, and [`gta6.js`](service/daemon/scripts/gta6.js) for a worked example.

> **Security:** scripts run on the TV with root access. Anyone with the PIN can upload one, so only share the PIN with people you trust. **Settings → Make a new PIN** replaces it.

## How it works

```
PicCap ──▶ HyperGame relay (:19401) ──▶ HyperHDR (:19400) ──▶ your LEDs
                 │                            ▲
                 └─ copy of each frame        │ effect at priority 100
                    ▼                         │ (PicCap is 150)
              game scripts ── state ──▶ HyperGame effects
```

- On first start, HyperGame points PicCap at its relay on port **19401**. The relay forwards every byte to HyperHDR unchanged, so your normal lighting behaves exactly as before.
- When a script detects a state, HyperGame sends its effect to HyperHDR as a separate source at priority **100**, which takes precedence over PicCap. When the state ends, it clears that source and HyperHDR falls back to the picture.
- It knows which input is showing from webOS, so scripts only run where you've allowed them.
- The web page is served from the TV on port **8095**. The TV itself needs no PIN; other devices do.
- Settings, user scripts and captures are kept in `/home/root/.config/HyperGame` and survive updates.

## Turning it off or uninstalling

- The **On/Paused** switch at the top of the page pauses all scripts. The relay keeps running, so your lighting is unaffected.
- **Settings → PicCap connection → Send straight to HyperHDR** takes HyperGame out of the picture path. Do this **before uninstalling**.
- If you uninstall without doing that, HyperGame's boot script points PicCap back at HyperHDR on the next reboot and removes itself. Until then, the lighting won't follow the picture.

## Troubleshooting

- **"HyperGame needs root access"**: check Homebrew Channel → Settings shows **Root status: ok**, reboot the TV, and open HyperGame again.
- **Lights stopped following the picture after installing or updating**: open HyperGame once. On launch it checks that HyperHDR and PicCap are running, and restarts them if not.
- **Nothing is detected**: on **Status**, check that the input is one the script is allowed on, and that PicCap shows **connected**. Then open the script's page: the debug values show what it sees in the current picture.
- **Logs**: **Settings → Log** in the web page, or `/tmp/hypergame.log` on the TV.

## Development

```sh
node test/harness.js        # relay, detection, effects and PIN, against a fake PicCap and HyperHDR
node test/gta6-frames.js    # GTA VI script on real captures (put them in test/frames/; skipped if absent)
node test/ui-server.js      # runs the web UI locally on http://127.0.0.1:28095 with fake frames
tools/build.sh [repo-url]   # builds dist/<id>_<version>_all.ipk and a Homebrew Channel repo in dist/repo
```

Deploying to a TV from a development machine uses its telnet root shell:

```sh
export TV_HOST=192.168.1.50       # the TV
export XFER_IP=192.168.1.20       # this machine, as the TV sees it
# or, if the TV is only reachable through another machine on its network:
# export TV_JUMP=user@lan-host JUMP_IP=192.168.1.2
tools/deploy.sh
```

The daemon is plain Node.js (webOS ships Node 16) with no dependencies. The web interface is a single page with no build step.

## Licence

[MIT](LICENSE). HyperGame isn't affiliated with Rockstar Games, LG, or the HyperHDR, PicCap or webOS Homebrew projects.
