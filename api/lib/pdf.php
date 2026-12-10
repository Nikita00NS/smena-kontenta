<?php
/* Минимальный PDF-движок для пресс-карты: без Composer и внешних сервисов.

   Текст остаётся текстом (не картинкой), кириллица обеспечивается встроенным
   TrueType-шрифтом Golos Text. Шрифт и его метрики собираются заранее:
   python3 tools/build-card-fonts.py. Лицензия — api/lib/fonts/OFL.txt.

   Движок умеет ровно то, что нужно карте: страницы, прямоугольники, линии,
   текст с переносом по словам и встроенный шрифт с ToUnicode, чтобы текст
   можно было выделить и найти в PDF. */

if (!defined('SMENA_API')) {
    http_response_code(403);
    exit;
}

function pdf_mm($mm) { return $mm * 72.0 / 25.4; }

function pdf_rgb($hex) {
    $hex = ltrim((string) $hex, '#');
    if (strlen($hex) !== 6) return array(0.0, 0.0, 0.0);
    return array(
        hexdec(substr($hex, 0, 2)) / 255.0,
        hexdec(substr($hex, 2, 2)) / 255.0,
        hexdec(substr($hex, 4, 2)) / 255.0,
    );
}

/* UTF-8 → кодовые точки без обязательного mbstring. */
function pdf_codepoints($text) {
    $out = array();
    $len = strlen((string) $text);
    for ($i = 0; $i < $len; $i++) {
        $c = ord($text[$i]);
        if ($c < 0x80) { $out[] = $c; continue; }
        if (($c & 0xE0) === 0xC0 && $i + 1 < $len) {
            $c2 = ord($text[$i + 1]);
            if (($c2 & 0xC0) === 0x80) {
                $cp = (($c & 0x1F) << 6) | ($c2 & 0x3F);
                if ($cp >= 0x80) { $out[] = $cp; $i += 1; continue; }
            }
        } elseif (($c & 0xF0) === 0xE0 && $i + 2 < $len) {
            $c2 = ord($text[$i + 1]); $c3 = ord($text[$i + 2]);
            if (($c2 & 0xC0) === 0x80 && ($c3 & 0xC0) === 0x80) {
                $cp = (($c & 0x0F) << 12) | (($c2 & 0x3F) << 6) | ($c3 & 0x3F);
                if ($cp >= 0x800) { $out[] = $cp; $i += 2; continue; }
            }
        } elseif (($c & 0xF8) === 0xF0 && $i + 3 < $len) {
            $c2 = ord($text[$i + 1]); $c3 = ord($text[$i + 2]); $c4 = ord($text[$i + 3]);
            if (($c2 & 0xC0) === 0x80 && ($c3 & 0xC0) === 0x80 && ($c4 & 0xC0) === 0x80) {
                $cp = (($c & 0x07) << 18) | (($c2 & 0x3F) << 12) | (($c3 & 0x3F) << 6) | ($c4 & 0x3F);
                if ($cp >= 0x10000 && $cp <= 0x10FFFF) { $out[] = $cp; $i += 3; continue; }
            }
        }
        $out[] = 0xFFFD;
    }
    return $out;
}

function pdf_font_load($name) {
    static $cache = array();
    if (isset($cache[$name])) return $cache[$name];
    $base = __DIR__ . '/fonts/golos-text-' . $name;
    $metricsRaw = @file_get_contents($base . '.json');
    $ttf = @file_get_contents($base . '.ttf');
    if ($metricsRaw === false || $ttf === false) {
        throw new RuntimeException('Шрифт для PDF не собран. Запустите tools/build-card-fonts.py.');
    }
    $metrics = json_decode($metricsRaw, true);
    if (!is_array($metrics) || empty($metrics['cmap']) || empty($metrics['widths'])) {
        throw new RuntimeException('Метрики шрифта PDF повреждены.');
    }
    $cache[$name] = array('metrics' => $metrics, 'ttf' => $ttf, 'used' => array());
    return $cache[$name];
}

function pdf_font_gid($font, $cp) {
    $cmap = $font['metrics']['cmap'];
    if (isset($cmap[(string) $cp])) return (int) $cmap[(string) $cp];
    if (isset($cmap['63'])) return (int) $cmap['63']; /* '?' */
    return 0;
}

function pdf_font_width($font, $gid) {
    $widths = $font['metrics']['widths'];
    return isset($widths[(string) $gid]) ? (int) $widths[(string) $gid] : 500;
}

class SmenaPdf {
    private $pages = array();
    private $current = -1;
    private $fonts = array('regular' => 'F1', 'bold' => 'F2');
    private $loaded = array();
    private $used = array('regular' => array(), 'bold' => array());
    private $images = array();

    private function font($name) {
        if (!isset($this->fonts[$name])) throw new RuntimeException('Неизвестный шрифт PDF: ' . $name);
        if (!isset($this->loaded[$name])) $this->loaded[$name] = pdf_font_load($name);
        return $this->loaded[$name];
    }

    public function addPage($widthMm, $heightMm) {
        $this->pages[] = array('w' => pdf_mm($widthMm), 'h' => pdf_mm($heightMm), 'ops' => '');
        $this->current = count($this->pages) - 1;
        return $this->current;
    }

    private function op($s) {
        if ($this->current < 0) throw new RuntimeException('Страница PDF не создана.');
        $this->pages[$this->current]['ops'] .= $s . "\n";
    }

    /* JPEG-сканы (подписи, печати). Данные вставляются как есть, DCTDecode. */
    public function image($xMm, $yMm, $wMm, $jpegBytes, $removeWhite = false) {
        $size = pdf_jpeg_size($jpegBytes);
        if (!$size || !in_array($size[2], array(1, 3), true)) {
            throw new RuntimeException('Поддерживается только JPEG в оттенках серого или RGB.');
        }
        $tag = 'Im' . (count($this->images) + 1);
        $this->images[] = array('tag' => $tag, 'data' => $jpegBytes,
            'w' => $size[0], 'h' => $size[1], 'components' => $size[2], 'removeWhite' => (bool) $removeWhite);
        $hMm = $wMm * $size[1] / max(1, $size[0]);
        $this->op(sprintf("q\n%.3F 0 0 %.3F %.3F %.3F cm\n/%s Do\nQ",
            pdf_mm($wMm), pdf_mm($hMm), pdf_mm($xMm), pdf_mm($yMm), $tag));
        return $hMm;
    }

