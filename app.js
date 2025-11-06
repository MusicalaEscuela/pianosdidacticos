'use strict';

// Diseños fijos (Do mayor)
const LAYOUTS = {
  3: ['Do','Re','Mi'],
  4: ['Do','Re','Mi','Fa'],
  5: ['Do','Re','Mi','Fa','Sol'],
  6: ['Do','Re','Mi','Fa','Sol','La'],
  8: ['Do','Re','Mi','Fa','Sol','La','Si','Do']
};

const KEYMAP_NUM   = ['1','2','3','4','5','6','7','8'];
const KEYMAP_ASDF  = ['a','s','d','f','g','h','j','k'];

const BASE_FREQS = {
  'Do':261.63, 'Re':293.66, 'Mi':329.63, 'Fa':349.23,
  'Sol':392.00, 'La':440.00, 'Si':493.88, 'Do8':523.25
};

// ---- Motor “piano” (armónicos + martillo + compresión) ----
const Piano = (() => {
  let ctx, compressor;

  function ensure() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 18;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.12;
      compressor.connect(ctx.destination);
    }
    return ctx;
  }

  async function resume() {
    const ac = ensure();
    if (ac.state === 'suspended') await ac.resume();
  }

  // Warm-up: dispara audio inaudible para “desbloquear”
  function warmStart() {
    const ac = ensure();
    const t = ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(440, t);
    g.gain.setValueAtTime(0.0, t); // silencio total
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + 0.05); // 50ms bastan
  }

  function play(freq, dur = 1.0) {
    const ac = ensure();
    const t0 = ac.currentTime;

    const partials = [
      { type:'sine',     f: 1.00, a: 0.70, d: dur * 1.00 },
      { type:'triangle', f: 2.00, a: 0.35, d: dur * 0.65 },
      { type:'sine',     f: 3.01, a: 0.22, d: dur * 0.45 }
    ];
    const sum = ac.createGain(); sum.gain.value = 0.85;

    partials.forEach(p => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = p.type;
      o.frequency.setValueAtTime(freq * p.f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(p.a, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + p.d);
      o.connect(g).connect(sum);
      o.start(t0); o.stop(t0 + p.d + 0.25);
    });

    // Martillo
    const noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.06, ac.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i=0; i<data.length; i++) data[i] = (Math.random()*2 - 1) * Math.exp(-i/data.length*6);
    const n = ac.createBufferSource(); n.buffer = noiseBuf;
    const hp = ac.createBiquadFilter(); hp.type='highpass'; hp.frequency.value = 1700;
    const ng = ac.createGain(); ng.gain.setValueAtTime(0.16, t0);
    n.connect(hp).connect(ng).connect(sum);
    n.start(t0);

    // Tono dinámico + room
    const lp = ac.createBiquadFilter(); lp.type='lowpass';
    lp.frequency.setValueAtTime(3400, t0);
    lp.frequency.exponentialRampToValueAtTime(1400 + freq*0.08, t0 + dur*0.7);

    const delay = ac.createDelay(); delay.delayTime.value = 0.07;
    const gd = ac.createGain(); gd.gain.value = 0.12;

    sum.connect(lp);
    lp.connect(compressor);
    lp.connect(delay).connect(gd).connect(compressor);
  }

  return { play, resume, warmStart };
})();

// ---- DOM + estado ----
const keyboardEl = document.getElementById('keyboard');
const statusEl   = document.getElementById('status');
const hintEl     = document.getElementById('hint');
const onboardEl  = document.getElementById('onboard');
const btnActivate= document.getElementById('btnActivate');

let currentSize = 3;     // abre en 3
let mode  = 'asdf';      // por defecto letras
let theme = 'colors';
let armed = false;       // empieza desactivado

// Presets
document.querySelectorAll('.chip').forEach(btn=>{
  btn.addEventListener('click', (e)=>{
    document.querySelectorAll('.chip').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    currentSize = parseInt(btn.dataset.size, 10);
    buildKeyboard();
    e.preventDefault();
  });
});

// Radio: Modo de entrada => también arma si hace falta
document.querySelectorAll('input[name="kbd"]').forEach(r=>{
  r.addEventListener('change', async (e)=>{
    mode = e.target.value;
    updateHint();
    await armIfNeeded();
    mapHotkeys();
    updateSegSelected(e.target);
  });
});

// Radio: Tema visual
document.querySelectorAll('input[name="theme"]').forEach(r=>{
  r.addEventListener('change', (e)=>{
    theme = e.target.value;
    keyboardEl.classList.toggle('theme-white', theme==='white');
    keyboardEl.classList.toggle('theme-colors', theme==='colors');
    updateSegSelected(e.target);
  });
});

// Botón “Activar teclado”
if (btnActivate) {
  btnActivate.addEventListener('click', async ()=>{
    await armIfNeeded();
  });
}

