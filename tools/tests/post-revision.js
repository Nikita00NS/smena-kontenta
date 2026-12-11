/* Проверка повторной отправки и загрузки материалов в другом браузере. */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('', { url: 'https://smenakontenta.ru/', runScripts: 'outside-only' });
const w = dom.window;
w.localStorage.setItem('smena_token_v1', 'test-token');
w.localStorage.setItem('smena_user_v1', JSON.stringify({ id: 'u_author', name: 'Автор', email: 'author@example.ru' }));
const original = { id: 's_123', status: 'rejected', requestId: 'initial-request-1', title: 'Заголовок материала', excerpt: 'Описание материала для проверки.', body: 'Первый абзац.\n\nВторой абзац.', topic: 'Общество', format: 'Статья', region: 'moskva', date: '2026-11-01T00:00:00Z' };
let request;
w.fetch = (_url, options) => {
  const body = JSON.parse(options.body);
  if (body.action === 'submit') request = body;
  const result = body.action === 'mine' ? { ok: true, posts: [original] } :
    body.action === 'submit' ? { ok: true, post: { id: original.id, status: 'pending' } } : { ok: true, posts: [] };
  return Promise.resolve({ json: () => Promise.resolve(result) });
};
w.eval(fs.readFileSync(path.resolve(__dirname, '../../assets/js/store.js'), 'utf8'));
(async () => {
  const store = w.Store;
  if (!(await store.syncMine())) throw Error('Синхронизация не удалась');
  if (!(await store.syncMine())) throw Error('Повторная синхронизация не удалась');
  let posts = store.listPosts({ authorId: 'u_author' });
  if (posts.length !== 1 || posts[0].body.join('|') !== 'Первый абзац.|Второй абзац.') throw Error('Серверный материал не восстановлен или продублирован');
  const saved = store.savePost({ title: original.title, excerpt: original.excerpt, body: 'Изменённый текст', topic: original.topic, format: original.format, region: original.region, status: 'draft' }, original.id);
  if (!saved.ok || saved.post.body[0] !== 'Изменённый текст') throw Error('Редактирование не сохранилось');
  const result = await store.submitPost(original.id);
  if (!result.ok || request.originalId !== original.id || request.requestId === original.requestId || request.body !== 'Изменённый текст') throw Error('Доработка отправлена неверно');
  posts = store.listPosts({ authorId: 'u_author' });
  if (posts[0].status !== 'pending' || store.savePost({ body: 'нельзя' }, original.id).ok) throw Error('Материал на проверке нельзя изменять');
  w.localStorage.setItem('smena_remote_v1', JSON.stringify({ posts: [{ ...original, status: 'published', coauthors: ['Анна Автор'], gallery: ['/api/index.php?action=media&id=photo.jpg'], video: 'https://example.org/video', audio: '/api/index.php?action=media&id=audio.mp3' }] }));
  const visible = store.remoteArticles()[0];
  if (!visible || visible.coauthors[0] !== 'Анна Автор' || visible.gallery.length !== 1 || !visible.video || !visible.audio) throw Error('Медиа и соавторы не дошли до публичного материала');
  console.log('ok   серверный материал доступен на другом устройстве, доработка и защита статусов работают');
  console.log('ok   публичный материал сохраняет соавторов, галерею, видео и аудио');
  dom.window.close();
})().catch((err) => { console.error(err); dom.window.close(); process.exitCode = 1; });
