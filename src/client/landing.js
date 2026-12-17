import { param, esc } from './ui.js';

export function mountLanding(root) {
  const joinCode = (param('c') || '').toUpperCase();
  root.innerHTML = `
    <div class="landing">
      <div class="hero">
        <div class="hero-badge">Para Fire TV · gratis · sin instalar nada</div>
        <h1>🎬 <b>DOBLAJE TV</b></h1>
        <p class="tagline">Karaoke de doblaje con películas: <b>la TV pone la escena, tus móviles ponen las voces.</b></p>
        <div class="btn-row center">
          <button data-focus class="btn primary big" id="go-tv">📺 Pantalla de TV</button>
          <button data-focus class="btn gold big" id="go-join">🎙 Unirse como jugador</button>
        </div>
        ${joinCode ? `<p class="hint">Tienes un código: <b class="code-chip">${esc(joinCode)}</b></p>` : ''}
      </div>
      <ol class="steps">
        <li><b>1. Abre la TV</b><span>Entra en la pantalla de la TV y saldrá un QR con el código de la partida.</span></li>
        <li><b>2. Los móviles se unen</b><span>Cada jugador escanea el QR: recibe un personaje y su guión en pantalla.</span></li>
        <li><b>3. ¡Se dobla!</b><span>La TV reproduce la escena <i>sin audio</i> y cada móvil graba su voz. Al acabar, se mezcla sola y sale el resultado en la TV.</span></li>
      </ol>
      <div class="badges">
        <span>☁️ Cloudflare Workers + R2</span><span>🔒 Contenido legal o tuyo</span><span>🇪🇸 Español de España</span><span>💯0 € de hosting</span>
      </div>
      <p class="foot muted">El catálogo demo incluye escenas originales generadas con voz en español de España. Añade tus propios clips legales para doblar películas de verdad.</p>
    </div>`;

  const code = joinCode || localStorage.getItem('dubtv.joinCode') || '';
  document.getElementById('go-tv').onclick = () => (location.href = '/tv');
  document.getElementById('go-join').onclick = () =>
    (location.href = '/join' + (code ? `?c=${encodeURIComponent(code)}` : ''));
}