// Extra: arma al primer gesto en cualquier parte (por si ignoran el botón)
window.addEventListener('pointerdown', () => { armIfNeeded(); }, { once:true, capture:true });
window.addEventListener('keydown',       () => { armIfNeeded(); }, { once:true, capture:true });

// Armar audio + warmup + foco + mapeo
async function armIfNeeded(){
  if (armed) return;
  await Piano.resume();
  Piano.warmStart();
  armed = true;

  // Asegurar que el body recibe teclas
  document.body.setAttribute('tabindex', '-1');
  document.body.focus();

  if (onboardEl) onboardEl.classList.add('hidden');
  status('Teclado activado.');
  updateHint();
  mapHotkeys();
}

// accesibilidad: aria-selected en labels segmentados
function updateSegSelected(inputEl){
  const group = inputEl.name;
  document.querySelectorAll(`input[name="${group}"]`).forEach(inp=>{
    const lab = document.querySelector(`label[for="${inp.id}"]`);
    if (lab) lab.setAttribute('aria-selected', String(inp.checked));
  });
}

// Build inicial
window.addEventListener('DOMContentLoaded', ()=>{
  keyboardEl.classList.add('theme-colors'); // default
  buildKeyboard();
  updateHint(); // muestra “activa el teclado…”
  mapHotkeys(); // listeners ya puestos (se ignoran si !armed)
  document.querySelectorAll('input:checked').forEach(updateSegSelected);
});

// Construcción del teclado
function buildKeyboard(){
  keyboardEl.innerHTML = '';
  const notas = LAYOUTS[currentSize] || LAYOUTS[3];
  const nombres = notas.map((n,i)=> (n==='Do' && i===7) ? 'Do8' : n);

  nombres.forEach((nombre, i)=>{
    const freq = BASE_FREQS[nombre] ?? 440;

    const key = document.createElement('button');
    key.className = `key color-${(i%8)+1}`;
    key.dataset.freq = String(freq);
    key.dataset.index = String(i);

    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = notas[i];
    key.appendChild(label);

    key.addEventListener('pointerdown', ()=> {
      if (!armed) { status('Activa el teclado arriba o con el botón.'); return; }
      pressKey(i);
    });
    key.addEventListener('pointerup', ()=> releaseKey(i));
    key.addEventListener('pointerleave', ()=> releaseKey(i));

    keyboardEl.appendChild(key);
  });

  status(`Piano: ${currentSize} notas (Do mayor)`);
  updateHint();
}

// Interacción
function pressKey(i){
  const k = keyboardEl.querySelector(`.key[data-index="${i}"]`);
  if (!k) return;
  k.classList.add('active');
  const freq = parseFloat(k.dataset.freq);
  Piano.play(freq, 1.0);
}

function releaseKey(i){
  const k = keyboardEl.querySelector(`.key[data-index="${i}"]`);
  if (k) k.classList.remove('active');
}

function updateHint(){
  if (!armed){
    hintEl.innerHTML = `Primero <strong>activa el teclado</strong>: elige <em>ASDFGHJK</em> o <em>1–8</em> arriba, o presiona “Activar teclado”.`;
    return;
  }
  const labels = mode==='numbers'
    ? Array.from({length: currentSize}, (_,i)=> i+1).join(' ')
    : ['A','S','D','F','G','H','J','K'].slice(0,currentSize).join(' ');
  hintEl.innerHTML = `Usa <strong>${labels}</strong> para tocar.`;
}

// Captura robusta (se ignora si !armed), en captura para evitar robos de foco
function mapHotkeys(){
  // Quitamos handlers previos
  window.removeEventListener('keydown', _downHandler, true);
  window.removeEventListener('keyup', _upHandler, true);
  _pressed.clear();

  window.addEventListener('keydown', _downHandler, true);
  window.addEventListener('keyup', _upHandler, true);
}
const _pressed = new Set();
function _downHandler(e){
  if (!armed) return;
  const idx = keyToIndex(e);
  if (idx===-1 || _pressed.has(idx)) return;
  _pressed.add(idx);
  if (/^(Digit|Numpad)\d$/.test(e.code) || /^[a-zA-Z]$/.test(e.key)) e.preventDefault();
  pressKey(idx);
}
function _upHandler(e){
  if (!armed) return;
  const idx = keyToIndex(e);
  if (idx===-1) return;
  _pressed.delete(idx);
  releaseKey(idx);
}

function keyToIndex(e){
  const key = String(e.key).toLowerCase();
  const code = String(e.code);

  if (mode==='numbers'){
    if (/^Digit[1-8]$/.test(code)) return parseInt(code.slice(5),10)-1;
    if (/^Numpad[1-8]$/.test(code)) return parseInt(code.slice(6),10)-1;
    const idx = KEYMAP_NUM.indexOf(key);
    return (idx>=0 && idx<currentSize) ? idx : -1;
  } else {
    const idx = KEYMAP_ASDF.indexOf(key);
    return (idx>=0 && idx<currentSize) ? idx : -1;
  }
}

function status(msg){ if (statusEl) statusEl.textContent = msg; }