    public function rect($xMm, $yMm, $wMm, $hMm, $fillHex = null, $strokeHex = null, $lineWidthMm = 0.25) {
        $x = pdf_mm($xMm); $y = pdf_mm($yMm); $w = pdf_mm($wMm); $h = pdf_mm($hMm);
        $parts = array();
        if ($fillHex !== null) {
            $c = pdf_rgb($fillHex);
            $parts[] = sprintf('%.3F %.3F %.3F rg', $c[0], $c[1], $c[2]);
        }
        if ($strokeHex !== null) {
            $c = pdf_rgb($strokeHex);
            $parts[] = sprintf('%.3F %.3F %.3F RG', $c[0], $c[1], $c[2]);
            $parts[] = sprintf('%.3F w', pdf_mm($lineWidthMm));
        }
        $parts[] = sprintf('%.3F %.3F %.3F %.3F re', $x, $y, $w, $h);
        if ($fillHex !== null && $strokeHex !== null) $parts[] = 'B';
        elseif ($fillHex !== null) $parts[] = 'f';
        else $parts[] = 'S';
        $this->op(implode("\n", $parts));
    }

    public function line($x1Mm, $y1Mm, $x2Mm, $y2Mm, $hex = '111111', $lineWidthMm = 0.2) {
        $c = pdf_rgb($hex);
        $this->op(sprintf("%.3F %.3F %.3F RG\n%.3F w\n%.3F %.3F m\n%.3F %.3F l\nS",
            $c[0], $c[1], $c[2], pdf_mm($lineWidthMm),
            pdf_mm($x1Mm), pdf_mm($y1Mm), pdf_mm($x2Mm), pdf_mm($y2Mm)));
    }

    public function textWidth($text, $sizePt, $fontName = 'regular') {
        $font = $this->font($fontName);
        $width = 0.0;
        foreach (pdf_codepoints($text) as $cp) {
            $gid = pdf_font_gid($font, $cp);
            $width += pdf_font_width($font, $gid) * $sizePt / 1000.0;
        }
        return $width;
    }

    /* Перенос по словам; слишком длинное слово режется по символам. */
    public function wrap($text, $sizePt, $maxWidthPt, $fontName = 'regular') {
        $lines = array();
        foreach (preg_split('/\R/u', (string) $text) as $paragraph) {
            $words = preg_split('/\s+/u', trim($paragraph), -1, PREG_SPLIT_NO_EMPTY);
            if (!$words) { $lines[] = ''; continue; }
            $line = '';
            foreach ($words as $word) {
                $candidate = $line === '' ? $word : $line . ' ' . $word;
                if ($this->textWidth($candidate, $sizePt, $fontName) <= $maxWidthPt) {
                    $line = $candidate;
                    continue;
                }
                if ($line !== '') { $lines[] = $line; $line = ''; }
                if ($this->textWidth($word, $sizePt, $fontName) <= $maxWidthPt) {
                    $line = $word;
                    continue;
                }
                $chunk = '';
                foreach (pdf_codepoints($word) as $cp) {
                    $ch = $this->codepointUtf8($cp);
                    if ($chunk !== '' && $this->textWidth($chunk . $ch, $sizePt, $fontName) > $maxWidthPt) {
                        $lines[] = $chunk;
                        $chunk = $ch;
                    } else {
                        $chunk .= $ch;
                    }
                }
                $line = $chunk;
            }
            if ($line !== '') $lines[] = $line;
        }
        return $lines;
    }

    private function codepointUtf8($cp) {
        if ($cp < 0x80) return chr($cp);
        if ($cp < 0x800) return chr(0xC0 | ($cp >> 6)) . chr(0x80 | ($cp & 0x3F));
        if ($cp < 0x10000) return chr(0xE0 | ($cp >> 12)) . chr(0x80 | (($cp >> 6) & 0x3F)) . chr(0x80 | ($cp & 0x3F));
        return chr(0xF0 | ($cp >> 18)) . chr(0x80 | (($cp >> 12) & 0x3F)) . chr(0x80 | (($cp >> 6) & 0x3F)) . chr(0x80 | ($cp & 0x3F));
    }

    /* $yMm — базовая линия текста, отсчёт снизу страницы. */
    public function text($xMm, $yMm, $sizePt, $text, $fontName = 'regular', $hex = '111111') {
        $font = $this->font($fontName);
        $tag = $this->fonts[$fontName];
        $hexStr = '';
        foreach (pdf_codepoints($text) as $cp) {
            $gid = pdf_font_gid($font, $cp);
            $this->used[$fontName][$gid] = $cp;
            $hexStr .= sprintf('%04X', $gid);
        }
        $c = pdf_rgb($hex);
        $this->op(sprintf("BT\n%.3F %.3F %.3F rg\n/%s %.3F Tf\n1 0 0 1 %.3F %.3F Tm\n<%s> Tj\nET",
            $c[0], $c[1], $c[2], $tag, $sizePt, pdf_mm($xMm), pdf_mm($yMm), $hexStr));
    }

    public function textBlock($xMm, $topYFromBottomMm, $sizePt, $text, $maxWidthMm, $lineHeightMm, $fontName = 'regular', $hex = '111111', $maxLines = 0) {
        $lines = $this->wrap($text, $sizePt, pdf_mm($maxWidthMm), $fontName);
        if ($maxLines > 0 && count($lines) > $maxLines) {
            $lines = array_slice($lines, 0, $maxLines);
            $last = $lines[$maxLines - 1];
            while ($last !== '' && $this->textWidth($last . '…', $sizePt, $fontName) > pdf_mm($maxWidthMm)) {
                $last = substr($last, 0, -1);
            }
            $lines[$maxLines - 1] = rtrim($last) . '…';
        }
        $y = $topYFromBottomMm;
        foreach ($lines as $line) {
            $this->text($xMm, $y, $sizePt, $line, $fontName, $hex);
            $y -= $lineHeightMm;
        }
        return $y;
    }

    private function stream($data, $extra = '') {
        $raw = $data;
        $filter = '';
        if (function_exists('gzcompress')) {
            $compressed = gzcompress($data, 6);
            if ($compressed !== false && strlen($compressed) < strlen($data)) {
                $raw = $compressed;
                $filter = ' /Filter /FlateDecode';
            }
        }
        return '<< /Length ' . strlen($raw) . $filter . $extra . " >>\nstream\n" . $raw . "\nendstream";
    }

    private function toUnicode($fontName) {
        $pairs = $this->used[$fontName];
        ksort($pairs);
        $out = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" .
            "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" .
            "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" .
            "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n";
        $chunks = array_chunk($pairs, 100, true);
        foreach ($chunks as $chunk) {
            $out .= count($chunk) . " beginbfchar\n";
            foreach ($chunk as $gid => $cp) {
                if ($cp <= 0xFFFF) $unicode = sprintf('%04X', $cp);
                else {
                    $cp -= 0x10000;
                    $unicode = sprintf('%04X%04X', 0xD800 + ($cp >> 10), 0xDC00 + ($cp & 0x3FF));
                }
                $out .= sprintf("<%04X> <%s>\n", $gid, $unicode);
            }
            $out .= "endbfchar\n";
        }
        $out .= "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend";
        return $out;
    }

