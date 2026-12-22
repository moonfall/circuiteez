// Permutation maps: one small grid per 208V 3Ø count (small multiples).
// Across: 208V 1Ø circuits. Up: 120V circuits. Every panel shares the same
// scale so they line up. A filled cell is a combination that fits, shaded by
// how much of the conductor bundle (or subpanel) it uses; a dot marks "full"
// (nothing else fits) and a white ring marks the current plan.

// One-hue amber ramp, low → high use (Tailwind amber 800 → 400). Checked with
// the palette validator's ordinal checks against the dark card surface:
// monotone lightness, visible steps, single hue, low end clears the surface.
const PERM_RAMP = ['#92400e', '#b45309', '#d97706', '#f59e0b', '#fbbf24'];
const PERM_SURFACE = '#0f172a';
const PERM_FULL_DOT = { fill: '#020617', stroke: '#fef3c7' };

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rampColor(t) {
  const x = Math.max(0, Math.min(1, t)) * (PERM_RAMP.length - 1);
  const i = Math.min(PERM_RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(PERM_RAMP[i]);
  const b = hexToRgb(PERM_RAMP[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
}

function tickStep(maxValue) {
  if (maxValue <= 8) return 1;
  if (maxValue <= 16) return 2;
  if (maxValue <= 30) return 5;
  return 10;
}

// Saved per render so the tooltip can describe any cell
let permChartContext = null;
let permGridsLast = null;

// Largest count of each circuit type among the mixes, for the chart scales
function mixExtents(mixes) {
  const top = key => mixes.reduce((m, p) => Math.max(m, p[key]), 0);
  return { max3p: top('c3p'), maxC1p: top('c1p'), max120: top('c120') };
}

function renderPermutationCharts(allValid, filters) {
  const container = document.getElementById('permChartsGrid');
  const { max3p, maxC1p, max120 } = mixExtents(allValid);
  const cols = maxC1p + 1;
  const rows = max120 + 1;

  const byKey = new Map(allValid.map(p => [`${p.c3p},${p.c1p},${p.c120}`, p]));
  const passesFilters = p => p.c3p >= filters.min3p && p.c1p >= filters.min1p && p.c120 >= filters.min120;
  permChartContext = { byKey, passesFilters };

  // Thousands of cells: only draw them while the section is open
  permGridsLast = { allValid, filters };
  if (!document.getElementById('permGridsDetails').open) {
    container.innerHTML = '';
    return;
  }

  const cell = Math.max(7, Math.min(18, Math.floor(200 / Math.max(cols, rows))));
  const left = 30;
  const bottom = 22;
  const top = 4;
  const right = 4;
  const width = left + cols * cell + right;
  const height = top + rows * cell + bottom;
  const xStep = tickStep(maxC1p);
  const yStep = tickStep(max120);

  const panels = [];
  for (let c3p = 0; c3p <= max3p; c3p++) {
    const fits = allValid.filter(p => p.c3p === c3p);
    const fullCount = fits.filter(p => p.isMaxPacked).length;
    const panelOutside = c3p < filters.min3p;

    let marks = '';
    let hits = '';
    for (let c1p = 0; c1p <= maxC1p; c1p++) {
      for (let c120 = 0; c120 <= max120; c120++) {
        const x = left + c1p * cell;
        const y = top + (max120 - c120) * cell;
        const p = byKey.get(`${c3p},${c1p},${c120}`);
        if (p) {
          const faded = !passesFilters(p);
          marks += `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="2"
            fill="${rampColor(p.used)}" opacity="${faded ? 0.25 : 1}" />`;
          if (p.isMaxPacked) {
            marks += `<circle cx="${x + cell / 2}" cy="${y + cell / 2}" r="${Math.max(1.6, cell * 0.17).toFixed(1)}"
              fill="${PERM_FULL_DOT.fill}" stroke="${PERM_FULL_DOT.stroke}" stroke-width="0.8" opacity="${faded ? 0.4 : 1}" />`;
          }
          const isCurrent = c3p === state.circuits.c208_3p && c1p === state.circuits.c208_1p && c120 === state.circuits.c120;
          if (isCurrent) {
            marks += `<rect x="${x + 0.75}" y="${y + 0.75}" width="${cell - 1.5}" height="${cell - 1.5}" rx="2.5"
              fill="none" stroke="#ffffff" stroke-width="1.5" />`;
          }
        } else {
          marks += `<circle cx="${x + cell / 2}" cy="${y + cell / 2}" r="0.9" fill="#334155" />`;
        }
        hits += `<rect class="perm-hit" x="${x}" y="${y}" width="${cell}" height="${cell}" fill="transparent"
          data-c3="${c3p}" data-c1="${c1p}" data-c120="${c120}" style="cursor:${p ? 'pointer' : 'default'}" />`;
      }
    }

    let axes = '';
    for (let v = 0; v <= maxC1p; v += xStep) {
      axes += `<text x="${left + v * cell + cell / 2}" y="${top + rows * cell + 10}" text-anchor="middle">${v}</text>`;
    }
    for (let v = 0; v <= max120; v += yStep) {
      axes += `<text x="${left - 4}" y="${top + (max120 - v) * cell + cell / 2 + 3}" text-anchor="end">${v}</text>`;
    }
    axes += `<text x="${left + (cols * cell) / 2}" y="${height - 2}" text-anchor="middle" class="perm-axis-title">208V 1Ø →</text>`;
    axes += `<text transform="translate(7 ${top + (rows * cell) / 2}) rotate(-90)" text-anchor="middle" class="perm-axis-title">120V →</text>`;

    panels.push(`
      <figure class="bg-slate-950 border ${c3p === state.circuits.c208_3p ? 'border-amber-500/60' : 'border-slate-800'} rounded-xl p-2.5 ${panelOutside ? 'opacity-40' : ''}">
        <figcaption class="flex items-baseline justify-between gap-2 px-0.5 pb-1.5">
          <span class="text-xs font-bold font-mono text-slate-100">${c3p}× 208V 3Ø</span>
          <span class="text-[10px] font-mono text-slate-400">${fits.length} fit • ${fullCount} full</span>
        </figcaption>
        <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" class="perm-svg block"
          role="img" aria-label="${c3p} three-phase circuits: ${fits.length} combinations fit, ${fullCount} full. See the table below for the list.">
          <g class="perm-axis">${axes}</g>
          <g>${marks}</g>
          <rect class="perm-hover" x="0" y="0" width="${cell}" height="${cell}" rx="2.5" fill="none" stroke="#e2e8f0" stroke-width="1" visibility="hidden" pointer-events="none" />
          <g>${hits}</g>
        </svg>
      </figure>`);
  }
  container.innerHTML = panels.join('');
}

function describePermCell(c3p, c1p, c120) {
  const ctx = permChartContext;
  const title = `${c3p}× 3Ø · ${c1p}× 208V 1Ø · ${c120}× 120V`;
  const p = ctx.byKey.get(`${c3p},${c1p},${c120}`);
  if (!p) {
    if (c3p + c1p + c120 === 0) return { title, lines: ['No circuits'] };
    const hots = c3p * 3 + c1p * 2 + c120;
    if (planningForSubpanel()) {
      return { title, lines: [hots > state.panelSpaces
        ? `Doesn't fit: needs ${hots} spaces (have ${state.panelSpaces})`
        : `Doesn't fit: ${hots} spaces, but not enough adjacent ones on each side`] };
    }
    const neutrals = state.mwbc ? Math.ceil(c120 / 3) : c120;
    const short = [];
    if (hots > state.sets * 3) short.push(`${hots} hots (have ${state.sets * 3})`);
    if (neutrals > state.sets) short.push(`${neutrals} neutrals (have ${state.sets})`);
    return { title, lines: [`Doesn't fit: needs ${short.join(' and ')}`] };
  }
  const used = Math.round(p.used * 100);
  const lines = planningForSubpanel()
    ? [`${p.slots} of ${state.panelSpaces} spaces used (${used}%)`]
    : [
        `${used}% of conductors used`,
        `Hots ${p.hotsUsed}/${state.sets * 3} · Neutrals ${p.neutralsUsed}/${state.sets} · ${p.slots} breaker slots`
      ];
  if (p.isMaxPacked) lines.push('Full: no other circuit fits');
  const isCurrent = c3p === state.circuits.c208_3p && c1p === state.circuits.c208_1p && c120 === state.circuits.c120;
  if (isCurrent) lines.push('Current plan');
  if (!ctx.passesFilters(p)) lines.push('Outside the minimum filters');
  lines.push('Click to make this your circuit mix');
  return { title, lines };
}

// Fill and place the shared tooltip for one combination
function showComboTooltip(c3p, c1p, c120, clientX, clientY) {
  const tip = document.getElementById('permChartTooltip');
  const { title, lines } = describePermCell(c3p, c1p, c120);
  tip.replaceChildren();
  const strong = document.createElement('div');
  strong.className = 'font-bold text-white';
  strong.textContent = title;
  tip.appendChild(strong);
  for (const line of lines) {
    const div = document.createElement('div');
    div.className = 'text-slate-300';
    div.textContent = line;
    tip.appendChild(div);
  }
  tip.classList.remove('hidden');

  const pad = 14;
  const rect = tip.getBoundingClientRect();
  let x = clientX + pad;
  let y = clientY + pad;
  if (x + rect.width > window.innerWidth - 8) x = clientX - rect.width - pad;
  if (y + rect.height > window.innerHeight - 8) y = clientY - rect.height - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}

function showPermTooltip(hit, clientX, clientY) {
  showComboTooltip(+hit.dataset.c3, +hit.dataset.c1, +hit.dataset.c120, clientX, clientY);
  const ring = hit.ownerSVGElement.querySelector('.perm-hover');
  ring.setAttribute('x', hit.getAttribute('x'));
  ring.setAttribute('y', hit.getAttribute('y'));
  ring.setAttribute('visibility', 'visible');
}

function hidePermTooltip() {
  document.getElementById('permChartTooltip').classList.add('hidden');
  document.querySelectorAll('#permChartsGrid .perm-hover').forEach(r => r.setAttribute('visibility', 'hidden'));
}

function initPermutationCharts() {
  const container = document.getElementById('permChartsGrid');
  document.getElementById('permGridsDetails').addEventListener('toggle', () => {
    if (permGridsLast) renderPermutationCharts(permGridsLast.allValid, permGridsLast.filters);
  });
  container.addEventListener('pointermove', e => {
    const hit = e.target.closest('.perm-hit');
    if (!hit) return hidePermTooltip();
    hidePermTooltip();
    showPermTooltip(hit, e.clientX, e.clientY);
  });
  container.addEventListener('pointerleave', hidePermTooltip);
  container.addEventListener('click', e => {
    const hit = e.target.closest('.perm-hit');
    if (!hit) return;
    const key = `${hit.dataset.c3},${hit.dataset.c1},${hit.dataset.c120}`;
    if (!permChartContext.byKey.has(key)) return;
    hidePermTooltip();
    loadPermutation(+hit.dataset.c3, +hit.dataset.c1, +hit.dataset.c120);
  });
}

// ─── Full-combinations line chart ────────────────────────────────────────────
// One line per 208V 3Ø count through only the full ("max-packed") mixes,
// running from top-left (all 120V) to bottom-right (all 208V 1Ø). The 3Ø
// counts are ordered, so the lines take steps of one amber hue (more 3Ø =
// brighter). Ramp checked with the palette validator's ordinal checks on the
// dark surface. Past five lines the steps are interpolated and sit closer
// together, so each line is also named at its start, in the legend and on hover.
const FRONTIER_RAMP = ['#a85a0c', '#cc7a10', '#eb9a1e', '#f9b84a', '#fdd38a'];
const FRONTIER_SURFACE = '#020617';
const FRONTIER_GREY = '#475569'; // parts of a line outside the minimum filters

// Portion [t0, t1] of the segment a→b (t from 0 to 1) that meets the 1Ø and
// 120V minimums, or null if none of it does. Along a line the 3Ø count is
// fixed, 1Ø circuits rise and 120V circuits fall, so the passing part is one
// unbroken stretch.
function passingSpan(a, b, filters) {
  let t0 = 0;
  let t1 = 1;
  const limit = (from, to, min) => {
    if (from === to) {
      if (from < min) t1 = -1; // whole segment fails
      return;
    }
    const t = (min - from) / (to - from);
    if (to > from) t0 = Math.max(t0, t); // rising: passes once past t
    else t1 = Math.min(t1, t);           // falling: passes until t
  };
  limit(a.c1p, b.c1p, filters.min1p);
  limit(a.c120, b.c120, filters.min120);
  return t0 < t1 ? [t0, t1] : null;
}
const frontierState = { points: [], last: null, highlighted: null };

function frontierColor(index, count) {
  const t = count <= 1 ? 1 : index / (count - 1);
  const x = t * (FRONTIER_RAMP.length - 1);
  const i = Math.min(FRONTIER_RAMP.length - 2, Math.floor(x));
  const a = hexToRgb(FRONTIER_RAMP[i]);
  const b = hexToRgb(FRONTIER_RAMP[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * (x - i))).join(',')})`;
}

function renderFrontierChart(allValid, filters) {
  frontierState.last = { allValid, filters };
  const wrap = document.getElementById('permFrontier');
  const legend = document.getElementById('permFrontierLegend');
  const ctx = permChartContext;
  const { max3p, maxC1p, max120 } = mixExtents(allValid);

  const W = Math.max(320, Math.floor(wrap.clientWidth || 720));
  const H = 380;
  const m = { left: 46, right: 20, top: 28, bottom: 42 };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;
  const sx = v => m.left + (maxC1p === 0 ? pw / 2 : (v / maxC1p) * pw);
  const sy = v => m.top + ph - (max120 === 0 ? 0 : (v / max120) * ph);

  // Gridlines and axes
  let grid = '';
  const xStep = tickStep(maxC1p);
  const yStep = tickStep(max120);
  for (let v = 0; v <= maxC1p; v += xStep) {
    grid += `<line x1="${sx(v)}" y1="${m.top}" x2="${sx(v)}" y2="${m.top + ph}" stroke="#1e293b" stroke-width="1" />`;
    grid += `<text x="${sx(v)}" y="${m.top + ph + 16}" text-anchor="middle">${v}</text>`;
  }
  for (let v = 0; v <= max120; v += yStep) {
    grid += `<line x1="${m.left}" y1="${sy(v)}" x2="${m.left + pw}" y2="${sy(v)}" stroke="#1e293b" stroke-width="1" />`;
    grid += `<text x="${m.left - 8}" y="${sy(v) + 3}" text-anchor="end">${v}</text>`;
  }
  grid += `<text x="${m.left + pw / 2}" y="${H - 6}" text-anchor="middle" class="perm-axis-title">208V 1Ø circuits →</text>`;
  grid += `<text transform="translate(12 ${m.top + ph / 2}) rotate(-90)" text-anchor="middle" class="perm-axis-title">120V circuits →</text>`;

  // Series
  const seriesCount = max3p + 1;
  const points = [];
  const placedLabels = [];
  let seriesSvg = '';
  let legendHtml = '';
  for (let c3p = 0; c3p <= max3p; c3p++) {
    const color = frontierColor(c3p, seriesCount);
    const pts = allValid.filter(p => p.c3p === c3p && p.isMaxPacked).sort((a, b) => a.c1p - b.c1p);
    const outside = c3p < filters.min3p;
    if (pts.length === 0) continue;

    // Whole line in grey, then the parts that meet every minimum in colour on
    // top, split exactly where a segment crosses a minimum.
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.c1p).toFixed(1)},${sy(p.c120).toFixed(1)}`).join(' ');
    let marks = `<path d="${path}" fill="none" stroke="${FRONTIER_GREY}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />`;
    if (!outside) {
      for (let i = 1; i < pts.length; i++) {
        const span = passingSpan(pts[i - 1], pts[i], filters);
        if (!span) continue;
        const [t0, t1] = span;
        const at = (t, key) => pts[i - 1][key] + (pts[i][key] - pts[i - 1][key]) * t;
        marks += `<line x1="${sx(at(t0, 'c1p')).toFixed(1)}" y1="${sy(at(t0, 'c120')).toFixed(1)}"
          x2="${sx(at(t1, 'c1p')).toFixed(1)}" y2="${sy(at(t1, 'c120')).toFixed(1)}"
          stroke="${color}" stroke-width="2" stroke-linecap="round" />`;
      }
    }
    for (const p of pts) {
      const x = sx(p.c1p);
      const y = sy(p.c120);
      const greyed = outside || !ctx.passesFilters(p);
      marks += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${greyed ? FRONTIER_GREY : color}" stroke="${FRONTIER_SURFACE}" stroke-width="2" />`;
      points.push({ x, y, p });
    }

    // Name each line at its top-left end, skipping a label that would collide
    const first = pts[0];
    const lx = sx(first.c1p) + 8;
    const ly = sy(first.c120) - 8;
    if (!placedLabels.some(l => Math.abs(l.y - ly) < 12 && Math.abs(l.x - lx) < 48)) {
      marks += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="frontier-label">${c3p}× 3Ø</text>`;
      placedLabels.push({ x: lx, y: ly });
    }

    seriesSvg += `<g data-series="${c3p}" opacity="1" data-base-opacity="1">${marks}</g>`;
    legendHtml += `
      <span data-legend-series="${c3p}" class="flex items-center gap-1.5 cursor-default ${outside ? 'text-slate-500' : ''}">
        <svg width="16" height="6" aria-hidden="true"><line x1="1" y1="3" x2="15" y2="3" stroke="${outside ? FRONTIER_GREY : color}" stroke-width="2" stroke-linecap="round" /></svg>
        <span>${c3p}× 3Ø</span><span class="text-slate-500">(${pts.length})</span>
      </span>`;
  }

  // Current plan: ring it and name it, since a mix that isn't full sits off
  // its own line (and can land on another line's point)
  const cur = state.circuits;
  let currentMark = '';
  if (cur.c208_3p <= max3p && cur.c208_1p <= maxC1p && cur.c120 <= max120) {
    const cx = sx(cur.c208_1p);
    const cy = sy(cur.c120);
    const curPoint = ctx.byKey.get(`${cur.c208_3p},${cur.c208_1p},${cur.c120}`);
    const text = `Current: ${cur.c208_3p}× 3Ø${curPoint && curPoint.isMaxPacked ? '' : ' (not full)'}`;
    const anchorEnd = cx > m.left + pw * 0.6;
    currentMark = `
      <circle cx="${cx}" cy="${cy}" r="7.5" fill="none" stroke="#ffffff" stroke-width="1.5" pointer-events="none" />
      <text x="${anchorEnd ? cx - 12 : cx + 12}" y="${cy + 16}" text-anchor="${anchorEnd ? 'end' : 'start'}" class="frontier-current" pointer-events="none">${text}</text>`;
  }

  frontierState.points = points;
  wrap.innerHTML = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="block perm-axis" id="permFrontierSvg"
      role="img" aria-label="Full combinations: one line per number of 208V three-phase circuits, plotting 208V single-phase against 120V circuits. The table below lists the same combinations.">
      <g>${grid}</g>
      <g>${seriesSvg}</g>
      ${currentMark}
      <circle class="frontier-hover" r="7" fill="none" stroke="#e2e8f0" stroke-width="1.5" visibility="hidden" pointer-events="none" />
      <rect x="${m.left - 10}" y="${m.top - 10}" width="${pw + 20}" height="${ph + 20}" fill="transparent" class="frontier-hit" />
    </svg>`;
  legend.innerHTML = legendHtml +
    `<span class="flex items-center gap-1.5"><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="none" stroke="#ffffff" stroke-width="1.5" /></svg>Current plan</span>`;
  if (frontierState.highlighted !== null) setFrontierHighlight(frontierState.highlighted);
}

// Redraw at the current width (e.g. after its tab becomes visible)
function refreshFrontierChart() {
  if (frontierState.last) renderFrontierChart(frontierState.last.allValid, frontierState.last.filters);
}

function setFrontierHighlight(c3p) {
  frontierState.highlighted = c3p;
  document.querySelectorAll('#permFrontierSvg [data-series]').forEach(g => {
    const base = parseFloat(g.dataset.baseOpacity);
    g.setAttribute('opacity', c3p === null || +g.dataset.series === c3p ? base : base * 0.18);
  });
}

function nearestFrontierPoint(e) {
  const svg = document.getElementById('permFrontierSvg');
  if (!svg) return null;
  const r = svg.getBoundingClientRect();
  const px = e.clientX - r.left;
  const py = e.clientY - r.top;
  let best = null;
  let bestD = 28 * 28; // hit radius well beyond the 8px marker
  for (const pt of frontierState.points) {
    const d = (pt.x - px) ** 2 + (pt.y - py) ** 2;
    if (d < bestD) { bestD = d; best = pt; }
  }
  return best;
}

function clearFrontierHover() {
  document.getElementById('permChartTooltip').classList.add('hidden');
  const ring = document.querySelector('#permFrontierSvg .frontier-hover');
  if (ring) ring.setAttribute('visibility', 'hidden');
  setFrontierHighlight(null);
}

function initFrontierChart() {
  const wrap = document.getElementById('permFrontier');
  wrap.addEventListener('pointermove', e => {
    const pt = nearestFrontierPoint(e);
    if (!pt) return clearFrontierHover();
    const ring = document.querySelector('#permFrontierSvg .frontier-hover');
    ring.setAttribute('cx', pt.x);
    ring.setAttribute('cy', pt.y);
    ring.setAttribute('visibility', 'visible');
    setFrontierHighlight(pt.p.c3p);
    showComboTooltip(pt.p.c3p, pt.p.c1p, pt.p.c120, e.clientX, e.clientY);
  });
  wrap.addEventListener('pointerleave', clearFrontierHover);
  wrap.addEventListener('click', e => {
    const pt = nearestFrontierPoint(e);
    if (!pt) return;
    clearFrontierHover();
    loadPermutation(pt.p.c3p, pt.p.c1p, pt.p.c120);
  });

  const legend = document.getElementById('permFrontierLegend');
  legend.addEventListener('pointerover', e => {
    const item = e.target.closest('[data-legend-series]');
    setFrontierHighlight(item ? +item.dataset.legendSeries : null);
  });
  legend.addEventListener('pointerleave', () => setFrontierHighlight(null));

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(refreshFrontierChart, 150);
  });
}
