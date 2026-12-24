// Checks the fixes from the live test (v7.2.1):
// - coverage map on Apple MapKit (the game's default map provider), not only Leaflet
// - "Retour post": arrival order from registerVehicleTimer(), only own vehicles, return=mission_js
const { JSDOM } = require('jsdom');
const path = require('path');

const code = require('fs').readFileSync(path.join(__dirname, '..', 'meldkamerspel.user.js'), 'utf8');
const expose = 'window.__mks = { alarmMissionInBackground, updateCoverageMap, returnSurplusVehicles, initDispatchAssistant, holdMission, shortText, parseMissingVehicles, addWorklistButton, followWorklist };\n})();';
const body = code.replace(/\n\s*boot\(\);\s*\n\}\)\(\);\s*$/, `\n${expose}`);
if (body === code) throw new Error('footer not found');

// One driving row as the game renders it (inspected live, Nov 2026)
const row = (vehicleId, caption, typeCaption, userId, arrivalMs) => `
  <tr id="vehicle_row_${vehicleId}"><td><a href="/vehicles/${vehicleId}">${caption}</a>
    <small class="vehicle_caption">(${typeCaption})</small><small class="visible-xs">(<a href="/profile/${userId}">speler</a>)</small></td>
    <td><a href="/profile/${userId}">speler</a>
    <a class="btn btn-xs btn-default btn-backalarm-ajax" vehicle_id="${vehicleId}" href="/vehicles/${vehicleId}/backalarm?return=mission&amp;ifs=at_fi">Retour post</a></td>
    <td><script>registerVehicleTimer(${vehicleId}, 1, ${arrivalMs})</script></td></tr>`;
// A vehicle queued for this mission (busy elsewhere), as rendered live: plain <small>, no timer,
// first backalarm link is "Direct naar deze inzet vertrekken"
const queuedRow = (vehicleId, typeId, caption) => `
  <tr><td><span class="building_list_fms building_list_fms_4">2</span></td>
    <td><a href="/vehicles/${vehicleId}" vehicle_type_id="${typeId}">${caption}</a> <small> (TS 6/7) </small><small class="visible-xs">(<a href="/profile/1">speler</a>)</small></td>
    <td><a href="/profile/1">speler</a>
    <a href="/vehicles/${vehicleId}/backalarm?ifs=at_fi&amp;next_mission=1&amp;return=mission">Direct naar deze inzet vertrekken</a>
    <a href="/vehicles/${vehicleId}/backalarm?only_mission_id=77&amp;return=mission">Retour post</a></td></tr>`;
const queuedMissionHtml = `<html><body><h1 id="missionH1">Brand bij afvalverwerker</h1>
  <div id="missing_text"><div data-requirement-type="vehicles">Missende voertuigen: 2 Tankautospuiten</div></div>
  <table id="mission_vehicle_at_mission"><tbody><tr><td><small class="vehicle_caption">(DA-OVD)</small></td></tr></tbody></table>
  <table id="mission_vehicle_driving"><tbody>${queuedRow(21, 17, 'BRW 09-1831 TS')}${queuedRow(22, 17, 'BRW 09-2031 TS')}</tbody></table>
</body></html>`;
const missionHtml = `<html><body><h1 id="missionH1">Brand in woning</h1>
  <div id="missing_text"><div data-requirement-type="vehicles">Missende voertuigen: 1 Tankautospuit</div></div>
  <table id="mission_vehicle_at_mission"><tbody><tr><td>OvD</td></tr></tbody></table>
  <table id="mission_vehicle_driving"><tbody>
    ${row(11, 'BRW 09-0131 TS', 'TS 6/7', 1, 5000)}
    ${row(12, 'BRW 09-0231 TS', 'TS 6/7', 1, 2000)}
    ${row(13, 'Team TS', 'TS 6/7', 99, 9000)}
  </tbody></table></body></html>`;

const entry = (id, caption, state, typeId, missing = '') => `<div class="missionSideBarEntry" mission_id="${id}" mission_type_id="${typeId}" latitude="52.1" longitude="5.2">
  <div id="mission_panel_${id}" class="mission_panel_${state}"><a id="mission_caption_${id}">${caption}</a><div id="mission_missing_${id}">${missing}</div></div></div>`;
