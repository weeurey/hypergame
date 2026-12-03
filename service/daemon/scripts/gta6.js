// HyperGame script: GTA VI wanted level
//
// Calibrated on real GTA VI footage (PicCap 384x216):
//   - Wanted stars sit in a row of 6 slots in the top-right corner. Earned stars are
//     bright white, empty slots are a faint grey outline. They fill from the right.
//   - Three red HUD icons sit just below the stars all the time, so they must stay
//     outside the star row (they would otherwise look like red stars).
//   - While you are wanted, the minimap (bottom-left) flashes solid red / solid blue.
//
//   - Health is the pink bar top-left (y~8, x~14-60, fill ~(248,177,209)). The purple bar
//     under it (y~14, x~14-55) has a lilac track that is always drawn, so it tells us the
//     HUD is on screen (and that an empty health bar means low health, not a hidden HUD).
//
// States (first match wins):
//   hit         health bar dropped suddenly                      -> short red flash
//   lowHealth   health below the threshold                       -> red heartbeat
//   searching   stars turned red (cops lost sight of you)        -> slow police lights
//   wantedHigh  5-6 white stars                                  -> fast rotating police lights
//   wanted      3-4 white stars, or the minimap flashing red/blue -> police lights
//   wantedLow   1-2 white stars                                  -> soft, slow police lights
//   (nothing)   -> HyperHDR's normal screen lighting
// "Health beats police lights" off puts the police states ahead of hit/lowHealth.
//
// If the HUD moves (different resolution/HUD scale), redraw "Star row" so it tightly
// covers the 6 slots, "Minimap" over the map, and the two bar regions over the
// health bar and the purple bar, on a saved capture.

