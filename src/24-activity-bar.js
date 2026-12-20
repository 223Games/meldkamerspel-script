  /* ------------------------------------------------------------------ */
  /* Activity bar: what the background tasks are doing (outside the VRU menu) */
  /* ------------------------------------------------------------------ */

  const activityTasks = new Map(); // name -> { name, ms, running, startedAt, lastAt, lastMs, note, nextAt, error }
  let activityBar = null;

  const formatClock = (ts) => new Date(ts).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const formatSeconds = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

  /** Lets a running task leave a short result line for the bar ("Brand B gealarmeerd"). */
  function activityNote(name, text) {
    const task = activityTasks.get(name);
    if (task && task.note !== text) logLine(`[${name}] ${text}`);
    if (task) task.note = text;
  }

  /**
   * Runs `fn` now and then every `ms`, and records for the bar when it runs, how long it takes and when it runs next.
   * A run that is still busy is not started again. `range` = [minMs, maxMs]: the next run comes after a random delay in
   * that range, counted from the end of the previous run (so the rhythm is not a fixed beat).
   */
  function trackedInterval(name, fn, ms, firstDelay = 5000, range = null) {
    const task = { name, ms, running: false, startedAt: 0, lastAt: 0, lastMs: 0, note: '', nextAt: Date.now() + firstDelay, error: '' };
    activityTasks.set(name, task);
    const randomDelay = () => range[0] + Math.random() * (range[1] - range[0]);
    const run = async () => {
      if (!range) task.nextAt = Date.now() + ms;
      if (task.running) return;
      task.running = true;
      task.startedAt = Date.now();
      task.error = '';
      try {
        await fn();
      } catch (e) {
        task.error = e.message || String(e);
      } finally {
        task.running = false;
        task.lastAt = Date.now();
        task.lastMs = task.lastAt - task.startedAt;
        if (range) {
          const delay = randomDelay();
          task.nextAt = Date.now() + delay;
          setTimeout(run, delay);
        }
      }
    };
    setTimeout(run, firstDelay);
    if (!range) setInterval(run, ms);
  }

  function renderActivityBar() {
    if (!activityBar || document.hidden) return;
    const tasks = [...activityTasks.values()];
    const busy = tasks.filter((t) => t.running);
    const soonest = [...tasks].sort((a, b) => a.nextAt - b.nextAt)[0];
    const lastNote = [...tasks].filter((t) => t.note).sort((a, b) => b.lastAt - a.lastAt)[0];
    const head = busy.length
      ? `⏳ ${busy.map((t) => `${escapeHtml(t.name)} bezig (${Math.max(0, Math.round((Date.now() - t.startedAt) / 1000))}s)`).join(', ')}`
      : `✅ Script wacht${soonest ? ` · ${escapeHtml(soonest.name)} over ${Math.max(0, Math.round((soonest.nextAt - Date.now()) / 1000))}s` : ''}`;
    const tail = lastNote ? ` · ${escapeHtml(lastNote.note)}` : '';
    const detail = activityBar.dataset.open
      ? `<table style="margin-top:4px;border-collapse:collapse;width:100%">${tasks
          .map(
            (t) => `<tr><td style="padding:1px 8px 1px 0">${t.running ? '⏳' : t.error ? '⚠️' : '✓'} ${escapeHtml(t.name)}</td>
              <td style="padding:1px 8px 1px 0">${t.lastAt ? `${formatClock(t.lastAt)} · ${formatSeconds(t.lastMs)}` : 'nog niet gedraaid'}</td>
              <td style="padding:1px 8px 1px 0">volgende ${Math.max(0, Math.round((t.nextAt - Date.now()) / 1000))}s</td>
              <td>${escapeHtml(t.error || t.note || '')}</td></tr>`,
          )
          .join('')}</table>`
      : '';
    // Only touch the DOM when something changed (this runs every second)
    const html = `<div style="white-space:nowrap">${head}${tail}</div>${detail}`;
    if (activityBar.dataset.html !== html) {
      activityBar.dataset.html = html;
      activityBar.innerHTML = html;
    }
  }

  function initActivityBar() {
    if (!isMainPage || activityBar || !setting('activityBar')) return;
    injectDashboardStyles();
    activityBar = document.createElement('div');
    activityBar.className = 'mks-activity';
    activityBar.style.cssText =
      'position:fixed;left:84px;bottom:12px;z-index:9998;background:rgba(20,20,20,.85);color:#ddd;font:12px/1.3 sans-serif;padding:5px 10px;border-radius:6px;cursor:pointer;max-width:calc(100vw - 500px);box-shadow:0 1px 4px rgba(0,0,0,.4)';
    activityBar.title = 'Klik voor details van de achtergrondtaken';
    activityBar.addEventListener('click', () => {
      if (activityBar.dataset.open) delete activityBar.dataset.open;
      else activityBar.dataset.open = '1';
      activityBar.dataset.html = '';
      renderActivityBar();
    });
    document.body.append(activityBar);
    renderActivityBar();
    setInterval(renderActivityBar, 1000);
  }
