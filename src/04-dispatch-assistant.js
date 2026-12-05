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
