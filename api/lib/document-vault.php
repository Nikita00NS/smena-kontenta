<?php
/* ============================================================================
   ЕДИНЫЙ ЗАКРЫТЫЙ БАНК ДОКУМЕНТОВ И ЗАЯВОК НА ИХ ВЫДАЧУ

   Оригиналы лежат в private-media, каталог и контрольные суммы — в папке
   данных вне public_html. Заявленные типы/расширения не считаются доказательством
   подлинности: PDF проверяется по сигнатуре файла, а содержимое и подписи
   просматривает ответственный сотрудник.
   ========================================================================== */

function dv_documents_file($dir) { return $dir . '/official-documents.json'; }
function dv_requests_file($dir) { return $dir . '/document-requests.json'; }
function dv_sign_challenges_file($dir) { return $dir . '/annual-agreement-challenges.json'; }

function dv_read_documents($dir) {
    $rows = read_json(dv_documents_file($dir), array());
    return is_array($rows) ? $rows : array();
}
function dv_read_requests($dir) {
    $rows = read_json(dv_requests_file($dir), array());
    return is_array($rows) ? $rows : array();
}

function dv_file_key($dir, $create = false) {
    $path = $dir . '/document-vault.key';
    if (!is_file($path) && $create) {
        $key = bin2hex(random_bytes(32));
        $tmp = $path . '.' . bin2hex(random_bytes(6)) . '.tmp';
        if (@file_put_contents($tmp, $key, LOCK_EX) === false) return '';
        @chmod($tmp, 0600);
        if (!@rename($tmp, $path)) { @unlink($tmp); return ''; }
    }
    if (!is_file($path) || !is_readable($path)) return '';
    $key = trim((string) @file_get_contents($path));
    return strlen($key) >= 32 ? $key : '';
}

function dv_record_integrity($dir, $record) {
    $key = dv_file_key($dir, true);
    if ($key === '') return '';
    unset($record['integrity']);
    ksort($record);
    $json = json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $json === false ? '' : hash_hmac('sha256', $json, $key);
}

function dv_record_seal($dir, $record) {
    $record['integrity'] = dv_record_integrity($dir, $record);
    return $record;
}

function dv_record_integrity_valid($dir, $record) {
    if (!is_array($record) || empty($record['integrity'])) return false;
    $expected = dv_record_integrity($dir, $record);
    return $expected !== '' && hash_equals((string) $record['integrity'], $expected);
}

function dv_code($length = 10) {
    $alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    $out = '';
    for ($i = 0; $i < $length; $i++) $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    return $out;
}

function dv_doc_number($prefix) {
    return 'СК-' . $prefix . '-' . date('y') . '-' . strtoupper(bin2hex(random_bytes(3)));
}

function dv_pdf_valid($bytes) {
    if (!is_string($bytes) || strlen($bytes) < 100 || strlen($bytes) > 8 * 1024 * 1024) return false;
    if (substr($bytes, 0, 5) !== '%PDF-') return false;
    $tail = substr($bytes, -2048);
    return strpos($tail, '%%EOF') !== false;
}

function dv_org_signers() {
    $signers = array(
        array('id' => 'sirik', 'name' => 'Сирик Никита Сергеевич',
            'role' => 'Основатель и генеральный директор медиапроекта', 'file' => 'sign-sirik.jpg'),
        array('id' => 'ilin', 'name' => 'Ильин Борис Павлович',
            'role' => 'Основатель и директор медиапроекта', 'file' => 'sign-ilin.jpg'),
    );
    foreach ($signers as $i => $signer) {
        $bytes = function_exists('card_private_signature_bytes') ? card_private_signature_bytes($signer['file']) : null;
        $signers[$i]['available'] = (bool) $bytes;
        unset($signers[$i]['file']);
    }
    return $signers;
}

function dv_require_org_signatures_or_fail() {
    try { return dv_require_org_signatures(); }
    catch (Exception $e) { fail('Не удалось подписать документ: в закрытом хранилище не настроены обе подлинные подписи руководителей. Обратитесь к владельцу проекта.', 503); }
}

function dv_require_org_signatures() {
    $signers = array(
        array('id' => 'sirik', 'name' => 'Сирик Никита Сергеевич',
            'role' => 'Основатель и генеральный директор медиапроекта', 'file' => 'sign-sirik.jpg'),
        array('id' => 'ilin', 'name' => 'Ильин Борис Павлович',
            'role' => 'Основатель и директор медиапроекта', 'file' => 'sign-ilin.jpg'),
    );
    $missing = array();
    foreach ($signers as $signer) {
        $bytes = function_exists('card_private_signature_bytes') ? card_private_signature_bytes($signer['file']) : null;
        if (!$bytes) $missing[] = $signer['name'];
    }
    if ($missing) throw new RuntimeException('DV_SIGNATURES_MISSING:' . implode(', ', $missing));
    return $signers;
}

function dv_org_signer_records($method = 'facsimile', $at = '') {
    if ($at === '') $at = date('c');
    return array(
        array('id' => 'sirik', 'name' => 'Сирик Никита Сергеевич', 'role' => 'Основатель и генеральный директор медиапроекта', 'method' => $method, 'signedAt' => $at),
        array('id' => 'ilin', 'name' => 'Ильин Борис Павлович', 'role' => 'Основатель и директор медиапроекта', 'method' => $method, 'signedAt' => $at),
    );
}

function dv_user($dir, $userId) {
    foreach (read_users($dir) as $user) {
        if (isset($user['id']) && (string) $user['id'] === (string) $userId) return $user;
    }
    return null;
}

function dv_pdf_storage_record($dir, $ownerId, $type, $title, $filename, $bytes, $issuer, $options = array()) {
    if (!dv_pdf_valid($bytes)) return null;
    $requestId = isset($options['requestId']) ? text((string) $options['requestId'], 60) : '';
    $requests = array(); $requestIndex = -1;
    if ($requestId !== '') {
        $requests = dv_read_requests($dir);
        $expectedType = array('authorship' => 'authorship', 'press_card' => 'press_card', 'school_graduation' => 'school');
        foreach ($requests as $ri => $request) {
            if ((string) (isset($request['id']) ? $request['id'] : '') !== $requestId ||
                (string) (isset($request['userId']) ? $request['userId'] : '') !== (string) $ownerId ||
                (string) (isset($request['status']) ? $request['status'] : '') !== 'in_review') continue;
            if (isset($expectedType[$type]) && (string) (isset($request['type']) ? $request['type'] : '') !== $expectedType[$type]) return null;
            $requestIndex = $ri; break;
        }
        if ($requestIndex < 0) return null;
    }
    $stored = private_media_store($dir, (string) $ownerId, 'official', array(
        'ext' => 'pdf', 'mime' => 'application/pdf', 'bin' => $bytes,
    ));
    if (!$stored || empty($stored['record']['id'])) return null;

    $id = new_id('doc_');
    $now = date('c');
    $signers = isset($options['signers']) && is_array($options['signers']) ? $options['signers'] : array();
    $record = array(
        'id' => $id,
        'ownerId' => (string) $ownerId,
        'type' => text((string) $type, 40),
        'title' => text((string) $title, 160),
        'filename' => text((string) $filename, 120),
        'status' => isset($options['status']) ? text((string) $options['status'], 30) : 'issued',
        'source' => isset($options['source']) ? text((string) $options['source'], 40) : 'generated',
        'fileId' => (string) $stored['record']['id'],
        'mime' => 'application/pdf',
        'ext' => 'pdf',
        'size' => strlen($bytes),
        'sha256' => hash('sha256', $bytes),
        'docNumber' => isset($options['docNumber']) ? text((string) $options['docNumber'], 60) : dv_doc_number('DOC'),
        'verificationHash' => !empty($options['verificationCode']) ? hash('sha256', strtoupper((string) $options['verificationCode'])) : '',
        'issuerId' => isset($issuer['id']) ? (string) $issuer['id'] : '',
        'issuerName' => isset($issuer['name']) ? text((string) $issuer['name'], 100) : 'Редакция «Смена контента»',
        'createdAt' => $now,
        'reviewStatus' => isset($options['reviewStatus']) ? text((string) $options['reviewStatus'], 30) : 'not_required',
        'reviewedAt' => '',
        'reviewedBy' => '',
        'reviewNote' => '',
        'signingMethod' => isset($options['signingMethod']) ? text((string) $options['signingMethod'], 50) : 'uploaded_unverified',
        'signers' => array_values(array_map(function ($signer) {
            return array(
                'id' => isset($signer['id']) ? (string) $signer['id'] : '',
                'name' => isset($signer['name']) ? text((string) $signer['name'], 100) : '',
                'role' => isset($signer['role']) ? text((string) $signer['role'], 120) : '',
                'method' => isset($signer['method']) ? text((string) $signer['method'], 40) : 'facsimile',
                'signedAt' => isset($signer['signedAt']) ? (string) $signer['signedAt'] : $now,
            );
        }, $signers)),
        'metadata' => isset($options['metadata']) && is_array($options['metadata']) ? $options['metadata'] : array(),
        'requestId' => $requestId,
        'revokedAt' => '',
        'revokedBy' => '',
        'revocationReason' => '',
    );
    $record = dv_record_seal($dir, $record);
    if (empty($record['integrity'])) return null;

    $rows = dv_read_documents($dir);
    if (count($rows) >= 10000) return null;
    $originalRows = $rows;
    $rows[] = $record;
    if (!write_json(dv_documents_file($dir), $rows)) return null;

    if ($requestIndex >= 0 && $record['status'] === 'issued') {
        $requests[$requestIndex]['status'] = 'issued';
        $requests[$requestIndex]['documentId'] = $id;
        $requests[$requestIndex]['updatedAt'] = $now;
        if (!isset($requests[$requestIndex]['history']) || !is_array($requests[$requestIndex]['history'])) $requests[$requestIndex]['history'] = array();
        $requests[$requestIndex]['history'][] = array('at' => $now,
            'by' => isset($issuer['name']) ? (string) $issuer['name'] : 'Редакция', 'status' => 'issued', 'documentId' => $id);
        if (!write_json(dv_requests_file($dir), $requests)) {
            $rolledBack = write_json(dv_documents_file($dir), $originalRows);
            $mediaRows = private_media_read($dir);
            unset($mediaRows[(string) $stored['record']['id']]);
            $indexCleaned = write_json(private_media_index($dir), $mediaRows);
            @unlink(private_media_dir($dir) . '/' . (string) $stored['record']['id'] . '.bin');
            if (function_exists('audit_log')) audit_log($dir, isset($issuer['email']) ? (string) $issuer['email'] : 'система',
                'ошибка выдачи документа', $id . ' · не удалось связать заявку');
            return null;
        }
    }
    if (function_exists('audit_log')) {
        audit_log($dir, isset($issuer['email']) ? (string) $issuer['email'] : 'система', 'выдача документа',
            $record['title'] . ' · ' . $record['docNumber'] . ' · owner ' . $ownerId);
    }
    return array('record' => $record, 'verificationCode' => isset($options['verificationCode']) ? (string) $options['verificationCode'] : '');
}

