import { useTranslation } from '@nocobase/i18n/client';
import { formatStockQuantity } from '#lib/stock-quantity';
import { IssueNumber } from '../requisitions/requests/issue-number.js';
import {
  sourceIsExhausted,
  sourcePrimaryParty,
  type DocumentKind,
  type Source,
  type SourceLine,
} from './model.js';

type SourceChoice = Pick<
  Source,
  | 'code'
  | 'available'
  | 'counterpartyName'
  | 'applicantName'
  | 'recipientName'
  | 'warehouseName'
  | 'destinationWarehouseName'
  | 'occurredOn'
> & {
  lines: readonly Pick<
    SourceLine,
    'id' | 'materialSnapshot' | 'remainingQuantity' | 'quantity'
  >[];
};

export function IssueSourceOption({
  item,
  kind,
}: {
  item: SourceChoice;
  kind?: DocumentKind;
}) {
  const { t, i18n } = useTranslation();
  const isReversal = kind === 'reversal';
  const party = sourcePrimaryParty(item);
  const open = isReversal
    ? item.lines
    : item.lines.filter((line) => !sourceIsExhausted([line]));
  return (
    <span className='grid min-w-0 gap-1 leading-snug [overflow-wrap:anywhere]'>
      <span className='flex flex-wrap items-center gap-x-1.5 gap-y-0.5'>
        <IssueNumber code={item.code ?? ''} />
        {party ? (
          <span className='text-xs font-medium text-foreground'>· {party}</span>
        ) : null}
        {item.occurredOn ? (
          <span className='text-xs text-muted-foreground tabular-nums'>
            · {item.occurredOn}
          </span>
        ) : null}
      </span>
      {kind?.startsWith('transfer') && item.available === false ? (
        <span className='text-xs text-muted-foreground'>
          {t('execution.transferApprovalMissing')}
        </span>
      ) : !open.length ? (
        <span className='text-xs text-muted-foreground'>
          {t('execution.noRemaining')}
        </span>
      ) : (
        <>
          <span className='text-xs text-muted-foreground'>
            {isReversal
              ? t('execution.sourceLines', { count: open.length })
              : t('execution.remainingQuantity')}
            {!isReversal && open.length > 2 && (
              <> · {t('execution.sourceLines', { count: open.length })}</>
            )}
          </span>
          {open
            .slice(0, 2)
            .map(
              ({
                id,
                materialSnapshot: material,
                remainingQuantity,
                quantity,
              }) => (
                <span key={id} className='flex flex-wrap justify-between gap-x-2'>
                  <span>
                    {material.name ||
                      material.standardName ||
                      material.code ||
                      '—'}
                  </span>
                  <span className='font-medium tabular-nums'>
                    {formatStockQuantity(
                      isReversal ? quantity : remainingQuantity,
                      i18n.language,
                    )}{' '}
                    {isReversal
                      ? (material.unitName ?? material.baseUnitName)
                      : material.baseUnitName}
                  </span>
                </span>
              ),
            )}
        </>
      )}
    </span>
  );
}
