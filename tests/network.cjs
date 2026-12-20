// Network side effects against a mocked game: retries, session loss, crew binding, starting a course, update check
const { JSDOM } = require('jsdom');
const path = require('path');
const code = require('fs').readFileSync(path.join(__dirname, '..', 'meldkamerspel.user.js'), 'utf8');
const expose = 'window.__mks = { syncNow, pruneById, fetchJson, resilientFetch, assignCrewToCars, startTraining, isNewerVersion, versionFromSource, sessionLost };\n})();';
const body = code.replace(/\n\s*boot\(\);\s*\n\}\)\(\);\s*$/, `\n${expose}`);
if (body === code) throw new Error('footer not found');
const w = new JSDOM('<meta name="csrf-token" content="tok"><div id="mission_list"></div>', { url: 'https://www.meldkamerspel.com/', runScripts: 'outside-only' }).window;
Object.assign(w, { GM_getValue: (k, d) => ({ syncToken: 'tok', syncGistId: 'g1' })[k] ?? d, GM_setValue: () => {}, GM_registerMenuCommand: () => {}, GM_xmlhttpRequest: (o) => w.__xhr(o), unsafeWindow: w });
w.eval('const GM_getValue=window.GM_getValue,GM_setValue=window.GM_setValue,GM_registerMenuCommand=window.GM_registerMenuCommand,GM_xmlhttpRequest=window.GM_xmlhttpRequest,unsafeWindow=window;' + body);

const res = (status, text = '', extra = {}) => ({ status, ok: status >= 200 && status < 300, text: async () => text, json: async () => JSON.parse(text || 'null'), redirected: false, url: '', ...extra });
const calls = [];
let handler = () => res(404);
w.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body, headers: opts.headers });
  return handler(String(url), opts);
};
const table = (rows) => `<table id="personal_table">${rows.map(([id, name, status]) => `<tr id="personal_${id}"><td>${name}</td><td></td><td>${status}</td><td><a class="btn" href="/vehicles/9/zuweisungDo/${id}">x</a></td></tr>`).join('')}</table><script>personal_max = 2</script>`;

