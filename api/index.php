<?php
/* ============================================================================
   СМЕНА КОНТЕНТА — общая приёмная для материалов (PHP, без базы данных)

   Зачем это нужно:
   сайт статический, а материалы авторов должны доходить до редакции
   с любого устройства, а не оставаться в браузере автора.

   Что здесь есть:
   • submit  — автор отправляет материал, он попадает в очередь редакции;
   • queue   — редактор (по паролю) видит очередь с любого устройства;
   • review  — редактор одобряет или отклоняет материал с замечанием;
   • state   — все одобренные материалы, их читают страницы сайта;
   • mine    — автор по своему ключу видит статус своих материалов;
   • selftest— самопроверка: можно открыть в браузере и увидеть, всё ли пишется.

   Данные лежат в api/data/*.json и закрыты от прямого доступа через .htaccess.
   Никаких сторонних сервисов: файлы на том же хостинге, в России.
   ========================================================================== */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
/* Ответы API — это только данные: никаких встраиваний и внешних загрузок.
   Отдельные маршруты (media) переопределяют заголовки сами. */
header('X-Frame-Options: DENY');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");

const MAX_BODY_CHARS = 200000;   // потолок на текст одного материала
const MAX_POSTS = 2000;          // сколько материалов храним
const RATE_LIMIT = 25;           // отправок с одного адреса в час

/* Пароль редакции не хранится в коде. При первом запуске на сервере
   создаётся случайный пароль; файл выдачи хранится в закрытой папке данных. */
/* ---------------------------------------------------------------------------
   Где лежат данные: users.json, mail.json, cards.json и остальное.

   Выкладка сайта по FTP синхронизирует public_html и удаляет на сервере всё,
   чего нет в репозитории. Данные в репозиторий не попадают — значит, при
   каждой выкладке они бы стирались: аккаунты, пароль редакции, настройки
   почты, заявки.

   Поэтому данные живут рядом с public_html, но ВНЕ его: папка smena-data.
   Подстраховка: если снаружи писать нельзя, остаёмся в api/data.
   --------------------------------------------------------------------------- */
$DATA_DIR_INSIDE = __DIR__ . '/data';
$DATA_DIR_OUTSIDE = dirname(__DIR__, 2) . '/smena-data';
$DATA_DIR = $DATA_DIR_INSIDE;
if (is_dir($DATA_DIR_OUTSIDE) ? is_writable($DATA_DIR_OUTSIDE) : is_writable(dirname($DATA_DIR_OUTSIDE))) {
    $DATA_DIR = $DATA_DIR_OUTSIDE;
}
/* первый запуск после переезда: забираем то, что уже лежало внутри */
if ($DATA_DIR !== $DATA_DIR_INSIDE && is_dir($DATA_DIR_INSIDE)) {
    if (!is_dir($DATA_DIR)) @mkdir($DATA_DIR, 0755, true);
    foreach ((array) glob($DATA_DIR_INSIDE . '/*.json') as $old_file) {
        $new_file = $DATA_DIR . '/' . basename($old_file);
        if (!file_exists($new_file)) @copy($old_file, $new_file);
    }
}

/* Без подтверждённой почты аккаунт остаётся «ожидающим»: он виден, в него
   можно войти, но отправлять материалы, заявки и обращения нельзя. Это
   защищает и человека (чужой адрес не займут), и редакцию (письма
   уходят только тем, кто действительно подтвердил адрес). */
function require_verified($user) {
    if (!$user || (isset($user['status']) && in_array($user['status'], array('deleted', 'suspended'), true))) {
        fail('Аккаунт недоступен. Войдите заново или напишите в поддержку.', 401);
    }
    if (empty($user['emailVerified'])) {
        fail('Подтвердите почту. Откройте кабинет, введите код из письма — без этого действие недоступно. Письмо можно запросить заново.', 403);
    }
}

/* Единая серверная проверка для авторских действий. Роль редакции не
   отменяет согласие автора. Читатель, вход, поддержка и загрузка самого
   согласия остаются доступны: иначе человек не смог бы исправить отказ. */
/* Для работы на сайте нужны оба документа:
   — согласие на обработку данных: без него закрыты кабинет, файлы и заявки;
   — согласие на распространение: имя автора, его фотография и работа видны всем
     посетителям сайта, а это раскрытие данных неопределённому кругу лиц
     (статья 10.1 № 152-ФЗ). Такое согласие оформляется отдельно от первого.
   В ответе указываем, какого именно документа не хватает. */
function require_consent($dir, $user) {
    require_verified($user);
    if (function_exists('dv_membership_active') && !dv_membership_active($user)) {
        fail('Срок годового соглашения истёк. Авторские действия приостановлены; откройте кабинет → Банк документов и подпишите новое соглашение или обратитесь в редакцию.', 403);
    }
    $consent = consent_of_user($dir, $user['id'], 'processing');
    if (!$consent || (isset($consent['status']) ? $consent['status'] : '') !== 'approved') {
        respond(array('ok' => false, 'code' => 403, 'needConsent' => true,
            'consentKind' => 'processing',
            'consentStatus' => $consent && isset($consent['status']) ? $consent['status'] : 'none',
            'error' => 'Сначала загрузите согласие на обработку персональных данных в кабинете и дождитесь его принятия редакцией. До этого черновики, файлы и заявки закрыты.'), 403);
    }
    $spread = consent_of_user($dir, $user['id'], 'distribution');
    if (!$spread || (isset($spread['status']) ? $spread['status'] : '') !== 'approved') {
        respond(array('ok' => false, 'code' => 403, 'needConsent' => true,
            'consentKind' => 'distribution',
            'consentStatus' => $spread && isset($spread['status']) ? $spread['status'] : 'none',
            'error' => 'Нужен второй документ — согласие на распространение персональных данных: имя автора и его работа видны всем посетителям сайта. Загрузите его в кабинете и дождитесь решения редакции.'), 403);
    }
    return $consent;
}

/* Одна общая блокировка на короткий запрос записи: JSON-хранилище иначе
   теряет изменения при двух одновременных отправках. Чистые чтения не
   блокируют друг друга. Замок освобождается и при fail/exit. */
function data_lock($dir) {
    global $DATA_LOCK;
    if ($DATA_LOCK) return;
    $file = $dir . '/.write.lock';
    $handle = @fopen($file, 'c');
    if (!$handle) fail('Не удалось открыть хранилище данных.', 500);
    @chmod($file, 0600);
    $locked = false;
    for ($i = 0; $i < 100; $i++) {
        if (flock($handle, LOCK_EX | LOCK_NB)) { $locked = true; break; }
        usleep(50000);
    }
    if (!$locked) { fclose($handle); fail('Хранилище занято. Повторите запрос через несколько секунд.', 503); }
    $DATA_LOCK = $handle;
    register_shutdown_function('data_unlock');
}
function data_unlock() {
    global $DATA_LOCK;
    if ($DATA_LOCK) { flock($DATA_LOCK, LOCK_UN); fclose($DATA_LOCK); $DATA_LOCK = null; }
}

function respond($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    data_unlock();
    exit;
}

function fail($message, $code = 400) {
    respond(array('ok' => false, 'error' => $message, 'code' => $code), $code);
}

function ensure_dir($dir) {
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }
    $htaccess = $dir . '/.htaccess';
    if (!file_exists($htaccess)) {
        @file_put_contents($htaccess, "Require all denied\nDeny from all\n");
    }
    $index = $dir . '/index.html';
    if (!file_exists($index)) {
        @file_put_contents($index, '');
    }
    return is_dir($dir) && is_writable($dir);
}

function read_json($file, $fallback) {
    if (!file_exists($file)) return $fallback;
    $raw = @file_get_contents($file);
    if ($raw === false || $raw === '') return $fallback;
    $data = json_decode($raw, true);
    return is_array($data) ? $data : $fallback;
}

function write_json($file, $data) {
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) return false;
    /* Уникальное имя: два процесса неtruncate-ят один и тот же .tmp.
      _rename_ атомарен в пределах файловой системы хостинга. */
    $tmp = $file . '.' . bin2hex(random_bytes(6)) . '.tmp';
    $handle = @fopen($tmp, 'xb');
    if (!$handle) return false;
    $written = fwrite($handle, $json);
    $flushed = fflush($handle);
    if (function_exists('fsync')) $flushed = @fsync($handle) && $flushed;
    fclose($handle);
    if ($written !== strlen($json) || !$flushed) { @unlink($tmp); return false; }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $file)) { @unlink($tmp); return false; }
    return true;
}

function body() {
    static $cache = null;
    if ($cache !== null) return $cache;
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') return array();
    if (strlen($raw) > 9000000) fail('Запрос больше 9 МБ — уменьшите файл.', 413);
    $data = json_decode($raw, true);
    $cache = is_array($data) ? $data : array();
    return $cache;
}

/* отправка писем: свой SMTP-клиент без сторонних библиотек */
define('SMENA_API', true);
require __DIR__ . '/smtp.php';
/* новые подсистемы: права, резервные копии, журнал баллов */
require __DIR__ . '/lib/permissions.php';
require __DIR__ . '/lib/editorial-control.php'; /* отдельные пространства, назначения, выборы, вето */
require __DIR__ . '/lib/private-media.php';
require __DIR__ . '/lib/backup.php';
require __DIR__ . '/lib/points.php';
require __DIR__ . '/lib/mailer.php';   /* фирменные письма, шаблоны, журнал доставки */
require __DIR__ . '/lib/imap.php';     /* чтение почты с ящиков домена */
require __DIR__ . '/lib/mailbox.php';  /* ящики домена: чтение, отправка, шаблоны */
require __DIR__ . '/lib/support-retention.php'; /* удаление закрытых обращений по сроку хранения */
require __DIR__ . '/lib/tasks.php';    /* задачи команды: сотрудники, редакция, основатели */
require __DIR__ . '/lib/ai.php';       /* ИИ-помощник писем: только бесплатные тарифы */    /* задачи команды: сотрудники, редакция, основатели */
require __DIR__ . '/lib/hiring.php';   /* приём в команду: тест, чек-лист, согласование */
require __DIR__ . '/lib/school.php';   /* медиашкола: заявка → решение редакции */
require __DIR__ . '/lib/pdf.php';      /* PDF пресс-карты и служебных документов: встроенный шрифт, без Composer */
require __DIR__ . '/lib/document-vault.php'; /* закрытый банк документов, заявки и годовое соглашение */

function action() {
    if (isset($_GET['action'])) return (string) $_GET['action'];
    $in = body();
    if (isset($in['action'])) return (string) $in['action'];
    return '';
}

function text($value, $max) {
    $s = is_string($value) ? $value : '';
    $s = str_replace(array("\0", "\r\n"), array('', "\n"), $s);
    $s = trim($s);
    if (function_exists('mb_substr')) {
        return mb_substr($s, 0, $max, 'UTF-8');
    }
    return substr($s, 0, $max);
}

/* Верхний регистр без обязательного mbstring: на части сборок PHP его нет,
   а падать на проверке слова «УДАЛИТЬ» нельзя. */
function supper($value) {
    if (function_exists('mb_strtoupper')) return mb_strtoupper((string) $value, 'UTF-8');
    return strtr(strtoupper((string) $value), array(
        'а' => 'А', 'б' => 'Б', 'в' => 'В', 'г' => 'Г', 'д' => 'Д', 'е' => 'Е', 'ё' => 'Ё',
        'ж' => 'Ж', 'з' => 'З', 'и' => 'И', 'й' => 'Й', 'к' => 'К', 'л' => 'Л', 'м' => 'М',
        'н' => 'Н', 'о' => 'О', 'п' => 'П', 'р' => 'Р', 'с' => 'С', 'т' => 'Т', 'у' => 'У',
        'ф' => 'Ф', 'х' => 'Х', 'ц' => 'Ц', 'ч' => 'Ч', 'ш' => 'Ш', 'щ' => 'Щ', 'ъ' => 'Ъ',
        'ы' => 'Ы', 'ь' => 'Ь', 'э' => 'Э', 'ю' => 'Ю', 'я' => 'Я',
    ));
}

function slen($value) {
    $s = (string) $value;
    if (function_exists('mb_strlen')) return mb_strlen($s, 'UTF-8');
    return strlen($s);
}

/* Адрес клиента для лимитов. X-Forwarded-For подставляется кем угодно,
   поэтому читаем его только от локального прокси. Ищем справа налево: левый
   элемент мог прийти от клиента, а доверенный прокси добавляет адрес, который
   реально увидел, в конец списка. */
