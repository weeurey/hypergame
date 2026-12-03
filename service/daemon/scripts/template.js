// HyperGame script template
//
// A script looks at each captured TV frame and returns a state name (or null).
// HyperGame holds each state for its enter/exit times, then plays the effect you
// chose for that state. When no state is active, HyperHDR shows its normal lighting.
//
// detect(frame, settings, h) is called several times a second:
//   frame.width, frame.height     size of the capture (PicCap's resolution, e.g. 384x216)
//   frame.get(x, y)               -> [r, g, b]
//   settings                      your settings below, with the user's changes applied
//   h.count(frame, region, test)  fraction 0..1 of pixels where test(r, g, b, x, y) is true
//   h.matchColor(frame, region, [r,g,b], tolerance)   fraction close to a colour
//   h.average(frame, region)      -> [r, g, b]
//   h.blobs(frame, region, test, minPixels)           sizes of separate matching shapes
//   h.isWhite / h.isRed / h.isBlue (r, g, b)          quick colour tests
//   h.hsv(r, g, b)                -> [hue 0-360, saturation 0-1, value 0-1]
//   h.colorDistance(r, g, b, [r,g,b])
//   h.memory                      object kept between frames
// Regions are [x, y, width, height] as fractions of the screen (0..1).
// Return 'stateName', null, or { state: 'stateName' | null, debug: { anything: shown in the UI } }.
//
// Setting types: number {min,max,step}, region, color, boolean, select {options: [[value,label],...]}
// Effects: police {pattern: double|split|flash|rotate, speed, colorA, colorB, brightness, fade},
//          pulse {color, speed, brightness, min}, strobe {color, speed, brightness},
//          solid {color, brightness}, hyperhdr {name}

script({
  name: 'My new script',
  description: 'What it does',
  version: '1.0',

  settings: {
    area: { type: 'region', label: 'Area to watch', default: [0.4, 0.4, 0.2, 0.2] },
    color: { type: 'color', label: 'Colour to look for', default: [255, 0, 0] },
    tolerance: { type: 'number', label: 'Colour tolerance', min: 5, max: 150, step: 1, default: 50 },
    minCoverage: { type: 'number', label: 'Least coverage (%)', min: 1, max: 100, step: 1, default: 30 },
  },

  states: {
    alert: { label: 'Alert', effect: 'pulse', options: { color: [255, 0, 0], speed: 1 }, enterMs: 300, exitMs: 1500 },
  },

  detect(frame, s, h) {
    const pct = h.matchColor(frame, s.area, s.color, s.tolerance) * 100;
    return { state: pct >= s.minCoverage ? 'alert' : null, debug: { 'match %': pct.toFixed(1) } };
  },
});
