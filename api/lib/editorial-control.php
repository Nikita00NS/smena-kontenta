<?php
/* ============================================================================
   УПРАВЛЕНИЕ РЕДАКЦИЯМИ

   Изолированное пространство редакции: должности и назначения, материалы,
   документы/постановления, выборы, вето и режимы работы. Запись хранится
   отдельно от публичных данных. Все изменения проходят серверную проверку
   полномочий, области редакции и подтверждение кодом из почты.

   Тексты режимов и документов — только данные. Они никогда не исполняются.
   ========================================================================== */

function ec_file($dir) { return $dir . '/editorial-governance.json'; }

function ec_all($dir) {
    $all = read_json(ec_file($dir), array());
    return is_array($all) ? $all : array();
}

function ec_default_positions() {
    return array(
        array(
            'id' => 'ep_chief_editor', 'title' => 'Главный редактор',
            'duties' => 'Руководит выпуском материалов редакции, отвечает за редакционный план и итоговое согласование.',
            'powers' => array('materials.review', 'documents.manage'), 'active' => true,
            'version' => 1, 'history' => array(), 'system' => true,
        ),
        array(
            'id' => 'ep_editor', 'title' => 'Редактор',
            'duties' => 'Проверяет материалы, факты, подписи и соблюдение редакционных правил.',
            'powers' => array('materials.review', 'documents.review'), 'active' => true,
            'version' => 1, 'history' => array(), 'system' => true,
        ),
        array(
            'id' => 'ep_author', 'title' => 'Автор редакции',
            'duties' => 'Готовит материалы и соблюдает редакционные правила.',
            'powers' => array(), 'active' => true,
            'version' => 1, 'history' => array(), 'system' => true,
        ),
    );
}

function ec_document_review_items() {
    return array(
        'complete' => 'Все обязательные разделы заполнены',
        'facts' => 'Факты, даты и имена перепроверены',
        'sources' => 'Источники указаны и доступны для проверки',
        'privacy' => 'Права на изображения и персональные данные проверены',
        'language' => 'Текст вычитан; форматирование и ссылки проверены',
    );
}

function ec_document_review_blank_checklist() {
    $out = array();
    foreach (ec_document_review_items() as $key => $label) $out[$key] = array('checked' => false, 'note' => '');
    return $out;
}

function ec_workspace($dir, $editorialId) {
    $all = ec_all($dir);
    $ws = isset($all[$editorialId]) && is_array($all[$editorialId]) ? $all[$editorialId] : array();
    $defaults = array(
        'editorialId' => $editorialId,
        'version' => 1,
        'positions' => ec_default_positions(),
        'appointments' => array(),
        'documents' => array(),
        'modes' => array(),
        'elections' => array(),
        'vetoes' => array(),
        'history' => array(),
        'updatedAt' => '',
    );
    foreach ($defaults as $key => $value) {
        if (!isset($ws[$key]) || !is_array($ws[$key]) && is_array($value)) $ws[$key] = $value;
        elseif (!array_key_exists($key, $ws)) $ws[$key] = $value;
    }
    if (!$ws['positions']) $ws['positions'] = ec_default_positions();
    foreach ($ws['documents'] as $i => $document) {
        if (!is_array($document)) continue;
        if (!array_key_exists('signatureRequired', $document)) $document['signatureRequired'] = true;
        if (!isset($document['signatureEvents']) || !is_array($document['signatureEvents'])) $document['signatureEvents'] = array();
        if (!isset($document['version'])) $document['version'] = 1;
        if (!isset($document['history']) || !is_array($document['history'])) $document['history'] = array();
        if (!isset($document['reviewStatus']) || !in_array($document['reviewStatus'], array('draft', 'pending_review', 'changes_requested', 'approved', 'archived'), true)) {
            $document['reviewStatus'] = isset($document['status']) && $document['status'] === 'published' ? 'approved' :
                (isset($document['status']) && $document['status'] === 'archived' ? 'archived' : 'draft');
        }
        if (!isset($document['assignedReviewerId'])) $document['assignedReviewerId'] = '';
        if (!isset($document['assignedReviewerName'])) $document['assignedReviewerName'] = '';
        if (!isset($document['submittedById'])) $document['submittedById'] = '';
        if (!isset($document['submittedByName'])) $document['submittedByName'] = '';
        if (!isset($document['reviewHistory']) || !is_array($document['reviewHistory'])) $document['reviewHistory'] = array();
        $rawChecklist = isset($document['reviewChecklist']) && is_array($document['reviewChecklist']) ? $document['reviewChecklist'] : array();
        $checklist = ec_document_review_blank_checklist();
        foreach ($checklist as $key => $item) {
            if (isset($rawChecklist[$key]) && is_array($rawChecklist[$key])) {
                $checklist[$key] = array(
                    'checked' => !empty($rawChecklist[$key]['checked']),
                    'note' => text(isset($rawChecklist[$key]['note']) ? $rawChecklist[$key]['note'] : '', 300),
                );
            } elseif (isset($rawChecklist[$key]) && is_bool($rawChecklist[$key])) {
                $checklist[$key]['checked'] = $rawChecklist[$key];
            }
        }
        $document['reviewChecklist'] = $checklist;
        $ws['documents'][$i] = $document;
    }
    return $ws;
}

function ec_editorial($dir, $id) {
    foreach (read_editorials($dir) as $editorial) {
        if (isset($editorial['id']) && (string) $editorial['id'] === (string) $id) return $editorial;
    }
    return null;
}

function ec_safe_id($value, $max = 80) {
    $id = text(is_string($value) ? $value : '', $max);
    return preg_match('/^[A-Za-z0-9_-]{3,80}$/', $id) ? $id : '';
}

function ec_user($dir, $id) {
    foreach (read_users($dir) as $user) {
        if (isset($user['id']) && (string) $user['id'] === (string) $id) return $user;
    }
    return null;
}

function ec_is_owner($user) {
    return $user && isset($user['access']) && $user['access'] === 'Сооснователь';
}

function ec_is_root($user) {
    return $user && can($user, '*');
}

function ec_item_active($item) {
    if (!is_array($item) || (isset($item['status']) && $item['status'] !== 'active')) return false;
    $now = time();
    $start = isset($item['startAt']) && $item['startAt'] !== '' ? strtotime((string) $item['startAt']) : 0;
    $end = isset($item['endAt']) && $item['endAt'] !== '' ? strtotime((string) $item['endAt']) : 0;
    if ($start && $start > $now) return false;
    if ($end && $end < $now) return false;
    return true;
}

function ec_active_appointments($ws, $userId = '') {
    $out = array();
    foreach ($ws['appointments'] as $appointment) {
        if (!ec_item_active($appointment)) continue;
        if ($userId !== '' && (string) (isset($appointment['userId']) ? $appointment['userId'] : '') !== (string) $userId) continue;
        $out[] = $appointment;
    }
    return $out;
}

function ec_member_ids($dir, $editorial, $ws) {
    $ids = array();
    $founder = isset($editorial['founderId']) ? (string) $editorial['founderId'] : '';
    foreach (read_users($dir) as $user) {
        if (!isset($user['id']) || (isset($user['status']) && in_array($user['status'], array('deleted', 'suspended'), true))) continue;
        $id = (string) $user['id'];
        if ((isset($user['editorialId']) && (string) $user['editorialId'] === (string) $editorial['id']) || $id === $founder) $ids[$id] = true;
    }
    foreach ($ws['appointments'] as $appointment) {
        if (isset($appointment['userId']) && ec_item_active($appointment)) $ids[(string) $appointment['userId']] = true;
    }
    return array_keys($ids);
}

function ec_is_member($dir, $editorial, $ws, $user) {
    if (!$user || !isset($user['id'])) return false;
    return in_array((string) $user['id'], ec_member_ids($dir, $editorial, $ws), true);
}

function ec_can_view($dir, $editorial, $ws, $user) {
    if (!$user) return false;
    if (can($user, 'editorials.appoint') || can($user, '*')) return true;
    return ec_is_member($dir, $editorial, $ws, $user);
}

/* Вышестоящая администрация видит все редакции. Локальная роль действует
   только внутри своей редакции; права должности не превращаются в глобальную роль. */
function ec_has_power($dir, $editorial, $ws, $user, $power) {
    if (!$user) return false;
    if (can($user, '*') || can($user, 'editorials.appoint')) return true;
    if (!ec_is_member($dir, $editorial, $ws, $user)) return false;
    if (can($user, 'editorials.manage') &&
        ((isset($editorial['founderId']) && (string) $editorial['founderId'] === (string) $user['id']) ||
         (isset($user['editorialId']) && (string) $user['editorialId'] === (string) $editorial['id']))) return true;
    foreach (ec_active_appointments($ws, (string) $user['id']) as $appointment) {
        $powers = isset($appointment['powers']) && is_array($appointment['powers']) ? $appointment['powers'] : array();
        if (in_array('workspace.manage', $powers, true) || in_array($power, $powers, true) ||
            ($power === 'documents.review' && in_array('documents.manage', $powers, true))) return true;
    }
    return false;
}

function ec_require($dir, $in, $editorialId, $power, $confirmed) {
    $user = require_staff($dir, $in, '');
    $editorial = ec_editorial($dir, $editorialId);
    if (!$editorial) fail('Редакция не найдена.', 404);
    $ws = ec_workspace($dir, $editorialId);
    if (!ec_has_power($dir, $editorial, $ws, $user, $power)) {
        fail('Нет полномочий «' . $power . '» в этой редакции.', 403);
    }
    if ($confirmed) $user = require_confirm($dir, $in, '');
    return array($user, $editorial, $ws);
}

function ec_history($ws, $user, $action, $details) {
    $ws['history'][] = array(
        'id' => new_id('eh_'), 'at' => date('c'),
        'by' => isset($user['name']) ? (string) $user['name'] : 'Система',
        'userId' => isset($user['id']) ? (string) $user['id'] : '',
        'action' => text($action, 60), 'details' => text($details, 500),
    );
    if (count($ws['history']) > 500) $ws['history'] = array_slice($ws['history'], -500);
    $ws['version'] = max(1, (int) $ws['version']) + 1;
    $ws['updatedAt'] = date('c');
    return $ws;
}

function ec_commit($dir, $editorial, $ws, $user, $action, $details) {
    $id = (string) $editorial['id'];
    $ws = ec_history($ws, $user, $action, $details);
    $all = ec_all($dir);
    $all[$id] = $ws;
    if (!write_json(ec_file($dir), $all)) fail('Не удалось сохранить пространство редакции.', 500);
    audit_log($dir, (string) $user['email'], 'editorial-' . $action,
        (string) $editorial['name'] . ' · ' . text($details, 200));
    return $ws;
}

function ec_allowed_powers() {
    return array('workspace.manage', 'staff.manage', 'materials.review', 'documents.review', 'documents.manage',
        'elections.manage', 'veto.issue', 'veto.appeal', 'modes.manage');
}

function ec_powers($raw) {
    if (!is_array($raw)) fail('Полномочия должности переданы неверно.');
    $allowed = ec_allowed_powers();
    $out = array();
    foreach (array_slice($raw, 0, 12) as $power) {
        if (!is_string($power) || !in_array($power, $allowed, true)) fail('В должности есть неизвестное полномочие.');
        if (!in_array($power, $out, true)) $out[] = $power;
    }
    return $out;
}

function ec_ids($raw, $allowed, $label) {
    if (!is_array($raw)) fail($label . ': передан неверный список.');
    $out = array();
    foreach (array_slice($raw, 0, 500) as $id) {
        if (!is_string($id) || !in_array($id, $allowed, true)) fail($label . ': выберите только участников этой редакции.');
        if (!in_array($id, $out, true)) $out[] = $id;
    }
    return $out;
}

function ec_active_mode($ws) {
    $now = time();
    $active = array();
    foreach ($ws['modes'] as $mode) {
        if (!isset($mode['status']) || $mode['status'] !== 'published') continue;
        $start = strtotime((string) (isset($mode['startAt']) ? $mode['startAt'] : ''));
        $end = strtotime((string) (isset($mode['endAt']) ? $mode['endAt'] : ''));
        if ($start && $end && $start <= $now && $now <= $end) $active[] = $mode;
    }
    usort($active, function ($a, $b) {
        return strcmp((string) (isset($b['updatedAt']) ? $b['updatedAt'] : ''), (string) (isset($a['updatedAt']) ? $a['updatedAt'] : ''));
    });
    return count($active) ? $active[0] : null;
}

function ec_post_veto($dir, $post) {
    if (!isset($post['editorialId']) || $post['editorialId'] === '') return null;
    $ws = ec_workspace($dir, (string) $post['editorialId']);
    $now = time();
    foreach ($ws['vetoes'] as $veto) {
        if (!isset($veto['status']) || !in_array($veto['status'], array('active', 'appealed'), true)) continue;
        $end = strtotime((string) (isset($veto['endsAt']) ? $veto['endsAt'] : ''));
        if (!$end || $end < $now) continue;
        if ($veto['scope'] === 'editorial' ||
            ($veto['scope'] === 'material' && isset($veto['postId']) && (string) $veto['postId'] === (string) $post['id'])) return $veto;
    }
    return null;
}

function ec_voter_hash($userId, $salt) {
    return hash_hmac('sha256', (string) $userId, (string) $salt);
}

