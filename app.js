/* SurfTrack – Nuit de l'Info 2020, sujet Surfrider
 * Avant-session : agrégation houle / vent / marée / température (Open-Meteo, sans clé).
 * Pendant : chrono automatique (date, heure début/fin, durée).
 * Après : debrief express (fréquentation, produits, déchets, qualité de l'eau)
 *         + relance santé 24-72 h après (otite, gastro, irritation…).
 * Surfrider : tableau de bord agrégé, carte, graphiques, export CSV/JSON.
 */
'use strict';

// ---------------------------------------------------------------- données de référence
const SPOTS = [
  { id: 'biarritz-gp', name: 'Grande Plage', city: 'Biarritz', lat: 43.4848, lon: -1.5585 },
  { id: 'biarritz-cote', name: 'Côte des Basques', city: 'Biarritz', lat: 43.4776, lon: -1.5678 },
  { id: 'anglet-cav', name: 'Les Cavaliers', city: 'Anglet', lat: 43.5235, lon: -1.5240 },
  { id: 'guethary', name: 'Parlementia', city: 'Guéthary', lat: 43.4280, lon: -1.6120 },
  { id: 'sjdl-lafitenia', name: 'Lafitenia', city: 'Saint-Jean-de-Luz', lat: 43.4120, lon: -1.6350 },
  { id: 'hossegor-grav', name: 'La Gravière', city: 'Hossegor', lat: 43.6650, lon: -1.4440 },
  { id: 'seignosse', name: 'Les Estagnots', city: 'Seignosse', lat: 43.6950, lon: -1.4400 },
  { id: 'capbreton', name: 'La Piste', city: 'Capbreton', lat: 43.6380, lon: -1.4510 },
  { id: 'mimizan', name: 'Plage Garluche', city: 'Mimizan', lat: 44.2140, lon: -1.3000 },
  { id: 'biscarrosse', name: 'Biscarrosse Plage', city: 'Biscarrosse', lat: 44.4500, lon: -1.2530 },
  { id: 'lacanau', name: 'Plage Centrale', city: 'Lacanau', lat: 45.0010, lon: -1.2020 },
  { id: 'montalivet', name: 'Montalivet', city: 'Vendays-Montalivet', lat: 45.3800, lon: -1.1580 },
  { id: 'ile-re', name: 'Les Grenettes', city: 'Île de Ré', lat: 46.1950, lon: -1.4000 },
  { id: 'sables', name: 'La Sauzaie', city: 'Brétignolles-sur-Mer', lat: 46.6100, lon: -1.8800 },
  { id: 'quiberon', name: 'Port Blanc', city: 'Quiberon', lat: 47.4980, lon: -3.1420 },
  { id: 'la-torche', name: 'La Torche', city: 'Plomeur', lat: 47.8380, lon: -4.3500 },
  { id: 'etretat', name: 'Étretat', city: 'Étretat', lat: 49.7080, lon: 0.2020 },
  { id: 'wissant', name: 'Wissant', city: 'Wissant', lat: 50.8870, lon: 1.6600 },
];
const SPORTS = ['Surf', 'Bodyboard', 'Longboard', 'Kitesurf', 'Windsurf', 'Stand-up paddle', 'Nage / baignade'];
const FREQ = [
  { k: 'baigneurs', l: '🏊 Baigneurs' },
  { k: 'pratiquants', l: '🏄 Pratiquants nautiques' },
  { k: 'peche', l: '🎣 Bateaux de pêche' },
  { k: 'loisir', l: '🚤 Bateaux de loisir' },
  { k: 'voile', l: '⛵ Bateaux à voile' },
];
const PRODUITS = ['Crème solaire', 'Parfum / Déodorant', 'Crème hydratante', 'Maquillage', 'Essence', 'Cigarette', 'Engrais / pesticides', 'Peintures', 'Autre'];
const DECHETS_LEVEL = ['Aucun', 'Quelques-uns', 'Beaucoup'];
const DECHETS_TYPES = ['Plastiques', 'Mégots', 'Filets / cordages', 'Macro-déchets', 'Bois / branches', 'Autre'];
const EAU = ['Eau trouble', 'Mousse suspecte', 'Mauvaise odeur', 'Irisations (hydrocarbures)', 'Algues', 'Rejet / émissaire actif'];
const SYMPTOMES = ['Otite', 'Gastro-entérite', 'Irritation cutanée', 'Conjonctivite', 'Sinusite / rhume'];

// ---------------------------------------------------------------- stockage
const KEY = 'surftrack.v1';
const store = {
  load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  },
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* stockage indisponible */ }
  },
};
const db = Object.assign({ sessions: [], profile: null, active: null, deviceId: null }, store.load());
if (!db.deviceId) { db.deviceId = Math.random().toString(36).slice(2) + Date.now().toString(36); store.save(); }

// ---------------------------------------------------------------- API (backend server.py)
// Hors-ligne d'abord : tout est enregistré localement, puis synchronisé dès que le serveur répond.
async function api(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': db.deviceId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
}
let online = false;
function setSyncStatus() {
  const pending = db.sessions.filter((s) => s.synced === false).length;
  const el = document.querySelector('#syncStatus');
  if (!el) return;
  el.textContent = !online ? `📴 Hors ligne${pending ? ` · ${pending} en attente` : ''}`
    : db.profile?.consent !== true ? '🔒 Partage désactivé'
    : pending ? `⏳ ${pending} à envoyer` : '☁️ Synchronisé';
}
async function sync() {
  try {
    await api('GET', '/api/health');
    online = true;
    const consent = db.profile?.consent === true; // consentement explicite (données de santé)
    const todo = db.sessions.filter((s) => s.synced === false);
    if (consent && todo.length) {
      await api('POST', '/api/sessions', todo.map(({ synced, waterman, ...s }) => s) /* le pseudo ne quitte jamais le téléphone */);
      todo.forEach((s) => { s.synced = true; });
      store.save();
    }
  } catch { online = false; }
  setSyncStatus();
}
window.addEventListener('online', sync);
setInterval(sync, 60e3);