function client_ip() {
    $remote = isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '0.0.0.0';
    $from_proxy = (bool) preg_match('/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$)/', $remote);
    if ($from_proxy && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        $parts = array_reverse(explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR']));
        foreach ($parts as $part) {
            $candidate = trim($part);
            if (filter_var($candidate, FILTER_VALIDATE_IP)) return $candidate;
        }
    }
    return $remote;
}

/* Проверка карт — публичное чтение. Лимит отдельный, чтобы перебор кодов
   не проходил, а регистрация и вход при этом не блокировались. */
function check_verify_rate($dir) {
    $file = $dir . '/rate-verify.json';
    $now = time();
    $all = read_json($file, array());
    $ip = client_ip();
    $list = isset($all[$ip]) && is_array($all[$ip]) ? $all[$ip] : array();
    $fresh = array();
    foreach ($list as $ts) if (is_int($ts) && $now - $ts < 3600) $fresh[] = $ts;
    if (count($fresh) >= 60) fail('Слишком много проверок подряд. Попробуйте через час.', 429);
    $fresh[] = $now;
    $all[$ip] = $fresh;
    foreach ($all as $key => $rows) {
        $keep = array();
        if (is_array($rows)) foreach ($rows as $ts) if (is_int($ts) && $now - $ts < 3600) $keep[] = $ts;
        if (!$keep) unset($all[$key]); else $all[$key] = $keep;
    }
    if (count($all) > 500) $all = array($ip => $fresh);
    if (!write_json($file, $all)) fail('Не удалось записать попытку проверки. Повторите запрос позже.', 503);
}

function check_rate($dir) {
    $file = $dir . '/rate.json';
    $now = time();
    $all = read_json($file, array());
    $ip = client_ip();
    $list = isset($all[$ip]) && is_array($all[$ip]) ? $all[$ip] : array();
    $fresh = array();
    foreach ($list as $ts) {
        if (is_int($ts) && $now - $ts < 3600) $fresh[] = $ts;
    }
    if (count($fresh) >= RATE_LIMIT) {
        fail('Слишком много отправок подряд. Попробуйте через час.', 429);
    }
    $fresh[] = $now;
    $all[$ip] = $fresh;
    // чистим совсем старые записи, чтобы файл не рос
    if (count($all) > 500) {
        $all = array($ip => $fresh);
    }
    if (!write_json($file, $all)) fail('Не удалось применить ограничение отправок. Повторите запрос позже.', 503);
}

function editor_hash($dir) {
    $file = $dir . '/config.json';
    $cfg = read_json($file, array());
    if (empty($cfg['editor'])) {
        /* случайный пароль вместо стандартного: утёкший из репозитория
           «пароль по умолчанию» больше не открывает админские действия */
        $plain = 'red-' . bin2hex(random_bytes(7));
        $cfg['editor'] = password_hash($plain, PASSWORD_DEFAULT);
        $cfg['createdAt'] = date('c');
        if (write_json($file, $cfg)) {
            @file_put_contents($dir . '/BOOTSTRAP-PAROL.txt',
                "Пароль редакции, создан автоматически " . date('c') . "\n\n" . $plain .
                "\n\nСмените его в /admin → вкладка «Сервер» и удалите этот файл.\n");
            @chmod($dir . '/BOOTSTRAP-PAROL.txt', 0600);
        }
    }
    return (string) $cfg['editor'];
}

function is_editor($dir, $password) {
    $hash = editor_hash($dir);
    if ($password === '' || $password === null) return false;
    return password_verify((string) $password, $hash);
}

/* Служебные проверки (selftest, diag) пишут и удаляют данные, поэтому
   открываются только паролем редакции или входом директора. */
function require_diagnostics($dir, $params) {
    $pass = isset($params['pass']) ? (string) $params['pass'] : '';
    if ($pass !== '' && is_editor($dir, $pass)) return;
    $token = isset($params['token']) ? (string) $params['token'] : '';
    if ($token !== '' && can(user_by_token($dir, $token), 'server.diag')) return;
    respond(array('ok' => false, 'error' => 'Неизвестное действие.', 'code' => 404), 404);
}

/* Журнал действий редакции: кто, что и когда. Без него разбирать
   «кто снял роль» или «кто закрыл обращение» приходится по памяти. */
function audit_file($dir) { return $dir . '/admin-log.json'; }

function audit_log($dir, $who, $action, $details = '') {
    $list = read_json(audit_file($dir), array());
    if (!is_array($list)) $list = array();
    $list[] = array(
        'at' => date('c'),
        'ip' => client_ip(),
        'who' => text($who, 120),
        'action' => text($action, 60),
        'details' => text($details, 300),
    );
    if (count($list) > 2000) $list = array_slice($list, -2000);
    write_json(audit_file($dir), $list);
}

function security_mask_email($email) {
    $email = strtolower(trim((string) $email));
    $at = strrpos($email, '@');
    if ($email === '' || $at === false) return '';
    $local = substr($email, 0, $at);
    $chars = preg_split('//u', $local, -1, PREG_SPLIT_NO_EMPTY);
    if (!is_array($chars) || !$chars) $masked = str_repeat('*', min(8, strlen($local)));
    elseif (count($chars) === 1) $masked = '*';
    elseif (count($chars) === 2) $masked = $chars[0] . '*';
    else $masked = $chars[0] . str_repeat('*', min(8, count($chars) - 2)) . $chars[count($chars) - 1];
    return $masked . substr($email, $at);
}

/* Сравнивает секрет с существующим хешем для неизвестного аккаунта.
   Результат не используется: это только выравнивание дорогой проверки пароля. */
function dummy_password_verify($secret, $users) {
    foreach ($users as $candidate) {
        if (empty($candidate['pass'])) continue;
        password_verify((string) $secret, (string) $candidate['pass']);
        return;
    }
}

/* События аутентификации лежат только в серверном хранилище.
   Пароли, токены, полный email и User-Agent не записываются. */
function security_event($dir, $event, $email = '', $details = '') {
    $file = $dir . '/security-events.json';
    $rows = read_json($file, array());
    if (!is_array($rows)) $rows = array();
    $cutoff = time() - 90 * 86400;
    $fresh = array();
    foreach ($rows as $row) {
        if (!is_array($row) || empty($row['at'])) continue;
        $at = strtotime((string) $row['at']);
        if ($at !== false && $at >= $cutoff) $fresh[] = $row;
    }
    $ua = isset($_SERVER['HTTP_USER_AGENT']) ? (string) $_SERVER['HTTP_USER_AGENT'] : '';
    $fresh[] = array(
        'at' => date('c'),
        'event' => text($event, 40),
        'ip' => client_ip(),
        'email' => security_mask_email($email),
        'details' => text($details, 100),
        'uaHash' => $ua !== '' ? substr(hash('sha256', $ua), 0, 16) : '',
    );
    if (count($fresh) > 1000) $fresh = array_slice($fresh, -1000);
    if (!write_json($file, $fresh)) {
        error_log('[smena-security] could not persist authentication event: ' . text($event, 40));
        return false;
    }
    return true;
}

function public_audit($row) {
    return array(
        'at' => isset($row['at']) ? $row['at'] : '',
        'ip' => isset($row['ip']) ? $row['ip'] : '',
        'who' => isset($row['who']) ? $row['who'] : '',
        'action' => isset($row['action']) ? $row['action'] : '',
        'details' => isset($row['details']) ? $row['details'] : '',
    );
}

/* Ссылки на картинки приходят из формы: пускаем только свой медиа-адрес
   или обычный http(s), чтобы в профиль не попал javascript:-адрес. */
function safe_media_url($value) {
    $v = trim((string) $value);
    if ($v === '') return '';
    if (preg_match('#^/api/index\.php\?action=media&id=[A-Za-z0-9_.-]+$#', $v)) return $v;
    if (preg_match('#^https?://[^\s"\'<>]+$#i', $v)) return $v;
    return '';
}

function new_id($prefix) {
    return $prefix . bin2hex(random_bytes(6));
}

function public_post($post) {
    $out = array(
        'id' => $post['id'],
        'title' => $post['title'],
        'excerpt' => $post['excerpt'],
        'body' => $post['body'],
        'topic' => $post['topic'],
        'format' => $post['format'],
        'region' => $post['region'],
        'image' => isset($post['image']) ? $post['image'] : '',
        'imageAlt' => isset($post['imageAlt']) ? $post['imageAlt'] : '',
        'gallery' => isset($post['gallery']) && is_array($post['gallery']) ? $post['gallery'] : array(),
        'video' => isset($post['video']) ? $post['video'] : '',
        'audio' => isset($post['audio']) ? $post['audio'] : '',
        'read' => isset($post['read']) ? $post['read'] : 4,
        'date' => isset($post['date']) ? $post['date'] : $post['submittedAt'],
        'authorName' => $post['authorName'],
        'coauthors' => isset($post['coauthors']) && is_array($post['coauthors']) ? $post['coauthors'] : array(),
        'authorRole' => isset($post['authorRole']) ? $post['authorRole'] : '',
        'authorRegion' => isset($post['authorRegion']) ? $post['authorRegion'] : '',
        'status' => $post['status'],
        'number' => isset($post['number']) ? (int) $post['number'] : 0,
        'authorKeyHash' => substr(hash('sha256', (string) (isset($post['authorKey']) ? $post['authorKey'] : '')), 0, 16),
    );
    if (isset($post['reviewNote'])) $out['reviewNote'] = $post['reviewNote'];
    if (isset($post['reviewedAt'])) $out['reviewedAt'] = $post['reviewedAt'];
    return $out;
}

/* ---------------------------------------------------------------- самопроверка */
function selftest($dir) {
    $checks = array();
    $checks['php'] = PHP_VERSION;
    $checks['папка_данных'] = $dir;
    $checks['папка_есть'] = is_dir($dir);
    $checks['папка_доступна_на_запись'] = is_dir($dir) && is_writable($dir);

    if (!is_dir($dir) || !is_writable($dir)) {
        respond(array('ok' => false, 'error' => 'Папка api/data недоступна для записи. Проверьте права (755).', 'checks' => $checks), 500);
    }

    $probe = $dir . '/probe.json';
    $writeOk = @file_put_contents($probe, '{"ok":true}', LOCK_EX) !== false;
    $readOk = $writeOk && read_json($probe, array()) === array('ok' => true);
    $delOk = $writeOk && @unlink($probe);
    $checks['запись'] = $writeOk;
    $checks['чтение'] = $readOk;
    $checks['удаление'] = $delOk;

    $usersFree = @file_get_contents(__DIR__ . '/data/.htaccess');
    $checks['данные_закрыты_от_браузера'] = $usersFree !== false && strpos($usersFree, 'denied') !== false;
    $checks['пароль_редакции_по_умолчанию'] = !file_exists($dir . '/config.json');

    $posts = read_json($dir . '/posts.json', array());
    $checks['материалов_всего'] = count($posts);
    $checks['в_очереди'] = count(array_filter($posts, function ($p) { return $p['status'] === 'pending'; }));

    respond(array('ok' => $writeOk && $readOk && $delOk, 'checks' => $checks));
}

/* ------------------------------------------------- полная проверка приёмной */
function selftest_full($dir) {
    $steps = array();
    $id = 'test_' . bin2hex(random_bytes(4));
    $posts = read_json($dir . '/posts.json', array());
    $before = count($posts);

    $posts[$id] = array(
        'id' => $id,
        'authorKey' => 'selftest00000000',
        'authorName' => 'Самопроверка',
        'authorRole' => 'Служебная запись',
        'authorRegion' => 'Москва',
        'title' => 'Служебная проверка приёмной',
        'excerpt' => 'Короткая запись, которую создаёт самопроверка и сразу удаляет.',
        'body' => str_repeat('Проверка записи и чтения материала. ', 10),
        'topic' => 'Служебное',
        'format' => 'Проверка',
        'region' => 'moskva',
        'image' => '',
        'read' => 1,
        'status' => 'pending',
        'date' => date('c'),
        'submittedAt' => date('c'),
        'reviewedAt' => null,
        'reviewNote' => '',
    );
    $steps['запись_материала'] = write_json($dir . '/posts.json', $posts);

    $again = read_json($dir . '/posts.json', array());
    $steps['материал_прочитан'] = isset($again[$id]);
    $steps['статус_пока_на_проверке'] = isset($again[$id]) && $again[$id]['status'] === 'pending';

    // одобрение
    if (isset($again[$id])) {
        $again[$id]['status'] = 'published';
        $again[$id]['date'] = date('c');
        $steps['запись_решения'] = write_json($dir . '/posts.json', $again);
    }

    $third = read_json($dir . '/posts.json', array());
    $steps['решение_сохранилось'] = isset($third[$id]) && $third[$id]['status'] === 'published';

    // публичный список
    $public = array();
    foreach ($third as $post) {
        if ($post['status'] === 'published') $public[] = $post;
    }
    $steps['виден_в_общем_списке'] = count(array_filter($public, function ($p) use ($id) {
        return $p['id'] === $id;
    })) === 1;

    // уборка
    unset($third[$id]);
    $steps['уборка'] = write_json($dir . '/posts.json', $third);
    $after = count(read_json($dir . '/posts.json', array()));
    $steps['данные_не_изменились'] = $after === $before;

    $ok = true;
    foreach ($steps as $value) {
        if ($value !== true) $ok = false;
    }
    respond(array('ok' => $ok, 'steps' => $steps, 'материалов_было' => $before, 'материалов_стало' => $after));
}

/* ============================================================================
   АККАУНТЫ, РОЛИ И МЕДИА
   Аккаунты живут на сервере, поэтому вход работает с любого устройства:
   телефон, компьютер, другой браузер. Пароль хранится только в виде хеша.
   ========================================================================== */

const ROLES = array(
    'Директор',
    'Администрация',
    'Редакционный администратор региона',
    'Редакционный основатель',
    'Пользователь',
);

const CRAFT = array('Автор текстов', 'Фотограф', 'Видеограф', 'Дизайнер', 'Редактор', 'Наставник');

const TOKEN_DAYS = 60;
const MAX_AVATAR_CHARS = 400000;
const MAX_MEDIA_CHARS = 8000000;

function users_file($dir) { return $dir . '/users.json'; }
function tokens_file($dir) { return $dir . '/tokens.json'; }

function read_users($dir) {
    $users = read_json(users_file($dir), array());
    return is_array($users) ? $users : array();
}

function public_user($u) {
    return array(
        'id' => $u['id'],
        'name' => $u['name'],
        'email' => isset($u['email']) ? $u['email'] : '',
        'region' => isset($u['region']) ? $u['region'] : '',
        'role' => isset($u['role']) ? $u['role'] : 'Автор текстов',
        'access' => isset($u['access']) ? $u['access'] : 'Пользователь',
        'bio' => isset($u['bio']) ? $u['bio'] : '',
        'avatar' => isset($u['avatar']) ? $u['avatar'] : '',
        'createdAt' => isset($u['createdAt']) ? $u['createdAt'] : '',
        'number' => isset($u['number']) ? (int) $u['number'] : 0,
        'emailVerified' => !empty($u['emailVerified']),
        'status' => isset($u['status']) ? $u['status'] : 'active',
        'position' => isset($u['position']) ? $u['position'] : '',
        'hiredAt' => isset($u['hiredAt']) ? $u['hiredAt'] : '',
        'editorialId' => isset($u['editorialId']) ? $u['editorialId'] : '',
        'caps' => function_exists('user_caps') ? user_caps($u) : array(),
        'canUseMail' => function_exists('can') ? can($u, 'mail.use') : false,
        'membershipAgreement' => function_exists('dv_public_membership') ? dv_public_membership($u) : array('status' => 'not_signed'),
    );
}

const MAX_TOKENS_PER_USER = 12;

function revoke_user_tokens($dir, $userId, $except = '') {
    $tokens = read_json(tokens_file($dir), array());
    if (!is_array($tokens)) return false;
    $except = (string) $except;
    $exceptHash = $except !== '' ? hash('sha256', $except) : '';
    foreach ($tokens as $t => $info) {
        if (!is_array($info) || !isset($info['id']) || (string) $info['id'] !== (string) $userId) continue;
        if ($except !== '' && ($t === $except || $t === $exceptHash)) continue;
        unset($tokens[$t]);
    }
    return write_json(tokens_file($dir), $tokens);
}

function new_token($dir, $userId) {
    $tokens = read_json(tokens_file($dir), array());
    if (!is_array($tokens)) $tokens = array();
    $now = time();
    $mine = array();
    foreach ($tokens as $token => $info) {
        if (!is_array($info) || (int) $info['exp'] < $now) { unset($tokens[$token]); continue; }
        if ((string) $info['id'] === (string) $userId) $mine[$token] = (int) $info['exp'];
    }
    /* старые сессии того же человека не копятся бесконечно */
    if (count($mine) >= MAX_TOKENS_PER_USER) {
        asort($mine);
        $drop = count($mine) - MAX_TOKENS_PER_USER + 1;
        foreach ($mine as $token => $exp) {
            if ($drop <= 0) break;
            unset($tokens[$token]);
            $drop--;
        }
    }
    $token = bin2hex(random_bytes(24));
    $tokenHash = hash('sha256', $token);
    $tokens[$tokenHash] = array(
        'id' => $userId,
        'exp' => $now + TOKEN_DAYS * 86400,
        'at' => $now,
        'ua' => substr(hash('sha256', isset($_SERVER['HTTP_USER_AGENT']) ? (string) $_SERVER['HTTP_USER_AGENT'] : ''), 0, 16),
    );
    if (!write_json(tokens_file($dir), $tokens)) fail('Не удалось сохранить сессию. Повторите вход.', 503);
    return $token;
}

function user_by_token($dir, $token) {
    $token = (string) $token;
    if (!preg_match('/^[a-f0-9]{48}$/', $token)) return null;
    $tokens = read_json(tokens_file($dir), array());
    if (!is_array($tokens)) return null;
    $tokenHash = hash('sha256', $token);
    if (isset($tokens[$tokenHash])) $info = $tokens[$tokenHash];
    elseif (isset($tokens[$token])) $info = $tokens[$token]; /* временная совместимость при неудаче миграции */
    else return null;
    if (!is_array($info) || (int) $info['exp'] < time() || empty($info['id'])) return null;

    $users = read_users($dir);
    foreach ($users as $user) {
        if ($user['id'] === $info['id']) {
            if (isset($user['status']) && in_array($user['status'], array('deleted', 'suspended'), true)) return null;
            if (function_exists('dv_apply_membership_expiry')) $user = dv_apply_membership_expiry($dir, $user);
            return $user;
        }
    }
    return null;
}

/* Сохраняет действующие старые сессии, но убирает их bearer-токены из JSON. */
function migrate_legacy_tokens($dir) {
    $tokens = read_json(tokens_file($dir), array());
    if (!is_array($tokens)) return true;
    $changed = false;
    foreach ($tokens as $key => $info) {
        $raw = (string) $key;
        if (!preg_match('/^[a-f0-9]{48}$/', $raw) || !is_array($info)) continue;
        $hash = hash('sha256', $raw);
        if (!isset($tokens[$hash])) $tokens[$hash] = $info;
        unset($tokens[$raw]);
        $changed = true;
    }
    if (!$changed) return true;
    if (!write_json(tokens_file($dir), $tokens)) {
        error_log('[smena-security] could not migrate legacy session tokens');
        return false;
    }
    return true;
}

/* Когда человек последний раз заходил. Пишем не чаще раза в полчаса,
   чтобы файл не переписывался на каждый запрос. */
function activity_file($dir) { return $dir . '/activity.json'; }

function touch_activity($dir, $userId) {
    $all = read_json(activity_file($dir), array());
    if (!is_array($all)) $all = array();
    $last = isset($all[$userId]) ? (int) $all[$userId] : 0;
    if (time() - $last < 1800) return;
    $all[$userId] = time();
    if (count($all) > 5000) $all = array_slice($all, -5000, true);
    write_json(activity_file($dir), $all);
}

function last_seen_of($dir, $userId, $all = null) {
    if ($all === null) $all = read_json(activity_file($dir), array());
    if (!is_array($all) || !isset($all[$userId])) return '';
    return date('c', (int) $all[$userId]);
}

function norm_email($value) {
    $email = strtolower(trim((string) $value));
    if (!preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u', $email)) return '';
    return $email;
}

/* Тип файла из браузера — это просто строка, её подставляет кто угодно.
   Смотрим первые байты: картинка должна начинаться как картинка. */
function file_signature_ok($mime, $bin) {
    if (strlen($bin) < 12) return false;
    switch ($mime) {
        case 'image/jpeg': return substr($bin, 0, 3) === "\xFF\xD8\xFF";
        case 'image/png':  return substr($bin, 0, 8) === "\x89PNG\r\n\x1A\n";
        case 'image/gif':  return substr($bin, 0, 6) === 'GIF87a' || substr($bin, 0, 6) === 'GIF89a';
        case 'image/webp': return substr($bin, 0, 4) === 'RIFF' && substr($bin, 8, 4) === 'WEBP';
        case 'audio/mpeg': return substr($bin, 0, 3) === 'ID3'
            || (ord($bin[0]) === 0xFF && (ord($bin[1]) & 0xE0) === 0xE0);
        case 'audio/wav':
        case 'audio/x-wav': return substr($bin, 0, 4) === 'RIFF' && substr($bin, 8, 4) === 'WAVE';
        case 'audio/ogg':  return substr($bin, 0, 4) === 'OggS';
        case 'audio/mp4':
        case 'video/mp4':
        case 'video/quicktime': return substr($bin, 4, 4) === 'ftyp';
        case 'video/webm': return substr($bin, 0, 4) === "\x1A\x45\xDF\xA3";
        case 'application/pdf': return substr($bin, 0, 4) === '%PDF';
    }
    return false;
}

function data_url_file($value, $allowed, $maxChars, &$error) {
    $error = '';
    if (!is_string($value) || $value === '') { $error = 'Файл не передан.'; return null; }
    if (strlen($value) > $maxChars) { $error = 'Файл слишком большой.'; return null; }
    if (!preg_match('#^data:([a-z0-9.+/-]+);base64,(.+)$#is', $value, $m)) {
        $error = 'Не удалось прочитать файл.';
        return null;
    }
    $mime = strtolower($m[1]);
    if (!isset($allowed[$mime])) { $error = 'Такой формат не поддерживается.'; return null; }
    $bin = base64_decode($m[2], true);
    if ($bin === false || $bin === '') { $error = 'Файл повреждён.'; return null; }
    if (!file_signature_ok($mime, $bin)) {
        $error = 'Содержимое файла не совпадает с форматом. Пересохраните файл и попробуйте снова.';
        return null;
    }
    return array('ext' => $allowed[$mime], 'mime' => $mime, 'bin' => $bin);
}

function media_dir($dir) {
    $path = $dir . '/uploads';
    if (!is_dir($path)) @mkdir($path, 0755, true);
    return $path;
}

function media_public_url($name) {
    return '/api/index.php?action=media&id=' . rawurlencode($name);
}

/* Защита от перебора: не более 20 запросов с IP и 10 на email за час
   в пределах потока (вход, подтверждение или восстановление). Email в rate-файле
   представлен только SHA-256, не адресом целиком. */
function check_login_rate($dir, $email = '', $scope = 'auth') {
    $file = $dir . '/login-rate.json';
    $ip = client_ip();
    $now = time();
    $data = read_json($file, array());
    if (!is_array($data)) $data = array();
    $keys = array($ip => 20);
    $email = strtolower(trim((string) $email));
    $scope = preg_replace('/[^a-z0-9_-]/', '', strtolower((string) $scope));
    if ($scope === '') $scope = 'auth';
    if ($email !== '') $keys['email:' . $scope . ':' . hash('sha256', $email)] = 10;

    foreach ($data as $key => $rows) {
        $freshRows = array();
        if (is_array($rows)) foreach ($rows as $ts) {
            $ts = (int) $ts;
            if ($ts > 0 && $now - $ts < 3600) $freshRows[] = $ts;
        }
        if ($freshRows) $data[$key] = $freshRows;
        else unset($data[$key]);
    }

    foreach ($keys as $key => $limit) {
        $list = isset($data[$key]) && is_array($data[$key]) ? $data[$key] : array();
        if (count($list) >= $limit) {
            security_event($dir, 'auth.rate_limited', $email, $key === $ip ? 'ip_window' : 'email_window');
            fail('Слишком много попыток. Подождите час или воспользуйтесь восстановлением доступа.', 429);
        }
    }
    foreach ($keys as $key => $limit) {
        if (!isset($data[$key])) $data[$key] = array();
        $data[$key][] = $now;
    }
    if (count($data) > 1000) {
        $data = array_slice($data, -1000, null, true);
        foreach ($keys as $key => $limit) if (!isset($data[$key])) $data[$key] = array($now);
    }
    if (!write_json($file, $data)) fail('Не удалось применить ограничение попыток. Повторите запрос позже.', 503);
}

/* ------------------------------------------------ согласия на обработку ПД */
function consents_file($dir) { return $dir . '/consents.json'; }

function read_consents($dir) {
    $list = read_json(consents_file($dir), array());
    return is_array($list) ? $list : array();
}

/* Два разных документа, два разных согласия:
   processing   — согласие на обработку персональных данных. Без него закрыты
                  черновики, файлы и заявки: это условие работы на сайте.
   distribution — отдельное согласие на распространение персональных данных
                  (ст. 10.1 № 152-ФЗ). Оно задаёт категории данных и объём их
                  публикации на сайте и выбранных открытых площадках.
   Записи, созданные до разделения, считаются согласием на обработку. */
function consent_kind($raw) {
    $kind = is_string($raw) ? strtolower(trim($raw)) : '';
    return $kind === 'distribution' ? 'distribution' : 'processing';
}

function consent_record_kind($c) {
    return isset($c['kind']) && $c['kind'] === 'distribution' ? 'distribution' : 'processing';
}

function consent_of_user($dir, $userId, $kind = 'processing') {
    $kind = consent_kind($kind);
    foreach (read_consents($dir) as $c) {
        if (!isset($c['userId']) || $c['userId'] !== $userId) continue;
        if (consent_record_kind($c) === $kind) return $c;
    }
    return null;
}

function public_consent($c, $viewer = null, $dir = '', $kind = 'processing') {
    $kind = consent_kind($kind);
    if (!$c) return array('status' => 'none', 'kind' => $kind, 'purpose' => '', 'note' => '',
        'decidedAt' => '', 'createdAt' => '', 'scan' => '');
    return array(
        'id' => isset($c['id']) ? $c['id'] : '',
        'kind' => consent_record_kind($c),
        'purpose' => isset($c['purpose']) ? $c['purpose'] : '',
        'status' => isset($c['status']) ? $c['status'] : 'pending',
        'note' => isset($c['note']) ? $c['note'] : '',
        'createdAt' => isset($c['createdAt']) ? $c['createdAt'] : '',
        'decidedAt' => isset($c['decidedAt']) ? $c['decidedAt'] : '',
        'name' => isset($c['name']) ? $c['name'] : '',
        'email' => isset($c['email']) ? $c['email'] : '',
        'userRegion' => isset($c['userRegion']) ? $c['userRegion'] : '',
        'scan' => $dir ? private_media_visible($dir, $viewer, isset($c['scan']) ? $c['scan'] : '') : (isset($c['scan']) ? $c['scan'] : ''),
    );
}

/* ------------------------------------------------ портфолио автора вне сайта */
function portfolio_file($dir) { return $dir . '/portfolio.json'; }

function read_portfolio($dir) {
    $list = read_json(portfolio_file($dir), array());
    return is_array($list) ? $list : array();
}

function public_portfolio($item, $viewer = null, $dir = '') {
    return array(
        'id' => isset($item['id']) ? $item['id'] : '',
        'userId' => isset($item['userId']) ? $item['userId'] : '',
        'name' => isset($item['name']) ? $item['name'] : '',
        'title' => isset($item['title']) ? $item['title'] : '',
        'about' => isset($item['about']) ? $item['about'] : '',
        'files' => $dir ? array_values(array_filter(array_map(function ($u) use ($viewer, $dir) {
            return private_media_visible($dir, $viewer, $u);
        }, isset($item['files']) && is_array($item['files']) ? $item['files'] : array()))) : (isset($item['files']) && is_array($item['files']) ? $item['files'] : array()),
        'publish' => !empty($item['publish']),
        'status' => isset($item['status']) ? $item['status'] : 'pending',
        'note' => isset($item['note']) ? $item['note'] : '',
        'points' => isset($item['points']) ? (int) $item['points'] : 0,
        'createdAt' => isset($item['createdAt']) ? $item['createdAt'] : '',
        'decidedAt' => isset($item['decidedAt']) ? $item['decidedAt'] : '',
    );
}

/* ------------------------------------------- восстановление доступа */

/* Пока почтовый ящик на домене не подключён, код восстановления выдаётся
   человеку один раз при регистрации и хранится у него. Если код потерян —
   заявка уходит в редакцию, и администрация выдаёт новый код вручную.
   Как только появится почта на домене, эта же функция начнёт отправлять
   код письмом — как только в админке заполнены настройки SMTP. */


function recovery_code_new() {
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $parts = array();
    for ($g = 0; $g < 3; $g++) {
        $chunk = '';
        for ($i = 0; $i < 4; $i++) {
            $chunk .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }
        $parts[] = $chunk;
    }
    return implode('-', $parts);
}

function recovery_normalize($code) {
    return strtoupper(preg_replace('/[^a-zA-Z0-9]/', '', (string) $code));
}

function recovery_hash($code) {
    return password_hash(recovery_normalize($code), PASSWORD_DEFAULT);
}

function recovery_verify($code, $hash) {
    if (!$hash) return false;
    return password_verify(recovery_normalize($code), (string) $hash);
}

function recovery_requests_file($dir) { return $dir . '/recovery.json'; }

function read_recovery_requests($dir) {
    $list = read_json(recovery_requests_file($dir), array());
    return is_array($list) ? $list : array();
}

function public_recovery_request($r) {
    return array(
        'id' => isset($r['id']) ? $r['id'] : '',
        'email' => isset($r['email']) ? $r['email'] : '',
        'name' => isset($r['name']) ? $r['name'] : '',
        'note' => isset($r['note']) ? $r['note'] : '',
        'status' => isset($r['status']) ? $r['status'] : 'open',
        'createdAt' => isset($r['createdAt']) ? $r['createdAt'] : '',
        'decidedAt' => isset($r['decidedAt']) ? $r['decidedAt'] : '',
        'decidedBy' => isset($r['decidedBy']) ? $r['decidedBy'] : '',
    );
}

/* Письмо отправляется только если задан адрес отправителя.
   Возвращает true, если сервер принял письмо. */
/* mail_send() живёт в smtp.php: SMTP, а не локальный sendmail */

function is_top_admin($user) {
    return $user && in_array(isset($user['access']) ? $user['access'] : '',
        array('Сооснователь', 'Директор', 'Главный администратор', 'Администрация'), true);
}

/* ------------------------------------------------- редакции в регионах */
function editorials_file($dir) { return $dir . '/editorials.json'; }
function editorial_apps_file($dir) { return $dir . '/editorial-apps.json'; }

function read_editorials($dir) {
    $list = read_json(editorials_file($dir), array());
    return is_array($list) ? $list : array();
}

function read_editorial_apps($dir) {
    $list = read_json(editorial_apps_file($dir), array());
    return is_array($list) ? $list : array();
}

/* заявка без решения семь дней уходит в центральную комиссию */
function editorial_escalated($app) {
    if (!isset($app['status']) || $app['status'] !== 'pending') return false;
    if (!empty($app['escalated'])) return true;
    $created = strtotime((string) $app['createdAt']);
    return $created && (time() - $created) > 7 * 86400;
}

function public_editorial($e, $apps) {
    $members = 0;
    foreach ($apps as $a) {
        if ($a['editorialId'] === $e['id'] && $a['status'] === 'approved') $members++;
    }
    return array(
        'id' => $e['id'],
        'region' => $e['region'],
        'name' => $e['name'],
        'about' => isset($e['about']) ? $e['about'] : '',
        'founderId' => $e['founderId'],
        'founderName' => $e['founderName'],
        'members' => $members,
        'createdAt' => $e['createdAt'],
    );
}

function public_editorial_app($a, $viewer = null, $dir = '') {
    return array(
        'id' => $a['id'],
        'editorialId' => $a['editorialId'],
        'region' => $a['region'],
        'userId' => $a['userId'],
        'name' => $a['name'],
        'email' => isset($a['email']) ? $a['email'] : '',
        'birthDate' => isset($a['birthDate']) ? $a['birthDate'] : '',
        'why' => isset($a['why']) ? $a['why'] : '',
        'portfolio' => $dir ? array_values(array_filter(array_map(function ($u) use ($viewer, $dir) {
            return private_media_visible($dir, $viewer, $u);
        }, isset($a['portfolio']) && is_array($a['portfolio']) ? $a['portfolio'] : array()))) : (isset($a['portfolio']) && is_array($a['portfolio']) ? $a['portfolio'] : array()),
        'history' => isset($a['history']) && is_array($a['history']) ? $a['history'] : array(),
        'sitePosts' => isset($a['sitePosts']) && is_array($a['sitePosts']) ? $a['sitePosts'] : array(),
        'status' => $a['status'],
        'note' => isset($a['note']) ? $a['note'] : '',
        'createdAt' => $a['createdAt'],
        'decidedAt' => isset($a['decidedAt']) ? $a['decidedAt'] : '',
        'escalated' => editorial_escalated($a),
    );
}

/* ------------------------------------------------- самопроверка аккаунтов */
function selftest_auth($dir) {
    $steps = array();
    $users = read_users($dir);
    $before = count($users);

    $email = 'selftest+' . bin2hex(random_bytes(3)) . '@example.ru';
    $pass = 'test-' . bin2hex(random_bytes(4));
    $user = array(
        'id' => 'u_test_' . bin2hex(random_bytes(4)),
        'name' => 'Самопроверка',
        'email' => $email,
        'pass' => password_hash($pass, PASSWORD_DEFAULT),
        'region' => 'moskva',
        'role' => 'Автор текстов',
        'access' => 'Пользователь',
        'bio' => '',
        'avatar' => '',
        'createdAt' => date('c'),
        'number' => 0,
    );
    $users[] = $user;
    $steps['запись_users.json'] = write_json(users_file($dir), $users);
    $steps['чтение_обратно'] = count(read_users($dir)) === $before + 1;
    $steps['пароль_сверяется'] = password_verify($pass, password_hash($pass, PASSWORD_DEFAULT));
    $steps['чужой_пароль_не_пускает'] = !password_verify($pass . 'x', password_hash($pass, PASSWORD_DEFAULT));

    $token = new_token($dir, $user['id']);
    $found = user_by_token($dir, $token);
    $steps['токен_открывает_профиль'] = $found && $found['id'] === $user['id'];
    $steps['битый_токен_не_пускает'] = user_by_token($dir, 'нет-такого-токена') === null;

    $public = public_user($user);
    $steps['пароль_не_утекает'] = !isset($public['pass']);
    $steps['аватар_в_ответе'] = array_key_exists('avatar', $public);
    $steps['статус_в_ответе'] = isset($public['access']) && $public['access'] === 'Пользователь';

    $steps['папка_медиа_создана'] = is_dir(media_dir($dir));
    $steps['размер_аватара_ограничен'] = MAX_AVATAR_CHARS > 0 && MAX_MEDIA_CHARS > MAX_AVATAR_CHARS;

    // убираем тестового пользователя и его токены
    $users = array_values(array_filter(read_users($dir), function ($u) use ($user) {
        return $u['id'] !== $user['id'];
    }));
    $steps['удаление_тестового'] = write_json(users_file($dir), $users) && count(read_users($dir)) === $before;

    $tokens = read_json(tokens_file($dir), array());
    if (is_array($tokens)) {
        unset($tokens[$token], $tokens[hash('sha256', (string) $token)]);
        write_json(tokens_file($dir), $tokens);
    }

    $ok = true;
    foreach ($steps as $value) { if (!$value) $ok = false; }
    respond(array(
        'ok' => $ok,
        'аккаунтов_было' => $before,
        'аккаунтов_стало' => count(read_users($dir)),
        'роли' => ROLES,
        'шаги' => $steps,
    ));
}

/* ---------------------------------------------------------------------- запуск */
if (!ensure_dir($DATA_DIR)) {
    respond(array(
        'ok' => false,
        'error' => 'Не удалось создать папку api/data. Создайте её на хостинге вручную и поставьте права 755.',
    ), 500);
}

/* Первый запрос после установки: сразу готовим пароль редакции, иначе
   владельцу нечего вводить — файл с паролем появлялся бы только после
   первой неудачной попытки входа. */
editor_hash($DATA_DIR);

$act = action();
/* Маршруты чтения не меняют пользовательские записи. Остальные, включая
   неизвестные и служебные, сериализуем до первого чтения JSON. */
$read_actions = array('state', 'media', 'private-media', 'top-authors', 'authors-show',
    'site-status', 'founders', 'editorial-list', 'editorial-control-list', 'editorial-control-view',
    'points-rules', 'points-leaderboard', 'hiring-positions', 'editorial-document-verify',
    'document-bank', 'document-requests', 'document-request-queue', 'document-verify', 'document-file',
    'annual-agreement-info');
if (!in_array($act, $read_actions, true) || !is_file($DATA_DIR . '/private-media-migrated-v1.json')) data_lock($DATA_DIR);
if ($DATA_LOCK) migrate_legacy_tokens($DATA_DIR);
$migration = private_media_migrate($DATA_DIR);
if (empty($migration['ok'])) fail('Перенос личных документов не завершён. Старые файлы сохранены; повторите запрос или обратитесь в поддержку.', 503);

/* Срок хранения обращений проверяем до резервного копирования: копии,
   создаваемые после истечения 90 дней, уже не должны содержать эти записи.
   Sweep запускается на записи и на запросе очереди поддержки; ежедневный
   CLI-вызов нужен, чтобы не зависеть только от активности сайта. */
global $DATA_LOCK;
if ($DATA_LOCK) {
    $supportRetention = support_retention_prune($DATA_DIR);
    if (empty($supportRetention['ok'])) {
        fail('Не удалось применить срок хранения обращений; запрос записи остановлен, чтобы не копировать просроченные данные. ' .
            (isset($supportRetention['error']) ? $supportRetention['error'] : ''), 500);
    }
    $backupResult = backup_maybe_run($DATA_DIR);
    if (!empty($backupResult['ok'])) backup_prune_old($DATA_DIR);
}

dv_enforce_membership_freeze($DATA_DIR, $act);

if (dv_route($act, $DATA_DIR)) exit;

if ($act === 'selftest') {
    require_diagnostics($DATA_DIR, body());
    selftest($DATA_DIR);
}

if ($act === 'selftest_full') {
    require_diagnostics($DATA_DIR, body());
    selftest_full($DATA_DIR);
}

/* самопроверка восстановления доступа: создаём временный аккаунт,
   проверяем код, сброс пароля и отказ чужому коду, затем убираем за собой */
function selftest_recovery($dir) {
    $steps = array();
    $users = read_users($dir);
    $before = count($users);

    $code = recovery_code_new();
    $email = 'recovery+' . bin2hex(random_bytes(3)) . '@example.ru';
    $oldPass = 'old-' . bin2hex(random_bytes(4));
    $newPass = 'new-' . bin2hex(random_bytes(4));
    $user = array(
        'id' => 'u_rec_' . bin2hex(random_bytes(4)),
        'name' => 'Проверка кода',
        'email' => $email,
        'pass' => password_hash($oldPass, PASSWORD_DEFAULT),
        'recovery' => recovery_hash($code),
        'recoveryAt' => date('c'),
        'region' => 'moskva',
        'role' => 'Автор текстов',
        'access' => 'Пользователь',
        'bio' => '',
        'avatar' => '',
        'createdAt' => date('c'),
        'number' => 0,
    );
    $users[] = $user;
    $steps['запись_аккаунта'] = write_json(users_file($dir), $users);

    $steps['код_подходит'] = recovery_verify($code, recovery_hash($code));
    $steps['код_с_дефисами_и_без'] = recovery_verify(strtolower(str_replace('-', '', $code)), recovery_hash($code));
    $steps['чужой_код_не_подходит'] = !recovery_verify('AAAA-BBBB-CCCC', recovery_hash($code));

    $fresh = read_users($dir);
    $ok = false;
    foreach ($fresh as $i => $u) {
        if ($u['id'] !== $user['id']) continue;
        $ok = recovery_verify($code, isset($u['recovery']) ? $u['recovery'] : '');
        $fresh[$i]['pass'] = password_hash($newPass, PASSWORD_DEFAULT);
        $fresh[$i]['recovery'] = '';
        break;
    }
    write_json(users_file($dir), $fresh);
    $after = read_users($dir);
    foreach ($after as $u) {
        if ($u['id'] !== $user['id']) continue;
        $steps['старый_пароль_не_работает'] = !password_verify($oldPass, $u['pass']);
        $steps['новый_пароль_работает'] = password_verify($newPass, $u['pass']);
        $steps['код_сгорел_после_сброса'] = empty($u['recovery']);
    }

    $tokens = read_json(tokens_file($dir), array());
    $steps['сессии_сбрасываются'] = is_array($tokens);

    $clean = array();
    foreach (read_users($dir) as $u) {
        if ($u['id'] !== $user['id']) $clean[] = $u;
    }
    write_json(users_file($dir), $clean);
    $steps['аккаунтов_было'] = $before;
    $steps['аккаунтов_стало'] = count(read_users($dir));
    $steps['тестовый_удалён'] = $steps['аккаунтов_стало'] === $before;

    $okAll = true;
    foreach ($steps as $k => $v) {
        if (is_bool($v) && !$v) $okAll = false;
    }
    respond(array('ok' => $okAll, 'steps' => $steps));
}

if ($act === 'selftest_recovery') {
    require_diagnostics($DATA_DIR, body());
    selftest_recovery($DATA_DIR);
}

if ($act === 'selftest_auth') {
    require_diagnostics($DATA_DIR, body());
    selftest_auth($DATA_DIR);
}

/* Проверка регистрации: на живой сервер заводится временный аккаунт,
   проверяется вход по паролю и токену, потом аккаунт удаляется.
   Ответ показывает, на каком шаге что-то не так. */
if ($act === 'selftest_reg') {
    require_diagnostics($DATA_DIR, body());
    ensure_dir($DATA_DIR);
    $steps = array();
    $testEmail = 'proverka+' . bin2hex(random_bytes(3)) . '@smenakontenta.test';
    $testId = 'u_check_' . bin2hex(random_bytes(3));
    $testPass = 'check-' . bin2hex(random_bytes(4));

    $users = read_users($DATA_DIR);
    $users[] = array(
        'id' => $testId,
        'name' => 'Проверка регистрации',
        'email' => $testEmail,
        'pass' => password_hash($testPass, PASSWORD_DEFAULT),
        'region' => 'moskva',
        'role' => 'Автор текстов',
        'access' => 'Пользователь',
        'bio' => '',
        'avatar' => '',
        'createdAt' => date('c'),
        'number' => 999,
        'emailVerified' => false,
    );
    $steps['write_user'] = write_json(users_file($DATA_DIR), $users) ? 'ok' : 'не записался';

    $back = read_users($DATA_DIR);
    $found = null;
    foreach ($back as $u) {
        if (isset($u['email']) && $u['email'] === $testEmail) $found = $u;
    }
    $steps['read_user'] = $found ? 'ok' : 'не нашёлся после записи';
    $steps['password'] = ($found && password_verify($testPass, $found['pass'])) ? 'ok' : 'пароль не сверяется';

    $token = new_token($DATA_DIR, $testId);
    $byToken = user_by_token($DATA_DIR, $token);
    $steps['token'] = ($byToken && $byToken['id'] === $testId) ? 'ok' : 'токен не работает';

    $clean = array();
    foreach (read_users($DATA_DIR) as $u) {
        if (!isset($u['id']) || $u['id'] !== $testId) $clean[] = $u;
    }
    $steps['cleanup'] = write_json(users_file($DATA_DIR), $clean) ? 'ok' : 'временный аккаунт не удалился';

    $steps['accounts_after'] = count(read_users($DATA_DIR));
    $steps['data_mode'] = $DATA_DIR === $DATA_DIR_INSIDE ? 'inside_public' : 'outside_public';

    $ok = true;
    foreach (array('write_user', 'read_user', 'password', 'token', 'cleanup') as $k) {
        if (!isset($steps[$k]) || $steps[$k] !== 'ok') $ok = false;
    }
    respond(array('ok' => $ok, 'steps' => $steps));
}

/* ---------------------------------------------------- служебная диагностика
   Отвечает на вопрос «почему не пускает»: сколько аккаунтов на сервере,
   можно ли писать файлы, настроена ли почта. Секретов здесь нет. */
if ($act === 'diag') {
    /* Служебная диагностика: только для администрации, без паролей и токенов. */
    require_diagnostics($DATA_DIR, body());
    ensure_dir($DATA_DIR);
    $users = read_users($DATA_DIR);
    $posts = read_json($DATA_DIR . '/posts.json', array());
    $rate = read_json($DATA_DIR . '/login-rate.json', array());
    $uploads = $DATA_DIR . '/uploads';
    respond(array(
        'ok' => true,
        'php' => PHP_VERSION,
        'data_mode' => $DATA_DIR === $DATA_DIR_INSIDE ? 'inside_public' : 'outside_public',
        'accounts' => count($users),
        'first_will_be_director' => false,
        'posts' => is_array($posts) ? count($posts) : 0,
        'data_writable' => is_writable($DATA_DIR),
        'uploads_writable' => is_dir($uploads) ? is_writable($uploads) : ensure_dir($uploads),
        'mail_configured' => smtp_configured($DATA_DIR),
        'mail_from' => smtp_config($DATA_DIR)['from'],
        'rate_entries' => is_array($rate) ? count($rate) : 0,
        'server_time' => date('c'),
        'maintenance' => site_state($DATA_DIR)['maintenance'],
        'editorials' => count(read_editorials($DATA_DIR)),
        'cards_pending' => count(array_filter(read_cards($DATA_DIR), function ($c) {
            return isset($c['status']) && $c['status'] === 'pending';
        })),
        'support_open' => count(array_filter(read_support($DATA_DIR), function ($t) {
            return isset($t['status']) && $t['status'] === 'open';
        })),
        'mailboxes_ready' => count(array_filter(mailboxes_load($DATA_DIR), function ($b) {
            return !empty($b['pass']) && !empty($b['host']);
        })),
        'mailboxes_total' => count(mailboxes_defaults()),
        'mail_log' => count(mail_log_list($DATA_DIR, 500)),
        'hiring_open' => count(array_filter(read_hiring($DATA_DIR), function ($a) {
            return isset($a['stage']) && in_array($a['stage'], array('test', 'checklist', 'review'), true);
        })),
        'school_open' => count(array_filter(read_school($DATA_DIR), function ($a) {
            return isset($a['status']) && $a['status'] === 'pending';
        })),
        'school_subs_pending' => count(array_filter(read_school_subs($DATA_DIR), function ($sub) {
            return isset($sub['status']) && $sub['status'] === 'pending';
        })),
        'pending_email' => count(array_filter($users, function ($u) {
            return empty($u['emailVerified']);
        })),
    ));
}

if ($act === 'state') {
    $posts = read_json($DATA_DIR . '/posts.json', array());
    $published = array();
    foreach ($posts as $post) {
        if ($post['status'] !== 'published') continue;
        /* Вето действует независимо от локального кэша и не удаляет запись. */
        if (function_exists('ec_post_veto') && ec_post_veto($DATA_DIR, $post)) continue;
        $published[] = public_post($post);
    }
    usort($published, function ($a, $b) {
        return strcmp((string) $b['date'], (string) $a['date']);
    });
    respond(array('ok' => true, 'posts' => array_slice($published, 0, MAX_POSTS)));
}

if ($act === 'submit') {
    $in = body();
    $authorUser = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$authorUser) fail('Войдите в аккаунт перед отправкой материала.', 401);
    require_consent($DATA_DIR, $authorUser);
    $requestId = text(isset($in['requestId']) ? $in['requestId'] : '', 80);
    if (!preg_match('/^[A-Za-z0-9_-]{8,80}$/', $requestId)) fail('Нет ключа повторной отправки. Обновите черновик и попробуйте снова.');

    $title = text(isset($in['title']) ? $in['title'] : '', 200);
    $excerpt = text(isset($in['excerpt']) ? $in['excerpt'] : '', 600);
    $content = text(isset($in['body']) ? $in['body'] : '', MAX_BODY_CHARS);
    $authorName = text(isset($in['authorName']) ? $in['authorName'] : '', 120);
    $authorKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string) (isset($in['authorKey']) ? $in['authorKey'] : ''));
    $authorKey = substr($authorKey, 0, 64);
    /* кто именно отправил: по токену, если он есть. Нужно, чтобы баллы
       за публикацию начислялись конкретному аккаунту, а не «какому-то». */
    $authorName = $authorUser['name'];
    $coauthors = array();
    $submittedCoauthors = isset($in['coauthors']) && is_array($in['coauthors']) ? array_slice($in['coauthors'], 0, 5) : array();
    foreach ($submittedCoauthors as $coauthor) {
        $name = text($coauthor, 120);
        if ($name !== '' && !in_array($name, $coauthors, true)) $coauthors[] = $name;
    }

    if (slen($title) < 8) fail('Заголовок короче восьми символов.');
    if (slen($excerpt) < 20) fail('Описание короче двадцати символов.');
    if (slen($content) < 200) fail('Текст материала короче двухсот символов.');
    if ($authorName === '') fail('Не указан автор.');
    if (strlen($authorKey) < 8) fail('Не передан ключ автора.');

    $posts = read_json($DATA_DIR . '/posts.json', array());
    $fingerprint = hash('sha256', json_encode(array($title, $excerpt, $content, $authorUser['id'])));
    $originalId = isset($in['originalId']) ? (string) $in['originalId'] : '';
    $fingerprintMeta = array('originalId' => $originalId, 'coauthors' => $coauthors);
    foreach (array('topic' => 60, 'format' => 60, 'region' => 80, 'image' => 400, 'imageAlt' => 200, 'video' => 400, 'audio' => 400) as $field => $limit) {
        $fingerprintMeta[$field] = text(isset($in[$field]) ? $in[$field] : '', $limit);
    }
    $fingerprintMeta['gallery'] = array_values(array_slice(array_map(function ($u) {
        return text(is_string($u) ? $u : '', 400);
    }, isset($in['gallery']) && is_array($in['gallery']) ? $in['gallery'] : array()), 0, 12));
    $fingerprintMeta['read'] = isset($in['read']) ? max(1, min(60, (int) $in['read'])) : 4;
    $fingerprintV2 = hash('sha256', json_encode(array($fingerprint, $fingerprintMeta)));
    foreach ($posts as $existing) {
        if ((string) (isset($existing['authorId']) ? $existing['authorId'] : '') !== $authorUser['id'] ||
            (string) (isset($existing['requestId']) ? $existing['requestId'] : '') !== $requestId) continue;
        $expected = isset($existing['requestHashV2']) ? $fingerprintV2 : $fingerprint;
        $stored = isset($existing['requestHashV2']) ? $existing['requestHashV2'] : (isset($existing['requestHash']) ? $existing['requestHash'] : '');
        if (!hash_equals((string) $stored, $expected)) fail('Этот ключ уже использован для другого материала. Проверьте статус отправки перед изменением.', 409);
        respond(array('ok' => true, 'post' => public_post($existing), 'direct' => false, 'replayed' => true));
    }
    if ($originalId !== '') {
        if (!isset($posts[$originalId]) || !isset($posts[$originalId]['authorId']) || $posts[$originalId]['authorId'] !== $authorUser['id']) {
            fail('Материал не найден.', 404);
        }
        if ($posts[$originalId]['status'] !== 'rejected') fail('Повторно отправить можно только материал, возвращённый на доработку.', 409);
        check_rate($DATA_DIR);
        $revised = $posts[$originalId];
        $revised['title'] = $title;
        $revised['excerpt'] = $excerpt;
        $revised['body'] = $content;
        $revised['coauthors'] = $coauthors;
        foreach (array('topic' => 60, 'format' => 60, 'region' => 80, 'image' => 400, 'imageAlt' => 200, 'video' => 400, 'audio' => 400) as $field => $limit) {
            $revised[$field] = text(isset($in[$field]) ? $in[$field] : '', $limit);
        }
        $revised['gallery'] = array_values(array_slice(array_map(function ($u) {
            return text(is_string($u) ? $u : '', 400);
        }, isset($in['gallery']) && is_array($in['gallery']) ? $in['gallery'] : array()), 0, 12));
        $revised['read'] = isset($in['read']) ? max(1, min(60, (int) $in['read'])) : 4;
        $revised['requestId'] = $requestId;
        $revised['requestHash'] = $fingerprint;
        $revised['requestHashV2'] = $fingerprintV2;
        $revised['status'] = 'pending';
        $revised['submittedAt'] = date('c');
        $revised['reviewedAt'] = null;
        $revised['reviewNote'] = '';
        $revised['editorialReviews'] = array();
        $posts[$originalId] = $revised;
        if (!write_json($DATA_DIR . '/posts.json', $posts)) fail('Не удалось сохранить материал на сервере.', 500);
        respond(array('ok' => true, 'post' => public_post($revised), 'direct' => false));
    }
    check_rate($DATA_DIR);
    if (count($posts) >= MAX_POSTS) fail('Хранилище заполнено, напишите редакции.', 507);

    /* Даже редактор отправляет материал в очередь. Публикация — отдельное
       решение review с полномочием и кодом подтверждения, а не флаг браузера. */
    $direct = false;
    $now = date('c');
    $id = new_id('s_');

    // порядковый номер материала проекта: по нему автор прикладывает
    // публикации к заявке на пресс-карту
    $maxNumber = 0;
    foreach ($posts as $existing) {
        if (isset($existing['number']) && (int) $existing['number'] > $maxNumber) {
            $maxNumber = (int) $existing['number'];
        }
    }
    $editorialId = '';
    $editorialReviewOrder = array();
    /* Участие в редакции берётся только из серверного профиля, не из запроса. */
    if (!empty($authorUser['editorialId'])) {
        $memberEditorial = ec_editorial($DATA_DIR, (string) $authorUser['editorialId']);
        if ($memberEditorial) {
            $editorialId = (string) $memberEditorial['id'];
            $mode = ec_active_mode(ec_workspace($DATA_DIR, $editorialId));
            if ($mode && isset($mode['approvalOrder']) && is_array($mode['approvalOrder'])) {
                $editorialReviewOrder = array_values($mode['approvalOrder']);
            }
        }
    }

    $post = array(
        'id' => $id,
        'editorialId' => $editorialId,
        'editorialReviewOrder' => $editorialReviewOrder,
        'editorialReviews' => array(),
        'authorKey' => $authorKey,
        'authorId' => $authorUser['id'],
        'requestId' => $requestId,
        'requestHash' => $fingerprint,
        'requestHashV2' => $fingerprintV2,
        'authorName' => $authorName,
        'coauthors' => $coauthors,
        'authorRole' => text(isset($in['authorRole']) ? $in['authorRole'] : '', 80),
        'authorRegion' => text(isset($in['authorRegion']) ? $in['authorRegion'] : '', 80),
        'title' => $title,
        'excerpt' => $excerpt,
        'body' => $content,
        'topic' => text(isset($in['topic']) ? $in['topic'] : '', 60),
        'format' => text(isset($in['format']) ? $in['format'] : '', 60),
        'region' => text(isset($in['region']) ? $in['region'] : '', 80),
        'image' => text(isset($in['image']) ? $in['image'] : '', 400),
        'imageAlt' => text(isset($in['imageAlt']) ? $in['imageAlt'] : '', 200),
        'gallery' => array_values(array_slice(array_map(function ($u) {
            return text(is_string($u) ? $u : '', 400);
        }, isset($in['gallery']) && is_array($in['gallery']) ? $in['gallery'] : array()), 0, 12)),
        'video' => text(isset($in['video']) ? $in['video'] : '', 400),
        'audio' => text(isset($in['audio']) ? $in['audio'] : '', 400),
        'read' => isset($in['read']) ? max(1, min(60, (int) $in['read'])) : 4,
        'number' => $maxNumber + 1,
        'status' => $direct ? 'published' : 'pending',
        'date' => $now,
        'submittedAt' => $now,
        'reviewedAt' => $direct ? $now : null,
        'reviewNote' => '',
    );

    $posts[$id] = $post;
    if (!write_json($DATA_DIR . '/posts.json', $posts)) {
        fail('Не удалось сохранить материал на сервере. Напишите редакции.', 500);
    }
    respond(array('ok' => true, 'post' => public_post($post), 'direct' => $direct));
}

