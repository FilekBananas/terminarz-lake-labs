/* Terminarz ligi – panel operatora (warunek K31).
 *
 * Jedno źródło prawdy: state.data (dane testu w formacie z karty zadania). Okna edycji z panelu
 * „Życzenia i ograniczenia”, surowy JSON i przyciski w raporcie sprzeczności zmieniają state.data; przycisk
 * „Przelicz terminarz” wysyła je do POST /api/solve, a odpowiedź trafia do state.result.
 */
'use strict';

// ============================================================ słowniki
const CONDITION_FIELDS = ['tv_picks', 'new_tv_picks', 'security_pairs', 'security_groups',
  'home_forbidden', 'home_required', 'forbidden_match', 'separated_matches'];
const TV_FIELDS = ['tv_picks', 'new_tv_picks'];
const OTHER_FIELDS = ['security_groups', 'home_forbidden', 'home_required', 'forbidden_match', 'separated_matches'];
const RULE_CODES = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'MIRROR']);

const KIND = {
  tv_picks: { label: 'Wybór telewizji', icon: 'i-tv', cls: 'kind-tv' },
  new_tv_picks: { label: 'Nowy wybór telewizji', icon: 'i-tv', cls: 'kind-tv' },
  security_pairs: { label: 'Para bezpieczeństwa', icon: 'i-shield', cls: 'kind-shield' },
  security_groups: { label: 'Grupa bezpieczeństwa', icon: 'i-group', cls: 'kind-shield' },
  home_forbidden: { label: 'Zakaz gry u siebie', icon: 'i-ban', cls: 'kind-rule' },
  home_required: { label: 'Nakaz gry u siebie', icon: 'i-home', cls: 'kind-rule' },
  forbidden_match: { label: 'Mecz zakazany', icon: 'i-ban', cls: 'kind-rule' },
  separated_matches: { label: 'Mecze rozdzielone', icon: 'i-split', cls: 'kind-rule' },
};

const RULE_LABELS = {
  H1: 'Liczba drużyn parzysta albo dozwolone pauzy',
  H2: 'Każda drużyna gra dokładnie raz w kolejce',
  H3: 'Każda para gra właściwą liczbę razy',
  H4: 'Mecze z wyborów telewizji we wskazanych kolejkach',
  H5: 'Pary bezpieczeństwa nie są gospodarzami w tej samej kolejce',
  H6: 'Ograniczenie długości serii meczów u siebie albo na wyjeździe',
  MIRROR: 'Lustro: wiosna powtarza jesień z zamienionymi gospodarzami',
};

const CONDITION_NAMES = {
  base: 'Zadanie bazowe (faza kwalifikacyjna)',
  K1: 'K1 · dwie rundy z lustrem',
  K3: 'K3 · duża liga, najmniej przerw',
  K4: 'K4 · liga nieparzysta z pauzami',
  K5: 'K5 · najmniej przerw',
  K6: 'K6 · łagodny początek i koniec',
  K7: 'K7 · limit przerw drużyny',
  K8: 'K8 · równowaga dom–wyjazd',
  K13: 'K13 · zakaz gry u siebie',
  K14: 'K14 · nakaz gry u siebie',
  K15: 'K15 · mecz zakazany',
  K16: 'K16 · mecze rozdzielone',
  K17: 'K17 · grupy bezpieczeństwa',
  K18: 'K18 · inna długość serii',
  K19: 'K19 · wskazanie sprzeczności',
  K20: 'K20 · sprzeczność nieredukowalna',
  K23: 'K23 · zmiana w trakcie sezonu',
  L1: 'L1 · 16 drużyn, 1 runda',
  L2: 'L2 · 16 drużyn, 2 rundy',
  L4: 'L4 · bezpieczeństwo w kilku miastach',
  L5: 'L5 · 16 drużyn, najmniej przerw',
};

const TIPS = {
  breaks: 'Przerwa: dwa kolejne mecze drużyny u siebie albo dwa kolejne na wyjeździe. Pauza przerywa serię i nie jest przerwą.',
  irreducible: 'Zbiór nieredukowalny: każdy z tych warunków jest potrzebny do sprzeczności. Po usunięciu dowolnego z nich terminarz istnieje.',
  streak: 'Seria: kolejne mecze drużyny u siebie albo kolejne na wyjeździe.',
  diff: 'Mecze, które względem poprzedniego ułożonego terminarza tej ligi mają inną kolejkę albo innego gospodarza (ta sama para drużyn). Są zaznaczone na pomarańczowo w terminarzu i w macierzy. Przy włączonym „Zmieniaj jak najmniej” solver zachowuje jak najwięcej meczów.',
};

const NEW_LEAGUE_TEMPLATE = {
  schema_version: '1.0',
  teams: ['Legia', 'Polonia', 'Wisla', 'Lech', 'Rakow', 'Jagiellonia', 'Pogon', 'Gornik'],
  legs: 1,
  tv_picks: [],
  security_pairs: [],
};

// ============================================================ stan
const state = {
  examples: [],
  data: null,          // bieżące dane testu
  name: '',            // nazwa źródła danych
  description: '',
  result: null,        // odpowiedź /api/solve albo {status: 'ERROR', error, detail}
  resultData: null,    // kopia danych, dla których policzono wynik
  model: null,         // przetworzony wynik FEASIBLE (buildModel)
  stale: false,        // dane zmieniono po przeliczeniu
  conflictIds: new Set(),
  undo: null,          // {id, text, data}: ostatnio usunięty warunek z raportu
  jsonDirty: false,
  search: '',
  view: 'schedule',    // schedule | matrix | referees | attract | report
  matrixSort: null,    // null | 'desc' | 'asc'
  busy: false,
  gen: 0,              // numer wczytanych danych: wynik policzony dla starszych danych odrzucamy
  pendingSolve: false, // przeliczenie zamówione w trakcie liczenia (np. zmiana przykładu)
  baseline: null,      // {key, matches}: ostatni ułożony terminarz tej samej ligi (do porównania)
  diff: null,          // różnica względem baseline (computeDiff) albo null przy pierwszym wyniku
  showDiff: true,
  teamView: null,      // drużyna otwarta w panelu „Sezon drużyny”
  repair: null,        // odpowiedź /api/repair dla bieżącej sprzeczności
  pickForm: null,      // okno „Wybór telewizji” (dodawanie/edycja, mapa możliwych kolejek)
  pairForm: null,      // okno „Para bezpieczeństwa”
  validation: null,    // wynik validate(state.data) dla list w panelu
  season: null,        // formularz „Zmiana w sezonie”
};

// ============================================================ narzędzia
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const clone = (x) => JSON.parse(JSON.stringify(x));
const icon = (id, cls = 'ico') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const tip = (text, extra = '') => `<span class="tip ${extra}" tabindex="0" data-tip="${esc(text)}">?</span>`;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && !(h >= 12 && h <= 14) ? few : many;
}

function fmtSeconds(x) {
  return `${Number(x || 0).toLocaleString('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} s`;
}

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
}

function toast(msg, isError = false) {
  const t = $('#toast');
  t.innerHTML = `${icon(isError ? 'i-alert' : 'i-check')}<span>${esc(msg)}</span>`;
  t.classList.toggle('error', isError);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, isError ? 5500 : 3000);
}

function download(filename, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function slug(s) {
  return String(s || 'terminarz').replace(/\.json$/i, '').replace(/[^\p{L}\p{N}._-]+/gu, '_') || 'terminarz';
}

/* JSON czytelny dla człowieka: krótkie tablice i obiekty w jednej linii, jak w plikach testów. */
function flatJson(v) {
  if (Array.isArray(v)) return `[${v.map(flatJson).join(', ')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.entries(v).filter(([, x]) => x !== undefined)
      .map(([k, x]) => `${JSON.stringify(k)}: ${flatJson(x)}`).join(', ')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

function prettyJson(v, ind = '') {
  const flat = flatJson(v);
  if (v === null || typeof v !== 'object' || ind.length + flat.length <= 100) return flat;
  const ni = `${ind}  `;
  if (Array.isArray(v)) return `[\n${v.map((x) => ni + prettyJson(x, ni)).join(',\n')}\n${ind}]`;
  const entries = Object.entries(v).filter(([, x]) => x !== undefined);
  return `{\n${entries.map(([k, x]) => `${ni}${JSON.stringify(k)}: ${prettyJson(x, ni)}`).join(',\n')}\n${ind}}`;
}

// ============================================================ dane ligi
function teamsOf(d) { return Array.isArray(d?.teams) ? d.teams.filter((t) => typeof t === 'string') : []; }
function legsOf(d) { return d?.legs === 2 ? 2 : 1; }
function roundsPerLeg(d) { const n = teamsOf(d).length; return n % 2 ? n : n - 1; }
function numRounds(d) { return teamsOf(d).length < 2 ? 0 : legsOf(d) * roundsPerLeg(d); }
function numMatches(d) { const n = teamsOf(d).length; return n < 2 ? 0 : (legsOf(d) * n * (n - 1)) / 2; }
function maxStreak(d) { return Number.isInteger(d?.max_streak) ? d.max_streak : 3; }
function listOf(d, field) { return Array.isArray(d?.[field]) ? d[field] : []; }
function pairKey(a, b) { return [a, b].sort().join('\u0000'); }
function playedRounds(d) { return d?.mode === 'in_season' && Number.isInteger(d.played_rounds) ? d.played_rounds : 0; }

function allConditions(d) {
  const out = [];
  for (const field of CONDITION_FIELDS) listOf(d, field).forEach((item, index) => out.push({ field, index, item }));
  return out;
}
function findCondition(d, id) { return allConditions(d).find((c) => c.item && c.item.id === id) || null; }
function nextId(d, prefix) {
  const ids = new Set(allConditions(d).map((c) => c.item?.id));
  let k = 1;
  while (ids.has(`${prefix}${k}`)) k += 1;
  return `${prefix}${k}`;
}
function roundsText(rs) { return Array.isArray(rs) ? rs.join(', ') : String(rs ?? ''); }

/* Opis warunku po polsku (spójny z opisami solvera w raporcie sprzeczności). */
function describeCondition(field, it) {
  if (!it || typeof it !== 'object') return '(niepoprawny wpis)';
  const t = Array.isArray(it.teams) ? it.teams : [];
  switch (field) {
    case 'tv_picks':
    case 'new_tv_picks':
      return `${t[0] || '?'} – ${t[1] || '?'} w kolejce ${it.round ?? '?'}${it.home ? `, gospodarz ${it.home}` : ''}`;
    case 'security_pairs':
      return `${t[0] || '?'} i ${t[1] || '?'} nie mogą grać u siebie w tej samej kolejce`;
    case 'security_groups':
      return `Z drużyn ${t.join(', ')} najwyżej ${it.max_home} u siebie w kolejce`;
    case 'home_forbidden':
      return `${it.team} nie gra u siebie w kolejkach ${roundsText(it.rounds)}`;
    case 'home_required':
      return `${it.team} gra u siebie w kolejkach ${roundsText(it.rounds)}`;
    case 'forbidden_match':
      return `${t[0]} – ${t[1]} nie może się odbyć w kolejkach ${roundsText(it.rounds)}`;
    case 'separated_matches': {
      const [m1 = [], m2 = []] = Array.isArray(it.matches) ? it.matches : [];
      return `${m1[0]} – ${m1[1]} i ${m2[0]} – ${m2[1]} co najmniej ${it.min_gap} kolejek od siebie`;
    }
    default:
      return JSON.stringify(it);
  }
}

// ============================================================ walidacja danych
/* Błędy blokują przeliczenie (solver i tak odrzuciłby dane); ostrzeżenia tylko uprzedzają,
 * że solver najpewniej zgłosi sprzeczność. Klucz wiersza: "pole:indeks". */
function validate(d) {
  const issues = {};
  let errors = 0;
  const add = (key, level, msg) => {
    (issues[key] ||= []).push({ level, msg });
    if (level === 'error') errors += 1;
  };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { issues, errors };

  const teams = new Set(teamsOf(d));
  const R = numRounds(d);
  const idCount = new Map();
  for (const c of allConditions(d)) idCount.set(c.item?.id, (idCount.get(c.item?.id) || 0) + 1);
  const checkId = (key, it) => {
    if (typeof it.id !== 'string' || !it.id.trim()) add(key, 'error', 'Brak identyfikatora warunku (popraw w surowym JSON).');
    else if (RULE_CODES.has(it.id)) add(key, 'error', `Identyfikator „${it.id}” jest zarezerwowany dla reguł ligi.`);
    else if (idCount.get(it.id) > 1) add(key, 'error', `Identyfikator „${it.id}” powtarza się (popraw w surowym JSON).`);
  };
  const checkPair = (key, a, b) => {
    if (!a || !b) { add(key, 'error', 'Wybierz obie drużyny.'); return false; }
    if (a === b) { add(key, 'error', 'Wybierz dwie różne drużyny.'); return false; }
    let ok = true;
    for (const t of [a, b]) if (!teams.has(t)) { add(key, 'error', `Drużyny „${t}” nie ma na liście drużyn.`); ok = false; }
    return ok;
  };

  const byRoundTeam = new Map();
  const byPair = new Map();
  for (const field of TV_FIELDS) {
    listOf(d, field).forEach((it, i) => {
      const key = `${field}:${i}`;
      if (!it || typeof it !== 'object') { add(key, 'error', 'Niepoprawny wpis.'); return; }
      checkId(key, it);
      const [a, b] = Array.isArray(it.teams) ? it.teams : [];
      const pairOk = checkPair(key, a, b);
      const roundOk = Number.isInteger(it.round) && it.round >= 1 && it.round <= R;
      if (!roundOk) add(key, 'error', `Kolejka musi być liczbą od 1 do ${R}.`);
      if (it.home != null && it.home !== a && it.home !== b) add(key, 'error', 'Gospodarz musi być jedną z drużyn meczu.');
      if (pairOk && roundOk) {
        const pk = pairKey(a, b);
        for (const t of [a, b]) {
          const k = `${it.round}|${t}`;
          if (!byRoundTeam.has(k)) byRoundTeam.set(k, []);
          byRoundTeam.get(k).push({ id: it.id, key, pk, team: t, round: it.round });
        }
        if (!byPair.has(pk)) byPair.set(pk, []);
        byPair.get(pk).push({ key, round: it.round, a, b });
      }
    });
  }
  for (const entries of byRoundTeam.values()) {
    for (const e of entries) {
      const others = entries.filter((o) => o.pk !== e.pk).map((o) => o.id);
      if (others.length) add(e.key, 'warn', `${e.team} ma w kolejce ${e.round} także mecz ${others.join(', ')} – solver zgłosi sprzeczność.`);
    }
  }
  if (legsOf(d) === 1) {
    for (const entries of byPair.values()) {
      const rounds = [...new Set(entries.map((e) => e.round))].sort((x, y) => x - y);
      if (rounds.length > 1) {
        for (const e of entries) add(e.key, 'warn', `Para ${e.a} – ${e.b} gra raz, a ma wybory w kolejkach ${rounds.join(' i ')}.`);
      }
    }
  }
  listOf(d, 'security_pairs').forEach((it, i) => {
    const key = `security_pairs:${i}`;
    if (!it || typeof it !== 'object') { add(key, 'error', 'Niepoprawny wpis.'); return; }
    checkId(key, it);
    const [a, b] = Array.isArray(it.teams) ? it.teams : [];
    checkPair(key, a, b);
  });
  return { issues, errors };
}

// ============================================================ panel „Życzenia i ograniczenia”
// ============================================================ wybór ligi (własna lista zamiast natywnego <select>)
const picker = { open: false, query: '', active: 0, items: [] };

/* Pozycje listy: szablon nowej ligi i testy jawne pogrupowane według warunku. */
function pickerOptions() {
  const opts = [{ value: '__new8', name: 'Nowa liga', group: 'Szablon', desc: '8 drużyn · 1 runda · bez warunków', status: null, search: 'nowa liga szablon' }];
  for (const e of state.examples) {
    const st = e.expected_status === 'FEASIBLE' ? 'ok' : e.expected_status === 'INFEASIBLE_PROVEN' ? 'bad' : null;
    const desc = `${e.teams ?? '?'} drużyn · ${e.legs === 2 ? '2 rundy' : '1 runda'}${st ? ` · ${st === 'ok' ? 'z rozwiązaniem' : 'bez rozwiązania'}` : ''}`;
    const group = CONDITION_NAMES[e.condition] || e.condition;
    opts.push({ value: e.name, name: e.name, group, desc, status: st, title: e.description || '', search: `${e.name} ${group} ${desc} ${e.description || ''}` });
  }
  return opts;
}

function pickerCurrent() {
  if (state.name === 'nowa_liga') return '__new8';
  return state.examples.some((e) => e.name === state.name) ? state.name : '';
}

function renderExampleSelect() {
  const cur = pickerCurrent();
  const opt = pickerOptions().find((o) => o.value === cur);
  const d = state.data;
  let label = 'Wybierz ligę';
  let sub = '';
  if (opt) { label = opt.name; sub = opt.desc; } else if (d && state.name) {
    label = state.name;
    sub = `${teamsOf(d).length} drużyn · ${legsOf(d) === 2 ? '2 rundy' : '1 runda'} · własne dane`;
  } else if (!state.examples.length) label = 'Wczytywanie listy…';
  $('#picker-label').textContent = label;
  $('#picker-sub').textContent = sub;
  const dot = $('#picker-dot');
  dot.className = `pk-dot${opt?.status ? ` ${opt.status}` : ''}`;
  dot.hidden = !opt?.status;
  $('#picker-btn').title = opt?.title || 'Wybierz ligę (test jawny z pakietu)';
  if (picker.open) renderPickerList();
}

function renderPickerList() {
  const q = norm(picker.query.trim());
  const cur = pickerCurrent();
  picker.items = pickerOptions().filter((o) => !q || norm(o.search).includes(q));
  if (picker.active >= picker.items.length) picker.active = Math.max(0, picker.items.length - 1);
  let html = '';
  let group = null;
  picker.items.forEach((o, i) => {
    if (o.group !== group) { group = o.group; html += `<div class="pk-group" role="presentation">${esc(group)}</div>`; }
    html += `<div class="pk-item${i === picker.active ? ' active' : ''}${o.value === cur ? ' current' : ''}" role="option" id="pk-${i}"
      data-pk-index="${i}" aria-selected="${o.value === cur}"${o.title ? ` title="${esc(o.title)}"` : ''}>
      <span class="pk-dot${o.status ? ` ${o.status}` : ''}"${o.status ? '' : ' hidden'}></span>
      <strong>${esc(o.name)}</strong><span class="pk-desc">${esc(o.desc)}</span>
      ${o.value === cur ? icon('i-check', 'ico pk-check') : ''}</div>`;
  });
  $('#picker-list').innerHTML = html || '<div class="pk-empty">Brak testów pasujących do wyszukiwania.</div>';
  $('#picker-search').setAttribute('aria-activedescendant', picker.items.length ? `pk-${picker.active}` : '');
}

function pickerScrollActive() {
  $(`#pk-${picker.active}`)?.scrollIntoView({ block: 'nearest' });
}

function openPicker() {
  picker.open = true;
  picker.query = '';
  $('#picker-search').value = '';
  const cur = pickerCurrent();
  renderPickerList();
  picker.active = Math.max(0, picker.items.findIndex((o) => o.value === cur));
  renderPickerList();
  $('#picker-pop').hidden = false;
  $('#picker-btn').setAttribute('aria-expanded', 'true');
  $('#picker-search').focus();
  pickerScrollActive();
}

function closePicker(focusButton = false) {
  picker.open = false;
  $('#picker-pop').hidden = true;
  $('#picker-btn').setAttribute('aria-expanded', 'false');
  if (focusButton) $('#picker-btn').focus();
}

/* Wybór z listy: jak dawniej – wczytanie przykładu i automatyczne przeliczenie. */
async function pickExample(index) {
  const o = picker.items[index];
  if (!o) return;
  closePicker(true);
  if (await loadExample(o.value)) solve();
}

/* Opis wybranej ligi trafia do podpowiedzi „?” przy wyborze ligi (bez tekstu w widoku). */
function renderSource() {
  const base = 'Wybierz ligę z testów jawnych albo wczytaj własny plik JSON (ikona obok albo przeciągnięcie pliku na okno).';
  const d = state.data;
  const info = d ? `${leagueLine(d, true)}.` : '';
  $('#example-tip').dataset.tip = [state.description, info, base].filter(Boolean).join(' ');
  renderExampleSelect();
  renderLeague();
}

/* Jedna szara linijka: drużyny, rundy, kolejki i (gdy jest terminarz) mecze. */
function leagueLine(d, withMatches) {
  const n = teamsOf(d).length;
  const parts = [`${n} ${plural(n, 'drużyna', 'drużyny', 'drużyn')}`, legsOf(d) === 2 ? '2 rundy' : '1 runda', `${numRounds(d)} kolejek`];
  if (withMatches) parts.push(`${numMatches(d)} meczów`);
  if (d.mode === 'in_season' && playedRounds(d)) parts.push(`rozegrane 1–${playedRounds(d)}`);
  return parts.join(' · ');
}

function teamOptions(teams, value) {
  let html = '<option value="">— wybierz —</option>';
  if (value && !teams.includes(value)) html += `<option value="${esc(value)}" selected>${esc(value)} (nieznana)</option>`;
  for (const t of teams) html += `<option value="${esc(t)}"${t === value ? ' selected' : ''}>${esc(t)}</option>`;
  return html;
}

function homeOptions(a, b, home) {
  let html = '<option value="">dowolny</option>';
  for (const t of [a, b]) if (t) html += `<option value="${esc(t)}"${t === home ? ' selected' : ''}>${esc(t)}</option>`;
  if (home && home !== a && home !== b) html += `<option value="${esc(home)}" selected>${esc(home)} (spoza meczu)</option>`;
  return html;
}

function roundOptions(R, value) {
  let html = '';
  if (!Number.isInteger(value) || value < 1 || value > R) html += `<option value="" selected>${esc(value ?? '—')}</option>`;
  for (let r = 1; r <= R; r += 1) html += `<option value="${r}"${r === value ? ' selected' : ''}>${r}</option>`;
  return html;
}


function issueFlag(issues) {
  if (!issues || !issues.length) return '';
  const err = issues.some((x) => x.level === 'error');
  return `<span class="wish-flag ${err ? 'error' : 'warn'}" title="${esc(issues.map((x) => x.msg).join(' '))}">${icon('i-alert')}</span>`;
}

/* Wybory telewizji jako lista kart tylko do odczytu; klik otwiera edycję, kosz usuwa. */
function renderPairs() {
  const host = $('#pairs-list');
  const d = state.data;
  const v = state.validation || { issues: {} };
  const rows = listOf(d, 'security_pairs');
  $('#pairs-count').textContent = rows.length ? String(rows.length) : '';
  if (!d) { host.innerHTML = ''; return; }
  if (!rows.length) { host.innerHTML = '<li class="list-empty">Brak par bezpieczeństwa.</li>'; return; }
  host.innerHTML = rows.map((it, i) => {
    const item = it && typeof it === 'object' ? it : {};
    const [a = '?', b = '?'] = Array.isArray(item.teams) ? item.teams : [];
    const issues = v.issues[`security_pairs:${i}`];
    const cls = ['chip-item', state.conflictIds.has(item.id) && 'in-conflict', issues?.some((x) => x.level === 'error') && 'has-error'].filter(Boolean).join(' ');
    return `<li class="${cls}" data-id="${esc(item.id)}">
      <button class="chip-main" data-action="pair-edit" data-index="${i}" title="${esc(item.id)}: kliknij, aby zmienić">${esc(a)}<span class="chip-sep">↔</span>${esc(b)}${issueFlag(issues)}</button>
      <button class="chip-del" data-action="del-row" data-field="security_pairs" data-index="${i}" title="Usuń ${esc(item.id)}" aria-label="Usuń ${esc(item.id)}">${icon('i-x')}</button>
    </li>`;
  }).join('');
}

function renderTvList() {
  const host = $('#tv-list');
  const d = state.data;
  const v = state.validation || { issues: {} };
  const items = [];
  for (const field of TV_FIELDS) listOf(d, field).forEach((it, i) => items.push({ field, i, it: it && typeof it === 'object' ? it : {} }));
  items.sort((x, y) => (x.it.round ?? 0) - (y.it.round ?? 0));
  $('#tv-count').textContent = items.length ? String(items.length) : '';
  if (!d) { host.innerHTML = '<li class="list-empty">Wybierz ligę.</li>'; return; }
  if (!items.length) { host.innerHTML = '<li class="list-empty">Brak wyborów telewizji.</li>'; return; }
  host.innerHTML = items.map(({ field, i, it }) => {
    const [a = '?', b = '?'] = Array.isArray(it.teams) ? it.teams : [];
    const issues = v.issues[`${field}:${i}`];
    const cls = ['wish', state.conflictIds.has(it.id) && 'in-conflict', issues?.some((x) => x.level === 'error') && 'has-error'].filter(Boolean).join(' ');
    return `<li class="${cls}" data-id="${esc(it.id)}">
      <button class="wish-main" data-action="pick-edit" data-field="${field}" data-index="${i}" title="${esc(it.id)}: kliknij, aby zmienić">
        <span class="wish-round"><small>kol.</small>${esc(it.round ?? '?')}</span>
        <span class="wish-body"><span class="wish-teams">${esc(a)} – ${esc(b)}</span>
          <span class="wish-meta">${it.home ? `gosp. ${esc(it.home)}` : 'gosp. dowolny'} · ${esc(it.id)}${field === 'new_tv_picks' ? ' · nowy w sezonie' : ''}</span></span>
        ${issueFlag(issues)}
      </button>
      <button class="icon-btn" data-action="del-row" data-field="${field}" data-index="${i}" title="Usuń ${esc(it.id)}" aria-label="Usuń ${esc(it.id)}">${icon('i-trash')}</button>
    </li>`;
  }).join('');
}



function renderConditions() {
  state.validation = validate(state.data);
  renderTvList();
  renderPairs();
  renderOtherConditions();
  refreshIssues();
}

/* Stan przycisku „Przelicz terminarz”: błędy danych blokują, zmienione dane go wyróżniają. */
function refreshIssues() {
  const v = state.validation || validate(state.data);
  const errors = v.errors + (state.otherErrors || 0);
  const summary = $('#validation-summary');
  summary.textContent = state.data && errors
    ? `Popraw ${errors} ${plural(errors, 'błąd', 'błędy', 'błędów')} (pozycje z czerwonym znakiem).` : '';
  const btn = $('#solve-btn');
  btn.disabled = state.busy || !state.data || errors > 0;
  btn.classList.toggle('attention', !!state.result && state.stale && !state.busy);
  return v;
}

function syncJson() {
  if (!$('#json-dialog').open) $('#json-text').value = state.data ? prettyJson(state.data) : '';
  state.jsonDirty = false;
  $('#json-error').textContent = '';
}

// ============================================================ zmiany danych
function markStale() {
  if (state.result) state.stale = true;
  renderNotices();
  refreshIssues();
}


/* Po każdej zmianie danych: odświeżenie panelu i oznaczenie wyniku jako nieaktualnego. */
function afterStructuralChange(opts = {}) {
  renderSource();
  renderConditions();
  syncJson();
  markStale();
  if (state.result) renderReport();
  if (opts.flashId) flashItem(opts.flashId);
}

function flashItem(id) {
  const el = $(`#data-pane [data-id="${CSS.escape(id)}"]`);
  if (!el) return;
  el.closest('details')?.setAttribute('open', '');
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;  // restart animacji
  el.classList.add('flash');
}



function deleteRow(field, index) {
  const list = listOf(state.data, field);
  if (!list[index]) return;
  const [removed] = list.splice(index, 1);
  afterStructuralChange();
  toast(`Usunięto ${removed?.id || 'wiersz'}.`);
}

function deleteCondition(id) {
  const c = findCondition(state.data, id);
  if (!c) return;
  state.data[c.field].splice(c.index, 1);
  afterStructuralChange();
  toast(`Usunięto warunek ${id}.`);
}

/* Raport sprzeczności: usuń wskazany warunek i od razu przelicz. */
function removeConditionAndSolve(id) {
  const c = findCondition(state.data, id);
  if (!c) { toast(`Warunku ${id} nie ma już w danych.`, true); return; }
  state.undo = { ids: [id], text: `${KIND[c.field].label}: ${describeCondition(c.field, c.item)}`, data: clone(state.data) };
  state.data[c.field].splice(c.index, 1);
  afterStructuralChange();
  solve();
}

function undoRemoval() {
  if (!state.undo) return;
  const { ids, data } = state.undo;
  state.data = data;
  state.undo = null;
  afterStructuralChange();
  toast(`Przywrócono ${ids.length > 1 ? 'warunki' : 'warunek'} ${ids.join(', ')}.`);
  solve();
}

function revealCondition(id) {
  if (!$(`#data-pane [data-id="${CSS.escape(id)}"]`)) { toast(`Warunku ${id} nie ma na liście (zobacz surowe dane JSON).`, true); return; }
  flashItem(id);
}

function setData(data, name, description = '') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    toast('Dane testu muszą być obiektem JSON, np. {"teams": [...], "legs": 1, ...}.', true);
    return false;
  }
  Object.assign(state, {
    data, name, description,
    result: null, resultData: null, model: null, stale: false,
    conflictIds: new Set(), undo: null, search: '', matrixSort: null, view: 'schedule',
    baseline: null, diff: null, showDiff: true, gen: state.gen + 1, repair: null, season: null,
  });
  $('#team-search').value = '';
  Object.assign(refs, { round: 1, shown: null, drawn: null, res: null, key: null });
  att.before = null;
  closeListPop();
  closeTeamView();
  for (const id of ['pick-dialog', 'pair-dialog', 'json-dialog', 'season-dialog', 'withdraw-dialog']) if ($(`#${id}`).open) $(`#${id}`).close();
  renderAll();
  return true;
}

