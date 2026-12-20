import { useTranslation } from '@nocobase/i18n/client';
import { formatStockQuantity } from '#lib/stock-quantity';
import { IssueNumber } from '../requisitions/requests/issue-number.js';
import { sourceIsExhausted, type SourceLine } from './model.js';

type IssueChoice = {
  code?: string;
  lines: readonly Pick<
    SourceLine,
    'id' | 'materialSnapshot' | 'remainingQuantity'
  >[];
};

export function IssueSourceOption({ item }: { item: IssueChoice }) {
  const { t, i18n } = useTranslation();
  const open = item.lines.filter((line) => !sourceIsExhausted([line]));
  return (
    <span className='grid min-w-0 gap-1 leading-snug [overflow-wrap:anywhere]'>
      <IssueNumber code={item.code ?? ''} />
      {!open.length ? (
        <span className='text-xs text-muted-foreground'>
          {t('execution.noRemaining')}
        </span>
      ) : (
        <>
          <span className='text-xs text-muted-foreground'>
            {t('execution.remainingQuantity')}
            {open.length > 2 && (
              <> · {t('execution.sourceLines', { count: open.length })}</>
            )}
          </span>
          {open
            .slice(0, 2)
            .map(({ id, materialSnapshot: material, remainingQuantity }) => (
              <span key={id} className='flex flex-wrap justify-between gap-x-2'>
                <span>
                  {material.name ||
                    material.standardName ||
                    material.code ||
                    '—'}
                </span>
                <span className='font-medium tabular-nums'>
                  {formatStockQuantity(remainingQuantity, i18n.language)}{' '}
                  {material.baseUnitName}
                </span>
              </span>
            ))}
        </>
      )}
    </span>
  );
}
