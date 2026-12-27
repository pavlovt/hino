/**
 * Variables for each operation, the largest that its page sends. The check reads them against the types of
 * the variables, and the cost depends on them. An operation without variables, or whose defaults are the
 * largest, has none here.
 *
 * The ids stand for others: `test/operations.test.ts` puts those of the seeded database in their place.
 */
const address = { name: 'Ada Byron', street: 'Vitosha 1', postcode: '1000', city: 'Sofia', country: 'BG' }

export const samples: Record<string, Record<string, unknown>> = {
  Catalogue: {
    category: 'shirts',
    inCategory: true,
    filter: { text: 'linen', minPrice: 1000, maxPrice: null, inStock: true },
    sort: 'PRICE_UP',
    first: 48,
  },
  Suggestions: { text: 'lin' },
  ProductDetails: { slug: 'linen-shirt' },
  ProductReviews: { slug: 'linen-shirt', minRating: 4, first: 20, after: 'cursor' },
  Orders: { status: ['PENDING', 'PAID'] },
  OrderDetails: { id: '1' },
  OrderState: { id: '1' },
  AdminProducts: { text: null, maxStock: 5 },
  AdminProduct: { id: '1', edit: true },
  AdminOrders: { status: ['PAID', 'SHIPPED'], first: 50 },
  AdminOrder: { id: '1' },
  SignUp: { input: { name: 'Ida', email: 'ida@example.com', password: 'correct horse battery' } },
  SignIn: { email: 'ada@example.com', password: 'correct horse battery' },
  AddToCart: { variantId: '1' },
  ChangeCart: {
    changes: [
      { lineId: '1', quantity: 2 },
      { lineId: '2', quantity: 0 },
    ],
  },
  ApplyVoucher: { code: 'SPRING' },
  Checkout: { input: { address, expectedTotal: 4580, paymentToken: 'pays' } },
  PayOrder: { id: '1', paymentToken: 'pays' },
  CancelOrder: { id: '1' },
  AddReview: { input: { productId: '1', rating: 5, title: 'Cool in summer' } },
  CreateProduct: {
    input: {
      name: 'Flax shirt',
      slug: 'flax-shirt',
      categoryId: '1',
      variants: [{ sku: 'FS-M', price: 4580, options: [{ name: 'Size', value: 'M' }] }],
    },
  },
  SaveProduct: {
    id: '1',
    changes: { name: 'Linen shirt', badge: null },
    variants: [{ id: '1', sku: 'LS-M', price: 4380 }],
    withVariants: true,
  },
  RemovePhoto: { id: '1' },
  ChangeStock: { changes: [{ variantId: '1', by: -2 }] },
  ShipOrder: { id: '1' },
  StockChanged: { productId: '1' },
}
