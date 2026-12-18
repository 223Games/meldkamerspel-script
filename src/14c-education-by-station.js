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
