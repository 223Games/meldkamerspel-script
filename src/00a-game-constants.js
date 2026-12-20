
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