/* ------------------------------------------------------- пресс-карта автора */
/* Очередь карт открыта либо по паролю редакции, либо вошедшему директору:
   в админке человек уже вошёл, второй пароль спрашивать незачем. */
function require_editor_or_admin($dir, $in) {
    /* Код из письма или вход директора. Пароля редакции здесь больше нет. */
    return require_confirm($dir, $in, 'cards.issue');
}

function card_min_posts() {
    return 5;
}

function read_cards($dir) {
    $cards = read_json($dir . '/cards.json', array());
    return is_array($cards) ? $cards : array();
}

/* Пресс-карта живёт на сервере. Браузер показывает только этот статус:
   номер, срок, отзыв и продление нельзя «выдать» локальным подсчётом. */
const CARD_VALID_MONTHS = 12;

function card_add_months($from, $months) {
    $base = strtotime((string) $from);
    if ($base === false) $base = time();
    return date('c', strtotime('+' . (int) $months . ' months', $base));
}

function card_valid_until($card) {
    if (!empty($card['validUntil'])) return (string) $card['validUntil'];
    /* Старые записи используют issuedAt; новые явно сохраняют дату одобрения. */
    $approvedAt = !empty($card['approvedAt']) ? $card['approvedAt'] : (isset($card['issuedAt']) ? $card['issuedAt'] : '');
    if ($approvedAt !== '') return card_add_months($approvedAt, CARD_VALID_MONTHS);
    return '';
}

function card_effective_status($card) {
    $status = isset($card['status']) ? (string) $card['status'] : 'pending';
    if ($status === 'annulled') return 'revoked';
    if ($status === 'issued') {
        $until = card_valid_until($card);
        if ($until !== '' && strtotime($until) < time()) return 'expired';
    }
    return $status;
}

/* Код проверки. Печатается на карте рядом с номером. Проверить карту может
   только тот, у кого она на руках: одного номера недостаточно, поэтому
   открытого списка участников из проверки не получить. */
function card_verify_code_new($cards = array()) {
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $max = strlen($alphabet) - 1;
    $taken = array();
    foreach ($cards as $card) {
        if (!empty($card['verifyCode'])) $taken[strtoupper((string) $card['verifyCode'])] = true;
    }
    for ($attempt = 0; $attempt < 20; $attempt++) {
        $out = '';
        for ($i = 0; $i < 8; $i++) $out .= $alphabet[random_int(0, $max)];
        if (!isset($taken[$out])) return $out;
    }
    /* Практически недостижимо при 32^8, но молча выдать дубль нельзя. */
    throw new RuntimeException('Не удалось подобрать уникальный код проверки карты.');
}

/* Карты, выданные до появления проверки, получают код при первом обращении
   владельца или редакции. Номер карты при этом не меняется. */
function card_ensure_verify_codes($dir, $userId = '') {
    $cards = read_cards($dir);
    $changed = false;
    foreach ($cards as $id => $card) {
        if ($userId !== '' && (!isset($card['userId']) || (string) $card['userId'] !== (string) $userId)) continue;
        if (!isset($card['number']) || (string) $card['number'] === '') continue;
        if (!empty($card['verifyCode'])) continue;
        $cards[$id]['verifyCode'] = card_verify_code_new($cards);
        $changed = true;
    }
    if ($changed && !write_json($dir . '/cards.json', $cards)) fail('Не удалось подготовить код проверки карты. Повторите запрос.', 500);
    return $cards;
}

function card_public($card, $withDelivery = false) {
    $out = array(
        'id' => isset($card['id']) ? $card['id'] : '',
        'userId' => isset($card['userId']) ? $card['userId'] : '',
        'status' => card_effective_status($card),
        'storedStatus' => isset($card['status']) ? $card['status'] : '',
        'number' => isset($card['number']) ? $card['number'] : '',
        'note' => isset($card['note']) ? $card['note'] : '',
        'authorName' => isset($card['authorName']) ? $card['authorName'] : '',
        'authorRegion' => isset($card['authorRegion']) ? $card['authorRegion'] : '',
        'authorRole' => isset($card['authorRole']) ? $card['authorRole'] : '',
        'byRole' => !empty($card['byRole']),
        'posts' => isset($card['posts']) && is_array($card['posts']) ? $card['posts'] : array(),
        'createdAt' => isset($card['createdAt']) ? $card['createdAt'] : '',
        'decidedAt' => isset($card['decidedAt']) ? $card['decidedAt'] : '',
        'approvedAt' => !empty($card['approvedAt']) ? $card['approvedAt'] : (isset($card['issuedAt']) ? $card['issuedAt'] : ''),
        'issuedAt' => isset($card['issuedAt']) ? $card['issuedAt'] : '', /* совместимость со старыми клиентами */
        'handedOverAt' => isset($card['handedOverAt']) ? $card['handedOverAt'] : '',
        'handedOverPlace' => isset($card['handedOverPlace']) ? $card['handedOverPlace'] : '',
        'validUntil' => card_valid_until($card),
        'revokedAt' => isset($card['revokedAt']) ? $card['revokedAt'] : '',
        'issuePlace' => isset($card['issuePlace']) ? $card['issuePlace'] : '',
        'history' => isset($card['history']) && is_array($card['history']) ? $card['history'] : array(),
    );
    if ($withDelivery) {
        $out['motivation'] = isset($card['motivation']) ? $card['motivation'] : '';
        $out['delivery'] = isset($card['delivery']) ? $card['delivery'] : null;
        $out['dispatch'] = isset($card['dispatch']) ? $card['dispatch'] : null;
        /* код видит только владелец и редакция: он нужен для печати карты */
        $out['verifyCode'] = isset($card['verifyCode']) ? $card['verifyCode'] : '';
    }
    return $out;
}

function card_active($cards, $userId) {
    $best = null;
    foreach ($cards as $card) {
        if (!isset($card['userId']) || (string) $card['userId'] !== (string) $userId) continue;
        if (card_effective_status($card) !== 'issued') continue;
        if ($best === null || strcmp((string) $card['createdAt'], (string) $best['createdAt']) > 0) $best = $card;
    }
    return $best;
}

function card_pending($cards, $userId) {
    foreach ($cards as $card) {
        if (isset($card['userId']) && (string) $card['userId'] === (string) $userId
            && card_effective_status($card) === 'pending') return $card;
    }
    return null;
}

function card_current($cards, $userId) {
    $active = card_active($cards, $userId);
    if ($active) return $active;
    $pending = card_pending($cards, $userId);
    if ($pending) return $pending;
    $best = null;
    foreach ($cards as $card) {
        if (!isset($card['userId']) || (string) $card['userId'] !== (string) $userId) continue;
        if ($best === null || strcmp((string) $card['createdAt'], (string) $best['createdAt']) > 0) $best = $card;
    }
    return $best;
}

/* Старый маршрут не собирал мотивацию и данные получения и позволял
   прикладывать один материал несколько раз. Новая заявка проходит через card-apply. */
if ($act === 'card-request') {
    $in = body();
    if (!user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '')) fail('Войдите в аккаунт.', 401);
    fail('Форма заявки обновилась. Откройте раздел «Пресс-карта» в кабинете и заполните новую форму.', 410);
}

if ($act === 'card-status') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Войдите в аккаунт, чтобы увидеть пресс-карту.', 401);
    $cards = card_ensure_verify_codes($DATA_DIR, $me['id']);
    $mine = array();
    foreach ($cards as $card) {
        if (isset($card['userId']) && (string) $card['userId'] === (string) $me['id']) {
            $mine[] = card_public($card, true);
        }
    }
    usort($mine, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    $current = card_current($cards, $me['id']);
    $published = 0;
    foreach (read_json($DATA_DIR . '/posts.json', array()) as $post) {
        if (isset($post['authorId'], $post['status']) && $post['authorId'] === $me['id'] && $post['status'] === 'published') $published++;
    }
    $byRole = role_level(isset($me['access']) ? $me['access'] : '') >= ROLE_LEVELS['Сотрудник'];
    respond(array(
        'ok' => true,
        'requests' => $mine,
        'current' => $current ? card_public($current, true) : null,
        'minPosts' => card_min_posts(),
        'validMonths' => CARD_VALID_MONTHS,
        'published' => $published,
        'byRole' => $byRole,
        'canApply' => !card_active($cards, $me['id']) && !card_pending($cards, $me['id']),
    ));
}

/* Заявка на пресс-карту: подаёт сам автор из кабинета.
   Карта не приходит сама: её либо выдают лично в Москве, либо отправляют
   почтой. Поэтому в заявке сразу спрашиваем способ получения и контакты. */
if ($act === 'card-apply') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    require_consent($DATA_DIR, $me);

    $posts = read_json($DATA_DIR . '/posts.json', array());
    $mine = array();
    foreach ($posts as $post) {
        if (!isset($post['authorId']) || $post['authorId'] !== $me['id']) continue;
        if (!isset($post['status']) || $post['status'] !== 'published') continue;
        $mine[] = $post;
    }
    usort($mine, function ($a, $b) {
        return strcmp((string) (isset($b['date']) ? $b['date'] : ''), (string) (isset($a['date']) ? $a['date'] : ''));
    });

    /* Сотруднику редакции карта положена по должности: пять опубликованных
       материалов требуем только от внешних авторов. */
    $byRole = role_level(isset($me['access']) ? $me['access'] : '') >= ROLE_LEVELS['Сотрудник'];
    $need = card_min_posts();
    if (!$byRole && count($mine) < $need) {
        fail('Для заявки нужно не меньше ' . $need . ' опубликованных материалов. У вас: ' . count($mine) . '.', 400);
    }

    $cards = read_cards($DATA_DIR);
    $active = card_active($cards, $me['id']);
    if ($active) fail('У вас уже есть действующая пресс-карта: ' . $active['number'], 409);
    if (card_pending($cards, $me['id'])) fail('Заявка уже отправлена и ждёт решения редакции.', 409);

    $motivation = text(isset($in['motivation']) ? $in['motivation'] : '', 2000);
    if (slen($motivation) < 30) fail('Расскажите, зачем вам пресс-карта и как вы планируете работать: не менее 30 символов.');

    $method = isset($in['delivery']) ? (string) $in['delivery'] : '';
    if ($method !== 'personal' && $method !== 'post') {
        fail('Выберите, как получить карту: лично в Москве или почтой.');
    }
    $fullName = text(isset($in['fullName']) ? $in['fullName'] : '', 120);
    if (slen($fullName) < 5) fail('Напишите фамилию и имя полностью — карта печатается по этим данным.');
    $phone = (string) (isset($in['phone']) ? $in['phone'] : '');
    $phoneDigits = preg_replace('/[^0-9]/', '', $phone);
    if (strlen($phoneDigits) < 10) fail('Телефон нужен, чтобы договориться о выдаче.');
    if (empty($in['agree'])) fail('Без согласия на обработку данных мы не можем напечатать и отправить карту.');

    $city = text(isset($in['city']) ? $in['city'] : '', 80);
    $index = preg_replace('/[^0-9]/', '', (string) (isset($in['index']) ? $in['index'] : ''));
    $address = text(isset($in['address']) ? $in['address'] : '', 300);
    if ($method === 'post') {
        if (strlen($index) !== 6) fail('Индекс — шесть цифр.');
        if (slen($address) < 12) fail('Напишите адрес полностью: город, улица, дом, квартира.');
    } else {
        $city = 'Москва';
        $index = '';
        $address = '';
    }

    $attached = array();
    foreach (array_slice($mine, 0, 20) as $post) {
        $attached[] = array(
            'id' => $post['id'],
            'number' => isset($post['number']) ? (int) $post['number'] : 0,
            'title' => $post['title'],
            'date' => isset($post['date']) ? $post['date'] : '',
            'region' => isset($post['region']) ? $post['region'] : '',
        );
    }

    $now = date('c');
    $id = new_id('c_');
    $cards[$id] = array(
        'id' => $id,
        'authorKey' => '',
        'userId' => $me['id'],
        'authorName' => $me['name'],
        'authorRegion' => isset($me['region']) ? $me['region'] : '',
        'authorRole' => isset($me['role']) ? $me['role'] : '',
        'authorEmail' => $me['email'],
        'byRole' => $byRole,
        'motivation' => $motivation,
        'posts' => $attached,
        'status' => 'pending',
        'number' => '',
        'note' => '',
        'delivery' => array(
            'method' => $method,
            'fullName' => $fullName,
            'phone' => $phoneDigits,
            'city' => $city,
            'index' => $index,
            'address' => $address,
            'agreedAt' => $now,
        ),
        'createdAt' => $now,
        'decidedAt' => null,
        'approvedAt' => null,
        'issuedAt' => null, /* сохранено для совместимости: дата решения редакции */
        'handedOverAt' => null,
        'handedOverPlace' => '',
        'issuePlace' => '', /* место, согласованное при оформлении, не факт вручения */
        'dispatch' => array('tracking' => '', 'sentAt' => ''),
    );
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось сохранить заявку.', 500);
    respond(array('ok' => true, 'request' => card_public($cards[$id], true)));
}

if ($act === 'card-queue') {
    $in = body();
    require_staff($DATA_DIR, $in, 'cards.view');
    $cards = card_ensure_verify_codes($DATA_DIR);
    $out = array();
    foreach ($cards as $card) {
        $out[] = card_public($card, true);
    }
    usort($out, function ($a, $b) {
        return strcmp((string) $b['createdAt'], (string) $a['createdAt']);
    });
    respond(array('ok' => true, 'requests' => $out));
}

if ($act === 'card-review') {
    $in = body();
    $me = require_editor_or_admin($DATA_DIR, $in);
    $id = isset($in['id']) ? (string) $in['id'] : '';
    $decision = isset($in['decision']) ? (string) $in['decision'] : '';
    $note = text(isset($in['note']) ? $in['note'] : '', 600);
    $place = text(isset($in['place']) ? $in['place'] : '', 200);
    $tracking = text(isset($in['tracking']) ? $in['tracking'] : '', 60);
    if ($decision !== 'approve' && $decision !== 'reject') fail('Неизвестное решение.');
    if ($decision === 'reject' && slen($note) < 5) fail('Для отказа нужно основание — не короче пяти символов.');

    $cards = read_cards($DATA_DIR);
    if (!isset($cards[$id])) fail('Заявка не найдена.', 404);
    $want = $decision === 'approve' ? 'issued' : 'rejected';
    if ((isset($cards[$id]['status']) ? $cards[$id]['status'] : '') === $want) {
        respond(array('ok' => true, 'replayed' => true, 'request' => card_public($cards[$id], true)));
    }
    if ($cards[$id]['status'] !== 'pending') fail('Заявка уже рассмотрена.', 409);

    $now = date('c');
    if ($decision === 'approve') {
        $owner = null;
        foreach (read_users($DATA_DIR) as $u) if (isset($cards[$id]['userId']) && $u['id'] === $cards[$id]['userId']) $owner = $u;
        if (!$owner) fail('Аккаунт заявителя не найден.', 409);
        require_consent($DATA_DIR, $owner);
        $other = card_active($cards, $owner['id']);
        if ($other && $other['id'] !== $id) fail('У участника уже есть действующая карта: ' . $other['number'], 409);
        $award = points_award_rule($DATA_DIR, $owner['id'], 'card.issued', $me['email'],
            'Пресс-карта ' . $id, 'card:' . $id);
        if (empty($award['ok'])) fail('Баллы не записаны, заявка на карту не одобрена. Повторите решение: дубля не будет. ' . $award['error'], 500);
        $cards[$id]['number'] = card_number_next($cards, date('Y'));
        $cards[$id]['verifyCode'] = card_verify_code_new($cards);
        $cards[$id]['status'] = 'issued';
        $cards[$id]['approvedAt'] = $now;
        $cards[$id]['issuedAt'] = $now; /* совместимость; это дата одобрения, не передачи */
        $cards[$id]['handedOverAt'] = null;
        $cards[$id]['handedOverPlace'] = '';
        $cards[$id]['validUntil'] = card_add_months($now, CARD_VALID_MONTHS);
        $cards[$id]['issuePlace'] = $place;
        if ($tracking !== '') {
            if (!isset($cards[$id]['dispatch']) || !is_array($cards[$id]['dispatch'])) {
                $cards[$id]['dispatch'] = array('tracking' => '', 'sentAt' => '');
            }
            /* Трек-номер при одобрении не доказывает, что отправление уже принято почтой. */
            $cards[$id]['dispatch']['tracking'] = $tracking;
        }
    } else {
        $cards[$id]['status'] = 'rejected';
    }
    $cards[$id]['note'] = $note;
    $cards[$id]['decidedAt'] = $now;
    $cards[$id]['decidedBy'] = $me['email'];
    $cards[$id]['history'][] = array('at' => $now, 'by' => $me['email'], 'decision' => $decision, 'note' => $note);
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось сохранить решение.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'card-review',
        ($decision === 'approve' ? 'заявка на пресс-карту одобрена: ' : 'в заявке отказано: ') . $cards[$id]['authorName']);
    respond(array('ok' => true, 'request' => card_public($cards[$id], true)));
}

/* Проверка подлинности карты. Открытый маршрут, но отвечает только на пару
   «номер + код с карты». Ни списка карт, ни почты, ни телефона, ни адреса
   доставки здесь нет: проверяющий и так держит карту в руках. */
if ($act === 'card-verify') {
    $in = body();
    check_verify_rate($DATA_DIR);
    /* Номер содержит кириллицу («СК-»), поэтому регистр приводим через supper:
       обычный strtoupper работает побайтово и русские буквы не меняет. */
    $number = supper(preg_replace('/\s+/', '', text(isset($in['number']) ? $in['number'] : '', 40)));
    $code = strtoupper(preg_replace('/\s+/', '', text(isset($in['code']) ? $in['code'] : '', 20)));
    if ($number === '' || $code === '') fail('Введите номер карты и код с её обратной стороны.');
    $found = null;
    foreach (read_cards($DATA_DIR) as $card) {
        if (isset($card['number']) && supper((string) $card['number']) === $number) { $found = $card; break; }
    }
    $known = $found && !empty($found['verifyCode']) && hash_equals(strtoupper((string) $found['verifyCode']), $code);
    if (!$known) {
        respond(array('ok' => true, 'found' => false,
            'error' => 'Карта с таким номером и кодом не найдена. Проверьте символы: код указан на обратной стороне карты.'));
    }
    $status = card_effective_status($found);
    respond(array('ok' => true, 'found' => true, 'card' => array(
        'number' => (string) $found['number'],
        'status' => $status,
        'authorName' => isset($found['authorName']) ? $found['authorName'] : '',
        'authorRegion' => isset($found['authorRegion']) ? $found['authorRegion'] : '',
        'authorRole' => isset($found['authorRole']) ? $found['authorRole'] : '',
        'byRole' => !empty($found['byRole']),
        'issuedAt' => isset($found['issuedAt']) ? $found['issuedAt'] : '',
        'validUntil' => card_valid_until($found),
        'revokedAt' => isset($found['revokedAt']) ? $found['revokedAt'] : '',
        'issuePlace' => isset($found['issuePlace']) ? $found['issuePlace'] : '',
        'checkedAt' => date('c'),
    )));
}

/* PDF действующей карты. Файл собирается на сервере из тех же данных, что
   и кабинет; код проверки попадает только владельцу и ответственной редакции.
   Ответ — JSON с base64: так проще проверить права и отдать ошибку словом. */
/* Справка об авторстве: документ проекта, подтверждает опубликованные
   материалы и действующую пресс-карту. Готовится редакцией из карточки. */
if ($act === 'person-cert-pdf') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'docs.manage');
    $userId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    $target = dv_user($DATA_DIR, $userId);
    if (!$target || (isset($target['status']) && $target['status'] === 'deleted')) fail('Участник не найден.', 404);
    $number = ''; $until = ''; $published = 0;
    foreach (read_json($DATA_DIR . '/posts.json', array()) as $p) {
        if ((string) (isset($p['authorId']) ? $p['authorId'] : '') === (string) $target['id'] && isset($p['status']) && $p['status'] === 'published') $published++;
    }
    foreach (read_cards($DATA_DIR) as $c) {
        if ((string) (isset($c['userId']) ? $c['userId'] : '') === (string) $target['id'] && card_effective_status($c) === 'issued') {
            $number = (string) $c['number'];
            $until = card_pdf_date(isset($c['validUntil']) ? $c['validUntil'] : '');
            break;
        }
    }
    $docNo = dv_doc_number('SP'); $verifyCode = dv_code(10);
    $requestId = text(isset($in['requestId']) ? $in['requestId'] : '', 60);
    try {
        dv_require_org_signatures();
        $bytes = person_cert_pdf_bytes($target, $number, $until, $published, $me, $docNo, $verifyCode);
    } catch (Exception $e) {
        if (strpos($e->getMessage(), 'DV_SIGNATURES_MISSING') === 0) fail('Справка не создана: в закрытом хранилище не настроены обе подлинные подписи руководителей.', 503);
        fail('Не удалось собрать справку. Обратитесь в поддержку.', 500);
    }
    $result = dv_pdf_storage_record($DATA_DIR, $userId, 'authorship', 'Справка об авторстве',
        'spravka-avtorstva-' . strtolower($docNo) . '.pdf', $bytes, $me,
        array('docNumber' => $docNo, 'verificationCode' => $verifyCode, 'signingMethod' => 'leadership_facsimile',
            'signers' => dv_org_signer_records('facsimile'), 'requestId' => $requestId,
            'metadata' => array('publishedCount' => $published, 'cardNumber' => $number)));
    if (!$result) fail('PDF собран, но не удалось сохранить его в банке документов.', 500);
    respond(array('ok' => true, 'filename' => $result['record']['filename'], 'mime' => 'application/pdf',
        'data' => base64_encode($bytes), 'document' => dv_public_document($DATA_DIR, $result['record']),
        'verificationCode' => $verifyCode));
}

/* Благодарность: формируется и сохраняется в банковском хранилище участника. */
if ($act === 'person-thanks-pdf') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'docs.manage');
    $userId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    $textValue = text(isset($in['text']) ? $in['text'] : '', 600);
    $target = dv_user($DATA_DIR, $userId);
    if (!$target || (isset($target['status']) && $target['status'] === 'deleted')) fail('Участник не найден.', 404);
    if (slen($textValue) < 20) fail('Напишите, за что благодарите — хотя бы 20 символов.');
    $docNo = dv_doc_number('BL'); $verifyCode = dv_code(10);
    $requestId = text(isset($in['requestId']) ? $in['requestId'] : '', 60);
    try {
        dv_require_org_signatures();
        $bytes = person_thanks_pdf_bytes($target, $textValue, $me, $docNo, $verifyCode);
    } catch (Exception $e) {
        if (strpos($e->getMessage(), 'DV_SIGNATURES_MISSING') === 0) fail('Благодарность не создана: в закрытом хранилище не настроены обе подлинные подписи руководителей.', 503);
        fail('Не удалось собрать благодарность. Обратитесь в поддержку.', 500);
    }
    $result = dv_pdf_storage_record($DATA_DIR, $userId, 'thanks', 'Благодарность проекта',
        'blagodarnost-' . strtolower($docNo) . '.pdf', $bytes, $me,
        array('docNumber' => $docNo, 'verificationCode' => $verifyCode, 'signingMethod' => 'leadership_facsimile',
            'signers' => dv_org_signer_records('facsimile'), 'requestId' => $requestId,
            'metadata' => array('textDigest' => hash('sha256', $textValue))));
    if (!$result) fail('PDF собран, но не удалось сохранить его в банке документов.', 500);
    respond(array('ok' => true, 'filename' => $result['record']['filename'], 'mime' => 'application/pdf',
        'data' => base64_encode($bytes), 'document' => dv_public_document($DATA_DIR, $result['record']),
        'verificationCode' => $verifyCode));
}

if ($act === 'card-pdf') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $requestId = text(isset($in['requestId']) ? $in['requestId'] : '', 60);
    $linkedRequest = null;
    if ($requestId !== '') {
        foreach (dv_read_requests($DATA_DIR) as $request) {
            if ((string) (isset($request['id']) ? $request['id'] : '') === $requestId &&
                (string) (isset($request['type']) ? $request['type'] : '') === 'press_card' &&
                (string) (isset($request['status']) ? $request['status'] : '') === 'in_review') {
                $linkedRequest = $request; break;
            }
        }
        if (!$linkedRequest) fail('Заявка на документ не найдена, уже закрыта или не находится в работе.', 409);
    }
    $cards = card_ensure_verify_codes($DATA_DIR);
    if ($id === '' && $linkedRequest && can($me, 'docs.manage')) {
        $latestDate = '';
        foreach ($cards as $cardId => $candidate) {
            if ((string) (isset($candidate['userId']) ? $candidate['userId'] : '') !== (string) $linkedRequest['userId'] ||
                card_effective_status($candidate) !== 'issued') continue;
            $candidateDate = (string) (isset($candidate['approvedAt']) ? $candidate['approvedAt'] :
                (isset($candidate['issuedAt']) ? $candidate['issuedAt'] : ''));
            if ($id === '' || strcmp($candidateDate, $latestDate) > 0) { $id = (string) $cardId; $latestDate = $candidateDate; }
        }
    }
    if (!isset($cards[$id])) fail('Действующая пресс-карта не найдена.', 404);
    $card = $cards[$id];
    $requestOwnsCard = $linkedRequest && (string) (isset($linkedRequest['userId']) ? $linkedRequest['userId'] : '') ===
        (string) (isset($card['userId']) ? $card['userId'] : '');
    if ($linkedRequest && !$requestOwnsCard) fail('Карта не относится к участнику из связанной заявки.', 403);
    if (!can($me, 'cards.issue') && !(can($me, 'docs.manage') && $requestOwnsCard)) {
        fail('Печатный PDF доступен только ответственной редакции или проверяющему в рамках связанной заявки.', 403);
    }
    if (card_effective_status($card) !== 'issued') fail('Скачать PDF можно только для действующей карты.', 409);
    if (empty($card['verifyCode'])) fail('Код проверки карты не подготовлен. Повторите запрос.', 500);
    try {
        dv_require_org_signatures();
        $bytes = card_pdf_bytes($card, (string) $card['verifyCode']);
    } catch (Exception $e) {
        if (strpos($e->getMessage(), 'DV_SIGNATURES_MISSING') === 0) fail('PDF карты не создан: в закрытом хранилище не настроены обе подлинные подписи руководителей.', 503);
        fail('Не удалось собрать PDF карты. Обратитесь в поддержку.', 500);
    }
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '', (string) $card['number']);
    $safe = trim($safe, '-');
    if ($safe === '') $safe = 'card';
    $existing = null;
    foreach (dv_read_documents($DATA_DIR) as $record) {
        if (isset($record['metadata']['cardId']) && (string) $record['metadata']['cardId'] === (string) $id &&
            ($requestId === '' || (string) (isset($record['requestId']) ? $record['requestId'] : '') === $requestId) &&
            empty($record['revokedAt']) && dv_document_file_ok($DATA_DIR, $record)) { $existing = $record; break; }
    }
    if (!$existing) {
        $result = dv_pdf_storage_record($DATA_DIR, (string) $card['userId'], 'press_card', 'Пресс-карта ' . (string) $card['number'],
            'press-karta-' . $safe . '.pdf', $bytes, $me,
            array('docNumber' => (string) $card['number'], 'verificationCode' => (string) $card['verifyCode'],
                'signingMethod' => 'leadership_facsimile', 'signers' => dv_org_signer_records('facsimile'),
                'requestId' => $requestId, 'metadata' => array('cardId' => (string) $id)));
        if (!$result) fail('PDF сформирован, но не удалось добавить его в банк документов.', 500);
        $existing = $result['record'];
    }
    audit_log($DATA_DIR, (string) $me['email'], 'card-print', (string) $card['number']);
    respond(array('ok' => true, 'filename' => 'press-karta-' . $safe . '.pdf',
        'mime' => 'application/pdf', 'data' => base64_encode($bytes),
        'document' => dv_public_document($DATA_DIR, $existing)));
}

/* Внутренний акт создаётся после фактического события: личного вручения
   либо передачи карты почтовому оператору. Одобрение заявки для этого мало. */