    public function output() {
        foreach (array_keys($this->fonts) as $name) $this->font($name);

        $objects = array(1 => '', 2 => '');
        $next = 3;
        $fontIds = array();
        foreach ($this->fonts as $name => $tag) {
            $fontIds[$name] = array(
                'type0' => $next++, 'cid' => $next++, 'desc' => $next++,
                'file' => $next++, 'unicode' => $next++,
            );
            for ($i = 0; $i < 5; $i++) $objects[$next - 1 - $i] = '';
        }

        $kids = array();
        $fontResources = array();
        foreach ($this->fonts as $name => $tag) {
            $fontResources[] = '/' . $tag . ' ' . $fontIds[$name]['type0'] . ' 0 R';
        }
        $xobjects = '';
        if ($this->images) {
            /* слоты под картинки резервируются до страниц, чтобы id были известны */
            $imageIds = array();
            foreach ($this->images as $img) {
                $imageIds[$img['tag']] = $next++;
            }
            $parts = array();
            foreach ($imageIds as $tag => $id) $parts[] = '/' . $tag . ' ' . $id . ' 0 R';
            $xobjects = ' /XObject << ' . implode(' ', $parts) . ' >>';
            foreach ($this->images as $img) {
                $colorSpace = $img['components'] === 1 ? '/DeviceGray' : '/DeviceRGB';
                $mask = !empty($img['removeWhite']) ? ($img['components'] === 1 ? ' /Mask [245 255]' : ' /Mask [245 255 245 255 245 255]') : '';
                $objects[$imageIds[$img['tag']]] = '<< /Type /XObject /Subtype /Image /Width ' .
                    $img['w'] . ' /Height ' . $img['h'] . ' /ColorSpace ' . $colorSpace . ' ' .
                    "/BitsPerComponent 8 /Filter /DCTDecode" . $mask . " /Length " . strlen($img['data']) .
                    " >>\nstream\n" . $img['data'] . "\nendstream";
            }
        }
        $resources = '<< /Font << ' . implode(' ', $fontResources) . ' >>' . $xobjects . ' >>';
        foreach ($this->pages as $page) {
            $contentId = $next++;
            $pageId = $next++;
            $objects[$contentId] = $this->stream($page['ops']);
            $objects[$pageId] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' .
                sprintf('%.3F %.3F', $page['w'], $page['h']) . '] /Resources ' . $resources .
                ' /Contents ' . $contentId . ' 0 R >>';
            $kids[] = $pageId . ' 0 R';
        }

        foreach ($this->fonts as $name => $tag) {
            $ids = $fontIds[$name];
            $font = $this->loaded[$name];
            $m = $font['metrics'];
            $baseName = 'GolosText-' . ucfirst($name);
            $objects[$ids['type0']] = '<< /Type /Font /Subtype /Type0 /BaseFont /' . $baseName .
                ' /Encoding /Identity-H /DescendantFonts [' . $ids['cid'] . ' 0 R] /ToUnicode ' . $ids['unicode'] . ' 0 R >>';

            $w = array();
            $used = $this->used[$name];
            if (!$used) $used = array(0 => 32);
            ksort($used);
            foreach (array_keys($used) as $gid) {
                $w[] = $gid . ' [' . pdf_font_width($font, $gid) . ']';
            }
            $objects[$ids['cid']] = '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /' . $baseName .
                ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ' . $ids['desc'] .
                ' 0 R /DW 1000 /W [' . implode(' ', $w) . '] /CIDToGIDMap /Identity >>';

            $bbox = implode(' ', array_map('intval', $m['bbox']));
            $objects[$ids['desc']] = '<< /Type /FontDescriptor /FontName /' . $baseName .
                ' /Flags 4 /FontBBox [' . $bbox . '] /ItalicAngle ' . (float) $m['italicAngle'] .
                ' /Ascent ' . (int) $m['ascent'] . ' /Descent ' . (int) $m['descent'] .
                ' /CapHeight ' . (int) $m['capHeight'] . ' /StemV 80 /FontFile2 ' . $ids['file'] . ' 0 R >>';
            $objects[$ids['file']] = $this->stream($font['ttf'], ' /Length1 ' . strlen($font['ttf']));
            $objects[$ids['unicode']] = $this->stream($this->toUnicode($name));
        }

        $objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
        $objects[2] = '<< /Type /Pages /Kids [' . implode(' ', $kids) . '] /Count ' . count($this->pages) . ' >>';
        ksort($objects);

        $pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
        $offsets = array(0 => 0);
        foreach ($objects as $id => $body) {
            $offsets[$id] = strlen($pdf);
            $pdf .= $id . " 0 obj\n" . $body . "\nendobj\n";
        }
        $xrefPos = strlen($pdf);
        $size = count($objects) + 1;
        $pdf .= "xref\n0 " . $size . "\n0000000000 65535 f \n";
        for ($id = 1; $id < $size; $id++) {
            $pdf .= sprintf("%010d 00000 n \n", $offsets[$id]);
        }
        $pdf .= "trailer\n<< /Size " . $size . " /Root 1 0 R >>\nstartxref\n" . $xrefPos . "\n%%EOF";
        return $pdf;
    }
}

/* Название региона берём из той же карты, что и сайт: assets/js/map-data.js. */
/* Размеры JPEG из маркера SOF0/SOF1/SOF2 — без внешних библиотек. */
function pdf_jpeg_size($data) {
    if (substr((string) $data, 0, 2) !== "\xFF\xD8") return null;
    $len = strlen($data);
    $i = 2;
    while ($i + 9 < $len) {
        if ($data[$i] !== "\xFF") { $i++; continue; }
        $marker = ord($data[$i + 1]);
        if ($marker === 0xD8 || ($marker >= 0xD0 && $marker <= 0xD9)) { $i += 2; continue; }
        if ($i + 4 > $len) break;
        $seg = (ord($data[$i + 2]) << 8) | ord($data[$i + 3]);
        if ($seg < 2) break;
        $isSof = ($marker >= 0xC0 && $marker <= 0xCF && $marker !== 0xC4 && $marker !== 0xC8 && $marker !== 0xCC);
        if ($isSof && $i + 9 < $len && $seg >= 8) {
            $h = (ord($data[$i + 5]) << 8) | ord($data[$i + 6]);
            $w = (ord($data[$i + 7]) << 8) | ord($data[$i + 8]);
            $components = ord($data[$i + 9]);
            if ($w > 0 && $h > 0 && $components > 0 && $seg >= 8 + 3 * $components) {
                return array($w, $h, $components);
            }
        }
        $i += 2 + $seg;
    }
    return null;
}

