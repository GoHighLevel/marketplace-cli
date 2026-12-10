import { hasOptionalBooleanFields, hasOptionalStringFields } from './fields.js'
import { isRecord } from '../response.js'
import type { ConversationProvider } from '../types.js'

function isShowChannel(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (isRecord(value) &&
      (value.fieldType === undefined || typeof value.fieldType === 'string') &&
      (value.fieldKey === undefined || value.fieldKey === null || typeof value.fieldKey === 'string'))
  )
}

export function isConversationProvider(value: unknown): value is ConversationProvider {
  return (
    isRecord(value) &&
    typeof value._id === 'string' &&
    value._id.length > 0 &&
    typeof value.name === 'string' &&
    typeof value.type === 'string' &&
    typeof value.deliveryUrl === 'string' &&
    hasOptionalStringFields(value, ['alias', 'icon'], true) &&
    hasOptionalBooleanFields(value, ['isCustom'], true) &&
    isShowChannel(value.showChannel)
  )
}
