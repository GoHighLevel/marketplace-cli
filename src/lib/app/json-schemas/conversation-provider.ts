import { CONVERSATION_PROVIDER_TYPES } from '../../conversations-providers/manifest.js'
import {
  RESOURCE_IDENTIFIER_PATTERN,
  booleanValue,
  nonBlankString,
  optionalHttpsUrl,
  requiredHttpsUrl,
  rootSchema,
  stringValue,
  type JsonSchema
} from './builders.js'

const CUSTOM_ONLY_FIELDS = ['alias', 'icon', 'alwaysShow']

const conversationProviderBaseSchema = rootSchema(
  'conversation-provider',
  'HighLevel Conversation Provider',
  {
    id: {
      type: 'string',
      pattern: RESOURCE_IDENTIFIER_PATTERN,
      description: 'Read-only provider id the portal assigns on the first push. Omit it for a new provider.'
    },
    name: nonBlankString({ description: 'Provider name shown in sub-account settings.' }),
    type: nonBlankString({
      description: `Message channel. A new provider must be ${CONVERSATION_PROVIDER_TYPES.join(', ')}. Read-only after creation.`
    }),
    deliveryUrl: requiredHttpsUrl('Public HTTPS URL that receives outbound messages sent through this provider.'),
    isCustom: booleanValue({
      description:
        'True replaces the default channel with a custom provider. Read-only after creation; must be false for Call.'
    }),
    alias: stringValue({ description: 'Custom providers only: name shown in Conversations.' }),
    icon: optionalHttpsUrl('Custom providers only: HTTPS URL of the provider logo.'),
    alwaysShow: booleanValue({
      description:
        'Custom providers only: always show this provider in Conversations, even for contacts without an email or phone.'
    })
  },
  ['name', 'type', 'deliveryUrl', 'isCustom']
)

export const conversationProviderSchema: JsonSchema = {
  ...conversationProviderBaseSchema,
  description: 'One conversation provider file under src/modules/conversations-providers.',
  allOf: [
    {
      if: { properties: { isCustom: { const: false } }, required: ['isCustom'] },
      then: { not: { anyOf: CUSTOM_ONLY_FIELDS.map(field => ({ required: [field] })) } }
    },
    {
      if: { not: { required: ['id'] } },
      then: { properties: { type: { enum: [...CONVERSATION_PROVIDER_TYPES] } } }
    },
    {
      if: { properties: { type: { const: 'Call' } }, required: ['type'], not: { required: ['id'] } },
      then: { properties: { isCustom: { const: false } } }
    }
  ]
}
