// Startup: restore the configuration from the URL (a shared link), or else
// from the last session in this browser, then render.
if (!applyStateFromUrl()) {
  const last = loadLastConfig();
  if (last) applyStateFromUrl(last);
}
renderSetPresetButtons();
initPermutationCharts();
initFrontierChart();
switchView(state.activeView);
updateAll();
if (state.scrollTo) {
  const target = state.scrollTo;
  state.scrollTo = null;
  requestAnimationFrame(() => scrollToSection(target));
}