// ---------------------------------------------------------------- utilitaires
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const spotById = (id) => SPOTS.find((s) => s.id === id);
const pad = (n) => String(n).padStart(2, '0');
const fmtDur = (min) => `${Math.floor(min / 60)}h${pad(Math.round(min % 60))}`;
const todayISO = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const isSummer = (iso) => { const m = +iso.slice(5, 7); return m >= 6 && m <= 9; };
const dirArrow = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(deg / 45) % 8];

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
function fillSpotSelect(sel, withEmpty) {
  sel.innerHTML = (withEmpty ? sel.innerHTML : '') +
    SPOTS.map((s) => `<option value="${s.id}">${s.city} – ${s.name}</option>`).join('');
}
function distKm(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ---------------------------------------------------------------- navigation
function show(view) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  if (view === 'suivi') renderSuivi();
  if (view === 'surfrider') renderDashboard();
}
$$('.tab').forEach((t) => t.addEventListener('click', () => show(t.dataset.view)));

// ---------------------------------------------------------------- profil
function renderProfile() { $('#profileName').textContent = db.profile?.name || 'Profil'; }
$('#profileBtn').addEventListener('click', openProfile);
function openProfile() {
  $('#pName').value = db.profile?.name || '';
  $('#pCity').value = db.profile?.city || '';
  $('#pConsent').checked = db.profile?.consent === true;
  $('#profileDlg').showModal();
}
$('#profileDlg').addEventListener('close', () => {
  const name = $('#pName').value.trim();
  if (!name) return;
  db.profile = { name, city: $('#pCity').value.trim(), consent: $('#pConsent').checked };
  store.save(); renderProfile(); toast('Profil enregistré'); sync();
});

// ---------------------------------------------------------------- CONDITIONS (Open-Meteo)
const condCache = {}; // spotId -> {at, data}
let condChart;

async function fetchConditions(spot) {
  const c = condCache[spot.id];
  if (c && Date.now() - c.at < 30 * 60e3) return c.data;
  const q = `latitude=${spot.lat}&longitude=${spot.lon}&timezone=auto&forecast_days=2`;
  const getJson = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`); // ne jamais mettre en cache une réponse d'erreur
    return r.json();
  };
  const [marine, meteo] = await Promise.all([
    getJson(`https://marine-api.open-meteo.com/v1/marine?${q}&hourly=wave_height,wave_period,wave_direction,swell_wave_height,swell_wave_period,sea_surface_temperature,sea_level_height_msl`),
    // past_days=2 : la pluie des 48 dernières heures (ruissellement = risque bactériologique)
    getJson(`https://api.open-meteo.com/v1/forecast?${q}&past_days=2&hourly=wind_speed_10m,wind_direction_10m,temperature_2m,precipitation`),
  ]);
  if (!marine.hourly?.time || !meteo.hourly?.time) throw new Error('Réponse Open-Meteo incomplète');
  const data = { marine: marine.hourly, meteo: meteo.hourly };
  condCache[spot.id] = { at: Date.now(), data };
  return data;
}

function nowIndex(times) {
  const now = Date.now();
  let best = 0;
  times.forEach((t, i) => { if (new Date(t).getTime() <= now) best = i; });
  return best;
}

function surfScore(h, p, wind) {
  // Heuristique simple : vagues 0,8-2,5 m, période longue, vent faible.
  let s = 0;
  if (h >= 0.5) s++;
  if (h >= 0.8 && h <= 2.8) s++;
  if (p >= 9) s++;
  if (p >= 12) s++;
  if (wind < 15) s++;
  if (wind > 30) s--;
  return Math.max(0, Math.min(5, s));
}

function rain48h(meteo, iw) {
  const p = meteo.precipitation;
  if (!p) return null;
  return +p.slice(Math.max(0, iw - 47), iw + 1).reduce((a, v) => a + (v || 0), 0).toFixed(1);
}

// Conditions « maintenant » (les séries marine et météo n'ont pas la même origine : 2 jours passés en météo)
function snapshotAt(data) {
  const m = data.marine, w = data.meteo;
  const i = nowIndex(m.time), j = nowIndex(w.time);
  return {
    waveHeight: m.wave_height?.[i] ?? null,
    wavePeriod: m.wave_period?.[i] ?? null,
    waveDir: m.wave_direction?.[i] ?? null,
    waterTemp: m.sea_surface_temperature?.[i] ?? null,
    seaLevel: m.sea_level_height_msl?.[i] ?? null,
    windSpeed: w.wind_speed_10m?.[j] ?? null,
    windDir: w.wind_direction_10m?.[j] ?? null,
    airTemp: w.temperature_2m?.[j] ?? null,
    pluie48h: rain48h(w, j),
  };
}

// ---------------------------------------------------------------- ÉTAT DE L'EAU (réciprocité)
// Le surfeur donne 30 s de debrief ; en échange il voit l'état de l'eau de son spot,
// calculé à partir des signalements des autres (48 h) et de la pluie récente.
let spotReports = {};
async function loadSpotReports() {
  try { spotReports = await api('GET', '/api/spots/reports?hours=48'); } catch { /* hors ligne */ }
  return spotReports;
}
function waterState(rain, rep) {
  const why = [];
  let level = 0; // 0 vert, 1 orange, 2 rouge
  if (rain != null && rain >= 20) { level = 2; why.push(`${rain} mm de pluie en 48 h : ruissellement et débordements de réseaux probables`); }
  else if (rain != null && rain >= 5) { level = Math.max(level, 1); why.push(`${rain} mm de pluie en 48 h`); }
  if (rep) {
    if (rep.grave) { level = 2; why.push(`${rep.grave} signalement(s) d'hydrocarbures ou de rejet actif`); }
    if (rep.pollution >= 2) { level = 2; why.push(`${rep.pollution} signalements de pollution de l'eau`); }
    else if (rep.pollution === 1) { level = Math.max(level, 1); why.push('1 signalement de pollution de l\'eau'); }
    if (rep.symptomes) { level = Math.max(level, 1); why.push(`${rep.symptomes} surfeur(s) malade(s) après une session ici`); }
    if (rep.dechetsBeaucoup) why.push(`${rep.dechetsBeaucoup} signalement(s) de nombreux déchets`);
  }
  if (rain == null && !rep) return { level: -1, label: 'Inconnu', why: ['Pas encore de données récentes : sois le premier à faire ton debrief !'] };
  if (!why.length) why.push(rep ? `${rep.sessions} session(s) en 48 h sans pollution signalée` : 'Temps sec, aucun signalement');
  return { level, label: ['Bonne', 'À surveiller', 'Dégradée'][level], why };
}

