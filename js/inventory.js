// Load inventory: named tools / outlets / equipment, each optionally assigned
// to one of the planner's circuits (e.g. "120V #3").
//
// An item records the voltage it needs now and (optionally) later, whether it
// is required or optional, and whether it needs a dedicated circuit or can
// share one with other shareable loads. Assignment is manual; the checks
// below only flag problems.

const CIRCUIT_TYPES = {
  c120:    { short: '120V',     long: '120V 1Ø', text: 'text-sky-300' },
  c208_1p: { short: '208V 1Ø',  long: '208V 1Ø', text: 'text-purple-300' },
  c208_3p: { short: '208V 3Ø',  long: '208V 3Ø', text: 'text-amber-300' }
};
const CIRCUIT_TYPE_ORDER = ['c208_3p', 'c208_1p', 'c120'];

const INVENTORY_LIMITS = { maxItems: 60, maxName: 60, maxGroup: 30, maxAmps: 400 };

// Standard branch breaker ratings offered for a load
const BREAKER_SIZES = [15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 125, 150, 175, 200, 225];

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function circuitLabel(type, n) {
  return `${CIRCUIT_TYPES[type].short} #${n}`;
}

function newInventoryItem() {
  return { name: '', group: '', amps: null, breaker: null, now: 'c120', future: null, required: true, dedicated: false, pairedWith: null, assign: null };
}

// ---- Pairing ------------------------------------------------------------------
// A load can be paired with another ("With bambu h2c"), so that they always
// share one circuit. item.pairedWith is that lead load; a lead is never paired
// with anything itself. The whole set follows the lead's circuit use and group.

function leadOf(item) {
  return item.pairedWith || item;
}

function pairedSet(item) {
  const lead = leadOf(item);
  return state.inventory.filter(i => leadOf(i) === lead);
}

function needsOwnCircuit(item) {
  return leadOf(item).dedicated;
}

function circuitGroup(item) {
  return leadOf(item).group;
}

function pairLoad(item, lead) {
  if (!lead || leadOf(lead) === item) return;
  const members = item.pairedWith ? [item] : pairedSet(item);
  const target = leadOf(lead);
  // A new set gets a circuit of its own unless the lead is set back to shareable
  if (pairedSet(target).length === 1) target.dedicated = true;
  for (const member of members) {
    member.pairedWith = target;
    member.assign = target.assign ? { ...target.assign } : null;
  }
}

// Before a lead load goes away or stops leading, hand its set to the next load
function releaseSet(lead) {
  const [next, ...rest] = state.inventory.filter(i => i.pairedWith === lead);
  if (!next) return;
  next.pairedWith = null;
  next.dedicated = lead.dedicated;
  rest.forEach(i => { i.pairedWith = next; });
}

function itemDisplayName(item, index) {
  return item.name.trim() || `Unnamed load ${index + 1}`;
}

function itemsOnCircuit(type, n) {
  return state.inventory
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.assign && item.assign.type === type && item.assign.n === n && onActivePanel(item));
}

// Names of the loads on one circuit, for the panel schedule and wire map
function loadNamesFor(type, n) {
  return itemsOnCircuit(type, n).map(({ item, index }) => itemDisplayName(item, index));
}

// Distinct breaker ratings asked for by the loads on one circuit, smallest
// first. A load's rating is for the voltage it uses now, so it says nothing
// about a circuit wired for its later voltage.
function breakerSizesFor(type, n) {
  const sizes = itemsOnCircuit(type, n).map(({ item }) => item).filter(i => i.breaker && i.now === type).map(i => i.breaker);
  return [...new Set(sizes)].sort((a, b) => a - b);
}

// Usual largest breaker on the branch wire size chosen in step 2
function wireBreakerLimit() {
  return parseInt(WIRE_SPECS[state.awg].typicalBreaker, 10);
}

// Returns { level: 'ok' | 'info' | 'warn' | 'error' | 'muted', text }
function evaluateInventoryItem(item, index) {
  if (item.amps && item.breaker && item.amps > item.breaker) {
    return { level: 'error', text: `${item.amps} A load on a ${item.breaker} A breaker` };
  }
  if (!item.assign) {
    return item.required
      ? { level: 'warn', text: 'Unassigned (required)' }
      : { level: 'muted', text: 'Unassigned (optional)' };
  }

  const { type, n } = item.assign;
  if (n > state.circuits[type]) {
    return { level: 'error', text: `${circuitLabel(type, n)} no longer exists` };
  }

  const future = item.future || item.now;
  if (type !== item.now && type !== future) {
    const needs = future !== item.now
      ? `${CIRCUIT_TYPES[item.now].short} now / ${CIRCUIT_TYPES[future].short} later`
      : CIRCUIT_TYPES[item.now].short;
    return { level: 'error', text: `Wrong voltage: needs ${needs}` };
  }

  const lead = leadOf(item);
  if (lead !== item) {
    const leadName = itemDisplayName(lead, state.inventory.indexOf(lead));
    if (lead.now !== item.now) return { level: 'error', text: `Paired with ${leadName}, which uses a different voltage` };
    if (lead.assign && (lead.assign.type !== type || lead.assign.n !== n)) {
      return { level: 'error', text: `Paired with ${leadName}, but on a different circuit` };
    }
  }

  const sharing = itemsOnCircuit(type, n).filter(o => o.index !== index);
  const others = sharing.filter(o => leadOf(o.item) !== lead);
  if (others.length > 0 && lead.dedicated) {
    return { level: 'error', text: `Dedicated, but shares with ${others.length} other` };
  }
  if (others.some(o => needsOwnCircuit(o.item))) {
    return { level: 'error', text: 'Shares a circuit with a dedicated load' };
  }

  const otherGroups = [...new Set(others.map(o => circuitGroup(o.item)))].filter(g => g !== circuitGroup(item));
  const mixed = otherGroups.length > 0
    ? { level: 'warn', text: `Shares a circuit with another group: ${otherGroups.map(groupLabel).join(', ')}` }
    : null;

  if (type !== item.now) {
    if (mixed) return mixed;
    return { level: 'info', text: `Wired for future ${CIRCUIT_TYPES[type].short}; not usable at ${CIRCUIT_TYPES[item.now].short} until converted` };
  }
  const sizes = breakerSizesFor(type, n);
  if (sizes.length > 1) {
    return { level: 'warn', text: `Shared loads list different breakers: ${sizes.join('/')} A` };
  }
  if (sizes.length && sharing.length) {
    const total = [item, ...sharing.map(o => o.item)].filter(i => i.now === type).reduce((sum, i) => sum + (i.amps || 0), 0);
    if (total > sizes[0]) {
      return { level: 'warn', text: `${Math.round(total * 10) / 10} A if all run at once, on a ${sizes[0]} A breaker` };
    }
  }
  if (item.breaker > wireBreakerLimit()) {
    return { level: 'warn', text: `${item.breaker} A breaker; #${state.awg} wire is usually ${wireBreakerLimit()} A max` };
  }
  if (mixed) return mixed;
  const pairs = sharing.length - others.length;
  const shared = (lead !== item ? ` • with ${itemDisplayName(lead, state.inventory.indexOf(lead))}` : pairs ? ` • paired with ${pairs}` : '') + (others.length ? ` • shared with ${others.length}` : '');
  if (future !== item.now) {
    return { level: 'info', text: `OK now • needs ${CIRCUIT_TYPES[future].short} circuit later${shared}` };
  }
  return { level: 'ok', text: `OK${shared}` };
}

