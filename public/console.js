// Host dashboard: video from every phone, tempo, and lighting.

import {
  QR_MODES, QR_CORNERS, QR_SIZES, QR_CORNER_LABELS, QR_CORNER_OPTION_LABELS, QR_SIZE_LABELS,
  QR_DEFAULTS, QR_CORNER_NDI, pickQrCorner, pickQrSize, cleanQrCaption,
} from '/qr-options.js';

const state = {
  info: null,
  devices: new Map(), // id -> device record
  mode: 'auto',
  show: { startAt: 0, endsAt: 0 },
  program: null, // the phone that is on the output
  outputs: [], // open output windows
  ndi: null, // last NDI status from the server
  qrMode: 'off', // join code on the output: off, corner or full
  qrCorner: QR_DEFAULTS.corner, // corner QR place: br, bl, tr or tl
  qrSize: QR_DEFAULTS.size, // corner QR size: small, medium or large
  qrCaption: QR_DEFAULTS.caption, // corner QR text; empty means no caption
  qrShowUrl: QR_DEFAULTS.showUrl, // show the web address under the corner QR
  video: 'off', // do the phones send video? off keeps the Wi-Fi free
  pattern: 'all', // how the phones blink together
  color: 'white', // screen light colour
  quality: 'low', // phone video size and frame rate
  locked: false, // does the dashboard need the host PIN?
  fill: false, // stretch the program picture to fill the screen
  flashLength: 0.25, // flash length as a share of the beat, or 'fixed'
  flashes: 1, // flashes per beat
};

const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const toastEl = document.getElementById('toast');
const beatStatus = document.getElementById('beat-status');

const clamp = (value, low, high, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(high, Math.max(low, n));
};

function toast(message) {
  const settingsDlg = document.getElementById('settings-dialog');
  const settingsStatus = document.getElementById('settings-status');
  if (settingsDlg?.open && settingsStatus) {
    settingsStatus.textContent = message;
    settingsStatus.className = 'status ok';
    settingsStatus.hidden = false;
    clearTimeout(settingsStatus._t);
    settingsStatus._t = setTimeout(() => {
      settingsStatus.hidden = true;
      settingsStatus.textContent = '';
    }, 2400);
    return;
  }
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

const appEl = document.getElementById('app');
const lockEl = document.getElementById('lock');
const lockForm = document.getElementById('lock-form');
const lockPin = document.getElementById('lock-pin');
const lockError = document.getElementById('lock-error');
const hostLockBtn = document.getElementById('host-lock');

let consoleEvents = null;

function showLock(message = '') {
  if (consoleEvents) {
    consoleEvents.close();
    consoleEvents = null;
  }
  const settingsDlg = document.getElementById('settings-dialog');
  if (settingsDlg?.open) settingsDlg.close();
  // Locking also stops a MIDI clock driven show on this page. Phones finish
  // the short clock window they already have; no new windows are sent.
  if (midi.showOn) {
    midi.showOn = false;
    clearInterval(showTimer);
    showTimer = 0;
    setBeatStatus('stopped');
  }
  // Stop sending pictures to the local NDI source while this page is locked.
  if (ndiWs) stopNdiPump();
  ndiOn = false;
  renderNdi();
  appEl.hidden = true;
  lockEl.hidden = false;
  lockError.hidden = !message;
  lockError.textContent = message;
  lockPin.focus();
}

async function post(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = {};
  try {
    data = await r.json();
  } catch {
    /* no JSON in the reply */
  }
  if (r.status === 401 && path !== '/api/unlock') {
    showLock();
    return { ok: false, error: 'locked' };
  }
  return data;
}

function waitForIce(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (pc.iceGatheringState === 'complete') {
        pc.removeEventListener('icegatheringstatechange', done);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, 4000);
  });
}

// ---------- video tiles ----------

function makeDevice(meta) {
  const el = document.createElement('article');
  el.className = 'tile';
  el.innerHTML = `
    <video autoplay muted playsinline></video>
    <div class="label">
      <span class="dot"></span>
      <span class="name"></span>
      <span class="prog">PROGRAM</span>
      <span class="spacer"></span>
      <span class="meta"></span>
      <button class="edit" type="button" aria-label="Name and group" title="Name and group">…</button>
    </div>`;

  const rec = {
    id: meta.id,
    meta,
    el,
    video: el.querySelector('video'),
    pc: null,
    stats: { fps: 0, width: 0, height: 0 },
  };
  el.addEventListener('click', () => setProgram(rec.id));
  el.querySelector('.edit').addEventListener('click', (event) => {
    event.stopPropagation();
    openDeviceDialog(rec.id);
  });
  updateTile(rec);
  return rec;
}

const shortId = (id) => id.replace(/-/g, '').slice(-4).toUpperCase();
const displayName = (m) => m?.name || `${m?.platform || 'Phone'} ${shortId(m?.id || '')}`;

function updateTile(rec) {
  const m = rec.meta;
  const conn = rec.pc?.connectionState || 'waiting';
  const live = conn === 'connected';

  rec.el.classList.toggle('offline', !m.online);
  rec.el.classList.toggle('live', live);
  rec.el.classList.toggle('program', state.program === rec.id);

  const dot = rec.el.querySelector('.dot');
  dot.className = 'dot ' + (live ? 'ok' : m.online ? 'warn' : 'bad');

  const s = rec.stats;
  const parts = [];
  if (m.group !== null && m.group !== undefined) parts.push(`group ${m.group}`);
  if (!m.online) parts.push('offline');
  else if (s.width) parts.push(`${s.width}x${s.height}`, `${Math.round(s.fps)} fps`);
  else if (state.video === 'on') parts.push((rec.tries || 0) >= 2 ? 'no video: check Wi-Fi or Local Network' : 'waiting for video');
  // In light-only mode the whole list is light only, so do not repeat it.
  if (m.caps?.synced) parts.push(`±${Math.round((m.caps.rtt || 0) / 2)} ms`);
  if (m.caps?.hidden) parts.push('hidden');
  if (m.caps?.torch === 'fallback' || m.caps?.torch === 'none') parts.push('screen light');

  // Hundreds of phones: only touch the page when something really changed.
  const name = displayName(m);
  const meta = parts.join('  ·  ');
  const sig = `${name}|${meta}|${live}|${m.online}`;
  if (rec.sig === sig) return;
  rec.sig = sig;
  rec.el.querySelector('.name').textContent = name;
  rec.el.querySelector('.meta').textContent = meta;
}

function ensureDevice(meta) {
  let rec = state.devices.get(meta.id);
  if (!rec) {
    rec = makeDevice(meta);
    state.devices.set(meta.id, rec);
    grid.append(rec.el);
  }
  rec.meta = meta;
  updateTile(rec);
  return rec;
}

function syncDevices(list) {
  const seen = new Set();
  for (const meta of list) {
    seen.add(meta.id);
    const rec = ensureDevice(meta);
    // A reload of this page loses the video connections, so ask the phone again.
    // Ask twice, and not on every state update: a burst of offers only clashes.
    // After that, wait a minute and try again, so a slow phone is never cut off
    // for the rest of the show.
    if (!rec.pc && state.video === 'on' && Date.now() - (rec.askedAt || 0) > 8000) {
      if ((rec.tries || 0) >= 2 && Date.now() - (rec.askedAt || 0) > 60000) rec.tries = 0;
      if ((rec.tries || 0) < 2) {
        rec.tries = (rec.tries || 0) + 1;
        rec.askedAt = Date.now();
        post('/api/command', { id: meta.id, action: 'reoffer' });
      }
    }
  }
  for (const [id, rec] of state.devices) {
    if (!seen.has(id)) {
      rec.pc?.close();
      rec.el.remove();
      state.devices.delete(id);
      if (state.program === id) setProgram(null);
    }
  }
  empty.style.display = state.devices.size ? 'none' : 'flex';
  let online = 0;
  for (const rec of state.devices.values()) if (rec.meta.online) online += 1;
  document.getElementById('count').textContent =
    `${state.devices.size} phone${state.devices.size === 1 ? '' : 's'}` +
    (online < state.devices.size ? ` · ${state.devices.size - online} offline` : '');
  // A renamed program phone changes the output name too.
  if (state.program && state.devices.has(state.program)) {
    const name = deviceName(state.program);
    if (progName.textContent !== name) {
      progName.textContent = name;
      pushAll();
    }
  }
  renderHealth();
}

// ---------- phone health ----------
// The host cannot walk around during a show. This strip names the phones that
// need attention: offline, locked or hidden, not reporting, clock trouble, or
// using the screen light instead of the camera light.

let healthSig = '';

function renderHealth() {
  const groups = { offline: [], locked: [], stale: [], unsynced: [], weak: [], screen: [] };
  for (const rec of state.devices.values()) {
    const m = rec.meta;
    const name = displayName(m);
    if (!m.online) {
      groups.offline.push(name);
      continue;
    }
    if (m.caps?.hidden) groups.locked.push(name);
    else if (m.seen && Date.now() - m.seen > 40000) groups.stale.push(name);
    if (m.caps?.synced === false) groups.unsynced.push(name);
    else if (m.caps?.synced && (m.caps.rtt || 0) / 2 > 40) groups.weak.push(name);
    if (state.mode !== 'screen' && (m.caps?.torch === 'fallback' || m.caps?.torch === 'none')) groups.screen.push(name);
  }

  const items = [];
  const add = (cls, label, names) => {
    if (!names.length) return;
    const shown = names.slice(0, 3).join(', ');
    const more = names.length > 3 ? ` +${names.length - 3} more` : '';
    items.push({ cls, text: `${names.length} ${label}: ${shown}${more}` });
  };
  add('bad', 'offline', groups.offline);
  add('warn', 'locked or in another app', groups.locked);
  add('warn', 'not reporting', groups.stale);
  add('bad', 'not clock synced', groups.unsynced);
  add('warn', 'clock error over 40 ms', groups.weak);
  add('warn', 'using screen light', groups.screen);

  const sig = items.map((i) => i.cls + '|' + i.text).join('&&') + '|' + groups.offline.length;
  if (sig === healthSig) return;
  healthSig = sig;

  const listEl = document.getElementById('health-list');
  listEl.innerHTML = '';
  for (const item of items) {
    const chip = document.createElement('span');
    chip.className = 'alert ' + item.cls;
    chip.textContent = item.text;
    listEl.append(chip);
  }
  document.getElementById('prune-offline').hidden = groups.offline.length === 0;
  document.getElementById('health').hidden = items.length === 0;
}

document.getElementById('prune-offline').onclick = async () => {
  const out = await post('/api/prune', {});
  if (!out.ok) return;
  toast(`Removed ${out.removed} offline phone${out.removed === 1 ? '' : 's'}`);
};

setInterval(renderHealth, 2000);

// ---------- video ----------

