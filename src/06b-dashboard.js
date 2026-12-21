  /* ------------------------------------------------------------------ */
  /* Dashboard building blocks: styles, switches, autopilot card, KPI tiles */
  /* ------------------------------------------------------------------ */

  const DASH_CSS = `
    .mks-dash{position:fixed;left:12px;bottom:52px;z-index:9999;width:min(1000px,calc(100vw - 24px));height:min(84vh,860px);display:none;flex-direction:column;
      box-shadow:0 6px 28px rgba(0,0,0,.45);font-size:13px;margin:0;overflow:hidden}
    .mks-dash .mks-head{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;flex:0 0 auto}
    .mks-dash .mks-main{display:flex;flex:1 1 auto;min-height:0}
    .mks-dash .mks-nav{flex:0 0 150px;display:flex;flex-direction:column;gap:2px;padding:8px 6px;border-right:1px solid rgba(128,128,128,.35);overflow:auto}
    .mks-dash .mks-tab{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:7px 9px;border-radius:6px;cursor:pointer;text-decoration:none;color:inherit;border:0;background:transparent;text-align:left;font-size:13px}
    .mks-dash .mks-tab:hover{background:rgba(128,128,128,.18)}
    .mks-dash .mks-tab.active{background:rgba(217,83,79,.9);color:#fff;font-weight:bold}
    .mks-dash .mks-content{flex:1 1 auto;overflow:auto;padding:10px 14px}
    .mks-dash .mks-badge{display:inline-block;min-width:18px;padding:1px 6px;border-radius:9px;font-size:11px;line-height:16px;text-align:center;background:rgba(128,128,128,.55);color:#fff}
    .mks-dash .mks-badge.act{background:#d9534f}
    .mks-dash .mks-card{margin:0 0 10px;border:1px solid rgba(128,128,128,.35);border-radius:8px;background:rgba(128,128,128,.07)}
    .mks-dash .mks-card>summary{cursor:pointer;font-weight:bold;padding:8px 12px;list-style:none;display:flex;align-items:center;gap:6px}
    .mks-dash .mks-card>summary::-webkit-details-marker{display:none}
    .mks-dash .mks-card>summary:before{content:'▸';display:inline-block;transition:transform .15s;opacity:.7}
    .mks-dash .mks-card[open]>summary:before{transform:rotate(90deg)}
    .mks-dash .mks-card>.mks-card-body{padding:2px 12px 10px}
    .mks-dash .mks-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin-bottom:10px}
    .mks-dash .mks-tile{border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:8px 10px;background:rgba(128,128,128,.07);cursor:pointer}
    .mks-dash .mks-tile:hover{background:rgba(128,128,128,.18)}
    .mks-dash .mks-tile .v{font-size:20px;font-weight:bold;line-height:1.2}
    .mks-dash .mks-tile .l{font-size:11px;opacity:.75}
    .mks-dash .mks-tile.warn .v{color:#d9534f}
    .mks-dash .mks-tile.good .v{color:#5cb85c}
    .mks-dash .mks-actions{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
    .mks-dash .mks-switches{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:6px 16px}
    .mks-dash .mks-sw{display:flex;align-items:flex-start;gap:8px;cursor:pointer;margin:0;font-weight:normal}
    .mks-dash .mks-sw input{position:absolute;opacity:0;pointer-events:none}
    .mks-dash .mks-sw .tr{flex:0 0 34px;height:19px;border-radius:10px;background:rgba(128,128,128,.55);position:relative;margin-top:1px;transition:background .15s}
    .mks-dash .mks-sw .tr:after{content:'';position:absolute;left:2px;top:2px;width:15px;height:15px;border-radius:50%;background:#fff;transition:left .15s}
    .mks-dash .mks-sw input:checked+.tr{background:#5cb85c}
    .mks-dash .mks-sw input:checked+.tr:after{left:17px}
    .mks-dash .mks-sw small{display:block;opacity:.7;line-height:1.25}
    .mks-dash .mks-ap-row{display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed rgba(128,128,128,.3)}
    .mks-dash .mks-ap-row:last-child{border-bottom:0}
    .mks-dash h5.mks-h{margin:12px 0 6px;font-weight:bold;opacity:.85}
    .mks-dash .mks-f-fire [data-mks-cat]:not([data-mks-cat=fire]),.mks-dash .mks-f-police [data-mks-cat]:not([data-mks-cat=police]),.mks-dash .mks-f-ambulance [data-mks-cat]:not([data-mks-cat=ambulance]){display:none!important}
    .mks-activity{overflow:hidden;text-overflow:ellipsis}
    /* Phones (e.g. Firefox on Android): full-screen dashboard, scrollable tab bar, wrapping rows, bigger touch targets */
    @media (max-width:760px){
      .mks-dash{left:0;right:0;top:0;bottom:0;width:100%;height:100vh;height:100dvh;border-radius:0;z-index:10000;font-size:14px}
      .mks-dash .mks-head{padding:10px 12px;gap:8px}
      .mks-dash .mks-balance{font-size:12px}
      .mks-dash .mks-head a{font-size:20px;padding:4px 8px}
      .mks-dash .mks-main{flex-direction:column}
      .mks-dash .mks-nav{flex:0 0 auto;flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:0;border-bottom:1px solid rgba(128,128,128,.35);padding:6px;gap:4px;-webkit-overflow-scrolling:touch}
      .mks-dash .mks-tab{flex:0 0 auto;white-space:nowrap;padding:10px 12px;font-size:14px}
      .mks-dash .mks-content{padding:8px 10px 60px}
      .mks-dash .mks-card>summary{padding:12px;font-size:14px}
      .mks-dash .mks-card>.mks-card-body{padding:2px 10px 12px}
      .mks-dash .mks-tiles{grid-template-columns:repeat(2,1fr)}
      .mks-dash .mks-tile .v{font-size:18px}
      .mks-dash .mks-switches{grid-template-columns:1fr;gap:12px}
      .mks-dash .mks-sw{gap:10px}
      .mks-dash .mks-sw .tr{flex-basis:42px;height:24px;border-radius:12px}
      .mks-dash .mks-sw .tr:after{width:20px;height:20px}
      .mks-dash .mks-sw input:checked+.tr:after{left:20px}
      .mks-dash .btn-xs,.mks-dash .btn-sm{padding:8px 12px;font-size:13px;line-height:1.3;min-height:36px;margin-top:2px}
      .mks-dash .mks-actions .btn{flex:1 1 45%}
      .mks-dash [style*="space-between"]{flex-wrap:wrap;gap:4px 8px!important}
      .mks-dash [style*="nowrap"]{white-space:normal!important}
      .mks-dash table{display:block;max-width:100%;overflow-x:auto}
      .mks-dash{word-break:break-word}
      .mks-dash .mks-ap-row{flex-direction:column;gap:0}
      .mks-dash .mks-ap-row span:last-child{text-align:left!important}
      .mks-launcher{padding:10px 14px!important;font-size:15px!important}
      .mks-activity{left:12px!important;right:12px;bottom:64px!important;max-width:none!important}
      .mks-activity>div{white-space:normal!important}
    }`;

  function injectDashboardStyles() {
    if (document.getElementById('mks-dash-css')) return;
    const style = document.createElement('style');
    style.id = 'mks-dash-css';
    style.textContent = DASH_CSS;
    document.head.append(style);
  }

  /** Short title + one-line hint per switch (the long SETTINGS label stays as tooltip) and the group it lives in. */
  const SETTING_GROUPS = [
    {
      title: '🤖 Autopiloot',
      keys: {
        autoAlarm: ['Meldingen zelf alarmeren', 'Beste opbrengst eerst, alleen als alles vrij is'],
        autoSmartDispatch: ['Vastgelopen meldingen oplossen', 'Voertuigen terughalen en opnieuw alarmeren'],
        skipUnstaffedPolice: ['Politie/ambu overslaan bij tekort', 'Pure politie- of ambulancemeldingen wachten tot je genoeg eenheden hebt'],
        autoAbandonImpossible: ['Onmogelijke meldingen loslaten', 'Voertuigen terug naar post als je een melding nooit kunt voltooien'],
        topFirst: ['Beste meldingen eerst helpen', 'De 3 hoogste meldingen krijgen ook schaarse voertuigen, zodat er bij drukte altijd iets vertrekt'],
        completeOnly: ['Alleen als alles vrij is', 'Anders de melding overslaan'],
        autoTrain: ['Opleidingen zelf starten', 'Start de eerste les uit de wachtrij voor voertuigen die al stilstaan, met vrij personeel van die post (gratis; het personeel is tijdens de les niet inzetbaar)'],
        autoCrew: ['Voertuigen zelf bemannen', 'Koppelt vrij personeel vast aan politie/ambulance-voertuigen zonder bemanning'],
        autoSanta: ['Kerstmannen verzamelen', 'Zoekt verstopte kerstmannen in je meldingen (medaille Kerstverzamelaar)'],
        autoAckRadio: ['Uitgebreide incidenten bevestigen', 'Radiobericht "Begrepen" zelf indrukken als een brand of incident groter wordt'],
        autoReleasePrisoners: ['Arrestant vrijlaten zonder cel', 'Zodat de politie weer vrij is'],
        autoFireNames: ['Specials automatisch een VRU-naam geven', 'Bijvoorbeeld DA-VL'],
      },
    },
    {
      title: '🏗️ Personeel & taken',
      keys: {
        autoHire: ['Werving automatisch verlengen', 'Brandweer, politie en ambulance bij een tekort'],
        autoClaimTasks: ['Taken automatisch claimen', 'Beloningen worden zelf opgehaald'],
      },
    },
    {
      title: '🚨 Alarmeren in het meldingsvenster',
      keys: {
        dispatchAssist: ['Alarmeerhulp', 'Vinkt de juiste voertuigen alvast aan; jij drukt op Alarmeren'],
        queueBusyVehicles: ['Dooralarmeren bij tekort', 'Zet een voertuig in de wachtrij dat elders nog bezig is'],
        autoReturnSurplus: ['Overbodige voertuigen terugsturen', 'Als er niets meer ontbreekt'],
        eventPriority: ['Evenementen bovenaan', 'In de prioriteiten en de werklijst'],
        worklist: ['Werklijst', '"Alarmeren → volgende uit mijn lijst"'],
      },
    },
    {
      title: '📊 Overzicht & waarschuwingen',
      keys: {
        activityBar: ['Statusbalk onderin', 'Wat het script nu doet en wanneer de volgende ronde komt'],
        coverageMap: ['Dekkingskaart', 'Vrije TS per post'],
        stuckWarnings: ['Waarschuwing vergeten voertuigen', 'Voertuigen die al uren ergens staan'],
      },
    },
    {
      title: '🏠 Home Assistant & techniek',
      keys: {
        sendCompleted: ['HA: melding afgerond', 'Stuurt een signaal naar je lamp'],
        sendMissing: ['HA: missende voertuigen', 'Stuurt een signaal als er voertuigen ontbreken'],
        debug: ['Debug-log', 'Toont elke stap in de console (F12)'],
      },
    },
  ];

  /** One iOS-style switch row bound to a setting. `titleOverride` for the compact quick switches. */
  function switchRow(key, titleOverride) {
    const def = SETTINGS.find((s) => s.key === key);
    if (!def) return document.createElement('span');
    const info = SETTING_GROUPS.map((g) => g.keys[key]).find(Boolean) || [def.label, ''];
    const label = document.createElement('label');
    label.className = 'mks-sw';
    label.title = def.label;
    label.innerHTML = `<input type="checkbox"${setting(key) ? ' checked' : ''}><span class="tr"></span>
      <span>${escapeHtml(titleOverride || info[0])}${def.needsReload ? ' <small style="display:inline">(na herladen)</small>' : ''}${info[1] ? `<small>${escapeHtml(info[1])}</small>` : ''}</span>`;
    label.querySelector('input').addEventListener('change', (e) => {
      GM_setValue(`opt_${key}`, e.target.checked);
      if (key === 'coverageMap') updateCoverageMap().catch(() => {});
      document.querySelectorAll(`.mks-dash input[data-mks-key="${key}"]`).forEach((i) => {
        i.checked = e.target.checked;
      });
    });
    label.querySelector('input').dataset.mksKey = key;
    return label;
  }

  /** Settings tab: switches in groups, plus Home Assistant and sync status. */
  function renderSettingsGrouped() {
    const wrap = document.createElement('div');
    const placed = new Set();
    SETTING_GROUPS.forEach((g) => {
      const keys = Object.keys(g.keys).filter((k) => SETTINGS.some((s) => s.key === k));
      keys.forEach((k) => placed.add(k));
      const head = document.createElement('h5');
      head.className = 'mks-h';
      head.textContent = g.title;
      const grid = document.createElement('div');
      grid.className = 'mks-switches';
      keys.forEach((k) => grid.append(switchRow(k)));
      wrap.append(head, grid);
    });
    const rest = SETTINGS.filter((s) => !placed.has(s.key));
    if (rest.length) {
      const head = document.createElement('h5');
      head.className = 'mks-h';
      head.textContent = 'Overig';
      const grid = document.createElement('div');
      grid.className = 'mks-switches';
      rest.forEach((s) => grid.append(switchRow(s.key)));
      wrap.append(head, grid);
    }
    const info = document.createElement('div');
    info.style.marginTop = '12px';
    info.innerHTML = `<small class="text-muted">Home Assistant: ${
      CONFIG.webhookId ? 'webhook ingesteld' : 'geen webhook (Tampermonkey-menu → Home Assistant instellen)'
    }<br>${escapeHtml(syncStatusText())}</small>`;
    wrap.append(info);
    return wrap;
  }

  /**
   * Live autopilot card: status, countdown to the next round, what it did last, and the switches that steer it.
   * Updates itself every second while it is on screen.
   */
  function renderAutopilotCard() {
    const wrap = document.createElement('div');
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin-bottom:6px';
    const status = document.createElement('div');
    const rows = document.createElement('div');
    const switches = document.createElement('div');
    switches.className = 'mks-switches';
    switches.style.marginTop = '8px';
    ['autoAlarm', 'autoSmartDispatch', 'skipUnstaffedPolice', 'autoAbandonImpossible', 'autoAckRadio', 'autoCrew', 'autoTrain', 'autoSanta', 'autoHire', 'autoClaimTasks'].forEach((k) => switches.append(switchRow(k)));
    head.append(status);
    wrap.append(head, rows, switches);

    const ago = (ts) => {
      const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
      return s < 90 ? `${s}s geleden` : `${Math.round(s / 60)} min geleden`;
    };
    const update = () => {
      const pilot = activityTasks.get('Autopiloot');
      const on = setting('autoAlarm') || setting('autoSmartDispatch');
      if (!pilot) {
        status.innerHTML = '<b>Autopiloot</b> <span class="mks-badge">nog niet gestart</span>';
        return;
      }
      const secs = Math.max(0, Math.round((pilot.nextAt - Date.now()) / 1000));
      const badge = !on
        ? '<span class="mks-badge">uit</span>'
        : pilot.running
          ? '<span class="mks-badge" style="background:#f0ad4e">⏳ bezig</span>'
          : pilot.error
            ? '<span class="mks-badge act">⚠️ fout</span>'
            : '<span class="mks-badge" style="background:#5cb85c">✅ actief</span>';
      status.innerHTML = `<b>Autopiloot</b> ${badge} <small class="text-muted">${
        pilot.running ? `draait al ${Math.max(0, Math.round((Date.now() - pilot.startedAt) / 1000))}s` : on ? `volgende ronde over ${secs}s` : 'alle autopiloot-schakelaars staan uit'
      }${pilot.lastAt ? ` · laatste ronde ${ago(pilot.lastAt)} (${formatSeconds(pilot.lastMs)})` : ''}</small>`;
      const notes = [...activityTasks.values()].filter((t) => t.note || t.error);
      const html = notes.length
        ? notes.map((t) => `<div class="mks-ap-row"><span>${t.error ? '⚠️' : '•'} <b>${escapeHtml(t.name)}</b></span><span style="text-align:right">${escapeHtml(t.error || t.note)}</span></div>`).join('')
        : '<small class="text-muted">Nog geen resultaten: de eerste ronde komt zo.</small>';
      if (rows.dataset.html !== html) {
        rows.dataset.html = html;
        rows.innerHTML = html;
      }
    };
    update();
    const timer = setInterval(() => {
      if (!wrap.isConnected) return clearInterval(timer);
      if (wrap.closest('.mks-dash')?.style.display === 'none') return;
      update();
    }, 1000);
    return wrap;
  }

  /** Clickable KPI tile. `tone`: '' | 'warn' | 'good'. */
  function kpiTile(icon, value, label, tone, onClick) {
    const t = document.createElement('div');
    t.className = `mks-tile${tone ? ` ${tone}` : ''}`;
    t.innerHTML = `<div class="v">${icon} ${escapeHtml(String(value))}</div><div class="l">${escapeHtml(label)}</div>`;
    if (onClick) t.addEventListener('click', onClick);
    return t;
  }