// ---- What the inventory needs ------------------------------------------------
// Each dedicated load needs a circuit of its own. Shareable loads of the same
// voltage and group are pooled on one circuit: the fewest that will do, so add
// more if they'll run at the same time. Groups never share a circuit, and
// ungrouped loads count as a group of their own. A paired set counts as one load.

function loadType(item, horizon) {
  return horizon === 'later' ? (item.future || item.now) : item.now;
}

// Loads included in the figures: optional ones only if chosen, and only the
// groups that are ticked, on the panel being worked on
function isCounted(item) {
  return (item.required || state.includeOptional) && !state.excludedGroups.includes(item.group);
}

function countedLoads() {
  return state.inventory
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => isCounted(item) && onActivePanel(item));
}

function inventoryNeeds(horizon, loads = countedLoads()) {
  const needs = { c208_3p: 0, c208_1p: 0, c120: 0 };
  const shareable = { c208_3p: 0, c208_1p: 0, c120: 0 };
  const pools = new Set();
  for (const { item } of loads) {
    const type = loadType(item, horizon);
    const own = needsOwnCircuit(item);
    if (!own) shareable[type]++;
    const pool = own ? `${type}#${state.inventory.indexOf(leadOf(item))}` : `${type}:${circuitGroup(item)}`;
    if (!pools.has(pool)) needs[type]++;
    pools.add(pool);
  }
  return { needs, shareable };
}

// ---- Groups -------------------------------------------------------------------
// A group is just a name on the load ('' = ungrouped). Groups left out of the
// figures are listed in state.excludedGroups, so a new group counts by default.

function inventoryGroups() {
  const names = [...new Set(state.inventory.map(i => i.group))];
  return names.filter(Boolean).sort((a, b) => a.localeCompare(b)).concat(names.includes('') ? [''] : []);
}

function groupLabel(group) {
  return group || 'Ungrouped';
}

// Reuse the spelling of an existing group, so "wood" and "Wood" don't split
function normalizeGroup(raw, exceptIndex) {
  const name = String(raw).trim().slice(0, INVENTORY_LIMITS.maxGroup);
  const match = state.inventory.find((i, n) => n !== exceptIndex && i.group.toLowerCase() === name.toLowerCase());
  return match ? match.group : name;
}

function setGroupIncluded(index, on) {
  const group = inventoryGroups()[index];
  state.excludedGroups = state.excludedGroups.filter(g => g !== group);
  if (!on) state.excludedGroups.push(group);
  updateAll();
}

function showOnlyGroup(index) {
  const groups = inventoryGroups();
  const here = g => panelIndexOf(g) === state.activePanel;
  state.excludedGroups = groups.filter((g, i) => here(g) ? i !== index : state.excludedGroups.includes(g));
  updateAll();
}

function showAllGroups() {
  state.excludedGroups = state.excludedGroups.filter(g => panelIndexOf(g) !== state.activePanel);
  updateAll();
}

// ---- Electrical load ------------------------------------------------------------
// Totals use nominal amps, not breaker sizes, entered at the voltage used now. A load that changes voltage later
// is assumed to draw the same VA, so its amps change.
const VA_PER_AMP = { c120: 120, c208_1p: 208, c208_3p: Math.sqrt(3) * 208 };

function loadVa(item) {
  return item.amps ? item.amps * VA_PER_AMP[item.now] : 0;
}

// Connected load if everything runs at once. Single-phase loads are spread
// over the phases as evenly as they will go, biggest first, and the busiest
// phase is reported, since that is what a feeder has to carry. Currents are
// added directly, which slightly overstates mixes of 120V and 208V loads.
function connectedLoad(horizon, loads = countedLoads()) {
  const phases = [0, 0, 0];
  let va = 0;
  let missing = 0;
  const entries = [];
  for (const { item } of loads) {
    if (!item.amps) { missing++; continue; }
    const type = loadType(item, horizon);
    va += loadVa(item);
    entries.push({ type, amps: loadVa(item) / VA_PER_AMP[type] });
  }
  const phasesUsed = { c208_3p: 3, c208_1p: 2, c120: 1 };
  entries.sort((a, b) => phasesUsed[b.type] - phasesUsed[a.type] || b.amps - a.amps);
  for (const { type, amps } of entries) {
    [0, 1, 2].sort((a, b) => phases[a] - phases[b])
      .slice(0, phasesUsed[type])
      .forEach(p => { phases[p] += amps; });
  }
  return { kva: va / 1000, amps: Math.max(...phases), missing, counted: entries.length };
}

function formatLoad(load) {
  return load.counted ? { kva: load.kva.toFixed(1), amps: String(Math.round(load.amps)) } : { kva: '—', amps: '—' };
}

function describeMix(c) {
  const parts = [];
  if (c.c208_3p) parts.push(`${c.c208_3p}× 3Ø`);
  if (c.c208_1p) parts.push(`${c.c208_1p}× 208V 1Ø`);
  if (c.c120) parts.push(`${c.c120}× 120V`);
  return parts.length ? parts.join(', ') : 'no circuits';
}

function setPlanFor(horizon) {
  state.planFor = horizon === 'later' ? 'later' : 'now';
  updateAll();
}

function setIncludeOptional(on) {
  state.includeOptional = !!on;
  updateAll();
}

