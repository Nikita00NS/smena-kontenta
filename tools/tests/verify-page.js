/* Страница /verify без сервера: онлайн-проверка статуса без макета карты и печати.

   Подменяем fetch ответами API и проверяем статусы, приватность ответа и отсутствие
   печатных действий на публичной странице.
   Запуск: node tools/tests/verify-page.js */
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..", "..");
const PRINT_CSS = fs.readFileSync(path.join(ROOT, "assets/css/site.css"), "utf8");
const problems = [];
let okCount = 0;

function check(condition, message, extra) {
  if (condition) { okCount++; console.log("  ok   " + message); }
  else { problems.push(message); console.log("  FAIL " + message + (extra ? " → " + JSON.stringify(extra) : "")); }
}

function inline(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/g, "")
    .replace(/<script src="([^"]+)"[^>]*><\/script>/g, (m, src) => {
      const file = path.join(ROOT, src.split("?")[0]);
      return fs.existsSync(file) ? "<script>\n" + fs.readFileSync(file, "utf8") + "\n</script>" : "";
    });
}

const CARD = {
  number: "СК-2026-0042",
  status: "issued",
  authorName: "Проверка Карты",
  authorRegion: "moskva",
  authorRole: "Автор текстов",
  issuedAt: "2026-11-01T00:00:00Z",
  validUntil: "2027-11-01T00:00:00Z",
  issuePlace: "Москва, редакция",
};

async function open(query, reply) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const msg = String(e.detail || e.message || e);
    if (!/Not implemented/i.test(msg)) errors.push(msg);
  });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const dom = new JSDOM(inline(fs.readFileSync(path.join(ROOT, "verify/index.html"), "utf8")), {
    url: "https://smenakontenta.ru/verify" + (query || ""),
    runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem("smena_lang", "ru"); /* проверки текста — на русском */
      w.scrollTo = () => {};
      w.print = () => { w.__printed = (w.__printed || 0) + 1; };
      w.matchMedia = () => ({
        matches: false, addListener() {}, removeListener() {},
        addEventListener() {}, removeEventListener() {},
      });
      w.fetch = (url, opts) => {
        let body = {};
        try { body = JSON.parse((opts && opts.body) || "{}"); } catch (e) {}
        const answer = body.action === "card-verify" || body.action === "document-verify" ? reply(body) : { ok: false, offline: true };
        return Promise.resolve({ json: () => Promise.resolve(answer) });
      };
    },
  });
  await new Promise((r) => setTimeout(r, 900));
  return { dom, errors, doc: dom.window.document, win: dom.window };
}