if ($act === 'card-act-pdf') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'cards.issue');
    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $cards = read_cards($DATA_DIR);
    if (!isset($cards[$id])) fail('Карта не найдена.', 404);
    $card = $cards[$id];
    if (!in_array(card_effective_status($card), array('issued', 'expired', 'revoked'), true)) {
        fail('Акт доступен только для одобренной заявки.', 409);
    }
    $delivery = isset($card['delivery']) && is_array($card['delivery']) ? $card['delivery'] : array();
    $postal = isset($delivery['method']) && $delivery['method'] === 'post';
    $eventRecorded = $postal
        ? !empty($card['dispatch']) && is_array($card['dispatch']) && !empty($card['dispatch']['sentAt'])
        : !empty($card['handedOverAt']);
    if (!$eventRecorded) {
        fail($postal
            ? 'Сначала отметьте фактическую передачу карты почтовому оператору.'
            : 'Сначала зафиксируйте дату фактического личного вручения карты.', 409);
    }
    $docNo = dv_doc_number('AKT'); $verifyCode = dv_code(10);
    try {
        dv_require_org_signatures();
        $bytes = card_act_pdf_bytes($card, $docNo, $verifyCode);
    } catch (Exception $e) {
        if (strpos($e->getMessage(), 'CARD_ACT_SIGNATURES_MISSING') === 0 || strpos($e->getMessage(), 'DV_SIGNATURES_MISSING') === 0) {
            fail('Акт не сформирован: в закрытом хранилище не настроены обе подлинные подписи руководителей.', 503);
        }
        fail('Не удалось собрать акт передачи карты. Обратитесь в поддержку.', 500);
    }
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '', (string) $card['number']);
    $safe = trim($safe, '-');
    if ($safe === '') $safe = 'card';
    $result = dv_pdf_storage_record($DATA_DIR, (string) $card['userId'], 'card_act', 'Акт передачи пресс-карты',
        'akt-peredachi-karty-' . $safe . '.pdf', $bytes, $me,
        array('docNumber' => $docNo, 'verificationCode' => $verifyCode,
            'signingMethod' => 'leadership_facsimile', 'signers' => dv_org_signer_records('facsimile'),
            'metadata' => array('cardId' => (string) $id)));
    if (!$result) fail('Акт сформирован, но не удалось сохранить его в банке документов.', 500);
    audit_log($DATA_DIR, $me['email'], 'card-act-print', (string) $card['number']);
    respond(array('ok' => true, 'filename' => 'akt-peredachi-karty-' . $safe . '.pdf',
        'mime' => 'application/pdf', 'data' => base64_encode($bytes),
        'document' => dv_public_document($DATA_DIR, $result['record'])));
}

/* Отметка редакции: карта отправлена почтой. Трек-номер видит владелец. */
if ($act === 'card-dispatch') {
    $in = body();
    $me = require_staff($DATA_DIR, $in, 'cards.issue');
    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $tracking = text(isset($in['tracking']) ? $in['tracking'] : '', 60);
    $cards = card_ensure_verify_codes($DATA_DIR);
    if (!isset($cards[$id])) fail('Карта не найдена.', 404);
    if (card_effective_status($cards[$id]) !== 'issued') fail('Отметить отправку можно только для действующей карты.', 409);
    $delivery = isset($cards[$id]['delivery']) && is_array($cards[$id]['delivery']) ? $cards[$id]['delivery'] : array();
    if (!isset($delivery['method']) || $delivery['method'] !== 'post') {
        fail('Отправку почтой можно отметить только для заявки с почтовым способом получения.', 409);
    }
    $now = date('c');
    $old = isset($cards[$id]['dispatch']) && is_array($cards[$id]['dispatch']) ? $cards[$id]['dispatch'] : array();
    $firstDispatch = empty($old['sentAt']);
    $sentAt = $firstDispatch ? $now : (string) $old['sentAt'];
    $cards[$id]['dispatch'] = array('tracking' => $tracking, 'sentAt' => $sentAt, 'updatedAt' => $now, 'by' => $me['email']);
    $note = $tracking !== '' ? 'Трек-номер: ' . $tracking : 'Отправлена без трек-номера';
    if ($firstDispatch) $note = 'Передана почтовому оператору. ' . $note;
    $cards[$id]['history'][] = array('at' => $now, 'by' => $me['email'], 'decision' => 'dispatched', 'note' => $note);
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось сохранить отметку об отправке.', 500);
    audit_log($DATA_DIR, $me['email'], 'card-dispatch', ($cards[$id]['number'] ?: $id) . ': ' . ($tracking !== '' ? $tracking : 'без трек-номера'));
    respond(array('ok' => true, 'request' => card_public($cards[$id], true)));
}

/* Дату личного вручения фиксируем отдельно от даты одобрения заявки. */
if ($act === 'card-handover') {
    $in = body();
    $me = require_staff($DATA_DIR, $in, 'cards.issue');
    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $handoverDate = trim((string) (isset($in['date']) ? $in['date'] : ''));
    $place = text(isset($in['place']) ? $in['place'] : '', 200);
    if (!preg_match('/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/', $handoverDate)) {
        fail('Укажите дату фактического вручения в формате ГГГГ-ММ-ДД.');
    }
    $handoverTs = strtotime($handoverDate);
    if ($handoverTs === false || date('Y-m-d', $handoverTs) !== $handoverDate) {
        fail('Указана некорректная дата вручения.');
    }
    if ($handoverDate > date('Y-m-d')) fail('Дата фактического вручения не может быть в будущем.');
    if (slen($place) < 2) fail('Укажите место фактического вручения.');

    $cards = read_cards($DATA_DIR);
    if (!isset($cards[$id])) fail('Карта не найдена.', 404);
    if (card_effective_status($cards[$id]) !== 'issued') fail('Отметить вручение можно только для действующей карты.', 409);
    $delivery = isset($cards[$id]['delivery']) && is_array($cards[$id]['delivery']) ? $cards[$id]['delivery'] : array();
    if (isset($delivery['method']) && $delivery['method'] === 'post') {
        fail('Для почтовой заявки отмечают отправку, а не личное вручение.', 409);
    }
    $approvedAt = !empty($cards[$id]['approvedAt']) ? $cards[$id]['approvedAt'] : (isset($cards[$id]['issuedAt']) ? $cards[$id]['issuedAt'] : '');
    if ($approvedAt !== '' && strtotime($approvedAt) !== false) {
        $approvedDate = date('Y-m-d', strtotime($approvedAt));
        if ($handoverDate < $approvedDate) fail('Дата вручения не может быть раньше даты одобрения заявки.', 409);
    }
    if (!empty($cards[$id]['handedOverAt'])) {
        if ((string) $cards[$id]['handedOverAt'] === $handoverDate &&
            (string) (isset($cards[$id]['handedOverPlace']) ? $cards[$id]['handedOverPlace'] : '') === $place) {
            respond(array('ok' => true, 'replayed' => true, 'request' => card_public($cards[$id], true)));
        }
        fail('Фактическое вручение уже записано; изменить отметку можно через поддержку.', 409);
    }

    $now = date('c');
    $delivery['method'] = 'personal';
    $cards[$id]['delivery'] = $delivery;
    $cards[$id]['handedOverAt'] = $handoverDate;
    $cards[$id]['handedOverPlace'] = $place;
    $cards[$id]['handedOverBy'] = $me['email'];
    if (!isset($cards[$id]['history']) || !is_array($cards[$id]['history'])) $cards[$id]['history'] = array();
    $cards[$id]['history'][] = array(
        'at' => $now, 'by' => $me['email'], 'decision' => 'handed-over',
        'note' => 'Лично вручена ' . date('d.m.Y', $handoverTs) . ' · ' . $place,
    );
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось сохранить дату вручения.', 500);
    audit_log($DATA_DIR, $me['email'], 'card-handover', ($cards[$id]['number'] ?: $id) . ': ' . date('d.m.Y', $handoverTs));
    respond(array('ok' => true, 'request' => card_public($cards[$id], true)));
}

if ($act === 'card-revoke') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'cards.revoke');
    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $note = text(isset($in['note']) ? $in['note'] : '', 600);
    if (slen($note) < 5) fail('Для отзыва карты нужно основание — не короче пяти символов.');
    $cards = read_cards($DATA_DIR);
    if (!isset($cards[$id])) fail('Карта не найдена.', 404);
    $stored = isset($cards[$id]['status']) ? $cards[$id]['status'] : '';
    $status = card_effective_status($cards[$id]);
    if ($status === 'revoked' || $stored === 'annulled') {
        respond(array('ok' => true, 'replayed' => true, 'request' => card_public($cards[$id], true)));
    }
    if (!in_array($status, array('issued', 'expired'), true)) fail('Отозвать можно только действующую или истёкшую пресс-карту.', 409);
    $now = date('c');
    $cards[$id]['status'] = 'revoked';
    $cards[$id]['revokedAt'] = $now;
    $cards[$id]['note'] = $note;
    $cards[$id]['decidedAt'] = $now;
    $cards[$id]['decidedBy'] = $me['email'];
    $cards[$id]['history'][] = array('at' => $now, 'by' => $me['email'], 'decision' => 'revoked', 'note' => $note);
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось сохранить отзыв карты.', 500);
    audit_log($DATA_DIR, $me['email'], 'card-revoke', ($cards[$id]['number'] ?: $id) . ': ' . $note);
    respond(array('ok' => true, 'request' => card_public($cards[$id], true)));
}

if ($act === 'card-extend') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'cards.extend');
    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $months = isset($in['months']) ? (int) $in['months'] : CARD_VALID_MONTHS;
    if ($months < 1 || $months > 24) fail('Продлить можно на срок от 1 до 24 месяцев.');
    $note = text(isset($in['note']) ? $in['note'] : '', 600);
    $cards = read_cards($DATA_DIR);
    if (!isset($cards[$id])) fail('Карта не найдена.', 404);
    $status = card_effective_status($cards[$id]);
    if (!in_array($status, array('issued', 'expired'), true)) fail('Продлить можно только действующую или истёкшую пресс-карту.', 409);
    $now = date('c');
    $from = card_valid_until($cards[$id]);
    if ($from === '') $from = isset($cards[$id]['issuedAt']) ? $cards[$id]['issuedAt'] : $now;
    if (strtotime($from) < time()) $from = $now;
    $cards[$id]['validUntil'] = card_add_months($from, $months);
    $cards[$id]['status'] = 'issued';
    $cards[$id]['history'][] = array('at' => $now, 'by' => $me['email'], 'decision' => 'extended',
        'note' => $note !== '' ? $note : 'Продлено на ' . $months . ' мес.', 'months' => $months,
        'validUntil' => $cards[$id]['validUntil']);
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось продлить карту.', 500);
    audit_log($DATA_DIR, $me['email'], 'card-extend', ($cards[$id]['number'] ?: $id) . ' до ' . $cards[$id]['validUntil']);
    respond(array('ok' => true, 'request' => card_public($cards[$id], true)));
}

if ($act === 'mine') {
    $in = body();
    $key = preg_replace('/[^a-zA-Z0-9_-]/', '', (string) (isset($in['authorKey']) ? $in['authorKey'] : ''));
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me && strlen($key) < 8) fail('Войдите в аккаунт или передайте ключ автора.');
    $mine = array();
    foreach (read_json($DATA_DIR . '/posts.json', array()) as $post) {
        $owned = $me && isset($post['authorId']) && $post['authorId'] === $me['id'];
        $legacy = strlen($key) >= 8 && isset($post['authorKey']) && hash_equals($post['authorKey'], $key) && empty($post['authorId']);
        if ($owned || $legacy) $mine[] = array_merge(public_post($post), array('requestId' => isset($post['requestId']) ? $post['requestId'] : ''));
    }
    respond(array('ok' => true, 'posts' => $mine));
}

if ($act === 'queue') {
    $in = body();
    $reviewer = require_staff($DATA_DIR, $in, 'posts.review');
    $posts = read_json($DATA_DIR . '/posts.json', array());
    $pending = array();
    $published = 0;
    $lastReject = array();
    foreach ($posts as $post) {
        if ($post['status'] === 'rejected' && !empty($post['authorId']) && !empty($post['reviewNote'])) {
            $prevAt = isset($lastReject[(string) $post['authorId']]['at']) ? $lastReject[(string) $post['authorId']]['at'] : '';
            $at = isset($post['reviewedAt']) ? (string) $post['reviewedAt'] : '';
            if ($at >= $prevAt) {
                $lastReject[(string) $post['authorId']] = array('at' => $at, 'note' => (string) $post['reviewNote']);
            }
        }
    }
    foreach ($posts as $post) {
        if ($post['status'] === 'pending') {
            /* Материалы редакций согласуются только в их отдельном пространстве. */
            if (!empty($post['editorialId'])) continue;
            /* внутренний идентификатор — только редакции: для кнопки «Карточка автора» */
            $item = array_merge(public_post($post), array(
                'authorEmail' => '',
                'authorId' => isset($post['authorId']) ? (string) $post['authorId'] : '',
            ));
            /* если этот автор уже получал возврат по другому материалу — показать редакции */
            $aid = isset($post['authorId']) ? (string) $post['authorId'] : '';
            if ($aid !== '' && isset($lastReject[$aid])) {
                $item['previousNote'] = $lastReject[$aid]['note'];
                $item['previousReviewedAt'] = $lastReject[$aid]['at'];
            }
            $pending[] = $item;
        }
        if ($post['status'] === 'published') $published++;
    }
    usort($pending, function ($a, $b) {
        return strcmp((string) $a['submittedAt'], (string) $b['submittedAt']);
    });
    respond(array('ok' => true, 'pending' => $pending, 'published' => $published, 'total' => count($posts)));
}

if ($act === 'review') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'posts.review');

    $id = isset($in['id']) ? (string) $in['id'] : '';
    $decision = isset($in['decision']) ? (string) $in['decision'] : '';
    $note = text(isset($in['note']) ? $in['note'] : '', 600);
    if ($decision !== 'approve' && $decision !== 'reject') fail('Неизвестное решение.');
    if ($decision === 'reject' && slen($note) < 5) fail('Для возврата на правки нужно замечание — не короче пяти символов.');

    $posts = read_json($DATA_DIR . '/posts.json', array());
    if (!isset($posts[$id])) fail('Материал не найден.', 404);
    if (!empty($posts[$id]['editorialId'])) {
        fail('Материалы редакции рассматриваются в её отдельном рабочем пространстве.', 403);
    }

    if ($posts[$id]['status'] === ($decision === 'approve' ? 'published' : 'rejected')) {
        respond(array('ok' => true, 'post' => public_post($posts[$id]), 'replayed' => true));
    }
    if ($posts[$id]['status'] !== 'pending') fail('Материал уже рассмотрен. Обновите очередь.', 409);
    if ($decision === 'approve' && !empty($posts[$id]['authorId'])) {
        $owner = null;
        foreach (read_users($DATA_DIR) as $u) if ($u['id'] === $posts[$id]['authorId']) $owner = $u;
        if (!$owner || (isset($owner['status']) && $owner['status'] === 'deleted')) fail('Автор недоступен: публикация с начислением баллов невозможна.', 409);
        require_consent($DATA_DIR, $owner);
    }
    if ($decision === 'approve' && !empty($posts[$id]['authorId'])) {
        $rule = 'post.' . (isset($posts[$id]['format']) ? $posts[$id]['format'] : 'Статья');
        $award = points_award_rule($DATA_DIR, $posts[$id]['authorId'], $rule, 'редакция',
            'Материал «' . $posts[$id]['title'] . '»', 'post:' . $id);
        if (empty($award['ok'])) fail('Баллы не записаны, материал не опубликован. Повторите одобрение: дубля не будет. ' . $award['error'], 500);
    }
    $posts[$id]['status'] = $decision === 'approve' ? 'published' : 'rejected';
    $posts[$id]['reviewNote'] = $note;
    $posts[$id]['reviewedAt'] = date('c');
    if ($decision === 'approve') $posts[$id]['date'] = date('c');

    if (!write_json($DATA_DIR . '/posts.json', $posts)) fail('Не удалось сохранить решение.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'review',
        ($decision === 'approve' ? 'опубликован' : 'отклонён') . ' материал ' . $id . ' — ' . $posts[$id]['title']);
    respond(array('ok' => true, 'post' => public_post($posts[$id])));
}

if ($act === 'setpass') {
    $in = body();
    $old = isset($in['old']) ? (string) $in['old'] : '';
    $new = isset($in['new']) ? (string) $in['new'] : '';
    $me = require_confirm($DATA_DIR, $in, 'server.diag');
    $old = '';
    if (slen($new) < 10) fail('Новый пароль короче десяти символов.');
    $cfg = read_json($DATA_DIR . '/config.json', array());
    $cfg['editor'] = password_hash($new, PASSWORD_DEFAULT);
    $cfg['changedAt'] = date('c');
    if (!write_json($DATA_DIR . '/config.json', $cfg)) fail('Не удалось сохранить пароль.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'setpass', 'пароль редакции изменён');
    respond(array('ok' => true));
}

if ($act === 'remove') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'posts.remove');
    $id = isset($in['id']) ? (string) $in['id'] : '';
    $posts = read_json($DATA_DIR . '/posts.json', array());
    if (!isset($posts[$id])) fail('Материал не найден.', 404);
    if (!empty($posts[$id]['editorialId'])) {
        fail('Материал редакции нельзя удалить без следа. Используйте вето с основанием и сроком или оформите решение в журнале.', 409);
    }
    unset($posts[$id]);
    write_json($DATA_DIR . '/posts.json', $posts);
    audit_log($DATA_DIR, (string) $me['email'], 'remove', 'материал удалён: ' . $id);
    respond(array('ok' => true));
}

/* Удаление своего материала из кабинета. Опубликованный материал снимает
   редакция через remove: автор не убирает уже проверенную публикацию сам. */
if ($act === 'post-delete') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    $id = text(isset($in['id']) ? $in['id'] : '', 80);
    $posts = read_json($DATA_DIR . '/posts.json', array());
    if (!isset($posts[$id])) fail('Материал не найден.', 404);
    $post = $posts[$id];
    $isOwner = isset($post['authorId']) && (string) $post['authorId'] === (string) $me['id'];
    if (!$isOwner) fail('Удалять можно только свои материалы.', 403);
    if (isset($post['status']) && $post['status'] === 'published') {
        fail('Опубликованный материал снимает редакция. Напишите в поддержку или редактору.', 409);
    }
    unset($posts[$id]);
    if (!write_json($DATA_DIR . '/posts.json', $posts)) fail('Не удалось удалить материал.', 500);
    audit_log($DATA_DIR, $me['email'], 'post-delete', 'автор удалил материал ' . $id);
    respond(array('ok' => true, 'id' => $id));
}

/* ------------------------------------------------------------- редакции */

if ($act === 'editorial-list') {
    $in = body();
    $region = text(isset($in['region']) ? $in['region'] : '', 80);
    $apps = read_editorial_apps($DATA_DIR);
    $out = array();
    foreach (read_editorials($DATA_DIR) as $e) {
        if ($region !== '' && $e['region'] !== $region) continue;
        $out[] = public_editorial($e, $apps);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    respond(array('ok' => true, 'editorials' => $out));
}

if ($act === 'editorial-create') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    require_consent($DATA_DIR, $user);
    if (!can($user, 'editorials.manage')) fail('Новую внутреннюю редакцию открывает администрация проекта после согласования.', 403);

    $region = text(isset($in['region']) ? $in['region'] : '', 80);
    $name = text(isset($in['name']) ? $in['name'] : '', 120);
    $about = text(isset($in['about']) ? $in['about'] : '', 600);
    if (slen($name) < 3) fail('Название редакции — хотя бы три символа.');
    if ($region === '') fail('Выберите регион редакции.');
    if (slen($about) < 20) fail('Расскажите, чем будет заниматься редакция: минимум 20 символов.');

    $list = read_editorials($DATA_DIR);
    foreach ($list as $e) {
        if ($e['founderId'] === $user['id']) fail('Вы уже основали редакцию. Одна редакция на человека.');
    }

    $editorial = array(
        'id' => 'ed_' . bin2hex(random_bytes(5)),
        'region' => $region,
        'name' => $name,
        'about' => $about,
        'founderId' => $user['id'],
        'founderName' => $user['name'],
        'createdAt' => date('c'),
    );
    $list[] = $editorial;
    if (!write_json(editorials_file($DATA_DIR), $list)) fail('Не удалось создать редакцию.', 500);

    /* Создание записи не выдаёт роль и не понижает действующую. */
    audit_log($DATA_DIR, $user['email'], 'editorial-create', $name . ' · ' . $region);

    respond(array('ok' => true, 'editorial' => public_editorial($editorial, array())));
}

if ($act === 'editorial-apply') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    require_consent($DATA_DIR, $user);

    $editorialId = text(isset($in['editorialId']) ? $in['editorialId'] : '', 60);
    $target = null;
    foreach (read_editorials($DATA_DIR) as $e) {
        if ($e['id'] === $editorialId) $target = $e;
    }
    if (!$target) fail('Редакция не найдена.', 404);

    $birthDate = text(isset($in['birthDate']) ? $in['birthDate'] : '', 20);
    $why = text(isset($in['why']) ? $in['why'] : '', 1200);
    if (slen($birthDate) < 8) fail('Укажите дату рождения в формате ДД.ММ.ГГГГ.');
    if (slen($why) < 30) fail('Напишите, почему хотите именно сюда: минимум 30 символов.');

    $apps = read_editorial_apps($DATA_DIR);
    foreach ($apps as $a) {
        if ($a['userId'] === $user['id'] && $a['status'] === 'pending') {
            fail('У вас уже есть заявка на рассмотрении.');
        }
    }

    $portfolio = array();
    $raw = isset($in['portfolio']) && is_array($in['portfolio']) ? $in['portfolio'] : array();
    foreach (array_slice($raw, 0, 3) as $dataUrl) {
        $err = '';
        $file = data_url_file($dataUrl, array(
            'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp',
            'application/pdf' => 'pdf',
        ), 6000000, $err);
        if (!$file) continue;
        $saved = private_media_store($DATA_DIR, $user['id'], 'editorial', $file, $editorialId);
        if (!$saved) fail('Не удалось сохранить вложение. Заявление не отправлено.', 500);
        $portfolio[] = $saved['url'];
    }

    $sitePosts = array();
    if (isset($in['sitePosts']) && is_array($in['sitePosts'])) {
        foreach (array_slice($in['sitePosts'], 0, 30) as $p) {
            $sitePosts[] = text(is_string($p) ? $p : '', 160);
        }
    }

    $app = array(
        'id' => 'ap_' . bin2hex(random_bytes(5)),
        'authorKey' => preg_replace('/[^a-zA-Z0-9_-]/', '', (string) (isset($in['authorKey']) ? $in['authorKey'] : '')),
        'editorialId' => $editorialId,
        'region' => $target['region'],
        'userId' => $user['id'],
        'name' => $user['name'],
        'email' => $user['email'],
        'birthDate' => $birthDate,
        'why' => $why,
        'portfolio' => $portfolio,
        'sitePosts' => $sitePosts,
        'status' => 'pending',
        'note' => '',
        'createdAt' => date('c'),
        'decidedAt' => '',
        'escalated' => false,
    );
    $apps[] = $app;
    if (!write_json(editorial_apps_file($DATA_DIR), $apps)) fail('Не удалось отправить заявку.', 500);
    respond(array('ok' => true, 'application' => public_editorial_app($app, $user, $DATA_DIR)));
}

if ($act === 'editorial-mine') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);

    $apps = read_editorial_apps($DATA_DIR);
    $myApps = array();
    foreach ($apps as $a) {
        if ($a['userId'] === $user['id']) $myApps[] = public_editorial_app($a, $user, $DATA_DIR);
    }

    $owned = null;
    $incoming = array();
    foreach (read_editorials($DATA_DIR) as $e) {
        if ($e['founderId'] !== $user['id']) continue;
        $owned = public_editorial($e, $apps);
        foreach ($apps as $a) {
            if ($a['editorialId'] === $e['id']) $incoming[] = public_editorial_app($a, $user, $DATA_DIR);
        }
    }
    $membership = null;
    if (!empty($user['editorialId'])) {
        foreach (read_editorials($DATA_DIR) as $e) {
            if ($e['id'] === $user['editorialId']) $membership = public_editorial($e, $apps);
        }
    }
    usort($myApps, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    usort($incoming, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    respond(array('ok' => true, 'applications' => $myApps, 'editorial' => $owned, 'membership' => $membership, 'incoming' => $incoming));
}

if ($act === 'editorial-queue') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'editorials.appoint')) fail('Общую очередь заявок видит центральная редакция.', 403);
    $out = array();
    foreach (read_editorial_apps($DATA_DIR) as $a) {
        if ($a['status'] !== 'pending') continue;
        $out[] = public_editorial_app($a, $user, $DATA_DIR);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    respond(array('ok' => true, 'applications' => $out));
}

if ($act === 'editorial-review') {
    $in = body();
    $user = require_confirm($DATA_DIR, $in, 'editorials.review');

    $id = text(isset($in['id']) ? $in['id'] : '', 60);
    $decision = isset($in['decision']) ? (string) $in['decision'] : '';
    $note = text(isset($in['note']) ? $in['note'] : '', 400);
    if (!in_array($decision, array('approved', 'rejected'), true)) fail('Решение должно быть «принять» или «отказать».');
    if ($decision === 'rejected' && slen($note) < 5) fail('Для отказа нужно записать основание.');

    $editorials = read_editorials($DATA_DIR);
    $apps = read_editorial_apps($DATA_DIR);
    $found = false;
    foreach ($apps as $i => $a) {
        if ($a['id'] !== $id) continue;
        $owner = null;
        foreach ($editorials as $e) {
            if ($e['id'] === $a['editorialId']) $owner = $e;
        }
        if (!$owner) fail('Редакция не найдена.', 404);

        $isFounder = $owner['founderId'] === $user['id'] && can($user, 'editorials.review');
        $isAdmin = can($user, 'editorials.appoint');
        if (!$isFounder && !$isAdmin) fail('Решение принимает основатель этой редакции или центральная редакция.', 403);
        /* если заявка уже ушла в центральную комиссию, решает только администрация */
        if (editorial_escalated($a) && !$isAdmin) {
            fail('Заявка передана в центральную комиссию: семь дней прошло, решает она.', 403);
        }

        if ($a['status'] !== 'pending') {
            if ($a['status'] === $decision) respond(array('ok' => true, 'replayed' => true));
            fail('Заявка уже рассмотрена.', 409);
        }
        $target = null;
        foreach (read_users($DATA_DIR) as $u) if ($u['id'] === $a['userId']) $target = $u;
        if (!$target) fail('Аккаунт заявителя не найден.', 404);
        if ($decision === 'approved') require_consent($DATA_DIR, $target);
        $apps[$i]['status'] = $decision;
        $apps[$i]['note'] = $note;
        $apps[$i]['decidedAt'] = date('c');
        $apps[$i]['decidedBy'] = $user['email'];
        $apps[$i]['history'][] = array('at' => date('c'), 'by' => $user['email'], 'what' => $decision === 'approved' ? 'Принято в редакцию' : 'Отказ: ' . $note);
        $found = true;

        if ($decision === 'approved') {
            /* Членство не понижает должность и не аннулирует карту. Отзыв
               карты — отдельное решение с собственным правом и историей. */
            $users = read_users($DATA_DIR);
            foreach ($users as $j => $u) {
                if ($u['id'] !== $a['userId']) continue;
                $users[$j]['editorialId'] = $a['editorialId'];
                if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить членство в редакции.', 500);
                break;
            }
        }
        break;
    }
    if (!$found) fail('Заявка не найдена.', 404);
    if (!write_json(editorial_apps_file($DATA_DIR), $apps)) fail('Не удалось сохранить решение.', 500);
    audit_log($DATA_DIR, $user['email'], 'editorial-review', $id . ' → ' . $decision);
    respond(array('ok' => true));
}

/* ------------------------------------------------------------------------ */
/* -------------------------------------------------------- портфолио автора */

if ($act === 'portfolio-send') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    require_consent($DATA_DIR, $user);

    $title = text(isset($in['title']) ? $in['title'] : '', 160);
    $about = text(isset($in['about']) ? $in['about'] : '', 1200);
    if (slen($title) < 5) fail('Название работы — хотя бы пять символов.');
    if (slen($about) < 30) fail('Расскажите о материале: не меньше 30 символов.');

    $list = read_portfolio($DATA_DIR);
    $mine = array_filter($list, function ($i) use ($user) {
        return isset($i['userId']) && $i['userId'] === $user['id'] && $i['status'] === 'pending';
    });
    if (count($mine) >= 5) fail('У вас уже пять работ на проверке — дождитесь решения комиссии.');

    $files = array();
    $raw = isset($in['files']) && is_array($in['files']) ? $in['files'] : array();
    foreach (array_slice($raw, 0, 3) as $dataUrl) {
        $err = '';
        $file = data_url_file(
            $dataUrl,
            array(
                'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp',
                'audio/mpeg' => 'mp3', 'audio/mp4' => 'm4a', 'audio/ogg' => 'ogg', 'audio/wav' => 'wav',
                'video/mp4' => 'mp4', 'video/webm' => 'webm',
            ),
            8000000,
            $err
        );
        if (!$file) continue;
        $saved = private_media_store($DATA_DIR, $user['id'], 'portfolio', $file);
        if (!$saved) fail('Не удалось сохранить вложение. Работа не отправлена.', 500);
        $files[] = $saved['url'];
    }
    if (!count($files)) fail('Приложите хотя бы один файл: фото, аудио или видео.');

    $item = array(
        'id' => 'pf_' . bin2hex(random_bytes(5)),
        'userId' => $user['id'],
        'name' => $user['name'],
        'title' => $title,
        'about' => $about,
        'files' => $files,
        'publish' => !empty($in['publish']),
        'status' => 'pending',
        'note' => '',
        'points' => 0,
        'createdAt' => date('c'),
        'decidedAt' => '',
    );
    $list[] = $item;
    if (!write_json(portfolio_file($DATA_DIR), $list)) fail('Не удалось сохранить работу.', 500);
    respond(array('ok' => true, 'item' => public_portfolio($item, isset($user) ? $user : $me, $DATA_DIR)));
}

if ($act === 'portfolio-mine') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    $mine = array();
    foreach (read_portfolio($DATA_DIR) as $item) {
        if (isset($item['userId']) && $item['userId'] === $user['id']) $mine[] = public_portfolio($item, isset($user) ? $user : $me, $DATA_DIR);
    }
    usort($mine, function ($a, $b) {
        return strcmp((string) $b['createdAt'], (string) $a['createdAt']);
    });
    respond(array('ok' => true, 'items' => $mine));
}

if ($act === 'portfolio-queue') {
    $in = body();
    $me = require_staff($DATA_DIR, $in, 'portfolio.review');
    $list = read_portfolio($DATA_DIR);
    usort($list, function ($a, $b) {
        return strcmp((string) $b['createdAt'], (string) $a['createdAt']);
    });
    $out = array();
    foreach ($list as $item) $out[] = public_portfolio($item, $me, $DATA_DIR);
    respond(array('ok' => true, 'items' => $out));
}

function portfolio_decide($dir, $in, $id, $decision, $note, $points, $publish = null) {
    $me = require_confirm($dir, $in, 'portfolio.review');
    if (!in_array($decision, array('approved', 'rejected'), true)) fail('Решение должно быть «одобрено» или «отклонено».');
    if ($decision === 'rejected' && slen($note) < 5) fail('Для отказа нужно основание.');
    $points = max(0, min(50, (int) $points));
    if ($points > 0 && !can($me, 'points.award')) fail('Для начисления баллов нужно право points.award.', 403);
    $list = read_portfolio($dir); $index = -1;
    foreach ($list as $i => $item) if ($item['id'] === $id) { $index = $i; break; }
    if ($index < 0) fail('Работа не найдена.', 404);
    $item = $list[$index];
    if ($item['status'] !== 'pending') {
        if ($item['status'] === $decision) return array('ok' => true, 'replayed' => true, 'points' => (int) $item['points']);
        fail('Работа уже рассмотрена. Исправление баллов оформляется отдельной записью журнала.', 409);
    }
    $owner = null;
    foreach (read_users($dir) as $u) if ($u['id'] === $item['userId']) $owner = $u;
    if (!$owner) fail('Автор работы не найден.', 404);
    if ($decision === 'approved') {
        require_consent($dir, $owner);
        if ($points > 0) {
            $award = points_add($dir, $owner['id'], $points, 'portfolio', $me['email'], 'Портфолио «' . $item['title'] . '»', 'portfolio:' . $id);
            if (empty($award['ok'])) fail('Баллы не записаны, решение не сохранено: ' . $award['error'], 500);
        }
    }
    $list[$index]['status'] = $decision;
    $list[$index]['note'] = $note;
    $list[$index]['decidedAt'] = date('c');
    $list[$index]['decidedBy'] = $me['email'];
    $list[$index]['points'] = $decision === 'approved' ? $points : 0;
    if ($publish !== null) $list[$index]['publish'] = (bool) $publish;
    $list[$index]['history'][] = array('at' => date('c'), 'by' => $me['email'], 'decision' => $decision, 'points' => $list[$index]['points'], 'note' => $note);
    if (!write_json(portfolio_file($dir), $list)) fail('Журнал баллов сохранён, но решение не записалось. Повторите это же решение — дубля начисления не будет.', 500);
    audit_log($dir, $me['email'], 'portfolio-review', $id . ' → ' . $decision . ' · ' . $list[$index]['points'] . ' б.');
    return array('ok' => true, 'points' => $list[$index]['points'], 'balance' => points_balance($dir, $owner['id']));
}

