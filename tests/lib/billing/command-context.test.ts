import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { validateLocalBillingIntent } from '../../../src/lib/billing/command-context.js'
import { type BillingWorkspace } from '../../../src/lib/billing/workspace.js'

const directories: string[] = []

async function billingWorkspace(): Promise<BillingWorkspace> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-billing-context-'))
  directories.push(directory)
  const app = {
    appId: 'app-1',
    versionId: 'version-1',
    status: 'draft',
    appType: 'standard',
    listing: {
      private: true,
      userTypes: ['Location'],
      isWhiteLabelFriendly: false,
      isAgencyBulkInstallEnabled: false,
      searchKeywords: []
    },
    billing: {
      billingType: 'free' as const,
      isPaidApp: false,
      isFreemium: false,
      externalBilling: false,
      externalBillingUrl: '',
      hasFreeTrial: false,
      freeTrialDuration: null,
      hasUsageBasedPrice: false,
      paymentType: '',
      oneTimePrice: null,
      additionalInfoForBilling: ''
    }
  }
  await fs.writeFile(path.join(directory, 'ghl-app.json'), JSON.stringify(app))
  const subscriptions = {
    schemaVersion: 1 as const,
    appId: 'app-1',
    plans: [
      {
        id: 'plan-1',
        name: 'Legacy plan',
        features: ['Existing feature'],
        paymentTime: 'month' as const,
        paymentType: 'recurring' as const,
        amount: 5,
        locationAmount: 5,
        freePlan: false,
        freeForAgency: false,
        freeForLocation: false
      }
    ]
  }
  const usage = { schemaVersion: 1 as const, appId: 'app-1', meters: [] }
  return {
    directory,
    app,
    subscriptions,
    usage,
    state: {
      schemaVersion: 1,
      appId: 'app-1',
      subscriptionBaseline: structuredClone(subscriptions),
      usageBaseline: structuredClone(usage)
    },
    billingDirectory: path.join(directory, 'src', 'billing'),
    stateFile: path.join(directory, '.ghl', 'billing-state.json')
  }
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true })))
})

describe('billing command context', () => {
  it('does not read conversation provider files unless a new provider meter needs them', async () => {
    const workspace = await billingWorkspace()
    const providers = path.join(workspace.directory, 'src', 'modules', 'conversations-providers')
    await fs.mkdir(providers, { recursive: true })
    await fs.writeFile(path.join(providers, 'broken.json'), '{ not json')
    expect(await validateLocalBillingIntent(workspace)).toEqual([])
  })

  it('keeps existing provider meters valid in a workspace pulled before providers, and asks for a pull only for new ones', async () => {
    const workspace = await billingWorkspace()
    const meter = {
      id: 'meter-1',
      productType: 'conversation_provider' as const,
      productId: 'provider-deleted-long-ago',
      productName: 'Legacy SMS',
      customPriceType: 'fixed' as const,
      usageUnit: 'message',
      direction: 'outbound' as const,
      tiers: [
        { id: 'tier-1', name: 'Messages', minVolume: 0, maxVolume: null, pricePerUnit: 0.01, executionLimitPerCycle: 0 }
      ]
    }
    workspace.usage.meters.push(meter)
    workspace.state.usageBaseline.meters.push(structuredClone(meter))
    expect(await validateLocalBillingIntent(workspace)).toEqual([])

    const { id: _meterId, ...newMeter } = { ...meter, productId: 'provider-2' }
    workspace.usage.meters.push({ ...newMeter, tiers: [{ ...meter.tiers[0], id: undefined }] })
    expect(await validateLocalBillingIntent(workspace)).toContain(
      'New conversation provider meters require synchronized provider state; run `ghl app conversation-providers pull` first.'
    )
  })

  it('accepts unchanged legacy portal plans but applies current rules to local edits', async () => {
    const workspace = await billingWorkspace()

    expect(await validateLocalBillingIntent(workspace)).toEqual([])

    workspace.subscriptions.plans[0].features.push('Local edit')
    expect(await validateLocalBillingIntent(workspace)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/requires the app to target both agencies and sub-accounts/i),
        expect.stringMatching(/billing model is free/i)
      ])
    )
  })
})