(async () => {
  /* 1. Действующая карта по ссылке из кабинета */
  let ctx = await open("#n=%D0%A1%D0%9A-2026-0042&c=ABCD2345", () => ({ ok: true, found: true, card: CARD }));
  let doc = ctx.doc;
  const box = doc.querySelector("[data-verify-result]");
  check(!ctx.errors.length, "страница проверки открывается без ошибок", ctx.errors.slice(0, 2));
  check(!!box && box.hidden === false, "результат проверки показан");
  check(/Действует/.test(box.textContent), "статус «Действует» виден");
  check(box.textContent.indexOf(CARD.authorName) !== -1, "имя с карты показано");
  check(box.textContent.indexOf(CARD.number) !== -1, "номер карты показан");
  check(!box.querySelector(".pcard-print, .pcard-print__face, .pcard-print__back"),
    "в результате проверки нет макета карты");
  check(!box.querySelector("[data-verify-print], button[data-card-pdf], a[download]"),
    "на публичной странице нет кнопки или ссылки на печать/PDF");
  check(/не является удостоверением журналиста/i.test(doc.body.textContent),
    "страница объясняет пределы статуса карты");
  check(ctx.win.__printed !== 1, "публичная проверка не вызывает браузерную печать");
  check(doc.getElementById("verify-number").value === CARD.number, "номер подставлен из ссылки");
  ctx.dom.window.close();

  /* 2. Отозванная карта: только онлайн-статус */
  ctx = await open("", (body) => ({ ok: true, found: true, card: Object.assign({}, CARD, { status: "revoked", revokedAt: "2026-11-10T00:00:00Z" }) }));
  doc = ctx.doc;
  doc.getElementById("verify-number").value = CARD.number;
  doc.getElementById("verify-code").value = "ABCD2345";
  doc.querySelector("[data-verify-form]").dispatchEvent(new ctx.win.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const revoked = doc.querySelector("[data-verify-result]");
  check(/Отозвана/.test(revoked.textContent), "отозванная карта показана как отозванная");
  check(!revoked.querySelector("[data-verify-print]") && !revoked.querySelector(".pcard-print"),
    "результат не предлагает печать и не показывает макет карты");
  ctx.dom.window.close();

  /* 3. Неверный код: данных нет, сообщение честное */
  ctx = await open("", () => ({ ok: true, found: false, error: "Карта с таким номером и кодом не найдена." }));
  doc = ctx.doc;
  doc.getElementById("verify-number").value = CARD.number;
  doc.getElementById("verify-code").value = "00000000";
  doc.querySelector("[data-verify-form]").dispatchEvent(new ctx.win.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  check(doc.querySelector("[data-verify-result]").hidden === true, "при неверном коде результат скрыт");
  check(/не найдена/.test(doc.querySelector("[data-verify-status]").textContent), "сообщение об отказе показано");
  check(doc.body.textContent.indexOf(CARD.authorName) === -1, "имя владельца не раскрыто");
  ctx.dom.window.close();

  /* 4. Пустая форма: подсказка, запрос не уходит */
  ctx = await open("", () => { throw new Error("запрос не должен уходить"); });
  doc = ctx.doc;
  doc.querySelector("[data-verify-form]").dispatchEvent(new ctx.win.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 250));
  check(/Нужны номер карты и код/.test(doc.querySelector("[data-verify-status]").textContent),
    "без номера и кода страница просит заполнить поля");
  check(!ctx.errors.length, "пустая форма не ломает страницу", ctx.errors.slice(0, 2));
  ctx.dom.window.close();

  /* 5. PDF проекта: проверяется номер, код и целостность, но не подпись */
  const PROJECT_DOC = {
    number: "СК-SP-26-AB12CD", title: "Справка об авторстве", type: "authorship",
    ownerName: "Проверка Документа", issuedAt: "2026-11-11T00:00:00Z", expiresAt: "2027-11-11T00:00:00Z",
  };
  ctx = await open("?type=document", (body) => ({ ok: true, found: true, valid: true,
    status: "valid", document: PROJECT_DOC }));
  doc = ctx.doc;
  check(doc.querySelector("[data-verify-kind]").value === "document", "ссылка на проверку PDF выбирает тип «документ»");
  doc.getElementById("verify-number").value = PROJECT_DOC.number;
  doc.getElementById("verify-code").value = "ABCD2345EF";
  doc.querySelector("[data-verify-form]").dispatchEvent(new ctx.win.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const docResult = doc.querySelector("[data-verify-result]");
  check(/Запись подтверждена/.test(docResult.textContent), "действующий PDF показан как найденный и целый");
  check(docResult.textContent.indexOf(PROJECT_DOC.title) !== -1 && docResult.textContent.indexOf(PROJECT_DOC.ownerName) !== -1,
    "результат показывает название и владельца по правильному секретному коду");
  check(/Срок[\s\S]*11 ноября 2027/.test(docResult.textContent), "результат показывает срок документа");
  check(/не удостоверяет внешние подписи/.test(docResult.textContent), "публичная проверка PDF не обещает юридической силы подписи");
  check(!docResult.querySelector("a[download], button[data-verify-print]"), "публичная проверка PDF не предлагает скачать или распечатать файл");
  check(!ctx.errors.length, "проверка документа работает без ошибок интерфейса", ctx.errors.slice(0, 2));
  ctx.dom.window.close();

  ctx = await open("?type=document", (body) => ({ ok: true, found: true, valid: false,
    status: "expired", document: Object.assign({}, PROJECT_DOC, { expiresAt: "2020-11-11T00:00:00Z" }) }));
  doc = ctx.doc;
  doc.getElementById("verify-number").value = PROJECT_DOC.number;
  doc.getElementById("verify-code").value = "ABCD2345EF";
  doc.querySelector("[data-verify-form]").dispatchEvent(new ctx.win.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const expiredResult = doc.querySelector("[data-verify-result]");
  check(/Срок истёк/.test(expiredResult.textContent) && !/Отозван/.test(expiredResult.textContent),
    "истёкший документ показан отдельно от отзыва");
  check(/указанный в документе срок закончился/.test(expiredResult.textContent),
    "проверка поясняет, что срок документа закончился");
  ctx.dom.window.close();

  check(PRINT_CSS.indexOf('body[data-page="verify"] {\n    display: none !important;') !== -1,
    "печать публичной страницы полностью отключена в print CSS");

  console.log("\n=== ИТОГ ===");
  console.log("проверок пройдено:", okCount);
  if (problems.length) { console.log("проблем:", problems.length); process.exit(1); }
  console.log("все проверки пройдены");
})();
