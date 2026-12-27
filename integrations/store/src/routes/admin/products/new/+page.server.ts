import { fail, redirect } from '@sveltejs/kit'
import { atRows, changedVariants, emptyRow, readForm, type Values } from '#lib/admin/product-form.ts'
import { adminRefusal, asAdminPage } from '#lib/admin/refusals.ts'
import { adminProduct, createProduct } from '#lib/operations/index.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  // Without an id only the categories are asked for, and `admin`, which refuses who is no admin.
  const { categories } = await adminProduct({ fetch }).catch(asAdminPage(url))
  const empty: Values = {
    name: '',
    slug: '',
    description: '',
    badge: '',
    categoryId: categories[0]?.id ?? '',
    published: false,
    variants: [emptyRow(), emptyRow(), emptyRow()],
  }
  return { categories, empty }
}

export const actions: Actions = {
  default: async ({ fetch, request, url }) => {
    const values = readForm(await request.formData())
    const sent = changedVariants(values.variants)
    if (sent.issues.length > 0) {
      return fail(422, { message: 'Some of the values are not right', issues: sent.issues, values })
    }
    const { name, slug, description, badge, categoryId, published } = values
    let id: string | undefined
    try {
      const answer = await createProduct(
        { fetch },
        {
          input: {
            name,
            slug,
            description,
            badge: badge.trim() || null,
            categoryId,
            published,
            variants: sent.variants,
          },
        },
      )
      id = answer.createProduct?.id
    } catch (thrown) {
      const { status, refusal } = adminRefusal(thrown, url)
      return fail(status, { ...refusal, issues: atRows(refusal.issues, sent.at), values })
    }
    redirect(303, id ? `/admin/products/${id}?done=created` : '/admin')
  },
}