function ec_public_election($dir, $election, $user, $canManage) {
    $candidates = array();
    foreach (isset($election['nominations']) && is_array($election['nominations']) ? $election['nominations'] : array() as $nomination) {
        $candidates[] = array(
            'userId' => isset($nomination['userId']) ? $nomination['userId'] : '',
            'name' => isset($nomination['name']) ? $nomination['name'] : 'Кандидат',
            'statement' => isset($nomination['statement']) ? $nomination['statement'] : '',
            'at' => isset($nomination['at']) ? $nomination['at'] : '',
        );
    }
    $voters = isset($election['votersSnapshot']) && is_array($election['votersSnapshot'])
        ? $election['votersSnapshot'] : (isset($election['voterIds']) ? $election['voterIds'] : array());
    $hasVoted = false;
    if ($user && isset($user['id']) && isset($election['salt'])) {
        $key = ec_voter_hash($user['id'], $election['salt']);
        foreach (isset($election['ballots']) && is_array($election['ballots']) ? $election['ballots'] : array() as $ballot) {
            if (isset($ballot['voterKey']) && hash_equals((string) $ballot['voterKey'], $key)) $hasVoted = true;
        }
    }
    $out = array(
        'id' => isset($election['id']) ? $election['id'] : '',
        'title' => isset($election['title']) ? $election['title'] : 'Выборы главного редактора',
        'positionId' => isset($election['positionId']) ? $election['positionId'] : '',
        'positionTitle' => isset($election['positionTitle']) ? $election['positionTitle'] : 'Главный редактор',
        'status' => isset($election['status']) ? $election['status'] : 'draft',
        'createdAt' => isset($election['createdAt']) ? $election['createdAt'] : '',
        'nominationEndsAt' => isset($election['nominationEndsAt']) ? $election['nominationEndsAt'] : '',
        'votingEndsAt' => isset($election['votingEndsAt']) ? $election['votingEndsAt'] : '',
        'termEndsAt' => isset($election['termEndsAt']) ? $election['termEndsAt'] : '',
        'ownerCandidateAllowed' => !empty($election['ownerCandidateAllowed']),
        'ownerVoterAllowed' => !empty($election['ownerVoterAllowed']),
        'candidateCount' => count(isset($election['candidateIds']) && is_array($election['candidateIds']) ? $election['candidateIds'] : array()),
        'voterCount' => count($voters),
        'nominations' => $candidates,
        'hasVoted' => $hasVoted,
        'canNominate' => $user && in_array((string) $user['id'], isset($election['candidateIds']) ? $election['candidateIds'] : array(), true) &&
            isset($election['status']) && $election['status'] === 'nominations_open' &&
            time() <= (strtotime((string) $election['nominationEndsAt']) ?: 0),
        'canVote' => $user && in_array((string) $user['id'], $voters, true) &&
            isset($election['status']) && $election['status'] === 'voting_open' && !$hasVoted,
    );
    if ($canManage) {
        $out['eligibleCandidates'] = isset($election['candidateIds']) ? $election['candidateIds'] : array();
        $out['eligibleVoters'] = isset($election['voterIds']) ? $election['voterIds'] : array();
    }
    if (isset($election['protocol']) && is_array($election['protocol']) &&
        in_array($out['status'], array('completed', 'tied', 'no_result', 'cancelled'), true)) {
        $out['protocol'] = $election['protocol'];
    }
    return $out;
}

function ec_position_snapshot($position) {
    return array(
        'id' => isset($position['id']) ? $position['id'] : '',
        'title' => isset($position['title']) ? $position['title'] : '',
        'duties' => isset($position['duties']) ? $position['duties'] : '',
        'powers' => isset($position['powers']) && is_array($position['powers']) ? $position['powers'] : array(),
        'active' => isset($position['active']) ? (bool) $position['active'] : true,
        'version' => isset($position['version']) ? (int) $position['version'] : 1,
    );
}

function ec_appointment_snapshot($appointment) {
    $out = $appointment;
    unset($out['history']);
    return $out;
}

function ec_document_snapshot($document) {
    $out = $document;
    unset($out['history']);
    return $out;
}

/* Подпись проекта — внутреннее подтверждение учётной записью и кодом email,
   не УКЭП. Секрет целостности хранится отдельно от Git в закрытом хранилище. */
function ec_signature_key($dir, $create = false) {
    $file = rtrim((string) $dir, '/') . '/editorial-signing.key';
    if (!$create) {
        if (!is_file($file)) return '';
        $raw = @file_get_contents($file);
        $key = is_string($raw) ? trim($raw) : '';
        return preg_match('/^[a-f0-9]{64}$/', $key) ? $key : '';
    }

    $handle = @fopen($file, 'c+');
    if (!$handle) return '';
    if (!@flock($handle, LOCK_EX)) { fclose($handle); return ''; }
    rewind($handle);
    $raw = stream_get_contents($handle);
    $key = is_string($raw) ? trim($raw) : '';
    if ($key !== '') {
        @flock($handle, LOCK_UN);
        fclose($handle);
        return preg_match('/^[a-f0-9]{64}$/', $key) ? $key : '';
    }

    $key = bin2hex(random_bytes(32));
    rewind($handle);
    $ok = ftruncate($handle, 0) && fwrite($handle, $key) === strlen($key) && fflush($handle);
    if (function_exists('fsync')) $ok = @fsync($handle) && $ok;
    @chmod($file, 0600);
    @flock($handle, LOCK_UN);
    fclose($handle);
    return $ok ? $key : '';
}

