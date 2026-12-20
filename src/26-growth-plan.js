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
