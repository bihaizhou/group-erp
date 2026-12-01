import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Bell, BotMessageSquare } from 'lucide-react';
import { useTranslation } from '@nocobase/i18n/client';
import { Button } from '#components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '#components/ui/tooltip';

import { TOGGLE_AGENT_CHAT_EVENT } from '../../agents/floating-chat.js';
import { ThemeSettings } from '../../theme/index.js';
import { UserMenu } from './user-menu.js';

/** The header's right-hand actions, shared by every authenticated page. */
export function HeaderActions(): ReactElement {
  const { t } = useTranslation();
  const inboxLabel = t('navigation.inbox', { defaultValue: '消息收件箱' });
  const assistantLabel = t('chat.assistant', { defaultValue: '智能助手' });
  return (
    <TooltipProvider>
      <div className='flex shrink-0 items-center gap-2'>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='ghost'
                size='icon'
                aria-label={assistantLabel}
                data-testid='agent-chat-launcher'
                onClick={() =>
                  window.dispatchEvent(new CustomEvent(TOGGLE_AGENT_CHAT_EVENT))
                }
              />
            }
          >
            <BotMessageSquare className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{assistantLabel}</TooltipContent>
        </Tooltip>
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
