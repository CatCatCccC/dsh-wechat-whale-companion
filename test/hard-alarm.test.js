import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { hardAlarmLine, isWakePromise, alarmFallbackLine } from '../lib/core/proactive-draft.js'

describe('hard alarm lines', () => {
  it('does not treat 提醒 as wake', () => {
    assert.equal(isWakePromise('每天下午五点半提醒打卡下班'), false)
    assert.equal(isWakePromise('七点闹钟叫醒'), true)
  })

  it('one bubble, no pipe split', () => {
    assert.equal(hardAlarmLine({ text: '每天下午五点半提醒打卡' }), '五点半了，打卡走人')
    assert.equal(hardAlarmLine({ text: '每天23点该睡了' }), '该睡了')
    assert.equal(hardAlarmLine({ text: '七点闹钟叫醒' }), '到点了，起来')
    assert.equal(alarmFallbackLine({ text: '七点闹钟叫醒' }).includes('||'), false)
  })
})
