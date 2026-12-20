import { useState } from 'react';
import { answerApi } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ReferencePicker } from '../../client/pages/execution/controls.js';
import en from '../../client/locales/en-US.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

const source = { id: 'doc', code: 'WH-001' };
const path = 'warehouse/documents/sourceOptions';

function SourcePicker({ preset }: { preset: string }) {
  const [value, setValue] = useState(preset ? source.id : '');
  return (
    <ReferencePicker
      queryPath={path}
      label='Source'
      query={{
        subjectId: 'co',
        warehouseId: 'wh',
        kind: 'transferDiscrepancy',
      }}
      value={value}
      selected={preset === 'known' ? source : undefined}
      selectionLoading={preset === 'pending'}
      onChange={setValue}
    />
  );
}

async function mount(preset = '') {
  const requests: string[] = [];
  await renderSettingsClient(
    <QueryClientProvider client={new QueryClient()}>
      <SourcePicker preset={preset} />
    </QueryClientProvider>,
    {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      fetch: answerApi((request) => {
        requests.push(request.path);
        return { data: [source], meta: { page: 1, pageSize: 100, total: 1 } };
      }),
    },
  );
  return () => requests.filter((p) => p === path);
}

it.each(['', 'known', 'pending'])(
  'waits for an open selector before listing sources for a %s selection',
  async (preset) => {
    const requests = await mount(preset);
    const trigger = await screen.findByRole('button');
    expect(requests()).toHaveLength(0);
    await userEvent.click(trigger);
    const choice = await screen.findByRole('radio');
    expect(requests()).toHaveLength(1);
    if (!preset) {
      await userEvent.click(choice);
      await waitFor(() => expect(trigger).toHaveTextContent(source.code));
      expect(requests()).toHaveLength(1);
    }
  },
);

it('resolves an existing id without a caller-supplied label', async () => {
  const requests = await mount('unresolved');
  expect(await screen.findByText(source.code)).toBeVisible();
  expect(requests()).toHaveLength(1);
});
