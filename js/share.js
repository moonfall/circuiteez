// Shareable configuration links.
//
// The full planner configuration lives in the URL query string, e.g.
//   index.html?sets=4&awg=12&mwbc=1&c3p=2&c1p=1&c120=4
// plus the load inventory, compactly encoded in `inv` (see js/inventory.js).
// The address bar is rewritten (without adding history entries) on every
// change, so the current URL is always a link to what is on screen.
// Values read from a URL are validated before use: anything unknown or out
// of range is ignored and the default is kept.

const SHARE_LIMITS = {
  minSets: 1,
  maxSets: 12,
  maxCircuits: 42 // a 42-space subpanel of 120V circuits is the largest mix
};

// Explorer minimums: [URL key, <input> id]; whole numbers 0–42, default 0
const SHARE_MIN_INPUTS = [
  ['min3p', 'permFilterMin3P'],
  ['min1p', 'permFilterMin1P'],
  ['min120', 'permFilterMin120']
];

// Explorer drop-downs: [URL key, <select> id, default value]
const SHARE_SELECTS = [
  ['pack', 'permPackedMode', 'max'],
  ['sort', 'permSortBy', 'fill']
];

// Tab names from before the three-step layout still open the right place
const LEGACY_VIEWS = { planner: 'circuits', permutations: 'circuits', sizing: 'pull' };

function parseIntInRange(raw, min, max) {
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const n = parseInt(raw, 10);
  return n >= min && n <= max ? n : null;
}

// EMT sizes are identified in links by their metric size ("21" for 21 mm)
// because the imperial trade sizes contain quote characters.
function emtMetricCode(emt) {
  return emt.metric.replace(/\D/g, '');
}

// Settings that belong to one panel. Reads into `state`, and returns the
// explorer inputs as { id: value } for the caller to apply.
function readPanelParams(params) {
  const sets = parseIntInRange(params.get('sets'), SHARE_LIMITS.minSets, SHARE_LIMITS.maxSets);
  if (sets !== null) state.sets = sets;

  const awg = parseIntInRange(params.get('awg'), 10, 12);
  if (awg !== null && WIRE_SPECS[awg]) state.awg = awg;

  const mwbc = params.get('mwbc');
  if (mwbc === '1' || mwbc === '0') state.mwbc = mwbc === '1';

  for (const [key, type] of [['c3p', 'c208_3p'], ['c1p', 'c208_1p'], ['c120', 'c120']]) {
    const n = parseIntInRange(params.get(key), 0, SHARE_LIMITS.maxCircuits);
    if (n !== null) state.circuits[type] = n;
  }

  const emt = EMT_SIZES.find(e => emtMetricCode(e) === params.get('emt'));
  state.selectedEmtTrade = emt ? emt.trade : null;

  if (params.get('fit') === 'panel') state.fitTo = 'panel';
  const spaces = parseIntInRange(params.get('spaces'), 1, 100);
  if (SUBPANEL_SPACES.includes(spaces)) state.panelSpaces = spaces;

  // Feeder sizing inputs: each validated by setFeederField-style rules
  const f = state.feeder;
  const famps = parseIntInRange(params.get('famps'), 1, 1000);
  if (famps !== null && FEEDER_BREAKERS.includes(famps)) f.amps = famps;
  const flen = parseFloat(params.get('flen'));
  if (flen > 0 && flen <= 500) f.lengthM = Math.round(flen * 10) / 10;
  const fload = parseIntInRange(params.get('fload'), 1, 400);
  if (fload !== null) f.loadA = fload;
  if (params.get('fterm') === '60' || params.get('fterm') === '75') f.termC = parseInt(params.get('fterm'), 10);
  const fvd = parseFloat(params.get('fvd'));
  if ([2, 3, 5].includes(fvd)) f.maxVdPct = fvd;
  if (params.get('fnccc') === '1') f.neutralCcc = true;

  const explorer = {};
  for (const [key, id] of SHARE_MIN_INPUTS) {
    const n = parseIntInRange(params.get(key), 0, SHARE_LIMITS.maxCircuits);
    if (n !== null) explorer[id] = n;
  }
  for (const [key, id] of SHARE_SELECTS) {
    const value = params.get(key);
    if (value !== null && [...document.getElementById(id).options].some(o => o.value === value)) explorer[id] = value;
  }
  return explorer;
}

