import { installNav, toast } from './ui.js';
import { mountLanding } from './landing.js';
import { mountTV } from './tv.js';
import { mountPlayer } from './player.js';
import { mountWatch } from './watch.js';

installNav();

// PWA: registrar service worker (Fire TV Silk, móviles, escritorio).
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  // Aviso cuando un SW nuevo toma el control (tras un deploy): el shell
  // cacheado aún es el anterior y hace falta una recarga para verlo.
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true; // primera instalación: sin aviso
      return;
    }
    toast('🔄 Versión nueva instalada: recarga la página para verla');
  });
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
