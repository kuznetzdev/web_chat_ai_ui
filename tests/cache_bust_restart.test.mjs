import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyAssetCacheBust,
  createStaticServer,
  resolveAssetCacheStamp,
} from '../server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

{
  const html = [
    '<link rel="stylesheet" href="src/styles.css?v=old">',
    '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">',
    '<script src="src/constants.js"></script>',
    '<script src="src/app.js"></script>',
  ].join('\n');
  const out = applyAssetCacheBust(html, '0.17.31-test');
  assert.match(out, /src\/styles\.css\?v=0\.17\.31-test/);
  assert.match(out, /src\/constants\.js\?v=0\.17\.31-test/);
  assert.match(out, /src\/app\.js\?v=0\.17\.31-test/);
  assert.match(out, /https:\/\/fonts\.googleapis\.com\/css2\?family=Inter/);
  assert.doesNotMatch(out, /src\/styles\.css\?v=old/);
}

{
  const styles = await readFile(resolve(root, 'src/styles.css'), 'utf8');
  assert.match(
    styles,
    /\.scroll-to-bottom-btn\[hidden\]|\.scroll-to-bottom-btn\.hidden/,
    'scroll-to-bottom must hide via CSS that beats display:grid',
  );
  assert.match(styles, /scroll-to-bottom-btn[^{]*\{[^}]*display:\s*none\s*!important/s);
}

{
  const views = await readFile(resolve(root, 'src/app_views.js'), 'utf8');
  assert.match(
    views,
    /updateScrollToBottomButton\(\)\{[\s\S]*classList\.toggle\(['"]hidden['"]/,
    'jump-to-bottom visibility must use .hidden class, not only the hidden attribute',
  );
}

{
  const startPs = await readFile(resolve(root, 'tools/start-web-chat.ps1'), 'utf8');
  assert.match(
    startPs,
    /Stop-WebChatCanonicalPortOwnerIfOwned|Test-WebChatRunningServerIsFresh/,
    'launcher must stop stale own port owners and require a fresh asset stamp before reuse',
  );
  assert.match(
    startPs,
    /Open-WebChatUrl[\s\S]*\?v=|Build-WebChatLaunchUrl/,
    'launcher must open a versioned URL to bypass stale browser document cache',
  );
  assert.match(
    startPs,
    /Test-WebChatMetadataIsCurrentRelease[\s\S]*Stop-WebChatOwnedProcess|contentFingerprint[\s\S]*Stop-WebChatOwnedProcess/,
    'launcher must restart own process when release metadata is stale',
  );
}

const tempRoot = await mkdtemp(join(tmpdir(), 'web-chat-cache-bust-'));
try {
  await writeFile(join(tempRoot, 'package.json'), JSON.stringify({ version: '9.9.9' }), 'utf8');
  await writeFile(
    join(tempRoot, 'local_chat_ui.html'),
    '<!doctype html><link rel="stylesheet" href="src/styles.css"><script src="src/app.js"></script>',
    'utf8',
  );
  await mkdir(join(tempRoot, 'src'), { recursive: true });
  await writeFile(join(tempRoot, 'src', 'styles.css'), 'body{color:red}', 'utf8');
  await writeFile(join(tempRoot, 'src', 'app.js'), 'window.ok=1', 'utf8');
  await writeFile(join(tempRoot, 'src', 'app_views.js'), 'void 0', 'utf8');
  await writeFile(join(tempRoot, 'src', 'constants.js'), "const APP_VERSION='9.9.9'", 'utf8');

  const stamp = await resolveAssetCacheStamp(tempRoot);
  assert.match(stamp, /^9\.9\.9-/);

  const server = createStaticServer(tempRoot);
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control')?.includes('no-store'), true);
    const body = await response.text();
    assert.match(body, new RegExp(`src/styles\\.css\\?v=${stamp.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}`));
    assert.match(body, new RegExp(`src/app\\.js\\?v=${stamp.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}`));
  } finally {
    server.close();
    await once(server, 'close');
  }
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}

console.log('cache_bust_restart.test.mjs: ok');
