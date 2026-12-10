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
  const LEVEL_STEP_PRICES = [10000, 50000, 100000, 100000, 100000]; // level n -> n+1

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
          (firstSpecialist ? LEVEL_STEP_PRICES[0] + (VEHICLE_PRICES[firstSpecialist[1]] || DEFAULT_VEHICLE_PRICE) : 0) +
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
    for (let l = building.level; l < building.level + levelsNeeded; l++) levelCost += LEVEL_STEP_PRICES[Math.min(l, 4)];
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
    button.className = 'btn btn-danger btn-sm';
    button.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;box-shadow:0 2px 6px rgba(0,0,0,.3);';
    button.innerHTML = '🚒 VRU <span class="badge" style="display:none"></span>';
    const badge = button.querySelector('.badge');

    const panel = document.createElement('div');
    panel.className = 'panel panel-default';
    panel.style.cssText =
      'position:fixed;left:12px;bottom:52px;z-index:9999;width:500px;max-width:calc(100vw - 24px);max-height:75vh;overflow:auto;display:none;box-shadow:0 4px 16px rgba(0,0,0,.35);font-size:13px;';
    panel.innerHTML = `
      <div class="panel-heading" style="display:flex;justify-content:space-between;align-items:center;position:sticky;top:0;z-index:1">
        <b>🚒 VRU-paneel</b>
        <span>
          <a href="#" class="mks-refresh" title="Vernieuwen">↻</a>
          <a href="#" class="mks-close" title="Sluiten" style="margin-left:10px">✕</a>
        </span>
      </div>
      <div class="panel-body" style="padding:8px 10px"></div>`;
    const body = panel.querySelector('.panel-body');
    const personnelLoader = personnelSections(() => render()); // former 👷 panel, now part of this one

    document.body.append(panel, button);

    const open = () => panel.style.display !== 'none';
    button.addEventListener('click', () => {
      panel.style.display = open() ? 'none' : 'block';
      if (open()) render();
    });
    panel.querySelector('.mks-close').addEventListener('click', (e) => {
      e.preventDefault();
      panel.style.display = 'none';
    });
    panel.querySelector('.mks-refresh').addEventListener('click', (e) => {
      e.preventDefault();
      invalidatePersonnel();
      render();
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

    async function render() {
      body.innerHTML = '<em>Laden…</em>';
      try {
        const [buildings, vehicles, credits, tasks] = await Promise.all([
          fetchJson('/api/buildings'),
          fetchJson('/api/vehicles'),
          fetchJson('/api/credits'),
          loadTasks(),
        ]);
        const fireStations = buildings
          .filter((b) => b.building_type === BUILDING.FIRE)
          .sort((a, b) => a.caption.trim().localeCompare(b.caption.trim()));
        const balance = credits.credits_user_current;

        const personnelParts = await personnelLoader().catch((e) => {
          console.error('[MKS→HA] Personnel parts failed', e);
          return [];
        });
        body.innerHTML = '';
        // All sections start collapsed; the counters show what is waiting inside (they follow the async content)
        const buttons = (c, test) => [...c.querySelectorAll('a.btn')].filter((a) => test(a.textContent.trim()));
        body.append(
          section('🎯 Prioriteiten, teamhulp & vergeten voertuigen', await renderPriorities(), (c) => ({
            act: buttons(c, (t) => t === 'Open' || t === 'Voertuig').length,
          })),
          section('🔎 Voertuig zoeken: waar hoort hij thuis?', renderVehicleFinder(fireStations, vehicles)),
          section('📋 Taken', renderTasks(tasks), (c) => ({ act: buttons(c, (t) => t === 'Claim').length })),
          section('🔁 Dooralarmeren 2.0: vastgelopen meldingen', await renderSmartDispatch(buildings, vehicles), (c) => ({ act: c.querySelectorAll('[data-mks-recall]').length })),
          section('🧯 Meldingen blijven open? Stap voor stap', renderStuckGuide(buildings, vehicles), () => ({ act: stuckGuide(buildings, vehicles, readWaiting()).filter((st) => !st.ok).length })),
          section('👥 Werving (brandweer, politie, ambulance)', renderHiring(buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type))), (c) => ({ act: buttons(c, (t) => /^\d+ dagen werven$/.test(t)).length })),
          section('🧭 Wat nu? Brandweer, politie & ambulance: één budget', merged([['1️⃣ Eerst personeel: zonder bemanning rijdt een voertuig niet uit', renderStaffing(buildings, vehicles)], ['2️⃣ Daarna kopen: één stappenplan voor alles (meeste opbrengst per credit eerst, saldo wordt maar één keer uitgegeven)', await renderPlan(balance, expansionSteps(expansionStatus(fireStations, buildings), buildings, vehicles, balance, readWaiting()))], ['Details politie, ambulance & ME (kosten, volgorde per soort)', renderExpansion(fireStations, buildings, balance, vehicles, readWaiting())]]), (c) => ({
            act: c.querySelectorAll('[data-mks-step="now"]').length + staffingStatus(buildings, vehicles).filter((r) => r.short).length,
            opt: c.querySelectorAll('[data-mks-step="later"]').length,
          })),
          section('🧑‍🚒 Specialisten & opleidingen', merged([['Ontdekt & thuiskazerne', await renderSpecialists()], ['Wachtrij voor de academie', await renderTraining()]]), (c) => ({
            act: c.querySelectorAll('[data-mks-specialist="act"], [data-mks-training="act"]').length,
            opt: c.querySelectorAll('[data-mks-specialist="opt"], [data-mks-training="opt"]').length,
          })),
          section('🔀 Herverdelen & personeel', merged([['Voertuigen & personeel herverdelen', await renderRedistribution()], ...personnelParts]), (c) => ({
            act: buttons(c, (t) => /^(Hernoem|Verplaats|Koppel)/.test(t)).length,
          })),
          section('📚 Inzetgeheugen per melding', await renderMissionMemory()),
          section('🗺️ VRU-voortgang', renderProgress(fireStations, buildings, vehicles), (c) => ({
            opt: c.querySelectorAll('[data-mks-incomplete]').length,
          })),
          section('📈 Rapport', await renderReport(balance, fireStations.length)),
          section('⚙️ Instellingen', renderSettings()),
        );
        updateBadge();
      } catch (e) {
        console.error('[MKS→HA] Panel failed', e);
        body.innerHTML = `<div class="alert alert-danger">Laden mislukt: ${escapeHtml(e.message)}</div>`;
      }
    }

    /**
     * Collapsible section, always collapsed at first. `count(content)` returns { act, opt }:
     * act = things to do now (red badge), opt = possible next steps (grey badge).
     * Recounted whenever the content changes (async loading, a button turning into ✓).
     */
    function section(title, content, count) {
      const details = document.createElement('details');
      details.style.marginBottom = '8px';
      details.innerHTML = `<summary style="cursor:pointer;font-weight:bold;margin-bottom:4px">${title}
        <span class="badge mks-act" style="display:none;background:#d9534f;margin-left:4px" title="Acties: nu te doen"></span>
        <span class="badge mks-opt" style="display:none;margin-left:4px" title="Opties: mogelijke volgende stappen"></span></summary>`;
      details.append(content);
      if (count) {
        const act = details.querySelector('.mks-act');
        const opt = details.querySelector('.mks-opt');
        const show = (badge, n) => {
          badge.textContent = n;
          badge.style.display = n > 0 ? 'inline-block' : 'none';
        };
        let scheduled = false;
        const update = () => {
          scheduled = false;
          try {
            const r = count(content) || {};
            show(act, r.act || 0);
            show(opt, r.opt || 0);
          } catch (e) {
            console.error('[MKS→HA] Section count failed', title, e);
          }
        };
        update();
        new MutationObserver(() => {
          if (scheduled) return;
          scheduled = true;
          requestAnimationFrame(update);
        }).observe(content, { childList: true, subtree: true, characterData: true });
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

    /* ---- Staffing shortages (all post types) ---- */
    function renderStaffing(buildings, vehicles) {
      const wrap = el('');
      const rows = staffingStatus(buildings, vehicles);
      if (!rows.length) return el('<em>Alle posten hebben genoeg personeel voor hun voertuigen. ✅</em>');
      const days = CONFIG.vru.autoHireDays || 3;
      const idle = rows.filter((r) => !r.b.hiring_phase);
      if (idle.length > 1) {
        const all = actionButton(`Alle ${idle.length} posten zonder werving ${days} dagen laten werven`, async () => {
          for (const r of idle) await startHiring(r.b.id, days);
          setTimeout(render, 500);
        });
        all.style.marginBottom = '6px';
        wrap.append(all);
      }
      rows.forEach((r) => {
        const row = el(`<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
          <span>${r.short ? '🔴' : '🟠'} <b>${escapeHtml(r.b.caption.trim())}</b><br><small class="text-muted">${r.have} personeel · ${r.cars} voertuigen · ${r.short ? 'voertuig kan niet uitrukken' : 'geen reserve'} · nodig ${r.need} · ${r.b.hiring_phase ? `werving loopt (${r.b.hiring_phase}d)` : 'werving staat uit'}</small></span><span class="mks-staff-actions"></span></div>`);
        const actions = row.querySelector('.mks-staff-actions');
        if (!r.b.hiring_phase) actions.append(actionButton(`${days} dagen werven`, async () => startHiring(r.b.id, days)));
        const direct = el(`<a class="btn btn-xs btn-default" target="_blank" href="/buildings/${r.b.id}/hire" title="Direct aannemen kost Coins, jij beslist">Direct (Coins)</a>`);
        direct.style.marginLeft = '4px';
        actions.append(direct);
        wrap.append(row);
      });
      wrap.append(el('<small class="text-muted">🔴 minder personeel dan voertuigen · 🟠 onder 2 per voertuig voor politie/ambulance. Werving brengt personeel geleidelijk binnen; "Direct" opent de Coins-pagina, er wordt niets automatisch gekocht.</small>'));
      return wrap;
    }

    /* ---- Hiring: fire, police and ambulance posts in one list ---- */
    function renderHiring(posts) {
      const wrap = el('');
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
        mine.forEach((b) => {
          const row = el(`<span>${escapeHtml(b.caption.trim())} <small class="text-muted">(${b.personal_count} personeel)</small></span>`);
          row.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:3px';
          row.append(actionButton(`${days} dagen werven`, async () => startHiring(b.id, days)));
          wrap.append(row);
        });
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
        for (let l = 0; l < levels; l++) levelCost += LEVEL_STEP_PRICES[Math.min(l, 4)];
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

