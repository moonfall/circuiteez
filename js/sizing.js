// Feeder & EMT sizing: subpanel feeder conductor sizing, and how many
// conductors of each size fit in each EMT trade size.
//
// ─── Reference data: CHECK THESE AGAINST YOUR CEC EDITION ────────────────────
// Copper conductors, T90 Nylon (THHN-type) insulation.
//   areaMm2    Conductor cross-section incl. insulation (CEC Table 10A / NEC Ch.9 Table 5)
//   amp60/75/90  Allowable ampacity, not more than 3 conductors in raceway, 30 °C ambient
//              (CEC Table 2; values here match NEC Table 310.16, which the
//              CEC copper column has tracked in recent editions; not confirmed
//              against the CSA text)
//   ohmPerKm   Approximate DC resistance at 75 °C (NEC Ch.9 Table 8, uncoated copper),
//              used only for the voltage-drop estimate
const CONDUCTORS = [
  { size: '14',  areaMm2: 6.26,   amp60: 15,  amp75: 20,  amp90: 25,  ohmPerKm: 10.1 },
  { size: '12',  areaMm2: 8.55,   amp60: 20,  amp75: 25,  amp90: 30,  ohmPerKm: 6.33 },
  { size: '10',  areaMm2: 13.61,  amp60: 30,  amp75: 35,  amp90: 40,  ohmPerKm: 3.97 },
  { size: '8',   areaMm2: 23.61,  amp60: 40,  amp75: 50,  amp90: 55,  ohmPerKm: 2.51 },
  { size: '6',   areaMm2: 32.71,  amp60: 55,  amp75: 65,  amp90: 75,  ohmPerKm: 1.61 },
  { size: '4',   areaMm2: 53.16,  amp60: 70,  amp75: 85,  amp90: 95,  ohmPerKm: 1.01 },
  { size: '3',   areaMm2: 62.77,  amp60: 85,  amp75: 100, amp90: 115, ohmPerKm: 0.804 },
  { size: '2',   areaMm2: 74.71,  amp60: 95,  amp75: 115, amp90: 130, ohmPerKm: 0.636 },
  { size: '1',   areaMm2: 100.77, amp60: 110, amp75: 130, amp90: 145, ohmPerKm: 0.505 },
  { size: '1/0', areaMm2: 119.68, amp60: 125, amp75: 150, amp90: 170, ohmPerKm: 0.400 },
  { size: '2/0', areaMm2: 143.42, amp60: 145, amp75: 175, amp90: 195, ohmPerKm: 0.317 },
  { size: '3/0', areaMm2: 172.84, amp60: 165, amp75: 200, amp90: 225, ohmPerKm: 0.251 },
  { size: '4/0', areaMm2: 208.84, amp60: 195, amp75: 230, amp90: 260, ohmPerKm: 0.199 }
];

// Copper bonding conductor size from the ampacity of the largest ungrounded
// conductor (CEC Table 16 / 16A method since 2006): [max ampacity, size]
const BONDING_BY_AMPACITY = [
  [20, '14'], [30, '12'], [40, '10'], [60, '10'], [100, '8'],
  [200, '6'], [300, '4'], [400, '3']
];

// Raceway fill limits by number of conductors (CEC Table 8)
function emtFillLimitPct(count) {
  if (count === 1) return 53;
  if (count === 2) return 31;
  return 40;
}

const FEEDER_BREAKERS = [30, 40, 50, 60, 70, 80, 90, 100, 125, 150, 175, 200, 225];
const SYSTEM_VOLTS = 208; // line-to-line, 120/208V 3Ø wye
const TABLE_5C_FOUR_TO_SIX = 0.8; // correction factor for 4–6 current-carrying conductors
// ──────────────────────────────────────────────────────────────────────────────

const FEEDER_DEFAULTS = { amps: 100, lengthM: 30, termC: 75, loadA: null, neutralCcc: false, maxVdPct: 3 };

function conductorBySize(size) {
  return CONDUCTORS.find(c => c.size === size);
}

function awgLabel(size) {
  return size.includes('/') ? `${size} AWG` : `#${size} AWG`;
}

function ampacityAt(conductor, termC) {
  return termC === 60 ? conductor.amp60 : conductor.amp75;
}

function bondingSizeFor(ampacity) {
  const row = BONDING_BY_AMPACITY.find(([max]) => ampacity <= max);
  return row ? row[1] : null;
}

