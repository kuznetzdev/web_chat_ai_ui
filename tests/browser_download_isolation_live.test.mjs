import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { assertSidebarDataMenuContract } from './browser_acceptance_checks.mjs';
import { findBrowserExecutable, runBrowserAcceptanceSuite } from './browser_harness.mjs';

const executablePath = findBrowserExecutable();
if (!executablePath) {
  if (process.env.REQUIRE_BROWSER === '1') {
    throw new Error('REQUIRE_BROWSER=1 but no Chromium-compatible browser executable was found');
  }
  console.log('browser download isolation live: SKIP (browser not found)');
  process.exit(0);
}

const filename = `browser-download-isolation-${Date.now()}.txt`;
let isolatedDownloadDir = '';

try {
  await runBrowserAcceptanceSuite('browser download isolation and data menu', async ({
    page,
    origin,
    downloadDir,
  }) => {
    isolatedDownloadDir = downloadDir;
    await page.evaluate(`(() => {
      const blob = new Blob(['isolated browser download'], { type: 'text/plain;charset=utf-8' });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = ${JSON.stringify(filename)};
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    })()`);

    const deadline = Date.now() + 10_000;
    let downloaded = false;
    while (Date.now() < deadline) {
      const entries = await readdir(downloadDir);
      if (entries.includes(filename)) {
        downloaded = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(downloaded, true, 'live browser download must arrive in the isolated directory');
    assert.equal(await readFile(join(downloadDir, filename), 'utf8'), 'isolated browser download');

    await assertSidebarDataMenuContract(page, origin);
    return ['isolated live download', 'assertSidebarDataMenuContract'];
  });
} finally {
  if (isolatedDownloadDir) {
    await assert.rejects(
      access(isolatedDownloadDir),
      (error) => error?.code === 'ENOENT',
      'isolated download directory must be removed after browser close',
    );
  }
}

console.log('browser download isolation live: PASS');
