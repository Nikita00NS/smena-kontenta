/* Живой UI-тест отдельного пространства редакций в jsdom.
   Запуск: node tools/tests/editorial-workspace-live.js */
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.resolve(__dirname, "..", "..");
const assert = require("node:assert/strict");

const calls = [];
let needConfirmOnce = false;
let confirmSends = 0;
let confirmChecks = 0;
const data = {
  ok: true,
  editorial: { id: "ed_ui_test", name: "Редакция проверки", region: "moskva", about: "Изолированная среда для проверки интерфейса." },
  version: 3, updatedAt: "2026-11-12T12:00:00Z", founderName: "Тестовый владелец", isMember: true,
  can: { "workspace.manage": true, "staff.manage": true, "materials.review": true, "documents.review": true, "documents.manage": true,
    "elections.manage": true, "veto.issue": true, "veto.appeal": true, "modes.manage": true },
  members: [
    { id: "u_1", name: "Тестовый автор", email: "author@example.ru", access: "Пользователь", status: "active", positions: [], canReviewDocuments: true, owner: false },
    { id: "u_2", name: "Владелец теста", email: "owner@example.ru", access: "Сооснователь", status: "active", positions: [], canReviewDocuments: true, owner: true },
  ],
  positions: [
    { id: "ep_chief_editor", title: "Главный редактор", duties: "Руководит региональным выпуском.", powers: ["materials.review", "documents.manage"], active: true, version: 1, history: [] },
    { id: "ep_editor", title: "Редактор", duties: "Проверяет материалы и источники.", powers: ["materials.review"], active: true, version: 1, history: [] },
  ],
  appointments: [],
  posts: [{ id: "s_ui_test", title: "Материал с <script> меткой", excerpt: "Предпросмотр", body: "Текст <script>window.__executed = true</script> остаётся текстом.",
    authorName: "Тестовый автор", authorId: "u_1", submittedAt: "2026-11-12T11:00:00Z", status: "pending", reviewNote: "",
    editorialReviewOrder: ["ep_editor"], editorialReviews: [], vetoed: false }],
  documents: [{ id: "edoc_ui", type: "rule", title: "Правило с подписью", body: "Эта версия создана для UI-проверки подписи проекта.",
    scope: "Редакция проверки", status: "published", signatureRequired: true, version: 1,
    createdAt: "2026-11-12T10:00:00Z", updatedAt: "2026-11-12T10:00:00Z", createdBy: "Владелец теста", updatedBy: "Владелец теста",
    signatureEvents: [], history: [], signatureVerification: { status: "unsigned", valid: false, signatureRequired: true,
      version: 1, digest: "a".repeat(64), signatures: [], checkedAt: "2026-11-12T12:00:00Z" } },
    { id: "edoc_review", type: "document", title: "Черновик для проверки", body: "Текст документа для проверки по чек-листу в интерфейсе.",
      scope: "Редакция проверки", status: "draft", signatureRequired: false, reviewStatus: "draft", assignedReviewerId: "",
      assignedReviewerName: "", submittedById: "", submittedByName: "", reviewChecklist: {
        complete: { checked: false, note: "" }, facts: { checked: false, note: "" }, sources: { checked: false, note: "" },
        privacy: { checked: false, note: "" }, language: { checked: false, note: "" } }, reviewHistory: [], version: 1,
      createdAt: "2026-11-12T10:00:00Z", updatedAt: "2026-11-12T10:00:00Z", createdBy: "Владелец теста", updatedBy: "Владелец теста" }
  ], modes: [], activeMode: null,
  elections: [{ id: "eel_ui", title: "Выборы главного редактора", positionId: "ep_chief_editor", positionTitle: "Главный редактор",
    status: "nominations_open", createdAt: "2026-11-12T10:00:00Z", nominationEndsAt: "2026-11-13T23:59:00Z", votingEndsAt: "2026-11-14T23:59:00Z",
    termEndsAt: "2027-12-01T00:00:00Z", ownerCandidateAllowed: false, ownerVoterAllowed: false, candidateCount: 1, voterCount: 1,
    nominations: [{ userId: "u_1", name: "Тестовый автор", statement: "Буду проверять факты и открыто объяснять решения редакции." }], canNominate: false, canVote: false,
    eligibleCandidates: ["u_1"], eligibleVoters: ["u_1"] }],
  vetoes: [{ id: "ev_ui", editorialId: "ed_ui_test", scope: "material", postId: "s_ui_test", reason: "Проверить источник материала.",
    status: "appealed", createdAt: "2026-11-12T10:00:00Z", endsAt: "2026-11-19T10:00:00Z", issuedBy: "Тестовый редактор", expired: false,
    appeals: [{ id: "eva_ui", userId: "u_1", name: "Тестовый автор", note: "Источник проверен по первичному документу.",
      at: "2026-11-12T11:00:00Z", status: "open" }] }], history: [],
  authorAccessRule: { status: "scope_unresolved", confirmation: "Борис подтверждает кодом из почты либо совместно с владельцем.",
    note: "Граница подтверждения ещё требует уточнения." },
};
function addReviewEvent(record, action, from, to, note) {
  record.reviewHistory = record.reviewHistory || [];
  record.reviewHistory.push({ id: "event_" + record.reviewHistory.length, at: "2026-11-12T12:10:00Z", by: "Владелец теста",
    userId: "u_2", action, version: record.version, from, to, note: note || "",
    reviewerId: record.assignedReviewerId || "", reviewerName: record.assignedReviewerName || "", checklist: record.reviewChecklist || {} });
}
const mockStore = {
  currentUser: () => ({ id: "u_2", name: "Владелец теста", access: "Директор" }),
  editorialControlList: () => Promise.resolve({ editorials: [{ id: "ed_ui_test", name: "Редакция проверки", region: "moskva" }] }),
  editorialControlView: () => Promise.resolve(data),
  editorialDocumentSignRequest: (editorialId, documentId) => {
    calls.push({ action: "editorial-document-sign-request", payload: { editorialId, documentId } });
    return Promise.resolve({ ok: true, challengeId: "a".repeat(32), emailMasked: "o***r@example.ru", expiresIn: 600 });
  },
  editorialDocumentSign: (editorialId, documentId, challengeId, code, acknowledged) => {
    calls.push({ action: "editorial-document-sign", payload: { editorialId, documentId, challengeId, code, acknowledged } });
    const record = data.documents.find((d) => d.id === documentId);
    record.signatureEvents = [{ type: "signed", signatureId: "edsig_ui", signerId: "u_2", signerName: "Владелец теста",
      emailMasked: "o***r@example.ru", at: "2026-11-12T12:05:00Z", documentVersion: 1,
      digest: record.signatureVerification.digest, integrityValid: true }];
    record.signatureVerification = { status: "valid", valid: true, signatureRequired: true, version: 1,
      digest: "a".repeat(64), signatures: [{ id: "edsig_ui", signerId: "u_2", signerName: "Владелец теста",
        emailMasked: "o***r@example.ru", signedAt: "2026-11-12T12:05:00Z", version: 1,
        digest: "a".repeat(64), status: "valid", integrityValid: true }], checkedAt: "2026-11-12T12:05:00Z" };
    return Promise.resolve({ ok: true, signatureId: "edsig_ui", verification: record.signatureVerification });
  },
  editorialDocumentVerify: () => Promise.resolve({ ok: true, verification: data.documents[0].signatureVerification }),
  editorialControlAction: (action, payload) => {
    calls.push({ action, payload });
    if (needConfirmOnce) {
      needConfirmOnce = false;
      const error = new Error("Нужен код."); error.needConfirm = true;
      return Promise.reject(error);
    }
    if (action === "editorial-document-review") {
      const record = data.documents.find((d) => d.id === payload.documentId);
      const from = record.reviewStatus;
      if (payload.reviewAction === "assign") {
        record.assignedReviewerId = payload.reviewerId;
        record.assignedReviewerName = payload.reviewerId === "u_1" ? "Тестовый автор" : "";
        addReviewEvent(record, "assign", from, from, "Проверяющий: " + record.assignedReviewerName);
      } else if (payload.reviewAction === "submit") {
        record.reviewStatus = "pending_review";
        record.submittedById = "u_2";
        record.submittedByName = "Владелец теста";
        Object.keys(record.reviewChecklist).forEach((key) => { record.reviewChecklist[key] = { checked: false, note: "" }; });
        addReviewEvent(record, "submit", from, record.reviewStatus, "");
      } else if (payload.reviewAction === "checklist") {
        record.reviewChecklist = payload.checklist;
        addReviewEvent(record, "checklist", from, from, "Чек-лист проверки обновлён.");
      } else if (payload.reviewAction === "request_changes") {
        record.reviewChecklist = payload.checklist;
        record.reviewStatus = "changes_requested";
        addReviewEvent(record, "request_changes", from, record.reviewStatus, payload.note);
      } else if (payload.reviewAction === "approve") {
        record.reviewChecklist = payload.checklist;
        record.reviewStatus = "approved";
        record.status = "published";
        addReviewEvent(record, "approve", from, record.reviewStatus, "Все обязательные пункты проверки подтверждены.");
      }
      return Promise.resolve({ ok: true, notificationSent: true });
    }
    if (action === "editorial-document-revoke-signature") {
      const record = data.documents.find((d) => d.id === payload.documentId);
      record.signatureEvents.push({ type: "revoked", signatureId: payload.signatureId, actorName: "Владелец теста",
        at: "2026-11-12T12:06:00Z", documentVersion: 1, reason: payload.reason, integrityValid: true });
      record.signatureVerification.status = "revoked";
      record.signatureVerification.valid = false;
      record.signatureVerification.signatures[0].status = "revoked";
      record.signatureVerification.signatures[0].revokedAt = "2026-11-12T12:06:00Z";
      record.signatureVerification.signatures[0].revokedBy = "Владелец теста";
      record.signatureVerification.signatures[0].revocationReason = payload.reason;
    }
    return Promise.resolve({ ok: true });
  },
  actionCode: () => { confirmSends++; return Promise.resolve({ ok: true }); },
  actionConfirm: () => { confirmChecks++; return Promise.resolve(true); },
};