async function onOffer({ id, sdp, offerId }) {
  let rec = state.devices.get(id);
  if (!rec) rec = ensureDevice({ id, platform: 'Phone', caps: null, online: true });
  rec.pc?.close();

  const pc = new RTCPeerConnection({ iceServers: [] });
  rec.pc = pc;
  rec.createdAt = Date.now();

  pc.ontrack = (event) => {
    rec.tries = 0;
    rec.video.srcObject = event.streams[0] || new MediaStream([event.track]);
    rec.video.play().catch(() => {});
    updateTile(rec);
    if (state.program === rec.id) pushAll();
  };
  pc.onconnectionstatechange = () => updateTile(rec);

  try {
    await pc.setRemoteDescription(sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIce(pc);
    await post('/api/signal', { id, kind: 'answer', sdp: pc.localDescription, offerId });
  } catch (err) {
    toast('Video answer failed: ' + err.message);
  }
}

setInterval(async () => {
  for (const rec of state.devices.values()) {
    // A link that never comes up is dead. Drop it after eight seconds, so the
    // phone can be asked again; every good link is up in under a second.
    if (rec.pc && rec.pc.connectionState !== 'connected' && Date.now() - (rec.createdAt || 0) > 8000) {
      try { rec.pc.close(); } catch { /* already closed */ }
      rec.pc = null;
      rec.askedAt = 0;
      updateTile(rec);
    }
    if (!rec.pc || rec.pc.connectionState !== 'connected') continue;
    try {
      const report = await rec.pc.getStats();
      report.forEach((s) => {
        if (s.type === 'inbound-rtp' && s.kind === 'video') {
          rec.stats.fps = s.framesPerSecond || 0;
          rec.stats.width = s.frameWidth || rec.stats.width;
          rec.stats.height = s.frameHeight || rec.stats.height;
        }
      });
      updateTile(rec);
    } catch {
      /* ignore stats errors */
    }
  }
}, 2000);

// ---------- tempo ----------

const bpmEl = document.getElementById('bpm');
const lenEl = document.getElementById('len');
const leadEl = document.getElementById('lead');
const onmsEl = document.getElementById('onms');
const beatsEl = document.getElementById('beats');
const hintEl = document.getElementById('bpm-hint');
const beatCountEl = document.getElementById('beat-count');
const flashLengthEl = document.getElementById('flash-length');
const onmsWrap = document.getElementById('onms-wrap');
const flashHintEl = document.getElementById('flash-hint');
const flashButtons = [...document.querySelectorAll('#flashes button')];

let beatsCustom = false;
let showTimer = 0;

// MIDI clock state. It sits here because the flash length follows the clock
// tempo when Follow clock is on.
const midi = {
  access: null,
  input: null,
  follow: false,
  notes: false,
  running: false, // is the MIDI transport running?
  showOn: false, // should the phones blink from this clock?
  lastTickPerf: 0,
  startedPerf: 0,
  intervals: [],
  bpm: 0,
  beatMs: 500,
  tickCount: -1,
  anchorBeat: 0,
  anchorPerf: 0,
  lastBlockPerf: 0,
  statusSig: '',
};

function manualBeatMs() {
  return 60000 / clamp(bpmEl.value, 40, 220, 120);
}

function currentBeatMs() {
  return midi.follow && midi.bpm ? midi.beatMs : manualBeatMs();
}

function flashOnMs(beatMs) {
  if (state.flashLength === 'fixed') return clamp(onmsEl.value, 30, 2500, 120);
  return Math.max(30, Math.min(2500, Math.round(beatMs * state.flashLength)));
}

function flashPayload(beatOverride) {
  const beatMs = Math.max(120, Math.min(4000, Math.round(beatOverride || currentBeatMs())));
  return { onMs: flashOnMs(beatMs), flashes: state.flashes, beatMs };
}

function beatMsFromList(beats) {
  if (!Array.isArray(beats) || beats.length < 2) return 0;
  const gaps = [];
  for (let i = 1; i < beats.length; i += 1) gaps.push(beats[i] - beats[i - 1]);
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] || 0;
}

function updateFlashHint() {
  const usingClock = midi.follow && midi.bpm > 0;
  const beatMs = usingClock ? midi.beatMs : manualBeatMs();
  const bpm = usingClock ? midi.bpm : clamp(bpmEl.value, 40, 220, 120);
  const onMs = flashOnMs(beatMs);
  const flashes = `${state.flashes} flash${state.flashes === 1 ? '' : 'es'} per beat`;
  flashHintEl.textContent = `${Math.round(bpm)} BPM${usingClock ? ' (MIDI clock)' : ''}: ${onMs} ms on, ${flashes}.`;
}

function setBeatStatus(text, kind = '') {
  beatStatus.textContent = text;
  beatStatus.className = 'status' + (kind ? ' ' + kind : '');
}

// The BPM field is the tempo control. It writes the beat list, so the host
// sets the speed in one place: 120 BPM is one beat every 500 ms.
function buildBeats() {
  const bpm = clamp(bpmEl.value, 40, 220, 120);
  const seconds = clamp(lenEl.value, 3, 600, 30);
  const step = 60000 / bpm;
  const beats = [];
  for (let t = 0; t <= seconds * 1000; t += step) beats.push(Math.round(t));

  beatsEl.value = beats.join(', ');
  hintEl.textContent = `${Math.round(step)} ms per beat`;
  beatCountEl.textContent = `${beats.length} beats`;
  beatsCustom = false;
  setBeatStatus(`${beats.length} beats at ${bpm} BPM`);
  updateFlashHint();
  return beats;
}

function setBpm(value) {
  bpmEl.value = clamp(value, 40, 220, 120);
  buildBeats();
}

document.getElementById('bpm-up').onclick = () => setBpm(Number(bpmEl.value) + 1);
document.getElementById('bpm-down').onclick = () => setBpm(Number(bpmEl.value) - 1);
bpmEl.addEventListener('change', () => setBpm(bpmEl.value));
lenEl.addEventListener('change', () => {
  lenEl.value = clamp(lenEl.value, 3, 600, 30);
  if (!beatsCustom) buildBeats();
});
beatsEl.addEventListener('input', () => {
  beatsCustom = true;
  beatCountEl.textContent = `${beatsEl.value.split(/[\s,]+/).filter(Boolean).length} beats`;
});
document.getElementById('make-beats').onclick = () => buildBeats();

flashLengthEl.addEventListener('change', () => {
  state.flashLength = flashLengthEl.value === 'fixed' ? 'fixed' : Number(flashLengthEl.value) || 0.25;
  onmsWrap.hidden = state.flashLength !== 'fixed';
  updateFlashHint();
});
onmsEl.addEventListener('input', () => {
  if (state.flashLength === 'fixed') updateFlashHint();
});
for (const b of flashButtons) {
  b.onclick = () => {
    state.flashes = Number(b.dataset.flashes) || 1;
    for (const other of flashButtons) other.classList.toggle('on', other === b);
    updateFlashHint();
  };
}

function parseBeats(text) {
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
}

function trackShow({ startAt, lastBeat, onMs, endOffset }) {
  clearInterval(showTimer);
  const tail = Number.isFinite(Number(endOffset)) ? Number(endOffset) : lastBeat + onMs;
  const endsAt = startAt + tail;
  showTimer = setInterval(() => {
    const now = Date.now();
    if (now < startAt) {
      setBeatStatus(`starts in ${((startAt - now) / 1000).toFixed(1)} s`, 'warn');
    } else if (now < endsAt) {
      setBeatStatus(`running ${((now - startAt) / 1000).toFixed(1)} of ${((endsAt - startAt) / 1000).toFixed(1)} s`, 'ok');
    } else {
      setBeatStatus('finished');
      clearInterval(showTimer);
      showTimer = 0;
    }
  }, 200);
}

document.getElementById('start-beats').onclick = async () => {
  const beats = parseBeats(beatsEl.value);
  if (!beats.length) {
    setBeatStatus('no beats - press Rebuild from BPM', 'bad');
    return;
  }
  const listBeatMs = beatsCustom ? beatMsFromList(beats) : 0;
  const out = await post('/api/start', {
    beats,
    ...flashPayload(listBeatMs || undefined),
    leadMs: clamp(leadEl.value, 1, 15, 3) * 1000,
  });
  if (!out.ok) {
    setBeatStatus(out.error || 'failed', 'bad');
    return;
  }
  trackShow(out);
  toast(`Sent to ${out.sent} phone${out.sent === 1 ? '' : 's'}`);
};

document.getElementById('calibrate').onclick = async () => {
  const out = await post('/api/calibrate', {
    interval: 1000,
    count: 20,
    leadMs: clamp(leadEl.value, 1, 15, 3) * 1000,
  });
  if (!out.ok) {
    setBeatStatus(out.error || 'failed', 'bad');
    return;
  }
  trackShow(out);
  toast(`Calibration sent to ${out.sent} phone${out.sent === 1 ? '' : 's'}`);
};

// Tap tempo: tap along to the song and the BPM follows. A pause of more than
// 2.5 s starts a new count, so a wrong tap is easy to fix.
const taps = [];
document.getElementById('tap').onclick = () => {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2500) taps.length = 0;
  taps.push(now);
  if (taps.length > 6) taps.shift();
  if (taps.length < 2) {
    setBeatStatus('tap again', 'warn');
    return;
  }
  const span = taps[taps.length - 1] - taps[0];
  const bpm = Math.round(60000 / (span / (taps.length - 1)));
  setBpm(bpm);
  toast(`${bpm} BPM`);
};

document.getElementById('stop-beats').onclick = async () => {
  await post('/api/stop', {});
  clearInterval(showTimer);
  midi.showOn = false;
  setBeatStatus('stopped');
};

// ---------- MIDI clock ----------
// Web MIDI needs a secure page and permission. The desktop app loads
// http://127.0.0.1, and main.cjs allows MIDI there. A laptop browser can also
// use http://127.0.0.1:8080/console. The LAN http address cannot use Web MIDI.

const midiConnectBtn = document.getElementById('midi-connect');
const midiStatusEl = document.getElementById('midi-status');
const midiInputRow = document.getElementById('midi-input-row');
const midiInputEl = document.getElementById('midi-input');
const midiFollowButtons = [...document.querySelectorAll('#midi-follow button')];
const midiNotesEl = document.getElementById('midi-notes');

const MIDI_LEAD_MS = 200;
const MIDI_HORIZON_MS = 2500;
const MIDI_REFRESH_MS = 450;

const midiUsable = () => typeof navigator.requestMIDIAccess === 'function';
const localConsoleUrl = () => `http://127.0.0.1:${state.info?.httpPort || 8080}/console`;
const midiInputs = () => (midi.access ? [...midi.access.inputs.values()].filter((i) => i.state !== 'disconnected') : []);

function savedMidiInput() {
  try { return localStorage.getItem('beam-midi-input') || ''; } catch { return ''; }
}

function setMidiStatus(text, kind = '') {
  const sig = kind + '|' + text;
  if (sig === midi.statusSig) return;
  midi.statusSig = sig;
  midiStatusEl.textContent = text;
  midiStatusEl.className = 'status' + (kind ? ' ' + kind : '');
}

