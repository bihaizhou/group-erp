import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import { IssueSourceOption } from '../../client/pages/execution/issue-source-option.js';
import { IssueNumber } from '../../client/pages/requisitions/requests/issue-number.js';
import packageMetadata from '../../package.json' with { type: 'json' };

const line = (name: string, remainingQuantity: string) => ({
  id: name,
  materialSnapshot: { name, baseUnitName: 'kg', unitName: 'bag' },
  remainingQuantity,
});
const code = 'IR-20261220-62BBA812CB9C44C7BF5CC890100B40DC';

it('matches a full issue number at both ends and shows only outstanding lines in base units', async () => {
  const item = {
    code,
    lines: [line('Spent', '0.00'), line('Part', '2.50'), line('Seal', '3')],
  };
  const view = await renderWithApp(
    <>
      <IssueNumber code={code} compact />
      <IssueSourceOption item={item} />
      <IssueSourceOption
        item={{ code: 'IR-7', lines: [line('Closed', '0')] }}
      />
    </>,
    {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
    },
  );
  try {
    expect(screen.getAllByTitle(code)).toHaveLength(2);
    for (const label of screen.getAllByTitle(code)) {
      expect(label.textContent).toBe(code);
      expect(label.querySelector('strong')?.textContent).toBe(code.slice(-8));
    }
    expect(screen.getByText('Part')).toBeVisible();
    expect(screen.getByText('2.50 kg')).toBeVisible();
    expect(screen.getByText('3 kg')).toBeVisible();
    expect(screen.queryByText('Spent')).toBeNull();
    expect(screen.queryByText('Closed')).toBeNull();
    expect(screen.getByText(en.execution.noRemaining)).toBeVisible();
  } finally {
    view.unmount();
  }
});