function applyJson() {
  let parsed;
  try {
    parsed = JSON.parse($('#json-text').value);
  } catch (e) {
    $('#json-error').textContent = `Niepoprawny JSON: ${e.message}`;
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    $('#json-error').textContent = 'Dane muszą być obiektem JSON.';
    return false;
  }
  $('#json-dialog').close();
  state.data = parsed;
  afterStructuralChange();
  return true;
}

// ============================================================ przeliczenie
let busyTimer = null;
let busyShowTimer = null;

function setBusy(on, limit, title = 'Przeliczam terminarz…') {
  state.busy = on;
  $('#busy-title').textContent = title;
  clearInterval(busyTimer);
  clearTimeout(busyShowTimer);
  const btn = $('#solve-btn');
  btn.classList.toggle('loading', on);
  if (on) {
    const t0 = performance.now();
    const tick = () => {
      const s = (performance.now() - t0) / 1000;
      $('#busy-sub').textContent = s <= limit
        ? `${fmtSeconds(s)} z limitu ${fmtSeconds(limit)}`
        : `${fmtSeconds(s)} · kończę i zapisuję najlepszy wynik…`;
      $('#progress-bar').style.width = `${Math.min(100, (100 * s) / limit)}%`;
      $('#solve-btn-label').textContent = `Liczę… ${fmtSeconds(s)}`;
    };
    tick();
    busyTimer = setInterval(tick, 100);
    busyShowTimer = setTimeout(() => { $('#busy').hidden = false; }, 150);  // bez migania przy szybkich wynikach
  } else {
    $('#busy').hidden = true;
    $('#solve-btn-label').textContent = 'Przelicz terminarz';
  }
  refreshIssues();
}

function currentLimit() {
  let limit = parseFloat($('#time-limit').value);
  if (!Number.isFinite(limit) || limit <= 0) limit = 10;
  limit = Math.min(300, Math.max(1, limit));
  $('#time-limit').value = String(limit);
  return limit;
}

/* POST z JSON; zawsze zwraca obiekt (przy błędzie: {status: 'ERROR', error, detail}). */
async function postJson(url, body) {
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });
    let payload = null;
    try { payload = await r.json(); } catch { payload = null; }
    if (r.ok && payload && typeof payload === 'object') return payload;
    return { status: 'ERROR', error: payload?.error || `Serwer odpowiedział kodem HTTP ${r.status}.`, detail: payload?.detail };
  } catch (err) {
    return { status: 'ERROR', error: 'Brak połączenia z serwerem aplikacji. Sprawdź, czy serwer jest uruchomiony.', detail: String(err) };
  }
}

/* Nowy wynik (z przeliczenia albo z naprawy): porównanie z poprzednim terminarzem i odświeżenie widoków. */
function applyResult(res, snapshot) {
  const prevStatus = state.result?.status;
  if (res.status === 'FEASIBLE') {
    const key = leagueKey(snapshot);
    state.diff = state.baseline && state.baseline.key === key ? computeDiff(state.baseline.matches, res.matches || []) : null;
    state.baseline = { key, matches: res.matches || [] };
    state.showDiff = true;
  } else {
    state.diff = null;
  }
  state.result = res;
  state.resultData = snapshot;
  state.stale = JSON.stringify(scheduleData(state.data)) !== JSON.stringify(scheduleData(snapshot));  // edycja w trakcie liczenia
  state.conflictIds = new Set(res.status === 'INFEASIBLE_PROVEN' ? (res.conflict || []) : []);
  state.repair = null;
  if (res.status !== 'FEASIBLE') state.view = 'report';
  else if (state.view === 'report' || prevStatus !== 'FEASIBLE') state.view = 'schedule';
  renderConditions();
  renderResult();
}

/* Dane bez pól, które nie wpływają na terminarz (kadra sędziów, miasta drużyn). */
function scheduleData(d) {
  const out = { ...(d || {}) };
  for (const k of REF_FIELDS) delete out[k];
  return out;
}

/* „Zmieniaj jak najmniej”: dane w trybie zmiany w sezonie bez rozegranych kolejek (albo z tymi,
 * które dane już mają), z poprzednim terminarzem jako punktem odniesienia. Solver najpierw
 * minimalizuje liczbę zmienionych meczów, a przy „Minimalizuj przerwy” potem przerwy. */
function stableRequest(d, prevMatches) {
  const q = clone(d);
  q.mode = 'in_season';
  q.previous_schedule = prevMatches.map((m) => ({ round: m.round, home: m.home, away: m.away }));
  q.played_rounds = playedRounds(d);
  const scored = Array.isArray(q.scored) ? q.scored.slice() : [];
  if (!scored.includes('K23')) scored.push('K23');
  q.scored = scored;
  return q;
}