// Change the circuit mix, adding conductor sets (or moving to a larger
// subpanel) if the current limit can't carry it. Returns { ok: true }, or
// { ok: false, title, detail } with nothing changed if no limit would do.
function changeCircuitMix(mix) {
  if (planningForSubpanel()) {
    const min = minSubpanelFor(mix);
    if (!min) {
      return { ok: false, title: 'Too many circuits for one subpanel',
        detail: `These loads don't fit ${aSpace(SUBPANEL_SPACES[SUBPANEL_SPACES.length - 1])} panel.` };
    }
    if (min > state.panelSpaces) state.panelSpaces = min;
  } else {
    const minSets = minSetsFor(mix, state.mwbc);
    if (minSets > MAX_SETS) {
      return { ok: false, title: 'Too many circuits for one branch pull',
        detail: `These loads need ${minSets} conductor sets; one EMT pull carries up to ${MAX_SETS}. ${state.mwbc ? 'Fit' : 'Turn on MWBC, or fit'} the circuits to a subpanel size instead.` };
    }
    if (minSets > state.sets) {
      state.sets = minSets;
      state.selectedEmtTrade = null;
    }
  }
  state.circuits = { ...mix };
  return { ok: true };
}

// Run a change, then describe any circuits, sets or subpanel spaces it added
function noteAdditions(change) {
  const before = { ...state.circuits };
  const { sets, panelSpaces } = state;
  change();
  const added = {};
  for (const type of CIRCUIT_TYPE_ORDER) added[type] = Math.max(0, state.circuits[type] - before[type]);
  return {
    circuits: CIRCUIT_TYPE_ORDER.some(t => added[t]) ? ` Added ${describeMix(added)} to the circuit mix.` : '',
    limit: state.sets > sets ? ` Added conductor sets to fit: now ${state.sets}.`
      : state.panelSpaces > panelSpaces ? ` Subpanel enlarged to ${state.panelSpaces} spaces to fit.` : ''
  };
}

function showMixProblem(problem, extra) {
  showTemporaryWarning(problem.title, `${problem.detail} ${extra}`);
  scrollToSection('mixSection');
}

// Make the circuit mix exactly what the loads need
function applyInventoryMix() {
  const { needs } = inventoryNeeds(state.planFor);
  let result;
  const note = noteAdditions(() => { result = changeCircuitMix(needs); });
  if (!result.ok) {
    showMixProblem(result, 'The mix was not changed.');
    return;
  }
  hideWarning();
  updateAll();
  showShareToast(`Circuit mix set to ${describeMix(needs)}.${note.limit}`);
}

function applyInventoryMinimums() {
  const { needs } = inventoryNeeds(state.planFor);
  document.getElementById('permFilterMin3P').value = needs.c208_3p;
  document.getElementById('permFilterMin1P').value = needs.c208_1p;
  document.getElementById('permFilterMin120').value = needs.c120;
  onPermFilterChange();
  scrollToSection('permutationsSection');
}

// First suitable circuit of a type for a load, or null: paired loads join the
// rest of their set; dedicated loads get an
// empty circuit; shareable loads join the least used circuit of shareable loads
// from their own group, then an empty circuit.
function findCircuitFor(item, type) {
  const circuits = Array.from({ length: state.circuits[type] }, (_, i) => i + 1)
    .map(n => ({ n, on: itemsOnCircuit(type, n).map(o => o.item).filter(o => o !== item) }));
  const withSet = circuits.find(({ on }) => on.some(o => leadOf(o) === leadOf(item)));
  if (withSet) return withSet.n;
  const joinable = needsOwnCircuit(item) ? [] : circuits
    .filter(({ on }) => on.length > 0 && on.every(o => !needsOwnCircuit(o) && circuitGroup(o) === circuitGroup(item)))
    .sort((a, b) => a.on.length - b.on.length);
  const found = joinable[0] || circuits.find(({ on }) => on.length === 0);
  return found ? found.n : null;
}

// Put a load on a suitable circuit, adding circuits if there isn't one (or
// always, with forceNew). Returns null, or the problem if the limit is reached.
function placeLoad(item, type, forceNew = false) {
  let n = forceNew ? null : findCircuitFor(item, type);
  while (n === null) {
    const result = changeCircuitMix({ ...state.circuits, [type]: state.circuits[type] + 1 });
    if (!result.ok) return result;
    // A circuit that was removed earlier may come back with loads still on it
    const last = state.circuits[type];
    if (itemsOnCircuit(type, last).every(o => leadOf(o.item) === leadOf(item))) n = last;
  }
  item.assign = { type, n };
  return null;
}

// Assign each unassigned load to a circuit of the voltage it needs (now or
// later), adding circuits where there aren't enough. Goes a group at a time so
// that each group's circuits are numbered together.
function autoAssignLoads() {
  const groups = inventoryGroups();
  const loads = countedLoads().map(({ item }) => item).filter(item => !item.assign)
    .sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group));
  placeLoads(loads.map(item => ({ item, type: loadType(item, state.planFor) })), 'Assigned');
}

function placeLoads(moves, verb) {
  let placed = 0;
  let problem = null;
  // Take them all off their circuits first, so paired loads move together
  const from = moves.map(({ item }) => item.assign);
  moves.forEach(({ item }) => { item.assign = null; });
  const note = noteAdditions(() => {
    moves.forEach(({ item, type }, i) => {
      const failed = placeLoad(item, type);
      if (failed) {
        problem = failed;
        item.assign = from[i];
      } else {
        placed++;
      }
    });
  });
  if (!problem) hideWarning();
  updateAll();
  const stuck = moves.length - placed;
  showShareToast(`${verb} ${placed} load${placed === 1 ? '' : 's'}.${note.circuits}${note.limit}`);
  if (problem) showMixProblem(problem, `${stuck} load${stuck === 1 ? '' : 's'} could not be ${verb.toLowerCase()}.`);
}

// Circuits carrying loads from more than one group
function mixedCircuits() {
  const mixed = [];
  for (const type of CIRCUIT_TYPE_ORDER) {
    for (let n = 1; n <= state.circuits[type]; n++) {
      const items = itemsOnCircuit(type, n).map(o => o.item);
      if (new Set(items.map(circuitGroup)).size > 1) mixed.push({ type, items });
    }
  }
  return mixed;
}

// On each mixed circuit, keep the group with the most loads and move the rest
// to other circuits of the same voltage, adding circuits if needed
function splitCircuitsByGroup() {
  const moves = [];
  for (const { type, items } of mixedCircuits()) {
    const size = group => items.filter(i => circuitGroup(i) === group).length;
    const keep = items.map(circuitGroup).reduce((best, group) => size(group) > size(best) ? group : best);
    for (const item of items.filter(i => circuitGroup(i) !== keep)) moves.push({ item, type });
  }
  placeLoads(moves, 'Moved');
}

// Put the rest of a load's paired set on the same circuit as it
function moveSetWith(item) {
  pairedSet(item).forEach(i => { i.assign = item.assign ? { ...item.assign } : null; });
}

