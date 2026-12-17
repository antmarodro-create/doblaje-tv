import { installNav } from './ui.js';
import { mountLanding } from './landing.js';
import { mountTV } from './tv.js';
import { mountPlayer } from './player.js';
import { mountWatch } from './watch.js';

installNav();

// PWA: registrar service worker (Fire TV Silk, móviles, escritorio).
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const root = document.getElementById('app');
const path = location.pathname;

if (path.startsWith('/tv')) {
  document.body.classList.add('mode-tv');
  mountTV(root);
} else if (path.startsWith('/join')) {
  document.body.classList.add('mode-phone');
  mountPlayer(root);
} else if (path.startsWith('/watch')) {
  document.body.classList.add('mode-phone');
  mountWatch(root);
} else {
  mountLanding(root);
}
