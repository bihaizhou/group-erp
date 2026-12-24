import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  apiClientToken,
  useClientApplication,
  type ApiClient,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { FileText, Navigation, Search } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { StatusBadge } from '#components/status-badge';
import { useHotkeys } from '#hooks/use-hotkeys';
import {
  routeKey,
  type RouteNavigationItem,
} from '../routing/route-navigation.js';

export const OPEN_COMMAND_PALETTE_EVENT = 'qinwang:erp:open-command-palette';

interface FlatMenuEntry {
  id: string;
  label: string;
  path: string;
  group: string;
}

interface SearchRecordHit {
  id: string;
  type: string;
  code: string;
  title: string;
  subtitle: string;
  to: string;
}

function flattenNav(
  items: readonly RouteNavigationItem[],
  translate: (key: string) => string,
  parentGroup = '',
): FlatMenuEntry[] {
  const result: FlatMenuEntry[] = [];
  for (const item of items) {
    const rawTitle = item.route.navigation?.title;
    const label =
      typeof rawTitle === 'string'
        ? translate(rawTitle)
        : rawTitle && typeof rawTitle === 'object' && 'key' in rawTitle
          ? translate(String((rawTitle as { key: string }).key))
          : item.route.name;
    if (item.route.path && item.route.componentLoader) {
      result.push({
        id: routeKey(item.route),
        label,
        path: item.route.path,
        group: parentGroup || label,
      });
    }
    if (item.children?.length) {
      result.push(...flattenNav(item.children, translate, label));
    }
  }
  return result;
}

/**
 * Global Cmd/Ctrl+K Command Palette allowing power users and managers to jump
 * instantly to any authorized menu or ERP record (PO/SO/PR/Weighbill/SKU/Partner).
 */