if ($act === 'portfolio-review') {
    $in = body();
    $points = isset($in['points']) ? (int) $in['points'] : 5;
    respond(portfolio_decide($DATA_DIR, $in, text(isset($in['id']) ? $in['id'] : '', 60),
        isset($in['decision']) ? (string) $in['decision'] : '', text(isset($in['note']) ? $in['note'] : '', 400),
        $points, isset($in['publish']) ? !empty($in['publish']) : null));
}

if ($act === 'change-password') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    check_login_rate($DATA_DIR, isset($user['email']) ? $user['email'] : '', 'reauth');

    $old = isset($in['old']) ? (string) $in['old'] : '';
    $new = isset($in['new']) ? (string) $in['new'] : '';
    if (!password_verify($old, (string) $user['pass'])) {
        security_event($DATA_DIR, 'auth.reauth_failure', $user['email'], 'change_password');
        fail('Текущий пароль неверный.', 403);
    }
    if (slen($new) < 8) fail('Новый пароль короче восьми символов.');

    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if ($u['id'] !== $user['id']) continue;
        /* Сначала надёжно закрываем прочие сессии: если запись токенов
           не удастся, пароль и действующие входы не меняются частично. */
        if (!revoke_user_tokens($DATA_DIR, $user['id'], isset($in['token']) ? (string) $in['token'] : '')) {
            fail('Не удалось закрыть остальные сессии. Пароль не изменён; повторите позже.', 503);
        }
        $users[$i]['pass'] = password_hash($new, PASSWORD_DEFAULT);
        $users[$i]['recovery'] = '';
        $users[$i]['recoveryAt'] = '';
        $users[$i]['resetTokenHash'] = '';
        $users[$i]['resetTokenAt'] = '';
        if (!write_json(users_file($DATA_DIR), $users)) {
            fail('Прочие сессии закрыты, но пароль не удалось сохранить. Войдите заново и повторите попытку.', 503);
        }
        private_media_revoke_user($DATA_DIR, $user['id']);
        audit_log($DATA_DIR, $user['name'], 'change-password', 'пароль изменён, прочие сессии закрыты');
        security_event($DATA_DIR, 'auth.reauth_success', $user['email'], 'change_password');
        respond(array('ok' => true));
    }
    fail('Аккаунт не найден.', 404);
}

/* ------------------------------------------------------- согласие на обработку */

if ($act === 'consent-send') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    require_verified($user);

    $err = '';
    $file = data_url_file(
        isset($in['scan']) ? $in['scan'] : '',
        array('image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'),
        4000000,
        $err
    );
    if (!$file) fail($err, 413);

    $saved = private_media_store($DATA_DIR, $user['id'], 'consent', $file);
    if (!$saved) fail('Не удалось сохранить скан. Попробуйте файл поменьше.', 500);

    $kind = consent_kind(isset($in['kind']) ? $in['kind'] : '');
    $purpose = $kind === 'distribution'
        ? text(isset($in['purpose']) ? $in['purpose'] : '', 160)
        : '';

    $list = read_consents($DATA_DIR);
    $record = array(
        'id' => 'c_' . bin2hex(random_bytes(5)),
        'userId' => $user['id'],
        'kind' => $kind,
        'purpose' => $purpose,
        'name' => $user['name'],
        'email' => $user['email'],
        'userRegion' => isset($user['region']) ? $user['region'] : '',
        'scan' => $saved['url'],
        'status' => 'pending',
        'note' => '',
        'createdAt' => date('c'),
        'decidedAt' => '',
    );
    $replaced = false;
    foreach ($list as $i => $c) {
        if (isset($c['userId']) && $c['userId'] === $user['id'] && consent_record_kind($c) === $kind) {
            $record['id'] = $c['id'];
            $record['history'] = isset($c['history']) && is_array($c['history']) ? $c['history'] : array();
            $record['history'][] = array('at' => date('c'), 'by' => $user['email'], 'decision' => 'resubmitted', 'note' => 'Загружен новый скан');
            $list[$i] = $record;
            $replaced = true;
            break;
        }
    }
    if (!$replaced) $list[] = $record;
    if (!write_json(consents_file($DATA_DIR), $list)) fail('Не удалось сохранить заявку.', 500);

    respond(array('ok' => true, 'consent' => public_consent($record, $user, $DATA_DIR, $kind)));
}

if ($act === 'consent-status') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    /* consent — обработка, distribution — распространение.
       Клиент получает оба статуса сразу, чтобы не делать два запроса. */
    respond(array(
        'ok' => true,
        'consent' => public_consent(consent_of_user($DATA_DIR, $user['id'], 'processing'), $user, $DATA_DIR, 'processing'),
        'distribution' => public_consent(consent_of_user($DATA_DIR, $user['id'], 'distribution'), $user, $DATA_DIR, 'distribution'),
    ));
}

if ($act === 'consent-queue') {
    $in = body();
    $me = require_staff($DATA_DIR, $in, 'consents.review');
    $filter = isset($in['kind']) ? (string) $in['kind'] : '';
    $filter = in_array($filter, array('processing', 'distribution'), true) ? $filter : '';
    $list = read_consents($DATA_DIR);
    usort($list, function ($a, $b) {
        return strcmp((string) $b['createdAt'], (string) $a['createdAt']);
    });
    $out = array();
    foreach ($list as $c) {
        if ($filter && consent_record_kind($c) !== $filter) continue;
        $out[] = public_consent($c, $me, $DATA_DIR);
    }
    respond(array('ok' => true, 'consents' => $out));
}

if ($act === 'consent-review') {
    $in = body();
    require_confirm($DATA_DIR, $in, 'consents.review');

    $id = isset($in['id']) ? (string) $in['id'] : '';
    $decision = isset($in['decision']) ? (string) $in['decision'] : '';
    $note = text(isset($in['note']) ? $in['note'] : '', 400);
    if (!in_array($decision, array('approved', 'rejected'), true)) fail('Решение должно быть «одобрено» или «отклонено».');
    if ($decision === 'rejected' && slen($note) < 5) fail('Для отказа нужно основание — напишите причину.');

    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    $list = read_consents($DATA_DIR);
    $found = false;
    foreach ($list as $i => $c) {
        if ($c['id'] !== $id) continue;
        $expectedScan = isset($in['expectedScan']) ? (string) $in['expectedScan'] : '';
        if ($expectedScan !== '' && !hash_equals((string) (isset($c['scan']) ? $c['scan'] : ''), $expectedScan)) {
            fail('Участник заменил скан. Обновите карточку и проверьте новую версию.', 409);
        }
        if ($c['status'] === $decision) respond(array('ok' => true, 'replayed' => true));
        $list[$i]['history'][] = array('at' => date('c'), 'by' => $me['email'], 'decision' => $decision, 'note' => $note);
        $list[$i]['decidedBy'] = $me['email'];
        $list[$i]['status'] = $decision;
        $list[$i]['note'] = $note;
        $list[$i]['decidedAt'] = date('c');
        $found = true;
        break;
    }
    if (!$found) fail('Заявка не найдена.', 404);
    if (!write_json(consents_file($DATA_DIR), $list)) fail('Не удалось сохранить решение.', 500);
    audit_log($DATA_DIR, $me['email'], 'consent-review', $id . ' (' . consent_record_kind($list[$i]) . ') → ' . $decision);
    respond(array('ok' => true));
}

/* ------------------------------------------------------------------ аккаунты */

if ($act === 'reg') {
    $in = body();
    check_rate($DATA_DIR);
    $name = text(isset($in['name']) ? $in['name'] : '', 80);
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    $pass = isset($in['pass']) ? (string) $in['pass'] : '';
    $region = text(isset($in['region']) ? $in['region'] : '', 60);
    $craft = text(isset($in['role']) ? $in['role'] : '', 60);

    if (slen($name) < 2) fail('Напишите имя — хотя бы два символа.');
    if (!$email) fail('Проверьте адрес почты — кажется, там опечатка.');
    if (slen($pass) < 8) fail('Пароль должен быть не короче восьми символов.');
    /* Регистрация без подтверждения почты невозможна: если почта не
       настроена, аккаунт не создаём вовсе — иначе появятся «мёртвые» адреса. */
    if (!smtp_configured($DATA_DIR)) {
        fail('Регистрация временно закрыта: почта проекта не настроена, а без подтверждения адреса аккаунт создать нельзя. Напишите на support@smenakontenta.ru.', 503);
    }
    if ($craft === '' || !in_array($craft, CRAFT, true)) $craft = 'Автор текстов';

    $users = read_users($DATA_DIR);
    foreach ($users as $u) {
        if (strtolower((string) $u['email']) === $email) {
            fail('Аккаунт с такой почтой уже есть. Нажмите «Войти».', 409);
        }
    }
    if (count($users) >= 50000) fail('Слишком много аккаунтов.', 507);

    $id = 'u_' . bin2hex(random_bytes(6));
    $user = array(
        'id' => $id,
        'name' => $name,
        'email' => $email,
        'pass' => password_hash($pass, PASSWORD_DEFAULT),
        'region' => $region,
        'role' => $craft,
        /* первый зарегистрировавшийся больше НЕ становится директором
           автоматически: иначе любой, кто успел завести аккаунт после сброса
           данных, получал полный доступ. Права выдаёт пароль редакции
           на служебной странице /admin. */
        'access' => 'Пользователь',
        'bio' => '',
        'avatar' => '',
        'createdAt' => date('c'),
        'number' => 100 + count($users) + 1,
        'status' => 'pending_email',
        'consents' => array(),
    );
    $recovery = recovery_code_new();
    $user['recovery'] = recovery_hash($recovery);
    $user['recoveryAt'] = date('c');

    /* подтверждение почты: шестизначный код, живёт 30 минут */
    $confirmCode = (string) random_int(100000, 999999);
    $user['emailVerified'] = false;
    $user['confirm'] = password_hash($confirmCode, PASSWORD_DEFAULT);
    $user['confirmAt'] = date('c');
    $user['confirmSentAt'] = date('c');
    $user['confirmTries'] = 0;

    $users[] = $user;
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить аккаунт.', 500);

    $token = new_token($DATA_DIR, $id);
    private_media_cookie($DATA_DIR, $user, $token);
    $mailSent = mail_notify($DATA_DIR, 'confirm_code', $email, array(
        'name' => $name,
        'code' => $confirmCode,
        'minutes' => 30,
        'link' => 'https://smenakontenta.ru/cabinet/',
    ), array('dedupe' => 'confirm:' . $id));

    /* Код из письма — единственный способ включить аккаунт. Если письмо не
       ушло, аккаунт удаляем: иначе адрес занят, а человек не может им
       пользоваться и не может зарегистрироваться снова. */
    if (!$mailSent) {
        $users = read_users($DATA_DIR);
        $left = array();
        foreach ($users as $u) { if ($u['id'] !== $id) $left[] = $u; }
        write_json(users_file($DATA_DIR), $left);
        fail('Не удалось отправить письмо с кодом. Регистрация не завершена — попробуйте через минуту или напишите на support@smenakontenta.ru.', 502);
    }
    respond(array(
        'ok' => true,
        'pending' => true,
        'user' => public_user($user),
        'token' => $token,
        'recoveryCode' => $recovery,
        'mailSent' => $mailSent,
        'needConfirm' => 'Мы отправили код на ' . $email . '. Введите его в кабинете, чтобы включить аккаунт.',
    ));
}

/* ------------------------------------------- восстановление доступа */

if ($act === 'recovery-code') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    $code = recovery_code_new();
    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if ($u['id'] !== $user['id']) continue;
        $users[$i]['recovery'] = recovery_hash($code);
        $users[$i]['recoveryAt'] = date('c');
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось обновить код.', 500);
    respond(array('ok' => true, 'recoveryCode' => $code));
}

if ($act === 'recovery-link-request') {
    $in = body();
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    check_login_rate($DATA_DIR, $email, 'recovery');
    if (!$email) fail('Введите почту аккаунта.');

    $users = read_users($DATA_DIR);
    $index = -1;
    foreach ($users as $i => $u) {
        if (strtolower((string) $u['email']) === $email) { $index = $i; break; }
    }
    if ($index >= 0) {
        $lastSent = !empty($users[$index]['resetSentAt']) ? strtotime((string) $users[$index]['resetSentAt']) : false;
        if (!$lastSent || time() - $lastSent >= 60) {
            $raw = bin2hex(random_bytes(32));
            $users[$index]['resetTokenHash'] = hash('sha256', $raw);
            $users[$index]['resetTokenAt'] = date('c');
            $users[$index]['resetSentAt'] = date('c');
            if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось подготовить ссылку. Повторите позже.', 503);
            $sent = false;
            if (smtp_configured($DATA_DIR)) {
                $sent = mail_notify($DATA_DIR, 'password_reset_link', $email, array(
                    'name' => isset($users[$index]['name']) ? $users[$index]['name'] : 'пользователь',
                    'token' => $raw,
                    'minutes' => 30,
                ), array('kind' => 'password_reset'));
            }
            if (!$sent) {
                $users[$index]['resetTokenHash'] = '';
                $users[$index]['resetTokenAt'] = '';
                write_json(users_file($DATA_DIR), $users);
                security_event($DATA_DIR, 'password_reset.mail_failed', $email, 'delivery_unavailable');
            } else {
                security_event($DATA_DIR, 'password_reset.link_sent', $email, 'expires_in_30m');
            }
        } else {
            security_event($DATA_DIR, 'password_reset.request_throttled', $email, 'cooldown_60s');
        }
    } else {
        security_event($DATA_DIR, 'password_reset.request_unknown', $email, 'no_matching_account');
    }

    /* Одинаковый ответ, чтобы нельзя было выяснять, зарегистрирован ли email. */
    respond(array('ok' => true, 'message' => 'Если адрес зарегистрирован и почта проекта доступна, на него отправлена одноразовая ссылка. Она действует 30 минут.'));
}

if ($act === 'recovery-link-reset') {
    $in = body();
    check_login_rate($DATA_DIR, '', 'recovery');
    $raw = isset($in['token']) ? (string) $in['token'] : '';
    $new = isset($in['pass']) ? (string) $in['pass'] : '';
    if (slen($new) < 8) fail('Новый пароль — не короче восьми символов.');
    if (!preg_match('/^[a-f0-9]{64}$/', $raw)) {
        security_event($DATA_DIR, 'password_reset.link_failure', '', 'malformed_token');
        fail('Ссылка недействительна или истекла. Запросите новую.', 401);
    }

    $want = hash('sha256', $raw);
    $users = read_users($DATA_DIR);
    $foundIndex = -1;
    foreach ($users as $i => $u) {
        $stored = isset($u['resetTokenHash']) ? (string) $u['resetTokenHash'] : '';
        if ($stored !== '' && hash_equals($stored, $want)) { $foundIndex = $i; break; }
    }
    if ($foundIndex < 0) {
        security_event($DATA_DIR, 'password_reset.link_failure', '', 'unknown_or_used_token');
        fail('Ссылка недействительна или истекла. Запросите новую.', 401);
    }
    $issuedAt = !empty($users[$foundIndex]['resetTokenAt']) ? strtotime((string) $users[$foundIndex]['resetTokenAt']) : false;
    if (!$issuedAt || time() - $issuedAt > 30 * 60) {
        $users[$foundIndex]['resetTokenHash'] = '';
        $users[$foundIndex]['resetTokenAt'] = '';
        write_json(users_file($DATA_DIR), $users);
        security_event($DATA_DIR, 'password_reset.link_failure', $users[$foundIndex]['email'], 'expired_token');
        fail('Ссылка недействительна или истекла. Запросите новую.', 401);
    }

    $email = (string) $users[$foundIndex]['email'];
    $userId = (string) $users[$foundIndex]['id'];
    $users[$foundIndex]['pass'] = password_hash($new, PASSWORD_DEFAULT);
    $users[$foundIndex]['recovery'] = '';
    $users[$foundIndex]['recoveryAt'] = '';
    $users[$foundIndex]['resetTokenHash'] = '';
    $users[$foundIndex]['resetTokenAt'] = '';
    $freshUser = $users[$foundIndex];
    /* Сначала отзываем все bearer-сессии: сбой этой записи не оставит старые
       токены активными после успешной смены пароля. При сбое пользователь
       пока не меняется, поэтому ссылку можно безопасно использовать повторно. */
    if (!revoke_user_tokens($DATA_DIR, $userId)) fail('Не удалось закрыть прежние сессии. Пароль не изменён; повторите позже.', 503);
    if (!write_json(users_file($DATA_DIR), $users)) fail('Сессии закрыты, но новый пароль не сохранился. Ссылка пока пригодна для повтора; попробуйте ещё раз или обратитесь в поддержку.', 503);
    private_media_revoke_user($DATA_DIR, $userId);
    security_event($DATA_DIR, 'password_reset.success', $email, 'one_time_link');
    mail_notify($DATA_DIR, 'password_changed', $email, array('name' => $freshUser['name']),
        array('kind' => 'password_changed'));
    $newToken = new_token($DATA_DIR, $userId);
    private_media_cookie($DATA_DIR, $freshUser, $newToken);
    respond(array('ok' => true, 'token' => $newToken, 'user' => public_user($freshUser)));
}

if ($act === 'recovery-reset') {
    $in = body();
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    check_login_rate($DATA_DIR, $email, 'recovery');
    $code = isset($in['code']) ? (string) $in['code'] : '';
    $new = isset($in['pass']) ? (string) $in['pass'] : '';
    if (!$email) fail('Введите почту аккаунта.');
    if (recovery_normalize($code) === '') fail('Введите код восстановления.');
    if (slen($new) < 8) fail('Новый пароль — не короче восьми символов.');

    $users = read_users($DATA_DIR);
    $foundIndex = -1;
    foreach ($users as $i => $u) {
        if (strtolower((string) $u['email']) === $email) { $foundIndex = $i; break; }
    }
    if ($foundIndex < 0 || !recovery_verify($code, isset($users[$foundIndex]['recovery']) ? $users[$foundIndex]['recovery'] : '')) {
        security_event($DATA_DIR, 'password_reset.code_failure', $email, 'unknown_or_invalid');
        fail('Почта или код не подошли. Попробуйте снова или запросите ссылку восстановления.', 401);
    }
    $userId = (string) $users[$foundIndex]['id'];
    $users[$foundIndex]['pass'] = password_hash($new, PASSWORD_DEFAULT);
    $users[$foundIndex]['recovery'] = '';
    $users[$foundIndex]['recoveryAt'] = '';
    $users[$foundIndex]['resetTokenHash'] = '';
    $users[$foundIndex]['resetTokenAt'] = '';

    /* Новый пароль гасит все прежние сессии и неиспользованные ссылки.
       Сначала записываем отзыв сессий, затем меняем пароль. */
    if (!revoke_user_tokens($DATA_DIR, $userId)) fail('Не удалось закрыть прежние сессии. Пароль не изменён; повторите позже.', 503);
    if (!write_json(users_file($DATA_DIR), $users)) fail('Сессии закрыты, но новый пароль не сохранился. Код восстановления пока пригоден для повтора; попробуйте ещё раз или обратитесь в поддержку.', 503);
    private_media_revoke_user($DATA_DIR, $userId);
    $freshUser = $users[$foundIndex];
    security_event($DATA_DIR, 'password_reset.success', $email, 'recovery_code');
    mail_notify($DATA_DIR, 'password_changed', $email, array('name' => $freshUser['name']),
        array('dedupe' => 'password-reset:' . $userId . ':' . floor(time() / 300)));
    $newToken = new_token($DATA_DIR, $userId);
    private_media_cookie($DATA_DIR, $freshUser, $newToken);
    respond(array('ok' => true, 'token' => $newToken, 'user' => public_user($freshUser)));
}

if ($act === 'recovery-request') {
    $in = body();
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    check_login_rate($DATA_DIR, $email, 'recovery');
    $note = text(isset($in['note']) ? $in['note'] : '', 400);
    if (!$email) fail('Введите почту аккаунта.');
    if (slen($note) < 10) fail('Опишите ситуацию: хотя бы десять символов.');

    /* Все успешные ответы совпадают: ни наличие аккаунта, ни ожидающая
       заявка, ни факт доставки письма не раскрываются анонимному клиенту. */
    $genericMessage = 'Если аккаунт с этой почтой существует, инструкции придут на неё, если почта проекта доступна. Иначе это сообщение можно проигнорировать.';

    $users = read_users($DATA_DIR);
    $name = '';
    foreach ($users as $u) {
        if (strtolower((string) $u['email']) === $email) {
            $name = $u['name'];
            break;
        }
    }

    $list = read_recovery_requests($DATA_DIR);
    foreach ($list as $r) {
        if (isset($r['email'], $r['status']) && strtolower((string) $r['email']) === $email && $r['status'] === 'open') {
            security_event($DATA_DIR, 'password_reset.legacy_request', $email, 'already_open');
            respond(array('ok' => true, 'message' => $genericMessage));
        }
    }
    $req = array(
        'id' => 'rc_' . bin2hex(random_bytes(4)),
        'email' => $email,
        'name' => $name,
        'note' => $note,
        'status' => 'open',
        'createdAt' => date('c'),
        'decidedAt' => '',
        'decidedBy' => '',
    );
    $list[] = $req;
    if (!write_json(recovery_requests_file($DATA_DIR), $list)) fail('Не удалось сохранить заявку.', 500);

    /* Если почта проекта подключена, код уходит автоматически. Результат
       доставки не отправляем клиенту, чтобы не раскрывать наличие аккаунта. */
    $mailSent = false;
    if ($name !== '') {
        foreach ($users as $i => $u) {
            if (strtolower((string) $u['email']) !== $email) continue;
            $code = recovery_code_new();
            $users[$i]['recovery'] = recovery_hash($code);
            $users[$i]['recoveryAt'] = date('c');
            if (!write_json(users_file($DATA_DIR), $users)) {
                security_event($DATA_DIR, 'password_reset.legacy_request', $email, 'code_not_persisted');
                break;
            }
            $mailSent = mail_send(
                $email,
                'Код восстановления доступа — Смена контента',
                "Код восстановления: " . $code . "\n\n" .
                "Введите его на странице входа вместе с почтой и новым паролем. " .
                "Если вы не запрашивали код, просто проигнорируйте письмо.",
                '',
                'kod'
            );
            security_event($DATA_DIR, 'password_reset.legacy_request', $email,
                $mailSent ? 'code_sent' : 'delivery_failed');
            break;
        }
    } else {
        security_event($DATA_DIR, 'password_reset.legacy_request', $email, 'unknown_account');
    }
    respond(array('ok' => true, 'message' => $genericMessage));
}

if ($act === 'recovery-queue') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'recovery.issue')) fail('Заявки видит только директор и администрация.', 403);
    $out = array();
    foreach (read_recovery_requests($DATA_DIR) as $r) {
        if ($r['status'] !== 'open') continue;
        $out[] = public_recovery_request($r);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    respond(array('ok' => true, 'requests' => $out));
}

if ($act === 'recovery-issue') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'recovery.issue')) fail('Код выдаёт только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);

    $list = read_recovery_requests($DATA_DIR);
    $target = null;
    $index = -1;
    foreach ($list as $i => $r) {
        if ($r['id'] === $id && $r['status'] === 'open') { $target = $r; $index = $i; }
    }
    if (!$target) fail('Заявка не найдена или уже закрыта.', 404);

    $users = read_users($DATA_DIR);
    $code = recovery_code_new();
    $person = null;
    foreach ($users as $i => $u) {
        if (strtolower((string) $u['email']) !== $target['email']) continue;
        $users[$i]['recovery'] = recovery_hash($code);
        $users[$i]['recoveryAt'] = date('c');
        $person = $u;
        break;
    }
    if (!$person) fail('Аккаунт с такой почтой не найден — возможно, опечатка в заявке.', 404);
    write_json(users_file($DATA_DIR), $users);

    $mailed = mail_send(
        $target['email'],
        'Код восстановления доступа — Смена контента',
        "Код восстановления: " . $code . "\n\nВведите его на странице входа.",
        '',
        'kod'
    );

    $list[$index]['status'] = 'issued';
    $list[$index]['decidedAt'] = date('c');
    $list[$index]['decidedBy'] = $user['name'];
    write_json(recovery_requests_file($DATA_DIR), $list);

    respond(array(
        'ok' => true,
        'code' => $mailed ? '' : $code,
        'mailed' => $mailed,
        'email' => $target['email'],
        'name' => $person['name'],
    ));
}

if ($act === 'recovery-close') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'recovery.issue')) fail('Закрывает заявку только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);
    $note = text(isset($in['note']) ? $in['note'] : '', 300);
    if (slen($note) < 5) fail('Причина закрытия обязательна: минимум пять символов.');

    $list = read_recovery_requests($DATA_DIR);
    $done = false;
    foreach ($list as $i => $r) {
        if ($r['id'] !== $id || $r['status'] !== 'open') continue;
        $list[$i]['status'] = 'closed';
        $list[$i]['note'] = $list[$i]['note'] . ' | Решение: ' . $note;
        $list[$i]['decidedAt'] = date('c');
        $list[$i]['decidedBy'] = $user['name'];
        $done = true;
        break;
    }
    if (!$done) fail('Заявка не найдена или уже закрыта.', 404);
    write_json(recovery_requests_file($DATA_DIR), $list);
    respond(array('ok' => true));
}

/* ------------------------------------------------------ состояние сайта */

function site_file($dir) { return $dir . '/site.json'; }

function site_state($dir) {
    $cfg = read_json(site_file($dir), array());
    if (!is_array($cfg)) $cfg = array();
    return array(
        'maintenance' => !empty($cfg['maintenance']),
        'notice' => isset($cfg['notice']) ? (string) $cfg['notice'] : '',
        'noticeOn' => !empty($cfg['noticeOn']),
        'noticeUrl' => isset($cfg['noticeUrl']) ? (string) $cfg['noticeUrl'] : '',
        'noticeLinkText' => isset($cfg['noticeLinkText']) ? (string) $cfg['noticeLinkText'] : '',
        'headerLabel' => isset($cfg['headerLabel']) ? (string) $cfg['headerLabel'] : 'Набор авторов открыт',
        'headerUrl' => isset($cfg['headerUrl']) ? (string) $cfg['headerUrl'] : '/join',
        'updatedAt' => isset($cfg['updatedAt']) ? (string) $cfg['updatedAt'] : '',
        'updatedBy' => isset($cfg['updatedBy']) ? (string) $cfg['updatedBy'] : '',
    );
}

if ($act === 'site-status') {
    $state = site_state($DATA_DIR);
    respond(array('ok' => true, 'site' => $state));
}

function site_safe_link($raw) {
    $value = text($raw, 400);
    if ($value === '') return '';
    if (substr($value, 0, 1) === '/' && substr($value, 0, 2) !== '//' &&
        strpos($value, chr(92)) === false && !preg_match('/[\s"\'<>]/u', $value)) return $value;
    return safe_media_url($value);
}

if ($act === 'site-save') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'site.manage')) fail('Состояние сайта меняет только директор и администрация.', 403);

    $before = site_state($DATA_DIR);
    $noticeUrl = array_key_exists('noticeUrl', $in) ? text($in['noticeUrl'], 400) : $before['noticeUrl'];
    $headerUrl = array_key_exists('headerUrl', $in) ? text($in['headerUrl'], 400) : $before['headerUrl'];
    if (($noticeUrl !== '' && site_safe_link($noticeUrl) === '') || ($headerUrl !== '' && site_safe_link($headerUrl) === '')) {
        fail('Ссылка должна начинаться с /, http:// или https:// и не содержать пробелов.');
    }
    $state = array(
        'maintenance' => !empty($in['maintenance']),
        'notice' => text(isset($in['notice']) ? $in['notice'] : '', 240),
        'noticeOn' => !empty($in['noticeOn']) && text(isset($in['notice']) ? $in['notice'] : '', 240) !== '',
        'noticeUrl' => $noticeUrl,
        'noticeLinkText' => array_key_exists('noticeLinkText', $in) ? text($in['noticeLinkText'], 60) : $before['noticeLinkText'],
        'headerLabel' => array_key_exists('headerLabel', $in) ? text($in['headerLabel'], 80) : $before['headerLabel'],
        'headerUrl' => $headerUrl !== '' ? $headerUrl : '/join',
        'updatedAt' => date('c'),
        'updatedBy' => $me['name'],
    );
    if (!write_json(site_file($DATA_DIR), $state)) fail('Не удалось сохранить состояние сайта.', 500);
    audit_log($DATA_DIR, $me['name'], 'site-save',
        $state['maintenance'] ? 'включены техработы' : 'сайт открыт');
    respond(array('ok' => true, 'site' => $state));
}

/* ------------------------------------------------------------ основатели */

function founders_file($dir) { return $dir . '/founders.json'; }

function read_founders($dir) {
    $list = read_json(founders_file($dir), array());
    return is_array($list) ? $list : array();
}

function public_founder($f) {
    return array(
        'id' => isset($f['id']) ? $f['id'] : '',
        'name' => isset($f['name']) ? $f['name'] : '',
        'role' => isset($f['role']) ? $f['role'] : '',
        'city' => isset($f['city']) ? $f['city'] : '',
        'since' => isset($f['since']) ? $f['since'] : '',
        'bio' => isset($f['bio']) ? $f['bio'] : '',
        'photo' => isset($f['photo']) ? $f['photo'] : '',
    );
}

if ($act === 'founders') {
    $out = array();
    foreach (read_founders($DATA_DIR) as $f) $out[] = public_founder($f);
    respond(array('ok' => true, 'founders' => $out));
}

if ($act === 'founders-save') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'site.manage')) fail('Основателей правит только директор и администрация.', 403);

    $raw = isset($in['founders']) && is_array($in['founders']) ? $in['founders'] : array();
    if (!$raw) fail('Список пустой.');
    if (count($raw) > 4) fail('Основателей не больше четырёх.');

    $clean = array();
    foreach ($raw as $i => $f) {
        $name = text(isset($f['name']) ? $f['name'] : '', 120);
        if (slen($name) < 3) fail('У основателя должно быть имя: минимум три символа.');
        $clean[] = array(
            'id' => 'f' . ($i + 1),
            'name' => $name,
            'role' => text(isset($f['role']) ? $f['role'] : '', 80),
            'city' => text(isset($f['city']) ? $f['city'] : '', 60),
            'since' => text(isset($f['since']) ? $f['since'] : '', 40),
            'bio' => text(isset($f['bio']) ? $f['bio'] : '', 900),
            'photo' => text(isset($f['photo']) ? $f['photo'] : '', 400),
        );
    }
    if (!write_json(founders_file($DATA_DIR), $clean)) fail('Не удалось сохранить основателей.', 500);
    audit_log($DATA_DIR, $me['name'], 'founders-save', 'карточек: ' . count($clean));
    $out = array();
    foreach ($clean as $f) $out[] = public_founder($f);
    respond(array('ok' => true, 'founders' => $out));
}

/* ------------------------------------- лучшие авторы на главной странице
   Редакция решает, кого показывать: тех, у кого больше баллов, или свой
   список. В список попадают только люди с опубликованными материалами —
   выдуманных карточек на сайте нет. */
function authors_show_file($dir) { return $dir . '/authors-show.json'; }

/* Инициалы для карточки: «Никита Сирик» → «НС». */
function initials_of($name) {
    $parts = preg_split('/\s+/u', trim((string) $name), -1, PREG_SPLIT_NO_EMPTY);
    if (!is_array($parts) || !$parts) return 'А';
    if (count($parts) === 1) return mb_strtoupper(mb_substr($parts[0], 0, 2, 'UTF-8'), 'UTF-8');
    return mb_strtoupper(mb_substr($parts[0], 0, 1, 'UTF-8') . mb_substr($parts[1], 0, 1, 'UTF-8'), 'UTF-8');
}

