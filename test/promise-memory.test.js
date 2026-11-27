import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildPromptBlock } from '../lib/modules/prompt.js'

describe('promise memory inject', () => {
  it('shows open 约定 in prompt so she can answer', () => {
    const runtime = {
      config: { modules: { prompt: {} } },
      persona: {
        moodLine: () => '【此刻】测试',
        snapshot: () => ({ lastOwnerText: '' }),
      },
      memory: { injectBlock: () => '', stats: () => ({ active: 1 }) },
      promise: {
        injectBlock: () =>
          '【约定·内部】\n- 每天17:30｜每天17:30提醒主人打卡下班\n主人问起约定/几点喊你时按上面答；到点催促只由系统硬闹钟发，禁止你自己再连发。',
      },
      media: { inventoryLine: () => '' },
    }
    const block = buildPromptBlock(runtime)
    assert.match(block, /【约定·内部】/)
    assert.match(block, /打卡下班/)
  })
})
