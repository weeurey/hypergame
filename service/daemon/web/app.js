'use strict';
/* HyperGame web interface (no build step, no dependencies) */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
let timers = [];
let effectsInfo = null;
let lastStatus = null;

function every(ms, fn) { fn(); timers.push(setInterval(fn, ms)); }
function clearTimers() { timers.forEach(clearInterval); timers = []; }

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = bad ? 'bad' : ''; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), bad ? 5000 : 2200);
}

async function api(method, path, body, raw) {
  const opt = { method, headers: { 'X-HyperGame': '1' }, credentials: 'same-origin' };
  if (body !== undefined) {
    if (raw) { opt.body = body; opt.headers['Content-Type'] = 'application/octet-stream'; }
    else { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  }
  const r = await fetch(path, opt);
  if (r.status === 401) { showLogin(); throw new Error('login required'); }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.blob();
  if (!r.ok) throw new Error((data && data.error) || r.statusText);
  return data;
}
const run = fn => async (...a) => { try { await fn(...a); } catch (e) { if (e.message !== 'login required') toast(e.message, true); } };

// ---------- login ----------
function showLogin() { $('#login').hidden = false; $('#pin').focus(); }
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  try { await api('POST', '/api/login', { pin: $('#pin').value.trim() }); $('#login').hidden = true; $('#loginErr').textContent = ''; route(); }
  catch (err) { $('#loginErr').textContent = err.message; }
});

// ---------- master switch ----------
$('#master').addEventListener('change', run(async e => {
  await api('PUT', '/api/settings', { enabled: e.target.checked });
  $('#masterLabel').textContent = e.target.checked ? 'On' : 'Paused';
}));

// ---------- helpers ----------
const rgbCss = c => `rgb(${c.map(v => v | 0).join(',')})`;
const hex = c => '#' + c.map(v => (v | 0).toString(16).padStart(2, '0')).join('');
const unhex = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
const ago = ms => ms == null ? 'never' : ms < 1500 ? 'just now' : ms < 60000 ? Math.round(ms / 1000) + 's ago' : Math.round(ms / 60000) + 'm ago';

function effectSummary(e) {
  if (!e) return '<span class="pill">Normal lighting (HyperHDR)</span>';
  const o = e.options || {};
  const name = effectsInfo && effectsInfo.effects[e.type] ? effectsInfo.effects[e.type].label : e.type;
  const cls = e.type === 'police' ? 'pill police' : 'pill warn';
  return `<span class="${cls}">${esc(name)}${o.pattern ? ' · ' + esc(o.pattern) : ''}${o.speed ? ' · ' + o.speed + '/s' : ''}${o.name ? ' · ' + esc(o.name) : ''}</span>`;
}

function stateBadge(r, states) {
  if (!r) return '<span class="pill">waiting</span>';
  if (r.inactive) return `<span class="pill">${esc(r.reason)}</span>`;
  if (r.error) return `<span class="pill bad">${esc(r.error)}</span>`;
  if (r.state) return `<span class="pill police">${esc((states && states[r.state] && states[r.state].label) || r.state)}</span>`;
  if (r.raw) return `<span class="pill warn">seeing ${esc(r.raw)}…</span>`;
  return '<span class="pill ok"><span class="dot"></span>clear</span>';
}

