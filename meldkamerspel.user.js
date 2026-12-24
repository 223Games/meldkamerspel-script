// ==UserScript==
// @name         Meldkamerspel → Home Assistant + Alarmeerhulp + VRU
// @namespace    https://223studio.nl/
// @version      8.6.30
// @description  HA lamp feedback, dispatch assistant and VRU (Veiligheidsregio Utrecht) naming for stations and vehicles
// @match        https://www.meldkamerspel.com/*
// @match        https://meldkamerspel.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      homeassistant.local
// @connect      *
// @updateURL    https://raw.githubusercontent.com/223Games/meldkamerspel-script/main/meldkamerspel.user.js
// @downloadURL  https://raw.githubusercontent.com/223Games/meldkamerspel-script/main/meldkamerspel.user.js
// @supportURL   https://github.com/223Games/meldkamerspel-script
// @run-at       document-idle
// ==/UserScript==

/*
 * How the game works (inspected live):
 * - New/updated missions arrive via push in missionMarkerAddSingle(mission)
 *   mission.vehicle_state: 0 = red (unattended), 1 = yellow (en route), 2 = green (on scene)
 * - A completed mission triggers missionDelete(missionId); the element is NOT removed,
 *   it only gets the class "mission_deleted".
 * - Vehicle status updates arrive in radioMessage(msg) with msg.type === 'vehicle_fms'
 *   msg.fms_real === 5 means "spraakaanvraag" (request to speak).
 * - Mission window: /missions/<id>. Mission type via #mission_help href (/einsaetze/<type>).
 *   Requirements per type in /einsaetze.json. Available vehicles in #vehicle_show_table_body_all,
 *   already assigned in #mission_vehicle_driving and #mission_vehicle_at_mission.
 *   After the first dispatch, #missing_text lists what is still missing (on scene only).
 */

(function () {
  'use strict';

  const CONFIG = {
    // --- Home Assistant ---
    // Personal values live in Tampermonkey storage (menu: "Home Assistant instellen"), not in this file,
    // so the script can be hosted online for automatic updates
    haUrl: GM_getValue('haUrl', 'http://homeassistant.local:8123'),
    webhookId: GM_getValue('webhookId', ''),
    sendCompleted: GM_getValue('opt_sendCompleted', true), // mission completed
    sendMissing: GM_getValue('opt_sendMissing', true), // "Missende voertuigen" appears on a mission
    sendStateChanges: false, // mission turned red / yellow / green
    sendSpeakRequests: false, // vehicle in status 5 (spraakaanvraag)

    // --- Dispatch assistant ---
    dispatchAssist: GM_getValue('opt_dispatchAssist', true), // pre-select vehicles in the mission window (you still press Alarmeren)
    minChance: 50, // include requirements that are only needed with this % chance or higher
    focusAlertNext: true, // put keyboard focus on "Alarmeren en volgende" (press Enter to dispatch)
    queueBusyVehicles: GM_getValue('opt_queueBusyVehicles', true), // nothing free? queue a vehicle that is on scene elsewhere (Dooralarmeren)
    missionTypesCacheHours: 24,
    autoReturnSurplus: GM_getValue('opt_autoReturnSurplus', true), // mission running with nothing missing? send own vehicles still driving there back to station

    // --- VRU stations & vehicles ---
    vru: {
      enabled: true,
      prefix: 'BRW', // all stations and vehicles start with this
      defaultBuildingType: 17, // 17 = Brandweer, Kazerne (klein), 0 = Kazerne
      startVehicleTypeId: 17, // 17 = TS 6/7 (1 = TS 8/9, 9 = TS 4/5)
      autoHospital: true, // answer ambulance radio requests ("Spraakaanvraag") with the best hospital
      autoHireDays: 3, // start recruitment after building (0 = off)
      panel: true, // 🚒 VRU panel on the main page (tasks, hiring, expansion, advice, progress)
    },

    debug: GM_getValue('opt_debug', false), // true = log every step to the browser console (F12)
  };

  // Rolling log (last 300 lines, kept in memory and in Tampermonkey storage) so it can be copied from the Advies tab
  const logBuffer = (() => {
    try {
      return JSON.parse(GM_getValue('mks_log', '[]'));
    } catch (e) {
      return [];
    }
  })();
  let logSaved = 0;
  const logLine = (text) => {
    logBuffer.push(`${new Date().toLocaleTimeString('nl-NL')} ${String(text).slice(0, 400)}`);
    if (logBuffer.length > 300) logBuffer.splice(0, logBuffer.length - 300);
    if (Date.now() - logSaved > 15e3) {
      logSaved = Date.now();
      try {
        GM_setValue('mks_log', JSON.stringify(logBuffer));
      } catch (e) {
        /* storage full: keep in memory only */
      }
    }
  };
  const log = (...args) => {
    logLine(args.map((a) => (a instanceof Error ? a.message : typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    if (CONFIG.debug) console.log('[MKS→HA]', ...args);
  };

  /** On/off switches (Tampermonkey storage, per browser). `needsReload`: only read when the page starts. */
  const SETTINGS = [
    { key: 'dispatchAssist', label: 'Alarmeerhulp in meldingsvenster', def: true, needsReload: true },
    { key: 'eventPriority', label: 'Evenementmeldingen bovenaan de prioriteiten en werklijst', def: true },
    { key: 'worklist', label: 'Werklijst: "Alarmeren → volgende uit mijn lijst"', def: false },
    { key: 'topFirst', label: 'Autopiloot: de 3 meldingen met de hoogste prioriteit mogen ook schaarse voertuigen krijgen als ze nog niet compleet zijn (anders blijft bij schaarste alles staan)', def: true },
    { key: 'completeOnly', label: 'Alleen compleet alarmeren (vrije voertuigen + overtollige voertuigen van andere meldingen doorsturen)', def: false },
    { key: 'autoAlarm', label: 'Autopiloot: meldingen zelf alarmeren (beste opbrengst eerst, alleen als alles vrij is)', def: true },
    { key: 'autoSmartDispatch', label: 'Autopiloot: vastgelopen meldingen automatisch oplossen (voertuigen terughalen + alarmeren)', def: true },
    { key: 'skipUnstaffedPolice', label: 'Autopiloot: pure politie-/ambulancemeldingen overslaan zolang je niet genoeg vrije eenheden hebt om ze te vullen', def: true },
    { key: 'autoAbandonImpossible', label: 'Autopiloot: voertuigen terugsturen naar post bij een melding die je nooit kunt voltooien (te groot geworden)', def: true },
    { key: 'autoTrain', label: 'Opleidingen zelf starten voor voertuigen die stilstaan (gratis in je eigen academie; personeel is tijdens de les niet inzetbaar; max 1 les per 5 minuten)', def: false },
    { key: 'autoCrew', label: 'Voertuigen zonder personeel zelf bemannen (personeel vast koppelen)', def: true },
    { key: 'autoSanta', label: 'Kerstverzamelaar: verstopte kerstmannen in meldingen zelf zoeken en verzamelen', def: true },
    { key: 'autoAckRadio', label: 'Radiobericht "incident heeft zich uitgebreid" (status 7) zelf op Begrepen zetten', def: true },
    { key: 'autoReleasePrisoners', label: 'Arrestant vrijlaten als je geen cel hebt (zodat de politie weer vrij is)', def: true },
    { key: 'activityBar', label: 'Statusbalk onderin: wat het script nu doet en wanneer de volgende ronde komt', def: true },
    { key: 'autoFireNames', label: 'Brandweer: specials zonder VRU-naam (bijv. DA-VL) automatisch een passende naam geven', def: true },
    { key: 'queueBusyVehicles', label: 'Dooralarmeren bij tekort', def: true, needsReload: true },
    { key: 'autoReturnSurplus', label: 'Overbodige voertuigen terugsturen', def: true, needsReload: true },
    { key: 'coverageMap', label: 'Dekkingskaart (vrije TS per post)', def: true },
    { key: 'stuckWarnings', label: 'Waarschuwing vergeten voertuigen', def: true },
    { key: 'autoClaimTasks', label: 'Taken automatisch claimen', def: false },
    { key: 'autoHire', label: 'Werving automatisch verlengen bij tekort (brandweer, politie en ambulance)', def: false },
    { key: 'sendCompleted', label: 'HA: melding afgerond', def: true, needsReload: true },
    { key: 'sendMissing', label: 'HA: missende voertuigen', def: true, needsReload: true },
    { key: 'debug', label: 'Debug-log in console', def: false, needsReload: true },
  ];
  const setting = (key) => GM_getValue(`opt_${key}`, SETTINGS.find((s) => s.key === key)?.def ?? false);

  const isMainPage = !!document.getElementById('mission_list');

  /** Tampermonkey menu: set the personal Home Assistant values once (stored per browser). */
  function registerSettingsMenu() {
    GM_registerMenuCommand('Home Assistant instellen', () => {
      const url = window.prompt('Home Assistant-adres', CONFIG.haUrl);
      if (url === null) return;
      const id = window.prompt('Webhook ID (uit je HA-automation)', CONFIG.webhookId);
      if (id === null) return;
      GM_setValue('haUrl', url.trim().replace(/\/$/, ''));
      GM_setValue('webhookId', id.trim());
      window.alert('Opgeslagen. Herlaad de pagina.');
    });

    // On/off switches, stored per browser (also in the VRU panel under ⚙️ Instellingen)
    SETTINGS.forEach(({ key, label }) =>
      GM_registerMenuCommand(`${setting(key) ? '✅' : '⬜'} ${label}`, () => {
        GM_setValue(`opt_${key}`, !setting(key));
        window.alert(`${label} ${setting(key) ? 'aan' : 'uit'}gezet. Herlaad de pagina.`);
      })
    );
  }

  /**
   * One shared, throttled watcher for DOM changes on the main page. The game updates the
   * mission list constantly; callbacks run at most once per animation frame, and only when nodes were added.
   */
  const bodyChangeCallbacks = [];
  let bodyChangeScheduled = false;
  function onBodyChange(callback) {
    bodyChangeCallbacks.push(callback);
    if (bodyChangeCallbacks.length > 1) return;
    new MutationObserver((records) => {
      if (bodyChangeScheduled || !records.some((r) => r.addedNodes.length)) return;
      bodyChangeScheduled = true;
      requestAnimationFrame(() => {
        bodyChangeScheduled = false;
        bodyChangeCallbacks.forEach((cb) => {
          try {
            cb();
          } catch (e) {
            console.error('[MKS→HA] DOM watcher', e);
          }
        });
      });
    }).observe(document.body, { childList: true, subtree: true });
  }

  // Started at the bottom of the script, after all constants are defined
  function boot() {
    if (isMainPage) {
      registerSettingsMenu();
      registerSyncMenu();
      startSync();
      refreshEventTypes().catch(() => {});
    }
    if (isMainPage) {
      initHomeAssistantBridge();
      watchMissionWindows();
      if (CONFIG.vru.enabled) {
        watchBuildForm();
        pollPendingHire();
        if (CONFIG.vru.panel) initPanel();
      }
      startExtras();
      if (CONFIG.vru.enabled) startExpansionOps();
      startSmartDispatch();
      initActivityBar();
    }
    // Page opened directly (or Tampermonkey injected into the frame)
    initPage(document);
  }

  /** Runs every feature that applies to a (frame) document, once per document. */
  function initPage(doc) {
    if (!doc?.documentElement || doc.documentElement.dataset.mksInit) return;
    doc.documentElement.dataset.mksInit = '1';
    const run = (fn) =>
      Promise.resolve()
        .then(() => fn(doc))
        .catch((e) => console.error('[MKS→HA]', fn.name, e));

    if (CONFIG.dispatchAssist) run(tryDispatchAssistant);
    if (CONFIG.vru.enabled) {
      run(enhanceVehicleShop);
      run(enhanceExpansionShop);
      run(enhanceBuildingPage);
      run(processPendingRename);
    }
  }


  /* ------------------------------------------------------------------ */
  /* Game constants: building types, vehicle status codes, prices         */
  /* One place for what we learned about the game, so a wrong assumption  */
  /* is fixed once (build menu / API, Dec 2026).                          */
  /* ------------------------------------------------------------------ */

  /** `building_type` in /api/buildings = the value of the build menu's type select. */
  const BUILDING = {
    FIRE: 0,
    DISPATCH: 1,
    HOSPITAL: 2,
    AMBULANCE_STATION: 3,
    FIRE_ACADEMY: 4, // NOT a hospital
    MEDICAL_FACULTY: 7, // 'Universiteit Faculteit Geneeskunde' (500.000): the medical school of the build menu
    POLICE_STATION: 5,
    POLICE_ACADEMY: 8, // 'Politie, Academie' (500.000)
    POLICE_HQ: 11,
    AMBULANCE_POST: 13, // VWS-post
    FIRE_SMALL: 17,
    POLICE_SMALL: 18,
  };

  /** Buildings that hold vehicles we alert (fire, ambulance, police). */
  const STAFFED_BUILDINGS = [BUILDING.FIRE, BUILDING.FIRE_SMALL, BUILDING.AMBULANCE_STATION, BUILDING.AMBULANCE_POST, BUILDING.POLICE_STATION, BUILDING.POLICE_SMALL, BUILDING.POLICE_HQ];

  /** Buildings of the police/ambulance/ME expansion plan -> plan key. */
  const EXPANSION_TYPES = {
    [BUILDING.AMBULANCE_STATION]: 'ambulance',
    [BUILDING.AMBULANCE_POST]: 'ambulance',
    [BUILDING.POLICE_STATION]: 'police',
    [BUILDING.POLICE_SMALL]: 'police',
    [BUILDING.POLICE_HQ]: 'me',
  };

  /** `fms_real` of a vehicle (the number shown in the vehicle lists). */
  const FMS = {
    FREE_ON_RADIO: 1,
    AT_STATION: 2,
    DRIVING: 3,
    AT_MISSION: 4,
    RADIO_REQUEST: 5, // "spraakaanvraag": an ambulance asks which hospital
    NOT_AVAILABLE: 6,
    TRANSPORTING: 7,
  };

  /**
   * Price to raise a building ONE level ("Uitbouwen"), read from the game's expand pages in Dec 2026 for fire, police and
   * ambulance alike: level 0 -> 1 is 10.000, 1 -> 2 is 50.000, from level 2 on a flat 100.000 per level (buying several
   * levels at once is just n x 100.000).
   */
  const LEVEL_STEP_PRICES = [10000, 50000, 100000];
  let liveLevelPrice = null; // flat price from level 2 on as the game shows it now (may grow with your number of buildings)
  const levelStepPrice = (level) => ((level || 0) >= 2 && liveLevelPrice ? liveLevelPrice : LEVEL_STEP_PRICES[Math.min(Math.max(level || 0, 0), LEVEL_STEP_PRICES.length - 1)]);
  /** First "Kosten: 100.000 Credits … Uitbouwen naar level" of an expand page = the price of the next level. Pure. */
  const parseNextLevelPrice = (html) => {
    const m = String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').match(/Kosten: ([\d.]+) Credits - \d+ Coins\. Uitbouwen naar level/);
    return m ? Number(m[1].replace(/\./g, '')) : null;
  };

  /** Every "Kosten: X Credits - N Coins. Uitbouwen naar level L" option of an expand page: [{ level, cost }]. Pure. */
  const parseLevelOptions = (html) => {
    const text = String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    return [...text.matchAll(/Kosten: ([\d.]+) Credits(?:\s*-\s*[\d.]+ Coins)?[.\s]*Uitbouwen naar level:? ?(\d+)/gi)].map((m) => ({ cost: Number(m[1].replace(/\./g, '')), level: Number(m[2]) }));
  };
  /** "Er zijn 14 patiënten in het ziekenhuis of onderweg … maximaal 14 patiënten opnemen" of a hospital page. Pure. */
  const parseHospitalLoad = (html) => {
    const text = String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const m = text.match(/Er zijn (\d+) patiënten in het ziekenhuis of onderweg.*?maximaal (\d+) patiënten/);
    return m ? { patients: Number(m[1]), max: Number(m[2]) } : null;
  };

  /** Visible title of a mission page: the h1 also holds inline script text (easter egg link) that must not end up in names. */
  const missionTitle = (doc) => {
    const h1 = doc.getElementById('missionH1');
    if (!h1) return '';
    const copy = h1.cloneNode(true);
    copy.querySelectorAll('script, style').forEach((n) => n.remove());
    return copy.textContent.replace(/\$\(document\)[\s\S]*$/, '').replace(/\s+/g, ' ').trim();
  };

  /** `vehicle_type` ids we rely on. */
  const VEHICLE_TYPE = { AMBULANCE: 16, DA_NOODHULP: 22 };

  /** Staff needed per vehicle at least (police/ambulance 2, fire 1) for the staffing check. */
  const CREW_PER_VEHICLE = {
    [BUILDING.FIRE]: 1,
    [BUILDING.FIRE_SMALL]: 1,
    [BUILDING.AMBULANCE_STATION]: 2,
    [BUILDING.AMBULANCE_POST]: 2,
    [BUILDING.POLICE_STATION]: 2,
    [BUILDING.POLICE_SMALL]: 2,
    [BUILDING.POLICE_HQ]: 2,
  };

  /* ------------------------------------------------------------------ */
  /* Game actions: the few GET/POST calls the script makes on the game    */
  /* ------------------------------------------------------------------ */

  /** Starts recruitment (`days` = 1-3 days) at a building. Returns true when the game accepted the request. */
  async function startHiring(buildingId, days = CONFIG.vru.autoHireDays || 3) {
    try {
      const res = await fetch(`/buildings/${buildingId}/hire_do/${days}`, { credentials: 'include' });
      return res.ok;
    } catch (e) {
      return false;
    }
  }
  /* ------------------------------------------------------------------ */
  /* Mission windows (lightbox iframes on the main page)                 */
  /* ------------------------------------------------------------------ */

  /* ---------- Worklist: alarm, then open the next mission from YOUR priority list ---------- */

  const WORKLIST_NEXT = 'mks_worklist_next';
  const WORKLIST_DONE = 'mks_worklist_done';
  const sessionRead = (key, fallback) => {
    try {
      return JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
    } catch (e) {
      return fallback;
    }
  };
  const sessionWrite = (key, value) => {
    try {
      if (value === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* best-effort */
    }
  };

  /** Next mission from the priority list, skipping this one and what the worklist alarmed in the last 10 min. */
  async function worklistNext(currentId) {
    const credits = await loadMissionCredits();
    const done = sessionRead(WORKLIST_DONE, {});
    return rankOwnMissions(credits).find((m) => m.id !== currentId && !(Date.now() - (done[m.id] || 0) < 10 * 60e3)) || null;
  }

  /**
   * Adds "▶ Alarmeren → <next>" next to the game's "Alarmeren en volgende". It uses the game's own
   * alarm-and-next submit; when the new window loads, it is redirected to the mission from your list.
   */
  async function addWorklistButton(doc) {
    // Only next to the form's "Alarmeren en volgende": the fixed bar at the bottom keeps the game's own buttons
    const gameNexts = [...doc.querySelectorAll('.alert_next')].slice(0, 1);
    const currentId = (doc.location.pathname.match(/\/missions\/(\d+)/) || [])[1];
    if (!gameNexts.length || !currentId || doc.documentElement.dataset.mksWorklist) return;
    doc.documentElement.dataset.mksWorklist = '1';
    const next = await worklistNext(currentId);
    if (!next) return;
    gameNexts.forEach((gameNext) => {
      const btn = doc.createElement('a');
      btn.id = 'mks_worklist_btn';
      btn.href = '#';
      btn.className = `btn btn-primary${gameNext.classList.contains('btn-xs') ? ' btn-xs' : gameNext.classList.contains('btn-sm') ? ' btn-sm' : ''}`;
      btn.style.marginLeft = '4px';
      btn.title = `Alarmeren en daarna de volgende melding uit je eigen prioriteitenlijst openen: ${next.caption}`;
      btn.textContent = `▶ Alarmeren → ${next.caption}`;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const done = sessionRead(WORKLIST_DONE, {});
        done[currentId] = Date.now();
        sessionWrite(WORKLIST_DONE, done);
        sessionWrite(WORKLIST_NEXT, { id: next.id, ts: Date.now() });
        gameNext.click(); // the game's own alarm + next: same submit, same checks
      });
      gameNext.after(btn);
    });
  }

  /** On a new mission window: if the worklist asked for another mission, go there instead. */
  function followWorklist(doc) {
    const want = sessionRead(WORKLIST_NEXT, null);
    if (!want) return false;
    sessionWrite(WORKLIST_NEXT, null);
    if (Date.now() - want.ts > 20e3) return false; // stale: the alarm round-trip takes a few seconds
    const currentId = (doc.location.pathname.match(/\/missions\/(\d+)/) || [])[1];
    if (currentId === want.id) return false;
    doc.location.href = `/missions/${want.id}`;
    return true;
  }

  function tryDispatchAssistant(doc) {
    const isMissionPage = /^\/missions\/\d+/.test(doc.location?.pathname || '') && !!doc.getElementById('mission-form');
    // After "▶ Alarmeren → …" the game opens ITS next mission (or another page): load the one from your list
    if (!(isMainPage && doc === document) && followWorklist(doc)) return; // only inside the lightbox, never the main page
    if (!isMissionPage || doc.documentElement.dataset.mksAssist) return; // not a mission, or already running
    doc.documentElement.dataset.mksAssist = '1';
    initDispatchAssistant(doc);
    if (setting('worklist')) addWorklistButton(doc).catch((e) => console.error('[MKS→HA] Worklist failed', e));
  }

  function watchMissionWindows() {
    const attach = (iframe) => {
      if (iframe.dataset.mksWatched) return;
      iframe.dataset.mksWatched = '1';
      // "load" fires on every navigation inside the frame (e.g. "Alarmeren en volgende")
      iframe.addEventListener('load', () => {
        try {
          initPage(iframe.contentDocument);
        } catch (e) {
          console.error('[MKS→HA] Cannot access lightbox window', e);
        }
      });
      if (iframe.contentDocument?.readyState === 'complete') initPage(iframe.contentDocument);
    };

    document.querySelectorAll('iframe.lightbox_iframe').forEach(attach);
    onBodyChange(() => document.querySelectorAll('iframe.lightbox_iframe').forEach(attach));
    log('Watching lightbox windows');
  }

  /* ------------------------------------------------------------------ */
  /* Home Assistant bridge (main page)                                   */
  /* ------------------------------------------------------------------ */

  function initHomeAssistantBridge() {
    const w = unsafeWindow;
    const STATES = ['red', 'yellow', 'green'];
    const missions = new Map(); // id -> { caption, state }

    function sendEvent(event, data = {}) {
      if (!CONFIG.webhookId) return log('No webhook ID set: Home Assistant events are off');
      GM_xmlhttpRequest({
        method: 'POST',
        url: `${CONFIG.haUrl}/api/webhook/${CONFIG.webhookId}`,
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          event,
          ...data,
          open_missions: missions.size,
          timestamp: new Date().toISOString(),
        }),
        onload: (res) => log(`Sent "${event}"`, res.status),
        onerror: (err) => console.error('[MKS→HA] Webhook failed', err),
      });
    }

    function wrap(fnName, before) {
      const original = w[fnName];
      if (typeof original !== 'function') {
        console.warn(`[MKS→HA] ${fnName} not found, game code may have changed`);
        return;
      }
      w[fnName] = function (...args) {
        try {
          before(...args);
        } catch (e) {
          console.error(`[MKS→HA] Error in ${fnName} hook`, e);
        }
        return original.apply(this, args);
      };
    }

    // Register own missions already on screen (alliance lists are skipped)
    document
      .querySelectorAll(
        '#mission_list .missionSideBarEntry, #mission_list_krankentransporte .missionSideBarEntry, #mission_list_sicherheitswache .missionSideBarEntry',
      )
      .forEach((entry) => {
        if (entry.classList.contains('mission_deleted')) return;
        const id = parseInt(entry.getAttribute('mission_id'), 10);
        const caption = entry
          .querySelector(`#mission_caption_${id}`)
          ?.firstChild?.textContent?.trim()
          .replace(/,$/, '');
        const panel = entry.querySelector(`#mission_panel_${id}`);
        const state = STATES.find((s) => panel?.classList.contains(`mission_panel_${s}`)) || 'red';
        const missing = !!entry.querySelector(`#mission_missing_${id}`)?.textContent.trim();
        const typeId = entry.getAttribute('mission_type_id');
        missions.set(id, { caption: caption || 'Melding', state, missing, typeId }); // existing state: no event
        if (CONFIG.autoReturnSurplus && state === 'green') scheduleSurplusCheck(id, 5000 + missions.size * 1500);
      });

    const toPlainText = (value) => {
      const div = document.createElement('div');
      div.innerHTML = typeof value === 'string' ? value : JSON.stringify(value);
      return div.textContent.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    };

    // New or updated mission from push
    wrap('missionMarkerAddSingle', (m) => {
      if (!m || m.user_id != w.user_id) return; // own missions only

      const state = STATES[m.vehicle_state] || 'red';
      const missing = !!m.missing_text;
      const known = missions.get(m.id);
      missions.set(m.id, { caption: m.caption, state, missing, typeId: m.mtid != null ? String(m.mtid) : known?.typeId });
      if (CONFIG.autoReturnSurplus && state === 'green') scheduleSurplusCheck(m.id);

      // "Missende voertuigen" just appeared
      if (missing && !known?.missing) {
        const text = toPlainText(m.missing_text);
        log('Missing vehicles', m.id, m.caption, text);
        if (m.mtid != null) {
          rememberMissionSnapshot(m.id, { typeId: String(m.mtid), name: m.caption, used: {}, required: parseMissingVehicles(text).missing });
        }
        if (CONFIG.sendMissing) sendEvent('mission_missing', { mission_id: m.id, caption: m.caption, missing: text });
      }

      if (!known) {
        log('New mission', m.id, m.caption);
        if (CONFIG.sendStateChanges) sendEvent('mission_new', { mission_id: m.id, caption: m.caption, state });
      } else if (known.state !== state) {
        log('Mission state', m.id, known.state, '→', state);
        if (CONFIG.sendStateChanges) sendEvent('mission_state', { mission_id: m.id, caption: m.caption, state });
      }
    });

    // Mission completed
    wrap('missionDelete', (id) => {
      id = parseInt(id, 10);
      finalizeMissionMemory(id);
      const done = missions.get(id);
      if (done) recordCompletion(done.typeId);
      const known = missions.get(id);
      if (!known) return; // alliance or unknown mission

      missions.delete(id);
      log('Mission completed', id, known.caption);
      if (CONFIG.sendCompleted) sendEvent('mission_completed', { mission_id: id, caption: known.caption });
    });

    // Vehicle status (FMS)
    wrap('radioMessage', (msg) => {
      if (!msg || msg.type !== 'vehicle_fms' || msg.user_id != w.user_id) return;
      if (msg.fms_real === FMS.RADIO_REQUEST) {
        log('Speak request', msg.caption);
        if (CONFIG.sendSpeakRequests) {
          sendEvent('vehicle_speak_request', { vehicle_id: msg.id, vehicle: msg.caption, mission_id: msg.mission_id });
        }
      }
    });

    log(`HA bridge active — tracking ${missions.size} own missions`);
  }

  /* ------------------------------------------------------------------ */
  /* Return surplus vehicles                                             */
  /* ------------------------------------------------------------------ */

  const surplusTimers = new Map();
  const surplusReturnedAt = new Map(); // missionId -> when we sent surplus vehicles home (the autopilot must not send them again)

  /** Debounced: the mission marker updates several times while vehicles arrive. */
  function scheduleSurplusCheck(missionId, delay = 4000) {
    clearTimeout(surplusTimers.get(missionId));
    surplusTimers.set(
      missionId,
      setTimeout(() => {
        surplusTimers.delete(missionId);
        returnSurplusVehicles(missionId).catch((e) => console.error('[MKS→HA] Return surplus failed', e));
      }, delay)
    );
  }

  /**
   * Own vehicles still DRIVING to a mission that won't need them, sent back with the game's "Retour post" link.
   * Only decided once vehicles are on scene, because only then does the game show what is really missing:
   * - nothing missing → every vehicle still driving is surplus;
   * - "Missende voertuigen: 1 OvD" → keep the first-arriving OvD, everything else driving is surplus.
   * Vehicles on scene are never touched. Unknown missing items or missing water/pump: do nothing (safe side).
   */
  async function returnSurplusVehicles(missionId) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    if (!doc.querySelector('#mission_vehicle_at_mission tbody tr')) return; // nobody on scene: game hasn't decided yet
    const rows = [...doc.querySelectorAll('#mission_vehicle_driving tbody tr')];
    if (!rows.length) return;

    const requirementEls = [...doc.querySelectorAll('#missing_text [data-requirement-type]')];
    if (requirementEls.some((el) => el.getAttribute('data-requirement-type') !== 'vehicles')) {
      return log('Surplus check: water/pump/other still missing, leaving vehicles', missionId);
    }
    const vehicleMissing = requirementEls.find((el) => el.getAttribute('data-requirement-type') === 'vehicles');
    const { missing, unknown } = vehicleMissing ? parseMissingVehicles(vehicleMissing.textContent) : { missing: {}, unknown: [] };
    if (unknown.length) return log('Surplus check: unknown missing items, leaving vehicles', missionId, unknown);
    // "Nothing missing" only means the mission is complete when the game itself shows it green. While it is yellow/red the
    // page can list nothing missing although the vehicles still driving ARE the ones it needs (seen 17:58, 6 vehicles recalled in error).
    if (!Object.keys(missing).length && !document.querySelector(`#mission_panel_${missionId}.mission_panel_green`)) return;

    // Arrival time: the row holds no countdown text, only registerVehicleTimer(vehicleId, startMs, arrivalMs)
    const arrival = (row) => {
      const timer = row.textContent.match(/registerVehicleTimer\(\s*\d+\s*,\s*\d+\s*,\s*(\d+)\s*\)/);
      if (timer) return +timer[1];
      const m = row.textContent.match(/(\d+):(\d{2}):(\d{2})/);
      return m ? Date.now() + (+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 : Infinity;
    };
    // Shared missions list other players' vehicles too: only ever touch our own
    const ownUserId = String(unsafeWindow.user_id || '');
    const isOwn = (row) => {
      const profile = row.querySelector('a[href^="/profile/"]')?.getAttribute('href');
      return !profile || !ownUserId || profile === `/profile/${ownUserId}`;
    };
    // Only the real "Retour post" link: queued rows start with "Direct naar deze inzet vertrekken" (also backalarm),
    // which would pull the vehicle away from the mission it is busy with
    const backLink = (row) =>
      [...row.querySelectorAll('a[href*="backalarm"]')].find(
        (a) => /retour\s*post/i.test(a.textContent) && !/next_mission=/.test(a.getAttribute('href'))
      ) || null;

    // First-arriving vehicles fill what is still missing; the rest is surplus
    const stillNeeded = { ...missing };
    const surplus = [];
    rows
      .sort((a, b) => arrival(a) - arrival(b))
      .forEach((row) => {
        const keys = assignedRowCategories(row);
        if (!keys.length && Object.keys(missing).length) return; // unrecognised vehicle while something is missing: keep
        // Fills every gap it counts for (a TST-NB covers a missing NB and a missing TS); also teammates' vehicles
        const fills = keys.filter((k) => stillNeeded[k] > 0);
        if (fills.length) {
          fills.forEach((k) => (stillNeeded[k] -= 1));
          return;
        }
        if (!isOwn(row)) return;
        if (keys.includes('ambulances')) return; // ambulances drive to patients the game's missing text does not count: never recalled
        if (isQueuedRow(row)) return; // queued vehicle (busy elsewhere): never touched, the player decides
        const link = backLink(row);
        if (link) surplus.push({ row, link });
      });
    if (!surplus.length) return;

    // A trailer (WOA, RIA…) that stays needs its tractor: never recall a vehicle of the same station while one is kept
    const keptTrailerBuildings = new Set();
    const vehicleIdOf = (row) => row.querySelector('a[href^="/vehicles/"]')?.getAttribute('href')?.match(/\/vehicles\/(\d+)/)?.[1];
    const surplusRows = new Set(surplus.map((x) => x.row));
    if (rows.some((row) => !surplusRows.has(row) && /\b(WOA|RIA|VIA|MSA)\b/.test(row.textContent))) {
      const fleet = await fetchJson('/api/vehicles');
      const byId = new Map(fleet.map((v) => [String(v.id), v]));
      rows.filter((row) => !surplusRows.has(row)).forEach((row) => {
        const v = byId.get(vehicleIdOf(row));
        if (v && (v.tractive_random === true || v.tractive_vehicle_id)) keptTrailerBuildings.add(v.building_id);
      });
      for (let i = surplus.length - 1; i >= 0; i--) {
        const v = byId.get(vehicleIdOf(surplus[i].row));
        if (v && keptTrailerBuildings.has(v.building_id) && !(v.tractive_random === true)) surplus.splice(i, 1);
      }
      if (!surplus.length) return;
    }

    const returned = [];
    for (const { row, link } of surplus) {
      const res = await followBackLink(link);
      const caption = row.querySelector('a[href^="/vehicles/"]')?.textContent.trim() || 'voertuig';
      if (res.ok) returned.push(caption);
      else console.warn('[MKS→HA] Back to station failed', caption, res.status, link.getAttribute('href'));
    }
    if (!returned.length) return;
    const title = (missionTitle(doc) || `melding ${missionId}`);
    const reason = Object.keys(missing).length ? 'niet nodig volgens missende voertuigen' : 'melding is al compleet';
    surplusReturnedAt.set(String(missionId), Date.now());
    log(`Returned ${returned.length} surplus vehicles from`, missionId, returned);
    showToast(`↩️ Terug naar post (${escapeHtml(title)}, ${reason}): ${returned.map(escapeHtml).join(', ')}`);
  }

  const surplusSweepSeen = new Map(); // missionId -> "driving:onScene" of the last check

  /**
   * Constant check: every missions with own vehicles both DRIVING and ON SCENE is looked at (the game only shows what is
   * really missing once someone is there), so surplus vehicles go back at once instead of waiting for the mission to turn
   * green. A mission is only re-read when its numbers changed. At most `maxChecks` page reads per round.
   */
  async function sweepSurplusVehicles(maxChecks = 6) {
    if (!CONFIG.autoReturnSurplus) return;
    const vehicles = await fetchJson('/api/vehicles');
    const driving = {};
    const scene = {};
    vehicles.forEach((v) => {
      if (!v.target_id) return;
      const id = String(v.target_id);
      if (v.fms_real === FMS.DRIVING) driving[id] = (driving[id] || 0) + 1;
      else if (v.fms_real === FMS.AT_MISSION) scene[id] = (scene[id] || 0) + 1;
    });
    const ids = Object.keys(driving).filter((id) => scene[id]);
    [...surplusSweepSeen.keys()].filter((id) => !ids.includes(id)).forEach((id) => surplusSweepSeen.delete(id));
    let checked = 0;
    for (const id of ids) {
      const signature = `${driving[id]}:${scene[id]}`;
      if (surplusSweepSeen.get(id) === signature) continue;
      if (checked >= maxChecks) break;
      checked += 1;
      surplusSweepSeen.set(id, signature);
      await returnSurplusVehicles(id).catch((e) => log('surplus sweep', id, e));
    }
  }

  /** Presses a "Retour post" link like the game's own button (return=mission_js answers with a small script). */
  function followBackLink(link) {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
    const method = (link.getAttribute('data-method') || 'get').toUpperCase();
    return fetch(link.getAttribute('href').replace('return=mission&', 'return=mission_js&'), {
      method,
      credentials: 'include',
      headers: { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' },
    });
  }

  /** Small notice in the bottom-right corner of the main page. */
  function showToast(html) {
    const box = document.createElement('div');
    box.className = 'alert alert-info';
    box.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;max-width:380px;font-size:13px;box-shadow:0 2px 8px rgba(0,0,0,.3)';
    box.innerHTML = html;
    box.addEventListener('click', () => box.remove());
    document.body.append(box);
    setTimeout(() => box.remove(), 12000);
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch assistant (mission window): selects vehicles per mission */
  /* ------------------------------------------------------------------ */

  async function runDispatchAssistant(doc, panel, { force = false } = {}) {
    panel.setText('Alarmeerhulp: bezig…');
    // Warm the shared caches in parallel; later steps then find them ready instead of waiting one after another
    fetchJson('/api/vehicles').catch(() => {});
    loadMissionTypes().catch(() => {});
    try {
      const typeId = getMissionTypeId(doc);
      const { needed, notOwned, info, enRoute, missed } = await calculateNeeded(doc, typeId);
      // Feeds the development plan: what you keep missing because you don't have it at all
      const missionId = (doc.location?.pathname || '').match(/\/missions\/(\d+)/)?.[1];
      const entry = missionId && document.getElementById(`mission_${missionId}`);
      const lat = parseFloat(entry?.getAttribute('latitude'));
      const lng = parseFloat(entry?.getAttribute('longitude'));
      const { selected, short } = selectVehicles(doc, needed);
      if (Object.keys(short).length && (await loadMoreVehicles(doc))) {
        // Far-away vehicles were not in the list yet: try again for what is still short
        const retry = selectVehicles(doc, { ...short });
        Object.keys(short).forEach((k) => delete short[k]);
        Object.assign(short, retry.short);
        Object.entries(retry.selected).forEach(([k, n]) => (selected[k] = (selected[k] || 0) + n));
      }
      if (short.water_tankers) logWaterDebug(doc);
      // Extension vehicles (DB-RI, blusrobot…) still short after everything: the plan reads this as "missed"
      Object.entries(short).forEach(([k, n]) => {
        if (DISPATCH_CATEGORIES[k].extension) missed.push(`${n}× ${DISPATCH_CATEGORIES[k].label}`);
      });
      recordNotOwned(missionId, missed, Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null);
      // All-or-nothing: something owned is busy elsewhere, so leave this mission and keep the vehicles free for others
      if (!force && setting('completeOnly') && Object.keys(short).length) {
        recordShortage(missionId, short, {});
        await holdMission(doc, panel, short, () => runDispatchAssistant(doc, panel, { force: true }));
        return;
      }
      const queued =
        CONFIG.queueBusyVehicles && Object.keys(short).length ? await queueBusyVehicles(doc, panel, short) : {};
      const resources = await selectForResources(doc, typeId);
      const noStaff = /geen geschikt personeel/i.test(doc.body?.textContent || '');
      if (short.police_cars || short.ambulances || noStaff) {
        const [allVehicles, allBuildings] = await Promise.all([fetchJson('/api/vehicles'), fetchJson('/api/buildings')]);
        if (short.police_cars || short.ambulances) busyHintLines(short, allVehicles, allBuildings).forEach((text) => resources.push({ ok: true, text }));
        if (noStaff) staffingLines(allBuildings, allVehicles).slice(0, 5).forEach((text) => resources.push({ ok: false, text }));
      }
      recordShortage((doc.location?.pathname || '').match(/\/missions\/(\d+)/)?.[1], short, queued);

      renderResult(panel, selected, short, notOwned, info, queued, resources, enRoute);
      await renderMemoryHint(doc, panel, typeId);
      if (CONFIG.focusAlertNext) doc.getElementById('alert_next_btn')?.focus();
    } catch (e) {
      console.error('[MKS→HA] Dispatch assistant failed', e);
      panel.setText(`Alarmeerhulp: fout — ${e.message}`, 'danger');
    }
  }

  function initDispatchAssistant(doc) {
    const panel = createPanel(doc, () => runDispatchAssistant(doc, panel));
    runDispatchAssistant(doc, panel);
  }

  /* ---------- Shortage log: which vehicle kinds you keep running out of ---------- */

  const SHORTAGE_KEY = 'mks_shortage_v1';
  const SHORTAGE_DAYS = 7;
  // Dispatch category -> VRU vehicle labels that solve it
  const SHORTAGE_LABELS = {
    firetrucks: ['TS', 'TST'],
    platform_trucks: ['AL'],
    battalion_chief_vehicles: ['OvD'],
    heavy_rescue_vehicles: ['HV'],
    water_tankers: ['WT', 'SW'],
    mobile_air_vehicles: ['AB'],
  };

  const readShortages = () => {
    try {
      return JSON.parse(localStorage.getItem(SHORTAGE_KEY) || '{}');
    } catch (e) {
      return {};
    }
  };

  /**
   * Remembers per mission what had to be dispatched further or was not available at all.
   * Once per mission (highest count wins), so reopening a window doesn't count twice.
   */
  function recordShortage(missionId, short, queued) {
    if (!missionId) return;
    const cats = {};
    [short, queued].forEach((obj) => Object.entries(obj || {}).forEach(([k, n]) => (cats[k] = (cats[k] || 0) + n)));
    if (!Object.keys(cats).length) return;
    const entries = readShortages();
    const prev = entries[missionId]?.cats || {};
    Object.entries(prev).forEach(([k, n]) => (cats[k] = Math.max(cats[k] || 0, n)));
    entries[missionId] = { ts: entries[missionId]?.ts || Date.now(), cats };
    Object.keys(entries).forEach((id) => {
      if (Date.now() - entries[id].ts > SHORTAGE_DAYS * 86400e3) delete entries[id];
    });
    try {
      localStorage.setItem(SHORTAGE_KEY, JSON.stringify(entries));
    } catch (e) {
      /* best-effort */
    }
  }

  /** Last 7 days per category: in how many missions you were short, and how many vehicles in total. */
  function shortageStats() {
    const stats = {};
    Object.values(readShortages()).forEach(({ ts, cats }) => {
      if (Date.now() - ts > SHORTAGE_DAYS * 86400e3) return;
      Object.entries(cats).forEach(([k, n]) => {
        stats[k] = stats[k] || { missions: 0, vehicles: 0 };
        stats[k].missions += 1;
        stats[k].vehicles += n;
      });
    });
    return stats;
  }

  /** Extra plan weight per VRU label for kinds you were short of (capped so it can't drown out the rest). */
  function shortageWeights() {
    const weights = {};
    Object.entries(shortageStats()).forEach(([cat, st]) =>
      (SHORTAGE_LABELS[cat] || [shortageLabel(cat)]).forEach((label) => (weights[label] = Math.min(40, st.missions * 1.5)))
    );
    return weights;
  }

  // Requirement key (einsaetze.json) -> how to recognise it

  // Readable names for the game's category keys (the log stores the game's own key, e.g. "gwmess")
  const SHORTAGE_NAMES = {
    water_tankers: 'WT/SL (watertankwagen of slangenwagen)',
    gwmess: 'VEB (DB-VEB, Verkenningseenheid)',
    mobile_command_vehicles: 'HOvD (DA-HOD, Hoofd Officier van Dienst)',
    hazmat_vehicles: 'AGS (DA-AGS, Adviseur Gevaarlijke Stoffen)',
    elw3: 'CO (Commandovoertuig)',
    firetrucks: 'TS (tankautospuit)',
    platform_trucks: 'AL (autoladder)',
    battalion_chief_vehicles: 'OvD (Officier van Dienst)',
    heavy_rescue_vehicles: 'HV (hulpverleningsvoertuig)',
    mobile_air_vehicles: 'AB (adembescherming)',
  };
  const shortageLabel = (cat) => SHORTAGE_LABELS[cat]?.[0] || (typeof DISPATCH_CATEGORIES !== 'undefined' && DISPATCH_CATEGORIES[cat]?.label) || cat;

  /* ---------- Not-owned log: vehicles missions asked for that you don't have at all ---------- */

  const NOT_OWNED_KEY = 'mks_not_owned_v1';
  const NOT_OWNED_DAYS = 14;

  /** "1× DB-RI of RIA (40%)" → "DB-RI of RIA" */
  const notOwnedName = (item) => String(item).replace(/^\d+\s*×\s*/, '').replace(/\s*\(\d+%\)\s*$/, '').trim();

  /**
   * Per mission (once, highest count wins): names from "Missende voertuigen" or requirement keys you don't own.
   * `at` = mission location {lat, lng}: used to advise the home station closest to where you miss it.
   */
  // Police and ambulance are tracked by the expansion plan, not as "specialists you miss" (older versions logged them by name)
  const MISSED_IGNORE = /^(police_cars|ambulances|POL|AWB|Noodhulpeenhe\w*|Ambulances?|Zorgambulance\w*|Medium Care.*)$/i;

  function recordNotOwned(missionId, items, at = null) {
    if (!missionId || !items?.length) return;
    let entries;
    try {
      entries = JSON.parse(localStorage.getItem(NOT_OWNED_KEY) || '{}');
    } catch (e) {
      entries = {};
    }
    const names = { ...(entries[missionId]?.names || {}) };
    items.forEach((item) => {
      const count = parseInt(String(item).match(/^(\d+)/)?.[1] || '1', 10);
      const name = notOwnedName(item);
      if (name && !MISSED_IGNORE.test(name)) names[name] = Math.max(names[name] || 0, count);
    });
    entries[missionId] = { ts: entries[missionId]?.ts || Date.now(), names, at: at || entries[missionId]?.at || null };
    Object.keys(entries).forEach((id) => {
      if (Date.now() - entries[id].ts > NOT_OWNED_DAYS * 86400e3) delete entries[id];
    });
    try {
      localStorage.setItem(NOT_OWNED_KEY, JSON.stringify(entries));
    } catch (e) {
      /* best-effort */
    }
  }

  /** Last 14 days per name: missions and where they were ({ name: { missions, at: [{lat, lng}] } }). */
  function notOwnedDetails() {
    let entries;
    try {
      entries = JSON.parse(localStorage.getItem(NOT_OWNED_KEY) || '{}');
    } catch (e) {
      return {};
    }
    const out = {};
    Object.values(entries).forEach(({ ts, names, at }) => {
      if (Date.now() - ts > NOT_OWNED_DAYS * 86400e3) return;
      Object.keys(names || {})
        .filter((name) => !MISSED_IGNORE.test(name))
        .forEach((name) => {
        out[name] = out[name] || { missions: 0, at: [] };
        out[name].missions += 1;
        if (at) out[name].at.push(at);
      });
    });
    return out;
  }

  /** Last 14 days: per name, in how many missions it was asked for while you had none. */
  function notOwnedStats() {
    let entries;
    try {
      entries = JSON.parse(localStorage.getItem(NOT_OWNED_KEY) || '{}');
    } catch (e) {
      return {};
    }
    const stats = {};
    Object.values(entries).forEach(({ ts, names }) => {
      if (Date.now() - ts > NOT_OWNED_DAYS * 86400e3) return;
      Object.keys(names || {})
        .filter((name) => !MISSED_IGNORE.test(name))
        .forEach((name) => (stats[name] = (stats[name] || 0) + 1));
    });
    return stats;
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch categories: how to recognise vehicle kinds and missing texts */
  /* ------------------------------------------------------------------ */

  // caption: vehicle type caption in the vehicle tables, missing: name in "Missende voertuigen"
  const GGB_MIN_PATIENTS = 5; // "more than 4 patients"
  const DISPATCH_CATEGORIES = {
    // Nature fire vehicle (game key contains "brush"): TST-NB / NBV, type ids 12, 14, 15.
    // First, so "Tankautospuit natuurbrand…" in a missing text isn't read as a plain TS.
    // A TST-NB also counts as TS: assigned vehicles are counted for every category they match.
    brush_trucks: { label: 'NB', caption: /(^|-)NBV?\b/i, typeIds: ['12', '14', '15'], missing: /natuurbrand|\bNBV?\b/i },
    firetrucks: { label: 'TS', caption: /^TST?(-NB)?\s*\d/i, missing: /Tankautospuit/i },
    platform_trucks: { label: 'AL/HW', caption: /^(AL|HW)$/i, missing: /Redvoertuig|Autoladder|Hoogwerker/i },
    mobile_command_vehicles: { label: 'HOvD', caption: /^DA-HOD$/i, missing: /Hoofd\s*Officier\s*van\s*Dienst|HOVD/i },
    hazmat_vehicles: { label: 'AGS', caption: /^DA-AGS$/i, missing: /Adviseurs?\s*Gevaarlijke\s*Stoffen/i },
    elw3: { label: 'CO', caption: /^CO$/i, missing: /Commandowagen|Commandovoertuig/i },
    gwmess: { label: 'VEB', caption: /^DB-VEB$/i, missing: /Verkenningseenhe/i },
    // Matched on type id too (5 = AB): the row's type text is not always the bare "AB"
    mobile_air_vehicles: { label: 'AB', caption: /(^|\s)AB$/i, typeIds: ['5'], missing: /Adembescherming|^AB$/i },
    // Specialist: the DB-RI (153) tows the RIA trailer (154). The trailer is a separate row, ticked together with its tractor.
    thatched_firefighting: { label: 'DB-RI', caption: /^DB-RI$/i, typeIds: ['153'], missing: /Riet|\bDB-RI\b|\bRIA\b/i, withTypeIds: ['154'], extension: true },
    livestock_hoist: { label: 'DB-VI', caption: /^DB-VI$/i, typeIds: ['155'], missing: /Vee(redd|hef)|Dierhef|\bDB-VI\b|\bVIA\b/i, extension: true },
    // Blusrobot (added Nov 2026): BMH-BRB (159) hook-lift, towed by the DB-BRB crew bus (157). Every mission asking for it also needs police + ambulance buildings.
    fire_extinguisher_robot: { label: 'BMH-BRB', caption: /^(BMH-BRB|DB-BRB)$/i, typeIds: ['159'], missing: /Blusrobot|\bBMH-BRB\b|\bDB-BRB\b/i, withTypeIds: ['157'], extension: true },
    // Blusboot (berth = building type 28). Vehicle type ids unknown until a berth is built: matched on name.
    fire_boat: { label: 'Blusboot', caption: /^(BRV|BB)\b|blusboot|brandweerboot|vaartuig/i, missing: /Blusboot|Brandweerboot|Brandweervaartuig/i, extension: true },
    // Requirement keys of einsaetze.json that many fire missions ask for (checked against the game's shop, Nov 2026).
    // `extension: true`: not owned = logged as missed for the plan, not a silent gap.
    // Verified live (Ezel in sloot): the game asks "Waterongevallenvoertuig / Oppervlaktereddingsteam" for requirement key diver_units = WO (type 33)
    diver_units: { label: 'WO', caption: /^WO$/i, typeIds: ['33'], missing: /Waterongeval|Oppervlakteredding/i, extension: true },
    // WOA = Waterongevallenaanhanger (type 36, trailer, 9.000 credits): towed by a WO / TS 8/9 / SL / HV…; the missing text says "1 WOA"
    diver_trailer: { label: 'WOA', caption: /^WOA$/i, typeIds: ['36'], missing: /\bWOA\b|Waterongevallenaanhanger/i, extension: true },
    spokesman: { label: 'DA-VL', caption: /^DA-VL$/i, typeIds: ['56'], missing: /Voorlicht|Persvoorlicht|Communicatieadviseur/i, extension: true },
    drone_fire: { label: 'DB-TDV', caption: /TDV|drone/i, typeIds: ['129'], missing: /Drone|Digitale\s*Verkenning|\bTDV\b/i, extension: true },
    foam: { label: 'SB', caption: /^SB$/i, typeIds: ['68'], missing: /Schuim/i, extension: true },
    hazard_response_disinfection: { label: 'TS-BO', caption: /^TS-BO$/i, typeIds: ['139'], missing: /Basis\s*Ontsmet|\bTS-BO\b/i, extension: true },
    hazard_response_disinfection_large: { label: 'TS-GO', caption: /^TS-GO$/i, typeIds: ['142'], missing: /Grootschalige\s*Ontsmet|\bTS-GO\b/i, extension: true },
    // Police + ambulance (verified live Dec 2026): the missing text says "2 Noodhulpeenheden" (DA/DB Noodhulp, NH-O; type 22 = DA Noodhulp)
    // and "Ambulance" (type 16). Patient needs ("We benodigen: ambulance") are separate and not part of these requirements.
    // Officier van Dienst - Politie (vehicle type 35, trained crew only; 1966 mission types ask for it)
    ovdp: { label: 'OvD-P', caption: /\bOVD-?P\b/i, typeIds: ['35'], missing: /Offici(er|eren) van Dienst - Politie|\bOvD-?P\b/i },
    police_cars: { label: 'POL', caption: /Noodhulp|\bNH-O\b/i, typeIds: ['22', '59'], missing: /Noodhulpeenhe|Politie(auto|bus)|Dienstauto/i },
    ambulances: { label: 'AWB', caption: /^(Ambulance|Zorgambulance|B-ambulance|MC-Ambulance|Medium Care)/i, typeIds: ['16'], missing: /^(Ambulance|Zorgambulance|Medium Care)/i },
    // GGB (Grootschalige Geneeskundige Bijstand, ambulance extension): sent when a mission has more than GGB_MIN_PATIENTS - 1 patients,
    // it builds the overview of what each patient needs. Not in any mission's requirements, so see neededVehicles (patients).
    ggb: { label: 'GGB', caption: /\bGGB\b|Geneeskundige\s*Bijstand/i, missing: /Grootschalige\s*Geneeskundige|\bGGB\b/i, extension: true },
    battalion_chief_vehicles: {
      label: 'OvD-B',
      caption: /OVD/i,
      missing: /Offici(er|eren)\s*van\s*Dienst\s*-\s*Brandweer/i, // plural: "2 Officieren van Dienst - Brandweer"
    },
    heavy_rescue_vehicles: { label: 'HV', caption: /^HV$/i, missing: /Hulpverlening/i },
    // "Slangenwagen, watertankwagen of gelijkwaardige haakarmbak": SL and WT both count
    // Matched on type id too (10 = SL, 34 = WT): the caption in the vehicle list can differ
    water_tankers: {
      label: 'WT/SL',
      caption: /^(WT|SL|SW)\b|water\s*tank|slang/i,
      typeIds: ['10', '34'],
      missing: /Watertank|Slangenwagen/i,
    },
  };

  /** Does this vehicle row (available / dispatch-further list) belong to the category? */
  function rowMatchesCategory(key, row) {
    const cat = DISPATCH_CATEGORIES[key];
    const typeId = row.querySelector('.vehicle_checkbox')?.getAttribute('vehicle_type_id');
    return cat.caption.test(row.getAttribute('vehicle_type') || '') || (!!cat.typeIds && cat.typeIds.includes(typeId));
  }

  /**
   * Type caption ("TS 6/7", "WT") of a row in "Voertuigen zijn onderweg" / "ter plaatse".
   * Normal rows use <small class="vehicle_caption">, but rows of vehicles queued for this mission
   * (busy elsewhere, coming next) have a plain <small> — without this they were not counted at all.
   */
  function assignedRowCaption(row) {
    const small =
      row.querySelector('small.vehicle_caption') ||
      [...row.querySelectorAll('small')].find((s) => !s.classList.contains('visible-xs') && /\(/.test(s.textContent));
    return (small?.textContent || '').replace(/[()]/g, '').trim();
  }

  /** All dispatch categories an assigned vehicle row counts for (a TST-NB is TS and NB). */
  function assignedRowCategories(row) {
    const caption = assignedRowCaption(row);
    const typeId = row.querySelector('a[vehicle_type_id]')?.getAttribute('vehicle_type_id');
    return Object.keys(DISPATCH_CATEGORIES).filter(
      (k) => DISPATCH_CATEGORIES[k].caption.test(caption) || !!DISPATCH_CATEGORIES[k].typeIds?.includes(typeId)
    );
  }


  /** Requirement keys as the game names them → our category ("…brush…" = nature fire vehicle). */
  const canonicalRequirementKey = (key) => (/brush/i.test(key) ? 'brush_trucks' : key);

  /** Water/pump per vehicle id, read from its vehicle page (stable per vehicle, so cached for the session). */
  const vehicleCapacityCache = new Map();

  /** Row in "onderweg" of a vehicle queued for this mission: no drive timer, still busy at its current mission. */
  const isQueuedRow = (row) => !/registerVehicleTimer/.test(row.textContent) && !!row.querySelector('a[href*="next_mission="]');

  /** Parses a "Missende voertuigen: 1 Tankautospuit, 2 …" text into counts per category. */
  function parseMissingVehicles(rawText) {
    const text = String(rawText || '').replace(/\u00a0/g, ' ').replace(/^.*?:/, '');
    const missing = {};
    const unknown = [];
    // Split only on commas followed by a count: names can contain commas themselves
    // ("1 Slangenwagen, watertankwagen of gelijkwaardige haakarmbak")
    text.split(/,\s*(?=\d+\s)/).forEach((part) => {
      const m = part.trim().match(/^(\d+)\s+(.+)$/);
      if (!m) return;
      const [, count, name] = m;
      const key = Object.keys(DISPATCH_CATEGORIES).find((k) => DISPATCH_CATEGORIES[k].missing.test(name));
      if (key) missing[key] = (missing[key] || 0) + parseInt(count, 10);
      else unknown.push(`${count}× ${name.trim()}`);
    });
    return { missing, unknown };
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: what the mission still needs                   */
  /* ------------------------------------------------------------------ */

  // Requirements that are amounts or conditions, not vehicles
  const NON_VEHICLE_KEYS = /^(water_needed|foam_needed|min_pump_speed|personnel_educations|oneof_)/;

  function getMissionTypeId(doc) {
    const href = doc.getElementById('mission_help')?.getAttribute('href') || '';
    const match = href.match(/\/einsaetze\/(\d+)/);
    if (!match) throw new Error('meldingstype niet gevonden');
    return match[1];
  }

  async function loadMissionTypes() {
    const cacheKey = 'mks_ha_mission_types_v1';
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
      if (cached && Date.now() - cached.ts < CONFIG.missionTypesCacheHours * 3600e3) return cached.data;
    } catch (e) {
      /* ignore broken cache */
    }

    const types = await loadMissionCatalog();
    const data = {};
    types.forEach((t) => {
      data[t.id] = { r: t.requirements || {}, c: t.chances || {} };
    });
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
    } catch (e) {
      /* storage full — fine, just no cache */
    }
    return data;
  }

  /** Counts assigned vehicle rows (driving, queued, on scene) per category. */
  function countRows(rows) {
    const counts = {};
    rows.forEach((row) => assignedRowCategories(row).forEach((key) => (counts[key] = (counts[key] || 0) + 1)));
    return counts;
  }

  function countByCategory(captions) {
    const counts = {};
    captions.forEach((caption) => {
      for (const [key, cat] of Object.entries(DISPATCH_CATEGORIES)) {
        if (cat.caption.test(caption)) counts[key] = (counts[key] || 0) + 1;
      }
    });
    return counts;
  }

  function parseMissingText(doc) {
    const el = doc.querySelector('#missing_text [data-requirement-type="vehicles"]');
    return el ? parseMissingVehicles(el.textContent) : null;
  }

  async function calculateNeeded(doc, typeId) {
    // "driving" includes vehicles queued for this mission: they come for sure, just later
    const drivingRows = [...doc.querySelectorAll('#mission_vehicle_driving tbody tr')];
    const driving = countRows(drivingRows);
    const atMission = countRows([...doc.querySelectorAll('#mission_vehicle_at_mission tbody tr')]);

    const needed = {};
    const notOwned = [];
    const missed = []; // asked for, but you don't have that kind at all
    const info = [];
    const enRoute = {}; // "missing" per the game, but already driving or queued there
    const queuedHere = countRows(drivingRows.filter(isQueuedRow));
    if (Object.keys(queuedHere).length)
      info.push(
        `<b>In wachtrij hierheen</b> (meegeteld): ${Object.entries(queuedHere)
          .map(([k, n]) => `${n}× ${DISPATCH_CATEGORIES[k].label}`)
          .join(', ')}`
      );

    // Other requirement types (water, personnel, …) shown by the game
    doc.querySelectorAll('#missing_text [data-requirement-type]').forEach((el) => {
      if (el.getAttribute('data-requirement-type') !== 'vehicles')
        info.push(el.textContent.replace(/\s+/g, ' ').trim());
    });

    const missingText = parseMissingText(doc);
    if (missingText) {
      // Game already knows what's missing on scene; subtract what is still driving
      for (const [key, count] of Object.entries(missingText.missing)) {
        needed[key] = Math.max(0, count - (driving[key] || 0));
        const covered = Math.min(count, driving[key] || 0);
        if (covered) enRoute[key] = covered;
      }
      notOwned.push(...missingText.unknown);
      missed.push(...missingText.unknown);
      log('Using missing text', missingText, 'driving', driving);
    } else {
      // New mission: use the mission type requirements
      const types = await loadMissionTypes();
      const type = types[typeId];
      if (!type) throw new Error(`meldingstype ${typeId} onbekend`);

      for (const [rawKey, count] of Object.entries(type.r)) {
        if (NON_VEHICLE_KEYS.test(rawKey)) continue;
        const key = canonicalRequirementKey(rawKey);
        const chance = type.c[rawKey];
        if (chance !== undefined && chance < CONFIG.minChance) continue;

        if (!DISPATCH_CATEGORIES[key]) {
          notOwned.push(`${count}× ${key}${chance !== undefined ? ` (${chance}%)` : ''}`);
          if (chance === undefined) missed.push(`${count}× ${key}`); // only certain requirements count as a miss
          continue;
        }
        needed[key] = Math.max(0, count - (driving[key] || 0) - (atMission[key] || 0));
      }
      log('Using requirements for type', typeId, type, '→', needed);
    }

    // Patients asking for an ambulance ("We benodigen: ambulance") are not part of the vehicle text: count them here
    // Plain patients (no alert, missing_text null) still wait for an ambulance: every patient still on the page that no ambulance is at the scene for counts
    const patientsAlerted = [...doc.querySelectorAll('.mission_patient .alert')].filter((el) => /benodigen:[\s\S]*ambulance/i.test(el.textContent)).length;
    const patientsOnPage = doc.querySelectorAll('.mission_patient').length;
    const patientsWaiting = Math.max(patientsAlerted, Math.max(0, patientsOnPage - (atMission.ambulances || 0)));
    if (patientsWaiting && DISPATCH_CATEGORIES.ambulances) {
      const need = Math.max(0, patientsWaiting - (driving.ambulances || 0));
      if (need > (needed.ambulances || 0)) needed.ambulances = need;
      const covered = Math.min(patientsWaiting, driving.ambulances || 0);
      if (covered) enRoute.ambulances = covered;
    }

    // A mission with many patients (more than 4) gets a GGB as well, one is enough: it creates the overview of what each patient needs
    if (patientsOnPage >= GGB_MIN_PATIENTS && DISPATCH_CATEGORIES.ggb && !(atMission.ggb || 0) && !(driving.ggb || 0)) {
      needed.ggb = 1;
      log('Many patients', patientsOnPage, '→ GGB');
    }

    return { needed, notOwned, info, enRoute, missed };
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: selecting vehicles in the mission window       */
  /* ------------------------------------------------------------------ */

  /**
   * The game does not always load every vehicle into the mission window.
   * Clicks its own "load more/missing vehicles" button if present and waits for new rows.
   */
  async function loadMoreVehicles(doc) {
    const button = [...doc.querySelectorAll('.missing_vehicles_load, #mission-form a.btn, #mission-form button')].find(
      (el) =>
        el.offsetParent !== null &&
        (el.classList.contains('missing_vehicles_load') || /(meer|ontbrekende|alle)\s+voertuigen|voertuigen\s+laden|laad\s+(meer|alle)/i.test(el.textContent))
    );
    if (!button) return false;
    const countRows = () => doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr').length;
    const before = countRows();
    log('Loading more vehicles via', button.textContent.trim());
    button.click();
    for (let i = 0; i < 60 && countRows() === before; i++) await new Promise((r) => setTimeout(r, 100));
    return countRows() > before;
  }

  /** Console info to diagnose a WT/SL that is not picked up. */
  function logWaterDebug(doc) {
    const rows = [...doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr')];
    console.info(
      '[MKS→HA] WT/SL niet gevonden. Beschikbare voertuigtypes in dit venster:',
      [...new Set(rows.map((r) => `${r.getAttribute('vehicle_type')} (id ${r.querySelector('.vehicle_checkbox')?.getAttribute('vehicle_type_id')})`))].join(', ')
    );
  }

  /** Ticks the trailer row(s) that belong to a just-selected tractor (same building), e.g. RIA behind the DB-RI. */
  function tickTowedRows(doc, key, row) {
    const withTypes = DISPATCH_CATEGORIES[key].withTypeIds;
    if (!withTypes) return;
    doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr').forEach((other) => {
      const box = other.querySelector('.vehicle_checkbox');
      if (!box || box.checked || box.disabled) return;
      if (!withTypes.includes(box.getAttribute('vehicle_type_id'))) return;
      if (other.getAttribute('building') !== row.getAttribute('building')) return;
      box.click();
    });
  }

  /**
   * A trailer (WOA, RIA, VIA…) only drives together with a tractor from the SAME building that stands at the station
   * (fms 2): the game picks one (`tractive_random`, in the order of `possible_tractive`) or the trailer has a fixed one.
   * The page script that does this does not run for the autopilot, so we tick the tractor ourselves. Prefers a tractor
   * that is already selected for this mission. Returns false when no tractor is free: the trailer cannot go then.
   */
  function coupleTractor(doc, row) {
    const box = row.querySelector('.vehicle_checkbox');
    const buildingOf = (c) => String(c.getAttribute('building_id') || '').split('_')[0];
    const boxes = [...doc.querySelectorAll('#vehicle_show_table_body_all .vehicle_checkbox')];
    const canTow = (c) => c !== box && c.getAttribute('fms') === '2' && !c.disabled && c.getAttribute('trailer') !== '1' && (c.getAttribute('trailer_vehicle_id') || '0') === '0';
    const fixed = box.getAttribute('tractive_vehicle_id');
    let tractor;
    if (fixed && fixed !== '0') {
      tractor = boxes.find((c) => c.value === fixed && canTow(c));
    } else {
      let possible = [];
      try { possible = JSON.parse(box.getAttribute('possible_tractive') || '[]').map(String); } catch { /* no list: no tractor */ }
      const fits = boxes.filter((c) => canTow(c) && buildingOf(c) === buildingOf(box) && possible.includes(c.getAttribute('vehicle_type_id')));
      tractor = fits.find((c) => c.checked) || possible.map((t) => fits.find((c) => c.getAttribute('vehicle_type_id') === t)).find(Boolean);
    }
    if (!tractor) return false;
    if (!tractor.checked) tractor.click();
    tractor.setAttribute('trailer_vehicle_id', box.value);
    return true;
  }

  function selectVehicles(doc, needed) {
    const rows = [...doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr')].sort(
      (a, b) => parseFloat(a.dataset.distance || 999) - parseFloat(b.dataset.distance || 999),
    );

    const selected = {};
    const short = {};
    // A vehicle can count for several requirements (TST-NB = NB and TS): credit it to all of them
    const credit = {};
    // Most specific first: the NB requirement picks a TST-NB, which then also covers a TS
    const order = Object.entries(needed).sort(([a], [b]) => (a === 'brush_trucks' ? -1 : b === 'brush_trucks' ? 1 : 0));

    // NH-O (type 59) joins normal Noodhulp calls like any DA Noodhulp (nearest first); when the mission explicitly asks for NH-O it goes first
    const wantsNho = /\bNH-O\b/i.test(doc.querySelector('#missing_text')?.textContent || '');
    const isNho = (row) => row.querySelector('.vehicle_checkbox')?.getAttribute('vehicle_type_id') === '59';

    for (const [key, count] of order) {
      let remaining = count - (credit[key] || 0);
      const keyRows = key === 'police_cars' && wantsNho ? [...rows.filter(isNho), ...rows.filter((r) => !isNho(r))] : rows;
      for (const row of keyRows) {
        if (remaining <= 0) break;
        const checkbox = row.querySelector('.vehicle_checkbox');
        if (!checkbox || checkbox.checked) continue;
        if (!rowMatchesCategory(key, row)) continue;

        checkbox.click(); // click (not .checked) so the game updates its own counters
        if (checkbox.getAttribute('trailer') === '1' && !coupleTractor(doc, row)) {
          checkbox.click(); // no free tractor at that station: leave the trailer where it is
          continue;
        }
        tickTowedRows(doc, key, row);
        remaining--;
        selected[key] = (selected[key] || 0) + 1;
        Object.keys(needed).forEach((other) => {
          if (other !== key && rowMatchesCategory(other, row)) credit[other] = (credit[other] || 0) + 1;
        });
      }
      if (remaining > 0) short[key] = remaining;
    }
    return { selected, short };
  }

  /** Loads the game's "Dooralarmeren" tab (busy vehicles) and returns its rows. */
  async function loadOccupiedTab(doc) {
    const pane = doc.getElementById('occupied');
    if (!pane) return [];
    if (!pane.querySelector('table')) {
      const link = doc.querySelector('a[tabload="occupied"]');
      const activeTab = doc.querySelector('.nav-tabs li.active > a');
      link?.click(); // let the game load the tab its own way
      for (let i = 0; i < 50 && !pane.querySelector('table'); i++) await new Promise((r) => setTimeout(r, 100));
      if (activeTab && activeTab !== link) activeTab.click(); // back to the tab the user was on
    }
    return [...pane.querySelectorAll('tr.vehicle_select_table_tr')];
  }

  /**
   * For categories nothing is free for: select vehicles that are ON SCENE elsewhere (status 4)
   * and have no follow-up mission yet. Vehicles still driving (status 3) are left alone.
   * Mutates `short`, returns what was queued per category.
   */
  async function queueBusyVehicles(doc, panel, short) {
    const rows = (await loadOccupiedTab(doc)).sort(
      (a, b) => parseFloat(a.dataset.distance || 999) - parseFloat(b.dataset.distance || 999)
    );
    if (!rows.length) return {};

    const vehicles = await fetchJson('/api/vehicles');
    const alreadyQueued = new Set(vehicles.filter((v) => v.queued_mission_id).map((v) => String(v.id)));

    // Planned events (e.g. "Open dag") last for hours: don't queue behind those
    let plannedEventIds = new Set();
    try {
      plannedEventIds = new Set(
        [...window.top.document.querySelectorAll('#mission_list_sicherheitswache .missionSideBarEntry')].map((e) =>
          e.getAttribute('mission_id')
        )
      );
    } catch (e) {
      /* main page not reachable — no filter */
    }
    const currentMissionId = (row) => row.querySelector('small a[href^="/missions/"]')?.getAttribute('href').split('/')[2];

    const queued = {};
    for (const [key, count] of Object.entries(short)) {
      let remaining = count;
      for (const row of rows) {
        if (remaining <= 0) break;
        const checkbox = row.querySelector('.vehicle_checkbox');
        if (!checkbox || checkbox.checked) continue;
        if (checkbox.getAttribute('fms') !== '4') continue; // only vehicles on scene
        if (alreadyQueued.has(checkbox.value)) continue; // max 1 follow-up mission
        if (plannedEventIds.has(currentMissionId(row))) continue; // stuck at a planned event
        if (!rowMatchesCategory(key, row)) continue;

        checkbox.click();
        remaining--;
        queued[key] = (queued[key] || 0) + 1;
      }
      if (remaining > 0) short[key] = remaining;
      else delete short[key];
    }
    return queued;
  }

  /**
   * Tops up water (liters) and pump capacity when the selected vehicles don't cover them.
   * Water: the game's own mission bars hold what is needed / on scene / driving.
   * Pump: min_pump_speed from the mission type vs. the pump capacity of all assigned vehicles.
   * Returns lines for the result panel.
   */
  async function selectForResources(doc, typeId) {
    const lines = [];
    const num = (v) => parseInt(v || '0', 10) || 0;
    const fmtNum = (n) => n.toLocaleString('nl-NL');
    const availableRows = () =>
      [...doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr')].sort(
        (a, b) => parseFloat(a.dataset.distance || 999) - parseFloat(b.dataset.distance || 999)
      );
    const checkedBoxes = () => [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')];

    // Per vehicle type: water and pump capacity, learned from the vehicle list on this page
    const capacity = {};
    doc.querySelectorAll('.vehicle_checkbox').forEach((c) => {
      capacity[c.getAttribute('vehicle_type_id')] = {
        water: num(c.getAttribute('wasser_amount')),
        pump: num(c.getAttribute('water_damage_pump_value')),
      };
    });
    const assignedRows = [...doc.querySelectorAll('#mission_vehicle_driving tbody tr, #mission_vehicle_at_mission tbody tr')];
    /**
     * Water/pump of an assigned vehicle. From the free-vehicle list when that type is in it; otherwise
     * (all of that type busy) from the vehicle's own page — before, such vehicles counted as 0.
     */
    const capacityOf = (row) => {
      const typeId = row.querySelector('a[vehicle_type_id]')?.getAttribute('vehicle_type_id');
      if (typeId && typeId in capacity) return Promise.resolve(capacity[typeId]);
      const id = row.querySelector('a[href^="/vehicles/"]')?.getAttribute('href').split('/')[2];
      if (!id) return Promise.resolve({ water: 0, pump: 0 });
      if (!vehicleCapacityCache.has(id)) {
        vehicleCapacityCache.set(
          id,
          fetchDoc(`/vehicles/${id}`)
            .then((page) => {
              const text = page.body.textContent.replace(/\s+/g, ' ');
              const value = (re) => num((text.match(re)?.[1] || '').replace(/\./g, ''));
              return { water: value(/\bWater\s+([\d.]+)\s*l\b/), pump: value(/Pomp\s*Capaciteit\s+([\d.]+)/i) };
            })
            .catch(() => ({ water: 0, pump: 0 }))
        );
      }
      return vehicleCapacityCache.get(id);
    };

    /** Selects the nearest free vehicles that add `attr` until `missing` is covered. */
    const topUp = (attr, missing) => {
      let added = 0;
      for (const row of availableRows()) {
        if (missing - added <= 0) break;
        const checkbox = row.querySelector('.vehicle_checkbox');
        const value = num(checkbox?.getAttribute(attr));
        if (!checkbox || checkbox.checked || !value) continue;
        checkbox.click();
        added += value;
      }
      return added;
    };

    // Water
    const needBar = doc.querySelector('[data-need_water]');
    const waterNeeded = num(needBar?.dataset.need_water);
    if (waterNeeded > 0) {
      const barHas = (kind) => num(doc.querySelector(`[class*="mission_water_bar_${kind}_"]`)?.dataset.waterHas);
      // The game's bars leave out vehicles queued for this mission (live check, Nov 2026): add their water
      const queuedRows = assignedRows.filter((row) => row.closest('#mission_vehicle_driving') && isQueuedRow(row));
      const queuedWater = (await Promise.all(queuedRows.map(capacityOf))).reduce((s, c) => s + (c.water || 0), 0);
      const present = barHas('at_mission') + barHas('driving') + queuedWater;
      let selectedWater = checkedBoxes().reduce((s, c) => s + num(c.getAttribute('wasser_amount')), 0);
      const missing = waterNeeded - present - selectedWater;
      if (missing > 0) selectedWater += topUp('wasser_amount', missing);
      const total = present + selectedWater;
      const ok = total >= waterNeeded;
      lines.push({
        ok,
        text: `<b>Water:</b> ${fmtNum(total)}/${fmtNum(waterNeeded)} l${
          queuedWater ? ` (incl. ${fmtNum(queuedWater)} l in wachtrij)` : ''
        } ${ok ? '✓' : '— niet genoeg beschikbaar'}`,
      });
    }

    // Pump capacity
    const types = await loadMissionTypes();
    const pumpNeeded = num(types[typeId]?.r?.min_pump_speed);
    if (pumpNeeded > 0) {
      const present = (await Promise.all(assignedRows.map(capacityOf))).reduce((s, c) => s + (c.pump || 0), 0);
      let selectedPump = checkedBoxes().reduce((s, c) => s + num(c.getAttribute('water_damage_pump_value')), 0);
      const missing = pumpNeeded - present - selectedPump;
      if (missing > 0) selectedPump += topUp('water_damage_pump_value', missing);
      const total = present + selectedPump;
      const ok = total >= pumpNeeded;
      lines.push({
        ok,
        text: `<b>Pompcapaciteit:</b> ${fmtNum(total)}/${fmtNum(pumpNeeded)} l/min ${ok ? '✓' : '— niet genoeg beschikbaar'}`,
      });
    }
    return lines;
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: result panel and memory hint                   */
  /* ------------------------------------------------------------------ */

  function createPanel(doc, onRetry) {
    const box = doc.createElement('div');
    box.className = 'alert alert-info';
    box.style.cssText = 'margin:6px 0;padding:6px 10px;font-size:13px;';

    const content = doc.createElement('span');
    const retry = doc.createElement('a');
    retry.href = '#';
    retry.textContent = ' ↻ opnieuw';
    retry.style.marginLeft = '8px';
    retry.addEventListener('click', (e) => {
      e.preventDefault();
      onRetry();
    });

    box.append(content, retry);
    const form = doc.getElementById('mission-form');
    form.parentNode.insertBefore(box, form);

    return {
      setText(text, level = 'info') {
        box.className = `alert alert-${level}`;
        content.textContent = text;
      },
      setHtml(html, level = 'info') {
        box.className = `alert alert-${level}`;
        content.innerHTML = html;
      },
      append(node) {
        content.append(node);
      },
      appendHtml(html) {
        content.insertAdjacentHTML('beforeend', `<br>${html}`);
      },
    };
  }

  function renderResult(panel, selected, short, notOwned, info, queued = {}, resources = [], enRoute = {}) {
    const fmt = (obj) =>
      Object.entries(obj)
        .map(([k, n]) => `${n}× ${DISPATCH_CATEGORIES[k].label}`)
        .join(', ');

    const lines = [];
    lines.push(
      Object.keys(selected).length
        ? `<b>Geselecteerd:</b> ${fmt(selected)}`
        : '<b>Niets extra nodig</b> volgens de eisen',
    );
    if (Object.keys(enRoute).length)
      lines.push(`<b>Al onderweg</b> (telt pas als "aanwezig" bij aankomst): ${fmt(enRoute)}`);
    if (Object.keys(short).length) lines.push(`<b>Niet beschikbaar:</b> ${fmt(short)}`);
    if (Object.keys(queued).length) lines.push(`<b>Dooralarmeren</b> (na huidige inzet): ${fmt(queued)}`);
    resources.forEach((r) => lines.push(r.text));
    if (notOwned.length) lines.push(`<b>Niet in je korps:</b> ${notOwned.join(', ')} — overweeg vrijgeven in team`);
    if (info.length) lines.push(info.join('<br>'));

    const level = Object.keys(short).length || notOwned.length || resources.some((r) => !r.ok) ? 'warning' : 'success';
    panel.setHtml(lines.join('<br>'), level);
  }

  /** Counts per category: assigned (driving + on scene), selected, and what the game says is missing. */
  function snapshotWindow(doc, typeId) {
    const assigned = countRows([...doc.querySelectorAll('#mission_vehicle_driving tbody tr, #mission_vehicle_at_mission tbody tr')]);
    const selectedCaptions = [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')].map(
      (c) => c.closest('tr')?.getAttribute('vehicle_type') || ''
    );
    const used = countByCategory(selectedCaptions);
    Object.entries(assigned).forEach(([k, n]) => (used[k] = (used[k] || 0) + n));
    const atMission = countRows([...doc.querySelectorAll('#mission_vehicle_at_mission tbody tr')]);
    const missing = parseMissingText(doc)?.missing || {};
    // What the game required in total = on scene + still missing (only for categories it reports missing)
    const required = Object.fromEntries(Object.entries(missing).map(([k, n]) => [k, n + (atMission[k] || 0)]));
    const name = missionTitle(doc);
    return { typeId, name, used, required };
  }

  /** AAO buttons in this window, with their vehicle counts (attributes = AAO field names). */
  function readAaoButtons(doc) {
    const aaos = [...doc.querySelectorAll('a.aao_btn')].map((btn) => {
      const counts = {};
      Object.entries(AAO_KEY_BY_CATEGORY).forEach(([cat, key]) => (counts[cat] = parseInt(btn.getAttribute(key) || '0', 10) || 0));
      return { id: btn.getAttribute('aao_id') || btn.id, caption: btn.textContent.replace(/\s+/g, ' ').trim(), counts, btn };
    });
    if (aaos.length) memWrite('mks_mem_aaos_win_v1', { ts: Date.now(), data: aaos.map(({ btn, ...a }) => a) });
    return aaos;
  }

  async function renderMemoryHint(doc, panel, typeId) {
    const missionId = (doc.location?.pathname || '').match(/\/missions\/(\d+)/)?.[1];
    if (!missionId) return;
    rememberMissionSnapshot(missionId, snapshotWindow(doc, typeId));
    if (!doc.body.dataset.mksMemSubmit) {
      // Also remember what the player finally sent
      doc.body.dataset.mksMemSubmit = '1';
      doc.getElementById('mission-form')?.addEventListener('submit', () => rememberMissionSnapshot(missionId, snapshotWindow(doc, typeId)), true);
    }

    const est = estimateMinimum(typeId, await loadMissionTypes());
    const aaos = readAaoButtons(doc);
    const best = aaos.length ? pickAao(est.min, aaos) : null;
    aaos.forEach((a) => (a.btn.style.boxShadow = ''));
    if (best) {
      best.a.btn.style.boxShadow = '0 0 0 3px #f0ad4e';
      best.a.btn.title = 'Inzetvoorstel volgens het inzetgeheugen';
    }

    const seen = est.stats?.n || 0;
    const parts = [`<b>📚 Minimaal:</b> ${formatNeeds(est.min)}`];
    if (est.sometimes.length) parts.push(`soms: ${est.sometimes.map((x) => `${CATEGORY_LABELS[x.k]} ${x.chance}%`).join(', ')}`);
    if (est.learned.length) parts.push(`<span class="text-warning">geleerd: +${escapeHtml(est.learned.join(', '))}</span>`);
    if (est.usual && seen) parts.push(`meestal gestuurd: ${formatNeeds(est.usual)}`);
    parts.push(seen ? `${seen}× afgerond` : 'nog niet eerder afgerond');
    if (best) parts.push(`👉 <b>${escapeHtml(best.a.caption)}</b>${best.missing ? ' (dekt niet alles)' : ''}`);
    panel.appendHtml(parts.join(' · '));
  }

  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: all-or-nothing (skip missions that cannot be     */
  /* completed with the vehicles that are free right now)                 */
  /* ------------------------------------------------------------------ */

  /** Text for what is short, e.g. "1× HOvD, 2× AL". Pure. */
  const shortText = (short) =>
    Object.entries(short)
      .map(([k, n]) => `${n}× ${DISPATCH_CATEGORIES[k]?.label || k}`)
      .join(', ');

  /**
   * Unticks everything, marks the mission as skipped (the worklist leaves it alone for 10 min) and, after a short
   * pause, opens the next mission of your priority list. "Toch deels alarmeren" cancels this and sends what is free.
   */
  async function holdMission(doc, panel, short, onForce) {
    doc.querySelectorAll('#mission-form .vehicle_checkbox:checked').forEach((box) => box.click());
    const currentId = (doc.location?.pathname || '').match(/\/missions\/(\d+)/)?.[1];
    if (currentId) {
      const done = sessionRead(WORKLIST_DONE, {});
      done[currentId] = Date.now();
      sessionWrite(WORKLIST_DONE, done);
    }
    const next = currentId ? await worklistNext(currentId).catch(() => null) : null;
    panel.setHtml(
      `<b>⏸ Overgeslagen: niet alles is nu beschikbaar</b> (${shortText(short)}). Er is niets gealarmeerd, je voertuigen blijven vrij voor andere meldingen.${
        next ? ` Volgende: <b>${escapeHtml(next.caption)}</b>…` : ' Geen andere melding in je lijst.'
      }`,
      'warning',
    );
    const mk = (label, cls, fn) => {
      const a = doc.createElement('a');
      a.href = '#';
      a.className = `btn btn-xs ${cls}`;
      a.style.cssText = 'margin:4px 4px 0 0';
      a.textContent = label;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        doc.documentElement.dataset.mksHoldCancel = '1';
        fn();
      });
      return a;
    };
    const row = doc.createElement('div');
    row.append(mk('Toch (deels) alarmeren', 'btn-warning', onForce));
    if (next) row.append(mk('Volgende nu', 'btn-primary', () => (doc.location.href = `/missions/${next.id}`)));
    panel.append(row);
    if (next)
      setTimeout(() => {
        if (!doc.documentElement.dataset.mksHoldCancel) doc.location.href = `/missions/${next.id}`;
      }, 2500);
  }
  /* ------------------------------------------------------------------ */
  /* VRU reference (Veiligheidsregio Utrecht, source: Brandbase)         */
  /* ------------------------------------------------------------------ */

  // station code -> [place, [[callsign suffix, game vehicle type id], ...]]
  // Hook-lift containers replaced by full vehicles (numbering kept); xx01 = OvD (own convention)
  const VRU_STATIONS = {
    '01': [
      'Amersfoort (Centrum)',
      [
        ['0101', 3],
        ['0111', 33],
        ['0131', 17],
        ['0132', 17],
        ['0133', 17],
        ['0144', 14],
        ['0152', 2],
      ],
    ],
    '02': [
      'Amersfoort (Noord)',
      [
        ['0201', 3],
        ['0231', 17],
        ['0271', 4],
      ],
    ],
    '03': [
      'Baarn',
      [
        ['0301', 3],
        ['0331', 17],
        ['0344', 14],
        ['0374', 4],
      ],
    ],
    '04': [
      'Bunschoten',
      [
        ['0401', 3],
        ['0411', 33],
        ['0431', 17],
        ['0432', 17],
      ],
    ],
    '05': [
      'Bunnik',
      [
        ['0501', 3],
        ['0531', 17],
        ['0571', 4],
      ],
    ],
    '06': [
      'Werkhoven',
      [
        ['0601', 3],
        ['0631', 17],
      ],
    ],
    '07': [
      'Bilthoven',
      [
        ['0701', 3],
        ['0731', 17],
        ['0744', 14],
        ['0762', 10],
        ['0774', 4],
      ],
    ],
    '08': [
      'De Bilt',
      [
        ['0801', 3],
        ['0831', 17],
      ],
    ],
    '09': ['Groenekan', [['0931', 17]]],
    10: [
      'Maartensdijk',
      [
        ['1001', 3],
        ['1034', 17],
        ['1044', 14],
      ],
    ],
    11: [
      'Westbroek-Tienhoven',
      [
        ['1101', 3],
        ['1131', 17],
      ],
    ],
    12: [
      'Abcoude',
      [
        ['1201', 3],
        ['1231', 17],
      ],
    ],
    13: [
      'Mijdrecht',
      [
        ['1301', 3],
        ['1311', 33],
        ['1331', 17],
        ['1332', 17],
        ['1352', 2],
      ],
    ],
    14: [
      'Vinkeveen',
      [
        ['1401', 3],
        ['1431', 17],
      ],
    ],
    15: [
      'Wilnis',
      [
        ['1501', 3],
        ['1531', 17],
        ['1571', 4],
      ],
    ],
    16: [
      'Eemnes',
      [
        ['1601', 3],
        ['1631', 17],
        ['1632', 17],
      ],
    ],
    17: [
      'Houten-Oost',
      [
        ['1701', 3],
        ['1731', 17],
      ],
    ],
    18: [
      'Houten-West',
      [
        ['1801', 3],
        ['1831', 17],
        ['1832', 17],
        ['1863', 68],
      ],
    ],
    19: [
      'Schalkwijk',
      [
        ['1901', 3],
        ['1931', 17],
      ],
    ],
    20: [
      'IJsselstein',
      [
        ['2001', 3],
        ['2031', 17],
        ['2032', 17],
        ['2052', 2],
      ],
    ],
    21: [
      'Achterveld',
      [
        ['2101', 3],
        ['2131', 17],
      ],
    ],
    22: [
      'Leusden',
      [
        ['2201', 3],
        ['2231', 17],
        ['2244', 14],
        ['2265', 34],
      ],
    ],
    23: [
      'Benschop',
      [
        ['2301', 3],
        ['2331', 17],
      ],
    ],
    24: [
      'Lopik',
      [
        ['2401', 3],
        ['2431', 17],
        ['2432', 17],
      ],
    ],
    25: [
      'Linschoten',
      [
        ['2501', 3],
        ['2531', 17],
        ['2571', 4],
      ],
    ],
    26: [
      'Montfoort',
      [
        ['2601', 3],
        ['2631', 17],
      ],
    ],
    27: [
      'Nieuwegein Noord',
      [
        ['2701', 3],
        ['2731', 17],
        ['2732', 17],
        ['2771', 4],
      ],
    ],
    28: [
      'Nieuwegein Zuid',
      [
        ['2801', 3],
        ['2831', 17],
      ],
    ],
    29: [
      'Oudewater',
      [
        ['2901', 3],
        ['2931', 17],
        ['2932', 17],
      ],
    ],
    30: [
      'Renswoude',
      [
        ['3001', 3],
        ['3034', 17],
        ['3044', 14],
      ],
    ],
    31: [
      'Rhenen-Elst',
      [
        ['3101', 3],
        ['3134', 17],
        ['3144', 14],
      ],
    ],
    32: [
      'Rhenen-Achterberg',
      [
        ['3201', 3],
        ['3231', 17],
        ['3241', 7],
        ['3244', 14],
      ],
    ],
    33: [
      'Soest Hoofdpost',
      [
        ['3301', 3],
        ['3334', 17],
        ['3344', 14],
        ['3352', 2],
      ],
    ],
    34: ['Soest Nevenpost', [['3431', 17]]],
    35: [
      'Soesterberg',
      [
        ['3501', 3],
        ['3534', 17],
        ['3544', 14],
      ],
    ],
    36: [
      'Breukelen',
      [
        ['3601', 3],
        ['3631', 17],
        ['3632', 17],
        ['3671', 4],
      ],
    ],
    37: [
      'Kockengen',
      [
        ['3701', 3],
        ['3731', 17],
      ],
    ],
    38: [
      'Loenen a.d. Vecht',
      [
        ['3801', 3],
        ['3831', 17],
      ],
    ],
    39: [
      'Maarssen',
      [
        ['3901', 3],
        ['3911', 33],
        ['3931', 17],
        ['3932', 17],
        ['3952', 2],
      ],
    ],
    41: [
      'Nieuwer Ter Aa',
      [
        ['4101', 3],
        ['4131', 17],
      ],
    ],
    42: [
      'Nigtevecht',
      [
        ['4201', 3],
        ['4231', 17],
      ],
    ],
    43: [
      'Utrecht (De Meern)',
      [
        ['4301', 3],
        ['4331', 17],
      ],
    ],
    44: [
      'Utrecht (Leidsche Rijn)',
      [
        ['4401', 3],
        ['4411', 33],
        ['4431', 17],
        ['4452', 2],
        ['4483', 5],
      ],
    ],
    45: ['Utrecht (Schepenbuurt)', [['4531', 17]]],
    46: ['Utrecht (Tolsteeg)', [['4631', 17]]],
    47: [
      'Utrecht (Vleuten)',
      [
        ['4701', 3],
        ['4731', 17],
      ],
    ],
    48: [
      'Utrecht (Voordorp)',
      [
        ['4831', 17],
        ['4852', 2],
      ],
    ],
    49: [
      'Utrecht (Zuilen)',
      [
        ['4901', 3],
        ['4931', 17],
      ],
    ],
    50: [
      'Amerongen',
      [
        ['5001', 3],
        ['5034', 17],
        ['5044', 14],
        ['5071', 4],
      ],
    ],
    51: [
      'Driebergen-Rijsenburg',
      [
        ['5101', 3],
        ['5131', 17],
        ['5144', 14],
        ['5169', 34],
      ],
    ],
    52: [
      'Doorn',
      [
        ['5201', 3],
        ['5234', 17],
        ['5244', 14],
        ['5252', 2],
      ],
    ],
    53: [
      'Leersum',
      [
        ['5301', 3],
        ['5334', 17],
        ['5344', 14],
      ],
    ],
    54: [
      'Maarn-Maarsbergen',
      [
        ['5401', 3],
        ['5431', 17],
        ['5434', 17],
        ['5444', 14],
        ['5474', 4],
      ],
    ],
    55: [
      'Veenendaal',
      [
        ['5501', 3],
        ['5531', 17],
        ['5532', 17],
        ['5541', 14],
        ['5552', 2],
        ['5571', 4],
      ],
    ],
    56: [
      'Hagestein',
      [
        ['5601', 3],
        ['5631', 17],
      ],
    ],
    57: ['Vianen', [['5731', 17]]],
    58: [
      'Cothen-Langbroek',
      [
        ['5831', 17],
        ['5832', 17],
      ],
    ],
    59: [
      'Wijk bij Duurstede',
      [
        ['5901', 3],
        ['5911', 33],
        ['5931', 17],
      ],
    ],
    60: [
      'Harmelen',
      [
        ['6001', 3],
        ['6031', 17],
      ],
    ],
    61: [
      'Kamerik',
      [
        ['6101', 3],
        ['6131', 17],
      ],
    ],
    62: [
      'Woerden',
      [
        ['6201', 3],
        ['6231', 17],
        ['6232', 17],
        ['6252', 2],
      ],
    ],
    63: [
      'Zegveld',
      [
        ['6301', 3],
        ['6331', 17],
      ],
    ],
    64: [
      'Woudenberg',
      [
        ['6401', 3],
        ['6431', 17],
        ['6434', 17],
        ['6444', 14],
      ],
    ],
    65: [
      'Den Dolder',
      [
        ['6501', 3],
        ['6531', 17],
      ],
    ],
    66: [
      'Zeist',
      [
        ['6601', 3],
        ['6631', 17],
        ['6634', 17],
        ['6644', 14],
        ['6652', 2],
      ],
    ],
    67: [
      'Ameide-Tienhoven',
      [
        ['6701', 3],
        ['6731', 17],
      ],
    ],
    68: [
      'Leerdam',
      [
        ['6801', 3],
        ['6831', 17],
        ['6852', 2],
      ],
    ],
    69: [
      'Lexmond',
      [
        ['6901', 3],
        ['6931', 17],
      ],
    ],
    70: [
      'Meerkerk',
      [
        ['7001', 3],
        ['7031', 17],
        ['7071', 4],
      ],
    ],
    71: [
      'Schoonrewoerd',
      [
        ['7101', 3],
        ['7131', 17],
        ['7169', 34],
      ],
    ],
  };

  /* ------------------------------------------------------------------ */
  /* VRU helpers: names, labels, game data access, buttons              */
  /* ------------------------------------------------------------------ */

  // Game vehicle type id -> short label used in vehicle names, and a group for "same kind" matching
  const VEHICLE_LABELS = {
    1: 'TS',
    9: 'TS',
    17: 'TS',
    0: 'TS',
    6: 'TST',
    7: 'TST',
    8: 'TST',
    12: 'NB',
    14: 'NB',
    15: 'NB',
    2: 'AL',
    18: 'AL',
    3: 'OvD',
    4: 'HV',
    5: 'AB',
    10: 'SW',
    19: 'HOvD',
    24: 'AGS',
    31: 'CO',
    11: 'VEB',
    56: 'VL',
    33: 'WO',
    34: 'WT',
    68: 'SB',
  };
  const labelOf = (typeId) => VEHICLE_LABELS[typeId] || null;

  const stationName = (code) => `${CONFIG.vru.prefix} 09-${code} ${VRU_STATIONS[code][0]}`;
  const vehicleName = (suffix, typeId) => `${CONFIG.vru.prefix} 09-${suffix} ${labelOf(typeId) || ''}`.trim();
  const stationCodeFromName = (name) => (name || '').match(/09-(\d{2})(?!\d)/)?.[1] || null;

  const storage = {
    get(key) {
      try {
        return JSON.parse(localStorage.getItem(`mks_vru_${key}`) || 'null');
      } catch (e) {
        return null;
      }
    },
    set(key, value) {
      try {
        if (value === null) localStorage.removeItem(`mks_vru_${key}`);
        else localStorage.setItem(`mks_vru_${key}`, JSON.stringify(value));
      } catch (e) {
        /* ignore */
      }
    },
  };

  // no-store: the game's API responses are cached for 60 s otherwise
  // einsaetze.json is large: fetch it once per page load and share it (callers cache what they derive)
  let missionCatalogPromise = null;
  const loadMissionCatalog = () =>
    (missionCatalogPromise ||= fetch('/einsaetze.json', { credentials: 'include' })
      .then((r) => r.json())
      .then((data) => {
        setTimeout(() => (missionCatalogPromise = null), 10 * 60e3); // free the memory after a while
        return data;
      })
      .catch((e) => {
        missionCatalogPromise = null; // allow a retry
        throw e;
      }));

  // Panels ask for /api/buildings and /api/vehicles many times at once: share one response for 3 s.
  // Pass { fresh: true } right after an action (move, buy, build) to see its result.
  const jsonCache = new Map();
  // Never more than 6 requests at once (a burst of 30 parallel page loads makes the game answer 429), and a failed
  // request (429 / 5xx) is retried twice with a growing pause. A login redirect or 401/403 means the session is gone.
  const MAX_PARALLEL_REQUESTS = 6;
  let netActive = 0;
  const netWaiting = [];
  const withNetSlot = async (fn) => {
    while (netActive >= MAX_PARALLEL_REQUESTS) await new Promise((resolve) => netWaiting.push(resolve));
    netActive += 1;
    try {
      return await fn();
    } finally {
      netActive -= 1;
      netWaiting.shift()?.();
    }
  };
  let sessionLostAt = 0;
  const sessionLost = () => Date.now() - sessionLostAt < 10 * 60e3;
  async function resilientFetch(url, options = {}, { retries = 2, pause = 1500 } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const res = await withNetSlot(() => fetch(url, options));
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, pause * 2 ** attempt + Math.random() * pause * 0.3));
        continue;
      }
      if (res.status === 401 || res.status === 403 || (res.redirected && /sign_in|login/i.test(res.url || ''))) {
        if (!sessionLost()) showToast('⚠️ Je sessie lijkt verlopen: log opnieuw in op meldkamerspel.com, dan gaat het script verder.');
        sessionLostAt = Date.now();
        throw new Error(`sessie verlopen (HTTP ${res.status})`);
      }
      return res;
    }
  }

  const fetchJson = (url, { fresh = false } = {}) => {
    const hit = jsonCache.get(url);
    if (!fresh && hit && Date.now() - hit.ts < 3000) return hit.promise;
    const promise = resilientFetch(url, { credentials: 'include', cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} bij ${url}`);
        return r.json();
      })
      .catch((e) => {
        jsonCache.delete(url);
        throw e;
      });
    jsonCache.set(url, { ts: Date.now(), promise });
    return promise;
  };
  const FIRE_ACADEMY_TYPE = 4; // building_type of 'Brandweer, Academie'

  /** Post name for panels ("09-06 Werkhoven"), HTML-safe. */
  const shortPost = (caption) => escapeHtml(caption.trim().replace(`${CONFIG.vru.prefix} `, ''));

  /**
   * Small action link shared by all panels: "…" while busy, "✓" when done, "Mislukt" on an error or a `false` result.
   * The click handler may return 'cancel' to reset the button; onDone runs after a successful action.
   */
  function makeActionButton(label, onClick, { cls = 'btn-success', confirmText = null, onDone = null } = {}) {
    const a = document.createElement('a');
    a.href = '#';
    a.className = `btn btn-xs ${cls || 'btn-success'}`;
    a.style.marginLeft = '5px';
    a.textContent = label;
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      if (a.dataset.busy || (confirmText && !window.confirm(confirmText))) return;
      a.dataset.busy = '1';
      a.textContent = '…';
      try {
        const ok = await onClick();
        if (ok === 'cancel') {
          a.textContent = label;
          delete a.dataset.busy;
          return;
        }
        a.textContent = ok === false ? 'Mislukt' : '✓';
        a.className = `btn btn-xs ${ok === false ? 'btn-danger' : 'btn-default'}`;
        if (ok !== false && onDone) onDone();
      } catch (err) {
        console.error('[MKS→HA]', err);
        a.textContent = 'Mislukt';
        a.title = err.message;
        a.className = 'btn btn-xs btn-danger';
      }
    });
    return a;
  }

  /** Panel row: text on the left, buttons on the right. */
  function makeRow(html, ...buttons) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:6px';
    row.innerHTML = `<span>${html}</span>`;
    const right = document.createElement('span');
    right.style.whiteSpace = 'nowrap';
    buttons.filter(Boolean).forEach((b) => right.append(b));
    row.append(right);
    return row;
  }

  const fetchDoc = async (url) =>
    new DOMParser().parseFromString(await resilientFetch(url, { credentials: 'include' }).then((r) => r.text()), 'text/html');

  /* ---------- Build form: VRU station picker + TS + remember for hiring ---------- */

  function watchBuildForm() {
    const check = () => {
      const form = document.getElementById('new_building');
      if (form && !form.dataset.mksVru) {
        form.dataset.mksVru = '1';
        enhanceBuildForm(form);
      }
    };
    check();
    onBodyChange(check);
  }

  async function enhanceBuildForm(form) {
    const nameInput = form.querySelector('#building_name');
    const typeSelect = form.querySelector('#building_building_type');
    const addressInput = form.querySelector('#building_address');
    if (!nameInput || !typeSelect) return;

    const fire = (el) => el.dispatchEvent(new Event('change', { bubbles: true }));

    // Default start vehicle: TS for both station sizes
    ['#building_start_vehicle_feuerwache', '#building_start_vehicle_feuerwache_kleinwache'].forEach((sel) => {
      const select = form.querySelector(sel);
      if (select && !select.value) {
        select.value = String(CONFIG.vru.startVehicleTypeId);
        fire(select);
      }
    });

    // Stations not built yet
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const fireStations = buildings.filter((b) => stationCodeFromName(b.caption));
    const builtCodes = new Set(buildings.map((b) => stationCodeFromName(b.caption)).filter(Boolean));
    const openCodes = Object.keys(VRU_STATIONS)
      .map((c) => String(c).padStart(2, '0'))
      .filter((c) => !builtCodes.has(c))
      .sort();

    // Picker UI
    const box = document.createElement('div');
    box.className = 'form-group';
    box.style.cssText = 'background:#fff3cd;padding:6px 8px;border-radius:4px;color:#5c4400';
    box.innerHTML = `
      <label style="margin-bottom:4px;color:#5c4400">VRU-post (${openCodes.length} nog te bouwen)</label>
      <select class="form-control input-sm"><option value="">— kies een post —</option>${openCodes
        .map((c) => `<option value="${c}">09-${c} ${VRU_STATIONS[c][0]}</option>`)
        .join('')}</select>
      <small class="mks-vru-hint" style="display:block;margin-top:3px;color:#7a5d00"></small>`;
    nameInput.closest('.form-group, div')?.before(box);

    // Police / ambulance / ME get their own picker; hide the fire station one for those types
    const expansionBox = addExpansionPicker(form, expansionStatus(fireStations, buildings), (isExpansion) => {
      box.style.display = isExpansion ? 'none' : '';
    });
    const picker = box.querySelector('select');
    const hint = box.querySelector('.mks-vru-hint');
    let autoFilledName = '';
    let userChose = false; // picked by hand or from the panel: no address suggestions

    const applyStation = (code, reason) => {
      picker.value = code;
      if (!code) return;
      // Only overwrite a name the user hasn't typed themselves
      if (!nameInput.value || nameInput.value === autoFilledName) {
        autoFilledName = stationName(code);
        nameInput.value = autoFilledName;
      }
      if (!typeSelect.value) {
        typeSelect.value = String(CONFIG.vru.defaultBuildingType);
        fire(typeSelect);
      }
      const vehicles = VRU_STATIONS[code][1].map(([s, t]) => `${s} ${labelOf(t)}`).join(', ');
      hint.textContent = `${reason ? reason + ' — ' : ''}Voertuigen volgens VRU: ${vehicles}`;
    };

    picker.addEventListener('change', () => {
      userChose = true;
      applyStation(picker.value, '');
    });

    // Advice: best next station
    const advice = rankUnbuiltStations(buildings, vehicles)[0];
    if (advice) {
      const brings = advice.specialists.length ? advice.specialists.map(([, t]) => labelOf(t)).join(', ') : 'alleen TS';
      const line = document.createElement('small');
      line.style.cssText = 'display:block;margin-top:3px';
      line.innerHTML = `⭐ Advies: <b>09-${advice.code} ${VRU_STATIONS[advice.code][0]}</b> (brengt ${brings}) <a href="#">kiezen</a>`;
      line.querySelector('a').addEventListener('click', (e) => {
        e.preventDefault();
        userChose = true;
        applyStation(advice.code, 'Advies');
      });
      hint.before(line);
    }

    // Station picked in the VRU panel
    const preselect = storage.get('preselect_station');
    if (preselect && openCodes.includes(preselect)) {
      storage.set('preselect_station', null);
      userChose = true;
      applyStation(preselect, 'Gekozen in het VRU-paneel');
    }

    // Suggest a station from the address of the chosen map location
    const placeKey = (place) =>
      place
        .replace(/\s*\(.*\)/, '')
        .replace(/\s+(Hoofdpost|Nevenpost|Noord|Zuid)$/, '')
        .split('-')[0]
        .trim()
        .toLowerCase();
    let lastAddress = '';
    const addressPoll = setInterval(() => {
      if (!form.isConnected) return clearInterval(addressPoll); // build window closed
      const address = (addressInput?.value || '').toLowerCase();
      if (!address || address === lastAddress) return;
      lastAddress = address;
      const match = openCodes.find((c) => new RegExp(`\\b${placeKey(VRU_STATIONS[c][0])}\\b`).test(address));
      if (expansionBox && expansionBox.style.display !== 'none') return; // police/ambulance chosen: no fire post suggestions
      if (match && !userChose && (!picker.value || nameInput.value === autoFilledName))
        applyStation(match, 'Voorgesteld op basis van adres');
    }, 800);

    // Remember what is being built, so we can start hiring once it exists
    form.addEventListener(
      'submit',
      () => {
        const name = nameInput.value.trim();
        const isFireStation = ['0', '17'].includes(typeSelect.value) || !!EXPANSION_TYPES[typeSelect.value]; // Kazerne / klein, or police / ambulance / ME
        if (!name || !isFireStation || !CONFIG.vru.autoHireDays) return;
        storage.set('pending_hire', { name, ts: Date.now() });
        log('Pending hire for', name);
        pollPendingHire();
      },
      true,
    );
  }

  /* ---------- Hiring: start N days of recruitment for a newly built station ---------- */

  let hirePolling = false;
  async function pollPendingHire() {
    if (hirePolling) return;
    hirePolling = true;
    try {
      for (let i = 0; i < 30; i++) {
        if (await processPendingHire()) break;
        await new Promise((r) => setTimeout(r, 4000));
      }
    } finally {
      hirePolling = false;
    }
  }

  async function processPendingHire() {
    const pending = storage.get('pending_hire');
    if (!pending) return true;
    if (Date.now() - pending.ts > 10 * 60e3) {
      storage.set('pending_hire', null); // too old, give up
      return true;
    }
    const buildings = await fetchJson('/api/buildings', { fresh: true });
    const building = buildings.find((b) => (b.caption || '').trim() === pending.name);
    if (!building) return false;

    storage.set('pending_hire', null);
    if (building.hiring_phase > 0) return true; // already hiring
    const ok = await startHiring(building.id, CONFIG.vru.autoHireDays);
    log(`Hiring ${CONFIG.vru.autoHireDays} days for ${building.caption}`, ok);
    return true;
  }

  /* ---------- Vehicle shop: VRU vehicles + specialists, with personnel ---------- */

  // Call-sign endings for specialists, following the VRU's own numbering (09-9129 AGS, 09-9191 HOvD, 09-9297 CO, …)
  const SPECIALIST_SUFFIX = { 24: '29', 19: '91', 31: '97', 5: '87', 11: '89', 56: '95' };

  async function enhanceVehicleShop(doc) {
    const buildingId = doc.location.pathname.match(/^\/buildings\/(\d+)\/vehicles\/new/)?.[1];
    if (!buildingId) return;

    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const building = buildings.find((b) => String(b.id) === buildingId);
    const code = stationCodeFromName(building?.caption);
    if (!code || !VRU_STATIONS[code]) return;

    const box = doc.createElement('div');
    box.className = 'alert alert-warning';
    box.style.cssText = 'padding:6px 10px;';
    box.innerHTML = `<b>VRU 09-${code} ${VRU_STATIONS[code][0]}</b> <em>— personeel en specialisten ophalen…</em>`;
    (doc.querySelector('.nav-tabs') || doc.body.firstElementChild).before(box);

    const own = vehicles.filter((v) => String(v.building_id) === buildingId);
    const ownCaptions = own.map((v) => v.caption || '');
    const stationCount = buildings.filter((b) => b.building_type === BUILDING.FIRE).length;

    const [typeInfo, staff, missions] = await Promise.all([
      loadVehicleTypeInfo(buildingId),
      loadStationPersonnel(building, vehicles),
      loadSpecialistMissions(),
    ]);
    const eduKeys = staff.some((p) => p.keys.length) ? await loadEducationKeys([building]) : storage.get('education_keys_v1')?.data || {};

    const crewNeeded = own.reduce((n, v) => n + (v.max_personnel_override || typeInfo[v.vehicle_type]?.maxCrew || 0), 0);
    const slots = building.level + 1;
    const freeSlots = Math.max(0, slots - own.length);

    /** Personnel line for a vehicle type at this station. */
    const personnelInfo = (typeId) => {
      const info = typeInfo[typeId] || {};
      const crew = info.maxCrew || 0;
      const after = crewNeeded + crew;
      const parts = [`bemanning ${crew}`];
      let ok = staff.length >= after;
      if (info.education) {
        const key = eduKeys[info.education];
        const trained = key ? staff.filter((p) => p.keys.includes(key)) : [];
        const free = trained.filter((p) => !p.boundVehicleId).length;
        const need = Math.max(1, info.minCrew || 0);
        parts.push(`${escapeHtml(info.education)}: ${trained.length} opgeleid (${free} vrij, min. ${need})`);
        if (free < need) ok = false;
      }
      parts.push(`personeel ${staff.length}/${after}`);
      return { ok, text: parts.join(' · ') };
    };

    const buyButton = (typeId, name) => {
      const buyLink = doc.querySelector(`a[href*="/vehicle/${buildingId}/${typeId}/credits"]`);
      if (!buyLink) return '<span class="label label-default">niet mogelijk hier</span>';
      if (!freeSlots) return '<span class="label label-default" title="Eerst een level omhoog">geen plek</span>';
      return `<a href="#" class="btn btn-xs btn-success mks-vru-buy" data-href="${buyLink.getAttribute('href')}" data-type="${typeId}" data-name="${escapeHtml(name)}">Kopen</a>`;
    };

    const row = (name, typeId, present) => {
      const p = present ? null : personnelInfo(typeId);
      const action = present ? '<span class="label label-success">aanwezig</span>' : buyButton(typeId, name);
      const price = typeInfo[typeId]?.price ? ` <small class="text-muted">${formatCredits(typeInfo[typeId].price)}</small>` : '';
      return `<tr><td>${escapeHtml(name)}${present ? '' : price}${
        p ? `<br><small style="color:${p.ok ? 'inherit' : '#a94442'}">${p.ok ? '👷' : '⚠️'} ${p.text}</small>` : ''
      }</td><td style="white-space:nowrap">${action}</td></tr>`;
    };

    // 1. VRU vehicles of this station
    const vruRows = VRU_STATIONS[code][1].map(([suffix, typeId]) =>
      row(vehicleName(suffix, typeId), typeId, ownCaptions.some((c) => c.includes(`09-${suffix}`)))
    );

    // 2. Specialists you're allowed to buy that unlock missions, where this station can crew them
    const specialistRows = SPECIALTIES.filter((sp) => sp.key !== 'battalion_chief_vehicles')
      .map((sp) => {
        const typeId = sp.typeIds[0];
        const info = typeInfo[typeId];
        if (!info) return null;
        const unlocked = (missions[sp.key] || []).filter((m) => m.stations <= stationCount);
        const allowed = !info.minStations || info.minStations <= stationCount;
        const ownedHere = own.some((v) => v.vehicle_type === typeId);
        const ownedAnywhere = vehicles.some((v) => v.vehicle_type === typeId);
        if (!allowed || !unlocked.length) return null;
        if (info.education) {
          const key = eduKeys[info.education];
          if (!key || !staff.some((p) => p.keys.includes(key))) return null; // nobody trained here
        }
        const label = labelOf(typeId) || sp.label;
        const name = `${CONFIG.vru.prefix} 09-${code}${SPECIALIST_SUFFIX[typeId] || '99'} ${label}`;
        const why = `<br><small class="text-muted">${unlocked.length} meldingstype(s) vrijgespeeld${ownedAnywhere && !ownedHere ? ' · je hebt er elders al een' : ''}</small>`;
        return row(name, typeId, ownedHere).replace('</td><td', `${why}</td><td`);
      })
      .filter(Boolean);

    const hiring = building.hiring_phase ? `werving loopt nog ${building.hiring_phase}d` : 'geen werving actief';
    const shortage = staff.length < crewNeeded;
    box.innerHTML = `<b>VRU 09-${code} ${VRU_STATIONS[code][0]}</b> — kopen geeft het voertuig meteen de juiste naam<br>
      <small>👷 Personeel <b>${staff.length}</b> · nodig voor huidige voertuigen ${crewNeeded}${shortage ? ' ⚠️' : ''} · ${hiring} · plekken ${own.length}/${slots}${
        freeSlots ? ` (<b>${freeSlots} vrij</b>)` : ' (vol)'
      }</small>
      <table class="table table-condensed" style="margin:4px 0 0;background:transparent">${vruRows.join('')}</table>
      ${
        specialistRows.length
          ? `<div style="margin-top:6px"><b>Extra specialisten</b> <small class="text-muted">(niet in de VRU-lijst van deze post, wel nuttig voor je meldingen)</small></div>
             <table class="table table-condensed" style="margin:2px 0 0;background:transparent">${specialistRows.join('')}</table>`
          : ''
      }`;

    box.querySelectorAll('.mks-vru-buy').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        storage.set('pending_rename', {
          buildingId,
          typeId: Number(btn.dataset.type),
          name: btn.dataset.name,
          knownIds: own.map((v) => v.id),
          ts: Date.now(),
        });
        doc.location.href = btn.dataset.href; // the game's own buy link
      })
    );
  }

  /* ---------- Renaming ---------- */

  async function renameVehicle(vehicleId, caption) {
    const doc = await fetchDoc(`/vehicles/${vehicleId}/edit`);
    const form = doc.querySelector(`form[action="/vehicles/${vehicleId}"]`);
    if (!form) throw new Error('edit form not found');
    form.querySelector('[name="vehicle[caption]"]').value = caption;
    const res = await fetch(form.getAttribute('action'), {
      method: 'POST',
      body: new FormData(form),
      credentials: 'include',
    });
    log(`Renamed ${vehicleId} → ${caption}`, res.status);
    return res.ok;
  }

  let renamePolling = false;
  async function processPendingRename() {
    if (renamePolling) return;
    renamePolling = true;
    try {
      // The bought vehicle may take a moment to show up in the API
      for (let i = 0; i < 6; i++) {
        const pending = storage.get('pending_rename');
        if (!pending) return;
        if (Date.now() - pending.ts > 10 * 60e3) return storage.set('pending_rename', null);

        const vehicles = await fetchJson('/api/vehicles', { fresh: true });
        const bought = vehicles.find(
          (v) =>
            String(v.building_id) === pending.buildingId &&
            v.vehicle_type === pending.typeId &&
            !pending.knownIds.includes(v.id)
        );
        if (bought) {
          storage.set('pending_rename', null);
          // Never reuse a call sign another vehicle already carries (an AL and a HW both map to "AL")
          const taken = new Set(vehicles.filter((v) => v.id !== bought.id).map((v) => (v.caption || '').trim()));
          let name = pending.name;
          const m = name.match(/^(.*09-)(\d{2})(\d{2})\b(.*)$/);
          for (let n = m ? parseInt(m[3], 10) : 0; m && taken.has(name) && n < 99; ) name = `${m[1]}${m[2]}${String(++n).padStart(2, '0')}${m[4]}`;
          await renameVehicle(bought.id, name);
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    } finally {
      renamePolling = false;
    }
  }

  /* ---------- Building page: rename existing vehicles to VRU names ---------- */

  async function enhanceBuildingPage(doc) {
    const buildingId = doc.location.pathname.match(/^\/buildings\/(\d+)\/?$/)?.[1];
    if (!buildingId) return;

    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const building = buildings.find((b) => String(b.id) === buildingId);
    const code = stationCodeFromName(building?.caption);
    if (!code || !VRU_STATIONS[code]) return;

    const own = vehicles.filter((v) => String(v.building_id) === buildingId);
    const used = new Set(own.map((v) => (v.caption || '').match(/09-(\d{4})/)?.[1]).filter(Boolean));

    // Vehicles without a VRU number get the first free callsign of the same kind
    const plan = [];
    own
      .filter((v) => !/09-\d{4}/.test(v.caption || ''))
      .forEach((v) => {
        const free = VRU_STATIONS[code][1].find(
          ([suffix, typeId]) => !used.has(suffix) && labelOf(typeId) === labelOf(v.vehicle_type),
        );
        if (!free) return;
        used.add(free[0]);
        plan.push({ id: v.id, from: v.caption, to: vehicleName(free[0], v.vehicle_type) });
      });

    if (!plan.length) return;

    const box = doc.createElement('div');
    box.className = 'alert alert-warning';
    box.style.cssText = 'padding:6px 10px;';
    box.innerHTML = `<b>VRU-namen</b>: ${plan.map((p) => `${p.from} → ${p.to}`).join(', ')}
      <a href="#" class="btn btn-xs btn-success" style="margin-left:8px">Toepassen</a>`;
    (doc.querySelector('.nav-tabs') || doc.body.firstElementChild).before(box);

    box.querySelector('a').addEventListener('click', async (e) => {
      e.preventDefault();
      e.target.textContent = 'Bezig…';
      for (const p of plan) await renameVehicle(p.id, p.to);
      box.className = 'alert alert-success';
      box.textContent = `${plan.length} voertuig(en) hernoemd. Herlaad de pagina om de nieuwe namen te zien.`;
    });
  }
  /* ------------------------------------------------------------------ */
  /* VRU panel (main page): tasks, hiring, expansion, advice, progress   */
  /* ------------------------------------------------------------------ */

  // Approximate credit prices per vehicle type (measured in the shop, Oct 2026)
  const VEHICLE_PRICES = {
    0: 5000, 1: 5000, 6: 5000, 7: 5000, 8: 5000, 9: 5000, 12: 5000, 14: 5000, 15: 5000, 17: 5000,
    2: 10000, 18: 10000, 3: 10000, 33: 10000, 4: 12180, 5: 11680, 10: 17300, 34: 17000,
  };
  const DEFAULT_VEHICLE_PRICE = 15000; // types not measured (SB, CO, …)
  /**
   * Price of the NEXT fire station, given how many you already have (blog.meldkamerspel.com/kostenoverzicht/brandweerkosten):
   * from 23 stations on: 100.000 + 200.000 × log2(stations − 22); before that a flat 100.000.
   * A small station ("Kazerne (klein)") costs half.
   */
  const stationBuildPrice = (existingStations, small = CONFIG.vru.defaultBuildingType === 17) => {
    const normal = existingStations < 23 ? 100000 : 100000 + 200000 * Math.log2(existingStations - 22);
    return Math.round(small ? normal / 2 : normal);
  };
  const countFireStations = (buildings) => buildings.filter((b) => b.building_type === BUILDING.FIRE).length;

  // How often a vehicle kind is needed in your fire missions (share of mission types)
  const NEED_WEIGHT = { AL: 34, OvD: 17, HV: 12, WT: 7, TS: 3, NB: 3, TST: 3, WO: 2, SB: 1, AB: 1, SW: 1 };

  // Hand-picked build order: fills the biggest gaps around your current coverage first
  const BUILD_PRIORITY = [
    '66', '51', '48', '27', '18', '55', '39', '44', '20', '62', '13', '50', '36', '64',
    '35', '65', '10', '09', '17', '43', '47', '49', '45', '46', '28', '25', '29', '59',
  ];

  const formatCredits = (n) => `${Math.round(n).toLocaleString('nl-NL')}`;
  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /** Counts owned vehicles per label (TS, AL, OvD, …). */
  function countLabels(vehicles) {
    const counts = {};
    vehicles.forEach((v) => {
      const label = labelOf(v.vehicle_type);
      if (label) counts[label] = (counts[label] || 0) + 1;
    });
    return counts;
  }

  /** Ranks stations that are not built yet. */
  function rankUnbuiltStations(buildings, vehicles) {
    const built = new Set(buildings.map((b) => stationCodeFromName(b.caption)).filter(Boolean));
    const owned = countLabels(vehicles);
    const nextStationPrice = stationBuildPrice(countFireStations(buildings));
    const all = Object.keys(VRU_STATIONS).map((c) => String(c).padStart(2, '0'));

    return all
      .filter((c) => !built.has(c))
      .map((code) => {
        const vehiclesRef = VRU_STATIONS[code][1];
        // Specialists = everything except the first fire engine (that one comes free with the station)
        const specialists = vehiclesRef.filter(([, t]) => labelOf(t) !== 'TS');
        const score = specialists.reduce((s, [, t]) => s + (NEED_WEIGHT[labelOf(t)] || 1) / (1 + (owned[labelOf(t)] || 0)), 0);
        const priority = BUILD_PRIORITY.indexOf(code);
        const firstSpecialist = specialists[0];
        const firstExt = firstSpecialist ? missingExtensions({ extensions: [] }, [firstSpecialist[1]]) : [];
        const cost =
          nextStationPrice +
          (firstSpecialist ? levelStepPrice(0) + (VEHICLE_PRICES[firstSpecialist[1]] || DEFAULT_VEHICLE_PRICE) : 0) +
          firstExt.reduce((s, e) => s + e.price, 0);
        return { code, name: VRU_STATIONS[code][0], specialists, score, priority, cost };
      })
      .sort((a, b) => {
        // Hand-picked order first, then by how much the station adds
        const pa = a.priority === -1 ? 999 : a.priority;
        const pb = b.priority === -1 ? 999 : b.priority;
        return pa - pb || b.score - a.score;
      });
  }

  /** Station extensions (WO 400.000, nature-fire specials 100.000) a post still has to buy before these vehicle types can be bought there. */
  function missingExtensions(station, typeIds) {
    const found = new Map();
    typeIds.forEach((typeId) => {
      const label = labelOf(typeId);
      const ext = stationExtensionNeeded({ name: label, label, typeId }, station);
      if (ext) found.set(ext.typeId, ext);
    });
    return [...found.values()];
  }

  /** What a built station still misses compared to the VRU reference. */
  function stationStatus(building, vehicles) {
    const code = stationCodeFromName(building.caption);
    const ref = code && VRU_STATIONS[code] ? VRU_STATIONS[code][1] : [];
    const own = vehicles.filter((v) => v.building_id === building.id);
    const ownNumbers = new Set(own.map((v) => (v.caption || '').match(/09-(\d{4})/)?.[1]).filter(Boolean));
    const missing = ref.filter(([suffix]) => !ownNumbers.has(suffix));
    const slots = building.level + 1;
    const free = Math.max(0, slots - own.length);
    const levelsNeeded = Math.max(0, own.length + missing.length - slots);
    let levelCost = 0;
    for (let l = building.level; l < building.level + levelsNeeded; l++) levelCost += levelStepPrice(l);
    const vehicleCost = missing.reduce((s, [, t]) => s + (VEHICLE_PRICES[t] || DEFAULT_VEHICLE_PRICE), 0);
    const exts = missingExtensions(building, missing.map(([, t]) => t));
    const extCost = exts.reduce((s, e) => s + e.price, 0);
    return { code, ref, own, missing, slots, free, levelsNeeded, exts, cost: levelCost + vehicleCost + extCost };
  }

  async function loadTasks() {
    const doc = await fetchDoc('/tasks/index');
    const num = (s) => parseInt(String(s).replace(/\./g, ''), 10) || 0;
    const seen = new Set();
    // "Alle taken" does not hold the event tabs (Sinterklaas…): read every tab and drop repeats
    return [...doc.querySelectorAll('#all .task_panel.hidden-xs, #event .task_panel.hidden-xs, #autumn .task_panel.hidden-xs')]
      .map((p) => {
        const endsAt = Number(p.querySelector('script')?.textContent.match(/registerTaskTimer\("[^"]*",\s*"[^"]*",\s*(\d+)/)?.[1]) || null;
        p.querySelectorAll('script').forEach((s) => s.remove());
        const heading = p.querySelector('.panel-heading');
        const category = heading?.querySelector('b')?.textContent.replace(/[[\]]/g, '').trim() || '';
        const title = (heading?.textContent || '')
          .replace(/\[[^\]]*\]/, '')
          .replace(/Meer taken volgen/, '')
          .replace(/\s+/g, ' ')
          .trim();
        const body = (p.querySelector('.task_body')?.textContent || '').replace(/\s+/g, ' ');
        const progress = body.match(/([\d.]+)\s*\/\s*([\d.]+)/);
        const reward = (body.match(/[\d.]+ Credits|\d+ coins?/gi) || []).join(' + ');
        const form = p.querySelector('form[action*="claim_reward"]');
        const claimable = !!form?.querySelector('input[type=submit]:not([disabled])');
        return {
          category,
          title,
          endsAt,
          done: progress ? num(progress[1]) : 0,
          total: progress ? num(progress[2]) : 1,
          reward,
          claimable,
          form,
        };
      })
      .filter((t) => {
        const key = `${t.title}|${t.total}|${t.endsAt}`;
        return seen.has(key) ? false : (seen.add(key), true);
      });
  }

  async function claimTask(form) {
    const res = await fetch(form.getAttribute('action'), { method: 'POST', body: new FormData(form), credentials: 'include' });
    log('Claimed task', res.status);
    return res.ok;
  }

  function initPanel() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-danger btn-sm mks-launcher';
    button.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;box-shadow:0 2px 6px rgba(0,0,0,.3);';
    button.innerHTML = '🚒 VRU <span class="badge" style="display:none"></span>';
    const badge = button.querySelector('.badge');

    injectDashboardStyles();
    const panel = document.createElement('div');
    panel.className = 'panel panel-default mks-dash';
    panel.innerHTML = `
      <div class="panel-heading mks-head">
        <b>🚒 Meldkamer-dashboard</b>
        <span class="mks-balance text-muted"></span>
        <span>
          <a href="#" class="mks-refresh" title="Vernieuwen">↻</a>
          <a href="#" class="mks-close" title="Sluiten" style="margin-left:10px">✕</a>
        </span>
      </div>
      <div class="mks-main"><div class="mks-nav"></div><div class="mks-content"><em>Laden…</em></div></div>`;
    const nav = panel.querySelector('.mks-nav');
    const content = panel.querySelector('.mks-content');
    const personnelLoader = personnelSections(() => refresh()); // former 👷 panel, now part of this one

    panel.style.display = 'none';
    document.body.append(panel, button);

    const open = () => panel.style.display !== 'none';
    const setOpen = (on) => {
      panel.style.display = on ? 'flex' : 'none';
      if (on) showTab(activeTab);
    };
    button.addEventListener('click', () => setOpen(!open()));
    panel.querySelector('.mks-close').addEventListener('click', (e) => {
      e.preventDefault();
      setOpen(false);
    });
    panel.querySelector('.mks-refresh').addEventListener('click', (e) => {
      e.preventDefault();
      refresh();
    });

    // Badge: claimable tasks + stations without recruitment
    async function updateBadge() {
      try {
        const [tasks, buildings] = await Promise.all([loadTasks(), fetchJson('/api/buildings')]);
        const claimable = tasks.filter((t) => t.claimable).length;
        const notHiring = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && !b.hiring_phase).length;
        const total = claimable + notHiring;
        badge.textContent = total;
        badge.style.display = total ? 'inline-block' : 'none';
        button.title = `${claimable} taak/taken te claimen, ${notHiring} post(en) zonder werving`;
      } catch (e) {
        console.error('[MKS→HA] Badge update failed', e);
      }
    }
    updateBadge();
    setInterval(updateBadge, 5 * 60e3);

    /* ---- Tabs: one tab per theme, built lazily, badges summed from their cards ---- */
    const TABS = [
      { id: 'home', icon: '🏠', title: 'Overzicht', build: buildHome },
      { id: 'advice', icon: '🧭', title: 'Advies', build: buildAdvice },
      { id: 'staff', icon: '👥', title: 'Personeel', build: buildStaff },
      { id: 'missions', icon: '🚨', title: 'Meldingen', build: buildMissions },
      { id: 'progress', icon: '🗺️', title: 'Voortgang', build: buildProgress },
      { id: 'settings', icon: '⚙️', title: 'Instellingen', build: buildSettings },
    ];
    let activeTab = GM_getValue('dash_tab', 'home');
    if (!TABS.some((x) => x.id === activeTab)) activeTab = 'home';
    let ctx = null; // shared data of this refresh
    let loading = null;
    const built = new Map(); // tab id -> Promise<Element>
    const counts = {}; // tab id -> { card title -> {act,opt} }

    TABS.forEach((tab) => {
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'mks-tab';
      a.dataset.tab = tab.id;
      a.innerHTML = `<span>${tab.icon} ${tab.title}</span><span class="mks-badge act" style="display:none"></span>`;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        showTab(tab.id);
      });
      nav.append(a);
    });

    function refreshNav() {
      TABS.forEach((tab) => {
        const a = nav.querySelector(`[data-tab="${tab.id}"]`);
        a.classList.toggle('active', tab.id === activeTab);
        const sum = Object.values(counts[tab.id] || {}).reduce((n, c) => n + (c.act || 0), 0);
        const b = a.querySelector('.mks-badge');
        b.textContent = sum;
        b.style.display = sum ? 'inline-block' : 'none';
      });
      panel.querySelectorAll('[data-mks-live]').forEach((node) => {
        const [tabId, field] = node.dataset.mksLive.split(':');
        const sum = Object.values(counts[tabId] || {}).reduce((n, c) => n + (c[field] || 0), 0);
        node.textContent = `${node.dataset.mksIcon || ''} ${sum}`;
      });
    }

    async function loadContext() {
      if (ctx) return ctx;
      loading ||= (async () => {
        const [buildings, vehicles, credits, tasks] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles'), fetchJson('/api/credits'), loadTasks()]);
        // Level price is read from the game: it can rise with the number of buildings you own. Any building from level 2 shows the flat price
        const probe = buildings.find((b) => (b.level || 0) >= 2 && b.building_type !== BUILDING.DISPATCH);
        if (probe) liveLevelPrice = parseNextLevelPrice(await fetch(`/buildings/${probe.id}/expand`, { credentials: 'include' }).then((r) => r.text()).catch(() => '')) || liveLevelPrice;
        await loadAcademies(buildings).catch(() => null); // free classrooms, running courses, learned course lists
        await loadPoliceEducation(buildings, vehicles).catch(() => null); // who is trained / in training at police and ambulance buildings
        const fireStations = buildings.filter((b) => b.building_type === BUILDING.FIRE).sort((a, b) => a.caption.trim().localeCompare(b.caption.trim()));
        ctx = { buildings, vehicles, tasks, fireStations, balance: credits.credits_user_current };
        panel.querySelector('.mks-balance').textContent = `Saldo ${formatCredits(ctx.balance)}`;
        return ctx;
      })().finally(() => {
        loading = null;
      });
      return loading;
    }

    function tabContent(id) {
      if (!built.has(id)) {
        counts[id] = {};
        const tab = TABS.find((x) => x.id === id);
        built.set(
          id,
          loadContext()
            .then((c) => tab.build(c))
            .catch((e) => {
              console.error('[MKS→HA] Tab failed', id, e);
              built.delete(id);
              return el(`<div class="alert alert-danger">Laden mislukt: ${escapeHtml(e.message)}</div>`);
            }),
        );
      }
      return built.get(id);
    }

    async function showTab(id) {
      activeTab = id;
      GM_setValue('dash_tab', id);
      refreshNav();
      content.replaceChildren(el('<em>Laden…</em>'));
      const node = await tabContent(id);
      if (activeTab !== id) return;
      content.replaceChildren(node);
      refreshNav();
      // Build the other tabs in the background so their badges show up
      TABS.filter((x) => x.id !== id).forEach((x) => tabContent(x.id));
    }

    function refresh() {
      ctx = null;
      built.clear();
      invalidatePersonnel();
      return showTab(activeTab);
    }
    const render = refresh; // used by the action buttons below

    /** Card with a title; `count(content)` -> { act, opt } feeds the tab badge. */
    function card(tabId, title, body, count, { open: isOpen = true } = {}) {
      return section(title, body, count, { open: isOpen, tab: tabId });
    }

    /* ---- 🏠 Overzicht ---- */
    async function buildHome(c) {
      const { buildings, vehicles, tasks, balance } = c;
      const wrap = el('');
      const claimable = tasks.filter((t) => t.claimable).length;
      const shortRows = staffingStatus(buildings, vehicles).filter((r) => r.short);
      const notHiring = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && !b.hiring_phase).length;
      const stuck = stuckGuide(buildings, vehicles, readWaiting()).filter((st) => !st.ok).length;
      const tiles = el('');
      tiles.className = 'mks-tiles';
      const live = (icon, tabId, field, label, tone, go) => {
        const t = kpiTile(icon, '…', label, tone, () => showTab(go));
        const v = t.querySelector('.v');
        v.dataset.mksLive = `${tabId}:${field}`;
        v.dataset.mksIcon = icon;
        return t;
      };
      tiles.append(
        kpiTile('💰', formatCredits(balance), 'saldo', '', () => showTab('advice')),
        live('🧭', 'advice', 'act', 'advies: kan nu', 'good', 'advice'),
        kpiTile('👥', shortRows.length, 'posten met personeelstekort', shortRows.length ? 'warn' : 'good', () => showTab('staff')),
        kpiTile('📣', notHiring, 'posten zonder werving', notHiring ? 'warn' : 'good', () => showTab('staff')),
        kpiTile('🎁', claimable, 'taken te claimen', claimable ? 'good' : '', null),
        kpiTile('🧯', stuck, 'oorzaken voor open meldingen', stuck ? 'warn' : 'good', () => showTab('missions')),
      );
      wrap.append(tiles);

      const actions = el('');
      actions.className = 'mks-actions';
      const act = (label, fn, cls = 'btn-default') => {
        const b = document.createElement('a');
        b.href = '#';
        b.className = `btn btn-sm ${cls}`;
        b.textContent = label;
        b.addEventListener('click', async (e) => {
          e.preventDefault();
          await fn();
        });
        actions.append(b);
      };
      act('▶ Autopiloot nu draaien', async () => {
        activityNote('Autopiloot', 'handmatig gestart…');
        await runSmartDispatch();
      }, 'btn-success');
      if (claimable) {
        act(`🎁 ${claimable} taak/taken claimen`, async () => {
          for (const a of [...wrap.querySelectorAll('a.btn')].filter((x) => x.textContent.trim() === 'Claim')) a.click();
        });
      }
      if (notHiring) {
        act(`👥 Werving overal starten (${notHiring})`, async () => {
          const staff = await tabContent('staff');
          const b = [...staff.querySelectorAll('a.btn')].find((x) => /^Alle \d+ posten/.test(x.textContent.trim()));
          if (b) b.click();
        });
      }
      act('↻ Vernieuwen', refresh);
      wrap.append(actions);

      wrap.append(
        card('home', '🤖 Autopiloot', renderAutopilotCard()),
        card('home', '📋 Taken', renderTasks(tasks), (cc) => ({ act: buttons(cc, (t) => t === 'Claim').length })),
      );
      return wrap;
    }

    /* ---- 🧭 Groeiplan: één lijst voor brandweer, politie en ambulance ---- */
    async function buildAdvice(c) {
      const { buildings, vehicles, fireStations, balance } = c;
      const wrap = el('');
      const body = el('');

      // Staffing is handled once, in the Personeel tab; here only one line for all posts
      const short = staffingStatus(buildings, vehicles);
      const staffNote = el(`<div style="margin-bottom:8px">${short.length ? `⚠️ <b>${short.length}</b> post(en) met personeelstekort` : '✅ Alle posten hebben genoeg personeel.'}</div>`);
      if (short.length) {
        const go = document.createElement('a');
        go.href = '#';
        go.className = 'btn btn-xs btn-warning';
        go.textContent = 'Naar Personeel →';
        go.addEventListener('click', (e) => {
          e.preventDefault();
          showTab('staff');
        });
        staffNote.append(go);
      }
      const hospitalInfo = {};
      await Promise.all(buildings.filter((b) => b.building_type === BUILDING.HOSPITAL).map(async (b) => {
        const text = (path) => fetch(path, { credentials: 'include' }).then((r) => r.text()).catch(() => '');
        const [expand, page] = await Promise.all([text(`/buildings/${b.id}/expand`), text(`/buildings/${b.id}`)]);
        hospitalInfo[b.id] = { options: parseLevelOptions(expand), load: parseHospitalLoad(page) };
      }));
      // Posts where people are already trained for a missing kind (VEB, HOvD…) get the new vehicle first
      const trainedFor = shortageTrained(await analysePersonnel().catch(() => null), vehicles);
      setOvdpWaiting(readMissionList('#mission_list'));
      const planNode = await renderPlan(balance, [...hospitalLevelSteps(buildings, hospitalInfo), ...expansionSteps(expansionStatus(fireStations, buildings), buildings, vehicles, balance, readWaiting()), ...shortageSteps(readMissionList('#mission_list'), vehicles, buildings, undefined, shortageStats(), trainedFor)]);
      const costNode = renderCostOverview();
      costNode.prepend(renameAllButton());
      costNode.prepend(assignCrewButton());
      body.append(
        staffNote,
        snapshotButton(c, planNode),
        logButton(),
        crewAllCard(),
        card('advice', '🧭 Groeiplan: één budget, meeste afgeronde meldingen per credit eerst', planNode, (cc) => ({
          act: cc.querySelectorAll('[data-mks-step="now"]').length,
          opt: cc.querySelectorAll('[data-mks-step="later"]').length,
        })),
        card('advice', '🎁 Evenementtaken (Kerstmis, Dagelijkse…)', await eventTasksNode(), (cc) => ({ act: cc.querySelectorAll('[data-mks-task]').length, opt: 0 })),
        card('advice', '⚠️ Voertuigen zonder juiste opleiding', untrainedVehiclesNode(), (cc) => ({ act: cc.querySelectorAll('[data-mks-untrained]').length, opt: 0 })),
        card('advice', '📊 Wat echt vaak nodig is (en wat je ervan hebt)', await renderDemandOverview(), null),
        card('advice', '🎓 Personeel dat opgeleid moet worden', await renderTraining(), (cc) => ({
          act: cc.querySelectorAll('[data-mks-training="act"]').length,
          opt: cc.querySelectorAll('[data-mks-training="opt"]').length,
        })),
        card(
          'advice',
          '🧑‍🚒🚓🚑 Specialisten & opleidingen per voertuig',
          merged([
            ['🧑‍🚒', await specialistsNode()],
            ['🚓', renderUnitSpecialists('police', buildings, vehicles)],
            ['🚑', renderUnitSpecialists('ambulance', buildings, vehicles)],
          ]),
          (cc) => ({
            act: cc.querySelectorAll('[data-mks-specialist="act"]').length,
            opt: cc.querySelectorAll('[data-mks-specialist="opt"]').length,
          }),
        ),
        card('advice', '💶 Kosten per eenheid', costNode, null, { open: false }),
      );
      wrap.append(body);
      return wrap;
    }

    /** One button to rename all police / ambulance vehicles to the real call signs (kept from the old expansion card). */
    function renameAllButton() {
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-warning';
      a.style.marginBottom = '8px';
      a.textContent = '🔁 Alle politie- en ambulancevoertuigen nu hernoemen';
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        a.textContent = 'Bezig…';
        const n = await forceRenameExpansion().catch(() => -1);
        a.textContent = n < 0 ? 'Mislukt, probeer opnieuw' : `${n} hernoemd`;
      });
      return a;
    }

    /** One button: bind free station staff to every basic police/ambulance car that has no crew (such a car cannot be sent out). */
    function assignCrewButton() {
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-success';
      a.style.cssText = 'margin:0 6px 8px 0';
      a.textContent = '👮 Personeel koppelen aan onbemande politie-/ambulanceauto\'s';
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        a.textContent = 'Bezig…';
        const r = await assignCrewToCars((i, n) => (a.textContent = `Bezig… ${i}/${n}`)).catch(() => null);
        a.textContent = !r ? 'Mislukt, probeer opnieuw' : `${r.people} medewerkers gekoppeld aan ${r.cars} auto's${r.short.length ? ` · nog te weinig vrij personeel voor ${r.short.length} (${r.short.slice(0, 3).join(', ')}${r.short.length > 3 ? '…' : ''}): werf meer` : ''}`;
      });
      return a;
    }

    async function specialistsNode() {
      const node = merged([['Ontdekt & thuiskazerne', await renderSpecialists()]]);
      return node;
    }

    /* ---- 👥 Personeel ---- */
    async function buildStaff(c) {
      const { buildings, vehicles } = c;
      const wrap = el('');
      const personnelParts = await personnelLoader().catch((e) => {
        console.error('[MKS→HA] Personnel parts failed', e);
        return [];
      });
      wrap.append(
        card('staff', '👥 Tekorten & werving (brandweer, politie, ambulance)', renderHiring(buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type)), staffingStatus(buildings, vehicles)), (cc) => ({
          act: buttons(cc, (t) => /^\d+ dagen werven$/.test(t)).length,
        })),
        card('staff', '🔀 Herverdelen & personeel', merged([['Voertuigen & personeel herverdelen', await renderRedistribution()], ['🚔🚑 Politie & ambulance: personeel en voertuigen herverdelen', await renderPaBalance()], ['👷 Vast personeel op alle voertuigen (brandweer, politie, ambulance)', crewAllCard()], ...personnelParts]), (cc) => ({
          act: buttons(cc, (t) => /^(Hernoem|Verplaats|Koppel)/.test(t)).length,
        })),
      );
      return wrap;
    }

    /* ---- 🚨 Meldingen ---- */
    async function buildMissions(c) {
      const { buildings, vehicles } = c;
      const wrap = el('');
      wrap.append(
        card('missions', '🎯 Prioriteiten, teamhulp & vergeten voertuigen', await renderPriorities(), (cc) => ({
          act: buttons(cc, (t) => t === 'Open' || t === 'Voertuig').length,
        })),
        card('missions', '🔁 Vastgelopen meldingen: voertuigen terugsturen', await renderSmartDispatch(buildings, vehicles), (cc) => ({ act: cc.querySelectorAll('[data-mks-recall]').length })),
        card('missions', '🧯 Meldingen blijven open? Stap voor stap', renderStuckGuide(buildings, vehicles), () => ({ act: stuckGuide(buildings, vehicles, readWaiting()).filter((st) => !st.ok).length }), { open: false }),
        card('missions', '📚 Inzetgeheugen per melding', await renderMissionMemory(), null, { open: false }),
      );
      return wrap;
    }

    /* ---- 🗺️ Voortgang ---- */
    async function buildProgress(c) {
      const { buildings, vehicles, fireStations, balance } = c;
      const wrap = el('');
      wrap.append(
        card('progress', '🗺️ VRU-voortgang', renderProgress(fireStations, buildings, vehicles), (cc) => ({ opt: cc.querySelectorAll('[data-mks-incomplete]').length })),
        card('progress', '🔎 Voertuig zoeken: waar hoort hij thuis?', renderVehicleFinder(fireStations, vehicles), null, { open: false }),
        card('progress', '📈 Rapport', await renderReport(balance, fireStations.length), null, { open: false }),
      );
      return wrap;
    }

    /* ---- ⚙️ Instellingen ---- */
    async function buildSettings() {
      return renderSettingsGrouped();
    }

    const buttons = (cc, test) => [...cc.querySelectorAll('a.btn:not(.mks-manual-go)')].filter((a) => test(a.textContent.trim()));

    /**
     * Collapsible card. `count(content)` returns { act, opt }: act = things to do now (red badge), opt = possible next
     * steps (grey badge); recounted whenever the content changes. `tab` feeds the tab badge in the navigation.
     */
    function section(title, contentNode, count, { open: isOpen = true, tab = null } = {}) {
      const details = document.createElement('details');
      details.className = 'mks-card';
      if (isOpen) details.open = true;
      details.innerHTML = `<summary>${title}
        <span class="mks-badge act mks-act" style="display:none" title="Acties: nu te doen"></span>
        <span class="mks-badge mks-opt" style="display:none" title="Opties: mogelijke volgende stappen"></span></summary><div class="mks-card-body"></div>`;
      const inner = details.querySelector('.mks-card-body');
      if (contentNode) inner.append(contentNode);
      if (count && contentNode) {
        const act = details.querySelector('.mks-act');
        const opt = details.querySelector('.mks-opt');
        const show = (b, n) => {
          b.textContent = n;
          b.style.display = n > 0 ? 'inline-block' : 'none';
        };
        let scheduled = false;
        const update = () => {
          scheduled = false;
          try {
            const r = count(contentNode) || {};
            show(act, r.act || 0);
            show(opt, r.opt || 0);
            if (tab) {
              (counts[tab] ||= {})[title] = { act: r.act || 0, opt: r.opt || 0 };
              refreshNav();
            }
          } catch (e) {
            console.error('[MKS→HA] Section count failed', title, e);
          }
        };
        update();
        new MutationObserver(() => {
          if (scheduled) return;
          scheduled = true;
          requestAnimationFrame(update);
        }).observe(contentNode, { childList: true, subtree: true, characterData: true });
      }
      return details;
    }

    /** Several parts in one section, each with a small heading. */
    function merged(parts) {
      const wrap = document.createElement('div');
      parts.forEach(([title, content]) => {
        const head = document.createElement('div');
        head.style.cssText = 'font-weight:bold;margin:8px 0 4px;border-bottom:1px solid #ccc';
        head.textContent = title;
        wrap.append(head, content);
      });
      return wrap;
    }

    function el(html) {
      const div = document.createElement('div');
      div.innerHTML = html;
      return div;
    }

    function actionButton(label, onClick, cls = 'btn-success') {
      const a = document.createElement('a');
      a.href = '#';
      a.className = `btn btn-xs ${cls}`;
      a.textContent = label;
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        if (a.dataset.busy) return;
        a.dataset.busy = '1';
        a.textContent = '…';
        try {
          const ok = await onClick();
          a.textContent = ok === false ? 'Mislukt' : '✓';
          a.className = `btn btn-xs ${ok === false ? 'btn-danger' : 'btn-default'}`;
        } catch (err) {
          console.error(err);
          a.textContent = 'Mislukt';
          a.className = 'btn btn-xs btn-danger';
        }
      });
      return a;
    }

    /* ---- Tasks ---- */
    function renderTasks(tasks) {
      const open = tasks
        .filter((t) => t.claimable || t.done < t.total)
        .sort((a, b) => Number(b.claimable) - Number(a.claimable) || b.done / b.total - a.done / a.total);
      const wrap = el('');
      const claimable = open.filter((t) => t.claimable);
      if (claimable.length > 1) {
        const all = actionButton(`Alles claimen (${claimable.length})`, async () => {
          for (const t of claimable) await claimTask(t.form);
          setTimeout(render, 500);
        });
        all.style.marginBottom = '6px';
        wrap.append(all);
      }
      if (!open.length) wrap.append(el('<em>Geen openstaande taken.</em>'));
      open.slice(0, 15).forEach((t) => {
        const pct = Math.min(100, Math.round((t.done / t.total) * 100));
        const row = el(`
          <div style="display:flex;justify-content:space-between;gap:6px">
            <span>${t.category ? `<small class="text-muted">[${escapeHtml(t.category)}]</small> ` : ''}${escapeHtml(t.title)}</span>
            <span style="white-space:nowrap"><b>${formatCredits(t.done)}/${formatCredits(t.total)}</b></span>
          </div>
          <div class="progress" style="height:6px;margin:2px 0 1px"><div class="progress-bar ${t.claimable ? 'progress-bar-success' : ''}" style="width:${pct}%"></div></div>
          <small class="text-muted">${escapeHtml(t.reward)}</small>`);
        row.style.marginBottom = '6px';
        // Event counter check: how many of this event's missions the script saw finishing vs. what the game counted
        if (/evenementopdrachten/.test(t.title) && t.endsAt) {
          const mine = extrasRead('completed_v1', []).filter((e) => e.ev && Math.abs(e.ev - t.endsAt) < 36e5);
          if (mine.length) {
            const since = new Date(Math.min(...mine.map((e) => e.ts))).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
            row.append(el(`<small class="text-muted">🔎 Script zag ${mine.length} van deze evenementmeldingen verdwijnen sinds ${since} (afgerond of verlopen); het spel telt ${formatCredits(t.done)}.</small>`));
          }
        }
        if (t.claimable) {
          const btn = actionButton('Claim', async () => {
            const ok = await claimTask(t.form);
            setTimeout(updateBadge, 500);
            return ok;
          });
          btn.style.marginLeft = '6px';
          row.querySelector('small').after(btn);
        }
        wrap.append(row);
      });
      if (open.length > 15) wrap.append(el(`<small class="text-muted">+ ${open.length - 15} meer op de takenpagina</small>`));
      return wrap;
    }

    /* ---- Smart dispatch: recall vehicles that sit on a stuck mission ---- */
    async function renderSmartDispatch(buildings, vehicles) {
      const wrap = el('');
      let suggestions = [];
      try {
        const [types, credits] = await Promise.all([loadMissionTypes(), loadMissionCredits()]);
        suggestions = planRecalls({
          missions: readMissionList('#mission_list'),
          vehicles,
          enabledBuildings: new Set(buildings.filter((b) => b.enabled !== false).map((b) => b.id)),
          types,
          credits,
          patientMissions: new Set(
            [...mainDocument().querySelectorAll('.missionSideBarEntry')]
              .filter((e) => (e.querySelector('[id^=mission_patients_]')?.textContent || '').trim())
              .map((e) => e.getAttribute('mission_id')),
          ),
        });
      } catch (e) {
        return el(`<em>Kon de meldingen niet beoordelen: ${escapeHtml(e.message)}</em>`);
      }
      if (!suggestions.length)
        return el('<em>Geen meldingen die elkaar blokkeren. ✅ (Een voertuig wordt pas teruggestuurd als de melding waar het naartoe rijdt toch niet af kan.)</em>');
      wrap.append(el('<small class="text-muted">Deze voertuigen rijden naar of staan bij een melding die toch vastloopt op iets anders. Ambulances bij een patiënt en politie met arrestanten worden nooit teruggestuurd. Terugsturen kost die melding niets; een andere melding kan er dan wel mee af. Er gebeurt niets zonder jouw klik.</small>'));
      suggestions.forEach((s) => {
        const names = s.vehicles.map((v) => escapeHtml(v.caption)).join(', ');
        const row = el(`<div data-mks-recall style="margin:6px 0;padding:6px;border-left:4px solid #f0ad4e;background:rgba(255,255,255,0.04)">
          <b>${escapeHtml(s.target.caption)}</b> kan compleet als je ${s.vehicles.length === 1 ? 'dit voertuig' : 'deze voertuigen'} terugstuurt:<br>
          <small>${names} ${s.vehicles.map((v) => `${v.atScene ? 'staat bij' : 'rijdt naar'} <i>${escapeHtml(v.fromCaption)}</i> (mist daar nog ${v.fromStuckOn.map((k) => escapeHtml(DISPATCH_CATEGORIES[k]?.label || k)).join(', ')})`).join('; ')}</small></div>`);
        const send = actionButton('Stuur terug naar post', async () => {
          let ok = 0;
          for (const v of s.vehicles) if (await recallVehicle(v.fromId, v.id).catch(() => false)) ok += 1;
          setTimeout(render, 1500);
          return ok === s.vehicles.length;
        });
        send.style.cssText = 'margin:4px 4px 0 0';
        const open = el(`<a class="btn btn-xs btn-primary" href="/missions/${s.target.id}" target="_blank">Open ${escapeHtml(s.target.caption)}</a>`);
        row.append(send, open);
        wrap.append(row);
      });
      return wrap;
    }

    /* ---- Stuck missions guide ---- */
    function readWaiting() {
      const w = { patients: 0, noodhulp: 0, missing: {} };
      document.querySelectorAll('.missionSideBarEntry').forEach((e) => {
        if (/benodigen: ambulance/i.test(e.querySelector('[id^=mission_patients_]')?.textContent || '')) w.patients += 1;
        const text = (e.querySelector('[id^=mission_missing_]')?.textContent || '').replace(/^\s*Missende voertuigen:\s*/i, '');
        if (/Noodhulpeenhe/i.test(text)) w.noodhulp += 1;
        text.split(',').forEach((part) => {
          const m = part.trim().match(/^(\d+)\s+(.+)$/);
          if (m && !/Noodhulpeenhe/i.test(m[2])) w.missing[m[2].trim()] = (w.missing[m[2].trim()] || 0) + Number(m[1]);
        });
      });
      return w;
    }

    function renderStuckGuide(buildings, vehicles) {
      const wrap = el('');
      const steps = stuckGuide(buildings, vehicles, readWaiting());
      wrap.append(el('<small class="text-muted">Loop de stappen van boven naar beneden af: de eerste rode stap is meestal de oorzaak.</small>'));
      steps.forEach((st, i) => {
        const row = el(`<div style="margin:6px 0;padding:6px;border-left:4px solid ${st.ok ? '#5cb85c' : '#d9534f'};background:rgba(255,255,255,0.04)">
          <b>Stap ${i + 1}: ${st.ok ? '✅' : '❌'} ${escapeHtml(st.title)}</b><br><small>${escapeHtml(st.detail)}</small></div>`);
        (st.fixes || []).slice(0, 4).forEach((f) => {
          const isToggle = /\/active$/.test(f.url);
          const b = isToggle
            ? actionButton(f.label, async () => (await fetch(f.url, { credentials: 'include' })).ok)
            : el(`<a class="btn btn-xs btn-default" target="_blank" href="${f.url}">${escapeHtml(f.label)}</a>`);
          b.style.cssText = 'margin:4px 4px 0 0';
          row.append(b);
        });
        wrap.append(row);
      });
      return wrap;
    }

    /* ---- Hiring: fire, police and ambulance posts in one list ---- */
    function renderHiring(posts, shortRows = []) {
      const wrap = el('');
      const shortOf = new Map(shortRows.map((r) => [r.b.id, r]));
      const days = CONFIG.vru.autoHireDays || 3;
      const KINDS = [
        ['🚒 Brandweer', [BUILDING.FIRE, BUILDING.FIRE_SMALL]],
        ['🚓 Politie', [BUILDING.POLICE_STATION, BUILDING.POLICE_SMALL, BUILDING.POLICE_HQ]],
        ['🚑 Ambulance', [BUILDING.AMBULANCE_STATION, BUILDING.AMBULANCE_POST]],
      ];
      const sorted = [...posts].sort((a, b) => a.caption.trim().localeCompare(b.caption.trim()));
      const notHiring = sorted.filter((b) => !b.hiring_phase);
      const hiring = sorted.filter((b) => b.hiring_phase);
      const hireAll = (list) => async () => {
        for (const b of list) await startHiring(b.id, days);
        setTimeout(render, 500);
      };
      if (notHiring.length) {
        const all = actionButton(`Alle ${notHiring.length} posten (brandweer, politie, ambulance) ${days} dagen laten werven`, hireAll(notHiring));
        all.style.marginBottom = '6px';
        wrap.append(all);
      }
      KINDS.forEach(([label, types]) => {
        const mine = notHiring.filter((b) => types.includes(b.building_type));
        const busy = hiring.filter((b) => types.includes(b.building_type));
        const total = sorted.filter((b) => types.includes(b.building_type)).length;
        if (!total) return;
        wrap.append(el(`<div style="margin-top:6px"><b>${label}</b> <small class="text-muted">${total} posten · ${busy.length} werven al</small></div>`));
        if (mine.length > 1) {
          const kindAll = actionButton(`Alle ${mine.length} ${days} dagen werven`, hireAll(mine));
          kindAll.style.margin = '2px 0 4px';
          wrap.append(kindAll);
        }
        // Posts with a shortage first: 🔴 fewer people than vehicles, 🟠 under 2 per vehicle (police/ambulance)
        [...mine].sort((a, b) => Number(shortOf.has(b.id)) - Number(shortOf.has(a.id))).forEach((b) => {
          const r = shortOf.get(b.id);
          const row = el(`<span>${r ? (r.short ? '🔴 ' : '🟠 ') : ''}${escapeHtml(b.caption.trim())} <small class="text-muted">(${b.personal_count} personeel${r ? ` · ${r.cars} voertuigen` : ''})</small></span>`);
          row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px';
          const btns = el('');
          btns.style.whiteSpace = 'nowrap';
          btns.append(actionButton(`${days} dagen werven`, async () => startHiring(b.id, days)));
          if (r) btns.append(el(`<a class="btn btn-xs btn-default" style="margin-left:4px" target="_blank" href="/buildings/${b.id}/hire" title="Direct aannemen kost Coins, jij beslist">Direct (Coins)</a>`));
          row.append(btns);
          wrap.append(row);
        });
        busy.filter((b) => shortOf.has(b.id)).forEach((b) => wrap.append(el(`<div>🔴 ${escapeHtml(b.caption.trim())} <small class="text-muted">werft al (${b.hiring_phase}d) · nog te weinig personeel</small></div>`)));
        if (busy.length)
          wrap.append(el(`<small class="text-muted">Werft al: ${busy.map((b) => `${escapeHtml(b.caption.trim().replace(`${CONFIG.vru.prefix} `, ''))} (${b.hiring_phase}d)`).join(', ')}</small>`));
      });
      if (!sorted.length) wrap.append(el('<em>Geen posten gevonden.</em>'));
      return wrap;
    }

    /* ---- Progress ---- */
    function renderProgress(stations, buildings, vehicles) {
      const wrap = el('');
      const total = Object.keys(VRU_STATIONS).length;
      const statuses = stations.map((b) => ({ b, s: stationStatus(b, vehicles) })).filter((x) => x.s.code);
      const builtCodes = new Set(statuses.map((x) => x.s.code));
      const unbuilt = rankUnbuiltStations(buildings, vehicles);
      const refVehicles = Object.values(VRU_STATIONS).reduce((n, [, v]) => n + v.length, 0);
      const vruVehicles = statuses.reduce((n, x) => n + (x.s.ref.length - x.s.missing.length), 0);
      const finishBuilt = statuses.reduce((n, x) => n + x.s.cost, 0);
      const existingStations = countFireStations(buildings);
      const finishUnbuilt = unbuilt.reduce((n, s, i) => {
        const vehiclesCost = VRU_STATIONS[s.code][1]
          .slice(1)
          .reduce((c, [, t]) => c + (VEHICLE_PRICES[t] || DEFAULT_VEHICLE_PRICE), 0);
        const levels = VRU_STATIONS[s.code][1].length - 1;
        let levelCost = 0;
        for (let l = 0; l < levels; l++) levelCost += levelStepPrice(l);
        const extCost = missingExtensions({ extensions: [] }, VRU_STATIONS[s.code][1].slice(1).map(([, tp]) => tp)).reduce((c, e) => c + e.price, 0);
        return n + stationBuildPrice(existingStations + i) + vehiclesCost + levelCost + extCost; // every station raises the next price
      }, 0);

      wrap.append(
        el(`<div><b>${builtCodes.size}/${total}</b> posten · <b>${vruVehicles}/${refVehicles}</b> VRU-voertuigen</div>
            <div class="progress" style="height:8px;margin:3px 0"><div class="progress-bar progress-bar-danger" style="width:${Math.round(
              (builtCodes.size / total) * 100
            )}%"></div></div>
            <small class="text-muted">Afmaken ≈ ${formatCredits(finishBuilt)} (bestaande posten) + ${formatCredits(finishUnbuilt)} (nieuwe posten)</small>`)
      );

      const list = el('');
      list.style.marginTop = '6px';
      // Only what is still open: completed posts/vehicles are recorded once and counted, not listed
      const extras = vruExtrasStatus(stations, vehicles);
      const doneKeys = [
        ...statuses.filter((x) => !x.s.missing.length).map((x) => `post@${x.s.code}`),
        ...extras.filter((i) => !i.missing).map((i) => i.key),
      ];
      const achieved = recordAchievements(doneKeys);
      const openStations = statuses.filter((x) => x.s.missing.length).sort((a, b) => a.s.code.localeCompare(b.s.code));
      const openExtras = extras.filter((i) => i.missing && !i.unbuilt);
      const waitingOnPosts = extras.filter((i) => i.missing && i.unbuilt).length; // these follow once the post is built
      openStations.forEach(({ s }) =>
        list.append(
          el(
            `<div style="margin-bottom:2px" data-mks-incomplete="1">🟡 09-${s.code} ${escapeHtml(VRU_STATIONS[s.code][0])} <small class="text-muted">${
              s.ref.length - s.missing.length
            }/${s.ref.length} · mist ${s.missing.map(([n, t]) => `${n} ${labelOf(t)}`).join(', ')}${
              s.exts.length ? ` · 🧩 eerst uitbreiding ${s.exts.map((e) => `${e.name} (${formatCredits(e.price)})`).join(' + ')}` : ''
            }</small></div>`
          )
        )
      );
      if (openExtras.length) {
        list.append(el('<div style="margin-top:6px"><b>Nog te halen: specials, aanhangers en regionaal</b></div>'));
        // Group per vehicle kind: "DB-RI: 09-06, 09-37 (post nog niet gebouwd: 09-58)"
        const byKind = new Map();
        openExtras.forEach((i) => (byKind.get(i.x.id) || byKind.set(i.x.id, []).get(i.x.id)).push(i));
        byKind.forEach((items) => {
          const x = items[0].x;
          const where = items.map((i) => `${i.where}${i.missing > 1 ? ` (${i.missing}×)` : ''}${i.ext ? ` 🧩 eerst ${i.ext.name} (${formatCredits(i.ext.price)})` : ''}`).join(', ');
          list.append(
            el(
              `<div style="margin-bottom:2px" data-mks-incomplete="1">🟡 <b>${escapeHtml(x.label)}</b> <small class="text-muted">${escapeHtml(x.real)}</small><br><small>${where}</small></div>`
            )
          );
        });
      }
      const doneCount = Object.keys(achieved).length;
      if (waitingOnPosts) list.append(el(`<div style="margin-top:4px"><small class="text-muted">+ ${waitingOnPosts} voertuigen bij posten die nog niet gebouwd zijn.</small></div>`));
      if (!openStations.length && !openExtras.length && !unbuilt.length) {
        list.append(el(`<div><b>VRU compleet</b> <small class="text-muted">(${doneCount} onderdelen behaald)</small></div>`));
      } else if (doneCount) {
        list.append(el(`<div style="margin-top:4px"><small class="text-muted">${doneCount} onderdelen behaald en weggeschreven.</small></div>`));
      }
      const noGame = el(
        `<details style="margin-top:4px"><summary><small class="text-muted">Echt in de VRU, geen spelvoertuig (${VRU_NO_GAME_EQUIVALENT.length})</small></summary>${VRU_NO_GAME_EQUIVALENT.map(
          (t) => `<div><small class="text-muted">${escapeHtml(t)}</small></div>`
        ).join('')}</details>`
      );
      list.append(noGame);
      if (unbuilt.length)
        list.append(
          el(
            `<div style="margin-top:4px"><small class="text-muted">Nog te bouwen (${unbuilt.length}): ${unbuilt
              .map((s) => `09-${s.code} ${escapeHtml(s.name)}`)
              .join(', ')}</small></div>`
          )
        );
      wrap.append(list);
      return wrap;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard building blocks: styles, switches, autopilot card, KPI tiles */
  /* ------------------------------------------------------------------ */

  const DASH_CSS = `
    .mks-dash{position:fixed;left:12px;bottom:52px;z-index:9999;width:min(1000px,calc(100vw - 24px));height:min(84vh,860px);display:none;flex-direction:column;
      box-shadow:0 6px 28px rgba(0,0,0,.45);font-size:13px;margin:0;overflow:hidden}
    .mks-dash .mks-head{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;flex:0 0 auto}
    .mks-dash .mks-main{display:flex;flex:1 1 auto;min-height:0}
    .mks-dash .mks-nav{flex:0 0 150px;display:flex;flex-direction:column;gap:2px;padding:8px 6px;border-right:1px solid rgba(128,128,128,.35);overflow:auto}
    .mks-dash .mks-tab{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:7px 9px;border-radius:6px;cursor:pointer;text-decoration:none;color:inherit;border:0;background:transparent;text-align:left;font-size:13px}
    .mks-dash .mks-tab:hover{background:rgba(128,128,128,.18)}
    .mks-dash .mks-tab.active{background:rgba(217,83,79,.9);color:#fff;font-weight:bold}
    .mks-dash .mks-content{flex:1 1 auto;overflow:auto;padding:10px 14px}
    .mks-dash .mks-badge{display:inline-block;min-width:18px;padding:1px 6px;border-radius:9px;font-size:11px;line-height:16px;text-align:center;background:rgba(128,128,128,.55);color:#fff}
    .mks-dash .mks-badge.act{background:#d9534f}
    .mks-dash .mks-card{margin:0 0 10px;border:1px solid rgba(128,128,128,.35);border-radius:8px;background:rgba(128,128,128,.07)}
    .mks-dash .mks-card>summary{cursor:pointer;font-weight:bold;padding:8px 12px;list-style:none;display:flex;align-items:center;gap:6px}
    .mks-dash .mks-card>summary::-webkit-details-marker{display:none}
    .mks-dash .mks-card>summary:before{content:'▸';display:inline-block;transition:transform .15s;opacity:.7}
    .mks-dash .mks-card[open]>summary:before{transform:rotate(90deg)}
    .mks-dash .mks-card>.mks-card-body{padding:2px 12px 10px}
    .mks-dash .mks-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin-bottom:10px}
    .mks-dash .mks-tile{border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:8px 10px;background:rgba(128,128,128,.07);cursor:pointer}
    .mks-dash .mks-tile:hover{background:rgba(128,128,128,.18)}
    .mks-dash .mks-tile .v{font-size:20px;font-weight:bold;line-height:1.2}
    .mks-dash .mks-tile .l{font-size:11px;opacity:.75}
    .mks-dash .mks-tile.warn .v{color:#d9534f}
    .mks-dash .mks-tile.good .v{color:#5cb85c}
    .mks-dash .mks-actions{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
    .mks-dash .mks-switches{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:6px 16px}
    .mks-dash .mks-sw{display:flex;align-items:flex-start;gap:8px;cursor:pointer;margin:0;font-weight:normal}
    .mks-dash .mks-sw input{position:absolute;opacity:0;pointer-events:none}
    .mks-dash .mks-sw .tr{flex:0 0 34px;height:19px;border-radius:10px;background:rgba(128,128,128,.55);position:relative;margin-top:1px;transition:background .15s}
    .mks-dash .mks-sw .tr:after{content:'';position:absolute;left:2px;top:2px;width:15px;height:15px;border-radius:50%;background:#fff;transition:left .15s}
    .mks-dash .mks-sw input:checked+.tr{background:#5cb85c}
    .mks-dash .mks-sw input:checked+.tr:after{left:17px}
    .mks-dash .mks-sw small{display:block;opacity:.7;line-height:1.25}
    .mks-dash .mks-ap-row{display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed rgba(128,128,128,.3)}
    .mks-dash .mks-ap-row:last-child{border-bottom:0}
    .mks-dash h5.mks-h{margin:12px 0 6px;font-weight:bold;opacity:.85}
    .mks-dash .mks-f-fire [data-mks-cat]:not([data-mks-cat=fire]),.mks-dash .mks-f-police [data-mks-cat]:not([data-mks-cat=police]),.mks-dash .mks-f-ambulance [data-mks-cat]:not([data-mks-cat=ambulance]){display:none!important}
    .mks-activity{overflow:hidden;text-overflow:ellipsis}
    /* Phones (e.g. Firefox on Android): full-screen dashboard, scrollable tab bar, wrapping rows, bigger touch targets */
    @media (max-width:760px){
      .mks-dash{left:0;right:0;top:0;bottom:0;width:100%;height:100vh;height:100dvh;border-radius:0;z-index:10000;font-size:14px}
      .mks-dash .mks-head{padding:10px 12px;gap:8px}
      .mks-dash .mks-balance{font-size:12px}
      .mks-dash .mks-head a{font-size:20px;padding:4px 8px}
      .mks-dash .mks-main{flex-direction:column}
      .mks-dash .mks-nav{flex:0 0 auto;flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:0;border-bottom:1px solid rgba(128,128,128,.35);padding:6px;gap:4px;-webkit-overflow-scrolling:touch}
      .mks-dash .mks-tab{flex:0 0 auto;white-space:nowrap;padding:10px 12px;font-size:14px}
      .mks-dash .mks-content{padding:8px 10px 60px}
      .mks-dash .mks-card>summary{padding:12px;font-size:14px}
      .mks-dash .mks-card>.mks-card-body{padding:2px 10px 12px}
      .mks-dash .mks-tiles{grid-template-columns:repeat(2,1fr)}
      .mks-dash .mks-tile .v{font-size:18px}
      .mks-dash .mks-switches{grid-template-columns:1fr;gap:12px}
      .mks-dash .mks-sw{gap:10px}
      .mks-dash .mks-sw .tr{flex-basis:42px;height:24px;border-radius:12px}
      .mks-dash .mks-sw .tr:after{width:20px;height:20px}
      .mks-dash .mks-sw input:checked+.tr:after{left:20px}
      .mks-dash .btn-xs,.mks-dash .btn-sm{padding:8px 12px;font-size:13px;line-height:1.3;min-height:36px;margin-top:2px}
      .mks-dash .mks-actions .btn{flex:1 1 45%}
      .mks-dash [style*="space-between"]{flex-wrap:wrap;gap:4px 8px!important}
      .mks-dash [style*="nowrap"]{white-space:normal!important}
      .mks-dash table{display:block;max-width:100%;overflow-x:auto}
      .mks-dash{word-break:break-word}
      .mks-dash .mks-ap-row{flex-direction:column;gap:0}
      .mks-dash .mks-ap-row span:last-child{text-align:left!important}
      .mks-launcher{padding:10px 14px!important;font-size:15px!important}
      .mks-activity{left:12px!important;right:12px;bottom:64px!important;max-width:none!important}
      .mks-activity>div{white-space:normal!important}
    }`;

  function injectDashboardStyles() {
    if (document.getElementById('mks-dash-css')) return;
    const style = document.createElement('style');
    style.id = 'mks-dash-css';
    style.textContent = DASH_CSS;
    document.head.append(style);
  }

  /** Short title + one-line hint per switch (the long SETTINGS label stays as tooltip) and the group it lives in. */
  const SETTING_GROUPS = [
    {
      title: '🤖 Autopiloot',
      keys: {
        autoAlarm: ['Meldingen zelf alarmeren', 'Beste opbrengst eerst, alleen als alles vrij is'],
        autoSmartDispatch: ['Vastgelopen meldingen oplossen', 'Voertuigen terughalen en opnieuw alarmeren'],
        skipUnstaffedPolice: ['Politie/ambu overslaan bij tekort', 'Pure politie- of ambulancemeldingen wachten tot je genoeg eenheden hebt'],
        autoAbandonImpossible: ['Onmogelijke meldingen loslaten', 'Voertuigen terug naar post als je een melding nooit kunt voltooien'],
        topFirst: ['Beste meldingen eerst helpen', 'De 3 hoogste meldingen krijgen ook schaarse voertuigen, zodat er bij drukte altijd iets vertrekt'],
        completeOnly: ['Alleen als alles vrij is', 'Anders de melding overslaan'],
        autoTrain: ['Opleidingen zelf starten', 'Start de eerste les uit de wachtrij voor voertuigen die al stilstaan, met vrij personeel van die post (gratis; het personeel is tijdens de les niet inzetbaar)'],
        autoCrew: ['Voertuigen zelf bemannen', 'Koppelt vrij personeel vast aan politie/ambulance-voertuigen zonder bemanning'],
        autoSanta: ['Kerstmannen verzamelen', 'Zoekt verstopte kerstmannen in je meldingen (medaille Kerstverzamelaar)'],
        autoAckRadio: ['Uitgebreide incidenten bevestigen', 'Radiobericht "Begrepen" zelf indrukken als een brand of incident groter wordt'],
        autoReleasePrisoners: ['Arrestant vrijlaten zonder cel', 'Zodat de politie weer vrij is'],
        autoFireNames: ['Specials automatisch een VRU-naam geven', 'Bijvoorbeeld DA-VL'],
      },
    },
    {
      title: '🏗️ Personeel & taken',
      keys: {
        autoHire: ['Werving automatisch verlengen', 'Brandweer, politie en ambulance bij een tekort'],
        autoClaimTasks: ['Taken automatisch claimen', 'Beloningen worden zelf opgehaald'],
      },
    },
    {
      title: '🚨 Alarmeren in het meldingsvenster',
      keys: {
        dispatchAssist: ['Alarmeerhulp', 'Vinkt de juiste voertuigen alvast aan; jij drukt op Alarmeren'],
        queueBusyVehicles: ['Dooralarmeren bij tekort', 'Zet een voertuig in de wachtrij dat elders nog bezig is'],
        autoReturnSurplus: ['Overbodige voertuigen terugsturen', 'Als er niets meer ontbreekt'],
        eventPriority: ['Evenementen bovenaan', 'In de prioriteiten en de werklijst'],
        worklist: ['Werklijst', '"Alarmeren → volgende uit mijn lijst"'],
      },
    },
    {
      title: '📊 Overzicht & waarschuwingen',
      keys: {
        activityBar: ['Statusbalk onderin', 'Wat het script nu doet en wanneer de volgende ronde komt'],
        coverageMap: ['Dekkingskaart', 'Vrije TS per post'],
        stuckWarnings: ['Waarschuwing vergeten voertuigen', 'Voertuigen die al uren ergens staan'],
      },
    },
    {
      title: '🏠 Home Assistant & techniek',
      keys: {
        sendCompleted: ['HA: melding afgerond', 'Stuurt een signaal naar je lamp'],
        sendMissing: ['HA: missende voertuigen', 'Stuurt een signaal als er voertuigen ontbreken'],
        debug: ['Debug-log', 'Toont elke stap in de console (F12)'],
      },
    },
  ];

  /** One iOS-style switch row bound to a setting. `titleOverride` for the compact quick switches. */
  function switchRow(key, titleOverride) {
    const def = SETTINGS.find((s) => s.key === key);
    if (!def) return document.createElement('span');
    const info = SETTING_GROUPS.map((g) => g.keys[key]).find(Boolean) || [def.label, ''];
    const label = document.createElement('label');
    label.className = 'mks-sw';
    label.title = def.label;
    label.innerHTML = `<input type="checkbox"${setting(key) ? ' checked' : ''}><span class="tr"></span>
      <span>${escapeHtml(titleOverride || info[0])}${def.needsReload ? ' <small style="display:inline">(na herladen)</small>' : ''}${info[1] ? `<small>${escapeHtml(info[1])}</small>` : ''}</span>`;
    label.querySelector('input').addEventListener('change', (e) => {
      GM_setValue(`opt_${key}`, e.target.checked);
      if (key === 'coverageMap') updateCoverageMap().catch(() => {});
      document.querySelectorAll(`.mks-dash input[data-mks-key="${key}"]`).forEach((i) => {
        i.checked = e.target.checked;
      });
    });
    label.querySelector('input').dataset.mksKey = key;
    return label;
  }

  /** Settings tab: switches in groups, plus Home Assistant and sync status. */
  function renderSettingsGrouped() {
    const wrap = document.createElement('div');
    const placed = new Set();
    SETTING_GROUPS.forEach((g) => {
      const keys = Object.keys(g.keys).filter((k) => SETTINGS.some((s) => s.key === k));
      keys.forEach((k) => placed.add(k));
      const head = document.createElement('h5');
      head.className = 'mks-h';
      head.textContent = g.title;
      const grid = document.createElement('div');
      grid.className = 'mks-switches';
      keys.forEach((k) => grid.append(switchRow(k)));
      wrap.append(head, grid);
    });
    const rest = SETTINGS.filter((s) => !placed.has(s.key));
    if (rest.length) {
      const head = document.createElement('h5');
      head.className = 'mks-h';
      head.textContent = 'Overig';
      const grid = document.createElement('div');
      grid.className = 'mks-switches';
      rest.forEach((s) => grid.append(switchRow(s.key)));
      wrap.append(head, grid);
    }
    const info = document.createElement('div');
    info.style.marginTop = '12px';
    info.innerHTML = `<small class="text-muted">Home Assistant: ${
      CONFIG.webhookId ? 'webhook ingesteld' : 'geen webhook (Tampermonkey-menu → Home Assistant instellen)'
    }<br>${escapeHtml(syncStatusText())}</small>`;
    wrap.append(info);
    return wrap;
  }

  /**
   * Live autopilot card: status, countdown to the next round, what it did last, and the switches that steer it.
   * Updates itself every second while it is on screen.
   */
  function renderAutopilotCard() {
    const wrap = document.createElement('div');
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin-bottom:6px';
    const status = document.createElement('div');
    const rows = document.createElement('div');
    const switches = document.createElement('div');
    switches.className = 'mks-switches';
    switches.style.marginTop = '8px';
    ['autoAlarm', 'autoSmartDispatch', 'skipUnstaffedPolice', 'autoAbandonImpossible', 'autoAckRadio', 'autoCrew', 'autoTrain', 'autoSanta', 'autoHire', 'autoClaimTasks'].forEach((k) => switches.append(switchRow(k)));
    head.append(status);
    wrap.append(head, rows, switches);

    const ago = (ts) => {
      const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
      return s < 90 ? `${s}s geleden` : `${Math.round(s / 60)} min geleden`;
    };
    const update = () => {
      const pilot = activityTasks.get('Autopiloot');
      const on = setting('autoAlarm') || setting('autoSmartDispatch');
      if (!pilot) {
        status.innerHTML = '<b>Autopiloot</b> <span class="mks-badge">nog niet gestart</span>';
        return;
      }
      const secs = Math.max(0, Math.round((pilot.nextAt - Date.now()) / 1000));
      const badge = !on
        ? '<span class="mks-badge">uit</span>'
        : pilot.running
          ? '<span class="mks-badge" style="background:#f0ad4e">⏳ bezig</span>'
          : pilot.error
            ? '<span class="mks-badge act">⚠️ fout</span>'
            : '<span class="mks-badge" style="background:#5cb85c">✅ actief</span>';
      status.innerHTML = `<b>Autopiloot</b> ${badge} <small class="text-muted">${
        pilot.running ? `draait al ${Math.max(0, Math.round((Date.now() - pilot.startedAt) / 1000))}s` : on ? `volgende ronde over ${secs}s` : 'alle autopiloot-schakelaars staan uit'
      }${pilot.lastAt ? ` · laatste ronde ${ago(pilot.lastAt)} (${formatSeconds(pilot.lastMs)})` : ''}</small>`;
      const notes = [...activityTasks.values()].filter((t) => t.note || t.error);
      const html = notes.length
        ? notes.map((t) => `<div class="mks-ap-row"><span>${t.error ? '⚠️' : '•'} <b>${escapeHtml(t.name)}</b></span><span style="text-align:right">${escapeHtml(t.error || t.note)}</span></div>`).join('')
        : '<small class="text-muted">Nog geen resultaten: de eerste ronde komt zo.</small>';
      if (rows.dataset.html !== html) {
        rows.dataset.html = html;
        rows.innerHTML = html;
      }
    };
    update();
    const timer = setInterval(() => {
      if (!wrap.isConnected) return clearInterval(timer);
      if (wrap.closest('.mks-dash')?.style.display === 'none') return;
      update();
    }, 1000);
    return wrap;
  }

  /** Clickable KPI tile. `tone`: '' | 'warn' | 'good'. */
  function kpiTile(icon, value, label, tone, onClick) {
    const t = document.createElement('div');
    t.className = `mks-tile${tone ? ` ${tone}` : ''}`;
    t.innerHTML = `<div class="v">${icon} ${escapeHtml(String(value))}</div><div class="l">${escapeHtml(label)}</div>`;
    if (onClick) t.addEventListener('click', onClick);
    return t;
  }
  /* ------------------------------------------------------------------ */
  /* Personnel panel: specialists, binding, transfers, training advice   */
  /* ------------------------------------------------------------------ */

  // Mission requirement key -> specialist vehicle (verified via the game's mission help pages)
  const SPECIALTIES = [
    { key: 'battalion_chief_vehicles', label: 'OvD-B', typeIds: [3] },
    { key: 'mobile_command_vehicles', label: 'HOvD', typeIds: [19] },
    { key: 'hazmat_vehicles', label: 'AGS', typeIds: [24] },
    { key: 'elw3', label: 'Commandowagen (CO)', typeIds: [31] },
    { key: 'gwmess', label: 'Verkenningseenheid (DB-VEB)', typeIds: [11] },
    { key: 'mobile_air_vehicles', label: 'Adembescherming (AB)', typeIds: [5] },
    { key: 'spokesman', label: 'Voorlichter (DA-VL)', typeIds: [56] },
  ];
  const MIN_STATION_PERSONNEL = 10; // the game keeps at least this many at the source station

  const cacheGet = (key, maxAgeMs) => {
    const c = storage.get(key);
    return c && Date.now() - c.ts < maxAgeMs ? c.data : null;
  };
  const cacheSet = (key, data) => storage.set(key, { ts: Date.now(), data });

  /** Vehicle type info from the game's own shop: education, unlock threshold, crew. Cached 24 h. */
  async function loadVehicleTypeInfo(fireStationId) {
    const cached = cacheGet('vehicle_types_v1', 24 * 3600e3);
    if (cached) return cached;
    const doc = await fetchDoc(`/buildings/${fireStationId}/vehicles/new`);
    doc.querySelectorAll('script, style').forEach((s) => s.remove());
    const info = {};
    doc.querySelectorAll(`a[href*="/vehicle/${fireStationId}/"][href*="/credits"]`).forEach((a) => {
      const typeId = Number(a.getAttribute('href').match(/vehicle\/\d+\/(\d+)\//)[1]);
      let el = a;
      while (el.parentElement && el.parentElement.querySelectorAll('a[href*="/credits"]').length === 1) el = el.parentElement;
      const text = el.textContent.replace(/\s+/g, ' ').trim();
      info[typeId] = {
        name: text.split(/ (?:\d+ in Bezit )?(?:Max\.|Min\.)/)[0].slice(0, 60),
        education: text.match(/speciale opleiding op een school\. \(([^)]+)\)/)?.[1] || null,
        minStations: Number(text.match(/Benodigd vanaf (\d+) brandweerposten/)?.[1] || 0),
        minCrew: Number(text.match(/Min\. (\d+) personen/)?.[1] || 0),
        maxCrew: Number(text.match(/Max\. (\d+) personen/)?.[1] || 0),
        price: Number((a.textContent.match(/[\d.]+/)?.[0] || '0').replace(/\./g, '')),
      };
    });
    cacheSet('vehicle_types_v1', info);
    return info;
  }

  /** Fire-only missions per specialist key: {key: [{stations, credits, name}]}. Cached 24 h. */
  async function loadSpecialistMissions() {
    const cached = cacheGet('specialist_missions_v1', 24 * 3600e3);
    if (cached) return cached;
    const types = await loadMissionCatalog();
    const result = {};
    types.forEach((t) => {
      const pre = t.prerequisites || {};
      const fireOnly =
        pre.fire_stations && !pre.main_building && Object.keys(pre).every((k) => ['main_building', 'fire_stations'].includes(k));
      if (!fireOnly || pre.fire_stations >= 100) return; // skip milestone missions
      SPECIALTIES.forEach((s) => {
        if (!t.requirements?.[s.key]) return;
        (result[s.key] = result[s.key] || []).push({ stations: pre.fire_stations, credits: t.average_credits || 0, name: t.name });
      });
    });
    cacheSet('specialist_missions_v1', result);
    return result;
  }

  /** All personnel of one station, plus long education name -> key mapping. */
  async function loadStationPersonnel(building, vehicles) {
    const doc = await fetchDoc(`/buildings/${building.id}/personals`);
    const own = vehicles.filter((v) => v.building_id === building.id);
    // Two vehicles with the same caption (e.g. an AL and a HW both named "AL"): the page only shows the caption, so the people
    // are shared out by each vehicle's own crew count; matching the first one would make the other look empty forever
    const allocated = new Map();
    const vehicleForCaption = (text) => {
      const same = own.filter((v) => (v.caption || '').trim() === text);
      if (same.length <= 1) return same[0];
      const pick = same.find((v) => (allocated.get(v.id) || 0) < (v.assigned_personnel_count || 0)) || same[0];
      allocated.set(pick.id, (allocated.get(pick.id) || 0) + 1);
      return pick;
    };
    const people = [...doc.querySelectorAll('table tbody tr')].map((row) => {
      // "Gebonden aan" is plain text (the vehicle caption), sometimes a link
      const boundCell = row.children[3];
      const boundHref = boundCell?.querySelector('a[href^="/vehicles/"]')?.getAttribute('href');
      const boundText = boundCell?.textContent.trim();
      const boundVehicleId = boundHref
        ? Number(boundHref.split('/')[2])
        : boundText
          ? vehicleForCaption(boundText)?.id ?? -1 // -1: bound, vehicle unknown
          : null;
      let keys = [];
      try {
        keys = JSON.parse(row.getAttribute('data-filterable-by') || '[]');
      } catch (e) {
        /* no keys */
      }
      return {
        id: row.querySelector('input.personal-delete-checkbox')?.value,
        name: row.children[1]?.textContent.trim(),
        education: row.children[2]?.textContent.trim(),
        keys,
        boundVehicleId,
        status: row.children[4]?.textContent.replace(/\s+/g, ' ').trim(),
        buildingId: building.id,
      };
    });
    return people;
  }

  /** Long education names ("Adviseur Gevaarlijke Stoffen") -> key ("gw_gefahrgut"), from the transfer lists. */
  async function loadEducationKeys(buildingsWithEducated) {
    const cached = cacheGet('education_keys_v1', 24 * 3600e3) || {};
    for (const b of buildingsWithEducated) {
      const doc = await fetchDoc(`/buildings/${b.id}/schooling_personal_select`);
      doc.querySelectorAll('.schooling_select_available_with_education').forEach((a) => {
        const key = a.getAttribute('onclick')?.match(/"([^"]+)"\)/)?.[1] || a.getAttribute('onclick')?.match(/&quot;([^&]+)&quot;/)?.[1];
        if (key) cached[a.textContent.trim()] = key;
      });
    }
    cacheSet('education_keys_v1', cached);
    return cached;
  }

  /** Remaining transfers this week, the adopt form token and the "buy more" hint. */
  async function loadTransferInfo(targetBuildingId) {
    const html = await fetch(`/buildings/${targetBuildingId}/hire`, { credentials: 'include', cache: 'no-store' }).then((r) => r.text());
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const form = doc.querySelector(`form[action="/buildings/${targetBuildingId}/adopt"]`);
    const hireTrained = doc.querySelector('form[action="/hire_with_education"]');
    return {
      remaining: Number(html.match(/free_space_for_personnel_selection\(\)\s*\{\s*return (\d+)/)?.[1] ?? 0),
      token: form?.querySelector('input[name="authenticity_token"]')?.value,
      commit: form?.querySelector('input[name="commit"]')?.value || '',
      hireTrainedPrice:
        [...(hireTrained?.querySelectorAll('input[type=submit], button') || [])]
          .map((b) => b.value || b.textContent)
          .join(' ')
          .match(/Direct iemand aannemen \((\d+) Coins\)/)?.[1] || null,
    };
  }

  /** Moves personnel to `targetBuildingId` with the game's own "Personeel overnemen" form. Irreversible. */
  async function transferPersonnel(targetBuildingId, personIds) {
    const info = await loadTransferInfo(targetBuildingId);
    if (!info.token) throw new Error('transfer form not found');
    if (info.remaining < personIds.length) throw new Error(`nog maar ${info.remaining} verplaatsingen deze week`);
    const body = new FormData();
    body.append('utf8', '✓');
    body.append('authenticity_token', info.token);
    personIds.forEach((id) => body.append('personal_ids[]', id));
    body.append('commit', info.commit);
    const res = await fetch(`/buildings/${targetBuildingId}/adopt`, { method: 'POST', body, credentials: 'include' });
    log(`Transferred ${personIds.length} to ${targetBuildingId}`, res.status);
    return res.ok;
  }

  /**
   * Binding via the game's "Voertuig toewijzen" link, which TOGGLES. To stay safe we first read
   * the vehicle's assignment page and only click when the current state differs from what we want.
   */
  async function setBinding(vehicleId, personId, shouldBeBound) {
    const doc = await fetchDoc(`/vehicles/${vehicleId}/zuweisung`);
    const link = doc.querySelector(`#personal_${personId} a[href$="/zuweisungDo/${personId}"]`);
    if (!link) throw new Error('persoon niet gevonden op dit voertuig');
    const isBound = link.classList.contains('btn-assigned');
    if (isBound === shouldBeBound) return true; // already as wanted
    // The game posts this link via AJAX with the CSRF token; a plain GET is silently ignored
    const res = await fetch(link.getAttribute('href'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    log(`${shouldBeBound ? 'Bound' : 'Unbound'} ${personId} ${shouldBeBound ? '→' : '←'} ${vehicleId}`, res.status);
    return res.ok;
  }
  const bindPerson = (vehicleId, personId) => setBinding(vehicleId, personId, true);
  const unbindPerson = (vehicleId, personId) => setBinding(vehicleId, personId, false);

  /**
   * Crew plan for specialist vehicles: trained people on the right vehicle, or moved to a post that has it.
   * Steps (in order, per vehicle): bind free trained people here; re-bind trained people who sit on another
   * vehicle at this post; otherwise transfer trained people from a post that can spare them (they keep ≥10 staff).
   * Pure data: nothing is executed here.
   */
  function planSpecialistCrew(data, transfersLeft) {
    const steps = [];
    const used = new Set(); // person ids already planned for another vehicle
    const spare = new Map(data.stationRows.map((r) => [r.station.id, r.transferable]));
    let transfersRemaining = transfersLeft;
    const reusable = (p, key) => !used.has(p.id) && (!p.boundVehicleId || (p.boundVehicleId > 0 && p.boundRequiresKey !== key));

    [...data.specialistVehicles]
      .sort((a, b) => a.need - b.need)
      .forEach((s) => {
        if (!s.key) return; // education key unknown: nobody has it yet
        let have = s.boundHere.length;
        // 1. free trained people at this post
        // Only up to the vehicle's minimum crew: filling all seats here fought with the crew plan (base + 1 reserve), which unbound the extras again
        const free = s.free.filter((p) => !used.has(p.id)).slice(0, Math.max(0, s.need - have));
        if (free.length) {
          free.forEach((p) => used.add(p.id));
          steps.push({ type: 'bind', vehicle: s.vehicle, station: s.station, people: free });
          have += free.length;
        }
        // 2. trained people at this post bound to a vehicle that does not need them
        if (have < s.need) {
          const mis = s.qualified.filter((p) => reusable(p, s.key) && p.boundVehicleId > 0).slice(0, s.need - have);
          if (mis.length) {
            mis.forEach((p) => used.add(p.id));
            steps.push({ type: 'rebind', vehicle: s.vehicle, station: s.station, people: mis });
            have += mis.length;
          }
        }
        // 3. other posts: trained people not needed there, donor keeps its minimum staff
        if (have < s.need && transfersRemaining > 0) {
          const donors = data.stationRows
            .filter((r) => r.station.id !== s.station.id && spare.get(r.station.id) > 0)
            .map((r) => ({ r, people: r.staff.filter((p) => p.keys.includes(s.key) && reusable(p, s.key)) }))
            .filter((d) => d.people.length)
            .sort((a, b) => b.people.length - a.people.length);
          for (const d of donors) {
            const n = Math.min(s.need - have, d.people.length, spare.get(d.r.station.id), transfersRemaining);
            if (n <= 0) continue;
            const pick = d.people.slice(0, n);
            pick.forEach((p) => used.add(p.id));
            spare.set(d.r.station.id, spare.get(d.r.station.id) - n);
            transfersRemaining -= n;
            steps.push({ type: 'transfer', vehicle: s.vehicle, station: s.station, from: d.r.station, people: pick });
            have += n;
            if (have >= s.need) break;
          }
        }
      });
    return steps;
  }

  /** Runs one crew step with the game's own forms. Bound people are un-bound first; after a transfer they are bound on arrival. */
  async function executeCrewStep(step) {
    const unbindOthers = async () => {
      for (const p of step.people) if (p.boundVehicleId > 0 && p.boundVehicleId !== step.vehicle.id) await unbindPerson(p.boundVehicleId, p.id);
    };
    if (step.type === 'bind') {
      for (const p of step.people) await bindPerson(step.vehicle.id, p.id);
      return true;
    }
    if (step.type === 'rebind') {
      await unbindOthers();
      for (const p of step.people) await bindPerson(step.vehicle.id, p.id);
      return true;
    }
    await unbindOthers(); // a bound person cannot be moved
    const ok = await transferPersonnel(step.station.id, step.people.map((p) => p.id));
    if (ok) {
      try {
        for (const p of step.people) await bindPerson(step.vehicle.id, p.id); // best-effort: they may need a moment to show up
      } catch (e) {
        log('Bind after transfer failed (do it by hand)', e.message);
      }
    }
    return ok;
  }

  /** Builds the complete picture; pure data, no UI. */
  // Panels ask for this several times at once (plan, redistribution, personnel): share one result for 15 s
  let personnelCache = null;
  /**
   * Trained people at a post without a vehicle that needs their education (the car stands elsewhere or is not bought yet).
   * Per education: the posts with the most idle people first, so a new car there is crewed from day one.
   */
  function findIdleTrained({ stations, people, vehicles, typeInfo, keyOf }) {
    const byEducation = {};
    Object.entries(typeInfo).forEach(([typeId, info]) => {
      if (info.education) (byEducation[info.education] ||= []).push({ typeId: Number(typeId), name: info.name });
    });
    return Object.entries(byEducation)
      .map(([education, types]) => {
        const key = keyOf(education);
        if (!key) return null;
        const typeIds = types.map((t) => t.typeId);
        const owned = vehicles.filter((v) => typeIds.includes(v.vehicle_type) && stations.some((s) => s.id === v.building_id));
        const posts = stations
          .map((station) => {
            const idle = people.filter((p) => p.buildingId === station.id && p.keys.includes(key) && !p.boundVehicleId);
            const hasCar = owned.some((v) => v.building_id === station.id);
            return { station, idle: idle.length, hasCar };
          })
          .filter((x) => x.idle && !x.hasCar)
          .sort((a, b) => b.idle - a.idle);
        return posts.length ? { education, types, owned: owned.length, posts } : null;
      })
      .filter(Boolean);
  }

  function analysePersonnel() {
    if (personnelCache && Date.now() - personnelCache.ts < 15e3) return personnelCache.promise;
    const promise = analysePersonnelUncached().catch((e) => {
      personnelCache = null;
      throw e;
    });
    personnelCache = { ts: Date.now(), promise };
    return promise;
  }
  const invalidatePersonnel = () => (personnelCache = null);

  async function analysePersonnelUncached() {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const stations = buildings
      .filter((b) => b.building_type === BUILDING.FIRE)
      .sort((a, b) => a.caption.trim().localeCompare(b.caption.trim()));
    if (!stations.length) throw new Error('geen brandweerposten');

    const [typeInfo, missions, peoplePerStation] = await Promise.all([
      loadVehicleTypeInfo(stations[0].id),
      loadSpecialistMissions(),
      Promise.all(stations.map((st) => loadStationPersonnel(st, vehicles))),
    ]);
    const people = peoplePerStation.flat();
    const educated = stations.filter((s, i) => peoplePerStation[i].some((p) => p.keys.length));
    const eduKeys = await loadEducationKeys(educated);
    const keyOf = (longName) => (longName ? eduKeys[longName] || null : null);

    const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
    const requiredKeyOfVehicle = (v) => keyOf(typeInfo[v.vehicle_type]?.education);
    // What a bound person is bound to (null = free / unknown vehicle): lets the crew planner see who can be re-used
    people.forEach((p) => {
      const bound = p.boundVehicleId > 0 ? vehicleById.get(p.boundVehicleId) : null;
      p.boundRequiresKey = bound ? requiredKeyOfVehicle(bound) : null;
    });

    // Per station
    const stationRows = stations.map((s, i) => {
      const own = vehicles.filter((v) => v.building_id === s.id);
      const crewNeeded = own.reduce((n, v) => n + (v.max_personnel_override || typeInfo[v.vehicle_type]?.maxCrew || 0), 0);
      const staff = peoplePerStation[i];
      const perEducation = {};
      staff.forEach((p) => p.education && (perEducation[p.education] = (perEducation[p.education] || 0) + 1));
      return { station: s, staff, own, crewNeeded, perEducation, transferable: Math.max(0, staff.length - MIN_STATION_PERSONNEL) };
    });

    // Specialist vehicles you own that need an education
    const specialistVehicles = vehicles
      .filter((v) => typeInfo[v.vehicle_type]?.education && stations.some((s) => s.id === v.building_id))
      .map((v) => {
        const info = typeInfo[v.vehicle_type];
        const key = requiredKeyOfVehicle(v);
        const station = stations.find((s) => s.id === v.building_id);
        const staff = people.filter((p) => p.buildingId === v.building_id);
        const qualified = key ? staff.filter((p) => p.keys.includes(key)) : [];
        const boundHere = qualified.filter((p) => p.boundVehicleId === v.id);
        const free = qualified.filter((p) => !p.boundVehicleId);
        // Qualified people bound to a vehicle that doesn't need their education
        const misbound = qualified.filter((p) => {
          if (!p.boundVehicleId || p.boundVehicleId === v.id || p.boundVehicleId < 0) return false;
          const other = vehicleById.get(p.boundVehicleId);
          return !other || requiredKeyOfVehicle(other) !== key;
        });
        const need = Math.max(1, info.minCrew || 0);
        const full = v.max_personnel_override || info.maxCrew || need;
        const allBound = staff.filter((p) => p.boundVehicleId === v.id);
        return { vehicle: v, station, info, key, qualified, boundHere, free, misbound, need, full, overBound: Math.max(0, allBound.length - full) };
      });

    // Specialist demand: missions unlocked by your station count vs. what you own / have trained
    const stationCount = stations.length;
    const specialtyRows = SPECIALTIES.map((s) => {
      const list = missions[s.key] || [];
      const unlocked = list.filter((m) => m.stations <= stationCount);
      const next = list.filter((m) => m.stations > stationCount).sort((a, b) => a.stations - b.stations);
      const typeId = s.typeIds[0];
      const info = typeInfo[typeId] || {};
      const owned = vehicles.filter((v) => s.typeIds.includes(v.vehicle_type)).length;
      const key = keyOf(info.education);
      const trained = info.education ? people.filter((p) => key && p.keys.includes(key)).length : null;
      return { ...s, typeId, info, unlocked, next, owned, key, trained };
    });

    const idleTrained = findIdleTrained({ stations, people, vehicles, typeInfo, keyOf });

    return { stations, stationRows, people, vehicles, typeInfo, specialistVehicles, specialtyRows, idleTrained, stationCount, keyOf, hasAcademy: buildings.some((b) => b.building_type === FIRE_ACADEMY_TYPE) };
  }

  /**
   * Personnel parts of the VRU panel (the former separate 👷 panel): manual transfers and staff per post.
   * Specialist binding/moves live in "Herverdelen", training in "Opleidingen", so nothing is shown twice.
   * Returns a loader: [[title, element], …]; `refresh` re-renders the whole VRU panel after an action.
   */
  function personnelSections(refresh) {
    const el = (html) => {
      const div = document.createElement('div');
      div.innerHTML = html;
      return div;
    };
    const short = shortPost;
    const actionButton = (label, onClick, cls = 'btn-success', confirmText = null) =>
      makeActionButton(label, onClick, {
        cls,
        confirmText,
        onDone: () => {
          invalidatePersonnel(); // data changed: next render must refetch
          setTimeout(refresh, 900);
        },
      });

    return async () => {
      const data = await analysePersonnel();
      const transfer = await loadTransferInfo(data.stations[0].id);
      const overview = renderOverview(data, transfer);
      const stations = renderStations(data);
      stations.prepend(overview);
      return [
        [`🔁 Personeel zelf verplaatsen (nog ${transfer.remaining} deze week)`, renderTransfers(data, transfer)],
        ['🏠 Personeel per post', stations],
      ];
    };

    /* ---- Overview ---- */
    function renderOverview(data, transfer) {
      const perEducation = {};
      data.people.forEach((p) => p.education && (perEducation[p.education] = (perEducation[p.education] || 0) + 1));
      const totalCrew = data.stationRows.reduce((n, s) => n + s.crewNeeded, 0);
      return el(`
        <div><b>${data.people.length}</b> personeel op <b>${data.stationCount}</b> posten · nodig voor volle bezetting: ${totalCrew}</div>
        <div>Opgeleid: ${
          Object.keys(perEducation).length
            ? Object.entries(perEducation)
                .map(([e, n]) => `<b>${escapeHtml(e)}</b> ${n}`)
                .join(' · ')
            : '<em>niemand</em>'
        }</div>
        <small class="text-muted">Verplaatsingen deze week: <b>${transfer.remaining}</b> · een post houdt minimaal ${MIN_STATION_PERSONNEL} personeel · verplaatsen is niet terug te draaien</small>`);
    }

    /* ---- Personnel transfers: manual (suggestions are in "Herverdelen") ---- */
    function renderTransfers(data, transfer) {
      const wrap = el('');
      const untrainedFree = (row) => row.staff.filter((p) => !p.keys.length && !p.boundVehicleId);
      const movable = (row, includeTrained) =>
        Math.max(0, Math.min(row.staff.length - MIN_STATION_PERSONNEL, (includeTrained ? row.staff.filter((p) => !p.boundVehicleId) : untrainedFree(row)).length));

      // Manual transfer
      const options = data.stationRows
        .map((r) => `<option value="${r.station.id}">${short(r.station.caption)} (${r.staff.length}, nodig ${r.crewNeeded})</option>`)
        .join('');
      const manual = el(`
        <div style="margin-top:8px;padding-top:6px;border-top:1px solid rgba(128,128,128,.3)">
          <b>Zelf verplaatsen</b>
          <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-top:4px">
            <select class="form-control input-sm mks-from" style="width:auto;max-width:100%">${options}</select>
            <span>→</span>
            <select class="form-control input-sm mks-to" style="width:auto;max-width:100%">${options}</select>
            <input type="number" min="1" value="1" class="form-control input-sm mks-count" style="width:64px">
            <label style="font-weight:normal;margin:0"><input type="checkbox" class="mks-trained"> ook opgeleiden</label>
          </div>
          <small class="mks-hint text-muted"></small>
        </div>`);
      const from = manual.querySelector('.mks-from');
      const to = manual.querySelector('.mks-to');
      const count = manual.querySelector('.mks-count');
      const trained = manual.querySelector('.mks-trained');
      const hint = manual.querySelector('.mks-hint');
      if (data.stationRows[1]) to.value = String(data.stationRows[1].station.id);

      const update = () => {
        const r = data.stationRows.find((x) => String(x.station.id) === from.value);
        const max = Math.min(movable(r, trained.checked), transfer.remaining);
        count.max = String(Math.max(1, max));
        hint.textContent =
          from.value === to.value
            ? 'Kies twee verschillende posten.'
            : `Max. ${max} te verplaatsen (post houdt min. ${MIN_STATION_PERSONNEL}, ${trained.checked ? 'niet gekoppeld' : 'zonder opleiding, niet gekoppeld'}, ${transfer.remaining} verplaatsingen over)`;
        go.style.display = max > 0 && from.value !== to.value ? '' : 'none';
      };
      const go = actionButton(
        'Verplaats',
        async () => {
          const r = data.stationRows.find((x) => String(x.station.id) === from.value);
          const pool = trained.checked ? r.staff.filter((p) => !p.boundVehicleId) : untrainedFree(r);
          // Untrained first, so trained people only move when really needed
          pool.sort((a, b) => a.keys.length - b.keys.length);
          const n = Math.min(Number(count.value) || 0, movable(r, trained.checked), transfer.remaining);
          if (n <= 0) throw new Error('niets te verplaatsen');
          const target = data.stationRows.find((x) => String(x.station.id) === to.value);
          if (!window.confirm(`${n} personeel van ${r.station.caption.trim()} naar ${target.station.caption.trim()} verplaatsen?\n\nDit kan NIET ongedaan worden.`)) return 'cancel';
          return transferPersonnel(Number(to.value), pool.slice(0, n).map((p) => p.id));
        },
        'btn-warning'
      );
      go.classList.add('mks-manual-go'); // a standing tool, not a to-do: keep it out of the card's action badge
      manual.firstElementChild.append(go);
      [from, to, trained].forEach((x) => x.addEventListener('change', update));
      update();
      wrap.append(manual);
      return wrap;
    }

    /* ---- Per station ---- */
    function renderStations(data) {
      const wrap = el('');
      data.stationRows.forEach((r) => {
        const shortage = r.staff.length < r.crewNeeded;
        const edu = Object.entries(r.perEducation)
          .map(([e, n]) => `${escapeHtml(e)} ${n}`)
          .join(', ');
        wrap.append(
          el(
            `<div style="margin-bottom:3px">${shortage ? '⚠️' : '•'} <b>${short(r.station.caption)}</b> <small class="text-muted">${r.staff.length} personeel · nodig ${
              r.crewNeeded
            }${edu ? ` · ${edu}` : ''}${r.transferable ? ` · ${r.transferable} verplaatsbaar` : ''}</small></div>`
          )
        );
      });
      return wrap;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Crew for basic police / ambulance cars: bind free people to a car   */
  /* ------------------------------------------------------------------ */

  // Basic cars only: specials (OvD-P, ME, drone...) need an education, so those stay a manual / specialist-plan job
  const BASIC_CREW_CAPTION = /Noodhulp|NH-O|Ambulance|\bNHT\b/i;
  const BASIC_CREW_BUILDINGS = new Set(Object.keys(EXPANSION_TYPES).filter((t) => EXPANSION_TYPES[t] !== 'me').map(Number));

  /** Reads the game's "Personeel toewijzen" page of one vehicle (pure). Free = status "Beschikbaar"; bound here = linked to this vehicle. */
  function parseCrewPage(doc, vehicleId) {
    const max = Number((doc.documentElement.innerHTML.match(/personal_max\s*=\s*(\d+)/) || [])[1]) || 2;
    const rows = [...doc.querySelectorAll('#personal_table tr[id^="personal_"]')].map((tr) => {
      const link = tr.querySelector('td:nth-child(3) a[href^="/vehicles/"]');
      return {
        id: tr.id.replace('personal_', ''),
        name: tr.cells[0]?.textContent.trim() || '',
        education: tr.cells[1]?.textContent.trim() || '',
        free: /Beschikbaar/i.test(tr.cells[2]?.textContent || '') && !link,
        boundHere: !!link && link.getAttribute('href') === `/vehicles/${vehicleId}`,
      };
    });
    return { max, rows, boundHere: rows.filter((r) => r.boundHere).length };
  }

  /** Vehicles that should get a crew: basic police/ambulance cars the game reports without any crew (pure). */
  function carsWithoutCrew(vehicles, buildings) {
    const ok = new Set(buildings.filter((b) => BASIC_CREW_BUILDINGS.has(b.building_type)).map((b) => b.id));
    return vehicles.filter((v) => ok.has(v.building_id) && v.assigned_personnel_count == null && [1, 2, 6].includes(v.fms_real) && BASIC_CREW_CAPTION.test(v.caption || ''));
  }

  /**
   * Binds free people of the car's own station to every basic car that has none (up to the car's crew size).
   * Re-reads each car's page first, so a car that already has its crew is left alone. Returns { cars, people, short: [captions] }.
   */
  const crewShortUntil = new Map(); // car id -> timestamp before which a car without free people is not re-read

  /**
   * Autopilot: crews every vehicle that stands without personnel. Uses the same planner as the "Plan maken voor alle
   * voertuigen" card (crew size per kind, right education first), so the two never fight over the same people.
   */
  async function autoAssignCrew() {
    if (!setting('autoCrew')) return 0;
    return autoCrewNewVehicles().catch((e) => (log('crew new vehicles', e), 0));
  }

  async function assignCrewToCars(onProgress = () => {}, respectCooldown = false) {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const todo = carsWithoutCrew(vehicles, buildings)
      .filter((v) => !respectCooldown || (crewShortUntil.get(v.id) || 0) < Date.now())
      .sort((a, b) => a.building_id - b.building_id || a.id - b.id);
    const result = { cars: 0, people: 0, short: [] };
    for (const [i, v] of todo.entries()) {
      onProgress(i + 1, todo.length);
      try {
        const page = parseCrewPage(await fetchDoc(`/vehicles/${v.id}/zuweisung`), v.id);
        let need = page.max - page.boundHere;
        const free = page.rows.filter((r) => r.free);
        let done = 0;
        while (need > 0 && free.length) {
          const p = free.shift();
          if (await bindPerson(v.id, p.id).catch(() => false)) {
            need -= 1;
            done += 1;
          }
        }
        if (done) {
          result.cars += 1;
          result.people += done;
        }
        if (need > 0) {
          result.short.push(v.caption);
          crewShortUntil.set(v.id, Date.now() + 10 * 60e3);
        }
      } catch (e) {
        log('assign crew failed', v.id, e);
        result.short.push(v.caption);
      }
    }
    return result;
  }
  /* ------------------------------------------------------------------ */
  /* One crew plan for every post (fire, police, ambulance)              */
  /* Fixed crew per vehicle: the right education first, topped up with    */
  /* untrained people, plus a reserve so a course never leaves a gap      */
  /* ------------------------------------------------------------------ */

  const CREW_RESERVE = 1; // extra people bound per vehicle when the post has enough staff
  const CREW_SPECIALIST_MIN = 1; // a vehicle that needs an education needs just one person with it

  /**
   * Crew plan for ONE post (pure). `people`: { id, name, keys[], boundVehicleId (null = free, >0 vehicle, -1 unknown), status }.
   * `vehicles`: { id, caption, base (crew the vehicle needs), max (seats), key (education key or null) }.
   * People in a course, or bound to a vehicle we do not manage, are never touched.
   * restructure=false: only free people are used and nobody is moved (for a vehicle that was just bought).
   * Returns { steps: [{ personId, name, from, to, caption }], perVehicle: [{ id, caption, now, final, base, short }], free } where
   * `to`/`from` are vehicle ids or null (null = becomes free).
   */
  function planPostCrew({ people, vehicles, reserve = CREW_RESERVE, restructure = true }) {
    const managed = new Set(vehicles.map((v) => v.id));
    const inCourse = (p) => /opleiding|school|cursus/i.test(p.status || '');
    // A free person must show as available: someone on a task or in transit is not offered on the vehicle's assignment page
    const available = (p) => p.boundVehicleId != null || !p.status || /beschikbaar/i.test(p.status);
    const usable = people.filter((p) => !inCourse(p) && available(p) && p.boundVehicleId !== -1 && (p.boundVehicleId == null || managed.has(p.boundVehicleId)));
    const movable = (p) => p.boundVehicleId == null || restructure;
    const final = new Map(vehicles.map((v) => [v.id, []]));
    const taken = new Set();
    const give = (v, p) => {
      final.get(v.id).push(p);
      taken.add(p.id);
    };
    const hasKey = (p, v) => !!v.key && p.keys.includes(v.key);
    // Preference when filling a slot: already here, then free untrained, free trained, moved untrained, moved trained
    const rank = (p, v) => (p.boundVehicleId === v.id ? 0 : p.boundVehicleId == null ? (p.keys.length ? 2 : 1) : p.keys.length ? 4 : 3);
    const pick = (v, filter) =>
      usable
        .filter((p) => !taken.has(p.id) && (p.boundVehicleId === v.id || movable(p)) && filter(p))
        .sort((a, b) => rank(a, v) - rank(b, v))[0];
    const order = [...vehicles].sort((a, b) => Number(!!b.key) - Number(!!a.key) || a.id - b.id);

    // 1. specialists: the person with the education first (already bound here, free, or taken from another vehicle)
    order
      .filter((v) => v.key)
      .forEach((v) => {
        for (let i = 0; i < Math.min(CREW_SPECIALIST_MIN, v.base); i += 1) {
          const p = pick(v, (x) => hasKey(x, v));
          if (p) give(v, p);
        }
      });
    // 2. everybody's base crew; trained people are kept for later (education-less slots take untrained people first)
    order.forEach((v) => {
      while (final.get(v.id).length < Math.min(v.base, v.max)) {
        const p = pick(v, () => true);
        if (!p) break;
        give(v, p);
      }
    });
    // 3. reserve: only people who are free (or already bound here), never taken from another vehicle
    if (reserve > 0) {
      order.forEach((v) => {
        const target = Math.min(v.max, v.base + reserve);
        while (final.get(v.id).length < target) {
          const p = pick(v, (x) => x.boundVehicleId == null || x.boundVehicleId === v.id);
          if (!p) break;
          give(v, p);
        }
      });
    }
    // Diff against now. A person who was bound here and is not needed in the final crew goes free again
    const steps = [];
    const caption = new Map(vehicles.map((v) => [v.id, v.caption]));
    usable.forEach((p) => {
      const to = [...final.entries()].find(([, list]) => list.includes(p))?.[0] ?? null;
      const from = p.boundVehicleId ?? null;
      if (to === from) return;
      if (to == null && !restructure) return;
      steps.push({ personId: p.id, name: p.name, from, to, caption: caption.get(to ?? from) || '' });
    });
    const perVehicle = vehicles.map((v) => ({
      id: v.id,
      caption: v.caption,
      now: people.filter((p) => p.boundVehicleId === v.id).length,
      final: final.get(v.id).length,
      base: v.base,
      short: Math.max(0, Math.min(v.base, v.max) - final.get(v.id).length),
    }));
    return { steps, perVehicle, free: usable.filter((p) => !taken.has(p.id) && p.boundVehicleId == null).length };
  }

  /** Vehicle spec for the crew plan, or null when we do not manage it (specials without a known education, vehicles on a mission). */
  function crewSpecOf(v, building, typeInfo, keyOf) {
    if (![1, 2, 6].includes(v.fms_real)) return null;
    if (building.building_type === BUILDING.FIRE) {
      const info = typeInfo[v.vehicle_type];
      if (!info) return null;
      if (!v.max_personnel_override && !info.maxCrew) return null; // trailers (VIA, RIA, WOA…) have no crew: nobody can be bound
      const max = v.max_personnel_override || info.maxCrew;
      const key = info.education ? keyOf(info.education) : null;
      if (info.education && !key) return null; // education unknown: leave it to the specialist plan
      return { id: v.id, caption: v.caption, base: Math.min(max, info.minCrew > 0 ? info.minCrew : max), max, key };
    }
    if (!BASIC_CREW_CAPTION.test(v.caption || '')) return null; // OvD-P, ME, drone…: specialist job
    const max = v.max_personnel_override || CREW_PER_VEHICLE[building.building_type] || 2;
    return { id: v.id, caption: v.caption, base: max, max, key: null };
  }

  /** Reads everything the crew plan needs (people per post, vehicle types, education keys). */
  async function loadCrewData(onlyBuildingIds = null) {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const posts = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && (!onlyBuildingIds || onlyBuildingIds.has(b.id)));
    const fire = buildings.find((b) => b.building_type === BUILDING.FIRE);
    const typeInfo = fire ? await loadVehicleTypeInfo(fire.id) : {};
    const people = await Promise.all(posts.map((b) => loadStationPersonnel(b, vehicles)));
    const educated = posts.filter((b, i) => b.building_type === BUILDING.FIRE && people[i].some((p) => p.keys.length));
    const eduKeys = educated.length ? await loadEducationKeys(educated.slice(0, 3)) : {};
    const keyOf = (name) => eduKeys[name] || null;
    return { posts, vehicles, typeInfo, keyOf, peopleOf: (b) => people[posts.indexOf(b)] };
  }

  /** Plan for all posts: [{ building, plan }]. Pure given the loaded data. */
  const crewBadPeople = new Map(); // personId -> until: people the vehicle's assignment page does not offer (sick, away, in transit); skipped for an hour
  function planAllCrews(data, options = {}) {
    return data.posts
      .map((building) => {
        const vehicles = data.vehicles
          .filter((v) => v.building_id === building.id && (!options.onlyVehicleIds || options.onlyVehicleIds.has(v.id)))
          .map((v) => crewSpecOf(v, building, data.typeInfo, data.keyOf))
          .filter(Boolean);
        if (!vehicles.length) return null;
        const people = data.peopleOf(building).filter((p) => (crewBadPeople.get(String(p.id)) || 0) < Date.now());
        return { building, plan: planPostCrew({ people, vehicles, ...options }) };
      })
      .filter(Boolean);
  }

  /** Runs the plan's steps (unbind first, then bind). `onProgress(done, total)`; returns the number of failed steps. */
  async function runCrewSteps(plans, onProgress = () => {}) {
    const all = plans.flatMap(({ plan }) => plan.steps);
    let done = 0;
    let failed = 0;
    const unbinds = all.filter((s) => s.to == null).length;
    log(`Bemanning: ${all.length} stappen (${unbinds} los, ${all.length - unbinds} koppelen)`);
    for (const s of all) {
      try {
        if (s.from != null) await unbindPerson(s.from, s.personId);
        if (s.to != null) await bindPerson(s.to, s.personId);
      } catch (e) {
        failed += 1;
        if (/niet gevonden/.test(String(e.message || e))) crewBadPeople.set(String(s.personId), Date.now() + 3600e3);
        log('crew step failed', s.name, `(${s.from != null ? `los van ${s.from}` : 'vrij'} → ${s.to != null ? `${s.to} ${s.caption || ''}` : 'vrij'})`, e);
      }
      done += 1;
      onProgress(done, all.length);
    }
    return failed;
  }

  /** New vehicles without any crew, any type: the right-educated person first, topped up with untrained (autopilot). */
  async function autoCrewNewVehicles() {
    const vehicles = await fetchJson('/api/vehicles', { fresh: true });
    const buildings = await fetchJson('/api/buildings');
    const staffed = new Set(buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type)).map((b) => b.id));
    const fresh = vehicles.filter((v) => staffed.has(v.building_id) && v.assigned_personnel_count == null && [1, 2, 6].includes(v.fms_real));
    const buildingType = new Map(buildings.map((b) => [b.id, b.building_type]));
    const mine = (v) => buildingType.get(v.building_id) === BUILDING.FIRE || BASIC_CREW_CAPTION.test(v.caption || '');
    const retryOk = fresh.filter((v) => mine(v) && (crewShortUntil.get(v.id) || 0) < Date.now());
    if (!retryOk.length) return 0;
    const data = await loadCrewData(new Set(retryOk.map((v) => v.building_id)));
    const plans = planAllCrews(data, { reserve: 0, restructure: false, onlyVehicleIds: new Set(retryOk.map((v) => v.id)) });
    const planned = new Set(plans.flatMap((p) => p.plan.perVehicle.map((x) => x.id)));
    retryOk.filter((v) => !planned.has(v.id)).forEach((v) => crewShortUntil.set(v.id, Date.now() + 10 * 60e3)); // not ours to crew (unknown type or education)
    const steps = plans.reduce((n, p) => n + p.plan.steps.length, 0);
    plans.forEach(({ plan }) => plan.perVehicle.filter((x) => x.short > 0).forEach((x) => crewShortUntil.set(x.id, Date.now() + 10 * 60e3)));
    if (!steps) return 0;
    const failed = await runCrewSteps(plans);
    activityNote('Bemanning', `${steps - failed} mensen gekoppeld aan nieuwe voertuigen (${formatClock(Date.now())})`);
    return steps - failed;
  }

  /**
   * Advies card: one button that plans fixed crews everywhere, shows it per post, and runs it after confirmation.
   */
  function crewAllCard() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<div class="mks-crew-note"><small class="text-muted">Elk voertuig vast personeel: eerst iemand met de juiste opleiding, aangevuld met onopgeleid personeel, plus 1 reserve als de post genoeg mensen heeft. Wie in een opleiding zit blijft ongemoeid. Je ziet eerst het plan.</small></div>';
    const out = document.createElement('div');
    const plan = document.createElement('a');
    plan.href = '#';
    plan.className = 'btn btn-xs btn-primary';
    plan.style.margin = '6px 6px 6px 0';
    plan.textContent = '👷 Plan maken voor alle voertuigen';
    plan.addEventListener('click', async (e) => {
      e.preventDefault();
      plan.textContent = 'Personeel lezen…';
      try {
        const data = await loadCrewData();
        const plans = planAllCrews(data);
        renderCrewPlan(out, plans);
        plan.textContent = '👷 Plan opnieuw maken';
      } catch (err) {
        plan.textContent = '👷 Plan maken voor alle voertuigen';
        out.textContent = `Mislukt: ${err.message}`;
      }
    });
    wrap.append(plan, out);
    return wrap;
  }

  /** Table per post + run button. */
  function renderCrewPlan(out, plans) {
    const total = plans.reduce((n, p) => n + p.plan.steps.length, 0);
    const short = plans.reduce((n, p) => n + p.plan.perVehicle.filter((x) => x.short > 0).length, 0);
    const rows = plans
      .map(({ building, plan }) => {
        const lacking = plan.perVehicle.filter((x) => x.short > 0);
        return `<tr><td>${escapeHtml(building.caption.trim())}</td><td>${plan.perVehicle.length}</td><td>${plan.free}</td><td>${plan.steps.length}</td><td>${lacking.length ? `⚠️ ${lacking.length} voertuig${lacking.length > 1 ? 'en' : ''} te weinig: ${escapeHtml(lacking.slice(0, 3).map((x) => x.caption).join(', '))}${lacking.length > 3 ? '…' : ''}` : '✅'}</td></tr>`;
      })
      .join('');
    out.innerHTML = `<div style="margin:4px 0"><b>${total}</b> koppelingen in het plan${short ? ` · ${short} voertuigen blijven onderbezet (te weinig personeel op de post)` : ''}</div>
      <div style="max-height:260px;overflow:auto"><table class="table table-condensed" style="font-size:11px"><thead><tr><th>Post</th><th>Voertuigen</th><th>Vrij na plan</th><th>Koppelingen</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    if (!total) return;
    const run = document.createElement('a');
    run.href = '#';
    run.className = 'btn btn-xs btn-success';
    run.textContent = `✅ Uitvoeren (${total} koppelingen)`;
    run.addEventListener('click', async (e) => {
      e.preventDefault();
      run.style.pointerEvents = 'none';
      const failed = await runCrewSteps(plans, (d, t) => (run.textContent = `Bezig… ${d}/${t}`));
      run.textContent = failed ? `Klaar, ${failed} mislukt: maak het plan opnieuw` : '✅ Klaar: maak het plan opnieuw om te controleren';
    });
    out.append(run);
  }
  /* ------------------------------------------------------------------ */
  /* Development plan: upgrades, purchases, new stations + personnel     */
  /* ------------------------------------------------------------------ */
  // Price of one level step (measured on the expand pages, Nov 2026)
  /** Names of missing vehicles that belong to police or ambulance (shown in their own cards, not in the fire plan). */
  const NON_FIRE_MISSING = /politie|\bME\b|mobiele eenheid|hondengeleider|arrestant|waterwerper|drone team|bereden|geneeskund|ambulance|MICU|rapid|intensive|verkeersongeval|bomverkenner|motoragent|biketeam|noodhulp/i;
  const SHOP_STOP_WORDS = new Set(['van', 'dienst', 'officier', 'voertuig', 'eenheid', 'team']);
  const maxLevel = (building) => (building.small_building ? 5 : 23);
  // How valuable a vehicle kind is: share of your fire missions that need it (SW serves as water tanker)
  const PLAN_WEIGHT = { ...NEED_WEIGHT, SW: NEED_WEIGHT.WT };

  /**
   * Station extensions worth it for a fire-only player (the others only unlock missions that
   * also need police/ambulance buildings). Missions are counted live from einsaetze.json.
   */
  // `match`: recognises the extension's vehicle in "Missende voertuigen" texts / requirement keys you missed
  const PLAN_EXTENSIONS = [
    // Real VRU posts (Brandbase regio 09, Nov 2026): Rietdak Brandbestrijdingsteamvoertuig / Veetakel Installatie
    { typeId: 26, key: 'thatched_fire', name: 'Rietkapbrandbestrijding', price: 150000, days: 5, vehicle: 'DB-RI of RIA', vehicleTypeId: 153, stations: ['06', '37', '58', '61'], match: /riet|thatch|\bDB-RI\b|\bRIA\b/i },
    { typeId: 27, key: 'livestock_fire', name: 'Veetakels', price: 150000, days: 5, vehicle: 'DB-VI', vehicleTypeId: 155, stations: ['21', '23', '29'], match: /veetakel|livestock|\bDB-VI\b/i },
    // Added Nov 2026. All 484 missions asking for the robot also need police + ambulance buildings, so for a fire-only
    // player it counts 0 mission types and never enters the plan; it only does once you actually miss one. Not in the real VRU (Brandbase).
    { typeId: 28, key: 'fire_extinguisher_robot', name: 'Blusrobot', price: 100000, days: 5, vehicle: 'DB-BRB + BMH-BRB', vehicleTypeId: 157, stations: [], match: /blusrobot|\bBRB\b|extinguisher_robot/i },
  ];

  // Own fire academy: train specialists yourself instead of waiting for the team academy
  const ACADEMY_PRICE = 500000;
  // Extensions whose missions pay less than this on average do not repay extension + vehicle + training: rank them low
  const LOW_YIELD_CREDITS = 3000;

  /** Building type id of the fire academy, read from the build menu (cached 7 days). */
  async function loadAcademyType() {
    const cached = memRead('mks_academy_type_v1', null);
    if (cached && Date.now() - cached.ts < 7 * 86400e3) return cached.data;
    const doc = await fetchDoc('/buildings/new');
    const option = [...doc.querySelectorAll('select[name="building[building_type]"] option')].find((o) =>
      /academie|school|opleiding/i.test(o.textContent)
    );
    const data = option ? { typeId: Number(option.value), name: option.textContent.trim() } : null;
    memWrite('mks_academy_type_v1', { ts: Date.now(), data });
    return data;
  }

  /** Missions (last 14 days) that asked for something matching `re` while you had none. */
  const missesMatching = (stats, re) =>
    Object.entries(stats).reduce((n, [name, missions]) => (re.test(name) ? Math.max(n, missions) : n), 0);

  /** Mission types an extension unlocks (only fire prerequisites, within your station count), cached 24 h. */
  async function loadExtensionMissionStats(stationCount) {
    const cached = memRead('mks_plan_ext_v1', null);
    if (cached && cached.stations === stationCount && Date.now() - cached.ts < 24 * 3600e3) return cached.data;
    const types = await loadMissionCatalog();
    const data = {};
    PLAN_EXTENSIONS.concat([{ key: 'brush_extension' }]).forEach(({ key }) => {
      const list = types.filter((t) => {
        const p = t.prerequisites || {};
        return p[key] === 1 && (p.fire_stations || 0) <= stationCount && Object.keys(p).every((k) => [key, 'fire_stations', 'main_building'].includes(k));
      });
      data[key] = {
        count: list.length,
        avgCredits: list.length ? Math.round(list.reduce((n, t) => n + (t.average_credits || 0), 0) / list.length) : 0,
        names: list.map((t) => t.name),
      };
    });
    memWrite('mks_plan_ext_v1', { ts: Date.now(), stations: stationCount, data });
    return data;
  }

  /** Is anyone trained for the vehicle an extension brings? Without them it never leaves the station. */
  function extensionEducation(data, ext) {
    const education = data.typeInfo?.[ext.vehicleTypeId]?.education;
    if (!education) return null;
    const key = data.keyOf ? data.keyOf(education) : null;
    return { education, trained: key ? (data.people || []).filter((p) => p.keys.includes(key)).length : 0 };
  }

  /** Educations (e.g. for DB-RI, DB-VI) nobody has yet, for extensions you have missions for. Shared by the plan and the training queue. */
  function untrainedExtensionNeeds(data, notOwned) {
    return PLAN_EXTENSIONS.map((ext) => ({ ext, edu: extensionEducation(data, ext), stats: data.extensionStats?.[ext.key] }))
      .filter((x) => x.edu && !x.edu.trained && ((x.stats?.count || 0) || missesMatching(notOwned, x.ext.match)))
      .map((x) => ({
        name: x.ext.name,
        education: x.edu.education,
        minCrew: data.typeInfo[x.ext.vehicleTypeId].minCrew,
        maxCrew: data.typeInfo[x.ext.vehicleTypeId].maxCrew,
        count: x.stats?.count || 1,
        missed: missesMatching(notOwned, x.ext.match) || 0,
      }));
  }

  /**
   * Greedy plan: repeatedly takes the step with the most value per credit, while simulating
   * levels, parking slots, crew and personnel so later steps stay realistic.
   */
  function buildDevelopmentPlan(data, buildings, maxSteps = 15) {
    const { typeInfo, stationRows, specialtyRows } = data;
    const crewOf = (typeId) => typeInfo[typeId]?.maxCrew || 3;
    const priceOf = (typeId) => typeInfo[typeId]?.price || VEHICLE_PRICES[typeId] || DEFAULT_VEHICLE_PRICE;

    // Kinds you keep running short of weigh heavier (learned in the mission window)
    const boost = planWeights();
    const weightOf = (label) => (PLAN_WEIGHT[label] || 1) + (boost[label] || 0);

    // Simulation state per built station
    const owned = countLabels(data.vehicles);
    const sim = stationRows.map((r) => {
      const status = stationStatus(r.station, data.vehicles);
      const queue = [...status.missing].sort(
        (a, b) => weightOf(labelOf(b[1])) - weightOf(labelOf(a[1]))
      );
      return {
        station: r.station,
        code: status.code,
        level: r.station.level,
        used: r.own.length,
        staff: r.staff.length,
        crewNeeded: r.crewNeeded,
        hiring: r.station.hiring_phase,
        queue,
        free: (r.staff.length || 0) - Math.max(MIN_STATION_PERSONNEL, r.crewNeeded), // spare people
      };
    });

    /** Personnel advice when a station needs `crew` more people. Reserves donors in the simulation. */
    const personnelFor = (s, crew) => {
      const shortage = s.crewNeeded + crew - s.staff;
      if (shortage <= 0) return { ok: true, text: `personeel ok (${s.staff}/${s.crewNeeded + crew})` };
      // Take spare people from the stations with the most surplus until the shortage is covered
      const fromDonors = [];
      let remaining = shortage;
      sim
        .filter((d) => d !== s && d.free > 0)
        .sort((a, b) => b.free - a.free)
        .forEach((d) => {
          if (remaining <= 0) return;
          const take = Math.min(d.free, remaining);
          d.free -= take;
          remaining -= take;
          fromDonors.push(`${take} van ${d.station.caption.trim().replace(`${CONFIG.vru.prefix} `, '')}`);
        });
      const hire = s.hiring ? `werving loopt nog ${s.hiring}d` : 'start 3 dagen werving';
      return {
        ok: false,
        shortage,
        text: `${shortage} personeel tekort (${s.staff}/${s.crewNeeded + crew}): ${hire}${fromDonors.length ? ` of verplaats ${fromDonors.join(' + ')}` : ''}`,
      };
    };

    const notOwned = notOwnedStats();
    const academy = data.academy || null; // { typeId, name, owned }

    const educationOf = (ext) => extensionEducation(data, ext);
    const extensionTraining = untrainedExtensionNeeds(data, notOwned).map((x) => ({
      label: x.name,
      info: { education: x.education, minCrew: x.minCrew, maxCrew: x.maxCrew },
      unlocked: new Array(x.count).fill(0),
      extension: true,
    }));
    const pendingTraining = specialtyRows
      .filter((sp) => sp.unlocked.length && !sp.owned && sp.info?.education && !sp.trained)
      .concat(extensionTraining);

    const steps = [];
    const plannedSpecialties = new Set();
    const unbuilt = rankUnbuiltStations(buildings, data.vehicles).slice(0, 6);
    let stationsInPlan = countFireStations(buildings); // grows with every planned station: next one costs more

    for (let n = 0; n < maxSteps; n++) {
      const candidates = [];

      // 1. Next VRU vehicle per built station (buy in free slot, or level up first)
      sim.forEach((s) => {
        const next = s.queue[0];
        if (!next) return;
        const [suffix, typeId] = next;
        const needsLevel = s.used >= s.level + 1;
        if (needsLevel && s.level >= maxLevel(s.station)) return;
        const label = labelOf(typeId);
        // WO (400.000) and the nature-fire specials need a station extension first; pay it once per post
        const ext = (stationExtensionNeeded({ name: label, label, typeId }, s.station) || null);
        const extPrice = ext && !(s.boughtExt && s.boughtExt.has(ext.typeId)) ? ext.price : 0;
        const cost = (needsLevel ? levelStepPrice(s.level) : 0) + priceOf(typeId) + extPrice;
        const baseValue = weightOf(label) / Math.sqrt(1 + (owned[label] || 0));
        const value = extPrice ? baseValue * Math.min(1, 60000 / extPrice + 0.3) : baseValue;
        candidates.push({ kind: 'vehicle', s, suffix, typeId, label, needsLevel, cost, value, short: !!boost[label], ext: extPrice || ext?.pendingAt ? ext : null, waiting: !!ext?.pendingAt });
      });

      // 2. Specialist vehicles that unlock missions (AGS, AB, …), only where trained people are
      specialtyRows
        .filter((sp) => sp.unlocked.length && !sp.owned && !plannedSpecialties.has(sp.key) && sp.info?.name)
        .forEach((sp) => {
          const needsEducation = !!sp.info.education;
          if (needsEducation && !sp.trained) return; // training first: listed separately
          const best = sim
            .map((s) => {
              const row = stationRows.find((r) => r.station.id === s.station.id);
              const qualified = needsEducation ? row.staff.filter((p) => sp.key && p.keys.includes(sp.key) && !p.boundVehicleId).length : 99;
              return { s, qualified, freeSlot: s.used < s.level + 1 };
            })
            .filter((x) => x.qualified > 0 && (x.freeSlot || x.s.level < maxLevel(x.s.station)))
            // a post that already has the station extension (WO: 400.000) beats one that still has to buy it
            .map((x) => ({ ...x, ext: stationExtensionNeeded(sp, x.s.station) }))
            .sort((a, b) => Number(!!a.ext) - Number(!!b.ext) || Number(b.freeSlot) - Number(a.freeSlot) || b.qualified - a.qualified || a.s.level - b.s.level)[0];
          if (!best) return;
          const needsLevel = !best.freeSlot;
          const cost = (needsLevel ? levelStepPrice(best.s.level) : 0) + priceOf(sp.typeId) + (best.ext?.price || 0);
          const value = 6 + sp.unlocked.length * 2.5; // each unlocked mission type adds value
          candidates.push({ kind: 'specialist', s: best.s, sp, typeId: sp.typeId, label: sp.label, needsLevel, waiting: !!best.ext?.pendingAt, cost, value: best.ext ? value * Math.min(1, 60000 / best.ext.price + 0.3) : value, qualified: best.qualified, ext: best.ext });
        });

      // 3. Station extensions that unlock new missions (own parking slot: no level needed)
      PLAN_EXTENSIONS.forEach((ext) => {
        const stats = data.extensionStats?.[ext.key] || { count: 0, avgCredits: 0, names: [] };
        const missed = missesMatching(notOwned, ext.match);
        if ((!stats.count && !missed) || ext.planned) return;
        if (buildings.some((b) => (b.extensions || []).some((e) => e.type_id === ext.typeId))) return; // already built/being built
        // A built VRU post of this extension; none built yet → least used station (note says where it belongs)
        const station =
          ext.stations.map((c) => sim.find((s) => s.code === c)).find(Boolean) || [...sim].sort((a, b) => a.used - b.used)[0];
        if (!station) return;
        const cost = ext.price + DEFAULT_VEHICLE_PRICE; // + its vehicle
        // Missions you actually get but can't finish weigh most: each one is lost credits
        const lowYield = stats.avgCredits > 0 && stats.avgCredits < LOW_YIELD_CREDITS;
        const value = lowYield
          ? 3 + stats.count * 0.5 + Math.min(10, missed * 1.5)
          : 6 + stats.count * 2.5 * Math.min(1.5, stats.avgCredits / 1500) + Math.min(40, missed * 4);
        const edu = educationOf(ext);
        // Nobody trained yet: the vehicle would stand idle, so train first (academy/training list) and rank it lower
        candidates.push({ kind: 'extension', ext, stats, missed, s: station, cost, value: edu && !edu.trained ? value * 0.5 : value, edu, lowYield });
      });

      // 3b. Own academy: when specialists wait for training (each one unlocks missions)
      if (academy && !academy.owned && !academy.planned && pendingTraining.length) {
        const unlocks = pendingTraining.reduce((n, sp) => n + sp.unlocked.length, 0);
        candidates.push({ kind: 'academy', cost: ACADEMY_PRICE, value: 6 + unlocks * 2.5, trainings: pendingTraining });
      }

      // 4. New stations (coverage), best-ranked first
      unbuilt.forEach((u, i) => {
        if (u.planned) return;
        candidates.push({ kind: 'station', u, cost: stationBuildPrice(stationsInPlan), value: Math.max(4, 14 - i * 2) });
      });

      if (!candidates.length) break;
      const pick = candidates.sort((a, b) => b.value / b.cost - a.value / a.cost)[0];

      // Apply to the simulation
      if (pick.kind === 'academy') {
        academy.planned = true;
        steps.push({ ...pick, personnel: { ok: true, text: 'daarna zelf opleiden; cursisten komen van je eigen posten' } });
        continue;
      }
      if (pick.kind === 'extension') {
        pick.ext.planned = true;
        const untrained = pick.edu && !pick.edu.trained;
        steps.push({
          ...pick,
          personnel: untrained
            ? { ok: false, text: `niemand opgeleid als ${pick.edu.education}: eerst opleiden, anders rijdt de ${pick.ext.vehicle} niet uit` }
            : { ok: true, text: `daarna ${pick.ext.vehicle} kopen (eigen parkeerplek)` },
        });
        continue;
      }
      if (pick.kind === 'station') {
        pick.u.planned = true;
        stationsInPlan += 1;
        steps.push({ ...pick, personnel: { ok: true, text: 'nieuwe post start met ±10 personeel; 3 dagen werving gaat automatisch' } });
        continue;
      }
      const s = pick.s;
      const fromLevel = s.level;
      if (pick.needsLevel) s.level += 1;
      s.used += 1;
      const crew = crewOf(pick.typeId);
      const personnel = personnelFor(s, crew);
      s.crewNeeded += crew;
      owned[pick.label] = (owned[pick.label] || 0) + 1;
      if (pick.kind === 'vehicle') s.queue.shift();
      if (pick.ext) (s.boughtExt = s.boughtExt || new Set()).add(pick.ext.typeId);
      if (pick.kind === 'specialist') {
        plannedSpecialties.add(pick.sp.key);
        personnel.text += ` · koppel ${pick.qualified > 1 ? 'je opgeleide mensen' : 'je opgeleide persoon'} via 👷`;
      }
      steps.push({ ...pick, fromLevel, personnel });
    }

    // Training needed before some specialists can be bought
    const training = specialtyRows
      .filter((sp) => sp.unlocked.length && !sp.owned && sp.info?.education && !sp.trained)
      .map((sp) => ({ sp, education: sp.info.education, need: Math.max(1, sp.info.minCrew || 0), full: sp.info.maxCrew }))
      .concat(extensionTraining.map((sp) => ({ sp, education: sp.info.education, need: Math.max(1, sp.info.minCrew || 0), full: sp.info.maxCrew })));

    // Extensions that are built but switched off
    const notes = [];
    const shortStats = shortageStats();
    const shortText = Object.entries(shortStats)
      .filter(([cat]) => SHORTAGE_LABELS[cat])
      .sort((a, b) => b[1].missions - a[1].missions)
      .map(([cat, st]) => `${SHORTAGE_LABELS[cat][0]} ${st.missions}×`)
      .join(', ');
    if (shortText) notes.push(`🔥 Te kort gekomen (7 dagen, telt mee in de volgorde): <b>${escapeHtml(shortText)}</b>`);
    Object.entries(shortStats).forEach(([cat, st]) => {
      const labels = SHORTAGE_LABELS[cat];
      if (!labels || st.missions < 3) return;
      const vruSlotLeft = sim.some((x) => x.queue.some(([, t]) => labels.includes(labelOf(t))));
      if (!vruSlotLeft)
        notes.push(
          `⚠️ Alle VRU-plekken voor ${labels[0]} zijn al gevuld en je komt er nog steeds te kort: bouw een nieuwe post (komt met een TS) of koop een extra ${labels[0]} op een post met een vrije plek.`
        );
    });
    buildings.forEach((b) =>
      (b.extensions || []).forEach((e) => {
        if (e.available && !e.enabled)
          notes.push(
            `⏸️ <b>${escapeHtml(e.caption)}</b> op ${escapeHtml(b.caption.trim().replace(`${CONFIG.vru.prefix} `, ''))} staat uit${
              e.type_id === 15
                ? ': pas aanzetten als je een natuurbrandvoertuig (DA-LA-NB, VW-NB of NBH) hebt'
                : PLAN_EXTENSIONS.some((x) => x.typeId === e.type_id)
                  ? (() => {
                      const edu = educationOf(PLAN_EXTENSIONS.find((x) => x.typeId === e.type_id));
                      return edu && !edu.trained
                        ? ` — nog <b>niemand opgeleid als ${escapeHtml(edu.education)}</b>: eerst opleiden, dan pas aanzetten (anders rijdt het voertuig niet uit)`
                        : ' — <b>bewust?</b> Een uitgezette uitbreiding doet niet mee; aanzetten via het gebouw → uitbreidingen';
                    })()
                  : ''
            }`
          );
      })
    );
    // Worthwhile extensions that did not make it into the top of the plan: still show them
    PLAN_EXTENSIONS.forEach((ext) => {
      const stats = data.extensionStats?.[ext.key] || { count: 0, avgCredits: 0 };
      const missed = missesMatching(notOwned, ext.match);
      if (ext.planned || (!stats.count && !missed)) return;
      if (buildings.some((b) => (b.extensions || []).some((e) => e.type_id === ext.typeId))) return;
      const station = ext.stations.map((c) => sim.find((x) => x.code === c)).find(Boolean);
      notes.push(
        `🧩 Later: <b>${escapeHtml(ext.name)}</b> (${formatCredits(ext.price)} + ${escapeHtml(ext.vehicle)}) op ${
          station ? escapeHtml(station.station.caption.trim().replace(`${CONFIG.vru.prefix} `, '')) : ext.stations.map((c) => `09-${c}`).join('/')
        } →${missed ? ` je miste hem ${missed}× (14 d)` : ''}${stats.count ? ` +${stats.count} meldingstypes, gem. ${formatCredits(stats.avgCredits)} cr` : ''}`
      );
    });
    // Everything else you keep missing (not solved by an extension): match it to the vehicle shop
    const otherMisses = Object.entries(notOwned)
      // Fire plan only: police and ambulance vehicles have their own cards (a loose word match once turned the police OvD-P into the fire DA-OVD)
      .filter(([name]) => !PLAN_EXTENSIONS.some((ext) => ext.match.test(name)) && !NON_FIRE_MISSING.test(name))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, missions]) => {
        const words = name.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 3 && !SHOP_STOP_WORDS.has(w));
        const shop = Object.values(data.typeInfo || {}).find((t) => words.some((w) => t.name?.toLowerCase().includes(w)));
        const how = shop
          ? ` → ${escapeHtml(shop.name)}${shop.education ? `, opleiding <i>${escapeHtml(shop.education)}</i>` : ''}${
              shop.minStations ? `, vanaf ${shop.minStations} posten` : ''
            }`
          : '';
        return `${escapeHtml(name)} ${missions}×${how}`;
      });
    if (otherMisses.length) notes.push(`🚫 Niet in je korps maar wel gevraagd (14 d): ${otherMisses.join(' · ')}`);
    if (academy && !academy.owned && !academy.planned && pendingTraining.length)
      notes.push(
        `🎓 Eigen ${escapeHtml(academy.name)} (≈ ${formatCredits(ACADEMY_PRICE)}): dan train je ${pendingTraining
          .map((sp) => escapeHtml(sp.info.education))
          .join(', ')} zelf, zonder op de team-academie te wachten`
      );
    PLAN_EXTENSIONS.forEach((ext) => delete ext.planned); // module-level list: reset for the next render
    return { steps, training, notes };
  }

  /**
   * One plan for all units: merges the fire plan with the police/ambulance steps (`exp`, already carrying value/cost),
   * always taking the step with the best value per credit first while keeping each list's own order. Pure.
   */
  /** Which unit a plan step belongs to: fire / police / ambulance (hospital steps count as ambulance). */
  function planStepCategory(step) {
    if (!String(step.kind).startsWith('exp-')) return 'fire';
    return step.key === 'police' || step.key === 'me' || step.key === 'police_academy' ? 'police' : 'ambulance';
  }

  /** Units (police / ambulance) without any shortage evidence: no shortage in the last 7 days. */
  function idleUnits() {
    const stats = shortageStats();
    const hot = (cat) => (stats[cat]?.missions || 0) > 0; // open missions alone don't count: they are often just uncrewed cars
    return { police: !hot('police_cars'), ambulance: !hot('ambulances') };
  }

  function mergePlans(fire, expAll, idle = {}) {
    // Vehicles that open missions are waiting for (WT/SL, VEB, HOvD…) go first: every day without them keeps other vehicles stuck
    const urgent = expAll.filter((x) => x.shortage).sort((a, b) => b.value - a.value).map((x) => ({ ...x, kind: `exp-${x.kind}` }));
    const exp = expAll.filter((x) => !x.shortage);
    // Police/ambulance growth steps while that unit has no shortage (nothing short in 7 days, nothing open now) rank far lower
    const unneeded = (x) => idle[planStepCategory({ ...x, kind: `exp-${x.kind}` })] && !(x.kind === 'special' && x.key === 'fire') && !x.edu;
    // A step that waits for a building in progress goes to the back; one whose education cannot be checked ranks lower
    const rank = (x) => (x.edu ? (x.waiting ? 0 : 1e9) : (x.value / x.cost) * (x.waiting ? 0.05 : 1) * (x.eduUnverified ? 0.5 : 1) * (x.kind !== undefined && unneeded(x) ? 0.1 : 1));
    const expSorted = [...exp].sort((a, b) => rank(b) - rank(a));
    const out = [];
    let i = 0;
    let j = 0;
    while (i < fire.length || j < expSorted.length) {
      const f = fire[i];
      const e = expSorted[j];
      if (f && (!e || rank(f) >= rank(e))) out.push(f), (i += 1);
      else out.push({ ...e, kind: `exp-${e.kind}` }), (j += 1);
    }
    return [...urgent, ...out];
  }

  /** Opens a game page in the game's own lightbox (or a new tab when it is not available). */
  const open = (url) => () => {
    if (typeof unsafeWindow.lightboxOpen === 'function') unsafeWindow.lightboxOpen(url);
    else window.open(url, '_blank');
  };

  const linkButton = (label, onClick, cls = 'btn-default') => {
    const a = document.createElement('a');
    a.href = '#';
    a.className = `btn btn-xs ${cls}`;
    a.style.marginLeft = '4px';
    a.textContent = label;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      onClick();
    });
    return a;
  };

  /**
   * One plan step as view data: HTML title, HTML detail and its buttons. Knows every step kind
   * (fire vehicle/specialist/extension/academy/station and the police/ambulance/hospital steps).
   */
  function describePlanStep(step, data) {
    const short = shortPost;
    let title;
    let detail;
    const buttons = [];
    if (step.kind.startsWith('exp-')) {
      title = `${step.icon} <b>${escapeHtml(step.title)}</b>: ${escapeHtml(step.action)}`;
      detail = escapeHtml(step.why);
      buttons.push(
        step.kind === 'exp-build'
          ? linkButton('Bouwen', () => {
              storage.set('preselect_expansion', { typeId: step.typeId, name: step.spot.name });
              document.querySelector('a#build_new_building')?.click();
            })
          : linkButton(step.kind === 'exp-level' ? 'Uitbouwen' : step.kind === 'exp-special' ? 'Gebouw' : 'Auto kopen', open(step.url), step.kind === 'exp-special' ? 'btn-warning' : 'btn-success')
      );
    } else if (step.kind === 'extension') {
      title = `🧩 <b>${short(step.s.station.caption)}</b>: uitbreiding <b>${escapeHtml(step.ext.name)}</b> (${step.ext.days} dagen)`;
      const why = [];
      if (step.missed) why.push(`<b>je miste hem ${step.missed}× in 14 dagen</b>`);
      if (step.lowYield) why.push('⚠️ <b>lage opbrengst</b>: verdient zich traag terug, doe dit pas als de rest staat');
      if (step.stats.count)
        why.push(
          `+${step.stats.count} meldingstypes, gem. ${formatCredits(step.stats.avgCredits)} cr (${escapeHtml(
            step.stats.names.slice(0, 3).join(', ')
          )}…)`
        );
      detail = `${why.join(' · ')} · ${step.personnel.ok ? '👷' : '⚠️'} ${escapeHtml(step.personnel.text)}`;
      buttons.push(linkButton('Gebouw', open(`/buildings/${step.s.station.id}`)));
    } else if (step.kind === 'academy') {
      title = `🎓 Bouw een eigen <b>${escapeHtml(data.academy.name)}</b>`;
      detail = `zelf opleiden: ${step.trainings
        .map((sp) => `${escapeHtml(sp.info.education)} (${escapeHtml(sp.label)}, ${sp.unlocked.length} meldingstypes)`)
        .join(', ')} · 👷 ${escapeHtml(step.personnel.text)}`;
      buttons.push(linkButton('Bouwmenu', () => document.querySelector('a#build_new_building')?.click()));
    } else if (step.kind === 'station') {
      title = `🏗️ Bouw <b>09-${step.u.code} ${escapeHtml(step.u.name)}</b>`;
      detail = `brengt later ${step.u.specialists.length ? step.u.specialists.map(([, t]) => labelOf(t)).join(', ') : 'alleen TS'}`;
      buttons.push(
        linkButton('Bouwmenu', () => {
          storage.set('preselect_station', step.u.code);
          document.querySelector('a#build_new_building')?.click();
        })
      );
    } else {
      const s = step.s;
      const what =
        step.kind === 'specialist'
          ? `<b>${escapeHtml(step.sp.info.name.split(' ')[0])}</b> (${escapeHtml(step.label)}, ${step.qualified}× opgeleid)`
          : `<b>${escapeHtml(vehicleName(step.suffix, step.typeId).replace(`${CONFIG.vru.prefix} `, ''))}</b>${
              step.short ? ' <span class="label label-danger" title="Hier kwam je de afgelopen 7 dagen vaak te kort">vaak te kort</span>' : ''
            }`;
      title = `${step.needsLevel ? '⬆️' : '🚒'} <b>${short(s.station.caption)}</b>: ${
        step.needsLevel ? `level ${step.fromLevel}→${step.fromLevel + 1} + ` : ''
      }${what}`;
      detail = `${step.personnel.ok ? '👷 ' : '⚠️ '}${escapeHtml(step.personnel.text)}${
        step.ext?.pendingAt ? ` · ⏳ uitbreiding <b>${escapeHtml(step.ext.name)}</b> wordt nog gebouwd` : step.ext ? ` · 🧩 eerst uitbreiding <b>${escapeHtml(step.ext.name)}</b> (${formatCredits(step.ext.price)}) op deze post` : ''
      }`;
      if (step.ext) buttons.push(linkButton('Uitbreiding', open(`/buildings/${s.station.id}`), 'btn-warning'));
      if (step.needsLevel) buttons.push(linkButton('Uitbouwen', open(`/buildings/${s.station.id}/expand`)));
      buttons.push(linkButton('Winkel', open(`/buildings/${s.station.id}/vehicles/new`)));
      if (!step.personnel.ok) buttons.push(linkButton('Werving', open(`/buildings/${s.station.id}/hire`), 'btn-warning'));
    }

    return { title, detail, buttons };
  }

  async function renderPlan(balance, expSteps = []) {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Plan berekenen (incl. personeel van alle posten)…</em>';

    (async () => {
      try {
        const [data, buildings] = await Promise.all([analysePersonnel(), fetchJson('/api/buildings')]);
        const stationCount = countFireStations(buildings);
        data.extensionStats ||= await loadExtensionMissionStats(stationCount).catch(() => ({}));
        const academyType = await loadAcademyType().catch(() => null);
        data.academy = academyType
          ? { ...academyType, owned: buildings.some((b) => b.building_type === academyType.typeId) }
          : null;
        const built = buildDevelopmentPlan(data, buildings);
        const { training, notes } = built;
        const steps = mergePlans(built.steps, expSteps, idleUnits());
        wrap.innerHTML = '';

        let cumulative = 0;
        // Greedy over the balance: a cheaper later step you can pay now is "kan nu",
        // even when an expensive step (a new station) comes first and needs saving for
        let remaining = balance;
        const nowSteps = [];
        const list = document.createElement('div');
        steps.forEach((step, i) => {
          cumulative += step.cost;
          const canNow = !step.waiting && step.cost <= remaining; // a step waiting for a building in progress is never "kan nu"
          if (canNow) {
            remaining -= step.cost;
            nowSteps.push(i + 1);
          }

          const { title, detail, buttons } = describePlanStep(step, data);

          const row = document.createElement('div');
          row.style.cssText = `display:flex;justify-content:space-between;gap:6px;margin-bottom:6px;${canNow ? '' : 'opacity:.75'}`;
          row.dataset.mksStep = canNow ? 'now' : 'later'; // counted in the collapsed section header
          row.dataset.mksCat = planStepCategory(step); // filter per unit in the advice tab
          row.innerHTML = `<span>${i + 1}. ${title}<br><small class="text-muted">${step.cost ? formatCredits(step.cost) : 'gratis'} · totaal ${formatCredits(cumulative)}${
            canNow ? ' · <span class="text-success"><b>kan nu</b></span>' : ''
          }</small><br><small>${detail}</small></span>`;
          const right = document.createElement('span');
          right.style.whiteSpace = 'nowrap';
          buttons.forEach((b) => right.append(b));
          row.append(right);
          list.append(row);
        });

        const intro = document.createElement('div');
        intro.innerHTML = `<small class="text-muted">Saldo ${formatCredits(balance)} · ${
          nowSteps.length
            ? `nu te doen: stap ${nowSteps.join(', ')} (${formatCredits(balance - remaining)})${nowSteps[0] !== 1 ? ' · daarna sparen voor stap 1' : ''}`
            : 'spaar voor stap 1'
        } · volgorde = meeste waarde per credit, rekening houdend met plekken, levels en personeel<br>Nieuwe post nu: ${formatCredits(
          stationBuildPrice(stationCount, true)
        )} (klein) / ${formatCredits(stationBuildPrice(stationCount, false))} (normaal) · elke post maakt de volgende duurder</small>${
          notes.length ? `<br><small>${notes.join('<br>')}</small>` : ''
        }`;
        intro.style.marginBottom = '6px';
        wrap.append(intro, list);

        if (training.length && data.academy?.owned) {
          const t = document.createElement('small');
          t.className = 'text-muted';
          t.textContent = `🎓 ${training.length} opleiding(en) nodig voor deze voertuigen: zie de sectie Opleidingen (wachtrij voor de academie).`;
          wrap.append(t);
        } else if (training.length) {
          const t = document.createElement('div');
          t.style.cssText = 'margin-top:4px;padding-top:6px;border-top:1px solid rgba(128,128,128,.3)';
          t.innerHTML = `<b>🎓 Eerst opleiden</b> (daarna komen deze voertuigen in het plan):<br>${training
            .map(
              (x) =>
                `<small>• <b>${escapeHtml(x.education)}</b> voor ${escapeHtml(x.sp.label)}: min. ${x.need}, vol ${x.full || '?'} · ${x.sp.unlocked.length} meldingstype(s)</small>`
            )
            .join('<br>')}<br><small class="text-muted">Via de team-academie, direct opgeleid aannemen (coins) of een eigen academie — zie 👷 Personeel.</small>`;
          wrap.append(t);
        }
      } catch (e) {
        console.error('[MKS→HA] Plan failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Plan mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();

    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Mission memory: learn what each mission type really needed          */
  /* ------------------------------------------------------------------ */

  const MEMORY_KEYS = { open: 'mks_mem_open_v1', types: 'mks_mem_types_v1' };
  const memRead = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
    } catch (e) {
      return fallback;
    }
  };
  const memWrite = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* storage full: memory is best-effort */
    }
  };

  // Requirement category -> AAO field / button attribute (from the game's AAO form)
  const AAO_KEY_BY_CATEGORY = {
    firetrucks: 'fire',
    platform_trucks: 'dlk',
    battalion_chief_vehicles: 'elw',
    mobile_command_vehicles: 'elw2',
    elw3: 'elw3',
    heavy_rescue_vehicles: 'rw',
    water_tankers: 'gwl2wasser',
    hazmat_vehicles: 'gwgefahrgut',
    gwmess: 'gwmesstechnik',
    mobile_air_vehicles: 'gwa',
    police_cars: 'fustw', // Politie Noodhulp
    ambulances: 'rtw', // Ambulance
  };
  const CATEGORY_LABELS = {
    firetrucks: 'TS',
    platform_trucks: 'AL',
    battalion_chief_vehicles: 'OvD',
    mobile_command_vehicles: 'HOvD',
    elw3: 'CO',
    heavy_rescue_vehicles: 'HV',
    water_tankers: 'WT/SL',
    hazmat_vehicles: 'AGS',
    gwmess: 'VEB',
    mobile_air_vehicles: 'AB',
    police_cars: 'POL',
    ambulances: 'AWB',
  };
  const formatNeeds = (needs) =>
    Object.entries(needs)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n}× ${CATEGORY_LABELS[k] || k}`)
      .join(', ') || '—';

  /**
   * Stores what we saw of one open mission. Called on every look at the mission window and when dispatching.
   * used: everything assigned (+ selected) — required: on scene + "missing" per category, i.e. what the game really asked.
   */
  function rememberMissionSnapshot(missionId, snap) {
    const open = memRead(MEMORY_KEYS.open, {});
    const prev = open[missionId] || { used: {}, required: {} };
    const maxMerge = (a, b) => {
      const out = { ...a };
      Object.entries(b || {}).forEach(([k, v]) => (out[k] = Math.max(out[k] || 0, v)));
      return out;
    };
    open[missionId] = {
      typeId: snap.typeId,
      name: snap.name || prev.name,
      used: maxMerge(prev.used, snap.used),
      required: maxMerge(prev.required, snap.required),
      ts: Date.now(),
    };
    // Keep the store small: drop missions older than 3 days
    Object.keys(open).forEach((id) => {
      if (Date.now() - open[id].ts > 3 * 86400e3) delete open[id];
    });
    memWrite(MEMORY_KEYS.open, open);
  }

  /** Mission completed: fold its snapshot into the statistics of its type. */
  function finalizeMissionMemory(missionId) {
    const open = memRead(MEMORY_KEYS.open, {});
    const snap = open[missionId];
    if (!snap) return;
    delete open[missionId];
    memWrite(MEMORY_KEYS.open, open);

    const types = memRead(MEMORY_KEYS.types, {});
    const t = (types[snap.typeId] = types[snap.typeId] || { name: snap.name, n: 0, usedSum: {}, required: {}, requiredMax: {} });
    t.name = snap.name || t.name;
    t.n += 1;
    Object.entries(snap.used).forEach(([k, v]) => (t.usedSum[k] = (t.usedSum[k] || 0) + v));
    Object.entries(snap.required).forEach(([k, v]) => {
      if (v <= 0) return;
      t.required[k] = (t.required[k] || 0) + 1;
      t.requiredMax[k] = Math.max(t.requiredMax[k] || 0, v);
    });
    t.last = Date.now();
    memWrite(MEMORY_KEYS.types, types);
    log('Mission memory', snap.typeId, snap.name, t);
  }

  /**
   * Minimum per category for a mission type: official requirements (chance >= minChance)
   * plus categories the game asked for in at least 30% of your completed missions of this type.
   */
  function estimateMinimum(typeId, requirementsCache) {
    const req = requirementsCache?.[typeId];
    const official = {};
    const sometimes = [];
    if (req) {
      Object.entries(req.r).forEach(([k, v]) => {
        if (!CATEGORY_LABELS[k]) return;
        const chance = req.c[k];
        if (chance !== undefined && chance < CONFIG.minChance) sometimes.push({ k, chance, v });
        else official[k] = v;
      });
    }
    const stats = memoryTypesMerged()[typeId] || null; // all synced devices
    const min = { ...official };
    const learned = [];
    if (stats && stats.n >= 2) {
      Object.entries(stats.required).forEach(([k, times]) => {
        if (!CATEGORY_LABELS[k]) return;
        const rate = times / stats.n;
        const max = stats.requiredMax[k] || 1;
        if (rate >= 0.3 && max > (min[k] || 0)) {
          min[k] = max;
          learned.push(`${CATEGORY_LABELS[k]} (${times}/${stats.n}×)`);
        }
      });
    }
    const usual = stats?.n
      ? Object.fromEntries(Object.entries(stats.usedSum).map(([k, sum]) => [k, Math.round(sum / stats.n)]))
      : null;
    const stillSometimes = sometimes.filter((x) => !((min[x.k] || 0) > (official[x.k] || 0)));
    return { official, min, sometimes: stillSometimes, learned, stats, usual };
  }

  /** Best AAO for a minimum: covers everything with the least extra; else the one covering most. */
  function pickAao(min, aaos) {
    if (!Object.values(min).some((n) => n > 0)) return null;
    const scored = aaos.map((a) => {
      let missing = 0;
      let extra = 0;
      Object.keys(CATEGORY_LABELS).forEach((k) => {
        const have = a.counts[k] || 0;
        const need = min[k] || 0;
        if (have < need) missing += need - have;
        else extra += have - need;
      });
      return { a, missing, extra };
    });
    scored.sort((x, y) => x.missing - y.missing || x.extra - y.extra);
    return scored[0] || null;
  }

  /** AAO definitions: from the last mission window, else the game's AAO edit forms (cached 1 hour). */
  async function loadAaoDefinitions() {
    const fromWindow = memRead('mks_mem_aaos_win_v1', null); // read from the AAO buttons in a mission window
    if (fromWindow?.data?.length) return fromWindow.data;
    const cached = memRead('mks_mem_aaos_v1', null);
    if (cached && Date.now() - cached.ts < 3600e3) return cached.data;
    const list = await fetchDoc('/aaos');
    const ids = [...new Set([...list.querySelectorAll('a[href$="/edit"]')].map((a) => a.getAttribute('href').match(/\/aaos\/(\d+)\/edit/)?.[1]).filter(Boolean))];
    const data = [];
    for (const id of ids) {
      const form = (await fetchDoc(`/aaos/${id}/edit`)).querySelector('form');
      if (!form) continue;
      const value = (name) => Number(form.querySelector(`[name="aao[${name}]"]`)?.value || 0);
      const counts = {};
      Object.entries(AAO_KEY_BY_CATEGORY).forEach(([cat, key]) => (counts[cat] = value(key)));
      data.push({ id, caption: form.querySelector('[name="aao[caption]"]')?.value || `AAO ${id}`, counts });
    }
    memWrite('mks_mem_aaos_v1', { ts: Date.now(), data });
    return data;
  }

  /** Mission types (fire, police, ambulance) that depend only on station counts, cached 24 h. */
  async function loadFireMissionTypes() {
    const cached = memRead('mks_mem_firetypes_v2', null);
    if (cached && Date.now() - cached.ts < 24 * 3600e3) return cached.data;
    const types = await loadMissionCatalog();
    const data = types
      .filter((t) => {
        const p = t.prerequisites || {};
        const known = ['main_building', 'fire_stations', 'police_stations', 'rescue_stations'];
        return (p.fire_stations || p.police_stations || p.rescue_stations) && !p.main_building && (p.fire_stations || 0) < 100 && Object.keys(p).every((k) => known.includes(k));
      })
      .map((t) => ({
        id: String(t.id),
        name: t.name,
        stations: t.prerequisites.fire_stations || 0,
        police: t.prerequisites.police_stations || 0,
        rescue: t.prerequisites.rescue_stations || 0,
        credits: t.average_credits || 0,
        r: t.requirements || {},
        c: t.chances || {},
      }));
    memWrite('mks_mem_firetypes_v2', { ts: Date.now(), data });
    return data;
  }

  // Extra AAOs for mobile, on top of "2. 2 TS" … "12. Groot + HOvD". Keys = AAO form fields.
  // "1. TS" is included: it was missing in the live account, so small missions got a bigger proposal.
  const EXTRA_AAOS = [
    { caption: '1. TS', color: '43a047', v: { fire: 1 } },
    { caption: '13. TS + OvD', color: '43a047', v: { fire: 1, elw: 1 } },
    { caption: '14. 3 TS', color: 'e53935', v: { fire: 3 } },
    { caption: '15. Zeer grote brand (4 TS, AL, OvD, WT)', color: 'b71c1c', v: { fire: 4, dlk: 1, elw: 1, gwl2wasser: 1 } },
    { caption: '16. Beknelling (2 TS, HV, OvD)', color: '1e88e5', v: { fire: 2, rw: 1, elw: 1 } },
    { caption: '17. Gevaarlijke stoffen (2 TS, OvD, AGS)', color: 'fdd835', v: { fire: 2, elw: 1, gwgefahrgut: 1 } },
    { caption: '18. GS + meten (2 TS, OvD, AGS, VEB)', color: 'f9a825', v: { fire: 2, elw: 1, gwgefahrgut: 1, gwmesstechnik: 1 } },
    { caption: '19. Rook/AB (2 TS, OvD, AB)', color: '6d4c41', v: { fire: 2, elw: 1, gwa: 1 } },
    { caption: '20. GRIP (4 TS, AL, OvD, HOvD, CO, WT)', color: '4a148c', v: { fire: 4, dlk: 1, elw: 1, elw2: 1, elw3: 1, gwl2wasser: 1 } },
    { caption: '21. Alleen AL/HW', color: '8e24aa', v: { dlk: 1 } },
    { caption: '22. Alleen OvD', color: '757575', v: { elw: 1 } },
    { caption: '23. Alleen WT/SL', color: '00838f', v: { gwl2wasser: 1 } },
    { caption: '24. Grote wateroverlast (2 TS, pomp 6000)', color: '0277bd', v: { fire: 2, water_damage_pump_value: 6000 } },
    // Police and ambulance (category 4 = Politie, 3 = Ambulance in the AAO form)
    { caption: '30. 1 Noodhulp', color: '1565c0', cat: 4, v: { fustw: 1 } },
    { caption: '31. 2 Noodhulp', color: '0d47a1', cat: 4, v: { fustw: 2 } },
    { caption: '32. 4 Noodhulp + OvD-P', color: '311b92', cat: 4, v: { fustw: 4, ovd_p: 1 } },
    { caption: '33. 1 Ambulance', color: 'e53935', cat: 3, v: { rtw: 1 } },
    { caption: '34. 2 Ambulances', color: 'c62828', cat: 3, v: { rtw: 2 } },
    { caption: '35. 3 Ambulances', color: 'b71c1c', cat: 3, v: { rtw: 3 } },
    { caption: '36. TS + Noodhulp', color: '43a047', v: { fire: 1, fustw: 1 } },
    { caption: '37. 2 TS + OvD + Noodhulp', color: 'e53935', v: { fire: 2, elw: 1, fustw: 1 } },
    { caption: '38. 2 TS + Noodhulp + Ambulance', color: 'f9a825', v: { fire: 2, fustw: 1, rtw: 1 } },
    { caption: '39. Beknelling (2 TS, HV, OvD, Noodhulp, Ambulance)', color: '1e88e5', v: { fire: 2, rw: 1, elw: 1, fustw: 1, rtw: 1 } },
  ];

  /** Creates one AAO through the game's own "new" form (all defaults kept, only our fields changed). */
  async function createAao(def) {
    const doc = await fetchDoc('/aaos/new');
    const form = [...doc.forms].find((f) => /\/aaos\/?$/.test(f.getAttribute('action') || ''));
    if (!form) throw new Error('AAO-formulier niet gevonden');
    const fd = new FormData(form);
    // Empty number fields make the save fail silently: send 0
    form.querySelectorAll('input[type="number"]').forEach((i) => i.name && fd.set(i.name, i.value || '0'));
    form.querySelectorAll('input[type="checkbox"]').forEach((c) => {
      if (/\[(reset|automatic_text_color)\]/.test(c.name)) fd.set(c.name, '1');
    });
    fd.set('aao[caption]', def.caption);
    if (def.cat && form.querySelector('[name="aao[category_id]"]')) fd.set('aao[category_id]', String(def.cat));
    const colorField = form.querySelector('[name="aao[color]"]');
    if (colorField) fd.set('aao[color]', def.color); // without '#'
    const unknown = [];
    Object.entries(def.v).forEach(([key, n]) => {
      if (form.querySelector(`[name="aao[${key}]"]`)) fd.set(`aao[${key}]`, String(n));
      else unknown.push(key);
    });
    if (unknown.length) throw new Error(`velden onbekend: ${unknown.join(', ')}`);
    await fetch('/aaos', { method: 'POST', body: fd, credentials: 'include' });
  }

  /** Creates the extra AAOs that don't exist yet. Returns { created, skipped, failed }. */
  async function createExtraAaos(onProgress) {
    const existing = (await fetchDoc('/aaos')).body.textContent.replace(/\s+/g, ' ');
    const result = { created: [], skipped: [], failed: [] };
    for (const def of EXTRA_AAOS) {
      if (existing.includes(def.caption)) {
        result.skipped.push(def.caption);
        continue;
      }
      onProgress?.(def.caption);
      try {
        await createAao(def);
        result.created.push(def.caption);
      } catch (e) {
        result.failed.push(`${def.caption}: ${e.message}`);
      }
    }
    // Verify against the list, the POST itself says nothing useful
    const after = (await fetchDoc('/aaos')).body.textContent.replace(/\s+/g, ' ');
    result.created = result.created.filter((c) => {
      if (after.includes(c)) return true;
      result.failed.push(`${c}: niet opgeslagen`);
      return false;
    });
    localStorage.removeItem('mks_mem_aaos_v1');
    localStorage.removeItem('mks_mem_aaos_win_v1');
    return result;
  }

  /** VRU panel section: proposal per mission type, searchable, exportable for mobile. */
  async function renderMissionMemory() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Meldingstypes en inzetvoorstellen laden…</em>';

    (async () => {
      try {
        const [fireTypes, aaos, buildings] = await Promise.all([loadFireMissionTypes(), loadAaoDefinitions(), fetchJson('/api/buildings')]);
        const stationCount = buildings.filter((b) => b.building_type === BUILDING.FIRE).length;
        const policeCount = buildings.filter((b) => [BUILDING.POLICE_STATION, BUILDING.POLICE_SMALL, BUILDING.POLICE_HQ].includes(b.building_type)).length;
        const rescueCount = buildings.filter((b) => [BUILDING.AMBULANCE_STATION, BUILDING.AMBULANCE_POST].includes(b.building_type)).length;
        const reqCache = Object.fromEntries(fireTypes.map((t) => [t.id, { r: t.r, c: t.c }]));
        const memory = memoryTypesMerged(); // all synced devices

        const rows = fireTypes
          .filter((t) => t.stations <= stationCount && (t.police || 0) <= policeCount && (t.rescue || 0) <= rescueCount)
          .map((t) => {
            const est = estimateMinimum(t.id, reqCache);
            const best = pickAao(est.min, aaos);
            return { t, est, best, seen: memory[t.id]?.n || 0 };
          })
          .sort((a, b) => b.seen - a.seen || a.t.name.localeCompare(b.t.name));

        const learnedCount = rows.filter((r) => r.est.learned.length).length;
        const seenCount = rows.filter((r) => r.seen).length;
        wrap.innerHTML = `
          <small class="text-muted">${rows.length} meldingstypes · ${seenCount} al gezien en afgerond · ${learnedCount} bijgesteld door wat je zag · minimum = officieel (≥${CONFIG.minChance}% kans) + wat het spel in ≥30% van jouw meldingen extra vroeg</small>
          <div style="display:flex;gap:4px;margin:4px 0">
            <input type="search" class="form-control input-sm mks-mem-search" placeholder="Zoek melding…">
            <a href="#" class="btn btn-xs btn-default mks-mem-export" title="Download een spiekbriefje voor op je mobiel">📱 Spiekbriefje</a>
            <a href="#" class="btn btn-xs btn-success mks-mem-aaos" title="Maakt ${EXTRA_AAOS.length} extra inzetvoorstellen aan (bestaande worden overgeslagen)">➕ Extra AAO's</a>
            <a href="#" class="btn btn-xs btn-default mks-mem-reset" title="Geleerde gegevens wissen">Wis</a>
          </div>
          <div class="mks-mem-list"></div>`;
        const list = wrap.querySelector('.mks-mem-list');

        const rowHtml = (r) => {
          const extra = r.est.sometimes.length ? ` · soms: ${r.est.sometimes.map((s) => `${CATEGORY_LABELS[s.k]} ${s.chance}%`).join(', ')}` : '';
          const learned = r.est.learned.length ? ` · <span class="text-warning">geleerd: +${escapeHtml(r.est.learned.join(', '))}</span>` : '';
          const aao = r.best ? `👉 ${escapeHtml(r.best.a.caption)}${r.best.missing ? ' <span class="text-danger">(dekt niet alles)</span>' : ''}` : '';
          return `<div class="mks-mem-row" data-name="${escapeHtml(r.t.name.toLowerCase())}" style="margin-bottom:4px">
            <b>${escapeHtml(r.t.name)}</b> <small class="text-muted">${r.seen ? `${r.seen}× gezien` : 'nog niet gezien'}</small><br>
            <small>min: <b>${formatNeeds(r.est.min)}</b>${extra}${learned}<br>${aao}</small></div>`;
        };
        list.innerHTML = rows.map(rowHtml).join('');

        wrap.querySelector('.mks-mem-search').addEventListener('input', (e) => {
          const q = e.target.value.trim().toLowerCase();
          list.querySelectorAll('.mks-mem-row').forEach((el) => (el.style.display = !q || el.dataset.name.includes(q) ? '' : 'none'));
        });
        wrap.querySelector('.mks-mem-aaos').addEventListener('click', async (e) => {
          e.preventDefault();
          const btn = e.currentTarget;
          if (btn.dataset.busy) return;
          if (!window.confirm(`Deze inzetvoorstellen aanmaken (bestaande worden overgeslagen)?\n\n${EXTRA_AAOS.map((a) => a.caption).join('\n')}`)) return;
          btn.dataset.busy = '1';
          try {
            const r = await createExtraAaos((caption) => (btn.textContent = `… ${caption.split('.')[0]}`));
            btn.textContent = `✓ ${r.created.length} nieuw`;
            btn.title = [
              r.created.length && `Aangemaakt: ${r.created.join(', ')}`,
              r.skipped.length && `Bestond al: ${r.skipped.join(', ')}`,
              r.failed.length && `Mislukt: ${r.failed.join('; ')}`,
            ]
              .filter(Boolean)
              .join('\n');
            if (r.failed.length) {
              btn.className = 'btn btn-xs btn-danger';
              window.alert(btn.title);
            }
          } catch (err) {
            console.error('[MKS→HA] AAO create failed', err);
            btn.textContent = 'Mislukt';
            btn.title = err.message;
            btn.className = 'btn btn-xs btn-danger';
          }
          delete btn.dataset.busy;
        });
        wrap.querySelector('.mks-mem-reset').addEventListener('click', (e) => {
          e.preventDefault();
          if (!window.confirm('Alle geleerde inzetgegevens wissen?')) return;
          memWrite(MEMORY_KEYS.types, {});
          memWrite(MEMORY_KEYS.open, {});
          e.target.textContent = '✓';
        });
        wrap.querySelector('.mks-mem-export').addEventListener('click', (e) => {
          e.preventDefault();
          const html = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Inzetvoorstellen</title><style>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#666;--line:#ddd;--accent:#c62828}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#eee;--muted:#9a9a9a;--line:#333;--accent:#ef5350}}
body{font:15px/1.4 system-ui,sans-serif;margin:0;padding:12px 16px;background:var(--bg);color:var(--fg)}
h1{font-size:18px;margin:0 0 8px}input{width:100%;box-sizing:border-box;padding:10px;font-size:16px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);margin-bottom:10px}
.r{border-bottom:1px solid var(--line);padding:8px 0}.n{font-weight:600}.m{color:var(--muted);font-size:13px}.a{color:var(--accent);font-size:13px;font-weight:600}
</style></head><body><h1>🚒 Inzetvoorstellen per melding</h1>
<input id="q" type="search" placeholder="Zoek melding…" autofocus>
${rows
  .map(
    (r) =>
      `<div class="r" data-n="${escapeHtml(r.t.name.toLowerCase())}"><div class="n">${escapeHtml(r.t.name)}</div><div>min: ${formatNeeds(r.est.min)}${
        r.est.sometimes.length ? ` <span class="m">· soms ${r.est.sometimes.map((s) => `${CATEGORY_LABELS[s.k]} ${s.chance}%`).join(', ')}</span>` : ''
      }</div>${r.best ? `<div class="a">👉 ${escapeHtml(r.best.a.caption)}</div>` : ''}</div>`
  )
  .join('')}
<p class="m">Gemaakt ${new Date().toLocaleString('nl-NL')} · ${rows.length} meldingstypes</p>
<script>document.getElementById('q').addEventListener('input',e=>{const q=e.target.value.toLowerCase();document.querySelectorAll('.r').forEach(r=>r.style.display=!q||r.dataset.n.includes(q)?'':'none')})<\/script></body></html>`;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
          a.download = 'inzetvoorstellen.html';
          document.body.append(a);
          a.click();
          a.remove();
        });
      } catch (e) {
        console.error('[MKS→HA] Mission memory failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Laden mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Redistribution: vehicles at the wrong station + personnel balance   */
  /* ------------------------------------------------------------------ */

  // Never suggested for moving: hose truck, hook-lift trucks/containers, trailers and deliberate specialists
  const MOVE_EXCLUDED_TYPES = new Set([
    10, 26, 27, 29, 32, 45, 51, 61, 69, 89, 91, 121, 123, 127, 134, 136, 138, 141, 149, // SL + hook-lift
    36, 70, 71, 72, 154, 156, // trailers
    19, 24, 31, 11, 56, // HOvD, AGS, CO, DB-VEB, DA-VL
  ]);
  const SPECIALIST_NAME = /09-\d{2}(29|91|97|87|89|95)\b/; // specialist call signs we hand out ourselves

  /** Vehicle kind used for matching official slots: TS and TST are interchangeable. */
  const kindOf = (typeId) => {
    const label = labelOf(typeId);
    return label === 'TST' ? 'TS' : label;
  };

  const distanceKm = (a, b) => {
    const rad = (d) => (d * Math.PI) / 180;
    const dLat = rad(b.latitude - a.latitude);
    const dLon = rad(b.longitude - a.longitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(h));
  };

  /** Moves a vehicle with the game's own "Hierheen verplaatsen" link and checks the result. */
  async function moveVehicle(vehicleId, targetBuildingId) {
    await fetch(`/vehicles/${vehicleId}/move/do/${targetBuildingId}`, { credentials: 'include' });
    const moved = (await fetchJson('/api/vehicles', { fresh: true })).find((v) => v.id === vehicleId);
    log(`Moved ${vehicleId} → ${targetBuildingId}`, moved?.building_id === targetBuildingId);
    if (moved?.building_id !== targetBuildingId) throw new Error('verplaatsen niet gelukt (voertuig onderweg of post vol?)');
    return true;
  }

  /** Last two digits the VRU uses for a vehicle type (HV → "71", TS → "31"): most common in the reference. */
  function vruTypeDigits(typeId) {
    const counts = {};
    Object.values(VRU_STATIONS).forEach(([, list]) =>
      list.forEach(([suffix, t]) => {
        if (kindOf(t) === kindOf(typeId)) counts[suffix.slice(-2)] = (counts[suffix.slice(-2)] || 0) + 1;
      })
    );
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '99';
  }

  function planRedistribution(data) {
    const { stationRows, typeInfo } = data;
    const crewOf = (typeId) => typeInfo[typeId]?.maxCrew || 3;

    // Simulation state per station: free slots, crew, filled official slots
    const state = new Map(
      stationRows.map((r) => {
        const code = stationCodeFromName(r.station.caption);
        const filled = new Set(r.own.map((v) => (v.caption || '').match(/09-(\d{4})/)?.[1]).filter(Boolean));
        return [
          r.station.id,
          {
            row: r,
            code,
            freeSlots: Math.max(0, r.station.level + 1 - r.own.length),
            crewNeeded: r.crewNeeded,
            staff: r.staff.length,
            open: code && VRU_STATIONS[code] ? VRU_STATIONS[code][1].filter(([suffix]) => !filled.has(suffix)) : [],
          },
        ];
      })
    );

    const moves = [];
    const renames = [];
    const stuck = [];

    stationRows.forEach((r) => {
      const home = state.get(r.station.id);
      if (!home.code || !VRU_STATIONS[home.code]) return;
      const official = VRU_STATIONS[home.code][1];

      r.own.forEach((v) => {
        if (MOVE_EXCLUDED_TYPES.has(v.vehicle_type) || SPECIALIST_NAME.test(v.caption || '')) return;
        // Specialist at one of its real VRU posts (Brandbase), e.g. the DB-RI on 09-06 Werkhoven: belongs here
        const vruHome = vruHomeOf(v.caption || '', v.vehicle_type);
        if (vruHome?.posts?.includes(home.code)) return;
        const number = (v.caption || '').match(/09-(\d{4})/)?.[1];
        const isOfficial = official.some(([suffix, t]) => suffix === number && kindOf(t) === kindOf(v.vehicle_type));
        if (isOfficial) return;

        // 1. An open official slot of this kind at its own station: just rename
        const ownSlot = home.open.find(([, t]) => kindOf(t) === kindOf(v.vehicle_type));
        if (ownSlot) {
          home.open = home.open.filter((s) => s !== ownSlot);
          renames.push({ vehicle: v, station: r.station, to: vehicleName(ownSlot[0], v.vehicle_type) });
          return;
        }

        // 2. Another station that officially has this kind, lacks it, and has room
        const crew = v.max_personnel_override || crewOf(v.vehicle_type);
        const targets = [...state.values()]
          .filter((s) => s !== home && s.open.some(([, t]) => kindOf(t) === kindOf(v.vehicle_type)))
          .map((s) => ({ s, km: distanceKm(r.station, s.row.station) }))
          .sort((a, b) => Number(b.s.freeSlots > 0) - Number(a.s.freeSlots > 0) || a.km - b.km);
        const target = targets.find((t) => t.s.freeSlots > 0);

        if (!target) {
          // Name doesn't follow "BRW 09-xxxx" at all (e.g. "02-6571 HV"): at least give it a VRU-style name here
          if (!number && home.code) {
            const taken = new Set(r.own.map((o) => (o.caption || '').match(/09-(\d{4})/)?.[1]).filter(Boolean));
            const digits = vruTypeDigits(v.vehicle_type);
            let suffix = `${home.code}${digits}`;
            for (let n = 2; taken.has(suffix) && n < 10; n++) suffix = `${home.code}${digits.slice(0, 1)}${n}`;
            if (!taken.has(suffix)) {
              renames.push({ vehicle: v, station: r.station, to: vehicleName(suffix, v.vehicle_type), misnamed: true });
              return;
            }
          }
          stuck.push({ vehicle: v, station: r.station, waiting: targets[0] || null });
          return;
        }
        const slot = target.s.open.find(([, t]) => kindOf(t) === kindOf(v.vehicle_type));
        target.s.open = target.s.open.filter((s) => s !== slot);
        target.s.freeSlots -= 1;
        home.freeSlots += 1;
        home.crewNeeded -= crew;
        target.s.crewNeeded += crew;
        const shortage = target.s.crewNeeded - target.s.staff;
        moves.push({
          vehicle: v,
          from: r.station,
          to: target.s.row.station,
          km: target.km,
          newName: vehicleName(slot[0], v.vehicle_type),
          personnel: shortage > 0 ? `${shortage} personeel tekort op de nieuwe post` : `personeel ok (${target.s.staff}/${target.s.crewNeeded})`,
          personnelOk: shortage <= 0,
        });
      });
    });

    // Personnel: untrained, unbound people from stations with surplus to stations with a shortage
    const transfers = [];
    const donors = [...state.values()]
      .map((s) => ({
        s,
        spare: Math.min(
          s.staff - Math.max(MIN_STATION_PERSONNEL, s.crewNeeded),
          s.row.staff.filter((p) => !p.keys.length && !p.boundVehicleId).length
        ),
        pool: s.row.staff.filter((p) => !p.keys.length && !p.boundVehicleId),
      }))
      .filter((d) => d.spare > 0)
      .sort((a, b) => b.spare - a.spare);
    [...state.values()]
      .filter((s) => s.staff < s.crewNeeded)
      .sort((a, b) => b.crewNeeded - b.staff - (a.crewNeeded - a.staff))
      .forEach((s) => {
        let need = s.crewNeeded - s.staff;
        donors
          .filter((d) => d.spare > 0)
          .sort((a, b) => distanceKm(a.s.row.station, s.row.station) - distanceKm(b.s.row.station, s.row.station))
          .forEach((d) => {
            if (need <= 0) return;
            const take = Math.min(d.spare, need);
            const people = d.pool.splice(0, take);
            d.spare -= take;
            need -= take;
            transfers.push({ from: d.s.row.station, to: s.row.station, people });
          });
        if (need > 0) transfers.push({ from: null, to: s.row.station, people: [], missing: need });
      });

    return { moves, renames, stuck, transfers };
  }

  async function renderRedistribution() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Voertuigen en personeel van alle posten controleren…</em>';

    (async () => {
      try {
        const data = await analysePersonnel();
        const { moves, renames, stuck, transfers } = planRedistribution(data);
        const transferInfo = await loadTransferInfo(data.stations[0].id);
        const short = shortPost;
        wrap.innerHTML = '';

        const button = (label, onClick, cls, confirmText) => makeActionButton(label, onClick, { cls, confirmText });
        const line = (html, ...buttons) => wrap.append(makeRow(html, ...buttons));
        const heading = (text) => {
          const h = document.createElement('div');
          h.style.cssText = 'font-weight:bold;margin:6px 0 3px';
          h.textContent = text;
          wrap.append(h);
        };

        const crew = planSpecialistCrew(data, transferInfo.remaining);
        if (!moves.length && !renames.length && !stuck.length && !transfers.length && !crew.length) {
          wrap.innerHTML = '<em>Alles staat op de juiste post en het personeel is in balans. ✅</em>';
          return;
        }

        if (moves.length || renames.length || stuck.length) heading('🚒 Voertuigen die hier officieel niet horen');
        renames.forEach((r) =>
          line(
            `✏️ <b>${short(r.vehicle.caption)}</b> <small class="text-muted">· ${short(r.station.caption)}</small><br><small>${
              r.misnamed ? 'Naam volgt de VRU-nummering niet; voorstel' : 'Hoort hier wel, maar onder het officiële nummer'
            } → <b>${short(r.to)}</b></small>`,
            button('Hernoem', () => renameVehicle(r.vehicle.id, r.to), 'btn-success')
          )
        );
        moves.forEach((m) =>
          line(
            `🔀 <b>${short(m.vehicle.caption)}</b> <small class="text-muted">· nu ${short(m.from.caption)}</small><br><small>→ <b>${short(m.to.caption)}</b> (${m.km.toFixed(
              1
            )} km), wordt <b>${short(m.newName)}</b> · ${m.personnelOk ? '👷' : '⚠️'} ${escapeHtml(m.personnel)}</small>`,
            button(
              'Verplaats + hernoem',
              async () => {
                await moveVehicle(m.vehicle.id, m.to.id);
                await renameVehicle(m.vehicle.id, m.newName);
              },
              'btn-warning',
              `${m.vehicle.caption.trim()} verplaatsen van ${m.from.caption.trim()} naar ${m.to.caption.trim()} en hernoemen naar ${m.newName}?`
            )
          )
        );
        stuck.forEach((s) =>
          line(
            `⏸️ <b>${short(s.vehicle.caption)}</b> <small class="text-muted">· ${short(s.station.caption)}</small><br><small>${
              s.waiting
                ? `Hoort officieel bij ${short(s.waiting.s.row.station.caption)}, maar daar is geen plek: eerst die post een level omhoog.`
                : 'Geen gebouwde post waar dit voertuig officieel hoort en nog ontbreekt. Laat staan of bouw de juiste post.'
            }</small>`
          )
        );

        if (transfers.length) {
          heading(`👷 Personeel herverdelen (nog ${transferInfo.remaining} verplaatsingen deze week)`);
          transfers.forEach((t) => {
            if (!t.from) {
              line(`⚠️ <b>${short(t.to.caption)}</b><br><small>Nog ${t.missing} personeel tekort, niemand over: start werving.</small>`);
              return;
            }
            line(
              `➡️ <b>${t.people.length}</b> personeel <small class="text-muted">(zonder opleiding)</small> van <b>${short(t.from.caption)}</b> naar <b>${short(t.to.caption)}</b>`,
              button(
                'Verplaats',
                () => transferPersonnel(t.to.id, t.people.map((p) => p.id)),
                'btn-warning',
                `${t.people.length} personeel (${t.people.map((p) => p.name).join(', ')}) van ${t.from.caption.trim()} naar ${t.to.caption.trim()} verplaatsen?\n\nDit kan NIET ongedaan worden.`
              )
            );
          });
        }

        if (crew.length) {
          heading('🎓 Opgeleid personeel op het juiste voertuig');
          const safe = crew.filter((c) => c.type !== 'transfer');
          if (safe.length > 1) {
            line(
              '<small class="text-muted">Alle koppelingen in één keer (verplaatsen blijft per voertuig, met bevestiging)</small>',
              button(`Koppel alles (${safe.length})`, async () => {
                for (const c of safe) await executeCrewStep(c);
              })
            );
          }
          crew.forEach((c) => {
            const who = c.people.map((p) => p.name).join(', ');
            const what = `<b>${short(c.vehicle.caption)}</b> <small class="text-muted">· ${short(c.station.caption)}</small><br><small>${
              c.type === 'transfer'
                ? `${c.people.length}× opgeleid in ${short(c.from.caption)} (${escapeHtml(who)}): hier staat het voertuig. Verplaatsen en daarna koppelen.`
                : c.type === 'rebind'
                  ? `${escapeHtml(who)} zit op een ander voertuig: herkoppelen.`
                  : `${escapeHtml(who)} opgeleid maar niet gekoppeld: vastzetten.`
            }</small>`;
            line(
              `${c.type === 'transfer' ? '➡️' : '🔗'} ${what}`,
              c.type === 'transfer'
                ? button('Verplaats', () => executeCrewStep(c), 'btn-warning', `${who} van ${c.from.caption.trim()} naar ${c.station.caption.trim()} verplaatsen en op ${c.vehicle.caption.trim()} koppelen?\n\nDit kan NIET ongedaan worden.`)
                : button('Koppel', () => executeCrewStep(c))
            );
          });
        }
      } catch (e) {
        console.error('[MKS→HA] Redistribution failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Controle mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Police + ambulance: balance staff and vehicles between posts         */
  /* (same idea as the fire "Herverdelen", without the VRU numbering)      */
  /* ------------------------------------------------------------------ */

  const PA_CREW = 2; // basic police car / ambulance crew
  const PA_MIN_SOURCE = 10; // the game leaves at least this many people at the source post (same rule as for fire)

  /**
   * Pure. rows: [{ id, caption, kind: 'police'|'ambulance', slots, cars: [{id, caption}], staff: [{id, name, free, trained}] }].
   * 1) Staff: posts that have fewer people than 2 per vehicle get FREE untrained people from posts of the same kind that keep
   *    their own need and the minimum of 10 (every person is one of the weekly transfers).
   * 2) Vehicles: a post that is still short moves a basic car to a post of the same kind with a free parking slot and
   *    at least 2 spare people.
   * Returns { transfers: [{from, to, people}], moves: [{vehicle, from, to}], missing: [{post, missing}] }.
   */
  function planPaBalance(rows, remaining = 0) {
    const transfers = [];
    const moves = [];
    const missing = [];
    let left = remaining;
    ['police', 'ambulance'].forEach((kind) => {
      const posts = rows
        .filter((r) => r.kind === kind)
        .map((r) => ({ ...r, staff: [...r.staff], cars: [...r.cars], gave: new Set() }));
      const need = (p) => p.cars.length * PA_CREW;
      const deficit = (p) => Math.max(0, need(p) - p.staff.length);
      const spare = (p) => Math.max(0, p.staff.length - Math.max(need(p), PA_MIN_SOURCE));
      const movable = (p) => p.staff.filter((x) => x.free && !x.trained && !p.gave.has(x.id));

      [...posts].filter((p) => deficit(p) > 0).sort((a, b) => deficit(b) - deficit(a)).forEach((target) => {
        [...posts].filter((d) => d !== target && spare(d) > 0 && movable(d).length).sort((a, b) => spare(b) - spare(a)).forEach((donor) => {
          const n = Math.min(deficit(target), spare(donor), movable(donor).length, left);
          if (n <= 0) return;
          const people = movable(donor).slice(0, n);
          people.forEach((p) => donor.gave.add(p.id));
          donor.staff = donor.staff.filter((x) => !donor.gave.has(x.id));
          target.staff.push(...people);
          left -= n;
          transfers.push({ from: donor, to: target, people });
        });
      });

      // Still short: move a basic car to a post with a free slot and spare people
      [...posts].filter((p) => deficit(p) > 0).sort((a, b) => deficit(b) - deficit(a)).forEach((src) => {
        while (deficit(src) > 0 && src.cars.length > 1) {
          const dest = posts.find((d) => d !== src && d.cars.length < d.slots && d.staff.length - need(d) >= PA_CREW);
          const car = [...src.cars].reverse().find((c) => /Noodhulp|NH-O|Ambulance|\bNHT\b/i.test(c.caption || ''));
          if (!dest || !car) break;
          src.cars = src.cars.filter((c) => c !== car);
          dest.cars.push(car);
          moves.push({ vehicle: car, from: src, to: dest });
        }
        if (deficit(src) > 0) missing.push({ post: src, missing: deficit(src) });
      });
    });
    return { transfers, moves, missing };
  }

  async function loadPaRows() {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const posts = buildings.filter((b) => EXPANSION_TYPES[b.building_type] === 'police' || EXPANSION_TYPES[b.building_type] === 'ambulance');
    const staff = await Promise.all(posts.map((b) => loadStationPersonnel(b, vehicles)));
    return posts.map((b, i) => ({
      id: b.id,
      caption: b.caption,
      kind: EXPANSION_TYPES[b.building_type],
      slots: (b.level || 0) + 1,
      cars: vehicles.filter((v) => v.building_id === b.id).map((v) => ({ id: v.id, caption: v.caption })),
      staff: staff[i].map((p) => ({ id: p.id, name: p.name, free: !p.boundVehicleId, trained: p.keys.length > 0 })),
    }));
  }

  /** Card body: staff + vehicle balance for police and ambulance, with a button per proposal. */
  async function renderPaBalance() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Politie- en ambulanceposten controleren…</em>';
    (async () => {
      try {
        const rows = await loadPaRows();
        const info = await loadTransferInfo(rows[0].id);
        const plan = planPaBalance(rows, info.remaining);
        wrap.innerHTML = '';
        if (!plan.transfers.length && !plan.moves.length && !plan.missing.length) {
          wrap.innerHTML = '<em>Politie en ambulance: personeel en voertuigen staan goed verdeeld. ✅</em>';
          return;
        }
        const line = (html, ...b) => wrap.append(makeRow(html, ...b));
        const done = () => { invalidatePersonnel(); };
        plan.transfers.forEach((t) =>
          line(
            `➡️ <b>${t.people.length}</b> personeel <small class="text-muted">(vrij, zonder opleiding)</small> van <b>${shortPost(t.from.caption)}</b> naar <b>${shortPost(t.to.caption)}</b> ${t.to.kind === 'police' ? '🚔' : '🚑'}`,
            makeActionButton('Verplaats', () => transferPersonnel(t.to.id, t.people.map((p) => p.id)), { cls: 'btn-warning', onDone: done, confirmText: `${t.people.length} personeel (${t.people.map((p) => p.name).join(', ')}) van ${t.from.caption.trim()} naar ${t.to.caption.trim()} verplaatsen?\n\nDit kan NIET ongedaan worden. Elk persoon telt als een van je wekelijkse verplaatsingen (nog ${info.remaining}).` }),
          ),
        );
        plan.moves.forEach((m) =>
          line(
            `🔀 <b>${escapeHtml(m.vehicle.caption.trim())}</b> <small class="text-muted">· nu ${shortPost(m.from.caption)}</small><br><small>→ <b>${shortPost(m.to.caption)}</b> (daar is een plek en personeel over; hier is personeel tekort)</small>`,
            makeActionButton('Verplaats + hernoem', async () => { await moveVehicle(m.vehicle.id, m.to.id); await forceRenameExpansion(m.to.id).catch(() => 0); }, { cls: 'btn-warning', onDone: done, confirmText: `${m.vehicle.caption.trim()} verplaatsen naar ${m.to.caption.trim()}?` }),
          ),
        );
        plan.missing.forEach((x) => line(`⚠️ <b>${shortPost(x.post.caption)}</b><br><small>Nog ${x.missing} personeel tekort en niemand over: werf meer (zie Tekorten & werving).</small>`));
        if (info.remaining <= 0) line('<small class="text-muted">Geen verplaatsingen meer deze week; voorstellen voor personeel kunnen pas later.</small>');
      } catch (e) {
        wrap.textContent = `Politie/ambulance herverdelen mislukt: ${e.message}`;
      }
    })();
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Extras: priorities, team radar, stuck vehicles, coverage map,       */
  /* report, auto-claim, auto-hire, settings                             */
  /* ------------------------------------------------------------------ */

  const EXTRAS_KEY = (name) => `mks_extras_${name}`;
  const extrasRead = (name, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(EXTRAS_KEY(name)) || 'null') ?? fallback;
    } catch (e) {
      return fallback;
    }
  };
  const extrasWrite = (name, value) => {
    try {
      localStorage.setItem(EXTRAS_KEY(name), JSON.stringify(value));
    } catch (e) {
      /* best-effort */
    }
  };

  /**
   * Event missions (Sinterklaas, Herfst…) are the mission types with a limited date window in the game's catalog.
   * Map: mission type id -> end of the event (ms). Cached 6 h; refreshed in the background.
   */
  let eventTypeEnds = new Map(Object.entries(extrasRead('event_types_v1', { map: {} }).map));
  async function refreshEventTypes() {
    const cached = extrasRead('event_types_v1', { ts: 0, map: {} });
    if (Date.now() - cached.ts < 6 * 3600e3) return;
    const now = Date.now();
    const map = {};
    (await loadMissionCatalog()).forEach((t) => {
      const start = Date.parse(t.additional?.date_start);
      const end = Date.parse(t.additional?.date_end);
      if (end && start <= now && end >= now) map[String(t.id)] = end;
    });
    extrasWrite('event_types_v1', { ts: now, map });
    eventTypeEnds = new Map(Object.entries(map));
  }

  const FREE_FMS = new Set([1, 2]); // 1 = free on radio, 2 = at station
  const isFireEngine = (typeId) => ['TS', 'TST'].includes(labelOf(typeId));

  const openLightbox = (url) => {
    if (typeof unsafeWindow.lightboxOpen === 'function') unsafeWindow.lightboxOpen(url);
    else window.open(url, '_blank');
  };

  /** Mission type id -> average credits, from the shared mission catalog. */
  async function loadMissionCredits() {
    const cached = extrasRead('credits_v1', null);
    if (cached && Date.now() - cached.ts < 24 * 3600e3) return cached.data;
    const data = {};
    (await loadMissionCatalog()).forEach((t) => (data[t.id] = t.average_credits || 0));
    extrasWrite('credits_v1', { ts: Date.now(), data });
    return data;
  }

  /** The main game page (also when Tampermonkey runs this copy inside a mission window). */
  function mainDocument() {
    if (isMainPage) return document;
    try {
      return window.parent?.document?.getElementById('mission_list') ? window.parent.document : document;
    } catch (e) {
      return document;
    }
  }

  /**
   * Event missions (Sinterklaas, Herfst…): the game does not label them one way, so use several signals:
   * an event list/filter type, an event class or attribute, or a keyword from the settings in the caption.
   */
  function isEventEntry(entry, caption) {
    if (eventTypeEnds.has(String(entry.getAttribute('mission_type_id')))) return true;
    const type = entry.getAttribute('data-mission-type-filter') || '';
    if (type && !['emergency', 'sicherheitswache', 'krankentransporte'].includes(type)) return true;
    if (/event/i.test(entry.parentElement?.id || '') || /event/i.test(entry.className) || entry.hasAttribute('data-event')) return true;
    const words = String(GM_getValue('mks_event_words', 'sinterklaas|pakjes|herfst|halloween|kerst|oud en nieuw|koningsdag')).trim();
    try {
      return !!words && new RegExp(words, 'i').test(caption);
    } catch (e) {
      return false;
    }
  }

  /** Missions in one of the game's sidebar lists, read from the page itself. */
  function readMissionList(selector) {
    return [...mainDocument().querySelectorAll(`${selector} .missionSideBarEntry`)]
      .filter((e) => !e.classList.contains('mission_deleted') && e.style.display !== 'none')
      .map((entry) => {
        const id = entry.getAttribute('mission_id');
        const panel = entry.querySelector(`#mission_panel_${id}`);
        const missingText = (entry.querySelector(`#mission_missing_${id}`)?.textContent || '').trim();
        const caption = (entry.querySelector(`#mission_caption_${id}`)?.firstChild?.textContent || 'Melding').trim().replace(/,$/, '');
        return {
          id,
          caption,
          isEvent: isEventEntry(entry, caption),
          typeId: entry.getAttribute('mission_type_id'),
          lat: parseFloat(entry.getAttribute('latitude')),
          lng: parseFloat(entry.getAttribute('longitude')),
          state: ['red', 'yellow', 'green'].find((s) => panel?.classList.contains(`mission_panel_${s}`)) || 'red',
          missing: missingText ? parseMissingVehicles(missingText) : null,
          // Red bar width (0-100) of the mission: the game counts it DOWN (verified live: 96 → 95 → 94); at 0 the mission is lost
          bar: (() => {
            const el = entry.querySelector(`#mission_bar_${id}`);
            return el?.classList.contains('progress-bar-danger') ? parseFloat(el.style.width) || 0 : null;
          })(),
        };
      });
  }

  const missingCount = (m) => (m.missing ? Object.values(m.missing.missing).reduce((a, b) => a + b, 0) + m.missing.unknown.length : 0);

  /** Nearest own station with a free fire engine, for a coordinate. */
  function nearestFreeEngine(point, stations, vehicles) {
    if (!Number.isFinite(point.lat)) return null;
    const free = new Set(vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isFireEngine(v.vehicle_type)).map((v) => v.building_id));
    return (
      stations
        .filter((s) => free.has(s.id))
        .map((s) => ({ s, km: distanceKm({ latitude: point.lat, longitude: point.lng }, s) }))
        .sort((a, b) => a.km - b.km)[0] || null
    );
  }

  /**
   * Own missions that need you, best first: almost done (1 missing), then not dispatched yet
   * (by credits), then more missing, then the rest. Shared by the priorities list and the worklist.
   */
  function rankOwnMissions(credits) {
    const boost = (m) => (m.isEvent && setting('eventPriority') ? 5e6 : 0); // events expire, so they go first
    const score = (m) => {
      const missing = missingCount(m);
      if (m.isEvent && setting('eventPriority')) return boost(m) + (credits[m.typeId] || 0);
      if (missing === 1) return 3e6 + (credits[m.typeId] || 0);
      if (m.state === 'red') return 2e6 + (credits[m.typeId] || 0);
      if (missing > 1) return 1e6 + (credits[m.typeId] || 0) / missing;
      return credits[m.typeId] || 0;
    };
    return readMissionList('#mission_list')
      .filter((m) => m.state !== 'green' || missingCount(m))
      .sort((a, b) => score(b) - score(a));
  }

  /* ---------- 1 + 2: priorities (own missions) and team radar (shared missions) ---------- */

  async function renderPriorities() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Meldingen beoordelen…</em>';
    (async () => {
      try {
        const [credits, buildings, vehicles] = await Promise.all([loadMissionCredits(), fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
        const stations = buildings.filter((b) => b.building_type === BUILDING.FIRE);
        const row = (m, extra) => {
          const engine = nearestFreeEngine(m, stations, vehicles);
          const div = document.createElement('div');
          div.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin-bottom:4px';
          div.innerHTML = `<span>${{ red: '🔴', yellow: '🟡', green: '🟢' }[m.state]} <b>${escapeHtml(m.caption)}</b>
            <small class="text-muted">· ±${formatCredits(credits[m.typeId] || 0)} cr${engine ? ` · vrije TS ${engine.km.toFixed(1)} km` : ''}${extra ? ` · ${extra}` : ''}</small></span>`;
          const open = document.createElement('a');
          open.href = '#';
          open.className = 'btn btn-xs btn-default';
          open.textContent = 'Open';
          open.addEventListener('click', (e) => {
            e.preventDefault();
            openLightbox(`/missions/${m.id}`);
          });
          div.append(open);
          return div;
        };
        const heading = (text) => {
          const h = document.createElement('div');
          h.style.cssText = 'font-weight:bold;margin:6px 0 3px';
          h.textContent = text;
          return h;
        };
        wrap.innerHTML = '';

        const ranked = rankOwnMissions(credits);
        wrap.append(heading(`🎯 Jouw meldingen (${ranked.length} vragen actie)`));
        if (!ranked.length) wrap.append(Object.assign(document.createElement('em'), { textContent: 'Alles loopt. 👍' }));
        ranked.slice(0, 12).forEach((m) => {
          const missing = missingCount(m);
          wrap.append(row(m, m.isEvent ? '<span class="label label-warning">evenement</span>' + (missing ? ` ${missing} missen` : '') : missing === 1 ? '<span class="label label-success">bijna klaar</span>' : missing ? `${missing} missen` : m.state === 'red' ? 'nog niet gealarmeerd' : ''));
        });

        // Team radar: shared missions near your stations
        const shared = [...readMissionList('#mission_list_alliance'), ...readMissionList('#mission_list_alliance_event')]
          .map((m) => ({ m, engine: nearestFreeEngine(m, stations, vehicles) }))
          .filter((x) => x.engine && x.engine.km <= 15)
          .sort((a, b) => (credits[b.m.typeId] || 0) - (credits[a.m.typeId] || 0));
        wrap.append(heading(`🤝 Teamhulp dichtbij (${shared.length}, ≤15 km)`));
        if (!shared.length) wrap.append(Object.assign(document.createElement('em'), { textContent: 'Geen gedeelde meldingen in de buurt.' }));
        shared.slice(0, 8).forEach((x) => wrap.append(row(x.m, missingCount(x.m) ? `${missingCount(x.m)} missen` : '')));

        // 3: stuck vehicles
        const stuck = findStuckVehicles(vehicles);
        if (stuck.length) {
          wrap.append(heading(`⚠️ Vergeten voertuigen (${stuck.length})`));
          stuck.forEach((s) => {
            const div = document.createElement('div');
            div.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin-bottom:4px';
            div.innerHTML = `<span><b>${escapeHtml(s.vehicle.caption)}</b> <small class="text-muted">· ${escapeHtml(s.reason)}</small></span>`;
            const open = document.createElement('a');
            open.href = '#';
            open.className = 'btn btn-xs btn-default';
            open.textContent = 'Voertuig';
            open.addEventListener('click', (e) => {
              e.preventDefault();
              openLightbox(`/vehicles/${s.vehicle.id}`);
            });
            div.append(open);
            wrap.append(div);
          });
        }
      } catch (e) {
        console.error('[MKS→HA] Priorities failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Laden mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();
    return wrap;
  }

  /* ---------- 3: vehicles out of service or stuck at a mission ---------- */

  const STUCK_LIMITS = { 6: 30 * 60e3, 4: 3 * 3600e3 }; // status 6 (buiten dienst) > 30 min, status 4 (ter plaatse) > 3 h

  // Longer than this without a look (browser closed, other device): we can't know it stayed put
  const STATUS_GAP_MS = 20 * 60e3;

  /**
   * Tracks since when each vehicle has its current status at its current target (per browser).
   * Restarts when the status or target changes, or after a gap in observation: before, a vehicle seen
   * on scene on day 1 and again on day 13 (at another mission) was reported as "329 hours on scene".
   */
  function trackVehicleStatus(vehicles) {
    const since = extrasRead('status_since_v1', {});
    const now = Date.now();
    const next = {};
    vehicles.forEach((v) => {
      const prev = since[v.id];
      const same =
        prev && prev.fms === v.fms_real && (prev.target ?? null) === (v.target_id ?? null) && now - (prev.seen || prev.ts) < STATUS_GAP_MS;
      next[v.id] = same ? { ...prev, seen: now } : { fms: v.fms_real, target: v.target_id ?? null, ts: now, seen: now };
    });
    extrasWrite('status_since_v1', next);
    return next;
  }

  function findStuckVehicles(vehicles) {
    const since = trackVehicleStatus(vehicles);
    const minutes = (ms) => Math.round(ms / 60e3);
    return vehicles
      .map((v) => {
        const limit = STUCK_LIMITS[v.fms_real];
        // "On scene" without a mission is a leftover status of the API (the vehicle shows as at station): not stuck.
        // Planned exercises ("Oefening brandweer") keep vehicles for hours on purpose.
        if (v.fms_real === FMS.AT_MISSION && !v.target_id) return null;
        if (v.fms_real === FMS.AT_MISSION && /^\s*Oefening/i.test(mainDocument().querySelector(`#mission_${v.target_id} .map_position_mover`)?.textContent || '')) return null;
        const age = Date.now() - (since[v.id]?.ts || Date.now());
        if (!limit || age < limit) return null;
        const reason =
          v.fms_real === FMS.NOT_AVAILABLE
            ? `${minutes(age)} min buiten dienst (vaak: te weinig personeel of handmatig uitgezet)`
            : `${Math.round(age / 3600e3)} uur ter plaatse — melding vastgelopen of gepland evenement?`;
        return { vehicle: v, reason };
      })
      .filter(Boolean);
  }

  /* ---------- 4: coverage map ---------- */

  /**
   * The game draws its map with Apple MapKit (default, "map_kit") or Leaflet, per player setting.
   * `map` is the provider's own map object in both cases; xy_map.mapProvider says which one.
   */
  function coverageMapKind() {
    const map = unsafeWindow.map;
    if (unsafeWindow.mapkit && typeof map?.addOverlays === 'function' && typeof map?.addAnnotations === 'function') return 'mapkit';
    if (unsafeWindow.L && typeof map?.addLayer === 'function') return 'leaflet';
    return null;
  }

  let coverage = null; // { kind, layer } (Leaflet) or { kind, overlays, annotations } (MapKit)
  function clearCoverage() {
    const map = unsafeWindow.map;
    if (coverage?.kind === 'leaflet') map?.removeLayer?.(coverage.layer);
    if (coverage?.kind === 'mapkit') {
      map?.removeOverlays?.(coverage.overlays);
      map?.removeAnnotations?.(coverage.annotations);
    }
    coverage = null;
  }

  async function updateCoverageMap() {
    const kind = coverageMapKind();
    if (!setting('coverageMap') || !kind) return clearCoverage();
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const stations = buildings
      .filter((b) => b.building_type === BUILDING.FIRE)
      .map((b) => {
        const engines = vehicles.filter((v) => v.building_id === b.id && isFireEngine(v.vehicle_type));
        const free = engines.filter((v) => FREE_FMS.has(v.fms_real)).length;
        const color = !engines.length ? '#757575' : free === 0 ? '#d32f2f' : free < engines.length ? '#f9a825' : '#2e7d32';
        return { b, free, total: engines.length, color, tip: `${b.caption.trim()}: ${free}/${engines.length} TS vrij` };
      });
    clearCoverage();
    const map = unsafeWindow.map;

    if (kind === 'leaflet') {
      const L = unsafeWindow.L;
      const layer = L.layerGroup().addTo(map);
      stations.forEach((s) =>
        L.circleMarker([s.b.latitude, s.b.longitude], { radius: 9, color: s.color, weight: 3, fillOpacity: 0.15, interactive: true })
          .bindTooltip(s.tip)
          .addTo(layer)
      );
      coverage = { kind, layer };
      return;
    }

    // MapKit: a ring around the station (drawn below the game's icons) plus a "free/total" badge
    const mk = unsafeWindow.mapkit;
    const overlays = [];
    const annotations = [];
    stations.forEach((s) => {
      const at = new mk.Coordinate(s.b.latitude, s.b.longitude);
      overlays.push(
        new mk.CircleOverlay(at, 900, {
          enabled: false,
          style: new mk.Style({ strokeColor: s.color, lineWidth: 3, fillColor: s.color, fillOpacity: 0.15 }),
        })
      );
      const badge = document.createElement('div');
      badge.textContent = `${s.free}/${s.total}`;
      badge.title = s.tip;
      badge.style.cssText = `font:bold 11px/1 sans-serif;color:#fff;background:${s.color};border-radius:8px;padding:2px 5px;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.4)`;
      annotations.push(new mk.Annotation(at, () => badge, { enabled: false, anchorOffset: new DOMPoint(22, -22), displayPriority: 1000 }));
    });
    map.addOverlays(overlays);
    map.addAnnotations(annotations);
    coverage = { kind, overlays, annotations };
  }

  /* ---------- 5: report ---------- */

  function recordCompletion(typeId) {
    const entries = extrasRead('completed_v1', []);
    const ev = eventTypeEnds.get(String(typeId)) || null; // set for event missions: lets the task panel compare with the game's counter
    entries.push({ ts: Date.now(), typeId: typeId || null, ...(ev ? { ev } : {}) });
    extrasWrite('completed_v1', entries.filter((e) => Date.now() - e.ts < 30 * 86400e3));
  }

  /** Credit snapshots every run (max one per 15 min), kept 30 days. */
  async function snapshotCredits() {
    const snaps = extrasRead('credit_snaps_v1', []);
    if (snaps.length && Date.now() - snaps[snaps.length - 1].ts < 15 * 60e3) return snaps;
    const credits = await fetchJson('/api/credits');
    snaps.push({ ts: Date.now(), total: credits.credits_user_total });
    const kept = snaps.filter((s) => Date.now() - s.ts < 30 * 86400e3);
    extrasWrite('credit_snaps_v1', kept);
    return kept;
  }

  async function renderReport(balance, stationCount) {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Rapport maken…</em>';
    (async () => {
      try {
        const [snaps, credits, catalog] = await Promise.all([snapshotCredits(), fetchJson('/api/credits', { fresh: true }), loadMissionCredits()]);
        const startOfDay = new Date().setHours(0, 0, 0, 0);
        const earnedSince = (from) => {
          const first = snaps.find((s) => s.ts >= from);
          return first ? credits.credits_user_total - first.total : null;
        };
        const completed = extrasRead('completed_v1', []);
        const countSince = (from) => completed.filter((e) => e.ts >= from).length;
        const today = earnedSince(startOfDay);
        const week = earnedSince(Date.now() - 7 * 86400e3);
        const trackedDays = snaps.length ? Math.max(1, (Date.now() - snaps[0].ts) / 86400e3) : 0;
        const perDay = week !== null && trackedDays ? week / Math.min(7, trackedDays) : null;
        const nextStation = stationBuildPrice(stationCount, true);

        // Best paying mission types you completed (average credits from the game)
        const byType = {};
        completed.forEach((e) => e.typeId && (byType[e.typeId] = (byType[e.typeId] || 0) + 1));
        const names = Object.fromEntries((await loadMissionCatalog()).map((t) => [String(t.id), t.name]));
        const top = Object.entries(byType)
          .map(([id, n]) => ({ name: names[id] || `type ${id}`, n, total: n * (catalog[id] || 0) }))
          .sort((a, b) => b.total - a.total)
          .slice(0, 5);
        const fmt = (n) => (n === null ? '<span class="text-muted">nog geen meting</span>' : formatCredits(n));
        wrap.innerHTML = `
          <table class="table table-condensed" style="margin:0;background:transparent">
            <tr><td>Vandaag</td><td><b>${fmt(today)}</b> cr · ${countSince(startOfDay)} meldingen afgerond</td></tr>
            <tr><td>7 dagen</td><td><b>${fmt(week)}</b> cr · ${countSince(Date.now() - 7 * 86400e3)} meldingen${
          perDay !== null ? ` · ±${formatCredits(perDay)} per dag` : ''
        }</td></tr>
            <tr><td>Volgende post</td><td>${formatCredits(nextStation)} (klein) · saldo ${formatCredits(balance)}${
          perDay > 0 && balance < nextStation ? ` · ±${Math.ceil((nextStation - balance) / perDay)} dag(en) sparen` : ''
        }</td></tr>
            <tr><td>Tekorten (7 d)</td><td id="mks-shortage-overview"><em>laden…</em></td></tr>
          </table>
          ${
            top.length
              ? `<small><b>Best betaald (30 d):</b> ${top.map((t) => `${escapeHtml(t.name)} ${t.n}× (±${formatCredits(t.total)})`).join(' · ')}</small>`
              : '<small class="text-muted">Afgeronde meldingen worden vanaf nu bijgehouden.</small>'
          }`;
        renderShortageOverview(wrap.querySelector('#mks-shortage-overview')).catch(() => {
          wrap.querySelector('#mks-shortage-overview').textContent = Object.entries(shortageStats()).map(([cat, st]) => `${shortageLabel(cat)} ${st.missions}×`).join(', ') || 'geen';
        });
      } catch (e) {
        console.error('[MKS→HA] Report failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Rapport mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();
    return wrap;
  }

  /* ---------- 6 + 7: automations ---------- */

  async function autoClaimTasks() {
    const claimable = (await loadTasks()).filter((t) => t.claimable);
    for (const task of claimable) await claimTask(task.form);
    if (claimable.length) showToast(`🎁 ${claimable.length} taak/taken automatisch geclaimd: ${claimable.map((t) => escapeHtml(t.title)).join(', ')}`);
  }

  /** Restarts 3 days of recruitment at stations whose recruitment ended while they still lack crew. */
  async function autoHire() {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles')]);
    const stations = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && !b.hiring_phase);
    if (!stations.length) return;
    const fireStation = stations.find((s) => s.building_type === BUILDING.FIRE) || stations[0];
    const typeInfo = await loadVehicleTypeInfo(fireStation.id).catch(() => ({}));
    const started = [];
    for (const s of stations) {
      const crewNeeded = vehicles
        .filter((v) => v.building_id === s.id)
        .reduce((n, v) => n + (v.max_personnel_override || typeInfo[v.vehicle_type]?.maxCrew || CREW_PER_VEHICLE[s.building_type] || 0), 0);
      // Fire posts keep a minimum of 10 for the game; police and ambulance only need a crew for each vehicle
      const wanted = s.building_type === BUILDING.FIRE ? Math.max(MIN_STATION_PERSONNEL, crewNeeded) : crewNeeded;
      if (s.personal_count >= wanted) continue;
      if (await startHiring(s.id, 3)) started.push(`${s.caption.trim().replace(`${CONFIG.vru.prefix} `, '')} (${s.personal_count}/${crewNeeded})`);
    }
    if (started.length) showToast(`👥 Werving gestart (3 dagen, alle posten): ${started.map(escapeHtml).join(', ')}`);
  }

  /** Background loop on the main page: map, stuck-vehicle warnings, report snapshots, automations. */
  function startExtras() {
    const warned = new Set();
    const tick = async (run) => {
      try {
        await run();
      } catch (e) {
        console.error('[MKS→HA] Extras', e);
      }
    };
    const everyMinute = () =>
      tick(async () => {
        if (document.hidden) return; // nobody is looking: no map redraw, no extra requests
        await updateCoverageMap();
        if (setting('stuckWarnings')) {
          const stuck = findStuckVehicles(await fetchJson('/api/vehicles'));
          const fresh = stuck.filter((s) => !warned.has(s.vehicle.id));
          fresh.forEach((s) => warned.add(s.vehicle.id));
          if (fresh.length) showToast(`⚠️ Vergeten voertuig(en): ${fresh.map((s) => `${escapeHtml(s.vehicle.caption)} — ${escapeHtml(s.reason)}`).join('<br>')}`);
        }
      });
    const everyTenMinutes = () =>
      tick(async () => {
        await snapshotCredits();
        if (setting('autoClaimTasks')) await autoClaimTasks();
        if (setting('autoHire')) await autoHire();
      });
    trackedInterval('Kaart en waarschuwingen', everyMinute, 60e3, 8000);
    trackedInterval('Rapport en automatiseringen', everyTenMinutes, 10 * 60e3, 20000);
    // Vehicle status changes: refresh the map soon after
    let mapRefresh = null;
    const original = unsafeWindow.radioMessage;
    if (typeof original === 'function') {
      unsafeWindow.radioMessage = function (...args) {
        clearTimeout(mapRefresh);
        mapRefresh = setTimeout(() => tick(updateCoverageMap), 3000);
        return original.apply(this, args);
      };
    }
  }

  /* ---------- Settings section in the VRU panel ---------- */



  /* ------------------------------------------------------------------ */
  /* Specialists: discover, register and give each a home station        */
  /* ------------------------------------------------------------------ */

  const SPECIALIST_REGISTER_KEY = 'mks_specialists_v1';

  // VRU head office (Archimedeslaan, Utrecht): AGS, HOvD and the communication adviser are based here, not at a post
  const VRU_HQ = { latitude: 52.0866, longitude: 5.1683 };

  /**
   * Where the real VRU keeps each specialist (Brandbase regio 09, Nov 2026). `posts` = station codes,
   * `hq` = head office (the game needs a fire station: the own post closest to it).
   */
  const VRU_SPECIALIST_HOMES = [
    { typeIds: [153, 154], match: /riet|thatch|\bDB-RI\b|\bRIA\b/i, posts: ['06', '37', '58', '61'], real: 'Rietdak Brandbestrijdingsteamvoertuig' },
    { typeIds: [155, 156], match: /veetakel|livestock|\bDB-VI\b|\bVIA\b/i, posts: ['21', '23', '29'], real: 'Veetakel Installatie' },
    { typeIds: [31], match: /commando|\bCO\b/i, posts: ['01', '18'], real: 'Commandovoertuig Multi CoPI' },
    { typeIds: [5], match: /adembescherming|\bAB\b/i, posts: ['07', '44', '64'], real: 'Adembeschermingshaakarmbak' },
    { typeIds: [24], match: /gevaarlijke\s*stoffen|\bAGS\b/i, hq: true, real: 'AGS West/Oost (hoofdkantoor)' },
    { typeIds: [19], match: /hoofd\s*officier|\bHOvD\b/i, hq: true, real: 'HOvD West/Oost (hoofdkantoor)' },
    { typeIds: [56], match: /voorlicht|communicatie|\bVL\b/i, hq: true, real: 'Communicatieadviseur CoPI (hoofdkantoor)' },
    { typeIds: [68], match: /schuim|\bSB\b/i, posts: ['18'], real: 'Schuimblusvoertuig' },
    // "brush" = the game's key for nature fire vehicles (TST-NB / NBV)
    { typeIds: [12, 14, 15], match: /brush|natuurbrand|\bNBV?\b/i, posts: ['01', '03', '07', '10', '22', '30', '31', '32', '33', '35', '50', '51', '52', '53', '54', '55', '64', '66'], real: 'Natuurbrandbestrijdingsvoertuig (NBV)' },
    // Brandbase regio 09 (Nov 2026): Brandweervaartuig middel/klein (BRV) at Bunschoten, Vinkeveen, Breukelen, Vianen; no blusrobot in the VRU
    { match: /blusboot|brandweervaartuig|\bBRV\b|fire_boat/i, posts: ['04', '14', '36', '57'], real: 'Brandweervaartuig (BRV)' },
    // Brandbase 09-9017 "Verkenningsvoertuig TDV-WO": one, regional (09-80), not at a post
    { typeIds: [11], match: /verkenningseenheid|\bDB-VEB\b|\bVEB\b/i, hq: true, real: 'Verkenningseenheid VEB (09-9017, regionaal)' },
    // Droneteams / TDV are regional (09-80), not at a post: the game needs a fire station
    { match: /drone|\bTDV\b|verkenningsteam/i, hq: true, real: 'Droneteam / TDV (regionaal)' },
    { typeIds: [139], match: /\bTS-BO\b|basis\s*ontsmet/i, posts: ['45', '60'], real: 'Basis Ontsmetting (TS-BO)' },
    { typeIds: [142], match: /\bTS-GO\b|grootschalige\s*ontsmet/i, posts: ['55'], real: 'Grootschalige Ontsmetting (TS-GO)' },
    { typeIds: [33], match: /waterongeval|duik/i, posts: ['01', '04', '13', '39', '44', '59'], real: 'Waterongevallen' },
  ];

  const vruHomeOf = (name, typeId) =>
    VRU_SPECIALIST_HOMES.find((h) => (typeId != null && h.typeIds?.includes(typeId)) || h.match.test(name)) || null;

  const readSpecialistRegister = () => {
    try {
      return JSON.parse(localStorage.getItem(SPECIALIST_REGISTER_KEY) || '{}');
    } catch (e) {
      return {};
    }
  };

  /** Shop vehicle whose name shares a word (≥ 3 letters) with `name`: "DB-RI of RIA" → the rietkap vehicle. */
  function shopMatch(name, typeInfo) {
    // Known specialists first (by name → type id): "DB-RI of RIA" must never match "Mate-ria-alvoertuig"
    const known = vruHomeOf(name, null)?.typeIds?.find((id) => typeInfo?.[id]);
    if (known != null) return { typeId: Number(known), ...typeInfo[known] };
    const words = name.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 3 && !['van', 'een', 'het', 'met'].includes(w));
    const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Whole words only: a substring match let "RIA" hit "Materiaalvoertuig" (GM-ICB)
    const hit = Object.entries(typeInfo || {}).find(([, t]) => words.some((w) => new RegExp(`(^|[^a-z0-9])${esc(w)}($|[^a-z0-9])`).test(t.name?.toLowerCase() || '')));
    return hit ? { typeId: Number(hit[0]), ...hit[1] } : null;
  }

  /**
   * Home station for a specialist:
   * 1. the real VRU posts (Brandbase): a built one, closest to where you missed it; head-office
   *    specialists → your post closest to the head office; VRU posts not built yet → temporary home;
   * 2. otherwise the own station closest to where you missed it (average of those missions),
   *    preferring stations that already have people with the needed education;
   * 3. no locations yet: the station with trained people, else none.
   */
  // Fire-station extensions that unlock vehicles in the shop (ids + prices read live from the building page, Dec 2026).
  // Rietkap / Veetakels / Blusrobot (26-28) are handled by the development plan's own extension steps.
  const STATION_EXTENSIONS = [
    { typeId: 6, name: 'Waterongevallenbestrijding', price: 400000, match: /waterongeval|duik|\bWO\b/i, vehicleTypeIds: [33], labels: ['WO', 'WOA', 'PM-OR', 'TS-OR'] },
    { typeId: 8, name: 'Vliegtuigbrandbestrijding', price: 400000, match: /vliegtuig|crashtender/i, vehicleTypeIds: [], labels: ['CT', 'AFO/OSC'] },
    { typeId: 13, name: 'Schuimblussing', price: 150000, match: null, vehicleTypeIds: [], labels: ['SB', 'SBA', 'SBH'] },
    { typeId: 14, name: 'Signalisatie', price: 150000, match: null, vehicleTypeIds: [], labels: ['DA-SIG'] },
    // Not the plain NB / TST-NB engines (those need no extension), only the nature-fire specials
    { typeId: 15, name: 'Natuurbrandbestrijding', price: 100000, match: /handcrew|DA-LA-NB|VW-NB|\bNBH\b/i, vehicleTypeIds: [], labels: ['DB-HANDCREW', 'DA-LA-NB', 'VW-NB', 'NBH'] },
    { typeId: 16, name: 'Urban Search and Rescue', price: 150000, match: /USAR|speurhond/i, vehicleTypeIds: [], labels: ['DB-USAR', 'TS-USAR', 'VW-USAR', 'DM-USAR', 'QUAD-USAR', 'DB-SPEURHONDEN'] },
    { typeId: 17, name: 'Specialisme Technische Hulpverlening', price: 150000, match: null, vehicleTypeIds: [], labels: ['TS-STH', 'HVH-STH'] },
    { typeId: 20, name: 'Verzorgingseenheid', price: 150000, match: null, vehicleTypeIds: [], labels: ['DB-VZ', 'VZH'] },
    { typeId: 21, name: 'Arbeidshygiëne', price: 150000, match: null, vehicleTypeIds: [], labels: ['DB-AH', 'VZH-AH'] },
    { typeId: 22, name: 'Team Digitale Verkenning', price: 100000, match: null, vehicleTypeIds: [], labels: ['DB-TDV'] },
    { typeId: 23, name: 'Industriële Brandbestrijding', price: 150000, match: null, vehicleTypeIds: [], labels: ['SB-BA', 'SB-IB', 'AS', 'TS-IB'] },
    { typeId: 24, name: 'Incidentbestrijding Gevaarlijke Stoffen', price: 200000, match: null, vehicleTypeIds: [], labels: ['GSH', 'DB-GS', 'GPH', 'DB-GP', 'BOH-DC', 'TS-BO', 'DB-BO', 'GOH-DC', 'TS-GO', 'DB-GO'] },
    { typeId: 25, name: 'Incidentenbestrijding spoor', price: 250000, match: null, vehicleTypeIds: [], labels: ['DB-ICB', 'OVD-ICB', 'VW-VZ-ICB', 'HA-ICB', 'GM-ICB', 'HSH-ICB', 'VW-HS', 'BM-VTHS', 'TS-SPOOR'] },
  ];

  /** Vehicle label as the shop names it ("WO Waterongevallenvoertuig" → "WO"), upper case, one kind of dash. */
  const normVehicleLabel = (s) => (String(s || '').trim().match(/^\S+(?:\s\([^)]*\))?/)?.[0] || '').toUpperCase().replace(/[–‐-]/g, '-');

  /** The station extension a vehicle (label, name and/or type id) needs, or null. */
  function extensionForVehicle(sp) {
    const names = [sp.label, sp.name, sp.info?.name].filter(Boolean);
    const norm = new Set(names.flatMap((n) => [normVehicleLabel(n), normVehicleLabel(n).replace(/\s*\(.*$/, '')]));
    const typeId = sp.typeId ?? sp.shop?.typeId;
    return (
      STATION_EXTENSIONS.find(
        (e) => (e.match && names.some((n) => e.match.test(n))) || (typeId != null && e.vehicleTypeIds.includes(typeId)) || e.labels.some((l) => norm.has(l))
      ) || null
    );
  }

  /** The station extension this specialist still needs at `station` (null when it has it, or needs none). */
  function stationExtensionNeeded(sp, station) {
    const ext = extensionForVehicle(sp);
    if (!ext) return null;
    const have = (station.extensions || []).find((e) => e.type_id === ext.typeId);
    if (!have) return ext;
    // Bought but still being built (`available: false`, ready at `available_at`): paid already, but not usable yet
    return have.available === false ? { ...ext, price: 0, pendingAt: have.available_at || true } : null;
  }

  /**
   * Home for a specialist, taking the extension into account: a post that already HAS the extension costs nothing
   * (preferred over a VRU post that still has to pay for it); otherwise the home keeps the extension price.
   */
  function specialistHome(sp, stations, stationRows) {
    const base = specialistHomeBase(sp, stations, stationRows);
    const ext = base.extension || extensionForVehicle(sp);
    if (!ext) return base;
    const has = (st) => (st.extensions || []).some((e) => e.type_id === ext.typeId);
    if (base.station && has(base.station)) return { ...base, extension: null };
    const ready = stations.filter(has);
    if (ready.length) {
      const from = base.station || ready[0];
      const pick = [...ready].sort((a, b) => distanceKm(from, a) - distanceKm(from, b))[0];
      return { station: pick, vru: false, extension: null, why: `${pick.caption.trim().replace(`${CONFIG.vru.prefix} `, '')} heeft de uitbreiding ${ext.name} al (bespaart ${formatCredits(ext.price)})` };
    }
    return { ...base, extension: ext };
  }

  function specialistHomeBase({ name, at = [], education, shop }, stations, stationRows) {
    const centre = at.length
      ? { latitude: at.reduce((n, p) => n + p.lat, 0) / at.length, longitude: at.reduce((n, p) => n + p.lng, 0) / at.length }
      : null;
    const extension = PLAN_EXTENSIONS.find((ext) => ext.match.test(name)) || null;
    const vru = vruHomeOf(name, shop?.typeId);
    const short = (st) => st.caption.trim().replace(`${CONFIG.vru.prefix} `, '');
    if (vru?.hq) {
      const best = stations.map((st) => ({ st, km: distanceKm(VRU_HQ, st) })).sort((a, b) => a.km - b.km)[0];
      if (best)
        return { station: best.st, vru: true, extension, why: `VRU: ${vru.real}; jouw post het dichtst bij het hoofdkantoor (${best.km.toFixed(1)} km)` };
    }
    if (vru?.posts) {
      const all = vru.posts.map((c) => `09-${c}`).join(', ');
      const built = vru.posts.map((c) => stations.find((b) => new RegExp(`09-${c}\\b`).test(b.caption))).filter(Boolean);
      if (built.length) {
        // Several VRU posts built: the one closest to where you missed it
        const pick = centre ? built.sort((a, b) => distanceKm(centre, a) - distanceKm(centre, b))[0] : built[0];
        return {
          station: pick,
          vru: true,
          extension,
          why: `VRU: ${vru.real} op ${all}${built.length > 1 ? `; ${short(pick)} ligt het dichtst bij je gemiste meldingen` : ''}`,
        };
      }
      // None of its VRU posts built yet: temporary home closest to where you missed it
      const temp = centre && stations.map((st) => ({ st, km: distanceKm(centre, st) })).sort((a, b) => a.km - b.km)[0];
      return {
        station: temp?.st || null,
        vru: false,
        extension,
        posts: vru.posts,
        why: `VRU: ${vru.real} op ${all} (nog niet gebouwd)${temp ? `; tijdelijk ${short(temp.st)}, ${temp.km.toFixed(1)} km van je gemiste meldingen` : ''}`,
      };
    }
    const trainedAt = (st) => {
      if (!education) return 0;
      const row = stationRows?.find((r) => r.station.id === st.id);
      return row?.perEducation?.[education] || 0;
    };
    if (centre) {
      const ranked = stations
        .map((st) => ({ st, km: distanceKm(centre, st), trained: trainedAt(st) }))
        // A station with trained people within 5 km extra beats the closest one without
        .sort((a, b) => a.km - (a.trained ? 5 : 0) - (b.km - (b.trained ? 5 : 0)));
      const best = ranked[0];
      if (best)
        return {
          station: best.st,
          why: `dichtst bij je ${at.length} gemiste melding(en), ${best.km.toFixed(1)} km${best.trained ? `, ${best.trained} opgeleid` : ''}`,
        };
    }
    const trained = stations.map((st) => ({ st, n: trainedAt(st) })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0];
    return trained ? { station: trained.st, why: `${trained.n} opgeleid` } : { station: null, why: 'nog geen locaties: speel even door' };
  }

  /** People trained in a long education name ("Specialist Rietdakbrandbestrijder"); null when the vehicle needs none. */
  function trainedCount(data, education) {
    if (!education) return null;
    const key = data.keyOf ? data.keyOf(education) : null;
    return key ? (data.people || []).filter((p) => p.keys.includes(key)).length : 0; // key unknown = nobody has it yet
  }

  /**
   * All specialists worth knowing about:
   * - missed: asked for in your missions while you had none (14 days, with locations);
   * - unlocked: specialist vehicles the game lets you buy that unlock fire missions (catalog).
   * Every kind is registered (first/last seen, advised home) so new ones stand out.
   */
  function collectSpecialists(data, buildings, vehicles) {
    const stations = buildings.filter((b) => b.building_type === BUILDING.FIRE);
    const register = readSpecialistRegister();
    const now = Date.now();
    const list = [];

    Object.entries(notOwnedDetails()).forEach(([name, d]) => {
      const shop = shopMatch(name, data.typeInfo);
      list.push({ name, missions: d.missions, at: d.at, shop, education: shop?.education || null, source: 'missed' });
    });
    (data.specialtyRows || [])
      .filter((sp) => sp.unlocked?.length && sp.info?.name)
      .forEach((sp) => {
        const dupe = list.find((x) => x.shop?.typeId === sp.typeId);
        if (dupe) {
          dupe.unlocked = sp.unlocked.length;
          return;
        }
        list.push({
          name: sp.label,
          missions: 0,
          at: [],
          shop: { typeId: sp.typeId, ...sp.info },
          education: sp.info.education || null,
          unlocked: sp.unlocked.length,
          source: 'unlocked',
        });
      });

    // Specialist vehicles you already own that need an education (e.g. DB-RI): untrained crew = a vehicle that stays home
    (data.specialistVehicles || []).forEach(({ vehicle, info }) => {
      if (list.some((x) => x.shop?.typeId === vehicle.vehicle_type)) return;
      list.push({ name: info.name, missions: 0, at: [], shop: { typeId: vehicle.vehicle_type, ...info }, education: info.education, source: 'owned' });
    });

    // Basic vehicles every post has in the VRU layout (OvD, TS, AL, HV…) are not specialists,
    // unless the VRU keeps them at specific posts (AB, NB, waterongevallen…)
    const baseTypes = new Set(Object.values(VRU_STATIONS).flatMap(([, vehiclesRef]) => vehiclesRef.map(([, t]) => t)));
    for (let i = list.length - 1; i >= 0; i--) {
      const typeId = list[i].shop?.typeId;
      if (typeId != null && baseTypes.has(typeId) && !vruHomeOf(list[i].name, typeId)) list.splice(i, 1);
    }

    list.forEach((sp) => {
      const vru = vruHomeOf(sp.name, sp.shop?.typeId);
      if (vru && /brush/i.test(sp.name)) sp.name = 'NB (natuurbrandvoertuig, spelcode "brush")';
      const typeId = sp.shop?.typeId ?? vru?.typeIds?.[0];
      // All types of the same specialist count as owned (DB-RI + its RIA trailer)
      const typeIds = [...new Set([...(sp.shop?.typeId != null ? [sp.shop.typeId] : []), ...(vru?.typeIds || [])])];
      sp.ownedAt = vehicles.filter((v) => typeIds.includes(v.vehicle_type)).map((v) => stations.find((s) => s.id === v.building_id)).filter(Boolean);
      sp.home = specialistHome(sp, stations, data.stationRows);
      sp.allowed = !sp.shop?.minStations || sp.shop.minStations <= stations.length;
      sp.trained = trainedCount(data, sp.education);
      Object.assign(sp, specialistReadiness(sp));
      const reg = register[sp.name] || { firstSeen: now };
      sp.isNew = now - reg.firstSeen < 3 * 86400e3;
      register[sp.name] = { ...reg, lastSeen: now, typeId: typeId ?? null, home: sp.home.station?.caption?.trim() || reg.home || null };
    });
    try {
      localStorage.setItem(SPECIALIST_REGISTER_KEY, JSON.stringify(register));
    } catch (e) {
      /* best-effort */
    }
    // What can be done now first (nothing blocks it), then most missed, then most missions unlocked
    return list.sort((a, b) => Number(b.ready) - Number(a.ready) || b.missions - a.missions || (b.unlocked || 0) - (a.unlocked || 0));
  }

  /**
   * Can this specialist be bought AND used now? Looks at everything that has to be in place: the post's extension
   * (price), the education (trained people, at least the minimum crew), the post count the shop asks for, and the
   * vehicle price itself. `steps` lists what comes first; `totalCost` adds up the credits of all of it. Pure.
   */
  function specialistReadiness(sp) {
    const steps = [];
    let totalCost = 0;
    if (sp.ownedAt?.length && !(sp.education && !sp.trained)) return { ready: true, steps, totalCost };
    if (!sp.allowed) steps.push(`pas vanaf ${sp.shop.minStations} posten`);
    if (sp.home?.extension && !sp.ownedAt?.length) {
      steps.push(`uitbreiding ${sp.home.extension.name} (${formatCredits(sp.home.extension.price)})`);
      totalCost += sp.home.extension.price;
    }
    const crew = Math.max(1, sp.shop?.minCrew || 1);
    if (sp.education && (sp.trained || 0) < crew) {
      steps.push(`opleiding ${sp.education}: ${sp.trained || 0}/${crew} opgeleid`);
    }
    if (!sp.ownedAt?.length && sp.shop?.price) totalCost += sp.shop.price;
    return { ready: steps.length === 0, steps, totalCost };
  }

  /** Every education the vehicle shop asks for: which vehicles need it, how many you own, how many people are trained. */
  /**
   * Trained people without a car on their post. The car goes where the real VRU keeps it (Brandbase) first;
   * only without a VRU place do we fall back to the post with the most idle trained people.
   */
  function renderIdleTrained(data) {
    const wrap = document.createElement('div');
    if (!data.idleTrained?.length) return wrap;
    wrap.innerHTML = '<div style="margin-top:8px"><b>🎓 Opgeleid personeel zonder auto op de post</b></div>';
    data.idleTrained.forEach(({ education, types, owned, posts }) => {
      const eduKey = data.keyOf ? data.keyOf(education) : null;
      const trainedAt = (st) => (eduKey ? data.people.filter((p) => p.buildingId === st.id && p.keys.includes(eduKey)).length : 0);
      // Station extension a post still needs for any of these vehicles (null = none, or it has it)
      const needExt = (st) => types.map((t) => stationExtensionNeeded({ name: t.name, typeId: t.typeId }, st)).find(Boolean) || null;
      // Real VRU place per vehicle type; "open" = no such car there yet
      const placed = types
        .map((t) => ({ t, home: specialistHome({ name: t.name, education, shop: { typeId: t.typeId } }, data.stations, data.stationRows) }))
        .filter((x) => x.home.station && x.home.vru)
        .map((x) => ({ ...x, has: data.vehicles.some((v) => v.vehicle_type === x.t.typeId && v.building_id === x.home.station.id) }));
      const open = placed.find((x) => !x.has);
      let target;
      let advice;
      if (open) {
        target = open.home.station;
        const here = trainedAt(target);
        advice = `📍 VRU-plek: <b>${shortPost(target.caption)}</b> (${escapeHtml(open.home.why)}). ${
          here ? `${here} opgeleid op die post.` : 'Daar is nog niemand opgeleid: verplaats of train eerst.'
        }`;
      } else if (placed.length) {
        advice = `✅ Staat al op de VRU-plek (${placed.map((x) => shortPost(x.home.station.caption)).join(', ')}). Deze extra opgeleiden wachten op een tweede auto.`;
      } else {
        // Prefer a post that already has the station extension (WO: Waterongevallenbestrijding, 400.000)
        target = (posts.find((x) => !needExt(x.station)) || posts[0]).station;
        advice = `Geen VRU-plek bekend: een (extra) auto op ${shortPost(target.caption)} is meteen bemand.`;
      }
      const missingExt = target ? needExt(target) : null;
      if (missingExt)
        advice = `${advice.replace(' is meteen bemand.', ' heeft de bemanning.')} ⏳ <b>Eerst de uitbreiding ${escapeHtml(missingExt.name)}</b> (${formatCredits(missingExt.price)}) op deze post: zonder die kun je de auto daar niet kopen.`;
      const abbr = [...new Set(types.map((t) => t.name.split(/\s+/)[0]))];
      const typeText = abbr.slice(0, 4).join(' / ') + (abbr.length > 4 ? ` +${abbr.length - 4}` : '');
      const list = posts.map((x) => `${shortPost(x.station.caption)} (${x.idle})`).join(', ');
      const row = document.createElement('div');
      row.setAttribute('data-mks-specialist', target ? 'opt' : 'ok');
      row.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin:3px 0';
      row.innerHTML = `<span>${target ? '🟡' : '🟢'} <b>${escapeHtml(education)}</b> <small class="text-muted">· ${escapeHtml(typeText)} · ${
        owned ? `${owned}× in bezit` : 'nog geen auto'
      }</small><br><small>Opgeleid zonder auto: ${list}</small><br><small>${advice}</small></span>`;
      if (target) {
        const a = document.createElement('a');
        a.href = '#';
        a.className = 'btn btn-xs btn-default';
        a.textContent = missingExt ? 'Uitbreiding' : 'Winkel';
        if (missingExt) a.className = 'btn btn-xs btn-warning';
        a.addEventListener('click', (e) => {
          e.preventDefault();
          openLightbox(missingExt ? `/buildings/${target.id}` : `/buildings/${target.id}/vehicles/new`);
        });
        row.append(a);
      }
      wrap.append(row);
    });
    return wrap;
  }

  function renderEducationCatalog(data, vehicles) {
    const byEdu = {};
    Object.entries(data.typeInfo || {}).forEach(([typeId, info]) => {
      if (!info.education) return;
      (byEdu[info.education] ||= []).push({ typeId: Number(typeId), name: info.name });
    });
    const rows = Object.entries(byEdu)
      .map(([education, types]) => ({
        education,
        types,
        trained: trainedCount(data, education),
        owned: vehicles.filter((v) => types.some((t) => t.typeId === v.vehicle_type)).length,
      }))
      .sort((a, b) => b.owned - a.owned || b.trained - a.trained || a.education.localeCompare(b.education));
    const details = document.createElement('details');
    details.style.marginTop = '6px';
    details.innerHTML = `<summary><b>🎓 Alle opleidingen in het spel (${rows.length})</b> <small class="text-muted">· ${rows.filter((r) => r.trained).length} heb je opgeleid personeel voor</small></summary>${rows
      .map(
        (r) =>
          `<div><small>${r.trained ? '🟢' : r.owned ? '🔴' : '⚪'} <b>${escapeHtml(r.education)}</b> · ${r.trained} opgeleid · ${r.owned}× voertuig in bezit<br><span class="text-muted">${r.types
            .slice(0, 4)
            .map((t) => escapeHtml(t.name.split(' ')[0]))
            .join(', ')}${r.types.length > 4 ? '…' : ''}</span></small></div>`
      )
      .join('')}`;
    return details;
  }

  async function renderSpecialists() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Specialisten zoeken…</em>';
    (async () => {
      try {
        const [data, buildings, vehicles] = await Promise.all([analysePersonnel(), fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
        const list = collectSpecialists(data, buildings, vehicles);
        if (!list.length) {
          wrap.innerHTML =
            '<small class="text-muted">Nog niets ontdekt. Open meldingen zoals altijd: wat er gevraagd wordt en je niet hebt, komt hier vanzelf te staan.</small>';
          return;
        }
        const short = shortPost;
        wrap.innerHTML = '';
        list.forEach((sp) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin-bottom:6px';
          const owned = sp.ownedAt.length;
          // Action = missed and not owned (or not at its home); option = could unlock missions
          const untrained = sp.education && !sp.trained; // nobody can crew it
          const needsAction = (sp.missions > 0 && !owned) || (owned && untrained) || (sp.missions > 0 && untrained);
          row.dataset.mksSpecialist = needsAction ? 'act' : owned ? 'ok' : 'opt';
          const facts = [];
          if (sp.missions) facts.push(`<b>${sp.missions}× gemist</b> (14 d)`);
          if (sp.unlocked) facts.push(`${sp.unlocked} meldingstype(s)`);
          if (sp.shop && !owned) facts.push(`winkel: ${escapeHtml(sp.shop.name)}${sp.shop.price ? ` (${formatCredits(sp.shop.price)})` : ''}`);
          if (sp.education)
            facts.push(
              `opleiding <i>${escapeHtml(sp.education)}</i>: ${
                sp.trained ? `<b>${sp.trained}</b> opgeleid` : '<b class="text-danger">niemand opgeleid</b> — zie Opleidingen'
              }`
            );
          if (!sp.allowed) facts.push(`pas vanaf ${sp.shop.minStations} posten`);
          if (sp.steps?.length && !(owned && !untrained)) facts.push(`<span class="text-warning">⏳ eerst: ${sp.steps.map(escapeHtml).join(' → ')}</span>`);
          if (sp.totalCost && !owned) facts.push(`totaal ± ${formatCredits(sp.totalCost)}`);
          const home = sp.home.station
            ? `🏠 <b>${short(sp.home.station.caption)}</b> <small class="text-muted">(${escapeHtml(sp.home.why)})</small>`
            : `🏠 <small class="text-muted">${escapeHtml(sp.home.why)}</small>`;
          const have = owned
            ? `✅ ${owned}× in bezit: ${sp.ownedAt.map((s) => short(s.caption)).join(', ')}`
            : needsAction
              ? '❌ niet in je korps'
              : '➖ nog niet in bezit';
          const idle = owned && untrained ? ' <span class="label label-danger" title="Zonder opgeleid personeel rijdt hij niet uit">staat stil</span>' : '';
          row.innerHTML = `<span>${needsAction ? '🔴' : owned ? '🟢' : '⚪'} <b>${escapeHtml(sp.name)}</b>${idle}${
            sp.isNew ? ' <span class="label label-info">nieuw</span>' : ''
          }<br><small>${have} · ${facts.join(' · ')}</small><br><small>${home}</small></span>`;
          const right = document.createElement('span');
          right.style.whiteSpace = 'nowrap';
          // Nothing to buy yet while an extension, education or crew is still missing: only the building (for the extension)
          if (sp.home.station && (sp.ready || sp.home.extension || owned)) {
            const a = document.createElement('a');
            a.href = '#';
            a.className = 'btn btn-xs btn-default';
            a.textContent = sp.home.extension ? 'Gebouw' : 'Winkel';
            const url = sp.home.extension ? `/buildings/${sp.home.station.id}` : `/buildings/${sp.home.station.id}/vehicles/new`;
            a.addEventListener('click', (e) => {
              e.preventDefault();
              if (typeof unsafeWindow.lightboxOpen === 'function') unsafeWindow.lightboxOpen(url);
              else window.open(url, '_blank');
            });
            right.append(a);
          }
          row.append(right);
          wrap.append(row);
        });
        wrap.append(renderIdleTrained(data));
        wrap.append(renderEducationCatalog(data, vehicles));
        const foot = document.createElement('small');
        foot.className = 'text-muted';
        foot.textContent =
          'Gemist = een melding vroeg erom terwijl je er geen had (alarmeerhulp, 14 dagen). Thuiskazerne: echte VRU-indeling (Brandbase regio 09), anders de post het dichtst bij waar je hem miste.';
        wrap.append(foot);
      } catch (e) {
        console.error('[MKS→HA] Specialists failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Specialisten mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Sync: share what the script learned between devices (GitHub Gist)   */
  /* ------------------------------------------------------------------ */

  // One private gist, one JSON file: { v, devices: { <deviceId>: { name, ts, data: { <key>: value } } } }
  const SYNC_FILE = 'meldkamerspel-sync.json';
  const SYNC_REMOTE_TYPES = 'mks_sync_remote_types_v1'; // mission memory of the OTHER devices
  const SYNC_STATUS = 'mks_sync_status_v1';

  /**
   * Keys and how to merge them. `log` keys are keyed by mission id (or are lists of unique events):
   * merging is idempotent, so remote entries are folded into the local copy. Mission memory holds
   * running totals: it is kept per device and only added up when read (memoryTypesMerged).
   */
  const SYNC_KEYS = {
    mks_shortage_v1: 'byId',
    mks_not_owned_v1: 'byId',
    mks_extras_completed_v1: 'events',
    mks_extras_credit_snaps_v1: 'events',
    mks_specialists_v1: 'register',
    mks_mem_types_v1: 'perDevice',
  };

  const syncConfig = () => ({ token: GM_getValue('syncToken', ''), gistId: GM_getValue('syncGistId', '') });

  function syncDeviceId() {
    let id = GM_getValue('syncDevice', '');
    if (!id) {
      id = `d${Math.random().toString(36).slice(2, 10)}`;
      GM_setValue('syncDevice', id);
    }
    return id;
  }

  const syncDeviceName = () =>
    /iphone|ipad|android/i.test(navigator.userAgent) ? 'mobiel' : /windows/i.test(navigator.userAgent) ? 'Windows' : /mac/i.test(navigator.userAgent) ? 'Mac' : 'browser';

  const lsRead = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
    } catch (e) {
      return fallback;
    }
  };
  const lsWrite = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* best-effort */
    }
  };

  /** GitHub API call through Tampermonkey (no CORS limits); resolves with parsed JSON. */
  function githubApi(method, path, token, body) {
    return new Promise((resolve, reject) =>
      GM_xmlhttpRequest({
        method,
        url: `https://api.github.com${path}`,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        data: body ? JSON.stringify(body) : undefined,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            try {
              resolve(JSON.parse(res.responseText || '{}'));
            } catch (e) {
              reject(e);
            }
          } else reject(new Error(`GitHub ${res.status}`));
        },
        onerror: () => reject(new Error('GitHub niet bereikbaar')),
      })
    );
  }

  /** Plain GET through Tampermonkey (the raw file of a gist the API returned truncated). */
  function githubText(url, token) {
    return new Promise((resolve, reject) =>
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: { Authorization: `Bearer ${token}` },
        onload: (res) => (res.status >= 200 && res.status < 300 ? resolve(res.responseText || '') : reject(new Error(`GitHub ${res.status}`))),
        onerror: () => reject(new Error('GitHub niet bereikbaar')),
      })
    );
  }

  /** The API cuts files over 1 MB short (`truncated`): then the full text comes from raw_url. */
  async function gistFileText(file, token) {
    if (!file) return '';
    return file.truncated && file.raw_url ? githubText(file.raw_url, token) : file.content || '';
  }

  const SYNC_MAX_AGE = 45 * 86400e3; // mission logs older than this are dropped, so the file cannot grow without end

  /** Drops entries of an id-keyed log whose `ts` is older than the limit (entries without a time stay). Pure. */
  function pruneById(map = {}, maxAge = SYNC_MAX_AGE, now = Date.now()) {
    return Object.fromEntries(Object.entries(map).filter(([, e]) => !e?.ts || now - e.ts < maxAge));
  }

  /* ---------- merging ---------- */

  /** Logs keyed by mission id: union; same mission on two devices → highest counts, earliest time. */
  function mergeById(a = {}, b = {}) {
    const out = { ...a };
    Object.entries(b).forEach(([id, entry]) => {
      const mine = out[id];
      if (!mine) return (out[id] = entry);
      const pick = (x = {}, y = {}) => {
        const m = { ...x };
        Object.entries(y).forEach(([k, n]) => (m[k] = Math.max(m[k] || 0, n)));
        return m;
      };
      out[id] = {
        ...mine,
        ts: Math.min(mine.ts || Infinity, entry.ts || Infinity),
        ...(mine.cats || entry.cats ? { cats: pick(mine.cats, entry.cats) } : {}),
        ...(mine.names || entry.names ? { names: pick(mine.names, entry.names) } : {}),
        at: mine.at || entry.at || null,
      };
    });
    return pruneById(out);
  }

  /** Event lists ({ ts, … }): union without exact duplicates, sorted, last 30 days. */
  function mergeEvents(a = [], b = []) {
    const seen = new Set();
    return [...a, ...b]
      .filter((e) => {
        const key = JSON.stringify(e);
        if (seen.has(key)) return false;
        seen.add(key);
        return Date.now() - e.ts < 30 * 86400e3;
      })
      .sort((x, y) => x.ts - y.ts);
  }

  /** Specialist register: earliest first seen, latest last seen (with its home). */
  function mergeRegister(a = {}, b = {}) {
    const out = { ...a };
    Object.entries(b).forEach(([name, r]) => {
      const mine = out[name];
      if (!mine) return (out[name] = r);
      const newer = (r.lastSeen || 0) > (mine.lastSeen || 0) ? r : mine;
      out[name] = { ...newer, firstSeen: Math.min(mine.firstSeen || Infinity, r.firstSeen || Infinity) };
    });
    return out;
  }

  /** Mission memory of several devices added up (counts, sums; max for maxima; latest name/time). */
  function addMemoryTypes(...sets) {
    const out = {};
    sets.forEach((types) =>
      Object.entries(types || {}).forEach(([typeId, t]) => {
        const o = (out[typeId] = out[typeId] || { name: t.name, n: 0, usedSum: {}, required: {}, requiredMax: {} });
        o.name = t.name || o.name;
        o.n += t.n || 0;
        Object.entries(t.usedSum || {}).forEach(([k, v]) => (o.usedSum[k] = (o.usedSum[k] || 0) + v));
        Object.entries(t.required || {}).forEach(([k, v]) => (o.required[k] = (o.required[k] || 0) + v));
        Object.entries(t.requiredMax || {}).forEach(([k, v]) => (o.requiredMax[k] = Math.max(o.requiredMax[k] || 0, v)));
        o.last = Math.max(o.last || 0, t.last || 0);
      })
    );
    return out;
  }

  /** Mission memory to READ: this device plus every other synced device. Writes stay local. */
  function memoryTypesMerged() {
    const remote = lsRead(SYNC_REMOTE_TYPES, {});
    return addMemoryTypes(lsRead('mks_mem_types_v1', {}), ...Object.values(remote));
  }

  /** Folds the other devices' data into this browser; returns the remote mission memory per device. */
  function applyRemote(devices, self) {
    const remoteTypes = {};
    Object.entries(devices || {}).forEach(([id, dev]) => {
      if (id === self) return;
      Object.entries(SYNC_KEYS).forEach(([key, how]) => {
        const value = dev.data?.[key];
        if (value === undefined) return;
        if (how === 'perDevice') remoteTypes[id] = value;
        else if (how === 'byId') lsWrite(key, mergeById(lsRead(key, {}), value));
        else if (how === 'events') lsWrite(key, mergeEvents(lsRead(key, []), value));
        else if (how === 'register') lsWrite(key, mergeRegister(lsRead(key, {}), value));
      });
    });
    lsWrite(SYNC_REMOTE_TYPES, remoteTypes);
  }

  /* ---------- sync run ---------- */

  let syncBusy = false;

  /** Download → merge → upload this device's own data. Quietly does nothing without a token. */
  async function syncNow() {
    const { token, gistId } = syncConfig();
    if (!token || syncBusy) return null;
    syncBusy = true;
    try {
      const self = syncDeviceId();
      let id = gistId;
      let doc = { v: 1, devices: {} };
      if (id) {
        const gist = await githubApi('GET', `/gists/${id}`, token);
        const text = await gistFileText(gist.files?.[SYNC_FILE], token);
        try {
          if (text) doc = JSON.parse(text);
        } catch (e) {
          // A damaged file must not block syncing for good: start over, every device uploads its own data again
          console.warn('[MKS→HA] Sync file unreadable, starting a fresh one', e);
          doc = { v: 1, devices: {} };
        }
      }
      applyRemote(doc.devices, self);

      const data = {};
      Object.keys(SYNC_KEYS).forEach((key) => {
        const value = lsRead(key, null);
        if (value !== null) data[key] = SYNC_KEYS[key] === 'byId' ? pruneById(value) : value;
      });
      doc.devices = { ...(doc.devices || {}), [self]: { name: syncDeviceName(), ts: Date.now(), data } };
      const body = { files: { [SYNC_FILE]: { content: JSON.stringify(doc) } } };
      if (id) await githubApi('PATCH', `/gists/${id}`, token, body);
      else {
        const created = await githubApi('POST', '/gists', token, { ...body, public: false, description: 'Meldkamerspel-script: gedeelde leerdata' });
        id = created.id;
        GM_setValue('syncGistId', id);
      }
      const status = { ts: Date.now(), ok: true, devices: Object.values(doc.devices).map((d) => `${d.name} (${new Date(d.ts).toLocaleString('nl-NL')})`) };
      lsWrite(SYNC_STATUS, status);
      log('Synced', status);
      return status;
    } catch (e) {
      console.error('[MKS→HA] Sync failed', e);
      lsWrite(SYNC_STATUS, { ts: Date.now(), ok: false, error: e.message });
      return null;
    } finally {
      syncBusy = false;
    }
  }

  /** Tampermonkey menu: token (gist rights only) and, on the 2nd/3rd device, the gist id of the first. */
  function registerSyncMenu() {
    GM_registerMenuCommand('Synchronisatie instellen (leerdata delen)', async () => {
      const token = window.prompt(
        'GitHub-token met alleen "gist"-rechten (github.com → Settings → Developer settings → Personal access tokens).\nLeeg = synchronisatie uit.',
        GM_getValue('syncToken', '')
      );
      if (token === null) return;
      const gistId = window.prompt(
        'Gist-ID. Op je eerste apparaat leeg laten: het script maakt er een. Op je andere apparaten het ID van het eerste apparaat invullen (staat in VRU-paneel → Instellingen).',
        GM_getValue('syncGistId', '')
      );
      if (gistId === null) return;
      GM_setValue('syncToken', token.trim());
      GM_setValue('syncGistId', gistId.trim());
      const status = token.trim() ? await syncNow() : null;
      window.alert(
        !token.trim()
          ? 'Synchronisatie staat uit.'
          : status
            ? `Gesynchroniseerd. Gist-ID: ${GM_getValue('syncGistId', '')}\nApparaten: ${status.devices.join(', ')}`
            : 'Synchroniseren mislukt: controleer token en gist-ID (F12 → console).'
      );
    });
  }

  /** Every 15 minutes and when the page starts (a few seconds in, so the game loads first). */
  function startSync() {
    if (!syncConfig().token) return;
    setTimeout(syncNow, 5000);
    setInterval(syncNow, 15 * 60e3);
  }

  /** One line for the settings section. */
  function syncStatusText() {
    const { token, gistId } = syncConfig();
    if (!token) return 'Synchronisatie: uit (Tampermonkey-menu → Synchronisatie instellen)';
    const s = lsRead(SYNC_STATUS, null);
    const when = s ? new Date(s.ts).toLocaleString('nl-NL') : 'nog niet';
    return s?.ok
      ? `Synchronisatie: ${when} · gist ${gistId} · apparaten: ${s.devices.join(', ')}`
      : `Synchronisatie: ${s ? `mislukt (${s.error})` : 'wacht op eerste run'} · gist ${gistId || '(nog geen)'}`;
  }

  /* ------------------------------------------------------------------ */
  /* Training queue: what to train next, ready for when a classroom frees */
  /* ------------------------------------------------------------------ */

  const NL_MONTHS = { jan: 0, feb: 1, mrt: 2, apr: 3, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, okt: 9, nov: 10, dec: 11 };

  /** "ma 30 nov 2026 19:33:21 CET" → timestamp (local time of the player's browser); null when unreadable. */
  function parseDutchDate(text) {
    const m = String(text).match(/(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
    if (!m || !(m[2].toLowerCase() in NL_MONTHS)) return null;
    return new Date(Number(m[3]), NL_MONTHS[m[2].toLowerCase()], Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] || 0)).getTime();
  }

  /** Academy page → whether a classroom is free, the running lessons and the price of an extra classroom. */
  function parseAcademyDoc(doc) {
    const lessons = doc.querySelector('#schooling')?.textContent.replace(/\s+/g, ' ').trim() || '';
    const running = [...doc.querySelectorAll('#schooling_running a[href]')]
      .filter((a) => /^\/schoolings\/\d+$/.test(a.getAttribute('href')))
      .map((a) => {
        const cells = [...(a.closest('tr')?.children || [])].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
        return { id: Number(a.getAttribute('href').split('/').pop()), education: a.textContent.trim(), freeSeats: Number(cells[2]) || 0 };
      });
    const ext = doc.querySelector('#ausbauten')?.textContent.replace(/\s+/g, ' ') || '';
    const price = ext.match(/Extra klaslokaal.*?(\d{1,3}(?:\.\d{3})+)\s*Credits/i)?.[1];
    // "Adviseur Gevaarlijke Stoffen (6 dagen)": length of each education, shown by the game when a classroom is free
    const days = {};
    doc.querySelectorAll('#schooling select[name="education_select"] option').forEach((o) => {
      const m = o.textContent.match(/^(.*?)\s*\((\d+) dagen\)/);
      if (m) days[m[1].trim()] = Number(m[2]);
    });
    return {
      days,
      free: !/bezet/i.test(lessons) && lessons.length > 0,
      lessonsText: lessons.slice(0, 200),
      running,
      extraClassroomPrice: price ? Number(price.replace(/\./g, '')) : null,
    };
  }

  /** One running lesson: when it ends and how many people take part. */
  function parseSchoolingDoc(doc) {
    const text = doc.body.textContent.replace(/\s+/g, ' ');
    const rows = [...doc.querySelectorAll('table tr')].filter((r) => r.querySelector('td'));
    return {
      endsAt: parseDutchDate(text.match(/loopt tot ([^.]*?CES?T|[^.]*?\d{2}:\d{2}(?::\d{2})?)/i)?.[1] || ''),
      people: rows.length,
      station: rows[0]?.children[3]?.textContent.trim() || '',
    };
  }

  let academyStateCache = null;
  async function loadAcademyState() {
    if (academyStateCache && Date.now() - academyStateCache.ts < 60e3) return academyStateCache.value;
    const buildings = await fetchJson('/api/buildings');
    const academies = [];
    for (const b of buildings.filter((x) => x.building_type === FIRE_ACADEMY_TYPE)) {
      const info = parseAcademyDoc(await fetchDoc(`/buildings/${b.id}`));
      for (const lesson of info.running) Object.assign(lesson, parseSchoolingDoc(await fetchDoc(`/schoolings/${lesson.id}`)));
      academies.push({ id: b.id, caption: b.caption.trim(), ...info });
    }
    const days = Object.assign({}, ...academies.map((a) => a.days));
    const value = { academies, days };
    academyStateCache = { ts: Date.now(), value };
    return value;
  }

  /**
   * Ordered list of educations worth starting, so they can go into a classroom the moment one is free.
   * Priority: vehicle already owned but nobody trained (it stands idle) → missed missions → unlocked mission types.
   * Educations already running are flagged, not repeated.
   */
  function buildTrainingQueue(specialists, academyState, extensionNeeds = []) {
    const running = new Map();
    (academyState?.academies || []).forEach((a) => a.running.forEach((l) => running.set(l.education, { ...l, academy: a })));
    const fromSpecialists = specialists
      .filter((sp) => sp.education && !sp.trained)
      .map((sp) => {
        const lesson = running.get(sp.education);
        const owned = sp.ownedAt.length > 0;
        return {
          education: sp.education,
          vehicle: sp.name,
          owned,
          missions: sp.missions || 0,
          unlocked: sp.unlocked || 0,
          people: Math.max(1, sp.shop?.minCrew || 1),
          station: sp.home.station || sp.ownedAt[0] || null,
          running: lesson || null,
          days: academyState?.days?.[sp.education] || null,
          score: (owned ? 3000 : 0) + (sp.missions || 0) * 100 + (sp.unlocked || 0) * 10,
        };
      })
    // Extension vehicles (DB-VI…) you do not own yet are not in the specialists list but need the same planning
    const known = new Set(fromSpecialists.map((q) => q.education));
    const fromExtensions = extensionNeeds
      .filter((x) => !known.has(x.education))
      .map((x) => ({
        education: x.education,
        vehicle: x.name,
        owned: false,
        missions: x.missed,
        unlocked: x.count,
        people: Math.max(1, x.minCrew || 1),
        station: null,
        running: running.get(x.education) || null,
        days: academyState?.days?.[x.education] || null,
        score: x.missed * 100 + x.count * 10,
      }));
    return [...fromSpecialists, ...fromExtensions].sort((a, b) => !!a.running - !!b.running || b.score - a.score);
  }

  /** Loads everything the training list needs; shared by the card and the autopilot. */
  async function loadTrainingQueue() {
    const [data, buildings, vehicles, academyState] = await Promise.all([
      analysePersonnel(),
      fetchJson('/api/buildings'),
      fetchJson('/api/vehicles'),
      loadAcademyState(),
    ]);
    data.extensionStats ||= await loadExtensionMissionStats(countFireStations(buildings)).catch(() => ({})); // shared with the plan
    await Promise.all([loadPoliceEducation(buildings, vehicles).catch(() => null), loadAcademies(buildings).catch(() => null)]);
    // One list for fire, police and ambulance: every row is a vehicle you own (or want) that lacks trained people
    const police = trainingNeeds(buildings, vehicles, policeEducation).map((r) => {
      const lesson = (academyStates?.[r.item.cat]?.running || []).find((l) => String(l.name).toLowerCase() === r.item.education.toLowerCase());
      return {
        cat: r.item.cat, education: r.item.education, vehicle: r.item.label, owned: true, missions: 0, unlocked: r.item.demand,
        people: r.missing ?? r.need, station: r.building, running: lesson ? { endsAt: lesson.endsAt } : null, days: null,
        academyNote: academyLine(r.item.cat, academyStates?.[r.item.cat]), noAcademy: !r.academy, score: 3000 + r.item.demand,
      };
    });
    const queue = [...buildTrainingQueue(collectSpecialists(data, buildings, vehicles), academyState, untrainedExtensionNeeds(data, notOwnedStats())), ...police].sort(
      (a, b) => !!a.running - !!b.running || b.score - a.score
    );
    return { queue, buildings, vehicles, academyState, data };
  }

  async function renderTraining() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Opleidingen laden…</em>';
    (async () => {
      try {
        const { queue, buildings, vehicles, academyState, data } = await loadTrainingQueue();
        const short = shortPost;
        const open = (url) => (typeof unsafeWindow.lightboxOpen === 'function' ? unsafeWindow.lightboxOpen(url) : window.open(url, '_blank'));
        const when = (ts) => {
          if (!ts) return 'onbekend';
          const left = ts - Date.now();
          const days = Math.floor(left / 864e5);
          const hours = Math.floor((left % 864e5) / 36e5);
          return `${new Date(ts).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (${
            left <= 0 ? 'nu' : days ? `over ${days}d ${hours}u` : `over ${hours}u`
          })`;
        };
        wrap.innerHTML = '';
        const line = (html, attr, ...buttons) => {
          const r = makeRow(html, ...buttons);
          if (attr) r.dataset.mksTraining = attr;
          wrap.append(r);
        };
        const startButton = (q, buildingsNow) => {
          const a = document.createElement('a');
          a.href = '#';
          a.className = 'btn btn-xs btn-success';
          a.textContent = 'Nu opleiden';
          a.title = 'Start deze les met vrij personeel van de aangegeven post (eigen opleiding: gratis, het personeel is tijdens de les niet inzetbaar)';
          a.addEventListener('click', async (e) => {
            e.preventDefault();
            a.textContent = 'Bezig…';
            const res = await startTraining(q, buildingsNow).catch((err) => ({ ok: false, text: String(err.message || err) }));
            a.textContent = res.ok ? '✅ gestart' : '⚠️ niet gestart';
            a.title = res.text;
            if (!res.ok) showToast(`Opleiding niet gestart: ${res.text}`);
          });
          return a;
        };
        const btn = (label, url) => {
          const a = document.createElement('a');
          a.href = '#';
          a.className = 'btn btn-xs btn-default';
          a.textContent = label;
          a.addEventListener('click', (e) => {
            e.preventDefault();
            open(url);
          });
          return a;
        };

        ['police', 'ambulance'].forEach((cat) => {
          const note = academyLine(cat, academyStates?.[cat]);
          if (note) line(`${cat === 'police' ? '🚔' : '🚑'} <small>${escapeHtml(note)}</small>`);
        });
        if (!academyState.academies.length) {
          line('🏫 <b>Nog geen academie.</b> <small>Bouw er een (Brandweer, Academie) om zelf specialisten op te leiden; de wachtrij hieronder staat dan klaar.</small>');
        }
        academyState.academies.forEach((a) => {
          const first = a.running.map((l) => l.endsAt).filter(Boolean).sort((x, y) => x - y)[0];
          line(
            `🏫 <b>${short(a.caption)}</b><br><small>${
              a.free
                ? '<b class="text-success">Klaslokaal vrij</b>: start nu de eerstvolgende opleiding uit de wachtrij.'
                : `Alle klaslokalen bezet${first ? `: eerstvolgende vrij ${when(first)}` : ''}.`
            }${a.extraClassroomPrice ? ` Extra klaslokaal: ${formatCredits(a.extraClassroomPrice)}.` : ''}</small>`,
            a.free && queue.some((q) => !q.running) ? 'act' : null,
            btn('Academie', `/buildings/${a.id}`)
          );
          a.running.forEach((l) =>
            line(
              `▶️ <b>${escapeHtml(l.education)}</b> <small class="text-muted">· bezig${l.people ? ` · ${l.people} personen${l.station ? ` van ${escapeHtml(l.station.replace(`${CONFIG.vru.prefix} `, ''))}` : ''}` : ''} · klaar ${when(l.endsAt)}</small>`
            )
          );
        });

        if (!queue.length) {
          wrap.append(Object.assign(document.createElement('small'), { className: 'text-muted', textContent: 'Wachtrij leeg: voor alle bekende specialisten is iemand opgeleid. ✅' }));
          wrap.append(renderEducationByStation(data, vehicles, buildings));
          return;
        }
        const h = document.createElement('div');
        h.innerHTML = '<b>Wachtrij: dit opleiden zodra er een klaslokaal vrij is</b>';
        h.style.margin = '8px 0 4px';
        wrap.append(h);
        let n = 0;
        queue.forEach((q) => {
          const why = [
            q.owned ? '<b>voertuig staat al stil</b>' : null,
            q.missions ? `${q.missions}× gemist (14 d)` : null,
            q.unlocked ? `${q.unlocked} meldingstype(s)` : null,
          ].filter(Boolean);
          line(
            `${q.running ? '▶️' : `<b>${++n}.</b>`} ${{ police: '🚓', ambulance: '🚑' }[q.cat] || '🧑‍🚒'} <b>${escapeHtml(q.education)}</b> <small class="text-muted">· voor ${escapeHtml(q.vehicle)}</small><br><small>${
              q.running
                ? `loopt al, klaar ${when(q.running.endsAt)}`
                : `${q.days ? `${q.days} dagen · ` : ''}${q.people} personen${q.station ? ` van <b>${short(q.station.caption)}</b>` : ''}${why.length ? ` · ${why.join(' · ')}` : ''}${q.noAcademy ? ' · ⚠️ geen academie gevonden die dit aanbiedt' : ''}`
            }</small>`,
            q.running ? null : 'opt',
            q.running ? null : startButton(q, buildings)
          );
        });
        const foot = document.createElement('small');
        foot.className = 'text-muted';
        foot.textContent =
          'Kies bij het starten personeel van de aangegeven post: de opgeleiden kunnen dan direct op hun voertuig worden gekoppeld (zie Herverdelen). Per opleiding kun je maximaal 10 personen tegelijk laten meedoen; tijdens de opleiding zijn zij niet inzetbaar.';
        wrap.append(foot, renderEducationByStation(data, vehicles, buildings));
      } catch (e) {
        console.error('[MKS→HA] Training queue failed', e);
        wrap.innerHTML = `<div class="alert alert-danger">Opleidingen mislukt: ${escapeHtml(e.message)}</div>`;
      }
    })();
    return wrap;
  }
  /* ------------------------------------------------------------------ */
  /* Start a course: pick the course + free staff of the post, then post  */
  /* the academy form (by hand per queue row, or automatically)           */
  /* ------------------------------------------------------------------ */

  const MAX_COURSE_PEOPLE = 10; // the game takes at most 10 people per course
  const courseRetryAt = new Map();

  /** Course picker of an academy page (pure): [{ name, value, days }] — empty while no classroom is free. */
  function parseCoursePicker(doc) {
    return [...doc.querySelectorAll('#education_select option')]
      .filter((o) => o.value)
      .map((o) => {
        const m = o.textContent.replace(/\s+/g, ' ').trim().match(/^(.*?)\s*\((\d+) dagen?\)$/);
        return { name: (m ? m[1] : o.textContent).trim(), value: o.value, days: m ? Number(m[2]) : null };
      });
  }

  /** Posts whose staff can follow this academy's courses (pure). */
  const academyHosts = (doc) => new Set([...doc.querySelectorAll('.personal-select-heading[building_id]')].map((e) => Number(e.getAttribute('building_id'))));

  /**
   * Staff list of one post (pure). The game marks a person who already has an education with key="true" on the checkbox;
   * `free` = not trained in it yet, not in a course, not bound to a vehicle (training would take that crew member away).
   */
  function parseSchoolingPeople(doc, courseValue) {
    const key = String(courseValue).split(':')[0];
    return [...doc.querySelectorAll('input.schooling_checkbox')].map((cb) => {
      const cells = [...(cb.closest('tr')?.cells || [])].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
      const trained = cb.getAttribute(key) === 'true';
      const inCourse = /in opleiding/i.test(cells[2] || '');
      const bound = Boolean(cells[3]);
      return { id: cb.value, name: cells[1] || '', trained, inCourse, bound, free: !trained && !inCourse && !bound && !cb.disabled };
    });
  }

  /** Everything the course form needs (pure): urlencoded body for POST /buildings/<academy>/education. */
  function courseFormBody(token, courseValue, personIds) {
    const body = new URLSearchParams();
    body.append('utf8', '✓');
    body.append('authenticity_token', token);
    body.append('building_rooms_use', '1');
    body.append('education_select', courseValue);
    body.append('alliance[duration]', '0');
    body.append('alliance[cost]', '0');
    personIds.forEach((id) => body.append('personal_ids[]', id));
    body.append('commit', 'Opleiden');
    return body.toString();
  }

  /**
   * Unbinds up to `need` reserve people of a post (beyond the base crew of their vehicle, not yet trained in this course,
   * not in a course) so a course can take them. Returns the freed person ids. Side effects: crew bindings change.
   */
  async function freeReservePeople(station, courseValue, schoolingPeople, need) {
    const key = String(courseValue).split(':')[0];
    const data = await loadCrewData(new Set([station.id]));
    const people = data.peopleOf(data.posts[0] || station) || [];
    const eligible = new Set(schoolingPeople.filter((p) => !p.trained && !p.inCourse).map((p) => p.id));
    const freed = [];
    for (const v of data.vehicles.filter((x) => x.building_id === station.id)) {
      const spec = crewSpecOf(v, station, data.typeInfo, data.keyOf);
      if (!spec) continue;
      const crew = people.filter((p) => p.boundVehicleId === v.id);
      // reserve = people beyond the base crew; those with the education the vehicle needs stay
      const spare = crew.filter((p) => eligible.has(String(p.id)) && !(spec.key && p.keys.includes(spec.key)));
      const extra = Math.max(0, crew.length - spec.base);
      for (const p of spare.slice(0, extra)) {
        if (freed.length >= need) return freed;
        log(`Opleiding: reserve vrijmaken ${p.name || p.id} van ${v.caption || v.id}`);
        await unbindPerson(v.id, p.id);
        freed.push(String(p.id));
      }
    }
    return freed;
  }

  /**
   * Starts the course for one queue row: finds the academy that offers it for this post (classroom free), picks free
   * staff of the post and posts the form. Returns { ok, text }. Side effects: a course starts (costs credits in the game).
   */
  async function startTraining(q, buildings) {
    const station = q.station;
    if (!station?.id) return { ok: false, text: 'geen post bekend om personeel van te nemen' };
    const academies = buildings.filter((b) => [BUILDING.FIRE_ACADEMY, BUILDING.POLICE_ACADEMY, BUILDING.MEDICAL_FACULTY].includes(b.building_type));
    for (const a of academies) {
      const doc = await fetchDoc(`/buildings/${a.id}`);
      const course = parseCoursePicker(doc).find((c) => c.name.toLowerCase() === q.education.toLowerCase());
      if (!course || !academyHosts(doc).has(station.id)) continue;
      const people = parseSchoolingPeople(await fetchDoc(`/buildings/${station.id}/schooling_personal_select`), course.value);
      const wanted = Math.min(MAX_COURSE_PEOPLE, Math.max(1, q.people || 1));
      const pick = people.filter((p) => p.free).slice(0, wanted);
      if (pick.length < wanted) {
        // Not enough free staff: take reserve people (bound beyond the base crew of their vehicle) off their vehicle first
        const freed = await freeReservePeople(station, course.value, people, wanted - pick.length).catch((e) => { log('reserve vrijmaken mislukt', e); return []; });
        freed.forEach((id) => { const p = people.find((x) => x.id === String(id)); if (p && !pick.includes(p)) pick.push(p); });
      }
      if (!pick.length) return { ok: false, text: `geen vrij personeel op ${shortPost(station.caption)} (iedereen is al opgeleid, in een les of nodig voor de basisbezetting van een voertuig)` };
      const token = doc.querySelector('form[action$="/education"] input[name="authenticity_token"]')?.value || document.querySelector('meta[name="csrf-token"]')?.content || '';
      const res = await fetch(`/buildings/${a.id}/education`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: courseFormBody(token, course.value, pick.map((p) => p.id)),
      });
      if (!res.ok) return { ok: false, text: `het spel weigerde de les (HTTP ${res.status})` };
      const after = parseAcademyPage(await fetchDoc(`/buildings/${a.id}`));
      const started = after.running.some((r) => r.name.toLowerCase() === q.education.toLowerCase());
      if (started) academyLoadedAt = 0; // force a fresh read next time
      return started ? { ok: true, text: `${q.education}: ${pick.length} personen van ${shortPost(station.caption)} gestart`, people: pick.length } : { ok: false, text: 'les niet in de lijst met lopende lessen verschenen' };
    }
    return { ok: false, text: 'geen academie met een vrij klaslokaal die deze opleiding voor deze post aanbiedt' };
  }

  /** Autopilot: start the first queued course of vehicles that already stand idle, at most one per round. Off by default. */
  async function autoStartTraining() {
    if (!setting('autoTrain')) return 0;
    const { queue, buildings } = await loadTrainingQueue();
    for (const q of queue.filter((x) => x.owned && !x.running)) {
      const key = `${q.education}:${q.station?.id}`;
      if ((courseRetryAt.get(key) || 0) > Date.now()) continue;
      const res = await startTraining(q, buildings).catch((e) => ({ ok: false, text: String(e.message || e) }));
      courseRetryAt.set(key, Date.now() + (res.ok ? 6 * 3600e3 : 30 * 60e3));
      if (res.ok) {
        activityNote('Opleiding', res.text);
        showToast(`Opleiding gestart: ${res.text}`);
        return 1;
      }
    }
    return 0;
  }
  /* ------------------------------------------------------------------ */
  /* Per education: which fire posts need it (vehicles standing there or  */
  /* planned for the post in the VRU layout) and who is trained already   */
  /* ------------------------------------------------------------------ */

  /**
   * For one education: every post that has (or, by the VRU layout, should have) a vehicle that needs it.
   * `nowNeed` counts the vehicles that stand there now, `laterNeed` adds the layout vehicles you do not own yet.
   * People needed = the minimum crew per vehicle (at least 1), as the specialist logic does. Pure.
   */
  function educationByStation(data, vehicles, education, layout = VRU_STATIONS) {
    const needs = (typeId) => data.typeInfo?.[typeId]?.education === education;
    const key = data.keyOf ? data.keyOf(education) : null;
    return data.stations
      .map((station) => {
        const here = vehicles.filter((v) => v.building_id === station.id && needs(v.vehicle_type));
        const code = stationCodeFromName(station.caption);
        const owned = {};
        vehicles.filter((v) => v.building_id === station.id).forEach((v) => (owned[v.vehicle_type] = (owned[v.vehicle_type] || 0) + 1));
        const planned = [];
        (layout[code]?.[1] || []).forEach(([suffix, typeId]) => {
          if (!needs(typeId)) return;
          if (owned[typeId] > 0) owned[typeId] -= 1;
          else planned.push({ suffix, typeId });
        });
        const crew = (typeId) => Math.max(1, data.typeInfo?.[typeId]?.minCrew || 1);
        const nowNeed = here.reduce((n, v) => n + crew(v.vehicle_type), 0);
        const laterNeed = nowNeed + planned.reduce((n, p) => n + crew(p.typeId), 0);
        const staff = data.people.filter((p) => p.buildingId === station.id);
        const trained = key ? staff.filter((p) => p.keys.includes(key)).length : 0;
        return {
          station,
          here: here.length,
          planned: planned.length,
          nowNeed,
          laterNeed,
          trained,
          missingNow: Math.max(0, nowNeed - trained),
          missingLater: Math.max(0, laterNeed - trained),
        };
      })
      .filter((r) => r.here || r.planned)
      .sort((a, b) => b.missingNow - a.missingNow || b.missingLater - a.missingLater || a.station.caption.localeCompare(b.station.caption));
  }

  /** Dropdown with every education the game knows + the per-post table for the chosen one. */
  function renderEducationByStation(data, vehicles, buildings) {
    const details = document.createElement('details');
    details.style.marginTop = '8px';
    const educations = [...new Set(Object.values(data.typeInfo || {}).map((t) => t.education).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    details.innerHTML = '<summary><b>🔎 Welke kazernes hebben een opleiding nodig?</b> <small class="text-muted">· kies een opleiding</small></summary>';
    const select = document.createElement('select');
    select.className = 'form-control input-sm';
    select.style.margin = '6px 0';
    select.innerHTML = `<option value="">Kies een opleiding…</option>${educations.map((e) => `<option>${escapeHtml(e)}</option>`).join('')}`;
    const out = document.createElement('div');
    select.addEventListener('change', () => {
      out.innerHTML = '';
      if (!select.value) return;
      const rows = educationByStation(data, vehicles, select.value);
      if (!rows.length) {
        out.innerHTML = '<small class="text-muted">Geen enkele post heeft (of krijgt volgens de VRU-indeling) een voertuig dat dit nodig heeft.</small>';
        return;
      }
      rows.forEach((r) => {
        const note = r.missingNow ? `<b class="text-danger">${r.missingNow}× opleiden</b>` : r.missingLater ? `<span class="text-warning">straks ${r.missingLater}× opleiden</span>` : '<span class="text-success">genoeg opgeleid</span>';
        const row = makeRow(
          `<b>${shortPost(r.station.caption)}</b> <small class="text-muted">· nu ${r.here} voertuig${r.here === 1 ? '' : 'en'} (${r.nowNeed} nodig)${r.planned ? ` · +${r.planned} volgens VRU-indeling (${r.laterNeed} nodig)` : ''} · ${r.trained} opgeleid</small><br>${note}`,
          r.missingNow || r.missingLater
            ? makeActionButton('Nu opleiden', async () => {
                const res = await startTraining({ education: select.value, people: r.missingNow || r.missingLater, station: r.station }, buildings);
                if (!res.ok) showToast(`Opleiding niet gestart: ${escapeHtml(res.text)}`);
                return res.ok;
              })
            : null,
        );
        out.append(row);
      });
    });
    details.append(select, out);
    return details;
  }
  /* ------------------------------------------------------------------ */
  /* VRU completeness beyond the base fleet: specials, trailers, regional */
  /* ------------------------------------------------------------------ */

  /**
   * Real VRU vehicles (Brandbase regio 09, Nov 2026) that have a game equivalent, on top of VRU_STATIONS.
   * Hook-lift containers (haakarmbakken) are replaced by a full vehicle or trailer on purpose (not wanted unless unavoidable).
   * `posts` = station codes (one vehicle per post unless `count`), `regional` = not at a post (the game needs a fire station).
   */
  const VRU_EXTRAS = [
    { id: 'ab', typeId: 5, label: 'AB', posts: ['07', '64'], real: 'Adembeschermingshaakarmbak → AB-voertuig (09-44 staat al in de postlijst)' },
    { id: 'riet', typeId: 153, label: 'DB-RI', posts: ['06', '37', '58', '61'], real: 'Rietdak Brandbestrijdingsteamvoertuig' },
    { id: 'ria', typeId: 154, label: 'RIA', posts: ['06', '37', '58', '61'], real: 'Rietdak-aanhanger (trailer)' },
    { id: 'vi', typeId: 155, label: 'DB-VI', posts: ['21', '23'], real: 'Veetakel Installatie voertuig' },
    { id: 'via', typeId: 156, label: 'VIA', posts: ['29'], real: 'Veetakel Installatie Aanhanger' },
    { id: 'co', typeId: 31, label: 'CO', posts: ['01', '18'], real: 'Commandovoertuig Multi CoPI' },
    { id: 'sb', typeId: 68, label: 'SB', posts: ['18'], count: 2, real: 'Schuimblusvoertuig: 2 in totaal (de eerste staat al in de postlijst)' },
    { id: 'or', typeId: 49, label: 'PM-OR', posts: ['12', '57', '62'], real: 'Oppervlaktereddingsteam voertuig' },
    { id: 'msa', typeId: 71, label: 'MSA', posts: ['04', '14', '16', '21', '26', '30', '32', '56', '58'], real: 'Motorspuitaanhanger (trailer)' },
    { id: 'dpa', typeId: 72, label: 'DPA', posts: ['26', '41', '44', '55'], real: 'Dompelpomphaakarmbak → aanhanger' },
    { id: 'gp', typeId: 137, label: 'DB-GP', posts: ['48'], real: 'Ontsteuningsteamvoertuig Gaspakteam' },
    { id: 'bo', typeId: 139, label: 'TS-BO', posts: ['45', '60'], real: 'Basis Ontsmettingshaakarmbak → TS-BO' },
    { id: 'go', typeId: 142, label: 'TS-GO', posts: ['55'], real: 'Decontaminatiehaakarmbak → TS-GO' },
    { id: 'ah', typeId: 122, label: 'DB-AH', posts: ['44'], real: 'Arbeidshygiëne-haakarmbak → DB-AH' },
    { id: 'vz', typeId: 120, label: 'DB-VZ', posts: ['29', '35', '44'], real: 'Verzorgingsvoertuig' },
    { id: 'ags', typeId: 24, label: 'AGS', regional: true, count: 2, real: 'AGS West + Oost (regionaal)' },
    { id: 'hovd', typeId: 19, label: 'HOvD', regional: true, count: 2, real: 'HOvD West + Oost (regionaal)' },
    { id: 'vl', typeId: 56, label: 'DA-VL', regional: true, real: 'Communicatieadviseur CoPI (regionaal)' },
    { id: 'veb', typeId: 11, label: 'VEB', regional: true, real: 'Verkenningsvoertuig 09-9017 (regionaal)' },
    { id: 'tdv', typeId: 129, label: 'DB-TDV', regional: true, count: 2, real: 'Droneteams 09-9189 / 09-9289 (regionaal)' },
    { id: 'pclog', typeId: 124, label: 'DB-PC-LOG', regional: true, real: 'Dienstvoertuig PC-Log (regionaal)' },
  ];

  /** Real VRU vehicles without a game equivalent: not tracked, only listed. */
  const VRU_NO_GAME_EQUIVALENT = [
    'Quick Response Team + teamleider (01, 27, 53)',
    'Bijzondere Blusmiddelen Voertuig (28)',
    'Multifunctioneel Terreinvoertuig (03, 31, 55) en Verrijker (62)',
    'Poederblus- en milieuaanhanger (04, 68)',
    'Leiding & Coördinatie Unit (55): dichtstbij is de CO',
    'Brandweervaartuigen/boot (04, 14, 27, 36, 57, 59): vragen een blusboot-ligplaats, geen kazerne',
    'Brand-/bronpomp-/waterbassin-haakarmbak (22, 33, 64) en HA-voertuigen: haakarm, bewust niet',
    'Informatie Manager ×2, Commandant van Dienst, Team Brandonderzoek, Piket (regionaal)',
  ];

  const ACHIEVED_KEY = 'mks_vru_achieved_v1';

  /** Per extra: what is open. Posts that are not built yet are open with `unbuilt`. */
  function vruExtrasStatus(stations, vehicles) {
    const byCode = new Map();
    stations.forEach((b) => {
      const c = stationCodeFromName(b.caption);
      if (c) byCode.set(c, b);
    });
    const countAt = (typeId, buildingId) => vehicles.filter((v) => v.vehicle_type === typeId && v.building_id === buildingId).length;
    const items = [];
    VRU_EXTRAS.forEach((x) => {
      const need = x.count || 1;
      if (x.regional) {
        const have = vehicles.filter((v) => v.vehicle_type === x.typeId && stations.some((s) => s.id === v.building_id)).length;
        items.push({ key: `${x.id}@regio`, x, where: 'regionaal', missing: Math.max(0, need - have) });
        return;
      }
      x.posts.forEach((code) => {
        const b = byCode.get(code);
        const perPost = x.posts.length === 1 ? need : 1;
        const have = b ? countAt(x.typeId, b.id) : 0;
        items.push({ key: `${x.id}@${code}`, x, where: `09-${code}`, missing: Math.max(0, perPost - have), unbuilt: !b, ext: b ? missingExtensions(b, [x.typeId])[0] || null : null });
      });
    });
    return items;
  }

  /** Records what is complete (kept, so completed work stays counted) and returns the open items. */
  function recordAchievements(keys) {
    const done = memRead(ACHIEVED_KEY, {});
    let changed = false;
    keys.forEach((k) => {
      if (!done[k]) {
        done[k] = Date.now();
        changed = true;
      }
    });
    if (changed) memWrite(ACHIEVED_KEY, done);
    return done;
  }

  /* ------------------------------------------------------------------ */
  /* Vehicle finder: "where does this vehicle officially belong?"        */
  /* ------------------------------------------------------------------ */

  const FINDER_ALIASES = { SL: 'SW', HW: 'AL', NBV: 'NB', TST: 'TST', 'TS-NB': 'NB', 'TST-NB': 'NB', BRI: 'DB-RI', RIET: 'DB-RI' };

  /** Every VRU post (base list + extras) that wants this vehicle label, with what is open. Pure: no DOM. */
  function vehicleFinderRows(label, stations, vehicles) {
    const want = String(label || '').trim().toUpperCase();
    const key = FINDER_ALIASES[want] || want;
    const sameLabel = (t) => String(labelOf(t) || '').toUpperCase() === key;
    const byCode = new Map();
    stations.forEach((b) => {
      const c = stationCodeFromName(b.caption);
      if (c) byCode.set(c, b);
    });
    const rows = [];
    const typeIds = new Set();
    Object.entries(VRU_STATIONS).forEach(([code, [place, ref]]) => {
      const need = ref.filter(([, t]) => sameLabel(t));
      if (!need.length) return;
      need.forEach(([, t]) => typeIds.add(t));
      const b = byCode.get(code);
      const have = b ? vehicles.filter((v) => v.building_id === b.id && sameLabel(v.vehicle_type)).length : 0;
      rows.push({ code, place, ext: b ? missingExtensions(b, [need[0][1]])[0] || null : null, need: need.length, have, built: !!b, free: b ? Math.max(0, b.level + 1 - vehicles.filter((v) => v.building_id === b.id).length) : 0, typeId: need[0][1] });
    });
    VRU_EXTRAS.filter((x) => String(x.label).toUpperCase() === key).forEach((x) => {
      typeIds.add(x.typeId);
      if (x.regional) {
        const have = vehicles.filter((v) => v.vehicle_type === x.typeId && stations.some((s) => s.id === v.building_id)).length;
        rows.push({ code: 'regio', place: x.real, need: x.count || 1, have, built: true, free: 1, typeId: x.typeId });
        return;
      }
      x.posts.forEach((code) => {
        const b = byCode.get(code);
        const perPost = x.posts.length === 1 ? x.count || 1 : 1;
        const have = b ? vehicles.filter((v) => v.building_id === b.id && v.vehicle_type === x.typeId).length : 0;
        const place = VRU_STATIONS[code]?.[0] || '';
        const existing = rows.find((r) => r.code === code);
        if (existing) {
          // the same post already lists this kind in the base list: add up, don't repeat
          existing.need += perPost;
          return;
        }
        rows.push({ code, place, ext: b ? missingExtensions(b, [x.typeId])[0] || null : null, need: perPost, have, built: !!b, free: b ? Math.max(0, b.level + 1 - vehicles.filter((v) => v.building_id === b.id).length) : 0, typeId: x.typeId });
      });
    });
    const owned = vehicles.filter((v) => typeIds.has(v.vehicle_type) || sameLabel(v.vehicle_type));
    return { rows, typeIds: [...typeIds], owned, key };
  }

  /** "🔎 Voertuig zoeken": type TS / AB / WO… and see which VRU posts still miss it. */
  function renderVehicleFinder(stations, vehicles) {
    const wrap = document.createElement('div');
    const labels = [...new Set([...Object.values(VEHICLE_LABELS), ...VRU_EXTRAS.map((x) => x.label)])].sort();
    wrap.innerHTML = `
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
        <input type="text" class="form-control input-sm mks-finder" list="mks-finder-list" placeholder="Voertuig, bv. AB, WO, TS…" style="max-width:220px" autocomplete="off">
        <small class="text-muted">typ of kies uit de lijst</small>
        <datalist id="mks-finder-list">${labels.map((l) => `<option value="${escapeHtml(l)}"></option>`).join('')}</datalist>
      </div>
      <div class="mks-finder-out"><small class="text-muted">Kies een voertuig om te zien welke VRU-posten er nog een missen.</small></div>`;
    const input = wrap.querySelector('.mks-finder');
    const out = wrap.querySelector('.mks-finder-out');
    const update = () => {
      const q = input.value.trim();
      if (!q) return;
      const { rows, owned, key } = vehicleFinderRows(q, stations, vehicles);
      if (!rows.length) {
        out.innerHTML = `<small class="text-muted">Geen VRU-post die "${escapeHtml(q)}" officieel heeft (of onbekende naam).</small>`;
        return;
      }
      const price = VEHICLE_PRICES[rows[0].typeId];
      const open = rows.filter((r) => r.built && r.have < r.need).sort((a, b) => a.code.localeCompare(b.code));
      const unbuilt = rows.filter((r) => !r.built).sort((a, b) => a.code.localeCompare(b.code));
      const done = rows.filter((r) => r.built && r.have >= r.need);
      const totalNeed = rows.reduce((n, r) => n + r.need, 0);
      const totalHave = rows.reduce((n, r) => n + Math.min(r.have, r.need), 0);
      const line = (icon, r, note) =>
        `<div style="margin-bottom:2px">${icon} <b>${r.code === 'regio' ? 'Regionaal' : `09-${r.code}`}</b> ${escapeHtml(r.place)} <small class="text-muted">${note}</small></div>`;
      const html = [
        `<div><b>${escapeHtml(key)}</b>: ${totalHave}/${totalNeed} op de officiële plek · je hebt er ${owned.length}${price ? ` · ≈ ${price.toLocaleString('nl-NL')} per stuk` : ''}</div>`,
        ...open.map((r) =>
          line('🔴', r, `${r.have}/${r.need} · ${r.free > 0 ? 'plek vrij: kopen' : 'post vol: eerst level omhoog'}${r.ext ? ` · 🧩 eerst uitbreiding ${r.ext.name} (${formatCredits(r.ext.price)})` : ''}`)
        ),
        ...unbuilt.map((r) => line('⚪', r, `post nog niet gebouwd (${r.need}×)`)),
        done.length ? `<small class="text-muted">✅ al compleet: ${done.map((r) => (r.code === 'regio' ? 'regio' : r.code)).join(', ')}</small>` : '',
      ];
      // Owned ones that stand somewhere without an official place could move there
      const perBuilding = {};
      const spare = owned.filter((v) => {
        const b = stations.find((x) => x.id === v.building_id);
        const code = b && stationCodeFromName(b.caption);
        const r = code && rows.find((x) => x.code === code);
        perBuilding[v.building_id] = (perBuilding[v.building_id] || 0) + 1;
        return !r || perBuilding[v.building_id] > r.need;
      });
      if (spare.length && open.length)
        html.push(
          `<div style="margin-top:4px"><small>👉 ${spare.length} van je ${escapeHtml(key)} staat niet op een officiële plek: ${escapeHtml(
            spare.map((v) => shortPost(stations.find((s) => s.id === v.building_id)?.caption || '?')).slice(0, 6).join(', ')
          )}. Zie "Herverdelen" om ze te verplaatsen.</small></div>`
        );
      out.innerHTML = html.join('');
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    return wrap;
  }
  /* ------------------------------------------------------------------ */
  /* Expansion plan: police + ambulance (+ ME) next to the fire service   */
  /* ------------------------------------------------------------------ */

  /**
   * Why these: measured on einsaetze.json (Dec 2026) for a 44-post fire-only corps. Most fire missions also ask police and
   * ambulance, so those buildings unlock far more mission types than any fire extension on its own.
   * `target` = where the unlock curve flattens (police ≈5–10 bureaus, ambulance ≈10 posts, ME = 1 building).
   * Game building types (build menu): 5 police opkomstbureau, 3 ambulance standplaats, 11 police hoofdbureau (= ME / bereitschaftspolizei).
   *
   * Real VRU places (in build order). Ambulance: RAVU "Onze locaties" (ravu.nl, Dec 2026: 14 standplaatsen) and the
   * meldkamerspel forum call-sign overview "Roepnummeroverzicht Ambulance Utrecht (09)". Police: forum "Roepnummers basisteams
   * Politie Midden-Nederland" (2018 layout: 11 basisteams in the VRU + extra opkomstbureaus) and politie.nl (eenheidsbureau
   * Kroonstraat 25, Utrecht). `near` = own fire post code the place is next to (only used to see whether you already built there).
   */
  const EXPANSION_PLAN = [
    {
      key: 'police', typeId: 5, label: 'Politiebureau (opkomstbureau)', price: 100000, target: 5, stretch: 10,
      gain: '≈ +205.000 (+64 meldingtypes)',
      spots: [
        { name: 'Utrecht Noord', calls: 'MD 42.xx', addr: 'Kaap Hoorndreef (basisteam 42)', near: '48' },
        { name: 'Utrecht Zuid', calls: 'MD 44.xx', addr: 'Marco Pololaan (basisteam 44)', near: '46' },
        { name: 'Amersfoort', calls: 'MD 31.xx', addr: 'Asch van Wijckstraat (basisteam 31)', near: '01' },
        { name: 'Zeist', calls: 'MD 33.xx', addr: 'Utrechtseweg (basisteam 33)', near: '66' },
        { name: 'Nieuwegein', calls: 'MD 53.xx', addr: 'Schakelstede (basisteam 53)', near: '27' },
        { name: 'Utrecht West / De Meern', calls: 'MD 41.xx', addr: 'Burg. Middelweerdplaats (basisteam 41)', near: '43' },
        { name: 'Maarssen', calls: 'MD 51.xx', addr: 'Bisonspoor (basisteam 51)', near: '39' },
        { name: 'Woerden', calls: 'MD 52.xx', addr: 'Houttuinlaan (basisteam 52)', near: '62' },
        { name: 'Veenendaal', calls: 'MD 34.xx', addr: 'Boompjesgoed (basisteam 34)', near: '55' },
        { name: 'Baarn', calls: 'MD 32.xx', addr: 'Eemnesserweg (basisteam 32)', near: '03' },
        { name: 'Doorn', calls: 'MD 34.xx', addr: 'Dorpsstraat (2e bureau basisteam 34)', near: '52' },
        { name: 'Mijdrecht', calls: 'MD 51.xx', addr: 'Bozenhoven (2e bureau basisteam 51)', near: '13' },
        { name: 'IJsselstein', calls: 'MD 52.xx', addr: 'Overtoom (2e bureau basisteam 52)', near: '20' },
        { name: 'Houten', calls: 'MD 53.xx', addr: 'De Brug (2e bureau basisteam 53)', near: '18' },
      ],
    },
    {
      key: 'ambulance', typeId: 3, label: 'Ambulance standplaats', price: 200000, target: 10, stretch: 14,
      gain: '≈ +600.000 met politie erbij (+169 meldingtypes)',
      spots: [
        { name: 'Utrecht Diakonessenhuis', calls: '09-111, 114, 115, 119, 120 (+ Sololance 09-340/342/344–347)', addr: 'Burg. Fockema Andreaelaan 90', near: '46' },
        { name: 'Utrecht Vader Rijndreef', calls: '09-124, 125, 126 (+ Sololance 09-345/346/347)', addr: 'Vader Rijndreef 1', near: '49' },
        { name: 'Nieuwegein', calls: '09-116, 117, 118, 129', addr: 'Koekoekslaan 3', near: '27' },
        { name: 'Zeist', calls: '09-138, 148', addr: 'Jagersingel', near: '66' },
        { name: 'Amersfoort West (Isselt)', calls: '09-134, 135, 136, 137', addr: 'Nijverheidsweg-Noord 121', near: '01' },
        { name: 'Amersfoort Oost', calls: '09-142, 143, 144, 147', addr: 'Terminalweg 43', near: '01' },
        { name: 'Maarssen', calls: '09-127, 128', addr: 'Floraweg 17', near: '39' },
        { name: 'Woerden', calls: '09-130, 131', addr: 'Polanerbaan 2', near: '62' },
        { name: 'Houten', calls: '09-1xx (nieuw sinds 2024, nog niet in forumlijst)', addr: 'De Brug 2B', near: '18' },
        { name: 'Doorn', calls: '09-140, 141 (+ Sololance 09-343)', addr: 'Korte Molenweg 1', near: '52' },
        { name: 'Amersfoort Noord', calls: '09-101, 102, 104, 107, 108, 109 (+ Sololance 09-341)', addr: 'Het Hofslot 1A', near: '02' },
        { name: 'Veenendaal', calls: '09-133, 145, 146', addr: 'Cuneraweg 354 (Rhenen)', near: '55' },
        { name: 'Vinkeveen', calls: '09-121, 122', addr: 'Herenweg 105', near: '15' },
        { name: 'Schoonrewoerd', calls: '09-1xx (nieuw sinds 2019, nog niet in forumlijst)', addr: 'Dorpsstraat 77', near: '71' },
      ],
    },
    {
      key: 'me', typeId: 11, label: 'Politie Hoofdbureau (ME)', price: 400000, target: 1,
      gain: '≈ +385.000 (+40 meldingtypes; een eis in ruim 1.600 brandmeldingstypes)',
      // Extra head offices only on demand (open missions waiting for an OvD-P, see openOvdpWaiting): the big district bureaus
      // of politie.nl's location list (1 Oct 2019: Districtsbureau Amersfoort C1, Maarssen E1) and the largest base-team bureaus
      spots: [
        { name: 'Utrecht Centrum', calls: 'MD 43.xx (basisteam) · ME-eenheden', addr: 'Kroonstraat 25 (eenheidsbureau Midden-Nederland)', near: '46' },
        { name: 'Amersfoort', calls: 'districtsbureau C1 · MD 31.xx', addr: 'Van Asch van Wijckstraat 45, Amersfoort', near: '01' },
        { name: 'Maarssen', calls: 'districtsbureau E1 · MD 51.xx', addr: 'Bisonspoor 333, Maarssen', near: '39' },
        { name: 'Zeist', calls: 'basisteambureau C3 · MD 33.xx', addr: 'Utrechtseweg 141, Zeist', near: '66' },
        { name: 'Nieuwegein', calls: 'basisteambureau E3 · MD 53.xx', addr: 'Schakelstede 75, Nieuwegein', near: '27' },
      ],
    },
  ];

  /**
   * What missions actually ask for from police/ambulance: requirement keys counted over einsaetze.json (Dec 2026, number of
   * mission types per key; static snapshot). `n` = mission types, `max` = largest amount a single mission asks.
   */
  const EXPANSION_DEMAND = [
    { key: 'police_cars', label: 'Politieauto\'s', n: 2685, max: 100, from: 'politie' },
    { key: 'ovdp', label: 'OvD-P', n: 1966, max: 6, from: 'politie' },
    { key: 'police_helicopters', label: 'Politiehelikopter', n: 1361, max: 2, from: 'politie (helikopter)' },
    { key: 'mass_casualty', label: 'GGB/ambulance-uitbreiding (veel slachtoffers)', n: 1097, max: 2, from: 'ambulance' },
    { key: 'hondengeleider', label: 'Hondengeleider', n: 121, max: 8, from: 'politie' },
    { key: 'bike_police', label: 'Fietsagent', n: 99, max: 4, from: 'politie' },
    { key: 'detention_unit', label: 'Arrestantenbus', n: 52, max: 3, from: 'politie' },
    { key: 'traffic_unit', label: 'Verkeerseenheid', n: 55, max: 2, from: 'politie' },
    { key: 'police_horse', label: 'Politiepaard', n: 42, max: 24, from: 'politie' },
    { key: 'ambulances', label: 'Ambulances (expliciet)', n: 25, max: 4, from: 'ambulance' },
  ];

  /**
   * Per plan item: how many you own, how many are missing and the next real places to build. A building you own counts for the
   * nearest place (≤ 3 km from its `near` post) once, so two places in one town are not both "covered" by one building. Pure.
   */
  // Open missions that still wait for an OvD-P (set from the mission list before the plan is built). Every head office holds
  // only 2 (base place + "2e OvD-P" extension) and cannot be levelled up, so more OvD-P means more head offices.
  let openOvdpWaiting = 0;
  const setOvdpWaiting = (missions) => {
    openOvdpWaiting = missions.filter((m) => m.state !== 'green' && (m.missing?.missing?.ovdp || 0) > 0).length;
    return openOvdpWaiting;
  };
  const OVDP_WAITING_PER_BUREAU = 3; // 3+ waiting: a 2nd head office, 6+: a 3rd
  function expansionStatus(stations, buildings) {
    return EXPANSION_PLAN.map((base) => {
      const item = base.key === 'me' ? { ...base, target: 1 + Math.min(base.spots.length - 1, Math.floor(openOvdpWaiting / OVDP_WAITING_PER_BUREAU)) } : base;
      const own = buildings.filter((b) => b.building_type === item.typeId);
      const free = [...own];
      const open = item.spots.filter((spot) => {
        const post = stations.find((s) => stationCodeFromName(s.caption) === spot.near);
        if (!post) return true;
        const hit = free.map((b) => ({ b, km: distanceKm(b, post) })).filter((x) => x.km <= 3).sort((a, b) => a.km - b.km)[0];
        if (!hit) return true;
        free.splice(free.indexOf(hit.b), 1);
        return false;
      });
      const missing = Math.max(0, item.target - own.length);
      const stretch = item.stretch ? Math.max(0, item.stretch - Math.max(own.length, item.target)) : 0;
      return { ...item, have: own.length, missing, stretch, openSpots: open, spots: open.slice(0, missing + stretch), allSpots: open.length, cost: missing * item.price };
    });
  }

  /** "🚔🚑 Uitbreiding": the next buildings to place, what they cost and what they unlock. Only open items are shown. */
  /**
   * Build form (same place as the fire station picker): for police / ambulance / ME show a picker with the real VRU places
   * (address + call signs), advice for the next one, and fill in the name. The map pin itself still has to be moved by hand.
   * `status` = expansionStatus(...); returns the box (toggled by the building type) so the caller can hide the fire picker.
   */
  function addExpansionPicker(form, status, onToggle) {
    const nameInput = form.querySelector('#building_name');
    const typeSelect = form.querySelector('#building_building_type');
    if (!nameInput || !typeSelect) return null;
    const box = document.createElement('div');
    box.className = 'form-group';
    box.style.cssText = 'background:#fff3cd;padding:6px 8px;border-radius:4px;display:none;color:#5c4400';
    box.innerHTML = '<label style="margin-bottom:4px;color:#5c4400"></label><select class="form-control input-sm"></select><small style="display:block;margin-top:3px"></small><small class="mks-adv" style="display:block;margin-top:3px"></small>';
    nameInput.closest('.form-group, div')?.before(box);
    const label = box.querySelector('label');
    const select = box.querySelector('select');
    const hint = box.querySelector('small');
    const adv = box.querySelector('.mks-adv');
    let item = null;
    let autoName = '';
    const apply = (idx) => {
      const spot = item?.openSpots[idx];
      select.value = String(idx);
      if (!spot) return;
      if (!nameInput.value || nameInput.value === autoName) {
        autoName = expansionBuildingName(item.key, spot);
        nameInput.value = autoName;
        nameInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      hint.textContent = `📍 ${spot.addr.replace(/\s*\(.*\)/, '')} · roepnummers ${spot.calls || 'onbekend'} · zet de pin op de kaart op dit adres`;
    };
    const refresh = () => {
      const key = EXPANSION_TYPES[typeSelect.value];
      item = key ? status.find((x) => x.key === key) : null;
      box.style.display = item ? '' : 'none';
      onToggle(!!item);
      if (!item) return;
      label.textContent = `VRU-plek ${item.key === 'police' ? 'politie' : item.key === 'me' ? 'ME' : 'ambulance'} (${item.openSpots.length} nog open)`;
      select.innerHTML = `<option value="">— kies een plek —</option>${item.openSpots
        .map((sp, i) => `<option value="${i}">${escapeHtml(sp.name)} · ${escapeHtml(sp.addr)}</option>`)
        .join('')}`;
      hint.textContent = '';
      adv.innerHTML = item.openSpots[0] ? `⭐ Advies: <b>${escapeHtml(item.openSpots[0].name)}</b> (${escapeHtml(item.openSpots[0].calls || '')}) <a href="#" style="color:#7a3e00;font-weight:bold">kiezen</a>` : '';
      adv.querySelector('a')?.addEventListener('click', (e) => {
        e.preventDefault();
        apply(0);
      });
      const pre = storage.get('preselect_expansion');
      if (pre && pre.typeId === item.typeId) {
        storage.set('preselect_expansion', null);
        const idx = item.openSpots.findIndex((sp) => sp.name === pre.name);
        apply(idx >= 0 ? idx : 0);
      }
    };
    select.addEventListener('change', () => apply(select.value === '' ? -1 : Number(select.value)));
    // Buildings with one fixed real place (hospital, academies): pick the type, name and a pin hint
    const preSingle = storage.get('preselect_expansion');
    let single = preSingle && !typeSelect.value ? SINGLE_SPOT_BUILDS()[preSingle.typeId] : null;
    const pickedHospital = single && HOSPITAL_SPOTS.find((h) => h.name === preSingle.name);
    if (pickedHospital) single = { ...single, spot: pickedHospital, buildingName: pickedHospital.name };
    if (single) {
      storage.set('preselect_expansion', null);
      typeSelect.value = String(preSingle.typeId);
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      if (!nameInput.value) nameInput.value = single.buildingName;
      nameInput.dispatchEvent(new Event('change', { bubbles: true }));
      const note = document.createElement('div');
      note.className = 'form-group';
      note.style.cssText = 'background:#fff3cd;padding:6px 8px;border-radius:4px;color:#5c4400';
      note.innerHTML = `${single.icon} <b>${escapeHtml(single.spot.name)}</b>: zet de pin op ${escapeHtml(single.spot.addr)}. ${escapeHtml(single.note)}`;
      nameInput.closest('.form-group, div')?.before(note);
    }
    typeSelect.addEventListener('change', refresh);
    const pre = storage.get('preselect_expansion');
    if (pre && !typeSelect.value) {
      typeSelect.value = String(pre.typeId);
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    refresh();
    return box;
  }

  const HOSPITAL_PRICE = 200000; // build menu, Dec 2026
  const HOSPITAL_SPOT = { name: 'UMC Utrecht', addr: 'Heidelberglaan 100, Utrecht' };
  /** Real hospitals with an SEH in the VRU, in build order (key = word that identifies an owned one by its name). */
  const HOSPITAL_SPOTS = [
    { key: 'umc', ...HOSPITAL_SPOT },
    { key: 'diakonessen', name: 'Diakonessenhuis Utrecht', addr: 'Bosboomstraat 1, Utrecht' },
    { key: 'antonius', name: 'St. Antonius Ziekenhuis Nieuwegein', addr: 'Koekoekslaan 1, Nieuwegein' },
    { key: 'meander', name: 'Meander Medisch Centrum Amersfoort', addr: 'Maatweg 3, Amersfoort' },
  ];
  const HOSPITAL_EXTRA_MAX = 3;
  /**
   * Level-up steps for your own hospitals (more beds). `info` = { buildingId: { options: [{ level, cost }], load: { patients, max } } }
   * as read from each hospital's expand and detail page. Takes the next single level (cheap, repeat when needed); a full emergency department (patients >= max) makes the step much more valuable. Pure.
   */
  function hospitalLevelSteps(buildings, info) {
    return buildings
      .filter((b) => b.building_type === BUILDING.HOSPITAL)
      .map((b) => {
        const { options = [], load } = info[b.id] || {};
        const gains = options.map((o) => ({ ...o, gain: o.level - (b.level || 0) })).filter((o) => o.gain > 0 && o.cost > 0);
        const best = gains.sort((x, y) => x.gain - y.gain)[0]; // one level at a time: small, quick upgrade whenever the SEH is full
        if (!best) return null;
        const full = load && load.patients >= load.max;
        if (load?.max && load.patients / load.max < 0.7) return null; // plenty of room: no extra beds needed yet
        const fill = load?.max ? Math.min(1, load.patients / load.max) : 0.5;
        return {
          tier: 2, kind: 'level', key: 'hospital', icon: '🏥', title: b.caption.trim(), b, cost: best.cost,
          value: 10 + Math.round(40 * fill) + (full ? 20 : 0),
          action: `level ${b.level || 0} → ${best.level} (${best.gain} level${best.gain > 1 ? 's' : ''} meer bedden): ${formatCredits(best.cost)}`,
          why: `${load ? `${load.patients} van ${load.max} bedden bezet${full ? ' — de SEH is vol, ambulances moeten verder rijden' : ''}` : 'bezetting onbekend'} · ${formatCredits(Math.round(best.cost / best.gain))} per level`,
          url: `/buildings/${b.id}/expand`,
        };
      })
      .filter(Boolean);
  }
  /** Real hospitals you do not own yet (an owned one with an unknown name uses up the first free place). Pure. */
  function missingHospitals(buildings) {
    const owned = buildings.filter((b) => b.building_type === BUILDING.HOSPITAL);
    const rest = HOSPITAL_SPOTS.filter((h) => !owned.some((b) => String(b.caption || '').toLowerCase().includes(h.key)));
    const unknown = owned.filter((b) => !HOSPITAL_SPOTS.some((h) => String(b.caption || '').toLowerCase().includes(h.key))).length;
    return rest.slice(unknown);
  }
  /** typeId -> how the build form helps with buildings that have one fixed real place. */
  const SINGLE_SPOT_BUILDS = () => ({
    [BUILDING.HOSPITAL]: { icon: '🏥', spot: HOSPITAL_SPOT, buildingName: HOSPITAL_SPOT.name, note: 'Een eigen ziekenhuis scheelt je ambulances elke rit tientallen kilometers.' },
    ...Object.fromEntries(
      ACADEMY_BUILDS.map((a) => [a.typeId, { icon: a.icon, spot: a.spot, buildingName: a.buildingName, note: 'Hier leid je de politie- of ambulance-opleidingen zelf op, zonder wachtrij van het team.' }]),
    ),
  });
  const EXPANSION_CAR_PRICE = 5000; // DA Noodhulp / Ambulance (read from the shop, Dec 2026)

  /**
   * Ordered to-do list for police + ambulance (pure). Order = value per credit:
   *   1. free parking slot: buy a car (5.000)   2. full building: level up + car (15.000)   3. new bureaus / posts   4. ME
   * Each step carries a running total so the list can show where the budget ends.
   */
  function expansionSteps(status, buildings, vehicles, balance, waiting = {}) {
    const steps = [];
    // Value per step (same scale as the fire plan): waiting patients / police missions you cannot serve weigh most
    const ambOwned = vehicles.filter((v) => buildings.some((b) => b.id === v.building_id && EXPANSION_TYPES[b.building_type] === 'ambulance')).length;
    const ambDeficit = Math.max(0, (waiting.patients || 0) - ambOwned);
    const valueOf = (key, kind) => {
      if (key === 'ambulance') return 8 + Math.min(42, ambDeficit * 3);
      if (key === 'police') return 6 + Math.min(34, (waiting.noodhulp || 0) * 4);
      return kind === 'build' ? 8 : 2;
    };
    buildings
      .filter((b) => EXPANSION_TYPES[b.building_type] && EXPANSION_NAME_RE.test(b.caption || ''))
      .forEach((b) => {
        const key = EXPANSION_TYPES[b.building_type];
        if (key === 'me') return;
        const count = vehicles.filter((v) => v.building_id === b.id).length;
        const slots = (b.level || 0) + 1;
        const levelCost = levelStepPrice(b.level || 0);
        const icon = key === 'police' ? '🚔' : '🚑';
        const what = key === 'police' ? 'DA Noodhulp' : 'Ambulance';
        // A car needs a crew of 2 on top of the crews of the cars already there (unknown count = no gate)
        const crewShort = Number.isFinite(b.personal_count) && b.personal_count < (count + 1) * 2;
        if (count < slots) steps.push({ tier: 1, kind: 'car', crewShort, value: valueOf(key, 'car') * (crewShort ? 0.5 : 1), b, key, cost: EXPANSION_CAR_PRICE, icon, title: b.caption, action: `${count + 1}e ${what} kopen`, why: `plek vrij (${count}/${slots})${crewShort ? ` · ⚠️ personeel ${b.personal_count}, nodig ${(count + 1) * 2}: eerst werven` : ''}`, url: `/buildings/${b.id}/vehicles/new` });
        else if (levelCost)
          steps.push({ tier: 2, kind: 'level', crewShort, value: valueOf(key, 'level') * (crewShort ? 0.5 : 1), b, key, cost: levelCost + EXPANSION_CAR_PRICE, icon, title: b.caption, action: `van level ${b.level || 0} naar level ${(b.level || 0) + 1} + ${what}`, why: `plekken vol (${count}/${slots}): ${formatCredits(levelCost)} level + ${formatCredits(EXPANSION_CAR_PRICE)} auto${crewShort ? ` · ⚠️ personeel ${b.personal_count}, nodig ${(count + 1) * 2}: eerst werven` : ''}`, url: `/buildings/${b.id}/expand` });
      });
    // Beyond the target the plan keeps going up to `stretch` (police 10, ambulance 14) at half value: still on offer in the build menu
    status
      .filter((s) => s.missing > 0 || s.stretch > 0)
      .forEach((s) =>
        s.spots.slice(0, s.missing + s.stretch).forEach((sp, idx) => {
          const extra = idx >= s.missing;
          steps.push({ tier: s.key === 'me' ? 4 : 3, kind: 'build', value: s.key === 'me' && !extra && openOvdpWaiting > 0 ? 40 + 6 * Math.min(openOvdpWaiting, 10) : valueOf(s.key, 'build') * (extra ? 0.5 : 1), shortage: s.key === 'me' && !extra && openOvdpWaiting > 0, key: s.key, cost: s.price + EXPANSION_CAR_PRICE, icon: s.key === 'ambulance' ? '🚑' : '🚔', title: expansionBuildingName(s.key, sp), action: `bouwen (${formatCredits(s.price)}) + eerste auto`, why: `${s.key === 'me' && openOvdpWaiting > 0 ? `extra hoofdbureau voor OvD-P: ${openOvdpWaiting} open meldingen wachten erop, elk hoofdbureau heeft 2 plekken (+40.000 voor de 2e), OvD-P 10.000 per stuk · ` : ''}${extra ? '➕ extra bureau/post boven je doel: meer dekking, nog niet nodig · ' : ''}${sp.addr.replace(/\s*\(.*\)/, '')} · ${sp.calls || ''}`, typeId: s.typeId, spot: sp });
        }),
      );
    // Every patient needs a hospital bed: too few hospitals means ambulances queue at the one you have or drive 35-50 km
    const hospitals = buildings.filter((b) => b.building_type === BUILDING.HOSPITAL).length;
    const posts = buildings.filter((b) => b.building_type === BUILDING.AMBULANCE_STATION || b.building_type === BUILDING.AMBULANCE_POST).length;
    missingHospitals(buildings)
      .slice(0, hospitals ? HOSPITAL_EXTRA_MAX : 1)
      .forEach((spot, i) => {
        steps.push({
          tier: 3, kind: 'build', key: 'hospital', value: (hospitals ? 8 + Math.min(30, posts * 2) : 10 + Math.min(50, (waiting.patients || 0) * 3)) - i, cost: HOSPITAL_PRICE, icon: '🏥',
          title: `Ziekenhuis ${spot.name}`, action: `bouwen (${formatCredits(HOSPITAL_PRICE)})`,
          why: hospitals
            ? `meer patiëntopslag: je hebt ${hospitals} ${hospitals > 1 ? 'ziekenhuizen' : 'ziekenhuis'} voor ${posts} ambulanceposten · ${spot.addr}`
            : 'geen eigen ziekenhuis: patiënten rijden nu 35-50 km naar het AMC; dit maakt elke ambulance veel sneller weer vrij',
          typeId: 2, spot,
        });
      });
    steps.push(...policeAmbulanceSpecials(buildings, vehicles).steps);
    steps.push(...academySteps(buildings));
    const order = (a, b) => a.tier - b.tier || Number(!!a.crewShort) - Number(!!b.crewShort) || (a.key === b.key ? 0 : a.key === 'police' ? -1 : 1) || a.cost - b.cost;
    steps.sort(order);
    let sum = 0;
    return steps.map((st, i) => {
      sum += st.cost;
      return { ...st, n: i + 1, total: sum, fits: balance == null || sum <= balance };
    });
  }

  const TIER_TITLES = {
    0: ['0️⃣ EERST: PERSONEEL OPLEIDEN', 'voertuigen met een opleiding hebben anders niemand die ze kan rijden'],
    1: ['1️⃣ GOEDKOOPST: ENKEL EEN AUTO KOPEN', 'plek is al vrij, 5.000 per extra eenheid'],
    2: ['2️⃣ GEBOUW UITBOUWEN + AUTO', 'eerst level omhoog (10.000+), dan de auto erbij'],
    3: ['3️⃣ NIEUWE BUREAUS EN STANDPLAATSEN', 'meer dekking in de regio'],
    4: ['4️⃣ HOOFDBUREAU (ME)', 'groot, pas als de rest staat'],
    5: ['5️⃣ SPECIALS: UITBREIDING + OPLEIDING', 'eerst de uitbreiding op het gebouw, dan het voertuig; opleiding en personeel zelf regelen'],
  };

  function renderExpansion(stations, buildings, balance, vehicles = [], waiting = {}) {
    const wrap = document.createElement('div');
    const status = expansionStatus(stations, buildings);
    status.filter((s) => s.missing === 0).forEach((s) => recordAchievements([`expansion_${s.key}`]));
    const steps = expansionSteps(status, buildings, vehicles, balance, waiting);
    const forceAll = document.createElement('a');
    forceAll.href = '#';
    forceAll.className = 'btn btn-xs btn-warning';
    forceAll.style.marginBottom = '8px';
    forceAll.textContent = '🔁 Alle politie- en ambulancevoertuigen nu hernoemen';
    forceAll.addEventListener('click', async (e) => {
      e.preventDefault();
      forceAll.textContent = 'Bezig…';
      const n = await forceRenameExpansion().catch(() => -1);
      forceAll.textContent = n < 0 ? 'Mislukt, probeer opnieuw' : `${n} hernoemd`;
    });
    wrap.append(forceAll);
    if (!steps.length) {
      wrap.insertAdjacentHTML('beforeend', '<div><small class="text-muted">Politie, ambulance en ME staan op het streefaantal. Volgende stap: brandweer-extra (drone, rietkap, blusrobot): die leveren nu pas echt op.</small></div>');
      return wrap;
    }
    const first = steps.find((st) => !st.fits);
    const afford = steps.filter((st) => st.fits).length;
    wrap.insertAdjacentHTML('beforeend', `<div style="margin-bottom:8px"><b style="font-size:15px">Volgorde: goedkoop en veel opbrengst eerst</b><br><small class="text-muted">Politieauto's worden in 2685 meldingtypes gevraagd en je hebt er nu per bureau maar 1. ${
      balance != null ? `Budget ${formatCredits(balance)}: ${afford} van ${steps.length} stappen passen er nu in.` : ''
    }</small></div>`);
    let lastTier = 0;
    steps.forEach((st) => {
      if (st.tier !== lastTier) {
        lastTier = st.tier;
        const [t, sub] = TIER_TITLES[st.tier];
        const h = document.createElement('div');
        h.style.cssText = 'margin:12px 0 4px;padding:4px 6px;background:rgba(255,255,255,.08);border-left:4px solid #f0ad4e';
        h.innerHTML = `<b style="font-size:14px">${t}</b> <small class="text-muted">${sub}</small>`;
        wrap.append(h);
      }
      const row = document.createElement('div');
      row.dataset.mksStep = st.fits && (!first || st.n < first.n) ? 'now' : 'later';
      row.style.cssText = `display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;padding:4px 6px;${st.fits ? 'border:1px solid #5cb85c;' : 'opacity:.8;border:1px solid #666;'}`;
      row.innerHTML = `<span><span style="font-size:20px;font-weight:bold">${st.n}.</span> <b style="font-size:17px">${st.icon} ${escapeHtml(st.title)}</b><br><span style="font-size:14px"><b>${escapeHtml(st.action)}</b> · ${formatCredits(st.cost)}</span><br><small class="text-muted">${escapeHtml(st.why)} · totaal t/m deze stap ${formatCredits(st.total)} ${st.fits ? '✅ past in budget' : '⏳ nog niet genoeg'}</small></span>`;
      const a = document.createElement('a');
      a.href = '#';
      a.className = `btn ${st.fits ? 'btn-success' : 'btn-default'}`;
      a.style.whiteSpace = 'nowrap';
      a.textContent = st.kind === 'car' ? 'Auto kopen' : st.kind === 'level' ? 'Uitbouwen' : st.kind === 'special' ? 'Gebouw' : 'Bouwen';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (st.kind === 'build') {
          storage.set('preselect_expansion', { typeId: st.typeId, name: st.spot.name });
          const menu = document.querySelector('a#build_new_building');
          if (menu) menu.click();
          else openLightbox('/buildings/new');
        } else openLightbox(st.url);
      });
      row.append(a);
      wrap.append(row);
    });
    const blocked = policeAmbulanceSpecials(buildings, vehicles).blocked;
    if (blocked.length) {
      const bl = document.createElement('div');
      bl.style.margin = '6px 0';
      bl.innerHTML = `<small class="text-muted">⏳ Nog niet mogelijk: ${blocked.map((x) => `${escapeHtml(x.item.label)} (${escapeHtml(x.reason)})`).join(' · ')}.</small>`;
      wrap.append(bl);
    }
    const dem = document.createElement('div');
    dem.style.cssText = 'margin:6px 0';
    dem.innerHTML = `<small class="text-muted">Wat meldingen vragen (aantal meldingtypes): ${EXPANSION_DEMAND.map((d) => `${escapeHtml(d.label)} ${d.n}×`).join(' · ')}.</small>`;
    wrap.append(dem);
    const more = document.createElement('details');
    more.innerHTML = '<summary style="cursor:pointer"><small>Kosten per voertuig en uitbreiding</small></summary>';
    more.append(renderExpansionCosts());
    wrap.append(more);
    const foot = document.createElement('small');
    foot.className = 'text-muted';
    foot.textContent =
      'Regionaal: MICU 09-301/302, OvD-G 09-380/381, MMT 09-901 (UMC), motor 09-331…337, helikopter Zulu 80.1x. Plaatsen volgens RAVU (14 standplaatsen) en het forum-overzicht van de politie-basisteams (2018, kan wat verouderd zijn).';
    wrap.append(foot);
    return wrap;
  }
  /* ------------------------------------------------------------------ */
  /* Police & ambulance specials: extension + education + posts + crew    */
  /* ------------------------------------------------------------------ */

  /**
   * Specials of police bureaus and ambulance posts, read from the shop pages and building pages (Dec 2026).
   * ext: building extension that must exist on the SAME building (type_id as in /api/buildings `extensions`), price in credits.
   * posts: how many bureaus / ambulance posts the game demands before the vehicle can be bought.
   * demand: number of mission types that ask for it (EXPANSION_DEMAND where known, otherwise a modest guess).
   * `after`: id of an item that has to be bought first (Berger-G needs the Berger-K extension).
   */
  const POLICE_AMBULANCE_SPECIALS = [
    { id: 'bike', crew: 2, cat: 'police', label: 'DB-Bike', re: /\bDB-?Bike\b/i, price: 8000, posts: 6, education: 'Biketeam', demand: 99 },
    { id: 'dmp', crew: 1, cat: 'police', label: 'DM-P', re: /\bDM-?P\b/i, price: 15000, posts: 10, education: 'Motoragent', demand: 55 },
    { id: 'sivp', crew: 2, cat: 'police', label: 'SIV-P', re: /\bSIV-?P\b/i, price: 35000, ext: { typeId: 12, name: 'LE-Dienst Infrastructuur', price: 100000 }, education: 'Chauffeur Dienst Infra', demand: 55 },
    { id: 'voa', crew: 2, cat: 'police', label: 'DB-VOA', re: /\bDB-?VOA\b/i, price: 50000, ext: { typeId: 12, name: 'LE-Dienst Infrastructuur', price: 100000 }, education: 'Verkeersongevallen Analist', demand: 55 },
    { id: 'bergerk', crew: 2, cat: 'police', label: 'Berger-K', re: /\bBerger-?K\b/i, price: 25000, ext: { typeId: 13, name: 'Berger-K', price: 150000 }, education: 'Berger Training', demand: 40, ownSlot: true },
    { id: 'bergerg', crew: 2, cat: 'police', label: 'Berger-G', re: /\bBerger-?G\b/i, price: 50000, ext: { typeId: 14, name: 'Berger-G', price: 150000 }, education: 'Berger Training', demand: 40, needsExt: 13, ownSlot: true },
    { id: 'tev', crew: 1, cat: 'police', label: 'DB-TEV', re: /\bDB-?TEV\b/i, price: 25000, ext: { typeId: 15, name: 'Team Explosieven Veiligheid', price: 150000 }, education: 'Bomverkenner', demand: 30, ownSlot: true },
    // Police head office (type 11): every extension brings its own parking places, so no level is needed. Price = one of each vehicle (starter set).
    { id: 'ovdp2', crew: 1, cat: 'police', hq: true, ownSlot: true, label: 'OvD-P (2e)', re: /\bOVD-?P\b/i, minOwned: 2, price: 10000, ext: { typeId: 0, name: '2e OvD-P', price: 40000 }, education: 'Officier van Dienst - Politie', demand: 1966 },
    { id: 'me1', crew: 6, cat: 'police', hq: true, ownSlot: true, label: 'ME-sectie (ME Commando + ME Flex)', re: /\bME[- ]?(Flex|Commando)/i, price: 20000, ext: { typeId: 1, name: 'Mobiele Eenheid, Sectie', price: 100000 }, education: 'Mobiele Eenheid', demand: 150 },
    { id: 'me2', crew: 4, cat: 'police', hq: true, ownSlot: true, label: 'ME 2e sectie (ME Flex)', re: /\bME[- ]?Flex/i, minOwned: 4, price: 10000, ext: { typeId: 6, name: 'Mobiele Eenheid, 2e Sectie', price: 100000 }, education: 'Mobiele Eenheid', demand: 150 },
    { id: 'meae', crew: 6, cat: 'police', hq: true, ownSlot: true, label: 'ME-AE', re: /\bME-?AE\b/i, price: 20000, ext: { typeId: 5, name: 'Mobiele Eenheid, Aanhoudingseenheid', price: 100000 }, education: 'ME - Aanhoudingseenheid', demand: 60 },
    { id: 'dogs', crew: 4, cat: 'police', hq: true, ownSlot: true, label: 'Hondenbrigade (DA + DB Hondengeleider)', re: /Hondengeleider/i, price: 18000, ext: { typeId: 2, name: 'Hondenbrigade', price: 100000 }, education: 'Hondengeleider', demand: 121 },
    { id: 'av', crew: 2, cat: 'police', hq: true, ownSlot: true, label: 'DB-AV', re: /\bDB-?AV\b/i, price: 20000, ext: { typeId: 4, name: 'Arrestantenvervoer', price: 100000 }, education: null, demand: 52 },
    { id: 'horses', crew: 6, cat: 'police', hq: true, ownSlot: true, label: 'Bereden Brigade (DAT-NH + VW-BB + BB-A)', re: /\b(VW-?BB|DAT-?NH|BB-?A)\b/i, price: 60000, ext: { typeId: 7, name: 'Bereden Brigade', price: 100000 }, education: 'Bereden Brigade', demand: 42 },
    { id: 'at', crew: 6, cat: 'police', hq: true, ownSlot: true, label: 'Arrestatieteam (AT-C, AT-M, AT-O)', re: /\bAT-[CMO]\b/i, price: 35000, ext: { typeId: 3, name: 'Arrestatieteam', price: 200000 }, education: 'Operator AT', demand: 40 },
    { id: 'ww', crew: 4, cat: 'police', hq: true, ownSlot: true, label: 'Waterwerper', re: /Waterwerper/i, price: 50000, ext: { typeId: 8, name: 'Waterwerper', price: 100000 }, education: 'ME - Waterwerper', demand: 25 },
    { id: 'drone', crew: 3, cat: 'police', hq: true, ownSlot: true, label: 'DB-DRONE', re: /\bDB-?DRONE\b/i, price: 60000, ext: { typeId: 9, name: 'Drone Team Politie', price: 100000 }, education: 'Drone Flightcrew', demand: 30 },
    { id: 'ovdg', crew: 1, cat: 'ambulance', label: 'OvD-G', re: /\bOvD-?G\b/i, price: 25000, posts: 8, education: 'Officier van Dienst Geneeskunde', demand: 150 },
    { id: 'ovdgrr', crew: 1, cat: 'ambulance', label: 'DA OVDG-RR', re: /\bOVDG-?RR\b/i, price: 27500, posts: 10, education: 'Officier van Dienst Geneeskunde', demand: 100 },
    { id: 'micu', crew: 3, cat: 'ambulance', label: 'MICU', re: /\bMICU\b/i, price: 30000, posts: 15, education: 'Intensive Care Team', demand: 120 },
    { id: 'ggb', crew: 6, cat: 'ambulance', label: 'GGB', re: /\bGGB\b/i, price: 45000, ext: { typeId: 1, name: 'Grootschalige Geneeskundige Bijstand', price: 200000 }, education: 'Geneeskundige bijstandsverlener', demand: 1097, ownSlot: true },
    { id: 'nht', crew: 4, cat: 'ambulance', label: 'NHT', re: /\bNHT\b/i, price: 15000, ext: { typeId: 1, name: 'Grootschalige Geneeskundige Bijstand', price: 200000 }, education: 'Noodhulpteam', demand: 600, ownSlot: true },
  ];

  /**
   * Which academy trains an education. Read from the fire academy's course list (Dec 2026): Berger Training, Noodhulpteam
   * and Geneeskundige bijstandsverlener are fire-academy courses, so NHT/GGB/Berger need no new academy. Every other
   * police / ambulance education needs the police academy or the medical school (the latter is an assumption: its course
   * list cannot be seen before you own one).
   */
  const FIRE_ACADEMY_EDUCATION = /Berger Training|Noodhulpteam|Geneeskundige bijstand/i;
  const academyOf = (item) =>
    !item.education
      ? null
      : FIRE_ACADEMY_EDUCATION.test(item.education)
        ? item.cat === 'ambulance' && (academyStates?.ambulance?.catalog || []).some((c) => c.toLowerCase() === item.education.toLowerCase()) ? 'ambulance' : null
        : item.cat;
  // These courses are only offered at the fire academy, which only lists fire stations (verified live): police/ambulance staff cannot take them there, so where they are trained is unknown

  /** Real-world places of the two academies (politieacademie.nl: concern location Apeldoorn; UMC Utrecht as the region's medical faculty). */
  const ACADEMY_BUILDS = [
    {
      key: 'police_academy', cat: 'police', typeId: BUILDING.POLICE_ACADEMY, price: 500000, icon: '🚔', label: 'Politieacademie',
      spot: { name: 'Apeldoorn', addr: 'Arnhemseweg 348, 7334 AC Apeldoorn (hoofdlocatie Politieacademie)', calls: '' }, buildingName: 'POL Academie Apeldoorn',
    },
    {
      key: 'ambulance_academy', cat: 'ambulance', typeId: BUILDING.MEDICAL_FACULTY, price: 500000, icon: '🚑', label: 'Universiteit Faculteit Geneeskunde',
      spot: { name: 'UMC Utrecht', addr: 'Heidelberglaan 100, Utrecht (UMC Utrecht / Universiteit Utrecht)', calls: '' }, buildingName: 'AWB Academie UMC Utrecht',
    },
  ];

  const POLICE_SHOP_TYPES = [BUILDING.POLICE_STATION, BUILDING.POLICE_SMALL];
  const AMBULANCE_SHOP_TYPES = [BUILDING.AMBULANCE_STATION, BUILDING.AMBULANCE_POST];

  /**
   * Personnel pages of police / ambulance buildings (buildingId -> people with education, status, bound vehicle). The game
   * lists "Opleiding" per person and "In opleiding: X" as status, so trained staff CAN be checked. null = not loaded (yet).
   */
  let policeEducation = null;
  let policeEducationLoadedAt = 0;
  async function loadPoliceEducation(buildings, vehicles) {
    if (policeEducation && Date.now() - policeEducationLoadedAt < 5 * 60e3) return policeEducation;
    const hosts = buildings.filter((b) => [...POLICE_SHOP_TYPES, ...AMBULANCE_SHOP_TYPES, BUILDING.POLICE_HQ].includes(b.building_type));
    const loaded = {};
    await Promise.all(hosts.map(async (b) => { loaded[b.id] = await loadStationPersonnel(b, vehicles).catch(() => null); }));
    if (Object.values(loaded).some(Boolean)) {
      policeEducation = Object.fromEntries(Object.entries(loaded).filter(([, v]) => v));
      policeEducationLoadedAt = Date.now();
    }
    return policeEducation;
  }

  /** Trained staff of one building for an education: {trained, free (not bound to a vehicle), training}; null when unknown. Pure. */
  function educationAt(building, education, people = policeEducation?.[building.id]) {
    if (!people) return null;
    const key = String(education).toLowerCase();
    const trained = people.filter((p) => String(p.education || '').toLowerCase().includes(key));
    return {
      trained: trained.length,
      free: trained.filter((p) => p.boundVehicleId == null).length,
      training: people.filter((p) => /in opleiding/i.test(p.status || '') && String(p.status).toLowerCase().includes(key)).length,
    };
  }
  const educationState = (e) => (!e ? 'unknown' : e.free > 0 ? 'ok' : e.training > 0 ? 'training' : 'none');

  /**
   * Next special purchases for police and ambulance (pure). Per item: do you have enough posts, which building takes it
   * (one that already has the extension, else one with a free slot), what the extension adds, and what education is needed.
   * Items you already own (caption match) and items whose post requirement is not met are left out / reported as blocked.
   * Returns plan steps in the same shape as `expansionSteps` (kind 'special').
   */
  function policeAmbulanceSpecials(buildings, vehicles) {
    const steps = [];
    const blocked = [];
    const rows = []; // one overview row per item (owned / blocked / still to do), for the specialists card
    const groups = { hq: buildings.filter((b) => b.building_type === BUILDING.POLICE_HQ), police: buildings.filter((b) => POLICE_SHOP_TYPES.includes(b.building_type)), ambulance: buildings.filter((b) => AMBULANCE_SHOP_TYPES.includes(b.building_type)) };
    // Earlier items in this list already pay for an extension / level on the same building: do not charge it twice
    const plannedExt = new Set();
    const used = {};
    const extra = {};
    const hasExt = (b, typeId) => (b.extensions || []).some((e) => e.type_id === typeId) || plannedExt.has(`${b.id}:${typeId}`);
    // An extension that is bought but still being built: ready at `available_at`
    const pendingOf = (b, typeId) => (b.extensions || []).find((e) => e.type_id === typeId && e.available === false) || null;
    const eduDone = new Set();
    const academyBuilding = (cat) => buildings.find((b) => b.building_type === (cat === 'fire' ? BUILDING.FIRE_ACADEMY : cat === 'police' ? BUILDING.POLICE_ACADEMY : BUILDING.MEDICAL_FACULTY));
    // First step for everything that needs trained staff: nobody trained and nobody in training yet -> train people
    const educationStep = (host, item) => {
      const key = `${host.id}:${item.education}`;
      if (eduDone.has(key)) return;
      eduDone.add(key);
      if (!academyOf(item)) return; // no verified place to train these
      const academy = academyBuilding(academyOf(item));
      steps.push({
        tier: 0, kind: 'special', edu: true, waiting: !academy, value: 40 + 6 * Math.log10(item.demand), cost: 0, key: item.cat, icon: '🎓', title: host.caption, b: host,
        action: `${item.education}: personeel opleiden`,
        why: academy
          ? `Nu niemand opgeleid: start de les op ${academy.caption} voor medewerkers van ${host.caption}. Zonder opgeleide bemanning kan ${item.label} niet uitrukken${(() => { const l = academyLine(academyOf(item), academyStates?.[academyOf(item)]); return l ? ` · ${l}` : ''; })()} · ${item.demand}× gevraagd in meldingtypes`
          : `Eerst de ${academyOf(item) === 'police' ? 'Politieacademie' : 'medische faculteit'} bouwen, daarna personeel opleiden`,
        url: academy ? `/buildings/${academy.id}` : `/buildings/${host.id}`, typeId: null,
      });
    };
    const slotsFree = (b) => Math.max(0, (b.level || 0) + 1 + (extra[b.id] || 0) - vehicles.filter((v) => v.building_id === b.id).length - (used[b.id] || 0));
    POLICE_AMBULANCE_SPECIALS.forEach((item) => {
      const posts = item.hq ? groups.hq : groups[item.cat];
      const row = { item, cat: item.cat, status: 'todo', reason: '', ext: item.ext ? 'missing' : null, waitDays: 0, academy: academyOf(item) };
      rows.push(row);
      if (!posts.length) {
        row.status = 'nopost';
        row.reason = item.hq ? 'nog geen hoofdbureau' : item.cat === 'police' ? 'nog geen politiebureau' : 'nog geen ambulancepost';
        return;
      }
      const ownedCount = vehicles.filter((v) => item.re.test(v.caption || '') && posts.some((b) => b.id === v.building_id)).length;
      if (ownedCount >= (item.minOwned || 1)) { // already owned
        row.status = 'owned';
        row.ext = item.ext ? 'ready' : null;
        const ownedAt = item.education ? vehicles.find((v) => item.re.test(v.caption || '') && posts.some((b) => b.id === v.building_id)) : null;
        const host = ownedAt && posts.find((b) => b.id === ownedAt.building_id);
        row.edu = host ? educationState(educationAt(host, item.education)) : null;
        if (host && row.edu === 'none') educationStep(host, item); // vehicle stands idle: nobody can drive it
        return;
      }
      if (item.posts && groups[item.cat].length < item.posts) {
        const reason = `vanaf ${item.posts} ${item.cat === 'police' ? 'politiebureaus' : 'ambulanceposten'} (je hebt er ${groups[item.cat].length})`;
        blocked.push({ item, reason });
        row.status = 'blocked';
        row.reason = reason;
        return;
      }
      // Berger-G needs the Berger-K extension on the same building first
      const candidates = item.needsExt ? posts.filter((b) => hasExt(b, item.needsExt)) : posts;
      if (!candidates.length) {
        blocked.push({ item, reason: 'eerst Berger-K (uitbreiding) op een bureau' });
        row.status = 'blocked';
        row.reason = 'eerst Berger-K (uitbreiding) op een bureau';
        return;
      }
      // Cheapest host: missing extension + (when its parking is full) the next level; ties go to the higher level
      const hostCost = (b) =>
        (item.ext && !hasExt(b, item.ext.typeId) ? item.ext.price : 0) +
        (!item.ownSlot && slotsFree(b) === 0 ? levelStepPrice((b.level || 0) + (extra[b.id] || 0)) : 0);
      const best = [...candidates].sort((a, b) => hostCost(a) - hostCost(b) || (b.level || 0) - (a.level || 0))[0];
      const extNeeded = item.ext && !hasExt(best, item.ext.typeId) ? item.ext : null;
      const needsLevel = !item.ownSlot && slotsFree(best) === 0;
      const levelCost = needsLevel ? levelStepPrice((best.level || 0) + (extra[best.id] || 0)) : 0;
      if (needsLevel) extra[best.id] = (extra[best.id] || 0) + 1;
      if (!item.ownSlot) used[best.id] = (used[best.id] || 0) + 1;
      if (extNeeded) plannedExt.add(`${best.id}:${extNeeded.typeId}`);
      const pending = item.ext ? pendingOf(best, item.ext.typeId) : null;
      const waitDays = pending?.available_at ? Math.max(0, Math.ceil((new Date(pending.available_at).getTime() - Date.now()) / 86400e3)) : pending ? 1 : 0;
      const cost = item.price + (extNeeded?.price || 0) + levelCost;
      row.cost = cost;
      row.ext = !item.ext ? null : pending ? 'pending' : extNeeded ? 'missing' : 'ready';
      row.waitDays = waitDays;
      // Education cannot be checked for police/ambulance staff: the value is lowered a bit, and the step says what to arrange
      // Crew: people already needed for the vehicles standing there + this set (unknown count = no gate)
      const crewNow = vehicles.filter((v) => v.building_id === best.id).reduce((n, v) => n + (v.max_personnel_override || 2), 0);
      const crewNeed = crewNow + (item.crew || 2);
      const crewShort = Number.isFinite(best.personal_count) && best.personal_count < crewNeed;
      const eduInfo = item.education ? educationAt(best, item.education) : null;
      const eduState = item.education ? educationState(eduInfo) : null;
      row.edu = eduState;
      row.eduInfo = eduInfo;
      // Only the vehicles where the education is the one thing still missing get a first step; the others just say it in their row
      if (eduState === 'none' && !extNeeded && !needsLevel && !crewShort) educationStep(best, item);
      // Education cannot be checked, and a pending extension blocks the purchase for days: both rank the step lower
      const value = (4 + 6 * Math.log10(item.demand)) * (!item.education ? 0.9 : eduState === 'ok' ? 1 : eduState === 'training' ? 0.6 : eduState === 'none' ? 0.3 : !academyOf(item) ? 0.7 : 0.4) * (crewShort ? 0.5 : 1) * (pending ? 0.3 : 1);
      const parts = [
        pending ? `⏳ uitbreiding ${item.ext.name} wordt nog gebouwd (nog ±${waitDays} dag${waitDays === 1 ? '' : 'en'}): daarna pas kopen` : null,
        extNeeded ? `🧩 eerst uitbreiding ${extNeeded.name} (${formatCredits(extNeeded.price)})` : null,
        needsLevel ? `plekken vol: level omhoog (${formatCredits(levelCost)})` : null,
        crewShort ? `⚠️ personeel ${best.personal_count}, nodig ${crewNeed}: eerst werven` : null,
        item.education
          ? eduState === 'ok'
            ? `🎓 ${eduInfo.free} opgeleid voor ${item.education} beschikbaar`
            : eduState === 'training'
              ? `🎓 ${eduInfo.training} in opleiding voor ${item.education}: nog even wachten`
              : eduState === 'none'
                ? (academyOf(item) ? `🎓 niemand opgeleid voor ${item.education}: eerst opleiden (stap bovenaan)` : `🎓 niemand opgeleid voor ${item.education}: de brandweeracademie biedt dit alleen aan brandweerpersoneel aan, zoek waar je dit voor dit bureau kunt volgen`)
                : !academyOf(item)
                  ? `🎓 ${item.education} is een brandweercursus: onduidelijk waar je dit voor dit bureau volgt`
                  : `🎓 zorg dat iemand opgeleid is als ${item.education}${academyOf(item) === 'police' ? ' (Politieacademie)' : ' (medische faculteit)'}`
          : null,
        `${item.demand}× gevraagd in meldingtypes`,
      ].filter(Boolean);
      steps.push({
        tier: 5, kind: 'special', eduUnverified: eduState === 'unknown' && !!academyOf(item), waiting: !!pending || eduState === 'none', crewShort, value, cost, key: item.cat, icon: item.cat === 'police' ? '🚔' : '🚑', title: best.caption, b: best,
        action: `${item.label} kopen`, why: parts.join(' · '), url: `/buildings/${best.id}`, typeId: null,
      });
    });
    return { steps, blocked, rows };
  }

  /**
   * Plan steps to build the police academy / medical school (pure). Worth = the mission types of the specials that need an
   * education only that academy gives. Not offered once you own one. The ambulance one is damped until you have enough posts
   * for the specials it unlocks (OvD-G / MICU need 8-15 posts), and because its course list is unverified.
   */
  function academySteps(buildings) {
    const posts = buildings.filter((b) => AMBULANCE_SHOP_TYPES.includes(b.building_type)).length;
    return ACADEMY_BUILDS.filter((a) => !buildings.some((b) => b.building_type === a.typeId)).map((a) => {
      const needs = POLICE_AMBULANCE_SPECIALS.filter((i) => academyOf(i) === a.cat);
      const demand = needs.reduce((n, i) => n + i.demand, 0);
      const damp = a.cat === 'ambulance' ? Math.min(1, posts / 8) * 0.5 : 0.8;
      return {
        tier: 3, kind: 'build', key: a.key, value: (4 + 6 * Math.log10(Math.max(10, demand))) * damp, cost: a.price, icon: a.icon, title: a.buildingName,
        action: `bouwen (${formatCredits(a.price)})`, typeId: a.typeId, spot: a.spot, eduUnverified: a.cat === 'ambulance',
        why: `📍 ${a.spot.addr} · leidt op voor ${needs.map((i) => i.education).filter((x, k, arr) => arr.indexOf(x) === k).join(', ')} (${demand}× gevraagd in meldingtypes)${
          a.cat === 'ambulance' ? ` · pas zinvol vanaf 8 ambulanceposten (je hebt er ${posts})` : ''
        } · let op: NHT, GGB en Berger kun je op de brandweeracademie alleen voor brandweerpersoneel volgen`,
      };
    });
  }


  /**
   * "Specialisten & opleidingen" for police or ambulance, same idea as the fire one: per special unit what you own, whether its
   * extension is ready / being built / missing, which education it needs and where that is taught. Education of police and
   * ambulance staff cannot be read from the game, so it is shown as a to-do, not as a status.
   */
  function renderUnitSpecialists(cat, buildings, vehicles) {
    const wrap = document.createElement('div');
    const rows = policeAmbulanceSpecials(buildings, vehicles).rows.filter((r) => r.cat === cat);
    const academyName = { fire: 'je brandweeracademie', police: 'de Politieacademie', ambulance: 'de medische faculteit' };
    const hasAcademy = (a) => (a === 'fire' ? buildings.some((b) => b.building_type === BUILDING.FIRE_ACADEMY) : a === 'police' ? buildings.some((b) => b.building_type === BUILDING.POLICE_ACADEMY) : buildings.some((b) => b.building_type === BUILDING.MEDICAL_FACULTY));
    const icon = { owned: '✅', todo: '🛒', blocked: '🔒', nopost: '🔒' };
    const extText = (r) => (r.ext === 'ready' ? 'uitbreiding klaar' : r.ext === 'pending' ? `⏳ uitbreiding wordt nog gebouwd (±${r.waitDays} d)` : r.ext === 'missing' ? `🧩 uitbreiding ${escapeHtml(r.item.ext.name)} ${formatCredits(r.item.ext.price)}` : '');
    const academyNote = academyLine(cat, academyStates?.[cat]);
    wrap.innerHTML = (academyNote ? `<div style="margin-bottom:6px"><small>${escapeHtml(academyNote)}</small></div>` : '') + (rows.length
      ? rows
          .map((r) => {
            const state = { ok: '✅ opgeleid', training: '⏳ in opleiding', none: '⚠️ niemand opgeleid' }[r.edu] || '';
            const edu = r.item.education
              ? `🎓 ${escapeHtml(r.item.education)} <span class="text-muted">(${r.academy ? `${academyName[r.academy]}${hasAcademy(r.academy) ? '' : ': nog geen'}` : 'brandweercursus: de UMC Academie moet hem aanbieden, nog niet in de lijst gezien'})</span>${state ? ` <b>${state}</b>` : ''}`
              : '';
            const bits = [r.status === 'owned' ? 'in bezit' : r.status === 'todo' ? `kopen ${formatCredits(r.cost || r.item.price)}` : escapeHtml(r.reason), extText(r), edu, `${r.item.demand}× gevraagd`].filter(Boolean);
            return `<div style="margin-bottom:5px"><b>${icon[r.status]} ${escapeHtml(r.item.label)}</b><br><small class="text-muted">${bits.join(' · ')}</small></div>`;
          })
          .join('')
      : '<small class="text-muted">Nog geen gebouw waar dit bij hoort.</small>');
    return wrap;
  }
  /* ------------------------------------------------------------------ */
  /* Academies: free classroom?, running courses, learned course lists   */
  /* ------------------------------------------------------------------ */

  const ACADEMY_TYPES = { fire: BUILDING.FIRE_ACADEMY, police: BUILDING.POLICE_ACADEMY, ambulance: BUILDING.MEDICAL_FACULTY };

  /**
   * Reads an academy page (pure). The course picker only exists while a classroom is free, so `catalog` is [] when
   * "Alle klaslokalen zijn bezet" is shown. `running` = courses in the table with the end time from the game's timer.
   */
  function parseAcademyPage(doc, now = Date.now()) {
    const html = doc.documentElement.innerHTML;
    const catalog = [...doc.querySelectorAll('#education_select option')].map((o) => o.textContent.replace(/\s*\(\d+ dagen?\)\s*$/, '').trim()).filter((x) => x && !/^Selecteer/i.test(x));
    const running = [...doc.querySelectorAll('#building_schooling_table tbody tr')].map((tr) => {
      const end = Number((tr.querySelector('[data-end-time]')?.getAttribute('data-end-time') || '').replace(/\D/g, '')) || 0;
      return { name: tr.cells[0]?.textContent.trim() || '', running: /Ja/i.test(tr.cells[1]?.textContent || ''), freePlaces: Number((tr.cells[2]?.textContent || '').trim()) || 0, endsAt: end, msLeft: end ? Math.max(0, end - now) : 0 };
    }).filter((r) => r.name);
    return { roomFree: !/Alle klaslokalen zijn bezet/i.test(html) && (catalog.length > 0 || !running.length), catalog, running };
  }

  /** "3 dagen 4 uur" / "5 uur" / "20 min" for a duration in ms. */
  const formatSpan = (ms) => {
    const m = Math.round(ms / 60e3);
    if (m >= 1440) return `${Math.floor(m / 1440)} dgn ${Math.round((m % 1440) / 60)} uur`;
    return m >= 60 ? `${Math.round(m / 60)} uur` : `${Math.max(1, m)} min`;
  };

  let academyStates = null;
  let academyLoadedAt = 0;
  /** { fire|police|ambulance: {building, roomFree, catalog, running[]} } per academy you own; course lists seen once are remembered. */
  async function loadAcademies(buildings) {
    if (academyStates && Date.now() - academyLoadedAt < 3 * 60e3) return academyStates;
    const out = {};
    await Promise.all(
      Object.entries(ACADEMY_TYPES).map(async ([cat, typeId]) => {
        const b = buildings.find((x) => x.building_type === typeId);
        if (!b) return;
        try {
          const st = parseAcademyPage(await fetchDoc(`/buildings/${b.id}`));
          const known = storage.get(`academy_catalog_${cat}`) || [];
          if (st.catalog.length) storage.set(`academy_catalog_${cat}`, st.catalog);
          out[cat] = { building: b, ...st, catalog: st.catalog.length ? st.catalog : known, catalogLive: st.catalog.length > 0 };
        } catch (e) {
          log('academy page failed', cat, e);
        }
      }),
    );
    academyStates = out;
    academyLoadedAt = Date.now();
    return out;
  }

  /** One short line about the classrooms of an academy (pure): free, or busy with what and until when. */
  function academyLine(cat, st, now = Date.now()) {
    const label = { fire: 'brandweeracademie', police: 'Politieacademie', ambulance: 'UMC Academie' }[cat];
    if (!st) return null;
    if (st.roomFree) return `🏫 ${label}: klaslokaal vrij, je kunt nu een les starten`;
    const run = st.running.filter((r) => r.running).map((r) => `${r.name}${r.endsAt ? ` (nog ${formatSpan(r.endsAt - now)})` : ''}`);
    return `🏫 ${label}: alle klaslokalen bezet${run.length ? ` door ${run.join(', ')}` : ''}${st.running.some((r) => r.freePlaces > 0) ? ' · er zijn nog vrije plaatsen in een lopende les' : ''}`;
  }
  /* ------------------------------------------------------------------ */
  /* Shortage-driven advice: unique vehicles that open missions wait for  */
  /* ------------------------------------------------------------------ */

  // Shop prices (credits) read from the vehicle shop, Dec 2026; other kinds fall back to an estimate
  const SHORTAGE_PRICE = { platform_trucks: 10000, mobile_command_vehicles: 25500, elw3: 27500, water_tankers: 17000, gwmess: 18300, hazmat_vehicles: 19200, spokesman: 15000, diver_units: 10000, diver_trailer: 9000, thatched_firefighting: 31000, livestock_hoist: 31000 };
  // DB-RI and DB-VI are bought together with their trailer (RIA / VIA, 6.000 each): 25.000 + 6.000 per set, 2 parking slots
  const SHORTAGE_TRAILER = { thatched_firefighting: 'RIA', livestock_hoist: 'VIA' };
  const SHORTAGE_SLOTS = { thatched_firefighting: 2, livestock_hoist: 2 };
  // Education the shop names for the vehicle (blue bar); null = none needed, anyone can drive it (WT/SL)
  const SHORTAGE_TRAINING = {
    platform_trucks: null,
    mobile_command_vehicles: 'Hoofd Officier van Dienst - Brandweer (brandweeracademie)',
    elw3: 'Brandweerchauffeur-zwaar (brandweeracademie)',
    hazmat_vehicles: 'Adviseur Gevaarlijke Stoffen (brandweeracademie)',
    gwmess: 'Verkenningseenheid Brandweer (brandweeracademie)',
    spokesman: 'Voorlichter (brandweeracademie)',
    diver_units: 'Duiker/Duikploegleider (brandweeracademie, bemanning min. 4)',
    diver_trailer: null,
    water_tankers: null,
    thatched_firefighting: 'Specialist Rietdakbrandbestrijder (brandweeracademie, min. 2 personen)',
    livestock_hoist: 'Veeredder (brandweeracademie, min. 4 personen)',
  };
  const SHORTAGE_MIN_BY_KIND = { diver_trailer: 1 }; // cheap trailer that one mission waits for forever: buy at once
  const SHORTAGE_MIN_WAITING = 3; // at least this many open missions must wait for the same kind
  const SHORTAGE_MAX_EXTRA = 2; // per kind per round; the advice is recalculated after every purchase
  // Kinds that can only be bought at a station that has this building extension (STATION_EXTENSIONS typeId; 6 = Waterongevallenbestrijding, 400.000)
  const SHORTAGE_EXTENSION = { diver_units: 6, diver_trailer: 6, thatched_firefighting: 26, livestock_hoist: 27 };

  const SMALL_STATION_MAX_LEVEL = 5; // a "klein" post stops at level 5 (Bilthoven: no Uitbouwen option left), a normal one goes much higher
  const maxLevelOf = (b) => (b.small_building ? SMALL_STATION_MAX_LEVEL : 23);

  /**
   * Where people are already trained for a shortage kind: { kind: [{ station, trained, spare, crewPer }] }. `spare` = trained
   * people of that post minus what the vehicles there already need of that education; `crewPer` = minimum crew of one new
   * vehicle (at least 1). Needs the personnel analysis (people with education keys). Pure.
   */
  function shortageTrained(personnel, vehicles) {
    const out = {};
    if (!personnel?.keyOf || !personnel.people) return out;
    Object.entries(SHORTAGE_TRAINING).forEach(([kind, label]) => {
      if (!label) return;
      const sample = vehicles.find((v) => vehicleCategories(v).includes(kind));
      // The shop's education text of an owned vehicle of this kind (exactly what the transfer lists use); else the text we know
      const key = personnel.keyOf(personnel.typeInfo?.[sample?.vehicle_type]?.education) || personnel.keyOf(label.replace(/\s*\(.*$/, '').trim());
      if (!key) return;
      const crewPer = Math.max(1, personnel.typeInfo?.[sample?.vehicle_type]?.minCrew || 1);
      out[kind] = (personnel.stations || [])
        .map((station) => {
          const trained = personnel.people.filter((p) => p.buildingId === station.id && p.keys.includes(key)).length;
          const used = vehicles
            .filter((v) => v.building_id === station.id && personnel.keyOf(personnel.typeInfo?.[v.vehicle_type]?.education) === key)
            .reduce((n, v) => n + Math.max(1, personnel.typeInfo?.[v.vehicle_type]?.minCrew || 1), 0);
          return { station, trained, spare: Math.max(0, trained - used), crewPer };
        })
        .filter((r) => r.spare >= crewPer);
    });
    return out;
  }

  /**
   * Kinds of fire vehicles that several open missions wait for while you own fewer than that. The realistic VRU set
   * (2 HOvD, 2 CO) is not enough for the game: each mission that misses one keeps all its other vehicles standing there.
   * `trained` (see shortageTrained): posts that already have trained people come first, so no new course is needed there;
   * each such post gets its own step (free slot, or level up that post, then buy there). Returns plan steps (kind
   * 'special', same shape as the expansion steps). Pure.
   */
  function shortageSteps(missions, vehicles, buildings, stationOf = (v) => v.building_id, stats7 = {}, trained = {}) {
    const owned = {};
    vehicles.forEach((v) => vehicleCategories(v).forEach((k) => (owned[k] = (owned[k] || 0) + 1)));
    const waiting = {};
    const locked = {};
    const scene = sceneCounts(vehicles);
    missions
      .filter((m) => m.state !== 'green' && m.missing)
      .forEach((m) =>
        Object.entries(m.missing.missing || {}).forEach(([k, n]) => {
          if (!(n > 0) || !(k in SHORTAGE_PRICE)) return;
          waiting[k] = (waiting[k] || 0) + 1;
          locked[k] = (locked[k] || 0) + (scene[m.id] || 0);
        }),
      );
    // Kinds you were short of repeatedly in the last 7 days count too, also when nothing waits for them right now
    Object.keys(SHORTAGE_PRICE).forEach((k) => {
      const m7 = stats7[k]?.missions || 0;
      if (m7 >= (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) && m7 > (waiting[k] || 0)) waiting[k] = m7;
    });
    // Busy-based shortage: nearly all of a kind are out (long incidents, exercises) while several open missions still miss it.
    // The count above cannot see that (12 AL and 12 missions look balanced), so add a small step: at most +2 per round.
    const openCount = {};
    const freeOwned = {};
    missions.filter((m) => m.state !== 'green' && m.missing).forEach((m) => Object.entries(m.missing.missing || {}).forEach(([k, n]) => n > 0 && (openCount[k] = (openCount[k] || 0) + 1)));
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v)).forEach((v) => vehicleCategories(v).forEach((k) => (freeOwned[k] = (freeOwned[k] || 0) + 1)));
    const busyExtra = {};
    Object.keys(SHORTAGE_PRICE).forEach((k) => {
      if (!owned[k] || (openCount[k] || 0) < (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) || (freeOwned[k] || 0) > Math.floor(owned[k] * 0.1)) return;
      busyExtra[k] = Math.min(2, Math.ceil(openCount[k] / 4));
      if (owned[k] + busyExtra[k] > (waiting[k] || 0)) waiting[k] = owned[k] + busyExtra[k];
    });
    const stations = buildings.filter((b) => b.building_type === BUILDING.FIRE || b.building_type === BUILDING.FIRE_SMALL);
    const claimed = {}; // building id -> free slots already used by an earlier step
    const extLevels = {}; // building id -> levels already added by an earlier step
    const roomOf = (b) => Math.max(0, (b.level || 0) + 1 - vehicles.filter((v) => v.building_id === b.id).length - (claimed[b.id] || 0));
    const levelsLeft = (b) => Math.max(0, maxLevelOf(b) - (b.level || 0) - (extLevels[b.id] || 0));
    const levelPriceFor = (b, n) => {
      let cost = 0;
      for (let i = 0; i < n; i++) cost += levelStepPrice((b.level || 0) + (extLevels[b.id] || 0) + i);
      return cost;
    };
    /** Takes `count` vehicles at `b`: free slots first, then levels. Returns { count, levels, levelCost } (count may be lower than asked). */
    const takeAt = (b, count) => {
      const room = roomOf(b);
      const levels = Math.min(Math.max(0, count - room), levelsLeft(b));
      const got = Math.min(count, room + levels);
      if (got <= 0) return { count: 0, levels: 0, levelCost: 0 };
      const levelCost = levelPriceFor(b, levels);
      claimed[b.id] = (claimed[b.id] || 0) + Math.min(got, room);
      extLevels[b.id] = (extLevels[b.id] || 0) + levels;
      return { count: got, levels, levelCost };
    };
    const extBought = {}; // `${building id}:${extension type}` or extension type -> already counted in an earlier step
    return Object.entries(waiting)
      .filter(([k, n]) => n >= (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) && n > (owned[k] || 0))
      .flatMap(([k, n]) => {
        const busyOnly = !!busyExtra[k] && n <= (owned[k] || 0) + busyExtra[k];
        let remaining = Math.min(busyOnly ? busyExtra[k] : SHORTAGE_MAX_EXTRA, n - (owned[k] || 0));
        const label = DISPATCH_CATEGORIES[k]?.label || k;
        const ext = SHORTAGE_EXTENSION[k] ? [...STATION_EXTENSIONS, ...PLAN_EXTENSIONS].find((e) => e.typeId === SHORTAGE_EXTENSION[k]) : null;
        const slots = SHORTAGE_SLOTS[k] || 1;
        const trailer = SHORTAGE_TRAILER[k];
        const hasExt = (b) => !!ext && (b.extensions || []).some((e) => e.type_id === ext.typeId);
        const value = 20 + 8 * n + Math.min(40, (locked[k] || 0) / 2);
        const why = busyOnly ? `${openCount[k]} open meldingen missen een ${label}; van je ${owned[k]} zijn er ${freeOwned[k] || 0} vrij, de rest is bezet: ${locked[k] || 0} voertuigen staan daardoor vast · ${formatCredits(SHORTAGE_PRICE[k])} per stuk` : `${n} meldingen (open of de laatste 7 dagen) misten een ${label} en je hebt er ${owned[k] || 0}: ${locked[k] || 0} voertuigen staan daardoor vast · ${formatCredits(SHORTAGE_PRICE[k])} per stuk`;
        const steps = [];
        const push = (host, count, levels, levelCost, extCost, note, urlHost = host) =>
          steps.push({
            tier: 1, kind: 'special', key: 'fire', shortage: true, icon: '🚨', title: `Tekort ${label}`, b: host, value,
            cost: count * SHORTAGE_PRICE[k] + levelCost + extCost,
            action: `${count} extra ${label}${trailer ? ` + ${trailer}` : ''} kopen${levels ? ` (+ ${levels}× kazerne uitbouwen)` : ''}${extCost ? ' (+ uitbreiding)' : ''}`,
            why: `${why} · ${note}`,
            url: urlHost ? (levels ? `/buildings/${urlHost.id}/expand` : `/buildings/${urlHost.id}/vehicles/new`) : '/',
          });
        // 1. Posts where people are already trained for it: no new course, buy (and level up) right there
        (trained[k] || [])
          .map((t) => ({ ...t, b: stations.find((s) => s.id === t.station.id) }))
          .filter((t) => t.b)
          .sort((x, y) => Number(hasExt(y.b)) - Number(hasExt(x.b)) || Number(roomOf(y.b) > 0) - Number(roomOf(x.b) > 0) || y.spare - x.spare || (x.b.level || 0) - (y.b.level || 0))
          .forEach((t) => {
            if (remaining <= 0) return;
            const got = takeAt(t.b, Math.min(remaining, Math.floor(t.spare / t.crewPer)) * slots);
            const units = Math.floor(got.count / slots);
            if (!units) return;
            remaining -= units;
            // The extension is bought once per post, at the first step there
            const extKey = ext ? `${t.b.id}:${ext.typeId}` : '';
            const extCost = ext && !hasExt(t.b) && !extBought[extKey] ? ext.price : 0;
            if (extCost) extBought[extKey] = true;
            push(t.b, units, got.levels, got.levelCost, extCost, `🎓 al ${t.trained} opgeleid op ${shortPost(t.b.caption)}${extCost ? ` · 🏗️ daar eerst uitbreiding ${ext.name} (${formatCredits(extCost)})` : ext && !hasExt(t.b) ? ` · uitbreiding ${ext.name} volgt in een eerdere stap` : ''}${got.levels ? ` · kazerne daar eerst uitbouwen (level ${(t.b.level || 0) + (extLevels[t.b.id] || 0) - got.levels} → ${(t.b.level || 0) + (extLevels[t.b.id] || 0)}, ${formatCredits(got.levelCost)})` : ' · er is nog plek'}`);
          });
        if (remaining <= 0) return steps;
        // 2. The rest: a post with the needed building extension (WO/WOA), else any post with room, else level one up
        const pool = ext ? stations.filter(hasExt) : stations;
        let extCost = 0;
        let host;
        let levels = 0;
        let levelCost = 0;
        let note = '';
        if (ext && !pool.length) {
          // nobody has the extension yet: it has to be bought first
          host = [...stations].sort((x, y) => roomOf(y) - roomOf(x))[0];
          extCost = extBought[ext.typeId] ? 0 : ext.price;
          extBought[ext.typeId] = true;
          const got = takeAt(host, remaining * slots);
          levels = got.levels;
          levelCost = got.levelCost;
          note = `🏗️ eerst uitbreiding ${ext.name} op ${shortPost(host?.caption || '')} (${formatCredits(extCost)})`;
        } else {
          const candidates = (pool.length ? pool : stations).filter((b) => roomOf(b) > 0 || levelsLeft(b) > 0);
          host = candidates.sort((x, y) => Number(roomOf(y) > 0) - Number(roomOf(x) > 0) || (x.level || 0) - (y.level || 0))[0] || stations[0];
          const got = host ? takeAt(host, remaining * slots) : { count: 0, levels: 0, levelCost: 0 };
          levels = got.levels;
          levelCost = got.levelCost;
          if (ext) note = `✅ ${ext.name} al aanwezig op ${shortPost(host?.caption || '')}`;
        }
        const training = SHORTAGE_TRAINING[k] ? `🎓 ${SHORTAGE_TRAINING[k]}: eerst personeel opleiden` : k === 'diver_trailer' ? '🔗 aanhanger: hangt achter een WO of TS 8/9, geen eigen bemanning' : '👷 geen speciale opleiding nodig';
        const levelNote = levels && host ? `⚠️ ${ext ? 'de kazernes met de uitbreiding' : 'alle kazernes'} zitten vol: eerst ${levels}× level omhoog op ${shortPost(host.caption)} (${formatCredits(levelCost)})` : '';
        push(host, remaining, levels, levelCost, extCost, [training, levelNote, note].filter(Boolean).join(' · '));
        return steps;
      });
  }

  /**
   * Per category you were short of in the last 7 days: how many missions, what you own and at which posts, and which
   * OPEN missions miss it right now. Pure (vehicles, buildings and missions are passed in).
   */
  function shortageOverview(stats, vehicles, buildings, missions) {
    const name = Object.fromEntries(buildings.map((b) => [b.id, b.caption]));
    return Object.entries(stats)
      .map(([cat, st]) => {
        const mine = vehicles.filter((v) => vehicleCategories(v).includes(cat));
        const perPost = {};
        mine.forEach((v) => (perPost[name[v.building_id] || '?'] = (perPost[name[v.building_id] || '?'] || 0) + 1));
        const open = missions
          .filter((m) => m.state !== 'green' && (m.missing?.missing?.[cat] || 0) > 0)
          .map((m) => ({ id: m.id, caption: m.caption, missing: m.missing.missing[cat] }));
        return { cat, label: shortageLabel(cat), full: SHORTAGE_NAMES[cat] || shortageLabel(cat), missions: st.missions, vehicles: st.vehicles, owned: mine.length, perPost, open };
      })
      .sort((a, b) => b.open.length - a.open.length || b.missions - a.missions);
  }

  async function renderShortageOverview(cell) {
    const [vehicles, buildings] = await Promise.all([fetchJson('/api/vehicles'), fetchJson('/api/buildings')]);
    const rows = shortageOverview(shortageStats(), vehicles, buildings, readMissionList('#mission_list'));
    if (!rows.length) {
      cell.textContent = 'geen';
      return;
    }
    const short = (c) => c.replace(/^BRW 09-/, '');
    cell.innerHTML = rows
      .map((r) => {
        const posts = Object.entries(r.perPost).map(([c, n]) => `${short(c)}${n > 1 ? ` (${n}×)` : ''}`).join(', ');
        const open = r.open.length ? `<br><small>🔴 nu open (${r.open.length}): ${r.open.slice(0, 6).map((m) => `${escapeHtml(m.caption)}${m.missing > 1 ? ` (${m.missing}×)` : ''}`).join(' · ')}${r.open.length > 6 ? ' …' : ''}</small>` : '';
        return `<div style="margin-bottom:4px"><b>${escapeHtml(r.label)}</b> ${r.missions}× <small class="text-muted">(${escapeHtml(r.full)}) · jij hebt er ${r.owned}${posts ? `: ${escapeHtml(posts)}` : ''}</small>${open}</div>`;
      })
      .join('');
  }
  /* ------------------------------------------------------------------ */
  /* Who has to be trained: owned police/ambulance specials without crew  */
  /* ------------------------------------------------------------------ */

  /**
   * Per building and education: the vehicles you OWN there that need a trained crew, how many people that takes, how many
   * are trained or in training, and how many still have to be sent to an academy. Only rows with a real gap are returned,
   * so the list shows what is actually needed. `people` = buildingId -> personnel rows (see loadPoliceEducation). Pure.
   */
  function trainingNeeds(buildings, vehicles, people, items = POLICE_AMBULANCE_SPECIALS) {
    const out = [];
    items
      .filter((item) => item.education)
      .forEach((item) => {
        const hostTypes = item.hq ? [BUILDING.POLICE_HQ] : item.cat === 'police' ? POLICE_SHOP_TYPES : AMBULANCE_SHOP_TYPES;
        buildings
          .filter((b) => hostTypes.includes(b.building_type))
          .forEach((b) => {
            const cars = vehicles.filter((v) => v.building_id === b.id && item.re.test(v.caption || ''));
            if (!cars.length) return;
            const info = educationAt(b, item.education, people?.[b.id]);
            const need = cars.reduce((n, v) => n + (v.max_personnel_override || item.crew || 1), 0);
            const have = info ? info.trained + info.training : 0;
            const missing = info ? Math.max(0, need - have) : null;
            if (info && missing === 0) return;
            out.push({ building: b, item, cars: cars.length, need, trained: info?.trained ?? null, training: info?.training ?? null, missing, academy: academyOf(item) });
          });
      });
    return out.sort((a, b) => (b.missing ?? 99) - (a.missing ?? 99));
  }
  /* ------------------------------------------------------------------ */
  /* Police / ambulance buildings: naming, auto-rename, auto-hire        */
  /* ------------------------------------------------------------------ */

  /** Building name: "POL 42 Utrecht Noord", "AWB 09-111 Utrecht Diakonessenhuis", "POL ME Utrecht Centrum". */
  function expansionBuildingName(key, spot) {
    if (key === 'me') return `POL ME ${spot.name}`;
    if (key === 'police') {
      const nr = (spot.calls || '').match(/MD (\d+)/)?.[1];
      return nr ? `POL ${nr} ${spot.name}` : `POL ${spot.name}`;
    }
    const first = callNumbers(spot)[0];
    return first ? `AWB ${first} ${spot.name}` : `AWB ${spot.name}`;
  }

  /** Real ambulance call numbers of a place ("09-111, 114, 115 (+ Sololance …)" -> ['09-111','09-114','09-115']). */
  function callNumbers(spot) {
    const list = (spot.calls || '').split('(')[0];
    return [...list.matchAll(/(?:09-)?(\d{3})/g)].map((m) => `09-${m[1]}`);
  }

  const EXPANSION_NAME_RE = /^(POL|AWB) /;

  /**
   * What to do for police/ambulance buildings (pure): rename vehicles that still carry the game's default name to
   * "POL 42-01 DA Noodhulp" / "AWB 09-114 <type>", and start hiring where nobody is recruiting and crew is short.
   * `done` = { hired: {buildingId: ts} } so a failed call is not repeated every few seconds.
   */
  /** The game's NH-O (type 59) counts as a Noodhulp unit: give it the same label as its DA Noodhulp siblings. */
  const policeLabel = (s) => String(s || '').replace(/^NH-O$/i, 'DA Noodhulp');

  function planExpansionOps(buildings, vehicles, now, done = {}, { force = false, onlyBuildingId = null } = {}) {
    const renames = [];
    const buildingRenames = [];
    const hires = [];
    buildings
      .filter((b) => EXPANSION_TYPES[b.building_type] && (!onlyBuildingId || b.id === onlyBuildingId))
      .forEach((b) => {
        const key = EXPANSION_TYPES[b.building_type];
        const spots = EXPANSION_PLAN.find((p) => p.key === key)?.spots || [];
        let caption = (b.caption || '').trim();
        if (!EXPANSION_NAME_RE.test(caption)) {
          // Built with the game's default name ("Ambulance standplaats Utrecht Diakonessenhuis"): give it the VRU name
          const spot = spots.find((sp) => caption.toLowerCase().endsWith(sp.name.toLowerCase()));
          if (!spot) return;
          caption = expansionBuildingName(key, spot);
          buildingRenames.push({ id: b.id, from: b.caption, to: caption });
        }
        const own = vehicles.filter((v) => v.building_id === b.id);
        const m = caption.match(/^(POL|AWB) (\S+)(?: (.*))?$/);
        if (!m) return;
        const [, prefix, code, rest] = m;
        const spot = spots.find((sp) => sp.name === (prefix === 'AWB' || code === 'ME' ? rest : m[3] || ''));
        if (force) {
          // Forced: rename every vehicle of this building from scratch, using the game's own type name as label
          const label = (v) => policeLabel((v.vehicle_type_caption || (v.caption || '').replace(/^(POL|AWB) \S+ /, '')).trim()) || 'Voertuig';
          const sorted = [...own].sort((x, y) => x.id - y.id);
          const pools = { amb: spot && prefix === 'AWB' ? callNumbers(spot) : [], rr: spot && prefix === 'AWB' ? soloNumbers(spot) : [] };
          let n = 0;
          sorted.forEach((v) => {
            let to;
            const solo = /^(RR|DM-RR)/.test(label(v));
            const pool = solo ? pools.rr : pools.amb;
            if (prefix === 'AWB' && pool.length) to = `AWB ${pool.shift()} ${label(v)}`;
            else {
              n += 1;
              to = `${prefix} ${code}-${String(n).padStart(2, '0')} ${label(v)}`;
            }
            if (to !== v.caption) renames.push({ id: v.id, from: v.caption, to });
          });
          return;
        }
        const used = new Set(own.map((v) => (v.caption || '').match(/^(?:POL|AWB) (\S+?)(?:-(\d\d))? /)?.[0]).filter(Boolean));
        const free = prefix === 'AWB' && spot ? callNumbers(spot).map((c) => `AWB ${c} `).filter((c) => !used.has(c)) : [];
        // Numbered POL vehicles ("POL 44-02 DA Noodhulp"): close gaps so the first one is -01 (an older version started at -02)
        const numbered = own
          .map((v) => ({ v, m: (v.caption || '').match(new RegExp(`^${prefix} ${code}-(\\d\\d) (.*)$`)) }))
          .filter((x) => x.m)
          .sort((x, y) => Number(x.m[1]) - Number(y.m[1]));
        let seq = 0;
        if (prefix === 'POL') {
          numbered.forEach((x) => {
            seq += 1;
            const to = `${prefix} ${code}-${String(seq).padStart(2, '0')} ${prefix === 'POL' ? policeLabel(x.m[2]) : x.m[2]}`;
            if (to !== x.v.caption) renames.push({ id: x.v.id, from: x.v.caption, to });
          });
        }
        own
          .filter((v) => !EXPANSION_NAME_RE.test(v.caption || ''))
          .forEach((v) => {
            const label = (prefix === 'POL' ? policeLabel(v.caption) : (v.caption || '').trim()) || 'Voertuig';
            let to;
            if (prefix === 'AWB' && free.length) to = `${free.shift()}${label}`;
            else {
              seq += 1;
              to = `${prefix} ${code}-${String(seq).padStart(2, '0')} ${label}`;
            }
            renames.push({ id: v.id, from: v.caption, to });
          });
        // keep recruiting while there are not enough people for the cars plus a spare pair
        const crew = own.length * 2 + 2;
        const last = done.hired?.[b.id] || 0;
        if (!b.hiring_phase && !b.hiring_automatic && (b.personal_count || 0) < crew && now - last > 6 * 3600e3) hires.push(b.id);
      });
    return { renames, buildingRenames, hires };
  }

  /** Rename now (button): all police/ambulance vehicles, or only those of one building. Returns the number renamed. */
  async function forceRenameExpansion(onlyBuildingId = null) {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const { renames, buildingRenames } = planExpansionOps(buildings, vehicles, Date.now(), {}, { force: true, onlyBuildingId });
    for (const r of buildingRenames) await renameBuilding(r.id, r.to).catch((e) => log('building rename failed', e));
    for (const r of renames) await renameVehicle(r.id, r.to).catch((e) => log('rename failed', e));
    return renames.length + buildingRenames.length;
  }

  async function renameBuilding(id, name) {
    const doc = await fetchDoc(`/buildings/${id}/edit`);
    const form = doc.querySelector(`form[action="/buildings/${id}"]`);
    if (!form) throw new Error('building edit form not found');
    form.querySelector('[name="building[name]"]').value = name;
    const res = await fetch(form.getAttribute('action'), { method: 'POST', body: new FormData(form), credentials: 'include' });
    log(`Renamed building ${id} → ${name}`, res.status);
    return res.ok;
  }

  let expansionOpsBusy = false;
  async function runExpansionOps() {
    if (expansionOpsBusy || !CONFIG.vru.enabled) return;
    expansionOpsBusy = true;
    try {
      const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
      const done = storage.get('expansion_ops') || { hired: {} };
      const { renames, buildingRenames, hires } = planExpansionOps(buildings, vehicles, Date.now(), done);
      for (const r of buildingRenames) await renameBuilding(r.id, r.to).catch((e) => log('building rename failed', e));
      for (const r of renames) await renameVehicle(r.id, r.to).catch((e) => log('rename failed', e));
      for (const id of hires) {
        done.hired[id] = Date.now();
        if (CONFIG.vru.autoHireDays) await startHiring(id);
      }
      if (hires.length) storage.set('expansion_ops', done);
      if (renames.length || buildingRenames.length || hires.length) log(`Police/ambulance: ${buildingRenames.length} buildings + ${renames.length} vehicles renamed, ${hires.length} hiring started`);
    } catch (e) {
      log('expansion ops', e);
    } finally {
      expansionOpsBusy = false;
    }
  }

  function startExpansionOps() {
    trackedInterval('Politie/ambulance-taken', runExpansionOps, 5 * 60e3, 5000);
    trackedInterval('Ziekenhuis/cel', answerHospitalRequests, 20e3, 8000);
    trackedInterval('Radio', acknowledgeEscalations, 15e3, 6000);
    trackedInterval('Overbodige voertuigen terug', sweepSurplusVehicles, 45e3, 12000);
    trackedInterval('Bemanning', autoAssignCrew, 3 * 60e3, 15000);
    trackedInterval('Update', checkForUpdate, 6 * 3600e3, 90000);
    trackedInterval('Opleidingen', autoStartTraining, 5 * 60e3, 45000);
    trackedInterval('Kerstmannen', autoScanSantas, 2 * 60e3, 20000);
    trackedInterval('Brandweer-namen', runFireNaming, 5 * 60e3, 12000);
  }
  /* ------------------------------------------------------------------ */
  /* Vehicle shop of police bureaus / ambulance posts: what belongs here   */
  /* ------------------------------------------------------------------ */

  /** Sololance numbers from the call-sign text ("(+ Sololance 09-340/342/344–347)") -> ['09-340', '09-342', '09-344', …]. */
  function soloNumbers(spot) {
    const m = (spot.calls || '').match(/Sololance ([\d\-–/]+)/);
    if (!m) return [];
    const out = [];
    m[1].split('/').forEach((part) => {
      const r = part.replace(/^09-/, '').split(/[–-]/);
      const a = Number(r[0]);
      const b = Number(r[1] || r[0]);
      for (let n = a; n <= b; n++) out.push(`09-${n}`);
    });
    return out;
  }

  /** Reads the shop cards of the building's "Voertuig kopen" page into plain data. */
  function parseShopCards(doc) {
    return [...doc.querySelectorAll('.vehicle_type')]
      .map((card) => {
        const a = card.querySelector('a[href*="/credits"]');
        const text = card.textContent.replace(/\s+/g, ' ').trim();
        const href = a?.getAttribute('href') || '';
        const typeId = Number(href.match(/vehicle\/\d+\/(\d+)\//)?.[1] || 0);
        const need = text.match(/Benodigd vanaf (\d+) ([a-zà-ÿ]+)/i);
        return {
          typeId,
          name: (card.querySelector('h3')?.textContent || '').trim(),
          href,
          price: Number((card.querySelector('.purchase')?.dataset.creditsUnit || '0')),
          maxCrew: Number(text.match(/Max\. (\d+) personen/)?.[1] || 0),
          education: text.match(/speciale opleiding op een school\. \(([^)]+)\)/)?.[1] || null,
          need: need ? { n: Number(need[1]), kind: need[2] } : null,
        };
      })
      .filter((c) => c.typeId && c.name);
  }

  /**
   * What should stand at this bureau / post, with the final names (pure).
   * Police: one numbered DA Noodhulp per slot ("POL 42-01 …"), then optional extras.
   * Ambulance: the real call numbers of that standplaats ("AWB 09-114 Ambulance", Sololance as "RR"), then optional extras.
   */
  function expansionShopModel(building, buildings, vehicles, cards) {
    const key = EXPANSION_TYPES[building.building_type];
    const m = (building.caption || '').match(/^(POL|AWB) (\S+)(?: (.*))?$/);
    if (!key || !m) return null;
    const [, prefix, code, rest] = m;
    const own = vehicles.filter((v) => v.building_id === building.id);
    const slots = (building.level || 0) + 1;
    const byName = (n) => cards.find((c) => c.name === n);
    const has = (cap) => own.some((v) => (v.caption || '').startsWith(cap));
    const rows = [];
    if (prefix === 'POL') {
      for (let i = 1; i <= slots; i++) {
        const nn = String(i).padStart(2, '0');
        rows.push({ name: `POL ${code}-${nn} DA Noodhulp`, card: byName('DA Noodhulp'), present: own.some((v) => new RegExp(`^POL ${code}-${nn} `).test(v.caption || '')) });
      }
    } else {
      const spot = EXPANSION_PLAN.find((p) => p.key === 'ambulance').spots.find((sp) => sp.name === rest);
      callNumbers(spot || {}).forEach((nr) => rows.push({ name: `AWB ${nr} Ambulance`, card: byName('Ambulance'), present: has(`AWB ${nr} `) }));
      soloNumbers(spot || {}).forEach((nr) => rows.push({ name: `AWB ${nr} RR`, card: byName('RR'), present: has(`AWB ${nr} `) }));
      if (!rows.length) rows.push({ name: `AWB ${code}-01 Ambulance`, card: byName('Ambulance'), present: own.length > 0 });
    }
    const free = Math.max(0, slots - own.length);
    let freeLeft = free;
    rows.forEach((r) => {
      r.state = r.present ? 'present' : !r.card ? 'na' : freeLeft > 0 ? 'buy' : 'noslot';
      if (r.state === 'buy') freeLeft -= 1;
    });
    const ownCount = buildings.filter((b) => EXPANSION_TYPES[b.building_type] === key).length;
    const extras = cards
      .filter((c) => !rows.some((r) => r.card?.typeId === c.typeId) && !['DB Noodhulp', 'NH-O', 'Zorgambulance', 'MC-Ambulance'].includes(c.name))
      .map((c) => ({ ...c, locked: !!(c.need && ownCount < c.need.n), needText: c.need ? `vanaf ${c.need.n} ${c.need.kind} (je hebt er ${ownCount})` : '' }));
    return { key, prefix, code, slots, own: own.length, free, rows, extras };
  }

  async function enhanceExpansionShop(doc) {
    const buildingId = doc.location.pathname.match(/^\/buildings\/(\d+)\/vehicles\/new/)?.[1];
    if (!buildingId) return;
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const building = buildings.find((b) => String(b.id) === buildingId);
    if (!building || !EXPANSION_TYPES[building.building_type]) return;
    const model = expansionShopModel(building, buildings, vehicles, parseShopCards(doc));
    const box = doc.createElement('div');
    box.className = 'alert alert-warning';
    box.style.cssText = 'padding:6px 10px;';
    (doc.querySelector('.nav-tabs') || doc.body.firstElementChild).before(box);
    if (!model) {
      box.innerHTML = `<b>${escapeHtml(building.caption)}</b><br><small>Deze naam begint nog niet met POL of AWB. Het script hernoemt het gebouw binnen enkele minuten; ververs daarna deze pagina.</small>`;
      return;
    }
    const staff = building.personal_count || 0;
    const crew = model.own * 2;
    const hiring = building.hiring_phase ? `werving loopt nog ${building.hiring_phase}d` : 'geen werving actief';
    const kind = model.key === 'police' ? 'politiebureau' : 'standplaats';
    const rowHtml = (r) => {
      const c = r.card;
      const action =
        r.state === 'present'
          ? '<span class="label label-success">aanwezig</span>'
          : r.state === 'buy'
          ? `<a href="#" class="btn btn-xs btn-success mks-exp-buy" data-href="${escapeHtml(c.href)}" data-type="${c.typeId}" data-name="${escapeHtml(r.name)}">Kopen</a>`
          : r.state === 'noslot'
          ? '<span class="label label-default" title="Eerst een level omhoog">geen plek (level omhoog)</span>'
          : '<span class="label label-default">niet te koop hier</span>';
      const price = c && r.state !== 'present' ? ` <small class="text-muted">${formatCredits(c.price)} · bemanning ${c.maxCrew}</small>` : '';
      return `<tr><td><b style="font-size:15px">${escapeHtml(r.name)}</b>${price}</td><td style="white-space:nowrap">${action}</td></tr>`;
    };
    const extraHtml = model.extras
      .map(
        (c) => `<tr><td>${escapeHtml(c.name)} <small class="text-muted">${formatCredits(c.price)}${c.need ? ` · ${escapeHtml(c.needText)}` : ''}${c.education ? ` · opleiding ${escapeHtml(c.education)}` : ''}</small></td><td style="white-space:nowrap">${
          c.locked ? '<span class="label label-default">nog niet</span>' : '<small class="text-muted">zie lijst hieronder</small>'
        }</td></tr>`,
      )
      .join('');
    box.innerHTML = `<b style="font-size:15px">${escapeHtml(building.caption)}</b> — dit hoort op dit ${kind} te staan; kopen geeft meteen de juiste naam<br>
      <small>👷 Personeel <b>${staff}</b> · nodig voor huidige voertuigen ${crew}${staff < crew ? ' ⚠️' : ''} · ${hiring} · plekken ${model.own}/${model.slots}${model.free ? ` (<b>${model.free} vrij</b>)` : ' (vol: level omhoog)'}</small>
      <table class="table table-condensed" style="margin:4px 0 0;background:transparent">${model.rows.map(rowHtml).join('')}</table>
      ${extraHtml ? `<div style="margin-top:6px"><b>Extra voertuigen</b> <small class="text-muted">(optioneel, niet standaard voor deze plek)</small></div><table class="table table-condensed" style="margin:2px 0 0;background:transparent">${extraHtml}</table>` : ''}`;
    const force = doc.createElement('a');
    force.href = '#';
    force.className = 'btn btn-xs btn-warning';
    force.style.marginTop = '6px';
    force.textContent = '🔁 Alle voertuigen hier nu hernoemen';
    force.addEventListener('click', async (e) => {
      e.preventDefault();
      force.textContent = 'Bezig…';
      const n = await forceRenameExpansion(Number(buildingId)).catch(() => -1);
      force.textContent = n < 0 ? 'Mislukt, probeer opnieuw' : `${n} hernoemd — pagina wordt ververst`;
      if (n >= 0) setTimeout(() => doc.location.reload(), 1200);
    });
    box.append(force);
    const own = vehicles.filter((v) => String(v.building_id) === buildingId);
    box.querySelectorAll('.mks-exp-buy').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        storage.set('pending_rename', { buildingId, typeId: Number(btn.dataset.type), name: btn.dataset.name, knownIds: own.map((v) => v.id), ts: Date.now() });
        doc.location.href = btn.dataset.href; // the game's own buy link
      }),
    );
  }

  /* ------------------------------------------------------------------ */
  /* Hospital choice: answers ambulance radio requests                  */
  /* ------------------------------------------------------------------ */

  /**
   * Best hospital on a vehicle's "Spraakaanvraag" page: free beds, matching department ("Ja") first,
   * then the shortest distance weighted by the cost percentage. Returns the "Aanrijden" href or null. Pure.
   * `ownIds`: your own hospitals. One with a free bed always wins: a short trip keeps the few ambulances available,
   * which matters more than a matching department 40 km away.
   */
  function pickHospitalLink(doc, ownIds = new Set()) {
    const num = (t) => parseFloat(String(t).replace(/\./g, '').replace(',', '.')) || 0;
    const rows = [...doc.querySelectorAll('table tr')]
      .map((row) => {
        const link = row.querySelector('a[href*="/patient/"]');
        const href = link?.getAttribute('href') || '';
        if (!link || /\/patient\/-1$/.test(href)) return null;
        const cells = [...row.querySelectorAll('td.hidden-xs')].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
        const [km, beds, cost] = cells;
        const free = parseInt(String(beds).split('/')[0], 10) || 0;
        const hospitalId = href.match(/\/patient\/(\d+)/)?.[1];
        return { href, km: num(km), free, cost: num(cost), dept: !!row.querySelector('.label-success'), own: ownIds.has(hospitalId) };
      })
      .filter((r) => r && r.free > 0);
    rows.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.dept) - Number(a.dept) || a.km * (1 + a.cost / 100) - b.km * (1 + b.cost / 100));
    return rows[0]?.href || null;
  }

  /**
   * Cell link (not "release") on a police vehicle's radio-request page, or the release link when there is no cell. Pure.
   * `{ cell, release }`: hrefs or null.
   */
  function pickPrisonerLinks(doc) {
    const anchors = [...doc.querySelectorAll('a[href*="/gefangene/"], a[href*="/prisoner"]')];
    const cell = anchors.find((a) => !/entlassen/.test(a.getAttribute('href')));
    const release = anchors.find((a) => /entlassen/.test(a.getAttribute('href')));
    return {
      cell: cell?.getAttribute('href') || null,
      release: release?.getAttribute('href') || null,
      // the game's links may carry data-method (rails-ujs); a plain GET would then be ignored
      cellMethod: (cell?.getAttribute('data-method') || 'get').toUpperCase(),
      releaseMethod: (release?.getAttribute('data-method') || 'get').toUpperCase(),
    };
  }

  /**
   * Police vehicle with a prisoner waiting for a cell choice. A cell is taken when offered; with no police station
   * (cells) at all the prisoner is released so the vehicle is free again (setting autoReleasePrisoners).
   */
  async function answerPrisonerRequest(vehicle) {
    const html = await fetch(`/vehicles/${vehicle.id}`, { credentials: 'include' }).then((r) => r.text());
    const links = pickPrisonerLinks(new DOMParser().parseFromString(html, 'text/html'));
    const href = links.cell || (setting('autoReleasePrisoners') ? links.release : null);
    if (!href) {
      activityNote('Ziekenhuis/cel', `${vehicle.caption} wacht op cel, geen link gevonden`);
      return;
    }
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
    const res = await fetch(href, {
      method: links.cell ? links.cellMethod : links.releaseMethod,
      credentials: 'include',
      headers: { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' },
    });
    // Check the result instead of assuming: is the vehicle still waiting?
    // The game needs a moment to update the status: look a few times before calling it failed
    let done = false;
    for (let i = 0; i < 4 && res.ok && !done; i += 1) {
      await new Promise((r) => setTimeout(r, i ? 1500 : 800));
      const after = (await fetchJson('/api/vehicles', { fresh: true })).find((x) => x.id === vehicle.id);
      done = after?.fms_real !== FMS.RADIO_REQUEST;
    }
    const answer = await res.clone().text().catch(() => '');
    log(links.cell ? 'cell chosen for' : 'prisoner released for', vehicle.caption, href, res.status, done, `antwoord: ${answer.replace(/\s+/g, ' ').slice(0, 160)}`);
    activityNote('Ziekenhuis/cel', `${vehicle.caption}: ${done ? (links.cell ? 'cel gekozen' : 'arrestant vrijgelaten') : `mislukt (HTTP ${res.status}), nog in wacht`} (${formatClock(Date.now())})`);
    if (!done) return;
    if (!links.cell) showToast(`👮 ${escapeHtml(vehicle.caption)}: arrestant vrijgelaten (je hebt geen cel). Bouw een politiebureau om arrestanten te vervoeren.`);
  }

  let hospitalBusy = false;
  /** Answers every pending ambulance radio request (status 5) by itself. */
  async function answerHospitalRequests() {
    if (hospitalBusy || !CONFIG.vru.autoHospital) return;
    hospitalBusy = true;
    try {
      const vehicles = await fetchJson('/api/vehicles', { fresh: true });
      const ownHospitals = new Set((await fetchJson('/api/buildings')).filter((b) => b.building_type === BUILDING.HOSPITAL).map((b) => String(b.id)));
      const pending = vehicles.filter((x) => x.fms_real === FMS.RADIO_REQUEST);
      for (const v of pending.filter((x) => x.vehicle_type !== VEHICLE_TYPE.AMBULANCE)) await answerPrisonerRequest(v);
      for (const v of pending.filter((x) => x.vehicle_type === VEHICLE_TYPE.AMBULANCE)) {
        const html = await fetch(`/vehicles/${v.id}`, { credentials: 'include' }).then((r) => r.text());
        const href = pickHospitalLink(new DOMParser().parseFromString(html, 'text/html'), ownHospitals);
        if (href) {
          await fetch(href, { credentials: 'include' });
          log('hospital chosen for', v.caption, href);
          activityNote('Ziekenhuis/cel', `${v.caption} naar ziekenhuis (${formatClock(Date.now())})`);
        }
      }
    } catch (e) {
      log('hospital answer failed', e);
    } finally {
      hospitalBusy = false;
    }
  }


  /**
   * "Begrepen" buttons of radio messages that only say an incident grew ("Het incident … heeft zich uitgebreid"). Those sit in
   * the important-messages list until someone confirms them; nothing has to be decided, so the script confirms them. Other
   * radio messages (hospital choice, prisoners) are never touched. Pure: returns the buttons.
   */
  function escalationAckButtons(root = document) {
    return [...root.querySelectorAll('.radio_message')]
      .filter((m) => /heeft zich uitgebreid/i.test(m.textContent))
      .map((m) => m.querySelector('.radio_message_close'))
      .filter(Boolean);
  }

  /** Confirms the "incident has expanded" radio messages (at most 20 per round). */
  function acknowledgeEscalations() {
    if (!setting('autoAckRadio')) return 0;
    const buttons = escalationAckButtons(document).slice(0, 20);
    buttons.forEach((b) => b.click());
    if (buttons.length) {
      activityNote('Radio', `${buttons.length} "incident uitgebreid"-bericht(en) begrepen, autopilot kijkt direct of er genoeg voertuigen zijn (${formatClock(Date.now())})`);
      // The incident now needs more: check right away what exists and can be freed (recall / alarm), not at the next 45 s round
      setTimeout(() => runSmartDispatch().catch(() => {}), 3000);
    }
    return buttons.length;
  }
  /* ------------------------------------------------------------------ */
  /* Kerstverzamelaar: hidden santas in mission windows                  */
  /* ------------------------------------------------------------------ */

  // A mission window can hold <a id="easter-egg-link" href="/missions/<id>/claim_found_object_sync"><img santa_item_1.png></a>;
  // the game claims it with a plain GET and shows a blue box at the bottom right (seen live Dec 2026)
  const santaScanned = new Set();

  /** Claim links of hidden santas / eggs in a mission document (pure). */
  function santaClaimLinks(doc) {
    return [...doc.querySelectorAll('#easter-egg-link, a[href$="/claim_found_object_sync"]')].map((a) => a.getAttribute('href')).filter(Boolean);
  }

  /** Looks through the open missions (each one once) for hidden santas and claims them. Returns the number claimed. */
  async function scanSantas({ claim = true, max = 30 } = {}) {
    const ids = [...document.querySelectorAll('.missionSideBarEntry[mission_id]')].map((e) => e.getAttribute('mission_id')).filter((id) => !santaScanned.has(id));
    let found = 0;
    for (const id of ids.slice(0, max)) {
      santaScanned.add(id);
      try {
        const links = santaClaimLinks(await fetchDoc(`/missions/${id}`));
        for (const href of links) {
          found += 1;
          if (claim) await fetch(href, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } }).catch(() => {});
        }
      } catch (e) {
        santaScanned.delete(id); // try again next round
      }
    }
    if (found) activityNote('Kerstmannen', `${found} kerstman${found > 1 ? 'nen' : ''} ${claim ? 'verzameld' : 'gevonden'} in ${ids.slice(0, max).length} meldingen (${formatClock(Date.now())})`);
    return found;
  }

  async function autoScanSantas() {
    if (!setting('autoSanta')) return 0;
    return scanSantas({ claim: true });
  }

  /* ------------------------------------------------------------------ */
  /* Costs, full buildings and "no free vehicle" hints                  */
  /* ------------------------------------------------------------------ */

  /**
   * Costs read from the game itself (building page of a police bureau, Dec 2026). Vehicle slots: a new bureau holds 1 vehicle;
   * "level" adds more (Groot politiebureau +10 slots, only 1 per 10 bureaus).
   */
  const LEVEL_PRICE_TEXT = 'level 0→1 10.000 · 1→2 50.000 · daarna 100.000 per level (voor alle gebouwen)';
  const EXPANSION_COSTS = {
    vehicles: [
      ['DA Noodhulp / DB Noodhulp / NH-O', '5.000 – 6.000', 'politieauto, de basis'],
      ['DB-Bike', '8.000', 'vanaf 6 bureaus, opleiding Biketeam'],
      ['DM-P', '15.000', 'vanaf 10 bureaus, opleiding Motoragent'],
      ['SIV-P', '35.000', 'uitbreiding LE-Dienst Infra (100.000) + opleiding Chauffeur Dienst Infra'],
      ['DB-VOA', '50.000', 'zelfde uitbreiding + opleiding Verkeersongevallen Analist'],
      ['Berger-K / Berger-G', '25.000 / 50.000', 'uitbreiding Berger-K (150.000) en daarna Berger-G (150.000)'],
      ['DB-TEV', '25.000', 'uitbreiding Team Explosieven Veiligheid (150.000)'],
    ],
    extensions: 'Cel 25.000 (max 10) · Grote gevangenis 200.000 · Groot politiebureau 1.000.000 (+10 plekken) · LE-Dienst Infra 100.000 · Berger-K/G 150.000 · TEV 150.000',
  };

  // Police head office (type 11) extensions, read from the building page (Dec 2026); prices in credits
  const POLICE_HQ_EXTENSIONS =
    '2e OvD-P 40.000 · Waterwerper 100.000 · Drone Team 100.000 · Arrestantenvervoer (DB-AV) 100.000 · ME Sectie 100.000 · ME 2e Sectie 100.000 · ME Aanhoudingseenheid 100.000 · Hondenbrigade 100.000 · Bereden Brigade 100.000 · Arrestatieteam 200.000';

  // Police head office vehicles (prices from the shop, Dec 2026)
  const POLICE_HQ_VEHICLES =
    '10.000: OvD-P, ME Commandovoertuig, ME Flex, DB Hondengeleider, AT-C, AT-O, DAT-NH · 8.000: DA Hondengeleider · 15.000: AT-M, BB-A · 20.000: DB-AV, ME-AE · 35.000: VW-BB · 50.000: Waterwerper · 60.000: DB-DRONE';

  const AMBULANCE_COSTS = {
    vehicles: [
      ['Ambulance / B-ambulance / MC-Ambulance', '5.000', 'de basis'],
      ['RR / DM-RR (Rapid Responder)', '2.500', 'goedkoopste extra eenheid, 1 persoon'],
      ['OvD-G', '25.000', 'vanaf 8 standplaatsen + opleiding Officier van Dienst Geneeskunde'],
      ['DA OVDG-RR', '27.500', '1 per 10 posten + opleiding'],
      ['MICU', '30.000', '1 per 15 standplaatsen, 3 personen'],
      ['GGB', '45.000', 'uitbreiding GGB (200.000, +2 plekken) + opleiding Geneeskundige bijstandsverlener, 6 personen'],
      ['NHT', '15.000', 'zelfde uitbreiding + opleiding Noodhulpteam, 4–8 personen'],
    ],
    extensions: 'GGB 200.000 (+2 plekken) · Grote ambulancepost 1.000.000 (+10 plekken, 1 per 10 standplaatsen)',
  };

  function renderExpansionCosts() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<small>
      <b>Per politiebureau verder uitbreiden</b> (kosten uit het spel):<br>
      Level omhoog (meer voertuigplekken): ${LEVEL_PRICE_TEXT}<br>
      ${EXPANSION_COSTS.vehicles.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p} <span class="text-muted">(${escapeHtml(note)})</span>`).join('<br>')}<br>
      <span class="text-muted">Uitbreidingen: ${escapeHtml(EXPANSION_COSTS.extensions)}.</span><br>
      <span class="text-muted">Politie hoofdbureau, uitbreidingen: ${escapeHtml(POLICE_HQ_EXTENSIONS)}.</span><br>
      <span class="text-muted">Politie hoofdbureau, voertuigen: ${escapeHtml(POLICE_HQ_VEHICLES)}.</span><br>
      <b>Per ambulancestandplaats</b> (level omhoog kost hetzelfde als bij politie):<br>
      ${AMBULANCE_COSTS.vehicles.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p} <span class="text-muted">(${escapeHtml(note)})</span>`).join('<br>')}<br>
      <span class="text-muted">Uitbreidingen: ${escapeHtml(AMBULANCE_COSTS.extensions)}.</span></small>`;
    return wrap;
  }

  /**
   * Owned police/ambulance buildings whose parking is full (assumption: level N gives N+1 slots; the game shows the real
   * "x van maximaal y" on the building page) and what the next level costs. Pure.
   */
  function expansionUpgradeSteps(buildings, vehicles) {
    return buildings
      .filter((b) => EXPANSION_TYPES[b.building_type] && EXPANSION_NAME_RE.test(b.caption || ''))
      .map((b) => {
        const count = vehicles.filter((v) => v.building_id === b.id).length;
        const slots = (b.level || 0) + 1;
        return { b, count, slots, cost: levelStepPrice(b.level || 0) };
      })
      .filter((r) => r.cost && r.count >= r.slots);
  }

  /**
   * Dispatch hint when no police car / ambulance is free: how many you own, and whether a full building can get a second slot.
   * `short` = categories still missing. Pure; returns HTML lines.
   */
  function busyHintLines(short, vehicles, buildings) {
    const kinds = { police_cars: ['politieauto\'s', ['police']], ambulances: ['ambulances', ['ambulance']] };
    const ups = expansionUpgradeSteps(buildings, vehicles);
    return Object.keys(kinds)
      .filter((k) => short[k])
      .map((k) => {
        const [label, keys] = kinds[k];
        const owned = buildings.filter((b) => keys.includes(EXPANSION_TYPES[b.building_type]));
        const cars = vehicles.filter((v) => owned.some((b) => b.id === v.building_id)).length;
        const full = ups.filter((u) => keys.includes(EXPANSION_TYPES[u.b.building_type]));
        const next = full.length ? Math.min(...full.map((u) => u.cost)) : 0;
        return `💡 Je hebt ${cars} ${label}, allemaal bezet.${
          full.length ? ` ${full.length} ${full.length === 1 ? 'gebouw is' : 'gebouwen zijn'} vol: level omhoog (vanaf ${formatCredits(next)}) + extra voertuig loont.` : ' Een extra voertuig of gebouw loont.'
        }`;
      });
  }


  /**
   * Prices per unit in one place: fire (extensions), police (bureau, head office) and ambulance. Each block carries
   * data-mks-cat so the advice filter shows only the chosen unit. Prices were read from the game (Dec 2026).
   */
  function renderCostOverview() {
    const wrap = document.createElement('div');
    const list = (rows) => rows.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p}${note ? ` <span class="text-muted">(${escapeHtml(note)})</span>` : ''}`).join('<br>');
    const block = (cat, title, html) => `<div data-mks-cat="${cat}" style="margin-bottom:10px"><b>${title}</b><br><small>${html}</small></div>`;
    const fireExt = STATION_EXTENSIONS.map((e) => [e.name, formatCredits(e.price), (e.labels || []).slice(0, 4).join(', ')]);
    wrap.innerHTML =
      block('fire', '🚒 Brandweer: uitbreidingen op een kazerne', `${list(fireExt)}<br><span class="text-muted">Het voertuig komt daar bovenop; de opleiding volg je op de brandweeracademie (${formatCredits(ACADEMY_PRICE)} voor een eigen).</span>`) +
      block(
        'police',
        '🚓 Politie',
        `Level omhoog: ${LEVEL_PRICE_TEXT}<br>${list(EXPANSION_COSTS.vehicles)}<br><span class="text-muted">Uitbreidingen: ${escapeHtml(EXPANSION_COSTS.extensions)}.</span><br><span class="text-muted">Hoofdbureau, uitbreidingen: ${escapeHtml(POLICE_HQ_EXTENSIONS)}.</span><br><span class="text-muted">Hoofdbureau, voertuigen: ${escapeHtml(POLICE_HQ_VEHICLES)}.</span><br><span class="text-muted">Politieacademie: ${formatCredits(500000)}.</span>`,
      ) +
      block('ambulance', '🚑 Ambulance', `${list(AMBULANCE_COSTS.vehicles)}<br><span class="text-muted">Uitbreidingen: ${escapeHtml(AMBULANCE_COSTS.extensions)}.</span><br><span class="text-muted">Medische faculteit: ${formatCredits(500000)}.</span>`);
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Staffing per post (fire, police, ambulance)                        */
  /* ------------------------------------------------------------------ */

  /**
   * Staffing per post: need = crew per vehicle (police/ambulance 2, fire 1 as a minimum).
   * `short` = fewer staff than vehicles (a vehicle cannot be alerted at all); `thin` = below the target but still 1 per vehicle.
   */
  function staffingStatus(buildings, vehicles) {
    const perCar = CREW_PER_VEHICLE;
    return buildings
      .filter((b) => perCar[b.building_type])
      .map((b) => {
        const cars = vehicles.filter((v) => v.building_id === b.id).length;
        const have = b.personal_count || 0;
        const need = cars * perCar[b.building_type];
        return { b, cars, have, need, missing: Math.max(0, need - have), short: have < cars };
      })
      .filter((r) => r.cars && r.missing > 0)
      .sort((x, y) => Number(y.short) - Number(x.short) || y.missing - x.missing);
  }

  /**
   * Posts (fire, police, ambulance) that own more vehicles than staff: those vehicles cannot be alerted
   * ("geen geschikt personeel"). Pure; returns HTML lines, worst shortage first.
   */
  function staffingLines(buildings, vehicles) {
    const types = new Set(STAFFED_BUILDINGS);
    return buildings
      .filter((b) => types.has(b.building_type))
      .map((b) => ({ b, cars: vehicles.filter((v) => v.building_id === b.id).length }))
      .filter((r) => r.cars > (r.b.personal_count || 0))
      .sort((x, y) => y.cars - (y.b.personal_count || 0) - (x.cars - (x.b.personal_count || 0)))
      .map(({ b, cars }) => {
        const hiring = b.hiring_phase ? `werving loopt (${b.hiring_phase}d), personeel komt geleidelijk` : '⚠️ werving staat uit, zet werven aan';
        return `👥 ${escapeHtml(b.caption.trim())}: ${b.personal_count || 0} personeel voor ${cars} voertuigen — ${hiring}.`;
      });
  }

  /* ------------------------------------------------------------------ */
  /* Step-by-step diagnosis when missions stay open                     */
  /* ------------------------------------------------------------------ */

  /**
   * Step-by-step diagnosis for "missions stay open". Pure.
   * `waiting` = { patients: missions still needing an ambulance, noodhulp: missions missing a police unit, missing: { 'Tankautospuit': n } }.
   * Returns ordered steps { id, ok, title, detail, fixes? } where fixes = [{ label, url }] (GET links on the game).
   */
  function stuckGuide(buildings, vehicles, waiting = {}) {
    const steps = [];
    const posts = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type));
    const off = posts.filter((b) => b.enabled === false);
    steps.push({
      id: 'enabled',
      ok: !off.length,
      title: 'Staan alle posten aan?',
      detail: off.length ? `${off.map((b) => b.caption.trim()).join(', ')} staat UIT ("Niet beschikbaar"): voertuigen daar worden niet gealarmeerd en hun personeel telt niet mee.` : 'Alle posten staan aan.',
      fixes: off.map((b) => ({ label: `${b.caption.trim()} inschakelen`, url: `/buildings/${b.id}/active` })),
    });
    const short = staffingStatus(buildings, vehicles).filter((r) => r.short);
    steps.push({
      id: 'staff',
      ok: !short.length,
      title: 'Heeft elke post personeel voor zijn voertuigen?',
      detail: short.length ? `${short.map((r) => `${r.b.caption.trim()} (${r.have}/${r.cars})`).join(', ')}: zie ⚠️ Personeelstekorten voor werven.` : 'Genoeg personeel voor alle voertuigen.',
    });
    const amb = vehicles.filter((v) => buildings.some((b) => b.id === v.building_id && ['ambulance'].includes(EXPANSION_TYPES[b.building_type])));
    const free = amb.filter((v) => v.fms_real === FMS.AT_STATION || v.fms_real === FMS.FREE_ON_RADIO).length;
    const patients = waiting.patients || 0;
    const ambBuildings = buildings.filter((b) => EXPANSION_TYPES[b.building_type] === 'ambulance');
    const ups = expansionUpgradeSteps(buildings, vehicles).filter((u) => EXPANSION_TYPES[u.b.building_type] === 'ambulance');
    steps.push({
      id: 'ambulances',
      ok: patients === 0 || amb.length >= patients,
      title: 'Zijn er genoeg ambulances voor de wachtende patiënten?',
      detail: `${patients} patiënt${patients === 1 ? '' : 'en'} wacht op een ambulance; je hebt ${amb.length} ambulance${amb.length === 1 ? '' : 's'} (${free} vrij) op ${ambBuildings.length} post${ambBuildings.length === 1 ? '' : 'en'}.${
        patients > amb.length ? ` Tekort: ${patients - amb.length}. Elke ambulance kost ${formatCredits(EXPANSION_CAR_PRICE)}; ${ups.length ? `een vol gebouw uitbouwen kan vanaf ${formatCredits(Math.min(...ups.map((u) => u.cost)))}` : 'bouw een extra ambulancepost'}.` : ''
      }`,
      fixes: [...ups.map((u) => ({ label: `${u.b.caption.trim()} uitbouwen`, url: `/buildings/${u.b.id}/expand` })), ...ambBuildings.filter((b) => !ups.some((u) => u.b.id === b.id)).map((b) => ({ label: `Ambulance kopen bij ${b.caption.trim()}`, url: `/buildings/${b.id}/vehicles/new` }))],
    });
    const pol = vehicles.filter((v) => buildings.some((b) => b.id === v.building_id && EXPANSION_TYPES[b.building_type] === 'police')).length;
    steps.push({
      id: 'police',
      ok: !(waiting.noodhulp > 0),
      title: 'Zijn er genoeg politie-eenheden?',
      detail: waiting.noodhulp > 0 ? `${waiting.noodhulp} melding${waiting.noodhulp === 1 ? '' : 'en'} mist een Noodhulpeenheid; je hebt ${pol} politieauto's. Meer auto's of bureaus loont (zie 🧭 Ontwikkelplan).` : `Geen meldingen die op politie wachten (${pol} auto's).`,
    });
    const missing = Object.entries(waiting.missing || {}).sort((x, y) => y[1] - x[1]);
    steps.push({
      id: 'fire',
      ok: !missing.length,
      title: 'Welke brandweervoertuigen ontbreken het vaakst?',
      detail: missing.length ? missing.slice(0, 6).map(([n, c]) => `${c}× ${n}`).join(', ') + '. Dit zijn de voertuigen die je het eerst moet bijkopen of terughalen.' : 'Geen ontbrekende brandweervoertuigen.',
    });
    const hospitals = buildings.filter((b) => b.building_type === BUILDING.HOSPITAL).length;
    steps.push({
      id: 'hospital',
      ok: hospitals >= 2,
      title: 'Zijn er genoeg ziekenhuizen voor het vervoer?',
      detail: hospitals ? `${hospitals} eigen ziekenhuis${hospitals === 1 ? '' : 'zen'}. Meer ziekenhuizen dichtbij houden ambulances korter bezet.` : 'Je hebt geen eigen ziekenhuis: elke patiënt gaat naar een teamziekenhuis, nu zo ver als 40+ km. Ambulances zijn daardoor lang bezet. Een eigen ziekenhuis in de buurt van Utrecht is de grootste winst voor je ambulances.',
      fixes: hospitals ? [] : [{ label: 'Ziekenhuis bouwen', url: '/buildings/new' }],
    });
    return steps;
  }

  /* ------------------------------------------------------------------ */
  /* Dooralarmeren 2.0: free vehicles that are stuck on a mission that   */
  /* cannot be completed, so another mission can finish                   */
  /* ------------------------------------------------------------------ */

  /**
   * A vehicle that never got any crew has `assigned_personnel_count: null` in /api/vehicles (typically a just bought
   * one). The game lists it as free, but refuses to alarm it ("Er is iets fout gegaan"), so it must not count as free.
   */
  // Trailers (WOA, RIA, VIA…) have no crew of their own: they ride behind a tractor the game picks (tractive_random), so they count as staffed
  const TRAILER_TYPE_IDS = new Set([36, 154, 156]);
  const isTrailer = (vehicle) => vehicle.tractive_random === true || TRAILER_TYPE_IDS.has(Number(vehicle.vehicle_type));
  const isStaffed = (vehicle) => vehicle.assigned_personnel_count !== null || isTrailer(vehicle);

  // Vehicle label (VEHICLE_LABELS) -> dispatch category, for vehicles whose type has no typeIds in DISPATCH_CATEGORIES
  const CATEGORY_BY_LABEL = {
    TS: 'firetrucks', TST: 'firetrucks', NB: 'brush_trucks', AL: 'platform_trucks', HOvD: 'mobile_command_vehicles',
    OvD: 'battalion_chief_vehicles', HV: 'heavy_rescue_vehicles', AB: 'mobile_air_vehicles', SW: 'water_tankers',
    WT: 'water_tankers', AGS: 'hazmat_vehicles', CO: 'elw3', VEB: 'gwmess', WO: 'diver_units', VL: 'spokesman', SB: 'foam',
  };

  /**
   * How much a mission is worth when choosing between them: average credits, with a modest bonus for events
   * (open days, exercises) because they usually pay well and expire. Pure.
   */
  const EVENT_BONUS = 2000; // above a normal mission, below one that is already running (STARTED_BONUS)
  function missionValue(mission, credits, eventBonus = setting('eventPriority')) {
    const base = credits[mission.typeId] || 0;
    return mission.isEvent && eventBonus ? base * 1.5 + EVENT_BONUS + eventTaskBonus : base;
  }

  const smartBarSeen = new Map(); // missionId -> last bar width seen

  /**
   * Sets `mission.urgent` (0-100): how far the red bar has counted down, for missions whose bar is actually moving or
   * already low. Many missions sit at a fixed 60 or 100 without counting: those are not urgent. `seen` = id -> last width.
   */
  function applyUrgency(missions, seen) {
    missions.forEach((m) => {
      const prev = seen.get(m.id);
      const counting = m.bar !== null && prev !== undefined && m.bar < prev;
      m.urgent = m.bar !== null && (counting || m.bar < 50) ? 100 - m.bar : 0;
      if (m.bar !== null) seen.set(m.id, m.bar);
    });
    return missions;
  }

  /** Vehicles standing on scene per mission id. Pure. */
  function sceneCounts(vehicles) {
    const counts = {};
    vehicles.filter((v) => v.fms_real === FMS.AT_MISSION && v.target_id).forEach((v) => (counts[String(v.target_id)] = (counts[String(v.target_id)] || 0) + 1));
    return counts;
  }

  /**
   * Order for scarce vehicles: what a mission pays, plus a bonus for every vehicle already standing there. A mission
   * with a big crew on scene that only misses one thing goes first: finishing it frees all of them. Pure.
   */
  // Missions that already have vehicles driving or standing there (missionId -> count), refreshed every autopilot round.
  // They hold those vehicles until they are complete, so finishing them first frees the vehicles sooner.
  const startedById = new Map();
  const escalatedUntil = new Map(); // missionId -> until when an escalation keeps its priority bonus
  const smartSeenMissing = new Map(); // missionId -> total number of vehicles the game listed as missing last round
  const STARTED_BONUS = 2500;
  function refreshStarted(vehicles) {
    startedById.clear();
    vehicles
      .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id)
      .forEach((v) => startedById.set(String(v.target_id), (startedById.get(String(v.target_id)) || 0) + 1));
  }

  function missionPriority(mission, credits, scene) {
    // A red bar that is running (the mission is failing) pushes it up: the further along, the harder
    const started = startedById.get(mission.id) || 0;
    return missionValue(mission, credits) + 300 * Math.min(12, scene[mission.id] || 0) + 25 * (mission.urgent || 0) + (rarityById.get(mission.id) || 0) + (started ? STARTED_BONUS + 100 * Math.min(12, started) : 0) + ((escalatedUntil.get(mission.id) || 0) > Date.now() ? 1500 : 0);
  }

  // Unique vehicles (HOvD, specials: you own 1-3 of a kind): a mission that needs one goes first, so the one you have
  // goes to a mission that can finish with it instead of being spread over many that all stay open
  const UNIQUE_MAX_OWNED = 3;
  const rarityById = new Map(); // missionId -> bonus, refreshed every autopilot round
  /** Bonus per open mission for every needed kind that you own only 1-3 of (600 / 400 / 200 each, max 1200). Pure. */
  function rarityBonuses(missions, vehicles, types) {
    const owned = {};
    vehicles.forEach((v) => vehicleCategories(v).forEach((k) => (owned[k] = (owned[k] || 0) + 1)));
    const out = new Map();
    missions
      .filter((m) => m.state !== 'green')
      .forEach((m) => {
        const bonus = Object.entries(missionNeeds(m, types))
          .filter(([k, n]) => n > 0 && owned[k] > 0 && owned[k] <= UNIQUE_MAX_OWNED)
          .reduce((sum, [k]) => sum + 200 * (UNIQUE_MAX_OWNED + 1 - owned[k]), 0);
        if (bonus) out.set(m.id, Math.min(1200, bonus));
      });
    return out;
  }
  function refreshRarity(missions, vehicles, types) {
    rarityById.clear();
    rarityBonuses(missions, vehicles, types).forEach((v, k) => rarityById.set(k, v));
  }

  /** Dispatch categories an API vehicle counts for. Pure. */
  function vehicleCategories(vehicle) {
    const keys = Object.entries(DISPATCH_CATEGORIES)
      .filter(([, cat]) => cat.typeIds?.includes(String(vehicle.vehicle_type)))
      .map(([key]) => key);
    const byLabel = CATEGORY_BY_LABEL[labelOf(vehicle.vehicle_type)];
    if (byLabel && !keys.includes(byLabel)) keys.push(byLabel);
    return keys;
  }

  /** What a mission still needs per category: the game's missing text, else the type's requirements. Pure. */
  function missionNeeds(mission, types) {
    if (mission.missing) return { ...mission.missing.missing };
    if (mission.state === 'green') return {};
    const type = types?.[mission.typeId];
    const needs = {};
    Object.entries(type?.r || {}).forEach(([rawKey, count]) => {
      if (NON_VEHICLE_KEYS.test(rawKey)) return;
      const key = canonicalRequirementKey(rawKey);
      const chance = type.c?.[rawKey];
      if (!DISPATCH_CATEGORIES[key] || (chance !== undefined && chance < CONFIG.minChance)) return;
      needs[key] = (needs[key] || 0) + count;
    });
    return needs;
  }

  /**
   * Suggestions "recall these driving vehicles from mission A so mission B can be completed".
   * Vehicles DRIVING (status 3) or standing ON SCENE (status 4) qualify, and only from a mission that is stuck on
   * something else that nobody can supply right now, so recalling costs that mission nothing. A mission that already has
   * vehicles of its own on the way or on scene (started) is only robbed by a mission with a higher priority; impossible
   * missions are always fair game. Never suggested:
   * ambulances on scene (patient must go to a hospital first), anything on a mission with patients waiting, and
   * vehicles that are transporting (5/7). Police with prisoners are refused when executing (see recallVehicle). Pure.
   * `patientMissions`: Set of mission ids that still have patients. `missions`: readMissionList() rows; `vehicles`: /api/vehicles; `enabledBuildings`: Set of ids of switched-on posts.
   */
  // A mission that has been short of the same thing for this long is not "nearly done" and not protected: it holds its
  // vehicles for a kind that does not come (all VEB bound elsewhere, no OvD-P at all) while other missions wait for them
  const STUCK_GRACE = 20 * 60e3;
  const stuckSinceById = new Map(); // missionId -> when it was first seen short of something that is not free
  function planRecalls({ missions, vehicles, enabledBuildings, types, credits = {}, patientMissions = new Set(), stuckSince = stuckSinceById, now = Date.now() }) {
    const usable = (v) => !enabledBuildings || enabledBuildings.has(v.building_id);
    // Categories you own nothing of cannot be fixed by moving vehicles: ignore them (a missing Voorlichter you never bought)
    const owned = new Set(vehicles.flatMap((v) => vehicleCategories(v)));
    const free = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v) && usable(v)).forEach((v) => vehicleCategories(v).forEach((k) => (free[k] = (free[k] || 0) + 1)));
    // missionId -> category -> count, split into vehicles on the way (status 3) and on scene (status 4)
    const onWay = {};
    const onScene = {};
    vehicles
      .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id)
      .forEach((v) => vehicleCategories(v).forEach((k) => {
        const pool = v.fms_real === FMS.DRIVING ? onWay : onScene;
        const m = (pool[String(v.target_id)] ||= {});
        m[k] = (m[k] || 0) + 1;
      }));
    // Short per mission. The game's missing text already counts vehicles on scene, not those still driving;
    // the type's requirements count neither.
    const shortOf = (mission, freePool) => {
      const out = {};
      Object.entries(missionNeeds(mission, types)).forEach(([k, n]) => {
        const there = (onWay[mission.id]?.[k] || 0) + (mission.missing ? 0 : onScene[mission.id]?.[k] || 0);
        const gap = n - there - (freePool[k] || 0);
        if (gap > 0 && owned.has(k)) out[k] = gap;
      });
      return out;
    };
    const shorts = Object.fromEntries(missions.map((m) => [m.id, shortOf(m, free)]));
    const missionById = new Map(missions.map((m) => [m.id, m]));
    missions.forEach((m) => (Object.keys(shorts[m.id] || {}).length ? !stuckSince.has(m.id) && stuckSince.set(m.id, now) : stuckSince.delete(m.id)));
    [...stuckSince.keys()].forEach((id) => !missionById.has(id) && stuckSince.delete(id));
    const longStuck = (m) => now - (stuckSince.get(m.id) || now) >= STUCK_GRACE;
    const scene = sceneCounts(vehicles);
    // A mission with many vehicles on scene that only misses a little is nearly done: never take anything from it
    // A mission can be impossible: it needs more of a kind than you own in total (3 VEB wanted, 2 owned). It holds its
    // vehicles for nothing and may be robbed even when crowded; it is never "nearly done".
    const hopelessSet = hopelessMissionIds(missions, vehicles, types);
    const hopeless = (m) => hopelessSet.has(m.id);
    const nearlyDone = (m) => {
      if (hopeless(m) || longStuck(m)) return false;
      const gap = Object.values(shorts[m.id] || {}).reduce((a, b) => a + b, 0);
      return gap > 0 && (scene[m.id] || 0) >= 3 * gap;
    };
    const stuck = (m) => Object.keys(shorts[m.id]).length > 0;
    const used = new Set();
    const blocked = new Map(); // target|donor -> why a started donor was left alone (for the logbook)
    const suggestions = [];
    [...missions]
      .filter((m) => stuck(m) && !hopeless(m))
      .sort((a, b) => missionPriority(b, credits, scene) - missionPriority(a, credits, scene))
      .forEach((target) => {
        const gaps = shorts[target.id];
        const taken = new Set();
        const picks = [];
        // Every blocking kind must be coverable from other stuck missions, otherwise recalling would achieve nothing
        const allCovered = Object.keys(gaps).every((cat) => {
          const candidates = vehicles
            .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id && String(v.target_id) !== target.id && !used.has(v.id) && !taken.has(v.id) && vehicleCategories(v).includes(cat))
            // patients first: no ambulance leaves a scene, and nothing leaves a mission that still has patients
            .filter((v) => v.fms_real === FMS.DRIVING || (!vehicleCategories(v).includes('ambulances') && !patientMissions.has(String(v.target_id))))
            .map((v) => ({ v, from: missionById.get(String(v.target_id)), cat }))
            // The source mission must itself be stuck, so it cannot finish anyway: impossible, or stuck on a different
            // kind, or on the SAME scarce kind but paying less (strictly less, so a vehicle never goes back and forth).
            .filter(({ from }) => {
              if (!from || nearlyDone(from) || !stuck(from)) return false;
              const higher = missionPriority(target, credits, scene) > missionPriority(from, credits, scene);
              if (hopeless(from)) return true;
              if (startedById.has(from.id) && !(longStuck(from) && Object.keys(shorts[from.id]).some((k) => k !== cat))) {
                if (!higher) blocked.set(`${target.id}|${from.id}`, `${target.caption.slice(0, 24)} kreeg niets van ${from.caption.slice(0, 24)}: die is al gestart en heeft een hogere prioriteit`);
                return higher;
              }
              return Object.keys(shorts[from.id]).some((k) => k !== cat) || higher;
            })
            // impossible missions first, then driving vehicles (no work lost), then the least valuable source mission
            .sort((a, b) => Number(hopeless(b.from)) - Number(hopeless(a.from)) || (a.v.fms_real === FMS.DRIVING ? 0 : 1) - (b.v.fms_real === FMS.DRIVING ? 0 : 1) || missionValue(a.from, credits) - missionValue(b.from, credits));
          if (candidates.length < gaps[cat]) return false;
          candidates.slice(0, gaps[cat]).forEach((c) => {
            taken.add(c.v.id);
            picks.push(c);
          });
          return true;
        });
        if (!allCovered || !picks.length) return;
        picks.forEach(({ v }) => used.add(v.id));
        suggestions.push({
          target,
          vehicles: picks.map(({ v, from }) => ({ id: v.id, caption: v.caption, atScene: v.fms_real === FMS.AT_MISSION, fromId: from.id, fromCaption: from.caption, fromStuckOn: Object.keys(shorts[from.id]) })),
          category: picks[0].cat,
        });
      });
    suggestions.blocked = [...blocked.values()];
    return suggestions;
  }

  /** What a mission asks for in total per category (from its type's requirements, ignoring what is already there). */
  function totalNeeds(mission, types) {
    const type = types?.[mission.typeId];
    const needs = {};
    Object.entries(type?.r || {}).forEach(([rawKey, count]) => {
      if (NON_VEHICLE_KEYS.test(rawKey)) return;
      const key = canonicalRequirementKey(rawKey);
      const chance = type.c?.[rawKey];
      if (!DISPATCH_CATEGORIES[key] || (chance !== undefined && chance < CONFIG.minChance)) return;
      needs[key] = (needs[key] || 0) + count;
    });
    return needs;
  }

  /**
   * Two layers of "can be completed":
   *  layer 1 = completable from free vehicles alone (the autopilot alarms those as before, best-paying first and
   *            claiming the free vehicles first);
   *  layer 2 = completable with the free vehicles that are left PLUS surplus vehicles: vehicles driving to / standing at
   *            a mission that stays complete without them (more of a kind there than its type asks for).
   * A donor mission therefore never loses anything and never becomes dependent on a redirect itself, so there are no
   * chains; a layer-2 mission never donates. Returns suggestions shaped like planRecalls (target + vehicles to send on). Pure.
   */
  function planSurplusRedirects({ missions, vehicles, enabledBuildings, types, credits = {}, patientMissions = new Set() }) {
    const usable = (v) => !enabledBuildings || enabledBuildings.has(v.building_id);
    const owned = new Set(vehicles.flatMap((v) => vehicleCategories(v)));
    const free = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v) && usable(v)).forEach((v) => vehicleCategories(v).forEach((k) => (free[k] = (free[k] || 0) + 1)));
    const there = {}; // missionId -> category -> vehicles driving or on scene
    vehicles
      .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id)
      .forEach((v) => vehicleCategories(v).forEach((k) => {
        const m = (there[String(v.target_id)] ||= {});
        m[k] = (m[k] || 0) + 1;
      }));
    const scene = sceneCounts(vehicles);
    const hopelessSet = hopelessMissionIds(missions, vehicles, types);
    const gapOf = (m, pool) => {
      const out = {};
      Object.entries(missionNeeds(m, types)).forEach(([k, n]) => {
        const have = m.missing ? 0 : there[m.id]?.[k] || 0; // the game's missing text already counts vehicles there
        const gap = n - have - (pool[k] || 0);
        if (gap > 0 && owned.has(k)) out[k] = gap;
      });
      return out;
    };
    const byPriority = [...missions].filter((m) => m.state !== 'green' && !hopelessSet.has(m.id)).sort((a, b) => missionPriority(b, credits, scene) - missionPriority(a, credits, scene));
    // Layer 1 claims its free vehicles first
    const pool = { ...free };
    const layer2 = [];
    byPriority.forEach((m) => {
      const gap = gapOf(m, pool);
      if (!Object.keys(gap).length) {
        Object.entries(missionNeeds(m, types)).forEach(([k, n]) => (pool[k] = Math.max(0, (pool[k] || 0) - n)));
      } else layer2.push({ m, gap });
    });
    // Surplus per donor mission and category
    const surplus = {};
    missions.forEach((m) => {
      const total = totalNeeds(m, types);
      if (!Object.keys(total).length) return;
      const missingNow = m.missing?.missing || {};
      Object.entries(there[m.id] || {}).forEach(([k, n]) => {
        if (!(k in total) || missingNow[k] > 0) return;
        const extra = n - total[k];
        if (extra > 0) (surplus[m.id] ||= {})[k] = extra;
      });
    });
    const missionById = new Map(missions.map((m) => [m.id, m]));
    const usedVehicles = new Set();
    const suggestions = [];
    layer2.forEach(({ m: target }) => {
      const gaps = gapOf(target, pool);
      if (!Object.keys(gaps).length) return;
      const picks = [];
      const spent = {}; // donor mission -> category -> surplus used in this suggestion
      const ok = Object.entries(gaps).every(([cat, need]) => {
        const cands = vehicles
          .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id && String(v.target_id) !== target.id && !usedVehicles.has(v.id) && !picks.some((p) => p.v.id === v.id) && vehicleCategories(v).includes(cat) && usable(v))
          .filter((v) => !isTrailer(v) && !vehicles.some((t) => isTrailer(t) && t.building_id === v.building_id && String(t.target_id) === String(v.target_id))) // a trailer and its tractor stay together
          .filter((v) => !patientMissions.has(String(v.target_id)) && !(v.fms_real === FMS.AT_MISSION && vehicleCategories(v).includes('ambulances')))
          .filter((v) => {
            const left = surplus[String(v.target_id)];
            return left && vehicleCategories(v).every((k) => !(k in left) ? !(totalNeeds(missionById.get(String(v.target_id)) || {}, types)[k] > 0) : left[k] - (spent[String(v.target_id)]?.[k] || 0) > 0);
          })
          .sort((a, b) => (a.fms_real === FMS.DRIVING ? 0 : 1) - (b.fms_real === FMS.DRIVING ? 0 : 1));
        const chosen = [];
        for (const v of cands) {
          if (chosen.length >= need) break;
          const d = String(v.target_id);
          const left = surplus[d];
          if (!vehicleCategories(v).every((k) => !(k in left) || left[k] - (spent[d]?.[k] || 0) > 0)) continue;
          vehicleCategories(v).forEach((k) => k in left && ((spent[d] ||= {})[k] = (spent[d][k] || 0) + 1));
          chosen.push(v);
        }
        if (chosen.length < need) return false;
        chosen.forEach((v) => picks.push({ v, cat }));
        return true;
      });
      if (!ok || !picks.length) return;
      picks.forEach(({ v }) => usedVehicles.add(v.id));
      suggestions.push({
        target,
        vehicles: picks.map(({ v }) => {
          const from = missionById.get(String(v.target_id));
          return { id: v.id, caption: v.caption, atScene: v.fms_real === FMS.AT_MISSION, fromId: from.id, fromCaption: from.caption, fromStuckOn: [] };
        }),
        category: picks[0].cat,
        surplus: true,
      });
    });
    suggestions.stats = { layer2: layer2.length, donors: Object.values(surplus).reduce((n, o) => n + Object.values(o).reduce((a, b) => a + b, 0), 0) };
    return suggestions;
  }

  /**
   * Missions that can never be completed: they need more of a kind than you own in total (an escalation to a bigger
   * incident, or a type that wants 3 VEB while you have 2). Kinds you own none of are ignored (nothing to wait for). Pure.
   */
  // Kinds that only a trained crew can drive. Owning the vehicle is not enough: with nobody trained (the script cannot
  // train police staff) the mission waits for it forever, so such a kind counts as "not owned" until a crew is assigned.
  const EDUCATION_GATED_KINDS = new Set(['ovdp']);

  // Water per vehicle type: litres in the tank, or the % a hose/pump vehicle adds to ALL water (game formula:
  // litres * (1 + sum of %)). Read from the vehicle shop page (type id sits in the buy link), cached for a week.
  let waterTable = {};
  function parseWaterTable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = {};
    doc.querySelectorAll('.vehicle_type').forEach((e) => {
      const id = [...e.querySelectorAll('a[href*="/vehicle/"]')].map((a) => (a.getAttribute('href') || '').match(/\/vehicle\/\d+\/(\d+)\//)).find(Boolean)?.[1];
      const w = e.textContent.replace(/\s+/g, ' ').match(/Watertank: (\+?)([\d.]+) ?(L|%)/);
      if (id && w) table[id] = { l: w[3] === 'L' ? parseInt(w[2].replace(/\./g, ''), 10) : 0, p: w[3] === '%' ? parseInt(w[2], 10) : 0 };
    });
    return table;
  }
  async function loadWaterTable(buildings) {
    if (Object.keys(waterTable).length) return waterTable;
    const key = 'mks_ha_water_table_v1';
    try {
      const cached = JSON.parse(localStorage.getItem(key) || 'null');
      if (cached && Date.now() - cached.ts < 7 * 86400e3 && Object.keys(cached.data).length) return (waterTable = cached.data);
    } catch (e) {
      /* broken cache */
    }
    const fire = buildings.find((b) => b.building_type === 0);
    if (!fire) return waterTable;
    const table = parseWaterTable(await fetch(`/buildings/${fire.id}/vehicles/new`, { credentials: 'same-origin' }).then((r) => r.text()));
    if (Object.keys(table).length) {
      waterTable = table;
      try {
        localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data: table }));
      } catch (e) {
        /* no cache */
      }
    }
    return waterTable;
  }
  /** The most water your whole fleet could ever deliver (everything staffed and in service counts, busy or not). Pure. */
  function fleetWaterMax(vehicles, table = waterTable) {
    let litres = 0;
    let pct = 0;
    vehicles.filter((v) => v.fms_real !== 6 && isStaffed(v)).forEach((v) => {
      const t = table[String(v.vehicle_type)];
      if (t) {
        litres += t.l;
        pct += t.p;
      }
    });
    return Math.round(litres * (1 + pct / 100));
  }

  function hopelessMissionIds(missions, vehicles, types) {
    const ownedTotal = {};
    const staffedTotal = {};
    const onScene = {};
    vehicles.forEach((v) => {
      vehicleCategories(v).forEach((k) => {
        ownedTotal[k] = (ownedTotal[k] || 0) + 1;
        if (isStaffed(v)) staffedTotal[k] = (staffedTotal[k] || 0) + 1;
        if (v.fms_real === FMS.AT_MISSION && v.target_id) {
          const m = (onScene[String(v.target_id)] ||= {});
          m[k] = (m[k] || 0) + 1;
        }
      });
    });
    const waterMax = fleetWaterMax(vehicles);
    const wantsTooMuchWater = (m) => waterMax > 0 && Number(types?.[m.typeId]?.r?.water_needed) > waterMax;
    return new Set(
      missions
        .filter((m) => wantsTooMuchWater(m) ||
          Object.entries(missionNeeds(m, types)).some(
            ([k, n]) => (ownedTotal[k] > 0 && (m.missing ? (onScene[m.id]?.[k] || 0) + n : n) > ownedTotal[k]) || (EDUCATION_GATED_KINDS.has(k) && ownedTotal[k] > 0 && !staffedTotal[k] && n > 0),
          ),
        )
        .map((m) => m.id),
    );
  }

  /**
   * Vehicles to send back to their station because their mission can never be completed. Hopeless is only acted on when
   * seen twice in a row (`seen` counts rounds). Everything goes home, except ambulances while the mission still has
   * patients (they must go to hospital) and prisoner vehicles (recallVehicle refuses those). Pure apart from `seen`.
   */
  function planAbandon({ missions, vehicles, types, patientMissions = new Set(), seen = new Map() }) {
    const hopeless = hopelessMissionIds(missions, vehicles, types);
    [...seen.keys()].forEach((id) => hopeless.has(id) || seen.delete(id));
    hopeless.forEach((id) => seen.set(id, (seen.get(id) || 0) + 1));
    return missions
      .filter((m) => hopeless.has(m.id) && seen.get(m.id) >= 2)
      .map((mission) => ({
        mission,
        vehicles: vehicles.filter((v) => String(v.target_id) === mission.id && (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && !(patientMissions.has(mission.id) && vehicleCategories(v).includes('ambulances'))),
      }))
      .filter((p) => p.vehicles.length);
  }

  /** Sends several vehicles of one mission back to their station with one page load. Returns how many were accepted. */
  async function recallVehicles(missionId, vehicleIds) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    let ok = 0;
    for (const id of vehicleIds) {
      if (doc.querySelector(`#vehicle_prisoner_select_${id}`)) continue;
      const link = [...doc.querySelectorAll(`a[href*="/vehicles/${id}/backalarm"]`)].find((a) => /retour\s*post/i.test(a.textContent) && !/next_mission=/.test(a.getAttribute('href')));
      if (link && (await followBackLink(link).catch(() => ({ ok: false }))).ok) ok += 1;
    }
    return ok;
  }

  /**
   * Presses "Retour post" for a vehicle via the mission page it drives to / stands at. Returns true when sent.
   * Refuses (false) when the vehicle has prisoners on board: those must be transported to a cell first.
   */
  async function recallVehicle(missionId, vehicleId) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    if (doc.querySelector(`#vehicle_prisoner_select_${vehicleId}`)) return false;
    const link = [...doc.querySelectorAll(`a[href*="/vehicles/${vehicleId}/backalarm"]`)].find(
      (a) => /retour\s*post/i.test(a.textContent) && !/next_mission=/.test(a.getAttribute('href')),
    );
    if (!link) return false;
    return (await followBackLink(link)).ok;
  }

  /* ------------------------------------------------------------------ */
  /* Autopilot: recall + alarm without any clicks                         */
  /* ------------------------------------------------------------------ */

  const SMART_COOLDOWN_MS = 10 * 60e3; // a vehicle the autopilot touched is left alone for a while (no ping-pong)
  const smartTouched = new Map(); // vehicleId / 't'+missionId -> timestamp
  let smartBusy = false;
  const smartAbandonSeen = new Map();
  const WINDOW_OPEN_GRACE = 3 * 60e3;
  const windowOpenSince = new Map(); // missionId -> when its window was first seen open
  let smartWhyText = '';
  let smartWhyLogged = '';
  let smartCrewlessLogged = '';
  let smartBlockedLogged = '';

  const smartRecent = (key) => Date.now() - (smartTouched.get(key) || 0) < SMART_COOLDOWN_MS;

  /**
   * Alarms a mission in the background with the assistant's own selection (vehicles, plus water/pump top-up).
   * Sends everything when every needed VEHICLE is free. When something is still missing it sends what IS free only
   * if no other open mission is waiting for those kinds (`contended`): an idle Commandowagen helps this mission
   * start, and nobody else needs it. With the setting "alleen alarmeren als alles vrij is" it never sends partially.
   * Returns 'sent', 'partial', 'incomplete' (nothing sent: something needed is not free), 'nothing' or 'error'.
   */
  async function alarmMissionInBackground(missionId, contended = new Set(), started = false) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    const form = doc.getElementById('mission-form');
    if (!form) return 'nothing';
    const typeId = getMissionTypeId(doc);
    const { needed } = await calculateNeeded(doc, typeId);
    // Fresh mission (nothing on the way yet): also send what the inzetgeheugen learned this type really asks for
    const hasVehicles = doc.querySelector('#mission_vehicle_driving tbody tr, #mission_vehicle_at_mission tbody tr');
    if (!hasVehicles) {
      const learned = estimateMinimum(typeId, await loadMissionTypes()).min;
      Object.entries(learned).forEach(([k, n]) => DISPATCH_CATEGORIES[k] && (needed[k] = Math.max(needed[k] || 0, n)));
    }
    // Only water or pump capacity missing ("We missen: 2000 L. water"): no vehicle kind is short, but TS/WT still have to go
    const resourceOnly = !Object.keys(needed).some((k) => needed[k] > 0) && !!doc.querySelector('[data-need_water]') && /L\.?\s*water|pomp/i.test(doc.querySelector('#missing_text')?.textContent || '');
    if (!resourceOnly && !Object.keys(needed).some((k) => needed[k] > 0)) return 'nothing';
    const allVehicles = await fetchJson('/api/vehicles');
    // Vehicles without any crew are listed as free but cannot drive: take them out of the choice
    // Also those the game refused for "no suitable personnel" (crew assigned, but nobody with the right education is free:
    // the trained people sit in another vehicle). The game's own crew count says "staffed", so only its refusal tells
    noSuitableCrew.forEach((until, id) => until < Date.now() && noSuitableCrew.delete(id));
    const unstaffed = new Set([...allVehicles.filter((v) => !isStaffed(v)).map((v) => String(v.id)), ...noSuitableCrew.keys()]);
    doc.querySelectorAll('tr.vehicle_select_table_tr').forEach((row) => unstaffed.has(String(row.querySelector('.vehicle_checkbox')?.value)) && row.remove());
    let { selected, short } = selectVehicles(doc, needed);
    // Kinds you own none of (e.g. a Voorlichter you never bought) can never be supplied: do not wait for them
    const ownedKinds = new Set(allVehicles.flatMap((v) => vehicleCategories(v)));
    Object.keys(short).forEach((k) => ownedKinds.has(k) || delete short[k]);
    let partial = Object.keys(short).length > 0;
    smartShortReason.set(missionId, Object.keys(short));
    if (partial) {
      if (setting('completeOnly') && !started) return 'incomplete'; // a mission that already has vehicles may be topped up: the rest follows when others come free
      // Not complete: send what is free, but keep back the kinds another open mission is waiting for
      doc.querySelectorAll('.vehicle_checkbox:checked').forEach((box) => box.click());
      const free = Object.fromEntries(Object.entries(needed).filter(([k]) => !contended.has(k)));
      ({ selected, short } = selectVehicles(doc, free));
      partial = true;
    }
    if (!Object.keys(selected).length && !resourceOnly) return partial ? 'incomplete' : 'nothing';
    await selectForResources(doc, typeId).catch(() => []); // adds water/pump vehicles when they are free; never blocks
    if (resourceOnly) {
      // Water only: send it when the missing litres are covered by a modest share of the free water vehicles; a 45.000 L
      // akkerbrand would otherwise drain every free TS and starve the missions that need vehicles
      const checked = [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')];
      const waterRows = [...doc.querySelectorAll('#vehicle_show_table_body_all .vehicle_checkbox')].filter((c) => parseInt(c.getAttribute('wasser_amount') || '0', 10) > 0).length;
      const litres = checked.reduce((n, c) => n + (parseInt(c.getAttribute('wasser_amount') || '0', 10) || 0), 0);
      const missingL = parseInt(((doc.querySelector('#missing_text')?.textContent || '').match(/([\d.]+)\s*L\.?\s*water/i)?.[1] || '0').replace(/\./g, ''), 10) || 0;
      // A mission that already has vehicles there may be topped up with part of the water: its crews stand waiting for it
      if (!checked.length || (litres < missingL && !started) || checked.length > Math.max(2, Math.ceil(waterRows / 3))) {
        checked.forEach((box) => box.click());
        return 'incomplete';
      }
    }
    const body = new FormData(form);
    body.set('commit', 'Alarmeren');
    const chosen = [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')].map((c) => String(c.value));
    const res = await fetch(form.getAttribute('action'), { method: 'POST', body, credentials: 'include' });
    // A 200 answer does not mean the game sent anything: check that at least one chosen vehicle really got this mission.
    // The game can take a few seconds to register it, so look again before calling it ignored
    if (res.ok && chosen.length) {
      let known = [];
      let went = [];
      for (const wait of [1500, 3500]) {
        await new Promise((r) => setTimeout(r, wait));
        const after = await fetchJson('/api/vehicles').catch(() => null);
        if (!after) break;
        known = after.filter((v) => chosen.includes(String(v.id)));
        went = known.filter((v) => String(v.target_id) === String(missionId) || String(v.queued_mission_id) === String(missionId));
        if (went.length || !known.length) break;
      }
      if (known.length && !went.length) {
        // What the game answered and where the vehicles are now: the answer to "why does it not leave?"
        const reply = await res.clone().text().catch(() => '');
        const replyDoc = new DOMParser().parseFromString(reply, 'text/html');
        const replyText = (replyDoc.body?.textContent || '').replace(/\s+/g, ' ');
        const flash = ([...replyDoc.querySelectorAll('.alert:not([hidden]), #flash, .flash')].map((e) => e.textContent).find((t) => /geen geschikt personeel|fout|niet/i.test(t)) || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        const state = known.slice(0, 3).map((v) => `${v.caption} fms ${v.fms_real}${v.target_id ? ` → ${v.target_id}` : ''}${v.queued_mission_id ? ` wachtrij ${v.queued_mission_id}` : ''}`).join(', ');
        const refused = [...replyText.matchAll(/×?\s*([A-Z]{2,4} [\d-]+ [A-Z-]+)\s+heeft geen geschikt personeel/g)].map((m) => m[1]);
        known.filter((v) => refused.includes(v.caption)).forEach((v) => {
          noSuitableCrew.set(String(v.id), Date.now() + NO_SUITABLE_CREW_PAUSE);
          noSuitableCaption.set(String(v.id), v.caption);
        });
        if (refused.length) logLine(`[Autopiloot] ${refused.join(', ')}: geen vrij personeel met de juiste opleiding (de opgeleiden zitten in een ander voertuig of er zijn er te weinig): ${Math.round(NO_SUITABLE_CREW_PAUSE / 60e3)} min overgeslagen, personeel opleiden of verplaatsen (${formatClock(Date.now())})`);
        logLine(`[Autopiloot] Alarm voor ${missionTitle(doc).slice(0, 30)} genegeerd door het spel: ${state} · antwoord ${res.status} ${new URL(res.url || '/', location.href).pathname}${flash ? ` · "${flash}"` : ''} (${formatClock(Date.now())})`);
        return 'error';
      }
    }
    if (res.ok) {
      // Keep learning from what the autopilot sent, as the mission window does for manual alarms
      rememberMissionSnapshot(missionId, { typeId, name: missionTitle(doc).slice(0, 80), used: selected, required: {} });
    }
    return res.ok ? (partial ? 'partial' : 'sent') : 'error';
  }

  const SMART_TOP_FIRST = 3; // per round: this many missions may use scarce kinds before the rest is held back
  const NO_SUITABLE_CREW_PAUSE = 15 * 60e3;
  const noSuitableCaption = new Map(); // vehicleId -> caption, shown in the Advies tab (kept after the pause ends)
  const noSuitableCrew = new Map(); // vehicleId -> until when it is skipped after the game refused it for lack of trained personnel
  /** Advies card: vehicles the game refused for missing education, each with the way to fix it. */
  function untrainedVehiclesNode() {
    const box = document.createElement('div');
    if (!noSuitableCaption.size) {
      box.textContent = 'Geen voertuigen gemeld waarvan de bemanning de juiste opleiding mist.';
      return box;
    }
    const intro = document.createElement('div');
    intro.textContent = 'Het spel weigert deze voertuigen: er is bemanning, maar niemand (vrij) heeft de juiste opleiding. De autopiloot slaat ze 15 min over. Oplossing: zet een opgeleide collega in dit voertuig, of laat 1–2 van de bemanning de cursus doen (zie 🎓 hieronder).';
    box.append(intro);
    noSuitableCaption.forEach((caption, id) => {
      const row = document.createElement('div');
      row.dataset.mksUntrained = id;
      row.append(`⚠️ ${caption}: `);
      const crew = document.createElement('a');
      crew.href = `/vehicles/${id}/zuweisung`;
      crew.target = '_blank';
      crew.textContent = 'Personeel toewijzen →';
      row.append(crew);
      box.append(row);
    });
    return box;
  }

  const smartRetryAt = new Map(); // missionId -> earliest next attempt
  const smartShortReason = new Map(); // missionId -> categories that were not free at the last attempt
  const smartSeenType = new Map(); // missionId -> mission type id last seen (to notice escalations)

  /**
   * Escalated missions ("Brand in tram (Klein)" became "(Middel)"): the game changes the type and the caption lists
   * both sizes. Detected by a type change since the last round, or by two size labels in the caption. Pure.
   */
  function isEscalated(mission, previousTypeId) {
    const sizes = (mission.caption.match(/\((klein|middel|groot|zeer groot)\)/gi) || []).length;
    return sizes >= 2 || (previousTypeId !== undefined && previousTypeId !== mission.typeId);
  }

  /**
   * Alarms open missions by itself, best-paying first, at most `maxTries` attempts per round. A mission that
   * cannot be completed yet waits 3 minutes before the next attempt, so the round reaches the others too.
   */
  /**
   * A mission that only asks for police and/or ambulance units (no fire at all) while fewer are free than it needs:
   * alarming it would just tie up the few crews there are. Mixed missions with fire are not skipped, the fire part is
   * worth sending. A mission that already has vehicles there (`onScene` > 0) is never skipped: its crews are waiting
   * for exactly this last unit, so it is the best use of a scarce one. `free` = { police_cars, ambulances }. Pure.
   */
  function isUnstaffedPoliceMission(mission, types, free, onScene = 0) {
    if (onScene > 0) return false;
    const needs = missionNeeds(mission, types);
    const kinds = Object.keys(needs);
    const freeOf = (k) => (typeof free === 'number' ? (k === 'police_cars' ? free : Infinity) : free?.[k] || 0);
    return kinds.length > 0 && kinds.every((k) => k === 'police_cars' || k === 'ambulances') && kinds.some((k) => needs[k] > freeOf(k));
  }

  async function autoAlarmRound(missions, credits, maxTries = 50, vehicles = [], types = {}) {
    await refreshEventTasks().catch(() => {}); // event tasks that are almost done make event missions worth more
    const scene = sceneCounts(vehicles);
    refreshRarity(missions, vehicles, types);
    refreshStarted(vehicles);
    if (!setting('autoAlarm')) return 0;
    const openIds = new Set(
      [...document.querySelectorAll('iframe.lightbox_iframe')].filter((f) => f.offsetParent !== null).map((f) => (f.src.match(/\/missions\/(\d+)/) || [])[1]),
    );
    // A window left open for a long time (forgotten) must not block the mission forever: only a window that has been
    // open for less than WINDOW_OPEN_GRACE counts as "you are looking at it"
    [...windowOpenSince.keys()].forEach((id) => !openIds.has(id) && windowOpenSince.delete(id));
    openIds.forEach((id) => !windowOpenSince.has(id) && windowOpenSince.set(id, Date.now()));
    [...openIds].forEach((id) => Date.now() - windowOpenSince.get(id) >= WINDOW_OPEN_GRACE && openIds.delete(id));
    // Escalated missions need MORE vehicles now: try them again right away and before the rest
    const escalated = new Set();
    missions.forEach((m) => {
      // An escalation without a type change (the game just adds vehicles to the missing list) shows as a higher total missing
      const missingTotal = Object.values(m.missing?.missing || {}).reduce((a, b) => a + b, 0);
      const grew = smartSeenMissing.has(m.id) && missingTotal > smartSeenMissing.get(m.id) && startedById.has(m.id);
      smartSeenMissing.set(m.id, missingTotal);
      if (isEscalated(m, smartSeenType.get(m.id)) || grew) {
        escalated.add(m.id);
        smartRetryAt.delete(m.id);
        escalatedUntil.set(m.id, Date.now() + 15 * 60e3);
        log(`⬆️ Opgeschaald: ${m.caption}${grew ? ' (er worden meer voertuigen gevraagd)' : ' (groter type)'}`);
      }
      smartSeenType.set(m.id, m.typeId);
    });
    const freeCrews = {};
    vehicles
      .filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v))
      .forEach((v) => ['police_cars', 'ambulances'].forEach((k) => vehicleCategories(v).includes(k) && (freeCrews[k] = (freeCrews[k] || 0) + 1)));
    let skippedPolice = 0;
    const hopelessNow = hopelessMissionIds(missions, vehicles, types);
    // Why a mission is NOT being alarmed, for the status bar (top missions by priority only)
    const why = [];
    const note = (m, reason) => why.push({ m, reason });
    const candidates = missions
      .filter((m) => {
        if (m.state === 'green') return false;
        if (openIds.has(m.id)) return note(m, 'melding staat open in een venster'), false;
        if (hopelessNow.has(m.id)) return note(m, 'niet te voltooien (voertuig zonder opgeleide bemanning, of meer nodig dan je hebt)'), false;
        if (Date.now() - (surplusReturnedAt.get(String(m.id)) || 0) < 10 * 60e3) return note(m, 'het spel zegt: compleet (overtollige voertuigen zijn net teruggestuurd)'), false;
        const wait = (smartRetryAt.get(m.id) || 0) - Date.now();
        if (wait > 0) return note(m, `wacht ${Math.ceil(wait / 60e3)} min op nieuwe poging (${(smartShortReason.get(m.id) || []).map((k) => DISPATCH_CATEGORIES[k]?.label || k).join('+') || 'eerder niets te sturen'})`), false;
        return true;
      })
      .filter((m) => {
        const skip = setting('skipUnstaffedPolice') && isUnstaffedPoliceMission(m, types, freeCrews, scene[m.id] || 0);
        if (skip) {
          skippedPolice += 1;
          note(m, `politie/ambu te weinig vrij (${freeCrews.police_cars || 0} POL, ${freeCrews.ambulances || 0} AMB)`);
        }
        return !skip;
      })
      .sort((a, b) => Number(escalated.has(b.id)) - Number(escalated.has(a.id)) || missionPriority(b, credits, scene) - missionPriority(a, credits, scene))
      .slice(0, maxTries);
    // A kind is only held back for other missions when it is SCARCE: more open missions want it than there are free
    // vehicles of it (plenty of TS free → never held back; the last free AL → kept for whoever needs it most)
    const freeNow = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v)).forEach((v) => vehicleCategories(v).forEach((k) => (freeNow[k] = (freeNow[k] || 0) + 1)));
    const demand = {};
    missions
      .filter((o) => o.state !== 'green')
      .forEach((o) => Object.entries(missionNeeds(o, types)).forEach(([k, n]) => (demand[k] = (demand[k] || 0) + n)));
    const scarce = new Set(Object.keys(demand).filter((k) => demand[k] > (freeNow[k] || 0)));
    let sent = 0;
    let tried = 0;
    let lastSent = '';
    const blocked = {};
    for (const m of candidates) {
      // A mission whose red bar is running is pushed: nothing is held back for other missions
      // The best few missions may take scarce kinds too: otherwise every kind is "scarce" in a busy game and nothing leaves
      // A mission that already has vehicles on the way is never held back: it gets what is free and completes later
      const startedHere = startedById.has(m.id);
      const contended = m.urgent > 0 || startedHere || (setting('topFirst') && sent < SMART_TOP_FIRST) ? new Set() : scarce;
      tried += 1;
      const result = await alarmMissionInBackground(m.id, contended, startedHere).catch((e) => (log('auto alarm', m.id, e), 'error'));
      smartRetryAt.set(m.id, Date.now() + (m.urgent > 0 && result !== 'sent' ? 0.5 : result === 'sent' ? 2 : result === 'partial' ? 1 : result === 'nothing' ? 10 : 3) * 60e3);
      if (result !== 'sent') note(m, result === 'partial' ? 'deels gealarmeerd' : result === 'error' ? 'fout bij alarmeren' : result === 'nothing' ? 'niets te sturen (geen alarmeerformulier of niets nodig)' : `niet compleet: mist ${(smartShortReason.get(m.id) || []).map((k) => DISPATCH_CATEGORIES[k]?.label || k).join(', ')}`);
      if (result === 'incomplete') (smartShortReason.get(m.id) || []).forEach((k) => (blocked[k] = (blocked[k] || 0) + 1));
      if (result === 'sent' || result === 'partial') {
        sent += 1;
        lastSent = `${m.caption.slice(0, 30)}${result === 'partial' ? ' (deels)' : ''}`;
      }
    }
    // Round summary for the status bar: what was tried, what went out, and what is missing most
    const top = Object.entries(blocked)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, n]) => `${DISPATCH_CATEGORIES[k]?.label || k}×${n}`);
    activityNote('Autopiloot', `${missions.filter((m) => m.state !== 'green').length} open · ${tried} geprobeerd · ${sent} gealarmeerd${lastSent ? ` (${lastSent})` : ''}${skippedPolice ? ` · ${skippedPolice} politie/ambu overgeslagen (te weinig vrij)` : ''}${top.length ? ` · tekort: ${top.join(', ')}` : ''} (${formatClock(Date.now())})`);
    const crewless = vehicles.filter((v) => FREE_FMS.has(v.fms_real) && !isStaffed(v));
    const crewlessText = crewless.length ? `${crewless.length} vrije voertuigen hebben geen personeel en kunnen niet rijden: ${crewless.slice(0, 6).map((v) => v.caption).join(', ')}${crewless.length > 6 ? '…' : ''}` : '';
    if (crewlessText && crewlessText !== smartCrewlessLogged) logLine(`[Autopiloot] ${crewlessText} (${formatClock(Date.now())})`);
    smartCrewlessLogged = crewlessText;
    // Per-mission reasons, most valuable first, so "why does X not go?" is answered in the status bar
    smartWhyText = why
      .sort((a, b) => missionPriority(b.m, credits, scene) - missionPriority(a.m, credits, scene))
      .slice(0, 8)
      .map(({ m, reason }) => `${m.caption.slice(0, 28)}: ${reason}`)
      .join(' | ');
    // Straight into the logbook (there is no activity task of this name, so activityNote would drop it); only when it changed
    if (smartWhyText && smartWhyText !== smartWhyLogged) logLine(`[Autopiloot] Overgeslagen: ${smartWhyText} (${why.length} meldingen, ${formatClock(Date.now())})`);
    smartWhyLogged = smartWhyText;
    return sent;
  }

  /** One autopilot round: recall vehicles from stuck missions, then alarm the mission that became complete. */
  async function runSmartDispatch() {
    // Also runs in a background tab (the browser only slows the timers down to about once a minute)
    if (smartBusy || !(setting('autoSmartDispatch') || setting('autoAlarm'))) return;
    smartBusy = true;
    try {
      // Events (open days, exercises) sit in their own list; they count as missions too
      const missionRows = applyUrgency(
        [...readMissionList('#mission_list'), ...readMissionList('#mission_list_sicherheitswache').map((m) => ({ ...m, isEvent: true }))],
        smartBarSeen,
      );
      // Cheap exit: nothing is waiting for vehicles, so there is nothing to untangle
      if (!missionRows.some((m) => m.state !== 'green')) return;
      const [vehicles, buildings, types, credits] = await Promise.all([fetchJson('/api/vehicles'), fetchJson('/api/buildings'), loadMissionTypes(), loadMissionCredits()]);
      await loadWaterTable(buildings).catch(() => ({}));
      refreshRarity(missionRows, vehicles, types);
      refreshStarted(vehicles);
      const recallInput = {
        missions: missionRows,
        vehicles,
        enabledBuildings: new Set(buildings.filter((b) => b.enabled !== false).map((b) => b.id)),
        types,
        credits,
        patientMissions: new Set(
          [...mainDocument().querySelectorAll('.missionSideBarEntry')]
            .filter((e) => (e.querySelector('[id^=mission_patients_]')?.textContent || '').trim())
            .map((e) => e.getAttribute('mission_id')),
        ),
      };
      // Layer 2 (surplus vehicles from missions that stay complete) goes after the stuck-mission recalls
      const surplusPlans = setting('autoSmartDispatch') ? planSurplusRedirects(recallInput) : [];
      if (surplusPlans.stats?.layer2) log(`Doorsturen: ${surplusPlans.stats.layer2} meldingen wachten, ${surplusPlans.stats.donors} overtollige voertuigen beschikbaar, ${surplusPlans.length} plannen`);
      const recallPlans = setting('autoSmartDispatch') ? planRecalls(recallInput) : [];
      const blockedText = (recallPlans.blocked || []).slice(0, 4).join(' | ');
      if (blockedText && blockedText !== smartBlockedLogged) logLine(`[Autopiloot] Niet leeggehaald: ${blockedText} (${formatClock(Date.now())})`);
      smartBlockedLogged = blockedText;
      const plans = (!setting('autoSmartDispatch') ? [] : [...recallPlans, ...surplusPlans])
        .filter((p) => !smartRecent(`t${p.target.id}`) && p.vehicles.every((v) => !smartRecent(v.id)))
        .slice(0, 3);
      for (const plan of plans) {
        smartTouched.set(`t${plan.target.id}`, Date.now());
        let sent = 0;
        for (const v of plan.vehicles) {
          smartTouched.set(v.id, Date.now());
          if (await recallVehicle(v.fromId, v.id).catch(() => false)) sent += 1;
        }
        if (sent !== plan.vehicles.length) continue; // refused (prisoners?) or failed: do not alarm half
        await new Promise((r) => setTimeout(r, 4000)); // the recalled vehicles need a moment to show as free
        const ok = ['sent', 'partial'].includes(await alarmMissionInBackground(plan.target.id).catch((e) => (log('smart alarm', e), 'error')));
        log(`Autopilot: ${plan.vehicles.map((x) => x.caption).join(', ')} van ${plan.vehicles[0].fromCaption} naar ${plan.target.caption}: ${ok ? 'gealarmeerd' : 'nog niet compleet'}`);
        showToast(`Autopilot: ${plan.target.caption} ${ok ? 'gealarmeerd' : 'klaargezet'}`);
        activityNote('Autopiloot', `${plan.target.caption} ${ok ? 'gealarmeerd' : 'klaargezet'} (${formatClock(Date.now())})`);
      }
      let recalledAny = false;
      // Missions that grew beyond what you own can never be completed: send their vehicles home so they are free again
      if (setting('autoAbandonImpossible')) {
        const patientIds = new Set(
          [...mainDocument().querySelectorAll('.missionSideBarEntry')]
            .filter((e) => (e.querySelector('[id^=mission_patients_]')?.textContent || '').trim())
            .map((e) => e.getAttribute('mission_id')),
        );
        const abandon = planAbandon({ missions: missionRows, vehicles, types, patientMissions: patientIds, seen: smartAbandonSeen }).slice(0, 1);
        for (const a of abandon) {
          const n = await recallVehicles(a.mission.id, a.vehicles.map((v) => v.id)).catch(() => 0);
          if (n) {
            recalledAny = true;
            showToast(`Autopilot: ${n} voertuigen terug naar post (${a.mission.caption.slice(0, 30)} is niet te voltooien)`);
            activityNote('Autopiloot', `${n} voertuigen terug naar post: ${a.mission.caption.slice(0, 30)} is niet te voltooien (${formatClock(Date.now())})`);
          }
        }
      }
      // After the recalls: alarm everything that can be completed, best-paying first
      // Vehicles that were just sent home are free again after a moment: re-read them, so they go straight to missions that CAN be completed
      let freshVehicles = vehicles;
      if (recalledAny) {
        await new Promise((r) => setTimeout(r, 4000));
        freshVehicles = await fetchJson('/api/vehicles', { fresh: true }).catch(() => vehicles);
      }
      await autoAlarmRound(missionRows, credits, 50, freshVehicles, types);
    } catch (e) {
      log('smart dispatch', e);
    } finally {
      smartBusy = false;
    }
  }

  function startSmartDispatch() {
    trackedInterval('Autopiloot', runSmartDispatch, 45e3, 10000, [30e3, 60e3]); // random 30-60 s, no fixed beat
  }
  /* ------------------------------------------------------------------ */
  /* Activity bar: what the background tasks are doing (outside the VRU menu) */
  /* ------------------------------------------------------------------ */

  const activityTasks = new Map(); // name -> { name, ms, running, startedAt, lastAt, lastMs, note, nextAt, error }
  let activityBar = null;

  const formatClock = (ts) => new Date(ts).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const formatSeconds = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

  /** Lets a running task leave a short result line for the bar ("Brand B gealarmeerd"). */
  function activityNote(name, text) {
    const task = activityTasks.get(name);
    if (task && task.note !== text) logLine(`[${name}] ${text}`);
    if (task) task.note = text;
  }

  /**
   * Runs `fn` now and then every `ms`, and records for the bar when it runs, how long it takes and when it runs next.
   * A run that is still busy is not started again. `range` = [minMs, maxMs]: the next run comes after a random delay in
   * that range, counted from the end of the previous run (so the rhythm is not a fixed beat).
   */
  function trackedInterval(name, fn, ms, firstDelay = 5000, range = null) {
    const task = { name, ms, running: false, startedAt: 0, lastAt: 0, lastMs: 0, note: '', nextAt: Date.now() + firstDelay, error: '' };
    activityTasks.set(name, task);
    const randomDelay = () => range[0] + Math.random() * (range[1] - range[0]);
    const run = async () => {
      if (!range) task.nextAt = Date.now() + ms;
      if (task.running) return;
      task.running = true;
      task.startedAt = Date.now();
      task.error = '';
      try {
        await fn();
      } catch (e) {
        task.error = e.message || String(e);
      } finally {
        task.running = false;
        task.lastAt = Date.now();
        task.lastMs = task.lastAt - task.startedAt;
        if (range) {
          const delay = randomDelay();
          task.nextAt = Date.now() + delay;
          setTimeout(run, delay);
        }
      }
    };
    setTimeout(run, firstDelay);
    if (!range) setInterval(run, ms);
  }

  function renderActivityBar() {
    if (!activityBar || document.hidden) return;
    const tasks = [...activityTasks.values()];
    const busy = tasks.filter((t) => t.running);
    const soonest = [...tasks].sort((a, b) => a.nextAt - b.nextAt)[0];
    const lastNote = [...tasks].filter((t) => t.note).sort((a, b) => b.lastAt - a.lastAt)[0];
    const head = busy.length
      ? `⏳ ${busy.map((t) => `${escapeHtml(t.name)} bezig (${Math.max(0, Math.round((Date.now() - t.startedAt) / 1000))}s)`).join(', ')}`
      : `✅ Script wacht${soonest ? ` · ${escapeHtml(soonest.name)} over ${Math.max(0, Math.round((soonest.nextAt - Date.now()) / 1000))}s` : ''}`;
    const tail = lastNote ? ` · ${escapeHtml(lastNote.note)}` : '';
    const detail = activityBar.dataset.open
      ? `<table style="margin-top:4px;border-collapse:collapse;width:100%">${tasks
          .map(
            (t) => `<tr><td style="padding:1px 8px 1px 0">${t.running ? '⏳' : t.error ? '⚠️' : '✓'} ${escapeHtml(t.name)}</td>
              <td style="padding:1px 8px 1px 0">${t.lastAt ? `${formatClock(t.lastAt)} · ${formatSeconds(t.lastMs)}` : 'nog niet gedraaid'}</td>
              <td style="padding:1px 8px 1px 0">volgende ${Math.max(0, Math.round((t.nextAt - Date.now()) / 1000))}s</td>
              <td>${escapeHtml(t.error || t.note || '')}</td></tr>`,
          )
          .join('')}</table>`
      : '';
    // Only touch the DOM when something changed (this runs every second)
    const html = `<div style="white-space:nowrap">${head}${tail}</div>${detail}`;
    if (activityBar.dataset.html !== html) {
      activityBar.dataset.html = html;
      activityBar.innerHTML = html;
    }
  }

  function initActivityBar() {
    if (!isMainPage || activityBar || !setting('activityBar')) return;
    injectDashboardStyles();
    activityBar = document.createElement('div');
    activityBar.className = 'mks-activity';
    activityBar.style.cssText =
      'position:fixed;left:84px;bottom:12px;z-index:9998;background:rgba(20,20,20,.85);color:#ddd;font:12px/1.3 sans-serif;padding:5px 10px;border-radius:6px;cursor:pointer;max-width:calc(100vw - 500px);box-shadow:0 1px 4px rgba(0,0,0,.4)';
    activityBar.title = 'Klik voor details van de achtergrondtaken';
    activityBar.addEventListener('click', () => {
      if (activityBar.dataset.open) delete activityBar.dataset.open;
      else activityBar.dataset.open = '1';
      activityBar.dataset.html = '';
      renderActivityBar();
    });
    document.body.append(activityBar);
    renderActivityBar();
    setInterval(renderActivityBar, 1000);
  }
  /* ------------------------------------------------------------------ */
  /* Fire vehicles that do not belong to a post's official VRU list      */
  /* (a DA-VL in De Bilt, a DB-VI in Oudewater): give them a fitting name */
  /* ------------------------------------------------------------------ */

  // Specialist kinds that get a call sign "09-<post><suffix>" like the VRU's own (09-0497 CO, 09-0289 VEB, 09-5129 AGS)
  const FIRE_SPECIALIST_TYPES = new Set([3, 19, 24, 31, 5, 11, 56, 10, 34, 153, 154, 155]);
  // WOA (Waterongevallenaanhanger): its game type id is not known up front, so it is recognised by its caption
  const isWoaCaption = (caption) => /\bWOA\b|Waterongevallenaanhanger/i.test(caption || '');
  // Suffix guesses for kinds nobody named yet: continues the VRU's trailer numbering (DB-RI 67, RIA 68 → DB-VI 69)
  const FIRE_SUFFIX_GUESS = { ...SPECIALIST_SUFFIX, 3: '01', 10: '62', 34: '69', 153: '67', 154: '68', 155: '69', woa: '70' };

  /** Most used call-sign suffix per vehicle type, learned from vehicles that already have a VRU name on their own post. Pure. */
  function learnSuffixes(buildings, vehicles) {
    const codeOf = Object.fromEntries(buildings.map((b) => [b.id, stationCodeFromName(b.caption)]));
    const counts = {};
    vehicles.forEach((v) => {
      const m = (v.caption || '').match(/09-(\d{2})(\d{2})\b/);
      if (!m || m[1] !== codeOf[v.building_id]) return;
      const byType = (counts[v.vehicle_type] ||= {});
      byType[m[2]] = (byType[m[2]] || 0) + 1;
    });
    return Object.fromEntries(
      Object.entries(counts).map(([type, bySuffix]) => [type, Object.entries(bySuffix).sort((a, b) => b[1] - a[1])[0][0]]),
    );
  }

  /**
   * Renames for unnamed specialist vehicles on fire posts. `to` = "BRW 09-0895 VL": post number + the suffix this kind
   * already uses elsewhere (else the VRU table / a guess); a taken number moves up by one. Pure.
   */
  function planFireRenames(buildings, vehicles) {
    const suffixes = { ...FIRE_SUFFIX_GUESS, ...learnSuffixes(buildings, vehicles) };
    const posts = Object.fromEntries(buildings.filter((b) => b.building_type === BUILDING.FIRE || b.building_type === BUILDING.FIRE_SMALL).map((b) => [b.id, stationCodeFromName(b.caption)]));
    const used = new Set(vehicles.map((v) => (v.caption || '').match(/09-(\d{4})\b/)?.[1]).filter(Boolean));
    const plan = [];
    vehicles
      .filter((v) => (FIRE_SPECIALIST_TYPES.has(v.vehicle_type) || isWoaCaption(v.caption)) && posts[v.building_id] && !/09-\d{4}/.test(v.caption || ''))
      .forEach((v) => {
        const code = posts[v.building_id];
        const woa = isWoaCaption(v.caption);
        let n = parseInt(woa ? suffixes.woa : suffixes[v.vehicle_type], 10);
        if (!Number.isFinite(n)) return;
        while (n <= 99 && used.has(`${code}${String(n).padStart(2, '0')}`)) n += 1;
        if (n > 99) return;
        const suffix = `${code}${String(n).padStart(2, '0')}`;
        used.add(suffix);
        const label = woa ? 'WOA' : labelOf(v.vehicle_type) || (v.caption || '').trim();
        plan.push({ id: v.id, from: v.caption, to: `${CONFIG.vru.prefix} 09-${suffix} ${label}`.trim() });
      });
    // Two vehicles with exactly the same call sign (a bought AL and HW both got "09-0952 AL"): the newer one moves up to the next free number
    const firstOf = new Map();
    [...vehicles].sort((a, b) => a.id - b.id).forEach((v) => {
      const m = (v.caption || '').match(/^(.*09-)(\d{2})(\d{2})\b(.*)$/);
      if (!m || !posts[v.building_id] || m[2] !== posts[v.building_id]) return;
      const key = `${m[2]}${m[3]}`;
      if (!firstOf.has(key)) return firstOf.set(key, v.id);
      let n = parseInt(m[3], 10) + 1;
      while (n <= 99 && used.has(`${m[2]}${String(n).padStart(2, '0')}`)) n += 1;
      if (n > 99) return;
      const suffix = `${m[2]}${String(n).padStart(2, '0')}`;
      used.add(suffix);
      firstOf.set(suffix, v.id);
      plan.push({ id: v.id, from: v.caption, to: `${m[1]}${suffix}${m[4]}` });
    });
    return plan;
  }

  async function runFireNaming() {
    if (!CONFIG.vru.enabled || !setting('autoFireNames')) return;
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles', { fresh: true })]);
    const plan = planFireRenames(buildings, vehicles);
    for (const r of plan) {
      if (await renameVehicle(r.id, r.to).catch(() => false)) {
        activityNote('Brandweer-namen', `${r.from.trim()} → ${r.to}`);
        showToast(`🏷️ Hernoemd: ${escapeHtml(r.from.trim())} → <b>${escapeHtml(r.to)}</b>`);
      }
    }
  }
  /* ------------------------------------------------------------------ */
  /* Update check: tell when a newer version of this script is published  */
  /* ------------------------------------------------------------------ */

  const UPDATE_URL = 'https://raw.githubusercontent.com/223Games/meldkamerspel-script/main/meldkamerspel.user.js';

  /** "7.10.2" vs "7.9.0": true when `a` is newer than `b` (pure). */
  function isNewerVersion(a, b) {
    const pa = String(a).split('.').map(Number);
    const pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i += 1) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
  }

  const currentVersion = () => (typeof GM_info !== 'undefined' && GM_info?.script?.version) || null;

  /** Reads the published @version (pure). */
  const versionFromSource = (text) => String(text).match(/@version\s+(\d+\.\d+\.\d+)/)?.[1] || null;

  async function checkForUpdate() {
    const mine = currentVersion();
    if (!mine) return null;
    const text = await new Promise((resolve, reject) =>
      GM_xmlhttpRequest({ method: 'GET', url: `${UPDATE_URL}?t=${Date.now()}`, timeout: 15000, onload: (r) => resolve(r.responseText || ''), onerror: reject, ontimeout: reject }),
    );
    const latest = versionFromSource(text.slice(0, 2000));
    if (latest && isNewerVersion(latest, mine) && storage.get('update_notified') !== latest) {
      storage.set('update_notified', latest);
      showToast(`⬆️ Nieuwe scriptversie ${latest} (jij hebt ${mine}). Tampermonkey → Dashboard → dit script → "Op updates controleren", of <a href="${UPDATE_URL}" target="_blank">installeer direct</a>.`);
    }
    return latest;
  }
  /* ------------------------------------------------------------------ */
  /* Growth plan: what is really asked often, what you own, what is short */
  /* One view for fire, police and ambulance — no split per unit          */
  /* ------------------------------------------------------------------ */

  /**
   * Per requirement category (HOvD, AGS, TS, POL, AWB…): in how many of your remembered missions the game asked for it,
   * what you own, how often you were short in 7 days and how many open missions miss it now. Pure.
   * `types` = mission memory per type ({ n, required: { cat: missionsThatAskedForIt }, requiredMax }).
   */
  function demandOverview(types, vehicles, shortStats, missions, labels = CATEGORY_LABELS) {
    const total = Object.values(types).reduce((n, t) => n + (t.n || 0), 0);
    return Object.keys(labels)
      .map((cat) => {
        const asked = Object.values(types).reduce((n, t) => n + (t.required?.[cat] || 0), 0);
        const peak = Object.values(types).reduce((m, t) => Math.max(m, t.requiredMax?.[cat] || 0), 0);
        const owned = vehicles.filter((v) => vehicleCategories(v).includes(cat)).length;
        const openNow = missions.filter((m) => m.state !== 'green' && (m.missing?.missing?.[cat] || 0) > 0).length;
        const short7 = shortStats[cat]?.missions || 0;
        const share = total ? asked / total : 0;
        const pressure = short7 + openNow * 2;
        const verdict = pressure >= 4 || (openNow > 0 && owned <= 2) ? 'red' : pressure > 0 ? 'yellow' : 'green';
        return { cat, label: labels[cat], asked, share, peak, owned, short7, openNow, verdict };
      })
      .filter((r) => r.asked || r.short7 || r.openNow)
      .sort((a, b) => b.share * (1 + b.short7 / 3 + b.openNow) - a.share * (1 + a.short7 / 3 + a.openNow));
  }

  /**
   * Extra plan weight per VRU label from how often the game asks for a category (cap 30) — added to the shortage weight,
   * so what is really needed often ranks higher in the plan. Pure.
   */
  function frequencyWeights(types, labels = CATEGORY_LABELS) {
    const total = Object.values(types).reduce((n, t) => n + (t.n || 0), 0);
    const out = {};
    if (total < 20) return out; // too little memory to say anything
    Object.keys(labels).forEach((cat) => {
      const asked = Object.values(types).reduce((n, t) => n + (t.required?.[cat] || 0), 0);
      const w = Math.min(30, (asked / total) * 60);
      if (w < 1) return;
      (SHORTAGE_LABELS[cat] || [labels[cat]]).forEach((label) => (out[label] = Math.max(out[label] || 0, w)));
    });
    return out;
  }

  const planWeights = () => {
    const out = { ...frequencyWeights(memoryTypesMerged()) };
    Object.entries(shortageWeights()).forEach(([label, w]) => (out[label] = (out[label] || 0) + w));
    return out;
  };

  async function renderDemandOverview() {
    const wrap = document.createElement('div');
    const [vehicles] = await Promise.all([fetchJson('/api/vehicles')]);
    const rows = demandOverview(memoryTypesMerged(), vehicles, shortageStats(), readMissionList('#mission_list'));
    if (!rows.length) {
      wrap.innerHTML = '<small class="text-muted">Nog te weinig meldingen onthouden om te zeggen wat vaak nodig is.</small>';
      return wrap;
    }
    const icon = { red: '🔴', yellow: '🟡', green: '🟢' };
    wrap.innerHTML =
      '<small class="text-muted">Op volgorde van hoe vaak het spel erom vraagt (jouw onthouden meldingen), gewogen met je tekorten van 7 dagen en wat nu openstaat.</small>' +
      rows
        .slice(0, 12)
        .map(
          (r) =>
            `<div><small>${icon[r.verdict]} <b>${escapeHtml(r.label)}</b> · gevraagd in ${(r.share * 100).toFixed(0)}% van de meldingen${r.peak > 1 ? ` (max ${r.peak}×)` : ''} · jij hebt er ${r.owned}${r.short7 ? ` · ${r.short7}× tekort (7 d)` : ''}${r.openNow ? ` · nu ${r.openNow} open melding${r.openNow > 1 ? 'en' : ''} zonder` : ''}</small></div>`,
        )
        .join('');
    return wrap;
  }
  /* ------------------------------------------------------------------ */
  /* Snapshot: a compact text of the situation (to paste into the chat)   */
  /* ------------------------------------------------------------------ */

  /** Counts per key, as { key: n } (pure). */
  const countBy = (items, keyOf) => items.reduce((o, x) => ((o[keyOf(x)] = (o[keyOf(x)] || 0) + 1), o), {});

  /** Everything needed to judge the plan without opening the game: balance, fleet, demand, training, open shortages, plan text. */
  async function buildSnapshot({ balance, buildings, vehicles }, planNode) {
    const label = (v) => labelOf(v.vehicle_type) || String(v.vehicle_type);
    const missions = readMissionList('#mission_list');
    const demand = demandOverview(memoryTypesMerged(), vehicles, shortageStats(), missions).map((r) => ({
      cat: r.label, askedPct: Math.round(r.share * 100), peak: r.peak, owned: r.owned, short7d: r.short7, openNow: r.openNow,
    }));
    const queue = await loadTrainingQueue()
      .then((q) => q.queue.map((x) => ({ course: x.education, for: x.vehicle, post: x.station?.caption, people: x.people, owned: !!x.owned, running: !!x.running })))
      .catch(() => null);
    const planRows = [...planNode.querySelectorAll('[data-mks-step]')].slice(0, 40).map((r) => r.textContent.replace(/\s+/g, ' ').trim().slice(0, 260));
    return JSON.stringify(
      {
        v: typeof currentVersion === 'function' ? currentVersion() : null,
        at: new Date().toISOString(),
        balance,
        buildingsByType: countBy(buildings, (b) => b.building_type),
        vehiclesByLabel: countBy(vehicles, label),
        vehiclesByStatus: countBy(vehicles, (v) => v.fms_real),
        withoutCrew: vehicles.filter((v) => v.assigned_personnel_count == null && [1, 2, 6].includes(v.fms_real)).length,
        openMissions: missions.length,
        openMissingByKind: missions.reduce((o, m) => (Object.entries(m.missing?.missing || {}).forEach(([k, n]) => (o[shortageLabel(k)] = (o[shortageLabel(k)] || 0) + n)), o), {}),
        demand,
        training: queue,
        plan: planRows,
      },
      null,
      1,
    );
  }

  /** "📋 Logboek kopiëren": the last 300 log lines (autopilot, returns, crew, errors) as text to paste in the chat. */
  function logButton() {
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'btn btn-xs btn-default';
    a.style.cssText = 'margin:0 6px 8px 0';
    a.textContent = '📜 Logboek kopiëren';
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      const text = logBuffer.join('\n') || '(nog niets gelogd)';
      await navigator.clipboard?.writeText(text).catch(() => {});
      const box = document.createElement('textarea');
      box.readOnly = true;
      box.value = text;
      box.style.cssText = 'display:block;width:100%;height:140px;font-size:11px';
      a.parentNode.querySelector('textarea.mks-log')?.remove();
      box.className = 'mks-log';
      a.parentNode.append(box);
      box.select();
      a.textContent = `📜 ${logBuffer.length} regels gekopieerd: plak ze in de chat`;
    });
    const wrap = document.createElement('div');
    wrap.append(a);
    return wrap;
  }

  function snapshotButton(c, planNode) {
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'btn btn-xs btn-default';
    a.style.cssText = 'margin:0 6px 8px 0';
    a.textContent = '📋 Momentopname kopiëren';
    const box = document.createElement('textarea');
    box.readOnly = true;
    box.style.cssText = 'display:none;width:100%;height:120px;font-size:11px';
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      a.textContent = 'Bezig…';
      try {
        box.value = await buildSnapshot(c, planNode);
        box.style.display = 'block';
        box.select();
        await navigator.clipboard?.writeText(box.value).catch(() => {});
        a.textContent = '📋 Gekopieerd (staat ook hieronder): plak hem in de chat';
      } catch (err) {
        a.textContent = `Mislukt: ${err.message}`;
      }
    });
    const wrap = document.createElement('div');
    wrap.append(a, box);
    return wrap;
  }
  /* ------------------------------------------------------------------ */
  /* Event tasks (Kerstmis, Kerstcollectie, Dagelijkse): progress + bonus */
  /* ------------------------------------------------------------------ */

  const EVENT_TASK_MAX_BONUS = 6000;
  let eventTasks = []; // last read tasks that still have something to do
  let eventTasksAt = 0;
  let eventTaskBonus = 0; // extra autopilot value for event missions while a task is almost done

  /** Event tasks ("Maak N "X" evenementopdrachten af") from the /tasks/index page that are not complete yet. Pure. */
  function parseEventTasks(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const num = (s) => Number(String(s).replace(/\./g, '')) || 0;
    return [...doc.querySelectorAll('.task_panel.hidden-xs')]
      .map((p) => {
        const title = (p.querySelector('.panel-heading')?.textContent || '').replace(/\s+/g, ' ').trim();
        const body = (p.querySelector('.task_body')?.textContent || '').replace(/\s+/g, ' ');
        const progress = (p.querySelector('.progress')?.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
        const category = (title.match(/"([^"]+)"\s+evenementopdrachten/i) || [])[1];
        if (!category || !progress) return null;
        return {
          title,
          category,
          done: Number(progress[1]),
          total: Number(progress[2]),
          credits: num((body.match(/([\d.]+)\s*Credits/i) || [])[1]),
          coins: num((body.match(/(\d+)\s*coins?/i) || [])[1]),
        };
      })
      .filter((t) => t && t.done < t.total);
  }

  /** Extra value for event missions: the best reward per mission still needed (credits / remaining / 50, max 6000). Pure. */
  function eventTaskBonusFor(tasks) {
    return Math.round(Math.min(EVENT_TASK_MAX_BONUS, Math.max(0, ...tasks.map((t) => t.credits / Math.max(1, t.total - t.done) / 50))));
  }

  async function refreshEventTasks(force = false) {
    if (!force && Date.now() - eventTasksAt < 10 * 60e3) return eventTasks;
    const html = await fetch('/tasks/index', { credentials: 'include' }).then((r) => r.text());
    eventTasks = parseEventTasks(html);
    eventTaskBonus = eventTaskBonusFor(eventTasks);
    eventTasksAt = Date.now();
    return eventTasks;
  }

  /** Advies card: the event tasks that can still be completed, with what is left and how many event missions are open. */
  async function eventTasksNode() {
    const box = document.createElement('div');
    const tasks = await refreshEventTasks(true).catch(() => null);
    if (!tasks) {
      box.textContent = 'Taken konden niet worden gelezen.';
      return box;
    }
    if (!tasks.length) {
      box.textContent = 'Geen openstaande evenementtaken.';
      return box;
    }
    const open = readMissionList('#mission_list').filter((m) => m.isEvent && m.state !== 'green').length;
    const intro = document.createElement('div');
    intro.innerHTML = `<small class="text-muted">Open evenementmeldingen nu: <b>${open}</b> · de autopiloot geeft evenementmeldingen +${formatCredits(eventTaskBonus)} extra waarde zolang een taak bijna klaar is</small>`;
    box.append(intro);
    [...tasks]
      .sort((a, b) => b.credits / (b.total - b.done) - a.credits / (a.total - a.done))
      .forEach((t) => {
        const left = t.total - t.done;
        const row = document.createElement('div');
        row.dataset.mksTask = t.category;
        row.innerHTML = `${left <= 2 ? '🔥' : '🎁'} <b>${escapeHtml(t.category)}</b> ${t.done}/${t.total} · nog <b>${left}</b> · ${formatCredits(t.credits)} cr${t.coins ? ` + ${t.coins} coin${t.coins > 1 ? 's' : ''}` : ''}`;
        box.append(row);
      });
    return box;
  }
  boot();
})();