// Largest number of identical conductors that fit in an EMT size
function maxConductorsInEmt(areaMm2, emt) {
  const n40 = Math.floor((emt.totalAreaMm2 * 0.40) / areaMm2);
  if (n40 >= 3) return n40;
  if (2 * areaMm2 <= emt.totalAreaMm2 * 0.31) return 2;
  if (areaMm2 <= emt.totalAreaMm2 * 0.53) return 1;
  return 0;
}

// Smallest EMT size for a set of conductor areas, with the fill it reaches
function minEmtFor(areas) {
  const total = areas.reduce((sum, a) => sum + a, 0);
  const limit = emtFillLimitPct(areas.length) / 100;
  const emt = EMT_SIZES.find(e => total <= e.totalAreaMm2 * limit);
  return emt ? { emt, fillPct: (total / emt.totalAreaMm2) * 100, wireAreaMm2: total } : null;
}

// Three-phase voltage drop as a percentage of 208V
function voltageDropPct(conductor, loadA, lengthM) {
  const volts = Math.sqrt(3) * loadA * conductor.ohmPerKm * (lengthM / 1000);
  return (volts / SYSTEM_VOLTS) * 100;
}

// Size a 3Ø 4-wire feeder (3 hots + full-size neutral + bond) for one breaker rating
function sizeFeeder({ amps, lengthM, termC, loadA, neutralCcc, maxVdPct }) {
  const load = loadA || amps * 0.8;
  const derate = neutralCcc ? TABLE_5C_FOUR_TO_SIX : 1;

  const ampacityIdx = CONDUCTORS.findIndex(c =>
    c.size !== '14' && ampacityAt(c, termC) >= amps && c.amp90 * derate >= amps);
  if (ampacityIdx === -1) {
    return { amps, load, derate, error: `Needs larger than 4/0 AWG copper (or parallel runs) at the ${termC} °C column` };
  }

  let chosenIdx = ampacityIdx;
  while (chosenIdx < CONDUCTORS.length && voltageDropPct(CONDUCTORS[chosenIdx], load, lengthM) > maxVdPct) {
    chosenIdx++;
  }
  const vdLimited = chosenIdx >= CONDUCTORS.length;
  if (vdLimited) chosenIdx = CONDUCTORS.length - 1;

  const byAmpacity = CONDUCTORS[ampacityIdx];
  const phase = CONDUCTORS[chosenIdx];
  const phaseAmpacity = ampacityAt(phase, termC);
  const bondSize = bondingSizeFor(phaseAmpacity);
  const bond = conductorBySize(bondSize);
  const fit = minEmtFor([phase.areaMm2, phase.areaMm2, phase.areaMm2, phase.areaMm2, bond.areaMm2]);

  return {
    amps, load, derate,
    byAmpacity,
    phase,
    phaseAmpacity,
    upsizedForVd: chosenIdx > ampacityIdx,
    vdLimited,
    vdPct: voltageDropPct(phase, load, lengthM),
    bond,
    fit
  };
}

// Largest same-size feeder (4 conductors + matching bond) that fits each EMT size
function largestFeederFor(emt, termC) {
  let best = null;
  for (const c of CONDUCTORS) {
    if (c.size === '14') continue;
    const bond = conductorBySize(bondingSizeFor(ampacityAt(c, termC)));
    const total = 4 * c.areaMm2 + bond.areaMm2;
    if (total <= emt.totalAreaMm2 * 0.40) best = { conductor: c, bond, ampacity: ampacityAt(c, termC) };
  }
  return best;
}

// Full branch sets (3 hots + 1 neutral) of one size, plus one bond, that fit
function maxBranchSets(emt, size) {
  const c = conductorBySize(size);
  return Math.max(0, Math.floor((emt.totalAreaMm2 * 0.40 - c.areaMm2) / (4 * c.areaMm2)));
}

// ─── Rendering ────────────────────────────────────────────────────────────────

const SIZING_SELECT_CLASS = 'w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono text-xs';

function renderSizingControls() {
  const f = state.feeder;
  document.getElementById('feederAmps').innerHTML = FEEDER_BREAKERS
    .map(a => `<option value="${a}" ${a === f.amps ? 'selected' : ''}>${a} A 3-pole</option>`).join('');
  document.getElementById('feederTerm').value = String(f.termC);
  document.getElementById('feederMaxVd').value = String(f.maxVdPct);
  document.getElementById('feederLength').value = f.lengthM;
  document.getElementById('feederLoad').value = f.loadA === null ? '' : f.loadA;
  document.getElementById('feederLoad').placeholder = `Auto: ${Math.round(f.amps * 0.8)} A (80%)`;
  document.getElementById('feederNeutralCcc').checked = f.neutralCcc;
}