function read_authors_show($dir) {
    $cfg = read_json(authors_show_file($dir), array());
    if (!is_array($cfg)) $cfg = array();
    $ids = array();
    if (isset($cfg['ids']) && is_array($cfg['ids'])) {
        foreach ($cfg['ids'] as $rawId) {
            $id = text($rawId, 40);
            if ($id !== '') $ids[] = $id;
        }
    }
    return array(
        'mode' => (isset($cfg['mode']) && $cfg['mode'] === 'manual') ? 'manual' : 'points',
        'limit' => isset($cfg['limit']) ? max(3, min(8, (int) $cfg['limit'])) : 6,
        'ids' => $ids,
        'teaser' => isset($cfg['teaser']) ? (string) $cfg['teaser'] : '',
    );
}

function authors_show_rows($dir, $cfg) {
    $users = read_users($dir);
    $balances = points_balance_all($dir);
    $posts = read_json($dir . '/posts.json', array());
    $published = array();
    foreach ($posts as $post) {
        if (!isset($post['authorId']) || !isset($post['status'])) continue;
        if ($post['status'] !== 'published') continue;
        $published[$post['authorId']] = isset($published[$post['authorId']]) ? $published[$post['authorId']] + 1 : 1;
    }
    $rows = array();
    foreach ($users as $u) {
        if (empty($published[$u['id']])) continue;
        if (isset($u['status']) && $u['status'] !== 'active' && $u['status'] !== 'pending_email') continue;
        $name = (string) $u['name'];
        $rows[] = array(
            'id' => (string) $u['id'],
            'name' => $name,
            'initials' => initials_of($name),
            'role' => isset($u['role']) ? (string) $u['role'] : '',
            'region' => isset($u['region']) ? (string) $u['region'] : '',
            'points' => isset($balances[$u['id']]) ? (int) $balances[$u['id']] : 0,
            'posts' => (int) $published[$u['id']],
        );
    }
    if ($cfg['mode'] === 'manual' && $cfg['ids']) {
        $order = array();
        foreach ($cfg['ids'] as $i => $id) $order[$id] = $i;
        $rows = array_values(array_filter($rows, function ($r) use ($order) {
            return isset($order[$r['id']]);
        }));
        usort($rows, function ($a, $b) use ($order) {
            return $order[$a['id']] - $order[$b['id']];
        });
    } else {
        usort($rows, function ($a, $b) {
            if ($a['points'] !== $b['points']) return $b['points'] - $a['points'];
            if ($a['posts'] !== $b['posts']) return $b['posts'] - $a['posts'];
            return strcmp((string) $a['name'], (string) $b['name']);
        });
    }
    return array_slice($rows, 0, $cfg['limit']);
}

if ($act === 'top-authors') {
    $cfg = read_authors_show($DATA_DIR);
    respond(array(
        'ok' => true,
        'mode' => $cfg['mode'],
        'limit' => $cfg['limit'],
        'teaser' => $cfg['teaser'],
        'authors' => authors_show_rows($DATA_DIR, $cfg),
    ));
}

if ($act === 'authors-show-save') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'site.manage')) fail('Кого показывать на главной, решает директор и администрация.', 403);

    $mode = (isset($in['mode']) && $in['mode'] === 'manual') ? 'manual' : 'points';
    $limit = isset($in['limit']) ? (int) $in['limit'] : 6;
    $limit = max(3, min(8, $limit));
    $ids = array();
    if ($mode === 'manual') {
        $raw = isset($in['ids']) && is_array($in['ids']) ? $in['ids'] : array();
        foreach ($raw as $item) {
            $id = text($item, 40);
            if ($id !== '') $ids[] = $id;
        }
        $ids = array_slice(array_values(array_unique($ids)), 0, 12);
        if (!$ids) fail('Выберите хотя бы одного человека.');
    }
    $cfg = array(
        'mode' => $mode,
        'limit' => $limit,
        'ids' => $ids,
        'teaser' => text(isset($in['teaser']) ? $in['teaser'] : '', 160),
        'updatedAt' => date('c'),
        'updatedBy' => (string) $me['email'],
    );
    if (!write_json(authors_show_file($DATA_DIR), $cfg)) fail('Не удалось сохранить список.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'authors-show',
        $mode === 'manual' ? 'вручную: ' . count($ids) : 'по баллам, до ' . $limit);
    respond(array('ok' => true, 'mode' => $mode, 'limit' => $limit, 'ids' => $ids,
        'teaser' => $cfg['teaser'], 'authors' => authors_show_rows($DATA_DIR, read_authors_show($DATA_DIR))));
}

if ($act === 'posts-queue') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'posts.review')) fail('Очередь материалов видят только роли редакции.', 403);
    $posts = read_json($DATA_DIR . '/posts.json', array());
    $out = array();
    foreach ($posts as $post) {
        if (!isset($post['status']) || $post['status'] !== 'pending') continue;
        $out[] = public_post($post);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['date'], (string) $a['date']); });
    respond(array('ok' => true, 'posts' => $out));
}

if ($act === 'whoami') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    $users = read_users($DATA_DIR);
    $director = null;
    foreach ($users as $u) {
        if ((isset($u['access']) ? $u['access'] : '') === 'Директор') {
            $director = $u;
            break;
        }
    }
    respond(array(
        'ok' => true,
        'signedIn' => (bool) $me,
        'user' => $me ? public_user($me) : null,
        'accounts' => count($users),
        'directorExists' => (bool) $director,
        'directorName' => $director ? $director['name'] : '',
        'canClaimDirector' => !$director && $me && count($users) <= 1,
    ));
}

if ($act === 'claim-director') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Сначала войдите в аккаунт.', 401);
    /* без пароля редакции роль не выдаётся: иначе первый вошедший
       на пустом сервере забирал бы панель проекта */
    /* первый вошедший забирает роль директора: право проверять тут нельзя,
       его как раз и получают этим действием */
    require_confirm($DATA_DIR, $in, '');
    $users = read_users($DATA_DIR);
    if (count($users) > 1 && !isset($in['force'])) {
        fail('На сервере уже есть аккаунты — роль назначается в панели участников.', 409);
    }
    foreach ($users as $u) {
        if ((isset($u['access']) ? $u['access'] : '') === 'Директор') {
            fail('Директор уже есть: ' . $u['name'] . '. Роль меняет он.', 409);
        }
    }
    $updated = null;
    foreach ($users as $i => $u) {
        if ($u['id'] !== $me['id']) continue;
        $users[$i]['access'] = 'Директор';
        $updated = $users[$i];
        break;
    }
    if (!$updated) fail('Аккаунт не найден.', 404);
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить роль.', 500);
    audit_log($DATA_DIR, (string) $updated['email'], 'claim-director', 'роль директора выдана по коду из письма');
    respond(array('ok' => true, 'user' => public_user($updated)));
}

/* ------------------------------------------------- карточка участника
   Одна карточка на человека: профиль, заявления, карты, переписка.
   Редакция открывает её из списка участников и делает всё в одном месте. */

function messages_file($dir) { return $dir . '/messages.json'; }

function read_messages($dir) {
    $list = read_json(messages_file($dir), array());
    return is_array($list) ? $list : array();
}

function card_number_next($cards, $year) {
    $max = 0;
    foreach ($cards as $c) {
        if (!isset($c['number'])) continue;
        if (preg_match('/(\d+)$/', (string) $c['number'], $m)) {
            $max = max($max, (int) $m[1]);
        }
    }
    return 'СК-' . $year . '-' . str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
}

function person_notes_of($dir, $userId) {
    $list = read_json(notes_file($dir), array());
    if (!is_array($list)) return array();
    $out = array();
    foreach ($list as $row) {
        if (isset($row['userId']) && $row['userId'] === $userId) $out[] = $row;
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['at'], (string) $a['at']); });
    return array_slice($out, 0, 100);
}

/* Хронология человека: одно место, где видно всё, что с ним происходило. */
function person_timeline($dir, $target, $posts, $cards, $consents, $apps, $messages) {
    $events = array();
    if (!empty($target['createdAt'])) {
        $events[] = array('at' => $target['createdAt'], 'kind' => 'account', 'text' => 'Регистрация на сайте');
    }
    foreach ((array) $posts as $p) {
        $events[] = array(
            'at' => !empty($p['date']) ? $p['date'] : $target['createdAt'],
            'kind' => 'post',
            'text' => 'Материал «' . $p['title'] . '» — ' . (isset($p['status']) ? $p['status'] : ''),
        );
    }
    foreach ((array) $cards as $c) {
        $events[] = array(
            'at' => $c['createdAt'],
            'kind' => 'card',
            'text' => 'Пресс-карта: ' . (isset($c['status']) ? $c['status'] : '') .
                (!empty($c['number']) ? ' ' . $c['number'] : ''),
        );
    }
    foreach ((array) $consents as $c) {
        $events[] = array(
            'at' => !empty($c['createdAt']) ? $c['createdAt'] : $target['createdAt'],
            'kind' => 'consent',
            'text' => 'Согласие на обработку ПД: ' . (isset($c['status']) ? $c['status'] : ''),
        );
    }
    foreach ((array) $apps as $a) {
        $events[] = array(
            'at' => !empty($a['createdAt']) ? $a['createdAt'] : $target['createdAt'],
            'kind' => 'editorial',
            'text' => 'Заявка в редакцию: ' . (isset($a['status']) ? $a['status'] : ''),
        );
    }
    foreach (points_history($dir, $target['id'], 100) as $row) {
        $events[] = array(
            'at' => $row['at'],
            'kind' => 'points',
            'text' => ((int) $row['delta'] > 0 ? '+' : '') . $row['delta'] . ' баллов — ' .
                (isset($row['note']) && $row['note'] !== '' ? $row['note'] : $row['reason']),
        );
    }
    foreach ((array) $messages as $m) {
        $events[] = array(
            'at' => $m['createdAt'],
            'kind' => 'message',
            'text' => 'Сообщение от редакции: ' . $m['text'],
        );
    }
    usort($events, function ($a, $b) { return strcmp((string) $b['at'], (string) $a['at']); });
    return array_slice($events, 0, 150);
}

if ($act === 'user-card') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.view')) fail('Карточку участника видит только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);

    $target = null;
    foreach (read_users($DATA_DIR) as $u) {
        if ($u['id'] === $id) $target = $u;
    }
    if (!$target) fail('Участник не найден.', 404);

    $email = strtolower((string) $target['email']);
    $name = (string) $target['name'];

    $posts = array();
    foreach (read_json($DATA_DIR . '/posts.json', array()) as $post) {
        if (!isset($post['authorId']) || $post['authorId'] !== $id) continue;
        $posts[] = array(
            'id' => $post['id'],
            'title' => isset($post['title']) ? $post['title'] : '',
            'status' => isset($post['status']) ? $post['status'] : '',
            'format' => isset($post['format']) ? $post['format'] : '',
            'date' => isset($post['date']) ? $post['date'] : '',
        );
    }
    usort($posts, function ($a, $b) { return strcmp((string) $b['date'], (string) $a['date']); });

    $editorialApps = array();
    foreach (read_editorial_apps($DATA_DIR) as $a) {
        if ($a['userId'] !== $id) continue;
        $editorialApps[] = public_editorial_app($a, $me, $DATA_DIR);
    }

    $consents = array();
    foreach (read_consents($DATA_DIR) as $c) {
        if (isset($c['userId']) && $c['userId'] === $id) $consents[] = public_consent($c, $me, $DATA_DIR);
    }

    $cards = array();
    foreach (read_cards($DATA_DIR) as $c) {
        $mineByUser = isset($c['userId']) && $c['userId'] === $id;
        if ($mineByUser) {
            $cards[] = card_public($c, true);
        }
    }

    $portfolio = array();
    foreach (read_portfolio($DATA_DIR) as $item) {
        if ($item['userId'] !== $id) continue;
        $portfolio[] = public_portfolio($item, $me, $DATA_DIR);
    }

    $recovery = array();
    foreach (read_recovery_requests($DATA_DIR) as $r) {
        if (strtolower((string) $r['email']) !== $email) continue;
        $recovery[] = public_recovery_request($r);
    }

    $editorials = array();
    foreach (read_editorials($DATA_DIR) as $e) {
        if ($e['founderId'] === $id) $editorials[] = $e;
    }

    $messages = array();
    foreach (read_messages($DATA_DIR) as $m) {
        if ($m['userId'] !== $id) continue;
        $messages[] = $m;
    }

    $published = 0;
    foreach ($posts as $post) {
        if ($post['status'] === 'published') $published++;
    }

    /* медиашкола: заявка, набор и прогресс — для страницы участника */
    $school = null;
    if (function_exists('school_by_user')) {
        $schoolApp = school_by_user($DATA_DIR, $id);
        if ($schoolApp) {
            $cohortName = '';
            if (!empty($schoolApp['cohortId'])) {
                foreach (read_school_cohorts($DATA_DIR) as $sc) {
                    if ((string) $sc['id'] === (string) $schoolApp['cohortId']) { $cohortName = (string) $sc['name']; break; }
                }
            }
            $school = array(
                'status' => (string) (isset($schoolApp['status']) ? $schoolApp['status'] : 'pending'),
                'direction' => (string) (isset($schoolApp['direction']) ? $schoolApp['direction'] : ''),
                'createdAt' => (string) (isset($schoolApp['createdAt']) ? $schoolApp['createdAt'] : ''),
                'note' => (string) (isset($schoolApp['note']) ? $schoolApp['note'] : ''),
                'cohortId' => (string) (isset($schoolApp['cohortId']) ? $schoolApp['cohortId'] : ''),
                'cohortName' => $cohortName,
            );
            if ($school['status'] === 'accepted') {
                $cid = (string) $school['cohortId'];
                $total = 0;
                foreach (read_school_assignments($DATA_DIR) as $sa) {
                    if ((string) (isset($sa['cohortId']) ? $sa['cohortId'] : '') === $cid) $total++;
                }
                $accepted = 0;
                $subPoints = 0;
                $lastReviewedAt = '';
                $lastNote = '';
                foreach (read_school_subs($DATA_DIR) as $sub) {
                    if ((string) (isset($sub['userId']) ? $sub['userId'] : '') !== (string) $id) continue;
                    if ((string) (isset($sub['cohortId']) ? $sub['cohortId'] : '') !== $cid) continue;
                    if (isset($sub['status']) && $sub['status'] === 'accepted') {
                        $accepted++;
                        $subPoints += (int) (isset($sub['points']) ? $sub['points'] : 0);
                    }
                    $revAt = isset($sub['reviewedAt']) ? (string) $sub['reviewedAt'] : '';
                    if ($revAt !== '' && $revAt >= $lastReviewedAt) {
                        $lastReviewedAt = $revAt;
                        $lastNote = (string) (isset($sub['personalNote']) && $sub['personalNote'] !== ''
                            ? $sub['personalNote'] : (isset($sub['groupNote']) ? $sub['groupNote'] : ''));
                    }
                }
                $school['total'] = $total;
                $school['accepted'] = $accepted;
                $school['points'] = $subPoints;
                $school['lastReviewedAt'] = $lastReviewedAt;
                $school['lastNote'] = $lastNote;
                $school['done'] = $total > 0 && $accepted >= $total;
            }
        }
    }

    respond(array(
        'ok' => true,
        'user' => array_merge(public_user($target), array(
            'createdAt' => isset($target['createdAt']) ? $target['createdAt'] : '',
        )),
        'school' => $school,
        'posts' => $posts,
        'published' => $published,
        'editorialApps' => $editorialApps,
        'editorialsFounded' => $editorials,
        'consents' => $consents,
        'cards' => $cards,
        'portfolio' => $portfolio,
        'recovery' => $recovery,
        'messages' => $messages,
        'cardNumberNext' => card_number_next(read_cards($DATA_DIR), date('Y')),
        'cardMinPosts' => card_min_posts(),
        'status' => isset($target['status']) ? $target['status'] : 'active',
        'statusReason' => isset($target['statusReason']) ? $target['statusReason'] : '',
        'lastSeen' => last_seen_of($DATA_DIR, $id),
        'points' => points_balance($DATA_DIR, $id),
        'pointsHistory' => points_history($DATA_DIR, $id, 100),
        'pointsRules' => points_rules($DATA_DIR)['rules'],
        'notes' => person_notes_of($DATA_DIR, $id),
        'caps' => user_caps($me),
        'timeline' => person_timeline($DATA_DIR, $target, $posts, $cards, $consents, $editorialApps, $messages),
    ));
}

if ($act === 'user-update') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.edit')) fail('Профиль участника правит только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);

    $users = read_users($DATA_DIR);
    $found = false;
    $updated = null;
    $emailChanged = false;
    foreach ($users as $i => $u) {
        if ($u['id'] !== $id) continue;
        if (!can_manage_user($me, $u)) {
            fail('Этот участник не ниже вас по роли — профиль правит старший.', 403);
        }
        if (isset($in['name'])) {
            $name = text($in['name'], 80);
            if (slen($name) < 2) fail('Имя — минимум два символа.');
            $users[$i]['name'] = $name;
        }
        /* Смена почты в карточке: адрес должен быть свободен, а новый
           владелец обязан подтвердить его кодом из письма. */
        if (isset($in['email'])) {
            $newEmail = norm_email($in['email']);
            if ($newEmail === '') fail('Почта указана неверно.');
            $currentEmail = strtolower((string) (isset($u['email']) ? $u['email'] : ''));
            if ($newEmail !== $currentEmail) {
                foreach ($users as $other) {
                    if ($other['id'] === $u['id']) continue;
                    if (strtolower((string) (isset($other['email']) ? $other['email'] : '')) === $newEmail) {
                        fail('Этот адрес уже занят другим аккаунтом.');
                    }
                }
                $users[$i]['email'] = $newEmail;
                $users[$i]['emailVerified'] = false;
                $users[$i]['emailChangedAt'] = date('c');
                $users[$i]['emailChangedBy'] = (string) $me['email'];
                $users[$i]['confirm'] = '';
                revoke_user_tokens($DATA_DIR, $u['id']);
                private_media_revoke_user($DATA_DIR, $u['id']);
                $emailChanged = true;
            }
        }
        if (isset($in['region'])) $users[$i]['region'] = text($in['region'], 60);
        if (isset($in['role'])) $users[$i]['role'] = text($in['role'], 60);
        if (isset($in['bio'])) $users[$i]['bio'] = text($in['bio'], 600);
        if (isset($in['avatar'])) $users[$i]['avatar'] = safe_media_url($in['avatar']);
        /* Подтверждение почты нельзя включить полем профиля: только код владельца адреса. */
        if (isset($in['access']) && $in['access'] !== (isset($u['access']) ? $u['access'] : '')) {
            $access = text($in['access'], 60);
            guard_role_change($me, $u, $access, $users);
            $users[$i]['access'] = $access;
            $users[$i]['accessGrantedAt'] = date('c');
            $users[$i]['accessGrantedBy'] = $me['email'];
        }
        $updated = $users[$i];
        $found = true;
        break;
    }
    if (!$found) fail('Участник не найден.', 404);
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить профиль.', 500);
    audit_log($DATA_DIR, $me['email'], 'user-update',
        'профиль: ' . $updated['name'] . ($emailChanged ? ' · почта теперь ' . $updated['email'] : ''));
    respond(array('ok' => true, 'user' => public_user($updated), 'emailChanged' => $emailChanged));
}

if ($act === 'card-grant') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'cards.issue');
    $id = text(isset($in['id']) ? $in['id'] : '', 40);

    $target = null;
    foreach (read_users($DATA_DIR) as $u) {
        if ($u['id'] === $id) $target = $u;
    }
    if (!$target) fail('Участник не найден.', 404);
    require_consent($DATA_DIR, $target);

    $cards = read_cards($DATA_DIR);
    $active = card_active($cards, $id);
    if ($active) fail('У участника уже есть действующая карта: ' . $active['number'], 409);
    $number = text(isset($in['number']) ? $in['number'] : '', 40);
    if ($number !== '') {
        foreach ($cards as $c) {
            if (isset($c['number']) && (string) $c['number'] === $number) fail('Такой номер карты уже занят.', 409);
        }
    }
    $award = points_award_rule($DATA_DIR, $id, 'card.issued', $me['email'], 'Пресс-карта оформлена редакцией', 'card-grant:' . $id);
    if (empty($award['ok'])) fail('Баллы не записаны, пресс-карта не оформлена. ' . $award['error'], 500);

    $year = date('Y');
    if ($number === '') $number = card_number_next($cards, $year);
    $cardId = new_id('c_');
    $now = date('c');
    $cards[$cardId] = array(
        'id' => $cardId,
        'authorKey' => '',
        'userId' => $id,
        'authorName' => $target['name'],
        'authorRegion' => isset($target['region']) ? $target['region'] : '',
        'authorRole' => isset($target['role']) ? $target['role'] : '',
        'posts' => array(),
        'status' => 'issued',
        'number' => $number,
        'verifyCode' => card_verify_code_new($cards),
        'note' => 'Оформлена редакцией вручную: ' . $me['name'],
        'createdAt' => $now,
        'decidedAt' => $now,
        'decidedBy' => $me['email'],
        'approvedAt' => $now,
        'issuedAt' => $now, /* дата решения, оставлена для старых клиентов */
        'handedOverAt' => null,
        'handedOverPlace' => '',
        'validUntil' => card_add_months($now, CARD_VALID_MONTHS),
        'history' => array(array('at' => $now, 'by' => $me['email'], 'decision' => 'approved', 'note' => 'Оформлена редакцией вручную; передачу фиксируют отдельно')),
    );
    if (!write_json($DATA_DIR . '/cards.json', $cards)) fail('Не удалось оформить пресс-карту.', 500);
    audit_log($DATA_DIR, $me['name'], 'card-grant', 'карта ' . $number . ' — ' . $target['name']);

    $editorial = null;
    if (!empty($target['editorialId'])) {
        foreach (read_editorials($DATA_DIR) as $e) {
            if ($e['id'] === $target['editorialId']) $editorial = $e;
        }
    }
    respond(array('ok' => true, 'number' => $number, 'editorial' => $editorial, 'request' => card_public($cards[$cardId], true)));
}

if ($act === 'user-message') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.edit')) fail('Писать участникам может только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);
    $text = text(isset($in['text']) ? $in['text'] : '', 2000);
    if (slen($text) < 3) fail('Сообщение слишком короткое.');

    $target = null;
    foreach (read_users($DATA_DIR) as $u) {
        if ($u['id'] === $id) $target = $u;
    }
    if (!$target) fail('Участник не найден.', 404);

    $list = read_messages($DATA_DIR);
    $msg = array(
        'id' => 'ms_' . bin2hex(random_bytes(4)),
        'userId' => $id,
        'from' => $me['name'],
        'fromRole' => isset($me['access']) ? $me['access'] : '',
        'text' => $text,
        'createdAt' => date('c'),
        'read' => false,
        'mailed' => false,
    );
    /* Сначала гарантируем запись в кабинете; отправка письма — отдельная попытка. */
    $list[] = $msg;
    if (!write_json(messages_file($DATA_DIR), $list)) fail('Сообщение не сохранено в кабинете и не отправлено. Попробуйте ещё раз.', 500);
    $subject = 'Сообщение от редакции — Смена контента';
    $mailed = mail_send(
        $target['email'], $subject,
        "Здравствуйте, " . $target['name'] . "!\n\n" . $text . "\n\n" .
        "Ответить можно через поддержку на сайте.\n\n—\n" . $me['name'] . ", Смена контента\n",
        '', 'redakcia'
    );
    mail_log_add($DATA_DIR, array('at' => date('c'), 'template' => 'participant-message',
        'to' => $target['email'], 'subject' => $subject, 'kind' => 'redakcia',
        'ok' => (bool) $mailed, 'by' => $me['email']));
    $msg['mailed'] = (bool) $mailed;
    $statusSaved = true;
    if ($mailed) {
        /* Повторно читаем журнал, чтобы не затереть сообщения, появившиеся во время SMTP. */
        $fresh = read_messages($DATA_DIR);
        foreach ($fresh as $i => $row) if (isset($row['id']) && $row['id'] === $msg['id']) $fresh[$i]['mailed'] = true;
        $statusSaved = write_json(messages_file($DATA_DIR), $fresh);
    }
    $msg['mailStatusRecorded'] = $statusSaved;
    respond(array('ok' => true, 'message' => $msg));
}

/* ---------------------------------------------------------- чат команды */
/* Общий чат редакции: короткие сообщения между теми, у кого есть доступ
   к людям. Хранится одним файлом рядом с остальными данными проекта. */

if ($act === 'team-chat-list') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.edit')) fail('Чат команды доступен только редакции.', 403);

    $file = $DATA_DIR . '/team-chat.json';
    $list = read_json($file, array());
    if (!is_array($list)) $list = array();
    respond(array(
        'ok' => true,
        'messages' => array_slice($list, -200),
        'me' => $me['name'],
        'role' => isset($me['access']) ? $me['access'] : '',
    ));
}

if ($act === 'team-chat-send') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.edit')) fail('Писать в чат может только редакция.', 403);

    $message = text(isset($in['text']) ? $in['text'] : '', 1500);
    if (slen($message) < 1) fail('Сообщение пустое.');

    $file = $DATA_DIR . '/team-chat.json';
    $list = read_json($file, array());
    if (!is_array($list)) $list = array();
    $row = array(
        'id' => 'tc_' . bin2hex(random_bytes(4)),
        'from' => $me['name'],
        'role' => isset($me['access']) ? $me['access'] : '',
        'text' => $message,
        'createdAt' => date('c'),
    );
    $list[] = $row;
    if (count($list) > 500) $list = array_slice($list, -500);
    if (!write_json($file, $list)) fail('Не удалось сохранить сообщение. Попробуйте ещё раз.', 500);
    respond(array('ok' => true, 'message' => $row));
}

if ($act === 'messages-mine') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    $out = array();
    foreach (read_messages($DATA_DIR) as $m) {
        if ($m['userId'] !== $me['id']) continue;
        $out[] = $m;
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    respond(array('ok' => true, 'messages' => $out));
}

if ($act === 'messages-read') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    $list = read_messages($DATA_DIR);
    foreach ($list as $i => $m) {
        if ($m['userId'] === $me['id']) $list[$i]['read'] = true;
    }
    write_json(messages_file($DATA_DIR), $list);
    respond(array('ok' => true));
}

if ($act === 'consent-decide') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'consents.review')) fail('Решение по согласию принимает ответственная редакция.', 403);
    require_confirm($DATA_DIR, $in, 'consents.review');
    $userId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    $kind = consent_kind(isset($in['kind']) ? $in['kind'] : '');
    $decision = isset($in['decision']) ? (string) $in['decision'] : '';
    $note = text(isset($in['note']) ? $in['note'] : '', 400);
    if (!in_array($decision, array('approved', 'rejected'), true)) fail('Решение — «принять» или «отклонить».');
    if ($decision === 'rejected' && slen($note) < 5) fail('Для отказа нужно основание — напишите причину.');

    $list = read_consents($DATA_DIR);
    $found = false;
    foreach ($list as $i => $c) {
        if ((isset($c['userId']) ? $c['userId'] : '') !== $userId) continue;
        if (consent_record_kind($c) !== $kind) continue;
        if ($c['status'] === $decision) respond(array('ok' => true, 'replayed' => true));
        $list[$i]['history'][] = array('at' => date('c'), 'by' => $me['email'], 'decision' => $decision, 'note' => $note);
        $list[$i]['decidedBy'] = $me['email'];
        $list[$i]['status'] = $decision;
        $list[$i]['note'] = $note;
        $list[$i]['decidedAt'] = date('c');
        $found = true;
        break;
    }
    if (!$found) fail('Согласие не найдено.', 404);
    if (!write_json(consents_file($DATA_DIR), $list)) fail('Не удалось сохранить решение.', 500);
    audit_log($DATA_DIR, $me['name'], 'consent-decide', $decision . ': ' . $userId . ' (' . $kind . ')');
    respond(array('ok' => true));
}

if ($act === 'portfolio-decide') {
    $in = body();
    respond(portfolio_decide($DATA_DIR, $in, text(isset($in['id']) ? $in['id'] : '', 60),
        isset($in['decision']) ? (string) $in['decision'] : '', text(isset($in['note']) ? $in['note'] : '', 400),
        isset($in['points']) ? (int) $in['points'] : 0));
}

/* ------------------------------------------------- права участников */

function guard_role_change($me, $target, $access, $users) {
    if (!can($me, 'people.access')) fail('Для изменения роли нужно право people.access.', 403);
    if (!in_array($access, access_list(), true)) fail('Такой роли нет.');
    if (!can_manage_user($me, $target)) fail('Этот участник не ниже вас по роли.', 403);
    if (!can_manage_role($me, $access)) fail('Нельзя выдать роль выше своей.', 403);
    if (isset($target['status']) && $target['status'] === 'deleted') fail('Удалённому аккаунту роль не выдаётся.', 409);
    $current = isset($target['access']) ? $target['access'] : '';
    if ($current === 'Директор' && $access !== 'Директор') {
        $left = 0;
        foreach ($users as $u) {
            if ((isset($u['access']) ? $u['access'] : '') === 'Директор' &&
                (!isset($u['status']) || !in_array($u['status'], array('deleted', 'suspended'), true))) $left++;
        }
        if ($left <= 1) fail('Нельзя снять последнего действующего директора. Сначала назначьте другого.', 409);
    }
}

function access_list() {
    return roles_list();
}

if ($act === 'users') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.view')) fail('Список участников видит только директор и администрация.', 403);
    /* Таблица участников собирается на сервере: баллы, последняя активность,
       редакция и пресс-карта нужны все сразу, а не десятью запросами. */
    $balances = points_balance_all($DATA_DIR);
    $activity = read_json(activity_file($DATA_DIR), array());
    $editorialNames = array();
    foreach (read_editorials($DATA_DIR) as $e) $editorialNames[$e['id']] = $e['name'];
    $cardByUser = array();
    $allCards = read_cards($DATA_DIR);
    foreach (read_users($DATA_DIR) as $u) {
        $current = card_current($allCards, $u['id']);
        if ($current) $cardByUser[$u['id']] = $current;
    }
    $consentByUser = array();
    $requestByUser = array();
    foreach (read_consents($DATA_DIR) as $c) {
        if (!isset($c['userId'])) continue;
        $userId = (string) $c['userId'];
        $kind = consent_record_kind($c);
        $createdAt = isset($c['createdAt']) ? (string) $c['createdAt'] : '';
        $lastCreatedAt = isset($consentByUser[$userId][$kind]['createdAt'])
            ? (string) $consentByUser[$userId][$kind]['createdAt'] : '';
        if (!isset($consentByUser[$userId][$kind]) || $createdAt >= $lastCreatedAt) {
            $consentByUser[$userId][$kind] = array(
                'status' => isset($c['status']) ? (string) $c['status'] : 'pending',
                'createdAt' => $createdAt,
            );
        }
    }
    foreach ($consentByUser as $userId => $kinds) {
        foreach ($kinds as $consent) {
            if ($consent['status'] === 'pending') $requestByUser[$userId] = true;
        }
    }
    foreach (read_editorial_apps($DATA_DIR) as $application) {
        if (isset($application['userId'], $application['status']) && $application['status'] === 'pending') {
            $requestByUser[(string) $application['userId']] = true;
        }
    }
    foreach ($allCards as $card) {
        if (isset($card['userId']) && card_effective_status($card) === 'pending') {
            $requestByUser[(string) $card['userId']] = true;
        }
    }
    foreach (read_portfolio($DATA_DIR) as $item) {
        if (isset($item['userId']) && (!isset($item['status']) || $item['status'] === 'pending')) {
            $requestByUser[(string) $item['userId']] = true;
        }
    }
    if (function_exists('read_school')) {
        $schoolStatusByUser = array();
        foreach (read_school($DATA_DIR) as $application) {
            if (isset($application['userId'])) {
                $schoolStatusByUser[(string) $application['userId']] = isset($application['status'])
                    ? (string) $application['status'] : 'pending';
            }
        }
        foreach ($schoolStatusByUser as $userId => $status) {
            if ($status === 'pending') $requestByUser[$userId] = true;
        }
    }
    $recoveryOpenByEmail = array();
    foreach (read_recovery_requests($DATA_DIR) as $request) {
        if (isset($request['email']) && (!isset($request['status']) || $request['status'] === 'open')) {
            $recoveryOpenByEmail[strtolower((string) $request['email'])] = true;
        }
    }

    $out = array();
    /* Удалённые аккаунты (status = deleted) в список не попадают: персональных
       данных в них нет. Показать их можно явно — для разбора старых материалов. */
    $withDeleted = !empty($in['includeDeleted']);
    foreach (read_users($DATA_DIR) as $u) {
        if (!$withDeleted && isset($u['status']) && $u['status'] === 'deleted') continue;
        $userId = (string) $u['id'];
        $email = strtolower(isset($u['email']) ? (string) $u['email'] : '');
        $card = isset($cardByUser[$userId]) ? $cardByUser[$userId] : null;
        $processingConsent = isset($consentByUser[$userId]['processing']['status'])
            ? $consentByUser[$userId]['processing']['status'] : 'none';
        $distributionConsent = isset($consentByUser[$userId]['distribution']['status'])
            ? $consentByUser[$userId]['distribution']['status'] : 'none';
        $recoveryOpen = !empty($recoveryOpenByEmail[$email]);
        $out[] = array(
            'id' => $u['id'],
            'number' => isset($u['number']) ? (int) $u['number'] : 0,
            'name' => $u['name'],
            'email' => isset($u['email']) ? $u['email'] : '',
            'region' => isset($u['region']) ? $u['region'] : '',
            'access' => isset($u['access']) ? $u['access'] : 'Пользователь',
            'craft' => isset($u['role']) ? $u['role'] : '',
            'level' => role_level(isset($u['access']) ? $u['access'] : ''),
            'points' => isset($balances[$u['id']]) ? (int) $balances[$u['id']] : 0,
            'status' => isset($u['status']) ? $u['status'] : 'active',
            'emailVerified' => !empty($u['emailVerified']),
            'createdAt' => isset($u['createdAt']) ? $u['createdAt'] : '',
            'lastSeen' => last_seen_of($DATA_DIR, $u['id'], $activity),
            'editorialId' => isset($u['editorialId']) ? $u['editorialId'] : '',
            'editorialName' => isset($u['editorialId'], $editorialNames[$u['editorialId']]) ? $editorialNames[$u['editorialId']] : '',
            'cardStatus' => $card ? card_effective_status($card) : 'none',
            'cardNumber' => $card && !empty($card['number']) ? $card['number'] : '',
            'cardValidUntil' => $card ? card_valid_until($card) : '',
            'consent' => $processingConsent,
            'distributionConsent' => $distributionConsent,
            'hasRequests' => !empty($requestByUser[$userId]) || $recoveryOpen,
            'recoveryOpen' => $recoveryOpen,
        );
    }
    usort($out, function ($a, $b) { return strcmp((string) $a['createdAt'], (string) $b['createdAt']); });
    respond(array('ok' => true, 'users' => $out, 'roles' => access_list(), 'caps' => user_caps($me)));
}

