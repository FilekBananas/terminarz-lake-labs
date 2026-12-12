/* Terminarz ligi – panel operatora (warunek K31).
 *
 * Jedno źródło prawdy: state.data (dane testu w formacie z karty zadania). Tabele w panelu
 * „Dane”, surowy JSON i przyciski w raporcie sprzeczności zmieniają state.data; przycisk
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
  slots: { open: false, a: '', b: '', loading: false, result: null, dataJson: null },  // „Gdzie TV może wybrać mecz?”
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

// ============================================================ walidacja tabel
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

// ============================================================ panel „Dane”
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

function renderSource() {
  const d = state.data;
  $('#source-label').innerHTML = state.name ? `<span class="pill">${icon('i-file')}${esc(state.name)}</span>` : '';
  $('#example-desc').textContent = state.description || '';
  const host = $('#league-summary');
  if (!d) { host.innerHTML = ''; return; }
  const teams = teamsOf(d);
  const chip = (html, cls = '') => `<span class="chip ${cls}">${html}</span>`;
  let html = chip(`<strong>${teams.length}</strong> ${plural(teams.length, 'drużyna', 'drużyny', 'drużyn')}`)
    + chip(`<strong>${legsOf(d)}</strong> ${legsOf(d) === 2 ? 'rundy' : 'runda'}`)
    + chip(`<strong>${numRounds(d)}</strong> kolejek`)
    + chip(`<strong>${numMatches(d)}</strong> meczów`)
    + chip(`seria ≤ <strong>${maxStreak(d)}</strong>`);
  if (Number.isInteger(d.max_breaks_per_team)) html += chip(`przerwy drużyny ≤ <strong>${d.max_breaks_per_team}</strong>`);
  if (d.allow_byes) html += chip('pauzy dozwolone', 'chip-info');
  if (d.mode === 'in_season') html += chip(`zmiana w sezonie · rozegrane: ${playedRounds(d)}`, 'chip-warn');
  if (Array.isArray(d.scored) && d.scored.length) html += chip(`oceniane: ${esc(d.scored.join(', '))}`);
  html += `<details class="teams-details"><summary>Drużyny (${teams.length})</summary>
    <div class="teams-list">${teams.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div></details>`;
  host.innerHTML = html;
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

const ctl = (field, i, key) => `data-field="${field}" data-index="${i}" data-key="${key}"`;

function renderTvEditor(field) {
  const host = $(`#editor-${field}`);
  const d = state.data;
  if (field === 'new_tv_picks') {
    $('#editor-new_tv_picks-wrap').hidden = !(d && (d.mode === 'in_season' || Array.isArray(d.new_tv_picks)));
  }
  const rows = listOf(d, field);
  if (!rows.length) {
    host.innerHTML = `<div class="editor-empty">${icon('i-tv')}<span>${d ? 'Brak wyborów telewizji. Kliknij „Dodaj”, aby wpisać mecz wybrany przez telewizję.' : 'Wybierz przykład albo wczytaj plik.'}</span></div>`;
    return;
  }
  const teams = teamsOf(d);
  const R = numRounds(d);
  let html = `<table class="editor"><colgroup><col class="col-id"><col class="col-round"><col><col><col><col class="col-del"></colgroup>
    <thead><tr><th>Id</th><th>Kolejka</th><th>Drużyna A</th><th>Drużyna B</th><th>Gospodarz</th><th></th></tr></thead><tbody>`;
  rows.forEach((it, i) => {
    const item = it && typeof it === 'object' ? it : {};
    const [a = '', b = ''] = Array.isArray(item.teams) ? item.teams : [];
    html += `<tr class="row${state.conflictIds.has(item.id) ? ' in-conflict' : ''}" data-row="${field}:${i}" data-id="${esc(item.id)}">
      <td><span class="id-badge" title="${esc(item.id)}">${esc(item.id)}</span></td>
      <td><select ${ctl(field, i, 'round')} aria-label="Kolejka">${roundOptions(R, item.round)}</select></td>
      <td><select ${ctl(field, i, 'a')} aria-label="Drużyna A">${teamOptions(teams, a)}</select></td>
      <td><select ${ctl(field, i, 'b')} aria-label="Drużyna B">${teamOptions(teams, b)}</select></td>
      <td><select ${ctl(field, i, 'home')} aria-label="Gospodarz (opcjonalnie)">${homeOptions(a, b, item.home)}</select></td>
      <td class="col-del"><button class="icon-btn" data-action="del-row" data-field="${field}" data-index="${i}" title="Usuń ${esc(item.id)}" aria-label="Usuń ${esc(item.id)}">${icon('i-trash')}</button></td>
    </tr>
    <tr class="row-issues" data-issues="${field}:${i}" hidden><td colspan="6"></td></tr>`;
  });
  host.innerHTML = `${html}</tbody></table>`;
}

function renderPairsEditor() {
  const host = $('#editor-security_pairs');
  const d = state.data;
  const rows = listOf(d, 'security_pairs');
  if (!rows.length) {
    host.innerHTML = `<div class="editor-empty">${icon('i-shield')}<span>${d ? 'Brak par bezpieczeństwa.' : 'Wybierz przykład albo wczytaj plik.'}</span></div>`;
    return;
  }
  const teams = teamsOf(d);
  let html = `<table class="editor"><colgroup><col class="col-id"><col><col><col class="col-del"></colgroup>
    <thead><tr><th>Id</th><th>Drużyna A</th><th>Drużyna B</th><th></th></tr></thead><tbody>`;
  rows.forEach((it, i) => {
    const item = it && typeof it === 'object' ? it : {};
    const [a = '', b = ''] = Array.isArray(item.teams) ? item.teams : [];
    html += `<tr class="row${state.conflictIds.has(item.id) ? ' in-conflict' : ''}" data-row="security_pairs:${i}" data-id="${esc(item.id)}">
      <td><span class="id-badge" title="${esc(item.id)}">${esc(item.id)}</span></td>
      <td><select ${ctl('security_pairs', i, 'a')} aria-label="Drużyna A">${teamOptions(teams, a)}</select></td>
      <td><select ${ctl('security_pairs', i, 'b')} aria-label="Drużyna B">${teamOptions(teams, b)}</select></td>
      <td class="col-del"><button class="icon-btn" data-action="del-row" data-field="security_pairs" data-index="${i}" title="Usuń ${esc(item.id)}" aria-label="Usuń ${esc(item.id)}">${icon('i-trash')}</button></td>
    </tr>
    <tr class="row-issues" data-issues="security_pairs:${i}" hidden><td colspan="4"></td></tr>`;
  });
  host.innerHTML = `${html}</tbody></table>`;
}

function renderOtherConditions() {
  const items = [];
  for (const field of OTHER_FIELDS) listOf(state.data, field).forEach((it) => items.push({ field, it }));
  $('#other-block').hidden = items.length === 0;
  $('#other-list').innerHTML = items.map(({ field, it }) => `
    <li data-id="${esc(it?.id)}"${state.conflictIds.has(it?.id) ? ' class="in-conflict"' : ''}>
      <span class="id-badge">${esc(it?.id)}</span>
      <span class="txt"><span class="kind">${esc(KIND[field].label)}</span>${esc(describeCondition(field, it))}</span>
      <button class="icon-btn" data-action="del-cond" data-id="${esc(it?.id)}" title="Usuń ${esc(it?.id)}" aria-label="Usuń ${esc(it?.id)}">${icon('i-trash')}</button>
    </li>`).join('');
}

function renderConditions() {
  renderSlots();
  renderTvEditor('tv_picks');
  renderTvEditor('new_tv_picks');
  renderPairsEditor();
  renderOtherConditions();
  refreshIssues();
}

/* Komunikaty walidacji pod wierszami i stan przycisku (bez przebudowy tabel, żeby nie gubić fokusu). */
function refreshIssues() {
  const v = validate(state.data);
  for (const tr of $$('tr.row-issues')) {
    const list = v.issues[tr.dataset.issues] || [];
    tr.hidden = list.length === 0;
    tr.firstElementChild.innerHTML = list.map((x) => `<div class="issue ${x.level}">${icon(x.level === 'error' ? 'i-alert' : 'i-info')}<span>${esc(x.msg)}</span></div>`).join('');
  }
  const summary = $('#validation-summary');
  if (!state.data) summary.textContent = '';
  else if (v.errors) summary.textContent = `Popraw ${v.errors} ${plural(v.errors, 'błąd', 'błędy', 'błędów')} w tabelach, aby przeliczyć.`;
  else summary.textContent = '';
  $('#solve-btn').disabled = state.busy || !state.data || v.errors > 0;
  return v;
}

