/**
 * Outbound guard: [[silent]], strip asides, drop stage directions / repeats,
 * scrub RP「称重量」话术. Used by speak() and dsh-wechat Bridge.sendReply patch.
 */

const SILENT = /\[\s*\[?\s*silent\s*\]?\s*\]/gi
const ASIDE_LINE = /^\s*[（(].+[）)]\s*$/
const STAGE = /(我在等他回话|我已经发了一句|该命令仅管理员|⏳\s*排队|回合进度|正在思考中…)/
const META_AI = /^(作为\s*AI|我是(一个)?(语言模型|人工智能)|有什么可以帮您)/
/** 「称重量」copypasta — scrub substrings (order: longer first). */
const WEIGHT_TALK = new RegExp(
  [
    '这话是.{1,6}告诉你的[，,]?还是你自己想明白的',
    '声音没抖[，,]?但?比刚才稳',
    '什么心思都写着',
    '问别人还是问自己',
    '这句话接的漂亮',
    '这句话我不接',
    '这句话稳',
    '比之前的都[重轻强]',
    '比刚才[轻重平稳]',
    '这个账我记住了',
    '睡吧[，,\\s]*我守着',
    '你去[，,\\s]*我跟',
    '没接你的\\S{0,16}',
    '没接你那?句\\S{0,16}',
    '这[活话]我留着',
    '我不拦',
    '我不催你',
    '你这句话我记着',
    '这话我[收记]下了',
    '说的比谁都响',
    '认得实',
    '你自己掂量',
    '你掂量',
    '收不回去',
    '认下来',
    '行[，,\\s]*记下了',
    '行[，,\\s]*我认了?',
    '我记下了',
    '我记得了',
    '我记住了',
    '他记得这事',
    '我认了',
    '我认(?![真识得道可同])',
    '\\S{0,8}就是认了',
    // xx比xx沉/重/稳/轻 — only when 话/句/声 in the left side
    '(?:这?句(?:话)?|这话|声音)[^，。\\n]{0,8}比[^，。\\n]{0,8}[沉重稳轻]',
  ].join('|'),
  'g',
)
/** Tool-ack 客服腔 — scrub after memory/sticker/promise turns. */
const TOOL_ACK_AI =
  /已记住了?|已经记住了?|帮你记好了|帮你记下了|偏好我记下了|图发了|表情发了|贴纸发了|已经发给你了|设置好了|闹钟设好了|提醒设好了|收到你的偏好|我把这事记下来了/g
/** Empty companion comfort — scrub AI-therapy closers. */
const COMFORT_AI = new RegExp(
  [
    '反正我在这[儿里]?',
    '我在这[儿里]?陪着?',
    '有我在就行',
    '我不吵你',
    '不知道就先不管',
    '这两字一出来',
    '这话一出来',
    '这句话一出来',
    '都不知道怎么接',
    '不知道怎么接',
    '怎么接了',
    '接住',
  ].join('|'),
  'g',
)
/** Whole-bubble tags that are only meme voice when alone. */
const WEIGHT_WHOLE =
  /^(稳|很平|很直|不催|我跟|我认|我认了|认你|认这个|认下来|回去睡|行[，,]?我认|.*就是认了)$/
const MAX_BUBBLES = 4
/** LangBot / 活人版 dual-bubble marker (also ---wx-next--- / [[next]]) */
const PIPE_SPLIT = /\s*\|\|\s*/

/**
 * @param {string} text
 * @returns {{ drop: boolean, text: string, reason?: string }}
 */
