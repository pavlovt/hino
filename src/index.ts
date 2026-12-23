import './polyfill.js'

export * from './di/index.js'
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
