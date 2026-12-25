import { useEffect, useState } from 'react';
import {
  ApiClientError,
  copyText,
  useApiClient,
  useToaster,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import { Copy, Download, Image as ImageIcon, QrCode } from 'lucide-react';
import { useReadIdentity } from '#hooks/use-read-identity';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '#components/ui/dialog';
import { Textarea } from '#components/ui/textarea';
import type { SalesInvitation } from '../../../shared/sales-publication.js';
import { path, type Lot } from './use-market.js';
import { ui } from './hooks.js';
import { invitationCopy, salesPoster } from './sales-poster.js';

export function SalesInviteDialog({
  subjectId,
  lot,
  active,
  close,
}: {
  subjectId: string;
  lot: Lot;
  active: boolean;
  close: () => void;
}) {
  const { t, i18n } = useTranslation();
  const tr = (key: string) => t(ui('market.' + key));
  const { identity } = useReadIdentity();
  const api = useApiClient(),
    toast = useToaster();
  const [showCode, setShowCode] = useState(false);
  const [poster, setPoster] = useState<string | null>();
  const query = useQuery({
    queryKey: [path + '/invitation', identity, subjectId, lot.id],
    enabled: active,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) =>
      (
        await api.request<{ data: SalesInvitation }>({
          path: path + '/invitation',
          method: 'POST',
          json: { subjectId, id: lot.id },
          signal,
        })
      ).data,
  });
  const data = query.data;
  useEffect(() => {
    if (!data?.code) return;
    let cancelled = false;
    void salesPoster(data, (key) => t(ui('market.' + key)))
      .catch(() => null)
      .then((url) => {
        if (!cancelled) setPoster(url);
      });
    return () => {
      cancelled = true;
    };
  }, [data, t, i18n.language]);
  const ended =
    !active ||
    (query.error instanceof ApiClientError &&
      query.error.reason === 'MARKET_INVITATION_CLOSED');
  const copy = data ? invitationCopy(data, tr) : '';
  const displayCode = showCode || poster === null;
  const src = displayCode ? data?.code : poster;
  const retry = (
    <Button
      type='button'
      size='sm'
      variant='outline'
      onClick={() => void query.refetch()}
    >
      {tr('retry')}
    </Button>
  );
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent className='sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>
            {tr('invite')} · {lot.product}
          </DialogTitle>
          <DialogDescription>
            {tr('listing')} #{lot.goodsId} · {tr('inviteHint')}
          </DialogDescription>
        </DialogHeader>
        {ended ? (
          <p role='alert'>{tr('inviteClosed')}</p>
        ) : query.isFetching ? (
          <p role='status'>{tr('inviteLoading')}</p>
        ) : query.isError || !data ? (
          <div role='alert' className='space-y-3'>
            <p>{tr('inviteFailed')}</p>
            {retry}
          </div>
        ) : (
          <div className='grid min-w-0 items-start gap-5 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]'>
            <div className='min-w-0 space-y-3'>
              {data.code ? (
                <>
                  <div className='flex gap-1 rounded-lg bg-muted p-1'>
                    <Button
                      type='button'
                      size='sm'
                      className='flex-1'
                      variant={!displayCode ? 'outline' : 'ghost'}
                      aria-pressed={!displayCode}
                      disabled={poster === null}
                      onClick={() => setShowCode(false)}
                    >
                      <ImageIcon />
                      {tr('poster')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      className='flex-1'
                      variant={displayCode ? 'outline' : 'ghost'}
                      aria-pressed={displayCode}
                      onClick={() => setShowCode(true)}
                    >
                      <QrCode />
                      {tr('wxCode')}
                    </Button>
                  </div>
                  <div className='flex min-h-36 items-center justify-center overflow-hidden rounded-xl border bg-white'>
                    {src ? (
                      <img
                        src={src}
                        className={displayCode ? 'w-full p-4' : 'w-full'}
                        alt={tr(displayCode ? 'wxCode' : 'poster')}
                      />
                    ) : (
                      <span role='status' className='text-muted-foreground'>
                        {tr('inviteLoading')}
                      </span>
                    )}
                  </div>
                  {poster === null && <p role='alert'>{tr('posterFailed')}</p>}
                  {src && (
                    <Button
                      variant='outline'
                      className='w-full'
                      nativeButton={false}
                      render={
                        <a
                          href={src}
                          download={
                            'quote-' +
                            data.goodsId +
                            (displayCode ? '-wx' : '-poster') +
                            (src.startsWith('data:image/jpeg')
                              ? '.jpg'
                              : '.png')
                          }
                        />
                      }
                    >
                      <Download />
                      {tr(displayCode ? 'saveCode' : 'savePoster')}
                    </Button>
                  )}
                </>
              ) : (
                <div className='space-y-3 rounded-xl border p-4' role='alert'>
                  <QrCode className='size-7 text-muted-foreground' />
                  <p>{tr('codeMissing')}</p>
                  {retry}
                </div>
              )}
            </div>
            <div className='grid min-w-0 gap-3'>
              <label className='grid gap-2 font-medium'>
                {tr('inviteCopy')}
                <Textarea
                  readOnly
                  rows={7}
                  className='resize-y bg-muted/30 font-normal leading-relaxed'
                  value={copy}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <Button
                type='button'
                onClick={() => {
                  void copyText(copy)
                    .catch(() => false)
                    .then((ok) => {
                      toast.show({
                        type: ok ? 'success' : 'error',
                        title: tr(ok ? 'copyDone' : 'copyFailed'),
                      });
                    });
                }}
              >
                <Copy />
                {tr('copyInvite')}
              </Button>
              <div className='space-y-2 rounded-xl bg-muted/60 p-4 text-xs leading-relaxed text-muted-foreground'>
                <p className='font-medium text-foreground'>
                  {tr('serviceNotice')}
                </p>
                <p>{tr('subscribeHint')}</p>
                <p>{tr('posterHint')}</p>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
