// More than one panel: each group of loads sits on one panel, and each panel
// is planned separately with its own circuit mix, size, conduit and feeder.
//
// The panel being worked on keeps its settings directly in `state`, so the rest
// of the planner doesn't need to know about the others. Those are held as
// snapshots in state.panels[i].saved, and swapped in when switched to.
//
// Loads are shared by all panels in one list; a load is on whichever panel
// lists its group (state.panels[i].groups). Its assigned circuit is a circuit
// of that panel.

const PANEL_LIMITS = { max: 10, maxName: 30 };

function multiPanel() {
  return state.panels.length > 1;
}

function panelIndexOf(group) {
  return Math.max(0, state.panels.findIndex(p => p.groups.includes(group)));
}

function onActivePanel(item) {
  return !multiPanel() || panelIndexOf(circuitGroup(item)) === state.activePanel;
}

function panelName(i) {
  return state.panels[i].name || `Panel ${i + 1}`;
}

// ---- Settings of one panel ---------------------------------------------------

function defaultPanelSettings() {
  return {
    sets: 1, awg: 12, mwbc: true, selectedEmtTrade: null, fitTo: 'panel', panelSpaces: SUBPANEL_SPACES[0],
    feeder: { ...FEEDER_DEFAULTS }, circuits: { c208_3p: 0, c208_1p: 0, c120: 0 }
  };
}

function snapshotPanel() {
  const { sets, awg, mwbc, selectedEmtTrade, fitTo, panelSpaces } = state;
  return { sets, awg, mwbc, selectedEmtTrade, fitTo, panelSpaces, feeder: { ...state.feeder }, circuits: { ...state.circuits } };
}

function loadPanelSettings(saved) {
  Object.assign(state, saved, { feeder: { ...saved.feeder }, circuits: { ...saved.circuits } });
}

// Run something as if another panel were the one being worked on
function withPanel(i, fn) {
  if (i === state.activePanel) return fn();
  const live = snapshotPanel();
  const active = state.activePanel;
  loadPanelSettings(state.panels[i].saved);
  state.activePanel = i;
  try {
    return fn();
  } finally {
    state.panels[i].saved = snapshotPanel();
    loadPanelSettings(live);
    state.activePanel = active;
  }
}

// The explorer's filters live in the page's inputs, so they are kept per panel
// by copying them out and back
function readExplorerInputs() {
  return Object.fromEntries([...SHARE_MIN_INPUTS, ...SHARE_SELECTS].map(([, id]) => [id, document.getElementById(id).value]));
}

function writeExplorerInputs(values) {
  for (const [, id] of SHARE_MIN_INPUTS) document.getElementById(id).value = values?.[id] ?? 0;
  for (const [, id, def] of SHARE_SELECTS) document.getElementById(id).value = values?.[id] ?? def;
}

function activatePanel(i) {
  if (i === state.activePanel || !state.panels[i]) return;
  const from = state.panels[state.activePanel];
  from.saved = snapshotPanel();
  from.explorer = readExplorerInputs();
  loadPanelSettings(state.panels[i].saved);
  writeExplorerInputs(state.panels[i].explorer);
  state.activePanel = i;
}

function switchPanel(i) {
  hideWarning();
  activatePanel(i);
  updateAll();
}

// Every group in use is listed on exactly one panel; new ones go on the first
function normalizePanels() {
  const used = new Set(state.inventory.map(i => i.group));
  const seen = new Set();
  for (const panel of state.panels) {
    panel.groups = panel.groups.filter(g => used.has(g) && !seen.has(g) && seen.add(g));
  }
  for (const group of used) {
    if (!seen.has(group)) state.panels[0].groups.push(group);
  }
}