function ec_signature_event_payload($event) {
    unset($event['integrity']);
    ksort($event, SORT_STRING);
    $json = json_encode($event, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $json === false ? '' : $json;
}

function ec_signature_event_seal($dir, $event) {
    $key = ec_signature_key($dir, true);
    if ($key === '') return null;
    $payload = ec_signature_event_payload($event);
    if ($payload === '') return null;
    $event['integrity'] = hash_hmac('sha256', $payload, $key);
    return $event;
}

function ec_signature_event_valid($dir, $event) {
    if (!is_array($event) || empty($event['integrity']) ||
        !preg_match('/^[a-f0-9]{64}$/', (string) $event['integrity'])) return false;
    $key = ec_signature_key($dir, false);
    if ($key === '') return false;
    $payload = ec_signature_event_payload($event);
    return $payload !== '' && hash_equals((string) $event['integrity'], hash_hmac('sha256', $payload, $key));
}

function ec_document_digest($editorialId, $document) {
    $payload = array(
        'format' => 'smena-editorial-document-v1',
        'editorialId' => (string) $editorialId,
        'documentId' => isset($document['id']) ? (string) $document['id'] : '',
        'version' => isset($document['version']) ? (int) $document['version'] : 1,
        'type' => isset($document['type']) ? (string) $document['type'] : '',
        'title' => isset($document['title']) ? (string) $document['title'] : '',
        'scope' => isset($document['scope']) ? (string) $document['scope'] : '',
        'status' => isset($document['status']) ? (string) $document['status'] : '',
        'body' => isset($document['body']) ? (string) $document['body'] : '',
        'signatureRequired' => !array_key_exists('signatureRequired', $document) || (bool) $document['signatureRequired'],
        'createdAt' => isset($document['createdAt']) ? (string) $document['createdAt'] : '',
        'createdBy' => isset($document['createdBy']) ? (string) $document['createdBy'] : '',
        'updatedAt' => isset($document['updatedAt']) ? (string) $document['updatedAt'] : '',
        'updatedBy' => isset($document['updatedBy']) ? (string) $document['updatedBy'] : '',
    );
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $json === false ? '' : hash('sha256', $json);
}

function ec_document_signature_report($dir, $editorialId, $document) {
    $documentId = isset($document['id']) ? (string) $document['id'] : '';
    $version = isset($document['version']) ? (int) $document['version'] : 1;
    $digest = ec_document_digest($editorialId, $document);
    $events = isset($document['signatureEvents']) && is_array($document['signatureEvents'])
        ? $document['signatureEvents'] : array();
    $revocations = array();
    $badEvent = false;
    foreach ($events as $event) {
        if (!is_array($event)) { $badEvent = true; continue; }
        if ((string) (isset($event['editorialId']) ? $event['editorialId'] : '') !== (string) $editorialId ||
            (string) (isset($event['documentId']) ? $event['documentId'] : '') !== $documentId ||
            (int) (isset($event['documentVersion']) ? $event['documentVersion'] : 0) !== $version ||
            !ec_signature_event_valid($dir, $event)) $badEvent = true;
        if (isset($event['type']) && $event['type'] === 'revoked' && !empty($event['signatureId'])) {
            $revocations[(string) $event['signatureId']] = $event;
        }
    }

    $signatures = array();
    $signedCount = 0;
    $validCount = 0;
    $revokedCount = 0;
    $hasChanged = false;
    foreach ($events as $event) {
        if (!is_array($event) || !isset($event['type']) || $event['type'] !== 'signed') continue;
        $signatureId = (string) (isset($event['signatureId']) ? $event['signatureId'] : '');
        if ($signatureId === '') { $badEvent = true; continue; }
        $signedCount++;
        $integrityValid = ec_signature_event_valid($dir, $event);
        $signatureRevocation = isset($revocations[$signatureId]) ? $revocations[$signatureId] : null;
        $sameVersion = (int) (isset($event['documentVersion']) ? $event['documentVersion'] : 0) === $version;
        $sameDigest = isset($event['digest']) && hash_equals((string) $event['digest'], $digest);
        if (!$integrityValid) $state = 'integrity_error';
        elseif ($signatureRevocation) { $state = 'revoked'; $revokedCount++; }
        elseif (!$sameVersion || !$sameDigest) { $state = 'content_changed'; $hasChanged = true; }
        else { $state = 'valid'; $validCount++; }

        $signatures[] = array(
            'id' => $signatureId,
            'signerId' => isset($event['signerId']) ? (string) $event['signerId'] : '',
            'signerName' => isset($event['signerName']) ? (string) $event['signerName'] : 'Участник редакции',
            'emailMasked' => isset($event['emailMasked']) ? (string) $event['emailMasked'] : '',
            'signedAt' => isset($event['at']) ? (string) $event['at'] : '',
            'version' => isset($event['documentVersion']) ? (int) $event['documentVersion'] : 0,
            'digest' => isset($event['digest']) ? (string) $event['digest'] : '',
            'method' => isset($event['method']) ? (string) $event['method'] : '',
            'integrityValid' => $integrityValid,
            'status' => $state,
            'revokedAt' => $signatureRevocation && isset($signatureRevocation['at']) ? (string) $signatureRevocation['at'] : '',
            'revokedBy' => $signatureRevocation && isset($signatureRevocation['actorName']) ? (string) $signatureRevocation['actorName'] : '',
            'revocationReason' => $signatureRevocation && isset($signatureRevocation['reason']) ? (string) $signatureRevocation['reason'] : '',
        );
    }

    $required = !array_key_exists('signatureRequired', $document) || (bool) $document['signatureRequired'];
    if ($badEvent) $status = 'integrity_error';
    elseif ($revokedCount > 0) $status = 'revoked';
    elseif ($hasChanged) $status = 'content_changed';
    elseif ($validCount > 0) $status = 'valid';
    elseif (!$required && $signedCount === 0) $status = 'not_required';
    elseif (isset($document['status']) && $document['status'] !== 'published') $status = 'not_published';
    else $status = 'unsigned';

    return array(
        'status' => $status,
        'valid' => $status === 'valid',
        'signatureRequired' => $required,
        'version' => $version,
        'digest' => $digest,
        'signatures' => $signatures,
        'checkedAt' => date('c'),
    );
}

function ec_public_document_event($dir, $event) {
    if (!is_array($event)) return array('type' => 'invalid', 'integrityValid' => false);
    $out = $event;
    unset($out['integrity'], $out['challengeId']);
    $out['integrityValid'] = ec_signature_event_valid($dir, $event);
    return $out;
}

function ec_public_document_review_fields($dir, $document) {
    $out = array();
    $reviewStatus = isset($document['reviewStatus']) ? (string) $document['reviewStatus'] : '';
    if (!in_array($reviewStatus, array('draft', 'pending_review', 'changes_requested', 'approved', 'archived'), true)) {
        $reviewStatus = isset($document['status']) && $document['status'] === 'published' ? 'approved' :
            (isset($document['status']) && $document['status'] === 'archived' ? 'archived' : 'draft');
    }
    $reviewerId = isset($document['assignedReviewerId']) ? (string) $document['assignedReviewerId'] : '';
    $reviewer = $reviewerId !== '' ? ec_user($dir, $reviewerId) : null;
    $out['reviewStatus'] = $reviewStatus;
    $out['assignedReviewerId'] = $reviewerId;
    $out['assignedReviewerName'] = $reviewer ? (string) (isset($reviewer['name']) ? $reviewer['name'] : '') :
        (string) (isset($document['assignedReviewerName']) ? $document['assignedReviewerName'] : '');
    $out['submittedById'] = isset($document['submittedById']) ? (string) $document['submittedById'] : '';
    $out['submittedByName'] = isset($document['submittedByName']) ? (string) $document['submittedByName'] : '';
    $rawChecklist = isset($document['reviewChecklist']) && is_array($document['reviewChecklist']) ? $document['reviewChecklist'] : array();
    $checklist = ec_document_review_blank_checklist();
    foreach ($checklist as $key => $item) {
        if (isset($rawChecklist[$key]) && is_array($rawChecklist[$key])) {
            $checklist[$key] = array('checked' => !empty($rawChecklist[$key]['checked']),
                'note' => text(isset($rawChecklist[$key]['note']) ? $rawChecklist[$key]['note'] : '', 300));
        } elseif (isset($rawChecklist[$key]) && is_bool($rawChecklist[$key])) $checklist[$key]['checked'] = $rawChecklist[$key];
    }
    $out['reviewChecklist'] = $checklist;
    $events = isset($document['reviewHistory']) && is_array($document['reviewHistory']) ? $document['reviewHistory'] : array();
    $out['reviewHistory'] = array();
    foreach ($events as $event) {
        if (!is_array($event)) continue;
        $reviewerEventId = isset($event['reviewerId']) ? (string) $event['reviewerId'] : '';
        $out['reviewHistory'][] = array(
            'id' => isset($event['id']) ? (string) $event['id'] : '',
            'at' => isset($event['at']) ? (string) $event['at'] : '',
            'by' => isset($event['by']) ? (string) $event['by'] : '',
            'userId' => isset($event['userId']) ? (string) $event['userId'] : '',
            'action' => isset($event['action']) ? (string) $event['action'] : '',
            'version' => isset($event['version']) ? (int) $event['version'] : 1,
            'from' => isset($event['from']) ? (string) $event['from'] : '',
            'to' => isset($event['to']) ? (string) $event['to'] : '',
            'note' => text(isset($event['note']) ? $event['note'] : '', 1000),
            'reviewerId' => $reviewerEventId,
            'reviewerName' => (string) (isset($event['reviewerName']) ? $event['reviewerName'] : ''),
            'checklist' => isset($event['checklist']) && is_array($event['checklist']) ? $event['checklist'] : array(),
        );
    }
    return $out;
}

function ec_public_document($dir, $editorialId, $document) {
    $out = array_merge($document, ec_public_document_review_fields($dir, $document));
    $out['signatureRequired'] = !array_key_exists('signatureRequired', $document) || (bool) $document['signatureRequired'];
    $events = isset($document['signatureEvents']) && is_array($document['signatureEvents']) ? $document['signatureEvents'] : array();
    $out['signatureEvents'] = array_map(function ($event) use ($dir) { return ec_public_document_event($dir, $event); }, $events);
    $out['signatureVerification'] = ec_document_signature_report($dir, $editorialId, $document);
    $history = isset($document['history']) && is_array($document['history']) ? $document['history'] : array();
    $out['history'] = array();
    foreach ($history as $snapshot) {
        if (!is_array($snapshot)) continue;
        $snapshot = array_merge($snapshot, ec_public_document_review_fields($dir, $snapshot));
        $snapshot['signatureRequired'] = !array_key_exists('signatureRequired', $snapshot) || (bool) $snapshot['signatureRequired'];
        $snapshotReport = ec_document_signature_report($dir, $editorialId, $snapshot);
        $snapshotEvents = isset($snapshot['signatureEvents']) && is_array($snapshot['signatureEvents']) ? $snapshot['signatureEvents'] : array();
        $snapshot['signatureEvents'] = array_map(function ($event) use ($dir) { return ec_public_document_event($dir, $event); }, $snapshotEvents);
        $snapshot['signatureVerification'] = $snapshotReport;
        unset($snapshot['history']);
        $out['history'][] = $snapshot;
    }
    return $out;
}

function ec_document_review_clean_checklist($raw) {
    if (!is_array($raw)) fail('Чек-лист передан неверно.');
    $labels = ec_document_review_items();
    foreach ($raw as $key => $value) if (!array_key_exists((string) $key, $labels)) fail('В чек-листе есть неизвестный пункт.');
    $out = array();
    foreach ($labels as $key => $label) {
        if (!isset($raw[$key]) || !is_array($raw[$key]) || !array_key_exists('checked', $raw[$key]) || !is_bool($raw[$key]['checked'])) {
            fail('Заполните каждый пункт чек-листа.');
        }
        $note = isset($raw[$key]['note']) && is_string($raw[$key]['note']) ? $raw[$key]['note'] : '';
        if (slen($note) > 300) fail('Комментарий к пункту чек-листа слишком длинный.');
        $out[$key] = array('checked' => $raw[$key]['checked'], 'note' => text($note, 300));
    }
    return $out;
}

function ec_document_review_checklist_complete($checklist) {
    foreach (ec_document_review_items() as $key => $label) {
        if (empty($checklist[$key]['checked'])) return false;
    }
    return true;
}

function ec_document_review_record_event($document, $user, $action, $from, $to, $note = '') {
    if (!isset($document['reviewHistory']) || !is_array($document['reviewHistory'])) $document['reviewHistory'] = array();
    if (count($document['reviewHistory']) >= 1000) fail('Журнал проверки заполнен и сохранён. Для дальнейшей работы создайте отдельный документ.', 409);
    $document['reviewHistory'][] = array(
        'id' => new_id('edrev_'), 'at' => date('c'),
        'by' => isset($user['name']) ? (string) $user['name'] : 'Участник редакции',
        'userId' => isset($user['id']) ? (string) $user['id'] : '',
        'action' => text($action, 40), 'version' => (int) (isset($document['version']) ? $document['version'] : 1),
        'from' => text($from, 30), 'to' => text($to, 30), 'note' => text($note, 1000),
        'reviewerId' => isset($document['assignedReviewerId']) ? (string) $document['assignedReviewerId'] : '',
        'reviewerName' => isset($document['assignedReviewerName']) ? (string) $document['assignedReviewerName'] : '',
        'checklist' => isset($document['reviewChecklist']) && is_array($document['reviewChecklist']) ? $document['reviewChecklist'] : array(),
    );
    return $document;
}

function ec_document_review_notice($dir, $template, $user, $vars, $dedupe, $by) {
    if (!$user || empty($user['emailVerified']) || empty($user['email'])) return false;
    return mail_notify($dir, $template, (string) $user['email'], $vars, array('dedupe' => $dedupe, 'by' => $by));
}

function ec_route_document_review($dir, $in, $editorialId) {
    $actionName = isset($in['reviewAction']) && is_string($in['reviewAction']) ? $in['reviewAction'] : '';
    if (!in_array($actionName, array('assign', 'submit', 'checklist', 'request_changes', 'approve'), true)) fail('Неизвестное действие проверки документа.');
    $user = require_staff($dir, $in, '');
    $editorial = ec_editorial($dir, $editorialId);
    if (!$editorial) fail('Редакция не найдена.', 404);
    $ws = ec_workspace($dir, $editorialId);
    $isManager = ec_has_power($dir, $editorial, $ws, $user, 'documents.manage');
    $isReviewer = ec_has_power($dir, $editorial, $ws, $user, 'documents.review');
    if (in_array($actionName, array('assign', 'submit'), true) && !$isManager) fail('Назначать проверяющего и отправлять документ на проверку может ответственный за документы.', 403);
    if (!in_array($actionName, array('assign', 'submit'), true) && !$isReviewer) fail('Нет полномочия проверять документы этой редакции.', 403);
    $confirmed = require_confirm($dir, $in, '');
    if ((string) $confirmed['id'] !== (string) $user['id']) fail('Сессия изменилась. Войдите снова.', 401);

    $documentId = ec_safe_id(isset($in['documentId']) ? $in['documentId'] : '');
    $index = $documentId !== '' ? ec_document_index($ws, $documentId) : -1;
    if ($index < 0) fail('Документ не найден.', 404);
    $document = $ws['documents'][$index];
    $version = isset($in['version']) ? (int) $in['version'] : 0;
    if ($version < 1 || $version !== (int) $document['version']) fail('Версия документа изменилась. Обновите список перед решением.', 409);
    $from = isset($document['reviewStatus']) ? (string) $document['reviewStatus'] : 'draft';
    $notificationSent = null;
    $notificationUser = null;
    $notificationTemplate = '';
    $notificationVars = array();
    $eventNote = '';

    if ($actionName === 'assign') {
        if (isset($document['status']) && $document['status'] === 'archived') fail('Архивный документ нельзя назначить на проверку.', 409);
        if (in_array($from, array('approved', 'archived'), true)) fail('Для изменения проверенного документа создайте новую версию.', 409);
        $rawReviewerId = isset($in['reviewerId']) ? $in['reviewerId'] : '';
        if (!is_string($rawReviewerId)) fail('Идентификатор проверяющего передан неверно.');
        $reviewerId = $rawReviewerId !== '' ? ec_safe_id($rawReviewerId) : '';
        if ($rawReviewerId !== '' && $reviewerId === '') fail('Идентификатор проверяющего передан неверно.');
        if ($reviewerId !== '') {
            if (!in_array($reviewerId, ec_member_ids($dir, $editorial, $ws), true)) fail('Проверяющий должен быть действующим участником этой редакции.', 403);
            $reviewer = ec_user($dir, $reviewerId);
            if (!$reviewer || !ec_has_power($dir, $editorial, $ws, $reviewer, 'documents.review')) fail('У выбранного участника нет полномочия проверять документы.', 403);
            $document['assignedReviewerId'] = $reviewerId;
            $document['assignedReviewerName'] = isset($reviewer['name']) ? (string) $reviewer['name'] : '';
            $eventNote = 'Проверяющий: ' . $document['assignedReviewerName'];
            $notificationUser = $reviewer;
            $notificationTemplate = 'editorial_document_assigned';
            $notificationVars = array('name' => $reviewer['name'], 'title' => $document['title'], 'editorial' => $editorial['name'],
                'version' => (string) $version, 'url' => 'https://smenakontenta.ru/editorial-admin');
        } else {
            if ($from === 'pending_review') fail('Сначала назначьте другого проверяющего, затем снимайте текущее назначение.', 409);
            $document['assignedReviewerId'] = '';
            $document['assignedReviewerName'] = '';
            $eventNote = 'Назначение проверяющего снято.';
        }
    } elseif ($actionName === 'submit') {
        if (isset($document['status']) && $document['status'] !== 'draft') fail('На проверку отправляется черновик. Создайте новую черновую версию.', 409);
        if (!in_array($from, array('draft', 'changes_requested'), true)) fail('Эта версия уже находится в другом статусе проверки.', 409);
        $reviewerId = (string) (isset($document['assignedReviewerId']) ? $document['assignedReviewerId'] : '');
        $reviewer = $reviewerId !== '' ? ec_user($dir, $reviewerId) : null;
        if (!$reviewer || !ec_has_power($dir, $editorial, $ws, $reviewer, 'documents.review') ||
            !in_array($reviewerId, ec_member_ids($dir, $editorial, $ws), true)) fail('Сначала назначьте действующего проверяющего с нужным полномочием.', 409);
        $document['reviewStatus'] = 'pending_review';
        $document['submittedById'] = (string) $user['id'];
        $document['submittedByName'] = isset($user['name']) ? (string) $user['name'] : '';
        $document['reviewChecklist'] = ec_document_review_blank_checklist();
        $notificationUser = $reviewer;
        $notificationTemplate = 'editorial_document_assigned';
        $notificationVars = array('name' => $reviewer['name'], 'title' => $document['title'], 'editorial' => $editorial['name'],
            'version' => (string) $version, 'url' => 'https://smenakontenta.ru/editorial-admin');
    } elseif ($actionName === 'checklist') {
        if ($from !== 'pending_review') fail('Чек-лист заполняется только для документа на проверке.', 409);
        $assignedId = (string) (isset($document['assignedReviewerId']) ? $document['assignedReviewerId'] : '');
        if (!$isManager && $assignedId !== (string) $user['id']) fail('Чек-лист может заполнить только назначенный проверяющий.', 403);
        if (!array_key_exists('checklist', $in)) fail('Передайте чек-лист полностью.');
        $document['reviewChecklist'] = ec_document_review_clean_checklist($in['checklist']);
        $eventNote = 'Чек-лист проверки обновлён.';
    } elseif ($actionName === 'request_changes') {
        if ($from !== 'pending_review') fail('Запросить исправления можно только для документа на проверке.', 409);
        $assignedId = (string) (isset($document['assignedReviewerId']) ? $document['assignedReviewerId'] : '');
        if (!$isManager && $assignedId !== (string) $user['id']) fail('Решение доступно только назначенному проверяющему.', 403);
        $note = text(isset($in['note']) ? $in['note'] : '', 1000);
        if (slen($note) < 10) fail('Опишите необходимые исправления (не короче 10 символов).');
        if (isset($in['checklist'])) $document['reviewChecklist'] = ec_document_review_clean_checklist($in['checklist']);
        $document['reviewStatus'] = 'changes_requested';
        $eventNote = $note;
        $submitterId = (string) (isset($document['submittedById']) ? $document['submittedById'] : '');
        $notificationUser = $submitterId !== '' ? ec_user($dir, $submitterId) : null;
        $notificationTemplate = 'editorial_document_review_result';
        $notificationVars = array('name' => $notificationUser && isset($notificationUser['name']) ? $notificationUser['name'] : 'участник редакции',
            'title' => $document['title'], 'editorial' => $editorial['name'], 'result' => 'нужны исправления', 'note' => $note,
            'version' => (string) $version, 'url' => 'https://smenakontenta.ru/editorial-admin');
    } else {
        if ($from !== 'pending_review') fail('Принять можно только документ, который находится на проверке.', 409);
        $assignedId = (string) (isset($document['assignedReviewerId']) ? $document['assignedReviewerId'] : '');
        if (!$isManager && $assignedId !== (string) $user['id']) fail('Решение доступно только назначенному проверяющему.', 403);
        if (isset($in['checklist'])) $document['reviewChecklist'] = ec_document_review_clean_checklist($in['checklist']);
        if (!ec_document_review_checklist_complete($document['reviewChecklist'])) fail('Нельзя принять документ, пока не отмечены все пункты чек-листа.', 409);
        $document['reviewStatus'] = 'approved';
        $document['status'] = 'published';
        $eventNote = 'Все обязательные пункты проверки подтверждены.';
        $submitterId = (string) (isset($document['submittedById']) ? $document['submittedById'] : '');
        $notificationUser = $submitterId !== '' ? ec_user($dir, $submitterId) : null;
        $notificationTemplate = 'editorial_document_review_result';
        $notificationVars = array('name' => $notificationUser && isset($notificationUser['name']) ? $notificationUser['name'] : 'участник редакции',
            'title' => $document['title'], 'editorial' => $editorial['name'], 'result' => 'одобрен и опубликован', 'note' => '',
            'version' => (string) $version, 'url' => 'https://smenakontenta.ru/editorial-admin');
    }

    $to = isset($document['reviewStatus']) ? (string) $document['reviewStatus'] : $from;
    $document = ec_document_review_record_event($document, $confirmed, $actionName, $from, $to, $eventNote);
    $ws['documents'][$index] = $document;
    $ws = ec_commit($dir, $editorial, $ws, $confirmed, 'document-review-' . $actionName,
        (string) $document['title'] . ' · v' . $version . ' · ' . $eventNote);
    if ($notificationTemplate !== '') {
        $notificationSent = ec_document_review_notice($dir, $notificationTemplate, $notificationUser, $notificationVars,
            'document-review-' . $actionName . '-' . $editorialId . '-' . $documentId . '-' . $version . '-' . new_id('mail_'),
            (string) (isset($confirmed['email']) ? $confirmed['email'] : 'система'));
    }
    security_event($dir, 'editorial.document_review', isset($confirmed['email']) ? $confirmed['email'] : '', $actionName);
    respond(array('ok' => true, 'documentId' => $documentId, 'version' => $version,
        'reviewStatus' => $document['reviewStatus'], 'status' => isset($document['status']) ? $document['status'] : 'draft',
        'notificationSent' => $notificationSent));
}

function ec_mode_snapshot($mode) {
    $out = $mode;
    unset($out['history']);
    return $out;
}

function ec_resolution_doc($ws, $editorial, $election, $protocol, $user) {
    $positionTitle = isset($election['positionTitle']) ? $election['positionTitle'] : 'Главный редактор';
    $at = date('c');
    if (isset($protocol['winnerName']) && $protocol['winnerName'] !== '') {
        $body = 'ПОСТАНОВЛЕНИЕ ПО ИТОГАМ ВЫБОРОВ' . "\n\n" .
            'Редакция: ' . $editorial['name'] . ' (' . $editorial['region'] . ').' . "\n" .
            'Должность: ' . $positionTitle . '.' . "\n" .
            'Избран(а): ' . $protocol['winnerName'] . '.' . "\n" .
            'Результат: ' . $protocol['winnerVotes'] . ' голос(а) из ' . $protocol['votesCast'] . ' поданных.' . "\n" .
            'Срок полномочий до: ' . $election['termEndsAt'] . '.' . "\n" .
            'Протокол голосования приложен к записи выборов ' . $election['id'] . '.';
    } elseif ($election['status'] === 'tied') {
        $body = 'ПРОТОКОЛ ПО ИТОГАМ ВЫБОРОВ' . "\n\n" .
            'Редакция: ' . $editorial['name'] . ' (' . $editorial['region'] . ').' . "\n" .
            'Голоса распределились поровну; главный редактор не определён. Требуется новое голосование.';
    } else {
        $body = 'ПРОТОКОЛ ПО ИТОГАМ ВЫБОРОВ' . "\n\n" .
            'Редакция: ' . $editorial['name'] . ' (' . $editorial['region'] . ').' . "\n" .
            'Результат не определён: действительных голосов или кандидатов недостаточно.';
    }
    $rows = array();
    foreach (isset($protocol['tally']) && is_array($protocol['tally']) ? $protocol['tally'] : array() as $row) {
        $rows[] = (string) $row['name'] . ' — ' . (int) $row['votes'];
    }
    if ($rows) $body .= "\n\nПодсчёт:\n" . implode("\n", $rows);
    return array(
        'id' => new_id('edoc_'), 'type' => 'resolution',
        'title' => ($protocol['winnerName'] ? 'Постановление: избран ' : 'Протокол: ') . $positionTitle . ' · ' . $editorial['name'],
        'body' => $body, 'scope' => 'Редакция ' . $editorial['name'],
        'status' => 'published', 'signatureRequired' => true, 'signatureEvents' => array(),
        'version' => 1, 'history' => array(), 'createdAt' => $at, 'updatedAt' => $at,
        'createdBy' => isset($user['name']) ? $user['name'] : 'Система',
        'electionId' => $election['id'],
    );
}

function ec_public_workspace($dir, $editorial, $ws, $user) {
    $can = array();
    foreach (array('workspace.manage', 'staff.manage', 'materials.review', 'documents.review', 'documents.manage',
        'elections.manage', 'veto.issue', 'veto.appeal', 'modes.manage') as $power) {
        $can[$power] = ec_has_power($dir, $editorial, $ws, $user, $power);
    }
    $users = read_users($dir);
    $members = array();
    foreach (ec_member_ids($dir, $editorial, $ws) as $id) {
        $member = null;
        foreach ($users as $candidate) if ((string) $candidate['id'] === (string) $id) $member = $candidate;
        if (!$member || (isset($member['status']) && in_array($member['status'], array('deleted', 'suspended'), true))) continue;
        $appointments = ec_active_appointments($ws, $id);
        $members[] = array(
            'id' => (string) $member['id'], 'name' => isset($member['name']) ? $member['name'] : '',
            'email' => isset($member['email']) ? $member['email'] : '',
            'access' => isset($member['access']) ? $member['access'] : 'Пользователь',
            'status' => isset($member['status']) ? $member['status'] : 'active',
            'positions' => array_values(array_map(function ($a) { return isset($a['title']) ? $a['title'] : ''; }, $appointments)),
            'canReviewDocuments' => ec_has_power($dir, $editorial, $ws, $member, 'documents.review'),
            'owner' => ec_is_owner($member),
        );
    }
    usort($members, function ($a, $b) { return strcmp((string) $a['name'], (string) $b['name']); });

    $positions = array();
    foreach ($ws['positions'] as $position) $positions[] = $position;
    $appointments = array();
    foreach ($ws['appointments'] as $appointment) {
        $copy = $appointment;
        $target = ec_user($dir, isset($appointment['userId']) ? $appointment['userId'] : '');
        $copy['userName'] = $target ? (isset($target['name']) ? $target['name'] : '') : (isset($appointment['userName']) ? $appointment['userName'] : '');
        $appointments[] = $copy;
    }
    $posts = read_json($dir . '/posts.json', array());
    $editorialPosts = array();
    foreach ($posts as $post) {
        if (!isset($post['editorialId']) || (string) $post['editorialId'] !== (string) $editorial['id']) continue;
        $veto = ec_post_veto($dir, $post);
        $editorialPosts[] = array(
            'id' => isset($post['id']) ? $post['id'] : '',
            'title' => isset($post['title']) ? $post['title'] : '',
            'excerpt' => isset($post['excerpt']) ? $post['excerpt'] : '',
            'body' => isset($post['body']) ? $post['body'] : '',
            'authorName' => isset($post['authorName']) ? $post['authorName'] : '',
            'authorId' => isset($post['authorId']) ? $post['authorId'] : '',
            'submittedAt' => isset($post['submittedAt']) ? $post['submittedAt'] : '',
            'date' => isset($post['date']) ? $post['date'] : '',
            'status' => isset($post['status']) ? $post['status'] : 'pending',
            'reviewNote' => isset($post['reviewNote']) ? $post['reviewNote'] : '',
            'editorialReviews' => isset($post['editorialReviews']) && is_array($post['editorialReviews']) ? $post['editorialReviews'] : array(),
            'editorialReviewOrder' => isset($post['editorialReviewOrder']) && is_array($post['editorialReviewOrder']) ? $post['editorialReviewOrder'] : array(),
            'vetoed' => (bool) $veto,
            'vetoId' => $veto ? $veto['id'] : '',
        );
    }
    usort($editorialPosts, function ($a, $b) { return strcmp((string) $b['submittedAt'], (string) $a['submittedAt']); });
    $editorialPosts = array_slice($editorialPosts, 0, 200);

    $elections = array();
    foreach ($ws['elections'] as $election) $elections[] = ec_public_election($dir, $election, $user, !empty($can['elections.manage']));
    $vetoes = array();
    foreach ($ws['vetoes'] as $veto) {
        $copy = $veto;
        $copy['expired'] = isset($veto['endsAt']) && strtotime((string) $veto['endsAt']) < time();
        if (!isset($copy['appeals']) || !is_array($copy['appeals'])) $copy['appeals'] = array();
        $vetoes[] = $copy;
    }
    $activeMode = ec_active_mode($ws);
    $founder = ec_user($dir, isset($editorial['founderId']) ? $editorial['founderId'] : '');
    return array(
        'ok' => true,
        'editorial' => public_editorial($editorial, read_editorial_apps($dir)),
        'version' => (int) $ws['version'], 'updatedAt' => $ws['updatedAt'],
        'can' => $can, 'isMember' => ec_is_member($dir, $editorial, $ws, $user),
        'founderName' => $founder ? $founder['name'] : (isset($editorial['founderName']) ? $editorial['founderName'] : ''),
        'members' => $members, 'positions' => $positions, 'appointments' => $appointments,
        'posts' => $editorialPosts, 'documents' => array_values(array_map(function ($document) use ($dir, $editorial) {
            return ec_public_document($dir, (string) $editorial['id'], $document);
        }, $ws['documents'])),
        'modes' => array_values($ws['modes']), 'activeMode' => $activeMode,
        'elections' => $elections, 'vetoes' => $vetoes,
        'history' => array_slice(array_reverse($ws['history']), 0, 100),
        'authorAccessRule' => array(
            'status' => 'scope_unresolved',
            'confirmation' => 'Борис подтверждает кодом из почты либо совместно с владельцем',
            'note' => 'Пока не включена автоматическая проверка: нужно определить, относится ли подтверждение к каждому материалу или только к выдаче авторского доступа.',
        ),
    );
}

function ec_route_view($dir, $in, $editorialId) {
    $user = require_staff($dir, $in, '');
    $editorial = ec_editorial($dir, $editorialId);
    if (!$editorial) fail('Редакция не найдена.', 404);
    $ws = ec_workspace($dir, $editorialId);
    if (!ec_can_view($dir, $editorial, $ws, $user)) fail('Это пространство доступно участникам и администрации редакции.', 403);
    respond(ec_public_workspace($dir, $editorial, $ws, $user));
}

function ec_document_index($ws, $documentId) {
    foreach ($ws['documents'] as $i => $document) {
        if (is_array($document) && isset($document['id']) && (string) $document['id'] === (string) $documentId) return $i;
    }
    return -1;
}

function ec_signature_challenges_file($dir) { return $dir . '/editorial-sign-challenges.json'; }

function ec_signature_challenge_key($userId, $editorialId, $documentId) {
    return hash('sha256', (string) $userId . "\0" . (string) $editorialId . "\0" . (string) $documentId);
}

function ec_route_document_verify($dir, $in, $editorialId) {
    $user = require_staff($dir, $in, '');
    $editorial = ec_editorial($dir, $editorialId);
    if (!$editorial) fail('Редакция не найдена.', 404);
    $ws = ec_workspace($dir, $editorialId);
    if (!ec_can_view($dir, $editorial, $ws, $user)) fail('Это пространство доступно участникам и администрации редакции.', 403);
    $documentId = ec_safe_id(isset($in['documentId']) ? $in['documentId'] : '');
    $index = $documentId !== '' ? ec_document_index($ws, $documentId) : -1;
    if ($index < 0) fail('Документ не найден.', 404);
    $document = $ws['documents'][$index];
    respond(array('ok' => true, 'documentId' => $documentId,
        'verification' => ec_document_signature_report($dir, $editorialId, $document)));
}

function ec_route_document_sign_request($dir, $in, $editorialId) {
    list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'documents.manage', false);
    if (empty($user['emailVerified'])) fail('Сначала подтвердите почту аккаунта.', 403);
    check_login_rate($dir, isset($user['email']) ? $user['email'] : '', 'doc-sign');
    if (!mail_ready($dir)) fail('Почта проекта не настроена — код для подписи отправить нельзя.', 503);
    if (ec_signature_key($dir, true) === '') fail('Не удалось подготовить защищённый ключ журнала. Подпись не создана.', 503);

    $documentId = ec_safe_id(isset($in['documentId']) ? $in['documentId'] : '');
    $index = $documentId !== '' ? ec_document_index($ws, $documentId) : -1;
    if ($index < 0) fail('Документ не найден.', 404);
    $document = $ws['documents'][$index];
    if (!isset($document['status']) || $document['status'] !== 'published') fail('Подписывать можно только опубликованную версию документа.', 409);
    $report = ec_document_signature_report($dir, $editorialId, $document);
    if (in_array($report['status'], array('revoked', 'content_changed', 'integrity_error'), true)) {
        fail('Эту версию нельзя подписать: сначала создайте новую версию и проверьте её.', 409);
    }

    $now = time();
    $challenges = read_json(ec_signature_challenges_file($dir), array());
    if (!is_array($challenges)) $challenges = array();
    foreach ($challenges as $key => $row) {
        if (!is_array($row) || (int) (isset($row['expires']) ? $row['expires'] : 0) < $now) unset($challenges[$key]);
    }
    $challengeKey = ec_signature_challenge_key($user['id'], $editorialId, $documentId);
    if (isset($challenges[$challengeKey]) && $now - (int) $challenges[$challengeKey]['sentAt'] < 60) {
        fail('Код уже отправлен. Подождите минуту перед повторным запросом.', 429);
    }
    $code = (string) random_int(100000, 999999);
    $challengeId = bin2hex(random_bytes(16));
    $challenges[$challengeKey] = array(
        'challengeId' => $challengeId,
        'userId' => (string) $user['id'],
        'editorialId' => (string) $editorialId,
        'documentId' => $documentId,
        'documentVersion' => (int) $document['version'],
        'digest' => $report['digest'],
        'hash' => password_hash($code, PASSWORD_DEFAULT),
        'sentAt' => $now,
        'expires' => $now + 10 * 60,
        'tries' => 0,
    );
    if (!write_json(ec_signature_challenges_file($dir), $challenges)) fail('Не удалось подготовить код подписи. Повторите позже.', 503);

    $sent = mail_notify($dir, 'document_signature_code', (string) $user['email'], array(
        'name' => (string) $user['name'], 'code' => $code, 'minutes' => '10',
        'document' => (string) $document['title'], 'editorial' => (string) $editorial['name'],
    ), array('by' => (string) $user['email']));
    if (!$sent) {
        unset($challenges[$challengeKey]);
        write_json(ec_signature_challenges_file($dir), $challenges);
        security_event($dir, 'document.signature_mail_failed', $user['email'], 'delivery_failed');
        fail('Не удалось отправить письмо с кодом. Подпись не создана; попробуйте позже.', 502);
    }
    audit_log($dir, (string) $user['email'], 'document-sign-code',
        (string) $document['title'] . ' · версия ' . (int) $document['version']);
    respond(array('ok' => true, 'challengeId' => $challengeId,
        'emailMasked' => security_mask_email($user['email']), 'expiresIn' => 600));
}

