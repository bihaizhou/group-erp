import { useContext, type ReactElement } from 'react';
import { Link } from 'react-router';
import { Bell, BotMessageSquare, Search } from 'lucide-react';
import {
  apiClientToken,
  useClientApplication,
  type ApiClient,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { Button } from '#components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '#components/ui/tooltip';

import { TOGGLE_AGENT_CHAT_EVENT } from '../../agents/floating-chat.js';
import { OPEN_COMMAND_PALETTE_EVENT } from '#components/command-palette';
import { ThemeSettings } from '../../theme/index.js';
import { UserMenu } from './user-menu.js';

function InboxBellButton({
  badgeCount,
  pendingCount,
  inboxLabel,
}: {
  readonly badgeCount: number;
  readonly pendingCount: number;
  readonly inboxLabel: string;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            className='relative'
            aria-label={inboxLabel}
            nativeButton={false}
            render={
              <Link to={pendingCount > 0 ? '/inbox?tab=approvals' : '/inbox'} />
            }
          />
        }
      >
        <Bell className='size-4' />
        {badgeCount > 0 ? (
          <span className='absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground'>
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipContent>{inboxLabel}</TooltipContent>
    </Tooltip>
  );
}

function LiveInboxBellButton({
  api,
  inboxLabel,
}: {
  readonly api: ApiClient | null;
  readonly inboxLabel: string;
}): ReactElement {
  const unreadQuery = useQuery({
    queryKey: ['header-unread-notifications'],
    enabled: Boolean(api),
    retry: false,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api!
        .request<{ data?: { count?: number } }>({
          path: 'notificationInApp/messages/unreadCount',
          signal,
        })
        .catch(() => null),
  });

  // Shares queryKey with HomePage & InboxPage so login deduplicates requests
  // and inbox approvals immediately refresh the header badge.
  const pendingQuery = useQuery({
    queryKey: ['unified-approvals-pending'],
    enabled: Boolean(api),
    retry: false,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api!
        .request<{ data?: { total?: number } }>({
          path: 'approvals/pending',
          signal,
        })
        .catch(() => null),
  });

  const unreadRaw = Number(unreadQuery.data?.data?.count ?? 0);
  const pendingRaw = Number(pendingQuery.data?.data?.total ?? 0);
  const unreadCount = Number.isFinite(unreadRaw) ? unreadRaw : 0;
  const pendingCount = Number.isFinite(pendingRaw) ? pendingRaw : 0;

  return (
    <InboxBellButton
      badgeCount={unreadCount + pendingCount}
      pendingCount={pendingCount}
      inboxLabel={inboxLabel}
    />
  );
}

/** The header's right-hand actions, shared by every authenticated page. */
export function HeaderActions(): ReactElement {
  const { t } = useTranslation();
  const app = useClientApplication();
  const queryClient = useContext(QueryClientContext);
  const api = app?.services?.has?.(apiClientToken)
    ? app.services.resolve(apiClientToken)
    : null;

  const inboxLabel = t('navigation.inbox', { defaultValue: '消息收件箱' });
  const assistantLabel = t('chat.assistant', { defaultValue: '智能助手' });
  const searchLabel = t('enterprise.search.trigger', {
    defaultValue: '搜索单据 / 菜单',
  });
  return (
    <TooltipProvider>
      <div className='flex shrink-0 items-center gap-1.5 sm:gap-2'>
        <Button
          variant='outline'
          size='sm'
          aria-label={searchLabel}
          onClick={() =>
            window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))
          }
          className='hidden h-8 gap-2 px-2.5 text-xs text-muted-foreground lg:inline-flex'
        >
          <Search className='size-3.5' />
          <span>{searchLabel}</span>
          <kbd className='rounded border bg-muted px-1 py-0.5 text-[10px] font-medium'>
            ⌘K
          </kbd>
        </Button>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='ghost'
                size='icon'
                className='lg:hidden'
                aria-label={searchLabel}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent(OPEN_COMMAND_PALETTE_EVENT),
                  )
                }
              />
            }
          >
            <Search className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{searchLabel}</TooltipContent>
        </Tooltip>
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
        {queryClient ? (
          <LiveInboxBellButton api={api} inboxLabel={inboxLabel} />
        ) : (
          <InboxBellButton
            badgeCount={0}
            pendingCount={0}
            inboxLabel={inboxLabel}
          />
        )}
        <ThemeSettings />
        <UserMenu />
      </div>
    </TooltipProvider>
  );
}