// A name for a new load's group that puts it on the panel being worked on
function groupForNewLoad() {
  if (!multiPanel() || panelIndexOf('') === state.activePanel) return '';
  const panel = state.panels[state.activePanel];
  if (panel.groups.length) return panel.groups[0];
  const taken = inventoryGroups().map(g => g.toLowerCase());
  let name = panelName(state.activePanel);
  for (let n = 2; taken.includes(name.toLowerCase()); n++) name = `${panelName(state.activePanel)} ${n}`;
  panel.groups.push(name);
  return name;
}

// ---- Changing which groups are on which panel --------------------------------

function newPanel(name) {
  const saved = {
    ...defaultPanelSettings(), awg: state.awg, mwbc: state.mwbc, feeder: { ...state.feeder, loadA: null }
  };
  state.panels.push({ name: String(name).slice(0, PANEL_LIMITS.maxName), groups: [], saved });
  return state.panels.length - 1;
}

// Move a group with its circuits: the ones only it uses leave the old panel,
// and the same number are added to the new one, so assignments carry over.
// Returns null, or the problem if the new panel can't hold them.
function moveGroupToPanel(group, target) {
  const source = panelIndexOf(group);
  if (source === target) return null;
  const moving = state.inventory.filter(i => circuitGroup(i) === group);

  const used = withPanel(source, () => CIRCUIT_TYPE_ORDER.flatMap(type => {
    const list = [];
    for (let n = 1; n <= state.circuits[type]; n++) {
      const items = itemsOnCircuit(type, n).map(o => o.item);
      const own = items.filter(i => moving.includes(i));
      if (own.length) list.push({ type, n, items: own, only: own.length === items.length });
    }
    return list;
  }));

  const problem = withPanel(target, () => {
    const before = { ...state.circuits };
    const mix = { ...state.circuits };
    used.forEach(c => { c.to = ++mix[c.type]; });
    const result = changeCircuitMix(mix);
    if (!result.ok) return result;
    // Loads left on circuits that were removed earlier mustn't land on the new ones
    state.inventory.filter(i => onActivePanel(i) && i.assign && i.assign.n > before[i.assign.type])
      .forEach(i => { i.assign = null; });
    return null;
  });
  if (problem) return problem;

  const staying = state.inventory.filter(i => !moving.includes(i) && panelIndexOf(circuitGroup(i)) === source);
  moving.forEach(i => { i.assign = null; });
  used.forEach(c => c.items.forEach(i => { i.assign = { type: c.type, n: c.to }; }));
  state.panels[source].groups = state.panels[source].groups.filter(g => g !== group);
  state.panels[target].groups.push(group);

  withPanel(source, () => {
    // Highest first, so the numbers still to be removed stay right
    for (const c of used.filter(u => u.only).sort((a, b) => b.n - a.n)) {
      state.circuits[c.type]--;
      staying.filter(i => i.assign && i.assign.type === c.type && i.assign.n > c.n).forEach(i => { i.assign.n--; });
    }
  });
  return null;
}

// From the Panel list beside each group: a panel number, or 'new'
function setGroupPanel(index, value) {
  const group = inventoryGroups()[index];
  const isNew = value === 'new';
  if (isNew && state.panels.length >= PANEL_LIMITS.max) return;
  hideWarning();
  const target = isNew ? newPanel(groupLabel(group)) : Number(value);
  const problem = moveGroupToPanel(group, target);
  if (problem) {
    if (isNew) state.panels.pop();
    updateAll();
    showMixProblem(problem, `${groupLabel(group)} was not moved.`);
    return;
  }
  updateAll();
  showShareToast(`Moved ${groupLabel(group)} and its circuits to ${panelName(target)}.`);
}