const dom = new JSDOM(`<meta name="csrf-token" content="x"><div id="mission_list">
  ${entry('500', 'Huidige melding', 'red', 1)}${entry('501', 'Kleine brand', 'red', 1)}${entry('502', 'Grote brand', 'red', 2)}
  ${entry('503', 'Bijna klaar', 'yellow', 1, 'Missende voertuigen: 1 Tankautospuit')}${entry('504', 'Loopt', 'green', 1)}</div>`, {
  url: 'https://www.meldkamerspel.com/', pretendToBeVisual: true, runScripts: 'outside-only',
});
const w = dom.window;
const errors = [];
w.console.error = (...a) => errors.push(a.map(String).join(' '));
const requested = [];
const posted = [];
let towerRow = '';
let apiExtraVehicles = [];
const waterPage = (id, need, has, missing, rows) => `<a id="mission_help" href="/einsaetze/9"></a><h1 id="missionH1">Brand</h1><div id="missing_text">We missen: ${missing} L. water</div>
  <div data-need_water="${need}"></div><div class="mission_water_bar_at_mission_${id}" data-water-has="${has}"></div><div class="mission_water_bar_driving_${id}" data-water-has="0"></div>
  <table id="mission_vehicle_at_mission"><tbody><tr><td><a href="/vehicles/50" vehicle_type_id="17">BRW 09-4431 TS</a></td></tr></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
  <form id="mission-form" action="/missions/${id}/alarm"><table><tbody id="vehicle_show_table_body_all">${rows.map((v, i) => `<tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="${i + 1}"><td><input type="checkbox" class="vehicle_checkbox" name="vehicle_ids[]" vehicle_type_id="17" wasser_amount="2000" value="${v}"></td></tr>`).join('')}</tbody></table></form>`;
w.fetch = async (url, opts) => {
  requested.push(String(url));
  if (/^\/missions\/91\/alarm/.test(String(url))) return (posted.push([...opts.body.getAll('vehicle_ids[]')]), { ok: true, json: async () => ({}), text: async () => '' });
  if (String(url) === '/missions/91') return { ok: true, text: async () => waterPage(91, 4000, 2000, 2000, [71, 72, 73]) };
  if (/^\/missions\/92\/alarm/.test(String(url))) return (posted.push(['92']), { ok: true, json: async () => ({}), text: async () => '' });
  if (/^\/missions\/93\/alarm/.test(String(url))) return (posted.push(['93:' + opts.body.getAll('vehicle_ids[]').join()]), { ok: true, json: async () => ({}), text: async () => '' });
  if (String(url) === '/missions/93') return { ok: true, text: async () => `<a id="mission_help" href="/einsaetze/9"></a><h1 id="missionH1">Zwemmer vermist</h1><div id="missing_text"><div data-requirement-type="vehicles">Missende voertuigen: 1 WOA</div></div>
    <table id="mission_vehicle_at_mission"><tbody><tr><td><a href="/vehicles/50" vehicle_type_id="33">BRW 09-0111 WO</a></td></tr></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form" action="/missions/93/alarm"><table><tbody id="vehicle_show_table_body_all"><tr class="vehicle_select_table_tr" vehicle_type="WOA" data-distance="27"><td><input type="checkbox" class="vehicle_checkbox" name="vehicle_ids[]" vehicle_type_id="36" trailer="1" tractive_random="1" tractive_vehicle_id="0" fms="2" building_id="100_1" possible_tractive="[1,33]" value="81"></td></tr>${towerRow}</tbody></table></form>` };
  if (/^\/missions\/94\/alarm/.test(String(url))) return (posted.push(['94']), { ok: true, json: async () => ({}), text: async () => '' });
  if (String(url) === '/missions/94') return { ok: true, text: async () => waterPage(94, 6000, 2000, 4000, [71]) };
  if (String(url) === '/missions/92') return { ok: true, text: async () => waterPage(92, 70000, 25000, 45000, [71, 72, 73]) };
  if (String(url).startsWith('/api/buildings')) return { ok: true, json: async () => [{ id: 100, building_type: 0, caption: 'BRW 09-01 Test', latitude: 52.1, longitude: 5.4 }] };
  if (String(url).startsWith('/api/vehicles')) return { ok: true, json: async () => [{ id: 1, building_id: 100, vehicle_type: 17, fms_real: 2 }, { id: 2, building_id: 100, vehicle_type: 17, fms_real: 3 }, ...apiExtraVehicles].map((v) => (posted.some((p) => /^93:/.test(String(p[0] ?? p)) && String(p[0] ?? p).slice(3).split(',').includes(String(v.id))) ? { ...v, target_id: 93, fms_real: 3 } : v)) };
  if (String(url).startsWith('/vehicles/21')) return { ok: true, text: async () => '<html><body>type TS 6/7 Water 2000 l Pomp Capaciteit 1500 l/min</body></html>' };
  if (String(url).startsWith('/missions/77')) return { ok: true, json: async () => ({}), text: async () => queuedMissionHtml };
  return { ok: true, json: async () => ({}), text: async () => missionHtml };
};