function card_region_name($slug) {
    static $names = null;
    if ($names === null) {
        $names = array();
        $path = __DIR__ . '/../../assets/js/map-data.js';
        $raw = @file_get_contents($path);
        if ($raw !== false && preg_match_all('/name:"([^"]+)",short:"[^"]*",slug:"([^"]+)"/u', $raw, $matches, PREG_SET_ORDER)) {
            foreach ($matches as $row) $names[$row[2]] = $row[1];
        }
    }
    $slug = (string) $slug;
    return isset($names[$slug]) ? $names[$slug] : $slug;
}

function card_pdf_date($iso) {
    $iso = (string) $iso;
    /* Даты ручного вручения хранятся как календарный день без времени. */
    if (preg_match('/^([0-9]{4})-([0-9]{2})-([0-9]{2})$/', $iso, $m)) {
        return $m[3] . '.' . $m[2] . '.' . $m[1];
    }
    $ts = strtotime($iso);
    if ($ts === false) return '—';
    return date('d.m.Y', $ts);
}

/* Подписи руководителей никогда не лежат в публичных assets/.
   Рабочая папка: $DATA_DIR/signatures/, вне public_html на хостинге. */
function card_private_signature_bytes($filename) {
    global $DATA_DIR;
    $allowed = array('sign-sirik.jpg', 'sign-ilin.jpg');
    if (!in_array((string) $filename, $allowed, true) || !isset($DATA_DIR) || !is_string($DATA_DIR) || $DATA_DIR === '') {
        return null;
    }
    $path = $DATA_DIR . DIRECTORY_SEPARATOR . 'signatures' . DIRECTORY_SEPARATOR . $filename;
    if (!is_file($path) || !is_readable($path)) return null;
    $length = @filesize($path);
    if ($length === false || $length < 4 || $length > 5 * 1024 * 1024) return null;
    $bytes = @file_get_contents($path);
    if ($bytes === false) return null;
    $size = pdf_jpeg_size($bytes);
    if (!$size || !in_array($size[2], array(1, 3), true) || $size[0] > 8000 || $size[1] > 4000) return null;
    return $bytes;
}

/* Две стороны карты на одном листе A4 в реальном размере 85,6 × 54 мм. */
function card_pdf_bytes($card, $verifyCode) {
    if (function_exists('dv_require_org_signatures')) dv_require_org_signatures();
    $signatureScans = array(
        'sirik' => card_private_signature_bytes('sign-sirik.jpg'),
        'ilin' => card_private_signature_bytes('sign-ilin.jpg'),
    );
    $pdf = new SmenaPdf();
    $pdf->addPage(210, 297);

    $cardW = 85.6; $cardH = 54.0;
    $left = 15.0; $gap = 8.0;
    $top = 297.0 - 22.0;             /* верхняя граница карт от низа листа */
    $y = $top - $cardH;
    $backX = $left + $cardW + $gap;

    $number = isset($card['number']) ? (string) $card['number'] : '';
    $name = isset($card['authorName']) ? (string) $card['authorName'] : '';
    $region = card_region_name(isset($card['authorRegion']) ? $card['authorRegion'] : '');
    $role = isset($card['authorRole']) ? (string) $card['authorRole'] : '';
    $meta = trim($region . ($role !== '' ? ' · ' . $role : ''));
    $approvedAt = !empty($card['approvedAt']) ? $card['approvedAt'] : (isset($card['issuedAt']) ? $card['issuedAt'] : '');
    $approved = card_pdf_date($approvedAt);
    $until = card_pdf_date(isset($card['validUntil']) ? $card['validUntil'] : '');

    /* Подписи сторон и метки реза. */
    $pdf->text($left, $top + 3.0, 7.0, 'Лицевая сторона', 'regular', '555555');
    $pdf->text($backX, $top + 3.0, 7.0, 'Оборотная сторона', 'regular', '555555');
    foreach (array($left, $backX) as $cx) {
        foreach (array($y, $y + $cardH) as $cy) {
            $pdf->line($cx - 3.0, $cy, $cx - 0.8, $cy, '999999', 0.15);
            $pdf->line($cx + $cardW + 0.8, $cy, $cx + $cardW + 3.0, $cy, '999999', 0.15);
        }
        foreach (array($cx, $cx + $cardW) as $cx2) {
            $pdf->line($cx2, $y - 3.0, $cx2, $y - 0.8, '999999', 0.15);
            $pdf->line($cx2, $y + $cardH + 0.8, $cx2, $y + $cardH + 3.0, '999999', 0.15);
        }
    }

    /* Лицевая сторона. */
    $pdf->rect($left, $y, $cardW, $cardH, '121110', null);
    $pdf->rect($left, $y + $cardH - 1.2, $cardW, 1.2, 'F26B21', null);
    $pdf->text($left + 5.0, $y + $cardH - 8.0, 7.0, 'СМЕНА КОНТЕНТА', 'bold', 'F4F2ED');
    $pdf->text($left + 5.0, $y + $cardH - 13.5, 6.5, 'Пресс-карта автора', 'regular', 'C9C5BD');
    $pdf->textBlock($left + 5.0, $y + 27.0, 12.0, $name, $cardW - 10.0, 5.0, 'bold', 'F4F2ED', 2);
    $pdf->textBlock($left + 5.0, $y + 15.0, 6.5, $meta, $cardW - 10.0, 3.2, 'regular', 'C9C5BD', 1);
    $pdf->text($left + 5.0, $y + 6.0, 6.5, '№ ' . $number, 'bold', 'F4F2ED');
    $untilText = 'до ' . $until;
    $untilWidth = $pdf->textWidth($untilText, 6.5, 'bold') * 25.4 / 72.0;
    $pdf->text($left + $cardW - 5.0 - $untilWidth, $y + 6.0, 6.5, $untilText, 'bold', 'F4F2ED');

    /* Оборотная сторона. */
    $pdf->rect($backX, $y, $cardW, $cardH, 'FFFFFF', '111111', 0.25);
    $ty = $y + $cardH - 6.0;
    $ty = $pdf->textBlock($backX + 5.0, $ty, 6.2,
        'Карта подтверждает сотрудничество с проектом «Смена контента». Не является удостоверением журналиста зарегистрированного СМИ и не даёт права на доступ на закрытые мероприятия.',
        $cardW - 10.0, 3.1, 'regular', '111111', 4);
    $ty -= 1.0;
    $pdf->text($backX + 5.0, $ty, 6.2, 'Проверка: smenakontenta.ru/verify', 'bold', '111111'); $ty -= 3.4;
    $pdf->text($backX + 5.0, $ty, 6.2, 'Номер: ' . $number, 'regular', '111111'); $ty -= 3.4;
    $pdf->text($backX + 5.0, $ty, 6.2, 'Код: ' . $verifyCode, 'bold', '111111'); $ty -= 4.2;
    $pdf->text($backX + 5.0, $ty, 6.2, 'Одобрена: ' . $approved . ' · Действует до: ' . $until, 'regular', '111111');

    /* Две подписи руководителей встроены в макет карты из закрытого хранилища. */
    $signatureRows = array(
        array($backX + 5.0, 'Н. Сирик', $signatureScans['sirik']),
        array($backX + 44.0, 'Б. Ильин', $signatureScans['ilin']),
    );
    foreach ($signatureRows as $signatureRow) {
        $pdf->text($signatureRow[0], $y + 17.0, 4.1, 'Подписал(а) от проекта', 'regular', '555555');
        $size = pdf_jpeg_size($signatureRow[2]);
        $signatureWidth = 15.0;
        if ($size && $signatureWidth * $size[1] / $size[0] > 7.5) {
            $signatureWidth = 7.5 * $size[0] / $size[1];
        }
        $pdf->image($signatureRow[0] + 1.0, $y + 8.0, $signatureWidth, $signatureRow[2], true);
        $pdf->line($signatureRow[0], $y + 7.4, $signatureRow[0] + 32.0, $y + 7.4, '999999', 0.2);
        $pdf->text($signatureRow[0], $y + 3.4, 4.8, $signatureRow[1], 'bold', '111111');
    }

    /* Инструкция под картами — короткая, без колонтитулов. */
    $pdf->textBlock($left, $y - 12.0, 8.0,
        'Печатайте в масштабе 100 % на плотной бумаге. Размер карты — 85,6 × 54 мм. Вырежьте обе стороны по рамке.',
        180.0, 4.2, 'regular', '333333', 2);

    return $pdf->output();
}