// Give every group on this panel one of its own. The group needing the most
// breaker spaces stays, along with any spare circuits.
function splitPanelByGroup() {
  hideWarning();
  const size = group => {
    const { needs } = inventoryNeeds('now', state.inventory.filter(i => i.group === group).map(item => ({ item })));
    return needs.c208_3p * 3 + needs.c208_1p * 2 + needs.c120;
  };
  const groups = inventoryGroups().filter(g => panelIndexOf(g) === state.activePanel);
  if (groups.length < 2) return;
  const keep = groups.reduce((best, g) => size(g) > size(best) ? g : best);
  const panel = state.panels[state.activePanel];
  if (!panel.name) panel.name = groupLabel(keep);
  let failed = null;
  for (const group of groups.filter(g => g !== keep)) {
    if (state.panels.length >= PANEL_LIMITS.max) break;
    const target = newPanel(groupLabel(group));
    failed = moveGroupToPanel(group, target);
    if (failed) state.panels.pop();
  }
  updateAll();
  if (failed) showMixProblem(failed, 'Some groups were not moved.');
  else showShareToast(`Now planning ${state.panels.length} panels. Switch between them at the top.`);
}

function addPanel() {
  if (state.panels.length >= PANEL_LIMITS.max) return;
  hideWarning();
  activatePanel(newPanel(''));
  updateAll();
}

function renamePanel(value) {
  state.panels[state.activePanel].name = value.trim().slice(0, PANEL_LIMITS.maxName);
  updateAllSoon();
}

// Only offered for a panel with no loads
function removePanel() {
  const i = state.activePanel;
  if (!multiPanel() || state.panels[i].groups.length) return;
  hideWarning();
  activatePanel(i === 0 ? 1 : 0);
  state.panels.splice(i, 1);
  if (state.activePanel > i) state.activePanel--;
  updateAll();
}

// ---- Panel switcher -----------------------------------------------------------

function panelSummary(i) {
  return withPanel(i, () => {
    const { c208_3p, c208_1p, c120 } = state.circuits;
    const slots = calculateBreakerSlots(c208_3p, c208_1p, c120, state.mwbc);
    const loads = state.inventory.map((item, index) => ({ item, index })).filter(({ item }) => onActivePanel(item));
    const load = connectedLoad(state.planFor);
    return {
      loads: loads.length,
      size: planningForSubpanel() ? `${slots} of ${state.panelSpaces} spaces` : `${slots} spaces • ${state.sets} set${state.sets === 1 ? '' : 's'}`,
      load: load.counted ? `${load.kva.toFixed(1)} kVA • ${Math.round(load.amps)} A of ${state.feeder.amps} A` : 'no amps entered',
      tight: load.amps > state.feeder.amps * 0.8,
      over: load.amps > state.feeder.amps || (planningForSubpanel() && !fitsSubpanel(state.circuits, state.panelSpaces)),
      problems: loads.filter(({ item, index }) => evaluateInventoryItem(item, index).level === 'error').length,
      unassigned: loads.filter(({ item }) => !item.assign).length
    };
  });
}