async function solve(opts = {}) {
  if (state.busy) { state.pendingSolve = true; return; }
  if (!state.data) { toast('Najpierw wybierz przykład albo wczytaj plik.', true); return; }
  const v = validate(state.data);
  const nErr = v.errors + validateOther(state.data).errors.length;
  if (nErr) {
    toast(`Popraw ${nErr} ${plural(nErr, 'błąd', 'błędy', 'błędów')} w danych (pozycje z czerwonym znakiem).`, true);
    $('#data-pane .has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const limit = currentLimit();

  const snapshot = clone(state.data);
  const gen = state.gen;
  $('#toast').hidden = true;
  state.pendingSolve = false;
  const stable = !opts.fresh && $('#keep-stable').checked && state.baseline
    && state.baseline.key === leagueKey(snapshot) && state.baseline.matches.length > 0;
  const payload = stable ? stableRequest(snapshot, state.baseline.matches) : snapshot;
  setBusy(true, limit, stable ? 'Przeliczam, zmieniając jak najmniej…' : 'Przeliczam terminarz…');
  const res = await postJson('/api/solve', { data: payload, time_limit: limit, minimize_breaks: $('#minimize-breaks').checked });
  if (stable && res && typeof res === 'object') res.stable = true;
  setBusy(false);
  if (gen !== state.gen) {
    // W trakcie liczenia wczytano inne dane: ten wynik ich nie dotyczy.
    if (state.pendingSolve) solve();
    return;
  }
  state.pendingSolve = false;
  applyResult(res, snapshot);
  if (window.matchMedia('(max-width: 1100px)').matches) $('#result-pane').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ============================================================ porównanie z poprzednim wynikiem
/* Porównujemy tylko terminarze tej samej ligi (te same drużyny i liczba rund). */
function leagueKey(d) {
  return JSON.stringify([teamsOf(d).slice().sort(), legsOf(d)]);
}

const matchKey = (m) => `${m.round}|${m.home}|${m.away}`;

function venueText(c) {
  if (!c) return 'pauza';
  return c.home ? `u siebie z ${c.opp}` : `na wyjeździe u ${c.opp}`;
}

/* Mecz zmieniony: ta sama para gra w innej kolejce albo u innego gospodarza.
 * Komórka macierzy zmieniona: drużyna gra w tej kolejce z innym rywalem albo w innym miejscu. */
function computeDiff(prevMatches, matches) {
  const nowSet = new Set(matches.map(matchKey));
  const prevSet = new Set(prevMatches.map(matchKey));
  const prevByPair = new Map();
  for (const m of prevMatches) {
    const k = pairKey(m.home, m.away);
    if (!prevByPair.has(k)) prevByPair.set(k, []);
    prevByPair.get(k).push(m);
  }
  const matchKeys = new Set();
  const before = new Map();  // klucz nowego meczu -> poprzednie ustawienia tej pary
  for (const m of matches) {
    const k = matchKey(m);
    if (prevSet.has(k)) continue;
    matchKeys.add(k);
    before.set(k, (prevByPair.get(pairKey(m.home, m.away)) || []).filter((p) => !nowSet.has(matchKey(p))));
  }
  const cellsOf = (ms) => {
    const c = new Map();
    for (const m of ms) {
      c.set(`${m.home}|${m.round}`, { home: true, opp: m.away });
      c.set(`${m.away}|${m.round}`, { home: false, opp: m.home });
    }
    return c;
  };
  const prevCells = cellsOf(prevMatches);
  const nowCells = cellsOf(matches);
  const cells = new Map();  // "drużyna|kolejka" -> poprzedni stan komórki (null = pauza)
  for (const k of new Set([...prevCells.keys(), ...nowCells.keys()])) {
    const a = prevCells.get(k);
    const b = nowCells.get(k);
    if (!a || !b || a.home !== b.home || a.opp !== b.opp) cells.set(k, a || null);
  }
  return { count: matchKeys.size, total: matches.length, matchKeys, before, cells };
}

function diffActive() {
  return !!(state.diff && state.showDiff && state.result?.status === 'FEASIBLE');
}

// ============================================================ wynik: model
function buildModel(d, res) {
  const teams = teamsOf(d);
  const R = numRounds(d);
  const matches = res.matches || [];
  const byRound = Array.from({ length: R }, () => []);
  for (const m of matches) if (m.round >= 1 && m.round <= R) byRound[m.round - 1].push(m);

  const tvByMatch = new Map();
  const tvCells = new Set();
  for (const field of TV_FIELDS) {
    for (const p of listOf(d, field)) {
      if (!p || !Array.isArray(p.teams)) continue;
      const k = `${p.round}|${pairKey(p.teams[0], p.teams[1])}`;
      if (!tvByMatch.has(k)) tvByMatch.set(k, []);
      tvByMatch.get(k).push(p);
      for (const t of p.teams) tvCells.add(`${t}|${p.round}`);
    }
  }

  let grid = res.home_away?.grid;
  if (!grid) {
    grid = Object.fromEntries(teams.map((t) => [t, Array(R).fill('-')]));
    for (const m of matches) {
      if (grid[m.home]) grid[m.home][m.round - 1] = 'H';
      if (grid[m.away]) grid[m.away][m.round - 1] = 'A';
    }
  }
  // Przerwa w kolejce r (indeks od 0): ten sam status co w kolejce r-1; pauza przerywa serię.
  const isBreak = (t, i) => i > 0 && grid[t]?.[i] !== '-' && grid[t]?.[i] === grid[t]?.[i - 1];
  const breaks = {};
  const longestBy = {};
  const roundBreaks = Array(R).fill(0);
  let longest = 0;
  for (const t of teams) {
    breaks[t] = 0;
    longestBy[t] = 0;
    let run = 0;
    for (let i = 0; i < R; i += 1) {
      if (grid[t]?.[i] === '-') run = 0;
      else run = isBreak(t, i) ? run + 1 : 1;
      longestBy[t] = Math.max(longestBy[t], run);
      if (isBreak(t, i)) { breaks[t] += 1; roundBreaks[i] += 1; }
    }
    longest = Math.max(longest, longestBy[t]);
  }
  const opp = Object.fromEntries(teams.map((t) => [t, {}]));
  for (const m of matches) {
    if (opp[m.home]) opp[m.home][m.round] = m.away;
    if (opp[m.away]) opp[m.away][m.round] = m.home;
  }
  let changed = null;
  if (d.mode === 'in_season' && Array.isArray(d.previous_schedule)) {
    const prev = new Set(d.previous_schedule.map((m) => `${m.round}|${m.home}|${m.away}`));
    changed = new Set(matches.map((m) => `${m.round}|${m.home}|${m.away}`).filter((k) => !prev.has(k)));
  }
  return {
    teams, R, legs: legsOf(d), perLeg: roundsPerLeg(d), matches, byRound, tvByMatch, tvCells,
    grid, isBreak, breaks, roundBreaks, longest, longestBy,
    totalBreaks: Object.values(breaks).reduce((s, x) => s + x, 0),
    opp, played: playedRounds(d), changed, mirrorFixed: new Set(mirrorFixedRounds(d, playedRounds(d))),
    maxBreaks: Number.isInteger(d.max_breaks_per_team) ? d.max_breaks_per_team : null,
  };
}

/* Niezależna kontrola wyniku po stronie przeglądarki: każdy warunek z danych i reguły ligi. */
function checkSchedule(d, m) {
  const venue = (t, r) => m.grid[t]?.[r - 1];
  const rounds = Array.from({ length: m.R }, (_, i) => i + 1);
  const findMatch = (a, b, r) => m.byRound[r - 1]?.find((x) => pairKey(x.home, x.away) === pairKey(a, b));
  const roundsOf = (a, b) => m.matches.filter((x) => pairKey(x.home, x.away) === pairKey(a, b)).map((x) => x.round);
  const conds = [];
  for (const { field, item: it } of allConditions(d)) {
    if (!it || typeof it !== 'object') continue;
    const t = Array.isArray(it.teams) ? it.teams : [];
    let ok = true;
    let note = '';
    if (TV_FIELDS.includes(field)) {
      const x = findMatch(t[0], t[1], it.round);
      ok = !!x && (!it.home || x.home === it.home);
      note = x ? `W terminarzu: ${x.home} – ${x.away}, kolejka ${it.round}` : `Brak meczu w kolejce ${it.round}`;
    } else if (field === 'security_pairs') {
      const bad = rounds.filter((r) => venue(t[0], r) === 'H' && venue(t[1], r) === 'H');
      ok = !bad.length;
      note = ok ? 'Nigdy obie u siebie w tej samej kolejce' : `Obie u siebie w kolejkach ${bad.join(', ')}`;
    } else if (field === 'security_groups') {
      const bad = rounds.filter((r) => t.filter((x) => venue(x, r) === 'H').length > it.max_home);
      ok = !bad.length;
      note = ok ? `W każdej kolejce najwyżej ${it.max_home} u siebie` : `Za dużo gospodarzy w kolejkach ${bad.join(', ')}`;
    } else if (field === 'home_forbidden') {
      const bad = (it.rounds || []).filter((r) => venue(it.team, r) === 'H');
      ok = !bad.length;
      note = ok ? 'We wskazanych kolejkach nie gra u siebie' : `Gra u siebie w kolejkach ${bad.join(', ')}`;
    } else if (field === 'home_required') {
      const bad = (it.rounds || []).filter((r) => venue(it.team, r) !== 'H');
      ok = !bad.length;
      note = ok ? 'We wskazanych kolejkach gra u siebie' : `Nie gra u siebie w kolejkach ${bad.join(', ')}`;
    } else if (field === 'forbidden_match') {
      const bad = (it.rounds || []).filter((r) => findMatch(t[0], t[1], r));
      ok = !bad.length;
      note = ok ? `Mecz w kolejce ${roundsOf(t[0], t[1]).join(', ') || '—'}` : `Mecz odbywa się w kolejce ${bad.join(', ')}`;
    } else if (field === 'separated_matches') {
      const [m1 = [], m2 = []] = it.matches || [];
      const r1 = roundsOf(m1[0], m1[1]);
      const r2 = roundsOf(m2[0], m2[1]);
      const gap = Math.min(...r1.flatMap((a) => r2.map((b) => Math.abs(a - b))));
      ok = gap >= it.min_gap;
      note = `Kolejki ${r1.join(', ')} i ${r2.join(', ')} · odstęp ${Number.isFinite(gap) ? gap : '—'}`;
    }
    conds.push({ id: it.id, field, text: describeCondition(field, it), ok, note });
  }

  const rules = [];
  const perRoundOk = m.byRound.every((ms) => {
    const seen = ms.flatMap((x) => [x.home, x.away]);
    return new Set(seen).size === seen.length && ms.length === Math.floor(m.teams.length / 2);
  });
  rules.push({ code: 'H2', title: 'Każda drużyna gra raz w każdej kolejce', ok: perRoundOk, note: `${m.R} kolejek po ${Math.floor(m.teams.length / 2)} mecze` });
  if (d.mode !== 'in_season') {
    const counts = new Map();
    for (const x of m.matches) {
      const k = m.legs === 2 ? `${x.home}|${x.away}` : pairKey(x.home, x.away);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const ok = m.matches.length === numMatches(d) && [...counts.values()].every((c) => c === 1);
    rules.push({ code: 'H3', title: 'Każda para gra właściwą liczbę razy', ok, note: `${m.matches.length} meczów w sezonie` });
  }
  rules.push({ code: 'H6', title: `Seria najwyżej ${maxStreak(d)} ${plural(maxStreak(d), 'mecz', 'mecze', 'meczów')} u siebie albo na wyjeździe`, ok: m.longest <= maxStreak(d), note: `Najdłuższa seria w terminarzu: ${m.longest}` });
  if (m.legs === 2 && d.mode !== 'in_season') {
    const set = new Set(m.matches.map((x) => `${x.round}|${x.home}|${x.away}`));
    const ok = m.matches.filter((x) => x.round <= m.perLeg).every((x) => set.has(`${x.round + m.perLeg}|${x.away}|${x.home}`));
    rules.push({ code: 'K1', title: 'Lustro: wiosna powtarza jesień z zamienionymi gospodarzami', ok, note: `Runda 2 = kolejki ${m.perLeg + 1}–${m.R}` });
  }
  if (m.maxBreaks !== null) {
    const worst = Math.max(0, ...Object.values(m.breaks));
    rules.push({ code: 'K7', title: `Najwyżej ${m.maxBreaks} ${plural(m.maxBreaks, 'przerwa', 'przerwy', 'przerw')} na drużynę`, ok: worst <= m.maxBreaks, note: `Najwięcej przerw jednej drużyny: ${worst}` });
  }
  return { conds, rules };
}

// ============================================================ wynik: renderowanie
function statusInfo() {
  const res = state.result;
  if (!state.data && !res) return { cls: 'idle', icon: 'i-file', title: 'Wybierz ligę', sub: '' };
  if (!res) return { cls: 'idle', icon: 'i-refresh', title: 'Nie przeliczono', sub: '' };
  switch (res.status) {
    case 'FEASIBLE': return { cls: 'ok', icon: 'i-check', title: 'Terminarz ułożony', sub: '' };
    case 'INFEASIBLE_PROVEN': return { cls: 'bad', icon: 'i-x', title: 'Terminarza nie da się ułożyć', sub: 'sprzeczne warunki – zobacz raport' };
    case 'UNKNOWN': return { cls: 'warn', icon: 'i-clock', title: 'Nie rozstrzygnięto w limicie czasu', sub: 'zwiększ limit w Ustawieniach' };
    case 'INVALID_INPUT': return { cls: 'bad', icon: 'i-alert', title: 'Błędne dane', sub: 'szczegóły w raporcie' };
    default: return { cls: 'bad', icon: 'i-alert', title: 'Błąd liczenia', sub: 'szczegóły w raporcie' };
  }
}

/* Pasek podsumowania: status i najważniejsze liczby; reszta jako szara linijka. */
function renderSummary() {
  const res = state.result;
  const d = res ? state.resultData : state.data;
  const st = statusInfo();
  const feasible = res?.status === 'FEASIBLE';
  const elapsed = res?.elapsed_seconds ?? res?.server_seconds;
  let line = d ? leagueLine(d, !res || feasible) : '';
  if (st.cls !== 'ok' && st.sub) line = line ? `${st.sub} · ${line}` : st.sub;
  const metric = (value, label, cls = '', extra = '') => `<div class="metric ${cls}"><span class="m-value">${value}</span><span class="m-label">${label}</span>${extra}</div>`;
  const metrics = [];
  if (state.model) {
    const b = state.model.totalBreaks;
    metrics.push(metric(b, `${plural(b, 'przerwa', 'przerwy', 'przerw')} ${tip(`Łączna liczba przerw w terminarzu. ${TIPS.breaks}`, 'tip-right')}`, 'accent'));
  }
  const diff = feasible ? state.diff : null;
  if (diff) {
    const kept = diff.total - diff.count;
    const t = `${TIPS.diff}${res.stable ? ` Zachowano ${kept} z ${diff.total} meczów poprzedniego terminarza.` : ''}`;
    metrics.push(metric(`${diff.count}<small>/${diff.total}</small>`, `zmienionych meczów ${tip(t, 'tip-right')}`, `chg${state.showDiff ? '' : ' off'}`,
      diff.count ? `<button class="icon-btn eye" data-action="toggle-diff" title="${state.showDiff ? 'Ukryj zmiany' : 'Pokaż zmiany'}" aria-label="${state.showDiff ? 'Ukryj zmiany' : 'Pokaż zmiany'}">${icon(state.showDiff ? 'i-eye-off' : 'i-eye')}</button>` : ''));
  }
  if (res && elapsed != null) metrics.push(metric(fmtSeconds(elapsed), 'czas obliczeń'));
  $('#summary').innerHTML = `
    <div class="sum-status ${st.cls}">
      <span class="status-badge">${icon(st.icon)}</span>
      <div class="sum-text"><div class="status-title">${st.title}</div><div class="sum-line">${esc(line)}</div></div>
    </div>
    <div class="sum-metrics">${metrics.join('')}</div>`;
}

/* Nazwa drużyny, którą można kliknąć, aby otworzyć „Sezon drużyny”. */
function teamLink(t, cls = '') {
  return `<span class="team-link ${cls}" role="button" tabindex="0" data-action="team" data-team="${esc(t)}" title="Sezon drużyny ${esc(t)}">${esc(t)}</span>`;
}

function renderNotices() {
  let html = '';
  if (state.stale) {
    html += `<div class="notice warn">${icon('i-alert')}<span class="grow">Dane zmieniono po ostatnim przeliczeniu – wynik poniżej dotyczy poprzednich danych.</span>
      <button class="btn btn-small btn-primary" data-action="solve">${icon('i-refresh')}Przelicz teraz</button></div>`;
  }
  if (state.undo) {
    const many = state.undo.ids.length > 1;
    html += `<div class="notice info">${icon('i-info')}<span class="grow">Usunięto ${many ? 'warunki' : 'warunek'} <strong>${esc(state.undo.ids.join(', '))}</strong> (${esc(state.undo.text)}).</span>
      <button class="btn btn-small btn-secondary" data-action="undo">${icon('i-undo')}Przywróć i przelicz</button></div>`;
  }
  if (state.result?.source === 'repair' && !state.stale) {
    html += `<div class="notice info">${icon('i-wand')}<span class="grow">Terminarz pochodzi z propozycji naprawy (bez minimalizacji przerw).</span>
      <button class="btn btn-small btn-secondary" data-action="solve-fresh">${icon('i-refresh')}Przelicz, aby zmniejszyć liczbę przerw</button></div>`;
  }
  const w = state.result?.withdraw;
  if (state.result?.source === 'withdraw' && w && !state.stale) {
    html += `<div class="notice info">${icon('i-ban')}<span class="grow">Terminarz po wycofaniu: <strong>${esc(w.teams.join(', '))}</strong> po kolejce ${w.after} – odwołane mecze: ${w.cancelled}, przesunięte: ${w.changes}${w.changes ? ' (wyróżnione)' : ''}.
      „Przelicz terminarz” wraca do pełnej ligi.</span></div>`;
  }
  $('#notices').innerHTML = html;
}

function searchMatches() {
  const q = norm(state.search.trim());
  if (!q || !state.model) return new Set();
  return new Set(state.model.teams.filter((t) => norm(t).includes(q)));
}

function renderSchedule() {
  const m = state.model;
  const hl = searchMatches();
  const diffOn = diffActive();
  const order = new Map(m.teams.map((t, i) => [t, i]));
  let html = `<div class="${hl.size ? 'highlighting' : ''}">`;
  for (let leg = 0; leg < m.legs; leg += 1) {
    const from = leg * m.perLeg + 1;
    const to = (leg + 1) * m.perLeg;
    if (m.legs === 2) html += `<div class="leg-title">Runda ${leg + 1} · ${leg === 0 ? 'jesień' : 'wiosna'}</div>`;
    html += '<div class="rounds-grid">';
    for (let r = from; r <= to; r += 1) {
      const tvOf = (x) => m.tvByMatch.get(`${r}|${pairKey(x.home, x.away)}`) || [];
      const ms = m.byRound[r - 1].slice()
        .sort((x, y) => (tvOf(y).length > 0) - (tvOf(x).length > 0) || order.get(x.home) - order.get(y.home));
      const playing = new Set(ms.flatMap((x) => [x.home, x.away]));
      const byes = m.teams.filter((t) => !playing.has(t));
      const played = r <= m.played;
      const fixed = m.mirrorFixed.has(r);
      const isDiff = (x) => diffOn && state.diff.matchKeys.has(matchKey(x));
      const diffCount = ms.filter(isDiff).length;
      const hasHl = ms.some((x) => hl.has(x.home) || hl.has(x.away)) || byes.some((t) => hl.has(t));
      const lock = played ? 'rozegrana' : fixed ? `lustro rozegranej kolejki ${r - m.perLeg}` : '';
      html += `<article class="round-card${hasHl ? ' has-hl' : ''}${played || fixed ? ' played' : ''}" data-round="${r}">
        <header class="round-head"><h4>Kolejka ${r}</h4><span class="r-meta">
          ${diffCount ? `<span class="r-chg" title="Zmienione mecze w tej kolejce">${diffCount} ${plural(diffCount, 'zmiana', 'zmiany', 'zmian')}</span>` : ''}
          ${lock ? `<span class="r-lock" title="${esc(lock)}">${icon('i-lock')}</span>` : ''}</span></header><ul class="matches">`;
      for (const x of ms) {
        const tv = tvOf(x);
        const chg = isDiff(x);
        const isChanged = !diffOn && m.changed && !played && m.changed.has(matchKey(x));
        const cls = ['match', tv.length && 'tv', (hl.has(x.home) || hl.has(x.away)) && 'hl', (chg || isChanged) && 'diff'].filter(Boolean).join(' ');
        let title = `${x.home} (gospodarz) – ${x.away} (gość)`;
        if (tv.length) title += ` · wybór telewizji ${tv.map((p) => p.id).join(', ')}`;
        if (chg) {
          const before = state.diff.before.get(matchKey(x)) || [];
          title += ` · zmiana, wcześniej: ${before.map((p) => `kolejka ${p.round}, ${p.home} – ${p.away}`).join('; ') || 'inaczej'}`;
        }
        html += `<li class="${cls}" title="${esc(title)}">${teamLink(x.home, 'home')}<span class="sep">–</span>${teamLink(x.away, 'away')}
          <span class="marks">${tv.length ? `<span class="mk-tv">${icon('i-tv')}</span>` : ''}${chg || isChanged ? '<span class="mk-chg"></span>' : ''}</span></li>`;
      }
      for (const t of byes) html += `<li class="match bye${hl.has(t) ? ' hl' : ''}">pauza: ${teamLink(t)}</li>`;
      html += '</ul></article>';
    }
    html += '</div>';
  }
  html += '</div>';
  $('#panel-schedule').innerHTML = html;
}

function renderMatrix() {
  const m = state.model;
  const hl = searchMatches();
  const diffOn = diffActive();
  const legStart = (r) => (m.legs === 2 && r === m.perLeg + 1 ? ' leg-start' : '');
  let teams = m.teams.slice();
  if (state.matrixSort) {
    const dir = state.matrixSort === 'desc' ? -1 : 1;
    teams.sort((a, b) => dir * (m.breaks[a] - m.breaks[b]) || m.teams.indexOf(a) - m.teams.indexOf(b));
  }
  const sortIcon = state.matrixSort === 'desc' ? 'i-sort-down' : state.matrixSort === 'asc' ? 'i-sort-up' : 'i-sort';
  let html = `<div class="legend">
    <span><span class="sw h">H</span>u siebie</span>
    <span><span class="sw a">A</span>na wyjeździe</span>
    <span><span class="sw bye">–</span>pauza</span>
    <span><span class="sw pair"><i></i><i></i></span>przerwa ${tip(TIPS.breaks)}</span>
    <span><span class="sw tvdot"></span>mecz z wyboru telewizji</span>
    ${diffOn ? '<span><span class="sw chgsw"></span>zmiana względem poprzedniego wyniku</span>' : ''}
  </div>`;
  html += `<div class="matrix-wrap"><table class="matrix"><thead><tr><th class="team">Drużyna</th>`;
  for (let r = 1; r <= m.R; r += 1) html += `<th class="c${legStart(r)}" title="Kolejka ${r}">${r}</th>`;
  html += `<th class="num" title="Mecze u siebie">Dom</th><th class="num" title="Mecze na wyjeździe">Wyjazd</th>
    <th class="num"><button class="sort-btn${state.matrixSort ? ' active' : ''}" data-action="sort-breaks" title="Sortuj według liczby przerw">Przerwy${icon(sortIcon)}</button></th>
    </tr></thead><tbody>`;
  for (const t of teams) {
    const row = m.grid[t] || [];
    html += `<tr${hl.has(t) ? ' class="hl"' : ''}><th class="team" scope="row">${teamLink(t)}</th>`;
    for (let r = 1; r <= m.R; r += 1) {
      const v = row[r - 1] || '-';
      const brk = m.isBreak(t, r - 1);
      const brkNext = r < m.R && m.isBreak(t, r);
      const opp = m.opp[t][r];
      const chg = diffOn && state.diff.cells.has(`${t}|${r}`);
      const cls = ['cell', v === 'H' ? 'h' : v === 'A' ? 'a' : 'bye', brk && 'brk', (brk || brkNext) && 'in-brk',
        m.tvCells.has(`${t}|${r}`) && 'tvc', r <= m.played && 'played', chg && 'chg'].filter(Boolean).join(' ');
      let title = `Kolejka ${r}: ${v === 'H' ? `u siebie, rywal ${opp}` : v === 'A' ? `na wyjeździe u ${opp}` : 'pauza'}`;
      if (brk) title += ` · PRZERWA: drugi mecz z rzędu ${v === 'H' ? 'u siebie' : 'na wyjeździe'}`;
      if (chg) title += ` · ZMIANA, wcześniej: ${venueText(state.diff.cells.get(`${t}|${r}`))}`;
      html += `<td class="c${legStart(r)}"><span class="${cls}" title="${esc(title)}">${v === '-' ? '–' : v}</span></td>`;
    }
    const b = m.breaks[t];
    const bcls = b === 0 ? 'b0' : m.maxBreaks !== null && b > m.maxBreaks ? 'bhi' : '';
    html += `<td class="num">${row.filter((x) => x === 'H').length}</td><td class="num">${row.filter((x) => x === 'A').length}</td>
      <td class="num bcount ${bcls}">${b}</td></tr>`;
  }
  html += '</tbody><tfoot><tr><th class="team" scope="row">Przerwy w kolejce</th>';
  for (let r = 1; r <= m.R; r += 1) html += `<td class="c${legStart(r)}">${m.roundBreaks[r - 1] || ''}</td>`;
  html += `<td class="num"></td><td class="num"></td><td class="num bcount" title="Łączna liczba przerw">${m.totalBreaks}</td></tr></tfoot></table></div>`;
  $('#panel-matrix').innerHTML = html;
}

function condCard(id, field, text, actions, extraCls = '') {
  const k = KIND[field] || { label: 'Reguła ligi', icon: 'i-info', cls: 'kind-rule' };
  return `<li class="cond-card ${extraCls}">
    <span class="kind-ico ${k.cls}">${icon(k.icon)}</span>
    <div><div class="cond-top"><span class="cond-id">${esc(id)}</span><span class="cond-kind">${esc(k.label)}</span></div>
      <div class="cond-text">${esc(text)}</div></div>
    <div class="cond-actions">${actions}</div></li>`;
}

function renderReport() {
  const res = state.result;
  const host = $('#panel-report');
  if (!res) { host.innerHTML = ''; return; }
  const d = state.resultData;
  const hero = (cls, ico, title, body) => `<div class="hero ${cls}"><span class="hero-ico">${icon(ico)}</span><div><h3>${title}</h3>${body}</div></div>`;
  let html = '';

  if (res.status === 'INFEASIBLE_PROVEN') {
    const ids = res.conflict || [];
    const condIds = ids.filter((id) => !RULE_CODES.has(id));
    const total = allConditions(d).length;
    const details = new Map((res.conflict_details || []).map((x) => [x.id, x.text]));
    html += hero('bad', 'i-alert', 'Tego terminarza nie da się ułożyć',
      `<p>Solver udowodnił, że żaden terminarz nie spełnia jednocześnie wszystkich warunków${condIds.length
        ? `. Sprzeczność tworzy ${condIds.length} ${plural(condIds.length, 'warunek', 'warunki', 'warunków')} z ${total}.` : '.'}</p>`);
    if (!ids.length) {
      html += `<div class="explain">${icon('i-info')}<span>Solver nie wskazał konkretnych warunków. Sprzeczność może wynikać z samych reguł ligi
        (np. limitu serii albo lustra) albo zabrakło czasu na analizę – zwiększ limit czasu i przelicz ponownie.</span></div>`;
    } else {
      html += `<div class="explain">${icon('i-info')}<span><strong>Te warunki razem się wykluczają; usunięcie dowolnego z nich pozwala ułożyć terminarz.</strong>
        To zbiór nieredukowalny ${tip(TIPS.irreducible)}.${total > condIds.length ? ` Pozostałe warunki (${total - condIds.length}) nie biorą udziału w sprzeczności.` : ''}</span></div>`;
      html += '<div class="section-title">Warunki w sprzeczności</div><ul class="cond-list">';
      for (const id of ids) {
        if (RULE_CODES.has(id)) {
          html += condCard(id, null, RULE_LABELS[id] || id, '');
          continue;
        }
        const c = findCondition(d, id);
        const text = details.get(id) || (c ? describeCondition(c.field, c.item) : id);
        const present = !!findCondition(state.data, id);
        html += condCard(id, c?.field, text, `
          <button class="link-btn" data-action="reveal" data-id="${esc(id)}"${present ? '' : ' disabled'}>Pokaż w danych</button>
          <button class="btn btn-small btn-danger" data-action="remove-cond" data-id="${esc(id)}"${present ? '' : ' disabled'}>${icon('i-trash')}Usuń i przelicz</button>`, 'conflict');
      }
      html += '</ul>';
    }
    html += repairSectionHtml(d);
  } else if (res.status === 'FEASIBLE' && state.model) {
    const { conds, rules } = checkSchedule(d, state.model);
    const failed = [...conds, ...rules].filter((x) => !x.ok).length;
    html += hero(failed ? 'bad' : 'ok', failed ? 'i-alert' : 'i-check', failed ? 'Kontrola wykryła problem' : 'Terminarz spełnia wszystkie warunki',
      `<p>${failed ? `Niespełnione pozycje: ${failed}.` : `Niezależna kontrola wyniku: ${conds.length} ${plural(conds.length, 'warunek', 'warunki', 'warunków')} z danych i reguły ligi są spełnione.`}
       Łącznie przerw: <strong>${state.model.totalBreaks}</strong>.</p>`);
    const check = (ok, title, note) => `<li class="check${ok ? '' : ' fail'}"><span class="check-mark">${icon(ok ? 'i-check' : 'i-x')}</span>
      <div><div class="check-title">${title}</div><div class="check-note">${esc(note)}</div></div></li>`;
    html += '<div class="section-title">Reguły ligi</div><ul class="check-list">';
    html += rules.map((x) => check(x.ok, `<code>${x.code}</code>${esc(x.title)}`, x.note)).join('');
    html += '</ul>';
    if (conds.length) {
      html += '<div class="section-title">Warunki z danych</div><ul class="check-list">';
      html += conds.map((x) => check(x.ok, `<code>${esc(x.id)}</code>${esc(x.text)}`, x.note)).join('');
      html += '</ul>';
    }
  } else if (res.status === 'UNKNOWN') {
    html += hero('warn', 'i-clock', 'Nie rozstrzygnięto w limicie czasu',
      `<p>W ciągu ${fmtSeconds(res.time_limit)} solver nie znalazł terminarza ani nie udowodnił, że go nie ma.</p>
       <p style="margin-top:12px"><button class="btn btn-primary" data-action="retry-longer">${icon('i-refresh')}Przelicz z limitem ${Math.min(300, Math.round((res.time_limit || 10) * 3))} s</button></p>`);
  } else if (res.status === 'INVALID_INPUT') {
    const pl = res.reason_pl || res.reason || 'Nieznany powód.';
    html += hero('bad', 'i-alert', 'Błędne dane wejściowe',
      `<p>${esc(pl)}</p>${res.reason && res.reason !== pl ? `<span class="mono">Komunikat programu: ${esc(res.reason)}</span>` : ''}
       <p style="margin-top:10px">Popraw dane w panelu „Życzenia i ograniczenia” albo w surowych danych JSON (Ustawienia) i przelicz ponownie.</p>`);
  } else {
    html += hero('bad', 'i-alert', 'Błąd podczas liczenia',
      `<p>${esc(res.error || 'Nieoczekiwana odpowiedź serwera.')}</p>${res.detail ? `<span class="mono">${esc(res.detail)}</span>` : ''}`);
  }
  host.innerHTML = html;
}

// ============================================================ propozycja naprawy (K21)
function repairSectionHtml(d) {
  const rp = state.repair;
  let body;
  if (!rp) {
    body = `<p class="repair-lead">Solver wskaże najmniejszą liczbę wyborów telewizji i par bezpieczeństwa, których usunięcie pozwala
      ułożyć terminarz, razem z gotowym terminarzem.</p>
      <button class="btn btn-primary" data-action="find-repair">${icon('i-wand')}Znajdź najmniejszą naprawę</button>`;
  } else if (rp.status === 'REPAIRED') {
    const n = rp.remove.length;
    const cards = (rp.remove_details || rp.remove.map((id) => ({ id, text: id })))
      .map((x) => condCard(x.id, findCondition(d, x.id)?.field, x.text, '', 'repair')).join('');
    body = `<div class="repair-head"><span class="repair-title">Wystarczy usunąć ${n} ${plural(n, 'warunek', 'warunki', 'warunków')}</span>
        ${rp.optimal ? `<span class="badge badge-ok">${icon('i-check')}najmniejsza możliwa</span>` : '<span class="badge badge-muted">dobra, bez dowodu, że najmniejsza</span>'}</div>
      <ul class="cond-list">${cards}</ul>
      <p class="view-note">Po ich usunięciu terminarz istnieje: ${(rp.matches || []).length} meczów, przerwy: ${rp.penalties?.breaks ?? '—'}.</p>
      <div class="repair-actions">
        <button class="btn btn-primary" data-action="apply-repair">${icon('i-check')}Zastosuj naprawę</button>
        <button class="btn btn-ghost" data-action="find-repair">${icon('i-refresh')}Szukaj ponownie</button>
      </div>`;
  } else {
    const msg = rp.reason_pl || rp.reason || rp.error || 'Nie udało się znaleźć naprawy.';
    body = `<div class="explain">${icon('i-info')}<span>${esc(msg)}</span></div>
      <button class="btn btn-secondary" data-action="find-repair">${icon('i-refresh')}Spróbuj ponownie</button>`;
  }
  return `<div class="repair-box"><div class="section-title">${icon('i-wand')}Propozycja naprawy
    ${tip('Usuwać można tylko wybory telewizji i pary bezpieczeństwa; każdy usunięty warunek kosztuje 1. Szukamy naprawy o najmniejszym koszcie.')}</div>${body}</div>`;
}

async function findRepair() {
  if (state.busy || state.result?.status !== 'INFEASIBLE_PROVEN') return;
  const limit = currentLimit();
  const snapshotJson = JSON.stringify(state.resultData);
  const gen = state.gen;
  setBusy(true, limit, 'Szukam najmniejszej naprawy…');
  const res = await postJson('/api/repair', { data: state.resultData, time_limit: limit });
  setBusy(false);
  if (gen === state.gen && JSON.stringify(state.resultData) === snapshotJson) {
    state.repair = res;
    renderReport();
    $('.repair-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  runPendingSolve();
}

/* „Zastosuj naprawę”: usuwa wskazane warunki z danych i od razu pokazuje terminarz z odpowiedzi. */
function applyRepair() {
  const rp = state.repair;
  if (!rp || rp.status !== 'REPAIRED' || !state.resultData) return;
  const before = clone(state.data);
  const fixed = clone(state.resultData);
  for (const id of rp.remove) {
    const c = findCondition(fixed, id);
    if (c) fixed[c.field].splice(c.index, 1);
  }
  state.data = fixed;
  state.undo = { ids: rp.remove.slice(), text: 'propozycja naprawy', data: before };
  afterStructuralChange();
  applyResult({
    status: 'FEASIBLE', matches: rp.matches, penalties: rp.penalties, home_away: rp.home_away,
    elapsed_seconds: rp.server_seconds, source: 'repair',
  }, clone(fixed));
  $('#result-pane').scrollTo({ top: 0, behavior: 'smooth' });
  toast(`Usunięto ${rp.remove.join(', ')} – terminarz ułożony.`);
}

function runPendingSolve() {
  if (state.pendingSolve && !state.busy) {
    state.pendingSolve = false;
    solve();
  }
}

// ============================================================ „Gdzie telewizja może wybrać mecz?”




// ============================================================ wybór telewizji: formularz w oknie
function openPickForm(field = 'tv_picks', index = null) {
  const d = state.data;
  if (!d) { toast('Najpierw wybierz ligę.', true); return; }
  const it = index !== null ? listOf(d, field)[index] : null;
  const [a = '', b = ''] = Array.isArray(it?.teams) ? it.teams : [];
  state.pickForm = {
    mode: it ? 'edit' : 'add', field, index,
    id: it?.id || nextId(d, field === 'new_tv_picks' ? 'NTV' : 'TV'),
    round: Number.isInteger(it?.round) ? it.round : Math.min(numRounds(d), playedRounds(d) + 1),
    a, b, home: it?.home || '', slots: null, slotsLoading: false, tried: false,
  };
  renderPickForm();
  $('#pick-dialog').showModal();
}

/* Dane z tym wyborem (nowym albo zmienionym) – do walidacji, zapisu i mapy możliwych kolejek. */
function pickTrial(withPick = true) {
  const pf = state.pickForm;
  const d = clone(state.data);
  if (!Array.isArray(d[pf.field])) d[pf.field] = [];
  const item = { id: pf.id, round: pf.round, teams: [pf.a, pf.b] };
  if (pf.home) item.home = pf.home;
  let index = pf.index;
  if (pf.mode === 'edit') {
    if (withPick) d[pf.field][index] = item; else d[pf.field].splice(index, 1);
  } else if (withPick) {
    d[pf.field].push(item);
    index = d[pf.field].length - 1;
  }
  return { d, item, key: `${pf.field}:${index}` };
}

function slotsGridHtml(res, action, selected = null) {
  const [a, b] = res.teams;
  const cell = (r, host) => {
    const v = r.home[host];
    const label = `Kolejka ${r.round}, gospodarz ${host}`;
    const sel = selected && selected.round === r.round && selected.home === host ? ' sel' : '';
    if (v === true) return `<td><button class="slot ok${sel}" data-action="${action}" data-round="${r.round}" data-home="${esc(host)}" title="${esc(label)}: można – kliknij, aby wybrać">${icon('i-plus')}</button></td>`;
    if (v === false) return `<td><span class="slot no" title="${esc(label)}: terminarz by nie istniał">${icon('i-x')}</span></td>`;
    return `<td><span class="slot unk" title="${esc(label)}: nie rozstrzygnięto w limicie czasu">?</span></td>`;
  };
  return `<div class="slots-wrap"><table class="slots"><thead><tr><th>Kolejka</th>${res.rounds.map((r) => `<th>${r.round}</th>`).join('')}</tr></thead><tbody>
      <tr><th><span class="muted">gosp.</span> ${esc(a)}</th>${res.rounds.map((r) => cell(r, a)).join('')}</tr>
      <tr><th><span class="muted">gosp.</span> ${esc(b)}</th>${res.rounds.map((r) => cell(r, b)).join('')}</tr>
    </tbody></table></div>
    <div class="slots-legend"><span><span class="slot ok mini"></span>można</span><span><span class="slot no mini"></span>terminarz by nie istniał</span><span><span class="slot unk mini"></span>nie rozstrzygnięto</span></div>`;
}

function renderPickForm() {
  const pf = state.pickForm;
  const d = state.data;
  if (!pf || !d) return;
  const teams = teamsOf(d);
  const R = numRounds(d);
  $('#pick-title').textContent = pf.mode === 'add' ? 'Nowy wybór' : `Zmień ${pf.id}`;
  const { d: trial, key } = pickTrial(true);
  const issues = (validate(trial).issues[key] || []).filter((x) => pf.tried || x.level === 'warn' || (pf.a && pf.b));
  const pairOk = pf.a && pf.b && pf.a !== pf.b;
  let slots;
  if (pf.slotsLoading) slots = '<div class="slots-busy"><span class="spinner sm"></span>Sprawdzam każdą kolejkę i gospodarza…</div>';
  else if (pf.slots?.status === 'OK') slots = slotsGridHtml(pf.slots, 'pick-slot', { round: pf.round, home: pf.home });
  else if (pf.slots) slots = `<div class="explain">${icon('i-info')}<span>${esc(pf.slots.reason_pl || pf.slots.reason || pf.slots.error || 'Nie udało się sprawdzić.')}</span></div>`;
  else slots = '';
  $('#pick-body').innerHTML = `
    <div class="form-grid">
      <label class="field"><span class="field-label">Kolejka</span><select id="pf-round">${roundOptions(R, pf.round)}</select></label>
      <label class="field"><span class="field-label">Drużyna A</span><select id="pf-a">${teamOptions(teams, pf.a)}</select></label>
      <label class="field"><span class="field-label">Drużyna B</span><select id="pf-b">${teamOptions(teams, pf.b)}</select></label>
      <label class="field"><span class="field-label">Gospodarz</span><select id="pf-home">${homeOptions(pf.a, pf.b, pf.home)}</select></label>
    </div>
    ${issues.length ? `<div class="form-issues">${issues.map((x) => `<div class="issue ${x.level}">${icon(x.level === 'error' ? 'i-alert' : 'i-info')}<span>${esc(x.msg)}</span></div>`).join('')}</div>` : ''}
    <div class="slots-box">
      <div class="slots-head">
        <button class="btn btn-small btn-tv" data-action="pick-slots"${pairOk && !pf.slotsLoading ? '' : ' disabled'}>${icon('i-grid')}Sprawdź możliwe kolejki</button>
        <span class="tip tip-right" tabindex="0" data-tip="Sprawdza, czy po dodaniu takiego wyboru telewizji terminarz nadal istnieje (przy obecnych warunkach). Kliknij zielone pole, aby od razu wybrać kolejkę i gospodarza.">?</span>
      </div>
      ${slots}
    </div>`;
  $('#pick-foot').innerHTML = `
    ${pf.mode === 'edit' ? `<button class="btn btn-ghost danger" data-action="pick-delete">${icon('i-trash')}Usuń</button>` : ''}
    <span class="grow"></span>
    <button class="btn btn-ghost" data-action="dialog-close">Anuluj</button>
    <button class="btn btn-primary" data-action="pick-save">${icon(pf.mode === 'add' ? 'i-plus' : 'i-check')}${pf.mode === 'add' ? 'Dodaj' : 'Zapisz'}</button>`;
}

function onPickChange(t) {
  const pf = state.pickForm;
  if (!pf) return;
  if (t.id === 'pf-round') pf.round = parseInt(t.value, 10);
  else if (t.id === 'pf-a' || t.id === 'pf-b') {
    pf[t.id === 'pf-a' ? 'a' : 'b'] = t.value;
    if (pf.home && pf.home !== pf.a && pf.home !== pf.b) pf.home = '';
    pf.slots = null;
  } else if (t.id === 'pf-home') pf.home = t.value;
  renderPickForm();
}

function savePick() {
  const pf = state.pickForm;
  if (!pf) return;
  pf.tried = true;
  const { d, item, key } = pickTrial(true);
  if ((validate(d).issues[key] || []).some((x) => x.level === 'error')) { renderPickForm(); return; }
  state.data = d;
  $('#pick-dialog').close();
  afterStructuralChange({ flashId: item.id });
  const [a, b] = item.teams;
  toast(`${pf.mode === 'add' ? 'Dodano' : 'Zmieniono'} ${item.id}: ${item.home ? `${item.home} – ${item.home === a ? b : a}` : `${a} – ${b}`}, kolejka ${item.round}. Kliknij „Przelicz terminarz”.`);
}

async function checkPickSlots() {
  const pf = state.pickForm;
  if (!pf || pf.slotsLoading || !pf.a || !pf.b || pf.a === pf.b) return;
  if (state.busy) { toast('Poczekaj, aż skończy się bieżące liczenie.', true); return; }
  const { d } = pickTrial(false);  // obecne warunki bez edytowanego wyboru
  const v = validate(d);
  if (v.errors) { toast(`Najpierw popraw ${v.errors} ${plural(v.errors, 'błąd', 'błędy', 'błędów')} w danych.`, true); return; }
  pf.slotsLoading = true;
  renderPickForm();
  const res = await postJson('/api/tv-slots', { data: d, teams: [pf.a, pf.b], time_limit: Math.max(5, currentLimit()) });
  if (state.pickForm !== pf) return;  // okno zamknięte w trakcie
  pf.slotsLoading = false;
  pf.slots = res;
  renderPickForm();
  runPendingSolve();
}

// ============================================================ para bezpieczeństwa: formularz w oknie
function openPairForm(index = null) {
  const d = state.data;
  if (!d) { toast('Najpierw wybierz ligę.', true); return; }
  const it = index !== null ? listOf(d, 'security_pairs')[index] : null;
  const [a = '', b = ''] = Array.isArray(it?.teams) ? it.teams : [];
  state.pairForm = { mode: it ? 'edit' : 'add', index, id: it?.id || nextId(d, 'B'), a, b, tried: false };
  renderPairForm();
  $('#pair-dialog').showModal();
}

function pairTrial() {
  const pf = state.pairForm;
  const d = clone(state.data);
  if (!Array.isArray(d.security_pairs)) d.security_pairs = [];
  const item = { id: pf.id, teams: [pf.a, pf.b] };
  let index = pf.index;
  if (pf.mode === 'edit') d.security_pairs[index] = item;
  else { d.security_pairs.push(item); index = d.security_pairs.length - 1; }
  return { d, item, key: `security_pairs:${index}` };
}

function renderPairForm() {
  const pf = state.pairForm;
  if (!pf || !state.data) return;
  const teams = teamsOf(state.data);
  $('#pair-title').textContent = pf.mode === 'add' ? 'Nowa para' : `Zmień ${pf.id}`;
  const { d, key } = pairTrial();
  const issues = (validate(d).issues[key] || []).filter((x) => pf.tried || (pf.a && pf.b));
  $('#pair-body').innerHTML = `
    <p class="form-lead">Te drużyny nie będą gospodarzami w tej samej kolejce.</p>
    <div class="form-grid two">
      <label class="field"><span class="field-label">Drużyna A</span><select id="pr-a">${teamOptions(teams, pf.a)}</select></label>
      <label class="field"><span class="field-label">Drużyna B</span><select id="pr-b">${teamOptions(teams, pf.b)}</select></label>
    </div>
    ${issues.length ? `<div class="form-issues">${issues.map((x) => `<div class="issue ${x.level}">${icon('i-alert')}<span>${esc(x.msg)}</span></div>`).join('')}</div>` : ''}`;
  $('#pair-foot').innerHTML = `
    ${pf.mode === 'edit' ? `<button class="btn btn-ghost danger" data-action="pair-delete">${icon('i-trash')}Usuń</button>` : ''}
    <span class="grow"></span>
    <button class="btn btn-ghost" data-action="dialog-close">Anuluj</button>
    <button class="btn btn-primary" data-action="pair-save">${icon(pf.mode === 'add' ? 'i-plus' : 'i-check')}${pf.mode === 'add' ? 'Dodaj' : 'Zapisz'}</button>`;
}

function savePair() {
  const pf = state.pairForm;
  if (!pf) return;
  pf.tried = true;
  const { d, item, key } = pairTrial();
  if ((validate(d).issues[key] || []).some((x) => x.level === 'error')) { renderPairForm(); return; }
  state.data = d;
  $('#pair-dialog').close();
  afterStructuralChange({ flashId: item.id });
  toast(`${pf.mode === 'add' ? 'Dodano' : 'Zmieniono'} parę ${item.id}: ${item.teams.join(' ↔ ')}.`);
}

function openJson() {
  $('#json-text').value = state.data ? prettyJson(state.data) : '';
  $('#json-error').textContent = '';
  $('#settings-block').open = false;
  $('#json-dialog').showModal();
}

// ============================================================ zmiana w trakcie sezonu (K23)
/* Kolejki, które po rozegraniu 1–N mogą się jeszcze zmienić. Przy dwóch rundach wiosna jest
 * lustrem jesieni, więc lustra rozegranych kolejek też są ustalone. */
function freeRounds(d, N) {
  const R = numRounds(d);
  const per = roundsPerLeg(d);
  const out = [];
  for (let r = N + 1; r <= R; r += 1) {
    if (legsOf(d) === 2 && r > per && r - per <= N) continue;
    out.push(r);
  }
  return out;
}

function mirrorFixedRounds(d, N) {
  if (legsOf(d) !== 2 || N <= 0) return [];
  const per = roundsPerLeg(d);
  return Array.from({ length: Math.min(N, per) }, (_, i) => per + 1 + i).filter((r) => r > N);
}

function openSeason() {
  const res = state.result;
  if (!res || res.status !== 'FEASIBLE' || !state.resultData) return;
  const d = state.resultData;
  const R = numRounds(d);
  const prevPlayed = playedRounds(d);
  const maxPlayed = legsOf(d) === 2 ? roundsPerLeg(d) - 1 : R - 1;
  state.season = {
    played: Math.min(maxPlayed, Math.max(prevPlayed + 1, Math.floor(roundsPerLeg(d) / 2))),
    tv: { round: 0, a: '', b: '', home: '' },
    closure: { team: '', rounds: new Set() },
    error: '',
  };
  renderSeason();
  $('#season-dialog').showModal();
}

function renderSeason() {
  const host = $('#season-body');
  const d = state.resultData;
  const se = state.season;
  if (!d || !se) return;
  const R = numRounds(d);
  const teams = teamsOf(d);
  const N = se.played;
  const later = freeRounds(d, N);
  const fixedMirror = mirrorFixedRounds(d, N);
  const maxPlayed = legsOf(d) === 2 ? roundsPerLeg(d) - 1 : R - 1;
  if (!later.includes(se.tv.round)) se.tv.round = later[0];
  for (const r of [...se.closure.rounds]) if (!later.includes(r)) se.closure.rounds.delete(r);
  const teamOpts = (v, empty = '— drużyna —') => `<option value="">${empty}</option>${teams.map((t) => `<option value="${esc(t)}"${t === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}`;
  host.innerHTML = `
    <p class="season-lead">Rozegrane kolejki zostają bez zmian. Solver układa resztę sezonu tak, aby zmienić
      <strong>jak najmniej meczów</strong> względem obecnego terminarza; zmienione mecze zobaczysz na pomarańczowo.
      ${fixedMirror.length ? `Wiosna pozostaje lustrem jesieni, więc kolejki ${fixedMirror[0]}–${fixedMirror[fixedMirror.length - 1]}
        (lustro rozegranych) też są ustalone; zmieniać można kolejki ${later.join(', ')}.` : ''}</p>
    <label class="field">
      <span class="field-label">Rozegrane kolejki</span>
      <select id="season-played">${Array.from({ length: maxPlayed }, (_, i) => i + 1)
        .map((r) => { const f = freeRounds(d, r).length; return `<option value="${r}"${r === N ? ' selected' : ''}>1–${r} (do zmiany ${f} ${plural(f, 'kolejka', 'kolejki', 'kolejek')})</option>`; }).join('')}</select>
    </label>
    <fieldset class="season-box">
      <legend><span class="kind-ico kind-tv">${icon('i-tv')}</span>Nowy wybór telewizji <span class="muted">(opcjonalnie)</span></legend>
      <div class="season-grid">
        <label class="field"><span class="field-label">Kolejka</span><select id="season-tv-round">${later.map((r) => `<option value="${r}"${r === se.tv.round ? ' selected' : ''}>${r}</option>`).join('')}</select></label>
        <label class="field"><span class="field-label">Drużyna A</span><select id="season-tv-a">${teamOpts(se.tv.a)}</select></label>
        <label class="field"><span class="field-label">Drużyna B</span><select id="season-tv-b">${teamOpts(se.tv.b)}</select></label>
        <label class="field"><span class="field-label">Gospodarz</span><select id="season-tv-home">${homeOptions(se.tv.a, se.tv.b, se.tv.home)}</select></label>
      </div>
    </fieldset>
    <fieldset class="season-box">
      <legend><span class="kind-ico kind-rule">${icon('i-ban')}</span>Zamknięcie stadionu <span class="muted">(opcjonalnie)</span></legend>
      <div class="season-grid two">
        <label class="field"><span class="field-label">Drużyna (nie gra u siebie)</span><select id="season-cl-team">${teamOpts(se.closure.team)}</select></label>
        <div class="field"><span class="field-label">W kolejkach</span><div class="round-chips">${later.map((r) => `<label class="round-chip">
          <input type="checkbox" data-season-round="${r}"${se.closure.rounds.has(r) ? ' checked' : ''}><span>${r}</span></label>`).join('')}</div></div>
      </div>
    </fieldset>
    <p class="validation" id="season-error">${esc(se.error)}</p>`;
}

function onSeasonChange(t) {
  const se = state.season;
  if (!se) return;
  if (t.id === 'season-played') se.played = Number(t.value);
  else if (t.id === 'season-tv-round') se.tv.round = Number(t.value);
  else if (t.id === 'season-tv-a' || t.id === 'season-tv-b') {
    se.tv[t.id.endsWith('-a') ? 'a' : 'b'] = t.value;
    if (se.tv.home && se.tv.home !== se.tv.a && se.tv.home !== se.tv.b) se.tv.home = '';
  } else if (t.id === 'season-tv-home') se.tv.home = t.value;
  else if (t.id === 'season-cl-team') se.closure.team = t.value;
  else if (t.dataset.seasonRound) {
    const r = Number(t.dataset.seasonRound);
    if (t.checked) se.closure.rounds.add(r); else se.closure.rounds.delete(r);
    return;  // pola wyboru nie wymagają przebudowy formularza
  }
  se.error = '';
  renderSeason();
}

/* Buduje dane w trybie „in_season” z obecnego wyniku i przelicza resztę sezonu. */
function runSeason() {
  const se = state.season;
  const res = state.result;
  if (!se || !res || res.status !== 'FEASIBLE') return;
  const d = clone(state.resultData);
  const fail = (msg) => { se.error = msg; renderSeason(); };
  const { a, b } = se.tv;
  if ((a || b) && (!a || !b)) return fail('Nowy wybór telewizji: wybierz obie drużyny albo zostaw oba pola puste.');
  if (a && a === b) return fail('Nowy wybór telewizji: wybierz dwie różne drużyny.');
  if (se.closure.team && !se.closure.rounds.size) return fail('Zamknięcie stadionu: zaznacz co najmniej jedną kolejkę.');
  d.mode = 'in_season';
  d.previous_schedule = (res.matches || []).map((m) => ({ round: m.round, home: m.home, away: m.away }));
  d.played_rounds = se.played;
  const added = [];
  if (a && b) {
    const pick = { id: nextId(d, 'NTV'), round: se.tv.round, teams: [a, b] };
    if (se.tv.home) pick.home = se.tv.home;
    d.new_tv_picks = [...listOf(d, 'new_tv_picks'), pick];
    added.push(pick.id);
  }
  if (se.closure.team) {
    const z = { id: nextId(d, 'Z'), team: se.closure.team, rounds: [...se.closure.rounds].sort((x, y) => x - y) };
    d.home_forbidden = [...listOf(d, 'home_forbidden'), z];
    added.push(z.id);
  }
  d.scored = ['K23'];
  $('#season-dialog').close();
  state.data = d;
  state.description = `Zmiana w trakcie sezonu: rozegrane kolejki 1–${se.played}${added.length ? `, nowe warunki: ${added.join(', ')}` : ''}.`;
  afterStructuralChange();
  solve();
}

function renderEmpty() {
  const host = $('#result-empty');
  if (state.result) { host.hidden = true; return; }
  host.hidden = false;
  host.innerHTML = state.data
    ? `<div><div class="empty-ico">${icon('i-calendar')}</div><h3>Gotowe do przeliczenia</h3>
       <p>Kliknij <strong>Przelicz terminarz</strong>.</p></div>`
    : `<div><div class="empty-ico">${icon('i-file')}</div><h3>Wybierz ligę</h3>
       <p>Wybierz ligę z listy u góry albo wczytaj własny plik JSON.</p></div>`;
}

function renderTabs() {
  const res = state.result;
  const feasible = res?.status === 'FEASIBLE';
  const allowed = { schedule: feasible, matrix: feasible, referees: feasible, attract: feasible, report: !!res };
  if (!allowed[state.view]) state.view = feasible ? 'schedule' : 'report';
  for (const tab of $$('.tab')) {
    const v = tab.dataset.view;
    tab.disabled = !allowed[v];
    const on = !!res && v === state.view;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
  }
  const dot = $('#report-dot');
  dot.hidden = !res || feasible;
  dot.classList.toggle('warn', res?.status === 'UNKNOWN');
  $('#panel-schedule').hidden = !(res && state.view === 'schedule');
  $('#panel-matrix').hidden = !(res && state.view === 'matrix');
  $('#panel-referees').hidden = !(res && state.view === 'referees');
  $('#panel-attract').hidden = !(res && state.view === 'attract');
  $('#panel-report').hidden = !(res && state.view === 'report');
  $('#search-box').hidden = !feasible || ['report', 'referees', 'attract'].includes(state.view);
  $('#withdraw-btn').hidden = !feasible;
  $('#export-schedule').hidden = !feasible;
  $('#export-matrix').hidden = !feasible;
  $('#season-btn').hidden = !feasible;
  $('#season-label').hidden = !feasible;
  $('#export-box').hidden = !state.data;
  $('#export-json').hidden = !res;
}

function renderTeamList() {
  $('#team-datalist').innerHTML = (state.model?.teams || []).map((t) => `<option value="${esc(t)}"></option>`).join('');
  $('#search-box').classList.toggle('active', searchMatches().size > 0);
}

function renderResult() {
  const res = state.result;
  state.model = res?.status === 'FEASIBLE' ? buildModel(state.resultData, res) : null;
  renderSummary();
  renderNotices();
  renderEmpty();
  renderTabs();
  renderTeamList();
  if (state.model) { renderSchedule(); renderMatrix(); } else { $('#panel-schedule').innerHTML = ''; $('#panel-matrix').innerHTML = ''; }
  renderReport();
  if (state.view === 'referees') ensureReferees(); else if (!state.model) renderReferees();
  if (state.view === 'attract') ensureAttractiveness(); else if (!state.model) renderAttractiveness();
  // Otwarty „Sezon drużyny” odświeżamy nowym wynikiem albo zamykamy, gdy terminarza już nie ma.
  if (state.teamView) {
    if (state.model?.teams.includes(state.teamView)) renderTeamView(); else closeTeamView();
  }
}

function toggleDiff() {
  state.showDiff = !state.showDiff;
  renderSummary();
  renderSchedule();
  renderMatrix();
  if (state.teamView) renderTeamView();
}

// ============================================================ sezon drużyny (panel boczny)
let teamViewReturnFocus = null;

function openTeamView(team) {
  if (!state.model || !state.model.teams.includes(team)) return;
  state.teamView = team;
  renderTeamView();
  const dlg = $('#team-dialog');
  if (!dlg.open) {
    teamViewReturnFocus = document.activeElement;
    dlg.showModal();
  }
  $('#team-dialog-body').scrollTop = 0;
}

function closeTeamView() {
  const dlg = $('#team-dialog');
  state.teamView = null;
  if (dlg?.open) dlg.close();
}

function stepTeamView(delta) {
  const m = state.model;
  if (!m || !state.teamView) return;
  const i = m.teams.indexOf(state.teamView);
  openTeamView(m.teams[(i + delta + m.teams.length) % m.teams.length]);
}

function renderTeamView() {
  const m = state.model;
  const t = state.teamView;
  if (!m || !t) return;
  const row = m.grid[t] || [];
  const diffOn = diffActive();
  const home = row.filter((v) => v === 'H').length;
  const away = row.filter((v) => v === 'A').length;
  const byes = row.filter((v) => v === '-').length;
  const tvCount = Array.from({ length: m.R }, (_, i) => m.tvCells.has(`${t}|${i + 1}`)).filter(Boolean).length;
  $('#team-dialog-title').textContent = t;

  const stat = (label, value, cls = '') => `<div class="ts ${cls}"><div class="ts-value">${value}</div><div class="ts-label">${label}</div></div>`;
  let html = `<div class="team-stats">
    ${stat('u siebie', home, 'h')}${stat('na wyjeździe', away, 'a')}
    ${stat(`${plural(m.breaks[t], 'przerwa', 'przerwy', 'przerw')} ${tip(TIPS.breaks, 'tip-right')}`, m.breaks[t], m.breaks[t] ? 'brk' : 'ok')}
    ${stat(`najdłuższa seria ${tip(TIPS.streak, 'tip-right')}`, m.longestBy[t])}
    ${byes ? stat(plural(byes, 'pauza', 'pauzy', 'pauz'), byes) : ''}
    ${stat('mecze TV', tvCount, 'tv')}
  </div>`;

  // Pasek H/A całego sezonu z zaznaczonymi przerwami.
  html += '<div class="team-strip" aria-hidden="true">';
  for (let r = 1; r <= m.R; r += 1) {
    const v = row[r - 1] || '-';
    const brk = m.isBreak(t, r - 1);
    const cls = ['cell', v === 'H' ? 'h' : v === 'A' ? 'a' : 'bye', brk && 'brk', (brk || (r < m.R && m.isBreak(t, r))) && 'in-brk',
      m.legs === 2 && r === m.perLeg + 1 && 'leg-gap'].filter(Boolean).join(' ');
    html += `<span class="${cls}" title="Kolejka ${r}">${v === '-' ? '–' : v}</span>`;
  }
  html += '</div>';

  html += '<table class="team-rounds"><thead><tr><th>Kol.</th><th>Miejsce</th><th>Rywal</th><th></th></tr></thead><tbody>';
  for (let r = 1; r <= m.R; r += 1) {
    if (m.legs === 2 && (r === 1 || r === m.perLeg + 1)) {
      html += `<tr class="leg-row"><td colspan="4">Runda ${r === 1 ? '1 · jesień' : '2 · wiosna'}</td></tr>`;
    }
    const v = row[r - 1] || '-';
    const opp = m.opp[t][r];
    const brk = m.isBreak(t, r - 1);
    const tv = m.tvCells.has(`${t}|${r}`) && opp
      ? (m.tvByMatch.get(`${r}|${pairKey(t, opp)}`) || []) : [];
    const chg = diffOn && state.diff.cells.has(`${t}|${r}`);
    const tags = [
      tv.length ? `<span class="tv-tag" title="Wybór telewizji ${esc(tv.map((p) => p.id).join(', '))}">${icon('i-tv')}TV</span>` : '',
      brk ? `<span class="brk-tag" title="Drugi mecz z rzędu ${v === 'H' ? 'u siebie' : 'na wyjeździe'}">przerwa</span>` : '',
      chg ? `<span class="chg-tag" title="Wcześniej: ${esc(venueText(state.diff.cells.get(`${t}|${r}`)))}">zmiana</span>` : '',
      r <= m.played ? '<span class="badge badge-muted">rozegrana</span>' : '',
    ].join('');
    const place = v === 'H' ? '<span class="sw h">H</span>u siebie' : v === 'A' ? '<span class="sw a">A</span>na wyjeździe' : '<span class="sw bye">–</span>pauza';
    html += `<tr class="${brk ? 'is-brk' : ''}"><td class="tr-round">${r}</td><td class="tr-place">${place}</td>
      <td class="tr-opp">${opp ? teamLink(opp) : '<span class="muted">—</span>'}</td><td class="tr-tags">${tags}</td></tr>`;
  }
  html += '</tbody></table>';
  $('#team-dialog-body').innerHTML = html;
}

function setView(view) {
  if ($(`.tab[data-view="${view}"]`)?.disabled) return;
  state.view = view;
  renderTabs();
  if (view === 'referees') ensureReferees();
  if (view === 'attract') ensureAttractiveness();
}

function renderAll() {
  renderSource();
  renderConditions();
  syncJson();
  renderResult();
}

// ============================================================ eksport CSV / JSON
function csvCell(v) {
  const s = String(v ?? '');
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/* CSV dla Excela: separator średnik, UTF-8 z BOM, końce linii CRLF. */
function downloadCsv(filename, rows) {
  download(filename, `\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`, 'text/csv;charset=utf-8');
}

function exportSchedule() {
  const m = state.model;
  if (!m) return;
  const order = new Map(m.teams.map((t, i) => [t, i]));
  const rows = [['kolejka', 'gospodarz', 'gość']];
  const ms = m.matches.slice().sort((x, y) => x.round - y.round || order.get(x.home) - order.get(y.home));
  for (const x of ms) rows.push([x.round, x.home, x.away]);
  downloadCsv(`terminarz_${slug(state.name)}.csv`, rows);
  toast(`Pobrano CSV terminarza (${ms.length} meczów).`);
}

function exportMatrix() {
  const m = state.model;
  if (!m) return;
  const rows = [['drużyna', ...Array.from({ length: m.R }, (_, i) => String(i + 1)), 'u siebie', 'na wyjeździe', 'przerwy']];
  for (const t of m.teams) {
    const g = m.grid[t] || [];
    rows.push([t, ...g, g.filter((v) => v === 'H').length, g.filter((v) => v === 'A').length, m.breaks[t]]);
  }
  rows.push(['łącznie przerw', ...Array(m.R + 2).fill(''), m.totalBreaks]);
  downloadCsv(`macierz_dom_wyjazd_${slug(state.name)}.csv`, rows);
  toast('Pobrano CSV macierzy dom–wyjazd.');
}

function exportResultJson() {
  const res = state.result;
  if (!res) return;
  const out = { status: res.status };
  for (const k of ['matches', 'penalties', 'conflict', 'reason']) if (res[k] !== undefined) out[k] = res[k];
  download(`wynik_${slug(state.name)}.json`, `${prettyJson(out)}\n`, 'application/json;charset=utf-8');
}

// ============================================================ wczytywanie danych
async function loadExamples() {
  try {
    const r = await fetch('/api/examples');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    state.examples = await r.json();
  } catch (e) {
    state.examples = [];
    toast(`Nie udało się wczytać listy przykładów (${e.message}).`, true);
  }
  renderExampleSelect();
  const first = state.examples.find((e) => e.name === 'base_01') || state.examples[0];
  // Ekran startowy od razu z wynikiem: wczytujemy base_01 i przeliczamy.
  if (first && await loadExample(first.name)) await solve();
}

async function loadExample(name) {
  if (name === '__new8') {
    setData(clone(NEW_LEAGUE_TEMPLATE), 'nowa_liga', 'Nowa liga 8 drużyn bez warunków – dodaj wybory telewizji i pary bezpieczeństwa.');
    renderExampleSelect();
    return true;
  }
  const meta = state.examples.find((e) => e.name === name);
  try {
    const r = await fetch(`/api/examples/${encodeURIComponent(name)}`);
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
    let desc = meta?.description || '';
    if (meta?.expected_status) desc += ` Według pakietu: ${meta.expected_status === 'FEASIBLE' ? 'terminarz istnieje' : 'terminarza nie ma (sprzeczność)'}.`;
    if (!setData(data, name, desc.trim())) return false;
    renderExampleSelect();
    return true;
  } catch (e) {
    toast(`Nie udało się wczytać przykładu ${name}: ${e.message}`, true);
    return false;
  }
}

function loadFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(String(reader.result).replace(/^\uFEFF/, ''));
    } catch (e) {
      toast(`Plik „${file.name}” nie jest poprawnym JSON-em: ${e.message}`, true);
      return;
    }
    if (!setData(data, file.name.replace(/\.json$/i, ''), `Dane z pliku ${file.name}.`)) return;
    renderExampleSelect();
    toast(`Wczytano plik ${file.name}.`);
    solve();
  };
  reader.onerror = () => toast(`Nie udało się odczytać pliku „${file.name}”.`, true);
  reader.readAsText(file, 'utf-8');
}

// ============================================================ dane ligi jako plik (eksport)
const DATA_KEY_ORDER = ['schema_version', 'teams', 'legs', 'allow_byes', 'max_streak', 'max_breaks_per_team',
  'tv_picks', 'security_pairs', 'security_groups', 'home_forbidden', 'home_required', 'forbidden_match', 'separated_matches',
  'mode', 'played_rounds', 'previous_schedule', 'new_tv_picks', 'scored', 'team_cities', 'referees'];

/* Dane gotowe do zapisu jako plik wejściowy solvera: znane pola w stałej kolejności, bez pustych gospodarzy. */
function exportableData(d) {
  const src = clone(d || {});
  const out = {};
  for (const k of DATA_KEY_ORDER) if (src[k] !== undefined) out[k] = src[k];
  for (const [k, v] of Object.entries(src)) if (!(k in out) && !k.startsWith('_')) out[k] = v;
  for (const f of TV_FIELDS) for (const p of listOf(out, f)) if (p && !p.home) delete p.home;
  return out;
}

function exportData() {
  if (!state.data) return;
  download(`${slug(state.name || 'liga')}.json`, `${prettyJson(exportableData(state.data))}\n`, 'application/json;charset=utf-8');
  toast('Pobrano dane ligi (JSON) – gotowe wejście dla solvera.');
}

// ============================================================ panel: liga i inne ograniczenia (edycja w miejscu)
const CLUB_NAMES = ['Legia', 'Lech', 'Rakow', 'Jagiellonia', 'Pogon', 'Gornik', 'Wisla', 'Cracovia', 'Slask', 'Zaglebie',
  'Piast', 'Widzew', 'LKS', 'Korona', 'Radomiak', 'Stal', 'Motor', 'Puszcza', 'Ruch', 'Polonia', 'Arka', 'Lechia',
  'Termalica', 'Miedz', 'Odra', 'Znicz', 'Chrobry', 'Stomil', 'Resovia', 'Warta'];
const OTHER_TYPES = [
  { field: 'security_groups', label: 'Grupa bezpieczeństwa', prefix: 'G', kind: 'group' },
  { field: 'home_forbidden', label: 'Zakaz gry u siebie', prefix: 'Z', kind: 'teamRounds' },
  { field: 'home_required', label: 'Nakaz gry u siebie', prefix: 'N', kind: 'teamRounds' },
  { field: 'forbidden_match', label: 'Mecz zakazany', prefix: 'M', kind: 'pairRounds' },
  { field: 'separated_matches', label: 'Mecze rozdzielone', prefix: 'R', kind: 'separated' },
];
const OTHER_TYPE = Object.fromEntries(OTHER_TYPES.map((t) => [t.field, t]));
const league = { open: false, editingTeam: null };
let condForm = null;  // {field, index|null, item, tried}

function edNewItem(kind, id) {
  switch (kind) {
    case 'group': return { id, teams: [], max_home: 1 };
    case 'teamRounds': return { id, team: '', rounds: [] };
    case 'pairRounds': return { id, teams: ['', ''], rounds: [] };
    default: return { id, matches: [['', ''], ['', '']], min_gap: 2 };
  }
}

/* Kolejki jako zakresy: [4, 5, 6, 9] -> „4–6, 9”. */
function roundsRange(rs) {
  const a = [...new Set((rs || []).filter(Number.isInteger))].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < a.length;) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j += 1;
    out.push(j > i ? `${a[i]}–${a[j]}` : String(a[i]));
    i = j + 1;
  }
  return out.join(', ');
}
const inRounds = (rs) => `${(rs || []).length === 1 ? 'w kolejce' : 'w kolejkach'} ${roundsRange(rs) || '?'}`;

/* Ograniczenie jako zdanie po polsku. */
function condSentence(field, it) {
  const t = Array.isArray(it.teams) ? it.teams : [];
  const q = (x) => x || '?';
  switch (field) {
    case 'security_groups': return `Z drużyn ${t.join(', ') || '?'} najwyżej ${it.max_home ?? '?'} u siebie w kolejce`;
    case 'home_forbidden': return `${q(it.team)} nie gra u siebie ${inRounds(it.rounds)}`;
    case 'home_required': return `${q(it.team)} gra u siebie ${inRounds(it.rounds)}`;
    case 'forbidden_match': return `Mecz ${q(t[0])} – ${q(t[1])} nie może się odbyć ${inRounds(it.rounds)}`;
    case 'separated_matches': {
      const [m1 = [], m2 = []] = Array.isArray(it.matches) ? it.matches : [];
      return `${q(m1[0])} – ${q(m1[1])} i ${q(m2[0])} – ${q(m2[1])} co najmniej ${it.min_gap ?? '?'} ${plural(it.min_gap, 'kolejkę', 'kolejki', 'kolejek')} od siebie`;
    }
    default: return describeCondition(field, it);
  }
}

/* Walidacja ograniczeń spoza list TV i par (jak w parserze solvera) z ostrzeżeniami przy pozycjach. */
function validateOther(d) {
  const errors = [];
  const warnings = [];
  const E = (msg, id) => errors.push({ msg, id });
  const W = (msg, id) => warnings.push({ msg, id });
  const R = numRounds(d);
  const known = new Set(teamsOf(d));
  const ids = new Map();
  for (const { item } of allConditions(d)) if (item?.id) ids.set(item.id, (ids.get(item.id) || 0) + 1);
  const teamOk = (id, t) => (!t ? (E(`${id}: wybierz drużynę.`, id), false) : !known.has(t) ? (E(`${id}: nieznana drużyna „${t}”.`, id), false) : true);
  const pairOk = (id, p) => {
    const [a, b] = Array.isArray(p) ? p : [];
    if (!a || !b) { E(`${id}: wybierz obie drużyny.`, id); return false; }
    if (a === b) { E(`${id}: wybierz dwie różne drużyny.`, id); return false; }
    return teamOk(id, a) && teamOk(id, b);
  };
  const roundsOk = (id, rs) => {
    if (!Array.isArray(rs) || !rs.length) { E(`${id}: zaznacz co najmniej jedną kolejkę.`, id); return; }
    for (const r of rs) if (!(Number.isInteger(r) && r >= 1 && r <= R)) E(`${id}: kolejka ${r} poza zakresem 1–${R}.`, id);
  };
  for (const f of OTHER_FIELDS) {
    for (const it of listOf(d, f)) {
      if (!it || typeof it !== 'object') continue;
      if (!it.id) E('Każde ograniczenie musi mieć identyfikator.');
      else if (ids.get(it.id) > 1) E(`Identyfikator „${it.id}” powtarza się.`, it.id);
      if (f === 'security_groups') {
        const ts = Array.isArray(it.teams) ? it.teams : [];
        if (ts.length < 2) E(`${it.id}: grupa musi mieć co najmniej 2 drużyny.`, it.id);
        ts.forEach((t) => teamOk(it.id, t));
        if (!(Number.isInteger(it.max_home) && it.max_home >= 0)) E(`${it.id}: limit gospodarzy musi być liczbą nieujemną.`, it.id);
        else if (legsOf(d) === 2 && it.max_home < Math.ceil(ts.length / 2)) W(`Przy dwóch rundach limit poniżej ${Math.ceil(ts.length / 2)} daje test bez rozwiązania (lustro odwraca gospodarzy).`, it.id);
      } else if (f === 'home_forbidden' || f === 'home_required') {
        teamOk(it.id, it.team);
        roundsOk(it.id, it.rounds);
      } else if (f === 'forbidden_match') {
        pairOk(it.id, it.teams);
        roundsOk(it.id, it.rounds);
      } else {
        const ms = Array.isArray(it.matches) ? it.matches : [];
        pairOk(it.id, ms[0]);
        pairOk(it.id, ms[1]);
        if (!(Number.isInteger(it.min_gap) && it.min_gap >= 1)) E(`${it.id}: odstęp musi być liczbą co najmniej 1.`, it.id);
        else if (it.min_gap >= R) W(`Odstęp ${it.min_gap} przy ${R} kolejkach jest niewykonalny.`, it.id);
      }
    }
  }
  return { errors, warnings };
}

// ---------------------------------------------------------- liga: drużyny, rundy, seria
function renderLeague() {
  const d = state.data;
  const line = $('#league-line');
  if (!d) { line.textContent = 'Wybierz ligę'; $('#league-pop').hidden = true; return; }
  const n = teamsOf(d).length;
  const parts = [`${n} ${plural(n, 'drużyna', 'drużyny', 'drużyn')}`, legsOf(d) === 2 ? '2 rundy' : '1 runda', `seria ≤ ${maxStreak(d)}`];
  if (Number.isInteger(d.max_breaks_per_team)) parts.push(`przerwy drużyny ≤ ${d.max_breaks_per_team}`);
  if (d.mode === 'in_season') parts.push(`rozegrane 1–${playedRounds(d)}`);
  line.textContent = parts.join(' · ');
  $('#league-edit-btn').setAttribute('aria-expanded', String(league.open));
  $('#league-edit-btn').classList.toggle('active', league.open);
  const pop = $('#league-pop');
  pop.hidden = !league.open;
  if (!league.open) return;
  const teams = teamsOf(d);
  const streak = maxStreak(d);
  const chips = teams.map((t, i) => (league.editingTeam === i
    ? `<span class="team-tag editing"><input type="text" id="lg-team-edit" value="${esc(t)}" aria-label="Nowa nazwa drużyny ${esc(t)}"></span>`
    : `<span class="team-tag"><button class="tag-name" data-action="lg-team-rename" data-index="${i}" title="Kliknij, aby zmienić nazwę">${esc(t)}</button><button class="tag-x" data-action="lg-team-del" data-index="${i}" title="Usuń drużynę ${esc(t)}" aria-label="Usuń drużynę ${esc(t)}">${icon('i-x')}</button></span>`)).join('');
  pop.innerHTML = `
    <div class="team-tags">${chips}<span class="team-add"><input type="text" id="lg-new-team" placeholder="+ Dodaj drużynę (Enter)" aria-label="Dodaj drużynę"></span></div>
    <div class="league-opts">
      <div class="seg" role="radiogroup" aria-label="Liczba rund">
        <label><input type="radio" name="lg-legs" value="1"${legsOf(d) === 1 ? ' checked' : ''}><span>1 runda</span></label>
        <label><input type="radio" name="lg-legs" value="2"${legsOf(d) === 2 ? ' checked' : ''}><span>2 rundy</span></label>
      </div>
      <div class="stepper" title="Najwięcej meczów z rzędu u siebie albo na wyjeździe">
        <span>Seria</span>
        <button data-action="lg-streak" data-delta="-1" aria-label="Krótsza seria"${streak <= 1 ? ' disabled' : ''}>−</button>
        <strong>${streak}</strong>
        <button data-action="lg-streak" data-delta="1" aria-label="Dłuższa seria"${streak >= 10 ? ' disabled' : ''}>+</button>
      </div>
    </div>
    ${n % 2 ? '<p class="league-note">Nieparzysta liczba drużyn – w każdej kolejce jedna drużyna pauzuje.</p>' : ''}
    <p class="league-note">Zmiana nazwy drużyny zmienia ją we wszystkich warunkach.</p>`;
  if (league.editingTeam !== null) {
    const inp = $('#lg-team-edit');
    inp?.focus();
    inp?.select();
  }
}

function toggleLeague(open = !league.open) {
  league.open = open;
  league.editingTeam = null;
  renderLeague();
  if (open) $('#lg-new-team')?.focus({ preventScroll: true });
}

/* Zmiana nazwy drużyny aktualizuje wszystkie warunki z jej udziałem. */
function renameTeam(d, i, name) {
  const old = d.teams[i];
  const nw = String(name || '').trim();
  if (nw === old) return false;
  if (!nw) { toast('Nazwa drużyny nie może być pusta.', true); return false; }
  if (d.teams.includes(nw)) { toast(`Drużyna „${nw}” już jest w lidze.`, true); return false; }
  const swap = (t) => (t === old ? nw : t);
  d.teams[i] = nw;
  for (const { item } of allConditions(d)) {
    if (Array.isArray(item.teams)) item.teams = item.teams.map(swap);
    if (item.team === old) item.team = nw;
    if (item.home === old) item.home = nw;
    if (Array.isArray(item.matches)) item.matches = item.matches.map((m) => (Array.isArray(m) ? m.map(swap) : m));
  }
  for (const m of listOf(d, 'previous_schedule')) { if (m.home === old) m.home = nw; if (m.away === old) m.away = nw; }
  if (Array.isArray(d.top_matches)) d.top_matches = d.top_matches.map((m) => (Array.isArray(m) ? m.map(swap) : m));
  if (Array.isArray(d.promoted)) d.promoted = d.promoted.map(swap);
  for (const w of listOf(d, 'home_wishes')) if (w.team === old) w.team = nw;
  for (const key of ['previous_standings', 'team_cities', 'latest_kickoff']) {
    if (d[key] && typeof d[key] === 'object' && old in d[key]) { d[key][nw] = d[key][old]; delete d[key][old]; }
  }
  toast(`Zmieniono nazwę: ${old} → ${nw} (także w warunkach).`);
  return true;
}

function commitTeamEdit(save) {
  const i = league.editingTeam;
  if (i === null) return;
  const value = $('#lg-team-edit')?.value;
  league.editingTeam = null;
  if (save && renameTeam(state.data, i, value)) afterStructuralChange();
  else renderLeague();
}

function teamRefs(d, team) {
  return allConditions(d).filter(({ item }) => [...(Array.isArray(item?.teams) ? item.teams : []), item?.team, item?.home,
    ...(Array.isArray(item?.matches) ? item.matches.flat() : [])].includes(team));
}

function deleteTeam(i) {
  const d = state.data;
  const team = d.teams[i];
  const refs = teamRefs(d, team);
  if (refs.length && !window.confirm(`Usunąć drużynę ${team} i ${refs.length} ${plural(refs.length, 'warunek', 'warunki', 'warunków')} z jej udziałem (${refs.map((r) => r.item.id).join(', ')})?`)) return;
  d.teams.splice(i, 1);
  for (const field of CONDITION_FIELDS) {
    if (!Array.isArray(d[field])) continue;
    d[field] = d[field].filter((it) => {
      if (field === 'security_groups' && Array.isArray(it.teams) && it.teams.includes(team)) {
        it.teams = it.teams.filter((t) => t !== team);
        return it.teams.length >= 2;
      }
      return !teamRefs({ [field]: [it] }, team).length;
    });
  }
  if (Array.isArray(d.previous_schedule)) d.previous_schedule = d.previous_schedule.filter((m) => m.home !== team && m.away !== team);
  if (d.teams.length % 2) d.allow_byes = true;  // nieparzysta liczba drużyn: pauzy automatycznie
  afterStructuralChange();
  toast(`Usunięto drużynę ${team}${refs.length ? ` i ${refs.length} ${plural(refs.length, 'warunek', 'warunki', 'warunków')}` : ''}.`);
}

function addTeam() {
  const d = state.data;
  const input = $('#lg-new-team');
  let name = input.value.trim();
  if (!name) name = CLUB_NAMES.find((c) => !d.teams.includes(c)) || `Druzyna ${d.teams.length + 1}`;
  if (d.teams.includes(name)) { toast(`Drużyna „${name}” już jest w lidze.`, true); return; }
  d.teams.push(name);
  if (d.teams.length % 2) d.allow_byes = true;
  afterStructuralChange();
  $('#lg-new-team')?.focus();
}

function setLegs(n) {
  if (legsOf(state.data) === n) return;
  state.data.legs = n;
  afterStructuralChange();
}

function stepStreak(delta) {
  const d = state.data;
  const value = Math.max(1, Math.min(10, maxStreak(d) + delta));
  if (value === 3 && d.max_streak === undefined) return;
  d.max_streak = value;
  afterStructuralChange();
}

// ---------------------------------------------------------- inne ograniczenia: lista zdań i małe okno edycji
function renderOtherConditions() {
  const d = state.data;
  const v = d ? validateOther(d) : { errors: [], warnings: [] };
  state.otherErrors = v.errors.length;
  const errIds = new Set(v.errors.map((x) => x.id).filter(Boolean));
  const warnBy = new Map();
  for (const w of v.warnings) warnBy.set(w.id, [...(warnBy.get(w.id) || []), w.msg]);
  const items = [];
  for (const field of OTHER_FIELDS) listOf(d, field).forEach((it, index) => items.push({ field, index, it: it && typeof it === 'object' ? it : {} }));
  const sh = d?.spread_hits && typeof d.spread_hits === 'object' && !Array.isArray(d.spread_hits) ? d.spread_hits : null;
  $('#other-count').textContent = items.length + (sh ? 1 : 0) ? String(items.length + (sh ? 1 : 0)) : '';
  const shRow = sh ? `<li class="cond-row" data-id="${esc(sh.id || 'HITY')}">
      <button class="cond-main" data-action="att-open" title="Rozłożenie hitów ${esc(sh.id || 'HITY')} – zobacz zakładkę Atrakcyjność">
        <span class="kind-ico kind-tv">${icon('i-star')}</span><span class="cond-sent">Hity sezonu (${(sh.matches || []).length} meczów) w różnych kolejkach</span></button>
      <button class="icon-btn" data-action="att-unspread" title="Usuń ${esc(sh.id || 'HITY')}" aria-label="Usuń ${esc(sh.id || 'HITY')}">${icon('i-trash')}</button>
    </li>` : '';
  $('#other-list').innerHTML = !d ? '' : shRow + (items.length ? items.map(({ field, index, it }) => {
    const k = KIND[field];
    const err = errIds.has(it.id);
    const warns = warnBy.get(it.id);
    const cls = ['cond-row', state.conflictIds.has(it.id) && 'in-conflict', err && 'has-error'].filter(Boolean).join(' ');
    return `<li class="${cls}" data-id="${esc(it.id)}">
      <button class="cond-main" data-action="other-edit" data-field="${field}" data-index="${index}" title="${esc(k.label)} ${esc(it.id)} – kliknij, aby zmienić">
        <span class="kind-ico ${k.cls}">${icon(k.icon)}</span><span class="cond-sent">${esc(condSentence(field, it))}</span>
        ${err ? `<span class="wish-flag error" title="${esc(v.errors.filter((x) => x.id === it.id).map((x) => x.msg).join(' '))}">${icon('i-alert')}</span>`
          : warns ? `<span class="wish-flag warn" title="${esc(warns.join(' '))}">${icon('i-alert')}</span>` : ''}
      </button>
      <button class="icon-btn" data-action="del-cond" data-id="${esc(it.id)}" title="Usuń ${esc(it.id)}" aria-label="Usuń ${esc(it.id)}">${icon('i-trash')}</button>
    </li>`;
  }).join('') : sh ? '' : '<li class="list-empty">Brak innych ograniczeń.</li>');
  $('#other-add-list').innerHTML = OTHER_TYPES.map((t) => `<button class="menu-item" role="menuitem" data-action="other-new" data-field="${t.field}">
    ${icon(KIND[t.field].icon)}<span><strong>${t.label}</strong></span></button>`).join('');
}

function openCondForm(field, index = null) {
  if (!state.data) { toast('Najpierw wybierz ligę.', true); return; }
  const t = OTHER_TYPE[field];
  const item = index !== null ? clone(listOf(state.data, field)[index]) : edNewItem(t.kind, nextId(state.data, t.prefix));
  condForm = { field, index, item, tried: false };
  $('#other-add-menu').open = false;
  renderCondForm();
  $('#cond-dialog').showModal();
}

function condTrial() {
  const c = condForm;
  const d = clone(state.data);
  if (!Array.isArray(d[c.field])) d[c.field] = [];
  if (c.index !== null) d[c.field][c.index] = c.item; else d[c.field].push(c.item);
  return d;
}

function renderCondForm() {
  const c = condForm;
  const t = OTHER_TYPE[c.field];
  const it = c.item;
  const teams = teamsOf(state.data);
  const R = numRounds(state.data);
  const sel = (path, value) => `<select data-cf="${path}">${teamOptions(teams, value)}</select>`;
  const fld = (label, html, cls = '') => `<label class="field ${cls}"><span class="field-label">${label}</span>${html}</label>`;
  const chips = (path, selected, options) => `<div class="ed-chips">${options.map((o) => `<label class="${typeof o === 'number' ? 'round-chip' : 'team-chip'}">
    <input type="checkbox" data-cf="${path}" value="${esc(o)}"${(selected || []).includes(o) ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div>`;
  const rounds = Array.from({ length: R }, (_, i) => i + 1);
  let body;
  if (t.kind === 'group') {
    body = `${fld('Drużyny grupy', chips('teams', it.teams, teams))}
      <div class="form-grid two" style="margin-top:12px">${fld('Najwyżej gospodarzy w kolejce', `<input type="number" min="0" data-cf="max_home" data-num="1" value="${esc(it.max_home ?? '')}">`)}</div>`;
  } else if (t.kind === 'teamRounds') {
    body = `<div class="form-grid two">${fld('Drużyna', sel('team', it.team))}</div>
      ${fld(c.field === 'home_forbidden' ? 'Nie gra u siebie w kolejkach' : 'Gra u siebie w kolejkach', chips('rounds', it.rounds, rounds), 'spaced')}`;
  } else if (t.kind === 'pairRounds') {
    body = `<div class="form-grid two">${fld('Drużyna A', sel('teams.0', it.teams?.[0]))}${fld('Drużyna B', sel('teams.1', it.teams?.[1]))}</div>
      ${fld('Mecz zakazany w kolejkach', chips('rounds', it.rounds, rounds), 'spaced')}`;
  } else {
    const [m1 = [], m2 = []] = it.matches || [];
    body = `<div class="form-grid two">${fld('Mecz 1: drużyna A', sel('matches.0.0', m1[0]))}${fld('drużyna B', sel('matches.0.1', m1[1]))}
      ${fld('Mecz 2: drużyna A', sel('matches.1.0', m2[0]))}${fld('drużyna B', sel('matches.1.1', m2[1]))}
      ${fld('Odstęp co najmniej (kolejek)', `<input type="number" min="1" data-cf="min_gap" data-num="1" value="${esc(it.min_gap ?? '')}">`)}</div>`;
  }
  const v = validateOther(condTrial());
  const errs = v.errors.filter((x) => x.id === it.id).map((x) => x.msg).filter((m) => c.tried || !/wybierz|zaznacz|co najmniej 2/.test(m));
  const warns = v.warnings.filter((x) => x.id === it.id).map((x) => x.msg);
  $('#cond-kicker').textContent = t.label;
  $('#cond-title').textContent = c.index !== null ? `Zmień ${it.id}` : 'Nowe ograniczenie';
  $('#cond-body').innerHTML = `${body}${errs.length || warns.length ? `<div class="form-issues">${errs.map((m) => `<div class="issue error">${icon('i-alert')}<span>${esc(m)}</span></div>`).join('')}
    ${warns.map((m) => `<div class="issue warn">${icon('i-alert')}<span>${esc(m)}</span></div>`).join('')}</div>` : ''}`;
  $('#cond-foot').innerHTML = `${c.index !== null ? `<button class="btn btn-ghost danger" data-action="cond-remove">${icon('i-trash')}Usuń</button>` : ''}
    <span class="grow"></span>
    <button class="btn btn-ghost" data-action="dialog-close">Anuluj</button>
    <button class="btn btn-primary" data-action="cond-save">${icon(c.index !== null ? 'i-check' : 'i-plus')}${c.index !== null ? 'Zapisz' : 'Dodaj'}</button>`;
}

function onCondChange(el) {
  const c = condForm;
  if (!c || !el.dataset.cf) return;
  const path = el.dataset.cf.split('.');
  let obj = c.item;
  for (const p of path.slice(0, -1)) obj = obj[/^\d+$/.test(p) ? Number(p) : p];
  const last = /^\d+$/.test(path[path.length - 1]) ? Number(path[path.length - 1]) : path[path.length - 1];
  if (el.type === 'checkbox') {
    const isRounds = path[0] === 'rounds';
    const val = isRounds ? Number(el.value) : el.value;
    const arr = (Array.isArray(obj[last]) ? obj[last] : []).filter((x) => x !== val);
    if (el.checked) arr.push(val);
    obj[last] = isRounds ? arr.sort((a, b) => a - b) : teamsOf(state.data).filter((t) => arr.includes(t));
  } else if (el.dataset.num) {
    if (el.value === '') delete obj[last]; else obj[last] = parseInt(el.value, 10);
  } else obj[last] = el.value;
  renderCondForm();
}

function saveCond() {
  const c = condForm;
  c.tried = true;
  const d = condTrial();
  if (validateOther(d).errors.some((x) => x.id === c.item.id)) { renderCondForm(); return; }
  state.data = d;
  $('#cond-dialog').close();
  afterStructuralChange({ flashId: c.item.id });
  toast(`${c.index !== null ? 'Zmieniono' : 'Dodano'} ${c.item.id}: ${condSentence(c.field, c.item)}.`);
}

// ---------------------------------------------------------- plik danych: wczytaj / pobierz
function openFilePicker() {
  const input = $('#file-input');
  input.value = '';
  input.click();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Skopiowano JSON do schowka.');
}

// ============================================================ asystent terminarza (czat)
const CHAT_KEY = 'terminarz.chat.v1';
const CHAT_EXAMPLES = [
  'Dodaj Legia – Lech w 5. kolejce u Legii i przelicz',
  'Dlaczego nie da się ułożyć terminarza?',
  'W których kolejkach telewizja może dać Wisła – Lech?',
  'Pokaż terminarz Legii',
];
const chat = { open: false, messages: [], busy: false, model: '', t0: 0, timer: null };

function chatLoad() {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_KEY) || 'null');
    if (saved && Array.isArray(saved.messages)) {
      chat.messages = saved.messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant'));
      chat.model = typeof saved.model === 'string' ? saved.model : '';
    }
  } catch { /* pamięć przeglądarki niedostępna: rozmowa tylko w pamięci strony */ }
}

function chatSave() {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify({ messages: chat.messages.slice(-60), model: chat.model }));
  } catch { /* jw. */ }
}

/* Prosty markdown: akapity, listy „-” i „1.”, **pogrubienie**, `kod`. Tekst zawsze escapowany. */
function mdLite(text) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  let html = '';
  let list = null;
  let para = [];
  const flush = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || num) {
      flush();
      const type = bullet ? 'ul' : 'ol';
      if (list !== type) { closeList(); html += `<${type}>`; list = type; }
      html += `<li>${inline((bullet || num)[1])}</li>`;
      continue;
    }
    closeList();
    if (!line.trim()) { flush(); continue; }
    const head = line.match(/^#{1,4}\s+(.*)$/);
    if (head) { flush(); html += `<p><strong>${inline(head[1])}</strong></p>`; continue; }
    para.push(line);
  }
  flush();
  closeList();
  return html;
}

function renderChat() {
  const log = $('#chat-log');
  $('#chat-model').textContent = chat.model ? `model: ${chat.model}` : 'zmienia dane i przelicza';
  if (!chat.messages.length && !chat.busy) {
    log.innerHTML = `<div class="chat-empty">
      <div class="chat-empty-ico">${icon('i-chat')}</div>
      <p>Poproś o zmianę albo zapytaj o terminarz. Asystent pracuje na tych samych danych i tym samym solverze co aplikacja.</p>
      <div class="chat-examples">${CHAT_EXAMPLES.map((e) => `<button class="chat-example" data-action="chat-example" data-text="${esc(e)}">${esc(e)}</button>`).join('')}</div>
    </div>`;
    return;
  }
  let html = chat.messages.map((m) => {
    if (m.role === 'user') return `<div class="msg user"><div class="bubble">${esc(m.content).replace(/\n/g, '<br>')}</div></div>`;
    let body;
    if (m.error) body = `<div class="msg-error">${icon('i-alert')}<span>${esc(m.error)}</span></div>`;
    else if (m.content) body = mdLite(m.content);
    else body = `<p class="muted">${(m.actions || []).length ? 'Gotowe.' : '(brak odpowiedzi)'}</p>`;
    const acts = (m.actions || []).map((a) => `<span class="act">${icon('i-check')}${esc(a)}</span>`).join('');
    return `<div class="msg bot${m.error ? ' error' : ''}"><div class="bubble">${body}</div>${acts ? `<div class="msg-actions">${acts}</div>` : ''}</div>`;
  }).join('');
  if (chat.busy) {
    html += `<div class="msg bot"><div class="bubble typing"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
      Asystent pisze… <span class="muted" id="chat-elapsed"></span></div></div>`;
  }
  log.innerHTML = html;
  log.scrollTop = log.scrollHeight;
}

function chatInputResize() {
  const ta = $('#chat-input');
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(140, ta.scrollHeight)}px`;
}

function updateChatForm() {
  $('#chat-send').disabled = chat.busy;
  $('#chat-send').classList.toggle('loading', chat.busy);
}

function openChat() {
  chat.open = true;
  $('#chat-panel').hidden = false;
  $('#chat-fab').hidden = true;
  document.body.classList.add('chat-open');
  renderChat();
  updateChatForm();
  $('#chat-input').focus();
}

function closeChat() {
  chat.open = false;
  $('#chat-panel').hidden = true;
  $('#chat-fab').hidden = false;
  document.body.classList.remove('chat-open');
  $('#chat-fab').focus();
}

async function sendChat(text) {
  const content = String(text || '').trim();
  if (!content || chat.busy) return;
  if (!state.data) { toast('Najpierw wybierz ligę.', true); return; }
  chat.messages.push({ role: 'user', content });
  chat.busy = true;
  chat.t0 = performance.now();
  $('#chat-input').value = '';
  chatInputResize();
  renderChat();
  updateChatForm();
  chatSave();
  chat.timer = setInterval(() => {
    const el = $('#chat-elapsed');
    if (el) el.textContent = fmtSeconds((performance.now() - chat.t0) / 1000);
  }, 200);
  const gen = state.gen;
  const sentData = clone(state.data);
  const history = chat.messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content && !m.error)
    .map((m) => ({ role: m.role, content: m.content }));
  const res = await postJson('/api/chat', {
    messages: history,
    data: sentData,
    result: state.result && state.result.status !== 'ERROR' ? state.result : null,
    settings: { time_limit: currentLimit(), minimize_breaks: $('#minimize-breaks').checked, keep_changes: $('#keep-stable').checked },
  });
  clearInterval(chat.timer);
  chat.busy = false;
  const msg = { role: 'assistant', content: typeof res.reply === 'string' ? res.reply : '', actions: Array.isArray(res.actions) ? res.actions.map(String) : [] };
  if (res.error) msg.error = String(res.error);
  if (res.model) chat.model = String(res.model);
  chat.messages.push(msg);
  if (!msg.error) {
    if (gen === state.gen) {
      applyChatChanges(res);
      runChatUi(Array.isArray(res.ui) ? res.ui : []);
    } else if (res.data || res.result) {
      msg.actions.push('Zmian nie zastosowano: w trakcie rozmowy wczytano inną ligę.');
    }
  }
  renderChat();
  updateChatForm();
  chatSave();
  runPendingSolve();
}

/* Asystent zwraca nowe dane i/lub nowy wynik: pokazujemy je jak zwykłą zmianę i przeliczenie. */
function applyChatChanges(res) {
  const newData = res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : null;
  if (newData) {
    state.data = newData;
    afterStructuralChange();
  }
  const r = res.result;
  if (r && typeof r === 'object' && r.status) {
    const snapshot = clone(state.data);
    if (r.status === 'FEASIBLE' && $('#keep-stable').checked && state.baseline && state.baseline.key === leagueKey(snapshot)) r.stable = true;
    applyResult(r, snapshot);
  }
}

/* Polecenia „ui” od asystenta: asystent pokazuje operatorowi to, o czym mówi. */
function runChatUi(commands) {
  let delay = 150;
  for (const cmd of commands) {
    if (!cmd || typeof cmd !== 'object') continue;
    setTimeout(() => runChatCommand(cmd), delay);
    delay += 350;
  }
}

function pulse(el) {
  if (!el) return;
  el.classList.remove('pulse');
  void el.offsetWidth;  // restart animacji
  el.classList.add('pulse');
  setTimeout(() => el.classList.remove('pulse'), 3200);
}

function runChatCommand(cmd) {
  switch (cmd.type) {
    case 'highlight': {
      const el = $(`#data-pane [data-id="${CSS.escape(String(cmd.id))}"]`);
      if (!el) return;
      el.closest('details')?.setAttribute('open', '');
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      pulse(el);
      break;
    }
    case 'open_tab':
      if (['schedule', 'matrix', 'referees', 'attract', 'report'].includes(cmd.tab)) setView(cmd.tab);
      break;
    case 'open_team':
      if (state.model?.teams.includes(cmd.team)) openTeamView(cmd.team);
      break;
    case 'show_round': {
      if (!state.model) return;
      setView('schedule');
      const card = $(`#panel-schedule .round-card[data-round="${Number(cmd.round)}"]`);
      if (!card) return;
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      pulse(card);
      break;
    }
    case 'show_referees': {
      if (!refsReady()) return;
      if (cmd.result && typeof cmd.result === 'object') seedReferees(cmd.result);
      if (Number.isInteger(cmd.round)) refs.round = cmd.round;
      refs.animate = true;
      if (state.view === 'referees') { renderTabs(); ensureReferees(); } else setView('referees');
      const sec = Number.isInteger(cmd.round) ? $('#rf-round') : $('#panel-referees .rf-hero');
      if (sec) { sec.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); pulse(sec); }
      break;
    }
    case 'show_withdraw': {
      if (!refsReady() || !Array.isArray(cmd.teams)) return;
      openWithdraw({ teams: cmd.teams.filter((t) => state.model.teams.includes(t)), after: cmd.after,
        res: cmd.result && typeof cmd.result === 'object' ? cmd.result : null });
      break;
    }
    case 'show_slots': {
      const teams = Array.isArray(cmd.teams) ? cmd.teams.map(String) : [];
      if (teams.length !== 2 || !Array.isArray(cmd.slots) || !state.data) return;
      openPickForm();
      Object.assign(state.pickForm, { a: teams[0], b: teams[1], slots: { status: 'OK', teams, rounds: cmd.slots } });
      renderPickForm();
      break;
    }
    default: break;  // nieznane polecenia pomijamy
  }
}