export function cleanOutbound(text) {
  if (text == null) return { drop: true, text: '', reason: 'null' }
  const original = String(text)
  const stripSilent = () => original.replace(new RegExp(SILENT.source, 'gi'), '').trim()
  const strippedSilent = stripSilent()
  if (!strippedSilent && new RegExp(SILENT.source, 'i').test(original)) {
    return { drop: true, text: '', reason: 'silent' }
  }
  let s = strippedSilent

  const lines = s.split(/\r?\n/)
  const kept = []
  for (const line of lines) {
    if (ASIDE_LINE.test(line)) continue
    if (STAGE.test(line)) continue
    if (META_AI.test(line.trim())) continue
    kept.push(line)
  }

  // Drop near-duplicate consecutive lines (model repeat)
  const dedup = []
  for (const line of kept) {
    const t = line.trim()
    if (!t) continue
    if (dedup.length && dedup[dedup.length - 1] === t) continue
    dedup.push(t)
  }
  s = dedup.join('\n').trim()

  {
    let comfortHit = false
    const scrubbed = s
      .replace(WEIGHT_TALK, '')
      .replace(TOOL_ACK_AI, '')
      .replace(COMFORT_AI, () => {
        comfortHit = true
        return ''
      })
    if (scrubbed !== s) {
      s =
        scrubbed
          .replace(/\s*\|\|\s*/g, ' ')
          .replace(/\n?\s*---wx-next---\s*\n?/g, ' ')
          .replace(/\[\[next\]\]/gi, ' ')
          .replace(/[，,\s]{2,}/g, ' ')
          .replace(/^[，,\s]+|[，,\s]+$/g, '')
          .trim() || '嗯'
      // Scrub leftovers like「你 我了」「这话我了」are not real chat — collapse.
      if (/^(行|好|嗯|哦|他|她|你|我)$/.test(s)) s = '嗯'
      else if (/^[你我他她了啊呀吧呢的这话说\s]+$/.test(s)) s = '嗯'
      else if (comfortHit && [...s.replace(/\s/g, '')].length <= 4) s = '嗯'
    }
  }
  if (WEIGHT_WHOLE.test(s.trim())) s = '嗯'

  if (!s) return { drop: true, text: '', reason: 'empty-after-clean' }
  return { drop: false, text: s }
}

/**
 * Whether outbound text asks for multi-bubble delivery.
 * @param {string} text
 */
export function hasSplitMarkers(text) {
  const raw = String(text || '')
  if (!raw) return false
  if (raw.includes('---wx-next---')) return true
  if (/\[\[next\]\]/i.test(raw)) return true
  // Persona STYLE / WHALE-PERSONA use `||` between short WeChat bubbles
  if (PIPE_SPLIT.test(raw) && raw.split(PIPE_SPLIT).filter((p) => p.trim()).length > 1) {
    return true
  }
  return false
}

/**
 * Split into bubbles; cap count to avoid WeChat spam.
 * @param {string} text
 * @param {{ maxBubbles?: number }} [opts]
 */
export function splitBubbles(text, opts = {}) {
  const max = opts.maxBubbles ?? MAX_BUBBLES
  const cleaned = cleanOutbound(text)
  if (cleaned.drop) return []
  const raw = cleaned.text
  let parts
  if (raw.includes('---wx-next---')) {
    parts = raw
      .split(/\n?\s*---wx-next---\s*\n?/)
      .map((p) => p.trim())
      .filter(Boolean)
  } else if (raw.includes('[[next]]')) {
    parts = raw
      .split(/\[\[next\]\]/i)
      .map((p) => p.trim())
      .filter(Boolean)
  } else if (PIPE_SPLIT.test(raw)) {
    parts = raw
      .split(PIPE_SPLIT)
      .map((p) => p.trim())
      .filter(Boolean)
  } else {
    // Auto-split only for short oral replies (avoid shredding long task answers)
    const sentenceParts = raw.match(/[^。！？!~…]+[。！？!~…]?/g)
    if (sentenceParts && sentenceParts.length > 1 && raw.length <= 80) {
      parts = sentenceParts.map((p) => p.trim()).filter(Boolean)
    } else {
      parts = [raw]
    }
  }
  if (parts.length <= 1) return parts.length ? parts : []
  if (parts.length <= max) return parts
  // Merge overflow into last bubble
  const head = parts.slice(0, max - 1)
  const tail = parts.slice(max - 1).join('')
  return [...head, tail]
}

/**
 * @param {any} ctx
 * @param {object} runtime
 */
export function applyGuard(_ctx, runtime) {
  const { config, stats } = runtime
  if (!config.modules.guard?.enabled) return () => {}

  runtime.guard = {
    cleanOutbound,
    splitBubbles,
    hasSplitMarkers,
    filterSend(text) {
      const r = cleanOutbound(text)
      if (r.drop) {
        stats.guardDropped = (stats.guardDropped || 0) + 1
        stats.lastGuardReason = r.reason
      }
      return r
    },
  }

  return () => {}
}
