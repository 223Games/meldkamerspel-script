// VRU completeness: specials/trailers/regional status and achievements (v7.16.0)
const { JSDOM } = require('jsdom');
const path = require('path');
const code = require('fs').readFileSync(path.join(__dirname, '..', 'meldkamerspel.user.js'), 'utf8');
const body = code.replace(/\n\s*boot\(\);\s*\n\}\)\(\);\s*$/, '\nwindow.__mks = { parseEventTasks, eventTaskBonusFor, demandOverview, frequencyWeights, shortageOverview, shortageLabel, educationByStation, parseCoursePicker, parseSchoolingPeople, courseFormBody, trainingNeeds, shortageSteps, shortageTrained, rarityBonuses, parseAcademyPage, academyLine, santaClaimLinks, parseCrewPage, carsWithoutCrew, selectVehicles, vruExtrasStatus, recordAchievements, vehicleFinderRows, renderVehicleFinder, expansionStatus, setOvdpWaiting, renderExpansion, addExpansionPicker, planExpansionOps, expansionBuildingName, expansionUpgradeSteps, busyHintLines, expansionSteps, expansionShopModel, soloNumbers, forceRenameExpansion, staffingLines, staffingStatus, stuckGuide, mergePlans, pickHospitalLink, describePlanStep, planRecalls, planSurplusRedirects, planPostCrew, planPaBalance, vehicleCategories, pickPrisonerLinks, isEscalated, missionValue, planFireRenames, learnSuffixes, missionPriority, refreshStarted, sceneCounts, applyUrgency, initActivityBar, trackedInterval, activityNote, activityTasks, isUnstaffedPoliceMission, planAbandon, hopelessMissionIds, specialistHome, specialistReadiness, expansionSteps, hospitalLevelSteps, parseHospitalLoad, parseLevelOptions, stationExtensionNeeded, extensionForVehicle, policeAmbulanceSpecials, academySteps, educationAt, educationState, setPoliceEducation: (v) => { policeEducation = v; }, parseWaterTable, fleetWaterMax, setWaterTable: (t) => { waterTable = t; }, NON_FIRE_MISSING, parseNextLevelPrice, escalationAckButtons, renderUnitSpecialists, renderCostOverview };\n})();');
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
const opsB = [{ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, hiring_phase: 0, hiring_automatic: false, personal_count: 2 }, { id: 2, caption: 'AWB 09-111 Utrecht Diakonessenhuis', building_type: 3, hiring_phase: 0, personal_count: 9 }];
opsB.push({ id: 3, caption: 'Ambulance standplaats Utrecht Diakonessenhuis', building_type: 3, hiring_phase: 0, personal_count: 3 });
const opsV = [{ id: 10, building_id: 1, caption: 'DA Noodhulp' }, { id: 11, building_id: 1, caption: 'POL 42-02 DB Noodhulp' }, { id: 12, building_id: 2, caption: 'Ambulance' }, { id: 13, building_id: 2, caption: 'AWB 09-111 Ambulance' }, { id: 14, building_id: 3, caption: 'Ambulance' }];
const ops = w.__mks.planExpansionOps(opsB, opsV, 1e12, {});
const ops2 = w.__mks.planExpansionOps([{ ...opsB[0], personal_count: 4, hiring_phase: 3 }], opsV, 1e12, {});
const upg = w.__mks.expansionUpgradeSteps([{ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, level: 0 }], [{ building_id: 1 }]);
const xbox = w.__mks.renderExpansion(xst, [...xst, xpol], 5000000);
const nho = w.__mks.planExpansionOps([{ id: 5, caption: 'POL 42 Utrecht Noord', building_type: 5, hiring_phase: 3, personal_count: 9 }], [{ id: 60, building_id: 5, caption: 'POL 42-06 NH-O', vehicle_type: 59 }, { id: 61, building_id: 5, caption: 'NH-O', vehicle_type: 59 }], 1e12, {});
const gap = w.__mks.planExpansionOps([{ id: 5, caption: 'POL 44 Utrecht Zuid', building_type: 5, hiring_phase: 3, personal_count: 9 }], [{ id: 50, building_id: 5, caption: 'POL 44-02 DA Noodhulp' }], 1e12, {});
const hint = w.__mks.busyHintLines({ police_cars: 1 }, [{ building_id: 1 }, { building_id: 4 }], [{ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, level: 0 }, { id: 4, caption: 'POL 44 Utrecht Zuid', building_type: 5, level: 1 }]);
const stp = w.__mks.expansionSteps(w.__mks.expansionStatus(xst, [...xst, xpol]), [{ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, level: 1 }, { id: 2, caption: 'POL 44 Utrecht Zuid', building_type: 5, level: 0 }, { id: 3, caption: 'AWB 09-111 Utrecht Diakonessenhuis', building_type: 3, level: 1 }], [{ building_id: 1 }, { building_id: 2 }, { building_id: 3 }], 20000);
const shopCards = [{ typeId: 22, name: 'DA Noodhulp', href: '/x/22', price: 5000, maxCrew: 2 }, { typeId: 16, name: 'Ambulance', href: '/x/16', price: 5000, maxCrew: 2 }, { typeId: 52, name: 'RR', href: '/x/52', price: 2500, maxCrew: 1 }, { typeId: 103, name: 'MICU', href: '/x/103', price: 30000, maxCrew: 3, need: { n: 15, kind: 'ambulance' } }];
const shopPol = w.__mks.expansionShopModel({ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, level: 1 }, [], [{ building_id: 1, caption: 'POL 42-01 DA Noodhulp' }], shopCards);
const shopAmb = w.__mks.expansionShopModel({ id: 2, caption: 'AWB 09-111 Utrecht Diakonessenhuis', building_type: 3, level: 1 }, [], [{ building_id: 2, caption: 'AWB 09-111 Ambulance' }], shopCards);
const fr = w.__mks.planExpansionOps(
  [{ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, hiring_phase: 3 }, { id: 3, caption: 'AWB 09-111 Utrecht Diakonessenhuis', building_type: 3, hiring_phase: 3 }],
  [{ id: 10, building_id: 1, caption: 'DA Noodhulp', vehicle_type_caption: 'DA Noodhulp' }, { id: 11, building_id: 1, caption: 'POL 42-05 Mijn auto', vehicle_type_caption: 'DB Noodhulp' }, { id: 12, building_id: 3, caption: 'Ambulance 1', vehicle_type_caption: 'Ambulance' }, { id: 13, building_id: 3, caption: 'AWB 09-111 Ambulance', vehicle_type_caption: 'Ambulance' }, { id: 14, building_id: 3, caption: 'x', vehicle_type_caption: 'RR' }],
  1e12, {}, { force: true },
);
const sl = w.__mks.staffingLines(
  [{ id: 1, caption: 'POL 44 Utrecht Zuid', building_type: 5, personal_count: 2, hiring_phase: 3 }, { id: 2, caption: 'AWB 09-111 X', building_type: 3, personal_count: 3, hiring_phase: 0 }],
  [{ building_id: 1 }, { building_id: 1 }, { building_id: 1 }, { building_id: 2 }],
);
const ss = w.__mks.staffingStatus(
  [{ id: 1, caption: 'POL 44', building_type: 5, personal_count: 2 }, { id: 2, caption: 'AWB x', building_type: 3, personal_count: 3 }, { id: 3, caption: 'POL 9', building_type: 5, personal_count: 4 }],
  [{ building_id: 1 }, { building_id: 1 }, { building_id: 1 }, { building_id: 2 }, { building_id: 2 }, { building_id: 3 }, { building_id: 3 }],
);
const sg = w.__mks.stuckGuide(
  [{ id: 3, caption: 'AWB 09-111 X', building_type: 3, personal_count: 4, enabled: false, level: 1 }, { id: 9, caption: 'Zkh', building_type: 2 }],
  [{ building_id: 3, fms_real: 2 }, { building_id: 3, fms_real: 2 }],
  { patients: 14, noodhulp: 2, missing: { Redvoertuig: 3 } },
);
const mp = w.__mks.mergePlans(
  [{ kind: 'vehicle', value: 34, cost: 120000 }, { kind: 'station', value: 10, cost: 300000 }],
  [{ kind: 'car', value: 50, cost: 5000, title: 'AWB' }, { kind: 'level', value: 8, cost: 55000, title: 'POL' }],
);
const tr = (name, km, beds, cost, dept, id) => `<tr><td>${name}</td><td class="hidden-xs">${km} km</td><td class="hidden-xs">${beds}</td><td class="hidden-xs">${cost} %</td><td class="hidden-xs"><span class="label ${dept ? 'label-success' : 'label-warning'}">${dept ? 'Ja' : 'Nee'}</span></td><td><a href="/vehicles/1/patient/${id}">Aanrijden</a></td></tr>`;
const hospDoc = new (require('jsdom').JSDOM)(`<table>${tr('Dichtbij zonder afdeling', '10,5', '5 / 10', 0, false, 1)}${tr('Vol', '8', '0 / 10', 0, true, 2)}${tr('Gouda', '43,53', '10 / 10', 10, true, 3)}${tr('AMC', '37,8', '28 / 30', 0, true, 4)}</table><a href="/vehicles/1/patient/-1">Zonder transport</a>`).window.document;
const hs = w.__mks.expansionSteps([], [{ id: 1, caption: 'AWB 09-111 X', building_type: 3, level: 1 }], [], 1e9, { patients: 14 }).find((x) => x.key === 'hospital');
const hsNone = w.__mks.expansionSteps([], [{ id: 2, caption: 'UMC Utrecht', building_type: 2 }], [], 1e9, {}).filter((x) => x.key === 'hospital').map((x) => x.title).join() === 'Ziekenhuis Diakonessenhuis Utrecht,Ziekenhuis St. Antonius Ziekenhuis Nieuwegein,Ziekenhuis Meander Medisch Centrum Amersfoort';
const v1 = w.__mks.describePlanStep({ kind: 'exp-level', icon: '🚔', title: 'POL 42', action: 'van level 1 naar level 2 + DA', why: 'plekken vol', url: '/buildings/1/expand' }, {});
const v2 = w.__mks.describePlanStep({ kind: 'station', u: { code: '48', name: 'Utrecht Noord', specialists: [] } }, {});
// Two HOvD (type 19): one is driving to mission A, which is stuck on an AL nobody has; mission B only needs a HOvD
const rc = w.__mks.planRecalls({
  missions: [
    { id: '1', caption: 'Brand A', typeId: '10', state: 'red', missing: { missing: { platform_trucks: 1 }, unknown: [] } },
    { id: '2', caption: 'Brand B', typeId: '11', state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } },
  ],
  vehicles: [{ id: 501, caption: 'HOvD 1', vehicle_type: 19, fms_real: 3, target_id: 1, building_id: 1 }, { id: 502, caption: 'AL 1', vehicle_type: 2, fms_real: 6, building_id: 1 }],
  enabledBuildings: new Set([1]), types: {}, credits: { 10: 100, 11: 500 },
});
const rcNone = w.__mks.planRecalls({
  missions: [{ id: '1', caption: 'Brand A', typeId: '10', state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } }],
  vehicles: [{ id: 501, caption: 'HOvD 1', vehicle_type: 19, fms_real: 3, target_id: 1, building_id: 1 }], enabledBuildings: new Set([1]), types: {},
});
// On scene: ambulance never recalled; vehicle on a patient mission never recalled; plain scene unit is
const base = {
  missions: [
    { id: '1', caption: 'Brand A', typeId: '10', state: 'red', missing: { missing: { platform_trucks: 1 }, unknown: [] } },
    { id: '2', caption: 'Brand B', typeId: '11', state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } },
  ],
  enabledBuildings: new Set([1]), types: {},
};
const sceneHovd = { id: 601, caption: 'HOvD 2', vehicle_type: 19, fms_real: 4, target_id: 1, building_id: 1 };
const ownedAl = { id: 603, caption: 'AL 9', vehicle_type: 2, fms_real: 6, building_id: 1 };
const rcScene = w.__mks.planRecalls({ ...base, vehicles: [sceneHovd, ownedAl] });
const rcPatients = w.__mks.planRecalls({ ...base, vehicles: [sceneHovd, ownedAl], patientMissions: new Set(['1']) });
const rcAmb = w.__mks.planRecalls({
  ...base,
  missions: [base.missions[0], { id: '2', caption: 'Ongeval', typeId: '11', state: 'red', missing: { missing: { ambulances: 1 }, unknown: [] } }],
  vehicles: [{ id: 602, caption: 'AWB 1', vehicle_type: 16, fms_real: 4, target_id: 1, building_id: 1 }],
});
// Layer 2: mission 1 wants 2 TS but has 3 there (1 surplus); mission 2 lacks one TS and nothing is free -> take the surplus one
const surTypes = { 10: { r: { firetrucks: 2 } }, 11: { r: { firetrucks: 2 } } };
const surVeh = (id, target, fms = 4) => ({ id, caption: `TS ${id}`, vehicle_type: 0, fms_real: fms, target_id: target, building_id: 1 });
const surMissions = [
  { id: '1', caption: 'Brand A', typeId: '10', state: 'green' },
  { id: '2', caption: 'Brand B', typeId: '11', state: 'red', missing: { missing: { firetrucks: 1 }, unknown: [] } },
];
const surIn = { missions: surMissions, enabledBuildings: new Set([1]), types: surTypes, credits: { 10: 100, 11: 500 } };
const surOk = w.__mks.planSurplusRedirects({ ...surIn, vehicles: [surVeh(1, 1), surVeh(2, 1), surVeh(3, 1), surVeh(4, 2)] });
const surNone = w.__mks.planSurplusRedirects({ ...surIn, vehicles: [surVeh(1, 1), surVeh(2, 1), surVeh(4, 2)] }); // no surplus: nothing moves
const surPatients = w.__mks.planSurplusRedirects({ ...surIn, vehicles: [surVeh(1, 1), surVeh(2, 1), surVeh(3, 1), surVeh(4, 2)], patientMissions: new Set(['1']) });
// Crew plan: specialist vehicle gets the educated person, the rest is filled with untrained people, then 1 reserve
const cp = (o) => w.__mks.planPostCrew({
  people: [
    { id: 'A', name: 'A', keys: ['x'], boundVehicleId: null }, { id: 'B', name: 'B', keys: [], boundVehicleId: null },
    { id: 'C', name: 'C', keys: [], boundVehicleId: null }, { id: 'D', name: 'D', keys: [], boundVehicleId: null },
    { id: 'E', name: 'E', keys: [], boundVehicleId: null, status: 'In opleiding' },
  ],
  vehicles: [{ id: 1, caption: 'Spec', base: 2, max: 3, key: 'x' }, { id: 2, caption: 'Gewoon', base: 1, max: 2, key: null }],
  ...o,
});
const cpA = cp({});
const cpNone = cp({ reserve: 0 });
const cpKeep = w.__mks.planPostCrew({ people: [{ id: 'A', name: 'A', keys: [], boundVehicleId: 2 }, { id: 'B', name: 'B', keys: [], boundVehicleId: null }], vehicles: [{ id: 1, caption: 'V1', base: 1, max: 1, key: null }, { id: 2, caption: 'V2', base: 1, max: 1, key: null }], restructure: false, reserve: 0 });
const pdoc = new w.DOMParser().parseFromString('<a href="/missions/1/gefangene/entlassen?vehicle_id=2">Arrestant vrijlaten</a>', 'text/html');
const pdoc2 = new w.DOMParser().parseFromString('<a href="/vehicles/2/gefangene/9">Cel</a><a href="/missions/1/gefangene/entlassen?vehicle_id=2">x</a>', 'text/html');
const pl = w.__mks.pickPrisonerLinks(pdoc);
const pl2 = w.__mks.pickPrisonerLinks(pdoc2);
w.__mks.trackedInterval('Testtaak', async () => { w.__mks.activityNote('Testtaak', 'klaar'); }, 60000, 10);
Object.defineProperty(w.document, 'hidden', { value: false, configurable: true });
w.__mks.initActivityBar();
const barText = w.document.body.textContent;
// Deadlock: two missions each need 2 Noodhulp, each has one on scene, none free: the better paying one gets the other's unit
const dl = (c1, c2) => w.__mks.planRecalls({
  missions: [
    { id: '1', caption: 'Hoog', typeId: '10', state: 'yellow', missing: { missing: { police_cars: 1 }, unknown: [] } },
    { id: '2', caption: 'Laag', typeId: '11', state: 'yellow', missing: { missing: { police_cars: 1 }, unknown: [] } },
  ],
  vehicles: [{ id: 701, caption: 'DA 1', vehicle_type: 22, fms_real: 4, target_id: 1, building_id: 1 }, { id: 702, caption: 'DA 2', vehicle_type: 22, fms_real: 4, target_id: 2, building_id: 1 }],
  enabledBuildings: new Set([1]), types: {}, credits: { 10: c1, 11: c2 },
});
const dlMove = dl(500, 100);
const dlEqual = dl(100, 100);
// A mission also asks for a Voorlichter you own none of: that must not make the mission "stuck" for recall planning
const unownedRc = w.__mks.planRecalls({
  missions: [
    { id: '1', caption: 'Brand A', typeId: '10', state: 'red', missing: { missing: { platform_trucks: 1 }, unknown: [] } },
    { id: '2', caption: 'Brand B', typeId: '11', state: 'red', missing: { missing: { mobile_command_vehicles: 1, spokesman: 1 }, unknown: [] } },
  ],
  vehicles: [{ id: 501, caption: 'HOvD 1', vehicle_type: 19, fms_real: 3, target_id: 1, building_id: 1 }, { id: 502, caption: 'AL 1', vehicle_type: 2, fms_real: 6, building_id: 1 }],
  enabledBuildings: new Set([1]), types: {}, credits: { 10: 100, 11: 500 },
});
const fb = [{ id: 1, caption: 'BRW 09-08 De Bilt', building_type: 0 }, { id: 2, caption: 'BRW 09-04 Bunschoten', building_type: 0 }, { id: 3, caption: 'BRW 09-29 Oudewater', building_type: 0 }];
const fv = [
  { id: 10, building_id: 1, vehicle_type: 56, caption: 'DA-VL' },
  { id: 11, building_id: 2, vehicle_type: 31, caption: 'BRW 09-0497 CO' },
  { id: 12, building_id: 1, vehicle_type: 31, caption: 'CO' },
  { id: 13, building_id: 3, vehicle_type: 155, caption: 'DB-VI' },
  { id: 14, building_id: 1, vehicle_type: 3, caption: 'BRW 09-0801 OvD' },
];
const fnPlan = w.__mks.planFireRenames(fb, fv);
const fnPlan2 = w.__mks.planFireRenames(fb, [
  { id: 20, building_id: 1, vehicle_type: 10, caption: 'Slangenwagen' },
  { id: 21, building_id: 2, vehicle_type: 34, caption: 'Watertankwagen' },
  { id: 22, building_id: 3, vehicle_type: 999, caption: 'WOA' },
]);
// A mission with 12 vehicles on scene that only misses a HOvD is nearly done: nothing is taken from it, and it goes first
const sceneVeh = Array.from({ length: 12 }, (_, i) => ({ id: 800 + i, caption: `TS ${i}`, vehicle_type: 1, fms_real: 4, target_id: 1, building_id: 1 }));
const nd = w.__mks.planRecalls({
  missions: [
    { id: '1', caption: 'Sporthal', typeId: '10', state: 'yellow', missing: { missing: { platform_trucks: 1 }, unknown: [] } },
    { id: '2', caption: 'Lekkage', typeId: '11', state: 'red', missing: { missing: { platform_trucks: 1 }, unknown: [] } },
  ],
  vehicles: [...sceneVeh, { id: 899, caption: 'AL 1', vehicle_type: 2, fms_real: 4, target_id: 1, building_id: 1 }, { id: 898, caption: 'AL 2', vehicle_type: 2, fms_real: 6, building_id: 1 }],
  enabledBuildings: new Set([1]), types: {}, credits: { 10: 100, 11: 900 },
});
const urgentP = w.__mks.missionPriority({ id: '1', typeId: '10', urgent: 80 }, { 10: 100 }, {});
const calmP = w.__mks.missionPriority({ id: '2', typeId: '11', urgent: 0 }, { 11: 1000 }, {});
const seenBars = new Map([['a', 96], ['b', 60], ['c', 100]]);
const ub = w.__mks.applyUrgency([{ id: 'a', bar: 95 }, { id: 'b', bar: 60 }, { id: 'c', bar: 100 }, { id: 'd', bar: 2 }, { id: 'e', bar: null }], seenBars);
// Impossible mission: needs 3 VEB, you own 2 and both are there; another mission needs 1 VEB (+ an HOvD you have free)
const hp = w.__mks.planRecalls({
  missions: [
    { id: '1', caption: 'Akkerbrand', typeId: '10', state: 'yellow', missing: { missing: { gwmess: 1 }, unknown: [] } },
    { id: '2', caption: 'LPG', typeId: '11', state: 'red', missing: { missing: { gwmess: 1, mobile_command_vehicles: 1 }, unknown: [] } },
  ],
  vehicles: [
    { id: 901, caption: 'VEB 1', vehicle_type: 11, fms_real: 4, target_id: 1, building_id: 1 },
    { id: 902, caption: 'VEB 2', vehicle_type: 11, fms_real: 4, target_id: 1, building_id: 1 },
    ...Array.from({ length: 12 }, (_, i) => ({ id: 910 + i, caption: `TS ${i}`, vehicle_type: 1, fms_real: 4, target_id: 1, building_id: 1 })),
    { id: 903, caption: 'HOvD 1', vehicle_type: 19, fms_real: 2, building_id: 1 },
  ],
  enabledBuildings: new Set([1]), types: {}, credits: { 10: 100, 11: 300 },
});
const polOnly = { id: '5', state: 'red', typeId: '1', missing: { missing: { police_cars: 2 }, unknown: [] } };
const polFire = { id: '6', state: 'red', typeId: '1', missing: { missing: { police_cars: 2, firetrucks: 1 }, unknown: [] } };
const abVeh = [
  { id: 1, vehicle_type: 11, fms_real: 4, target_id: 7, building_id: 1 },
  { id: 2, vehicle_type: 11, fms_real: 4, target_id: 7, building_id: 1 },
  { id: 3, vehicle_type: 1, fms_real: 3, target_id: 7, building_id: 1 },
  { id: 4, vehicle_type: 16, fms_real: 4, target_id: 7, building_id: 1 },
];
const abMissions = [{ id: '7', state: 'yellow', typeId: '1', missing: { missing: { gwmess: 1 }, unknown: [] } }];
const abSeen = new Map();
const abFirst = w.__mks.planAbandon({ missions: abMissions, vehicles: abVeh, types: {}, seen: abSeen });
const abSecond = w.__mks.planAbandon({ missions: abMissions, vehicles: abVeh, types: {}, seen: abSeen });
const crewVeh = [
  { id: 1, caption: 'POL 1', vehicle_type: 22, fms_real: 2, building_id: 1, assigned_personnel_count: null },
  { id: 2, caption: 'POL 2', vehicle_type: 22, fms_real: 4, target_id: 8, building_id: 1, assigned_personnel_count: 2 },
  { id: 3, caption: 'BRW TS', vehicle_type: 17, fms_real: 4, target_id: 8, building_id: 1, assigned_personnel_count: 6 },
];
const crewPlan = w.__mks.planRecalls({
  missions: [{ id: '9', caption: 'Poldermelding', typeId: '1', state: 'red', missing: { missing: { police_cars: 1 }, unknown: [] } }, { id: '8', caption: 'Andere', typeId: '1', state: 'yellow', missing: { missing: { firetrucks: 1 }, unknown: [] } }],
  vehicles: crewVeh, enabledBuildings: new Set([1]), types: {}, credits: {},
});
const woSp = { name: 'Waterongevallenvoertuig', shop: { typeId: 33 } };
const stWith = { id: 1, caption: 'BRW 09-01 A', latitude: 52, longitude: 5, extensions: [{ type_id: 6 }] };
const stVru = { id: 2, caption: 'BRW 09-04 B', latitude: 52.1, longitude: 5.1, extensions: [] };
const woHomeFree = w.__mks.specialistHome(woSp, [stWith, stVru], []);
const woHomePaid = w.__mks.specialistHome(woSp, [{ ...stWith, extensions: [] }, stVru], []);
const woReady = w.__mks.specialistReadiness({ ownedAt: [], allowed: true, shop: { price: 10000, minCrew: 4 }, education: 'Duiker', trained: 1, home: woHomePaid });
const nbPlain = w.__mks.specialistHome({ name: 'NB (natuurbrandvoertuig, spelcode "brush")', shop: { typeId: 12 } }, [stVru], []);
const nbSpecial = w.__mks.specialistHome({ name: 'DB-Handcrew', shop: { typeId: 999 } }, [stVru], []);
const needWithout = w.__mks.stationExtensionNeeded({ name: 'WO', typeId: 33 }, { extensions: [] });
const needWith = w.__mks.stationExtensionNeeded({ name: 'WO', typeId: 33 }, { extensions: [{ type_id: 6 }] });
const checks = {
  idleExtension: needWithout?.price === 400000 && needWith === null,
  nbExtension: !nbPlain.extension && nbSpecial.extension?.price === 100000,
  // Every fire-station extension is looked up by the shop's vehicle label (list from the live building page)
  extraHeadOffice: (() => {
    const hq = { id: 9, caption: 'POL ME Utrecht Centrum', building_type: 11, level: 0, latitude: 52.09, longitude: 5.12 };
    const waiting = (n) => Array.from({ length: n }, () => ({ state: 'red', missing: { missing: { ovdp: 1 }, unknown: [] } }));
    const posts = [{ id: 1, caption: 'TS 09-46 Utrecht', latitude: 52.09, longitude: 5.12 }];
    const me = () => w.__mks.expansionStatus(posts, [hq]).find((x) => x.key === 'me');
    w.__mks.setOvdpWaiting(waiting(2));
    const none = me().missing === 0;
    w.__mks.setOvdpWaiting(waiting(3));
    const one = me();
    const step = w.__mks.expansionSteps(w.__mks.expansionStatus(posts, [hq]), [hq], [], 1e6, {}).find((x) => x.key === 'me');
    w.__mks.setOvdpWaiting(waiting(0));
    return none && one.missing === 1 && one.spots[0].name !== 'Utrecht Centrum' && !!step && /OvD-P/.test(step.why) && step.shortage === true;
  })(),
  policeAmbulanceSpecials: (() => {
    const pol = { id: 1, caption: 'POL 44 Utrecht Zuid', building_type: 5, level: 3, extensions: [] };
    const polExt = { ...pol, extensions: [{ type_id: 12, available: true, enabled: true }] };
    const amb = { id: 2, caption: 'AWB 09-124 Utrecht', building_type: 3, level: 2, extensions: [] };
    const none = w.__mks.policeAmbulanceSpecials([pol, amb], []);
    const withExt = w.__mks.policeAmbulanceSpecials([polExt, amb], []);
    const owned = w.__mks.policeAmbulanceSpecials([polExt], [{ building_id: 1, caption: 'POL 44-05 SIV-P' }]);
    const siv = none.steps.find((s) => /SIV-P/.test(s.action));
    const sivExt = withExt.steps.find((s) => /SIV-P/.test(s.action));
    const ggb = none.steps.find((s) => /GGB/.test(s.action));
    const nht0 = w.__mks.policeAmbulanceSpecials([amb], []).steps.find((s) => /NHT/.test(s.action));
    const hq = { id: 9, caption: 'POL ME Hoofdbureau', building_type: 11, level: 0, extensions: [] };
    const hqSteps = w.__mks.policeAmbulanceSpecials([hq], [{ building_id: 9, caption: 'POL ME-01 OVD-P' }]).steps;
    const hqExt = w.__mks.policeAmbulanceSpecials([{ ...hq, extensions: [{ type_id: 0 }] }], [{ building_id: 9, caption: 'POL ME-01 OVD-P' }]).steps.find((s) => /OvD-P/.test(s.action));
    const hqTwo = w.__mks.policeAmbulanceSpecials([hq], [{ building_id: 9, caption: 'POL ME-01 OVD-P' }, { building_id: 9, caption: 'POL ME-02 OVD-P' }]).steps;
    const hqOk = hqSteps.find((s) => /OvD-P/.test(s.action))?.cost === 50000 && hqExt?.cost === 10000 && !hqTwo.some((s) => /OvD-P/.test(s.action))
      && hqSteps.find((s) => /Waterwerper/.test(s.action))?.cost === 150000 && hqSteps.find((s) => /Hondenbrigade/.test(s.action))?.cost === 118000 && hqSteps.find((s) => /Arrestatieteam/.test(s.action))?.cost === 235000;
    const hqShort = w.__mks.policeAmbulanceSpecials([{ ...hq, personal_count: 2 }], []).steps.find((s) => /ME-sectie/.test(s.action));
    const crewOk = hqShort?.crewShort === true && /personeel 2, nodig 6/.test(hqShort.why);
    const ambPending = { ...amb, extensions: [{ type_id: 1, available: false, available_at: new Date(Date.now() + 4.5 * 86400e3).toISOString() }] };
    const pend = w.__mks.policeAmbulanceSpecials([ambPending], []).steps.find((s) => /NHT/.test(s.action));
    const pendOk = !!pend && pend.waiting === true && pend.cost === 15000 && /nog ±5 dagen/.test(pend.why) && pend.value < nht0.value;
    const voa = none.steps.find((s) => /DB-VOA/.test(s.action));
    const nht = none.steps.find((s) => /NHT/.test(s.action));
    return pendOk && hqOk && crewOk && !!voa && !/eerst uitbreiding/.test(voa.why) && !!nht && !/eerst uitbreiding/.test(nht.why) && !!siv && siv.cost === 135000 && /LE-Dienst/.test(siv.why) && !!sivExt && sivExt.cost === 35000 && !!ggb && ggb.cost === 245000
      && none.blocked.some((x) => x.item.id === 'ovdg') && none.steps.some((s) => /Berger-G/.test(s.action)) && !owned.steps.some((s) => /SIV-P/.test(s.action));
  })(),
  allExtensions: (() => {
    const f = (label) => w.__mks.extensionForVehicle({ label })?.typeId ?? null;
    const dash = w.__mks.extensionForVehicle({ name: 'DB–Speurhonden Dienstbus' })?.typeId;
    return f('WO') === 6 && f('TS-OR') === 6 && f('CT (6x6)') === 8 && f('SB') === 13 && f('DA-SIG') === 14 && f('VW-NB') === 15 && f('TS-USAR') === 16 && f('TS-STH') === 17 && f('DB-VZ') === 20 && f('DB-AH') === 21 && f('DB-TDV') === 22 && f('TS-IB') === 23 && f('TS-BO') === 24 && f('TS-Spoor') === 25 && dash === 16 && f('TS') === null && f('NB') === null && f('HV') === null && f('DB-RI') === null;
  })(),
  woExtension: woHomeFree.station.id === 1 && woHomeFree.extension === null && woHomePaid.extension?.price === 400000 && woReady.ready === false && woReady.totalCost === 410000 && woReady.steps.length === 2,
  crewlessNotFree: crewPlan.length === 1 && crewPlan[0].target.id === '9' && crewPlan[0].vehicles[0].id === 2,
  levelPriceParse: w.__mks.parseNextLevelPrice('<p>Kosten: 100.000 Credits - 20 Coins. Uitbouwen naar level: 4 <input></p><p>Kosten: 200.000 Credits - 40 Coins.') === 100000 && w.__mks.parseNextLevelPrice('x') === null,
  nonFireMissing: ['Officier van Dienst - Politie', 'Officier van Dienst - Geneeskunde', 'Hondengeleider', 'Mobiele Eenheid'].every((n) => w.__mks.NON_FIRE_MISSING.test(n)) && !['Officier van Dienst - Brandweer', 'Tankautospuit', 'Hoofd Officier van Dienst - Brandweer'].some((n) => w.__mks.NON_FIRE_MISSING.test(n)),
  educationCheck: (() => {
    const hq = { id: 5, caption: 'POL ME X', building_type: 11, level: 0, personal_count: 6, extensions: [{ type_id: 0, available: true }] };
    const acad = { id: 8, caption: 'Politie Academie', building_type: 8 };
    const veh = [{ id: 1, caption: 'POL ME-01 OVD-P', vehicle_type: 35, building_id: 5, max_personnel_override: 1 }];
    const find = (res) => res.steps.find((x) => x.action === 'OvD-P (2e) kopen');
    const run = (people, bs = [hq, acad]) => { w.__mks.setPoliceEducation({ 5: people }); return w.__mks.policeAmbulanceSpecials(bs, veh); };
    const none = run([{ education: '', status: 'Beschikbaar', boundVehicleId: null }]);
    const noisy = none.steps.filter((x) => x.edu && /Mobiele Eenheid|Drone/.test(x.action)).length === 0; // ME/drone still need an extension first
    const training = run([{ education: '', status: 'In opleiding: Officier van Dienst - Politie', boundVehicleId: null }]);
    const ok = run([{ education: 'Officier van Dienst - Politie', status: 'Beschikbaar', boundVehicleId: null }]);
    const bound = run([{ education: 'Officier van Dienst - Politie', status: 'Beschikbaar', boundVehicleId: 1 }]);
    const noAcademy = run([{ education: '', status: 'Beschikbaar', boundVehicleId: null }], [hq]);
    const ovdEdu = (res) => res.steps.filter((x) => x.edu && /Officier van Dienst/.test(x.action));
    const eduStep = ovdEdu(none)[0];
    const res = noisy && !!eduStep && eduStep.tier === 0 && eduStep.cost === 0 && /Politie Academie/.test(eduStep.why) && eduStep.url === '/buildings/8' && find(none).waiting === true &&
      !ovdEdu(training).length && find(training).waiting === false && find(training).value < find(ok).value &&
      !ovdEdu(ok).length && find(ok).eduUnverified === false && /1 opgeleid/.test(find(ok).why) &&
      ovdEdu(bound).length === 1 && ovdEdu(noAcademy)[0].waiting === true;
    w.__mks.setPoliceEducation(null);
    return res;
  })(),
  ackEscalations: (() => {
    const d = w.document.createElement('div');
    d.innerHTML = '<div class="radio_message">7 TS <a class="radio_message_close">Begrepen</a> Het incident "X" heeft zich uitgebreid.</div><div class="radio_message">5 AMB <a class="radio_message_close">Begrepen</a> Kies een ziekenhuis</div>';
    return w.__mks.escalationAckButtons(d).length === 1;
  })(),
  ovdpNoCrew: (() => {
    const ms = [{ id: '5', state: 'yellow', typeId: '1', caption: 'Explosief', missing: { missing: { ovdp: 1 }, unknown: [] } }];
    const veh = (apc) => [
      { id: 1, vehicle_type: 35, fms_real: 2, assigned_personnel_count: apc, building_id: 1 },
      { id: 2, vehicle_type: 22, fms_real: 4, target_id: 5, assigned_personnel_count: 2, building_id: 1 },
      { id: 3, vehicle_type: 22, fms_real: 3, target_id: 5, assigned_personnel_count: 2, building_id: 1 },
    ];
    const seen = new Map();
    w.__mks.planAbandon({ missions: ms, vehicles: veh(null), types: {}, seen });
    const a = w.__mks.planAbandon({ missions: ms, vehicles: veh(null), types: {}, seen });
    const ok = w.__mks.planAbandon({ missions: ms, vehicles: veh(1), types: {}, seen: new Map() });
    return a.length === 1 && a[0].vehicles.length === 2 && ok.length === 0 && w.__mks.vehicleCategories({ vehicle_type: 35 }).includes('ovdp');
  })(),
  abandonImpossible: abFirst.length === 0 && abSecond.length === 1 && abSecond[0].vehicles.length === 4 && w.__mks.planAbandon({ missions: abMissions, vehicles: abVeh, types: {}, seen: abSeen, patientMissions: new Set(['7']) })[0].vehicles.length === 3,
  policeSkip: w.__mks.isUnstaffedPoliceMission(polOnly, {}, { police_cars: 1 }) === true && w.__mks.isUnstaffedPoliceMission(polOnly, {}, { police_cars: 2 }) === false && w.__mks.isUnstaffedPoliceMission(polFire, {}, {}) === false && w.__mks.isUnstaffedPoliceMission(polOnly, {}, { police_cars: 0 }, 5) === false && w.__mks.isUnstaffedPoliceMission({ ...polOnly, missing: { missing: { ambulances: 1 }, unknown: [] } }, {}, { ambulances: 0 }) === true,
  hopelessMission: hp.length === 1 && hp[0].target.id === '2' && hp[0].vehicles.length === 1 && hp[0].vehicles[0].fromId === '1',
  urgency: ub[0].urgent === 5 && ub[1].urgent === 0 && ub[2].urgent === 0 && ub[3].urgent === 98 && ub[4].urgent === 0,
  urgentBar: urgentP > calmP,
  // A bought AL and HW that both got the same call sign: the newer one moves up to the next free number
  duplicateCallSign: (() => {
    const plan = w.__mks.planFireRenames(fb, [
      { id: 30, building_id: 1, vehicle_type: 2, caption: 'BRW 09-0852 AL' },
      { id: 31, building_id: 1, vehicle_type: 18, caption: 'BRW 09-0852 AL' },
      { id: 32, building_id: 1, vehicle_type: 4, caption: 'BRW 09-0853 HV' },
    ]);
    return plan.length === 1 && plan[0].id === 31 && plan[0].to === 'BRW 09-0854 AL';
  })(),
  startedFirst: (() => {
    w.__mks.refreshStarted([{ fms_real: 3, target_id: 5 }, { fms_real: 1, target_id: 6 }]);
    const started = w.__mks.missionPriority({ id: '5', typeId: '10' }, { 10: 100 }, {});
    const fresh = w.__mks.missionPriority({ id: '6', typeId: '11' }, { 11: 1500 }, {});
    w.__mks.refreshStarted([]);
    return started > fresh;
  })(),
  startedDonorProtected: (() => {
    const input = {
      missions: [
        { id: '1', caption: 'Groot', typeId: '10', state: 'yellow', missing: { missing: { platform_trucks: 1 }, unknown: [] } },
        { id: '2', caption: 'Klein', typeId: '11', state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } },
      ],
      vehicles: [{ id: 501, caption: 'HOvD 1', vehicle_type: 19, fms_real: 3, target_id: 1, building_id: 1 }, { id: 502, caption: 'AL 1', vehicle_type: 2, fms_real: 6, building_id: 1 }],
      enabledBuildings: new Set([1]), types: {}, credits: { 10: 100, 11: 500 },
    };
    w.__mks.refreshStarted(input.vehicles);
    const protectedRun = w.__mks.planRecalls(input);
    w.__mks.refreshStarted([]);
    const free = w.__mks.planRecalls(input);
    w.__mks.refreshStarted(input.vehicles);
    const fresh = w.__mks.planRecalls({ ...input, stuckSince: new Map([['1', Date.now() - 5 * 60e3]]) }); // stuck 5 min: still protected
    const longStuck = w.__mks.planRecalls({ ...input, stuckSince: new Map([['1', Date.now() - 30 * 60e3]]) }); // stuck 30 min: released
    w.__mks.refreshStarted([]);
    return protectedRun.length === 0 && /Klein kreeg niets van Groot/.test(protectedRun.blocked.join()) && free.length === 1 && fresh.length === 0 && longStuck.length === 1;
  })(),
  waterHopeless: (() => {
    const html = '<div class="vehicle_type well">TS Tankautospuit Watertank: 2.000 L. <a href="/buildings/1/vehicle/1/17/credits">x</a></div><div class="vehicle_type well">SL Slangenwagen Watertank: +15% <a href="/buildings/1/vehicle/1/10/credits">x</a></div>';
    const table = w.__mks.parseWaterTable(html);
    const fleet = [{ id: 1, vehicle_type: 17, assigned_personnel_count: 6, fms_real: 2 }, { id: 2, vehicle_type: 17, assigned_personnel_count: 6, fms_real: 4 }, { id: 3, vehicle_type: 10, assigned_personnel_count: 3, fms_real: 2 }, { id: 4, vehicle_type: 17, assigned_personnel_count: 6, fms_real: 6 }];
    const max = w.__mks.fleetWaterMax(fleet, table); // 2 x 2000 in service, +15% = 4600
    w.__mks.setWaterTable(table);
    const types = { 1: { r: { water_needed: 6000 }, c: {} }, 2: { r: { water_needed: 4000 }, c: {} } };
    const set = w.__mks.hopelessMissionIds([{ id: 'a', typeId: '1', state: 'red' }, { id: 'b', typeId: '2', state: 'red' }], fleet, types);
    w.__mks.setWaterTable({});
    return max === 4600 && set.has('a') && !set.has('b');
  })(),
  nearlyDone: nd.length === 0 && w.__mks.missionPriority({ id: '1', typeId: '10' }, { 10: 100 }, { 1: 12 }) > w.__mks.missionPriority({ id: '2', typeId: '11' }, { 11: 900 }, {}),
  fireNamesSlWoa: fnPlan2.length === 3 && fnPlan2.find((r) => r.id === 20).to === 'BRW 09-0862 SW' && fnPlan2.find((r) => r.id === 21).to === 'BRW 09-0469 WT' && fnPlan2.find((r) => r.id === 22).to === 'BRW 09-2970 WOA',
  fireNames: fnPlan.length === 3 && fnPlan.find((r) => r.id === 10).to === "BRW 09-0895 VL" && fnPlan.find((r) => r.id === 12).to === 'BRW 09-0897 CO' && fnPlan.find((r) => r.id === 13).to === 'BRW 09-2969 DB-VI',
  eventTasks: (() => {
    const panel = (title, cur, tot, cr) => `<div class="panel task_panel hidden-xs"><div class="panel-heading">${title}</div><div class="task_body"><span>${cr} Credits</span><span>2 coins</span><div class="progress"><div class="progress-bar"></div><div>${cur}/${tot}</div></div></div></div>`;
    const html = panel('Maak 73 &quot;Kerstmis&quot; evenementopdrachten af', 72, 73, '300.000') + panel('Maak 6 &quot;Dagelijkse&quot; evenementopdrachten af', 5, 6, '75.000') + panel('Maak 5 &quot;Kerstmis&quot; evenementopdrachten af', 5, 5, '1.000') + panel('[Kerstmis] Koop 115 Coins', 0, 115, '145.000');
    const t = w.__mks.parseEventTasks(html);
    return t.length === 2 && t[0].category === 'Kerstmis' && t[0].done === 72 && t[0].credits === 300000 && t[0].coins === 2 && w.__mks.eventTaskBonusFor(t) === 6000 && w.__mks.eventTaskBonusFor([]) === 0;
  })(),
  eventValue: w.__mks.missionValue({ typeId: '1', isEvent: true }, { 1: 1000 }) === 3500 && w.__mks.missionValue({ typeId: '1' }, { 1: 1000 }) === 1000,
  unownedIgnored: unownedRc.length === 1 && unownedRc[0].target.id === '2',
  escalated: w.__mks.isEscalated({ caption: 'Brand in tram (Klein) Brand in tram (Middel), Weg 1', typeId: '5' }) && w.__mks.isEscalated({ caption: 'Brand', typeId: '6' }, '5') && !w.__mks.isEscalated({ caption: 'Brand in woning (Klein), Weg', typeId: '5' }, '5') && !w.__mks.isEscalated({ caption: 'Brand', typeId: '5' }),
  deadlock: dlMove.length === 1 && dlMove[0].target.id === '1' && dlMove[0].vehicles[0].id === 702 && dlEqual.length === 0,
  activityBar: /Script wacht|bezig/.test(barText) && /Testtaak/.test(barText),
  prisonerLinks: pl.cell === null && /entlassen/.test(pl.release) && pl.releaseMethod === "GET" && pl2.cell === '/vehicles/2/gefangene/9',
  recallScene: rcScene.length === 1 && rcScene[0].vehicles[0].atScene === true && rcPatients.length === 0 && rcAmb.length === 0,
  recallStuck: rc.length === 1 && rc[0].target.id === '2' && rc[0].vehicles[0].id === 501 && rc[0].vehicles[0].fromStuckOn.join() === 'platform_trucks' && rcNone.length === 0,
  planStepView: /POL 42/.test(v1.title) && v1.buttons.length === 1 && v1.buttons[0].textContent === 'Uitbouwen' && /09-48/.test(v2.title) && v2.buttons.length === 1,
  unitSpecialistsAndCosts: (() => {
    const hq = { id: 5, caption: 'POL ME X', building_type: 11, level: 0, extensions: [{ type_id: 0, available: false, available_at: new Date(Date.now() + 3 * 86400e3).toISOString() }] };
    const pol = w.__mks.renderUnitSpecialists('police', [hq], []).textContent;
    const amb = w.__mks.renderUnitSpecialists('ambulance', [], []).textContent;
    const cost = w.__mks.renderCostOverview();
    const cats = [...cost.querySelectorAll('[data-mks-cat]')].map((x) => x.dataset.mksCat).join();
    return /OvD-P \(2e\)/.test(pol) && /wordt nog gebouwd/.test(pol) && /Politieacademie/.test(pol) && /nog geen ambulancepost/.test(amb) && cats === 'fire,police,ambulance' && /400\.000/.test(cost.textContent);
  })(),
  academies: (() => {
    const none = w.__mks.academySteps([]);
    const pol = none.find((x) => x.typeId === 8);
    const med = none.find((x) => x.typeId === 7);
    const owned = w.__mks.academySteps([{ id: 9, building_type: 8 }]);
    const ambPosts = Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, building_type: 3 }));
    const medMany = w.__mks.academySteps(ambPosts).find((x) => x.typeId === 7);
    const viaExp = w.__mks.expansionSteps([], [{ id: 1, caption: 'AWB 09-111 X', building_type: 3, level: 1 }], [], 1e9, {}).filter((x) => x.typeId === 8 || x.typeId === 7);
    return !!pol && !!med && pol.cost === 500000 && med.cost === 500000 && /Arnhemseweg 348/.test(pol.spot.addr) && /Heidelberglaan/.test(med.spot.addr) &&
      pol.value > med.value && medMany.value > med.value && owned.length === 1 && owned[0].typeId === 7 && viaExp.length === 2 && /Noodhulpteam|NHT/.test(pol.why + med.why) === true;
  })(),
  hospitalLevelRealPage: (() => { const a = w.__mks.parseLevelOptions('<dl><dt>Kosten:</dt><dd>19.000 Credits</dd><dt>Uitbouwen naar level:</dt><dd>11</dd></dl>'); const b = w.__mks.parseLevelOptions('<dt>Kosten:</dt><dd>19.000 Credits - 11 Coins.</dd><dt>Uitbouwen naar level:</dt><dd>1</dd>'); return a[0]?.cost === 19000 && a[0].level === 11 && b[0]?.level === 1; })(),
  paBalance: (() => {
    const st = (n, free) => Array.from({ length: n }, (_, i) => ({ id: `${free}${i}`, name: `P${i}`, free: true, trained: false }));
    const car = (id) => ({ id, caption: `POL 42-0${id} DA Noodhulp` });
    const rows = [
      { id: 1, caption: 'POL 42 A', kind: 'police', slots: 12, cars: [car(1), car(2), car(3)], staff: st(4, 'a') },
      { id: 2, caption: 'POL 44 B', kind: 'police', slots: 12, cars: [car(4)], staff: st(14, 'b') },
      { id: 3, caption: 'AWB 1', kind: 'ambulance', slots: 2, cars: [{ id: 9, caption: 'AWB 09-1 Ambulance' }, { id: 10, caption: 'AWB 09-2 Ambulance' }], staff: st(2, 'c') },
    ];
    const r = w.__mks.planPaBalance(rows, 10);
    const none = w.__mks.planPaBalance(rows, 0);
    return r.transfers.length === 1 && r.transfers[0].people.length === 2 && r.transfers[0].to.id === 1 && r.transfers[0].from.id === 2 && r.missing.length === 1 && r.missing[0].post.id === 3 && r.missing[0].missing === 2 && none.transfers.length === 0;
  })(),
  hospitalLevelLenient: w.__mks.parseLevelOptions('<b>Kosten: 380.000 Credits</b> Uitbouwen naar level 20')[0]?.cost === 380000,
  hospitalLevel: (() => { const r = w.__mks.hospitalLevelSteps([{ id: 5, caption: 'UMC Utrecht', building_type: 2, level: 4 }, { id: 6, caption: 'Max', building_type: 2, level: 9 }], { 5: { options: [{ level: 5, cost: 20000 }, { level: 9, cost: 95000 }], load: w.__mks.parseHospitalLoad('<p>Er zijn 14 patiënten in het ziekenhuis of onderweg op dit moment. De spoedeisende hulp kan maximaal 14 patiënten opnemen.</p>') }, 6: { options: [] } }); return r.length === 1 && r[0].cost === 20000 && /SEH is vol/.test(r[0].why) && w.__mks.parseLevelOptions('Kosten: 95.000 Credits - 9 Coins. Uitbouwen naar level 9')[0].level === 9; })(),
  hospitalStep: !!hs && hs.cost === 200000 && hs.typeId === 2 && hs.value === 52 && hsNone,
  pickHospital: w.__mks.pickHospitalLink(hospDoc) === '/vehicles/1/patient/4',
  pickOwnHospital: w.__mks.pickHospitalLink(hospDoc, new Set(['1'])) === '/vehicles/1/patient/1' && w.__mks.pickHospitalLink(hospDoc, new Set(['2'])) === '/vehicles/1/patient/4',
  surplusRedirect: surOk.length === 1 && surOk[0].target.id === '2' && surOk[0].vehicles.length === 1 && surOk[0].vehicles[0].fromId === '1' && surNone.length === 0 && surPatients.length === 0,
  crewPlan: cpA.steps.length === 4 && cpA.steps.find((s) => s.personId === 'A').to === 1 && !cpA.steps.some((s) => s.personId === 'E') && cpA.perVehicle.every((v) => v.short === 0) && cpNone.steps.length === 3 && cpKeep.steps.length === 1 && cpKeep.steps[0].personId === 'B' && cpKeep.steps[0].to === 1,
  mergePlans: mp.map((x) => x.kind).join() === 'exp-car,vehicle,exp-level,station',
  stuckGuide: sg.length === 6 && !sg[0].ok && sg[0].fixes[0].url === '/buildings/3/active' && !sg[2].ok && /14 patiënten wacht/.test(sg[2].detail) && /Tekort: 12/.test(sg[2].detail) && !sg[3].ok && /3× Redvoertuig/.test(sg[4].detail) && !sg[5].ok,
  staffingStatus: ss.length === 2 && ss[0].b.id === 1 && ss[0].short && ss[0].missing === 4 && ss[1].b.id === 2 && !ss[1].short && ss[1].missing === 1,
  staffingLines: sl.length === 1 && /POL 44 Utrecht Zuid: 2 personeel voor 3 voertuigen/.test(sl[0]) && /werving loopt/.test(sl[0]),
  forceRename: fr.renames.length === 5 && fr.renames.find((r) => r.id === 10).to === 'POL 42-01 DA Noodhulp' && fr.renames.find((r) => r.id === 11).to === 'POL 42-02 DB Noodhulp' && fr.renames.find((r) => r.id === 12).to === 'AWB 09-111 Ambulance' && fr.renames.find((r) => r.id === 13).to === 'AWB 09-114 Ambulance' && fr.renames.find((r) => r.id === 14).to === 'AWB 09-340 RR',
  shopPolice: shopPol.rows.length === 2 && shopPol.rows[0].state === 'present' && shopPol.rows[1].name === 'POL 42-02 DA Noodhulp' && shopPol.rows[1].state === 'buy' && shopPol.free === 1,
  shopAmbulance: shopAmb.rows[0].name === 'AWB 09-111 Ambulance' && shopAmb.rows[0].state === 'present' && shopAmb.rows[1].name === 'AWB 09-114 Ambulance' && shopAmb.rows[1].state === 'buy' && shopAmb.rows[2].state === 'noslot' && shopAmb.rows.some((r) => r.name === 'AWB 09-340 RR') && shopAmb.rows.some((r) => r.name === 'AWB 09-347 RR') && shopAmb.extras.some((e) => e.name === 'MICU' && e.locked),
  stepsOrder: stp[0].kind === 'car' && stp[0].b.id === 1 && stp[1].kind === 'car' && stp[1].b.id === 3 && stp[2].kind === 'level' && stp[2].b.id === 2 && stp.slice(3).every((x) => x.kind === 'build' || x.kind === 'special') && stp[2].fits === false && stp[1].total === 10000 && stp.find((x) => !x.fits).n === 3,
  busyHint: hint.length === 1 && /2 politieauto/.test(hint[0]) && /1 gebouw is vol/.test(hint[0]) && /10\.000/.test(hint[0]),
  nhoNamedAndDispatched: nho.renames.length === 2 && nho.renames.every((r) => /DA Noodhulp$/.test(r.to)) && w.__mks.vehicleCategories({ vehicle_type: 59, caption: 'POL 42-06 NH-O' }).includes('police_cars'),
  nhoPriority: (() => {
    const mk = (missing) => {
      const d = new w.DOMParser().parseFromString(`<div id="missing_text">${missing}</div><table><tbody id="vehicle_show_table_body_all"><tr class="vehicle_select_table_tr" vehicle_type="DA Noodhulp" data-distance="1"><td><input class="vehicle_checkbox" type="checkbox" vehicle_type_id="22" value="1"></td></tr><tr class="vehicle_select_table_tr" vehicle_type="NH-O" data-distance="5"><td><input class="vehicle_checkbox" type="checkbox" vehicle_type_id="59" value="2"></td></tr></tbody></table>`, 'text/html');
      w.__mks.selectVehicles(d, { police_cars: 1 });
      return [...d.querySelectorAll('.vehicle_checkbox')].filter((c) => c.checked).map((c) => c.value).join();
    };
    return mk('2 Noodhulpeenheden') === '1' && mk('1 NH-O') === '2';
  })(),
  crewAssign: (() => {
    const row = (id, name, st) => `<tr id="personal_${id}"><td>${name}</td><td></td><td>${st}</td><td><a class="btn btn-success" personal_id="${id}" href="/vehicles/9/zuweisungDo/${id}">Voertuig toewijzen</a></td></tr>`;
    const html = `<script>var personal_max = 2</script><table id="personal_table">${row(1, 'A', '<span class="label"><i>Beschikbaar</i></span>')}${row(2, 'B', '<span class="label">In voertuig: <a href="/vehicles/9">POL 42-01</a></span>')}${row(3, 'C', '<span class="label">In voertuig: <a href="/vehicles/8">POL 42-02</a></span>')}${row(4, 'D', '<span class="label"><i>Beschikbaar</i></span>')}</table>`;
    const pg = w.__mks.parseCrewPage(new w.DOMParser().parseFromString(html, 'text/html'), 9);
    const cars = w.__mks.carsWithoutCrew(
      [{ id: 1, building_id: 5, caption: 'POL 42-04 DA Noodhulp', assigned_personnel_count: null, fms_real: 2 }, { id: 2, building_id: 5, caption: 'POL 42-01 DA Noodhulp', assigned_personnel_count: 0, fms_real: 2 }, { id: 3, building_id: 5, caption: 'POL ME-01 OVD-P', assigned_personnel_count: null, fms_real: 2 }, { id: 4, building_id: 5, caption: 'POL 42-05 DA Noodhulp', assigned_personnel_count: null, fms_real: 3 }],
      [{ id: 5, building_type: 5 }],
    );
    return pg.max === 2 && pg.boundHere === 1 && pg.rows.filter((r) => r.free).map((r) => r.name).join() === 'A,D' && cars.length === 1 && cars[0].id === 1;
  })(),
  santaLinks: (() => { const d = new w.DOMParser().parseFromString('<a href="/missions/5/claim_found_object_sync" id="easter-egg-link"><img src="/images/santa_item_1.png"></a><a href="/x">no</a>', 'text/html'); const l = w.__mks.santaClaimLinks(d); return l.length === 1 && l[0] === '/missions/5/claim_found_object_sync'; })(),
  academyState: (() => {
    const busy = '<div>Alle klaslokalen zijn bezet.</div><table id="building_schooling_table"><tbody><tr><td>Officier van Dienst Geneeskunde</td><td><span>Ja</span></td><td> 0 </td><td><span data-end-time="1798355091984"></span></td></tr></tbody></table>';
    const free = '<select id="education_select"><option value="">Selecteer een opleiding</option><option value="a:1">Officier van Dienst Geneeskunde (7 dagen)</option><option value="b:2">Intensive Care Team (5 dagen)</option></select>';
    const a = w.__mks.parseAcademyPage(new w.DOMParser().parseFromString(busy, 'text/html'), 1798355091984 - 3 * 86400e3);
    const b = w.__mks.parseAcademyPage(new w.DOMParser().parseFromString(free, 'text/html'));
    return !a.roomFree && a.running.length === 1 && a.running[0].freePlaces === 0 && Math.round(a.running[0].msLeft / 86400e3) === 3 && b.roomFree && b.catalog.join() === 'Officier van Dienst Geneeskunde,Intensive Care Team' && /bezet door Officier van Dienst Geneeskunde \(nog 3 dgn/.test(w.__mks.academyLine('ambulance', a, 1798355091984 - 3 * 86400e3)) && /klaslokaal vrij/.test(w.__mks.academyLine('police', b));
  })(),
  rarity: (() => {
    const vs = [{ vehicle_type: 35 }, ...Array.from({ length: 10 }, () => ({ vehicle_type: 22 }))];
    const types = { 1: { r: { ovdp: 1 } }, 2: { r: { police_cars: 2 } } };
    const m = w.__mks.rarityBonuses([{ id: 'a', typeId: '1', state: 'red' }, { id: 'b', typeId: '2', state: 'red' }, { id: 'c', typeId: '1', state: 'green' }], vs, types);
    return m.get('a') === 600 && !m.has('b') && !m.has('c');
  })(),
  shortage: (() => {
    const vs = [{ id: 1, vehicle_type: 19, building_id: 9 }, { id: 2, vehicle_type: 19, building_id: 9 }, { id: 3, fms_real: 4, target_id: 'm1', vehicle_type: 17 }];
    const mk = (id) => ({ id, state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } });
    const bs = [{ id: 9, building_type: 0, caption: 'BRW 09-01', level: 5 }];
    const full = w.__mks.shortageSteps([mk('m1'), mk('m2'), mk('m3'), mk('m4'), mk('m5')], vs, [{ id: 9, building_type: 0, caption: 'BRW 09-01', level: 1 }]);
    const none = w.__mks.shortageSteps([mk('m1'), mk('m2')], vs, bs);
    const s = w.__mks.shortageSteps([mk('m1'), mk('m2'), mk('m3'), mk('m4'), mk('m5')], vs, bs);
    return none.length === 0 && s.length === 1 && /2 extra HOvD/.test(s[0].action) && s[0].cost === 2 * 25500 && s[0].url === '/buildings/9/vehicles/new' && full.length === 1 && full[0].cost > 2 * 25500 && /uitbouwen/.test(full[0].action) && /vol/.test(full[0].why) && full[0].url === '/buildings/9/expand';
  })(),
  // WOA (type 36) counts as a diver trailer; WO/WOA are bought where the Waterongevallenbestrijding extension (400.000) already is
  shortageExtension: (() => {
    const ext = [{ type_id: 6, available: true, caption: 'Waterongevallenbestrijding' }];
    const vs = [{ id: 1, vehicle_type: 36, building_id: 1 }, ...Array.from({ length: 16 }, (_, i) => ({ id: 10 + i, vehicle_type: 3, building_id: 1 }))];
    const mission = { id: 'w1', state: 'red', missing: { missing: { diver_trailer: 2 }, unknown: [] } };
    const withExt = [{ id: 1, building_type: 0, caption: 'BRW 09-01 Amersfoort Centrum', level: 16, extensions: ext }, { id: 2, building_type: 0, caption: 'BRW 09-03 Baarn', level: 5, extensions: [] }];
    const noExt = withExt.map((b) => ({ ...b, extensions: [] }));
    const stats = { diver_trailer: { missions: 3 } };
    const a = w.__mks.shortageSteps([mission], vs, withExt, undefined, stats);
    const b = w.__mks.shortageSteps([mission], vs, noExt, undefined, stats);
    return w.__mks.vehicleCategories({ vehicle_type: 36 }).includes('diver_trailer') && a.length === 1 && a[0].url === '/buildings/1/expand' && a[0].cost < 400000 && /al aanwezig/.test(a[0].why) && b.length === 1 && b[0].cost >= 400000 && /uitbreiding/.test(b[0].why);
  })(),
  // Nearly all AL busy while open missions still miss one: a small busy-based step (max +2) although owned >= missions
  shortageBusy: (() => {
    const vs = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, vehicle_type: 2, building_id: 1, fms_real: 4, assigned_personnel_count: 3, target_id: 9 }));
    const bs = [{ id: 1, building_type: 0, caption: 'BRW 09-01 Eerste', level: 15 }];
    const mk = (id) => ({ id, state: 'red', missing: { missing: { platform_trucks: 1 }, unknown: [] } });
    const busy = w.__mks.shortageSteps([mk('a'), mk('b'), mk('c'), mk('d'), mk('e')], vs, bs, undefined, {}, {});
    const free = w.__mks.shortageSteps([mk('a'), mk('b'), mk('c'), mk('d'), mk('e')], vs.map((v, i) => (i < 6 ? { ...v, fms_real: 2 } : v)), bs, undefined, {}, {});
    return busy.length === 1 && /2 extra AL/.test(busy[0].action) && /bezet/.test(busy[0].why) && busy[0].cost === 20000 + 0 && free.length === 0;
  })(),
  // Shortage steps go to posts that already have trained people: free slot there, else level that post up, and a small post stops at level 5
  shortageTrainedHost: (() => {
    const vs = [
      { id: 1, vehicle_type: 70, building_id: 1 }, { id: 2, vehicle_type: 3, building_id: 1 }, { id: 3, vehicle_type: 3, building_id: 1 },
      { id: 4, vehicle_type: 3, building_id: 2 }, { id: 5, vehicle_type: 3, building_id: 2 }, { id: 6, vehicle_type: 3, building_id: 3 },
    ];
    const bs = [
      { id: 1, building_type: 0, caption: 'BRW 09-01 Eerste', level: 2 },
      { id: 2, building_type: 0, caption: 'BRW 09-02 Tweede (klein)', level: 1, small_building: true },
      { id: 3, building_type: 0, caption: 'BRW 09-03 Derde', level: 5 },
    ];
    const mk = (id) => ({ id, state: 'red', missing: { missing: { gwmess: 1 }, unknown: [] } });
    const personnel = {
      keyOf: (n) => (n === 'Verkenningseenheid Brandweer' ? 'veb' : null),
      typeInfo: { 70: { education: 'Verkenningseenheid Brandweer', minCrew: 2 } },
      stations: bs,
      people: [{ buildingId: 2, keys: ['veb'] }, { buildingId: 2, keys: ['veb'] }, { buildingId: 2, keys: ['veb'] }, { buildingId: 2, keys: ['veb'] }, { buildingId: 1, keys: ['veb'] }, { buildingId: 1, keys: ['veb'] }],
    };
    const trained = w.__mks.shortageTrained(personnel, vs);
    const steps = w.__mks.shortageSteps([mk('a'), mk('b'), mk('c'), mk('d')], vs, bs, undefined, {}, trained);
    // Post 1: 2 trained but its own VEB uses both; post 2: 4 trained = 2 new VEB, level 1 -> 2 is 50.000 and fills the post
    return steps.length >= 1 && steps[0].b.id === 2 && /uitbouwen/.test(steps[0].action) && /al 4 opgeleid/.test(steps[0].why) && steps[0].url === '/buildings/2/expand' && !steps.some((s) => s.b.id === 1 && /opgeleid/.test(s.why));
  })(),
  // DB-RI + RIA set: bought where people are already trained, the Rietkap extension is bought there when the post lacks it
  shortageThatchedSet: (() => {
    const ext = [{ type_id: 26, available: true, caption: 'Rietkapbrandbestrijding' }];
    const vs = [{ id: 1, vehicle_type: 153, building_id: 1 }, { id: 2, vehicle_type: 153, building_id: 1 }, { id: 3, vehicle_type: 154, building_id: 1 }, { id: 4, vehicle_type: 3, building_id: 2 }, { id: 5, vehicle_type: 3, building_id: 2 }];
    const bs = [{ id: 1, building_type: 0, caption: 'BRW 09-06 Werkhoven', level: 3, small_building: true, extensions: ext }, { id: 2, building_type: 0, caption: 'BRW 09-44 Leidsche Rijn', level: 3, small_building: true, extensions: [] }];
    const mk = (id) => ({ id, state: 'red', missing: { missing: { thatched_firefighting: 1 }, unknown: [] } });
    const personnel = {
      keyOf: (n) => (n === 'Specialist Rietdakbrandbestrijder' ? 'riet' : null),
      typeInfo: { 153: { education: 'Specialist Rietdakbrandbestrijder', minCrew: 2 } },
      stations: bs,
      people: [{ buildingId: 1, keys: ['riet'] }, { buildingId: 1, keys: ['riet'] }, { buildingId: 2, keys: ['riet'] }, { buildingId: 2, keys: ['riet'] }, { buildingId: 2, keys: ['riet'] }, { buildingId: 2, keys: ['riet'] }],
    };
    const steps = w.__mks.shortageSteps([mk('a'), mk('b'), mk('c')], vs, bs, undefined, {}, w.__mks.shortageTrained(personnel, vs));
    return steps.length === 1 && steps[0].b.id === 2 && /RIA/.test(steps[0].action) && /uitbreiding/.test(steps[0].action) && steps[0].cost === 31000 + 150000 && /al 4 opgeleid/.test(steps[0].why);
  })(),
  trainingNeeds: (() => {
    const b = [{ id: 5, building_type: 3, caption: 'AWB 09-124' }, { id: 6, building_type: 3, caption: 'AWB 09-125' }];
    const vs = [{ id: 1, building_id: 5, caption: 'AWB 09-124 NHT' }, { id: 2, building_id: 6, caption: 'AWB 09-125 NHT' }];
    const people = { 5: [{ education: 'Noodhulpteam', status: 'Beschikbaar' }], 6: [1, 2, 3, 4].map(() => ({ education: 'Noodhulpteam', status: 'Beschikbaar' })) };
    const r = w.__mks.trainingNeeds(b, vs, people);
    return r.length === 1 && r[0].building.id === 5 && r[0].missing === 3 && r[0].trained === 1;
  })(),
  courseStart: (() => {
    const html = '<select id="education_select"><option value="">Selecteer</option><option value="tow_trucks:20">Berger Training (4 dagen)</option></select><table><tr><td><input type="checkbox" class="schooling_checkbox" value="1" tow_trucks="true"></td><td>A</td><td>Berger Training</td><td></td></tr><tr><td><input type="checkbox" class="schooling_checkbox" value="2" tow_trucks="false"></td><td>B</td><td></td><td></td></tr><tr><td><input type="checkbox" class="schooling_checkbox" value="3" tow_trucks="false"></td><td>C</td><td></td><td>BRW 09-01 TS</td></tr></table>';
    const d = new w.DOMParser().parseFromString(html, 'text/html');
    const c = w.__mks.parseCoursePicker(d);
    const p = w.__mks.parseSchoolingPeople(d, 'tow_trucks:20');
    const body = w.__mks.courseFormBody('tok', 'tow_trucks:20', ['2', '5']);
    return c.length === 1 && c[0].name === 'Berger Training' && c[0].days === 4 && p.filter((x) => x.free).map((x) => x.id).join() === '2' && /personal_ids%5B%5D=2&personal_ids%5B%5D=5/.test(body) && /education_select=tow_trucks%3A20/.test(body);
  })(),
  eduByStation: (() => {
    const stations = [{ id: 1, caption: 'BRW 09-01 Amersfoort (Centrum)' }, { id: 2, caption: 'BRW 09-99 Nergens' }];
    const typeInfo = { 3: { education: null }, 33: { education: 'Brandweerchauffeur-zwaar', minCrew: 1 } };
    const people = [{ buildingId: 1, keys: ['wl'] }, { buildingId: 2, keys: [] }];
    const vs = [{ id: 1, building_id: 1, vehicle_type: 33 }, { id: 2, building_id: 2, vehicle_type: 33 }, { id: 3, building_id: 2, vehicle_type: 33 }];
    const layout = { '01': ['x', [['0101', 3], ['0111', 33], ['0112', 33]]] };
    const r = w.__mks.educationByStation({ stations, typeInfo, people, keyOf: () => 'wl' }, vs, 'Brandweerchauffeur-zwaar', layout);
    const a = r.find((x) => x.station.id === 1);
    const b = r.find((x) => x.station.id === 2);
    return a.here === 1 && a.planned === 1 && a.nowNeed === 1 && a.laterNeed === 2 && a.trained === 1 && a.missingNow === 0 && a.missingLater === 1 && b.here === 2 && b.missingNow === 2 && r[0].station.id === 2;
  })(),
  shortageOverviewOk: (() => {
    const vs = [{ id: 1, vehicle_type: 19, building_id: 9, caption: 'DA-HOD' }];
    const bs = [{ id: 9, caption: 'BRW 09-02 Amersfoort (Noord)' }];
    const ms = [{ id: 'm1', caption: 'Brand sporthal', state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } }];
    const r = w.__mks.shortageOverview({ mobile_command_vehicles: { missions: 4, vehicles: 4 }, gwmess: { missions: 3, vehicles: 3 } }, vs, bs, ms);
    return w.__mks.shortageLabel('gwmess') === 'VEB' && w.__mks.shortageLabel('hazmat_vehicles') === 'AGS' && r[0].cat === 'mobile_command_vehicles' && r[0].label === 'HOvD' && r[0].open.length === 1 && r[0].owned === 1;
  })(),
  demandOk: (() => {
    const types = { a: { n: 30, required: { mobile_command_vehicles: 15, firetrucks: 30 }, requiredMax: { mobile_command_vehicles: 2, firetrucks: 4 } }, b: { n: 10, required: { hazmat_vehicles: 1 }, requiredMax: { hazmat_vehicles: 1 } } };
    const vs = [{ id: 1, vehicle_type: 19, building_id: 9 }];
    const ms = [{ id: 'm', state: 'red', missing: { missing: { mobile_command_vehicles: 1 }, unknown: [] } }];
    const r = w.__mks.demandOverview(types, vs, { mobile_command_vehicles: { missions: 3, vehicles: 3 } }, ms, { mobile_command_vehicles: 'HOvD', firetrucks: 'TS', hazmat_vehicles: 'AGS' });
    const f = w.__mks.frequencyWeights(types, { mobile_command_vehicles: 'HOvD', firetrucks: 'TS', hazmat_vehicles: 'AGS' });
    return r[0].cat === 'firetrucks' || r[0].cat === 'mobile_command_vehicles' ? r.find((x) => x.cat === 'mobile_command_vehicles').verdict === 'red' && f.TS === 30 && f.HOvD === 22.5 && !('AGS' in f && f.AGS > 2) : false;
  })(),
  opsCloseGap: gap.renames.length === 1 && gap.renames[0].to === 'POL 44-01 DA Noodhulp',
  upgradeStep: upg.length === 1 && upg[0].cost === 10000 && w.__mks.expansionUpgradeSteps([{ id: 1, caption: 'POL 42 Utrecht Noord', building_type: 5, level: 1 }], [{ building_id: 1 }]).length === 0,
  expansionNames: w.__mks.expansionBuildingName('police', { name: 'Utrecht Noord', calls: 'MD 42.xx' }) === 'POL 42 Utrecht Noord' && w.__mks.expansionBuildingName('me', { name: 'Utrecht Centrum' }) === 'POL ME Utrecht Centrum' && w.__mks.expansionBuildingName('ambulance', { name: 'Utrecht Diakonessenhuis', calls: '09-111, 114 (+ Sololance 09-340)' }) === 'AWB 09-111 Utrecht Diakonessenhuis',
  opsRenamePolice: ops.renames.some((r) => r.id === 10 && r.to === 'POL 42-02 DA Noodhulp'),
  opsRenameAmbulance: ops.renames.some((r) => r.id === 12 && /^AWB 09-1\d\d Ambulance$/.test(r.to) && r.to !== 'AWB 09-111 Ambulance'),
  opsBuildingRename: ops.buildingRenames.length === 1 && ops.buildingRenames[0].to === 'AWB 09-111 Utrecht Diakonessenhuis' && ops.renames.some((r) => r.id === 14 && r.to === 'AWB 09-111 Ambulance'),
  opsHireWhenShort: ops.hires.includes(1) && ops.hires.includes(3) && ops2.hires.length === 0,
  buildPickerFillsName: bform.querySelector('#building_name').value.startsWith('POL 44 ') && /Marco Pololaan/.test(bform.textContent) && bform.querySelector('select:not(#building_building_type)').options.length > 3,
  expansionCounts: xs.find((x) => x.key === 'police').have === 1 && xs.find((x) => x.key === 'police').missing === 4 && xs.find((x) => x.key === 'ambulance').missing === 10 && xs.find((x) => x.key === 'me').missing === 1,
  expansionSkipsCovered: !xs.find((x) => x.key === 'police').spots.some((sp) => sp.name === 'Utrecht Noord') && xs.find((x) => x.key === 'police').spots[0].name === 'Utrecht Zuid' && xs.find((x) => x.key === 'ambulance').spots[0].name === 'Utrecht Diakonessenhuis',
  expansionRenders: /POL 44 Utrecht Zuid/.test(xbox.textContent) && /AWB 09-111 Utrecht Diakonessenhuis/.test(xbox.textContent) && /Marco Pololaan/.test(xbox.textContent) && /OvD-P 1966/.test(xbox.textContent) && /GOEDKOOPST|NIEUWE BUREAUS/.test(xbox.textContent) && /nu hernoemen/.test(xbox.textContent) && xbox.querySelectorAll('[data-mks-step="now"]').length >= 1,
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
// Randomised rhythm: after a run the next one is scheduled 30-60 s later (timers are not awaited, the process exits)
w.__mks.trackedInterval('Jitter', async () => {}, 45000, 1, [30000, 60000]);
setTimeout(() => {
  const jt = w.__mks.activityTasks.get('Jitter');
  const wait = jt.nextAt - Date.now();
  checks.randomDelay = jt.lastAt > 0 && wait >= 29000 && wait <= 60500;
  console.log(checks);
  process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
}, 100);