function resetMidiClock() {
  if (midi.showOn) {
    midi.showOn = false;
    post('/api/stop', {});
    clearInterval(showTimer);
    setBeatStatus('stopped');
  }
  midi.running = false;
  midi.lastTickPerf = 0;
  midi.startedPerf = 0;
  midi.intervals = [];
  midi.bpm = 0;
  midi.beatMs = 500;
  midi.tickCount = -1;
  midi.anchorBeat = 0;
  midi.anchorPerf = 0;
  midi.lastBlockPerf = 0;
  updateFlashHint();
}

function renderMidiStatus() {
  if (!midiUsable()) {
    setMidiStatus(`MIDI is not available on this page. Use the desktop app, or open ${localConsoleUrl()} on this laptop.`);
    return;
  }
  if (!midi.access) {
    setMidiStatus('Press Connect MIDI to choose an input.');
    return;
  }
  const inputs = midiInputs();
  if (!midi.input) {
    setMidiStatus(inputs.length ? 'Choose a MIDI input.' : 'No MIDI input found. Plug one in, then press Connect MIDI again.');
    return;
  }
  const now = performance.now();
  const lastSeen = Math.max(midi.lastTickPerf || 0, midi.startedPerf || 0);
  if (midi.running && lastSeen && now - lastSeen > 800) {
    setMidiStatus('Transport is on, but MIDI clock stopped arriving.', 'warn');
    return;
  }
  if (!midi.bpm) {
    setMidiStatus(
      midi.running
        ? 'MIDI transport is on. Waiting for MIDI clock...'
        : `Listening to ${midi.input.name || 'MIDI input'}. Waiting for MIDI clock...`,
    );
    return;
  }
  const bpm = `${midi.bpm.toFixed(1)} BPM`;
  if (midi.follow) {
    if (midi.running && midi.showOn) setMidiStatus(`Clock ${bpm} - following`, 'ok');
    else if (midi.running) setMidiStatus(`Clock ${bpm} - phones stopped`, 'warn');
    else setMidiStatus(`Clock ${bpm} - waiting for Start`);
  } else {
    setMidiStatus(`Clock ${bpm} - ${midi.running ? 'running' : 'stopped'}`);
  }
}

function updateMidiControls() {
  for (const b of midiFollowButtons) b.classList.toggle('on', (b.dataset.follow === 'on') === midi.follow);
  // While the clock drives the show, the manual tempo and start controls are off.
  const manualIds = ['start-beats', 'calibrate', 'tap', 'bpm', 'bpm-up', 'bpm-down', 'len'];
  for (const id of manualIds) document.getElementById(id).disabled = midi.follow;
}

function populateMidiInputs(preferredId) {
  if (!midi.access) return;
  const inputs = midiInputs();
  const before = midi.input?.id || '';
  const want = preferredId || before || midiInputEl.value || savedMidiInput();
  for (const input of midi.access.inputs.values()) {
    if (input.onmidimessage === onMidiMessage) input.onmidimessage = null;
  }
  const chosen = inputs.find((i) => i.id === want) || inputs.find((i) => i.id === savedMidiInput()) || inputs[0] || null;
  midi.input = chosen;
  midiInputRow.hidden = inputs.length === 0;
  midiInputEl.innerHTML = '';
  for (const input of inputs) {
    const opt = document.createElement('option');
    opt.value = input.id;
    opt.textContent = input.name || input.manufacturer || input.id;
    midiInputEl.append(opt);
  }
  if (chosen) {
    midiInputEl.value = chosen.id;
    chosen.onmidimessage = onMidiMessage;
    try { localStorage.setItem('beam-midi-input', chosen.id); } catch { /* private mode */ }
  }
  if ((chosen?.id || '') !== before) resetMidiClock();
  renderMidiStatus();
}

