/* Сквозная проверка формы с включённым визуальным редактором. */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'write/index.html'), 'utf8')
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/g, '')
  .replace(/<script src="([^"]+)"[^>]*><\/script>/g, (_m, src) => '<script>\n' + fs.readFileSync(path.join(root, src.split('?')[0]), 'utf8') + '\n</script>');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) errors.push(e.message); });
const dom = new JSDOM(html, {
  url: 'https://smenakontenta.ru/write/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.localStorage.setItem('smena_lang', 'ru');
    w.localStorage.setItem('smena_token_v1', 'test-token');
    w.localStorage.setItem('smena_user_v1', JSON.stringify({ id: 'u_author', name: 'Автор', email: 'author@example.ru', region: 'moskva' }));
    w.localStorage.setItem('smena_consent_v1', JSON.stringify({ status: 'approved', kind: 'processing' }));
    w.localStorage.setItem('smena_consent_distribution_v1', JSON.stringify({ status: 'approved', kind: 'distribution' }));
    w.document.execCommand = () => true;
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    w.fetch = () => Promise.reject(new Error('offline'));
    w.scrollTo = () => {};
  },
});
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const w = dom.window, d = w.document, form = d.querySelector('[data-write-form]');
  function assert(ok, text) { if (!ok) throw Error(text); console.log('ok   ' + text); }
  const editor = form.querySelector('.write-rich');
  assert(!!editor && form.querySelector('#w-body').hidden, 'встроенная форма открывает визуальный редактор');
  assert(form.querySelector('.write-main').parentElement === form && form.querySelector('.write-side').parentElement === form, 'форма и боковая панель расположены в отдельных колонках');
  form.querySelector('#w-title').value = 'Проверка материала';
  form.querySelector('#w-coauthors').value = 'Анна Автор, Пётр Автор';
  editor.innerHTML = '<p>Пример <strong>жирного</strong> текста</p><h2>Подзаголовок</h2>';
  editor.dispatchEvent(new w.Event('input', { bubbles: true }));
  form.querySelector('[data-video-url]').value = 'https://example.org/video';
  form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  const saved = w.Store.listPosts({ authorId: 'u_author' })[0];
  assert(saved && saved.body.join('\n\n') === 'Пример **жирного** текста\n\n## Подзаголовок', 'черновик сохраняет визуальное форматирование');
  assert(saved.video === 'https://example.org/video', 'черновик сохраняет ссылку на видео');
  assert(saved.coauthors.join(', ') === 'Анна Автор, Пётр Автор', 'черновик сохраняет соавторов');
  assert(!errors.length, 'нет ошибок выполнения');
  dom.window.close();
})().catch((err) => { console.error(err); dom.window.close(); process.exitCode = 1; });
