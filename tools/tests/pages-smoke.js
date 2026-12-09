/* Дымовой прогон страниц: собираем HTML со вставленными скриптами и гоняем
   в jsdom. Так видно ошибки, из-за которых страница остаётся пустой.
   Запуск: node tools/tests/pages-smoke.js */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..", "..");
/* jsdom не умеет часть браузерных API (навигация, canvas, matchMedia).
   Такие сообщения — артефакт стенда, а не ошибка страницы: их отсекаем,
   иначе на «дым» уходят настоящие ошибки. */
const ARTIFACT = /Not implemented/i;
/* Страницы со своим каркасом: у них нет шапки и подвала сайта — это норма. */
const standalone = ["poisk/index.html"];

const pages = ["index.html", "profile/index.html", "admin/index.html", "editorial-admin/index.html", "write/index.html", "join/index.html", "news/index.html", "poisk/index.html", "docs/index.html", "media-school/index.html", "school/index.html", "press-card/index.html", "about/index.html", "partners/index.html", "founders/index.html", "verify/index.html"];

function htmlFiles(dir, prefix) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    const rel = path.join(prefix, entry.name);
    if (entry.isDirectory()) out.push(...htmlFiles(full, rel));
    else if (/\.html?$/i.test(entry.name)) out.push({ full, rel });
  }
  return out;
}

/* каждая страница с папкой обязана иметь короткий адрес в .htaccess — иначе 403 */
const htaccess = fs.readFileSync(path.join(ROOT, ".htaccess"), "utf8");
const robots = fs.readFileSync(path.join(ROOT, "robots.txt"), "utf8");
const apiHtaccess = fs.readFileSync(path.join(ROOT, "api/.htaccess"), "utf8");
const privateDataHtaccess = fs.readFileSync(path.join(ROOT, "api/data/.htaccess"), "utf8");
const backupSource = fs.readFileSync(path.join(ROOT, "api/lib/backup.php"), "utf8");

function inline(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/g, "")
    .replace(/<script src="([^"]+)"[^>]*><\/script>/g, (m, src) => {
      const clean = src.split("?")[0];
      const file = path.join(ROOT, clean);
      if (!fs.existsSync(file)) return "";
      return "<script>\n" + fs.readFileSync(file, "utf8") + "\n</script>";
    });
}

