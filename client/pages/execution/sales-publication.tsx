import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ApiClientError,
  createUuid,
  useApiClient,
  useSubmission,
  useToaster,
} from '@nocobase/app-client';
import { useReadIdentity } from '#hooks/use-read-identity';
import { ActionConfirmation } from '#components/action-confirmation';
import { Button } from '#components/ui/button';

import { Card } from '#components/ui/card';
import { Input } from '#components/ui/input';
import { offerDescription, isAutomaticOffer } from './sales-entry.js';
import { Textarea } from '#components/ui/textarea';
import { History, LockKeyhole, MapPin, Plus, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '#components/ui/dialog';
import { nativeSelectClass } from '#components/native-controls';
import { useExecutionError, ui } from './hooks.js';
import { type Warehouse, type Product, path } from './use-market.js';
import {
  type Asset,
  type PublicationOptions,
  type FileKind,
  type Template,
  beijingMinute,
  validMinute,
  mediaTypes,
  attachmentTypes,
  fileLimit,
  extension,
  isVideo,
  publicationTags,
  tagKey,
} from '../../../shared/sales-publication.js';

type Props = {
  subjectId: string;
  company: string;
  w: Warehouse;
  item: Product;
  back: string;
  reload: () => Promise<unknown>;
  stale: boolean;
};
type Scope = { subjectId: string; roleId: number };
function useText() {
  const { t } = useTranslation();
  return (key: string) => t(ui('market.' + key));
}
const grid = 'grid min-w-0 gap-4 sm:grid-cols-2';
const fieldStyle = 'grid min-w-0 content-start gap-2';
const rowStyle = 'flex min-w-0 flex-wrap items-center gap-2';

export function ListingForm(props: Props) {
  const { identity } = useReadIdentity();
  return (
    <RoleForm
      key={JSON.stringify([
        identity,
        props.subjectId,
        props.w.id,
        props.item.id,
      ])}
      {...props}
    />
  );
}
function readText(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === 'string' ? value.trim() : '';
}
function RoleForm(props: Props) {
  const api = useApiClient(),
    tr = useText(),
    { identity } = useReadIdentity();
  const [request, setRequest] = useState<{ roleId?: number }>({});
  const [data, setData] = useState<PublicationOptions>();
  const [failed, setFailed] = useState(false);
  const [nextRole, setNextRole] = useState<number>();
  const {
    subjectId,
    w: { id: warehouseId },
    item: { id: skuId },
  } = props;
  const key = identity.join('/');
  useEffect(() => {
    const controller = new AbortController();
    void api
      .request<{ data: PublicationOptions }>({
        path: path + '/options',
        query: { subjectId, warehouseId, skuId, ...request },
        signal: controller.signal,
      })
      .then((r) => {
        if (!controller.signal.aborted) setData(r.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [api, request, subjectId, warehouseId, skuId, key]);
  if (failed)
    return (
      <div role='alert' className={rowStyle}>
        {tr('optionsFailed')}
        <Button
          variant='outline'
          onClick={() => {
            setFailed(false);
            setRequest({ ...request });
          }}
        >
          {tr('retry')}
        </Button>
      </div>
    );
  if (!data) return <p role='status'>{tr('loading')}</p>;
  return (
    <Card className='mx-auto w-full min-w-0 max-w-3xl gap-4 p-4 text-sm sm:p-6'>
      <header className='space-y-2'>
        <h2 className='text-lg font-semibold'>
          {tr('publish')} · {props.item.name}
        </h2>
        <div className={rowStyle}>
          {props.company} · {props.w.name} · {tr('available')}{' '}
          {props.item.available} {props.item.unit} · {tr('unitPrice')}/
          {props.item.unit}
        </div>
      </header>
      <Editor
        key={key + data.roleId}
        {...props}
        data={data}
        switchRole={setNextRole}
      />
      {nextRole && (
        <ActionConfirmation
          open
          title={tr('changeRole')}
          description={tr('resetNote')}
          confirmLabel={tr('changeRole')}
          onOpenChange={(open) => {
            if (!open) setNextRole(undefined);
          }}
          onConfirm={async () => {
            setData(undefined);
            setRequest({ roleId: nextRole });
            setNextRole(undefined);
            return true;
          }}
        />
      )}
    </Card>
  );
}

function NewAddress({
  scope,
  done,
}: {
  scope: Scope;
  done: (addr?: { id: number; name: string; region: string }) => void;
}) {
  const tr = useText(),
    api = useApiClient();
  const [pending, setPending] = useState(false),
    [failed, setFailed] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = new FormData(e.currentTarget);
    const read = (name: string) => readText(form, name);
    const details = {
      province: read('province'),
      city: read('city'),
      area: read('area'),
      street: read('street'),
    };
    if (
      Object.values(details).some((v) => !v) ||
      !!read('latitude') !== !!read('longitude')
    )
      return setFailed(true);
    setPending(true);
    setFailed(false);
    try {
      const r = await api.request<{ data: { id: number } }>({
        path: path + '/options',
        method: 'POST',
        json: {
          ...scope,
          ...details,
          action: 'address',
          latitude: Number(read('latitude')),
          longitude: Number(read('longitude')),
        },
      });
      done({
        id: r.data.id,
        name: Object.values(details).join(''),
        region: details.province + details.city + details.area,
      });
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) done();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr('addAddress')}</DialogTitle>
          <DialogDescription>{tr('addressHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void save(e)} className='space-y-4'>
          <div className={grid}>
            {['province', 'city', 'area', 'street'].map((k) => (
              <label className={fieldStyle} key={k}>
                {tr(k)} *<Input name={k} maxLength={80} required />
              </label>
            ))}
            {['latitude', 'longitude'].map((k, i) => (
              <label key={k} className={fieldStyle}>
                {tr(k)}
                <Input
                  name={k}
                  type='number'
                  min={i ? -180 : -90}
                  max={i ? 180 : 90}
                  step='any'
                />
              </label>
            ))}
          </div>
          {failed && <p role='alert'>{tr('addressFailed')}</p>}
          <DialogFooter>
            <Button
              disabled={pending}
              type='button'
              variant='outline'
              onClick={() => done()}
            >
              {tr('cancel')}
            </Button>
            <Button type='submit' disabled={pending}>
              {tr(pending ? 'saving' : 'save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FilePicker({
  kind,
  scope,
  files,
  onChange,
  onPending,
  disabled,
}: {
  kind: FileKind;
  scope: Scope;
  files: Asset[];
  onChange: (files: Asset[]) => void;
  onPending: (b: boolean) => void;
  disabled: boolean;
}) {
  const api = useApiClient(),
    tr = useText();
  const media = kind === 'media',
    types = media ? mediaTypes : attachmentTypes;
  const [message, setMessage] = useState(''),
    [progress, setProgress] = useState('');
  const pickerRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  async function add(batch: File[]) {
    if (disabled || controllerRef.current || !batch.length) return;
    setMessage('');
    if (files.length + batch.length > 9) return setMessage(tr('tooMany'));
    const invalid = batch.find(
      (f) =>
        !f.size || f.size > fileLimit || !types.includes(extension(f.name)),
    );
    if (invalid) return setMessage(invalid.name + ' · ' + tr('badFile'));
    const all = [...files];
    const cancel = new AbortController();
    controllerRef.current = cancel;
    onPending(true);
    try {
      for (const [idx, file] of batch.entries()) {
        setProgress(
          tr('uploading') +
            ' ' +
            (idx + 1) +
            ' / ' +
            batch.length +
            ' · ' +
            file.name,
        );
        const body = new FormData();
        body.set('file', file);
        const r = await api.request<{ data: Asset }>({
          path: path + '/upload',
          query: { ...scope, kind },
          method: 'POST',
          body,
          signal: cancel.signal,
        });
        if (cancel.signal.aborted) return;
        all.push(r.data);
        if (media)
          all.sort((a, b) => Number(isVideo(b.path)) - Number(isVideo(a.path)));
        onChange([...all]);
      }
    } catch {
      if (!cancel.signal.aborted) setMessage(tr('upload'));
    } finally {
      controllerRef.current = null;
      setProgress('');
      onPending(false);
    }
  }
  return (
    <div className='min-w-0 space-y-2'>
      <div className={fieldStyle}>
        <span>
          {tr(kind)}
          {media ? ' *' : ''} · {files.length}/9
        </span>
        <Button
          id={media ? 'market-media' : undefined}
          type='button'
          variant='outline'
          disabled={disabled || files.length >= 9}
          onClick={() => pickerRef.current?.click()}
        >
          {tr(media ? 'pickMedia' : 'pickFile')}
        </Button>
        <Input
          ref={pickerRef}
          className='hidden'
          aria-label={tr(kind)}
          type='file'
          name={kind}
          multiple
          accept={types.map((v) => '.' + v).join(',')}
          disabled={disabled || files.length >= 9}
          onChange={(e) => {
            const list = Array.from(e.currentTarget.files ?? []);
            e.target.value = '';
            void add(list);
          }}
        />
      </div>
      <p className='text-xs text-muted-foreground'>
        {tr(media ? 'mediaHint' : 'attachmentHint')}
      </p>
      {progress && (
        <p role='status' className='break-all'>
          {progress}
        </p>
      )}
      {message && (
        <p className='break-all text-destructive' role='alert'>
          {message}
        </p>
      )}
      {files.map((f, i) => (
        <div
          key={f.path}
          className='flex min-w-0 items-center gap-2 rounded-md border p-2'
        >
          {media &&
            (isVideo(f.path) ? (
              <video
                controls
                preload='metadata'
                className='h-20 w-32 shrink-0 rounded object-contain'
                src={f.url}
              />
            ) : (
              <img
                alt=''
                src={f.url}
                className='size-14 shrink-0 rounded object-cover'
              />
            ))}
          <a
            className='min-w-0 flex-1 break-all underline'
            href={f.url}
            target='_blank'
            rel='noopener noreferrer'
          >
            {f.name}
          </a>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            aria-label={tr('remove') + ' ' + f.name}
            disabled={disabled}
            onClick={() => onChange(files.filter((_, index) => index !== i))}
          >
            {tr('remove')}
          </Button>
        </div>
      ))}
    </div>
  );
}
function TagPicker({
  tags,
  suggestions,
  add,
  exclude,
  close,
  stale,
}: {
  tags: string[];
  suggestions: string[];
  add: (values: string[]) => void;
  exclude: (value: string) => void;
  close: () => void;
  stale: boolean;
}) {
  const tr = useText();
  const [query, setQuery] = useState('');
  const [manage, setManage] = useState(false);
  const [error, setError] = useState('');
  const candidates = suggestions
    .filter(
      (value) =>
        !tags.some((t) => tagKey(t) === tagKey(value)) &&
        tagKey(value).includes(tagKey(query)),
    )
    .slice(0, query.trim() ? 20 : 10);
  function choose(value: string) {
    const next = publicationTags(tags[0], [...tags.slice(1), value]);
    if (next.length === tags.length) return setError(tr('duplicateTag'));
    if (next.join(',').length > 100) return setError(tr('labelLimit'));
    add(next);
    close();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{tr('addTag')}</DialogTitle>
          <DialogDescription>{tr('tagHint')}</DialogDescription>
        </DialogHeader>
        <div className='relative'>
          <Input
            name='label'
            aria-label={tr('tag')}
            autoFocus
            value={query}
            maxLength={10}
            className='h-10 pr-14'
            placeholder={tr('tagSearch')}
            onChange={(e) => {
              setQuery(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (query.trim() && !manage) choose(query);
              }
            }}
          />
          <span className='pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs tabular-nums text-muted-foreground'>
            {query.length}/10
          </span>
        </div>
        {error && (
          <p role='alert' className='text-sm text-destructive'>
            {error}
          </p>
        )}
        {suggestions.length > 0 && (
          <div className='space-y-2'>
            <div className='flex items-center justify-between'>
              <span className='flex items-center gap-1.5 text-sm text-muted-foreground'>
                <History className='size-4' aria-hidden />
                {tr('historyTags')}
              </span>
              {!stale && (manage || candidates.length > 0) && (
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={() => setManage(!manage)}
                >
                  {tr(manage ? 'doneTags' : 'manageTags')}
                </Button>
              )}
            </div>
            <div className={rowStyle + ' max-h-44 overflow-auto p-1'}>
              {candidates.map((value) => (
                <Button
                  key={value}
                  type='button'
                  variant={manage ? 'destructive' : 'secondary'}
                  className='max-w-full rounded-full px-3'
                  aria-label={manage ? tr('exclude') + ' ' + value : value}
                  disabled={manage && stale}
                  onClick={() => {
                    if (manage) {
                      close();
                      exclude(value);
                    } else choose(value);
                  }}
                >
                  <span className='truncate'>{value}</span>
                  {manage && <X aria-hidden />}
                </Button>
              ))}
              {!candidates.length && (
                <p className='text-sm text-muted-foreground'>{tr('noTags')}</p>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button type='button' variant='outline' onClick={close}>
            {tr('cancel')}
          </Button>
          <Button
            type='button'
            disabled={!query.trim() || manage}
            onClick={() => choose(query)}
          >
            {tr('addTag')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function warehouseLocation(data: PublicationOptions) {
  const point = data.warehouseAddress;
  if (!point) return;
  const region = point.province + point.city + point.area;
  const name = region + point.street;
  const normalize = (v: string) => v.normalize('NFKC').replace(/\s+/g, '');
  const matched = data.addresses.find(
    (a) =>
      normalize(a.name) === normalize(name) &&
      (!a.region || normalize(a.region) === normalize(region)),
  );
  return { id: matched?.id ?? 0, name, region };
}

function Editor({
  subjectId,
  stale,
  w,
  item,
  back,
  reload,
  data,
  switchRole,
}: Props & { data: PublicationOptions; switchRole: (id: number) => void }) {
  const api = useApiClient(),
    toast = useToaster(),
    tr = useText(),
    navigate = useNavigate(),
    errorText = useExecutionError();
  const { identity } = useReadIdentity();
  const scope = { subjectId, roleId: data.roleId };
  const historyKey = [
    'market-hidden',
    ...identity,
    subjectId,
    data.roleId,
  ].join('/');
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const value: unknown = JSON.parse(
        localStorage.getItem(historyKey) || '[]',
      );
      return Array.isArray(value)
        ? value.filter((v: unknown): v is string => typeof v === 'string')
        : [];
    } catch {
      return [];
    }
  });
  function hide(id: string) {
    const next = [...hidden, id].slice(-50);
    setHidden(next);
    try {
      localStorage.setItem(historyKey, JSON.stringify(next));
    } catch {
      /* This session still hides the shortcut. */
    }
  }
  const [history, setHistory] = useState<Template>();
  const [historyRevision, setHistoryRevision] = useState(0);
  const [removeAddress, setRemoveAddress] = useState(false);
  const [toLoad, setToLoad] = useState<Template>();
  const [addresses, setAddresses] = useState(data.addresses),
    [addAddress, setAddAddress] = useState(false);
  const warehouse = warehouseLocation({ ...data, addresses });
  const [location, setLocation] = useState<string | number>(
    warehouse?.id ?? data.defaultAddressId ?? '',
  );
  const syncedAddressIdRef = useRef<number | null>(null);
  const [maskPlace, setMaskPlace] = useState(true),
    [maskCompany, setMaskCompany] = useState(data.forceCompanyMasked);
  const [range, setRange] = useState(data.forceEnterpriseQuoteOnly ? '1' : '0');
  const [description, setDescription] = useState(''),
    [edited, setEdited] = useState(false);
  const [extras, setExtras] = useState<string[]>([]),
    [picking, setPicking] = useState(false),
    [suggestions, setSuggestions] = useState(data.labels),
    [exclude, setExclude] = useState('');
  const tags = publicationTags(item.name, extras);
  const label = tags.join(',');
  const [media, setMedia] = useState<Asset[]>([]),
    [attachments, setAttachments] = useState<Asset[]>([]);
  const [pending, setPending] = useState(false);
  const [method, setMethod] = useState('0'),
    [invoice, setInvoice] = useState('2');
  const [end, setEnd] = useState(() => beijingMinute(Date.now() + 3600000));
  const [error, setError] = useState('');
  const [quantity, setQuantity] = useState('');
  const requestRef = useRef({ signature: '', id: '' });
  const submission = useSubmission({
    scope:
      identity.join('/') +
      '/market/publish/' +
      subjectId +
      '/' +
      data.roleId +
      '/' +
      w.id +
      '/' +
      item.id,
  });
  const busy = submission.submitting || pending;
  const canUpload = !busy && !stale;
  const automatic = offerDescription(item.name, item.unit, quantity);
  const info = edited ? description : automatic;
  const historyList = data.history.filter((h) => !hidden.includes(h.id));
  const fromWarehouse = warehouse && String(location) === String(warehouse.id);
  const selectedAddress = fromWarehouse
    ? warehouse
    : addresses.find((a) => a.id === Number(location));
  const [minEnd] = useState(() =>
    beijingMinute(Math.ceil(Date.now() / 60000) * 60000 + 600000),
  );
  function reset(h: Template) {
    setHistoryRevision((v) => v + 1);
    setHistory({ ...h });
    setQuantity('');
    const generated = isAutomaticOffer(h.info);
    setDescription(generated ? '' : h.info);
    setEdited(!generated);
    setMaskPlace(data.forceAddressMasked || h.addressMasked);
    setMaskCompany(data.forceCompanyMasked || h.companyMasked);
    setRange(data.forceEnterpriseQuoteOnly ? '1' : h.quoteScope);
    setExtras(publicationTags(item.name, [h.label]).slice(1));
    setMedia(h.media);
    setAttachments(h.attachments);
    setMethod(h.method);
    setInvoice(h.invoice);
    setEnd(
      validMinute(h.openBidTime) &&
        Date.parse(h.openBidTime + ':00+08:00') >= Date.now() + 600000
        ? h.openBidTime
        : '',
    );
    setError('');
    setToLoad(undefined);
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || stale) return;
    setError('');
    if (!selectedAddress) return setError(tr('chooseAddress'));
    if (!media.length) {
      document.getElementById('market-media')?.focus();
      return setError(tr('needMedia'));
    }
    if (!info.trim() || info.trim().length > 80)
      return setError(tr('infoLimit'));
    if (
      !validMinute(end) ||
      Date.parse(end + ':00+08:00') < Date.now() + 600000
    )
      return setError(tr('deadlineHint'));

    if (!label || label.length > 100) return setError(tr('labelLimit'));
    const fd = new FormData(e.currentTarget),
      read = (k: string) => readText(fd, k);
    const refs = (list: Asset[]) =>
      list.map((f) => ({ path: f.path, signature: f.signature }));
    const money = (name: string) => String(Number(read(name)));
    const fields = {
      ...scope,
      warehouseId: w.id,
      skuId: item.id,
      method,
      quantity: Number(quantity)
        .toFixed(6)
        .replace(/\.?0+$/, ''),
      info: info.trim(),
      label,
      invoice,
      tax: invoice === '2' ? 0 : Number(read('tax')),
      quoteScope: range,
      deposit: money('deposit'),
      openBidTime: end,
      minNumber: Number(read('minNumber')),
      companyAddrId: selectedAddress.id,
      ...(fromWarehouse ? { warehouseRevision: data.warehouseRevision } : {}),
      addressMasked: maskPlace,
      companyMasked: maskCompany,
      media: refs(media),
      attachments: refs(attachments),
      ...(method === '1'
        ? {
            diPrice: money('diPrice'),
            addPrice: money('addPrice'),
            quoteNumber: Number(read('quoteNumber')),
          }
        : {}),
    };
    const signature = JSON.stringify(fields);
    if (requestRef.current.signature !== signature)
      requestRef.current = { signature, id: createUuid() };
    try {
      await submission.run(
        { ...fields, requestKey: requestRef.current.id },
        async (key, signal, json) => {
          let companyAddrId = selectedAddress.id;
          if (!companyAddrId && data.warehouseAddress) {
            if (!syncedAddressIdRef.current) {
              const res = await api.request<{ data: { id: number } }>({
                path: path + '/options',
                method: 'POST',
                json: {
                  ...scope,
                  action: 'address',
                  ...data.warehouseAddress,
                  latitude: 0,
                  longitude: 0,
                },
                signal,
              });
              syncedAddressIdRef.current = res.data.id;
            }
            companyAddrId = syncedAddressIdRef.current;
          }
          return api.request({
            path: path + '/publish',
            method: 'POST',
            headers: { 'Idempotency-Key': key },
            json: { ...json, companyAddrId },
            signal,
          });
        },
      );
      toast.show({ type: 'success', title: tr('accepted') });
      await reload();
      void navigate(back, { replace: true });
    } catch (err) {
      const reason = err instanceof ApiClientError ? err.reason : '';
      if (reason === 'STOCK_INSUFFICIENT') void reload();
      setError(
        reason === 'MARKET_WAREHOUSE_CHANGED'
          ? tr('warehouseChanged')
          : reason === 'MARKET_TAG_LIMIT'
            ? tr('labelLimit')
            : reason === 'MARKET_OPTIONS_FAILED'
              ? tr('addressFailed')
              : reason === 'MARKET_DEADLINE'
                ? tr('deadlineHint')
                : reason === 'STOCK_INSUFFICIENT'
                  ? tr('insufficient')
                  : errorText(err) || tr('invalid'),
      );
    }
  }
  const numeric = (
    name: string,
    label: string,
    min: number,
    max: number,
    step: number,
    value?: string | number,
  ) => (
    <label className={fieldStyle}>
      {tr(label)} *
      <Input
        name={name}
        type='number'
        required
        min={min}
        max={max}
        step={step}
        defaultValue={value}
      />
    </label>
  );
  const select = (
    name: string,
    title: string,
    v: string,
    set: (v: string) => void,
    prefix: string,
    disabled = false,
  ) => (
    <label className={fieldStyle}>
      {tr(title)} *
      {/* ui-component-exception: Native offer fields share browser option values with FormData and inherit the submission fieldset lock. See docs/ui/pages/sales-duty.md. */}
      <select
        name={name}
        className={nativeSelectClass}
        value={v}
        disabled={disabled}
        onChange={(e) => set(e.target.value)}
      >
        {['0', '1', '2'].map((o) => (
          <option key={o} value={o}>
            {tr(prefix + o)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <form onSubmit={(e) => void save(e)} className='space-y-5'>
        <fieldset
          className='min-w-0 space-y-5'
          disabled={submission.submitting}
        >
          {data.roles.length > 1 && (
            <label className={fieldStyle}>
              {tr('role')}
              {/* ui-component-exception: Keep native keyboard selection and fieldset locking while an operator change resets the offer form. See docs/ui/pages/sales-duty.md. */}
              <select
                className={nativeSelectClass}
                disabled={pending}
                value={data.roleId}
                onChange={(e) => switchRole(Number(e.target.value))}
              >
                {data.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name} · #{role.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <aside className='space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed'>
            <p className='font-medium'>
              {tr('serviceNotice')} ·{' '}
              {data.roles.find((r) => r.id === data.roleId)?.name}
            </p>
            <p className='text-muted-foreground'>{tr('subscribeBefore')}</p>
          </aside>
          {!!historyList.length && (
            <div className={rowStyle}>
              <span className='text-muted-foreground'>{tr('history')}</span>
              {historyList.map((h) => (
                <span
                  key={h.id}
                  className='inline-flex min-w-0 max-w-full rounded-lg border'
                >
                  <Button
                    type='button'
                    variant='ghost'
                    disabled={pending}
                    size='sm'
                    onClick={() => setToLoad(h)}
                    title={h.info}
                  >
                    <span className='max-w-40 truncate'>{h.info}</span>
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    aria-label={tr('hideHistory') + ' ' + h.info}
                    title={tr('hideHistory')}
                    onClick={() => hide(h.id)}
                  >
                    ×
                  </Button>
                </span>
              ))}
            </div>
          )}
          {history && (
            <p role='status' className='text-sm text-muted-foreground'>
              {tr('historyHint')}
            </p>
          )}
          <section className='space-y-4 border-t pt-4'>
            <h3 className='font-semibold'>{tr('goods')}</h3>
            <div className='flex flex-wrap items-end gap-2'>
              <label className={fieldStyle + ' flex-1'}>
                {tr('quantity')} ({item.unit}) *
                <Input
                  type='number'
                  min='0.000001'
                  step='0.000001'
                  max={item.publishable ?? item.available}
                  name='quantity'
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </label>
              <Button
                type='button'
                variant='outline'
                disabled={Number(item.publishable ?? item.available) <= 0}
                onClick={() =>
                  setQuantity(String(item.publishable ?? item.available))
                }
              >
                {tr('allAvailable')} · {item.publishable ?? item.available}{' '}
                {item.unit}
              </Button>
            </div>
            <div className={fieldStyle}>
              <div className='flex flex-wrap items-center justify-between gap-1'>
                <label htmlFor='market-description'>
                  {tr('inquiryInfo')} *
                </label>
                {edited && (
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    onClick={() => setEdited(false)}
                  >
                    {tr('regenerate')}
                  </Button>
                )}
              </div>
              <div className='relative'>
                <Textarea
                  id='market-description'
                  className='min-h-20 resize-y pb-7 leading-relaxed'
                  rows={2}
                  name='info'
                  placeholder={tr('descriptionHint')}
                  value={info}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setEdited(true);
                  }}
                  maxLength={80}
                  required
                />
                <span
                  className={
                    'pointer-events-none absolute right-4 bottom-2 text-xs tabular-nums ' +
                    (info.length > 80
                      ? 'text-destructive'
                      : 'text-muted-foreground')
                  }
                >
                  {info.length}/80
                </span>
              </div>
            </div>
            <div className={fieldStyle}>
              <div className='flex items-center justify-between gap-2'>
                <span>{tr('tag')} *</span>
                <span className='text-xs tabular-nums text-muted-foreground'>
                  {label.length}/100
                </span>
              </div>
              <div className={rowStyle}>
                <span
                  className='inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 font-medium text-primary'
                  title={tr('productTag')}
                >
                  <LockKeyhole aria-hidden className='size-3.5 shrink-0' />
                  <span className='break-all'>{tags[0]}</span>
                  <span className='sr-only'>{tr('productTag')}</span>
                </span>
                {tags.slice(1).map((value) => (
                  <Button
                    type='button'
                    variant='secondary'
                    key={value}
                    className='h-auto min-h-8 max-w-full rounded-full px-3 py-1 whitespace-normal'
                    aria-label={tr('remove') + ' ' + value}
                    onClick={() => {
                      setExtras(tags.slice(1).filter((t) => t !== value));
                      setError('');
                    }}
                  >
                    <span className='break-all'>{value}</span>
                    <X className='size-3.5' aria-hidden />
                  </Button>
                ))}
                <Button
                  type='button'
                  variant='outline'
                  className='rounded-full border-dashed border-primary/50 px-3 text-primary'
                  onClick={() => setPicking(true)}
                  disabled={busy || label.length >= 99}
                >
                  <Plus className='size-4' aria-hidden /> {tr('addTag')}
                </Button>
              </div>
              {label.length > 100 && (
                <p role='alert' className='text-xs text-destructive'>
                  {tr(tags[0].length > 100 ? 'productTagLimit' : 'labelLimit')}
                </p>
              )}
            </div>
            {error === tr('needMedia') && (
              <p role='alert' className='text-destructive'>
                {error}
              </p>
            )}
            <div className={grid}>
              <FilePicker
                kind='media'
                scope={scope}
                files={media}
                onChange={(files) => {
                  setMedia(files);
                  if (files.length && error === tr('needMedia')) setError('');
                }}
                onPending={setPending}
                disabled={!canUpload}
              />
              <FilePicker
                kind='attachment'
                scope={scope}
                files={attachments}
                onChange={setAttachments}
                onPending={setPending}
                disabled={!canUpload}
              />
            </div>
          </section>
          <section className='space-y-3 border-t pt-4'>
            <h3 className='font-semibold'>{tr('locationScope')}</h3>
            <div className='flex flex-wrap items-end gap-2'>
              <label className={fieldStyle + ' basis-full sm:flex-1'}>
                {tr('address')} *
                {/* ui-component-exception: The browser must focus the required company address when its option disappears before publication. See docs/ui/pages/sales-duty.md. */}
                <select
                  name='companyAddrId'
                  className={nativeSelectClass}
                  value={location}
                  required
                  onChange={(e) => setLocation(e.target.value)}
                >
                  <option value=''>{tr('chooseAddress')}</option>
                  {warehouse?.id === 0 && (
                    <option value='0'>{warehouse.name}</option>
                  )}
                  {addresses.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type='button'
                variant='outline'
                disabled={stale}
                onClick={() => setAddAddress(true)}
              >
                {tr('addAddress')}
              </Button>
              {selectedAddress && !fromWarehouse && (
                <Button
                  type='button'
                  variant='ghost'
                  disabled={stale || busy}
                  onClick={() => setRemoveAddress(true)}
                >
                  {tr('removeAddress')}
                </Button>
              )}
            </div>
            <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
              <MapPin className='size-3.5 shrink-0' aria-hidden />
              {fromWarehouse ? (
                <span className='min-w-0 flex-1 break-all'>
                  {tr('warehouseSource')} · {w.name}
                  {!warehouse.id && ' · ' + tr('warehouseSync')}
                  <span className='mt-1 block sm:hidden'>{warehouse.name}</span>
                </span>
              ) : warehouse ? (
                <Button
                  type='button'
                  size='sm'
                  variant='link'
                  onClick={() => setLocation(warehouse.id)}
                >
                  {tr('restoreAddress')}
                </Button>
              ) : (
                <span className='min-w-0 flex-1'>{tr('warehouseMissing')}</span>
              )}
            </div>
            <div className={rowStyle}>
              <label className={rowStyle}>
                <Input
                  className='size-4 shrink-0 cursor-pointer border-0 p-0 accent-primary'
                  type='checkbox'
                  checked={maskPlace}
                  onChange={(e) => setMaskPlace(e.target.checked)}
                  disabled={data.forceAddressMasked}
                />
                {tr('maskPlace')}
              </label>
              <label className={rowStyle}>
                <Input
                  className='size-4 shrink-0 cursor-pointer border-0 p-0 accent-primary'
                  type='checkbox'
                  checked={maskCompany}
                  onChange={(e) => setMaskCompany(e.target.checked)}
                  disabled={data.forceCompanyMasked}
                />
                {tr('maskCompany')}
              </label>
            </div>
            {selectedAddress && (
              <p className='break-all text-xs text-muted-foreground'>
                {tr('visibleAddress')} ·{' '}
                {maskPlace
                  ? selectedAddress.region || tr('regionOnly')
                  : selectedAddress.name}
              </p>
            )}
            {(data.forceAddressMasked ||
              data.forceCompanyMasked ||
              data.forceEnterpriseQuoteOnly) && (
              <p className='text-xs text-muted-foreground'>{tr('forced')}</p>
            )}
            <div className={grid}>
              {select(
                'quoteScope',
                'scope',
                range,
                setRange,
                'q',
                data.forceEnterpriseQuoteOnly,
              )}
              {select('method', 'method', method, setMethod, 'm')}
            </div>
          </section>
          <section className='space-y-4 border-t pt-4' key={historyRevision}>
            <h3 className='font-semibold'>
              {tr('m' + method)} · {tr('terms')}
            </h3>
            <div className={grid}>
              <div className={fieldStyle}>
                <label className={fieldStyle}>
                  {tr('end')} *
                  <Input
                    className='min-w-0 w-full'
                    name='openBidTime'
                    type='datetime-local'
                    min={minEnd}
                    step={60}
                    required
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                  <span className='text-xs text-muted-foreground'>
                    {tr('deadlineHint')}
                  </span>
                </label>
                <div className='flex flex-wrap gap-2'>
                  {[1, 24].map((hours) => (
                    <Button
                      key={hours}
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() =>
                        setEnd(beijingMinute(Date.now() + hours * 3600000))
                      }
                    >
                      {tr(hours === 1 ? 'inOneHour' : 'inOneDay')}
                    </Button>
                  ))}
                </div>
              </div>
              {numeric(
                'minNumber',
                'bidders',
                1,
                9999,
                1,
                history?.minNumber ?? 1,
              )}
            </div>
            {method === '1' && (
              <div className='grid gap-4 sm:grid-cols-3'>
                {numeric(
                  'diPrice',
                  'base',
                  0.01,
                  99999,
                  0.01,
                  history?.diPrice,
                )}
                {numeric(
                  'addPrice',
                  'step',
                  0.01,
                  99999,
                  0.01,
                  history?.addPrice,
                )}
                {numeric(
                  'quoteNumber',
                  'times',
                  1,
                  9999,
                  1,
                  history?.quoteNumber,
                )}
              </div>
            )}
            <div className={grid}>
              {numeric(
                'deposit',
                'deposit',
                0,
                99999,
                0.01,
                history?.deposit ?? 0,
              )}
              {select('invoice', 'invoice', invoice, setInvoice, 'i')}
              {invoice !== '2' && (
                <label className={fieldStyle}>
                  {tr('tax')} *
                  {/* ui-component-exception: Read the selected tax option directly from FormData after a template changes the invoice controls. See docs/ui/pages/sales-duty.md. */}
                  <select
                    name='tax'
                    className={nativeSelectClass}
                    defaultValue={history?.tax || 13}
                  >
                    {[1, 3, 6, 9, 13].map((v) => (
                      <option value={v} key={v}>
                        {v}%
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </section>
          <p className='text-muted-foreground'>
            {tr(method === '0' ? 'hint' : 'auto')}
          </p>
          {error && error !== tr('needMedia') && (
            <p role='alert' className='text-destructive'>
              {error}
            </p>
          )}
          <div className='flex flex-wrap justify-end gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={() => void navigate(back)}
            >
              {tr('cancel')}
            </Button>
            <Button
              type='submit'
              disabled={busy || stale || label.length > 100}
            >
              {tr(
                pending
                  ? 'uploading'
                  : submission.submitting
                    ? 'pending'
                    : 'publish',
              )}
            </Button>
          </div>
        </fieldset>
      </form>
      {picking && (
        <TagPicker
          tags={tags}
          suggestions={suggestions}
          stale={stale}
          close={() => setPicking(false)}
          add={(values) => {
            setExtras(values.slice(1));
            setError('');
          }}
          exclude={setExclude}
        />
      )}
      {toLoad && (
        <ActionConfirmation
          open
          title={tr('applyHistory')}
          description={toLoad.info + ' · ' + tr('historyReset')}
          confirmLabel={tr('applyHistory')}
          onOpenChange={(v) => {
            if (!v) setToLoad(undefined);
          }}
          onConfirm={async () => {
            reset(toLoad);
            return true;
          }}
        />
      )}
      {addAddress && (
        <NewAddress
          scope={scope}
          done={(a) => {
            if (a) {
              setAddresses((prev) => [a, ...prev.filter((x) => x.id !== a.id)]);
              setLocation(a.id);
            }
            setAddAddress(false);
          }}
        />
      )}
      {removeAddress && selectedAddress && (
        <ActionConfirmation
          open
          title={tr('removeAddress')}
          description={selectedAddress.name + ' · ' + tr('removeAddressHint')}
          confirmLabel={tr('removeAddress')}
          destructive
          disabled={stale || busy}
          onOpenChange={(open) => {
            if (!open) setRemoveAddress(false);
          }}
          onConfirm={async () => {
            try {
              await api.request({
                path: path + '/options',
                method: 'POST',
                json: {
                  ...scope,
                  action: 'removeAddress',
                  addressId: selectedAddress.id,
                },
              });
              setAddresses((prev) =>
                prev.filter((a) => a.id !== selectedAddress.id),
              );
              setLocation('');
              setRemoveAddress(false);
              return true;
            } catch {
              toast.show({ type: 'error', title: tr('removeFailed') });
              return false;
            }
          }}
        />
      )}
      {exclude && (
        <ActionConfirmation
          open
          title={tr('exclude')}
          description={exclude + ' · ' + tr('excludeHint')}
          confirmLabel={tr('exclude')}
          destructive
          onOpenChange={(v) => {
            if (!v) setExclude('');
          }}
          onConfirm={async () => {
            try {
              await api.request({
                path: path + '/options',
                method: 'POST',
                json: { ...scope, action: 'excludeLabel', label: exclude },
              });
              setSuggestions((prev) => prev.filter((v) => v !== exclude));
              setExclude('');
              return true;
            } catch {
              toast.show({ type: 'error', title: tr('optionsFailed') });
              return false;
            }
          }}
        />
      )}
    </>
  );
}
