// Startup: restore the configuration from the URL (a shared link), or else
// from the last session in this browser, then render.
if (!applyStateFromUrl()) {
  const last = loadLastConfig();
  if (last) applyStateFromUrl(last);
}
renderSetPresetButtons();
initPermutationCharts();
initFrontierChart();
if (state.activeView !== 'planner') switchView(state.activeView);
updateAll();
