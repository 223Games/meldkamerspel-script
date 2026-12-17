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

  function renderTrainingNeeds(buildings, vehicles) {
    const wrap = document.createElement('div');
    const rows = trainingNeeds(buildings, vehicles, policeEducation);
    const name = { police: 'Politieacademie', ambulance: 'UMC Academie' };
    if (!policeEducation) {
      wrap.innerHTML = '<small class="text-muted">Personeelslijsten worden nog geladen…</small>';
      return wrap;
    }
    if (!rows.length) {
      wrap.innerHTML = '<small>✅ Voor al je politie-/ambulance-specials is genoeg opgeleid personeel (of in opleiding).</small>';
      return wrap;
    }
    rows.forEach((r) => {
      const div = document.createElement('div');
      div.style.marginBottom = '6px';
      div.dataset.mksTrain = '1';
      const where = r.academy ? buildings.find((b) => b.building_type === (r.academy === 'police' ? BUILDING.POLICE_ACADEMY : BUILDING.MEDICAL_FACULTY)) : null;
      const line = r.academy ? academyLine(r.academy, academyStates?.[r.academy]) : '';
      const gap = r.missing == null ? 'onbekend' : `<b>${r.missing}× opleiden</b>`;
      div.innerHTML = `<b>${escapeHtml(r.building.caption)}</b>: ${escapeHtml(r.item.education)} <span class="text-muted">(${r.cars}× ${escapeHtml(r.item.label)}, ${r.need} nodig · ${r.trained ?? '?'} opgeleid · ${r.training ?? '?'} in opleiding)</span> → ${gap}<br><small class="text-muted">${
        r.academy ? `${name[r.academy]}${where ? '' : ': nog niet gebouwd'}${line ? ` · ${escapeHtml(line)}` : ''}` : 'brandweercursus: geen academie gevonden die dit voor dit bureau aanbiedt'
      }</small>`;
      if (where) div.append(linkButton('Academie', open(`/buildings/${where.id}`)));
      wrap.append(div);
    });
    return wrap;
  }