function ec_route_document_sign($dir, $in, $editorialId) {
    list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'documents.manage', false);
    if (empty($user['emailVerified'])) fail('Сначала подтвердите почту аккаунта.', 403);
    check_login_rate($dir, isset($user['email']) ? $user['email'] : '', 'doc-sign');
    $documentId = ec_safe_id(isset($in['documentId']) ? $in['documentId'] : '');
    $challengeId = isset($in['challengeId']) ? strtolower((string) $in['challengeId']) : '';
    $code = isset($in['code']) ? trim((string) $in['code']) : '';
    if ($documentId === '' || !preg_match('/^[a-f0-9]{32}$/', $challengeId)) fail('Запросите новый код подписи.', 400);
    /* Жест рисуется только в браузере как анимация и не является фактором
       аутентификации; личность подтверждают сессия и отдельный email-код. */
    if (empty($in['acknowledged'])) {
        fail('Подтвердите ознакомление с версией документа.', 400);
    }
    if (!preg_match('/^[0-9]{6}$/', $code)) fail('Введите шесть цифр из письма.', 400);
    $index = ec_document_index($ws, $documentId);
    if ($index < 0) fail('Документ не найден.', 404);
    $document = $ws['documents'][$index];

    /* Повтор сетевого запроса не создаёт вторую подпись, даже если первый
       ответ потерялся после сохранения документа. */
    foreach (isset($document['signatureEvents']) && is_array($document['signatureEvents']) ? $document['signatureEvents'] : array() as $prior) {
        if (is_array($prior) && isset($prior['type'], $prior['challengeId'], $prior['signerId']) &&
            $prior['type'] === 'signed' && hash_equals((string) $prior['challengeId'], $challengeId) &&
            (string) $prior['signerId'] === (string) $user['id']) {
            respond(array('ok' => true, 'replayed' => true, 'signatureId' => (string) $prior['signatureId'],
                'verification' => ec_document_signature_report($dir, $editorialId, $document)));
        }
    }
    if (!isset($document['status']) || $document['status'] !== 'published') fail('Подписывать можно только опубликованную версию документа.', 409);
    $report = ec_document_signature_report($dir, $editorialId, $document);
    if (in_array($report['status'], array('revoked', 'content_changed', 'integrity_error'), true)) {
        fail('Эту версию нельзя подписать: сначала создайте новую версию и проверьте её.', 409);
    }

    $challengeKey = ec_signature_challenge_key($user['id'], $editorialId, $documentId);
    $challenges = read_json(ec_signature_challenges_file($dir), array());
    if (!is_array($challenges) || !isset($challenges[$challengeKey])) fail('Код не найден. Запросите новый код подписи.', 401);
    $challenge = $challenges[$challengeKey];
    if (!is_array($challenge) || !isset($challenge['challengeId']) ||
        !hash_equals((string) $challenge['challengeId'], $challengeId)) fail('Этот код относится к другому запросу. Запросите новый.', 401);
    if ((int) $challenge['expires'] < time()) {
        unset($challenges[$challengeKey]);
        write_json(ec_signature_challenges_file($dir), $challenges);
        fail('Код подписи истёк. Запросите новый.', 401);
    }
    if ((int) $challenge['tries'] >= 5) fail('Слишком много неверных кодов. Запросите новый код позже.', 429);
    if ((int) $challenge['documentVersion'] !== (int) $document['version'] ||
        !hash_equals((string) $challenge['digest'], $report['digest'])) {
        unset($challenges[$challengeKey]);
        write_json(ec_signature_challenges_file($dir), $challenges);
        fail('Документ изменился после отправки кода. Обновите страницу и запросите код для новой версии.', 409);
    }
    if (!password_verify($code, (string) $challenge['hash'])) {
        $challenges[$challengeKey]['tries'] = (int) $challenge['tries'] + 1;
        if (!write_json(ec_signature_challenges_file($dir), $challenges)) fail('Не удалось записать попытку. Повторите позже.', 503);
        security_event($dir, 'document.signature_code_failure', $user['email'], 'wrong_code');
        fail('Код подписи не подошёл.', 401);
    }

    $signatureId = new_id('edsig_');
    $event = array(
        'id' => new_id('edse_'), 'type' => 'signed', 'signatureId' => $signatureId,
        'challengeId' => $challengeId, 'editorialId' => (string) $editorialId,
        'documentId' => $documentId, 'documentVersion' => (int) $document['version'],
        'digest' => $report['digest'], 'signerId' => (string) $user['id'],
        'signerName' => isset($user['name']) ? (string) $user['name'] : 'Участник редакции',
        'emailMasked' => security_mask_email(isset($user['email']) ? $user['email'] : ''),
        'at' => date('c'), 'method' => 'email_code', 'acknowledged' => true,
    );
    $event = ec_signature_event_seal($dir, $event);
    if (!$event) fail('Не удалось защитить запись подписи. Код не использован; попробуйте позже.', 503);
    if (!isset($document['signatureEvents']) || !is_array($document['signatureEvents'])) $document['signatureEvents'] = array();
    if (count($document['signatureEvents']) >= 1000) fail('Журнал подписей документа заполнен. Создайте новую версию.', 409);
    $document['signatureEvents'][] = $event;
    $ws['documents'][$index] = $document;
    $ws = ec_commit($dir, $editorial, $ws, $user, 'document-sign',
        (string) $document['title'] . ' · версия ' . (int) $document['version'] . ' · ' . $signatureId);
    unset($challenges[$challengeKey]);
    if (!write_json(ec_signature_challenges_file($dir), $challenges)) {
        error_log('[smena-security] signed document saved but its one-time challenge could not be cleared');
    }
    $updatedIndex = ec_document_index($ws, $documentId);
    $updatedDocument = $updatedIndex >= 0 ? $ws['documents'][$updatedIndex] : $document;
    security_event($dir, 'document.signature_created', $user['email'], 'version_' . (int) $document['version']);
    respond(array('ok' => true, 'signatureId' => $signatureId,
        'verification' => ec_document_signature_report($dir, $editorialId, $updatedDocument)));
}