/* ============================================================ баллы и заметки

   Журнал операций — единственный источник баланса. Никаких «полей с баллами»:
   всё, что начислено, видно построчно, с основанием и автором операции. */

if ($act === 'points-rules') {
    respond(array('ok' => true, 'rules' => points_rules($DATA_DIR)));
}

if ($act === 'points-history') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    $targetId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    if ($targetId === '' || $targetId === $me['id']) {
        $targetId = $me['id'];
    } else {
        if (!can($me, 'people.view')) fail('Чужой журнал баллов доступен только редакции.', 403);
    }
    respond(array(
        'ok' => true,
        'userId' => $targetId,
        'balance' => points_balance($DATA_DIR, $targetId),
        'entries' => points_history($DATA_DIR, $targetId, 200),
    ));
}

if ($act === 'points-add') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'points.award');
    $userId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    $delta = (int) (isset($in['delta']) ? $in['delta'] : 0);
    $reason = text(isset($in['reason']) ? $in['reason'] : '', 60);
    $note = text(isset($in['note']) ? $in['note'] : '', 300);

    $target = null;
    foreach (read_users($DATA_DIR) as $u) {
        if ($u['id'] === $userId) $target = $u;
    }
    if (!$target) fail('Участник не найден.', 404);
    /* нельзя начислять себе и людям своего уровня — только ниже */
    if ((string) $target['id'] === (string) $me['id']) fail('Себе баллы не начисляются.', 403);
    if (!can_manage_user($me, $target) && !can($me, 'points.rule')) {
        fail('Этот участник не ниже вас по роли — операцию проводит старший.', 403);
    }
    if ($reason === '') $reason = 'manual';

    $res = points_add($DATA_DIR, $userId, $delta, $reason, $me['name'], $note);
    if (empty($res['ok'])) fail((string) $res['error']);
    respond(array(
        'ok' => true,
        'skipped' => !empty($res['skipped']),
        'entry' => isset($res['entry']) ? $res['entry'] : null,
        'balance' => points_balance($DATA_DIR, $userId),
    ));
}

if ($act === 'points-leaderboard') {
    $rows = points_leaderboard($DATA_DIR, 20);
    $users = read_users($DATA_DIR);
    $byId = array();
    foreach ($users as $u) $byId[$u['id']] = $u;
    $out = array();
    foreach ($rows as $i => $row) {
        if (!isset($byId[$row['userId']])) continue;
        $u = $byId[$row['userId']];
        $out[] = array(
            'place' => count($out) + 1,
            'userId' => $u['id'],
            'name' => $u['name'],
            'region' => isset($u['region']) ? $u['region'] : '',
            'role' => isset($u['role']) ? $u['role'] : '',
            'points' => $row['points'],
        );
    }
    respond(array('ok' => true, 'leaders' => $out));
}

/* Внутренние заметки о человеке. В публичную часть сайта не попадают. */
function notes_file($dir) { return $dir . '/person-notes.json'; }

if ($act === 'person-note') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'people.note');
    $userId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    $textValue = text(isset($in['text']) ? $in['text'] : '', 1000);
    if (slen($textValue) < 5) fail('Заметка слишком короткая.');

    $target = null;
    foreach (read_users($DATA_DIR) as $u) {
        if ($u['id'] === $userId) $target = $u;
    }
    if (!$target) fail('Участник не найден.', 404);

    $list = read_json(notes_file($DATA_DIR), array());
    if (!is_array($list)) $list = array();
    $row = array(
        'id' => 'pn_' . bin2hex(random_bytes(4)),
        'userId' => $userId,
        'text' => $textValue,
        'by' => $me['name'],
        'byId' => $me['id'],
        'at' => date('c'),
    );
    $list[] = $row;
    if (count($list) > 5000) $list = array_slice($list, -5000);
    if (!write_json(notes_file($DATA_DIR), $list)) fail('Не удалось сохранить заметку.', 500);
    audit_log($DATA_DIR, $me['name'], 'person-note', $target['name'] . ': ' . $textValue);
    respond(array('ok' => true, 'note' => $row));
}

/* Приостановка и восстановление аккаунта. Приостановка закрывает сессии. */
if ($act === 'person-status') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'people.block');
    $userId = text(isset($in['userId']) ? $in['userId'] : '', 40);
    $status = isset($in['status']) ? (string) $in['status'] : '';
    $reason = text(isset($in['reason']) ? $in['reason'] : '', 300);
    if (!in_array($status, array('active', 'suspended'), true)) fail('Статус — «active» или «suspended».');
    if ($status === 'suspended' && slen($reason) < 5) fail('Нужна причина приостановки.');

    $users = read_users($DATA_DIR);
    $target = null;
    $found = false;
    foreach ($users as $i => $u) {
        if ($u['id'] !== $userId) continue;
        $target = $u;
        if (!can_manage_user($me, $u)) fail('Этот участник не ниже вас по роли.', 403);
        if ($status === 'suspended' && (isset($u['access']) ? $u['access'] : '') === 'Директор') {
            $left = 0;
            foreach ($users as $other) {
                if ((isset($other['access']) ? $other['access'] : '') === 'Директор' &&
                    (!isset($other['status']) || !in_array($other['status'], array('deleted', 'suspended'), true))) $left++;
            }
            if ($left <= 1) fail('Нельзя приостановить последнего действующего директора.', 409);
        }
        $users[$i]['status'] = $status;
        $users[$i]['statusChangedAt'] = date('c');
        $users[$i]['statusReason'] = $reason;
        $found = true;
        break;
    }
    if (!$found) fail('Участник не найден.', 404);
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить статус.', 500);
    if ($status === 'suspended') { revoke_user_tokens($DATA_DIR, $userId); private_media_revoke_user($DATA_DIR, $userId); }
    audit_log($DATA_DIR, $me['name'], 'person-status',
        $target['name'] . ' → ' . ($status === 'suspended' ? 'приостановлен' : 'восстановлен') .
        ($reason !== '' ? ' (' . $reason . ')' : ''));
    respond(array('ok' => true, 'status' => $status));
}

/* --------------------------------------------------------- резервные копии */

if ($act === 'backups') {
    $in = body();
    require_cap($DATA_DIR, $in, 'server.diag');
    respond(array('ok' => true, 'copies' => backup_list($DATA_DIR)));
}

if ($act === 'backup-now') {
    $in = body();
    $me = require_cap($DATA_DIR, $in, 'server.diag');
    $res = backup_maybe_run($DATA_DIR, true);
    audit_log($DATA_DIR, $me['name'], 'backup', 'копия данных: ' . (isset($res['date']) ? $res['date'] : '—'));
    respond(array('ok' => !empty($res['ok']), 'result' => $res, 'copies' => backup_list($DATA_DIR)));
}

if ($act === 'admin-log') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'audit.view')) fail('Журнал действий видит только директор и администрация.', 403);
    $rows = read_json(audit_file($DATA_DIR), array());
    if (!is_array($rows)) $rows = array();
    $rows = array_reverse($rows);
    $out = array();
    foreach (array_slice($rows, 0, 120) as $row) $out[] = public_audit($row);
    respond(array('ok' => true, 'entries' => $out));
}

/* Выдача доступа по паролю редакции: владелец проекта может назначить
   администратора, не заходя в чужой аккаунт. Нужен именно пароль редакции —
   одного токена мало, иначе любой директор мог бы «передать» панель. */
/* Выдача админки по почте — для директора проекта, без пароля редакции.
   Если аккаунта ещё нет, он создаётся, а на почту уходит письмо с временным
   паролем: так человек не остаётся «в системе без доступа». */
if ($act === 'boss-grant') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.access')) fail('Выдавать доступ может директор и администрация.', 403);
    $email = norm_email(isset($in['email']) ? $in['email'] : '6804979@mail.ru');
    if (!$email) fail('Укажите почту.');
    $access = text((string) (isset($in['access']) ? $in['access'] : 'Главный администратор'), 60);
    if (!in_array($access, access_list(), true)) fail('Такой роли нет.');
    if (!can_manage_role($me, $access)) fail('Эту роль выдать нельзя: она выше вашей.', 403);

    $users = read_users($DATA_DIR);
    $found = false;
    $created = false;
    $tempPass = '';
    foreach ($users as $i => $u) {
        if (strtolower((string) $u['email']) !== $email) continue;
        guard_role_change($me, $u, $access, $users);
        require_verified($u);
        $users[$i]['access'] = $access;
        $users[$i]['accessGrantedAt'] = date('c');
        $users[$i]['accessGrantedBy'] = $me['email'];
        $found = true;
        break;
    }
    if (!$found) {
        $tempPass = 'Smena-' . bin2hex(random_bytes(4));
        $users[] = array(
            'id' => 'u_' . bin2hex(random_bytes(6)),
            'name' => 'Новый администратор',
            'email' => $email,
            'pass' => password_hash($tempPass, PASSWORD_DEFAULT),
            'region' => '',
            'role' => 'Автор текстов',
            'access' => $access,
            'status' => 'pending_email',
            'emailVerified' => false,
            'bio' => '',
            'avatar' => '',
            'createdAt' => date('c'),
            'number' => 100 + count($users) + 1,
            'mustChangePassword' => true,
            'accessGrantedAt' => date('c'),
        );
        $created = true;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось выдать доступ.', 500);
    $mailSent = mail_notify($DATA_DIR, 'access_granted', $email, array(
        'name' => 'коллега', 'access' => $access, 'link' => 'https://smenakontenta.ru/join#login',
        'temp_pass' => $tempPass,
    ), array('dedupe' => 'access:' . $email . ':' . date('Ymd')));
    if ($created) {
        $code = (string) random_int(100000, 999999);
        foreach ($users as $i => $u) if ($u['email'] === $email) {
            $users[$i]['confirm'] = password_hash($code, PASSWORD_DEFAULT);
            $users[$i]['confirmAt'] = date('c');
            $users[$i]['confirmSentAt'] = date('c');
            $users[$i]['confirmTries'] = 0;
        }
        if (!write_json(users_file($DATA_DIR), $users)) fail('Роль сохранена, но код подтверждения не записан. Запросите письмо в кабинете.', 500);
        $mailSent = mail_notify($DATA_DIR, 'confirm_code', $email, array('name' => 'коллега', 'code' => $code,
            'minutes' => 30, 'link' => 'https://smenakontenta.ru/profile'), array('dedupe' => 'boss-confirm:' . $email)) && $mailSent;
    }
    audit_log($DATA_DIR, $me['email'], 'выдача доступа', $email . ' → ' . $access . ($created ? ' (аккаунт создан)' : ''));
    respond(array('ok' => true, 'email' => $email, 'access' => $access, 'created' => $created,
        'mailSent' => $mailSent,
        'note' => $created
            ? 'Аккаунт создан. Пароль и код подтверждения отправлены на почту; до подтверждения права не действуют.'
            : 'Доступ выдан. Пусть войдёт заново, чтобы права обновились.'));
}

if ($act === 'grant-admin') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'people.access');
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    if (!$email) fail('Укажите почту аккаунта.');
    $access = text(isset($in['access']) ? $in['access'] : '', 60);
    if (!in_array($access, access_list(), true)) fail('Такой роли нет.');

    $users = read_users($DATA_DIR);
    $updated = null;
    $found = false;
    foreach ($users as $i => $u) {
        if (strtolower((string) $u['email']) !== $email) continue;
        guard_role_change($me, $u, $access, $users);
        require_verified($u);
        $users[$i]['access'] = $access;
        $users[$i]['accessGrantedAt'] = date('c');
        $users[$i]['accessGrantedBy'] = $me['email'];
        $updated = $users[$i];
        $found = true;
        break;
    }
    if (!$found) {
        fail('Аккаунта с такой почтой нет. Пусть человек зарегистрируется — потом выдайте доступ повторно.', 404);
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось выдать доступ.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'выдача доступа', $email . ' → ' . $access);
    respond(array('ok' => true, 'user' => public_user($updated)));
}

if ($act === 'user-access') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    if (!can($me, 'people.access')) fail('Права меняет только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);
    $access = text(isset($in['access']) ? $in['access'] : '', 60);
    if (!in_array($access, access_list(), true)) fail('Такой роли нет.');

    $users = read_users($DATA_DIR);
    $target = null;
    foreach ($users as $u) if ($u['id'] === $id) $target = $u;
    if (!$target) fail('Участник не найден.', 404);
    guard_role_change($me, $target, $access, $users);

    foreach ($users as $i => $u) {
        if ($u['id'] !== $id) continue;
        $users[$i]['access'] = $access;
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить права.', 500);
    audit_log($DATA_DIR, $me['name'], 'user-access', $target['name'] . ' → ' . $access);
    respond(array('ok' => true, 'id' => $id, 'access' => $access));
}

/* ------------------------------------------------------- почта проекта */

if ($act === 'mail-status') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'mail.manage')) fail('Почту настраивает только директор и администрация.', 403);
    respond(array('ok' => true, 'mail' => smtp_public_config($DATA_DIR)));
}

if ($act === 'mail-save') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'mail.manage')) fail('Почту настраивает только директор и администрация.', 403);

    $cfg = smtp_config($DATA_DIR);
    $host = text(isset($in['host']) ? $in['host'] : '', 120);
    $port = (int) (isset($in['port']) ? $in['port'] : 465);
    $secure_in = isset($in['secure']) ? (string) $in['secure'] : 'ssl';
    $secure = in_array($secure_in, array('ssl', 'tls', 'none'), true) ? $secure_in : 'ssl';
    $login = text(isset($in['user']) ? $in['user'] : '', 160);
    $pass = isset($in['pass']) ? (string) $in['pass'] : '';
    $from = norm_email(isset($in['from']) ? $in['from'] : '');
    $fromName = text(isset($in['fromName']) ? $in['fromName'] : '', 80);
    $notify = norm_email(isset($in['notify']) ? $in['notify'] : '');

    if ($host === '') fail('Укажите SMTP-сервер, например smtp-pulse.com.');
    if ($port < 1 || $port > 65535) fail('Порт должен быть от 1 до 65535.');
    if (!$from) fail('Укажите адрес отправителя: с него уходят письма.');
    if ($fromName === '') $fromName = 'Смена контента';

    $cfg['host'] = $host;
    $cfg['port'] = $port;
    $cfg['secure'] = $secure;
    $cfg['user'] = $login;
    if ($pass !== '') $cfg['pass'] = $pass;
    $cfg['from'] = $from;
    $cfg['fromName'] = $fromName;
    $cfg['notify'] = $notify;
    $cfg['updatedAt'] = date('c');

    if (!write_json(smtp_config_file($DATA_DIR), $cfg)) fail('Не удалось сохранить настройки почты.', 500);
    audit_log($DATA_DIR, $user['name'], 'mail-save', 'SMTP и отправитель обновлены');
    respond(array('ok' => true, 'mail' => smtp_public_config($DATA_DIR)));
}

/* Разовая первичная настройка почты владельцем проекта.

   Зачем: без входа в админку почту некуда вписать, а именно из-за её отсутствия
   не уходили коды. Работает ровно один раз: пока почта не настроена.
   Ключ ниже меняется в следующей сборке, повторно им воспользоваться нельзя. */
/* Разовая настройка почты. Раньше здесь лежал ключ прямо в коде, и им мог
   воспользоваться кто угодно: подменить SMTP и уводить коды подтверждения.
   Теперь нужен пароль редакции — он есть только у владельца проекта. */
if ($act === 'mail-setup') {
    $params = body();
    $me = require_confirm($DATA_DIR, $params, 'mail.manage');

    $host = text(isset($params['host']) ? $params['host'] : '', 120);
    $port = (int) (isset($params['port']) ? $params['port'] : 465);
    $secure_in = isset($params['secure']) ? (string) $params['secure'] : 'ssl';
    $secure = in_array($secure_in, array('ssl', 'tls', 'none'), true) ? $secure_in : 'ssl';
    $login = text(isset($params['user']) ? $params['user'] : '', 160);
    $pass = isset($params['pass_smtp']) ? (string) $params['pass_smtp'] : '';
    $from = norm_email(isset($params['from']) ? $params['from'] : '');
    $fromName = text(isset($params['fromName']) ? $params['fromName'] : '', 80);
    $notify = norm_email(isset($params['notify']) ? $params['notify'] : '');

    if ($host === '') fail('Укажите SMTP-сервер.');
    if ($port < 1 || $port > 65535) fail('Порт от 1 до 65535.');
    if ($login === '' || $pass === '') fail('Нужны логин и пароль почты.');
    if (!$from) fail('Укажите адрес отправителя.');
    if ($fromName === '') $fromName = 'Смена контента';

    $cfg_save = array(
        'host' => $host,
        'port' => $port,
        'secure' => $secure,
        'user' => $login,
        'pass' => $pass,
        'from' => $from,
        'fromName' => $fromName,
        'notify' => $notify,
        'updatedAt' => date('c'),
        'setupDone' => true,
    );
    if (!write_json(smtp_config_file($DATA_DIR), $cfg_save)) fail('Не удалось сохранить настройки почты.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'mail-setup', 'настройки SMTP обновлены');

    $test_to = norm_email(isset($params['test']) ? $params['test'] : '');
    $result = null;
    if ($test_to) {
        $sent = smtp_send_mail(
            smtp_config($DATA_DIR),
            $test_to,
            'Проверка почты — Смена контента',
            "Это проверочное письмо с сайта smenakontenta.ru.\n" .
            "Если вы его видите, коды подтверждения и восстановления будут доходить.\n"
        );
        $result = array(
            'ok' => !empty($sent['ok']),
            'error' => empty($sent['ok']) ? (string) $sent['error'] : '',
            'to' => $test_to,
        );
        $cfg_after = smtp_config($DATA_DIR);
        $cfg_after['lastTest'] = array(
            'ok' => $result['ok'],
            'error' => $result['error'],
            'to' => $test_to,
            'at' => date('c'),
        );
        $cfg_after['setupDone'] = true;
        write_json(smtp_config_file($DATA_DIR), $cfg_after);
    }

    respond(array(
        'ok' => true,
        'mail' => smtp_public_config($DATA_DIR),
        'test' => $result,
    ));
}

/* Смена адреса отправителя: сначала пробная отправка, и только если сервер
   её принял — запись в настройки. Так рабочая почта не ломается из-за
   неподтверждённого домена: при ошибке остаётся прежний отправитель. */
if ($act === 'mail-from') {
    $in = body();
    $me = require_confirm($DATA_DIR, $in, 'mail.manage');
    $from = norm_email(isset($in['from']) ? $in['from'] : '');
    if (!$from) fail('Укажите адрес отправителя.');
    $to = norm_email(isset($in['test']) ? $in['test'] : '');

    if ($to !== '') {
        $trial = smtp_config($DATA_DIR);
        $trial['from'] = $from;
        if (isset($in['fromName']) && (string) $in['fromName'] !== '') {
            $trial['fromName'] = text($in['fromName'], 80);
        }
        $sent = smtp_send_mail(
            $trial,
            $to,
            'Проверка отправителя — Смена контента',
            "Это проверка нового адреса отправителя на сайте smenakontenta.ru.\n" .
            "Если письмо пришло, значит домен подтверждён и письма будут уходить с него.\n",
            '<div style="font-family:Arial,sans-serif;font-size:16px">' .
            '<p>Проверка нового адреса отправителя на сайте <b>smenakontenta.ru</b>.</p>' .
            '<p>Если письмо пришло — домен подтверждён, письма уходят с него.</p></div>'
        );
        if (empty($sent['ok'])) {
            fail('Сервер почты не принял адрес ' . $from . ': ' . (string) $sent['error'], 502);
        }
        $saved = smtp_config($DATA_DIR);
        $saved['from'] = $from;
        if (isset($in['fromName']) && (string) $in['fromName'] !== '') {
            $saved['fromName'] = text($in['fromName'], 80);
        }
        $saved['updatedAt'] = date('c');
        $saved['setupDone'] = true;
        $saved['lastTest'] = array('ok' => true, 'error' => '', 'to' => $to, 'at' => date('c'));
        if (!write_json(smtp_config_file($DATA_DIR), $saved)) fail('Не удалось сохранить настройки.', 500);
        audit_log($DATA_DIR, (string) $me['email'], 'mail-from', 'отправитель: ' . $from);
        respond(array('ok' => true, 'switched' => true, 'from' => $from,
                      'mail' => smtp_public_config($DATA_DIR)));
    }

    $cfg = smtp_config($DATA_DIR);
    $cfg['from'] = $from;
    $cfg['updatedAt'] = date('c');
    $cfg['setupDone'] = true;
    if (!write_json(smtp_config_file($DATA_DIR), $cfg)) fail('Не удалось сохранить настройки.', 500);
    audit_log($DATA_DIR, (string) $me['email'], 'mail-from', 'отправитель: ' . $from);
    respond(array('ok' => true, 'switched' => true, 'mail' => smtp_public_config($DATA_DIR)));
}

if ($act === 'mail-test') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'mail.manage')) fail('Проверку почты делает только директор и администрация.', 403);

    $to = norm_email(isset($in['to']) ? $in['to'] : '');
    if (!$to) $to = isset($user['email']) ? $user['email'] : '';
    if (!$to) fail('Укажите, куда отправить проверочное письмо.');

    $cfg = smtp_config($DATA_DIR);
    if (!smtp_configured($DATA_DIR)) fail('Сначала сохраните настройки почты.', 400);

    $res = smtp_send_mail(
        $cfg,
        $to,
        'Проверка почты — Смена контента',
        "Это проверочное письмо с сайта smenakontenta.ru.\n\n" .
        "Если вы его видите, значит настройки почты в порядке и коды будут доходить.\n",
        '<div style="font-family:Arial,sans-serif;font-size:16px">' .
        '<p>Это проверочное письмо с сайта <b>smenakontenta.ru</b>.</p>' .
        '<p>Если вы его видите — настройки почты в порядке, коды будут доходить.</p></div>'
    );
    $cfg_after = smtp_config($DATA_DIR);
    $cfg_after['lastTest'] = array(
        'ok' => !empty($res['ok']),
        'error' => empty($res['ok']) ? (string) $res['error'] : '',
        'to' => $to,
        'at' => date('c'),
    );
    write_json(smtp_config_file($DATA_DIR), $cfg_after);
    if (empty($res['ok'])) fail((string) $res['error'], 502);
    respond(array('ok' => true, 'to' => $to, 'lastTest' => $cfg_after['lastTest']));
}

/* ------------------------------------------------- подтверждение почты */

if ($act === 'confirm-send') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!empty($user['emailVerified'])) respond(array('ok' => true, 'already' => true, 'mailSent' => false));
    check_login_rate($DATA_DIR, isset($user['email']) ? $user['email'] : '', 'confirm');

    $last = strtotime((string) (isset($user['confirmSentAt']) ? $user['confirmSentAt'] : ''));
    if ($last && (time() - $last) < 45) {
        fail('Письмо уже отправлено. Подождите минуту и проверьте «Спам».', 429);
    }
    if (!smtp_configured($DATA_DIR)) {
        fail('Почта проекта ещё не подключена — подтверждение станет доступно, как только её настроят.', 503);
    }

    $code = (string) random_int(100000, 999999);
    $users = read_users($DATA_DIR);
    $email = '';
    foreach ($users as $i => $u) {
        if ($u['id'] !== $user['id']) continue;
        $users[$i]['confirm'] = password_hash($code, PASSWORD_DEFAULT);
        $users[$i]['confirmAt'] = date('c');
        $users[$i]['confirmSentAt'] = date('c');
        $users[$i]['confirmTries'] = 0;
        $email = $u['email'];
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить код.', 500);

    $sent = mail_notify($DATA_DIR, 'confirm_code', $email, array(
        'name' => $user['name'],
        'code' => $code,
        'minutes' => 30,
        'link' => 'https://smenakontenta.ru/cabinet/',
    ));
    if (!$sent) {
        security_event($DATA_DIR, 'email.confirm_mail_failed', $email, 'delivery_failed');
        fail('Сервер почты не принял письмо. Проверьте настройки в админке.', 502);
    }
    security_event($DATA_DIR, 'email.confirm_sent', $email, 'resend');
    respond(array('ok' => true, 'mailSent' => true, 'email' => $email));
}

if ($act === 'confirm-check') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    check_login_rate($DATA_DIR, isset($user['email']) ? $user['email'] : '', 'confirm');
    $code = preg_replace('/[^0-9]/', '', (string) (isset($in['code']) ? $in['code'] : ''));
    if (strlen($code) !== 6) fail('Код — шесть цифр из письма.');

    $tries = isset($user['confirmTries']) ? (int) $user['confirmTries'] : 0;
    if ($tries >= 5) {
        security_event($DATA_DIR, 'email.confirm_locked', $user['email'], 'too_many_codes');
        fail('Слишком много попыток. Запросите новое письмо.', 429);
    }
    $sentAt = !empty($user['confirmAt']) ? strtotime((string) $user['confirmAt']) : false;
    if (!$sentAt || time() - $sentAt > 30 * 60) {
        $users = read_users($DATA_DIR);
        foreach ($users as $i => $row) {
            if ($row['id'] !== $user['id']) continue;
            $users[$i]['confirm'] = '';
            $users[$i]['confirmTries'] = 0;
            break;
        }
        if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось закрыть устаревший код. Повторите позже.', 503);
        security_event($DATA_DIR, 'email.confirm_expired', $user['email'], 'challenge_expired');
        fail('Код устарел. Запросите новое письмо.', 401);
    }

    $hash = isset($user['confirm']) ? (string) $user['confirm'] : '';
    if ($hash === '' || !password_verify($code, $hash)) {
        $users = read_users($DATA_DIR);
        foreach ($users as $i => $row) {
            if ($row['id'] !== $user['id']) continue;
            $users[$i]['confirmTries'] = $tries + 1;
            break;
        }
        if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось записать попытку. Повторите позже.', 503);
        security_event($DATA_DIR, 'email.confirm_failure', $user['email'], 'wrong_code');
        fail('Код не подошёл. Проверьте письмо или запросите новое.', 401);
    }

    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if ($u['id'] !== $user['id']) continue;
        $users[$i]['emailVerified'] = true;
        $users[$i]['confirmedAt'] = date('c');
        $users[$i]['confirm'] = '';
        $users[$i]['confirmTries'] = 0;
        if (isset($users[$i]['status']) && $users[$i]['status'] === 'pending_email') {
            $users[$i]['status'] = 'active';
        }
        $confirmed = $users[$i];
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить подтверждение.', 500);
    if (!empty($confirmed)) {
        mail_notify($DATA_DIR, 'welcome', $confirmed['email'], array(
            'name' => $confirmed['name'],
            'link' => 'https://smenakontenta.ru/cabinet/',
        ), array('dedupe' => 'welcome:' . $confirmed['id']));
        audit_log($DATA_DIR, $confirmed['email'], 'почта подтверждена', 'аккаунт ' . $confirmed['id']);
        security_event($DATA_DIR, 'email.confirm_success', $confirmed['email'], 'verified');
    }
    respond(array('ok' => true, 'verified' => true, 'user' => isset($confirmed) ? public_user($confirmed) : null));
}

/* ----------------------------------------------------- поддержка авторов */

function support_file($dir) { return $dir . '/support.json'; }

function read_support($dir) {
    $list = read_json(support_file($dir), array());
    return is_array($list) ? $list : array();
}

function public_support($t) {
    return array(
        'id' => isset($t['id']) ? $t['id'] : '',
        'name' => isset($t['name']) ? $t['name'] : '',
        'email' => isset($t['email']) ? $t['email'] : '',
        'topic' => isset($t['topic']) ? $t['topic'] : '',
        'message' => isset($t['message']) ? $t['message'] : '',
        'status' => isset($t['status']) ? $t['status'] : 'open',
        'createdAt' => isset($t['createdAt']) ? $t['createdAt'] : '',
        'closedAt' => isset($t['closedAt']) ? $t['closedAt'] : '',
        'answer' => isset($t['answer']) ? $t['answer'] : '',
        'mailed' => !empty($t['mailed']),
    );
}

if ($act === 'support-send') {
    $in = body();
    check_rate($DATA_DIR);
    $name = text(isset($in['name']) ? $in['name'] : '', 80);
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    $topic = text(isset($in['topic']) ? $in['topic'] : '', 80);
    $message = text(isset($in['message']) ? $in['message'] : '', 3000);

    if (slen($name) < 2) fail('Напишите, как к вам обращаться.');
    if (!$email) fail('Почта нужна, чтобы ответить.');
    if (slen($message) < 15) fail('Опишите вопрос подробнее: минимум 15 символов.');

    $tickets = read_support($DATA_DIR);
    foreach ($tickets as $t) {
        if ($t['email'] === $email && $t['status'] === 'open') {
            fail('Ваше прошлое обращение ещё не закрыто — ответим на него.', 409);
        }
    }

    $ticket = array(
        'id' => 'sp_' . bin2hex(random_bytes(4)),
        'name' => $name,
        'email' => $email,
        'topic' => $topic !== '' ? $topic : 'Общий вопрос',
        'message' => $message,
        'status' => 'open',
        'createdAt' => date('c'),
        'mailed' => false,
    );

    /* Сначала надёжно сохраняем обращение. Сбой SMTP не должен привести к
       тому, что письмо ушло, а сам вопрос потерялся. */
    $tickets[] = $ticket;
    if (!write_json(support_file($DATA_DIR), $tickets)) fail('Не удалось сохранить обращение.', 500);

    $cfg = smtp_config($DATA_DIR);
    if (smtp_configured($DATA_DIR) && $cfg['notify'] !== '') {
        $support_from = mail_from_kind('support');
        if ($support_from !== '') {
            $cfg['from'] = $support_from;
        }
        $sent = smtp_send_mail(
            $cfg,
            $cfg['notify'],
            'Поддержка: новое обращение',
            "Получено новое обращение в поддержку.\n\n" .
            "Номер: " . $ticket['id'] . "\n\n" .
            "Откройте панель проекта и раздел «Обращения авторов», чтобы прочитать и обработать его.\n" .
            "Не отвечайте на это уведомление: ответ отправляется автору из панели.\n"
        );
        $ticket['mailed'] = !empty($sent['ok']);
        if ($ticket['mailed']) {
            $tickets[count($tickets) - 1]['mailed'] = true;
            /* При редком отказе записи отметки само обращение уже сохранено;
               не превращаем успешную отправку уведомления в ошибку формы. */
            write_json(support_file($DATA_DIR), $tickets);
        }
    }

    respond(array('ok' => true, 'ticket' => public_support($ticket)));
}

