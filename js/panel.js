// What limits the circuit mix: the conductor sets in a branch pull, or the
// breaker spaces in a workshop subpanel. Also lays breakers out in a panel.
//
// Panel fit is about positions, not just the total: a 2- or 3-pole breaker
// needs adjacent spaces on one side, so nine 2-pole breakers (18 spaces) do
// not fit an 18-space panel, which has 9 spaces a side.

const SUBPANEL_SPACES = [12, 18, 20, 24, 30, 42];
const DEFAULT_SUBPANEL_SPACES = 24;
const MAX_SETS = 12;

function planningForSubpanel() {
  return state.fitTo === 'panel';
}

// How many of the 3-pole and 2-pole breakers go on the left side so that both
// sides fit, as evenly as possible; null if they can't fit. Single-pole
// breakers fill whatever is left.
function splitBreakers(threes, twos, ones, spaces) {
  const rows = spaces / 2;
  if (threes * 3 + twos * 2 + ones > spaces) return null;
  let best = null;
  for (let a = 0; a <= threes; a++) {
    for (let b = 0; b <= twos; b++) {
      const left = a * 3 + b * 2;
      const right = (threes - a) * 3 + (twos - b) * 2;
      if (left > rows || right > rows) continue;
      const score = Math.abs(left - right) * 10 + Math.abs(2 * a - threes) + (left < right ? 0.5 : 0);
      if (!best || score < best.score) best = { threes: a, twos: b, score };
    }
  }
  return best;
}

// In a subpanel each 120V circuit can have its own neutral, so 120V circuits
// can always use single spaces even when MWBC is on.
function fitsSubpanel(circuits, spaces) {
  return splitBreakers(circuits.c208_3p, circuits.c208_1p, circuits.c120, spaces) !== null;
}

function minSubpanelFor(circuits) {
  return SUBPANEL_SPACES.find(n => fitsSubpanel(circuits, n)) || null;
}

// Smallest panel for a mix with its multi-wire groups kept on common-trip breakers
function minPanelFor(circuits, mwbc) {
  const groups = mwbc ? Math.floor(circuits.c120 / 3) : 0;
  const rest = circuits.c120 - groups * 3;
  const pair = mwbc && rest === 2 ? 1 : 0;
  return PANEL_SPACES.find(n => splitBreakers(
    circuits.c208_3p + groups, circuits.c208_1p + pair, pair ? 0 : rest, n)) || PANEL_SPACES[PANEL_SPACES.length - 1];
}

// Places breakers into the left and right sides, stacked from the top.
// Returns null if they don't all fit.
function layoutBreakers(breakers, spaces) {
  const count = poles => breakers.filter(b => b.poles === poles).length;
  const split = splitBreakers(count(3), count(2), count(1), spaces);
  if (!split) return null;
  const rows = spaces / 2;
  const sides = { left: [], right: [] };
  const used = { left: 0, right: 0 };
  const quota = {
    3: { left: split.threes, right: count(3) - split.threes },
    2: { left: split.twos, right: count(2) - split.twos }
  };
  const put = (side, b) => { sides[side].push(b); used[side] += b.poles; };
  for (const b of breakers.filter(x => x.poles > 1)) {
    const q = quota[b.poles];
    const side = q.left > 0 && (used.left <= used.right || q.right === 0) ? 'left' : q.right > 0 ? 'right' : 'left';
    q[side]--;
    put(side, b);
  }
  for (const b of breakers.filter(x => x.poles === 1)) {
    put(used.left < rows && used.left <= used.right || used.right >= rows ? 'left' : 'right', b);
  }
  return sides;
}

// Conductor sets shown for Option A. When planning for a subpanel, sets don't
// limit the mix, so Option A follows it with the fewest sets that carry it.
function effectiveSets() {
  return planningForSubpanel()
    ? Math.min(MAX_SETS, minSetsFor(state.circuits, state.mwbc))
    : state.sets;
}

