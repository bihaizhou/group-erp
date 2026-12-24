import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { FuturesFields } from '../../client/pages/materials/futures.js';
import type { FuturesInfo } from '../../client/pages/materials/model.js';
import en from '../../client/locales/en-US.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

async function mount(
  initial: string,
  sku = false,
  parent?: string | null,
  busy = false,
) {
  const info: FuturesInfo = {
    value: initial,
    fromName: parent !== undefined,
    parent,
    effective: parent ?? null,
  };
  function Form() {
    const [value, setValue] = useState(initial);
    return (
      <>
        <FuturesFields
          info={info}
          sku={sku}
          value={value}
          busy={busy}
          change={setValue}
        />
        <output data-testid='saved-value'>{value}</output>
      </>
    );
  }
  await renderSettingsClient(<Form />, {
    namespace: packageMetadata.name,
    namespaces: { [packageMetadata.name]: en },
  });
  await screen.findByTestId('saved-value');
  return userEvent.setup();
}
const saved = () => screen.getByTestId('saved-value').textContent;
const toggle = () => screen.getByRole('switch', { name: 'Link to futures' });
const contract = () =>
  screen.queryByRole('combobox', { name: 'Futures contract' });
it('shows the contract only while enabled and restores the draft choice after toggling', async () => {
  const user = await mount('NONE');
  expect(toggle().getAttribute('aria-checked')).toBe('false');
  expect(contract()).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  await user.click(toggle());
  expect(saved()).toBe('SELECT');
  await user.click(contract()!);
  await user.click(await screen.findByRole('option', { name: /AL0/ }));
  expect(saved()).toBe('AL0');
  await user.click(toggle());
  expect(saved()).toBe('NONE');
  expect(contract()).toBeNull();
  await user.click(toggle());
  expect(saved()).toBe('AL0');
});
it('shows the inherited contract without a switch and can opt out and inherit again', async () => {
  const user = await mount('INHERIT', true, 'CU0');
  const inherit = screen.getByRole('checkbox', { name: 'Use name default' });
  expect(inherit.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByText(/CU0/)).toBeTruthy();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(contract()).toBeNull();
  await user.click(inherit);
  expect(saved()).toBe('CU0');
  expect(contract()).toBeTruthy();
  await user.click(toggle());
  expect(saved()).toBe('NONE');
  await user.click(inherit);
  expect(saved()).toBe('INHERIT');
  expect(screen.queryByRole('switch')).toBeNull();
  await user.click(inherit);
  expect(saved()).toBe('NONE');
});
it('does not show inheritance for a SKU tagged directly and respects read-only mode', async () => {
  const user = await mount('INHERIT', true, undefined, true);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(contract()).toBeNull();
  await user.click(toggle());
  expect(saved()).toBe('INHERIT');
});
it('keeps a historical conflict until an explicit decision', async () => {
  const user = await mount('CONFLICT', true, null);
  expect(saved()).toBe('CONFLICT');
  await user.click(
    screen.getByRole('button', { name: 'Confirm no benchmark' }),
  );
  expect(saved()).toBe('NONE');
  expect(contract()).toBeNull();
});