function ec_route_document_revoke($dir, $in, $editorialId) {
    $user = require_staff($dir, $in, '');
    $editorial = ec_editorial($dir, $editorialId);
    if (!$editorial) fail('Редакция не найдена.', 404);
    $ws = ec_workspace($dir, $editorialId);
    if (!ec_can_view($dir, $editorial, $ws, $user)) fail('Это пространство доступно участникам и администрации редакции.', 403);
    $documentId = ec_safe_id(isset($in['documentId']) ? $in['documentId'] : '');
    $signatureId = ec_safe_id(isset($in['signatureId']) ? $in['signatureId'] : '');
    $index = $documentId !== '' ? ec_document_index($ws, $documentId) : -1;
    if ($index < 0 || $signatureId === '') fail('Документ или подпись не найдены.', 404);
    $document = $ws['documents'][$index];
    $signedEvent = null;
    foreach (isset($document['signatureEvents']) && is_array($document['signatureEvents']) ? $document['signatureEvents'] : array() as $event) {
        if (is_array($event) && isset($event['type'], $event['signatureId']) &&
            $event['type'] === 'signed' && (string) $event['signatureId'] === $signatureId) $signedEvent = $event;
    }
    if (!$signedEvent) fail('Подпись текущей версии документа не найдена.', 404);
    $isManager = ec_has_power($dir, $editorial, $ws, $user, 'documents.manage');
    $isSigner = (string) (isset($signedEvent['signerId']) ? $signedEvent['signerId'] : '') === (string) $user['id'];
    if (!$isManager && !$isSigner) fail('Отозвать подпись может подписавший участник или ответственный за документы.', 403);

    $currentReport = ec_document_signature_report($dir, $editorialId, $document);
    foreach ($currentReport['signatures'] as $signature) {
        if ($signature['id'] === $signatureId && $signature['status'] === 'revoked') {
            respond(array('ok' => true, 'replayed' => true, 'verification' => $currentReport));
        }
    }
    $reason = text(isset($in['reason']) ? $in['reason'] : '', 500);
    if (slen($reason) < 10) fail('Укажите основание отзыва подписи (не короче 10 символов).');
    $confirmed = require_confirm($dir, $in, '');
    if ((string) $confirmed['id'] !== (string) $user['id']) fail('Сессия изменилась. Войдите снова.', 401);
    if (count(isset($document['signatureEvents']) && is_array($document['signatureEvents']) ? $document['signatureEvents'] : array()) >= 1000) {
        fail('Журнал подписей документа заполнен. Создайте новую версию.', 409);
    }

    $event = array(
        'id' => new_id('edre_'), 'type' => 'revoked', 'signatureId' => $signatureId,
        'editorialId' => (string) $editorialId, 'documentId' => $documentId,
        'documentVersion' => (int) $document['version'],
        'digest' => isset($signedEvent['digest']) ? (string) $signedEvent['digest'] : '',
        'at' => date('c'), 'actorId' => (string) $user['id'],
        'actorName' => isset($user['name']) ? (string) $user['name'] : 'Участник редакции',
        'emailMasked' => security_mask_email(isset($user['email']) ? $user['email'] : ''),
        'reason' => $reason, 'method' => 'email_code_confirmed_revoke',
    );
    $event = ec_signature_event_seal($dir, $event);
    if (!$event) fail('Не удалось защитить запись отзыва. Подпись не изменена.', 503);
    if (!isset($document['signatureEvents']) || !is_array($document['signatureEvents'])) $document['signatureEvents'] = array();
    $document['signatureEvents'][] = $event;
    $ws['documents'][$index] = $document;
    $ws = ec_commit($dir, $editorial, $ws, $confirmed, 'document-signature-revoke',
        (string) $document['title'] . ' · ' . $signatureId . ' · ' . $reason);
    $updatedIndex = ec_document_index($ws, $documentId);
    $updatedDocument = $updatedIndex >= 0 ? $ws['documents'][$updatedIndex] : $document;
    security_event($dir, 'document.signature_revoked', $confirmed['email'], 'version_' . (int) $document['version']);
    respond(array('ok' => true, 'verification' => ec_document_signature_report($dir, $editorialId, $updatedDocument)));
}

function ec_route_list($dir, $in) {
    $user = require_staff($dir, $in, '');
    $out = array();
    foreach (read_editorials($dir) as $editorial) {
        $ws = ec_workspace($dir, (string) $editorial['id']);
        if (!ec_can_view($dir, $editorial, $ws, $user)) continue;
        $posts = read_json($dir . '/posts.json', array());
        $pending = 0;
        foreach ($posts as $post) if (isset($post['editorialId'], $post['status']) &&
            (string) $post['editorialId'] === (string) $editorial['id'] && $post['status'] === 'pending') $pending++;
        $appeals = 0;
        foreach ($ws['vetoes'] as $veto) foreach (isset($veto['appeals']) && is_array($veto['appeals']) ? $veto['appeals'] : array() as $appeal) {
            if (isset($appeal['status']) && $appeal['status'] === 'open') $appeals++;
        }
        $out[] = array(
            'id' => $editorial['id'], 'name' => $editorial['name'], 'region' => $editorial['region'],
            'members' => count(ec_member_ids($dir, $editorial, $ws)), 'pendingMaterials' => $pending,
            'activeElections' => count(array_filter($ws['elections'], function ($e) { return in_array($e['status'], array('nominations_open', 'voting_open'), true); })),
            'appeals' => $appeals,
            'can' => array(
                'workspace.manage' => ec_has_power($dir, $editorial, $ws, $user, 'workspace.manage'),
                'staff.manage' => ec_has_power($dir, $editorial, $ws, $user, 'staff.manage'),
                'materials.review' => ec_has_power($dir, $editorial, $ws, $user, 'materials.review'),
                'documents.review' => ec_has_power($dir, $editorial, $ws, $user, 'documents.review'),
                'documents.manage' => ec_has_power($dir, $editorial, $ws, $user, 'documents.manage'),
                'elections.manage' => ec_has_power($dir, $editorial, $ws, $user, 'elections.manage'),
                'veto.issue' => ec_has_power($dir, $editorial, $ws, $user, 'veto.issue'),
                'veto.appeal' => ec_has_power($dir, $editorial, $ws, $user, 'veto.appeal'),
                'modes.manage' => ec_has_power($dir, $editorial, $ws, $user, 'modes.manage'),
            ),
        );
    }
    respond(array('ok' => true, 'editorials' => $out));
}

/* API маршруты. Каждый изменяющий запрос ограничен полномочием внутри
   конкретной редакции, а чувствительные решения требуют почтового кода. */
