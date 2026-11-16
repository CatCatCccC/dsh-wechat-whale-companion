import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  moodWord,
  energyWord,
  affinityWord,
  formatMoodLine,
  moodTone,
  FEELING_BY_KIND,
} from '../lib/modules/mood-words.js'

describe('mood words', () => {
  it('maps bands', () => {
    assert.equal(moodWord(80), '偏开心')
    assert.equal(moodWord(60), '还行')
    assert.equal(moodWord(40), '偏低落')
    assert.equal(moodWord(20), '闷闷的')
    assert.equal(energyWord(75), '精力足')
    assert.equal(affinityWord(90), '很亲')
  })

  it('moodTone is continuous soft/hard, not a persona swap', () => {
    assert.match(moodTone(80), /软一点/)
    assert.match(moodTone(60), /略软/)
    assert.match(moodTone(40), /别硬甜/)
    assert.match(moodTone(20), /闷闷的/)
    assert.doesNotMatch(moodTone(80), /甜宠版|活人版/)
    assert.doesNotMatch(moodTone(20), /甜宠版|活人版/)
  })

  it('formats low mood with tone, no mode swap', () => {
    const line = formatMoodLine({
      mood: 20,
      energy: 50,
      affinity: 70,
      asleep: false,
      fatFishHits: 2,
      lastwordHint: '在干嘛',
      tierLabel: '损友',
      lastFeeling: FEELING_BY_KIND.dismiss,
    })
    assert.match(line, /心情闷闷的/)
    assert.match(line, /关系损友/)
    assert.match(line, /刚才：被敷衍/)
    assert.match(line, /语气：/)
    assert.match(line, /别主动自称大肥鱼/)
    assert.match(line, /刚说过「在干嘛」/)
    assert.doesNotMatch(line, /本轮模式|甜宠版|活人版|涩涩版/)
  })

  it('formats happy with soft tone, still no second persona', () => {
    const line = formatMoodLine({
      mood: 80,
      energy: 80,
      affinity: 90,
      asleep: false,
      tierLabel: '羁绊',
    })
    assert.match(line, /偏开心/)
    assert.match(line, /羁绊/)
    assert.match(line, /语气：.*软一点/)
    assert.doesNotMatch(line, /刚才：/)
    assert.doesNotMatch(line, /本轮模式|甜宠版|活人版/)
  })
})