(async () => {
  let bad = 0;
  const robotsBlocksPrivate = /^\s*Disallow:\s*\/(?:admin|profile|write)(?:\.html|\/|$)/im.test(robots);
  if (robotsBlocksPrivate) { bad++; console.log("  FAIL robots.txt: закрытые страницы запрещены к обходу, поисковик не увидит noindex"); }
  else console.log("  ok   robots.txt: noindex-страницы доступны для обхода роботом");

  const privateDataDenied = /Require all denied/.test(privateDataHtaccess) && /Deny from all/.test(privateDataHtaccess);
  if (!privateDataDenied) { bad++; console.log("  FAIL api/data: прямой HTTP-доступ к локальным данным не закрыт"); }
  else console.log("  ok   api/data: локальное хранилище закрыто .htaccess");
  const apiDataFallbackDenied = /RewriteRule\s+\^data\(\?:\/\|\$\)\s+-\s+\[F,L\]/.test(apiHtaccess);
  if (!apiDataFallbackDenied) { bad++; console.log("  FAIL api/.htaccess: fallback api/data не запрещён целиком"); }
  else console.log("  ok   api/.htaccess: fallback api/data запрещён даже без дочернего .htaccess");
  const cronRouteDenied = /<Files\s+["']cleanup-support\.php["']>[\s\S]*?Require all denied[\s\S]*?Deny from all[\s\S]*?<\/Files>/i.test(apiHtaccess);
  if (!cronRouteDenied) { bad++; console.log("  FAIL api/cleanup-support.php: HTTP-доступ к CLI-задаче не закрыт"); }
  else console.log("  ok   api/cleanup-support.php: прямой HTTP-доступ закрыт .htaccess");
  const backupCopiesDenied = backupSource.includes('"Require all denied\\nDeny from all\\n"');
  if (!backupCopiesDenied) { bad++; console.log("  FAIL backup: новые копии не закрываются от прямого HTTP-доступа"); }
  else console.log("  ok   backup: новые копии получают HTTP-deny .htaccess");
  const phpBannerSuppressed = /Header unset X-Powered-By/i.test(htaccess) && /Header always unset X-Powered-By/i.test(htaccess) &&
    /Header unset X-Powered-By/i.test(apiHtaccess) && /Header always unset X-Powered-By/i.test(apiHtaccess);
  if (!phpBannerSuppressed) { bad++; console.log("  FAIL security headers: X-Powered-By раскрывается на страницах или API"); }
  else console.log("  ok   security headers: X-Powered-By удаляется на сайте и API");

  const cspMatch = htaccess.match(/Header always set Content-Security-Policy "([^"]+)"/);
  const csp = cspMatch ? cspMatch[1] : "";
  const scriptPolicy = (csp.match(/(?:^|;)\s*script-src\s+([^;]+)/) || [])[1] || "";
  const allowedHashes = new Set(Array.from(scriptPolicy.matchAll(/'sha256-([^']+)'/g), (m) => m[1]));
  const inlineBlocks = [];
  for (const file of htmlFiles(ROOT, "")) {
    const source = fs.readFileSync(file.full, "utf8");
    for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      if (/\bsrc\s*=/i.test(match[1])) continue;
      const digest = crypto.createHash("sha256").update(match[2], "utf8").digest("base64");
      inlineBlocks.push({ file: file.rel, digest });
    }
  }
  const missingCspHashes = inlineBlocks.filter((block) => !allowedHashes.has(block.digest));
  const cspSafe = cspMatch && /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp) &&
    scriptPolicy.includes("'self'") && !/'unsafe-inline'/.test(scriptPolicy) && missingCspHashes.length === 0;
  if (!cspSafe) { bad++; console.log("  FAIL CSP: политика отсутствует/разрешает inline JS или не покрывает блоки", missingCspHashes.slice(0, 5)); }
  else console.log("  ok   CSP: inline-скрипты разрешены только по хешу (" + inlineBlocks.length + " блоков)");
  const serviceFileRules = htaccess.includes("RewriteRule (^|/)\\.(?!well-known") && /(?:bak|backup|sql|zip|pem|key)/.test(htaccess);
  if (!serviceFileRules) { bad++; console.log("  FAIL .htaccess: служебные файлы и архивные копии не блокируются"); }
  else console.log("  ok   .htaccess: dotfiles и типовые резервные копии блокируются");
  if (/onclick\s*=/.test(fs.readFileSync(path.join(ROOT, "assets/js/app.js"), "utf8"))) {
    bad++; console.log("  FAIL XSS: inline onclick handler всё ещё есть в app.js");
  } else console.log("  ok   XSS: обработчик панели привязан через addEventListener");

  /* короткий адрес обязателен для каждой страницы в папке, и вести он должен
     в router.php: статические файлы кэш хостинга держит старыми, PHP — нет */
  if (!/RewriteRule \^\$ \/router\.php\?p=home/.test(htaccess)) {
    bad++; console.log("  FAIL htaccess: главная не идёт через router.php");
  } else console.log("  ok   htaccess: главная через router.php");
  for (const rel of pages) {
    if (!rel.includes("/")) continue;
    const slug = rel.replace("/index.html", "");
    let ok;
    if (slug === "media-school") {
      const lines = htaccess.split(/\r?\n/);
      const redirect = lines.findIndex((line) => line.includes("RewriteRule ^media-school") && line.includes("/school [R=301,L]"));
      const redirectLine = redirect >= 0 ? lines[redirect] : "";
      const match = redirectLine.match(/RewriteRule\s+(\S+)\s+\/school \[R=301,L\]/);
      const legacyRoute = lines.findIndex((line) => line.includes("RewriteRule ^media-school/?$ /router.php?p=media-school [L]"));
      let redirectsOldPaths = false;
      try {
        const pattern = match ? new RegExp(match[1]) : null;
        redirectsOldPaths = !!pattern && ["media-school", "media-school/", "media-school.html", "media-school/index.html"].every((path) => pattern.test(path));
      } catch (e) {}
      ok = redirect >= 0 && redirectsOldPaths && (legacyRoute < 0 || redirect < legacyRoute);
      if (ok) console.log("  ok   htaccess: старые адреса медиашколы → 301 /school");
      else { bad++; console.log("  FAIL htaccess: старые адреса медиашколы не получают 301 на /school"); }
      continue;
    }
    ok = htaccess.includes("RewriteRule ^" + slug + "/?$ /router.php?p=" + slug + " [L]");
    if (ok) console.log("  ok   htaccess: /" + slug + " → router.php");
    else { bad++; console.log("  FAIL htaccess: /" + slug + " не через router.php"); }
  }
  for (const rel of pages) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) { console.log("НЕТ ФАЙЛА", rel); continue; }
    const errors = [];
    const vc = new VirtualConsole();
    const push = (msg) => { if (!ARTIFACT.test(msg)) errors.push(msg); };
    vc.on("jsdomError", (e) => push("jsdomError: " + (e.detail || e.message || e)));
    vc.on("error", (...a) => push("console.error: " + a.map(String).join(" ")));
    const dom = new JSDOM(inline(fs.readFileSync(file, "utf8")), {
      url: "https://smenakontenta.ru/" + rel.replace(/index\.html$/, ""),
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole: vc,
      beforeParse(window) {
        window.fetch = () => Promise.reject(new Error("сети нет"));
        window.scrollTo = () => {};
        window.matchMedia = () => ({
          matches: false, addListener() {}, removeListener() {},
          addEventListener() {}, removeEventListener() {},
        });
      },
    });
    await new Promise((r) => setTimeout(r, 1200));
    const doc = dom.window.document;
    const main = doc.getElementById("main") || doc.body;

    if (["admin/index.html", "profile/index.html", "write/index.html", "editorial-admin/index.html"].includes(rel)) {
      const tags = Array.from(doc.querySelectorAll('meta[name="robots"]'));
      const valid = tags.length === 1 && /noindex/i.test(tags[0].getAttribute("content") || "");
      if (!valid) { bad++; console.log("ОШИБКИ robots", rel, "| нужна ровно одна директива noindex"); }
      else console.log("  ok   robots noindex без дублей:", rel);
    }
    if (rel === "join/index.html") {
      const pass = doc.querySelector("#r-pass");
      const valid = pass && /8/.test(pass.getAttribute("placeholder") || "") && !/6/.test(pass.getAttribute("placeholder") || "");
      if (!valid) { bad++; console.log("ОШИБКИ пароль", rel, "| подсказка должна указывать минимум восемь символов"); }
      else console.log("  ok   пароль: подсказка совпадает с минимумом API");
    }
    if (rel === "support/index.html") {
      const text = doc.body.textContent || "";
      if (!/90 дней/.test(text) || !/14 дней/.test(text) || !/удаляем/.test(text)) {
        bad++; console.log("ОШИБКИ срок хранения поддержки | нет 90 дней, удаления и срока резервных копий");
      } else console.log("  ok   поддержка: 90 дней и резервные копии до 14 дней указаны");
    }
    if (rel === "index.html") {
      const text = doc.body.textContent || "";
      if (!/право подать заявку/i.test(text) || !/не гарантирует аккредитацию/i.test(text)) {
        bad++; console.log("ОШИБКИ пресс-карта главной | убраны неподтверждённые обещания");
      } else console.log("  ok   пресс-карта главной: заявка и ограничения описаны");
    }
    if (rel === "press-card/index.html") {
      const text = doc.body.textContent || "";
      if (/приглашения уходят первыми|после трёх постов|карта ваша/i.test(text) ||
          !/не гарантирует/i.test(text) || !/право подать заявку/i.test(text)) {
        bad++; console.log("ОШИБКИ пресс-карта | условия и ограничения не согласованы с сервером");
      } else console.log("  ok   пресс-карта: условия не обещают автоматическую выдачу");
    }

    if (rel === "media-school/index.html") {
    const raw = fs.readFileSync(file, "utf8");
    const redirects = raw.includes('location.replace("/school"');
    console.log((redirects ? "ok " : "FAIL ") + rel + (redirects ? " | резервный клиентский переход на /school" : " | нет резервного перехода на /school"));
    if (!redirects) bad++;
    continue;
  }
  const status = errors.length ? "ОШИБКИ" : "ok";
    if (errors.length) bad++;
    const own = standalone.indexOf(rel) !== -1;
    console.log(status, rel, "| шапка:", own ? "свой каркас" : !!doc.querySelector(".site-header"),
      "| подвал:", own ? "свой подвал" : !!doc.querySelector(".site-footer"),
      "| main:", main.innerHTML.length);
    errors.slice(0, 4).forEach((e) => console.log("    ", String(e).slice(0, 400)));

    /* Рабочая почта проекта: общая — в подвале, поддержка — на /support. */
    if (!own) {
      const footerMail = doc.querySelector('.site-footer a[href="mailto:info@smenakontenta.ru"]');
      if (!footerMail) { bad++; console.log("ОШИБКИ почта", rel, "| в подвале нет info@smenakontenta.ru"); }
      if (rel === "support/index.html" && !doc.querySelector('a[href="mailto:support@smenakontenta.ru"]')) {
        bad++; console.log("ОШИБКИ почта", rel, "| нет адреса поддержки");
      }
      if (rel === "partners/index.html") {
        const mails = Array.from(doc.querySelectorAll("[data-brand-email]"));
        if (!mails.length || mails.some((a) => a.getAttribute("href") !== "mailto:info@smenakontenta.ru")) {
          bad++; console.log("ОШИБКИ почта", rel, "| data-brand-email не ведёт на info@");
        }
      }
    }

    /* Соцсети в подвале: список один на сайт (SC.brand.social), ссылки должны
       совпадать с ним, открываться в новой вкладке и вести на существующий логотип. */
    if (!own) {
      const expected = (dom.window.SC && dom.window.SC.brand && dom.window.SC.brand.social) || [];
      const links = Array.from(doc.querySelectorAll(".footer-social__link"));
      const trouble = [];
      if (!expected.length) trouble.push("в data.js пустой brand.social");
      if (links.length !== expected.length) trouble.push("ссылок " + links.length + ", ожидалось " + expected.length);
      expected.forEach((item, i) => {
        const a2 = links[i];
        if (!a2) return;
        if (a2.getAttribute("href") !== item.url) trouble.push("адрес не совпадает: " + item.title);
        if (a2.getAttribute("target") !== "_blank" || !/noopener/.test(a2.getAttribute("rel") || "")) {
          trouble.push("нет target/rel: " + item.title);
        }
        if ((a2.textContent || "").trim() !== item.title) trouble.push("подпись не совпадает: " + item.title);
        if (item.icon) {
          const img = a2.querySelector("img");
          if (!img || img.getAttribute("src") !== item.icon) trouble.push("нет логотипа: " + item.title);
          else if (!fs.existsSync(path.join(ROOT, item.icon))) trouble.push("файла логотипа нет: " + item.icon);
        }
      });
      if (trouble.length) { bad++; console.log("ОШИБКИ соцсети", rel, "|", trouble.join("; ")); }
      else console.log("  ok   соцсети в подвале:", expected.map((x) => x.title).join(", "));
    }

    /* У страницы поиска свой подвал, но список соцсетей тот же самый. */
    if (rel === "poisk/index.html") {
      const expected = (dom.window.SC && dom.window.SC.brand && dom.window.SC.brand.social) || [];
      const links = Array.from(doc.querySelectorAll(".ps-foot__links a"));
      const hrefs = links.map((a2) => a2.getAttribute("href"));
      const wanted = expected.map((x) => x.url);
      const same = hrefs.length === wanted.length && wanted.every((u, i) => u === hrefs[i]);
      const icons = links.every((a2) => {
        const img = a2.querySelector("img");
        return img && fs.existsSync(path.join(ROOT, img.getAttribute("src")));
      });
      if (!same || !icons) { bad++; console.log("ОШИБКИ соцсети poisk |", hrefs.join(", ")); }
      else console.log("  ok   соцсети в подвале поиска:", links.length, "ссылки из brand.social");
    }

    /* Разметка организации на главной: sameAs берёт только наши площадки. */
    if (rel === "index.html") {
      const ld = doc.querySelector('script[type="application/ld+json"]');
      const known = ((dom.window.SC && dom.window.SC.brand && dom.window.SC.brand.social) || []).map((x) => x.url);
      let same = [];
      try { same = JSON.parse(ld.textContent).sameAs || []; } catch (e) { same = []; }
      const unknown = same.filter((u) => known.indexOf(u) === -1);
      if (!same.length || unknown.length) { bad++; console.log("ОШИБКИ sameAs |", unknown.join(", ") || "пусто"); }
      else console.log("  ok   sameAs на главной:", same.length, "площадки, все из brand.social");
    }

    dom.window.close();
  }
  console.log(bad ? "страниц с ошибками: " + bad : "ошибок нет");
  if (bad) process.exitCode = 1;
})();