function tideTrend(levels, i) {
  if (!levels || levels[i] == null || levels[i + 1] == null) return '–';
  return levels[i + 1] > levels[i] ? '↗️ Montante' : '↘️ Descendante';
}

async function loadConditions() {
  const spot = spotById($('#condSpot').value);
  const box = $('#condResult');
  box.innerHTML = `<p class="muted">Chargement des conditions à ${spot.city}…</p>`;
  try {
    const [data] = await Promise.all([fetchConditions(spot), loadSpotReports()]);
    const i = nowIndex(data.marine.time);
    const s = snapshotAt(data);
    const sc = surfScore(s.waveHeight, s.wavePeriod, s.windSpeed);
    const f = (v, u, d = 1) => (v == null ? '–' : `${v.toFixed(d)} ${u}`);
    const ws = waterState(s.pluie48h, spotReports[spot.id]);
    box.innerHTML = `
      <div class="water lvl${ws.level}" role="status">
        <div class="water-head"><span class="dot" aria-hidden="true"></span>
          <strong>Qualité de l'eau estimée : ${ws.label}</strong></div>
        <ul>${ws.why.map((w) => `<li>${w}</li>`).join('')}</ul>
        ${ws.level === 2 ? `<p class="small"><strong>⚠️ ${s.pluie48h >= 20 ? 'Après la pluie : risque bactériologique élevé.' : 'Pollution signalée récemment : risque pour la santé.'}</strong> Évite de boire la tasse, couvre les plaies, rince-toi en sortant, ou décale ta session de 48 h.</p>` : ''}
        <p class="muted small">Estimation participative (signalements des surfeurs + pluie), pas une analyse officielle.</p>
      </div>
      <div class="score"><span class="stars" aria-label="Note ${sc} sur 5">${'★'.repeat(sc)}${'☆'.repeat(5 - sc)}</span>
        <div><strong>${spot.city} – ${spot.name}</strong><br><span class="muted small">Maintenant · indice de surf ${sc}/5</span></div></div>
      <div class="cond-grid">
        <div class="cond"><div class="k">Houle</div><div class="v">${f(s.waveHeight, 'm')}</div><div class="k">${s.waveDir != null ? 'du ' + dirArrow(s.waveDir) : ''}</div></div>
        <div class="cond"><div class="k">Période</div><div class="v">${f(s.wavePeriod, 's', 0)}</div></div>
        <div class="cond"><div class="k">Vent</div><div class="v">${f(s.windSpeed, 'km/h', 0)}</div><div class="k">${s.windDir != null ? 'du ' + dirArrow(s.windDir) : ''}</div></div>
        <div class="cond"><div class="k">Marée</div><div class="v small">${tideTrend(data.marine.sea_level_height_msl, i)}</div><div class="k">${f(s.seaLevel, 'm', 2)}</div></div>
        <div class="cond"><div class="k">Eau</div><div class="v">${f(s.waterTemp, '°C')}</div></div>
        <div class="cond"><div class="k">Air</div><div class="v">${f(s.airTemp, '°C')}</div></div>
        <div class="cond"><div class="k">Pluie 48 h</div><div class="v">${f(s.pluie48h, 'mm')}</div></div>
      </div>`;
    drawCondChart(data, i);
  } catch (e) {
    box.innerHTML = `<p class="danger-text">Impossible de récupérer les prévisions (hors ligne ?). Tu peux quand même démarrer ta session.</p>`;
  }
}

function drawCondChart(data, i) {
  if (!window.Chart) return;
  const j = nowIndex(data.meteo.time);
  const sl = (a) => (a || []).slice(i, i + 24);
  const slw = (a) => (a || []).slice(j, j + 24);
  const labels = sl(data.marine.time).map((t) => t.slice(11, 16));
  condChart?.destroy();
  condChart = new Chart($('#condChart'), {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Houle (m)', data: sl(data.marine.wave_height), borderColor: '#0a6fb8', backgroundColor: 'rgba(10,111,184,.15)', fill: true, tension: .35, yAxisID: 'y' },
        { label: 'Vent (km/h)', data: slw(data.meteo.wind_speed_10m), borderColor: '#e5a100', tension: .35, yAxisID: 'y1' },
        { label: 'Niveau mer (m)', data: sl(data.marine.sea_level_height_msl), borderColor: '#1f9d6b', borderDash: [4, 4], tension: .35, yAxisID: 'y' },
      ],
    },
    options: {
      maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      scales: { y: { position: 'left', title: { display: true, text: 'm' } }, y1: { position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'km/h' } } },
    },
  });
}

$('#condSpot').addEventListener('change', loadConditions);
$('#nearestBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('Géolocalisation indisponible');
  navigator.geolocation.getCurrentPosition((p) => {
    const me = { lat: p.coords.latitude, lon: p.coords.longitude };
    const best = SPOTS.reduce((a, s) => (distKm(me, s) < distKm(me, a) ? s : a));
    $('#condSpot').value = best.id; $('#sessSpot').value = best.id;
    toast(`Spot le plus proche : ${best.city} (${distKm(me, best).toFixed(0)} km)`);
    loadConditions();
  }, () => toast('Position refusée'));
});
$('#goSurfBtn').addEventListener('click', () => {
  $('#sessSpot').value = $('#condSpot').value;
  show('session'); startSession();
});