// ============================================================ obsada sędziów (zakładka „Sędziowie”)
/* Dodatek uzgodniony z zespołem technicznym PZPN: do gotowego terminarza dobieramy sędziego głównego
 * każdego meczu (POST /api/referees). Twardo: sędzia nie prowadzi meczu drużyny ze swojego miasta;
 * cel: najkrótsze dojazdy; miękko: równe obciążenie. Kadra (`referees`) i miasta drużyn (`team_cities`)
 * to dodatkowe pola danych ligi: solver terminarza je pomija, eksport danych je zachowuje. */
const REF_LIMIT = 5;
const REF_OK = new Set(['OPTIMAL', 'FEASIBLE']);
const REF_FIELDS = ['referees', 'team_cities'];
/* Uproszczony kontur Polski (długość, szerokość geograficzna) – tło mapy dojazdów. */
const PL_OUTLINE = [[15.02, 51.11], [14.61, 51.75], [14.69, 52.09], [14.44, 52.62], [14.07, 52.98], [14.35, 53.25],
  [14.12, 53.76], [14.80, 54.05], [16.36, 54.51], [17.62, 54.85], [18.62, 54.68], [18.70, 54.44], [19.66, 54.43],
  [20.89, 54.31], [22.73, 54.33], [23.24, 54.22], [23.48, 53.91], [23.53, 53.47], [23.80, 53.09], [23.80, 52.69],
  [23.20, 52.49], [23.51, 52.02], [23.53, 51.58], [24.03, 50.71], [23.92, 50.42], [23.43, 50.31], [22.52, 49.48],
  [22.78, 49.03], [22.56, 49.09], [21.61, 49.47], [20.89, 49.33], [20.42, 49.43], [19.83, 49.22], [19.32, 49.57],
  [18.91, 49.44], [18.85, 49.50], [18.39, 49.99], [17.65, 50.05], [17.55, 50.36], [16.87, 50.47], [16.72, 50.22],
  [16.18, 50.42], [16.24, 50.70], [15.49, 50.78]];
