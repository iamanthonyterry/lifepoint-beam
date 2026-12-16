// Output window. The host dashboard puts the chosen video here.
// This page only says "I am ready" and shows what it is given.

import {
  QR_MODES, QR_CORNERS, QR_SIZES, QR_DEFAULTS, cleanQrCaption,
} from '/qr-options.js';

const n = Number(new URLSearchParams(location.search).get('n') || 1);
const tag = document.getElementById('tag');
const hint = document.getElementById('hint');
const empty = document.getElementById('empty');
const video = document.getElementById('out');

document.title = `Lifepoint Beam - Output ${n}`;

function ready() {
  window.opener?.postMessage({ type: 'out-ready', n }, '*');
}

ready();
// A reload of this window asks for the feed again.
addEventListener('pageshow', ready);

// The join code, ready to show on the screen.
const qrBox = document.getElementById('qr');
const qrImg = document.getElementById('qr-img');
const qrText = document.getElementById('qr-text');
const qrUrl = document.getElementById('qr-url');
const CORNER_SIZE_CLASSES = QR_SIZES.map((size) => 'qr-' + size);
const CORNER_POS_CLASSES = QR_CORNERS.map((corner) => 'pos-' + corner);
const qrState = { mode: 'off', ...QR_DEFAULTS };

function applyQr() {
  const next = qrState.mode;
  const isCorner = next === 'corner';
  qrBox.hidden = next === 'off';
  qrBox.classList.toggle('corner', isCorner);
  qrBox.classList.remove(...CORNER_SIZE_CLASSES, ...CORNER_POS_CLASSES);
  if (isCorner) {
    qrBox.classList.add('qr-' + qrState.size, 'pos-' + qrState.corner);
    qrText.textContent = qrState.caption;
    qrText.hidden = !qrState.caption;
    qrUrl.hidden = !qrState.showUrl;
  } else {
    qrText.textContent = 'Scan to join the light show';
    qrText.hidden = false;
    qrUrl.hidden = false;
  }
  hint.hidden = isCorner;
  empty.style.display = next === 'full' || video.srcObject ? 'none' : 'flex';
}

function setQrMode(mode, options = {}) {
  qrState.mode = QR_MODES.includes(mode) ? mode : 'off';
  if (QR_CORNERS.includes(options.corner)) qrState.corner = options.corner;
  if (QR_SIZES.includes(options.size)) qrState.size = options.size;
  if (typeof options.caption === 'string') qrState.caption = cleanQrCaption(options.caption);
  if (typeof options.showUrl === 'boolean') qrState.showUrl = options.showUrl;
  applyQr();
}

fetch('/api/info')
  .then((r) => r.json())
  .then((info) => {
    qrImg.src = `/qr?data=${encodeURIComponent(info.setupUrl)}&format=png&size=900`;
    qrUrl.textContent = info.setupUrl.replace(/^https?:\/\//, '');
  })
  .catch(() => {});

addEventListener('message', (event) => {
  if (event.data?.type !== 'qr') return;
  setQrMode(event.data.mode, event.data);
});

// Click anywhere for fullscreen, which is what you want on a projector.
document.body.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
});

// Tell the dashboard whether this window is really showing a picture.
setInterval(() => {
  window.opener?.postMessage({ type: 'out-status', n, live: video.videoWidth > 0, qrMode: qrState.mode }, '*');
}, 1000);

// Keep the corner text off the screen after a few seconds.
let fadeTimer = 0;
function fade() {
  clearTimeout(fadeTimer);
  tag.style.opacity = '0.85';
  hint.style.opacity = '0.85';
  fadeTimer = setTimeout(() => {
    tag.style.opacity = '0';
    hint.style.opacity = '0';
  }, 4000);
}
addEventListener('mousemove', fade);
fade();
