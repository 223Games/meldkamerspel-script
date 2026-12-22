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