export function CommandPalette({
  menuItems,
}: {
  menuItems: readonly RouteNavigationItem[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const app = useClientApplication();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchRecordHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);

  const api: ApiClient | null = useMemo(() => {
    try {
      if (app?.services?.has?.(apiClientToken)) {
        return app.services.resolve(apiClientToken);
      }
    } catch {
      return null;
    }
    return null;
  }, [app]);

  useHotkeys(
    [
      {
        key: 'k',
        ctrlOrMeta: true,
        allowInInput: true,
        handler: () => setOpen((prev) => !prev),
      },
    ],
    true,
  );

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
  }, []);

  const flatMenus = useMemo(
    () =>
      flattenNav(menuItems, (key) => t(key as never, { defaultValue: key })),
    [menuItems, t],
  );

  const filteredMenus = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flatMenus.slice(0, 8);
    return flatMenus
      .filter(
        (m) =>
          m.label.toLowerCase().includes(q) ||
          m.group.toLowerCase().includes(q) ||
          m.path.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [flatMenus, query]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2 || !api) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      void api
        .request<{ data?: { items?: SearchRecordHit[] } }>({
          path: 'search/global',
          query: { q: trimmed, limit: 10 },
          signal: controller.signal,
        })
        .then((res) => {
          setHits(res?.data?.items ?? []);
        })
        .catch(() => {
          setHits([]);
        })
        .finally(() => setSearching(false));
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, api]);

  const activeHits = useMemo(
    () => (open && query.trim().length >= 2 ? hits : []),
    [open, query, hits],
  );

  const combinedEntries = useMemo(
    () => [
      ...filteredMenus.map((m) => ({
        key: `menu:${m.id}`,
        kind: 'menu' as const,
        to: m.path,
        label: m.label,
        subtitle: m.group,
        badge: '',
      })),
      ...activeHits.map((h) => ({
        key: `hit:${h.type}:${h.id}`,
        kind: 'record' as const,
        to: h.to,
        label: `${h.code} · ${h.title}`,
        subtitle: h.subtitle,
        badge: h.type,
      })),
    ],
    [filteredMenus, activeHits],
  );

  const safeSelectedIdx =
    combinedEntries.length > 0
      ? Math.min(selectedIdx, combinedEntries.length - 1)
      : 0;

  const go = (to: string) => {
    setOpen(false);
    setQuery('');
    setHits([]);
    setSearching(false);
    setSelectedIdx(0);
    void navigate(to);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        setSelectedIdx(0);
        if (!nextOpen) {
          setSearching(false);
        }
      }}
    >
      <DialogContent className='gap-0 overflow-hidden p-0 sm:max-w-xl'>
        <DialogHeader className='sr-only'>
          <DialogTitle>{t('enterprise.search.trigger')}</DialogTitle>
        </DialogHeader>
        <div className='flex items-center gap-2 border-b px-3 py-2.5'>
          <Search className='size-4 shrink-0 text-muted-foreground' />
          <Input
            autoFocus
            value={query}
            onChange={(e) => {
              const nextVal = e.target.value;
              setQuery(nextVal);
              setSelectedIdx(0);
              if (nextVal.trim().length < 2) {
                setHits([]);
                setSearching(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) =>
                  combinedEntries.length > 0
                    ? (i + 1) % combinedEntries.length
                    : 0,
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) =>
                  combinedEntries.length > 0
                    ? (i - 1 + combinedEntries.length) % combinedEntries.length
                    : 0,
                );
              } else if (
                e.key === 'Enter' &&
                combinedEntries[safeSelectedIdx]
              ) {
                e.preventDefault();
                go(combinedEntries[safeSelectedIdx].to);
              }
            }}
            placeholder={t('enterprise.search.placeholder')}
            className='border-0 shadow-none focus-visible:ring-0'
          />
          <kbd className='hidden rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-block'>
            ESC
          </kbd>
        </div>

        <div className='max-h-96 overflow-y-auto p-2'>
          {filteredMenus.length > 0 ? (
            <div className='mb-2'>
              <div className='px-2 py-1 text-xs font-medium text-muted-foreground'>
                {t('enterprise.search.menusGroup')}
              </div>
              {filteredMenus.map((m, idx) => (
                <button
                  key={m.id}
                  type='button'
                  onClick={() => go(m.path)}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                    safeSelectedIdx === idx
                      ? 'bg-accent text-accent-foreground'
                      : 'hover:bg-muted/60'
                  }`}
                >
                  <span className='flex min-w-0 items-center gap-2'>
                    <Navigation className='size-3.5 shrink-0 text-muted-foreground' />
                    <span className='truncate font-medium'>{m.label}</span>
                  </span>
                  <span className='shrink-0 text-xs text-muted-foreground'>
                    {m.group}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {activeHits.length > 0 ? (
            <div>
              <div className='px-2 py-1 text-xs font-medium text-muted-foreground'>
                {t('enterprise.search.recordsGroup')}
              </div>
              {activeHits.map((h, idx) => {
                const flatIndex = filteredMenus.length + idx;
                return (
                  <button
                    key={`${h.type}:${h.id}`}
                    type='button'
                    onClick={() => go(h.to)}
                    onMouseEnter={() => setSelectedIdx(flatIndex)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                      safeSelectedIdx === flatIndex
                        ? 'bg-accent text-accent-foreground'
                        : 'hover:bg-muted/60'
                    }`}
                  >
                    <span className='flex min-w-0 items-center gap-2'>
                      <FileText className='size-3.5 shrink-0 text-primary' />
                      <span className='truncate font-medium'>{h.code}</span>
                      <span className='truncate text-muted-foreground'>
                        {h.title}
                      </span>
                    </span>
                    <StatusBadge tone='info'>
                      {t(`enterprise.search.type.${h.type}` as never, {
                        defaultValue: h.type,
                      })}
                    </StatusBadge>
                  </button>
                );
              })}
            </div>
          ) : null}

          {!searching && combinedEntries.length === 0 ? (
            <div className='py-8 text-center text-sm text-muted-foreground'>
              {t('enterprise.search.empty')}
            </div>
          ) : null}
        </div>

        <div className='border-t bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground'>
          {t('enterprise.search.hint')}
        </div>
      </DialogContent>
    </Dialog>
  );
}
