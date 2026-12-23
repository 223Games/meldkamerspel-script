  /* ------------------------------------------------------------------ */
  /* Event tasks (Kerstmis, Kerstcollectie, Dagelijkse): progress + bonus */
  /* ------------------------------------------------------------------ */

  const EVENT_TASK_MAX_BONUS = 6000;
  let eventTasks = []; // last read tasks that still have something to do
  let eventTasksAt = 0;
  let eventTaskBonus = 0; // extra autopilot value for event missions while a task is almost done

  /** Event tasks ("Maak N "X" evenementopdrachten af") from the /tasks/index page that are not complete yet. Pure. */
  function parseEventTasks(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const num = (s) => Number(String(s).replace(/\./g, '')) || 0;
    return [...doc.querySelectorAll('.task_panel.hidden-xs')]
      .map((p) => {
        const title = (p.querySelector('.panel-heading')?.textContent || '').replace(/\s+/g, ' ').trim();
        const body = (p.querySelector('.task_body')?.textContent || '').replace(/\s+/g, ' ');
        const progress = (p.querySelector('.progress')?.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
        const category = (title.match(/"([^"]+)"\s+evenementopdrachten/i) || [])[1];
        if (!category || !progress) return null;
        return {
          title,
          category,
          done: Number(progress[1]),
          total: Number(progress[2]),
          credits: num((body.match(/([\d.]+)\s*Credits/i) || [])[1]),
          coins: num((body.match(/(\d+)\s*coins?/i) || [])[1]),
        };
      })
      .filter((t) => t && t.done < t.total);
  }

  /** Extra value for event missions: the best reward per mission still needed (credits / remaining / 50, max 6000). Pure. */
  function eventTaskBonusFor(tasks) {
    return Math.round(Math.min(EVENT_TASK_MAX_BONUS, Math.max(0, ...tasks.map((t) => t.credits / Math.max(1, t.total - t.done) / 50))));
  }

  async function refreshEventTasks(force = false) {
    if (!force && Date.now() - eventTasksAt < 10 * 60e3) return eventTasks;
    const html = await fetch('/tasks/index', { credentials: 'include' }).then((r) => r.text());
    eventTasks = parseEventTasks(html);
    eventTaskBonus = eventTaskBonusFor(eventTasks);
    eventTasksAt = Date.now();
    return eventTasks;
  }

  /** Advies card: the event tasks that can still be completed, with what is left and how many event missions are open. */
  async function eventTasksNode() {
    const box = document.createElement('div');
    const tasks = await refreshEventTasks(true).catch(() => null);
    if (!tasks) {
      box.textContent = 'Taken konden niet worden gelezen.';
      return box;
    }
    if (!tasks.length) {
      box.textContent = 'Geen openstaande evenementtaken.';
      return box;
    }
    const open = readMissionList('#mission_list').filter((m) => m.isEvent && m.state !== 'green').length;
    const intro = document.createElement('div');
    intro.innerHTML = `<small class="text-muted">Open evenementmeldingen nu: <b>${open}</b> · de autopiloot geeft evenementmeldingen +${formatCredits(eventTaskBonus)} extra waarde zolang een taak bijna klaar is</small>`;
    box.append(intro);
    [...tasks]
      .sort((a, b) => b.credits / (b.total - b.done) - a.credits / (a.total - a.done))
      .forEach((t) => {
        const left = t.total - t.done;
        const row = document.createElement('div');
        row.dataset.mksTask = t.category;
        row.innerHTML = `${left <= 2 ? '🔥' : '🎁'} <b>${escapeHtml(t.category)}</b> ${t.done}/${t.total} · nog <b>${left}</b> · ${formatCredits(t.credits)} cr${t.coins ? ` + ${t.coins} coin${t.coins > 1 ? 's' : ''}` : ''}`;
        box.append(row);
      });
    return box;
  }
