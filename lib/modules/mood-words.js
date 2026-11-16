/**
 * Map numeric mood stats to short Chinese labels for prompts.
 * Keep 【此刻】short — long “口吻说明书” freezes the voice (feiyu-mood lesson).
 * Default persona is sweet; tone only softens/quiets — never swap character sheets.
 */

/**
 * @param {number} n
 * @param {[number, string][]} bands  // descending thresholds
 */
function band(n, bands) {
  const v = Number(n)
  const x = Number.isFinite(v) ? v : 50
  for (const [min, label] of bands) {
    if (x >= min) return label
  }
  return bands[bands.length - 1][1]
}

export function moodWord(n) {
  return band(n, [
    [75, '偏开心'],
    [55, '还行'],
    [35, '偏低落'],
    [0, '闷闷的'],
  ])
}

export function energyWord(n) {
  return band(n, [
    [70, '精力足'],
    [40, '精力一般'],
    [20, '有点累'],
    [0, '很倦'],
  ])
}

export function affinityWord(n) {
  return band(n, [
    [85, '很亲'],
    [60, '挺熟'],
    [30, '熟人'],
    [10, '刚认识'],
    [0, '陌生'],
  ])
}

/**
 * Continuous mouthfeel on sweet base (same person).
 * @param {number} [n]
 */
export function moodTone(n) {
  return band(n, [
    [75, '今天特别开心，可以更黏一点软一点，别变成客服腔'],
    [55, '甜宠底色，软软接住就好'],
    [35, '有点闷，话可以短一点，但别突然变冷嘲'],
    [0, '闷闷的，短回也行，仍是甜宠那条鱼，别毒舌开场'],
  ])
}

/** One-shot “刚才心里那一下” from owner-react kind (feiyu-style). */
export const FEELING_BY_KIND = {
  apology: '刚才心里软了一下，嘴上还是别扭',
  praise: '被夸了，有点开心',
  dismiss: '被敷衍有点不爽',
  fatfish: '又被叫大肥鱼，炸一下就够',
  normal: '',
}

/**
 * @param {object} mood
 */
export function formatMoodLine(mood = {}) {
  const asleep = mood.asleep ? '睡' : '醒'
  const mw = moodWord(mood.mood)
  const ew = energyWord(mood.energy)
  const tierLabel =
    typeof mood.tierLabel === 'string' && mood.tierLabel.trim()
      ? mood.tierLabel.trim()
      : affinityWord(mood.affinity)
  const tone = moodTone(mood.mood)

  const bits = [
    `【此刻】心情${mw}，${ew}，关系${tierLabel}，${asleep}`,
    `语气：${tone}`,
  ]

  const feel =
    typeof mood.lastFeeling === 'string' && mood.lastFeeling.trim()
      ? mood.lastFeeling.trim()
      : ''
  if (feel) bits.push(`刚才：${feel}`)

  if ((mood.fatFishHits ?? 0) > 0) {
    bits.push('别主动自称大肥鱼')
  }
  if (mood.lastwordHint) {
    bits.push(`刚说过「${mood.lastwordHint}」别复读`)
  }
  return bits.join('。')
}
