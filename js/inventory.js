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

const INVENTORY_LIMITS = { maxItems: 60, maxName: 60 };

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
  return { name: '', now: 'c120', future: null, required: true, dedicated: false, assign: null };
}

function itemDisplayName(item, index) {
  return item.name.trim() || `Unnamed load ${index + 1}`;
}

function itemsOnCircuit(type, n) {
  return state.inventory
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.assign && item.assign.type === type && item.assign.n === n);
}

// Names of the loads on one circuit, for the panel schedule and wire map
function loadNamesFor(type, n) {
  return itemsOnCircuit(type, n).map(({ item, index }) => itemDisplayName(item, index));
}

// Returns { level: 'ok' | 'info' | 'warn' | 'error' | 'muted', text }
function evaluateInventoryItem(item, index) {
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

  const others = itemsOnCircuit(type, n).filter(o => o.index !== index);
  if (others.length > 0 && item.dedicated) {
    return { level: 'error', text: `Dedicated, but shares with ${others.length} other` };
  }
  if (others.some(o => o.item.dedicated)) {
    return { level: 'error', text: 'Shares a circuit with a dedicated load' };
  }

  if (type !== item.now) {
    return { level: 'info', text: `Wired for future ${CIRCUIT_TYPES[type].short}; not usable at ${CIRCUIT_TYPES[item.now].short} until converted` };
  }
  const shared = others.length > 0 ? ` • shared with ${others.length}` : '';
  if (future !== item.now) {
    return { level: 'info', text: `OK now • needs ${CIRCUIT_TYPES[future].short} circuit later${shared}` };
  }
  return { level: 'ok', text: `OK${shared}` };
}

// ---- What the inventory needs ------------------------------------------------
// Each dedicated load needs a circuit of its own. Shareable loads of the same
// voltage are pooled on one circuit: the fewest that will do, so add more if
// they'll run at the same time.

function loadType(item, horizon) {
  return horizon === 'later' ? (item.future || item.now) : item.now;
}

function countedLoads() {
  return state.inventory
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.required || state.includeOptional);
}

