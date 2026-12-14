import { useAuthenticationErrorResolver } from '@nocobase/app-plugin-authentication/client/actions';
import { useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { LogOut, UserCog, UserRound } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { OPEN_ACCOUNT_CENTER_EVENT } from '#components/account-center-dialog';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';

import { LanguageSwitcher } from './language-switcher.js';

export function UserMenu(): ReactElement {
  const {
    client,
    session,
    isPending: isLoading,
    refresh,
  } = useAuthentication();
  const identity = session?.user
    ? {
        id: session.user.id,
        fullName: session.user.name,
        email: session.user.email,
        avatar: session.user.image ?? undefined,
      }
    : null;
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const { t } = useTranslation();
  const toaster = useToaster();
  const resolveError = useAuthenticationErrorResolver();

  const name =
    identity?.fullName ||
    identity?.email ||
    t('account.fallback', { defaultValue: 'Account' });
  const initials = getInitials(name);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        openOnHover
        delay={0}
        aria-label={t('account.openMenu', {
          defaultValue: 'Open account menu',
        })}
        className='flex size-10 cursor-pointer items-center justify-center rounded-full border border-border bg-background/60 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50'
      >
        {identity?.avatar ? (
          <img
            src={identity.avatar}
            alt=''
            className='size-full rounded-full object-cover'
          />
        ) : (
          <span className='grid size-full place-items-center rounded-full bg-muted text-xs font-medium text-muted-foreground'>
            {isLoading ? <UserRound className='size-4' /> : initials}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-64'>
        <div className='px-2 py-1.5'>
          <p className='truncate text-sm font-medium'>{name}</p>
          {identity?.email ? (
            <p className='truncate text-xs text-muted-foreground'>
              {identity.email}
            </p>
          ) : null}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_CENTER_EVENT))
          }
          className='gap-2'
        >
          <UserCog className='size-4' />
          {t('enterprise.accountCenter.menuItem')}
        </DropdownMenuItem>
        <LanguageSwitcher />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={isLoggingOut}
          onClick={() => {
            void (async () => {
              setIsLoggingOut(true);
              try {
                // Better Auth returns API failures as data rather than throwing.
                const result = await client.signOut();
                if (result.error) {
                  toaster.show({
                    type: 'error',
                    title:
                      resolveError(result.error)?.message ??
                      t('account.signOutFailed', {
                        defaultValue: 'Unable to sign out. Please try again.',
                      }),
                  });
                  return;
                }
                await refresh();
              } catch (error) {
                toaster.show({
                  type: 'error',
                  title:
                    resolveError(error)?.message ??
                    t('account.signOutFailed', {
                      defaultValue: 'Unable to sign out. Please try again.',
                    }),
                });
              } finally {
                setIsLoggingOut(false);
              }
            })();
          }}
          className='gap-2'
        >
          <LogOut className='size-4' />
          {isLoggingOut
            ? t('account.signingOut', { defaultValue: 'Signing out…' })
            : t('account.signOut', { defaultValue: 'Sign out' })}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const ROLE_TITLE_PATTERN =
  /(?:项目|集团|总部|管理员|操作员|操作工|采购员|销售员|司磅员|班组长|主管|专员|出纳|厂长|副总|总监|审核人|审定|待定岗|仓管|安环|资产|人事|行政|财务|生产|运营|质量|检验|系统|员工|自助|经理|财务会计|主数据)/u;

function getInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return '?';
  }
  // Handle both "黄会计（项目财务会计）" (person before parens) and "项目采购员（郑采购）"
  // (role prefix before parens) so every plant employee shows their own surname initial.
  const parenMatch = /^([^()（）]+?)\s*[（(]([^()（）]+)[)）]\s*$/u.exec(
    trimmed,
  );
  let target = trimmed;
  if (parenMatch) {
    const outer = parenMatch[1]?.trim() ?? '';
    const inner = parenMatch[2]?.trim() ?? '';
    const outerIsRole = ROLE_TITLE_PATTERN.test(outer) && outer.length >= 4;
    const innerIsRole = ROLE_TITLE_PATTERN.test(inner) || inner.length >= 4;
    if (outer && innerIsRole && !outerIsRole) {
      target = outer;
    } else if (inner && outerIsRole && !innerIsRole) {
      target = inner;
    } else {
      target = outer || inner || trimmed;
    }
  }
  const words = target.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return '?';
  }
  if (words.length === 1 && /[\u4e00-\u9fff]/u.test(words[0])) {
    return words[0][0] ?? '?';
  }
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
}
