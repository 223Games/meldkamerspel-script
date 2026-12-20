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