function debugTable(d) {
  if (!d) return '';
  return '<dl class="kv debug">' + Object.entries(d).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</dd>`).join('') + '</dl>';
}

async function loadEffects() { if (!effectsInfo) effectsInfo = await api('GET', '/api/effects'); return effectsInfo; }

// ---------- router ----------
const routes = {};
async function route() {
  clearTimers();
  const [name, arg] = (location.hash.slice(1) || 'status').split('/');
  const tab = { script: 'scripts', edit: 'scripts' }[name] || name;
  $$('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  view.innerHTML = '';
  try { await (routes[name] || routes.status)(arg ? decodeURIComponent(arg) : undefined); }
  catch (e) { if (e.message !== 'login required') view.innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', route);

// ---------- status ----------
routes.status = async () => {
  await loadEffects().catch(() => {});
  view.innerHTML = `
  <div class="split">
    <div class="card">
      <div class="row spread"><h2>What the TV is showing</h2><span class="muted small" id="frameInfo"></span></div>
      <div class="preview"><img id="live" alt="Live picture from PicCap"></div>
      <div class="row" style="margin-top:10px">
        <input id="capLabel" placeholder="Label, e.g. wanted 3 stars" style="flex:1">
        <button id="capBtn">Save capture</button>
      </div>
    </div>
    <div>
      <div class="card"><h2>Now</h2><dl class="kv" id="now"></dl></div>
      <div class="card" style="margin-top:14px"><h2>Scripts</h2><div id="scriptStates"></div></div>
    </div>
  </div>`;
  $('#capBtn').onclick = run(async () => { const c = await api('POST', '/api/captures', { label: $('#capLabel').value }); toast('Saved capture ' + (c.label || c.id)); $('#capLabel').value = ''; });
  const img = $('#live');
  img.onerror = () => { img.removeAttribute('src'); $('#frameInfo').textContent = 'no picture'; };
  every(1000, () => { img.src = '/api/frame.png?t=' + Date.now(); });
  every(1000, run(async () => {
    const s = lastStatus = await api('GET', '/api/status');
    renderHeader(s);
    const src = s.relay.sources.map(x => x.origin || x.address).join(', ');
    $('#frameInfo').textContent = s.frame ? `${s.frame.width}×${s.frame.height} · ${s.relay.fps} fps` : 'no picture';
    $('#now').innerHTML = `
      <dt>Input</dt><dd>${esc(s.input.label)}${s.input.override ? ' <span class="pill warn">test override</span>' : ''}</dd>
      <dt>PicCap</dt><dd>${s.relay.sources.length ? `<span class="pill ok"><span class="dot"></span>connected</span> <span class="muted small">${esc(src)}</span>` : '<span class="pill bad">not connected</span>'}</dd>
      <dt>Last frame</dt><dd>${ago(s.relay.lastFrameAgoMs)}</dd>
      <dt>Lights</dt><dd>${effectSummary(s.effect)}${s.testing ? ' <span class="pill warn">test</span>' : ''}</dd>
      ${s.reason ? `<dt>Because</dt><dd>${esc(s.reason)}</dd>` : ''}
      ${s.effectError ? `<dt>Last error</dt><dd class="small muted">${esc(s.effectError)}</dd>` : ''}`;
    const on = s.scripts.filter(x => x.enabled);
    $('#scriptStates').innerHTML = on.length ? on.map(x => `
      <div class="row spread" style="padding:6px 0;border-bottom:1px solid var(--line)">
        <a href="#script/${encodeURIComponent(x.id)}">${esc(x.name)}</a>${stateBadge(x.result)}
      </div>${x.result && x.result.debug ? debugTable(x.result.debug) : ''}`).join('') : '<p class="muted">No scripts are switched on. <a href="#scripts">Pick one</a>.</p>';
  }));
};

function renderHeader(s) {
  $('#master').checked = s.enabled; $('#masterLabel').textContent = s.enabled ? 'On' : 'Paused';
  const bar = $('#tvbar');
  if (s.local && s.pin) {
    bar.hidden = false;
    bar.innerHTML = `Open <b>${esc((s.urls || [])[0] || 'http://<tv-ip>:8095')}</b> on your phone or computer · PIN <b>${esc(s.pin)}</b>`;
  } else bar.hidden = true;
}

// ---------- scripts list ----------
routes.scripts = async () => {
  const [{ scripts }, st] = await Promise.all([api('GET', '/api/scripts'), api('GET', '/api/settings')]);
  const label = id => (st.inputs.find(i => i.id === id) || { label: id }).label;
  view.innerHTML = `
  <div class="row spread"><h1>Scripts</h1>
    <div class="row">
      <a class="btn" href="#edit/new">New script</a>
      <label class="btn">Upload .js<input type="file" id="upload" accept=".js,text/javascript" hidden></label>
    </div>
  </div>
  <div class="card"><table>
    <tr><th>On</th><th>Script</th><th>Inputs</th><th>State</th><th></th></tr>
    ${scripts.map(s => `<tr>
      <td><label class="switch"><input type="checkbox" data-id="${esc(s.id)}" ${s.enabled ? 'checked' : ''} ${s.error ? 'disabled' : ''}><span></span></label></td>
      <td><a href="#script/${encodeURIComponent(s.id)}"><b>${esc(s.name)}</b></a> ${s.builtin ? '<span class="pill">built-in</span>' : ''}<div class="muted small">${esc(s.error || s.description)}</div></td>
      <td class="small">${s.inputs.includes('*') ? '<span class="pill warn">any input</span>' : s.inputs.length ? s.inputs.map(i => esc(label(i))).join(', ') : '<span class="pill bad">no input chosen</span>'}</td>
      <td>${s.error ? '<span class="pill bad">error</span>' : s.state ? `<span class="pill police">${esc(s.state)}</span>` : ''}</td>
      <td><a href="#script/${encodeURIComponent(s.id)}">Set up</a></td></tr>`).join('')}
  </table></div>
  <p class="muted small">If several scripts are active at once, the first one in this list that detects something decides the lights.</p>`;
  $$('input[data-id]').forEach(cb => cb.onchange = run(async () => { await api('PUT', `/api/scripts/${cb.dataset.id}/config`, { enabled: cb.checked }); toast(cb.checked ? 'Script on' : 'Script off'); }));
  $('#upload').onchange = run(async e => {
    const f = e.target.files[0]; if (!f) return;
    const r = await api('POST', '/api/scripts', { source: await f.text() });
    toast('Uploaded'); location.hash = '#script/' + r.id;
  });
};

// ---------- script detail ----------
function fieldHtml(key, spec, value, prefix) {
  const id = `${prefix}${key}`;
  const lab = `<span>${esc(spec.label || key)}</span>`;
  switch (spec.type) {
    case 'number': return `<label class="field">${lab}<div class="row"><input type="range" id="${id}" min="${spec.min ?? 0}" max="${spec.max ?? 100}" step="${spec.step ?? 1}" value="${value}" style="flex:1"><input type="number" data-mirror="${id}" min="${spec.min ?? ''}" max="${spec.max ?? ''}" step="${spec.step ?? 1}" value="${value}" style="width:90px"></div></label>`;
    case 'color': return `<label class="field">${lab}<div class="row"><input type="color" id="${id}" value="${hex(value)}"><span class="mono small" data-rgb="${id}">${value.map(v => v | 0).join(', ')}</span><button type="button" data-pick="${id}">Pick from image</button></div></label>`;
    case 'boolean': return `<label class="field">${lab}<label class="switch"><input type="checkbox" id="${id}" ${value ? 'checked' : ''}><span></span></label></label>`;
    case 'select': return `<label class="field">${lab}<select id="${id}">${(spec.options || []).map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select></label>`;
    case 'region': return `<label class="field">${lab}<div class="row"><span class="mono small" data-region="${id}">${value.map(v => (+v).toFixed(3)).join(', ')}</span><button type="button" data-edit-region="${id}">Draw on image</button></div></label>`;
    case 'hyperhdrEffect': return `<label class="field">${lab}<select id="${id}">${((effectsInfo && effectsInfo.hyperhdrEffects) || [value]).map(n => `<option ${n === value ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    default: return `<label class="field">${lab}<input id="${id}" value="${esc(value)}"></label>`;
  }
}
function readField(spec, el, store) {
  if (spec.type === 'number') return Number(el.value);
  if (spec.type === 'color') return unhex(el.value);
  if (spec.type === 'boolean') return el.checked;
  if (spec.type === 'region') return store;
  return el.value;
}

routes.script = async id => {
  await loadEffects().catch(() => { effectsInfo = { effects: {}, hyperhdrEffects: [] }; });
  const [s, st, caps] = await Promise.all([api('GET', `/api/scripts/${encodeURIComponent(id)}`), api('GET', '/api/settings'), api('GET', '/api/captures')]);
  const settings = JSON.parse(JSON.stringify(s.settings));
  const states = JSON.parse(JSON.stringify(s.states));
  let source = 'live'; // or capture id
  let editing = null;  // {kind:'region'|'pick', key}

  view.innerHTML = `
  <div class="row spread">
    <h1>${esc(s.name)} ${s.builtin ? '<span class="pill">built-in</span>' : ''}</h1>
    <div class="row">
      <label class="switch"><input type="checkbox" id="en" ${s.enabled ? 'checked' : ''} ${s.error ? 'disabled' : ''}><span></span><b>${s.enabled ? 'On' : 'Off'}</b></label>
      ${s.builtin ? '<button id="dup">Duplicate to edit code</button>' : `<a class="btn" href="#edit/${encodeURIComponent(s.id)}">Edit code</a><button id="del" class="danger">Delete</button>`}
    </div>
  </div>
  ${s.error ? `<div class="card err" style="margin-bottom:14px">${esc(s.error)}</div>` : ''}
  <p class="muted">${esc(s.description)}</p>
  <div class="split">
    <div>
      <div class="card">
        <div class="row spread"><h2>Picture</h2>
          <select id="src"><option value="live">Live from the TV</option>${caps.captures.map(c => `<option value="${c.id}">${esc(c.label || 'capture')} · ${new Date(c.time).toLocaleString()}</option>`).join('')}</select>
        </div>
        <div class="preview" id="pv"><img id="pimg" alt=""><div class="hint" id="hint" hidden></div></div>
        <div class="row spread" style="margin-top:10px">
          <div id="result"></div>
          <button id="capNow">Save capture</button>
        </div>
        <div id="debug" style="margin-top:8px"></div>
      </div>
      <div class="card" style="margin-top:14px">
        <h2>Inputs</h2>
        <p class="muted small">The script only runs while the TV is on one of these. Pick the input your console uses.</p>
        <div class="row" id="inputs">${st.inputs.map(i => `<label class="pill"><input type="checkbox" value="${esc(i.id)}" ${s.inputs.includes(i.id) ? 'checked' : ''}> ${esc(i.label)}</label>`).join('')}
          <label class="pill warn"><input type="checkbox" value="*" ${s.inputs.includes('*') ? 'checked' : ''}> Any input (including apps like YouTube)</label></div>
      </div>
    </div>
    <div>
      <div class="card">
        <div class="row spread"><h2>Detection settings</h2><button id="resetAll" class="small">Reset to defaults</button></div>
        <form id="sform">${Object.entries(s.settingsSchema).map(([k, spec]) => fieldHtml(k, spec, settings[k], 's_')).join('') || '<p class="muted">This script has no settings.</p>'}</form>
      </div>
      <div class="card" style="margin-top:14px">
        <h2>Lights for each state</h2>
        <p class="muted small">When nothing is detected, HyperHDR goes back to its normal lighting.</p>
        <div id="stateForms"></div>
      </div>
    </div>
  </div>`;

  const pv = $('#pv'), img = $('#pimg'), hint = $('#hint');
  const imgUrl = () => source === 'live' ? '/api/frame.png?t=' + Date.now() : `/api/captures/${source}.png`;
  img.onerror = () => img.removeAttribute('src');
  img.src = imgUrl();
  every(1000, () => { if (source === 'live' && !editing) img.src = imgUrl(); });

  // region overlays
  function drawRegions() {
    $$('.rgn', pv).forEach(n => n.remove());
    for (const [k, spec] of Object.entries(s.settingsSchema)) {
      if (spec.type !== 'region') continue;
      const [x, y, w, h] = settings[k];
      const d = document.createElement('div'); d.className = 'rgn';
      Object.assign(d.style, { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' });
      d.innerHTML = `<span>${esc(spec.label || k)}</span>`;
      pv.appendChild(d);
    }
  }
  drawRegions();

  // picture interactions: draw region / pick colour
  const rel = e => { const r = img.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
  let drag = null;
  pv.addEventListener('pointerdown', e => {
    if (!editing) return;
    e.preventDefault();
    if (editing.kind === 'pick') {
      const [x, y] = rel(e);
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const px = Math.floor(x * c.width), py = Math.floor(y * c.height);
      const d = g.getImageData(Math.max(0, px - 1), Math.max(0, py - 1), 3, 3).data; // 3x3 average
      const avg = [0, 1, 2].map(i => { let t = 0, n = 0; for (let j = i; j < d.length; j += 4) { t += d[j]; n++; } return Math.round(t / n); });
      const el = $('#' + editing.key); el.value = hex(avg); el.dispatchEvent(new Event('input', { bubbles: true }));
      stopEditing(); return;
    }
    drag = { start: rel(e) }; pv.setPointerCapture(e.pointerId);
  });
  pv.addEventListener('pointermove', e => {
    if (!drag) return;
    const [x2, y2] = rel(e), [x1, y1] = drag.start;
    const key = editing.key.slice(2);
    settings[key] = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)].map(v => +v.toFixed(4));
    drawRegions();
  });
  pv.addEventListener('pointerup', () => {
    if (!drag) return; drag = null;
    const key = editing.key.slice(2);
    if (settings[key][2] < 0.003 || settings[key][3] < 0.003) { toast('Drag a box over the area', true); return; }
    $(`[data-region="${editing.key}"]`).textContent = settings[key].map(v => v.toFixed(3)).join(', ');
    stopEditing(); saveSettings();
  });
  function startEditing(kind, key) {
    editing = { kind, key }; pv.classList.add('picking'); hint.hidden = false;
    hint.textContent = kind === 'pick' ? 'Click a pixel to use its colour (Esc to cancel)' : 'Drag a box over the area (Esc to cancel)';
  }
  function stopEditing() { editing = null; pv.classList.remove('picking'); hint.hidden = true; }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && editing) stopEditing(); });

  $('#src').onchange = e => { source = e.target.value; img.src = imgUrl(); test(); };
  $('#capNow').onclick = run(async () => { const c = await api('POST', '/api/captures', { label: prompt('Label for this capture (e.g. "wanted", "red stars", "no stars")') || '' }); toast('Saved'); const o = document.createElement('option'); o.value = c.id; o.textContent = (c.label || 'capture') + ' · just now'; $('#src').insertBefore(o, $('#src').options[1]); });

  // settings form
  const sform = $('#sform');
  let saveT = null;
  function saveSettings() { clearTimeout(saveT); saveT = setTimeout(run(async () => { await api('PUT', `/api/scripts/${s.id}/config`, { settings }); test(); }), 300); }
  sform.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.mirror) { const t = $('#' + el.dataset.mirror); t.value = el.value; t.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (!el.id || !el.id.startsWith('s_')) return;
    const key = el.id.slice(2), spec = s.settingsSchema[key];
    settings[key] = readField(spec, el, settings[key]);
    const m = $(`[data-mirror="${el.id}"]`); if (m && m !== document.activeElement) m.value = el.value;
    const rgb = $(`[data-rgb="${el.id}"]`); if (rgb) rgb.textContent = settings[key].join(', ');
    saveSettings();
  });
  sform.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    e.preventDefault();
    if (b.dataset.pick) startEditing('pick', b.dataset.pick);
    if (b.dataset.editRegion) startEditing('region', b.dataset.editRegion);
  });

  // states
  function renderStates() {
    $('#stateForms').innerHTML = Object.entries(states).map(([k, st]) => {
      const eff = effectsInfo.effects[st.effect] || { options: {} };
      return `<div class="state" data-state="${esc(k)}">
        <div class="row spread"><b>${esc(st.label)}</b><div class="row"><button type="button" data-test="${esc(k)}">Try on the TV</button></div></div>
        <label class="field"><span>Effect</span><select data-k="effect">${Object.entries(effectsInfo.effects).map(([t, e]) => `<option value="${t}" ${t === st.effect ? 'selected' : ''}>${esc(e.label)}</option>`).join('')}</select></label>
        ${Object.entries(eff.options).map(([ok, spec]) => fieldHtml(ok, spec, st.options[ok] ?? spec.default, `o_${k}_`)).join('')}
        <div class="row">
          <label class="field" style="flex:1"><span>Start after (ms)</span><input type="number" data-k="enterMs" min="0" max="10000" step="50" value="${st.enterMs}"></label>
          <label class="field" style="flex:1"><span>Stop after gone for (ms)</span><input type="number" data-k="exitMs" min="0" max="60000" step="100" value="${st.exitMs}"></label>
        </div>
      </div>`;
    }).join('');
    $$('#stateForms [data-pick]').forEach(b => b.remove());
  }
  renderStates();
  let stT = null;
  const saveStates = () => { clearTimeout(stT); stT = setTimeout(run(() => api('PUT', `/api/scripts/${s.id}/config`, { states })), 300); };
  $('#stateForms').addEventListener('input', e => {
    const el = e.target, box = el.closest('[data-state]'); if (!box) return;
    if (el.dataset.mirror) { const t = $('#' + el.dataset.mirror); t.value = el.value; t.dispatchEvent(new Event('input', { bubbles: true })); return; }
    const k = box.dataset.state, st = states[k];
    if (el.dataset.k === 'effect') { st.effect = el.value; st.options = {}; renderStates(); }
    else if (el.dataset.k) st[el.dataset.k] = Number(el.value);
    else if (el.id && el.id.startsWith(`o_${k}_`)) {
      const ok = el.id.slice(`o_${k}_`.length), spec = effectsInfo.effects[st.effect].options[ok];
      st.options[ok] = readField(spec, el);
      const m = $(`[data-mirror="${el.id}"]`); if (m && m !== document.activeElement) m.value = el.value;
      const rgb = $(`[data-rgb="${el.id}"]`); if (rgb) rgb.textContent = st.options[ok].join(', ');
    }
    saveStates();
  });
  $('#stateForms').addEventListener('change', e => { if (e.target.tagName === 'SELECT' && !e.target.dataset.k) e.target.dispatchEvent(new Event('input', { bubbles: true })); });
  $('#stateForms').addEventListener('click', run(async e => {
    const b = e.target.closest('[data-test]'); if (!b) return;
    const st = states[b.dataset.test];
    await api('POST', '/api/effects/test', { type: st.effect, options: st.options, ms: 6000 });
    toast(`Showing "${st.label}" on the lights for 6 seconds`);
  }));

  // inputs / toggles
  $('#inputs').onchange = run(async () => { await api('PUT', `/api/scripts/${s.id}/config`, { inputs: $$('#inputs input:checked').map(i => i.value) }); toast('Inputs saved'); });
  $('#en').onchange = run(async e => { await api('PUT', `/api/scripts/${s.id}/config`, { enabled: e.target.checked }); e.target.nextElementSibling.nextElementSibling.textContent = e.target.checked ? 'On' : 'Off'; });
  $('#resetAll').onclick = run(async () => { if (!confirm('Reset this script\'s settings and lights to its defaults?')) return; await api('PUT', `/api/scripts/${s.id}/config`, { reset: true }); route(); });
  if ($('#dup')) $('#dup').onclick = run(async () => { const r = await api('POST', `/api/scripts/${s.id}/duplicate`); location.hash = '#edit/' + r.id; });
  if ($('#del')) $('#del').onclick = run(async () => { if (!confirm('Delete this script?')) return; await api('DELETE', `/api/scripts/${s.id}`); location.hash = '#scripts'; });

  // live result
  async function test() {
    try {
      const r = await api('POST', `/api/scripts/${s.id}/test`, { capture: source === 'live' ? null : source, settings });
      $('#result').innerHTML = 'This picture: ' + (r.error ? `<span class="pill bad">${esc(r.error)}</span>` : r.state ? `<span class="pill police">${esc(states[r.state] ? states[r.state].label : r.state)}</span>` : '<span class="pill ok">nothing detected</span>');
      $('#debug').innerHTML = debugTable(r.debug);
    } catch (e) { $('#result').innerHTML = `<span class="muted">${esc(e.message)}</span>`; $('#debug').innerHTML = ''; }
  }
  every(1000, () => { if (source === 'live') test(); });
  test();
};

// ---------- code editor ----------
routes.edit = async id => {
  const isNew = id === 'new';
  const s = isNew ? null : await api('GET', `/api/scripts/${encodeURIComponent(id)}`);
  const src = isNew ? (await api('GET', '/api/scripts/template')).source : s.source;
  view.innerHTML = `
  <div class="row spread"><h1>${isNew ? 'New script' : 'Edit ' + esc(s.name)}</h1>
    <div class="row">
      ${isNew ? '' : `<a class="btn" href="#script/${encodeURIComponent(id)}">Back</a><button id="dl">Download</button>`}
      <button id="save" class="primary">${isNew ? 'Create' : 'Save'}</button>
    </div>
  </div>
  <p class="muted small">Scripts run on the TV as JavaScript. The comments at the top of a new script explain the API. Saving checks the script first.</p>
  <textarea class="code" id="code" spellcheck="false"></textarea>
  <p class="err" id="codeErr"></p>`;
  const ta = $('#code'); ta.value = src;
  ta.addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); const p = ta.selectionStart; ta.setRangeText('  ', p, ta.selectionEnd, 'end'); } });
  $('#save').onclick = async () => {
    $('#codeErr').textContent = '';
    try {
      if (isNew) { const r = await api('POST', '/api/scripts', { source: ta.value }); toast('Created'); location.hash = '#script/' + r.id; }
      else { await api('PUT', `/api/scripts/${encodeURIComponent(id)}/source`, { source: ta.value }); toast('Saved'); }
    } catch (e) { $('#codeErr').textContent = e.message; }
  };
  if ($('#dl')) $('#dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ta.value], { type: 'text/javascript' })); a.download = id.replace(/^user-/, '') + '.js'; a.click(); };
};

// ---------- captures ----------
routes.captures = async () => {
  const { captures } = await api('GET', '/api/captures');
  view.innerHTML = `
  <div class="row spread"><h1>Captures</h1>
    <div class="row">
      <button id="take" class="primary">Capture the TV now</button>
      <label class="btn">Upload a PNG screenshot<input type="file" id="up" accept="image/png" hidden></label>
    </div>
  </div>
  <p class="muted small">Save pictures of each situation (for example: wanted, red stars, no wanted level). Then choose them on a script's page to tune its settings without having to play.</p>
  ${captures.length ? `<div class="caps">${captures.map(c => `<div class="cap">
    <img src="/api/captures/${c.id}.png" alt="" data-open="${c.id}">
    <div class="row spread"><span><b>${esc(c.label || 'capture')}</b><br><span class="muted">${new Date(c.time).toLocaleString()} · ${esc(c.input || '')} · ${c.width}×${c.height}</span></span>
    <button class="danger small" data-del="${c.id}">Delete</button></div></div>`).join('')}</div>` : '<div class="card empty">No captures yet.</div>'}`;
  $('#take').onclick = run(async () => { await api('POST', '/api/captures', { label: prompt('Label for this capture') || '' }); route(); });
  $('#up').onchange = run(async e => {
    const f = e.target.files[0]; if (!f) return;
    await api('POST', '/api/captures/upload?label=' + encodeURIComponent(f.name.replace(/\.png$/i, '')), await f.arrayBuffer(), true);
    toast('Uploaded'); route();
  });
  view.addEventListener('click', run(async e => {
    const d = e.target.closest('[data-del]'); if (d && confirm('Delete this capture?')) { await api('DELETE', '/api/captures/' + d.dataset.del); route(); }
    const o = e.target.closest('[data-open]'); if (o) window.open('/api/captures/' + o.dataset.open + '.png', '_blank');
  }));
};

// ---------- settings ----------
routes.settings = async () => {
  const [st, pc] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/piccap').catch(e => ({ errorText: e.message }))]);
  const viaUs = pc && pc.port === st.relay.listenPort;
  view.innerHTML = `
  <h1>Settings</h1>
  <div class="grid">
    <div class="card">
      <h2>PicCap connection</h2>
      <dl class="kv"><dt>PicCap sends to</dt><dd class="mono">${pc && pc.address ? esc(pc.address + ':' + pc.port) : esc(pc.errorText || 'unknown')}</dd>
      <dt>Mode</dt><dd>${viaUs ? '<span class="pill ok">through HyperGame</span>' : '<span class="pill warn">straight to HyperHDR (HyperGame sees nothing)</span>'}</dd>
      <dt>Capture size</dt><dd>${pc && pc.width ? pc.width + '×' + pc.height + ' @ ' + pc.fps + ' fps' : '?'}</dd></dl>
      <p class="muted small">HyperGame passes PicCap's picture on to HyperHDR unchanged and reads a copy. Before uninstalling HyperGame, switch PicCap back to HyperHDR here (it is also done automatically on the next reboot after uninstalling).</p>
      <div class="row">
        <button id="routeUs" ${viaUs ? 'disabled' : ''}>Send through HyperGame</button>
        <button id="routeDirect" ${viaUs ? '' : 'disabled'}>Send straight to HyperHDR</button>
      </div>
    </div>
    <div class="card">
      <h2>Inputs</h2>
      <p class="muted small">Give inputs friendly names (for example "PS5").</p>
      ${st.inputs.map(i => `<label class="field"><span class="mono">${esc(i.id)}</span><input data-input="${esc(i.id)}" value="${esc(st.inputNames[i.id] || '')}" placeholder="${esc(i.label)}"></label>`).join('')}
      <h3>Test without switching input</h3>
      <div class="row"><select id="ovr"><option value="">Use the real input</option>${st.inputs.map(i => `<option value="${esc(i.id)}">${esc(i.label)}</option>`).join('')}</select></div>
    </div>
    <div class="card">
      <h2>Engine</h2>
      <label class="field"><span>Effect brightness (all HyperGame effects): <b id="briVal">${st.effectBrightness ?? 100}%</b></span><input type="range" id="bri" min="5" max="100" step="1" value="${st.effectBrightness ?? 100}"></label>
      <label class="field"><span>Checks per second</span><input type="number" id="fps" min="1" max="30" value="${st.analysisFps}"></label>
      <label class="field"><span>Effect priority in HyperHDR (lower wins; PicCap uses ${pc && pc.priority || 150})</span><input type="number" id="prio" min="2" max="253" value="${st.effectPriority}"></label>
      <div class="row"><button id="saveEngine" class="primary">Save</button><button id="stopFx">Stop any effect now</button></div>
    </div>
    <div class="card">
      <h2>Access</h2>
      <p>PIN for other devices: <b class="mono" style="font-size:20px">${esc(st.pin)}</b></p>
      <p class="muted small">Anyone with the PIN can upload scripts, and scripts run on the TV with full access. Only share it with people you trust.</p>
      <button id="newPin">Make a new PIN</button>
    </div>
  </div>
  <div class="card" style="margin-top:14px"><div class="row spread"><h2>Log</h2><button id="refreshLog">Refresh</button></div><pre class="log" id="log"></pre></div>`;
  const loadLog = run(async () => { const l = await api('GET', '/api/log'); const el = $('#log'); el.textContent = l.lines.join('\n'); el.scrollTop = el.scrollHeight; });
  loadLog(); $('#refreshLog').onclick = loadLog;
  $('#routeUs').onclick = run(async () => { const r = await api('POST', '/api/piccap/route', { mode: 'hypergame' }); if (!r.ok) throw new Error(r.error); toast('PicCap now sends through HyperGame'); route(); });
  $('#routeDirect').onclick = run(async () => { const r = await api('POST', '/api/piccap/route', { mode: 'direct' }); if (!r.ok) throw new Error(r.error); toast('PicCap now sends straight to HyperHDR'); route(); });
  $('#saveEngine').onclick = run(async () => { await api('PUT', '/api/settings', { analysisFps: +$('#fps').value, effectPriority: +$('#prio').value }); toast('Saved'); });
  let briT = null;
  $('#bri').oninput = e => { $('#briVal').textContent = e.target.value + '%'; clearTimeout(briT); briT = setTimeout(run(async () => { await api('PUT', '/api/settings', { effectBrightness: +e.target.value }); toast('Brightness ' + e.target.value + '%'); }), 300); };
  $('#stopFx').onclick = run(async () => { await api('POST', '/api/effects/stop'); toast('Stopped'); });
  $('#newPin').onclick = run(async () => { if (!confirm('Make a new PIN? Other devices will need the new one.')) return; await api('PUT', '/api/settings', { newPin: true }); route(); });
  let t = null;
  $$('[data-input]').forEach(i => i.oninput = () => { clearTimeout(t); t = setTimeout(run(async () => { const names = {}; $$('[data-input]').forEach(x => { if (x.value.trim()) names[x.dataset.input] = x.value.trim(); }); await api('PUT', '/api/settings', { inputNames: names }); toast('Saved'); }), 500); });
  $('#ovr').onchange = run(async e => { await api('POST', '/api/input-override', { appId: e.target.value || null }); toast(e.target.value ? 'Pretending the TV is on ' + e.target.selectedOptions[0].text : 'Using the real input'); });
};

// ---------- boot ----------
(async () => {
  if (/[?&]tv=1/.test(location.search)) document.body.classList.add('tv');
  try { renderHeader(lastStatus = await api('GET', '/api/status')); } catch (e) { /* login shown */ }
  route();
})();
