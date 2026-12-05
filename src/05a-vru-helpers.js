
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
  const fetchJson = (url, { fresh = false } = {}) => {
    const hit = jsonCache.get(url);
    if (!fresh && hit && Date.now() - hit.ts < 3000) return hit.promise;
    const promise = fetch(url, { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json())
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
    new DOMParser().parseFromString(await fetch(url, { credentials: 'include' }).then((r) => r.text()), 'text/html');