/* ============================================================================
   АКТ ПЕРЕДАЧИ ПРЕСС-КАРТЫ: внутренний лист A4 для редакции.
   Личное вручение и почтовая отправка — разные события и разные формы акта.
   Факсимиле двух руководителей загружаются только из закрытой папки данных.
   ========================================================================== */
function card_act_pdf_bytes($card, $docNo = '', $verifyCode = '') {
    $pdf = new SmenaPdf();
    $pdf->addPage(210, 297);

    $left = 20.0;
    $width = 170.0;
    $top = 297.0 - 20.0;

    $number = isset($card['number']) ? (string) $card['number'] : '';
    if ($docNo === '') $docNo = 'СК-АКТ-' . date('y') . '-' . strtoupper(bin2hex(random_bytes(3)));
    $delivery = isset($card['delivery']) && is_array($card['delivery']) ? $card['delivery'] : array();
    $dispatch = isset($card['dispatch']) && is_array($card['dispatch']) ? $card['dispatch'] : array();
    $postal = isset($delivery['method']) && $delivery['method'] === 'post';
    $recipient = !empty($delivery['fullName']) ? (string) $delivery['fullName']
        : (isset($card['authorName']) ? (string) $card['authorName'] : '');
    $region = card_region_name(isset($card['authorRegion']) ? $card['authorRegion'] : '');
    $approvedAt = !empty($card['approvedAt']) ? $card['approvedAt'] : (isset($card['issuedAt']) ? $card['issuedAt'] : '');
    $approved = card_pdf_date($approvedAt);
    $until = card_pdf_date(isset($card['validUntil']) ? $card['validUntil'] : '');
    $handoverDate = card_pdf_date(isset($card['handedOverAt']) ? $card['handedOverAt'] : '');
    $sentDate = card_pdf_date(isset($dispatch['sentAt']) ? $dispatch['sentAt'] : '');
    $eventDate = $postal ? $sentDate : $handoverDate;
    $eventLabel = $postal ? 'Дата передачи почтовому оператору' : 'Дата фактического вручения';

    $signatureScans = array(
        'sirik' => card_private_signature_bytes('sign-sirik.jpg'),
        'ilin' => card_private_signature_bytes('sign-ilin.jpg'),
    );
    if (!$signatureScans['sirik'] || !$signatureScans['ilin']) {
        throw new RuntimeException('CARD_ACT_SIGNATURES_MISSING');
    }

    $brand = 'ПРОЕКТ «СМЕНА КОНТЕНТА»';
    $brandWidth = $pdf->textWidth($brand, 8.0, 'bold') * 25.4 / 72.0;
    $pdf->text((210.0 - $brandWidth) / 2.0, $top, 8.0, $brand, 'bold', '555555');
    $title = $postal ? 'АКТ ПЕРЕДАЧИ ДЛЯ ПОЧТОВОЙ ОТПРАВКИ' : 'АКТ ЛИЧНОЙ ПЕРЕДАЧИ';
    $titleWidth = $pdf->textWidth($title, 13.0, 'bold') * 25.4 / 72.0;
    $pdf->text((210.0 - $titleWidth) / 2.0, $top - 10.0, 13.0, $title, 'bold', '111111');
    $subtitle = 'пресс-карты автора проекта «Смена контента»';
    $subtitleWidth = $pdf->textWidth($subtitle, 9.5, 'regular') * 25.4 / 72.0;
    $pdf->text((210.0 - $subtitleWidth) / 2.0, $top - 17.0, 9.5, $subtitle, 'regular', '333333');
    $pdf->line($left, $top - 21.0, $left + $width, $top - 21.0, '999999', 0.25);

    $pdf->text($left, $top - 28.0, 8.5, 'г. Москва', 'regular', '333333');
    $pdf->textBlock($left + 72.0, $top - 28.0, 8.2, $eventLabel . ': ' . $eventDate,
        $width - 72.0, 4.0, 'bold', '111111', 2);

    if ($postal) {
        $intro = 'Проект «Смена контента» передал пресс-карту почтовому оператору для отправки по адресу, ' .
            'указанному в заявке. Этот акт подтверждает передачу отправления проектом и не подтверждает ' .
            'фактическое вручение карты получателю.';
    } else {
        $intro = 'Проект «Смена контента» передал, а указанный ниже получатель принял пресс-карту лично. ' .
            'Подписи сторон подтверждают, что карта фактически вручена и получена в указанную дату.';
    }
    $y = $pdf->textBlock($left, $top - 36.0, 9.0, $intro, $width, 4.6, 'regular', '111111', 5) - 5.0;

    $rows = array(
        array('Получатель', $recipient !== '' ? $recipient : '—'),
        array('Регион', $region !== '' ? $region : '—'),
        array('Пресс-карта', '№ ' . ($number !== '' ? $number : '—')),
        array('Номер акта', $docNo),
        array('Дата одобрения заявки', $approved),
        array('Действует до', $until),
        array('Способ получения', $postal ? 'Почтовая отправка' : 'Лично в Москве'),
    );
    $rows[] = array('Код проверки', $verifyCode !== '' ? $verifyCode : '—');
    if ($postal) {
        $rows[] = array('Дата отправки', $sentDate);
        if (!empty($dispatch['tracking'])) $rows[] = array('Почтовый идентификатор', (string) $dispatch['tracking']);
    } else {
        $rows[] = array('Дата фактической передачи', $handoverDate);
        $rows[] = array('Место фактической передачи', !empty($card['handedOverPlace']) ? (string) $card['handedOverPlace'] : '—');
    }
    foreach ($rows as $row) {
        $pdf->text($left, $y, 8.5, $row[0], 'regular', '555555');
        $value = (string) $row[1];
        $pdf->textBlock($left + 58.0, $y, 8.7, $value, $width - 58.0, 4.0, 'bold', '111111', 3);
        $pdf->line($left, $y - 2.0, $left + $width, $y - 2.0, 'DDDDDD', 0.15);
        $lineCount = count($pdf->wrap($value, 8.7, pdf_mm($width - 58.0), 'bold'));
        $y -= max(7.2, min(15.0, 4.0 * $lineCount + 2.8));
    }
    $y -= 4.0;
    $notice = $postal
        ? 'Пресс-карта подтверждает сотрудничество с проектом, но не является удостоверением журналиста ' .
          'зарегистрированного СМИ. Подписи ниже относятся к передаче отправления проектом; ' .
          'получение адресатом подтверждается данными почтового оператора.'
        : 'Пресс-карта подтверждает сотрудничество с проектом, но не является удостоверением журналиста ' .
          'зарегистрированного СМИ и не даёт права на доступ на закрытые мероприятия.';
    $y = $pdf->textBlock($left, $y, 8.0, $notice, $width, 4.0, 'regular', '333333', 4) - 9.0;

    $signs = array(
        array('От проекта — основатель и генеральный директор', 'Сирик Никита Сергеевич', $signatureScans['sirik']),
        array('От проекта — основатель и директор', 'Ильин Борис Павлович', $signatureScans['ilin']),
    );
    if (!$postal) $signs[] = array('Карту получил(а)', $recipient !== '' ? $recipient : 'Получатель', null);
    foreach ($signs as $sign) {
        $pdf->text($left, $y, 8.2, $sign[0], 'regular', '555555');
        $y -= 11.0;
        $pdf->text($left, $y, 8.0, 'подпись', 'regular', '777777');
        $lineY = $y - 1.2;
        $pdf->line($left + 18.0, $lineY, $left + 92.0, $lineY, '111111', 0.3);
        if (!empty($sign[2])) {
            $size = pdf_jpeg_size($sign[2]);
            $imageWidth = 34.0;
            if ($size && $imageWidth * $size[1] / $size[0] > 8.0) {
                $imageWidth = 8.0 * $size[0] / $size[1];
            }
            $pdf->image($left + 24.0, $lineY + 0.35, $imageWidth, $sign[2], true);
        }
        $pdf->textBlock($left + 96.0, $y, 8.7, $sign[1], $width - 96.0, 4.0, 'bold', '111111', 2);
        $y -= 16.0;
    }

    return $pdf->output();
}

