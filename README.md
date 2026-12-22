# Circuiteez: 3-Phase Workshop Circuit Planner

A browser-based planner for running 120/208V 3-phase circuits to a workshop under the
Canadian Electrical Code (CEC). Start from the loads you want to run, get the circuits
they need, then compare pulling those branch circuits from the main panel against
feeding a subpanel in the workshop: conductor sets, EMT fill (Tables 8 / 9G), Table 5C
derating, voltage drop, panelboard spaces and feeder sizing.

## How it's organised

The page is three steps, one tab each:

1. **Loads & Circuits**: the load inventory, what those loads need, the circuit mix,
   the panel schedule, and every mix that fits your conductor sets (charts and table).
2. **Pull vs Subpanel**: the side-by-side comparison and verdict, then Option A (pull
   branch circuits: sets and wire, EMT size and cross-section, conductor map) and
   Option B (feeder size, bond and EMT for a subpanel). The run length at the top is
   shared by both options. The tab shows the current verdict.
3. **Reference**: what fits in each EMT size, and the assumptions and code-table data.

It's a static site: plain HTML and JavaScript with no build step and no dependencies to install.

> For planning only. Confirm all designs against the current CEC and your local inspection authority.

## Run locally

Start any static file server from the project folder:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

You can also double-click `index.html` to open it straight from disk. Everything works
that way except sharing: a `file://` link only works on your own computer.

## Fitting circuits to conductor sets or a subpanel

**Fit circuits to** (beside the circuit counters and above the explorer in step 1)
chooses what limits the mix:

- **Conductor sets**: the hots and neutrals in a branch pull, 1–12 sets.
- **Subpanel size**: the breaker spaces in a 12, 18, 20, 24, 30 or 42-space 3Ø subpanel. The
  counters, explorer, charts and panel schedule all use that size.

Panel fit checks positions as well as the total: 2- and 3-pole breakers need adjacent
spaces on one side, so nine 2-pole breakers (18 spaces) don't fit an 18-space panel.
Multi-wire groups go on common-trip breakers where there's room, and otherwise on single
poles with their own neutrals. Only spaces are checked, not the load on the feeder, and a
main breaker is assumed not to use any of the spaces.

While planning for a subpanel, Option A in step 2 follows the mix with the fewest
conductor sets that carry it. The same size picker is under Option B there.

## Mixes that fit: chart and maps

Section 4 of step 1, **Mixes That Fit…**, opens with a single line chart of the **full** mixes (where no
other circuit fits): one line per number of 208V 3Ø circuits, plotting 208V 1Ø circuits
across against 120V circuits up. Each line runs from top-left to bottom-right, and each
extra 3Ø circuit gives a lower line. Hover near a point for details (the line highlights)
and click to make it your circuit mix. The current plan is ringed and labelled, including whether it
is full. Parts of a line that fall outside the minimum 3Ø / 1Ø / 120V filters are
greyed out, split exactly where a line crosses a minimum.

Below it, **Show grids of every combination** opens one small grid per number of 208V 3Ø
circuits, including mixes that aren't full. In each,
208V 1Ø circuits run across and 120V circuits run up, on the same scale in every panel.
A filled square is a mix that fits the current limit, shaded by how much of
it is used; a dot marks a full mix (nothing else fits) and a white ring marks
the current plan. Hover a square for details and click it to use that mix. Squares
outside the minimum filters are faded; the table below lists the same combinations.

## Load inventory

The **Load Inventory** is the starting point. It lists your tools, outlets and
equipment. For each load you can set:

- **Group**: any name you like, e.g. Woodworking or Welding; existing groups are suggested
- **Nominal** amps (optional): the nameplate current at the voltage used now; used for load totals
- **Breaker** (optional): the breaker size it needs at that voltage; used for checks and the
  panel schedule, not for load totals
- **Now / Later**: the voltage it needs today, and optionally after an upgrade
  (e.g. a 120V table saw you plan to swap for a 3-phase one)
- **Need**: required or optional
- **Circuit use**: dedicated (its own circuit) or shareable with other shareable loads
  in the same group, or **With** another load, for things that must be on the same circuit
  (e.g. a 3D printer and its accessories)
- **Assigned to**: one of the circuits from the circuit mix, e.g. `120V #3`, or **+ New
  circuit** to add one to the mix

