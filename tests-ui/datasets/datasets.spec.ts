import { test, expect, type Page } from '@playwright/test';

async function expectDatasetLoaded(page: Page, datasetName: string) {
  // The dataset page's sr-only h1 carries the dataset name (it was the id until
  // mastra 1.40.2-alpha.3); the visible title is the breadcrumb switcher.
  await expect(page.getByRole('main').getByRole('heading', { name: datasetName, level: 1, exact: true })).toBeAttached({ timeout: 10_000 });
  // The current breadcrumb crumb is a "Switch dataset" combobox labelled with the
  // dataset name (Studio unified crumbs: current = label + switcher, not a link).
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('combobox', { name: 'Switch dataset', exact: true }))
    .toHaveText(datasetName, { timeout: 10_000 });
}

test.describe('Datasets', () => {
  const createdDatasetIds = new Set<string>();
  let pageErrors: string[] = [];

  test.beforeEach(async ({ page }) => {
    pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
  });

  test.afterEach(async ({ request }) => {
    for (const datasetId of createdDatasetIds) {
      await request.delete(`/api/datasets/${datasetId}`);
    }
    createdDatasetIds.clear();
    expect(pageErrors, 'unexpected browser errors').toEqual([]);
  });

  test('datasets list page shows create button and heading', async ({ page }) => {
    await page.goto('/datasets');

    await expect(page.getByRole('heading', { name: 'Datasets', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New dataset', exact: true })).toBeVisible();
  });

  test('create dataset and verify it appears in list', async ({ page }) => {
    await page.goto('/datasets');

    // Dataset creation opens the "Create new dataset" dialog over the list.
    await page.getByRole('button', { name: 'New dataset', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'Create new dataset' });
    await expect(createDialog).toBeVisible();

    // New datasets come pre-named "Dataset <short id>" (mastra-ai/mastra#26529), so submit is enabled immediately.
    const submitBtn = createDialog.getByRole('button', { name: 'Create Dataset' });
    const nameField = createDialog.getByRole('textbox', { name: /^Name/ });
    await expect(nameField).toHaveValue(/^Dataset [0-9a-z]{4}$/);
    await expect(submitBtn).toBeEnabled();

    // The create dialog only asks for a name now; description is set later via Edit Dataset.
    await expect(createDialog.getByRole('textbox', { name: 'Description' })).toHaveCount(0);
    await nameField.fill('E2E Test Dataset');

    await expect(submitBtn).toBeEnabled();
    const createdResponse = page.waitForResponse(response =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/datasets',
    );
    await submitBtn.click();
    const response = await createdResponse;
    expect(response.ok()).toBeTruthy();
    const dataset: { id: string } = await response.json();
    createdDatasetIds.add(dataset.id);
    await expect(page).toHaveURL(`/datasets/${dataset.id}`, { timeout: 10_000 });

    // Reload the page to ensure the new dataset is visible in the list
    await page.goto('/datasets');

    // Dataset should appear in the list
    await expect(page.getByRole('link', { name: /E2E Test Dataset/ }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('add item to dataset and view its detail', async ({ page, request }) => {
    // Create dataset via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'Items Test Dataset', description: 'For item tests' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    // Navigate to dataset detail
    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'Items Test Dataset');

    // Should show empty items tab initially — the single-item action should be present.
    await expect(page.getByRole('button', { name: 'New item', exact: true })).toBeVisible();

    // "New item" opens a three-step wizard: Input and ground truth → Tool mocks → Context and trajectory.
    await page.getByRole('button', { name: 'New item', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Input and ground truth' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Step 1 of 3' })).toBeVisible();

    await dialog.getByRole('textbox', { name: 'Input' }).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('{"prompt": "Hello world"}');
    await dialog.getByRole('textbox', { name: 'Ground truth' }).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('{"response": "Hi there"}');
    await dialog.getByRole('button', { name: 'Next' }).click();

    const toolMocks = page.getByRole('dialog', { name: 'Tool mocks' });
    await expect(toolMocks.getByRole('list', { name: 'Step 2 of 3' })).toBeVisible();
    await toolMocks.getByRole('button', { name: 'Next' }).click();

    const context = page.getByRole('dialog', { name: 'Context and trajectory' });
    await expect(context.getByRole('list', { name: 'Step 3 of 3' })).toBeVisible();
    await expect(context.getByRole('switch', { name: 'Request context' })).not.toBeChecked();
    await expect(context.getByRole('switch', { name: 'Expected trajectory' })).not.toBeChecked();
    await context.getByRole('button', { name: 'Add item' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });

    // Item should appear in the list
    await expect(page.getByText('"Hello world"')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('"Hi there"')).toBeVisible();

    // Click the item button to open detail panel
    await page.getByRole('button', { name: /Hello world/ }).click();

    // Detail panel should show the item heading plus Input / Ground Truth labels.
    // "Input" / "Ground Truth" also appear as table column headers, so scope the
    // label assertions to the detail panel (the last occurrence, rendered after
    // the items table) to avoid ambiguous matches.
    const itemPanel = page.getByRole('region', { name: /^Dataset item / });
    await expect(itemPanel).toBeVisible({ timeout: 5_000 });
    await expect(itemPanel.getByRole('heading', { name: 'Dataset item', level: 3 })).toBeVisible();
    await expect(page.getByText('Input', { exact: true }).last()).toBeVisible();
    await expect(page.getByText('Ground Truth', { exact: true }).last()).toBeVisible();

  });

  test('edit dataset name and description', async ({ page, request }) => {
    // Create dataset via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'Before Edit', description: 'Old description' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'Before Edit');

    // Open actions menu → Edit Dataset
    await page.getByRole('button', { name: 'Dataset actions menu' }).first().click();
    await page.getByRole('menuitem', { name: 'Edit Dataset' }).click();

    // Dataset editing now uses a dedicated page instead of a dialog.
    await expect(page).toHaveURL(new RegExp(`/datasets/${datasetId}/edit$`));
    await expect(page.getByRole('heading', { name: 'Edit dataset' }).first()).toBeVisible();

    const nameInput = page.getByRole('textbox', { name: 'Name (required)' });
    await expect(nameInput).toHaveValue('Before Edit');

    await nameInput.fill('After Edit');
    await page.getByRole('textbox', { name: 'Description' }).fill('New description');

    const patchPromise = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().includes(`/api/datasets/${datasetId}`),
      { timeout: 10_000 },
    );
    await page.getByRole('button', { name: 'Save Changes' }).click();
    expect((await patchPromise).ok()).toBeTruthy();

    // Saving does not consistently navigate away from the dedicated edit page.
    // Reload the detail route to verify the persisted values independently.
    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'After Edit');

  });

  test('edit item input and verify update', async ({ page, request }) => {
    // Create dataset + item via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'Edit Item Dataset', description: 'For item editing' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    const itemRes = await request.post(`/api/datasets/${datasetId}/items`, {
      data: { input: { original: 'value' }, groundTruth: { expected: 'result' }, expectedTrajectory: {} },
    });
    expect(itemRes.ok()).toBeTruthy();

    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'Edit Item Dataset');

    // Click item button to open detail panel
    await page.getByRole('button', { name: /original/ }).click();

    // Detail panel should show read-only content
    const itemPanel = page.getByRole('region', { name: /^Dataset item / });
    await expect(itemPanel).toBeVisible({ timeout: 5_000 });
    await expect(itemPanel.getByRole('heading', { name: 'Dataset item', level: 3 })).toBeVisible();

    // Open item actions menu → Edit
    await page.getByRole('button', { name: 'Actions menu' }).last().click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();

    // Should switch to edit mode
    await expect(page.getByRole('heading', { name: 'Edit Item', level: 3 })).toBeVisible();

    // Modify the input JSON — use the text content to find the right editor
    const inputEditor = page.getByText('"original": "value"');
    await inputEditor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('{"modified": "updated-value"}');

    // Save changes
    await page.getByRole('button', { name: 'Save Changes' }).click();

    // Should return to read-only mode with updated content
    await expect(page.getByRole('heading', { name: 'Edit Item', level: 3 })).not.toBeVisible({ timeout: 10_000 });
    // The updated value appears in both the item list and the detail panel code editor
    await expect(page.getByText('updated-value').first()).toBeVisible({ timeout: 5_000 });

  });

  test('delete item from detail panel', async ({ page, request }) => {
    // Create dataset + item via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'Delete Item Dataset', description: 'For item deletion' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    const itemRes = await request.post(`/api/datasets/${datasetId}/items`, {
      data: { input: { to_delete: 'this-item' }, groundTruth: { answer: '42' } },
    });
    expect(itemRes.ok()).toBeTruthy();

    await page.goto(`/datasets/${datasetId}`);
    await expect(page.getByText('to_delete')).toBeVisible({ timeout: 10_000 });

    // Click item button to open detail panel
    await page.getByRole('button', { name: /to_delete/ }).click();
    const itemPanel = page.getByRole('region', { name: /^Dataset item / });
    await expect(itemPanel).toBeVisible({ timeout: 5_000 });
    await expect(itemPanel.getByRole('heading', { name: 'Dataset item', level: 3 })).toBeVisible();

    // Open item actions menu → Delete Item
    await page.getByRole('button', { name: 'Actions menu' }).last().click();
    await page.getByRole('menuitem', { name: 'Delete Item' }).click();

    // Confirm in alert dialog
    const alertDialog = page.getByRole('alertdialog');
    await expect(alertDialog).toBeVisible();
    await expect(alertDialog.getByText('delete this item')).toBeVisible();
    await alertDialog.getByRole('button', { name: 'Yes, Delete' }).click();

    // Alert dialog and detail panel should close, item should be gone from list
    await expect(alertDialog).not.toBeVisible({ timeout: 10_000 });
    // Count, not visibility: the list row and the closing panel can both still
    // match for a moment, which is a strict-mode error for not.toBeVisible().
    await expect(page.getByText('to_delete')).toHaveCount(0, { timeout: 10_000 });

    // The items-only detail page should show its empty state after deletion.
    await expect(page.getByRole('heading', { name: 'No items yet', level: 3 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New item', exact: true })).toBeVisible();

  });

  test('view experiments link opens the filtered global experiments page', async ({ page, request }) => {
    // Create dataset via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'Experiments Link Dataset', description: 'For experiments navigation test' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    // An empty dataset only offers "Schema" in the header; experiment actions appear once it has items.
    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'Experiments Link Dataset');
    const header = page.getByRole('banner');
    await expect(header.getByRole('button', { name: 'Schema' })).toBeVisible();
    await expect(header.getByRole('link', { name: 'Experiments', exact: true })).toHaveCount(0);

    const itemRes = await request.post(`/api/datasets/${datasetId}/items`, { data: { input: { q: 'link' } } });
    expect(itemRes.ok()).toBeTruthy();
    await page.reload();
    await expect(header.getByRole('button', { name: 'New experiment' })).toBeVisible({ timeout: 10_000 });
    await header.getByRole('link', { name: 'Experiments', exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/experiments\\?dataset=${datasetId}$`));
    await expect(page.getByRole('heading', { name: 'Experiments', level: 1 })).toBeVisible();

  });

  test('delete dataset removes it from list', async ({ page, request }) => {
    // Create dataset via API with a unique name
    const uniqueName = `Delete-${Date.now()}`;
    const createRes = await request.post('/api/datasets', {
      data: { name: uniqueName, description: 'Will be deleted' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    // Navigate to dataset detail
    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, uniqueName);

    // Open actions menu and click Delete
    await page.getByRole('button', { name: 'Dataset actions menu' }).first().click();
    await page.getByRole('menuitem', { name: 'Delete Dataset' }).click();

    // Confirm deletion in alert dialog
    const alertDialog = page.getByRole('alertdialog');
    await expect(alertDialog).toBeVisible();
    await expect(alertDialog.getByText(uniqueName)).toBeVisible();
    await alertDialog.getByRole('button', { name: 'Delete' }).click();

    // Should navigate back to datasets list
    await expect(page).toHaveURL(/\/datasets/, { timeout: 10_000 });

    // The specific dataset link should be removed from the DOM entirely
    const datasetLink = page.locator(`a[href="/datasets/${datasetId}"]`);
    await expect(datasetLink).toHaveCount(0, { timeout: 10_000 });
    createdDatasetIds.delete(datasetId);
  });

  test('JSON import: upload file and import items', async ({ page, request }) => {
    // Create dataset via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'JSON Import Dataset', description: 'For JSON import test' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'JSON Import Dataset');

    // On an empty dataset, Import JSON is a direct button in the empty state
    await page.getByRole('button', { name: 'Import JSON' }).click();

    const dialog = page.getByRole('dialog', { name: 'Import into dataset' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab', { name: 'Upload file' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('tab', { name: 'Paste JSON' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();

    // Upload a JSON file via the hidden file input
    const jsonContent = JSON.stringify([
      { input: 'What is 1+1?', groundTruth: '2' },
      { input: 'What is 2+2?', groundTruth: '4' },
      { input: 'What is 3+3?', groundTruth: '6' },
    ]);
    const fileInput = dialog.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'test-data.json',
      mimeType: 'application/json',
      buffer: Buffer.from(jsonContent),
    });

    await expect(dialog.getByRole('status')).toHaveText('3 items ready');
    await expect(dialog.getByText('What is 1+1?', { exact: true })).toBeVisible();
    await expect(dialog.getByText('What is 2+2?', { exact: true })).toBeVisible();
    await expect(dialog.getByText('What is 3+3?', { exact: true })).toBeVisible();

    const importButton = dialog.getByRole('button', { name: 'Import 3 items', exact: true });
    await expect(importButton).toBeEnabled();
    await importButton.click();
    await expect(dialog).not.toBeVisible({ timeout: 10_000 });

    // Verify items appear in the dataset list (the items tab should show our data)
    await expect(page.getByText('What is 1+1?')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('What is 2+2?')).toBeVisible();
    await expect(page.getByText('What is 3+3?')).toBeVisible();

  });

  test('CSV import: upload file and reach mapping step', async ({ page, request }) => {
    // Create dataset via API
    const createRes = await request.post('/api/datasets', {
      data: { name: 'CSV Import Dataset', description: 'For CSV import test' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, 'CSV Import Dataset');

    // On an empty dataset, Import CSV is a direct button in the empty state
    await page.getByRole('button', { name: 'Import CSV' }).click();

    // The dialog title changes per step, so use a stable locator
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Import CSV' })).toBeVisible();
    await expect(dialog.getByText('CSV files only')).toBeVisible();

    // Upload a CSV file via the hidden file input
    const csvContent = 'question,answer\nWhat is 1+1?,2\nWhat is 2+2?,4';
    const fileInput = dialog.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'test-data.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csvContent),
    });

    // Should advance to preview step showing the data
    await expect(dialog.getByRole('heading', { name: 'Preview Data' })).toBeVisible({ timeout: 5_000 });
    await expect(dialog.getByText('question')).toBeVisible();
    await expect(dialog.getByText('answer')).toBeVisible();
    await expect(dialog.getByText('What is 1+1?')).toBeVisible();

    // Click Next to go to column mapping
    await dialog.getByRole('button', { name: 'Next' }).click();

    // Should show the Map Columns step with drag zones
    await expect(dialog.getByRole('heading', { name: 'Map Columns' })).toBeVisible({ timeout: 5_000 });
    await expect(dialog.getByText('Data passed to target')).toBeVisible();
    await expect(dialog.getByText('Ground truth for comparison')).toBeVisible();
    await expect(dialog.getByText('Not imported')).toBeVisible();

    // Both columns should start in the Ignore zone
    await expect(dialog.getByText('Drag at least one column here')).toBeVisible();

  });

  test('trigger experiment with scorer and view results', async ({ page, request }) => {
    // Create dataset via API
    const datasetName = `Experiment Dataset ${Date.now()}`;
    const createRes = await request.post('/api/datasets', {
      data: { name: datasetName, description: 'For experiment test' },
    });
    expect(createRes.ok()).toBeTruthy();
    const dataset = await createRes.json();
    const datasetId = dataset.id;
    createdDatasetIds.add(datasetId);

    // Add items with input/output structure for completeness scorer
    const itemPayloads = [
      { input: { input: 'What is AI?', output: 'Artificial intelligence is the simulation of human intelligence.' } },
      { input: { input: 'What is ML?', output: 'Machine learning is a subset of AI.' } },
    ];
    const itemIds: string[] = [];
    for (const item of itemPayloads) {
      const addRes = await request.post(`/api/datasets/${datasetId}/items`, { data: item });
      expect(addRes.ok()).toBeTruthy();
      const addedItem = await addRes.json();
      itemIds.push(addedItem.id);
    }

    // Navigate to dataset page
    await page.goto(`/datasets/${datasetId}`);
    await expectDatasetLoaded(page, datasetName);

    // "New experiment" in the page header opens the dialog with this dataset pre-selected.
    await page.getByRole('banner').getByRole('button', { name: 'New experiment' }).click();
    const dialog = page.getByRole('dialog', { name: 'New experiment' });
    await expect(dialog.getByRole('heading', { name: 'New experiment', level: 2 })).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Dataset (required)' })).toHaveValue(datasetName);
    await expect(dialog).toContainText(/2 items\s*latest/);

    // Run stays disabled until a target (agent, workflow or scorer) is picked.
    const runButton = dialog.getByRole('button', { name: 'Run experiment', exact: true });
    await expect(runButton).toBeDisabled();
    await dialog.getByRole('combobox', { name: 'Target (required)' }).click();
    await page.getByRole('option', { name: 'Completeness Scorer', exact: true }).first().click();
    await expect(dialog.getByRole('combobox', { name: 'Target (required)' })).toHaveValue('Completeness Scorer');
    await expect(runButton).toBeEnabled();

    // The name field sits at the top of the dialog; its placeholder follows the picked target
    // with a "<target>-<short id>" default (mastra-ai/mastra#26529).
    const nameField = dialog.getByRole('textbox', { name: 'Experiment name' });
    await expect(nameField).toBeVisible();
    await expect(nameField).toHaveAttribute('placeholder', /^completeness-scorer-[0-9a-z]{4}$/);
    const experimentName = `Completeness experiment ${Date.now()}`;
    await nameField.fill(experimentName);
    await expect(runButton).toBeEnabled();
    await runButton.click();

    // Experiment details now live at the top-level /experiments route.
    await page.waitForURL(/\/experiments\/[^/]+$/, { timeout: 15_000 });

    // The result page (mastra-ai/mastra#26868) titles itself with the experiment id, names the run and its
    // item count in the breadcrumb, and summarises the run above one selectable row per dataset item.
    const experimentId = new URL(page.url()).pathname.split('/').pop()!;
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: experimentId, level: 1, exact: true })).toBeAttached({ timeout: 30_000 });
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(`${experimentName}2 items`);
    await expect(main).toContainText('Run duration');
    for (const [i, itemId] of itemIds.entries()) {
      await expect(main.getByRole('checkbox', { name: `Select result ${itemId}` })).toBeVisible({ timeout: 10_000 });
      await expect(main.getByRole('button', { name: new RegExp(`^${itemId.slice(0, 8)} `) })).toContainText(
        itemPayloads[i].input.input,
      );
    }

    // The page no longer names the dataset or target, so check what was persisted for this run.
    const listRes = await request.get(`/api/datasets/${datasetId}/experiments`);
    expect(listRes.ok()).toBeTruthy();
    const { experiments } = await listRes.json();
    expect(experiments).toHaveLength(1);
    expect(experiments[0]).toMatchObject({ id: experimentId, name: experimentName, datasetId, targetType: 'scorer' });

  });
});
