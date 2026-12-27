// What the Workers entries return.
import { createApp } from 'hinojs'
import { Bindings, cloudflareQueues, createWorker, durableStores, r2Storage } from 'hinojs/cloudflare'
import { socketObject } from 'hinojs/cloudflare/objects'
import { storage } from 'hinojs/storage'

export const env = Bindings
export const worker = createWorker({} as never)
export class Sockets extends socketObject(worker) {}
export const stores = durableStores({} as never)
export const bucket = r2Storage({} as never)
export const files = storage({ adapter: bucket })
export const queues = cloudflareQueues({}, {} as never)
export const application = createApp()