function sizingCard(label, value, sub, tone = 'text-white') {
  return `
    <div class="bg-slate-950 border border-slate-800 rounded-xl p-3.5">
      <div class="text-[11px] text-slate-400">${label}</div>
      <div class="text-lg font-bold font-mono ${tone} mt-0.5">${value}</div>
      <div class="text-[11px] text-slate-400 mt-1 leading-snug">${sub}</div>
    </div>`;
}

function renderFeederResult(result) {
  const f = state.feeder;
  const box = document.getElementById('feederResult');
  if (result.error) {
    box.innerHTML = `<div class="p-4 rounded-xl bg-rose-950/60 border border-rose-600/60 text-xs text-rose-200">${result.error}.</div>`;
    return;
  }

  const { phase, byAmpacity, bond, fit } = result;
  const vdTone = result.vdPct <= f.maxVdPct ? 'text-emerald-300' : 'text-rose-300';
  const phaseSub = result.upsizedForVd
    ? `Upsized from ${awgLabel(byAmpacity.size)} to keep voltage drop ≤ ${f.maxVdPct}%`
    : `${result.phaseAmpacity} A at ${f.termC} °C ≥ ${f.amps} A breaker` +
      (result.derate < 1 ? ` • ${phase.amp90} A × 80% = ${Math.floor(phase.amp90 * 0.8)} A derated` : '');

  box.innerHTML = `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      ${sizingCard('Phase conductors (×3)', `${awgLabel(phase.size)} Cu`, phaseSub, 'text-amber-300')}
      ${sizingCard('Neutral (×1) + Bond (×1)', `${awgLabel(phase.size)} + ${awgLabel(bond.size)}`,
        `Full-size neutral • bond from ${result.phaseAmpacity} A conductor ampacity (Table 16)`, 'text-sky-300')}
      ${sizingCard('Min EMT (5 conductors)', fit ? `${fit.emt.trade} (${fit.emt.metric})` : 'Over 3"',
        fit ? `${fit.fillPct.toFixed(1)}% fill of 40% max • ${fit.wireAreaMm2.toFixed(0)} mm² of wire` : 'Larger than this tool covers', 'text-emerald-300')}
      ${sizingCard('Voltage drop', `${result.vdPct.toFixed(2)}%`,
        `${f.lengthM} m at ${result.load.toFixed(0)} A ${f.loadA ? '(your load)' : '(80% of breaker)'} • limit ${f.maxVdPct}%` +
        (result.vdLimited ? ' • still over limit at 4/0' : ''), vdTone)}
    </div>`;
}

function renderFeederOptions() {
  const f = state.feeder;
  document.getElementById('feederOptionsBody').innerHTML = FEEDER_BREAKERS.map(amps => {
    const r = sizeFeeder({ ...f, amps, loadA: f.loadA });
    const selected = amps === f.amps;
    const rowClass = selected ? 'bg-amber-500/15' : 'hover:bg-slate-800/60 cursor-pointer';
    if (r.error) {
      return `<tr class="${rowClass}" onclick="setFeederField('amps', ${amps})">
        <td class="py-2 px-3 font-bold text-slate-200">${amps} A</td>
        <td colspan="5" class="py-2 px-3 text-rose-300">${r.error}</td></tr>`;
    }
    const vdTone = r.vdPct <= f.maxVdPct ? 'text-emerald-300' : 'text-rose-300';
    return `
      <tr class="${rowClass} transition" onclick="setFeederField('amps', ${amps})">
        <td class="py-2 px-3 font-bold text-slate-200">${amps} A</td>
        <td class="py-2 px-3 text-amber-300 font-semibold">${awgLabel(r.phase.size)}${r.upsizedForVd ? ` <span class="text-[10px] text-slate-400">(${awgLabel(r.byAmpacity.size)} by ampacity)</span>` : ''}</td>
        <td class="py-2 px-3 text-sky-300">${awgLabel(r.bond.size)}</td>
        <td class="py-2 px-3 text-emerald-300">${r.fit ? `${r.fit.emt.trade} (${r.fit.emt.metric})` : '> 3"'}</td>
        <td class="py-2 px-3 text-slate-300">${r.fit ? `${r.fit.fillPct.toFixed(1)}%` : '—'}</td>
        <td class="py-2 px-3 ${vdTone}">${r.vdPct.toFixed(2)}%</td>
      </tr>`;
  }).join('');
}

