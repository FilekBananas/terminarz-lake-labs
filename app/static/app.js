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
  view: 'schedule',    // schedule | matrix | report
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
function renderExampleSelect() {
  const sel = $('#example-select');
  const groups = new Map();
  for (const e of state.examples) {
    if (!groups.has(e.condition)) groups.set(e.condition, []);
    groups.get(e.condition).push(e);
  }
  let html = '<option value="">— wybierz przykład —</option>';
  html += '<optgroup label="Szablon"><option value="__new8">Nowa liga 8 drużyn (bez warunków)</option></optgroup>';
  for (const [cond, list] of groups) {
    html += `<optgroup label="${esc(CONDITION_NAMES[cond] || cond)}">`;
    for (const e of list) {
      const exp = e.expected_status === 'FEASIBLE' ? 'z rozwiązaniem' : e.expected_status === 'INFEASIBLE_PROVEN' ? 'bez rozwiązania' : '';
      html += `<option value="${esc(e.name)}">${esc(e.name)} · ${e.teams ?? '?'} drużyn, ${e.legs === 2 ? '2 rundy' : '1 runda'}${exp ? ` · ${exp}` : ''}</option>`;
    }
    html += '</optgroup>';
  }
  sel.innerHTML = html;
  sel.value = state.examples.some((e) => e.name === state.name) ? state.name : '';
}

