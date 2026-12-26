import type { Services } from '../../shared/run.js'
import { classes } from '../nest/class.js'
import { startWith } from '../nest-fastify/equal.js'

export const start = (services: Services) => startWith(services, classes)
