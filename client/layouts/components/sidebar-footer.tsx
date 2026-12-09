import { Trans } from 'react-i18next';
import { useClientApplication } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { ShieldCheck } from 'lucide-react';
import type { ReactElement } from 'react';

import { SidebarFooter, useSidebar } from '#components/ui/sidebar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '#components/ui/tooltip';

/**
 * The application's sidebar footer: the NocoBase slogan's two lines, then the template's name and its version, each
 * on its own line. In icon mode only the shield remains, and a tooltip carries the same text.
 */
export function AppSidebarFooter(): ReactElement {
  const { t } = useTranslation();
  const { isMobile, state } = useSidebar();
  const iconOnly = state === 'collapsed' && !isMobile;
  // Published by the server from the application's package.json.
  const publicConfig = useClientApplication().config.public;
  const rawTemplateName = publicConfig.get('app.displayName', 'Default Template');
  const templateName =
    rawTemplateName === '集团 ERP' ? t('erp.title') : rawTemplateName;
  const templateVersion = publicConfig.get('app.version', '0.0.0');
  const versionLabel = `v${templateVersion}`;
  const buildFreely = t('shell.buildFreely', {
    defaultValue: 'AI builds freely.',
  });
  // The tooltip and the icon's accessible name have no link, so the brand's markup is dropped there.
  const reliability = t('shell.reliability', {
    defaultValue: '<brand>NocoBase</brand> keeps it reliable.',
  }).replace(/<\/?brand>/g, '');

  const brandLink = (
    <a
      className='rounded-sm text-sidebar-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-sidebar-ring'
      href='https://www.nocobase.com'
      rel='noopener noreferrer'
      target='_blank'
    >
      NocoBase
    </a>
  );

  return (
    <SidebarFooter className='shrink-0 border-t border-sidebar-border bg-sidebar py-1.5'>
      {/* Compact single-block footer so expanded navigation keeps maximum viewport height at 1280×800. */}
      <div className='flex min-w-0 items-center gap-2 px-2 py-1 text-xs leading-4'>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                aria-label={
                  iconOnly
                    ? `${buildFreely} ${reliability} ${templateName} ${versionLabel}`
                    : undefined
                }
                className='flex h-5 shrink-0 items-center rounded-sm text-sidebar-foreground/80 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring'
                role={iconOnly ? 'img' : undefined}
                tabIndex={iconOnly ? 0 : undefined}
              />
            }
          >
            <ShieldCheck aria-hidden className='size-4' />
          </TooltipTrigger>
          <TooltipContent
            className='max-w-56 flex-col items-start gap-0.5'
            hidden={!iconOnly}
            side='right'
          >
            <span className='font-medium'>{buildFreely}</span>
            <span>{reliability}</span>
            <span className='mt-1 opacity-70'>
              {templateName} {versionLabel}
            </span>
          </TooltipContent>
        </Tooltip>
        <div className='min-w-0 flex-1 group-data-[collapsible=icon]:hidden'>
          <p
            className='flex items-baseline gap-1.5'
            title={`${templateName} ${versionLabel}`}
          >
            <span className='truncate font-medium text-sidebar-foreground'>
              {templateName}
            </span>
            <span className='truncate font-normal text-muted-foreground'>
              {versionLabel}
            </span>
          </p>
          <p className='truncate text-[11px] leading-tight text-muted-foreground'>
            {buildFreely}
          </p>
          <p className='truncate text-[11px] leading-tight text-muted-foreground'>
            <Trans
              t={t}
              i18nKey='shell.reliability'
              defaults='<brand>NocoBase</brand> keeps it reliable.'
              components={{ brand: brandLink }}
            >
              {brandLink} keeps it reliable.
            </Trans>
          </p>
        </div>
      </div>
    </SidebarFooter>
  );
}
