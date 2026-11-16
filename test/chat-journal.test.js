import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatJournalBlock, pushTurn } from '../lib/core/chat-journal.js'
import { buildPromptBlock } from '../lib/modules/prompt.js'

describe('chat journal', () => {
  it('pushes turns newest-first and caps', () => {
    let turns = []
    for (let i = 0; i < 12; i++) {
      turns = pushTurn(turns, { owner: `o${i}`, assistant: `a${i}`, limit: 5 })
    }
    assert.equal(turns.length, 5)
    assert.equal(turns[0].owner, 'o11')
    assert.equal(turns[0].n, 12)
  })

  it('formats inject block', () => {
    const turns = pushTurn([], { owner: '今天好累', assistant: '累了就睡' })
    const block = formatJournalBlock(turns, { maxLines: 8 })
    assert.match(block, /近期对话/)
    assert.match(block, /今天好累/)
    assert.match(block, /累了就睡/)
  })

  it('formats proactive-only turns', () => {
    const turns = pushTurn([], {
      owner: '',
      assistant: '喂 现在几点啦 别考我',
      proactive: true,
    })
    const block = formatJournalBlock(turns, { maxLines: 8 })
    assert.match(block, /你主动发过/)
    assert.match(block, /现在几点啦/)
    assert.doesNotMatch(block, /主人：/)
  })

  it('prompt nudges last proactive line for next turn', () => {
    const runtime = {
      config: { modules: { prompt: { enabled: true } } },
      persona: {
        moodLine: () => '【此刻】测试',
        snapshot: () => ({
          mood: 55,
          lastOwnerText: '现在9点23',
          lastProactiveLine: '喂 现在几点啦 别考我',
          lastProactiveAt: Date.now() - 60_000,
        }),
      },
      memory: { injectBlock: () => '' },
      media: { inventoryLine: () => '', listStickers: () => [] },
    }
    const block = buildPromptBlock(runtime)
    assert.match(block, /【刚主动发过】/)
    assert.match(block, /现在几点啦/)
    assert.match(block, /必须接得上/)
  })
})