function inventoryNeeds(horizon) {
  const needs = { c208_3p: 0, c208_1p: 0, c120: 0 };
  const shareable = { c208_3p: 0, c208_1p: 0, c120: 0 };
  for (const { item } of countedLoads()) {
    const type = loadType(item, horizon);
    if (item.dedicated) needs[type]++;
    else shareable[type]++;
  }
  for (const type of Object.keys(shareable)) {
    if (shareable[type] > 0) needs[type]++;
  }
  return { needs, shareable };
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

// Make the circuit mix exactly what the loads need, adding conductor sets (or
// moving to a larger subpanel) if the current limit can't carry it.
function applyInventoryMix() {
  const { needs } = inventoryNeeds(state.planFor);
  if (planningForSubpanel()) {
    const min = minSubpanelFor(needs);
    if (!min) {
      showTemporaryWarning('Too many circuits for one subpanel',
        `These loads don't fit ${aSpace(SUBPANEL_SPACES[SUBPANEL_SPACES.length - 1])} panel. The mix was not changed.`);
      scrollToSection('mixSection');
      return;
    }
    hideWarning();
    const grew = min > state.panelSpaces;
    if (grew) state.panelSpaces = min;
    state.circuits = { ...needs };
    updateAll();
    showShareToast(`Circuit mix set to ${describeMix(needs)}.${grew ? ` Subpanel enlarged to ${min} spaces to fit.` : ''}`);
    return;
  }
  const minSets = minSetsFor(needs, state.mwbc);
  if (minSets > 12) {
    showTemporaryWarning('Too many circuits for one branch pull',
      `These loads need ${minSets} conductor sets; one EMT pull carries up to 12. The mix was not changed. Turn on MWBC, or fit the circuits to a subpanel size instead.`);
    scrollToSection('mixSection');
    return;
  }
  hideWarning();
  state.circuits = { ...needs };
  let note = '';
  if (minSets > state.sets) {
    note = ` Added conductor sets to fit: now ${minSets}.`;
    state.sets = minSets;
    state.selectedEmtTrade = null;
  }
  updateAll();
  showShareToast(`Circuit mix set to ${describeMix(needs)}.${note}`);
}

function applyInventoryMinimums() {
  const { needs } = inventoryNeeds(state.planFor);
  document.getElementById('permFilterMin3P').value = needs.c208_3p;
  document.getElementById('permFilterMin1P').value = needs.c208_1p;
  document.getElementById('permFilterMin120').value = needs.c120;
  onPermFilterChange();
  scrollToSection('permutationsSection');
}

// Assign each unassigned load to a circuit of the voltage it needs (now or
// later): dedicated loads to an empty circuit, shareable loads alongside other
// shareable loads first, then to an empty circuit.
function autoAssignLoads() {
  let assigned = 0;
  let unplaced = 0;
  for (const { item } of countedLoads()) {
    if (item.assign) continue;
    const type = loadType(item, state.planFor);
    const count = state.circuits[type];
    const occupants = n => itemsOnCircuit(type, n).map(o => o.item);
    let target = null;
    if (!item.dedicated) {
      let fewest = Infinity;
      for (let n = 1; n <= count; n++) {
        const on = occupants(n);
        if (on.length > 0 && on.every(o => !o.dedicated) && on.length < fewest) {
          target = n;
          fewest = on.length;
        }
      }
    }
    if (target === null) {
      for (let n = 1; n <= count; n++) {
        if (occupants(n).length === 0) { target = n; break; }
      }
    }
    if (target === null) {
      unplaced++;
    } else {
      item.assign = { type, n: target };
      assigned++;
    }
  }
  updateAll();
  showShareToast(unplaced
    ? `Assigned ${assigned} load${assigned === 1 ? '' : 's'}; ${unplaced} had no free circuit of the right voltage. Add circuits, then try again.`
    : assigned ? `Assigned ${assigned} load${assigned === 1 ? '' : 's'}.` : 'Every counted load is already assigned.');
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
    <button type="button" onclick="setPlanFor('${value}')" aria-pressed="${horizon === value}"
      class="px-2.5 py-1 font-bold transition ${horizon === value ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'}">${label}</button>`;
  const chip = type => `<span class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 font-mono ${CIRCUIT_TYPES[type].text}">
      <span class="text-base font-bold">${needs[type]}</span>× ${CIRCUIT_TYPES[type].short}</span>`;

  box.className = 'p-3.5 rounded-xl bg-slate-950 border border-sky-500/30 space-y-3 text-xs';
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="font-bold text-sky-300">What these loads need</div>
      <div class="flex flex-wrap items-center gap-3">
        <div class="inline-flex rounded-lg overflow-hidden border border-slate-700 text-[11px]" role="group" aria-label="Plan circuits for">
          ${toggle('now', 'Now')}${toggle('later', 'Later')}
        </div>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
          <input type="checkbox" ${state.includeOptional ? 'checked' : ''} onchange="setIncludeOptional(this.checked)" class="accent-amber-500" />
          Include optional loads
        </label>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      ${CIRCUIT_TYPE_ORDER.map(chip).join('')}
      <span class="text-[11px] text-slate-400 font-mono">→ ${slots} breaker spaces (${minPanelFor(needs, state.mwbc)}-space panel) • ${minSets > 12 ? `${minSets} sets: too many for one pull` : `${minSets} conductor set${minSets === 1 ? '' : 's'} as branch pulls`}</span>
    </div>
    <p class="text-[11px] text-slate-400">
      One circuit per dedicated load${pooled.length ? `; ${pooled.join(' and ')} loads share one circuit${pooled.length > 1 ? ' per voltage' : ''} (add more if they run at the same time)` : ''}.
      ${differs ? `${other === 'later' ? 'Later' : 'Now'} it would be ${describeMix(otherNeeds)}.` : `Same ${other} as ${horizon}.`}
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" onclick="applyInventoryMix()" ${matches ? 'disabled' : ''}
        class="${NEEDS_BTN} ${matches ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 cursor-default' : 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-400'}">
        ${matches ? '✓ Circuit mix matches' : 'Set circuit mix to this'}</button>
      <button type="button" onclick="applyInventoryMinimums()" class="${NEEDS_BTN} bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700">
        Find mixes with at least this ↓</button>
      <button type="button" onclick="autoAssignLoads()" ${unassigned ? '' : 'disabled'}
        class="${NEEDS_BTN} bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed">
        ${unassigned ? `Assign ${unassigned} unassigned load${unassigned === 1 ? '' : 's'}` : 'All loads assigned'}</button>
    </div>`;

  // Hints beside the circuit counters in step 2
  CIRCUIT_TYPE_ORDER.forEach((type, i) => {
    const hint = hints[i];
    const have = state.circuits[type];
    const need = needs[type];
    hint.classList.remove('hidden');
    hint.className = `text-[11px] font-mono mt-0.5 ${have < need ? 'text-amber-300' : 'text-emerald-300'}`;
    hint.textContent = have < need
      ? `Loads need ${need} (${horizon}): ${need - have} short`
      : `Loads need ${need} (${horizon}) ✓${have > need ? ` • ${have - need} spare` : ''}`;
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

function assignmentOptions(item, index) {
  const current = item.assign ? `${item.assign.type}:${item.assign.n}` : '';
  let html = `<option value="" ${current ? '' : 'selected'}>Unassigned</option>`;

  for (const type of CIRCUIT_TYPE_ORDER) {
    const count = state.circuits[type];
    const isOrphan = item.assign && item.assign.type === type && item.assign.n > count;
    if (count === 0 && !isOrphan) continue;

    html += `<optgroup label="${CIRCUIT_TYPES[type].long} circuits">`;
    for (let n = 1; n <= count; n++) {
      const value = `${type}:${n}`;
      const occupants = itemsOnCircuit(type, n)
        .filter(o => o.index !== index)
        .map(o => itemDisplayName(o.item, o.index));
      const suffix = occupants.length ? ` — ${occupants.join(', ')}` : '';
      html += `<option value="${value}" ${value === current ? 'selected' : ''}>${escapeHtml(circuitLabel(type, n) + suffix)}</option>`;
    }
    if (isOrphan) {
      html += `<option value="${current}" selected>${escapeHtml(circuitLabel(type, item.assign.n))} (removed)</option>`;
    }
    html += '</optgroup>';
  }
  return html;
}

const INV_SELECT_CLASS = 'w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-slate-200 font-mono text-[11px]';

function renderInventory() {
  const tbody = document.getElementById('inventoryTableBody');
  const items = state.inventory;

  const evaluations = items.map(evaluateInventoryItem);
  const unassigned = items.filter(i => !i.assign).length;
  const requiredUnassigned = items.filter(i => !i.assign && i.required).length;
  const problems = evaluations.filter(e => e.level === 'error').length;
  const required = items.filter(i => i.required).length;

  document.getElementById('inventorySummary').textContent = items.length === 0
    ? 'No loads yet'
    : `${items.length} load${items.length === 1 ? '' : 's'} (${required} required) • ${unassigned} unassigned` +
      (requiredUnassigned ? ` (${requiredUnassigned} required)` : '') +
      ` • ${problems} problem${problems === 1 ? '' : 's'}`;
  document.getElementById('inventorySummary').className =
    `text-xs font-mono px-3 py-1 rounded-xl bg-slate-950 border ${problems ? 'border-rose-500/50 text-rose-300' : requiredUnassigned ? 'border-amber-500/40 text-amber-300' : 'border-slate-700 text-slate-300'}`;
  document.getElementById('inventoryAddBtn').disabled = items.length >= INVENTORY_LIMITS.maxItems;
  renderInventoryNeeds();

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="py-6 px-4 text-center text-slate-400">
      Add your tools, outlets and equipment. The planner then works out the circuits they need, or set the circuit mix by hand below.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map((item, i) => {
    const ev = evaluations[i];
    return `
      <tr class="align-top">
        <td class="py-2 px-2 min-w-[11rem]">
          <input type="text" value="${escapeHtml(item.name)}" maxlength="${INVENTORY_LIMITS.maxName}"
            placeholder="e.g. Table saw" aria-label="Load name"
            data-inv-name="${i}"
            oninput="setInventoryName(${i}, this.value)" onchange="updateAll()"
            class="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-slate-100 text-xs" />
        </td>
        <td class="py-2 px-2 min-w-[6.5rem]">
          <select aria-label="Voltage now" onchange="updateInventoryItem(${i}, 'now', this.value)" class="${INV_SELECT_CLASS}">
            ${typeOptions(item.now, false)}
          </select>
        </td>
        <td class="py-2 px-2 min-w-[7.5rem]">
          <select aria-label="Voltage later" onchange="updateInventoryItem(${i}, 'future', this.value)" class="${INV_SELECT_CLASS}">
            ${typeOptions(item.future, true)}
          </select>
        </td>
        <td class="py-2 px-2 min-w-[6.5rem]">
          <select aria-label="Required or optional" onchange="updateInventoryItem(${i}, 'required', this.value)" class="${INV_SELECT_CLASS}">
            <option value="1" ${item.required ? 'selected' : ''}>Required</option>
            <option value="0" ${item.required ? '' : 'selected'}>Optional</option>
          </select>
        </td>
        <td class="py-2 px-2 min-w-[7rem]">
          <select aria-label="Dedicated or shareable circuit" onchange="updateInventoryItem(${i}, 'dedicated', this.value)" class="${INV_SELECT_CLASS}">
            <option value="1" ${item.dedicated ? 'selected' : ''}>Dedicated</option>
            <option value="0" ${item.dedicated ? '' : 'selected'}>Shareable</option>
          </select>
        </td>
        <td class="py-2 px-2 min-w-[10rem]">
          <select aria-label="Assigned circuit" onchange="updateInventoryItem(${i}, 'assign', this.value)" class="${INV_SELECT_CLASS}">
            ${assignmentOptions(item, i)}
          </select>
        </td>
        <td class="py-2 px-2 min-w-[10rem]">
          <span class="inline-block text-[11px] font-mono px-2 py-1 rounded border ${STATUS_STYLES[ev.level]}">${escapeHtml(ev.text)}</span>
        </td>
        <td class="py-2 px-2 text-right">
          <button type="button" onclick="removeInventoryItem(${i})" aria-label="Remove ${escapeHtml(itemDisplayName(item, i))}"
            class="w-7 h-7 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-slate-300 hover:text-rose-200 transition">×</button>
        </td>
      </tr>
    `;
  }).join('');
}

function addInventoryItem() {
  if (state.inventory.length >= INVENTORY_LIMITS.maxItems) return;
  state.inventory.push(newInventoryItem());
  updateAll();
  const input = document.querySelector(`[data-inv-name="${state.inventory.length - 1}"]`);
  if (input) input.focus();
}

function removeInventoryItem(index) {
  state.inventory.splice(index, 1);
  updateAll();
}

// Typing in a name only updates state and the URL; the page re-renders
// when the field loses focus, so the cursor isn't lost mid-word.
function setInventoryName(index, value) {
  state.inventory[index].name = value.slice(0, INVENTORY_LIMITS.maxName);
  syncUrlFromState();
}

function updateInventoryItem(index, field, value) {
  const item = state.inventory[index];
  if (field === 'now') item.now = value;
  else if (field === 'future') item.future = value || null;
  else if (field === 'required') item.required = value === '1';
  else if (field === 'dedicated') item.dedicated = value === '1';
  else if (field === 'assign') {
    const [type, n] = value.split(':');
    item.assign = value && CIRCUIT_TYPES[type] ? { type, n: parseInt(n, 10) } : null;
  }
  updateAll();
}

// ---- Compact encoding for share links -------------------------------------
// Each item becomes [name, now, future, flags, assignment] with one-letter
// type codes, then the list is JSON + base64url encoded into the `inv` param.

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
    item.assign ? `${TYPE_TO_CODE[item.assign.type]}${item.assign.n}` : ''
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
  for (const row of rows.slice(0, INVENTORY_LIMITS.maxItems)) {
    if (!Array.isArray(row)) continue;
    const [name, now, future, flags, assign] = row;
    const nowType = CODE_TO_TYPE[now];
    if (!nowType) continue;

    const item = newInventoryItem();
    item.name = typeof name === 'string' ? name.slice(0, INVENTORY_LIMITS.maxName) : '';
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
  }
  return items;
}
