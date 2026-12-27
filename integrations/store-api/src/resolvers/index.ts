import { AccountResolvers, ViewerResolvers } from './account.js'
import { AdminResolvers } from './admin.js'
import {
  CatalogueResolvers,
  CategoryResolvers,
  ProductResolvers,
  ReviewResolvers,
  VariantResolvers,
} from './catalogue.js'
import { CartResolvers, CheckoutResolvers, OrderItemResolvers } from './orders.js'
import { StockResolvers } from './stock.js'

export const resolvers = [
  AccountResolvers,
  AdminResolvers,
  CartResolvers,
  CatalogueResolvers,
  CategoryResolvers,
  CheckoutResolvers,
  OrderItemResolvers,
  ProductResolvers,
  ReviewResolvers,
  StockResolvers,
  VariantResolvers,
  ViewerResolvers,
]
