// Express as in ../express, without the ETag that it makes of every answer: the others make none.
import type { Services } from '../../shared/run.js'
import { startWith } from '../express/equal.js'

export const start = (services: Services) => startWith(services, false)