const MAP_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const refs = {
  cache: new Map(),   // klucz (mecze + kadra + miasta) -> odpowiedź /api/referees
  res: null, key: null,               // ostatnia odpowiedź (także błąd, którego nie zapamiętujemy w cache)
  shown: null, shownTeams: '',        // ostatnio pokazana obsada (w trakcie przeliczania zostaje przygaszona)
  loading: false, pending: false, t0: 0, timer: null, recalc: null,
  round: 1, animate: true, hot: null, drawn: null,
  cities: null, citiesLoading: null,  // GET /api/cities: {miasto: [lat, lon]}
  rosterOpen: false, teamsOpen: false,
};

const fmtInt = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

function refsReady() { return state.result?.status === 'FEASIBLE' && !!state.model; }

/* Koperta zapytania: drużyny i mecze z wyniku, kadra i miasta drużyn z bieżących danych. */
function refPayload() {
  const d = clone(state.resultData || state.data || {});
  for (const k of REF_FIELDS) {
    if (state.data && state.data[k] !== undefined) d[k] = clone(state.data[k]); else delete d[k];
  }
  return { data: d, matches: (state.result?.matches || []).map((m) => ({ round: m.round, home: m.home, away: m.away })) };
}

function refKey(p) {
  return JSON.stringify([teamsOf(p.data), p.matches.map(matchKey).sort(), p.data.referees ?? null, p.data.team_cities ?? null]);
}

