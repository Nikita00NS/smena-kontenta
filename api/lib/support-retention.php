<?php
/* Очистка обращений поддержки. Запускается под блокировкой JSON-хранилища:
   из API — перед созданием дневной копии; отдельно — ежедневной CLI-задачей.
   Срок отсчитывается от закрытия. Неполные и некорректные записи без даты
   закрытия сохраняем для ручной проверки: вычислить срок их хранения нельзя. */
if (!defined('SUPPORT_RETENTION_DAYS')) define('SUPPORT_RETENTION_DAYS', 90);

function support_retention_prune($dir, $now = null) {
    $file = rtrim((string) $dir, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'support.json';
    if (!is_file($file)) return array('ok' => true, 'removed' => 0, 'kept' => 0, 'untimed' => 0);

    $raw = @file_get_contents($file);
    if ($raw === false) return array('ok' => false, 'removed' => 0, 'error' => 'Не удалось прочитать support.json');
    $tickets = json_decode($raw, true);
    if (!is_array($tickets)) return array('ok' => false, 'removed' => 0, 'error' => 'support.json содержит некорректный JSON');

    $now = $now === null ? time() : (int) $now;
    $cutoff = $now - SUPPORT_RETENTION_DAYS * 86400;
    $kept = array();
    $removed = 0;
    $untimed = 0;
    foreach ($tickets as $ticket) {
        if (!is_array($ticket) || !isset($ticket['status']) || $ticket['status'] !== 'closed') {
            $kept[] = $ticket;
            continue;
        }
        if (!isset($ticket['closedAt']) || (string) $ticket['closedAt'] === '') {
            $untimed++;
            $kept[] = $ticket;
            continue;
        }
        $closedAt = strtotime((string) $ticket['closedAt']);
        if ($closedAt === false) {
            $untimed++;
            $kept[] = $ticket;
            continue;
        }
        if ($closedAt > $cutoff) {
            $kept[] = $ticket;
            continue;
        }
        /* Удаляем запись целиком, включая любые служебные поля. */
        $removed++;
    }

    if ($removed === 0) {
        return array('ok' => true, 'removed' => 0, 'kept' => count($kept), 'untimed' => $untimed);
    }
    $json = json_encode(array_values($kept), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) return array('ok' => false, 'removed' => 0, 'error' => 'Не удалось собрать обновлённый список обращений');

    $tmp = $file . '.retention-' . bin2hex(random_bytes(6)) . '.tmp';
    $handle = @fopen($tmp, 'xb');
    if (!$handle) return array('ok' => false, 'removed' => 0, 'error' => 'Не удалось создать временный файл очистки');
    $written = fwrite($handle, $json);
    $flushed = fflush($handle);
    if (function_exists('fsync')) $flushed = @fsync($handle) && $flushed;
    fclose($handle);
    if ($written !== strlen($json) || !$flushed) {
        @unlink($tmp);
        return array('ok' => false, 'removed' => 0, 'error' => 'Не удалось полностью записать обновлённый список обращений');
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $file)) {
        @unlink($tmp);
        return array('ok' => false, 'removed' => 0, 'error' => 'Не удалось заменить список обращений после очистки');
    }
    return array('ok' => true, 'removed' => $removed, 'kept' => count($kept), 'untimed' => $untimed);
}
