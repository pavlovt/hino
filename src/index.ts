import './polyfill.js'

export {
  App,
  type AppOptions,
  createApp,
  type HealthIndicator,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type Plugin,
} from './app.js'
export { ConfigError, type ConfigIssue, type ConfigOptions, createConfig, parseConfig } from './config.js'
export * from './di/index.js'
export * from './http/index.js'
export { ConsoleLogger, type LogFields, Logger, type LogLevel, SilentLogger } from './logger.js'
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
