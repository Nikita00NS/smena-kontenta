/* Кабинет автора: карта остаётся экранной справкой, физическую печать делает редакция.
   Проверяем раздельные даты одобрения и фактической передачи, а также отсутствие
   кнопок скачивания карты и акта у владельца.
   Запуск: node tools/tests/card-document.js */
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..", "..");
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
  id: "c_probe",
  userId: "u_probe",
  status: "issued",
  number: "СК-2026-0042",
  verifyCode: "ABCD2345",
  authorName: "Проверка Карты",
  authorRegion: "moskva",
  authorRole: "Автор текстов",
  approvedAt: "2026-11-01T00:00:00Z",
  issuedAt: "2026-11-01T00:00:00Z",
  handedOverAt: "",
  handedOverPlace: "",
  validUntil: "2027-11-01T00:00:00Z",
  createdAt: "2026-10-20T00:00:00Z",
  decidedAt: "2026-11-01T00:00:00Z",
  delivery: { method: "personal" },
  issuePlace: "Москва, редакция",
  dispatch: { tracking: "", sentAt: "" },
  posts: [],
  history: [],
};

(async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const msg = String(e.detail || e.message || e);
    if (!/Not implemented/i.test(msg)) errors.push(msg);
  });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

  let html = inline(fs.readFileSync(path.join(ROOT, "profile/index.html"), "utf8"));
  const override = `<script>
    Store.apiCardStatus = function () {
      return Promise.resolve({ ok: true, current: ${JSON.stringify(CARD)}, requests: [${JSON.stringify(CARD)}],
        minPosts: 5, published: 5, byRole: false, canApply: false });
    };
    Store.apiMyPosts = function () { return Promise.resolve([]); };
  </script>`;
  html = html.replace(/<script>\n\/\* =+\n   СМЕНА КОНТЕНТА — логика/, override + "\n<script>\n/* ============================================================================\n   СМЕНА КОНТЕНТА — логика");
  if (html.indexOf("Store.apiCardStatus = function") === -1) {
    const idx = html.lastIndexOf("<script>");
    html = html.slice(0, idx) + override + html.slice(idx);
  }

  const dom = new JSDOM(html, {
    url: "https://smenakontenta.ru/profile/",
    runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem("smena_lang", "ru");
      w.scrollTo = () => {};
      w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      w.localStorage.setItem("smena_token_v1", "probe-token");
      w.localStorage.setItem("smena_user_v1", JSON.stringify({
        id: "u_probe", name: "Проверка Карты", email: "probe@example.ru",
        region: "moskva", role: "Автор текстов", access: "Пользователь",
      }));
      w.localStorage.setItem("smena_consent_v1", JSON.stringify({ status: "approved", kind: "processing" }));
      w.localStorage.setItem("smena_consent_distribution_v1", JSON.stringify({ status: "approved", kind: "distribution" }));
      w.fetch = () => Promise.resolve({ json: () => Promise.resolve({ ok: false, offline: true, error: "Нет связи с сервером." }) });
    },
  });

  await new Promise((r) => setTimeout(r, 1600));
  const doc = dom.window.document;
  const box = doc.querySelector("[data-profile-card]");
  check(!errors.length, "кабинет с действующей картой открывается без ошибок", errors.slice(0, 3));
  check(!!box && /СК-2026-0042/.test(box.textContent), "номер действующей карты показан");
  const overview = doc.querySelector('[data-cab-panel="overview"]');
  check(/Ваша пресс-карта действует/.test(overview.querySelector('[data-overview-next]').textContent), "обзор учитывает выданную карту");
  check(/Действует/i.test(overview.querySelector('[data-overview-card-kpi]').textContent), "плитка показывает статус карты", overview.querySelector('[data-overview-card-kpi]').textContent);
  check(!box.querySelector('.pcard-steps'), "выданной карте не показывают путь к получению");
  check(doc.querySelector('[data-card-app]').hidden, "заявка скрыта для выданной карты");
  check(/Заявка одобрена/.test(box.textContent) && /1 ноября 2026/.test(box.textContent),
    "в кабинете показана дата одобрения заявки");
  check(/Фактическая передача/.test(box.textContent) && /не отмечена/.test(box.textContent),
    "одобрение не выдаётся за фактическое вручение");
  check(/Личное вручение редакцией ещё не отмечено/.test(box.textContent),
    "статус личной передачи отображается отдельно");
  const verify = box && box.querySelector('a[href^="/verify#"]');
  check(!!verify && /n=/.test(verify.getAttribute("href")) && /c=ABCD2345/.test(verify.getAttribute("href")),
    "автору доступна ссылка на онлайн-проверку с кодом во фрагменте URL");
  check(!!verify && verify.getAttribute("href").indexOf("?") === -1,
    "код проверки не попадает в query URL");
  check(!box.querySelector("[data-card-pdf], [data-card-act], a[download]"),
    "в кабинете нет скачивания PDF карты или акта");
  check(!Array.from(box.querySelectorAll("button, a")).some((el) => /печать карты|акт передачи|скачать pdf/i.test(el.textContent)),
    "в кабинете нет действий печати карты");
  check(/PDF карты здесь не выдаётся/.test(box.textContent),
    "кабинет поясняет, что печатный файл остаётся у редакции");
  dom.window.close();

  console.log("\n=== ИТОГ ===");
  console.log("проверок пройдено:", okCount);
  if (problems.length) { console.log("проблем:", problems.length); process.exit(1); }
  console.log("все проверки пройдены");
})();
