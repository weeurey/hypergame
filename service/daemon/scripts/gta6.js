// HyperGame script: GTA VI wanted level
//
// Calibrated on real GTA VI footage (PicCap 384x216):
//   - Wanted stars sit in a row of 6 slots in the top-right corner. Earned stars are
//     bright white, empty slots are a faint grey outline. They fill from the right.
//   - Three red HUD icons sit just below the stars all the time, so they must stay
//     outside the star row (they would otherwise look like red stars).
//   - While you are wanted, the minimap (bottom-left) flashes solid red / solid blue.
//
// States:
//   wanted     white stars, or the minimap flashing red/blue     -> police lights
//   searching  stars turned red (cops lost sight of you)          -> slow police lights
//   (nothing)  -> HyperHDR's normal screen lighting
//
// If the HUD moves (different resolution/HUD scale), redraw "Star row" so it tightly
// covers the 6 slots, and "Minimap" over the map, on a saved capture.

script({
  name: 'GTA VI: wanted level',
  description: 'Police lights while you have a wanted level; slow police lights while the stars are red (cops searching).',
  version: '2.0',
  author: 'HyperGame',

  settings: {
    starRow: { type: 'region', label: 'Star row (all 6 slots, not the red icons below)', default: [0.8763, 0.0255, 0.1094, 0.0370] },
    slots: { type: 'number', label: 'Star slots in the row', min: 1, max: 10, step: 1, default: 6 },
    whiteMin: { type: 'number', label: 'Star white: darkest channel at least', min: 150, max: 255, step: 1, default: 228 },
    contrast: { type: 'number', label: 'Star must be brighter than its background by', min: 0, max: 120, step: 1, default: 25 },
    redMin: { type: 'number', label: 'Red star: red channel at least', min: 80, max: 255, step: 1, default: 150 },
    redLead: { type: 'number', label: 'Red star: red above green/blue by', min: 20, max: 200, step: 1, default: 70 },
    useMinimap: { type: 'boolean', label: 'Also use the flashing minimap', default: true },
    minimap: { type: 'region', label: 'Minimap', default: [0.026, 0.833, 0.146, 0.130] },
    flashWindowMs: { type: 'number', label: 'Minimap must show both red and blue within (ms)', min: 500, max: 6000, step: 100, default: 2500 },
  },

  states: {
    wanted: {
      label: 'Wanted',
      effect: 'police',
      options: { pattern: 'double', speed: 1.5 },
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

    // Look at each slot: brightest-white pixel and reddest pixel near its centre,
    // compared with the background just above and below the row.
    let white = 0, red = 0, pattern = '';
    for (let k = 0; k < n; k++) {
      const cx = Math.round((rx + rw * (k + 0.5) / n) * W);
      let bestWhite = 0, bestRed = -999, redPx = null;
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const [r, g, b] = frame.get(x, y);
        const mn = Math.min(r, g, b);
        if (mn > bestWhite && Math.max(r, g, b) - mn <= 40) bestWhite = mn;
        const lead = r - Math.max(g, b);
        if (lead > bestRed) { bestRed = lead; redPx = r; }
      }
      let bg = 0, bn = 0;
      for (let x = cx - 3; x <= cx + 3; x++) for (const y of [yTop, yBot]) {
        if (x < 0 || x >= W) continue;
        const [r, g, b] = frame.get(x, y); bg += (r + g + b) / 3; bn++;
      }
      bg = bn ? bg / bn : 0;
      if (bestWhite >= s.whiteMin && bestWhite - bg >= s.contrast) { white++; pattern += 'W'; }
      else if (redPx >= s.redMin && bestRed >= s.redLead) { red++; pattern += 'R'; }
      else pattern += '·';
    }

    // Minimap flashing: remember when it was last solid red and last solid blue.
    let map = '-', flashing = false;
    if (s.useMinimap) {
      const [r, g, b] = h.average(frame, s.minimap);
      if (r >= 100 && r - Math.max(g, b) >= 40) map = 'red';
      else if (b >= 140 && b - r >= 80 && b - g >= 50) map = 'blue';
      const now = h.now(), m = h.memory;
      if (map === 'red') m.lastRed = now;
      if (map === 'blue') m.lastBlue = now;
      flashing = !!(m.lastRed && m.lastBlue && now - m.lastRed <= s.flashWindowMs && now - m.lastBlue <= s.flashWindowMs);
      map += ` (${r | 0},${g | 0},${b | 0})`;
    }

    let state = null;
    if (red > 0 && red >= white) state = 'searching';
    else if (white > 0 || flashing) state = 'wanted';

    return { state, debug: { stars: pattern, 'white stars': white, 'red stars': red, minimap: map, flashing: flashing ? 'yes' : 'no' } };
  },
});