(async () => {
  const checks = {};

  // 1. a 429 is retried and then succeeds
  let n = 0;
  handler = () => (++n < 2 ? res(429) : res(200, '[1,2]'));
  checks.retries429 = JSON.stringify(await w.__mks.fetchJson('/api/x1', { fresh: true })) === '[1,2]' && n === 2;

  // 2. a 403 means the session is gone: error, no retry loop
  handler = () => res(403);
  const err = await w.__mks.fetchJson('/api/x2', { fresh: true }).then(() => null, (e) => e.message);
  checks.sessionLost = /sessie verlopen/.test(err || '') && w.__mks.sessionLost();

  // 3. assignCrewToCars binds two free people to an uncrewed ambulance and skips cars that already have a crew
  calls.length = 0;
  handler = (url, opts) => {
    if (url.startsWith('/api/buildings')) return res(200, JSON.stringify([{ id: 5, building_type: 3, caption: 'AWB 09-124' }]));
    if (url.startsWith('/api/vehicles')) return res(200, JSON.stringify([{ id: 9, building_id: 5, caption: 'AWB 09-124 Ambulance', fms_real: 2, assigned_personnel_count: null }, { id: 10, building_id: 5, caption: 'AWB 09-124 NHT', fms_real: 2, assigned_personnel_count: 3 }]));
    if (url === '/vehicles/9/zuweisung') return res(200, table([[1, 'A', 'Beschikbaar'], [2, 'B', 'Beschikbaar'], [3, 'C', 'Beschikbaar']]));
    if (/zuweisungDo/.test(url)) return res(200);
    return res(404);
  };
  const crew = await w.__mks.assignCrewToCars();
  const posts = calls.filter((c) => c.method === 'POST' && /zuweisungDo/.test(c.url));
  checks.crewBinds = crew.cars === 1 && crew.people === 2 && posts.length === 2 && posts.every((c) => c.headers['X-CSRF-Token'] === 'tok') && !calls.some((c) => c.url.includes('/vehicles/10/'));

  // 4. startTraining posts the academy form with the free staff of the post and confirms the running course
  calls.length = 0;
  let started = false;
  const academyPage = () => `<form action="/buildings/50/education"><input name="authenticity_token" value="form-token"><select id="education_select"><option value="">Kies</option><option value="mass_casualty:18">Noodhulpteam (5 dagen)</option></select></form><div class="panel-heading personal-select-heading" building_id="5"></div><table id="building_schooling_table"><tbody>${started ? '<tr><td>Noodhulpteam</td><td>Ja</td><td>2</td></tr>' : ''}</tbody></table>`;
  const people = `<table>${[[1, 'true', ''], [2, 'false', ''], [3, 'false', 'AWB 09-124 NHT'], [4, 'false', '']].map(([id, has, bound]) => `<tr><td><input type="checkbox" class="schooling_checkbox" value="${id}" mass_casualty="${has}"></td><td>P${id}</td><td></td><td>${bound}</td></tr>`).join('')}</table>`;
  handler = (url, opts) => {
    if (url === '/buildings/50') return res(200, academyPage());
    if (url === '/buildings/5/schooling_personal_select') return res(200, people);
    if (url === '/buildings/50/education' && opts.method === 'POST') {
      started = true;
      return res(200);
    }
    return res(404);
  };
  const out = await w.__mks.startTraining({ education: 'Noodhulpteam', people: 3, station: { id: 5, caption: 'AWB 09-124 Utrecht' } }, [{ id: 50, building_type: 4, caption: 'BRW Academie' }]);
  const post = calls.find((c) => c.method === 'POST');
  checks.startsCourse = out.ok && out.people === 2 && /personal_ids%5B%5D=2&personal_ids%5B%5D=4/.test(post?.body || '') && /authenticity_token=form-token/.test(post.body) && /education_select=mass_casualty%3A18/.test(post.body);

  // 5. sync: a gist file the API returns truncated is read in full from raw_url; old mission logs are pruned
  const bigDoc = { v: 1, devices: { other: { name: 'Mac', ts: Date.now(), data: { mks_shortage_v1: { old: { ts: Date.now() - 90 * 86400e3 }, fresh: { ts: Date.now() } } } } } };
  const fullText = JSON.stringify(bigDoc);
  const xhrCalls = [];
  w.__xhr = (o) => {
    xhrCalls.push(`${o.method} ${o.url}`);
    const reply = (status, responseText) => setTimeout(() => o.onload({ status, responseText }), 0);
    if (o.url.endsWith('/gists/g1') && o.method === 'GET') reply(200, JSON.stringify({ files: { 'meldkamerspel-sync.json': { truncated: true, content: fullText.slice(0, 40), raw_url: 'https://gist.githubusercontent.com/raw/x' } } }));
    else if (o.url.includes('gist.githubusercontent.com')) reply(200, fullText);
    else if (o.method === 'PATCH') reply(200, '{}');
    else reply(404, '');
  };
  const sync = await w.__mks.syncNow();
  const merged = JSON.parse(w.localStorage.getItem('mks_shortage_v1') || '{}');
  checks.syncTruncated = sync?.ok === true && xhrCalls.some((c) => c.includes('gist.githubusercontent.com')) && 'fresh' in merged && !('old' in merged);

  // 6. versions
  checks.versionCompare = w.__mks.isNewerVersion('7.10.0', '7.9.5') && !w.__mks.isNewerVersion('7.9.5', '7.10.0') && !w.__mks.isNewerVersion('7.9.5', '7.9.5') && w.__mks.versionFromSource('// @version      7.91.0\n') === '7.91.0';

  console.log(checks);
  process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
})();
