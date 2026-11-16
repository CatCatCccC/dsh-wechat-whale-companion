import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cleanOutbound, hasSplitMarkers, splitBubbles } from '../lib/modules/guard.js'

describe('guard', () => {
  it('drops [[silent]]', () => {
    const r = cleanOutbound('[[silent]]')
    assert.equal(r.drop, true)
    assert.equal(r.reason, 'silent')
  })

  it('strips asides and stage lines', () => {
    const r = cleanOutbound('嗯\n（内心独白）\n我在等他回话')
    assert.equal(r.drop, false)
    assert.equal(r.text, '嗯')
  })

  it('splits wx-next bubbles', () => {
    const parts = splitBubbles('先这样\n---wx-next---\n你呢')
    assert.deepEqual(parts, ['先这样', '你呢'])
  })

  it('splits || persona dual bubbles', () => {
    assert.equal(hasSplitMarkers('？||干嘛'), true)
    assert.equal(hasSplitMarkers('单句没有分隔'), false)
    assert.deepEqual(splitBubbles('？||干嘛 突然打问号'), ['？', '干嘛 突然打问号'])
    assert.deepEqual(splitBubbles('喂，到点了||快起来。'), ['喂，到点了', '快起来。'])
  })

  it('caps bubble count', () => {
    const parts = splitBubbles(
      'a\n---wx-next---\nb\n---wx-next---\nc\n---wx-next---\nd\n---wx-next---\ne',
      { maxBubbles: 3 },
    )
    assert.equal(parts.length, 3)
    assert.equal(parts[2], 'cde')
  })

  it('dedupes consecutive lines', () => {
    const r = cleanOutbound('哈\n哈\n哈')
    assert.equal(r.text, '哈')
  })

  it('scrubs weight-talk stock phrases', () => {
    const r = cleanOutbound('这句话稳')
    assert.equal(r.drop, false)
    assert.equal(r.text, '嗯')
    const r2 = cleanOutbound('行，记下了')
    assert.equal(r2.text, '嗯')
    const r3 = cleanOutbound('行啊 你去，我跟')
    assert.equal(r3.text, '行啊')
    assert.equal(cleanOutbound('稳').text, '嗯')
    assert.equal(cleanOutbound('认你').text, '嗯')
    assert.equal(cleanOutbound('我记住了').text, '嗯')
    assert.equal(cleanOutbound('睡吧，我守着').text, '嗯')
    assert.equal(cleanOutbound('好的已记住了').text, '好的')
    assert.equal(cleanOutbound('帮你记好了').text, '嗯')
  })
})
