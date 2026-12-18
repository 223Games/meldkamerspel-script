  /* ------------------------------------------------------------------ */
  /* VRU panel (main page): tasks, hiring, expansion, advice, progress   */
  /* ------------------------------------------------------------------ */

  // Approximate credit prices per vehicle type (measured in the shop, Oct 2026)
  const VEHICLE_PRICES = {
    0: 5000, 1: 5000, 6: 5000, 7: 5000, 8: 5000, 9: 5000, 12: 5000, 14: 5000, 15: 5000, 17: 5000,
    2: 10000, 18: 10000, 3: 10000, 33: 10000, 4: 12180, 5: 11680, 10: 17300, 34: 17000,
  };
  const DEFAULT_VEHICLE_PRICE = 15000; // types not measured (SB, CO, …)
  /**
   * Price of the NEXT fire station, given how many you already have (blog.meldkamerspel.com/kostenoverzicht/brandweerkosten):
   * from 23 stations on: 100.000 + 200.000 × log2(stations − 22); before that a flat 100.000.
   * A small station ("Kazerne (klein)") costs half.
   */
  const stationBuildPrice = (existingStations, small = CONFIG.vru.defaultBuildingType === 17) => {
    const normal = existingStations < 23 ? 100000 : 100000 + 200000 * Math.log2(existingStations - 22);
    return Math.round(small ? normal / 2 : normal);
  };
  const countFireStations = (buildings) => buildings.filter((b) => b.building_type === BUILDING.FIRE).length;

  // How often a vehicle kind is needed in your fire missions (share of mission types)
  const NEED_WEIGHT = { AL: 34, OvD: 17, HV: 12, WT: 7, TS: 3, NB: 3, TST: 3, WO: 2, SB: 1, AB: 1, SW: 1 };

  // Hand-picked build order: fills the biggest gaps around your current coverage first
  const BUILD_PRIORITY = [
    '66', '51', '48', '27', '18', '55', '39', '44', '20', '62', '13', '50', '36', '64',
    '35', '65', '10', '09', '17', '43', '47', '49', '45', '46', '28', '25', '29', '59',
  ];

  const formatCredits = (n) => `${Math.round(n).toLocaleString('nl-NL')}`;
  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /** Counts owned vehicles per label (TS, AL, OvD, …). */
  function countLabels(vehicles) {
    const counts = {};
    vehicles.forEach((v) => {
      const label = labelOf(v.vehicle_type);
      if (label) counts[label] = (counts[label] || 0) + 1;
    });
    return counts;
  }

  /** Ranks stations that are not built yet. */
  function rankUnbuiltStations(buildings, vehicles) {
    const built = new Set(buildings.map((b) => stationCodeFromName(b.caption)).filter(Boolean));
    const owned = countLabels(vehicles);
    const nextStationPrice = stationBuildPrice(countFireStations(buildings));
    const all = Object.keys(VRU_STATIONS).map((c) => String(c).padStart(2, '0'));

    return all
      .filter((c) => !built.has(c))
      .map((code) => {
        const vehiclesRef = VRU_STATIONS[code][1];
        // Specialists = everything except the first fire engine (that one comes free with the station)
        const specialists = vehiclesRef.filter(([, t]) => labelOf(t) !== 'TS');
        const score = specialists.reduce((s, [, t]) => s + (NEED_WEIGHT[labelOf(t)] || 1) / (1 + (owned[labelOf(t)] || 0)), 0);
        const priority = BUILD_PRIORITY.indexOf(code);
        const firstSpecialist = specialists[0];
        const firstExt = firstSpecialist ? missingExtensions({ extensions: [] }, [firstSpecialist[1]]) : [];
        const cost =
          nextStationPrice +
          (firstSpecialist ? levelStepPrice(0) + (VEHICLE_PRICES[firstSpecialist[1]] || DEFAULT_VEHICLE_PRICE) : 0) +
          firstExt.reduce((s, e) => s + e.price, 0);
        return { code, name: VRU_STATIONS[code][0], specialists, score, priority, cost };
      })
      .sort((a, b) => {
        // Hand-picked order first, then by how much the station adds
        const pa = a.priority === -1 ? 999 : a.priority;
        const pb = b.priority === -1 ? 999 : b.priority;
        return pa - pb || b.score - a.score;
      });
  }

  /** Station extensions (WO 400.000, nature-fire specials 100.000) a post still has to buy before these vehicle types can be bought there. */
  function missingExtensions(station, typeIds) {
    const found = new Map();
    typeIds.forEach((typeId) => {
      const label = labelOf(typeId);
      const ext = stationExtensionNeeded({ name: label, label, typeId }, station);
      if (ext) found.set(ext.typeId, ext);
    });
    return [...found.values()];
  }

  /** What a built station still misses compared to the VRU reference. */
  function stationStatus(building, vehicles) {
    const code = stationCodeFromName(building.caption);
    const ref = code && VRU_STATIONS[code] ? VRU_STATIONS[code][1] : [];
    const own = vehicles.filter((v) => v.building_id === building.id);
    const ownNumbers = new Set(own.map((v) => (v.caption || '').match(/09-(\d{4})/)?.[1]).filter(Boolean));
    const missing = ref.filter(([suffix]) => !ownNumbers.has(suffix));
    const slots = building.level + 1;
    const free = Math.max(0, slots - own.length);
    const levelsNeeded = Math.max(0, own.length + missing.length - slots);
    let levelCost = 0;
    for (let l = building.level; l < building.level + levelsNeeded; l++) levelCost += levelStepPrice(l);
    const vehicleCost = missing.reduce((s, [, t]) => s + (VEHICLE_PRICES[t] || DEFAULT_VEHICLE_PRICE), 0);
    const exts = missingExtensions(building, missing.map(([, t]) => t));
    const extCost = exts.reduce((s, e) => s + e.price, 0);
    return { code, ref, own, missing, slots, free, levelsNeeded, exts, cost: levelCost + vehicleCost + extCost };
  }

  async function loadTasks() {
    const doc = await fetchDoc('/tasks/index');
    const num = (s) => parseInt(String(s).replace(/\./g, ''), 10) || 0;
    const seen = new Set();
    // "Alle taken" does not hold the event tabs (Sinterklaas…): read every tab and drop repeats
    return [...doc.querySelectorAll('#all .task_panel.hidden-xs, #event .task_panel.hidden-xs, #autumn .task_panel.hidden-xs')]
      .map((p) => {
        const endsAt = Number(p.querySelector('script')?.textContent.match(/registerTaskTimer\("[^"]*",\s*"[^"]*",\s*(\d+)/)?.[1]) || null;
        p.querySelectorAll('script').forEach((s) => s.remove());
        const heading = p.querySelector('.panel-heading');
        const category = heading?.querySelector('b')?.textContent.replace(/[[\]]/g, '').trim() || '';
        const title = (heading?.textContent || '')
          .replace(/\[[^\]]*\]/, '')
          .replace(/Meer taken volgen/, '')
          .replace(/\s+/g, ' ')
          .trim();
        const body = (p.querySelector('.task_body')?.textContent || '').replace(/\s+/g, ' ');
        const progress = body.match(/([\d.]+)\s*\/\s*([\d.]+)/);
        const reward = (body.match(/[\d.]+ Credits|\d+ coins?/gi) || []).join(' + ');
        const form = p.querySelector('form[action*="claim_reward"]');
        const claimable = !!form?.querySelector('input[type=submit]:not([disabled])');
        return {
          category,
          title,
          endsAt,
          done: progress ? num(progress[1]) : 0,
          total: progress ? num(progress[2]) : 1,
          reward,
          claimable,
          form,
        };
      })
      .filter((t) => {
        const key = `${t.title}|${t.total}|${t.endsAt}`;
        return seen.has(key) ? false : (seen.add(key), true);
      });
  }

  async function claimTask(form) {
    const res = await fetch(form.getAttribute('action'), { method: 'POST', body: new FormData(form), credentials: 'include' });
    log('Claimed task', res.status);
    return res.ok;
  }

  function initPanel() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-danger btn-sm mks-launcher';
    button.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;box-shadow:0 2px 6px rgba(0,0,0,.3);';
    button.innerHTML = '🚒 VRU <span class="badge" style="display:none"></span>';
    const badge = button.querySelector('.badge');

    injectDashboardStyles();
    const panel = document.createElement('div');
    panel.className = 'panel panel-default mks-dash';
    panel.innerHTML = `
      <div class="panel-heading mks-head">
        <b>🚒 Meldkamer-dashboard</b>
        <span class="mks-balance text-muted"></span>
        <span>
          <a href="#" class="mks-refresh" title="Vernieuwen">↻</a>
          <a href="#" class="mks-close" title="Sluiten" style="margin-left:10px">✕</a>
        </span>
      </div>
      <div class="mks-main"><div class="mks-nav"></div><div class="mks-content"><em>Laden…</em></div></div>`;
    const nav = panel.querySelector('.mks-nav');
    const content = panel.querySelector('.mks-content');
    const personnelLoader = personnelSections(() => refresh()); // former 👷 panel, now part of this one

    panel.style.display = 'none';
    document.body.append(panel, button);

    const open = () => panel.style.display !== 'none';
    const setOpen = (on) => {
      panel.style.display = on ? 'flex' : 'none';
      if (on) showTab(activeTab);
    };
    button.addEventListener('click', () => setOpen(!open()));
    panel.querySelector('.mks-close').addEventListener('click', (e) => {
      e.preventDefault();
      setOpen(false);
    });
    panel.querySelector('.mks-refresh').addEventListener('click', (e) => {
      e.preventDefault();
      refresh();
    });

    // Badge: claimable tasks + stations without recruitment
    async function updateBadge() {
      try {
        const [tasks, buildings] = await Promise.all([loadTasks(), fetchJson('/api/buildings')]);
        const claimable = tasks.filter((t) => t.claimable).length;
        const notHiring = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && !b.hiring_phase).length;
        const total = claimable + notHiring;
        badge.textContent = total;
        badge.style.display = total ? 'inline-block' : 'none';
        button.title = `${claimable} taak/taken te claimen, ${notHiring} post(en) zonder werving`;
      } catch (e) {
        console.error('[MKS→HA] Badge update failed', e);
      }
    }
    updateBadge();
    setInterval(updateBadge, 5 * 60e3);

    /* ---- Tabs: one tab per theme, built lazily, badges summed from their cards ---- */
    const TABS = [
      { id: 'home', icon: '🏠', title: 'Overzicht', build: buildHome },
      { id: 'advice', icon: '🧭', title: 'Advies', build: buildAdvice },
      { id: 'staff', icon: '👥', title: 'Personeel', build: buildStaff },
      { id: 'missions', icon: '🚨', title: 'Meldingen', build: buildMissions },
      { id: 'progress', icon: '🗺️', title: 'Voortgang', build: buildProgress },
      { id: 'settings', icon: '⚙️', title: 'Instellingen', build: buildSettings },
    ];
    let activeTab = GM_getValue('dash_tab', 'home');
    if (!TABS.some((x) => x.id === activeTab)) activeTab = 'home';
    let ctx = null; // shared data of this refresh
    let loading = null;
    const built = new Map(); // tab id -> Promise<Element>
    const counts = {}; // tab id -> { card title -> {act,opt} }

    TABS.forEach((tab) => {
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'mks-tab';
      a.dataset.tab = tab.id;
      a.innerHTML = `<span>${tab.icon} ${tab.title}</span><span class="mks-badge act" style="display:none"></span>`;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        showTab(tab.id);
      });
      nav.append(a);
    });

    function refreshNav() {
      TABS.forEach((tab) => {
        const a = nav.querySelector(`[data-tab="${tab.id}"]`);
        a.classList.toggle('active', tab.id === activeTab);
        const sum = Object.values(counts[tab.id] || {}).reduce((n, c) => n + (c.act || 0), 0);
        const b = a.querySelector('.mks-badge');
        b.textContent = sum;
        b.style.display = sum ? 'inline-block' : 'none';
      });
      panel.querySelectorAll('[data-mks-live]').forEach((node) => {
        const [tabId, field] = node.dataset.mksLive.split(':');
        const sum = Object.values(counts[tabId] || {}).reduce((n, c) => n + (c[field] || 0), 0);
        node.textContent = `${node.dataset.mksIcon || ''} ${sum}`;
      });
    }

    async function loadContext() {
      if (ctx) return ctx;
      loading ||= (async () => {
        const [buildings, vehicles, credits, tasks] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles'), fetchJson('/api/credits'), loadTasks()]);
        // Level price is read from the game: it can rise with the number of buildings you own. Any building from level 2 shows the flat price
        const probe = buildings.find((b) => (b.level || 0) >= 2 && b.building_type !== BUILDING.DISPATCH);
        if (probe) liveLevelPrice = parseNextLevelPrice(await fetch(`/buildings/${probe.id}/expand`, { credentials: 'include' }).then((r) => r.text()).catch(() => '')) || liveLevelPrice;
        await loadAcademies(buildings).catch(() => null); // free classrooms, running courses, learned course lists
        await loadPoliceEducation(buildings, vehicles).catch(() => null); // who is trained / in training at police and ambulance buildings
        const fireStations = buildings.filter((b) => b.building_type === BUILDING.FIRE).sort((a, b) => a.caption.trim().localeCompare(b.caption.trim()));
        ctx = { buildings, vehicles, tasks, fireStations, balance: credits.credits_user_current };
        panel.querySelector('.mks-balance').textContent = `Saldo ${formatCredits(ctx.balance)}`;
        return ctx;
      })().finally(() => {
        loading = null;
      });
      return loading;
    }

    function tabContent(id) {
      if (!built.has(id)) {
        counts[id] = {};
        const tab = TABS.find((x) => x.id === id);
        built.set(
          id,
          loadContext()
            .then((c) => tab.build(c))
            .catch((e) => {
              console.error('[MKS→HA] Tab failed', id, e);
              built.delete(id);
              return el(`<div class="alert alert-danger">Laden mislukt: ${escapeHtml(e.message)}</div>`);
            }),
        );
      }
      return built.get(id);
    }

    async function showTab(id) {
      activeTab = id;
      GM_setValue('dash_tab', id);
      refreshNav();
      content.replaceChildren(el('<em>Laden…</em>'));
      const node = await tabContent(id);
      if (activeTab !== id) return;
      content.replaceChildren(node);
      refreshNav();
      // Build the other tabs in the background so their badges show up
      TABS.filter((x) => x.id !== id).forEach((x) => tabContent(x.id));
    }

    function refresh() {
      ctx = null;
      built.clear();
      invalidatePersonnel();
      return showTab(activeTab);
    }
    const render = refresh; // used by the action buttons below

    /** Card with a title; `count(content)` -> { act, opt } feeds the tab badge. */
    function card(tabId, title, body, count, { open: isOpen = true } = {}) {
      return section(title, body, count, { open: isOpen, tab: tabId });
    }

    /* ---- 🏠 Overzicht ---- */
    async function buildHome(c) {
      const { buildings, vehicles, tasks, balance } = c;
      const wrap = el('');
      const claimable = tasks.filter((t) => t.claimable).length;
      const shortRows = staffingStatus(buildings, vehicles).filter((r) => r.short);
      const notHiring = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && !b.hiring_phase).length;
      const stuck = stuckGuide(buildings, vehicles, readWaiting()).filter((st) => !st.ok).length;
      const tiles = el('');
      tiles.className = 'mks-tiles';
      const live = (icon, tabId, field, label, tone, go) => {
        const t = kpiTile(icon, '…', label, tone, () => showTab(go));
        const v = t.querySelector('.v');
        v.dataset.mksLive = `${tabId}:${field}`;
        v.dataset.mksIcon = icon;
        return t;
      };
      tiles.append(
        kpiTile('💰', formatCredits(balance), 'saldo', '', () => showTab('advice')),
        live('🧭', 'advice', 'act', 'advies: kan nu', 'good', 'advice'),
        kpiTile('👥', shortRows.length, 'posten met personeelstekort', shortRows.length ? 'warn' : 'good', () => showTab('staff')),
        kpiTile('📣', notHiring, 'posten zonder werving', notHiring ? 'warn' : 'good', () => showTab('staff')),
        kpiTile('🎁', claimable, 'taken te claimen', claimable ? 'good' : '', null),
        kpiTile('🧯', stuck, 'oorzaken voor open meldingen', stuck ? 'warn' : 'good', () => showTab('missions')),
      );
      wrap.append(tiles);

      const actions = el('');
      actions.className = 'mks-actions';
      const act = (label, fn, cls = 'btn-default') => {
        const b = document.createElement('a');
        b.href = '#';
        b.className = `btn btn-sm ${cls}`;
        b.textContent = label;
        b.addEventListener('click', async (e) => {
          e.preventDefault();
          await fn();
        });
        actions.append(b);
      };
      act('▶ Autopiloot nu draaien', async () => {
        activityNote('Autopiloot', 'handmatig gestart…');
        await runSmartDispatch();
      }, 'btn-success');
      if (claimable) {
        act(`🎁 ${claimable} taak/taken claimen`, async () => {
          for (const a of [...wrap.querySelectorAll('a.btn')].filter((x) => x.textContent.trim() === 'Claim')) a.click();
        });
      }
      if (notHiring) {
        act(`👥 Werving overal starten (${notHiring})`, async () => {
          const staff = await tabContent('staff');
          const b = [...staff.querySelectorAll('a.btn')].find((x) => /^Alle \d+ posten/.test(x.textContent.trim()));
          if (b) b.click();
        });
      }
      act('↻ Vernieuwen', refresh);
      wrap.append(actions);

      wrap.append(
        card('home', '🤖 Autopiloot', renderAutopilotCard()),
        card('home', '📋 Taken', renderTasks(tasks), (cc) => ({ act: buttons(cc, (t) => t === 'Claim').length })),
      );
      return wrap;
    }

    /* ---- 🧭 Advies: één account-brede lijst, met filter per eenheid ---- */
    async function buildAdvice(c) {
      const { buildings, vehicles, fireStations, balance } = c;
      const wrap = el('');
      const catOf = (b) => (types3.police.includes(b.building_type) ? 'police' : types3.ambulance.includes(b.building_type) ? 'ambulance' : 'fire');
      const types3 = {
        police: [BUILDING.POLICE_STATION, BUILDING.POLICE_SMALL, BUILDING.POLICE_HQ],
        ambulance: [BUILDING.AMBULANCE_STATION, BUILDING.AMBULANCE_POST],
      };
      const pills = el('');
      pills.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px';
      const FILTERS = [
        ['all', '🌐 Hele account'],
        ['fire', '🚒 Brandweer'],
        ['police', '🚓 Politie'],
        ['ambulance', '🚑 Ambulance'],
      ];
      let filter = GM_getValue('dash_filter', 'all');
      const body = el('');
      const applyFilter = () => {
        body.className = filter === 'all' ? '' : `mks-f-${filter}`;
        pills.querySelectorAll('a').forEach((a) => {
          a.className = `btn btn-sm ${a.dataset.f === filter ? 'btn-danger' : 'btn-default'}`;
          const n = a.dataset.f === 'all' ? body.querySelectorAll('[data-mks-step="now"]').length : body.querySelectorAll(`[data-mks-step="now"][data-mks-cat="${a.dataset.f}"]`).length;
          a.querySelector('.mks-badge')?.remove();
          if (n) a.insertAdjacentHTML('beforeend', ` <span class="mks-badge act">${n}</span>`);
        });
      };
      FILTERS.forEach(([f, label]) => {
        const a = document.createElement('a');
        a.href = '#';
        a.dataset.f = f;
        a.textContent = label;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          filter = f;
          GM_setValue('dash_filter', f);
          applyFilter();
        });
        pills.append(a);
      });
      new MutationObserver(() => applyFilter()).observe(body, { childList: true, subtree: true });

      // Staffing is handled once, in the Personeel tab; here only a one-line summary per unit
      const short = staffingStatus(buildings, vehicles);
      const perCat = { fire: 0, police: 0, ambulance: 0 };
      short.forEach((r) => (perCat[catOf(r.b)] += 1));
      const staffNote = el(
        `<div style="margin-bottom:8px">${[['fire', '🚒'], ['police', '🚓'], ['ambulance', '🚑']]
          .filter(([k]) => perCat[k])
          .map(([k, icon]) => `<span data-mks-cat="${k}" style="margin-right:12px">${icon} <b>${perCat[k]}</b> post(en) met personeelstekort</span>`)
          .join('') || '✅ Alle posten hebben genoeg personeel.'}</div>`,
      );
      if (short.length) {
        const go = document.createElement('a');
        go.href = '#';
        go.className = 'btn btn-xs btn-warning';
        go.textContent = 'Naar Personeel →';
        go.addEventListener('click', (e) => {
          e.preventDefault();
          showTab('staff');
        });
        staffNote.append(go);
      }
      const planNode = await renderPlan(balance, [...expansionSteps(expansionStatus(fireStations, buildings), buildings, vehicles, balance, readWaiting()), ...shortageSteps(readMissionList('#mission_list'), vehicles, buildings)]);
      const costNode = renderCostOverview();
      costNode.prepend(renameAllButton());
      costNode.prepend(assignCrewButton());
      body.append(
        staffNote,
        card('advice', '🧭 Stappenplan: één budget, meeste opbrengst per credit eerst', planNode, (cc) => ({
          act: cc.querySelectorAll('[data-mks-step="now"]').length,
          opt: cc.querySelectorAll('[data-mks-step="later"]').length,
        })),
        card('advice', '🎓 Personeel dat opgeleid moet worden (brandweer, politie & ambulance)', merged([['🧑‍🚒 Brandweer', await renderTraining()], ['🚓🚑 Politie & ambulance', renderTrainingNeeds(buildings, vehicles)]]), (cc) => ({
          act: cc.querySelectorAll('[data-mks-train], [data-mks-training="act"]').length,
          opt: cc.querySelectorAll('[data-mks-training="opt"]').length,
        })),
        ...[
          ['fire', '🧑‍🚒', 'Specialisten & opleidingen', await specialistsNode(), (cc) => ({
            act: cc.querySelectorAll('[data-mks-specialist="act"], [data-mks-training="act"]').length,
            opt: cc.querySelectorAll('[data-mks-specialist="opt"], [data-mks-training="opt"]').length,
          })],
          ['police', '🚓', 'Specialisten & opleidingen', renderUnitSpecialists('police', buildings, vehicles), null],
          ['ambulance', '🚑', 'Specialisten & opleidingen', renderUnitSpecialists('ambulance', buildings, vehicles), null],
        ].map(([cat, icon, title, node, count]) => {
          const c2 = card('advice', `${icon} ${title} (${{ fire: 'brandweer', police: 'politie', ambulance: 'ambulance' }[cat]})`, node, count);
          c2.dataset.mksCat = cat; // the whole card follows the unit filter, not only its content
          return c2;
        }),
        card('advice', '💶 Kosten per eenheid', costNode, null, { open: false }),
      );
      wrap.append(pills, body);
      applyFilter();
      return wrap;
    }

    /** One button to rename all police / ambulance vehicles to the real call signs (kept from the old expansion card). */
    function renameAllButton() {
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-warning';
      a.style.marginBottom = '8px';
      a.textContent = '🔁 Alle politie- en ambulancevoertuigen nu hernoemen';
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        a.textContent = 'Bezig…';
        const n = await forceRenameExpansion().catch(() => -1);
        a.textContent = n < 0 ? 'Mislukt, probeer opnieuw' : `${n} hernoemd`;
      });
      return a;
    }

    /** One button: bind free station staff to every basic police/ambulance car that has no crew (such a car cannot be sent out). */
    function assignCrewButton() {
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-success';
      a.style.cssText = 'margin:0 6px 8px 0';
      a.textContent = '👮 Personeel koppelen aan onbemande politie-/ambulanceauto\'s';
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        a.textContent = 'Bezig…';
        const r = await assignCrewToCars((i, n) => (a.textContent = `Bezig… ${i}/${n}`)).catch(() => null);
        a.textContent = !r ? 'Mislukt, probeer opnieuw' : `${r.people} medewerkers gekoppeld aan ${r.cars} auto's${r.short.length ? ` · nog te weinig vrij personeel voor ${r.short.length} (${r.short.slice(0, 3).join(', ')}${r.short.length > 3 ? '…' : ''}): werf meer` : ''}`;
      });
      return a;
    }

    async function specialistsNode() {
      const node = merged([['Ontdekt & thuiskazerne', await renderSpecialists()]]);
      return node;
    }

    /* ---- 👥 Personeel ---- */
    async function buildStaff(c) {
      const { buildings, vehicles } = c;
      const wrap = el('');
      const personnelParts = await personnelLoader().catch((e) => {
        console.error('[MKS→HA] Personnel parts failed', e);
        return [];
      });
      wrap.append(
        card('staff', '👥 Tekorten & werving (brandweer, politie, ambulance)', renderHiring(buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type)), staffingStatus(buildings, vehicles)), (cc) => ({
          act: buttons(cc, (t) => /^\d+ dagen werven$/.test(t)).length,
        })),
        card('staff', '🔀 Herverdelen & personeel', merged([['Voertuigen & personeel herverdelen', await renderRedistribution()], ...personnelParts]), (cc) => ({
          act: buttons(cc, (t) => /^(Hernoem|Verplaats|Koppel)/.test(t)).length,
        })),
      );
      return wrap;
    }

    /* ---- 🚨 Meldingen ---- */
    async function buildMissions(c) {
      const { buildings, vehicles } = c;
      const wrap = el('');
      wrap.append(
        card('missions', '🎯 Prioriteiten, teamhulp & vergeten voertuigen', await renderPriorities(), (cc) => ({
          act: buttons(cc, (t) => t === 'Open' || t === 'Voertuig').length,
        })),
        card('missions', '🔁 Vastgelopen meldingen: voertuigen terugsturen', await renderSmartDispatch(buildings, vehicles), (cc) => ({ act: cc.querySelectorAll('[data-mks-recall]').length })),
        card('missions', '🧯 Meldingen blijven open? Stap voor stap', renderStuckGuide(buildings, vehicles), () => ({ act: stuckGuide(buildings, vehicles, readWaiting()).filter((st) => !st.ok).length }), { open: false }),
        card('missions', '📚 Inzetgeheugen per melding', await renderMissionMemory(), null, { open: false }),
      );
      return wrap;
    }

    /* ---- 🗺️ Voortgang ---- */
    async function buildProgress(c) {
      const { buildings, vehicles, fireStations, balance } = c;
      const wrap = el('');
      wrap.append(
        card('progress', '🗺️ VRU-voortgang', renderProgress(fireStations, buildings, vehicles), (cc) => ({ opt: cc.querySelectorAll('[data-mks-incomplete]').length })),
        card('progress', '🔎 Voertuig zoeken: waar hoort hij thuis?', renderVehicleFinder(fireStations, vehicles), null, { open: false }),
        card('progress', '📈 Rapport', await renderReport(balance, fireStations.length), null, { open: false }),
      );
      return wrap;
    }

    /* ---- ⚙️ Instellingen ---- */
    async function buildSettings() {
      return renderSettingsGrouped();
    }

    const buttons = (cc, test) => [...cc.querySelectorAll('a.btn')].filter((a) => test(a.textContent.trim()));

    /**
     * Collapsible card. `count(content)` returns { act, opt }: act = things to do now (red badge), opt = possible next
     * steps (grey badge); recounted whenever the content changes. `tab` feeds the tab badge in the navigation.
     */
    function section(title, contentNode, count, { open: isOpen = true, tab = null } = {}) {
      const details = document.createElement('details');
      details.className = 'mks-card';
      if (isOpen) details.open = true;
      details.innerHTML = `<summary>${title}
        <span class="mks-badge act mks-act" style="display:none" title="Acties: nu te doen"></span>
        <span class="mks-badge mks-opt" style="display:none" title="Opties: mogelijke volgende stappen"></span></summary><div class="mks-card-body"></div>`;
      const inner = details.querySelector('.mks-card-body');
      if (contentNode) inner.append(contentNode);
      if (count && contentNode) {
        const act = details.querySelector('.mks-act');
        const opt = details.querySelector('.mks-opt');
        const show = (b, n) => {
          b.textContent = n;
          b.style.display = n > 0 ? 'inline-block' : 'none';
        };
        let scheduled = false;
        const update = () => {
          scheduled = false;
          try {
            const r = count(contentNode) || {};
            show(act, r.act || 0);
            show(opt, r.opt || 0);
            if (tab) {
              (counts[tab] ||= {})[title] = { act: r.act || 0, opt: r.opt || 0 };
              refreshNav();
            }
          } catch (e) {
            console.error('[MKS→HA] Section count failed', title, e);
          }
        };
        update();
        new MutationObserver(() => {
          if (scheduled) return;
          scheduled = true;
          requestAnimationFrame(update);
        }).observe(contentNode, { childList: true, subtree: true, characterData: true });
      }
      return details;
    }

    /** Several parts in one section, each with a small heading. */
    function merged(parts) {
      const wrap = document.createElement('div');
      parts.forEach(([title, content]) => {
        const head = document.createElement('div');
        head.style.cssText = 'font-weight:bold;margin:8px 0 4px;border-bottom:1px solid #ccc';
        head.textContent = title;
        wrap.append(head, content);
      });
      return wrap;
    }

    function el(html) {
      const div = document.createElement('div');
      div.innerHTML = html;
      return div;
    }

    function actionButton(label, onClick, cls = 'btn-success') {
      const a = document.createElement('a');
      a.href = '#';
      a.className = `btn btn-xs ${cls}`;
      a.textContent = label;
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        if (a.dataset.busy) return;
        a.dataset.busy = '1';
        a.textContent = '…';
        try {
          const ok = await onClick();
          a.textContent = ok === false ? 'Mislukt' : '✓';
          a.className = `btn btn-xs ${ok === false ? 'btn-danger' : 'btn-default'}`;
        } catch (err) {
          console.error(err);
          a.textContent = 'Mislukt';
          a.className = 'btn btn-xs btn-danger';
        }
      });
      return a;
    }

    /* ---- Tasks ---- */
    function renderTasks(tasks) {
      const open = tasks
        .filter((t) => t.claimable || t.done < t.total)
        .sort((a, b) => Number(b.claimable) - Number(a.claimable) || b.done / b.total - a.done / a.total);
      const wrap = el('');
      const claimable = open.filter((t) => t.claimable);
      if (claimable.length > 1) {
        const all = actionButton(`Alles claimen (${claimable.length})`, async () => {
          for (const t of claimable) await claimTask(t.form);
          setTimeout(render, 500);
        });
        all.style.marginBottom = '6px';
        wrap.append(all);
      }
      if (!open.length) wrap.append(el('<em>Geen openstaande taken.</em>'));
      open.slice(0, 15).forEach((t) => {
        const pct = Math.min(100, Math.round((t.done / t.total) * 100));
        const row = el(`
          <div style="display:flex;justify-content:space-between;gap:6px">
            <span>${t.category ? `<small class="text-muted">[${escapeHtml(t.category)}]</small> ` : ''}${escapeHtml(t.title)}</span>
            <span style="white-space:nowrap"><b>${formatCredits(t.done)}/${formatCredits(t.total)}</b></span>
          </div>
          <div class="progress" style="height:6px;margin:2px 0 1px"><div class="progress-bar ${t.claimable ? 'progress-bar-success' : ''}" style="width:${pct}%"></div></div>
          <small class="text-muted">${escapeHtml(t.reward)}</small>`);
        row.style.marginBottom = '6px';
        // Event counter check: how many of this event's missions the script saw finishing vs. what the game counted
        if (/evenementopdrachten/.test(t.title) && t.endsAt) {
          const mine = extrasRead('completed_v1', []).filter((e) => e.ev && Math.abs(e.ev - t.endsAt) < 36e5);
          if (mine.length) {
            const since = new Date(Math.min(...mine.map((e) => e.ts))).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
            row.append(el(`<small class="text-muted">🔎 Script zag ${mine.length} van deze evenementmeldingen verdwijnen sinds ${since} (afgerond of verlopen); het spel telt ${formatCredits(t.done)}.</small>`));
          }
        }
        if (t.claimable) {
          const btn = actionButton('Claim', async () => {
            const ok = await claimTask(t.form);
            setTimeout(updateBadge, 500);
            return ok;
          });
          btn.style.marginLeft = '6px';
          row.querySelector('small').after(btn);
        }
        wrap.append(row);
      });
      if (open.length > 15) wrap.append(el(`<small class="text-muted">+ ${open.length - 15} meer op de takenpagina</small>`));
      return wrap;
    }

    /* ---- Smart dispatch: recall vehicles that sit on a stuck mission ---- */
    async function renderSmartDispatch(buildings, vehicles) {
      const wrap = el('');
      let suggestions = [];
      try {
        const [types, credits] = await Promise.all([loadMissionTypes(), loadMissionCredits()]);
        suggestions = planRecalls({
          missions: readMissionList('#mission_list'),
          vehicles,
          enabledBuildings: new Set(buildings.filter((b) => b.enabled !== false).map((b) => b.id)),
          types,
          credits,
          patientMissions: new Set(
            [...mainDocument().querySelectorAll('.missionSideBarEntry')]
              .filter((e) => (e.querySelector('[id^=mission_patients_]')?.textContent || '').trim())
              .map((e) => e.getAttribute('mission_id')),
          ),
        });
      } catch (e) {
        return el(`<em>Kon de meldingen niet beoordelen: ${escapeHtml(e.message)}</em>`);
      }
      if (!suggestions.length)
        return el('<em>Geen meldingen die elkaar blokkeren. ✅ (Een voertuig wordt pas teruggestuurd als de melding waar het naartoe rijdt toch niet af kan.)</em>');
      wrap.append(el('<small class="text-muted">Deze voertuigen rijden naar of staan bij een melding die toch vastloopt op iets anders. Ambulances bij een patiënt en politie met arrestanten worden nooit teruggestuurd. Terugsturen kost die melding niets; een andere melding kan er dan wel mee af. Er gebeurt niets zonder jouw klik.</small>'));
      suggestions.forEach((s) => {
        const names = s.vehicles.map((v) => escapeHtml(v.caption)).join(', ');
        const row = el(`<div data-mks-recall style="margin:6px 0;padding:6px;border-left:4px solid #f0ad4e;background:rgba(255,255,255,0.04)">
          <b>${escapeHtml(s.target.caption)}</b> kan compleet als je ${s.vehicles.length === 1 ? 'dit voertuig' : 'deze voertuigen'} terugstuurt:<br>
          <small>${names} ${s.vehicles.map((v) => `${v.atScene ? 'staat bij' : 'rijdt naar'} <i>${escapeHtml(v.fromCaption)}</i> (mist daar nog ${v.fromStuckOn.map((k) => escapeHtml(DISPATCH_CATEGORIES[k]?.label || k)).join(', ')})`).join('; ')}</small></div>`);
        const send = actionButton('Stuur terug naar post', async () => {
          let ok = 0;
          for (const v of s.vehicles) if (await recallVehicle(v.fromId, v.id).catch(() => false)) ok += 1;
          setTimeout(render, 1500);
          return ok === s.vehicles.length;
        });
        send.style.cssText = 'margin:4px 4px 0 0';
        const open = el(`<a class="btn btn-xs btn-primary" href="/missions/${s.target.id}" target="_blank">Open ${escapeHtml(s.target.caption)}</a>`);
        row.append(send, open);
        wrap.append(row);
      });
      return wrap;
    }

    /* ---- Stuck missions guide ---- */
    function readWaiting() {
      const w = { patients: 0, noodhulp: 0, missing: {} };
      document.querySelectorAll('.missionSideBarEntry').forEach((e) => {
        if (/benodigen: ambulance/i.test(e.querySelector('[id^=mission_patients_]')?.textContent || '')) w.patients += 1;
        const text = (e.querySelector('[id^=mission_missing_]')?.textContent || '').replace(/^\s*Missende voertuigen:\s*/i, '');
        if (/Noodhulpeenhe/i.test(text)) w.noodhulp += 1;
        text.split(',').forEach((part) => {
          const m = part.trim().match(/^(\d+)\s+(.+)$/);
          if (m && !/Noodhulpeenhe/i.test(m[2])) w.missing[m[2].trim()] = (w.missing[m[2].trim()] || 0) + Number(m[1]);
        });
      });
      return w;
    }

    function renderStuckGuide(buildings, vehicles) {
      const wrap = el('');
      const steps = stuckGuide(buildings, vehicles, readWaiting());
      wrap.append(el('<small class="text-muted">Loop de stappen van boven naar beneden af: de eerste rode stap is meestal de oorzaak.</small>'));
      steps.forEach((st, i) => {
        const row = el(`<div style="margin:6px 0;padding:6px;border-left:4px solid ${st.ok ? '#5cb85c' : '#d9534f'};background:rgba(255,255,255,0.04)">
          <b>Stap ${i + 1}: ${st.ok ? '✅' : '❌'} ${escapeHtml(st.title)}</b><br><small>${escapeHtml(st.detail)}</small></div>`);
        (st.fixes || []).slice(0, 4).forEach((f) => {
          const isToggle = /\/active$/.test(f.url);
          const b = isToggle
            ? actionButton(f.label, async () => (await fetch(f.url, { credentials: 'include' })).ok)
            : el(`<a class="btn btn-xs btn-default" target="_blank" href="${f.url}">${escapeHtml(f.label)}</a>`);
          b.style.cssText = 'margin:4px 4px 0 0';
          row.append(b);
        });
        wrap.append(row);
      });
      return wrap;
    }

    /* ---- Hiring: fire, police and ambulance posts in one list ---- */
    function renderHiring(posts, shortRows = []) {
      const wrap = el('');
      const shortOf = new Map(shortRows.map((r) => [r.b.id, r]));
      const days = CONFIG.vru.autoHireDays || 3;
      const KINDS = [
        ['🚒 Brandweer', [BUILDING.FIRE, BUILDING.FIRE_SMALL]],
        ['🚓 Politie', [BUILDING.POLICE_STATION, BUILDING.POLICE_SMALL, BUILDING.POLICE_HQ]],
        ['🚑 Ambulance', [BUILDING.AMBULANCE_STATION, BUILDING.AMBULANCE_POST]],
      ];
      const sorted = [...posts].sort((a, b) => a.caption.trim().localeCompare(b.caption.trim()));
      const notHiring = sorted.filter((b) => !b.hiring_phase);
      const hiring = sorted.filter((b) => b.hiring_phase);
      const hireAll = (list) => async () => {
        for (const b of list) await startHiring(b.id, days);
        setTimeout(render, 500);
      };
      if (notHiring.length) {
        const all = actionButton(`Alle ${notHiring.length} posten (brandweer, politie, ambulance) ${days} dagen laten werven`, hireAll(notHiring));
        all.style.marginBottom = '6px';
        wrap.append(all);
      }
      KINDS.forEach(([label, types]) => {
        const mine = notHiring.filter((b) => types.includes(b.building_type));
        const busy = hiring.filter((b) => types.includes(b.building_type));
        const total = sorted.filter((b) => types.includes(b.building_type)).length;
        if (!total) return;
        wrap.append(el(`<div style="margin-top:6px"><b>${label}</b> <small class="text-muted">${total} posten · ${busy.length} werven al</small></div>`));
        if (mine.length > 1) {
          const kindAll = actionButton(`Alle ${mine.length} ${days} dagen werven`, hireAll(mine));
          kindAll.style.margin = '2px 0 4px';
          wrap.append(kindAll);
        }
        // Posts with a shortage first: 🔴 fewer people than vehicles, 🟠 under 2 per vehicle (police/ambulance)
        [...mine].sort((a, b) => Number(shortOf.has(b.id)) - Number(shortOf.has(a.id))).forEach((b) => {
          const r = shortOf.get(b.id);
          const row = el(`<span>${r ? (r.short ? '🔴 ' : '🟠 ') : ''}${escapeHtml(b.caption.trim())} <small class="text-muted">(${b.personal_count} personeel${r ? ` · ${r.cars} voertuigen` : ''})</small></span>`);
          row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px';
          const btns = el('');
          btns.style.whiteSpace = 'nowrap';
          btns.append(actionButton(`${days} dagen werven`, async () => startHiring(b.id, days)));
          if (r) btns.append(el(`<a class="btn btn-xs btn-default" style="margin-left:4px" target="_blank" href="/buildings/${b.id}/hire" title="Direct aannemen kost Coins, jij beslist">Direct (Coins)</a>`));
          row.append(btns);
          wrap.append(row);
        });
        busy.filter((b) => shortOf.has(b.id)).forEach((b) => wrap.append(el(`<div>🔴 ${escapeHtml(b.caption.trim())} <small class="text-muted">werft al (${b.hiring_phase}d) · nog te weinig personeel</small></div>`)));
        if (busy.length)
          wrap.append(el(`<small class="text-muted">Werft al: ${busy.map((b) => `${escapeHtml(b.caption.trim().replace(`${CONFIG.vru.prefix} `, ''))} (${b.hiring_phase}d)`).join(', ')}</small>`));
      });
      if (!sorted.length) wrap.append(el('<em>Geen posten gevonden.</em>'));
      return wrap;
    }

    /* ---- Progress ---- */
    function renderProgress(stations, buildings, vehicles) {
      const wrap = el('');
      const total = Object.keys(VRU_STATIONS).length;
      const statuses = stations.map((b) => ({ b, s: stationStatus(b, vehicles) })).filter((x) => x.s.code);
      const builtCodes = new Set(statuses.map((x) => x.s.code));
      const unbuilt = rankUnbuiltStations(buildings, vehicles);
      const refVehicles = Object.values(VRU_STATIONS).reduce((n, [, v]) => n + v.length, 0);
      const vruVehicles = statuses.reduce((n, x) => n + (x.s.ref.length - x.s.missing.length), 0);
      const finishBuilt = statuses.reduce((n, x) => n + x.s.cost, 0);
      const existingStations = countFireStations(buildings);
      const finishUnbuilt = unbuilt.reduce((n, s, i) => {
        const vehiclesCost = VRU_STATIONS[s.code][1]
          .slice(1)
          .reduce((c, [, t]) => c + (VEHICLE_PRICES[t] || DEFAULT_VEHICLE_PRICE), 0);
        const levels = VRU_STATIONS[s.code][1].length - 1;
        let levelCost = 0;
        for (let l = 0; l < levels; l++) levelCost += levelStepPrice(l);
        const extCost = missingExtensions({ extensions: [] }, VRU_STATIONS[s.code][1].slice(1).map(([, tp]) => tp)).reduce((c, e) => c + e.price, 0);
        return n + stationBuildPrice(existingStations + i) + vehiclesCost + levelCost + extCost; // every station raises the next price
      }, 0);

      wrap.append(
        el(`<div><b>${builtCodes.size}/${total}</b> posten · <b>${vruVehicles}/${refVehicles}</b> VRU-voertuigen</div>
            <div class="progress" style="height:8px;margin:3px 0"><div class="progress-bar progress-bar-danger" style="width:${Math.round(
              (builtCodes.size / total) * 100
            )}%"></div></div>
            <small class="text-muted">Afmaken ≈ ${formatCredits(finishBuilt)} (bestaande posten) + ${formatCredits(finishUnbuilt)} (nieuwe posten)</small>`)
      );

      const list = el('');
      list.style.marginTop = '6px';
      // Only what is still open: completed posts/vehicles are recorded once and counted, not listed
      const extras = vruExtrasStatus(stations, vehicles);
      const doneKeys = [
        ...statuses.filter((x) => !x.s.missing.length).map((x) => `post@${x.s.code}`),
        ...extras.filter((i) => !i.missing).map((i) => i.key),
      ];
      const achieved = recordAchievements(doneKeys);
      const openStations = statuses.filter((x) => x.s.missing.length).sort((a, b) => a.s.code.localeCompare(b.s.code));
      const openExtras = extras.filter((i) => i.missing && !i.unbuilt);
      const waitingOnPosts = extras.filter((i) => i.missing && i.unbuilt).length; // these follow once the post is built
      openStations.forEach(({ s }) =>
        list.append(
          el(
            `<div style="margin-bottom:2px" data-mks-incomplete="1">🟡 09-${s.code} ${escapeHtml(VRU_STATIONS[s.code][0])} <small class="text-muted">${
              s.ref.length - s.missing.length
            }/${s.ref.length} · mist ${s.missing.map(([n, t]) => `${n} ${labelOf(t)}`).join(', ')}${
              s.exts.length ? ` · 🧩 eerst uitbreiding ${s.exts.map((e) => `${e.name} (${formatCredits(e.price)})`).join(' + ')}` : ''
            }</small></div>`
          )
        )
      );
      if (openExtras.length) {
        list.append(el('<div style="margin-top:6px"><b>Nog te halen: specials, aanhangers en regionaal</b></div>'));
        // Group per vehicle kind: "DB-RI: 09-06, 09-37 (post nog niet gebouwd: 09-58)"
        const byKind = new Map();
        openExtras.forEach((i) => (byKind.get(i.x.id) || byKind.set(i.x.id, []).get(i.x.id)).push(i));
        byKind.forEach((items) => {
          const x = items[0].x;
          const where = items.map((i) => `${i.where}${i.missing > 1 ? ` (${i.missing}×)` : ''}${i.ext ? ` 🧩 eerst ${i.ext.name} (${formatCredits(i.ext.price)})` : ''}`).join(', ');
          list.append(
            el(
              `<div style="margin-bottom:2px" data-mks-incomplete="1">🟡 <b>${escapeHtml(x.label)}</b> <small class="text-muted">${escapeHtml(x.real)}</small><br><small>${where}</small></div>`
            )
          );
        });
      }
      const doneCount = Object.keys(achieved).length;
      if (waitingOnPosts) list.append(el(`<div style="margin-top:4px"><small class="text-muted">+ ${waitingOnPosts} voertuigen bij posten die nog niet gebouwd zijn.</small></div>`));
      if (!openStations.length && !openExtras.length && !unbuilt.length) {
        list.append(el(`<div><b>VRU compleet</b> <small class="text-muted">(${doneCount} onderdelen behaald)</small></div>`));
      } else if (doneCount) {
        list.append(el(`<div style="margin-top:4px"><small class="text-muted">${doneCount} onderdelen behaald en weggeschreven.</small></div>`));
      }
      const noGame = el(
        `<details style="margin-top:4px"><summary><small class="text-muted">Echt in de VRU, geen spelvoertuig (${VRU_NO_GAME_EQUIVALENT.length})</small></summary>${VRU_NO_GAME_EQUIVALENT.map(
          (t) => `<div><small class="text-muted">${escapeHtml(t)}</small></div>`
        ).join('')}</details>`
      );
      list.append(noGame);
      if (unbuilt.length)
        list.append(
          el(
            `<div style="margin-top:4px"><small class="text-muted">Nog te bouwen (${unbuilt.length}): ${unbuilt
              .map((s) => `09-${s.code} ${escapeHtml(s.name)}`)
              .join(', ')}</small></div>`
          )
        );
      wrap.append(list);
      return wrap;
    }
  }