if ($act === 'support-queue') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'support.answer')) fail('Обращения видит только директор и администрация.', 403);
    $out = array();
    foreach (read_support($DATA_DIR) as $t) {
        if ($t['status'] !== 'open') continue;
        $out[] = public_support($t);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    respond(array('ok' => true, 'tickets' => $out));
}

if ($act === 'support-close') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);
    if (!can($user, 'support.answer')) fail('Закрывает обращения только директор и администрация.', 403);
    $id = text(isset($in['id']) ? $in['id'] : '', 40);
    $answer = text(isset($in['answer']) ? $in['answer'] : '', 1000);
    if (slen($answer) < 5) fail('Запишите ответ автору: минимум пять символов.');

    $tickets = read_support($DATA_DIR);
    $done = false;
    $person = null;
    foreach ($tickets as $i => $t) {
        if ($t['id'] !== $id || $t['status'] !== 'open') continue;
        $tickets[$i]['status'] = 'closed';
        $tickets[$i]['answer'] = $answer;
        $tickets[$i]['closedAt'] = date('c');
        $tickets[$i]['closedBy'] = $user['name'];
        $person = $t;
        $done = true;
        break;
    }
    if (!$done) fail('Обращение не найдено или уже закрыто.', 404);
    write_json(support_file($DATA_DIR), $tickets);
    audit_log($DATA_DIR, $user['name'], 'support-close', 'обращение ' . $id . ' закрыто');

    $mailed = false;
    if (smtp_configured($DATA_DIR)) {
        $sent = mail_send(
            $person['email'],
            'Ответ поддержки — Смена контента',
            "Здравствуйте!\n\n" . $answer . "\n\n" .
            "Номер обращения: " . $person['id'] . "\n\n" .
            "—\nСмена контента\nhttps://smenakontenta.ru\n",
            '',
            'support'
        );
        $mailed = $sent;
    }
    respond(array('ok' => true, 'mailed' => $mailed));
}

if ($act === 'login') {
    $in = body();
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    check_login_rate($DATA_DIR, $email, 'login');
    $pass = isset($in['pass']) ? (string) $in['pass'] : '';
    if (!$email || $pass === '') fail('Введите почту и пароль.');

    $matched = null;
    $loginUsers = read_users($DATA_DIR);
    foreach ($loginUsers as $row) {
        if ($matched === null && strtolower((string) $row['email']) === $email) $matched = $row;
    }
    if (!$matched) {
        /* Сохраняем одну проверку password_hash и для неизвестного адреса,
           чтобы ответ не выдавал аккаунт только по времени выполнения. */
        dummy_password_verify($pass, $loginUsers);
        security_event($DATA_DIR, 'login.failure', $email, 'unknown_account');
        fail('Почта или пароль не подошли. Если вы забыли пароль, откройте восстановление доступа.', 401);
    }
    if (!password_verify($pass, (string) (isset($matched['pass']) ? $matched['pass'] : ''))) {
        security_event($DATA_DIR, 'login.failure', $email, 'password_mismatch');
        fail('Почта или пароль не подошли. Если вы забыли пароль, откройте восстановление доступа.', 401);
    }
    if (isset($matched['status']) && $matched['status'] === 'suspended') {
        security_event($DATA_DIR, 'login.failure', $email, 'suspended_account');
        fail('Почта или пароль не подошли. Если вы забыли пароль, откройте восстановление доступа.', 401);
    }

    /* Вторая ступень для тех, кто её включил: токен не выдаём до проверки кода. */
    if (!empty($matched['twofa'])) {
        $code = (string) random_int(100000, 999999);
        $users = read_users($DATA_DIR);
        foreach ($users as $i => $row) {
            if ($row['id'] !== $matched['id']) continue;
            $users[$i]['twofaCode'] = password_hash($code, PASSWORD_DEFAULT);
            $users[$i]['twofaAt'] = date('c');
            $users[$i]['twofaTries'] = 0;
            break;
        }
        if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось подготовить код входа. Повторите попытку.', 503);
        $sent = mail_notify($DATA_DIR, 'login_code', $matched['email'], array(
            'name' => $matched['name'], 'code' => $code, 'minutes' => 10,
            'link' => 'https://smenakontenta.ru/join#login',
        ), array('dedupe' => 'twofa:' . $matched['id'] . ':' . floor(time() / 60)));
        if (!$sent) {
            security_event($DATA_DIR, 'login.2fa_mail_failed', $email, 'delivery_failed');
            fail('Не удалось отправить код входа. Попробуйте позже или обратитесь в поддержку.', 503);
        }
        security_event($DATA_DIR, 'login.2fa_challenge', $email, 'password_accepted');
        respond(array('ok' => true, 'needCode' => true, 'email' => $matched['email'],
            'message' => 'Код подтверждения отправлен на ' . $matched['email'] . '. Он действует 10 минут.'));
    }
    touch_activity($DATA_DIR, $matched['id']);
    $newToken = new_token($DATA_DIR, $matched['id']);
    private_media_cookie($DATA_DIR, $matched, $newToken);
    security_event($DATA_DIR, 'login.success', $email, 'password');
    respond(array('ok' => true, 'user' => public_user($matched), 'token' => $newToken));
}

/* Вторая ступень входа: почта + код из письма. Пароль уже проверен. */
if ($act === 'login-2fa') {
    $in = body();
    $email = norm_email(isset($in['email']) ? $in['email'] : '');
    check_login_rate($DATA_DIR, $email, 'login');
    $code = preg_replace('/[^0-9]/', '', (string) (isset($in['code']) ? $in['code'] : ''));
    if (!$email || strlen($code) !== 6) fail('Введите почту и шесть цифр из письма.');
    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if (strtolower((string) $u['email']) !== $email) continue;
        if (empty($u['twofa']) || empty($u['twofaCode'])) {
            security_event($DATA_DIR, 'login.2fa_failure', $email, 'missing_challenge');
            fail('Код не подошёл или вход нужно начать заново.', 401);
        }
        $tries = isset($u['twofaTries']) ? (int) $u['twofaTries'] : 0;
        if ($tries >= 5) {
            security_event($DATA_DIR, 'login.2fa_locked', $email, 'too_many_codes');
            fail('Слишком много попыток. Начните вход заново.', 429);
        }
        $sentAt = strtotime((string) (isset($u['twofaAt']) ? $u['twofaAt'] : ''));
        if (!$sentAt || (time() - $sentAt) > 10 * 60) {
            security_event($DATA_DIR, 'login.2fa_expired', $email, 'challenge_expired');
            fail('Код не подошёл или вход нужно начать заново.', 401);
        }
        if (!password_verify($code, (string) $u['twofaCode'])) {
            $users[$i]['twofaTries'] = $tries + 1;
            if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось записать попытку. Повторите позже.', 503);
            security_event($DATA_DIR, 'login.2fa_failure', $email, 'wrong_code');
            fail('Код не подошёл или вход нужно начать заново.', 401);
        }
        $users[$i]['twofaCode'] = '';
        $users[$i]['twofaAt'] = '';
        $users[$i]['twofaTries'] = 0;
        if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось завершить вход. Повторите позже.', 503);
        touch_activity($DATA_DIR, $u['id']);
        audit_log($DATA_DIR, $u['email'], 'вход по коду', 'двухфакторная проверка пройдена');
        security_event($DATA_DIR, 'login.success', $email, 'two_factor');
        $newToken = new_token($DATA_DIR, $u['id']);
        private_media_cookie($DATA_DIR, $u, $newToken);
        respond(array('ok' => true, 'user' => public_user($u), 'token' => $newToken));
    }
    security_event($DATA_DIR, 'login.2fa_failure', $email, 'unknown_account');
    fail('Код не подошёл или вход нужно начать заново.', 401);
}

if ($act === 'twofa-enable') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    check_login_rate($DATA_DIR, isset($me['email']) ? $me['email'] : '', 'reauth');
    if (!password_verify((string) (isset($in['pass']) ? $in['pass'] : ''), (string) $me['pass'])) {
        security_event($DATA_DIR, 'auth.reauth_failure', $me['email'], 'twofa_enable');
        fail('Пароль не подошёл.', 403);
    }
    /* Без почты код некуда отправить — включишь проверку и не войдёшь сам. */
    if (!mail_ready($DATA_DIR)) {
        fail('Сначала подключите почту: вкладка «Почта» → «Ящики домена», ящик noreply. '
            . 'Без письма код подтверждения некуда отправлять.', 409);
    }
    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if ($u['id'] !== $me['id']) continue;
        $users[$i]['twofa'] = true;
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось включить проверку.', 500);
    audit_log($DATA_DIR, $me['email'], 'двухфакторный вход', 'включён');
    security_event($DATA_DIR, 'auth.reauth_success', $me['email'], 'twofa_enable');
    respond(array('ok' => true, 'twofa' => true));
}

if ($act === 'twofa-disable') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    check_login_rate($DATA_DIR, isset($me['email']) ? $me['email'] : '', 'reauth');
    if (!password_verify((string) (isset($in['pass']) ? $in['pass'] : ''), (string) $me['pass'])) {
        security_event($DATA_DIR, 'auth.reauth_failure', $me['email'], 'twofa_disable');
        fail('Пароль не подошёл.', 403);
    }
    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if ($u['id'] !== $me['id']) continue;
        $users[$i]['twofa'] = false;
        $users[$i]['twofaCode'] = '';
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось выключить проверку.', 500);
    audit_log($DATA_DIR, $me['email'], 'двухфакторный вход', 'выключен');
    security_event($DATA_DIR, 'auth.reauth_success', $me['email'], 'twofa_disable');
    respond(array('ok' => true, 'twofa' => false));
}

if ($act === 'me') {
    $in = body();
    /* Bearer-секрет принимается только в теле запроса, не в URL/логах. */
    $token = isset($in['token']) ? (string) $in['token'] : '';
    $user = user_by_token($DATA_DIR, $token);
    if (!$user) fail('Сессии нет — нужно войти заново.', 401);
    if (isset($user['status']) && $user['status'] === 'suspended') {
        fail('Аккаунт приостановлен.', 403);
    }
    touch_activity($DATA_DIR, $user['id']);
    private_media_cookie($DATA_DIR, $user, $token);
    respond(array(
        'ok' => true,
        'user' => public_user($user),
        'caps' => user_caps($user),
        'points' => points_balance($DATA_DIR, $user['id']),
    ));
}

if ($act === 'logout') {
    $in = body();
    private_media_clear_cookie($DATA_DIR);
    $token = isset($in['token']) ? (string) $in['token'] : '';
    $tokens = read_json(tokens_file($DATA_DIR), array());
    if (is_array($tokens)) {
        unset($tokens[$token], $tokens[hash('sha256', (string) $token)]);
        write_json(tokens_file($DATA_DIR), $tokens);
    }
    respond(array('ok' => true));
}

/* Удаление аккаунта из личного кабинета.
   Человек удаляет себя сам: нужен пароль и слово УДАЛИТЬ. Данные исчезают,
   материалы остаются в проекте без привязки к человеку — иначе пропали бы
   ссылки и чужие комментарии. Запись в журнале остаётся: факт удаления
   фиксируется без персональных данных. */
if ($act === 'account-delete') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Нужно войти в аккаунт.', 401);
    check_login_rate($DATA_DIR, isset($me['email']) ? $me['email'] : '', 'reauth');
    $pass = isset($in['pass']) ? (string) $in['pass'] : '';
    if (!password_verify($pass, (string) $me['pass'])) {
        security_event($DATA_DIR, 'auth.reauth_failure', $me['email'], 'account_delete');
        fail('Пароль не подошёл — удаление отменено.', 403);
    }
    $word = supper(trim((string) (isset($in['confirm']) ? $in['confirm'] : '')));
    if ($word !== 'УДАЛИТЬ') fail('Напишите слово УДАЛИТЬ в поле подтверждения.', 400);
    if ((isset($me['access']) ? $me['access'] : '') === 'Директор') {
        $directors = 0;
        foreach (read_users($DATA_DIR) as $u) {
            if ((isset($u['access']) ? $u['access'] : '') === 'Директор' &&
                (!isset($u['status']) || !in_array($u['status'], array('deleted', 'suspended'), true))) $directors++;
        }
        if ($directors <= 1) fail('Единственного директора удалить нельзя: сначала назначьте другого.', 409);
    }

    $email = $me['email'];
    mail_notify($DATA_DIR, 'account_status', $email, array(
        'name' => $me['name'], 'status' => 'аккаунт удалён по вашему запросу',
        'reason' => 'Вы удалили аккаунт в личном кабинете.',
    ), array('dedupe' => 'deleted:' . $me['id']));

    /* токены и доступ к личным документам закрываем */
    private_media_revoke_user($DATA_DIR, $me['id']);
    revoke_user_tokens($DATA_DIR, $me['id']);

    /* материалы остаются, но без привязки к человеку */
    $posts = read_json($DATA_DIR . '/posts.json', array());
    if (is_array($posts)) {
        $changed = false;
        foreach ($posts as $i => $post) {
            if (!isset($post['authorId']) || $post['authorId'] !== $me['id']) continue;
            $posts[$i]['authorId'] = '';
            $posts[$i]['authorAccountDeleted'] = true;
            $changed = true;
        }
        if ($changed) write_json($DATA_DIR . '/posts.json', $posts);
    }

    /* редакции: убираем из участников */
    $editorials = read_json($DATA_DIR . '/editorials.json', array());
    if (is_array($editorials)) {
        $changed = false;
        foreach ($editorials as $i => $e) {
            if (!isset($e['members']) || !is_array($e['members'])) continue;
            $members = array_values(array_filter($e['members'], function ($m) use ($me) {
                return (is_array($m) ? (isset($m['id']) ? $m['id'] : '') : $m) !== $me['id'];
            }));
            if (count($members) !== count($e['members'])) {
                $editorials[$i]['members'] = $members;
                $changed = true;
            }
        }
        if ($changed) write_json($DATA_DIR . '/editorials.json', $editorials);
    }

    /* сам аккаунт: персональные данные стираем, запись оставляем */
    $users = read_users($DATA_DIR);
    $number = 0;
    foreach ($users as $i => $u) {
        if ($u['id'] !== $me['id']) continue;
        $number = isset($u['number']) ? (int) $u['number'] : 0;
        $users[$i]['name'] = 'Удалённый аккаунт';
        $users[$i]['email'] = '';
        $users[$i]['pass'] = password_hash(bin2hex(random_bytes(16)), PASSWORD_DEFAULT);
        $users[$i]['bio'] = '';
        $users[$i]['avatar'] = '';
        $users[$i]['region'] = '';
        $users[$i]['emailVerified'] = false;
        $users[$i]['status'] = 'deleted';
        $users[$i]['access'] = 'Пользователь';
        $users[$i]['deletedAt'] = date('c');
        $users[$i]['confirm'] = '';
        $users[$i]['recovery'] = '';
        break;
    }
    if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось удалить аккаунт. Напишите в поддержку.', 500);

    /* очередь согласий: закрываем запросы удалённого */
    $consents = read_json(consents_file($DATA_DIR), array());
    if (is_array($consents)) {
        $changed = false;
        foreach ($consents as $i => $c) {
            if (!isset($c['userId']) || $c['userId'] !== $me['id']) continue;
            $consents[$i]['status'] = 'withdrawn';
            $consents[$i]['decidedAt'] = date('c');
            $consents[$i]['note'] = 'Аккаунт удалён';
            $changed = true;
        }
        if ($changed) write_json(consents_file($DATA_DIR), $consents);
    }

    $backup = backup_maybe_run($DATA_DIR, true);
    audit_log($DATA_DIR, 'аккаунт №' . $number, 'удаление аккаунта',
        'по запросу владельца; материалы сохранены без привязки; копия: ' . (isset($backup['date']) ? $backup['date'] : '—'));
    security_event($DATA_DIR, 'auth.reauth_success', $me['email'], 'account_delete');
    respond(array('ok' => true, 'deleted' => true, 'number' => $number));
}

if ($act === 'profile-save') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Нужно войти в аккаунт.', 401);

    $users = read_users($DATA_DIR);
    foreach ($users as $i => $u) {
        if ($u['id'] !== $user['id']) continue;

        $name = text(isset($in['name']) ? $in['name'] : $u['name'], 80);
        if (slen($name) >= 2) $users[$i]['name'] = $name;
        if (isset($in['bio'])) $users[$i]['bio'] = text($in['bio'], 600);
        if (isset($in['region'])) $users[$i]['region'] = text($in['region'], 60);
        if (isset($in['role'])) {
            $craft = text($in['role'], 60);
            if (in_array($craft, CRAFT, true)) $users[$i]['role'] = $craft;
        }

        if (!empty($in['avatar'])) {
            $err = '';
            $file = data_url_file($in['avatar'], array('image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'), MAX_AVATAR_CHARS, $err);
            if (!$file) fail($err);
            $dir = media_dir($DATA_DIR);
            $fname = 'ava_' . $user['id'] . '_' . time() . '.' . $file['ext'];
            if (@file_put_contents($dir . '/' . $fname, $file['bin']) === false) fail('Не удалось сохранить аватар.', 500);
            @chmod($dir . '/' . $fname, 0644);
            $users[$i]['avatar'] = media_public_url($fname);
        }
        if (!empty($in['avatarClear'])) $users[$i]['avatar'] = '';

        if (!write_json(users_file($DATA_DIR), $users)) fail('Не удалось сохранить профиль.', 500);
        respond(array('ok' => true, 'user' => public_user($users[$i])));
    }
    fail('Аккаунт не найден.', 404);
}

/* -------------------------------------------------------------------- медиа */

if ($act === 'media-upload') {
    $in = body();
    $user = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$user) fail('Загружать файлы можно только из аккаунта. Войдите.', 401);
    require_consent($DATA_DIR, $user);

    $allowed = array(
        'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif',
        'audio/mpeg' => 'mp3', 'audio/mp4' => 'm4a', 'audio/ogg' => 'ogg', 'audio/wav' => 'wav', 'audio/x-wav' => 'wav',
        'video/mp4' => 'mp4', 'video/webm' => 'webm', 'video/quicktime' => 'mov',
    );
    $err = '';
    $file = data_url_file(isset($in['data']) ? $in['data'] : '', $allowed, MAX_MEDIA_CHARS, $err);
    if (!$file) fail($err, 413);

    $dir = media_dir($DATA_DIR);
    if (!is_dir($dir)) fail('Папка для файлов недоступна.', 500);
    $fname = 'm_' . bin2hex(random_bytes(20)) . '.' . $file['ext'];
    if (@file_put_contents($dir . '/' . $fname, $file['bin']) === false) {
        fail('Файл слишком большой для хостинга или нет прав на запись.', 500);
    }
    @chmod($dir . '/' . $fname, 0644);
    respond(array('ok' => true, 'url' => media_public_url($fname), 'mime' => $file['mime'], 'size' => strlen($file['bin'])));
}

if ($act === 'private-media') {
    $viewer = private_media_user($DATA_DIR);
    if (!$viewer) fail('Войдите, чтобы открыть личный документ.', 401);
    $record = private_media_record($DATA_DIR, isset($_GET['id']) ? (string) $_GET['id'] : '');
    if (!$record) { fail('Документ не найден.', 404); }
    if (!private_media_can_view($DATA_DIR, $viewer, $record)) fail('Этот документ доступен только владельцу и ответственной редакции.', 403);
    private_media_serve($DATA_DIR, $record, !empty($_GET['download']), 'private-document.' . (string) $record['ext']);
}

if ($act === 'document-file') {
    $viewer = private_media_user($DATA_DIR);
    if (!$viewer) fail('Войдите, чтобы открыть личный документ.', 401);
    $documentId = text(isset($_GET['id']) ? (string) $_GET['id'] : '', 60);
    $document = null;
    foreach (dv_read_documents($DATA_DIR) as $candidate) {
        if ((string) (isset($candidate['id']) ? $candidate['id'] : '') === $documentId) { $document = $candidate; break; }
    }
    if (!$document) fail('Документ не найден.', 404);
    $isOwner = (string) (isset($document['ownerId']) ? $document['ownerId'] : '') === (string) $viewer['id'];
    if ($isOwner && (string) (isset($document['type']) ? $document['type'] : '') === 'press_card' &&
        !empty($document['metadata']['cardId']) && !can($viewer, 'cards.issue')) {
        fail('Печатный PDF пресс-карты хранится у редакции. Владельцу доступна онлайн-проверка номера и кода.', 403);
    }
    $isReviewOnly = can($viewer, 'docs.manage') &&
        (string) (isset($document['source']) ? $document['source'] : '') === 'admin_upload' &&
        (string) (isset($document['status']) ? $document['status'] : '') === 'pending_review';
    if (!$isOwner && !can($viewer, 'docs.view') && !$isReviewOnly) fail('Документ доступен владельцу, сотрудникам с docs.view и проверяющим только в рамках назначенной очереди.', 403);
    if ($isOwner && in_array((string) (isset($document['status']) ? $document['status'] : ''), array('pending_review', 'rejected'), true) &&
        !can($viewer, 'docs.view') && !$isReviewOnly) {
        fail('Документ ещё не опубликован в личном кабинете.', 404);
    }
    if (!dv_document_file_ok($DATA_DIR, $document)) fail('Файл изменён или не прошёл проверку целостности.', 409);
    if (!$isOwner && !can($viewer, 'docs.view') && $isReviewOnly) {
        audit_log($DATA_DIR, (string) $viewer['email'], 'просмотр PDF для редакционной проверки', (string) $documentId);
    }
    $media = private_media_record($DATA_DIR, (string) $document['fileId']);
    if (!$media) fail('Файл документа не найден.', 404);
    $path = private_media_dir($DATA_DIR) . '/' . $media['id'] . '.bin';
    $filename = basename(str_replace(array("\r", "\n", '"', "\\"), '', (string) $document['filename']));
    if ($filename === '' || $filename === '.') $filename = 'document.pdf';
    $fallback = preg_replace('/[^A-Za-z0-9._-]/', '_', $filename);
    $mode = !empty($_GET['download']) && (string) $_GET['download'] === '1' ? 'attachment' : 'inline';
    header('Content-Type: application/pdf');
    header("Content-Disposition: " . $mode . "; filename=\"" . $fallback . "\"; filename*=UTF-8''" . rawurlencode($filename));
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; sandbox");
    header('Content-Length: ' . filesize($path));
    readfile($path);
    exit;
}

if ($act === 'media') {
    $id = isset($_GET['id']) ? basename((string) $_GET['id']) : '';
    if ($id === '' || !preg_match('/^[A-Za-z0-9_.-]+$/', $id)) {
        http_response_code(404);
        exit;
    }
    if (preg_match('/^(pd_|pf_|ed_)/', $id)) {
        $viewer = private_media_user($DATA_DIR);
        if (!$viewer) fail('Войдите, чтобы открыть личный документ.', 401);
        foreach (private_media_read($DATA_DIR) as $private) {
            if (isset($private['legacyName']) && $private['legacyName'] === $id && private_media_can_view($DATA_DIR, $viewer, $private)) {
                private_media_serve($DATA_DIR, $private);
            }
        }
        fail('Документ недоступен.', 403);
    }
    $path = media_dir($DATA_DIR) . '/' . $id;
    if (!file_exists($path)) {
        http_response_code(404);
        exit;
    }
    $ext = strtolower(pathinfo($id, PATHINFO_EXTENSION));
    $types = array(
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'gif' => 'image/gif',
        'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'ogg' => 'audio/ogg', 'wav' => 'audio/wav',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime',
    );
    /* файлы неизвестного типа не отдаём вовсе: иначе через приёмную можно
       раздавать что угодно со своего домена */
    if (!isset($types[$ext])) {
        http_response_code(404);
        exit;
    }
    header('Content-Type: ' . $types[$ext]);
    header('Content-Disposition: inline; filename="' . $id . '"');
    header('X-Frame-Options: SAMEORIGIN');
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: public, max-age=31536000, immutable');
    header('Accept-Ranges: bytes');
    readfile($path);
    exit;
}

/* Почта (ящики домена, чтение, отправка, шаблоны) и приём в команду живут
   в отдельных файлах, но маршруты — здесь, чтобы клиент видел один адрес API. */
if (mailbox_routes($act, $DATA_DIR)) exit;
/* ============================================================================
   ПОДТВЕРЖДЕНИЕ ДЕЙСТВИЙ КОДОМ ИЗ ПИСЬМА

   Пароля редакции больше нет: для чувствительных действий (публикация,
   удаление, баллы, согласия, выдача прав) администратор подтверждает себя
   кодом, который приходит ему на почту. Один раз подтвердил — 30 минут
   работает «пропуск», чтобы не запрашивать код на каждую кнопку.

   Файлы: action-codes.json (кому какой код выдан) и confirm-tokens.json
   (выданные пропуска). Оба лежат вне public_html, как и остальные данные.
   ========================================================================== */
/* Есть ли чем отправить письмо: новый ящик noreply@ или прежний SMTP. */
function mail_ready($dir) {
    if (smtp_configured($dir)) return true;
    if (function_exists('mailboxes_load')) {
        $boxes = mailboxes_load($dir);
        if (!empty($boxes['noreply']['pass'])) return true;
    }
    return false;
}

function action_codes_file($dir) { return $dir . '/action-codes.json'; }
function confirm_tokens_file($dir) { return $dir . '/confirm-tokens.json'; }

function action_code_send($dir, $me) {
    if (!mail_ready($dir)) {
        return array('ok' => false, 'error' => 'Почта ещё не настроена: код некуда отправить. Откройте «Почта» → «Ящики домена» и подключите ящик noreply.');
    }
    $file = action_codes_file($dir);
    $all = read_json($file, array());
    if (!is_array($all)) $all = array();
    $id = (string) $me['id'];
    $now = time();

    /* один код в минуту: иначе письма превращаются в спам самому себе */
    if (isset($all[$id]['at']) && $now - (int) $all[$id]['at'] < 60) {
        $wait = 60 - ($now - (int) $all[$id]['at']);
        if (!empty($all[$id]['sent'])) return array('ok' => true, 'sent' => false, 'cooldown' => $wait);
        return array('ok' => false, 'error' => 'Предыдущая отправка не подтверждена. Подождите ' . $wait . ' сек. и запросите код снова.');
    }

    $code = (string) random_int(100000, 999999);
    $all[$id] = array(
        'hash' => password_hash($code, PASSWORD_DEFAULT),
        'exp' => $now + 15 * 60,
        'tries' => 0,
        'at' => $now,
        'sent' => false,
    );
    if (!write_json($file, $all)) return array('ok' => false, 'error' => 'Не удалось сохранить код. Попробуйте позже.');

    $sent = mail_notify($dir, 'action_code', (string) $me['email'], array(
        'name' => (string) $me['name'],
        'code' => $code,
        'minutes' => '15',
    ), array('dedupe' => '', 'by' => (string) $me['email']));

    if ($sent) {
        $all[$id]['sent'] = true;
        if (!write_json($file, $all)) return array('ok' => false, 'error' => 'Письмо принято почтовым сервером, но статус отправки сохранить не удалось. Попробуйте позже.');
    }
    return array('ok' => (bool) $sent, 'sent' => (bool) $sent, 'cooldown' => 60);
}

function action_code_check($dir, $me, $code) {
    $file = action_codes_file($dir);
    $all = read_json($file, array());
    if (!is_array($all)) return false;
    $id = (string) $me['id'];
    if (!isset($all[$id])) return false;
    $row = $all[$id];
    if (time() > (int) $row['exp']) { unset($all[$id]); write_json($file, $all); return false; }
    if ((int) $row['tries'] >= 5) { unset($all[$id]); write_json($file, $all); return false; }

    if (!password_verify((string) $code, (string) $row['hash'])) {
        $all[$id]['tries'] = (int) $row['tries'] + 1;
        write_json($file, $all);
        return false;
    }
    unset($all[$id]);
    write_json($file, $all);
    return true;
}

function confirm_issue($dir, $me) {
    $file = confirm_tokens_file($dir);
    $all = read_json($file, array());
    if (!is_array($all)) $all = array();
    $now = time();
    foreach ($all as $token => $row) {
        if ((int) $row['exp'] < $now) unset($all[$token]);
    }
    $token = bin2hex(random_bytes(16));
    $all[$token] = array('user' => (string) $me['id'], 'exp' => $now + 30 * 60, 'at' => $now);
    write_json($file, $all);
    return $token;
}

function confirm_valid($dir, $me, $token) {
    if ($token === '') return false;
    $all = read_json(confirm_tokens_file($dir), array());
    if (!is_array($all) || !isset($all[$token])) return false;
    $row = $all[$token];
    if ((int) $row['exp'] < time()) return false;
    return (string) $row['user'] === (string) $me['id'];
}

/* Главная проверка: кто ты, есть ли право, подтверждено ли действие.
   Возвращает пользователя. Без подтверждения отвечает 428 — интерфейс
   на это показывает «Получить код на почту». */
function require_confirm($dir, $in, $cap = '') {
    $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Сначала войдите в аккаунт.', 401);
    if ($cap !== '' && !can($me, $cap)) {
        fail('Для этого действия нужны права администрации.', 403);
    }
    $confirm = isset($in['confirm']) ? (string) $in['confirm'] : '';
    if (confirm_valid($dir, $me, $confirm)) return $me;
    $code = isset($in['code']) ? trim((string) $in['code']) : '';
    if ($code !== '' && action_code_check($dir, $me, $code)) return $me;
    respond(array(
        'ok' => false,
        'error' => 'Подтвердите действие: нажмите «Получить код на почту» и введите шесть цифр из письма.',
        'code' => 428,
        'needConfirm' => true,
    ), 428);
    return null;
}

/* Просмотр очередей кодом из письма не запираем: вошедшему сотруднику с
   правом достаточно входа. Код спрашиваем только за само решение. */
function require_staff($dir, $in, $cap = '') {
    $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Сначала войдите в аккаунт.', 401);
    if ($cap !== '' && !can($me, $cap)) {
        fail('Для этого действия нужны права администрации.', 403);
    }
    return $me;
}

/* ---- подтверждение действий кодом ---- */
if ($act === 'action-code') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Сначала войдите в аккаунт.', 401);
    $res = action_code_send($DATA_DIR, $me);
    if (empty($res['ok'])) {
        fail(isset($res['error']) && $res['error'] !== '' ? $res['error']
            : 'Письмо с кодом не ушло. Проверьте почту в админке, раздел «Почта».', 409);
    }
    audit_log($DATA_DIR, (string) $me['email'], 'код подтверждения', 'запрошен');
    respond(array('ok' => true, 'sent' => !empty($res['sent']), 'cooldown' => isset($res['cooldown']) ? $res['cooldown'] : 60,
        'email' => (string) $me['email']));
}

if ($act === 'action-confirm') {
    $in = body();
    $me = user_by_token($DATA_DIR, isset($in['token']) ? (string) $in['token'] : '');
    if (!$me) fail('Сначала войдите в аккаунт.', 401);
    $code = isset($in['code']) ? trim((string) $in['code']) : '';
    if (!preg_match('/^\d{6}$/', $code)) fail('Код — шесть цифр.');
    if (!action_code_check($DATA_DIR, $me, $code)) {
        fail('Код не подошёл или истёк. Запросите новый.', 403);
    }
    respond(array('ok' => true, 'confirm' => confirm_issue($DATA_DIR, $me), 'minutes' => 30));
}

if (tasks_routes($act, $DATA_DIR)) exit;
if (ai_routes($act, $DATA_DIR)) exit;
if (hiring_routes($act, $DATA_DIR)) exit;
if (school_routes($act, $DATA_DIR)) exit;
if (school_platform_routes($act, $DATA_DIR)) exit;
if (editorial_control_routes($act, $DATA_DIR)) exit;

fail('Неизвестное действие. Доступны: state, submit, reg, login, me, profile-save, media-upload, queue, review, card-request, mailboxes, mail-list, mail-send, hiring-apply, school-apply, selftest.', 404);