function measureClock(now) {
  const prev = midi.lastTickPerf;
  const gap = prev ? now - prev : 0;
  if (gap >= 2 && gap <= 120) {
    midi.intervals.push(gap);
    if (midi.intervals.length > 24) midi.intervals.shift();
    const sorted = [...midi.intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const beatMs = median * 24;
    const bpm = 60000 / beatMs;
    if (bpm >= 20 && bpm <= 400) {
      midi.bpm = bpm;
      midi.beatMs = beatMs;
    }
  } else if (gap > 120) {
    // A break in the clock is not a tempo sample. If the transport is still
    // on, move the grid forward so the pause does not shift later beats late.
    if (midi.running && midi.anchorPerf) midi.anchorPerf += gap;
    midi.intervals = [];
  }
  midi.lastTickPerf = now;
  if (midi.running) {
    midi.tickCount += 1;
    if (midi.tickCount >= 0 && midi.tickCount % 24 === 0) {
      midi.anchorBeat = midi.tickCount / 24;
      midi.anchorPerf = now;
    }
  }
  if (midi.follow && midi.bpm) {
    const rounded = Math.round(midi.bpm);
    if (Number(bpmEl.value) !== rounded) {
      bpmEl.value = rounded;
      hintEl.textContent = `${Math.round(midi.beatMs)} ms per beat`;
    }
    updateFlashHint();
  }
}

function pumpMidiClock(force = false) {
  if (!midi.follow || !midi.running || !midi.showOn || appEl.hidden) return;
  const nowPerf = performance.now();
  if (!force && nowPerf - midi.lastBlockPerf < MIDI_REFRESH_MS) return;
  const lastSeen = Math.max(midi.lastTickPerf || 0, midi.startedPerf || 0);
  if (!lastSeen || nowPerf - lastSeen > 1200) return;
  const beatMs = Math.max(120, Math.min(4000, midi.bpm && midi.beatMs ? midi.beatMs : manualBeatMs()));
  const flash = flashPayload(beatMs);
  const nowServer = Date.now();
  const startAt = Math.round(nowServer + MIDI_LEAD_MS);
  // Server time of MIDI beat 0 from the latest clock anchor.
  const baseServer = nowServer + (midi.anchorPerf - nowPerf) - midi.anchorBeat * beatMs;
  let first = Math.ceil((startAt - baseServer) / beatMs);
  if (first < 0) first = 0;
  const beats = [];
  for (let n = first; ; n += 1) {
    const offset = baseServer + n * beatMs - startAt;
    if (offset > MIDI_HORIZON_MS) break;
    if (offset >= 0) beats.push(Math.round(offset));
    if (beats.length >= 64) break;
  }
  if (!beats.length) return;
  midi.lastBlockPerf = nowPerf;
  post('/api/clock', {
    startAt,
    beats,
    beatOffset: first,
    onMs: flash.onMs,
    flashes: flash.flashes,
    beatMs: flash.beatMs,
  }).catch(() => {});
}

function triggerMidiNote() {
  if (appEl.hidden) return;
  const flash = flashPayload();
  post('/api/flash', {
    onMs: Math.max(80, flash.onMs),
    leadMs: 60,
  });
}

function onMidiMessage(event) {
  const data = event.data;
  if (!data || !data.length) return;
  const byte = data[0];
  const nowReal = performance.now();
  const stamp = Number(event.timeStamp);
  // Use the event time when it is on the same clock as performance.now().
  const now = Number.isFinite(stamp) && Math.abs(stamp - nowReal) < 1000 ? stamp : nowReal;

  if (byte === 0xf8) {
    measureClock(now);
    return;
  }
  if (byte === 0xfa) {
    midi.running = true;
    midi.showOn = midi.follow;
    midi.tickCount = -1;
    midi.anchorBeat = 0;
    midi.anchorPerf = now;
    midi.startedPerf = now;
    midi.lastTickPerf = 0;
    if (!midi.bpm) midi.beatMs = manualBeatMs();
    if (midi.follow) {
      midi.lastBlockPerf = 0;
      pumpMidiClock(true);
      setBeatStatus('following MIDI clock', 'ok');
    }
    renderMidiStatus();
    return;
  }
  if (byte === 0xfb) {
    const ticks = Math.max(0, midi.tickCount + 1);
    const beatMs = midi.bpm ? midi.beatMs : manualBeatMs();
    midi.anchorBeat = Math.floor(ticks / 24);
    midi.anchorPerf = now - (ticks % 24) * (beatMs / 24);
    midi.tickCount = ticks - 1;
    midi.running = true;
    midi.showOn = midi.follow;
    midi.startedPerf = now;
    midi.lastTickPerf = 0;
    if (midi.follow) {
      midi.lastBlockPerf = 0;
      pumpMidiClock(true);
      setBeatStatus('following MIDI clock', 'ok');
    }
    renderMidiStatus();
    return;
  }
  if (byte === 0xfc) {
    midi.running = false;
    midi.lastTickPerf = 0;
    if (midi.showOn) {
      midi.showOn = false;
      post('/api/stop', {});
      clearInterval(showTimer);
      setBeatStatus('MIDI transport stopped');
    }
    renderMidiStatus();
    return;
  }
  if (byte === 0xf2 && data.length >= 3) {
    // Song position pointer: the value is in 16th notes, 6 clock ticks each.
    const sixteenths = ((data[2] & 0x7f) << 7) | (data[1] & 0x7f);
    const ticks = sixteenths * 6;
    const beatMs = midi.bpm ? midi.beatMs : manualBeatMs();
    midi.tickCount = ticks - 1;
    midi.anchorBeat = Math.floor(ticks / 24);
    midi.anchorPerf = now - (ticks % 24) * (beatMs / 24);
    return;
  }
  if (byte >= 0x90 && byte <= 0x9f && data.length >= 3) {
    if (data[2] > 0 && midi.notes) triggerMidiNote();
  }
}

function setMidiFollow(on) {
  if (on === midi.follow) return;
  const wasShowOn = midi.showOn;
  midi.follow = on;
  updateMidiControls();
  if (!on) {
    midi.showOn = false;
    if (wasShowOn) {
      post('/api/stop', {});
      clearInterval(showTimer);
      setBeatStatus('stopped');
    }
    bpmEl.value = clamp(bpmEl.value, 40, 220, 120);
    hintEl.textContent = `${Math.round(manualBeatMs())} ms per beat`;
    if (!beatsCustom) buildBeats();
  } else {
    midi.showOn = midi.running;
    if (midi.running) {
      midi.lastBlockPerf = 0;
      pumpMidiClock(true);
    }
    setBeatStatus('MIDI clock follow');
  }
  updateFlashHint();
  renderMidiStatus();
}

midiConnectBtn.onclick = async () => {
  if (!midiUsable()) {
    setMidiStatus(`MIDI is not available here. Use the desktop app, or open ${localConsoleUrl()} on this laptop.`, 'warn');
    return;
  }
  try {
    midi.access = await navigator.requestMIDIAccess({ sysex: false });
  } catch (err) {
    setMidiStatus(`MIDI permission was blocked. Allow MIDI for this page, or use ${localConsoleUrl()} on the laptop.`, 'bad');
    return;
  }
  midi.access.onstatechange = () => populateMidiInputs();
  populateMidiInputs();
  if (midi.input) toast('MIDI input: ' + (midi.input.name || 'connected'));
};

midiInputEl.onchange = () => populateMidiInputs(midiInputEl.value);
midiNotesEl.onchange = () => { midi.notes = midiNotesEl.checked; };
for (const b of midiFollowButtons) {
  b.onclick = () => setMidiFollow(b.dataset.follow === 'on');
}

setInterval(() => {
  if (appEl.hidden) return;
  pumpMidiClock();
  renderMidiStatus();
}, 150);

// ---------- lighting ----------

const modeButtons = [...document.querySelectorAll('#mode button')];

function setMode(mode) {
  state.mode = mode;
  for (const b of modeButtons) b.classList.toggle('on', b.dataset.mode === mode);
  renderHealth();
}

for (const b of modeButtons) {
  b.onclick = async () => {
    setMode(b.dataset.mode);
    await post('/api/lightmode', { mode: b.dataset.mode });
    toast(b.dataset.mode === 'screen' ? 'Phones use the screen' : 'Phones use the camera light');
  };
}

// ---------- pattern and colour ----------

const patternButtons = [...document.querySelectorAll('#pattern button')];
const colorButtons = [...document.querySelectorAll('#color button')];

function setPattern(pattern) {
  state.pattern = pattern;
  for (const b of patternButtons) b.classList.toggle('on', b.dataset.pattern === pattern);
}

function setColor(color) {
  state.color = color;
  for (const b of colorButtons) b.classList.toggle('on', b.dataset.color === color);
}

for (const b of patternButtons) {
  b.onclick = async () => {
    setPattern(b.dataset.pattern);
    await post('/api/pattern', { pattern: b.dataset.pattern });
    toast(`Pattern: ${b.textContent}`);
  };
}

for (const b of colorButtons) {
  b.onclick = async () => {
    setColor(b.dataset.color);
    await post('/api/color', { color: b.dataset.color });
    toast(`Screen colour: ${b.textContent}`);
  };
}

document.getElementById('blink-all').onclick = async () => {
  await post('/api/command', { action: 'blinkLight' });
  toast('Blink sent');
};

// ---------- video from the phones ----------

const videoButtons = [...document.querySelectorAll('#video-mode button')];
const videoHint = document.getElementById('video-hint');

function setVideoMode(mode) {
  state.video = mode;
  for (const b of videoButtons) b.classList.toggle('on', b.dataset.video === mode);
  videoHint.textContent =
    mode === 'off'
      ? 'No video from the phones. Best for many phones.'
      : 'Phones send video. Keep this to a few phones. On a Mac, allow Local Network if asked.';
  // Without video, a small row per phone fits hundreds on one screen.
  grid.classList.toggle('compact', mode === 'off');
  for (const rec of state.devices.values()) {
    // A fresh start: every phone gets a new chance to send to this window.
    rec.tries = 0;
    rec.askedAt = 0;
    updateTile(rec);
  }
}

for (const b of videoButtons) {
  b.onclick = async () => {
    setVideoMode(b.dataset.video);
    await post('/api/video', { video: b.dataset.video });
    toast(b.dataset.video === 'on' ? 'Phones send video' : 'Light only');
  };
}

// ---------- video quality ----------
// The size the phones send, and how much Wi-Fi each feed may use. The phone page
// gets the numbers from the laptop, so only server.mjs holds the table.

const qualityButtons = [...document.querySelectorAll('#quality button')];

function setQuality(name) {
  state.quality = name;
  for (const b of qualityButtons) b.classList.toggle('on', b.dataset.quality === name);
}

for (const b of qualityButtons) {
  b.onclick = async () => {
    setQuality(b.dataset.quality);
    await post('/api/quality', { quality: b.dataset.quality });
    toast('Video: ' + b.textContent);
  };
}

// ---------- output ----------
// Click a tile to put that phone on the output. Every output window shows the
// same feed, so you can open one per screen and drag them where you want.

const progName = document.getElementById('prog-name');
const progDot = document.getElementById('prog-dot');
const outputsEl = document.getElementById('outputs');

function deviceName(id) {
  const rec = state.devices.get(id);
  return rec ? displayName(rec.meta) : 'Phone';
}

// ---------- name and group ----------

const deviceDialog = document.getElementById('device-dialog');
const deviceNameInput = document.getElementById('device-name');
const deviceGroupInput = document.getElementById('device-group');
const deviceSub = document.getElementById('device-sub');
let editingId = null;

function openDeviceDialog(id) {
  const rec = state.devices.get(id);
  if (!rec) return;
  const m = rec.meta;
  editingId = id;
  deviceSub.textContent = `${m.platform || 'Phone'} ${shortId(m.id)} · join order ${m.index || '-'}`;
  deviceNameInput.value = m.name || '';
  deviceNameInput.placeholder = `${m.platform || 'Phone'} ${shortId(m.id)}`;
  deviceGroupInput.value = m.group ?? '';
  deviceDialog.showModal();
  deviceNameInput.focus();
}

document.getElementById('close-device-dialog').onclick = () => deviceDialog.close();
document.getElementById('device-form').onsubmit = async (event) => {
  event.preventDefault();
  if (!editingId) return;
  const group = deviceGroupInput.value.trim();
  if (group !== '' && !/^\d{1,3}$/.test(group)) {
    toast('Group must be a number from 0 to 999');
    return;
  }
  const out = await post('/api/device', { id: editingId, name: deviceNameInput.value, group });
  if (!out.ok) {
    toast(out.error || 'Could not save the phone');
    return;
  }
  deviceDialog.close();
  toast('Phone saved');
};

function streamOf(id) {
  return state.devices.get(id)?.video?.srcObject || null;
}

const flipBtn = document.getElementById('flip-camera');

function renderProgram() {
  const on = Boolean(state.program);
  progName.textContent = on ? deviceName(state.program) : 'Nothing selected';
  progDot.className = 'dot' + (on ? ' ok' : '');
  flipBtn.disabled = !on;
}

function pushOne(rec) {
  if (rec.win.closed) return;
  try {
    const doc = rec.win.document;
    const video = doc.getElementById('out');
    if (!video) return;
    const stream = state.program ? streamOf(state.program) : null;
    if (video.srcObject !== stream) video.srcObject = stream;
    video.style.objectFit = state.fill ? 'cover' : 'contain';
    if (stream) video.play().catch(() => {});
    doc.getElementById('empty').style.display = stream || state.qrMode === 'full' ? 'none' : 'flex';
    doc.getElementById('tag').textContent = state.program ? deviceName(state.program) : '';
  } catch {
    /* the window is still loading */
  }
}

function pushAll() {
  for (const rec of state.outputs) pushOne(rec);
}

function setProgram(id) {
  state.program = id;
  for (const rec of state.devices.values()) rec.el.classList.toggle('program', rec.id === id);
  renderProgram();
  pushAll();
}

function renderOutputs() {
  outputsEl.innerHTML = '';
  for (const rec of state.outputs) {
    const row = document.createElement('div');
    row.className = 'output-row';
    row.innerHTML = `<span class="out-name"><span class="dot${rec.live ? ' ok' : ''}"></span>Output ${rec.n}</span><button class="small">Show</button>`;
    row.querySelector('button').onclick = () => rec.win.focus();
    outputsEl.append(row);
  }
}

document.getElementById('new-output').onclick = () => {
  const n = state.outputs.reduce((max, o) => Math.max(max, o.n), 0) + 1;
  const win = window.open('/out?n=' + n, 'beam-out-' + n, 'width=1280,height=720');
  if (!win) {
    toast('Allow pop-ups for this page');
    return;
  }
  state.outputs.push({ n, win });
  renderOutputs();
  setTimeout(() => pushOne({ n, win }), 600);
};

document.getElementById('clear-program').onclick = () => setProgram(null);

flipBtn.onclick = async () => {
  if (!state.program) return;
  await post('/api/command', { id: state.program, action: 'flip' });
  toast('Flip sent to ' + deviceName(state.program));
};

const fillBtn = document.getElementById('fill');
fillBtn.onclick = () => {
  state.fill = !state.fill;
  fillBtn.textContent = state.fill ? 'Fit picture' : 'Fill screen';
  pushAll();
};

// ---------- join code on the output ----------

const qrButtons = [...document.querySelectorAll('#qr-mode button')];
const qrCornerEl = document.getElementById('qr-corner');
const qrSizeEl = document.getElementById('qr-size');
const qrCaptionEl = document.getElementById('qr-caption');
const qrUrlToggle = document.getElementById('qr-url-toggle');
const QR_TOASTS = { off: 'QR code off', full: 'QR code full screen' };
const QR_STORAGE_KEY = 'beam-qr-options';

function loadQrOptions() {
  try {
    const saved = JSON.parse(localStorage.getItem(QR_STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return { ...QR_DEFAULTS };
    return {
      corner: pickQrCorner(saved.corner),
      size: pickQrSize(saved.size),
      caption: cleanQrCaption(saved.caption ?? QR_DEFAULTS.caption),
      showUrl: Boolean(saved.showUrl),
    };
  } catch {
    return { ...QR_DEFAULTS };
  }
}

function saveQrOptions() {
  try {
    localStorage.setItem(QR_STORAGE_KEY, JSON.stringify({
      corner: state.qrCorner,
      size: state.qrSize,
      caption: state.qrCaption,
      showUrl: state.qrShowUrl,
    }));
  } catch {
    /* private mode */
  }
}

function fillQrSelect(el, values, labels) {
  el.replaceChildren(...values.map((value) => new Option(labels[value], value)));
}
const savedQr = loadQrOptions();
state.qrCorner = savedQr.corner;
state.qrSize = savedQr.size;
state.qrCaption = savedQr.caption;
state.qrShowUrl = savedQr.showUrl;
fillQrSelect(qrCornerEl, QR_CORNERS, QR_CORNER_OPTION_LABELS);
fillQrSelect(qrSizeEl, QR_SIZES, QR_SIZE_LABELS);
qrCornerEl.value = state.qrCorner;
qrSizeEl.value = state.qrSize;
qrCaptionEl.value = state.qrCaption;
qrUrlToggle.checked = state.qrShowUrl;

function qrMessage() {
  return {
    type: 'qr',
    mode: state.qrMode,
    corner: state.qrCorner,
    size: state.qrSize,
    caption: state.qrCaption,
    showUrl: state.qrShowUrl,
  };
}

function sendQrToOutputs() {
  const message = qrMessage();
  for (const rec of state.outputs) {
    try {
      rec.win.postMessage(message, '*');
    } catch {
      /* window is gone */
    }
  }
}

function setQrMode(mode) {
  state.qrMode = QR_MODES.includes(mode) ? mode : 'off';
  for (const b of qrButtons) b.classList.toggle('on', b.dataset.qr === state.qrMode);
  sendQrToOutputs();
}

function readQrOptions() {
  state.qrCorner = pickQrCorner(qrCornerEl.value);
  state.qrSize = pickQrSize(qrSizeEl.value);
  state.qrCaption = cleanQrCaption(qrCaptionEl.value);
  state.qrShowUrl = Boolean(qrUrlToggle.checked);
  saveQrOptions();
  sendQrToOutputs();
}

for (const b of qrButtons) {
  b.onclick = () => {
    setQrMode(b.dataset.qr);
    toast(state.qrMode === 'corner' ? `QR code in the ${QR_CORNER_LABELS[state.qrCorner]} corner` : QR_TOASTS[state.qrMode]);
  };
}
qrCornerEl.onchange = () => {
  readQrOptions();
  if (state.qrMode === 'corner') toast(`QR corner: ${QR_CORNER_LABELS[state.qrCorner]}`);
};
qrSizeEl.onchange = () => {
  readQrOptions();
  if (state.qrMode === 'corner') toast(`QR size: ${state.qrSize}`);
};
qrCaptionEl.addEventListener('input', readQrOptions);
qrUrlToggle.onchange = readQrOptions;

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data) return;
  const rec = state.outputs.find((o) => o.n === data.n);
  if (!rec) return;
  if (data.type === 'out-ready') {
    pushOne(rec);
    sendQrToOutputs();
  }
  if (data.type === 'out-status') {
    if (data.qrMode) rec.qrMode = data.qrMode;
    if (rec.live !== data.live) {
      rec.live = data.live;
      renderOutputs();
    }
  }
});