function dv_document_file_ok($dir, $record) {
    if (empty($record['fileId']) || !dv_record_integrity_valid($dir, $record)) return false;
    $media = private_media_record($dir, (string) $record['fileId']);
    if (!$media || (string) (isset($media['ownerId']) ? $media['ownerId'] : '') !== (string) $record['ownerId'] ||
        (string) (isset($media['kind']) ? $media['kind'] : '') !== 'official') return false;
    $path = private_media_dir($dir) . '/' . $media['id'] . '.bin';
    if (!is_file($path) || !is_readable($path)) return false;
    $bytes = @file_get_contents($path);
    return $bytes !== false && dv_pdf_valid($bytes) && hash_equals((string) $record['sha256'], hash('sha256', $bytes));
}

function dv_document_file_url($documentId, $download = false) {
    return '/api/index.php?action=document-file&id=' . rawurlencode((string) $documentId) . ($download ? '&download=1' : '');
}

function dv_public_document($dir, $record, $includeOwner = false) {
    $revoked = !empty($record['revokedAt']) || (isset($record['status']) && $record['status'] === 'revoked');
    $fileOk = dv_document_file_ok($dir, $record);
    $owner = $includeOwner ? dv_user($dir, isset($record['ownerId']) ? $record['ownerId'] : '') : null;
    $docId = isset($record['id']) ? (string) $record['id'] : '';
    $filename = isset($record['filename']) ? (string) $record['filename'] : 'document.pdf';
    $expiresAt = isset($record['metadata']['expiresAt']) ? (string) $record['metadata']['expiresAt'] : '';
    $expiresTs = $expiresAt !== '' ? strtotime($expiresAt) : false;
    $expired = $expiresTs !== false && $expiresTs < time();
    return array(
        'id' => $docId,
        'registryNumber' => 'REG-' . $docId,
        'ownerId' => isset($record['ownerId']) ? (string) $record['ownerId'] : '',
        'ownerName' => $owner && isset($owner['name']) ? (string) $owner['name'] : '',
        'type' => isset($record['type']) ? (string) $record['type'] : 'other',
        'title' => isset($record['title']) ? (string) $record['title'] : 'Документ',
        'status' => $revoked ? 'revoked' : ($expired ? 'expired' : (isset($record['status']) ? (string) $record['status'] : 'issued')),
        'source' => isset($record['source']) ? (string) $record['source'] : 'generated',
        'filename' => $filename,
        'mime' => isset($record['mime']) ? (string) $record['mime'] : 'application/pdf',
        'ext' => isset($record['ext']) ? (string) $record['ext'] : 'pdf',
        'size' => isset($record['size']) ? (int) $record['size'] : 0,
        'sha256' => isset($record['sha256']) ? (string) $record['sha256'] : '',
        'docNumber' => isset($record['docNumber']) ? (string) $record['docNumber'] : '',
        'createdAt' => isset($record['createdAt']) ? (string) $record['createdAt'] : '',
        'expiresAt' => $expiresAt,
        'issuerName' => isset($record['issuerName']) ? (string) $record['issuerName'] : '',
        'signingMethod' => isset($record['signingMethod']) ? (string) $record['signingMethod'] : 'uploaded_unverified',
        'signers' => isset($record['signers']) && is_array($record['signers']) ? array_values($record['signers']) : array(),
        'requestId' => isset($record['requestId']) ? (string) $record['requestId'] : '',
        'reviewStatus' => isset($record['reviewStatus']) ? (string) $record['reviewStatus'] : 'not_required',
        'reviewedAt' => isset($record['reviewedAt']) ? (string) $record['reviewedAt'] : '',
        'reviewedBy' => isset($record['reviewedBy']) ? (string) $record['reviewedBy'] : '',
        'reviewNote' => isset($record['reviewNote']) ? (string) $record['reviewNote'] : '',
        'metadata' => isset($record['metadata']) && is_array($record['metadata']) ? $record['metadata'] : array(),
        'revokedAt' => isset($record['revokedAt']) ? (string) $record['revokedAt'] : '',
        'revokedBy' => isset($record['revokedBy']) ? (string) $record['revokedBy'] : '',
        'revocationReason' => isset($record['revocationReason']) ? (string) $record['revocationReason'] : '',
        'integrityStatus' => $fileOk ? 'file_unchanged' : 'integrity_error',
        'fileUrl' => $docId !== '' ? dv_document_file_url($docId, false) : '',
        'downloadUrl' => $docId !== '' ? dv_document_file_url($docId, true) : '',
        'verificationAvailable' => $fileOk && !empty($record['verificationHash']) && !empty($record['docNumber']) && !$revoked,
        'signatureTypeLabel' => dv_signature_method_label(isset($record['signingMethod']) ? (string) $record['signingMethod'] : ''),
    );
}

function dv_signature_method_label($method) {
    $labels = array(
        'leadership_facsimile' => 'Факсимиле руководителей из закрытого хранилища; не УКЭП',
        'email_otp_plus_org_facsimile' => 'Код из почты участника + факсимиле руководителей; не УКЭП',
        'uploaded_pdf_not_signature_verified' => 'PDF загружен; подписи и полномочия не подтверждены сайтом',
        'uploaded_unverified' => 'Загруженный файл; проверка не завершена',
    );
    return isset($labels[$method]) ? $labels[$method] : ($method !== '' ? $method : 'Подпись не указана');
}