// Every mix that fits the current limit. `used` is the share of it taken up.
function listValidMixes() {
  const mixes = [];
  const add = (c3p, c1p, c120, extra) => {
    if (c3p + c1p + c120 === 0) return;
    mixes.push({
      c3p, c1p, c120,
      totalCircuits: c3p + c1p + c120,
      hotsUsed: c3p * 3 + c1p * 2 + c120,
      neutralsUsed: state.mwbc ? Math.ceil(c120 / 3) : c120,
      slots: calculateBreakerSlots(c3p, c1p, c120, state.mwbc),
      ...extra
    });
  };

  if (planningForSubpanel()) {
    const spaces = state.panelSpaces;
    for (let c3p = 0; c3p * 3 <= spaces; c3p++) {
      for (let c1p = 0; c3p * 3 + c1p * 2 <= spaces; c1p++) {
        if (!splitBreakers(c3p, c1p, 0, spaces)) continue;
        const free = spaces - c3p * 3 - c1p * 2;
        // Any free space takes a 120V breaker, so a mix is full when none are left
        for (let c120 = 0; c120 <= free; c120++) {
          add(c3p, c1p, c120, { isMaxPacked: c120 === free, used: 1 - (free - c120) / spaces });
        }
      }
    }
    return mixes;
  }

  const hots = state.sets * 3;
  const neutrals = state.sets;
  const max120ByNeutrals = state.mwbc ? neutrals * 3 : neutrals;
  for (let c3p = 0; c3p * 3 <= hots; c3p++) {
    for (let c1p = 0; c3p * 3 + c1p * 2 <= hots; c1p++) {
      const free = hots - c3p * 3 - c1p * 2;
      const max120 = Math.min(free, max120ByNeutrals);
      for (let c120 = 0; c120 <= max120; c120++) {
        const spareHots = free - c120;
        const neutralsUsed = state.mwbc ? Math.ceil(c120 / 3) : c120;
        add(c3p, c1p, c120, {
          isMaxPacked: spareHots < 2 && c120 === max120,
          used: (hots - spareHots + neutralsUsed) / (hots + neutrals)
        });
      }
    }
  }
  return mixes;
}

// "a 24-space", "an 18-space"
function aSpace(n) {
  return `${n === 18 || n === 84 ? 'an' : 'a'} ${n}-space`;
}

function limitName() {
  return planningForSubpanel()
    ? `${aSpace(state.panelSpaces)} subpanel`
    : `${state.sets} conductor set${state.sets === 1 ? '' : 's'}`;
}

// ---- Choosing the limit -----------------------------------------------------

function setFitTo(mode) {
  if (mode === state.fitTo) return;
  hideWarning();
  if (mode === 'panel') {
    state.fitTo = 'panel';
  } else {
    // Carry the mix over rather than landing on a pull that can't hold it
    state.sets = Math.max(state.sets, effectiveSets());
    state.fitTo = 'sets';
  }
  state.selectedEmtTrade = null;
  updateAll();
}

function setPanelSpaces(n) {
  if (!SUBPANEL_SPACES.includes(n)) return;
  hideWarning();
  state.fitTo = 'panel';
  state.panelSpaces = n;
  state.selectedEmtTrade = null;
  updateAll();
}

const LIMIT_PILL = 'py-1.5 px-2.5 rounded-lg border font-mono text-xs transition';
const LIMIT_PILL_ON = 'bg-amber-500 text-slate-950 border-amber-400 font-bold';
const LIMIT_PILL_OFF = 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500';

function subpanelPills() {
  return `<div class="flex flex-wrap gap-1.5" role="group" aria-label="Subpanel spaces">${SUBPANEL_SPACES.map(n => {
    const on = planningForSubpanel() && state.panelSpaces === n;
    return `<button type="button" data-limit="panel-${n}" onclick="setPanelSpaces(${n})" aria-pressed="${on}"
      aria-label="${n}-space subpanel" class="${LIMIT_PILL} ${on ? LIMIT_PILL_ON : LIMIT_PILL_OFF}">${n}</button>`;
  }).join('')}</div>`;
}