// Minimal MapKit: the shape the game exposes as window.mapkit / window.map
const added = { overlays: [], annotations: [] };
w.mapkit = {
  Coordinate: function (lat, lng) { Object.assign(this, { latitude: lat, longitude: lng }); },
  CircleOverlay: function (c, r, o) { Object.assign(this, { c, r, o }); },
  Style: function (o) { Object.assign(this, o); },
  Annotation: function (c, factory, o) { Object.assign(this, { c, el: factory(), o }); },
};
w.map = {
  addOverlays: (a) => added.overlays.push(...a), removeOverlays: (a) => (added.overlays = added.overlays.filter((x) => !a.includes(x))),
  addAnnotations: (a) => added.annotations.push(...a), removeAnnotations: (a) => (added.annotations = added.annotations.filter((x) => !a.includes(x))),
};
w.DOMPoint = function (x, y) { Object.assign(this, { x, y }); };
w.user_id = 1;
Object.assign(w, { __gm: { opt_worklist: true }, GM_getValue: (k, d) => (k in w.__gm ? w.__gm[k] : d), GM_setValue: () => {}, GM_registerMenuCommand: () => {}, GM_xmlhttpRequest: () => {}, unsafeWindow: w });
w.eval('const GM_getValue=window.GM_getValue,GM_setValue=window.GM_setValue,GM_registerMenuCommand=window.GM_registerMenuCommand,GM_xmlhttpRequest=window.GM_xmlhttpRequest,unsafeWindow=window;' + body);