function renderPanelBar() {
  const bar = document.getElementById('panelBar');
  bar.classList.toggle('hidden', !multiPanel());
  if (!multiPanel()) {
    bar.innerHTML = '';
    return;
  }
  const cards = state.panels.map((panel, i) => {
    const s = panelSummary(i);
    const on = i === state.activePanel;
    const flags = [
      s.problems ? `${s.problems} problem${s.problems === 1 ? '' : 's'}` : '',
      s.unassigned ? `${s.unassigned} unassigned` : ''
    ].filter(Boolean).join(' • ');
    return `<button type="button" data-inv="panel:${i}" onclick="switchPanel(${i})" aria-pressed="${on}"
      class="shrink-0 text-left px-3 py-2 rounded-xl border transition ${on ? 'bg-amber-500/15 border-amber-400' : 'bg-slate-950 border-slate-700 hover:border-slate-500'}">
      <div class="text-xs font-bold ${on ? 'text-amber-300' : 'text-slate-100'}">${escapeHtml(panelName(i))}
        <span class="font-normal text-slate-400">${s.loads} load${s.loads === 1 ? '' : 's'}</span></div>
      <div class="text-[11px] font-mono text-slate-300">${s.size}</div>
      <div class="text-[11px] font-mono ${s.over ? 'text-rose-300' : s.tight ? 'text-amber-300' : 'text-slate-400'}">${s.load}</div>
      ${flags ? `<div class="text-[11px] font-mono ${s.problems ? 'text-rose-300' : 'text-amber-300'}">${flags}</div>` : ''}
    </button>`;
  }).join('');

  const all = state.inventory.map((item, index) => ({ item, index })).filter(({ item }) => isCounted(item));
  const total = connectedLoad(state.planFor, all);
  const panel = state.panels[state.activePanel];
  const empty = panel.groups.length === 0;
  bar.innerHTML = `
    <div class="flex items-stretch gap-2 overflow-x-auto" role="group" aria-label="Panels">
      ${cards}
      <button type="button" data-inv="panel:add" onclick="addPanel()" ${state.panels.length >= PANEL_LIMITS.max ? 'disabled' : ''}
        class="shrink-0 px-3 rounded-xl border border-dashed border-slate-700 text-xs font-bold text-slate-300 hover:border-slate-500 transition disabled:opacity-40">+ Panel</button>
    </div>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] text-slate-400">
      <label class="flex items-center gap-2">Panel name
        <input type="text" data-inv="panel:name" value="${escapeHtml(panel.name)}" maxlength="${PANEL_LIMITS.maxName}" placeholder="${escapeHtml(panelName(state.activePanel))}"
          onchange="renamePanel(this.value)" class="w-36 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-slate-100 text-xs" /></label>
      ${empty ? `<button type="button" onclick="removePanel()" class="px-2 py-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-rose-900/70 text-slate-200 transition">Remove this empty panel</button>` : ''}
      <span>All steps show <strong class="text-slate-200">${escapeHtml(panelName(state.activePanel))}</strong> only.
        ${total.counted ? `All panels together: <span class="font-mono text-slate-200">${total.kva.toFixed(1)} kVA, about ${Math.round(total.amps)} A</span> on the busiest phase.` : ''}</span>
    </div>`;
}

// ---- Links ----------------------------------------------------------------------
// The main link settings describe the panel being worked on, as when there is
// only one. `panels` lists all of them as [name, groups, settings], where
// settings is a query string like the main one, or 0 for the one worked on.

function encodePanels() {
  if (!multiPanel()) return '';
  return base64UrlEncode(JSON.stringify(state.panels.map((panel, i) => [
    panel.name, panel.groups,
    i === state.activePanel ? 0 : withPanel(i, () => {
      const params = new URLSearchParams();
      writePanelParams(params, id => panel.explorer?.[id]);
      return params.toString();
    })
  ])));
}

function decodePanels(encoded) {
  let rows;
  try {
    rows = JSON.parse(base64UrlDecode(encoded));
  } catch (err) {
    return;
  }
  if (!Array.isArray(rows)) return;
  rows = rows.filter(r => Array.isArray(r)).slice(0, PANEL_LIMITS.max);
  const active = rows.findIndex(r => r[2] === 0);
  if (rows.length < 2 || active < 0) return;

  const live = snapshotPanel();
  const panels = rows.map(([name, groups, settings], i) => {
    const panel = {
      name: typeof name === 'string' ? name.trim().slice(0, PANEL_LIMITS.maxName) : '',
      groups: Array.isArray(groups) ? groups.filter(g => typeof g === 'string').map(g => g.trim().slice(0, INVENTORY_LIMITS.maxGroup)) : []
    };
    if (i !== active) {
      loadPanelSettings({ ...defaultPanelSettings(), fitTo: 'sets', panelSpaces: DEFAULT_SUBPANEL_SPACES });
      panel.explorer = readPanelParams(new URLSearchParams(typeof settings === 'string' ? settings : ''));
      panel.saved = snapshotPanel();
    }
    return panel;
  });
  loadPanelSettings(live);
  state.panels = panels;
  state.activePanel = active;
}