function syncJson() {
  $('#json-text').value = state.data ? prettyJson(state.data) : '';
  state.jsonDirty = false;
  $('#json-dirty').hidden = true;
  $('#json-error').textContent = '';
}

// ============================================================ zmiany danych
function markStale() {
  if (state.result) state.stale = true;
  renderNotices();
}

/* Edycja pola w tabeli: bez przebudowy tabel, tylko pochodne widoki. */
function afterEdit() {
  syncJson();
  refreshIssues();
  markStale();
}

/* Zmiana struktury (dodanie/usunięcie wiersza, nowe dane): pełne odświeżenie panelu. */
function afterStructuralChange(focus) {
  renderSource();
  renderConditions();
  syncJson();
  markStale();
  if (state.result) renderReport();
  if (focus) {
    const el = $(`[data-field="${focus.field}"][data-index="${focus.index}"][data-key="${focus.key}"]`);
    if (el) {
      el.closest('tr')?.classList.add('flash');
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      el.focus({ preventScroll: true });
    }
  }
}

function onFieldChange(target) {
  const { field, key } = target.dataset;
  const i = Number(target.dataset.index);
  const item = listOf(state.data, field)[i];
  if (!item || typeof item !== 'object') return;
  const v = target.value;
  if (key === 'round') {
    if (v !== '') item.round = parseInt(v, 10);
  } else if (key === 'a' || key === 'b') {
    const pair = Array.isArray(item.teams) ? item.teams.slice(0, 2) : [];
    while (pair.length < 2) pair.push('');
    pair[key === 'a' ? 0 : 1] = v;
    item.teams = pair;
    if (TV_FIELDS.includes(field)) {
      if (item.home && !pair.includes(item.home)) delete item.home;
      const homeSel = $(`[data-field="${field}"][data-index="${i}"][data-key="home"]`);
      if (homeSel) homeSel.innerHTML = homeOptions(pair[0], pair[1], item.home);
    }
  } else if (key === 'home') {
    if (v) item.home = v; else delete item.home;
  }
  afterEdit();
}

