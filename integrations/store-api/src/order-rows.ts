// The tables of the orders, for the services that write them. No rules are here.
import { Injectable } from 'hinojs'
import { Repository } from './database.js'

@Injectable()
export class Orders extends Repository('orders') {}
@Injectable()
export class OrderItems extends Repository('orderItems') {}
@Injectable()
export class OrderEvents extends Repository('orderEvents', { key: ['orderId', 'status'] }) {}
