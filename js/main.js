// Startup: restore any configuration carried in the URL, then render.
applyStateFromUrl();
renderSetPresetButtons();
if (state.activeView !== 'planner') switchView(state.activeView);
updateAll();