// "+ New circuit" chosen in a load's Assigned To list
function assignToNewCircuit(item, type) {
  let problem;
  const note = noteAdditions(() => { problem = placeLoad(item, type, true); });
  if (!problem) moveSetWith(item);
  if (!problem) hideWarning();
  updateAll();
  if (problem) showMixProblem(problem, 'No circuit was added.');
  else showShareToast(`Assigned to new circuit ${circuitLabel(type, item.assign.n)}.${note.limit}`);
}

const NEEDS_BTN = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition border';

function renderInventoryNeeds() {
  const box = document.getElementById('inventoryNeeds');
  const hints = ['c208_3p', 'c208_1p', 'c120'].map(t => document.getElementById(`need_${t}`));
  if (state.inventory.length === 0) {
    box.classList.add('hidden');
    hints.forEach(h => h.classList.add('hidden'));
    return;
  }

  const horizon = state.planFor;
  const other = horizon === 'now' ? 'later' : 'now';
  const { needs, shareable } = inventoryNeeds(horizon);
  const otherNeeds = inventoryNeeds(other).needs;
  const minSets = minSetsFor(needs, state.mwbc);
  const slots = calculateBreakerSlots(needs.c208_3p, needs.c208_1p, needs.c120, state.mwbc);
  const matches = CIRCUIT_TYPE_ORDER.every(t => state.circuits[t] === needs[t]);
  const unassigned = countedLoads().filter(({ item }) => !item.assign).length;
  const differs = CIRCUIT_TYPE_ORDER.some(t => otherNeeds[t] !== needs[t]);
  const pooled = CIRCUIT_TYPE_ORDER.filter(t => shareable[t] > 1)
    .map(t => `${shareable[t]} shareable ${CIRCUIT_TYPES[t].short}`);

  const toggle = (value, label) => `
    <button type="button" data-inv="plan:${value}" onclick="setPlanFor('${value}')" aria-pressed="${horizon === value}"
      class="px-2.5 py-1 font-bold transition ${horizon === value ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'}">${label}</button>`;
  const groups = inventoryGroups();
  const hasGroups = groups.some(Boolean);
  const panelGroups = groups.filter(g => panelIndexOf(g) === state.activePanel);
  const excludedHere = panelGroups.filter(g => state.excludedGroups.includes(g)).length;
  const partial = excludedHere > 0;
  const mixedCount = mixedCircuits().length;
  const load = connectedLoad(horizon);
  const feederPct = Math.round(load.amps / state.feeder.amps * 100);
  const eligible = state.inventory
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.required || state.includeOptional);

  const groupRows = groups.map((group, i) => {
    const loads = eligible.filter(({ item }) => item.group === group);
    const here = panelIndexOf(group) === state.activePanel;
    const on = here && !state.excludedGroups.includes(group);
    const own = formatLoad(connectedLoad(horizon, loads));
    return `<tr class="${on ? '' : here ? 'opacity-50' : 'text-slate-500'}">
      <td class="py-1.5 px-1 sm:px-2"><label class="flex items-center gap-2 ${here ? 'cursor-pointer text-slate-100' : ''}">
        <input type="checkbox" data-inv="grp:${i}" ${on ? 'checked' : ''} ${here ? '' : 'disabled title="On another panel"'} onchange="setGroupIncluded(${i}, this.checked)" class="accent-amber-500" />
        <span class="${group ? '' : 'italic text-slate-400'}">${escapeHtml(groupLabel(group))}</span></label></td>
      <td class="hidden sm:table-cell py-1.5 px-1 sm:px-2 text-right font-mono">${loads.length}</td>
      <td class="py-1.5 px-1 sm:px-2 font-mono">${loads.length ? describeMix(inventoryNeeds(horizon, loads).needs) : '—'}</td>
      <td class="py-1.5 px-1 sm:px-2 text-right font-mono">${own.kva}</td>
      <td class="py-1.5 px-1 sm:px-2 text-right font-mono">${own.amps}</td>
      <td class="py-1.5 px-1 sm:px-2"><select data-inv="grppanel:${i}" onchange="setGroupPanel(${i}, this.value)" aria-label="Panel for ${escapeHtml(groupLabel(group))}"
        class="w-full min-w-[5rem] max-w-[9rem] rounded bg-slate-900 border border-slate-700 px-1 py-0.5 text-slate-200">
        ${state.panels.map((_, p) => `<option value="${p}" ${p === panelIndexOf(group) ? 'selected' : ''}>${escapeHtml(panelName(p))}</option>`).join('')}
        ${state.panels.length < PANEL_LIMITS.max ? '<option value="new">+ New panel</option>' : ''}</select></td>
      <td class="py-1.5 px-1 sm:px-2 text-right">${!here ? '' : `<button type="button" data-inv="only:${i}" onclick="showOnlyGroup(${i})"
        aria-label="Count only ${escapeHtml(groupLabel(group))}" class="text-amber-300 hover:text-amber-200 underline underline-offset-2">Only</button>`}</td>
    </tr>`;
  }).join('');
  const groupTable = !hasGroups ? '' : `
    <div class="overflow-x-auto rounded-lg border border-slate-800">
      <table class="w-full text-left text-[11px] text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-mono"><tr>
          <th class="py-1.5 px-1 sm:px-2 font-medium">Count groups</th>
          <th class="hidden sm:table-cell py-1.5 px-1 sm:px-2 font-medium text-right">Loads</th>
          <th class="py-1.5 px-1 sm:px-2 font-medium">Own circuits</th>
          <th class="py-1.5 px-1 sm:px-2 font-medium text-right">kVA</th>
          <th class="py-1.5 px-1 sm:px-2 font-medium text-right">Amps</th>
          <th class="py-1.5 px-1 sm:px-2 font-medium">Panel</th>
          <th class="py-1.5 px-1 sm:px-2 text-right">${partial ? `<button type="button" data-inv="allgroups" onclick="showAllGroups()" class="font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2">All</button>` : ''}</th>
        </tr></thead>
        <tbody class="divide-y divide-slate-800/70">${groupRows}</tbody>
      </table>
    </div>
    ${panelGroups.length > 1 && state.panels.length < PANEL_LIMITS.max ? `<button type="button" onclick="splitPanelByGroup()"
      class="${NEEDS_BTN} bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700">Plan each group on its own subpanel</button>` : ''}`;

  const missingNote = load.missing
    ? ` ${load.missing} counted load${load.missing === 1 ? ' has' : 's have'} no nominal amps entered and ${load.missing === 1 ? "isn't" : "aren't"} included.` : '';
  const loadLine = load.counted
    ? `<div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span class="font-mono text-slate-100"><span class="text-base font-bold">${load.kva.toFixed(1)}</span> kVA</span>
        <span class="text-slate-500">•</span>
        <span class="font-mono text-slate-100">about <span class="text-base font-bold">${Math.round(load.amps)}</span> A on the busiest phase</span>
        <span class="text-[11px] font-mono ${feederPct > 100 ? 'text-rose-300' : feederPct > 80 ? 'text-amber-300' : 'text-emerald-300'}">${feederPct}% of the ${state.feeder.amps} A feeder in step 2</span>
      </div>
      <p class="text-[11px] text-slate-400">If everything counted runs at once, with no demand factors.${hasGroups ? ' Group amps are each group\'s own busiest phase, so they may not add up to the total.' : ''}${missingNote}</p>`
    : `<p class="text-[11px] text-slate-400">Enter nominal amps for your loads below to total the electrical load.</p>`;

  const overWire = countedLoads().filter(({ item }) => item.breaker > wireBreakerLimit());
  const wireNote = overWire.length
    ? `<p class="text-[11px] text-amber-300">${overWire.map(({ item, index }) => `${escapeHtml(itemDisplayName(item, index))} (${item.breaker} A)`).join(', ')}:
        breaker above the usual ${wireBreakerLimit()} A limit for #${state.awg} branch wire.</p>`
    : '';

  const chip = type => `<span class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 font-mono ${CIRCUIT_TYPES[type].text}">
      <span class="text-base font-bold">${needs[type]}</span>× ${CIRCUIT_TYPES[type].short}</span>`;

  box.className = 'p-3.5 rounded-xl bg-slate-950 border border-sky-500/30 space-y-3 text-xs';
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="font-bold text-sky-300">What ${multiPanel() ? `the ${escapeHtml(panelName(state.activePanel))} loads` : 'these loads'} need${partial ? ` <span class="font-normal text-slate-400">(${panelGroups.length - excludedHere} of ${panelGroups.length} groups)</span>` : ''}</div>
      <div class="flex flex-wrap items-center gap-3">
        <div class="inline-flex rounded-lg overflow-hidden border border-slate-700 text-[11px]" role="group" aria-label="Plan circuits for">
          ${toggle('now', 'Now')}${toggle('later', 'Later')}
        </div>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
          <input type="checkbox" data-inv="optional" ${state.includeOptional ? 'checked' : ''} onchange="setIncludeOptional(this.checked)" class="accent-amber-500" />
          Include optional loads
        </label>
      </div>
    </div>
    ${groupTable}
    <div class="space-y-1">${loadLine}${wireNote}</div>
    <div class="flex flex-wrap items-center gap-2">
      ${CIRCUIT_TYPE_ORDER.map(chip).join('')}
      <span class="text-[11px] text-slate-400 font-mono">→ ${slots} breaker spaces (${minPanelFor(needs, state.mwbc)}-space panel) • ${minSets > 12 ? `${minSets} sets: too many for one pull` : `${minSets} conductor set${minSets === 1 ? '' : 's'} as branch pulls`}</span>
    </div>
    <p class="text-[11px] text-slate-400">
      One circuit per dedicated load${state.inventory.some(i => i.pairedWith) ? ' or paired set' : ''}${pooled.length ? `; ${pooled.join(' and ')} loads share one circuit${hasGroups ? ` per group${pooled.length > 1 ? ' and voltage' : ''}` : pooled.length > 1 ? ' per voltage' : ''} (add more if they run at the same time)` : ''}.
      ${differs ? `${other === 'later' ? 'Later' : 'Now'} it would be ${describeMix(otherNeeds)}.` : `Same ${other} as ${horizon}.`}
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" onclick="applyInventoryMix()" ${matches ? 'disabled' : ''}
        class="${NEEDS_BTN} ${matches ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 cursor-default' : 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-400'}">
        ${matches ? '✓ Circuit mix matches' : partial ? 'Set circuit mix to these groups only' : 'Set circuit mix to this'}</button>
      <button type="button" onclick="applyInventoryMinimums()" class="${NEEDS_BTN} bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700">
        Find mixes with at least this ↓</button>
      <button type="button" onclick="autoAssignLoads()" ${unassigned ? '' : 'disabled'}
        class="${NEEDS_BTN} bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed">
        ${unassigned ? `Assign ${unassigned} unassigned load${unassigned === 1 ? '' : 's'}` : partial ? 'All counted loads assigned' : 'All loads assigned'}</button>
      ${mixedCount ? `<button type="button" onclick="splitCircuitsByGroup()" class="${NEEDS_BTN} bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40">
        Split ${mixedCount} circuit${mixedCount === 1 ? '' : 's'} shared between groups</button>` : ''}
    </div>`;

  // Hints beside the circuit counters in step 2
  CIRCUIT_TYPE_ORDER.forEach((type, i) => {
    const hint = hints[i];
    const have = state.circuits[type];
    const need = needs[type];
    hint.classList.remove('hidden');
    hint.className = `text-[11px] font-mono mt-0.5 ${have < need ? 'text-amber-300' : 'text-emerald-300'}`;
    hint.textContent = have < need
      ? `${partial ? 'Counted groups' : 'Loads'} need ${need} (${horizon}): ${need - have} short`
      : `${partial ? 'Counted groups' : 'Loads'} need ${need} (${horizon}) ✓${have > need ? ` • ${have - need} spare` : ''}`;
  });
}

const STATUS_STYLES = {
  ok:    'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  info:  'bg-sky-500/15 text-sky-300 border-sky-500/30',
  warn:  'bg-amber-500/15 text-amber-300 border-amber-500/40',
  error: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  muted: 'bg-slate-800 text-slate-400 border-slate-700'
};

function typeOptions(selected, includeSame) {
  const opts = includeSame ? [`<option value="" ${selected ? '' : 'selected'}>Same as now</option>`] : [];
  for (const type of ['c120', 'c208_1p', 'c208_3p']) {
    opts.push(`<option value="${type}" ${selected === type ? 'selected' : ''}>${CIRCUIT_TYPES[type].long}</option>`);
  }
  return opts.join('');
}

// Circuits to choose from. Once loads have groups, the list is split into the
// load's own group, unused circuits, then the other groups; otherwise by voltage.
function assignmentOptions(item, index) {
  const current = item.assign ? `${item.assign.type}:${item.assign.n}` : '';
  const byGroup = inventoryGroups().some(Boolean);
  const own = `${groupLabel(circuitGroup(item))} circuits`;
  const sections = new Map(byGroup ? [[own, []], ['Unused circuits', []]] : []);
  const mixed = [];

  for (const type of CIRCUIT_TYPE_ORDER) {
    for (let n = 1; n <= state.circuits[type]; n++) {
      const value = `${type}:${n}`;
      const others = itemsOnCircuit(type, n).filter(o => o.index !== index);
      const names = others.map(o => itemDisplayName(o.item, o.index)).join(', ');
      const groups = [...new Set(others.map(o => circuitGroup(o.item)))];
      const option = `<option value="${value}" ${value === current ? 'selected' : ''}>${escapeHtml(circuitLabel(type, n) + (names ? ` — ${names}` : ''))}</option>`;
      if (byGroup && groups.length > 1) {
        mixed.push(option);
        continue;
      }
      const section = !byGroup ? `${CIRCUIT_TYPES[type].long} circuits`
        : groups.length ? `${groupLabel(groups[0])} circuits`
        : value === current ? own : 'Unused circuits';
      if (!sections.has(section)) sections.set(section, []);
      sections.get(section).push(option);
    }
  }
  if (mixed.length) sections.set('Shared between groups', mixed);

  let html = `<option value="" ${current ? '' : 'selected'}>Unassigned</option>`;
  if (item.assign && item.assign.n > state.circuits[item.assign.type]) {
    html += `<option value="${current}" selected>${escapeHtml(circuitLabel(item.assign.type, item.assign.n))} (removed)</option>`;
  }
  for (const [label, options] of sections) {
    if (options.length) html += `<optgroup label="${escapeHtml(label)}">${options.join('')}</optgroup>`;
  }
  const newTypes = [...new Set([item.now, item.future || item.now])];
  html += `<optgroup label="Add a circuit">${newTypes.map((type, i) =>
    `<option value="new:${type}">+ New ${CIRCUIT_TYPES[type].short} circuit${i ? ' (for later)' : ''}</option>`).join('')}</optgroup>`;
  return html;
}

// Dedicated, shareable, or paired with another load of the same group and voltage
function circuitUseOptions(item) {
  const leads = state.inventory
    .map((lead, index) => ({ lead, index }))
    .filter(({ lead }) => lead !== item && !lead.pairedWith &&
      (lead === item.pairedWith || (lead.group === item.group && lead.now === item.now)));
  const paired = item.pairedWith !== null;
  return `
    <option value="1" ${!paired && item.dedicated ? 'selected' : ''}>Dedicated</option>
    <option value="0" ${!paired && !item.dedicated ? 'selected' : ''}>Shareable</option>` +
    (leads.length ? `<optgroup label="Same circuit as">${leads.map(({ lead, index }) =>
      `<option value="with:${index}" ${lead === item.pairedWith ? 'selected' : ''}>With ${escapeHtml(itemDisplayName(lead, index))}</option>`).join('')}</optgroup>` : '');
}

const INV_SELECT_CLASS = 'w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-slate-200 font-mono text-[11px]';

// Rows are redrawn on every change; put keyboard focus back where it was
function renderInventory() {
  const active = document.activeElement;
  const focusKey = active && active.dataset ? active.dataset.inv : null;
  drawInventory();
  if (!focusKey) return;
  const again = document.querySelector(`[data-inv="${focusKey}"]`);
  if (again && again !== document.activeElement) again.focus({ preventScroll: true });
}

// Text boxes report a change while focus is still moving to the next field,
// so redraw just after it lands
function updateAllSoon() {
  setTimeout(updateAll, 0);
}

function drawInventory() {
  state.excludedGroups = state.excludedGroups.filter(g => state.inventory.some(i => i.group === g));
  document.getElementById('inventoryGroupList').innerHTML =
    inventoryGroups().filter(Boolean).map(g => `<option value="${escapeHtml(g)}"></option>`).join('');
  const tbody = document.getElementById('inventoryTableBody');
  const all = state.inventory;
  const items = all.filter(onActivePanel);
  const evaluations = all.map((item, i) => onActivePanel(item) ? evaluateInventoryItem(item, i) : { level: 'ok' });
  const unassigned = items.filter(i => !i.assign).length;
  const requiredUnassigned = items.filter(i => !i.assign && i.required).length;
  const problems = evaluations.filter(e => e.level === 'error').length;
  const required = items.filter(i => i.required).length;

  document.getElementById('inventorySummary').textContent = items.length === 0
    ? (multiPanel() ? 'No loads on this panel' : 'No loads yet')
    : `${multiPanel() ? `${panelName(state.activePanel)}: ` : ''}${items.length} load${items.length === 1 ? '' : 's'} (${required} required) • ${unassigned} unassigned` +
      (requiredUnassigned ? ` (${requiredUnassigned} required)` : '') +
      ` • ${problems} problem${problems === 1 ? '' : 's'}`;
  document.getElementById('inventorySummary').className =
    `text-xs font-mono px-3 py-1 rounded-xl bg-slate-950 border ${problems ? 'border-rose-500/50 text-rose-300' : requiredUnassigned ? 'border-amber-500/40 text-amber-300' : 'border-slate-700 text-slate-300'}`;
  document.getElementById('inventoryAddBtn').disabled = all.length >= INVENTORY_LIMITS.maxItems;
  renderPanelBar();
  renderInventoryNeeds();
  renderSortHeadings();

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="py-6 px-4 text-center text-slate-400">
      ${all.length ? 'No loads on this panel yet. Add one, or move a group here with the Panel lists above.'
        : 'Add your tools, outlets and equipment. The planner then works out the circuits they need, or set the circuit mix by hand below.'}</td></tr>`;
    return;
  }

  tbody.innerHTML = all.map((item, i) => {
    if (!onActivePanel(item)) return '';
    const ev = evaluations[i];
    return `
      <tr class="align-top">
        <td class="py-2 px-1 min-w-[9.75rem]">
          <input type="text" value="${escapeHtml(item.name)}" maxlength="${INVENTORY_LIMITS.maxName}"
            placeholder="e.g. Table saw" aria-label="Load name"
            data-inv="${i}:name"
            oninput="setInventoryName(${i}, this.value)" onchange="updateAllSoon()"
            class="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-slate-100 text-xs" />
          <input type="text" value="${escapeHtml(item.group)}" maxlength="${INVENTORY_LIMITS.maxGroup}" list="inventoryGroupList"
            placeholder="Group (optional)" aria-label="Group" data-inv="${i}:group" onchange="setInventoryGroup(${i}, this.value)"
            class="mt-1 w-full rounded-lg bg-slate-900 border border-slate-800 px-2 py-1 text-slate-300 text-[11px]" />
        </td>
        <td class="py-2 px-1 min-w-[6.25rem]">
          <select aria-label="Voltage now" data-inv="${i}:now" onchange="updateInventoryItem(${i}, 'now', this.value)" class="${INV_SELECT_CLASS}">
            ${typeOptions(item.now, false)}
          </select>
        </td>
        <td class="py-2 px-1 min-w-[5rem]">
          <input type="number" value="${item.amps ?? ''}" min="0.1" max="${INVENTORY_LIMITS.maxAmps}" step="any" inputmode="decimal"
            placeholder="—" aria-label="Nominal amps at the voltage used now" data-inv="${i}:amps" onchange="setInventoryAmps(${i}, this.value)"
            class="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-slate-100 text-xs font-mono" />
          <select aria-label="Breaker size at the voltage used now" data-inv="${i}:breaker" onchange="updateInventoryItem(${i}, 'breaker', this.value)"
            class="mt-1 w-full rounded-lg bg-slate-900 border border-slate-800 px-1 py-1 text-slate-300 font-mono text-[11px]">
            <option value="">Brkr —</option>
            ${BREAKER_SIZES.map(a => `<option value="${a}" ${item.breaker === a ? 'selected' : ''}>${a} A</option>`).join('')}
          </select>
        </td>
        <td class="py-2 px-1 min-w-[7rem]">
          <select aria-label="Voltage later" data-inv="${i}:future" onchange="updateInventoryItem(${i}, 'future', this.value)" class="${INV_SELECT_CLASS}">
            ${typeOptions(item.future, true)}
          </select>
        </td>
        <td class="py-2 px-1 min-w-[6.25rem]">
          <select aria-label="Required or optional" data-inv="${i}:required" onchange="updateInventoryItem(${i}, 'required', this.value)" class="${INV_SELECT_CLASS}">
            <option value="1" ${item.required ? 'selected' : ''}>Required</option>
            <option value="0" ${item.required ? '' : 'selected'}>Optional</option>
          </select>
        </td>
        <td class="py-2 px-1 min-w-[6.5rem]">
          <select aria-label="Dedicated, shareable or paired circuit" ${item.pairedWith ? `title="Same circuit as ${escapeHtml(itemDisplayName(item.pairedWith, all.indexOf(item.pairedWith)))}"` : ''} data-inv="${i}:dedicated" onchange="updateInventoryItem(${i}, 'dedicated', this.value)" class="${INV_SELECT_CLASS}">
            ${circuitUseOptions(item)}
          </select>
        </td>
        <td class="py-2 px-1 min-w-[7.5rem]">
          <select aria-label="Assigned circuit" data-inv="${i}:assign" onchange="updateInventoryItem(${i}, 'assign', this.value)" class="${INV_SELECT_CLASS}">
            ${assignmentOptions(item, i)}
          </select>
        </td>
        <td class="py-2 px-1 min-w-[7.5rem]">
          <span class="inline-block text-[11px] font-mono px-2 py-1 rounded border ${STATUS_STYLES[ev.level]}">${escapeHtml(ev.text)}</span>
        </td>
        <td class="py-2 px-1 text-right">
          <button type="button" onclick="removeInventoryItem(${i})" aria-label="Remove ${escapeHtml(itemDisplayName(item, i))}"
            class="w-7 h-7 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-slate-300 hover:text-rose-200 transition">×</button>
        </td>
      </tr>
    `;
  }).join('');
}

