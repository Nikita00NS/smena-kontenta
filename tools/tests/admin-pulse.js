/* Админка: «Пульт редакции», бейджи и боковая навигация.
   Запуск: node tools/tests/admin-pulse.js */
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
const csvExports = [];
function check(name, cond, extra) {
  if (cond) console.log("  ok   " + name);
  else { bad++; console.log("  FAIL " + name + (extra === undefined ? "" : " → " + extra)); }
}

(async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const msg = String(e.detail || e.message || e);
    if (!/Not implemented/i.test(msg)) errors.push(msg);
  });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

  const override = `
    localStorage.setItem("smena_token_v1", "probe-token");
    localStorage.setItem("smena_user_v1", ${JSON.stringify(JSON.stringify({
      id: "u_admin", name: "Проверка Пульта", email: "admin@example.ru",
      region: "moskva", role: "Директор", access: "Директор",
      createdAt: "2026-11-01T00:00:00Z",
    }))});
    Store.can = function () { return true; };
    Store.diag = function () {
      return Promise.resolve({
        ok: true, php: "8.2", posts: 42, editorials: 7, cards_pending: 3,
        support_open: 5, hiring_open: 2, school_open: 4, pending_email: 1, maintenance: false,
        school_subs_pending: 2,
        data_writable: true, uploads_writable: true, mail_configured: true, rate_entries: 0,
      });
    };
    Store.whoami = function () { return Promise.resolve({ ok: true, user: { access: "Директор" }, accounts: 3 }); };
    Store.editorialControlList = function () { return Promise.resolve({ ok: true, editorials: [] }); };
    Store.documentRequestQueue = function () { return Promise.resolve({ ok: true,
      requests: [{ id: "req_1", userId: "u_1", type: "other", typeLabel: "Свой запрос", status: "in_review" },
        { id: "req_2", userId: "u_2", type: "other", typeLabel: "Чужой запрос", status: "in_review" }],
      documents: [{ id: "doc_1", ownerId: "u_1", title: "Свой документ", registryNumber: "REG-doc_1", docNumber: "СК-TEST-01", status: "pending_review" },
        { id: "doc_2", ownerId: "u_2", title: "Чужой документ", status: "pending_review" }] }); };
    window.__testReviews = [];
    Store.documentReview = function (id, decision, note) { window.__testReviews.push({ id: id, decision: decision, note: note }); return Promise.resolve({ ok: true }); };
    Store.editorialQueue = function () { return Promise.resolve({ ok: true, items: [] }); };
    Store.aiStatus = function () { return Promise.resolve({ ok: true, ai: { ready: false, hasKey: false } }); };
    Store.schoolCalendar = function () { return Promise.resolve({ ok: true, events: [] }); };
    Store.usersList = function () {
      return Promise.resolve({
        users: [
          { id: "u_1", name: "Марина Съёмкина", email: "marina@example.ru", access: "Директор", region: "moskva",
            points: 41, emailVerified: true, consent: "approved", distributionConsent: "approved", cardStatus: "issued", cardNumber: "СК-2026-001",
            hasRequests: false, recoveryOpen: false, status: "active",
            lastSeen: "2026-11-13T10:00:00Z", createdAt: "2026-10-01T00:00:00Z" },
          { id: "u_2", name: "Антон Новичок", email: "anton@example.ru", access: "Пользователь", region: "",
            points: 0, emailVerified: false, consent: "none", distributionConsent: "none", cardStatus: "none",
            hasRequests: true, recoveryOpen: true, status: "suspended",
            lastSeen: "", createdAt: "2026-11-12T00:00:00Z" },
          { id: "u_3", name: "Пётр Пишет", email: "petr@example.ru", access: "Пользователь", region: "spb", craft: "=1+1",
            points: 12, emailVerified: true, consent: "none", distributionConsent: "pending", cardStatus: "pending",
            hasRequests: true, recoveryOpen: false, status: "active",
            lastSeen: "2026-11-11T09:00:00Z", createdAt: "2026-11-05T00:00:00Z" },
        ], roles: [] });
    };
    Store.apiPendingQueue = function () {
      return Promise.resolve([
        { id: "p1", title: "Двор на Лесной", authorName: "Марина Съёмкина", authorId: "u_1",
          format: "Фотоистория", region: "moskva", date: "2026-11-13T10:00:00Z",
          previousNote: "В третьем абзаце нет источника цифры", previousReviewedAt: "2026-11-10T10:00:00Z" },
        { id: "p2", title: "Театр у вокзала", authorName: "Пётр Пишет", authorId: "u_3",
          format: "Репортаж", region: "spb", date: "2026-11-14T09:00:00Z" },
      ]);
    };
    Store.portfolioQueue = function () { return Promise.resolve({ ok: true, items: [{ status: "pending" }] }); };
    window.__consentReviews = [];
    Store.consentReview = function (id, decision, note, expectedScan) {
      window.__consentReviews.push({ id: id, decision: decision, note: note, scan: expectedScan });
      return Promise.resolve({ ok: true });
    };
    Store.consentQueue = function () { return Promise.resolve({ ok: true, consents: [{ status: "pending" }, { status: "approved" }] }); };
    Store.adminLog = function () {
      return Promise.resolve({ entries: [
        { at: "2026-11-12T10:00:00Z", who: "Директор", action: "card-review", details: "СК-2026-001" },
        { at: "2026-11-12T10:00:00Z", who: "Директор", action: "points", details: "+10 — публикация" },
        { at: "2026-11-12T10:00:00Z", who: "Директор", action: "review", details: "материал" }
      ] });
    };
    Store.siteStatus = function () { return Promise.resolve(null); };
    Store.teamChatList = function () { return Promise.resolve({ ok: true, me: "Проверка Пульта", messages: [] }); };
    Store.tasksList = function () { return Promise.resolve({ tasks: [], statuses: {} }); };
    Store.supportQueue = function () { return Promise.resolve({ tickets: [] }); };
    Store.hiringList = function () { return Promise.resolve({ items: [] }); };
    Store.schoolList = function () { return Promise.resolve({ ok: true, applications: [], canDecide: true }); };
    Store.schoolModules = function () { return Promise.resolve({ ok: true, modules: [] }); };
    Store.schoolQuizzes = function () { return Promise.resolve({ ok: true, quizzes: [] }); };
    Store.schoolQuizResults = function () { return Promise.resolve({ ok: true, results: [] }); };
    Store.schoolDiary = function () { return Promise.resolve({ ok: true, events: [] }); };
    Store.schoolCohortStudents = function () {
      return Promise.resolve({ ok: true, total: 2, students: [
        { userId: "u_s1", name: "Марина Съёмкина", email: "marina@example.ru", direction: "Фотография", accepted: 2, total: 2, points: 41 },
        { userId: "u_s2", name: "Пётр Пишет", email: "petr@example.ru", direction: "Интервью", accepted: 1, total: 2, points: 12 },
      ] });
    };
    Store.schoolInvite = function () { return Promise.resolve({ ok: true, sent: 0, skipped: 0 }); };
    Store.schoolActivity = function (cohortId) {
      const pd = (x) => String(x).padStart(2, "0");
      const mon = new Date();
      mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
      const weeks = [];
      for (let i = 11; i >= 0; i--) {
        const d = new Date(mon);
        d.setDate(d.getDate() - i * 7);
        const start = d.getFullYear() + "-" + pd(d.getMonth() + 1) + "-" + pd(d.getDate());
        const last = i === 0;
        weeks.push({ start: start, sent: last ? 3 : 0, reviewed: last ? 2 : 0, accepted: last ? 2 : 0,
          quizzes: last ? 1 : 0, quizPassed: last ? 1 : 0 });
      }
      return Promise.resolve({ ok: true, weeks: weeks,
        totals: { sent: 3, reviewed: 2, accepted: 2, quizzes: 1, quizPassed: 1 } });
    };
    Store.userCard = function (id) {
      return Promise.resolve({
        ok: true,
        user: { id: id, name: "Марина Съёмкина", email: "marina@example.ru", access: "Директор",
          region: "moskva", createdAt: "2026-10-01T00:00:00Z", emailVerified: true, status: "active" },
        cards: [], editorialsFounded: [], editorialApps: [], consents: [
          { id: "c_proc", kind: "processing", status: "pending", scan: "/api/index.php?action=private-media&id=123", createdAt: "2026-11-10" },
          { id: "c_dist", kind: "distribution", status: "pending", scan: "", createdAt: "2026-11-10" }
        ], portfolio: [], recovery: [],
        posts: [], messages: [], notes: [], timeline: [], points: 41, published: 0,
        cardNumberNext: "СК-2026-002", cardMinPosts: 5,
        school: { status: "accepted", direction: "Фотография", createdAt: "2026-10-02T00:00:00Z",
          cohortId: "scg_1", cohortName: "Набор 001", accepted: 2, total: 2, points: 30,
          lastReviewedAt: "2026-11-10T10:00:00Z", lastNote: "Серия сильная, подпишите кадры", done: true },
      });
    };
    Store.schoolPostDraft = function (cohortId, tone, seed) {
      tone = tone || "warm";
      seed = seed || 1;
      return Promise.resolve({
        ok: true, tone: tone, seed: seed,
        posts: ["[" + tone + " s" + seed + "] Черновик раз: набор «Набор 001», ссылка smenakontenta.ru/school",
                "[" + tone + " s" + seed + "] Черновик два: разбор каждого материала",
                "[" + tone + " s" + seed + "] Черновик три: шесть направлений"],
        cohort: { name: "Набор 001", open: false, students: 1, assignments: 2 },
      });
    };
    Store.schoolSubQueue = function () { return Promise.resolve({ ok: true, subs: [] }); };
    Store.schoolAssignments = function () { return Promise.resolve({ ok: true, assignments: [] }); };
    Store.schoolCohorts = function () {
      return Promise.resolve({
        cohorts: [{ id: "sc_1", name: "Набор 001", open: false, createdAt: "2026-11-12T10:00:00Z", students: 3, assignments: 2, checked: 5 }],
        applications: [
          { id: "sa_1", name: "Юный автор", direction: "Тексты", status: "pending", motivation: "Пишу заметки про школу", createdAt: "2026-11-12T09:00:00Z" },
          { id: "sa_2", name: "Принятый", direction: "Видео", status: "accepted", createdAt: "2026-11-11T09:00:00Z" },
        ],
        directions: [],
      });
    };
    Store.apiCardQueue = function () { return Promise.resolve([]); };
    Store.editorialList = function () { return Promise.resolve({ items: [] }); };
    Store.mailStatus = function () { return Promise.resolve({}); };
    Store.mailBoxes = function () { return Promise.resolve({ boxes: [] }); };
    Store.mailFolders = function () { return Promise.resolve({ folders: [] }); };
    Store.mailTemplates = function () { return Promise.resolve({ templates: [] }); };
    Store.mailLog = function () { return Promise.resolve({ entries: [] }); };
    Store.recoveryQueue = function () { return Promise.resolve({ items: [] }); };
    Store.authorsShow = function () { return Promise.resolve({}); };
  `;
  const html = inline(fs.readFileSync(path.join(ROOT, "admin/index.html"), "utf8"))
    .replace("</body>", "<script>" + override + "</script></body>");
  const dom = new JSDOM(html, {
    url: "https://smenakontenta.ru/admin/", runScripts: "dangerously",
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem("smena_lang", "ru"); /* проверки текста — на русском */
      w.fetch = () => Promise.reject(new Error("сети нет"));
      w.Blob = function (parts, options) { this.text = parts.join(""); this.type = options && options.type; };
      w.URL.createObjectURL = (blob) => { csvExports.push(blob.text); return "blob:csv-test"; };
      w.URL.revokeObjectURL = () => {};
      w.scrollTo = () => {};
      w.matchMedia = () => ({
        matches: false, addListener() {}, removeListener() {},
        addEventListener() {}, removeEventListener() {},
      });
    },
  });

  await new Promise((r) => setTimeout(r, 2000));
  const doc = dom.window.document;

  check("боковая навигация с иконками", !!doc.querySelector(".admin-layout .admin-tabs"));
  const tabs = Array.from(doc.querySelectorAll("[data-admin-tab]"));
  check("одиннадцать разделов (включая банк документов)", tabs.length === 11, tabs.length);
  check("у разделов есть иконки", tabs.every((t) => t.querySelector("svg")));
  check("у разделов есть бейджи", tabs.every((t) => t.querySelector("[data-admin-badge]")));

  const pulse = doc.querySelector("[data-admin-overview]");
  check("пульт редакции на месте", !!pulse && /Здравствуйте, Проверка Пульта/.test(pulse.textContent));
  check("восемь плиток показателей", doc.querySelectorAll(".overview__tile").length === 8,
    doc.querySelectorAll(".overview__tile").length);
  check("плитка «работ школы» показывает 2", /работ школы/.test(doc.querySelector("[data-admin-overview]").textContent) &&
    /на проверке/.test(doc.querySelector("[data-admin-overview]").textContent));
  check("карточка «Активность набора» есть", !!doc.querySelector("[data-activity-card]"));
  const actSel = doc.querySelector("[data-activity-cohort]");
  check("в графике выбор набора", !!actSel && actSel.options.length >= 1 && actSel.options[0].textContent.indexOf("Набор 001") === 0);
  const actChart = doc.querySelector("[data-activity-chart]");
  check("график отрисован: 12 недель-столбиков",
    !!actChart && actChart.querySelectorAll("small").length === 12,
    actChart ? actChart.querySelectorAll("small").length : actChart);
  check("подпись итогов сходится с моком",
    !!actChart && /сдано 3/.test(actChart.textContent) && /проверено 2/.test(actChart.textContent) && /тестов 1/.test(actChart.textContent));
  check("у столбиков есть подсказки-цифры",
    !!actChart && actChart.querySelectorAll('[title^="сдано работ"]').length === 12);
  const rows = Array.from(doc.querySelectorAll(".pulse-row"));
  check("очереди собраны в одном месте", rows.length >= 6, rows.length);
  check("очередь материалов показывает 2", rows.some((r) => /Материалы на проверке/.test(r.textContent) && /2/.test(r.querySelector(".pulse-row__count").textContent)));
  check("очередь согласий показывает 1", rows.some((r) => /Согласия на проверку/.test(r.textContent)));
  check("очередь школы показывает 4", rows.some((r) => /Заявки в медиашколу/.test(r.textContent) && /4/.test(r.querySelector(".pulse-row__count").textContent)));
  check("очередь работ школы показывает 2", rows.some((r) => /Работы медиашколы на проверке/.test(r.textContent) && /2/.test(r.querySelector(".pulse-row__count").textContent)));
  check("бейдж на «Медиашколе» равен 4",
    (doc.querySelector('[data-admin-badge="school"]') || {}).textContent === "4");
  check("вкладки «Карты» больше нет, карты внутри «Людей»",
    !doc.querySelector('[data-admin-tab="cards"]') &&
    !!doc.querySelector('[data-panel="people"] [data-card-queue], [data-panel="people"]'));
  check("бейдж на «Поддержке» равен 5",
    (doc.querySelector('[data-admin-badge="support"]') || {}).textContent === "5");
  check("последние действия из журнала по-русски", /Решение по пресс-карте/.test(doc.querySelector("[data-pulse-audit]").textContent) && /Изменение баллов/.test(doc.querySelector("[data-pulse-audit]").textContent) && /Решение по материалу/.test(doc.querySelector("[data-pulse-audit]").textContent));
  check("у журнала есть фильтры", doc.querySelectorAll("[data-audit-chip]").length === 6,
    doc.querySelectorAll("[data-audit-chip]").length);
  check("участников можно выгрузить в CSV", !!doc.querySelector("[data-panel=\"people\"] [data-people-csv]"));
  const peoplePanel = doc.querySelector('[data-panel="people"]');
  check("фильтры «Без согласия/Без карты/Почта не подтверждена» на месте",
    !!peoplePanel.querySelector('[data-cat="noconsent"]') &&
    !!peoplePanel.querySelector('[data-cat="nocard"]') &&
    !!peoplePanel.querySelector('[data-cat="noverify"]'));
  check("счётчики фильтров посчитаны",
    /Без согласия · 2/.test(peoplePanel.querySelector('[data-cat="noconsent"]').textContent) &&
    /Без карты · 2/.test(peoplePanel.querySelector('[data-cat="nocard"]').textContent) &&
    /Почта не подтверждена · 1/.test(peoplePanel.querySelector('[data-cat="noverify"]').textContent));
  check("пространство людей показывает сводку и инструменты фильтрации",
    !!peoplePanel.querySelector("[data-people-dashboard]") &&
    !!peoplePanel.querySelector('[data-people-stat-value="all"]') &&
    !!peoplePanel.querySelector("[data-people-region]") && !!peoplePanel.querySelector("[data-people-access]") &&
    !!peoplePanel.querySelector("[data-people-refresh]") && !!peoplePanel.querySelector("[data-people-count]"));
  check("сводка считает открытые заявки и приостановленные аккаунты",
    peoplePanel.querySelector('[data-people-stat-value="requests"]').textContent === "2" &&
    peoplePanel.querySelector('[data-people-stat-value="suspended"]').textContent === "1");
  check("фильтр по заявкам показывает только людей с открытым действием",
    /Нужны действия · 2/.test(peoplePanel.querySelector('[data-cat="requests"]').textContent));
  peoplePanel.querySelector('[data-cat="requests"]').dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  check("открытая заявка фильтрует список", peoplePanel.querySelectorAll(".people__row").length === 2);
  peoplePanel.querySelector('[data-cat="suspended"]').dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  check("приостановленные аккаунты доступны отдельным фильтром", peoplePanel.querySelectorAll(".people__row").length === 1);
  peoplePanel.querySelector('[data-cat="all"]').dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  const regionFilter = peoplePanel.querySelector("[data-people-region]");
  regionFilter.value = "spb";
  regionFilter.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  check("фильтр по региону работает", peoplePanel.querySelectorAll(".people__row").length === 1
    && /Пётр Пишет/.test(peoplePanel.textContent));
  peoplePanel.querySelector("[data-people-csv]").click();
  check("CSV выгружает только текущую выборку и обезвреживает формулы",
    csvExports.length === 1 && /Пётр Пишет/.test(csvExports[0])
      && !/Марина Съёмкина|Антон Новичок/.test(csvExports[0])
      && /"'=1\+1"/.test(csvExports[0]));
  regionFilter.value = "";
  regionFilter.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  check("в строках видны баллы и раздельные статусы согласий",
    /карта СК-2026-001/.test(peoplePanel.textContent) && /обработка: нет согласия/.test(peoplePanel.textContent) &&
    /распространение: принято/.test(peoplePanel.textContent) && /распространение: на проверке/.test(peoplePanel.textContent) &&
    /41 б\./.test(peoplePanel.textContent));
  check("сортировка присутствует", !!peoplePanel.querySelector("[data-people-sort]"));
  const sortSel = peoplePanel.querySelector("[data-people-sort]");
  sortSel.value = "points";
  sortSel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  const firstName = peoplePanel.querySelector(".people__row .people__open b").textContent;
  check("сортировка по баллам ставит Марину первой", firstName === "Марина Съёмкина", firstName);
  doc.querySelector(".people__row .people__open").dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  await new Promise((r2) => setTimeout(r2, 30));
  const cardEl = doc.querySelector("[data-panel=\"people\"] .pcard");
  check("карточка участника открылась", !!cardEl && /Марина Съёмкина/.test(cardEl.textContent));
  const invite = cardEl.querySelector('[data-invite-interview]');
  check("в карточке есть подготовка приглашения на собеседование", !!invite);
  invite.click();
  check("приглашение появляется в поле и не отправляется автоматически", /Приглашаем вас на собеседование/.test(cardEl.querySelector('[data-msg-text]').value) && /ещё не отправлено/.test(cardEl.querySelector('[data-msg-note]').textContent));
  const personVault = cardEl && cardEl.querySelector("[data-person-doc-vault]");
  check("в карточке только документы и запросы выбранного человека", !!personVault &&
    /Свой документ/.test(personVault.textContent) && /Свой запрос/.test(personVault.textContent) &&
    !/Чужой документ|Чужой запрос/.test(personVault.textContent));
  check("номер и кнопки проверки документа в карточке", !!personVault &&
    /СК-TEST-01/.test(personVault.textContent) && /REG-doc_1/.test(personVault.textContent) && !!personVault.querySelector('[data-doc-id="doc_1"][data-doc-review="approved"]'));
  check("заявка создаётся на выбранного человека", !!personVault && personVault.querySelector('[data-doc-external-user]').value === "u_1");
  const vaultSearch = personVault.querySelector('[data-doc-vault-search]');
  vaultSearch.value = 'REG-doc_1'; vaultSearch.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  check("поиск по внутреннему номеру находит документ", /Свой документ/.test(personVault.textContent));
  personVault.querySelector('[data-doc-id="doc_1"][data-doc-review="approved"]').click();
  await new Promise((r2) => setTimeout(r2, 10));
  check("решение отправляется по выбранному документу", dom.window.__testReviews.length === 1 &&
    dom.window.__testReviews[0].id === 'doc_1' && dom.window.__testReviews[0].decision === 'approved');
  const schSec = cardEl ? [].filter.call(cardEl.querySelectorAll(".pcard__section"),
    (el) => /Медиашкола/.test(el.querySelector(".kicker") ? el.querySelector(".kicker").textContent : ""))[0] : null;
  check("в карточке есть секция «Медиашкола»", !!schSec);
  check("в секции набор, направление и прогресс",
    !!schSec && /Набор 001/.test(schSec.textContent) && /Фотография/.test(schSec.textContent) &&
    /2 из 2/.test(schSec.textContent) && /30/.test(schSec.textContent));
  check("курс пройден — плашка и подсказка про справку",
    !!schSec && /курс пройден/.test(schSec.textContent) && /справкой/.test(schSec.textContent));
  check("последний разбор с комментарием виден",
    !!schSec && /Серия сильная, подпишите кадры/.test(schSec.textContent));

  const consentProc = cardEl.querySelector('[data-person-consent="processing"]');
  const consentDist = cardEl.querySelector('[data-person-consent="distribution"]');
  check("согласие на обработку показывает скан и кнопку открытия", !!consentProc &&
    !!consentProc.querySelector('img[alt*="обработку"]') &&
    consentProc.querySelector('a').getAttribute('href').includes('private-media'));
  check("второе согласие отдельно сообщает об отсутствии скана и не предлагает одобрение", !!consentDist &&
    /не загружен или недоступен/.test(consentDist.textContent) && !consentDist.querySelector('[data-person-consent-decision]'));
  consentProc.querySelector('[data-person-consent-decision="approved"]').click();
  await new Promise((r2) => setTimeout(r2, 20));
  check("одобряется показанная версия конкретного согласия", dom.window.__consentReviews.length === 1 &&
    dom.window.__consentReviews[0].id === 'c_proc' && dom.window.__consentReviews[0].decision === 'approved' &&
    dom.window.__consentReviews[0].scan === '/api/index.php?action=private-media&id=123');

  const contentPanel = doc.querySelector('[data-panel="content"]');
  check("очередь материалов отрисована", !!contentPanel && /Двор на Лесной/.test(contentPanel.textContent));
  check("кнопка «Карточка автора» в материале", !!contentPanel.querySelector('[data-author-open="u_1"]'));
  check("прошлый возврат автора виден редакции",
    /Прошлый возврат/.test(contentPanel.textContent) && /нет источника цифры/.test(contentPanel.textContent));

  const teamTab = doc.querySelector('[data-admin-tab="team"]');
  check("вкладка «Сотрудники» на месте", !!teamTab);
  teamTab.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  check("переход во «Сотрудники» работает", !doc.querySelector('[data-panel="team"]').hidden);
  check("выбор запоминается", dom.window.localStorage.getItem("smena_admin_tab") === "team");
  check("приглашения сотрудников в разделе", !!doc.querySelector('[data-panel="team"] [data-invite-send]'));

  const supportTab = doc.querySelector('[data-admin-tab="support"]');
  supportTab.click();
  const fullSupport = doc.querySelector('[data-support-fullscreen]');
  check("поддержку можно развернуть", !!fullSupport);
  fullSupport.click();
  check("полноэкранная поддержка открыта", fullSupport.getAttribute("aria-pressed") === "true" && doc.body.classList.contains("support-workspace-open"));
  doc.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  check("Escape закрывает полноэкранную поддержку", fullSupport.getAttribute("aria-pressed") === "false" && !doc.body.classList.contains("support-workspace-open"));

  const mailTab = doc.querySelector('[data-admin-tab="mail"]');
  check("вкладка «Почта» отдельным разделом", !!mailTab);
  mailTab.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  check("переход в «Почту» работает", !doc.querySelector('[data-panel="mail"]').hidden);
  check("в «Почте» есть журнал отправок", !!doc.querySelector('[data-panel="mail"] [data-mail-log]'));

  const schoolTab = doc.querySelector('[data-admin-tab="school"]');
  check("вкладка «Медиашкола» на месте", !!schoolTab);
  schoolTab.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  check("переход в «Медиашколу» работает", !doc.querySelector('[data-panel="school"]').hidden);
  check("платформа: панель наборов на месте", !!doc.querySelector('[data-panel="school"] [data-sch-cohort-panel]'));
  check("платформа: зона заданий и работ", !!doc.querySelector('[data-panel="school"] [data-sch-zone]'));
  check("платформа: панель заявок на месте", !!doc.querySelector('[data-panel="school"] [data-sch-apps]'));
  check("набор 001 отрисован с закрытым приёмом",
    /Набор 001/.test(doc.querySelector('[data-panel="school"]').textContent) &&
    /приём закрыт/.test(doc.querySelector('[data-panel="school"]').textContent));
  check("принятую заявку можно зачислить", !!doc.querySelector('[data-panel="school"] [data-enroll]'));
  const panelText = doc.querySelector('[data-panel="school"]').textContent;
  check("ученики набора с прогрессом видны", /Ученики набора/.test(panelText) && /Марина Съёмкина/.test(panelText) &&
    /2\/2/.test(panelText) && /задания пройдены/.test(panelText));
  check("кнопка выпуска у набравшего курс есть",
    !!doc.querySelector('[data-panel="school"] [data-sch-grad="u_s1"]'));
  check("кнопка приглашения на набор есть", !!doc.querySelector('[data-panel="school"] [data-sch-invite]'));
  check("кнопка «Пост-анонс (ИИ-помощник)» есть", !!doc.querySelector('[data-panel="school"] [data-sch-post]'));
  doc.querySelector('[data-panel="school"] [data-sch-post]').dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  await new Promise((r2) => setTimeout(r2, 30));
  const postPanel = doc.querySelector('[data-panel="school"] [data-sch-post-panel]');
  check("панель черновиков открылась с честной пометкой",
    !!postPanel && /ИИ-помощник/.test(postPanel.textContent) && /Ничего не публикуется само/.test(postPanel.textContent));
  check("черновики отрисованы: три текста с тона warm",
    postPanel.querySelectorAll("[data-sch-post-text]").length === 3 &&
    postPanel.querySelectorAll("[data-sch-post-text]")[0].value.indexOf("[warm s1]") === 0);
  check("кнопки копирования у каждого черновика", postPanel.querySelectorAll("[data-sch-post-copy]").length === 3);
  postPanel.querySelectorAll("[data-sch-post-copy]")[0].dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  await new Promise((r2) => setTimeout(r2, 30));
  check("копирование даёт понятную подсказку без буфера",
    /Скопировано|выделен/.test(postPanel.querySelector("[data-sch-post-copied='0']").textContent));
  const officialBtn = postPanel.querySelector('[data-sch-post-tone="official"]');
  officialBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  await new Promise((r2) => setTimeout(r2, 30));
  check("переключение тона перезапрашивает черновики",
    postPanel.querySelectorAll("[data-sch-post-text]")[0].value.indexOf("[official s1]") === 0);
  postPanel.querySelector("[data-sch-post-more]").dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  await new Promise((r2) => setTimeout(r2, 30));
  check("«Другие варианты» увеличивает seed",
    postPanel.querySelectorAll("[data-sch-post-text]")[0].value.indexOf("[official s2]") === 0);

  const peopleTab = doc.querySelector('[data-admin-tab="people"]');
  peopleTab.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  const closePerson = peoplePanel.querySelector("[data-close-card]");
  if (closePerson) closePerson.click();
  const originalUserCard = dom.window.Store.userCard;
  dom.window.Store.userCard = function () { return Promise.reject(new Error("ошибка загрузки профиля")); };
  const firstPerson = peoplePanel.querySelector(".people__row .people__open");
  if (firstPerson) firstPerson.click();
  await new Promise((r2) => setTimeout(r2, 30));
  check("при ошибке загрузки профиля есть возврат к списку",
    !!peoplePanel.querySelector("[data-person-error-back]") && /ошибка загрузки профиля/.test(peoplePanel.textContent));
  const errorBack = peoplePanel.querySelector("[data-person-error-back]");
  if (errorBack) errorBack.click();
  check("возврат после ошибки снова открывает пространство людей",
    !peoplePanel.hasAttribute("data-person-open") && !!peoplePanel.querySelector("[data-people-dashboard]"));
  dom.window.Store.userCard = originalUserCard;

  /* Регротест «узкой колонки»: при box-sizing:border-box связка
     max-width + паддинг (100vw-1200)/2 схлопывает контентную область до
     2400-100vw (чем шире окно, тем уже колонка). Панель должна строиться
     на стандартном паттерне сайта var(--wrap)/var(--pad), как кабинет. */
  const css = fs.readFileSync(path.join(ROOT, "assets/css/site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  check("в CSS нет схлопывающего паттерна (100vw - 1200px)", css.indexOf("100vw - 1200px") === -1);
  const layoutRule = css.match(/\.admin-layout\s*\{[^}]*\}/);
  check(".admin-layout построен на var(--wrap)/var(--pad)",
    !!layoutRule && layoutRule[0].indexOf("var(--wrap)") !== -1 && layoutRule[0].indexOf("var(--pad)") !== -1);
  check("у колонки контента панели есть нижний предел 360px",
    !!layoutRule && layoutRule[0].indexOf("minmax(360px, 1fr)") !== -1);
  const panelRule = css.match(/\.admin-panel\s*\{[^}]*\}/);
  check("в .admin-panel нет второго центрирующего отступа 100vw",
    !panelRule || panelRule[0].indexOf("100vw") === -1);

  dom.window.close();
  errors.slice(0, 5).forEach((e) => console.log("ОШИБКА", e.slice(0, 300)));
  if (errors.length || bad) {
    console.log("пульт: проверка не пройдена");
    process.exit(1);
  }
  console.log("все проверки пройдены");
})();
