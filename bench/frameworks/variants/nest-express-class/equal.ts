import type { Services } from '../../shared/run.js'
import { classes } from '../nest/class.js'
import { startWith } from '../nest-express/equal.js'

export const start = (services: Services) => startWith(services, classes)
