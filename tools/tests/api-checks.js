/* Проверка прав и валидации API на настоящем PHP (php-wasm).

   Как запускать:
     npm i php-wasm            # один раз, из этой папки
     node api-checks.js        # из папки tools/tests

   Скрипт копирует api/ в виртуальную файловую систему PHP, подменяет
   php://input на body.json и respond() на запись в файл — так каждый запрос
   получает ответ детерминированно. Рабочие файлы сайта не меняются. */
/* Прогон api/index.php в php-wasm: проверяем права, роли и валидацию.
   Файлы копируются в виртуальную ФС, php://input подменён на body.json. */
const { PhpNode } = require("php-wasm/PhpNode");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SRC = path.resolve(__dirname, "..", "..", "api");
const WS = "/";

const php = new PhpNode();
php.refresh();
let OUT = "";
php.onoutput = (e) => { OUT += e && e.detail !== undefined ? String(e.detail) : String(e); };

async function readText(p) {
  const v = await php.readFile(p);
  return Buffer.isBuffer(v) ? v.toString("utf8") : Buffer.from(v).toString("utf8");
}
async function readBytes(p) {
  const v = await php.readFile(p);
  return Buffer.isBuffer(v) ? v : Buffer.from(v);
}

async function push(local, remote) {
  await php.writeFile(remote, fs.readFileSync(local));
}

/* Пропуск подтверждения: код приходит письмом, а в тестовой среде почты нет.
   Кладём готовый пропуск прямо в данные — сервер проверяет его так же, как
   выданный после кода. */
async function makeConfirm(token) {
  const me = await call("me", { token });
  const id = me && me.user ? me.user.id : "";
  const key = "test-confirm-" + id;
  let all = {};
  try { all = JSON.parse(await readText("/smena-data/confirm-tokens.json")); } catch (e) {}
  if (!all || typeof all !== "object" || Array.isArray(all)) all = {};
  all[key] = { user: id, exp: Math.floor(Date.now() / 1000) + 3600 };
  const body = Buffer.from(JSON.stringify(all));
  for (const dir of ["/smena-data", "/site/api/data"]) {
    try { await php.writeFile(dir + "/confirm-tokens.json", body); return key; } catch (e) {}
  }
  throw new Error("нет папки данных");
}

async function call(action, body, remoteAddr, query, forwardedFor) {
  body = body || {};
  remoteAddr = remoteAddr || "203.0.113.9";
  query = query || {};
  forwardedFor = forwardedFor || "";
  try {
  await php.writeFile("/site/api/body.json", JSON.stringify(body));
  await php.writeFile(
    "/site/api/driver.php",
    `<?php
      $_SERVER['REMOTE_ADDR'] = ${JSON.stringify(remoteAddr)};
      $_SERVER['HTTP_USER_AGENT'] = 'smena-test';
      $_SERVER['HTTP_X_FORWARDED_FOR'] = ${JSON.stringify(forwardedFor)};
      $_GET['action'] = ${JSON.stringify(action)};
      $_GET['token'] = ${JSON.stringify(query.token || "")};
      $_GET['pass'] = ${JSON.stringify(query.pass || "")};
      require '/site/api/index.php';
    `
  );
  try { await php.unlink("/site/api/out.json"); } catch (e) {}
  try { php.refresh(); await php.run("<?php require '/site/api/driver.php';"); } catch (e) {}
  let raw = "";
  for (let i = 0; i < 40; i++) {
    try {
      const box = JSON.parse((await readText("/site/api/out.json")).trim());
      raw = box.__body;
      break;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 25));
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    return { __raw: raw.slice(0, 600) };
  }
  } catch (err) {
    console.log("call failed:", action, err && (err.errno || err.message));
    return { ok: false, __error: String(err && (err.errno || err.message)) };
  }
}

async function readData(name) {
  try { return JSON.parse(await readText("/smena-data/" + name)); } catch (e) { return null; }
}
async function writeData(name, value) {
  await php.writeFile("/smena-data/" + name, JSON.stringify(value));
}

/* Медиа-маршруты не вызывают respond(): они отдают байлы и завершаются.
   Перехватываем вывод и код ответа через shutdown, чтобы проверить ACL. */
async function callMedia(action, id, cookie) {
  /* Настоящий GET медиа-запрос не несёт JSON-тело. Не переиспользуем body.json
     от предшествующего API-вызова: иначе freeze-guard увидит устаревший токен. */
  await php.writeFile("/site/api/body.json", "");
  const driver = `<?php
    $_SERVER['REMOTE_ADDR'] = '203.0.113.9';
    $_SERVER['HTTP_USER_AGENT'] = 'smena-test';
    $_GET['action'] = ${JSON.stringify(action)};
    $_GET['id'] = ${JSON.stringify(id || "")};
    $_COOKIE['smena_docs'] = ${JSON.stringify(cookie || "")};
    require '/site/api/index.php';
  `;
  await php.writeFile("/site/api/driver-media.php", driver);
  try { await php.unlink("/site/api/media-out.json"); } catch (e) {}
  try { await php.unlink("/site/api/out.json"); } catch (e) {}
  try { php.refresh(); await php.run("<?php require '/site/api/driver-media.php';"); } catch (e) {}
  for (let i = 0; i < 40; i++) {
    try { return JSON.parse(await readText("/site/api/media-out.json")); } catch (e) {}
    try {
      const box = JSON.parse((await readText("/site/api/out.json")).trim());
      return { code: box.__code, headers: [], body: "" };
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 25));
  }
  return { code: 0, headers: [], body: "" };
}

function check(name, cond, extra) {
  console.log((cond ? "  ok   " : "  FAIL ") + name);
  let detail = "";
  if (!cond) {
    try { detail = JSON.stringify(extra === undefined ? null : extra).slice(0, 300); }
    catch (e) { detail = String(extra).slice(0, 300); }
    console.log("         → " + detail);
  }
  results.push({ name, ok: !!cond, extra: detail });
}

const results = [];
/* Белый JPEG-пробник 100×20 px: это не подпись, а нейтральный тестовый
   файл для проверки встраивания изображений из закрытого хранилища. */
const blankJpegProbe = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/wAALCAAUAGQBAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/ALLAAAAAAAAAAAAB/9k=",
  "base64"
);

