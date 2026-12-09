<?php
/* Ежедневная CLI-задача для очистки закрытых обращений поддержки.
   Файл хранится в api/, потому что выкладка исключает tools/**.
   Пример cron: php /domains/smenakontenta.ru/public_html/api/cleanup-support.php
   Вызов API также выполняет очистку до создания резервной копии. Ежедневный
   CLI-прогон нужен без запросов к сайту и заодно удаляет резервные копии старше
   14 суток.

   HTTP-доступ закрыт в api/.htaccess; проверка PHP_SAPI оставлена вторым слоем. */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/lib/support-retention.php';
require __DIR__ . '/lib/backup.php';

$outside = dirname(__DIR__, 2) . '/smena-data';
$inside = __DIR__ . '/data';
$dir = $inside;
if (is_dir($outside) ? is_writable($outside) : is_writable(dirname($outside))) {
    $dir = $outside;
}
if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
    fwrite(STDERR, "Не удалось создать каталог данных проекта.\n");
    exit(2);
}

$lockFile = $dir . '/.write.lock';
$lock = @fopen($lockFile, 'c');
if (!$lock) {
    fwrite(STDERR, "Не удалось открыть блокировку данных.\n");
    exit(3);
}
@chmod($lockFile, 0600);
if (!flock($lock, LOCK_EX)) {
    fclose($lock);
    fwrite(STDERR, "Не удалось заблокировать каталог данных.\n");
    exit(4);
}

$result = support_retention_prune($dir);
$prunedBackups = backup_prune_old($dir);
flock($lock, LOCK_UN);
fclose($lock);
if (empty($result['ok'])) {
    fwrite(STDERR, (isset($result['error']) ? $result['error'] : 'Ошибка очистки обращений.') . "\n");
    exit(1);
}

echo 'Удалено закрытых обращений: ' . (int) $result['removed'] . "\n";
echo 'Закрытых обращений без корректной даты (нужна ручная проверка): ' .
    (int) (isset($result['untimed']) ? $result['untimed'] : 0) . "\n";
echo 'Удалено резервных копий старше 14 дней: ' . (int) $prunedBackups . "\n";
exit(0);
