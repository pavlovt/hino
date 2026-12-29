// The form of a product: what it shows, and what it sends read back into the arguments of the mutations. From Hino's store.
import type { EditedProduct } from 'store-documents/admin';
import type { Refusal } from 'store-client/client';

/** A variant as the fields of the form have it: everything is text. */
export interface Row {
  /** Empty for a new one. */
  id: string;
  sku: string;
  price: string;
  options: { name: string; value: string }[];
}

export interface Fields {
  name: string;
  slug: string;
  description: string;
  badge: string;
  categoryId: string;
  published: boolean;
}

const given = ({ name, value }: Row['options'][number]) => name.trim() !== '' || value.trim() !== '';

/** What a row says, to find the rows that were changed. */
const signatureOf = ({ sku, price, options }: Row) =>
  JSON.stringify([sku.trim(), price.trim(), options.filter(given).map((o) => [o.name.trim(), o.value.trim()])]);

/** An empty row, with the names of the options that the other variants have. */
export function emptyRow(names: string[] = []): Row {
  // Two pairs where none is known, such as for a size and a colour.
  const options = (names.length > 0 ? names : ['', '']).map((name) => ({ name, value: '' }));
  return { id: '', sku: '', price: '', options };
}

export const fieldsOf = (product: EditedProduct): Fields => ({
  name: product.name,
  slug: product.slug,
  description: product.description,
  badge: product.badge ?? '',
  categoryId: product.category.id,
  published: product.published,
});

/** A row for each variant, and one for a new variant. */
export function rowsOf(product: EditedProduct): Row[] {
  const rows = product.variants.map(({ id, sku, price, options }) => ({
    id,
    sku,
    price: (price / 100).toFixed(2),
    // One pair more than there is, for a new option.
    options: [...options, ...(options.length < 3 ? [{ name: '', value: '' }] : [])],
  }));
  return [...rows, emptyRow(product.variants[0]?.options.map((option) => option.name))];
}

export function readForm(form: FormData): { fields: Fields; rows: Row[] } {
  const text = (name: string) => String(form.get(name) ?? '').replaceAll('\r\n', '\n');
  const rows: Row[] = [];
  for (let i = 0; form.has(`v.${i}.sku`); i++) {
    const options: Row['options'] = [];
    for (let k = 0; form.has(`v.${i}.option.${k}.name`); k++) {
      options.push({ name: text(`v.${i}.option.${k}.name`), value: text(`v.${i}.option.${k}.value`) });
    }
    rows.push({ id: text(`v.${i}.id`), sku: text(`v.${i}.sku`), price: text(`v.${i}.price`), options });
  }
  return {
    fields: {
      name: text('name'),
      slug: text('slug'),
      description: text('description'),
      badge: text('badge').trim(),
      categoryId: text('categoryId'),
      published: form.has('published'),
    },
    rows,
  };
}

/**
 * The rows to send: new ones with something in them, and those that are not as the form showed them. `atRows` gives the
 * issues of the store, whose paths count what was sent, the paths of the form: `variants.2.sku`, with the row in it.
 */
export function changedVariants(rows: Row[], shown: Row[] = []) {
  const before = new Map(shown.filter(({ id }) => id).map((row) => [row.id, signatureOf(row)]));
  const sent = rows
    .map((row, at) => ({ row, at }))
    .filter(({ row }) =>
      row.id
        ? signatureOf(row) !== before.get(row.id)
        : row.sku.trim() !== '' || row.price.trim() !== '' || row.options.some((o) => o.value.trim() !== ''),
    );
  const amount = /^\s*\d{1,7}([.,]\d{1,2})?\s*$/;
  const issues = sent
    .filter(({ row }) => !amount.test(row.price))
    .map(({ at }) => ({ path: `variants.${at}.price`, message: 'Give a price such as 12.90' }));
  return {
    refusal: issues.length > 0 ? { status: 400, message: 'Some of the values are not right', issues } : undefined,
    variants: sent.map(({ row }) => ({
      ...(row.id && { id: row.id }),
      sku: row.sku,
      price: Math.round(Number(row.price.replace(',', '.')) * 100),
      options: row.options.filter(given),
    })),
    atRows: (refusal: Refusal | undefined): Refusal | undefined =>
      refusal && {
        ...refusal,
        issues: refusal.issues.map(({ path, message }) => ({
          message,
          path: path
            .replace(/^(input|changes)\./, '')
            .replace(/^variants\.(\d+)/, (_, at: string) => `variants.${sent[Number(at)]?.at ?? at}`),
        })),
      },
  };
}