(async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (err) => { if (!/Not implemented/i.test(err.message)) errors.push(err.message); });
  const dom = new JSDOM('<!doctype html><html><body><main data-editorial-workspace><p>Загрузка</p></main></body></html>', {
    url: "https://smenakontenta.ru/editorial-admin?editorial=ed_ui_test",
    runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.Store = mockStore;
      w.confirm = () => true;
      w.prompt = () => "Основание для теста в интерфейсе";
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.HTMLCanvasElement.prototype.getContext = function () {
        return { clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
      };
    },
  });
  const script = fs.readFileSync(path.join(ROOT, "assets/js/editorial-admin.js"), "utf8");
  const el = dom.window.document.createElement("script");
  el.textContent = script;
  dom.window.document.body.appendChild(el);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const doc = dom.window.document;

  assert.equal(doc.querySelectorAll("[data-edw-tab]").length, 8, "все разделы рабочего пространства отрисованы");
  assert.match(doc.querySelector(".edw-hero").textContent, /Рабочее пространство редакций/);
  assert.match(doc.querySelector("[data-edw-panel=overview]").textContent, /Борис подтверждает кодом/);
  assert.equal(doc.querySelector('[data-edw-form="election"] [name="ownerCandidateAllowed"]').checked, false,
    "участие владельца в выдвижении закрыто по умолчанию");
  assert.equal(doc.querySelector('[data-edw-form="election"] [name="ownerVoterAllowed"]').checked, false,
    "участие владельца в голосовании закрыто по умолчанию");
  assert.equal(dom.window.__executed, undefined, "текст документов/материалов не исполняется");
  assert.equal(doc.querySelector('[data-edw-panel=materials] script'), null, "пользовательский HTML не внедрён в DOM");
  assert.match(doc.querySelector('[data-edw-panel=materials]').textContent, /window\.__executed/);
  assert.ok(doc.querySelector('[data-edw-panel=vetoes] [data-edw-form="veto-review"]'),
    "назначенный апелляционный арбитр видит форму решения");
  data.can["veto.appeal"] = false;
  const editorialSelect = doc.querySelector("[data-edw-editorial]");
  editorialSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(doc.querySelector('[data-edw-panel=vetoes] [data-edw-form="veto-review"]'), null,
    "одно право вводить вето не открывает рассмотрение апелляций");
  assert.ok(doc.querySelector('[data-edw-panel=vetoes] [data-edw-form="appeal"]'),
    "член редакции по-прежнему может подать апелляцию без полномочия её рассматривать");

  doc.querySelector('[data-edw-tab="materials"]').click();
  const approve = doc.querySelector('[data-edw-review="approve"]');
  assert.ok(approve, "назначенный редактор видит действие согласования");
  needConfirmOnce = true;
  approve.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const sendCode = doc.querySelector("[data-edw-send-code]");
  assert.ok(sendCode, "после ответа 428 появляется подтверждение кодом");
  sendCode.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const codeForm = doc.querySelector("[data-edw-code-form]");
  codeForm.querySelector("input").value = "123456";
  codeForm.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(confirmSends, 1, "код запрошен по кнопке");
  assert.equal(confirmChecks, 1, "код подтверждён сервером перед повтором действия");
  assert.ok(calls.some((x) => x.action === "editorial-material-review" && x.payload.editorialId === "ed_ui_test" && x.payload.id === "s_ui_test"),
    "решение отправлено с идентификатором конкретной редакции");

  doc.querySelector('[data-edw-tab="documents"]').click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(doc.querySelector('[data-edw-panel=documents]').textContent, /НЕ ПОДПИСАНО · ВЕРСИЯ НЕДЕЙСТВИТЕЛЬНА/,
    "неподписанный обязательный документ получает крупный красный индикатор");
  assert.match(doc.querySelector('[data-edw-panel=documents]').textContent, /не является УКЭП/,
    "интерфейс не выдаёт внутреннюю подпись за квалифицированную");
  assert.match(doc.querySelector('[data-edw-panel=documents]').textContent, /обязательность подписи.*ещё не согласована/i,
    "UI честно показывает, что охват обязательной подписи пока предварительный");
  const previewTarget = doc.querySelector('[data-edw-preview-content="edw-preview-doc-current-edoc_ui"]');
  assert.ok(previewTarget, "для документа есть безопасный предпросмотр");
  doc.querySelector('[data-edw-preview-zoom="in"][data-preview-target="edw-preview-doc-current-edoc_ui"]').click();
  assert.equal(previewTarget.style.fontSize, "120%", "предпросмотр увеличивает масштаб текста");
  const expandPreview = doc.querySelector('[data-edw-preview-fullscreen="edw-preview-doc-current-edoc_ui"]');
  expandPreview.click();
  assert.ok(previewTarget.closest('.edw-preview-viewer').classList.contains('edw-preview-viewer--expanded'),
    "предпросмотр можно развернуть поверх страницы");
  expandPreview.click();

  let reviewSelect = doc.querySelector('[data-edw-doc-reviewer="edoc_review"]');
  reviewSelect.value = "u_1";
  doc.querySelector('[data-edw-doc-assign="edoc_review"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(calls.some((x) => x.action === "editorial-document-review" && x.payload.reviewAction === "assign" && x.payload.reviewerId === "u_1"),
    "ответственный назначает проверяющего с подходящим полномочием");
  doc.querySelector('[data-edw-doc-submit="edoc_review"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.match(doc.querySelector('[data-edw-document="edoc_review"]').textContent, /На проверке/,
    "после отправки версия получает статус проверки");
  doc.querySelector('[data-edw-doc-changes="edoc_review"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.match(doc.querySelector('[data-edw-document="edoc_review"]').textContent, /Нужны исправления/,
    "проверяющий может запросить исправления с основанием");
  assert.ok(calls.some((x) => x.action === "editorial-document-review" && x.payload.reviewAction === "request_changes" && x.payload.note.length >= 10),
    "замечание исправлений отправляется вместе с решением");
  doc.querySelector('[data-edw-doc-submit="edoc_review"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const checklist = doc.querySelectorAll('[data-edw-doc-check-item]');
  assert.equal(checklist.length, 5, "у проверяющего есть фиксированный чек-лист");
  checklist.forEach((checkbox) => { checkbox.checked = true; });
  const checklistNote = doc.querySelector('[data-edw-doc-check-note="facts"]');
  checklistNote.value = "Источник сверён";
  doc.querySelector('[data-edw-doc-checklist="edoc_review"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  doc.querySelectorAll('[data-edw-doc-check-item]').forEach((checkbox) => { checkbox.checked = true; });
  doc.querySelector('[data-edw-doc-approve="edoc_review"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const reviewedDoc = doc.querySelector('[data-edw-document="edoc_review"]');
  assert.match(reviewedDoc.textContent, /Проверен и одобрен/,
    "после полного чек-листа документ публикуется по решению проверяющего");
  assert.match(reviewedDoc.textContent, /История решений \(6\)/,
    "назначение, отправка, исправления, чек-лист и решение сохраняются в истории");
  assert.ok(calls.some((x) => x.action === "editorial-document-review" && x.payload.reviewAction === "approve" &&
    Object.values(x.payload.checklist).every((item) => item.checked)), "публикация передаёт полный отмеченный чек-лист");

  const openSign = doc.querySelector('[data-edw-open-sign="edoc_ui"]');
  assert.ok(openSign, "опубликованный документ можно подписать");
  openSign.click();
  const signFlow = doc.querySelector('[data-edw-sign-flow="edoc_ui"]');
  assert.equal(signFlow.hidden, false, "панель подписания открывается по кнопке");
  const signatureCodeButton = signFlow.querySelector('[data-edw-sign-code]');
  signatureCodeButton.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(signFlow.querySelector('[data-edw-sign-code-note]').textContent, /o\*\*\*r@example\.ru/,
    "код отправляется на маскированную подтверждённую почту");
  signFlow.querySelector('[data-edw-sign-ack]').checked = true;
  signFlow.querySelector('[data-edw-sign-ack]').dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  const otp = signFlow.querySelector('[data-edw-sign-otp]');
  otp.value = "123456";
  otp.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  const canvas = signFlow.querySelector('[data-edw-sign-canvas]');
  const pointer = (type, x, y) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y }, pointerId: { value: 1 } });
    canvas.dispatchEvent(event);
  };
  pointer("pointerdown", 10, 18);
  pointer("pointermove", 160, 46);
  pointer("pointerup", 160, 46);
  const submitSignature = signFlow.querySelector('[data-edw-sign-submit]');
  assert.equal(submitSignature.disabled, false, "для подписи нужны код, согласие и нарисованный на экране жест");
  submitSignature.click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(calls.some((x) => x.action === "editorial-document-sign" && x.payload.documentId === "edoc_ui" &&
    x.payload.acknowledged === true && !Object.prototype.hasOwnProperty.call(x.payload, "gestureConfirmed") &&
    !Object.prototype.hasOwnProperty.call(x.payload, "stroke")),
    "анимация проведена в интерфейсе, но не передаётся на сервер и не участвует в подтверждении личности");
  assert.match(doc.querySelector('[data-edw-panel=documents]').textContent, /ПОДПИСЬ ПРОВЕРЕНА · ВЕРСИЯ ДЕЙСТВИТЕЛЬНА/,
    "после ответа сервера появляется крупный индикатор действительной подписи");
  const signedDocCard = doc.querySelector('[data-edw-document="edoc_ui"]');
  signedDocCard.querySelector('[data-edw-verify-document="edoc_ui"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(signedDocCard.querySelector('[data-edw-verify-result]').textContent, /Подпись действительна/,
    "проверка подписи показывает серверный результат и хеш");
  signedDocCard.querySelector('[data-edw-revoke-signature="edoc_ui"]').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(calls.some((x) => x.action === "editorial-document-revoke-signature" && x.payload.signatureId === "edsig_ui"),
    "отзыв подписи отправлен отдельным подтверждаемым действием");
  assert.match(doc.querySelector('[data-edw-panel=documents]').textContent, /ПОДПИСЬ ОТОЗВАНА · ВЕРСИЯ НЕДЕЙСТВИТЕЛЬНА/,
    "после отзыва версия документа получает крупный индикатор недействительности");
  assert.equal(errors.length, 0, errors.join("\n"));
  dom.window.close();
  console.log("UI workspace: все проверки пройдены (экранирование, роли, 428-код, навигация).");
})().catch((err) => {
  console.error(err && err.stack || err);
  process.exitCode = 1;
});