// Writes the same settings from `state`; explorerValue(id) gives each explorer input
function writePanelParams(params, explorerValue) {
  params.set('sets', state.sets);
  params.set('awg', state.awg);
  params.set('mwbc', state.mwbc ? '1' : '0');
  params.set('c3p', state.circuits.c208_3p);
  params.set('c1p', state.circuits.c208_1p);
  params.set('c120', state.circuits.c120);

  const emt = EMT_SIZES.find(e => e.trade === state.selectedEmtTrade);
  if (emt) params.set('emt', emtMetricCode(emt));

  // Only record explorer settings that differ from the defaults, to keep links short
  for (const [key, id] of SHARE_MIN_INPUTS) {
    const n = parseMinFilter(explorerValue(id));
    if (n > 0) params.set(key, n);
  }
  for (const [key, id, def] of SHARE_SELECTS) {
    const value = explorerValue(id) ?? def;
    if (value !== def) params.set(key, value);
  }

  if (planningForSubpanel()) params.set('fit', 'panel');
  if (state.panelSpaces !== DEFAULT_SUBPANEL_SPACES) params.set('spaces', state.panelSpaces);

  // Feeder inputs, only where they differ from the defaults
  const f = state.feeder;
  if (f.amps !== FEEDER_DEFAULTS.amps) params.set('famps', f.amps);
  if (f.lengthM !== FEEDER_DEFAULTS.lengthM) params.set('flen', f.lengthM);
  if (f.loadA !== null) params.set('fload', f.loadA);
  if (f.termC !== FEEDER_DEFAULTS.termC) params.set('fterm', f.termC);
  if (f.maxVdPct !== FEEDER_DEFAULTS.maxVdPct) params.set('fvd', f.maxVdPct);
  if (f.neutralCcc) params.set('fnccc', '1');
}

function applyStateFromUrl(search = window.location.search) {
  const params = new URLSearchParams(search);
  if ([...params.keys()].length === 0) return false;

  writeExplorerInputs(readPanelParams(params));

  const view = params.get('view');
  if (VIEWS[view]) state.activeView = view;
  else if (LEGACY_VIEWS[view]) state.activeView = LEGACY_VIEWS[view];
  // Old explorer links land on step 1 scrolled to the explorer
  state.scrollTo = view === 'permutations' ? 'permutationsSection' : view === 'sizing' ? 'feederSection' : null;

  if (params.get('plan') === 'later') state.planFor = 'later';
  if (params.get('opt') === '0') state.includeOptional = false;

  const inv = params.get('inv');
  if (inv) {
    const items = decodeInventory(inv);
    if (items) state.inventory = items;
    // Groups that don't exist in the inventory are dropped when it is drawn
    state.excludedGroups = [...new Set(params.getAll('xgrp'))].slice(0, INVENTORY_LIMITS.maxItems);
    if (params.get('panels')) decodePanels(params.get('panels'));
  }
  return true;
}

function buildShareParams() {
  const params = new URLSearchParams();
  writePanelParams(params, id => document.getElementById(id).value);
  if (state.activeView !== DEFAULT_VIEW) params.set('view', state.activeView);
  if (state.planFor === 'later') params.set('plan', 'later');
  if (!state.includeOptional) params.set('opt', '0');

  const inv = encodeInventory(state.inventory);
  if (inv) params.set('inv', inv);
  for (const group of state.excludedGroups) params.append('xgrp', group);
  const panels = encodePanels();
  if (panels) params.set('panels', panels);
  return params;
}

function buildShareUrl() {
  const url = new URL(window.location.href);
  url.search = buildShareParams().toString();
  url.hash = '';
  return url.toString();
}

// The last configuration is also kept in this browser, so opening the bare
// site address (no ?query) picks up where you left off.
const LAST_CONFIG_KEY = 'circuiteez:lastConfig';

function saveLastConfig(search) {
  try {
    localStorage.setItem(LAST_CONFIG_KEY, search);
  } catch (err) {
    // Storage may be disabled (private browsing); links still work.
  }
}

function loadLastConfig() {
  try {
    return localStorage.getItem(LAST_CONFIG_KEY);
  } catch (err) {
    return null;
  }
}

function syncUrlFromState() {
  const next = '?' + buildShareParams().toString();
  saveLastConfig(next);
  if (window.location.search === next) return;
  try {
    history.replaceState(null, '', next + window.location.hash);
  } catch (err) {
    // Some browsers refuse history changes on file:// pages; the
    // "Copy Share Link" button still builds the link directly.
  }
}

let shareToastTimer = null;

function showShareToast(message, linkToShow) {
  const toast = document.getElementById('shareToast');
  const input = document.getElementById('shareToastInput');
  document.getElementById('shareToastText').textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(shareToastTimer);

  if (linkToShow) {
    input.value = linkToShow;
    input.classList.remove('hidden');
    input.focus();
    input.select();
    shareToastTimer = setTimeout(() => toast.classList.add('hidden'), 15000);
  } else {
    input.classList.add('hidden');
    shareToastTimer = setTimeout(() => toast.classList.add('hidden'), 2500);
  }
}

async function copyShareLink() {
  const link = buildShareUrl();
  if (link.startsWith('file:')) {
    showShareToast('This copy is running from a local file, so the link only works on this computer. Use the hosted site to share:', link);
    return;
  }
  try {
    await navigator.clipboard.writeText(link);
    showShareToast('Share link copied to clipboard');
  } catch (err) {
    showShareToast('Copy this link to share the configuration:', link);
  }
}
