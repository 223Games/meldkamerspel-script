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

  // OvD-P beyond the 2 the head office gives (base place + "2e OvD-P" extension): only worth it while open missions wait for one.
  // The extra ones need a general parking place, so a head-office level each (level + 1 places, the extension has its own).
  let unitShortage = { ovdp: 0 };
  function setUnitShortage(missions) {
    unitShortage = { ovdp: missions.filter((m) => m.state !== 'green' && (m.missing?.missing?.ovdp || 0) > 0).length };
    return unitShortage;
  }
  const OVDP_EXTRA_MIN_WAITING = 3; // open missions that must wait for an OvD-P before a 3rd one is advised; +2 for a 4th
  function extraOvdpItems() {
    const base = { crew: 1, cat: 'police', hq: true, ownSlot: true, levelSlots: true, trainFirst: true, re: /\bOVD-?P\b/i, price: 10000, education: 'Officier van Dienst - Politie', demand: 1966 };
    return [
      unitShortage.ovdp >= OVDP_EXTRA_MIN_WAITING ? { ...base, id: 'ovdp3', label: 'OvD-P (3e)', minOwned: 3, afterOwned: 2 } : null,
      unitShortage.ovdp >= OVDP_EXTRA_MIN_WAITING + 2 ? { ...base, id: 'ovdp4', label: 'OvD-P (4e)', minOwned: 4, afterOwned: 3 } : null,
    ].filter(Boolean);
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
    [...POLICE_AMBULANCE_SPECIALS, ...extraOvdpItems()].forEach((item) => {
      const posts = item.hq ? groups.hq : groups[item.cat];
      const row = { item, cat: item.cat, status: 'todo', reason: '', ext: item.ext ? 'missing' : null, waitDays: 0, academy: academyOf(item) };
      rows.push(row);
      if (!posts.length) {
        row.status = 'nopost';
        row.reason = item.hq ? 'nog geen hoofdbureau' : item.cat === 'police' ? 'nog geen politiebureau' : 'nog geen ambulancepost';
        return;
      }
      const ownedCount = vehicles.filter((v) => item.re.test(v.caption || '') && posts.some((b) => b.id === v.building_id)).length;
      if (item.afterOwned && ownedCount < item.afterOwned) {
        rows.pop(); // the earlier OvD-P comes first
        return;
      }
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
      // Extra OvD-P: general places = level + 1 (the "2e OvD-P" extension brings its own), so count what this one needs
      const generalNeeded = item.levelSlots ? item.minOwned - (hasExt(best, 0) ? 1 : 0) : 0;
      const needsLevel = item.levelSlots ? generalNeeded > (best.level || 0) + 1 + (extra[best.id] || 0) : !item.ownSlot && slotsFree(best) === 0;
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
      if (eduState === 'none' && !crewShort && (item.trainFirst || (!extNeeded && !needsLevel))) educationStep(best, item); // OvD-P: train while the level is bought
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
