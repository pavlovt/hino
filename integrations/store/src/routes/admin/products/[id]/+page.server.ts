import { error, fail, redirect } from '@sveltejs/kit'
import { GraphqlError, refusalIn } from 'hinojs/client'
import { signInFirst } from '#lib/account/urls.ts'
import { atRows, changedVariants, readForm } from '#lib/admin/product-form.ts'
import { adminRefusal, asAdminPage } from '#lib/admin/refusals.ts'
import { stockAction } from '#lib/admin/stock.ts'
import { adminProduct, removePhoto, saveProduct } from '#lib/operations/index.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, params, url }) => {
  const { categories, admin } = await adminProduct({ fetch }, { id: params.id }).catch(asAdminPage(url))
  if (!admin?.product) error(404, 'No such product')
  return { categories, product: admin.product, done: url.searchParams.get('done') }
}

export const actions: Actions = {
  save: async ({ fetch, params, request, url }) => {
    const values = readForm(await request.formData())
    const sent = changedVariants(values.variants)
    if (sent.issues.length > 0) {
      return fail(422, { message: 'Some of the values are not right', issues: sent.issues, values })
    }
    const { name, slug, description, badge, categoryId, published } = values
    try {
      await saveProduct(
        { fetch },
        {
          id: params.id,
          // Null empties the badge.
          changes: { name, slug, description, badge: badge.trim() || null, categoryId, published },
          variants: sent.variants.length > 0 ? sent.variants : undefined,
        },
      )
    } catch (thrown) {
      const { status, refusal } = adminRefusal(thrown, url)
      // Two mutations: one can be done while the other is refused.
      const failed = thrown instanceof GraphqlError ? thrown.errors.map((fault) => fault.path?.[0]) : []
      const fieldsSaved = !failed.includes('product')
      const variantsSaved = sent.variants.length > 0 && !failed.includes('withVariants')
      const half = fieldsSaved
        ? 'The fields were saved, but the variants were not. '
        : variantsSaved
          ? 'The variants were saved, but the fields were not. '
          : ''
      return fail(status, {
        ...refusal,
        message: half + refusal.message,
        issues: atRows(refusal.issues, sent.at),
        // Saved variants are shown as they are now: a new one sent twice would be refused.
        values: variantsSaved ? { ...values, variants: [] } : values,
      })
    }
    redirect(303, `${url.pathname}?done=saved`)
  },

  stock: stockAction,

  // The route for uploads answers with JSON, so a plain form cannot post to it and come back. The action
  // passes the file on, inside the server.
  photo: async ({ fetch, params, request, url }) => {
    const sent = await request.formData()
    const alt = String(sent.get('alt') ?? '')
    const file = sent.get('photo')
    if (!(file instanceof File) || file.size === 0) {
      return fail(422, { message: 'Choose a PNG or a JPEG picture', issues: [], alt })
    }
    // The route reads the parts in this order.
    const body = new FormData()
    body.set('alt', alt)
    body.set('photo', file)
    const response = await fetch(`/api/products/${encodeURIComponent(params.id)}/photos`, {
      method: 'POST',
      body,
    })
    if (response.status === 401) signInFirst(url.pathname)
    if (!response.ok) {
      const refusal = await refusalIn(response)
      // An answer of 500 is no refusal: what it says is not for the page.
      if (!refusal) return fail(response.status, { message: 'Something went wrong. Try again.', issues: [], alt })
      const { message = 'The photo was not accepted', issues } = refusal
      return fail(response.status, { message, issues, alt })
    }
    redirect(303, `${url.pathname}?done=photo`)
  },

  removePhoto: async ({ fetch, request, url }) => {
    const id = String((await request.formData()).get('photo') ?? '')
    try {
      await removePhoto({ fetch }, { id })
    } catch (thrown) {
      const { status, refusal } = adminRefusal(thrown, url)
      return fail(status, refusal)
    }
    redirect(303, `${url.pathname}?done=removed`)
  },
}