function cacheRef(key, res) {
  refs.cache.delete(key);
  refs.cache.set(key, res);
  while (refs.cache.size > 12) refs.cache.delete(refs.cache.keys().next().value);
}

function loadCities() {
  if (refs.cities || refs.citiesLoading) return;
  refs.citiesLoading = fetch('/api/cities').then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j && j.cities) refs.cities = j.cities; })
    .catch(() => {})
    .finally(() => { refs.citiesLoading = null; });
}

/* Liczymy po otwarciu zakładki i po każdej zmianie terminarza, kadry albo miast (cache po treści). */
function ensureReferees(force = false) {
  if (state.view !== 'referees' || !refsReady()) return;
  loadCities();
  const p = refPayload();
  const key = refKey(p);
  const known = refs.cache.has(key) || (!force && refs.key === key && refs.res);
  if (!known) {
    if (refs.loading) refs.pending = true;
    else requestReferees(p, key);
  }
  renderReferees();
}

async function requestReferees(p, key) {
  refs.loading = true;
  refs.pending = false;
  refs.t0 = performance.now();
  clearInterval(refs.timer);
  refs.timer = setInterval(() => {
    const s = (performance.now() - refs.t0) / 1000;
    const t = $('#rf-busy-time');
    if (t) t.textContent = fmtSeconds(s);
    const bar = $('#rf-busy-bar');
    if (bar) bar.style.width = `${Math.min(100, (100 * s) / REF_LIMIT)}%`;
  }, 100);
  const res = await postJson('/api/referees', { ...p, time_limit: REF_LIMIT });
  clearInterval(refs.timer);
  refs.loading = false;
  if (res.status !== 'ERROR') cacheRef(key, res);
  refs.res = res;
  refs.key = key;
  refs.animate = true;
  if (state.view !== 'referees' || !refsReady()) return;
  if (refs.pending || refKey(refPayload()) !== key) ensureReferees();
  else renderReferees();
}

/* Obsada policzona przez asystenta: ta sama, o której mówi w rozmowie (gdy pasuje do terminarza i kadry). */
function seedReferees(res) {
  if (!res || !REF_OK.has(res.status) || !Array.isArray(res.matches) || !refsReady()) return;
  const p = refPayload();
  if (p.matches.map(matchKey).sort().join('\n') !== res.matches.map(matchKey).sort().join('\n')) return;
  const roster = Array.isArray(p.data.referees) && p.data.referees.length ? p.data.referees : null;
  if (!!roster === !!res.example_referees) return;
  if (roster && roster.map((r) => String(r.id ?? r.name ?? '')).join('|') !== (res.referees || []).map((r) => r.id).join('|')) return;
  cacheRef(refKey(p), res);
}

// ---------------------------------------------------------- kadra i miasta drużyn (edycja)
function rosterRows(res) {
  const d = state.data;
  if (Array.isArray(d?.referees) && d.referees.length) {
    return { custom: true, rows: d.referees.map((r, i) => ({ id: String(r?.id ?? r?.name ?? `S${String(i + 1).padStart(2, '0')}`), city: String(r?.city ?? '') })) };
  }
  if (res?.example_referees && Array.isArray(res.referees)) return { custom: false, rows: res.referees.map((r) => ({ id: r.id, city: r.city })) };
  return { custom: false, rows: [] };
}

/* Pierwsza zmiana przykładowej kadry zapisuje ją do danych ligi (pole `referees`). */
function materializeRoster() {
  if (!Array.isArray(state.data.referees) || !state.data.referees.length) {
    state.data.referees = rosterRows(refs.shown).rows.map((r) => ({ id: r.id, city: r.city }));
  }
  return state.data.referees;
}

/* Kadra i miasta nie zmieniają terminarza: aktualizujemy kopię danych wyniku (bez „przelicz teraz”). */
function commitRefData(msg) {
  if (state.resultData) {
    for (const k of REF_FIELDS) {
      if (state.data[k] === undefined) delete state.resultData[k]; else state.resultData[k] = clone(state.data[k]);
    }
  }
  syncJson();
  clearTimeout(refs.recalc);
  const run = () => { if (listPop.open) refs.recalc = setTimeout(run, 400); else { refs.recalc = null; ensureReferees(); } };
  refs.recalc = setTimeout(run, 400);
  renderReferees();
  if (msg) toast(msg);
}

function knownCities() {
  return refs.cities || refs.shown?.coords || {};
}

function cityItems() {
  const teamsIn = new Map();
  for (const [t, c] of Object.entries(refs.shown?.team_cities || {})) {
    if (!teamsIn.has(c)) teamsIn.set(c, []);
    teamsIn.get(c).push(t);
  }
  return Object.keys(knownCities()).sort((a, b) => a.localeCompare(b, 'pl'))
    .map((c) => ({ value: c, label: c, sub: teamsIn.has(c) ? `stadion: ${teamsIn.get(c).join(', ')}` : '' }));
}

function nextRefId(rows) {
  const used = new Set(rows.map((r) => r.id));
  let k = rows.reduce((mx, r) => Math.max(mx, Number((/^S(\d+)$/.exec(r.id) || [])[1]) || 0), 0) + 1;
  while (used.has(`S${String(k).padStart(2, '0')}`)) k += 1;
  return `S${String(k).padStart(2, '0')}`;
}

function addReferee() {
  const roster = materializeRoster();
  const busy = new Set([...roster.map((r) => r.city), ...Object.values(refs.shown?.team_cities || {})]);
  const city = Object.keys(knownCities()).sort((a, b) => a.localeCompare(b, 'pl')).find((c) => !busy.has(c)) || 'Warszawa';
  const id = nextRefId(roster);
  roster.push({ id, city });
  refs.rosterOpen = true;
  commitRefData();
  const btn = $(`#panel-referees [data-action="ref-city"][data-ri="${roster.length - 1}"]`);
  if (btn) {
    btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    openCityPick(btn);
  }
  toast(`Dodano sędziego ${id} – wybierz jego miasto.`);
}

function deleteReferee(i) {
  const roster = materializeRoster();
  if (roster.length <= 1 || !roster[i]) return;
  const [r] = roster.splice(i, 1);
  commitRefData(`Usunięto sędziego ${r.id} z kadry.`);
}

function resetRoster() {
  delete state.data.referees;
  commitRefData('Przywrócono przykładową kadrę sędziów.');
}

/* Lista miast przy przycisku: kadra (data-ri) albo drużyna (data-team). */
function openCityPick(btn) {
  const team = btn.dataset.team;
  const ri = btn.dataset.ri != null ? Number(btn.dataset.ri) : null;
  const current = team != null ? (state.data.team_cities?.[team] ?? refs.shown?.team_cities?.[team] ?? null)
    : (rosterRows(refs.shown).rows[ri]?.city ?? null);
  const sel = team != null ? `[data-action="ref-team-city"][data-team="${CSS.escape(team)}"]` : `[data-action="ref-city"][data-ri="${ri}"]`;
  openListPop(btn, {
    items: cityItems(), current, search: true, placeholder: 'Szukaj miasta…', focusSel: `#panel-referees ${sel}`,
    onPick: (city) => {
      if (city === current) return;
      if (team != null) {
        state.data.team_cities = { ...(state.data.team_cities || {}), [team]: city };
        commitRefData(`${team}: miasto ${city}.`);
      } else {
        const roster = materializeRoster();
        if (!roster[ri]) return;
        roster[ri] = { ...roster[ri], city };
        commitRefData(`Sędzia ${roster[ri].id ?? ''}: miasto ${city}.`);
      }
    },
  });
}

// ---------------------------------------------------------- widok
function refRoundMatches(res, r) {
  const order = new Map((state.model?.teams || []).map((t, i) => [t, i]));
  return (res.matches || []).filter((m) => m.round === r).sort((a, b) => (order.get(a.home) ?? 0) - (order.get(b.home) ?? 0));
}

function cityBtnHtml(attrs, city, label) {
  return `<button type="button" class="rf-city${city ? '' : ' empty'}" ${attrs} aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}">
    ${icon('i-pin')}<span>${esc(city || 'wybierz miasto')}</span>${icon('i-chev-down', 'ico chev')}</button>`;
}

function refHeroHtml(res) {
  const opt = res.status === 'OPTIMAL';
  const tile = (value, label, cls = '') => `<div class="ts rf-tile ${cls}"><div class="ts-value">${value}</div><div class="ts-label">${label}</div></div>`;
  const load = res.load_min === res.load_max ? `${res.load_min}` : `${res.load_min}–${res.load_max}`;
  const nRefs = (res.referees || []).length;
  const ignored = res.ignored_referees || [];
  return `<section class="rf-hero">
    <div class="rf-kicker"><span class="kind-ico rf-ico">${icon('i-whistle')}</span>Obsada sędziów
      <span class="badge ${opt ? 'badge-ok' : 'badge-muted'}" title="${opt ? 'Solver udowodnił, że krótszego łącznego dojazdu przy tych zasadach nie ma.' : 'Najlepsza obsada znaleziona w limicie czasu.'}">${opt ? 'najlepsza możliwa' : 'najlepsza w limicie czasu'}</span>
      <span class="rf-time">${fmtSeconds(res.seconds)}</span></div>
    <p class="rf-summary">${esc(res.summary)}</p>
    <div class="rf-tiles">
      ${tile(`${fmtInt(res.total_km)}<small>km</small>`, 'łączny dojazd sędziów')}
      ${tile(res.saving_pct != null ? `−${res.saving_pct}<small>%</small>` : '—', `vs obsada po kolei${res.baseline_km ? ` (${fmtInt(res.baseline_km)} km)` : ''} ${tip('Obsada po kolei: sędziowie przydzielani kolejno z listy, bez patrzenia na odległość (przy tych samych zasadach). To punkt odniesienia dla oszczędności.', 'tip-right')}`, 'ok')}
      ${tile(`${fmtInt(res.avg_km)}<small>km</small>`, 'średnio na mecz')}
      ${tile(load, `${plural(res.load_max, 'mecz', 'mecze', 'meczów')} na sędziego`)}
    </div>
    <p class="rf-note">${icon('i-info')}<span>Odległości w linii prostej między miastami (bez sieci dróg).${res.example_referees
    ? ` Kadra jest przykładowa (${nRefs} ${plural(nRefs, 'sędzia', 'sędziów', 'sędziów')} z różnych miast) – <button class="link-btn" data-action="ref-roster">podmień ją na swoją</button>.` : ''}</span></p>
    ${ignored.length ? `<p class="rf-note warn">${icon('i-alert')}<span>Pominięto sędziów z nieznanym miastem: ${esc(ignored.join(', '))} – ustaw miasto w kadrze.</span></p>` : ''}
    <ul class="rf-rules">${(res.rules || []).map((r) => `<li>${icon('i-check')}${esc(r)}</li>`).join('')}</ul>
  </section>`;
}