// ---------------------------------------------------------------- SESSION
let timerInt;
function renderSessionState() {
  const a = db.active;
  $('#sessionIdle').classList.toggle('hidden', !!a || !$('#debrief').classList.contains('hidden'));
  $('#sessionActive').classList.toggle('hidden', !a);
  clearInterval(timerInt);
  if (a) {
    const sp = spotById(a.spotId);
    $('#activeSpot').textContent = `${sp.city} – ${sp.name}`;
    const tick = () => {
      const s = Math.floor((Date.now() - a.start) / 1000);
      $('#timer').textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
    };
    tick(); timerInt = setInterval(tick, 1000);
  }
}
function startSession() {
  if (!db.profile) openProfile();
  db.active = { spotId: $('#sessSpot').value, sport: $('#sessSport').value, start: Date.now() };
  store.save(); renderSessionState();
  // on mémorise les conditions au moment de la mise à l'eau
  fetchConditions(spotById(db.active.spotId)).then((d) => {
    if (db.active) { db.active.conditions = snapshotAt(d); store.save(); }
  }).catch(() => {});
  toast('Bonne session ! 🤙');
}
$('#startBtn').addEventListener('click', startSession);
$('#cancelBtn').addEventListener('click', () => {
  if (!confirm('Annuler la session en cours ?')) return;
  db.active = null; store.save(); renderSessionState();
});
$('#stopBtn').addEventListener('click', () => {
  const a = db.active;
  openDebrief({
    date: todayISO(new Date(a.start)), start: hhmm(new Date(a.start)), end: hhmm(new Date()),
    spotId: a.spotId, sport: a.sport, conditions: a.conditions,
  });
});
$('#manualBtn').addEventListener('click', () => {
  const now = new Date();
  openDebrief({ date: todayISO(now), start: hhmm(new Date(now - 90 * 60e3)), end: hhmm(now), spotId: $('#sessSpot').value, sport: $('#sessSport').value });
});

// --- debrief
let draft = null;
function makeChips(container, items, selected, single) {
  container.innerHTML = items.map((it) => `<button type="button" class="chip ${selected.includes(it) ? 'on' : ''}" data-v="${it}">${it}</button>`).join('');
  container.onclick = (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    if (single) container.querySelectorAll('.chip').forEach((c) => c.classList.remove('on'));
    b.classList.toggle('on', single ? true : !b.classList.contains('on'));
  };
}
const chipValues = (c) => [...c.querySelectorAll('.chip.on')].map((b) => b.dataset.v);

function openDebrief(base) {
  draft = base;
  $('#sessionIdle').classList.add('hidden');
  $('#sessionActive').classList.add('hidden');
  $('#debrief').classList.remove('hidden');
  $('#fDate').value = base.date; $('#fStart').value = base.start; $('#fEnd').value = base.end;
  $('#fSpot').value = base.spotId; $('#fSport').value = base.sport;
  $('#fNotes').value = '';
  // Pré-remplissage intelligent : on reprend les produits de la dernière session
  const last = db.sessions[db.sessions.length - 1];
  $('#freqSteppers').innerHTML = FREQ.map((f) => `
    <div class="stepper"><span class="lbl">${f.l}</span>
      <span class="ctl"><button type="button" data-k="${f.k}" data-d="-1" aria-label="moins">−</button>
      <output id="st-${f.k}">0</output>
      <button type="button" data-k="${f.k}" data-d="1" aria-label="plus">+</button></span></div>`).join('');
  makeChips($('#produitsChips'), PRODUITS, last?.produits || ['Crème solaire']);
  makeChips($('#dechetsLevel'), DECHETS_LEVEL, ['Aucun'], true);
  makeChips($('#dechetsTypes'), DECHETS_TYPES, []);
  makeChips($('#eauChips'), EAU, []);
  updateDuration();
  $('#debrief').scrollIntoView({ behavior: 'smooth' });
}
$('#freqSteppers').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-k]'); if (!b) return;
  const o = $(`#st-${b.dataset.k}`);
  const step = b.dataset.k === 'baigneurs' || b.dataset.k === 'pratiquants' ? 5 : 1;
  o.value = o.textContent = Math.max(0, +o.textContent + step * +b.dataset.d);
});
function durationMin() {
  const [h1, m1] = $('#fStart').value.split(':').map(Number);
  const [h2, m2] = $('#fEnd').value.split(':').map(Number);
  let d = h2 * 60 + m2 - (h1 * 60 + m1);
  if (d < 0) d += 1440;
  return d;
}
function updateDuration() { $('#fDuration').textContent = $('#fStart').value && $('#fEnd').value ? fmtDur(durationMin()) : '–'; }
['#fStart', '#fEnd'].forEach((s) => $(s).addEventListener('input', updateDuration));

$('#debrief').addEventListener('submit', (e) => {
  e.preventDefault();
  const spot = spotById($('#fSpot').value);
  const freq = Object.fromEntries(FREQ.map((f) => [f.k, +$(`#st-${f.k}`).textContent]));
  const session = {
    id: uid(),
    waterman: db.profile?.name || 'Anonyme',
    ville: spot.city, spot: spot.name, spotId: spot.id, lat: spot.lat, lon: spot.lon,
    sport: $('#fSport').value,
    date: $('#fDate').value, debut: $('#fStart').value, fin: $('#fEnd').value, dureeMin: durationMin(),
    frequentation: freq,
    produits: chipValues($('#produitsChips')),
    dechets: { niveau: chipValues($('#dechetsLevel'))[0] || 'Aucun', types: chipValues($('#dechetsTypes')) },
    eau: chipValues($('#eauChips')),
    notes: $('#fNotes').value.trim(),
    conditions: draft?.conditions || null,
    sante: null, // renseigné lors de la relance santé
    createdAt: Date.now(),
    synced: false,
  };
  db.sessions.push(session);
  db.active = null; store.save(); sync();
  $('#debrief').classList.add('hidden');
  renderSessionState(); renderHealthBadge();
  toast(`Session enregistrée : ${fmtDur(session.dureeMin)} dans l'eau 🌊 Merci pour l'océan !`);
  show('suivi');
});
$('#debriefCancel').addEventListener('click', () => {
  $('#debrief').classList.add('hidden'); renderSessionState();
});

// ---------------------------------------------------------------- MON SUIVI
let myChart;
function mySessions() {
  const me = db.profile?.name;
  return db.sessions.filter((s) => !s.demo);
}
function pendingHealth() {
  const now = Date.now();
  return mySessions().filter((s) => !s.sante && !s.demo && now - new Date(`${s.date}T${s.fin}`).getTime() < 7 * 864e5);
}
function renderHealthBadge() {
  const n = pendingHealth().length;
  $('#healthBadge').textContent = n; $('#healthBadge').classList.toggle('hidden', !n);
}