(async () => {
  await w.__mks.updateCoverageMap();
  await w.__mks.updateCoverageMap(); // second run must replace, not stack
  await w.__mks.returnSurplusVehicles(5);
  const backCalls = requested.filter((u) => u.includes('backalarm'));
  await w.__mks.returnSurplusVehicles(77); // only queued vehicles driving: they must never be touched
  const queuedBackCalls = requested.filter((u) => u.includes('backalarm')).length - backCalls.length;

  // Mission window: game misses 2 TS, but 2 TS are already queued for it → select nothing
  const win = new JSDOM(`<a id="mission_help" href="/einsaetze/1"></a>${queuedMissionHtml.replace(/<\/?(html|body)>/g, '')}
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      <tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="1"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="17" value="31"></td></tr>
      <tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="2"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="17" value="32"></td></tr>
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/77' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 1: { r: { firetrucks: 3 }, c: {} } } }));
  w.__mks.initDispatchAssistant(win);
  await new Promise((r) => setTimeout(r, 1500));
  const selectedTs = win.querySelectorAll('.vehicle_checkbox:checked').length;
  const panelText = win.querySelector('.alert')?.textContent || '';
  // Water case as seen live ("Brand in rietenkap"): 5000 l needed, game bar says 2000 l driving,
  // a queued TS (2000 l) is not in the game's bar. Only ~1000 l is really missing → one TS, not TS + WT.
  const waterWin = new JSDOM(`<a id="mission_help" href="/einsaetze/2"></a><h1 id="missionH1">Brand in rietenkap</h1>
    <div data-need_water="5000"></div><div class="mission_water_bar_at_mission_88" data-water-has="0"></div>
    <div class="mission_water_bar_driving_88" data-water-has="2000"></div>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table>
    <table id="mission_vehicle_driving"><tbody>
      <tr><td><a href="/vehicles/20" vehicle_type_id="17">BRW 09-4431 TS</a><small class="vehicle_caption">(TS 6/7)</small></td><td><script>registerVehicleTimer(20, 1, 9)</script></td></tr>
      ${queuedRow(21, 17, 'BRW 09-5034 TS')}
    </tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      <tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="1"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="9" wasser_amount="2000" value="41"></td></tr>
      <tr class="vehicle_select_table_tr" vehicle_type="WT" data-distance="2"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="34" wasser_amount="3000" value="42"></td></tr>
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/88' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 2: { r: { firetrucks: 1, water_needed: 5000 }, c: {} } } }));
  w.__mks.initDispatchAssistant(waterWin);
  await new Promise((r) => setTimeout(r, 1500));
  const waterSelected = [...waterWin.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value);
  const waterText = waterWin.querySelector('.alert')?.textContent || '';

  // Patient asks for an ambulance: not in the vehicle text, still selects the nearest free ambulance
  const ambWin = new JSDOM(`<a id="mission_help" href="/einsaetze/4"></a><h1 id="missionH1">Verkeersongeval</h1>
    <div class="mission_patient"><div class="alert alert-danger">We benodigen: ambulance</div></div>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      <tr class="vehicle_select_table_tr" vehicle_type="Ambulance" data-distance="3"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="16" value="61"></td></tr>
      <tr class="vehicle_select_table_tr" vehicle_type="Ambulance" data-distance="9"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="16" value="62"></td></tr>
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/77' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 4: { r: {}, c: {} } } }));
  w.__mks.initDispatchAssistant(ambWin);
  await new Promise((r) => setTimeout(r, 1500));
  const ambSelected = [...ambWin.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value);

  // Plain patient (no alert text, as the game renders most of them): still gets the nearest free ambulance
  const plainWin = new JSDOM(`<a id="mission_help" href="/einsaetze/4"></a><h1 id="missionH1">Gevallen persoon</h1>
    <div class="mission_patient">Nele H. <div class="progress patient_progress"></div></div>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      <tr class="vehicle_select_table_tr" vehicle_type="Ambulance" data-distance="3"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="16" value="63"></td></tr>
      <tr class="vehicle_select_table_tr" vehicle_type="Ambulance" data-distance="9"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="16" value="64"></td></tr>
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/79' }).window.document;
  w.__mks.initDispatchAssistant(plainWin);
  await new Promise((r) => setTimeout(r, 1500));
  const plainSelected = [...plainWin.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value);

  // More than 4 patients: a GGB goes along (once); with 4 patients it does not
  const ggbPage = (n, id) => new JSDOM(`<a id="mission_help" href="/einsaetze/4"></a><h1 id="missionH1">Ongeval</h1>
    ${'<div class="mission_patient">Pat <div class="progress patient_progress"></div></div>'.repeat(n)}
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      ${[1, 2, 3, 4, 5, 6].map((i) => `<tr class="vehicle_select_table_tr" vehicle_type="Ambulance" data-distance="${i}"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="16" value="${100 + i}"></td></tr>`).join('')}
      <tr class="vehicle_select_table_tr" vehicle_type="GGB" data-distance="9"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="900" value="199"></td></tr>
    </tbody></table></form>`, { url: `https://www.meldkamerspel.com/missions/${id}` }).window.document;
  const ggb5 = ggbPage(5, 301);
  const ggb4 = ggbPage(4, 302);
  w.__mks.initDispatchAssistant(ggb5);
  w.__mks.initDispatchAssistant(ggb4);
  await new Promise((r) => setTimeout(r, 1500));
  const ggbOf = (d) => [...d.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value).includes('199');

  // All-or-nothing: mission needs a TS (free) and a HOvD (owned elsewhere, none free) -> nothing stays ticked, mission skipped
  w.__gm.opt_completeOnly = true;
  const holdWin = new JSDOM(`<a id="mission_help" href="/einsaetze/5"></a><h1 id="missionH1">Grote brand</h1>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      <tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="1"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="17" value="71"></td></tr>
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/78' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 5: { r: { firetrucks: 1, mobile_command_vehicles: 1 }, c: {} } } }));
  w.__mks.initDispatchAssistant(holdWin);
  await new Promise((r) => setTimeout(r, 1500));
  const holdTicked = holdWin.querySelectorAll('.vehicle_checkbox:checked').length;
  const holdText = holdWin.querySelector('.alert')?.textContent || '';
  w.__gm.opt_completeOnly = false;

  // "brush" = nature fire vehicle: requirement brush + 1 TS, free TST-NB + TS → only the TST-NB (it covers both)
  const brushWin = new JSDOM(`<a id="mission_help" href="/einsaetze/3"></a><h1 id="missionH1">Natuurbrand</h1>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      <tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="1"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="17" value="51"></td></tr>
      <tr class="vehicle_select_table_tr" vehicle_type="TST-NB 6/7" data-distance="2"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="14" value="52"></td></tr>
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/99' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 3: { r: { firetrucks: 1, brush_trucks: 1 }, c: {} } } }));
  w.__mks.initDispatchAssistant(brushWin);
  await new Promise((r) => setTimeout(r, 1500));
  const brushSelected = [...brushWin.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value);
  const brushText = brushWin.querySelector('.alert')?.textContent || '';

  // Worklist: next = best of YOUR list (almost done first), not the current mission
  w.localStorage.setItem('mks_extras_credits_v1', JSON.stringify({ ts: Date.now(), data: { 1: 500, 2: 5000 } }));
  const wl = new JSDOM(`<form id="mission-form"><a class="btn btn-success alert_next" href="#"></a></form>`, { url: 'https://www.meldkamerspel.com/missions/500' }).window.document;
  let gameNextClicked = false;
  wl.querySelector('.alert_next').addEventListener('click', () => (gameNextClicked = true));
  await w.__mks.addWorklistButton(wl);
  const wlBtn = wl.getElementById('mks_worklist_btn');
  const wlText = wlBtn?.textContent || '';
  wlBtn?.dispatchEvent(new wl.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
  const pending = JSON.parse(w.sessionStorage.getItem('mks_worklist_next') || 'null');
  // The game then loads ITS next mission (502); the worklist sends the window to 503 instead
  const gameNextDoc = { location: { pathname: '/missions/502', href: '/missions/502' } };
  const redirected = w.__mks.followWorklist(gameNextDoc);

  // Event missions go first (they expire); setting off → back to the normal order
  w.document.getElementById('mission_list').insertAdjacentHTML('beforeend', entry('505', 'Sinterklaas pakjes bezorgen', 'red', 1));
  const nextCaption = async () => {
    const d = new JSDOM(`<form id="mission-form"><a class="btn btn-success alert_next" href="#"></a></form>`, { url: 'https://www.meldkamerspel.com/missions/500' }).window.document;
    await w.__mks.addWorklistButton(d);
    return d.getElementById('mks_worklist_btn')?.textContent || '';
  };
  const eventFirst = await nextCaption();
  w.__gm.opt_eventPriority = false;
  const eventOff = await nextCaption();

  // Rietkap mission: AB (type 5), DB-RI (153) and its RIA trailer (154, separate row) must all end up ticked
  const row = (type, id, typeId, building) => `<tr class="vehicle_select_table_tr" vehicle_type="${type}" building="${building}" data-distance="3"><td><input type="checkbox" class="vehicle_checkbox" vehicle_type_id="${typeId}" value="${id}"></td></tr>`;
  const thatchWin = new JSDOM(`<a id="mission_help" href="/einsaetze/4"></a><h1 id="missionH1">Rietkapbrand</h1>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">
      ${row('AB', 61, 5, 'BRW 09-18 Eem')}${row('DB-RI', 62, 153, 'BRW 09-06 Werkhoven')}${row('RIA', 63, 154, 'BRW 09-06 Werkhoven')}${row('RIA', 64, 154, 'BRW 09-99 Elders')}
    </tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/110' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 4: { r: { mobile_air_vehicles: 1, thatched_firefighting: 1 }, c: {} } } }));
  w.__mks.initDispatchAssistant(thatchWin);
  await new Promise((r) => setTimeout(r, 1500));
  const thatchSelected = [...thatchWin.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value).sort();

  // Blusrobot: BMH-BRB (159) + its DB-BRB (157) get ticked; without them the miss is logged for the plan
  const robotDoc = (rows) => new JSDOM(`<a id="mission_help" href="/einsaetze/5"></a><h1 id="missionH1">Brand afvalverwerker</h1>
    <table id="mission_vehicle_at_mission"><tbody></tbody></table><table id="mission_vehicle_driving"><tbody></tbody></table>
    <form id="mission-form"><table><tbody id="vehicle_show_table_body_all">${rows}</tbody></table></form>`, { url: 'https://www.meldkamerspel.com/missions/120' }).window.document;
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 5: { r: { fire_extinguisher_robot: 1 }, c: {} } } }));
  const robotWin = robotDoc(row('BMH-BRB', 71, 159, 'BRW 09-01 A') + row('DB-BRB', 72, 157, 'BRW 09-01 A'));
  w.__mks.initDispatchAssistant(robotWin);
  await new Promise((r) => setTimeout(r, 1500));
  const robotSelected = [...robotWin.querySelectorAll('.vehicle_checkbox:checked')].map((c) => c.value).sort();
  w.localStorage.removeItem('mks_not_owned_v1');
  w.__mks.initDispatchAssistant(robotDoc(''));
  await new Promise((r) => setTimeout(r, 1500));
  const robotMissLogged = /BRB/.test(w.localStorage.getItem('mks_not_owned_v1') || '');

  // Only water missing ("We missen: 2000 L. water"): one TS goes; a 45.000 L akkerbrand does not drain the free TS
  w.localStorage.setItem('mks_ha_mission_types_v1', JSON.stringify({ ts: Date.now(), data: { 9: { r: {}, c: {} } } }));
  const waterOnlySent = await w.__mks.alarmMissionInBackground('91');
  const waterOnlyBig = await w.__mks.alarmMissionInBackground('92');
  // Only part of the water is free: a mission that already has vehicles still gets it, a fresh one waits
  const partialFresh = await w.__mks.alarmMissionInBackground('94', new Set(), false);
  const partialStarted = await w.__mks.alarmMissionInBackground('94', new Set(), true);
  // A free WOA trailer has no crew (assigned_personnel_count null) but still has to be alarmed: the game picks the tractor
  apiExtraVehicles = [{ id: 81, building_id: 100, vehicle_type: 36, fms_real: 2, assigned_personnel_count: null, tractive_random: true }];
  // No tractor at the station: the trailer must stay home
  const trailerNoTractor = await w.__mks.alarmMissionInBackground('93');
  towerRow = '<tr class="vehicle_select_table_tr" vehicle_type="TS 6/7" data-distance="30"><td><input type="checkbox" class="vehicle_checkbox" name="vehicle_ids[]" vehicle_type_id="1" fms="2" building_id="100_1" trailer_vehicle_id="0" value="82"></td></tr>';
  apiExtraVehicles.push({ id: 82, building_id: 100, vehicle_type: 1, fms_real: 2, assigned_personnel_count: 7 });
  const trailerSent = await w.__mks.alarmMissionInBackground('93');
  apiExtraVehicles = [];
  const checks = {
    robotSelected: robotSelected.join() === '71,72',
    robotMissLogged,
    abAndRietkapSelected: thatchSelected.join() === '61,62,63',
    eventsFirst: eventFirst === '▶ Alarmeren → Sinterklaas pakjes bezorgen' && eventOff === '▶ Alarmeren → Bijna klaar',
    worklistPicksAlmostDone: wlText === '▶ Alarmeren → Bijna klaar' && gameNextClicked && pending?.id === '503',
    worklistRedirects: redirected && gameNextDoc.location.href === '/missions/503' && !w.sessionStorage.getItem('mks_worklist_next'),
    brushRecognised: brushSelected.join() === '52' && !/brush/.test(brushText),
    patientAmbulance: ambSelected.join() === '61',
    plainPatientAmbulance: plainSelected.join() === '63',
    ggbOnManyPatients: ggbOf(ggb5) && !ggbOf(ggb4),
    crewlessTrailerAlarmed: trailerSent === 'sent' && posted.some((p) => p[0] === '93:81,82' || p[0] === '93:82,81'),
    trailerStaysWithoutTractor: trailerNoTractor !== 'sent' && !posted.some((p) => p[0] === '93:81'),
    partialWaterStarted: partialFresh === 'incomplete' && partialStarted === 'sent' && posted.some((p) => p[0] === '94'),
    waterOnlyMission: waterOnlySent === 'sent' && posted[0].join() === '71' && posted.filter((p) => !String(p[0]).startsWith('93:') && p[0] !== '94').length === 1 && waterOnlyBig === 'incomplete' && !posted.some((p) => p[0] === '92'),
    holdIncomplete: holdTicked === 0 && /Overgeslagen/.test(holdText),
    rietMissingText: (() => { const r = w.__mks.parseMissingVehicles('Missende voertuigen: 1 DB-RI of RIA, 1 DB-VI of VIA'); return r.missing.thatched_firefighting === 1 && r.missing.livestock_hoist === 1 && !r.unknown.length; })(),
    abMissingText: (() => { const r = w.__mks.parseMissingVehicles('Missende voertuigen: 1 Hoofd Officier van Dienst, 1 AB'); return r.missing.mobile_air_vehicles === 1 && !r.unknown.length; })(),
    policeAmbulanceMissingText: (() => { const r = w.__mks.parseMissingVehicles('Missende voertuigen: 1 Hulpverleningsvoertuig, 1 Noodhulpeenheid, 2 Noodhulpeenheden, 1 Ambulance'); return r.missing.heavy_rescue_vehicles === 1 && r.missing.police_cars === 3 && r.missing.ambulances === 1 && !r.unknown.length; })(),
    newCategoriesMissingText: (() => { const r = w.__mks.parseMissingVehicles('Missende voertuigen: 1 Voorlichter, 1 Drone, 2 Schuimblusvoertuigen'); return r.missing.spokesman === 1 && r.missing.drone_fire === 1 && r.missing.foam === 2 && !r.unknown.length; })(),
    woMissingText: (() => { const r = w.__mks.parseMissingVehicles('Missende voertuigen: 1 Waterongevallenvoertuig / Oppervlaktereddingsteam'); return r.missing.diver_units === 1 && !r.unknown.length; })(),
    natuurbrandMissingText: w.__mks.parseMissingVehicles('Missende voertuigen: 1 Natuurbrandbestrijdingsvoertuig, 2 Tankautospuiten').missing.brush_trucks === 1,
    mapkitRing: added.overlays.length === 1 && added.overlays[0].o.style.strokeColor === '#f9a825',
    mapkitBadge: added.annotations.length === 1 && added.annotations[0].el.textContent === '1/2',
    // TS 12 arrives first and fills the missing TS; TS 11 is surplus; team TS 13 is never touched
    returnsOnlyLaterOwnTs: backCalls.length === 1 && backCalls[0].startsWith('/vehicles/11/'),
    usesMissionJs: backCalls.every((u) => u.includes('return=mission_js')),
    queuedNeverReturned: queuedBackCalls === 0,
    queuedWaterCounted: waterSelected.join() === '41' && /incl\. 2\.000 l in wachtrij/.test(waterText),
    queuedCountedInWindow: selectedTs === 0 && /In wachtrij hierheen/.test(panelText) && /2× TS/.test(panelText),
  };
  console.log(checks, errors.length ? errors : 'no errors');
  if (!checks.abAndRietkapSelected) console.log('thatch selected', thatchSelected, thatchWin.querySelector('.alert')?.textContent);
  if (!checks.brushRecognised) console.log('brush selected', brushSelected, 'panel:', brushText);
  if (!checks.queuedWaterCounted) console.log('water selected', waterSelected, 'panel:', waterText);
  if (!checks.queuedCountedInWindow) console.log('selected', selectedTs, 'panel:', panelText);
  process.exit(Object.values(checks).every(Boolean) && !errors.length ? 0 : 1);
})();