function editorial_control_routes($act, $dir) {
    if ($act === 'editorial-control-list') {
        ec_route_list($dir, body());
        return true;
    }
    if ($act === 'editorial-control-view') {
        $in = body();
        ec_route_view($dir, $in, ec_safe_id(isset($in['editorialId']) ? $in['editorialId'] : ''));
        return true;
    }
    if ($act === 'editorial-document-verify') {
        $in = body();
        ec_route_document_verify($dir, $in, ec_safe_id(isset($in['editorialId']) ? $in['editorialId'] : ''));
        return true;
    }

    $supported = array(
        'editorial-position-save', 'editorial-appointment-save', 'editorial-appointment-close',
        'editorial-document-save', 'editorial-document-review', 'editorial-document-sign-request', 'editorial-document-sign', 'editorial-document-revoke-signature',
        'editorial-mode-save', 'editorial-election-create',
        'editorial-election-nominate', 'editorial-election-start-voting', 'editorial-election-vote',
        'editorial-election-close', 'editorial-election-cancel', 'editorial-veto-create',
        'editorial-veto-appeal', 'editorial-veto-review', 'editorial-material-review',
    );
    if (!in_array($act, $supported, true)) return false;
    $in = body();
    $editorialId = ec_safe_id(isset($in['editorialId']) ? $in['editorialId'] : '');
    if ($editorialId === '') fail('Не выбрана редакция.');
    if ($act === 'editorial-document-review') {
        ec_route_document_review($dir, $in, $editorialId);
        return true;
    }
    if ($act === 'editorial-document-sign-request') {
        ec_route_document_sign_request($dir, $in, $editorialId);
        return true;
    }
    if ($act === 'editorial-document-sign') {
        ec_route_document_sign($dir, $in, $editorialId);
        return true;
    }
    if ($act === 'editorial-document-revoke-signature') {
        ec_route_document_revoke($dir, $in, $editorialId);
        return true;
    }

    if ($act === 'editorial-position-save') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'staff.manage', true);
        $id = isset($in['id']) && $in['id'] !== '' ? ec_safe_id($in['id']) : new_id('ep_');
        $title = text(isset($in['title']) ? $in['title'] : '', 100);
        $duties = text(isset($in['duties']) ? $in['duties'] : '', 1200);
        $powers = ec_powers(isset($in['powers']) ? $in['powers'] : array());
        if (slen($title) < 2) fail('Укажите название должности.');
        if (slen($duties) < 10) fail('Опишите обязанности: минимум 10 символов.');
        $found = false;
        foreach ($ws['positions'] as $i => $position) {
            if ((string) $position['id'] !== $id) continue;
            $history = isset($position['history']) && is_array($position['history']) ? $position['history'] : array();
            $history[] = ec_position_snapshot($position);
            if (count($history) > 30) $history = array_slice($history, -30);
            $ws['positions'][$i] = array(
                'id' => $id, 'title' => $title, 'duties' => $duties, 'powers' => $powers,
                'active' => !isset($in['active']) || $in['active'] !== false,
                'version' => (int) (isset($position['version']) ? $position['version'] : 1) + 1,
                'history' => $history, 'updatedAt' => date('c'),
            );
            $found = true;
            break;
        }
        if (!$found) {
            if (count($ws['positions']) >= 60) fail('В редакции уже 60 должностей.');
            $ws['positions'][] = array('id' => $id, 'title' => $title, 'duties' => $duties,
                'powers' => $powers, 'active' => true, 'version' => 1, 'history' => array(), 'createdAt' => date('c'));
        }
        ec_commit($dir, $editorial, $ws, $user, 'position-save', $title . ' · версия должности');
        respond(array('ok' => true, 'id' => $id));
    }

    if ($act === 'editorial-appointment-save') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'staff.manage', true);
        $userId = ec_safe_id(isset($in['userId']) ? $in['userId'] : '');
        $target = ec_user($dir, $userId);
        if (!$target || !ec_is_member($dir, $editorial, $ws, $target)) fail('Назначить можно только участника этой редакции.');
        $positionId = ec_safe_id(isset($in['positionId']) ? $in['positionId'] : '');
        $position = null;
        foreach ($ws['positions'] as $item) if ($item['id'] === $positionId && !empty($item['active'])) $position = $item;
        if (!$position) fail('Выберите действующую должность.');
        $duties = text(isset($in['duties']) ? $in['duties'] : $position['duties'], 1200);
        $powers = ec_powers(isset($in['powers']) ? $in['powers'] : $position['powers']);
        if (slen($duties) < 10) fail('Обязанности назначения: минимум 10 символов.');
        if (array_diff($powers, $position['powers'])) fail('Назначение не может получить полномочия, которых нет в описании должности.');
        $basis = text(isset($in['basis']) ? $in['basis'] : '', 500);
        if (slen($basis) < 5) fail('Укажите основание назначения.');
        $startRaw = text(isset($in['startAt']) ? $in['startAt'] : '', 40);
        $start = $startRaw !== '' ? strtotime($startRaw) : time();
        $endRaw = text(isset($in['endAt']) ? $in['endAt'] : '', 40);
        $end = $endRaw !== '' ? strtotime($endRaw) : 0;
        if (!$start || ($endRaw !== '' && !$end) || ($end && $end <= $start)) fail('Проверьте даты начала и окончания срока.');
        $id = isset($in['id']) && $in['id'] !== '' ? ec_safe_id($in['id']) : new_id('ea_');
        $found = false;
        foreach ($ws['appointments'] as $i => $appointment) {
            if ((string) $appointment['id'] !== $id) continue;
            $history = isset($appointment['history']) && is_array($appointment['history']) ? $appointment['history'] : array();
            $history[] = ec_appointment_snapshot($appointment);
            if (count($history) > 30) $history = array_slice($history, -30);
            $ws['appointments'][$i] = array(
                'id' => $id, 'userId' => $userId, 'positionId' => $positionId,
                'title' => $position['title'], 'duties' => $duties, 'powers' => $powers,
                'startAt' => date('c', $start), 'endAt' => $end ? date('c', $end) : '',
                'basis' => $basis, 'status' => 'active', 'version' => (int) $appointment['version'] + 1,
                'history' => $history, 'appointedAt' => isset($appointment['appointedAt']) ? $appointment['appointedAt'] : date('c'),
                'appointedBy' => $user['name'], 'updatedAt' => date('c'),
            );
            $found = true;
            break;
        }
        if (!$found) {
            if (count($ws['appointments']) >= 1000) fail('Список назначений заполнен.');
            $ws['appointments'][] = array(
                'id' => $id, 'userId' => $userId, 'positionId' => $positionId,
                'title' => $position['title'], 'duties' => $duties, 'powers' => $powers,
                'startAt' => date('c', $start), 'endAt' => $end ? date('c', $end) : '',
                'basis' => $basis, 'status' => 'active', 'version' => 1, 'history' => array(),
                'appointedAt' => date('c'), 'appointedBy' => $user['name'],
            );
        }
        ec_commit($dir, $editorial, $ws, $user, 'appointment-save', $target['name'] . ' · ' . $position['title'] . ' · ' . $basis);
        respond(array('ok' => true, 'id' => $id));
    }

    if ($act === 'editorial-appointment-close') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'staff.manage', true);
        $id = ec_safe_id(isset($in['id']) ? $in['id'] : '');
        $reason = text(isset($in['reason']) ? $in['reason'] : '', 500);
        if (slen($reason) < 5) fail('Укажите основание прекращения назначения.');
        $found = false;
        foreach ($ws['appointments'] as $i => $appointment) {
            if ((string) $appointment['id'] !== $id) continue;
            if ($appointment['status'] !== 'active') fail('Назначение уже закрыто.', 409);
            $history = isset($appointment['history']) && is_array($appointment['history']) ? $appointment['history'] : array();
            $history[] = ec_appointment_snapshot($appointment);
            $ws['appointments'][$i]['history'] = array_slice($history, -30);
            $ws['appointments'][$i]['status'] = 'ended';
            $ws['appointments'][$i]['version'] = (int) $appointment['version'] + 1;
            $ws['appointments'][$i]['endAt'] = date('c');
            $ws['appointments'][$i]['endedAt'] = date('c');
            $ws['appointments'][$i]['endedBy'] = $user['name'];
            $ws['appointments'][$i]['endReason'] = $reason;
            $found = true;
            break;
        }
        if (!$found) fail('Назначение не найдено.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'appointment-close', $id . ' · ' . $reason);
        respond(array('ok' => true));
    }

    if ($act === 'editorial-document-save') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'documents.manage', true);
        $id = isset($in['id']) && $in['id'] !== '' ? ec_safe_id($in['id']) : new_id('edoc_');
        $type = isset($in['type']) ? (string) $in['type'] : 'document';
        if (!in_array($type, array('rule', 'document', 'resolution', 'minutes'), true)) fail('Неизвестный вид документа.');
        $title = text(isset($in['title']) ? $in['title'] : '', 160);
        $bodyText = text(isset($in['body']) ? $in['body'] : '', 20000);
        $scope = text(isset($in['scope']) ? $in['scope'] : '', 160);
        $status = isset($in['status']) ? (string) $in['status'] : 'draft';
        if (!in_array($status, array('draft', 'archived'), true)) fail('Опубликовать документ можно только после назначенной проверки и полного чек-листа.', 409);
        if (slen($title) < 3 || slen($bodyText) < 10) fail('Укажите название и текст документа (не короче 10 символов).');
        if (array_key_exists('signatureRequired', $in) && !is_bool($in['signatureRequired'])) fail('Настройка обязательной подписи передана неверно.');
        $existingIndex = ec_document_index($ws, $id);
        $signatureRequired = array_key_exists('signatureRequired', $in)
            ? $in['signatureRequired']
            : ($existingIndex >= 0 ? (!array_key_exists('signatureRequired', $ws['documents'][$existingIndex]) || (bool) $ws['documents'][$existingIndex]['signatureRequired']) : true);
        $document = null;
        foreach ($ws['documents'] as $i => $existing) {
            if ((string) $existing['id'] !== $id) continue;
            $history = isset($existing['history']) && is_array($existing['history']) ? $existing['history'] : array();
            if (count($history) >= 1000) fail('Журнал версий документа заполнен. История сохранена; создайте отдельную запись для дальнейшей работы.', 409);
            $history[] = ec_document_snapshot($existing);
            $reviewerId = (string) (isset($existing['assignedReviewerId']) ? $existing['assignedReviewerId'] : '');
            $reviewer = $reviewerId !== '' ? ec_user($dir, $reviewerId) : null;
            if (!$reviewer || !ec_has_power($dir, $editorial, $ws, $reviewer, 'documents.review') ||
                !in_array($reviewerId, ec_member_ids($dir, $editorial, $ws), true)) $reviewerId = '';
            $nextReviewStatus = $status === 'published' ? 'approved' : ($status === 'archived' ? 'archived' : 'draft');
            $document = array('id' => $id, 'type' => $type, 'title' => $title, 'body' => $bodyText,
                'scope' => $scope, 'status' => $status, 'signatureRequired' => $signatureRequired,
                'signatureEvents' => array(), 'reviewStatus' => $nextReviewStatus,
                'assignedReviewerId' => $reviewerId, 'assignedReviewerName' => $reviewerId !== '' ? (string) $reviewer['name'] : '',
                'submittedById' => '', 'submittedByName' => '', 'reviewChecklist' => ec_document_review_blank_checklist(),
                'reviewHistory' => isset($existing['reviewHistory']) && is_array($existing['reviewHistory']) ? $existing['reviewHistory'] : array(),
                'version' => (int) $existing['version'] + 1, 'history' => $history,
                'createdAt' => $existing['createdAt'], 'updatedAt' => date('c'),
                'createdBy' => $existing['createdBy'], 'createdById' => isset($existing['createdById']) ? $existing['createdById'] : (string) $user['id'],
                'updatedBy' => $user['name'], 'updatedById' => (string) $user['id']);
            $document = ec_document_review_record_event($document, $user, 'version_created',
                isset($existing['reviewStatus']) ? $existing['reviewStatus'] : 'draft', $nextReviewStatus,
                'Создана версия ' . (int) $document['version'] . '; предыдущие решения сохранены в истории.');
            $ws['documents'][$i] = $document;
            break;
        }
        if (!$document) {
            if (count($ws['documents']) >= 1000) fail('В редакции уже 1 000 документов.');
            $document = array('id' => $id, 'type' => $type, 'title' => $title, 'body' => $bodyText,
                'scope' => $scope, 'status' => $status, 'signatureRequired' => $signatureRequired,
                'signatureEvents' => array(), 'reviewStatus' => $status === 'published' ? 'approved' : ($status === 'archived' ? 'archived' : 'draft'),
                'assignedReviewerId' => '', 'assignedReviewerName' => '', 'submittedById' => '', 'submittedByName' => '',
                'reviewChecklist' => ec_document_review_blank_checklist(), 'reviewHistory' => array(),
                'version' => 1, 'history' => array(), 'createdAt' => date('c'), 'updatedAt' => date('c'),
                'createdBy' => $user['name'], 'createdById' => (string) $user['id'],
                'updatedBy' => $user['name'], 'updatedById' => (string) $user['id']);
            $document = ec_document_review_record_event($document, $user, 'created', '', $document['reviewStatus'], 'Создана версия 1.');
            $ws['documents'][] = $document;
        }
        ec_commit($dir, $editorial, $ws, $user, 'document-save', $title . ' · версия ' . $document['version']);
        respond(array('ok' => true, 'id' => $id, 'version' => $document['version']));
    }

    if ($act === 'editorial-mode-save') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'modes.manage', true);
        $id = isset($in['id']) && $in['id'] !== '' ? ec_safe_id($in['id']) : new_id('emode_');
        $name = text(isset($in['name']) ? $in['name'] : '', 100);
        $scope = isset($in['scope']) ? (string) $in['scope'] : 'editorial';
        if (!in_array($scope, array('editorial', 'region', 'section'), true)) fail('Выберите область действия режима.');
        $area = text(isset($in['area']) ? $in['area'] : '', 120);
        $startRaw = text(isset($in['startAt']) ? $in['startAt'] : '', 40);
        $endRaw = text(isset($in['endAt']) ? $in['endAt'] : '', 40);
        $start = strtotime($startRaw); $end = strtotime($endRaw);
        $banner = text(isset($in['banner']) ? $in['banner'] : '', 400);
        $status = isset($in['status']) ? (string) $in['status'] : 'draft';
        $sections = isset($in['sections']) ? $in['sections'] : array();
        $sectionKeys = array('news', 'authors', 'applications', 'documents', 'staff', 'elections', 'archive');
        $approvalOrder = isset($in['approvalOrder']) ? $in['approvalOrder'] : array();
        if (!is_array($sections) || !is_array($approvalOrder)) fail('Список разделов или согласующих передан неверно.');
        $cleanSections = array();
        foreach (array_slice($sections, 0, 7) as $key) {
            if (!is_string($key) || !in_array($key, $sectionKeys, true)) fail('В списке доступных разделов есть неизвестный пункт.');
            if (!in_array($key, $cleanSections, true)) $cleanSections[] = $key;
        }
        $cleanOrder = array();
        foreach (array_slice($approvalOrder, 0, 10) as $positionId) {
            $positionId = is_string($positionId) ? $positionId : '';
            $exists = false;
            foreach ($ws['positions'] as $position) if ($position['id'] === $positionId && !empty($position['active']) && in_array('materials.review', $position['powers'], true)) $exists = true;
            if (!$exists) fail('В порядке согласования выбрана должность без полномочия проверки материалов.');
            if (!in_array($positionId, $cleanOrder, true)) $cleanOrder[] = $positionId;
        }
        if (slen($name) < 2 || $area === '' || !$start || !$end || $end <= $start) fail('Проверьте название, область и период режима.');
        if (!in_array($status, array('draft', 'published', 'archived'), true)) fail('Неизвестный статус режима.');
        $mode = null;
        foreach ($ws['modes'] as $i => $existing) {
            if ((string) $existing['id'] !== $id) continue;
            $history = isset($existing['history']) && is_array($existing['history']) ? $existing['history'] : array();
            $history[] = ec_mode_snapshot($existing);
            if (count($history) > 30) $history = array_slice($history, -30);
            $mode = array('id' => $id, 'name' => $name, 'scope' => $scope, 'area' => $area,
                'startAt' => date('c', $start), 'endAt' => date('c', $end), 'banner' => $banner,
                'sections' => $cleanSections, 'approvalOrder' => $cleanOrder, 'status' => $status,
                'version' => (int) $existing['version'] + 1, 'history' => $history,
                'createdAt' => $existing['createdAt'], 'updatedAt' => date('c'), 'updatedBy' => $user['name']);
            $ws['modes'][$i] = $mode;
            break;
        }
        if (!$mode) {
            $mode = array('id' => $id, 'name' => $name, 'scope' => $scope, 'area' => $area,
                'startAt' => date('c', $start), 'endAt' => date('c', $end), 'banner' => $banner,
                'sections' => $cleanSections, 'approvalOrder' => $cleanOrder, 'status' => $status,
                'version' => 1, 'history' => array(), 'createdAt' => date('c'), 'updatedAt' => date('c'), 'updatedBy' => $user['name']);
            $ws['modes'][] = $mode;
        }
        ec_commit($dir, $editorial, $ws, $user, 'mode-save', $name . ' · ' . $area . ' · версия ' . $mode['version']);
        respond(array('ok' => true, 'id' => $id, 'version' => $mode['version']));
    }

    if ($act === 'editorial-election-create') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'elections.manage', true);
        foreach ($ws['elections'] as $existing) if (in_array($existing['status'], array('nominations_open', 'voting_open'), true)) fail('В этой редакции уже идут выборы.', 409);
        $title = text(isset($in['title']) ? $in['title'] : '', 140);
        if ($title === '') $title = 'Выборы главного редактора · ' . $editorial['name'];
        $positionId = ec_safe_id(isset($in['positionId']) ? $in['positionId'] : '');
        $position = null;
        foreach ($ws['positions'] as $p) {
            $titleUpper = function_exists('supper') ? supper($p['title']) : strtoupper($p['title']);
            if ($p['id'] === $positionId && !empty($p['active']) &&
                strpos($titleUpper, 'РЕДАКТОР') !== false && strpos($titleUpper, 'ГЛАВН') !== false) $position = $p;
        }
        if (!$position) fail('Выберите действующую должность «Главный редактор».');
        $nominationEnd = strtotime((string) (isset($in['nominationEndsAt']) ? $in['nominationEndsAt'] : ''));
        $votingEnd = strtotime((string) (isset($in['votingEndsAt']) ? $in['votingEndsAt'] : ''));
        $termEnd = strtotime((string) (isset($in['termEndsAt']) ? $in['termEndsAt'] : ''));
        if (!$nominationEnd || !$votingEnd || !$termEnd || $nominationEnd <= time() || $votingEnd <= $nominationEnd || $termEnd <= $votingEnd) {
            fail('Сроки должны идти по порядку: выдвижение, голосование, окончание полномочий.');
        }
        $ownerCandidateAllowed = !empty($in['ownerCandidateAllowed']);
        $ownerVoterAllowed = !empty($in['ownerVoterAllowed']);
        $members = ec_member_ids($dir, $editorial, $ws);
        $owners = array();
        foreach (read_users($dir) as $candidate) if (ec_is_owner($candidate) && (!isset($candidate['status']) || !in_array($candidate['status'], array('deleted', 'suspended'), true))) $owners[] = (string) $candidate['id'];
        $candidatePool = $members;
        if ($ownerCandidateAllowed) $candidatePool = array_values(array_unique(array_merge($candidatePool, $owners)));
        else $candidatePool = array_values(array_diff($candidatePool, $owners));
        $voterPool = $members;
        if ($ownerVoterAllowed) $voterPool = array_values(array_unique(array_merge($voterPool, $owners)));
        else $voterPool = array_values(array_diff($voterPool, $owners));
        $candidateIds = isset($in['candidateIds']) ? ec_ids($in['candidateIds'], $candidatePool, 'Кандидаты') : $candidatePool;
        $voterIds = isset($in['voterIds']) ? ec_ids($in['voterIds'], $voterPool, 'Избиратели') : $voterPool;
        if (!$candidateIds || !$voterIds) fail('Для выборов нужен хотя бы один допустимый кандидат и избиратель.');
        $election = array(
            'id' => new_id('eel_'), 'title' => $title, 'positionId' => $positionId,
            'positionTitle' => $position['title'], 'positionDuties' => $position['duties'], 'positionPowers' => $position['powers'],
            'status' => 'nominations_open', 'createdAt' => date('c'),
            'nominationEndsAt' => date('c', $nominationEnd), 'votingEndsAt' => date('c', $votingEnd), 'termEndsAt' => date('c', $termEnd),
            'ownerCandidateAllowed' => $ownerCandidateAllowed, 'ownerVoterAllowed' => $ownerVoterAllowed,
            'candidateIds' => $candidateIds, 'voterIds' => $voterIds, 'votersSnapshot' => array(),
            'nominations' => array(), 'ballots' => array(), 'salt' => bin2hex(random_bytes(32)),
            'createdBy' => $user['name'], 'protocol' => null,
        );
        $ws['elections'][] = $election;
        ec_commit($dir, $editorial, $ws, $user, 'election-create', $title . ' · выдвижение до ' . $election['nominationEndsAt']);
        respond(array('ok' => true, 'electionId' => $election['id']));
    }

    if ($act === 'editorial-election-nominate') {
        $user = require_staff($dir, $in, '');
        $editorial = ec_editorial($dir, $editorialId);
        if (!$editorial) fail('Редакция не найдена.', 404);
        $ws = ec_workspace($dir, $editorialId);
        $electionId = ec_safe_id(isset($in['electionId']) ? $in['electionId'] : '');
        $statement = text(isset($in['statement']) ? $in['statement'] : '', 1600);
        if (slen($statement) < 30) fail('Программа кандидата — минимум 30 символов.');
        $found = false;
        foreach ($ws['elections'] as $i => $election) {
            if ($election['id'] !== $electionId) continue;
            if ($election['status'] !== 'nominations_open' || time() > strtotime($election['nominationEndsAt'])) fail('Выдвижение закрыто.', 409);
            if (!in_array((string) $user['id'], $election['candidateIds'], true)) fail('Вы не входите в список допустимых кандидатов.', 403);
            $exists = false;
            foreach ($election['nominations'] as $nom) if ((string) $nom['userId'] === (string) $user['id']) $exists = true;
            if ($exists) fail('Вы уже подали кандидатуру.', 409);
            $election['nominations'][] = array('userId' => (string) $user['id'], 'name' => (string) $user['name'],
                'statement' => $statement, 'at' => date('c'));
            $ws['elections'][$i] = $election;
            $found = true;
            break;
        }
        if (!$found) fail('Выборы не найдены.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'election-nominate', $user['name'] . ' выдвинул(а) кандидатуру');
        respond(array('ok' => true));
    }

    if ($act === 'editorial-election-start-voting') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'elections.manage', true);
        $id = ec_safe_id(isset($in['electionId']) ? $in['electionId'] : '');
        $found = false;
        foreach ($ws['elections'] as $i => $election) {
            if ($election['id'] !== $id) continue;
            if ($election['status'] !== 'nominations_open') fail('Сейчас нельзя начать голосование.', 409);
            if (time() < strtotime($election['nominationEndsAt'])) fail('Срок выдвижения ещё не закончился.');
            if (count($election['nominations']) < 1) fail('Нет кандидатов; закройте выборы без результата или продлите срок отдельным новым решением.');
            $eligible = array();
            foreach ($election['voterIds'] as $voterId) {
                $target = ec_user($dir, $voterId);
                if (!$target || (isset($target['status']) && in_array($target['status'], array('deleted', 'suspended'), true))) continue;
                if (ec_is_owner($target) && empty($election['ownerVoterAllowed'])) continue;
                $eligible[] = (string) $voterId;
            }
            if (!$eligible) fail('К голосованию не осталось допустимых избирателей.');
            $election['votersSnapshot'] = $eligible;
            $election['status'] = 'voting_open';
            $election['votingStartedAt'] = date('c');
            $ws['elections'][$i] = $election;
            $found = true;
            break;
        }
        if (!$found) fail('Выборы не найдены.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'election-start-voting', $id . ' · список избирателей зафиксирован');
        respond(array('ok' => true));
    }

    if ($act === 'editorial-election-vote') {
        $user = require_staff($dir, $in, '');
        $editorial = ec_editorial($dir, $editorialId);
        if (!$editorial) fail('Редакция не найдена.', 404);
        $ws = ec_workspace($dir, $editorialId);
        $id = ec_safe_id(isset($in['electionId']) ? $in['electionId'] : '');
        $candidateId = ec_safe_id(isset($in['candidateId']) ? $in['candidateId'] : '');
        $found = false;
        foreach ($ws['elections'] as $i => $election) {
            if ($election['id'] !== $id) continue;
            if ($election['status'] !== 'voting_open' || time() > strtotime($election['votingEndsAt'])) fail('Голосование закрыто.', 409);
            if (!in_array((string) $user['id'], $election['votersSnapshot'], true)) fail('Вас нет в зафиксированном списке избирателей.', 403);
            $nomination = null;
            foreach ($election['nominations'] as $nom) if ((string) $nom['userId'] === $candidateId) $nomination = $nom;
            if (!$nomination) fail('Выберите кандидата, чья кандидатура принята к голосованию.');
            $key = ec_voter_hash($user['id'], $election['salt']);
            foreach ($election['ballots'] as $ballot) {
                if (isset($ballot['voterKey']) && hash_equals((string) $ballot['voterKey'], $key)) {
                    if ((string) $ballot['candidateId'] === $candidateId) respond(array('ok' => true, 'replayed' => true));
                    fail('Голос уже принят; изменить его нельзя.', 409);
                }
            }
            $election['ballots'][] = array('voterKey' => $key, 'candidateId' => $candidateId, 'at' => date('c'));
            $ws['elections'][$i] = $election;
            $found = true;
            break;
        }
        if (!$found) fail('Выборы не найдены.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'election-vote', $id . ' · бюллетень принят (голос анонимизирован)');
        respond(array('ok' => true));
    }

    if ($act === 'editorial-election-close') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'elections.manage', true);
        $id = ec_safe_id(isset($in['electionId']) ? $in['electionId'] : '');
        $found = false;
        foreach ($ws['elections'] as $i => $election) {
            if ($election['id'] !== $id) continue;
            if ($election['status'] !== 'voting_open') fail('Сейчас нельзя закрыть голосование.', 409);
            if (time() < strtotime($election['votingEndsAt'])) fail('Срок голосования ещё не закончился.');
            if (strtotime($election['termEndsAt']) <= time()) fail('Срок полномочий уже истёк. Создайте новые выборы с актуальным сроком.');
            $tally = array();
            foreach ($election['nominations'] as $nom) $tally[(string) $nom['userId']] = array('userId' => (string) $nom['userId'], 'name' => (string) $nom['name'], 'votes' => 0);
            foreach ($election['ballots'] as $ballot) {
                if (isset($tally[$ballot['candidateId']])) $tally[$ballot['candidateId']]['votes']++;
            }
            $rows = array_values($tally);
            usort($rows, function ($a, $b) { return $b['votes'] === $a['votes'] ? strcmp($a['name'], $b['name']) : $b['votes'] - $a['votes']; });
            $votes = count($election['ballots']);
            $topVotes = $rows ? (int) $rows[0]['votes'] : 0;
            $leaders = array_values(array_filter($rows, function ($row) use ($topVotes) { return (int) $row['votes'] === $topVotes; }));
            $winner = ($votes > 0 && count($leaders) === 1) ? $leaders[0] : null;
            $election['status'] = $winner ? 'completed' : ($votes > 0 && count($leaders) > 1 ? 'tied' : 'no_result');
            $protocolRows = array();
            foreach ($rows as $row) $protocolRows[] = array('name' => $row['name'], 'votes' => (int) $row['votes']);
            $protocol = array(
                'closedAt' => date('c'), 'eligibleVoters' => count($election['votersSnapshot']),
                'votesCast' => $votes,
                'turnoutPercent' => count($election['votersSnapshot']) ? round(($votes / count($election['votersSnapshot'])) * 100, 1) : 0,
                'tally' => $protocolRows, 'winnerId' => $winner ? $winner['userId'] : '',
                'winnerName' => $winner ? $winner['name'] : '', 'winnerVotes' => $winner ? (int) $winner['votes'] : 0,
                'method' => 'Один подтверждённый голос на избирателя; наибольшее число голосов. При равенстве нужен новый тур.',
            );
            $election['protocol'] = $protocol;
            $election['closedAt'] = date('c');
            $doc = ec_resolution_doc($ws, $editorial, $election, $protocol, $user);
            $ws['documents'][] = $doc;
            $election['resolutionId'] = $doc['id'];
            $ws['elections'][$i] = $election;
            if ($winner) {
                $position = null;
                foreach ($ws['positions'] as $p) if ($p['id'] === $election['positionId']) $position = $p;
                if (!$position) fail('Должность исчезла до оформления результата.');
                foreach ($ws['appointments'] as $j => $oldAppointment) {
                    if ($oldAppointment['positionId'] === $position['id'] && $oldAppointment['status'] === 'active') {
                        $snapshots = isset($oldAppointment['history']) ? $oldAppointment['history'] : array();
                        $snapshots[] = ec_appointment_snapshot($oldAppointment);
                        $ws['appointments'][$j]['history'] = array_slice($snapshots, -30);
                        $ws['appointments'][$j]['status'] = 'ended';
                        $ws['appointments'][$j]['version'] = (int) $oldAppointment['version'] + 1;
                        $ws['appointments'][$j]['endAt'] = date('c');
                        $ws['appointments'][$j]['endReason'] = 'Завершено после опубликования постановления по итогам выборов ' . $id;
                    }
                }
                $ws['appointments'][] = array(
                    'id' => new_id('ea_'), 'userId' => $winner['userId'], 'positionId' => $position['id'],
                    'title' => $position['title'], 'duties' => $position['duties'], 'powers' => $position['powers'],
                    'startAt' => date('c'), 'endAt' => $election['termEndsAt'],
                    'basis' => 'Постановление ' . $doc['id'] . ' по итогам выборов ' . $id,
                    'status' => 'active', 'version' => 1, 'history' => array(),
                    'appointedAt' => date('c'), 'appointedBy' => 'Результат выборов',
                );
            }
            $found = true;
            break;
        }
        if (!$found) fail('Выборы не найдены.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'election-close', $id . ' · ' . $election['status'] . ' · ' . $election['protocol']['winnerName']);
        respond(array('ok' => true, 'status' => $election['status'], 'protocol' => $election['protocol'], 'resolutionId' => $election['resolutionId']));
    }

    if ($act === 'editorial-election-cancel') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'elections.manage', true);
        $id = ec_safe_id(isset($in['electionId']) ? $in['electionId'] : '');
        $reason = text(isset($in['reason']) ? $in['reason'] : '', 500);
        if (slen($reason) < 10) fail('Для отмены выборов требуется основание не короче 10 символов.');
        $found = false;
        foreach ($ws['elections'] as $i => $election) {
            if ($election['id'] !== $id) continue;
            if (!in_array($election['status'], array('nominations_open', 'voting_open'), true)) fail('Эти выборы уже закрыты.', 409);
            $election['status'] = 'cancelled';
            $election['cancelledAt'] = date('c');
            $election['cancelledBy'] = $user['name'];
            $election['cancelReason'] = $reason;
            $ws['elections'][$i] = $election;
            $doc = array('id' => new_id('edoc_'), 'type' => 'minutes', 'title' => 'Решение об отмене выборов · ' . $editorial['name'],
                'body' => 'Выборы «' . $election['title'] . '» отменены. Основание: ' . $reason,
                'scope' => 'Редакция ' . $editorial['name'], 'status' => 'published', 'version' => 1,
                'history' => array(), 'createdAt' => date('c'), 'updatedAt' => date('c'), 'createdBy' => $user['name']);
            $ws['documents'][] = $doc;
            $found = true;
            break;
        }
        if (!$found) fail('Выборы не найдены.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'election-cancel', $id . ' · ' . $reason);
        respond(array('ok' => true));
    }

    if ($act === 'editorial-veto-create') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'veto.issue', true);
        $scope = isset($in['scope']) ? (string) $in['scope'] : '';
        if (!in_array($scope, array('material', 'editorial'), true)) fail('Область вето должна быть «материал» или «вся редакция».');
        $postId = $scope === 'material' ? ec_safe_id(isset($in['postId']) ? $in['postId'] : '') : '';
        if ($scope === 'material') {
            $allPosts = read_json($dir . '/posts.json', array());
            if (!isset($allPosts[$postId]) || !isset($allPosts[$postId]['editorialId']) || $allPosts[$postId]['editorialId'] !== $editorialId) fail('Материал этой редакции не найден.', 404);
        }
        $reason = text(isset($in['reason']) ? $in['reason'] : '', 1000);
        $days = isset($in['days']) ? (int) $in['days'] : 0;
        if (slen($reason) < 10) fail('Для вето нужно основание не короче 10 символов.');
        if ($days < 1 || $days > 365) fail('Срок вето — от 1 до 365 дней.');
        $veto = array(
            'id' => new_id('ev_'), 'editorialId' => $editorialId, 'scope' => $scope, 'postId' => $postId,
            'reason' => $reason, 'status' => 'active', 'createdAt' => date('c'),
            'endsAt' => date('c', time() + $days * 86400), 'issuedBy' => $user['name'], 'issuedById' => $user['id'],
            'appeals' => array(), 'history' => array(array('at' => date('c'), 'by' => $user['name'], 'action' => 'Вето введено', 'reason' => $reason)),
        );
        $ws['vetoes'][] = $veto;
        ec_commit($dir, $editorial, $ws, $user, 'veto-create', $scope . ($postId ? ' · ' . $postId : '') . ' · ' . $reason . ' · ' . $days . ' дней');
        respond(array('ok' => true, 'id' => $veto['id'], 'endsAt' => $veto['endsAt']));
    }

    if ($act === 'editorial-veto-appeal') {
        $user = require_staff($dir, $in, '');
        $editorial = ec_editorial($dir, $editorialId);
        if (!$editorial) fail('Редакция не найдена.', 404);
        $ws = ec_workspace($dir, $editorialId);
        $vetoId = ec_safe_id(isset($in['vetoId']) ? $in['vetoId'] : '');
        $note = text(isset($in['note']) ? $in['note'] : '', 1000);
        if (slen($note) < 10) fail('Опишите доводы для обжалования: минимум 10 символов.');
        $found = false;
        foreach ($ws['vetoes'] as $i => $veto) {
            if ($veto['id'] !== $vetoId || !in_array($veto['status'], array('active', 'appealed'), true)) continue;
            if (strtotime($veto['endsAt']) < time()) fail('Срок вето закончился; обжалование закрыто.', 409);
            $allowed = ec_is_member($dir, $editorial, $ws, $user);
            if ($veto['scope'] === 'material' && !empty($veto['postId'])) {
                $posts = read_json($dir . '/posts.json', array());
                if (isset($posts[$veto['postId']]['authorId']) && $posts[$veto['postId']]['authorId'] === $user['id']) $allowed = true;
            }
            if (!$allowed) fail('Обжаловать вето может участник редакции или автор затронутого материала.', 403);
            foreach ($veto['appeals'] as $oldAppeal) if ($oldAppeal['userId'] === $user['id'] && $oldAppeal['status'] === 'open') fail('Ваше обжалование уже рассматривается.', 409);
            $ws['vetoes'][$i]['appeals'][] = array('id' => new_id('eva_'), 'userId' => $user['id'], 'name' => $user['name'],
                'note' => $note, 'at' => date('c'), 'status' => 'open');
            $ws['vetoes'][$i]['status'] = 'appealed';
            $ws['vetoes'][$i]['history'][] = array('at' => date('c'), 'by' => $user['name'], 'action' => 'Подано обжалование', 'reason' => $note);
            $found = true;
            break;
        }
        if (!$found) fail('Действующее вето не найдено.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'veto-appeal', $vetoId . ' · ' . $note);
        respond(array('ok' => true));
    }

    if ($act === 'editorial-veto-review') {
        list($user, $editorial, $ws) = ec_require($dir, $in, $editorialId, 'veto.appeal', true);
        $vetoId = ec_safe_id(isset($in['vetoId']) ? $in['vetoId'] : '');
        $appealId = ec_safe_id(isset($in['appealId']) ? $in['appealId'] : '');
        $decision = isset($in['decision']) ? (string) $in['decision'] : '';
        $note = text(isset($in['note']) ? $in['note'] : '', 600);
        if (!in_array($decision, array('uphold', 'lift'), true)) fail('Выберите: оставить вето или снять его.');
        if (slen($note) < 10) fail('Для решения по обжалованию запишите основание (от 10 символов).');
        $found = false;
        foreach ($ws['vetoes'] as $i => $veto) {
            if ($veto['id'] !== $vetoId) continue;
            foreach ($veto['appeals'] as $j => $appeal) {
                if ($appeal['id'] !== $appealId || $appeal['status'] !== 'open') continue;
                if ($veto['issuedById'] === $user['id'] && !ec_is_root($user)) fail('Нельзя рассматривать собственное вето; передайте обжалование другому руководителю.', 403);
                $ws['vetoes'][$i]['appeals'][$j]['status'] = $decision === 'lift' ? 'accepted' : 'rejected';
                $ws['vetoes'][$i]['appeals'][$j]['decidedAt'] = date('c');
                $ws['vetoes'][$i]['appeals'][$j]['decidedBy'] = $user['name'];
                $ws['vetoes'][$i]['appeals'][$j]['decisionNote'] = $note;
                if ($decision === 'lift') $ws['vetoes'][$i]['status'] = 'lifted';
                else $ws['vetoes'][$i]['status'] = 'active';
                $ws['vetoes'][$i]['history'][] = array('at' => date('c'), 'by' => $user['name'],
                    'action' => $decision === 'lift' ? 'Вето снято по апелляции' : 'Вето оставлено в силе', 'reason' => $note);
                $found = true;
                break 2;
            }
        }
        if (!$found) fail('Открытое обжалование не найдено.', 404);
        ec_commit($dir, $editorial, $ws, $user, 'veto-review', $vetoId . ' · ' . $decision . ' · ' . $note);
        respond(array('ok' => true));
    }

    if ($act === 'editorial-material-review') {
        $user = require_staff($dir, $in, '');
        $editorial = ec_editorial($dir, $editorialId);
        if (!$editorial) fail('Редакция не найдена.', 404);
        $ws = ec_workspace($dir, $editorialId);
        if (!ec_has_power($dir, $editorial, $ws, $user, 'materials.review')) fail('Нет полномочия проверять материалы этой редакции.', 403);
        $user = require_confirm($dir, $in, '');
        $id = ec_safe_id(isset($in['id']) ? $in['id'] : '');
        $decision = isset($in['decision']) ? (string) $in['decision'] : '';
        $note = text(isset($in['note']) ? $in['note'] : '', 800);
        if (!in_array($decision, array('approve', 'reject'), true)) fail('Неизвестное решение.');
        if ($decision === 'reject' && slen($note) < 5) fail('Для возврата на доработку требуется замечание не короче 5 символов.');
        $posts = read_json($dir . '/posts.json', array());
        if (!isset($posts[$id]) || !isset($posts[$id]['editorialId']) || (string) $posts[$id]['editorialId'] !== $editorialId) fail('Материал этой редакции не найден.', 404);
        if ($posts[$id]['status'] !== 'pending') fail('Материал уже рассмотрен.', 409);
        if ($decision === 'approve') {
            $veto = ec_post_veto($dir, $posts[$id]);
            if ($veto) fail('Публикация заблокирована действующим вето. Сначала рассмотрите его обжалование или дождитесь окончания срока.', 409);
        }
        $order = isset($posts[$id]['editorialReviewOrder']) && is_array($posts[$id]['editorialReviewOrder']) ? $posts[$id]['editorialReviewOrder'] : array();
        if (!$order) $order = array(''); /* пустой порядок — одно согласование уполномоченным редактором */
        $reviews = isset($posts[$id]['editorialReviews']) && is_array($posts[$id]['editorialReviews']) ? $posts[$id]['editorialReviews'] : array();
        $step = count($reviews);
        if ($step >= count($order)) fail('Порядок согласования уже завершён. Обновите очередь.', 409);
        $requiredPosition = $order[$step];
        if ($requiredPosition !== '' && !ec_is_root($user)) {
            $holds = false;
            foreach (ec_active_appointments($ws, (string) $user['id']) as $appointment) {
                if ($appointment['positionId'] === $requiredPosition && in_array('materials.review', $appointment['powers'], true)) $holds = true;
            }
            if (!$holds) fail('Сейчас ждёт решения должность по следующему этапу согласования.', 403);
        }
        $reviews[] = array('at' => date('c'), 'by' => $user['name'], 'userId' => $user['id'],
            'positionId' => $requiredPosition, 'decision' => $decision, 'note' => $note);
        $posts[$id]['editorialReviews'] = $reviews;
        $posts[$id]['reviewNote'] = $note;
        $posts[$id]['reviewedAt'] = date('c');
        if ($decision === 'reject') {
            $posts[$id]['status'] = 'rejected';
            $posts[$id]['editorialDecision'] = 'returned';
        } elseif (count($reviews) >= count($order)) {
            if (!empty($posts[$id]['authorId'])) {
                $author = ec_user($dir, $posts[$id]['authorId']);
                if (!$author || (isset($author['status']) && $author['status'] === 'deleted')) fail('Автор недоступен: материал не опубликован.', 409);
                require_consent($dir, $author);
                $rule = 'post.' . (isset($posts[$id]['format']) ? $posts[$id]['format'] : 'Статья');
                $award = points_award_rule($dir, $posts[$id]['authorId'], $rule, 'редакция',
                    'Материал «' . $posts[$id]['title'] . '»', 'post:' . $id);
                if (empty($award['ok'])) fail('Баллы не записаны, материал не опубликован. ' . $award['error'], 500);
            }
            $posts[$id]['status'] = 'published';
            $posts[$id]['editorialDecision'] = 'approved';
            $posts[$id]['date'] = date('c');
            $posts[$id]['reviewNote'] = '';
        }
        if (!write_json($dir . '/posts.json', $posts)) fail('Не удалось сохранить решение по материалу.', 500);
        audit_log($dir, $user['email'], 'editorial-material-review', $id . ' · ' . $decision . ' · этап ' . count($reviews) . '/' . count($order));
        respond(array('ok' => true, 'status' => $posts[$id]['status'], 'step' => count($reviews), 'stepsTotal' => count($order)));
    }

    return false;
}
