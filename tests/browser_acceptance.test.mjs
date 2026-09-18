import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const suites = [
  "browser_chat_runtime.test.mjs",
  "browser_files_project.test.mjs",
  "browser_file_library_bulk.test.mjs",
  "browser_context_settings.test.mjs",
  "browser_layout_dialogs.test.mjs",
  "browser_local_user_entry.test.mjs",
];

for (const suite of suites) {
  const result = spawnSync(process.execPath, [join(__dirname, suite)], {
    cwd: join(__dirname, '..'),
    encoding: 'utf8',
    stdio: 'inherit',
  });

  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
