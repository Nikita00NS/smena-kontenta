/* Форма заявки на карту: мотивация обязательна, сведения передаются серверу. */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'profile/index.html'), 'utf8')
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/g, '')
  .replace(/<script src="([^"]+)"[^>]*><\/script>/g, (_m, src) => '<script>\n' + fs.readFileSync(path.join(root, src.split('?')[0]), 'utf8') + '\n</script>');
let sent = null;
const vc = new VirtualConsole();
const errors = [];
vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) errors.push(e.message); });
const dom = new JSDOM(html, {
  url: 'https://smenakontenta.ru/profile/#card', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.localStorage.setItem('smena_lang', 'ru');
    w.localStorage.setItem('smena_token_v1', 'test-token');
    w.localStorage.setItem('smena_user_v1', JSON.stringify({ id: 'u_author', name: 'Автор Примера', email: 'author@example.ru', region: 'moskva', emailVerified: true }));
    w.localStorage.setItem('smena_consent_v1', JSON.stringify({ status: 'approved', kind: 'processing' }));
    w.localStorage.setItem('smena_consent_distribution_v1', JSON.stringify({ status: 'approved', kind: 'distribution' }));
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    w.scrollTo = () => {};
    w.fetch = (_url, options) => {
      const req = JSON.parse(options.body || '{}');
      let result = { ok: false, error: 'offline' };
      if (req.action === 'card-status') result = { ok: true, current: null, requests: [], byRole: true, minPosts: 5, canApply: true };
      if (req.action === 'mine') result = { ok: true, posts: [] };
      if (req.action === 'card-apply') { sent = req; result = { ok: true, request: { status: 'pending' } }; }
      return Promise.resolve({ json: () => Promise.resolve(result) });
    };
  },
});
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const d = dom.window.document;
  function assert(ok, text) { if (!ok) throw Error(text); console.log('ok   ' + text); }
  const section = d.querySelector('[data-card-app]');
  const send = section.querySelector('[data-card-send]');
  assert(!!send && !!section.querySelector('[data-card-motivation]'), 'в заявке есть поле мотивации');
  section.querySelector('[data-card-phone]').value = '9000000000';
  section.querySelector('[data-card-agree]').checked = true;
  send.click();
  assert(!sent && /мотивации/.test(section.querySelector('[data-card-note]').textContent), 'без мотивации заявка не отправляется');
  const motivation = 'Хочу рассказывать о городских событиях и встречаться с героями материалов.';
  section.querySelector('[data-card-motivation]').value = motivation;
  send.click();
  await new Promise((r) => setTimeout(r, 50));
  assert(sent && sent.motivation === motivation, 'мотивация отправляется вместе с заявкой');
  assert(!errors.length, 'нет ошибок интерфейса');
  dom.window.close();
})().catch((err) => { console.error(err); dom.window.close(); process.exitCode = 1; });
