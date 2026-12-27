import { error, fail, redirect } from '@sveltejs/kit'
import { refused } from '#lib/gql.ts'
import { addReview, addToCart, productDetails, productReviews } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import { whole } from '#lib/shop/forms.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, params: { slug }, url }) => {
  const { viewer, product } = await productDetails({ fetch }, { slug }).catch(asPage)
  if (!product) error(404, 'There is no such product')

  // The first reviews come with the product. Older ones, or those of some stars, are asked for alone.
  const after = url.searchParams.get('after')
  const stars = ([5, 4, 3, 2] as const).find((n) => String(n) === url.searchParams.get('stars'))
  const other =
    after !== null || stars !== undefined
      ? await productReviews(
          { fetch },
          {
            slug,
            ...(after !== null && { after }),
            ...(stars !== undefined && { minRating: stars }),
          },
        ).catch(asPage)
      : undefined

  return {
    signedIn: viewer !== null,
    product,
    reviews: other ? other.product?.reviews : product.reviews,
    stars,
    older: after !== null,
    added: url.searchParams.has('added'),
    reviewed: url.searchParams.has('reviewed'),
  }
}

export const actions: Actions = {
  add: async ({ fetch, request, params }) => {
    const form = await request.formData()
    const variantId = String(form.get('variantId') ?? '')
    const quantity = String(form.get('quantity') ?? '')
    const typed = { variantId, quantity }
    const count = whole(quantity)
    if (!variantId || count === undefined) {
      const message = variantId ? 'A quantity is a whole number, such as 2' : 'Choose one of the variants'
      return fail(400, { of: 'add', message, issues: [], typed })
    }
    try {
      await addToCart({ fetch }, { variantId, quantity: count })
    } catch (thrown) {
      const { status, refusal } = refused(thrown)
      return fail(status, { ...refusal, of: 'add', typed })
    }
    redirect(303, `/products/${encodeURIComponent(params.slug)}?added=1`)
  },

  review: async ({ fetch, request, params }) => {
    const form = await request.formData()
    const review = {
      rating: String(form.get('rating') ?? ''),
      title: String(form.get('title') ?? ''),
      text: String(form.get('text') ?? ''),
    }
    const input = {
      productId: String(form.get('productId') ?? ''),
      // 0 when none was chosen: the store says what is wrong with it.
      rating: whole(review.rating) ?? 0,
      title: review.title,
      text: review.text,
    }
    try {
      await addReview({ fetch }, { input })
    } catch (thrown) {
      const { status, refusal } = refused(thrown)
      // The session may have ended since the page was opened. A guest has no form to show this in.
      if (status === 401) redirect(303, `/sign-in?next=${encodeURIComponent(`/products/${params.slug}`)}`)
      return fail(status, { ...refusal, of: 'review', review })
    }
    redirect(303, `/products/${encodeURIComponent(params.slug)}?reviewed=1#reviews`)
  },
}