script({
  name: 'GTA VI: wanted level',
  description: 'Police lights that get faster with more wanted stars; slow police lights while the stars are red (cops searching); a red heartbeat on low health and a red flash when you take a hit.',
  version: '2.4',
  author: 'HyperGame',

  settings: {
    starRow: { type: 'region', label: 'Star row (all 6 slots, not the red icons below)', default: [0.8763, 0.0255, 0.1094, 0.0370] },
    slots: { type: 'number', label: 'Star slots in the row', min: 1, max: 10, step: 1, default: 6 },
    whiteMin: { type: 'number', label: 'Star white: darkest channel at least', min: 100, max: 255, step: 1, default: 150 },
    contrast: { type: 'number', label: 'Star must be brighter than its background by', min: 0, max: 120, step: 1, default: 25 },
    shapeMin: { type: 'number', label: 'Star shape match at least (%)', min: 30, max: 100, step: 1, default: 72 },
    redMin: { type: 'number', label: 'Red star: red channel at least', min: 80, max: 255, step: 1, default: 150 },
    redLead: { type: 'number', label: 'Red star: red above green/blue by', min: 20, max: 200, step: 1, default: 70 },
    searchAfterMs: { type: 'number', label: 'Red stars count only within (ms) of being wanted', min: 1000, max: 60000, step: 500, default: 8000 },
    useMinimap: { type: 'boolean', label: 'Also use the flashing minimap', default: true },
    minimap: { type: 'region', label: 'Minimap', default: [0.026, 0.833, 0.146, 0.130] },
    flashWindowMs: { type: 'number', label: 'Minimap must show both red and blue within (ms)', min: 500, max: 6000, step: 100, default: 2500 },
    lowMax: { type: 'number', label: 'Low wanted level: up to this many stars', min: 1, max: 6, step: 1, default: 2 },
    highMin: { type: 'number', label: 'High wanted level: from this many stars', min: 1, max: 10, step: 1, default: 5 },
    starHoldMs: { type: 'number', label: 'Keep the highest star count for (ms) before stepping down', min: 0, max: 10000, step: 100, default: 2000 },
    useHealth: { type: 'boolean', label: 'Watch the health bar', default: true },
    healthBar: { type: 'region', label: 'Health bar (pink, full width of the fill)', default: [0.0371, 0.0289, 0.1211, 0.0162] },
    hudBar: { type: 'region', label: 'Purple bar under it (shows the HUD is visible)', default: [0.0371, 0.0567, 0.1081, 0.0162] },
    hudMin: { type: 'number', label: 'HUD visible: purple bar coverage at least (%)', min: 10, max: 100, step: 1, default: 75 },
    lowHealthPct: { type: 'number', label: 'Low health below (%)', min: 1, max: 90, step: 1, default: 25 },
    hitDropPct: { type: 'number', label: 'Hit: health drops by at least (%)', min: 1, max: 50, step: 1, default: 4 },
    hitWindowMs: { type: 'number', label: 'Hit: ...within (ms)', min: 100, max: 3000, step: 50, default: 600 },
    hitHoldMs: { type: 'number', label: 'Hit: report the hit for (ms)', min: 0, max: 2000, step: 50, default: 250 },
    healthFirst: { type: 'boolean', label: 'Health beats police lights', default: true },
  },

  states: {
    hit: {
      label: 'Hit (health dropped)',
      effect: 'solid',
      options: { color: [255, 0, 0], brightness: 100 },
      enterMs: 0,
      exitMs: 200,
    },
    lowHealth: {
      label: 'Low health',
      effect: 'pulse',
      options: { color: [255, 0, 0], speed: 1.2, min: 8, brightness: 70 },
      enterMs: 500,
      exitMs: 1500,
    },
    wantedLow: {
      label: 'Wanted (1-2 stars)',
      effect: 'police',
      options: { pattern: 'flash', speed: 0.8, fade: true, brightness: 70 },
      enterMs: 300,
      exitMs: 3000,
    },
    wanted: {
      label: 'Wanted (3-4 stars, or minimap flashing)',
      effect: 'police',
      options: { pattern: 'double', speed: 1.5 },
      enterMs: 300,
      exitMs: 3000,
    },
    wantedHigh: {
      label: 'Wanted (5-6 stars)',
      effect: 'police',
      options: { pattern: 'rotate', speed: 2.5 },
      enterMs: 300,
      exitMs: 3000,
    },
    searching: {
      label: 'Searching (red stars)',
      effect: 'police',
      options: { pattern: 'split', speed: 0.35, fade: true },
      enterMs: 500,
      exitMs: 3000,
    },
  },

  detect(frame, s, h) {
    const W = frame.width, H = frame.height;
    const [rx, ry, rw, rh] = s.starRow;
    const cy = Math.round((ry + rh / 2) * H);
    const yTop = Math.max(0, Math.floor(ry * H) - 1), yBot = Math.min(H - 1, Math.ceil((ry + rh) * H) + 1);
    const n = Math.max(1, Math.round(s.slots));

    // White stars: match each slot against the star's shape (a 7x6 patch: tip, wide arms,
    // two legs with a gap) on the darkest channel, at a few offsets. Correlation ignores
    // how bright the picture is, and white text in the same corner (the ammo counter),
    // skies and foliage don't have the shape. Red stars are a soft blob at this size,
    // so they're checked by colour and only trusted right after a wanted level (below).
    const TPL = [ // average of real stars, darkest channel, 0..1 (top row is the star's tip)
      0.10, 0.07, 0.12, 0.35, 0.06, 0.09, 0.12,
      0.09, 0.12, 0.21, 0.88, 0.17, 0.16, 0.15,
      0.09, 0.40, 0.99, 0.99, 1.00, 0.37, 0.18,
      0.10, 0.10, 0.71, 1.00, 0.69, 0.13, 0.15,
      0.06, 0.16, 0.46, 0.11, 0.47, 0.13, 0.08,
      0.00, 0.03, 0.04, 0.04, 0.03, 0.02, 0.04];
    const tMean = TPL.reduce((a, v) => a + v, 0) / TPL.length;
    const tDev = TPL.map(v => v - tMean), tNorm = Math.sqrt(tDev.reduce((a, v) => a + v * v, 0));
    const px = new Array(42);
    const shape = (ox, oy) => { // -> [correlation, brightest star pixel, mean background pixel]
      let sum = 0, peak = 0, bgSum = 0, bgN = 0;
      for (let j = 0; j < 6; j++) for (let i = 0; i < 7; i++) {
        const x = ox - 3 + i, y = oy + j, k = j * 7 + i;
        let v = 0;
        if (x >= 0 && y >= 0 && x < W && y < H) { const [r, g, b] = frame.get(x, y); v = Math.min(r, g, b); }
        px[k] = v; sum += v;
        if (TPL[k] >= 0.85 && v > peak) peak = v;
        if (TPL[k] <= 0.12) { bgSum += v; bgN++; }
      }
      const mean = sum / 42; let dot = 0, nn = 0;
      for (let k = 0; k < 42; k++) { const d = px[k] - mean; dot += d * tDev[k]; nn += d * d; }
      return [nn > 0 ? dot / (Math.sqrt(nn) * tNorm) : 0, peak, bgSum / bgN];
    };
    const slot = [];
    let shapes = '';
    for (let k = 0; k < n; k++) {
      const cx = Math.round((rx + rw * (k + 0.5) / n) * W);
      let best = [-1, 0, 0];
      for (let ox = cx - 2; ox <= cx + 2; ox++) for (let oy = cy - 5; oy <= cy - 2; oy++) { const r = shape(ox, oy); if (r[0] > best[0]) best = r; }
      let bestRed = -999, redPx = 0;
      for (let y = cy - 2; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const [r, g, b] = frame.get(x, y);
        const lead = r - Math.max(g, b);
        if (lead > bestRed) { bestRed = lead; redPx = r; }
      }
      const isWhite = best[0] * 100 >= s.shapeMin && best[1] >= s.whiteMin && best[1] - best[2] >= s.contrast;
      slot.push(redPx >= s.redMin && bestRed >= s.redLead ? 'R' : isWhite ? 'W' : '·');
      shapes += (k ? ' ' : '') + Math.round(Math.max(0, best[0]) * 100);
    }
    const pattern = slot.join('');
    // Stars fill from the right, so only an unbroken run reaching the right-hand end counts
    // (it may start one slot in: the last star is sometimes lost against a bright background).
    let white = 0, red = 0, k = n - 1;
    if (slot[k] === '·') k--;
    for (; k >= 0 && slot[k] !== '·'; k--) slot[k] === 'W' ? white++ : red++;

    // Minimap flashing: remember when it was last solid red and last solid blue.
    let map = '-', flashing = false;
    if (s.useMinimap) {
      const [r, g, b] = h.average(frame, s.minimap);
      if (r >= 100 && r - Math.max(g, b) >= 40) map = 'red';
      else if (b >= 140 && b - r >= 80 && b - g >= 50) map = 'blue';
      const t = h.now(), mm = h.memory;
      if (map === 'red') mm.lastRed = t;
      if (map === 'blue') mm.lastBlue = t;
      flashing = !!(mm.lastRed && mm.lastBlue && t - mm.lastRed <= s.flashWindowMs && t - mm.lastBlue <= s.flashWindowMs);
      map += ` (${r | 0},${g | 0},${b | 0})`;
    }

    const now = h.now(), m = h.memory;

    // Star level: step up at once, step down only after the count has been lower for starHoldMs
    // (stars blink, and a single missed frame should not drop the lights a level). With no
    // white stars at all, drop straight to 0: the state's exit time covers that, and holding
    // would bring police lights back after the stars go red or disappear.
    if (white === 0 || white >= (m.peak || 0) || now - (m.peakAt || 0) > s.starHoldMs) m.peak = white;
    if (white >= m.peak) m.peakAt = now;
    const level = m.peak;

    let police = null;
    // Red stars only mean "searching" straight after a wanted level (white stars, or already
    // searching); on their own they're just something red in that corner.
    if (white > 0) m.wantedAt = now;
    const searching = red > 0 && red >= white && m.wantedAt && now - m.wantedAt <= s.searchAfterMs;
    if (searching) m.wantedAt = now;
    if (searching) police = 'searching';
    else if (level >= s.highMin) police = 'wantedHigh';
    else if (level > s.lowMax) police = 'wanted';
    else if (level > 0) police = flashing ? 'wanted' : 'wantedLow';
    else if (flashing) police = 'wanted';

    // Health: per column, is any pixel the pink fill? Columns, so a 1px HUD shift doesn't matter.
    let health = null, hud = false, hurt = null;
    if (s.useHealth) {
      const cols = (region, test) => {
        const seen = {}; let n = 0;
        const R = h.each(frame, region, (r, g, b, x) => { if (!seen[x] && test(r, g, b)) { seen[x] = 1; n++; } });
        return R.w ? n / R.w : 0;
      };
      const purple = cols(s.hudBar, (r, g, b) => b >= 120 && b - g >= 35 && r > g + 5 && b > r + 15);
      hud = purple * 100 >= s.hudMin;
      if (hud) {
        health = cols(s.healthBar, (r, g, b) => r > 200 && r - g >= 40 && b > 150 && r >= b);
        const hist = (m.hist || []).filter(e => now - e[0] <= s.hitWindowMs);
        const top = hist.reduce((a, e) => Math.max(a, e[1]), health);
        if ((top - health) * 100 >= s.hitDropPct) { m.hitAt = now; m.hist = []; }
        else { hist.push([now, health]); m.hist = hist; }
        if (m.hitAt && now - m.hitAt <= s.hitHoldMs) hurt = 'hit';
        else if (health * 100 < s.lowHealthPct) hurt = 'lowHealth';
      } else m.hist = []; // HUD hidden (cutscene, menu): forget, so it coming back isn't a hit
    }

    const state = s.healthFirst ? (hurt || police) : (police || hurt);

    return { state, debug: { stars: pattern, shape: shapes, 'white stars': white, 'star level': level, 'red stars': red, minimap: map, flashing: flashing ? 'yes' : 'no', hud: s.useHealth ? (hud ? 'yes' : 'no') : 'off', health: health === null ? '-' : Math.round(health * 100) + '%' } };
  },
});
