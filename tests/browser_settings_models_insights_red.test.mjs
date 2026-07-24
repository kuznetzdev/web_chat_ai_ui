import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { findBrowserExecutable, runBrowserAcceptanceSuite } from './browser_harness.mjs';
import {
  assertConnectionProfileEditorModesContract,
  assertSimplifiedInsightsHierarchyContract,
  assertUnifiedModelCatalogPresentationContract,
  assertUnifiedSettingsInsightsPanelContract,
} from './browser_acceptance_checks.mjs';

const scenarios = [
  ['panels', assertUnifiedSettingsInsightsPanelContract],
  ['profiles', assertConnectionProfileEditorModesContract],
  ['models', assertUnifiedModelCatalogPresentationContract],
  ['insights', assertSimplifiedInsightsHierarchyContract],
];

function selectedScenarios(argv = process.argv.slice(2)) {
  const onlyIndex = argv.indexOf('--only');
  if (onlyIndex === -1) return scenarios;
  const requested = String(argv[onlyIndex + 1] || '').trim();
  assert.ok(requested, '--only requires a scenario name');
  const selected = scenarios.filter(([name]) => name === requested);
  assert.equal(selected.length, 1, `Unknown focused scenario: ${requested}`);
  return selected;
}

export async function runSuite(argv = process.argv.slice(2)) {
  assert.ok(
    findBrowserExecutable(),
    'Focused Settings / Models / Insights runner requires a Chromium-compatible browser and must not silently skip RED coverage',
  );
  const failures = [];
  const selected = selectedScenarios(argv);
  for (const [name, check] of selected) {
    try {
      await runBrowserAcceptanceSuite(`focused Settings / Models / Insights: ${name}`, async ({ page, origin }) => {
        await check(page, origin);
        return [check.name];
      });
    } catch (error) {
      failures.push(`${name}: ${error?.stack || error}`);
    }
  }

  if (failures.length) {
    throw new Error(`Focused Settings / Models / Insights failures (${failures.length}/${selected.length}):\n\n${failures.join('\n\n')}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
