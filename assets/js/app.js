/* ============================================================================
   СМЕНА КОНТЕНТА — логика сайта
   ----------------------------------------------------------------------------
   Файл без сборки: подключён на каждой странице и сам решает, что отрисовать,
   глядя на атрибут <body data-page="...">.

   Блоки:
     1.  Утилиты
     2.  Шапка и подвал
     3.  Поиск по сайту
     4.  Карточки материалов
     5.  Карта регионов
     6.  Анимации и эффекты
     7.  Главная
     8.  Лента материалов
     9.  Страница материала
    10.  Страница региона
    11.  Регистрация и вход
    12.  Личный кабинет
    13.  Редактор материала
    14.  Прочее
   ========================================================================== */

(function () {
  "use strict";

  var SC = window.SC || { articles: [], authors: [], topics: [], formats: [] };
  var MAP = window.RU_MAP || { regions: [], viewBox: "0 0 1000 540" };
  var Store = window.Store || null;

  /* Карточки основателей приходят с сервера (фото, город), но подписи и
     биографии живут в data.js: это текст о людях, а не данные кабинета.
     Запоминаем локальные версии до того, как сервер их подменит. */
  var LOCAL_FOUNDERS = (SC.founders || []).slice();

  function founderWithText(f) {
    if (!f) return f;
    var local = null;
    for (var i = 0; i < LOCAL_FOUNDERS.length; i++) {
      var l = LOCAL_FOUNDERS[i] || {};
      if ((l.id && l.id === f.id) || (l.name && l.name === f.name)) { local = l; break; }
    }
    if (!local) return f;
    var out = {};
    for (var k in f) if (Object.prototype.hasOwnProperty.call(f, k)) out[k] = f[k];
    if (String(local.role || "").trim()) out.role = local.role;
    if (String(local.bio || "").trim()) out.bio = local.bio;
    return out;
  }

  /* 1. Утилиты ============================================================= */

  var MONTHS = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
  ];

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error("Не удалось прочитать файл.")); };
      reader.readAsDataURL(file);
    });
  }

  /* Фото профиля: обрезаем по центру в квадрат и ужимаем до 480 px.
     Сервер принимает только сам файл (data URL до 400 КБ), а не ссылку. */
  function avatarToSquare(file) {
    return fileToDataUrl(file).then(function (dataUrl) {
      return new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () {
          var side = Math.min(img.width, img.height);
          var size = 480;
          var canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          var ctx = canvas.getContext("2d");
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          try {
            resolve(canvas.toDataURL("image/jpeg", 0.85));
          } catch (e) {
            resolve(dataUrl);
          }
        };
        img.onerror = function () { resolve(dataUrl); };
        img.src = dataUrl;
      });
    });
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* **жирный** и *курсив* внутри абзаца */
  function inlineMd(text) {
    return esc(text)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener">$1</a>');
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    var dateOnly = String(iso).match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})$/);
    var d = dateOnly
      ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
      : new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    var h = d.getHours();
    var m = d.getMinutes();
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
  }

  /* Дата и время для писем и чата команды. */
  function fmtMailDate(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return value;
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }) + " " +
      d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }

  function fmtWhen(iso) {
    var d = new Date(iso);
    var now = new Date();
    var day = 86400000;
    var diff = Math.floor(
      (new Date(now.getFullYear(), now.getMonth(), now.getDate()) -
        new Date(d.getFullYear(), d.getMonth(), d.getDate())) / day
    );
    if (diff === 0) return "сегодня, " + fmtTime(iso);
    if (diff === 1) return "вчера, " + fmtTime(iso);
    return fmtDate(iso);
  }

  function plural(n, forms) {
    var a = Math.abs(n) % 100;
    var b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  function thumb(src) {
    if (!src) return "";
    if (src.indexOf("data:") === 0) return src;
    return src.replace("/img/", "/img/thumb/");
  }

  function author(id) {
    var list = SC.authors || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return { name: "Редакция", role: "", initials: "СК" };
  }

  function authorOf(a) {
    if (a && a.author && typeof a.author === "object") return a.author;
    return author(a && a.author);
  }

  function regionBySlug(slug) {
    var list = MAP.regions || [];
    for (var i = 0; i < list.length; i++) if (list[i].slug === slug) return list[i];
    return null;
  }

  function regionName(slug) {
    var r = regionBySlug(slug);
    return r ? r.name : "";
  }

  /* материалы редакции + материалы, опубликованные авторами на сайте */
  function allArticles() {
    var base = (SC.articles || []).slice();
    var extra = [];
    if (Store) {
      try {
        extra = Store.publishedAsArticles();
        if (Store.remoteArticles) extra = extra.concat(Store.remoteArticles());
      } catch (e) {
        extra = extra || [];
      }
    }
    return base
      .concat(extra)
      .sort(function (a, b) {
        return new Date(b.date) - new Date(a.date);
      });
  }

  function sortedArticles() {
    return allArticles();
  }

  function countByRegion(slug) {
    return allArticles().filter(function (a) {
      return a.region === slug;
    }).length;
  }

  function articlesByRegion(slug) {
    return allArticles().filter(function (a) {
      return a.region === slug;
    });
  }

  function findArticle(id) {
    var list = allArticles();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function articleUrl(id) {
    return "/article?id=" + encodeURIComponent(id);
  }

  function regionUrl(slug) {
    return "/region?r=" + encodeURIComponent(slug);
  }

  function param(name) {
    var m = new RegExp("[?&]" + name + "=([^&]*)").exec(window.location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : "";
  }

  function districts() {
    var out = [];
    (MAP.regions || []).forEach(function (r) {
      if (r.district && out.indexOf(r.district) === -1) out.push(r.district);
    });
    return out;
  }

  function regionOptions(selected) {
    return MAP.regions
      .slice()
      .sort(function (a, b) {
        return a.name.localeCompare(b.name, "ru");
      })
      .map(function (r) {
        return (
          '<option value="' + r.slug + '"' +
          (selected === r.slug ? " selected" : "") +
          ">" + esc(r.name) + "</option>"
        );
      })
      .join("");
  }

  var ICONS = {
    grid:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.6"/>' +
      '<rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/>' +
      '<rect x="14" y="14" width="7" height="7" rx="1.6"/></svg>',
    doc:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>' +
      '<path d="M9 12h6M9 16h6"/></svg>',
    card:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.4"/>' +
      '<path d="M2.5 10h19M6 15h4"/></svg>',
    star:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8 ' +
      '5.2 2.8-1-5.9L20.5 9.8l-5.9-.8z" transform="translate(-2.6)"/></svg>',
    users:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/>' +
      '<path d="M3.5 20c0-3.3 2.5-5.5 5.5-5.5s5.5 2.2 5.5 5.5"/><path d="M16 5.4a3.2 3.2 0 010 6.2"/>' +
      '<path d="M17.5 14.9c2 .7 3.2 2.5 3.2 5.1"/></svg>',
    mail:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.2"/>' +
      '<path d="M3 7l9 6 9-6"/></svg>',
    settings:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/>' +
      '<path d="M12 2.8v2.6M12 18.6v2.6M4.5 7.5l2.2 1.3M17.3 15.2l2.2 1.3M4.5 16.5l2.2-1.3' +
      'M17.3 8.8l2.2-1.3"/></svg>',
    school:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M12 4L2.8 8.4 12 12.8l9.2-4.4z"/>' +
      '<path d="M6 10.6V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-5.4"/></svg>',
    chart:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M4 20V4"/><path d="M4 20h16"/>' +
      '<path d="M8 17v-5M12.5 17V8M17 17v-7"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="2" aria-hidden="true"><path d="M4.5 12.5l5 5 10-11"/></svg>',
    clock:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M12 7v5.4l3.4 2"/></svg>',
    shield:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6z"/>' +
      '<path d="M9 12l2.2 2.2L15.4 10"/></svg>',
    map:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M9 4.5L3.5 6.8v12.7L9 17.2l6 2.3 5.5-2.3V4.5L15 6.8z"/>' +
      '<path d="M9 4.5v12.7M15 6.8v12.7"/></svg>',
    inbox:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><path d="M3.5 13.5L6 5h12l2.5 8.5v5h-17z"/>' +
      '<path d="M3.5 13.5H8l1.4 2.4h5.2l1.4-2.4h4.5"/></svg>',
    palette:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="9" r="2.4"/><circle cx="15" cy="9" ' +
      'r="2.4"/><circle cx="9" cy="15" r="2.4"/><circle cx="15" cy="15" r="2.4"/></svg>',
    search:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg>',
    arrow:
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    menu:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    sun:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></svg>',
    moon:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>',
  };

  /* 3. Тема оформления ===================================================== */

  var THEME_KEY = "smena_theme";

  function savedTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
    } catch (e) {
      return "dark";
    }
  }

  function paintTheme(theme) {
    var root = document.documentElement;
    if (theme === "light") root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#f7f5ef" : "#0a0a0a");
    $$("[data-theme-toggle]").forEach(function (btn) {
      var next = theme === "light" ? "Тёмная тема" : "Светлая тема";
      btn.setAttribute("aria-label", next);
      btn.setAttribute("title", next);
      btn.innerHTML = theme === "light" ? ICONS.moon : ICONS.sun;
    });
    $$("[data-theme-label]").forEach(function (el) {
      el.textContent = theme === "light" ? "Тёмная тема" : "Светлая тема";
    });
  }

  function toggleTheme() {
    var next = savedTheme() === "light" ? "dark" : "light";
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (e) {}
    paintTheme(next);
  }

  function initTheme() {
    paintTheme(savedTheme());
    document.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("[data-theme-toggle]") : null;
      if (btn) {
        e.preventDefault();
        toggleTheme();
        return;
      }
      /* палитра и тема: кнопка в шапке на каждой странице */
      var trigger = e.target.closest ? e.target.closest("[data-appearance-open]") : null;
      var pop = $("[data-appearance-pop]");
      if (trigger && pop) {
        e.preventDefault();
        var willOpen = pop.hasAttribute("hidden");
        if (willOpen) pop.removeAttribute("hidden");
        else pop.setAttribute("hidden", "");
        trigger.setAttribute("aria-expanded", String(willOpen));
        return;
      }
      if (pop && !pop.hasAttribute("hidden")) {
        var inside = e.target.closest && e.target.closest(".appearance");
        if (!inside) {
          pop.setAttribute("hidden", "");
          var t = $("[data-appearance-open]");
          if (t) t.setAttribute("aria-expanded", "false");
        }
      }
    });
  }

  /* Акцентный цвет: палитра при первом заходе и в настройках профиля.
     Выбор запоминается в браузере, по умолчанию оранжевый. */
  var ACCENTS = [
    { id: "orange", label: "Оранжевый", css: "#ff3d14" },
    { id: "teal", label: "Бирюзовый", css: "#10b5a3" },
    { id: "blue", label: "Синий", css: "#3f7bff" },
    { id: "violet", label: "Фиолетовый", css: "#8b5cf6" },
    { id: "green", label: "Зелёный", css: "#1fa85c" },
    { id: "pink", label: "Розовый", css: "#ff3d8b" },
  ];
  var ACCENT_KEY = "smena_accent";
  var ONBOARD_KEY = "smena_onboard_v1";

  function accentList() {
    return ACCENTS;
  }

  function readAccent() {
    try {
      var v = localStorage.getItem(ACCENT_KEY);
      return ACCENTS.some(function (a) { return a.id === v; }) ? v : "orange";
    } catch (e) {
      return "orange";
    }
  }

  function paintAccent(id) {
    var ok = ACCENTS.some(function (a) { return a.id === id; });
    document.documentElement.setAttribute("data-accent", ok ? id : "orange");
  }

  function syncSwatches(id) {
    $$("[data-accent-pick]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-accent-pick") === id));
    });
  }

  function setAccent(id) {
    try {
      localStorage.setItem(ACCENT_KEY, id);
    } catch (e) {}
    paintAccent(id);
    syncSwatches(id);
  }

  function swatchesHtml() {
    return '<div class="onboard__swatches">' +
      ACCENTS.map(function (a) {
        return '<button class="onboard__swatch" type="button" data-accent-pick="' + a.id +
          '" aria-pressed="false" style="--sw:' + a.css + '" title="' + esc(a.label) + '">' +
          '<span>' + esc(a.label) + "</span></button>";
      }).join("") + "</div>";
  }

  function initAccent() {
    paintAccent(readAccent());
    syncSwatches(readAccent());
    document.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-accent-pick]") : null;
      if (!b) return;
      e.preventDefault();
      setAccent(b.getAttribute("data-accent-pick"));
    });
  }

  /* Первый заход: логотип, приветствие, выбор цвета, короткий гид.
     Пройденный онбординг больше не показывается. */
  function onboardSeen() {
    try {
      return !!localStorage.getItem(ONBOARD_KEY);
    } catch (e) {
      return true;
    }
  }

  function initOnboard() {
    if (onboardSeen()) return;

    var el = document.createElement("div");
    el.className = "onboard";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Знакомство со «Сменой контента»");
    el.innerHTML =
      '<div class="onboard__grid">' +
        '<div class="onboard__logo">' +
          '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">' +
            '<path d="M6 12 L30 34 L6 56" fill="none" stroke="' + "currentColor" + '" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"></path>' +
            '<path d="M30 12 L54 34 L30 56" fill="none" stroke="var(--accent)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"></path>' +
          "</svg>" +
          '<div class="onboard__logo-mark">Смена<span>контента</span></div>' +
          '<div class="onboard__dots" aria-hidden="true"><i class="is-on"></i><i></i><i></i></div>' +
        "</div>" +

        '<section class="onboard__step is-on" data-ob-step="0">' +
          "<h2>Привет. Это «Смена контента»</h2>" +
          "<p>Молодёжное медиа, медиашкола и сообщество авторов из регионов России. " +
          "Сначала выберите цвет интерфейса — его можно поменять в любой момент.</p>" +
          swatchesHtml() +
          '<div class="onboard__actions">' +
            '<button class="btn btn--accent" type="button" data-onboard-next>Дальше</button>' +
            '<button class="onboard__skip" type="button" data-onboard-skip>Пропустить, оставить оранжевый</button>' +
          "</div>" +
        "</section>" +

        '<section class="onboard__step" data-ob-step="1">' +
          "<h2>Коротко: что здесь есть</h2>" +
          '<ul class="onboard__tour">' +
            "<li><div><b>Материалы</b><span>Тексты, репортажи, фотоистории, видео и подкасты авторов. Ленту можно фильтровать по темам.</span></div></li>" +
            "<li><div><b>Карта регионов</b><span>" +
            (MAP.regions.length
              ? MAP.regions.length + " регионов, у каждого — свои авторы и редакции. Где материалов пока нет, мы честно об этом пишем."
              : "У каждого региона свои авторы и редакция. Где материалов пока нет, мы честно об этом пишем.") +
            "</span></div></li>" +
            "<li><div><b>Медиашкола</b><span>Практика и разборы: как писать, снимать и монтировать так, чтобы это читали.</span></div></li>" +
            "<li><div><b>Личный кабинет</b><span>Здесь материалы проходят проверку редакции, копятся баллы и открывается пресс-карта.</span></div></li>" +
          "</ul>" +
          '<div class="onboard__actions">' +
            '<button class="btn btn--accent" type="button" data-onboard-next>Понятно</button>' +
            '<button class="onboard__skip" type="button" data-onboard-prev>Назад</button>' +
          "</div>" +
        "</section>" +

        '<section class="onboard__step" data-ob-step="2">' +
          "<h2>Добро пожаловать</h2>" +
          "<p>Публикует материалы редакция: всё, что вы пришлёте, сначала проходит проверку. " +
          "Зарегистрироваться можно без заявок. Пять опубликованных материалов дают индивидуальному " +
          "автору право подать заявку на пресс-карту; сотруднику редакции — по должности. Решение " +
          "принимает редакция.</p>" +
          '<div class="onboard__actions">' +
            '<a class="btn btn--accent" href="/join" data-onboard-done>Войти на сайт</a>' +
            '<button class="btn btn--ghost" type="button" data-onboard-done>Просто посмотреть</button>' +
          "</div>" +
        "</section>" +
      "</div>";

    document.body.appendChild(el);
    document.body.classList.add("is-locked");

    var steps = $$(".onboard__step", el);
    var dots = $$(".onboard__dots i", el);
    var current = 0;

    function show(i) {
      current = Math.max(0, Math.min(steps.length - 1, i));
      steps.forEach(function (st, n) {
        st.classList.toggle("is-on", n === current);
      });
      dots.forEach(function (d, n) {
        d.classList.toggle("is-on", n === current);
      });
      var focusBtn = el.querySelector(".onboard__step.is-on .btn");
      if (focusBtn) focusBtn.focus({ preventScroll: true });
    }

    function finish() {
      try {
        localStorage.setItem(ONBOARD_KEY, "1");
      } catch (e) {}
      el.classList.add("is-out");
      document.body.classList.remove("is-locked");
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 460);
    }

    el.addEventListener("click", function (e) {
      var t = e.target;
      if (!t.closest) return;
      if (t.closest("[data-onboard-skip]")) {
        e.preventDefault();
        finish();
        return;
      }
      if (t.closest("[data-onboard-done]")) {
        finish();
        return;
      }
      if (t.closest("[data-onboard-next]")) {
        e.preventDefault();
        show(current + 1);
        return;
      }
      if (t.closest("[data-onboard-prev]")) {
        e.preventDefault();
        show(current - 1);
      }
    });

    document.addEventListener("keydown", function (e) {
      if (!document.body.contains(el)) return;
      if (e.key === "Escape") finish();
    });

    show(0);
  }

  var LOGO =
    '<img class="logo__img" src="/assets/img/logo.png" alt="Смена контента" ' +
    'width="199" height="36" decoding="async">';

  /* 2. Шапка и подвал ====================================================== */

  var NAV = [
    { href: "/news", label: "Материалы", key: "news" },
    { href: "/#map", label: "Регионы", key: "region" },
    { href: "/poisk", label: "Поиск смен", key: "poisk" },
    { href: "/school", label: "Медиашкола", key: "school" },
    { href: "/about", label: "О проекте", key: "about" },
    { href: "/founders", label: "Основатели", key: "founders" },
    { href: "/press-card", label: "Пресс-карта", key: "press" },
    { href: "/partners", label: "Партнёрам", key: "partners" },
  ];

  function mountHeader() {
    /* Языки интерфейса: переводятся меню, кнопки и подписи полей.
       Тексты материалов остаются на языке автора — машинный перевод
       выдумывал бы цитаты, а это недопустимо. */
    function langSwitcherHtml() {
      var i18n = window.SmenaI18n;
      if (!i18n) return "";
      var current = i18n.lang;
      var label = "Язык";
      var items = i18n.langs.map(function (l) {
        return '<option value="' + l.code + '"' + (l.code === current ? " selected" : "") + ">" + esc(l.name) + "</option>";
      }).join("");
      return '<label class="lang-switch" title="' + label + '"><span class="visually-hidden">' + label + "</span>" +
        '<select data-lang-select aria-label="' + label + '">' + items + "</select></label>";
    }

    var host = $("[data-header]");
    if (!host) return;
    var active = document.body.getAttribute("data-page") || "";
    var user = Store ? Store.currentUser() : null;
    var today = new Date();
    var dateLine = today.getDate() + " " + MONTHS[today.getMonth()] + " " + today.getFullYear();

    var navHtml = NAV.map(function (n) {
      var isActive = n.key === active || (active === "news" && n.key === "news");
      return (
        '<a class="nav__link" href="' + n.href + '"' +
        (isActive ? ' aria-current="page"' : "") + ">" + n.label + "</a>"
      );
    }).join("");

    var accountHtml = user
      ? '<a class="user-chip" href="/profile" aria-label="Личный кабинет">' +
        (user.avatar
          ? '<img class="user-chip__ava user-chip__ava--img" src="' + esc(user.avatar) + '" alt="">'
          : '<span class="user-chip__ava">' + esc(Store.initials(user.name)) + "</span>") +
        '<span class="user-chip__name">' + esc(user.name.split(" ")[0]) + "</span></a>"
      : '<a class="btn btn--sm btn--ghost login-link" href="/join#login">Войти</a>' +
        '<a class="btn btn--sm" href="/join">Регистрация</a>';

    host.className = "site-header";
    host.innerHTML =
      '<div class="topbar"><div class="wrap topbar__in">' +
      '<div class="topbar__left">' +
      '<a class="badge-live" data-header-badge href="/join">Набор авторов открыт</a>' +
      "<span>" + dateLine + "</span>" +
      "</div>" +
      '<div class="topbar__right">' +
      '<a href="/write">Опубликовать материал</a>' +
      '<a href="/docs">Документы</a>' +
      langSwitcherHtml() +
      "</div></div></div>" +
      '<div class="wrap"><div class="masthead">' +
      '<a class="logo" href="/" aria-label="Смена контента — на главную">' +
      LOGO + "</a>" +
      '<nav class="nav" aria-label="Основная навигация">' + navHtml + "</nav>" +
      '<div class="header-actions">' +
      '<div class="appearance">' +
      '<button class="icon-btn appearance__btn" type="button" data-appearance-open ' +
      'aria-label="Цвет и тема" aria-expanded="false">' + ICONS.palette + "</button>" +
      '<div class="appearance__pop" data-appearance-pop hidden>' +
      '<span class="appearance__label">Цвет интерфейса</span>' + swatchesHtml() +
      '<button class="appearance__theme" type="button" data-theme-toggle>' +
      ICONS.sun + "<span>Светлая тема</span></button>" +
      "</div></div>" +
      '<button class="icon-btn" type="button" data-search-open aria-label="Поиск по сайту">' +
      ICONS.search + "</button>" +
      accountHtml +
      '<button class="icon-btn burger" type="button" data-menu-open aria-label="Открыть меню">' +
      ICONS.menu + "</button>" +
      "</div></div></div>";

    var langSelect = $("[data-lang-select]", host);
    if (langSelect) {
      langSelect.addEventListener("change", function () {
        if (window.SmenaI18n) window.SmenaI18n.setLang(langSelect.value);
        window.location.reload();
      });
    }
    if (window.SmenaI18n) window.SmenaI18n.refresh();

    var menu = document.createElement("div");
    menu.className = "mobile-menu";
    menu.setAttribute("data-menu", "");
    menu.innerHTML =
      '<div class="mobile-menu__head">' +
      '<a class="logo" href="/">' + LOGO + "</a>" +
      '<button class="icon-btn" type="button" data-menu-close aria-label="Закрыть меню">' +
      ICONS.close + "</button></div>" +
      NAV.map(function (n, i) {
        return (
          '<a class="mobile-menu__link" href="' + n.href + '">' + n.label +
          "<span>0" + (i + 1) + "</span></a>"
        );
      }).join("") +
      (user
        ? '<a class="mobile-menu__link" href="/profile">Личный кабинет<span>' +
          esc(Store.initials(user.name)) + "</span></a>"
        : '<a class="mobile-menu__link" href="/join">Регистрация<span>+</span></a>') +
      '<button class="mobile-menu__theme" type="button" data-theme-toggle>' +
      '<b data-theme-label>Светлая тема</b><span>оформление</span></button>' +
      '<div class="mobile-menu__foot">' +
      '<a class="btn btn--block" href="/write">Опубликовать материал</a>' +
      '<button class="btn btn--block btn--ghost" type="button" data-search-open>Поиск по сайту</button>' +
      '<p class="mono" style="color:var(--muted);margin:0">' + esc(SC.brand.email) + "</p></div>";
    document.body.appendChild(menu);

    $("[data-menu-open]").addEventListener("click", function () {
      menu.classList.add("is-open");
      document.body.classList.add("is-locked");
    });
    $("[data-menu-close]").addEventListener("click", function () {
      menu.classList.remove("is-open");
      document.body.classList.remove("is-locked");
    });
    $$(".mobile-menu__link", menu).forEach(function (a) {
      a.addEventListener("click", function () {
        menu.classList.remove("is-open");
        document.body.classList.remove("is-locked");
      });
    });
  }

  /* Социальные сети в подвале. Ссылки и логотипы берутся только из
     SC.brand.social (assets/js/data.js) — руками в разметке их не дублируем. */
  function footerSocial() {
    var list = (SC && SC.brand && SC.brand.social) || [];
    if (!list.length) return "";
    var items = list.map(function (item) {
      if (!item || !item.url) return "";
      var label = item.title || item.url;
      return '<li><a class="footer-social__link" href="' + esc(item.url) + '"' +
        ' target="_blank" rel="noopener noreferrer"' +
        ' aria-label="' + esc(item.hint || label) + ' (откроется в новой вкладке)"' +
        ' title="' + esc(item.hint || label) + '">' +
        (item.icon
          ? '<img class="footer-social__icon" src="' + esc(item.icon) + '" alt="" width="24" height="24" loading="lazy">'
          : "") +
        '<span>' + esc(label) + "</span></a></li>";
    }).join("");
    return '<div class="footer-social">' +
      '<div class="footer-social__head">' +
      "<h3>Социальные сети</h3>" +
      "<p>Анонсы конкурсов и жизнь команды. Материалы авторов выходят на сайте.</p>" +
      "</div>" +
      '<ul class="footer-social__list">' + items + "</ul>" +
      "</div>";
  }

  function mountFooter() {
    var host = $("[data-footer]");
    if (!host) return;
    var user = Store ? Store.currentUser() : null;
    host.className = "site-footer";
    host.innerHTML =
      '<div class="wrap">' +
      '<div class="footer-top">' +
      '<div class="footer-brand">' +
      '<img class="logo__img" src="/assets/img/logo.png" alt="Смена контента" width="199" height="36" loading="lazy">' +
      "<p>" + esc(SC.brand.tagline) + ". <span>Рассказываем истории из регионов и учим их делать.</span></p>" +
      '<p class="footer-status"><span class="dot"></span>Набор авторов открыт: собираем первые материалы из регионов.</p>' +
      "</div>" +
      '<div class="footer-col"><h3>Редакция</h3><ul>' +
      '<li><a href="/news">Все материалы</a></li>' +
      '<li><a href="/#map">Регионы</a></li>' +
      '<li><a href="/write">Опубликовать материал</a></li>' +
      '<li><a href="/school">Медиашкола</a></li>' +
      "</ul></div>" +
      '<div class="footer-col"><h3>Проект</h3><ul>' +
      '<li><a href="/about">О проекте</a></li>' +
      '<li><a href="/docs">Документы и пресс-кит</a></li>' +
      '<li><a href="/partners">Партнёрам</a></li>' +
      '<li><a href="/about#roadmap">План развития</a></li>' +
      '<li><a href="/verify">Проверка пресс-карты</a></li>' +
      "</ul></div>" +
      '<div class="footer-col"><h3>' + (user ? "Аккаунт" : "Участие") + "</h3><ul>" +
      (user
        ? '<li><a href="/profile">Личный кабинет</a></li>' +
          '<li><a href="/write">Новый материал</a></li>' +
          '<li><a href="/admin">Панель проекта</a></li>'
        : '<li><a href="/join">Регистрация</a></li>' +
          '<li><a href="/join#login">Вход</a></li>' +
          '<li><a href="/docs">Памятка автору</a></li>') +
      '<li><a href="/support">Поддержка</a></li>' +
      (contactEmail()
        ? '<li><a href="mailto:' + esc(contactEmail()) + '">' + esc(contactEmail()) + "</a></li>"
        : "") +
      "</ul></div></div>" +
      footerSocial() +
      '<div class="footer-bottom">' +
      '<span>© ' + (SC.brand.year || new Date().getFullYear()) + " «Смена контента»</span>" +
      '<span class="footer-note">Медиа о молодёжи и регионах России. Участие авторов бесплатное.</span>' +
      '<span class="footer-build" data-no-i18n title="Версия сборки сайта">версия ' +
      esc((SC && SC.build) || "?") + "</span>" +
      '<span><a href="/assets/docs/politika-konfidencialnosti.pdf?v=2026-11-12-6" target="_blank" rel="noopener">Конфиденциальность</a>' +
      ' · <a href="/assets/docs/polzovatelskoe-soglashenie.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Соглашение</a>' +
      ' · <a href="/docs">Документы</a></span>' +
      "</div></div>";
  }

  /* Если человек вошёл только в этом браузере (без серверного токена),
     говорим об этом прямо: иначе кажется, что всё работает, а на сервере
     аккаунта нет и другие устройства его не видят. */
  function warnLocalOnly() {
    if (!Store || (Store.hasToken && Store.hasToken())) return;
    var user = Store.currentUser ? Store.currentUser() : null;
    if (!user) return;
    var mainEl = document.getElementById("main");
    if (!mainEl || $("[data-local-warn]")) return;
    var bar = document.createElement("div");
    bar.className = "wrap";
    bar.setAttribute("data-local-warn", "");
    bar.innerHTML = '<div class="auth-notice" style="margin-top:16px">' +
      "<b>Вы вошли только в этом браузере.</b> Аккаунта на сервере нет — поэтому данные " +
      "не сохраняются и с другого устройства вход не работает. Откройте " +
      '<a class="link-accent" href="/join#login">вход</a> и введите ту же почту и пароль: ' +
      "мы перенесём аккаунт на сервер.</div>";
    mainEl.insertBefore(bar, mainEl.firstChild);
  }

  /* Объявление в шапке и режим технических работ. */
  function applySiteState() {
    if (!Store || !Store.siteStatus) return;
    Store.siteStatus().then(function (site) {
      if (!site) return;
      var user = Store.currentUser();
      var isAdmin = user && (user.access === "Директор" || user.access === "Администрация");

      var headerBadge = $("[data-header-badge]");
      var safeSiteLink = function (url) { return /^(?:\/(?!\/)[^\s"'<>\\]*|https?:\/\/[^\s"'<>]+)$/i.test(url || ""); };
      if (headerBadge && typeof site.headerLabel === "string") {
        headerBadge.textContent = site.headerLabel;
        headerBadge.hidden = !site.headerLabel;
        headerBadge.setAttribute("href", safeSiteLink(site.headerUrl) ? site.headerUrl : "/join");
      }
      if (site.noticeOn && site.notice) {
        var bar = document.createElement("div");
        bar.className = "site-notice";
        bar.innerHTML = '<div class="wrap site-notice__inner"><span>' + esc(site.notice) +
          "</span>" + (safeSiteLink(site.noticeUrl) ? ' <a href="' + esc(site.noticeUrl) + '">' + esc(site.noticeLinkText || "Подробнее") + '</a>' : '') + "</div>";
        var mainEl = document.getElementById("main");
        if (mainEl && mainEl.parentNode) mainEl.parentNode.insertBefore(bar, mainEl);
      }

      if (!site.maintenance || isAdmin) return;
      var page = document.body.getAttribute("data-page");
      if (page === "admin") return;

      document.body.classList.add("is-maint");
      var prevScreen = document.querySelector("[data-maint-screen]");
      if (prevScreen) prevScreen.remove();
      var screen = document.createElement("div");
      screen.className = "maint-screen";
      screen.setAttribute("data-maint-screen", "");
      screen.setAttribute("role", "alert");
      screen.innerHTML =
        '<div class="maint-screen__glow" aria-hidden="true"></div>' +
        '<div class="maint-screen__card">' +
        '<span class="maint-screen__badge"><span class="maint-screen__pulse"></span>обновляем сайт</span>' +
        "<h1>Скоро вернёмся</h1>" +
        "<p>Мы обновляем «Смену контента»: чиним мелочи и готовим новые разделы. " +
        "Материалы, аккаунты и черновики в порядке — ничего не потеряется.</p>" +
        (site.notice ? '<p class="maint-screen__note">' + esc(site.notice) + "</p>" : "") +
        '<div class="maint-screen__bar" aria-hidden="true"><span></span></div>' +
        '<div class="maint-screen__row">' +
        '<a class="btn btn--accent btn--sm" href="/join#login">Войти в кабинет</a>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-maint-reload>Проверить снова</button>' +
        "</div></div>";
      document.body.appendChild(screen);
      var reloadBtn = screen.querySelector("[data-maint-reload]");
      if (reloadBtn) reloadBtn.addEventListener("click", function () { window.location.reload(); });
    }, function () {});
  }

  /* Поддержка: одно обращение — один разговор. Автор пишет, редакция
     отвечает письмом и закрывает обращение в панели. */
  function initSupport() {
    var form = $("[data-support-form]");
    if (!form) return;

    var user = Store ? Store.currentUser() : null;
    if (user) {
      var nameEl = form.querySelector('[name="name"]');
      var mailEl = form.querySelector('[name="email"]');
      if (nameEl && !nameEl.value) nameEl.value = user.name || "";
      if (mailEl && !mailEl.value) mailEl.value = user.email || "";
    }

    var topics = [
      "Вход и пароль",
      "Публикация материала",
      "Пресс-карта",
      "Редакция региона",
      "Портфолио и баллы",
      "Сотрудничество",
      "Другое",
    ];
    var topicSelect = form.querySelector('[name="topic"]');
    if (topicSelect) {
      topicSelect.innerHTML = topics
        .map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + "</option>"; })
        .join("");
    }

    var note = $("[data-support-note]");
    var submit = form.querySelector("button[type=submit]");

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var d = new FormData(form);
      var name = String(d.get("name") || "").trim();
      var email = String(d.get("email") || "").trim();
      var topic = String(d.get("topic") || "").trim();
      var message = String(d.get("message") || "").trim();

      if (name.length < 2) { note.textContent = "Напишите, как к вам обращаться."; note.className = "support-note is-error"; return; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { note.textContent = "Проверьте адрес почты — на него придёт ответ."; note.className = "support-note is-error"; return; }
      if (message.length < 15) { note.textContent = "Опишите вопрос подробнее: минимум 15 символов."; note.className = "support-note is-error"; return; }

      if (submit) submit.disabled = true;
      note.className = "support-note";
      note.textContent = "Отправляем…";

      Store.supportSend({ name: name, email: email, topic: topic, message: message }).then(function (ticket) {
        if (submit) submit.disabled = false;
        form.reset();
        if (user) {
          var n2 = form.querySelector('[name="name"]');
          var m2 = form.querySelector('[name="email"]');
          if (n2) n2.value = user.name || "";
          if (m2) m2.value = user.email || "";
        }
        note.className = "support-note is-ok";
        note.innerHTML = "Обращение № " + esc(ticket.id.replace("sp_", "").toUpperCase()) +
          " принято. Ответим на " + esc(email) + " в течение суток." +
          (ticket.mailed ? " Почтовый сервер принял уведомление редакции." : "") +
          " Сохраните номер — по нему быстрее найдём разговор.";
      }, function (err) {
        if (submit) submit.disabled = false;
        note.className = "support-note is-error";
        note.textContent = (err && err.message) || "Не удалось отправить обращение.";
      });
    });
  }

  /* 3. Поиск по сайту ====================================================== */

  function mountSearch() {
    var overlay = document.createElement("div");
    overlay.className = "search-overlay";
    overlay.innerHTML =
      '<div class="search-box" role="dialog" aria-modal="true" aria-label="Поиск по сайту">' +
      '<div class="search-box__field">' + ICONS.search.replace("<svg", '<svg width="18" height="18"') +
      '<input type="search" placeholder="Материал, тема или регион" aria-label="Поиск">' +
      '<span class="search-box__hint">ESC</span></div>' +
      '<div class="search-results" data-search-results></div></div>';
    document.body.appendChild(overlay);

    var input = $("input", overlay);
    var results = $("[data-search-results]", overlay);
    var activeIndex = -1;
    var hits = [];

    function renderItems() {
      if (!hits.length) {
        results.innerHTML = '<div class="search-empty">Ничего не нашлось. Попробуйте другое слово.</div>';
        return;
      }
      results.innerHTML = hits
        .map(function (h, i) {
          var sub = h.kind === "region"
            ? (h.region.district || "Регион") + " · " + h.count + " " + plural(h.count, ["материал", "материала", "материалов"])
            : h.kind === "page"
              ? h.note
              : h.article.topic + " · " + (regionName(h.article.region) || "Регион");
          return (
            '<a class="search-hit' + (i === activeIndex ? " is-active" : "") +
            '" href="' + h.url + '"><div><div class="search-hit__t">' + esc(h.title) +
            '</div><div class="search-hit__s">' + esc(sub) + "</div></div></a>"
          );
        })
        .join("");
    }

    // постоянные страницы сайта: без них поиск по «медиашкола» или «документы»
    // отвечал «ничего не нашлось», хотя страницы есть
    var PAGES = [
      { title: "Все материалы", url: "/news", note: "Лента редакции", keys: "материалы лента новости публикации статьи" },
      { title: "Карта регионов", url: "/#map", note: "Главная страница", keys: "карта регионы регион география" },
      { title: "Смена контента в поиске", url: "/poisk", note: "Смены, конкурсы, гранты", keys: "поиск смены смена артек орлёнок океан сириус лагерь конкурс грант олимпиада школа стажировка возможности" },
      { title: "Медиашкола", url: "/school", note: "Программа обучения", keys: "медиашкола школа обучение практика программа курсы" },
      { title: "Документы и пресс-кит", url: "/docs", note: "Файлы проекта", keys: "документы пресс-кит pdf политика соглашение памятка редакция" },
      { title: "О проекте", url: "/about", note: "Миссия и принципы", keys: "о проекте миссия принципы план развитие идея" },
      { title: "Основатели", url: "/founders", note: "Кто делает проект", keys: "основатели основатель команда авторы проекта кто делает" },
      { title: "Партнёрам", url: "/partners", note: "Сотрудничество", keys: "партнёры партнерам сотрудничество вузы колледжи центры сми" },
      { title: "Регистрация автора", url: "/join", note: "Создать аккаунт", keys: "регистрация аккаунт войти вход автор участвовать" },
      { title: "Написать материал", url: "/write", note: "Редактор", keys: "написать материал редактор черновик публикация" },
      { title: "Пресс-карта автора", url: "/profile", note: "Личный кабинет", keys: "пресс-карта карта кабинет профиль портфолио" },
    ];

    function search(q) {
      q = q.trim().toLowerCase();
      var list = sortedArticles();
      if (q.length < 2) {
        hits = list.slice(0, 5).map(function (a) {
          return { kind: "article", article: a, title: a.title, url: articleUrl(a.id) };
        });
        activeIndex = -1;
        renderItems();
        return;
      }
      var found = [];
      list.forEach(function (a) {
        var hay = (a.title + " " + a.excerpt + " " + a.topic + " " + a.format + " " +
          (regionName(a.region) || "")).toLowerCase();
        if (hay.indexOf(q) !== -1) {
          found.push({ kind: "article", article: a, title: a.title, url: articleUrl(a.id) });
        }
      });
      PAGES.forEach(function (pg) {
        if ((pg.title + " " + pg.note + " " + pg.keys).toLowerCase().indexOf(q) !== -1) {
          found.push({ kind: "page", page: pg, title: pg.title, note: pg.note, url: pg.url });
        }
      });
      (SC.docs || []).forEach(function (doc) {
        if ((doc.title + " " + (doc.desc || "")).toLowerCase().indexOf(q) !== -1) {
          found.push({ kind: "page", page: doc, title: doc.title, note: "Документ PDF", url: doc.file });
        }
      });
      (MAP.regions || []).forEach(function (r) {
        if ((r.name + " " + r.district).toLowerCase().indexOf(q) !== -1) {
          found.push({
            kind: "region", region: r, title: r.name,
            count: countByRegion(r.slug), url: regionUrl(r.slug),
          });
        }
      });
      hits = found.slice(0, 9);
      activeIndex = -1;
      renderItems();
    }

    function open() {
      overlay.classList.add("is-open");
      document.body.classList.add("is-locked");
      input.value = "";
      search("");
      setTimeout(function () { input.focus(); }, 60);
    }

    function close() {
      overlay.classList.remove("is-open");
      document.body.classList.remove("is-locked");
    }

    document.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("[data-search-open]") : null;
      if (t) {
        e.preventDefault();
        open();
      }
    });

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) close();
    });

    input.addEventListener("input", function () { search(input.value); });

    input.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { close(); return; }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIndex = Math.min(activeIndex + 1, hits.length - 1);
        renderItems();
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIndex = Math.max(activeIndex - 1, 0);
        renderItems();
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (activeIndex >= 0 && hits[activeIndex]) {
          window.location.href = hits[activeIndex].url;
        } else if (input.value.trim().length > 1) {
          window.location.href = "/news?q=" + encodeURIComponent(input.value.trim());
        }
      }
    });

    document.addEventListener("keydown", function (e) {
      var el = document.activeElement || {};
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || "");
      if (e.key === "Escape" && overlay.classList.contains("is-open")) close();
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        open();
      } else if (e.key === "/" && !typing) {
        e.preventDefault();
        open();
      }
    });
  }

  /* 4. Карточки ============================================================ */

  function card(a, variant, extra) {
    var v = variant || "default";
    var img = a.image
      ? '<div class="card__media"><img src="' + thumb(a.image) + '" alt="' +
        esc(a.imageAlt || a.title) + '" loading="lazy" decoding="async">' +
        '<span class="card__tag">' + esc(a.format) + "</span>" +
        (a.isUserPost ? '<span class="card__author-flag">автор проекта</span>' : "") +
        "</div>"
      : "";
    var kicker = a.image
      ? ""
      : '<span class="kicker">' + esc(a.format) + " · " + esc(a.topic) + "</span>";

    return (
      '<a class="card card--' + v + (a.image ? "" : " card--text") + '" href="' +
      articleUrl(a.id) + '"' + (extra || "") + ">" + img +
      '<div class="card__body">' + kicker +
      '<h3 class="card__title">' + esc(a.title) + "</h3>" +
      (v === "feature" ? '<p class="card__excerpt">' + esc(a.excerpt) + "</p>" : "") +
      '<div class="card__by">' + esc(authorOf(a).name || "Редакция") + "</div>" +
      '<div class="card__foot"><div class="meta"><span>' +
      esc(regionName(a.region) || "Россия") + '</span><span class="meta__dot"></span><span>' +
      fmtDate(a.date) + '</span></div><span class="mono" style="color:var(--muted)">' +
      (a.read || 4) + " мин</span></div></div></a>"
    );
  }

  function cardRow(a) {
    var img = a.image
      ? '<div class="card__media"><img src="' + thumb(a.image) + '" alt="' +
        esc(a.imageAlt || a.title) + '" loading="lazy" decoding="async"></div>'
      : '<div class="card__media card__media--empty"><span class="mono">' +
        esc(a.format) + "</span></div>";
    return (
      '<a class="card card--row" href="' + articleUrl(a.id) + '">' + img +
      '<div class="card__body"><span class="kicker">' + esc(a.topic) + "</span>" +
      '<h3 class="card__title">' + esc(a.title) + "</h3>" +
      '<div class="card__by">' + esc(authorOf(a).name || "Редакция") + "</div>" +
      '<div class="meta"><span>' + esc(regionName(a.region) || "Россия") +
      '</span><span class="meta__dot"></span><span>' + fmtDate(a.date) + "</span></div>" +
      "</div></a>"
    );
  }

  /* 5. Карта регионов ====================================================== */

  function mountMap(host, options) {
    if (!host || !MAP.regions.length) return null;
    var opts = options || {};
    var regions = MAP.regions;
    var vb = MAP.viewBox.split(" ").map(Number);
    var vbW = vb[2], vbH = vb[3];

    host.innerHTML =
      '<div class="map-stage" data-stage>' +
      '<svg class="map-svg" viewBox="' + MAP.viewBox + '" preserveAspectRatio="xMidYMid meet" role="group" ' +
      'aria-label="Карта регионов России. Выберите регион, чтобы увидеть его материалы." ' +
      'data-svg><g data-layer>' +
      regions.filter(function (r) { return r.d; }).map(function (r, i) {
        var n = countByRegion(r.slug);
        return (
          '<path class="map-region' + (n > 0 ? " has-content" : "") + '" d="' + r.d +
          '" data-slug="' + r.slug + '" tabindex="0" role="button" style="--i:' + i + '" ' +
          'aria-label="' + esc(r.name) + (n ? ", материалов: " + n : ", публикаций пока нет") +
          '"></path>'
        );
      }).join("") +
      "</g></svg>" +
      '<div class="map-tooltip" data-tip aria-hidden="true"></div>' +
      (opts.zoom === false ? "" :
        '<div class="map-zoom">' +
        '<button type="button" data-zoom="in" aria-label="Приблизить">+</button>' +
        '<button type="button" data-zoom="out" aria-label="Отдалить">−</button>' +
        '<button type="button" data-zoom="reset" aria-label="Сбросить масштаб">·</button>' +
        "</div>") +
      (opts.hint === false ? "" :
        '<div class="map-hint"><span>Клик по региону — открыть</span>' +
        "<span>Кнопки +/− — масштаб</span><span>Перетаскивание — сдвиг</span></div>") +
      "</div>";

    var svg = $("[data-svg]", host);
    var layer = $("[data-layer]", host);
    var tip = $("[data-tip]", host);
    var stage = $("[data-stage]", host);
    var paths = $$(".map-region", host);
    var state = { s: 1, tx: 0, ty: 0 };

    function apply() {
      /* Карта живёт только внутри своего квадрата: при перетаскивании и
         масштабировании подрезаем сдвиг, чтобы фон не уезжал за рамки. */
      state.s = Math.min(6, Math.max(1, state.s));
      var minTx = vbW - state.s * vbW;
      var minTy = vbH - state.s * vbH;
      state.tx = Math.min(0, Math.max(minTx, state.tx));
      state.ty = Math.min(0, Math.max(minTy, state.ty));
      layer.setAttribute(
        "transform",
        "translate(" + state.tx + " " + state.ty + ") scale(" + state.s + ")"
      );
    }

    function zoom(factor, cx, cy) {
      var s2 = Math.min(6, Math.max(1, state.s * factor));
      if (s2 === state.s) return;
      var px = typeof cx === "number" ? cx : vbW / 2;
      var py = typeof cy === "number" ? cy : vbH / 2;
      state.tx = px - (s2 * (px - state.tx)) / state.s;
      state.ty = py - (s2 * (py - state.ty)) / state.s;
      state.s = s2;
      if (state.s === 1) { state.tx = 0; state.ty = 0; }
      apply();
    }

    var drag = null, moved = false;
    var canPan = !window.matchMedia || window.matchMedia("(min-width: 721px)").matches;

    function hideTip() {
      tip.classList.remove("is-on");
    }

    function showTip(r, clientX, clientY) {
      if (!tip) return;
      var n = countByRegion(r.slug);
      tip.innerHTML = "<b>" + esc(r.name) + "</b><span>" + esc(r.district || "") +
        (n ? " · " + n + " " + plural(n, ["материал", "материала", "материалов"]) : " · публикаций пока нет") + "</span>";
      var box = stage.getBoundingClientRect();
      tip.style.left = clientX - box.left + "px";
      tip.style.top = clientY - box.top + "px";
      tip.classList.add("is-on");
    }

    function pick(r) {
      $$(".map-region", host).forEach(function (p) {
        p.classList.toggle("is-selected", p.getAttribute("data-slug") === r.slug);
      });
      if (opts.onHover) opts.onHover(r);
    }

    if (opts.zoom !== false && canPan) {
      svg.addEventListener("pointerdown", function (e) {
        if (e.button !== 0) return;
        drag = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
        moved = false;
        svg.classList.add("is-panning");
      });
      window.addEventListener("pointermove", function (e) {
        if (!drag) return;
        var box = svg.getBoundingClientRect();
        var k = vbW / box.width;
        var dx = (e.clientX - drag.x) * k;
        var dy = (e.clientY - drag.y) * k;
        if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 5) moved = true;
        if (!moved) return;
        state.tx = drag.tx + dx;
        state.ty = drag.ty + dy;
        apply();
        hideTip();
      });
    }
    if (opts.zoom !== false) {
      $$("[data-zoom]", host).forEach(function (btn) {
        btn.addEventListener("click", function () {
          var k = btn.getAttribute("data-zoom");
          if (k === "in") zoom(1.6);
          else if (k === "out") zoom(1 / 1.6);
          else { state = { s: 1, tx: 0, ty: 0 }; apply(); }
        });
      });
      window.addEventListener("pointerup", function () {
        if (!drag) return;
        drag = null;
        svg.classList.remove("is-panning");
        setTimeout(function () { moved = false; }, 10);
      });
    }

    paths.forEach(function (p) {
      var r = regionBySlug(p.getAttribute("data-slug"));
      if (!r) return;
      p.addEventListener("mouseenter", function (e) { showTip(r, e.clientX, e.clientY); });
      p.addEventListener("mousemove", function (e) { showTip(r, e.clientX, e.clientY); });
      p.addEventListener("mouseleave", hideTip);
      p.addEventListener("focus", function () { if (opts.onHover) opts.onHover(r); });
      p.addEventListener("blur", hideTip);
      p.addEventListener("click", function () {
        if (moved) return;
        pick(r);
        if (opts.onSelect) opts.onSelect(r);
        else window.location.href = regionUrl(r.slug);
      });
      p.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick(r);
          if (opts.onSelect) opts.onSelect(r);
          else window.location.href = regionUrl(r.slug);
        }
      });
    });

    function dimDistrict(district) {
      paths.forEach(function (p) {
        var r = regionBySlug(p.getAttribute("data-slug"));
        if (!r) return;
        p.classList.toggle("is-dim", !!district && r.district !== district);
      });
    }

    return {
      node: host,
      dimDistrict: dimDistrict,
      highlight: function (slug) {
        paths.forEach(function (p) {
          p.classList.toggle("is-selected", p.getAttribute("data-slug") === slug);
        });
      },
      reset: function () { state = { s: 1, tx: 0, ty: 0 }; apply(); },
    };
  }

  function mountMapSection() {
    var section = $("[data-map-section]");
    if (!section) return;

    var totalRegions = MAP.regions.length;
    var all = allArticles();
    var totalArticles = all.length;
    var regionsWithContent = all.reduce(function (acc, a) {
      if (acc.indexOf(a.region) === -1) acc.push(a.region);
      return acc;
    }, []).length;

    section.innerHTML =
      '<div class="wrap">' +
      '<div class="map-head">' +
      '<div><span class="kicker">02 — Главная особенность</span>' +
      '<h2>Выберите <em>свой регион</em> на карте</h2></div>' +
      '<div><p class="map-head__sub">Нажмите на регион, чтобы открыть его страницу: ' +
      "там материалы местных авторов. Если публикаций пока нет — мы так и скажем " +
      "и предложим опубликовать первую." +
      "</p>" +
      '<div class="map-counter">' +
      "<div><b data-count=\"" + totalRegions + "\">" + totalRegions + "</b><span>регионов на карте</span></div>" +
      "<div><b data-count=\"" + regionsWithContent + "\">" + regionsWithContent + "</b><span>уже с материалами</span></div>" +
      "<div><b data-count=\"" + totalArticles + "\">" + totalArticles + "</b><span>публикаций</span></div>" +
      "</div></div></div>" +
      '<div class="map-layout">' +
      '<div data-map-host></div>' +
      '<aside class="map-panel">' +
      '<div class="map-search">' + ICONS.search +
      '<input type="search" placeholder="Найти регион" aria-label="Найти регион на карте" data-region-search>' +
      '<div class="map-suggest" data-suggest></div></div>' +
      '<div class="district-chips" data-district-chips></div>' +
      '<div class="map-legend">' +
      '<span><i class="sw sw--has"></i>есть материалы</span>' +
      '<span><i class="sw sw--none"></i>публикаций пока нет</span>' +
      "</div>" +
      '<div class="map-pick" data-pick>' +
      '<div class="map-pick__meta">Регион не выбран</div>' +
      '<div class="map-pick__name">Выберите регион</div>' +
      '<div class="map-pick__status">Покажем, сколько материалов вышло из этого региона ' +
      "и что делать, если их пока нет.</div>" +
      "</div>" +
      '<button class="map-regions-toggle" type="button" data-regions-toggle>' +
      'Показать список регионов<span data-toggle-mark>+</span></button>' +
      "</aside></div>" +
      '<div class="region-list" data-region-list></div>' +
      '<div class="region-noshape" data-region-noshape></div>' +
      "</div>";

    var pick = $("[data-pick]", section);

    function renderPick(r) {
      var n = countByRegion(r.slug);
      pick.innerHTML =
        '<div class="map-pick__meta">' + esc(r.district || "Регион") + "</div>" +
        '<div class="map-pick__name">' + esc(r.name) + "</div>" +
        '<div class="map-pick__status">' +
        (n
          ? "Материалов из региона: " + n + ". Загляните — там есть местные авторы."
          : "Публикаций из этого региона пока нет. Вы можете стать первым автором оттуда.") +
        "</div>" +
        '<a class="btn btn--sm ' + (n ? "btn--paper" : "btn--accent") + '" href="' +
        regionUrl(r.slug) + '">Открыть регион <span class="btn__arrow">' + ICONS.arrow +
        "</span></a>";
    }

    var map = mountMap($("[data-map-host]", section), {
      onHover: renderPick,
      onSelect: function (r) { window.location.href = regionUrl(r.slug); },
    });

    var list = $("[data-region-list]", section);
    list.innerHTML = districts().map(function (d) {
      var inD = MAP.regions.filter(function (r) { return r.district === d; });
      return (
        '<div class="region-list__group"><h3>' + esc(d) + "</h3><ul>" +
        inD.map(function (r) {
          var n = countByRegion(r.slug);
          return '<li><a href="' + regionUrl(r.slug) + '">' + esc(r.name) +
            "<span>" + (n ? n : "—") + "</span></a></li>";
        }).join("") + "</ul></div>"
      );
    }).join("");

    /* Регионы, которых нет в геоданных 2021 года: контуров нет, страницы есть.
       Честно говорим об этом, а не выкидываем их с карты. */
    var noShape = MAP.regions.filter(function (r) { return !r.d; });
    var noShapeHost = $("[data-region-noshape]", section);
    if (noShapeHost) {
      noShapeHost.innerHTML = noShape.length
        ? '<h3 class="region-noshape__title">Ещё ' + noShape.length + " " +
          plural(noShape.length, ["регион", "региона", "регионов"]) +
          " — страницы работают, контуров на карте пока нет</h3>" +
          '<div class="region-noshape__chips">' +
          noShape.map(function (r) {
            var n = countByRegion(r.slug);
            return '<a class="chip-sm" href="' + regionUrl(r.slug) + '">' + esc(r.name) +
              "<span>" + (n ? n : "—") + "</span></a>";
          }).join("") + "</div>"
        : "";
    }

    $("[data-regions-toggle]", section).addEventListener("click", function () {
      var open = list.classList.toggle("is-open");
      this.querySelector("[data-toggle-mark]").textContent = open ? "−" : "+";
      this.firstChild.textContent = open ? "Скрыть список регионов" : "Показать список регионов";
    });

    var chipsHost = $("[data-district-chips]", section);
    chipsHost.innerHTML =
      '<button class="chip-sm is-on" type="button" data-district="">Все</button>' +
      districts().map(function (d) {
        return '<button class="chip-sm" type="button" data-district="' + esc(d) + '">' +
          esc(d.replace(" ФО", "")) + "</button>";
      }).join("");

    chipsHost.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-district]");
      if (!btn) return;
      $$(".chip-sm", chipsHost).forEach(function (b) { b.classList.remove("is-on"); });
      btn.classList.add("is-on");
      map.dimDistrict(btn.getAttribute("data-district"));
    });

    var input = $("[data-region-search]", section);
    var sugg = $("[data-suggest]", section);
    var activeIdx = -1;
    var matches = [];

    function renderSugg() {
      var q = input.value.trim().toLowerCase();
      if (q.length < 2) {
        sugg.classList.remove("is-open");
        return;
      }
      matches = MAP.regions.filter(function (r) {
        return r.name.toLowerCase().indexOf(q) !== -1;
      }).slice(0, 8);
      if (!matches.length) {
        sugg.innerHTML = '<div class="search-empty" style="padding:12px">Регион не найден</div>';
      } else {
        sugg.innerHTML = matches.map(function (r, i) {
          var n = countByRegion(r.slug);
          return '<button type="button" data-slug="' + r.slug + '"' +
            (i === activeIdx ? ' class="is-active"' : "") + "><span>" + esc(r.name) +
            "</span><small>" + (n ? n + " мат." : "нет мат.") + "</small></button>";
        }).join("");
      }
      sugg.classList.add("is-open");
    }

    input.addEventListener("input", function () { activeIdx = -1; renderSugg(); });
    input.addEventListener("focus", renderSugg);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { sugg.classList.remove("is-open"); return; }
      if (e.key === "ArrowDown") { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, matches.length - 1); renderSugg(); }
      if (e.key === "ArrowUp") { e.preventDefault(); activeIdx = Math.max(activeIdx - 1, 0); renderSugg(); }
      if (e.key === "Enter") {
        e.preventDefault();
        var target = matches[activeIdx >= 0 ? activeIdx : 0];
        if (target) window.location.href = regionUrl(target.slug);
      }
    });
    document.addEventListener("click", function (e) {
      if (!section.contains(e.target)) return;
      var b = e.target.closest("[data-slug]");
      if (b && sugg.contains(b)) window.location.href = regionUrl(b.getAttribute("data-slug"));
    });
  }

  /* Переходы по разделам главной (#map, #press-card).
     Разметка главной появляется после ответа сервера, а мобильное меню
     держит body под overflow:hidden — обычный переход по ссылке терялся.
     Поэтому клик обрабатываем сами: закрываем меню, снимаем блокировку
     прокрутки и ведём к разделу с учётом высоты шапки. */
  function scrollToHash(hash, smooth) {
    var id = String(hash || "").replace(/^#/, "");
    if (!id) return false;
    var el = document.getElementById(id);
    if (!el) return false;
    var header = $(".site-header");
    var offset = (header ? header.getBoundingClientRect().height : 0) + 14;
    var top = el.getBoundingClientRect().top + window.pageYOffset - offset;
    try {
      window.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
    } catch (e) {
      window.scrollTo(0, Math.max(0, top));
    }
    return true;
  }

  function initAnchorNav() {
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      var a = e.target.closest ? e.target.closest("a[href]") : null;
      if (!a) return;
      var href = a.getAttribute("href") || "";
      var m = /^\/?#([A-Za-z0-9_-]+)$/.exec(href);
      if (!m) return;
      var onHome = (document.body.getAttribute("data-page") || "") === "home";
      if (!onHome) return; /* с других страниц пусть браузер откроет главную */
      var id = m[1];
      if (!document.getElementById(id)) return;
      e.preventDefault();
      var menu = $("[data-menu]");
      if (menu) menu.classList.remove("is-open");
      document.body.classList.remove("is-locked");
      try { history.replaceState(null, "", "#" + id); } catch (err) {}
      window.requestAnimationFrame(function () { scrollToHash("#" + id, true); });
    });

    /* первый заход с чужой страницы: ждём, пока раздел отрисуется */
    if (window.location.hash) {
      var tries = 0;
      var timer = window.setInterval(function () {
        tries += 1;
        if (scrollToHash(window.location.hash, false) || tries > 20) {
          window.clearInterval(timer);
        }
      }, 150);
    }
  }

  /* 6. Анимации ============================================================ */

  function initAnimations() {
    document.body.classList.add("has-anim");

    // автоматически помечаем блоки, которые появляются при прокрутке
    $$(".sec-head, .panel, .role, .doc-card, .roadmap__item, .step, .faq details, .kpi, .format, .region-chip, .author-card, .school-media, .presscard")
      .forEach(function (el) {
        if (!el.hasAttribute("data-reveal")) el.setAttribute("data-reveal", "");
      });
    $$(".cards, .roles, .doc-grid, .formats, .roadmap, .steps, .cols-2, .cols-3, .kpi").forEach(function (group) {
      Array.prototype.forEach.call(group.children, function (el, i) {
        if (!el.hasAttribute("data-delay")) el.setAttribute("data-delay", String(i % 4));
      });
    });

    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      $$("[data-reveal]").forEach(function (el) { el.classList.add("is-in"); });
      $$("[data-count]").forEach(function (el) { el.textContent = el.getAttribute("data-count"); });
      return;
    }

    if ("IntersectionObserver" in window) {
      /* Один наблюдатель на страницу. Контент кабинета и панели дорисовывается
         ПОСЛЕ загрузки (паспорт карты, очереди, кнопки) — без пересканирования
         он навсегда оставался бы с opacity:0 и выглядел «сломанным». Поэтому
         наблюдаем и за добавлением узлов: новые data-reveal тоже проявляются. */
      if (!initAnimations.io) {
        initAnimations.io = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            entry.target.classList.add("is-in");
            if (entry.target.hasAttribute("data-count")) countUp(entry.target);
            $$("[data-count]", entry.target).forEach(countUp);
            initAnimations.io.unobserve(entry.target);
          });
        }, { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
        initAnimations.watch = new MutationObserver(function () {
          clearTimeout(initAnimations.timer);
          initAnimations.timer = setTimeout(observeReveals, 60);
        });
        initAnimations.watch.observe(document.body, { childList: true, subtree: true });
      }

      function observeReveals() {
        /* Первый скан — то, что было в HTML сразу (анимируем при прокрутке).
           Всё, что дорисовано ПОСЛЕ (кабинет, панель), показываем мгновенно:
           так новый контент виден всегда, даже если наблюдатель в конкретном
           браузере или вкладке промолчал. */
        var first = !initAnimations.scanned;
        initAnimations.scanned = true;
        $$("[data-reveal], [data-count]").forEach(function (el) {
          if (el.__revealed) return;
          el.__revealed = true;
          if (!first) { el.classList.add("is-in"); return; }
          initAnimations.io.observe(el);
        });
      }
      observeReveals();

      /* страховка: всё, что выше первого экрана, должно быть видно сразу,
         даже если наблюдатель не сработал в конкретном браузере */
      setTimeout(function () {
        $$("#main [data-reveal]").forEach(function (el) {
          var top = el.getBoundingClientRect().top;
          if (top >= 0 && top < window.innerHeight) el.classList.add("is-in");
        });
      }, 900);
    } else {
      $$("[data-reveal]").forEach(function (el) { el.classList.add("is-in"); });
      $$("[data-count]").forEach(function (el) { el.textContent = el.getAttribute("data-count"); });
    }
  }

  function countUp(el) {
    if (el.dataset.counted) return;
    el.dataset.counted = "1";
    var target = parseInt(el.getAttribute("data-count"), 10) || 0;
    if (!target) {
      el.textContent = "0";
      return;
    }
    // считаем время по Date.now(), а не по метке кадра: в части браузеров
    // и встроенных просмотрщиков метка кадра идёт из другого нуля отсчёта,
    // из-за чего прогресс уходил в минус и на экране были отрицательные числа
    var start = Date.now();
    var dur = 900;
    var done = false;
    el.textContent = "0";
    function finish() {
      if (done) return;
      done = true;
      el.textContent = String(target);
    }
    function step() {
      if (done) return;
      var p = (Date.now() - start) / dur;
      if (!(p >= 1)) {
        p = Math.max(0, p);
        el.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3))));
        requestAnimationFrame(step);
      } else {
        finish();
      }
    }
    requestAnimationFrame(step);
    // страховка: если кадры не приходят совсем, число всё равно появится
    setTimeout(finish, dur + 300);
  }

  function initReadingProgress() {
    var bar = $("[data-progress]");
    if (!bar) return;
    function update() {
      var h = document.documentElement;
      var max = h.scrollHeight - h.clientHeight;
      var p = max > 0 ? (h.scrollTop || document.body.scrollTop) / max : 0;
      bar.style.transform = "scaleX(" + Math.min(1, Math.max(0, p)) + ")";
    }
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
  }

  function initHeroParallax() {
    var media = $(".hero__media img");
    if (!media) return;
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || window.innerWidth < 900) return;
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        var y = Math.min(window.scrollY, 700);
        media.style.transform = "translate3d(0," + y * 0.06 + "px,0) scale(1.06)";
        ticking = false;
      });
    }, { passive: true });
  }

  /* 8. Документы ========================================================== */

  function initDocs() {
    var host = $("[data-docs]");
    if (!host) return;
    var docs = SC.docs || [];
    host.innerHTML = docs
      .map(function (d) {
        var variants = d.variants || [];
        if (variants.length) {
          var links = variants.map(function (v) {
            var pages = Number(v.pages) || Number(d.pages) || 1;
            return '<a class="btn btn--sm btn--ghost" href="' + esc(v.file) +
              '" target="_blank" rel="noopener">' + esc(v.label) + ' · ' + pages + " " +
              pageWord(pages) + "</a>";
          }).join("");
          return (
            '<article class="doc-card doc-card--variants">' +
            '<span class="doc-card__type doc-card__type--pdf">PDF · ' + d.pages + " " +
            pageWord(d.pages) + "</span>" +
            "<h3>" + esc(d.title) + "</h3>" +
            "<p>" + esc(d.desc) + "</p>" +
            '<div class="doc-card__variants"><span>Выберите бланк по возрасту автора</span>' +
            '<div>' + links + "</div></div>" +
            '<div class="doc-card__foot"><span>' + esc(d.tag) +
            "</span><span>Выберите вариант →</span></div></article>"
          );
        }
        return (
          '<a class="doc-card" href="' + d.file + '" target="_blank" rel="noopener">' +
          '<span class="doc-card__type doc-card__type--pdf">PDF · ' + d.pages + " " +
          pageWord(d.pages) + "</span>" +
          "<h3>" + esc(d.title) + "</h3>" +
          "<p>" + esc(d.desc) + "</p>" +
          '<span class="doc-card__foot"><span>' + esc(d.tag) +
          "</span><span>Открыть →</span></span></a>"
        );
      })
      .join("");
  }

  function plural(n, forms) {
    var a = Math.abs(n) % 100;
    var b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  function pageWord(n) {
    var mod10 = n % 10;
    var mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "страница";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "страницы";
    return "страниц";
  }

  /* 9. Панель проекта ===================================================== */

  function adminField(label, id, value, placeholder, type) {
    return (
      '<div class="field"><label for="' + id + '">' + esc(label) + "</label>" +
      '<input id="' + id + '" name="' + id + '" type="' + (type || "text") + '" value="' +
      esc(value == null ? "" : String(value)) + '" placeholder="' + esc(placeholder || "") + '"></div>'
    );
  }

  function foundersFields(list) {
    var rows = (list && list.length ? list : [{}, {}]).slice(0, 2);
    while (rows.length < 2) rows.push({});
    return rows
      .map(function (f, i) {
        var n = i + 1;
        return (
          '<div class="admin-person"><span class="admin-person__n">0' + n + "</span>" +
          adminField("ФИО", "f" + n + "-name", f.name || "", "Фамилия Имя Отчество") +
          adminField("ИНН", "f" + n + "-inn", f.inn || "", "12 цифр", "text") +
          adminField("Роль", "f" + n + "-role", f.role || "Директор", "Директор") +
          "</div>"
        );
      })
      .join("");
  }

  function cardStatusBadge(card) {
    var status = card && card.status;
    if (status === "pending") return '<span class="status status--pending">ждёт решения</span>';
    if (status === "issued") return '<span class="status status--pub">действует' +
      (card.number ? " · " + esc(card.number) : "") + "</span>";
    if (status === "expired") return '<span class="status status--rejected">срок истёк</span>';
    if (status === "revoked" || status === "annulled") return '<span class="status status--rejected">отозвана</span>';
    if (status === "rejected") return '<span class="status status--rejected">возвращена</span>';
    return '<span class="status status--draft">нет карты</span>';
  }

  /* ------------------------------------------------------------------
     ПОДТВЕРЖДЕНИЕ ДЕЙСТВИЙ КОДОМ ИЗ ПИСЬМА
     Пароля редакции больше нет. Чувствительное действие (публикация,
     удаление, баллы, согласия, выдача прав) подтверждается кодом на
     почту вошедшего администратора. Подтвердил один раз — 30 минут
     работает, дальше код не спрашивается.
     ------------------------------------------------------------------ */
  function confirmRowHtml() {
    if (Store.hasConfirm && Store.hasConfirm()) {
      return '<div class="row" style="gap:10px;flex-wrap:wrap;align-items:center;margin:0 0 10px" data-confirm-row>' +
        '<span class="status status--pub">действие подтверждено · ещё 30 минут</span>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-confirm-reset>Сбросить</button></div>';
    }
    return '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 10px" data-confirm-row>' +
      '<button class="btn btn--sm" type="button" data-confirm-send>Получить код на почту</button>' +
      '<input class="admin-review__note" type="text" inputmode="numeric" maxlength="6" ' +
      'placeholder="Код из письма" data-confirm-code style="max-width:150px" aria-label="Код из письма">' +
      '<button class="btn btn--sm btn--ghost" type="button" data-confirm-go>Подтвердить</button>' +
      '<span class="form__note" data-confirm-note></span></div>';
  }

  function confirmReady(noteEl) {
    if (Store.hasConfirm && Store.hasConfirm()) return true;
    if (noteEl) {
      noteEl.textContent = "Сначала подтвердите действие: «Получить код на почту» и шесть цифр из письма.";
    }
    return false;
  }

  /* Просмотр очередей кодом не запираем: он нужен только за само решение.
     Сервер ответил «нужен код» — показываем строку подтверждения на месте
     и повторяем действие сами, без повторного нажатия. */
  function askConfirm(slot, noteEl, retry) {
    if (!slot) {
      if (noteEl) noteEl.textContent = "Подтвердите действие кодом из письма.";
      return;
    }
    if (Store.hasConfirm && Store.hasConfirm()) Store.clearConfirm();
    if (askConfirm.activeSlot && askConfirm.activeSlot !== slot && askConfirm.activeSlot.isConnected) {
      askConfirm.activeSlot.innerHTML = "";
      askConfirm.activeSlot.style.display = "none";
    }
    if (askConfirm.listener) document.removeEventListener("smena:confirmed", askConfirm.listener);
    askConfirm.activeSlot = slot;
    slot.style.display = "";
    slot.innerHTML = confirmRowHtml();
    bindConfirmDelegation();
    if (noteEl) noteEl.textContent = "Подтвердите действие: пришлём шесть цифр на вашу почту.";
    var once = function () {
      document.removeEventListener("smena:confirmed", once);
      askConfirm.listener = null;
      askConfirm.activeSlot = null;
      slot.innerHTML = "";
      slot.style.display = "none";
      if (typeof retry === "function") retry();
    };
    askConfirm.listener = once;
    document.addEventListener("smena:confirmed", once);
  }

  /* Один обработчик на всю панель: кнопки подтверждения встречаются в
     нескольких разделах, дублировать код незачем. */
  function bindConfirmDelegation() {
    if (bindConfirmDelegation.done) return;
    bindConfirmDelegation.done = true;
    document.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var row = t.closest("[data-confirm-row]");
      if (!row) return;
      var note = $("[data-confirm-note]", row);
      if (t.closest("[data-confirm-send]")) {
        var btn = t.closest("[data-confirm-send]");
        btn.disabled = true;
        if (note) note.textContent = "Отправляем код…";
        Store.actionCode().then(function (res) {
          btn.disabled = false;
          if (note) note.textContent = res.sent
            ? "Почтовый сервер принял письмо на " + (res.email || "вашу почту") + ". Проверьте также папку «Спам». Код действует 15 минут."
            : "Новое письмо пока не отправлено: предыдущий запрос принят почтовым сервером. Проверьте «Спам» или повторите через " + (res.cooldown || 60) + " сек.";
        }, function (err) {
          btn.disabled = false;
          if (note) note.textContent = (err && err.message) || "Код не отправился.";
        });
        return;
      }
      if (t.closest("[data-confirm-go]")) {
        var input = $("[data-confirm-code]", row);
        var code = input ? (input.value || "").replace(/\D/g, "") : "";
        if (code.length !== 6) { if (note) note.textContent = "Код — шесть цифр."; return; }
        Store.actionConfirm(code).then(function () {
          var fresh = document.createElement("div");
          fresh.innerHTML = confirmRowHtml();
          row.parentNode.replaceChild($("[data-confirm-row]", fresh), row);
          $$("[data-confirm-row]:not([data-bound-note])", document).forEach(function (r) {
            r.setAttribute("data-bound-note", "1");
            var n = $("[data-confirm-note]", r);
            if (n) n.textContent = "Подтверждено. Действуйте — код больше не спросим 30 минут.";
          });
          try { document.dispatchEvent(new Event("smena:confirmed")); } catch (e) {}
        }, function (err) {
          if (note) note.textContent = (err && err.message) || "Код не подошёл.";
        });
        return;
      }
      if (t.closest("[data-confirm-reset]")) {
        Store.clearConfirm();
        var box = document.createElement("div");
        box.innerHTML = confirmRowHtml();
        row.parentNode.replaceChild($("[data-confirm-row]", box), row);
      }
    });
  }

  function initAdmin() {
    var host = $("[data-admin]");
    if (!host) return;
    bindConfirmDelegation();
    var user = Store ? Store.currentUser() : null;
    if (!user) {
      window.location.replace("/join?next=admin");
      return;
    }

    var settings = Store.getSettings();
    var canOpenAdmin = Store.can(user, "manage") || [
      "server.diag", "people.view", "people.edit", "consents.review", "cards.view", "cards.issue",
      "hiring.view", "school.manage", "school.teach", "school.review", "posts.review", "portfolio.review",
      "docs.view", "docs.manage", "editorials.appoint", "mail.use", "mail.manage", "support.answer", "site.manage",
    ].some(function (cap) { return Store.can(user, cap); });
    function hasCap(cap) { return Store.can(user, cap); }

    /* Роль на сервере могла измениться (выдали или сняли права директора,
       сессия обновилась) — тогда локальная копия расходится с сервером и
       панель выглядит «сломанной»: у одних вкладок нет прав, у других лишние.
       Сверяемся с сервером и при расхождении один раз перезагружаем панель. */
    try {
      Store.whoami && Store.whoami().then(function (info) {
        var srv = info && info.user && (info.user.access || "Пользователь");
        var loc = user.access || "Пользователь";
        if (srv && srv !== loc) {
          var marked = false;
          try {
            if (!sessionStorage.getItem("smena-role-reload")) {
              sessionStorage.setItem("smena-role-reload", "1");
              marked = true;
            }
          } catch (e) { marked = false; }
          if (marked) window.location.reload();
        } else {
          try { sessionStorage.removeItem("smena-role-reload"); } catch (e) {}
        }
      }, function () {});
    } catch (e) {}


    if (!canOpenAdmin) {
      /* Понятный экран вместо «доступ только редакции»: кто вы для сервера,
         есть ли директор и что нажать, чтобы получить права. */
      host.innerHTML =
        '<section class="page-hero"><div class="wrap page-hero__grid"><div>' +
        '<span class="kicker">Служебное</span><h1>Нужны служебные<br>права</h1></div>' +
        '<div class="page-hero__aside"><p class="lead">Вы вошли как «' + esc(user.name) +
        "», роль: <b>" + esc(user.access || "Пользователь") + "</b>. Панель показывает только разделы, доступ к которым подтверждён сервером.</p>" +
        '<p class="form__note">Для медиашколы попросите редакцию назначить нужное полномочие: управление, преподавание или проверка работ. Если вы владелец и права раньше были, нажмите «Обновить права»; первый директор может получить доступ кнопкой ниже.</p></div></div></section>' +
        '<section class="section wrap"><div class="panel" style="padding:24px">' +
        '<div class="diag" data-gate-list><p class="form__note">Проверяем сервер…</p></div>' +
        '<div class="row" style="gap:10px;flex-wrap:wrap;margin-top:16px">' +
        '<button class="btn btn--accent btn--sm" type="button" data-gate-claim hidden>Получить права директора</button>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-gate-refresh>Обновить права</button>' +
        '<a class="btn btn--ghost btn--sm" href="/profile">В кабинет</a>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-gate-logout>Выйти</button>' +
        "</div>" +
        '<div data-gate-confirm style="margin:12px 0 0"></div>' +
        '<p class="form__note" data-gate-status></p>' +
        '<p class="form__note">Версия интерфейса: ' + esc((SC && SC.build) || "—") + "</p>" +
        "</div></section>";

      var gateList = $("[data-gate-list]", host);
      var gateStatus = $("[data-gate-status]", host);
      var claimBtn = $("[data-gate-claim]", host);

      function drawGate(info) {
        if (!info) {
          gateList.innerHTML = '<p class="form__note">Сервер не отвечает. Проверьте связь и обновите страницу.</p>';
          return;
        }
        gateList.innerHTML =
          '<div class="diag__row"><span>Вы вошли как</span><b>' + esc((info.user && info.user.name) || user.name) + "</b></div>" +
          '<div class="diag__row"><span>Ваша роль на сервере</span><b>' +
          esc((info.user && info.user.access) || "нет данных") + "</b></div>" +
          '<div class="diag__row"><span>Аккаунтов на сервере</span><b>' + (info.accounts || 0) + "</b></div>" +
          '<div class="diag__row"><span>Директор</span><b>' +
          (info.directorExists ? esc(info.directorName || "назначен") : "не назначен") + "</b></div>";
        if (claimBtn && info.canClaimDirector) {
          claimBtn.hidden = false;
          var holder = $("[data-gate-confirm]", host);
          if (holder && !holder.firstChild) {
            holder.innerHTML = confirmRowHtml();
            bindConfirmDelegation();
          }
        }
      }

      Store.whoami().then(drawGate, function () { drawGate(null); });

      if (claimBtn) {
        claimBtn.addEventListener("click", function () {
          if (!confirmReady(gateStatus)) return;
          claimBtn.disabled = true;
          Store.claimDirector().then(function () {
            gateStatus.textContent = "Права директора выданы. Перезагружаем панель…";
            window.location.reload();
          }, function (err) {
            claimBtn.disabled = false;
            gateStatus.textContent = (err && err.message) || "Не получилось.";
          });
        });
      }

      var refreshBtn = $("[data-gate-refresh]", host);
      if (refreshBtn) {
        refreshBtn.addEventListener("click", function () {
          gateStatus.textContent = "Обновляем…";
          Promise.resolve(Store.refreshMe ? Store.refreshMe() : null).then(function () {
            Store.whoami().then(function (info) {
              drawGate(info);
              if (info && info.user && info.user.access !== user.access) {
                window.location.reload();
                return;
              }
              gateStatus.textContent = "Права не изменились: роль на сервере — " +
                ((info && info.user && info.user.access) || "неизвестна") + ".";
            });
          });
        });
      }

      var logoutBtn = $("[data-gate-logout]", host);
      if (logoutBtn) {
        logoutBtn.addEventListener("click", function () {
          if (Store.logout) Store.logout();
          window.location.replace("/join#login");
        });
      }
      return;
    }

    function val(id) {
      var el = document.getElementById(id);
      return el ? el.value.trim() : "";
    }

    function render() {
      settings = Store.getSettings();
      host.innerHTML =
        '<section class="page-hero"><div class="wrap page-hero__grid"><div>' +
        '<span class="kicker">Служебное</span><h1>Панель<br>проекта</h1></div>' +
        '<div class="page-hero__aside"><p class="lead">Люди, материалы, редакции, карты, ' +
        'почта и состояние сайта — по разделам, без длинной простыни.</p>' +
        '<p class="admin-note">Вы: «' + esc(user.name) + '» · ' + esc(user.access || "Пользователь") +
        ' · версия интерфейса ' + esc((SC && SC.build) || "—") + "</p></div></div></section>" +
        '<div class="admin-layout">' +
        '<nav class="admin-tabs" data-admin-tabs aria-label="Разделы панели"></nav>' +
        '<div class="admin-panels" data-admin-panels></div></div>';

      var panels = $("[data-admin-panels]", host);
      var TABS = [
        ["overview", "Обзор", hasCap("server.diag")],
        ["people", "Люди", hasCap("people.view") || hasCap("people.edit") || hasCap("consents.review") || hasCap("cards.view") || hasCap("cards.issue")],
        ["team", "Сотрудники", hasCap("hiring.view")],
        ["school", "Медиашкола", hasCap("hiring.view") || hasCap("school.manage") || hasCap("school.teach") || hasCap("school.review")],
        ["content", "Материалы", hasCap("posts.review") || hasCap("portfolio.review")],
        ["documents", "Документы", hasCap("docs.view") || hasCap("docs.manage")],
        ["editorials", "Редакции", hasCap("editorials.appoint")],
        ["mail", "Почта", hasCap("mail.use") || hasCap("mail.manage")],
        ["support", "Поддержка", hasCap("support.answer")],
        ["site", "Сайт", hasCap("site.manage")],
        ["server", "Сервер", hasCap("server.diag")],
      ].filter(function (t) { return t[2]; }).map(function (t) { return [t[0], t[1]]; });
      if (!TABS.length) TABS = [["people", "Люди"]];

      TABS.forEach(function (t) {
        var div = document.createElement("div");
        div.className = "admin-panel";
        div.setAttribute("data-panel", t[0]);
        div.hidden = true;
        panels.appendChild(div);
      });

      function panel(name) {
        return panels.querySelector('[data-panel="' + name + '"]');
      }

      warnLocalOnly();
      /* Каждый раздел изолирован: падение одного не должно ломать остальные. */
      function safeMount(name, el, fn) {
        try {
          fn();
        } catch (e) {
          if (el) {
            el.innerHTML = '<div class="admin-broken"><b>Раздел «' + esc(name) + "» не открылся</b>" +
              "<p>Это сбой интерфейса, а не ваших данных. Обновите страницу — обычно помогает. " +
              "Если повторится, напишите в поддержку и назовите раздел: «" + esc(name) + "».</p>" +
              '<button class="btn btn--sm" type="button" data-admin-reload>Обновить панель</button></div>';
            var reloadButton = el.querySelector("[data-admin-reload]");
            if (reloadButton) reloadButton.addEventListener("click", function () { window.location.reload(); });
          }
          if (window.console && console.error) console.error("Раздел панели не открылся:", name, e);
        }
      }
      if (hasCap("server.diag")) safeMount("Обзор", panel("overview"), function () { mountOverview(panel("overview")); });
      if (hasCap("people.view")) safeMount("Люди", panel("people"), function () { mountPeople(panel("people")); });
      if (hasCap("cards.view") || hasCap("cards.issue")) safeMount("Карты в людях", panel("people"), function () { mountCardQueue(panel("people")); });
      if (hasCap("people.edit")) safeMount("Чат команды", panel("people"), function () { mountTeamChat(panel("people")); });
      if (hasCap("consents.review")) safeMount("Согласия", panel("people"), function () { mountConsentQueue(panel("people")); });
      if (hasCap("people.edit")) safeMount("Задачи", panel("people"), function () { mountTasksAdmin(panel("people")); });
      if (hasCap("posts.review")) safeMount("Материалы", panel("content"), function () { mountContent(panel("content")); });
      if (hasCap("portfolio.review")) safeMount("Портфолио", panel("content"), function () { mountPortfolioQueue(panel("content")); });
      if (hasCap("docs.view") || hasCap("docs.manage")) safeMount("Банк документов", panel("documents"), function () { mountDocumentsAdmin(panel("documents")); });
      if (hasCap("editorials.appoint")) safeMount("Редакции", panel("editorials"), function () { mountEditorialQueue(panel("editorials")); });
      if (hasCap("support.answer")) safeMount("Поддержка", panel("support"), function () { mountSupportQueue(panel("support")); });
      if (hasCap("mail.use")) safeMount("Почта", panel("mail"), function () { mountMailClient(panel("mail")); });
      if (hasCap("mail.manage")) safeMount("Настройки почты", panel("mail"), function () { mountMailSettings(panel("mail")); });
      if (hasCap("hiring.view")) safeMount("Сотрудники", panel("team"), function () { mountHiringAdmin(panel("team")); });
      if (hasCap("hiring.view") || hasCap("school.manage") || hasCap("school.teach") || hasCap("school.review")) safeMount("Медиашкола", panel("school"), function () { mountSchoolAdmin(panel("school")); });
      if (hasCap("site.manage")) safeMount("Сайт", panel("site"), function () { mountSite(panel("site")); });
      if (hasCap("server.diag")) safeMount("Сервер", panel("server"), function () { mountDiag(panel("server")); });

      try { buildAdminTabs(host, TABS); } catch (e) {
        if (window.console && console.error) console.error("Вкладки панели не собрались:", e);
      }
    }

    /* --- заявки на пресс-карту ---------------------------------------------- */
    /* --- портфолио авторов: работы вне сайта -------------------------------- */
    function mountDocumentsAdmin(host, person) {
      var old = $('[data-doc-vault-admin]', host);
      if (old) old.remove();
      var canManageDocs = Store.can(user, "docs.manage");
      var canViewDocs = Store.can(user, "docs.view");
      var section = document.createElement("section");
      section.className = "section wrap doc-vault-admin";
      section.setAttribute("style", "padding-top:8px");
      section.setAttribute("data-doc-vault-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Закрытый архив</span>' +
        (person ? "<h2>Документы участника</h2>" : "<h2>Банк документов</h2>") +
        '<p class="sec-head__text">Документы участника, PDF, загруженные по запросу, приложения и история выдачи. ' +
        "Открытие PDF позволяет прочитать и распечатать его в браузере; скачать можно отдельной кнопкой.</p></div>" +
        '<button class="btn btn--ghost btn--sm" type="button" data-doc-vault-refresh>Обновить</button></div>' +
        (canManageDocs ?
          '<details class="panel doc-vault-external"><summary>Зарегистрировать запрос внешней организации</summary>' +
          '<p class="form__note">Укажите участника, запросившую организацию/контакт и цель. Адрес для бумажной отправки здесь не задаётся.</p>' +
          '<div data-confirm-slot style="display:none"></div>' +
          '<form data-doc-external-form><div class="doc-vault-form-grid">' +
          '<label class="field"><span>Участник</span><select data-doc-external-user required><option value="">Загружаем список…</option></select></label>' +
          '<label class="field"><span>Организация или контакт</span><input type="text" data-doc-external-name maxlength="160" required></label>' +
          '<label class="field"><span>Почта (если передана)</span><input type="email" data-doc-external-email maxlength="200"></label>' +
          '<label class="field"><span>Вид документа</span><select data-doc-external-type><option value="authorship">Справка об авторстве</option>' +
          '<option value="press_card">Документ о пресс-карте</option><option value="school">Справка о медиашколе</option>' +
          '<option value="contract">Соглашение</option><option value="other">Другой документ</option></select></label>' +
          '</div><label class="field"><span>Что запросили</span><textarea data-doc-external-purpose rows="3" maxlength="800" required></textarea></label>' +
          '<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><button class="btn btn--accent btn--sm" type="submit">Создать заявку</button>' +
          '<span class="form__note" data-doc-external-status role="status"></span></div></form></details>' : "") +
        '<div class="doc-vault-summary" data-doc-vault-summary><p class="form__note">Загружаем данные…</p></div>' +
        '<label class="people-search doc-vault-search"><span>Поиск по участнику, номеру или названию</span>' +
        '<input type="search" data-doc-vault-search placeholder="Например: авторство или СК-СП"></label>' +
        '<div class="doc-vault-section"><div class="doc-vault-section__head"><h3>Запросы</h3>' +
        '<span class="form__note" data-doc-vault-request-count></span></div><div data-doc-vault-requests></div></div>' +
        '<div class="doc-vault-section"><div class="doc-vault-section__head"><h3>Документы</h3>' +
        '<span class="form__note" data-doc-vault-doc-count></span></div><div data-doc-vault-list></div></div>' +
        '<div data-confirm-slot style="display:none"></div>' +
        '<p class="form__note" data-doc-vault-status role="status" aria-live="polite"></p>';
      host.appendChild(section);

      var summaryEl = $("[data-doc-vault-summary]", section);
      var requestListEl = $("[data-doc-vault-requests]", section);
      var docListEl = $("[data-doc-vault-list]", section);
      var statusEl = $("[data-doc-vault-status]", section);
      var requestCountEl = $("[data-doc-vault-request-count]", section);
      var docCountEl = $("[data-doc-vault-doc-count]", section);
      var searchEl = $("[data-doc-vault-search]", section);
      var confirmSlots = $$('[data-confirm-slot]', section);
      var confirmSlot = confirmSlots.length ? confirmSlots[confirmSlots.length - 1] : null;
      var requests = [];
      var documents = [];

      function docStatus(doc) {
        var map = { issued: "В банке участника", pending_review: "Ждёт проверки редакцией",
          rejected: "Возвращён", revoked: "Отозван", expired: "Срок истёк", stored_scan: "Личное вложение", draft_form: "Неподписанная форма" };
        return map[doc.status] || doc.status || "Сохранён";
      }
      function requestStatus(req) {
        var map = { pending: "Новая", in_review: "В работе", issued: "Документ готов", rejected: "Отклонена" };
        return map[req.status] || req.status || "Неизвестно";
      }
      function requestMatches(req, q) {
        return !q || [req.userName, req.requesterName, req.requesterEmail, req.typeLabel, req.purpose, req.note, req.id]
          .join(" ").toLowerCase().indexOf(q) !== -1;
      }
      function documentMatches(doc, q) {
        return !q || [doc.ownerName, doc.title, doc.type, doc.docNumber, doc.registryNumber, doc.filename, doc.metadata && doc.metadata.formatLabel]
          .join(" ").toLowerCase().indexOf(q) !== -1;
      }
      function docFormat(doc) {
        if (doc.source === "private_upload") return (doc.metadata && doc.metadata.formatLabel) || "Загруженное вложение; формат не установлен";
        if (doc.mime === "application/pdf" && doc.ext === "pdf") return "PDF-документ (содержимое и контрольная сумма проверены)";
        if (doc.type === "press_card" && doc.source === "card_record") return "Запись пресс-карты; PDF ещё не сформирован";
        return "Формат не подтверждён";
      }
      function signerLine(doc) {
        var names = (doc.signers || []).map(function (signer) {
          return (signer.name || "Подписант") + (signer.method ? " · " + signer.method : "");
        });
        if (names.length) return names.join("; ");
        return doc.signatureTypeLabel || "Подписи не указаны";
      }
      function saveFile(file) {
        var url = URL.createObjectURL(file.blob);
        var a = document.createElement("a");
        a.href = url; a.download = file.filename || "document.pdf";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }
      function actionError(err, note, retry) {
        if (err && err.needConfirm) { askConfirm(confirmSlot, note || statusEl, retry); return true; }
        if (note) note.textContent = (err && err.message) || "Не удалось выполнить действие.";
        return false;
      }

      function renderRequest(req) {
        var ext = req.requesterType === "external";
        var canAct = canManageDocs && (req.status === "pending" || req.status === "in_review");
        var owner = req.userName ? '<b>' + esc(req.userName) + '</b>' : 'Участник';
        var requester = ext ? '<div class="doc-vault-meta"><b>Внешний запрос:</b> ' + esc(req.requesterName || "организация не указана") +
          (req.requesterEmail ? ' · ' + esc(req.requesterEmail) : "") + '</div>' : '<div class="doc-vault-meta">Запрос от участника</div>';
        var actions = "";
        if (canAct) {
          if (req.status === "pending") actions += '<button class="btn btn--sm" type="button" data-doc-request-start="' + esc(req.id) + '">Взять в работу</button>';
          if (req.status === "in_review" && req.type === "authorship")
            actions += '<button class="btn btn--sm btn--ghost" type="button" data-doc-request-generate="cert" data-request-id="' + esc(req.id) + '" data-user-id="' + esc(req.userId) + '">Сформировать справку</button>';
          if (req.status === "in_review" && req.type === "school" && Store.can(user, "school.manage"))
            actions += '<button class="btn btn--sm btn--ghost" type="button" data-doc-request-generate="school" data-request-id="' + esc(req.id) + '" data-user-id="' + esc(req.userId) + '">Сформировать справку школы</button>';
          if (req.status === "in_review" && req.type === "press_card" && (Store.can(user, "cards.issue") || Store.can(user, "docs.manage")))
            actions += '<button class="btn btn--sm btn--ghost" type="button" data-doc-request-generate="card" data-request-id="' + esc(req.id) + '">Сформировать PDF карты</button>';
          actions += '<button class="btn btn--sm btn--ghost" type="button" data-doc-request-reject="' + esc(req.id) + '">Отклонить</button>';
        }
        var upload = canAct && req.status === "in_review" ?
          '<div class="doc-vault-upload"><label>Название файла<input type="text" maxlength="160" data-doc-upload-title="' + esc(req.id) + '" value="' + esc(req.typeLabel || "Документ") + '"></label>' +
          '<label>PDF из запроса<input type="file" accept="application/pdf,.pdf" data-doc-upload-file="' + esc(req.id) + '"></label>' +
          '<button class="btn btn--sm btn--accent" type="button" data-doc-upload="' + esc(req.id) + '">Загрузить PDF на проверку</button></div>' : "";
        return '<article class="doc-vault-request"><div class="doc-vault-request__head"><div><span class="kicker">' + esc(req.typeLabel || "Документ") +
          '</span><h4>' + owner + '</h4></div><span class="status ' + (req.status === "issued" ? "status--pub" : req.status === "rejected" ? "status--rejected" : "status--pending") + '">' + esc(requestStatus(req)) + '</span></div>' +
          requester + '<p>' + esc(req.purpose || "") + '</p>' +
          (req.note ? '<p class="doc-vault-note">' + esc(req.note) + '</p>' : "") +
          '<div class="doc-vault-meta">Заявка ' + esc(req.id) + ' · ' + esc(fmtDate(req.createdAt)) + '</div>' +
          (actions ? '<div class="doc-vault-actions">' + actions + '</div>' : "") + upload +
          '<span class="form__note" data-doc-request-note="' + esc(req.id) + '"></span></article>';
      }

      function renderDocument(doc) {
        var statusClass = doc.status === "issued" ? "status--pub" : doc.status === "revoked" || doc.status === "rejected" || doc.status === "expired" ? "status--rejected" : "status--pending";
        var open = "";
        if (doc.fileUrl && doc.integrityStatus !== "integrity_error") {
          var openLabel = doc.mime === "application/pdf" && doc.ext === "pdf" ? "Открыть / печатать PDF" : "Открыть файл";
          open = '<a class="btn btn--sm" href="' + esc(doc.fileUrl) + '" target="_blank" rel="noopener">' + openLabel + '</a>' +
            (doc.downloadUrl ? '<a class="btn btn--sm btn--ghost" href="' + esc(doc.downloadUrl) + '">Скачать файл</a>' : "");
        } else if (doc.fileUrl) {
          open = '<span class="form__note is-error">Файл скрыт: контрольная сумма не совпадает.</span>';
        }
        if (doc.generateCardId && canViewDocs && Store.can(user, "cards.issue")) open += '<button class="btn btn--sm" type="button" data-doc-card-generate="' + esc(doc.generateCardId) + '">Сформировать PDF карты</button>';
        if (doc.verificationAvailable) open += '<a class="btn btn--sm btn--ghost" href="/verify">Проверить номер и код</a>';
        var reviewActions = "";
        if (canManageDocs && doc.status === "pending_review") {
          reviewActions = '<div class="doc-vault-review"><label>Комментарий редакции<input type="text" maxlength="800" data-doc-review-note="' + esc(doc.id) + '"></label>' +
            '<button class="btn btn--sm btn--accent" type="button" data-doc-review="approved" data-doc-id="' + esc(doc.id) + '">Проверено редакцией · опубликовать</button>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-doc-review="rejected" data-doc-id="' + esc(doc.id) + '">Вернуть</button></div>';
        }
        var revoke = canManageDocs && doc.status === "issued" ? '<button class="btn btn--sm btn--ghost" type="button" data-doc-revoke="' + esc(doc.id) + '">Отозвать</button>' : "";
        var owner = doc.ownerName ? '<span class="doc-vault-owner">' + esc(doc.ownerName) + '</span>' : "";
        var reviewNote = doc.reviewStatus === "reviewed"
          ? '<p class="doc-vault-caution">Просмотрено редакцией. Это не удостоверяет подлинность внешних подписей или юридическую силу файла.</p>' : "";
        return '<article class="doc-vault-card"><div class="doc-vault-card__head"><div><span class="kicker">' + esc(doc.type || "Документ") + '</span>' +
          '<h4>' + esc(doc.title || "Документ") + '</h4></div><span class="status ' + statusClass + '">' + esc(docStatus(doc)) + '</span></div>' +
          (owner ? '<div class="doc-vault-meta">' + owner + '</div>' : "") +
          '<div class="doc-vault-meta">' + esc(doc.filename || doc.docNumber || "Файл") + ' · ' + esc(fmtDate(doc.createdAt)) + '</div>' +
          (doc.expiresAt ? '<p class="doc-vault-meta">Срок действия до: ' + esc(fmtDate(doc.expiresAt)) + '</p>' : "") +
          '<p class="doc-vault-format">Формат: <b>' + esc(docFormat(doc)) + '</b></p>' +
          '<p class="doc-vault-meta">Подписание: ' + esc(signerLine(doc)) + '</p>' +
          '<p class="doc-vault-meta">Целостность файла: ' + esc(doc.integrityStatus === "file_unchanged" ? "совпадает с контрольной суммой" : doc.integrityStatus === "integrity_error" ? "ошибка — файл не открывайте" : doc.integrityStatus || "не проверена") + '</p>' +
          (doc.registryNumber ? '<p class="doc-vault-meta">Внутренний номер записи: ' + esc(doc.registryNumber) + '</p>' : "") +
          (doc.docNumber ? '<p class="doc-vault-meta">Номер документа: ' + esc(doc.docNumber) + '</p>' : '<p class="doc-vault-meta">Вложение не является выданным документом проекта.</p>') + reviewNote +
          '<div class="doc-vault-actions">' + open + revoke + '</div>' + reviewActions +
          (doc.reviewNote ? '<p class="doc-vault-note">Комментарий: ' + esc(doc.reviewNote) + '</p>' : "") +
          (doc.revocationReason ? '<p class="doc-vault-note">Основание отзыва: ' + esc(doc.revocationReason) + '</p>' : "") +
          '</article>';
      }

      function render() {
        var q = (searchEl.value || "").trim().toLowerCase();
        var filteredRequests = requests.filter(function (req) { return requestMatches(req, q); });
        var filteredDocs = documents.filter(function (doc) { return documentMatches(doc, q); });
        var waiting = requests.filter(function (req) { return req.status === "pending" || req.status === "in_review"; }).length;
        summaryEl.innerHTML = '<div class="diag"><div class="diag__row"><span>Документов и вложений</span><b>' + documents.length + '</b></div>' +
          '<div class="diag__row"><span>Незакрытых запросов</span><b>' + waiting + '</b></div>' +
          '<div class="diag__row"><span>Права чтения</span><b>' + (canViewDocs ? "есть · docs.view" : "ограничены · только очередь заявок") + '</b></div></div>' +
          (!canViewDocs ? '<p class="form__note">Для чтения и печати PDF запросите отдельное серверное право docs.view. Одна роль docs.manage этого не заменяет.</p>' : "");
        requestCountEl.textContent = filteredRequests.length + ' из ' + requests.length;
        docCountEl.textContent = filteredDocs.length + ' из ' + documents.length;
        requestListEl.innerHTML = filteredRequests.length ? filteredRequests.map(renderRequest).join("")
          : '<div class="empty"><h3>Запросов нет</h3><p>Запросы участников и внешних организаций появятся здесь.</p></div>';
        docListEl.innerHTML = (canViewDocs || canManageDocs) ? (filteredDocs.length ? filteredDocs.map(renderDocument).join("")
          : '<div class="empty"><h3>' + (canViewDocs ? 'Документов пока нет' : 'PDF на проверке нет') + '</h3><p>' +
            (canViewDocs ? 'Выданные PDF и личные вложения появятся в банке.' : 'При docs.manage без docs.view показываем только загруженные PDF, ожидающие редакционного решения.') + '</p></div>')
          : '<div class="empty"><h3>Чтение файлов не разрешено</h3><p>Банк не покажет содержимое без docs.view.</p></div>';
        bindActions();
      }

      function runRequestReview(id, status) {
        var noteEl = $('[data-doc-request-note="' + id + '"]', section);
        var note = "";
        if (status === "rejected") {
          note = window.prompt("Причина отказа или возврата:", "");
          if (note === null) return;
          note = note.trim();
          if (note.length < 5) { if (noteEl) noteEl.textContent = "Нужно основание не короче 5 символов."; return; }
        }
        function send() {
          Store.documentRequestReview(id, status, note).then(function () { load(); }, function (err) {
            if (!actionError(err, noteEl, send)) return;
          });
        }
        send();
      }

      function generateForRequest(btn) {
        var kind = btn.getAttribute("data-doc-request-generate");
        var requestId = btn.getAttribute("data-request-id") || "";
        var userId = btn.getAttribute("data-user-id") || "";
        var cardId = btn.getAttribute("data-card-id") || "";
        var note = $('[data-doc-request-note="' + requestId + '"]', section);
        var task = kind === "cert" ? Store.personCertPdf(userId, requestId)
          : kind === "school" ? Store.schoolGraduationPdf(userId, requestId)
            : kind === "card" ? Store.cardPdf(cardId, requestId) : null;
        if (!task) return;
        btn.disabled = true;
        if (note) note.textContent = "Формируем и сохраняем PDF в банке…";
        task.then(function (file) { btn.disabled = false; saveFile(file); load(); }, function (err) {
          btn.disabled = false;
          if (!actionError(err, note, function () { generateForRequest(btn); })) return;
        });
      }

      function bindActions() {
        $$('[data-doc-request-start]', section).forEach(function (btn) {
          btn.addEventListener("click", function () { runRequestReview(btn.getAttribute("data-doc-request-start"), "in_review"); });
        });
        $$('[data-doc-request-reject]', section).forEach(function (btn) {
          btn.addEventListener("click", function () { runRequestReview(btn.getAttribute("data-doc-request-reject"), "rejected"); });
        });
        $$('[data-doc-request-generate]', section).forEach(function (btn) {
          btn.addEventListener("click", function () { generateForRequest(btn); });
        });
        $$('[data-doc-upload]', section).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var requestId = btn.getAttribute("data-doc-upload");
            var request = requests.filter(function (item) { return item.id === requestId; })[0];
            var fileEl = $('[data-doc-upload-file="' + requestId + '"]', section);
            var titleEl = $('[data-doc-upload-title="' + requestId + '"]', section);
            var note = $('[data-doc-request-note="' + requestId + '"]', section);
            var file = fileEl && fileEl.files && fileEl.files[0];
            if (!request || !file) { if (note) note.textContent = "Выберите PDF-файл."; return; }
            if (file.size > 5.2 * 1024 * 1024) { if (note) note.textContent = "PDF должен быть не больше 5,2 МБ."; return; }
            if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name || "")) { if (note) note.textContent = "Выберите PDF. Фото/скан не принимается как официальный PDF-документ."; return; }
            btn.disabled = true;
            if (note) note.textContent = "Читаем содержимое файла…";
            fileToDataUrl(file).then(function (data) {
              function send() {
                Store.documentUpload({ userId: request.userId, type: request.type || "other",
                  title: (titleEl && titleEl.value.trim()) || request.typeLabel || "Документ",
                  description: request.purpose || "", requestId: request.id, data: data
                }).then(function () { btn.disabled = false; if (fileEl) fileEl.value = ""; if (note) note.textContent = "PDF в закрытом банке; ожидает проверки редакцией."; load(); }, function (err) {
                  btn.disabled = false;
                  if (!actionError(err, note, send)) return;
                });
              }
              send();
            }, function (err) { btn.disabled = false; if (note) note.textContent = (err && err.message) || "Не удалось прочитать PDF."; });
          });
        });
        $$('[data-doc-review]', section).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-doc-id");
            var decision = btn.getAttribute("data-doc-review");
            var note = $('[data-doc-review-note="' + id + '"]', section);
            var message = note ? note.value.trim() : "";
            if (decision === "rejected" && message.length < 5) { if (statusEl) statusEl.textContent = "Для возврата укажите замечание не короче 5 символов."; return; }
            function send() {
              btn.disabled = true;
              Store.documentReview(id, decision, message).then(function () { load(); }, function (err) {
                btn.disabled = false;
                if (!actionError(err, statusEl, send)) return;
              });
            }
            send();
          });
        });
        $$('[data-doc-revoke]', section).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-doc-revoke");
            var reason = window.prompt("Основание отзыва:", "");
            if (reason === null) return;
            if (reason.trim().length < 5) { statusEl.textContent = "Укажите основание не короче 5 символов."; return; }
            function send() {
              Store.documentRevoke(id, reason.trim()).then(function () { load(); }, function (err) {
                if (!actionError(err, statusEl, send)) return;
              });
            }
            send();
          });
        });
        $$('[data-doc-card-generate]', section).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var cardId = btn.getAttribute("data-doc-card-generate");
            btn.disabled = true;
            Store.cardPdf(cardId).then(function (file) { btn.disabled = false; saveFile(file); load(); }, function (err) {
              btn.disabled = false; statusEl.textContent = (err && err.message) || "PDF карты не сформирован.";
            });
          });
        });
      }

      function load() {
        statusEl.textContent = "Обновляем банк…";
        var result = canManageDocs ? Store.documentRequestQueue() : Store.documentBank();
        result.then(function (res) {
          requests = res.requests || [];
          documents = res.documents || [];
          if (person) {
            requests = requests.filter(function (item) { return String(item.userId) === String(person.id); });
            documents = documents.filter(function (item) { return String(item.ownerId) === String(person.id); });
          }
          statusEl.textContent = "Обновлено. PDF-файлы и фотографии различаются по содержимому; редакционный просмотр внешнего PDF не удостоверяет подпись.";
          render();
          var pending = requests.filter(function (req) { return req.status === "pending" || req.status === "in_review"; }).length;
          if (!person) setAdminBadges({ documents: pending });
        }, function (err) {
          statusEl.textContent = (err && err.message) || "Не удалось загрузить банк документов.";
          requestListEl.innerHTML = ""; docListEl.innerHTML = "";
        });
      }

      var refresh = $('[data-doc-vault-refresh]', section);
      if (refresh) refresh.addEventListener("click", load);
      if (searchEl) searchEl.addEventListener("input", render);
      var extForm = $('[data-doc-external-form]', section);
      if (extForm) {
        var userSelect = $('[data-doc-external-user]', extForm);
        if (person) {
          userSelect.innerHTML = '<option value="' + esc(person.id) + '">' + esc(person.name || "Участник") + '</option>';
        } else if (Store.usersList) Store.usersList().then(function (res) {
          var users = res && res.users || [];
          userSelect.innerHTML = '<option value="">— выберите участника —</option>' + users.map(function (item) {
            return '<option value="' + esc(item.id) + '">' + esc(item.name || "Участник") + ' · ' + esc(item.email || "") + '</option>';
          }).join("");
        }, function () { userSelect.innerHTML = '<option value="">Список недоступен — проверьте право people.view</option>'; });
        extForm.addEventListener("submit", function (event) {
          event.preventDefault();
          var extStatus = $('[data-doc-external-status]', extForm);
          var payload = {
            userId: userSelect.value,
            requesterName: $('[data-doc-external-name]', extForm).value.trim(),
            requesterEmail: $('[data-doc-external-email]', extForm).value.trim(),
            type: $('[data-doc-external-type]', extForm).value,
            purpose: $('[data-doc-external-purpose]', extForm).value.trim(),
          };
          function send() {
            Store.documentRequestExternal(payload).then(function () { extForm.reset(); if (person) userSelect.value = String(person.id); if (extStatus) extStatus.textContent = "Запрос добавлен в очередь."; load(); }, function (err) {
              if (!actionError(err, extStatus, send)) return;
            });
          }
          send();
        });
      }
      load();
    }

    function mountPortfolioQueue(host) {
      var old = $("[data-portfolio-queue]");
      if (old) old.remove();
      if (!Store.portfolioQueue) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-portfolio-queue", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Портфолио</span>' +
        "<h2>Работы авторов вне сайта</h2>" +
        '<p class="sec-head__text">Автор присылает свои материалы — фото, видео, аудио. ' +
        "Комиссия решает, интересна ли работа, сколько баллов дать и показывать ли её на " +
        "странице аккаунта.</p></div></div>" +
        '<div class="panel"><div class="row" style="align-items:flex-end">' +
        '<div data-confirm-slot style="display:none"></div>' +
        '<button class="btn btn--sm" type="button" data-pf-load>Показать работы</button></div>' +
        '<p class="form__note" data-pf-status></p></div><div data-pf-list></div>';
      host.appendChild(section);

            var statusEl = $("[data-pf-status]", section);
      var listEl = $("[data-pf-list]", section);
      var slotEl = $("[data-confirm-slot]", section);

      function row(item) {
        var badge =
          item.status === "approved"
            ? '<span class="status status--pub">одобрено · +' + (item.points || 0) + "</span>"
            : item.status === "rejected"
              ? '<span class="status status--rejected">не принято</span>'
              : '<span class="status status--pending">на рассмотрении</span>';
        var files = (item.files || [])
          .map(function (u) {
            var isImage = /\.(jpg|jpeg|png|webp)$/i.test(u);
            return isImage
              ? '<a class="portfolio-thumb" href="' + esc(u) + '" target="_blank" rel="noopener">' +
                '<img src="' + esc(u) + '" alt=""></a>'
              : '<a class="btn btn--sm btn--ghost" href="' + esc(u) + '" target="_blank" rel="noopener">' +
                "Открыть файл</a>";
          })
          .join("");
        return (
          '<div class="admin-review"><div class="admin-review__top"><b>' + esc(item.title || "Работа") +
          "</b>" + badge + "</div>" +
          '<div class="admin-review__meta">' + esc(item.name || "Автор") + " · " +
          esc(fmtDate(item.createdAt)) + " · " +
          (item.publish ? "хочет на страницу аккаунта" : "только для баллов") + "</div>" +
          '<p class="admin-review__excerpt">' + esc(item.about || "") + "</p>" +
          '<div class="portfolio-row__files" style="margin:10px 0">' + files + "</div>" +
          (item.status === "pending"
            ? '<div class="admin-review__actions">' +
              '<input class="admin-review__note" type="text" placeholder="Основание (обязательно для отказа)" ' +
              'data-pf-note="' + esc(item.id) + '">' +
              '<input class="admin-review__points" type="number" min="0" max="50" value="5" ' +
              'data-pf-points="' + esc(item.id) + '" aria-label="Баллы">' +
              '<button class="btn btn--sm" type="button" data-pf-approve="' + esc(item.id) + '">Одобрить</button>' +
              '<button class="btn btn--sm btn--ghost" type="button" data-pf-reject="' + esc(item.id) + '">Отклонить</button>' +
              "</div>"
            : item.note
              ? '<p class="admin-review__excerpt">Основание: ' + esc(item.note) + "</p>"
              : "") +
          "</div>"
        );
      }

      function load() {
        statusEl.textContent = "Загружаем…";
        Store.portfolioQueue().then(function (res) {
          if (!res || !res.ok) {
            statusEl.textContent = (res && res.error) || "Сервер не ответил.";
            return;
          }
          var list = res.items || [];
          var waiting = list.filter(function (i) { return i.status === "pending"; }).length;
          statusEl.textContent = "Работ всего: " + list.length + ", ждут решения: " + waiting + ".";
          listEl.innerHTML = list.length
            ? list.map(row).join("")
            : '<div class="empty"><h3>Работ пока нет</h3><p>Автор добавляет их в кабинете кнопкой ' +
              "«Добавить свои материалы».</p></div>";

          $$("[data-pf-approve], [data-pf-reject]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var approve = btn.hasAttribute("data-pf-approve");
              var id = btn.getAttribute("data-pf-approve") || btn.getAttribute("data-pf-reject");
              var noteEl = $('[data-pf-note="' + id + '"]', listEl);
              var pointsEl = $('[data-pf-points="' + id + '"]', listEl);
              var note = noteEl ? noteEl.value.trim() : "";
              if (!approve && note.length < 5) {
                statusEl.textContent = "Чтобы отклонить, напишите основание.";
                return;
              }
              function sendReview() {
                btn.disabled = true;
                Store.portfolioReview(id, approve ? "approved" : "rejected", note,
                  pointsEl ? Number(pointsEl.value) || 0 : 5
                ).then(function (r) {
                  btn.disabled = false;
                  if (r && r.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                  if (!r || !r.ok) {
                    statusEl.textContent = (r && r.error) || "Не удалось сохранить решение.";
                    return;
                  }
                  load();
                }, function (err) {
                  btn.disabled = false;
                  if (err && err.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                  statusEl.textContent = (err && err.message) || "Не удалось сохранить решение.";
                });
              }
              sendReview();
            });
          });
        }, function (err) {
          statusEl.textContent = (err && err.message) || "Не удалось загрузить работы.";
          listEl.innerHTML = "";
        });
      }

      $("[data-pf-load]", section).addEventListener("click", load);
      load();
    }

    /* --- согласия на обработку ПД: проверка сканов ------------------------- */
    /* Обзор: одна цифра на каждый раздел и быстрые переходы. */
    /* «Пульт редакции»: что ждёт решения, последние действия и быстрые переходы.
       Одна страница вместо семи — редакция видит всю работу сразу. */
    function mountOverview(host) {
      var old = $("[data-admin-overview]");
      if (old) old.remove();

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-admin-overview", "");
      section.setAttribute("data-admin-block", "overview");
      var today = new Date().toLocaleDateString("ru-RU", {
        weekday: "long", day: "numeric", month: "long",
      });
      section.innerHTML =
        '<div class="pulse-head"><div><span class="kicker">Пульт редакции</span>' +
        "<h2>Здравствуйте, " + esc(user.name) + "</h2>" +
        '<p class="pulse-head__date">' + esc(today) + " · " + esc(user.access || "Пользователь") + "</p></div>" +
        '<div class="pulse-head__actions">' +
        '<button class="btn btn--ghost btn--sm" type="button" data-go-tab="server">Проверить сервер</button>' +
        '<a class="btn btn--accent btn--sm" href="/editorial-admin">Пульт редакций</a>' +
        '<button class="btn btn--sm" type="button" data-maint-toggle>Режим работ…</button>' +
        "</div></div>" +
        '<div class="overview" data-overview-cards><p class="form__note">Считаем…</p></div>' +
        '<div class="pulse-cols">' +
        '<div class="pulse-card"><div class="pulse-card__head"><span class="kicker">Требуют решения</span>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-pulse-refresh>Обновить</button></div>' +
        '<div data-pulse-queues><p class="form__note">Загружаем очереди…</p></div></div>' +
        '<div class="pulse-card"><div class="pulse-card__head"><span class="kicker">Последние действия</span></div>' +
        '<div data-pulse-audit><p class="form__note">Загружаем журнал…</p></div></div>' +
        "</div>" +
        '<div class="pulse-card" data-activity-card style="margin-top:22px"><div class="pulse-card__head">' +
        '<span class="kicker">Активность набора</span>' +
        '<select data-activity-cohort aria-label="Набор" style="max-width:240px"></select></div>' +
        '<div data-activity-chart><p class="form__note">Загружаем график…</p></div></div>' +
        '<div class="pulse-card" data-owner-governance hidden style="margin-top:22px">' +
        '<div class="pulse-card__head"><span class="kicker" data-owner-governance-title>Управление редакциями</span>' +
        '<a class="btn btn--accent btn--sm" href="/editorial-admin">Открыть пульт</a></div>' +
        '<div data-owner-governance-body><p class="form__note">Загружаем состояния редакций…</p></div></div>';
      host.appendChild(section);

      var cards = $("[data-overview-cards]", section);
      var queuesEl = $("[data-pulse-queues]", section);
      var auditEl = $("[data-pulse-audit]", section);
      var activityEl = $("[data-activity-chart]", section);
      var activitySel = $("[data-activity-cohort]", section);
      var governanceCard = $("[data-owner-governance]", section);
      var governanceBody = $("[data-owner-governance-body]", section);
      var governanceTitle = $("[data-owner-governance-title]", section);
      if (governanceCard && hasCap("editorials.appoint") && Store.editorialControlList) {
        governanceCard.hidden = false;
        if (Store.can(user, "*")) governanceTitle.textContent = "Пульт владельца · редакции";
        Store.editorialControlList().then(function (res) {
          var rows = (res && res.editorials) || [];
          if (!rows.length) {
            governanceBody.innerHTML = '<p class="form__note">Редакций пока нет. Создайте первую на странице редакционного управления.</p>';
            return;
          }
          var pending = 0, elections = 0, appeals = 0;
          rows.forEach(function (ed) {
            pending += Number(ed.pendingMaterials) || 0;
            elections += Number(ed.activeElections) || 0;
            appeals += Number(ed.appeals) || 0;
          });
          governanceBody.innerHTML =
            '<div class="pulse-governance__stats"><div class="pulse-governance__stat"><b>' + rows.length + '</b><span>редакций</span></div>' +
            '<div class="pulse-governance__stat"><b>' + pending + '</b><span>материалов на согласовании</span></div>' +
            '<div class="pulse-governance__stat"><b>' + elections + '</b><span>идущих выборов</span></div>' +
            '<div class="pulse-governance__stat"><b>' + appeals + '</b><span>апелляций по вето</span></div></div>' +
            '<div class="pulse-audit pulse-governance__list">' + rows.slice(0, 5).map(function (ed) {
              return '<div class="pulse-audit__row"><b>' + esc(ed.name) + ' · ' + esc(ed.region) + '</b><span>материалы ' +
                (Number(ed.pendingMaterials) || 0) + ' · выборы ' + (Number(ed.activeElections) || 0) +
                ' · апелляции ' + (Number(ed.appeals) || 0) + '</span></div>';
            }).join("") + '</div>';
        }, function (err) {
          governanceBody.innerHTML = '<p class="form__note is-error">' + esc((err && err.message) || "Не удалось получить сводку редакций.") + '</p>';
        });
      }

      function tile(tab, label, value, hint) {
        return '<button class="overview__tile" type="button" data-go-tab="' + tab + '">' +
          "<b>" + esc(String(value)) + "</b><span>" + esc(label) + "</span>" +
          (hint ? "<small>" + esc(hint) + "</small>" : "") + "</button>";
      }

      function queueRow(tab, icon, label, count, hint) {
        var n = Number(count) || 0;
        return '<div class="pulse-row' + (n ? "" : " is-empty") + '">' +
          '<span class="pulse-row__icon">' + (ICONS[icon] || "") + "</span>" +
          '<span class="pulse-row__text"><b>' + esc(label) + "</b>" +
          (hint ? "<small>" + esc(hint) + "</small>" : "") + "</span>" +
          '<span class="pulse-row__count">' + n + "</span>" +
          '<button class="btn btn--ghost btn--sm" type="button" data-go-tab="' + tab + '">' +
          (n ? "Разобрать" : "Открыть") + "</button></div>";
      }

      function goTabs() {
        $$("[data-go-tab]", section).forEach(function (b) {
          b.addEventListener("click", function () {
            var navBtn = $('[data-admin-tab="' + b.getAttribute("data-go-tab") + '"]');
            if (navBtn) navBtn.click();
          });
        });
      }

      /* Активность набора: сдачи работ, проверки и тесты по неделям — из данных сервера. */
      function drawActivityChart(weeks, cohortName) {
        if (!activityEl) return;
        if (!weeks || !weeks.length) {
          activityEl.innerHTML = '<p class="form__note">Данных пока нет.</p>';
          return;
        }
        var max = 1;
        weeks.forEach(function (w) { max = Math.max(max, w.sent + w.quizzes, w.reviewed); });
        var sum = function (key) {
          return weeks.reduce(function (a, w) { return a + (Number(w[key]) || 0); }, 0);
        };
        var cols = weeks.map(function (w, i) {
          var bar = function (v, title, color) {
            var h = Math.max(2, Math.round(((Number(v) || 0) / max) * 120));
            return '<span title="' + esc(title + ": " + v) + '" style="display:inline-block;width:10px;height:' +
              h + "px;margin:0 1px;background:" + color + (Number(v) || 0 ? "" : ";opacity:.25") + '"></span>';
          };
          var last = i === weeks.length - 1;
          return '<div style="display:flex;flex-direction:column;align-items:center;gap:4px">' +
            '<div style="display:flex;align-items:flex-end;height:124px">' +
            bar(w.sent, "сдано работ", "var(--accent, #f60)") +
            bar(w.reviewed, "проверено работ", "var(--ok, #2e7d32)") +
            bar(w.quizzes, "тестов сдано", "#7c6bd6") + "</div>" +
            "<small" + (last ? ' style="font-weight:700"' : "") + ">" +
            esc(String(w.start).slice(8, 10) + "." + String(w.start).slice(5, 7)) + "</small></div>";
        }).join("");
        activityEl.innerHTML =
          "<p class=\"form__note\">Недели набора «" + esc(cohortName || "") + "»: сдано " + sum("sent") +
          " · проверено " + sum("reviewed") + " · тестов " + sum("quizzes") +
          ". Столбики: сдано / проверено / тесты, наведите для цифр.</p>" +
          '<div style="display:flex;gap:6px;align-items:flex-end;overflow-x:auto;padding:6px 0">' + cols + "</div>";
      }
      function loadActivity() {
        if (!Store.schoolActivity) return;
        Store.schoolCohorts().then(function (res) {
          if (!activitySel) return;
          var list = (res && res.cohorts) || [];
          activitySel.innerHTML = list.map(function (c) {
            return '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.open ? " · приём открыт" : "") + "</option>";
          }).join("");
          if (!list.length) {
            activityEl.innerHTML = '<p class="form__note">Наборов пока нет — график появится, как только создадите первый.</p>';
            return;
          }
          var id = activitySel.value || list[0].id;
          var name = (list.filter(function (c) { return c.id === id; })[0] || {}).name || "";
          Store.schoolActivity(id).then(function (a) {
            drawActivityChart(a && a.weeks ? a.weeks : [], name);
          }, function (err) {
            activityEl.innerHTML = '<p class="form__note is-error">' + esc((err && err.message) || "График не собрался.") + "</p>";
          });
        }, function () {
          if (activityEl) activityEl.innerHTML = '<p class="form__note">Наборы не загрузились — график недоступен.</p>';
        });
      }
      if (activitySel) activitySel.addEventListener("change", loadActivity);
      loadActivity();

      function load() {
        Store.diag().then(function (d) {
          if (!d) {
            cards.innerHTML = '<p class="form__note">Сервер не отвечает — проверьте блок «Сервер».</p>';
            queuesEl.innerHTML = "";
            return;
          }
          (Store.usersList ? Store.usersList() : Promise.resolve({ users: [] })).then(function (res) {
            var people = res.users || [];
            var staff = people.filter(function (u) {
              return u.access && u.access !== "Пользователь";
            }).length;
            cards.innerHTML =
              tile("people", "участников", people.length, staff + " со служебной ролью") +
              tile("editorials", "редакций", d.editorials || 0, "в регионах") +
              tile("content", "материалов", d.posts || 0, "на сайте") +
              tile("cards", "заявок на карту", d.cards_pending || 0, "ждут решения") +
              tile("support", "обращений", d.support_open || 0, "открыты") +
              tile("team", "заявок на работу", d.hiring_open || 0, "ждут решения") +
              tile("school", "заявок в школу", d.school_open || 0, "ждут решения") +
              tile("doc", "работ школы", d.school_subs_pending || 0, "на проверке");

            var rows = [];
            var badges = {};
            var jobs = [];

            function addJob(cap, run, build) {
              if (!hasCap(cap)) return;
              jobs.push(Promise.resolve().then(run).then(build, function () { return null; }));
            }

            addJob("posts.review", function () { return Store.apiPendingQueue(); }, function (items) {
              var n = (items || []).length;
              badges.content = n;
              rows.push(queueRow("content", "doc", "Материалы на проверке", n, "публикация или возврат на правки"));
            });
            addJob("portfolio.review", function () { return Store.portfolioQueue(); }, function (res) {
              var n = ((res && res.items) || []).filter(function (i) { return i.status === "pending"; }).length;
              rows.push(queueRow("content", "star", "Работы в портфолио", n, "оценка и баллы авторам"));
            });
            addJob("consents.review", function () { return Store.consentQueue(""); }, function (res) {
              var n = ((res && res.consents) || []).filter(function (c) { return c.status === "pending"; }).length;
              rows.push(queueRow("people", "shield", "Согласия на проверку", n, "обработка и распространение ПД"));
            });
            if (hasCap("cards.view") || hasCap("cards.issue")) {
              badges.cards = d.cards_pending || 0;
              rows.push(queueRow("cards", "card", "Заявки на пресс-карту", d.cards_pending || 0, "одобрение и передача"));
            }
            if (hasCap("support.answer") || hasCap("mail.use")) {
              badges.support = d.support_open || 0;
              rows.push(queueRow("support", "inbox", "Обращения в поддержку", d.support_open || 0, "ответы и почта"));
            }
            if (hasCap("hiring.view")) {
              badges.hiring = d.hiring_open || 0;
              rows.push(queueRow("team", "mail", "Заявки на работу", d.hiring_open || 0, "сотрудники"));
            }
            if (hasCap("hiring.view") || hasCap("school.manage") || hasCap("school.teach") || hasCap("school.review")) {
              badges.school = d.school_open || 0;
              if (hasCap("hiring.view") || hasCap("school.manage")) {
                rows.push(queueRow("school", "school", "Заявки в медиашколу", d.school_open || 0, "обучение авторов"));
              }
              if (hasCap("school.manage") || hasCap("school.review")) {
                rows.push(queueRow("school", "doc", "Работы медиашколы на проверке", d.school_subs_pending || 0,
                  "разбор и баллы — вкладка «Медиашкола»"));
              }
            }
            if (hasCap("people.view")) {
              rows.push(queueRow("people", "users", "Почты ждут подтверждения", d.pending_email || 0, "аккаунты без верификации"));
            }

            Promise.all(jobs).then(function () {
              setAdminBadges(badges);
              queuesEl.innerHTML = rows.length
                ? rows.join("")
                : '<p class="form__note">У вас нет очередей: все разделы, к которым есть доступ, пусты.</p>';
              goTabs();
            });

            var maintBtn = $("[data-maint-toggle]", section);
            if (maintBtn) {
              maintBtn.textContent = d.maintenance ? "Снять режим работ" : "Режим работ…";
              maintBtn.classList.toggle("btn--accent", !!d.maintenance);
              maintBtn.classList.toggle("btn--ghost", !d.maintenance);
              maintBtn.addEventListener("click", function () {
                var next = !d.maintenance;
                if (next && !window.confirm("Закрыть сайт для посетителей? Редакция продолжит работать в панели.")) return;
                maintBtn.disabled = true;
                Store.siteStatus().then(function (site) {
                  return Store.siteSave({
                    maintenance: next,
                    noticeOn: !!(site && site.noticeOn),
                    notice: (site && site.notice) || "",
                  });
                }).then(function () {
                  window.location.reload();
                }, function (err) {
                  maintBtn.disabled = false;
                  maintBtn.textContent = (err && err.message) || "Не сохранилось.";
                });
              });
            }
          });
        }, function () {
          cards.innerHTML = '<p class="form__note">Не удалось получить сводку.</p>';
        });

        if (Store.adminLog) {
          var auditAll = [];
          var auditFilter = "all";
          var AUDIT_CHIPS = [
            ["all", "Все"], ["posts", "Материалы"], ["cards", "Карты"], ["consents", "Согласия"],
            ["people", "Команда и школа"], ["site", "Почта и сайт"],
          ];
          function auditKind(action) {
            action = String(action || "").toLowerCase();
            if (/card|карт/.test(action)) return "cards";
            if (/consent|соглас/.test(action)) return "consents";
            if (/hiring|school|медиашкол|приём|команд|сотрудник|редакц/.test(action)) return "people";
            if (/mail|почт|site|сайт|support|поддержк|status|вход/.test(action)) return "site";
            return "posts";
          }
          function drawAudit() {
            var rows = auditAll.filter(function (e) {
              return auditFilter === "all" || auditKind(e.action) === auditFilter;
            }).slice(0, 8);
            auditEl.innerHTML =
              '<div class="audit-chips">' + AUDIT_CHIPS.map(function (c) {
                return '<button class="chip-sm' + (auditFilter === c[0] ? " is-on" : "") +
                  '" type="button" data-audit-chip="' + c[0] + '">' + c[1] + "</button>";
              }).join("") + "</div>" +
              (rows.length
                ? rows.map(function (e) {
                    return '<div class="pulse-audit__row"><span>' + esc(fmtWhen(e.at)) + " · " + esc(e.who) +
                      "</span><b>" + esc(auditActionLabel(e.action)) + (e.details ? " — " + esc(e.details) : "") + "</b></div>";
                  }).join("")
                : '<p class="form__note">В этой категории действий пока нет.</p>');
            $$("[data-audit-chip]", auditEl).forEach(function (b) {
              b.addEventListener("click", function () {
                auditFilter = b.getAttribute("data-audit-chip");
                drawAudit();
              });
            });
          }
          Store.adminLog().then(function (res) {
            auditAll = ((res && res.entries) || []).slice(0, 60);
            drawAudit();
          }, function () {
            auditEl.innerHTML = '<p class="form__note">Журнал недоступен.</p>';
          });
        } else {
          auditEl.innerHTML = '<p class="form__note">Журнал недоступен.</p>';
        }
      }

      var refreshBtn = $("[data-pulse-refresh]", section);
      if (refreshBtn) refreshBtn.addEventListener("click", load);
      load();
    }

    /* Материалы: очередь и решения на сервере, с подтверждением кодом. */
    function mountContent(host) {
      var old = $("[data-admin-content]");
      if (old) old.remove();
      if (!Store.apiPendingQueue) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-admin-content", "");
      section.setAttribute("data-admin-block", "content");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Материалы</span>' +
        "<h2>Очередь публикаций</h2>" +
        '<p class="sec-head__text">Материалы приходят с сервера: их видно с любого устройства. ' +
        "Решение принимает редакция; для возврата на правки нужно замечание автору.</p></div></div>" +
        '<div class="panel"><div data-confirm-slot style="display:none"></div>' +
        '<p class="form__note" data-content-status>Загружаем очередь…</p></div>' +
        '<div data-admin-content-list></div>';
      host.appendChild(section);

      var listEl = $("[data-admin-content-list]", section);
      var statusEl = $("[data-content-status]", section);
      var slotEl = $("[data-confirm-slot]", section);

      function row(p) {
        var body = Array.isArray(p.body) ? p.body.join("\n\n") : String(p.body || "");
        return (
          '<div class="admin-review" data-review-row="' + esc(p.id) + '">' +
          '<div class="admin-review__top"><b>' + esc(p.title) + "</b>" +
          '<span class="status status--pending">на проверке</span></div>' +
          '<div class="admin-review__meta">' + esc(p.authorName || "Автор") + " · " + esc(p.format || "") +
          " · " + esc(regionName(p.region) || "регион не выбран") + " · " + esc(fmtDate(p.date)) +
          (p.authorId
            ? ' · <button class="btn btn--ghost btn--sm" type="button" data-author-open="' + esc(p.authorId) +
              '" style="padding:1px 8px;font-size:12px">Карточка автора</button>' : "") +
          "</div>" +
          (p.previousNote
            ? '<p class="form__note">Прошлый возврат (' + esc(fmtDate(p.previousReviewedAt || "")) + "): " +
              esc(p.previousNote) + "</p>" : "") +
          '<p class="admin-review__excerpt">' + esc(p.excerpt || "") + "</p>" +
          (body ? '<details class="admin-review__text"><summary>Читать материал</summary><div>' +
            body.split(/\n{2,}/).map(function (par) { return "<p>" + esc(par) + "</p>"; }).join("") +
            "</div></details>" : "") +
          '<div class="admin-review__actions">' +
          '<input class="admin-review__note" type="text" placeholder="Замечание автору (обязательно для возврата)" data-note="' + esc(p.id) + '">' +
          '<button class="btn btn--sm" type="button" data-approve="' + esc(p.id) + '">Опубликовать</button>' +
          '<button class="btn btn--sm btn--ghost" type="button" data-reject="' + esc(p.id) + '">Вернуть на правки</button>' +
          "</div></div>"
        );
      }

      function load() {
        statusEl.textContent = "Загружаем очередь…";
        Store.apiPendingQueue().then(function (items) {
          items = items || [];
          statusEl.textContent = items.length ? "Ждут решения: " + items.length + "." : "Очередь пуста.";
          listEl.innerHTML = items.length
            ? items.map(row).join("")
            : '<div class="fill-note fill-note--flat"><b>Очередь пуста</b>' +
              "<p>Новые материалы появятся здесь сразу после отправки из редактора.</p></div>";

          $$("[data-author-open]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              document.dispatchEvent(new CustomEvent("smena-open-person", { detail: btn.getAttribute("data-author-open") }));
            });
          });
          $$("[data-approve], [data-reject]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var approve = btn.hasAttribute("data-approve");
              var id = btn.getAttribute("data-approve") || btn.getAttribute("data-reject");
              var noteEl = $('[data-note="' + id + '"]', listEl);
              var note = noteEl ? noteEl.value.trim() : "";
              if (!approve && note.length < 5) {
                statusEl.textContent = "Для возврата на правки напишите замечание — не короче пяти символов.";
                if (noteEl) noteEl.focus();
                return;
              }
              function sendReview() {
                btn.disabled = true;
                Store.apiReview("", id, approve ? "approve" : "reject", note).then(function (r) {
                  btn.disabled = false;
                  if (r && r.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                  if (!r || !r.ok) {
                    statusEl.textContent = (r && r.error) || "Не удалось сохранить решение.";
                    return;
                  }
                  load();
                }, function (err) {
                  btn.disabled = false;
                  if (err && err.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                  statusEl.textContent = (err && err.message) || "Не удалось сохранить решение.";
                });
              }
              sendReview();
            });
          });
        }, function () {
          statusEl.textContent = "Не удалось загрузить очередь. Проверьте связь и обновите страницу.";
          listEl.innerHTML = "";
        });
      }

      load();
    }

    /* Сайт: открыт или на работах, объявление в шапке. */
    function mountSite(host) {
      var old = $("[data-admin-site]");
      if (old) old.remove();
      if (!Store.siteSave) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-admin-site", "");
      section.setAttribute("data-admin-block", "site");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Сайт</span>' +
        "<h2>Доступ и объявления</h2>" +
        '<p class="sec-head__text">Режим работ закрывает сайт для посетителей: они увидят ' +
        "спокойную заглушку, а редакция продолжит работать в панели. Объявление показывается " +
        "полосой над шапкой на всех страницах.</p></div></div>" +
        '<div class="panel" style="padding:22px">' +
        '<label class="switch"><input type="checkbox" data-site-maint>' +
        "<span><b>Технические работы</b><small>Сайт закрыт для посетителей, панель работает</small></span></label>" +
        '<label class="switch"><input type="checkbox" data-site-notice-on>' +
        "<span><b>Объявление в шапке</b><small>Короткая строка для всех страниц</small></span></label>" +
        '<div class="field"><label for="site-notice">Текст объявления</label>' +
        '<input id="site-notice" data-site-notice type="text" maxlength="240" ' +
        'placeholder="Например: набор авторов открыт до 1 декабря"></div>' +
        '<div class="field"><label for="site-notice-url">Ссылка объявления (необязательно)</label><input id="site-notice-url" data-site-notice-url maxlength="400" placeholder="/school или https://…"></div>' +
        '<div class="field"><label for="site-notice-link-text">Текст ссылки объявления</label><input id="site-notice-link-text" data-site-notice-link-text maxlength="60" placeholder="Подробнее"></div>' +
        '<div class="field"><label for="site-header-label">Надпись в верхней полосе сайта</label><input id="site-header-label" data-site-header-label maxlength="80" placeholder="Пустое поле скроет надпись"></div>' +
        '<div class="field"><label for="site-header-url">Ссылка верхней надписи</label><input id="site-header-url" data-site-header-url maxlength="400" placeholder="/join"></div>' +
        '<div class="row" style="gap:10px;flex-wrap:wrap">' +
        '<button class="btn btn--accent btn--sm" type="button" data-site-save>Сохранить</button>' +
        '<span class="form__note" data-site-status></span></div>' +
        '<div class="diag" data-site-diag style="margin-top:16px"></div>' +
        '<div class="audit" style="margin-top:20px"><span class="kicker">Журнал изменений сайта</span>' +
        '<div class="diag" data-site-journal style="margin-top:8px"><p class="form__note">Загружаем…</p></div></div></div>';
      host.appendChild(section);

      var siteDiag = $("[data-site-diag]", section);
      if (siteDiag) {
        var rowS = function (label, value) {
          return '<div class="diag__row"><span>' + esc(label) + "</span><b>" + esc(String(value)) + "</b></div>";
        };
        siteDiag.innerHTML =
          rowS("Сборка интерфейса", (SC && SC.build) || "—") +
          rowS("Адрес сайта", location.host) +
          rowS("Публичные разделы", "Главная, Материалы, Регионы, Поиск смен, Медиашкола, Пресс-карта, О проекте, Основатели, Документы, Партнёрам, Поддержка");
      }
      var journalEl = $("[data-site-journal]", section);
      if (journalEl && Store.adminLog) {
        Store.adminLog().then(function (res) {
          var rows = ((res && res.log) || []).filter(function (e) {
            return /site|объявлен|режим|настройк|sitemap/i.test(e.action || "");
          }).slice(0, 30);
          journalEl.innerHTML = rows.length
            ? rows.map(function (e) {
              return '<div class="diag__row"><span>' + esc(fmtDate(e.at)) + " · " + esc(e.by || "") +
                "</span><b>" + esc(e.action || "") + (e.target ? ": " + e.target : "") + "</b></div>";
            }).join("")
            : '<p class="form__note">Изменений сайта в журнале пока нет.</p>';
        }, function () {
          journalEl.innerHTML = '<p class="form__note">Журнал недоступен.</p>';
        });
      }

      var maint = $("[data-site-maint]", section);
      var noticeOn = $("[data-site-notice-on]", section);
      var notice = $("[data-site-notice]", section);
      var noticeUrl = $("[data-site-notice-url]", section);
      var noticeLinkText = $("[data-site-notice-link-text]", section);
      var headerLabel = $("[data-site-header-label]", section);
      var headerUrl = $("[data-site-header-url]", section);
      var status = $("[data-site-status]", section);

      function fill(site) {
        if (!site) return;
        maint.checked = !!site.maintenance;
        noticeOn.checked = !!site.noticeOn;
        notice.value = site.notice || "";
        noticeUrl.value = site.noticeUrl || "";
        noticeLinkText.value = site.noticeLinkText || "";
        headerLabel.value = typeof site.headerLabel === "string" ? site.headerLabel : "Набор авторов открыт";
        headerUrl.value = site.headerUrl || "/join";
        status.textContent = site.updatedAt
          ? "Последнее изменение: " + fmtDate(site.updatedAt) +
            (site.updatedBy ? " · " + site.updatedBy : "")
          : "Ещё не менялось.";
      }

      Store.siteStatus().then(fill, function () {});

      $("[data-site-save]", section).addEventListener("click", function () {
        if (maint.checked) {
          var ok = window.confirm("Закрыть сайт для посетителей? Редакция продолжит работать.");
          if (!ok) return;
        }
        status.textContent = "Сохраняем…";
        Store.siteSave({
          maintenance: maint.checked,
          noticeOn: noticeOn.checked,
          notice: notice.value.trim(),
          noticeUrl: noticeUrl.value.trim(), noticeLinkText: noticeLinkText.value.trim(),
          headerLabel: headerLabel.value.trim(), headerUrl: headerUrl.value.trim(),
        }).then(function (site) {
          fill(site);
          status.textContent = "Сохранено. Обновите страницу, чтобы увидеть.";
        }, function (err) {
          status.textContent = (err && err.message) || "Не сохранилось.";
        });
      });
    }

    /* Вкладки: каждая показывает ровно одну панель и поднимает страницу к её началу. */
    var TAB_ICONS = {
      overview: "chart", people: "users", team: "mail", mail: "mail", school: "school", content: "doc",
      documents: "doc", editorials: "map", cards: "card", support: "inbox", site: "settings", server: "shield",
    };

    /* Бейджи на вкладках: сколько ждёт решения. Обновляет «Пульт». */
    function setAdminBadges(counts) {
      Object.keys(counts || {}).forEach(function (id) {
        var badge = document.querySelector('[data-admin-badge="' + id + '"]');
        if (!badge) return;
        var n = Number(counts[id]) || 0;
        badge.hidden = n <= 0;
        badge.textContent = n > 99 ? "99+" : String(n);
      });
    }

    function buildAdminTabs(host, TABS) {
      var nav = $("[data-admin-tabs]", host);
      if (!nav) return;
      nav.innerHTML = TABS.map(function (t) {
        return '<button class="admin-tabs__btn" type="button" data-admin-tab="' + t[0] + '">' +
          (ICONS[TAB_ICONS[t[0]]] || "") +
          '<span class="admin-tabs__label">' + esc(t[1]) + "</span>" +
          '<b class="admin-tabs__badge" data-admin-badge="' + t[0] + '" hidden></b></button>';
      }).join("");

      var panels = $("[data-admin-panels]", host);

      function show(id) {
        $$("[data-panel]", panels).forEach(function (p) {
          p.hidden = p.getAttribute("data-panel") !== id;
        });
        $$("[data-admin-tab]", nav).forEach(function (b) {
          b.classList.toggle("is-on", b.getAttribute("data-admin-tab") === id);
        });
        try { window.localStorage.setItem("smena_admin_tab", id); } catch (e) {}
      }

      $$("[data-admin-tab]", nav).forEach(function (b) {
        b.addEventListener("click", function () {
          show(b.getAttribute("data-admin-tab"));
          var top = nav.getBoundingClientRect().top + window.pageYOffset - 8;
          window.scrollTo(0, top);
        });
      });

      var saved = "";
      try { saved = window.localStorage.getItem("smena_admin_tab") || ""; } catch (e) {}
      /* «Почта» теперь внутри поддержки; «Приём на работу» стал «Сотрудниками»,
         «Карты» переехали в «Люди» — старые сохранённые вкладки мапим на новые. */
      if (saved === "mail") saved = "support";
      if (saved === "hiring") saved = "team";
      if (saved === "cards") saved = "people";
      var exists = TABS.some(function (t) { return t[0] === saved; });
      show(exists ? saved : TABS[0][0]);
    }

    /* Люди: список с поиском, по клику — карточка человека со всеми решениями. */
    /* Чат команды: общая лента коротких сообщений для тех, у кого есть
       доступ к панели. Ничего не шифруем и не обещаем: обычный рабочий чат. */
    function mountTeamChat(host) {
      var old = $("[data-team-chat]");
      if (old) old.remove();
      if (!Store.teamChatList) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:6px");
      section.setAttribute("data-team-chat", "");
      section.innerHTML =
        '<div class="chat"><div class="chat__head">' +
        '<span class="kicker">Команда</span><h2>Чат команды</h2>' +
        '<p class="chat__hint">Короткие сообщения между теми, у кого есть доступ к панели. ' +
        "Ленту видят все в редакции.</p></div>" +
        '<div class="chat__log" data-chat-log><p class="form__note">Загружаем сообщения…</p></div>' +
        '<form class="chat__form" data-chat-form>' +
        '<textarea rows="2" data-chat-text maxlength="1500" ' +
        'placeholder="Написать команде: кто чем занят, что нужно сделать"></textarea>' +
        '<button class="btn btn--accent btn--sm" type="submit">Отправить</button></form>' +
        '<p class="form__note" data-chat-note></p></div>';
      host.appendChild(section);

      var logEl = $("[data-chat-log]", section);
      var form = $("[data-chat-form]", section);
      var field = $("[data-chat-text]", section);
      var noteEl = $("[data-chat-note]", section);
      var me = "";

      function draw(messages) {
        if (!messages.length) {
          logEl.innerHTML = '<div class="chat__empty">Пока пусто: напишите первое сообщение — ' +
            "его увидит вся команда.</div>";
          return;
        }
        logEl.innerHTML = messages.map(function (m) {
          var mine = m.from === me;
          return '<div class="chat__msg' + (mine ? " is-mine" : "") + '">' +
            "<b>" + esc(m.from || "участник") + "</b>" +
            (m.role ? '<span class="chat__role">' + esc(m.role) + "</span>" : "") +
            '<div class="chat__text">' + esc(m.text) + "</div>" +
            '<time>' + esc(fmtMailDate(m.createdAt)) + "</time></div>";
        }).join("");
        logEl.scrollTop = logEl.scrollHeight;
      }

      function load() {
        Store.teamChatList().then(function (res) {
          me = res.me || me;
          draw(res.messages || []);
        }, function (err) {
          if (logEl.querySelector(".form__note")) {
            logEl.innerHTML = '<p class="form__note">' + esc((err && err.message) || "Чат недоступен.") + "</p>";
          }
        });
      }

      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var text = (field.value || "").trim();
        if (text.length < 1) return;
        var btn = form.querySelector("button");
        btn.disabled = true;
        Store.teamChatSend(text).then(function () {
          btn.disabled = false;
          field.value = "";
          if (noteEl) noteEl.textContent = "";
          load();
        }, function (err) {
          btn.disabled = false;
          if (noteEl) noteEl.textContent = (err && err.message) || "Не отправилось.";
        });
      });

      load();
      var timer = setInterval(function () {
        if (!document.body.contains(section)) { clearInterval(timer); return; }
        if (document.hidden) return;
        load();
      }, 25000);
    }

    function mountPeople(host) {
      if (!Store.usersList) return;

      host.innerHTML =
        '<div class="people-workspace">' +
        '<div class="people-dashboard" data-people-dashboard>' +
        '<div class="people-head"><div><span class="kicker">Люди · рабочее пространство</span>' +
        "<h2>Участники проекта</h2>" +
        '<p>Поиск, статусы, заявки и профиль участника — в одном месте. Очереди согласий, карт и обращений остаются в своих разделах ниже.</p></div>' +
        '<div class="people-tools"><button class="btn btn--ghost btn--sm" type="button" data-people-refresh>Обновить список</button>' +
        '<button class="btn btn--accent btn--sm" type="button" data-people-csv disabled>Экспортировать выборку · CSV</button></div></div>' +
        '<div class="people-kpis" aria-label="Сводка участников">' +
        '<button class="people-kpi" type="button" data-people-shortcut="all"><span>Всего людей</span><b data-people-stat-value="all">—</b><small>в списке</small></button>' +
        '<button class="people-kpi" type="button" data-people-shortcut="requests"><span>Нужны действия</span><b data-people-stat-value="requests">—</b><small>открытые заявки</small></button>' +
        '<button class="people-kpi" type="button" data-people-shortcut="noconsent"><span>Согласие на обработку</span><b data-people-stat-value="noconsent">—</b><small>ещё не принято</small></button>' +
        '<button class="people-kpi" type="button" data-people-shortcut="noverify"><span>Почта</span><b data-people-stat-value="noverify">—</b><small>не подтверждена</small></button>' +
        '<button class="people-kpi" type="button" data-people-shortcut="suspended"><span>Доступ приостановлен</span><b data-people-stat-value="suspended">—</b><small>аккаунты на паузе</small></button>' +
        "</div>" +
        '<div class="people-toolbar">' +
        '<label class="people-search"><span>Поиск по имени, почте или роли</span><input type="search" placeholder="Начните вводить…" data-people-search aria-label="Поиск участника"></label>' +
        '<label class="people-filter"><span>Регион</span><select data-people-region aria-label="Фильтр по региону"><option value="">Все регионы</option></select></label>' +
        '<label class="people-filter"><span>Доступ</span><select data-people-access aria-label="Фильтр по роли"><option value="">Все роли</option></select></label>' +
        '<label class="people-filter"><span>Сортировка</span><select data-people-sort aria-label="Сортировка">' +
        '<option value="new">Новые регистрации</option><option value="old">Давние регистрации</option>' +
        '<option value="active">Недавняя активность</option><option value="points">По баллам</option><option value="name">По имени</option></select></label>' +
        "</div>" +
        '<div class="people-cats" data-people-cats>' +
        '<button class="people-cat is-on" type="button" data-cat="all">Все</button>' +
        '<button class="people-cat" type="button" data-cat="requests">Нужны действия</button>' +
        '<button class="people-cat" type="button" data-cat="team">Команда</button>' +
        '<button class="people-cat" type="button" data-cat="members">Участники</button>' +
        '<button class="people-cat" type="button" data-cat="noconsent">Без согласия</button>' +
        '<button class="people-cat" type="button" data-cat="nocard">Без карты</button>' +
        '<button class="people-cat" type="button" data-cat="noverify">Почта не подтверждена</button>' +
        '<button class="people-cat" type="button" data-cat="suspended">Приостановлены</button>' +
        '<button class="people-cat" type="button" data-cat="inactive">Неактивны 30+ дней</button>' +
        "</div>" +
        '<div class="people-results"><b data-people-count>Загружаем список…</b><span data-people-status></span></div>' +
        '<div data-people-list><p class="form__note">Загружаем участников…</p></div>' +
        '</div><div data-person-card></div></div>';

      var workspace = $(".people-workspace", host);
      var listEl = $("[data-people-list]", host);
      var cardEl = $("[data-person-card]", host);
      var searchEl = $("[data-people-search]", host);
      var regionEl = $("[data-people-region]", host);
      var accessEl = $("[data-people-access]", host);
      var sortEl = $("[data-people-sort]", host);
      var countEl = $("[data-people-count]", host);
      var statusEl = $("[data-people-status]", host);
      var refreshBtn = $("[data-people-refresh]", host);
      var csvBtn = $("[data-people-csv]", host);
      var all = [];
      var visible = [];
      var roles = Store.ACCESS || [];
      var openedId = "";
      var needScroll = false;
      var cat = "all";
      var sort = "new";
      var regionFilter = "";
      var accessFilter = "";
      /* Материалы открывают карточку автора прямо из очереди публикаций. */
      document.addEventListener("smena-open-person", function (ev) {
        var id = ev && ev.detail ? String(ev.detail) : "";
        if (!id) return;
        var tabBtn = document.querySelector('[data-admin-tab="people"]');
        if (tabBtn) tabBtn.click();
        setTimeout(function () { openCard(id); }, 60);
      });

      function chip(access) {
        var cls = access === "Директор" ? "status--pub"
          : access === "Пользователь" ? "status--draft" : "status--pending";
        return '<span class="status ' + cls + '">' + esc(access || "Пользователь") + "</span>";
      }

      function isStaff(u) {
        return !!u.access && u.access !== "Пользователь";
      }

      function isInactive(u) {
        var lastSeen = Date.parse(u.lastSeen || "");
        return !isFinite(lastSeen) || Date.now() - lastSeen > 30 * 86400000;
      }

      function fillFilterOptions() {
        if (regionEl) {
          var oldRegion = regionFilter;
          var foundRegions = Object.create(null);
          all.forEach(function (u) { if (u.region) foundRegions[u.region] = true; });
          var regions = Object.keys(foundRegions).sort(function (a, b) {
            return regionName(a).localeCompare(regionName(b), "ru");
          });
          regionEl.innerHTML = '<option value="">Все регионы</option>' + regions.map(function (slug) {
            return '<option value="' + esc(slug) + '">' + esc(regionName(slug) || slug) + "</option>";
          }).join("");
          regionFilter = regions.indexOf(oldRegion) !== -1 ? oldRegion : "";
          regionEl.value = regionFilter;
        }
        if (accessEl) {
          var oldAccess = accessFilter;
          var accessValues = (roles.length ? roles : all.map(function (u) { return u.access || "Пользователь"; }))
            .filter(function (value, i, list) { return value && list.indexOf(value) === i; })
            .sort(function (a, b) { return String(a).localeCompare(String(b), "ru"); });
          accessEl.innerHTML = '<option value="">Все роли</option>' + accessValues.map(function (role) {
            return '<option value="' + esc(role) + '">' + esc(role) + "</option>";
          }).join("");
          accessFilter = accessValues.indexOf(oldAccess) !== -1 ? oldAccess : "";
          accessEl.value = accessFilter;
        }
      }

      function draw() {
        var q = ((searchEl && searchEl.value) || "").trim().toLowerCase();
        var list = all.filter(function (u) {
          if (cat === "team" && !isStaff(u)) return false;
          if (cat === "members" && isStaff(u)) return false;
          if (cat === "requests" && !(u.hasRequests || u.recoveryOpen)) return false;
          if (cat === "noconsent" && (u.consent || "none") === "approved") return false;
          if (cat === "nocard" && (u.cardStatus || "none") === "issued") return false;
          if (cat === "noverify" && u.emailVerified) return false;
          if (cat === "suspended" && u.status !== "suspended") return false;
          if (cat === "inactive" && !isInactive(u)) return false;
          if (regionFilter && u.region !== regionFilter) return false;
          if (accessFilter && (u.access || "Пользователь") !== accessFilter) return false;
          if (!q) return true;
          var searchable = [u.name, u.email, u.craft, u.access, u.region, regionName(u.region), u.editorialName]
            .join(" ").toLowerCase();
          return searchable.indexOf(q) !== -1;
        });
        list = list.slice().sort(function (a, b) {
          if (sort === "points") return (Number(b.points) || 0) - (Number(a.points) || 0);
          if (sort === "name") return String(a.name || "").localeCompare(String(b.name || ""), "ru");
          if (sort === "old") return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
          if (sort === "active") return String(b.lastSeen || "").localeCompare(String(a.lastSeen || ""));
          return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
        });
        visible = list;

        var counts = {
          all: all.length,
          team: all.filter(isStaff).length,
          members: all.filter(function (u) { return !isStaff(u); }).length,
          requests: all.filter(function (u) { return u.hasRequests || u.recoveryOpen; }).length,
          noconsent: all.filter(function (u) { return (u.consent || "none") !== "approved"; }).length,
          nocard: all.filter(function (u) { return (u.cardStatus || "none") !== "issued"; }).length,
          noverify: all.filter(function (u) { return !u.emailVerified; }).length,
          suspended: all.filter(function (u) { return u.status === "suspended"; }).length,
          inactive: all.filter(isInactive).length,
        };
        var labels = {
          all: "Все", team: "Команда", members: "Участники", requests: "Нужны действия",
          noconsent: "Без согласия", nocard: "Без карты", noverify: "Почта не подтверждена",
          suspended: "Приостановлены", inactive: "Неактивны 30+ дней",
        };
        $$("[data-cat]", host).forEach(function (b) {
          var key = b.getAttribute("data-cat");
          b.classList.toggle("is-on", key === cat);
          b.textContent = labels[key] + " · " + (counts[key] || 0);
        });
        $$("[data-people-stat-value]", host).forEach(function (b) {
          var key = b.getAttribute("data-people-stat-value");
          b.textContent = String(counts[key] || 0);
        });
        if (countEl) countEl.textContent = "Показано " + list.length + " из " + all.length;
        if (csvBtn) csvBtn.disabled = list.length === 0;

        if (!all.length) {
          listEl.innerHTML = '<div class="fill-note fill-note--flat"><b>Пока никого нет</b>' +
            '<p>Здесь появятся участники проекта и их рабочие карточки.</p>' +
            '<p><a class="link-accent" href="/join">Открыть регистрацию</a></p></div>';
          return;
        }
        if (!list.length) {
          listEl.innerHTML = '<div class="people-empty"><b>Никого не нашли</b>' +
            '<p>Измените фильтр или сбросьте условия поиска.</p>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-people-clear>Сбросить фильтры</button></div>';
          var clearBtn = $("[data-people-clear]", listEl);
          if (clearBtn) clearBtn.addEventListener("click", clearFilters);
          return;
        }

        function rowBadges(u) {
          var out = "";
          if (u.emailVerified === false) out += '<span class="status status--draft">почта не подтверждена</span>';
          if ((u.consent || "none") !== "approved") {
            var processingLabel = u.consent === "pending" ? "на проверке"
              : u.consent === "rejected" ? "нужно исправить" : "нет согласия";
            var processingClass = u.consent === "pending" ? "status--pending"
              : u.consent === "rejected" ? "status--rejected" : "status--draft";
            out += '<span class="status ' + processingClass + '">обработка: ' + processingLabel + "</span>";
          }
          if (u.distributionConsent && u.distributionConsent !== "none") {
            var distributionLabel = u.distributionConsent === "approved" ? "принято"
              : u.distributionConsent === "pending" ? "на проверке" : "нужно исправить";
            var distributionClass = u.distributionConsent === "approved" ? "status--pub"
              : u.distributionConsent === "pending" ? "status--pending" : "status--rejected";
            out += '<span class="status ' + distributionClass + '">распространение: ' +
              distributionLabel + "</span>";
          }
          if (u.cardStatus === "issued") out += '<span class="status status--pub">карта ' + esc(u.cardNumber || "") + "</span>";
          else if (u.cardStatus && u.cardStatus !== "none") out += '<span class="status status--pending">карта: ' +
            esc(u.cardStatus === "pending" ? "заявка" : u.cardStatus === "expired" ? "истекла" : u.cardStatus) + "</span>";
          if (u.hasRequests || u.recoveryOpen) out += '<span class="status status--pending">есть заявка</span>';
          if (u.status === "suspended") out += '<span class="status status--rejected">доступ приостановлен</span>';
          out += '<span class="people__points">' + (Number(u.points) || 0) + " б. · заходил " +
            esc(u.lastSeen ? fmtDate(u.lastSeen) : "давно") + "</span>";
          return out;
        }
        listEl.innerHTML = '<div class="people">' + list.map(function (u) {
          return '<div class="people__row' + (u.id === openedId ? " is-open" : "") + '">' +
            '<button class="people__open" type="button" data-open="' + esc(u.id) + '">' +
            "<b>" + esc(u.name) + "</b><small>" + esc(u.email) + "</small></button>" +
            '<div class="people__meta"><div class="people__profile-meta">' +
            esc(regionName(u.region) || "регион не указан") + " · " + esc(u.craft || "роль не указана") +
            "</div>" + chip(u.access) + '<div class="people__badges">' + rowBadges(u) + "</div></div>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-open="' + esc(u.id) + '">' +
            (u.id === openedId ? "Свернуть" : "Открыть") + "</button></div>";
        }).join("") + "</div>";

        $$("[data-open]", listEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var id = b.getAttribute("data-open");
            if (id === openedId) {
              openedId = "";
              cardEl.innerHTML = "";
              draw();
              return;
            }
            openedId = id;
            needScroll = true;
            draw();
            openCard(id);
          });
        });
      }

      function openCard(id) {
        openedId = id;
        /* Карточка открывается как отдельная страница участника: список, поиск
           и категории скрываются, наверху кнопка «К списку». */
        host.setAttribute("data-person-open", "1");
        cardEl.innerHTML = '<p class="form__note" style="margin-top:16px">Открываем страницу участника…</p>';
        Store.userCard(id).then(function (data) {
        if (openedId === id) renderCard(data);
      }, function (err) {
        if (openedId !== id) return;
        cardEl.innerHTML = '<div class="people-empty"><button class="btn btn--ghost btn--sm" ' +
          'type="button" data-person-error-back>← К списку участников</button><p class="form__note is-error" style="margin-top:12px">' +
          esc((err && err.message) || "Карточка не открылась.") + "</p></div>";
        var backBtn = $("[data-person-error-back]", cardEl);
        if (backBtn) backBtn.addEventListener("click", closeCard);
      });
      }

      function closeCard() {
        openedId = "";
        host.removeAttribute("data-person-open");
        cardEl.innerHTML = "";
        draw();
      }

      function appsList(d) {
        var rows = [];
        var ED = { pending: "ждёт решения", approved: "принято", rejected: "отказ" };

        (d.editorialApps || []).forEach(function (a) {
          rows.push('<div class="pcard__line"><span>Заявление в редакцию</span><small>' +
            esc(ED[a.status] || a.status) + (a.escalated ? " · в комиссии" : "") + "</small>" +
            (a.status === "pending"
              ? '<span class="pcard__actions"><button class="btn btn--sm" type="button" data-ed-ok="' +
                esc(a.id) + '">Принять</button><button class="btn btn--ghost btn--sm" type="button" ' +
                'data-ed-no="' + esc(a.id) + '">Отклонить</button></span>'
              : "<span></span>") + "</div>");
        });


        (d.cards || []).forEach(function (c) {
          var label = c.status === "issued" ? "действует " + (c.number || "")
            : c.status === "pending" ? "заявка ждёт решения"
              : c.status === "expired" ? "срок истёк"
                : c.status === "revoked" || c.status === "annulled" ? "отозвана" : "возвращена";
          if (c.validUntil && (c.status === "issued" || c.status === "expired")) label += " · до " + fmtDate(c.validUntil);
          rows.push('<div class="pcard__line"><span>Пресс-карта' + (c.motivation ? '<br><small>Мотивация: ' + esc(c.motivation) + '</small>' : '') + '</span><small>' + esc(label) + "</small><span></span></div>");
        });

        (d.portfolio || []).forEach(function (item) {
          rows.push('<div class="pcard__line"><span>Портфолио: ' + esc(item.title || "работа") +
            "</span><small>" + esc(item.status === "approved" ? "принято · " + (item.points || 0) + " б."
              : item.status === "rejected" ? "отказ" : "ждёт решения") + "</small>" +
            (item.status === "pending"
              ? '<span class="pcard__actions"><button class="btn btn--sm" type="button" ' +
                'data-pf-item-ok="' + esc(item.id) + '">Принять</button><button class="btn btn--ghost ' +
                'btn--sm" type="button" data-pf-item-no="' + esc(item.id) + '">Отклонить</button></span>'
              : "<span></span>") + "</div>");
        });

        (d.recovery || []).forEach(function (r) {
          if (r.status !== "open") return;
          rows.push('<div class="pcard__line"><span>Просьба о коде доступа</span><small>ждёт</small>' +
            '<span class="pcard__actions"><button class="btn btn--sm" type="button" data-rc-issue="' +
            esc(r.id) + '">Выдать код</button><button class="btn btn--ghost btn--sm" type="button" ' +
            'data-rc-close="' + esc(r.id) + '">Закрыть</button></span></div>');
        });

        return rows.length ? '<div class="pcard__list">' + rows.join("") + "</div>"
          : '<p class="form__note">Заявлений нет.</p>';
      }

      /* Каждый вид согласия рассматривается отдельно и только с видимым сканом. */
      function personConsentsHtml(d) {
        var allConsents = d.consents || [];
        var canReview = Store.can(user, "consents.review");
        var labels = { pending: "На проверке", approved: "Одобрено", rejected: "Отклонено" };
        var sections = [
          ["processing", "Согласие на обработку персональных данных"],
          ["distribution", "Согласие на распространение персональных данных"]
        ];
        return sections.map(function (entry) {
          var record = allConsents.filter(function (c) {
            return (c.kind === "distribution" ? "distribution" : "processing") === entry[0];
          })[0];
          if (!record) return '<article class="admin-review" data-person-consent="' + entry[0] + '"><b>' +
            entry[1] + '</b><p class="form__note">Согласие ещё не отправлено участником.</p></article>';
          var scan = record.scan || "";
          var controls = "";
          if (record.status === "pending" && canReview && scan && record.id) {
            controls = '<div class="admin-review__actions">' +
              '<button class="btn btn--sm btn--accent" type="button" data-person-consent-decision="approved" data-consent-id="' + esc(record.id) + '" data-consent-scan="' + esc(scan) + '">Одобрить это согласие</button>' +
              '<button class="btn btn--sm btn--ghost" type="button" data-person-consent-decision="rejected" data-consent-id="' + esc(record.id) + '" data-consent-scan="' + esc(scan) + '">Вернуть с замечанием</button></div>';
          }
          return '<article class="admin-review" data-person-consent="' + entry[0] + '">' +
            '<div class="admin-review__top"><b>' + entry[1] + '</b><span class="status ' +
            (record.status === "approved" ? "status--pub" : record.status === "rejected" ? "status--rejected" : "status--pending") + '">' + esc(labels[record.status] || record.status || "Неизвестно") + '</span></div>' +
            '<p class="form__note">Отправлено: ' + esc(fmtDate(record.createdAt)) + '</p>' +
            (scan ? '<a class="consent-thumb" href="' + esc(scan) + '" target="_blank" rel="noopener" aria-label="Открыть скан: ' + entry[1] + '">' +
              '<img src="' + esc(scan) + '" alt="Скан: ' + entry[1] + '"></a>' +
              '<p><a href="' + esc(scan) + '" target="_blank" rel="noopener">Открыть скан полностью</a></p>' :
              '<p class="form__note">Скан не загружен или недоступен вашей роли. Для проверки нужен доступ к файлу.</p>') +
            (record.note ? '<p class="form__note">Замечание: ' + esc(record.note) + '</p>' : "") +
            (record.status === "pending" && !canReview ? '<p class="form__note">Для решения требуется право consents.review.</p>' : "") + controls + '</article>';
        }).join("");
      }

      /* Медиашкола в карточке участника: заявка, набор и прогресс по заданиям. */
      function schoolPersonHtml(s) {
        var ST = { pending: "ждёт решения", accepted: "принята", rejected: "отклонена" };
        if (s.status === "accepted" && s.cohortName) {
          var html = '<div class="pcard__line"><span>Учится в наборе</span><small>' + esc(s.cohortName) +
            (s.direction ? " · " + esc(s.direction) : "") + "</small><span></span></div>" +
            '<div class="diag">' +
            '<div class="diag__row"><span>Задания</span><b>' + (s.accepted || 0) + " из " + (s.total || 0) + " принято</b></div>" +
            '<div class="diag__row"><span>Баллы за задания</span><b>' + (s.points || 0) + "</b></div>" +
            '<div class="diag__row"><span>Последний разбор</span><b>' +
            (s.lastReviewedAt ? esc(fmtDate(s.lastReviewedAt)) : "пока нет") + "</b></div></div>" +
            (s.done ? '<span class="status status--pub" style="margin-top:8px;display:inline-block">курс пройден · можно выпустить справкой</span>' : "") +
            (s.lastNote ? '<p class="form__note">Последний комментарий разбора: «' + esc(s.lastNote) + "»</p>" : "");
          return html;
        }
        var line = '<div class="pcard__line"><span>Заявка в медиашколу</span><small>' +
          esc(ST[s.status] || s.status || "") + (s.direction ? " · " + esc(s.direction) : "") +
          (s.createdAt ? " · от " + esc(fmtDate(s.createdAt)) : "") + "</small><span></span></div>";
        if (s.status === "rejected" && s.note) line += '<p class="form__note">Причина отказа: «' + esc(s.note) + "»</p>";
        if (s.status === "accepted" && !s.cohortName) line += '<p class="form__note">Заявка принята, набор ещё не назначен.</p>';
        return line;
      }

      function renderCard(d) {
        var u = d.user;
        var cards = d.cards || [];
        var issued = cards.filter(function (c) { return c.status === "issued"; })[0];
        var pendingCard = cards.filter(function (c) { return c.status === "pending"; })[0];
        var lifeCard = issued || cards.filter(function (c) { return c.status === "expired"; })[0];
        var founded = (d.editorialsFounded || [])[0];

        cardEl.innerHTML =
          '<div class="pcard">' +
          '<div class="pcard__head"><div><button class="btn btn--ghost btn--sm" type="button" data-close-card ' +
          'style="margin-bottom:10px">← К списку участников</button><h3>' + esc(u.name) + "</h3>" +
          '<p class="pcard__sub">' + esc(u.email) + " · " + esc(regionName(u.region) || "регион не указан") +
          " · с " + esc(fmtDate(u.createdAt)) + "</p></div>" +
          '<div class="pcard__badges">' + chip(u.access) +
          (u.emailVerified ? '<span class="status status--pub">почта подтверждена</span>'
            : '<span class="status status--draft">почта не подтверждена</span>') + "</div></div>" +

          '<div data-confirm-slot style="display:none"></div>' +
          '<div class="pcard__grid">' +
          '<div class="pcard__col"><span class="kicker">Профиль</span>' +
          '<div class="field"><label>Имя и фамилия</label><input type="text" data-pf-name value="' +
          esc(u.name) + '"></div>' +
          '<div class="field"><label>Почта для входа</label><input type="email" data-pf-email value="' +
          esc(u.email) + '" autocomplete="off">' +
          '<small class="form__note">После смены адреса человек подтвердит его кодом из письма.</small></div>' +
          '<div class="field"><label>Регион</label><select data-pf-region>' +
          regionOptions(u.region) + "</select></div>" +
          '<div class="field"><label>Роль (права)</label><select data-pf-access>' +
          roles.map(function (r) {
            return '<option' + (r === u.access ? " selected" : "") + ">" + esc(r) + "</option>";
          }).join("") + "</select></div>" +
          '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">' +
          '<button class="btn btn--accent btn--sm" type="button" data-pf-save>Сохранить</button>' +
          '<span class="form__note" data-pf-note></span></div>' +
          "</div>" +

          '<div class="pcard__col"><span class="kicker">Итоги</span><div class="diag">' +
          '<div class="diag__row"><span>Опубликовано</span><b>' + (d.published || 0) + "</b></div>" +
          '<div class="diag__row"><span>Всего материалов</span><b>' + (d.posts || []).length + "</b></div>" +
          '<div class="diag__row"><span>Пресс-карта</span><b>' +
            (issued ? esc(issued.number) + " · до " + esc(fmtDate(issued.validUntil))
              : pendingCard ? "заявка ждёт" : lifeCard ? "срок истёк" : "нет") + "</b></div>" +
          '<div class="diag__row"><span>Редакция</span><b>' + (founded ? esc(founded.name) : "нет") + "</b></div>" +
          "</div>" +
          (!issued && !pendingCard && Store.can(user, "cards.issue") ? '<button class="btn btn--sm" type="button" data-card-grant style="margin-top:10px">' +
            "Оформить пресс-карту · " + esc(d.cardNumberNext || "") + "</button>" : "") +
          (lifeCard ? '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
            '<input class="admin-review__note" type="text" placeholder="Основание решения" data-person-card-note>' +
            (Store.can(user, "cards.extend") ? '<input class="admin-review__points" type="number" min="1" max="24" value="12" data-person-card-months aria-label="Месяцев продления">' +
              '<button class="btn btn--sm" type="button" data-person-card-extend>Продлить</button>' : "") +
            (Store.can(user, "cards.revoke") ? '<button class="btn btn--sm btn--ghost" type="button" data-person-card-revoke>Отозвать</button>' : "") +
            "</div>" : "") +
          '<p class="form__note" data-card-note></p></div></div>' +

          '<div class="pcard__section" data-person-consents><span class="kicker">Согласия участника</span>' +
          '<p class="form__note">Откройте и проверьте каждый скан отдельно. Одобрение обработки не заменяет согласие на распространение.</p>' +
          '<div data-person-consent-confirm style="display:none"></div><p class="form__note" data-person-consent-status role="status"></p>' +
          personConsentsHtml(d) + '</div>' +
          '<div class="pcard__section"><span class="kicker">Заявления</span>' + appsList(d) + "</div>" +
          (d.school ? '<div class="pcard__section"><span class="kicker">Медиашкола</span>' +
            schoolPersonHtml(d.school) + "</div>" : "") +

          '<div class="pcard__section"><span class="kicker">Документы из сайта</span>' +
          '<p class="form__note">Официальные документы проекта, готовятся прямо из панели: ' +
          "справка подтверждает авторство и карту, благодарность — текст за конкретную работу.</p>" +
          (Store.can(user, "docs.manage") ? '<div class="row" style="gap:10px;flex-wrap:wrap">' +
            '<button class="btn btn--sm" type="button" data-person-cert>Справка об авторстве</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-person-thanks>Благодарность…</button>' +
            "</div>" : '<p class="form__note">Выпуск PDF доступен сотрудникам с правом docs.manage.</p>') +
          '<p class="form__note" data-person-doc-note></p></div>' +
          ((Store.can(user, "docs.view") || Store.can(user, "docs.manage")) ? '<div data-person-doc-vault></div>' : '') +

          '<div class="pcard__section"><span class="kicker">Материалы</span>' +
          ((d.posts || []).length
            ? '<div class="pcard__list">' + d.posts.slice(0, 6).map(function (post) {
              var st = post.status === "published" ? "выложен"
                : post.status === "pending" ? "на проверке"
                  : post.status === "rejected" ? "нужны правки" : "черновик";
              return '<div class="pcard__line"><span>' + esc(post.title) + "</span><small>" + esc(st) +
                "</small><span></span></div>";
            }).join("") + "</div>"
            : '<p class="form__note">Материалов нет.</p>') + "</div>" +

          '<div class="pcard__section"><span class="kicker">Написать участнику</span>' +
          '<p class="form__note">Сообщение сохраняется в кабинете участника; письмо отправляется при доступной почте. Выберите шаблон, поправьте текст и отправьте.</p>' +
          '<div class="pcard__compose"><div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
          '<select data-msg-tpl aria-label="Шаблон письма" style="max-width:320px">' +
          '<option value="">— выбрать шаблон —</option></select>' +
          (Store.can(user, "people.edit") ? '<button class="btn btn--ghost btn--sm" type="button" data-invite-interview>Пригласить на собеседование</button>' : '') +
          "</div>" +
          '<textarea rows="4" data-msg-text ' +
          'placeholder="Текст письма. Уйдёт письмом и появится в кабинете участника"></textarea>' +
          '<button class="btn btn--sm" type="button" data-msg-send>Отправить</button></div>' +
          '<p class="form__note" data-msg-note></p>' +
          ((d.messages || []).length
            ? '<div class="pcard__list">' + d.messages.slice(-4).reverse().map(function (m) {
              return '<div class="pcard__line"><span>' + esc(m.text) + "</span><small>" +
                esc(m.from || "редакция") + " · " + esc(fmtDate(m.createdAt)) + "</small><span></span></div>";
            }).join("") + "</div>"
            : "") + "</div>" +

          '<div class="pcard__section"><span class="kicker">Баллы</span>' +
          '<p class="form__note">Баланс участника: <b data-points-balance>' + esc(String(d.points || 0)) +
          "</b>. Начислите за работу или спишите с основанием — история сохранится.</p>" +
          ((d.timeline || []).length
            ? '<div class="pcard__section"><span class="kicker">История</span>' +
              '<div class="diag">' + d.timeline.slice(0, 12).map(function (t) {
                return '<div class="diag__row"><span>' + esc(fmtDate(t.at || t.createdAt || "")) +
                  (t.label ? " · " + esc(t.label) : "") + "</span><b>" +
                  esc(t.title || t.text || t.detail || t.kind || "") + "</b></div>";
              }).join("") + "</div></div>"
            : "") +
          ((d.notes || []).length || Store.can(user, "people.note")
            ? '<div class="pcard__section"><span class="kicker">Заметки команды</span>' +
              ((d.notes || []).length
                ? '<div class="diag">' + d.notes.slice(-8).map(function (n) {
                  return '<div class="diag__row"><span>' + esc(n.by || "команда") + " · " +
                    esc(fmtDate(n.at || n.createdAt || "")) + "</span><b>" + esc(n.text || "") + "</b></div>";
                }).join("") + "</div>"
                : "") +
              (Store.can(user, "people.note")
                ? '<div class="pcard__compose" style="margin-top:10px"><textarea rows="2" data-pnote-text ' +
                  'placeholder="Заметка видна только команде"></textarea>' +
                  '<button class="btn btn--ghost btn--sm" type="button" data-pnote-add style="margin-top:6px">Добавить заметку</button>' +
                  '<p class="form__note" data-pnote-note></p></div>' : "") +
              "</div>"
            : "") +
          (Store.can(user, "people.block")
            ? '<div class="pcard__section"><span class="kicker">Статус аккаунта</span>' +
              '<p class="form__note">Сейчас: <b>' + esc(u.status === "suspended" ? "приостановлен" : "активен") +
              (u.statusReason ? " — " + esc(u.statusReason) : "") +
              '</b>. Приостановка отключает вход и доступ к материалам до восстановления.</p>' +
              '<div class="row" style="gap:8px;flex-wrap:wrap">' +
              (u.status === "suspended"
                ? '<button class="btn btn--sm" type="button" data-person-unblock>Восстановить доступ</button>'
                : '<input class="admin-review__note" type="text" placeholder="Причина приостановки" data-person-block-reason>' +
                  '<button class="btn btn--sm btn--ghost" type="button" data-person-block>Приостановить</button>') +
              "</div>" +
              '<p class="form__note" data-person-status-note></p></div>'
            : "") +
          '<div class="pcard__compose"><div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
          '<input type="number" data-points-delta style="max-width:110px" placeholder="+10" aria-label="Сколько баллов">' +
          '<select data-points-reason style="max-width:260px" aria-label="Основание">' +
          '<option value="manual">Решение редакции</option>' +
          '<option value="contest">Конкурс проекта</option>' +
          '<option value="school">Медиашкола</option>' +
          '<option value="correction">Исправление / штраф</option>' +
          "</select>" +
          '<input type="text" data-points-comment style="max-width:280px" placeholder="Комментарий (виден в истории)">' +
          '<button class="btn btn--sm" type="button" data-points-apply>Применить</button></div>' +
          '<p class="form__note" data-points-note></p></div>' +
          "</div></div>";

        var personDocVault = $("[data-person-doc-vault]", cardEl);
        if (personDocVault) mountDocumentsAdmin(personDocVault, u);

        if (needScroll) {
          needScroll = false;
          if (cardEl.scrollIntoView) cardEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }

        $("[data-pf-save]", cardEl).addEventListener("click", function () {
          var noteEl = $("[data-pf-note]", cardEl);
          var nameVal = $("[data-pf-name]", cardEl).value.trim();
          if (nameVal.length < 2) {
            if (noteEl) noteEl.textContent = "Имя и фамилия — минимум два символа.";
            return;
          }
          var emailEl = $("[data-pf-email]", cardEl);
          var emailVal = emailEl ? (emailEl.value || "").trim() : "";
          if (emailVal && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailVal)) {
            if (noteEl) noteEl.textContent = "Почта выглядит неверно: нужен адрес вида name@mail.ru.";
            return;
          }
          var payload = {
            name: nameVal,
            region: $("[data-pf-region]", cardEl).value,
            access: $("[data-pf-access]", cardEl).value,
          };
          if (emailVal && emailVal.toLowerCase() !== String(u.email || "").toLowerCase()) {
            payload.email = emailVal;
          }
          if (noteEl) noteEl.textContent = "Сохраняем…";
          var save = Store.userUpdateFull || Store.userUpdate;
          save(u.id, payload).then(function (res) {
            var emailChanged = !!(res && res.emailChanged);
            return Store.usersList().then(function (fresh) {
              return { fresh: fresh, emailChanged: emailChanged };
            });
          }).then(function (out) {
            all = out.fresh.users || [];
            roles = out.fresh.roles || roles;
            fillFilterOptions();
            draw();
            openCard(u.id);
            if (out.emailChanged) {
              var fresh2 = $("[data-pf-note]", cardEl);
              if (fresh2) fresh2.textContent = "Почта изменена. Человек подтвердит адрес кодом из письма.";
            }
          }, function (err) {
            if (noteEl) noteEl.textContent = (err && err.message) || "Профиль не сохранился.";
            else window.alert((err && err.message) || "Профиль не сохранился.");
          });
        });

        var grantBtn = $("[data-card-grant]", cardEl);
        if (grantBtn) {
          grantBtn.addEventListener("click", function () {
            function sendGrant() {
              grantBtn.disabled = true;
              Store.cardGrant(u.id).then(function (res) {
                window.alert("Пресс-карта оформлена и активна: " + res.number + ". Фактическую передачу отметьте отдельно в очереди карт.");
                openCard(u.id);
              }, function (err) {
                grantBtn.disabled = false;
                if (err && err.needConfirm && confirmSlot) {
                  askConfirm(confirmSlot, $("[data-card-note]", cardEl), sendGrant);
                  return;
                }
                window.alert((err && err.message) || "Не удалось оформить пресс-карту.");
              });
            }
            sendGrant();
          });
        }

        $$("[data-person-card-extend], [data-person-card-revoke]", cardEl).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var extend = btn.hasAttribute("data-person-card-extend");
            var noteEl = $("[data-person-card-note]", cardEl);
            var monthsEl = $("[data-person-card-months]", cardEl);
            var note = noteEl ? noteEl.value.trim() : "";
            if (!extend && note.length < 5) {
              var n = $("[data-card-note]", cardEl);
              if (n) n.textContent = "Для отзыва нужно основание — не короче пяти символов.";
              return;
            }
            function sendLife() {
              btn.disabled = true;
              var call = extend
                ? Store.cardExtend(lifeCard.id, monthsEl ? Number(monthsEl.value) || 12 : 12, note)
                : Store.cardRevoke(lifeCard.id, note);
              call.then(function () { openCard(u.id); }, function (err) {
                btn.disabled = false;
                if (err && err.needConfirm && confirmSlot) {
                  askConfirm(confirmSlot, $("[data-card-note]", cardEl), sendLife);
                  return;
                }
                var n = $("[data-card-note]", cardEl);
                if (n) n.textContent = (err && err.message) || "Не удалось сохранить решение.";
              });
            }
            sendLife();
          });
        });

        var inviteInterview = $("[data-invite-interview]", cardEl);
        if (inviteInterview) inviteInterview.addEventListener("click", function () {
          var field = $("[data-msg-text]", cardEl);
          var note = $("[data-msg-note]", cardEl);
          if (field && field.value.trim() && !window.confirm("Заменить текст сообщения заготовкой приглашения?")) return;
          if (field) {
            field.value = "Здравствуйте, " + u.name + "! Приглашаем вас на собеседование с редакцией. Пожалуйста, напишите через поддержку, когда вам удобно. Мы согласуем время и способ связи.";
            field.focus();
          }
          if (note) note.textContent = "Приглашение ещё не отправлено. Проверьте текст и нажмите «Отправить».";
        });

        var tplSel = $("[data-msg-tpl]", cardEl);
        if (tplSel && Store.mailTemplates) {
          Store.mailTemplates().then(function (res) {
            (res.templates || []).forEach(function (t) {
              var o = document.createElement("option");
              o.value = t.key;
              o.textContent = t.name;
              tplSel.appendChild(o);
            });
          }, function () {});
          tplSel.addEventListener("change", function () {
            if (!tplSel.value) return;
            var field = $("[data-msg-text]", cardEl);
            var note = $("[data-msg-note]", cardEl);
            if (note) note.textContent = "Вставляем шаблон…";
            Store.mailTemplatePreview(tplSel.value).then(function (pv) {
              if (field) field.value = (pv.subject ? pv.subject + "\n\n" : "") + (pv.text || "");
              if (note) note.textContent = "Шаблон вставлен — отредактируйте текст под человека и отправьте.";
            }, function (err) {
              if (note) note.textContent = (err && err.message) || "Шаблон не открылся.";
            });
          });
        }

        function saveDocFile(file, note) {
          var url = URL.createObjectURL(file.blob);
          var a = document.createElement("a");
          a.href = url;
          a.download = file.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
          if (note) note.textContent = "PDF готов: " + file.filename;
        }
        var certBtn = $("[data-person-cert]", cardEl);
        if (certBtn) certBtn.addEventListener("click", function () {
          var note = $("[data-person-doc-note]", cardEl);
          certBtn.disabled = true;
          if (note) note.textContent = "Готовим справку…";
          Store.personCertPdf(u.id).then(function (file) {
            certBtn.disabled = false;
            saveDocFile(file, note);
            var refresh = $("[data-person-doc-vault] [data-doc-vault-refresh]", cardEl);
            if (refresh) refresh.click();
          }, function (err) {
            certBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Справка не собралась.";
          });
        });
        var thanksBtn = $("[data-person-thanks]", cardEl);
        if (thanksBtn) thanksBtn.addEventListener("click", function () {
          var note = $("[data-person-doc-note]", cardEl);
          var text = window.prompt("За что благодарим? Текст войдёт в документ:", "");
          if (text === null) return;
          if (text.trim().length < 20) { if (note) note.textContent = "Минимум 20 символов."; return; }
          thanksBtn.disabled = true;
          if (note) note.textContent = "Готовим благодарность…";
          Store.personThanksPdf(u.id, text.trim()).then(function (file) {
            thanksBtn.disabled = false;
            saveDocFile(file, note);
            var refresh = $("[data-person-doc-vault] [data-doc-vault-refresh]", cardEl);
            if (refresh) refresh.click();
          }, function (err) {
            thanksBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Благодарность не собралась.";
          });
        });
        var pnoteBtn = $("[data-pnote-add]", cardEl);
        if (pnoteBtn) pnoteBtn.addEventListener("click", function () {
          var field = $("[data-pnote-text]", cardEl);
          var note = $("[data-pnote-note]", cardEl);
          var text = (field.value || "").trim();
          if (text.length < 5) { if (note) note.textContent = "Заметка слишком короткая."; return; }
          pnoteBtn.disabled = true;
          Store.personNote(u.id, text).then(function () {
            openCard(u.id);
          }, function (err) {
            pnoteBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Заметка не сохранилась.";
          });
        });
        var blockBtn = $("[data-person-block]", cardEl);
        if (blockBtn) blockBtn.addEventListener("click", function () {
          var reasonEl = $("[data-person-block-reason]", cardEl);
          var note = $("[data-person-status-note]", cardEl);
          var reason = (reasonEl && reasonEl.value || "").trim();
          if (reason.length < 5) { if (note) note.textContent = "Нужна причина — минимум 5 символов."; return; }
          if (!window.confirm("Приостановить участнику доступ? Войти он не сможет до восстановления.")) return;
          blockBtn.disabled = true;
          Store.personStatus(u.id, "suspended", reason).then(function () {
            openCard(u.id);
          }, function (err) {
            blockBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Статус не изменился.";
          });
        });
        var unblockBtn = $("[data-person-unblock]", cardEl);
        if (unblockBtn) unblockBtn.addEventListener("click", function () {
          var note = $("[data-person-status-note]", cardEl);
          unblockBtn.disabled = true;
          Store.personStatus(u.id, "active", "").then(function () {
            openCard(u.id);
          }, function (err) {
            unblockBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Статус не изменился.";
          });
        });

        var pointsBtn = $("[data-points-apply]", cardEl);
        if (pointsBtn && Store.pointsAdd) {
          pointsBtn.addEventListener("click", function () {
            var deltaEl = $("[data-points-delta]", cardEl);
            var reasonEl = $("[data-points-reason]", cardEl);
            var commentEl = $("[data-points-comment]", cardEl);
            var note = $("[data-points-note]", cardEl);
            var delta = Math.round(Number((deltaEl && deltaEl.value) || 0));
            if (!delta) { if (note) note.textContent = "Укажите сколько баллов: +10 или −5."; return; }
            if (Math.abs(delta) > 100) { if (note) note.textContent = "За раз — не больше 100 баллов."; return; }
            pointsBtn.disabled = true;
            if (note) note.textContent = "Сохраняем…";
            Store.pointsAdd(u.id, delta, reasonEl ? reasonEl.value : "manual",
              (commentEl && commentEl.value || "").trim()).then(function (res) {
              pointsBtn.disabled = false;
              var bal = $("[data-points-balance]", cardEl);
              if (bal) bal.textContent = String(res.balance || 0);
              if (note) note.textContent = res.skipped
                ? "Сервер пропустил операцию — см. историю баллов."
                : (delta > 0 ? "Начислено " : "Списано ") + Math.abs(delta) + " б. Новый баланс: " + (res.balance || 0) + ".";
              if (deltaEl) deltaEl.value = "";
              openCard(u.id);
            }, function (err) {
              pointsBtn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Баллы не применились.";
            });
          });
        }

        var sendBtn = $("[data-msg-send]", cardEl);
        if (sendBtn) {
          sendBtn.addEventListener("click", function () {
            var field = $("[data-msg-text]", cardEl);
            var text = (field.value || "").trim();
            var note = $("[data-msg-note]", cardEl);
            if (text.length < 3) {
              note.textContent = "Напишите сообщение.";
              return;
            }
            sendBtn.disabled = true;
            Store.userMessage(u.id, text).then(function (msg) {
              sendBtn.disabled = false;
              note.textContent = msg.mailed
                ? "Сохранено в кабинете. Письмо принято почтовым сервером; доставка не подтверждена." + (msg.mailStatusRecorded === false ? " Статус отправки не удалось сохранить в истории." : "")
                : "Сохранено в кабинете. Письмо не отправлено; проверьте настройки почты.";
              field.value = "";
            }, function (err) {
              sendBtn.disabled = false;
              note.textContent = (err && err.message) || "Не отправилось.";
            });
          });
        }

        var closeBtn = $("[data-close-card]", cardEl);
        if (closeBtn) closeBtn.addEventListener("click", closeCard);

        function after() { openCard(u.id); }
        var confirmSlot = $('[data-confirm-slot]', cardEl);
        function decision(fn, ok) {
          fn().then(ok, function (e) {
            if (e && e.needConfirm && confirmSlot) {
              askConfirm(confirmSlot, $('[data-pf-note]', cardEl), function () { decision(fn, ok); });
              return;
            }
            window.alert((e && e.message) || "Не удалось сохранить решение.");
          });
        }

        $$("[data-ed-ok]", cardEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var id = b.getAttribute("data-ed-ok");
            decision(function () { return Store.editorialReview(id, "approved", ""); }, after);
          });
        });
        $$("[data-ed-no]", cardEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var note = window.prompt("Основание отказа:", "");
            if (note === null) return;
            if (note.trim().length < 5) { window.alert("Нужно основание."); return; }
            var id = b.getAttribute("data-ed-no");
            decision(function () { return Store.editorialReview(id, "rejected", note.trim()); }, after);
          });
        });
        $$("[data-person-consent-decision]", cardEl).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var choice = btn.getAttribute("data-person-consent-decision");
            var id = btn.getAttribute("data-consent-id");
            var scan = btn.getAttribute("data-consent-scan");
            var status = $("[data-person-consent-status]", cardEl);
            var slot = $("[data-person-consent-confirm]", cardEl);
            var note = "";
            if (choice === "rejected") {
              note = window.prompt("Почему согласие возвращается участнику?", "");
              if (note === null) return;
              note = note.trim();
              if (note.length < 5) { status.textContent = "Укажите причину — минимум пять символов."; return; }
            }
            function send() {
              btn.disabled = true;
              status.textContent = "Сохраняем решение…";
              Store.consentReview(id, choice, note, scan).then(function () {
                status.textContent = "Решение сохранено.";
                if (openedId === u.id) openCard(u.id);
              }, function (err) {
                btn.disabled = false;
                if (err && err.needConfirm && slot) { askConfirm(slot, status, send); return; }
                status.textContent = (err && err.message) || "Не удалось сохранить решение.";
              });
            }
            send();
          });
        });
        $$("[data-pf-item-ok]", cardEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var points = window.prompt("Баллы за работу (0–50):", "5");
            if (points === null) return;
            var id = b.getAttribute("data-pf-item-ok");
            decision(function () { return Store.portfolioDecide(id, "approved", "", Number(points) || 0); }, after);
          });
        });
        $$("[data-pf-item-no]", cardEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var note = window.prompt("Основание отказа:", "");
            if (note === null) return;
            var id = b.getAttribute("data-pf-item-no");
            decision(function () { return Store.portfolioDecide(id, "rejected", note.trim(), 0); }, after);
          });
        });
        $$("[data-rc-issue]", cardEl).forEach(function (b) {
          b.addEventListener("click", function () {
            Store.recoveryIssue(b.getAttribute("data-rc-issue")).then(function (res) {
              window.alert(res.code ? "Код для " + u.name + ": " + res.code : "Код отправлен на " + u.email + ".");
              after();
            }, function (e) { window.alert(e.message); });
          });
        });
        $$("[data-rc-close]", cardEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var reason = window.prompt("Причина закрытия заявки:", "");
            if (reason === null) return;
            if (reason.trim().length < 5) {
              window.alert("Причина — минимум пять символов.");
              return;
            }
            Store.recoveryClose(b.getAttribute("data-rc-close"), reason.trim())
              .then(after, function (e) { window.alert(e.message); });
          });
        });
      }

      function clearFilters() {
        cat = "all";
        regionFilter = "";
        accessFilter = "";
        if (searchEl) searchEl.value = "";
        if (regionEl) regionEl.value = "";
        if (accessEl) accessEl.value = "";
        if (sortEl) sortEl.value = "new";
        sort = "new";
        draw();
      }

      function selectCategory(key) {
        cat = key || "all";
        draw();
      }

      function loadUsers() {
        if (refreshBtn) refreshBtn.disabled = true;
        if (statusEl) statusEl.textContent = all.length ? "Обновляем список…" : "Загружаем список…";
        Store.usersList().then(function (res) {
          if (res && res.error) {
            if (statusEl) statusEl.textContent = "Не обновлено: " + res.error;
            if (!all.length) {
              listEl.innerHTML = '<div class="people-empty"><b>Список пока недоступен</b>' +
                '<p>Проверьте соединение и попробуйте обновить ещё раз.</p></div>';
            }
            return;
          }
          all = (res && res.users) || [];
          roles = (res && res.roles) || roles;
          fillFilterOptions();
          if (statusEl) statusEl.textContent = "Обновлено в " + new Date().toLocaleTimeString("ru-RU", {
            hour: "2-digit", minute: "2-digit"
          });
          draw();
        }, function (err) {
          if (statusEl) statusEl.textContent = "Не обновлено: " + ((err && err.message) || "сервер недоступен.");
          if (!all.length) {
            listEl.innerHTML = '<div class="people-empty"><b>Список пока недоступен</b>' +
              '<p>Проверьте соединение и попробуйте обновить ещё раз.</p></div>';
          }
        }).then(function () {
          if (refreshBtn) refreshBtn.disabled = false;
        }, function () {
          if (refreshBtn) refreshBtn.disabled = false;
        });
      }

      function exportCsv() {
        if (!visible.length) return;
        var head = ["Имя", "Почта", "Профиль", "Доступ", "Регион", "Редакция", "Регистрация", "Последняя активность",
          "Баллы", "Пресс-карта", "Согласие на обработку", "Согласие на распространение", "Почта подтверждена", "Статус", "Есть заявка"];
        function cell(value) {
          var text = String(value == null ? "" : value).replace(/[\r\n]+/g, " ");
          if (/^\s*[=+\-@]/.test(text)) text = "'" + text;
          return '"' + text.replace(/"/g, '""') + '"';
        }
        var rows = visible.map(function (u) {
          var card = u.cardStatus === "issued"
            ? (u.cardNumber || "") + (u.cardValidUntil ? " до " + u.cardValidUntil : "")
            : (u.cardStatus || "нет");
          var consent = u.consent === "approved" ? "принято" : u.consent === "pending" ? "на проверке"
            : u.consent === "rejected" ? "нужно исправить" : "нет";
          var distribution = u.distributionConsent === "approved" ? "принято"
            : u.distributionConsent === "pending" ? "на проверке"
              : u.distributionConsent === "rejected" ? "нужно исправить" : "нет";
          return [u.name, u.email, u.craft, u.access || "Пользователь", regionName(u.region) || "", u.editorialName,
            u.createdAt, u.lastSeen, Number(u.points) || 0, card, consent, distribution,
            u.emailVerified ? "да" : "нет", u.status === "suspended" ? "приостановлен" : "активен",
            u.hasRequests || u.recoveryOpen ? "да" : "нет"].map(cell).join(";");
        });
        var blob = new Blob(["\uFEFF" + head.map(cell).join(";") + "\n" + rows.join("\n")],
          { type: "text/csv;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = "smena-lyudi.csv";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        if (statusEl) statusEl.textContent = "Экспортировано: " + visible.length + " строк по текущим фильтрам.";
      }

      if (searchEl) searchEl.addEventListener("input", draw);
      if (regionEl) regionEl.addEventListener("change", function () {
        regionFilter = regionEl.value || "";
        draw();
      });
      if (accessEl) accessEl.addEventListener("change", function () {
        accessFilter = accessEl.value || "";
        draw();
      });
      if (sortEl) sortEl.addEventListener("change", function () {
        sort = sortEl.value || "new";
        draw();
      });
      $$("[data-cat]", workspace).forEach(function (b) {
        b.addEventListener("click", function () { selectCategory(b.getAttribute("data-cat")); });
      });
      $$("[data-people-shortcut]", workspace).forEach(function (b) {
        b.addEventListener("click", function () { selectCategory(b.getAttribute("data-people-shortcut")); });
      });
      if (refreshBtn) refreshBtn.addEventListener("click", loadUsers);
      if (csvBtn) csvBtn.addEventListener("click", exportCsv);
      loadUsers();
    }

    /* Диагностика: почему не пускает и что с сервером. */
    function mountDiag(host) {
      var old = $("[data-diag-admin]");
      if (old) old.remove();
      if (!Store.diag) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-diag-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Сервер</span>' +
        "<h2>Состояние проекта</h2>" +
        '<p class="sec-head__text">Проверка без паролей и личных данных: сколько аккаунтов, ' +
        "можно ли писать файлы, настроена ли почта.</p></div></div>" +
        '<div class="panel" style="padding:20px"><div class="diag" data-diag-list>' +
        '<p class="form__note">Проверяем…</p></div>' +
        '<div class="diag" style="margin-top:6px"><div class="diag__row" data-diag-accounts><span>Аккаунтов на сервере</span><b>…</b></div></div>' +
        '<div class="row" style="gap:10px;flex-wrap:wrap;margin-top:12px">' +
        '<button class="btn btn--ghost btn--sm" type="button" data-diag-refresh>Проверить снова</button>' +
        '<label class="switch" style="margin:0"><input type="checkbox" data-diag-auto>' +
        "<span><b>Обновлять каждые 30 секунд</b></span></label></div>" +
        '<div class="audit" style="margin-top:22px"><span class="kicker">Журнал действий</span>' +
        '<p class="form__note">Кто и когда менял роли, карты, почту и состояние сайта. ' +
        "Последние 120 записей.</p>" +
        '<div class="diag" data-audit-list><p class="form__note">Загружаем…</p></div></div></div>';
      host.appendChild(section);

      var listEl = $("[data-diag-list]", section);

      function row(label, value, good) {
        return '<div class="diag__row"><span>' + esc(label) + '</span><b class="' +
          (good === false ? "is-bad" : good === true ? "is-good" : "") + '">' + esc(String(value)) + "</b></div>";
      }

      var autoTimer = null;
      var autoEl = $("[data-diag-auto]", section);
      if (autoEl) autoEl.addEventListener("change", function () {
        if (autoEl.checked) autoTimer = window.setInterval(load, 30000);
        else window.clearInterval(autoTimer);
      });

      function load() {
        listEl.innerHTML = '<p class="form__note">Проверяем…</p>';
        Store.diag().then(function (d) {
          if (!d) {
            listEl.innerHTML = '<p class="form__note">Сервер не отвечает.</p>';
            return;
          }
          listEl.innerHTML =
            row("PHP", d.php) +
            row("Подтверждение действий", "код на почту") +
            row("Сборка интерфейса", (SC && SC.build) || "—") +
            row("Материалов", d.posts) +
            row("Запись данных", d.data_writable ? "разрешена" : "запрещена", !!d.data_writable) +
            row("Загрузка медиа", d.uploads_writable ? "разрешена" : "запрещена", !!d.uploads_writable) +
            row("Почта", d.mail_configured ? "настроена" : "не настроена", !!d.mail_configured) +
            row("Попыток входа за час", d.rate_entries) +
            row("Время сервера", fmtDate(d.server_time));
        });
        if (Store.whoami) {
          Store.whoami().then(function (info) {
            var el = $("[data-diag-accounts]", section);
            if (el) el.outerHTML = row("Аккаунтов на сервере", (info && info.accounts) || 0);
          }, function () {});
        }
      }

      var auditEl = $("[data-audit-list]", section);

      function loadAudit() {
        if (!auditEl || !Store.adminLog) return;
        auditEl.innerHTML = '<p class="form__note">Загружаем…</p>';
        Store.adminLog().then(function (res) {
          var rows = (res && res.entries) || [];
          if (!rows.length) {
            auditEl.innerHTML = '<p class="form__note">Пока пусто: действий ещё не было.</p>';
            return;
          }
          auditEl.innerHTML = rows
            .map(function (e) {
              return '<div class="diag__row"><span>' + esc(fmtWhen(e.at)) + " · " + esc(e.who) +
                "</span><b>" + esc(auditActionLabel(e.action)) + (e.details ? " — " + esc(e.details) : "") + "</b></div>";
            })
            .join("");
        });
      }

      var btn = $("[data-diag-refresh]", section);
      if (btn) {
        btn.addEventListener("click", function () {
          load();
          loadAudit();
        });
      }
      loadAudit();

      load();
    }

    /* Почта: настройки SMTP и проверка письмом. Пароль наружу не отдаём. */
    /* --- Задачи команды: у сотрудника — свои, у редакции — все --------- */

    function mountTasksAdmin(host) {
      if (!Store.tasksList) return;
      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:8px");
      section.setAttribute("data-tasks-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Работа</span>' +
        "<h2>Задачи команды</h2>" +
        '<p class="sec-head__text">Задачи для сотрудников, редакции и основателей: кому, к какому ' +
        "сроку и на каком этапе.</p></div></div>" +
        '<div class="panel" style="padding:20px">' +
        '<div class="mail-grid">' +
        '<div class="field"><label>Задача</label><input type="text" data-t-title placeholder="Что нужно сделать"></div>' +
        '<div class="field"><label>Кому</label><select data-t-assignee><option value="">— выберите —</option></select></div>' +
        '<div class="field"><label>Группа</label><select data-t-group><option value="">— или группа —</option>' +
        '<option value="founders">Основатели</option><option value="editorial">Редакция</option>' +
        '<option value="staff">Сотрудники</option></select></div>' +
        '<div class="field"><label>Срок</label><input type="date" data-t-due></div>' +
        '<div class="field"><label>Приоритет</label><select data-t-priority><option value="low">Обычная</option>' +
        '<option value="high">Важная</option><option value="urgent">Срочная</option></select></div>' +
        "</div>" +
        '<div class="field" style="margin-top:10px"><label>Описание</label>' +
        '<textarea data-t-desc rows="3" placeholder="Подробности, ссылки, критерии готовности"></textarea></div>' +
        '<div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn btn--accent btn--sm" type="button" data-t-create>Поставить задачу</button>' +
        '<span class="form__note" data-t-note style="align-self:center"></span></div>' +
        '<div data-t-list style="margin-top:16px"></div></div>';
      host.appendChild(section);

      var noteEl = $("[data-t-note]", section);
      var listEl = $("[data-t-list]", section);
      var assigneeEl = $("[data-t-assignee]", section);

      function loadPeople() {
        if (!Store.usersList) return;
        Store.usersList().then(function (res) {
          var users = (res && res.users) || [];
          assigneeEl.innerHTML = '<option value="">— выберите —</option>' + users.map(function (u) {
            return '<option value="' + esc(u.id) + '">' + esc(u.name) + " · " + esc(u.access || "") + "</option>";
          }).join("");
        }, function () {});
      }

      function refresh() {
        Store.tasksList().then(function (res) {
          listEl.innerHTML = res.tasks.length
            ? res.tasks.map(function (t) { return taskCard(t, res.statuses); }).join("")
            : '<p class="form__note">Задач нет.</p>';
          bindTaskCards(listEl, res.statuses, refresh);
        }, function (err) {
          listEl.innerHTML = '<p class="form__note">' + esc(err.message) + "</p>";
        });
      }

      $("[data-t-create]", section).addEventListener("click", function () {
        var group = $("[data-t-group]", section).value;
        var assignee = assigneeEl.value;
        if (!assignee) group = group || "staff";
        noteEl.textContent = "Сохраняем…";
        Store.tasksCreate({
          title: $("[data-t-title]", section).value,
          description: $("[data-t-desc]", section).value,
          assignee: assignee,
          group: assignee ? "" : group,
          due: $("[data-t-due]", section).value,
          priority: $("[data-t-priority]", section).value,
        }).then(function () {
          noteEl.textContent = "Задача поставлена.";
          $("[data-t-title]", section).value = "";
          $("[data-t-desc]", section).value = "";
          refresh();
        }, function (err) { noteEl.textContent = err.message; });
      });

      loadPeople();
      refresh();
    }

    /* --- Двухфакторный вход: код на почту вместо «пароля редакции» ------ */
    /* --- Удаление аккаунта из кабинета ---------------------------------- */
    /* --- Почта: ящики домена, чтение, отправка, шаблоны --------------------- */
    function mountMailClient(host) {
      if (!Store.mailBoxes) return;
      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:8px");
      section.setAttribute("data-mail-client", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Почта проекта</span>' +
        "<h2>Почта</h2>" +
        '<p class="sec-head__text">Слева — ящики и папки, в середине письма, справа открытое письмо. ' +
        "Читать, отвечать, пересылать и отправлять можно прямо здесь; пароли ящиков хранятся на " +
        "сервере и в браузер не возвращаются.</p></div></div>" +
        '<div class="mail-app">' +
          '<aside class="mail-side">' +
            '<button class="btn btn--accent btn--sm mail-side__write" type="button" data-mail-write>Написать письмо</button>' +
            '<div class="mail-side__label">Ящики</div>' +
            '<div class="mail-side__boxes" data-mailboxes></div>' +
            '<div class="mail-side__label">Папки</div>' +
            '<div class="mail-side__folders" data-mail-folders></div>' +
            '<div class="mail-side__label">Ещё</div>' +
            '<button class="mail-side__link" type="button" data-mail-drafts>Черновики</button>' +
            '<button class="mail-side__link" type="button" data-mail-templates>Шаблоны писем</button>' +
            '<button class="mail-side__link" type="button" data-mail-log>Журнал отправок</button>' +
          "</aside>" +
          '<section class="mail-list-wrap">' +
            '<div class="mail-bar">' +
              '<input type="search" data-mail-q placeholder="Поиск по письмам">' +
              '<button class="btn btn--ghost btn--sm" type="button" data-mail-refresh>Обновить</button>' +
            "</div>" +
            '<p class="mail-state" data-mail-state></p>' +
            '<div class="mail-list" data-mail-list>' +
              '<p class="form__note" style="padding:18px">Загружаем письма…</p></div>' +
          "</section>" +
          '<section class="mail-read" data-mail-read>' +
            '<div class="mail-empty"><b>Письмо не выбрано</b>' +
            "<p>Выберите ящик и папку слева, затем письмо в списке — оно откроется здесь.</p></div>" +
          "</section>" +
        "</div>" +
        '<div data-mail-compose></div>' +
        '<div data-mail-templates-box style="margin-top:14px"></div>';
      host.appendChild(section);

      var boxesEl = $("[data-mailboxes]", section);
      var listEl = $("[data-mail-list]", section);
      var readEl = $("[data-mail-read]", section);
      var composeEl = $("[data-mail-compose]", section);
      var stateEl = $("[data-mail-state]", section);
      var foldersEl = $("[data-mail-folders]", section);
      var qEl = $("[data-mail-q]", section);
      var templatesEl = $("[data-mail-templates-box]", section);
      var state = { box: "editorial", boxes: [], letters: [], msg: null, folder: "INBOX", search: "", offline: false };

      function note(text, isError) {
        if (!stateEl) return;
        stateEl.textContent = text || "";
        stateEl.style.color = isError ? "#a11" : "";
      }

      function boxLabel(key) {
        var found = state.boxes.filter(function (b) { return b.key === key; })[0];
        return found ? found.label + " · " + found.address : key;
      }

      function drawBoxes() {
        boxesEl.innerHTML = state.boxes.map(function (b) {
          var on = b.key === state.box ? " is-on" : "";
          return '<button class="mail-box' + on + '" type="button" data-box="' + esc(b.key) + '">' +
            '<span class="mail-box__label">' + esc(b.label) +
            (b.ready ? "" : '<span class="mail-box__off">не подключён</span>') + "</span>" +
            '<span class="mail-box__addr">' + esc(b.address) + "</span></button>";
        }).join("") || '<p class="form__note">Ящики не загрузились. Проверьте связь и нажмите «Обновить».</p>';
        $$("[data-box]", boxesEl).forEach(function (b) {
          b.addEventListener("click", function () {
            state.box = b.getAttribute("data-box");
            state.msg = null;
            state.folder = "INBOX";
            readEl.innerHTML = '<div class="mail-empty"><b>Письмо не выбрано</b>' +
              "<p>Выберите письмо в списке.</p></div>";
            drawBoxes();
            loadFolders();
            load();
          });
        });
      }

      /* Папки берём у самого ящика: у редакции их девять, у нового — пять.
         Названия сервера переводим на русский, незнакомые показываем как есть. */
      function folderLabel(name) {
        var low = String(name || "").toLowerCase();
        if (low === "inbox") return "Входящие";
        if (low === "sent" || low === "sent items" || low === "отправленные") return "Отправленные";
        if (low === "drafts" || low === "черновики") return "Черновики";
        if (low === "trash" || low === "deleted" || low === "корзина") return "Корзина";
        if (low === "junk" || low === "spam" || low === "спам") return "Спам";
        if (low === "archive" || low === "архив") return "Архив";
        return name;
      }

      function drawFolders(names) {
        var order = ["inbox", "sent", "drafts", "archive", "junk", "trash"];
        names = (names || []).slice().sort(function (a, b) {
          var ia = order.indexOf(String(a).toLowerCase());
          var ib = order.indexOf(String(b).toLowerCase());
          if (ia < 0) ia = 50;
          if (ib < 0) ib = 50;
          return ia - ib;
        });
        if (!names.length) names = ["INBOX", "Sent", "Drafts", "Archive", "Junk", "Trash"];
        function folderBtn(n) {
          var on = n === state.folder ? " is-on" : "";
          return '<button class="mail-folder' + on + '" type="button" data-folder="' + esc(n) + '">' +
            esc(folderLabel(n)) + "</button>";
        }
        var MAIN = ["inbox", "sent", "drafts", "archive", "junk", "trash"];
        var mainFolders = names.filter(function (n) {
          return MAIN.indexOf(String(n).toLowerCase()) !== -1;
        });
        var otherFolders = names.filter(function (n) {
          return MAIN.indexOf(String(n).toLowerCase()) === -1;
        });
        foldersEl.innerHTML = mainFolders.map(folderBtn).join("") +
          (otherFolders.length
            ? '<details class="mail-more"><summary>Ещё папки · ' + otherFolders.length + "</summary>" +
              otherFolders.map(folderBtn).join("") + "</details>"
            : "");
        $$("[data-folder]", foldersEl).forEach(function (b) {
          b.addEventListener("click", function () {
            state.folder = b.getAttribute("data-folder");
            state.msg = null;
            readEl.innerHTML = '<div class="mail-empty"><b>Письмо не выбрано</b>' +
              "<p>Выберите письмо в списке.</p></div>";
            drawFolders(names);
            load();
          });
        });
      }

      function loadFolders() {
        if (!Store.mailFolders) { drawFolders([]); return; }
        drawFolders([]);
        Store.mailFolders(state.box).then(function (res) {
          drawFolders((res && res.folders) || []);
        }, function () { drawFolders([]); });
      }


      function drawLetters() {
        if (!state.letters.length) {
          listEl.innerHTML = '<p class="form__note" style="padding:18px">' +
            (state.search ? "По запросу ничего не нашлось." : "В этой папке писем нет.") + "</p>";
          return;
        }
        listEl.innerHTML = state.letters.map(function (m) {
          var from = String(m.from || "неизвестный");
          var name = from.replace(/<[^>]*>/g, "").replace(/"/g, "").trim();
          var addr = (from.match(/[^\s<>"]+@[^\s<>"]+/) || [""])[0];
          var letter = String(name || addr || "?").replace(/^\s+/, "").charAt(0).toUpperCase();
          return '<button type="button" class="mail-row' + (m.seen ? "" : " is-unread") +
            (state.msg && state.msg.uid === m.uid ? " is-open" : "") + '" data-uid="' + m.uid + '">' +
            '<span class="mail-row__ava">' + esc(letter) + "</span>" +
            '<span class="mail-row__main">' +
              '<span class="mail-row__top"><span class="mail-row__from">' + esc(name || addr) + "</span>" +
              '<span class="mail-row__date">' + esc(fmtMailDate(m.date)) + "</span></span>" +
              '<span class="mail-row__subj">' + esc(m.subject || "(без темы)") + "</span>" +
              '<span class="mail-row__prev">' + esc(addr) + "</span>" +
            "</span>" +
            (m.flagged ? '<span class="mail-row__star" title="Избранное">★</span>' : "") +
            (m.seen ? "" : '<span class="mail-row__dot" title="Не прочитано"></span>') +
            "</button>";
        }).join("");
        $$("[data-uid]", listEl).forEach(function (btn) {
          btn.addEventListener("click", function () { openLetter(Number(btn.getAttribute("data-uid"))); });
        });
      }

      function load() {
        note("Читаем ящик…");
        Store.mailList({ key: state.box, folder: state.folder, q: state.search, limit: 30 })
          .then(function (res) {
            state.letters = res.messages || [];
            drawLetters();
            note("Писем в папке: " + (res.total || 0) + (state.search ? ", найдено: " + (res.matched || 0) : ""));
          }, function (err) {
            state.letters = [];
            listEl.innerHTML = '<p class="form__note" style="padding:18px">Ящик не открылся.</p>';
            note((err && err.message) || "Ящик не открылся.", true);
          });
      }

      function attachList(msg) {
        if (!msg.attachments || !msg.attachments.length) return "";
        return '<div style="margin-top:14px"><b>Вложения</b><div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px">' +
          msg.attachments.map(function (a) {
            return '<button class="btn btn--ghost btn--sm" type="button" data-attach="' + a.index + '">' +
              esc(a.name) + " · " + Math.max(1, Math.round((a.size || 0) / 1024)) + " КБ</button>";
          }).join("") + "</div></div>";
      }

      function openLetter(uid) {
        note("Открываем письмо…");
        Store.mailGet({ key: state.box, folder: state.folder, uid: uid }).then(function (msg) {
          state.msg = msg;
          note("");
          readEl.innerHTML =
            "<h3 style=\"margin:0 0 6px\">" + esc(msg.subject || "(без темы)") + "</h3>" +
            '<p class="form__note" style="margin:0 0 12px">От: ' + esc(msg.from) + " · Кому: " + esc(msg.to) +
            " · " + esc(fmtMailDate(msg.date)) + "</p>" +
            '<div class="mail-body">' +
            (msg.html
              ? '<iframe class="mail-frame" sandbox="" referrerpolicy="no-referrer" title="Письмо" ' +
                'srcdoc="' + String(msg.html).replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"></iframe>'
              : "<p>" + esc(msg.text || "(пустое письмо)").replace(/\n/g, "</p><p>") + "</p>") +
            "</div>" + attachList(msg) +
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:16px">' +
            '<button class="btn btn--accent btn--sm" type="button" data-mail-reply>Ответить</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-mail-forward>Переслать</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-mail-fav>В избранное</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-mail-archive>В архив</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-mail-trash>В корзину</button>' +
            "</div>";
          $$("[data-attach]", readEl).forEach(function (b) {
            b.addEventListener("click", function () {
              var idx = Number(b.getAttribute("data-attach"));
              b.disabled = true;
              Store.mailAttachment({ key: state.box, folder: state.folder, uid: msg.uid, index: idx })
                .then(function (file) {
                  b.disabled = false;
                  var a = document.createElement("a");
                  a.href = file.data;
                  a.download = file.name || "файл";
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                }, function (err) { b.disabled = false; note((err && err.message) || "Вложение не скачалось.", true); });
            });
          });
          var reply = $("[data-mail-reply]", readEl);
          if (reply) reply.addEventListener("click", function () {
            var addr = (String(msg.from).match(/[^\s<>"]+@[^\s<>"]+/) || [""])[0];
            openCompose({ to: addr, subject: /^re:/i.test(msg.subject) ? msg.subject : "Re: " + msg.subject, inReplyTo: msg.messageId });
          });
          var fwd = $("[data-mail-forward]", readEl);
          if (fwd) fwd.addEventListener("click", function () {
            openCompose({ subject: "Fwd: " + msg.subject, text: "\n\n--- Пересланное письмо ---\nОт: " + msg.from + "\n" + (msg.text || "") });
          });
          var fav = $("[data-mail-fav]", readEl);
          if (fav) fav.addEventListener("click", function () {
            Store.mailFlag({ key: state.box, folder: state.folder, uid: msg.uid, flag: "\\Flagged", value: true })
              .then(function () { note("Письмо в избранном."); }, function (e) { note(e.message, true); });
          });
          var arch = $("[data-mail-archive]", readEl);
          if (arch) arch.addEventListener("click", function () {
            Store.mailMove({ key: state.box, folder: state.folder, uid: msg.uid, to: "Archive" })
              .then(function () { note("Письмо в архиве."); load(); readEl.innerHTML = ""; }, function (e) { note(e.message, true); });
          });
          var trash = $("[data-mail-trash]", readEl);
          if (trash) trash.addEventListener("click", function () {
            Store.mailMove({ key: state.box, folder: state.folder, uid: msg.uid, to: "Trash" })
              .then(function () { note("Письмо в корзине."); load(); readEl.innerHTML = ""; }, function (e) { note(e.message, true); });
          });
        }, function (err) { note((err && err.message) || "Письмо не открылось.", true); });
      }

      function openCompose(prefill) {
        prefill = prefill || {};
        var currentBox = state.box;
        composeEl.innerHTML =
          '<div class="panel" style="padding:20px;margin-bottom:14px">' +
          '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">' +
          "<h3 style=\"margin:0\">Новое письмо</h3>" +
          '<span class="form__note">Отправитель: <b>' + esc(boxLabel(currentBox)) + "</b></span>" +
          '<button class="btn btn--ghost btn--sm" type="button" data-c-close>Закрыть</button></div>' +
          '<div class="mail-grid">' +
          '<div class="field"><label>Кому</label><input type="text" data-c-to placeholder="author@example.ru"></div>' +
          '<div class="field"><label>Копия</label><input type="text" data-c-cc placeholder="необязательно"></div>' +
          '<div class="field"><label>Скрытая копия</label><input type="text" data-c-bcc placeholder="необязательно"></div>' +
          '<div class="field"><label>Тема</label><input type="text" data-c-subject placeholder="О чём письмо"></div>' +
          '<div class="field"><label>Шаблон</label><select data-compose-tpl>' +
          '<option value="">— начать с чистого листа —</option></select></div>' +
          "</div>" +
          '<div class="field" style="margin-top:10px"><label>Текст</label>' +
          '<textarea data-c-text rows="8" placeholder="Текст письма. Пробелы и абзацы сохраняются."></textarea></div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center">' +
          '<select data-c-ai-task style="max-width:240px">' +
          '<option value="improve">Улучшить текст</option>' +
          '<option value="compose">Создать с помощью ИИ</option>' +
          '<option value="spelling">Орфография и пунктуация</option>' +
          '<option value="official">Официальный тон</option>' +
          '<option value="friendly">Дружелюбный тон</option>' +
          '<option value="shorten">Сократить</option>' +
          '<option value="subject">Придумать тему</option>' +
          '<option value="reply">Ответить на обращение</option>' +
          '<option value="business">Деловая переписка</option>' +
          '<option value="translate_en">Перевести на английский</option>' +
          '<option value="translate_ru">Перевести на русский</option>' +
          '<option value="adapt">Подогнать под адресата</option></select>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-c-ai-go>ИИ-помощник</button>' +
          '<span class="form__note" data-c-ai-note style="align-self:center"></span></div>' +
          '<div data-c-ai-box></div>' +
          '<div class="row" style="gap:10px;flex-wrap:wrap;margin-top:10px">' +
          '<label class="btn btn--ghost btn--sm" style="cursor:pointer">Приложить файл' +
          '<input type="file" data-c-file multiple style="display:none"></label>' +
          '<span class="form__note" data-c-files style="align-self:center">до 6 файлов, 8 МБ вместе</span>' +
          "</div>" +
          '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">' +
          '<button class="btn btn--accent btn--sm" type="button" data-c-send>Отправить</button>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-c-preview>Предпросмотр</button>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-c-draft>Сохранить черновик</button>' +
          "</div>" +
          '<p class="form__note" data-c-note style="margin-top:10px"></p>' +
          '<div data-c-preview-box></div></div>';

        var toEl = $("[data-c-to]", composeEl);
        var ccEl = $("[data-c-cc]", composeEl);
        var bccEl = $("[data-c-bcc]", composeEl);
        var subjEl = $("[data-c-subject]", composeEl);
        var textEl = $("[data-c-text]", composeEl);
        var noteEl = $("[data-c-note]", composeEl);
        var filesEl = $("[data-c-files]", composeEl);
        var attachments = [];
        var draftId = prefill.draftId || "";

        if (prefill.to) toEl.value = prefill.to;
        if (prefill.subject) subjEl.value = prefill.subject;
        if (prefill.text) textEl.value = prefill.text;

        $("[data-c-close]", composeEl).addEventListener("click", function () { composeEl.innerHTML = ""; });

        $("[data-c-file]", composeEl).addEventListener("change", function (e) {
          var files = Array.prototype.slice.call(e.target.files || []);
          var total = attachments.reduce(function (n, f) { return n + f.size; }, 0);
          files.forEach(function (f) {
            if (attachments.length >= 6) return;
            if (f.size > 5 * 1024 * 1024) { noteEl.textContent = "Файл «" + f.name + "» больше 5 МБ."; return; }
            total += f.size;
            if (total > 8 * 1024 * 1024) { noteEl.textContent = "Вложения весят больше 8 МБ."; return; }
            var reader = new FileReader();
            reader.onload = function () {
              attachments.push({ name: f.name, size: f.size, data: String(reader.result) });
              filesEl.textContent = attachments.map(function (a) { return a.name; }).join(", ");
            };
            reader.readAsDataURL(f);
          });
          e.target.value = "";
        });

        function localPreview() {
          var box = $("[data-c-preview-box]", composeEl);
          box.innerHTML = '<div class="mail-preview"><div class="mail-preview__head">Смена контента</div>' +
            "<b>" + esc(subjEl.value || "(без темы)") + "</b>" +
            "<p>" + esc(textEl.value || "").replace(/\n/g, "<br>") + "</p>" +
            '<div class="mail-preview__foot">Письмо от ' + esc(boxLabel(currentBox)) + "</div></div>";
        }

        $("[data-c-preview]", composeEl).addEventListener("click", localPreview);

        /* ИИ: только предлагает текст, вставка — по кнопке, отправка — вручную */
        var aiGo = $("[data-c-ai-go]", composeEl);
        if (aiGo) aiGo.addEventListener("click", function () {
          var note = $("[data-c-ai-note]", composeEl);
          var box2 = $("[data-c-ai-box]", composeEl);
          aiGo.disabled = true;
          note.textContent = "Помощник думает…";
          Store.aiAssist({
            task: $("[data-c-ai-task]", composeEl).value,
            subject: subjEl.value,
            text: textEl.value,
            to: toEl.value,
          }).then(function (res) {
            aiGo.disabled = false;
            note.textContent = res.note || "";
            box2.innerHTML = '<div class="mail-preview"><b>Предложение помощника</b>' +
              '<p style="white-space:pre-wrap;margin:8px 0 12px">' + esc(res.text) + "</p>" +
              '<div class="row" style="gap:8px;flex-wrap:wrap">' +
              '<button class="btn btn--sm" type="button" data-ai-insert>Вставить в текст</button>' +
              '<button class="btn btn--ghost btn--sm" type="button" data-ai-drop>Убрать</button></div></div>';
            $("[data-ai-insert]", box2).addEventListener("click", function () {
              textEl.value = res.text;
              box2.innerHTML = "";
              note.textContent = "Текст вставлен. Проверьте и отправьте сами.";
            });
            $("[data-ai-drop]", box2).addEventListener("click", function () { box2.innerHTML = ""; });
          }, function (err) {
            aiGo.disabled = false;
            note.textContent = (err && err.message) || "Помощник недоступен.";
          });
        });

        $("[data-c-draft]", composeEl).addEventListener("click", function () {
          Store.mailDraftSave({
            id: draftId, box: currentBox, to: toEl.value, cc: ccEl.value, bcc: bccEl.value,
            subject: subjEl.value, text: textEl.value,
          }).then(function (res) {
            draftId = res.draft.id;
            noteEl.textContent = "Черновик сохранён.";
          }, function (err) { noteEl.textContent = err.message; });
        });

        var sendBtn = $("[data-c-send]", composeEl);
        sendBtn.addEventListener("click", function () {
          if (sendBtn.disabled) return;
          if (!toEl.value.trim()) { noteEl.textContent = "Укажите почту получателя."; return; }
          sendBtn.disabled = true;
          noteEl.textContent = "Отправляем…";
          var check = [currentBox, toEl.value.trim(), subjEl.value.trim(), textEl.value.slice(0, 200)].join("|");
          Store.mailSend({
            key: currentBox, to: toEl.value, cc: ccEl.value, bcc: bccEl.value,
            subject: subjEl.value, text: textEl.value, html: "",
            inReplyTo: prefill.inReplyTo || "", confirm: true, check: check,
            attachments: attachments.map(function (a) { return { name: a.name, data: a.data }; }),
            draftId: draftId,
          }).then(function (res) {
            sendBtn.disabled = false;
            noteEl.innerHTML = "<b>Письмо ушло.</b> Отправитель: " + esc(res.from) +
              (res.savedToSent ? ". Копия в «Отправленных»." : ". Копию в «Отправленных» сохранить не удалось — проверьте папку.");
            composeEl.innerHTML = "";
            readEl.innerHTML = '<p class="form__note">Письмо отправлено. Оно в папке «Отправленные».</p>';
            load();
          }, function (err) {
            sendBtn.disabled = false;
            noteEl.textContent = (err && err.message) || "Письмо не ушло.";
          });
        });

        /* Шаблон при создании письма: подставляет тему и текст, переменные {{...}} правите руками. */
        var composeTpl = composeEl.querySelector("[data-compose-tpl]");
        if (composeTpl && Store.mailTemplates) {
          Store.mailTemplates().then(function (res) {
            (res.templates || []).forEach(function (t) {
              var o = document.createElement("option");
              o.value = t.key;
              o.textContent = t.name;
              composeTpl.appendChild(o);
            });
          }, function () {});
          composeTpl.addEventListener("change", function () {
            if (!composeTpl.value) return;
            Store.mailTemplates().then(function (res2) {
              var t = (res2.templates || []).filter(function (x) { return x.key === composeTpl.value; })[0];
              if (!t) return;
              subjEl.value = t.subject || "";
              textEl.value = (t.body || "") + "\n\n(шаблон: замените {{...}} на свои значения)";
              noteEl.textContent = "Шаблон «" + t.name + "» вставлен.";
            }, function () {});
          });
        }
      }

      /* Журнал отправок: что и когда ушло с официальных адресов. */
      function openMailLog() {
        readEl.innerHTML = '<div class="mail-sheet"><div class="mail-sheet__head">' +
          '<span class="kicker">Почта</span><h3>Журнал отправок</h3>' +
          '<p class="form__note">Последние 300 писем, отправленных сайтом: уведомления, приглашения, ответы редакции.</p></div>' +
          '<p class="form__note">Загружаем…</p></div>';
        Store.mailLog().then(function (res) {
          var rows = res.entries || [];
          readEl.innerHTML = '<div class="mail-sheet"><div class="mail-sheet__head">' +
            '<span class="kicker">Почта</span><h3>Журнал отправок</h3>' +
            '<p class="form__note">Последние 300 писем, отправленных сайтом.</p></div>' +
            (rows.length
              ? '<div class="mail-sheet__list">' + rows.map(function (e) {
                return '<div class="mail-sheet__row"><div class="mail-sheet__main">' +
                  "<b>" + esc(e.subject || "(без темы)") + "</b>" +
                  '<span class="form__note">' + esc(e.to || "") + " · " + esc(fmtMailDate(e.at || e.createdAt || "")) +
                  (e.by ? " · " + esc(e.by) : "") + "</span></div>" +
                  '<span class="status ' + (e.ok === false ? "status--draft" : "status--pub") + '">' +
                  (e.ok === false ? "не ушло" : "отправлено") + "</span></div>";
              }).join("") + "</div>"
              : '<div class="mail-empty"><b>Писем пока нет</b><p>Как только сайт отправит письмо — оно появится здесь.</p></div>') +
            "</div>";
        }, function (err) {
          readEl.innerHTML = '<div class="mail-sheet"><p class="form__note">' + esc(err.message) + "</p></div>";
        });
      }

      function openTemplates() {
        readEl.innerHTML = '<div class="mail-sheet"><p class="form__note">Загружаем шаблоны…</p></div>';
        Store.mailTemplates().then(function (res) {
          readEl.innerHTML =
            '<div class="mail-sheet"><div class="mail-sheet__head"><span class="kicker">Письма проекта</span>' +
            '<h3>Шаблоны</h3>' +
            '<p class="form__note">Фирменный макет один для всех писем: логотип, заголовок, кнопка, ' +
            "колонтитул и причина получения. Текст можно поправить без правки кода.</p>" +
            "</div>" + '<div class="mail-template-list">' + res.templates.map(function (t) {
              return '<div class="mail-template-row" data-tpl="' + esc(t.key) + '"><div>' +
                "<b>" + esc(t.name) + "</b><br><span class=\"form__note\">" + esc(t.subject) + "</span></div>" +
                '<div class="row" style="gap:6px"><button class="btn btn--ghost btn--sm" type="button" data-tpl-preview="' +
                esc(t.key) + '">Предпросмотр</button>' +
                '<button class="btn btn--ghost btn--sm" type="button" data-tpl-test="' + esc(t.key) + '">Прислать себе</button>' +
                (res.canManage ? '<button class="btn btn--ghost btn--sm" type="button" data-tpl-edit="' + esc(t.key) + '">Редактировать</button>' : "") +
                "</div></div>";
            }).join("") + "</div>" +
            '<div data-tpl-preview-box style="margin-top:14px"></div>' +
            '<div data-tpl-log style="margin-top:18px"></div></div>';
          $$("[data-tpl-preview]", readEl).forEach(function (b) {
            b.addEventListener("click", function () {
              Store.mailTemplatePreview(b.getAttribute("data-tpl-preview")).then(function (res) {
                $("[data-tpl-preview-box]", readEl).innerHTML =
                  '<p class="form__note">Тема: ' + esc(res.subject) + "</p>" +
                  '<iframe sandbox="" title="Предпросмотр письма" style="width:100%;height:560px;border:1px solid #ddd;border-radius:10px;background:#fff" ' +
                  "srcdoc=\"" + String(res.html).replace(/"/g, "&quot;") + "\"></iframe>";
              }, function (err) { note(err.message, true); });
            });
          });
          $$("[data-tpl-test]", readEl).forEach(function (b) {
            b.addEventListener("click", function () {
              b.disabled = true;
              Store.mailTemplateTest(b.getAttribute("data-tpl-test")).then(function (res) {
                b.disabled = false;
                note("Тестовое письмо ушло на " + res.to + ".");
              }, function (err) { b.disabled = false; note(err.message, true); });
            });
          });
          $$("[data-tpl-edit]", readEl).forEach(function (b) {
            b.addEventListener("click", function () {
              var key = b.getAttribute("data-tpl-edit");
              var t = res.templates.filter(function (x) { return x.key === key; })[0];
              if (!t) return;
              var box = $("[data-tpl-preview-box]", readEl);
              box.innerHTML =
                '<div class="panel" style="padding:18px"><span class="kicker">Редактор шаблона</span>' +
                "<h3 style=\"margin:6px 0 10px\">" + esc(t.name) + "</h3>" +
                '<div class="field"><label>Тема письма</label><input type="text" data-tpl-subject value="' +
                esc(t.subject) + '" maxlength="200"></div>' +
                '<div class="field" style="margin-top:8px"><label>Заголовок в письме</label><input type="text" data-tpl-title value="' +
                esc(t.title || "") + '" maxlength="200"></div>' +
                '<div class="field" style="margin-top:8px"><label>Текст</label>' +
                '<textarea data-tpl-body rows="8" maxlength="2000">' + esc(t.body || "") + "</textarea>" +
                '<p class="form__note">Переменные вида {{name}}, {{code}}, {{points}} подставляются при отправке.</p></div>' +
                '<div class="row" style="gap:8px;margin-top:10px">' +
                '<button class="btn btn--accent btn--sm" type="button" data-tpl-save>Сохранить шаблон</button>' +
                '<span class="form__note" data-tpl-save-note></span></div></div>';
              box.querySelector("[data-tpl-save]").addEventListener("click", function () {
                var btn = box.querySelector("[data-tpl-save]");
                var snote = box.querySelector("[data-tpl-save-note]");
                btn.disabled = true;
                if (snote) snote.textContent = "Сохраняем…";
                Store.mailTemplateSave({
                  key: key,
                  subject: box.querySelector("[data-tpl-subject]").value.trim(),
                  title: box.querySelector("[data-tpl-title]").value.trim(),
                  body: box.querySelector("[data-tpl-body]").value,
                }).then(function () {
                  btn.disabled = false;
                  if (snote) snote.textContent = "Сохранено — шаблон используется сразу.";
                }, function (err) {
                  btn.disabled = false;
                  if (snote) snote.textContent = (err && err.message) || "Не сохранилось.";
                });
              });
            });
          });
        }, function (err) {
          readEl.innerHTML = '<div class="mail-sheet"><p class="form__note">' + esc(err.message) + "</p></div>";
        });
      }

      function openDrafts() {
        readEl.innerHTML = '<div class="mail-sheet"><div class="mail-sheet__head">' +
          '<span class="kicker">Почта</span><h3>Черновики</h3>' +
          '<p class="form__note">Письма, которые вы начали и не отправили.</p></div>' +
          '<p class="form__note">Загружаем…</p></div>';
        Store.mailDrafts().then(function (res) {
          readEl.innerHTML = '<div class="mail-sheet"><div class="mail-sheet__head">' +
            '<span class="kicker">Почта</span><h3>Черновики</h3>' +
            '<p class="form__note">Письма, которые вы начали и не отправили.</p></div>' +
            (res.drafts.length
              ? '<div class="mail-sheet__list">' + res.drafts.map(function (d) {
                  return '<div class="mail-sheet__row"><div class="mail-sheet__main">' +
                    "<b>" + esc(d.subject || "(без темы)") + "</b>" +
                    '<span class="form__note">' + esc(d.to || "получатель не указан") + " · " +
                    esc(fmtMailDate(d.updatedAt)) + "</span></div>" +
                    '<div class="row" style="gap:6px">' +
                    '<button class="btn btn--ghost btn--sm" type="button" data-draft-open="' + esc(d.id) + '">Открыть</button>' +
                    '<button class="btn btn--ghost btn--sm" type="button" data-draft-del="' + esc(d.id) + '">Удалить</button>' +
                    "</div></div>";
                }).join("") + "</div>"
              : '<div class="mail-empty"><b>Черновиков нет</b><p>Начните письмо — оно появится здесь, ' +
                "если вы закроете его, не отправив.</p></div>") + "</div>";
          $$("[data-draft-open]", readEl).forEach(function (b) {
            b.addEventListener("click", function () {
              var id = b.getAttribute("data-draft-open");
              var d = res.drafts.filter(function (x) { return x.id === id; })[0];
              if (d) openCompose({ to: d.to, subject: d.subject, text: d.text, draftId: d.id });
            });
          });
          $$("[data-draft-del]", readEl).forEach(function (b) {
            b.addEventListener("click", function () {
              Store.mailDraftDelete(b.getAttribute("data-draft-del")).then(function () { openDrafts(); }, function (e) { note(e.message, true); });
            });
          });
        }, function (err) { note(err.message, true); });
      }

      readEl.innerHTML = '<div class="mail-empty"><b>Письмо не выбрано</b>' +
        "<p>Выберите ящик и папку слева, затем письмо в списке — оно откроется здесь.</p></div>";
      drawFolders([]);
      $("[data-mail-refresh]", section).addEventListener("click", function () { loadFolders(); load(); });
      $("[data-mail-write]", section).addEventListener("click", function () { openCompose({}); });
      $("[data-mail-drafts]", section).addEventListener("click", openDrafts);
      $("[data-mail-templates]", section).addEventListener("click", openTemplates);
      $("[data-mail-log]", section).addEventListener("click", openMailLog);
      var searchTimer = null;
      qEl.addEventListener("input", function () {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { state.search = qEl.value.trim(); load(); }, 450);
      });

      Store.mailBoxes().then(function (res) {
        state.boxes = res.mailboxes || [];
        var firstReady = state.boxes.filter(function (b) { return b.ready; })[0];
        if (firstReady) state.box = firstReady.key;
        drawBoxes();
        if (!firstReady) {
          note("Ящики ещё не подключены. Раздел «Ящики проекта» ниже — там кнопки проверки.", true);
          listEl.innerHTML = '<p class="form__note" style="padding:18px">Нет ни одного подключённого ящика.</p>';
          return;
        }
        loadFolders();
        load();
      }, function (err) {
        note((err && err.message) || "Почта недоступна.", true);
        listEl.innerHTML = '<p class="form__note" style="padding:18px">Почта не открылась.</p>';
      });
    }

    /* --- Приём в команду: заявки, тест, чек-лист, решение ---------------- */
    function mountHiringAdmin(host) {
      if (!Store.hiringList) return;
      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:8px");
      section.setAttribute("data-hiring-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Команда</span>' +
        "<h2>Сотрудники</h2>" +
        '<p class="sec-head__text">Приглашения будущим сотрудникам, заявки с резюме и решениями. ' +
        "Заявка → тест знаний → чек-лист документов → согласование. Роль «Сотрудник» выдаёт сервер " +
        "и только после всех этапов.</p></div></div>" +
        '<div class="panel" style="padding:20px;margin-bottom:22px">' +
        '<div class="pcard__section" style="margin:0 0 6px"><span class="kicker">Пригласить сотрудников</span>' +
        '<p class="form__note">Впишите адреса — по одному в строке. Каждому уйдёт письмо с официальной почты ' +
        "редакции: откройте «Поддержка и почта», чтобы ответить человеку, когда он напишет.</p>" +
        '<div class="pcard__compose">' +
        '<textarea rows="3" data-invite-emails placeholder="anna@example.ru&#10;mark.petrov@mail.ru"></textarea>' +
        '<textarea rows="5" data-invite-text style="margin-top:8px"></textarea>' +
        '<div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap">' +
        '<button class="btn btn--accent btn--sm" type="button" data-invite-send>Разослать приглашения</button>' +
        '<span class="form__note" data-invite-note></span></div></div></div></div>' +
        '<div class="panel" style="padding:20px"><div data-hiring-banner class="fill-note fill-note--flat">' +
        "Загружаем заявки…</div><div data-hiring-list></div></div>";
      host.appendChild(section);

      var inviteTextEl = $("[data-invite-text]", section);
      if (inviteTextEl) {
        var DEFAULT_INVITE = "Здравствуйте!\n\nМы — редакция молодёжного медиа «Смена контента». " +
          "Ищем сотрудников в команду: авторов, редакторов, наставников и тех, кто помогает " +
          "проекту жить. Если вам близко то, что мы делаем, — напишите нам в ответ на это письмо: " +
          "расскажите о себе, что умеете и почему хотите работать с нами. Пришлите пару работ " +
          "или видеовизитку — посмотрим и обязательно ответим.\n\nСмена контента";
        inviteTextEl.value = DEFAULT_INVITE;
      }
      var inviteBtn = $("[data-invite-send]", section);
      if (inviteBtn && Store.mailSend) {
        inviteBtn.addEventListener("click", function () {
          var emailsEl = $("[data-invite-emails]", section);
          var note = $("[data-invite-note]", section);
          var text = (inviteTextEl && inviteTextEl.value || "").trim();
          var raw = (emailsEl && emailsEl.value || "").split(/[\s,;]+/).filter(Boolean);
          var emails = [];
          raw.forEach(function (e) {
            e = e.toLowerCase();
            if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && emails.indexOf(e) === -1) emails.push(e);
          });
          if (!emails.length) { if (note) note.textContent = "Впишите хотя бы один корректный адрес."; return; }
          if (emails.length > 40) { if (note) note.textContent = "За раз — не больше 40 адресов."; return; }
          if (text.length < 30) { if (note) note.textContent = "Текст приглашения слишком короткий."; return; }
          inviteBtn.disabled = true;
          if (note) note.textContent = "Отправляем: " + emails.length + " …";
          var done = 0, failed = [];
          emails.forEach(function (to) {
            Store.mailSend({ key: "editorial", to: to, subject: "Приглашение в команду «Смены контента»",
              text: text, confirm: true })
              .then(function () { done++; check(); }, function () { failed.push(to); check(); });
          });
          function check() {
            if (done + failed.length < emails.length) return;
            inviteBtn.disabled = false;
            if (note) note.textContent = failed.length
              ? "Отправлено " + done + ", не ушло: " + failed.join(", ") + ". Проверьте ящик в «Поддержке и почте»."
              : "Все приглашения отправлены (" + done + ").";
            if (emailsEl && !failed.length) emailsEl.value = "";
          }
        });
      }
      var banner = $("[data-hiring-banner]", section);
      var listEl = $("[data-hiring-list]", section);

      function draw(apps, canDecide) {
        if (!apps.length) {
          banner.textContent = "Заявок пока нет. Как только кто-то подаст заявку, она появится здесь.";
          listEl.innerHTML = "";
          return;
        }
        banner.textContent = "Заявок: " + apps.length + ". Тест проверяется автоматически, чек-лист — вручную.";
        listEl.innerHTML = apps.map(function (a) {
          var done = a.checklist.filter(function (c) { return c.ok; }).length;
          var stageName = { test: "тест", checklist: "чек-лист", review: "согласование", approved: "принят", rejected: "отказ" }[a.stage] || a.stage;
          return '<div class="hiring-row" data-app="' + esc(a.id) + '">' +
            '<div class="hiring-row__main"><b>' + esc(a.name) + "</b> · " + esc(a.position) +
            '<br><span class="form__note">' + esc(a.email) + " · этап: " + esc(stageName) +
            " · тест: " + a.testPercent + "% · чек-лист: " + done + " из " + a.checklist.length + "</span>" +
            (a.motivation ? '<p class="form__note" style="margin:8px 0 0">' + esc(a.motivation) + "</p>" : "") +
            (a.note ? '<p class="form__note" style="margin:6px 0 0">Решение: ' + esc(a.note) + "</p>" : "") +
            "</div>" +
            '<div class="hiring-row__side">' +
            (canDecide && a.stage !== "approved" && a.stage !== "rejected"
              ? '<div class="hiring-checks">' + a.checklist.map(function (c) {
                  return '<label class="hiring-check"><input type="checkbox" data-check="' + esc(c.key) + '"' +
                    (c.ok ? " checked" : "") + "> " + esc(c.label) + "</label>";
                }).join("") + "</div>" +
                '<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">' +
                '<button class="btn btn--accent btn--sm" type="button" data-approve>Принять в команду</button>' +
                '<input type="text" data-reason placeholder="причина отказа" style="max-width:180px">' +
                '<button class="btn btn--ghost btn--sm" type="button" data-reject>Отказать</button>' +
                "</div>"
              : "") +
            "</div></div>";
        }).join("");

        $$("[data-app]", listEl).forEach(function (row) {
          var id = row.getAttribute("data-app");
          $$("[data-check]", row).forEach(function (box) {
            box.addEventListener("change", function () {
              Store.hiringCheck(id, box.getAttribute("data-check"), box.checked).then(refresh, function (err) {
                box.checked = !box.checked;
                banner.textContent = err.message;
              });
            });
          });
          var appr = $("[data-approve]", row);
          if (appr) appr.addEventListener("click", function () {
            if (!window.confirm("Принять человека в команду и выдать роль «Сотрудник»?")) return;
            appr.disabled = true;
            Store.hiringDecide(id, "approve", "").then(refresh, function (err) {
              appr.disabled = false;
              banner.textContent = err.message;
            });
          });
          var rej = $("[data-reject]", row);
          if (rej) rej.addEventListener("click", function () {
            var reason = ($("[data-reason]", row) || {}).value || "";
            if (reason.trim().length < 5) { banner.textContent = "Напишите причину отказа — человек должен её увидеть."; return; }
            rej.disabled = true;
            Store.hiringDecide(id, "reject", reason).then(refresh, function (err) {
              rej.disabled = false;
              banner.textContent = err.message;
            });
          });
        });
      }

      function refresh() {
        Store.hiringList().then(function (res) {
          draw(res.applications || [], res.canDecide);
        }, function (err) {
          section.remove();
        });
      }
      refresh();
    }

    /* --- Медиашкола: заявки и решения -------------------------------------- */
    function mountSchoolAdmin(host) {
      if (!Store.schoolCohorts) return;
      var canManageSchool = hasCap("school.manage");
      var canEditCourse = canManageSchool || hasCap("school.teach");
      var canReviewSchoolWork = hasCap("school.review");
      var canReadSchoolQueue = canManageSchool || canReviewSchoolWork;
      var canSeeApplications = hasCap("hiring.view");
      var old = $("[data-school-admin]");
      if (old) old.remove();

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:8px");
      section.setAttribute("data-school-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Медиашкола · платформа</span>' +
        "<h2>Курсы, календарь, задания и работы</h2>" +
        '<p class="sec-head__text">Набор — учебная группа. Курс включает уроки, тесты и домашние работы; календарь собирает встречи и дедлайны. ' +
        "Преподаватели ведут программу, проверяющие разбирают работы, редакция управляет приёмом и зачислением.</p></div></div>" +
        '<div class="panel" style="padding:20px;margin-bottom:22px" data-sch-cohort-panel>' +
        '<p class="form__note">Загружаем наборы…</p></div>' +
        '<div data-sch-zone></div>' +
        (canSeeApplications ? '<div class="panel" style="padding:20px;margin-top:22px"><span class="kicker">Заявки в школу</span>' +
          '<p class="form__note" data-sch-apps-note>Загружаем…</p><div data-sch-apps></div></div>' : "");
      host.appendChild(section);

      var cohortPanel = $("[data-sch-cohort-panel]", section);
      var zone = $("[data-sch-zone]", section);
      var appsEl = $("[data-sch-apps]", section);
      var appsNote = $("[data-sch-apps-note]", section);
      var cohorts = [];
      var currentId = "";
      var assignments = [];
      var subs = [];
      var modules = [];
      var quizzes = [];
      var quizResults = [];
      var diary = [];
      var students = [];
      var calendarEvents = [];
      var applications = [];

      function cohortById(id) {
        return cohorts.filter(function (c) { return c.id === id; })[0] || null;
      }

      function drawCohortPanel() {
        if (!cohorts.length) {
          if (!canManageSchool) {
            cohortPanel.innerHTML = '<div class="fill-note fill-note--flat"><b>Учебных наборов пока нет</b>' +
              '<p>Редакция школы создаёт наборы и открывает приём. Когда вас назначат преподавателем курса, он появится здесь.</p></div>';
            return;
          }
          cohortPanel.innerHTML =
            '<div class="pcard__section" style="margin:0"><span class="kicker">Набор 001</span>' +
            "<p>Наборов пока нет. Создайте первый: приём заявок остаётся закрытым, " +
            "пока вы не откроете его кнопкой — ученики не смогут подать заявку.</p>" +
            '<div class="pcard__compose"><div class="row" style="gap:8px;flex-wrap:wrap">' +
            '<input type="text" data-sch-cohort-name placeholder="Название набора" style="max-width:320px">' +
            '<button class="btn btn--accent btn--sm" type="button" data-sch-cohort-create>Создать набор</button>' +
            '<span class="form__note" data-sch-cohort-note></span></div></div></div>';
          var createBtn = $("[data-sch-cohort-create]", cohortPanel);
          createBtn.addEventListener("click", function () {
            var nameEl = $("[data-sch-cohort-name]", cohortPanel);
            var note = $("[data-sch-cohort-note]", cohortPanel);
            var name = (nameEl.value || "").trim();
            if (name.length < 3) { if (note) note.textContent = "Название — минимум 3 символа."; return; }
            createBtn.disabled = true;
            Store.schoolCohortCreate(name).then(function (res) {
              currentId = res && res.cohort ? res.cohort.id : "";
              return refresh();
            }, function (err) {
              createBtn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Не создалось.";
            });
          });
          return;
        }
        var c = cohortById(currentId) || cohorts[0];
        currentId = c.id;
        var chips = cohorts.map(function (x) {
          return '<button class="chip-sm' + (x.id === currentId ? " is-on" : "") + '" type="button" data-sch-cohort="' +
            x.id + '">' + esc(x.name) + (x.open ? " · приём открыт" : " · приём закрыт") + "</button>";
        }).join("");
        cohortPanel.innerHTML =
          '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">' + chips +
          (canManageSchool ? '<input type="text" data-sch-cohort-new placeholder="новый набор" style="max-width:180px">' +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-cohort-create>Создать</button>' : "") +
          (canManageSchool ? '<span class="form__note" data-sch-cohort-note></span>' : "") + "</div>" +
          '<div class="row" style="gap:10px;flex-wrap:wrap;margin-top:14px;align-items:center">' +
          "<b>" + esc(c.name) + "</b>" +
          '<span class="status ' + (c.open ? "status--pub" : "status--draft") + '">' +
          (c.open ? "приём открыт" : "приём закрыт") + "</span>" +
          "<span>учеников: " + c.students + " · заданий: " + c.assignments + " · проверено работ: " + c.checked + "</span>" +
          (canManageSchool ? '<button class="btn btn--sm ' + (c.open ? "btn--ghost" : "btn--accent") + '" type="button" data-sch-toggle>' +
            (c.open ? "Закрыть приём" : "Открыть приём") + "</button>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-csv>Успеваемость (CSV)</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-invite>Пригласить участников</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-post>Пост-анонс (ИИ-помощник)</button>' +
            '<span class="form__note" data-sch-csv-note></span>' : "") + "</div>" +
          (canManageSchool ? '<div data-sch-post-panel></div>' : "");
        $$( "[data-sch-cohort]", cohortPanel).forEach(function (b) {
          b.addEventListener("click", function () {
            currentId = b.getAttribute("data-sch-cohort");
            loadZone();
            drawCohortPanel();
          });
        });
        var newBtn = $("[data-sch-cohort-create]", cohortPanel);
        if (newBtn) newBtn.addEventListener("click", function () {
          var nameEl = $("[data-sch-cohort-new]", cohortPanel);
          var note = $("[data-sch-cohort-note]", cohortPanel);
          var name = (nameEl.value || "").trim();
          if (name.length < 3) { if (note) note.textContent = "Название — минимум 3 символа."; return; }
          newBtn.disabled = true;
          Store.schoolCohortCreate(name).then(function (res) {
            if (res && res.cohort) currentId = res.cohort.id;
            nameEl.value = "";
            newBtn.disabled = false;
            return refresh();
          }, function (err) {
            newBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не создалось.";
          });
        });
        var toggleBtn = $("[data-sch-toggle]", cohortPanel);
        if (toggleBtn) toggleBtn.addEventListener("click", function () {
          var note = $("[data-sch-toggle-note]", cohortPanel);
          var willOpen = !c.open;
          if (willOpen && !window.confirm("Открыть приём в набор? Заявки начнут приниматься сервером.")) return;
          Store.schoolCohortSet(c.id, willOpen).then(function () {
            refresh();
          }, function (err) {
            if (note) note.textContent = (err && err.message) || "Не переключилось.";
          });
        });
        var inviteBtn = $("[data-sch-invite]", cohortPanel);
        if (inviteBtn) inviteBtn.addEventListener("click", function () {
          var note = $("[data-sch-csv-note]", cohortPanel);
          if (!c.open) {
            if (note) note.textContent = "Приём набора закрыт — сначала откройте его, затем приглашайте.";
            return;
          }
          if (!window.confirm("Разослать приглашение всем зарегистрированным участникам без заявки? Лимит — 200 писем за раз.")) return;
          inviteBtn.disabled = true;
          if (note) note.textContent = "Рассылаем приглашения…";
          Store.schoolInvite(c.id).then(function (res) {
            inviteBtn.disabled = false;
            if (note) note.textContent = "Готово: приглашений отправлено " + res.sent +
              (res.skipped ? ", пропущено " + res.skipped : "") + ". Повторно одним кнопкой не уйдут (сутки).";
          }, function (err) {
            inviteBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не разослалось.";
          });
        });
        var postBtn = $("[data-sch-post]", cohortPanel);
        if (postBtn) postBtn.addEventListener("click", function () {
          mountPostDraft(c);
        });
        var csvBtn = $("[data-sch-csv]", cohortPanel);
        if (csvBtn) csvBtn.addEventListener("click", function () {
          var note = $("[data-sch-csv-note]", cohortPanel);
          csvBtn.disabled = true;
          if (note) note.textContent = "Собираем таблицу…";
          Store.schoolCohortCsv(c.id).then(function (file) {
            csvBtn.disabled = false;
            if (note) note.textContent = "Готово: " + file.filename;
            var url = URL.createObjectURL(file.blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = file.filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
          }, function (err) {
            csvBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не собралось.";
          });
        });
      }

      /* Пост-анонс набора: черновики для соцсетей собирает сервер из данных набора.
         Ничего не публикуется само — редакция копирует текст и несёт в соцсеть сама. */
      function mountPostDraft(cohort) {
        var panelEl = $("[data-sch-post-panel]", cohortPanel);
        if (!panelEl) return;
        var state = { tone: "warm", seed: 1 };
        function esc2(v) {
          return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        }
        function draw() {
          panelEl.innerHTML =
            '<div class="panel" style="padding:20px;margin-top:14px"><span class="kicker">Пост-анонс в соцсеть · набор «' +
            esc2(cohort.name) + '»</span>' +
            '<p class="form__note">Черновики собирает ИИ-помощник из данных набора: цифры настоящие, формулировки ' +
            "разные — выберите тон, обновите варианты, поправьте под себя. Ничего не публикуется само: " +
            "вы копируете текст и несёте в соцсеть сами.</p>" +
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin:10px 0">' +
            [["warm", "Тёплый"], ["official", "Официальный"], ["short", "Короткий"]].map(function (t) {
              return '<button class="chip-sm' + (state.tone === t[0] ? " is-on" : "") +
                '" type="button" data-sch-post-tone="' + t[0] + '">' + t[1] + "</button>";
            }).join("") +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-post-more>Другие варианты</button>' +
            '<span class="form__note" data-sch-post-note></span></div>' +
            '<div data-sch-post-list><p class="form__note">Собираем черновики…</p></div></div>';
          $$("[data-sch-post-tone]", panelEl).forEach(function (b) {
            b.addEventListener("click", function () {
              state.tone = b.getAttribute("data-sch-post-tone") || "warm";
              draw();
              load();
            });
          });
          var moreBtn = $("[data-sch-post-more]", panelEl);
          if (moreBtn) moreBtn.addEventListener("click", function () {
            state.seed += 1;
            draw();
            load();
          });
          load();
        }
        function load() {
          var list = $("[data-sch-post-list]", panelEl);
          var note = $("[data-sch-post-note]", panelEl);
          Store.schoolPostDraft(cohort.id, state.tone, state.seed).then(function (res) {
            if (!list) return;
            var posts = res && res.posts ? res.posts : [];
            if (!posts.length) { list.innerHTML = '<p class="form__note">Черновики не собрались — попробуйте ещё раз.</p>'; return; }
            list.innerHTML = posts.map(function (t, i) {
              return '<div class="pcard__section" style="margin:0 0 12px"><textarea readonly data-sch-post-text style="width:100%;min-height:96px" rows="5">' +
                esc2(t) + "</textarea>" +
                '<div class="row" style="gap:10px;margin-top:6px;align-items:center">' +
                "<span>" + t.length + " зн.</span>" +
                '<button class="btn btn--ghost btn--sm" type="button" data-sch-post-copy="' + i + '">Скопировать</button>' +
                '<span class="form__note" data-sch-post-copied="' + i + '"></span></div></div>';
            }).join("");
            $$("[data-sch-post-copy]", list).forEach(function (btn) {
              btn.addEventListener("click", function () {
                var i = btn.getAttribute("data-sch-post-copy");
                var box = $$("[data-sch-post-text]", list)[Number(i)];
                var done = $("[data-sch-post-copied='" + i + "']", list);
                var text = box ? box.value : "";
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  navigator.clipboard.writeText(text).then(function () {
                    if (done) done.textContent = "Скопировано: вставьте в пост соцсети.";
                  }, function () { fallback(); });
                } else fallback();
                function fallback() {
                  if (box) { box.removeAttribute("readonly"); box.select(); try { box.setSelectionRange(0, text.length); } catch (e) {} box.setAttribute("readonly", "readonly"); }
                  var okCmd = false;
                  try { okCmd = document.execCommand && document.execCommand("copy"); } catch (e) {}
                  if (done) done.textContent = okCmd ? "Скопировано: вставьте в пост соцсети." : "Текст выделен — скопируйте Ctrl+C.";
                }
              });
            });
          }, function (err) {
            if (note) note.textContent = (err && err.message) || "Черновики не собрались.";
            if (list) list.innerHTML = "";
          });
        }
        draw();
      }

      /* Редактор модулей: форма добавления/правки появляется по кнопке. */
      /* Конструктор теста: вопросы собираются в форме, сервер проверяет структуру. */
      function bindQuizzes() {
        var editorHost = $("[data-sch-q-editor]", zone);
        if (!editorHost) return;

        function openEditor() {
          var questions = [{ text: "", options: [{ text: "" }, { text: "" }], explanation: "" }];
          editorHost.innerHTML =
            '<div class="pcard__section" style="margin-top:12px"><span class="kicker">Новый тест</span>' +
            '<div class="field" style="margin-top:8px"><label>Название</label>' +
            '<input type="text" data-sch-q-title maxlength="120" style="max-width:420px" placeholder="Тест: факты и источники"></div>' +
            '<div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center">' +
            '<label>Привязать к заданию <select data-sch-q-assignment style="max-width:320px"><option value="">— общий тест набора —</option>' +
            assignments.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.title) + "</option>"; }).join("") +
            "</select></label>" +
            "<label>Зачёт с <input type=\"number\" data-sch-q-pass min=\"30\" max=\"100\" value=\"70\" style=\"max-width:70px\">%</label>" +
            "<label>Баллов <input type=\"number\" data-sch-q-points min=\"1\" max=\"20\" value=\"5\" style=\"max-width:60px\"></label></div>" +
            '<div data-sch-q-questions style="margin-top:10px"></div>' +
            '<div class="row" style="gap:8px;margin-top:10px">' +
            '<button class="btn btn--accent btn--sm" type="button" data-sch-q-save>Создать тест</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-q-add-question>Добавить вопрос</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-q-cancel>Отмена</button>' +
            '<span class="form__note" data-sch-q-note></span></div></div>';
          function drawQuestions() {
            var qHost = $("[data-sch-q-questions]", editorHost);
            qHost.innerHTML = questions.map(function (q, i) {
              return '<div class="pcard__section" data-sch-q-block="' + i + '" style="margin-top:8px"><b>Вопрос ' + (i + 1) + "</b>" +
                '<textarea data-sch-q-text rows="2" maxlength="500" placeholder="Текст вопроса" style="margin-top:6px">' + esc(q.text) + "</textarea>" +
                q.options.map(function (o, oi) {
                  return '<div class="row" style="gap:6px;margin-top:4px;align-items:center">' +
                    '<label class="chip-sm"><input type="radio" name="sch-q-right-' + i + '" data-sch-q-right="' + oi + '"' +
                    (o.correct ? " checked" : "") + "> верно</label>" +
                    '<input type="text" data-sch-q-opt maxlength="300" placeholder="Вариант ' + (oi + 1) + '" value="' + esc(o.text) + '" style="max-width:320px">' +
                    "</div>";
                }).join("") +
                '<div class="row" style="gap:8px;margin-top:4px">' +
                '<input type="text" data-sch-q-expl maxlength="500" placeholder="Пояснение (ученик увидит после проверки)" style="max-width:420px" value="' + esc(q.explanation) + '">' +
                (questions.length > 1 ? '<button class="btn btn--ghost btn--sm" type="button" data-sch-q-del-question="' + i + '">Убрать вопрос</button>' : "") +
                "</div></div>";
            }).join("");
            $$("[data-sch-q-del-question]", qHost).forEach(function (b) {
              b.addEventListener("click", function () {
                questions.splice(Number(b.getAttribute("data-sch-q-del-question")), 1);
                drawQuestions();
              });
            });
          }
          drawQuestions();
          $("[data-sch-q-add-question]", editorHost).addEventListener("click", function () {
            questions.push({ text: "", options: [{ text: "" }, { text: "" }], explanation: "" });
            drawQuestions();
          });
          $("[data-sch-q-cancel]", editorHost).addEventListener("click", function () { editorHost.innerHTML = ""; });
          $("[data-sch-q-save]", editorHost).addEventListener("click", function () {
            var btn = $("[data-sch-q-save]", editorHost);
            var note = $("[data-sch-q-note]", editorHost);
            var title = ($("[data-sch-q-title]", editorHost).value || "").trim();
            var payload = {
              assignmentId: ($("[data-sch-q-assignment]", editorHost).value || "").trim(),
              intro: "",
              passScore: Number(($("[data-sch-q-pass]", editorHost).value || 70)),
              points: Number(($("[data-sch-q-points]", editorHost).value || 5)),
              questions: [],
            };
            if (title.length < 4) { if (note) note.textContent = "Название — минимум 4 символа."; return; }
            $$("[data-sch-q-block]", editorHost).forEach(function (block) {
              var opts = $$("[data-sch-q-opt]", block).map(function (input, oi) {
                return { text: (input.value || "").trim(), correct: false };
              });
              var right = block.querySelector("[data-sch-q-right]:checked");
              if (right && opts[Number(right.getAttribute("data-sch-q-right"))]) {
                opts[Number(right.getAttribute("data-sch-q-right"))].correct = true;
              }
              payload.questions.push({
                text: ((block.querySelector("[data-sch-q-text]") || {}).value || "").trim(),
                options: opts,
                explanation: ((block.querySelector("[data-sch-q-expl]") || {}).value || "").trim(),
              });
            });
            btn.disabled = true;
            if (note) note.textContent = "Сохраняем…";
            Store.schoolQuizAdd(currentId, { title: title, assignmentId: payload.assignmentId,
              passScore: payload.passScore, points: payload.points, questions: payload.questions }).then(function () {
              editorHost.innerHTML = "";
              return loadZone();
            }, function (err) {
              btn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Не сохранилось.";
            });
          });
        }
        var addBtn = $("[data-sch-q-add]", zone);
        if (addBtn) addBtn.addEventListener("click", function () {
          if (editorHost.innerHTML !== "") { editorHost.innerHTML = ""; return; }
          openEditor();
        });
        $$("[data-sch-q-del]", zone).forEach(function (b) {
          b.addEventListener("click", function () {
            if (!window.confirm("Удалить тест? Результаты учеников останутся в журнале.")) return;
            Store.schoolQuizDelete(b.getAttribute("data-sch-q-del")).then(loadZone, function () {});
          });
        });
      }

      function bindModules() {
        var editorHost = $("[data-sch-m-editor]", zone);
        if (!editorHost) return;
        var editorOpen = false;
        var editingId = "";

        function openEditor(mod) {
          editorOpen = true;
          editingId = mod ? mod.id : "";
          editorHost.innerHTML =
            '<div class="pcard__section" style="margin-top:12px"><span class="kicker">' +
            (mod ? "Правка модуля" : "Новый модуль") + "</span>" +
            '<div class="field" style="margin-top:8px"><label>Название</label>' +
            '<input type="text" data-sch-m-title maxlength="120" style="max-width:420px" value="' +
            esc(mod ? mod.title : "") + '" placeholder="Модуль 1: как найти героя истории"></div>' +
            '<div class="field" style="margin-top:8px"><label>Привязать к заданию</label>' +
            '<select data-sch-m-assignment style="max-width:420px"><option value="">— общий модуль набора —</option>' +
            assignments.map(function (a) {
              return '<option value="' + esc(a.id) + '"' + (mod && mod.assignmentId === a.id ? " selected" : "") + ">" +
                esc(a.title) + "</option>";
            }).join("") + "</select></div>" +
            '<div class="field" style="margin-top:8px"><label>Чек-лист — коротко, виден в задании</label>' +
            '<textarea data-sch-m-checklist rows="2" maxlength="600" placeholder="Что должно получиться: 3 кадра с героем, подписи с именами, звук чистый">' +
            esc(mod ? mod.checklist : "") + "</textarea></div>" +
            '<div class="field" style="margin-top:8px"><label>Материал модуля: теория и пример разбора</label>' +
            '<textarea data-sch-m-body rows="7" maxlength="8000" placeholder="Коротко и по делу: что делать, как и почему. Можно пример разбора предыдущей работы.">' +
            esc(mod ? mod.body : "") + "</textarea></div>" +
            '<div class="field" style="margin-top:8px"><label>Ссылка на видео урока</label>' +
            '<input type="url" data-sch-m-video maxlength="400" placeholder="https://…" value="' + esc(mod ? mod.videoUrl || "" : "") + '"></div>' +
            '<div class="field" style="margin-top:8px"><label>Ссылка на презентацию или материалы</label>' +
            '<input type="url" data-sch-m-slides maxlength="400" placeholder="https://…" value="' + esc(mod ? mod.slidesUrl || "" : "") + '">' +
            '<p class="form__note">Ссылки видны участникам набора. Для файлов используйте доступные им ссылки.</p></div>' +
            '<div class="row" style="gap:8px;margin-top:8px">' +
            '<button class="btn btn--accent btn--sm" type="button" data-sch-m-save>' + (mod ? "Сохранить" : "Добавить модуль") + "</button>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-m-cancel>Отмена</button>' +
            '<span class="form__note" data-sch-m-note></span></div></div>';
          $("[data-sch-m-cancel]", editorHost).addEventListener("click", function () {
            editorOpen = false;
            editingId = "";
            editorHost.innerHTML = "";
          });
          $("[data-sch-m-save]", editorHost).addEventListener("click", function () {
            var btn = $("[data-sch-m-save]", editorHost);
            var note = $("[data-sch-m-note]", editorHost);
            var title = ($("[data-sch-m-title]", editorHost).value || "").trim();
            var body = ($("[data-sch-m-body]", editorHost).value || "").trim();
            var checklist = ($("[data-sch-m-checklist]", editorHost).value || "").trim();
            var assignmentId = ($("[data-sch-m-assignment]", editorHost).value || "").trim();
            var videoUrl = ($("[data-sch-m-video]", editorHost).value || "").trim();
            var slidesUrl = ($("[data-sch-m-slides]", editorHost).value || "").trim();
            var validResource = function (url) { return !url || /^https?:\/\/[^\s"'<>]+$/i.test(url) || /^\/api\/index\.php\?action=media&id=[A-Za-z0-9_.-]+$/.test(url); };
            if (!validResource(videoUrl) || !validResource(slidesUrl)) { if (note) note.textContent = "Укажите корректные ссылки http:// или https://."; return; }
            if (title.length < 4) { if (note) note.textContent = "Название — минимум 4 символа."; return; }
            if (body.length < 20) { if (note) note.textContent = "Материал модуля — минимум 20 символов."; return; }
            btn.disabled = true;
            if (note) note.textContent = "Сохраняем…";
            var call = editingId
              ? Store.schoolModuleSet(editingId, { title: title, body: body, checklist: checklist, assignmentId: assignmentId, videoUrl: videoUrl, slidesUrl: slidesUrl })
              : Store.schoolModuleAdd(currentId, title, body, checklist, assignmentId, { videoUrl: videoUrl, slidesUrl: slidesUrl });
            call.then(function () {
              editorOpen = false;
              editingId = "";
              return loadZone();
            }, function (err) {
              btn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Не сохранилось.";
            });
          });
        }

        var addBtn = $("[data-sch-m-add]", zone);
        if (addBtn) addBtn.addEventListener("click", function () {
          if (editorOpen) { editorHost.innerHTML = ""; editorOpen = false; editingId = ""; return; }
          openEditor(null);
        });
        $$("[data-sch-m-edit]", zone).forEach(function (b) {
          b.addEventListener("click", function () {
            var mod = modules.filter(function (m) { return m.id === b.getAttribute("data-sch-m-edit"); })[0];
            if (mod) openEditor(mod);
          });
        });
        $$("[data-sch-m-del]", zone).forEach(function (b) {
          b.addEventListener("click", function () {
            if (!window.confirm("Удалить модуль? Ученики его больше не увидят.")) return;
            Store.schoolModuleDelete(b.getAttribute("data-sch-m-del")).then(loadZone, function () {});
          });
        });
      }

      function loadZone() {
        if (!currentId) { zone.innerHTML = ""; return; }
        zone.innerHTML = '<p class="form__note">Загружаем набор…</p>';
        Store.schoolAssignments(currentId).then(function (ares) {
          assignments = ares.assignments || [];
          return Store.schoolModules(currentId).then(function (mres) {
            modules = (mres && mres.modules) || [];
            return Store.schoolQuizzes(currentId).then(function (qres) {
              quizzes = (qres && qres.quizzes) || [];
              return Store.schoolQuizResults(currentId).then(function (rres) {
                quizResults = (rres && rres.results) || [];
                return Store.schoolDiary(currentId).then(function (dres) {
                  diary = (dres && dres.events) || [];
                  var queueRequest = canReadSchoolQueue
                    ? Store.schoolSubQueue(currentId).then(function (sres) { subs = (sres && sres.subs) || []; })
                    : Promise.resolve();
                  return queueRequest.then(function () {
                    return Store.schoolCohortStudents(currentId).then(function (stres) {
                      students = (stres && stres.students) || [];
                      return Store.schoolCalendar(currentId).then(function (cres) {
                        calendarEvents = (cres && cres.events) || [];
                        drawZone();
                      });
                    });
                  });
                });
              });
            });
          });
        }, function (err) {
          zone.innerHTML = '<p class="form__note">' + esc(err.message) + "</p>";
        });
      }

      function drawZone() {
        var addHtml =
          '<div class="panel" style="padding:20px;margin-bottom:22px"><span class="kicker">Новое задание</span>' +
          '<p class="form__note">Порядок задаётся автоматически (следующий номер), дедлайн общий для набора — формат даты: 2026-12-01.</p>' +
          '<div class="field"><label>Название</label><input type="text" data-sch-a-title placeholder="Задание 3: интервью с героем района" style="max-width:520px"></div>' +
          '<div class="field" style="margin-top:8px"><label>Что сделать</label>' +
          '<textarea rows="4" data-sch-a-brief placeholder="Пошагово: что снять/написать, к какому сроку, куда прикладывать"></textarea></div>' +
          '<div class="row" style="gap:8px;margin-top:8px;align-items:center">' +
          '<input type="text" data-sch-a-due placeholder="дедлайн: 2026-12-01" style="max-width:220px">' +
          '<button class="btn btn--accent btn--sm" type="button" data-sch-a-add>Добавить задание</button>' +
          '<span class="form__note" data-sch-a-note></span></div></div>';
        if (!canEditCourse) addHtml = "";

        var listHtml = assignments.length
          ? '<div class="panel" style="padding:20px;margin-bottom:22px"><span class="kicker">Задания набора</span>' +
            '<div class="audit" style="margin-top:10px">' + assignments.map(function (a, i) {
              return '<div class="pcard__section school-assignment-admin" data-school-assignment="' + esc(a.id) + '" style="margin-top:10px"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">' +
                '<div><b>' + (i + 1) + ". " + esc(a.title) + '</b>' +
                (a.dueAt ? '<p class="form__note">Дедлайн: ' + esc(a.dueAt) + "</p>" : '<p class="form__note">Без дедлайна</p>') +
                '<p style="white-space:pre-wrap">' + esc(a.brief) + "</p></div>" +
                (canEditCourse ? '<div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn btn--ghost btn--sm" type="button" data-sch-a-edit="' + esc(a.id) + '">Изменить</button>' +
                  '<button class="btn btn--ghost btn--sm" type="button" data-sch-a-delete="' + esc(a.id) + '">Удалить</button></div>' : "") +
                '</div><div data-sch-a-editor="' + esc(a.id) + '"></div><p class="form__note" data-sch-a-note="' + esc(a.id) + '"></p></div>';
            }).join("") + "</div></div>"
          : '<div class="fill-note fill-note--flat" style="margin-bottom:22px"><b>Заданий пока нет</b>' +
            "<p>Добавьте первое — оно появится у учеников набора в кабинете.</p></div>";

        var eventTypes = { lesson: "Урок", meeting: "Встреча", office_hours: "Вопросы и ответы", announcement: "Объявление", deadline: "Дедлайн" };
        var editableEvents = calendarEvents.filter(function (event) { return event.source !== "assignment"; });
        var calendarHtml = '<div class="panel school-cal-admin" style="padding:20px;margin-bottom:22px"><div class="panel__head">' +
          '<h3>Календарь набора</h3><span class="panel__tag">' + calendarEvents.length + " событий и дедлайнов</span></div>" +
          '<p class="form__note">Дедлайны заданий попадают в календарь автоматически. Здесь можно добавить урок, встречу редакции, часы вопросов или объявление.</p>' +
          (canEditCourse ? '<div class="school-cal-admin__form" data-sch-event-form>' +
          '<input type="hidden" data-sch-event-id value="">' +
          '<div class="field"><label for="sch-event-title">Название события</label><input id="sch-event-title" type="text" data-sch-event-title maxlength="120" placeholder="Разбор работ в прямом эфире"></div>' +
          '<div class="field"><label for="sch-event-type">Тип</label><select id="sch-event-type" data-sch-event-type>' +
          '<option value="lesson">Урок</option><option value="meeting">Встреча</option><option value="office_hours">Вопросы и ответы</option><option value="announcement">Объявление</option></select></div>' +
          '<div class="field"><label for="sch-event-start">Начало</label><input id="sch-event-start" type="datetime-local" data-sch-event-start></div>' +
          '<div class="field"><label for="sch-event-end">Окончание · необязательно</label><input id="sch-event-end" type="datetime-local" data-sch-event-end></div>' +
          '<div class="field"><label for="sch-event-link">Ссылка на встречу · https://</label><input id="sch-event-link" type="url" data-sch-event-link placeholder="https://meet.example/..."></div>' +
          '<div class="field school-cal-admin__description"><label for="sch-event-description">Описание</label><textarea id="sch-event-description" data-sch-event-description rows="2" maxlength="1500" placeholder="Что подготовить или где задать вопрос"></textarea></div>' +
          '<div class="row school-cal-admin__actions"><button class="btn btn--accent btn--sm" type="button" data-sch-event-save>Добавить событие</button>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-sch-event-cancel hidden>Отмена</button><span class="form__note" data-sch-event-note></span></div></div>' : "") +
          (editableEvents.length
            ? '<div class="school-cal-admin__list">' + editableEvents.map(function (event) {
              return '<div class="school-cal-admin__item"><div><b>' + esc(event.title) + '</b><span class="school-cal-admin__meta">' +
                esc(eventTypes[event.type] || "Событие") + " · " + esc(fmtDate(event.startsAt)) + " · " + esc(fmtTime(event.startsAt)) +
                (event.endsAt ? "–" + esc(fmtTime(event.endsAt)) : "") + "</span>" +
                (event.description ? '<p>' + esc(event.description) + "</p>" : "") +
                (event.link ? '<a href="' + esc(event.link) + '" target="_blank" rel="noopener">Открыть ссылку</a>' : "") +
                '</div>' + (canEditCourse ? '<div class="school-cal-admin__item-actions"><button class="btn btn--ghost btn--sm" type="button" data-sch-event-edit="' + esc(event.id) + '">Изменить</button>' +
                  '<button class="btn btn--ghost btn--sm" type="button" data-sch-event-delete="' + esc(event.id) + '">Удалить</button></div>' : "") + "</div>";
            }).join("") + "</div>"
            : '<p class="form__note" style="margin-top:12px">Редакционных событий пока нет.</p>') + "</div>";

        var pending = subs.filter(function (x) { return x.status === "pending"; });
        var done = subs.filter(function (x) { return x.status !== "pending"; });
        var modulesHtml = '<div class="panel" style="padding:20px;margin-bottom:22px"><div class="row" style="justify-content:space-between">' +
          '<span class="kicker">Программа набора: уроков ' + modules.length + "</span>" +
          (canEditCourse ? '<button class="btn btn--ghost btn--sm" type="button" data-sch-m-add>Добавить урок</button>' : "") + "</div>" +
          '<p class="form__note">Урок — короткий материал для учеников: теория, пример разбора и чек-лист. ' +
          "Чек-лист урока, привязанного к заданию, виден ученику прямо в карточке задания.</p>" +
          (canEditCourse ? '<div data-sch-m-editor></div>' : "") +
          (modules.length
            ? '<div class="audit" style="margin-top:12px">' + modules.map(function (m) {
              var a = assignments.filter(function (x) { return x.id === m.assignmentId; })[0];
              return '<div class="diag__row"><span><b>' + esc(m.title) + "</b>" +
                (a ? " · к заданию: " + esc(a.title) : " · общий") +
                (m.checklist ? " · есть чек-лист" : "") + "</span>" + (canEditCourse ? "<b>" +
                '<button class="btn btn--ghost btn--sm" type="button" data-sch-m-edit="' + esc(m.id) + '">Править</button>' +
                '<button class="btn btn--ghost btn--sm" type="button" data-sch-m-del="' + esc(m.id) + '">Удалить</button></b>' : "") + "</div>";
            }).join("") + "</div>"
            : '<p class="form__note" style="margin-top:8px">' + (canEditCourse ? "Уроков пока нет — добавьте первый перед заданием." : "В этом наборе пока нет учебных материалов.") + "</p>") +
          "</div>";
        var quizzesHtml = '<div class="panel" style="padding:20px;margin-bottom:22px"><div class="row" style="justify-content:space-between">' +
          '<span class="kicker">Тесты набора: ' + quizzes.length + "</span>" +
          (canEditCourse ? '<button class="btn btn--ghost btn--sm" type="button" data-sch-q-add>Создать тест</button>' : "") + "</div>" +
          '<p class="form__note">Тест проверяется автоматически: ученик сразу видит процент, зачёт и пояснение к каждому вопросу. ' +
          "Баллы начисляются за первый зачёт; пересдавать можно.</p>" +
          (canEditCourse ? '<div data-sch-q-editor></div>' : "") +
          (quizzes.length
            ? '<div class="audit" style="margin-top:12px">' + quizzes.map(function (q) {
              var a = assignments.filter(function (x) { return x.id === q.assignmentId; })[0];
              var passed = quizResults.filter(function (r) { return r.quizId === q.id && r.passed; }).length;
              return '<div class="diag__row"><span><b>' + esc(q.title) + "</b> · вопросов: " + q.questions.length +
                (a ? " · к заданию: " + esc(a.title) : " · общий") + " · зачёт с " + q.passScore + "% · " + q.points + " б.</span><b>" +
                passed + " зачёт(ов) " + (canEditCourse ?
                '<button class="btn btn--ghost btn--sm" type="button" data-sch-q-del="' + esc(q.id) + '">Удалить</button>' : "") + "</b></div>";
            }).join("") + "</div>"
            : '<p class="form__note" style="margin-top:8px">' + (canEditCourse ? "Тестов пока нет — добавьте короткий проверочный." : "В наборе пока нет тестов.") + "</p>") +
          (quizResults.length
            ? '<div class="audit" style="margin-top:14px"><span class="kicker">Последние попытки</span><div class="diag">' +
              quizResults.slice(0, 8).map(function (r) {
                var q = quizzes.filter(function (x) { return x.id === r.quizId; })[0];
                return '<div class="diag__row"><span>' + esc(r.userName) + " · " + esc(q ? q.title : "тест") +
                  " · попытка " + r.attempt + " · " + esc(schDate(r.createdAt)) + "</span><b>" +
                  '<span class="status ' + (r.passed ? "status--pub" : "status--draft") + '">' +
                  r.score + "% · " + (r.passed ? "зачёт" : "не зачёт") + "</span></b></div>";
              }).join("") + "</div></div>"
            : "") +
          "</div>";
        var studentsHtml = students.length
          ? '<div class="panel" style="padding:20px;margin-bottom:22px"><span class="kicker">Ученики набора: ' +
            students.length + "</span>" +
            '<div class="diag" style="margin-top:10px">' + students.map(function (st) {
              var doneAll = st.total > 0 && st.accepted >= st.total;
              return '<div class="diag__row"><span><b>' + esc(st.name) + "</b> · " + esc(st.email) +
                (st.direction ? " · " + esc(st.direction) : "") + " · задания: " + st.accepted + "/" + st.total +
                (st.modulesTotal ? " · уроки: " + st.modulesDone + "/" + st.modulesTotal : "") +
                " · баллы: " + st.points + "</span><b>" +
                (doneAll
                  ? '<span class="status status--pub">задания пройдены</span> ' + (canManageSchool ?
                    '<button class="btn btn--accent btn--sm" type="button" data-sch-grad="' + esc(st.userId) + '">Справка о курсе</button>' : "")
                  : '<span class="status status--draft">в процессе</span>') + "</b></div>";
            }).join("") + "</div></div>"
          : '<div class="fill-note fill-note--flat" style="margin-bottom:22px"><b>Учеников в наборе пока нет</b>' +
            "<p>Примите заявки и зачислите людей — они появятся здесь с прогрессом по заданиям.</p></div>";
        var diaryHtml = diary.length
          ? '<div class="panel" style="padding:20px;margin-bottom:22px"><span class="kicker">Дневник набора</span>' +
            '<p class="form__note">Последние события: сдачи, разборы, тесты. Полный журнал — в «Сайт-журнале».</p>' +
            '<div class="diag">' + diary.map(function (e) {
              var mark = e.kind === "accepted" || e.kind === "quiz_pass" ? "is-good" : (e.kind === "quiz_fail" ? "is-bad" : "");
              return '<div class="diag__row"><span>' + esc(schDate(e.at)) + " · " + esc(e.who) + "</span><b class=\"" + mark +
                "\">" + esc(e.text) + "</b></div>";
            }).join("") + "</div></div>"
          : "";
        var queueHtml = canReadSchoolQueue
          ? '<div class="panel" style="padding:20px"><div class="row" style="justify-content:space-between">' +
            '<span class="kicker">Работы в очереди: ' + pending.length + "</span>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-sch-refresh>Обновить</button></div>' +
            (pending.length
              ? pending.map(function (x) {
                var reviewControls = canReviewSchoolWork
                  ? '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">' +
                    '<input type="number" data-sch-points placeholder="баллы" min="0" max="50" style="max-width:90px" value="10">' +
                    '<input type="text" data-sch-gnote placeholder="групповой разбор (увидят все)" style="max-width:300px">' +
                    '<input type="text" data-sch-pnote placeholder="лично автору" style="max-width:240px">' +
                    '<label class="chip-sm"><input type="checkbox" data-sch-aicheck> <span>ИИ проверен</span></label>' +
                    '<button class="btn btn--accent btn--sm" type="button" data-sch-accept="' + x.id + '">Принять</button>' +
                    '<button class="btn btn--ghost btn--sm" type="button" data-sch-return="' + x.id + '">Вернуть</button>' +
                    '<button class="btn btn--ghost btn--sm" type="button" data-sch-remind="' + x.id + '">Напомнить</button>' +
                    "</div><p class=\"form__note\" data-sch-review-note=\"" + x.id + "\"></p>"
                  : '<p class="form__note">Только просмотр: решение по работе доступно роли «Проверяющий».</p>';
                return '<div class="pcard__section" style="margin-top:14px"><div class="row" style="justify-content:space-between">' +
                  "<b>" + esc(x.userName) + " · " + esc((assignments.filter(function (a) { return a.id === x.assignmentId; })[0] || {}).title || "задание") +
                  (x.attempt > 1 ? " · попытка " + x.attempt : "") + "</b>" +
                  '<span class="form__note">' + esc(fmtDate(x.createdAt)) + "</span></div>" +
                  '<p style="white-space:pre-wrap">' + esc(x.text) + "</p>" +
                  (x.aiNote ? '<p class="form__note">Использование ИИ: ' + esc(x.aiNote) + "</p>" : "") +
                  reviewControls + "</div>";
              }).join("")
              : '<p class="form__note">Новых работ нет — всё проверено.</p>') +
            (done.length
              ? '<div class="audit" style="margin-top:16px"><span class="kicker">Проверено: ' + done.length + "</span>" +
                '<div class="diag">' + done.slice(0, 12).map(function (x) {
                  return '<div class="diag__row"><span>' + esc(x.userName) + " · " +
                    esc((assignments.filter(function (a) { return a.id === x.assignmentId; })[0] || {}).title || "") +
                    "</span><b>" + (x.status === "accepted" ? "принято · " + x.points + " б." : "возвращено") +
                    (x.aiChecked ? " · ИИ проверен" : "") + "</b></div>";
                }).join("") + "</div></div>"
              : "") +
            "</div>"
          : "";
        zone.innerHTML = addHtml + listHtml + calendarHtml + '<div data-sch-admin-chat></div>' + modulesHtml + quizzesHtml + studentsHtml + diaryHtml + queueHtml;
        mountSchoolChat($("[data-sch-admin-chat]", zone), currentId);
        bindModules();
        bindQuizzes();

        var eventForm = $("[data-sch-event-form]", zone);
        if (eventForm) {
        var eventSave = $("[data-sch-event-save]", eventForm);
        var eventCancel = $("[data-sch-event-cancel]", eventForm);
        var eventNote = $("[data-sch-event-note]", eventForm);
        function resetEventEditor() {
          $("[data-sch-event-id]", eventForm).value = "";
          $("[data-sch-event-title]", eventForm).value = "";
          $("[data-sch-event-type]", eventForm).value = "meeting";
          $("[data-sch-event-start]", eventForm).value = "";
          $("[data-sch-event-end]", eventForm).value = "";
          $("[data-sch-event-link]", eventForm).value = "";
          $("[data-sch-event-description]", eventForm).value = "";
          eventSave.textContent = "Добавить событие";
          eventCancel.hidden = true;
          if (eventNote) eventNote.textContent = "";
        }
        function eventFields() {
          return {
            type: $("[data-sch-event-type]", eventForm).value,
            title: ($("[data-sch-event-title]", eventForm).value || "").trim(),
            startsAt: $("[data-sch-event-start]", eventForm).value,
            endsAt: $("[data-sch-event-end]", eventForm).value,
            link: ($("[data-sch-event-link]", eventForm).value || "").trim(),
            description: ($("[data-sch-event-description]", eventForm).value || "").trim(),
          };
        }
        eventSave.addEventListener("click", function () {
          var fields = eventFields();
          var id = $("[data-sch-event-id]", eventForm).value || "";
          if (fields.title.length < 4) { if (eventNote) eventNote.textContent = "Название — минимум 4 символа."; return; }
          if (!fields.startsAt) { if (eventNote) eventNote.textContent = "Укажите дату и время начала."; return; }
          eventSave.disabled = true;
          if (eventNote) eventNote.textContent = "Сохраняем…";
          var request = id ? Store.schoolEventSet(id, fields) : Store.schoolEventAdd(currentId, fields);
          request.then(function () {
            return loadZone();
          }, function (err) {
            eventSave.disabled = false;
            if (eventNote) eventNote.textContent = (err && err.message) || "Событие не сохранилось.";
          });
        });
        if (eventCancel) eventCancel.addEventListener("click", resetEventEditor);
        $$("[data-sch-event-edit]", zone).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var event = editableEvents.filter(function (item) { return item.id === btn.getAttribute("data-sch-event-edit"); })[0];
            if (!event) return;
            $("[data-sch-event-id]", eventForm).value = event.id;
            $("[data-sch-event-title]", eventForm).value = event.title || "";
            $("[data-sch-event-type]", eventForm).value = event.type || "meeting";
            $("[data-sch-event-start]", eventForm).value = event.startsAt || "";
            $("[data-sch-event-end]", eventForm).value = event.endsAt || "";
            $("[data-sch-event-link]", eventForm).value = event.link || "";
            $("[data-sch-event-description]", eventForm).value = event.description || "";
            eventSave.textContent = "Сохранить изменения";
            eventCancel.hidden = false;
            if (eventNote) eventNote.textContent = "Редактируете событие: " + event.title;
            eventForm.scrollIntoView({ behavior: "smooth", block: "center" });
          });
        });
        $$("[data-sch-event-delete]", zone).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-sch-event-delete");
            if (!window.confirm("Удалить событие из календаря?")) return;
            btn.disabled = true;
            Store.schoolEventDelete(id).then(loadZone, function (err) {
              btn.disabled = false;
              if (eventNote) eventNote.textContent = (err && err.message) || "Событие не удалилось.";
            });
          });
        });
        }

        var addBtn = $("[data-sch-a-add]", zone);
        if (addBtn) addBtn.addEventListener("click", function () {
          var titleEl = $("[data-sch-a-title]", zone);
          var briefEl = $("[data-sch-a-brief]", zone);
          var dueEl = $("[data-sch-a-due]", zone);
          var note = $("[data-sch-a-note]", zone);
          var title = (titleEl.value || "").trim();
          var brief = (briefEl.value || "").trim();
          if (title.length < 4) { if (note) note.textContent = "Название — минимум 4 символа."; return; }
          if (brief.length < 20) { if (note) note.textContent = "Опишите задание — минимум 20 символов."; return; }
          addBtn.disabled = true;
          Store.schoolAssignmentAdd(currentId, title, brief, (dueEl.value || "").trim()).then(function () {
            titleEl.value = ""; briefEl.value = ""; dueEl.value = "";
            return loadZone();
          }, function (err) {
            addBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не добавилось.";
          });
        });
        $$("[data-sch-a-edit]", zone).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-sch-a-edit");
            var assignment = assignments.filter(function (a) { return a.id === id; })[0];
            var row = btn.closest("[data-school-assignment]");
            var editor = row && $("[data-sch-a-editor]", row);
            if (!assignment || !editor) return;
            editor.innerHTML = '<div class="pcard__section" style="margin-top:10px"><div class="field"><label>Название задания</label>' +
              '<input type="text" data-sch-a-edit-title maxlength="120" value="' + esc(assignment.title) + '"></div>' +
              '<div class="field" style="margin-top:8px"><label>Описание</label><textarea data-sch-a-edit-brief rows="4" maxlength="4000">' +
              esc(assignment.brief) + '</textarea></div><div class="field" style="margin-top:8px"><label>Дедлайн</label>' +
              '<input type="date" data-sch-a-edit-due value="' + esc(assignment.dueAt || "") + '"></div>' +
              '<div class="row" style="gap:8px;margin-top:8px"><button class="btn btn--accent btn--sm" type="button" data-sch-a-save>Сохранить задание</button>' +
              '<button class="btn btn--ghost btn--sm" type="button" data-sch-a-cancel>Отмена</button><span class="form__note" data-sch-a-edit-note></span></div></div>';
            $("[data-sch-a-cancel]", editor).addEventListener("click", function () { editor.innerHTML = ""; });
            $("[data-sch-a-save]", editor).addEventListener("click", function (event) {
              var saveButton = event.currentTarget;
              var title = ($("[data-sch-a-edit-title]", editor).value || "").trim();
              var brief = ($("[data-sch-a-edit-brief]", editor).value || "").trim();
              var dueAt = ($("[data-sch-a-edit-due]", editor).value || "").trim();
              var note = $("[data-sch-a-edit-note]", editor);
              if (title.length < 4) { if (note) note.textContent = "Название — минимум 4 символа."; return; }
              if (brief.length < 20) { if (note) note.textContent = "Описание — минимум 20 символов."; return; }
              saveButton.disabled = true;
              Store.schoolAssignmentSet(id, { title: title, brief: brief, dueAt: dueAt }).then(loadZone, function (err) {
                saveButton.disabled = false;
                if (note) note.textContent = (err && err.message) || "Задание не сохранилось.";
              });
            });
          });
        });
        $$("[data-sch-a-delete]", zone).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-sch-a-delete");
            var row = btn.closest("[data-school-assignment]");
            var note = row && $("[data-sch-a-note]", row);
            if (!window.confirm("Удалить задание? У задания с работами, уроками или тестами удаление будет заблокировано.")) return;
            btn.disabled = true;
            Store.schoolAssignmentDelete(id).then(loadZone, function (err) {
              btn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Задание не удалилось.";
            });
          });
        });

        function bindReview(selector, decision) {
          $$(selector, zone).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var id = btn.getAttribute(selector.indexOf("accept") !== -1 ? "data-sch-accept" : "data-sch-return");
              var row = btn.closest(".pcard__section");
              var noteEl = zone.querySelector('[data-sch-review-note="' + id + '"]');
              var points = Number((row.querySelector("[data-sch-points]") || {}).value || 0);
              var gnote = ((row.querySelector("[data-sch-gnote]") || {}).value || "").trim();
              var pnote = ((row.querySelector("[data-sch-pnote]") || {}).value || "").trim();
              var aic = row.querySelector("[data-sch-aicheck]");
              if (decision === "accepted" && gnote.length < 10) {
                if (noteEl) noteEl.textContent = "Групповой разбор — минимум 10 символов: его увидит весь набор.";
                return;
              }
              if (decision === "returned" && gnote.length < 10 && pnote.length < 10) {
                if (noteEl) noteEl.textContent = "Напишите разбор — хотя бы один, групповой или личный.";
                return;
              }
              btn.disabled = true;
              Store.schoolSubReview(id, decision, points, gnote, pnote, aic && aic.checked).then(function () {
                loadZone();
              }, function (err) {
                btn.disabled = false;
                if (noteEl) noteEl.textContent = (err && err.message) || "Не сохранилось.";
              });
            });
          });
        }
        bindReview("[data-sch-accept]", "accepted");
        bindReview("[data-sch-return]", "returned");
        $$("[data-sch-grad]", zone).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var uid = btn.getAttribute("data-sch-grad");
            var row = btn.closest(".diag__row");
            btn.disabled = true;
            if (row) row.setAttribute("data-grad-busy", "1");
            Store.schoolGraduationPdf(uid).then(function (file) {
              btn.disabled = false;
              if (row) row.removeAttribute("data-grad-busy");
              var url = URL.createObjectURL(file.blob);
              var a = document.createElement("a");
              a.href = url;
              a.download = file.filename;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
              loadZone();
            }, function (err) {
              btn.disabled = false;
              if (row) row.removeAttribute("data-grad-busy");
              if (row) {
                var note = row.querySelector(".status");
                if (note) note.textContent = (err && err.message) || "Не собралось.";
              }
            });
          });
        });
        $$("[data-sch-remind]", zone).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-sch-remind");
            var noteEl = zone.querySelector('[data-sch-review-note="' + id + '"]');
            btn.disabled = true;
            Store.schoolSubRemind(id).then(function (res) {
              btn.disabled = false;
              if (noteEl) noteEl.textContent = res.sent
                ? "Напоминание ушло на почту ученика."
                : "Сервер почты не принял письмо — проверьте настройки ящика.";
            }, function (err) {
              btn.disabled = false;
              if (noteEl) noteEl.textContent = (err && err.message) || "Не отправилось.";
            });
          });
        });
        var refreshBtn = $("[data-sch-refresh]", zone);
        if (refreshBtn) refreshBtn.addEventListener("click", loadZone);
      }

      function drawApps() {
        if (!canSeeApplications || !appsEl || !appsNote) return;
        var pending = applications.filter(function (a) { return a.status === "pending"; });
        var accepted = applications.filter(function (a) { return a.status === "accepted"; });
        appsNote.textContent = "Новых заявок: " + pending.length +
          " · принято: " + accepted.length + ". Приём работает, только когда набор открыт.";
        appsEl.innerHTML =
          (pending.length
            ? '<div class="audit"><span class="kicker">Ждут решения</span>' +
              pending.map(function (a) {
                return '<div class="pcard__section" style="margin-top:12px"><div class="row" style="justify-content:space-between">' +
                  "<b>" + esc(a.name) + " · " + esc(a.direction) + "</b>" +
                  '<span class="form__note">' + esc(fmtDate(a.createdAt)) + "</span></div>" +
                  '<p class="form__note" style="white-space:pre-wrap">' + esc(a.motivation) + "</p>" +
                  '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px">' +
                  '<button class="btn btn--accent btn--sm" type="button" data-approve="' + a.id + '">Принять в школу</button>' +
                  '<input type="text" data-reason="' + a.id + '" placeholder="причина отказа" style="max-width:200px">' +
                  '<button class="btn btn--ghost btn--sm" type="button" data-reject="' + a.id + '">Отказать</button>' +
                  "</div></div>";
              }).join("") + "</div>"
            : '<p class="form__note">Новых заявок нет.</p>') +
          (accepted.length
            ? '<div class="audit" style="margin-top:16px"><span class="kicker">Принятые — зачислить в набор</span>' +
              accepted.map(function (a) {
                var inCohort = a.cohortId ? (cohortById(a.cohortId) || {}).name || "" : "";
                return '<div class="pcard__section" style="margin-top:12px"><div class="row" style="justify-content:space-between;align-items:center">' +
                  "<b>" + esc(a.name) + " · " + esc(a.direction) + "</b>" +
                  (inCohort
                    ? '<span class="status status--pub">в наборе: ' + esc(inCohort) + "</span>"
                    : '<div class="row" style="gap:6px"><select data-enroll-cohort>' +
                      cohorts.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + "</option>"; }).join("") +
                      '</select><button class="btn btn--accent btn--sm" type="button" data-enroll="' +
                      a.id + '">Зачислить</button></div>') +
                  "</div></div>";
              }).join("") + "</div>"
            : "");
        $$( "[data-enroll]", appsEl).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var appId = btn.getAttribute("data-enroll");
            var sel = btn.parentNode.querySelector("[data-enroll-cohort]");
            btn.disabled = true;
            Store.schoolEnroll(appId, sel.value).then(function () {
              refresh();
            }, function (err) {
              btn.disabled = false;
              appsNote.textContent = (err && err.message) || "Не зачислилось.";
            });
          });
        });
        $$( "[data-approve]", appsEl).forEach(function (btn) {
          btn.addEventListener("click", function () {
            if (!window.confirm("Принять человека в школу?")) return;
            btn.disabled = true;
            Store.schoolDecide(btn.getAttribute("data-approve"), "approve", "").then(refresh, function (err) {
              btn.disabled = false;
              appsNote.textContent = err.message;
            });
          });
        });
        $$( "[data-reject]", appsEl).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-reject");
            var reason = (($('[data-reason="' + id + '"]', appsEl) || {}).value || "").trim();
            if (reason.length < 5) { appsNote.textContent = "Напишите причину отказа — человек должен её увидеть."; return; }
            btn.disabled = true;
            Store.schoolDecide(id, "reject", reason).then(refresh, function (err) {
              btn.disabled = false;
              appsNote.textContent = err.message;
            });
          });
        });
      }

      function refresh() {
        return Store.schoolCohorts().then(function (res) {
          cohorts = res.cohorts || [];
          applications = res.applications || [];
          drawCohortPanel();
          drawApps();
          loadZone();
        }, function (err) {
          cohortPanel.innerHTML = '<p class="form__note">' + esc(err.message) + "</p>";
          appsEl.innerHTML = "";
        });
      }
      refresh();
    }

    /* --- Кабинет: работа в команде --------------------------------------- */
    function stepsHtml(steps) {
      if (!steps || !steps.length) return "";
      return steps.map(function (st) {
        return '<div class="diag__row"><span>' + esc(st.name) + '</span><b class="' +
          (st.ok ? "is-good" : "is-bad") + '">' + esc(st.ok ? (st.details || "ок") : (st.details || "ошибка")) +
          "</b></div>";
      }).join("");
    }

    /* ------------------------------------------------------------------
       ПОЧТА: состояние четырёх ящиков и помощник DeepSeek.
       Никаких паролей и адресов серверов на экране: всё уже настроено
       на сервере. Здесь только статус, проверка и переход в письма.
       ------------------------------------------------------------------ */
    /* Помощник письма. Ключ DeepSeek уже лежит на сервере: на экране только
       состояние и кнопка проверки. Поле для замены ключа спрятано в
       «Заменить ключ» — чтобы не выглядело, будто ключ нужно вводить заново. */
    function mountMailSettings(host) {
      if (!Store.aiStatus) return;
      var old = $("[data-mail-admin]");
      if (old) old.remove();

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:6px");
      section.setAttribute("data-mail-admin", "");
      section.innerHTML =
        '<div class="panel ai-panel" style="padding:20px" data-ai-panel>' +
        '<span class="kicker">Помощник писем</span>' +
        '<h3 style="margin:6px 0 8px">DeepSeek</h3>' +
        '<p class="form__note">Помощник составляет, сокращает и переводит текст письма. ' +
        "Ключ уже сохранён на сервере — вводить его не нужно и в браузер он не возвращается.</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center">' +
        '<button class="btn btn--ghost btn--sm" type="button" data-ai-test>Проверить связь</button>' +
        "</div>" +
        '<p class="form__note" data-ai-note style="margin-top:10px"></p>' +
        '<details class="ai-key"><summary>Заменить ключ</summary>' +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">' +
        '<input type="password" data-ai-key placeholder="Новый ключ DeepSeek, sk-…" ' +
        'autocomplete="new-password" style="flex:1;min-width:240px;max-width:420px">' +
        '<button class="btn btn--accent btn--sm" type="button" data-ai-save>Сохранить ключ</button>' +
        "</div></details></div>";
      host.appendChild(section);

      var aiNote = $("[data-ai-note]", section);

      function fillAi(ai) {
        if (!aiNote) return;
        aiNote.textContent = ai && ai.ready
          ? "Ключ на сервере, модель " + ai.model +
            (ai.lastTest ? " · проверка: " + (ai.lastTest.ok ? "работает" : ai.lastTest.error) : " · ещё не проверялся")
          : "Ключ не задан — помощник в письмах выключен.";
      }

      Store.aiStatus().then(function (res) { fillAi(res.ai); }, function () {});

      var testAi = $("[data-ai-test]", section);
      if (testAi) testAi.addEventListener("click", function () {
        testAi.disabled = true;
        aiNote.textContent = "Спрашиваем DeepSeek…";
        Store.aiTest().then(function (res) {
          testAi.disabled = false;
          aiNote.textContent = "DeepSeek ответил: «" + res.answer + "». Модель: " + (res.ai && res.ai.model);
        }, function (err) {
          testAi.disabled = false;
          aiNote.textContent = (err && err.message) || "Не ответил.";
        });
      });

      var saveAi = $("[data-ai-save]", section);
      if (saveAi) saveAi.addEventListener("click", function () {
        var keyEl = $("[data-ai-key]", section);
        var key = ((keyEl && keyEl.value) || "").trim();
        if (!key) { aiNote.textContent = "Вставьте новый ключ DeepSeek."; return; }
        saveAi.disabled = true;
        Store.aiSave({ key: key }).then(function (res) {
          saveAi.disabled = false;
          if (keyEl) keyEl.value = "";
          fillAi(res.ai);
        }, function (err) {
          saveAi.disabled = false;
          aiNote.textContent = (err && err.message) || "Не сохранилось.";
        });
      });
    }

    /* Обращения: автор пишет через /support, здесь — очередь и ответ. */
    function mountSupportQueue(host) {
      var old = $("[data-support-admin]");
      if (old) old.remove();
      if (!Store.supportQueue) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-support-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Поддержка</span>' +
        "<h2>Обращения авторов</h2>" +
        '<p class="sec-head__text">Ответ отправляется через почтовый сервер, если почта настроена. ' +
        "Если сервер не подтвердил отправку, ответ сохраняется здесь — его можно переслать вручную.</p>" +
        '<button class="btn btn--ghost btn--sm" type="button" data-support-fullscreen aria-pressed="false">Развернуть на весь экран</button></div></div>' +
        '<div data-support-admin-list><p class="form__note">Загружаем…</p></div>';
      host.appendChild(section);

      var listEl = $("[data-support-admin-list]", section);
      var fullscreen = $("[data-support-fullscreen]", section);
      function setExpanded(active) {
        section.classList.toggle("support-workspace--expanded", active);
        document.body.classList.toggle("support-workspace-open", active);
        fullscreen.textContent = active ? "Закрыть полный экран" : "Развернуть на весь экран";
        fullscreen.setAttribute("aria-pressed", active ? "true" : "false");
      }
      fullscreen.addEventListener("click", function () { setExpanded(!section.classList.contains("support-workspace--expanded")); });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && section.classList.contains("support-workspace--expanded")) { setExpanded(false); fullscreen.focus(); }
      });

      function draw(items) {
        if (!items.length) {
          listEl.innerHTML = '<div class="fill-note fill-note--flat"><b>Обращений нет</b>' +
            "<p>Новые вопросы появятся здесь сразу после отправки формы на /support.</p></div>";
          return;
        }
        listEl.innerHTML = '<div class="editorial-queue">' + items.map(function (t) {
          return '<div class="editorial-card"><div class="editorial-card__top"><b>' +
            esc(t.name) + " · " + esc(t.topic) + "</b><span>" + esc(fmtDate(t.createdAt)) +
            "</span></div>" +
            '<div class="editorial-card__meta">' + esc(t.email) + " · № " +
            esc(t.id.replace("sp_", "").toUpperCase()) + (t.mailed ? " · уведомление принято почтовым сервером" : "") +
            "</div><p>" + esc(t.message) + "</p>" +
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
            '<textarea class="support-workspace__answer" rows="4" ' +
            'placeholder="Ответ автору" aria-label="Ответ автору" data-sp-answer="' + esc(t.id) + '"></textarea>' +
            '<button class="btn btn--accent btn--sm" type="button" data-sp-close="' + esc(t.id) +
            '">Ответить и закрыть</button></div></div>';
        }).join("") + "</div>";

        $$("[data-sp-close]", listEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var id = b.getAttribute("data-sp-close");
            var input = listEl.querySelector('[data-sp-answer="' + id + '"]');
            var answer = input ? input.value.trim() : "";
            if (answer.length < 5) {
              window.alert("Напишите ответ — минимум пять символов.");
              return;
            }
            b.disabled = true;
            Store.supportClose(id, answer).then(function (res) {
              b.disabled = false;
              if (!res.mailed) {
                window.alert("Ответ сохранён, но почтовый сервер не подтвердил отправку — " +
                  "перешлите ответ вручную на адрес автора.");
              }
              return Store.supportQueue();
            }).then(draw, function (e) {
              b.disabled = false;
              window.alert(e.message);
            });
          });
        });
      }

      Store.supportQueue().then(draw, function () { draw([]); });
    }

    function mountEditorialQueue(host) {
      var old = $("[data-editorial-admin]");
      if (old) old.remove();
      if (!Store.editorialQueue) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-editorial-admin", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Редакции</span>' +
        "<h2>Заявки в редакции регионов</h2>" +
        '<p class="sec-head__text">Основатель решает сам. Если решения нет семь дней, заявка ' +
        "попадает сюда: центральная комиссия принимает или отказывает с основанием.</p>" +
        '<a class="btn btn--accent btn--sm" href="/editorial-admin">Открыть отдельное рабочее пространство редакций</a></div></div>' +
        '<div class="panel"><div data-confirm-slot style="display:none"></div>' +
        '<p class="form__note" data-editorial-admin-status></p></div>' +
        '<div data-editorial-admin-list><p class="form__note">Загружаем…</p></div>';
      host.appendChild(section);

      var listEl = $("[data-editorial-admin-list]", section);
      var statusEl = $("[data-editorial-admin-status]", section);
      var slotEl = $("[data-confirm-slot]", section);

      function draw(items) {
        if (!items.length) {
          listEl.innerHTML = '<div class="fill-note fill-note--flat"><b>Заявок нет</b>' +
            "<p>Новые заявления появятся здесь в тот же момент.</p></div>";
          return;
        }
        listEl.innerHTML = '<div class="editorial-queue">' + items.map(function (a) {
          return '<div class="editorial-card"><div class="editorial-card__top"><b>' + esc(a.name) +
            "</b><span>" + esc(fmtDate(a.createdAt)) +
            (a.escalated ? " · передано комиссии" : "") + "</span></div>" +
            '<div class="editorial-card__meta">' + esc(a.email) + " · " + esc(a.birthDate) +
            " · редакция: " + esc(a.editorialId) + "</div>" +
            "<p>" + esc(a.why) + "</p>" +
            '<div class="row" style="margin-top:10px">' +
            '<button class="btn btn--accent btn--sm" type="button" data-edc-ok="' + esc(a.id) + '">Принять</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-edc-no="' + esc(a.id) + '">Отказать</button>' +
            "</div></div>";
        }).join("") + "</div>";

        function sendDecision(id, decision, note, btn) {
          btn.disabled = true;
          Store.editorialReview(id, decision, note).then(function () {
            btn.disabled = false;
            return Store.editorialQueue().then(draw);
          }, function (e) {
            btn.disabled = false;
            if (e && e.needConfirm) {
              askConfirm(slotEl, statusEl, function () { sendDecision(id, decision, note, btn); });
              return;
            }
            statusEl.textContent = (e && e.message) || "Не удалось сохранить решение.";
          });
        }
        $$("[data-edc-ok]", listEl).forEach(function (b) {
          b.addEventListener("click", function () {
            sendDecision(b.getAttribute("data-edc-ok"), "approved", "", b);
          });
        });
        $$("[data-edc-no]", listEl).forEach(function (b) {
          b.addEventListener("click", function () {
            var note = window.prompt("Основание отказа:", "");
            if (note === null) return;
            if (note.trim().length < 5) { statusEl.textContent = "Основание — минимум 5 символов."; return; }
            sendDecision(b.getAttribute("data-edc-no"), "rejected", note.trim(), b);
          });
        });
      }

      Store.editorialQueue().then(draw, function (err) {
        statusEl.textContent = (err && err.message) || "Не удалось загрузить заявки.";
        listEl.innerHTML = "";
      });
    }

    function mountConsentQueue(host) {
      var old = $("[data-consent-queue]");
      if (old) old.remove();
      if (!Store.consentQueue) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-consent-queue", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Согласия</span>' +
        "<h2>Сканы согласий: обработка и распространение</h2>" +
        '<p class="sec-head__text">Автор подписывает документ от руки и загружает фото. ' +
        "Согласие на обработку разрешает работу с данными; отдельное согласие на распространение " +
        "нужно для публикации отмеченных персональных данных на сайте и выбранных площадках. " +
        "Для отказа нужно основание.</p></div></div>" +
        '<div class="panel"><div class="row" style="align-items:flex-end">' +
        '<div data-confirm-slot style="display:none"></div>' +
        '<label class="form__note">Документ ' +
        '<select data-consent-kind style="margin-left:8px">' +
        '<option value="">все</option>' +
        '<option value="processing">обработка данных</option>' +
        '<option value="distribution">распространение данных</option>' +
        "</select></label>" +
        '<button class="btn btn--sm" type="button" data-consent-load>Показать согласия</button></div>' +
        '<p class="form__note" data-consent-status></p></div><div data-consent-list></div>';
      host.appendChild(section);

            var statusEl = $("[data-consent-status]", section);
      var listEl = $("[data-consent-list]", section);
      var slotEl = $("[data-confirm-slot]", section);

      var LABEL = {
        pending: '<span class="status status--pending">на проверке</span>',
        approved: '<span class="status status--pub">одобрено</span>',
        rejected: '<span class="status status--rejected">отклонено</span>',
      };

      function row(c) {
        var badge = LABEL[c.status] || LABEL.pending;
        var docLabel = c.kind === "distribution"
          ? "Распространение данных · сайт и отмеченные площадки"
          : "Обработка данных · работа на сайте";
        return (
          '<div class="admin-review"><div class="admin-review__top"><b>' +
          esc(c.name || "Автор") + "</b>" + badge + "</div>" +
          '<div class="admin-review__meta">' + esc(docLabel) + "</div>" +
          (c.purpose ? '<div class="admin-review__meta">Конкурс: ' + esc(c.purpose) + "</div>" : "") +
          '<div class="admin-review__meta">' + esc(c.email || "") +
          (c.userRegion ? " · " + esc(regionName(c.userRegion)) : "") +
          " · " + esc(fmtDate(c.createdAt)) + "</div>" +
          (c.scan
            ? '<a class="consent-thumb" href="' + esc(c.scan) + '" target="_blank" rel="noopener">' +
              '<img src="' + esc(c.scan) + '" alt="Скан согласия"></a>'
            : "") +
          (c.note ? '<p class="admin-review__excerpt">Основание: ' + esc(c.note) + "</p>" : "") +
          (c.status === "pending"
            ? '<div class="admin-review__actions">' +
              '<input class="admin-review__note" type="text" placeholder="Основание (обязательно для отказа)" ' +
              'data-consent-note="' + esc(c.id) + '">' +
              '<button class="btn btn--sm" type="button" data-consent-approve="' + esc(c.id) + '">Одобрить</button>' +
              '<button class="btn btn--sm btn--ghost" type="button" data-consent-reject="' +
              esc(c.id) + '">Отклонить</button></div>'
            : "") +
          "</div>"
        );
      }

      function load() {
        statusEl.textContent = "Загружаем…";
        var kindEl = $("[data-consent-kind]", section);
        Store.consentQueue(kindEl ? kindEl.value : "").then(function (res) {
          if (!res || !res.ok) {
            statusEl.textContent = (res && res.error) || "Сервер не ответил.";
            return;
          }
          var list = res.consents || [];
          var waiting = list.filter(function (c) { return c.status === "pending"; }).length;
          statusEl.textContent = "Согласий всего: " + list.length + ", ждут проверки: " + waiting + ".";
          listEl.innerHTML = list.length
            ? list.map(row).join("")
            : '<div class="empty"><h3>Согласий пока нет</h3><p>Автор загружает скан в личном ' +
              "кабинете, в блоке «Согласие на обработку персональных данных».</p></div>";

          $$("[data-consent-approve], [data-consent-reject]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var id = btn.getAttribute("data-consent-approve") || btn.getAttribute("data-consent-reject");
              var approve = btn.hasAttribute("data-consent-approve");
              var noteEl = $('[data-consent-note="' + id + '"]', listEl);
              var note = noteEl ? noteEl.value.trim() : "";
              if (!approve && note.length < 5) {
                statusEl.textContent = "Чтобы отклонить, напишите основание — не короче пяти символов.";
                return;
              }
              function sendReview() {
                btn.disabled = true;
                Store.consentReview(id, approve ? "approved" : "rejected", note).then(function (r) {
                  btn.disabled = false;
                  if (r && r.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                  if (!r || !r.ok) {
                    statusEl.textContent = (r && r.error) || "Не удалось сохранить решение.";
                    return;
                  }
                  load();
                }, function (err) {
                  btn.disabled = false;
                  if (err && err.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                  statusEl.textContent = (err && err.message) || "Не удалось сохранить решение.";
                });
              }
              sendReview();
            });
          });
        }, function (err) {
          statusEl.textContent = (err && err.message) || "Не удалось загрузить согласия.";
          listEl.innerHTML = "";
        });
      }

      $("[data-consent-load]", section).addEventListener("click", load);
      load();
    }

    function mountCardQueue(host) {
      var old = $("[data-card-queue]");
      if (old) old.remove();
      if (!Store.apiCardQueue) return;

      var section = document.createElement("section");
      section.className = "section wrap";
      section.setAttribute("style", "padding-top:0");
      section.setAttribute("data-card-queue", "");
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Пресс-карты</span>' +
        "<h2>Заявки на карту автора</h2>" +
        '<p class="sec-head__text">Автор подаёт заявку и выбирает способ получения. Одобрение присваивает номер и запускает срок действия; фактическое личное вручение или почтовую отправку редакция фиксирует отдельным действием.</p></div></div>' +
        '<div class="panel"><div class="row" style="align-items:flex-end">' +
        '<div data-confirm-slot style="display:none"></div>' +
        '<button class="btn btn--sm" type="button" data-card-load>Показать заявки</button></div>' +
        '<p class="form__note" data-card-status></p></div><div data-card-list></div>';
      host.appendChild(section);

            var statusEl = $("[data-card-status]", section);
      var listEl = $("[data-card-list]", section);
      var slotEl = $("[data-confirm-slot]", section);

      function todayDateInput() {
        var d = new Date();
        var month = String(d.getMonth() + 1).padStart(2, "0");
        var day = String(d.getDate()).padStart(2, "0");
        return d.getFullYear() + "-" + month + "-" + day;
      }

      function row(card) {
        var postal = !!(card.delivery && card.delivery.method === "post");
        var handoverRecorded = !!card.handedOverAt;
        var dispatchRecorded = !!(card.dispatch && card.dispatch.sentAt);
        var canDownloadAct = postal ? dispatchRecorded : handoverRecorded;
        var posts = (card.posts || [])
          .map(function (p) {
            return "№ " + String(p.number || 0).padStart(4, "0") + " " + p.title;
          })
          .join(" · ");
        var badge = cardStatusBadge(card);
        return (
          '<div class="admin-review"><div class="admin-review__top"><b>' + esc(card.authorName || "Автор") +
          "</b>" + badge + "</div>" +
          '<div class="admin-review__meta">' +
          (card.byRole ? "Заявка по должности · " : "") +
          "Материалов в заявке: " + (card.posts || []).length +
          " · " + esc(fmtDate(card.createdAt)) + "</div>" +
          '<p class="admin-review__excerpt">' + esc(posts) + "</p>" +
          (card.motivation ? '<p class="admin-review__excerpt"><b>Мотивация:</b> ' + esc(card.motivation) + '</p>' : '') +
          deliveryHtml(card) +
          (card.note ? '<p class="admin-review__excerpt">Основание: ' + esc(card.note) + "</p>" : "") +
          (card.status === "pending" && hasCap("cards.issue")
            ? '<div class="admin-review__actions">' +
              '<input class="admin-review__note" type="text" placeholder="Комментарий автору (для отказа — обязательно)" data-card-note="' + esc(card.id) + '">' +
              '<button class="btn btn--sm" type="button" data-card-approve="' + esc(card.id) + '">Одобрить заявку</button>' +
              '<button class="btn btn--sm btn--ghost" type="button" data-card-reject="' + esc(card.id) + '">Вернуть</button>' +
              "</div>"
            : (card.status === "issued" || card.status === "expired") &&
                (hasCap("cards.issue") || hasCap("cards.extend") || hasCap("cards.revoke"))
              ? '<div class="admin-review__actions">' +
                '<input class="admin-review__note" type="text" placeholder="Основание решения" data-card-life-note="' + esc(card.id) + '">' +
                (hasCap("cards.extend")
                  ? '<input class="admin-review__points" type="number" min="1" max="24" value="12" data-card-months="' + esc(card.id) + '" aria-label="Месяцев продления">' +
                    '<button class="btn btn--sm" type="button" data-card-extend="' + esc(card.id) + '">Продлить</button>'
                  : "") +
                (hasCap("cards.revoke")
                  ? '<button class="btn btn--sm btn--ghost" type="button" data-card-revoke="' + esc(card.id) + '">Отозвать</button>'
                  : "") +
                (card.status === "issued" && hasCap("cards.issue") && postal
                  ? '<button class="btn btn--sm btn--ghost" type="button" data-card-dispatch="' + esc(card.id) + '" data-card-dispatch-tracking="' +
                    esc(card.dispatch && card.dispatch.tracking || "") + '">' +
                    (dispatchRecorded ? "Обновить трек-номер" : "Отметить передачу почте") + '</button>'
                  : "") +
                (card.status === "issued" && hasCap("cards.issue") && !postal && !handoverRecorded
                  ? '<input class="admin-review__note" type="date" value="' + esc(todayDateInput()) + '" data-card-handover-date="' + esc(card.id) + '" aria-label="Дата фактического вручения">' +
                    '<input class="admin-review__note" type="text" value="' + esc(card.issuePlace || "Москва, редакция") + '" data-card-handover-place="' + esc(card.id) + '" aria-label="Место фактического вручения">' +
                    '<button class="btn btn--sm btn--ghost" type="button" data-card-handover="' + esc(card.id) + '">Отметить личное вручение</button>'
                  : "") +
                (card.status === "issued" && hasCap("cards.issue") && card.number && card.verifyCode
                  ? '<button class="btn btn--sm btn--ghost" type="button" data-card-pdf="' + esc(card.id) + '">Печать карты (PDF)</button>' +
                    (canDownloadAct ? '<button class="btn btn--sm" type="button" data-card-act="' + esc(card.id) + '">Скачать акт передачи (PDF)</button>' : "")
                  : "") +
                "</div>"
              : "") +
          "</div>"
        );
      }

      function deliveryHtml(card) {
        var d = card.delivery || {};
        var postal = d.method === "post";
        var lines = [
          "<b>Как получить:</b> " + esc(postal ? "Почтой России" : d.method === "personal" ? "Лично в Москве" : "не указано"),
        ];
        if (d.fullName) lines.push("<b>Получатель:</b> " + esc(d.fullName));
        if (d.phone) lines.push("<b>Телефон:</b> " + esc(d.phone));
        if (postal) {
          if (d.index) lines.push("<b>Индекс:</b> " + esc(d.index));
          if (d.address) lines.push("<b>Адрес:</b> " + esc(d.address));
        }
        var approvedAt = card.approvedAt || card.issuedAt;
        if (approvedAt) lines.push("<b>Заявка одобрена:</b> " + esc(fmtDate(approvedAt)));
        if (card.validUntil) lines.push("<b>Действует до:</b> " + esc(fmtDate(card.validUntil)));
        if (card.issuePlace) lines.push("<b>Согласованное место получения:</b> " + esc(card.issuePlace));
        if (postal) {
          if (card.dispatch && card.dispatch.sentAt) {
            lines.push("<b>Передана почте:</b> " + esc(fmtDate(card.dispatch.sentAt)) +
              (card.dispatch.tracking ? " · трек " + esc(card.dispatch.tracking) : ""));
          } else {
            lines.push("<b>Отправка:</b> ещё не отмечена редакцией" +
              (card.dispatch && card.dispatch.tracking ? " · трек " + esc(card.dispatch.tracking) : ""));
          }
        } else if (card.handedOverAt) {
          lines.push("<b>Фактически передана:</b> " + esc(fmtDate(card.handedOverAt)) +
            (card.handedOverPlace ? " · " + esc(card.handedOverPlace) : ""));
        } else if (approvedAt) {
          lines.push("<b>Фактическое вручение:</b> ещё не отмечено редакцией");
        }
        if (card.revokedAt) lines.push("<b>Отозвана:</b> " + esc(fmtDate(card.revokedAt)));
        return '<div class="pcard__list" style="margin:10px 0">' + lines.map(function (l) {
          return '<div class="pcard__line"><span>' + l + "</span><span></span><span></span></div>";
        }).join("") + "</div>";
      }

      function load() {
        statusEl.textContent = "Загружаем…";
        Store.apiCardQueue("").then(function (res) {
          if (!res || !res.ok) {
            statusEl.textContent = (res && res.error) || "Сервер не ответил.";
            return;
          }
          var list = res.requests || [];
          var waiting = list.filter(function (c) {
            return c.status === "pending";
          }).length;
          statusEl.textContent = "Заявок всего: " + list.length + ", ждут решения: " + waiting + ".";
          listEl.innerHTML = list.length
            ? list.map(row).join("")
            : '<div class="empty"><h3>Заявок пока нет</h3><p>Автор подаёт заявку в личном кабинете, ' +
              "когда у него появятся опубликованные материалы.</p></div>";
          $$("[data-card-approve], [data-card-reject]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var id = btn.getAttribute("data-card-approve") || btn.getAttribute("data-card-reject");
              var approve = btn.hasAttribute("data-card-approve");
              var noteEl = $('[data-card-note="' + id + '"]', listEl);
              var note = noteEl ? noteEl.value.trim() : "";
              if (!approve && note.length < 5) {
                statusEl.textContent = "Для отказа нужно основание — не короче пяти символов.";
                return;
              }
              var place = "";
              var tracking = "";
              if (approve) {
                var selectedCard = list.filter(function (item) { return item.id === id; })[0] || {};
                var postal = selectedCard.delivery && selectedCard.delivery.method === "post";
                place = window.prompt(
                  "Место, согласованное для получения карты (не дата и не отметка о фактическом вручении).",
                  postal ? "Почта России" : "Москва, редакция"
                );
                if (place === null) return;
                if (postal) {
                  tracking = window.prompt("Трек-номер (само наличие трека не отмечает фактическую отправку).", "") || "";
                }
              }
              function sendReview() {
                btn.disabled = true;
                Store.apiCardReview("", id, approve ? "approve" : "reject", note, place, tracking)
                  .then(function (r) {
                    btn.disabled = false;
                    if (r && r.needConfirm) { askConfirm(slotEl, statusEl, sendReview); return; }
                    if (!r || !r.ok) {
                      statusEl.textContent = (r && r.error) || "Не удалось сохранить решение.";
                      return;
                    }
                    load();
                  }, function (err) {
                    btn.disabled = false;
                    statusEl.textContent = (err && err.message) || "Не удалось сохранить решение.";
                  });
              }
              sendReview();
            });
          });

          $$("[data-card-pdf]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              downloadCardPdf(btn.getAttribute("data-card-pdf"), btn, statusEl);
            });
          });
          $$("[data-card-act]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              downloadCardAct(btn.getAttribute("data-card-act"), btn, statusEl);
            });
          });
          $$("[data-card-dispatch]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var id = btn.getAttribute("data-card-dispatch");
              var trackingValue = btn.getAttribute("data-card-dispatch-tracking") || "";
              var tracking = window.prompt(
                "Подтвердите, что карту уже передали почтовому оператору. Укажите трек-номер (можно оставить пустым):",
                trackingValue
              );
              if (tracking === null) return;
              if (!window.confirm("Сохранить отметку о фактической передаче карты почте сегодня?")) return;
              btn.disabled = true;
              Store.cardDispatch(id, tracking.trim()).then(function () {
                btn.disabled = false;
                load();
              }, function (err) {
                btn.disabled = false;
                statusEl.textContent = (err && err.message) || "Не удалось сохранить дату отправки.";
              });
            });
          });
          $$("[data-card-handover]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var id = btn.getAttribute("data-card-handover");
              var dateEl = $('[data-card-handover-date="' + id + '"]', listEl);
              var placeEl = $('[data-card-handover-place="' + id + '"]', listEl);
              var handoverDate = dateEl ? dateEl.value : "";
              var handoverPlace = placeEl ? placeEl.value.trim() : "";
              if (!handoverDate) {
                statusEl.textContent = "Укажите дату, когда карту действительно передали автору.";
                if (dateEl) dateEl.focus();
                return;
              }
              if (!handoverPlace) {
                statusEl.textContent = "Укажите место фактической передачи карты.";
                if (placeEl) placeEl.focus();
                return;
              }
              if (!window.confirm("Подтвердите, что карта уже фактически вручена автору. Сохранить эту дату и место?")) return;
              btn.disabled = true;
              Store.cardHandover(id, handoverDate, handoverPlace).then(function (res) {
                btn.disabled = false;
                if (!res || !res.ok) {
                  statusEl.textContent = (res && res.error) || "Не удалось сохранить дату вручения.";
                  return;
                }
                load();
              }, function (err) {
                btn.disabled = false;
                statusEl.textContent = (err && err.message) || "Не удалось сохранить дату вручения.";
              });
            });
          });
          $$("[data-card-revoke], [data-card-extend]", listEl).forEach(function (btn) {
            btn.addEventListener("click", function () {
              var extend = btn.hasAttribute("data-card-extend");
              var id = btn.getAttribute("data-card-extend") || btn.getAttribute("data-card-revoke");
              var noteEl = $('[data-card-life-note="' + id + '"]', listEl);
              var monthsEl = $('[data-card-months="' + id + '"]', listEl);
              var note = noteEl ? noteEl.value.trim() : "";
              if (!extend && note.length < 5) {
                statusEl.textContent = "Для отзыва нужно основание — не короче пяти символов.";
                return;
              }
              var months = monthsEl ? Number(monthsEl.value) || 12 : 12;
              function sendLife() {
                btn.disabled = true;
                var call = extend ? Store.cardExtend(id, months, note) : Store.cardRevoke(id, note);
                call.then(function () {
                  btn.disabled = false;
                  load();
                }, function (err) {
                  btn.disabled = false;
                  if (err && err.needConfirm) { askConfirm(slotEl, statusEl, sendLife); return; }
                  statusEl.textContent = (err && err.message) || "Не удалось сохранить решение.";
                });
              }
              sendLife();
            });
          });
        }, function (err) {
          statusEl.textContent = (err && err.message) || "Не удалось загрузить заявки.";
          listEl.innerHTML = "";
        });
      }

      $("[data-card-load]", section).addEventListener("click", load);
      load();
    }

    render();
  }

  /* 7. Главная ============================================================= */

  function contactEmail() {
    var s = Store ? Store.getSettings() : null;
    return (s && s.org.email) || SC.brand.email || "";
  }

  function pressCardBlock() {
    var all = allArticles();
    var settings = Store ? Store.getSettings() : { card: { prefix: "СК", year: 2026, minPosts: 5 }, org: {} };
    var stats = [
      { n: MAP.regions.length, l: "регионов на карте" },
      { n: all.length, l: "материалов в ленте" },
      { n: (SC.docs || []).length, l: "документов проекта" },
      { n: settings.card.minPosts, l: "публикаций для заявки на пресс-карту" },
    ];
    return (
      '<section class="section--tight wrap presscard-wrap">' +
      '<div class="presscard" data-reveal>' +
      '<div class="presscard__main">' +
      '<div class="presscard__top">' +
      '<span class="presscard__label">Пресс-карта проекта</span>' +
      '<span class="presscard__code">' + esc(settings.card.prefix) + "-" +
      esc(String(settings.card.year)) + "-000</span>" +
      "</div>" +
      '<img class="presscard__logo" src="/assets/img/logo.png" alt="Смена контента" ' +
      'width="166" height="30" loading="lazy">' +
      '<div class="presscard__desc">Молодёжное медиа · Медиашкола · Сообщество авторов. ' +
      "Рассказываем истории из регионов России и учим их делать.</div>" +
      '<div class="presscard__row">' +
      "<span><b>Основан</b>" + esc(String(SC.brand.year || 2026)) + "</span>" +
      "<span><b>Выдаёт</b>" + esc(settings.org.center || settings.org.name) + "</span>" +
      "<span><b>Заявка автора</b>после " + esc(String(settings.card.minPosts)) +
      " опубликованных материалов</span>" +
      "<span><b>Регион запуска</b>" + esc(SC.brand.launchRegionName || settings.org.city || "—") + "</span>" +
      "</div>" +
      "</div>" +
      '<div class="presscard__side">' +
      '<div class="presscard__stats">' +
      stats.map(function (st) {
        return '<div><b data-count="' + st.n + '">' + st.n + "</b><span>" + st.l + "</span></div>";
      }).join("") +
      "</div>" +
      '<div class="presscard__actions">' +
      '<a class="btn btn--sm" href="/assets/docs/press-kit.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Пресс-кит (PDF)</a>' +
      '<a class="btn btn--sm btn--ghost" href="/docs">Документы</a>' +
      "</div>" +
      '<div class="presscard__stamp" aria-hidden="true">смена<br>контента<br><span>' +
      esc(String(SC.brand.year || 2026)) + "</span></div>" +
      "</div></div></section>"
    );
  }

  function initHome() {
    var all = sortedArticles();
    var lead = all[0];
    var heroHost = $("[data-hero]");

    if (heroHost && lead) {
      var liveItems = all.slice(1, 5);
      var sideCard = all.filter(function (a) { return a.image && a.id !== lead.id; })[0] || all[1];

      heroHost.innerHTML =
        '<div class="wrap"><div class="hero__grid">' +
        '<div class="hero__lead-col">' +
        '<a class="hero__lead" href="' + articleUrl(lead.id) + '">' +
        '<div class="hero__media"><img src="' + thumb(lead.image || "") + '" alt="' +
        esc(lead.imageAlt || lead.title) + '"><span class="hero__flag">Главное</span></div>' +
        '<div class="hero__text">' +
        '<span class="kicker">' + esc(lead.format) + " · " + esc(regionName(lead.region)) + "</span>" +
        '<h1 class="hero__title">' + esc(lead.title) + "</h1>" +
        '<p class="hero__excerpt">' + esc(lead.excerpt) + "</p>" +
        '<div class="meta"><span>' + esc(authorOf(lead).name) + "</span>" +
        '<span class="meta__dot"></span><span>' + fmtDate(lead.date) + "</span>" +
        '<span class="meta__dot"></span><span>' + (lead.read || 4) + " мин чтения</span></div>" +
        "</div></a></div>" +
        '<aside class="hero__side">' +
        '<div class="side-head"><h2>Лента редакции</h2><span class="live-dot">свежее</span></div>' +
        '<ul class="live-list">' +
        liveItems.map(function (a) {
          return '<li><a href="' + articleUrl(a.id) + '"><time>' + fmtWhen(a.date) +
            "</time><h3>" + esc(a.title) + "</h3></a></li>";
        }).join("") +
        "</ul>" +
        (sideCard
          ? '<a class="side-card" href="' + articleUrl(sideCard.id) + '">' +
            (sideCard.image
              ? '<img src="' + thumb(sideCard.image) + '" alt="' +
                esc(sideCard.imageAlt || sideCard.title) + '" loading="lazy">'
              : "") +
            '<div class="meta"><span>' + esc(sideCard.format) +
            '</span><span class="meta__dot"></span><span>' +
            esc(regionName(sideCard.region)) + "</span></div>" +
            "<h3>" + esc(sideCard.title) + "</h3></a>"
          : "") +
        '<div class="side-note"><b>Хотите публиковаться?</b> Регистрация занимает минуту — ' +
        'после неё вы получаете пресс-карту и можете писать материалы. ' +
        '<a href="/join">Зарегистрироваться</a></div>' +
        "</aside></div></div>";
    } else if (heroHost) {
      heroHost.innerHTML =
        '<div class="wrap"><div class="hero-empty" data-reveal>' +
        '<div class="hero-empty__text">' +
        '<span class="kicker">Лента пока пустая</span>' +
        '<h1>Здесь появятся материалы авторов из регионов</h1>' +
        '<p class="lead">Проект только открывается. Первые тексты, репортажи и фотоистории ' +
        "появятся здесь, как только авторы их опубликуют — без выдуманных новостей и заглушек.</p>" +
        '<div class="row"><a class="btn btn--accent" href="/join">Стать автором</a>' +
        '<a class="btn btn--ghost" href="#map">Посмотреть карту регионов</a></div>' +
        "</div>" +
        '<div class="hero-empty__side">' +
        '<div class="hero-empty__item"><b>01</b><span>Регистрация — минута</span></div>' +
        '<div class="hero-empty__item"><b>02</b><span>Материал проверяет редакция</span></div>' +
        '<div class="hero-empty__item"><b>03</b><span>Публикация и пресс-карта</span></div>' +
        "</div></div></div>";
    }

    var ticker = $("[data-ticker]");
    if (ticker) {
      var items = all.slice(0, 8).map(function (a) {
        return '<a class="ticker__item" href="' + articleUrl(a.id) + '"><time>' +
          fmtTime(a.date) + "</time>" + esc(a.title) + "</a>";
      }).join("");
      ticker.innerHTML = items
        ? '<div class="ticker__inner"><div class="ticker__label"><span>Лента</span></div>' +
          '<div class="ticker__viewport"><div class="ticker__track">' + items + items +
          "</div></div></div>"
        : '<div class="ticker__inner"><div class="ticker__label"><span>Лента</span></div>' +
          '<div class="ticker__viewport"><div class="ticker__text">Лента наполняется — ' +
          "первыми будут материалы авторов проекта</div></div></div>";
    }

    mountMapSection();

    // лента с фильтрами по темам
    var feed = $("[data-feed]");
    if (feed) {
      var tabs = $("[data-feed-tabs]");
      var topics = ["Все"].concat(SC.topics || []);
      var state = { topic: "Все", limit: 9 };

      function renderFeed() {
        var list = all.filter(function (a) {
          return state.topic === "Все" || a.topic === state.topic;
        });
        var shown = list.slice(0, state.limit);
        feed.innerHTML = shown.length
          ? shown.map(function (a, i) {
              return card(a, "default", ' data-reveal data-delay="' + (i % 3) + '"');
            }).join("")
          : '<div class="no-data">По этой теме материалов пока нет.</div>';
        var more = $("[data-feed-more]");
        if (more) more.classList.toggle("is-hidden", list.length <= state.limit);
        initAnimations();
      }

      if (tabs) {
        tabs.innerHTML = topics.map(function (t, i) {
          return '<button class="chip' + (i === 0 ? " is-on" : "") +
            '" type="button" data-topic="' + esc(t) + '">' + esc(t) + "</button>";
        }).join("");
        tabs.addEventListener("click", function (e) {
          var b = e.target.closest("[data-topic]");
          if (!b) return;
          $$(".chip", tabs).forEach(function (c) { c.classList.remove("is-on"); });
          b.classList.add("is-on");
          state.topic = b.getAttribute("data-topic");
          state.limit = 9;
          renderFeed();
        });
      }
      var moreBtn = $("[data-feed-more]");
      if (moreBtn) moreBtn.addEventListener("click", function () { state.limit += 6; renderFeed(); });
      renderFeed();
    }

    var formatsHost = $("[data-formats]");
    if (formatsHost) {
      formatsHost.innerHTML = (SC.formats || []).map(function (f, i) {
        return '<a class="format" href="/news?format=' + encodeURIComponent(f.name) + '">' +
          '<span class="format__n">0' + (i + 1) + "</span>" +
          '<span class="format__name">' + esc(f.name) + "</span>" +
          '<span class="format__desc">' + esc(f.desc) + "</span></a>";
      }).join("");
    }

    var regionalHost = $("[data-regional]");
    if (regionalHost) {
      var regional = all.slice(1, 7);
      regionalHost.innerHTML =
        (regional.length
          ? regional.map(function (a) { return cardRow(a); }).join("")
          : "") +
        (regional.length < 3
          ? '<div class="fill-note fill-note--top"><b>Историй из регионов пока немного</b>' +
            "<p>Материалов ровно столько, сколько написали авторы — мы не придумываем новости. " +
            "Ваш город может стать следующим на карте.</p></div>" +
            '<div class="region-teaser">' +
            MAP.regions
              .filter(function (x) {
                return ["moskva", "sankt-peterburg", "sevastopol", "donetskaya-narodnaya-respublika",
                  "zaporozhskaya-oblast", "khersonskaya-oblast"].indexOf(x.slug) !== -1;
              })
              .map(function (x) {
                var n = countByRegion(x.slug);
                return '<a class="region-teaser__card" href="' + regionUrl(x.slug) + '">' +
                  '<span class="region-teaser__name">' + esc(x.short || x.name) + "</span>" +
                  '<span class="region-teaser__meta">' + (n ? n + " " + plural(n, ["материал", "материала", "материалов"]) : "авторов пока нет") +
                  "</span></a>";
              })
              .join("") +
            "</div>" +
            '<div class="row" style="margin-top:14px"><a class="btn btn--accent btn--sm" href="/join">' +
            "Стать автором</a>" +
            '<a class="btn btn--ghost btn--sm" href="/#map">Открыть карту</a></div>'
          : "");
    }

    // возможности
    var oppHost = $("[data-opportunities]");
    if (oppHost) {
      var opp = all.filter(function (a) { return a.topic === "Возможности"; }).slice(0, 3);
      var fallback = all.slice(0, 3);
      var oppList = opp.length ? opp : fallback;
      oppHost.innerHTML = oppList.length
        ? oppList.map(function (a) { return card(a); }).join("")
        : '<a class="fill-card" href="/school"><span class="kicker">Медиашкола</span>' +
          '<b>Учиться делать материалы</b><p>Практика, разборы и наставники: от первой заметки ' +
          'до собственного проекта.</p><span class="fill-card__go">Перейти →</span></a>' +
          '<a class="fill-card" href="/docs"><span class="kicker">Пресс-карта</span>' +
          '<b>Подать заявку на пресс-карту</b><p>Пять опубликованных материалов дают индивидуальному ' +
          'автору право подать заявку; решение принимает редакция.</p><span class="fill-card__go">Как это работает →</span></a>' +
          '<a class="fill-card" href="/#map"><span class="kicker">Редакции</span>' +
          '<b>Своя редакция в регионе</b><p>Заявление на имя основателя, набор штата и работа ' +
          'с авторами своего региона.</p><span class="fill-card__go">Открыть карту →</span></a>';
    }
  }

  /* 8. Лента материалов ==================================================== */

  function initNews() {
    var host = $("[data-news-list]");
    if (!host) return;

    var state = {
      q: param("q") || "",
      topic: param("topic") || "",
      format: param("format") || "",
      district: "",
      region: param("region") || "",
      sort: "new",
    };

    var topicHost = $("[data-filter-topic]");
    var formatHost = $("[data-filter-format]");
    var districtHost = $("[data-filter-district]");
    var regionSelect = $("[data-filter-region]");
    var searchInput = $("[data-filter-search]");
    var countHost = $("[data-result-count]");

    if (searchInput) searchInput.value = state.q;

    if (topicHost) {
      topicHost.innerHTML = '<button class="chip is-on" type="button" data-v="">Любая</button>' +
        (SC.topics || []).map(function (t) {
          return '<button class="chip" type="button" data-v="' + esc(t) + '">' + esc(t) + "</button>";
        }).join("");
    }
    if (formatHost) {
      formatHost.innerHTML = '<button class="chip is-on" type="button" data-v="">Любой</button>' +
        (SC.formats || []).map(function (f) {
          return '<button class="chip" type="button" data-v="' + esc(f.name) + '">' +
            esc(f.name) + "</button>";
        }).join("");
    }
    if (districtHost) {
      districtHost.innerHTML = '<button class="chip is-on" type="button" data-v="">Все округа</button>' +
        districts().map(function (d) {
          return '<button class="chip" type="button" data-v="' + esc(d) + '">' +
            esc(d.replace(" ФО", "")) + "</button>";
        }).join("");
    }
    if (regionSelect) {
      regionSelect.innerHTML = '<option value="">Все регионы</option>' + regionOptions(state.region);
    }

    function markActive(hostEl, value) {
      if (!hostEl) return;
      $$(".chip", hostEl).forEach(function (b) {
        b.classList.toggle("is-on", b.getAttribute("data-v") === value);
      });
    }
    markActive(topicHost, state.topic);
    markActive(formatHost, state.format);

    function render() {
      var list = sortedArticles().filter(function (a) {
        if (state.topic && a.topic !== state.topic) return false;
        if (state.format && a.format !== state.format) return false;
        if (state.region && a.region !== state.region) return false;
        if (state.district) {
          var r = regionBySlug(a.region);
          if (!r || r.district !== state.district) return false;
        }
        if (state.q) {
          var hay = (a.title + " " + a.excerpt + " " + a.topic + " " + a.format + " " +
            (regionName(a.region) || "")).toLowerCase();
          if (hay.indexOf(state.q.toLowerCase()) === -1) return false;
        }
        return true;
      });

      if (state.sort === "old") list = list.reverse();

      host.innerHTML = list.length
        ? list.map(function (a, i) {
            return card(a, "default", ' data-reveal data-delay="' + (i % 3) + '"');
          }).join("")
        : (state.topic || state.format || state.region || state.district || state.q
            ? '<div class="empty"><h3>Ничего не нашлось</h3>' +
              "<p>Попробуйте убрать фильтры или поискать по другому слову. " +
              "А если вы знаете историю, которой ещё нет на сайте, — опубликуйте её сами.</p>" +
              '<div class="empty__actions"><a class="btn btn--sm" href="/news">Сбросить фильтры</a>' +
              '<a class="btn btn--sm btn--ghost" href="/write">Написать материал</a></div></div>'
            : '<div class="empty"><h3>Публикаций пока нет</h3>' +
              "<p>Лента только открылась. Первый материал может быть ваш — из вашего города, " +
              "двора или вуза. Редакция поможет с текстом, а после публикации вы получите " +
              "пресс-карту автора.</p>" +
              '<div class="empty__actions"><a class="btn btn--sm" href="/join">Стать автором</a>' +
              '<a class="btn btn--sm btn--ghost" href="/assets/docs/pamyatka-avtoru.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Памятка автору</a></div></div>');

      var note = $("[data-news-note]");
      if (note) note.hidden = allArticles().length === 0;

      if (countHost) {
        countHost.textContent = "Найдено: " + list.length + " " +
          plural(list.length, ["материал", "материала", "материалов"]);
      }
      initAnimations();
    }

    function bind(hostEl, key) {
      if (!hostEl) return;
      hostEl.addEventListener("click", function (e) {
        var b = e.target.closest("[data-v]");
        if (!b) return;
        state[key] = b.getAttribute("data-v");
        markActive(hostEl, state[key]);
        render();
      });
    }
    bind(topicHost, "topic");
    bind(formatHost, "format");
    bind(districtHost, "district");

    if (regionSelect) {
      regionSelect.addEventListener("change", function () {
        state.region = regionSelect.value;
        render();
      });
    }
    if (searchInput) {
      var t;
      searchInput.addEventListener("input", function () {
        clearTimeout(t);
        t = setTimeout(function () { state.q = searchInput.value.trim(); render(); }, 140);
      });
    }
    $$("[data-sort]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.sort = b.getAttribute("data-sort");
        $$("[data-sort]").forEach(function (x) { x.classList.remove("is-on"); });
        b.classList.add("is-on");
        render();
      });
    });

    render();
  }

  /* 9. Страница материала ================================================== */

  /* Только прямой видеофайл или безопасная ссылка, без стороннего iframe. */
  function articleVideo(url) {
    var value = String(url || "");
    var local = /^\/api\/index\.php\?action=media&id=[A-Za-z0-9_.-]+$/.test(value);
    var http = /^https?:\/\/[^\s"'<>]+$/i.test(value);
    if (!local && !http) return "";
    if (local || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(value))
      return '<video controls preload="metadata" playsinline src="' + esc(value) + '"></video>';
    return '<a class="link-accent" target="_blank" rel="noopener noreferrer" href="' + esc(value) + '">Открыть видео на другом сайте ↗</a>';
  }

  function initArticle() {
    var host = $("[data-article]");
    if (!host) return;
    var id = param("id");
    var a = findArticle(id);
    var user = Store ? Store.currentUser() : null;

    /* свой неопубликованный материал: автор должен видеть, как он выглядит,
       и понимать, что на сайте его ещё нет */
    if (!a && id.indexOf("u:") === 0 && Store && user) {
      var own = Store.getPost(id.slice(2));
      if (own && own.authorId === user.id) {
        a = {
          id: id,
          title: own.title,
          excerpt: own.excerpt,
          body: own.body,
          coauthors: own.coauthors || [],
          topic: own.topic,
          format: own.format,
          region: own.region,
          image: own.image || "",
          imageAlt: own.imageAlt || "",
          gallery: own.gallery || [],
          video: own.video || "",
          audio: own.audio || "",
          date: own.date,
          read: own.read || 4,
          status: own.status,
          isUserPost: true,
          authorName: user.name,
          authorRole: user.role || "",
          authorRegion: user.region || "",
        };
      }
    }
    var isMine =
      a && a.isUserPost && user && id.indexOf("u:") === 0 &&
      Store.getPost(id.slice(2)) && Store.getPost(id.slice(2)).authorId === user.id &&
      (Store.getPost(id.slice(2)).status === "draft" || Store.getPost(id.slice(2)).status === "rejected");

    if (!a) {
      host.innerHTML =
        '<div class="wrap section"><div class="empty"><h3>Материал не найден</h3>' +
        "<p>Скорее всего, ссылка устарела. Посмотрите все материалы в ленте.</p>" +
        '<div class="empty__actions"><a class="btn" href="/news">К ленте материалов</a></div>' +
        "</div></div>";
      return;
    }

    var au = authorOf(a);
    var bodyHtml = (function (blocks) {
      var out = [];
      var list = [];
      function flush() {
        if (!list.length) return;
        out.push("<ul>" + list.map(function (li) { return "<li>" + inlineMd(li) + "</li>"; }).join("") + "</ul>");
        list = [];
      }
      (blocks || []).forEach(function (p) {
        if (p.indexOf("- ") === 0) {
          list.push(p.slice(2));
          return;
        }
        flush();
        if (p.indexOf("> ") === 0) out.push("<blockquote>" + inlineMd(p.slice(2)) + "</blockquote>");
        else if (p.indexOf("## ") === 0) out.push("<h2>" + inlineMd(p.slice(3)) + "</h2>");
        else out.push("<p>" + inlineMd(p) + "</p>");
      });
      flush();
      return out.join("");
    })(a.body);

    var relatedTitle = "Ещё из этого региона";
    var related = allArticles()
      .filter(function (x) { return x.id !== a.id && x.region === a.region; })
      .slice(0, 3);
    if (!related.length) {
      var myRegion = regionBySlug(a.region);
      relatedTitle = "Из того же федерального округа";
      related = allArticles()
        .filter(function (x) {
          var rr = regionBySlug(x.region);
          return x.id !== a.id && rr && myRegion && rr.district === myRegion.district;
        })
        .slice(0, 3);
    }
    var latest = allArticles().filter(function (x) { return x.id !== a.id; }).slice(0, 4);

    document.title = a.title + " — Смена контента";

    host.innerHTML =
      '<div class="progress"><i data-progress></i></div>' +
      '<article><div class="wrap article-head">' +
      '<div class="breadcrumbs">' +
      '<a href="/news">Материалы</a><span>/</span>' +
      '<a href="' + regionUrl(a.region) + '">' + esc(regionName(a.region)) + "</a>" +
      "<span>/</span><span>" + esc(a.format) + "</span></div>" +
      (!a.status || a.status === "published"
        ? ""
        : '<div class="article-state article-state--' + esc(a.status) + '">' +
          "<b>" + (a.status === "pending"
            ? "Материал ещё не выложен: он на проверке у редакции"
            : a.status === "rejected"
              ? "Материал ещё не выложен: нужны правки"
              : "Это черновик — его видите только вы") + "</b>" +
          "<span>На сайте материал появится после одобрения редакцией. " +
          "Черновик и правки доступны только автору.</span></div>") +
      '<span class="kicker">' + esc(a.topic) + " · " + esc(a.format) +
      (a.isUserPost ? ' · <span class="kicker-flag">автор проекта</span>' : "") +
      (a.number ? " · № " + String(a.number).padStart(4, "0") : "") + "</span>" +
      '<h1 class="article-title">' + esc(a.title) + "</h1>" +
      '<p class="article-lead">' + esc(a.excerpt) + "</p>" +
      '<div class="article-meta">' +
      '<div class="author"><span class="author__ava">' + esc(au.initials) + "</span>" +
      '<div><div class="author__name">' + esc(au.name) + "</div>" +
      '<div class="author__role">' + esc(au.role) + "</div></div></div>" +
      (a.coauthors && a.coauthors.length ? '<div class="article-coauthors">Соавторы: ' + esc(a.coauthors.join(', ')) + '</div>' : '') +
      '<div class="meta"><span>' + fmtDate(a.date) + "</span>" +
      '<span class="meta__dot"></span><span>' + (a.read || 4) + " мин чтения</span>" +
      '<span class="meta__dot"></span><a href="' + regionUrl(a.region) + '" style="color:inherit">' +
      esc(regionName(a.region)) + "</a></div>" +
      (isMine
        ? '<a class="btn btn--sm btn--ghost" href="/write?id=' + encodeURIComponent(id.slice(2)) +
          '">Редактировать</a>'
        : "") +
      "</div>" +
      (a.image
        ? '<img class="article-cover" src="' + esc(a.image) + '" alt="' + esc(a.imageAlt || a.title) + '">' +
          '<div class="article-cover-caption"><span>' + esc(a.imageAlt || "Иллюстрация к материалу") +
          "</span><span>" + esc(regionName(a.region)) + "</span></div>"
        : "") +
      "</div>" +
      '<div class="wrap"><div class="article-layout">' +
      '<div><div class="prose">' + bodyHtml + "</div>" +
      (a.audio
        ? '<div class="article-audio"><span class="kicker">Аудио</span>' +
          '<audio controls preload="metadata" src="' + esc(a.audio) + '"></audio></div>'
        : "") +
      (a.video
        ? '<div class="article-video"><span class="kicker">Видео</span>' +
          articleVideo(a.video) + '</div>'
        : "") +
      (a.gallery && a.gallery.length
        ? '<div class="article-gallery"><span class="kicker">Альбом · ' + a.gallery.length + ' ' +
          plural(a.gallery.length, ["кадр", "кадра", "кадров"]) + "</span>" +
          '<div class="article-gallery__grid">' +
          a.gallery
            .map(function (url, i) {
              return '<a class="article-gallery__item" href="' + esc(url) + '" target="_blank" rel="noopener">' +
                '<img src="' + esc(url) + '" alt="Фотография ' + (i + 1) + ' к материалу" loading="lazy"></a>';
            })
            .join("") + "</div></div>"
        : "") +
      '<div class="article-tags">' +
      '<a class="tag" href="/news?topic=' + encodeURIComponent(a.topic) + '">' + esc(a.topic) + "</a>" +
      '<a class="tag" href="/news?format=' + encodeURIComponent(a.format) + '">' + esc(a.format) + "</a>" +
      '<a class="tag" href="/news?region=' + encodeURIComponent(a.region) + '">' +
      esc(regionName(a.region)) + "</a></div>" +
      (a.isUserPost
        ? '<div class="author-box"><span class="author-box__ava">' + esc(au.initials) + "</span>" +
          '<div><div class="author-box__name">' + esc(au.name) + "</div>" +
          '<div class="author-box__role">' + esc(au.role) + " · автор проекта</div>" +
          '<p class="author-box__text">Материал опубликован участником «Смены контента».</p>' +
          "</div></div>"
        : "") +
      "</div>" +
      '<aside class="article-aside">' +
      '<div class="aside-box"><h3>Регион</h3>' +
      '<a class="btn btn--sm btn--ghost btn--block" href="' + regionUrl(a.region) + '">' +
      "Все материалы: " + esc(regionName(a.region)) + "</a></div>" +
      '<div class="aside-box"><h3>Поделиться</h3><div class="share">' +
      '<button type="button" data-copy>Скопировать ссылку</button>' +
      "</div></div>" +
      '<div class="aside-box"><h3>Свежие материалы</h3><ul>' +
      latest.map(function (x) {
        return '<li><a href="' + articleUrl(x.id) + '">' + esc(x.title) + "</a></li>";
      }).join("") +
      "</ul></div>" +
      '<div class="aside-box"><h3>Написать своё</h3>' +
      '<p style="font-size:.88rem;color:var(--ink-soft);margin-bottom:12px">Любой ' +
      "зарегистрированный автор может опубликовать материал на сайте.</p>" +
      '<a class="btn btn--sm btn--accent btn--block" href="/write">Опубликовать материал</a>' +
      "</div></aside></div></div></article>" +
      (related.length
        ? '<div class="wrap section"><div class="sec-head"><div class="sec-head__left">' +
          '<span class="kicker">' + esc(relatedTitle) + "</span>" +
          "<h2>Материалы рядом</h2></div>" +
          '<a class="sec-link" href="' + regionUrl(a.region) + '">Весь регион</a></div>' +
          '<div class="cards">' + related.map(function (x) { return card(x); }).join("") +
          "</div></div>"
        : "");

    var copyBtn = $("[data-copy]", host);
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var url = window.location.href;
        function done() {
          copyBtn.textContent = "Ссылка скопирована";
          setTimeout(function () { copyBtn.textContent = "Скопировать ссылку"; }, 1800);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(done, done);
        } else {
          done();
        }
      });
    }
    initReadingProgress();
  }

  /* 10. Страница региона =================================================== */

  function initRegion() {
    var host = $("[data-region]");
    if (!host) return;

    var slug = param("r");
    var r = regionBySlug(slug);

    if (!r) {
      host.innerHTML =
        '<div class="wrap section"><div class="empty"><h3>Регион не найден</h3>' +
        "<p>Проверьте ссылку или выберите регион на карте.</p>" +
        '<div class="empty__actions"><a class="btn" href="/#map">К карте регионов</a></div>' +
        "</div></div>";
      return;
    }

    var list = articlesByRegion(slug);
    var authorsHere = list.reduce(function (acc, a) {
      if (acc.indexOf(authorOf(a).name) === -1) acc.push(authorOf(a).name);
      return acc;
    }, []);
    document.title = r.name + " — Смена контента";

    var miniMap = '<svg viewBox="' + MAP.viewBox + '" role="img" aria-label="' +
      esc(r.name) + ' на карте России">' +
      MAP.regions.filter(function (x) { return x.d; }).map(function (x) {
        return '<path class="map-region' + (x.slug === slug ? " is-selected" : "") +
          '" d="' + x.d + '"></path>';
      }).join("") + "</svg>";

    var districtMates = MAP.regions.filter(function (x) {
      return x.district === r.district && x.slug !== slug;
    });

    host.innerHTML =
      '<div class="region-hero"><div class="wrap region-hero__grid">' +
      "<div>" +
      '<div class="breadcrumbs" style="color:rgba(247,245,239,.55)">' +
      '<a href="/">Главная</a><span>/</span>' +
      '<a href="/#map">Регионы</a><span>/</span><span>' + esc(r.district || "") + "</span></div>" +
      '<span class="kicker">' + esc(r.district || "Регион") + "</span>" +
      "<h1>" + esc(r.name) + "</h1>" +
      '<p class="region-hero__sub">' +
      (list.length
        ? "Материалы местных авторов: " + list.length + ". Здесь публикуются истории из региона."
        : "Публикаций из этого региона пока нет. Мы не придумываем новости — поэтому на этой " +
          "странице пока пусто, и это честно.") +
      "</p>" +
      '<div class="region-stats">' +
      "<div><b>" + list.length + "</b><span>" + plural(list.length, ["материал", "материала", "материалов"]) + "</span></div>" +
      "<div><b>" + authorsHere.length + "</b><span>" + plural(authorsHere.length, ["автор", "автора", "авторов"]) + "</span></div>" +
      "<div><b style=\"font-size:1rem;font-family:var(--font-mono);letter-spacing:0\">" +
      esc((r.district || "—").replace(" ФО", "")) + "</b><span>федеральный округ</span></div>" +
      "</div>" +
      '<div class="row" style="margin-top:20px">' +
      '<a class="btn btn--paper btn--sm" href="/write">Опубликовать материал</a>' +
      '<a class="btn btn--outline-paper btn--sm" href="/#map">Выбрать другой регион</a></div>' +
      "</div>" +
      '<div class="region-map-mini">' + miniMap + "</div>" +
      "</div></div>" +
      '<div class="wrap region-body"><div class="region-layout">' +
      "<div>" +
      '<div data-region-editorials></div>' +
      (list.length
        ? '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Лента региона</span>' +
          "<h2>" + (list.length === 1 ? "Один материал" : "Все материалы") + "</h2></div></div>" +
          '<div class="cards">' + list.map(function (a) { return card(a); }).join("") + "</div>"
        : '<div class="region-empty"><span class="kicker">Пусто — и это честно</span>' +
          "<h2>Публикаций из этого региона пока нет</h2>" +
          "<p>Вы можете стать первым автором оттуда. Зарегистрируйтесь — и опубликуйте " +
          "историю, которая происходит рядом с вами. Редактор поможет с темой и текстом.</p>" +
          '<div class="empty__actions">' +
          '<a class="btn btn--accent" href="/write">Опубликовать материал</a>' +
          '<a class="btn btn--ghost" href="/join">Создать аккаунт</a>' +
          "</div></div>") +
      (districtMates.length
        ? '<div class="sec-head" style="margin-top:40px"><div class="sec-head__left">' +
          '<span class="kicker">Рядом</span><h2>Другие регионы округа</h2></div></div>' +
          '<div class="region-chips">' + districtMates.map(function (x) {
            var n = countByRegion(x.slug);
            return '<a class="region-chip" href="' + regionUrl(x.slug) + '">' + esc(x.name) +
              "<span>" + (n ? n : "—") + "</span></a>";
          }).join("") + "</div>"
        : "") +
      "</div>" +
      '<aside class="article-aside">' +
      '<div class="aside-box"><h3>Пишете отсюда?</h3>' +
      '<p style="font-size:.9rem;color:var(--ink-soft);margin-bottom:12px">Мы ищем авторов, ' +
      "фотографов и видеографов в каждом регионе. Опыт публикаций не обязателен.</p>" +
      '<a class="btn btn--sm btn--block" href="/join">Зарегистрироваться</a></div>' +
      '<div class="aside-box"><h3>Документы</h3><ul>' +
      '<li><a href="/assets/docs/pamyatka-avtoru.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Памятка автору (PDF)</a></li>' +
      '<li><a href="/assets/docs/polozhenie-o-redakcii.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Кодекс редакции (PDF)</a></li>' +
      '<li><a href="/docs">Все документы</a></li>' +
      "</ul></div>" +
      '<div class="aside-box"><h3>На карте</h3>' +
      '<a class="btn btn--sm btn--ghost btn--block" href="/#map">Открыть всю карту</a></div>' +
      "</aside></div></div>";

    mountRegionEditorials(slug, r);
  }

  /* Редакции региона: список, заявление на вступление и создание своей.
     Заявка без решения семь дней уходит в центральную комиссию — это
     свойство сервера, здесь только показываем статусы. */
  function mountRegionEditorials(slug, region) {
    var host = $("[data-region-editorials]");
    if (!host) return;
    var user = Store ? Store.currentUser() : null;

    host.innerHTML =
      '<div class="sec-head" style="margin-top:0"><div class="sec-head__left">' +
      '<span class="kicker">Редакции</span><h2>Редакции региона</h2>' +
      '<p class="sec-head__text">Основатель редакции набирает штат сам: смотрит заявление, ' +
      "портфолио и материалы на сайте. Если решения нет семь дней, заявка уходит в центральную " +
      "комиссию — отказ или молчание без основания не допускаются.</p></div></div>" +
      '<div class="path-choice" data-path-choice>' +
      '<button class="path-choice__card" type="button" data-path-pick="individual">' +
      '<b>Писать индивидуально</b><span>Свой аккаунт, свои темы, проверка редакции. ' +
      "Пять опубликованных материалов дают право подать заявку на пресс-карту.</span></button>" +
      '<button class="path-choice__card" type="button" data-path-pick="editorial">' +
      '<b>Вступить в редакцию региона</b><span>Заявление основателю, работа в штате и общие ' +
      "проекты. Сотрудник редакции может подать заявку на пресс-карту по должности.</span></button></div>" +
      '<p class="form__note" data-path-note></p>' +
      '<div class="editorial-list" data-editorial-list><p class="media-empty">Загружаем редакции…</p></div>' +
      (user
        ? '<div class="editorial-actions">' +
          '<button class="btn btn--accent btn--sm" type="button" data-editorial-join>Подать заявление в редакцию</button>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-editorial-new>Создать свою редакцию</button>' +
          "</div>" +
          '<form class="editorial-form is-hidden" data-editorial-apply>' +
          '<div class="field"><label for="ed-target">Редакция</label>' +
          '<select id="ed-target" name="editorialId" data-editorial-target></select></div>' +
          '<div class="field"><label for="ed-birth">Дата рождения</label>' +
          '<input id="ed-birth" name="birthDate" type="text" placeholder="ДД.ММ.ГГГГ" maxlength="10"></div>' +
          '<div class="field"><label for="ed-why">Почему именно сюда</label>' +
          '<textarea id="ed-why" name="why" rows="4" maxlength="1200" ' +
          'placeholder="Что вы умеете, что хотите делать в редакции"></textarea></div>' +
          '<div class="field"><label for="ed-files">Личное портфолио (до трёх файлов)</label>' +
          '<input id="ed-files" type="file" accept="image/*,application/pdf" multiple data-editorial-files>' +
          '<p class="field__hint">Материалы с сайта приложатся автоматически.</p></div>' +
          '<div class="row"><button class="btn" type="submit">Отправить заявление</button>' +
          '<span class="form__note" data-editorial-note></span></div></form>' +
          '<form class="editorial-form is-hidden" data-editorial-create>' +
          '<div class="field"><label for="ed-name">Название редакции</label>' +
          '<input id="ed-name" name="name" type="text" maxlength="120" placeholder="Например, «Смена. Поволжье»"></div>' +
          '<div class="field"><label for="ed-about">Чем будет заниматься</label>' +
          '<textarea id="ed-about" name="about" rows="3" maxlength="600"></textarea></div>' +
          '<div class="row"><button class="btn" type="submit">Создать редакцию</button>' +
          '<span class="form__note" data-editorial-create-note></span></div></form>'
        : '<div class="editorial-actions"><a class="btn btn--accent btn--sm" href="/join?next=profile">' +
          "Войдите, чтобы вступить в редакцию</a></div>");

    var listEl = $("[data-editorial-list]", host);
    var applyForm = $("[data-editorial-apply]", host);
    var createForm = $("[data-editorial-create]", host);
    var targetSelect = $("[data-editorial-target]", host);

    function drawList(items) {
      if (!items.length) {
        listEl.innerHTML =
          '<div class="fill-note fill-note--flat"><b>В этом регионе редакции пока нет</b>' +
          "<p>Вы можете создать её первым: заявление на имя основателя, набор штата и работа " +
          "с авторами региона.</p></div>";
        if (targetSelect) targetSelect.innerHTML = '<option value="">Редакций нет</option>';
        return;
      }
      listEl.innerHTML = items
        .map(function (e) {
          return '<div class="editorial-card"><div class="editorial-card__top"><b>' + esc(e.name) +
            "</b><span>" + (e.members || 0) + " в штате</span></div>" +
            (e.about ? "<p>" + esc(e.about) + "</p>" : "") +
            '<div class="editorial-card__meta">Основатель: ' + esc(e.founderName) +
            " · " + esc(fmtDate(e.createdAt)) + "</div></div>";
        })
        .join("");
      if (targetSelect) {
        targetSelect.innerHTML = items
          .map(function (e) {
            return '<option value="' + esc(e.id) + '">' + esc(e.name) + "</option>";
          })
          .join("");
      }
    }

    var chosen = "";
    try { chosen = window.localStorage.getItem("smena_path_v1") || ""; } catch (e) {}
    var pathNote = $("[data-path-note]", host);
    function paintPath() {
      $$("[data-path-pick]", host).forEach(function (b) {
        b.classList.toggle("is-active", b.getAttribute("data-path-pick") === chosen);
      });
      if (pathNote) {
        pathNote.textContent = chosen === "individual"
          ? "Выбран путь индивидуального автора: публикуете сами, редакция проверяет материал."
          : chosen === "editorial"
            ? "Выбран путь через редакцию региона: подайте заявление ниже."
            : "Выбор можно поменять в любой момент.";
      }
    }
    $$("[data-path-pick]", host).forEach(function (b) {
      b.addEventListener("click", function () {
        chosen = b.getAttribute("data-path-pick");
        try { window.localStorage.setItem("smena_path_v1", chosen); } catch (e) {}
        paintPath();
        if (chosen === "editorial" && applyForm && loaded.length) {
          applyForm.classList.remove("is-hidden");
          createForm.classList.add("is-hidden");
          applyForm.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    });
    paintPath();

    var loaded = [];
    Store.editorialList(slug).then(function (items) {
      loaded = items;
      drawList(items);
    });

    if (!user) return;

    var joinBtn = $("[data-editorial-join]", host);
    var newBtn = $("[data-editorial-new]", host);
    if (joinBtn && applyForm) {
      joinBtn.addEventListener("click", function () {
        if (!loaded.length) {
          window.alert("В этом регионе пока нет редакций. Создайте свою.");
          return;
        }
        applyForm.classList.toggle("is-hidden");
        createForm.classList.add("is-hidden");
      });
    }
    if (newBtn && createForm) {
      newBtn.addEventListener("click", function () {
        createForm.classList.toggle("is-hidden");
        applyForm.classList.add("is-hidden");
      });
    }

    if (applyForm) {
      applyForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var noteEl = $("[data-editorial-note]", host);
        var birthDate = applyForm.querySelector('[name="birthDate"]').value.trim();
        var why = applyForm.querySelector('[name="why"]').value.trim();
        var fileInput = $("[data-editorial-files]", applyForm);
        var files = Array.prototype.slice.call((fileInput && fileInput.files) || []).slice(0, 3);

        if (!/^\d{2}\.\d{2}\.\d{4}$/.test(birthDate)) {
          noteEl.textContent = "Дата рождения в формате ДД.ММ.ГГГГ.";
          return;
        }
        if (why.length < 30) {
          noteEl.textContent = "Расскажите подробнее: минимум 30 символов.";
          return;
        }
        noteEl.textContent = "Готовим заявление…";
        var sitePosts = Store.listPosts({ authorId: user.id, status: "published" }).map(function (p) {
          return p.title;
        });
        files.reduce(function (chain, file) {
          return chain.then(function (acc) {
            return fileToDataUrl(file).then(function (url) { acc.push(url); return acc; });
          });
        }, Promise.resolve([])).then(function (dataUrls) {
          return Store.editorialApply({
            editorialId: targetSelect.value,
            birthDate: birthDate,
            why: why,
            portfolio: dataUrls,
            sitePosts: sitePosts,
          });
        }).then(function () {
          noteEl.textContent = "Заявление отправлено. Основатель редакции увидит его в кабинете.";
          applyForm.reset();
        }, function (err) {
          noteEl.textContent = (err && err.message) || "Не удалось отправить заявление.";
        });
      });
    }

    if (createForm) {
      createForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var noteEl = $("[data-editorial-create-note]", host);
        var name = createForm.querySelector('[name="name"]').value.trim();
        var about = createForm.querySelector('[name="about"]').value.trim();
        if (name.length < 3) { noteEl.textContent = "Название — хотя бы три символа."; return; }
        if (about.length < 20) { noteEl.textContent = "Опишите редакцию: минимум 20 символов."; return; }
        noteEl.textContent = "Создаём…";
        Store.editorialCreate({ region: slug, name: name, about: about }).then(function (created) {
          noteEl.textContent = "Редакция создана. Вы её основатель.";
          loaded.unshift(created);
          drawList(loaded);
          createForm.reset();
        }, function (err) {
          noteEl.textContent = (err && err.message) || "Редакция не создалась.";
        });
      });
    }
  }

  /* 11. Регистрация и вход ================================================= */

  function initAuth() {
    var box = $("[data-auth]");
    if (!box) return;
    var user = Store ? Store.currentUser() : null;
    var nextParam = param("next");
    var next = nextParam === "write" ? "/write" : nextParam === "admin" ? "/admin" : "/profile";
    var resetMarker = window.location.hash.indexOf("#reset=") === 0;
    var resetMatch = /^#reset=([a-f0-9]{64})$/i.exec(window.location.hash);
    var resetToken = resetMatch ? resetMatch[1].toLowerCase() : "";
    if (resetMarker) {
      /* Токен живёт только во фрагменте URL и сразу удаляется из адресной строки. */
      try { window.history.replaceState(null, "", window.location.pathname + window.location.search + "#login"); } catch (e) {}
    }
    if (user && !resetMarker) {
      window.location.replace(next);
      return;
    }

    /* аккаунт, который сохранился только в этом браузере, надо перенести на сервер */
    if (Store && Store.localOnlyAccounts) {
      var local = Store.localOnlyAccounts();
      if (local.length) {
        var box2 = document.createElement("div");
        box2.className = "auth-notice";
        box2.innerHTML = "<b>Аккаунт сохранён только в этом браузере.</b> Войдите с той же почтой " +
          "и паролем на вкладке «Вход» — мы перенесём его на сервер, и он заработает на любом " +
          "устройстве (" + esc(local[0].email) + ").";
        var form2 = $("[data-register-form]", box);
        if (form2 && form2.parentNode) form2.parentNode.insertBefore(box2, form2);
      }
    }

    var regionSelect = $("[data-auth-region]", box);
    if (regionSelect) {
      regionSelect.innerHTML = '<option value="">Выберите регион</option>' +
        regionOptions(SC.brand.launchRegion || "");
    }
    var roleSelect = $("[data-auth-role]", box);
    if (roleSelect) {
      roleSelect.innerHTML = Store.ROLES.map(function (r) {
        return "<option>" + esc(r) + "</option>";
      }).join("");
    }

    function switchTab(name) {
      $$("[data-auth-tab]").forEach(function (b) {
        b.classList.toggle("is-on", b.getAttribute("data-auth-tab") === name);
      });
      $$("[data-auth-panel]").forEach(function (p) {
        p.classList.toggle("is-hidden", p.getAttribute("data-auth-panel") !== name);
      });
    }
    $$("[data-auth-tab]").forEach(function (b) {
      b.addEventListener("click", function () { switchTab(b.getAttribute("data-auth-tab")); });
    });
    if (window.location.hash === "#login") switchTab("login");

    /* Восстановление: одноразовая ссылка, сохранённый код или заявка редакции. */
    var recoveryOpen = $("[data-recovery-open]", box);
    var recoveryPanel = $("[data-recovery-panel]", box);
    var linkRequestForm = $("[data-recovery-link-request]", box);
    var linkResetForm = $("[data-recovery-link-reset]", box);
    var resetForm = $("[data-recovery-reset]", box);
    var requestForm = $("[data-recovery-request]", box);
    if (recoveryOpen && recoveryPanel) {
      recoveryOpen.addEventListener("click", function () {
        recoveryPanel.classList.toggle("is-hidden");
        recoveryOpen.textContent = recoveryPanel.classList.contains("is-hidden")
          ? "Забыли пароль?"
          : "Скрыть восстановление";
      });
    }
    if (resetMarker) {
      if (recoveryPanel) recoveryPanel.classList.remove("is-hidden");
      if (recoveryOpen) recoveryOpen.textContent = "Скрыть восстановление";
      if (linkRequestForm) linkRequestForm.classList.add("is-hidden");
      if (resetForm) resetForm.classList.add("is-hidden");
      if (requestForm) requestForm.classList.add("is-hidden");
      if (linkResetForm) linkResetForm.classList.remove("is-hidden");
      if (!resetToken) {
        var badLinkError = $("[data-recovery-link-reset-error]", box);
        if (badLinkError) {
          badLinkError.textContent = "Ссылка повреждена. Запросите новую.";
          badLinkError.classList.remove("is-hidden");
        }
        var badLinkButton = linkResetForm && $("button[type=submit]", linkResetForm);
        if (badLinkButton) badLinkButton.disabled = true;
      }
    }
    if (linkRequestForm) {
      linkRequestForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var d = new FormData(linkRequestForm);
        var err = $("[data-recovery-link-request-error]", box);
        var note = $("[data-recovery-link-request-note]", box);
        var btn = $("button[type=submit]", linkRequestForm);
        if (btn) btn.disabled = true;
        Store.recoveryLinkRequest(String(d.get("email") || "").trim()).then(function (res) {
          if (btn) btn.disabled = false;
          if (!res.ok) {
            if (err) {
              err.textContent = res.error || "Не удалось запросить ссылку.";
              err.classList.remove("is-hidden");
            }
            return;
          }
          if (err) err.classList.add("is-hidden");
          if (note) note.textContent = (res.message || "Если адрес зарегистрирован, ссылка отправлена.") +
            " Проверьте входящие и папку «Спам»; повторный запрос доступен через минуту.";
          linkRequestForm.reset();
        });
      });
    }

    if (linkResetForm) {
      linkResetForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var d = new FormData(linkResetForm);
        var pass = String(d.get("pass") || "");
        var err = $("[data-recovery-link-reset-error]", box);
        var btn = $("button[type=submit]", linkResetForm);
        if (!resetToken) {
          if (err) { err.textContent = "Ссылка повреждена или уже использована."; err.classList.remove("is-hidden"); }
          return;
        }
        if (pass.length < 8) {
          if (err) { err.textContent = "Новый пароль — не короче восьми символов."; err.classList.remove("is-hidden"); }
          return;
        }
        if (btn) btn.disabled = true;
        Store.recoveryLinkReset(resetToken, pass).then(function (res) {
          if (btn) btn.disabled = false;
          if (res.ok) {
            window.location.href = "/profile?restored=1";
            return;
          }
          if (err) {
            err.textContent = res.error || "Ссылка недействительна или истекла.";
            err.classList.remove("is-hidden");
          }
        });
      });
    }

    if (resetForm) {
      resetForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var d = new FormData(resetForm);
        var err = $("[data-recovery-error]", box);
        var btn = $("button[type=submit]", resetForm);
        if (btn) btn.disabled = true;
        Store.recoveryReset(
          String(d.get("email") || "").trim(),
          String(d.get("code") || "").trim(),
          String(d.get("pass") || "")
        ).then(function (res) {
          if (btn) btn.disabled = false;
          if (res.ok) {
            window.location.href = "/profile?restored=1";
            return;
          }
          if (err) {
            err.textContent = res.error || "Не получилось.";
            err.classList.remove("is-hidden");
          }
        });
      });
    }

    if (requestForm) {
      requestForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var d = new FormData(requestForm);
        var err = $("[data-recovery-request-error]", box);
        var note = $("[data-recovery-request-note]", box);
        var btn = $("button[type=submit]", requestForm);
        if (btn) btn.disabled = true;
        Store.recoveryRequest(
          String(d.get("email") || "").trim(),
          String(d.get("note") || "").trim()
        ).then(function (res) {
          if (btn) btn.disabled = false;
          if (!res.ok) {
            if (err) {
              err.textContent = res.error || "Заявка не отправилась.";
              err.classList.remove("is-hidden");
            }
            return;
          }
          if (err) err.classList.add("is-hidden");
          if (note) {
            note.textContent = res.message ||
              "Если аккаунт существует, инструкции придут на его почту, если почта проекта доступна. " +
              "Если адрес не зарегистрирован, это сообщение можно проигнорировать.";
          }
          requestForm.reset();
        });
      });
    }

    var regForm = $("[data-register-form]", box);
    if (regForm) {
      regForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var data = new FormData(regForm);
        var errBox = $("[data-register-error]", box);
        if (!data.get("agree")) {
          if (errBox) {
            errBox.textContent = "Отметьте согласие с правилами — без этого аккаунт создать нельзя.";
            errBox.classList.remove("is-hidden");
          }
          return;
        }
        var out = $("[data-register-error]", box);
        var submitBtn = $("button[type=submit]", regForm);
        if (submitBtn) submitBtn.disabled = true;
        Store.signUp({
          name: data.get("name"),
          email: data.get("email"),
          pass: data.get("pass"),
          region: data.get("region"),
          role: data.get("role"),
        }).then(function (res) {
          if (submitBtn) submitBtn.disabled = false;
          if (!res.ok) {
            out.textContent = res.error;
            out.classList.remove("is-hidden");
            return;
          }
          /* код восстановления показывается один раз: сохраните его,
             иначе доступ возвращается только через заявку в редакцию */
          if (res.recoveryCode) {
            try {
              window.sessionStorage.setItem("smena_recovery_once", res.recoveryCode);
            } catch (e) {}
          }
          /* показываем код восстановления сразу: иначе человек его не увидит */
          /* без кода из письма аккаунт не включится, поэтому сразу ведём
             туда, где этот код вводят, и не обещаем «всё готово» */
          window.location.href = res.pending
            ? "/profile?confirm=1"
            : (res.recoveryCode || next === "/profile" ? "/profile?new=1" : next);
        }, function (err) {
          if (submitBtn) submitBtn.disabled = false;
          out.textContent = (err && err.message) || "Не получилось создать аккаунт. Попробуйте ещё раз.";
          out.classList.remove("is-hidden");
        });
      });
    }

    /* Форма второго шага: почта уже известна, нужен код из письма. */
    function showTwoFactor(email) {
      var old = $("[data-twofa-step]", box);
      if (old) old.remove();
      var step = document.createElement("div");
      step.className = "auth-notice";
      step.setAttribute("data-twofa-step", "");
      step.innerHTML = "<b>Код отправлен на " + esc(email) + ".</b> Введите шесть цифр из письма — " +
        "это второй шаг входа.<div class=\"row\" style=\"gap:8px;margin-top:10px;flex-wrap:wrap\">" +
        '<input class="confirm-input" type="text" inputmode="numeric" maxlength="6" data-twofa-code placeholder="000000" aria-label="Код из письма">' +
        '<button class="btn btn--sm" type="button" data-twofa-go>Войти</button>' +
        '<button class="btn btn--sm btn--ghost" type="button" data-twofa-back>Назад</button></div>' +
        '<p class="form__note" data-twofa-note></p>';
      var form = $("[data-login-form]", box);
      if (form && form.parentNode) form.parentNode.insertBefore(step, form.nextSibling);
      var note = $("[data-twofa-note]", step);
      $("[data-twofa-go]", step).addEventListener("click", function () {
        var code = ($("[data-twofa-code]", step).value || "").replace(/\D/g, "");
        if (code.length !== 6) { note.textContent = "Код — шесть цифр."; return; }
        $("[data-twofa-go]", step).disabled = true;
        Store.loginTwoFactor(email, code).then(function (res) {
          if (res.ok) { window.location.href = next; return; }
          $("[data-twofa-go]", step).disabled = false;
          note.textContent = res.error || "Код не подошёл.";
        });
      });
      $("[data-twofa-back]", step).addEventListener("click", function () { step.remove(); });
    }

    var loginForm = $("[data-login-form]", box);
    if (loginForm) {
      loginForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var data = new FormData(loginForm);
        var out = $("[data-login-error]", box);
        var loginBtn = $("button[type=submit]", loginForm);
        if (loginBtn) loginBtn.disabled = true;
        Store.signIn(data.get("email"), data.get("pass")).then(function (res) {
          if (loginBtn) loginBtn.disabled = false;
          /* двухфакторная проверка: просим код из письма */
          if (res && res.needCode) {
            out.classList.add("is-hidden");
            showTwoFactor(res.email || String(data.get("email") || ""));
            return;
          }
          if (!res.ok) {
            out.textContent = res.error;
            out.classList.remove("is-hidden");
            return;
          }
          window.location.href = next;
        }, function (err) {
          if (loginBtn) loginBtn.disabled = false;
          out.textContent = (err && err.message) || "Не удалось войти. Попробуйте ещё раз.";
          out.classList.remove("is-hidden");
        });
      });
    }
  }

  /* Сообщения от редакции: письма, которые администрация отправила из карточки. */
  function mountInbox() {
    var host = $("[data-inbox]");
    if (!host || !Store.messagesMine) return;

    Store.messagesMine().then(function (list) {
      if (!list.length) {
        host.innerHTML = "";
        return;
      }
      var unread = list.filter(function (m) { return !m.read; }).length;
      host.innerHTML =
        '<div class="panel" style="padding:22px">' +
        '<span class="kicker">Связь</span>' +
        '<h3 style="margin:6px 0 10px">Сообщения от редакции' +
        (unread ? " · " + unread + " новых" : "") + "</h3>" +
        '<div class="pcard__list">' + list.slice(0, 5).map(function (m) {
          return '<div class="pcard__line"><span>' + esc(m.text) + "</span><small>" +
            esc(m.from || "редакция") + " · " + esc(fmtDate(m.createdAt)) + "</small></div>";
        }).join("") + "</div>" +
        '<p class="form__note">Ответить можно на письмо или через <a class="link-accent" href="/support">поддержку</a>.</p></div>';
    }, function () {});
  }

  /* Подтверждение почты обязательно для заявок и авторских действий.
     Код отправляется при регистрации, а здесь его можно ввести или запросить повторно. */
  function mountEmailCard(user) {
    var host = $("[data-email-card]");
    if (!host || !user) return;

    var fromRegistration = !!param("confirm");

    function draw(verified) {
      if (verified && !fromRegistration) {
        host.innerHTML = "";
        return;
      }
      if (verified) {
        host.innerHTML =
          '<div class="panel" style="padding:22px">' +
          '<span class="kicker">Почта</span>' +
          '<h3 style="margin:6px 0 8px">Адрес подтверждён</h3>' +
          '<p style="font-size:.94rem;color:var(--ink-soft);margin:0 0 12px">' +
          esc(user.email) + " — теперь доступны заявки и действия аккаунта.</p>" +
          (fromRegistration ? '<a class="btn btn--ghost btn--sm" href="/school/">Продолжить в медиашколу</a>' : "") +
          "</div>";
        return;
      }
      host.innerHTML =
        '<div class="panel" style="padding:22px">' +
        '<span class="kicker">Почта</span>' +
        '<h3 style="margin:6px 0 8px">Подтвердите адрес</h3>' +
        '<p style="font-size:.94rem;color:var(--ink-soft);margin:0 0 12px">' +
        "Код подтверждения отправлен на " + esc(user.email) + ". Введите шесть цифр ниже. " +
        "Если письмо не пришло или срок кода истёк, запросите новый. До подтверждения почты " +
        "нельзя отправить заявку или выполнить авторские действия.</p>" +
        '<div class="row" style="gap:10px;flex-wrap:wrap">' +
        '<button class="btn btn--ghost btn--sm" type="button" data-confirm-send>' +
        (fromRegistration ? "Отправить код повторно" : "Прислать код") + "</button>" +
        '<input class="confirm-input" type="text" inputmode="numeric" maxlength="6" ' +
        'autocomplete="one-time-code" placeholder="000000" aria-label="Код из письма" data-confirm-code>' +
        '<button class="btn btn--accent btn--sm" type="button" data-confirm-check>Подтвердить почту</button>' +
        "</div>" +
        '<p class="form__note" data-confirm-status>' +
        (fromRegistration ? "Аккаунт создан. Введите код из письма, чтобы включить его." : "") +
        "</p></div>";

      var sendBtn = $("[data-confirm-send]", host);
      var checkBtn = $("[data-confirm-check]", host);
      var codeInput = $("[data-confirm-code]", host);
      var status = $("[data-confirm-status]", host);

      if (sendBtn) {
        sendBtn.addEventListener("click", function () {
          sendBtn.disabled = true;
          status.textContent = "Отправляем письмо…";
          Store.confirmSend().then(function () {
            sendBtn.disabled = false;
            status.textContent = "Письмо ушло. Проверьте входящие и папку «Спам».";
            if (codeInput) codeInput.focus();
          }, function (err) {
            sendBtn.disabled = false;
            status.textContent = (err && err.message) || "Письмо не ушло.";
          });
        });
      }

      if (checkBtn) {
        checkBtn.addEventListener("click", function () {
          var code = (codeInput && codeInput.value || "").replace(/\D/g, "");
          if (code.length !== 6) {
            status.textContent = "Код — шесть цифр из письма.";
            return;
          }
          checkBtn.disabled = true;
          Store.confirmCheck(code).then(function () {
            checkBtn.disabled = false;
            var fresh = Store.currentUser();
            if (fresh) user = fresh;
            var role = $(".profile-id__role");
            if (role && !$(".profile-id__email")) role.insertAdjacentHTML("afterend", '<p class="profile-id__email">✓ Почта подтверждена · ' + esc(user.email) + '</p>');
            draw(true);
          }, function (err) {
            checkBtn.disabled = false;
            status.textContent = (err && err.message) || "Код не подошёл.";
          });
        });
      }
    }

    draw(!!user.emailVerified);

    /* После регистрации фокусируем человека на карточке с полем для кода. */
    if (!user.emailVerified && fromRegistration && host.scrollIntoView) {
      try { host.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
    }
  }

  /* Код восстановления: показываем один раз, потом только по кнопке. */
  function mountRecoveryCard() {
    var host = $("[data-recovery-card]");
    if (!host) return;

    var once = "";
    try {
      once = window.sessionStorage.getItem("smena_recovery_once") || "";
      window.sessionStorage.removeItem("smena_recovery_once");
    } catch (e) {}

    host.innerHTML =
      '<div class="panel" style="padding:22px">' +
      '<span class="kicker">Доступ</span>' +
      '<h3 style="margin:6px 0 8px">Код восстановления</h3>' +
      '<p style="font-size:.94rem;color:var(--ink-soft);margin:0 0 14px">' +
      "Пока почта проекта не подключена, доступ возвращается по коду. Он выдаётся один раз " +
      "и действует, пока не сменён. Храните его отдельно от пароля.</p>" +
      (once
        ? '<div class="recovery__code"><span>Ваш код</span><b data-recovery-value>' + esc(once) +
          "</b><p>Сохраните его сейчас: второй раз он не покажется.</p></div>"
        : '<div class="recovery__code is-hidden" data-recovery-box><span>Ваш новый код</span>' +
          "<b data-recovery-value></b><p>Запишите его. Прежний код больше не действует.</p></div>") +
      '<button class="btn btn--ghost btn--sm" type="button" data-recovery-new>' +
      (once ? "Выдать новый код" : "Показать новый код") + "</button>" +
      '<p class="form__note" data-recovery-status></p></div>';

    var btn = $("[data-recovery-new]", host);
    var box = $("[data-recovery-box]", host);
    var value = $("[data-recovery-value]", host);
    var status = $("[data-recovery-status]", host);

    if (btn) {
      btn.addEventListener("click", function () {
        btn.disabled = true;
        Store.recoveryCode().then(function (code) {
          btn.disabled = false;
          if (box) box.classList.remove("is-hidden");
          if (value) value.textContent = code;
          if (status) status.textContent = "Код обновлён. Старый больше не действует.";
        }, function (err) {
          btn.disabled = false;
          if (status) status.textContent = (err && err.message) || "Код не выдался.";
        });
      });
    }
  }

  /* Моя редакция: статусы моих заявлений и решения основателя. */
  function mountMyEditorial(user) {
    var host = $("[data-my-editorial]");
    if (!host || !user) return;

    var STATUS_ED = {
      pending: "на рассмотрении",
      approved: "приняли",
      rejected: "отказ",
    };

    function draw(data) {
      var html = '<div class="sec-head" style="margin:10px 0 8px"><div class="sec-head__left">' +
        '<span class="kicker">Редакции</span><h2 style="font-size:1.35rem">Моя редакция</h2></div></div>' +
        '<div data-ed-confirm style="display:none"></div><p class="form__note" data-ed-note></p>';

      if (data.applications.length) {
        html += '<div class="editorial-list">' + data.applications.map(function (a) {
          var esc2 = esc;
          return '<div class="editorial-card"><div class="editorial-card__top"><b>Заявка ' +
            esc2(fmtDate(a.createdAt)) + "</b><span>" + esc2(STATUS_ED[a.status] || a.status) +
            "</span></div>" +
            (a.note ? "<p>Основание: " + esc2(a.note) + "</p>" : "") +
            (a.escalated && a.status === "pending"
              ? "<p>Семь дней без решения — заявка передана в центральную комиссию.</p>"
              : "") +
            "</div>";
        }).join("") + "</div>";
      } else if (!data.editorial) {
        html += '<div class="fill-note fill-note--flat"><b>Вы пока вне редакции</b><p>' +
          "Можно писать индивидуально или вступить в редакцию своего региона — выбор за вами.</p>" +
          '<p><a class="link-accent" href="/region?r=' + esc(Store.currentUser().region || "moskva") +
          '">Выбрать редакцию региона →</a></p></div>';
      }

      if (data.editorial) {
        html += '<div class="editorial-card"><div class="editorial-card__top"><b>' +
          esc(data.editorial.name) + "</b><span>вы основатель</span></div>" +
          "<p>" + esc(data.editorial.about || "") + "</p>" +
          '<div class="editorial-card__meta">' + (data.editorial.members || 0) +
          " в штате</div></div>";

        if (data.incoming.length) {
          html += '<div class="editorial-queue">' + data.incoming.map(function (a) {
            var body = '<div class="editorial-card"><div class="editorial-card__top"><b>' +
              esc(a.name) + "</b><span>" + esc(STATUS_ED[a.status] || a.status) + "</span></div>" +
              '<div class="editorial-card__meta">' + esc(a.birthDate) + " · " + esc(a.email) + "</div>" +
              "<p>" + esc(a.why) + "</p>" +
              (a.sitePosts && a.sitePosts.length
                ? '<div class="editorial-card__meta">На сайте: ' +
                  a.sitePosts.map(function (t) { return esc(t); }).join(" · ") + "</div>"
                : "") +
              (a.portfolio && a.portfolio.length
                ? '<div class="editorial-card__meta">Портфолио: ' + a.portfolio.length + " файл(а)</div>"
                : "");
            if (a.status === "pending") {
              body += '<div class="row" style="margin-top:10px">' +
                '<button class="btn btn--accent btn--sm" type="button" data-ed-ok="' + esc(a.id) + '">Принять</button>' +
                '<button class="btn btn--ghost btn--sm" type="button" data-ed-no="' + esc(a.id) + '">Отказать</button>' +
                "</div>";
            }
            if (a.escalated && a.status === "pending") {
              body += '<p class="form__note">Семь дней прошло — решает центральная комиссия.</p>';
            }
            return body + "</div>";
          }).join("") + "</div>";
        } else {
          html += '<p class="form__note">Заявлений в редакцию пока нет. Ссылку на страницу ' +
            "региона можно отправлять авторам.</p>";
        }
      }

      host.innerHTML = html;

      function review(id, decision, note) {
        var slot = $('[data-ed-confirm]', host);
        var noteEl = $('[data-ed-note]', host);
        var buttons = $$('[data-ed-ok], [data-ed-no]', host);
        buttons.forEach(function (b) { b.disabled = true; });
        if (noteEl) noteEl.textContent = 'Отправляем решение…';
        Store.editorialReview(id, decision, note).then(function () {
          return Store.editorialMine();
        }).then(draw, function (err) {
          buttons.forEach(function (b) { b.disabled = false; });
          if (err && err.needConfirm) {
            askConfirm(slot, noteEl, function () { review(id, decision, note); });
            return;
          }
          if (noteEl) noteEl.textContent = (err && err.message) || 'Решение не сохранилось.';
        });
      }
      $$("[data-ed-ok]", host).forEach(function (btn) {
        btn.addEventListener("click", function () { review(btn.getAttribute("data-ed-ok"), "approved", ""); });
      });
      $$("[data-ed-no]", host).forEach(function (btn) {
        btn.addEventListener("click", function () {
          var note = window.prompt("Основание отказа (его увидит автор):", "");
          if (note === null) return;
          if (note.trim().length < 5) {
            var noteEl = $('[data-ed-note]', host);
            if (noteEl) noteEl.textContent = "Отказ без основания недопустим: напишите хотя бы 5 символов.";
            return;
          }
          review(btn.getAttribute("data-ed-no"), "rejected", note.trim());
        });
      });
    }

    Store.editorialMine().then(draw, function (err) {
      host.innerHTML = '<p class="form__note">' + esc((err && err.message) || "Не удалось загрузить данные редакции.") + '</p>';
    });
  }

  /* Разделы кабинета: одна панель на экране, адрес и выбор запоминаются.
     Все блоки остаются в разметке —данные и обработчики не теряются. */
  function buildCabinetTabs(host, tabs) {
    var nav = $("[data-cab-nav]", host);
    if (!nav) return;

    function show(id, scroll) {
      var known = tabs.some(function (t) { return t[0] === id; });
      if (!known) id = tabs[0][0];
      $$("[data-cab-panel]", host).forEach(function (p) {
        p.hidden = p.getAttribute("data-cab-panel") !== id;
      });
      $$("[data-cab-tab]", nav).forEach(function (b) {
        var on = b.getAttribute("data-cab-tab") === id;
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      try { window.localStorage.setItem("smena_cab_tab", id); } catch (e) {}
      try { history.replaceState(null, "", "#" + id); } catch (e) {}
      if (scroll) {
        var top = host.getBoundingClientRect().top + window.pageYOffset - 90;
        try { window.scrollTo({ top: Math.max(0, top), behavior: "smooth" }); }
        catch (e) { window.scrollTo(0, Math.max(0, top)); }
      }
    }

    nav.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-cab-tab]");
      if (btn) show(btn.getAttribute("data-cab-tab"), true);
    });
    host.addEventListener("click", function (e) {
      var go = e.target.closest("[data-cab-go]");
      if (go) show(go.getAttribute("data-cab-go"), true);
    });

    var initial = String(window.location.hash || "").replace(/^#/, "");
    if (!initial || !tabs.some(function (t) { return t[0] === initial; })) {
      try { initial = window.localStorage.getItem("smena_cab_tab") || ""; } catch (e) { initial = ""; }
    }
    show(initial, false);
    host.setAttribute("data-cabinet-ready", "1");
  }

  /* Фильтр материалов по статусу: работает без сервера, ничего не перезагружает. */
  function bindPostFilters(host) {
    var bar = $("[data-post-filters]", host);
    var list = $("[data-post-list]", host);
    if (!bar || !list) return;
    bar.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-post-filter]");
      if (!btn) return;
      var value = btn.getAttribute("data-post-filter");
      $$("[data-post-filter]", bar).forEach(function (b) { b.classList.toggle("is-on", b === btn); });
      var shown = 0;
      $$("[data-post-status]", list).forEach(function (row) {
        var ok = !value || row.getAttribute("data-post-status") === value;
        row.hidden = !ok;
        if (ok) shown += 1;
      });
      var empty = $("[data-filter-empty]", list);
      if (!empty) {
        empty = document.createElement("p");
        empty.className = "form__note";
        empty.setAttribute("data-filter-empty", "");
        list.appendChild(empty);
      }
      empty.textContent = shown ? "" : "В этом статусе материалов нет.";
    });
  }

  /* 12. Личный кабинет ===================================================== */

  /* Два документа для подписи. Оба идут одним путём: скачал форму → подписал
     от руки → загрузил скан → комиссия проверила. Обработка нужна для работы
     с данными; распространение отдельно разрешает публикацию отмеченных данных
     на сайте и, если выбран этот объём, на площадках проекта. */
  var CONSENT_DOCS = {
    processing: {
      kicker: "Документ для подписи",
      title: "Согласие на обработку персональных данных",
      file: "/assets/docs/soglasie-na-obrabotku-pd.pdf?v=2026-11-12-4",
      fileUnder14: "/assets/docs/soglasie-na-obrabotku-pd-do-14.pdf?v=2026-11-12-4",
      none: "черновики и публикация закрыты",
      intro: "Выберите бланк по возрасту автора, подпишите его от руки и загрузите скан. " +
        "После проверки откроется работа в кабинете; для публикации материалов с данными " +
        "автора нужно отдельное согласие на распространение.",
      wait: "Обычно проверка занимает до двух дней. Пока решение не принято, " +
        "черновики, файлы и заявки закрыты.",
      ok: "Согласие на обработку принято. Для публикации материалов с данными автора также " +
        "нужно принятое отдельное согласие на распространение.",
    },
    distribution: {
      kicker: "Второй документ для подписи",
      title: "Согласие на распространение персональных данных",
      file: "/assets/docs/soglasie-na-rasprostranenie-pd.pdf?v=2026-11-12-4",
      fileUnder14: "/assets/docs/soglasie-na-rasprostranenie-pd-do-14.pdf?v=2026-11-12-4",
      none: "публикация материалов с данными автора закрыта",
      intro: "Выберите бланк по возрасту автора, отметьте данные и объём разрешения, " +
        "подпишите его от руки и загрузите скан.",
      wait: "Комиссия проверяет документ. До решения публикация материалов с данными автора закрыта.",
      ok: "Публиковать можно только те данные и в том объёме, которые отмечены в бланке. " +
        "Площадки проекта доступны, только если вы разрешили их в форме.",
    },
  };

  function consentBlockHtml(status, consent, kind) {
    var key = kind === "distribution" ? "distribution" : "processing";
    var doc = CONSENT_DOCS[key];
    var info = consent || {};
    var head =
      '<div class="consent-card__head"><span class="kicker">' + esc(doc.kicker) + "</span>" +
      "<h3>" + esc(doc.title) + "</h3></div>";

    var body;
    if (status === "approved") {
      body =
        '<div class="consent-card__state consent-card__state--ok">' +
        '<b>Проверено комиссией</b><span>' +
        (info.decidedAt ? fmtDate(info.decidedAt) : "") + "</span></div>" +
        "<p>" + esc(doc.ok) + "</p>";
    } else if (status === "pending") {
      body =
        '<div class="consent-card__state consent-card__state--wait">' +
        "<b>На проверке у комиссии</b><span>" +
        (info.createdAt ? fmtDate(info.createdAt) : "") + "</span></div>" +
        "<p>" + esc(doc.wait) + "</p>";
    } else if (status === "rejected") {
      body =
        '<div class="consent-card__state consent-card__state--bad">' +
        "<b>Нужно исправить</b><span>" + (info.decidedAt ? fmtDate(info.decidedAt) : "") +
        "</span></div>" +
        (info.note ? '<p class="consent-card__note">Основание: ' + esc(info.note) + "</p>" : "") +
        "<p>Скачайте форму заново, подпишите, сфотографируйте целиком и загрузите ещё раз.</p>";
    } else {
      body =
        '<div class="consent-card__state">' +
        "<b>Пока не отправлено</b><span>" + esc(doc.none) + "</span></div>" +
        "<p>" + esc(doc.intro) + "</p>";
    }

    if (key === "distribution" && info.purpose) {
      body += '<p class="form__note">Конкурс: ' + esc(info.purpose) + "</p>";
    }

    var fieldId = "consent-file-" + key;
    var actions =
      '<p class="form__note consent-card__choose">Бланк по возрасту автора:</p>' +
      '<div class="consent-card__actions">' +
      '<a class="btn btn--sm btn--ghost" href="' + esc(doc.file) + '" ' +
      'target="_blank" rel="noopener">14 лет и старше · PDF</a>' +
      '<a class="btn btn--sm btn--ghost" href="' + esc(doc.fileUnder14) + '" ' +
      'target="_blank" rel="noopener">Младше 14 лет · PDF</a>' +
      (status === "approved"
        ? ""
        : '<label class="btn btn--sm btn--accent" for="' + fieldId + '">Загрузить согласие</label>' +
          '<input id="' + fieldId + '" type="file" accept="image/*" class="visually-hidden" ' +
          'data-consent-file="' + key + '">') +
      "</div>" +
      (key === "distribution" && status !== "approved"
        ? '<input class="input" type="text" maxlength="160" data-consent-purpose ' +
          'placeholder="Конкурс, если согласие оформляется для конкурса (необязательно)" style="margin-top:10px">'
        : "") +
      '<p class="form__note" data-consent-note="' + key + '"></p>';

    return '<div class="consent-card consent-card--' + esc(status) + '" data-consent-card="' + key + '">' +
      head + body + actions + "</div>";
  }

  function taskBadge(t) {
    var cls = t.priority === "urgent" ? " task-badge--urgent" : t.priority === "high" ? " task-badge--high" : "";
    return '<span class="task-badge' + cls + '">' + esc(t.priorityLabel || "Обычная") + "</span>";
  }

  /* Кабинет: эти блоки вызываются со страницы профиля, поэтому живут
     в общем пространстве имён, а не внутри админки. */
  function taskCard(t, statuses) {
    var who = t.assignee ? esc(t.assignee.name) : esc(t.groupLabel || "—");
    var due = t.due ? "срок " + esc(t.due) : "без срока";
    var options = Object.keys(statuses || {}).map(function (k) {
      return '<option value="' + esc(k) + '"' + (k === t.status ? " selected" : "") + ">" + esc(statuses[k]) + "</option>";
    }).join("");
    return '<div class="task-card' + (t.status === "done" ? " is-done" : "") + '" data-task="' + esc(t.id) + '">' +
      '<div class="task-card__head"><b>' + esc(t.title) + "</b>" + taskBadge(t) + "</div>" +
      '<div class="task-card__meta"><span>' + who + "</span><span>" + due + "</span>" +
      "<span>" + esc(t.statusLabel || "") + "</span></div>" +
      (t.description ? '<div class="task-card__text">' + esc(t.description) + "</div>" : "") +
      (t.comments && t.comments.length
        ? '<div class="task-comments">' + t.comments.map(function (c) {
            return "<div><b>" + esc(c.by) + ":</b> " + esc(c.text) + "</div>";
          }).join("") + "</div>"
        : "") +
      '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:4px">' +
      '<select data-task-status style="max-width:170px">' + options + "</select>" +
      '<input type="text" data-task-comment placeholder="комментарий" style="max-width:220px">' +
      '<button class="btn btn--ghost btn--sm" type="button" data-task-send>Добавить</button>' +
      "</div></div>";
  }

  function bindTaskCards(host, statuses, reload) {
    $$("[data-task]", host).forEach(function (card) {
      var id = card.getAttribute("data-task");
      var select = $("[data-task-status]", card);
      if (select) {
        select.addEventListener("change", function () {
          select.disabled = true;
          Store.tasksUpdate({ id: id, status: select.value }).then(reload, function (err) {
            select.disabled = false;
            alert(err.message);
          });
        });
      }
      var btn = $("[data-task-send]", card);
      if (btn) btn.addEventListener("click", function () {
        var text = ($("[data-task-comment]", card) || {}).value || "";
        if (text.trim().length < 2) return;
        btn.disabled = true;
        Store.tasksComment(id, text).then(reload, function (err) { btn.disabled = false; alert(err.message); });
      });
    });
  }

  function mountTasksCabinet(user) {
    var host = $("[data-tasks-cabinet]");
    if (!host || !Store.tasksMine || !user) return;
    function draw() {
      Store.tasksMine().then(function (res) {
        if (!res.tasks.length) {
          host.innerHTML = '<div class="panel" style="padding:22px"><span class="kicker">Работа</span>' +
            '<h3 style="margin:6px 0 8px">Задачи</h3><p class="form__note">Задач пока нет. ' +
            "Когда редакция поставит задачу, она появится здесь.</p></div>";
          return;
        }
        host.innerHTML = '<div class="panel" style="padding:22px"><span class="kicker">Работа</span>' +
          '<h3 style="margin:6px 0 10px">Задачи</h3>' +
          res.tasks.map(function (t) { return taskCard(t, res.statuses); }).join("") +
          "</div>";
        bindTaskCards(host, res.statuses, draw);
      }, function () {});
    }
    draw();
  }

  function mountTwofaCard(user) {
    var host = $("[data-twofa-card]");
    if (!host || !Store.twofaEnable || !user) return;
    function draw() {
      var fresh = Store.currentUser() || user;
      var on = !!fresh.twofa;
      host.innerHTML = '<div class="panel" style="padding:22px"><span class="kicker">Безопасность</span>' +
        '<h3 style="margin:6px 0 8px">Вход по коду</h3>' +
        "<p class=\"form__note\">" + (on
          ? "Включено: при входе после пароля мы спросим код из письма. Так украденный пароль сам по себе бесполезен."
          : "Можно включить вход по коду на почту: после пароля сайт попросит шесть цифр из письма.") + "</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap">' +
        '<input type="password" data-2fa-pass placeholder="Пароль аккаунта" autocomplete="current-password" style="max-width:220px">' +
        '<button class="btn btn--sm ' + (on ? "btn--ghost" : "") + '" type="button" data-2fa-toggle>' +
        (on ? "Выключить" : "Включить") + "</button>" +
        '<span class="form__note" data-2fa-note style="align-self:center"></span></div></div>';
      var note = $("[data-2fa-note]", host);
      $("[data-2fa-toggle]", host).addEventListener("click", function () {
        var pass = ($("[data-2fa-pass]", host) || {}).value || "";
        if (!pass) { note.textContent = "Введите пароль."; return; }
        var call = on ? Store.twofaDisable(pass) : Store.twofaEnable(pass);
        call.then(function () {
          var cached = Store.currentUser() || {};
          cached.twofa = !on;
          try { window.localStorage.setItem("smena_user", JSON.stringify(cached)); } catch (e) {}
          draw();
        }, function (err) { note.textContent = (err && err.message) || "Не получилось."; });
      });
    }
    draw();
  }

  function mountDangerZone(user) {
    var host = $("[data-danger-zone]");
    if (!host || !Store.accountDelete || !user) return;
    host.innerHTML =
      '<div class="danger-zone"><h3>Удаление аккаунта</h3>' +
      "<p>Аккаунт и личные данные удаляются навсегда: имя, почта, пароль и черновики. " +
      "Опубликованные материалы остаются в проекте, но без вашего имени. " +
      "Восстановить аккаунт после удаления нельзя.</p>" +
      '<div class="row"><input type="password" data-del-pass placeholder="Пароль" autocomplete="current-password" style="max-width:220px">' +
      '<input type="text" data-del-word placeholder="Напишите УДАЛИТЬ" style="max-width:200px">' +
      '<button class="btn btn--ghost btn--sm" type="button" data-del-do>Удалить аккаунт</button></div>' +
      '<p class="form__note" data-del-note></p></div>';

    var noteEl = $("[data-del-note]", host);
    var btn = $("[data-del-do]", host);
    btn.addEventListener("click", function () {
      var pass = ($("[data-del-pass]", host) || {}).value || "";
      var word = ($("[data-del-word]", host) || {}).value || "";
      if (!pass) { noteEl.textContent = "Введите пароль."; return; }
      if (word.trim().toUpperCase() !== "УДАЛИТЬ") { noteEl.textContent = "Напишите слово УДАЛИТЬ."; return; }
      if (!window.confirm("Удалить аккаунт навсегда? Восстановить его будет нельзя.")) return;
      btn.disabled = true;
      noteEl.textContent = "Удаляем…";
      Store.accountDelete(pass, word.trim()).then(function () {
        noteEl.textContent = "Аккаунт удалён. Возвращаем на главную.";
        setTimeout(function () { window.location.href = "/"; }, 1200);
      }, function (err) {
        btn.disabled = false;
        noteEl.textContent = (err && err.message) || "Не получилось удалить аккаунт.";
      });
    });
  }

  function mountHiringCabinet(user) {
    var host = $("[data-hiring-cabinet]");
    if (!host || !Store.hiringMine || !user) return;

    function draw() {
      Store.hiringMine().then(function (res) {
        var app = res.application;
        if (!app) {
          host.innerHTML = '<div class="panel" style="padding:22px"><span class="kicker">Команда</span>' +
            '<h3 style="margin:6px 0 10px">Хотите работать в проекте?</h3>' +
            '<p class="form__note">Заявка проходит четыре шага: тест знаний, проверка документов, ' +
            "согласование редакции и только потом роль «Сотрудник». Почта должна быть подтверждена.</p>" +
            '<div class="mail-grid" style="margin-top:12px">' +
            '<div class="field"><label>Направление</label><select data-h-position>' +
            res.positions.map(function (p) { return "<option>" + esc(p) + "</option>"; }).join("") +
            "</select></div>" +
            '<div class="field"><label>Город или регион</label><input type="text" data-h-region placeholder="Москва"></div>' +
            "</div>" +
            '<div class="field" style="margin-top:10px"><label>Почему именно вы</label>' +
            '<textarea data-h-motivation rows="4" placeholder="Опыт, ссылки на работы, чем хотите заниматься"></textarea></div>' +
            '<div class="row" style="gap:8px;margin-top:10px"><button class="btn btn--accent btn--sm" type="button" data-h-apply>Подать заявку</button>' +
            '<span class="form__note" data-h-note style="align-self:center"></span></div></div>';
          var noteEl = $("[data-h-note]", host);
          $("[data-h-apply]", host).addEventListener("click", function () {
            noteEl.textContent = "Отправляем…";
            Store.hiringApply({
              position: $("[data-h-position]", host).value,
              region: $("[data-h-region]", host).value,
              motivation: $("[data-h-motivation]", host).value,
            }).then(draw, function (err) { noteEl.textContent = err.message; });
          });
          return;
        }

        var stageName = res.stages[app.stage] || app.stage;
        var head = '<div class="panel" style="padding:22px"><span class="kicker">Команда</span>' +
          '<h3 style="margin:6px 0 8px">' + esc(app.position) + "</h3>" +
          '<p class="form__note">Этап: <b>' + esc(stageName) + "</b>. Тест: " + app.testPercent +
          "% (нужно " + res.passPercent + "%).</p>";
        var body = "";

        if (app.stage === "test" && res.questionsCount) {
          body = '<div data-h-test><p class="form__note">Тест короткий: ' + res.questionsCount +
            " вопросов, по одному ответу. Правильные ответы проверяет сервер.</p>" +
            '<button class="btn btn--accent btn--sm" type="button" data-h-start>Начать тест</button></div>';
        } else if (app.stage === "checklist") {
          body = '<p class="form__note">Тест пройден. Дальше редакция проверит документы и портфолио. ' +
            "Мы напишем на почту, когда решение будет готово.</p>";
        } else if (app.stage === "review") {
          body = '<p class="form__note">Заявка на согласовании у редакции.</p>';
        } else if (app.stage === "approved") {
          body = '<p class="form__note"><b>Вы в команде.</b> Роль «Сотрудник» уже выдана: зайдите заново, чтобы обновились права.</p>';
        } else if (app.stage === "rejected") {
          body = '<p class="form__note">Заявку не приняли' + (app.note ? ": " + esc(app.note) : "") +
            ". Можно подать снова, когда будете готовы.</p>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-h-again>Подать заново</button>';
        }

        var checks = app.checklist.map(function (c) {
          return '<div class="pcard__line"><span>' + esc(c.label) + "</span><small>" +
            (c.ok ? "готово" : "ждёт") + "</small></div>";
        }).join("");

        host.innerHTML = head + body + '<div class="pcard__list" style="margin-top:12px">' + checks + "</div></div>" +
          '<div data-h-test-box style="margin-top:14px"></div>';

        var start = $("[data-h-start]", host);
        if (start) start.addEventListener("click", function () {
          start.disabled = true;
          Store.hiringTest().then(function (t) {
            $("[data-h-test-box]", host).innerHTML = '<div class="panel" style="padding:22px">' +
              t.questions.map(function (q) {
                return '<div class="field" style="margin-bottom:14px"><b>' + esc(q.text) + "</b>" +
                  q.options.map(function (o, i) {
                    return '<label class="hiring-check"><input type="radio" name="' + esc(q.id) + '" value="' + i + '"> ' + esc(o) + "</label>";
                  }).join("") + "</div>";
              }).join("") +
              '<button class="btn btn--accent btn--sm" type="button" data-h-submit>Отправить ответы</button>' +
              '<span class="form__note" data-h-result style="margin-left:10px"></span></div>';
            $("[data-h-submit]", host).addEventListener("click", function () {
              var answers = {};
              t.questions.forEach(function (q) {
                var chosen = document.querySelector('input[name="' + q.id + '"]:checked');
                if (chosen) answers[q.id] = Number(chosen.value);
              });
              $("[data-h-submit]", host).disabled = true;
              Store.hiringTestSubmit(answers).then(function (r) {
                $("[data-h-result]", host).textContent = r.passed
                  ? "Тест сдан: " + r.right + " из " + r.total + ". Дальше — документы и портфолио."
                  : "Пока " + r.percent + "%. Нужно " + res.passPercent + "%. Можно попробовать снова.";
                if (r.passed) setTimeout(draw, 1200);
              }, function (err) {
                $("[data-h-submit]", host).disabled = false;
                $("[data-h-result]", host).textContent = err.message;
              });
            });
          }, function (err) { start.disabled = false; });
        });

        var again = $("[data-h-again]", host);
        if (again) again.addEventListener("click", function () {
          again.disabled = true;
          Store.hiringApply({ position: app.position, region: app.region, motivation: app.motivation })
            .then(draw, function (err) { again.disabled = false; alert(err.message); });
        });
      }, function () {});
    }
    draw();
  }

  /* ------------------------------------------------------------------
     МЕДИАШКОЛА: одна заявка на человека. Блок рисуется и в кабинете,
     и на странице /media-school — состояние приходит с сервера.
     ------------------------------------------------------------------ */
  var SCHOOL_DIRS = ["Текст и работа с фактурой", "Интервью", "Фотография",
    "Видео и монтаж", "Соцсети и дизайн", "Проверка информации"];

  function schDate(iso) {
    try { return new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long" }); }
    catch (e) { return ""; }
  }

  function schoolStateHtml(app) {
    var dir = app.direction ? "Направление: " + esc(app.direction) + ". " : "";
    if (app.status === "accepted") {
      return '<div class="fill-note fill-note--ok" data-school-state><b>Вы приняты в медиашколу</b>' +
        "<p>" + dir + "Задания и разборы набора — в «Мой курс» на странице школы: сдавайте работы " +
        "и читайте разборы редакции.</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<a class="btn btn--accent btn--sm" href="/school#course">Открыть мой курс</a>' +
        '<a class="btn btn--ghost btn--sm" href="/write">Написать материал</a></div></div>';
    }
    return '<div class="fill-note fill-note--flat" data-school-state><b>Заявка на рассмотрении</b>' +
      "<p>" + dir + "Подана " + schDate(app.createdAt) +
      ". Статус виден на <a href=\"/school\">странице медиашколы</a>, письмо придёт на почту.</p></div>";
  }

  function schoolEmailVerifyHtml() {
    return '<div class="fill-note fill-note--flat" data-school-email-verify><b>Сначала подтвердите почту</b>' +
      "<p>Для заявки нужен код из письма. Войдите в личный кабинет и введите его; если письмо не пришло, там же можно запросить новый код.</p>" +
      '<a class="btn btn--accent btn--sm" href="/profile?confirm=1">Подтвердить адрес и ввести код</a></div>';
  }

  function schoolFormHtml(app) {
    var again = app && app.status === "rejected";
    return '<div class="panel" style="padding:20px">' +
      "<h3>" + (again ? "Подать заявку снова" : "Подать заявку в медиашколу") + "</h3>" +
      (again ? '<p class="form__note">Причина отказа: ' + esc(app.note || "не указана") +
        ". Попробуйте ещё раз — расскажите подробнее о себе и своих материалах.</p>" : "") +
      '<form data-school-form>' +
      '<div class="field"><label for="sch-dir">Направление</label><select id="sch-dir" name="direction">' +
      SCHOOL_DIRS.map(function (d) {
        return "<option" + (app && app.direction === d ? " selected" : "") + ">" + esc(d) + "</option>";
      }).join("") + "</select></div>" +
      '<div class="field"><label for="sch-mot">Почему именно вы</label>' +
      '<textarea id="sch-mot" name="motivation" rows="4" maxlength="1500" required ' +
      'placeholder="Один материал — свой, школьный или просто для себя: текст, фото или видео. О чём хотите рассказывать и сколько времени готовы уделять"></textarea>' +
      '<p class="field__hint">От 40 символов. Мы читаем каждую заявку: честность важнее идеального слога.</p></div>' +
      '<div class="row"><button class="btn btn--accent" type="submit">Отправить заявку</button>' +
      '<span class="form__note" data-school-note></span></div></form></div>';
  }

  /* Общий чат набора: открывается по запросу, без автоматической передачи внешним сервисам. */
  function mountSchoolChat(host, cohortId) {
    if (!host || !Store.schoolChatList) return;
    host.innerHTML = '<div class="panel school-chat"><div class="panel__head"><h3>Обсуждение набора</h3>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-sch-chat-refresh>Обновить</button></div>' +
      '<p class="form__note">Сообщения видят зачисленные участники и редакция школы. Показаны последние 200 сообщений; более ранние остаются в хранилище. Не отправляйте личные документы и другие чувствительные данные.</p>' +
      '<div data-sch-chat-list aria-live="polite"><p class="form__note">Загружаем сообщения…</p></div>' +
      '<form data-sch-chat-form><label>Сообщение<textarea data-sch-chat-text rows="3" maxlength="1500" required></textarea></label>' +
      '<div class="row"><button class="btn btn--accent btn--sm" type="submit">Отправить</button><span data-sch-chat-note class="form__note" role="status"></span></div></form></div>';
    var list = $("[data-sch-chat-list]", host), form = $("[data-sch-chat-form]", host);
    var note = $("[data-sch-chat-note]", host), input = $("[data-sch-chat-text]", host);
    function load() {
      return Store.schoolChatList(cohortId).then(function (res) {
        var messages = res.messages || [];
        list.innerHTML = messages.length ? messages.map(function (m) {
          return '<article class="school-chat__message"><div><b>' + esc(m.name) + '</b> <small>' + esc(fmtDate(m.createdAt)) + ' ' + esc(fmtTime(m.createdAt)) + '</small>' +
            (m.canDelete ? ' <button type="button" data-sch-chat-delete="' + esc(m.id) + '">Удалить</button>' : '') + '</div><p>' + esc(m.text) + '</p></article>';
        }).join("") : '<p class="form__note">Пока сообщений нет.</p>';
        $$("[data-sch-chat-delete]", list).forEach(function (button) {
          button.addEventListener("click", function () {
            if (!window.confirm("Удалить сообщение?")) return;
            button.disabled = true;
            Store.schoolChatDelete(cohortId, button.getAttribute("data-sch-chat-delete")).then(load, function (err) {
              button.disabled = false; note.textContent = (err && err.message) || "Не удалось удалить сообщение.";
            });
          });
        });
      }, function (err) { note.textContent = (err && err.message) || "Не удалось загрузить сообщения."; list.innerHTML = ""; });
    }
    $("[data-sch-chat-refresh]", host).addEventListener("click", load);
    form.addEventListener("submit", function (e) {
      e.preventDefault(); var value = input.value.trim(); if (!value) return;
      var button = form.querySelector('button[type="submit"]'); button.disabled = true; note.textContent = "Отправляем…";
      Store.schoolChatSend(cohortId, value).then(function () { input.value = ""; note.textContent = "Сообщение отправлено."; button.disabled = false; return load(); },
        function (err) { button.disabled = false; note.textContent = (err && err.message) || "Не удалось отправить сообщение."; });
    });
    load();
  }

  function mountSchoolBlock(host) {
    if (!host || !Store.schoolMine) return;
    host.innerHTML = '<p class="form__note">Проверяем заявки…</p>';
    Store.schoolMine().then(function (res) {
      var app = res.application;
      if (app && (app.status === "accepted" || app.status === "pending")) {
        host.innerHTML = schoolStateHtml(app);
        return;
      }
      var currentUser = Store.currentUser();
      if (currentUser && !currentUser.emailVerified) {
        host.innerHTML = schoolEmailVerifyHtml();
        return;
      }
      host.innerHTML = schoolFormHtml(app);
      var form = $("[data-school-form]", host);
      var dirSel = $('[name="direction"]', form);
      var motEl = $('[name="motivation"]', form);
      var note = $("[data-school-note]", host);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        note.textContent = "Отправляем…";
        Store.schoolApply({
          direction: dirSel ? dirSel.value : "",
          motivation: motEl ? motEl.value : "",
        }).then(function () {
          mountSchoolBlock(host);
        }, function (err) {
          note.textContent = err && err.needConsent
            ? "Сначала подпишите оба согласия — раздел «Документы» в кабинете."
            : (err.message || "Не удалось отправить заявку. Попробуйте ещё раз.");
        });
      });
    }, function () {
      host.innerHTML = '<div class="fill-note fill-note--flat"><b>Сервер не отвечает</b>' +
        "<p>Не удалось спросить сервер о заявке. Проверьте связь и обновите страницу.</p></div>";
    });
  }

  /* Кабинет: блок медиашколы в обзоре. */
  function mountSchoolApp() {
    var host = $('[data-cab-panel="school"] [data-school-host]');
    if (host) mountSchoolBlock(host);
  }

  /* Стартовое задание по направлению — для страницы /school и для принятых. */
  function schoolTask(dir) {
    var tasks = {
      "Текст и работа с фактурой": "напишите 3–5 абзацев об одном человеке из вашего двора, школы или района — так, чтобы дочитал незнакомый человек",
      "Интервью": "задайте пять вопросов герою, запишите ответы дословно и отберите три лучшие цитаты",
      "Фотография": "снимите серию из 10 кадров об одном месте и выберите три, которые расскажут историю без подписи",
      "Видео и монтаж": "снимите на телефон минутный сюжет: одна мысль, один герой, чистый звук",
      "Соцсети и дизайн": "сделайте обложку и подпись из двух строк для материала, уже вышедшего на сайте",
      "Проверка информации": "возьмите новость дня, найдите первоисточник и напишите справку: что подтвердилось, а что нет",
    };
    return tasks[dir] || "выберите тему рядом с собой и сделайте первый материал — редактор подскажет, как его усилить";
  }

  /* Отдельная страница медиашколы /school: статус, заявка, учёба. */
  function initSchoolHub() {
    var statusHost = $("[data-school-status]");
    var applyHost = $("[data-school-apply]");
    if (!statusHost && !applyHost) return;

    function chips(dir) {
      return '<div class="school-dir-chips">' + SCHOOL_DIRS.map(function (d) {
        return '<label class="' + (d === dir ? "is-on" : "") + '"><input type="radio" name="direction" value="' +
          esc(d) + '"' + (d === dir ? " checked" : "") + ">" + esc(d) + "</label>";
      }).join("") + "</div>";
    }
    function bindChips(host) {
      $$("[data-school-form] .school-dir-chips input", host).forEach(function (input) {
        input.addEventListener("change", function () {
          $$(".school-dir-chips label", host).forEach(function (l) { l.classList.remove("is-on"); });
          input.closest("label").classList.add("is-on");
        });
      });
    }
    function bindForm(host, noteEl, done) {
      var form = $("[data-school-form]", host);
      if (!form) return;
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var checked = form.querySelector('[name="direction"]:checked');
        var dir = checked ? checked.value : "";
        var mot = ($('[name="motivation"]', form) || {}).value || "";
        if (noteEl) noteEl.textContent = "Отправляем…";
        Store.schoolApply({ direction: dir, motivation: mot }).then(function () {
          done();
        }, function (err) {
          if (noteEl) noteEl.textContent = err && err.needConsent
            ? "Сначала подпишите оба согласия — это можно сделать прямо здесь, раздел «Документы» в кабинете."
            : (err.message || "Не удалось отправить заявку. Попробуйте ещё раз.");
        });
      });
    }

    function drawPending(app, kind) {
      var dir = app.direction ? "Направление: <b>" + esc(app.direction) + "</b>. " : "";
      return '<div class="fill-note fill-note--flat" data-school-state><b>' + kind + "</b>" +
        "<p>" + dir + "Подана " + schDate(app.createdAt) + ". Редакция читает заявки по мере поступления: " +
        "статус сменится здесь же, письмо придёт на почту аккаунта.</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<a class="btn btn--ghost btn--sm" href="/school">Программа школы</a>' +
        '<a class="btn btn--ghost btn--sm" href="#ucheba">Посмотреть первые задания</a></div></div>';
    }

    function drawAccepted(app) {
      return '<div class="fill-note fill-note--ok" data-school-state><b>Вы приняты в медиашколу</b>' +
        "<p>" + (app.direction ? "Направление: <b>" + esc(app.direction) + "</b>. " : "") +
        "Первое задание: " + schoolTask(app.direction) + ". Сделайте материал — редактор разберёт его до публикации.</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<a class="btn btn--accent btn--sm" href="/write">Сделать первый материал</a>' +
        '<a class="btn btn--accent btn--sm" href="#course">Открыть мой курс</a>' +
        '<a class="btn btn--ghost btn--sm" href="#ucheba">Дорожная карта ученика</a></div></div>';
    }

    /* Курс ученика: задания набора, сдача работ, групповые и личные разборы. */
    function drawCourse(host, sec) {
      if (!Store.schoolMyCourse) return;
      host.innerHTML = '<p class="form__note">Загружаем курс…</p>';
      Store.schoolMyCourse().then(function (res) {
        var cohort = res.cohort || null;
        if (sec) sec.hidden = false;
        if (!cohort) {
          var waitingUser = Store.currentUser() || {};
          var waitingName = String(waitingUser.name || "ученик").trim().split(/\s+/)[0] || "ученик";
          host.innerHTML = '<div class="school-studio__empty"><span class="school-studio__eyebrow">СМЕНА КОНТЕНТА · МЕДИАШКОЛА</span>' +
            '<h2>Привет, ' + esc(waitingName) + '!</h2>' +
            '<p>Заявка принята. Редакция закрепит за вами учебный набор — после этого здесь появятся уроки, задания, тесты и календарь.</p>' +
            '<div class="school-studio__empty-note"><b>Что дальше</b><span>Проверьте почту и загляните сюда позже: кабинет обновится автоматически после зачисления.</span></div>' +
            '<a class="school-studio__secondary" href="/profile">Перейти в личный кабинет</a></div>';
          return;
        }
        var assignments = res.assignments || [];
        var subs = res.subs || [];
        var modules = res.modules || [];
        var quizzes = res.quizzes || [];
        var myQuiz = res.myQuiz || {};
        var completedModules = {};
        (res.completedModules || res.moduleProgress || []).forEach(function (id) { completedModules[id] = true; });
        var mine = {};
        subs.forEach(function (sub) {
          if (sub.group) return;
          var cur = mine[sub.assignmentId];
          if (!cur || (cur.attempt || 0) < (sub.attempt || 0)) mine[sub.assignmentId] = sub;
        });
        var groups = subs.filter(function (sub) { return sub.group; });
        var statusLabel = { pending: "на проверке", accepted: "принято", returned: "есть разбор" };
        var studioUser = Store.currentUser() || {};
        var studioName = String(studioUser.name || "ученик").trim();
        var studioFirstName = studioName.split(/\s+/)[0] || "ученик";
        var studioToday = new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
        function daysLeft(a) {
          if (!a.dueAt) return null;
          var due = new Date(String(a.dueAt).replace(/(\d{4}-\d{2}-\d{2}).*/, "$1T23:59:59"));
          if (isNaN(due.getTime())) return null;
          return Math.ceil((due.getTime() - Date.now()) / 86400000);
        }
        function deadlineBanner(a) {
          var left = daysLeft(a);
          if (left === null || left < 0 || left > 2) return "";
          var word = left === 0 ? "сегодня — последний день" : left === 1 ? "остался 1 день" : "осталось " + left + " дня";
          return '<div class="fill-note" style="border-color:rgba(214,78,58,.4);background:rgba(214,78,58,.06);margin-top:10px">' +
            "<b>Срок близко</b><p>До дедлайна " + word + ". Сдайте работу — разбор редакции увидит весь набор.</p></div>";
        }
        function courseProgressParts() {
          var done = 0;
          assignments.forEach(function (a) { if (mine[a.id] && mine[a.id].status === "accepted") done++; });
          modules.forEach(function (m) { if (completedModules[m.id]) done++; });
          quizzes.forEach(function (q) { if (myQuiz[q.id] && myQuiz[q.id].passed) done++; });
          var total = assignments.length + modules.length + quizzes.length;
          return { done: done, total: total, percent: total ? Math.round(done * 100 / total) : 0 };
        }
        function courseIsComplete() {
          return assignments.length + modules.length + quizzes.length > 0 &&
            assignments.every(function (a) { return mine[a.id] && mine[a.id].status === "accepted"; }) &&
            modules.every(function (m) { return !!completedModules[m.id]; }) &&
            quizzes.every(function (q) { return !!(myQuiz[q.id] && myQuiz[q.id].passed); });
        }
        function courseCompletionHtml() {
          return courseIsComplete()
            ? '<div class="fill-note fill-note--ok" style="margin-bottom:14px" data-course-complete><b>Курс набора пройден!</b>' +
              "<p>Уроки пройдены, все задания приняты и тесты зачтены. Редакция подготовит справку о завершении курса — " +
              "она появится в кабинете, а баллы за курс уже начислены.</p>" +
              '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
              '<a class="btn btn--accent btn--sm" href="/write">Продолжайте публиковать</a>' +
              '<a class="btn btn--ghost btn--sm" href="/docs">Документы проекта</a></div></div>'
            : "";
        }
        function courseProgressHtml() {
          var p = courseProgressParts();
          return '<div class="school-progress"><div class="school-progress__label"><b data-course-progress-count>' +
            p.done + " из " + p.total + " пунктов" +
            '</b><span data-course-progress-percent>' + p.percent + "%</span></div>" +
            '<div class="school-progress__track" role="progressbar" aria-label="Прогресс курса" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p.percent + '">' +
            '<i data-course-progress-fill style="width:' + p.percent + '%"></i></div>' +
            '<p class="form__note">Учитываются пройденные материалы, принятые задания и зачтённые тесты.</p></div>';
        }
        function refreshCourseProgress() {
          var p = courseProgressParts();
          var count = $("[data-course-progress-count]", host);
          var percent = $("[data-course-progress-percent]", host);
          var fill = $("[data-course-progress-fill]", host);
          var track = $("[role=progressbar]", host);
          if (count) count.textContent = p.done + " из " + p.total + " пунктов";
          if (percent) percent.textContent = p.percent + "%";
          if (fill) fill.style.width = p.percent + "%";
          if (track) track.setAttribute("aria-valuenow", String(p.percent));
          var lessonStat = $("[data-school-studio-stat='lessons']", host);
          var assignmentStat = $("[data-school-studio-stat='assignments']", host);
          var percentStat = $("[data-school-studio-stat='percent']", host);
          var quizStat = $("[data-school-passed-quizzes]", host);
          var pointsStat = $("[data-school-points]", host);
          if (lessonStat) lessonStat.textContent = modules.filter(function (m) { return !!completedModules[m.id]; }).length;
          if (assignmentStat) assignmentStat.textContent = assignments.filter(function (a) { return mine[a.id] && mine[a.id].status === "accepted"; }).length;
          if (percentStat) percentStat.textContent = p.percent;
          if (quizStat) quizStat.textContent = quizzes.filter(function (q) { return myQuiz[q.id] && myQuiz[q.id].passed; }).length;
          if (pointsStat) pointsStat.textContent = Number(res.points || 0) + " баллов";
          var completionHost = $("[data-course-completion-host]", host);
          if (completionHost) completionHost.innerHTML = courseCompletionHtml();
        }
        var calendarMonth = new Date();
        calendarMonth.setDate(1);
        var calendarSelected = new Date();
        var calendarEvents = [];
        var calendarBusy = true;
        var calendarError = "";
        function calendarKey(date) {
          return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
        }
        function calendarDate(key) {
          var p = String(key || "").split("-");
          return p.length === 3 ? new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])) : new Date();
        }
        function calendarEventKey(event) {
          var value = String(event.startsAt || "");
          var date = new Date(value.length === 10 ? value + "T12:00:00" : value);
          return isNaN(date.getTime()) ? value.slice(0, 10) : calendarKey(date);
        }
        function calendarRender(calHost) {
          if (!calHost) return;
          var year = calendarMonth.getFullYear();
          var month = calendarMonth.getMonth();
          var monthNames = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
          var weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
          var byDay = {};
          calendarEvents.forEach(function (event) {
            var key = calendarEventKey(event);
            if (!byDay[key]) byDay[key] = [];
            byDay[key].push(event);
          });
          var firstDay = new Date(year, month, 1);
          var offset = (firstDay.getDay() + 6) % 7;
          var gridStart = new Date(year, month, 1 - offset);
          var cells = "";
          for (var i = 0; i < 42; i++) {
            var day = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
            var key = calendarKey(day);
            var outside = day.getMonth() !== month;
            var count = (byDay[key] || []).length;
            cells += '<button type="button" class="school-calendar__day' + (outside ? " is-outside" : "") +
              (key === calendarKey(calendarSelected) ? " is-selected" : "") + (key === calendarKey(new Date()) ? " is-today" : "") +
              '" data-course-cal-day="' + key + '" aria-label="' + esc(fmtDate(key)) + (count ? ", событий: " + count : "") + '" aria-pressed="' +
              (key === calendarKey(calendarSelected) ? "true" : "false") + '"><span>' + day.getDate() + "</span>" +
              (count ? '<small>' + count + "</small>" : "") + "</button>";
          }
          var selectedKey = calendarKey(calendarSelected);
          var selectedEvents = byDay[selectedKey] || [];
          var typeNames = { lesson: "Урок", meeting: "Встреча", office_hours: "Вопросы и ответы", announcement: "Объявление", deadline: "Дедлайн" };
          var agenda = selectedEvents.length
            ? selectedEvents.map(function (event) {
              var kind = event.type || "meeting";
              var time = kind === "deadline" ? "до 23:59" : fmtTime(event.startsAt) + (event.endsAt ? "–" + fmtTime(event.endsAt) : "");
              return '<article class="school-calendar__event school-calendar__event--' + esc(kind) + '"><div class="school-calendar__event-head">' +
                '<span>' + esc(typeNames[kind] || "Событие") + " · " + esc(time) + "</span><b>" + esc(event.title) + "</b></div>" +
                (event.description ? '<p>' + esc(event.description) + "</p>" : "") +
                (event.link ? '<a href="' + esc(event.link) + '" target="_blank" rel="noopener">Открыть встречу</a>' : "") + "</article>";
            }).join("")
            : '<p class="form__note">На выбранную дату событий нет.</p>';
          calHost.innerHTML = '<div class="panel school-calendar" aria-label="Календарь курса"><div class="panel__head"><div><span class="kicker">Мой календарь</span>' +
            '<h3>' + monthNames[month].charAt(0).toUpperCase() + monthNames[month].slice(1) + " " + year + "</h3></div>" +
            '<div class="school-calendar__nav"><button class="btn btn--ghost btn--sm" type="button" data-course-cal-move="-1" aria-label="Предыдущий месяц">←</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-course-cal-today>Сегодня</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-course-cal-move="1" aria-label="Следующий месяц">→</button></div></div>' +
            '<p class="form__note">Дедлайны заданий появляются автоматически; встречи и уроки добавляет редакция.</p>' +
            (calendarBusy ? '<p class="form__note">Загружаем события…</p>' : "") +
            (calendarError ? '<p class="form__note is-error">' + esc(calendarError) + "</p>" : "") +
            '<div class="school-calendar__weekdays">' + weekdays.map(function (dayName) { return "<span>" + dayName + "</span>"; }).join("") + "</div>" +
            '<div class="school-calendar__grid">' + cells + "</div>" +
            '<div class="school-calendar__agenda"><h4>' + esc(fmtDate(selectedKey)) + "</h4>" + agenda + "</div></div>";
          $$("[data-course-cal-move]", calHost).forEach(function (button) {
            button.addEventListener("click", function () {
              calendarMonth = new Date(year, month + Number(button.getAttribute("data-course-cal-move")), 1);
              calendarSelected = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
              loadCalendar();
            });
          });
          var todayButton = $("[data-course-cal-today]", calHost);
          if (todayButton) todayButton.addEventListener("click", function () {
            calendarSelected = new Date();
            calendarMonth = new Date(calendarSelected.getFullYear(), calendarSelected.getMonth(), 1);
            loadCalendar();
          });
          $$("[data-course-cal-day]", calHost).forEach(function (button) {
            button.addEventListener("click", function () {
              calendarSelected = calendarDate(button.getAttribute("data-course-cal-day"));
              if (calendarSelected.getMonth() !== calendarMonth.getMonth() || calendarSelected.getFullYear() !== calendarMonth.getFullYear()) {
                calendarMonth = new Date(calendarSelected.getFullYear(), calendarSelected.getMonth(), 1);
                loadCalendar();
              } else calendarRender(calHost);
            });
          });
        }
        function loadCalendar() {
          var calHost = $("[data-school-calendar]", host);
          if (!calHost) return;
          var from = calendarKey(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1));
          var to = calendarKey(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0));
          calendarBusy = true;
          calendarError = "";
          calendarRender(calHost);
          Store.schoolCalendar(cohort.id, from, to).then(function (result) {
            calendarEvents = (result && result.events) || [];
            calendarBusy = false;
            calendarRender(calHost);
            renderUpcoming();
          }, function (err) {
            calendarBusy = false;
            calendarError = (err && err.message) || "Календарь не загрузился.";
            calendarRender(calHost);
            renderUpcoming();
          });
        }
        function checklistHtml(a) {
          var mod = modules.filter(function (m) { return m.assignmentId === a.id && m.checklist; })[0];
          if (!mod) return "";
          return '<div class="fill-note fill-note--flat" style="margin-top:10px"><b>Чек-лист: что должно получиться</b>' +
            '<p style="white-space:pre-wrap">' + esc(mod.checklist) + "</p>" +
            '<p class="form__note">Полный материал — в «Программе набора» ниже.</p></div>';
        }
        function sendForm(a) {
          return '<div class="field" style="margin-top:10px"><label>Ваша работа</label>' +
            '<textarea data-course-text rows="4" maxlength="4000" placeholder="Текст работы. После разбора её можно сдать снова"></textarea></div>' +
            '<div class="field" style="margin-top:6px"><label>Как использовали ИИ (честно)</label>' +
            '<input type="text" data-course-ai maxlength="300" placeholder="например: придумал план, текст писал сам" style="max-width:460px">' +
            '<p class="field__hint">Мы не запрещаем ИИ, но хотим видеть ваш вклад — редактор учтёт это в разборе.</p></div>' +
            '<div class="row" style="gap:8px;margin-top:8px"><button class="btn btn--accent btn--sm" type="button" data-course-send="' +
            esc(a.id) + '">Сдать работу</button><span class="form__note" data-course-note="' + esc(a.id) + '"></span></div>';
        }
        var cards = assignments.map(function (a) {
          var sub = mine[a.id];
          var body = "";
          if (sub && sub.status === "accepted") {
            body = '<p style="white-space:pre-wrap">' + esc(sub.text) + "</p>" +
              '<p class="form__note">Сдано ' + esc(schDate(sub.createdAt)) + " · принято · " + (sub.points || 0) + " б." +
              (sub.groupNote ? " Разбор набору: «" + esc(sub.groupNote) + "»." : "") +
              (sub.personalNote ? " Лично вам: «" + esc(sub.personalNote) + "»." : "") + "</p>";
          } else if (sub && sub.status === "pending") {
            body = '<p style="white-space:pre-wrap">' + esc(sub.text) + "</p>" +
              '<p class="form__note">Сдано ' + esc(schDate(sub.createdAt)) +
              " · работа на проверке. Разбор появится здесь и уйдёт на почту.</p>";
          } else if (sub && sub.status === "returned") {
            body = '<p class="form__note">Возвращено с разбором ' + esc(schDate(sub.reviewedAt || sub.createdAt)) + ":</p>" +
              (sub.groupNote ? '<p style="white-space:pre-wrap"><b>Группе:</b> ' + esc(sub.groupNote) + "</p>" : "") +
              (sub.personalNote ? '<p style="white-space:pre-wrap"><b>Лично вам:</b> ' + esc(sub.personalNote) + "</p>" : "") +
              checklistHtml(a) + deadlineBanner(a) + sendForm(a);
          } else {
            body = "<p>" + esc(a.brief) + (a.dueAt ? ' <span class="form__note">Срок: ' + esc(a.dueAt) + ".</span>" : "") + "</p>" +
              checklistHtml(a) + deadlineBanner(a) + sendForm(a);
          }
          return '<div class="panel school-studio__task-card" data-school-item="assignment" data-school-id="' + esc(a.id) + '" style="padding:20px;margin-bottom:14px"><div class="panel__head"><h3>' + esc(a.title) + "</h3>" +
            '<span class="panel__tag">' + (sub ? esc(statusLabel[sub.status] || sub.status) : "ждёт работы") + "</span></div>" + body + "</div>";
        }).join("");
        var groupsHtml = groups.length
          ? '<div class="panel" style="padding:20px"><div class="panel__head"><h3>Разборы набора</h3><span class="panel__tag">видят все</span></div>' +
            '<div class="diag">' + groups.map(function (g) {
              var a = assignments.filter(function (x) { return x.id === g.assignmentId; })[0];
              return '<div class="diag__row"><span>' + esc(g.userName) + " · " + esc(a ? a.title : "") +
                " · " + esc(schDate(g.reviewedAt)) + "</span><b>" + esc((g.groupNote || "").slice(0, 160)) + "</b></div>";
            }).join("") + "</div></div>"
          : '<div class="fill-note fill-note--flat"><b>Групповых разборов пока нет</b>' +
            "<p>Как только редакция разберёт первую работу набора, разбор появится здесь — его увидят все.</p></div>";
        function quizCard(q) {
          var last = myQuiz[q.id] || null;
          var head = '<div class="panel school-studio__quiz-card" style="padding:20px;margin-bottom:14px" data-quiz="' + esc(q.id) + '" data-school-item="quiz" data-school-id="' + esc(q.id) + '">' +
            '<div class="panel__head"><h3>' + esc(q.title) + "</h3>" +
            '<span class="panel__tag">' + (last ? (last.passed ? "зачёт · " + last.score + "%" : last.score + "% · не зачёт") :
              "тест · " + q.points + " б.") + "</span></div>" +
            (q.assignmentId ? '<p class="form__note">Тест к заданию. Зачёт — от ' + q.passScore +
              "%, баллы начисляются за первый зачёт. Пересдать можно.</p>"
              : '<p class="form__note">Зачёт — от ' + q.passScore + "%, баллы начисляются за первый зачёт. Пересдать можно.</p>");
          if (last && last.passed) return head +
            '<p class="form__note">Лучший результат: ' + last.score + "% · попыток: " + last.attempt +
            (last.passed ? " — баллы начислены." : "") + "</p>" +
            '<div class="row" style="gap:8px"><button class="btn btn--ghost btn--sm" type="button" data-quiz-show>Пройти ещё раз</button></div>' +
            '<div data-quiz-result></div></div>';
          var questions = q.questions.map(function (qs, qi) {
            return '<div class="pcard__section" data-qblock="' + qi + '" style="margin-top:8px"><b>' + (qi + 1) + ". " + esc(qs.text) + "</b>" +
              qs.options.map(function (o, oi) {
                return '<label class="school-dir-chips-item" style="display:block;margin-top:6px"><label class="chip-sm" style="cursor:pointer">' +
                  '<input type="radio" name="q' + esc(q.id) + "-" + qi + '" data-qopt="' + oi + '"> <span>' + esc(o.text) + "</span></label></label>";
              }).join("") + "</div>";
          }).join("");
          return head +
            '<div data-quiz-form>' + questions +
            '<div class="row" style="gap:8px;margin-top:10px"><button class="btn btn--accent btn--sm" type="button" data-quiz-send>Проверить</button>' +
            '<span class="form__note" data-quiz-note></span></div></div>' +
            '<div data-quiz-result></div></div>';
        }
        var quizzesHtml = quizzes.length
          ? '<div data-school-quizzes>' + quizzes.map(quizCard).join("") + "</div>"
          : "";
        var programHtml = modules.length
          ? '<div class="panel" style="padding:20px;margin-bottom:14px"><div class="panel__head"><h3>Программа курса</h3>' +
            '<span class="panel__tag">уроки и материалы</span></div>' +
            '<p class="form__note">Читайте теорию и примеры перед заданием, затем отметьте урок пройденным — прогресс сохранится в аккаунте.</p>' +
            modules.map(function (m, i) {
              var a = assignments.filter(function (x) { return x.id === m.assignmentId; })[0];
              var completed = !!completedModules[m.id];
              return '<details class="school-tasks-item school-studio__lesson-card" data-school-item="module" data-school-id="' + esc(m.id) + '" style="margin-top:8px"' + (i === 0 ? " open" : "") + ">" +
                "<summary>" + esc(m.title) + (completed ? " · пройдено ✓" : "") + (a ? " · к заданию «" + esc(a.title) + "»" : "") + "</summary>" +
                '<p style="white-space:pre-wrap">' + esc(m.body) + "</p>" +
                (m.videoUrl && articleVideo(m.videoUrl) ? '<div class="school-lesson__media"><b>Видео урока</b>' + articleVideo(m.videoUrl) + '</div>' : '') +
                (m.slidesUrl && (/^https?:\/\/[^\s"'<>]+$/i.test(m.slidesUrl) || /^\/api\/index\.php\?action=media&id=[A-Za-z0-9_.-]+$/.test(m.slidesUrl))
                  ? '<p><a class="link-accent" href="' + esc(m.slidesUrl) + '" target="_blank" rel="noopener noreferrer">Открыть презентацию или материалы ↗</a></p>' : '') +
                (m.checklist ? '<p class="form__note"><b>Чек-лист:</b> ' + esc(m.checklist) + "</p>" : "") +
                '<div class="school-lesson__footer"><span data-module-status="' + esc(m.id) + '" role="status">' +
                (completed ? "Урок пройден" : "Материал ещё не отмечен как пройденный") + "</span>" +
                '<button class="btn ' + (completed ? "btn--ghost" : "btn--accent") + ' btn--sm" type="button" data-module-complete="' + esc(m.id) + '"' +
                (completed ? " disabled" : "") + ">" + (completed ? "Пройдено ✓" : "Отметить урок пройденным") + "</button>" +
                '<span class="form__note" data-module-note="' + esc(m.id) + '"></span></div></details>';
            }).join("") + "</div>"
          : "";
        var completedAssignments = assignments.filter(function (a) { return mine[a.id] && mine[a.id].status === "accepted"; }).length;
        var completedLessons = modules.filter(function (m) { return !!completedModules[m.id]; }).length;
        var passedQuizzes = quizzes.filter(function (q) { return myQuiz[q.id] && myQuiz[q.id].passed; }).length;
        var returnedAssignment = assignments.filter(function (a) { return mine[a.id] && mine[a.id].status === "returned"; })[0];
        var nextAssignment = assignments.filter(function (a) { return !mine[a.id]; })[0];
        var pendingAssignment = assignments.filter(function (a) { return mine[a.id] && mine[a.id].status === "pending"; })[0];
        var nextModule = modules.filter(function (m) { return !completedModules[m.id]; })[0];
        var nextQuiz = quizzes.filter(function (q) { return !myQuiz[q.id] || !myQuiz[q.id].passed; })[0];
        var nextStep = { label: "ВАШ КУРС", title: "Учебная программа набора «" + cohort.name + "»", description: "Уроки, задания, тесты и календарь собраны в одном кабинете.", tab: "lessons", action: "Открыть программу", type: "", id: "" };
        if (returnedAssignment) {
          nextStep = { label: "ЕСТЬ КОММЕНТАРИИ РЕДАКТОРА", title: returnedAssignment.title, description: returnedAssignment.brief, tab: "tasks", action: "Доработать задание", type: "assignment", id: returnedAssignment.id };
        } else if (nextModule) {
          nextStep = { label: "ПРОДОЛЖИТЬ ОБУЧЕНИЕ", title: nextModule.title, description: nextModule.body, tab: "lessons", action: "Перейти к уроку", type: "module", id: nextModule.id };
        } else if (nextAssignment) {
          nextStep = { label: "СЛЕДУЮЩЕЕ ЗАДАНИЕ", title: nextAssignment.title, description: nextAssignment.brief, tab: "tasks", action: "Открыть задание", type: "assignment", id: nextAssignment.id };
        } else if (nextQuiz) {
          nextStep = { label: "ПРОВЕРКА ЗНАНИЙ", title: nextQuiz.title, description: "Короткий тест закрепит материал. Попытки можно повторять.", tab: "tests", action: "Пройти тест", type: "quiz", id: nextQuiz.id };
        } else if (pendingAssignment) {
          nextStep = { label: "РАБОТА НА ПРОВЕРКЕ", title: pendingAssignment.title, description: "Редактор получил вашу работу. Как только появится разбор, он будет здесь.", tab: "tasks", action: "Посмотреть статус", type: "assignment", id: pendingAssignment.id };
        } else if (courseProgressParts().total > 0 && courseProgressParts().done === courseProgressParts().total) {
          nextStep = { label: "ОТЛИЧНАЯ РАБОТА", title: "Все текущие шаги пройдены", description: "Можно перечитать разборы набора или продолжить публиковаться вместе со «Сменой контента».", tab: "feedback", action: "Посмотреть разборы", type: "", id: "" };
        }
        function shortStudioText(value, max) {
          var text = String(value || "").replace(/\s+/g, " ").trim();
          return esc(text.length > max ? text.slice(0, max - 1) + "…" : text);
        }
        var overviewCards = [];
        modules.forEach(function (m) {
          if (overviewCards.length >= 4 || completedModules[m.id]) return;
          overviewCards.push({ kind: "Урок", title: m.title, detail: shortStudioText(m.body, 110), tab: "lessons", type: "module", id: m.id, state: "Не пройден" });
        });
        assignments.forEach(function (a) {
          if (overviewCards.length >= 4) return;
          var current = mine[a.id];
          if (current && current.status !== "returned") return;
          overviewCards.push({ kind: "Задание", title: a.title, detail: shortStudioText(a.brief, 110), tab: "tasks", type: "assignment", id: a.id,
            state: current && current.status === "returned" ? "Нужны правки" : a.dueAt ? "Срок: " + esc(a.dueAt) : "Ждёт вашей работы" });
        });
        quizzes.forEach(function (q) {
          if (overviewCards.length >= 4 || (myQuiz[q.id] && myQuiz[q.id].passed)) return;
          overviewCards.push({ kind: "Тест", title: q.title, detail: "Вопросов: " + q.questions.length + " · зачёт с " + q.passScore + "%", tab: "tests", type: "quiz", id: q.id, state: myQuiz[q.id] ? "Можно пересдать" : "Не начат" });
        });
        if (!overviewCards.length && pendingAssignment) {
          overviewCards.push({ kind: "На проверке", title: pendingAssignment.title, detail: "Работа отправлена редактору. Разбор появится в кабинете.", tab: "tasks", type: "assignment", id: pendingAssignment.id, state: "Ожидайте разбор" });
        }
        var overviewCardsHtml = overviewCards.length
          ? '<div class="school-studio__action-list">' + overviewCards.map(function (item) {
              return '<button class="school-studio__action-card" type="button" data-school-open-tab="' + item.tab + '" data-school-open-type="' + item.type + '" data-school-open-id="' + esc(item.id) + '">' +
                '<span class="school-studio__action-kind">' + esc(item.kind) + '</span><b>' + esc(item.title) + '</b><span>' + item.detail + '</span><small>' + item.state + ' <i aria-hidden="true">→</i></small></button>';
            }).join("") + "</div>"
          : '<div class="school-studio__empty-inline"><b>Пока всё спокойно</b><span>Новые уроки и задания появятся здесь, когда редакция добавит их в программу.</span></div>';
        function upcomingHtml() {
          if (calendarBusy && !calendarEvents.length) return '<p class="school-studio__muted">Подключаем календарь…</p>';
          var todayKey = calendarKey(new Date());
          var upcoming = calendarEvents.filter(function (event) { return calendarEventKey(event) >= todayKey; }).sort(function (a, b) {
            return String(a.startsAt || "").localeCompare(String(b.startsAt || ""));
          }).slice(0, 4);
          if (!upcoming.length) return '<p class="school-studio__muted">Ближайших событий пока нет. Дедлайны и встречи появятся здесь.</p>';
          var typeNames = { lesson: "Урок", meeting: "Встреча", office_hours: "Вопросы и ответы", announcement: "Объявление", deadline: "Дедлайн" };
          return '<div class="school-studio__upcoming-list">' + upcoming.map(function (event) {
            var kind = event.type || "meeting";
            var dateLabel = fmtDate(event.startsAt);
            var timeLabel = kind === "deadline" ? "до конца дня" : fmtTime(event.startsAt);
            return '<article class="school-studio__upcoming"><span><b>' + esc(dateLabel) + '</b><small>' + esc(timeLabel) + '</small></span>' +
              '<div><small>' + esc(typeNames[kind] || "Событие") + '</small><b>' + esc(event.title) + '</b></div></article>';
          }).join("") + "</div>";
        }
        function renderUpcoming() {
          var upcomingHost = $("[data-school-upcoming]", host);
          if (upcomingHost) upcomingHost.innerHTML = upcomingHtml();
        }
        var assignmentsHtml = assignments.length
          ? cards
          : '<div class="school-studio__empty-inline"><b>Заданий пока нет</b><span>Редакция скоро добавит первое задание набора — оно появится здесь.</span></div>';
        var lessonsEmptyHtml = '<div class="school-studio__empty-inline"><b>Материалы готовятся</b><span>Уроки и чек-листы появятся здесь, когда преподаватель добавит их в программу.</span></div>';
        var testsEmptyHtml = '<div class="school-studio__empty-inline"><b>Тестов пока нет</b><span>Проверочные задания появятся здесь после прохождения первых уроков.</span></div>';
        var personalFeedback = assignments.map(function (a) {
          var sub = mine[a.id];
          if (!sub || (!sub.groupNote && !sub.personalNote)) return "";
          return '<article class="school-studio__feedback"><span>' + esc(a.title) + ' · ' + esc(schDate(sub.reviewedAt || sub.createdAt)) + '</span>' +
            (sub.groupNote ? '<p><b>Группе:</b> ' + esc(sub.groupNote) + '</p>' : "") +
            (sub.personalNote ? '<p><b>Лично вам:</b> ' + esc(sub.personalNote) + '</p>' : "") + '</article>';
        }).join("");
        var personalFeedbackHtml = personalFeedback
          ? '<div class="panel school-studio__feedback-panel"><div class="school-studio__panel-head"><div><span class="school-studio__eyebrow">ЛИЧНО ВАМ</span><h3>Разборы ваших работ</h3></div></div>' + personalFeedback + '</div>'
          : '<div class="school-studio__empty-inline"><b>Личных разборов пока нет</b><span>Здесь появятся комментарии редактора к вашим работам.</span></div>';
        var progress = courseProgressParts();
        var profileInitial = studioFirstName.charAt(0).toLocaleUpperCase("ru-RU");
        var navBadges = { lessons: modules.length, tasks: assignments.filter(function (a) { return !mine[a.id] || mine[a.id].status === "returned"; }).length,
          tests: quizzes.filter(function (q) { return !myQuiz[q.id] || !myQuiz[q.id].passed; }).length };
        host.innerHTML =
          '<div class="school-studio" data-school-studio>' +
            '<aside class="school-studio__sidebar"><a class="school-studio__brand" href="/school"><span class="school-studio__mark" aria-hidden="true">С</span><span>СМЕНА<small>МЕДИАШКОЛА</small></span></a>' +
              '<span class="school-studio__nav-label">ТВОЁ ОБУЧЕНИЕ</span><nav class="school-studio__nav" aria-label="Навигация по курсу" role="tablist">' +
                '<button class="school-studio__nav-btn is-active" type="button" role="tab" aria-selected="true" data-school-tab="overview"><span class="school-studio__nav-icon">⌂</span>Обзор</button>' +
                '<button class="school-studio__nav-btn" type="button" role="tab" aria-selected="false" data-school-tab="lessons"><span class="school-studio__nav-icon">▶</span>Уроки<span class="school-studio__count">' + navBadges.lessons + '</span></button>' +
                '<button class="school-studio__nav-btn" type="button" role="tab" aria-selected="false" data-school-tab="tasks"><span class="school-studio__nav-icon">▤</span>Задания' + (navBadges.tasks ? '<span class="school-studio__count">' + navBadges.tasks + '</span>' : '') + '</button>' +
                '<button class="school-studio__nav-btn" type="button" role="tab" aria-selected="false" data-school-tab="tests"><span class="school-studio__nav-icon">✓</span>Тесты' + (navBadges.tests ? '<span class="school-studio__count">' + navBadges.tests + '</span>' : '') + '</button>' +
                '<button class="school-studio__nav-btn" type="button" role="tab" aria-selected="false" data-school-tab="calendar"><span class="school-studio__nav-icon">▦</span>Календарь</button>' +
                '<button class="school-studio__nav-btn" type="button" role="tab" aria-selected="false" data-school-tab="chat"><span class="school-studio__nav-icon">✉</span>Общение</button>' +
                '<button class="school-studio__nav-btn" type="button" role="tab" aria-selected="false" data-school-tab="feedback"><span class="school-studio__nav-icon">↳</span>Разборы</button>' +
              '</nav><div class="school-studio__sidebar-bottom"><a href="/profile"><span class="school-studio__avatar">' + esc(profileInitial) + '</span><span><b>' + esc(studioFirstName) + '</b><small>Личный кабинет</small></span><i aria-hidden="true">→</i></a></div></aside>' +
            '<div class="school-studio__main"><header class="school-studio__top"><span>МЕДИАШКОЛА <i>/</i> КАБИНЕТ УЧЕНИКА</span><div><span class="school-studio__cohort">' + esc(cohort.name) + '</span><a href="/profile">' + esc(studioName) + '</a></div></header>' +
              '<div class="school-studio__content">' +
                '<section class="school-studio__view" id="school-studio-view-overview" data-school-view="overview" role="tabpanel">' +
                  '<div class="school-studio__welcome"><div><span class="school-studio__eyebrow">ЛИЧНЫЙ КАБИНЕТ</span><h1>Привет, ' + esc(studioFirstName) + '!</h1><p>Всё для твоего обучения — в одном месте.</p></div><time>' + esc(studioToday.charAt(0).toLocaleUpperCase("ru-RU") + studioToday.slice(1)) + '</time></div>' +
                  '<section class="school-studio__hero"><div><span class="school-studio__hero-kicker"><i></i>' + esc(nextStep.label) + '</span><h2>' + esc(nextStep.title) + '</h2><p>' + shortStudioText(nextStep.description, 210) + '</p>' +
                    '<button class="school-studio__primary" type="button" data-school-open-tab="' + nextStep.tab + '" data-school-open-type="' + nextStep.type + '" data-school-open-id="' + esc(nextStep.id) + '">' + esc(nextStep.action) + '<span aria-hidden="true">→</span></button></div><span class="school-studio__hero-tag">' + esc(cohort.name) + '</span></section>' +
                  '<div class="school-studio__stats"><div><span>Уроков пройдено</span><b><em data-school-studio-stat="lessons">' + completedLessons + '</em><small> / ' + modules.length + '</small></b></div><div><span>Заданий принято</span><b><em data-school-studio-stat="assignments">' + completedAssignments + '</em><small> / ' + assignments.length + '</small></b></div><div><span>Общий прогресс</span><b><em data-school-studio-stat="percent">' + progress.percent + '</em><small>%</small></b></div></div>' +
                  '<div class="school-studio__overview-grid"><section class="school-studio__overview-panel"><div class="school-studio__panel-head"><div><span class="school-studio__eyebrow">ТВОЙ СЛЕДУЮЩИЙ ШАГ</span><h3>Продолжить курс</h3></div><button class="school-studio__text-link" type="button" data-school-open-tab="lessons">Все уроки →</button></div>' + overviewCardsHtml + '</section>' +
                    '<section class="school-studio__overview-panel school-studio__schedule"><div class="school-studio__panel-head"><div><span class="school-studio__eyebrow">СРОКИ И ВСТРЕЧИ</span><h3>Ближайшие события</h3></div><button class="school-studio__text-link" type="button" data-school-open-tab="calendar">Календарь →</button></div><div data-school-upcoming>' + upcomingHtml() + '</div></section></div>' +
                  '<div class="school-studio__progress-panel"><div><span class="school-studio__eyebrow">ТВОЯ ТРАЕКТОРИЯ</span><h3>Прогресс курса</h3></div>' + courseProgressHtml() + '<p class="school-studio__points">Баланс курса <b data-school-points>' + Number(res.points || 0) + ' баллов</b> · зачтено тестов: <span data-school-passed-quizzes>' + passedQuizzes + '</span> из ' + quizzes.length + '</p></div>' +
                '</section>' +
                '<section class="school-studio__view" id="school-studio-view-lessons" data-school-view="lessons" role="tabpanel" hidden><div class="school-studio__page-head"><span class="school-studio__eyebrow">ПРОГРАММА НАБОРА</span><h2>Уроки и материалы</h2><p>Теория, примеры и чек-листы для практики. Прогресс сохраняется в твоём аккаунте.</p></div>' + (programHtml || lessonsEmptyHtml) + '</section>' +
                '<section class="school-studio__view" id="school-studio-view-tasks" data-school-view="tasks" role="tabpanel" hidden><div class="school-studio__page-head"><span class="school-studio__eyebrow">ПРАКТИКА</span><h2>Задания</h2><p>Сдавай работу, следи за статусом и возвращайся к разбору редактора.</p></div><div data-course-completion-host>' + courseCompletionHtml() + '</div>' + assignmentsHtml + '</section>' +
                '<section class="school-studio__view" id="school-studio-view-tests" data-school-view="tests" role="tabpanel" hidden><div class="school-studio__page-head"><span class="school-studio__eyebrow">ПРОВЕРЬ СЕБЯ</span><h2>Тесты курса</h2><p>Ответы проверяются сервером. Результат и пояснения появятся после отправки.</p></div>' + (quizzesHtml || testsEmptyHtml) + '</section>' +
                '<section class="school-studio__view" id="school-studio-view-calendar" data-school-view="calendar" role="tabpanel" hidden><div class="school-studio__page-head"><span class="school-studio__eyebrow">ПЛАНИРУЙ УЧЁБУ</span><h2>Календарь курса</h2><p>Дедлайны заданий и встречи редакции в одном расписании.</p></div><div data-school-calendar></div></section>' +
                '<section class="school-studio__view" id="school-studio-view-chat" data-school-view="chat" role="tabpanel" hidden><div class="school-studio__page-head"><span class="school-studio__eyebrow">ВМЕСТЕ С НАБОРОМ</span><h2>Общение</h2><p>Задавайте вопросы преподавателям и участникам курса.</p></div><div data-school-chat></div></section>' +
                '<section class="school-studio__view" id="school-studio-view-feedback" data-school-view="feedback" role="tabpanel" hidden><div class="school-studio__page-head"><span class="school-studio__eyebrow">ОБРАТНАЯ СВЯЗЬ</span><h2>Разборы</h2><p>Личные комментарии видны только тебе, групповые — всему набору.</p></div>' + personalFeedbackHtml + groupsHtml + '</section>' +
              '</div></div></div>';
        function switchStudioView(name, targetType, targetId, writeHash) {
          var allowed = ["overview", "lessons", "tasks", "tests", "calendar", "feedback", "chat"];
          if (allowed.indexOf(name) < 0) name = "overview";
          var chatHost = $("[data-school-chat]", host);
          if (name === "chat" && chatHost && !chatHost.hasChildNodes()) mountSchoolChat(chatHost, cohort.id);
          $$("[data-school-view]", host).forEach(function (view) { view.hidden = view.getAttribute("data-school-view") !== name; });
          $$("[data-school-tab]", host).forEach(function (tab) {
            var active = tab.getAttribute("data-school-tab") === name;
            tab.classList.toggle("is-active", active);
            tab.setAttribute("aria-selected", active ? "true" : "false");
          });
          if (writeHash && window.history && window.history.replaceState) {
            try { var url = new URL(window.location.href); url.hash = "course/" + name; window.history.replaceState(null, "", url.pathname + url.search + url.hash); } catch (e) {}
          }
          if (targetType && targetId) {
            var target = $$('[data-school-item="' + targetType + '"]', host).filter(function (item) { return item.getAttribute("data-school-id") === targetId; })[0];
            if (target) {
              if (target.tagName.toLowerCase() === "details") target.open = true;
              target.scrollIntoView({ behavior: "smooth", block: "center" });
            }
          }
        }
        $$("[data-school-tab]", host).forEach(function (tab) {
          tab.addEventListener("click", function () { switchStudioView(tab.getAttribute("data-school-tab"), "", "", true); });
        });
        $$("[data-school-open-tab]", host).forEach(function (button) {
          button.addEventListener("click", function () {
            switchStudioView(button.getAttribute("data-school-open-tab"), button.getAttribute("data-school-open-type"), button.getAttribute("data-school-open-id"), true);
          });
        });
        var hashTab = String(window.location.hash || "").split("/");
        switchStudioView(hashTab[0] === "#course" && hashTab[1] ? hashTab[1].toLowerCase() : "overview", "", "", false);
        loadCalendar();
        $$("[data-module-complete]", host).forEach(function (button) {
          button.addEventListener("click", function () {
            var moduleId = button.getAttribute("data-module-complete");
            var note = host.querySelector('[data-module-note="' + moduleId + '"]');
            var status = host.querySelector('[data-module-status="' + moduleId + '"]');
            button.disabled = true;
            if (note) note.textContent = "Сохраняем прогресс…";
            Store.schoolModuleComplete(moduleId).then(function (result) {
              completedModules[moduleId] = true;
              if (result.awarded) res.points = Number(res.points || 0) + Number(result.awarded || 0);
              button.textContent = "Пройдено ✓";
              button.classList.remove("btn--accent");
              button.classList.add("btn--ghost");
              if (status) status.textContent = "Урок пройден";
              if (note) note.textContent = result.awarded ? "Начислено " + result.awarded + " балла за урок." : "Прогресс сохранён.";
              refreshCourseProgress();
            }, function (err) {
              button.disabled = false;
              if (note) note.textContent = (err && err.message) || "Не удалось сохранить прогресс.";
            });
          });
        });
        $$("[data-course-send]", host).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-course-send");
            var note = host.querySelector('[data-course-note="' + id + '"]');
            var box = btn.closest(".panel");
            var text = ((box.querySelector("[data-course-text]") || {}).value || "").trim();
            var ai = ((box.querySelector("[data-course-ai]") || {}).value || "").trim();
            if (text.length < 40) { if (note) note.textContent = "Работа — минимум 40 символов: опишите её полно."; return; }
            btn.disabled = true;
            if (note) note.textContent = "Отправляем…";
            Store.schoolSubSend(id, text, ai).then(function () {
              drawCourse(host, sec);
            }, function (err) {
              btn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Не отправилось.";
            });
          });
        });

        /* Пройти сданный тест заново: разворачиваем форму. */
        $$("[data-quiz-show]", host).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var panel = btn.closest("[data-quiz]");
            var quizId = panel.getAttribute("data-quiz");
            var q = quizzes.filter(function (x) { return x.id === quizId; })[0];
            if (!q) return;
            var form = document.createElement("div");
            form.setAttribute("data-quiz-form", "");
            form.innerHTML = q.questions.map(function (qs, qi) {
              return '<div class="pcard__section" data-qblock="' + qi + '" style="margin-top:8px"><b>' + (qi + 1) + ". " + esc(qs.text) + "</b>" +
                qs.options.map(function (o, oi) {
                  return '<label style="display:block;margin-top:6px"><label class="chip-sm" style="cursor:pointer">' +
                    '<input type="radio" name="q' + esc(q.id) + "-" + qi + '" data-qopt="' + oi + '"> <span>' + esc(o.text) + "</span></label></label>";
                }).join("") + "</div>";
            }).join("") +
              '<div class="row" style="gap:8px;margin-top:10px"><button class="btn btn--accent btn--sm" type="button" data-quiz-send>Проверить</button>' +
              '<span class="form__note" data-quiz-note></span></div>';
            var resultHost = panel.querySelector("[data-quiz-result]");
            btn.remove();
            if (resultHost) panel.insertBefore(form, resultHost);
            else panel.appendChild(form);
            form.querySelector("[data-quiz-send]").addEventListener("click", function (ev) {
              var sendBtn = ev.currentTarget;
              var note = form.querySelector("[data-quiz-note]");
              var answers = [];
              var answered = 0;
              $$(".pcard__section[data-qblock]", form).forEach(function (block) {
                var qi = Number(block.getAttribute("data-qblock"));
                var picked = block.querySelector("[data-qopt]:checked");
                answers.push({ questionId: q.questions[qi].id, optionIndex: picked ? Number(picked.getAttribute("data-qopt")) : -1 });
                if (picked) answered++;
              });
              if (answered < q.questions.length) { if (note) note.textContent = "Ответьте на все вопросы."; return; }
              sendBtn.disabled = true;
              Store.schoolQuizSubmit(quizId, answers).then(function (resu) {
                form.remove();
                if (resultHost) resultHost.innerHTML = (resu.passed
                  ? '<div class="fill-note fill-note--ok"><b>Зачёт — ' + resu.score + "%</b><p>Баллы за этот тест уже начислены.</p></div>"
                  : '<div class="fill-note" style="border-color:rgba(214,78,58,.4);background:rgba(214,78,58,.06)"><b>Пока не зачёт — ' +
                    resu.score + "% из " + resu.passScore + "%</b><p>Пересдать можно.</p></div>");
              }, function (err) {
                sendBtn.disabled = false;
                if (note) note.textContent = (err && err.message) || "Не проверилось.";
              });
            });
          });
        });

        /* Тест: проверка на сервере, моментальный результат с пояснениями. */
        $$("[data-quiz-send]", host).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var panel = btn.closest("[data-quiz]");
            var quizId = panel.getAttribute("data-quiz");
            var q = quizzes.filter(function (x) { return x.id === quizId; })[0];
            var note = panel.querySelector("[data-quiz-note]");
            var answers = [];
            var answered = 0;
            $$(".pcard__section[data-qblock]", panel).forEach(function (block) {
              var qi = Number(block.getAttribute("data-qblock"));
              var picked = block.querySelector("[data-qopt]:checked");
              answers.push({ questionId: q.questions[qi].id, optionIndex: picked ? Number(picked.getAttribute("data-qopt")) : -1 });
              if (picked) answered++;
            });
            if (answered < q.questions.length) {
              if (note) note.textContent = "Ответьте на все вопросы — пропущенных нет: тест проверяется целиком.";
              return;
            }
            btn.disabled = true;
            if (note) note.textContent = "Проверяем…";
            Store.schoolQuizSubmit(quizId, answers).then(function (resu) {
              myQuiz[quizId] = Object.assign({}, myQuiz[quizId] || {}, { passed: !!resu.passed, score: Number(resu.score || 0), attempt: Number(resu.attempt || 1) });
              if (resu.awarded) res.points = Number(res.points || 0) + Number(resu.awarded || 0);
              refreshCourseProgress();
              var resultHost = panel.querySelector("[data-quiz-result]");
              var form = panel.querySelector("[data-quiz-form]");
              if (form) form.remove();
              var head = resu.passed
                ? '<div class="fill-note fill-note--ok"><b>Зачёт — ' + resu.score + "%</b>" +
                  (resu.awarded ? "<p>Начислено " + resu.awarded + " б. Баллы за тест начисляются один раз.</p>" : "<p>Баллы за этот тест уже начислены ранее.</p>") + "</div>"
                : '<div class="fill-note" style="border-color:rgba(214,78,58,.4);background:rgba(214,78,58,.06)"><b>Пока не зачёт — ' +
                  resu.score + "% из необходимых " + resu.passScore + "%</b>" +
                  "<p>Прочитайте пояснения и пересдайте — попытки не ограничены.</p></div>";
              var rows = q.questions.map(function (qs, i) {
                var d = (resu.detail || [])[i] || {};
                return '<div class="diag__row"><span>' + esc(qs.text) + "</span><b class=\"" + (d.right ? "is-good" : "is-bad") +
                  "\">" + (d.right ? "верно" : "правильный ответ: " +
                    (qs.options[d.correctIndex] ? esc(qs.options[d.correctIndex].text) : "—")) +
                  (d.explanation ? " · " + esc(d.explanation) : "") + "</b></div>";
              }).join("");
              if (resultHost) resultHost.innerHTML = head +
                '<div class="diag" style="margin-top:10px">' + rows + "</div>" +
                (resu.passed ? "" : '<div class="row" style="gap:8px;margin-top:10px"><button class="btn btn--accent btn--sm" type="button" data-quiz-retake>Пересдать</button></div>');
              var retake = panel.querySelector("[data-quiz-retake]");
              if (retake) retake.addEventListener("click", function () {
                drawCourse(host, sec);
              });
            }, function (err) {
              btn.disabled = false;
              if (note) note.textContent = (err && err.message) || "Не проверилось.";
            });
          });
        });
      }, function () {
        host.innerHTML = '<p class="form__note">Сервер не отвечает — обновите страницу позже.</p>';
      });
    }

    function drawRejected(app) {
      return '<div class="fill-note" data-school-state style="border-color:rgba(214,78,58,.4);background:rgba(214,78,58,.06)">' +
        "<b>Заявку вернули</b><p>Основание: " + esc(app.note || "не указано") +
        ". Это не запрет: можно подать заявку снова и рассказать о себе подробнее.</p></div>";
    }

    function setStudentDashboardMode(active) {
      if (document.body) document.body.classList.toggle("school-studio-mode", !!active);
      $$("#main > section").forEach(function (section) {
        if (section.id === "course") section.hidden = !active;
        else section.hidden = !!active;
      });
    }

    var user = Store.currentUser();
    if (!user) {
      setStudentDashboardMode(false);
      if (statusHost) statusHost.innerHTML =
        '<div class="fill-note fill-note--flat"><b>Заявка — после регистрации</b>' +
        "<p>Создайте аккаунт: почта, код из письма, пароль — минута. После входа на этой странице " +
        "появятся статус заявки и форма.</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<a class="btn btn--accent btn--sm" href="/join?next=/school">Создать аккаунт</a>' +
        '<a class="btn btn--ghost btn--sm" href="/join#login">У меня есть аккаунт</a></div></div>';
      if (applyHost) applyHost.innerHTML = "";
      return;
    }

    function load() {
      Store.schoolMine().then(function (res) {
        var app = res.application || null;
        var processing = (Store.consent() || {}).status === "approved";
        var distributionOk = (Store.consent("distribution") || {}).status === "approved";
        var consentsOk = processing && distributionOk;
        var steps = [
          ["Аккаунт создан", true],
          ["Почта подтверждена", !!user.emailVerified],
          ["Оба согласия подписаны", consentsOk],
          ["Заявка подана", !!(app && app.status !== "rejected")],
          ["Решение редакции", !!(app && app.status === "accepted")],
        ];
        var stepsHtml = '<ol class="pcard-steps">' + steps.map(function (s, i) {
          return '<li class="pcard-steps__item' + (s[1] ? " is-done" : "") + '"><span class="pcard-steps__mark">' +
            (s[1] ? ICONS.check : i + 1) + "</span><span>" + esc(s[0]) + "</span></li>";
        }).join("") + "</ol>";
        if (statusHost) {
          statusHost.innerHTML = '<div class="panel" style="padding:20px">' +
            '<div class="panel__head"><h3>Статус заявки</h3>' +
            (app ? '<span class="panel__tag">' + esc(app.status === "accepted" ? "приняты" : app.status === "pending" ? "на проверке" : "требует внимания") + "</span>"
              : '<span class="panel__tag">заявки ещё нет</span>') + "</div>" +
            stepsHtml +
            (!user.emailVerified
              ? '<p class="form__note">Для заявки сначала подтвердите почту: <a href="/profile?confirm=1">ввести код из письма</a>.</p>'
              : !consentsOk ? '<p class="form__note">Для заявки нужны два подписанных согласия — ' +
                '<a href="/profile">подписать в кабинете</a>.</p>' : "") +
            "</div>";
        }
        var courseSec = document.getElementById("course");
        var courseHost = $("[data-school-course]");
        var isSchoolStudent = !!(app && app.status === "accepted");
        setStudentDashboardMode(isSchoolStudent);
        if (courseHost && isSchoolStudent) drawCourse(courseHost, courseSec);
        if (applyHost) {
          if (app && app.status === "accepted") applyHost.innerHTML = drawAccepted(app);
          else if (app && app.status === "pending") applyHost.innerHTML = drawPending(app, "Заявка на рассмотрении");
          else if (!user.emailVerified) applyHost.innerHTML = schoolEmailVerifyHtml();
          else {
            applyHost.innerHTML =
              '<div class="panel" style="padding:20px">' +
              (app && app.status === "rejected" ? drawRejected(app) : "") +
              "<h3>" + (app && app.status === "rejected" ? "Подать заявку снова" : "Заявка в медиашколу") + "</h3>" +
              '<form data-school-form>' +
              '<label style="display:block;margin-bottom:6px">Направление</label>' + chips(app && app.direction) +
              '<div class="field"><label for="sh-mot">Почему именно вы</label>' +
              '<textarea id="sh-mot" name="motivation" rows="4" maxlength="1500" required ' +
              'placeholder="Один материал — свой, школьный или просто для себя. О чём хотите рассказывать и сколько времени готовы уделять"></textarea>' +
              '<p class="field__hint">От 40 символов. Каждую заявку читает редактор.</p></div>' +
              '<div class="row"><button class="btn btn--accent" type="submit">Отправить заявку</button>' +
              '<span class="form__note" data-school-note></span></div></form></div>';
            bindChips(applyHost);
            bindForm(applyHost, $("[data-school-note]", applyHost), function () {
              applyHost.innerHTML = '<div class="fill-note fill-note--ok"><b>Заявка отправлена</b>' +
                "<p>Статус появится в разделе «Мой статус» на этой странице — обновите её через пару секунд.</p></div>";
              setTimeout(load, 1200);
            });
          }
        }
      }, function () {
        if (statusHost) statusHost.innerHTML = '<p class="form__note">Сервер не отвечает — обновите страницу позже.</p>';
        if (applyHost) applyHost.innerHTML = "";
      });
    }
    if (Store.refreshConsent) Store.refreshConsent().catch(function () {});
    load();
  }

  /* Страница /media-school: заявка для вошедших, приглашение для остальных. */
  function initSchool() {
    var cta = document.querySelector(".cta");
    if (!cta) return;
    var section = document.createElement("section");
    section.className = "section wrap";
    section.id = "apply";
    section.setAttribute("data-school-page", "");
    section.innerHTML =
      '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Первый набор</span>' +
      "<h2>Подать заявку</h2>" +
      '<p class="sec-head__text">Нужен аккаунт с подтверждённой почтой и два подписанных согласия — остальное решает ваша мотивация. ' +
      'Заявка, её статус и учёба живут на <a href="/school">отдельной странице медиашколы</a>.</p></div></div>' +
      '<div data-school-host><p class="form__note">Проверяем аккаунт…</p></div>';
    cta.parentNode.insertBefore(section, cta);
    var host = $("[data-school-host]", section);
    var user = Store.currentUser();
    if (!user) {
      host.innerHTML =
        '<div class="fill-note fill-note--flat"><b>Чтобы подать заявку, нужен аккаунт</b>' +
        "<p>Регистрация занимает минуту: почта, код из письма, пароль. " +
        "Вернитесь на эту страницу — форма откроется сама.</p>" +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<a class="btn btn--accent btn--sm" href="/join">Создать аккаунт</a>' +
        '<a class="btn btn--ghost btn--sm" href="/join#login">У меня есть аккаунт</a></div></div>';
      return;
    }
    mountSchoolBlock(host);
  }

  /* Журнал хранит исходные коды, но в интерфейсе показывает понятные действия. */
  function auditActionLabel(action) {
    var labels = {
      "review": "Решение по материалу", "points": "Изменение баллов", "point": "Изменение баллов",
      "card-review": "Решение по пресс-карте", "card-grant": "Выдача пресс-карты",
      "card-print": "Печать пресс-карты редакцией", "card-act-print": "Печать акта передачи",
      "card-dispatch": "Отправка пресс-карты", "card-handover": "Вручение пресс-карты",
      "card-revoke": "Отзыв пресс-карты", "card-extend": "Продление пресс-карты",
      "consent-review": "Проверка согласия", "consent-decide": "Решение по согласию",
      "editorial-create": "Создание редакции", "editorial-review": "Проверка редакции",
      "portfolio-review": "Проверка портфолио", "post-delete": "Удаление материала",
      "remove": "Удаление материала", "site-save": "Изменение сайта", "founders-save": "Изменение команды сайта",
      "authors-show": "Изменение списка авторов", "user-update": "Изменение профиля", "user-access": "Изменение доступа",
      "person-note": "Заметка об участнике", "person-status": "Изменение статуса участника",
      "backup": "Резервная копия", "mail-save": "Настройки почты", "mail-setup": "Настройки почты",
      "change-password": "Смена пароля", "setpass": "Смена пароля редакции", "claim-director": "Назначение директора"
    };
    return labels[action] || action || "Действие";
  }

  function initProfile() {
    var host = $("[data-profile]");
    if (!host) return;
    var user = Store ? Store.currentUser() : null;
    if (!user) {
      window.location.replace("/join?next=write#login");
      return;
    }

    var savedNote = "";

    function render() {
      var user = Store.currentUser();
      var consent = Store.consent();
      var consentStatus = (consent && consent.status) || "none";
      var distribution = Store.consent("distribution");
      var distributionStatus = (distribution && distribution.status) || "none";
      /* Для работы и публикации материалов нужны оба согласия: на обработку
         данных и на распространение указанных автором данных. */
      var canWrite = consentStatus === "approved" && distributionStatus === "approved";
      var published = Store.listPosts({ authorId: user.id, status: "published" });
      var drafts = Store.listPosts({ authorId: user.id, status: "draft" });
      var pending = Store.listPosts({ authorId: user.id, status: "pending" });
      var rejected = Store.listPosts({ authorId: user.id, status: "rejected" });
      var mine = drafts.concat(pending, rejected, published);
      document.title = user.name + " — личный кабинет";

      /* Баллы и пресс-карта приходят с сервера: локальных сумм и ПИНов больше нет. */
      var portfolioItems = Store.portfolio();

      var portfolioRows = portfolioItems.length
        ? portfolioItems
            .map(function (item) {
              var badge =
                item.status === "approved"
                  ? '<span class="status status--pub">одобрено · +' + (item.points || 0) + "</span>"
                  : item.status === "rejected"
                    ? '<span class="status status--rejected">не принято</span>'
                    : '<span class="status status--pending">на рассмотрении</span>';
              var preview = (item.files || [])
                .filter(function (u) { return /\.(jpg|jpeg|png|webp)$/i.test(u); })
                .slice(0, 3)
                .map(function (u) {
                  return '<a class="portfolio-thumb" href="' + esc(u) + '" target="_blank" rel="noopener">' +
                    '<img src="' + esc(u) + '" alt="' + esc(item.title) + '" loading="lazy"></a>';
                })
                .join("");
              return '<div class="portfolio-row"><div class="portfolio-row__main">' +
                '<div class="portfolio-row__top"><b>' + esc(item.title) + "</b>" + badge + "</div>" +
                '<p class="portfolio-row__about">' + esc(item.about) + "</p>" +
                (preview ? '<div class="portfolio-row__files">' + preview + "</div>" : "") +
                (item.note
                  ? '<p class="portfolio-row__note">Основание комиссии: ' + esc(item.note) + "</p>"
                  : "") +
                '<div class="portfolio-row__meta">' +
                (item.publish ? "на странице аккаунта" : "только для баллов") +
                " · " + esc(fmtDate(item.createdAt)) + "</div></div></div>";
            })
            .join("")
        : '<div class="fill-note fill-note--flat"><b>Портфолио пока пустое</b><p>Добавьте работу, ' +
          "которая ещё не публиковалась на сайте: фотосерию, видео, подкаст. Комиссия посмотрит " +
          "и начислит баллы, а вы решите — показывать её на странице аккаунта или оставить " +
          "только для баллов.</p></div>";

      var portfolioBlock =
        '<div class="profile-posts portfolio" style="margin-top:44px">' +
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Портфолио</span>' +
        "<h2>Свои материалы вне сайта</h2>" +
        '<p class="sec-head__text">Работы, которые вы делали раньше: фотосерии, видео, подкасты. ' +
        "Комиссия решает, интересны ли они проекту, и начисляет баллы.</p></div>" +
        '<button class="btn btn--accent btn--sm" type="button" data-portfolio-open>' +
        "Добавить свои материалы</button></div>" +
        '<form class="portfolio-form is-hidden" data-portfolio-form>' +
        '<div class="field"><label for="pf-title">Название работы</label>' +
        '<input id="pf-title" name="title" type="text" maxlength="160" required ' +
        'placeholder="Например: серия о ночных дворах"></div>' +
        '<div class="field"><label for="pf-about">Что это и почему интересно</label>' +
        '<textarea id="pf-about" name="about" rows="4" maxlength="1200" required ' +
        'placeholder="Коротко: тема, где снимали, что получилось"></textarea></div>' +
        '<div class="field"><label for="pf-files">Файлы (до трёх: фото, видео или аудио)</label>' +
        '<input id="pf-files" type="file" accept="image/*,video/*,audio/*" multiple data-portfolio-files>' +
        '<p class="field__hint" data-portfolio-files-note>Файлы хранятся на платформе, до 8 МБ каждый.</p></div>' +
        '<label class="check-line"><input type="checkbox" name="publish" value="1">' +
        "<span>Показать работу на странице моего аккаунта, если комиссия её одобрит</span></label>" +
        '<div class="row"><button class="btn" type="submit">Отправить комиссии</button>' +
        '<span class="form__note" data-portfolio-note></span></div></form>' +
        '<div class="portfolio-list">' + portfolioRows + "</div></div>";

      var pointsBlock =
        '<div class="profile-posts points" style="margin-top:44px" data-profile-points>' +
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Баллы</span>' +
        "<h2>Журнал начислений</h2></div></div>" +
        '<p class="form__note">Загружаем журнал с сервера…</p></div>';

      var STATUS = {
        draft: {
          label: "не выложен · черновик",
          cls: "status--draft",
          hint: "Виден только вам. Нажмите «Отправить на проверку», когда будет готово.",
        },
        pending: {
          label: "не выложен · на проверке",
          cls: "status--pending",
          hint: "Материал у редакции. После одобрения он появится в ленте и на карте региона.",
        },
        rejected: {
          label: "не выложен · нужны правки",
          cls: "status--rejected",
          hint: "Редакция вернула материал с замечанием — исправьте и отправьте снова.",
        },
        published: {
          label: "выложен на сайт",
          cls: "status--pub",
          hint: "Материал опубликован: его видят все посетители сайта.",
        },
      };

      var postRow = function (p) {
        var st = STATUS[p.status] || STATUS.draft;
        var action = "";
        if (p.status === "draft" || p.status === "rejected") {
          action = '<a class="btn btn--sm btn--accent" href="/write?id=' + encodeURIComponent(p.id) + '">Открыть и отправить</a>';
        } else if (p.status === "pending") {
          action = '<span class="post-row__wait">Ждёт редактора</span>';
        } else {
          action = '<a class="btn btn--sm btn--accent" href="/article?id=' +
            encodeURIComponent("u:" + p.id) + '">Открыть на сайте</a>';
        }
        return (
          '<div class="post-row" data-post-status="' + esc(p.status) + '">' +
          '<div class="post-row__main">' +
          '<div class="post-row__meta"><span class="status ' + st.cls + '">' + st.label +
          "</span><span>" + fmtDate(p.updatedAt || p.date) + "</span><span>" + esc(p.format) +
          " · " + esc(regionName(p.region)) + "</span></div>" +
          '<div class="post-row__title">' + esc(p.title) + "</div>" +
          '<div class="post-row__hint">' + esc(st.hint) + "</div>" +
          (p.status === "rejected" && p.reviewNote
            ? '<div class="post-row__note">Замечание редактора: ' + esc(p.reviewNote) + "</div>"
            : "") +
          "</div>" +
          '<div class="post-row__actions">' + action +
          (p.status === "published"
            ? '<a class="btn btn--sm btn--ghost" href="/support">Снять с публикации</a>'
            : p.status === "pending" ? '<a class="btn btn--sm btn--ghost" href="/support">Связаться с редакцией</a>'
            : '<button class="btn btn--sm btn--ghost" type="button" data-delete="' + p.id + '">Удалить</button>') +
          '<span class="form__note" data-delete-note="' + p.id + '"></span>' +
          "</div></div>"
        );
      };

      var teamBlock =
        '<div class="panel panel--team" data-profile-editorial>' +
        '<h3>Редакция</h3><p class="form__note">Загружаем с сервера…</p></div>';

      var cabTabs = [
        ["overview", "Обзор", ICONS.grid],
        ["posts", "Мои материалы", ICONS.doc],
        ["card", "Пресс-карта", ICONS.card],
        ["documents", "Документы", ICONS.doc],
        ["progress", "Баллы и портфолио", ICONS.star],
        ["school", "Медиашкола", ICONS.school],
        ["team", "Редакция и задачи", ICONS.users],
        ["settings", "Профиль и безопасность", ICONS.settings],
      ];

      /* Следующий шаг: кабинет сразу говорит, что делать дальше, а не
         заставляет искать нужную карточку в длинной странице. */
      var nextStep;
      if (!canWrite) {
        nextStep = {
          tone: "wait",
          title: "Подпишите два согласия",
          text: "Согласие на обработку данных и согласие на распространение — оба нужны, " +
            "чтобы редакция могла опубликовать материал с вашим именем.",
          action: '<button class="btn btn--sm btn--accent" type="button" data-cab-go="overview">К документам</button>',
        };
      } else {
        nextStep = {
          tone: "go", title: "Проверяем статус пресс-карты…",
          text: "Данные о карте загружаются с сервера.",
          action: '<button class="btn btn--sm btn--ghost" type="button" data-cab-go="card">Открыть пресс-карту</button>',
        };
      }

      host.innerHTML =
        '<section class="profile-hero cabinet-hero"><div class="wrap">' +
        '<div class="profile-hero__grid">' +
        '<div class="profile-id">' +
        '<button class="profile-ava" type="button" data-avatar-open ' +
        'aria-label="Изменить фотографию профиля">' +
        (user.avatar
          ? '<img src="' + esc(user.avatar) + '" alt="Фото профиля">'
          : '<span class="profile-id__ava">' + esc(Store.initials(user.name)) + "</span>") +
        '<span class="profile-ava__hint">сменить</span></button>' +
        '<input type="file" accept="image/*" data-avatar-input hidden>' +
        (user.avatar
          ? '<button class="profile-ava__clear" type="button" data-avatar-clear>убрать фото</button>'
          : "") +
        "<div><h1>" + esc(user.name) + "</h1>" +
        '<p class="profile-id__role"><span class="status-badge">' + esc(user.access || "Пользователь") +
        "</span>" + esc(user.role) +
        (user.region ? " · " + esc(regionName(user.region)) : "") + "</p>" +
        (user.emailVerified ? '<p class="profile-id__email">✓ Почта подтверждена · ' + esc(user.email) + '</p>' : '') +
        '<p class="profile-id__since">На проекте с ' + fmtDate(user.createdAt) +
        " · сборка " + esc((SC && SC.build) || "—") + "</p></div>" +
        "</div>" +
        '<div class="profile-hero__actions">' +
        (canWrite
          ? '<a class="btn btn--accent" href="/write">Написать материал</a>'
          : '<span class="btn btn--accent is-locked" aria-disabled="true" ' +
            'title="Откроется после того, как редакция примет оба согласия">Написать материал</span>') +
        (Store.can(user, "manage") || Store.can(user, "posts.review")
          ? '<a class="btn btn--ghost" href="/admin">Панель проекта</a>' : "") +
        '<button class="btn btn--ghost" type="button" data-logout>Выйти</button>' +
        "</div></div></div></section>" +

        '<section class="cabinet"><div class="wrap cabinet__in">' +
        '<nav class="cabinet__nav" data-cab-nav role="tablist" aria-label="Разделы кабинета">' +
        cabTabs.map(function (t) {
          return '<button class="cabinet__tab" type="button" role="tab" data-cab-tab="' + t[0] + '" ' +
            'aria-selected="false">' + t[2] + "<span>" + t[1] + "</span></button>";
        }).join("") +
        "</nav>" +
        '<div class="cabinet__main">' +

        /* ---- Обзор ------------------------------------------------------ */
        '<section class="cab-panel" data-cab-panel="overview" role="tabpanel" aria-label="Обзор">' +
        '<div data-email-card style="margin-bottom:18px"></div>' +
        (param("new")
          ? '<div class="welcome"><b>Аккаунт создан.</b> Сначала загрузите оба согласия: на обработку данных и на распространение. ' +
            "После пяти опубликованных материалов можно подать заявку на пресс-карту.</div>"
          : "") +
        '<div class="next-step next-step--' + nextStep.tone + '" data-overview-next>' +
        '<div class="next-step__text"><span class="kicker">Следующий шаг</span>' +
        "<h2>" + esc(nextStep.title) + "</h2><p>" + esc(nextStep.text) + "</p></div>" +
        '<div class="next-step__actions">' + nextStep.action + "</div></div>" +
        '<div class="cab-kpi">' +
        '<button class="cab-kpi__item" type="button" data-cab-go="posts">' +
        "<b>" + published.length + "</b><span>опубликовано</span></button>" +
        '<button class="cab-kpi__item" type="button" data-cab-go="posts">' +
        "<b>" + pending.length + "</b><span>на проверке</span></button>" +
        '<button class="cab-kpi__item" type="button" data-cab-go="posts">' +
        "<b>" + drafts.length + "</b><span>черновиков</span></button>" +
        '<button class="cab-kpi__item" type="button" data-cab-go="card" data-overview-card-kpi>' +
        "<b>—</b><span>статус пресс-карты</span></button>" +
        "</div>" +
        '<div class="cab-activity"><div><span class="kicker">Ваши материалы</span><h2>Работа в цифрах</h2>' +
        '<p>Статусы ваших материалов — без учёта чужих публикаций.</p></div>' +
        [["Опубликовано", published.length], ["На проверке", pending.length], ["Черновики", drafts.length], ["На доработке", rejected.length]].map(function (item) {
          var width = mine.length ? Math.round(item[1] / mine.length * 100) : 0;
          return '<div class="cab-activity__row"><span>' + item[0] + '</span><div class="cab-activity__track" aria-hidden="true"><i style="width:' + width + '%"></i></div><b>' + item[1] + '</b></div>';
        }).join("") + '</div>' +
        (!canWrite ? '<div class="cab-head"><span class="kicker">Документы</span>' +
        "<h2>Согласия на данные</h2>" +
        "<p>Без обоих документов редакция не может публиковать материалы с именем автора.</p></div>" +
        '<div class="cab-consents">' + consentBlockHtml(consentStatus, consent) +
        consentBlockHtml(distributionStatus, distribution, "distribution") + "</div>" : "") +
        "</section>" +

        /* ---- Банк документов и годовое соглашение ----------------------- */
        '<section class="cab-panel" data-cab-panel="documents" role="tabpanel" aria-label="Документы" hidden>' +
        '<div class="cab-head"><span class="kicker">Личный архив</span><h2>Документы и годовое соглашение</h2>' +
        '<p>Выданные PDF, личные вложения, запросы редакции и статус срока участия. ' +
        'Скачать и открыть можно только документы своего аккаунта.</p></div>' +
        '<div data-documents-cabinet><p class="form__note">Загружаем защищённый банк…</p></div>' +
        (canWrite ? '<div class="cab-head"><span class="kicker">Согласия</span><h2>Согласия на данные</h2></div><div class="cab-consents">' +
          consentBlockHtml(consentStatus, consent) + consentBlockHtml(distributionStatus, distribution, "distribution") + '</div>' : '') +
        '</section>' +

        /* ---- Материалы -------------------------------------------------- */
        '<section class="cab-panel" data-cab-panel="posts" role="tabpanel" aria-label="Мои материалы" hidden>' +
        '<div class="cab-head cab-head--row"><div><span class="kicker">Мои материалы</span>' +
        "<h2>Материалы и статусы</h2>" +
        "<p>Выложено на сайт: <b>" + published.length + "</b>. Не выложено: <b>" +
        (mine.length - published.length) + "</b> — черновики, проверка и правки.</p></div>" +
        (canWrite
          ? '<a class="btn btn--sm btn--accent" href="/write">Новый материал</a>'
          : '<span class="btn btn--sm btn--accent is-locked" aria-disabled="true">Новый материал</span>') +
        "</div>" +
        '<div class="cab-filters" data-post-filters>' +
        [["", "Все", mine.length], ["published", "На сайте", published.length],
         ["pending", "На проверке", pending.length], ["draft", "Черновики", drafts.length],
         ["rejected", "Нужны правки", rejected.length]].map(function (f, i) {
          return '<button class="chip-sm' + (i === 0 ? " is-on" : "") + '" type="button" data-post-filter="' +
            f[0] + '">' + f[1] + "<span>" + f[2] + "</span></button>";
        }).join("") +
        "</div>" +
        '<div class="profile-posts" data-post-list>' +
        (mine.length
          ? mine.map(postRow).join("")
          : '<div class="empty"><h3>Пока ничего не опубликовано</h3>' +
            "<p>Начните с простого: история из вашего двора, района или вуза. " +
            "Памятка автору подскажет, с чего начать.</p>" +
            '<div class="empty__actions">' +
            (canWrite
              ? '<a class="btn btn--accent" href="/write">Написать материал</a>'
              : '<span class="btn btn--accent is-locked" aria-disabled="true">Написать материал</span>') +
            '<a class="btn btn--ghost" href="/assets/docs/pamyatka-avtoru.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Памятка автору</a></div></div>') +
        "</div></section>" +

        /* ---- Пресс-карта ------------------------------------------------ */
        '<section class="cab-panel" data-cab-panel="card" role="tabpanel" aria-label="Пресс-карта" hidden>' +
        '<div class="cab-head"><span class="kicker">Пресс-карта автора</span>' +
        "<h2>Карта и заявка</h2>" +
        "<p>Статус, номер и срок действия приходят с сервера. Печатный экземпляр пресс-карты " +
        "изготавливает и выдаёт редакция; статус можно проверить онлайн на странице /verify.</p></div>" +
        '<div data-profile-card><p class="form__note">Загружаем пресс-карту…</p></div>' +
        '<div data-card-app-host></div>' +
        "</section>" +

        /* ---- Баллы и портфолио ------------------------------------------ */
        '<section class="cab-panel" data-cab-panel="progress" role="tabpanel" aria-label="Баллы и портфолио" hidden>' +
        pointsBlock + portfolioBlock + "</section>" +

        /* ---- Медиашкола -------------------------------------------------- */
        '<section class="cab-panel" data-cab-panel="school" role="tabpanel" aria-label="Медиашкола" hidden>' +
        '<div data-school-host></div></section>' +

        /* ---- Редакция и задачи ------------------------------------------ */
        '<section class="cab-panel" data-cab-panel="team" role="tabpanel" aria-label="Редакция и задачи" hidden>' +
        '<div class="cab-head"><span class="kicker">Команда</span><h2>Редакция, вакансии и задачи</h2>' +
        "<p>Своя редакция, заявления в штат и поручения от редакции проекта.</p></div>" +
        '<div class="cab-cols">' + teamBlock + '</div>' +
        '<div data-my-editorial></div>' +
        '<div class="cab-head" style="margin-top:22px"><span class="kicker">Письма редакции</span>' +
        "<h2>Что вам написали</h2>" +
        "<p>Сообщения администрации приходят сюда и на вашу почту.</p></div>" +
        '<div data-inbox></div>' +
        '<div data-hiring-cabinet style="margin-top:18px"></div>' +
        '<div data-tasks-cabinet style="margin-top:18px"></div>' +
        "</section>" +

        /* ---- Профиль и безопасность ------------------------------------- */
        '<section class="cab-panel" data-cab-panel="settings" role="tabpanel" aria-label="Профиль и безопасность" hidden>' +
        '<div class="cab-head"><span class="kicker">Настройки</span><h2>Профиль автора</h2>' +
        "<p>Имя, регион и темы. Почта меняется только через поддержку.</p></div>" +
        '<div class="profile-settings">' +
        '<form class="form" data-profile-form>' +
        '<div class="field"><label for="p-name">Имя</label>' +
        '<input id="p-name" name="name" type="text" value="' + esc(user.name) + '"></div>' +
        '<div class="field"><label>Почта</label><input type="text" value="' +
        esc(user.email) + '" disabled></div>' +
        '<div class="field"><label>Роль</label><input type="text" value="' +
        esc(user.role || "") + '" disabled></div>' +
        '<div class="field"><label for="p-region">Регион</label><select id="p-region" name="region">' +
        '<option value="">Не выбран</option>' + regionOptions(user.region) + "</select></div>" +
        '<div class="field form__full"><label for="p-bio">О себе</label>' +
        '<textarea id="p-bio" name="bio" placeholder="Пара предложений: о чём хотите рассказывать">' +
        esc(user.bio || "") + "</textarea></div>" +
        '<div class="form__full"><h3 class="cab-sub">Смена пароля</h3>' +
        '<div class="pass-change">' +
        '<div class="field"><label for="p-old">Текущий пароль</label>' +
        '<input id="p-old" name="oldPass" type="password" autocomplete="current-password"></div>' +
        '<div class="field"><label for="p-new">Новый пароль</label>' +
        '<input id="p-new" name="newPass" type="password" placeholder="От 8 символов" ' +
        'autocomplete="new-password"></div>' +
        "</div>" +
        '<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px">' +
        '<button class="btn btn--sm btn--ghost" type="button" data-pass-change>Сменить пароль</button>' +
        '<span class="form__note" data-pass-note></span></div></div>' +
        '<div class="form__full"><h3 class="cab-sub">Оформление</h3>' +
        '<p class="form__note" style="margin:0">Цвет и тему меняйте кнопкой палитры в шапке — выбор запоминается.</p></div>' +
        '<div class="form__full row"><button class="btn" type="submit">Сохранить</button>' +
        '<span class="form__note" data-profile-status>' + esc(savedNote) + "</span></div>" +
        "</form></div>" +
        '<details class="cab-extra"><summary>Двухфакторный вход и коды восстановления</summary>' +
        '<div data-twofa-card style="margin-top:12px"></div>' +
        '<div data-recovery-card style="margin-top:12px"></div></details>' +
        '<div data-danger-zone style="margin-top:18px"></div>' +
        "</section>" +

        "</div></div></section>";

      buildCabinetTabs(host, cabTabs);
      bindPostFilters(host);

      initAnimations();
      mountEmailCard(user);
      mountProfileCard();
      mountDocumentsCabinet();
      mountProfilePoints();
      mountProfileEditorial();
      mountCardApplication();
      mountMyEditorial(user);
      warnLocalOnly();
      mountInbox();
      mountHiringCabinet(user);
      mountSchoolApp();
      mountTasksCabinet(user);
      mountTwofaCard(user);
      mountDangerZone(user);
      mountRecoveryCard();
      syncSwatches(readAccent());
      Store.refreshPortfolio();
      Store.refreshConsent().then(function (fresh) {
        var before = (consent && consent.status) || "none";
        var freshDistribution = Store.consent("distribution");
        var changed = (fresh && fresh.status && fresh.status !== before) ||
          (freshDistribution && freshDistribution.status !== distributionStatus);
        if (changed && host.isConnected !== false) render();
      }, function () {
        var note = $('[data-consent-note="processing"]', host);
        if (note) note.textContent = "Не удалось спросить сервер о статусе согласия. Показаны сохранённые данные.";
      });

      var form = $("[data-profile-form]", host);
      if (form) {
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          var d = new FormData(form);
          var btn = form.querySelector('button[type="submit"]');
          var note = $("[data-profile-status]", form);
          if (btn) btn.disabled = true;
          if (note) note.textContent = "Сохраняем…";
          Store.saveProfile({
            name: d.get("name"),
            role: d.get("role"),
            region: d.get("region"),
            bio: d.get("bio"),
          }).then(function (res) {
            if (btn) btn.disabled = false;
            if (res && res.ok === false) {
              savedNote = "";
              if (note) note.textContent = res.error || "Не сохранилось.";
              return;
            }
            savedNote = "Сохранено";
            render();
          });
        });
      }
      var avatarBtn = $("[data-avatar-open]", host);
      var avatarInput = $("[data-avatar-input]", host);
      if (avatarBtn && avatarInput) {
        avatarBtn.addEventListener("click", function () { avatarInput.click(); });
        avatarInput.addEventListener("change", function () {
          var file = avatarInput.files && avatarInput.files[0];
          avatarInput.value = "";
          if (!file) return;
          if (!/^image\//.test(file.type)) {
            window.alert("Нужна фотография: jpg, png или webp.");
            return;
          }
          avatarBtn.classList.add("is-busy");
          avatarToSquare(file)
            .then(function (dataUrl) { return Store.saveProfile({ avatar: dataUrl }); })
            .then(function (res) {
              avatarBtn.classList.remove("is-busy");
              if (res && res.ok === false) {
                window.alert(res.error || "Фото не сохранилось.");
                return;
              }
              render();
            }, function (err) {
              avatarBtn.classList.remove("is-busy");
              window.alert((err && err.message) || "Не удалось загрузить фотографию.");
            });
        });
      }

      var avatarClearBtn = $("[data-avatar-clear]", host);
      if (avatarClearBtn) {
        avatarClearBtn.addEventListener("click", function () {
          if (!window.confirm("Убрать фотографию из профиля?")) return;
          Store.saveProfile({ avatarClear: true }).then(function () { render(); }, function (err) {
            window.alert((err && err.message) || "Не удалось убрать фото.");
          });
        });
      }

      $$("[data-consent-file]", host).forEach(function (consentFile) {
        var kind = consentFile.getAttribute("data-consent-file") || "processing";
        consentFile.addEventListener("change", function () {
          var file = consentFile.files && consentFile.files[0];
          if (!file) return;
          var purposeEl = $('[data-consent-purpose]', host);
          var purpose = kind === "distribution" && purposeEl ? purposeEl.value.trim() : "";
          var noteEl = $('[data-consent-note="' + kind + '"]', host);
          if (noteEl) noteEl.textContent = "Загружаем скан…";
          /* скан уходит прямо в закрытое хранилище вместе с заявкой */
          fileToDataUrl(file)
            .then(function (dataUrl) { return Store.sendConsent(dataUrl, kind, purpose); })
            .then(function () {
              render();
              var fresh = $('[data-consent-note="' + kind + '"]', host);
              if (fresh) fresh.textContent = "Согласие отправлено на проверку.";
            }, function (err) {
              var fresh = $('[data-consent-note="' + kind + '"]', host);
              if (fresh) fresh.textContent = (err && err.message) || "Не удалось отправить согласие.";
            });
        });
      });

      /* «Добавить свои материалы» */
      var pfOpen = $("[data-portfolio-open]", host);
      var pfForm = $("[data-portfolio-form]", host);
      if (pfOpen && pfForm) {
        pfOpen.addEventListener("click", function () {
          pfForm.classList.toggle("is-hidden");
          if (!pfForm.classList.contains("is-hidden")) pfForm.scrollIntoView({ behavior: "smooth", block: "center" });
        });

        pfForm.addEventListener("submit", function (e) {
          e.preventDefault();
          var noteEl = $("[data-portfolio-note]", pfForm);
          var title = pfForm.querySelector('[name="title"]').value.trim();
          var about = pfForm.querySelector('[name="about"]').value.trim();
          var publish = !!pfForm.querySelector('[name="publish"]').checked;
          var input = $("[data-portfolio-files]", pfForm);
          var files = Array.prototype.slice.call((input && input.files) || []).slice(0, 3);

          if (title.length < 5) { noteEl.textContent = "Название — хотя бы пять символов."; return; }
          if (about.length < 30) { noteEl.textContent = "Расскажите о работе: минимум 30 символов."; return; }
          if (!files.length) { noteEl.textContent = "Приложите хотя бы один файл."; return; }

          noteEl.textContent = "Загружаем файлы…";
          files
            .reduce(function (chain, file) {
              return chain.then(function (acc) {
                return fileToDataUrl(file).then(function (dataUrl) {
                  acc.push(dataUrl);
                  return acc;
                });
              });
            }, Promise.resolve([]))
            .then(function (dataUrls) {
              noteEl.textContent = "Отправляем комиссии…";
              return Store.portfolioSend({ title: title, about: about, files: dataUrls, publish: publish });
            })
            .then(function () {
              render();
            }, function (err) {
              noteEl.textContent = (err && err.message) || "Не удалось отправить работу.";
            });
        });
      }

      var passBtn = $("[data-pass-change]", host);
      if (passBtn) {
        passBtn.addEventListener("click", function () {
          var form = $("[data-profile-form]", host);
          var noteEl = $("[data-pass-note]", host);
          var oldPass = form.querySelector('[name="oldPass"]').value;
          var newPass = form.querySelector('[name="newPass"]').value;
          if (newPass.length < 8) {
            noteEl.textContent = "Новый пароль — не короче восьми символов.";
            return;
          }
          passBtn.disabled = true;
          noteEl.textContent = "Меняем пароль…";
          Store.changePassword(oldPass, newPass).then(
            function () {
              passBtn.disabled = false;
              noteEl.textContent = "Пароль изменён. Войдите с новым паролем на других устройствах.";
              form.querySelector('[name="oldPass"]').value = "";
              form.querySelector('[name="newPass"]').value = "";
            },
            function (err) {
              passBtn.disabled = false;
              noteEl.textContent = (err && err.message) || "Не удалось сменить пароль.";
            }
          );
        });
      }

      $$("[data-logout]", host).forEach(function (b) {
        b.addEventListener("click", function () {
          Store.logout();
          window.location.href = "/";
        });
      });

      $$("[data-submit]", host).forEach(function (b) {
        b.addEventListener("click", function () {
          b.disabled = true;
          Store.submitPost(b.getAttribute("data-submit")).then(function (res) {
            b.disabled = false;
            if (!res.ok) {
              window.alert(res.error || "Не удалось отправить материал.");
              return;
            }
            render();
          }, function (err) {
            b.disabled = false;
            window.alert((err && err.message) || "Не удалось отправить материал.");
          });
        });
      });

      $$("[data-delete]", host).forEach(function (b) {
        b.addEventListener("click", function () {
          if (!window.confirm("Удалить материал? Действие необратимо.")) return;
          var id = b.getAttribute("data-delete");
          var note = $('[data-delete-note="' + id + '"]', host);
          b.disabled = true;
          if (note) note.textContent = "Удаляем…";
          Store.deletePost(id).then(function (res) {
            b.disabled = false;
            if (!res || !res.ok) {
              if (note) note.textContent = (res && res.error) || "Не удалось удалить материал.";
              return;
            }
            render();
          }, function (err) {
            b.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не удалось удалить материал.";
          });
        });
      });
    }

    function mountDocumentsCabinet() {
      var box = $("[data-documents-cabinet]", host);
      if (!box || !Store.documentBank) return;
      var requestButtonBusy = false;
      var membershipState = "not_signed";
      var termsReady = false;
      var signReady = false;

      function saveGeneratedFile(file) {
        if (!file || !file.blob) return;
        var url = URL.createObjectURL(file.blob);
        var link = document.createElement("a");
        link.href = url;
        link.download = file.filename || "soglashenie-dlya-pechati.pdf";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }
      function labelDoc(doc) {
        var labels = { authorship: "Справка об авторстве", thanks: "Благодарность", annual_agreement: "Годовое соглашение",
          press_card: "Пресс-карта", school_graduation: "Медиашкола", consent: "Согласие", portfolio: "Портфолио",
          editorial_application: "Заявление в редакцию", other: "Документ" };
        return labels[doc.type] || doc.type || "Документ";
      }
      function labelStatus(status) {
        var labels = { issued: "Доступен", pending_review: "Проверяется редакцией", rejected: "Возвращён редакцией",
          revoked: "Отозван", expired: "Срок истёк", stored_scan: "Личное вложение", draft_form: "Бумажная форма" };
        return labels[status] || status || "Сохранён";
      }
      function renderDocument(doc) {
        var fileActions = "";
        if (doc.fileUrl && doc.integrityStatus !== "integrity_error") {
          var isPdf = doc.mime === "application/pdf" && doc.ext === "pdf";
          fileActions = '<a class="btn btn--sm" href="' + esc(doc.fileUrl) + '" target="_blank" rel="noopener">' +
            (isPdf ? "Открыть / печатать PDF" : "Открыть вложение") + '</a>' +
            (doc.downloadUrl ? '<a class="btn btn--sm btn--ghost" href="' + esc(doc.downloadUrl) + '">Скачать</a>' : "");
        } else if (doc.fileUrl) {
          fileActions = '<span class="form__note is-error">Файл нельзя открыть: контрольная сумма не совпадает.</span>';
        }
        if ((doc.metadata && doc.metadata.memberFileAccess === "editorial_only") || doc.source === "card_record") {
          fileActions += '<span class="form__note">Печатный PDF хранится у редакции; в кабинете доступна онлайн-проверка карты.</span>';
        }
        if (doc.verificationAvailable) {
          var verifyUrl = doc.type === "press_card" && doc.source === "card_record" ? "/verify#verify" : "/verify?type=document#verify";
          fileActions += '<a class="btn btn--sm btn--ghost" href="' + verifyUrl + '">Проверить номер и код</a>';
        }
        var signers = (doc.signers || []).map(function (signer) {
          return (signer.name || "Подписант") + (signer.method ? " · " + signer.method : "");
        }).join("; ");
        return '<article class="doc-vault-card doc-vault-card--member"><div class="doc-vault-card__head"><div>' +
          '<span class="kicker">' + esc(labelDoc(doc)) + '</span><h4>' + esc(doc.title || "Документ") + '</h4></div>' +
          '<span class="status ' + (doc.status === "issued" ? "status--pub" : doc.status === "revoked" || doc.status === "expired" ? "status--rejected" : "status--pending") + '">' +
          esc(labelStatus(doc.status)) + '</span></div>' +
          '<div class="doc-vault-meta">' + esc(doc.filename || doc.docNumber || "Личное вложение") + ' · ' + esc(fmtDate(doc.createdAt)) + '</div>' +
          (doc.expiresAt ? '<p class="doc-vault-meta">Срок действия до: ' + esc(fmtDate(doc.expiresAt)) + '</p>' : "") +
          '<p class="doc-vault-format">Формат: <b>' + esc((doc.metadata && doc.metadata.formatLabel) ||
            (doc.source === "card_record" ? "Запись карты; печатный PDF у редакции" :
              (doc.mime === "application/pdf" && doc.ext === "pdf" ? "PDF" : doc.mime || "не установлен"))) + '</b></p>' +
          (doc.registryNumber ? '<p class="doc-vault-meta">Внутренний номер записи: ' + esc(doc.registryNumber) + '</p>' : "") +
          (doc.docNumber ? '<p class="doc-vault-meta">Номер документа: ' + esc(doc.docNumber) + '</p>' : "") +
          '<p class="doc-vault-meta">Подписание: ' + esc(signers || doc.signatureTypeLabel || "не указано") + '</p>' +
          '<p class="doc-vault-meta">Целостность: ' + esc(doc.integrityStatus === "file_unchanged" ? "совпадает с контрольной суммой" :
            doc.integrityStatus === "integrity_error" ? "ошибка проверки" : doc.integrityStatus || "не проверена") + '</p>' +
          (doc.reviewStatus === "reviewed" ? '<p class="doc-vault-caution">Просмотрено редакцией; это не удостоверяет подлинность внешних подписей или юридическую силу файла.</p>' : "") +
          (doc.reviewNote ? '<p class="doc-vault-note">Комментарий редакции: ' + esc(doc.reviewNote) + '</p>' : "") +
          '<div class="doc-vault-actions">' + fileActions + '</div></article>';
      }
      function renderRequest(request) {
        var labels = { pending: "Ожидает ответа", in_review: "В работе", issued: "Документ готов", rejected: "Отклонена" };
        return '<article class="doc-vault-request doc-vault-request--member"><div class="doc-vault-request__head"><div>' +
          '<span class="kicker">' + esc(request.typeLabel || "Документ") + '</span><p>' + esc(request.purpose || "") + '</p></div>' +
          '<span class="status ' + (request.status === "issued" ? "status--pub" : request.status === "rejected" ? "status--rejected" : "status--pending") + '">' +
          esc(labels[request.status] || request.status || "Ожидает ответа") + '</span></div>' +
          (request.note ? '<p class="doc-vault-note">' + esc(request.note) + '</p>' : "") +
          '<div class="doc-vault-meta">Создана ' + esc(fmtDate(request.createdAt)) + '</div></article>';
      }
      function render(res) {
        var docs = res.documents || [];
        var requests = res.requests || [];
        var membership = res.membershipAgreement || { status: "not_signed", frozen: false };
        var terms = res.agreementTerms || { configured: false, notice: "Утверждённый текст соглашения пока не настроен." };
        var setup = res.signatureSetup || { configured: false, signers: [] };
        membershipState = membership.status || "not_signed";
        termsReady = !!terms.configured;
        signReady = termsReady && !!setup.configured && membershipState !== "active";
        var statusText = membershipState === "active" ? "Действует" : membershipState === "expired" ? "Истёк · аккаунт заморожен" :
          membershipState === "not_signed" ? "Не подписано" : membershipState;
        var membershipLines = '<div class="diag"><div class="diag__row"><span>Статус</span><b>' + esc(statusText) + '</b></div>' +
          (membership.expiresAt ? '<div class="diag__row"><span>' + (membershipState === "expired" ? "Истёк" : "Действует до") +
            '</span><b>' + esc(fmtDate(membership.expiresAt)) + '</b></div>' : "") +
          (membership.startsAt ? '<div class="diag__row"><span>Подписано</span><b>' + esc(fmtDate(membership.startsAt)) + '</b></div>' : "") +
          (membership.termsVersion ? '<div class="diag__row"><span>Версия условий</span><b>' + esc(membership.termsVersion) + '</b></div>' : "") + '</div>';
        var termList = terms.configured && Array.isArray(terms.terms)
          ? '<ol class="doc-agreement-terms">' + terms.terms.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join("") + '</ol>'
          : '<p class="form__note">' + esc(terms.notice || "Утверждённый текст условий не загружен.") + '</p>';
        var signatureNotice = !setup.configured
          ? '<p class="form__note is-error">Подписание отключено: в закрытом хранилище не настроены обе подписи руководителей.</p>' : "";
        var agreementActions = membershipState === "active"
          ? '<p class="form__note">Новое соглашение можно будет подписать после истечения текущего срока. Действующее соглашение доступно в списке документов ниже.</p>'
          : '<label class="check-line doc-agreement-ack"><input type="checkbox" data-agreement-ack ' + (!signReady ? 'disabled' : '') + '>' +
            '<span>Я прочитал(а) условия соглашения и хочу запросить код для подписания.</span></label>' +
            '<div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">' +
            '<button class="btn btn--sm btn--accent" type="button" data-agreement-code ' + (!signReady ? 'disabled' : '') + '>Получить код на почту</button>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-agreement-paper ' + (!termsReady ? 'disabled' : '') + '>Скачать бумажную форму</button>' +
            '</div><form class="doc-agreement-code is-hidden" data-agreement-form>' +
            '<label class="field"><span>Код из письма</span><input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" data-agreement-code-input></label>' +
            '<button class="btn btn--sm btn--accent" type="submit" data-agreement-sign ' + (!signReady ? 'disabled' : '') + '>Подписать соглашение</button>' +
            '</form>';
        var docsHtml = docs.length ? docs.map(renderDocument).join("")
          : '<div class="empty"><h3>Документов пока нет</h3><p>После выдачи или загрузки в банк документы появятся здесь.</p></div>';
        var requestsHtml = requests.length ? requests.map(renderRequest).join("")
          : '<div class="empty"><h3>Запросов пока нет</h3><p>Создайте запрос, если нужен отдельный документ от редакции.</p></div>';
        var requestDisabled = membership.frozen ? "disabled" : "";
        box.innerHTML =
          '<section class="doc-vault-member-section"><div class="doc-vault-section__head"><div><span class="kicker">Срок участия</span><h3>Годовое соглашение</h3></div>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-documents-refresh>Обновить</button></div>' +
          membershipLines + (membership.frozen ? '<p class="doc-freeze-note">Действия аккаунта ограничены по истечении соглашения. Банк и уже выданные документы остаются доступны для чтения; можно подписать новую версию, если утверждённые условия загружены.</p>' : "") +
          '<details class="doc-agreement"><summary>' + esc(terms.title || "Текст соглашения") + (terms.version ? ' · версия ' + esc(terms.version) : "") + '</summary>' +
          termList + (terms.approvedAt ? '<p class="form__note">Утверждено: ' + esc(fmtDate(terms.approvedAt)) + '</p>' : "") + '</details>' +
          signatureNotice + agreementActions +
          '<p class="form__note" data-agreement-status role="status" aria-live="polite">' +
          (terms.configured ? (membershipState === "active" ? "Условия показаны для справки." : "После получения код действует 10 минут.") : "") +
          '</p></section>' +
          '<section class="doc-vault-member-section"><div class="doc-vault-section__head"><div><span class="kicker">Выданные и личные</span><h3>Мои документы</h3></div>' +
          '<span class="form__note">' + docs.length + '</span></div><div class="doc-vault-member-list">' + docsHtml + '</div></section>' +
          '<section class="doc-vault-member-section"><div class="doc-vault-section__head"><div><span class="kicker">Обращения</span><h3>Запросить документ</h3></div></div>' +
          '<form data-doc-request-form><div class="doc-vault-form-grid">' +
          '<label class="field"><span>Вид документа</span><select data-doc-request-type ' + requestDisabled + '>' +
          '<option value="authorship">Справка об авторстве</option><option value="press_card">Документ о пресс-карте</option>' +
          '<option value="school">Справка о медиашколе</option><option value="contract">Соглашение</option><option value="other">Другой документ</option></select></label>' +
          '<label class="field"><span>Для чего нужен</span><textarea rows="3" maxlength="800" minlength="10" required data-doc-request-purpose ' + requestDisabled + '></textarea></label>' +
          '</div><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><button class="btn btn--sm btn--accent" type="submit" ' + requestDisabled + '>Отправить запрос</button>' +
          '<span class="form__note" data-doc-request-status role="status"></span></div></form>' +
          '<div class="doc-vault-member-list" data-doc-request-list>' + requestsHtml + '</div></section>';

        var refresh = $('[data-documents-refresh]', box);
        if (refresh) refresh.addEventListener("click", load);
        var codeBtn = $('[data-agreement-code]', box);
        if (codeBtn) codeBtn.addEventListener("click", function () {
          var ack = $('[data-agreement-ack]', box);
          var note = $('[data-agreement-status]', box);
          if (!termsReady || !setup.configured || membershipState === "active") return;
          if (!ack || !ack.checked) { if (note) note.textContent = "Сначала подтвердите, что прочитали условия."; return; }
          codeBtn.disabled = true;
          if (note) note.textContent = "Отправляем код на подтверждённую почту…";
          Store.annualAgreementCode().then(function (result) {
            codeBtn.disabled = false;
            var form = $('[data-agreement-form]', box);
            if (form) form.classList.remove("is-hidden");
            var input = $('[data-agreement-code-input]', box);
            if (input) input.focus();
            if (note) note.textContent = "Код отправлен на " + (result.email || "вашу почту") + ". Он действует 10 минут.";
          }, function (err) {
            codeBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не удалось запросить код.";
          });
        });
        var agreementForm = $('[data-agreement-form]', box);
        if (agreementForm) agreementForm.addEventListener("submit", function (event) {
          event.preventDefault();
          var input = $('[data-agreement-code-input]', agreementForm);
          var code = input ? (input.value || "").replace(/\D/g, "") : "";
          var note = $('[data-agreement-status]', box);
          var signBtn = $('[data-agreement-sign]', agreementForm);
          if (code.length !== 6) { if (note) note.textContent = "Введите шесть цифр из письма."; return; }
          var acknowledgement = $('[data-agreement-ack]', box);
          if (!acknowledgement || !acknowledgement.checked) { if (note) note.textContent = "Подтвердите, что прочитали текст соглашения."; return; }
          if (!termsReady || !signReady || membershipState === "active") { if (note) note.textContent = "Подписание сейчас недоступно."; return; }
          if (signBtn) signBtn.disabled = true;
          Store.annualAgreementSign(code).then(function (result) {
            if (signBtn) signBtn.disabled = false;
            if (input) input.value = "";
            if (note) note.textContent = "Соглашение " + ((result.document && result.document.docNumber) || "") +
              " подписано и добавлено в банк документов. Обновляем срок участия…";
            if (Store.refreshMe) Store.refreshMe().then(load, load);
            else load();
          }, function (err) {
            if (signBtn) signBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не удалось подписать соглашение.";
          });
        });
        var paperBtn = $('[data-agreement-paper]', box);
        if (paperBtn) paperBtn.addEventListener("click", function () {
          var note = $('[data-agreement-status]', box);
          if (!termsReady) return;
          paperBtn.disabled = true;
          if (note) note.textContent = "Готовим незаполненную бумажную форму…";
          Store.annualAgreementPaper().then(function (file) {
            paperBtn.disabled = false;
            saveGeneratedFile(file);
            if (note) note.textContent = "Скачана бумажная форма. Она не активирует соглашение и не снимает заморозку аккаунта.";
          }, function (err) {
            paperBtn.disabled = false;
            if (note) note.textContent = (err && err.message) || "Бумажная форма недоступна.";
          });
        });
        var requestForm = $('[data-doc-request-form]', box);
        if (requestForm) requestForm.addEventListener("submit", function (event) {
          event.preventDefault();
          var note = $('[data-doc-request-status]', requestForm);
          var type = $('[data-doc-request-type]', requestForm);
          var purpose = $('[data-doc-request-purpose]', requestForm);
          var button = requestForm.querySelector('button[type="submit"]');
          if (membershipState === "expired") { if (note) note.textContent = "Аккаунт заморожен до продления соглашения; новые запросы недоступны."; return; }
          if (purpose.value.trim().length < 10) { if (note) note.textContent = "Опишите назначение документа (не короче 10 символов)."; return; }
          if (button) button.disabled = true;
          if (note) note.textContent = "Отправляем запрос редакции…";
          Store.documentRequestCreate(type.value, purpose.value.trim()).then(function () {
            if (button) button.disabled = false;
            if (note) note.textContent = "Запрос создан. Ответ редакции появится в этом разделе и придёт на почту.";
            requestForm.reset();
            load();
          }, function (err) {
            if (button) button.disabled = false;
            if (note) note.textContent = (err && err.message) || "Не удалось создать запрос.";
          });
        });
      }
      function load() {
        if (requestButtonBusy) return;
        requestButtonBusy = true;
        Store.documentBank(user.id).then(function (res) {
          requestButtonBusy = false;
          render(res);
        }, function (err) {
          requestButtonBusy = false;
          box.innerHTML = '<div class="empty"><h3>Банк не загрузился</h3><p>' +
            esc((err && err.message) || "Проверьте связь и попробуйте ещё раз.") + '</p>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-documents-retry>Повторить</button></div>';
          var retry = $('[data-documents-retry]', box);
          if (retry) retry.addEventListener("click", load);
        });
      }
      load();
    }

    function mountProfileCard() {
      var box = $("[data-profile-card]", host);
      if (!box || !Store.apiCardStatus) return;
      function consentsApproved() {
        return (Store.consent() || {}).status === "approved" && (Store.consent("distribution") || {}).status === "approved";
      }
      function draw(status) {
        var current = status.current || null;
        var st = current ? current.status : "none";
        var next = $("[data-overview-next]", host);
        var kpi = $("[data-overview-card-kpi]", host);
        if (kpi) {
          var kpiLabel = st === "issued" ? "Действует" : st === "pending" ? "На проверке" :
            st === "expired" ? "Истекла" : st === "revoked" ? "Отозвана" : st === "rejected" ? "Возвращена" : "Нет карты";
          kpi.innerHTML = "<b>" + esc(kpiLabel) + "</b><span>пресс-карта</span>";
        }
        if (next && consentsApproved()) {
          var title = "", text = "", action = '<button class="btn btn--sm btn--accent" type="button" data-cab-go="card">Открыть пресс-карту</button>';
          var remaining = Math.max(0, (Number(status.minPosts) || 5) - (Number(status.published) || 0));
          if (st === "issued") {
            title = "Ваша пресс-карта действует";
            text = "Номер и срок действия доступны в разделе «Пресс-карта».";
          } else if (st === "pending") {
            title = "Заявка на пресс-карту рассматривается";
            text = "Редакция сообщит о решении в разделе карты.";
          } else if (!status.canApply) {
            title = "Проверьте статус пресс-карты";
            text = "Подробности доступны в разделе карты.";
          } else if (status.byRole || remaining === 0) {
            title = "Можно подать заявку на пресс-карту";
            text = "Условия и форма заявки — в разделе карты. Решение принимает редакция.";
          } else {
            title = "До подачи заявки осталось " + remaining + " " + plural(remaining, ["публикация", "публикации", "публикаций"]);
            text = "Учитываются только опубликованные материалы; заявку рассматривает редакция.";
            action = '<a class="btn btn--sm btn--accent" href="/write">Написать материал</a>' + action;
          }
          next.innerHTML = '<div class="next-step__text"><span class="kicker">Следующий шаг</span><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p></div><div class="next-step__actions">' + action + '</div>';
        }
        var published = Number(status.published) || 0;
        var need = Number(status.minPosts) || 5;
        var percent = Math.min(100, Math.round((published / need) * 100));
        var head = '<div class="pcard__top"><span class="kicker">Пресс-карта автора</span>' + cardStatusBadge(current || {}) + "</div>";

        /* Экранное превью карты в пропорциях 85,6 × 54 мм. Печатный PDF
           формирует редакция; данные превью приходят только с сервера. */
        var visual =
          '<div class="pcard-visual pcard-visual--' + esc(st) + '" aria-hidden="true">' +
          '<div class="pcard-visual__head">' +
          '<img class="pcard-visual__logo" src="/assets/img/logo.png" alt="" width="120" height="22">' +
          '<span class="pcard-visual__kind">ПРЕСС-КАРТА</span>' +
          "</div>" +
          '<div class="pcard-visual__num">' +
          (st === "issued" && current ? esc(current.number || "") : "СК-····-····") + "</div>" +
          '<div class="pcard-visual__name">' +
          esc((current && current.authorName) || (Store.currentUser() || {}).name || "Автор проекта") + "</div>" +
          '<div class="pcard-visual__foot">' +
          "<span>" + esc(regionName((current && current.authorRegion) || (Store.currentUser() || {}).region) || "регион не указан") + "</span>" +
          "<span>" + (st === "issued" && current ? "до " + esc(fmtDate(current.validUntil)) : "не выдана") + "</span>" +
          "</div>" +
          (st === "issued" ? "" : '<span class="pcard-visual__stamp">образец</span>') +
          "</div>";

        /* Шаги к карте: что уже сделано, а что осталось. */
        var processing = (Store.consent() || {}).status === "approved";
        var distributionOk = (Store.consent("distribution") || {}).status === "approved";
        var steps = [
          ["Оба согласия приняты", processing && distributionOk, "processing"],
          ["Опубликовано " + published + " из " + need, published >= need || !!status.byRole, "posts"],
          ["Заявка подана", st === "pending" || !!(current && (current.approvedAt || current.issuedAt)), "card"],
          ["Заявка одобрена", !!(current && (current.approvedAt || current.issuedAt)), "card"],
          ["Передача зафиксирована", !!(current && (current.handedOverAt || (current.dispatch && current.dispatch.sentAt))), "card"],
        ];
        var stepsHtml =
          '<ol class="pcard-steps">' + steps.map(function (s, i) {
            return '<li class="pcard-steps__item' + (s[1] ? " is-done" : "") + '">' +
              '<span class="pcard-steps__mark">' + (s[1] ? ICONS.check : i + 1) + "</span>" +
              "<span>" + esc(s[0]) + "</span></li>";
          }).join("") + "</ol>";
        var body = "";
        if (st === "issued" && current) {
          body =
            '<div class="pcard__name">' + esc(current.number || "") + "</div>" +
            '<div class="pcard__role">' + esc(current.authorName || "") + " · " +
            esc(regionName(current.authorRegion) || current.authorRegion || "регион не указан") + "</div>" +
            '<div class="pcard__row">' +
            "<span><b>Заявка одобрена</b>" + esc(fmtDate(current.approvedAt || current.issuedAt)) + "</span>" +
            "<span><b>Действует до</b>" + esc(fmtDate(current.validUntil)) + "</span>" +
            "<span><b>Публикаций</b>" + published + "</span>" +
            "</div>" +
            (current.issuePlace ? '<p class="pcard__note">Согласованное место получения: ' + esc(current.issuePlace) + "</p>" : "") +
            (current.handedOverAt
              ? '<p class="pcard__note">Фактически передана лично: ' + esc(fmtDate(current.handedOverAt)) +
                (current.handedOverPlace ? " · " + esc(current.handedOverPlace) : "") + "</p>"
              : current.delivery && current.delivery.method === "personal"
                ? '<p class="pcard__note">Личное вручение редакцией ещё не отмечено.</p>' : "") +
            (current.dispatch && current.dispatch.sentAt
              ? '<p class="pcard__note">Передана почте: ' + esc(fmtDate(current.dispatch.sentAt)) +
                (current.dispatch.tracking ? " · трек-номер " + esc(current.dispatch.tracking) : "") + "</p>"
              : current.dispatch && current.dispatch.tracking && current.delivery && current.delivery.method === "post"
                ? '<p class="pcard__note">Трек-номер: ' + esc(current.dispatch.tracking) + ". Отправка ещё не отмечена.</p>" : "");
        } else if (st === "pending") {
          body = '<p class="pcard__note">Заявка отправлена ' + esc(fmtDate(current.createdAt)) +
            " и ждёт решения редакции. Номер и срок появятся здесь после одобрения.</p>";
        } else {
          var note = st === "expired" ? "Срок действия карты истёк. Можно подать новую заявку."
            : st === "revoked" ? "Карта отозвана редакцией." + (current && current.note ? " Основание: " + esc(current.note) : "")
            : st === "rejected" ? "Заявку вернули." + (current && current.note ? " Основание: " + esc(current.note) : "")
            : status.byRole ? "Вы в команде проекта: карту можно получить по должности."
            : "После " + need + " опубликованных материалов индивидуальный автор может подать заявку на карту. Решение принимает редакция.";
          body =
            '<p class="pcard__note">' + note + "</p>" +
            '<div class="pcard__progress"><b>' + published + " из " + need + "</b>" +
            "<span>опубликовано материалов</span></div>" +
            '<div class="pcard__bar"><i style="width:' + percent + '%"></i></div>' +
            '<ol class="pcard__steps">' +
            "<li>Подпишите оба согласия: на обработку и на распространение данных — без них материалы не публикуются.</li>" +
            "<li>Опубликуйте материалы: черновик и проверка не считаются.</li>" +
            "<li>Подайте заявление ниже — решение принимает редакция.</li>" +
            "</ol>";
        }
        var canVerifyCard = st === "issued" && current && current.number && current.verifyCode;
        var verifyLink = canVerifyCard
          ? '<a class="btn btn--ghost btn--sm" href="' + esc(cardVerifyUrl(current)) +
            '" target="_blank" rel="noopener">Проверить карту онлайн</a>'
          : '<a class="btn btn--ghost btn--sm" href="/verify">Как проверяют карту</a>';
        /* Паспорт карты: показываем всегда — и до выдачи тоже, чтобы было
           видно, что известно редакции, а что появится после решения. */
        var delivery = "не уточнено";
        if (current && current.delivery && current.delivery.method === "post") {
          delivery = "Почтой России" + (current.dispatch && current.dispatch.sentAt
            ? " · отправлена " + esc(fmtDate(current.dispatch.sentAt))
            : " · отправка не отмечена");
          if (current.dispatch && current.dispatch.tracking) delivery += " · трек " + esc(current.dispatch.tracking);
        } else if (current && current.handedOverAt) {
          delivery = "Лично передана " + esc(fmtDate(current.handedOverAt)) +
            (current.handedOverPlace ? " · " + esc(current.handedOverPlace) : "");
        } else if (current && current.delivery && current.delivery.method === "personal") {
          delivery = "Лично · вручение не отмечено" +
            (current.issuePlace ? " · согласовано: " + esc(current.issuePlace) : "");
        } else if (current && current.issuePlace) {
          delivery = "место согласовано: " + esc(current.issuePlace) + " · факт передачи не отмечен";
        }
        var basis = status.byRole ? "должность в редакции"
          : st === "issued" ? "заявка одобрена"
          : st === "pending" ? "заявка на проверке"
          : st === "expired" || st === "revoked" ? "одобрение сохранено в истории"
          : "заявка ещё не подана";
        var dataRows =
          '<dl class="pcard-data">' +
          "<div><dt>Статус</dt><dd>" + esc(cardStatusText(st)) + "</dd></div>" +
          "<div><dt>Номер карты</dt><dd>" + (current && current.number ? esc(current.number) : "— после выдачи") + "</dd></div>" +
          "<div><dt>Владелец</dt><dd>" + esc((current && current.authorName) || (Store.currentUser() || {}).name || "") + "</dd></div>" +
          "<div><dt>Регион</dt><dd>" + esc(regionName((current && current.authorRegion) || (Store.currentUser() || {}).region) || "не указан") + "</dd></div>" +
          "<div><dt>Заявка одобрена</dt><dd>" + (current && (current.approvedAt || current.issuedAt) ? esc(fmtDate(current.approvedAt || current.issuedAt)) : "—") + "</dd></div>" +
          "<div><dt>Фактическая передача</dt><dd>" + (current && (current.handedOverAt || (current.dispatch && current.dispatch.sentAt)) ?
            esc(fmtDate(current.handedOverAt || current.dispatch.sentAt)) : "не отмечена") + "</dd></div>" +
          "<div><dt>Действует до</dt><dd>" + (current && current.validUntil ? esc(fmtDate(current.validUntil)) : "—") + "</dd></div>" +
          "<div><dt>Основание</dt><dd>" + esc(basis) + "</dd></div>" +
          "<div><dt>Получение</dt><dd>" + delivery + "</dd></div>" +
          "</dl>";
        var actNote = canVerifyCard
          ? '<p class="form__note" style="margin-top:10px">Печатную карту и акт передачи оформляет редакция; акт составляется только после фиксации фактического вручения или отправки. ' +
            "В кабинете доступна онлайн-проверка статуса; PDF карты здесь не выдаётся.</p>"
          : "";
        box.innerHTML =
          '<div class="pcard pcard--' + esc(st) + '" data-reveal>' + head +
          '<div class="pcard-layout">' +
          '<div class="pcard-layout__visual">' + visual + (st === "issued" ? "" : stepsHtml) + "</div>" +
          '<div class="pcard-layout__info">' + dataRows + body +
          '<div class="pcard__actions">' + verifyLink +
          (st === "issued" ? "" : '<a class="btn btn--ghost btn--sm" href="#card-application">Заявка и статус</a>') +
          '<a class="btn btn--ghost btn--sm" href="/support">Спросить о карте</a></div>' +
          actNote +
          "</div></div>" +
          '<div class="pcard-faq">' +
          "<h3>Что можно уточнить о пресс-карте</h3>" +
          "<details><summary>Что даёт карта и что она не даёт</summary>" +
          "<p>Карта подтверждает, что вы публикуетесь в проекте «Смена контента», и по договорённости " +
          "с организаторами помогает посещать открытые мероприятия. Она не заменяет удостоверение " +
          "зарегистрированного СМИ и не даёт права требовать доступ на закрытые события.</p></details>" +
          "<details><summary>Как проверяют карту</summary>" +
          "<p>На странице /verify по номеру и коду с оборота: любой человек видит статус карты — " +
          "действует, просрочена или отозвана; также отображаются имя и регион владельца.</p></details>" +
          "<details><summary>Сколько действует и как продлить</summary>" +
          "<p>Карта действует двенадцать месяцев. Продление решает редакция: напишите в поддержку " +
          "за пару недель до конца срока.</p></details>" +
          "<details><summary>Если карту отозвали или вы её потеряли</summary>" +
          "<p>Отзыв происходит только с основанием, которое видно в этом разделе. Потерянную карту " +
          "перевыпускают через поддержку: старая гасится, номер меняется.</p></details>" +
          "</div></div>";
      }
      function failNote(text) {
        var next = $("[data-overview-next]", host);
        if (next && consentsApproved()) next.innerHTML = '<div class="next-step__text"><span class="kicker">Пресс-карта</span><h2>Не удалось загрузить статус</h2><p>Проверьте соединение и откройте раздел карты.</p></div><div class="next-step__actions"><button class="btn btn--sm btn--ghost" type="button" data-cab-go="card">Открыть пресс-карту</button></div>';
        box.innerHTML = '<p class="form__note is-error">' + esc(text) +
          ' <button class="btn btn--sm btn--ghost" type="button" data-card-retry>Повторить</button></p>';
        var retry = $("[data-card-retry]", box);
        if (retry) retry.addEventListener("click", function () { load(); });
      }
      function load() {
        Store.apiCardStatus().then(function (status) {
          if (!status || !status.ok) {
            failNote((status && status.error) || "Не удалось загрузить пресс-карту.");
            return;
          }
          try {
            draw(status);
          } catch (e) {
            failNote("Карта не отрисовалась: " + ((e && e.message) || "сбой интерфейса") + ".");
          }
        }, function (err) {
          failNote((err && err.message) || "Не удалось загрузить пресс-карту.");
        });
        /* если ответ не пришёл за 12 секунд — показываем это словами,
           а не пустым разделом */
        setTimeout(function () {
          if (!box.firstChild) failNote("Сервер не отвечает дольше 12 секунд.");
        }, 12000);
      }
      load();
    }

    function mountProfilePoints() {
      var box = $("[data-profile-points]", host);
      if (!box || !Store.pointsHistory) return;
      function load() {
        Promise.all([Store.pointsHistory(), Store.pointsRules ? Store.pointsRules() : Promise.resolve([])]).then(function (res) {
          var journal = res[0];
          var rules = res[1] || [];
          var labels = {};
          rules.forEach(function (r) { labels[r.key] = r.label || r.key; });
          var entries = journal.entries || [];
          var rows = entries.map(function (e) {
            var delta = Number(e.delta) || 0;
            return "<tr><td>" + esc(fmtDate(e.at)) + "</td><td>" + esc(labels[e.reason] || e.reason || "Операция") +
              (e.note ? "<br><small>" + esc(e.note) + "</small>" : "") + "</td><td>" +
              (delta > 0 ? "+" : "") + delta + "</td><td>" + esc(String(e.balanceAfter != null ? e.balanceAfter : "")) + "</td></tr>";
          }).join("");
          box.innerHTML =
            '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Баллы</span>' +
            "<h2>Журнал начислений</h2></div></div>" +
            '<div class="kpi" style="margin-bottom:18px"><div class="kpi__item"><b class="points__total">' +
            esc(String(journal.balance != null ? journal.balance : 0)) + "</b><span>баллов всего</span></div></div>" +
            '<p class="muted" style="max-width:640px">Баллы начисляет сервер за опубликованные материалы, портфолио и пресс-карту. ' +
            "Здесь видна каждая операция; локального подсчёта в браузере нет.</p>" +
            (rows ? '<table class="points__table"><thead><tr><th>Дата</th><th>Основание</th><th>Баллы</th><th>Баланс</th></tr></thead><tbody>' +
              rows + "</tbody></table>" : '<div class="fill-note fill-note--flat"><b>Начислений пока нет</b><p>Операции появятся после решения редакции.</p></div>');
        }, function (err) {
          box.innerHTML = '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Баллы</span><h2>Журнал начислений</h2></div></div>' +
            '<p class="form__note is-error">' + esc((err && err.message) || "Не удалось загрузить журнал.") +
            ' <button class="btn btn--sm btn--ghost" type="button" data-points-retry>Повторить</button></p>';
          var retry = $("[data-points-retry]", box);
          if (retry) retry.addEventListener("click", load);
        });
      }
      load();
    }

    function mountProfileEditorial() {
      var box = $("[data-profile-editorial]", host);
      if (!box || !Store.editorialMine) return;
      Store.editorialMine().then(function (data) {
        var me = Store.currentUser() || {};
        var ed = data.membership || data.editorial;
        if (ed) {
          box.innerHTML = '<div class="panel__head"><h3>' + esc(ed.name) + '</h3><span class="panel__tag">' +
            (data.editorial && !data.membership ? "вы основатель" : "ваша редакция") + "</span></div>" +
            "<p>" + esc(ed.about || "Редакция проекта.") + "</p>" +
            '<p class="form__note">Регион: ' + esc(regionName(ed.region) || ed.region || "не указан") +
            " · участников: " + esc(String(ed.members || 0)) + "</p>" +
            '<div class="row" style="gap:12px;flex-wrap:wrap"><a class="link-accent" href="/region?r=' + esc(ed.region || me.region || "moskva") + '">Страница редакции →</a>' +
            '<a class="link-accent" href="/editorial-admin?editorial=' + esc(ed.id) + '">Рабочее пространство редакции →</a></div>';
          return;
        }
        var pending = (data.applications || []).filter(function (a) { return a.status === "pending"; })[0];
        box.innerHTML = "<h3>Вы вне редакции</h3>" +
          (pending ? "<p>Заявка в редакцию на рассмотрении. Решение появится в разделе «Моя редакция» ниже.</p>"
            : "<p>Можно писать индивидуально или подать заявление в редакцию своего региона.</p>") +
          '<a class="link-accent" href="/region?r=' + esc(me.region || "moskva") + '">Выбрать редакцию региона →</a>';
      }, function () {
        box.innerHTML = '<h3>Редакция</h3><p class="form__note is-error">Не удалось загрузить редакцию. Обновите страницу.</p>';
      });
    }

    /* --- заявка на пресс-карту: карта выдаётся не сама, а по заявке --------- */
    function mountCardApplication() {
      var old = $("[data-card-app]");
      if (old) old.remove();
      if (!Store.apiCardStatus) return;

      var section = document.createElement("section");
      section.className = "card-app";
      section.setAttribute("data-card-app", "");
      section.id = "card-application";
      section.innerHTML =
        '<div class="sec-head"><div class="sec-head__left"><span class="kicker">Пресс-карта</span>' +
        "<h2>Заявка на карту автора</h2>" +
        '<p class="sec-head__text">Карта не выдаётся автоматически: заявление рассматривает редакция. ' +
        "Статус, номер и срок действия приходят с сервера.</p></div></div>" +
        '<div data-card-body><p class="no-data">Проверяем заявку…</p></div>';
      /* заявка живёт в разделе «Пресс-карта», а не в конце страницы */
      var cardHost = $("[data-card-app-host]", host);
      (cardHost || host).appendChild(section);
      var body = $("[data-card-body]", section);

      function load() {
        Promise.all([Store.apiMyPosts(), Store.apiCardStatus()]).then(function (res) {
          var posts = (res[0] || []).filter(function (p) { return p.status === "published"; });
          var status = res[1];
          if (!status || !status.ok) {
            body.innerHTML = '<p class="form__note is-error">' + esc((status && status.error) || "Не удалось загрузить статус карты.") +
              ' <button class="btn btn--sm btn--ghost" type="button" data-card-app-retry>Повторить</button></p>';
            var retry = $("[data-card-app-retry]", body);
            if (retry) retry.addEventListener("click", load);
            return;
          }
          var current = status.current || null;
          var last = (status.requests || [])[0] || current;
          var byRole = !!status.byRole;
          var need = Number(status.minPosts) || 5;

          if (current && current.status === "issued") {
            section.hidden = true;
            return;
          }
          section.hidden = false;
          if (current && current.status === "pending") {
            body.innerHTML =
              '<div class="panel"><h3>' + (current.status === "issued" ? "Заявка одобрена" : "Заявка отправлена") + "</h3>" +
              (current.status === "issued"
                ? '<p class="presscard__code" style="font-size:1.1rem">' + esc(current.number || "") + "</p>" +
                  "<p>Одобрена " + esc(fmtDate(current.approvedAt || current.issuedAt)) + "; действует до " + esc(fmtDate(current.validUntil)) + ". Фактическую передачу фиксируем отдельно.</p>"
                : "<p>Материалов в заявке: " + (current.posts || []).length + ". Редакция рассмотрит её, статус появится здесь.</p>") +
              (current.issuePlace ? '<p class="form__note">Согласованное место получения: ' + esc(current.issuePlace) + "</p>" : "") +
              (current.handedOverAt
                ? '<p class="form__note">Фактически передана лично: ' + esc(fmtDate(current.handedOverAt)) +
                  (current.handedOverPlace ? " · " + esc(current.handedOverPlace) : "") + "</p>" : "") +
              (current.dispatch && current.dispatch.sentAt
                ? '<p class="form__note">Передана почте: ' + esc(fmtDate(current.dispatch.sentAt)) +
                  (current.dispatch.tracking ? " · трек-номер " + esc(current.dispatch.tracking) : "") + "</p>"
                : current.dispatch && current.dispatch.tracking
                  ? '<p class="form__note">Трек-номер: ' + esc(current.dispatch.tracking) + ". Фактическая отправка ещё не отмечена.</p>" : "") +
              '<p class="form__note">Обновлено: ' + esc(fmtDate(current.decidedAt || current.createdAt)) + "</p></div>";
            return;
          }
          if (!status.canApply) {
            body.innerHTML = '<div class="panel"><p>Новую заявку сейчас подать нельзя. Статус карты: ' +
              esc((current && current.status) || "неизвестно") + ".</p></div>";
            return;
          }

          var head =
            (last && last.status === "rejected"
              ? '<div class="panel" style="margin-bottom:18px"><h3>Заявку вернули</h3><p>' + esc(last.note || "Редакция не указала причину.") + "</p></div>"
              : last && last.status === "expired"
                ? '<div class="panel" style="margin-bottom:18px"><h3>Срок карты истёк</h3><p>Можно подать новую заявку.</p></div>'
                : last && last.status === "revoked"
                  ? '<div class="panel" style="margin-bottom:18px"><h3>Карта отозвана</h3><p>' + esc(last.note || "") + "</p></div>"
                  : "") +
            (byRole
              ? "<p>Вы в команде проекта, поэтому карту можно получить по должности. Опубликовано материалов: <b>" + posts.length + "</b>.</p>"
              : "<p>Опубликовано материалов: <b>" + posts.length + "</b>. Для заявки нужно не меньше " + need + ".</p>");

          if (!byRole && posts.length < need) {
            body.innerHTML = head +
              '<div class="empty"><h3>Нужны опубликованные материалы</h3>' +
              "<p>После проверки редакцией у материала появляется номер, и он войдёт в заявку. Нужно " + need + ", сейчас " + posts.length + ".</p>" +
              '<div class="empty__actions">' +
              (((Store.consent() || {}).status === "approved")
                ? '<a class="btn btn--sm" href="/write">Написать материал</a>'
                : '<span class="btn btn--sm is-locked" aria-disabled="true">Написать материал</span>') +
              "</div></div>";
            return;
          }

          var rows = posts.map(function (p) {
            return '<div class="check-line"><span><b>№ ' + String(p.number || 0).padStart(4, "0") + "</b> · " + esc(p.title) +
              '<small style="display:block;color:var(--muted)">' + esc(regionName(p.region) || "регион не выбран") +
              " · " + esc(fmtDate(p.date)) + "</small></span></div>";
          }).join("");

          body.innerHTML = head +
            '<div class="panel"><div class="stack">' +
            (rows || '<p class="form__note" style="margin:0">Материалов пока нет — заявка уйдёт по должности.</p>') +
            "</div>" +
            '<div class="pcard__section" style="margin-top:18px">' +
            '<div class="field"><label for="card-motivation">Зачем вам пресс-карта</label>' +
            '<textarea id="card-motivation" rows="5" maxlength="2000" data-card-motivation placeholder="Расскажите о работе и о том, как планируете использовать карту"></textarea>' +
            '<p class="form__note">Не менее 30 символов. Редакция может пригласить вас на собеседование; сообщение появится в разделе «Редакция и задачи».</p></div>' +
            '<span class="kicker">Как получить карту</span>' +
            '<label class="check-line"><input type="radio" name="card-method" value="personal" checked data-card-method>' +
            "<span><b>Лично в Москве</b></span></label>" +
            '<label class="check-line"><input type="radio" name="card-method" value="post" data-card-method>' +
            "<span><b>Почтой России</b></span></label>" +
            '<div class="field"><label for="card-fullname">Фамилия и имя полностью</label>' +
            '<input id="card-fullname" type="text" data-card-fullname autocomplete="name"></div>' +
            '<div class="field"><label for="card-phone">Телефон</label>' +
            '<input id="card-phone" type="tel" data-card-phone autocomplete="tel"></div>' +
            '<div data-card-post-fields hidden>' +
            '<div class="field"><label for="card-index">Индекс</label>' +
            '<input id="card-index" type="text" inputmode="numeric" maxlength="6" data-card-index></div>' +
            '<div class="field"><label for="card-address">Адрес</label>' +
            '<input id="card-address" type="text" data-card-address autocomplete="street-address"></div></div>' +
            '<label class="check-line"><input type="checkbox" data-card-agree>' +
            "<span>Согласен на обработку персональных данных для выдачи и отправки карты.</span></label>" +
            '<div class="row" style="margin-top:6px">' +
            '<button class="btn" type="button" data-card-send>Подать заявку</button>' +
            '<span class="form__note" data-card-note></span></div></div></div>';

          var send = $("[data-card-send]", section);
          var note = $("[data-card-note]", section);
          var postFields = $("[data-card-post-fields]", section);
          var motivationEl = $("[data-card-motivation]", section);
          var nameEl = $("[data-card-fullname]", section);
          var phoneEl = $("[data-card-phone]", section);
          var indexEl = $("[data-card-index]", section);
          var addressEl = $("[data-card-address]", section);
          var agreeEl = $("[data-card-agree]", section);
          var me = Store.currentUser();
          if (me && nameEl) nameEl.value = me.name || "";

          function methodNow() {
            var picked = $$("[data-card-method]", section).filter(function (el) { return el.checked; })[0];
            return picked ? picked.value : "personal";
          }
          function syncMethod() { if (postFields) postFields.hidden = methodNow() !== "post"; }
          $$("[data-card-method]", section).forEach(function (el) { el.addEventListener("change", syncMethod); });
          syncMethod();

          send.addEventListener("click", function () {
            var method = methodNow();
            var fullName = (nameEl.value || "").trim();
            var motivation = (motivationEl.value || "").trim();
            var phone = (phoneEl.value || "").trim();
            if (motivation.length < 30) { note.textContent = "Расскажите о мотивации: не менее 30 символов."; return; }
            if (fullName.length < 5) { note.textContent = "Напишите фамилию и имя полностью."; return; }
            if (phone.replace(/[^0-9]/g, "").length < 10) { note.textContent = "Нужен телефон для связи."; return; }
            if (!agreeEl.checked) { note.textContent = "Нужно согласие на обработку данных."; return; }
            if (method === "post") {
              if ((indexEl.value || "").replace(/[^0-9]/g, "").length !== 6) { note.textContent = "Индекс — шесть цифр."; return; }
              if ((addressEl.value || "").trim().length < 12) { note.textContent = "Напишите адрес полностью."; return; }
            }
            send.disabled = true;
            note.textContent = "Отправляем…";
            Store.cardApply({
              delivery: method,
              motivation: motivation,
              fullName: fullName,
              phone: phone,
              index: method === "post" ? indexEl.value : "",
              address: method === "post" ? addressEl.value : "",
              agree: true,
            }).then(function () {
              note.textContent = "Заявка отправлена. Редакция рассмотрит её и обновит статус.";
              render();
            }, function (err) {
              send.disabled = false;
              note.textContent = (err && err.message) || "Не удалось отправить заявку.";
            });
          });
        }, function () {
          body.innerHTML = '<p class="form__note is-error">Нет связи с сервером. <button class="btn btn--sm btn--ghost" type="button" data-card-app-retry>Повторить</button></p>';
          var retry = $("[data-card-app-retry]", body);
          if (retry) retry.addEventListener("click", load);
        });
      }
      load();
    }

    render();

    // статусы материалов, которые ушли в общую приёмную на хостинге
    if (Store.syncMine) {
      Store.syncMine()
        .then(function (ok) {
          if (ok) render();
        })
        .catch(function () {
          /* сервер недоступен — показываем локальные данные */
        });
    }
  }

  /* 13. Редактор материала ================================================= */

  /* Ссылка на онлайн-проверку статуса. Код находится только во фрагменте URL:
     он не уходит в запросе к серверу и не попадает в Referer. */
  function cardVerifyUrl(card) {
    return "/verify#n=" + encodeURIComponent(card.number || "") +
      "&c=" + encodeURIComponent(card.verifyCode || "");
  }

  function cardStatusText(st) {
    return {
      issued: "действует", pending: "заявка на проверке", expired: "срок истёк",
      revoked: "отозвана", rejected: "заявка отклонена", none: "не выдана",
    }[st] || st;
  }

  function downloadCardAct(cardId, btn, noteEl) {
    if (!Store.cardActPdf) return;
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Готовим PDF…";
    if (noteEl) noteEl.textContent = "";
    Store.cardActPdf(cardId).then(function (file) {
      var url = URL.createObjectURL(file.blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      btn.disabled = false;
      btn.textContent = label;
      if (noteEl) noteEl.textContent = "Акт сохранён.";
    }, function (err) {
      btn.disabled = false;
      btn.textContent = label;
      if (noteEl) noteEl.textContent = (err && err.message) || "Не удалось скачать акт.";
    });
  }

  function downloadCardPdf(cardId, btn, noteEl) {
    if (!Store.cardPdf) return;
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Готовим PDF…";
    if (noteEl) noteEl.textContent = "";
    Store.cardPdf(cardId).then(function (file) {
      var url = URL.createObjectURL(file.blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      btn.disabled = false;
      btn.textContent = label;
      if (noteEl) noteEl.textContent = "PDF сохранён.";
    }, function (err) {
      btn.disabled = false;
      btn.textContent = label;
      var message = (err && err.message) || "Не удалось скачать PDF карты.";
      if (noteEl) noteEl.textContent = message;
      else window.alert(message);
    });
  }

  /* 6b. Онлайн-проверка пресс-карты ======================================== */

  function initVerify() {
    var form = $("[data-verify-form]");
    var box = $("[data-verify-result]");
    if (!form || !box || (!Store.cardVerify && !Store.documentVerify)) return;
    var numberEl = $("#verify-number");
    var codeEl = $("#verify-code");
    var kindEl = $("[data-verify-kind]");
    var statusEl = $("[data-verify-status]");
    var submit = $("[data-verify-submit]");
    if (kindEl && param("type") === "document") kindEl.value = "document";

    var STATUS = {
      issued: { label: "Действует", cls: "ok", text: "Карта действует. Данные ниже совпадают с тем, что напечатано на карте." },
      expired: { label: "Срок истёк", cls: "bad", text: "Срок действия карты закончился. Владелец может подать новую заявку в кабинете." },
      revoked: { label: "Отозвана", cls: "bad", text: "Карта отозвана редакцией и больше не подтверждает сотрудничество с проектом." },
      pending: { label: "Заявка на проверке", cls: "wait", text: "Карта ещё не выдана: заявка ждёт решения редакции." },
      rejected: { label: "Отказано", cls: "bad", text: "По заявке на карту отказано, карта не выдавалась." },
    };

    function draw(card) {
      var state = STATUS[card.status] || { label: card.status || "неизвестно", cls: "wait", text: "" };
      var head = '<div class="verify-result verify-result--' + esc(state.cls) + '">' +
        '<div><span class="kicker">Результат проверки карты</span><h2>' + esc(state.label) + "</h2>" +
        "<p>" + esc(state.text) + "</p></div>" +
        '<div class="verify-result__meta">' +
        "<span><b>Номер</b>" + esc(card.number || "") + "</span>" +
        "<span><b>Имя на карте</b>" + esc(card.authorName || "") + "</span>" +
        "<span><b>Регион</b>" + esc(regionName(card.authorRegion) || card.authorRegion || "—") + "</span>" +
        "<span><b>Действует до</b>" + esc(fmtDate(card.validUntil)) + "</span>" +
        (card.revokedAt ? "<span><b>Отозвана</b>" + esc(fmtDate(card.revokedAt)) + "</span>" : "") +
        "</div></div>";
      var note = card.status === "issued"
        ? '<p class="verify-result__notice">Печатный экземпляр пресс-карты оформляет и выдаёт редакция проекта.</p>'
        : "";
      box.hidden = false;
      box.innerHTML = head + note;
    }

    function drawDocument(result) {
      var doc = result.document || {};
      var revoked = result.status === "revoked";
      var expired = result.status === "expired" || (!!doc.expiresAt && Date.parse(doc.expiresAt) < Date.now());
      var invalid = result.valid === false && !revoked && !expired;
      var state = revoked
        ? { label: "Отозван", cls: "bad", text: "Запись о документе найдена, но документ отозван." }
        : expired
          ? { label: "Срок истёк", cls: "bad", text: "Номер и код совпали, контрольная сумма PDF проверена; указанный в документе срок закончился." }
          : invalid
            ? { label: "Не действует", cls: "bad", text: "Запись найдена, но документ не отмечен как действующий." }
            : { label: "Запись подтверждена", cls: "ok", text: "Номер и код совпали; контрольная сумма сохранённого PDF проверена." };
      var html = '<div class="verify-result verify-result--' + state.cls + '">' +
        '<div><span class="kicker">Результат проверки PDF</span><h2>' + esc(state.label) + '</h2><p>' + esc(state.text) + '</p></div>' +
        '<div class="verify-result__meta">' +
        '<span><b>Номер</b>' + esc(doc.number || "") + '</span>' +
        '<span><b>Документ</b>' + esc(doc.title || doc.type || "Документ проекта") + '</span>' +
        (doc.ownerName ? '<span><b>Владелец</b>' + esc(doc.ownerName) + '</span>' : "") +
        (doc.issuedAt ? '<span><b>Создан</b>' + esc(fmtDate(doc.issuedAt)) + '</span>' : "") +
        (doc.expiresAt ? '<span><b>Срок</b>' + esc(fmtDate(doc.expiresAt)) + '</span>' : "") +
        (doc.revokedAt ? '<span><b>Отозван</b>' + esc(fmtDate(doc.revokedAt)) + '</span>' : "") +
        '</div></div>' +
        (doc.revocationReason ? '<p class="verify-result__notice">Основание отзыва: ' + esc(doc.revocationReason) + '</p>' : "") +
        '<p class="verify-result__notice">Эта проверка не удостоверяет внешние подписи, полномочия подписанта или юридическую силу документа.</p>';
      box.hidden = false;
      box.innerHTML = html;
    }

    function check(number, code, kind) {
      var documentMode = kind === "document";
      var verify = documentMode ? Store.documentVerify : Store.cardVerify;
      if (typeof verify !== "function") {
        statusEl.textContent = documentMode ? "Проверка PDF сейчас недоступна." : "Проверка карты сейчас недоступна.";
        return;
      }
      statusEl.textContent = "Проверяем…";
      submit.disabled = true;
      verify(number, code).then(function (res) {
        submit.disabled = false;
        if (!res.found) {
          box.hidden = true;
          box.innerHTML = "";
          statusEl.textContent = res.error || (documentMode ? "Документ не найден." : "Карта не найдена.");
          return;
        }
        statusEl.textContent = "Проверено только что.";
        if (documentMode) drawDocument(res);
        else draw(res.card || {});
      }, function (err) {
        submit.disabled = false;
        box.hidden = true;
        box.innerHTML = "";
        statusEl.textContent = (err && err.message) || "Не удалось проверить документ. Попробуйте ещё раз.";
      });
    }

    if (kindEl) kindEl.addEventListener("change", function () {
      box.hidden = true;
      box.innerHTML = "";
      statusEl.textContent = "";
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var number = (numberEl.value || "").trim();
      var code = (codeEl.value || "").trim();
      var kind = kindEl ? kindEl.value : "card";
      if (!number || !code) {
        statusEl.textContent = kind === "document" ? "Нужны номер документа и код из PDF." : "Нужны номер карты и код с обратной стороны.";
        return;
      }
      check(number, code, kind);
    });

    var hash = window.location.hash.replace(/^#/, "");
    var n = "";
    var c = "";
    hash.split("&").forEach(function (part) {
      var kv = part.split("=");
      try {
        if (kv[0] === "n") n = decodeURIComponent((kv[1] || "").replace(/\+/g, " "));
        if (kv[0] === "c") c = decodeURIComponent((kv[1] || "").replace(/\+/g, " "));
      } catch (e) { /* повреждённый фрагмент не должен ломать страницу */ }
    });
    if (n) numberEl.value = n;
    if (c) codeEl.value = c;
    if (n && c) check(n, c, kindEl ? kindEl.value : "card");
  }

  function initWrite() {
    var host = $("[data-write]");
    if (!host) return;
    var user = Store ? Store.currentUser() : null;
    if (!user) {
      window.location.replace("/join?next=write#login");
      return;
    }

    /* Писать можно только с двумя принятыми согласиями: иначе редактор
       открывается, а отправка ломается на сервере. Честнее не открывать. */
    function consentsOk() {
      var p = (Store.consent && (Store.consent() || {}).status) || "none";
      var d = (Store.consent && (Store.consent("distribution") || {}).status) || "none";
      return p === "approved" && d === "approved";
    }

    function buildEditor() {
    if (Store.refreshConsent) Store.refreshConsent().catch(function () {});

    var editId = param("id");
    var existing = editId ? Store.getPost(editId) : null;
    if (editId && (!existing || existing.authorId !== user.id)) {
      host.innerHTML = '<section class="section wrap"><p>Материал не найден в этом браузере. <a href="/profile#posts">Вернуться к материалам</a></p></section>';
      return;
    }
    if (existing && (existing.status === "published" || existing.status === "pending")) {
      host.innerHTML = '<section class="section wrap"><p>Опубликованный материал или материал на проверке нельзя изменить здесь. <a href="/support">Свяжитесь с редакцией</a>.</p></section>';
      return;
    }

    var topics = SC.topics || [];
    var formats = (SC.formats || []).map(function (f) { return f.name; });

    var media = {
      gallery: (existing && existing.gallery) || [],
      video: (existing && existing.video) || "",
      audio: (existing && existing.audio) || "",
    };

    host.innerHTML =
      '<section class="section wrap">' +
      '<div class="write-head">' +
      '<div><span class="kicker">' + (existing ? "Редактирование" : "Новый материал") + "</span>" +
      "<h1>" + (existing ? "Изменить материал" : "Написать материал") + "</h1>" +
      '<p class="lead">Пишите так, как рассказали бы другу. Черновики и отправка материалов ' +
      "доступны после принятия согласия на обработку и отдельного согласия на распространение.</p></div>" +
      '<div class="write-head__side">' +
      '<a class="btn btn--sm btn--ghost" href="/profile">← В кабинет</a>' +
      "</div></div>" +
      '<form class="write-form" data-write-form>' +
      '<div class="write-main">' +
      '<div class="field"><label for="w-title">Заголовок</label>' +
      '<input id="w-title" name="title" type="text" maxlength="140" placeholder="О чём материал — одной фразой" value="' +
      esc(existing ? existing.title : "") + '" required></div>' +
      '<div class="field"><label for="w-coauthors">Соавторы</label>' +
      '<input id="w-coauthors" name="coauthors" type="text" maxlength="600" placeholder="Имена через запятую" value="' +
      esc(existing && existing.coauthors ? existing.coauthors.join(", ") : "") + '">' +
      '<p class="field__hint">До пяти имён. Укажите их с согласия соавторов; это подпись, а не приглашение в аккаунт.</p></div>' +
      '<div class="field"><label for="w-excerpt">Короткое описание (лид)</label>' +
      '<textarea id="w-excerpt" name="excerpt" maxlength="260" rows="3" placeholder="2–3 предложения, которые объясняют суть">' +
      esc(existing ? existing.excerpt : "") + "</textarea></div>" +
      '<div class="field"><label for="w-body">Текст материала</label>' +
      '<div class="md-toolbar" data-md-toolbar>' +
      '<button type="button" class="md-btn" data-md="paragraph" title="Обычный текст">Обычный текст</button>' +
      '<button type="button" class="md-btn" data-md="bold" title="Жирный — Ctrl+B" aria-label="Жирный"><b>Ж</b></button>' +
      '<button type="button" class="md-btn" data-md="italic" title="Курсив — Ctrl+I" aria-label="Курсив"><i>К</i></button>' +
      '<button type="button" class="md-btn" data-md="quote" title="Цитата — строка с отступом">Цитата</button>' +
      '<button type="button" class="md-btn" data-md="h2" title="Подзаголовок">Подзаголовок</button>' +
      '<button type="button" class="md-btn" data-md="list" title="Список">Список</button>' +
      '<button type="button" class="md-btn" data-md="link" title="Ссылка">Ссылка</button>' +
      "</div>" +
      '<textarea id="w-body" name="body" rows="16" placeholder="Пишите обычным текстом. Кнопки выше добавляют жирный, курсив, цитату, подзаголовок.">' +
      esc(existing ? existing.body.join("\n\n") : "") + "</textarea>" +
      '<p class="field__hint" data-write-hint>Выделите текст, чтобы применить форматирование. Можно переключиться на исходный текст материала.</p></div>' +
      '<div class="write-cover field"><label>Обложка</label>' +
      '<div class="cover-picker">' +
      '<div class="cover-picker__preview" data-cover-preview>' +
      (existing && existing.image
        ? '<img src="' + esc(existing.image) + '" alt="">'
        : '<span class="mono">нет изображения</span>') +
      "</div>" +
      '<div class="cover-picker__ui">' +
      '<label class="btn btn--sm btn--ghost" for="w-file">Загрузить файл</label>' +
      '<input id="w-file" type="file" accept="image/*" class="visually-hidden" data-cover-file>' +
      '<input type="text" name="image" placeholder="…или ссылка на изображение" value="' +
      esc(existing ? existing.image : "") + '" data-cover-url>' +
      '<p class="field__hint">Файл сжимается автоматически. Больше 5 МБ не загружайте.</p>' +
      "</div></div>" +
      '<div class="field"><label for="w-alt">Подпись к обложке</label>' +
      '<input id="w-alt" name="imageAlt" type="text" placeholder="Что на фотографии" value="' +
      esc(existing ? existing.imageAlt : "") + '"></div>' +
      "</div>" +
      '<div class="write-media field"><label>Альбом: остальные фотографии</label>' +
      '<div class="media-grid" data-gallery-grid></div>' +
      '<div class="media-actions">' +
      '<label class="btn btn--sm btn--ghost" for="w-gallery">Добавить фото</label>' +
      '<input id="w-gallery" type="file" accept="image/*" multiple class="visually-hidden" data-gallery-file>' +
      "</div>" +
      '<p class="field__hint">Главное фото — обложка выше. Здесь остальные кадры, до 11 штук. ' +
      "Файлы сжимаются и хранятся на платформе: чужие ссылки и видеохостинги не нужны.</p></div>" +
      '<div class="write-media field"><label>Видео</label>' +
      '<div class="media-slot" data-video-slot></div>' +
      '<div class="media-actions">' +
      '<label class="btn btn--sm btn--ghost" for="w-video">Загрузить видео</label>' +
      '<input id="w-video" type="file" accept="video/mp4,video/webm,video/quicktime" class="visually-hidden" data-video-file>' +
      "</div>" +
      '<label for="w-video-url">Или ссылка на видео</label>' +
      '<input id="w-video-url" type="url" data-video-url placeholder="https://…">' +
      '<p class="field__hint">MP4, WebM или MOV до 6 МБ — либо ссылка на страницу видео. Загрузка заменяет ссылку, ссылка заменяет загруженный файл.</p></div>' +
      '<div class="write-media field"><label>Аудио</label>' +
      '<div class="media-slot" data-audio-slot></div>' +
      '<div class="media-actions">' +
      '<label class="btn btn--sm btn--ghost" for="w-audio">Загрузить аудио</label>' +
      '<input id="w-audio" type="file" accept="audio/mpeg,audio/mp4,audio/ogg,audio/wav" class="visually-hidden" data-audio-file>' +
      "</div>" +
      '<p class="field__hint">MP3, M4A, OGG или WAV, до 6 МБ — для подкастов и интервью.</p></div>' +
      '</div><div class="write-side">' +
      '<div class="write-side__box">' +
      '<div class="field"><label for="w-topic">Тема</label><select id="w-topic" name="topic">' +
      topics.map(function (t) {
        return "<option" + (existing && existing.topic === t ? " selected" : "") + ">" + esc(t) + "</option>";
      }).join("") + "</select></div>" +
      '<div class="field"><label for="w-format">Формат</label><select id="w-format" name="format">' +
      formats.map(function (f) {
        return "<option" + (existing && existing.format === f ? " selected" : "") + ">" + esc(f) + "</option>";
      }).join("") + "</select></div>" +
      '<div class="field"><label for="w-region">Регион</label><select id="w-region" name="region">' +
      '<option value="">Не выбран</option>' +
      regionOptions(existing ? existing.region : user.region) + "</select></div>" +
      "</div>" +
      '<div class="write-side__box">' +
      '<label class="write-policy"><input type="checkbox" name="editorialPolicy"> Подтверждаю: я проверил факты и источники, стремлюсь к достоверности, соблюдаю уважительный тон и права авторов текста, фото и других материалов.</label>' +
      '<div class="write-status" data-write-status role="status"></div>' +
      '<button class="btn btn--block" type="submit" data-action="draft">Сохранить черновик</button>' +
      '<button class="btn btn--accent btn--block" type="submit" data-action="submit">Отправить на проверку</button>' +
      '<p class="form__note">Материал проверит редакция — обычно в течение дня. ' +
      'Публикация возможна после принятия обоих согласий: на обработку и распространение данных.</p>' +
      "</div>" +
      '<div class="write-side__box write-side__box--muted">' +
      "<h3>Перед публикацией</h3><ul class=\"check-list\">" +
      "<li>Проверьте факты и имена</li>" +
      "<li>Спросите героев о согласии</li>" +
      "<li>Укажите автора фотографии</li>" +
      '<li><a href="/assets/docs/pamyatka-avtoru.pdf?v=2026-11-12-3" target="_blank" rel="noopener">Памятка автору (PDF)</a></li>' +
      "</ul></div>" +
      "</div></form></section>";

    var form = $("[data-write-form]", host);
    var statusEl = $("[data-write-status]", host);
    var preview = $("[data-cover-preview]", host);
    var fileInput = $("[data-cover-file]", host);
    var urlInput = $("[data-cover-url]", host);
    var action = "draft";
    var bodyEl = $("#w-body", host);
    var toolbar = $("[data-md-toolbar]", host);

    function wrapSelection(mark, hint) {
      var start = bodyEl.selectionStart;
      var end = bodyEl.selectionEnd;
      var value = bodyEl.value;
      var sel = value.slice(start, end) || hint;
      bodyEl.value = value.slice(0, start) + mark + sel + mark + value.slice(end);
      focusBody();
      bodyEl.selectionStart = start + mark.length;
      bodyEl.selectionEnd = start + mark.length + sel.length;
    }

    function prefixLine(prefix, hint) {
      var value = bodyEl.value;
      var pos = bodyEl.selectionStart;
      var lineStart = value.lastIndexOf("\n", pos - 1) + 1;
      var lineEnd = value.indexOf("\n", pos);
      if (lineEnd === -1) lineEnd = value.length;
      var line = value.slice(lineStart, lineEnd);
      var already = line.indexOf(prefix) === 0;
      var next = already ? line.slice(prefix.length) : prefix + (line || hint);
      bodyEl.value = value.slice(0, lineStart) + next + value.slice(lineEnd);
      focusBody();
      bodyEl.selectionStart = bodyEl.selectionEnd = lineStart + next.length;
    }

    function sizeBody() {
      if (!bodyEl) return;
      bodyEl.style.height = "auto";
      bodyEl.style.height = Math.max(360, bodyEl.scrollHeight) + "px";
    }
    function focusBody() {
      try { bodyEl.focus({ preventScroll: true }); } catch (e) { bodyEl.focus(); }
    }
    var richEditor = window.SmenaRichEditor && window.SmenaRichEditor.mount(bodyEl, toolbar, statusEl);
    if (!richEditor && toolbar) {
      var plainButton = $('[data-md="paragraph"]', toolbar);
      if (plainButton) plainButton.hidden = true;
      var hint = $('[data-write-hint]', host);
      if (hint) hint.textContent = "В этом браузере доступен исходный текст: кнопки добавляют символы форматирования.";
      toolbar.addEventListener("mousedown", function (e) { if (e.target.closest("[data-md]")) e.preventDefault(); });
      toolbar.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-md]");
        if (!btn) return;
        e.preventDefault();
        var kind = btn.getAttribute("data-md");
        if (kind === "bold") wrapSelection("**", "жирный текст");
        if (kind === "italic") wrapSelection("*", "курсив");
        if (kind === "quote") prefixLine("> ", "текст цитаты");
        if (kind === "h2") prefixLine("## ", "подзаголовок");
        if (kind === "list") prefixLine("- ", "пункт списка");
        if (kind === "link") {
          var start = bodyEl.selectionStart;
          var end = bodyEl.selectionEnd;
          var value = bodyEl.value;
          var text = value.slice(start, end) || "текст ссылки";
          var ins = "[" + text + "](https://)";
          bodyEl.value = value.slice(0, start) + ins + value.slice(end);
          focusBody();
          var linkStart = start + text.length + 3;
          bodyEl.selectionStart = linkStart;
          bodyEl.selectionEnd = linkStart + 8;
        }
        sizeBody();
      });
    }

    if (bodyEl && !richEditor) {
      sizeBody();
      bodyEl.addEventListener("input", sizeBody);
      bodyEl.addEventListener("keydown", function (e) {
        if (!(e.ctrlKey || e.metaKey)) return;
        if (e.key === "b" || e.key === "B") {
          e.preventDefault();
          wrapSelection("**", "жирный текст");
        }
        if (e.key === "i" || e.key === "I") {
          e.preventDefault();
          wrapSelection("*", "курсив");
        }
        sizeBody();
      });
    }

    function setStatus(text, isError) {
      statusEl.textContent = text || "";
      statusEl.className = "write-status" + (isError ? " is-error" : text ? " is-ok" : "");
    }

    if (urlInput) {
      urlInput.addEventListener("input", function () {
        var v = urlInput.value.trim();
        preview.innerHTML = v ? '<img src="' + esc(v) + '" alt="">' : '<span class="mono">нет изображения</span>';
      });
    }

    if (fileInput) {
      fileInput.addEventListener("change", function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        setStatus("Загружаем обложку…");
        Store.uploadMedia(file)
          .catch(function () {
            return new Promise(function (resolve) { resizeImage(file, resolve); });
          })
          .then(function (url) {
            urlInput.value = url;
            preview.innerHTML = '<img src="' + url + '" alt="">';
            setStatus("Обложка загружена");
          }, function (err) {
            setStatus((err && err.message) || "Не удалось загрузить обложку.", true);
          });
      });
    }

    /* альбом, видео и аудио: всё грузим на платформу */
    var galleryGrid = $("[data-gallery-grid]", form);
    var videoSlot = $("[data-video-slot]", form);
    var videoUrl = $("[data-video-url]", form);
    var audioSlot = $("[data-audio-slot]", form);

    function drawGallery() {
      if (!galleryGrid) return;
      galleryGrid.innerHTML = media.gallery.length
        ? media.gallery
            .map(function (url, i) {
              return '<figure class="media-thumb"><img src="' + esc(url) + '" alt="Фото ' + (i + 2) + '">' +
                '<button type="button" data-gallery-remove="' + i + '" aria-label="Убрать фото">×</button></figure>';
            })
            .join("")
        : '<p class="media-empty">Фотографий в альбоме пока нет.</p>';
      $$("[data-gallery-remove]", galleryGrid).forEach(function (b) {
        b.addEventListener("click", function () {
          media.gallery.splice(Number(b.getAttribute("data-gallery-remove")), 1);
          drawGallery();
        });
      });
    }

    function drawSlot(kind, host) {
      if (!host) return;
      var url = media[kind];
      if (!url) {
        host.innerHTML = '<p class="media-empty">Файл не выбран.</p>';
        return;
      }
      host.innerHTML =
        (kind === "video" ? articleVideo(url)
          : '<audio controls preload="metadata" src="' + esc(url) + '"></audio>') +
        '<button class="btn btn--sm btn--ghost" type="button" data-' + kind + '-remove>Убрать</button>';
      var rm = host.querySelector("[data-" + kind + "-remove]");
      if (rm) {
        rm.addEventListener("click", function () {
          media[kind] = "";
          if (kind === "video" && videoUrl) videoUrl.value = "";
          drawSlot(kind, host);
        });
      }
    }

    if (videoUrl && /^https?:\/\//i.test(media.video)) videoUrl.value = media.video;
    drawGallery();
    drawSlot("video", videoSlot);
    drawSlot("audio", audioSlot);

    var galleryInput = $("[data-gallery-file]", form);
    if (galleryInput) {
      galleryInput.addEventListener("change", function () {
        var files = Array.prototype.slice.call(galleryInput.files || []);
        if (!files.length) return;
        var room = 11 - media.gallery.length;
        if (room <= 0) {
          setStatus("В альбоме уже 11 фото — больше не влезет.", true);
          return;
        }
        setStatus("Загружаем фотографии…");
        files.slice(0, room).reduce(function (chain, file) {
          return chain.then(function () {
            return Store.uploadMedia(file).then(function (url) {
              media.gallery.push(url);
              drawGallery();
            });
          });
        }, Promise.resolve()).then(function () {
          galleryInput.value = "";
          setStatus("Фотографии добавлены в альбом");
        }, function (err) {
          galleryInput.value = "";
          setStatus((err && err.message) || "Не удалось загрузить фотографии.", true);
        });
      });
    }

    function bindSingle(kind, selector, slot) {
      var input = $(selector, form);
      if (!input) return;
      input.addEventListener("change", function () {
        var file = input.files && input.files[0];
        if (!file) return;
        setStatus("Загружаем файл…");
        Store.uploadMedia(file).then(function (url) {
          media[kind] = url;
          if (kind === "video" && videoUrl) videoUrl.value = "";
          drawSlot(kind, slot);
          input.value = "";
          setStatus(kind === "video" ? "Видео готово" : "Аудио готово");
        }, function (err) {
          input.value = "";
          setStatus((err && err.message) || "Не удалось загрузить файл.", true);
        });
      });
    }

    bindSingle("video", "[data-video-file]", videoSlot);
    if (videoUrl) videoUrl.addEventListener("change", function () {
      var value = videoUrl.value.trim();
      if (value && !/^https?:\/\/[^\s"'<>]+$/i.test(value)) { setStatus("Ссылка на видео должна начинаться с http:// или https://.", true); return; }
      if (value) media.video = value;
      else if (/^https?:\/\//i.test(media.video)) media.video = "";
      drawSlot("video", videoSlot);
    });
    bindSingle("audio", "[data-audio-file]", audioSlot);

    $$("[data-action]", form).forEach(function (b) {
      b.addEventListener("click", function () { action = b.getAttribute("data-action"); });
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (richEditor && !richEditor.sync()) return;
      var d = new FormData(form);
      var title = String(d.get("title") || "").trim();
      var excerpt = String(d.get("excerpt") || "").trim();
      var coauthors = String(d.get("coauthors") || "").split(",").map(function (name) { return name.trim(); }).filter(Boolean);
      if (coauthors.length > 5 || coauthors.some(function (name) { return name.length > 120; })) return setStatus("Укажите не более пяти имён соавторов, каждое — до 120 символов.", true);
      var body = String(d.get("body") || "").trim();
      var region = String(d.get("region") || "");
      var videoLink = videoUrl ? videoUrl.value.trim() : "";
      if (videoLink && !/^https?:\/\/[^\s"'<>]+$/i.test(videoLink)) return setStatus("Ссылка на видео должна начинаться с http:// или https://.", true);
      if (videoLink) media.video = videoLink;

      var consentState = Store.consent();
      if (!consentState || consentState.status !== "approved") {
        return setStatus(
          "Черновики, файлы и отправка материалов закрыты, пока комиссия не проверит согласие " +
          "на обработку персональных данных. Скачать форму и загрузить скан можно в личном кабинете.",
          true
        );
      }
      if (action === "submit") {
        if (!d.get("editorialPolicy")) return setStatus("Перед отправкой подтвердите соблюдение редакционной политики.", true);
        if (title.length < 8) return setStatus("Заголовок слишком короткий — минимум 8 символов.", true);
        if (excerpt.length < 20) return setStatus("Добавьте короткое описание: 20+ символов.", true);
        if (body.length < 200) return setStatus("Текст пока короткий: нужно хотя бы 200 символов.", true);
        if (!region) return setStatus("Выберите регион — он нужен для карты и ленты.", true);
      } else if (!title) {
        return setStatus("Чтобы сохранить черновик, нужен хотя бы заголовок.", true);
      }

      var res = Store.savePost(
        {
          title: title,
          excerpt: excerpt,
          body: body,
          coauthors: coauthors,
          topic: d.get("topic"),
          format: d.get("format"),
          region: region,
          image: String(d.get("image") || ""),
          imageAlt: String(d.get("imageAlt") || ""),
          gallery: media.gallery.slice(),
          video: media.video,
          audio: media.audio,
          status: "draft",
        },
        existing ? existing.id : null
      );

      if (!res.ok) return setStatus(res.error || "Не удалось сохранить.", true);

      if (action === "submit") {
        var buttons = $$("button[type=submit]", form);
        buttons.forEach(function (b) { b.disabled = true; });
        setStatus("Отправляем материал редакции…");
        Store.submitPost(res.post.id).then(function (sent) {
          buttons.forEach(function (b) { b.disabled = false; });
          if (!sent.ok) return setStatus(sent.error || "Не удалось отправить материал.", true);
          setStatus(sent.message || "Материал отправлен на проверку.");
          setTimeout(function () { window.location.href = "/profile"; }, 600);
        }, function (err) {
          buttons.forEach(function (b) { b.disabled = false; });
          setStatus((err && err.message) || "Не удалось отправить материал.", true);
        });
      } else {
        setStatus("Черновик сохранён");
        if (!existing) {
          existing = res.post;
          window.history.replaceState({}, "", "/write?id=" + res.post.id);
        }
      }
    });
    }

    if (consentsOk()) {
      buildEditor();
      return;
    }
    host.innerHTML =
      '<section class="section wrap"><div class="write-gate fill-note">' +
      "<b>Сначала — два подписанных согласия</b>" +
      "<p>Редактор откроется после принятого согласия на обработку персональных данных " +
      "и согласия на распространение. Без этих документов редакция не может публиковать " +
      "материалы с именем автора: так требует закон о персональных данных.</p>" +
      '<div class="row" style="gap:10px;flex-wrap:wrap">' +
      '<a class="btn btn--accent" href="/profile">Подписать в кабинете</a>' +
      '<a class="btn btn--ghost" href="/docs">Как это работает</a></div>' +
      '<p class="form__note" data-write-gate-note>Проверяем статус согласий…</p></div></section>';
    if (Store.refreshConsent) {
      Store.refreshConsent().then(function () {
        if (consentsOk()) { buildEditor(); return; }
        var note = $("[data-write-gate-note]", host);
        if (note) note.textContent =
          "Согласия пока не приняты: редакция проверяет сканы. Как только оба будут приняты, откройте эту страницу снова.";
      }, function () {
        var note = $("[data-write-gate-note]", host);
        if (note) note.textContent =
          "Не удалось спросить сервер о согласиях. Откройте кабинет — там виден статус документов.";
      });
    }
  }

  function resizeImage(file, cb) {
    var reader = new FileReader();
    reader.onload = function (e) {
      var img = new Image();
      img.onload = function () {
        var max = 1280;
        var w = img.width;
        var h = img.height;
        if (w > max) {
          h = Math.round((h * max) / w);
          w = max;
        }
        var canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        try {
          cb(canvas.toDataURL("image/jpeg", 0.72));
        } catch (err) {
          cb(e.target.result);
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  /* 14. Прочее ============================================================= */

  /* страница основателей: карточки с фото и раскрытием */
  function initFoundersPage() {
    var host = $("[data-founders-page]");
    if (!host) return;
    var list = (SC.founders || []).map(founderWithText).filter(function (f) {
      return f && String(f.name || "").trim();
    });
    if (!list.length) {
      host.innerHTML = '<div class="no-data">Данные основателей появятся здесь.</div>';
      return;
    }

    function initials(name) {
      return Store ? Store.initials(name) : String(name || "").slice(0, 2).toUpperCase();
    }

    host.innerHTML = list
      .map(function (f, i) {
        var photo = f.photo
          ? '<img class="founder__photo founder__photo--main" src="' + esc(f.photo) + '" alt="' + esc(f.name) + '">'
          : '<span class="founder__photo founder__photo--mono">' + esc(initials(f.name)) + "</span>";
        var alt = f.photoAlt
          ? '<img class="founder__photo founder__photo--alt" src="' + esc(f.photoAlt) + '" alt="">'
          : "";
        var bio = f.bio
          ? String(f.bio).split(/\n{2,}/).map(function (par) {
              return '<p class="founder__bio">' + esc(par.trim()) + "</p>";
            }).join("")
          : '<p class="founder__bio">' +
            "Основатель проекта «Смена контента»: молодёжного медиасообщества с редакциями, " +
            "медиашколой и картой регионов.</p>";
        return (
          '<article class="founder founder--page" id="' + esc(f.id || "f" + i) + '">' +
          '<div class="founder__photos">' + photo + alt + "</div>" +
          '<div class="founder__body">' +
          "<h2>" + esc(f.name) + "</h2>" +
          '<p class="founder__role">' + esc(f.role || "Основатель") +
          (f.city ? " · " + esc(f.city) : "") + "</p>" +
          bio +
          '<dl class="founder__facts">' +
          (f.city ? "<div><dt>Город</dt><dd>" + esc(f.city) + "</dd></div>" : "") +
          (f.role ? "<div><dt>Роль</dt><dd>" + esc(f.role) + "</dd></div>" : "") +
          (f.since ? "<div><dt>На проекте с</dt><dd>" + esc(f.since) + "</dd></div>" : "") +
          "</dl>" +
          "</div></article>"
        );
      })
      .join("");
  }

  /* партнёры: блок появляется, только когда партнёр добавлен */
  function initPartners() {
    var host = $("[data-partners]");
    var section = $("[data-partners-section]");
    if (!host || !section) return;
    var list = (SC.partners || []).filter(function (p) {
      return p && String(p.name || "").trim();
    });
    if (!list.length) return;
    section.hidden = false;
    host.innerHTML = list
      .map(function (p) {
        var inner =
          (p.logo
            ? '<img class="partner__logo" src="' + esc(p.logo) + '" alt="' + esc(p.name) + '" loading="lazy">'
            : p.mark
              ? '<div class="partner__mark" aria-hidden="true">' + esc(p.mark) + "</div>"
              : "") +
          '<div class="partner__body">' + (p.mark ? "" : "<h3>" + esc(p.name) + "</h3>") +
          (p.about ? "<p>" + esc(p.about) + "</p>" : "") +
          (p.url ? '<span class="partner__link">' + esc(p.url.replace(/^https?:\/\//, "")) + "</span>" : "") +
          "</div>";
        return p.url
          ? '<a class="partner" href="' + esc(p.url) + '" target="_blank" rel="noopener" title="' +
              esc(p.name) + '">' + inner + "</a>"
          : '<div class="partner" title="' + esc(p.name) + '">' + inner + "</div>";
      })
      .join("");
  }

  /* основатели на странице «О проекте»: две фотографии и раскрытие */
  function initFounders() {
    var host = $("[data-founders]");
    var section = $("[data-founders-section]");
    if (!host || !section) return;

    var list = (SC.founders || []).map(founderWithText).filter(function (f) {
      return f && String(f.name || "").trim();
    });
    if (!list.length) return;
    section.hidden = false;

    host.innerHTML = list
      .map(function (f, i) {
        var main = f.photo
          ? '<img class="founder__photo founder__photo--main" src="' + esc(f.photo) + '" alt="' + esc(f.name) + '" loading="lazy">'
          : '<span class="founder__photo founder__photo--mono">' +
            esc(Store.initials(f.name)) + "</span>";
        var alt = f.photoAlt
          ? '<img class="founder__photo founder__photo--alt" src="' + esc(f.photoAlt) + '" alt="" loading="lazy">'
          : "";
        return (
          '<article class="founder" data-founder="' + i + '" tabindex="0" role="button" aria-expanded="false">' +
          '<div class="founder__photos">' + main + alt + "</div>" +
          '<div class="founder__body"><h3>' + esc(f.name) + "</h3>" +
          '<p class="founder__role">' + esc(f.role || "Основатель") +
          (f.city ? " · " + esc(f.city) : "") + "</p></div>" +
          /* в карточке на главной — только первый абзац, целиком биография на /founders */
          '<div class="founder__more"><p>' +
          (esc(String(f.bio || "").split(/\n{2,}/)[0].trim()) || "Основатель проекта «Смена контента».") +
          '</p><a class="founder__link" href="/founders#' + esc(f.id || "") + '">Подробнее →</a></div>' +
          "</article>"
        );
      })
      .join("");

    $$("[data-founder]", host).forEach(function (card) {
      function toggle() {
        var open = card.classList.toggle("is-open");
        card.setAttribute("aria-expanded", open ? "true" : "false");
      }
      card.addEventListener("click", toggle);
      card.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle();
        }
      });
    });
  }

  function initPageBits() {
    $$("[data-brand-name]").forEach(function (el) { el.textContent = SC.brand.name; });
    $$("[data-brand-email]").forEach(function (el) {
      var mail = contactEmail();
      if (mail) {
        el.textContent = mail;
        el.setAttribute("href", "mailto:" + mail);
      } else {
        el.textContent = "Написать в поддержку";
        el.setAttribute("href", "/support");
        el.classList.remove("is-pending");
      }
    });
    $$("[data-total-articles]").forEach(function (el) {
      el.textContent = allArticles().length;
    });
    $$("[data-total-regions]").forEach(function (el) {
      el.textContent = (MAP.regions || []).length;
    });
    $$("[data-year]").forEach(function (el) { el.textContent = SC.brand.year; });

    // ссылки на редактор для незарегистрированных ведут на регистрацию
    if (Store && !Store.currentUser()) {
      $$('a[href="/write"]').forEach(function (a) {
        if (!a.hasAttribute("data-keep")) {
          a.setAttribute("href", "/join?next=write");
        }
      });
    }
  }

  /* Основатели: текст лежит в data.js, фотографии и город — на сервере.
     Опрашиваем сервер на любой странице, где есть блок основателей,
     и перерисовываем оба варианта карточек. */
  function refreshFounders() {
    var hasBlock = $("[data-founders]") || $("[data-founders-page]");
    if (!hasBlock || !Store || !Store.founders) return;
    Store.founders().then(function (list) {
      if (!list || !list.length) return;
      SC.founders = list;
      initFounders();
      initFoundersPage();
    }, function () {});
  }

  /* Экранная диагностика: если интерфейс упал, человек видит причину и может
     одним нажатием сбросить сохранённые данные сайта — вместо немого «сломано».
     Панель ?debug=1 показывает сборку, наличие входа и ответ сервера. */
  function showErrorBanner(title, detail, opts) {
    opts = opts || {};
    if (document.getElementById("smena-error-banner")) return;
    var bar = document.createElement("div");
    bar.id = "smena-error-banner";
    bar.setAttribute("data-no-i18n", "");
    bar.innerHTML =
      '<div class="errbar__text"><b>' + esc(title) + "</b>" +
      (detail ? '<span class="errbar__detail">' + esc(String(detail).slice(0, 300)) + "</span>" : "") +
      "</div>" +
      '<div class="errbar__actions"></div>';
    var actions = bar.querySelector(".errbar__actions");
    function addButton(label, fn, accent) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn--sm" + (accent ? " btn--accent" : " btn--ghost");
      b.textContent = label;
      b.addEventListener("click", fn);
      actions.appendChild(b);
    }
    if (opts.href) {
      var link = document.createElement("a");
      link.className = "btn btn--sm btn--accent";
      link.href = opts.href;
      link.textContent = opts.hrefLabel || "Продолжить";
      actions.appendChild(link);
    }
    addButton("Сбросить сохранённые данные сайта", function () {
      try {
        var stale = [];
        for (var i = 0; i < window.localStorage.length; i++) {
          var k = window.localStorage.key(i);
          if (k && k.indexOf("smena_") === 0) stale.push(k);
        }
        stale.forEach(function (k) { window.localStorage.removeItem(k); });
      } catch (e) {}
      window.location.reload();
    });
    addButton("Перезагрузить", function () { window.location.reload(); });
    addButton("Скрыть", function () { bar.remove(); });
    document.body.appendChild(bar);
  }

  function showSessionBanner() {
    if (document.getElementById("smena-error-banner")) return;
    showErrorBanner(
      "Ваш вход устарел — нужен повторный вход",
      "Аккаунт цел, но сервер просит войти заново: так устроена защита. " +
        "Нажмите «Войти заново» и введите почту с паролем — данные на месте.",
      { href: "/join#login", hrefLabel: "Войти заново" }
    );
  }

  function initDebugPanel() {
    if (!/[?&]debug=1/.test(window.location.search)) return;
    var panel = document.createElement("div");
    panel.id = "smena-debug";
    panel.setAttribute("data-no-i18n", "");
    panel.innerHTML = '<b>Диагностика · сборка ' + esc((SC && SC.build) || "?") + "</b>" +
      '<div data-debug-lines>собираем…</div>';
    document.body.appendChild(panel);
    var lines = panel.querySelector("[data-debug-lines]");
    var token = Store && Store.hasToken && Store.hasToken() ? "есть" : "нет";
    var cached = Store && Store.currentUser ? Store.currentUser() : null;
    var html = "<div>токен: " + esc(token) + "</div>" +
      "<div>кэш пользователя: " +
      (cached ? esc(cached.name || "?") + " · " + esc(cached.access || "Пользователь") : "нет") + "</div>" +
      "<div>окно: " + window.innerWidth + "px · сетка панели: " +
      (function () {
        var l = document.querySelector(".admin-layout");
        return l ? Math.round(l.getBoundingClientRect().width) + "px" : "—";
      })() + " · контент: " +
      (function () {
        var p = document.querySelector(".admin-panels");
        return p ? Math.round(p.getBoundingClientRect().width) + "px" : "—";
      })() + "</div>";
    lines.innerHTML = html;
    if (token === "есть") {
      var t = "";
      try { t = window.localStorage.getItem("smena_token_v1") || ""; } catch (e) {}
      window.fetch("/api/index.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "me", token: t }),
      }).then(function (r) { return r.json(); }).then(function (res) {
        var div = document.createElement("div");
        div.textContent = "сервер (me): " + (res && res.ok
          ? "ok, " + ((res.user && res.user.access) || "")
          : "код " + ((res && res.code) || "?") + " · " + ((res && res.error) || ""));
        lines.appendChild(div);
      }, function () {
        var div = document.createElement("div");
        div.textContent = "сервер (me): нет связи";
        lines.appendChild(div);
      });
    }
  }

  function boot() {
    initTheme();
    initAccent();
    initOnboard();
    initAnchorNav();
    initFounders();
    initPartners();
    mountHeader();
    mountFooter();
    mountSearch();
    initPageBits();
    applySiteState();

    /* Каждая страница изолирована: сбой одной не глушит остальные,
       а причина остаётся на экране — её можно прислать в поддержку. */
    function safePage(name, fn) {
      try {
        fn();
      } catch (e) {
        showErrorBanner("Страница «" + name + "» не открылась: сбой интерфейса",
          (e && e.message) || String(e));
        if (window.console && console.error) console.error(e);
      }
    }

    var page = document.body.getAttribute("data-page");
    if (page === "home") safePage("Главная", initHome);
    if (page === "news") safePage("Лента", initNews);
    if (page === "article") safePage("Материал", initArticle);
    if (page === "region") safePage("Регион", initRegion);
    if (page === "auth") safePage("Регистрация", initAuth);
    if (page === "profile") safePage("Кабинет", initProfile);
    if (page === "write") safePage("Редактор", initWrite);
    if (page === "docs") safePage("Документы", initDocs);
    if (page === "school") safePage("Медиашкола", initSchool);
    if (page === "school-hub") safePage("Медиашкола: кабинет", initSchoolHub);
    if (page === "admin") safePage("Панель", initAdmin);
    if (page === "founders") {
      /* карточки показываем сразу из данных проекта, а после ответа сервера
         дополняем их фотографиями и городом: иначе при медленном сервере
         блок пустой, пока не придёт ответ */
      safePage("Основатели", initFoundersPage);
    }
    if (page === "support") safePage("Поддержка", initSupport);
    if (page === "verify") safePage("Проверка карты", initVerify);

    initDebugPanel();
    refreshFounders();
    initAnimations();
    initHeroParallax();
  }

  /* страницы ждут короткой проверки сервера: так материалы, одобренные
     редакцией, появляются в ленте сразу при загрузке страницы */
  window.addEventListener("smena:unauthorized", function () {
    showSessionBanner();
  });
  window.addEventListener("error", function (e) {
    if (e && e.message && !/Script error/i.test(e.message)) {
      showErrorBanner("Сбой интерфейса", e.message);
    }
  });
  window.addEventListener("unhandledrejection", function (e) {
    var r = e && e.reason;
    var msg = r && (r.message || r.error) ? String(r.message || r.error) : "";
    if (msg && !/Сервер недоступен|Нет связи/.test(msg)) {
      showErrorBanner("Сбой интерфейса", msg);
    }
  });

  var started = false;
  function start() {
    if (started) return;
    started = true;
    boot();
  }

  function afterServer() {
    try {
      if (Store && Store.ready && typeof Store.ready.then === "function") {
        Store.ready.then(start, start);
        setTimeout(start, 3000);
        return;
      }
    } catch (e) {
      /* пусто */
    }
    start();
  }

  /* основатели не ждут проверки сервера: карточки видны сразу,
     фото и город подтянутся, когда ответит сервер */
  if (document.body && document.body.getAttribute("data-page") === "founders") {
    initFoundersPage();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", afterServer);
  } else {
    afterServer();
  }
})();
