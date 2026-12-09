/* Закрытое рабочее пространство региональных редакций. */
(function () {
  "use strict";
  var host = document.querySelector("[data-editorial-workspace]");
  if (!host || !window.Store) return;

  var selectedId = "";
  var workspace = null;
  var editorials = [];
  var currentUser = null;
  var activeTab = "overview";
  var POWER_LABELS = {
    "workspace.manage": "Настройки редакции",
    "staff.manage": "Назначения и должности",
    "materials.review": "Согласование материалов",
    "documents.review": "Проверка документов редакции",
    "documents.manage": "Документы и постановления",
    "elections.manage": "Выборы главного редактора",
    "veto.issue": "Ввод вето",
    "veto.appeal": "Рассмотрение апелляций",
    "modes.manage": "Режимы и порядок согласования",
  };
  var SECTION_LABELS = {
    news: "Материалы", authors: "Авторы", applications: "Заявки",
    documents: "Документы", staff: "Сотрудники", elections: "Выборы", archive: "Архив",
  };
  var TAB_LABELS = [
    ["overview", "Пульт"], ["staff", "Штат и должности"], ["materials", "Материалы"],
    ["documents", "Документы и правила"], ["elections", "Выборы"],
    ["vetoes", "Вето и апелляции"], ["modes", "Режимы"], ["history", "Журнал"],
  ];
  var DOCUMENT_REVIEW_ITEMS = [
    ["complete", "Все обязательные разделы заполнены"],
    ["facts", "Факты, даты и имена перепроверены"],
    ["sources", "Источники указаны и доступны для проверки"],
    ["privacy", "Права на изображения и персональные данные проверены"],
    ["language", "Текст вычитан; форматирование и ссылки проверены"],
  ];
  var DOCUMENT_REVIEW_LABELS = {
    draft: "Черновик · не отправлен",
    pending_review: "На проверке",
    changes_requested: "Нужны исправления",
    approved: "Проверен и одобрен",
    archived: "В архиве",
  };
  var DOCUMENT_REVIEW_ACTION_LABELS = {
    created: "Создан документ",
    version_created: "Создана новая версия",
    assign: "Назначен проверяющий",
    submit: "Отправлено на проверку",
    checklist: "Обновлён чек-лист",
    request_changes: "Запрошены исправления",
    approve: "Проверено и одобрено",
  };

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }
  function dateLabel(value) {
    if (!value) return "—";
    var d = new Date(value);
    return isNaN(d.getTime()) ? String(value) : d.toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" });
  }
  function inputDate(days, timeOfDay) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    if (timeOfDay) { d.setHours(23, 59, 0, 0); }
    else { d.setHours(12, 0, 0, 0); }
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function badge(text, kind) {
    return '<span class="edw-badge' + (kind ? " edw-badge--" + kind : "") + '">' + esc(text) + "</span>";
  }
  function empty(text) { return '<div class="edw-empty">' + esc(text) + "</div>"; }
  function can(power) { return !!(workspace && workspace.can && workspace.can[power]); }
  function button(label, attrs, cls) {
    return '<button type="button" class="btn btn--sm ' + (cls || "btn--ghost") + '" ' + attrs + '>' + esc(label) + "</button>";
  }
  function memberMap() {
    var out = {};
    (workspace && workspace.members || []).forEach(function (m) { out[m.id] = m; });
    return out;
  }
  function powerChecks(selected) {
    selected = selected || [];
    return '<div class="edw-checks">' + Object.keys(POWER_LABELS).map(function (key) {
      return '<label><input type="checkbox" name="powers" value="' + esc(key) + '"' +
        (selected.indexOf(key) !== -1 ? " checked" : "") + "> " + esc(POWER_LABELS[key]) + "</label>";
    }).join("") + "</div>";
  }
  function memberOptions(selected, ownersAllowed) {
    selected = selected || [];
    var list = workspace ? workspace.members.slice() : [];
    if (!ownersAllowed) list = list.filter(function (m) { return !m.owner; });
    return list.map(function (m) {
      return '<option value="' + esc(m.id) + '"' + (selected.indexOf(m.id) !== -1 ? " selected" : "") + ">" +
        esc(m.name) + (m.owner ? " · владелец" : "") + (m.email ? " · " + esc(m.email) : "") + "</option>";
    }).join("");
  }
  function positionOptions(selected, chiefOnly) {
    return (workspace ? workspace.positions : []).filter(function (p) {
      if (!p.active) return false;
      if (!chiefOnly) return true;
      return /главн.*редактор/i.test(p.title || "");
    }).map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === selected ? " selected" : "") + ">" + esc(p.title) + "</option>";
    }).join("");
  }
  function savedSelection() {
    try { return window.localStorage.getItem("smena_editorial_workspace") || ""; } catch (e) { return ""; }
  }
  function saveSelection(id) {
    try { window.localStorage.setItem("smena_editorial_workspace", id); } catch (e) {}
  }
  function showStatus(text, isError) {
    var el = host.querySelector("[data-edw-status]");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("is-error", !!isError);
  }

  function drawShell() {
    var options = editorials.map(function (ed) {
      return '<option value="' + esc(ed.id) + '"' + (ed.id === selectedId ? " selected" : "") + ">" +
        esc(ed.name) + " · " + esc(ed.region) + "</option>";
    }).join("");
    host.innerHTML =
      '<section class="edw-hero"><div class="wrap edw-hero__grid"><div><span class="kicker">Служебное · закрытая среда</span>' +
      '<h1>Рабочее пространство редакций</h1><p class="lead">Штат, материалы, локальные документы, выборы, вето и режимы — отдельно по каждой редакции.</p>' +
      '<div class="edw-hero__actions"><a class="btn btn--ghost btn--sm" href="/admin">Пульт проекта</a><a class="btn btn--ghost btn--sm" href="/profile">Кабинет</a></div></div>' +
      '<div class="edw-hero__aside"><b>Права проверяет сервер</b><br>Скрытые кнопки не заменяют серверную проверку. Важные изменения подтверждаются кодом из почты и попадают в журнал.</div></div></section>' +
      '<div class="edw-shell"><div class="panel edw-selectbar"><div class="field"><label for="edw-editorial-select">Выберите редакцию</label>' +
      '<select id="edw-editorial-select" data-edw-editorial>' + options + '</select></div>' +
      '<span class="form__note" data-edw-status aria-live="polite"></span></div>' +
      '<div data-edw-workspace></div></div>';
  }

  function drawOverview() {
    var ed = workspace.editorial || {};
    var pending = (workspace.posts || []).filter(function (p) { return p.status === "pending"; }).length;
    var pendingDocuments = (workspace.documents || []).filter(function (d) {
      return d.reviewStatus === "pending_review" && (can("documents.manage") || (currentUser && d.assignedReviewerId === currentUser.id));
    }).length;
    var activeElection = (workspace.elections || []).filter(function (e) { return ["nominations_open", "voting_open"].indexOf(e.status) !== -1; }).length;
    var activeVeto = (workspace.vetoes || []).filter(function (v) { return ["active", "appealed"].indexOf(v.status) !== -1 && !v.expired; }).length;
    var appeals = (workspace.vetoes || []).reduce(function (n, v) {
      return n + (v.appeals || []).filter(function (a) { return a.status === "open"; }).length;
    }, 0);
    var mode = workspace.activeMode;
    var rule = workspace.authorAccessRule || {};
    return '<section class="edw-panel" data-edw-panel="overview">' +
      '<div class="edw-card"><div class="edw-card__head"><div><span class="kicker">' + esc(ed.region || "Регион") +
      '</span><h2>' + esc(ed.name || "Редакция") + '</h2></div>' + badge("Версия пространства " + workspace.version, "good") + '</div>' +
      '<p>' + esc(ed.about || "Локальное рабочее пространство редакции.") + '</p>' +
      '<div class="edw-statbar"><span>Основатель: ' + esc(workspace.founderName || "не указан") + '</span><span>Участников: ' +
      (workspace.members || []).length + '</span><span>Последнее изменение: ' + esc(dateLabel(workspace.updatedAt)) + '</span></div>' +
      '<div class="edw-stats"><div class="edw-stat"><b>' + (workspace.members || []).length + '</b><span>в штате</span></div>' +
      '<div class="edw-stat"><b>' + pending + '</b><span>материалов ждут решения</span></div>' +
      '<div class="edw-stat"><b>' + pendingDocuments + '</b><span>документов ждут проверки</span></div>' +
      '<div class="edw-stat"><b>' + activeElection + '</b><span>активных выборов</span></div>' +
      '<div class="edw-stat"><b>' + (activeVeto + appeals) + '</b><span>вето и апелляции требуют внимания</span></div></div>' +
      '<div class="edw-row"><b>Текущий режим</b><div class="edw-row__meta">' + (mode
        ? esc(mode.name) + " · " + esc(mode.area) + " · " + esc(dateLabel(mode.startAt)) + " — " + esc(dateLabel(mode.endAt))
        : "Активный режим не задан.") + '</div>' + (mode && mode.banner ? '<div class="edw-preview">' + esc(mode.banner) + '</div>' : "") + '</div></div>' +
      '<div class="edw-alert edw-owner-rule"><b>Авторский доступ — отдельное правило Бориса</b>' + esc(rule.confirmation || "Подтверждение Бориса с кодом из почты либо совместно с владельцем.") +
      ' Не включено автоматически: ещё нужно определить, подтверждается ли каждый материал или только выдача авторского доступа. До уточнения действующие правила сайта не меняются.</div>' +
      '<div class="edw-grid" style="margin-top:16px">' +
      '<div class="edw-card"><h3>Роли и назначения</h3><p>Локальные полномочия не меняют глобальную роль участника. Должность, обязанности, срок и основание сохраняются версиями.</p>' +
      button("Открыть штат", 'data-edw-go="staff"', "btn--accent") + '</div>' +
      '<div class="edw-card"><h3>Решения и журнал</h3><p>Вето ограничено редакцией и сроком, содержит основание и допускает обжалование. Запись не удаляется бесследно.</p>' +
      button("Проверить журнал", 'data-edw-go="history"', "btn--accent") + '</div></div></section>';
  }

  function drawStaff() {
    var positions = workspace.positions || [];
    var appointments = workspace.appointments || [];
    var members = workspace.members || [];
    var positionRows = positions.map(function (p) {
      return '<div class="edw-row"><div class="edw-row__top"><b>' + esc(p.title) + '</b>' + badge((p.active ? "действует" : "архив") + " · v" + p.version, p.active ? "good" : "") + '</div>' +
        '<div class="edw-row__meta">Обязанности: ' + esc(p.duties) + '</div><div class="edw-row__meta">Полномочия: ' +
        esc((p.powers || []).map(function (x) { return POWER_LABELS[x] || x; }).join(" · ") || "нет административных полномочий") + '</div>' +
        (can("staff.manage") ? '<div class="edw-row__actions">' + button("Изменить", 'data-edw-edit-position="' + esc(p.id) + '"') + '</div>' : "") + '</div>';
    }).join("");
    var appointmentRows = appointments.slice().reverse().map(function (a) {
      var member = memberMap()[a.userId] || {};
      var active = a.status === "active" && (!a.endAt || new Date(a.endAt).getTime() >= Date.now());
      return '<div class="edw-row"><div class="edw-row__top"><b>' + esc(member.name || a.userName || "Участник") + ' · ' + esc(a.title) +
        '</b>' + badge((active ? "назначен" : (a.status || "завершён")) + " · v" + a.version, active ? "good" : "") + '</div>' +
        '<div class="edw-row__meta">Срок: ' + esc(dateLabel(a.startAt)) + ' — ' + esc(dateLabel(a.endAt)) +
        ' · основание: ' + esc(a.basis) + ' · назначил(а): ' + esc(a.appointedBy || "") + '</div>' +
        '<div class="edw-row__text">' + esc(a.duties) + '</div><div class="edw-row__meta">Полномочия: ' +
        esc((a.powers || []).map(function (x) { return POWER_LABELS[x] || x; }).join(" · ") || "нет") + '</div>' +
        (a.history && a.history.length ? '<details><summary>История версий (' + a.history.length + ')</summary>' +
          a.history.slice().reverse().map(function (v) { return '<p class="edw-row__meta">v' + esc(v.version) + ' · ' + esc(v.title) + ' · ' + esc(v.basis || "") + '</p>'; }).join("") + '</details>' : "") +
        (active && can("staff.manage") ? '<div class="edw-row__actions">' + button("Завершить назначение", 'data-edw-close-appointment="' + esc(a.id) + '"', "btn--ghost") + '</div>' : "") + '</div>';
    }).join("");
    var positionForm = can("staff.manage") ?
      '<div class="edw-card"><h3>Создать или изменить должность</h3><form class="edw-form" data-edw-form="position">' +
      '<input type="hidden" name="id" value=""><div class="field"><label>Название должности</label><input name="title" maxlength="100" required placeholder="Главный редактор отдела"></div>' +
      '<div class="field field--wide"><label>Обязанности</label><textarea name="duties" rows="3" minlength="10" required placeholder="За что отвечает должность"></textarea></div>' +
      '<div class="field field--wide"><label>Полномочия в этой редакции</label>' + powerChecks([]) + '</div>' +
      '<div class="field"><label><input type="checkbox" name="active" checked> Должность действует</label></div>' +
      '<div class="field field--wide"><button class="btn btn--accent btn--sm" type="submit">Сохранить должность</button> <button class="btn btn--ghost btn--sm" type="reset">Очистить</button></div></form></div>' : "";
    var appointmentForm = can("staff.manage") ?
      '<div class="edw-card"><h3>Назначить участника</h3>' + (members.length ?
      '<form class="edw-form" data-edw-form="appointment"><input type="hidden" name="id" value="">' +
      '<div class="field"><label>Участник редакции</label><select name="userId" required><option value="">Выберите</option>' + memberOptions([], true) + '</select></div>' +
      '<div class="field"><label>Должность</label><select name="positionId" required><option value="">Выберите</option>' + positionOptions("") + '</select></div>' +
      '<div class="field"><label>Начало полномочий</label><input type="datetime-local" name="startAt"></div>' +
      '<div class="field"><label>Окончание срока (необязательно)</label><input type="datetime-local" name="endAt"></div>' +
      '<div class="field field--wide"><label>Обязанности в назначении</label><textarea name="duties" rows="3" minlength="10" required></textarea></div>' +
      '<div class="field field--wide"><label>Основание назначения</label><input name="basis" maxlength="500" required placeholder="Постановление, решение, согласие сторон"></div>' +
      '<div class="field field--wide"><label>Выдать из полномочий должности (можно сузить)</label>' + powerChecks([]) + '</div>' +
      '<div class="field field--wide"><button class="btn btn--accent btn--sm" type="submit">Сохранить назначение</button></div></form>' : empty("Сначала примите участника в редакцию.")) + '</div>' : "";
    return '<section class="edw-panel" data-edw-panel="staff"><div class="edw-grid">' +
      '<div class="edw-card"><div class="edw-card__head"><h2>Должности</h2><span>' + positions.length + '</span></div>' + (positionRows || empty("Должностей пока нет.")) + '</div>' +
      '<div class="edw-card"><div class="edw-card__head"><h2>Назначения</h2><span>' + appointments.length + '</span></div>' + (appointmentRows || empty("История назначений появится здесь.")) + '</div>' +
      positionForm + appointmentForm + '</div></section>';
  }

  function previewHtml(text, id) {
    var key = "edw-preview-" + String(id || "text").replace(/[^A-Za-z0-9_-]/g, "_");
    return '<div class="edw-preview-viewer"><div class="edw-preview-tools" role="group" aria-label="Масштаб предпросмотра">' +
      '<span>Предпросмотр</span>' +
      button("−", 'data-edw-preview-zoom="out" data-preview-target="' + esc(key) + '" aria-label="Уменьшить текст"', "btn--ghost") +
      '<output data-edw-preview-scale="' + esc(key) + '" aria-live="polite">100%</output>' +
      button("+", 'data-edw-preview-zoom="in" data-preview-target="' + esc(key) + '" aria-label="Увеличить текст"', "btn--ghost") +
      button("Развернуть на весь экран", 'data-edw-preview-fullscreen="' + esc(key) + '" aria-pressed="false"', "btn--ghost") +
      '</div><div class="edw-preview" id="' + esc(key) + '" data-edw-preview-content="' + esc(key) + '" data-scale="100" tabindex="0">' +
      esc(text) + '</div></div>';
  }

  function drawMaterials() {
    var posts = workspace.posts || [];
    var rows = posts.map(function (p) {
      var status = p.status === "published" ? badge("опубликован", "good") :
        p.status === "pending" ? badge("на согласовании", "warn") : badge(p.status === "rejected" ? "возвращён" : p.status, p.status === "rejected" ? "bad" : "");
      var steps = p.editorialReviewOrder || [];
      var reviews = p.editorialReviews || [];
      var currentStage = Math.min(reviews.length + 1, Math.max(steps.length, 1));
      var stageTitle = steps.length ? "Этап " + currentStage + " из " + steps.length : "Одно согласование";
      return '<article class="edw-row"><div class="edw-row__top"><b>' + esc(p.title || "Без названия") + '</b>' + status +
        (p.vetoed ? badge("действует вето", "bad") : "") + '</div>' +
        '<div class="edw-row__meta">Автор: ' + esc(p.authorName || "не указан") + ' · поступил ' + esc(dateLabel(p.submittedAt)) +
        ' · ' + (p.status === "pending" ? esc(stageTitle) : "этапов согласования: " + reviews.length) + '</div>' +
        (p.reviewNote ? '<div class="edw-alert"><b>Замечание</b>' + esc(p.reviewNote) + '</div>' : "") +
        '<details><summary>Предпросмотр материала</summary><h4>' + esc(p.title || "") + '</h4><p>' + esc(p.excerpt || "") + '</p>' + previewHtml(p.body || "", "post-" + p.id) + '</details>' +
        (reviews.length ? '<details><summary>Журнал согласования</summary>' + reviews.map(function (r, i) {
          return '<p class="edw-row__meta">' + (i + 1) + '. ' + esc(r.by || "") + ' · ' + esc(dateLabel(r.at)) + ' · ' + esc(r.decision || "") +
            (r.note ? ' · ' + esc(r.note) : "") + '</p>';
        }).join("") + '</details>' : "") +
        (p.status === "pending" && can("materials.review") && !p.vetoed ? '<div class="edw-row__actions">' +
          button("Согласовать этап", 'data-edw-review="approve" data-post="' + esc(p.id) + '"', "btn--accent") +
          button("Вернуть с замечанием", 'data-edw-review="reject" data-post="' + esc(p.id) + '"') +
          button("Перейти к вето", 'data-edw-go="vetoes"') + '</div>' : "") + '</article>';
    }).join("");
    return '<section class="edw-panel" data-edw-panel="materials"><div class="edw-card"><div class="edw-card__head"><div><span class="kicker">Предпросмотр и решения</span><h2>Материалы редакции</h2></div>' +
      badge(posts.length + " в архиве", "") + '</div><p class="edw-row__meta">Материал участника редакции попадает сюда автоматически. Общая очередь не может обойти локальный порядок согласования и действующее вето.</p>' +
      (rows || empty("Материалов пока нет.")) + '</div></section>';
  }

  function documentSignaturePanel(record, historical) {
    var report = record.signatureVerification || {};
    var status = report.status || (record.signatureRequired === false ? "not_required" : "unsigned");
    var labels = {
      valid: "ПОДПИСЬ ПРОВЕРЕНА · ВЕРСИЯ ДЕЙСТВИТЕЛЬНА",
      unsigned: "НЕ ПОДПИСАНО · ВЕРСИЯ НЕДЕЙСТВИТЕЛЬНА",
      revoked: "ПОДПИСЬ ОТОЗВАНА · ВЕРСИЯ НЕДЕЙСТВИТЕЛЬНА",
      content_changed: "СОДЕРЖИМОЕ НЕ СОВПАДАЕТ · НЕДЕЙСТВИТЕЛЬНО",
      integrity_error: "ЦЕЛОСТНОСТЬ ЖУРНАЛА НЕ ПОДТВЕРЖДЕНА",
      not_required: "ПОДПИСЬ НЕ ТРЕБУЕТСЯ",
      not_published: "ЧЕРНОВИК ИЛИ АРХИВ · ПОДПИСАНИЕ НЕДОСТУПНО",
    };
    var stateClass = status === "valid" ? "valid" : status === "not_required" ? "optional" :
      status === "not_published" ? "neutral" : "invalid";
    var signatures = report.signatures || [];
    var signatureCards = signatures.map(function (signature) {
      var signatureStatus = signature.status || "integrity_error";
      var signatureLabel = signatureStatus === "valid" ? "ПОДПИСЬ ПРОВЕРЕНА" :
        signatureStatus === "revoked" ? "ОТОЗВАНА · НЕ ДЕЙСТВУЕТ" :
        signatureStatus === "content_changed" ? "ВЕРСИЯ ИЗМЕНЕНА" : "ПРОВЕРКА ЦЕЛОСТНОСТИ НЕ ПРОЙДЕНА";
      var signatureClass = signatureStatus === "valid" ? "valid" : "invalid";
      var canRevoke = !historical && signatureStatus !== "revoked" &&
        (can("documents.manage") || (currentUser && currentUser.id === signature.signerId));
      return '<div class="edw-signature-card edw-signature-card--' + signatureClass + '"><img src="/assets/img/logo-mark.png" alt="Логотип Смены контента">' +
        '<div class="edw-signature-card__content"><div class="edw-signature-indicator edw-signature-indicator--' + signatureClass + '">' + esc(signatureLabel) + '</div>' +
        '<h3>' + esc(signature.signerName || "Участник редакции") + '</h3><p>Подписано: ' + esc(dateLabel(signature.signedAt)) +
        ' · версия ' + esc(signature.version) + (signature.emailMasked ? ' · ' + esc(signature.emailMasked) : "") + '</p>' +
        '<code>SHA-256 · ' + esc(signature.digest || "нет хеша") + '</code>' +
        (signatureStatus === "revoked" ? '<p class="edw-signature-revocation"><b>Отозвал(а):</b> ' + esc(signature.revokedBy || "") +
          ' · ' + esc(dateLabel(signature.revokedAt)) + '<br><b>Основание:</b> ' + esc(signature.revocationReason || "не указано") + '</p>' : "") +
        (canRevoke ? '<div class="edw-row__actions">' + button("Отозвать подпись и признать версию недействительной",
          'data-edw-revoke-signature="' + esc(record.id) + '" data-signature="' + esc(signature.id) + '"', "btn--ghost") + '</div>' : "") +
        '</div></div>';
    }).join("");
    var events = record.signatureEvents || [];
    var eventRows = events.slice().reverse().map(function (event) {
      var signed = event.type === "signed";
      return '<div class="edw-signature-event"><b>' + (signed ? "Подпись добавлена" : event.type === "revoked" ? "Подпись отозвана" : "Событие подписи") + '</b>' +
        '<span>' + esc(dateLabel(event.at)) + ' · версия ' + esc(event.documentVersion || "—") + ' · ' +
        esc(signed ? (event.signerName || "Участник") : (event.actorName || "Ответственный")) + '</span>' +
        (event.reason ? '<p>' + esc(event.reason) + '</p>' : "") +
        '<small>' + (event.integrityValid ? "Запись подтверждена серверным журналом" : "Целостность записи не подтверждена") + '</small></div>';
    }).join("");
    var actions = historical ? "" : '<div class="edw-row__actions">' +
      button("Проверить подписи", 'data-edw-verify-document="' + esc(record.id) + '"', "btn--ghost") +
      (can("documents.manage") && record.status === "published" && ["revoked", "content_changed", "integrity_error"].indexOf(status) === -1
        ? button("Подписать этой версией", 'data-edw-open-sign="' + esc(record.id) + '"', "btn--accent") : "") + '</div>';
    var signFlow = !historical && can("documents.manage") && record.status === "published" &&
      ["revoked", "content_changed", "integrity_error"].indexOf(status) === -1 ?
      '<div class="edw-sign-flow" data-edw-sign-flow="' + esc(record.id) + '" hidden>' +
      '<h3>Подписание версии ' + esc(record.version || 1) + '</h3><p>Проведите пальцем или мышью по полю — появится визуальный штрих. Он нужен только для анимации и не сохраняется.</p>' +
      '<canvas class="edw-sign-canvas" width="720" height="150" data-edw-sign-canvas aria-label="Поле для визуального штриха подписи"></canvas>' +
      '<div class="edw-row__actions"><button type="button" class="btn btn--ghost btn--sm" data-edw-sign-clear>Очистить штрих</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-edw-sign-code>Получить код на почту</button></div>' +
      '<p class="edw-sign-flow__note" data-edw-sign-code-note aria-live="polite">Код действует 10 минут и относится только к этой версии документа.</p>' +
      '<label class="edw-sign-ack"><input type="checkbox" data-edw-sign-ack> Я ознакомился(лась) с текстом именно этой версии и подтверждаю внутреннюю подпись проекта.</label>' +
      '<div class="edw-sign-code"><label for="edw-code-' + esc(record.id) + '">Шесть цифр из письма</label>' +
      '<input id="edw-code-' + esc(record.id) + '" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" data-edw-sign-otp>' +
      '<button type="button" class="btn btn--accent" data-edw-sign-submit disabled>Подписать документ</button></div>' +
      '<p class="edw-sign-flow__result" data-edw-sign-result role="status" aria-live="polite"></p>' +
      '<p class="edw-signature-disclaimer"><b>Важно:</b> это внутренняя подпись проекта, не УКЭП. Она не заменяет квалифицированную подпись, если такая требуется законом. Рисунок штриха не является способом идентификации.</p></div>' : "";
    return '<div class="edw-signature-block"><div class="edw-signature-status edw-signature-status--' + stateClass + '"><img src="/assets/img/logo-mark.png" alt="Логотип Смены контента">' +
      '<div><span>СМЕНА КОНТЕНТА · ПОДПИСЬ ПРОЕКТА</span><strong>' + esc(labels[status] || "СТАТУС ПОДПИСИ НЕИЗВЕСТЕН") + '</strong>' +
      '<small>Версия ' + esc(report.version || record.version || 1) + ' · SHA-256 ' + esc(report.digest || "недоступен") + '</small></div></div>' +
      (signatureCards || '<p class="edw-row__meta">' + (status === "unsigned" ? "Для опубликованного документа нужна хотя бы одна действующая подпись." :
        status === "not_required" ? "Эта версия помечена как не требующая подписи." : "Подписей для этой версии пока нет.") + '</p>') +
      (events.length ? '<details class="edw-signature-journal"><summary>Журнал подписи (' + events.length + ')</summary>' + eventRows + '</details>' : "") +
      actions + '<div class="edw-signature-verify-result" data-edw-verify-result aria-live="polite"></div>' + signFlow + '</div>';
  }

  function documentReviewPanel(record, historical) {
    var status = record.reviewStatus || (record.status === "published" ? "approved" : record.status === "archived" ? "archived" : "draft");
    var statusKind = status === "approved" ? "good" : status === "pending_review" ? "warn" :
      status === "changes_requested" ? "bad" : "";
    var reviewerId = record.assignedReviewerId || "";
    var reviewer = memberMap()[reviewerId];
    var reviewerName = reviewer ? reviewer.name : (record.assignedReviewerName || "не назначен");
    var isManager = can("documents.manage");
    var isAssignedReviewer = !!(currentUser && reviewerId && currentUser.id === reviewerId);
    var canReviewThis = (can("documents.review") || isManager) && (isManager || isAssignedReviewer);
    var checklist = record.reviewChecklist || {};
    var checklistView = DOCUMENT_REVIEW_ITEMS.map(function (item) {
      var state = checklist[item[0]] || {};
      return '<label class="edw-review-check"><input type="checkbox" data-edw-doc-check-item="' + esc(item[0]) + '"' +
        (state.checked ? " checked" : "") + '><span>' + esc(item[1]) + '</span><textarea data-edw-doc-check-note="' + esc(item[0]) + '" rows="1" maxlength="300" placeholder="Комментарий по пункту (необязательно)">' +
        esc(state.note || "") + '</textarea></label>';
    }).join("");
    var assignment = "";
    if (!historical && isManager && !["approved", "archived"].includes(status) && record.status !== "archived") {
      var reviewers = (workspace.members || []).filter(function (m) { return m.canReviewDocuments; });
      var options = reviewers.map(function (m) {
        return '<option value="' + esc(m.id) + '"' + (m.id === reviewerId ? " selected" : "") + '>' + esc(m.name) +
          (m.positions && m.positions.length ? " · " + esc(m.positions.join(", ")) : "") + '</option>';
      }).join("");
      assignment = '<div class="edw-review-assignment"><label for="edw-reviewer-' + esc(record.id) + '">Проверяющий</label>' +
        '<select id="edw-reviewer-' + esc(record.id) + '" data-edw-doc-reviewer="' + esc(record.id) + '"><option value="">Не назначен</option>' + options + '</select>' +
        button("Сохранить назначение", 'data-edw-doc-assign="' + esc(record.id) + '" data-version="' + esc(record.version || 1) + '"', "btn--ghost") +
        (reviewers.length ? "" : '<p class="edw-row__meta">Нет активных участников с полномочием проверки документов. Сначала назначьте такое полномочие в разделе «Штат и должности».</p>') + '</div>';
    }
    var workflowActions = "";
    if (!historical && isManager && record.status === "draft" && ["draft", "changes_requested"].includes(status)) {
      workflowActions += reviewerId
        ? button("Отправить проверяющему", 'data-edw-doc-submit="' + esc(record.id) + '" data-version="' + esc(record.version || 1) + '"', "btn--accent")
        : '<span class="edw-row__meta">Назначьте проверяющего перед отправкой.</span>';
    }
    var reviewForm = !historical && status === "pending_review" && canReviewThis ?
      '<div class="edw-review-checklist"><h4>Чек-лист проверки</h4><div class="edw-review-checklist__items">' + checklistView + '</div>' +
      '<div class="edw-row__actions">' +
      button("Сохранить чек-лист", 'data-edw-doc-checklist="' + esc(record.id) + '" data-version="' + esc(record.version || 1) + '"', "btn--ghost") +
      button("Запросить исправления", 'data-edw-doc-changes="' + esc(record.id) + '" data-version="' + esc(record.version || 1) + '"', "btn--ghost") +
      button("Принять и опубликовать", 'data-edw-doc-approve="' + esc(record.id) + '" data-version="' + esc(record.version || 1) + '"', "btn--accent") +
      '</div><p class="edw-row__meta">Для принятия нужно отметить все пункты. Решение останется в истории; версия будет опубликована, но при предварительной настройке подписи — недействительна до подписания.</p></div>' : "";
    var history = (record.reviewHistory || []).slice().reverse().map(function (event) {
      var action = DOCUMENT_REVIEW_ACTION_LABELS[event.action] || event.action || "Решение";
      var transition = event.from || event.to ? ' · ' + (DOCUMENT_REVIEW_LABELS[event.from] || event.from || "—") + ' → ' +
        (DOCUMENT_REVIEW_LABELS[event.to] || event.to || "—") : "";
      return '<div class="edw-review-event"><b>' + esc(action) + '</b>' +
        '<span>v' + esc(event.version || 1) + ' · ' + esc(dateLabel(event.at)) + ' · ' + esc(event.by || "Участник") + transition + '</span>' +
        (event.reviewerName ? '<small>Проверяющий: ' + esc(event.reviewerName) + '</small>' : "") +
        (event.note ? '<p>' + esc(event.note) + '</p>' : "") + '</div>';
    }).join("");
    return '<div class="edw-document-review"><div class="edw-document-review__head"><b>Проверка документа</b>' + badge(DOCUMENT_REVIEW_LABELS[status] || status, statusKind) + '</div>' +
      '<p class="edw-row__meta">' + (reviewerId ? 'Проверяющий: ' + esc(reviewerName) : 'Проверяющий ещё не назначен') +
      (record.submittedByName ? ' · отправил(а): ' + esc(record.submittedByName) : "") + '</p>' +
      assignment + (workflowActions ? '<div class="edw-row__actions">' + workflowActions + '</div>' : "") + reviewForm +
      ((record.reviewHistory || []).length ? '<details class="edw-review-history"><summary>История решений (' + record.reviewHistory.length + ')</summary>' + history + '</details>' : "") +
      '</div>';
  }

  function drawDocuments() {
    var docs = workspace.documents || [];
    var rows = docs.slice().reverse().map(function (d) {
      var status = d.status === "published" ? badge("опубликован", "good") : d.status === "draft" ? badge("черновик", "warn") : badge("архив", "");
      var history = d.history && d.history.length ? '<details><summary>История версий (' + d.history.length + ')</summary>' + d.history.slice().reverse().map(function (v) {
        return '<article class="edw-history-version"><div class="edw-row__meta">Версия ' + esc(v.version) + ' · ' + esc(dateLabel(v.updatedAt || v.createdAt)) + ' · ' + esc(v.title) +
          previewHtml(v.body || "", "doc-history-" + d.id + "-v" + v.version) + documentReviewPanel(v, true) + documentSignaturePanel(v, true) + '</div></article>';
      }).join("") + '</details>' : "";
      return '<article class="edw-row" data-edw-document="' + esc(d.id) + '"><div class="edw-row__top"><b>' + esc(d.title) + '</b>' + status + badge((d.type || "документ") + " · v" + (d.version || 1), "") + '</div>' +
        '<div class="edw-row__meta">Область: ' + esc(d.scope || "редакция") + ' · изменён ' + esc(dateLabel(d.updatedAt)) + ' · ' + esc(d.updatedBy || d.createdBy || "") + '</div>' +
        '<details><summary>Предпросмотр документа · ' + esc((d.body || "").length) + ' знаков</summary>' + previewHtml(d.body || "", "doc-current-" + d.id) + '</details>' +
        documentReviewPanel(d, false) + documentSignaturePanel(d, false) + history +
        (can("documents.manage") ? '<div class="edw-row__actions">' + button("Редактировать · создать версию", 'data-edw-edit-document="' + esc(d.id) + '"') + '</div>' : "") + '</article>';
    }).join("");
    var form = can("documents.manage") ?
      '<div class="edw-card"><h3>Создать документ или новую версию</h3><form class="edw-form" data-edw-form="document">' +
      '<input type="hidden" name="id" value=""><div class="field"><label>Вид записи</label><select name="type"><option value="rule">Локальное правило</option><option value="document">Документ</option><option value="resolution">Постановление</option><option value="minutes">Протокол</option></select></div>' +
      '<div class="field"><label>Статус версии</label><select name="status"><option value="draft">Черновик · отправить на проверку</option><option value="archived">В архив</option></select></div>' +
      '<div class="field field--wide"><label>Название</label><input name="title" required maxlength="160"></div>' +
      '<div class="field field--wide"><label>Область действия</label><input name="scope" maxlength="160" placeholder="Редакция / район / раздел"></div>' +
      '<div class="field field--wide"><label>Текст (обычный текст, не код)</label><textarea name="body" rows="8" minlength="10" required placeholder="Текст хранится как данные и показывается безопасно"></textarea></div>' +
      '<div class="field field--wide"><label><input type="checkbox" name="signatureRequired" checked> Для действительности этой версии нужна внутренняя подпись проекта</label><p class="edw-row__meta">Обязательность подписи по всем документам или только по выбранным типам ещё не согласована; значение по умолчанию предварительное.</p></div>' +
      '<div class="field field--wide"><button class="btn btn--accent btn--sm" type="submit">Сохранить версию</button> <button class="btn btn--ghost btn--sm" type="reset">Очистить</button></div></form></div>' : "";
    return '<section class="edw-panel" data-edw-panel="documents"><div class="edw-grid">' + form +
      '<div class="edw-card"><div class="edw-card__head"><h2>Правила, документы и постановления</h2><span>' + docs.length + '</span></div>' +
      '<div class="edw-signature-disclaimer"><b>Внутренний стандарт подписи.</b> Код приходит на подтверждённую почту; контрольная сумма связывает запись с версией документа. Подпись проекта не является УКЭП. Рисованный штрих — только анимация: он не сохраняется и не используется для идентификации.</div>' +
      '<p class="edw-row__meta">Новая версия проходит отдельный маршрут «черновик → проверка по чек-листу → одобрение или запрос исправлений». Изменение документа создаёт новую неподписанную версию; решения и прежние подписи остаются в истории. Пока охват обязательной подписи не согласован, `signatureRequired=true` для новых и старых записей — предварительное значение.</p>' +
      (rows || empty("Документов ещё нет.")) + '</div></div></section>';
  }

  function drawElections() {
    var elections = workspace.elections || [];
    var members = (workspace.members || []).filter(function (m) { return !m.owner; });
    var rows = elections.slice().reverse().map(function (e) {
      var stateText = { nominations_open: "выдвижение кандидатов", voting_open: "голосование", completed: "завершены", tied: "ничья · нужен новый тур", no_result: "нет результата", cancelled: "отменены" }[e.status] || e.status;
      var stateKind = e.status === "completed" ? "good" : (e.status === "voting_open" || e.status === "nominations_open") ? "warn" : e.status === "cancelled" ? "bad" : "";
      var candidates = (e.nominations || []).map(function (n) {
        return '<div class="edw-row"><b>' + esc(n.name) + '</b><p class="edw-row__text">' + esc(n.statement) + '</p>' +
          (e.protocol ? badge("Голосов: " + ((e.protocol.tally || []).filter(function (x) { return x.name === n.name; })[0] || {}).votes || 0, "") : "") + '</div>';
      }).join("");
      var managerView = e.eligibleCandidates ? '<details><summary>Зафиксированные списки допуска</summary><p class="edw-row__meta"><b>Кандидаты:</b> ' +
        esc(e.eligibleCandidates.map(function (id) { return memberMap()[id] ? memberMap()[id].name : "Владелец проекта"; }).join(", ")) + '</p><p class="edw-row__meta"><b>Избиратели:</b> ' +
        esc(e.eligibleVoters.map(function (id) { return memberMap()[id] ? memberMap()[id].name : "Владелец проекта"; }).join(", ")) + '</p></details>' : "";
      var protocol = e.protocol ? '<div class="edw-alert"><b>Протокол подсчёта</b>Подано: ' + e.protocol.votesCast + ' из ' + e.protocol.eligibleVoters +
        ' · явка ' + e.protocol.turnoutPercent + '% · ' + esc(e.protocol.method || "") +
        (e.protocol.winnerName ? '<br>Избран(а): ' + esc(e.protocol.winnerName) + ' · ' + e.protocol.winnerVotes + ' голос(а).' : "") +
        ((e.protocol.tally || []).map(function (x) { return '<div>' + esc(x.name) + ' — ' + esc(x.votes) + '</div>'; }).join("")) + '</div>' : "";
      var nominate = e.canNominate ? '<form class="edw-form" data-edw-form="nominate" style="margin-top:12px"><input type="hidden" name="electionId" value="' + esc(e.id) + '">' +
        '<div class="field field--wide"><label>Программа кандидата (от 30 символов)</label><textarea name="statement" minlength="30" rows="3" required></textarea></div><div class="field"><button class="btn btn--accent btn--sm" type="submit">Подать кандидатуру</button></div></form>' : "";
      var vote = e.canVote ? '<form class="edw-actions" data-edw-form="vote"><input type="hidden" name="electionId" value="' + esc(e.id) + '"><label>Ваш голос: <select name="candidateId" required>' +
        (e.nominations || []).map(function (n) { return '<option value="' + esc(n.userId) + '">' + esc(n.name) + '</option>'; }).join("") + '</select></label><button class="btn btn--accent btn--sm" type="submit">Отдать один тайный голос</button></form>' :
        (e.status === "voting_open" && e.hasVoted ? '<p class="edw-row__meta">Ваш бюллетень принят; изменить его нельзя. Подсчёт не раскрывается до завершения голосования.</p>' : "");
      var actions = "";
      if (can("elections.manage") && ["nominations_open", "voting_open"].indexOf(e.status) !== -1) {
        var canStart = e.status === "nominations_open" && Date.now() >= new Date(e.nominationEndsAt).getTime();
        var canClose = e.status === "voting_open" && Date.now() >= new Date(e.votingEndsAt).getTime();
        actions = '<div class="edw-row__actions">' + (e.status === "nominations_open" ? button(canStart ? "Начать голосование" : "Выдвижение до " + dateLabel(e.nominationEndsAt),
          'data-edw-election-start="' + esc(e.id) + '"' + (canStart ? "" : " disabled"), canStart ? "btn--accent" : "btn--ghost") : "") +
          (e.status === "voting_open" ? button(canClose ? "Закрыть и подсчитать" : "Голосование до " + dateLabel(e.votingEndsAt),
            'data-edw-election-close="' + esc(e.id) + '"' + (canClose ? "" : " disabled"), canClose ? "btn--accent" : "btn--ghost") : "") +
          button("Отменить с основанием", 'data-edw-election-cancel="' + esc(e.id) + '"', "btn--ghost") + '</div>';
      }
      return '<article class="edw-row"><div class="edw-row__top"><b>' + esc(e.title) + '</b>' + badge(stateText, stateKind) + '</div>' +
        '<div class="edw-row__meta">Должность: ' + esc(e.positionTitle) + ' · кандидаты до ' + esc(dateLabel(e.nominationEndsAt)) +
        ' · голосование до ' + esc(dateLabel(e.votingEndsAt)) + ' · срок должности до ' + esc(dateLabel(e.termEndsAt)) + '</div>' +
        '<div class="edw-row__meta">Допущено кандидатов: ' + e.candidateCount + ' · избирателей: ' + e.voterCount +
        ' · владелец может быть кандидатом: ' + (e.ownerCandidateAllowed ? "да" : "нет") + ' · голосовать: ' + (e.ownerVoterAllowed ? "да" : "нет") + '</div>' +
        managerView + (candidates || empty("Кандидатуры пока не поданы.")) + nominate + vote + protocol + actions + '</article>';
    }).join("");
    var form = can("elections.manage") ? '<div class="edw-card"><h3>Настроить выборы главного редактора</h3>' +
      '<p class="edw-row__meta">Список кандидатов и избирателей фиксируется при создании и повторно — перед голосованием. Владелец проекта по умолчанию не участвует; оба варианта включаются отдельно.</p>' +
      '<form class="edw-form" data-edw-form="election"><div class="field field--wide"><label>Название выборов</label><input name="title" maxlength="140" placeholder="Выборы главного редактора области"></div>' +
      '<div class="field"><label>Должность</label><select name="positionId" required>' + positionOptions("ep_chief_editor", true) + '</select></div>' +
      '<div class="field"><label>Окончание выдвижения</label><input type="datetime-local" name="nominationEndsAt" value="' + inputDate(1, true) + '" required></div>' +
      '<div class="field"><label>Окончание голосования</label><input type="datetime-local" name="votingEndsAt" value="' + inputDate(2, true) + '" required></div>' +
      '<div class="field"><label>Окончание срока полномочий</label><input type="datetime-local" name="termEndsAt" value="' + inputDate(367, true) + '" required></div>' +
      '<div class="field field--wide"><label>Кто может выдвигаться</label><select name="candidateIds" multiple size="5">' + memberOptions(members.map(function (m) { return m.id; }), false) + '</select><small>По умолчанию выбран весь штат; удерживайте Ctrl/⌘, чтобы изменить список.</small></div>' +
      '<div class="field field--wide"><label>Кто голосует</label><select name="voterIds" multiple size="5">' + memberOptions(members.map(function (m) { return m.id; }), false) + '</select><small>Список избирателей фиксируется сервером до открытия урны.</small></div>' +
      '<div class="field field--wide edw-checks"><label><input type="checkbox" name="ownerCandidateAllowed"> Владелец проекта может выдвигаться</label>' +
      '<label><input type="checkbox" name="ownerVoterAllowed"> Владелец проекта может голосовать</label></div>' +
      '<div class="field field--wide"><button class="btn btn--accent btn--sm" type="submit">Открыть выдвижение</button></div></form></div>' : "";
    return '<section class="edw-panel" data-edw-panel="elections"><div class="edw-grid">' + form +
      '<div class="edw-card"><div class="edw-card__head"><h2>Выборы и протоколы</h2><span>' + elections.length + '</span></div>' +
      (rows || empty("Выборов пока нет.")) + '</div></div></section>';
  }

  function drawVetoes() {
    var vetoes = workspace.vetoes || [];
    var postOptions = (workspace.posts || []).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.title || p.id) + ' · ' + esc(p.status) + '</option>';
    }).join("");
    var form = can("veto.issue") ? '<div class="edw-card"><h3>Ввести вето</h3><p class="edw-row__meta">Вето не удаляет материал. Оно действует по выбранной области ограниченный срок; причина, автор решения и все апелляции сохраняются.</p>' +
      '<form class="edw-form" data-edw-form="veto"><div class="field"><label>Область</label><select name="scope"><option value="material">Один материал</option><option value="editorial">Вся редакция</option></select></div>' +
      '<div class="field"><label>Срок, дней</label><input type="number" name="days" min="1" max="365" value="7" required></div>' +
      '<div class="field field--wide"><label>Материал (для точечного вето)</label><select name="postId"><option value="">Выберите материал</option>' + postOptions + '</select></div>' +
      '<div class="field field--wide"><label>Основание вето</label><textarea name="reason" rows="4" minlength="10" maxlength="1000" required placeholder="Чёткая причина, предел области и что должно быть исправлено"></textarea></div>' +
      '<div class="field field--wide"><button class="btn btn--accent btn--sm" type="submit">Ввести вето и записать в журнал</button></div></form></div>' : "";
    var rows = vetoes.slice().reverse().map(function (v) {
      var label = v.scope === "editorial" ? "вся редакция" : "материал " + (v.postId || "");
      var state = v.expired ? "срок истёк" : v.status === "lifted" ? "снято" : v.status === "appealed" ? "обжалуется" : v.status === "active" ? "действует" : v.status;
      var kind = v.status === "active" && !v.expired ? "bad" : v.status === "appealed" ? "warn" : "";
      var appeals = (v.appeals || []).map(function (a) {
        return '<div class="edw-row"><b>Апелляция · ' + esc(a.name || "участник") + '</b> ' + badge(a.status === "open" ? "на рассмотрении" : a.status, a.status === "open" ? "warn" : "") +
          '<div class="edw-row__meta">' + esc(dateLabel(a.at)) + '</div><div class="edw-row__text">' + esc(a.note) + '</div>' +
          (a.decisionNote ? '<div class="edw-row__meta">Решение: ' + esc(a.decisionNote) + '</div>' : "") +
          (a.status === "open" && can("veto.appeal") ? '<form class="edw-actions" data-edw-form="veto-review"><input type="hidden" name="vetoId" value="' + esc(v.id) + '"><input type="hidden" name="appealId" value="' + esc(a.id) + '">' +
            '<label>Основание решения <input name="note" minlength="10" required></label><button class="btn btn--accent btn--sm" name="decision" value="lift">Снять вето</button><button class="btn btn--ghost btn--sm" name="decision" value="uphold">Оставить</button></form>' : "") + '</div>';
      }).join("");
      var appealForm = ["active", "appealed"].indexOf(v.status) !== -1 && !v.expired ?
        '<form class="edw-form" data-edw-form="appeal"><input type="hidden" name="vetoId" value="' + esc(v.id) + '"><div class="field field--wide"><label>Обжаловать вето</label>' +
        '<textarea name="note" minlength="10" rows="3" required placeholder="Доводы для пересмотра"></textarea></div><div class="field"><button class="btn btn--ghost btn--sm" type="submit">Подать апелляцию</button></div></form>' : "";
      return '<article class="edw-row"><div class="edw-row__top"><b>' + esc(label) + '</b>' + badge(state, kind) + '</div>' +
        '<div class="edw-row__meta">Введено: ' + esc(dateLabel(v.createdAt)) + ' · до: ' + esc(dateLabel(v.endsAt)) + ' · ' + esc(v.issuedBy || "") + '</div>' +
        '<div class="edw-alert"><b>Основание</b>' + esc(v.reason) + '</div>' + appealForm + appeals +
        (v.history && v.history.length ? '<details><summary>История решений (' + v.history.length + ')</summary>' + v.history.map(function (h) {
          return '<p class="edw-row__meta">' + esc(dateLabel(h.at)) + ' · ' + esc(h.by) + ' · ' + esc(h.action) + ' · ' + esc(h.reason || "") + '</p>';
        }).join("") + '</details>' : "") + '</article>';
    }).join("");
    return '<section class="edw-panel" data-edw-panel="vetoes"><div class="edw-grid">' + form +
      '<div class="edw-card"><div class="edw-card__head"><h2>Вето и апелляции</h2><span>' + vetoes.length + '</span></div>' +
      (rows || empty("Вето не зарегистрированы.")) + '</div></div></section>';
  }

  function drawModes() {
    var modes = workspace.modes || [];
    var orderPositions = (workspace.positions || []).filter(function (p) { return p.active && (p.powers || []).indexOf("materials.review") !== -1; });
    var rows = modes.slice().reverse().map(function (m) {
      return '<article class="edw-row"><div class="edw-row__top"><b>' + esc(m.name) + '</b>' + badge(m.status === "published" ? "опубликован" : m.status, m.status === "published" ? "good" : "warn") + badge("v" + m.version, "") + '</div>' +
        '<div class="edw-row__meta">Область: ' + esc(m.scope) + ' · ' + esc(m.area) + ' · ' + esc(dateLabel(m.startAt)) + ' — ' + esc(dateLabel(m.endAt)) + '</div>' +
        (m.banner ? '<div class="edw-preview">' + esc(m.banner) + '</div>' : '<p class="edw-row__meta">Баннер не задан.</p>') +
        '<div class="edw-row__meta">Доступные разделы: ' + esc((m.sections || []).map(function (s) { return SECTION_LABELS[s] || s; }).join(" · ") || "не выбраны") +
        '<br>Порядок согласования: ' + esc((m.approvalOrder || []).map(function (id) { var p = orderPositions.filter(function (x) { return x.id === id; })[0]; return p ? p.title : id; }).join(" → ") || "одно решение уполномоченного редактора") + '</div>' +
        (m.history && m.history.length ? '<details><summary>История версий (' + m.history.length + ')</summary>' + m.history.slice().reverse().map(function (v) {
          return '<p class="edw-row__meta">v' + esc(v.version) + ' · ' + esc(v.name) + ' · ' + esc(v.area) + ' · ' + esc(dateLabel(v.updatedAt)) + '</p>';
        }).join("") + '</details>' : "") +
        (can("modes.manage") ? '<div class="edw-row__actions">' + button("Изменить режим", 'data-edw-edit-mode="' + esc(m.id) + '"') + '</div>' : "") + '</article>';
    }).join("");
    var form = can("modes.manage") ? '<div class="edw-card"><h3>Конструктор режима</h3><p class="edw-row__meta">Поля принимают текст и список разделов. Исполняемый код здесь отсутствует.</p>' +
      '<form class="edw-form" data-edw-form="mode"><input type="hidden" name="id" value=""><div class="field"><label>Название</label><input name="name" required maxlength="100"></div>' +
      '<div class="field"><label>Статус</label><select name="status"><option value="draft">Черновик</option><option value="published">Опубликовать</option><option value="archived">В архив</option></select></div>' +
      '<div class="field"><label>Область действия</label><select name="scope"><option value="editorial">Редакция</option><option value="region">Регион</option><option value="section">Раздел</option></select></div>' +
      '<div class="field"><label>Область / раздел</label><input name="area" required maxlength="120" placeholder="Редакция / регион / раздел"></div>' +
      '<div class="field"><label>Начало периода</label><input type="datetime-local" name="startAt" value="' + inputDate(0, false) + '" required></div>' +
      '<div class="field"><label>Окончание периода</label><input type="datetime-local" name="endAt" value="' + inputDate(30, true) + '" required></div>' +
      '<div class="field field--wide"><label>Баннер / текст режима</label><textarea name="banner" rows="3" maxlength="400" placeholder="Текст увидят участники редакции"></textarea></div>' +
      '<div class="field field--wide"><label>Доступные разделы</label><div class="edw-checks">' + Object.keys(SECTION_LABELS).map(function (key) {
        return '<label><input type="checkbox" name="sections" value="' + key + '"> ' + SECTION_LABELS[key] + '</label>';
      }).join("") + '</div></div>' +
      '<div class="field field--wide"><label>Порядок согласования (удерживайте Ctrl/⌘ для нескольких этапов)</label><select name="approvalOrder" multiple size="4">' +
        orderPositions.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.title) + '</option>'; }).join("") + '</select><small>Если порядок пуст, требуется одно решение уполномоченного редактора.</small></div>' +
      '<div class="field field--wide"><button class="btn btn--accent btn--sm" type="submit">Сохранить режим</button> <button class="btn btn--ghost btn--sm" type="reset">Очистить</button></div></form></div>' : "";
    return '<section class="edw-panel" data-edw-panel="modes"><div class="edw-grid">' + form +
      '<div class="edw-card"><div class="edw-card__head"><h2>Режимы и тексты</h2><span>' + modes.length + '</span></div>' +
      (rows || empty("Режимы ещё не настроены.")) + '</div></div></section>';
  }

  function drawHistory() {
    var history = workspace.history || [];
    var rows = history.map(function (h) {
      return '<div class="edw-row"><div class="edw-row__top"><b>' + esc(h.action || "изменение") + '</b><span class="edw-row__meta">' + esc(dateLabel(h.at)) + '</span></div>' +
        '<div class="edw-row__meta">' + esc(h.by || "") + ' · ' + esc(h.details || "") + '</div></div>';
    }).join("");
    return '<section class="edw-panel" data-edw-panel="history"><div class="edw-card"><div class="edw-card__head"><h2>Журнал редакции</h2><span>' + history.length + ' последних записей</span></div>' +
      '<p class="edw-row__meta">Решения по должностям, документам, выборам и вето не стираются при обновлении интерфейса.</p>' +
      '<div class="edw-timeline">' + (rows || empty("Изменений пока нет.")) + '</div></div></section>';
  }

  function setSignResult(flow, message, isError) {
    var out = flow && flow.querySelector("[data-edw-sign-result]");
    if (!out) return;
    out.textContent = message || "";
    out.classList.toggle("is-error", !!isError);
  }
  function syncSignButton(flow) {
    if (!flow) return;
    var canvas = flow.querySelector("[data-edw-sign-canvas]");
    var ack = flow.querySelector("[data-edw-sign-ack]");
    var code = flow.querySelector("[data-edw-sign-otp]");
    var buttonEl = flow.querySelector("[data-edw-sign-submit]");
    if (!buttonEl) return;
    buttonEl.disabled = !(flow.dataset.challengeId && canvas && canvas.dataset.drawn === "true" &&
      ack && ack.checked && code && /^[0-9]{6}$/.test(code.value.trim()));
  }
  function clearSignatureCanvas(canvas) {
    if (!canvas) return;
    try {
      var ctx = canvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    } catch (e) {}
    canvas.dataset.drawn = "false";
    canvas.classList.remove("has-mark");
    var flow = canvas.closest("[data-edw-sign-flow]");
    if (flow) syncSignButton(flow);
  }
  function initSignatureCanvases(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll("[data-edw-sign-canvas]"), function (canvas) {
      if (canvas.dataset.ready === "true") return;
      canvas.dataset.ready = "true";
      canvas.dataset.drawn = "false";
      var ctx;
      try { ctx = canvas.getContext("2d"); } catch (e) { ctx = null; }
      if (!ctx) return;
      ctx.strokeStyle = "#ff5c1a";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      var drawing = false;
      var distance = 0;
      var last = null;
      function point(event) {
        var rect = canvas.getBoundingClientRect();
        var scaleX = rect.width ? canvas.width / rect.width : 1;
        var scaleY = rect.height ? canvas.height / rect.height : 1;
        return { x: (event.clientX - (rect.left || 0)) * scaleX, y: (event.clientY - (rect.top || 0)) * scaleY };
      }
      canvas.addEventListener("pointerdown", function (event) {
        event.preventDefault();
        drawing = true;
        distance = 0;
        last = point(event);
        ctx.beginPath();
        ctx.moveTo(last.x, last.y);
        try { canvas.setPointerCapture(event.pointerId); } catch (e) {}
      });
      canvas.addEventListener("pointermove", function (event) {
        if (!drawing || !last) return;
        event.preventDefault();
        var next = point(event);
        distance += Math.hypot(next.x - last.x, next.y - last.y);
        ctx.lineTo(next.x, next.y);
        ctx.stroke();
        last = next;
        if (distance >= 18) {
          canvas.dataset.drawn = "true";
          canvas.classList.add("has-mark");
        }
        syncSignButton(canvas.closest("[data-edw-sign-flow]"));
      });
      function stopDrawing() { drawing = false; last = null; }
      canvas.addEventListener("pointerup", stopDrawing);
      canvas.addEventListener("pointercancel", stopDrawing);
      canvas.addEventListener("lostpointercapture", stopDrawing);
      var flow = canvas.closest("[data-edw-sign-flow]");
      if (flow) {
        var ack = flow.querySelector("[data-edw-sign-ack]");
        var code = flow.querySelector("[data-edw-sign-otp]");
        if (ack) ack.addEventListener("change", function () { syncSignButton(flow); });
        if (code) code.addEventListener("input", function () { syncSignButton(flow); });
      }
    });
  }

  function renderWorkspace() {
    var root = host.querySelector("[data-edw-workspace]");
    if (!root || !workspace) return;
    var panels = {
      overview: drawOverview(), staff: drawStaff(), materials: drawMaterials(), documents: drawDocuments(),
      elections: drawElections(), vetoes: drawVetoes(), modes: drawModes(), history: drawHistory(),
    };
    root.innerHTML = '<nav class="edw-nav" aria-label="Разделы редакции">' + TAB_LABELS.map(function (t) {
      return '<button type="button" data-edw-tab="' + t[0] + '" class="' + (activeTab === t[0] ? "is-on" : "") + '">' + esc(t[1]) + '</button>';
    }).join("") + '</nav>' + Object.keys(panels).map(function (key) {
      return panels[key].replace('class="edw-panel"', 'class="edw-panel"' + (key === activeTab ? "" : " hidden"));
    }).join("") + '<div data-edw-confirm-slot></div>';
    initSignatureCanvases(root);
    var select = host.querySelector("[data-edw-editorial]");
    if (select) select.value = selectedId;
  }

  function loadWorkspace(id) {
    selectedId = id;
    saveSelection(id);
    workspace = null;
    showStatus("Загружаем пространство…");
    return Store.editorialControlView(id).then(function (data) {
      workspace = data;
      showStatus("");
      renderWorkspace();
    }, function (err) {
      showStatus((err && err.message) || "Не удалось открыть редакцию.", true);
      var root = host.querySelector("[data-edw-workspace]");
      if (root) root.innerHTML = empty((err && err.message) || "Доступ закрыт.");
    });
  }

  function requirePreview(text) {
    return window.confirm(text + "\n\nДействие будет сохранено в журнале. Для выполнения понадобится подтверждение кодом из почты.");
  }
  function showCodePrompt(retry) {
    var slot = host.querySelector("[data-edw-confirm-slot]");
    if (!slot) { showStatus("Для важного действия нужен код из почты.", true); return; }
    slot.innerHTML = '<div class="edw-confirm"><span>Подтвердите действие шестизначным кодом из почты. Код действует ограниченное время.</span>' +
      '<button type="button" class="btn btn--sm btn--ghost" data-edw-send-code>Получить код</button>' +
      '<form data-edw-code-form><input inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required aria-label="Код из письма" placeholder="123456"><button class="btn btn--sm btn--accent" type="submit">Подтвердить</button></form></div>';
    var send = slot.querySelector("[data-edw-send-code]");
    send.addEventListener("click", function () {
      send.disabled = true;
      Store.actionCode().then(function () { showStatus("Код отправлен на почту вашего аккаунта."); }, function (err) {
        send.disabled = false; showStatus((err && err.message) || "Не удалось отправить код.", true);
      });
    });
    slot.querySelector("[data-edw-code-form]").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = e.currentTarget.querySelector("input");
      var submit = e.currentTarget.querySelector("button[type=submit]");
      submit.disabled = true;
      Store.actionConfirm(input.value).then(function () {
        slot.innerHTML = "";
        return retry();
      }).catch(function (err) {
        submit.disabled = false;
        showStatus((err && err.message) || "Код не подошёл.", true);
      });
    });
  }
  function sendAction(action, payload, success, attempt) {
    payload = Object.assign({ editorialId: selectedId }, payload || {});
    attempt = attempt || 0;
    return Store.editorialControlAction(action, payload).then(function (res) {
      var statusMessage = success || "Изменения сохранены.";
      if (res && res.notificationSent === false) statusMessage += " Изменение сохранено, но письмо не отправлено: проверьте подтверждённую почту и настройки доставки.";
      if (attempt) { var slot = host.querySelector("[data-edw-confirm-slot]"); if (slot) slot.innerHTML = ""; }
      return loadWorkspace(selectedId).then(function () {
        showStatus(statusMessage, !!(res && res.notificationSent === false));
      });
    }).catch(function (err) {
      if (err && err.needConfirm && attempt < 2) {
        showCodePrompt(function () { return sendAction(action, payload, success, attempt + 1); });
        return;
      }
      showStatus((err && err.message) || "Сервер не сохранил действие.", true);
    });
  }

  function formValues(form) {
    var data = new FormData(form);
    var out = {};
    data.forEach(function (value, key) {
      if (out[key] !== undefined) {
        if (!Array.isArray(out[key])) out[key] = [out[key]];
        out[key].push(value);
      } else out[key] = value;
    });
    return out;
  }
  function collectDocumentChecklist(panel) {
    var out = {};
    DOCUMENT_REVIEW_ITEMS.forEach(function (item) {
      var checkbox = panel.querySelector('[data-edw-doc-check-item="' + item[0] + '"]');
      var note = panel.querySelector('[data-edw-doc-check-note="' + item[0] + '"]');
      out[item[0]] = { checked: !!(checkbox && checkbox.checked), note: note ? note.value.trim() : "" };
    });
    return out;
  }
  function checkedValues(form, name) {
    return Array.prototype.map.call(form.querySelectorAll('input[name="' + name + '"]:checked'), function (el) { return el.value; });
  }
  function selectedValues(form, name) {
    var el = form.querySelector('[name="' + name + '"]');
    if (!el) return [];
    if (el.multiple) return Array.prototype.map.call(el.selectedOptions, function (o) { return o.value; });
    return el.value ? [el.value] : [];
  }
  function clearConfirmOnError(err, retry) {
    if (err && err.needConfirm) { showCodePrompt(retry); return true; }
    showStatus((err && err.message) || "Не удалось выполнить действие.", true);
    return false;
  }

  function editPosition(id) {
    var position = (workspace.positions || []).filter(function (p) { return p.id === id; })[0];
    var form = host.querySelector('[data-edw-form="position"]');
    if (!position || !form) return;
    form.elements.id.value = position.id;
    form.elements.title.value = position.title;
    form.elements.duties.value = position.duties;
    form.elements.active.checked = !!position.active;
    Array.prototype.forEach.call(form.querySelectorAll('input[name="powers"]'), function (el) { el.checked = (position.powers || []).indexOf(el.value) !== -1; });
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function editDocument(id) {
    var doc = (workspace.documents || []).filter(function (d) { return d.id === id; })[0];
    var form = host.querySelector('[data-edw-form="document"]');
    if (!doc || !form) return;
    ["id", "type", "title", "scope", "body"].forEach(function (key) { if (form.elements[key]) form.elements[key].value = doc[key] || ""; });
    if (form.elements.status) form.elements.status.value = doc.status === "archived" ? "archived" : "draft";
    if (form.elements.signatureRequired) form.elements.signatureRequired.checked = doc.signatureRequired !== false;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function editMode(id) {
    var mode = (workspace.modes || []).filter(function (m) { return m.id === id; })[0];
    var form = host.querySelector('[data-edw-form="mode"]');
    if (!mode || !form) return;
    ["id", "name", "scope", "area", "startAt", "endAt", "banner", "status"].forEach(function (key) {
      if (!form.elements[key]) return;
      if (key === "startAt" || key === "endAt") form.elements[key].value = String(mode[key] || "").slice(0, 16);
      else form.elements[key].value = mode[key] || "";
    });
    Array.prototype.forEach.call(form.querySelectorAll('input[name="sections"]'), function (el) { el.checked = (mode.sections || []).indexOf(el.value) !== -1; });
    Array.prototype.forEach.call(form.elements.approvalOrder.options, function (el) { el.selected = (mode.approvalOrder || []).indexOf(el.value) !== -1; });
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function fillAppointmentDefaults(form) {
    var positionId = form.elements.positionId.value;
    var position = (workspace.positions || []).filter(function (p) { return p.id === positionId; })[0];
    if (!position) return;
    form.elements.duties.value = position.duties || "";
    Array.prototype.forEach.call(form.querySelectorAll('input[name="powers"]'), function (el) { el.checked = (position.powers || []).indexOf(el.value) !== -1; });
  }

  host.addEventListener("change", function (e) {
    if (e.target.matches("[data-edw-editorial]")) loadWorkspace(e.target.value);
    if (e.target.matches('[data-edw-form="appointment"] [name="positionId"]')) fillAppointmentDefaults(e.target.form);
    if (e.target.matches('[data-edw-form="veto"] [name="scope"]')) {
      var form = e.target.form; var post = form.querySelector('[name="postId"]');
      post.disabled = e.target.value === "editorial";
      if (post.disabled) post.value = "";
    }
  });

  host.addEventListener("click", function (e) {
    var tab = e.target.closest("[data-edw-tab]");
    if (tab) { activeTab = tab.getAttribute("data-edw-tab"); renderWorkspace(); return; }
    var go = e.target.closest("[data-edw-go]");
    if (go) { activeTab = go.getAttribute("data-edw-go"); renderWorkspace(); return; }
    var editP = e.target.closest("[data-edw-edit-position]");
    if (editP) { editPosition(editP.getAttribute("data-edw-edit-position")); return; }
    var editD = e.target.closest("[data-edw-edit-document]");
    if (editD) { editDocument(editD.getAttribute("data-edw-edit-document")); return; }
    var editM = e.target.closest("[data-edw-edit-mode]");
    if (editM) { editMode(editM.getAttribute("data-edw-edit-mode")); return; }
    var zoom = e.target.closest("[data-edw-preview-zoom]");
    if (zoom) {
      var previewTarget = zoom.getAttribute("data-preview-target");
      var preview = host.querySelector('[data-edw-preview-content="' + previewTarget + '"]');
      if (!preview) return;
      var scale = parseInt(preview.dataset.scale || "100", 10);
      scale = Math.max(70, Math.min(220, scale + (zoom.getAttribute("data-edw-preview-zoom") === "in" ? 20 : -20)));
      preview.dataset.scale = String(scale);
      preview.style.fontSize = scale + "%";
      var scaleOutput = host.querySelector('[data-edw-preview-scale="' + previewTarget + '"]');
      if (scaleOutput) scaleOutput.textContent = scale + "%";
      return;
    }
    var previewFullscreen = e.target.closest("[data-edw-preview-fullscreen]");
    if (previewFullscreen) {
      var fullscreenTarget = previewFullscreen.getAttribute("data-edw-preview-fullscreen");
      var fullscreenPreview = host.querySelector('[data-edw-preview-content="' + fullscreenTarget + '"]');
      if (!fullscreenPreview) return;
      var viewer = fullscreenPreview.closest(".edw-preview-viewer");
      if (!viewer) return;
      var expanded = viewer.classList.toggle("edw-preview-viewer--expanded");
      previewFullscreen.setAttribute("aria-pressed", expanded ? "true" : "false");
      previewFullscreen.textContent = expanded ? "Свернуть предпросмотр" : "Развернуть на весь экран";
      if (expanded) viewer.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    var assignReviewer = e.target.closest("[data-edw-doc-assign]");
    if (assignReviewer) {
      var assignId = assignReviewer.getAttribute("data-edw-doc-assign");
      var reviewerSelect = host.querySelector('[data-edw-doc-reviewer="' + assignId + '"]');
      if (!reviewerSelect) return;
      var assignedMember = (workspace.members || []).filter(function (m) { return m.id === reviewerSelect.value; })[0];
      if (reviewerSelect.value && !assignedMember) { showStatus("Выбранный проверяющий недоступен.", true); return; }
      var assignPreview = assignedMember ? "Назначить проверяющим " + assignedMember.name + "?" : "Снять назначение проверяющего?";
      if (!requirePreview(assignPreview)) return;
      sendAction("editorial-document-review", { documentId: assignId, version: Number(assignReviewer.getAttribute("data-version")),
        reviewAction: "assign", reviewerId: reviewerSelect.value }, assignedMember ? "Проверяющий назначен; отправлено уведомление." : "Назначение проверяющего снято.");
      return;
    }
    var submitForReview = e.target.closest("[data-edw-doc-submit]");
    if (submitForReview) {
      var submitDocId = submitForReview.getAttribute("data-edw-doc-submit");
      var submitDoc = (workspace.documents || []).filter(function (d) { return d.id === submitDocId; })[0];
      if (!submitDoc || !submitDoc.assignedReviewerId) { showStatus("Сначала назначьте действующего проверяющего.", true); return; }
      if (requirePreview("Отправить «" + submitDoc.title + "», версия " + submitDoc.version + ", на проверку?")) {
        sendAction("editorial-document-review", { documentId: submitDocId, version: Number(submitForReview.getAttribute("data-version")),
          reviewAction: "submit" }, "Документ отправлен проверяющему; отправлено уведомление.");
      }
      return;
    }
    var saveReviewChecklist = e.target.closest("[data-edw-doc-checklist]");
    if (saveReviewChecklist) {
      var checklistPanel = saveReviewChecklist.closest(".edw-document-review");
      sendAction("editorial-document-review", { documentId: saveReviewChecklist.getAttribute("data-edw-doc-checklist"),
        version: Number(saveReviewChecklist.getAttribute("data-version")), reviewAction: "checklist",
        checklist: collectDocumentChecklist(checklistPanel) }, "Чек-лист проверки сохранён в истории.");
      return;
    }
    var requestDocChanges = e.target.closest("[data-edw-doc-changes]");
    if (requestDocChanges) {
      var changesPanel = requestDocChanges.closest(".edw-document-review");
      var changesNote = window.prompt("Опишите необходимые исправления (не короче 10 символов):", "");
      if (changesNote === null || changesNote.trim().length < 10) { showStatus("Нужно подробное замечание не короче 10 символов.", true); return; }
      sendAction("editorial-document-review", { documentId: requestDocChanges.getAttribute("data-edw-doc-changes"),
        version: Number(requestDocChanges.getAttribute("data-version")), reviewAction: "request_changes", note: changesNote.trim(),
        checklist: collectDocumentChecklist(changesPanel) }, "Запрос исправлений сохранён; отправлено уведомление автору.");
      return;
    }
    var approveDoc = e.target.closest("[data-edw-doc-approve]");
    if (approveDoc) {
      var approvePanel = approveDoc.closest(".edw-document-review");
      var approveId = approveDoc.getAttribute("data-edw-doc-approve");
      var currentReviewDoc = (workspace.documents || []).filter(function (d) { return d.id === approveId; })[0];
      if (requirePreview("Принять по чек-листу и опубликовать версию " + (currentReviewDoc ? currentReviewDoc.version : "") + "?")) {
        sendAction("editorial-document-review", { documentId: approveId, version: Number(approveDoc.getAttribute("data-version")),
          reviewAction: "approve", checklist: collectDocumentChecklist(approvePanel) }, "Документ одобрен и опубликован; автор уведомлён.");
      }
      return;
    }
    var openSign = e.target.closest("[data-edw-open-sign]");
    if (openSign) {
      var openId = openSign.getAttribute("data-edw-open-sign");
      var signFlows = host.querySelectorAll("[data-edw-sign-flow]");
      for (var sf = 0; sf < signFlows.length; sf++) {
        if (signFlows[sf].getAttribute("data-edw-sign-flow") === openId) {
          signFlows[sf].hidden = false;
          signFlows[sf].scrollIntoView({ behavior: "smooth", block: "center" });
          break;
        }
      }
      return;
    }
    var clearSign = e.target.closest("[data-edw-sign-clear]");
    if (clearSign) { clearSignatureCanvas(clearSign.closest("[data-edw-sign-flow]").querySelector("[data-edw-sign-canvas]")); return; }
    var requestSignCode = e.target.closest("[data-edw-sign-code]");
    if (requestSignCode) {
      var requestFlow = requestSignCode.closest("[data-edw-sign-flow]");
      var requestDocumentId = requestFlow && requestFlow.getAttribute("data-edw-sign-flow");
      if (!requestFlow || !requestDocumentId) return;
      requestSignCode.disabled = true;
      setSignResult(requestFlow, "Отправляем отдельный код для этой версии документа…", false);
      Store.editorialDocumentSignRequest(selectedId, requestDocumentId).then(function (res) {
        requestFlow.dataset.challengeId = res.challengeId || "";
        var codeNote = requestFlow.querySelector("[data-edw-sign-code-note]");
        if (codeNote) codeNote.textContent = "Код отправлен на " + (res.emailMasked || "подтверждённую почту") + ". Он действует 10 минут и относится только к этой версии.";
        requestSignCode.textContent = "Код отправлен";
        setSignResult(requestFlow, "Введите код из письма, затем выполните визуальный жест и подтвердите ознакомление.", false);
        syncSignButton(requestFlow);
        window.setTimeout(function () {
          if (!requestSignCode.isConnected) return;
          requestSignCode.disabled = false;
          requestSignCode.textContent = "Отправить новый код";
        }, 60000);
      }).catch(function (err) {
        requestSignCode.disabled = false;
        setSignResult(requestFlow, (err && err.message) || "Код не отправлен.", true);
      });
      return;
    }
    var submitSign = e.target.closest("[data-edw-sign-submit]");
    if (submitSign) {
      var signFlow = submitSign.closest("[data-edw-sign-flow]");
      var canvas = signFlow && signFlow.querySelector("[data-edw-sign-canvas]");
      var ack = signFlow && signFlow.querySelector("[data-edw-sign-ack]");
      var otp = signFlow && signFlow.querySelector("[data-edw-sign-otp]");
      var documentId = signFlow && signFlow.getAttribute("data-edw-sign-flow");
      if (!signFlow || !documentId || !canvas || canvas.dataset.drawn !== "true") {
        if (signFlow) setSignResult(signFlow, "Сначала проведите линию пальцем или мышью по полю.", true);
        return;
      }
      if (!ack || !ack.checked) { setSignResult(signFlow, "Подтвердите ознакомление с версией и условиями внутренней подписи.", true); return; }
      if (!otp || !/^[0-9]{6}$/.test(otp.value.trim())) { setSignResult(signFlow, "Введите шесть цифр из письма.", true); return; }
      if (!signFlow.dataset.challengeId) { setSignResult(signFlow, "Сначала получите код на почту.", true); return; }
      submitSign.disabled = true;
      setSignResult(signFlow, "Проверяем код и фиксируем версию…", false);
      Store.editorialDocumentSign(selectedId, documentId, signFlow.dataset.challengeId, otp.value.trim(), true).then(function () {
        signFlow.classList.add("is-signed");
        showStatus("Подпись записана. Сервер связал её с контрольной суммой этой версии.");
        return loadWorkspace(selectedId);
      }).catch(function (err) {
        setSignResult(signFlow, (err && err.message) || "Подпись не создана.", true);
        syncSignButton(signFlow);
      });
      return;
    }
    var verifyDocument = e.target.closest("[data-edw-verify-document]");
    if (verifyDocument) {
      var verifyId = verifyDocument.getAttribute("data-edw-verify-document");
      var verifyBlock = verifyDocument.closest(".edw-signature-block");
      var verifyOut = verifyBlock && verifyBlock.querySelector("[data-edw-verify-result]");
      verifyDocument.disabled = true;
      Store.editorialDocumentVerify(selectedId, verifyId).then(function (res) {
        var proof = res.verification || {};
        var names = { valid: "Подпись действительна для этой версии.", unsigned: "Подписи нет: версия недействительна.",
          revoked: "Подпись отозвана: версия недействительна.", content_changed: "Содержимое не совпало с подписанной версией.",
          integrity_error: "Целостность записи не подтверждена.", not_required: "Подпись для этой версии не требуется.",
          not_published: "Подписывать можно только опубликованный документ." };
        if (verifyOut) {
          verifyOut.textContent = (names[proof.status] || "Результат проверки получен.") + " Контрольная сумма: " + (proof.digest || "недоступна");
          verifyOut.classList.toggle("is-valid", proof.status === "valid");
          verifyOut.classList.toggle("is-invalid", proof.status !== "valid" && proof.status !== "not_required");
        }
      }).catch(function (err) {
        if (verifyOut) { verifyOut.textContent = (err && err.message) || "Проверку выполнить не удалось."; verifyOut.classList.add("is-invalid"); }
      }).finally(function () { if (verifyDocument.isConnected) verifyDocument.disabled = false; });
      return;
    }
    var revokeSignature = e.target.closest("[data-edw-revoke-signature]");
    if (revokeSignature) {
      var revokeReason = window.prompt("Основание отзыва (не короче 10 символов). Отзыв сделает эту версию документа недействительной:", "");
      if (revokeReason === null || revokeReason.trim().length < 10) { showStatus("Для отзыва нужно основание не короче 10 символов.", true); return; }
      var revokeId = revokeSignature.getAttribute("data-edw-revoke-signature");
      var signatureId = revokeSignature.getAttribute("data-signature");
      if (requirePreview("Отозвать подпись " + signatureId + " документа " + revokeId + "? После отзыва версия будет отмечена как недействительная.\nОснование: " + revokeReason.trim())) {
        sendAction("editorial-document-revoke-signature", { documentId: revokeId, signatureId: signatureId, reason: revokeReason.trim() },
          "Подпись отозвана; проверка версии теперь показывает, что документ недействителен.");
      }
      return;
    }
    var closeAppointment = e.target.closest("[data-edw-close-appointment]");
    if (closeAppointment) {
      var reason = window.prompt("Основание завершения назначения (сохранится в истории):", "");
      if (reason === null || reason.trim().length < 5) { showStatus("Нужно основание не короче пяти символов.", true); return; }
      if (requirePreview("Завершить назначение?\nОснование: " + reason.trim())) sendAction("editorial-appointment-close", { id: closeAppointment.getAttribute("data-edw-close-appointment"), reason: reason.trim() }, "Назначение завершено, история сохранена.");
      return;
    }
    var review = e.target.closest("[data-edw-review]");
    if (review) {
      var decision = review.getAttribute("data-edw-review");
      var note = decision === "reject" ? window.prompt("Замечание автору (не короче пяти символов):", "") : "";
      if (decision === "reject" && (note === null || note.trim().length < 5)) { showStatus("Для возврата нужно замечание от пяти символов.", true); return; }
      var postId = review.getAttribute("data-post");
      if (requirePreview((decision === "approve" ? "Согласовать следующий этап" : "Вернуть материал") + "?\nМатериал: " + ((workspace.posts || []).filter(function (p) { return p.id === postId; })[0] || {}).title)) {
        sendAction("editorial-material-review", { id: postId, decision: decision, note: (note || "").trim() }, "Решение по материалу записано.");
      }
      return;
    }
    var startElection = e.target.closest("[data-edw-election-start]");
    if (startElection) {
      if (requirePreview("Зафиксировать список избирателей и открыть голосование?")) sendAction("editorial-election-start-voting", { electionId: startElection.getAttribute("data-edw-election-start") }, "Голосование открыто. Бюллетени тайные.");
      return;
    }
    var closeElection = e.target.closest("[data-edw-election-close]");
    if (closeElection) {
      if (requirePreview("Закрыть урну, подсчитать голоса и сформировать протокол с постановлением?")) sendAction("editorial-election-close", { electionId: closeElection.getAttribute("data-edw-election-close") }, "Результат и протокол сохранены.");
      return;
    }
    var cancelElection = e.target.closest("[data-edw-election-cancel]");
    if (cancelElection) {
      var why = window.prompt("Основание отмены выборов (не короче 10 символов):", "");
      if (why === null || why.trim().length < 10) { showStatus("Для отмены требуется основание не короче 10 символов.", true); return; }
      if (requirePreview("Отменить выборы и записать основание в протокол?\n" + why.trim())) sendAction("editorial-election-cancel", { electionId: cancelElection.getAttribute("data-edw-election-cancel"), reason: why.trim() }, "Отмена выборов зафиксирована.");
      return;
    }
  });

  host.addEventListener("submit", function (e) {
    var form = e.target.closest("[data-edw-form]");
    if (!form) return;
    e.preventDefault();
    var kind = form.getAttribute("data-edw-form");
    var values = formValues(form);
    var payload;
    var action;
    var preview;
    if (kind === "position") {
      payload = { id: values.id || "", title: values.title, duties: values.duties, powers: checkedValues(form, "powers"), active: !!form.elements.active.checked };
      action = "editorial-position-save"; preview = "Сохранить версию должности «" + values.title + "»?";
    } else if (kind === "appointment") {
      payload = { id: values.id || "", userId: values.userId, positionId: values.positionId, duties: values.duties,
        basis: values.basis, startAt: values.startAt || "", endAt: values.endAt || "", powers: checkedValues(form, "powers") };
      action = "editorial-appointment-save"; preview = "Сохранить назначение «" + values.userId + "» на должность?\nПроверьте обязанности, срок, полномочия и основание.";
    } else if (kind === "document") {
      payload = { id: values.id || "", type: values.type, status: values.status, title: values.title, scope: values.scope,
        body: values.body, signatureRequired: !!form.elements.signatureRequired.checked };
      action = "editorial-document-save"; preview = "Сохранить «" + values.title + "» как " + values.status + "? Будет создана новая версия.";
    } else if (kind === "mode") {
      payload = { id: values.id || "", name: values.name, scope: values.scope, area: values.area,
        startAt: values.startAt, endAt: values.endAt, banner: values.banner || "", status: values.status,
        sections: checkedValues(form, "sections"), approvalOrder: selectedValues(form, "approvalOrder") };
      action = "editorial-mode-save"; preview = "Опубликовать/сохранить режим «" + values.name + "»? Проверьте область, период, баннер и порядок согласования.";
    } else if (kind === "election") {
      payload = { title: values.title || "", positionId: values.positionId, nominationEndsAt: values.nominationEndsAt,
        votingEndsAt: values.votingEndsAt, termEndsAt: values.termEndsAt,
        candidateIds: selectedValues(form, "candidateIds"), voterIds: selectedValues(form, "voterIds"),
        ownerCandidateAllowed: !!form.elements.ownerCandidateAllowed.checked, ownerVoterAllowed: !!form.elements.ownerVoterAllowed.checked };
      action = "editorial-election-create"; preview = "Открыть выдвижение?\nКандидатов: " + payload.candidateIds.length + " · избирателей: " + payload.voterIds.length +
        "\nВладелец проекта может выдвигаться: " + (payload.ownerCandidateAllowed ? "да" : "нет") + " · голосовать: " + (payload.ownerVoterAllowed ? "да" : "нет");
    } else if (kind === "veto") {
      payload = { scope: values.scope, postId: values.postId || "", days: values.days, reason: values.reason };
      action = "editorial-veto-create"; preview = "Ввести вето на " + (values.scope === "editorial" ? "всю редакцию" : "выбранный материал") + " на " + values.days + " дней?\nОснование: " + values.reason;
    } else if (kind === "nominate") {
      payload = { electionId: values.electionId, statement: values.statement };
      action = "editorial-election-nominate"; preview = "Подать вашу кандидатуру с этой программой?\n" + values.statement;
    } else if (kind === "vote") {
      payload = { electionId: values.electionId, candidateId: values.candidateId };
      action = "editorial-election-vote"; preview = "Отдать один тайный голос? После отправки изменить выбор нельзя.";
    } else if (kind === "appeal") {
      payload = { vetoId: values.vetoId, note: values.note };
      action = "editorial-veto-appeal"; preview = "Подать апелляцию на вето? Доводы будут видны руководителям редакции.";
    } else if (kind === "veto-review") {
      var submitter = e.submitter;
      payload = { vetoId: values.vetoId, appealId: values.appealId, decision: submitter && submitter.value || "uphold", note: values.note };
      action = "editorial-veto-review"; preview = (payload.decision === "lift" ? "Снять" : "Оставить в силе") + " вето по апелляции?\nОснование: " + values.note;
    } else return;
    if (!requirePreview(preview)) return;
    sendAction(action, payload, "Изменение записано и появилось в журнале.");
  });

  function init() {
    var user = Store.currentUser ? Store.currentUser() : null;
    currentUser = user;
    if (!user) {
      host.innerHTML = '<section class="section wrap"><div class="panel"><h1>Войдите в аккаунт</h1><p>Рабочее пространство доступно только после входа и серверной проверки членства или полномочий.</p><a class="btn btn--accent" href="/join?next=editorial-admin">Войти</a></div></section>';
      return;
    }
    if (!Store.editorialControlList || !Store.editorialControlView || !Store.editorialControlAction) {
      host.innerHTML = '<section class="section wrap"><div class="panel"><h1>Пульт не загрузился</h1><p>Обновите страницу. Если проблема повторится, сообщите редакции.</p></div></section>';
      return;
    }
    Store.editorialControlList().then(function (res) {
      editorials = res.editorials || [];
      if (!editorials.length) {
        host.innerHTML = '<section class="edw-hero"><div class="wrap edw-hero__grid"><div><span class="kicker">Закрытая среда</span><h1>Нет доступных редакций</h1>' +
          '<p class="lead">Войти в редакцию или получить полномочия можно через заявку, принятую её основателем, либо через администрацию проекта.</p><div class="edw-hero__actions"><a class="btn btn--accent btn--sm" href="/region">Найти редакцию</a><a class="btn btn--ghost btn--sm" href="/admin">Пульт проекта</a></div></div>' +
          '<div class="edw-hero__aside">Доступ проверяется сервером. Роль сайта сама по себе не открывает чужие редакции.</div></div></section>';
        return;
      }
      var preferred = new URLSearchParams(window.location.search).get("editorial") || savedSelection();
      selectedId = editorials.some(function (ed) { return ed.id === preferred; }) ? preferred : editorials[0].id;
      drawShell();
      host.addEventListener("click", host._edwInitialClick || function () {});
      loadWorkspace(selectedId);
    }).catch(function (err) {
      host.innerHTML = '<section class="section wrap"><div class="panel"><h1>Нет доступа</h1><p>' + esc((err && err.message) || "Сначала войдите в аккаунт.") + '</p><a class="btn btn--ghost" href="/admin">В общий пульт</a></div></section>';
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
