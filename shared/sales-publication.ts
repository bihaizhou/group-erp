import type { WarehouseAddress } from './warehouse-address.js';

export const tagKey = (value: string) =>
  value.trim().normalize('NFKC').toLowerCase();

// Quotation labels use commas as separators. Keep the full product in one label.
export function publicationTags(productName: string, extras: string[]) {
  const product = productName.trim().replace(/[,，]/g, '、');
  const result = [product];
  const seen = new Set([tagKey(product)]);
  for (const value of extras.flatMap((v) => v.split(/[,，]/))) {
    const key = tagKey(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(value.trim());
  }
  return result;
}

export type SalesInvitation = {
  goodsId: string;
  product: string;
  quantity: string;
  unit: string;
  method: string;
  scope: string;
  region: string;
  close: string;
  code: string | null;
  photo: string | null;
};

export type FileKind = 'media' | 'attachment';
export const imageTypes = [
  'bmp',
  'gif',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'tif',
  'tiff',
  'heic',
];
export const videoTypes = ['mp4', 'mov', 'm4v', 'avi', 'rmvb', 'webm'];
export const mediaTypes = [...imageTypes, ...videoTypes];
export const attachmentTypes = [
  ...mediaTypes,
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'rar',
  'zip',
  'gz',
  'bz2',
  '7z',
  'pdf',
  'csv',
  'wps',
  'et',
  'dps',
  'ofd',
];
export function extension(name: string) {
  return name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
}
export const isVideo = (name: string) => videoTypes.includes(extension(name));
export const fileLimit = 50 * 1024 * 1024;
export function beijingMinute(ms: number) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16);
}
export function validMinute(value: string) {
  const stamp = Date.parse(value + ':00+08:00');
  return Number.isFinite(stamp) && beijingMinute(stamp) === value;
}
export type Asset = {
  path: string;
  signature: string;
  name: string;
  url: string;
};
export type PublicationTerms = {
  info: string;
  label: string;
  method: string;
  invoice: string;
  tax: number;
  deposit: string;
  quoteScope: string;
  companyAddrId: number | null;
  addressMasked: boolean;
  companyMasked: boolean;
  minNumber: number;
  openBidTime: string;
  diPrice?: string;
  addPrice?: string;
  quoteNumber?: number;
};
export type Template = PublicationTerms & {
  id: string;
  media: Asset[];
  attachments: Asset[];
};
export type PublicationOptions = {
  roles: { id: number; name: string }[];
  roleId: number;
  addresses: { id: number; name: string; region?: string }[];
  defaultAddressId: number | null;
  warehouseAddress?: WarehouseAddress | null;
  warehouseRevision?: number;
  forceAddressMasked: boolean;
  forceCompanyMasked: boolean;
  forceEnterpriseQuoteOnly: boolean;
  labels: string[];
  history: Template[];
};