function dv_detect_private_format($dir, $media) {
    $path = private_media_dir($dir) . '/' . (isset($media['id']) ? (string) $media['id'] : '') . '.bin';
    $declaredMime = isset($media['mime']) ? strtolower((string) $media['mime']) : '';
    $declaredExt = isset($media['ext']) ? strtolower((string) $media['ext']) : '';
    if (!is_file($path) || !is_readable($path)) {
        return array('mime' => '', 'ext' => '', 'label' => 'Формат файла недоступен для проверки', 'isPdfContent' => false, 'integrityStatus' => 'integrity_error');
    }
    $bytes = @file_get_contents($path);
    if ($bytes === false || $bytes === '') {
        return array('mime' => '', 'ext' => '', 'label' => 'Формат файла недоступен для проверки', 'isPdfContent' => false, 'integrityStatus' => 'integrity_error');
    }
    $mime = ''; $ext = '';
    if (substr($bytes, 0, 5) === '%PDF-' && strpos(substr($bytes, -2048), '%%EOF') !== false) { $mime = 'application/pdf'; $ext = 'pdf'; }
    elseif (substr($bytes, 0, 3) === "\xFF\xD8\xFF") { $mime = 'image/jpeg'; $ext = 'jpg'; }
    elseif (substr($bytes, 0, 8) === "\x89PNG\r\n\x1A\n") { $mime = 'image/png'; $ext = 'png'; }
    elseif (substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP') { $mime = 'image/webp'; $ext = 'webp'; }
    elseif (substr($bytes, 0, 6) === 'GIF87a' || substr($bytes, 0, 6) === 'GIF89a') { $mime = 'image/gif'; $ext = 'gif'; }
    elseif (substr($bytes, 0, 4) === 'OggS') { $mime = 'application/ogg'; $ext = 'ogg'; }
    elseif (substr($bytes, 0, 4) === "\x1A\x45\xDF\xA3") { $mime = 'video/webm'; $ext = 'webm'; }
    elseif (strlen($bytes) >= 12 && substr($bytes, 4, 4) === 'ftyp') { $mime = 'video/mp4'; $ext = 'mp4'; }
    elseif (substr($bytes, 0, 3) === 'ID3' || (strlen($bytes) >= 2 && ord($bytes[0]) === 0xFF && (ord($bytes[1]) & 0xE0) === 0xE0)) { $mime = 'audio/mpeg'; $ext = 'mp3'; }
    elseif (substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WAVE') { $mime = 'audio/wav'; $ext = 'wav'; }

    if ($mime === '') {
        $claim = $declaredExt !== '' ? strtoupper($declaredExt) : ($declaredMime !== '' ? $declaredMime : 'неизвестен');
        return array('mime' => 'application/octet-stream', 'ext' => '',
            'label' => 'Неизвестный формат содержимого (заявлено: ' . $claim . ')', 'isPdfContent' => false,
            'integrityStatus' => !empty($media['sha256']) && hash_equals((string) $media['sha256'], hash('sha256', $bytes)) ? 'file_unchanged' : 'integrity_error');
    }
    $hashOk = !empty($media['sha256']) && hash_equals((string) $media['sha256'], hash('sha256', $bytes));
    if (strpos($mime, 'image/') === 0) $label = 'Фото / скан изображения — не подтверждённый PDF-документ';
    elseif ($mime === 'application/pdf') $label = 'PDF-файл вложения — подпись и полномочия не подтверждены';
    elseif (strpos($mime, 'audio/') === 0) $label = 'Аудиофайл';
    elseif (strpos($mime, 'video/') === 0) $label = 'Видеофайл';
    else $label = 'Файл ' . strtoupper($ext);
    if (!$hashOk) $label .= ' · контрольная сумма не совпадает';
    return array('mime' => $mime, 'ext' => $ext, 'label' => $label,
        'isPdfContent' => $mime === 'application/pdf', 'integrityStatus' => $hashOk ? 'file_unchanged' : 'integrity_error',
        'declarationMismatch' => ($declaredMime !== '' && $declaredMime !== $mime) || ($declaredExt !== '' && $declaredExt !== $ext));
}

function dv_file_format_label($dir, $media) {
    $detected = dv_detect_private_format($dir, $media);
    return isset($detected['label']) ? $detected['label'] : 'Неизвестный формат';
}

function dv_private_document_rows($dir, $targetId = '') {
    $rows = array();
    foreach (private_media_read($dir) as $media) {
        if (!is_array($media) || !empty($media['deletedAt'])) continue;
        $ownerId = (string) (isset($media['ownerId']) ? $media['ownerId'] : '');
        if ($targetId !== '' && $ownerId !== $targetId) continue;
        $kind = isset($media['kind']) ? (string) $media['kind'] : '';
        if (!in_array($kind, array('consent', 'portfolio', 'editorial'), true)) continue;
        $owner = dv_user($dir, $ownerId);
        $detected = dv_detect_private_format($dir, $media);
        $type = $kind === 'consent' ? 'consent' : ($kind === 'portfolio' ? 'portfolio' : 'editorial_application');
        $baseTitle = $kind === 'consent' ? 'Согласие участника' : ($kind === 'portfolio' ? 'Материал портфолио' : 'Приложение к заявлению в редакцию');
        $rows[] = array(
            'id' => 'scan_' . (string) $media['id'],
            'registryNumber' => 'REG-scan_' . (string) $media['id'],
            'ownerId' => $ownerId,
            'ownerName' => $owner && isset($owner['name']) ? (string) $owner['name'] : '',
            'type' => $type,
            'title' => $baseTitle . ' · ' . (string) $detected['label'],
            'status' => 'stored_scan',
            'source' => 'private_upload',
            'filename' => 'private-document.' . (isset($detected['ext']) && $detected['ext'] !== '' ? (string) $detected['ext'] : 'bin'),
            'mime' => isset($detected['mime']) ? (string) $detected['mime'] : 'application/octet-stream',
            'ext' => isset($detected['ext']) ? (string) $detected['ext'] : '',
            'size' => isset($media['size']) ? (int) $media['size'] : 0,
            'sha256' => isset($media['sha256']) ? (string) $media['sha256'] : '',
            'docNumber' => '',
            'createdAt' => isset($media['createdAt']) ? (string) $media['createdAt'] : '',
            'issuerName' => '',
            'signingMethod' => 'uploaded_scan',
            'signatureTypeLabel' => 'Пользовательское вложение; не подтверждённый официальный документ',
            'signers' => array(),
            'requestId' => '',
            'reviewStatus' => 'not_required',
            'reviewedAt' => '',
            'reviewedBy' => '',
            'reviewNote' => '',
            'metadata' => array('formatLabel' => $detected['label'], 'kind' => $kind,
                'actualMime' => $detected['mime'], 'declaredMimeMismatch' => !empty($detected['declarationMismatch']),
                'isPdfContent' => !empty($detected['isPdfContent'])),
            'revokedAt' => '', 'revokedBy' => '', 'revocationReason' => '',
            'integrityStatus' => isset($detected['integrityStatus']) ? (string) $detected['integrityStatus'] : 'integrity_error',
            'fileUrl' => private_media_url((string) $media['id']),
            'downloadUrl' => private_media_url((string) $media['id'], true),
            'verificationAvailable' => false,
        );
    }
    return $rows;
}

function dv_document_list($dir, $targetId = '', $hideOwnerPressCardFiles = false) {
    $out = array();
    foreach (dv_read_documents($dir) as $record) {
        if (!is_array($record)) continue;
        if ($targetId !== '' && (string) (isset($record['ownerId']) ? $record['ownerId'] : '') !== $targetId) continue;
        if ($targetId !== '' && in_array((string) (isset($record['status']) ? $record['status'] : ''), array('pending_review', 'rejected'), true)) continue;
        $public = dv_public_document($dir, $record, $targetId === '');
        if ($hideOwnerPressCardFiles && (string) (isset($record['type']) ? $record['type'] : '') === 'press_card' &&
            !empty($record['metadata']['cardId'])) {
            /* Печатная карта остаётся у редакции: владелец видит запись и онлайн-проверку, не файл. */
            $public['fileUrl'] = '';
            $public['downloadUrl'] = '';
            $public['metadata']['memberFileAccess'] = 'editorial_only';
        }
        $out[] = $public;
    }
    foreach (dv_private_document_rows($dir, $targetId) as $row) $out[] = $row;

    /* История пресс-карт тоже видна как документ даже до первой печати PDF. */
    foreach (read_cards($dir) as $card) {
        if (!is_array($card) || empty($card['userId'])) continue;
        $ownerId = (string) $card['userId'];
        if ($targetId !== '' && $ownerId !== $targetId) continue;
        $id = 'cardpdf_' . (string) (isset($card['id']) ? $card['id'] : '');
        $already = false;
        foreach (dv_read_documents($dir) as $issuedDoc) {
            if (isset($issuedDoc['metadata']['cardId']) && (string) $issuedDoc['metadata']['cardId'] === (string) $card['id']) { $already = true; break; }
        }
        if ($already) continue;
        $state = function_exists('card_effective_status') ? card_effective_status($card) : (isset($card['status']) ? $card['status'] : 'pending');
        if (!in_array($state, array('issued', 'expired', 'revoked'), true)) continue;
        $owner = dv_user($dir, $ownerId);
        $out[] = array(
            'id' => $id, 'registryNumber' => 'REG-' . $id, 'ownerId' => $ownerId, 'ownerName' => $owner && isset($owner['name']) ? (string) $owner['name'] : '',
            'type' => 'press_card', 'title' => 'Пресс-карта · ' . (isset($card['number']) ? (string) $card['number'] : ''),
            'status' => $state, 'source' => 'card_record', 'filename' => '', 'mime' => 'application/pdf', 'ext' => 'pdf',
            'size' => 0, 'sha256' => '', 'docNumber' => isset($card['number']) ? (string) $card['number'] : '',
            'createdAt' => isset($card['approvedAt']) ? (string) $card['approvedAt'] : (isset($card['issuedAt']) ? (string) $card['issuedAt'] : ''),
            'issuerName' => 'Редакция «Смена контента»', 'signingMethod' => 'facsimile_on_pdf',
            'signers' => dv_org_signers(), 'requestId' => '',
            'metadata' => array('cardId' => (string) $card['id'], 'verifyCodeAvailable' => !empty($card['verifyCode'])),
            'revokedAt' => isset($card['revokedAt']) ? (string) $card['revokedAt'] : '', 'revokedBy' => '',
            'revocationReason' => isset($card['note']) ? (string) $card['note'] : '',
            'integrityStatus' => 'card_registry', 'fileUrl' => '',
            'verificationAvailable' => !empty($card['verifyCode']) && $state !== 'revoked',
            'generateCardId' => $state === 'issued' ? (string) $card['id'] : '',
        );
    }

    usort($out, function ($a, $b) {
        return strcmp((string) (isset($b['createdAt']) ? $b['createdAt'] : ''), (string) (isset($a['createdAt']) ? $a['createdAt'] : ''));
    });
    return $out;
}

/* docs.manage is narrower than docs.view: it may inspect only incoming PDFs
   that are waiting for editorial review, never the participant's whole bank. */
function dv_review_queue_documents($dir) {
    $out = array();
    foreach (dv_read_documents($dir) as $record) {
        if (!is_array($record) ||
            (string) (isset($record['source']) ? $record['source'] : '') !== 'admin_upload' ||
            (string) (isset($record['status']) ? $record['status'] : '') !== 'pending_review') continue;
        $out[] = dv_public_document($dir, $record, true);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    return $out;
}

function dv_request_public($dir, $request, $includeOwner = false) {
    $owner = $includeOwner ? dv_user($dir, isset($request['userId']) ? $request['userId'] : '') : null;
    return array(
        'id' => isset($request['id']) ? (string) $request['id'] : '',
        'userId' => isset($request['userId']) ? (string) $request['userId'] : '',
        'userName' => $owner && isset($owner['name']) ? (string) $owner['name'] : '',
        'requesterType' => isset($request['requesterType']) ? (string) $request['requesterType'] : 'participant',
        'requesterName' => isset($request['requesterName']) ? (string) $request['requesterName'] : ($owner && isset($owner['name']) ? (string) $owner['name'] : ''),
        'requesterEmail' => $includeOwner && isset($request['requesterEmail']) ? (string) $request['requesterEmail'] : '',
        'type' => isset($request['type']) ? (string) $request['type'] : 'other',
        'typeLabel' => isset($request['typeLabel']) ? (string) $request['typeLabel'] : 'Другой документ',
        'purpose' => isset($request['purpose']) ? (string) $request['purpose'] : '',
        'status' => isset($request['status']) ? (string) $request['status'] : 'pending',
        'note' => isset($request['note']) ? (string) $request['note'] : '',
        'createdAt' => isset($request['createdAt']) ? (string) $request['createdAt'] : '',
        'updatedAt' => isset($request['updatedAt']) ? (string) $request['updatedAt'] : '',
        'documentId' => isset($request['documentId']) ? (string) $request['documentId'] : '',
        'history' => isset($request['history']) && is_array($request['history']) ? $request['history'] : array(),
    );
}

function dv_request_list($dir, $targetId = '', $includeOwner = false) {
    $out = array();
    foreach (dv_read_requests($dir) as $request) {
        if (!is_array($request)) continue;
        if ($targetId !== '' && (string) (isset($request['userId']) ? $request['userId'] : '') !== $targetId) continue;
        $out[] = dv_request_public($dir, $request, $includeOwner);
    }
    usort($out, function ($a, $b) { return strcmp((string) $b['createdAt'], (string) $a['createdAt']); });
    return $out;
}

function dv_apply_membership_expiry($dir, $user) {
    if (!$user || empty($user['id']) || empty($user['membershipAgreement']) || !is_array($user['membershipAgreement'])) return $user;
    $agreement = $user['membershipAgreement'];
    if (!isset($agreement['status']) || $agreement['status'] !== 'active') return $user;
    $expires = strtotime((string) (isset($agreement['expiresAt']) ? $agreement['expiresAt'] : ''));
    if ($expires !== false && $expires > time()) return $user;

    $user['membershipAgreement']['status'] = 'expired';
    if (empty($user['membershipAgreement']['expiredAt'])) $user['membershipAgreement']['expiredAt'] = date('c');
    if (empty($user['membershipAgreement']['freezeAppliedAt'])) $user['membershipAgreement']['freezeAppliedAt'] = date('c');

    /* A read-only API request has no data lock. Compute the frozen state for
       this response, but persist it only on a write request under data_lock. */
    global $DATA_LOCK;
    if (!empty($DATA_LOCK)) {
        $users = read_users($dir);
        foreach ($users as $i => $row) {
            if ((string) (isset($row['id']) ? $row['id'] : '') !== (string) $user['id']) continue;
            if (!isset($users[$i]['membershipAgreement']) || !is_array($users[$i]['membershipAgreement'])) break;
            if (isset($users[$i]['membershipAgreement']['status']) && $users[$i]['membershipAgreement']['status'] === 'active') {
                $users[$i]['membershipAgreement']['status'] = 'expired';
                $users[$i]['membershipAgreement']['expiredAt'] = $user['membershipAgreement']['expiredAt'];
                $users[$i]['membershipAgreement']['freezeAppliedAt'] = $user['membershipAgreement']['freezeAppliedAt'];
                if (write_json(users_file($dir), $users)) $user = $users[$i];
            }
            break;
        }
    }
    return $user;
}

function dv_membership_active($user) {
    if (!$user || empty($user['membershipAgreement']) || !is_array($user['membershipAgreement'])) return true;
    $agreement = $user['membershipAgreement'];
    if (isset($agreement['status']) && $agreement['status'] === 'expired') return false;
    if (!isset($agreement['status']) || $agreement['status'] !== 'active') return true;
    $expires = strtotime((string) (isset($agreement['expiresAt']) ? $agreement['expiresAt'] : ''));
    return $expires !== false && $expires > time();
}

function dv_public_membership($user) {
    if (!$user || empty($user['membershipAgreement']) || !is_array($user['membershipAgreement'])) return array('status' => 'not_signed', 'frozen' => false);
    $agreement = $user['membershipAgreement'];
    $status = isset($agreement['status']) ? (string) $agreement['status'] : 'not_signed';
    if ($status === 'active' && !dv_membership_active($user)) $status = 'expired';
    return array(
        'status' => $status,
        'frozen' => $status === 'expired',
        'startsAt' => isset($agreement['startsAt']) ? (string) $agreement['startsAt'] : '',
        'expiresAt' => isset($agreement['expiresAt']) ? (string) $agreement['expiresAt'] : '',
        'documentId' => isset($agreement['documentId']) ? (string) $agreement['documentId'] : '',
        'termsVersion' => isset($agreement['termsVersion']) ? (string) $agreement['termsVersion'] : '',
    );
}

function dv_agreement_terms_file($dir) { return $dir . '/annual-agreement-terms.json'; }

/* No contract language is invented in the application. Signing is unavailable
   until the project owner installs an approved, versioned text in the private
   data directory. Only the two requirements explicitly set by the user are
   rendered as system terms. */
function dv_agreement_terms($dir, $user) {
    $config = read_json(dv_agreement_terms_file($dir), array());
    if (!is_array($config) || empty($config['approved']) || empty($config['version']) ||
        empty($config['approvedAt']) || empty($config['approvedBy']) || !isset($config['clauses']) || !is_array($config['clauses'])) return null;
    $clauses = array();
    foreach (array_slice($config['clauses'], 0, 30) as $clause) {
        if (!is_string($clause)) continue;
        $clause = trim($clause);
        if ($clause === '' || slen($clause) > 2500) continue;
        $clauses[] = $clause;
    }
    if (!count($clauses)) return null;
    $version = text((string) $config['version'], 80);
    $title = isset($config['title']) && trim((string) $config['title']) !== ''
        ? text((string) $config['title'], 160) : 'Соглашение об участии в проекте «Смена контента»';
    return array(
        'version' => $version,
        'title' => $title,
        'approvedAt' => text((string) $config['approvedAt'], 40),
        'approvedBy' => text((string) $config['approvedBy'], 120),
        'userId' => isset($user['id']) ? (string) $user['id'] : '',
        'userName' => isset($user['name']) ? trim((string) $user['name']) : '',
        'userEmail' => isset($user['email']) ? strtolower((string) $user['email']) : '',
        'durationMonths' => 12,
        'terms' => array_merge(array(
            'Срок соглашения составляет один год с даты подписания.',
            'По истечении срока аккаунт замораживается.',
        ), $clauses),
    );
}

function dv_agreement_terms_public($terms) {
    if (!$terms) return array('configured' => false, 'title' => 'Соглашение об участии в проекте «Смена контента»',
        'systemTerms' => array('Срок соглашения — один год.', 'По истечении срока аккаунт замораживается.'),
        'notice' => 'Утверждённый текст условий не загружен. Подписание и выдача бумажного PDF отключены; условия не придумываются автоматически.');
    return array('configured' => true, 'version' => $terms['version'], 'title' => $terms['title'],
        'terms' => $terms['terms'], 'durationMonths' => 12, 'approvedAt' => $terms['approvedAt']);
}

function dv_enforce_membership_freeze($dir, $act) {
    $allowed = array('state', 'mine', 'me', 'whoami', 'logout', 'card-status', 'portfolio-mine',
        'consent-status', 'school-mine', 'school-my-course', 'points-history', 'points-rules', 'points-leaderboard',
        'editorial-mine', 'editorial-list', 'editorial-control-list', 'editorial-control-view',
        'tasks-mine', 'messages-mine', 'document-bank', 'document-requests', 'document-verify',
        'annual-agreement-info', 'annual-agreement-code', 'annual-agreement-sign', 'annual-agreement-paper');
    if (in_array((string) $act, $allowed, true)) return;
    $in = body();
    $token = isset($in['token']) ? (string) $in['token'] : '';
    if ($token === '') return;
    $user = user_by_token($dir, $token);
    if (!$user) return;
    if (!dv_membership_active($user)) {
        fail('Аккаунт заморожен по истечении срока годового соглашения. Авторизованные действия через кабинет недоступны; автоматическое восстановление не выполняется.', 423);
    }
}

function dv_agreement_digest($terms) {
    $json = json_encode($terms, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $json === false ? '' : hash('sha256', $json);
}

function dv_route($act, $dir) {
    $supported = array('document-bank', 'document-requests', 'document-request-create', 'document-request-external', 'document-request-queue',
        'document-request-review', 'document-upload', 'document-review', 'document-revoke', 'document-verify',
        'annual-agreement-info', 'annual-agreement-code', 'annual-agreement-sign', 'annual-agreement-paper');
    if (!in_array($act, $supported, true)) return false;
    $in = body();

    if ($act === 'document-bank') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        $requestedId = text(isset($in['userId']) ? $in['userId'] : '', 60);
        if ($requestedId !== '' && $requestedId !== (string) $me['id'] && !can($me, 'docs.view')) {
            fail('Банк документов другого участника доступен только сотрудникам с правом docs.view.', 403);
        }
        if ($requestedId === '' && !can($me, 'docs.view')) $requestedId = (string) $me['id'];
        $user = $requestedId !== '' ? dv_user($dir, $requestedId) : null;
        if ($requestedId !== '' && !$user) fail('Участник не найден.', 404);
        respond(array(
            'ok' => true,
            'documents' => dv_document_list($dir, $requestedId,
                $requestedId !== '' && $requestedId === (string) $me['id'] && !can($me, 'cards.issue')),
            'requests' => dv_request_list($dir, $requestedId, $requestedId === ''),
            'membershipAgreement' => $requestedId === '' || $requestedId === (string) $me['id']
                ? dv_public_membership($me) : dv_public_membership($user),
            'agreementTerms' => dv_agreement_terms_public(dv_agreement_terms($dir,
                $requestedId === '' || $requestedId === (string) $me['id'] ? $me : $user)),
            'signatureSetup' => array('configured' => count(array_filter(dv_org_signers(), function ($s) { return !empty($s['available']); })) === 2,
                'signers' => dv_org_signers()),
        ));
    }

    if ($act === 'document-requests') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        $requestedId = text(isset($in['userId']) ? $in['userId'] : '', 60);
        if ($requestedId !== '' && $requestedId !== (string) $me['id'] && !can($me, 'docs.view')) fail('Нет доступа к заявкам участника.', 403);
        if ($requestedId === '' && !can($me, 'docs.view')) $requestedId = (string) $me['id'];
        respond(array('ok' => true, 'requests' => dv_request_list($dir, $requestedId, $requestedId === '')));
    }

    if ($act === 'document-request-create') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        require_verified($me);
        $type = text(isset($in['type']) ? $in['type'] : '', 40);
        $labels = array('authorship' => 'Справка об авторстве', 'press_card' => 'Документ о пресс-карте',
            'school' => 'Справка о медиашколе', 'contract' => 'Соглашение', 'other' => 'Другой документ');
        if (!isset($labels[$type])) fail('Выберите вид документа из списка.');
        $purpose = text(isset($in['purpose']) ? $in['purpose'] : '', 800);
        if (slen($purpose) < 10) fail('Опишите, для чего нужен документ (не короче 10 символов).');
        $rows = dv_read_requests($dir);
        $open = 0;
        foreach ($rows as $row) if ((string) (isset($row['userId']) ? $row['userId'] : '') === (string) $me['id'] &&
            in_array((string) (isset($row['status']) ? $row['status'] : ''), array('pending', 'in_review'), true)) $open++;
        if ($open >= 10) fail('У вас уже есть 10 незакрытых заявок. Дождитесь ответа редакции.', 429);
        $request = array(
            'id' => new_id('dreq_'), 'userId' => (string) $me['id'], 'requesterType' => 'participant',
            'requesterName' => (string) $me['name'], 'requesterEmail' => (string) $me['email'],
            'type' => $type, 'typeLabel' => $labels[$type],
            'purpose' => $purpose, 'status' => 'pending', 'note' => '', 'documentId' => '',
            'createdAt' => date('c'), 'updatedAt' => date('c'),
            'history' => array(array('at' => date('c'), 'by' => (string) $me['name'], 'status' => 'pending')),
        );
        $rows[] = $request;
        if (!write_json(dv_requests_file($dir), $rows)) fail('Заявка не сохранилась.', 500);
        audit_log($dir, (string) $me['email'], 'запрос документа', $labels[$type] . ' · ' . $request['id']);
        mail_notify($dir, 'document_request_new', 'support@smenakontenta.ru', array(
            'name' => (string) $me['name'], 'type' => $labels[$type], 'request_id' => $request['id'],
            'purpose' => $purpose, 'url' => 'https://smenakontenta.ru/admin/?tab=documents',
        ), array('dedupe' => 'document-request:' . $request['id']));
        respond(array('ok' => true, 'request' => dv_request_public($dir, $request)));
    }

    if ($act === 'document-request-external') {
        $me = require_confirm($dir, $in, 'docs.manage');
        $ownerId = text(isset($in['userId']) ? $in['userId'] : '', 60);
        $owner = dv_user($dir, $ownerId);
        if (!$owner || (isset($owner['status']) && $owner['status'] === 'deleted')) fail('Участник не найден.', 404);
        $type = text(isset($in['type']) ? $in['type'] : '', 40);
        $labels = array('authorship' => 'Справка об авторстве', 'press_card' => 'Документ о пресс-карте',
            'school' => 'Справка о медиашколе', 'contract' => 'Соглашение', 'other' => 'Другой документ');
        if (!isset($labels[$type])) fail('Выберите вид документа из списка.');
        $requesterName = text(isset($in['requesterName']) ? $in['requesterName'] : '', 160);
        $requesterEmail = norm_email(isset($in['requesterEmail']) ? $in['requesterEmail'] : '');
        $purpose = text(isset($in['purpose']) ? $in['purpose'] : '', 800);
        if (slen($requesterName) < 3) fail('Укажите имя представителя или организацию-заявителя.');
        if (slen($purpose) < 10) fail('Опишите, какой документ запросила организация (не короче 10 символов).');
        $rows = dv_read_requests($dir);
        if (count($rows) >= 20000) fail('Достигнут предел журнала запросов.', 507);
        $now = date('c');
        $request = array(
            'id' => new_id('dreq_'), 'userId' => $ownerId, 'requesterType' => 'external',
            'requesterName' => $requesterName, 'requesterEmail' => $requesterEmail,
            'type' => $type, 'typeLabel' => $labels[$type], 'purpose' => $purpose,
            'status' => 'pending', 'note' => '', 'documentId' => '', 'createdAt' => $now, 'updatedAt' => $now,
            'history' => array(array('at' => $now, 'by' => (string) $me['name'], 'status' => 'pending')),
        );
        $rows[] = $request;
        if (!write_json(dv_requests_file($dir), $rows)) fail('Внешний запрос не сохранился.', 500);
        audit_log($dir, (string) $me['email'], 'внешний запрос документа', $requesterName . ' → ' . $ownerId . ' · ' . $type);
        respond(array('ok' => true, 'request' => dv_request_public($dir, $request, true)));
    }

    if ($act === 'document-request-queue') {
        $me = require_staff($dir, $in, 'docs.manage');
        respond(array('ok' => true, 'requests' => dv_request_list($dir, '', true),
            'documents' => can($me, 'docs.view') ? dv_document_list($dir, '') : dv_review_queue_documents($dir)));
    }

    if ($act === 'document-request-review') {
        $me = require_confirm($dir, $in, 'docs.manage');
        $id = text(isset($in['id']) ? $in['id'] : '', 60);
        $status = text(isset($in['status']) ? $in['status'] : '', 30);
        $note = text(isset($in['note']) ? $in['note'] : '', 800);
        if (!in_array($status, array('in_review', 'rejected'), true)) fail('Неизвестный статус заявки.');
        if ($status === 'rejected' && slen($note) < 5) fail('Для отказа укажите причину (не короче 5 символов).');
        $rows = dv_read_requests($dir); $found = -1;
        foreach ($rows as $i => $row) if ((string) (isset($row['id']) ? $row['id'] : '') === $id) { $found = $i; break; }
        if ($found < 0) fail('Заявка не найдена.', 404);
        if (in_array((string) $rows[$found]['status'], array('issued', 'rejected'), true)) fail('Заявка уже закрыта.', 409);
        if ($status === 'in_review' && (string) (isset($rows[$found]['status']) ? $rows[$found]['status'] : '') !== 'pending') {
            fail('Заявка уже взята в работу. Обновите очередь.', 409);
        }
        $rows[$found]['status'] = $status; $rows[$found]['note'] = $note; $rows[$found]['updatedAt'] = date('c');
        $rows[$found]['history'][] = array('at' => date('c'), 'by' => (string) $me['name'], 'status' => $status, 'note' => $note);
        if (!write_json(dv_requests_file($dir), $rows)) fail('Не удалось сохранить решение.', 500);
        $owner = dv_user($dir, (string) $rows[$found]['userId']);
        if ($owner && !empty($owner['email'])) mail_notify($dir, 'document_request_update', (string) $owner['email'], array(
            'name' => (string) $owner['name'], 'type' => (string) $rows[$found]['typeLabel'],
            'status' => $status === 'in_review' ? 'принята в работу' : 'отклонена', 'note' => $note,
            'url' => 'https://smenakontenta.ru/profile',
        ), array('dedupe' => 'document-request-status:' . $id . ':' . $status));
        audit_log($dir, (string) $me['email'], 'заявка на документ', $id . ' → ' . $status);
        respond(array('ok' => true, 'request' => dv_request_public($dir, $rows[$found], true)));
    }

    if ($act === 'document-upload') {
        $me = require_confirm($dir, $in, 'docs.manage');
        $ownerId = text(isset($in['userId']) ? $in['userId'] : '', 60);
        $owner = dv_user($dir, $ownerId);
        if (!$owner || (isset($owner['status']) && $owner['status'] === 'deleted')) fail('Участник не найден.', 404);
        $type = text(isset($in['type']) ? $in['type'] : 'other', 40);
        $labels = array('authorship' => 'Справка об авторстве', 'press_card' => 'Документ о пресс-карте',
            'school' => 'Справка о медиашколе', 'contract' => 'Договор / соглашение', 'other' => 'Другой документ');
        if (!isset($labels[$type])) fail('Выберите тип документа.');
        $title = text(isset($in['title']) ? $in['title'] : $labels[$type], 160);
        if ($title === '') $title = $labels[$type];
        $description = text(isset($in['description']) ? $in['description'] : '', 800);
        $error = '';
        $file = data_url_file(isset($in['data']) ? $in['data'] : '', array('application/pdf' => 'pdf'), 7500000, $error);
        if (!$file) fail($error !== '' ? $error : 'Загрузите PDF. Фотографии и изображения как официальный документ не принимаются.', 413);
        if (!dv_pdf_valid($file['bin'])) fail('Файл не похож на завершённый PDF: проверьте файл или пересохраните его. Фотография/JPG не считается PDF-документом.');
        $requestId = text(isset($in['requestId']) ? $in['requestId'] : '', 60);
        if ($requestId !== '') {
            $requests = dv_read_requests($dir); $matched = false;
            foreach ($requests as $request) {
                if ((string) (isset($request['id']) ? $request['id'] : '') === $requestId &&
                    (string) (isset($request['userId']) ? $request['userId'] : '') === $ownerId &&
                    (string) (isset($request['status']) ? $request['status'] : '') === 'in_review' &&
                    (string) (isset($request['type']) ? $request['type'] : '') === $type) { $matched = true; break; }
            }
            if (!$matched) fail('Заявка не найдена, уже закрыта или относится к другому участнику.', 409);
        }
        $docNo = dv_doc_number('UP');
        $result = dv_pdf_storage_record($dir, $ownerId, $type, $title, 'document-' . strtolower($docNo) . '.pdf', $file['bin'], $me,
            array('source' => 'admin_upload', 'status' => 'pending_review', 'reviewStatus' => 'pending',
                'docNumber' => $docNo, 'signingMethod' => 'uploaded_pdf_not_signature_verified', 'signers' => array(), 'requestId' => $requestId,
                'metadata' => array('description' => $description, 'uploadedPdfValidated' => true,
                    'signatureInspection' => 'not_verified', 'formatValidated' => 'application/pdf')));
        if (!$result) fail('Не удалось сохранить документ в закрытом хранилище. Повторите позже.', 500);
        $public = dv_public_document($dir, $result['record'], true);
        respond(array('ok' => true, 'document' => $public,
            'message' => 'PDF сохранён в закрытом банке и ожидает проверки редакцией. Подписи и полномочия файла сайтом не подтверждены.'));
    }

    if ($act === 'document-review') {
        $me = require_confirm($dir, $in, 'docs.manage');
        $id = text(isset($in['id']) ? $in['id'] : '', 60);
        $decision = text(isset($in['decision']) ? $in['decision'] : '', 20);
        $note = text(isset($in['note']) ? $in['note'] : '', 800);
        if (!in_array($decision, array('approved', 'rejected'), true)) fail('Выберите решение: проверено редакцией или возвращено.', 400);
        if ($decision === 'rejected' && slen($note) < 5) fail('Для возврата укажите замечание (не короче 5 символов).');
        $rows = dv_read_documents($dir); $found = -1;
        foreach ($rows as $i => $record) if ((string) (isset($record['id']) ? $record['id'] : '') === $id) { $found = $i; break; }
        if ($found < 0) fail('Документ не найден.', 404);
        if ((string) (isset($rows[$found]['source']) ? $rows[$found]['source'] : '') !== 'admin_upload' ||
            (string) (isset($rows[$found]['status']) ? $rows[$found]['status'] : '') !== 'pending_review') {
            fail('Проверяется только загруженный PDF, ожидающий редакционного решения.', 409);
        }
        if (!dv_document_file_ok($dir, $rows[$found])) fail('Файл или контрольная сумма изменились. Проверку остановили.', 409);
        $requestId = (string) (isset($rows[$found]['requestId']) ? $rows[$found]['requestId'] : '');
        $requests = array(); $requestIndex = -1;
        if ($requestId !== '') {
            $requests = dv_read_requests($dir);
            foreach ($requests as $ri => $request) {
                if ((string) (isset($request['id']) ? $request['id'] : '') !== $requestId ||
                    (string) (isset($request['userId']) ? $request['userId'] : '') !== (string) $rows[$found]['ownerId']) continue;
                if ((string) (isset($request['status']) ? $request['status'] : '') !== 'in_review') {
                    fail('Статус связанной заявки изменился. Обновите очередь перед проверкой.', 409);
                }
                $requestIndex = $ri; break;
            }
            if ($requestIndex < 0) fail('Связанная заявка не найдена. Проверку остановили.', 409);
        }

        $now = date('c');
        $originalRows = $rows;
        $rows[$found]['reviewStatus'] = $decision === 'approved' ? 'reviewed' : 'rejected';
        $rows[$found]['status'] = $decision === 'approved' ? 'issued' : 'rejected';
        $rows[$found]['reviewedAt'] = $now;
        $rows[$found]['reviewedBy'] = isset($me['name']) ? (string) $me['name'] : (string) $me['email'];
        $rows[$found]['reviewNote'] = $note;
        if (!isset($rows[$found]['metadata']) || !is_array($rows[$found]['metadata'])) $rows[$found]['metadata'] = array();
        $rows[$found]['metadata']['signatureInspection'] = 'not_verified_by_site';
        $rows[$found]['metadata']['editorialReview'] = $decision === 'approved'
            ? 'file_reviewed_by_staff_not_authenticity_certificate' : 'returned_by_staff';
        $rows[$found] = dv_record_seal($dir, $rows[$found]);
        if (empty($rows[$found]['integrity']) || !write_json(dv_documents_file($dir), $rows)) fail('Не удалось сохранить проверку.', 500);

        if ($requestIndex >= 0) {
            $requests[$requestIndex]['status'] = $decision === 'approved' ? 'issued' : 'in_review';
            $requests[$requestIndex]['documentId'] = $decision === 'approved' ? $id : '';
            $requests[$requestIndex]['note'] = $note;
            $requests[$requestIndex]['updatedAt'] = $now;
            if (!isset($requests[$requestIndex]['history']) || !is_array($requests[$requestIndex]['history'])) $requests[$requestIndex]['history'] = array();
            $requests[$requestIndex]['history'][] = array('at' => $now, 'by' => (string) $me['name'],
                'status' => $decision === 'approved' ? 'issued' : 'in_review', 'note' => $note, 'documentId' => $id);
            if (!write_json(dv_requests_file($dir), $requests)) {
                if (!write_json(dv_documents_file($dir), $originalRows)) {
                    audit_log($dir, (string) $me['email'], 'ошибка проверки документа', $id . ' · не удалось откатить запись');
                }
                fail('Не удалось связать решение с заявкой. Изменения документа отменены; обновите очередь и повторите.', 500);
            }
            $request = $requests[$requestIndex];
            $owner = dv_user($dir, (string) $rows[$found]['ownerId']);
            if ($owner && !empty($owner['email'])) mail_notify($dir, 'document_request_update', (string) $owner['email'], array(
                'name' => (string) $owner['name'], 'type' => (string) (isset($request['typeLabel']) ? $request['typeLabel'] : 'документ'),
                'status' => $decision === 'approved' ? 'готов и доступен в личном кабинете' : 'возвращён на доработку',
                'note' => $note !== '' ? $note : 'Документ просмотрен редакцией. Подписи внешнего файла сайтом не удостоверяются.',
                'url' => 'https://smenakontenta.ru/profile',
            ), array('dedupe' => 'document-request-review:' . $requestId . ':' . $decision . ':' . $now));
        }
        audit_log($dir, (string) $me['email'], 'проверка загруженного PDF', $id . ' → ' . $decision . ($note !== '' ? ' · ' . $note : ''));
        respond(array('ok' => true, 'document' => dv_public_document($dir, $rows[$found], true),
            'notice' => 'Проверка редакцией не подтверждает подлинность файла, полномочия внешнего подписанта или юридическую силу его подписи.'));
    }

    if ($act === 'document-revoke') {
        $me = require_confirm($dir, $in, 'docs.manage');
        $id = text(isset($in['id']) ? $in['id'] : '', 60);
        $reason = text(isset($in['reason']) ? $in['reason'] : '', 800);
        if (slen($reason) < 5) fail('Для отзыва укажите основание.');
        $rows = dv_read_documents($dir); $found = -1;
        foreach ($rows as $i => $record) if ((string) (isset($record['id']) ? $record['id'] : '') === $id) { $found = $i; break; }
        if ($found < 0) fail('Документ не найден.', 404);
        if (!empty($rows[$found]['revokedAt'])) fail('Документ уже отозван.', 409);
        $rows[$found]['status'] = 'revoked'; $rows[$found]['revokedAt'] = date('c');
        $rows[$found]['revokedBy'] = isset($me['name']) ? (string) $me['name'] : (string) $me['email'];
        $rows[$found]['revocationReason'] = $reason;
        $rows[$found] = dv_record_seal($dir, $rows[$found]);
        if (empty($rows[$found]['integrity']) || !write_json(dv_documents_file($dir), $rows)) fail('Не удалось записать отзыв.', 500);
        audit_log($dir, (string) $me['email'], 'отзыв документа', $id . ' · ' . $reason);
        respond(array('ok' => true, 'document' => dv_public_document($dir, $rows[$found], true)));
    }

    if ($act === 'document-verify') {
        check_verify_rate($dir);
        $number = strtoupper(preg_replace('/\s+/', '', text(isset($in['number']) ? $in['number'] : '', 80)));
        $code = strtoupper(preg_replace('/\s+/', '', text(isset($in['code']) ? $in['code'] : '', 20)));
        if ($number === '' || $code === '') fail('Введите номер документа и код проверки из PDF.');
        foreach (dv_read_documents($dir) as $record) {
            if (strtoupper((string) (isset($record['docNumber']) ? $record['docNumber'] : '')) !== $number) continue;
            $expected = isset($record['verificationHash']) ? (string) $record['verificationHash'] : '';
            $codeValid = $expected !== '' && hash_equals($expected, hash('sha256', $code));
            $fileValid = dv_document_file_ok($dir, $record);
            if (!$codeValid || !$fileValid) break;
            $owner = dv_user($dir, (string) $record['ownerId']);
            $revoked = !empty($record['revokedAt']) || (isset($record['status']) && $record['status'] === 'revoked');
            $expiresAt = isset($record['metadata']['expiresAt']) ? (string) $record['metadata']['expiresAt'] : '';
            $expiresTs = $expiresAt !== '' ? strtotime($expiresAt) : false;
            $expired = $expiresTs !== false && $expiresTs < time();
            respond(array('ok' => true, 'found' => true, 'valid' => !$revoked && !$expired,
                'status' => $revoked ? 'revoked' : ($expired ? 'expired' : 'valid'),
                'document' => array('number' => (string) $record['docNumber'], 'type' => (string) $record['type'],
                    'title' => (string) $record['title'], 'ownerName' => $owner && isset($owner['name']) ? (string) $owner['name'] : '',
                    'issuedAt' => (string) $record['createdAt'], 'expiresAt' => $expiresAt,
                    'sha256' => (string) $record['sha256'],
                    'revokedAt' => isset($record['revokedAt']) ? (string) $record['revokedAt'] : '',
                    'revocationReason' => isset($record['revocationReason']) ? (string) $record['revocationReason'] : '')));
        }
        respond(array('ok' => true, 'found' => false, 'valid' => false,
            'error' => 'Документ не найден, код не совпадает или целостность PDF нарушена.'));
    }

    if ($act === 'annual-agreement-info') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        $terms = dv_agreement_terms($dir, $me);
        respond(array('ok' => true, 'membershipAgreement' => dv_public_membership($me),
            'agreementTerms' => dv_agreement_terms_public($terms),
            'signatureSetup' => array('configured' => count(array_filter(dv_org_signers(), function ($signer) { return !empty($signer['available']); })) === 2,
                'signers' => dv_org_signers())));
    }

    if ($act === 'annual-agreement-code') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        require_verified($me);
        if (empty($me['email'])) fail('У аккаунта нет подтверждённой почты.', 409);
        $currentAgreement = isset($me['membershipAgreement']) && is_array($me['membershipAgreement']) ? $me['membershipAgreement'] : array();
        if (isset($currentAgreement['status']) && $currentAgreement['status'] === 'active' && dv_membership_active($me)) {
            fail('Соглашение действует до ' . (string) (isset($currentAgreement['expiresAt']) ? $currentAgreement['expiresAt'] : '') .
                '. Новый код можно запросить после истечения срока.', 409);
        }
        dv_require_org_signatures();
        $challenges = read_json(dv_sign_challenges_file($dir), array());
        if (!is_array($challenges)) $challenges = array();
        $id = (string) $me['id']; $now = time();
        if (isset($challenges[$id]['sentAt']) && $now - (int) $challenges[$id]['sentAt'] < 60) {
            fail('Подождите ' . (60 - ($now - (int) $challenges[$id]['sentAt'])) . ' секунд перед повторным запросом кода.', 429);
        }
        $terms = dv_agreement_terms($dir, $me);
        if (!$terms) fail('Подписание отключено: утверждённый текст соглашения ещё не загружен.', 503);
        $digest = dv_agreement_digest($terms);
        $code = (string) random_int(100000, 999999);
        $challenge = array('id' => new_id('agc_'), 'hash' => password_hash($code, PASSWORD_DEFAULT),
            'digest' => $digest, 'issuedAt' => date('c'), 'sentAt' => $now, 'expiresAt' => $now + 600, 'tries' => 0);
        $challenges[$id] = $challenge;
        if (!write_json(dv_sign_challenges_file($dir), $challenges)) fail('Не удалось создать проверочный код.', 503);
        $sent = mail_notify($dir, 'annual_agreement_code', (string) $me['email'], array(
            'name' => (string) $me['name'], 'code' => $code, 'minutes' => '10', 'agreement' => $terms['title'],
        ), array('dedupe' => '', 'by' => (string) $me['email']));
        if (!$sent) {
            unset($challenges[$id]); write_json(dv_sign_challenges_file($dir), $challenges);
            fail('Письмо с кодом не отправлено. Подписание не началось; проверьте подключение почты.', 503);
        }
        respond(array('ok' => true, 'sent' => true, 'email' => (string) $me['email'], 'minutes' => 10));
    }

    if ($act === 'annual-agreement-sign') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        require_verified($me);
        dv_require_org_signatures();
        $code = preg_replace('/\D/', '', (string) (isset($in['code']) ? $in['code'] : ''));
        if (!preg_match('/^\d{6}$/', $code)) fail('Введите шесть цифр из письма.');
        $challenges = read_json(dv_sign_challenges_file($dir), array());
        $userId = (string) $me['id'];
        if (!is_array($challenges) || !isset($challenges[$userId])) fail('Сначала запросите новый код подписи.', 409);
        $challenge = $challenges[$userId];
        if ((int) $challenge['expiresAt'] < time() || (int) $challenge['tries'] >= 5) {
            unset($challenges[$userId]); write_json(dv_sign_challenges_file($dir), $challenges);
            fail('Код истёк или превышено число попыток. Запросите новый.', 401);
        }
        $terms = dv_agreement_terms($dir, $me);
        if (!$terms) fail('Подписание отключено: утверждённый текст соглашения ещё не загружен.', 503);
        $digest = dv_agreement_digest($terms);
        if (!hash_equals((string) $challenge['digest'], $digest)) fail('Условия соглашения изменились. Запросите новый код и перечитайте текст.', 409);
        if (!password_verify($code, (string) $challenge['hash'])) {
            $challenges[$userId]['tries'] = (int) $challenge['tries'] + 1;
            write_json(dv_sign_challenges_file($dir), $challenges);
            security_event($dir, 'agreement.signature_code_failure', (string) $me['email'], 'wrong_code');
            fail('Код не подошёл. Осталось попыток: ' . max(0, 4 - (int) $challenge['tries']) . '.', 401);
        }

        $currentAgreement = isset($me['membershipAgreement']) && is_array($me['membershipAgreement']) ? $me['membershipAgreement'] : array();
        if (isset($currentAgreement['status']) && $currentAgreement['status'] === 'active' && dv_membership_active($me)) {
            unset($challenges[$userId]); write_json(dv_sign_challenges_file($dir), $challenges);
            fail('У вас уже действует соглашение до ' . (string) $currentAgreement['expiresAt'] . '.', 409);
        }
        $now = time(); $signedAt = date('c', $now); $expiresAt = date('c', strtotime('+1 year', $now));
        $docNo = dv_doc_number('DOG'); $verifyCode = dv_code(10);
        $bytes = annual_agreement_pdf_bytes($me, $terms, $docNo, $verifyCode, $signedAt, $expiresAt, true);
        $orgSigners = dv_require_org_signatures();
        $signers = array();
        foreach ($orgSigners as $signer) {
            $signers[] = array('id' => $signer['id'], 'name' => $signer['name'], 'role' => $signer['role'], 'method' => 'facsimile', 'signedAt' => $signedAt);
        }
        $signers[] = array('id' => $userId, 'name' => (string) $me['name'], 'role' => 'Участник · подтверждение кода на подтверждённой почте',
            'method' => 'email_otp', 'signedAt' => $signedAt);
        $stored = dv_pdf_storage_record($dir, $userId, 'annual_agreement', $terms['title'], 'soglashenie-' . strtolower($docNo) . '.pdf', $bytes, $me,
            array('docNumber' => $docNo, 'verificationCode' => $verifyCode, 'signingMethod' => 'email_otp_plus_org_facsimile',
                'signers' => $signers, 'metadata' => array('termsVersion' => $terms['version'], 'termsDigest' => $digest,
                    'signedAt' => $signedAt, 'expiresAt' => $expiresAt, 'internalSignature' => true)));
        if (!$stored) fail('Не удалось записать подписанный договор в закрытое хранилище.', 500);

        $users = read_users($dir); $saved = false;
        foreach ($users as $i => $user) {
            if ((string) (isset($user['id']) ? $user['id'] : '') !== $userId) continue;
            $users[$i]['membershipAgreement'] = array('status' => 'active', 'termsVersion' => $terms['version'],
                'documentId' => $stored['record']['id'], 'docNumber' => $docNo, 'startsAt' => $signedAt,
                'expiresAt' => $expiresAt, 'signedAt' => $signedAt, 'signatureMethod' => 'email_otp',
                'termsDigest' => $digest, 'verificationCodeHash' => hash('sha256', $verifyCode));
            $saved = true; break;
        }
        if (!$saved || !write_json(users_file($dir), $users)) fail('PDF создан, но срок участия не записан. Обратитесь в поддержку, не отправляйте повторное подписание.', 500);
        unset($challenges[$userId]); write_json(dv_sign_challenges_file($dir), $challenges);
        audit_log($dir, (string) $me['email'], 'подписание соглашения', $docNo . ' · действует до ' . $expiresAt);
        mail_notify($dir, 'annual_agreement_signed', (string) $me['email'], array(
            'name' => (string) $me['name'], 'doc_number' => $docNo, 'expires_at' => $expiresAt,
            'url' => 'https://smenakontenta.ru/profile',
        ), array('dedupe' => 'annual-agreement:' . $stored['record']['id']));
        respond(array('ok' => true, 'document' => dv_public_document($dir, $stored['record']),
            'verificationCode' => $verifyCode, 'membershipAgreement' => dv_public_membership($users[$i])));
    }

    if ($act === 'annual-agreement-paper') {
        $me = user_by_token($dir, isset($in['token']) ? (string) $in['token'] : '');
        if (!$me) fail('Нужно войти в аккаунт.', 401);
        require_verified($me);
        $terms = dv_agreement_terms($dir, $me);
        if (!$terms) fail('Бумажная форма недоступна: утверждённый текст соглашения ещё не загружен.', 503);
        $docNo = dv_doc_number('PAPER');
        $bytes = annual_agreement_pdf_bytes($me, $terms, $docNo, '', '', '', false);
        audit_log($dir, (string) $me['email'], 'печать формы соглашения', $docNo);
        respond(array('ok' => true, 'filename' => 'soglashenie-dlya-pechati.pdf', 'mime' => 'application/pdf', 'data' => base64_encode($bytes),
            'message' => 'Это незаполненная для подписания бумажная форма. Она не активирует договор и не замораживает аккаунт. Адрес центрального аппарата пока не настроен.'));
    }

    return false;
}