/* Opis wybranej ligi trafia do podpowiedzi „?” przy wyborze ligi (bez tekstu w widoku). */
function renderSource() {
  const base = 'Wybierz ligę z testów jawnych albo wczytaj własny plik JSON (ikona obok albo przeciągnięcie pliku na okno).';
  const d = state.data;
  const info = d ? `${leagueLine(d, true)}.` : '';
  $('#example-tip').dataset.tip = [state.description, info, base].filter(Boolean).join(' ');
  $('#example-select').title = state.name ? `Liga: ${state.name}` : 'Wybierz ligę';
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


/* „Inne ograniczenia”: warunki spoza list (zakazy, nakazy, grupy, odstępy) i parametry ligi. */
function renderOtherConditions() {
  const d = state.data;
  const items = [];
  for (const field of OTHER_FIELDS) listOf(d, field).forEach((it) => items.push({ field, it }));
  const params = [];
  if (d) {
    params.push(`Seria najwyżej ${maxStreak(d)} ${plural(maxStreak(d), 'mecz', 'mecze', 'meczów')} z rzędu u siebie albo na wyjeździe${Number.isInteger(d.max_streak) ? '' : ' (domyślnie)'}`);
    if (Number.isInteger(d.max_breaks_per_team)) params.push(`Najwyżej ${d.max_breaks_per_team} ${plural(d.max_breaks_per_team, 'przerwa', 'przerwy', 'przerw')} na drużynę`);
    if (d.allow_byes) params.push('Pauzy dozwolone (nieparzysta liczba drużyn)');
    if (d.mode === 'in_season') params.push(`Zmiana w trakcie sezonu: rozegrane kolejki 1–${playedRounds(d)}`);
    if (Array.isArray(d.scored) && d.scored.length) params.push(`Oceniane warunki: ${d.scored.join(', ')}`);
  }
  $('#other-count').textContent = items.length ? String(items.length) : '';
  const block = $('#other-block');
  if (items.some(({ it }) => state.conflictIds.has(it?.id))) block.open = true;
  $('#other-list').innerHTML = items.map(({ field, it }) => `
    <li data-id="${esc(it?.id)}"${state.conflictIds.has(it?.id) ? ' class="in-conflict"' : ''}>
      <span class="id-badge">${esc(it?.id)}</span>
      <span class="txt"><span class="kind">${esc(KIND[field].label)}</span>${esc(describeCondition(field, it))}</span>
      <button class="icon-btn" data-action="del-cond" data-id="${esc(it?.id)}" title="Usuń ${esc(it?.id)}" aria-label="Usuń ${esc(it?.id)}">${icon('i-trash')}</button>
    </li>`).join('') + params.map((t) => `<li class="param">${icon('i-info')}<span class="txt">${esc(t)}</span></li>`).join('');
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
  const summary = $('#validation-summary');
  summary.textContent = state.data && v.errors
    ? `Popraw ${v.errors} ${plural(v.errors, 'błąd', 'błędy', 'błędów')} (pozycje z czerwonym znakiem).` : '';
  const btn = $('#solve-btn');
  btn.disabled = state.busy || !state.data || v.errors > 0;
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
  closeTeamView();
  for (const id of ['pick-dialog', 'pair-dialog', 'json-dialog', 'season-dialog']) if ($(`#${id}`).open) $(`#${id}`).close();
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
  state.stale = JSON.stringify(state.data) !== JSON.stringify(snapshot);  // edycja w trakcie liczenia
  state.conflictIds = new Set(res.status === 'INFEASIBLE_PROVEN' ? (res.conflict || []) : []);
  state.repair = null;
  if (res.status !== 'FEASIBLE') state.view = 'report';
  else if (state.view === 'report' || prevStatus !== 'FEASIBLE') state.view = 'schedule';
  renderConditions();
  renderResult();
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
  if (v.errors) {
    toast(`Popraw ${v.errors} ${plural(v.errors, 'błąd', 'błędy', 'błędów')} w danych (pozycje z czerwonym znakiem).`, true);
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
  const allowed = { schedule: feasible, matrix: feasible, report: !!res };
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
  $('#panel-report').hidden = !(res && state.view === 'report');
  $('#search-box').hidden = !feasible || state.view === 'report';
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
    $('#example-select').value = '__new8';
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
    $('#example-select').value = name;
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
    $('#example-select').value = '';
    toast(`Wczytano plik ${file.name}.`);
    solve();
  };
  reader.onerror = () => toast(`Nie udało się odczytać pliku „${file.name}”.`, true);
  reader.readAsText(file, 'utf-8');
}

// ============================================================ dane ligi jako plik (eksport)
const DATA_KEY_ORDER = ['schema_version', 'teams', 'legs', 'allow_byes', 'max_streak', 'max_breaks_per_team',
  'tv_picks', 'security_pairs', 'security_groups', 'home_forbidden', 'home_required', 'forbidden_match', 'separated_matches',
  'mode', 'played_rounds', 'previous_schedule', 'new_tv_picks', 'scored'];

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

// ============================================================ edytor danych ligi
const SCORED_CODES = [
  ['K1', 'dwie rundy, wiosna lustrem jesieni'], ['K3', 'najmniej przerw w dużej lidze'], ['K4', 'liga nieparzysta z pauzami'],
  ['K5', 'najmniejsza liczba przerw'], ['K6', 'bez przerw na początku i końcu sezonu'], ['K7', 'limit przerw jednej drużyny'],
  ['K8', 'równowaga dom–wyjazd w połowach rundy'], ['K13', 'zakaz gry u siebie'], ['K14', 'nakaz gry u siebie'],
  ['K15', 'mecz zakazany'], ['K16', 'mecze rozdzielone'], ['K17', 'grupy bezpieczeństwa'], ['K18', 'inna długość serii'],
  ['K19', 'wskazanie sprzeczności'], ['K20', 'sprzeczność nieredukowalna'], ['K23', 'zmiana w trakcie sezonu'],
  ['L1', '16 drużyn, 1 runda'], ['L2', '16 drużyn, 2 rundy'], ['L4', 'bezpieczeństwo w kilku miastach'], ['L5', 'najmniej przerw w lidze 16 drużyn'],
];
const CLUB_NAMES = ['Legia', 'Lech', 'Rakow', 'Jagiellonia', 'Pogon', 'Gornik', 'Wisla', 'Cracovia', 'Slask', 'Zaglebie',
  'Piast', 'Widzew', 'LKS', 'Korona', 'Radomiak', 'Stal', 'Motor', 'Puszcza', 'Ruch', 'Polonia', 'Arka', 'Lechia',
  'Termalica', 'Miedz', 'Odra', 'Znicz', 'Chrobry', 'Stomil', 'Resovia', 'Warta'];
const ED_SECTIONS = [
  { field: 'tv_picks', title: 'Wybory telewizji', prefix: 'TV', kind: 'tv', icon: 'i-tv' },
  { field: 'security_pairs', title: 'Pary bezpieczeństwa', prefix: 'B', kind: 'pair', icon: 'i-shield' },
  { field: 'security_groups', title: 'Grupy bezpieczeństwa', prefix: 'G', kind: 'group', icon: 'i-group' },
  { field: 'home_forbidden', title: 'Zakazy gry u siebie', prefix: 'Z', kind: 'teamRounds', icon: 'i-ban' },
  { field: 'home_required', title: 'Nakazy gry u siebie', prefix: 'N', kind: 'teamRounds', icon: 'i-home' },
  { field: 'forbidden_match', title: 'Mecze zakazane', prefix: 'M', kind: 'pairRounds', icon: 'i-ban' },
  { field: 'separated_matches', title: 'Mecze rozdzielone', prefix: 'R', kind: 'separated', icon: 'i-split' },
];
const ed = { draft: null, name: '', original: '' };

function edNewItem(kind, id) {
  switch (kind) {
    case 'tv': return { id, round: 1, teams: ['', ''] };
    case 'pair': return { id, teams: ['', ''] };
    case 'group': return { id, teams: [], max_home: 1 };
    case 'teamRounds': return { id, team: '', rounds: [] };
    case 'pairRounds': return { id, teams: ['', ''], rounds: [] };
    default: return { id, matches: [['', ''], ['', '']], min_gap: 2 };
  }
}

/* Walidacja jak w parserze solvera (błędy) plus ostrzeżenia o warunkach, które najpewniej dadzą sprzeczność. */
function validateDraft(d) {
  const errors = [];
  const warnings = [];
  const E = (sec, msg, fix) => errors.push({ sec, msg, fix });
  const W = (sec, msg) => warnings.push({ sec, msg });
  const teams = Array.isArray(d.teams) ? d.teams : [];
  const n = teams.length;
  if (n < 2) E('liga', 'Liga musi mieć co najmniej 2 drużyny.');
  if (teams.some((t) => typeof t !== 'string' || !t.trim())) E('liga', 'Każda drużyna musi mieć nazwę.');
  const dupTeams = teams.filter((t, i) => teams.indexOf(t) !== i);
  if (dupTeams.length) E('liga', `Nazwy drużyn powtarzają się: ${[...new Set(dupTeams)].join(', ')}.`);
  if (d.legs !== undefined && d.legs !== 1 && d.legs !== 2) E('liga', 'Liczba rund musi wynosić 1 albo 2.');
  if (n % 2 === 1 && !d.allow_byes) E('liga', `H1: nieparzysta liczba drużyn (${n}) bez pauz – włącz pauzy albo dodaj lub usuń drużynę.`, 'byes');
  if (d.max_streak !== undefined && !(Number.isInteger(d.max_streak) && d.max_streak >= 1)) E('liga', 'Najdłuższa seria musi być liczbą całkowitą co najmniej 1.');
  if (d.max_breaks_per_team !== undefined && !(Number.isInteger(d.max_breaks_per_team) && d.max_breaks_per_team >= 0)) E('liga', 'Limit przerw na drużynę musi być liczbą całkowitą nieujemną.');

  const R = numRounds(d);
  const known = new Set(teams);
  const fields = [...CONDITION_FIELDS];
  const seen = new Map();
  for (const f of fields) {
    for (const it of listOf(d, f)) {
      const id = it?.id;
      if (typeof id !== 'string' || !id.trim()) E(f, `${KIND[f].label}: każda pozycja musi mieć identyfikator.`);
      else if (RULE_CODES.has(id)) E(f, `Identyfikator „${id}” jest zarezerwowany dla reguł (H1–H6, MIRROR).`);
      else if (seen.has(id)) E(f, `Identyfikator „${id}” powtarza się.`);
      else seen.set(id, f);
    }
  }
  const teamOk = (sec, id, t) => {
    if (!t) { E(sec, `${id}: wybierz drużynę.`); return false; }
    if (!known.has(t)) { E(sec, `${id}: nieznana drużyna „${t}”.`); return false; }
    return true;
  };
  const pairOk = (sec, id, p) => {
    const [a, b] = Array.isArray(p) ? p : [];
    if (!a || !b) { E(sec, `${id}: wybierz obie drużyny.`); return false; }
    if (a === b) { E(sec, `${id}: wybierz dwie różne drużyny.`); return false; }
    return teamOk(sec, id, a) && teamOk(sec, id, b);
  };
  const roundOk = (sec, id, r) => {
    if (Number.isInteger(r) && r >= 1 && r <= R) return true;
    E(sec, `${id}: kolejka ${r ?? '?'} poza zakresem 1–${R}.`);
    return false;
  };
  const roundsOk = (sec, id, rs) => {
    if (!Array.isArray(rs) || !rs.length) { E(sec, `${id}: zaznacz co najmniej jedną kolejkę.`); return; }
    rs.forEach((r) => roundOk(sec, id, r));
  };
  for (const f of TV_FIELDS) {
    for (const it of listOf(d, f)) {
      const ok = pairOk(f, it.id, it.teams);
      roundOk(f, it.id, it.round);
      if (ok && it.home && !it.teams.includes(it.home)) E(f, `${it.id}: gospodarz musi być jedną z drużyn meczu.`);
    }
  }
  const pairCount = new Map();
  for (const it of listOf(d, 'security_pairs')) {
    if (pairOk('security_pairs', it.id, it.teams)) for (const t of it.teams) pairCount.set(t, (pairCount.get(t) || 0) + 1);
  }
  for (const [t, c] of pairCount) {
    if (c > 1) W('security_pairs', `${t} jest w ${c} parach bezpieczeństwa${legsOf(d) === 2 ? ' – przy dwóch rundach to test bez rozwiązania (użyj grupy bezpieczeństwa)' : ''}.`);
  }
  for (const it of listOf(d, 'security_groups')) {
    const ts = Array.isArray(it.teams) ? it.teams : [];
    if (ts.length < 2) E('security_groups', `${it.id}: grupa musi mieć co najmniej 2 drużyny.`);
    ts.forEach((t) => teamOk('security_groups', it.id, t));
    if (!(Number.isInteger(it.max_home) && it.max_home >= 0)) E('security_groups', `${it.id}: limit gospodarzy musi być liczbą całkowitą nieujemną.`);
    else if (legsOf(d) === 2 && it.max_home < Math.ceil(ts.length / 2)) W('security_groups', `${it.id}: przy dwóch rundach limit poniżej ${Math.ceil(ts.length / 2)} daje test bez rozwiązania (lustro odwraca gospodarzy).`);
    else if (ts.length && it.max_home >= ts.length) W('security_groups', `${it.id}: limit ${it.max_home} niczego nie ogranicza.`);
  }
  for (const f of ['home_forbidden', 'home_required']) {
    for (const it of listOf(d, f)) { teamOk(f, it.id, it.team); roundsOk(f, it.id, it.rounds); }
  }
  for (const it of listOf(d, 'forbidden_match')) { pairOk('forbidden_match', it.id, it.teams); roundsOk('forbidden_match', it.id, it.rounds); }
  for (const it of listOf(d, 'separated_matches')) {
    const ms = Array.isArray(it.matches) ? it.matches : [];
    pairOk('separated_matches', it.id, ms[0]);
    pairOk('separated_matches', it.id, ms[1]);
    if (!(Number.isInteger(it.min_gap) && it.min_gap >= 1)) E('separated_matches', `${it.id}: odstęp musi być liczbą całkowitą co najmniej 1.`);
    else if (it.min_gap >= R) W('separated_matches', `${it.id}: odstęp ${it.min_gap} przy ${R} kolejkach jest niewykonalny.`);
  }
  if (d.mode === 'in_season') {
    const prev = listOf(d, 'previous_schedule');
    if (!prev.length) W('sezon', 'Brak poprzedniego terminarza – tryb zmiany w sezonie nie zadziała. Użyj ostatniego wyniku.');
    if (!Number.isInteger(d.played_rounds) || d.played_rounds < 0 || d.played_rounds >= R) E('sezon', `Rozegrane kolejki muszą być liczbą od 0 do ${R - 1}.`);
    const bad = prev.filter((m) => !known.has(m?.home) || !known.has(m?.away) || !(Number.isInteger(m?.round) && m.round >= 1 && m.round <= R));
    if (bad.length) E('sezon', `Poprzedni terminarz ma ${bad.length} ${plural(bad.length, 'mecz', 'mecze', 'meczów')} z nieznaną drużyną albo kolejką poza zakresem – użyj ponownie ostatniego wyniku.`);
  }
  // Ostrzeżenia z list wyborów telewizji (drużyna dwa razy w kolejce, para dwa razy w jednej rundzie).
  const v = validate(d);
  for (const [key, list] of Object.entries(v.issues)) {
    for (const x of list) if (x.level === 'warn') W(key.split(':')[0], x.msg);
  }
  return { errors, warnings };
}

function openEditor() {
  ed.draft = clone(state.data || NEW_LEAGUE_TEMPLATE);
  ed.name = state.name || 'liga';
  ed.original = JSON.stringify(ed.draft);
  $('#export-box').open = false;
  renderEditor();
  $('#editor-dialog').showModal();
  $('#ed-form').scrollTop = 0;
}

function closeEditor(force = false) {
  if (!force && JSON.stringify(ed.draft) !== ed.original && !window.confirm('Zamknąć edytor bez zastosowania zmian?')) return;
  $('#editor-dialog').close();
}

const edTeamSelect = (k, value, teams, placeholder = '— drużyna —') => `<select data-k="${k}" data-type="str">
  <option value="">${placeholder}</option>${teams.map((t) => `<option value="${esc(t)}"${t === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}
  ${value && !teams.includes(value) ? `<option value="${esc(value)}" selected>${esc(value)} (nieznana)</option>` : ''}</select>`;

function edRoundChips(k, selected, R, disabledUpTo = 0) {
  const sel = new Set(Array.isArray(selected) ? selected : []);
  let html = '<div class="ed-chips">';
  for (let r = 1; r <= R; r += 1) {
    html += `<label class="round-chip${r <= disabledUpTo ? ' off' : ''}"><input type="checkbox" data-k="${k}" data-type="toggle-int" value="${r}"${sel.has(r) ? ' checked' : ''}><span>${r}</span></label>`;
  }
  for (const r of sel) if (!(r >= 1 && r <= R)) html += `<label class="round-chip bad"><input type="checkbox" data-k="${k}" data-type="toggle-int" value="${esc(r)}" checked><span>${esc(r)}</span></label>`;
  return `${html}</div>`;
}

function edItemHtml(sec, it, i) {
  const d = ed.draft;
  const teams = teamsOf(d);
  const R = numRounds(d);
  const k = (p) => `${sec.field}.${i}.${p}`;
  const fld = (label, html, cls = '') => `<label class="ed-fld ${cls}"><span>${label}</span>${html}</label>`;
  let body = '';
  if (sec.kind === 'tv') {
    const [a = '', b = ''] = it.teams || [];
    body = fld('Kolejka', `<select data-k="${k('round')}" data-type="int">${roundOptions(R, it.round)}</select>`, 'narrow')
      + fld('Drużyna A', edTeamSelect(k('teams.0'), a, teams)) + fld('Drużyna B', edTeamSelect(k('teams.1'), b, teams))
      + fld('Gospodarz', `<select data-k="${k('home')}" data-type="opt">${homeOptions(a, b, it.home)}</select>`);
  } else if (sec.kind === 'pair') {
    const [a = '', b = ''] = it.teams || [];
    body = fld('Drużyna A', edTeamSelect(k('teams.0'), a, teams)) + fld('Drużyna B', edTeamSelect(k('teams.1'), b, teams));
  } else if (sec.kind === 'group') {
    const sel = new Set(it.teams || []);
    body = fld('Najwyżej gospodarzy w kolejce', `<input type="number" min="0" data-k="${k('max_home')}" data-type="int" value="${esc(it.max_home ?? '')}">`, 'narrow')
      + `<div class="ed-fld wide"><span>Drużyny grupy</span><div class="ed-chips">${teams.map((t) => `<label class="team-chip"><input type="checkbox" data-k="${k('teams')}" data-type="toggle-str" value="${esc(t)}"${sel.has(t) ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div></div>`;
  } else if (sec.kind === 'teamRounds') {
    body = fld('Drużyna', edTeamSelect(k('team'), it.team || '', teams)) + `<div class="ed-fld wide"><span>Kolejki</span>${edRoundChips(k('rounds'), it.rounds, R)}</div>`;
  } else if (sec.kind === 'pairRounds') {
    const [a = '', b = ''] = it.teams || [];
    body = fld('Drużyna A', edTeamSelect(k('teams.0'), a, teams)) + fld('Drużyna B', edTeamSelect(k('teams.1'), b, teams))
      + `<div class="ed-fld wide"><span>Kolejki, w których mecz jest zakazany</span>${edRoundChips(k('rounds'), it.rounds, R)}</div>`;
  } else {
    const [m1 = [], m2 = []] = it.matches || [];
    body = fld('Mecz 1: drużyna A', edTeamSelect(k('matches.0.0'), m1[0] || '', teams)) + fld('drużyna B', edTeamSelect(k('matches.0.1'), m1[1] || '', teams))
      + fld('Mecz 2: drużyna A', edTeamSelect(k('matches.1.0'), m2[0] || '', teams)) + fld('drużyna B', edTeamSelect(k('matches.1.1'), m2[1] || '', teams))
      + fld('Odstęp co najmniej (kolejek)', `<input type="number" min="1" data-k="${k('min_gap')}" data-type="int" value="${esc(it.min_gap ?? '')}">`, 'narrow');
  }
  return `<div class="ed-item" data-sec="${sec.field}">
    <label class="ed-fld id"><span>Id</span><input type="text" class="ed-id" data-k="${k('id')}" data-type="id" value="${esc(it.id ?? '')}"></label>
    <div class="ed-fields">${body}</div>
    <button class="icon-btn" data-action="ed-del" data-field="${sec.field}" data-index="${i}" title="Usuń ${esc(it.id)}" aria-label="Usuń ${esc(it.id)}">${icon('i-trash')}</button>
  </div>`;
}

function edSectionHtml(sec, issuesBySec) {
  const items = listOf(ed.draft, sec.field);
  const errs = (issuesBySec[sec.field] || 0);
  return `<section class="ed-sec" id="ed-sec-${sec.field}">
    <div class="ed-sec-head"><h3><span class="kind-ico">${icon(sec.icon)}</span>${sec.title}<span class="count">${items.length || ''}</span>
      ${errs ? `<span class="ed-err-badge">${errs}</span>` : ''}</h3>
      <button class="btn btn-small btn-secondary" data-action="ed-add" data-field="${sec.field}">${icon('i-plus')}Dodaj</button></div>
    ${items.length ? items.map((it, i) => edItemHtml(sec, it && typeof it === 'object' ? it : {}, i)).join('') : '<p class="list-empty">Brak pozycji.</p>'}
  </section>`;
}

function renderEditor() {
  const d = ed.draft;
  const teams = teamsOf(d);
  const n = teams.length;
  const R = numRounds(d);
  const v = validateDraft(d);
  const issuesBySec = {};
  for (const x of v.errors) issuesBySec[x.sec] = (issuesBySec[x.sec] || 0) + 1;
  $('#ed-title').textContent = ed.name || 'liga';
  const focusKey = document.activeElement?.closest('#ed-form') ? document.activeElement.dataset.k || document.activeElement.id : null;
  const scored = new Set(Array.isArray(d.scored) ? d.scored : []);
  const extraScored = [...scored].filter((c) => !SCORED_CODES.some(([code]) => code === c));
  const inSeason = d.mode === 'in_season';
  const resOk = state.result?.status === 'FEASIBLE' && state.resultData && JSON.stringify(teamsOf(state.resultData).slice().sort()) === JSON.stringify(teams.slice().sort());

  let html = `<section class="ed-sec" id="ed-sec-liga">
    <div class="ed-sec-head"><h3><span class="kind-ico">${icon('i-group')}</span>Liga<span class="count">${n} ${plural(n, 'drużyna', 'drużyny', 'drużyn')} · ${R} kolejek</span>
      ${issuesBySec.liga ? `<span class="ed-err-badge">${issuesBySec.liga}</span>` : ''}</h3></div>
    <div class="ed-league">
      <div class="ed-teams-box">
        <div class="ed-sub">Drużyny</div>
        <ol class="ed-teams">${teams.map((t, i) => `<li>
          <span class="ed-num">${i + 1}</span>
          <input type="text" value="${esc(t)}" data-team-index="${i}" id="ed-team-${i}" aria-label="Nazwa drużyny ${i + 1}">
          <button class="icon-btn" data-action="ed-team-up" data-index="${i}" title="W górę"${i === 0 ? ' disabled' : ''}>${icon('i-up')}</button>
          <button class="icon-btn" data-action="ed-team-down" data-index="${i}" title="W dół"${i === n - 1 ? ' disabled' : ''}>${icon('i-down')}</button>
          <button class="icon-btn" data-action="ed-team-del" data-index="${i}" title="Usuń drużynę">${icon('i-trash')}</button></li>`).join('')}</ol>
        <div class="ed-add-team"><input type="text" id="ed-new-team" placeholder="Nazwa nowej drużyny"><button class="btn btn-small btn-secondary" data-action="ed-team-add">${icon('i-plus')}Dodaj</button></div>
      </div>
      <div class="ed-params">
        <div class="ed-fld"><span>Liczba rund</span><div class="seg">
          <label><input type="radio" name="ed-legs" data-k="legs" data-type="int" value="1"${legsOf(d) === 1 ? ' checked' : ''}><span>1 runda</span></label>
          <label><input type="radio" name="ed-legs" data-k="legs" data-type="int" value="2"${legsOf(d) === 2 ? ' checked' : ''}><span>2 rundy (lustro)</span></label></div></div>
        <label class="setting"><span class="setting-label">Pauzy (nieparzysta liczba drużyn) ${tip('allow_byes: przy nieparzystej liczbie drużyn w każdej kolejce jedna drużyna pauzuje.')}</span>
          <span class="switch"><input type="checkbox" data-k="allow_byes" data-type="bool"${d.allow_byes ? ' checked' : ''}><span class="switch-track"></span></span></label>
        <label class="ed-fld"><span>Najdłuższa seria (domyślnie 3)</span><input type="number" min="1" placeholder="3" data-k="max_streak" data-type="optint" value="${esc(d.max_streak ?? '')}"></label>
        <label class="ed-fld"><span>Limit przerw na drużynę (opcjonalnie)</span><input type="number" min="0" placeholder="brak" data-k="max_breaks_per_team" data-type="optint" value="${esc(d.max_breaks_per_team ?? '')}"></label>
      </div>
    </div>
    <div class="ed-sub">Oceniane warunki <span class="muted">(pole scored)</span></div>
    <div class="ed-scored">${SCORED_CODES.map(([c, t]) => `<label class="scored-chip"><input type="checkbox" data-k="scored" data-type="toggle-str" value="${c}"${scored.has(c) ? ' checked' : ''}><span><strong>${c}</strong> ${esc(t)}</span></label>`).join('')}
      ${extraScored.map((c) => `<label class="scored-chip"><input type="checkbox" data-k="scored" data-type="toggle-str" value="${esc(c)}" checked><span><strong>${esc(c)}</strong></span></label>`).join('')}</div>
  </section>`;
  html += ED_SECTIONS.map((sec) => edSectionHtml(sec, issuesBySec)).join('');
  const ntv = { field: 'new_tv_picks', title: 'Nowe wybory telewizji w trakcie sezonu', prefix: 'NTV', kind: 'tv', icon: 'i-tv' };
  html += `<section class="ed-sec" id="ed-sec-sezon">
    <div class="ed-sec-head"><h3><span class="kind-ico">${icon('i-season')}</span>Zmiana w trakcie sezonu ${issuesBySec.sezon ? `<span class="ed-err-badge">${issuesBySec.sezon}</span>` : ''}</h3>
      <label class="setting inline"><span class="setting-label">Tryb zmiany w sezonie</span><span class="switch"><input type="checkbox" data-action-change="ed-season" ${inSeason ? 'checked' : ''}><span class="switch-track"></span></span></label></div>
    ${inSeason ? `<div class="ed-season">
      <div class="ed-fld"><span>Poprzedni terminarz</span><div class="ed-prev">
        <strong>${listOf(d, 'previous_schedule').length ? `${listOf(d, 'previous_schedule').length} meczów` : 'brak'}</strong>
        <button class="btn btn-small btn-secondary" data-action="ed-prev-use"${resOk ? '' : ' disabled title="Brak ułożonego terminarza dla tych drużyn"'}>${icon('i-calendar')}Użyj ostatniego wyniku jako poprzedniego terminarza</button>
        ${listOf(d, 'previous_schedule').length ? `<button class="btn btn-small btn-ghost" data-action="ed-prev-clear">Wyczyść</button>` : ''}</div></div>
      <label class="ed-fld narrow"><span>Rozegrane kolejki</span><select data-k="played_rounds" data-type="int">${Array.from({ length: Math.max(1, R) }, (_, r) => `<option value="${r}"${d.played_rounds === r ? ' selected' : ''}>${r === 0 ? '0 (żadna)' : `1–${r}`}</option>`).join('')}</select></label>
    </div>${edSectionHtml(ntv, issuesBySec).replace('class="ed-sec"', 'class="ed-sec nested"')}` : '<p class="list-empty">Wyłączony. Włącz, aby zablokować rozegrane kolejki i dodać nowe wybory telewizji.</p>'}
  </section>`;
  $('#ed-form').innerHTML = html;
  if (focusKey) {
    const el = $(`#ed-form [data-k="${CSS.escape(focusKey)}"]`) || document.getElementById(focusKey);
    el?.focus({ preventScroll: true });
  }
  renderEditorSide(v);
}

function renderEditorSide(v = validateDraft(ed.draft)) {
  const secTitle = (s) => s === 'liga' ? 'Liga' : s === 'sezon' ? 'Sezon' : (KIND[s]?.label || s);
  const item = (x, level) => `<li class="${level}"><button class="link-btn" data-action="ed-goto" data-sec="${esc(x.sec)}">${esc(secTitle(x.sec))}</button>
    <span>${esc(x.msg)}</span>${x.fix === 'byes' ? '<button class="btn btn-small btn-secondary" data-action="ed-fix-byes">Włącz pauzy</button>' : ''}</li>`;
  let html;
  if (!v.errors.length && !v.warnings.length) html = `<div class="ed-ok">${icon('i-check')}Dane poprawne</div>`;
  else {
    html = `<div class="ed-sum ${v.errors.length ? 'bad' : 'warn'}">${icon(v.errors.length ? 'i-alert' : 'i-info')}
      ${v.errors.length ? `${v.errors.length} ${plural(v.errors.length, 'błąd', 'błędy', 'błędów')}` : ''}${v.errors.length && v.warnings.length ? ' · ' : ''}${v.warnings.length ? `${v.warnings.length} ${plural(v.warnings.length, 'ostrzeżenie', 'ostrzeżenia', 'ostrzeżeń')}` : ''}</div>
      <ul class="ed-issues">${v.errors.map((x) => item(x, 'error')).join('')}${v.warnings.map((x) => item(x, 'warn')).join('')}</ul>`;
  }
  $('#ed-status').innerHTML = html;
  $('#ed-json').textContent = prettyJson(exportableData(ed.draft));
  const apply = $('[data-action="ed-apply"]');
  apply.disabled = v.errors.length > 0;
  apply.title = v.errors.length ? 'Najpierw popraw błędy w danych' : '';
}

/* Ustawienie pola szkicu według ścieżki z atrybutu data-k, np. "tv_picks.2.teams.0". */
function edSet(el) {
  const path = el.dataset.k.split('.');
  const type = el.dataset.type;
  let obj = ed.draft;
  for (const p of path.slice(0, -1)) {
    const key = /^\d+$/.test(p) ? Number(p) : p;
    if (obj[key] === undefined || obj[key] === null) obj[key] = [];
    obj = obj[key];
  }
  const last = /^\d+$/.test(path[path.length - 1]) ? Number(path[path.length - 1]) : path[path.length - 1];
  const v = el.value;
  if (type === 'int') obj[last] = v === '' ? undefined : parseInt(v, 10);
  else if (type === 'optint') { if (v === '') delete obj[last]; else obj[last] = parseInt(v, 10); }
  else if (type === 'bool') { if (el.checked) obj[last] = true; else delete obj[last]; }
  else if (type === 'opt') { if (v) obj[last] = v; else delete obj[last]; }
  else if (type === 'id') obj[last] = v.trim();
  else if (type === 'toggle-int' || type === 'toggle-str') {
    const val = type === 'toggle-int' ? Number(v) : v;
    const arr = Array.isArray(obj[last]) ? obj[last].filter((x) => x !== val) : [];
    if (el.checked) arr.push(val);
    if (type === 'toggle-int') arr.sort((a, b) => a - b);
    obj[last] = arr;
  } else obj[last] = v;
  // Zmiana drużyn meczu TV: gospodarz musi zostać jedną z nich.
  if (path[0] === 'tv_picks' || path[0] === 'new_tv_picks') {
    const it = ed.draft[path[0]][Number(path[1])];
    if (it?.home && Array.isArray(it.teams) && !it.teams.includes(it.home)) delete it.home;
  }
}

function edTeamRefs(d, team) {
  const refs = [];
  for (const { field, item } of allConditions(d)) {
    const ts = [...(Array.isArray(item?.teams) ? item.teams : []), item?.team, item?.home,
      ...(Array.isArray(item?.matches) ? item.matches.flat() : [])];
    if (ts.includes(team)) refs.push({ field, item });
  }
  return refs;
}

function edRenameTeam(i, name) {
  const d = ed.draft;
  const old = d.teams[i];
  const nw = name.trim();
  if (nw === old) return;
  if (!nw) { toast('Nazwa drużyny nie może być pusta.', true); renderEditor(); return; }
  if (d.teams.includes(nw)) { toast(`Drużyna „${nw}” już jest w lidze.`, true); renderEditor(); return; }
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
  renderEditor();
  toast(`Zmieniono nazwę: ${old} → ${nw} (także we wszystkich warunkach).`);
}

function edDeleteTeam(i) {
  const d = ed.draft;
  const team = d.teams[i];
  const refs = edTeamRefs(d, team);
  const prev = listOf(d, 'previous_schedule').filter((m) => m.home === team || m.away === team).length;
  const msg = refs.length || prev
    ? `Usunąć drużynę ${team}? Zostaną też usunięte warunki z jej udziałem (${refs.length}: ${refs.map((r) => r.item.id).join(', ') || '—'})${prev ? ` i ${prev} meczów poprzedniego terminarza` : ''}.`
    : `Usunąć drużynę ${team}?`;
  if (!window.confirm(msg)) return;
  d.teams.splice(i, 1);
  for (const field of CONDITION_FIELDS) {
    if (!Array.isArray(d[field])) continue;
    d[field] = d[field].filter((it) => {
      if (field === 'security_groups') {
        it.teams = (it.teams || []).filter((t) => t !== team);
        return it.teams.length >= 2;
      }
      return !edTeamRefs({ [field]: [it] }, team).length;
    });
  }
  if (Array.isArray(d.previous_schedule)) d.previous_schedule = d.previous_schedule.filter((m) => m.home !== team && m.away !== team);
  renderEditor();
  if (teamsOf(d).length % 2 === 1 && !d.allow_byes) toast('Nieparzysta liczba drużyn: włącz pauzy albo dodaj drużynę.', true);
}

function edAddTeam() {
  const input = $('#ed-new-team');
  const d = ed.draft;
  let name = input.value.trim();
  if (!name) name = CLUB_NAMES.find((c) => !d.teams.includes(c)) || `Druzyna ${d.teams.length + 1}`;
  if (d.teams.includes(name)) { toast(`Drużyna „${name}” już jest w lidze.`, true); return; }
  d.teams.push(name);
  renderEditor();
  $('#ed-new-team')?.focus();
}

function edToggleSeason(on) {
  const d = ed.draft;
  if (on) {
    d.mode = 'in_season';
    if (!Number.isInteger(d.played_rounds)) d.played_rounds = 0;
    if (!Array.isArray(d.previous_schedule)) d.previous_schedule = [];
    if (!Array.isArray(d.new_tv_picks)) d.new_tv_picks = [];
    if (!d.previous_schedule.length && state.result?.status === 'FEASIBLE') edUsePrevious(true);
  } else {
    const moved = listOf(d, 'new_tv_picks');
    if (moved.length) { d.tv_picks = [...listOf(d, 'tv_picks'), ...moved]; toast(`Przeniesiono ${moved.length} nowe wybory do wyborów telewizji.`); }
    for (const k of ['mode', 'played_rounds', 'previous_schedule', 'new_tv_picks']) delete d[k];
  }
  renderEditor();
}

function edUsePrevious(silent = false) {
  if (state.result?.status !== 'FEASIBLE') return;
  ed.draft.previous_schedule = state.result.matches.map((m) => ({ round: m.round, home: m.home, away: m.away }));
  if (!silent) { renderEditor(); toast(`Poprzedni terminarz: ${ed.draft.previous_schedule.length} meczów z ostatniego wyniku.`); }
}

function edLoadFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(String(reader.result).replace(/^﻿/, ''));
    } catch (e) {
      toast(`Plik „${file.name}” nie jest poprawnym JSON-em: ${e.message}`, true);
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) { toast('Dane muszą być obiektem JSON.', true); return; }
    ed.draft = data;
    ed.name = file.name.replace(/\.json$/i, '');
    renderEditor();
    toast(`Wczytano ${file.name} do edytora.`);
  };
  reader.readAsText(file, 'utf-8');
}

