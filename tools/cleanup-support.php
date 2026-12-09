<?php
/* Локальный CLI-wrapper для удобного запуска из checkout.
   На хостинг выкладывается api/cleanup-support.php: workflow исключает tools/**.
   Этот wrapper вызывает тот же скрипт и использует ту же блокировку. */
require __DIR__ . '/../api/cleanup-support.php';
