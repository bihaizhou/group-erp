import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ShieldAlert } from 'lucide-react';
import { useTranslation } from '@nocobase/i18n/client';
import { Button } from '#components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '#components/ui/empty';

/** One permission-denied surface for every page — never leaves the user in a dead end. */
export function AccessDenied({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const effectiveDescription = description ?? t('common.accessDeniedHint');
  return (
    <Empty className='min-h-48 border'>
      <EmptyHeader>
        <EmptyMedia variant='icon'>
          <ShieldAlert className='text-destructive' />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{effectiveDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {children ?? (
          <Button
            variant='outline'
            size='sm'
            nativeButton={false}
            render={<Link to='/' />}
          >
            {t('navigation.backHome')}
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}