// ---- Sorting ------------------------------------------------------------------
// Clicking a heading reorders the list once, rather than keeping it sorted, so
// rows don't jump while they're being edited. Clicks go ascending, descending,
// then back to the order before sorting. Equal rows keep their order, so
// sorting by load and then group gives groups with their loads in name order.

const VOLTAGE_ORDER = ['c120', 'c208_1p', 'c208_3p'];
const STATUS_ORDER = ['error', 'warn', 'info', 'muted', 'ok'];

// Sort value for each column; null means blank, which always goes last
const INVENTORY_SORTS = {
  name:      { label: 'load',         value: i => i.name.trim() || null },
  group:     { label: 'group',        value: i => i.group || null },
  now:       { label: 'voltage now',  value: i => VOLTAGE_ORDER.indexOf(i.now) },
  amps:      { label: 'nominal amps', value: i => i.amps },
  breaker:   { label: 'breaker size', value: i => i.breaker },
  future:    { label: 'voltage later', value: i => i.future ? VOLTAGE_ORDER.indexOf(i.future) : null },
  required:  { label: 'need',         value: i => i.required ? 0 : 1 },
  dedicated: { label: 'circuit use',  value: i => i.pairedWith ? 1 : i.dedicated ? 0 : 2 },
  assign:    { label: 'assigned circuit', value: i => i.assign ? CIRCUIT_TYPE_ORDER.indexOf(i.assign.type) * 1000 + i.assign.n : null },
  status:    { label: 'status',       value: (i, n) => STATUS_ORDER.indexOf(evaluateInventoryItem(i, n).level) }
};

