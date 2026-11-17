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
    const kill = [
      '这句话稳',
      '比之前的都重',
      '我记下了',
      '我记得了',
      '我记住了',
      '这个账我记住了',
      '比之前的都轻',
      '睡吧，我守着',
      '你去，我跟',
      '问别人还是问自己',
      '这句话接的漂亮',
      '行，我认',
      '这句话我不接',
      '这话比那话沉',
      '没接你的那句',
      '比之前的都强',
      '他记得这事',
      '这话我留着',
      '很平',
      '稳',
      '我不拦',
      '我跟',
      '回去睡',
      '你这句话我记着',
      '认你',
      '我不催你',
      '这话是ta告诉你的，还是你自己想明白的',
      '认下来',
      '声音没抖，但比刚才稳',
      '比刚才轻',
      '比刚才重',
      '比刚才平',
      '很直',
      '这话我记下了',
      '这话我收下了',
      '说的比谁都响',
      '认这个',
      '收不回去',
      '认得实',
      '他就是认了',
      '你自己掂量',
      '没接你那句啊',
      '不催',
      '你掂量',
      '行，记下了',
    ]
    for (const p of kill) {
      assert.equal(cleanOutbound(p).text, '嗯', p)
    }
    assert.equal(cleanOutbound('行啊 你去，我跟').text, '行啊')
    assert.equal(cleanOutbound('我认真的').text, '我认真的')
    assert.equal(cleanOutbound('好的已记住了').text, '好的')
    assert.equal(cleanOutbound('帮你记好了').text, '嗯')
  })

  it('scrubs empty companion comfort', () => {
    assert.equal(cleanOutbound('那你就歇着 我不吵你').text, '那你就歇着')
    assert.equal(cleanOutbound('不知道就先不管 反正我在这儿').text, '嗯')
    assert.equal(cleanOutbound('累就歇一下').text, '累就歇一下')
  })

  it('scrubs meta 接住 / 一出来', () => {
    assert.equal(cleanOutbound('你这两字一出来 我都不知道怎么接了').text, '嗯')
    assert.equal(cleanOutbound('这话我接住了').text, '嗯')
    assert.equal(cleanOutbound('嗯那行').text, '嗯那行')
    assert.doesNotMatch(cleanOutbound('歇会儿吧 别硬撑').text, /接住|一出来/)
  })
})