setInterval(() => {
  const before = state.outputs.length;
  state.outputs = state.outputs.filter((o) => !o.win.closed);
  if (state.outputs.length !== before) renderOutputs();
}, 1500);


// ---------- NDI ----------
// The server publishes the program feed as an NDI source. A web page cannot send
// NDI itself, so this page draws the program into a canvas and sends the pixels
// to the server, which hands them to the NDI library.

const NDI_W = 1280;
const NDI_H = 720;
const NDI_FPS = 25;

let ndiWs = null;
let ndiTimer = 0; // fallback when a Worker cannot start
let ndiWorker = null;
let ndiWorkerUrl = '';
let ndiCanvas = null;
let ndiCtx = null;
let ndiOn = false;
let ndiBusy = false;
let qrImage = null;

// A worker timer keeps the NDI pictures flowing when the dashboard tab is
// hidden or the window is minimized. Page timers slow down there, and the
// server stops NDI if no picture arrives for 5 seconds.
function startNdiTicker() {
  stopNdiTicker();
  const interval = Math.round(1000 / NDI_FPS);
  try {
    const code = `let timer = 0;
onmessage = (event) => {
  clearInterval(timer);
  timer = 0;
  if (event.data === 'start') timer = setInterval(() => postMessage(0), ${interval});
};`;
    ndiWorkerUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    ndiWorker = new Worker(ndiWorkerUrl);
    ndiWorker.onmessage = () => pumpNdiFrame();
    ndiWorker.postMessage('start');
  } catch {
    ndiTimer = setInterval(pumpNdiFrame, interval);
  }
}

function stopNdiTicker() {
  if (ndiWorker) {
    try { ndiWorker.terminate(); } catch { /* already stopped */ }
    ndiWorker = null;
  }
  if (ndiWorkerUrl) {
    URL.revokeObjectURL(ndiWorkerUrl);
    ndiWorkerUrl = '';
  }
  clearInterval(ndiTimer);
  ndiTimer = 0;
}

function startNdiPump() {
  if (ndiWs) return;
  ndiCanvas = document.createElement('canvas');
  ndiCanvas.width = NDI_W;
  ndiCanvas.height = NDI_H;
  ndiCtx = ndiCanvas.getContext('2d', { willReadFrequently: true });

  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  ndiWs = new WebSocket(`${scheme}://${location.host}/ndi`);
  ndiWs.binaryType = 'arraybuffer';
  ndiWs.onopen = () => {
    ndiWs.send(JSON.stringify({ type: 'format', fps: NDI_FPS }));
  };
  ndiWs.onclose = () => {
    stopNdiPump();
    ndiOn = false;
    renderNdi();
  };
  startNdiTicker();
}

function drawNdiQrFull() {
  const size = Math.round(NDI_H * 0.74);
  const x = (NDI_W - size) / 2;
  const y = Math.round(NDI_H * 0.05);
  ndiCtx.drawImage(qrImage, x, y, size, size);
  ndiCtx.fillStyle = '#fff';
  ndiCtx.font = '600 34px -apple-system, BlinkMacSystemFont, sans-serif';
  ndiCtx.textAlign = 'center';
  ndiCtx.textBaseline = 'alphabetic';
  ndiCtx.fillText('Scan to join the light show', NDI_W / 2, y + size + 46);
}

function drawNdiFittedText(text, cx, cy, maxWidth, weight, fontPx, family, color) {
  let px = fontPx;
  ndiCtx.font = `${weight} ${px}px ${family}`;
  while (px > 8 && ndiCtx.measureText(text).width > maxWidth) {
    px -= 1;
    ndiCtx.font = `${weight} ${px}px ${family}`;
  }
  let shown = text;
  if (ndiCtx.measureText(shown).width > maxWidth) {
    while (shown.length > 1 && ndiCtx.measureText(shown + '...').width > maxWidth) shown = shown.slice(0, -1);
    shown += '...';
  }
  ndiCtx.fillStyle = color;
  ndiCtx.textAlign = 'center';
  ndiCtx.textBaseline = 'middle';
  ndiCtx.fillText(shown, cx, cy);
  ndiCtx.textBaseline = 'alphabetic';
}

