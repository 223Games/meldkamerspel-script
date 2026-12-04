// VRU completeness: specials/trailers/regional status and achievements (v7.16.0)
const { JSDOM } = require('jsdom');
const path = require('path');
const code = require('fs').readFileSync(path.join(__dirname, '..', 'meldkamerspel.user.js'), 'utf8');
const body = code.replace(/\n\s*boot\(\);\s*\n\}\)\(\);\s*$/, '\nwindow.__mks = { vruExtrasStatus, recordAchievements, vehicleFinderRows, renderVehicleFinder, expansionStatus, renderExpansion, addExpansionPicker };\n})();');
if (body === code) throw new Error('footer not found');
const w = new JSDOM('<div id="mission_list"></div>', { url: 'https://www.meldkamerspel.com/', runScripts: 'outside-only' }).window;
Object.assign(w, { GM_getValue: (k, d) => d, GM_setValue: () => {}, GM_registerMenuCommand: () => {}, GM_xmlhttpRequest: () => {}, unsafeWindow: w });
w.eval('const GM_getValue=window.GM_getValue,GM_setValue=window.GM_setValue,GM_registerMenuCommand=window.GM_registerMenuCommand,GM_xmlhttpRequest=window.GM_xmlhttpRequest,unsafeWindow=window;' + body);

const st = (id, c) => ({ id, caption: `BRW 09-${c} Post`, level: 3 });
const stations = [st(1, '06'), st(2, '07')];
const veh = (id, type, b) => ({ id, vehicle_type: type, building_id: b });
const items = w.__mks.vruExtrasStatus(stations, [veh(1, 153, 1), veh(2, 154, 1), veh(3, 5, 2), veh(4, 24, 2)]);
const get = (k) => items.find((i) => i.key === k);
const fin = w.__mks.vehicleFinderRows('ab', stations, [veh(1, 153, 1), veh(3, 5, 2), veh(5, 5, 1)]);
const finRow = (c) => fin.rows.find((r) => r.code === c);
const box = w.__mks.renderVehicleFinder(stations, [veh(3, 5, 2)]);
const inp = box.querySelector('.mks-finder');
inp.value = 'AB';
inp.dispatchEvent(new w.Event('input'));
// Expansion plan: own posts next to the real places; one police bureau already stands beside 09-48 (Utrecht Noord)
const xst = [['48', 52.1, 5.1], ['46', 52.07, 5.11], ['01', 52.15, 5.38], ['66', 52.08, 5.23], ['27', 52.03, 5.09], ['43', 52.09, 5.05], ['39', 52.14, 5.04]].map(([c, lat, lng], i) => ({ id: 100 + i, caption: `BRW 09-${c} Post`, building_type: 0, latitude: lat, longitude: lng }));
const xpol = { id: 900, building_type: 5, caption: 'Politie Utrecht', latitude: 52.1005, longitude: 5.1005 };
const xs = w.__mks.expansionStatus(xst, [...xst, xpol]);
const bform = w.document.createElement('form');
bform.innerHTML = '<select id="building_building_type"><option value="">-</option><option value="5">P</option><option value="0">K</option></select><div class="form-group"><input id="building_name"></div>';
w.document.body.append(bform);
w.__mks.addExpansionPicker(bform, w.__mks.expansionStatus(xst, [...xst, xpol]), () => {});
const bsel = bform.querySelector('#building_building_type');
bsel.value = '5';
bsel.dispatchEvent(new w.Event('change', { bubbles: true }));
const bbox = bform.querySelector('select:not(#building_building_type)');
bbox.value = '0';
bbox.dispatchEvent(new w.Event('change', { bubbles: true }));
const xbox = w.__mks.renderExpansion(xst, [...xst, xpol], 5000000);
const checks = {
  buildPickerFillsName: bform.querySelector('#building_name').value.startsWith('Politiebureau') && /Marco Pololaan/.test(bform.textContent) && bform.querySelector('select:not(#building_building_type)').options.length > 3,
  expansionCounts: xs.find((x) => x.key === 'police').have === 1 && xs.find((x) => x.key === 'police').missing === 4 && xs.find((x) => x.key === 'ambulance').missing === 10 && xs.find((x) => x.key === 'me').missing === 1,
  expansionSkipsCovered: !xs.find((x) => x.key === 'police').spots.some((sp) => sp.name === 'Utrecht Noord') && xs.find((x) => x.key === 'police').spots[0].name === 'Utrecht Zuid' && xs.find((x) => x.key === 'ambulance').spots[0].name === 'Utrecht Diakonessenhuis',
  expansionRenders: /Politiebureau/.test(xbox.textContent) && /Hoofdbureau/.test(xbox.textContent) && /Kaap Hoorndreef|Marco Pololaan/.test(xbox.textContent) && /Diakonessenhuis/.test(xbox.textContent) && /09-111/.test(xbox.textContent) && /MD 44/.test(xbox.textContent) && /OvD-P 1966/.test(xbox.textContent) && xbox.querySelectorAll('[data-mks-step="now"]').length === 1 && /1\/5/.test(xbox.textContent),
  finderRenders: /09-64/.test(box.textContent) && /nog niet gebouwd/.test(box.textContent) && /1\/\d+ op de officiële plek/.test(box.textContent),
  finderAbPosts: finRow('07')?.have === 1 && finRow('07')?.need === 1 && finRow('64')?.built === false && fin.owned.length === 2,
  finderAlias: w.__mks.vehicleFinderRows('sl', stations, []).rows.length > 0 && w.__mks.vehicleFinderRows('zzz', stations, []).rows.length === 0,
  finderExtraLabel: w.__mks.vehicleFinderRows('DB-RI', stations, [veh(1, 153, 1)]).rows.find((r) => r.code === '06')?.have === 1,
  rietDoneAt06: get('riet@06').missing === 0 && get('ria@06').missing === 0,
  rietUnbuiltPostOpen: get('riet@37').missing === 1 && get('riet@37').unbuilt === true,
  abDoneAt07: get('ab@07').missing === 0 && get('ab@64').unbuilt === true,
  regionalAgsNeedsTwo: get('ags@regio').missing === 1, // one AGS owned, West + Oost wanted
  regionalHovdOpen: get('hovd@regio').missing === 2,
  achievementsKept: (() => {
    w.__mks.recordAchievements(['x@1']);
    const first = JSON.parse(w.localStorage.getItem('mks_vru_achieved_v1'))['x@1'];
    w.__mks.recordAchievements(['x@1', 'y@2']);
    const d = JSON.parse(w.localStorage.getItem('mks_vru_achieved_v1'));
    return d['x@1'] === first && !!d['y@2'];
  })(),
};
console.log(checks);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
