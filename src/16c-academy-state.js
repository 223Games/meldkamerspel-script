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
