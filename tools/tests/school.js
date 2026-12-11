/* Медиашкола: форма на странице, статус в кабинете.
   Запуск: node tools/tests/school.js */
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

function makeDom(page, override, hash) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const msg = String(e.detail || e.message || e);
    if (!/Not implemented/i.test(msg)) errors.push(msg);
  });
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const html = inline(fs.readFileSync(path.join(ROOT, page), "utf8"))
    .replace("</body>", "<script>" + override + "</script></body>");
  const dom = new JSDOM(html, {
    url: "https://smenakontenta.ru" + page.replace("/index.html", "/") + (hash || ""),
    runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem("smena_lang", "ru"); /* проверки текста — на русском */
      w.fetch = () => Promise.reject(new Error("сети нет"));
      w.scrollTo = () => {};
      w.matchMedia = () => ({
        matches: false, addListener() {}, removeListener() {},
        addEventListener() {}, removeEventListener() {},
      });
    },
  });
  return { dom, errors };
}

const BASE = `
  localStorage.removeItem("smena_token_v1");
  localStorage.removeItem("smena_user_v1");
  var applied = null;
  var schApp = null;
  Store.schoolMine = function () { return Promise.resolve({ ok: true, application: schApp, directions: [] }); };
  Store.schoolApply = function (p) {
    applied = p;
    schApp = { id: "sc_1", status: "pending", direction: p.direction, motivation: p.motivation, createdAt: "2026-11-13T00:00:00Z" };
    return Promise.resolve({ ok: true, application: schApp });
  };
`;

function schoolAdminOverrides(caps) {
  return BASE + `
    localStorage.setItem("smena_token_v1", "school-admin-token");
    localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_school_admin", name: "Школа Тест", access: "Пользователь", caps: ${JSON.stringify(caps)} }));
    Store.can = function (user, cap) { return !!user && Array.isArray(user.caps) && user.caps.indexOf(cap) !== -1; };
    Store.whoami = function () { return Promise.resolve({ ok: true, user: { id: "u_school_admin", name: "Школа Тест", access: "Пользователь" } }); };
    var schoolAdminAssignments = [{ id: "as_admin", cohortId: "sc_admin", order: 1, title: "Задание курса",
      brief: "Соберите короткую серию материалов для проверки редактором.", dueAt: "2026-12-01" }];
    var schoolQueueReads = 0;
    var schoolAssignmentUpdate = null;
    var schoolAssignmentRemoved = null;
    Store.schoolCohorts = function () { return Promise.resolve({ ok: true, cohorts: [
      { id: "sc_admin", name: "Набор школы", open: true, students: 1, assignments: 1, checked: 0 }
    ], applications: [] }); };
    Store.schoolAssignments = function () { return Promise.resolve({ ok: true, assignments: schoolAdminAssignments.slice() }); };
    Store.schoolModules = function () { return Promise.resolve({ ok: true, modules: [] }); };
    Store.schoolQuizzes = function () { return Promise.resolve({ ok: true, quizzes: [] }); };
    Store.schoolQuizResults = function () { return Promise.resolve({ ok: true, results: [] }); };
    Store.schoolDiary = function () { return Promise.resolve({ ok: true, events: [] }); };
    Store.schoolSubQueue = function () {
      schoolQueueReads++;
      return Promise.resolve({ ok: true, subs: [{ id: "sub_admin", cohortId: "sc_admin", assignmentId: "as_admin",
        userId: "u_student", userName: "Ученик", text: "Сданная работа для проверки.", status: "pending", attempt: 1,
        createdAt: "2026-11-11T10:00:00Z", aiNote: "" }] });
    };
    Store.schoolCohortStudents = function () { return Promise.resolve({ ok: true, students: [] }); };
    Store.schoolCalendar = function () { return Promise.resolve({ ok: true, events: [] }); };
    Store.schoolAssignmentSet = function (id, fields) {
      schoolAssignmentUpdate = { id: id, fields: fields };
      schoolAdminAssignments = schoolAdminAssignments.map(function (a) { return a.id === id ? Object.assign({}, a, fields) : a; });
      return Promise.resolve({ ok: true, assignment: schoolAdminAssignments[0] });
    };
    Store.schoolAssignmentDelete = function (id) {
      schoolAssignmentRemoved = id;
      schoolAdminAssignments = schoolAdminAssignments.filter(function (a) { return a.id !== id; });
      return Promise.resolve({ ok: true, id: id });
    };
  `;
}