/* ============================================================================
   ДОКУМЕНТЫ ИЗ САЙТА: справка об авторстве и благодарность.
   Готовятся редакцией из карточки участника тем же движком, что и пресс-карта.
   Документы проекта составляются от проекта; оператор персональных данных —
   Ильин Борис Павлович.
   ========================================================================== */

function person_pdf_sign_line($pdf, $left, &$y, $role, $name, $scanFile, $w) {
    $scan = $scanFile ? card_private_signature_bytes($scanFile) : null;
    if ($scan) {
        $size = pdf_jpeg_size($scan);
        $signatureWidth = 30.0;
        if ($size && $signatureWidth * $size[1] / $size[0] > 6.0) {
            $signatureWidth = 6.0 * $size[0] / $size[1];
        }
        $pdf->image($left + 16.0, $y - 7.0, $signatureWidth, $scan, true);
    }
    $pdf->text($left, $y, 8.5, $role, 'regular', '555555');
    $y -= 3.6;
    $pdf->text($left, $y, 9.0, 'подпись', 'regular', '999999');
    $pdf->line($left + 16.0, $y - 1.2, $left + 88.0, $y - 1.2, '111111', 0.3);
    $pdf->text($left + 92.0, $y, 9.0, $name, 'bold', '111111');
    $y -= 14.0;
}