function drawNdiQrCorner() {
  const preset = QR_CORNER_NDI[state.qrSize] || QR_CORNER_NDI.medium;
  const size = Math.round(NDI_H * preset.size);
  const pad = Math.round(NDI_H * preset.pad);
  const margin = Math.round(NDI_H * 0.045);
  const gap = Math.round(NDI_H * 0.008);
  const corner = pickQrCorner(state.qrCorner);
  const caption = cleanQrCaption(state.qrCaption);
  const urlText = state.qrShowUrl ? String(state.info?.setupUrl || '').replace(/^https?:\/\//, '') : '';
  const capFont = Math.round(NDI_H * preset.caption);
  const urlFont = Math.round(NDI_H * preset.url);
  const capH = caption ? Math.round(capFont * 1.2) : 0;
  const urlH = urlText ? Math.round(urlFont * 1.2) : 0;
  const textH = (caption ? gap + capH : 0) + (urlText ? gap + urlH : 0);
  const w = size + pad * 2;
  const h = size + pad * 2 + textH;
  let x = NDI_W - margin - w;
  let y = NDI_H - margin - h;
  if (corner === 'bl') {
    x = margin;
    y = NDI_H - margin - h;
  } else if (corner === 'tr') {
    x = NDI_W - margin - w;
    y = margin;
  } else if (corner === 'tl') {
    x = margin;
    y = margin;
  }

  ndiCtx.save();
  ndiCtx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ndiCtx.shadowBlur = 22;
  ndiCtx.shadowOffsetY = 4;
  ndiCtx.fillStyle = '#fff';
  ndiCtx.beginPath();
  ndiCtx.roundRect(x, y, w, h, Math.round(NDI_H * preset.radius));
  ndiCtx.fill();
  ndiCtx.restore();

  ndiCtx.drawImage(qrImage, x + pad, y + pad, size, size);
  let textTop = y + pad + size;
  if (caption) {
    textTop += gap;
    drawNdiFittedText(caption, x + w / 2, textTop + capH / 2, size, 600, capFont, '-apple-system, BlinkMacSystemFont, sans-serif', '#14181d');
    textTop += capH;
  }
  if (urlText) {
    textTop += gap;
    drawNdiFittedText(urlText, x + w / 2, textTop + urlH / 2, size, 500, urlFont, 'Menlo, monospace', '#4b5763');
  }
}

function pumpNdiFrame() {
  if (!ndiWs || ndiWs.readyState !== WebSocket.OPEN || ndiBusy) return;
  const rec = state.program ? state.devices.get(state.program) : null;
  const video = rec?.video;
  const qrReady = Boolean(qrImage && qrImage.complete && qrImage.naturalWidth);

  ndiCtx.fillStyle = '#000';
  ndiCtx.fillRect(0, 0, NDI_W, NDI_H);

  if (state.qrMode === 'full' && qrReady) {
    drawNdiQrFull();
  } else {
    if (video && video.videoWidth) {
      // Fill crops the sides; fit keeps the whole picture with black bars.
      const scale = (state.fill ? Math.max : Math.min)(NDI_W / video.videoWidth, NDI_H / video.videoHeight);
      const w = video.videoWidth * scale;
      const h = video.videoHeight * scale;
      ndiCtx.drawImage(video, (NDI_W - w) / 2, (NDI_H - h) / 2, w, h);
    }
    if (state.qrMode === 'corner' && qrReady) drawNdiQrCorner();
  }

  // Send a JPEG, not raw pixels: about 60 KB a frame instead of 3.7 MB.
  ndiBusy = true;
  ndiCanvas.toBlob(
    (blob) => {
      ndiBusy = false;
      if (!blob || !ndiWs || ndiWs.readyState !== WebSocket.OPEN) return;
      blob.arrayBuffer().then((buf) => {
        if (ndiWs && ndiWs.readyState === WebSocket.OPEN) ndiWs.send(buf);
      });
    },
    'image/jpeg',
    0.85,
  );
}

function stopNdiPump() {
  stopNdiTicker();
  if (ndiWs) {
    try {
      ndiWs.close();
    } catch {
      /* already closed */
    }
    ndiWs = null;
  }
}

function renderNdi(status) {
  if (status) state.ndi = status;
  const s = state.ndi || {};
  const dot = document.getElementById('ndi-dot');
  const label = document.getElementById('ndi-state');
  const btn = document.getElementById('ndi-toggle');

  if (s.on) {
    dot.className = 'dot ok';
    label.textContent = `NDI ${s.width}x${s.height} · ${(s.rate || 0).toFixed(1)} MB/s`;
    btn.textContent = 'Stop';
  } else {
    dot.className = 'dot';
    label.textContent = s.available === false ? 'NDI not available' : 'NDI off';
    btn.textContent = 'Start';
  }
}

document.getElementById('ndi-toggle').onclick = async () => {
  if (ndiOn) {
    stopNdiPump();
    ndiOn = false;
    await post('/api/ndi/stop', {});
    renderNdi();
    return;
  }
  const out = await post('/api/ndi/start', {});
  if (!out.ok) {
    toast(out.error || 'NDI failed to start');
    return;
  }
  ndiOn = true;
  startNdiPump();
  toast('NDI source: ' + out.name);
  renderNdi();
};

setInterval(async () => {
  if (appEl.hidden) return;
  try {
    const status = await (await fetch('/api/ndi')).json();
    renderNdi(status);
    // After a reload the server may still have the source on. Feed it again,
    // otherwise it would stop itself after a few seconds without pictures.
    if (status.on && !ndiOn) {
      ndiOn = true;
      startNdiPump();
    } else if (!status.on && ndiOn) {
      ndiOn = false;
      stopNdiPump();
    }
  } catch {
    /* server is restarting */
  }
}, 2000);

// ---------- show check ----------
// One place to check the laptop, permissions, phones, video, output, QR and
// NDI before the show. Every row ends with Pass or Fail and a next step.

const showCheckBtn = document.getElementById('show-check');
const checkDialog = document.getElementById('check-dialog');
const checkListEl = document.getElementById('check-list');
const checkSummaryEl = document.getElementById('check-summary');
const runCheckBtn = document.getElementById('run-check');
const closeCheckBtn = document.getElementById('close-check');

let checkRun = 0;

const checkPass = (detail, next = 'No action needed.') => ({ status: 'pass', detail, next });
const checkFail = (detail, next, action = '') => ({ status: 'fail', detail, next, action });
const phoneCount = (n) => `${n} phone${n === 1 ? '' : 's'}`;
const onlinePhones = () => [...state.devices.values()].filter((rec) => rec.meta.online);

async function fetchJson(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function checkLaptopConnection() {
  const started = performance.now();
  try {
    const info = await fetchJson('/api/info');
    if (!info?.setupUrl) throw new Error('bad reply');
    state.info = info;
    const ms = Math.round(performance.now() - started);
    if (document.getElementById('conn').textContent !== 'live') {
      return checkFail(
        'The server answers, but the live link from the dashboard is not open.',
        'Press Check again in a few seconds. If it still fails, reopen Lifepoint Beam.',
      );
    }
    if (!info.lanIp || ['127.0.0.1', '::1', 'localhost'].includes(info.lanIp)) {
      return checkFail(
        'The laptop has no Wi-Fi network address, so phones cannot join it.',
        'Connect the laptop to the same Wi-Fi as the phones. On a Mac, allow Local Network when asked, then press Check again.',
      );
    }
    return checkPass(`Dashboard is connected to the laptop server at ${info.lanIp}:${info.httpPort} (${ms} ms).`);
  } catch {
    return checkFail(
      'The dashboard cannot reach the local server.',
      'Close and open Lifepoint Beam, then press Check again.',
    );
  }
}

async function checkLocalNetwork() {
  const native = window.beamNative;
  if (!native?.checkLocalNetwork) {
    return checkPass('Web browser mode: the browser handles Local Network access.');
  }
  let result = null;
  try {
    result = await native.checkLocalNetwork();
  } catch {
    result = null;
  }
  if (!result) {
    return checkFail(
      'The Local Network check did not answer.',
      'Open System Settings > Privacy & Security > Local Network, turn on Lifepoint Beam, then reopen the app.',
      'open-local-network',
    );
  }
  if (result.applicable === false) {
    return checkPass(result.detail || 'This computer does not ask for Local Network permission.');
  }
  if (result.granted) return checkPass('macOS allows Lifepoint Beam to use the local network.');
  if (result.reason === 'no-network') {
    return checkFail(
      'The laptop is not connected to a Wi-Fi network.',
      'Connect the laptop to the same Wi-Fi as the phones, then press Check again.',
    );
  }
  if (result.reason === 'unknown') {
    return checkFail(
      'The Local Network check could not get an answer from the network.',
      'Open System Settings > Privacy & Security > Local Network, turn on Lifepoint Beam, then reopen the app.',
      'open-local-network',
    );
  }
  return checkFail(
    'macOS is blocking Local Network access for Lifepoint Beam.',
    'Press Allow if macOS asks. Otherwise open System Settings > Privacy & Security > Local Network, turn on Lifepoint Beam, then reopen the app.',
    'open-local-network',
  );
}

function checkPhoneCameraLight() {
  const online = onlinePhones();
  if (!online.length) {
    return checkFail('No phone is connected.', 'Press Add phones, then scan the code with a phone. Keep the show page open and unlocked.');
  }
  if (state.mode === 'screen') {
    return checkFail(
      'Phones are set to Screen only, so the camera light is off.',
      'Under Lighting, choose Auto, then press Check again.',
    );
  }
  const reported = online.filter((rec) => rec.meta.caps);
  if (!reported.length) {
    return checkFail('The connected phone has not reported its camera light yet.', 'Wait a few seconds, then press Check again.');
  }
  const usable = reported.filter((rec) => !rec.meta.caps.hidden && rec.meta.caps.torch === 'yes');
  if (!usable.length) {
    if (reported.every((rec) => rec.meta.caps.hidden)) {
      return checkFail('The connected phone is locked or in another app.', 'Keep the phone show page open and unlocked, then press Check again.');
    }
    if (reported.some((rec) => !rec.meta.caps.hidden && rec.meta.caps.torch === 'unknown')) {
      return checkFail(
        'The phone has not confirmed that its camera light works.',
        'On the phone, close other camera apps and reload the show page. Allow the camera, then press Check again.',
      );
    }
    return checkFail(
      'The connected phones use the screen light, not the camera light.',
      'Use a phone with a camera light, or keep Screen only mode. On the phone, close other camera apps and reload the page.',
    );
  }
  const other = reported.length - usable.length;
  return checkPass(
    `${phoneCount(usable.length)} report${usable.length === 1 ? 's' : ''} a working camera light` +
      (other ? `; ${phoneCount(other)} ${other === 1 ? 'is' : 'are'} locked or use the screen light.` : '.'),
    other ? 'Keep those phones open and unlocked, or use Screen only.' : 'No action needed.',
  );
}

function checkClockSync() {
  const online = onlinePhones();
  if (!online.length) {
    return checkFail('No phone is connected, so there is no clock to check.', 'Press Add phones and scan the code with a phone.');
  }
  const bad = [];
  let worst = 0;
  for (const rec of online) {
    const m = rec.meta;
    if (!m.caps?.synced) {
      bad.push(`${displayName(m)} has not synced yet`);
      continue;
    }
    const error = (m.caps.rtt || 0) / 2;
    worst = Math.max(worst, error);
    if (error > 40) bad.push(`${displayName(m)} has a clock error of ±${Math.round(error)} ms`);
  }
  if (bad.length) {
    return checkFail(
      `${bad.join('; ')}.`,
      'Keep phones awake. Move phones with a high error closer to the router, wait 10 seconds, then press Check again.',
    );
  }
  return checkPass(
    online.length === 1
      ? `${displayName(online[0].meta)} is clock synced (error ±${Math.round(worst)} ms).`
      : `All ${phoneCount(online.length)} are clock synced (worst error ±${Math.round(worst)} ms).`,
  );
}

function checkVideo() {
  if (state.video !== 'on') {
    return checkFail(
      'Phones are in Light only mode, so no video is sent.',
      'Press Light + video under Phones if you want video. Skip this check for a light-only show.',
    );
  }
  const online = onlinePhones();
  if (!online.length) {
    return checkFail('No phone is connected, so no video can arrive.', 'Press Add phones, scan the code with a phone, and allow the camera.');
  }
  const live = online.filter((rec) => rec.pc?.connectionState === 'connected' && rec.video?.videoWidth > 0);
  if (!live.length) {
    return checkFail(
      `No live video has arrived from ${phoneCount(online.length)}.`,
      'Keep phones awake. On a Mac, fix Local Network above first. Then press Check again.',
    );
  }
  const names = live.slice(0, 3).map((rec) => displayName(rec.meta)).join(', ') + (live.length > 3 ? ` +${live.length - 3} more` : '');
  const missing = online.length - live.length;
  return checkPass(
    `${live.length} of ${phoneCount(online.length)} send${live.length === 1 ? 's' : ''} live video (${names}).`,
    missing ? 'Keep the other phones awake, or use Light only if the Wi-Fi is slow.' : 'No action needed.',
  );
}

function outputIsLive(rec) {
  if (rec.live) return true;
  try {
    const video = rec.win.document.getElementById('out');
    return Boolean(video && video.videoWidth > 0);
  } catch {
    return false;
  }
}

function outputQrShown(rec) {
  if (state.qrMode !== 'corner' && state.qrMode !== 'full') return false;
  try {
    const doc = rec.win.document;
    const qr = doc.getElementById('qr');
    if (!qr || qr.hidden) return false;
    const corner = qr.classList.contains('corner');
    if (state.qrMode === 'corner' && !corner) return false;
    if (state.qrMode === 'full' && corner) return false;
    const img = doc.getElementById('qr-img');
    return Boolean(img && img.complete && img.naturalWidth > 0);
  } catch {
    return false;
  }
}

function checkOutput() {
  const open = state.outputs.filter((rec) => !rec.win.closed);
  if (!open.length) {
    return checkFail(
      'No output window is open.',
      'Click a phone tile, press Open output window, then click the window for full screen.',
    );
  }
  const live = open.filter(outputIsLive);
  if (live.length === open.length) {
    const from = state.program ? ` from ${deviceName(state.program)}` : '';
    const names = live.map((rec) => `Output ${rec.n}`).join(', ');
    return checkPass(`${names} ${live.length === 1 ? 'is' : 'are'} showing live video${from}.`);
  }
  if (state.qrMode === 'full' && open.every(outputQrShown)) {
    return checkPass('Every open output window is showing the full-screen join QR.', 'Switch Join QR to Corner or Off to show the feed.');
  }
  if (live.length) {
    const dark = open.filter((rec) => !outputIsLive(rec));
    const names = dark.map((rec) => `Output ${rec.n}`).join(', ');
    return checkFail(
      `${names} ${dark.length === 1 ? 'is' : 'are'} open, but ${dark.length === 1 ? 'it has' : 'they have'} no live picture.`,
      'Press Show on each output row and check that the phone is awake. Close extra output windows, then press Check again.',
    );
  }
  if (state.qrMode === 'full' && qrImage?.complete && qrImage.naturalWidth > 0) {
    return checkFail(
      'The output window is open, but the full-screen join QR is not showing yet.',
      'Wait a second, then press Check again. If it still fails, reopen the output window.',
    );
  }
  if (!state.program) {
    return checkFail('An output window is open, but no phone is selected for it.', 'Click a phone tile to put it on the output, then press Check again.');
  }
  if (state.video !== 'on') {
    return checkFail(
      'An output window is open, but phones are in Light only mode so there is no feed.',
      'Press Light + video under Phones, or choose Full screen under Join QR to show the join code.',
    );
  }
  return checkFail(
    'The output window has not shown live video yet.',
    'Keep the phone awake. Press Show on the output row, wait a few seconds, then press Check again.',
  );
}

async function checkJoinQr() {
  if (state.qrMode === 'off') {
    return checkFail(
      'Join QR on output is off.',
      'Under Output, choose Corner or Full screen in Join QR on output, then press Check again.',
    );
  }
  if (!qrImage?.complete || !qrImage.naturalWidth) {
    return checkFail('The join QR image is not ready.', 'Press Check again. If it still fails, reopen Lifepoint Beam.');
  }
  const open = state.outputs.filter((rec) => !rec.win.closed);
  const withQr = open.filter(outputQrShown);
  let ndiUp = false;
  if (ndiOn) {
    try {
      const status = await fetchJson('/api/ndi');
      ndiUp = Boolean(status?.on && ndiOn);
    } catch {
      ndiUp = false;
    }
  }
  if (!withQr.length && !ndiUp) {
    if (open.length) {
      return checkFail(
        'Join QR is on, but the open output window does not show it yet.',
        'Open or focus the output window, wait a second, then press Check again. For NDI, press Start next to NDI.',
      );
    }
    return checkFail(
      'Join QR is on, but no output window or NDI feed can show it.',
      'Press Open output window or start NDI, then press Check again.',
    );
  }
  const places = [];
  if (withQr.length) places.push(`${withQr.length} output window${withQr.length === 1 ? '' : 's'}`);
  if (ndiUp) places.push('NDI');
  const where = state.qrMode === 'full'
    ? 'full screen'
    : `in the ${QR_CORNER_LABELS[state.qrCorner] || 'bottom right'} corner (${state.qrSize})`;
  return checkPass(`Join QR is ${where} on ${places.join(' and ')}.`);
}

async function checkNdi() {
  let first;
  try {
    first = await fetchJson('/api/ndi');
  } catch {
    return checkFail('The dashboard cannot read NDI status.', 'Press Check again. If it still fails, reopen Lifepoint Beam.');
  }
  if (first.available === false) {
    return checkFail('NDI is not available on this computer.', 'Use an output window instead. Skip this check if you do not use NDI.');
  }
  if (!first.on) {
    return checkFail(
      'NDI is off.',
      'Press Start next to NDI. Skip this check if you do not use NDI.',
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 700));
  let second;
  try {
    second = await fetchJson('/api/ndi');
  } catch {
    return checkFail('NDI stopped answering while checking.', 'Keep the Lifepoint Beam window open and press Check again.');
  }
  if (!second?.on) {
    return checkFail('NDI stopped while checking.', 'Keep the Lifepoint Beam window open, press Start next to NDI again, then press Check again.');
  }
  const gained = (second.frames || 0) - (first.frames || 0);
  if (gained < 1) {
    return checkFail('NDI is on, but no pictures are arriving.', 'Keep the Lifepoint Beam window open, then press Check again. If it still fails, stop and start NDI.');
  }
  if (!second.width || !second.height) {
    return checkFail('NDI is on, but the picture size is not ready yet.', 'Wait a few seconds, then press Check again.');
  }
  return checkPass(`NDI is on as "${second.name || 'Lifepoint Beam'}" (${second.width}x${second.height}, ${gained} new frame${gained === 1 ? '' : 's'} in 0.7 s).`);
}

const SHOW_CHECKS = [
  { id: 'laptop', title: 'Laptop connection', run: checkLaptopConnection },
  { id: 'local-network', title: 'Local Network permission', run: checkLocalNetwork },
  { id: 'camera-light', title: 'Phone camera light', run: checkPhoneCameraLight },
  { id: 'clock', title: 'Clock sync', run: checkClockSync },
  { id: 'video', title: 'Video', run: checkVideo },
  { id: 'output', title: 'Output', run: checkOutput },
  { id: 'qr', title: 'Join QR', run: checkJoinQr },
  { id: 'ndi', title: 'NDI', run: checkNdi },
];

function renderCheckRows() {
  checkListEl.replaceChildren();
  for (const { id, title } of SHOW_CHECKS) {
    const row = document.createElement('div');
    row.className = 'check-row';
    row.dataset.check = id;
    row.dataset.status = 'running';
    row.innerHTML = '<span class="check-badge">Checking</span><div class="check-main"><div class="check-title"></div><div class="check-detail">Checking...</div><div class="check-next" hidden></div><div class="check-action" hidden></div></div>';
    row.querySelector('.check-title').textContent = title;
    checkListEl.append(row);
  }
}

function updateCheckRow(id, result) {
  const row = checkListEl.querySelector(`.check-row[data-check="${id}"]`);
  if (!row) return;
  row.dataset.status = result.status;
  row.querySelector('.check-badge').textContent = result.status === 'pass' ? 'Pass' : 'Fail';
  row.querySelector('.check-detail').textContent = result.detail;
  const nextEl = row.querySelector('.check-next');
  nextEl.hidden = false;
  const label = document.createElement('b');
  label.textContent = 'Next step: ';
  nextEl.replaceChildren(label, document.createTextNode(result.next));
  const actionEl = row.querySelector('.check-action');
  actionEl.replaceChildren();
  actionEl.hidden = true;
  if (result.action === 'open-local-network' && window.beamNative?.openLocalNetworkSettings) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'small';
    btn.textContent = 'Open Local Network settings';
    btn.onclick = async () => {
      const opened = await window.beamNative.openLocalNetworkSettings();
      if (opened === false) toast('Open System Settings > Privacy & Security > Local Network.');
    };
    actionEl.append(btn);
    actionEl.hidden = false;
  }
}

async function runShowCheck() {
  const run = ++checkRun;
  runCheckBtn.disabled = true;
  renderCheckRows();
  checkSummaryEl.className = 'check-summary';
  checkSummaryEl.textContent = `Checking 0 of ${SHOW_CHECKS.length}...`;
  let passed = 0;
  for (let i = 0; i < SHOW_CHECKS.length; i += 1) {
    const { id, run: check } = SHOW_CHECKS[i];
    let result;
    try {
      result = await check();
    } catch {
      result = checkFail('This check stopped with an error.', 'Press Check again. If it still fails, reopen Lifepoint Beam.');
    }
    if (run !== checkRun) return;
    if (result.status === 'pass') passed += 1;
    updateCheckRow(id, result);
    checkSummaryEl.textContent = `Checking ${i + 1} of ${SHOW_CHECKS.length}...`;
  }
  if (run !== checkRun) return;
  const failed = SHOW_CHECKS.length - passed;
  checkSummaryEl.className = 'check-summary ' + (failed ? 'bad' : 'ok');
  checkSummaryEl.textContent = failed
    ? `${passed} of ${SHOW_CHECKS.length} checks passed. ${failed} need${failed === 1 ? 's' : ''} attention. Read the next step for each failed check.`
    : `All ${SHOW_CHECKS.length} checks passed. The show is ready.`;
  runCheckBtn.disabled = false;
}

showCheckBtn.onclick = () => {
  checkDialog.showModal();
  runShowCheck();
};
closeCheckBtn.onclick = () => checkDialog.close();
runCheckBtn.onclick = () => runShowCheck();
checkDialog.addEventListener('close', () => {
  checkRun += 1;
  runCheckBtn.disabled = false;
});

// ---------- add phones ----------

const dialog = document.getElementById('join-dialog');
document.getElementById('open-join').onclick = () => dialog.showModal();
document.getElementById('close-join').onclick = () => dialog.close();

// Public-domain HTTPS skips the certificate setup page, so the steps change.
function setJoinSteps(info) {
  const list = document.getElementById('join-steps');
  if (!list) return;
  const steps = info?.publicDomain
    ? [
        'Scan the code. The show opens with no setup.',
        'Allow the camera when the phone asks.',
        'Keep the phone on the same Wi-Fi as the laptop and keep the page open.',
      ]
    : [
        'Scan the code. The page installs the certificate and opens the show.',
        'On iPhone, turn the certificate on in <b>Settings &rarr; General &rarr; About &rarr; Certificate Trust Settings</b>.',
        'Allow the camera. The page starts by itself. Keep it open and unlocked.',
      ];
  list.innerHTML = steps.map((text) => `<li>${text}</li>`).join('');
}

// ---------- settings ----------

const settingsDialog = document.getElementById('settings-dialog');
const settingsStatusEl = document.getElementById('settings-status');
const domainForm = document.getElementById('domain-form');
const domainCurrent = document.getElementById('domain-current');
const domainNameInput = document.getElementById('domain-name');
const domainCertInput = document.getElementById('domain-cert');
const domainKeyInput = document.getElementById('domain-key');
const domainHelp = document.getElementById('domain-help');
const domainStatus = document.getElementById('domain-status');
const saveDomainBtn = document.getElementById('save-domain');
const useLocalBtn = document.getElementById('use-local-domain');
let domainInfo = null;

function setDomainStatus(text, kind = '') {
  domainStatus.textContent = text;
  domainStatus.className = 'status' + (kind ? ' ' + kind : '');
  domainStatus.hidden = !text;
}

function setDomainFormEnabled(enabled) {
  domainNameInput.disabled = !enabled;
  domainCertInput.disabled = !enabled;
  domainKeyInput.disabled = !enabled;
  saveDomainBtn.disabled = !enabled;
  useLocalBtn.disabled = !enabled;
}

function renderDomainInfo(info) {
  domainInfo = info;
  const managed = Boolean(info.managedByEnv);
  const local = Boolean(info.local);
  const canEdit = local && !managed;
  const isPublic = info.mode === 'public';
  if (managed) {
    domainCurrent.textContent = 'This domain is set by BEAM_PUBLIC_DOMAIN. Remove that setting to change it here.';
  } else if (isPublic) {
    domainCurrent.textContent = `Public domain: ${info.domain}. Phones join at ${info.joinUrl}.`;
  } else if (local) {
    domainCurrent.textContent = 'Using the local certificate. Phones install the app certificate once.';
  } else {
    domainCurrent.textContent = 'Change domain settings on the laptop.';
  }
  domainNameInput.value = isPublic ? info.domain : '';
  domainCertInput.value = '';
  domainKeyInput.value = '';
  useLocalBtn.hidden = !isPublic || !canEdit;
  setDomainFormEnabled(canEdit);
  if (managed) {
    domainHelp.textContent = window.beamNative?.restartServer
      ? 'The environment variable wins over the saved domain. Remove BEAM_PUBLIC_DOMAIN and open the app again to use this page.'
      : 'The environment variable wins over the saved domain. Remove BEAM_PUBLIC_DOMAIN and restart the server to use this page.';
  } else if (!local) {
    domainHelp.textContent = 'Open the dashboard on the laptop to change the domain.';
  } else {
    const keep = isPublic
      ? ' Leave a file empty to keep the current certificate files.'
      : ' Choose the certificate chain file and the private key file.';
    const restart = window.beamNative?.restartServer
      ? ' The app restarts the server after you save.'
      : ' Restart the server after you save.';
    domainHelp.textContent =
      'Point your domain at this laptop with a DNS A record. Use a public certificate from a service such as Let\'s Encrypt. Put the full public certificate chain in the certificate file.' +
      keep +
      ' Local mode needs the certificate setup on each phone.' +
      restart;
  }
  setDomainStatus('');
}

async function openSettingsDialog() {
  settingsDialog.showModal();
  clearTimeout(settingsStatusEl._t);
  settingsStatusEl.hidden = true;
  settingsStatusEl.textContent = '';
  domainCurrent.textContent = 'Loading...';
  domainHelp.textContent = '';
  setDomainFormEnabled(false);
  setDomainStatus('');
  try {
    const r = await fetch('/api/domain', { cache: 'no-store' });
    const info = await r.json();
    if (r.status === 401) {
      settingsDialog.close();
      showLock();
      return;
    }
    if (!r.ok) throw new Error(info.error || 'Could not read the domain settings.');
    renderDomainInfo(info);
  } catch (err) {
    domainCurrent.textContent = 'Could not read the domain settings.';
    setDomainStatus(err.message || 'Could not read the domain settings.', 'bad');
  }
}

async function applyDomainChange(result) {
  if (!settingsDialog.open) return;
  if (!result?.ok) {
    setDomainStatus(result?.error || 'Could not save the domain settings.', 'bad');
    setDomainFormEnabled(Boolean(domainInfo?.local && !domainInfo?.managedByEnv));
    return;
  }
  setDomainFormEnabled(false);
  const native = window.beamNative;
  if (native?.restartServer) {
    setDomainStatus('Saved. Restarting the server...', 'ok');
    let restarted = null;
    try {
      restarted = await native.restartServer();
    } catch {
      restarted = null;
    }
    if (restarted?.ok) return;
    setDomainStatus(
      restarted?.external
        ? 'Saved. Restart the server to use the new domain.'
        : 'Saved, but the server did not restart. Close and open the app again.',
      'warn',
    );
    setDomainFormEnabled(true);
    return;
  }
  setDomainStatus('Saved. Restart the server to use the new domain.', 'warn');
  setDomainFormEnabled(true);
}

document.getElementById('settings-button').onclick = openSettingsDialog;
document.getElementById('close-settings').onclick = () => settingsDialog.close();

domainForm.onsubmit = async (event) => {
  event.preventDefault();
  if (!domainInfo || !domainInfo.local || domainInfo.managedByEnv) return;
  const domain = domainNameInput.value.trim();
  if (!domain) {
    setDomainStatus('Enter a domain name, for example show.example.com.', 'bad');
    domainNameInput.focus();
    return;
  }
  setDomainFormEnabled(false);
  setDomainStatus('Checking the domain and certificate...');
  let cert = '';
  let key = '';
  try {
    const certFile = domainCertInput.files?.[0];
    const keyFile = domainKeyInput.files?.[0];
    if (certFile) cert = await certFile.text();
    if (keyFile) key = await keyFile.text();
  } catch {
    setDomainStatus('Could not read the selected file.', 'bad');
    setDomainFormEnabled(true);
    return;
  }
  const keepCurrent = domainInfo.mode === 'public';
  if (!cert && (!keepCurrent || !domainInfo.certPresent)) {
    setDomainStatus('Choose the certificate chain file.', 'bad');
    setDomainFormEnabled(true);
    return;
  }
  if (!key && (!keepCurrent || !domainInfo.keyPresent)) {
    setDomainStatus('Choose the private key file.', 'bad');
    setDomainFormEnabled(true);
    return;
  }
  let out;
  try {
    out = await post('/api/domain', { mode: 'public', domain, cert, key });
  } catch {
    out = { ok: false, error: 'Could not reach the server.' };
  }
  await applyDomainChange(out);
};

useLocalBtn.onclick = async () => {
  if (!domainInfo || !domainInfo.local || domainInfo.managedByEnv) return;
  setDomainFormEnabled(false);
  setDomainStatus('Switching to the local certificate...');
  let out;
  try {
    out = await post('/api/domain', { mode: 'local' });
  } catch {
    out = { ok: false, error: 'Could not reach the server.' };
  }
  await applyDomainChange(out);
};

// ---------- updates ----------

(function setupUpdates() {
  const section = document.getElementById('updates-section');
  const statusEl = document.getElementById('update-status');
  const button = document.getElementById('update-button');
  const row = document.getElementById('update-row');
  if (!section || !statusEl || !button || !row) return;
  const updater = window.beamNative?.updater;
  if (!updater) {
    statusEl.textContent = 'Open the Lifepoint Beam app to check for updates.';
    row.hidden = true;
    return;
  }
  let versionText = 'Version —';
  let lastStatus = null;
  let statusFromEvent = false;
  const label = (s) => {
    switch (s?.state) {
      case 'checking': return 'Checking for updates…';
      case 'downloading': return 'Downloading update' + (s.percent != null ? ' ' + s.percent + '%' : '…');
      case 'ready': return 'Update ' + s.version + ' ready';
      case 'current': return 'Up to date';
      case 'dev': return 'Updates only work in the installed app';
      case 'error': return 'Update check failed';
      default: return '';
    }
  };
  const render = () => {
    const suffix = label(lastStatus);
    statusEl.textContent = versionText + (suffix ? ' — ' + suffix : '');
    const checking = lastStatus?.state === 'checking';
    button.textContent = lastStatus?.state === 'ready' ? 'Restart to update' : 'Check for updates';
    button.disabled = checking;
  };
  const applyStatus = (status, announce = false) => {
    if (!status) return;
    lastStatus = status;
    render();
    if (announce && status.state === 'ready') toast('Update ready — restart to install');
  };
  const showError = () => {
    lastStatus = { state: 'error' };
    render();
  };
  updater.onStatus((status) => {
    statusFromEvent = true;
    applyStatus(status, true);
  });
  Promise.resolve()
    .then(() => updater.status())
    .then((status) => { if (!statusFromEvent) applyStatus(status); })
    .catch(() => {});
  Promise.resolve()
    .then(() => updater.version())
    .then((value) => { versionText = 'Version ' + (value || '—'); })
    .catch(() => { versionText = 'Version unknown'; })
    .finally(render);
  button.onclick = async () => {
    if (lastStatus?.state === 'ready') {
      try {
        const result = await updater.install();
        if (result && result.ok === false) showError();
      } catch {
        showError();
      }
      return;
    }
    if (lastStatus?.state === 'checking') return;
    lastStatus = { state: 'checking' };
    render();
    try {
      const result = await updater.check();
      if (result && result.ok === false) showError();
    } catch {
      showError();
    }
  };
})();

// ---------- host lock ----------

const lockDialog = document.getElementById('lock-dialog');
const lockDialogTitle = document.getElementById('lock-dialog-title');
const lockDialogText = document.getElementById('lock-dialog-text');
const setPinForm = document.getElementById('set-pin-form');
const setPinInput = document.getElementById('set-pin');
const removePinBtn = document.getElementById('remove-pin');

function updateLockButton() {
  hostLockBtn.textContent = state.locked ? 'Locked' : 'Lock';
  hostLockBtn.title = state.locked ? 'Host PIN is on' : 'Set a host PIN';
}

lockForm.onsubmit = async (event) => {
  event.preventDefault();
  const pin = lockPin.value.trim();
  if (!pin) return;
  const out = await post('/api/unlock', { pin });
  if (!out.ok) {
    lockError.textContent = out.error || 'Wrong PIN';
    lockError.hidden = false;
    lockPin.select();
    return;
  }
  lockPin.value = '';
  lockError.hidden = true;
  lockEl.hidden = true;
  await startDashboard();
};

hostLockBtn.onclick = async () => {
  const info = await (await fetch('/api/info', { cache: 'no-store' })).json();
  state.locked = Boolean(info.locked);
  updateLockButton();
  if (state.locked) {
    lockDialogTitle.textContent = 'Host PIN is on';
    lockDialogText.textContent = 'Other devices must enter the PIN to open the dashboard.';
    setPinForm.hidden = true;
    removePinBtn.hidden = false;
  } else {
    lockDialogTitle.textContent = 'Lock the dashboard';
    lockDialogText.textContent = 'Set a PIN of 4 to 8 digits. Other devices must enter it to open the dashboard.';
    setPinForm.hidden = false;
    removePinBtn.hidden = true;
    setPinInput.value = '';
  }
  lockDialog.showModal();
  if (!state.locked) setPinInput.focus();
};

document.getElementById('close-lock-dialog').onclick = () => lockDialog.close();

setPinForm.onsubmit = async (event) => {
  event.preventDefault();
  const pin = setPinInput.value.trim();
  if (!/^\d{4,8}$/.test(pin)) {
    toast('Use 4 to 8 digits for the PIN');
    return;
  }
  const out = await post('/api/lock', { pin });
  if (!out.ok) {
    toast(out.error || 'Could not set the PIN');
    return;
  }
  state.locked = true;
  updateLockButton();
  setPinInput.value = '';
  lockDialog.close();
  toast('Dashboard locked with the host PIN');
};

removePinBtn.onclick = async () => {
  const out = await post('/api/lock', { pin: '' });
  if (!out.ok) {
    toast(out.error || 'Could not remove the lock');
    return;
  }
  state.locked = false;
  updateLockButton();
  lockDialog.close();
  toast('Host PIN removed');
};

// ---------- start ----------

async function startDashboard(given) {
  const info = given || (await (await fetch('/api/info', { cache: 'no-store' })).json());
  state.info = info;
  state.locked = Boolean(info.locked);
  updateLockButton();
  lockEl.hidden = true;
  appEl.hidden = false;

  setMode(info.settings?.lightMode === 'screen' ? 'screen' : 'auto');
  setVideoMode(info.settings?.video === 'on' ? 'on' : 'off');
  setQuality(info.settings?.quality || 'low');
  setPattern(info.settings?.pattern || 'all');
  setColor(info.settings?.color || 'white');
  setJoinSteps(info);
  if (!qrImage) {
    qrImage = new Image();
    qrImage.src = `/qr?data=${encodeURIComponent(info.setupUrl)}&format=png&size=720`;
    document.getElementById('join-url').textContent = info.setupUrl;
    document.getElementById('qr-join').src = '/qr?data=' + encodeURIComponent(info.setupUrl);
  }

  const es = new EventSource('/api/events?console=1');
  consoleEvents = es;
  const conn = document.getElementById('conn');
  es.onopen = () => {
    conn.textContent = 'live';
    conn.className = 'badge ok';
  };
  es.onerror = () => {
    conn.textContent = 'reconnecting';
    conn.className = 'badge bad';
  };
  es.addEventListener('state', (e) => syncDevices(JSON.parse(e.data)));
  es.addEventListener('offer', (e) => onOffer(JSON.parse(e.data)));
}

async function init() {
  const info = await (await fetch('/api/info', { cache: 'no-store' })).json();
  state.info = info;
  if (info.locked && !info.host) {
    showLock();
    return;
  }
  await startDashboard(info);
}

init()
  .then(() => {
    buildBeats();
    renderProgram();
    renderNdi();
    updateMidiControls();
    renderMidiStatus();
  })
  .catch(() => {});
