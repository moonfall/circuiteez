# Circuiteez: 3-Phase Workshop Circuit Planner

A browser-based planner for running 120/208V 3-phase circuits to a workshop under the
Canadian Electrical Code (CEC). It sizes conductor sets, EMT fill (Tables 8 / 9G),
Table 5C derating, panelboard slots, and lists every circuit mix that fits a given pull.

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

## Load inventory

The **Load Inventory & Circuit Assignments** section lists your tools, outlets and
equipment. For each load you can set:

- **Now / Later**: the voltage it needs today, and optionally after an upgrade
  (e.g. a 120V table saw you plan to swap for a 3-phase one)
- **Need**: required or optional
- **Circuit use**: dedicated (its own circuit) or shareable with other shareable loads
- **Assigned to**: one of the circuits from the circuit mix, e.g. `120V #3`

Assignment is manual. The status column flags problems: a dedicated load sharing a
circuit, a circuit with the wrong voltage, a circuit that no longer exists after you
lowered a count, or a required load that isn't assigned. Assigned names appear on the
panel schedule and as tooltips on the conductor map.

## Sharing a configuration

The full configuration is kept in the page URL, and the address bar updates as you
change things. To share, click **Copy Share Link** in the header (or copy the address bar)
and send the link. Opening it loads the same sets, wire gauge, MWBC setting, circuit mix,
EMT preview, Permutations Explorer filters, and load inventory.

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
| `c3p` / `c1p` / `c120` | 208V 3Ø / 208V 1Ø / 120V circuit counts | 0–36 |
| `emt` | EMT size being previewed, in mm (optional) | `16`, `21`, `27`, `35`, `41`, `53`, `63`, `78` |
| `view` | Open on the explorer tab (optional) | `permutations` |
| `min3p`, `min1p`, `min120`, `pack`, `sort` | Explorer filters (optional, only when changed) | as in the dropdowns |
| `inv` | Load inventory (optional), compactly encoded | written by the app |

Unknown or out-of-range values are ignored and the defaults are used instead.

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
js/inventory.js     Load inventory: editing, assignment checks, link encoding
js/share.js         Reads and writes the configuration in the URL; Copy Share Link
js/main.js          Startup: restore from the URL, then render
```

The page loads Tailwind CSS and Google Fonts from CDNs, so it needs an internet connection
to look right.