(async () => {
 try {
  for (const d of ["/site", "/site/api", "/site/api/lib", "/site/api/lib/fonts", "/site/assets", "/site/assets/js", "/smena-data"]) {
    try { await php.mkdir(d); } catch (e) {}
  }
  /* копируем ВСЕ библиотеки: index.php подключает их все, и забытый файл
     даёт пустой ответ вместо ошибки (fatal error в wasm не печатается) */
  for (const lib of fs.readdirSync(SRC + "/lib")) {
    if (!lib.endsWith(".php")) continue;
    let libSrc = fs.readFileSync(SRC + "/lib/" + lib, "utf8");
    if (lib === "private-media.php") {
      libSrc = libSrc.replace(/readfile\(\$path\);/g,
        "file_put_contents('/site/api/media-out.json', json_encode(array('code' => (http_response_code() ?: 200), 'headers' => headers_list(), 'body' => base64_encode(file_get_contents($path)))));");
    }
    await php.writeFile("/site/api/lib/" + lib, libSrc);
  }
  /* Шрифты и метрики для PDF карты, а также карта регионов для названия региона. */
  for (const font of fs.readdirSync(SRC + "/lib/fonts")) {
    await php.writeFile("/site/api/lib/fonts/" + font, fs.readFileSync(SRC + "/lib/fonts/" + font));
  }
  await php.writeFile("/site/assets/js/map-data.js", fs.readFileSync(SRC + "/../assets/js/map-data.js"));
  /* Подлинные подписи не копируются из публичных assets/: для PDF они
     загружаются только из закрытого /smena-data/signatures. */
  const srcIndex = fs.readFileSync(SRC + "/index.php", "utf8")
    .replace("$raw = file_get_contents('php://input');",
      "$raw = file_exists(__DIR__ . '/body.json') ? (string) file_get_contents(__DIR__ . '/body.json') : '';")
    .replace(/readfile\(\$path\);/g,
      "file_put_contents(__DIR__ . '/media-out.json', json_encode(array('code' => (http_response_code() ?: 200), 'headers' => headers_list(), 'body' => base64_encode(file_get_contents($path)))));")
    .replace(`function respond($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    data_unlock();
    exit;
}`, `function respond($data, $code = 200) {
    http_response_code($code);
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    file_put_contents(__DIR__ . '/out.json', json_encode(array('__code' => $code, '__body' => $json)));
    data_unlock();
    exit;
}`);
  await php.writeFile("/site/api/index.php", srcIndex);
  await php.writeFile("/site/api/cleanup-support.php", fs.readFileSync(SRC + "/cleanup-support.php", "utf8"));

  /* Почта в тестах не ходит наружу: подменяем SMTP отправкой в локальный
     mail-capture.json и говорим API, что почта настроена. Можно проверить
     action-code → письмо → action-confirm без внешней сети. */
  let srcSmtp = fs.readFileSync(SRC + "/smtp.php", "utf8");
  const smtpStart = srcSmtp.indexOf("function smtp_send_mail(");
  const smtpEnd = srcSmtp.indexOf("\n/* Доставка готового письма", smtpStart);
  if (smtpStart < 0 || smtpEnd < 0) throw new Error("не найден блок smtp_send_mail для тестовой заглушки");
  srcSmtp = srcSmtp.slice(0, smtpStart) +
    `function smtp_send_mail($cfg, $to, $subject, $text, $html = '') {
      $tickets = read_json('/smena-data/support.json', array());
      $ticketPersisted = false;
      foreach ($tickets as $ticketRow) {
        if (isset($ticketRow['id']) && strpos($text, $ticketRow['id']) !== false) $ticketPersisted = true;
      }
      file_put_contents(__DIR__ . '/smtp-capture.json', json_encode(array(
        'to' => $to, 'subject' => $subject, 'text' => $text,
        'ticketPersisted' => $ticketPersisted
      )));
      return array('ok' => true, 'error' => '');
    }\n` + srcSmtp.slice(smtpEnd);
  srcSmtp = srcSmtp.replace("function mail_send($to, $subject, $text, $html = '', $kind = '') {",
    "function mail_send($to, $subject, $text, $html = '', $kind = '') { file_put_contents(__DIR__ . '/mail-capture.json', json_encode(array('to' => $to, 'subject' => $subject, 'text' => $text, 'kind' => $kind))); return !file_exists(__DIR__ . '/mail-fail');");
  await php.writeFile("/site/api/smtp.php", srcSmtp);
  await php.writeFile("/smena-data/mail.json", JSON.stringify({
    host: "smtp.example.ru", port: 465, secure: "ssl", user: "u@smenakontenta.ru",
    pass: "x", from: "kod@smenakontenta.ru", fromName: "Смена контента", notify: "",
  }));

  /* Подтверждение почты: в тесте код не прочитать (в базе только хэш),
     поэтому сразу отмечаем адрес подтверждённым, как это сделал бы человек,
     введя код из письма. Проверка «без подтверждения нельзя» — отдельно ниже. */
  async function verifyAll() {
    let users = [];
    try { users = JSON.parse(await readText("/smena-data/users.json")); } catch (e) { return; }
    for (const u of users) { u.emailVerified = true; if (u.status === "pending_email") u.status = "active"; }
    await php.writeFile("/smena-data/users.json", JSON.stringify(users));
  }

  /* Только фикстура для старых сценариев: новые проверки ниже проходят
     весь путь consent-send → consent-review через маршруты API. */
  async function approveConsent(token) {
    const me = await call("me", { token });
    if (!me.user) throw new Error("Нет аккаунта для фикстуры согласия");
    let rows = [];
    try { rows = JSON.parse(await readText("/smena-data/consents.json")); } catch (e) {}
    rows = rows.filter((c) => c.userId !== me.user.id);
    for (const kind of ["processing", "distribution"]) {
      rows.push({ id: "consent_fixture_" + kind + "_" + me.user.id, userId: me.user.id, kind,
        status: "approved", name: me.user.name, email: me.user.email, scan: "",
        createdAt: new Date().toISOString(), decidedAt: new Date().toISOString(), history: [] });
    }
    await php.writeFile("/smena-data/consents.json", JSON.stringify(rows));
  }

  // 1. диагностика закрыта
  let r = await call("diag", {});
  check("diag без пароля закрыт", r.ok === false && r.code === 404, r);
  r = await call("selftest", {});
  check("selftest без пароля закрыт", r.ok === false && r.code === 404, r); console.log("   selftest ->", JSON.stringify(r).slice(0,200));
  r = await call("selftest_full", {});
  check("selftest_full без пароля закрыт", r.ok === false, r); console.log("   full ->", JSON.stringify(r).slice(0,200));

  // пароль редакции создаётся сам — читаем из bootstrap-файла
  for (const d of ["/smena-data", "/site/api/data"]) {
    try { console.log("   files in", d, (await php.readdir(d)).join(",")); } catch (e) { console.log("   no dir", d, e.errno); }
  }
  let boot = ""; for (const f of ["/smena-data/BOOTSTRAP-PAROL.txt", "/site/api/data/BOOTSTRAP-PAROL.txt"]) { try { boot = await readText(f); break; } catch (e) {} }
  const m = boot.match(/\n\n(red-[0-9a-f]+)\n\n/);
  const editorPass = m ? m[1] : "";
  check("пароль редакции сгенерирован (не из кода)", editorPass.length > 10, boot.slice(0, 120));
  check("в коде нет проверки фиксированного пароля редакции",
    !/KNOWN_DEFAULT_EDITOR_PASSWORD|DEFAULT_EDITOR_PASSWORD/.test(fs.readFileSync(path.join(SRC, "index.php"), "utf8")));

  r = await call("diag", { pass: editorPass });
  check("diag с паролем в теле запроса открыт", r.ok === true, r);
  check("diag не раскрывает сведения о пароле редакции", !Object.prototype.hasOwnProperty.call(r, "editor_default_password"), r);
  const queryPassDiag = await call("diag", {}, "198.51.100.45", { pass: editorPass });
  check("служебный пароль из URL не авторизует диагностику", queryPassDiag.ok === false && queryPassDiag.code === 404, queryPassDiag);

  // 2. регистрация: первый не становится директором
  r = await call("reg", { name: "Тест Первый", email: "first@example.ru", pass: "parol1234", region: "moskva", role: "Автор текстов" });
  check("регистрация прошла", r.ok === true, r); console.log("   reg ->", JSON.stringify(r).slice(0,300));
  check("первый аккаунт — Пользователь", r.user && r.user.access === "Пользователь", r.user);
  check("после регистрации аккаунт ждёт подтверждения почты", r.user && r.user.emailVerified === false, r.user);
  const token1 = r.token;
  const badKnownLogin = await call("login", { email: "first@example.ru", pass: "not-the-password" });
  const badUnknownLogin = await call("login", { email: "nobody@example.ru", pass: "not-the-password" });
  check("вход не различает существующую и неизвестную почту",
    badKnownLogin.code === 401 && badUnknownLogin.code === 401 && badKnownLogin.error === badUnknownLogin.error,
    { known: badKnownLogin, unknown: badUnknownLogin });
  const queryTokenMe = await call("me", {}, "198.51.100.46", { token: token1 });
  check("сессионный bearer-токен из URL не принимается", queryTokenMe.ok === false && queryTokenMe.code === 401, queryTokenMe);
  const authEvents = await readData("security-events.json") || [];
  check("ошибочные входы записываются в закрытый журнал без паролей",
    authEvents.filter((event) => event.event === "login.failure").length >= 2 &&
      authEvents.some((event) => event.ip === "203.0.113.9" && event.email === "f***t@example.ru") &&
      !JSON.stringify(authEvents).includes("not-the-password"), authEvents);
  await call("login", { email: "a@example.ru", pass: "not-the-password" }, "198.51.100.47");
  const shortEmailEvents = await readData("security-events.json") || [];
  check("журнал маскирует короткие email-имена полностью",
    shortEmailEvents.some((event) => event.ip === "198.51.100.47" && event.email === "*@example.ru"), shortEmailEvents);
  await call("login", { email: "proxy-user@example.ru", pass: "wrong-password" }, "198.51.100.49", {}, "203.0.113.247");
  await call("login", { email: "proxy-chain@example.ru", pass: "wrong-password" }, "10.0.0.2", {}, "203.0.113.247, 198.51.100.52");
  const proxyEvents = await readData("security-events.json") || [];
  check("IP-лимит игнорирует XFF с публичного REMOTE_ADDR и выбирает крайний адрес от локального прокси",
    proxyEvents.some((event) => event.email === "p********r@example.ru" && event.ip === "198.51.100.49") &&
      proxyEvents.some((event) => event.email === "p********n@example.ru" && event.ip === "198.51.100.52"), proxyEvents);

  const badConfirmAttempts = [];
  for (let i = 0; i < 5; i++) {
    badConfirmAttempts.push(await call("confirm-check", { token: token1, code: "000000" }, "198.51.100.44"));
  }
  const lockedConfirm = await call("confirm-check", { token: token1, code: "000000" }, "198.51.100.44");
  const confirmEvents = await readData("security-events.json") || [];
  check("код подтверждения почты ограничен пятью попытками и события журналируются",
    badConfirmAttempts.every((attempt) => attempt.ok === false && attempt.code === 401) &&
      lockedConfirm.ok === false && lockedConfirm.code === 429 &&
      confirmEvents.filter((event) => event.event === "email.confirm_failure").length >= 5 &&
      confirmEvents.some((event) => event.event === "email.confirm_locked"),
    { attempts: badConfirmAttempts, locked: lockedConfirm, events: confirmEvents.filter((event) => event.event.startsWith("email.confirm_")) });

  const storedTokenMap = await readData("tokens.json") || {};
  const token1Hash = crypto.createHash("sha256").update(token1).digest("hex");
  check("сервер хранит токен сессии только в виде SHA-256",
    !!storedTokenMap[token1Hash] && !Object.prototype.hasOwnProperty.call(storedTokenMap, token1), Object.keys(storedTokenMap));
  const legacyToken = crypto.randomBytes(24).toString("hex");
  storedTokenMap[legacyToken] = { id: r.user.id, exp: Math.floor(Date.now() / 1000) + 3600, at: Math.floor(Date.now() / 1000), ua: "legacy-test" };
  await writeData("tokens.json", storedTokenMap);
  r = await call("me", { token: legacyToken });
  check("старая активная сессия работает и переводится на хеш", r.ok === true && r.user.id === (await call("me", { token: token1 })).user.id, r);
  const migratedTokenMap = await readData("tokens.json") || {};
  check("после миграции в tokens.json нет открытого legacy-токена",
    !!migratedTokenMap[crypto.createHash("sha256").update(legacyToken).digest("hex")] &&
      !Object.prototype.hasOwnProperty.call(migratedTokenMap, legacyToken), Object.keys(migratedTokenMap));

  /* регистрация без подтверждённой почты: действия закрыты */
  r = await call("submit", { token: token1, title: "Без подтверждения почты",
    excerpt: "Проверяем, что без подтверждения адреса материал не уходит в редакцию.",
    body: "Длинный текст материала для проверки запрета. ".repeat(8),
    authorName: "Тест Первый", authorKey: "test-author-key-1" });
  check("без подтверждения почты материал не отправить", r.ok === false && r.code === 403, r);
  r = await call("school-apply", { token: token1, direction: "Фотография",
    motivation: "Снимаю город и хочу учиться рассказывать истории о людях и местах рядом." });
  check("без подтверждения почты заявку в медиашколу не подать",
    r.ok === false && r.code === 403 && /Подтвердите почту/.test(r.error || ""), r);
  await verifyAll();
  await approveConsent(token1);

  r = await call("reg", { name: "Короткий", email: "weak@example.ru", pass: "parol12" });
  check("пароль короче 8 не принимается", r.ok === false, r);

  // 3. выдача директора только по паролю редакции
  r = await call("claim-director", { token: token1 });
  check("claim-director без подтверждения — отказ", r.ok === false && r.code === 428 && r.needConfirm === true, r);
  const confirm1 = await makeConfirm(token1);
  r = await call("claim-director", { token: token1, confirm: confirm1 });
  check("claim-director после кода — директор", r.ok === true && r.user.access === "Директор", r);

  // 4. админские маршруты недоступны обычному пользователю
  r = await call("reg", { name: "Тест Второй", email: "second@example.ru", pass: "parol1234" });
  await verifyAll();
  const token2 = r.token;
  await approveConsent(token2);
  check("второй аккаунт — Пользователь", r.user && r.user.access === "Пользователь", r.user);
  r = await call("users", { token: token2 });
  check("список участников закрыт", r.ok === false && r.code === 403, r);
  r = await call("admin-log", { token: token2 });
  check("журнал закрыт для пользователя", r.ok === false && r.code === 403, r);
  r = await call("admin-log", { token: token1 });
  check("журнал открыт директору", r.ok === true && Array.isArray(r.entries), r);
  check("в журнале есть выдача директора",
    r.ok && r.entries.some((e) => e.action === "claim-director"), r.entries);

  // 5. подмена роли запросом из браузера не работает без директора
  r = await call("user-update", { token: token2, id: r.users ? "" : "", access: "Директор" });
  check("user-update закрыт", r.ok === false, r);

  // 6. сессии: смена пароля закрывает остальные
  r = await call("login", { email: "first@example.ru", pass: "parol1234" });
  const token3 = r.token;
  const recoveryCodeBeforePasswordChange = await call("recovery-code", { token: token3 });
  check("перед сменой пароля создан тестовый одноразовый код восстановления",
    recoveryCodeBeforePasswordChange.ok === true && !!recoveryCodeBeforePasswordChange.recoveryCode, recoveryCodeBeforePasswordChange);
  const firstUserBeforePasswordChange = await call("me", { token: token3 });
  const changeUsers = await readData("users.json") || [];
  const changeUser = changeUsers.find((u) => u.id === firstUserBeforePasswordChange.user.id);
  const pendingResetTokenHash = crypto.createHash("sha256").update("fixture-pending-reset-token").digest("hex");
  changeUser.resetTokenHash = pendingResetTokenHash;
  changeUser.resetTokenAt = new Date().toISOString();
  await writeData("users.json", changeUsers);
  r = await call("change-password", { token: token3, old: "parol1234", new: "parol4321" }, "198.51.100.48");
  check("пароль изменён", r.ok === true, r);
  const afterPasswordChangeUsers = await readData("users.json") || [];
  const changedFirstUser = afterPasswordChangeUsers.find((u) => u.id === firstUserBeforePasswordChange.user.id);
  check("смена пароля отзывает старый код и ссылку восстановления",
    !!changedFirstUser && changedFirstUser.recovery === "" && changedFirstUser.recoveryAt === "" &&
      changedFirstUser.resetTokenHash === "" && changedFirstUser.resetTokenAt === "", changedFirstUser);
  const staleRecoveryCode = await call("recovery-reset", {
    email: "first@example.ru", code: recoveryCodeBeforePasswordChange.recoveryCode, pass: "stale-recovery-password"
  });
  check("после смены пароля старый recovery-код больше не сбрасывает пароль",
    staleRecoveryCode.ok === false && staleRecoveryCode.code === 401, staleRecoveryCode);
  r = await call("me", { token: token1 });
  check("старая сессия закрыта", r.ok === false && r.code === 401, r);
  r = await call("me", { token: token3 });
  check("текущая сессия жива", r.ok === true, r);

  // Настройка видимого объявления и подписи шапки, включая быстрый режим работ.
  r = await call("site-save", { token: token2, maintenance: false, noticeOn: true, notice: "Новое объявление" });
  check("участник не меняет объявление и шапку", r.ok === false && r.code === 403, r);
  r = await call("site-save", { token: token3, maintenance: false, noticeOn: true, notice: "Занятия открыты",
    noticeUrl: "/school", noticeLinkText: "Программа", headerLabel: "Приём заявок", headerUrl: "https://example.org/join" });
  check("редакция сохраняет объявления и надпись шапки", r.ok === true && r.site.noticeUrl === "/school" && r.site.headerLabel === "Приём заявок", r);
  r = await call("site-save", { token: token3, maintenance: true, noticeOn: true, notice: "Занятия открыты" });
  check("быстрое включение работ не удаляет ссылки и текст шапки", r.ok === true && r.site.noticeUrl === "/school" && r.site.headerLabel === "Приём заявок", r);
  r = await call("site-save", { token: token3, maintenance: false, noticeOn: false, notice: "", noticeUrl: "javascript:alert(1)" });
  check("опасная ссылка в объявлении отклоняется", r.ok === false, r);
  r = await call("site-save", { token: token3, maintenance: false, noticeOn: false, notice: "", noticeUrl: "", noticeLinkText: "", headerLabel: "Набор авторов открыт", headerUrl: "/join" });
  check("режим работ после проверки выключен", r.ok === true && r.site.maintenance === false, r);

  // 7. загрузка файлов: подпись проверяется
  const fakePng = "data:image/png;base64," + Buffer.from("<html>не картинка</html>").toString("base64");
  r = await call("media-upload", { token: token3, data: fakePng });
  check("поддельная картинка отклонена", r.ok === false, r);
  const realPng = "data:image/png;base64," + Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0,0,0,0]).toString("base64");
  r = await call("media-upload", { token: token3, data: realPng });
  check("настоящая картинка принята", r.ok === true && /action=media/.test(r.url || ""), r);

  // 8. почтовые настройки без пароля
  r = await call("mail-setup", { host: "evil.example", user: "a", pass_smtp: "b", from: "a@b.ru" });
  check("mail-setup без подтверждения закрыт", r.ok === false && (r.code === 401 || r.code === 428), r);

  // 9. редакционные очереди: только по коду из письма
  r = await call("queue", { password: "not-a-server-secret" });
  check("неизвестный пароль не открывает очередь", r.ok === false && r.code === 401, r);
  const confirm3 = await makeConfirm(token3);
  r = await call("queue", { token: token3, confirm: confirm3 });
  check("очередь открыта по подтверждению", r.ok === true, r);
  r = await call("queue", { token: token3 });
  check("очередь материалов видна без кода", r.ok === true, r);
  r = await call("review", { token: token3, id: "p_none", decision: "approve" });
  check("решение по материалу без кода не проходит", r.ok === false && r.code === 428, r);
  r = await call("card-queue", { token: token3 });
  check("заявки на карту видны без кода", r.ok === true, r);
  r = await call("card-review", { token: token3, id: "c_none", decision: "approve" });
  check("решение по карте без кода не проходит", r.ok === false && r.code === 428, r);

  // 9в. блок «Кто делает материалы» на главной
  r = await call("top-authors", {});
  check("список авторов на главной открыт всем", r.ok === true && Array.isArray(r.authors), r);
  r = await call("authors-show-save", { token: token2, mode: "points", limit: 5 });
  check("настройку авторов меняет только редакция", r.ok === false && r.code === 403, r);
  r = await call("authors-show-save", { token: token3, mode: "manual", ids: [] });
  check("пустой ручной список не сохраняется", r.ok === false, r);
  r = await call("authors-show-save", { token: token3, mode: "points", limit: 5 });
  check("редакция сохраняет настройку авторов", r.ok === true && r.limit === 5, r);

  // 9б. карта по должности: сотруднику не нужно пять опубликованных материалов
  r = await call("card-apply", { token: token3, delivery: "personal", fullName: "Никита Сирик", phone: "9000000000", agree: true });
  check("для заявки на карту требуется мотивация", r.ok === false && /30/.test(r.error), r);
  r = await call("card-request", { token: token3, authorKey: "legacy-author-key", posts: ["1", "1", "1", "1", "1"] });
  check("старая форма с повторёнными материалами больше не обходит новую заявку", r.ok === false && r.code === 410, r);
  r = await call("card-apply", { token: token3, delivery: "personal",
    fullName: "Никита Сирик", phone: "9000000000", agree: true, motivation: "Хочу рассказывать о городских событиях и представлять редакцию на открытых мероприятиях." });
  check("сотрудник подаёт заявку на карту без материалов", r.ok === true && r.request.motivation.indexOf("городских событиях") >= 0, r);
  check("заявка помечена «по должности»", r.ok && r.request && r.request.byRole === true, r.request);

  // 10. восстановление: известный/неизвестный адрес и повторная заявка не различаются
  const knownRecovery = await call("recovery-request", { email: "first@example.ru", note: "не помню пароль совсем" });
  const duplicateRecovery = await call("recovery-request", { email: "first@example.ru", note: "заявка уже ждёт решения" });
  const unknownRecovery = await call("recovery-request", { email: "missing-recovery@example.ru", note: "не могу войти в аккаунт" });
  r = knownRecovery;
  check("заявка на восстановление принята без данных о статусе доставки", r.ok === true && !Object.prototype.hasOwnProperty.call(r, "mailSent"), r);
  check("восстановление не раскрывает существование аккаунта или открытой заявки",
    JSON.stringify(knownRecovery) === JSON.stringify(duplicateRecovery) &&
      JSON.stringify(knownRecovery) === JSON.stringify(unknownRecovery),
    { known: knownRecovery, duplicate: duplicateRecovery, unknown: unknownRecovery });

  // 11. баллы: журнал, права, баланс
  r = await call("points-rules", {});
  check("правила баллов читаются", r.ok === true && Array.isArray(r.rules.rules) && r.rules.rules.length > 5, r);
  r = await call("points-add", { token: token2, userId: "u_x", delta: 100 });
  check("пользователь не начисляет баллы", r.ok === false && r.code === 403, r);
  r = await call("points-add", { token: token3, userId: "u_x", delta: 100 });
  check("директор не может начислить неизвестному", r.ok === false && r.code === 404, r);

  r = await call("users", { token: token3 });
  const second = r.users.find((u) => u.email === "second@example.ru");
  check("список участников отдаёт баллы и активность",
    !!(second && typeof second.points === "number" && second.cardStatus === "none"), second);

  r = await call("points-add", { token: token3, userId: second.id, delta: 25, reason: "manual", note: "Помощь с редакцией" });
  check("начисление прошло", r.ok === true && r.balance === 25, r);
  r = await call("points-add", { token: token3, userId: second.id, delta: -5, reason: "manual" });
  check("списание без основания отклонено", r.ok === false, r);
  r = await call("points-add", { token: token3, userId: second.id, delta: -5, reason: "manual", note: "Ошибочное начисление" });
  check("списание с основанием прошло", r.ok === true && r.balance === 20, r);
  r = await call("points-add", { token: token3, userId: second.id, delta: 900 });
  check("слишком большая операция отклонена", r.ok === false, r);

  r = await call("points-history", { token: token2 });
  check("своя история баллов доступна", r.ok === true && r.balance === 20 && r.entries.length === 2, r);
  r = await call("points-leaderboard", {});
  check("рейтинг считает баллы",
    r.ok === true && r.leaders.length === 1 && r.leaders[0].points === 20 && r.leaders[0].email === undefined, r);

  // 12. заметки и приостановка аккаунта
  r = await call("person-note", { token: token2, userId: second.id, text: "заметка от себя" });
  check("пользователь не пишет заметки", r.ok === false && r.code === 403, r);
  r = await call("person-note", { token: token3, userId: second.id, text: "Просили помочь с вёрсткой" });
  check("директор пишет внутреннюю заметку", r.ok === true, r);
  r = await call("person-status", { token: token3, userId: second.id, status: "suspended" });
  check("приостановка требует причины", r.ok === false, r);
  r = await call("person-status", { token: token3, userId: second.id, status: "suspended", reason: "Спам в обращениях" });
  check("приостановка прошла", r.ok === true, r);
  r = await call("me", { token: token2 });
  check("приостановленный не проходит по токену", r.ok === false && (r.code === 401 || r.code === 403), r);
  r = await call("login", { email: "second@example.ru", pass: "parol1234" });
  check("приостановленный не входит и не раскрывает статус аккаунта",
    r.ok === false && r.code === 401 && r.error === badUnknownLogin.error, r);
  r = await call("person-status", { token: token3, userId: second.id, status: "active", reason: "Разобрались" });
  check("восстановление прошло", r.ok === true, r);
  r = await call("login", { email: "second@example.ru", pass: "parol1234" });
  const token2b = r.token;
  check("после восстановления вход вернулся", r.ok === true && !!token2b, r);

  // 13. карточка участника: вкладки и хронология
  r = await call("user-card", { token: token3, id: second.id });
  check("карточка отдаёт баллы и хронологию",
    r.ok === true && r.points === 20 && Array.isArray(r.timeline) && r.timeline.length > 0, r && r.ok);
  check("в карточке есть заметки редакции", r.ok === true && r.notes.length === 1, r && r.notes);
  r = await call("user-card", { token: token2b, id: second.id });
  check("карточка закрыта обычному участнику", r.ok === false && r.code === 403, r);

  // 14. резервные копии
  r = await call("backup-now", { token: token2b });
  check("копии делает только редакция", r.ok === false && r.code === 403, r);
  r = await call("backup-now", { token: token3 });
  check("копия создаётся", r.ok === true && r.result.ok === true && r.copies.length >= 1, r);
  const backupDir = "/smena-data/backup/" + r.result.date;
  let backed = [];
  try { backed = await php.readdir(backupDir); } catch (e) {}
  check("в копии лежат данные аккаунтов", backed.indexOf("users.json") !== -1, backed);

  // 15. запрет на повышение выше себя
  r = await call("user-access", { token: token3, id: "u_missing", access: "Директор" });
  check("несуществующий участник не найден", r.ok === false && r.code === 404, r);

  // 16. support и state
  r = await call("state", {});
  check("state отвечает", r.ok === true && Array.isArray(r.posts), r);
  const supportMail = JSON.parse(await readText("/smena-data/mail.json"));
  supportMail.notify = "support@example.ru";
  await php.writeFile("/smena-data/mail.json", JSON.stringify(supportMail));
  const supportNow = Math.floor(Date.now() / 1000);
  const supportAge = (days) => new Date((supportNow - days * 86400) * 1000).toISOString();
  const supportFixtures = [
    { id: "sp_expired", name: "Истёкший", email: "expired@example.ru", topic: "Старая тема", message: "Старое обращение содержит текст", answer: "Старый ответ", status: "closed", closedAt: supportAge(90) },
    { id: "sp_recent", name: "Недавний", email: "recent@example.ru", topic: "Текущая тема", message: "Недавнее обращение остаётся", answer: "Ответ", status: "closed", closedAt: supportAge(89) },
    { id: "sp_open_old", name: "Открытый", email: "open@example.ru", topic: "Открыто", message: "Открытое обращение не удалять", status: "open", createdAt: supportAge(200) },
    { id: "sp_expired_flagged", name: "Старое со служебным флагом", email: "flagged@example.ru", topic: "Проверка", message: "Служебный флаг не продлевает хранение", status: "closed", closedAt: supportAge(120), internalFlag: true },
    { id: "sp_no_date", name: "Без даты", email: "nodate@example.ru", topic: "Проверка", message: "Без даты закрытия сохраняем", status: "closed" },
  ];
  await php.writeFile("/smena-data/support.json", JSON.stringify(supportFixtures));
  try { await php.unlink("/smena-data/backup/.last"); } catch (e) {}
  r = await call("support-send", { name: "Гость", email: "guest@example.ru", topic: "Личная тестовая тема", message: "Здравствуйте, вопрос по проекту" });
  check("обращение принимается", r.ok === true, r);
  let supportCapture = {};
  try { supportCapture = JSON.parse(await readText("/site/api/smtp-capture.json")); } catch (e) {}
  check("обращение сохранено до попытки уведомить редакцию", supportCapture.ticketPersisted === true, supportCapture);
  check("email-уведомление редакции не содержит имени, адреса, темы или текста обращения",
    !/Гость|guest@example\.ru|Личная тестовая тема|Здравствуйте, вопрос по проекту/.test(supportCapture.text || ""), supportCapture);
  let supportSaved = [];
  try { supportSaved = JSON.parse(await readText("/smena-data/support.json")); } catch (e) {}
  check("обращение осталось в хранилище", supportSaved.some((t) => t.id === (r.ticket && r.ticket.id)), supportSaved);
  check("закрытое обращение старше 90 дней удаляется целиком", !supportSaved.some((t) => t.id === "sp_expired"), supportSaved);
  check("закрытое обращение младше 90 дней остаётся", supportSaved.some((t) => t.id === "sp_recent"), supportSaved);
  check("старое открытое обращение не удаляется", supportSaved.some((t) => t.id === "sp_open_old"), supportSaved);
  check("закрытая запись с дополнительным служебным полем удаляется целиком",
    !supportSaved.some((t) => t.id === "sp_expired_flagged"), supportSaved);
  check("закрытая запись без даты помечается для ручной проверки", supportSaved.some((t) => t.id === "sp_no_date"), supportSaved);
  const supportBackupDate = (await readText("/smena-data/backup/.last")).trim();
  const backupSupportPath = "/smena-data/backup/" + supportBackupDate + "/support.json";
  const backupSupportRaw = await readText(backupSupportPath);
  const backupSupport = JSON.parse(backupSupportRaw);
  check("новая копия создана после очистки и не содержит истёкшую запись",
    !backupSupport.some((t) => t.id === "sp_expired") && backupSupport.some((t) => t.id === "sp_recent"), backupSupport);
  await php.writeFile("/smena-data/support-restore-test.json", backupSupportRaw);
  const restoredSupport = JSON.parse(await readText("/smena-data/support-restore-test.json"));
  check("копия обращений восстанавливается в отдельный тестовый файл",
    restoredSupport.length === backupSupport.length && restoredSupport.some((t) => t.id === "sp_recent"), restoredSupport);
  await php.unlink("/smena-data/support-restore-test.json");
  const supportTicketId = r.ticket && r.ticket.id;
  const supportQueue = await call("support-queue", { token: token3 });
  check("очередь поддержки показывает открытые обращения", supportQueue.ok === true &&
    supportQueue.tickets.some((t) => t.id === supportTicketId), supportQueue);
  const supportClosed = await call("support-close", {
    token: token3, id: supportTicketId, answer: "Проверочный ответ поддержки"
  });
  check("ответ закрывает обращение и сохраняет дату закрытия", supportClosed.ok === true, supportClosed);
  const replyMail = JSON.parse(await readText("/site/api/mail-capture.json"));
  check("письмо автору не дублирует исходное сообщение", !/Здравствуйте, вопрос по проекту/.test(replyMail.text || ""), replyMail);
  supportSaved = JSON.parse(await readText("/smena-data/support.json"));
  check("закрытая заявка получает closedAt для срока хранения",
    supportSaved.some((t) => t.id === supportTicketId && t.status === "closed" && !!t.closedAt), supportSaved);

  // CLI-сценарий запускаем в PHP-WASM с его SAPI embed вместо cli.
  supportSaved.push({ id: "sp_cli_expired", status: "closed", closedAt: "2000-01-01T00:00:00+00:00",
    name: "Старое", email: "old@example.ru", message: "Удалить целиком" });
  await writeData("support.json", supportSaved);
  const staleBackup = "/smena-data/backup/2000-01-01";
  await php.mkdir(staleBackup);
  await php.mkdir(staleBackup + "/private");
  await php.writeFile(staleBackup + "/manifest.json", JSON.stringify({ at: "2000-01-01T00:00:00+00:00", files: {} }));
  await php.writeFile(staleBackup + "/private/old.bin", Buffer.from("stale"));
  const cliCleanup = fs.readFileSync(SRC + "/cleanup-support.php", "utf8")
    .replace("PHP_SAPI !== 'cli'", "PHP_SAPI !== 'embed'");
  await php.writeFile("/site/api/cleanup-support.php", cliCleanup);
  await php.writeFile("/site/api/driver-cli-cleanup.php", "<?php require '/site/api/cleanup-support.php';");
  try { php.refresh(); await php.run("<?php require '/site/api/driver-cli-cleanup.php';"); } catch (e) {}
  supportSaved = JSON.parse(await readText("/smena-data/support.json"));
  let staleBackupExists = true;
  try { await php.readdir(staleBackup); } catch (e) { staleBackupExists = false; }
  check("CLI-задача полностью удаляет просроченный тикет под общей блокировкой",
    !supportSaved.some((t) => t.id === "sp_cli_expired"), supportSaved);
  check("CLI-задача удаляет резервные копии старше 14 суток",
    !staleBackupExists, staleBackupExists);

  // 17. ПОЧТА: ящики, доступ, шаблоны (без реальной сети — SMTP заглушён)
  r = await call("mailboxes", {});
  check("ящики без входа закрыты", r.ok === false && r.code === 401, r);
  r = await call("mailboxes", { token: token2b });
  check("ящики закрыты обычному участнику", r.ok === false && r.code === 403, r);
  r = await call("mailboxes", { token: token3 });
  check("администрация видит четыре ящика", r.ok === true && r.mailboxes.length === 4, r);
  check("адреса ящиков — на домене проекта",
    r.ok === true && r.mailboxes.every((b) => /@smenakontenta\.ru$/.test(b.address)), r.mailboxes);
  check("пароли ящиков не отдаются в браузер",
    r.ok === true && r.mailboxes.every((b) => b.pass === undefined && typeof b.hasPass === "boolean"), r.mailboxes);
  r = await call("mailboxes-save", { token: token3, box: { key: "nope", pass: "x" } });
  check("неизвестный ящик не сохраняется", r.ok === false && r.code === 404, r);
  r = await call("mail-list", { token: token3, key: "editorial" });
  check("неподключённый ящик не читается", r.ok === false && r.code === 409, r);
  r = await call("mail-send", { token: token3, key: "editorial", to: "a@example.ru", subject: "Т", text: "Текст" });
  check("письмо без подтверждения не уходит", r.ok === false && r.code === 428, r);
  r = await call("mail-send", { token: token3, key: "editorial", to: "a@example.ru", subject: "Т", text: "Текст", confirm: true });
  check("письмо из ненастроенного ящика не уходит", r.ok === false && r.code === 409, r);
  r = await call("mail-templates", { token: token3 });
  check("шаблоны писем доступны редакции", r.ok === true && r.templates.length >= 13, r && r.templates && r.templates.length);
  r = await call("mail-template-preview", { token: token3, key: "confirm_code" });
  check("предпросмотр шаблона собирает письмо", r.ok === true && /482913/.test(r.html) && /smenakontenta/.test(r.html), r);
  r = await call("mail-template-save", { token: token2b, key: "welcome", subject: "Взлом" });
  check("шаблоны меняет только администрация", r.ok === false && r.code === 403, r);
  r = await call("mail-log", { token: token2b });
  check("журнал писем закрыт участнику", r.ok === false && r.code === 403, r);
  r = await call("mail-log", { token: token3 });
  check("журнал писем ведётся", r.ok === true && Array.isArray(r.entries), r && r.entries && r.entries.length);

  // 18. ПРИЁМ В КОМАНДУ: заявка, тест, чек-лист, согласование
  r = await call("hiring-apply", { token: token2b, position: "Автор текстов", motivation: "Хочу писать про городские события." });
  check("заявка в команду подаётся", r.ok === true && r.application.stage === "test", r);
  r = await call("hiring-apply", { token: token2b, position: "Автор текстов", motivation: "Хочу писать про городские события." });
  check("вторая заявка не создаётся", r.ok === false && r.code === 409, r);
  r = await call("hiring-test", { token: token2b });
  check("тест выдаёт вопросы без ответов",
    r.ok === true && r.questions.length >= 8 && r.questions.every((q) => q.right === undefined), r);
  const wrongAnswers = {};
  r.questions.forEach((q) => { wrongAnswers[q.id] = q.options.length - 1; });
  r = await call("hiring-test-submit", { token: token2b, answers: wrongAnswers });
  check("проваленный тест не пускает дальше", r.ok === true && r.passed === false && r.stage === "test", r);
  const goodAnswers = {};
  r = await call("hiring-test", { token: token2b });
  r.questions.forEach((q) => { goodAnswers[q.id] = 0; });
  r = await call("hiring-test-submit", { token: token2b, answers: goodAnswers });
  check("сданный тест переводит на чек-лист", r.ok === true && r.passed === true && r.stage === "checklist", r);

  r = await call("hiring-list", { token: token2b });
  check("заявки видит только редакция", r.ok === false && r.code === 403, r);
  r = await call("hiring-list", { token: token3 });
  const myApp = r.ok ? r.applications.find((a) => a.userId === second.id) : null;
  check("редакция видит заявку", !!myApp, r);
  r = await call("hiring-decide", { token: token3, id: myApp.id, decision: "approve" });
  check("принять без чек-листа нельзя", r.ok === false && r.code === 409 && /чек-лист/i.test(r.error), r);

  const items = myApp.checklist.map((c) => c.key);
  for (const key of items) {
    await call("hiring-checklist", { token: token3, id: myApp.id, key, ok: true });
  }
  r = await call("hiring-decide", { token: token3, id: myApp.id, decision: "approve" });
  check("после чек-листа приём проходит", r.ok === true && r.application.stage === "approved", r);
  r = await call("user-card", { token: token3, id: second.id });
  check("принятый стал сотрудником", r.ok === true && r.user && r.user.access === "Сотрудник", r && r.user);

  r = await call("hiring-decide", { token: token3, id: myApp.id, decision: "reject", note: "" });
  check("отказ без причины не принимается", r.ok === false, r);

  r = await call("admin-log", { token: token3 });
  check("в журнале есть приём в команду",
    r.ok === true && r.entries.some((e) => /приём в команду/.test(e.action || "")), r && r.entries && r.entries[0]);

  // 18б. МЕДИАШКОЛА-ПЛАТФОРМА: набор → приём → заявка → зачисление → задания → работы
  r = await call("school-cohort-create", { token: token2b, name: "Набор 001" });
  check("набор создаёт только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-cohort-create", { token: token3, name: "Набор 001" });
  check("набор создаётся с закрытым приёмом", r.ok === true && r.cohort && r.cohort.open === false, r);
  const cohortId = r.ok ? r.cohort.id : "";
  r = await call("school-apply", { token: token2b, direction: "Фотография", motivation: "Снимаю город и людей: серии о районах и людях рядом." });
  check("пока приём закрыт, заявка не принимается", r.ok === false && r.code === 409, r);
  r = await call("school-cohort-set", { token: token3, id: cohortId, open: true });
  check("приём открывается редакцией", r.ok === true && r.cohort.open === true, r);
  r = await call("school-apply", { token: token2b, direction: "Непонятно что", motivation: "Снимаю город и людей: серии о районах и людях рядом." });
  check("направление только из списка", r.ok === false && r.code === 400, r);
  r = await call("school-apply", { token: token2b, direction: "Интервью", motivation: "Коротко" });
  check("короткая мотивация не проходит", r.ok === false && r.code === 400, r);
  r = await call("school-apply", { token: token2b, direction: "Фотография", motivation: "Снимаю город и людей: серии о районах и людях рядом." });
  check("заявка в медиашколу подаётся", r.ok === true && r.application.status === "pending", r);
  r = await call("school-apply", { token: token2b, direction: "Фотография", motivation: "Снимаю город и людей: серии о районах и людях рядом." });
  check("вторая заявка в школу не создаётся", r.ok === false && r.code === 409, r);
  r = await call("school-mine", { token: token2b });
  check("свой статус заявки виден", r.ok === true && r.application.status === "pending", r);
  r = await call("school-list", { token: token2b });
  check("список школы видит только редакция", r.ok === false && r.code === 403, r);
  r = await call("school-list", { token: token3 });
  const schoolApp = r.ok ? r.applications.find((a) => a.userId === second.id) : null;
  check("редакция видит заявку в школу", !!schoolApp, r);
  r = await call("school-decide", { token: token2b, id: (schoolApp || {}).id, decision: "approve" });
  check("решение принимает редакция, не автор", r.ok === false && r.code === 403, r);
  r = await call("school-decide", { token: token3, id: (schoolApp || {}).id, decision: "reject", note: "" });
  check("отказ без причины не принимается", r.ok === false, r);
  r = await call("school-decide", { token: token3, id: (schoolApp || {}).id, decision: "reject", note: "Пока не хватает деталей — пришлите серию ещё раз" });
  check("отказ с причиной сохраняется", r.ok === true && r.application.status === "rejected", r);
  r = await call("school-apply", { token: token2b, direction: "Интервью", motivation: "После отказа пробую снова: готовлю вопросы для разговоров с героями района." });
  check("после отказа можно подать снова", r.ok === true && r.application.status === "pending", r);
  r = await call("school-decide", { token: token3, id: r.ok ? r.application.id : "", decision: "approve" });
  check("редакция принимает в школу", r.ok === true && r.application.status === "accepted", r);
  r = await call("school-mine", { token: token2b });
  check("принятый видит статус «accepted»", r.ok === true && r.application.status === "accepted", r);
  r = await call("school-cohorts", { token: token3 });
  check("в платформе видны заявки", r.ok === true && (r.applications || []).length >= 1, r);
  r = await call("school-enroll", { token: token3, appId: r.ok ? (r.applications.find((a) => a.userId === second.id) || {}).id : "", cohortId: cohortId });
  check("принятого зачисляют в набор", r.ok === true && r.application && r.application.cohortId === cohortId, r);
  r = await call("school-assignment-add", { token: token3, cohortId: cohortId,
    title: "Задание 1: портрет двора", brief: "Снимите серию из 10 кадров об одном дворе и выберите три лучших.", dueAt: "2026-12-01" });
  check("задание добавляется в набор", r.ok === true && r.assignment && r.assignment.order === 1, r);
  const assignmentId = r.ok ? r.assignment.id : "";
  r = await call("school-assignment-set", { token: token2b, id: assignmentId, title: "Нельзя менять от ученика" });
  check("ученик не может редактировать задание курса", r.ok === false && r.code === 403, r);
  r = await call("school-assignment-delete", { token: token2b, id: assignmentId });
  check("ученик не может удалять задание курса", r.ok === false && r.code === 403, r);
  r = await call("school-assignment-set", { token: token3, id: assignmentId, title: "Задание 1: портрет двора · обновлено" });
  check("редакция меняет задание, сохраняя его дедлайн и привязки", r.ok === true &&
    r.assignment.title.indexOf("обновлено") !== -1 && r.assignment.dueAt === "2026-12-01" && r.assignment.cohortId === cohortId, r);
  r = await call("school-assignment-set", { token: token3, id: assignmentId, dueAt: "2026-02-30" });
  check("редакция не может сохранить несуществующий дедлайн", r.ok === false && r.code === 400, r);
  r = await call("school-assignment-set", { token: token3, id: assignmentId, brief: "Коротко" });
  check("описание задания сохраняет минимальную длину", r.ok === false && r.code === 400, r);
  r = await call("school-assignments", { token: token2b, cohortId: cohortId });
  check("обновлённое задание сразу видно ученику", r.ok === true && r.assignments.some((a) => a.id === assignmentId && /обновлено/.test(a.title)), r);
  r = await call("reg", { name: "Без школы", email: "noschool@example.ru", pass: "parol1234", region: "moskva" });
  const tokenNoSchool = r.ok ? r.token : "";
  const meNoSchool = await call("me", { token: tokenNoSchool });
  r = await call("school-assignments", { token: tokenNoSchool, cohortId: cohortId });
  check("чужой набор не раскрывает список заданий", r.ok === false && r.code === 403, r);
  r = await call("school-chat-list", { token: tokenNoSchool, cohortId: cohortId });
  check("чат набора закрыт незачисленным", r.ok === false && r.code === 403, r);
  r = await call("school-chat-send", { token: tokenNoSchool, cohortId: cohortId, text: "Посторонний" });
  check("незачисленный не пишет в чат", r.ok === false && r.code === 403, r);
  r = await call("school-chat-send", { token: token2b, cohortId: cohortId, text: "Вопрос преподавателю" });
  check("ученик отправляет сообщение в чат", r.ok === true && !!r.message.id, r);
  const schoolMessageId = r.ok ? r.message.id : "";
  r = await call("school-chat-list", { token: token3, cohortId: cohortId });
  check("редакция видит сообщения своего курса и может их удалить", r.ok === true && r.messages.some(m => m.id === schoolMessageId && m.text === "Вопрос преподавателю" && m.canDelete && !m.userId), r);
  r = await call("school-chat-send", { token: token3, cohortId: cohortId, text: "Ответ преподавателя" });
  const teacherMessageId = r.ok ? r.message.id : "";
  r = await call("school-chat-delete", { token: token2b, cohortId: cohortId, id: teacherMessageId });
  check("ученик не удаляет чужое сообщение", r.ok === false && r.code === 403, r);
  r = await call("school-chat-delete", { token: token2b, cohortId: cohortId, id: schoolMessageId });
  check("ученик удаляет своё сообщение", r.ok === true, r);
  r = await call("school-chat-delete", { token: token3, cohortId: cohortId, id: teacherMessageId });
  check("преподаватель удаляет своё сообщение", r.ok === true, r);
  r = await call("school-chat-send", { token: token2b, cohortId: cohortId, text: "Сообщение для модерации" });
  const moderatedId = r.ok ? r.message.id : "";
  r = await call("school-chat-delete", { token: token3, cohortId: cohortId, id: moderatedId });
  check("редакция может модерировать сообщение ученика", r.ok === true, r);
  r = await call("school-calendar", { token: tokenNoSchool, cohortId: cohortId });
  check("календарь закрыт для незачисленного участника", r.ok === false && r.code === 403, r);
  r = await call("school-event-add", { token: token2b, cohortId: cohortId, title: "Встреча редакции",
    type: "meeting", startsAt: "2026-12-05T18:30" });
  check("события календаря добавляет только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-event-add", { token: token3, cohortId: cohortId, type: "office_hours",
    title: "Вопросы и ответы с редактором", description: "Обсудим темы, источники и вопросы к первому заданию.",
    startsAt: "2026-12-05T18:30", endsAt: "2026-12-05T19:30", link: "https://meet.example.test/school" });
  check("редакция добавляет встречу в календарь", r.ok === true && r.event && r.event.type === "office_hours", r);
  const calendarEventId = r.ok ? r.event.id : "";
  r = await call("school-calendar", { token: token2b, cohortId: cohortId, from: "2026-12-01", to: "2026-12-31" });
  check("календарь ученика объединяет дедлайн задания и событие редакции",
    r.ok === true && r.events.some((e) => e.type === "deadline" && /портрет двора/i.test(e.title)) &&
    r.events.some((e) => e.id === calendarEventId && e.link === "https://meet.example.test/school"), r);
  r = await call("school-calendar", { token: token2b, cohortId: cohortId, from: "2026-12-31", to: "2026-12-01" });
  check("календарь отклоняет перевёрнутый диапазон", r.ok === false && r.code === 400, r);
  r = await call("school-event-set", { token: token3, id: calendarEventId, title: "Вопросы редакции · обновлено" });
  check("событие календаря можно изменить", r.ok === true && /обновлено/.test(r.event.title), r);
  r = await call("school-event-delete", { token: token2b, id: calendarEventId });
  check("ученик не может удалить событие календаря", r.ok === false && r.code === 403, r);
  r = await call("school-event-delete", { token: token3, id: calendarEventId });
  check("редакция удаляет событие календаря", r.ok === true, r);
  r = await call("user-card", { token: token3, id: second.id });
  check("в карточке участника видны набор и прогресс школы",
    r.ok === true && r.school && r.school.status === "accepted" && r.school.cohortName === "Набор 001" &&
    typeof r.school.total === "number" && typeof r.school.accepted === "number" &&
    typeof r.school.points === "number" && typeof r.school.done === "boolean",
    r.ok ? r.school : r);
  r = await call("user-card", { token: token3, id: meNoSchool.user.id });
  check("у участника без заявки в школу блок школы пуст", r.ok === true && r.school === null, r.ok ? r.school : r);
  r = await call("school-module-add", { token: token2b, cohortId: cohortId, title: "Модуль", body: "Текст" });
  check("модули добавляет только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-module-add", { token: token3, cohortId: cohortId, assignmentId: assignmentId,
    title: "Модуль 1: герой в кадре", body: "Смотрите на героя, а не на улицу: один человек, одно действие.",
    checklist: "Три кадра с героем, подписи с именами", videoUrl: "https://example.org/lesson.mp4", slidesUrl: "https://example.org/slides.pdf" });
  check("модуль добавляется к заданию с видео и презентацией", r.ok === true && r.module && r.module.assignmentId === assignmentId && r.module.videoUrl === "https://example.org/lesson.mp4" && r.module.slidesUrl === "https://example.org/slides.pdf", r);
  const moduleId = r.ok ? r.module.id : "";
  r = await call("school-module-complete", { token: tokenNoSchool, moduleId: moduleId });
  check("урок нельзя отметить без зачисления в набор", r.ok === false && r.code === 403, r);
  r = await call("school-module-complete", { token: token2b, moduleId: moduleId });
  check("ученик отмечает урок пройденным и получает баллы", r.ok === true && r.completed === true && r.awarded === 2, r);
  r = await call("school-module-complete", { token: token2b, moduleId: moduleId });
  check("повторная отметка урока не начисляет баллы повторно", r.ok === true && r.awarded === 0, r);
  r = await call("school-module-set", { token: token3, id: moduleId, videoUrl: "javascript:alert(1)" });
  check("небезопасная ссылка на видео в уроке отклоняется", r.ok === false, r);
  r = await call("school-module-set", { token: token3, id: moduleId, checklist: "Три кадра с героем, подписи с именами, звук чистый" });
  check("модуль правится", r.ok === true && /звук чистый/.test(r.module.checklist), r);
  r = await call("school-my-course", { token: token2b });
  check("курс показывает задание, пройденный урок и материал",
    r.ok === true && (r.assignments || []).length === 1 && (r.subs || []).length === 0 &&
    (r.modules || []).length === 1 && /звук чистый/.test(r.modules[0].checklist) && r.modules[0].videoUrl === "https://example.org/lesson.mp4" && r.modules[0].slidesUrl === "https://example.org/slides.pdf" &&
    (r.completedModules || []).indexOf(moduleId) !== -1, r);
  r = await call("school-cohort-students", { token: token3, cohortId: cohortId });
  check("прогресс ученика по урокам виден редакции",
    r.ok === true && r.students.length === 1 && r.students[0].modulesDone === 1 && r.students[0].modulesTotal === 1, r.ok ? r.students : r);
  r = await call("school-sub-send", { token: token2b, assignmentId: assignmentId, text: "Коротко" });
  check("слишком короткая работа не принимается", r.ok === false, r);
  r = await call("school-sub-send", { token: token2b, assignmentId: assignmentId,
    text: "Снял пять кадров у двора на Лесной: утро, скамейка, дворник, велосипеды и закат.",
    aiNote: "ИИ помог с планом кадров, снимал сам" });
  check("работа сдаётся с полем про ИИ", r.ok === true && r.submission && r.submission.attempt === 1, r);
  const subId = r.ok ? r.submission.id : "";
  r = await call("school-assignment-delete", { token: token3, id: assignmentId });
  check("задание с отправленной работой нельзя удалить вместе с историей ученика",
    r.ok === false && r.code === 409 && /работы/.test(r.error || ""), r);
  r = await call("school-my-course", { token: token2b });
  check("в курсе видна сданная работа", r.ok === true && r.subs.some((x) => x.status === "pending"), r);
  r = await call("school-sub-review", { token: token2b, id: subId, decision: "accepted", points: 10, groupNote: "Группе: смотрите на третий кадр" });
  check("разбор делает только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-sub-review", { token: token3, id: subId, decision: "accepted", points: 12,
    groupNote: "Сильная серия: третий кадр — лучший, подпись короткая.",
    personalNote: "Пятый кадр переснимите ближе.", aiChecked: true });
  check("работа принимается с баллами и разбором", r.ok === true && r.submission.status === "accepted" && r.submission.points === 12, r);
  r = await call("school-my-course", { token: token2b });
  check("в курсе видны баллы и групповой разбор",
    r.ok === true && r.points >= 12 && r.subs.some((x) => /третий кадр/.test(x.groupNote || "")), r);
  r = await call("school-cohort-csv", { token: token2b, cohortId: cohortId });
  check("CSV собирает только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-cohort-csv", { token: token3, cohortId: cohortId });
  {
    const csv = r.ok ? Buffer.from(r.data, "base64").toString("utf8") : "";
    check("CSV выгрузка содержит ученика и баллы",
      r.ok === true && /Тест Второй/.test(csv) && /принято, 12 б\./.test(csv) && /Баллы всего/.test(csv),
      r.ok ? csv.slice(0, 200) : r);
    check("CSV с BOM для Excel", csv.charCodeAt(0) === 0xfeff);
  }
  r = await call("mail-log", { token: token3 });
  check("письмо о новом задании ушло ученику",
    r.ok === true && r.entries.some((e) => e.template === "school_assignment_new" && /Новое задание/.test(e.subject || "")),
    r.ok ? r.entries.slice(0, 3) : r);
  r = await call("school-module-delete", { token: token3, id: moduleId });
  check("модуль удаляется", r.ok === true, r);
  // 18б2. ОЧЕРЕДЬ МАТЕРИАЛОВ: автор и прошлый вердикт в карточке редакции
  const confirmQ = await makeConfirm(token3);
  /* материал от этап-автора: подаём сам — вернуть на правки, подать снова,
     и у нового материала редакция должна увидеть прошлый вердикт и автора */
  const qArticle = {
    token: token2b, authorKey: "school-test-author", requestId: "q-submit-0001",
    title: "Двор на Лесной: серия кадров",
    excerpt: "Материал для проверки очереди публикаций.",
    body: "Текст материала для проверки очереди. ".repeat(10),
    topic: "Город", format: "Статья", region: "moskva",
  };
  r = await call("school-mine", { token: token2b });
  r = await call("submit", qArticle);
  check("материал для очереди подан", r.ok === true, r);
  r = await call("queue", { token: token3 });
  check("очередь отдаёт авторId редакции",
    r.ok === true && r.pending.some((p) => typeof p.authorId === "string" && p.authorId !== ""), r.ok ? r.pending[0] : r);
  const qPost = r.ok ? r.pending.filter((p) => p.authorId)[0] : null;
  r = await call("review", { token: token3, confirm: confirmQ, id: qPost ? qPost.id : "",
    decision: "reject", note: "В третьем абзаце нет источника цифры" });
  check("материал возвращён с замечанием", r.ok === true, r);
  r = await call("submit", Object.assign({}, qArticle, { requestId: "q-submit-0002",
    title: "Двор на Лесной: серия кадров, вторая версия" }));
  check("повторный материал подан", r.ok === true, r);
  r = await call("queue", { token: token3 });
  check("новый материал того же автора показывает прошлый вердикт и автора",
    r.ok === true && r.pending.some((p) => /источника цифры/.test(p.previousNote || "") && p.authorId),
    r.ok ? r.pending.map((p) => [p.title, p.previousNote || "-"]) : r);

  // 18в. ЭТАП 3: тест с автопроверкой, напоминание, дневник
  r = await call("school-quiz-add", { token: token2b, cohortId: cohortId, title: "Тест", questions: [] });
  check("тест добавляет только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-quiz-add", { token: token3, cohortId: cohortId, title: "Тест: факт-чекинг",
    questions: [
      { text: "Что делать с цифрой без источника?",
        options: [{ text: "Проверить первоисточник", correct: true }, { text: "Опубликовать как есть", correct: false }],
        explanation: "Цифра без источника не публикуется." },
      { text: "Кого цитируем дословно?",
        options: [{ text: "Только героя интервью", correct: false }, { text: "Героя и официальных лиц с проверкой", correct: true }],
        explanation: "Дословная цитата — с согласия и проверкой." },
    ] });
  check("тест создаётся с вопросами и правильными ответами", r.ok === true && r.quiz && r.quiz.questions.length === 2, r);
  const quizId = r.ok ? r.quiz.id : "";
  r = await call("school-my-course", { token: token2b });
  const studentQuiz = r.ok ? (r.quizzes || []).filter((x) => x.id === quizId)[0] : null;
  check("ученику виден тест набора без ключа ответов",
    !!studentQuiz && studentQuiz.questions.every((q) => !("explanation" in q) &&
      q.options.every((o) => !("correct" in o))), studentQuiz);
  r = await call("school-quizzes", { token: tokenNoSchool, cohortId: cohortId });
  check("список тестов чужого набора закрыт", r.ok === false && r.code === 403, r);
  r = await call("school-quizzes", { token: token2b, cohortId: cohortId });
  check("endpoint тестов не раскрывает правильные ответы ученику",
    r.ok === true && r.quizzes.filter((q) => q.id === quizId).every((q) => q.questions.every((item) =>
      !("explanation" in item) && item.options.every((o) => !("correct" in o)))), r);
  r = await call("school-quiz-submit", { token: token2b, quizId: quizId,
    answers: [{ questionId: r.ok ? r.quizzes[0].questions[0].id : "", optionIndex: 1 },
              { questionId: r.ok ? r.quizzes[0].questions[1].id : "", optionIndex: 1 }] });
  check("неверные ответы дают «не зачёт» с пояснением",
    r.ok === true && r.passed === false && r.score === 50 &&
    r.detail[0].correctIndex === 0 && r.detail[1].correctIndex === 1, r);
  const firstQid = r.ok && r.detail ? r.detail[0].questionId : "";
  const secondQid = r.ok && r.detail ? r.detail[1].questionId : "";
  r = await call("school-my-course", { token: token2b });
  check("попытка ученика видна в курсе",
    r.ok === true && r.myQuiz && r.myQuiz[quizId] && r.myQuiz[quizId].score === 50, r && r.myQuiz);
  r = await call("school-quiz-submit", { token: token2b, quizId: quizId,
    answers: [{ questionId: firstQid, optionIndex: 1 }, { questionId: secondQid, optionIndex: 1 }] });
  check("повторная попытка считается", r.ok === true && r.attempt === 2, r);
  r = await call("school-quiz-submit", { token: token2b, quizId: quizId,
    answers: [{ questionId: firstQid, optionIndex: 0 }, { questionId: secondQid, optionIndex: 1 }] });
  check("зачёт с пересдачи начисляет баллы один раз",
    r.ok === true && r.passed === true && r.score === 100 && r.awarded === 5, r);
  r = await call("school-quiz-submit", { token: token2b, quizId: quizId,
    answers: [{ questionId: firstQid, optionIndex: 0 }, { questionId: secondQid, optionIndex: 1 }] });
  check("повторный зачёт не начисляет баллы второй раз",
    r.ok === true && r.passed === true && r.awarded === 0, r);
  r = await call("school-quiz-results", { token: token2b, cohortId: cohortId });
  check("результаты тестов видит только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-quiz-results", { token: token3, cohortId: cohortId });
  check("редакция видит попытки ученика", r.ok === true && r.results.length >= 3, r);
  r = await call("school-diary", { token: token2b, cohortId: cohortId });
  check("дневник закрыт участнику", r.ok === false && r.code === 403, r);
  r = await call("school-diary", { token: token3, cohortId: cohortId });
  check("дневник показывает сдачи, разборы и тесты",
    r.ok === true && r.events.some((e) => e.kind === "submitted") &&
    r.events.some((e) => e.kind === "accepted") && r.events.some((e) => /тест/.test(e.text || "")), r.ok ? r.events.slice(0, 5) : r);
  r = await call("school-sub-remind", { token: token2b, subId: subId });
  check("напоминание отправляет только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-sub-remind", { token: token3, subId: subId });
  check("напоминание об ушедшей работе отправляется", r.ok === true && r.sent === true, r);
  r = await call("mail-log", { token: token3 });
  check("письмо-напоминание в журнале отправок",
    r.ok === true && r.entries.some((e) => e.template === "school_homework_reminder"), r.ok ? r.entries.slice(0, 3) : r);
  // 18б4. ГРАФИК АКТИВНОСТИ НАБОРА: сдачи, проверки и тесты по неделям
  r = await call("reg", { name: "Наблюдатель Графика", email: "observer@example.ru", pass: "parol1234", region: "moskva" });
  const tokenObs = r.ok ? r.token : "";
  r = await call("school-activity", { token: tokenObs, cohortId: cohortId });
  check("график активности видит только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-activity", { token: token3, cohortId: "scg_net" });
  check("активность несуществующего набора — 404", r.ok === false && r.code === 404, r);
  r = await call("school-activity", { token: token3, cohortId: cohortId });
  const weeksA = r.ok ? r.weeks : [];
  check("график: 12 недель, у каждой понедельник и счётчики",
    r.ok === true && weeksA.length === 12 &&
    weeksA.every((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.start) &&
      typeof w.sent === "number" && typeof w.reviewed === "number" &&
      typeof w.accepted === "number" && typeof w.quizzes === "number" && typeof w.quizPassed === "number"),
    r.ok ? weeksA.slice(0, 3) : r);
  const curWk = weeksA[weeksA.length - 1];
  const pd = (x) => String(x).padStart(2, "0");
  const mondayD = new Date();
  mondayD.setDate(mondayD.getDate() - ((mondayD.getDay() + 6) % 7));
  const monday = mondayD.getFullYear() + "-" + pd(mondayD.getMonth() + 1) + "-" + pd(mondayD.getDate());
  check("последняя неделя — текущая, с работами и тестом",
    !!curWk && curWk.start === monday && curWk.sent >= 1 && curWk.reviewed >= 1 &&
    curWk.accepted >= 1 && curWk.quizzes >= 1 && curWk.quizPassed >= 1,
    { start: curWk && curWk.start, monday: monday, curWk: curWk });
  check("итоги графика сходятся с суммой недель",
    r.ok === true && r.totals.sent === weeksA.reduce((a, w) => a + w.sent, 0) &&
    r.totals.quizzes === weeksA.reduce((a, w) => a + w.quizzes, 0) &&
    r.totals.quizPassed === weeksA.reduce((a, w) => a + w.quizPassed, 0),
    r.ok ? r.totals : r);
  r = await call("school-quiz-delete", { token: token3, id: quizId });
  check("тест удаляется", r.ok === true, r);

  // PDF-тесты используют нейтральные синтетические JPEG вместо персональных подписей.
  // Они живут только в php-wasm; рабочие подписи не считываются и не копируются.
  await php.mkdir("/smena-data/signatures");
  await php.writeFile("/smena-data/signatures/sign-sirik.jpg", blankJpegProbe);
  await php.writeFile("/smena-data/signatures/sign-ilin.jpg", blankJpegProbe);

  // 18г. ВЫПУСК: ученики набора, справка о курсе, приглашения
  r = await call("school-cohort-students", { token: token2b, cohortId: cohortId });
  check("список набора закрыт участнику", r.ok === false && r.code === 403, r);
  r = await call("school-cohort-students", { token: token3, cohortId: cohortId });
  check("список набора показывает ученика с прогрессом",
    r.ok === true && r.students.length === 1 && r.students[0].name === "Тест Второй" &&
    r.students[0].total === 1 && r.students[0].accepted === 1, r.ok ? r.students : r);
  const gradUserId = r.ok ? r.students[0].userId : "";
  r = await call("school-graduation-pdf", { token: token2b, userId: gradUserId });
  check("справку выдаёт только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-graduation-pdf", { token: token3, userId: gradUserId });
  {
    const pdfHead = r.ok && r.data ? Buffer.from(r.data, "base64").toString("latin1").slice(0, 5) : "";
    check("справка о курсе собирается как PDF", r.ok === true && pdfHead === "%PDF-", r.ok ? r.filename : r);
    check("баллы за курс начислены один раз (25 б.)", r.ok === true && r.awarded === 25, r.ok ? r.awarded : r);
  }
  r = await call("school-graduation-pdf", { token: token3, userId: gradUserId });
  check("повторная справка не начисляет баллы", r.ok === true && r.awarded === 0, r.ok ? r.awarded : r);
  r = await call("school-invite", { token: token2b, cohortId: cohortId });
  check("приглашения рассылает только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-cohort-set", { token: token3, id: cohortId, open: false });
  r = await call("school-invite", { token: token3, cohortId: cohortId });
  check("приглашать можно только при открытом приёме", r.ok === false && r.code === 409, r);
  r = await call("school-cohort-set", { token: token3, id: cohortId, open: true });
  /* адресат приглашения: свежий участник без заявки (first — директор, second — сотрудник с заявкой) */
  r = await call("reg", { name: "Аня Приглашённая", email: "invite@example.ru", pass: "parol1234", region: "moskva" });
  check("участник для приглашения зарегистрирован", r.ok === true, r);
  /* приглашение идёт только на подтверждённую почту: отмечаем verified в обеих папках данных */
  {
    for (const dir of ["/smena-data", "/site/api/data"]) {
      try {
        const users = JSON.parse(await readText(dir + "/users.json"));
        for (const u of users) { u.emailVerified = true; if (u.status === "pending_email") u.status = "active"; }
        await php.writeFile(dir + "/users.json", JSON.stringify(users));
      } catch (e) {}
    }
  }
  r = await call("school-invite", { token: token3, cohortId: cohortId });
  check("приглашения уходят без заявок, ученику не уходят",
    r.ok === true && r.sent >= 1 && typeof r.skipped === "number", r);

  // 18б3. ПОСТ-АНОНС НАБОРА: черновики для соцсетей из данных набора
  r = await call("school-post-draft", { token: token2b, cohortId: cohortId });
  check("черновики постов делает только редакция школы", r.ok === false && r.code === 403, r);
  r = await call("school-post-draft", { token: token3, cohortId: "scg_net" });
  check("несуществующий набор — 404", r.ok === false && r.code === 404, r);
  r = await call("school-post-draft", { token: token3, cohortId: cohortId, tone: "warm", seed: 7 });
  check("черновики собираются: 3 варианта, ссылка и название на месте",
    r.ok === true && r.posts.length === 3 &&
    r.posts.every((t) => /smenakontenta\.ru\/school/.test(t) && /Набор 001|группу «Набор 001»|набор «Набор 001»/i.test(t)),
    r.ok ? r.posts.map((t) => t.slice(0, 60)) : r);
  const warmPosts = r.ok ? r.posts.slice() : [];
  r = await call("school-post-draft", { token: token3, cohortId: cohortId, tone: "warm", seed: 7 });
  check("одинаковый seed даёт одинаковые черновики", r.ok === true && JSON.stringify(r.posts) === JSON.stringify(warmPosts), r.ok ? r.posts[0].slice(0, 60) : r);
  r = await call("school-post-draft", { token: token3, cohortId: cohortId, tone: "warm", seed: 99 });
  check("другой seed меняет варианты", r.ok === true && JSON.stringify(r.posts) !== JSON.stringify(warmPosts), r.ok ? r.posts[0].slice(0, 60) : r);
  r = await call("school-post-draft", { token: token3, cohortId: cohortId, tone: "short", seed: 3 });
  check("короткий тон — короткие посты с ссылкой",
    r.ok === true && r.posts.length === 3 && r.posts.every((t) => t.length < 300 && /smenakontenta\.ru\/school/.test(t)),
    r.ok ? r.posts.map((t) => t.length) : r);
  r = await call("school-cohort-set", { token: token3, id: cohortId, open: false });
  r = await call("school-post-draft", { token: token3, cohortId: cohortId, tone: "official", seed: 5 });
  check("у закрытого набора черновик честно пишет о скором приёме",
    r.ok === true && r.posts.some((t) => /скоро|готовится/.test(t)), r.ok ? r.posts[0].slice(0, 80) : r);
  r = await call("school-cohort-set", { token: token3, id: cohortId, open: true });
  r = await call("mail-log", { token: token3 });
  check("письмо-приглашение в журнале отправок",
    r.ok === true && r.entries.some((e) => e.template === "school_invite" && /открыт/i.test(e.subject || "")),
    r.ok ? r.entries.slice(0, 3) : r);
  r = await call("admin-log", { token: token3 });
  check("в журнале есть медиашкола", r.ok === true && r.entries.some((e) => /медиашкол/.test(e.action || "")), r);

  // 18б4. ПРАВА МЕДИАШКОЛЫ: преподаватель, проверяющий и управление разделены
  r = await call("reg", { name: "Проверка ролей школы", email: "school-role-probe@example.ru", pass: "parol1234", region: "moskva" });
  const schoolRoleProbeToken = r.ok ? r.token : "";
  const schoolRoleProbeMe = await call("me", { token: schoolRoleProbeToken });
  const schoolRoleProbeId = schoolRoleProbeMe && schoolRoleProbeMe.user ? schoolRoleProbeMe.user.id : "";
  let schoolRoleUsers = await readData("users.json") || [];
  schoolRoleUsers = schoolRoleUsers.map((u) => u.id === schoolRoleProbeId
    ? Object.assign({}, u, { emailVerified: true, status: "active", access: "Пользователь", perms: { "+": ["school.teach"], "-": [] } })
    : u);
  await writeData("users.json", schoolRoleUsers);
  check("фикстура проверяет полномочия медиашколы отдельного пользователя", !!schoolRoleProbeId, schoolRoleProbeMe);
  async function setSchoolRoleProbeCaps(caps) {
    const users = await readData("users.json") || [];
    await writeData("users.json", users.map((u) => u.id === schoolRoleProbeId
      ? Object.assign({}, u, { access: "Пользователь", perms: { "+": caps.slice(), "-": [] } })
      : u));
  }
  r = await call("school-cohort-create", { token: schoolRoleProbeToken, name: "Преподаватель не управляет наборами" });
  check("school.teach не создаёт и не открывает наборы", r.ok === false && r.code === 403, r);
  r = await call("school-sub-queue", { token: schoolRoleProbeToken, cohortId: cohortId });
  check("school.teach без school.review не читает очередь работ", r.ok === false && r.code === 403, r);
  r = await call("school-sub-review", { token: schoolRoleProbeToken, id: subId, decision: "returned", points: 0 });
  check("school.teach без school.review не принимает решения", r.ok === false && r.code === 403, r);
  r = await call("school-sub-remind", { token: schoolRoleProbeToken, subId: subId });
  check("school.teach без school.review не рассылает напоминания", r.ok === false && r.code === 403, r);
  r = await call("school-assignment-add", { token: schoolRoleProbeToken, cohortId: cohortId,
    title: "Задание преподавателя", brief: "Добавлено преподавателем без доступа к проверке работ." });
  check("school.teach может вести задания курса", r.ok === true && r.assignment && r.assignment.order === 2, r);
  const roleProbeAssignmentId = r.ok ? r.assignment.id : "";
  r = await call("school-assignment-set", { token: schoolRoleProbeToken, id: roleProbeAssignmentId,
    title: "Задание преподавателя · обновлено" });
  check("school.teach редактирует задание без права проверки работ", r.ok === true && /обновлено/.test(r.assignment.title), r);
  r = await call("school-module-add", { token: schoolRoleProbeToken, cohortId: cohortId, assignmentId: roleProbeAssignmentId,
    title: "Урок преподавателя", body: "Материал курса создан ролью преподавателя для проверки прав." });
  check("school.teach может добавлять учебные модули", r.ok === true && r.module && r.module.assignmentId === roleProbeAssignmentId, r);
  r = await call("school-quiz-add", { token: schoolRoleProbeToken, cohortId: cohortId, assignmentId: roleProbeAssignmentId,
    title: "Тест преподавателя", questions: [{ text: "Как проверить факт?", options: [
      { text: "Найти первоисточник", correct: true }, { text: "Повторить слух", correct: false }], explanation: "Начните с первоисточника." }] });
  check("school.teach может создавать тесты", r.ok === true && r.quiz && r.quiz.questions.length === 1, r);
  r = await call("school-assignment-delete", { token: schoolRoleProbeToken, id: roleProbeAssignmentId });
  check("задание с привязанными уроком и тестом нельзя удалить", r.ok === false && r.code === 409, r);
  r = await call("school-assignment-add", { token: schoolRoleProbeToken, cohortId: cohortId,
    title: "Временное задание преподавателя", brief: "Это задание создано для проверки безопасного удаления." });
  const disposableAssignmentId = r.ok && r.assignment ? r.assignment.id : "";
  check("преподаватель создаёт самостоятельное задание для группы", !!disposableAssignmentId, r);
  r = await call("school-assignment-delete", { token: schoolRoleProbeToken, id: disposableAssignmentId });
  check("преподаватель удаляет пустое задание без связанных работ", r.ok === true, r);
  r = await call("school-event-add", { token: schoolRoleProbeToken, cohortId: cohortId, title: "Встреча преподавателя",
    type: "meeting", startsAt: "2026-12-20T18:30" });
  check("school.teach может вести календарь набора", r.ok === true && r.event && r.event.title === "Встреча преподавателя", r);

  await setSchoolRoleProbeCaps(["school.review"]);
  r = await call("school-sub-queue", { token: schoolRoleProbeToken, cohortId: cohortId });
  check("school.review видит очередь только своего набора", r.ok === true && r.subs.some((s) => s.id === subId), r);
  r = await call("school-assignment-add", { token: schoolRoleProbeToken, cohortId: cohortId,
    title: "Задание проверяющего", brief: "Проверяющий не меняет программу учебного набора." });
  check("school.review не добавляет задания", r.ok === false && r.code === 403, r);
  r = await call("school-assignment-set", { token: schoolRoleProbeToken, id: roleProbeAssignmentId, title: "Проверяющий не редактирует" });
  check("school.review не редактирует программу", r.ok === false && r.code === 403, r);
  r = await call("school-assignment-delete", { token: schoolRoleProbeToken, id: roleProbeAssignmentId });
  check("school.review не удаляет задания", r.ok === false && r.code === 403, r);
  r = await call("school-module-add", { token: schoolRoleProbeToken, cohortId: cohortId,
    title: "Урок проверяющего", body: "Проверяющий не меняет материалы учебной программы." });
  check("school.review не добавляет уроки", r.ok === false && r.code === 403, r);
  r = await call("school-quiz-add", { token: schoolRoleProbeToken, cohortId: cohortId, title: "Тест проверяющего", questions: [] });
  check("school.review не создаёт тесты", r.ok === false && r.code === 403, r);
  r = await call("school-event-add", { token: schoolRoleProbeToken, cohortId: cohortId, title: "Событие проверяющего",
    type: "meeting", startsAt: "2026-12-21T18:30" });
  check("school.review не меняет календарь", r.ok === false && r.code === 403, r);
  r = await call("school-cohort-create", { token: schoolRoleProbeToken, name: "Проверяющий не создаёт наборы" });
  check("school.review не управляет набором и приёмом", r.ok === false && r.code === 403, r);
  r = await call("school-sub-review", { token: schoolRoleProbeToken, id: subId, decision: "returned", points: 0,
    groupNote: "Проверка ролевого доступа: разбор возвращён с комментарием." });
  check("school.review может разбирать работу без прав на программу", r.ok === true && r.submission.status === "returned" && /ролевого доступа/.test(r.submission.groupNote), r);

  await setSchoolRoleProbeCaps(["school.manage"]);
  r = await call("school-cohort-create", { token: schoolRoleProbeToken, name: "Набор проверки прав" });
  check("school.manage управляет наборами", r.ok === true && r.cohort && r.cohort.open === false, r);
  const managedProbeCohortId = r.ok ? r.cohort.id : "";
  r = await call("school-chat-list", { token: token2b, cohortId: managedProbeCohortId });
  check("ученик не читает чат другого набора", r.ok === false && r.code === 403, r);
  r = await call("school-cohort-create", { token: schoolRoleProbeToken, name: "набор 001" });
  check("school.manage распознаёт дубликат набора без учёта регистра", r.ok === false && r.code === 409, r);
  r = await call("school-sub-queue", { token: schoolRoleProbeToken, cohortId: cohortId });
  check("school.manage может читать очередь для контроля", r.ok === true, r);
  r = await call("school-sub-review", { token: schoolRoleProbeToken, id: subId, decision: "accepted", points: 0,
    groupNote: "Без school.review решение запрещено." });
  check("school.manage без school.review не принимает решение по работе", r.ok === false && r.code === 403, r);
  r = await call("school-assignment-add", { token: schoolRoleProbeToken, cohortId: managedProbeCohortId,
    title: "Задание редакции", brief: "Создано редакцией школы с полномочием управления набором." });
  check("school.manage может подготовить программу набора", r.ok === true && !!r.assignment, r);
  const managedProbeAssignmentId = r.ok && r.assignment ? r.assignment.id : "";
  r = await call("school-assignment-set", { token: schoolRoleProbeToken, id: managedProbeAssignmentId,
    dueAt: "2027-01-15" });
  check("school.manage редактирует дедлайн программы", r.ok === true && r.assignment.dueAt === "2027-01-15", r);
  r = await call("school-assignment-delete", { token: schoolRoleProbeToken, id: managedProbeAssignmentId });
  check("school.manage удаляет задание без связанной истории", r.ok === true, r);

  // 19. ЗАДАЧИ: сотрудник видит свои, ставит только руководство
  r = await call("tasks-mine", { token: token2b });
  check("свои задачи открываются", r.ok === true && Array.isArray(r.tasks) && r.tasks.length === 0, r);
  r = await call("tasks-create", { token: token2b, title: "Сделать подборку", assignee: second.id });
  check("поставить задачу может только руководство", r.ok === false && r.code === 403, r);
  r = await call("tasks-create", { token: token3, title: "Подготовить подборку про театры", assignee: second.id, due: "2026-12-01", priority: "high" });
  check("руководство ставит задачу человеку", r.ok === true && r.task.status === "new", r);
  const taskId = r.ok ? r.task.id : "";
  r = await call("tasks-create", { token: token3, title: "Коротко" });
  check("задача без названия не создаётся", r.ok === false, r);
  r = await call("tasks-mine", { token: token2b });
  check("исполнитель видит свою задачу", r.ok === true && r.tasks.length === 1 && r.tasks[0].id === taskId, r);
  r = await call("tasks-update", { token: token2b, id: taskId, status: "in_work" });
  check("исполнитель меняет статус", r.ok === true && r.task.status === "in_work", r);
  r = await call("tasks-comment", { token: token2b, id: taskId, text: "Взял в работу, сроки понятны" });
  check("комментарий к задаче сохраняется", r.ok === true && r.task.comments.length === 1, r);
  r = await call("tasks-update", { token: token2b, id: taskId, title: "Переименовать" });
  check("исполнитель не переименовывает задачу", r.ok === true && r.task.title !== "Переименовать", r);
  r = await call("tasks-list", { token: token3 });
  check("редакция видит все задачи", r.ok === true && r.tasks.some((t) => t.id === taskId), r);

  // 21. ИИ-ПОМОЩНИК и ЯЩИКИ
  r = await call("ai-status", { token: token2b });
  check("помощник закрыт обычному участнику", r.ok === false && r.code === 403, r);
  r = await call("ai-status", { token: token3 });
  check("помощник отдаёт задания и состояние", r.ok === true && r.ai.hasKey === false && r.tasks.improve, r);
  r = await call("ai-save", { token: token2b, provider: "gemini" });
  check("ключ помощника меняет только администрация", r.ok === false && r.code === 403, r);
  r = await call("ai-save", { token: token3, provider: "gemini", key: "test-key-not-real" });
  check("ключ помощника сохраняется", r.ok === true && r.ai.hasKey === true, r);
  r = await call("ai-assist", { token: token3, task: "improve", text: "текст письма" });
  check("без настоящего ключа помощник честно падает",
    r.ok === false && (r.code === 502 || r.code === 409), r);

  r = await call("mailboxes-smtp-test", { token: token2b, key: "editorial" });
  check("проверка отправки закрыта участнику", r.ok === false && r.code === 403, r);
  r = await call("mailboxes-smtp-test", { token: token3, key: "editorial" });
  check("без пароля ящика отправку не проверить", r.ok === false && r.code === 409, r);

  // 22. ВЫДАЧА АДМИНКИ БЕЗ ПАРОЛЯ РЕДАКЦИИ
  r = await call("boss-grant", { token: token2b, email: "boss@example.ru" });
  check("участник не выдаёт доступ", r.ok === false && r.code === 403, r);
  r = await call("boss-grant", { token: token3, email: "boss@example.ru", access: "Главный администратор" });
  check("директор выдаёт доступ по почте", r.ok === true && r.access === "Главный администратор", r);
  check("для нового человека аккаунт создаётся", r.ok === true && r.created === true, r);

  // 23. ВХОД ПО КОДУ (вместо пароля редакции)
  r = await call("reg", { name: "Двухфакторный Тест", email: "twofa@example.ru", pass: "parol1234" });
  await verifyAll();
  const token4 = r.token;
  r = await call("twofa-enable", { token: token4, pass: "parol1234" }, "198.51.100.48");
  check("вход по коду включается паролем", r.ok === true && r.twofa === true, r);
  r = await call("login", { email: "twofa@example.ru", pass: "parol1234" });
  check("вход просит код из письма", r.ok === true && r.needCode === true, r);
  r = await call("login-2fa", { email: "twofa@example.ru", code: "000000" });
  check("неверный код не пускает и не раскрывает статус", r.ok === false && r.code === 401, r);
  r = await call("twofa-disable", { token: token4, pass: "parol1234" }, "198.51.100.48");
  check("вход по коду выключается паролем", r.ok === true && r.twofa === false, r);
  r = await call("login", { email: "twofa@example.ru", pass: "parol1234" });
  check("после выключения вход обычный", r.ok === true && !!r.token, r);

  // Одноразовая ссылка для смены пароля: хранится только хеш, имеет TTL и сгорает.
  r = await call("reg", { name: "Тест восстановления", email: "reset-link@example.ru", pass: "temporary-pass-1" });
  check("тестовый аккаунт для ссылки сброса создан", r.ok === true, r);
  const resetUserId = r.user && r.user.id;
  const resetOldToken = r.token;
  await verifyAll();
  const linkResponse = await call("recovery-link-request", { email: "reset-link@example.ru" });
  const genericLinkMessage = linkResponse.message || "";
  check("сброс по ссылке отвечает без раскрытия почты", linkResponse.ok === true &&
    !JSON.stringify(linkResponse).includes("reset-link@example.ru") && !JSON.stringify(linkResponse).includes("token"), linkResponse);
  const resetMail = JSON.parse(await readText("/site/api/mail-capture.json"));
  const resetMatch = (String(resetMail.text || "") + String(resetMail.html || ""))
    .match(/join#reset=([a-f0-9]{64})/i);
  check("на почту сформирована ссылка с токеном только во fragment URL", !!resetMatch, resetMail);
  const resetRawToken = resetMatch ? resetMatch[1] : "";
  let resetUsers = await readData("users.json") || [];
  let resetUser = resetUsers.find((u) => u.id === resetUserId);
  check("на сервере лежит только хеш ссылки", !!(resetUser && resetUser.resetTokenHash ===
    crypto.createHash("sha256").update(resetRawToken).digest("hex") && !JSON.stringify(resetUser).includes(resetRawToken)), resetUser);
  const unknownLinkResponse = await call("recovery-link-request", { email: "missing-reset@example.ru" });
  check("ответ на неизвестную почту неотличим от существующей", unknownLinkResponse.ok === true &&
    unknownLinkResponse.message === genericLinkMessage, { known: linkResponse, unknown: unknownLinkResponse });
  const resetDone = await call("recovery-link-reset", { token: resetRawToken, pass: "fresh-password-2" });
  check("одноразовая ссылка меняет пароль и завершает сессии", resetDone.ok === true && !!resetDone.token, resetDone);
  const resetReplay = await call("recovery-link-reset", { token: resetRawToken, pass: "third-password-3" });
  check("ссылка после использования не работает повторно", resetReplay.ok === false && resetReplay.code === 401, resetReplay);
  const resetOldSession = await call("me", { token: resetOldToken });
  check("после сброса прежний токен сессии отозван", resetOldSession.ok === false && resetOldSession.code === 401, resetOldSession);
  r = await call("login", { email: "reset-link@example.ru", pass: "fresh-password-2" });
  check("новый пароль сохраняется как рабочий", r.ok === true && !!r.token, r);

  resetUsers = await readData("users.json") || [];
  resetUser = resetUsers.find((u) => u.id === resetUserId);
  if (resetUser) {
    resetUser.resetSentAt = new Date(Date.now() - 120000).toISOString();
    await writeData("users.json", resetUsers);
  }
  const secondLinkResponse = await call("recovery-link-request", { email: "reset-link@example.ru" });
  const secondResetMail = JSON.parse(await readText("/site/api/mail-capture.json"));
  const secondResetMatch = (String(secondResetMail.text || "") + String(secondResetMail.html || ""))
    .match(/join#reset=([a-f0-9]{64})/i);
  const expiredRawToken = secondResetMatch ? secondResetMatch[1] : "";
  resetUsers = await readData("users.json") || [];
  resetUser = resetUsers.find((u) => u.id === resetUserId);
  if (resetUser) {
    resetUser.resetTokenAt = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    await writeData("users.json", resetUsers);
  }
  const expiredLink = await call("recovery-link-reset", { token: expiredRawToken, pass: "expired-password-4" });
  check("ссылка сброса истекает через 30 минут", secondLinkResponse.ok === true && !!expiredRawToken &&
    expiredLink.ok === false && expiredLink.code === 401, { request: secondLinkResponse, expired: expiredLink });

  resetUsers = (await readData("users.json") || []).filter((u) => u.id !== resetUserId);
  await writeData("users.json", resetUsers);
  const tokenRowsAfterCleanup = await readData("tokens.json") || {};
  Object.keys(tokenRowsAfterCleanup).forEach((key) => {
    if (tokenRowsAfterCleanup[key] && tokenRowsAfterCleanup[key].id === resetUserId) delete tokenRowsAfterCleanup[key];
  });
  await writeData("tokens.json", tokenRowsAfterCleanup);
  const mediaSessionsAfterCleanup = await readData("media-sessions.json") || {};
  Object.keys(mediaSessionsAfterCleanup).forEach((key) => {
    if (mediaSessionsAfterCleanup[key] && mediaSessionsAfterCleanup[key].userId === resetUserId) delete mediaSessionsAfterCleanup[key];
  });
  await writeData("media-sessions.json", mediaSessionsAfterCleanup);

  // 20. УДАЛЕНИЕ АККАУНТА из кабинета
  r = await call("account-delete", { token: token2b, pass: "неверный", confirm: "УДАЛИТЬ" }, "198.51.100.48");
  check("удаление без пароля не проходит", r.ok === false && r.code === 403, r);
  const reauthEvents = await readData("security-events.json") || [];
  check("неверный пароль повторного подтверждения маскированно журналируется",
    reauthEvents.some((event) => event.event === "auth.reauth_failure" &&
      event.details === "account_delete" && event.email === "s****d@example.ru"), reauthEvents);
  r = await call("account-delete", { token: token2b, pass: "parol1234", confirm: "нет" }, "198.51.100.48");
  check("удаление без слова-подтверждения не проходит", r.ok === false && r.code === 400, r);
  r = await call("account-delete", { token: token2b, pass: "parol1234", confirm: "УДАЛИТЬ" }, "198.51.100.48");
  check("аккаунт удаляется по паролю и слову", r.ok === true && r.deleted === true, r);
  r = await call("login", { email: "second@example.ru", pass: "parol1234" });
  check("после удаления войти нельзя", r.ok === false, r);
  r = await call("me", { token: token2b });
  check("после удаления токен не работает", r.ok === false && (r.code === 401 || r.code === 403), r);
  let rawUsers = [];
  try { rawUsers = JSON.parse(await readText("/smena-data/users.json")); } catch (e) {}
  const ghost = rawUsers.find((u) => u.id === second.id);
  check("в системе осталась обезличенная запись",
    !!ghost && ghost.email === "" && /Удал/.test(ghost.name) && ghost.status === "deleted", ghost);


  // 24. ЭТАП 1: согласие, личные документы, идемпотентность, роли, журнал, копии
  const stageCrypto = require("node:crypto");
  const sha256 = (v) => stageCrypto.createHash("sha256").update(v).digest("hex");
  const confirmD = await makeConfirm(token3);
  const directorMe = await call("me", { token: token3 });
  const directorId = directorMe.user.id;

  r = await call("reg", { name: "Этап Автор", email: "stage-author@example.ru", pass: "parol1234", region: "moskva" });
  check("этап 1: автор зарегистрирован", r.ok === true, r);
  const tokenA = r.token;
  await verifyAll();
  const meA = await call("me", { token: tokenA });
  const authorId = meA.user.id;
  r = await call("user-message", { token: token4, id: authorId, text: "Приглашение на собеседование" });
  check("посторонний не может приглашать участника от имени редакции", r.ok === false && r.code === 403, r);
  await php.writeFile("/site/api/mail-fail", "1");
  r = await call("user-message", { token: token3, id: authorId, text: "Приглашаем на собеседование, ответьте через поддержку." });
  await php.unlink("/site/api/mail-fail");
  check("приглашение сохраняется в кабинете, даже если письмо не отправлено", r.ok === true && r.message.mailed === false, r);
  r = await call("messages-mine", { token: tokenA });
  check("участник видит своё приглашение", r.ok === true && r.messages.some((m) => /Приглашаем на собеседование/.test(m.text)), r);
  r = await call("messages-mine", { token: token4 });
  check("другой участник не видит приглашение", r.ok === true && !r.messages.some((m) => /Приглашаем на собеседование/.test(m.text)), r);
  r = await call("mail-log", { token: token3 });
  check("попытка письма участнику отражена в журнале почты", r.ok === true && r.entries.some((m) => m.template === "participant-message" && m.ok === false), r);

  const article = {
    token: tokenA, requestId: "stage1-submit-0001", authorKey: "stage-author-key",
    title: "Проверка надёжной отправки материала",
    excerpt: "Описание достаточно длинное для проверки серверной валидации.",
    body: "Текст материала для проверки идемпотентности. ".repeat(12),
    topic: "Проверка", format: "Статья", region: "moskva", coauthors: ["Анна Автор", "Пётр Автор"],
  };
  r = await call("submit", Object.assign({}, article, { token: "" }));
  check("этап 1: отправка без входа закрыта", r.ok === false && r.code === 401, r);
  r = await call("submit", article);
  check("этап 1: без согласия материал не отправляется", r.ok === false && r.code === 403 && r.needConsent === true, r);
  r = await call("media-upload", { token: tokenA, data: realPng });
  check("этап 1: без согласия файл не загружается", r.ok === false && r.needConsent === true, r);
  r = await call("card-apply", { token: tokenA, delivery: "personal", fullName: "Этап Автор", phone: "9000000000", agree: true });
  check("этап 1: без согласия заявка на карту закрыта", r.ok === false && r.needConsent === true, r);
  r = await call("portfolio-send", { token: tokenA, title: "Работа без согласия", about: "Описание работы достаточно длинное для проверки.", files: [realPng] });
  check("этап 1: без согласия портфолио закрыто", r.ok === false && r.needConsent === true, r);
  r = await call("hiring-apply", { token: tokenA, position: "Автор текстов", motivation: "Хочу писать про городские события." });
  check("этап 1: без согласия приём в команду закрыт", r.ok === false && r.needConsent === true, r);
  r = await call("school-apply", { token: tokenA, direction: "Фотография", motivation: "Снимаю город и людей: серии о районах и людях рядом." });
  check("этап 1: без согласия заявка в школу закрыта", r.ok === false && r.needConsent === true, r);

  r = await call("consent-send", { token: tokenA, scan: fakePng });
  check("этап 1: поддельный скан согласия отклонён", r.ok === false, r);
  r = await call("consent-send", { token: tokenA, scan: realPng });
  check("этап 1: скан согласия принят и закрыт ссылкой", r.ok === true && /action=private-media/.test(r.consent.scan), r);
  const consentId = r.ok ? r.consent.id : "";
  const oldConsentScan = r.ok ? r.consent.scan : "";
  const scanBank1 = await call("document-bank", { token: tokenA });
  const scan1 = (scanBank1.documents || []).find((doc) => doc.source === "private_upload" && doc.type === "consent");
  const scanBank2 = await call("document-bank", { token: tokenA });
  check("старое или новое вложение имеет стабильный внутренний номер, не выдаваемый за номер PDF",
    !!scan1 && scan1.registryNumber === "REG-" + scan1.id && !scan1.docNumber &&
    (scanBank2.documents || []).some((doc) => doc.id === scan1.id && doc.registryNumber === scan1.registryNumber), scan1);
  r = await call("consent-status", { token: tokenA });
  check("этап 1: владелец видит свой скан", r.ok === true && !!r.consent.scan, r);
  r = await call("user-card", { token: token3, id: authorId });
  check("этап 1: ответственная редакция видит скан в карточке", r.ok === true && r.consents.length === 1 && !!r.consents[0].scan, r);
  r = await call("consent-queue", { token: token4 });
  check("этап 1: очередь согласий закрыта постороннему", r.ok === false && r.code === 403, r);
  r = await call("consent-queue", { token: token3 });
  check("этап 1: очередь согласий открыта ответственной роли", r.ok === true && r.consents.some((c) => c.id === consentId && !!c.scan), r);
  r = await call("consent-review", { token: token3, id: consentId, decision: "approved" });
  check("этап 1: решение по согласию требует код", r.ok === false && r.code === 428, r);
  r = await call("consent-send", { token: tokenA, scan: realPng });
  const newConsentScan = r.ok && r.consent ? r.consent.scan : "";
  check("повторная отправка меняет скан, сохраняя заявку", !!newConsentScan && newConsentScan !== oldConsentScan && r.consent.id === consentId, r);
  r = await call("consent-review", { token: token3, confirm: confirmD, id: consentId, decision: "approved", expectedScan: oldConsentScan });
  check("нельзя одобрить скан, заменённый после просмотра", r.ok === false && r.code === 409, r);
  r = await call("consent-review", { token: token3, confirm: confirmD, id: consentId, decision: "approved", expectedScan: newConsentScan });
  check("этап 1: согласие принято по коду", r.ok === true, r);
  r = await call("consent-review", { token: token3, confirm: confirmD, id: consentId, decision: "approved" });
  check("этап 1: повторное решение по согласию идемпотентно", r.ok === true && r.replayed === true, r);

  /* Второй документ: имя автора и его работа видны всем на сайте, поэтому
     нужно и согласие на распространение. Прогоняем его через те же маршруты. */
  r = await call("submit", Object.assign({}, article, { requestId: "stage1-submit-spread", title: "Проверка второго согласия" }));
  check("этап 3: без согласия на распространение материал не публикуется",
    r.ok === false && r.code === 403 && r.needConsent === true && r.consentKind === "distribution", r);
  r = await call("consent-send", { token: tokenA, scan: realPng, kind: "distribution" });
  const spreadId = r.ok && r.consent ? r.consent.id : "";
  check("этап 3: второй документ загружен отдельной заявкой",
    r.ok === true && r.consent.kind === "distribution" && spreadId !== consentId, r);
  r = await call("consent-review", { token: token3, confirm: confirmD, id: spreadId, decision: "approved" });
  check("этап 3: второй документ принят редакцией", r.ok === true, r);

  // ACL личного документа: сессия владельца и постороннего
  const privateId = (r0) => { const m = String(r0 || "").match(/[?&]id=([a-f0-9]{40})/); return m ? m[1] : ""; };
  const consentNow = await call("consent-status", { token: tokenA });
  const docId = privateId(consentNow.consent.scan);
  const rawA = "a".repeat(64), rawB = "b".repeat(64);
  await writeData("media-sessions.json", {
    [sha256(rawA)]: { userId: authorId, tokenHash: sha256(tokenA), exp: Math.floor(Date.now() / 1000) + 3600 },
    [sha256(rawB)]: { userId: (await call("me", { token: token4 })).user.id, tokenHash: sha256(token4), exp: Math.floor(Date.now() / 1000) + 3600 },
  });
  let media = await callMedia("private-media", docId, "");
  check("этап 1: личный документ без cookie закрыт", media.code === 401, media);
  media = await callMedia("private-media", docId, rawB);
  check("этап 1: чужой личный документ запрещён", media.code === 403, media);
  media = await callMedia("private-media", docId, rawA);
  check("этап 1: владелец открывает свой документ", media.code === 200 && media.body.length > 0, media);
  check("этап 1: личный документ отдаётся без публичного кэша",
    media.headers.some((h) => /cache-control:\s*(?:private,\s*)?no-store/i.test(h)), media.headers);

  // Перенос старого pd_ файла: ссылка переписана, публичный маршрут закрыт
  const pngBytes = Buffer.from(realPng.split(",")[1], "base64");
  await php.writeFile("/smena-data/uploads/pd_stage1.png", pngBytes);
  let consents = await readData("consents.json");
  consents = consents.map((c) => c.userId === authorId ? Object.assign({}, c, { scan: "/api/index.php?action=media&id=pd_stage1.png" }) : c);
  await writeData("consents.json", consents);
  try { await php.unlink("/smena-data/private-media-migrated-v1.json"); } catch (e) {}
  r = await call("consent-status", { token: tokenA });
  check("этап 1: старая ссылка перенесена в закрытое хранилище", r.ok === true && /action=private-media/.test(r.consent.scan), r);
  media = await callMedia("media", "pd_stage1.png", "");
  check("этап 1: старый публичный адрес личного файла закрыт", media.code === 401, media);
  media = await callMedia("media", "pd_stage1.png", rawA);
  check("этап 1: старый адрес доступен владельцу через проверку", media.code === 200, media);
  const privateIndex = await readData("private-media.json");
  check("этап 1: перенос не создаёт дубль при повторе",
    Object.values(privateIndex).filter((x) => x.legacyName === "pd_stage1.png").length === 1, privateIndex);

  // Идемпотентность отправки и проверки
  r = await call("submit", article);
  check("этап 1: материал отправлен в очередь", r.ok === true && r.direct === false && r.post.status === "pending" && r.post.coauthors.join(", ") === "Анна Автор, Пётр Автор", r);
  const postId = r.ok ? r.post.id : "";
  r = await call("submit", article);
  check("этап 1: повтор той же отправки не создаёт дубль", r.ok === true && r.replayed === true && r.post.id === postId, r);
  r = await call("submit", Object.assign({}, article, { body: article.body + " Другой текст." }));
  check("этап 1: тот же ключ с другим текстом отклонён", r.ok === false && r.code === 409, r);
  r = await call("submit", Object.assign({}, article, { coauthors: ["Другой соавтор"] }));
  check("тот же ключ с изменёнными соавторами отклонён", r.ok === false && r.code === 409, r);
  r = await call("submit", Object.assign({}, article, { requestId: "stage1-submit-0002" }));
  check("этап 1: новый ключ создаёт новый материал", r.ok === true && r.post.id !== postId, r);
  const postId2 = r.ok ? r.post.id : "";
  r = await call("review", { token: token3, confirm: confirmD, id: postId, decision: "approve" });
  check("этап 1: материал опубликован решением редакции", r.ok === true && r.post.status === "published", r);
  r = await call("points-history", { token: tokenA });
  const balanceAfterPost = r.ok ? r.balance : -1;
  check("этап 1: за публикацию начислены баллы по правилу", r.ok === true && r.balance === 10, r);
  r = await call("review", { token: token3, confirm: confirmD, id: postId, decision: "approve" });
  check("этап 1: повторное одобрение идемпотентно", r.ok === true && r.replayed === true, r);
  r = await call("points-history", { token: tokenA });
  check("этап 1: повторное одобрение не удваивает баллы", r.ok === true && r.balance === balanceAfterPost, r);
  r = await call("review", { token: token3, confirm: confirmD, id: postId2, decision: "reject", note: "Нужны правки" });
  check("этап 1: отказ сохраняется", r.ok === true && r.post.status === "rejected", r);
  const revision = Object.assign({}, article, { originalId: postId2, requestId: "stage1-revision-001", body: article.body + " Исправленный текст.", coauthors: ["Новый соавтор"] });
  r = await call("submit", Object.assign({}, revision, { token: token4 }));
  check("чужой материал нельзя отправить повторно", r.ok === false, r);
  r = await call("submit", Object.assign({}, revision, { originalId: postId, requestId: "stage1-published-change" }));
  check("опубликованный материал нельзя перезаписать", r.ok === false && r.code === 409, r);
  r = await call("submit", revision);
  check("доработанный материал возвращается в очередь с прежним номером", r.ok === true && r.post.id === postId2 && r.post.status === "pending" && /Исправленный/.test(r.post.body) && r.post.coauthors[0] === "Новый соавтор", r);
  r = await call("submit", revision);
  check("повтор доработанной отправки не создаёт дубль", r.ok === true && r.replayed === true && r.post.id === postId2, r);
  r = await call("submit", Object.assign({}, revision, { requestId: "stage1-revision-002" }));
  check("находящийся на проверке материал нельзя перезаписать", r.ok === false && r.code === 409, r);

  // Портфолио: решение и баллы пишутся один раз
  r = await call("portfolio-send", { token: tokenA, title: "Работа для проверки этапа", about: "Описание работы достаточно длинное для проверки сервера.", files: [realPng] });
  check("этап 1: портфолио отправлено", r.ok === true, r);
  const pfId = r.ok ? r.item.id : "";
  r = await call("portfolio-queue", { token: token3 });
  check("этап 1: очередь портфолио показывает вложения ответственной роли",
    r.ok === true && r.items.some((x) => x.id === pfId && x.files.length > 0), r);
  r = await call("portfolio-decide", { token: token3, confirm: confirmD, id: pfId, decision: "approved", points: 7 });
  check("этап 1: портфолио принято с баллами", r.ok === true && r.points === 7, r);
  r = await call("portfolio-decide", { token: token3, confirm: confirmD, id: pfId, decision: "approved", points: 7 });
  check("этап 1: повторное решение по портфолио идемпотентно", r.ok === true && r.replayed === true, r);
  r = await call("points-history", { token: tokenA });
  check("этап 1: баллы портфолио в журнале один раз",
    r.ok === true && r.balance === balanceAfterPost + 7 && r.entries.filter((e) => e.ref === "portfolio:" + pfId).length === 1, r);

  // Карта по должности: согласие, решение, баллы, повтор
  r = await call("user-access", { token: token3, id: authorId, access: "Сотрудник" });
  check("этап 1: роль сотрудника выдана", r.ok === true, r);
  r = await call("card-apply", { token: tokenA, delivery: "personal", fullName: "Этап Автор", phone: "9000000000", agree: true, motivation: "Хочу рассказывать о городских событиях и представлять редакцию на открытых мероприятиях." });
  check("этап 1: сотрудник подаёт заявку на карту", r.ok === true && r.request.byRole === true, r);
  const cardId = r.ok ? r.request.id : "";
  r = await call("card-review", { token: token3, confirm: confirmD, id: cardId, decision: "approve", place: "Москва" });
  check("этап 1: заявка одобрена отдельно от фактической передачи",
    r.ok === true && r.request.status === "issued" && !!r.request.approvedAt && !r.request.handedOverAt, r);
  r = await call("card-review", { token: token3, confirm: confirmD, id: cardId, decision: "approve", place: "Москва" });
  check("этап 1: повторное одобрение карты идемпотентно", r.ok === true && r.replayed === true, r);
  r = await call("points-history", { token: tokenA });
  check("этап 1: баллы за карту начислены один раз",
    r.ok === true && r.entries.filter((e) => e.ref === "card:" + cardId).length === 1, r);

  // Роли: подтверждение почты нельзя подделать, последнего директора не снять
  r = await call("reg", { name: "Неподтверждённый", email: "stage-unverified@example.ru", pass: "parol1234" });
  const tokenC = r.token;
  const meC = await call("me", { token: tokenC });
  const unverifiedId = meC.user.id;
  let usersRaw = await readData("users.json");
  usersRaw = usersRaw.map((u) => u.id === unverifiedId ? Object.assign({}, u, { emailVerified: false, status: "pending_email" }) : u);
  await writeData("users.json", usersRaw);
  r = await call("user-update", { token: token3, id: unverifiedId, emailVerified: true, name: "Неподтверждённый" });
  check("этап 1: профиль не может включить подтверждение почты", r.ok === true && r.user.emailVerified === false, r);
  r = await call("grant-admin", { token: token3, confirm: confirmD, email: "stage-unverified@example.ru", access: "Администратор" });
  check("этап 1: роль не выдаётся неподтверждённому аккаунту", r.ok === false && r.code === 403, r);
  r = await call("user-access", { token: token3, id: directorId, access: "Администрация" });
  check("этап 1: последнего директора нельзя понизить", r.ok === false && r.code === 409, r);
  r = await call("person-status", { token: token3, userId: directorId, status: "suspended", reason: "Проверка защиты" });
  check("этап 1: последнего директора нельзя приостановить", r.ok === false && r.code === 409, r);

  r = await call("reg", { name: "Технический Админ", email: "stage-tech@example.ru", pass: "parol1234" });
  const tokenT = r.token;
  await verifyAll();
  const meT = await call("me", { token: tokenT });
  r = await call("user-access", { token: token3, id: meT.user.id, access: "Технический администратор" });
  check("этап 1: техническая роль выдана", r.ok === true, r);
  r = await call("users", { token: tokenT });
  check("этап 1: технический администратор видит участников", r.ok === true, r);
  r = await call("user-access", { token: tokenT, id: authorId, access: "Сотрудник" });
  check("этап 1: технический администратор не меняет роли", r.ok === false && r.code === 403, r);
  r = await call("consent-queue", { token: tokenT });
  check("этап 1: технический администратор не видит личные согласия", r.ok === false && r.code === 403, r);
  r = await call("mailboxes", { token: tokenT });
  check("этап 1: технический администратор управляет почтой", r.ok === true, r);

  // Журнал баллов не обрезается: старые записи и баланс не теряются
  let points = await readData("points.json") || [];
  const archive = [];
  for (let i = 0; i < 20001; i++) archive.push({ id: "pt_archive_" + i, userId: "u_archive_stage1", delta: 1, reason: "manual", note: "", by: "test", ref: "", at: "2026-01-01T00:00:00+00:00", balanceAfter: i + 1 });
  await writeData("points.json", points.concat(archive));
  r = await call("points-add", { token: token3, userId: authorId, delta: 1, reason: "manual", note: "Проверка сохранения журнала" });
  check("этап 1: новая операция записана", r.ok === true, r);
  points = await readData("points.json");
  check("этап 1: журнал больше 20000 записей не обрезается",
    points.filter((x) => x.userId === "u_archive_stage1").length === 20001, points.length);

  // Резервная копия проверяется и включает личные документы
  r = await call("backup-now", { token: token3 });
  check("этап 1: копия создана и проверена", r.ok === true && r.result.ok === true && r.result.verified === true, r);
  const verifiedBackupDate = r.ok ? r.result.date : "";
  const manifest = await readData("backup/" + verifiedBackupDate + "/manifest.json");
  check("этап 1: манифест копии содержит контрольные суммы",
    !!manifest && !!manifest.files && Object.keys(manifest.files).length > 0, manifest);
  check("этап 1: личные документы входят в копию",
    !!manifest && Object.keys(manifest.files).some((n) => n.indexOf("private/") === 0), manifest && Object.keys(manifest.files));
  let restoreOk = !!manifest && !!manifest.files;
  let restoredCount = 0;
  const restoreRoot = "/isolated-backup-restore";
  const restoreDirs = new Set();
  try { await php.mkdir(restoreRoot); } catch (e) {}
  for (const [relative, entry] of Object.entries((manifest && manifest.files) || {})) {
    try {
      const relativeDir = path.posix.dirname(relative);
      if (relativeDir !== "." && !restoreDirs.has(relativeDir)) {
        await php.mkdir(restoreRoot + "/" + relativeDir);
        restoreDirs.add(relativeDir);
      }
      const bytes = await readBytes("/smena-data/backup/" + verifiedBackupDate + "/" + relative);
      await php.writeFile(restoreRoot + "/" + relative, bytes);
      const restoredBytes = await readBytes(restoreRoot + "/" + relative);
      const hash = crypto.createHash("sha256").update(restoredBytes).digest("hex");
      if (hash !== entry.sha256) restoreOk = false;
      restoredCount++;
    } catch (e) {
      restoreOk = false;
    }
  }
  check("этап 1: резервная копия восстанавливается в изолированный каталог с совпадающими SHA-256",
    restoreOk && restoredCount === Object.keys(manifest.files).length && restoredCount > 0,
    { restoredCount, expected: manifest && manifest.files ? Object.keys(manifest.files).length : 0 });
  let isolatedUsers = null;
  try { isolatedUsers = JSON.parse(await readText(restoreRoot + "/users.json")); } catch (e) {}
  check("этап 1: изолированная копия содержит пригодный JSON аккаунтов",
    Array.isArray(isolatedUsers) && isolatedUsers.length > 0, isolatedUsers && isolatedUsers.length);
  r = await call("backups", { token: token3 });
  check("этап 1: список копий показывает проверенную копию",
    r.ok === true && r.copies.some((c) => c.date === verifiedBackupDate && c.verified === true), r);

  // Атомарная запись: после операций не остаётся временных файлов
  r = await call("points-add", { token: token3, userId: authorId, delta: 1, reason: "manual", note: "Проверка атомарной записи" });
  check("этап 1: операция после большой истории записана", r.ok === true, r);
  let rootFiles = [];
  try { rootFiles = await php.readdir("/smena-data"); } catch (e) {}
  check("этап 1: временные файлы записи не остаются в хранилище",
    rootFiles.every((n) => !/\.tmp$/.test(n)), rootFiles);

  // ============================================================ ЭТАП 2
  // Кабинет и админка: единый серверный статус карты, жизненный цикл,
  // рабочие очереди и удаление своих материалов.

  r = await call("card-status", { authorKey: "stage-author-key" });
  check("этап 2: статус карты требует вход, а не локальный ключ", r.ok === false && r.code === 401, r);
  r = await call("card-status", { token: tokenA });
  check("этап 2: кабинет получает серверный статус и срок карты",
    r.ok === true && r.current && r.current.status === "issued" && !!r.current.validUntil && r.canApply === false, r);
  const issuedCardId = r.ok && r.current ? r.current.id : cardId;

  // Срок истёк — статус выводится сервером, новая заявка снова возможна
  let cardsRaw = await readData("cards.json");
  cardsRaw[issuedCardId].validUntil = "2020-01-01T00:00:00+00:00";
  await writeData("cards.json", cardsRaw);
  r = await call("card-status", { token: tokenA });
  check("этап 2: истёкший срок даёт статус expired", r.ok === true && r.current.status === "expired" && r.canApply === true, r);
  r = await call("users", { token: token3 });
  const authorRow2 = r.ok ? r.users.find((u) => u.id === authorId) : null;
  check("этап 2: список участников видит истёкшую карту", !!authorRow2 && authorRow2.cardStatus === "expired", authorRow2);

  r = await call("card-extend", { token: tokenA, id: issuedCardId, months: 6 });
  check("этап 2: продление закрыто автору", r.ok === false && r.code === 403, r);
  r = await call("card-extend", { token: token3, id: issuedCardId, months: 6 });
  check("этап 2: продление требует подтверждение", r.ok === false && r.code === 428, r);
  r = await call("card-extend", { token: token3, confirm: confirmD, id: issuedCardId, months: 0 });
  check("этап 2: неверный срок продления отклонён", r.ok === false, r);
  r = await call("card-extend", { token: token3, confirm: confirmD, id: issuedCardId, months: 6, note: "Продление редакцией" });
  check("этап 2: продление возвращает карту в действие", r.ok === true && r.request.status === "issued" && Date.parse(r.request.validUntil) > Date.now(), r);
  const extendedUntil = r.ok ? r.request.validUntil : "";
  r = await call("card-extend", { token: token3, confirm: confirmD, id: issuedCardId, months: 6, note: "Продление редакцией" });
  check("этап 2: повторное продление не ломает статус", r.ok === true && r.request.status === "issued", r);

  r = await call("card-revoke", { token: token3, confirm: confirmD, id: issuedCardId, note: "" });
  check("этап 2: отзыв без основания отклонён", r.ok === false, r);
  r = await call("card-revoke", { token: token3, id: issuedCardId, note: "Нарушение правил проекта" });
  check("этап 2: отзыв требует подтверждение", r.ok === false && r.code === 428, r);
  r = await call("card-revoke", { token: token3, confirm: confirmD, id: issuedCardId, note: "Нарушение правил проекта" });
  check("этап 2: отзыв сохраняет основание и историю", r.ok === true && r.request.status === "revoked" && r.request.history.some((h) => h.decision === "revoked"), r);
  r = await call("card-revoke", { token: token3, confirm: confirmD, id: issuedCardId, note: "Нарушение правил проекта" });
  check("этап 2: повторный отзыв идемпотентен", r.ok === true && r.replayed === true, r);
  r = await call("card-extend", { token: token3, confirm: confirmD, id: issuedCardId, months: 6 });
  check("этап 2: отозванную карту нельзя продлить", r.ok === false && r.code === 409, r);
  r = await call("card-status", { token: tokenA });
  check("этап 2: после отзыва можно подать новую заявку", r.ok === true && r.current.status === "revoked" && r.canApply === true, r);

  // Ручная выдача: номер, срок, запрет дубля
  r = await call("card-grant", { token: token3, confirm: confirmD, id: authorId });
  check("этап 2: ручная выдача создаёт карту со сроком", r.ok === true && r.request && r.request.status === "issued" && !!r.request.validUntil, r);
  const grantedId = r.ok && r.request ? r.request.id : "";
  r = await call("card-grant", { token: token3, confirm: confirmD, id: authorId });
  check("этап 2: вторая действующая карта не выдаётся", r.ok === false && r.code === 409, r);
  r = await call("card-apply", { token: tokenA, delivery: "personal", fullName: "Этап Автор", phone: "9000000000", agree: true });
  check("этап 2: заявка при действующей карте закрыта", r.ok === false && r.code === 409, r);

  // Материалы: возврат с замечанием, удаление своего черновика/очереди
  r = await call("submit", Object.assign({}, article, { token: tokenA, requestId: "stage2-submit-0001", title: "Материал для возврата etapa 2" }));
  check("этап 2: материал отправлен в очередь", r.ok === true && r.post.status === "pending", r);
  const reviewId = r.ok ? r.post.id : "";
  r = await call("review", { token: token3, confirm: confirmD, id: reviewId, decision: "reject", note: "" });
  check("этап 2: возврат без замечания отклонён", r.ok === false, r);
  r = await call("review", { token: token3, confirm: confirmD, id: reviewId, decision: "reject", note: "Добавьте источник фотографии" });
  check("этап 2: возврат сохраняет замечание", r.ok === true && r.post.status === "rejected" && r.post.reviewNote.length > 5, r);
  r = await call("post-delete", { token: tokenC, id: reviewId });
  check("этап 2: чужой материал удалить нельзя", r.ok === false && (r.code === 403 || r.code === 401), r);
  r = await call("post-delete", { token: tokenA, id: reviewId });
  check("этап 2: автор удаляет свой материал с сервера", r.ok === true, r);
  r = await call("post-delete", { token: tokenA, id: postId });
  check("этап 2: опубликованный материал автор сам не снимает", r.ok === false && r.code === 409, r);

  // Очереди админки уважают полномочия
  r = await call("card-queue", { token: tokenT });
  check("этап 2: технический администратор не видит очередь карт", r.ok === false && r.code === 403, r);
  r = await call("card-queue", { token: token3 });
  check("этап 2: очередь карт отдаёт публичные поля и срок", r.ok === true && r.requests.every((c) => c.authorKey === undefined && c.validUntil !== undefined), r);
  r = await call("points-history", { token: tokenA });
  check("этап 2: журнал баллов доступен владельцу", r.ok === true && typeof r.balance === "number" && Array.isArray(r.entries), r);
  r = await call("editorial-mine", { token: tokenA });
  check("этап 2: кабинет получает членство в редакции с сервера", r.ok === true && "membership" in r, r);

  // ============================================================ ЭТАП 3
  // Два отдельных документа: обработка данных — условие работы на сайте,
  // распространение данных — только для конкурсов в открытых площадках.

  r = await call("consent-status", { token: tokenA });
  check("этап 3: кабинет получает оба статуса сразу",
    r.ok === true && r.consent && r.consent.kind === "processing" &&
    r.distribution && r.distribution.kind === "distribution", r);

  r = await call("consent-send", { token: tokenA, scan: realPng, kind: "distribution", purpose: "Конкурс «Мой город»" });
  check("этап 3: согласие на распространение — отдельная запись",
    r.ok === true && r.consent.kind === "distribution" && r.consent.status === "pending" &&
    r.consent.purpose === "Конкурс «Мой город»", r);
  const distId = r.ok && r.consent ? r.consent.id : "";
  check("этап 3: повторная загрузка не создаёт второй записи того же вида", distId === spreadId, { distId, spreadId });

  r = await call("consent-status", { token: tokenA });
  check("этап 3: обработка осталась принятой, распространение на проверке",
    r.ok === true && r.consent.status === "approved" && r.distribution.status === "pending", r);

  r = await call("consent-send", { token: tokenA, scan: realPng, kind: "distribution", purpose: "Конкурс «Мой двор»" });
  check("этап 3: повторная загрузка заменяет свой документ",
    r.ok === true && r.consent.id === distId && r.consent.purpose === "Конкурс «Мой двор»", r);

  r = await call("consent-queue", { token: token3, confirm: confirmD, kind: "distribution" });
  check("этап 3: очередь фильтруется по виду документа",
    r.ok === true && r.consents.length > 0 && r.consents.every((c) => c.kind === "distribution"), r);
  r = await call("consent-queue", { token: token3, confirm: confirmD, kind: "processing" });
  check("этап 3: в очереди обработки нет документов о распространении",
    r.ok === true && r.consents.length > 0 && r.consents.every((c) => c.kind === "processing"), r);

  r = await call("consent-review", { token: token3, confirm: confirmD, id: distId, decision: "rejected", note: "" });
  check("этап 3: отказ по распространению требует основания", r.ok === false, r);
  r = await call("consent-review", { token: token3, confirm: confirmD, id: distId, decision: "approved" });
  check("этап 3: распространение одобряется отдельно", r.ok === true, r);
  r = await call("consent-status", { token: tokenA });
  check("этап 3: оба документа приняты независимо",
    r.ok === true && r.consent.status === "approved" && r.distribution.status === "approved", r);

  // Новый участник: одно согласие на распространение работу на сайте не открывает
  r = await call("reg", { name: "Только Конкурсы", email: "contest-only@example.ru", pass: "parol1234", region: "moskva", role: "Автор текстов" });
  const tokenK = r.token;
  await verifyAll();
  r = await call("consent-send", { token: tokenK, scan: realPng, kind: "distribution", purpose: "Конкурс" });
  const contestConsentId = r.ok && r.consent ? r.consent.id : "";
  r = await call("consent-review", { token: token3, confirm: confirmD, id: contestConsentId, decision: "approved" });
  check("этап 3: документ участника конкурса принят", r.ok === true, r);
  r = await call("submit", Object.assign({}, article, { token: tokenK, requestId: "stage3-submit-0001", title: "Материал участника конкурса" }));
  check("этап 3: распространение не заменяет согласие на обработку",
    r.ok === false && r.code === 403 && r.needConsent === true && r.consentKind === "processing", r);

  const meK = await call("me", { token: tokenK });
  const contestUserId = meK.ok && meK.user ? meK.user.id : "";
  r = await call("consent-decide", { token: token3, confirm: confirmD, userId: contestUserId, decision: "rejected", note: "", kind: "distribution" });
  check("этап 3: решение из карточки участника требует основания", r.ok === false, r);
  r = await call("consent-decide", { token: token3, confirm: confirmD, userId: contestUserId, decision: "rejected", note: "Не видно подписи на второй странице", kind: "distribution" });
  check("этап 3: решение из карточки сохраняется", r.ok === true, r);
  r = await call("consent-status", { token: tokenK });
  check("этап 3: решение по распространению не трогает обработку",
    r.ok === true && r.distribution.status === "rejected" && r.consent.status === "none", r);

  r = await call("reg", { name: "Без Второго", email: "no-spread@example.ru", pass: "parol1234", region: "moskva", role: "Автор текстов" });
  const tokenP = r.token;
  await verifyAll();
  r = await call("consent-send", { token: tokenP, scan: realPng });
  const onlyProcessingId = r.ok && r.consent ? r.consent.id : "";
  await call("consent-review", { token: token3, confirm: confirmD, id: onlyProcessingId, decision: "approved" });
  r = await call("submit", Object.assign({}, article, { token: tokenP, requestId: "stage3-submit-0002", title: "Материал без второго согласия" }));
  check("этап 3: одного согласия на обработку для публикации мало",
    r.ok === false && r.code === 403 && r.consentKind === "distribution", r);

  // ============================================================ ЭТАП 4
  // Пресс-карта как документ: код проверки, печать, отметка об отправке.

  r = await call("card-verify", {});
  check("этап 4: проверка без номера и кода не отвечает данными", r.ok === false, r);
  r = await call("card-status", { token: tokenA });
  const printed = r.ok && r.current ? r.current : null;
  check("этап 4: владелец получает код проверки своей карты",
    !!printed && printed.status === "issued" && /^[A-Z2-9]{8}$/.test(printed.verifyCode || ""), printed);
  const cardNumber = printed ? printed.number : "";
  const cardCode = printed ? printed.verifyCode : "";

  const rateBefore = (await readData("rate.json").catch(() => ({}))) || {};
  r = await call("card-verify", { number: cardNumber });
  check("этап 4: одного номера для проверки мало", r.ok === false, r);
  r = await call("card-verify", { number: cardNumber, code: "ZZZZZZZZ" });
  check("этап 4: неверный код не раскрывает данные", r.ok === true && r.found === false && !r.card, r);
  r = await call("card-verify", { number: cardNumber.toLowerCase(), code: cardCode.toLowerCase() });
  check("этап 4: проверка не зависит от регистра и пробелов", r.ok === true && r.found === true, r);
  const seen = r.ok && r.card ? r.card : {};
  check("этап 4: проверка показывает статус, имя и срок",
    seen.status === "issued" && !!seen.authorName && !!seen.validUntil, seen);
  check("этап 4: проверка не раскрывает лишнего",
    seen.email === undefined && seen.userId === undefined && seen.delivery === undefined &&
    seen.history === undefined && seen.verifyCode === undefined && seen.authorEmail === undefined, Object.keys(seen));
  const verifyRate = await readData("rate-verify.json").catch(() => null);
  const rateAfter = (await readData("rate.json").catch(() => ({}))) || {};
  check("этап 4: у проверки свой счётчик попыток", !!verifyRate && JSON.stringify(rateBefore) === JSON.stringify(rateAfter),
    { verifyRate: !!verifyRate });

  r = await call("user-access", { token: token3, id: authorId, access: "Пользователь" });
  check("этап 4: у владельца обычная роль без полномочия cards.issue", r.ok === true, r);

  r = await call("card-pdf", {});
  check("этап 4: PDF карты требует входа", r.ok === false && r.code === 401, r);
  r = await call("card-pdf", { token: tokenA, id: printed ? printed.id : "" });
  check("этап 4: владелец карты не может скачать печатный PDF", r.ok === false && r.code === 403, r);
  r = await call("card-pdf", { token: tokenP, id: printed ? printed.id : "" });
  check("этап 4: посторонний пользователь не может скачать PDF", r.ok === false && r.code === 403, r);
  r = await call("card-pdf", { token: token3, id: printed ? printed.id : "" });
  const pdfBytes = r.ok && r.data ? Buffer.from(r.data, "base64") : Buffer.alloc(0);
  const printedPdfDocumentId = r.ok && r.document ? r.document.id : "";
  check("этап 4: редакция с cards.issue скачивает PDF карты",
    r.ok === true && r.mime === "application/pdf" && /\.pdf$/.test(r.filename || "") &&
    pdfBytes.slice(0, 5).toString("ascii") === "%PDF-" && pdfBytes.length > 10000,
    { ok: r.ok, filename: r.filename, size: pdfBytes.length });
  r = await call("document-bank", { token: tokenA, userId: authorId });
  const ownerCardPdf = r.ok && r.documents ? r.documents.find((doc) => doc.id === printedPdfDocumentId) : null;
  check("печатный PDF карты не открывается из пользовательского банка документов",
    !!ownerCardPdf && !ownerCardPdf.fileUrl && !ownerCardPdf.downloadUrl &&
      ownerCardPdf.metadata && ownerCardPdf.metadata.memberFileAccess === "editorial_only", ownerCardPdf);
  const ownerCardCookie = await makeMediaCookie(authorId, tokenA);
  const ownerCardMedia = await callMedia("document-file", printedPdfDocumentId, ownerCardCookie);
  check("прямая ссылка не обходит запрет владельцу на печатный PDF карты", ownerCardMedia.code === 403, ownerCardMedia);
  {
    const fs2 = require("node:fs");
    const auditDir = path.resolve(__dirname, "..", "..", ".scratch", "card-pdf-audit");
    fs2.mkdirSync(auditDir, { recursive: true });
    fs2.writeFileSync(path.join(auditDir, "press-card-personal.pdf"), pdfBytes);
  }

  r = await call("card-act-pdf", {});
  check("этап 4: акт требует входа", r.ok === false && r.code === 401, r);
  r = await call("card-act-pdf", { token: tokenA, id: printed ? printed.id : "" });
  check("этап 4: владелец карты не может скачать акт", r.ok === false && r.code === 403, r);
  r = await call("card-act-pdf", { token: token3, id: printed ? printed.id : "" });
  check("этап 4: одобрения недостаточно для акта фактической передачи", r.ok === false && r.code === 409, r);
  const todayHandover = String((printed && (printed.approvedAt || printed.issuedAt)) || new Date().toISOString()).slice(0, 10);
  const futureHandover = new Date(Date.parse(todayHandover + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  r = await call("card-handover", { token: tokenA, id: printed ? printed.id : "", date: todayHandover, place: "Москва, редакция" });
  check("этап 4: владелец не может сам поставить отметку о вручении", r.ok === false && r.code === 403, r);
  r = await call("card-handover", { token: token3, id: printed ? printed.id : "", date: futureHandover, place: "Москва, редакция" });
  check("этап 4: будущая дата вручения отклоняется", r.ok === false, r);
  r = await call("card-handover", { token: token3, id: printed ? printed.id : "", date: todayHandover, place: "Москва, редакция" });
  check("этап 4: редакция отдельно сохраняет фактическую дату и место передачи",
    r.ok === true && r.request.approvedAt === printed.approvedAt &&
    r.request.handedOverAt === todayHandover && r.request.handedOverPlace === "Москва, редакция", r);
  r = await call("card-handover", { token: token3, id: printed ? printed.id : "", date: todayHandover, place: "Москва, редакция" });
  check("этап 4: повторная та же отметка вручения идемпотентна", r.ok === true && r.replayed === true, r);
  r = await call("card-handover", { token: token3, id: printed ? printed.id : "", date: todayHandover, place: "Другое место" });
  check("этап 4: существующую дату вручения нельзя молча перезаписать", r.ok === false && r.code === 409, r);

  await php.unlink("/smena-data/signatures/sign-sirik.jpg");
  await php.unlink("/smena-data/signatures/sign-ilin.jpg");
  r = await call("card-act-pdf", { token: token3, id: printed ? printed.id : "" });
  check("этап 4: без сканов обоих руководителей акт не выдаётся",
    r.ok === false && r.code === 503 && /подлинные подписи/.test(r.error || ""), r);
  await php.writeFile("/smena-data/signatures/sign-sirik.jpg", blankJpegProbe);
  await php.writeFile("/smena-data/signatures/sign-ilin.jpg", blankJpegProbe);
  r = await call("card-act-pdf", { token: token3, id: printed ? printed.id : "" });
  const actBytes = r.ok && r.data ? Buffer.from(r.data, "base64") : Buffer.alloc(0);
  const actPdfRaw = actBytes.toString("binary");
  const actImageCount = actPdfRaw.split("/Subtype /Image").length - 1;
  const actGrayImageCount = actPdfRaw.split("/ColorSpace /DeviceGray").length - 1;
  check("этап 4: личный акт встраивает два тестовых JPEG из закрытого хранилища",
    r.ok === true && /akt-peredachi-karty/.test(r.filename || "") &&
    actBytes.slice(0, 5).toString("ascii") === "%PDF-" && actBytes.length > 8000 &&
    actImageCount === 2 && actGrayImageCount === 2,
    { ok: r.ok, filename: r.filename, size: actBytes.length, images: actImageCount, gray: actGrayImageCount });
  await php.unlink("/smena-data/signatures/sign-ilin.jpg");
  r = await call("card-act-pdf", { token: token3, id: printed ? printed.id : "" });
  check("этап 4: если нет скана хотя бы одного руководителя акт не выдаётся",
    r.ok === false && r.code === 503, r);
  await php.writeFile("/smena-data/signatures/sign-ilin.jpg", blankJpegProbe);
  r = await call("card-act-pdf", { token: tokenA, id: printed ? printed.id : "" });
  check("этап 4: даже после вручения PDF акта доступен только редакции", r.ok === false && r.code === 403, r);
  {
    const fs2 = require("node:fs");
    fs2.writeFileSync(path.resolve(__dirname, "..", "..", ".scratch", "card-pdf-audit", "act-personal.pdf"), actBytes);
  }

  r = await call("card-dispatch", { token: token3, id: printed ? printed.id : "", tracking: "12345678901234" });
  check("этап 4: личную карту нельзя отметить как почтовую отправку", r.ok === false && r.code === 409, r);

  /* Почтовый путь: трек-номер при одобрении не является датой отправки. */
  r = await call("consent-send", { token: tokenP, scan: realPng, kind: "distribution", purpose: "Проверка почтовой пресс-карты" });
  const postalConsentId = r.ok && r.consent ? r.consent.id : "";
  check("этап 4: почтовому автору загружено отдельное согласие на распространение", r.ok === true, r);
  r = await call("consent-review", { token: token3, confirm: confirmD, id: postalConsentId, decision: "approved" });
  check("этап 4: согласие почтового автора принято", r.ok === true, r);
  const meP = await call("me", { token: tokenP });
  const postAuthorId = meP.ok && meP.user ? meP.user.id : "";
  r = await call("user-access", { token: token3, id: postAuthorId, access: "Сотрудник" });
  check("этап 4: второй автор временно получает право подать заявку по должности", r.ok === true, r);
  r = await call("card-apply", { token: tokenP, delivery: "post", fullName: "Почтовый Автор", phone: "9000000001",
    city: "Москва", index: "123456", address: "Москва, ул. Примерная, д. 1", agree: true, motivation: "Хочу рассказывать о городских событиях и представлять редакцию на открытых мероприятиях." });
  const postalCardId = r.ok && r.request ? r.request.id : "";
  check("этап 4: почтовая заявка содержит способ доставки", r.ok === true && r.request.delivery.method === "post", r);
  r = await call("card-review", { token: token3, confirm: confirmD, id: postalCardId,
    decision: "approve", place: "Почта России", tracking: "RU1234567890" });
  check("этап 4: одобрение не отмечает отправку, даже если известен трек",
    r.ok === true && r.request.approvedAt && r.request.dispatch.tracking === "RU1234567890" &&
    !r.request.dispatch.sentAt && !r.request.handedOverAt, r);
  const postalApprovedDate = String((r.request && (r.request.approvedAt || r.request.issuedAt)) || "").slice(0, 10);
  r = await call("card-handover", { token: token3, id: postalCardId,
    date: postalApprovedDate, place: "Москва, редакция" });
  check("этап 4: почтовую карту нельзя отметить как личное вручение", r.ok === false && r.code === 409, r);
  r = await call("card-act-pdf", { token: token3, id: postalCardId });
  check("этап 4: почтовый акт недоступен до передачи отправления", r.ok === false && r.code === 409, r);
  r = await call("card-dispatch", { token: tokenA, id: postalCardId, tracking: "RU1234567890" });
  check("этап 4: владелец почтовой карты не может отметить отправку", r.ok === false && r.code === 403, r);
  r = await call("card-dispatch", { token: token3, id: postalCardId, tracking: "RU1234567890" });
  check("этап 4: редакция отмечает факт передачи почте",
    r.ok === true && !!r.request.dispatch.sentAt && r.request.dispatch.tracking === "RU1234567890", r);
  const firstSentAt = r.ok && r.request.dispatch ? r.request.dispatch.sentAt : "";
  r = await call("user-access", { token: token3, id: postAuthorId, access: "Пользователь" });
  check("этап 4: после оформления у владельца снова обычный доступ", r.ok === true, r);
  r = await call("card-status", { token: tokenP });
  check("этап 4: владелец видит дату отправки, но отдельной даты вручения нет",
    r.ok === true && r.current.dispatch.sentAt === firstSentAt && !r.current.handedOverAt, r);
  r = await call("card-pdf", { token: tokenP, id: postalCardId });
  check("этап 4: владелец почтовой карты не получает PDF", r.ok === false && r.code === 403, r);
  r = await call("card-act-pdf", { token: tokenP, id: postalCardId });
  check("этап 4: владелец почтовой карты не получает акт", r.ok === false && r.code === 403, r);
  r = await call("card-act-pdf", { token: token3, id: postalCardId });
  const postActBytes = r.ok && r.data ? Buffer.from(r.data, "base64") : Buffer.alloc(0);
  const postActImageCount = postActBytes.toString("binary").split("/Subtype /Image").length - 1;
  check("этап 4: почтовый акт встраивает оба JPEG руководителей",
    r.ok === true && postActBytes.slice(0, 5).toString("ascii") === "%PDF-" && postActImageCount === 2,
    { ok: r.ok, filename: r.filename, size: postActBytes.length, images: postActImageCount });
  {
    const fs2 = require("node:fs");
    fs2.writeFileSync(path.resolve(__dirname, "..", "..", ".scratch", "card-pdf-audit", "act-postal.pdf"), postActBytes);
  }
  r = await call("card-dispatch", { token: token3, id: postalCardId, tracking: "RU9988776655" });
  check("этап 4: исправление трек-номера не меняет дату отправки",
    r.ok === true && r.request.dispatch.tracking === "RU9988776655" && r.request.dispatch.sentAt === firstSentAt, r);

  /* Лимит проверки отдельный и действительно останавливает перебор. */
  const verifyIp = "203.0.113.9";
  const nowSec = Math.floor(Date.now() / 1000);
  await writeData("rate-verify.json", { [verifyIp]: Array.from({ length: 60 }, () => nowSec) });
  r = await call("card-verify", { number: cardNumber, code: cardCode });
  check("этап 4: после 60 проверок в час включается лимит", r.ok === false && r.code === 429, r);
  await writeData("rate-verify.json", {});

  r = await call("card-revoke", { token: token3, confirm: confirmD, id: printed ? printed.id : "", note: "Проверка отзыва карты" });
  check("этап 4: карта отозвана для проверки статуса", r.ok === true, r);
  r = await call("card-verify", { number: cardNumber, code: cardCode });
  check("этап 4: проверка сразу показывает отзыв", r.ok === true && r.found === true && r.card.status === "revoked", r);
  r = await call("card-dispatch", { token: token3, id: printed ? printed.id : "", tracking: "1" });
  check("этап 4: отозванную карту нельзя отметить отправленной", r.ok === false && r.code === 409, r);
  r = await call("card-pdf", { token: token3, id: printed ? printed.id : "" });
  check("этап 4: отозванную карту нельзя скачать как действующую", r.ok === false && r.code === 409, r);

  // ============================================================ ЭТАП 5
  // Изолированное пространство редакции: должности, материалы, выборы, вето.
  r = await call("editorial-create", { token: token3, confirm: confirmD, region: "moskva",
    name: "Редакция тестового региона", about: "Проверяем отдельное пространство редакции на сервере." });
  check("этап 5: директор создаёт редакцию для контрольного сценария", r.ok === true, r);
  const controlEditorial = r.ok ? r.editorial : null;
  const controlEditorialId = controlEditorial ? controlEditorial.id : "";
  r = await call("reg", { name: "Арбитр апелляций", email: "appeal-reviewer@example.ru", pass: "parol1234", region: "moskva", role: "Автор текстов" });
  const appealReviewerToken = r.ok ? r.token : "";
  const appealReviewerId = r.ok && r.user ? r.user.id : "";
  const appealReviewerEmail = r.ok && r.user ? r.user.email : "";
  check("этап 5: аккаунт независимого арбитра создан для теста", r.ok === true && !!appealReviewerToken && !!appealReviewerId, r);
  await verifyAll();
  let confirmAppealReviewer = "";
  if (appealReviewerToken) {
    let actionCodes = await readData("action-codes.json") || {};
    actionCodes[appealReviewerId] = { at: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 900, sent: false, hash: "failed" };
    await writeData("action-codes.json", actionCodes);
    r = await call("action-code", { token: appealReviewerToken });
    check("после неудачной отправки повторный запрос не сообщает об успехе", r.ok === false && r.code === 409 && /не подтверждена/.test(r.error || ""), r);
    delete actionCodes[appealReviewerId];
    await writeData("action-codes.json", actionCodes);
    r = await call("action-code", { token: appealReviewerToken });
    const actionCodeResponse = r;
    check("этап 5: чувствительное действие запрашивает код через маршрут почты", r.ok === true && r.sent === true, r);
    const repeatedActionRequest = await call("action-code", { token: appealReviewerToken });
    check("повтор запроса в течение минуты не выдаётся за новое письмо", repeatedActionRequest.ok === true && repeatedActionRequest.sent === false && repeatedActionRequest.cooldown > 0, repeatedActionRequest);
    check("этап 5: сервер не возвращает одноразовый код в API-ответе",
      !Object.prototype.hasOwnProperty.call(actionCodeResponse, "code") &&
        !Object.prototype.hasOwnProperty.call(actionCodeResponse, "verificationCode"), actionCodeResponse);
    let capturedActionMail = {};
    try { capturedActionMail = JSON.parse(await readText("/site/api/mail-capture.json")); } catch (e) {}
    const actionCodeMatch = String(capturedActionMail.text || "").match(/Код:\s*([0-9]{6})/);
    check("этап 5: тестовый SMTP перехватил письмо с кодом для нужного аккаунта",
      capturedActionMail.to === appealReviewerEmail && !!actionCodeMatch, capturedActionMail);
    if (actionCodeMatch) {
      r = await call("action-confirm", { token: appealReviewerToken, code: actionCodeMatch[1] });
      confirmAppealReviewer = r.ok ? r.confirm : "";
      check("этап 5: код из перехваченного письма выпускает ограниченный пропуск",
        r.ok === true && !!confirmAppealReviewer && r.minutes === 30, r);
      const replayedCode = await call("action-confirm", { token: appealReviewerToken, code: actionCodeMatch[1] });
      check("этап 5: одноразовый код нельзя подтвердить повторно", replayedCode.ok === false && replayedCode.code === 403, replayedCode);
      const foreignConfirmation = await call("editorial-position-save", { token: token3, confirm: confirmAppealReviewer,
        editorialId: controlEditorialId, title: "Чужой пропуск", duties: "Проверяем привязку пропуска к владельцу учётной записи.",
        powers: [] });
      check("этап 5: пропуск из письма привязан к конкретному аккаунту",
        foreignConfirmation.ok === false && foreignConfirmation.code === 428, foreignConfirmation);
    } else {
      check("этап 5: код из перехваченного письма выпускает ограниченный пропуск", false, capturedActionMail);
    }
  }
  const mePostal = await call("me", { token: tokenP });
  const appealUserId = mePostal.ok && mePostal.user ? mePostal.user.id : "";
  let allUsersForEditorial = await readData("users.json");
  allUsersForEditorial = (allUsersForEditorial || []).map((u) => {
    if (u.id === authorId || u.id === appealUserId || u.id === appealReviewerId) u.editorialId = controlEditorialId;
    return u;
  });
  await writeData("users.json", allUsersForEditorial);
  const appealReviewerFixture = allUsersForEditorial.find((u) => u.id === appealReviewerId);
  check("этап 5: контрольный арбитр добавлен в состав тестовой редакции",
    !!appealReviewerFixture && appealReviewerFixture.editorialId === controlEditorialId && appealReviewerFixture.status === "active",
    appealReviewerFixture && { id: appealReviewerFixture.id, editorialId: appealReviewerFixture.editorialId, status: appealReviewerFixture.status });

  r = await call("editorial-control-view", { token: tokenK, editorialId: controlEditorialId });
  check("этап 5: посторонний аккаунт не открывает чужое пространство", r.ok === false && r.code === 403, r);
  r = await call("editorial-control-view", { token: tokenA, editorialId: controlEditorialId });
  check("этап 5: участник видит только свою редакцию", r.ok === true && r.editorial.id === controlEditorialId, r);
  check("этап 5: правило Бориса не автоматизировано и не раскрывает его email",
    r.ok === true && r.authorAccessRule && r.authorAccessRule.status === "scope_unresolved" &&
      !Object.prototype.hasOwnProperty.call(r.authorAccessRule, "borisEmail"), r.authorAccessRule);
  r = await call("editorial-position-save", { token: tokenA, editorialId: controlEditorialId,
    title: "Поддельная должность", duties: "Попытка выдать себе полномочия.", powers: ["workspace.manage"] });
  check("этап 5: участник не выдаёт себе административные полномочия", r.ok === false && r.code === 403, r);

  r = await call("editorial-position-save", { token: token3, editorialId: controlEditorialId,
    title: "Редактор-проверяющий", duties: "Проверяет источники, подписи, точность и подготовку текста к публикации.",
    powers: ["materials.review", "documents.review"] });
  check("этап 5: должность создаётся только после кода", r.ok === false && r.code === 428, r);
  r = await call("editorial-position-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    title: "Редактор-проверяющий", duties: "Проверяет источники, подписи, точность и подготовку текста к публикации.",
    powers: ["materials.review", "documents.review"] });
  check("этап 5: руководство создаёт версионируемую должность", r.ok === true && !!r.id, r);
  const reviewPositionId = r.id;
  r = await call("editorial-appointment-save", { token: token3, editorialId: controlEditorialId,
    userId: authorId, positionId: reviewPositionId, duties: "Проверяет источники, подписи, точность и подготовку текста к публикации.",
    powers: ["materials.review", "documents.review"], basis: "Решение основателя редакции", startAt: "", endAt: "" });
  check("этап 5: назначение требует подтверждение кодом", r.ok === false && r.code === 428, r);
  r = await call("editorial-appointment-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    userId: authorId, positionId: reviewPositionId, duties: "Проверяет источники, подписи, точность и подготовку текста к публикации.",
    powers: ["materials.review", "documents.review"], basis: "Решение основателя редакции", startAt: "", endAt: "" });
  check("этап 5: назначение фиксирует обязанности, срок и основание", r.ok === true && !!r.id, r);
  const reviewAppointmentId = r.id;
  r = await call("editorial-appointment-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    userId: appealReviewerId, positionId: reviewPositionId,
    duties: "Независимо проверяет документы редакции и соблюдение чек-листа.",
    powers: ["documents.review"], basis: "Назначение независимым проверяющим документов", startAt: "", endAt: "" });
  check("этап 5: отдельный проверяющий получает только полномочие проверки документов", r.ok === true, r);
  r = await call("editorial-control-view", { token: tokenA, editorialId: controlEditorialId });
  check("этап 5: сервер показывает список допущенных проверяющих", r.ok === true && r.can["documents.review"] === true &&
    r.members.some((m) => m.id === authorId && m.canReviewDocuments === true), r && { can: r.can, members: r.members });

  r = await call("editorial-mode-save",  { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    name: "Рабочий режим теста", scope: "editorial", area: "Редакция тестового региона",
    startAt: "2000-01-01T00:00:00Z", endAt: "2035-01-01T00:00:00Z", banner: "Текстовый режим без исполняемого кода",
    status: "published", sections: ["news", "documents"], approvalOrder: [reviewPositionId] });
  check("этап 5: режим принимает область, период, разделы и порядок согласования", r.ok === true && r.version === 1, r);

  const editorialPostData = Object.assign({}, article, { token: tokenA, requestId: "editorial-post-test-0001",
    title: "Материал в отдельной редакционной очереди", region: "moskva" });
  r = await call("submit", editorialPostData);
  const editorialPostId = r.ok ? r.post.id : "";
  const persistedEditorialPosts = await readData("posts.json");
  const persistedEditorialPost = persistedEditorialPosts && editorialPostId ? persistedEditorialPosts[editorialPostId] : null;
  check("этап 5: участник отправляет материал в свою редакцию", r.ok === true && !!editorialPostId &&
    persistedEditorialPost && persistedEditorialPost.editorialId === controlEditorialId, persistedEditorialPost);
  r = await call("queue", { token: token3 });
  check("этап 5: материал редакции не смешан с общей очередью", r.ok === true && !r.pending.some((p) => p.id === editorialPostId), r);
  r = await call("review", { token: token3, confirm: confirmD, id: editorialPostId, decision: "approve" });
  check("этап 5: общая очередь не обходит локальный маршрут согласования", r.ok === false && r.code === 403, r);
  const confirmAuthor = await makeConfirm(tokenA);
  r = await call("editorial-material-review", { token: tokenA, editorialId: controlEditorialId,
    id: editorialPostId, decision: "approve" });
  check("этап 5: редакционное решение требует подтверждения", r.ok === false && r.code === 428, r);
  r = await call("editorial-material-review", { token: tokenA, confirm: confirmAuthor, editorialId: controlEditorialId,
    id: editorialPostId, decision: "approve" });
  check("этап 5: назначенный редактор согласует материал по локальному порядку", r.ok === true && r.status === "published", r);
  r = await call("remove", { token: token3, confirm: confirmD, id: editorialPostId });
  check("этап 5: редакционный материал не удаляется бесследно", r.ok === false && r.code === 409, r);
  r = await call("state", {});
  check("этап 5: одобренный локально материал появляется публично", r.ok === true && r.posts.some((p) => p.id === editorialPostId), r);

  r = await call("editorial-position-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    title: "Ответственный по вето", duties: "Фиксирует основание вето и обеспечивает рассмотрение апелляции.", powers: ["veto.issue"] });
  const vetoPositionId = r.ok ? r.id : "";
  check("этап 5: полномочие вето выделено отдельной должностью", r.ok === true && !!vetoPositionId, r);
  r = await call("editorial-appointment-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    userId: authorId, positionId: vetoPositionId, duties: "Фиксирует основание вето и обеспечивает рассмотрение апелляции.",
    powers: ["veto.issue"], basis: "Отдельное решение о полномочии вето", startAt: "", endAt: "" });
  check("этап 5: локальный исполнитель получает только полномочие вето", r.ok === true, r);
  r = await call("editorial-position-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    title: "Арбитр апелляций", duties: "Независимо рассматривает доводы участников по действующим редакционным вето.",
    powers: ["veto.appeal"] });
  const appealReviewerPositionId = r.ok ? r.id : "";
  check("этап 5: право рассмотрения апелляций отделено от права вводить вето", r.ok === true && !!appealReviewerPositionId, r);
  r = await call("editorial-appointment-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    userId: appealReviewerId, positionId: appealReviewerPositionId,
    duties: "Независимо рассматривает доводы участников по действующим редакционным вето.",
    powers: ["veto.appeal"], basis: "Отдельное решение о рассмотрении апелляций", startAt: "", endAt: "" });
  check("этап 5: назначенный апелляционный арбитр получает отдельное полномочие", r.ok === true, r);
  r = await call("editorial-control-view", { token: tokenA, editorialId: controlEditorialId });
  check("этап 5: у исполнителя veto.issue нет полномочия veto.appeal",
    r.ok === true && r.can["veto.issue"] === true && r.can["veto.appeal"] === false, r && r.can);
  r = await call("editorial-control-view", { token: appealReviewerToken, editorialId: controlEditorialId });
  check("этап 5: у отдельного арбитра есть veto.appeal без права вводить вето",
    r.ok === true && r.can["veto.appeal"] === true && r.can["veto.issue"] === false, r && r.can);
  r = await call("editorial-veto-create", { token: tokenA, confirm: confirmAuthor, editorialId: controlEditorialId,
    scope: "material", postId: editorialPostId, days: 7, reason: "Нужно перепроверить источник ключевого утверждения." });
  check("этап 5: вето ограничено материалом, сроком и основанием", r.ok === true && !!r.id && !!r.endsAt, r);
  const vetoId = r.ok ? r.id : "";
  r = await call("state", {});
  check("этап 5: действующее вето скрывает публикацию, но не удаляет её", r.ok === true && !r.posts.some((p) => p.id === editorialPostId), r);
  r = await call("editorial-veto-appeal", { token: tokenP, editorialId: controlEditorialId, vetoId: vetoId,
    note: "Источник уже подтверждён первичным документом; просим пересмотреть ограничение." });
  check("этап 5: участник редакции подаёт апелляцию на вето", r.ok === true, r);
  const appealSubmitted = r.ok;
  const governanceAfterAppeal = await readData("editorial-governance.json");
  const vetoRowsAfterAppeal = governanceAfterAppeal && governanceAfterAppeal[controlEditorialId] &&
    Array.isArray(governanceAfterAppeal[controlEditorialId].vetoes) ? governanceAfterAppeal[controlEditorialId].vetoes : [];
  const vetoRecordAfterAppeal = vetoRowsAfterAppeal.find((v) => v.id === vetoId);
  const appealRecord = vetoRecordAfterAppeal && Array.isArray(vetoRecordAfterAppeal.appeals)
    ? vetoRecordAfterAppeal.appeals[vetoRecordAfterAppeal.appeals.length - 1] : null;
  const appealId = appealRecord ? appealRecord.id : "";
  check("этап 5: апелляция сохранена в журнале вето", appealSubmitted && !!appealId, appealRecord);
  r = await call("editorial-veto-review", { token: tokenA, confirm: confirmAuthor, editorialId: controlEditorialId,
    vetoId: vetoId, appealId: appealId, decision: "lift",
    note: "Проверка первичного документа подтверждает опубликованный факт." });
  check("этап 5: право вводить вето не даёт права рассматривать апелляции", r.ok === false && r.code === 403, r);
  r = await call("editorial-veto-review", { token: appealReviewerToken, confirm: confirmAppealReviewer, editorialId: controlEditorialId,
    vetoId: vetoId, appealId: appealId, decision: "lift",
    note: "Проверка первичного документа подтверждает опубликованный факт." });
  check("этап 5: назначенный независимый арбитр рассматривает апелляцию", r.ok === true, r);
  r = await call("state", {});
  check("этап 5: после снятия вето материал возвращается в публичную ленту", r.ok === true && r.posts.some((p) => p.id === editorialPostId), r);

  const electionNomEnd = new Date(Date.now() + 86400000).toISOString();
  const electionVoteEnd = new Date(Date.now() + 2 * 86400000).toISOString();
  const electionTermEnd = new Date(Date.now() + 400 * 86400000).toISOString();
  r = await call("editorial-election-create", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    title: "Выборы главного редактора тестового региона", positionId: "ep_chief_editor",
    nominationEndsAt: electionNomEnd, votingEndsAt: electionVoteEnd, termEndsAt: electionTermEnd,
    candidateIds: [authorId], voterIds: [authorId] });
  check("этап 5: выборы создаются с отдельными списками и закрытым участием владельца", r.ok === true && !!r.electionId, r);
  const electionId = r.ok ? r.electionId : "";
  r = await call("editorial-election-nominate", { token: tokenA, editorialId: controlEditorialId,
    electionId: electionId, statement: "Буду развивать региональную повестку, проверять источники и открыто объяснять решения редакции." });
  check("этап 5: допущенный кандидат подаёт программу", r.ok === true, r);
  let governanceData = await readData("editorial-governance.json");
  const electionWorkspace = governanceData && governanceData[controlEditorialId];
  const electionRow = electionId && electionWorkspace && Array.isArray(electionWorkspace.elections)
    ? electionWorkspace.elections.find((e) => e.id === electionId) : null;
  check("этап 5: созданные выборы сохранены до начала номинации", !!electionRow, electionRow || { electionId });
  if (electionRow) {
    electionRow.nominationEndsAt = new Date(Date.now() - 60000).toISOString();
    await writeData("editorial-governance.json", governanceData);
  }
  r = await call("editorial-election-start-voting", { token: token3, confirm: confirmD,
    editorialId: controlEditorialId, electionId: electionId });
  check("этап 5: после дедлайна фиксируется список избирателей", r.ok === true, r);
  r = await call("editorial-election-vote", { token: tokenA, editorialId: controlEditorialId,
    electionId: electionId, candidateId: authorId });
  check("этап 5: авторизованный избиратель подаёт один тайный голос", r.ok === true, r);
  r = await call("editorial-election-vote", { token: tokenA, editorialId: controlEditorialId,
    electionId: electionId, candidateId: authorId });
  check("этап 5: повторный бюллетень не удваивает голос", r.ok === true && r.replayed === true, r);
  governanceData = await readData("editorial-governance.json");
  const electionWorkspace2 = governanceData && governanceData[controlEditorialId];
  const electionRow2 = electionId && electionWorkspace2 && Array.isArray(electionWorkspace2.elections)
    ? electionWorkspace2.elections.find((e) => e.id === electionId) : null;
  check("этап 5: выборы доступны для закрытия голосования", !!electionRow2, electionRow2 || { electionId });
  if (electionRow2) {
    electionRow2.votingEndsAt = new Date(Date.now() - 30000).toISOString();
    await writeData("editorial-governance.json", governanceData);
  }
  r = await call("editorial-election-close", { token: token3, confirm: confirmD,
    editorialId: controlEditorialId, electionId: electionId });
  check("этап 5: закрытие формирует подсчёт, протокол и постановление", r.ok === true && r.status === "completed" &&
    r.protocol.winnerId === authorId && r.protocol.winnerVotes === 1, r);
  r = await call("editorial-control-view", { token: token3, editorialId: controlEditorialId });
  const closedElection = r.ok ? r.elections.find((e) => e.id === electionId) : null;
  check("этап 5: бюллетени не выдаются в API, публикуются только итоги",
    !!closedElection && !Object.prototype.hasOwnProperty.call(closedElection, "ballots") &&
    !!closedElection.protocol && closedElection.protocol.tally.length === 1, closedElection);
  check("этап 5: победитель назначен главным редактором на срок", r.ok && r.appointments.some((a) =>
    a.userId === authorId && a.positionId === "ep_chief_editor" && a.status === "active"), r && r.appointments);
  check("этап 5: постановление выборов хранится как версия документа", r.ok && r.documents.some((d) =>
    d.electionId === electionId && d.type === "resolution" && d.status === "published"), r && r.documents);

  r = await call("editorial-document-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    type: "rule", title: "Правило тестовой редакции", status: "published", scope: "Редакция",
    body: "Текстовый пример: <script>alert(1)</script> остаётся обычным текстом, а не исполняемым кодом." });
  check("этап 5: API не позволяет обойти назначенную проверку и опубликовать документ напрямую", r.ok === false && r.code === 409, r);
  r = await call("editorial-document-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    type: "rule", title: "Правило тестовой редакции", status: "draft", scope: "Редакция",
    body: "Текстовый пример: <script>alert(1)</script> остаётся обычным текстом, а не исполняемым кодом." });
  check("этап 5: локальное правило сохраняется как черновая версия", r.ok === true && r.version === 1, r);
  r = await call("editorial-control-view", { token: token3, editorialId: controlEditorialId });
  const savedRule = r.ok ? r.documents.find((d) => d.title === "Правило тестовой редакции") : null;
  check("этап 5: пользовательские тексты возвращаются без выполнения HTML", !!savedRule && /<script>alert\(1\)<\/script>/.test(savedRule.body), savedRule);
  check("этап 5: для новых документов предварительно включена подпись", !!savedRule && savedRule.signatureRequired === true, savedRule && savedRule.signatureRequired);
  const signatureTestIp = "198.51.100.250";
  r = await call("editorial-document-sign-request", { token: token3, editorialId: controlEditorialId, documentId: savedRule.id }, signatureTestIp);
  check("этап 5: черновик нельзя подписать до прохождения проверки", r.ok === false && r.code === 409, r);

  r = await call("editorial-document-review", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "assign", reviewerId: appealUserId });
  check("этап 5: сервер запрещает назначить проверяющим участника без полномочия документов", r.ok === false && r.code === 403, r);
  r = await call("editorial-document-review", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "assign", reviewerId: authorId });
  check("этап 5: назначение проверяющего сохраняет запись и отправляет email", r.ok === true && r.notificationSent === true, r);
  const assignmentMail = JSON.parse(await readText("/site/api/mail-capture.json"));
  check("этап 5: письмо назначения не содержит текст документа и адресовано проверяющему", assignmentMail.to === "stage-author@example.ru" &&
    /назначен вам проверяющим/.test(assignmentMail.text) && !assignmentMail.text.includes("Текстовый пример:"),
    { to: assignmentMail.to, subject: assignmentMail.subject });
  r = await call("editorial-document-review", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "submit" });
  check("этап 5: черновик отправлен назначенному проверяющему, статус и письмо записаны", r.ok === true &&
    r.reviewStatus === "pending_review" && r.notificationSent === true, r);
  const completeChecklist = { complete: { checked: true, note: "" }, facts: { checked: true, note: "Источник сверён" },
    sources: { checked: true, note: "" }, privacy: { checked: true, note: "" }, language: { checked: true, note: "" } };
  r = await call("editorial-document-review", { token: appealReviewerToken, confirm: confirmAppealReviewer,
    editorialId: controlEditorialId, documentId: savedRule.id, version: 1, reviewAction: "checklist", checklist: completeChecklist });
  check("этап 5: проверять может только конкретно назначенный редактор", r.ok === false && r.code === 403, r);
  r = await call("editorial-document-review", { token: tokenA, confirm: confirmAuthor, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "request_changes", note: "Уточните источник второго абзаца и добавьте ссылку на первичный документ." });
  check("этап 5: запрос исправлений требует основания и сохраняет статус", r.ok === true &&
    r.reviewStatus === "changes_requested" && r.notificationSent === true, r);
  const correctionsMail = JSON.parse(await readText("/site/api/mail-capture.json"));
  check("этап 5: автор получает письмо с решением и замечанием без раскрытия лишних данных", correctionsMail.to === "first@example.ru" &&
    correctionsMail.text.includes("нужны исправления") && correctionsMail.text.includes("Уточните источник"),
    { to: correctionsMail.to, subject: correctionsMail.subject });
  r = await call("editorial-document-review", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "submit" });
  check("этап 5: после доработки документ можно отправить на повторную проверку", r.ok === true && r.reviewStatus === "pending_review", r);
  const incompleteChecklist = { complete: { checked: true, note: "" }, facts: { checked: false, note: "" },
    sources: { checked: false, note: "" }, privacy: { checked: false, note: "" }, language: { checked: false, note: "" } };
  r = await call("editorial-document-review", { token: tokenA, confirm: confirmAuthor, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "approve", checklist: incompleteChecklist });
  check("этап 5: нельзя опубликовать документ с неполным чек-листом", r.ok === false && r.code === 409, r);
  r = await call("editorial-document-review", { token: tokenA, confirm: confirmAuthor, editorialId: controlEditorialId,
    documentId: savedRule.id, version: 1, reviewAction: "approve", checklist: completeChecklist });
  check("этап 5: полный чек-лист позволяет опубликовать версию, подпись пока не создана", r.ok === true &&
    r.reviewStatus === "approved" && r.status === "published" && r.notificationSent === true, r);
  r = await call("editorial-control-view", { token: token3, editorialId: controlEditorialId });
  const approvedRule = r.ok ? r.documents.find((d) => d.id === savedRule.id) : null;
  check("этап 5: решение, чек-лист и неподписанность видны в журнале", !!approvedRule &&
    approvedRule.reviewHistory.some((event) => event.action === "request_changes") &&
    approvedRule.reviewHistory.some((event) => event.action === "approve") &&
    approvedRule.reviewChecklist.complete.checked && approvedRule.signatureVerification.status === "unsigned",
    approvedRule && { status: approvedRule.status, review: approvedRule.reviewStatus,
      events: approvedRule.reviewHistory.map((event) => event.action), signature: approvedRule.signatureVerification.status });

  const signatureRequestResult = await call("editorial-document-sign-request", { token: token3,
    editorialId: controlEditorialId, documentId: savedRule.id }, signatureTestIp);
  const signatureChallenge = signatureRequestResult.ok ? signatureRequestResult.challengeId : "";
  check("этап 5: код подписи запрошен для точной опубликованной версии", signatureRequestResult.ok === true &&
    /^[a-f0-9]{32}$/.test(signatureChallenge) && signatureRequestResult.expiresIn === 600, signatureRequestResult);
  let signingMail = null;
  try { signingMail = JSON.parse(await readText("/site/api/mail-capture.json")); } catch (e) {}
  const signatureCodeMatch = signingMail && String(signingMail.text || "").match(/Код:\s*([0-9]{6})/);
  const challengeRows = await readData("editorial-sign-challenges.json") || {};
  const storedChallenge = Object.values(challengeRows).find((row) => row.documentId === savedRule.id);
  check("этап 5: email-код не возвращается API, а сервер хранит только его хеш и digest версии", !!signatureCodeMatch &&
    signingMail.to === "first@example.ru" && !Object.prototype.hasOwnProperty.call(signatureRequestResult, "code") &&
    !!storedChallenge && storedChallenge.documentVersion === 1 && /^[a-f0-9]{64}$/.test(storedChallenge.digest || "") &&
    storedChallenge.digest === approvedRule.signatureVerification.digest &&
    !Object.prototype.hasOwnProperty.call(storedChallenge, "code"), signingMail && { to: signingMail.to, subject: signingMail.subject });
  r = await call("editorial-document-sign", { token: token3, editorialId: controlEditorialId, documentId: savedRule.id,
    challengeId: signatureChallenge, code: "000000", acknowledged: true, gestureConfirmed: false }, signatureTestIp);
  check("этап 5: неверный email-код не создаёт подпись", r.ok === false && r.code === 401, r);
  r = await call("editorial-document-sign", { token: token3, editorialId: controlEditorialId, documentId: savedRule.id,
    challengeId: signatureChallenge, code: signatureCodeMatch ? signatureCodeMatch[1] : "000000", acknowledged: true,
    gestureConfirmed: false }, signatureTestIp);
  const signatureId = r.ok ? r.signatureId : "";
  check("этап 5: подпись подтверждается кодом почты без использования жеста как фактора личности", r.ok === true &&
    r.verification && r.verification.status === "valid" && /^[a-f0-9]{64}$/.test(r.verification.digest), r);
  const signatureReplay = await call("editorial-document-sign", { token: token3, editorialId: controlEditorialId,
    documentId: savedRule.id, challengeId: signatureChallenge, code: signatureCodeMatch ? signatureCodeMatch[1] : "000000",
    acknowledged: true, gestureConfirmed: false }, signatureTestIp);
  check("этап 5: повтор сетевого запроса идемпотентен и не дублирует подпись", signatureReplay.ok === true && signatureReplay.replayed === true, signatureReplay);
  r = await call("editorial-document-verify", { token: token3, editorialId: controlEditorialId, documentId: savedRule.id });
  check("этап 5: независимая проверка подтверждает подпись и SHA-256 версии", r.ok === true &&
    r.verification.status === "valid" && r.verification.signatures.length === 1, r);
  r = await call("editorial-document-revoke-signature", { token: token3, confirm: confirmD,
    editorialId: controlEditorialId, documentId: savedRule.id, signatureId: signatureId,
    reason: "Контрольный отзыв для проверки журнала." }, signatureTestIp);
  check("этап 5: отзыв требует основания и переводит версию в недействительную", r.ok === true &&
    r.verification.status === "revoked" && r.verification.valid === false, r);
  let persistedGovernance = await readData("editorial-governance.json");
  let signatureEvents = persistedGovernance[controlEditorialId].documents.find((d) => d.id === savedRule.id).signatureEvents;
  check("этап 5: журнал подписи хранит HMAC-события без рисунка жеста", signatureEvents.length === 2 &&
    signatureEvents.every((event) => /^[a-f0-9]{64}$/.test(event.integrity || "")) && signatureEvents[0].method === "email_code" &&
    !Object.prototype.hasOwnProperty.call(signatureEvents[0], "gestureConfirmed") && !Object.prototype.hasOwnProperty.call(signatureEvents[0], "stroke"),
    signatureEvents.map((event) => ({ type: event.type, integrity: !!event.integrity, method: event.method })));

  r = await call("editorial-document-save", { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    id: savedRule.id, type: "rule", title: "Правило тестовой редакции", status: "draft", scope: "Редакция",
    body: "Новая версия: <script>alert(1)</script> остаётся обычным текстом, а документ заново проходит проверку." });
  check("этап 5: изменение текста создаёт новую неподписанную версию", r.ok === true && r.version === 2, r);
  r = await call("editorial-control-view", { token: token3, editorialId: controlEditorialId });
  const unsignedNewVersion = r.ok ? r.documents.find((d) => d.id === savedRule.id) : null;
  const oldRuleVersion = unsignedNewVersion && unsignedNewVersion.history.find((v) => v.version === 1);
  check("этап 5: старая отозванная подпись сохранена в истории версии, новая версия без подписи", !!unsignedNewVersion &&
    unsignedNewVersion.version === 2 && unsignedNewVersion.signatureEvents.length === 0 &&
    oldRuleVersion && oldRuleVersion.signatureVerification.status === "revoked" &&
    unsignedNewVersion.signatureVerification.status === "not_published" && unsignedNewVersion.reviewStatus === "draft",
    unsignedNewVersion && { version: unsignedNewVersion.version, current: unsignedNewVersion.signatureVerification.status,
      old: oldRuleVersion && oldRuleVersion.signatureVerification.status, review: unsignedNewVersion.reviewStatus });
  check("этап 5: история решений не теряется при создании новой версии", !!unsignedNewVersion &&
    unsignedNewVersion.reviewHistory.some((event) => event.action === "request_changes") &&
    unsignedNewVersion.reviewHistory.some((event) => event.action === "approve") &&
    unsignedNewVersion.reviewHistory.some((event) => event.action === "version_created"),
    unsignedNewVersion && unsignedNewVersion.reviewHistory.map((event) => event.action));

  r = await call("editorial-position-save",  { token: token3, confirm: confirmD, editorialId: controlEditorialId,
    id: "ep_editor", title: "Редактор", duties: "Обновлённое описание базовой редакционной должности для проверки версии.",
    powers: ["materials.review"] });
  check("этап 5: изменение должности увеличивает её версию и сохраняет историю",
    r.ok === true, r);
  r = await call("editorial-control-view", { token: token3, editorialId: controlEditorialId });
  const versionedPosition = r.ok ? r.positions.filter((p) => p.id === "ep_editor")[0] : null;
  check("этап 5: у должности доступна предыдущая версия", !!versionedPosition && versionedPosition.version === 2 && versionedPosition.history.length === 1, versionedPosition);

  // 22. БАНК ДОКУМЕНТОВ: заявка → загрузка → review → приватная выдача.
  const vaultMemberReg = await call("reg", { name: "Участник Банка", email: "vault-member@example.ru", pass: "parol1234", region: "moskva" });
  const vaultMemberToken = vaultMemberReg.ok ? vaultMemberReg.token : "";
  await verifyAll();
  const vaultMemberMe = await call("me", { token: vaultMemberToken });
  const vaultMemberId = vaultMemberMe && vaultMemberMe.user ? vaultMemberMe.user.id : "";
  const vaultManagerReg = await call("reg", { name: "Проверяющий Банка", email: "vault-manager@example.ru", pass: "parol1234", region: "moskva" }, "203.0.113.88");
  const vaultManagerToken = vaultManagerReg.ok ? vaultManagerReg.token : "";
  await verifyAll();
  const vaultManagerMe = await call("me", { token: vaultManagerToken });
  const vaultManagerId = vaultManagerMe && vaultManagerMe.user ? vaultManagerMe.user.id : "";
  let vaultUsers = await readData("users.json") || [];
  vaultUsers = vaultUsers.map((u) => u.id === vaultManagerId
    ? Object.assign({}, u, { access: "Пользователь", perms: { "+": ["docs.manage"], "-": [] } }) : u);
  await writeData("users.json", vaultUsers);
  check("тестовые участник и проверяющий созданы", !!vaultMemberId && !!vaultManagerId, { member: vaultMemberId, manager: vaultManagerId });
  const vaultManagerConfirm = await makeConfirm(vaultManagerToken);
  const vaultAdminConfirm = await makeConfirm(token3);
  r = await call("document-bank", { token: vaultMemberToken });
  check("участник читает только собственный банк документов", r.ok === true && Array.isArray(r.documents) &&
    r.membershipAgreement.status === "not_signed", r);
  r = await call("document-bank", { token: vaultMemberToken, userId: vaultManagerId });
  check("участник не читает банк другого человека", r.ok === false && r.code === 403, r);
  r = await call("document-request-queue", { token: vaultManagerToken });
  check("docs.manage открывает очередь, но без docs.view не получает весь банк", r.ok === true &&
    Array.isArray(r.requests) && Array.isArray(r.documents) && r.documents.length === 0, r);

  r = await call("document-request-create", { token: vaultMemberToken, type: "authorship",
    purpose: "Справка нужна для оформления редакционного портфолио." });
  const vaultRequestId = r.ok && r.request ? r.request.id : "";
  check("участник создаёт запрос на документ", r.ok === true && r.request.status === "pending" && !!vaultRequestId, r);
  r = await call("document-request-queue", { token: vaultManagerToken });
  check("очередь показывает автора и запрос", r.ok === true && r.requests.some((q) => q.id === vaultRequestId &&
    q.userId === vaultMemberId && q.userName === "Участник Банка"), r.ok ? r.requests.filter((q) => q.id === vaultRequestId) : r);
  r = await call("document-request-review", { token: vaultManagerToken, confirm: vaultManagerConfirm,
    id: vaultRequestId, status: "in_review" });
  check("проверяющий берёт заявку в работу только после подтверждения", r.ok === true && r.request.status === "in_review", r);

  function makeTestPdf(label) {
    const content = "BT /F1 12 Tf 72 720 Td (" + String(label).replace(/[()\\]/g, "") + ") Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
      "<< /Length " + Buffer.byteLength(content, "ascii") + " >>\nstream\n" + content + "\nendstream",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let out = "%PDF-1.4\n";
    const offsets = [0];
    objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(out, "ascii")); out += (i + 1) + " 0 obj\n" + obj + "\nendobj\n"; });
    const xref = Buffer.byteLength(out, "ascii");
    out += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
    for (let i = 1; i < offsets.length; i++) out += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
    out += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
    return Buffer.from(out, "ascii");
  }
  const vaultPdf = makeTestPdf("Vault document test");
  const vaultPdfUrl = "data:application/pdf;base64," + vaultPdf.toString("base64");
  r = await call("document-upload", { token: vaultManagerToken, confirm: vaultManagerConfirm,
    userId: vaultMemberId, type: "authorship", title: "Справка по заявке", requestId: vaultRequestId, data: vaultPdfUrl });
  const pendingVaultDoc = r.ok && r.document ? r.document : null;
  check("загруженный PDF сохраняется в закрытом банке как pending_review без кода проверки",
    r.ok === true && pendingVaultDoc && pendingVaultDoc.status === "pending_review" &&
      pendingVaultDoc.reviewStatus === "pending" && pendingVaultDoc.verificationAvailable === false &&
      pendingVaultDoc.integrityStatus === "file_unchanged" && pendingVaultDoc.registryNumber === "REG-" + pendingVaultDoc.id, r);
  r = await call("document-upload", { token: vaultManagerToken, confirm: vaultManagerConfirm,
    userId: vaultMemberId, type: "authorship", title: "Подмена фото под PDF", requestId: vaultRequestId,
    data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\\nnot a complete PDF").toString("base64") });
  check("файл с неверной PDF-сигнатурой не принимается", r.ok === false && r.code === 400, r);
  r = await call("document-bank", { token: vaultMemberToken, userId: vaultMemberId });
  check("владелец не видит документ до редакционного решения", r.ok === true &&
    !r.documents.some((doc) => doc.id === (pendingVaultDoc && pendingVaultDoc.id)), r.documents);
  r = await call("document-request-queue", { token: vaultManagerToken });
  check("docs.manage получает только очередь PDF, ожидающих проверки", r.ok === true &&
    r.documents.length === 1 && r.documents[0].id === (pendingVaultDoc && pendingVaultDoc.id) &&
    r.documents.every((doc) => doc.status === "pending_review"), r.ok ? r.documents : r);

  async function makeMediaCookie(userId, token) {
    const raw = crypto.randomBytes(32).toString("hex");
    const sessions = await readData("media-sessions.json") || {};
    sessions[crypto.createHash("sha256").update(raw).digest("hex")] = {
      userId: userId,
      tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    await writeData("media-sessions.json", sessions);
    return raw;
  }
  const vaultManagerCookie = await makeMediaCookie(vaultManagerId, vaultManagerToken);
  const vaultMemberCookie = await makeMediaCookie(vaultMemberId, vaultMemberToken);
  const pendingMedia = await callMedia("document-file", pendingVaultDoc && pendingVaultDoc.id, vaultManagerCookie);
  check("docs.manage может открыть только PDF, ожидающий проверки", pendingMedia.code === 200 &&
    Buffer.from(pendingMedia.body || "", "base64").equals(vaultPdf), pendingMedia);
  const ownerPendingMedia = await callMedia("document-file", pendingVaultDoc && pendingVaultDoc.id, vaultMemberCookie);
  check("владелец не может открыть PDF до одобрения", ownerPendingMedia.code === 404, ownerPendingMedia);
  const pendingRows = await readData("official-documents.json") || [];
  const pendingRecord = pendingRows.find((doc) => doc.id === (pendingVaultDoc && pendingVaultDoc.id));
  const mediaRowsForVault = await readData("private-media.json") || {};
  const originalPrivatePdf = pendingRecord && mediaRowsForVault[pendingRecord.fileId]
    ? await readBytes("/smena-data/private/" + pendingRecord.fileId + ".bin") : null;
  if (pendingRecord && originalPrivatePdf) {
    await php.writeFile("/smena-data/private/" + pendingRecord.fileId + ".bin", Buffer.concat([originalPrivatePdf, Buffer.from("tamper")]));
    r = await call("document-review", { token: vaultManagerToken, confirm: vaultManagerConfirm,
      id: pendingVaultDoc.id, decision: "approved", note: "" });
    check("редакция не утверждает изменённый после загрузки PDF", r.ok === false && r.code === 409, r);
    await php.writeFile("/smena-data/private/" + pendingRecord.fileId + ".bin", originalPrivatePdf);
  } else {
    check("фикстура закрытого PDF найдена для проверки целостности", false, pendingRecord);
  }
  r = await call("document-review", { token: vaultManagerToken, confirm: vaultManagerConfirm,
    id: pendingVaultDoc && pendingVaultDoc.id, decision: "approved", note: "Просмотрен редакцией." });
  check("решение редакции публикует PDF и сохраняет отметку об ограниченном review",
    r.ok === true && r.document.status === "issued" && r.document.reviewStatus === "reviewed" &&
      /не подтверждает/.test(r.notice || ""), r);
  const approvedRequest = (await readData("document-requests.json") || []).find((q) => q.id === vaultRequestId);
  check("заявка атомарно связана с опубликованным документом", !!approvedRequest && approvedRequest.status === "issued" &&
    approvedRequest.documentId === pendingVaultDoc.id, approvedRequest);
  const approvedMemberBank = await call("document-bank", { token: vaultMemberToken, userId: vaultMemberId });
  check("после одобрения PDF появляется в банке владельца", approvedMemberBank.ok === true &&
    approvedMemberBank.documents.some((doc) => doc.id === pendingVaultDoc.id && doc.status === "issued"), approvedMemberBank);
  const approvedMedia = await callMedia("document-file", pendingVaultDoc && pendingVaultDoc.id, vaultMemberCookie);
  check("владелец открывает PDF после одобрения", approvedMedia.code === 200 &&
    Buffer.from(approvedMedia.body || "", "base64").equals(vaultPdf), approvedMedia);
  const managerApprovedMedia = await callMedia("document-file", pendingVaultDoc && pendingVaultDoc.id, vaultManagerCookie);
  check("docs.manage без docs.view теряет доступ после выхода PDF из review-очереди", managerApprovedMedia.code === 403, managerApprovedMedia);
  const managerQueueAfterApproval = await call("document-request-queue", { token: vaultManagerToken });
  check("закрытый PDF убран из очереди ограниченного review", managerQueueAfterApproval.ok === true &&
    !managerQueueAfterApproval.documents.some((doc) => doc.id === pendingVaultDoc.id), managerQueueAfterApproval.documents);

  r = await call("document-request-external", { token: vaultManagerToken, confirm: vaultManagerConfirm,
    userId: vaultMemberId, requesterName: "Тестовая внешняя редакция", requesterEmail: "external@example.ru",
    type: "other", purpose: "Запрошена справка для редакционной проверки документов." });
  check("сотрудник регистрирует внешний запрос только после подтверждения", r.ok === true &&
    r.request.requesterType === "external" && r.request.requesterName === "Тестовая внешняя редакция", r);
  const externalRequest = r.request;
  r = await call("document-request-queue", { token: vaultManagerToken });
  check("внешний запрос отображается в очереди с указанием заявителя", r.ok === true &&
    r.requests.some((q) => q.id === externalRequest.id && q.requesterEmail === "external@example.ru"), r.ok ? r.requests.filter((q) => q.id === externalRequest.id) : r);
  r = await call("document-request-review", { token: vaultManagerToken, confirm: vaultManagerConfirm,
    id: externalRequest.id, status: "rejected", note: "Внешний запрос не содержит основания." });
  check("внешний запрос можно отклонить с основанием", r.ok === true && r.request.status === "rejected", r);

  // 23. ГОДОВОЕ СОГЛАШЕНИЕ: только утверждённые условия, email-код и freeze/renewal.
  r = await call("annual-agreement-info", { token: vaultMemberToken });
  check("без закрытого approved-конфига условия не создаются автоматически", r.ok === true &&
    r.agreementTerms.configured === false && r.membershipAgreement.status === "not_signed", r);
  r = await call("annual-agreement-paper", { token: vaultMemberToken });
  check("бумажный PDF закрыт без утверждённого текста условий", r.ok === false && r.code === 503, r);
  r = await call("annual-agreement-code", { token: vaultMemberToken });
  check("подписание отключено без утверждённого текста", r.ok === false && r.code === 503, r);
  await writeData("annual-agreement-terms.json", {
    approved: true, version: "test-2026-v1", title: "Тестовое соглашение об участии",
    approvedAt: new Date().toISOString(), approvedBy: "Тестовый владелец",
    clauses: ["Тестовый текст пункта об условиях участия."],
  });
  r = await call("annual-agreement-info", { token: vaultMemberToken });
  check("утверждённые условия доступны для чтения до запроса кода", r.ok === true &&
    r.agreementTerms.configured === true && r.agreementTerms.version === "test-2026-v1" &&
    r.agreementTerms.terms.some((line) => /один год/.test(line)), r);
  r = await call("annual-agreement-code", { token: vaultMemberToken });
  let agreementMail = null;
  try { agreementMail = JSON.parse(await readText("/site/api/mail-capture.json")); } catch (e) {}
  const agreementCodeMatch = agreementMail && String(agreementMail.text || "").match(/(?:код|code)\s*:?\s*([0-9]{6})/i);
  check("код приходит письмом и API не возвращает одноразовый секрет", r.ok === true && r.sent === true &&
    !Object.prototype.hasOwnProperty.call(r, "code") && !!agreementCodeMatch, { response: r, mail: !!agreementMail });
  r = await call("annual-agreement-sign", { token: vaultMemberToken, code: "000000" });
  check("неверный код не подписывает соглашение", r.ok === false && r.code === 401, r);
  r = await call("annual-agreement-sign", { token: vaultMemberToken, code: agreementCodeMatch ? agreementCodeMatch[1] : "000000" });
  const signedAgreement = r.ok ? r.document : null;
  const signedAgreementCode = r.ok ? r.verificationCode : "";
  const signedStart = r.ok && r.membershipAgreement ? Date.parse(r.membershipAgreement.startsAt) : 0;
  const signedExpiry = r.ok && r.membershipAgreement ? Date.parse(r.membershipAgreement.expiresAt) : 0;
  check("верный код сохраняет PDF и активирует ровно годовой срок участия", r.ok === true && signedAgreement &&
    signedAgreement.type === "annual_agreement" && signedAgreement.status === "issued" &&
    signedExpiry > signedStart && signedExpiry - signedStart >= 364 * 86400000 && signedExpiry - signedStart <= 366 * 86400000,
    r.ok ? { type: signedAgreement.type, startsAt: r.membershipAgreement.startsAt, expiresAt: r.membershipAgreement.expiresAt } : r);
  check("подписание кодом не объявлено УКЭП", r.ok === true && /не УКЭП/.test(signedAgreement.signatureTypeLabel || ""), signedAgreement);
  r = await call("annual-agreement-code", { token: vaultMemberToken });
  check("действующее соглашение не позволяет запросить код досрочного продления", r.ok === false && r.code === 409, r);
  r = await call("document-verify", { number: signedAgreement && signedAgreement.docNumber, code: signedAgreementCode });
  check("номер и код из подписанного PDF проходят публичную проверку записи", r.ok === true && r.found === true &&
    r.valid === true && r.status === "valid" && r.document && r.document.title === "Тестовое соглашение об участии" &&
    r.document.expiresAt === signedAgreement.expiresAt, r);

  let freezeUsers = await readData("users.json") || [];
  freezeUsers = freezeUsers.map((u) => u.id === vaultMemberId ? Object.assign({}, u, {
    membershipAgreement: Object.assign({}, u.membershipAgreement || {}, { status: "active", expiresAt: "2000-01-01T00:00:00Z" }),
  }) : u);
  await writeData("users.json", freezeUsers);
  r = await call("annual-agreement-info", { token: vaultMemberToken });
  check("истёкший срок отображается как замороженный, но остаётся читаемым", r.ok === true &&
    r.membershipAgreement.status === "expired" && r.membershipAgreement.frozen === true, r);
  r = await call("document-bank", { token: vaultMemberToken, userId: vaultMemberId });
  check("замороженный аккаунт продолжает читать ранее выданные документы", r.ok === true &&
    r.documents.some((doc) => doc.id === (signedAgreement && signedAgreement.id)), r.ok ? r.documents.map((doc) => doc.id) : r);
  r = await call("document-request-create", { token: vaultMemberToken, type: "other",
    purpose: "Запрос во время действия заморозки аккаунта." });
  check("замороженный аккаунт не может создавать новые запросы", r.ok === false && r.code === 423, r);
  const signedAgreementCookie = await makeMediaCookie(vaultMemberId, vaultMemberToken);
  const frozenAgreementMedia = await callMedia("document-file", signedAgreement && signedAgreement.id, signedAgreementCookie);
  check("замороженный владелец сохраняет чтение файла своего годового соглашения", frozenAgreementMedia.code === 200, frozenAgreementMedia);
  r = await call("annual-agreement-code", { token: vaultMemberToken });
  agreementMail = null;
  try { agreementMail = JSON.parse(await readText("/site/api/mail-capture.json")); } catch (e) {}
  const renewalCodeMatch = agreementMail && String(agreementMail.text || "").match(/(?:код|code)\s*:?\s*([0-9]{6})/i);
  check("после истечения срока пользователь может запросить код продления", r.ok === true && r.sent === true && !!renewalCodeMatch, r);
  r = await call("annual-agreement-sign", { token: vaultMemberToken, code: renewalCodeMatch ? renewalCodeMatch[1] : "000000" });
  check("повторное подписание снимает заморозку и выдаёт новый срок", r.ok === true &&
    r.membershipAgreement.status === "active" && Date.parse(r.membershipAgreement.expiresAt) > Date.now(), r);

  console.log("\n=== ИТОГ ===");
  let bad = 0;
  results.forEach((x) => {
    if (!x.ok) bad++;
    console.log((x.ok ? "  ok   " : "  FAIL ") + x.name + (x.ok ? "" : " → " + String(x.extra || "")));
  });
  console.log(bad === 0 ? "\nвсе проверки пройдены" : "\nпровалено: " + bad);
  process.exit(bad === 0 ? 0 : 1);
 } catch (e) {
   console.log("СБОЙ ПРОГОНА:", e && (e.message || e.errno || e));
   process.exit(2);
 }
})();
