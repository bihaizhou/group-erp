import { useState, type FormEvent } from 'react';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Send } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Textarea } from '#components/ui/textarea';

interface CommentRow {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

/**
 * Cross-module collaboration comment thread attached to any ERP document
 * (PO, SO, PR, Requisition, Warehouse Doc, HSE Hazard, Finance Payable).
 */
export function DocumentComments({
  entityType,
  entityId,
  subjectId,
}: {
  entityType: string;
  entityId: string;
  subjectId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
  const queryClient = useQueryClient();
  const [content, setContent] = useState('');

  const queryKey = ['erp-doc-comments', entityType, entityId];
  const comments = useQuery({
    retry: false,
    enabled: Boolean(entityType && entityId),
    queryKey,
    queryFn: ({ signal }) =>
      api.request<{ data: { items: CommentRow[] } }>({
        path: 'comments',
        query: { entityType, entityId },
        signal,
      }),
  });

  const submit = useMutation({
    mutationFn: () =>
      api.request<{ data: CommentRow }>({
        path: 'comments',
        method: 'POST',
        json: {
          subjectId: subjectId || null,
          entityType,
          entityId,
          content: content.trim(),
        },
      }),
    onSuccess: () => {
      setContent('');
      toast.show({ type: 'success', title: t('enterprise.comments.posted') });
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!content.trim() || submit.isPending) return;
    submit.mutate();
  };

  const items = comments.data?.data.items ?? [];

  return (
    <Card>
      <CardHeader className='pb-3'>
        <CardTitle className='flex items-center gap-2 text-base'>
          <MessageSquare className='size-4 text-primary' />
          {t('enterprise.comments.title')}
          {items.length > 0 ? (
            <span className='text-xs font-normal text-muted-foreground'>
              ({items.length})
            </span>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        {items.length === 0 ? (
          <p className='text-sm text-muted-foreground'>
            {t('enterprise.comments.empty')}
          </p>
        ) : (
          <div className='space-y-3'>
            {items.map((item) => (
              <div
                key={item.id}
                className='rounded-lg border bg-muted/20 px-3 py-2.5 text-sm'
              >
                <div className='mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground'>
                  <span className='font-medium text-foreground'>
                    {item.authorName}
                  </span>
                  <span>
                    {item.createdAt
                      ? new Date(item.createdAt).toLocaleString(i18n.language)
                      : ''}
                  </span>
                </div>
                <p className='whitespace-pre-wrap text-foreground'>
                  {item.content}
                </p>
              </div>
            ))}
          </div>
        )}
        <form onSubmit={handleSubmit} className='space-y-2'>
          <Textarea
            rows={2}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={t('enterprise.comments.placeholder')}
          />
          <div className='flex justify-end'>
            <Button
              type='submit'
              size='sm'
              disabled={!content.trim() || submit.isPending}
            >
              <Send className='size-3.5' />
              {t('enterprise.comments.send')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
