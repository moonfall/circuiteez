// CEC Table 9G Canadian EMT Sizes (Internal Area & 40% Max Fill Area per CEC Table 8)
const EMT_SIZES = [
  { trade: '1/2"',   metric: '16 mm', totalAreaMm2: 196,  maxFill40Mm2: 78.4,   idMm: 15.8 },
  { trade: '3/4"',   metric: '21 mm', totalAreaMm2: 343,  maxFill40Mm2: 137.2,  idMm: 20.9 },
  { trade: '1"',     metric: '27 mm', totalAreaMm2: 556,  maxFill40Mm2: 222.4,  idMm: 26.6 },
  { trade: '1-1/4"', metric: '35 mm', totalAreaMm2: 962,  maxFill40Mm2: 384.8,  idMm: 35.0 },
  { trade: '1-1/2"', metric: '41 mm', totalAreaMm2: 1314, maxFill40Mm2: 525.6,  idMm: 40.9 },
  { trade: '2"',     metric: '53 mm', totalAreaMm2: 2165, maxFill40Mm2: 866.0,  idMm: 52.5 },
  { trade: '2-1/2"', metric: '63 mm', totalAreaMm2: 3777, maxFill40Mm2: 1510.8, idMm: 69.3 },
  { trade: '3"',     metric: '78 mm', totalAreaMm2: 5698, maxFill40Mm2: 2279.2, idMm: 85.2 }
];

// CEC T90 Nylon Conductor Areas (Table 10A) & 90°C Base Ampacity (Table 2)
const WIRE_SPECS = {
  12: { awg: 12, areaMm2: 8.55,  baseAmps90C: 30, typicalBreaker: '20A', bondAwg: 12, bondAreaMm2: 8.55 },
  10: { awg: 10, areaMm2: 13.61, baseAmps90C: 40, typicalBreaker: '30A', bondAwg: 10, bondAreaMm2: 13.61 }
};

// Standard Canadian 120/208V 3-Phase Panelboard Space Counts
const PANEL_SPACES = [12, 18, 20, 24, 30, 42, 60, 72, 84];