function renderEmtCapacity() {
  const termC = state.feeder.termC;
  document.getElementById('emtCapacityHead').innerHTML = `
    <tr>
      <th class="py-2.5 px-3 sticky left-0 bg-slate-950">Conductor</th>
      ${EMT_SIZES.map(e => `<th class="py-2.5 px-3 text-center">${e.trade}<div class="text-[10px] normal-case text-slate-500">${e.metric}</div></th>`).join('')}
    </tr>`;

  const cell = (text, tone = 'text-slate-200') => `<td class="py-2 px-3 text-center ${tone}">${text}</td>`;
  const rows = [];

  rows.push(`<tr class="bg-amber-500/10">
    <td class="py-2 px-3 font-semibold text-amber-300 sticky left-0 bg-slate-900">Largest 3Ø feeder<div class="text-[10px] font-normal text-slate-400">3H + N + bond, ${termC} °C</div></td>
    ${EMT_SIZES.map(e => {
      const best = largestFeederFor(e, termC);
      return cell(best ? `${awgLabel(best.conductor.size)}<div class="text-[10px] text-slate-400">≤ ${best.ampacity} A</div>` : '—', best ? 'text-amber-300' : 'text-slate-600');
    }).join('')}
  </tr>`);

  for (const size of ['12', '10']) {
    rows.push(`<tr class="bg-sky-500/5">
      <td class="py-2 px-3 font-semibold text-sky-300 sticky left-0 bg-slate-900">${awgLabel(size)} branch sets<div class="text-[10px] font-normal text-slate-400">3H + N each, + 1 bond</div></td>
      ${EMT_SIZES.map(e => { const n = maxBranchSets(e, size); return cell(n || '—', n ? 'text-sky-300' : 'text-slate-600'); }).join('')}
    </tr>`);
  }

  for (const c of CONDUCTORS) {
    rows.push(`<tr>
      <td class="py-2 px-3 text-slate-300 sticky left-0 bg-slate-900">${awgLabel(c.size)} <span class="text-[10px] text-slate-500">${c.areaMm2} mm²</span></td>
      ${EMT_SIZES.map(e => { const n = maxConductorsInEmt(c.areaMm2, e); return cell(n || '—', n ? 'text-slate-200' : 'text-slate-600'); }).join('')}
    </tr>`);
  }
  document.getElementById('emtCapacityBody').innerHTML = rows.join('');
}

function renderAmpacityReference() {
  document.getElementById('ampacityRefBody').innerHTML = CONDUCTORS.map(c => `
    <tr>
      <td class="py-1.5 px-3 text-slate-200">${awgLabel(c.size)}</td>
      <td class="py-1.5 px-3 text-right text-slate-300">${c.amp60}</td>
      <td class="py-1.5 px-3 text-right text-slate-300">${c.amp75}</td>
      <td class="py-1.5 px-3 text-right text-slate-300">${c.amp90}</td>
      <td class="py-1.5 px-3 text-right text-slate-400">${c.areaMm2}</td>
      <td class="py-1.5 px-3 text-right text-slate-400">${c.ohmPerKm}</td>
    </tr>`).join('');
}

function renderSizing() {
  renderSizingControls();
  renderFeederResult(sizeFeeder(state.feeder));
  renderFeederOptions();
  renderEmtCapacity();
  renderAmpacityReference();
}

function setFeederField(field, raw) {
  const f = state.feeder;
  if (field === 'amps') {
    const a = parseInt(raw, 10);
    if (FEEDER_BREAKERS.includes(a)) f.amps = a;
  } else if (field === 'termC') {
    f.termC = raw === '60' ? 60 : 75;
  } else if (field === 'maxVdPct') {
    const v = parseFloat(raw);
    if ([2, 3, 5].includes(v)) f.maxVdPct = v;
  } else if (field === 'lengthM') {
    const v = parseFloat(raw);
    if (v > 0 && v <= 500) f.lengthM = Math.round(v * 10) / 10;
  } else if (field === 'loadA') {
    const v = parseFloat(raw);
    f.loadA = v > 0 && v <= 400 ? Math.round(v) : null;
  } else if (field === 'neutralCcc') {
    f.neutralCcc = !!raw;
  }
  updateAll();
}
