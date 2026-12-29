import type { Choices, EditedProduct } from 'store-documents/admin';
import { issueAt, type Refusal } from 'store-client/client';
import { Field } from '../../components/Field';
import { shop } from 'store-client/shop.rune';
import type { Fields, Row } from './product-form';

type Props = {
  fields: Fields;
  rows: Row[];
  choices: Choices;
  refusal: Refusal | undefined;
  /** The variants that there are, for the supplier's price. Left out for a new product. */
  variants?: EditedProduct['variants'];
};

/**
 * The two parts of the form have a key each: what they show. So a part is made anew when the store has other values for
 * it, and what was typed stays when it has not, as after a refusal or a change of the stock.
 */
export function ProductFields({ fields, rows, choices, refusal, variants }: Props) {
  return (
    <>
      <TextFields key={JSON.stringify(fields)} fields={fields} choices={choices} refusal={refusal} />
      <h2>Variants</h2>
      <VariantFields key={`variants ${JSON.stringify(rows)}`} rows={rows} refusal={refusal} variants={variants} />
    </>
  );
}

function TextFields({ fields, choices, refusal }: Pick<Props, 'fields' | 'choices' | 'refusal'>) {
  const problems = { description: issueAt(refusal, 'description'), categoryId: issueAt(refusal, 'categoryId') };
  return (
    <>
      <Field label="Name" name="name" required defaultValue={fields.name} problem={issueAt(refusal, 'name')} />
      <Field
        label="Slug"
        name="slug"
        required
        hint="The name in the address: small letters, digits and single hyphens."
        defaultValue={fields.slug}
        problem={issueAt(refusal, 'slug')}
      />
      <div className="field">
        <label htmlFor="description">Description</label>
        <textarea id="description" name="description" rows={5} defaultValue={fields.description} />
        {problems.description && <span className="problem">{problems.description}</span>}
      </div>
      <Field
        label="Badge"
        name="badge"
        hint="A word on its card, such as New. Empty for none."
        defaultValue={fields.badge}
        problem={issueAt(refusal, 'badge')}
      />
      <div className="field">
        <label htmlFor="categoryId">Category</label>
        <select id="categoryId" name="categoryId" defaultValue={fields.categoryId}>
          {choices.flatMap((category) => [
            <option key={category.id} value={category.id}>
              {category.name}
            </option>,
            ...category.children.map((child) => (
              <option key={child.id} value={child.id}>
                {category.name} / {child.name}
              </option>
            )),
          ])}
        </select>
        {problems.categoryId && <span className="problem">{problems.categoryId}</span>}
      </div>
      <label className="check">
        <input type="checkbox" name="published" defaultChecked={fields.published} /> Published in the store
      </label>
    </>
  );
}

function VariantFields({ rows, refusal, variants = [] }: Pick<Props, 'rows' | 'refusal' | 'variants'>) {
  const { session } = shop;
  const currency = session.layout.current?.currency ?? '';
  return rows.map((row, i) => {
    const supplierPrice = variants.find(({ id }) => id === row.id)?.supplierPrice;
    return (
      <fieldset key={row.id || i} className="variant">
        <legend>{row.id ? `Variant ${row.sku}` : 'New variant'}</legend>
        <input type="hidden" name={`v.${i}.id`} value={row.id} />
        <Field label="SKU" name={`v.${i}.sku`} defaultValue={row.sku} problem={issueAt(refusal, `variants.${i}.sku`)} />
        <Field
          label={`Price in ${currency}`}
          name={`v.${i}.price`}
          inputMode="decimal"
          defaultValue={row.price}
          problem={issueAt(refusal, `variants.${i}.price`)}
        />
        {row.options.flatMap((option, k) => [
          <Field key={`name ${k}`} label={`Option ${k + 1}`} name={`v.${i}.option.${k}.name`} defaultValue={option.name} />,
          <Field key={`value ${k}`} label={`Value ${k + 1}`} name={`v.${i}.option.${k}.value`} defaultValue={option.value} />,
        ])}
        {supplierPrice != null && <p className="quiet">Supplier price: {session.money(supplierPrice)}</p>}
      </fieldset>
    );
  });
}