function refProblemHtml(res) {
  const st = res.status;
  const [cls, ic, title] = {
    MISSING_CITIES: ['warn', 'i-pin', 'Brakuje miast drużyn'],
    TOO_FEW_REFEREES: ['bad', 'i-alert', 'Za mało sędziów w kadrze'],
    INFEASIBLE: ['bad', 'i-x', 'Nie da się obsadzić wszystkich meczów'],
    NO_SCHEDULE: ['warn', 'i-calendar', 'Brak terminarza'],
  }[st] || ['bad', 'i-alert', 'Nie udało się policzyć obsady'];
  let text = st === 'ERROR' || !res.summary ? (res.error || 'Spróbuj ponownie.') : res.summary;
  let extra = '';
  if (st === 'MISSING_CITIES') {
    const missing = res.missing || [];
    text = `Sędzia nie może prowadzić meczu drużyny ze swojego miasta, więc potrzebne jest miasto każdej drużyny. Nie rozpoznano: ${missing.join(', ')}. Wybierz miasta – obsada przeliczy się sama.`;
    extra = `<div class="rf-team-grid rf-missing">${missing.map((t) => `<div class="rf-team-row"><span class="rf-team">${esc(t)}</span>${cityBtnHtml(`data-action="ref-team-city" data-team="${esc(t)}"`, state.data?.team_cities?.[t] || '', `Miasto drużyny ${t}`)}</div>`).join('')}</div>`;
  } else if (st === 'TOO_FEW_REFEREES' || st === 'INFEASIBLE') {
    extra = `<div class="rf-actions"><button class="btn btn-small btn-primary" data-action="ref-add">${icon('i-plus')}Dodaj sędziego</button>
      ${Array.isArray(state.data?.referees) ? `<button class="btn btn-small btn-ghost" data-action="ref-reset">${icon('i-undo')}Przywróć przykładową kadrę</button>` : ''}</div>`;
  } else if (st === 'ERROR') {
    extra = `<div class="rf-actions"><button class="btn btn-small btn-secondary" data-action="ref-retry">${icon('i-refresh')}Spróbuj ponownie</button></div>`;
  }
  return `<div class="hero ${cls} rf-problem"><div class="hero-ico">${icon(ic)}</div><div class="grow"><h3>${title}</h3><p>${esc(text)}</p>${extra}</div></div>`;
}

function refRoundHtml(res) {
  const m = state.model;
  const R = m.R;
  const r = refs.round = Math.min(Math.max(1, refs.round || 1), R);
  const ms = refRoundMatches(res, r);
  const total = ms.reduce((s, x) => s + x.km, 0);
  const maxKm = Math.max(1, ...ms.map((x) => x.km));
  const rows = ms.map((x, i) => `<tr data-mi="${i}" class="m${i}">
      <td><div class="rf-match"><strong>${esc(x.home)}</strong><span class="sep">–</span><span>${esc(x.away)}</span></div><div class="rf-sub">${icon('i-pin')}${esc(x.venue)}</div></td>
      <td><span class="id-badge rf-id">${esc(x.referee)}</span><div class="rf-sub">${icon('i-whistle')}${esc(x.referee_city)}</div></td>
      <td class="num"><div class="rf-km"><span class="rf-bar" aria-hidden="true"><i style="width:${Math.round((100 * x.km) / maxKm)}%"></i></span><span><strong>${fmtInt(x.km)}</strong> km</span></div></td></tr>`).join('');
  const leg = m.legs === 2 ? ` · ${r <= m.perLeg ? 'jesień' : 'wiosna'}` : '';
  return `<section class="rf-round" id="rf-round">
    <div class="rf-round-head">
      <div class="rf-stepper">
        <button class="icon-btn" data-action="ref-prev" title="Poprzednia kolejka (strzałka w lewo)" aria-label="Poprzednia kolejka"${r <= 1 ? ' disabled' : ''}>${icon('i-chev-left')}</button>
        <button type="button" class="rf-round-btn" data-action="ref-round" aria-haspopup="listbox" aria-expanded="false" title="Wybierz kolejkę">Kolejka ${r}<small>z ${R}${leg}</small>${icon('i-chev-down', 'ico chev')}</button>
        <button class="icon-btn" data-action="ref-next" title="Następna kolejka (strzałka w prawo)" aria-label="Następna kolejka"${r >= R ? ' disabled' : ''}>${icon('i-chev-right')}</button>
      </div>
      <div class="rf-round-meta">${ms.length ? `dojazdy w kolejce: <strong>${fmtInt(total)} km</strong> · średnio ${fmtInt(total / ms.length)} km` : 'brak meczów'}</div>
    </div>
    <div class="rf-round-body">
      <figure class="rf-mapbox">
        <div class="rf-map" id="rf-map" role="img" aria-label="Mapa dojazdów sędziów w kolejce ${r}"></div>
        <figcaption class="rf-legend"><span><i class="lg-venue"></i>stadion gospodarza</span><span><i class="lg-origin"></i>miasto sędziego</span><span><i class="lg-line"></i>dojazd sędziego</span></figcaption>
      </figure>
      <div class="rf-table-wrap"><table class="rf-table">
        <thead><tr><th>Mecz · stadion</th><th>Sędzia · skąd</th><th class="num">Dojazd</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>
  </section>`;
}

function refRosterHtml(res) {
  const { custom, rows } = rosterRows(res);
  if (!rows.length) return '';
  const stats = new Map((res.referees || []).map((x) => [x.id, x]));
  const maxM = Math.max(1, ...(res.referees || []).map((x) => x.matches));
  const open = refs.rosterOpen || ['TOO_FEW_REFEREES', 'INFEASIBLE'].includes(res.status);
  const body = rows.map((r, i) => {
    const s = stats.get(r.id);
    const fresh = s && norm(s.city) === norm(r.city);
    const dash = '<span class="muted">—</span>';
    return `<tr><td><span class="id-badge rf-id">${esc(r.id)}</span></td>
      <td>${cityBtnHtml(`data-action="ref-city" data-ri="${i}"`, r.city, `Miasto sędziego ${r.id}`)}</td>
      <td class="num">${fresh ? `<span class="rf-km"><span class="rf-bar" aria-hidden="true"><i style="width:${Math.round((100 * s.matches) / maxM)}%"></i></span><strong>${s.matches}</strong></span>` : dash}</td>
      <td class="num">${fresh ? `${fmtInt(s.km)} km` : dash}</td>
      <td class="num">${fresh && s.matches ? `${fmtInt(s.avg_km)} km` : dash}</td>
      <td class="rf-del"><button class="icon-btn" data-action="ref-del" data-ri="${i}" title="Usuń sędziego ${esc(r.id)}" aria-label="Usuń sędziego ${esc(r.id)}"${rows.length <= 1 ? ' disabled' : ''}>${icon('i-trash')}</button></td></tr>`;
  }).join('');
  return `<details class="rf-fold" id="rf-roster"${open ? ' open' : ''}>
    <summary><span class="kind-ico">${icon('i-group')}</span>Kadra sędziów<span class="count">${rows.length}</span>${custom ? '' : '<span class="badge badge-muted">przykładowa</span>'}${icon('i-chev-down', 'ico chev')}</summary>
    <div class="rf-fold-body">
      <p class="rf-hint">Kliknij miasto, aby je zmienić. Każda zmiana od razu przelicza obsadę i trafia do danych ligi (pole <code>referees</code> w pobieranym pliku).</p>
      <div class="rf-table-wrap"><table class="rf-table rf-roster">
        <thead><tr><th>Sędzia</th><th>Miasto</th><th class="num">Mecze</th><th class="num">Dojazd łącznie</th><th class="num">Średnio</th><th></th></tr></thead>
        <tbody>${body}</tbody>
      </table></div>
      <div class="rf-actions">
        <button class="btn btn-small btn-secondary" data-action="ref-add">${icon('i-plus')}Dodaj sędziego</button>
        ${custom ? `<button class="btn btn-small btn-ghost" data-action="ref-reset">${icon('i-undo')}Przywróć przykładową kadrę</button>` : ''}
      </div>
    </div>
  </details>`;
}

function refTeamsHtml(res) {
  if (!res.team_cities) return '';
  const teams = state.model.teams;
  const manual = state.data?.team_cities || {};
  const rows = teams.map((t) => `<div class="rf-team-row"><span class="rf-team">${esc(t)}</span>${cityBtnHtml(`data-action="ref-team-city" data-team="${esc(t)}"`, manual[t] || res.team_cities[t] || '', `Miasto drużyny ${t}`)}</div>`).join('');
  return `<details class="rf-fold" id="rf-teams"${refs.teamsOpen ? ' open' : ''}>
    <summary><span class="kind-ico">${icon('i-home')}</span>Miasta drużyn<span class="count">${teams.length}</span>${icon('i-chev-down', 'ico chev')}</summary>
    <div class="rf-fold-body">
      <p class="rf-hint">Miasto stadionu każdej drużyny – rozpoznane z nazwy klubu. Popraw, jeśli drużyna gra gdzie indziej (pole <code>team_cities</code>).</p>
      <div class="rf-team-grid">${rows}</div>
    </div>
  </details>`;
}

function refLoadingHtml() {
  return `<div class="rf-loading"><div class="busy-box" role="status" aria-live="polite">
    <div class="spinner" aria-hidden="true"></div>
    <div class="busy-title">Obsadzam sędziów…</div>
    <div class="busy-sub">Najkrótsze dojazdy, bez meczów drużyn z miasta sędziego, z równym obciążeniem · <span id="rf-busy-time">${fmtSeconds(0)}</span></div>
    <div class="progress"><div class="progress-bar" id="rf-busy-bar"></div></div>
  </div></div>`;
}

function renderReferees() {
  const host = $('#panel-referees');
  if (!host) return;
  if (!refsReady()) { host.innerHTML = ''; refs.shown = null; return; }
  const key = refKey(refPayload());
  const teamsKey = JSON.stringify(state.model.teams);
  let res = refs.cache.get(key) || (refs.key === key ? refs.res : null);
  const waiting = !res;
  if (res) { refs.shown = res; refs.shownTeams = teamsKey; } else if (refs.shown && refs.shownTeams === teamsKey) res = refs.shown;
  if (!res) { host.innerHTML = refLoadingHtml(); return; }
  const ok = REF_OK.has(res.status);
  const busy = waiting && (refs.loading || refs.recalc);
  host.innerHTML = `<div class="rf${busy ? ' is-busy' : ''}">
    ${busy ? `<div class="rf-busy-pill" role="status"><span class="spinner sm" aria-hidden="true"></span>Przeliczam obsadę… <span id="rf-busy-time" class="muted"></span></div>` : ''}
    ${ok ? refHeroHtml(res) + refRoundHtml(res) : refProblemHtml(res)}
    ${refRosterHtml(res)}${ok ? refTeamsHtml(res) : ''}
  </div>`;
  refs.drawn = ok ? res : null;
  refs.hot = null;
  if (ok) drawRefMap(true);
}

/* Zmiana kolejki: przerysowujemy tylko sekcję kolejki (podsumowanie i kadra zostają). */
function setRefRound(r, keepFocus) {
  const R = state.model?.R || 1;
  const nr = Math.min(Math.max(1, r), R);
  if (nr === refs.round && $('#rf-round')) return;
  refs.round = nr;
  refs.animate = true;
  const sec = $('#rf-round');
  if (!sec || !refs.drawn) { renderReferees(); return; }
  sec.outerHTML = refRoundHtml(refs.drawn);
  refs.hot = null;
  drawRefMap(true);
  if (keepFocus) {
    const b = $(`#rf-round [data-action="${keepFocus}"]`);
    (b && !b.disabled ? b : $('#rf-round .rf-round-btn'))?.focus({ preventScroll: true });
  }
}

function openRoundPick(btn) {
  const res = refs.drawn;
  if (!res) return;
  const items = Array.from({ length: state.model.R }, (_, i) => {
    const km = (res.matches || []).filter((m) => m.round === i + 1).reduce((s, m) => s + m.km, 0);
    return { value: i + 1, label: `Kolejka ${i + 1}`, sub: `${fmtInt(km)} km` };
  });
  openListPop(btn, { items, current: refs.round, focusSel: '#rf-round .rf-round-btn', onPick: (r) => setRefRound(r) });
}

// ---------------------------------------------------------- mapa dojazdów (SVG)
const measureCtx = document.createElement('canvas').getContext('2d');
function textWidth(s, font) {
  if (!measureCtx) return s.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(s).width;
}

function drawRefMap(animate = false) {
  const host = $('#rf-map');
  const res = refs.drawn;
  if (!host || !res?.coords) return;
  const W = Math.round(host.clientWidth);
  if (!W) return;
  host.dataset.w = String(W);
  host.innerHTML = refMapSvg(res, refs.round, W, animate && refs.animate);
  refs.animate = false;
  refMapRO?.observe(host);
}

const refMapRO = 'ResizeObserver' in window ? new ResizeObserver((entries) => {
  for (const e of entries) {
    const host = e.target;
    if (host.isConnected && Math.round(host.clientWidth) !== Number(host.dataset.w)) requestAnimationFrame(() => drawRefMap(false));
  }
}) : null;

function refMapSvg(res, r, W, animate) {
  const K = Math.cos((52 * Math.PI) / 180);
  const LON0 = 13.95; const LON1 = 24.25; const LAT0 = 48.85; const LAT1 = 54.98;
  const pad = 8;
  const s = (W - 2 * pad) / ((LON1 - LON0) * K);
  const H = Math.round((LAT1 - LAT0) * s + 2 * pad);
  const P = (lat, lon) => [pad + (lon - LON0) * K * s, pad + (LAT1 - lat) * s];
  const at = (c) => (res.coords[c] ? P(res.coords[c][0], res.coords[c][1]) : null);
  const f = (v) => v.toFixed(1);
  const ms = refRoundMatches(res, r);
  const venues = new Map();
  const origins = new Map();
  ms.forEach((m, i) => {
    if (!venues.has(m.venue)) venues.set(m.venue, []);
    venues.get(m.venue).push(i);
    if (!origins.has(m.referee_city)) origins.set(m.referee_city, []);
    origins.get(m.referee_city).push(i);
  });
  const cls = (ids) => ids.map((i) => `m${i}`).join(' ');
  const outline = `M${PL_OUTLINE.map(([lon, lat]) => P(lat, lon).map(f).join(' ')).join('L')}Z`;
  let back = '';
  for (const c of new Set(Object.values(res.team_cities || {}))) {
    const p = at(c);
    if (p && !venues.has(c)) back += `<circle class="c-team" cx="${f(p[0])}" cy="${f(p[1])}" r="3"><title>${esc(c)} – stadion</title></circle>`;
  }
  for (const c of new Set((res.referees || []).map((x) => x.city))) {
    const p = at(c);
    if (p && !origins.has(c)) back += `<circle class="c-ref" cx="${f(p[0])}" cy="${f(p[1])}" r="3.2"><title>${esc(c)} – sędzia z kadry</title></circle>`;
  }
  const boxes = [];  // zajęte prostokąty: znaczniki, pigułki km, nazwy miast
  const hits = (b) => boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  const inside = (b) => b[0] >= 1 && b[1] >= 1 && b[2] <= W - 1 && b[3] <= H - 1;
  const marks = [];
  for (const [c, ids] of venues) {
    const p = at(c);
    if (!p) continue;
    const ring = origins.has(c);
    boxes.push([p[0] - 8, p[1] - 8, p[0] + 8, p[1] + 8]);
    marks.push(`<circle class="rf-venue ${cls(ids)}" cx="${f(p[0])}" cy="${f(p[1])}" r="5.5"><title>${esc(c)} – stadion gospodarza</title></circle>`);
    if (ring) marks.push(`<circle class="rf-origin ring ${cls(origins.get(c))}" cx="${f(p[0])}" cy="${f(p[1])}" r="9"><title>${esc(c)} – stąd jedzie sędzia</title></circle>`);
  }
  for (const [c, ids] of origins) {
    const p = at(c);
    if (!p || venues.has(c)) continue;
    boxes.push([p[0] - 7, p[1] - 7, p[0] + 7, p[1] + 7]);
    marks.push(`<circle class="rf-origin ${cls(ids)}" cx="${f(p[0])}" cy="${f(p[1])}" r="5"><title>${esc(c)} – miasto sędziego</title></circle>`);
  }
  let lines = '';
  let pills = '';
  const pillFont = `700 11.5px ${MAP_FONT}`;
  ms.forEach((m, i) => {
    const a = at(m.referee_city);
    const b = at(m.venue);
    if (!a || !b) return;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(0.2 * len, 40);
    const c = [(a[0] + b[0]) / 2 - (dy / len) * bend, (a[1] + b[1]) / 2 + (dx / len) * bend];
    const q = (t) => [(1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]];
    let arc = 0;
    let prev = a;
    for (let k = 1; k <= 12; k += 1) { const p = q(k / 12); arc += Math.hypot(p[0] - prev[0], p[1] - prev[1]); prev = p; }
    // grot strzałki tuż przed kropką stadionu, w kierunku stycznej na końcu łuku
    const tx = b[0] - c[0];
    const ty = b[1] - c[1];
    const tl = Math.hypot(tx, ty) || 1;
    const ux = tx / tl;
    const uy = ty / tl;
    const tip = [b[0] - ux * 6.5, b[1] - uy * 6.5];
    const base = [tip[0] - ux * 7, tip[1] - uy * 7];
    const arrow = `M${f(tip[0])} ${f(tip[1])}L${f(base[0] - uy * 4)} ${f(base[1] + ux * 4)}L${f(base[0] + uy * 4)} ${f(base[1] - ux * 4)}Z`;
    const d = `M${f(a[0])} ${f(a[1])}Q${f(c[0])} ${f(c[1])} ${f(b[0])} ${f(b[1])}`;
    const st = `style="--len:${f(arc + 2)};--i:${i}"`;
    lines += `<path class="rf-line ${animate ? 'draw ' : ''}m${i}" d="${d}" ${st}/>
      <g class="${animate ? 'pop' : ''}" ${st}><path class="rf-arrow m${i}" d="${arrow}"/></g>
      <path class="rf-hit" data-mi="${i}" d="${d}"><title>${esc(`${m.referee} (${m.referee_city}) → ${m.home} – ${m.away}, ${m.venue}: ${m.km} km`)}</title></path>`;
    const label = `${fmtInt(m.km)} km`;
    const w = textWidth(label, pillFont) + 12;
    const h = 18;
    let best = null;
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78]) {
      const p = q(t);
      const box = [p[0] - w / 2, p[1] - h / 2, p[0] + w / 2, p[1] + h / 2];
      if (inside(box) && !hits(box)) { best = box; break; }
      if (!best) best = box;
    }
    boxes.push(best);
    pills += `<g class="${animate ? 'pop' : ''}" ${st}><g class="rf-pill m${i}" data-mi="${i}"><rect x="${f(best[0])}" y="${f(best[1])}" width="${f(w)}" height="${h}" rx="9"/>
      <text x="${f((best[0] + best[2]) / 2)}" y="${f((best[1] + best[3]) / 2)}">${label}</text></g></g>`;
  });
  // Nazwy miast: najpierw stadiony (zawsze), potem miasta sędziów (gdy jest miejsce).
  let names = '';
  const place = (c, p, r0, strong) => {
    const font = `${strong ? 700 : 600} ${strong ? 12 : 11.5}px ${MAP_FONT}`;
    const w = textWidth(c, font);
    const h = 13;
    const g = r0 + 4;
    const cand = [
      [p[0] + g, p[1] + 4, 'start'], [p[0] - g, p[1] + 4, 'end'], [p[0], p[1] - g - 2, 'middle'], [p[0], p[1] + g + 10, 'middle'],
      [p[0] + g - 2, p[1] - g + 2, 'start'], [p[0] - g + 2, p[1] - g + 2, 'end'], [p[0] + g - 2, p[1] + g + 8, 'start'], [p[0] - g + 2, p[1] + g + 8, 'end'],
    ];
    let best = null;
    for (const [x, y, anchor] of cand) {
      const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
      const box = [x0 - 2, y - h + 2, x0 + w + 2, y + 3];
      if (inside(box) && !hits(box)) { best = [x, y, anchor, box]; break; }
    }
    if (!best && strong) {
      const [x, y, anchor] = cand[0][0] + w < W ? cand[0] : cand[1];
      best = [x, y, anchor, null];
    }
    if (!best) return;
    if (best[3]) boxes.push(best[3]);
    names += `<text class="rf-name${strong ? ' v' : ''}" x="${f(best[0])}" y="${f(best[1])}" text-anchor="${best[2]}">${esc(c)}</text>`;
  };
  for (const c of venues.keys()) { const p = at(c); if (p) place(c, p, origins.has(c) ? 9 : 5.5, true); }
  for (const c of origins.keys()) { const p = at(c); if (p && !venues.has(c)) place(c, p, 5, false); }
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <path class="pl" d="${outline}"/>${back}<g class="rf-lines">${lines}</g>${marks.join('')}${names}${pills}</svg>`;
}

function setRefHot(i) {
  if (refs.hot === i) return;
  refs.hot = i;
  const host = $('#panel-referees');
  $('#rf-map svg')?.classList.toggle('has-hot', i !== null);
  for (const el of $$('.hot', host)) el.classList.remove('hot');
  if (i !== null) for (const el of $$(`.m${i}`, host)) el.classList.add('hot');
}

// ---------------------------------------------------------- lista do wyboru (miasto, kolejka)
const listPop = { open: false, items: [], view: [], query: '', active: 0, current: null, onPick: null, search: false, anchor: null, focusSel: '' };

function openListPop(anchor, opts) {
  if (listPop.open) closeListPop();
  Object.assign(listPop, {
    open: true, items: opts.items || [], query: '', active: 0, current: opts.current ?? null, onPick: opts.onPick,
    search: !!opts.search, anchor, focusSel: opts.focusSel || '',
  });
  $('#lp-search-wrap').hidden = !listPop.search;
  $('#lp-input').value = '';
  $('#lp-input').placeholder = opts.placeholder || 'Szukaj…';
  renderListPop();
  listPop.active = Math.max(0, listPop.view.findIndex((o) => o.value === listPop.current));
  renderListPop();
  $('#list-pop').hidden = false;
  placeListPop();
  anchor.setAttribute('aria-expanded', 'true');
  (listPop.search ? $('#lp-input') : $('#lp-list')).focus({ preventScroll: true });
  $(`#lp-${listPop.active}`)?.scrollIntoView({ block: 'nearest' });
}

function renderListPop() {
  const q = norm(listPop.query.trim());
  listPop.view = listPop.items.filter((o) => !q || norm(`${o.label} ${o.sub || ''}`).includes(q));
  if (listPop.active >= listPop.view.length) listPop.active = Math.max(0, listPop.view.length - 1);
  $('#lp-list').innerHTML = listPop.view.map((o, i) => {
    const cur = o.value === listPop.current;
    return `<div class="lp-item${i === listPop.active ? ' active' : ''}${cur ? ' current' : ''}" role="option" id="lp-${i}" data-lp="${i}" aria-selected="${cur}">
      <span class="lp-label">${esc(o.label)}</span>${o.sub ? `<span class="lp-sub">${esc(o.sub)}</span>` : ''}${cur ? icon('i-check', 'ico lp-check') : ''}</div>`;
  }).join('') || '<div class="lp-empty">Brak pozycji pasujących do wyszukiwania.</div>';
  const owner = listPop.search ? $('#lp-input') : $('#lp-list');
  owner.setAttribute('aria-activedescendant', listPop.view.length ? `lp-${listPop.active}` : '');
}