(async () => {
  /* 1. Гость: приглашение зарегистрироваться */
  {
    const { dom } = makeDom("/school/index.html", BASE);
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const host = doc.querySelector("[data-school-status]");
    check("на странице медиашколы есть блок заявки", !!host);
    check("гостю предлагают создать аккаунт",
      !!host && /Создать аккаунт/.test(host.textContent), host && host.textContent.slice(0, 120));
    dom.window.close();
  }

  /* 2. Неподтверждённый адрес: кабинет даёт ввести код и обновляет состояние */
  {
    const { dom } = makeDom("/profile/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "verify-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_verify", name: "Проверка Почты", email: "verify@example.ru",
        status: "pending_email", emailVerified: false, role: "Автор", createdAt: "2026-11-12T00:00:00Z" }));
      window.__confirmSendCalls = 0;
      window.__confirmCodeSeen = "";
      window.fetch = function (url, options) {
        var request = JSON.parse(options.body || "{}");
        var response = { ok: false, error: "Тестовый маршрут не настроен: " + request.action };
        if (request.action === "confirm-send") {
          window.__confirmSendCalls++;
          response = { ok: true, mailSent: true, email: "verify@example.ru" };
        } else if (request.action === "confirm-check") {
          window.__confirmCodeSeen = request.code;
          var confirmed = JSON.parse(localStorage.getItem("smena_user_v1") || "{}");
          confirmed.emailVerified = true;
          confirmed.status = "active";
          response = { ok: true, verified: true, user: confirmed };
        } else if (request.action === "me") {
          response = { ok: true, user: JSON.parse(localStorage.getItem("smena_user_v1") || "{}") };
        }
        return Promise.resolve({ json: function () { return Promise.resolve(response); } });
      };
    `, "?confirm=1");
    await new Promise((r) => setTimeout(r, 1800));
    const doc = dom.window.document;
    const card = doc.querySelector("[data-email-card]");
    check("после регистрации видны поле кода из почты и кнопка подтверждения",
      !!card && !!card.querySelector("[data-confirm-code]") && !!card.querySelector("[data-confirm-check]") &&
      /Аккаунт создан/.test(card.textContent));
    check("заявку не предлагают до подтверждения почты, но показывают путь к коду",
      !doc.querySelector("[data-school-host] [data-school-form]") &&
      !!doc.querySelector('[data-school-host] a[href="/profile?confirm=1"]'));
    card.querySelector("[data-confirm-send]").click();
    await new Promise((r) => setTimeout(r, 60));
    check("код можно запросить повторно из кабинета", dom.window.__confirmSendCalls === 1 && /Письмо ушло/.test(card.textContent));
    card.querySelector("[data-confirm-code]").value = "12a3456";
    card.querySelector("[data-confirm-check]").click();
    await new Promise((r) => setTimeout(r, 80));
    check("шесть цифр из письма подтверждают адрес и обновляют сессию",
      dom.window.__confirmCodeSeen === "123456" && dom.window.Store.currentUser().emailVerified === true &&
      /Адрес подтверждён/.test(card.textContent) && !!card.querySelector('a[href="/school/"]'));
    dom.window.close();
  }

  /* 2a. Неподтверждённая почта: форма заявки скрыта до ввода кода */
  {
    const { dom } = makeDom("/school/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru",
        emailVerified: false, status: "pending_email", createdAt: "2026-11-01T00:00:00Z" }));
    `);
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const statusSteps = doc.querySelector("[data-school-status]");
    const notice = doc.querySelector("[data-school-apply] [data-school-email-verify]");
    check("статус школы отдельно показывает неподтверждённую почту",
      !!statusSteps && /Почта подтверждена/.test(statusSteps.textContent) &&
      Array.from(statusSteps.querySelectorAll(".pcard-steps__item")).some((step) =>
        /Почта подтверждена/.test(step.textContent) && !step.classList.contains("is-done")));
    check("до подтверждения адреса форма заявки заменена ссылкой на ввод кода",
      !!notice && !doc.querySelector("[data-school-apply] [data-school-form]") &&
      !!notice.querySelector('a[href="/profile?confirm=1"]'));
    dom.window.close();
  }

  /* 2b. Автор без заявки и с подтверждённой почтой: форма, направление и отправка */
  {
    const { dom } = makeDom("/school/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru",
        emailVerified: true, status: "active", createdAt: "2026-11-01T00:00:00Z" }));
    `);
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const w = dom.window;
    const form = doc.querySelector("[data-school-form]");
    check("вошедшему показывают форму заявки", !!form);
    const dirs = form ? Array.from(form.querySelectorAll('.school-dir-chips input[name="direction"]')) : [];
    check("шесть направлений из программы", dirs.length === 6, dirs.length);
    check("в списке есть «Проверка информации»",
      dirs.some((o) => o.value === "Проверка информации"));
    const iv = dirs.filter((o) => o.value === "Интервью")[0];
    if (iv) { iv.checked = true; iv.dispatchEvent(new w.Event("change", { bubbles: true })); }
    form.querySelector('textarea[name="motivation"]').value = "Делаю разговоры с героями района: записала уже три интервью на телефон.";
    form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 400));
    check("заявка ушла с выбранным направлением",
      w.applied && w.applied.direction === "Интервью", w.applied);
    check("после отправки форма подтверждает",
      /Заявка отправлена/.test((doc.querySelector("[data-school-apply]") || {}).textContent || ""));
    dom.window.close();
  }

  /* 3. Принятый: зелёная плашка и следующий шаг */
  {
    const { dom } = makeDom("/school/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru", createdAt: "2026-11-01T00:00:00Z" }));
      schApp = { id: "sc_1", status: "accepted", direction: "Фотография", createdAt: "2026-11-10T00:00:00Z" };
    `);
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const state = doc.querySelector("[data-school-state]");
    check("принятому показывают зелёную плашку",
      !!state && state.classList.contains("fill-note--ok"), state && state.className);
    check("следующий шаг — первое задание", /Сделать первый материал/.test(state.textContent));
    dom.window.close();
  }

  /* 3b. Ученик в наборе: «Мой курс» — задания, сдача работ, групповые разборы */
  {
    const { dom } = makeDom("/school/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru", createdAt: "2026-11-01T00:00:00Z" }));
      schApp = { id: "sc_1", status: "accepted", direction: "Фотография", createdAt: "2026-11-10T00:00:00Z" };
      Store.consent = function () { return { status: "approved" }; };
      Store.schoolChatList = function () { return Promise.resolve({ ok: true, messages: [{ id: "msg_1", name: "Преподаватель", text: "Вопросы по уроку?", createdAt: "2026-12-01T12:00:00Z", canDelete: false }] }); };
      Store.schoolChatSend = function (id, text) { window.sentSchoolChat = { id: id, text: text }; return Promise.resolve({ok:true}); };
      var courseSent = null;
      var quizSubmitted = null;
      Store.schoolMyCourse = function () {
        return Promise.resolve({
          ok: true,
          cohort: { id: "sc_1", name: "Набор 001" },
          quizzes: [{ id: "scq_1", cohortId: "sc_1", assignmentId: "as_1", title: "Тест: герой в кадре",
            intro: "", passScore: 70, points: 5,
            questions: [
              { id: "sq0", text: "Кого показываем в кадре?", explanation: "Один герой — один смысл.",
                options: [{ text: "Героя с действием", correct: true }, { text: "Пустую улицу", correct: false }] },
              { id: "sq1", text: "Что с подписями?", explanation: "Имена проверяем у героя.",
                options: [{ text: "Имя и фамилия героя", correct: true }, { text: "Ничего", correct: false }] },
            ] }],
          myQuiz: {},
          assignments: [{ id: "as_1", title: "Задание 1: портрет двора", brief: "Снимите серию из 10 кадров об одном дворе и выберите три.", dueAt: new Date(Date.now() + 86400000).toISOString().slice(0, 10), order: 1 }],
          modules: [{ id: "scm_1", cohortId: "sc_1", assignmentId: "as_1", title: "Модуль 1: герой в кадре",
            checklist: "Три кадра с героем, подписи с именами, звук чистый",
            body: "Смотрите на героя, а не на улицу: один человек, одно действие, один смысл кадра.",
            videoUrl: "https://example.org/lesson.mp4", slidesUrl: "https://example.org/slides.pdf", order: 1 }],
          subs: [
            { id: "sb_9", assignmentId: "as_1", userId: "u_other", userName: "Марина", text: "", status: "accepted", groupNote: "Сильная серия: третий кадр — лучший, подпись короткая.", reviewedAt: "2026-11-11T10:00:00Z", group: true, points: 0 },
            { id: "sb_1", assignmentId: "as_1", userId: "u_sch", userName: "Школа Тест", text: "черновик серии", status: "returned", groupNote: "Мне не хватает героя в кадрах.", personalNote: "Третий кадр переснимите ближе к скамейке.", points: 0, attempt: 1, createdAt: "2026-11-10T10:00:00Z", reviewedAt: "2026-11-11T10:00:00Z" },
          ],
          points: 12,
        });
      };
      Store.schoolSubSend = function (id, text, ai) {
        courseSent = { id: id, text: text, ai: ai };
        return Promise.resolve({ ok: true });
      };
      Store.schoolQuizSubmit = function (quizId, answers) {
        quizSubmitted = { quizId: quizId, answers: answers };
        var right = answers.filter(function (a) { return a.optionIndex === 0; }).length;
        var score = Math.round(right * 100 / answers.length);
        return Promise.resolve({ ok: true, score: score, passed: score >= 70, passScore: 70,
          attempt: 1, awarded: score >= 70 ? 5 : 0,
          detail: answers.map(function (a) {
            return { questionId: a.questionId, correctIndex: 0, right: a.optionIndex === 0,
              explanation: "Один герой — один смысл кадра." };
          }) });
      };
      var calendarFuture = new Date(Date.now() + 86400000);
      var calendarEventDay = calendarFuture.getFullYear() + "-" + String(calendarFuture.getMonth() + 1).padStart(2, "0") + "-" + String(calendarFuture.getDate()).padStart(2, "0");
      Store.schoolCalendar = function (id, from, to) {
        return Promise.resolve({ ok: true, events: [{ id: "sce_test", cohortId: id, type: "meeting",
          title: "Встреча редакции", description: "Разбор вопросов набора", startsAt: calendarEventDay + "T18:30:00", endsAt: "" }] });
      };
      Store.schoolModuleComplete = function (id) {
        return Promise.resolve({ ok: true, completed: true, awarded: 2 });
      };
    `, "#course/lessons");
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const w = dom.window;
    const sec = doc.getElementById("course");
    const host = doc.querySelector("[data-school-course]");
    check("курс принятому ученику открывается", !!sec && !sec.hidden && !!host && /Набор 001/.test(host.textContent));
    const tabs = Array.from(host.querySelectorAll("[data-school-tab]"));
    check("кабинет курса показывает семь вкладок", tabs.length === 7 &&
      ["overview", "lessons", "tasks", "tests", "calendar", "feedback", "chat"].every((name) =>
        tabs.some((tab) => tab.getAttribute("data-school-tab") === name)));
    check("хеш ссылки восстанавливает вкладку курса",
      dom.window.location.hash === "#course/lessons" &&
      host.querySelector('[data-school-tab="lessons"]').getAttribute("aria-selected") === "true" &&
      !host.querySelector('[data-school-view="lessons"]').hidden);
    host.querySelector('[data-school-tab="chat"]').click();
    await new Promise((r) => setTimeout(r, 20));
    const chat = host.querySelector('[data-school-chat]');
    check("ученик видит обсуждение набора", !!chat && /Вопросы по уроку/.test(chat.textContent));
    chat.querySelector('[data-sch-chat-text]').value = "Можно уточнить задание?";
    chat.querySelector('[data-sch-chat-form]').dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    check("ученик отправляет сообщение в свой набор", dom.window.sentSchoolChat && dom.window.sentSchoolChat.id === "sc_1" && /уточнить/.test(dom.window.sentSchoolChat.text));
    const programTab = host.querySelector('[data-school-tab="lessons"]');
    if (programTab) programTab.click();
    const program = host.querySelector('[data-school-item="module"][data-school-id="scm_1"]');
    check("вкладка «Уроки» показывает программу и материал редакции",
      !!program && /героя, а не на улицу/.test(program.textContent));
    check("в уроке доступны видео и презентация", !!program && !!program.querySelector('video[src="https://example.org/lesson.mp4"]') && !!program.querySelector('a[href="https://example.org/slides.pdf"]'));
    check("переключение вкладки обновляет адрес курса", dom.window.location.hash === "#course/lessons", dom.window.location.hash);
    const completeLesson = program && program.querySelector("[data-module-complete]");
    if (completeLesson) completeLesson.click();
    await new Promise((r) => setTimeout(r, 50));
    check("отметка урока сразу обновляет прогресс и баланс баллов",
      host.querySelector('[data-school-studio-stat="lessons"]').textContent === "1" &&
      host.querySelector("[data-course-progress-percent]").textContent === "33%" &&
      /14 баллов/.test(host.querySelector("[data-school-points]").textContent));
    check("курс не завершён, пока задание не принято и тест не зачтён",
      !host.querySelector("[data-course-complete]"));
    check("чек-лист модуля виден в карточке задания",
      /Чек-лист: что должно получиться/.test(host.textContent) && /звук чистый/.test(host.textContent));
    check("баннер дедлайна показан, когда срок близко",
      /Срок близко/.test(host.textContent) && /До дедлайна/.test(host.textContent));
    check("баланс курса виден в обзоре", /14 баллов/.test(host.querySelector("[data-school-points]").textContent));
    const calendarTab = host.querySelector('[data-school-tab="calendar"]');
    if (calendarTab) calendarTab.click();
    await new Promise((r) => setTimeout(r, 50));
    check("обзор обновляет ближайшие события после загрузки календаря",
      /Встреча редакции/.test(host.querySelector("[data-school-upcoming]").textContent));
    const calendarEventDay = dom.window.calendarEventDay;
    const calendarDay = calendarEventDay && host.querySelector('[data-school-calendar] [data-course-cal-day="' + calendarEventDay + '"]');
    if (calendarDay) calendarDay.click();
    await new Promise((r) => setTimeout(r, 50));
    check("календарь показывает события выбранного дня",
      /Встреча редакции/.test(host.querySelector("[data-school-calendar] .school-calendar__agenda").textContent));
    const taskCard = host.querySelector('[data-school-item="assignment"][data-school-id="as_1"]');
    const tag = taskCard ? taskCard.querySelector(".panel__head > .panel__tag") : null;
    check("работа с разбором помечена «есть разбор»", !!tag && /есть разбор/.test(tag.textContent));
    check("возвращённая работа не раскрывает текст старой попытки",
      !!taskCard && !/черновик серии/.test(taskCard.textContent));
    const feedbackTab = host.querySelector('[data-school-tab="feedback"]');
    if (feedbackTab) feedbackTab.click();
    const feedbackView = host.querySelector('[data-school-view="feedback"]');
    check("личный разбор показан только в кабинете ученика",
      /переснимите ближе/.test(feedbackView.textContent));
    check("групповой разбор виден набору без текста чужой работы",
      /Сильная серия: третий кадр/.test(feedbackView.textContent) && /Марина/.test(feedbackView.textContent) &&
      !/черновик серии/.test(feedbackView.textContent));
    const tasksTab = host.querySelector('[data-school-tab="tasks"]');
    if (tasksTab) tasksTab.click();
    const ta = host.querySelector("[data-course-text]");
    ta.value = "Переснял третий кадр у скамейки, добавил героя — дедлайна жду до декабря: серия из пяти кадров готова, ещё пять сниму на неделе.";
    host.querySelector("[data-course-ai]").value = "ИИ помог с планом кадров, снимал и отбирал сам";
    host.querySelector("[data-course-send]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    check("сдача работы ушла с полем про ИИ",
      !!w.courseSent && w.courseSent.id === "as_1" && w.courseSent.text.length > 40 && /ИИ помог с планом/.test(w.courseSent.ai),
      w.courseSent);
    const testsTab = host.querySelector('[data-school-tab="tests"]');
    if (testsTab) testsTab.click();
    const quizPanel = host.querySelector('[data-quiz="scq_1"]');
    check("тест в курсе виден с меткой баллов", !!quizPanel && /Тест: герой в кадре/.test(quizPanel.textContent) && /5 б\./.test(quizPanel.textContent));
    const q0 = quizPanel.querySelector('.pcard__section[data-qblock="0"] input[data-qopt="1"]');

    if (q0) q0.checked = true;
    const q1a = quizPanel.querySelector('.pcard__section[data-qblock="1"] input[data-qopt="0"]');
    if (q1a) q1a.checked = true;
    quizPanel.querySelector("[data-quiz-send]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    check("ответы ушли на автопроверку",
      !!w.quizSubmitted && w.quizSubmitted.quizId === "scq_1" && w.quizSubmitted.answers.length === 2 &&
      w.quizSubmitted.answers[0].optionIndex === 1, w.quizSubmitted);
    check("результат: не зачёт с правильным ответом и пояснением",
      /Пока не зачёт — 50%/.test(quizPanel.textContent) && /правильный ответ:/.test(quizPanel.textContent) &&
      /Один герой — один смысл/.test(quizPanel.textContent) && !!quizPanel.querySelector("[data-quiz-retake]"),
      quizPanel.textContent.slice(0, 200));
    dom.window.close();
  }

  /* 3c. Все задания приняты: зелёная плашка «Курс набора пройден» */
  {
    const { dom } = makeDom("/school/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru", createdAt: "2026-11-01T00:00:00Z" }));
      schApp = { id: "sc_1", status: "accepted", direction: "Фотография", createdAt: "2026-11-10T00:00:00Z" };
      Store.schoolMyCourse = function () {
        return Promise.resolve({
          ok: true,
          cohort: { id: "sc_1", name: "Набор 001" },
          assignments: [{ id: "as_1", title: "Задание 1: портрет двора", brief: "Снимите серию из 10 кадров.", dueAt: "", order: 1 }],
          subs: [{ id: "sb_1", assignmentId: "as_1", userId: "u_sch", userName: "Школа Тест", text: "серия готова",
            status: "accepted", groupNote: "сильная серия", personalNote: "", points: 12, attempt: 1,
            createdAt: "2026-11-10T10:00:00Z", reviewedAt: "2026-11-11T10:00:00Z" }],
          modules: [], quizzes: [], myQuiz: {},
          points: 47,
        });
      };
    `);
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const host = doc.querySelector("[data-school-course]");
    check("после принятия всех заданий видна плашка «Курс набора пройден»",
      !!host && /Курс набора пройден/.test(host.textContent) && /справку о завершении/.test(host.textContent),
      host && host.textContent.slice(0, 160));
    dom.window.close();
  }

  /* 3d. Завершение требует и уроки, и задания, и тесты; последний шаг обновляет экран сразу */
  {
    const { dom } = makeDom("/school/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru", createdAt: "2026-11-01T00:00:00Z" }));
      schApp = { id: "sc_1", status: "accepted", direction: "Фотография", createdAt: "2026-11-10T00:00:00Z" };
      Store.schoolMyCourse = function () {
        return Promise.resolve({
          ok: true,
          cohort: { id: "sc_1", name: "Набор 001" },
          assignments: [{ id: "as_1", title: "Задание 1: портрет двора", brief: "Снимите серию из пяти кадров у дома.", dueAt: "", order: 1 }],
          subs: [{ id: "sb_1", assignmentId: "as_1", userId: "u_sch", userName: "Школа Тест", text: "Серия принята редактором.",
            status: "accepted", groupNote: "Сильная серия.", points: 10, attempt: 1 }],
          modules: [{ id: "sm_1", cohortId: "sc_1", assignmentId: "as_1", title: "Урок: герой в кадре",
            checklist: "Пять кадров и подписи.", body: "Один герой, одно действие, один смысл кадра.", order: 1 }],
          quizzes: [{ id: "sq_1", cohortId: "sc_1", assignmentId: "as_1", title: "Тест: композиция",
            intro: "", passScore: 70, points: 5, questions: [{ id: "q1", text: "Сколько смыслов в кадре?",
              explanation: "Один кадр — одна мысль.", options: [{ text: "Один", correct: true }, { text: "Сколько угодно", correct: false }] }] }],
          completedModules: [], myQuiz: {}, points: 10,
        });
      };
      Store.schoolCalendar = function () { return Promise.resolve({ ok: true, events: [] }); };
      Store.schoolModuleComplete = function () { return Promise.resolve({ ok: true, completed: true, awarded: 2 }); };
      Store.schoolQuizSubmit = function (quizId, answers) {
        return Promise.resolve({ ok: true, score: 100, passed: true, passScore: 70, attempt: 1, awarded: 5,
          detail: answers.map(function (answer) { return { questionId: answer.questionId, correctIndex: 0, right: true, explanation: "Один кадр — одна мысль." }; }) });
      };
    `);
    await new Promise((r) => setTimeout(r, 1200));
    const host = dom.window.document.querySelector("[data-school-course]");
    check("принятых заданий недостаточно для завершения курса без уроков и тестов",
      !!host && !host.querySelector("[data-course-complete]"));
    const lessonsTab = host.querySelector('[data-school-tab="lessons"]');
    if (lessonsTab) lessonsTab.click();
    host.querySelector('[data-module-complete="sm_1"]').click();
    await new Promise((r) => setTimeout(r, 80));
    check("после урока курс всё ещё ждёт зачёта по тесту",
      !host.querySelector("[data-course-complete]") && host.querySelector("[data-school-studio-stat='lessons']").textContent === "1");
    const testsTab = host.querySelector('[data-school-tab="tests"]');
    if (testsTab) testsTab.click();
    const quiz = host.querySelector('[data-quiz="sq_1"]');
    quiz.querySelector('[data-qopt="0"]').checked = true;
    quiz.querySelector("[data-quiz-send]").click();
    await new Promise((r) => setTimeout(r, 80));
    check("последний зачтённый тест сразу завершает весь курс",
      !!host.querySelector("[data-course-complete]") &&
      host.querySelector("[data-course-progress-percent]").textContent === "100%" &&
      host.querySelector("[data-school-passed-quizzes]").textContent === "1" &&
      /17 баллов/.test(host.querySelector("[data-school-points]").textContent));
    dom.window.close();
  }

  /* 3e. Рецензент с одним school.review получает только очередь на чтение */
  {
    const { dom } = makeDom("/admin/index.html", schoolAdminOverrides(["school.review"]));
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const schoolTab = doc.querySelector('[data-admin-tab="school"]');
    const schoolPanel = doc.querySelector('[data-panel="school"]');
    check("school.review-only может войти в панель медиашколы", !!schoolTab && !!schoolPanel && !schoolPanel.hidden);
    check("проверяющему доступна очередь работ для чтения", !!schoolPanel && /Работы в очереди/.test(schoolPanel.textContent) && dom.window.schoolQueueReads > 0);
    check("проверяющий не меняет программу курса, но может решать по работам",
      !schoolPanel.querySelector("[data-sch-a-add]") && !schoolPanel.querySelector("[data-sch-m-add]") &&
      !schoolPanel.querySelector("[data-sch-q-add]") && !schoolPanel.querySelector("[data-sch-event-form]") &&
      !!schoolPanel.querySelector("[data-sch-accept]") && !!schoolPanel.querySelector("[data-sch-return]"));
    check("очередь проверяющего содержит автора и текст работы", /Сданная работа для проверки/.test(schoolPanel.textContent));
    dom.window.close();
  }

  /* 3f. Преподаватель с одним school.teach редактирует программу, не проверяя работы */
  {
    const { dom } = makeDom("/admin/index.html", schoolAdminOverrides(["school.teach"]));
    await new Promise((r) => setTimeout(r, 1500));
    const doc = dom.window.document;
    const schoolTab = doc.querySelector('[data-admin-tab="school"]');
    const schoolPanel = doc.querySelector('[data-panel="school"]');
    check("school.teach-only может войти в панель медиашколы", !!schoolTab && !!schoolPanel && !schoolPanel.hidden);
    check("преподавателю доступны CRUD задания, уроки, тесты и календарь",
      !!schoolPanel.querySelector("[data-sch-a-add]") && !!schoolPanel.querySelector('[data-sch-a-edit="as_admin"]') &&
      !!schoolPanel.querySelector('[data-sch-a-delete="as_admin"]') && !!schoolPanel.querySelector("[data-sch-m-add]") &&
      !!schoolPanel.querySelector("[data-sch-q-add]") && !!schoolPanel.querySelector("[data-sch-event-form]"));
    check("преподаватель не загружает очередь и не видит решений по работам",
      dom.window.schoolQueueReads === 0 && !schoolPanel.querySelector("[data-sch-accept]") && !schoolPanel.querySelector("[data-sch-return]"));
    const editBtn = schoolPanel.querySelector('[data-sch-a-edit="as_admin"]');
    if (editBtn) editBtn.click();
    const assignmentEditor = schoolPanel.querySelector('[data-sch-a-editor="as_admin"]');
    if (assignmentEditor) {
      assignmentEditor.querySelector("[data-sch-a-edit-title]").value = "Задание с обновлённой темой";
      assignmentEditor.querySelector("[data-sch-a-edit-brief]").value = "Обновите серию, добавьте проверенные подписи и отправьте редактору.";
      assignmentEditor.querySelector("[data-sch-a-edit-due]").value = "2026-12-15";
      assignmentEditor.querySelector("[data-sch-a-save]").click();
    }
    await new Promise((r) => setTimeout(r, 100));
    check("форма задания отправляет обновлённые название, описание и дедлайн",
      !!dom.window.schoolAssignmentUpdate && dom.window.schoolAssignmentUpdate.id === "as_admin" &&
      dom.window.schoolAssignmentUpdate.fields.title === "Задание с обновлённой темой" &&
      dom.window.schoolAssignmentUpdate.fields.dueAt === "2026-12-15");
    dom.window.Store.schoolAssignmentSet = function () { return Promise.reject(new Error("Сервер недоступен.")); };
    const retryEditBtn = schoolPanel.querySelector('[data-sch-a-edit="as_admin"]');
    if (retryEditBtn) retryEditBtn.click();
    const failedEditor = schoolPanel.querySelector('[data-sch-a-editor="as_admin"]');
    if (failedEditor) {
      failedEditor.querySelector("[data-sch-a-edit-title]").value = "Повторное сохранение задания";
      failedEditor.querySelector("[data-sch-a-edit-brief]").value = "Попробуем безопасно сохранить изменения задания ещё раз.";
      failedEditor.querySelector("[data-sch-a-save]").click();
    }
    await new Promise((r) => setTimeout(r, 100));
    const failedSaveButton = schoolPanel.querySelector('[data-sch-a-editor="as_admin"] [data-sch-a-save]');
    const failedSaveNote = schoolPanel.querySelector('[data-sch-a-editor="as_admin"] [data-sch-a-edit-note]');
    check("ошибка асинхронного сохранения показана, кнопка снова доступна",
      !!failedSaveButton && !failedSaveButton.disabled && !!failedSaveNote && /Сервер недоступен/.test(failedSaveNote.textContent));
    dom.window.confirm = function () { return true; };
    const deleteBtn = schoolPanel.querySelector('[data-sch-a-delete="as_admin"]');
    if (deleteBtn) deleteBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    check("кнопка удаления вызывает API и обновляет список заданий",
      dom.window.schoolAssignmentRemoved === "as_admin" && /Заданий пока нет/.test(schoolPanel.textContent));
    dom.window.close();
  }

  /* 3g. Управляющий без school.review читает очередь, но не решает за проверяющего */
  {
    const { dom } = makeDom("/admin/index.html", schoolAdminOverrides(["school.manage"]));
    await new Promise((r) => setTimeout(r, 1500));
    const schoolPanel = dom.window.document.querySelector('[data-panel="school"]');
    check("school.manage-only управляет набором и читает очередь без права решения",
      !!schoolPanel && !schoolPanel.hidden && !!schoolPanel.querySelector("[data-sch-cohort-new]") &&
      dom.window.schoolQueueReads > 0 && !schoolPanel.querySelector("[data-sch-accept]") && !schoolPanel.querySelector("[data-sch-return]") &&
      /Только просмотр/.test(schoolPanel.textContent));
    dom.window.close();
  }

  /* 4. Кабинет: блок медиашколы в своём разделе */
  {
    const { dom } = makeDom("/profile/index.html", BASE + `
      localStorage.setItem("smena_token_v1", "school-token");
      localStorage.setItem("smena_user_v1", JSON.stringify({ id: "u_sch", name: "Школа Тест", email: "sch@example.ru", role: "Автор", createdAt: "2026-11-01T00:00:00Z" }));
      schApp = { id: "sc_1", status: "pending", direction: "Видео и монтаж", createdAt: "2026-11-11T00:00:00Z" };
    `);
    await new Promise((r) => setTimeout(r, 2000));
    const doc = dom.window.document;
    const school = doc.querySelector('[data-cab-panel="school"]');
    check("в кабинете есть блок медиашколы", !!school && !!school.querySelector("[data-school-host]"));
    check("в кабинете виден статус заявки",
      !!school && /Заявка на рассмотрении/.test(school.textContent) && /Видео и монтаж/.test(school.textContent));
    dom.window.close();
  }

  if (bad) {
    console.log("медиашкола: проверка не пройдена");
    process.exit(1);
  }
  console.log("все проверки пройдены");
})();