function person_cert_pdf_bytes($user, $number, $until, $published, $by, $docNo = '', $verifyCode = '') {
    if (function_exists('dv_require_org_signatures')) dv_require_org_signatures();
    $pdf = new SmenaPdf();
    $pdf->addPage(210, 297);

    $left = 20.0;
    $width = 170.0;
    $top = 297.0 - 24.0;

    $name = isset($user['name']) ? (string) $user['name'] : '';
    $region = '';
    if (isset($user['region']) && $user['region'] !== '') {
        $region = (string) $user['region'];
        $regions = function_exists('regions_list') ? regions_list() : array();
        foreach ($regions as $r) {
            if ((isset($r['slug']) && $r['slug'] === $region)) { $region = $r['name']; break; }
        }
    }
    $date = card_pdf_date(date('c'));
    if ($docNo === '') $docNo = 'СК-СП-' . date('y') . '-' . strtoupper(bin2hex(random_bytes(3)));

    $pdf->text($left + $width / 2 - 30.0, $top, 13.5, 'СПРАВКА', 'bold', '111111');
    $y = $top - 6.5;
    $y = $pdf->textBlock($left, $y, 10.0, 'об авторстве в проекте «Смена контента»', $width, 5.0, 'regular', '333333', 1) - 7.0;

    $y = $pdf->textBlock($left, $y, 9.5,
        'Проект «Смена контента» (город Москва, сайт smenakontenta.ru) подтверждает, что ' .
        'указанный ниже человек является автором проекта: его материалы проходят редакцию ' .
        'и выходят на сайте с подписью автора. Справка выдаётся по данным проекта на дату ' .
        'выдачи и не является удостоверением журналиста зарегистрированного СМИ.',
        $width, 4.8, 'regular', '111111', 8) - 5.0;

    $rows = array(
        array('Автор', $name !== '' ? $name : '—'),
        array('Регион', $region !== '' ? $region : '—'),
        array('Опубликованных материалов', (string) $published),
        array('Пресс-карта', $number !== '' ? '№ ' . $number . ($until !== '' ? ' · действует до ' . $until : '') : 'не выдана'),
        array('Номер справки', $docNo),
        array('Дата выдачи', $date),
        array('Код проверки', $verifyCode !== '' ? $verifyCode : '—'),
        array('Проверка проекта', 'smenakontenta.ru/verify'),
    );
    foreach ($rows as $row) {
        $pdf->text($left, $y, 9.0, $row[0], 'regular', '555555');
        $pdf->text($left + 62.0, $y, 9.0, $row[1], 'bold', '111111');
        $pdf->line($left, $y - 1.6, $left + $width, $y - 1.6, 'DDDDDD', 0.15);
        $y -= 7.2;
    }
    $y -= 4.0;

    $y = $pdf->textBlock($left, $y, 8.0,
        'Справка действует как документ проекта при проверке номера пресс-карты на странице ' .
        'smenakontenta.ru/verify. При отзыве карты справка считается недействующей.',
        $width, 4.0, 'regular', '333333', 3) - 14.0;

    person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и генеральный директор',
        'Сирик Никита Сергеевич', 'sign-sirik.jpg', $width);
    person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и директор',
        'Ильин Борис Павлович', 'sign-ilin.jpg', $width);

    return $pdf->output();
}

function person_thanks_pdf_bytes($user, $textValue, $by, $docNo = '', $verifyCode = '') {
    if (function_exists('dv_require_org_signatures')) dv_require_org_signatures();
    $pdf = new SmenaPdf();
    $pdf->addPage(210, 297);

    $left = 20.0;
    $width = 170.0;
    $top = 297.0 - 24.0;

    $name = isset($user['name']) ? (string) $user['name'] : '';
    $date = card_pdf_date(date('c'));
    if ($docNo === '') $docNo = 'СК-БЛ-' . date('y') . '-' . strtoupper(bin2hex(random_bytes(3)));

    $pdf->text($left + $width / 2 - 42.0, $top, 13.5, 'БЛАГОДАРНОСТЬ', 'bold', '111111');
    $y = $top - 6.5;
    $y = $pdf->textBlock($left, $y, 10.0, 'проекта «Смена контента»', $width, 5.0, 'regular', '333333', 1) - 8.0;

    $y = $pdf->textBlock($left, $y, 11.0,
        ($name !== '' ? $name : 'Участнику проекта') . ',',
        $width, 5.4, 'bold', '111111', 2) - 6.0;

    $y = $pdf->textBlock($left, $y, 9.8, $textValue, $width, 5.0, 'regular', '111111', 14) - 6.0;

    $y = $pdf->textBlock($left, $y, 8.5,
        'Проект «Смена контента» — молодёжное медиа и медиашкола: материалы авторов из регионов ' .
        'России выходят на сайте smenakontenta.ru.',
        $width, 4.2, 'regular', '333333', 3) - 14.0;

    $y = $pdf->textBlock($left, $y, 7.8, 'Документ ' . $docNo . ' · ' . $date . ' · код проверки: ' . ($verifyCode !== '' ? $verifyCode : '—') . ' · smenakontenta.ru/verify',
        $width, 3.8, 'regular', '777777', 2) - 4.0;
    person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и генеральный директор',
        'Сирик Никита Сергеевич', 'sign-sirik.jpg', $width);
    person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и директор',
        'Ильин Борис Павлович', 'sign-ilin.jpg', $width);

    return $pdf->output();
}

/* Справка об окончании курса медиашколы: ученик, набор, задания, баллы. */
function school_graduation_pdf_bytes($user, $cohortName, $direction, $passedCount, $totalCount, $points, $by, $docNo = '', $verifyCode = '') {
    if (function_exists('dv_require_org_signatures')) dv_require_org_signatures();
    $pdf = new SmenaPdf();
    $pdf->addPage(210, 297);

    $left = 20.0;
    $width = 170.0;
    $top = 297.0 - 24.0;

    $name = isset($user['name']) ? (string) $user['name'] : '';
    $date = card_pdf_date(date('c'));
    if ($docNo === '') $docNo = 'СК-УО-' . date('y') . '-' . strtoupper(bin2hex(random_bytes(3)));

    $pdf->text($left + $width / 2 - 46.0, $top, 13.5, 'СПРАВКА', 'bold', '111111');
    $y = $top - 6.5;
    $y = $pdf->textBlock($left, $y, 10.0, 'о завершении курса медиашколы проекта «Смена контента»', $width, 5.0, 'regular', '333333', 1) - 7.0;

    $y = $pdf->textBlock($left, $y, 9.5,
        'Проект «Смена контента» (город Москва, сайт smenakontenta.ru) подтверждает, что человек, ' .
        'указанный ниже, прошёл курс медиашколы проекта: выполнил учебные задания набора, ' .
        'получил разборы редакции и принял участие в групповых разборах. Справка — документ ' .
        'проекта, а не документ об образовании государственного образца.',
        $width, 4.8, 'regular', '111111', 8) - 5.0;

    $rows = array(
        array('Ученик', $name !== '' ? $name : '—'),
        array('Набор', $cohortName !== '' ? $cohortName : '—'),
        array('Направление', $direction !== '' ? $direction : '—'),
        array('Учебные задания', $passedCount . ' из ' . $totalCount . ' принято'),
        array('Баллы проекта', (string) $points),
        array('Номер справки', $docNo),
        array('Дата выдачи', $date),
        array('Код проверки', $verifyCode !== '' ? $verifyCode : '—'),
        array('Проверка проекта', 'smenakontenta.ru/verify'),
    );
    foreach ($rows as $row) {
        $pdf->text($left, $y, 9.0, $row[0], 'regular', '555555');
        $pdf->text($left + 62.0, $y, 9.0, $row[1], 'bold', '111111');
        $pdf->line($left, $y - 1.6, $left + $width, $y - 1.6, 'DDDDDD', 0.15);
        $y -= 7.2;
    }
    $y -= 4.0;

    $y = $pdf->textBlock($left, $y, 8.0,
        'Материалы ученика выходят на сайте с его подписью после редакции. Проверить справку ' .
        'можно через поддержку проекта на странице smenakontenta.ru/support, назвав номер документа.',
        $width, 4.0, 'regular', '333333', 3) - 14.0;

    person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и генеральный директор',
        'Сирик Никита Сергеевич', 'sign-sirik.jpg', $width);
    person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и директор',
        'Ильин Борис Павлович', 'sign-ilin.jpg', $width);

    return $pdf->output();
}