const BADGES = [
  { ic: '🌊', l: 'Première vague', ok: (s) => s.length >= 1 },
  { ic: '🔟', l: '10 sessions', ok: (s) => s.length >= 10 },
  { ic: '⏳', l: '20 h dans l\'eau', ok: (s) => s.reduce((a, x) => a + x.dureeMin, 0) >= 1200 },
  { ic: '❄️', l: 'Surfeur d\'hiver', ok: (s) => s.some((x) => !isSummer(x.date)) },
  { ic: '🗺️', l: 'Explorateur (3 spots)', ok: (s) => new Set(s.map((x) => x.spotId)).size >= 3 },
  { ic: '🕵️', l: 'Sentinelle (pollution signalée)', ok: (s) => s.some((x) => x.dechets.niveau !== 'Aucun' || x.eau.length) },
  { ic: '🩺', l: 'Suivi santé x5', ok: (s) => s.filter((x) => x.sante).length >= 5 },
];

function renderSuivi() {
  const s = mySessions();
  const total = s.reduce((a, x) => a + x.dureeMin, 0);
  const month = todayISO().slice(0, 7);
  const thisMonth = s.filter((x) => x.date.startsWith(month));
  const hiver = s.filter((x) => !isSummer(x.date)).length;
  $('#myKpis').innerHTML = [
    [s.length, 'sessions'],
    [fmtDur(total), 'temps total dans l\'eau'],
    [thisMonth.length, 'sessions ce mois-ci'],
    [s.length ? Math.round((hiver / s.length) * 100) + ' %' : '–', 'hors saison estivale (non surveillée)'],
  ].map(([v, k]) => `<div class="kpi"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');

  $('#badges').innerHTML = BADGES.map((b) => `<div class="badge ${b.ok(s) ? '' : 'locked'}"><span class="ic">${b.ic}</span>${b.l}</div>`).join('');

  // relance santé
  $('#healthPrompts').innerHTML = pendingHealth().map((x) => `
    <div class="card health" data-id="${x.id}">
      <h3>🩺 Petit suivi santé</h3>
      <p>Depuis ta session du <strong>${new Date(x.date).toLocaleDateString('fr-FR')}</strong> à <strong>${x.ville}</strong>, as-tu eu l'un de ces symptômes ?</p>
      <div class="chips">${SYMPTOMES.map((y) => `<button type="button" class="chip" data-v="${y}">${y}</button>`).join('')}</div>
      <div class="row"><button class="primary" data-act="save">Valider</button><button class="ghost" data-act="none">Aucun symptôme 👍</button></div>
    </div>`).join('');
  $$('#healthPrompts .health').forEach((card) => {
    card.querySelector('.chips').onclick = (e) => e.target.closest('.chip')?.classList.toggle('on');
    card.onclick = (e) => {
      const act = e.target.dataset.act; if (!act) return;
      const sess = db.sessions.find((x) => x.id === card.dataset.id);
      sess.sante = { symptomes: act === 'none' ? [] : chipValues(card), repondu: new Date().toISOString() };
      sess.synced = false; // renvoyée au serveur (upsert)
      store.save(); sync(); toast('Merci ! Ces données aident Surfrider 💙'); renderSuivi(); renderHealthBadge();
    };
  });

  // graphe 8 semaines
  const weeks = [...Array(8)].map((_, i) => {
    const end = new Date(); end.setHours(23, 59); end.setDate(end.getDate() - 7 * (7 - i));
    const start = new Date(end); start.setDate(end.getDate() - 6); start.setHours(0, 0);
    const min = s.filter((x) => { const d = new Date(x.date); return d >= start && d <= end; }).reduce((a, x) => a + x.dureeMin, 0);
    return { l: `${pad(start.getDate())}/${pad(start.getMonth() + 1)}`, h: +(min / 60).toFixed(1) };
  });
  if (window.Chart) {
    myChart?.destroy();
    myChart = new Chart($('#myChart'), {
      type: 'bar',
      data: { labels: weeks.map((w) => w.l), datasets: [{ label: 'Heures', data: weeks.map((w) => w.h), backgroundColor: '#0a6fb8', borderRadius: 6 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false } } },
    });
  }

  // historique
  $('#history').innerHTML = s.slice().reverse().slice(0, 30).map((x) => `
    <li><div><strong>${new Date(x.date).toLocaleDateString('fr-FR')}</strong> · ${x.ville} – ${x.spot} · ${x.sport} · ${fmtDur(x.dureeMin)}
      <div class="tags">${x.conditions?.waveHeight != null ? `🌊 ${x.conditions.waveHeight.toFixed(1)} m · ` : ''}
      🗑️ ${x.dechets.niveau}${x.eau.length ? ' · 💧 ' + x.eau.join(', ') : ''}
      ${x.sante ? ' · 🩺 ' + (x.sante.symptomes.join(', ') || 'RAS') : ''}</div></div>
      <button class="ghost" data-del="${x.id}" aria-label="Supprimer">✕</button></li>`).join('') || '<li class="muted">Aucune session pour l\'instant. Va surfer ! 🏄</li>';
}
$('#history').addEventListener('click', (e) => {
  const id = e.target.dataset.del; if (!id || !confirm('Supprimer cette session ?')) return;
  const s = db.sessions.find((x) => x.id === id);
  if (s?.synced) api('DELETE', `/api/sessions/${encodeURIComponent(id)}`).catch(() => toast('Suppression serveur impossible (hors ligne)'));
  db.sessions = db.sessions.filter((x) => x.id !== id); store.save(); renderSuivi(); renderHealthBadge(); setSyncStatus();
});

// ---------------------------------------------------------------- DASHBOARD SURFRIDER
let map, markersLayer;
const charts = {};
let lastDash = [], dashFromServer = false;
function dashQuery() { return `spot=${encodeURIComponent($('#dashSpot').value)}&days=${+$('#dashPeriod').value}`; }
function localFiltered() {
  const spot = $('#dashSpot').value, days = +$('#dashPeriod').value;
  const since = days ? Date.now() - days * 864e5 : 0;
  return db.sessions.filter((s) => (!spot || s.spotId === spot) && new Date(s.date).getTime() >= since);
}
// Sessions de TOUS les surfeurs depuis le serveur ; à défaut, celles de cet appareil.
async function loadDashData() {
  try {
    lastDash = await api('GET', `/api/sessions?${dashQuery()}`);
    dashFromServer = online = true;
  } catch {
    lastDash = localFiltered();
    dashFromServer = online = false;
  }
  setSyncStatus();
  $('#dashSource').textContent = dashFromServer
    ? '☁️ Source : serveur Surfrider (toutes les sessions partagées)'
    : '📴 Serveur injoignable : affichage des seules sessions de cet appareil';
  return lastDash;
}
function pollutionScore(s) {
  return (s.dechets.niveau === 'Beaucoup' ? 2 : s.dechets.niveau === 'Quelques-uns' ? 1 : 0) + s.eau.length;
}
function chart(id, cfg) {
  if (!window.Chart) return;
  charts[id]?.destroy();
  charts[id] = new Chart($(`#${id}`), { ...cfg, options: { maintainAspectRatio: false, ...(cfg.options || {}) } });
}

async function renderDashboard() {
  const S = await loadDashData();
  const hours = S.reduce((a, x) => a + x.dureeMin, 0) / 60;
  const hors = S.filter((x) => !isSummer(x.date));
  const withHealth = S.filter((x) => x.sante);
  const sick = withHealth.filter((x) => x.sante.symptomes.length);
  const polluted = S.filter((x) => pollutionScore(x) > 0);
  const watermen = new Set(S.map((x) => x.contributeur || x.waterman)).size;

  $('#dashKpis').innerHTML = [
    [S.length, 'sessions remontées'],
    [watermen, 'contributeurs anonymes'],
    [hours.toFixed(0) + ' h', 'd\'exposition cumulée'],
    [S.length ? Math.round((hors.length / S.length) * 100) + ' %' : '–', 'des sessions hors saison estivale'],
    [S.length ? Math.round((polluted.length / S.length) * 100) + ' %' : '–', 'sessions avec pollution observée'],
    [withHealth.length ? Math.round((sick.length / withHealth.length) * 100) + ' %' : '–', 'sessions suivies de symptômes'],
  ].map(([v, k]) => `<div class="kpi"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');

  const horsH = hors.reduce((a, x) => a + x.dureeMin, 0) / 60;
  $('#advocacy').textContent = S.length
    ? `${Math.round((hors.length / S.length) * 100)} % des sessions (${horsH.toFixed(0)} h d'exposition) ont lieu entre octobre et mai, période où aucune surveillance de la qualité des eaux n'est imposée au niveau européen.`
    : 'Pas encore de données. Clique sur « Données de démo » pour simuler.';

  // carte
  if (window.L) {
    if (!map) {
      map = L.map('map').setView([45.5, -1.5], 6);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 18 }).addTo(map);
      markersLayer = L.layerGroup().addTo(map);
    }
    setTimeout(() => map.invalidateSize(), 50);
    markersLayer.clearLayers();
    const bySpot = {};
    S.forEach((x) => { (bySpot[x.spotId] ||= []).push(x); });
    Object.entries(bySpot).forEach(([id, list]) => {
      const sp = spotById(id); if (!sp) return;
      const rate = list.filter((x) => pollutionScore(x) > 0).length / list.length;
      const color = rate > 0.5 ? '#d33f3f' : rate > 0.2 ? '#e5a100' : '#1f9d6b';
      const h = list.reduce((a, x) => a + x.dureeMin, 0) / 60;
      const sickRate = (() => { const w = list.filter((x) => x.sante); return w.length ? Math.round(100 * w.filter((x) => x.sante.symptomes.length).length / w.length) + ' %' : '–'; })();
      L.circleMarker([sp.lat, sp.lon], { radius: 6 + Math.sqrt(list.length) * 2, color, fillColor: color, fillOpacity: .55 })
        .bindPopup(`<strong>${sp.city} – ${sp.name}</strong><br>${list.length} sessions · ${h.toFixed(0)} h<br>Pollution signalée : ${Math.round(rate * 100)} %<br>Symptômes : ${sickRate}`)
        .addTo(markersLayer);
    });
  }

  // sessions par mois
  const months = [...Array(12)].map((_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 11 + i); return todayISO(d).slice(0, 7); });
  const perMonth = months.map((m) => S.filter((x) => x.date.startsWith(m)).length);
  chart('chMonth', {
    type: 'bar',
    data: { labels: months.map((m) => new Date(m + '-01').toLocaleDateString('fr-FR', { month: 'short' })),
      datasets: [{ label: 'Sessions', data: perMonth, borderRadius: 5, backgroundColor: months.map((m) => (isSummer(m + '-01') ? '#e5a100' : '#0a6fb8')) }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { footer: (it) => (isSummer(months[it[0].dataIndex] + '-01') ? 'Saison surveillée' : 'Hors surveillance') } } } },
  });

  // heures par spot
  const spotH = {};
  S.forEach((x) => { spotH[x.ville] = (spotH[x.ville] || 0) + x.dureeMin / 60; });
  const topSpots = Object.entries(spotH).sort((a, b) => b[1] - a[1]).slice(0, 8);
  chart('chSpot', {
    type: 'bar',
    data: { labels: topSpots.map((t) => t[0]), datasets: [{ label: 'Heures', data: topSpots.map((t) => +t[1].toFixed(1)), backgroundColor: '#1f9d6b', borderRadius: 5 }] },
    options: { indexAxis: 'y', plugins: { legend: { display: false } } },
  });

  // pollutions
  const pol = {};
  S.forEach((x) => { x.eau.forEach((e) => { pol[e] = (pol[e] || 0) + 1; }); x.dechets.types.forEach((t) => { pol['Déchets : ' + t] = (pol['Déchets : ' + t] || 0) + 1; }); });
  const polE = Object.entries(pol).sort((a, b) => b[1] - a[1]).slice(0, 8);
  chart('chPollution', {
    type: 'bar',
    data: { labels: polE.map((p) => p[0]), datasets: [{ label: 'Signalements', data: polE.map((p) => p[1]), backgroundColor: '#d33f3f', borderRadius: 5 }] },
    options: { indexAxis: 'y', plugins: { legend: { display: false } } },
  });

  // santé
  const sym = Object.fromEntries(SYMPTOMES.map((y) => [y, 0]));
  withHealth.forEach((x) => x.sante.symptomes.forEach((y) => { sym[y]++; }));
  chart('chHealth', {
    type: 'doughnut',
    data: { labels: [...SYMPTOMES, 'Aucun symptôme'], datasets: [{ data: [...Object.values(sym), withHealth.length - sick.length],
      backgroundColor: ['#d33f3f', '#e5a100', '#b05cc8', '#0a6fb8', '#5b6b7b', '#1f9d6b'] }] },
    options: { plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } } },
  });

  // Symptômes après la pluie vs par temps sec : l'argument central du plaidoyer
  const rainOf = (x) => x.conditions?.pluie48h;
  const grp = (f) => { const g = withHealth.filter(f); return { n: g.length, p: g.length ? Math.round(100 * g.filter((x) => x.sante.symptomes.length).length / g.length) : 0 }; };
  const wet = grp((x) => rainOf(x) >= 5), dry = grp((x) => rainOf(x) != null && rainOf(x) < 5);
  chart('chRain', {
    type: 'bar',
    data: { labels: [`Après la pluie (≥ 5 mm/48 h) · ${wet.n} rép.`, `Temps sec · ${dry.n} rép.`],
      datasets: [{ label: '% de sessions suivies de symptômes', data: [wet.p, dry.p], backgroundColor: ['#d33f3f', '#1f9d6b'], borderRadius: 6 }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 100, ticks: { callback: (v) => v + ' %' } } } },
  });
  const ratio = dry.p ? (wet.p / dry.p) : 0;
  $('#rainReading').textContent = wet.n >= 10 && dry.n >= 10
    ? `Lecture : ${wet.p} % des sessions après la pluie sont suivies de symptômes, contre ${dry.p} % par temps sec${ratio >= 1.2 ? ` (risque × ${ratio.toFixed(1)})` : ''}. Échantillon : ${wet.n + dry.n} suivis santé.`
    : 'Pas encore assez de suivis santé (10 minimum par groupe) pour conclure.';
  if (S.length && wet.n >= 10 && dry.n >= 10 && ratio >= 1.2) {
    $('#advocacy').textContent += ` Après un épisode pluvieux, le risque de tomber malade est multiplié par ${ratio.toFixed(1)} : une surveillance toute l'année et des alertes après la pluie sont nécessaires.`;
  }
}
['#dashSpot', '#dashPeriod'].forEach((s) => $(s).addEventListener('change', renderDashboard));

// --- exports
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#exportJson').addEventListener('click', () => download(`surftrack-${todayISO()}.json`, JSON.stringify(lastDash, null, 2), 'application/json'));
$('#exportCsv').addEventListener('click', () => {
  if (dashFromServer) { location.href = `/api/export.csv?${dashQuery()}`; return; } // export généré par le serveur
  const cols = ['date', 'ville', 'spot', 'contributeur', 'sport', 'debut', 'fin', 'duree_hhmm', 'baigneurs', 'pratiquants', 'bateaux_peche', 'bateaux_loisir', 'bateaux_voile',
    ...PRODUITS.map((p) => 'produit_' + p), 'dechets_niveau', 'dechets_types', 'eau_observations', 'houle_m', 'periode_s', 'vent_kmh', 'temp_eau', 'pluie_48h_mm', 'symptomes', 'notes'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = lastDash.map((s) => [
    s.date, s.ville, s.spot, s.contributeur || '', s.sport, s.debut, s.fin, `${pad(Math.floor(s.dureeMin / 60))}:${pad(s.dureeMin % 60)}`,
    s.frequentation.baigneurs, s.frequentation.pratiquants, s.frequentation.peche, s.frequentation.loisir, s.frequentation.voile,
    ...PRODUITS.map((p) => (s.produits.includes(p) ? 1 : 0)),
    s.dechets.niveau, s.dechets.types.join(' | '), s.eau.join(' | '),
    s.conditions?.waveHeight ?? '', s.conditions?.wavePeriod ?? '', s.conditions?.windSpeed ?? '', s.conditions?.waterTemp ?? '', s.conditions?.pluie48h ?? '',
    s.sante ? (s.sante.symptomes.join(' | ') || 'aucun') : 'non renseigné', s.notes,
  ].map(esc).join(';'));
  download(`surftrack-${todayISO()}.csv`, '﻿' + [cols.map(esc).join(';'), ...rows].join('\n'), 'text/csv');
});

// --- données de démo
function rnd(a, b) { return a + Math.random() * (b - a); }
function pick(arr, p = 0.3) { return arr.filter(() => Math.random() < p); }
$('#demoBtn').addEventListener('click', async () => {
  const demo = [];
  for (let i = 0; i < 260; i++) {
    const sp = SPOTS[Math.floor(Math.random() ** 1.6 * SPOTS.length)];
    const d = new Date(Date.now() - rnd(0, 365) * 864e5);
    const summer = isSummer(todayISO(d));
    const start = Math.floor(rnd(7, 18)) * 60 + Math.floor(rnd(0, 59));
    const dur = Math.round(rnd(45, 180));
    const pluie = +(summer ? (Math.random() < 0.15 ? rnd(5, 25) : rnd(0, 3)) : (Math.random() < 0.45 ? rnd(5, 40) : rnd(0, 4))).toFixed(1);
    const rainy = pluie >= 5; // pluie -> ruissellement
    const lvl = Math.random() < (rainy ? 0.4 : 0.15) ? (Math.random() < 0.35 ? 'Beaucoup' : 'Quelques-uns') : 'Aucun';
    const eau = rainy ? pick(EAU, 0.12) : pick(EAU, 0.025);
    const sickP = (rainy ? 0.2 : 0.07) + eau.length * 0.04;
    demo.push({
      id: uid(), demo: true, contributeur: `demo-${pad(i % 40)}`,
      ville: sp.city, spot: sp.name, spotId: sp.id, lat: sp.lat, lon: sp.lon, sport: Math.random() < 0.75 ? 'Surf' : SPORTS[Math.floor(rnd(1, SPORTS.length))],
      date: todayISO(d), debut: `${pad(Math.floor(start / 60))}:${pad(start % 60)}`, fin: `${pad(Math.floor((start + dur) / 60) % 24)}:${pad((start + dur) % 60)}`, dureeMin: dur,
      frequentation: { baigneurs: summer ? Math.round(rnd(10, 150)) : Math.round(rnd(0, 10)), pratiquants: Math.round(rnd(3, summer ? 60 : 25)), peche: Math.round(rnd(0, 3)), loisir: summer ? Math.round(rnd(0, 6)) : 0, voile: Math.round(rnd(0, 3)) },
      produits: [...(summer || Math.random() < 0.4 ? ['Crème solaire'] : []), ...pick(PRODUITS.slice(1), 0.08)],
      dechets: { niveau: lvl, types: lvl === 'Aucun' ? [] : pick(DECHETS_TYPES, 0.4) },
      eau, notes: '',
      conditions: { waveHeight: +rnd(0.5, summer ? 1.6 : 3.2).toFixed(1), wavePeriod: +rnd(7, 15).toFixed(0), windSpeed: +rnd(3, 30).toFixed(0), waterTemp: +(summer ? rnd(18, 23) : rnd(11, 16)).toFixed(1), pluie48h: pluie },
      sante: Math.random() < 0.7 ? { symptomes: Math.random() < sickP ? [SYMPTOMES[Math.floor(rnd(0, 3))]] : [], repondu: '' } : null,
      createdAt: Date.now(),
    });
  }
  try {
    await api('POST', '/api/sessions', demo);
    toast('260 sessions de démo envoyées au serveur');
  } catch {
    db.sessions.push(...demo); store.save();
    toast('Serveur injoignable : 260 sessions de démo gardées sur cet appareil');
  }
  renderDashboard();
});

// ---------------------------------------------------------------- init
fillSpotSelect($('#condSpot'));
fillSpotSelect($('#sessSpot'));
fillSpotSelect($('#fSpot'));
fillSpotSelect($('#dashSpot'), true);
$('#fSport').innerHTML = SPORTS.map((s) => `<option>${s}</option>`).join('');
renderProfile();
renderSessionState();
renderHealthBadge();
loadConditions();
if (db.active) show('session');
// lien direct vers un onglet : ?view=conditions|session|suivi|surfrider
const deepView = new URLSearchParams(location.search).get('view');
if (['conditions', 'session', 'suivi', 'surfrider'].includes(deepView)) show(deepView);
if (deepView === 'session' && new URLSearchParams(location.search).has('saisie') && !db.active) $('#manualBtn').click();
// sessions créées avant l'arrivée du backend : à envoyer (sauf les données de démo locales)
db.sessions.forEach((s) => { if (s.synced === undefined && !s.demo) s.synced = false; });
sync();

// ---------------------------------------------------------------- MES DONNÉES (droit d'accès / d'effacement)
$('#myConsent').addEventListener('click', openProfile);
$('#myExport').addEventListener('click', async () => {
  let serveur = null;
  try { serveur = await api('GET', '/api/me'); } catch { /* hors ligne : export local seulement */ }
  download(`mes-donnees-surftrack-${todayISO()}.json`,
    JSON.stringify({ exporteLe: new Date().toISOString(), profil: db.profile, surCeTelephone: mySessions(), surLeServeur: serveur }, null, 2),
    'application/json');
});
$('#myDelete').addEventListener('click', async () => {
  if (!confirm('Effacer définitivement toutes tes sessions et ton profil, sur ce téléphone ET sur le serveur Surfrider ?')) return;
  try {
    const r = await api('DELETE', '/api/me');
    toast(`${r.deleted} session(s) effacée(s) du serveur`);
  } catch {
    if (!confirm('Serveur injoignable : tes données envoyées ne peuvent pas être effacées maintenant. Effacer quand même ce téléphone ?')) return;
  }
  db.sessions = db.sessions.filter((s) => s.demo); db.profile = null; db.active = null;
  db.deviceId = Math.random().toString(36).slice(2) + Date.now().toString(36); // nouvel identifiant : plus aucun lien
  store.save(); renderProfile(); renderSuivi(); renderHealthBadge(); setSyncStatus();
});

// ---------------------------------------------------------------- BILAN PARTAGEABLE (« Wrapped »)
$('#wrappedBtn').addEventListener('click', async () => {
  const year = new Date().getFullYear();
  const s = mySessions().filter((x) => x.date.startsWith(String(year)));
  const hours = s.reduce((a, x) => a + x.dureeMin, 0) / 60;
  const spots = new Set(s.map((x) => x.spotId)).size;
  const reports = s.filter((x) => x.eau.length || x.dechets.niveau !== 'Aucun').length;
  const fav = Object.entries(s.reduce((m, x) => ({ ...m, [x.ville]: (m[x.ville] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0]?.[0] || '–';
  const hiver = s.filter((x) => !isSummer(x.date)).length;

  const c = $('#wrappedCanvas'), g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 1080, 1350);
  bg.addColorStop(0, '#062e4f'); bg.addColorStop(1, '#0a8fd6');
  g.fillStyle = bg; g.fillRect(0, 0, 1080, 1350);
  // vagues décoratives
  g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 6;
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    for (let x = 0; x <= 1080; x += 10) g.lineTo(x, 1130 + k * 40 + Math.sin(x / 70 + k) * 18);
    g.stroke();
  }
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '600 46px system-ui, sans-serif'; g.fillText('🌊 SurfTrack', 80, 120);
  g.font = '800 84px system-ui, sans-serif'; g.fillText(`Mon année ${year}`, 80, 230);
  const stat = (y, v, l) => {
    g.font = '800 110px system-ui, sans-serif'; g.fillText(v, 80, y);
    g.font = '400 40px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.85)'; g.fillText(l, 80, y + 52); g.fillStyle = '#fff';
  };
  stat(400, String(s.length), s.length > 1 ? 'sessions' : 'session');
  stat(580, fmtDur(hours * 60), 'dans l\'eau');
  stat(760, String(spots), spots > 1 ? 'spots différents' : 'spot');
  stat(940, String(reports), `signalement${reports > 1 ? 's' : ''} pour protéger l'océan`);
  g.font = '500 40px system-ui, sans-serif';
  g.fillText(`Spot préféré : ${fav}  ·  ${hiver} session(s) d'hiver`, 80, 1060);
  g.font = '600 34px system-ui, sans-serif';
  g.fillText('Je surfe, je partage, je protège l\'océan 💙 #Surfrider', 80, 1290);
  c.classList.remove('hidden');

  c.toBlob(async (blob) => {
    const file = new File([blob], `surftrack-${year}.png`, { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `Mon année SurfTrack ${year}` }); return; }
    } catch { /* partage annulé */ }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
  });
});

// ---------------------------------------------------------------- PWA (installable + hors ligne)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
