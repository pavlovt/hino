import './polyfill.js'

export {
  App,
  type AppOptions,
  createApp,
  type HealthIndicator,
  type HealthOptions,
  type Mount,
  type MountInfo,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type Plugin,
} from './app.js'
export { ConfigError, type ConfigIssue, type ConfigOptions, createConfig, parseConfig } from './config.js'
export * from './di/index.js'
export * from './http/index.js'
export {
  ConsoleLogger,
  type ConsoleLoggerOptions,
  type LogFields,
  Logger,
  type LoggerLike,
  type LogLevel,
  SilentLogger,
} from './logger.js'
export {
  type AbstractClass,
  type Class,
  createMetaKey,
  getClassMeta,
  getMemberMeta,
  getMembersWith,
  type MemberContext,
  type MetaContext,
  type MetaKey,
  setClassMeta,
  setMemberMeta,
  updateClassMeta,
  updateMemberMeta,
} from './metadata.js'
export type { AroundWork, Work } from './work.js'