function edApply() {
  const v = validateDraft(ed.draft);
  if (v.errors.length) { toast(`Popraw ${v.errors.length} ${plural(v.errors.length, 'błąd', 'błędy', 'błędów')} przed zastosowaniem.`, true); return; }
  const clean = exportableData(ed.draft);
  $('#editor-dialog').close();
  if (state.data && leagueKey(state.data) === leagueKey(clean)) {
    state.data = clean;
    state.name = ed.name || state.name;
    afterStructuralChange();
  } else {
    setData(clean, ed.name || 'liga', 'Dane z edytora danych.');
    $('#example-select').value = state.examples.some((e) => e.name === state.name) ? state.name : '';
  }
  solve();
}

function renderWizard() {
  const w = ed.wizard;
  const n = Math.min(30, Math.max(2, w.n));
  $('#wizard-body').innerHTML = `
    <div class="form-grid two">
      <label class="field"><span class="field-label">Liczba drużyn (2–30)</span><input type="number" id="wz-n" min="2" max="30" value="${n}"></label>
      <div class="field"><span class="field-label">Liczba rund</span><div class="seg">
        <label><input type="radio" name="wz-legs" value="1"${w.legs === 1 ? ' checked' : ''}><span>1 runda</span></label>
        <label><input type="radio" name="wz-legs" value="2"${w.legs === 2 ? ' checked' : ''}><span>2 rundy</span></label></div></div>
    </div>
    <p class="form-lead" style="margin-top:14px">Drużyny: ${esc(CLUB_NAMES.slice(0, n).join(', '))}. ${n % 2 ? '<strong>Nieparzysta liczba drużyn – pauzy zostaną włączone.</strong>' : ''}
      Nazwy można potem zmienić w edytorze.</p>`;
}