function addRow(field) {
  const d = state.data;
  if (!d) { toast('Najpierw wybierz przykład albo wczytaj plik.', true); return; }
  if (!Array.isArray(d[field])) d[field] = [];
  if (field === 'security_pairs') {
    d[field].push({ id: nextId(d, 'B'), teams: ['', ''] });
    afterStructuralChange({ field, index: d[field].length - 1, key: 'a' });
  } else {
    d[field].push({ id: nextId(d, field === 'new_tv_picks' ? 'NTV' : 'TV'), round: 1, teams: ['', ''] });
    afterStructuralChange({ field, index: d[field].length - 1, key: 'round' });
  }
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
  const el = $(`#data-pane [data-id="${CSS.escape(id)}"]`);
  if (!el) { toast(`Warunku ${id} nie ma w tabelach (zobacz surowy JSON).`, true); return; }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;  // restart animacji
  el.classList.add('flash');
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
  Object.assign(state.slots, { a: '', b: '', loading: false, result: null, dataJson: null });
  $('#team-search').value = '';
  closeTeamView();
  renderAll();
  return true;
}

function applyJson() {
  let parsed;
  try {
    parsed = JSON.parse($('#json-text').value);
  } catch (e) {
    $('#json-error').textContent = `Niepoprawny JSON: ${e.message}`;
    $('#raw-json').open = true;
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    $('#json-error').textContent = 'Dane muszą być obiektem JSON.';
    return false;
  }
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
  if (state.jsonDirty && !applyJson()) { toast('Popraw surowy JSON albo cofnij zmiany.', true); return; }
  const v = validate(state.data);
  if (v.errors) {
    toast(`Popraw ${v.errors} ${plural(v.errors, 'błąd', 'błędy', 'błędów')} w tabelach warunków.`, true);
    $('tr.row-issues:not([hidden])')?.previousElementSibling?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const limit = currentLimit();

  const snapshot = clone(state.data);
  const gen = state.gen;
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
  if (!state.data && !res) return { cls: 'idle', icon: 'i-file', title: 'Brak danych', sub: 'Wybierz przykład albo wczytaj plik' };
  if (!res) return { cls: 'idle', icon: 'i-refresh', title: 'Nie przeliczono', sub: 'Kliknij „Przelicz terminarz”' };
  switch (res.status) {
    case 'FEASIBLE': return { cls: 'ok', icon: 'i-check', title: 'Terminarz ułożony', sub: 'Wszystkie warunki twarde spełnione' };
    case 'INFEASIBLE_PROVEN': return { cls: 'bad', icon: 'i-x', title: 'Brak terminarza', sub: 'Sprzeczne warunki – zobacz raport' };
    case 'UNKNOWN': return { cls: 'warn', icon: 'i-clock', title: 'Nie rozstrzygnięto', sub: 'Zabrakło czasu – zwiększ limit' };
    case 'INVALID_INPUT': return { cls: 'bad', icon: 'i-alert', title: 'Błędne dane', sub: 'Szczegóły w raporcie' };
    default: return { cls: 'bad', icon: 'i-alert', title: 'Błąd liczenia', sub: 'Szczegóły w raporcie' };
  }
}

function renderTiles() {
  const res = state.result;
  const d = res ? state.resultData : state.data;
  const st = statusInfo();
  const n = teamsOf(d).length;
  const tile = (label, value, ico, extra = '', cls = '') => `<div class="tile ${cls}">
    <div class="tile-label">${icon(ico)}${label}${extra}</div><div class="tile-value">${value}</div></div>`;
  const elapsed = res?.elapsed_seconds ?? res?.server_seconds;
  const breaks = state.model ? state.model.totalBreaks : '—';
  // Bez terminarza (sprzeczność, błąd) nie ma czego liczyć: zamiast liczby meczów pokazujemy kreskę.
  const matches = d && (!res || res.status === 'FEASIBLE') ? numMatches(d) : '—';
  const diff = state.result?.status === 'FEASIBLE' ? state.diff : null;
  let diffTile = '';
  if (diff) {
    diffTile = `<div class="tile chg${state.showDiff ? '' : ' muted-tile'}">
      <div class="tile-label">${icon('i-swap')}Zmienione mecze${tip(TIPS.diff, 'tip-right')}</div>
      <div class="tile-value">${diff.count}<span class="tile-of">/ ${diff.total}</span></div></div>`;
  }
  const host = $('#tiles');
  host.classList.toggle('with-diff', !!diff);
  host.innerHTML = `
    <div class="tile status ${st.cls}">
      <span class="status-badge">${icon(st.icon)}</span>
      <div><div class="status-title">${st.title}</div><div class="status-sub">${st.sub}</div></div>
    </div>
    ${tile('Drużyny', d ? n : '—', 'i-group')}
    ${tile('Kolejki', d ? numRounds(d) : '—', 'i-calendar')}
    ${tile('Mecze', matches, 'i-ball')}
    ${tile('Przerwy', breaks, 'i-repeat', tip(`Łączna liczba przerw w terminarzu. ${TIPS.breaks}`, 'tip-right'), 'accent')}
    ${tile('Czas', res && elapsed != null ? fmtSeconds(elapsed) : '—', 'i-clock')}
    ${diffTile}`;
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
    if (m.legs === 2) html += `<div class="leg-title">Runda ${leg + 1} · ${leg === 0 ? 'jesień' : 'wiosna'} · kolejki ${from}–${to}</div>`;
    html += '<div class="rounds-grid">';
    for (let r = from; r <= to; r += 1) {
      const tvOf = (x) => m.tvByMatch.get(`${r}|${pairKey(x.home, x.away)}`) || [];
      const ms = m.byRound[r - 1].slice()
        .sort((x, y) => (tvOf(y).length > 0) - (tvOf(x).length > 0) || order.get(x.home) - order.get(y.home));
      const playing = new Set(ms.flatMap((x) => [x.home, x.away]));
      const byes = m.teams.filter((t) => !playing.has(t));
      const played = r <= m.played;
      const fixed = m.mirrorFixed.has(r);
      const tvCount = ms.filter((x) => tvOf(x).length).length;
      const isDiff = (x) => diffOn && state.diff.matchKeys.has(matchKey(x));
      const diffCount = ms.filter(isDiff).length;
      const hasHl = ms.some((x) => hl.has(x.home) || hl.has(x.away)) || byes.some((t) => hl.has(t));
      html += `<div class="round-card${hasHl ? ' has-hl' : ''}${diffCount ? ' has-chg' : ''}${played || fixed ? ' played' : ''}"><div class="round-head"><h4>Kolejka ${r}</h4><span class="r-meta">
        ${played ? `<span class="badge badge-muted">${icon('i-lock')}rozegrana</span>` : ''}
        ${fixed ? `<span class="badge badge-muted" title="Lustro rozegranej kolejki ${r - m.perLeg}">${icon('i-lock')}lustro rozegranej</span>` : ''}
        ${diffCount ? `<span class="badge badge-chg">${diffCount} ${plural(diffCount, 'zmiana', 'zmiany', 'zmian')}</span>` : ''}
        ${tvCount ? `<span class="badge badge-tv">${tvCount}× TV</span>` : ''}</span></div><ul class="matches">`;
      for (const x of ms) {
        const tv = tvOf(x);
        const chg = isDiff(x);
        const isChanged = !diffOn && m.changed && !played && m.changed.has(matchKey(x));
        const cls = ['match', tv.length && 'tv', (hl.has(x.home) || hl.has(x.away)) && 'hl', isChanged && 'changed', chg && 'diff']
          .filter(Boolean).join(' ');
        let title = tv.length ? `Wybór telewizji ${tv.map((p) => p.id).join(', ')}` : `${x.home} (gospodarz) – ${x.away} (gość)`;
        if (chg) {
          const before = state.diff.before.get(matchKey(x)) || [];
          title += ` · ZMIANA, wcześniej: ${before.map((p) => `kolejka ${p.round}, ${p.home} – ${p.away}`).join('; ') || 'inaczej'}`;
        }
        html += `<li class="${cls}" title="${esc(title)}">${teamLink(x.home, 'home')}<span class="sep">–</span>${teamLink(x.away, 'away')}
          <span class="tags">${tv.length ? `<span class="tv-tag">${icon('i-tv')}TV</span>` : ''}${chg ? '<span class="chg-tag">zmiana</span>' : ''}</span></li>`;
      }
      for (const t of byes) html += `<li class="match bye${hl.has(t) ? ' hl' : ''}">pauzuje: ${teamLink(t)}</li>`;
      html += '</ul></div>';
    }
    html += '</div>';
  }
  html += `</div><p class="view-note">Po lewej gospodarz, po prawej gość. Mecze wybrane przez telewizję są oznaczone etykietą TV.
    ${diffOn ? ' Pomarańczowa obwódka i etykieta „zmiana” oznaczają mecz przesunięty względem poprzedniego wyniku (inna kolejka albo inny gospodarz).' : ''}
    ${m.changed && !diffOn ? ' Kropka przy meczu oznacza zmianę względem poprzedniego terminarza z danych.' : ''}
    ${m.played ? ` Kolejki 1–${m.played} są rozegrane i zablokowane${m.mirrorFixed.size ? `, a kolejki ${[...m.mirrorFixed][0]}–${[...m.mirrorFixed].pop()} są ich lustrem` : ''}.` : ''}
    ${state.result?.stable && state.diff ? ` Przeliczono w trybie „Zmieniaj jak najmniej”: zachowano ${state.diff.total - state.diff.count} z ${state.diff.total} meczów poprzedniego terminarza.` : ''}
    Kliknij nazwę drużyny, aby zobaczyć jej sezon.
    ${hl.size ? ` Wyróżniono: ${[...hl].map(esc).join(', ')}.` : ''}</p>`;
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
  html += `<p class="view-note">Łącznie przerw: <strong>${m.totalBreaks}</strong>. Dwie obwiedzione komórki połączone czerwonym znacznikiem
    to przerwa: drużyna gra drugi raz z rzędu u siebie albo na wyjeździe${m.legs === 2 ? ' (liczymy też na styku rund; gruba linia oddziela jesień od wiosny)' : ''}.
    ${diffOn ? 'Pomarańczowy róg komórki oznacza, że drużyna gra w tej kolejce inaczej niż w poprzednim wyniku. ' : ''}Kliknij nagłówek „Przerwy”, aby posortować drużyny, albo nazwę drużyny, aby zobaczyć jej sezon.</p>`;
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
      html += '</ul><p class="view-note">Zamiast usuwać wybór telewizji, można go też przenieść do innej kolejki w panelu „Dane” i przeliczyć ponownie.</p>';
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
       <p style="margin-top:10px">Popraw dane w panelu „Dane” (tabele albo surowy JSON) i przelicz ponownie.</p>`);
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
function toggleSlots(open) {
  state.slots.open = open ?? !state.slots.open;
  renderSlots();
  if (state.slots.open) $('#slots-tool')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderSlots() {
  const host = $('#slots-tool');
  const sl = state.slots;
  host.hidden = !sl.open || !state.data;
  $('#slots-open-btn').classList.toggle('active', sl.open);
  if (host.hidden) return;
  const teams = teamsOf(state.data);
  if (!teams.includes(sl.a)) sl.a = '';
  if (!teams.includes(sl.b)) sl.b = '';
  const opts = (v) => `<option value="">— drużyna —</option>${teams.map((t) => `<option value="${esc(t)}"${t === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}`;
  let html = `<div class="slots-head"><div><h3>${icon('i-grid')}Gdzie telewizja może wybrać mecz?</h3>
      <p>Sprawdza, czy po dodaniu takiego wyboru telewizji terminarz nadal istnieje (przy obecnych warunkach).</p></div>
      <button class="icon-btn" data-action="slots-close" title="Zamknij" aria-label="Zamknij">${icon('i-x')}</button></div>
    <div class="slots-form">
      <select id="slots-a" aria-label="Pierwsza drużyna">${opts(sl.a)}</select><span class="sep">–</span>
      <select id="slots-b" aria-label="Druga drużyna">${opts(sl.b)}</select>
      <button class="btn btn-small btn-secondary" data-action="slots-check"${sl.loading ? ' disabled' : ''}>${icon(sl.loading ? 'i-refresh' : 'i-search')}${sl.loading ? 'Sprawdzam…' : 'Sprawdź'}</button>
    </div>`;
  const res = sl.result;
  if (sl.loading) {
    html += '<div class="slots-busy"><span class="spinner sm"></span>Sprawdzam każdą kolejkę i gospodarza…</div>';
  } else if (res && res.status === 'OK') {
    const [a, b] = res.teams;
    const stale = sl.dataJson !== JSON.stringify(state.data);
    const cell = (r, host) => {
      const v = r.home[host];
      const label = `Kolejka ${r.round}, gospodarz ${host}`;
      if (v === true) {
        return `<td><button class="slot ok" data-action="slot-add" data-round="${r.round}" data-home="${esc(host)}"
          title="${esc(label)}: można – kliknij, aby dodać taki wybór telewizji">${icon('i-plus')}</button></td>`;
      }
      if (v === false) return `<td><span class="slot no" title="${esc(label)}: terminarz by nie istniał">${icon('i-x')}</span></td>`;
      return `<td><span class="slot unk" title="${esc(label)}: nie rozstrzygnięto w limicie czasu">?</span></td>`;
    };
    html += `<div class="slots-wrap"><table class="slots"><thead><tr><th>Kolejka</th>${res.rounds.map((r) => `<th>${r.round}</th>`).join('')}</tr></thead><tbody>
      <tr><th><span class="muted">gosp.</span> ${esc(a)}</th>${res.rounds.map((r) => cell(r, a)).join('')}</tr>
      <tr><th><span class="muted">gosp.</span> ${esc(b)}</th>${res.rounds.map((r) => cell(r, b)).join('')}</tr>
    </tbody></table></div>
    <div class="slots-legend"><span><span class="slot ok mini"></span>można – kliknij, aby dodać</span>
      <span><span class="slot no mini"></span>terminarz by nie istniał</span><span><span class="slot unk mini"></span>nie rozstrzygnięto</span></div>
    <label class="switch small"><input type="checkbox" id="slots-autosolve"${sl.autoSolve === false ? '' : ' checked'}><span class="switch-track" aria-hidden="true"></span><span>Przelicz po dodaniu</span></label>
    ${stale ? '<p class="slots-stale">Dane zmieniono od sprawdzenia – kliknij „Sprawdź”, aby odświeżyć siatkę.</p>' : ''}`;
  } else if (res) {
    html += `<div class="explain">${icon('i-info')}<span>${esc(res.reason_pl || res.reason || res.error || 'Nie udało się sprawdzić.')}</span></div>`;
  } else {
    html += '<p class="slots-hint">Wybierz dwie drużyny i kliknij „Sprawdź”. Zielone pola można od razu dodać jako wybór telewizji.</p>';
  }
  host.innerHTML = html;
}

async function checkSlots() {
  const sl = state.slots;
  if (sl.loading) return;
  if (state.busy) { toast('Poczekaj, aż skończy się bieżące liczenie.', true); return; }
  if (!sl.a || !sl.b || sl.a === sl.b) { toast('Wybierz dwie różne drużyny.', true); return; }
  if (state.jsonDirty && !applyJson()) return;
  const v = validate(state.data);
  if (v.errors) { toast(`Najpierw popraw ${v.errors} ${plural(v.errors, 'błąd', 'błędy', 'błędów')} w tabelach.`, true); return; }
  const data = clone(state.data);
  const gen = state.gen;
  sl.loading = true;
  sl.result = null;
  renderSlots();
  const res = await postJson('/api/tv-slots', { data, teams: [sl.a, sl.b], time_limit: Math.max(5, currentLimit()) });
  sl.loading = false;
  if (gen !== state.gen) { renderSlots(); return; }
  sl.result = res;
  sl.dataJson = JSON.stringify(data);
  renderSlots();
  runPendingSolve();
}

function addSlotPick(round, home) {
  const res = state.slots.result;
  if (!res || res.status !== 'OK' || !state.data) return;
  const [a, b] = res.teams;
  const d = state.data;
  if (!Array.isArray(d.tv_picks)) d.tv_picks = [];
  const pick = { id: nextId(d, 'TV'), round, teams: [a, b], home };
  d.tv_picks.push(pick);
  afterStructuralChange({ field: 'tv_picks', index: d.tv_picks.length - 1, key: 'round' });
  renderSlots();
  toast(`Dodano ${pick.id}: ${home} – ${home === a ? b : a} w kolejce ${round}.`);
  if (state.slots.autoSolve !== false) solve();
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
       <p>Dodaj albo zmień wybory telewizji i pary bezpieczeństwa w panelu „Dane”, a potem kliknij <strong>Przelicz terminarz</strong>.
       Tu pojawi się terminarz po kolejkach, macierz dom–wyjazd i raport.</p></div>`
    : `<div><div class="empty-ico">${icon('i-file')}</div><h3>Wybierz przykład albo wczytaj plik</h3>
       <p>Skorzystaj z listy testów jawnych w panelu „Dane” albo wczytaj własny plik JSON z danymi ligi.</p></div>`;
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
  $('#view-toolbar').hidden = !feasible || state.view === 'report';
  const toggle = $('#diff-toggle');
  toggle.hidden = !(feasible && state.diff && state.diff.count > 0);
  toggle.innerHTML = `${icon(state.showDiff ? 'i-eye-off' : 'i-eye')}${state.showDiff ? 'Ukryj zmiany' : 'Pokaż zmiany'}`;
  toggle.setAttribute('aria-pressed', String(state.showDiff));
  $('#export-schedule').hidden = !feasible;
  $('#export-matrix').hidden = !feasible;
  $('#season-btn').hidden = !feasible;
  $('#export-box').hidden = !res;
}

function renderTeamList() {
  $('#team-datalist').innerHTML = (state.model?.teams || []).map((t) => `<option value="${esc(t)}"></option>`).join('');
  $('#search-box').classList.toggle('active', searchMatches().size > 0);
}

function renderResult() {
  const res = state.result;
  state.model = res?.status === 'FEASIBLE' ? buildModel(state.resultData, res) : null;
  renderTiles();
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
  renderTiles();
  renderTabs();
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

  const pane = $('#data-pane');
  pane.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    pane.classList.add('drag-over');
  });
  pane.addEventListener('dragleave', (e) => { if (!pane.contains(e.relatedTarget)) pane.classList.remove('drag-over'); });
  pane.addEventListener('drop', (e) => {
    pane.classList.remove('drag-over');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    loadFile(f);
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.dataset.key && t.dataset.field) onFieldChange(t);
    else if (t.id === 'slots-a' || t.id === 'slots-b') {
      state.slots[t.id === 'slots-a' ? 'a' : 'b'] = t.value;
      state.slots.result = null;
      renderSlots();
    } else if (t.id === 'slots-autosolve') state.slots.autoSolve = t.checked;
    else if (t.closest('#season-dialog')) onSeasonChange(t);
  });
  const seasonDlg = $('#season-dialog');
  seasonDlg.addEventListener('click', (e) => { if (e.target === seasonDlg) seasonDlg.close(); });

  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    const { action, field, id } = btn.dataset;
    switch (action) {
      case 'add-row': addRow(field); break;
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
      case 'slots-open': toggleSlots(); break;
      case 'slots-close': toggleSlots(false); break;
      case 'slots-check': checkSlots(); break;
      case 'slot-add': addSlotPick(Number(btn.dataset.round), btn.dataset.home); break;
      case 'season-open': openSeason(); break;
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
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); solve(); return; }
    // Elementy role="button" (nazwy drużyn) działają z klawiatury jak przyciski.
    const t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t instanceof HTMLElement && t.getAttribute('role') === 'button' && t.dataset.action) {
      e.preventDefault();
      t.click();
    }
  });

  $('#json-text').addEventListener('input', () => {
    state.jsonDirty = true;
    $('#json-dirty').hidden = false;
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
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { closeMenu(); menu.querySelector('summary').focus(); } });
}

bindEvents();
renderAll();
loadExamples();