/* Соглашение об участии на один год. Онлайн-вариант содержит OTP-подтверждение
   пользователя и две факсимильные подписи руководителей; бумажный экземпляр
   намеренно остаётся неподписанным шаблоном. */
function annual_agreement_pdf_bytes($user, $terms, $docNo, $verifyCode, $signedAt, $expiresAt, $signed) {
    if ($signed && function_exists('dv_require_org_signatures')) dv_require_org_signatures();
    $pdf = new SmenaPdf();
    $pdf->addPage(210, 297);
    $left = 20.0; $width = 170.0; $top = 273.0;
    $name = isset($user['name']) ? (string) $user['name'] : '';
    $date = $signedAt !== '' ? card_pdf_date($signedAt) : card_pdf_date(date('c'));

    $title = 'СОГЛАШЕНИЕ ОБ УЧАСТИИ';
    $pdf->text($left + 39.0, $top, 13.0, $title, 'bold', '111111');
    $y = $top - 8.0;
    $pdf->textBlock($left, $y, 10.0, 'в проекте «Смена контента» · ' . $docNo, $width, 5.0, 'regular', '555555', 2);
    $y -= 13.0;

    if ($signed) {
        $pdf->rect($left, $y - 7.0, $width, 13.0, 'EEF5EF', '6C9C78', 0.35);
        $pdf->text($left + 4.0, $y + 1.0, 8.5, 'ВНУТРЕННЕЕ ПОДПИСАНИЕ ЗАПИСАНО · срок: ' . $date . ' — ' . card_pdf_date($expiresAt), 'bold', '235A32');
        $pdf->text($left + 4.0, $y - 4.5, 7.3, 'Код отправлен на подтверждённую почту участника; этот способ не является УКЭП.', 'regular', '235A32');
        $y -= 18.0;
    } else {
        $pdf->rect($left, $y - 7.0, $width, 13.0, 'FFF4E8', 'DA8B3C', 0.35);
        $pdf->text($left + 4.0, $y + 1.0, 8.5, 'НЕ ПОДПИСАНО · форма для печати и подписания от руки', 'bold', '8C4B12');
        $pdf->text($left + 4.0, $y - 4.5, 7.3, 'Этот файл не активирует договор и не меняет статус аккаунта.', 'regular', '8C4B12');
        $y -= 18.0;
    }

    $rows = array(
        array('Участник', $name !== '' ? $name : '—'),
        array('Почта аккаунта', isset($user['email']) ? (string) $user['email'] : '—'),
        array('Срок', '12 месяцев'),
        array('Номер документа', $docNo),
    );
    if ($signed) {
        $rows[] = array('Подписано', $date . ' · ' . (isset($user['email']) ? (string) $user['email'] : ''));
        $rows[] = array('Действует до', card_pdf_date($expiresAt));
        $rows[] = array('Код проверки', $verifyCode);
    }
    foreach ($rows as $row) {
        $pdf->text($left, $y, 8.5, $row[0], 'regular', '555555');
        $pdf->textBlock($left + 48.0, $y, 8.5, $row[1], $width - 48.0, 4.0, 'bold', '111111', 2);
        $pdf->line($left, $y - 1.7, $left + $width, $y - 1.7, 'DDDDDD', 0.15);
        $y -= 7.2;
    }
    $y -= 4.0;
    $clauses = isset($terms['terms']) && is_array($terms['terms']) ? $terms['terms'] : array();
    foreach ($clauses as $i => $clause) {
        $y = $pdf->textBlock($left, $y, 8.0, ($i + 1) . '. ' . (string) $clause, $width, 4.0, 'regular', '222222', 4) - 3.0;
    }
    $digest = function_exists('dv_agreement_digest') ? dv_agreement_digest($terms) : hash('sha256', json_encode($terms));
    $y -= 2.0;
    $pdf->textBlock($left, $y, 7.0,
        'Версия условий: ' . (isset($terms['version']) ? (string) $terms['version'] : '—') . ' · SHA-256 условий: ' . $digest,
        $width, 3.5, 'regular', '666666', 2);
    $y -= 14.0;

    if ($signed) {
        person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и генеральный директор',
            'Сирик Никита Сергеевич', 'sign-sirik.jpg', $width);
        person_pdf_sign_line($pdf, $left, $y, 'От проекта — основатель и директор',
            'Ильин Борис Павлович', 'sign-ilin.jpg', $width);
        $pdf->textBlock($left, $y, 8.0, 'Участник: ' . $name . ' · подтверждение одноразовым кодом на подтверждённой почте · ' . $date,
            $width, 4.0, 'bold', '111111', 2);
    } else {
        $pdf->text($left, $y, 8.0, 'От проекта — основатель и генеральный директор', 'regular', '555555'); $y -= 8.0;
        $pdf->line($left, $y, $left + 84.0, $y, '111111', 0.3);
        $pdf->text($left + 88.0, $y, 8.5, 'Сирик Никита Сергеевич', 'bold', '111111'); $y -= 17.0;
        $pdf->text($left, $y, 8.0, 'От проекта — основатель и директор', 'regular', '555555'); $y -= 8.0;
        $pdf->line($left, $y, $left + 84.0, $y, '111111', 0.3);
        $pdf->text($left + 88.0, $y, 8.5, 'Ильин Борис Павлович', 'bold', '111111'); $y -= 17.0;
        $pdf->text($left, $y, 8.0, 'Участник — собственноручная подпись и дата', 'regular', '555555'); $y -= 8.0;
        $pdf->line($left, $y, $left + 84.0, $y, '111111', 0.3);
        $pdf->text($left + 88.0, $y, 8.5, $name, 'bold', '111111');
    }
    if (!$signed) {
        $pdf->textBlock($left, 21.0, 7.2,
            'Форма не подписана. Адрес центрального аппарата не указан: он не был предоставлен. Электронный вариант использует внутреннее подтверждение кодом и не является УКЭП.',
            $width, 3.5, 'regular', '666666', 3);
    } else {
        $pdf->textBlock($left, 21.0, 7.0,
            'Проверка: smenakontenta.ru/verify · номер и код указаны выше. Внутреннее подтверждение кодом не является УКЭП; юридические последствия этого процесса отдельно не оценены.',
            $width, 3.5, 'regular', '666666', 3);
    }
    return $pdf->output();
}
