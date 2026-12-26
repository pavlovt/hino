import type { ProductService } from './products/products.service.js'

const samples = [
  { sku: 'TEA-GREEN', name: 'Green tea', description: '100 g of leaves', price: 850, stock: 40 },
  { sku: 'TEA-BLACK', name: 'Black tea', description: '100 g of leaves', price: 790, stock: 25 },
  { sku: 'POT-CLAY', name: 'Clay pot', description: 'For three cups', price: 3400, stock: 3 },
]

/** Safe to run twice: the stock of a product that is there already stays as it is. */
export async function seedProducts(products: ProductService) {
  for (const { stock, ...product } of samples) {
    await products.upsert({ ...product, stock }, { target: 'sku', set: product })
  }
  return samples.length
}
