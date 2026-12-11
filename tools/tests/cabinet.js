/* Кабинет: разделы, фильтр материалов и место пресс-карты.
   Проверяем без сервера — важна разметка и переключение, а не данные.
   Запуск: node tools/tests/cabinet.js */
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..", "..");

function inline(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/g, "")
    .replace(/<script src="([^"]+)"[^>]*><\/script>/g, (m, src) => {
      const file = path.join(ROOT, src.split("?")[0]);
      return fs.existsSync(file) ? "<script>\n" + fs.readFileSync(file, "utf8") + "\n</script>" : "";
    });
}

let bad = 0;
function check(name, cond, extra) {
  if (cond) console.log("  ok   " + name);
  else { bad++; console.log("  FAIL " + name + (extra === undefined ? "" : " → " + extra)); }
}

(async () => {
  const errors = [];
  const bankFixture = {
    ok: true,
    documents: [{ id: "doc_agreement", type: "annual_agreement", title: "Соглашение о тестовом участии",
      status: "issued", filename: "soglashenie.pdf", docNumber: "СК-DOG-TEST", createdAt: "2026-11-01T00:00:00Z",
      expiresAt: "2027-11-01T00:00:00Z", mime: "application/pdf", ext: "pdf", metadata: { formatLabel: "PDF" },
      signers: [{ name: "Участник", method: "email_otp" }], integrityStatus: "file_unchanged", fileUrl: "/api/document-file?id=doc_agreement",
      downloadUrl: "/api/document-file?id=doc_agreement&download=1", verificationAvailable: true },
    { id: "card_record", type: "press_card", source: "card_record", title: "Пресс-карта · СК-2026-0042",
      status: "issued", docNumber: "СК-2026-0042", createdAt: "2026-11-01T00:00:00Z", mime: "application/pdf", ext: "pdf",
      metadata: { cardId: "card-42" }, signers: [], integrityStatus: "card_registry", fileUrl: "", downloadUrl: "", verificationAvailable: true }],
    requests: [], membershipAgreement: { status: "not_signed", frozen: false },
    agreementTerms: { configured: true, version: "test-v1", title: "Условия теста", terms: ["Срок — один год."], approvedAt: "2026-11-01T00:00:00Z" },
    signatureSetup: { configured: true, signers: [] },
  };
  let agreementCodeCalls = 0;
  let agreementSignCalls = 0;
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const msg = String(e.detail || e.message || e);
    if (!/Not implemented/i.test(msg)) errors.push(msg);
  });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

  const dom = new JSDOM(inline(fs.readFileSync(path.join(ROOT, "profile/index.html"), "utf8")), {
    url: "https://smenakontenta.ru/profile/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem("smena_lang", "ru"); /* проверки текста — на русском */
      w.fetch = (url, options) => {
        let request = {};
        try { request = JSON.parse((options && options.body) || "{}"); } catch (e) {}
        let response;
        if (request.action === "document-bank") response = bankFixture;
        else if (request.action === "annual-agreement-code") {
          agreementCodeCalls++;
          response = { ok: true, sent: true, email: "probe@example.ru" };
        } else if (request.action === "annual-agreement-sign") {
          agreementSignCalls++;
          response = { ok: true, membershipAgreement: { status: "active" } };
        } else return Promise.reject(new Error("сети нет"));
        return Promise.resolve({ json: () => Promise.resolve(response) });
      };
      w.scrollTo = () => {};
      w.matchMedia = () => ({
        matches: false, addListener() {}, removeListener() {},
        addEventListener() {}, removeEventListener() {},
      });
      w.localStorage.setItem("smena_token_v1", "probe-token");
      w.localStorage.setItem("smena_user_v1", JSON.stringify({
        id: "u_probe", name: "Проверка Кабинета", email: "probe@example.ru",
        region: "moskva", role: "Автор текстов", access: "Пользователь",
        createdAt: "2026-11-01T00:00:00Z",
      }));
      w.localStorage.setItem("smena_consent_v1", JSON.stringify({ status: "approved", kind: "processing" }));
      w.localStorage.setItem("smena_consent_distribution_v1", JSON.stringify({ status: "approved", kind: "distribution" }));
      w.localStorage.setItem("smena_content_v1", JSON.stringify({
        users: [], teams: [], session: null, settings: null,
        posts: [
          { id: "p1", authorId: "u_probe", title: "Двор", status: "published", format: "Репортаж", region: "moskva", date: "2026-11-05" },
          { id: "p2", authorId: "u_probe", title: "Черновик", status: "draft", format: "Заметка", region: "moskva", date: "2026-11-06" },
        ],
      }));
    },
  });

  await new Promise((r) => setTimeout(r, 1500));
  const doc = dom.window.document;
  const tabs = Array.from(doc.querySelectorAll("[data-cab-tab]"));
  const panels = Array.from(doc.querySelectorAll("[data-cab-panel]"));
  const ids = tabs.map((t) => t.getAttribute("data-cab-tab"));

  check("восемь разделов кабинета", tabs.length === 8 && panels.length === 8, ids.join(","));
  check("порядок разделов", ids.join(",") === "overview,posts,card,documents,progress,school,team,settings", ids.join(","));
  check("банк документов доступен отдельной вкладкой", !!doc.querySelector('[data-cab-panel="documents"] [data-documents-cabinet]'));
  doc.querySelector('[data-cab-tab="documents"]').dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 60));
  const documentsPanel = doc.querySelector('[data-cab-panel="documents"]');
  const documentsBox = documentsPanel.querySelector("[data-documents-cabinet]");
  check("банк участника показывает документ и его формат", /Соглашение о тестовом участии/.test(documentsBox.textContent) && /Формат: PDF/.test(documentsBox.textContent));
  check("в карточке личного документа указан годовой срок", /Срок действия до: 1 ноября 2027/.test(documentsBox.textContent));
  const cardDocument = Array.from(documentsBox.querySelectorAll(".doc-vault-card")).find((item) => /СК-2026-0042/.test(item.textContent));
  check("печатная карта остаётся у редакции, пользователь видит запись и онлайн-проверку",
    !!cardDocument && /печатный PDF хранится у редакции/i.test(cardDocument.textContent) &&
      !cardDocument.querySelector('a[href*="document-file"]') && !!cardDocument.querySelector('a[href="/verify#verify"]'));
  const agreementAck = documentsBox.querySelector("[data-agreement-ack]");
  const agreementCodeButton = documentsBox.querySelector("[data-agreement-code]");
  agreementCodeButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  const agreementNote = documentsBox.querySelector("[data-agreement-status]");
  check("код соглашения не запрашивается без подтверждения прочтения", agreementCodeCalls === 0 && /подтвердите/i.test(agreementNote.textContent));
  agreementAck.checked = true;
  agreementAck.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  agreementCodeButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  check("после подтверждения прочтения UI запрашивает код на почту", agreementCodeCalls === 1 && /Код отправлен/.test(agreementNote.textContent));
  const agreementForm = documentsBox.querySelector("[data-agreement-form]");
  documentsBox.querySelector("[data-agreement-code-input]").value = "123456";
  agreementForm.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 30));
  check("код из письма отправляется серверу только после явного подтверждения", agreementSignCalls === 1);
  check("виден ровно один раздел", panels.filter((p) => !p.hidden).length === 1);
  check("выбранный раздел помечен для скринридера",
    tabs.filter((t) => t.getAttribute("aria-selected") === "true").length === 1);

  const cardTab = doc.querySelector('[data-cab-tab="card"]');
  cardTab.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  const cardPanel = doc.querySelector('[data-cab-panel="card"]');
  check("переход в раздел карты", !cardPanel.hidden && doc.querySelector('[data-cab-panel="overview"]').hidden);
  check("адрес хранит раздел", dom.window.location.hash === "#card", dom.window.location.hash);
  check("статус карты внутри раздела", !!cardPanel.querySelector("[data-profile-card]"));
  check("заявка на карту внутри раздела", !!cardPanel.querySelector("[data-card-app-host]"));
  check("заявка не в конце страницы", !doc.querySelector(".profile-settings [data-card-app]"));

  const settings = doc.querySelector('[data-cab-panel="settings"]');
  check("настройки и безопасность вместе",
    !!settings.querySelector("[data-profile-form]") && !!settings.querySelector("[data-twofa-card]") &&
    !!settings.querySelector("[data-danger-zone]") && !!settings.querySelector("[data-recovery-card]"));
  check("письма редакции в «Редакции и задачи»", !!doc.querySelector('[data-cab-panel="team"] [data-inbox]'));
  check("отдельной вкладки «Почта» больше нет", !doc.querySelector('[data-cab-tab="mail"]'));
  check("редакция и задачи вместе",
    !!doc.querySelector('[data-cab-panel="team"] [data-my-editorial]') &&
    !!doc.querySelector('[data-cab-panel="team"] [data-tasks-cabinet]'));
  check("баллы и портфолио вместе",
    !!doc.querySelector('[data-cab-panel="progress"] [data-profile-points]') &&
    !!doc.querySelector('[data-cab-panel="progress"] [data-portfolio-form]'));

  const overview = doc.querySelector('[data-cab-panel="overview"]');
  check("принятые согласия не занимают обзор", !overview.querySelector("[data-consent-card]"));
  check("принятые согласия доступны в документах", documentsPanel.querySelectorAll("[data-consent-card]").length === 2);
  check("медиашкола в отдельном разделе", !!doc.querySelector('[data-cab-panel="school"] [data-school-host]') && !overview.querySelector("[data-school-host]"));
  check("блок редакции не в обзоре", !!doc.querySelector('[data-cab-panel="team"] [data-profile-editorial]') && !overview.querySelector("[data-profile-editorial]"));
  check("есть график материалов", overview.querySelectorAll(".cab-activity__row").length === 4);
  check("при ошибке сервера статус карты не выдуман", /Не удалось загрузить статус/.test(overview.querySelector('[data-overview-next]').textContent));

  /* следующий шаг и плитки */
  check("есть подсказка следующего шага", !!doc.querySelector(".next-step h2"));
  check("четыре плитки показателей", doc.querySelectorAll(".cab-kpi__item").length === 4);

  /* фильтр материалов */
  doc.querySelector('[data-cab-tab="posts"]').dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  const rows = Array.from(doc.querySelectorAll("[data-post-status]"));
  check("материалы размечены статусом", rows.length >= 2, rows.length);
  const draftFilter = doc.querySelector('[data-post-filter="draft"]');
  draftFilter.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  const visible = rows.filter((r) => !r.hidden);
  check("фильтр по статусу работает", visible.length === 1 && visible[0].getAttribute("data-post-status") === "draft",
    visible.map((r) => r.getAttribute("data-post-status")).join(","));
  doc.querySelector('[data-post-filter=""]').dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  check("сброс фильтра возвращает все материалы", rows.filter((r) => !r.hidden).length === rows.length);

  dom.window.close();
  errors.slice(0, 5).forEach((e) => console.log("ОШИБКА", e.slice(0, 300)));
  if (errors.length || bad) {
    console.log("кабинет: проверка не пройдена");
    process.exit(1);
  }
  console.log("все проверки пройдены");
})();
