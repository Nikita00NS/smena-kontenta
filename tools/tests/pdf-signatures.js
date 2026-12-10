/* Проверка JPEG-маски подписей без настоящих изображений и PHP-сервера. */
const { PhpNode } = require('php-wasm/PhpNode');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
// Нейтральное белое изображение, а не подпись.
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/wAALCAAUAGQBAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/ALLAAAAAAAAAAAAB/9k=', 'base64');
(async () => {
  const php = new PhpNode(); php.refresh();
  for (const dir of ['/site', '/site/fonts']) { try { await php.mkdir(dir); } catch (_) {} }
  await php.writeFile('/site/pdf.php', fs.readFileSync(path.join(root, 'api/lib/pdf.php')));
  for (const f of fs.readdirSync(path.join(root, 'api/lib/fonts'))) {
    await php.writeFile('/site/fonts/' + f, fs.readFileSync(path.join(root, 'api/lib/fonts', f)));
  }
  await php.writeFile('/site/test.jpg', jpeg);
  await php.run(`<?php define('SMENA_API', true); require '/site/pdf.php';
    $p = new SmenaPdf(); $p->addPage(100, 100);
    $bytes = file_get_contents('/site/test.jpg');
    $p->image(5, 20, 20, $bytes, true);
    $p->image(5, 40, 20, $bytes);
    file_put_contents('/site/out.pdf', $p->output());`);
  const pdf = Buffer.from(await php.readFile('/site/out.pdf')).toString('latin1');
  const matches = pdf.match(/\/Mask \[245 255\]/g) || [];
  if (matches.length !== 1 || !pdf.startsWith('%PDF-')) throw new Error('Маска должна применяться только к выбранному изображению');
  console.log('pdf-signatures: маска белого фона задана только для подписи');
})().catch((err) => { console.error(err); process.exitCode = 1; });