function subpanelNote() {
  const used = calculateBreakerSlots(state.circuits.c208_3p, state.circuits.c208_1p, state.circuits.c120, state.mwbc);
  const min = minSubpanelFor(state.circuits);
  return `${used} of ${state.panelSpaces} spaces used • ` +
    (min ? `smallest that fits this mix: ${min}` : `this mix needs more than ${SUBPANEL_SPACES[SUBPANEL_SPACES.length - 1]} spaces`);
}

function limitControlHtml() {
  const panel = planningForSubpanel();
  const tab = (mode, label) => `<button type="button" data-limit="mode-${mode}" onclick="setFitTo('${mode}')" aria-pressed="${state.fitTo === mode}"
    class="px-2.5 py-1.5 font-bold transition ${state.fitTo === mode ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'}">${label}</button>`;

  let body;
  if (panel) {
    body = `${subpanelPills()}<div class="text-[11px] text-slate-400 w-full">${subpanelNote()}</div>`;
  } else {
    const min = minSetsFor(state.circuits, state.mwbc);
    const step = 'w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 font-bold text-slate-200 flex items-center justify-center transition';
    body = `<div class="flex items-center gap-1.5">
        <button type="button" data-limit="sets-down" onclick="adjustSets(-1)" aria-label="Decrease sets" class="${step}">−</button>
        <span class="w-16 text-center font-mono text-sm font-bold text-amber-300" aria-live="polite">${state.sets} Set${state.sets === 1 ? '' : 's'}</span>
        <button type="button" data-limit="sets-up" onclick="adjustSets(1)" aria-label="Increase sets" class="${step}">+</button>
        ${min !== state.sets && min <= MAX_SETS ? `<button type="button" data-limit="sets-min" onclick="useMinimumSets()"
          class="${LIMIT_PILL} bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40 font-bold">Use ${min}</button>` : ''}
      </div>
      <div class="text-[11px] text-slate-400 w-full">${state.sets * 3} hots, ${state.sets} neutrals • ${min > MAX_SETS
        ? `this mix needs ${min} sets, more than one pull can carry`
        : `minimum for this mix: ${min} set${min === 1 ? '' : 's'}`}</div>`;
  }
  return `<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span class="text-xs font-semibold text-slate-200">Fit circuits to</span>
      <div class="inline-flex rounded-lg overflow-hidden border border-slate-700 text-[11px]" role="group" aria-label="Fit circuits to">
        ${tab('sets', 'Conductor sets')}${tab('panel', 'Subpanel size')}
      </div>
      ${body}
    </div>`;
}

// The same control sits by the circuit counters and above the explorer, and
// the size picker again under Option B.
function renderLimitControls() {
  const focused = document.activeElement;
  const focusKey = focused && focused.dataset ? focused.dataset.limit : null;
  const focusBox = focusKey ? focused.closest('[data-limit-box]') : null;

  document.querySelectorAll('[data-limit-box="full"]').forEach(box => { box.innerHTML = limitControlHtml(); });
  document.getElementById('subpanelSizeControl').innerHTML = subpanelPills() +
    `<p class="text-[11px] text-slate-400 mt-2">${planningForSubpanel()
      ? `${subpanelNote()}. Step 1 lists every mix that fits this size.`
      : `Showing the smallest panel that fits your mix. Pick a size to plan around it: step 1 then lists every mix that fits it, whatever the conductor sets.`}
      Spaces only: check that the feeder below also carries the load.</p>`;

  if (focusBox) {
    const again = focusBox.querySelector(`[data-limit="${focusKey}"]`) || focusBox.querySelector('[data-limit]');
    if (again) again.focus({ preventScroll: true });
  }
}