Click a column heading to sort the list; click again to reverse it, and a third time to go
back to the order before sorting. Blanks go last. Sorting is a one-time reorder, so rows stay
put while you edit, and the new order is saved in the link. Ties keep their order: sort by
Load, then Group, to list each group's loads by name.

Paired loads act as one set: assigning or moving any of them moves them all. A new set gets
a circuit of its own; set the lead load (the one the others are "With") to Shareable to let
the set share with the rest of its group. You can pair loads of the same group and voltage.

Above the table, **What these loads need** works out the circuits: one per dedicated
load or paired set, plus one shared circuit per voltage and group for the shareable loads (add more if they'll
run at the same time). Switch between **Now** and **Later** voltages, and choose whether
optional loads count. It also shows the breaker spaces and the fewest conductor sets
that carry that mix as branch pulls.

Once a load has a group, a table lists each group's loads, circuits, kVA and amps. Groups never share
a circuit, and ungrouped loads count as their own group. Tick the
groups to count, or click **Only** for a single one. Everything in the panel, including the
buttons below, then uses just those groups, so you can check sets of tools that run together.

The electrical load is the total connected load if everything counted runs at once, with no
demand factors. It shows kVA and the estimated amps on the busiest phase, after spreading
single-phase loads as evenly as they'll go, compared with the feeder breaker in step 2.
Loads without nominal amps are left out and counted in a note. **Later** assumes a converted load
draws the same VA at its new voltage.

From the panel you can:

- **Set circuit mix to this**: makes the circuit mix exactly what the loads need,
  adding conductor sets (or enlarging the subpanel) if the current limit can't carry it
- **Find mixes with at least this**: fills in the explorer minimums and jumps to it
- **Assign unassigned loads**: puts each unassigned load on a free circuit of the right
  voltage (dedicated loads on an empty circuit, shareable loads with others in their group),
  numbering each group's circuits together. Adds circuits to the mix if there aren't enough,
  with more conductor sets or a larger subpanel if needed
- **Split circuits shared between groups**: appears when a circuit has loads from more than
  one group; keeps the group with the most loads there and moves the others