function placeListPop() {
  const pop = $('#list-pop');
  const r = listPop.anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(Math.max(r.width, 250), vw - 16);
  const below = vh - r.bottom - 12;
  const above = r.top - 12;
  const down = below >= 240 || below >= above;
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, vw - w - 8))}px`;
  pop.style.maxHeight = `${Math.min(340, down ? below : above)}px`;
  pop.style.top = down ? `${r.bottom + 6}px` : '';
  pop.style.bottom = down ? '' : `${vh - r.top + 6}px`;
}

function closeListPop(focus = false) {
  if (!listPop.open) return;
  listPop.open = false;
  $('#list-pop').hidden = true;
  if (listPop.anchor?.isConnected) {
    listPop.anchor.setAttribute('aria-expanded', 'false');
    if (focus) listPop.anchor.focus({ preventScroll: true });
  }
}

function pickListPop(i) {
  const o = listPop.view[i];
  if (!o) return;
  const { onPick, focusSel } = listPop;
  closeListPop();
  onPick?.(o.value);
  if (focusSel) $(focusSel)?.focus({ preventScroll: true });
}

function bindRefereeEvents() {
  const panel = $('#panel-referees');
  panel.addEventListener('mouseover', (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-mi]') : null;
    setRefHot(el ? Number(el.dataset.mi) : null);
  });
  panel.addEventListener('mouseleave', () => setRefHot(null));
  panel.addEventListener('toggle', (e) => {
    if (e.target.id === 'rf-roster') refs.rosterOpen = e.target.open;
    if (e.target.id === 'rf-teams') refs.teamsOpen = e.target.open;
  }, true);
  // Strzałki w lewo / w prawo zmieniają kolejkę (gdy nie piszemy w polu i nic innego nie jest otwarte).
  document.addEventListener('keydown', (e) => {
    if (state.view !== 'referees' || listPop.open || e.altKey || e.ctrlKey || e.metaKey || !refs.drawn) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const t = e.target;
    if (document.querySelector('dialog[open]') || (t instanceof Element && (t.closest('input, textarea, #chat-panel, .picker')))) return;
    if (!(t === document.body || panel.contains(t))) return;
    e.preventDefault();
    const act = t instanceof HTMLElement ? t.dataset.action : '';
    setRefRound(refs.round + (e.key === 'ArrowLeft' ? -1 : 1), ['ref-prev', 'ref-next', 'ref-round'].includes(act) ? act : '');
  });

  const pop = $('#list-pop');
  pop.addEventListener('mousemove', (e) => {
    const it = e.target.closest('[data-lp]');
    if (it && Number(it.dataset.lp) !== listPop.active) {
      listPop.active = Number(it.dataset.lp);
      for (const el of $$('.lp-item', pop)) el.classList.toggle('active', el === it);
    }
  });
  pop.addEventListener('click', (e) => {
    const it = e.target.closest('[data-lp]');
    if (it) pickListPop(Number(it.dataset.lp));
  });
  $('#lp-input').addEventListener('input', (e) => {
    listPop.query = e.target.value;
    listPop.active = 0;
    renderListPop();
  });
  pop.addEventListener('keydown', (e) => {
    const n = listPop.view.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) listPop.active = (listPop.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderListPop();
      $(`#lp-${listPop.active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      listPop.active = e.key === 'Home' ? 0 : Math.max(0, n - 1);
      renderListPop();
      $(`#lp-${listPop.active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickListPop(listPop.active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeListPop(true);
    } else if (e.key === 'Tab') closeListPop(true);
  });
  document.addEventListener('mousedown', (e) => {
    if (listPop.open && !pop.contains(e.target) && !listPop.anchor?.contains(e.target)) closeListPop();
  });
  // Przewijanie strony: lista jedzie za przyciskiem (zamyka się, gdy przycisk zniknął z widoku).
  const follow = (e) => {
    if (!listPop.open || (e && pop.contains(e.target))) return;
    const r = listPop.anchor?.isConnected ? listPop.anchor.getBoundingClientRect() : null;
    if (!r || r.bottom < 0 || r.top > window.innerHeight) closeListPop(); else placeListPop();
  };
  document.addEventListener('scroll', follow, true);
  window.addEventListener('resize', () => follow());
}

function toggleListPopFor(btn, open) {
  if (listPop.open && listPop.anchor === btn) closeListPop(true);
  else open(btn);
}

// ============================================================ atrakcyjność (zakładka „Atrakcyjność”)
/* Hity sezonu (star power + derby) i ich rozłożenie po kolejkach: POST /api/attractiveness.
 * „Rozłóż hity” dopisuje do danych jedną pozycję `spread_hits` (solver rozpisuje ją na mecze rozdzielone). */
const att = { cache: new Map(), loading: false, error: null, before: null };

function attPayload() {
  const d = clone(state.resultData || state.data || {});
  for (const k of ['team_cities', 'star_power']) {
    if (state.data && state.data[k] !== undefined) d[k] = clone(state.data[k]); else delete d[k];
  }
  return { data: d, matches: (state.result?.matches || []).map((m) => ({ round: m.round, home: m.home, away: m.away })) };
}

function attKey(p) {
  return JSON.stringify([teamsOf(p.data), p.matches.map(matchKey).sort(), p.data.team_cities ?? null, p.data.star_power ?? null]);
}

async function ensureAttractiveness(force = false) {
  if (state.view !== 'attract' || !refsReady()) return;
  const p = attPayload();
  const key = attKey(p);
  if ((!att.cache.has(key) && (!att.error || att.error.key !== key || force)) && !att.loading) {
    att.loading = true;
    att.error = null;
    renderAttractiveness();
    const res = await postJson('/api/attractiveness', p);
    att.loading = false;
    if (res.status === 'ERROR') att.error = { key, res }; else att.cache.set(key, res);
    if (state.view === 'attract' && refsReady() && attKey(attPayload()) !== key) { ensureAttractiveness(); return; }
  }
  renderAttractiveness();
}

function spreadHits() {
  const key = attKey(attPayload());
  const res = att.cache.get(key);
  if (!res?.top?.length || !state.data) return;
  att.before = { key, breaks: state.model?.totalBreaks ?? null, clash: res.clash_rounds.length, noHit: res.no_hit_rounds.length };
  state.data.spread_hits = { id: 'HITY', matches: res.top.map((x) => x.teams), big_stadium: true };
  afterStructuralChange({ flashId: 'HITY' });
  solve();
}

function unspreadHits() {
  if (!state.data?.spread_hits) return;
  delete state.data.spread_hits;
  att.before = null;
  afterStructuralChange();
  toast('Usunięto warunek HITY – przelicz terminarz.');
}

function attMatchHtml(x, hit) {
  const fs = Array.isArray(x.factors) ? x.factors : [];
  const why = fs.map((f, i) => (i === 0 ? `${f.name} ${f.points}` : `${f.name} +${f.points}`)).join(' · ');
  return `<span class="at-match${hit ? ' hit' : ''}">${hit ? icon('i-star') : ''}<strong>${esc(x.home)}</strong><span class="sep">–</span>${esc(x.away)}
    ${x.derby ? '<span class="badge at-derby">derby</span>' : ''}${why ? `<span class="at-why">${esc(why)}</span>` : ''}<span class="at-val" title="Przewidywana atrakcyjność: ${esc(why || 'marka + derby')}">${x.value}</span></span>`;
}

function renderAttractiveness() {
  const host = $('#panel-attract');
  if (!host) return;
  if (!refsReady()) { host.innerHTML = ''; return; }
  const key = attKey(attPayload());
  const res = att.cache.get(key);
  if (!res) {
    host.innerHTML = att.error && att.error.key === key
      ? `<div class="hero bad"><div class="hero-ico">${icon('i-alert')}</div><div class="grow"><h3>Nie udało się ocenić atrakcyjności</h3><p>${esc(att.error.res.error || '')}</p>
         <div class="rf-actions"><button class="btn btn-small btn-secondary" data-action="att-retry">${icon('i-refresh')}Spróbuj ponownie</button></div></div></div>`
      : '<div class="rf-loading"><div class="busy-box" role="status"><div class="spinner" aria-hidden="true"></div><div class="busy-title">Oceniam atrakcyjność…</div></div></div>';
    return;
  }
  const spread = state.data?.spread_hits;
  const nHits = (res.top || []).length;
  const breaks = state.model.totalBreaks;
  const clash = new Set(res.clash_rounds || []);
  const none = new Set(res.no_hit_rounds || []);
  let action;
  if (spread) {
    action = `<div class="notice info">${icon('i-check')}<span class="grow">Warunek <strong>HITY</strong> jest w danych: ${(spread.matches || []).length} hitów, każdy w innej kolejce.</span>
      <button class="btn btn-small btn-ghost" data-action="att-unspread">${icon('i-trash')}Usuń warunek</button></div>`;
  } else {
    action = `<div class="at-cta"><button class="btn btn-primary" data-action="att-spread"${nHits ? '' : ' disabled'}>${icon('i-star')}Rozłóż hity po kolejkach</button>
      <span>Dopisze do danych warunek <strong>HITY</strong> (każdy z ${nHits} hitów w innej kolejce) i przeliczy terminarz. Teraz: ${breaks} ${plural(breaks, 'przerwa', 'przerwy', 'przerw')}.</span></div>`;
  }
  let cost = '';
  if (att.before && att.before.key !== key && spread) {
    const b = att.before;
    cost = `<p class="rf-note at-cost">${icon('i-info')}<span>Koszt rozłożenia hitów: przerwy <strong>${b.breaks ?? '?'} → ${breaks}</strong>;
      kolejki z kilkoma hitami ${b.clash} → ${clash.size}; kolejki bez hitu ${b.noHit} → ${none.size}.</span></p>`;
  }
  const rows = (res.rounds || []).map((r) => {
    const hits = r.matches.filter((x) => x.hit);
    const cls = r.hits >= 2 ? 'clash' : r.hits === 0 ? 'none' : '';
    const flag = r.hits >= 2 ? `<span class="at-flag">${r.hits} hity naraz</span>` : r.hits === 0 ? '<span class="at-flag">bez hitu</span>' : '';
    const shown = hits.length ? hits.map((x) => attMatchHtml(x, true)).join('') : (r.best ? attMatchHtml(r.best, false) : '');
    return `<li class="at-row ${cls}"><span class="at-r">Kol. <strong>${r.round}</strong></span><span class="at-ms">${shown}</span>${flag}</li>`;
  }).join('');
  host.innerHTML = `<div class="rf">
    <section class="rf-hero">
      <div class="rf-kicker"><span class="kind-ico at-ico">${icon('i-star')}</span>Atrakcyjność terminarza</div>
      <p class="rf-summary">${esc(res.summary)}</p>
      ${action}${cost}
      <p class="rf-note">${icon('i-info')}<span>Przewidywany hit: jedna z ${nHits} par o najwyższej wartości – marka obu drużyn, derby (do 55 km), rywalizacje, forma i stawka w tabeli (pola <code>form</code>, <code>table</code>, <code>rivalries</code> w danych).${res.example_values ? ' Wartości marek są przykładowe (pole <code>star_power</code> w danych je nadpisuje).' : ''}</span></p>
    </section>
    <section>
      <div class="legend at-legend"><span>${icon('i-star')}hit sezonu</span><span><i class="at-sw clash"></i>dwa hity w kolejce (konkurują o widza)</span><span><i class="at-sw none"></i>kolejka bez hitu – pokazany najlepszy mecz</span></div>
      <ul class="at-rounds">${rows}</ul>
    </section>
  </div>`;
}

// ============================================================ wycofanie drużyny (okno)
const wd = { teams: new Set(), after: 0, res: null, busy: false };

function openWithdraw(prefill) {
  if (!refsReady()) return;
  const R = state.model.R;
  wd.teams = new Set(prefill?.teams || []);
  wd.after = Number.isInteger(prefill?.after) ? prefill.after : Math.min(R - 1, Math.max(playedRounds(state.resultData), Math.floor(R / 2)));
  wd.res = prefill?.res || null;
  wd.busy = false;
  renderWithdraw();
  if (!$('#withdraw-dialog').open) $('#withdraw-dialog').showModal();
}

function renderWithdraw() {
  if (!state.model) return;
  const R = state.model.R;
  const chips = state.model.teams.map((t) => `<label class="team-chip"><input type="checkbox" data-wd-team="${esc(t)}"${wd.teams.has(t) ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('');
  let out = '';
  if (wd.busy) out = `<div class="slots-busy"><span class="spinner sm" aria-hidden="true"></span>Przeliczam resztę sezonu…</div>`;
  else if (wd.res) {
    const r = wd.res;
    const ok = REF_OK.has(r.status);
    out = `<div class="notice ${ok ? 'info' : 'warn'} wd-sum">${icon(ok ? 'i-info' : 'i-alert')}<span class="grow">${esc(r.summary || r.error || '')}</span></div>`;
    if (ok) {
      const ch = r.changes || [];
      out += `<p class="wd-stats"><strong>${(r.cancelled || []).length}</strong> odwołanych meczów · <strong>${ch.length}</strong> przesuniętych · pauzy ${r.pauses_before} → <strong>${r.pauses_after}</strong> · ostatnia kolejka ${r.last_round_before} → <strong>${r.last_round_after}</strong></p>`;
      if (ch.length) {
        out += `<ul class="wd-changes">${ch.slice(0, 14).map((c) => `<li><strong>${esc(c.home)}</strong> – ${esc(c.away)}<span class="muted">kolejka ${c.from} → </span><strong>${c.to}</strong></li>`).join('')}
          ${ch.length > 14 ? `<li class="muted">i ${ch.length - 14} więcej</li>` : ''}</ul>`;
      }
    }
  }
  $('#withdraw-body').innerHTML = `
    <p class="season-lead">Drużyna wycofuje się w trakcie sezonu: jej pozostałe mecze są odwołane, a reszta sezonu jest przeliczana tak, by było jak najmniej pustych przebiegów. Rozegrane kolejki się nie zmieniają.</p>
    <div class="field"><span class="field-label">Wycofane drużyny</span><div class="ed-chips">${chips}</div></div>
    <div class="field wd-after"><span class="field-label">Po której kolejce</span>
      <div class="stepper"><button data-action="wd-step" data-delta="-1" aria-label="Wcześniej"${wd.after <= 0 ? ' disabled' : ''}>−</button><strong>${wd.after}</strong>
      <button data-action="wd-step" data-delta="1" aria-label="Później"${wd.after >= R - 1 ? ' disabled' : ''}>+</button>
      <span class="muted">${wd.after ? `rozegrane kolejki 1–${wd.after} zostają` : 'przed sezonem'} (z ${R})</span></div></div>
    <div class="wd-out">${out}</div>`;
  $('#wd-check').disabled = wd.busy || !wd.teams.size;
  $('#wd-apply').disabled = wd.busy || !wd.res || !REF_OK.has(wd.res.status);
}

async function checkWithdraw() {
  if (!wd.teams.size || wd.busy || !refsReady()) return;
  wd.busy = true;
  renderWithdraw();
  const p = refPayload();
  const res = await postJson('/api/withdraw', { data: p.data, matches: p.matches, withdrawn: [...wd.teams], played_rounds: wd.after });
  wd.busy = false;
  wd.res = res;
  if ($('#withdraw-dialog').open) renderWithdraw();
}

/* „Zastosuj”: terminarz z wycofaniem zastępuje wynik; zmiany względem pełnego terminarza są wyróżnione. */
function applyWithdraw() {
  const r = wd.res;
  if (!r || !REF_OK.has(r.status) || !state.data) return;
  const full = state.baseline;
  $('#withdraw-dialog').close();
  applyResult({
    status: 'FEASIBLE', matches: r.matches, source: 'withdraw', elapsed_seconds: r.seconds,
    withdraw: { teams: r.withdrawn, after: r.played_rounds, cancelled: (r.cancelled || []).length, changes: (r.changes || []).length },
  }, clone(state.data));
  if (full) state.baseline = full;  // kolejne „Zmieniaj jak najmniej” odnosi się do pełnej ligi
  toast(`Zastosowano wycofanie: ${r.withdrawn.join(', ')} po kolejce ${r.played_rounds}.`);
}

// ============================================================ zdarzenia
function bindEvents() {
  // Wybór ligi: przycisk z listą (wyszukiwanie, grupy, klawiatura); wybór wczytuje przykład i przelicza.
  $('#picker-btn').addEventListener('click', () => (picker.open ? closePicker() : openPicker()));
  $('#picker-btn').addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && !picker.open) { e.preventDefault(); openPicker(); }
  });
  $('#picker-search').addEventListener('input', (e) => {
    picker.query = e.target.value;
    picker.active = 0;
    renderPickerList();
  });
  $('#picker-search').addEventListener('keydown', (e) => {
    const n = picker.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!n) return;
      picker.active = (picker.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderPickerList();
      pickerScrollActive();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      picker.active = e.key === 'Home' ? 0 : Math.max(0, n - 1);
      renderPickerList();
      pickerScrollActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickExample(picker.active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePicker(true);
    } else if (e.key === 'Tab') closePicker();
  });
  $('#picker-list').addEventListener('mousemove', (e) => {
    const it = e.target.closest('[data-pk-index]');
    if (it && Number(it.dataset.pkIndex) !== picker.active) {
      picker.active = Number(it.dataset.pkIndex);
      for (const el of $$('#picker-list .pk-item')) el.classList.toggle('active', el === it);
    }
  });
  $('#picker-list').addEventListener('click', (e) => {
    const it = e.target.closest('[data-pk-index]');
    if (it) pickExample(Number(it.dataset.pkIndex));
  });
  document.addEventListener('mousedown', (e) => { if (picker.open && !$('#picker').contains(e.target)) closePicker(); });
  $('#file-input').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) loadFile(f);
    e.target.value = '';
  });

  // Plik JSON można upuścić w dowolnym miejscu okna.
  const drop = $('#drop-overlay');
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  document.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth += 1; drop.hidden = false; } });
  document.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; drop.hidden = true; } });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    dragDepth = 0;
    drop.hidden = true;
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    loadFile(f);
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.closest('#cond-dialog')) {
      onCondChange(t);
    } else if (t.name === 'lg-legs') {
      setLegs(Number(t.value));
    } else if (t.closest('#pick-dialog')) onPickChange(t);
    else if (t.id === 'pr-a' || t.id === 'pr-b') {
      state.pairForm[t.id === 'pr-a' ? 'a' : 'b'] = t.value;
      renderPairForm();
    } else if (t.closest('#season-dialog')) onSeasonChange(t);
    else if (t.dataset.wdTeam) {
      if (t.checked) wd.teams.add(t.dataset.wdTeam); else wd.teams.delete(t.dataset.wdTeam);
      wd.res = null;
      renderWithdraw();
    }
  });
  // Okna dialogowe: klik w tło zamyka (Esc obsługuje przeglądarka).
  for (const id of ['pick-dialog', 'pair-dialog', 'json-dialog', 'season-dialog', 'withdraw-dialog']) {
    const dl = $(`#${id}`);
    dl.addEventListener('click', (e) => { if (e.target === dl) dl.close(); });
  }
  $('#pick-dialog').addEventListener('close', () => { state.pickForm = null; });
  // Liga: zmiana nazwy drużyny w miejscu (Enter zapisuje, Esc anuluje), dodawanie drużyny Enterem.
  $('#league-pop').addEventListener('keydown', (e) => {
    if (e.target.id === 'lg-team-edit') {
      if (e.key === 'Enter') { e.preventDefault(); commitTeamEdit(true); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); commitTeamEdit(false); }
    } else if (e.target.id === 'lg-new-team' && e.key === 'Enter') { e.preventDefault(); addTeam(); }
  });
  $('#league-pop').addEventListener('focusout', (e) => {
    if (e.target.id === 'lg-team-edit' && league.editingTeam !== null) setTimeout(() => commitTeamEdit(true), 0);
  });
  document.addEventListener('mousedown', (e) => {
    if (league.open && !$('#league-block').contains(e.target) && !e.target.closest('dialog')) toggleLeague(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && league.open && !document.querySelector('dialog[open]')) toggleLeague(false);
  });
  $('#cond-dialog').addEventListener('close', () => { condForm = null; });
  $('#pair-dialog').addEventListener('close', () => { state.pairForm = null; });

  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    const { action, field, id } = btn.dataset;
    switch (action) {
      case 'pick-new': openPickForm(); break;
      case 'pick-edit': openPickForm(field, Number(btn.dataset.index)); break;
      case 'pick-save': savePick(); break;
      case 'pick-slots': checkPickSlots(); break;
      case 'pick-slot':
        if (state.pickForm) {
          state.pickForm.round = Number(btn.dataset.round);
          state.pickForm.home = btn.dataset.home;
          savePick();
        }
        break;
      case 'pick-delete': {
        const pf = state.pickForm;
        $('#pick-dialog').close();
        if (pf) deleteRow(pf.field, pf.index);
        break;
      }
      case 'pair-new': openPairForm(); break;
      case 'pair-edit': openPairForm(Number(btn.dataset.index)); break;
      case 'pair-save': savePair(); break;
      case 'pair-delete': {
        const pf = state.pairForm;
        $('#pair-dialog').close();
        if (pf) deleteRow('security_pairs', pf.index);
        break;
      }
      case 'json-open': openJson(); break;
      case 'chat-open': openChat(); break;
      case 'file-open': openFilePicker(); break;
      case 'data-download': exportData(); break;
      case 'league-edit': toggleLeague(); break;
      case 'lg-team-rename': league.editingTeam = Number(btn.dataset.index); renderLeague(); break;
      case 'lg-team-del': deleteTeam(Number(btn.dataset.index)); break;
      case 'lg-streak': stepStreak(Number(btn.dataset.delta)); break;
      case 'other-new': openCondForm(field); break;
      case 'other-edit': openCondForm(field, Number(btn.dataset.index)); break;
      case 'cond-save': saveCond(); break;
      case 'cond-remove': {
        const id = condForm?.item?.id;
        $('#cond-dialog').close();
        if (id) deleteCondition(id);
        break;
      }
      case 'chat-close': closeChat(); break;
      case 'chat-clear':
        chat.messages = [];
        chatSave();
        renderChat();
        $('#chat-input').focus();
        break;
      case 'chat-example': sendChat(btn.dataset.text); break;
      case 'dialog-close': btn.closest('dialog')?.close(); break;
      case 'del-row': deleteRow(field, Number(btn.dataset.index)); break;
      case 'del-cond': deleteCondition(id); break;
      case 'remove-cond': removeConditionAndSolve(id); break;
      case 'reveal': revealCondition(id); break;
      case 'undo': undoRemoval(); break;
      case 'solve': solve(); break;
      case 'solve-fresh': solve({ fresh: true }); break;
      case 'retry-longer':
        $('#time-limit').value = String(Math.min(300, Math.round((state.result?.time_limit || 10) * 3)));
        solve();
        break;
      case 'sort-breaks':
        state.matrixSort = state.matrixSort === null ? 'desc' : state.matrixSort === 'desc' ? 'asc' : null;
        renderMatrix();
        break;
      case 'team': openTeamView(btn.dataset.team); break;
      case 'team-prev': stepTeamView(-1); break;
      case 'team-next': stepTeamView(1); break;
      case 'team-close': closeTeamView(); break;
      case 'toggle-diff': toggleDiff(); break;
      case 'find-repair': findRepair(); break;
      case 'apply-repair': applyRepair(); break;
      case 'season-open': $('#export-box').open = false; openSeason(); break;
      case 'season-run': runSeason(); break;
      case 'season-close': $('#season-dialog').close(); break;
      case 'ref-prev': setRefRound(refs.round - 1, 'ref-prev'); break;
      case 'ref-next': setRefRound(refs.round + 1, 'ref-next'); break;
      case 'ref-round': toggleListPopFor(btn, openRoundPick); break;
      case 'ref-city': case 'ref-team-city': toggleListPopFor(btn, openCityPick); break;
      case 'ref-add': addReferee(); break;
      case 'ref-del': deleteReferee(Number(btn.dataset.ri)); break;
      case 'ref-reset': resetRoster(); break;
      case 'ref-retry': ensureReferees(true); break;
      case 'att-spread': spreadHits(); break;
      case 'att-unspread': unspreadHits(); break;
      case 'att-retry': ensureAttractiveness(true); break;
      case 'att-open': if (refsReady()) setView('attract'); else toast('Najpierw ułóż terminarz.', true); break;
      case 'withdraw-open': $('#export-box').open = false; openWithdraw(); break;
      case 'wd-check': checkWithdraw(); break;
      case 'wd-apply': applyWithdraw(); break;
      case 'wd-step':
        wd.after = Math.max(0, Math.min((state.model?.R || 1) - 1, wd.after + Number(btn.dataset.delta)));
        wd.res = null;
        renderWithdraw();
        break;
      case 'ref-roster': {
        refs.rosterOpen = true;
        const det = $('#rf-roster');
        if (det) { det.open = true; det.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
        break;
      }
      default: break;
    }
  });

  // „Sezon drużyny”: Esc zamyka (obsługa okna dialogowego), klik w tło zamyka, strzałki zmieniają drużynę.
  const dlg = $('#team-dialog');
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeTeamView(); });
  dlg.addEventListener('close', () => {
    state.teamView = null;
    if (teamViewReturnFocus?.isConnected) teamViewReturnFocus.focus({ preventScroll: true });
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepTeamView(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepTeamView(1); }
  });

  for (const tab of $$('.tab')) tab.addEventListener('click', () => setView(tab.dataset.view));
  $('#team-search').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderTeamList();
    if (state.model) { renderSchedule(); renderMatrix(); }
  });

  $('#solve-btn').addEventListener('click', () => solve());

  $('#chat-form').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('#chat-input').value); });
  $('#chat-input').addEventListener('input', chatInputResize);
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat($('#chat-input').value); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chat.open && !document.querySelector('dialog[open]') && !$('#export-box').open) closeChat();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); solve(); return; }
    // Elementy role="button" (nazwy drużyn) działają z klawiatury jak przyciski.
    const t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t instanceof HTMLElement && t.getAttribute('role') === 'button' && t.dataset.action) {
      e.preventDefault();
      t.click();
    }
  });

  $('#json-apply').addEventListener('click', () => { if (applyJson()) toast('Zastosowano dane z JSON.'); });
  $('#json-format').addEventListener('click', () => {
    try {
      $('#json-text').value = prettyJson(JSON.parse($('#json-text').value));
      $('#json-error').textContent = '';
    } catch (e) {
      $('#json-error').textContent = `Niepoprawny JSON: ${e.message}`;
    }
  });
  $('#json-download').addEventListener('click', () => {
    if (state.data) download(`${slug(state.name)}.json`, `${prettyJson(state.data)}\n`, 'application/json;charset=utf-8');
  });

  const menu = $('#export-box');
  const closeMenu = () => { menu.open = false; };
  $('#export-schedule').addEventListener('click', () => { closeMenu(); exportSchedule(); });
  $('#export-matrix').addEventListener('click', () => { closeMenu(); exportMatrix(); });
  $('#export-json').addEventListener('click', () => { closeMenu(); exportResultJson(); });
  $('#export-data').addEventListener('click', () => { closeMenu(); exportData(); });
  document.addEventListener('click', (e) => {
    if (menu.open && !menu.contains(e.target)) closeMenu();
    const addMenu = $('#other-add-menu');
    if (addMenu.open && !addMenu.contains(e.target)) addMenu.open = false;
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { closeMenu(); menu.querySelector('summary').focus(); } });
}

chatLoad();
bindEvents();
bindRefereeEvents();
// Pływający przycisk asystenta tylko wtedy, gdy górny pasek (z przyciskiem „Asystent”) zniknął z widoku.
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => document.body.classList.toggle('header-hidden', !e.isIntersecting)).observe($('.app-header'));
}
renderAll();
loadExamples();