// CEC Phase Color Sequence
const PHASES = [
  { id: 'A', name: 'Phase A', color: 'Red',   dot: 'bg-rose-500',  badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',  hex: '#f43f5e' },
  { id: 'B', name: 'Phase B', color: 'Black', dot: 'bg-slate-600 border border-slate-400', badge: 'bg-slate-800 text-slate-200 border-slate-600', hex: '#334155' },
  { id: 'C', name: 'Phase C', color: 'Blue',  dot: 'bg-sky-500',   badge: 'bg-sky-500/20 text-sky-300 border-sky-500/40',    hex: '#0ea5e9' }
];

// Application State
const state = {
  sets: 3,
  awg: 12,
  mwbc: true,
  selectedEmtTrade: null, // null = auto-select minimum passing EMT
  activeView: 'circuits',
  fitTo: 'sets',          // what limits the mix: 'sets' (branch pull) or 'panel' (subpanel); see js/panel.js
  panelSpaces: 24,        // subpanel size used when fitTo is 'panel'
  planFor: 'now',         // which inventory voltages to plan circuits for: 'now' or 'later'
  excludedGroups: [],     // load groups left out of the circuit and load figures
  includeOptional: true,  // count optional loads when working out circuit needs
  panels: [{ name: '', groups: [], saved: null }], // see js/subpanels.js
  activePanel: 0,
  inventory: [], // named loads; see js/inventory.js
  feeder: { ...FEEDER_DEFAULTS }, // subpanel feeder inputs; see js/sizing.js
  circuits: {
    c208_3p: 1,
    c208_1p: 1,
    c120: 4
  }
};

// The three steps, each a top tab showing one view
const VIEWS = {
  circuits:  { tab: 'tabBtnCircuits',  view: 'viewCircuits' },  // 1. Loads & Circuits
  pull:      { tab: 'tabBtnPull',      view: 'viewPull' },      // 2. Pull vs Subpanel
  reference: { tab: 'tabBtnReference', view: 'viewReference' }  // 3. Reference
};
const DEFAULT_VIEW = 'circuits';

function switchView(view) {
  if (!VIEWS[view]) view = DEFAULT_VIEW;
  state.activeView = view;
  for (const [name, def] of Object.entries(VIEWS)) {
    const active = name === view;
    const tab = document.getElementById(def.tab);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.className = `shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-2 ${
      active ? 'bg-amber-500 text-slate-950 border-amber-400' : 'bg-slate-800 text-slate-200 border-slate-700 hover:border-amber-400/60'
    }`;
    document.getElementById(def.view).classList.toggle('hidden', !active);
  }
  styleVerdictBadge();
  refreshFrontierChart();
  syncUrlFromState();
}

// The step-2 tab carries the current verdict; it needs dark text on the
// active (amber) tab.
let lastVerdictSubpanel = false;
function styleVerdictBadge() {
  const badge = document.getElementById('tabVerdictBadge');
  badge.textContent = lastVerdictSubpanel ? 'Subpanel' : 'Branch pull OK';
  const tone = state.activeView === 'pull'
    ? 'bg-slate-950/15 text-slate-950 border-slate-950/30'
    : lastVerdictSubpanel ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  badge.className = `hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded-full border ${tone}`;
}

function scrollToSection(id) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function jumpToPermutations() {
  if (state.activeView !== 'circuits') switchView('circuits');
  scrollToSection('permutationsSection');
}

// Smallest number of conductor sets that carries a circuit mix as branch pulls
function minSetsFor(circuits, mwbc) {
  const { hotsNeeded, neutralsNeeded } = computeConductorDemand(circuits, mwbc);
  return Math.max(1, Math.ceil(hotsNeeded / 3), neutralsNeeded);
}

function useMinimumSets() {
  const min = minSetsFor(state.circuits, state.mwbc);
  if (min <= 12) setSets(min);
}

// Explorer minimum inputs: whole numbers from 0 to 42; anything else reads as 0
function readMinFilter(id) {
  return parseMinFilter(document.getElementById(id).value);
}

function parseMinFilter(value) {
  const n = parseInt(value, 10);
  return Number.isInteger(n) ? Math.max(0, Math.min(42, n)) : 0;
}

function calculateBreakerSlots(c3p, c1p, c120, mwbc) {
  let slots = (c3p * 3) + (c1p * 2);
  if (c120 > 0) {
    if (mwbc) {
      const full = Math.floor(c120 / 3);
      const rem = c120 % 3;
      slots += (full * 3) + (rem === 2 ? 2 : rem === 1 ? 1 : 0);
    } else {
      slots += c120;
    }
  }
  return slots;
}

function renderPermutations() {
  const availHots = state.sets * 3;
  const availNeutrals = state.sets;
  const min3p = readMinFilter('permFilterMin3P');
  const min1p = readMinFilter('permFilterMin1P');
  const min120 = readMinFilter('permFilterMin120');
  const packedMode = document.getElementById('permPackedMode').value;
  const sortBy = document.getElementById('permSortBy').value;

  const allValid = listValidMixes();
  const panelMode = planningForSubpanel();

  const maxPackedCount = allValid.filter(p => p.isMaxPacked).length;
  document.getElementById('inlinePermCountBadge').textContent = `${maxPackedCount} full mixes ↓`;

  renderPermutationCharts(allValid, { min3p, min1p, min120 });
  renderFrontierChart(allValid, { min3p, min1p, min120 });

  let filtered = allValid.filter(p => {
    if (packedMode === 'max' && !p.isMaxPacked) return false;
    if (p.c3p < min3p) return false;
    if (p.c1p < min1p) return false;
    if (p.c120 < min120) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === 'most3p') return (b.c3p - a.c3p) || (b.c1p - a.c1p) || (b.c120 - a.c120);
    if (sortBy === 'most120') return (b.c120 - a.c120) || (b.c3p - a.c3p) || (b.c1p - a.c1p);
    if (sortBy === 'fewestSlots') return (a.slots - b.slots) || (b.totalCircuits - a.totalCircuits);
    return (b.used - a.used) || (b.totalCircuits - a.totalCircuits);
  });

  document.getElementById('explorerTitle').textContent = `4. Mixes That Fit ${limitName()}`;
  document.getElementById('permSubtitle').textContent = panelMode
    ? `Every mix whose breakers fit ${state.panelSpaces} spaces (${state.panelSpaces / 2} a side). Click one to make it your circuit mix.`
    : `Mixes that fit ${availHots} hots and ${availNeutrals} neutrals • MWBC ${state.mwbc ? 'on' : 'off'}. Click one to make it your circuit mix.`;
  document.getElementById('permColUsed').textContent = panelMode ? 'Spaces Used' : 'Hots / Neutrals Used';
  document.getElementById('permColOther').textContent = panelMode ? 'Sets if Pulled' : 'Breaker Slots';
  document.getElementById('permTotalFoundBadge').textContent =
    `${filtered.length} shown (${maxPackedCount} full / ${allValid.length} total)` +
    (filtered.length > 150 ? ' • table lists first 150' : '');

  const tbody = document.getElementById('permutationsTableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-6 px-4 text-center text-slate-400">No mixes meet these minimums in ${limitName()}. ${panelMode ? 'Choose a larger subpanel' : 'Add conductor sets'} or lower a minimum.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.slice(0, 150).map(p => {
    const isCurrent = p.c3p === state.circuits.c208_3p && p.c1p === state.circuits.c208_1p && p.c120 === state.circuits.c120;
    const mix = { c208_3p: p.c3p, c208_1p: p.c1p, c120: p.c120 };
    const usedCell = panelMode
      ? `${p.slots}/${state.panelSpaces} spaces`
      : `${p.hotsUsed}/${availHots} H • ${p.neutralsUsed}/${availNeutrals} N`;
    const setsNeeded = minSetsFor(mix, state.mwbc);
    const otherCell = panelMode
      ? (setsNeeded > MAX_SETS ? `${setsNeeded} sets (too many)` : `${setsNeeded} set${setsNeeded === 1 ? '' : 's'}`)
      : `${p.slots} slots (${minPanelFor(mix, state.mwbc)}-sp)`;
    return `
      <tr class="${isCurrent ? 'bg-amber-500/15' : 'hover:bg-slate-800/60'} transition">
        <td class="py-2.5 px-3 font-bold text-amber-300">${p.c3p}× 3Ø</td>
        <td class="py-2.5 px-3 font-bold text-purple-300">${p.c1p}× 208V</td>
        <td class="py-2.5 px-3 font-bold text-sky-300">${p.c120}× 120V</td>
        <td class="py-2.5 px-3 text-white font-semibold">
          ${p.totalCircuits}
          ${p.isMaxPacked ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Full</span>' : ''}
        </td>
        <td class="py-2.5 px-3 text-slate-300">${usedCell}</td>
        <td class="py-2.5 px-3 text-slate-300">${otherCell}</td>
        <td class="py-2.5 px-3 text-right">
          <button type="button" onclick="loadPermutation(${p.c3p}, ${p.c1p}, ${p.c120})"
            class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
              isCurrent
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }">
            ${isCurrent ? 'Current mix' : 'Use this mix'}
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function onPermFilterChange() {
  for (const id of ['permFilterMin3P', 'permFilterMin1P', 'permFilterMin120']) {
    document.getElementById(id).value = readMinFilter(id);
  }
  renderPermutations();
  syncUrlFromState();
}

function loadPermutation(c3p, c1p, c120) {
  hideWarning();
  state.circuits = { c208_3p: c3p, c208_1p: c1p, c120: c120 };
  if (state.activeView !== 'circuits') switchView('circuits');
  updateAll();
  scrollToSection('mixSection');
}

// Quick Preset Buttons for Sets (3, 4, 5, 6, 8, 10)
const SET_PRESETS = [3, 4, 5, 6, 8, 10];

function renderSetPresetButtons() {
  const container = document.getElementById('setsPresetGrid');
  container.innerHTML = SET_PRESETS.map(num => {
    const active = effectiveSets() === num;
    return `
      <button type="button" onclick="setSets(${num})"
        class="py-1.5 px-1 rounded-lg border font-mono text-xs transition ${
          active
            ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-sm'
            : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
        }">
        ${num} Sets
      </button>
    `;
  }).join('');
}

function setSets(n) {
  hideWarning();
  state.fitTo = 'sets'; // choosing sets means planning around a branch pull
  state.sets = Math.max(1, Math.min(12, n));
  state.selectedEmtTrade = null;
  renderSetPresetButtons();
  updateAll();
}

function adjustSets(delta) {
  setSets(effectiveSets() + delta);
}

function setAwg(awg) {
  state.awg = awg;
  state.selectedEmtTrade = null;
  updateAll();
}

function toggleMwbc() {
  hideWarning();
  state.mwbc = !state.mwbc;
  updateAll();
}

// Takes the metric code ("21"), not the trade size: trade sizes contain an
// inch mark, which would end the onclick attribute early.
function selectEmtSize(metricCode) {
  const emt = EMT_SIZES.find(e => emtMetricCode(e) === String(metricCode));
  if (!emt) return;
  const hadFocus = document.getElementById('emtTableBody').contains(document.activeElement);
  state.selectedEmtTrade = emt.trade;
  updateAll();
  // The table was redrawn; keep keyboard focus on the chosen size
  if (hadFocus) document.querySelector(`[data-emt="${metricCode}"]`)?.focus();
}

function adjustCircuit(type, delta) {
  const nextVal = Math.max(0, state.circuits[type] + delta);
  if (delta > 0) {
    // Test if adding 1 more of this circuit fits the subpanel or the conductor sets
    const testCircuits = { ...state.circuits, [type]: nextVal };
    if (planningForSubpanel()) {
      if (!fitsSubpanel(testCircuits, state.panelSpaces)) {
        const poles = type === 'c208_3p' ? 3 : type === 'c208_1p' ? 2 : 1;
        const now = calculateBreakerSlots(state.circuits.c208_3p, state.circuits.c208_1p, state.circuits.c120, state.mwbc);
        showTemporaryWarning(
          `Cannot add another ${CIRCUIT_TYPES[type].short} circuit`,
          `It needs ${poles} ${poles === 1 ? 'space' : 'adjacent spaces on one side'}, and ${now} of the ${state.panelSpaces} spaces are used. Choose a larger subpanel or remove a circuit.`
        );
        return;
      }
      hideWarning();
      state.circuits[type] = nextVal;
      updateAll();
      return;
    }
    const req = computeConductorDemand(testCircuits, state.mwbc);
    const availHots = state.sets * 3;
    const availNeutrals = state.sets;
    if (req.hotsNeeded > availHots || req.neutralsNeeded > availNeutrals) {
      showTemporaryWarning(
        `Cannot add another ${type === 'c208_3p' ? '208V 3Ø' : type === 'c208_1p' ? '208V 1Ø' : '120V'} circuit`,
        `Adding it requires ${req.hotsNeeded} hots & ${req.neutralsNeeded} neutrals, but ${state.sets} set(s) only provide ${availHots} hots & ${availNeutrals} neutrals. Add a conductor set, turn on MWBC, or fit the circuits to a subpanel size instead.`
      );
      return;
    }
  }
  hideWarning();
  state.circuits[type] = nextVal;
  updateAll();
}

function applyPreset(name) {
  hideWarning();
  if (name === 'clear') {
    state.circuits = { c208_3p: 0, c208_1p: 0, c120: 0 };
  } else if (name === 'woodshop') {
    if (!planningForSubpanel() && state.sets < 3) state.sets = 3;
    state.mwbc = true;
    state.circuits = { c208_3p: 1, c208_1p: 1, c120: 4 };
  } else if (name === 'heavy3p') {
    if (!planningForSubpanel() && state.sets < 4) state.sets = 4;
    state.mwbc = true;
    state.circuits = { c208_3p: 2, c208_1p: 1, c120: 4 };
  } else if (name === 'max120') {
    state.mwbc = true;
    state.circuits = { c208_3p: 0, c208_1p: 0, c120: planningForSubpanel() ? state.panelSpaces : state.sets * 3 };
  }
  state.selectedEmtTrade = null;
  renderSetPresetButtons();
  updateAll();
}

function showTemporaryWarning(title, detail) {
  const box = document.getElementById('capacityWarningBanner');
  document.getElementById('capacityWarningTitle').textContent = title;
  document.getElementById('capacityWarningDetail').textContent = detail;
  box.classList.remove('hidden');
}

function hideWarning() {
  document.getElementById('capacityWarningBanner').classList.add('hidden');
}

function computeConductorDemand(circuits, mwbc) {
  const hotsNeeded = (circuits.c208_3p * 3) + (circuits.c208_1p * 2) + (circuits.c120 * 1);
  const neutralsNeeded = mwbc ? Math.ceil(circuits.c120 / 3) : circuits.c120;
  return { hotsNeeded, neutralsNeeded };
}

// CEC Table 5C Ampacity Correction Factors for >3 Current-Carrying Conductors in a Raceway
function getCecDeratingFactor(cccCount) {
  if (cccCount <= 3) return { pct: 100, label: '1–3 CCCs = 100% (No derating)' };
  if (cccCount <= 6) return { pct: 80,  label: '4–6 CCCs in raceway = 80% of 90°C rating' };
  if (cccCount <= 24) return { pct: 70, label: '7–24 CCCs in raceway = 70% of 90°C rating' };
  if (cccCount <= 42) return { pct: 60, label: '25–42 CCCs in raceway = 60% of 90°C rating' };
  return { pct: 50, label: '43+ CCCs in raceway = 50% of 90°C rating' };
}

function updateAll() {
  normalizePanels();
  const panelMode = planningForSubpanel();
  const totalSets = effectiveSets();
  const availHots = totalSets * 3;
  const availNeutrals = totalSets;
  const totalWiresInPipe = availHots + availNeutrals + 1; // +1 shared green bonding conductor
  const spec = WIRE_SPECS[state.awg];

  // Update left control states
  document.getElementById('setsCountDisplay').textContent = `${totalSets} Set${totalSets === 1 ? '' : 's'}`;
  document.getElementById('totalWiresBadge').textContent = `${totalWiresInPipe} Wires Total`;
  renderSetPresetButtons();

  const btn12 = document.getElementById('btnAwg12');
  const btn10 = document.getElementById('btnAwg10');
  btn12.className = `p-3 rounded-xl border text-left transition ${
    state.awg === 12
      ? 'bg-amber-500/15 border-amber-400 text-white'
      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
  }`;
  btn10.className = `p-3 rounded-xl border text-left transition ${
    state.awg === 10
      ? 'bg-amber-500/15 border-amber-400 text-white'
      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
  }`;

  btn12.setAttribute('aria-pressed', state.awg === 12 ? 'true' : 'false');
  btn10.setAttribute('aria-pressed', state.awg === 10 ? 'true' : 'false');

  renderLimitControls();
  const setsAutoNote = document.getElementById('setsAutoNote');
  setsAutoNote.classList.toggle('hidden', !panelMode);
  const setsNeeded = minSetsFor(state.circuits, state.mwbc);
  setsAutoNote.textContent = setsNeeded > MAX_SETS
    ? `Your mix would need ${setsNeeded} sets as branch pulls. The figures here show ${MAX_SETS}, the most this planner puts in one pull, so not every circuit is carried.`
    : 'You are planning for a subpanel, so this follows your mix with the fewest sets that carry it. Changing it switches step 1 back to conductor sets.';

  const mwbcBtn = document.getElementById('mwbcToggleBtn');
  mwbcBtn.setAttribute('aria-pressed', state.mwbc ? 'true' : 'false');
  mwbcBtn.textContent = state.mwbc ? 'MWBC: ON' : 'MWBC: OFF';
  mwbcBtn.className = state.mwbc
    ? 'px-3.5 py-2 rounded-xl font-mono text-xs font-bold border transition shrink-0 bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
    : 'px-3.5 py-2 rounded-xl font-mono text-xs font-bold border transition shrink-0 bg-slate-800 text-slate-300 border-slate-700';

  document.getElementById('mwbcDescription').textContent = state.mwbc
    ? 'Enabled: 3× 120V circuits (A+B+C) share 1 Neutral via 3-pole common-trip breaker'
    : 'Disabled: Each 120V circuit requires its own dedicated Hot + dedicated Neutral';
  document.getElementById('c120Sublabel').textContent = state.mwbc
    ? 'Bench outlets, miter saw, lights • 1 Hot + 1/3 Shared Neutral (MWBC)'
    : 'Bench outlets, miter saw, lights • 1 Hot + 1 Dedicated Neutral';

  // Circuit counts
  document.getElementById('count_c208_3p').textContent = state.circuits.c208_3p;
  document.getElementById('count_c208_1p').textContent = state.circuits.c208_1p;
  document.getElementById('count_c120').textContent = state.circuits.c120;

  const totalCircuits = state.circuits.c208_3p + state.circuits.c208_1p + state.circuits.c120;
  document.getElementById('activeCircuitsBadge').textContent = `${totalCircuits} Circuit${totalCircuits === 1 ? '' : 's'}`;
  document.getElementById('max120CapacityLabel').textContent = panelMode ? 'Most 120V circuits in this subpanel:' : 'Max 120V-only capacity with current pull:';
  document.getElementById('max120CapacityNote').textContent = panelMode
    ? `${state.panelSpaces} circuits`
    : `${totalSets * 3} circuits (MWBC) / ${totalSets} circuits (Dedicated)`;

  // Check if reducing sets left current circuits over-capacity
  const demand = computeConductorDemand(state.circuits, state.mwbc);
  const isOverCapacity = demand.hotsNeeded > availHots || demand.neutralsNeeded > availNeutrals;
  if (panelMode) {
    if (!fitsSubpanel(state.circuits, state.panelSpaces)) {
      const min = minSubpanelFor(state.circuits);
      showTemporaryWarning(
        `Circuit mix doesn't fit ${aSpace(state.panelSpaces)} subpanel`,
        min ? `It needs at least ${aSpace(min)} panel. Choose a larger size or remove circuits.`
          : `It needs more than ${SUBPANEL_SPACES[SUBPANEL_SPACES.length - 1]} spaces. Remove circuits, or split them between two panels.`
      );
    }
  } else if (isOverCapacity) {
    showTemporaryWarning(
      'Current Circuit Mix Exceeds Available Conductors',
      `Your active circuits require ${demand.hotsNeeded} hots & ${demand.neutralsNeeded} neutrals, but ${totalSets} set(s) only provide ${availHots} hots & ${availNeutrals} neutrals.`
    );
  }

  // 1. Allocate Conductors Across Sets (Set 1 .. Set N)
  const setsData = Array.from({ length: totalSets }, (_, idx) => ({
    setNum: idx + 1,
    A: null,
    B: null,
    C: null,
    N: null
  }));

  // Allocate 208V 3-Phase circuits (uses A, B, C of a set)
  let unallocated3P = 0;
  for (let i = 0; i < state.circuits.c208_3p; i++) {
    const targetSet = setsData.find(s => !s.A && !s.B && !s.C);
    const label = `208V 3Ø #${i + 1}`;
    if (targetSet) {
      const loads = loadNamesFor('c208_3p', i + 1);
      targetSet.A = { label, loads, badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
      targetSet.B = { label, loads, badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
      targetSet.C = { label, loads, badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
    } else {
      unallocated3P++;
    }
  }

  // Allocate 208V 1-Phase circuits (uses 2 phases across the least-loaded phases to keep 3Ø balance)
  for (let i = 0; i < state.circuits.c208_1p; i++) {
    const label = `208V 1Ø #${i + 1}`;
    // Count free slots per phase across all sets
    const phaseFreeCounts = ['A', 'B', 'C'].map(p => ({
      phase: p,
      free: setsData.filter(s => !s[p]).length
    })).sort((x, y) => y.free - x.free);

    if (phaseFreeCounts[0].free > 0 && phaseFreeCounts[1].free > 0) {
      const p1 = phaseFreeCounts[0].phase;
      const p2 = phaseFreeCounts[1].phase;
      const s1 = setsData.find(s => !s[p1]);
      const s2 = setsData.find(s => !s[p2]);
      const loads = loadNamesFor('c208_1p', i + 1);
      s1[p1] = { label, loads, badge: 'bg-purple-500/20 text-purple-300 border-purple-500/40' };
      s2[p2] = { label, loads, badge: 'bg-purple-500/20 text-purple-300 border-purple-500/40' };
    }
  }

  // Allocate 120V circuits + Neutrals
  if (state.mwbc) {
    // Group 120V circuits into bundles of up to 3 (A, B, C) sharing 1 Neutral
    let cIdx = 0;
    let groupNum = 1;
    while (cIdx < state.circuits.c120) {
      const groupSize = Math.min(3, state.circuits.c120 - cIdx);
      // Find a set with a free neutral and available phase slots
      let neutralSet = setsData.find(s => !s.N && (!s.A || !s.B || !s.C)) || setsData.find(s => !s.N);
      const assignedIds = [];
      for (let k = 0; k < groupSize; k++) {
        const cNum = cIdx + k + 1;
        const label = `120V #${cNum} (MWBC G${groupNum})`;
        // Prefer phases inside neutralSet first, otherwise any free phase balanced across A/B/C
        const preferredOrder = ['A', 'B', 'C'].sort((p1, p2) => {
          const inSet1 = neutralSet && !neutralSet[p1] ? 0 : 1;
          const inSet2 = neutralSet && !neutralSet[p2] ? 0 : 1;
          if (inSet1 !== inSet2) return inSet1 - inSet2;
          return setsData.filter(s => !s[p2]).length - setsData.filter(s => !s[p1]).length;
        });
        let placed = false;
        for (const p of preferredOrder) {
          const target = (neutralSet && !neutralSet[p]) ? neutralSet : setsData.find(s => !s[p]);
          if (target) {
            target[p] = { label, loads: loadNamesFor('c120', cNum), badge: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
            assignedIds.push(`#${cNum}`);
            placed = true;
            break;
          }
        }
        if (!placed) assignedIds.push(`#${cNum}`);
      }
      if (neutralSet) {
        neutralSet.N = {
          label: `Shared N (${assignedIds.join(', ')})`,
          badge: 'bg-slate-200/15 text-slate-100 border-slate-400/40'
        };
      }
      cIdx += groupSize;
      groupNum++;
    }
  } else {
    // Dedicated Neutral per 120V circuit
    for (let i = 0; i < state.circuits.c120; i++) {
      const cNum = i + 1;
      // Pick phase with most free slots
      const bestPhase = ['A', 'B', 'C']
        .map(p => ({ p, free: setsData.filter(s => !s[p]).length }))
        .sort((a, b) => b.free - a.free)[0].p;
      const hotSet = setsData.find(s => !s[bestPhase]);
      const neutralSet = (hotSet && !hotSet.N) ? hotSet : setsData.find(s => !s.N);
      if (hotSet) {
        hotSet[bestPhase] = {
          label: `120V #${cNum} (Dedicated)`,
          loads: loadNamesFor('c120', cNum),
          badge: 'bg-sky-500/20 text-sky-300 border-sky-500/40'
        };
      }
      if (neutralSet) {
        neutralSet.N = {
          label: `Dedicated N (120V #${cNum})`,
          badge: 'bg-slate-200/15 text-slate-100 border-slate-400/40'
        };
      }
    }
  }

  // Render Section 4: Conductor Bundle & Phase Allocation Map
  document.getElementById('sharedBondBadge').textContent =
    `+ 1× #${spec.bondAwg} AWG Green Bonding Conductor (CEC Table 16)`;
  document.getElementById('conductorSetsGrid').innerHTML = setsData.map(s => {
    const renderWireRow = (phaseLabel, colorDot, assignment) => `
      <div class="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80 text-xs">
        <div class="flex items-center gap-2 shrink-0">
          <span class="w-2.5 h-2.5 rounded-full ${colorDot}"></span>
          <span class="font-mono font-semibold text-slate-300">${phaseLabel}</span>
        </div>
        ${
          assignment
            ? `<span class="text-[11px] font-mono px-2 py-0.5 rounded border truncate ${assignment.badge}" title="${escapeHtml(assignment.label + (assignment.loads && assignment.loads.length ? ': ' + assignment.loads.join(', ') : ''))}">${assignment.label}${assignment.loads && assignment.loads.length ? ' •' : ''}</span>`
            : `<span class="text-[11px] font-mono text-slate-500 italic">Spare</span>`
        }
      </div>
    `;
    return `
      <div class="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
        <div class="flex items-center justify-between pb-1 border-b border-slate-800/80">
          <span class="text-xs font-bold font-mono text-amber-300">Set ${s.setNum}</span>
          <span class="text-[10px] font-mono text-slate-400">3 Hots + 1 Neutral</span>
        </div>
        ${renderWireRow('Phase A (Red)',   'bg-rose-500', s.A)}
        ${renderWireRow('Phase B (Black)', 'bg-slate-600 border border-slate-400', s.B)}
        ${renderWireRow('Phase C (Blue)',  'bg-sky-500', s.C)}
        ${renderWireRow('Neutral (White)', 'bg-slate-100', s.N)}
      </div>
    `;
  }).join('');

  // 2. EMT Conduit Sizing & Fill Calculations (CEC Table 8 / 9G)
  const hotsAndNeutralsCount = availHots + availNeutrals;
  const totalWireAreaMm2 = (hotsAndNeutralsCount * spec.areaMm2) + spec.bondAreaMm2;
  const minPassingEmt = EMT_SIZES.find(e => totalWireAreaMm2 <= e.maxFill40Mm2) || EMT_SIZES[EMT_SIZES.length - 1];
  const previewEmt = EMT_SIZES.find(e => e.trade === state.selectedEmtTrade) || minPassingEmt;

  const minFillPct = (totalWireAreaMm2 / minPassingEmt.totalAreaMm2) * 100;
  const previewFillPct = (totalWireAreaMm2 / previewEmt.totalAreaMm2) * 100;

  // Update KPI 3: Recommended EMT
  document.getElementById('kpiEmtSize').textContent = `${minPassingEmt.trade} (${minPassingEmt.metric})`;
  document.getElementById('kpiEmtFill').textContent = `${minFillPct.toFixed(1)}% Fill`;
  const emtBarPct = Math.min(100, (minFillPct / 40) * 100);
  const kpiEmtBar = document.getElementById('kpiEmtBar');
  kpiEmtBar.style.width = `${emtBarPct}%`;
  kpiEmtBar.className = `h-full rounded-full transition-all duration-300 ${minFillPct <= 40 ? 'bg-emerald-400' : 'bg-rose-500'}`;
  document.getElementById('kpiEmtAreaNote').textContent =
    `${totalWireAreaMm2.toFixed(1)} mm² wire area / ${minPassingEmt.maxFill40Mm2.toFixed(1)} mm² max (${minPassingEmt.totalAreaMm2} mm² ID)`;

  // Render EMT Table
  document.getElementById('selectedPipeBadge').textContent = `Previewing: ${previewEmt.trade} (${previewEmt.metric}) EMT`;
  document.getElementById('emtTableBody').innerHTML = EMT_SIZES.map(e => {
    const fillPct = (totalWireAreaMm2 / e.totalAreaMm2) * 100;
    const passes = totalWireAreaMm2 <= e.maxFill40Mm2;
    const isMinRec = e.trade === minPassingEmt.trade;
    const isPreviewing = e.trade === previewEmt.trade;
    return `
      <tr onclick="selectEmtSize('${emtMetricCode(e)}')"
        class="cursor-pointer transition ${
          isPreviewing ? 'bg-amber-500/15' : 'hover:bg-slate-800/60'
        }">
        <td class="py-2 px-2 font-bold text-slate-200">
          <button type="button" data-emt="${emtMetricCode(e)}" aria-pressed="${isPreviewing}" class="font-bold text-left">${e.trade} <span class="text-slate-400 font-normal">(${e.metric})</span></button>
          ${isMinRec ? '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">MIN</span>' : ''}
        </td>
        <td class="py-2 px-2 text-slate-300">${e.totalAreaMm2} mm²</td>
        <td class="py-2 px-2 text-slate-400">${e.maxFill40Mm2.toFixed(1)} mm²</td>
        <td class="py-2 px-2 font-semibold ${passes ? 'text-emerald-300' : 'text-rose-400'}">${fillPct.toFixed(1)}%</td>
        <td class="py-2 px-2 text-right">
          <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${
            passes
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
          }">
            ${passes ? 'PASS' : 'OVER LIMIT'}
          </span>
        </td>
      </tr>
    `;
  }).join('');

  // Render SVG Cross-Section of Wires Inside EMT Pipe
  renderConduitSvg(previewEmt, totalSets, spec, previewFillPct);

  // 3. CEC Table 5C Derating (All 3Ø hots are current-carrying; neutrals in balanced 3Ø MWBC or general bundle count toward CCCs conservatively)
  // Under CEC Rule 4-004(1)(c), neutral of a 3-phase 4-wire system supplying mostly non-linear/single-phase loads or general conservative bundle count:
  // Count all hots (3 * sets) as CCCs; note neutral status clearly.
  const cccCount = availHots;
  const derateInfo = getCecDeratingFactor(cccCount);
  const effectiveAmps = Math.floor(spec.baseAmps90C * (derateInfo.pct / 100));

  document.getElementById('kpiCccCount').textContent = `${cccCount} CCCs (${availHots} Hots)`;
  document.getElementById('kpiDeratePct').textContent = `${derateInfo.pct}%`;
  document.getElementById('kpiEffectiveAmps').textContent = `${effectiveAmps}A Effective`;
  document.getElementById('kpiDerateBar').style.width = `${derateInfo.pct}%`;
  document.getElementById('kpiDerateNote').textContent = `${derateInfo.label} • #${spec.awg} T90 = ${spec.baseAmps90C}A @ 90°C`;

  // Update KPI 2: Conductors Used vs Available
  document.getElementById('kpiBondTag').textContent = `+1 #${spec.bondAwg} Bond`;
  document.getElementById('kpiHotsRatio').textContent = `${demand.hotsNeeded} / ${availHots}`;
  document.getElementById('kpiNeutralsRatio').textContent = `${demand.neutralsNeeded} / ${availNeutrals}`;
  const hotsPct = Math.min(100, Math.round((demand.hotsNeeded / availHots) * 100));
  const neutralsPct = Math.min(100, Math.round((demand.neutralsNeeded / availNeutrals) * 100));
  const hotsBar = document.getElementById('kpiHotsBar');
  const neutralsBar = document.getElementById('kpiNeutralsBar');
  hotsBar.style.width = `${hotsPct}%`;
  neutralsBar.style.width = `${neutralsPct}%`;
  hotsBar.className = `h-full rounded-full transition-all duration-300 ${demand.hotsNeeded > availHots ? 'bg-rose-500' : 'bg-amber-400'}`;
  neutralsBar.className = `h-full rounded-full transition-all duration-300 ${demand.neutralsNeeded > availNeutrals ? 'bg-rose-500' : 'bg-sky-400'}`;

  const spareHots = Math.max(0, availHots - demand.hotsNeeded);
  const spareNeutrals = Math.max(0, availNeutrals - demand.neutralsNeeded);
  document.getElementById('kpiSpareWiresNote').textContent =
    `${spareHots} spare hot${spareHots === 1 ? '' : 's'}, ${spareNeutrals} spare neutral${spareNeutrals === 1 ? '' : 's'}`;

  // 4. Subpanel Breaker Slots & 3-Phase Panelboard Schedule
  // Loads on a multi-wire breaker, labelled by circuit: "#4 Lights • #5 Bench"
  function groupLoads(start, size) {
    const parts = [];
    for (let n = start; n < start + size; n++) {
      const names = loadNamesFor('c120', n);
      if (names.length) parts.push(`#${n} ${names.join(', ')}`);
    }
    return parts.join(' • ');
  }

  // Breaker rating for circuits n..n+size-1 of a type, from the loads on them.
  // Differing sizes are all shown, since one breaker has one rating.
  function ratingFor(type, start, size = 1) {
    const sizes = new Set();
    for (let n = start; n < start + size; n++) breakerSizesFor(type, n).forEach(a => sizes.add(a));
    return [...sizes].sort((a, b) => a - b).join('/');
  }

  // splitGroups: how many multi-wire groups (from the last) go on single-pole
  // breakers with their own neutrals, to use up scattered single spaces
  function buildBreakers(splitGroups) {
    const list = [];
    for (let i = 1; i <= state.circuits.c208_3p; i++) {
      list.push({
        poles: 3, kind: '3-Pole (3Ø)', title: `208V 3Ø #${i}`,
        loads: loadNamesFor('c208_3p', i).join(', '), rating: ratingFor('c208_3p', i), subtitle: '3-Pole Breaker (A-B-C)',
        style: 'bg-amber-500/15 border-amber-500/50 text-amber-200'
      });
    }
    for (let i = 1; i <= state.circuits.c208_1p; i++) {
      list.push({
        poles: 2, kind: '2-Pole (208V)', title: `208V 1Ø #${i}`,
        loads: loadNamesFor('c208_1p', i).join(', '), rating: ratingFor('c208_1p', i), subtitle: '2-Pole Breaker',
        style: 'bg-purple-500/15 border-purple-500/50 text-purple-200'
      });
    }
    const c120 = state.circuits.c120;
    const style = 'bg-sky-500/15 border-sky-500/50 text-sky-200';
    const single = (n, subtitle) => list.push({
      poles: 1, kind: '1-Pole (120V)', title: `120V #${n}`,
      loads: loadNamesFor('c120', n).join(', '), rating: ratingFor('c120', n), subtitle, style
    });
    if (!state.mwbc) {
      for (let n = 1; n <= c120; n++) single(n, '1-Pole Dedicated N');
      return list;
    }
    const groups = [];
    for (let n = 1; n <= c120; n += 3) groups.push([n, Math.min(3, c120 - n + 1)]);
    const keep = groups.filter(g => g[1] > 1).length - splitGroups;
    groups.forEach(([start, size], g) => {
      if (size === 1) return single(start, '1-Pole Breaker');
      if (g >= keep) {
        for (let n = start; n < start + size; n++) single(n, '1-Pole, own neutral');
        return;
      }
      list.push({
        poles: size, kind: `${size}-Pole MWBC`, title: `120V MWBC #${start}–${start + size - 1}`,
        loads: groupLoads(start, size), rating: ratingFor('c120', start, size),
        subtitle: size === 3 ? '3-Pole Common-Trip (A+B+C)' : '2-Pole Common-Trip', style
      });
    });
    return list;
  }

  // Smallest panel for the mix, and the size actually drawn in the schedule
  const recPanelSpaces = minPanelFor(state.circuits, state.mwbc);
  const shownSpaces = panelMode ? state.panelSpaces : recPanelSpaces;
  let breakers = buildBreakers(0);
  let layout = layoutBreakers(breakers, shownSpaces);
  if (!layout && panelMode && state.mwbc) {
    const groupCount = breakers.filter(b => b.kind.includes('MWBC')).length;
    for (let split = 1; split <= groupCount && !layout; split++) {
      breakers = buildBreakers(split);
      layout = layoutBreakers(breakers, shownSpaces);
    }
  }
  const panelFits = layout !== null;
  if (!panelFits) breakers = buildBreakers(0);
  const totalSlotsUsed = breakers.reduce((sum, b) => sum + b.poles, 0);
  const pillSummary = [...new Set(breakers.map(b => b.kind))]
    .map(kind => `${breakers.filter(b => b.kind === kind).length}× ${kind}`);
  const sparePanelSlots = Math.max(0, shownSpaces - totalSlotsUsed);
  const spareMinSlots = Math.max(0, recPanelSpaces - totalSlotsUsed);

  // Update KPI 1: Circuits & Breaker Slots
  document.getElementById('kpiPanelBadge').textContent = `${recPanelSpaces}-Space 3Ø`;
  document.getElementById('kpiTotalCircuits').textContent = `${totalCircuits} Circuit${totalCircuits === 1 ? '' : 's'}`;
  document.getElementById('kpiTotalSlots').textContent = `${totalSlotsUsed} Slot${totalSlotsUsed === 1 ? '' : 's'}`;
  document.getElementById('kpiSlotsBar').style.width = `${Math.min(100, Math.round((totalSlotsUsed / recPanelSpaces) * 100))}%`;
  document.getElementById('kpiPanelSubnote').textContent =
    `Min ${recPanelSpaces}-space 120/208V 3Ø panel (${spareMinSlots} spare slots)`;

  // Breaker summary pills
  const pillsContainer = document.getElementById('breakerSummaryPills');
  pillsContainer.innerHTML = pillSummary.length > 0
    ? pillSummary.map(p => `<span class="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-slate-200">${p}</span>`).join('') +
      `<span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">+${sparePanelSlots} Spare</span>`
    : `<span class="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-500">0 Breaker Slots Used</span>`;

  // Build 2-Column Odd/Even 3-Phase Panelboard Diagram
  const rowsPerCol = shownSpaces / 2;
  const leftBus = Array.from({ length: rowsPerCol }, (_, r) => ({
    slot: r * 2 + 1,
    phase: PHASES[r % 3],
    breaker: null,
    span: 0,
    skip: false
  }));
  const rightBus = Array.from({ length: rowsPerCol }, (_, r) => ({
    slot: r * 2 + 2,
    phase: PHASES[r % 3],
    breaker: null,
    span: 0,
    skip: false
  }));

  const fillBus = (bus, list) => {
    let r = 0;
    for (const brk of list) {
      bus[r].breaker = brk;
      bus[r].span = brk.poles;
      for (let k = 1; k < brk.poles; k++) bus[r + k].skip = true;
      r += brk.poles;
    }
  };
  if (panelFits) {
    fillBus(leftBus, layout.left);
    fillBus(rightBus, layout.right);
  }

  document.getElementById('panelDiagramTitle').textContent = `120/208V 3Ø 4-Wire ${panelMode ? 'Subpanel' : 'Panelboard'} (${shownSpaces} Spaces)`;
  document.getElementById('panelDiagramStats').textContent = `${totalSlotsUsed} Used Slots • ${sparePanelSlots} Spare Slots`;

  function renderBusColumn(bus, heading) {
    let html = `<div class="space-y-1.5"><div class="text-[10px] font-mono uppercase tracking-wider text-slate-500 px-1">${heading}</div>`;
    for (let r = 0; r < bus.length; r++) {
      const item = bus[r];
      if (item.skip) continue;
      if (item.breaker) {
        const slotSpanLabel = item.span > 1
          ? `#${item.slot}–${bus[r + item.span - 1].slot}`
          : `#${item.slot}`;
        const phaseDots = Array.from({ length: item.span }, (_, k) => {
          const ph = bus[r + k].phase;
          return `<span class="w-2 h-2 rounded-full ${ph.dot}" title="${ph.name} (${ph.color})"></span>`;
        }).join('');
        html += `
          <div class="px-3 py-2 rounded-lg border ${item.breaker.style} flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-950/75 text-slate-200 shrink-0">${slotSpanLabel}</span>
              <div class="flex flex-col gap-0.5 shrink-0">${phaseDots}</div>
              <div class="min-w-0">
                <div class="text-xs font-semibold truncate">${item.breaker.title}</div>
                <div class="text-[10px] opacity-80 truncate">${item.breaker.subtitle}</div>
                ${item.breaker.loads ? `<div class="text-[11px] font-semibold text-slate-100 truncate" title="${escapeHtml(item.breaker.loads)}">${escapeHtml(item.breaker.loads)}</div>` : ''}
              </div>
            </div>
            <span class="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-950/60 shrink-0 text-center"${item.breaker.rating.includes('/') ? ' title="These loads list different breaker sizes, but a breaker has one rating"' : ''}>${item.breaker.rating ? `${item.breaker.rating}A<br>` : ''}${item.span}P</span>
          </div>
        `;
      } else {
        html += `
          <div class="px-3 py-1.5 rounded-lg border border-dashed border-slate-800 bg-slate-900/40 flex items-center justify-between text-xs text-slate-500">
            <div class="flex items-center gap-2">
              <span class="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-500">#${item.slot}</span>
              <span class="w-2 h-2 rounded-full ${item.phase.dot} opacity-65"></span>
              <span class="font-mono text-[11px]">${item.phase.name} (${item.phase.color})</span>
            </div>
            <span class="font-mono text-[10px] italic">Spare Slot</span>
          </div>
        `;
      }
    }
    html += `</div>`;
    return html;
  }

  document.getElementById('panelboardColumns').innerHTML = !panelFits
    ? `<p class="md:col-span-2 py-6 px-4 text-center text-xs text-rose-300">This mix needs ${totalSlotsUsed} spaces and doesn't fit ${shownSpaces}. Choose a larger subpanel or remove circuits.</p>`
    : renderBusColumn(leftBus, 'Odd Spaces (Left Bus)') +
    renderBusColumn(rightBus, 'Even Spaces (Right Bus)');

  // 5. Subpanel Breakpoint Advisory & Comparison Table
  // Option B uses the feeder chosen under Option B in step 2
  const feeder = sizeFeeder(state.feeder);
  const feederDesc = feeder.error
    ? `${state.feeder.amps} A feeder (see Option B below)`
    : `${state.feeder.amps} A feeder: 4× ${awgLabel(feeder.phase.size)} + ${awgLabel(feeder.bond.size)} bond`;
  const feederEmt = feeder.error || !feeder.fit
    ? 'See Option B below'
    : `${feeder.fit.emt.trade} (${feeder.fit.emt.metric}) EMT (${feederDesc})`;
  // Branch-circuit voltage drop over the same run, at 80% of the usual breaker
  // for this wire size (CEC 8-102: 3% branch, 5% total)
  const wire = CONDUCTORS.find(c => c.size === String(spec.awg));
  const branchAmps = Math.round(parseInt(spec.typicalBreaker, 10) * 0.8);
  const ohms = wire.ohmPerKm * state.feeder.lengthM / 1000;
  const vd120 = 2 * branchAmps * ohms / 120 * 100;
  const vd208 = 2 * branchAmps * ohms / 208 * 100;
  const vd3p = Math.sqrt(3) * branchAmps * ohms / 208 * 100;
  const vdCell = (pct, label) =>
    `<span class="${pct > 3 ? 'text-amber-300 font-semibold' : ''}">${label} ${pct.toFixed(1)}%</span>`;
  // One rule drives the advisory, the verdict pill and the step-2 tab badge
  const reasons = [];
  const worstVd = [
    [state.circuits.c120 > 0, vd120, '120V'],
    [state.circuits.c208_1p > 0, vd208, '208V 1Ø'],
    [state.circuits.c208_3p > 0, vd3p, '3Ø']
  ].filter(([present, pct]) => present && pct > 3).sort((a, b) => b[1] - a[1])[0];
  if (worstVd) reasons.push(`#${spec.awg} ${worstVd[2]} circuits drop ${worstVd[1].toFixed(1)}% over ${state.feeder.lengthM} m`);
  if (setsNeeded > MAX_SETS) reasons.push(`this mix needs ${setsNeeded} conductor sets, more than one pull carries`);
  else if (totalSets >= 5) reasons.push(`${totalSets} sets means ${totalWiresInPipe} conductors in one EMT`);
  if (totalSlotsUsed >= 12) reasons.push(`${totalSlotsUsed} breaker spaces needed in the main panel`);
  const subpanelBetter = reasons.length > 0;
  const advisoryBox = document.getElementById('subpanelAdvisoryBox');
  if (subpanelBetter) {
    advisoryBox.classList.remove('hidden');
    document.getElementById('subpanelAdvisoryTitle').textContent =
      `A subpanel is worth considering: ${reasons.join('; ')}`;
    document.getElementById('subpanelAdvisoryText').textContent =
      `Pulling ${totalSets} branch set${totalSets === 1 ? '' : 's'} needs ${totalWiresInPipe} conductors in ${minPassingEmt.trade} (${minPassingEmt.metric}) EMT and ${totalSlotsUsed} breaker spaces back in the main panel. A single 5-wire 3-phase feeder (3 hots + neutral + bond; ${feederEmt}) uses 3 spaces in the main panel and puts ${aSpace(shownSpaces)} 3Ø subpanel in the workshop.` +
      (worstVd ? ` To keep branch pulls instead, larger wire brings the voltage drop down.` : '');
  } else {
    advisoryBox.classList.add('hidden');
  }

  lastVerdictSubpanel = subpanelBetter;
  styleVerdictBadge();
  const runInput = document.getElementById('runLength');
  if (document.activeElement !== runInput) runInput.value = state.feeder.lengthM;

  const feederVd = feeder.error ? null : feeder.vdPct;

  document.getElementById('compSetsLabel').textContent = `${totalSets} Set${totalSets === 1 ? '' : 's'}`;
  const verdictEl = document.getElementById('architectureVerdict');
  verdictEl.textContent = subpanelBetter ? 'Subpanel recommended' : 'Branch pulls practical';
  verdictEl.className = subpanelBetter
    ? 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold'
    : 'text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';

  document.getElementById('comparisonTableBody').innerHTML = `
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-300">Conductors in Pipe</td>
      <td class="py-2.5 px-3 font-mono text-slate-200">${totalWiresInPipe} wires (${availHots}H + ${availNeutrals}N + 1G)${setsNeeded > totalSets ? `<div class="text-[11px] text-rose-300 font-sans mt-0.5">Not enough: this mix needs ${setsNeeded} sets, so the Option A figures cover only part of it</div>` : ''}</td>
      <td class="py-2.5 px-3 font-mono text-amber-300">5 wires (3H + 1N + 1G)</td>
    </tr>
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-300">EMT Conduit Size</td>
      <td class="py-2.5 px-3 font-mono text-slate-200">${minPassingEmt.trade} (${minPassingEmt.metric}) EMT (#${spec.awg} AWG)</td>
      <td class="py-2.5 px-3 font-mono text-amber-300">${escapeHtml(feederEmt)}</td>
    </tr>
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-300">Main Panel Spaces Used</td>
      <td class="py-2.5 px-3 font-mono text-slate-200">${totalSlotsUsed} spaces in main electrical room</td>
      <td class="py-2.5 px-3 font-mono text-amber-300">3 spaces (1× 3-Pole Feeder Breaker)</td>
    </tr>
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-300">CEC Table 5C Derating</td>
      <td class="py-2.5 px-3 font-mono text-slate-200">${derateInfo.pct}% (${cccCount} CCCs in raceway)</td>
      <td class="py-2.5 px-3 font-mono text-amber-300">${state.feeder.neutralCcc ? '80% (4 CCCs: neutral counted)' : '100% (Only 3 CCCs in feeder pipe)'}</td>
    </tr>
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-300">Voltage Drop over ${state.feeder.lengthM} m</td>
      <td class="py-2.5 px-3 font-mono text-slate-200">${vdCell(vd120, '120V')} • ${vdCell(vd208, '208V 1Ø')} • ${vdCell(vd3p, '3Ø')}
        <div class="text-[11px] text-slate-400 font-sans mt-0.5">#${spec.awg} at ${branchAmps} A (80% of ${spec.typicalBreaker}); over 3% needs bigger wire</div></td>
      <td class="py-2.5 px-3 font-mono text-amber-300">${feederVd === null ? 'See Option B below' : `Feeder ${feederVd.toFixed(1)}%`}
        <div class="text-[11px] text-slate-400 font-sans mt-0.5">Short branch runs inside the workshop add little</div></td>
    </tr>
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-300">Future Expansion</td>
      <td class="py-2.5 px-3 text-slate-400">Limited to ${spareHots} spare hot(s) in pipe</td>
      <td class="py-2.5 px-3 text-slate-200">${panelFits ? `${sparePanelSlots} open spaces in ${aSpace(shownSpaces)} subpanel` : `Mix doesn't fit ${aSpace(shownSpaces)} subpanel`}</td>
    </tr>
  `;

  // Update Circuit Permutations Explorer
  renderPermutations();

  renderInventory();
  renderSizing();

  // Keep the address bar in step with the configuration so it can be shared
  syncUrlFromState();
}

// SVG Conduit Cross-Section Packing Visualizer
function renderConduitSvg(emt, totalSets, spec, fillPct) {
  const svg = document.getElementById('conduitSvg');
  const cx = 120;
  const cy = 120;
  const outerR = 104;
  const innerR = 92;

  // Build list of wires to pack
  const wires = [];
  for (let s = 0; s < totalSets; s++) {
    wires.push({ color: '#f43f5e', stroke: '#fda4af', area: spec.areaMm2 }); // Phase A Red
    wires.push({ color: '#334155', stroke: '#94a3b8', area: spec.areaMm2 }); // Phase B Black
    wires.push({ color: '#0ea5e9', stroke: '#7dd3fc', area: spec.areaMm2 }); // Phase C Blue
    wires.push({ color: '#f8fafc', stroke: '#94a3b8', area: spec.areaMm2 }); // Neutral White
  }
  wires.push({ color: '#10b981', stroke: '#6ee7b7', area: spec.bondAreaMm2 }); // Shared Green Bond

  // Visual wire radius scaled proportionally to conduit inner area
  const areaRatio = spec.areaMm2 / emt.totalAreaMm2;
  let wireR = Math.sqrt(areaRatio) * innerR * 0.92;
  wireR = Math.max(4.5, Math.min(18, wireR));

  // Concentric ring packing from center outward
  const positions = [];
  if (wires.length > 0) {
    positions.push({ x: cx, y: cy });
    let placed = 1;
    let ring = 1;
    while (placed < wires.length) {
      const ringRadius = Math.min(innerR - wireR - 2, ring * (wireR * 2.08));
      const maxInRing = Math.max(6, Math.floor((2 * Math.PI * ringRadius) / (wireR * 2.05)));
      const countInRing = Math.min(wires.length - placed, maxInRing);
      for (let i = 0; i < countInRing; i++) {
        const angle = (2 * Math.PI * i) / countInRing - Math.PI / 2;
        positions.push({
          x: cx + ringRadius * Math.cos(angle),
          y: cy + ringRadius * Math.sin(angle)
        });
        placed++;
      }
      ring++;
      if (ring > 8) break;
    }
  }

  const passes = fillPct <= 40;
  const pipeStroke = passes ? '#64748b' : '#f43f5e';

  let svgHtml = `
    <circle cx="${cx}" cy="${cy}" r="${outerR}" fill="#1e293b" stroke="${pipeStroke}" stroke-width="4" />
    <circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#020617" stroke="#334155" stroke-width="1.5" />
  `;

  wires.forEach((w, idx) => {
    const pos = positions[idx] || { x: cx, y: cy };
    svgHtml += `
      <circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${wireR.toFixed(1)}"
        fill="${w.color}" stroke="${w.stroke}" stroke-width="1" />
    `;
  });

  // Center badge overlay showing trade size & fill %
  svgHtml += `
    <rect x="64" y="196" width="112" height="24" rx="8" fill="#0f172a" stroke="#334155" stroke-width="1" />
    <text x="120" y="212" text-anchor="middle" fill="${passes ? '#6ee7b7' : '#fda4af'}"
      font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">
      ${emt.trade} • ${fillPct.toFixed(1)}% Fill
    </text>
  `;

  svg.innerHTML = svgHtml;
}