The circuit counters show how they compare with what the loads need. You can still set
the mix by hand, use an example mix, or assign loads yourself. The status column flags problems: a dedicated load sharing a
circuit, a circuit shared between groups, paired loads on different circuits, a circuit with the wrong voltage, a circuit that no longer exists after you
lowered a count, or a required load that isn't assigned. With amps and breaker sizes
entered, it also flags a load above its breaker, shared loads that together exceed the
breaker or list different sizes, and breakers above the usual limit for the branch wire
(20 A on #12, 30 A on #10; motors and welders can have other rules). Breaker sizes aren't
checked on a circuit wired for a load's later voltage. Assigned names appear on the
panel schedule and as tooltips on the conductor map.

## Groups on different panels

Groups can sit on different subpanels. In the group table, use the **Panel** list to move one
group, or **Plan each group on its own subpanel** to split them all. A switcher then appears
at the top of every step, showing each panel's spaces, load against its feeder, and problems.

Each panel has its own circuit mix, subpanel size, conductor sets, wire size, MWBC setting,
conduit, feeder and explorer filters. Everything on screen, including the load list, is for
the panel you've picked. The switcher also shows the total for all panels together. New
panels start with the current panel's wire, MWBC and feeder settings.

Moving a group takes its circuits and assignments with it, enlarging the new panel if needed.
Circuits it shared with a group that stays are kept on the old panel, and matching ones are
added to the new one. When splitting, the group needing the most breaker spaces stays put,
along with any spare circuits. A panel can be removed once it has no loads.

## Pull vs subpanel, and feeder sizing

Step 2 starts with the comparison. A subpanel is recommended when any of these hold:
5 or more conductor sets, 12 or more breaker spaces, or branch-circuit voltage drop over
3% for a circuit type in the mix (estimated at 80% of the usual breaker for the wire
size, over the shared run length). The same rule drives the advisory, the verdict and
the badge on the tab.

- **Option B, feeder size**: pick a 3-pole feeder breaker, the one-way run length, the
  termination temperature rating and a voltage-drop limit. It gives the copper T90 phase
  and neutral size, the bonding conductor (sized from conductor ampacity, CEC Table 16
  method), the minimum EMT, and the voltage drop, upsizing the conductors if the drop is
  too high. An options table compares every breaker size from 30 A to 225 A for the same
  run. The chosen feeder fills in Option B of the comparison.

On step 3, **What fits in each EMT size** gives the maximum number of conductors of each size per EMT
trade size, the largest 3-phase feeder each size can carry, and how many #12 or #10
branch sets fit.

All the code-table values (ampacities, areas, bonding thresholds, resistances) are in one
block at the top of `js/sizing.js` and listed on step 3 under **Assumptions & Reference
Data**. The ampacities match NEC Table 310.16 and have not been checked against the CSA
text of CEC Table 2, so check them against your edition.

## Sharing a configuration

The full configuration is kept in the page URL, and the address bar updates as you
change things. To share, click **Copy Share Link** in the header (or copy the address bar)
and send the link. Opening it loads the same sets, wire gauge, MWBC setting, circuit mix,
EMT preview, explorer settings, load inventory and feeder inputs, on the same step.

Your last configuration is also saved in your browser, so opening the plain site
address picks up where you left off. A shared link always takes priority.

Example:

```
https://<you>.github.io/circuiteez/?sets=4&awg=12&mwbc=1&c3p=2&c1p=1&c120=4
```

| Parameter | Meaning | Values |
|-----------|---------|--------|
| `sets` | Full conductor sets (3 hots + 1 neutral) | 1–12 |
| `awg` | Conductor gauge | `12`, `10` |
| `mwbc` | Multi-wire branch circuits | `1` on, `0` off |
| `c3p` / `c1p` / `c120` | 208V 3Ø / 208V 1Ø / 120V circuit counts | 0–42 |
| `emt` | EMT size being previewed, in mm (optional) | `16`, `21`, `27`, `35`, `41`, `53`, `63`, `78` |
| `view` | Open on another step (optional) | `pull`, `reference` |
| `fit`, `spaces` | Fit circuits to a subpanel (`fit=panel`) and its size (optional) | `spaces`: `12`, `18`, `20`, `24`, `30`, `42` |
| `plan`, `opt` | Plan for later voltages (`plan=later`); leave out optional loads (`opt=0`) | optional |
| `min3p`, `min1p`, `min120` | Explorer minimums (optional, only when above 0) | 0–42 |
| `pack`, `sort` | Explorer display and table sort (optional, only when changed) | as in the dropdowns |
| `panels` | Settings of every panel, compactly encoded; the other settings then describe the panel on screen (optional) | written by the app |
| `xgrp` | A load group left out of the figures (optional, repeatable) | group name |
| `inv` | Load inventory (optional), compactly encoded | written by the app |
| `famps`, `flen`, `fload`, `fterm`, `fvd`, `fnccc` | Feeder breaker (A), run (m), load (A), termination (°C), max voltage drop (%), neutral counted (`1`); only when changed | as in the sizing inputs |

Unknown or out-of-range values are ignored and the defaults are used instead. Links
from before the three-step layout still work: `view=permutations` opens step 1 at the
explorer, and `view=sizing` opens step 2 at the feeder.

## Publish on GitHub Pages

1. Push this repository to GitHub.
2. In the repository, go to **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. After a minute the site is live at `https://<your-username>.github.io/<repo-name>/`.

Every push to `main` republishes the site. Note that Pages sites are public, even when the
repository is private (private-repo Pages needs a paid GitHub plan).

## Project layout

```
index.html          Page markup (Tailwind CSS via CDN)
js/calculator.js    CEC tables and all calculation / rendering logic
js/panel.js         Conductor-set and subpanel limits, breaker layout, size controls
js/subpanels.js     Groups on different panels: per-panel settings, moving groups, switcher
js/inventory.js     Load inventory: editing, circuit needs, auto-assign, checks, link encoding
js/sizing.js        Feeder sizing and EMT capacity, with the code-table data
js/permcharts.js    Line chart and combination maps for the mixes that fit
js/share.js         Reads and writes the configuration in the URL; Copy Share Link
js/main.js          Startup: restore from the URL, then render
```

When you change any file in `js/`, bump the `?v=` number on the `<script>` tags in
`index.html` so browsers fetch the new code rather than a cached copy.

The page loads Tailwind CSS and Google Fonts from CDNs, so it needs an internet connection
to look right.