function createWizardLeague() {
  const n = Math.min(30, Math.max(2, parseInt($('#wz-n').value, 10) || 8));
  const legs = Number($('input[name="wz-legs"]:checked')?.value) === 2 ? 2 : 1;
  const d = { schema_version: '1.0', teams: CLUB_NAMES.slice(0, n), legs, tv_picks: [], security_pairs: [] };
  if (n % 2) d.allow_byes = true;
  ed.draft = d;
  ed.name = 'liga';
  $('#wizard-dialog').close();
  renderEditor();
  toast(`Nowa liga: ${n} drużyn, ${legs === 2 ? '2 rundy' : '1 runda'}${n % 2 ? ', pauzy włączone' : ''}.`);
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
      if (['schedule', 'matrix', 'report'].includes(cmd.tab)) setView(cmd.tab);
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

// ============================================================ zdarzenia
function bindEvents() {
  // Zmiana przykładu: wczytaj i od razu przelicz (z limitem czasu z pola).
  $('#example-select').addEventListener('change', async (e) => {
    if (e.target.value && await loadExample(e.target.value)) solve();
  });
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
    if (t.closest('#ed-form')) {
      if (t.dataset.teamIndex !== undefined) edRenameTeam(Number(t.dataset.teamIndex), t.value);
      else if (t.dataset.actionChange === 'ed-season') edToggleSeason(t.checked);
      else if (t.dataset.k) {
        edSet(t);
        // Pola tekstowe i liczbowe odświeżają tylko podgląd (bez przebudowy formularza i utraty fokusu).
        if (t.tagName === 'INPUT' && (t.type === 'text' || t.type === 'number')) renderEditorSide(); else renderEditor();
      }
    } else if (t.id === 'ed-file') {
      const f = t.files?.[0];
      if (f) edLoadFile(f);
      t.value = '';
    } else if (t.closest('#wizard-dialog')) {
      ed.wizard.n = parseInt($('#wz-n').value, 10) || 2;
      ed.wizard.legs = Number($('input[name="wz-legs"]:checked')?.value) === 2 ? 2 : 1;
      renderWizard();
    } else if (t.closest('#pick-dialog')) onPickChange(t);
    else if (t.id === 'pr-a' || t.id === 'pr-b') {
      state.pairForm[t.id === 'pr-a' ? 'a' : 'b'] = t.value;
      renderPairForm();
    } else if (t.closest('#season-dialog')) onSeasonChange(t);
  });
  // Okna dialogowe: klik w tło zamyka (Esc obsługuje przeglądarka).
  for (const id of ['pick-dialog', 'pair-dialog', 'json-dialog', 'season-dialog']) {
    const dl = $(`#${id}`);
    dl.addEventListener('click', (e) => { if (e.target === dl) dl.close(); });
  }
  $('#pick-dialog').addEventListener('close', () => { state.pickForm = null; });
  $('#editor-dialog').addEventListener('cancel', (e) => { e.preventDefault(); closeEditor(); });
  $('#ed-form').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'ed-new-team') { e.preventDefault(); edAddTeam(); }
  });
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
      case 'ed-open': openEditor(); break;
      case 'ed-cancel': closeEditor(); break;
      case 'ed-apply': edApply(); break;
      case 'ed-download':
        download(`${slug(ed.name || 'liga')}.json`, `${prettyJson(exportableData(ed.draft))}\n`, 'application/json;charset=utf-8');
        break;
      case 'ed-copy': copyText(prettyJson(exportableData(ed.draft))); break;
      case 'ed-new':
        ed.wizard = { n: teamsOf(ed.draft).length || 8, legs: legsOf(ed.draft) };
        renderWizard();
        $('#wizard-dialog').showModal();
        break;
      case 'wizard-create': createWizardLeague(); break;
      case 'ed-add': {
        const sec = [...ED_SECTIONS, { field: 'new_tv_picks', prefix: 'NTV', kind: 'tv' }].find((x) => x.field === field);
        if (!Array.isArray(ed.draft[field])) ed.draft[field] = [];
        ed.draft[field].push(edNewItem(sec.kind, nextId(ed.draft, sec.prefix)));
        renderEditor();
        $(`#ed-sec-${field} .ed-item:last-of-type`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        break;
      }
      case 'ed-del': ed.draft[field].splice(Number(btn.dataset.index), 1); renderEditor(); break;
      case 'ed-team-add': edAddTeam(); break;
      case 'ed-team-del': edDeleteTeam(Number(btn.dataset.index)); break;
      case 'ed-team-up':
      case 'ed-team-down': {
        const i = Number(btn.dataset.index);
        const j = action === 'ed-team-up' ? i - 1 : i + 1;
        const t = ed.draft.teams;
        [t[i], t[j]] = [t[j], t[i]];
        renderEditor();
        break;
      }
      case 'ed-fix-byes': ed.draft.allow_byes = true; renderEditor(); break;
      case 'ed-prev-use': edUsePrevious(); break;
      case 'ed-prev-clear': ed.draft.previous_schedule = []; renderEditor(); break;
      case 'ed-goto': $(`#ed-sec-${btn.dataset.sec}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); break;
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
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { closeMenu(); menu.querySelector('summary').focus(); } });
}

chatLoad();
bindEvents();
renderAll();
loadExamples();