let inventorySort = null;       // { key, dir } of the last sort
let inventoryUnsorted = null;   // the items in their order before sorting

function sortedInventory(key, dir) {
  return state.inventory
    .map((item, index) => ({ item, value: INVENTORY_SORTS[key].value(item, index) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return (a.value === null) - (b.value === null);
      return dir * (typeof a.value === 'string'
        ? a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' })
        : a.value - b.value);
    })
    .map(row => row.item);
}

// The last sort, if edits since then haven't put the list out of order
function currentSort() {
  if (!inventorySort) return null;
  const sorted = sortedInventory(inventorySort.key, inventorySort.dir);
  return sorted.every((item, i) => item === state.inventory[i]) ? inventorySort : null;
}

function sortInventory(key) {
  const current = currentSort();
  if (current && current.key === key && current.dir === -1) {
    // Loads added since the first sort stay at the end
    const before = inventoryUnsorted.filter(item => state.inventory.includes(item));
    state.inventory = before.concat(state.inventory.filter(item => !before.includes(item)));
    inventorySort = null;
  } else {
    if (!inventorySort) inventoryUnsorted = [...state.inventory];
    const dir = current && current.key === key ? -1 : 1;
    state.inventory = sortedInventory(key, dir);
    inventorySort = { key, dir };
  }
  updateAll();
}

function renderSortHeadings() {
  const current = currentSort();
  document.querySelectorAll('[data-sort]').forEach(btn => {
    const { label } = INVENTORY_SORTS[btn.dataset.sort];
    const dir = current && current.key === btn.dataset.sort ? current.dir : 0;
    btn.dataset.text = btn.dataset.text || btn.textContent;
    btn.textContent = btn.dataset.text + (dir === 1 ? ' ▲' : dir === -1 ? ' ▼' : '');
    btn.classList.toggle('text-amber-300', dir !== 0);
    btn.disabled = state.inventory.length < 2;
    btn.title = dir === 1 ? `Sort by ${label}, reversed` : dir === -1 ? 'Back to the order before sorting' : `Sort by ${label}`;
    btn.setAttribute('aria-label', `${btn.title}${dir ? ` (now sorted ${dir === 1 ? 'ascending' : 'descending'})` : ''}`);
  });
}

function addInventoryItem() {
  if (state.inventory.length >= INVENTORY_LIMITS.maxItems) return;
  state.inventory.push({ ...newInventoryItem(), group: groupForNewLoad() });
  updateAll();
  const input = document.querySelector(`[data-inv="${state.inventory.length - 1}:name"]`);
  if (input) input.focus();
}

function removeInventoryItem(index) {
  releaseSet(state.inventory[index]);
  state.inventory.splice(index, 1);
  updateAll();
}

// Typing in a name only updates state and the URL; the page re-renders
// when the field loses focus, so the cursor isn't lost mid-word.
function setInventoryName(index, value) {
  state.inventory[index].name = value.slice(0, INVENTORY_LIMITS.maxName);
  syncUrlFromState();
}

function setInventoryGroup(index, value) {
  const item = state.inventory[index];
  const set = pairedSet(item);
  const known = inventoryGroups();
  const from = panelIndexOf(circuitGroup(item));
  item.group = normalizeGroup(value, index);
  // A new group starts on the panel being worked on
  if (!known.includes(item.group)) state.panels[state.activePanel].groups.push(item.group);
  const to = panelIndexOf(circuitGroup(item));
  if (to !== from) {
    // Its circuit was one of the old panel's
    set.forEach(i => { i.assign = null; });
    showShareToast(`${itemDisplayName(item, index)} is now on ${panelName(to)}, with the other ${groupLabel(item.group)} loads.`);
  }
  updateAllSoon();
}

// Blank clears it; anything that isn't a sensible number keeps the old value
function setInventoryAmps(index, value) {
  const amps = parseAmps(parseFloat(value));
  if (value.trim() === '' || amps) state.inventory[index].amps = amps;
  updateAllSoon();
}

function parseAmps(n) {
  return n > 0 && n <= INVENTORY_LIMITS.maxAmps ? Math.max(0.1, Math.round(n * 10) / 10) : null;
}

function parseBreaker(n) {
  return BREAKER_SIZES.includes(n) ? n : null;
}

function updateInventoryItem(index, field, value) {
  const item = state.inventory[index];
  if (field === 'now') item.now = value;
  else if (field === 'breaker') item.breaker = parseBreaker(Number(value));
  else if (field === 'future') item.future = value || null;
  else if (field === 'required') item.required = value === '1';
  else if (field === 'dedicated') {
    if (value.startsWith('with:')) {
      pairLoad(item, state.inventory[Number(value.slice(5))]);
    } else {
      item.pairedWith = null;
      item.dedicated = value === '1';
    }
  }
  else if (field === 'assign') {
    const [type, n] = value.split(':');
    if (type === 'new') {
      assignToNewCircuit(item, n);
      return;
    }
    item.assign = value && CIRCUIT_TYPES[type] ? { type, n: parseInt(n, 10) } : null;
    moveSetWith(item);
  }
  updateAll();
}

// ---- Compact encoding for share links -------------------------------------
// Each item becomes [name, now, future, flags, assignment, group, amps,
// breaker, paired] with one-letter type codes. paired is the row number of the
// load it's paired with. The last four are left off when unused, or 0 ('' for
// the group) if a later one is set. The list is then JSON + base64url encoded
// into the `inv` param.

const TYPE_TO_CODE = { c120: '1', c208_1p: '2', c208_3p: '3' };
const CODE_TO_TYPE = { '1': 'c120', '2': 'c208_1p', '3': 'c208_3p' };

function base64UrlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach(b => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(encoded) {
  const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

function encodeInventory(items) {
  if (items.length === 0) return '';
  const rows = items.map(item => [
    item.name,
    TYPE_TO_CODE[item.now],
    item.future ? TYPE_TO_CODE[item.future] : '',
    (item.required ? 1 : 0) | (item.dedicated ? 2 : 0),
    item.assign ? `${TYPE_TO_CODE[item.assign.type]}${item.assign.n}` : '',
    ...(item.group || item.amps || item.breaker || item.pairedWith ? [item.group] : []),
    ...(item.amps || item.breaker || item.pairedWith ? [item.amps || 0] : []),
    ...(item.breaker || item.pairedWith ? [item.breaker || 0] : []),
    ...(item.pairedWith ? [items.indexOf(item.pairedWith)] : [])
  ]);
  return base64UrlEncode(JSON.stringify(rows));
}

// Returns a validated item list, or null if the value can't be read at all
function decodeInventory(encoded) {
  let rows;
  try {
    rows = JSON.parse(base64UrlDecode(encoded));
  } catch (err) {
    return null;
  }
  if (!Array.isArray(rows)) return null;

  const items = [];
  const byRow = new Map();
  for (const [rowIndex, row] of rows.slice(0, INVENTORY_LIMITS.maxItems).entries()) {
    if (!Array.isArray(row)) continue;
    const [name, now, future, flags, assign, group, amps, breaker] = row;
    const nowType = CODE_TO_TYPE[now];
    if (!nowType) continue;

    const item = newInventoryItem();
    item.name = typeof name === 'string' ? name.slice(0, INVENTORY_LIMITS.maxName) : '';
    item.group = typeof group === 'string' ? group.trim().slice(0, INVENTORY_LIMITS.maxGroup) : '';
    item.amps = typeof amps === 'number' ? parseAmps(amps) : null;
    item.breaker = parseBreaker(breaker);
    item.now = nowType;
    item.future = CODE_TO_TYPE[future] || null;
    const f = Number.isInteger(flags) ? flags : 1;
    item.required = (f & 1) === 1;
    item.dedicated = (f & 2) === 2;

    const match = typeof assign === 'string' && /^([123])(\d{1,2})$/.exec(assign);
    if (match) {
      const n = parseInt(match[2], 10);
      if (n >= 1 && n <= 42) item.assign = { type: CODE_TO_TYPE[match[1]], n };
    }
    items.push(item);
    byRow.set(rowIndex, item);
  }
  for (const [rowIndex, item] of byRow) {
    const lead = byRow.get(rows[rowIndex][8]);
    if (lead && lead !== item) item.pairedWith = lead;
  }
  // A lead can't be paired itself; drop any such link
  for (const item of items) {
    if (item.pairedWith && item.pairedWith.pairedWith) item.pairedWith = null;
  }
  return items;
}
