/* Совместимость визуального редактора с форматом публикаций и безопасностью. */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<div><div id="toolbar"><button data-md="bold">Ж</button><button data-md="italic">К</button><button data-md="h2">Подзаголовок</button><button data-md="quote">Цитата</button><button data-md="link">Ссылка</button><button data-md="paragraph">Обычный</button></div><textarea id="source"></textarea><p id="status"></p></div>', { url: 'https://smenakontenta.ru/', runScripts: 'outside-only' });
const w = dom.window, d = w.document;
w.eval(fs.readFileSync(path.resolve(__dirname, '../../assets/js/rich-editor.js'), 'utf8'));
let checks = 0;
function check(ok, text) { if (!ok) throw new Error(text); checks++; console.log('ok   ' + text); }
const api = w.SmenaRichEditor;
const text = 'Первый **жирный** и *курсив*.\n\n## Заголовок\n\n> Цитата\n\n- Пункт\n\n[Ссылка](https://example.org/a?x=1&y=2)';
const probe = d.createElement('div');
probe.innerHTML = api.toHtml(text);
check(api.toMarkdown(probe) === text, 'форматирование совместимо с существующими публикациями');
check(!!probe.querySelector('strong') && !!probe.querySelector('em') && !!probe.querySelector('h2') && !!probe.querySelector('blockquote') && !!probe.querySelector('a'), 'оформление отображается в редакторе');
probe.innerHTML = api.toHtml('<img src=x onerror=alert(1)> [x](javascript:alert(1))');
check(!probe.querySelector('img,script,a'), 'исходный текст не превращается в исполняемый HTML или небезопасную ссылку');
const source = d.querySelector('#source'), toolbar = d.querySelector('#toolbar'), status = d.querySelector('#status');
source.value = text;
d.execCommand = function (command, _ui, value) {
  const selection = w.getSelection();
  if (!selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  if (command === 'bold' || command === 'italic') {
    const el = d.createElement(command === 'bold' ? 'strong' : 'em');
    range.surroundContents(el);
  } else if (command === 'insertText') { range.deleteContents(); range.insertNode(d.createTextNode(value)); }
  return true;
};
const editor = api.mount(source, toolbar, status);
check(!!editor && source.hidden && !editor.visual.hidden, 'редактор открыт в визуальном режиме');
check(editor.sync() && source.value === text, 'неизменённый исходный текст сохраняется без преобразования');
editor.visual.innerHTML = '<p>Начало <strong>важно</strong>.</p><h2>Тема</h2><blockquote>Цитата</blockquote><ul><li>Раз</li><li>Два</li></ul><p><a href="https://example.org/">Ссылка</a></p>';
editor.visual.dispatchEvent(new w.Event('input', { bubbles: true }));
check(editor.sync() && source.value === 'Начало **важно**.\n\n## Тема\n\n> Цитата\n\n- Раз\n\n- Два\n\n[Ссылка](https://example.org/)', 'визуальный текст сериализуется в формат сайта');
editor.visual.innerHTML = '<p><strong><em>вложенный текст</em></strong></p>';
editor.visual.dispatchEvent(new w.Event('input', { bubbles: true }));
const previous = source.value;
check(!editor.sync() && source.value === previous && /Вложенное форматирование/.test(status.textContent), 'неподдерживаемое вложение не перезаписывает текст');
editor.visual.innerHTML = '<p><a href="javascript:alert(1)">ссылка</a></p>';
editor.visual.dispatchEvent(new w.Event('input', { bubbles: true }));
check(!editor.sync() && source.value === previous, 'небезопасная ссылка не сохраняется');
editor.visual.innerHTML = '<p>Текст</p>';
editor.visual.dispatchEvent(new w.Event('input', { bubbles: true }));
const t = editor.visual.querySelector('p').firstChild, range = d.createRange();
range.selectNodeContents(t);
w.getSelection().removeAllRanges(); w.getSelection().addRange(range);
toolbar.querySelector('[data-md="bold"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check(editor.sync() && source.value === '**Текст**', 'кнопка применяет видимое форматирование к выделению');
const toggle = Array.from(toolbar.querySelectorAll('button')).find((b) => b.textContent === 'Исходный текст');
toggle.click();
check(!source.hidden && editor.visual.hidden, 'можно открыть исходный текст');
source.value = 'Первый\n\n\nВторой';
toggle.click();
check(!source.hidden && editor.visual.hidden && /точно сохранить/.test(status.textContent), 'сложный исходный текст не преобразуется с потерей');
console.log('проверок пройдено: ' + checks);
dom.window.close();
