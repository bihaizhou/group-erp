import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Bell } from 'lucide-react';
import { useTranslation } from '@nocobase/i18n/client';
import { Button } from '#components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '#components/ui/tooltip';

import { ThemeSettings } from '../../theme/index.js';
import { UserMenu } from './user-menu.js';

/** The header's right-hand actions, shared by every authenticated page. */
export function HeaderActions(): ReactElement {
  const { t } = useTranslation();
  const inboxLabel = t('navigation.inbox', { defaultValue: '消息收件箱' });
  return (
    <TooltipProvider>
      <div className='flex shrink-0 items-center gap-2'>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='ghost'
                size='icon'
                aria-label={inboxLabel}
                nativeButton={false}
                render={<Link to='/inbox' />}
              />
            }
          >
            <Bell className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{inboxLabel}</TooltipContent>
        </Tooltip>
        <ThemeSettings />
        <UserMenu />
      </div>
    </TooltipProvider>
  );
}
