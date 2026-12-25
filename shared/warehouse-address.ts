export const warehouseAddressKeys = [
  'addressProvince',
  'addressCity',
  'addressArea',
  'addressStreet',
] as const;

export type WarehouseAddress = {
  province: string;
  city: string;
  area: string;
  street: string;
};

export function warehouseAddressParts(row: Record<string, unknown>) {
  return warehouseAddressKeys.map((key) => {
    const value = row[key];
    return typeof value === 'string' ? value.trim() : '';
  });
}

export function readWarehouseAddress(
  row: Record<string, unknown>,
): WarehouseAddress | null {
  const [province, city, area, street] = warehouseAddressParts(row);
  return province && city && area && street
    ? { province, city, area, street }
    : null;
}
