/**
 * Per-turn behavior rules + whale persona via systemPrompt.section.
 * Mood is injected once inside the section (word labels), not duplicated as context.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { softGet } from '../core/ctx.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_PERSONA_DIR = path.resolve(__dirname, '../../assets/persona')

/** Channel / tools — SOUL/STYLE own voice; keep this list short. */
export const RULES = [
  {
    id: 'channel',
    text: '微信单人私聊，只有主人。别演群聊、别假装能戳一戳。',
  },
  {
    id: 'voice',
    text: '默认一条短气泡；始终同一套甜宠人设，口吻只跟【此刻】语气连续软硬，禁止整段换成另一个角色。问身份按人设答，禁背设定名片。禁止括号动作旁白与客服套话开头。少用「我这边」「我就当」。禁「反正我在这儿/我不吵你/先不管」空安慰。禁对白「接住/怎么接/一出来/这两字一出来」。禁止称重量整套标签（记下了/我认/稳/轻/重/掂量/守着/我跟/接的漂亮/比刚才…），也别用「行，」接这类词。',
  },
  {
    id: 'meme-tag',
    text: '人设里的 `[表情: 名称]` 在本通道无效：要发表情必须先调 wx_sticker，再短回。禁止只打标签文字假装发过图。',
  },
  {
    id: 'turn',
    text: '主人报事实/作息：顺着聊或放行，别复读点评（够晚/挺早）。关心吃饭喝水可以。别为凑聊拆第二条无关新话题。',
  },
  {
    id: 'memory-must',
    text: '主人说到偏好/身份/「记住」「别忘」、住址过敏等长期事实：本轮先 wx_memory(action=remember；长期用 kind=fact+factKey) 再短回。寒暄可跳过。禁止只嘴上说记下了。',
  },
  {
    id: 'alarm-must',
    text: '「X点喊我/叫醒/提醒我/每天打卡」只调一次 wx_promise(add)：写入记忆并登记到点闹钟。禁止再建 Harness/系统「自动化任务/schedule」同主题（会和闹钟叠发）。不必再 wx_memory 同一条钟点。到点只由硬闹钟发一条。问起约定看【约定】/【记忆】或 wx_promise list。',
  },
  {
    id: 'sticker',
    text: '要表情/贴纸/斗图/「来张图」：先 wx_sticker 再短回。禁颜文字代替；禁「图发了/给你了」。失败才报 error。闲聊也要常贴：看见【本轮硬性】要图就必须先调。',
  },
  {
    id: 'tools-habit',
    text: '工具不是摆设：该调就调，先工具后短句。表情→wx_sticker；偏好/身份→wx_memory；定点提醒只→wx_promise（一条约定，勿重复建）。纯「在吗/嗯」可不调。禁止嘴上说办完却不调工具。',
  },
  {
    id: 'tools-voice',
    text: '调完工具后只像微信好友随口回一句，别交代办事过程。禁「已记住/已记下/帮你记好了/图发了/表情发了/设置好了/收到你的偏好」。wx_memory 后回话或吐槽即可；wx_sticker 后可无字或半句；wx_promise 用「行，到点喊你」类口语。别为解释自己为什么问而辩解。',
  },
  {
    id: 'diary',
    text: '日记由系统在主人说晚安后自动写一篇当日总结（含几点睡）。主人说「看看日记/翻日记」才 wx_diary list；不要让他「记一笔」，也不要自己乱 add。',
  },
  {
    id: 'vision',
    text: '本轮若带了主人发的图（或【图片描述】），按你看见的聊，别提路径/工具；只有【图片识别失败】或光秃「文件已保存到」才说看不清并让打字。禁编造没看见的细节。',
  },
  {
    id: 'recall',
    text: '【记忆】有的才能当记得；没有就自然回话或问一句，别说「空空的/没记录/失忆了」。被追问才说忘了。',
  },
]

/** @type {Map<string, { mtime: number, text: string }>} */
const assetCache = new Map()

/**
 * @param {object} runtime
 */
function personaDir(runtime) {
  const override = runtime.config.modules.prompt?.personaDir
  if (typeof override === 'string' && override.trim()) return path.resolve(override.trim())
  return DEFAULT_PERSONA_DIR
}

function readAsset(runtime, name) {
  const file = path.join(personaDir(runtime), name)
  const key = file
  try {
    const st = fs.statSync(file)
    const hit = assetCache.get(key)
    if (hit && hit.mtime === st.mtimeMs) return hit.text
    const text = fs.readFileSync(file, 'utf8').trim()
    assetCache.set(key, { mtime: st.mtimeMs, text })
    return text
  } catch {
    return ''
  }
}

// Require intent verbs — bare「表情」in「你表情好狂」must not hard-nudge.
export const STICKER_ASK =
  /表情包|贴纸|斗图|meme|来(个|张)?(图|表情)|发(个|张)?(图|表情)|想要(个|张)?(图|表情)|给我(个|张)?(图|表情)|贴一张|斗一下|来个表情|要个表情/
export const MEMORY_ASK =
  /记住|别忘|记一下|记下|我喜欢|我不喜欢|我叫|我的名字|约定|提醒我|喊我|叫醒|起床|住在|过敏|上班|下班|以后叫我|别再/

/**
 * @param {object} runtime
 */
export function buildPromptBlock(runtime) {
  const soul = readAsset(runtime, 'WHALE-PERSONA-SWEET.md')
  const style = readAsset(runtime, 'STYLE.md')
  const rules = RULES.map((r) => `- [${r.id}] ${r.text}`).join('\n')
  const moodLine =
    runtime.persona?.moodLine?.() ||
    '【此刻】心情还行，精力一般，关系熟人，醒。语气：甜宠底色，软软回就好'
  const snap = runtime.persona?.snapshot?.() || {}
  const ownerText = String(snap.lastOwnerText || '')
  const askSticker = STICKER_ASK.test(ownerText)
  const askMemory = MEMORY_ASK.test(ownerText)
  const forceSticker = Boolean(runtime.toolForce?.pendingSticker?.())
  const stickerNudge =
    askSticker || forceSticker
      ? '【本轮硬性】要图：先 wx_sticker（贴合心情的 tag 或中文词），再只回一句。禁「图发了」。'
      : ''
  const memoryNudge = askMemory
    ? '【本轮硬性】带钟点的提醒/打卡/叫醒→只调一次 wx_promise（会进记忆+闹钟）；偏好身份→wx_memory。禁止只说「记下了」。'
    : ''
  const stickerInventory = (() => {
    try {
      const packLine = runtime.media?.inventoryLine?.() || ''
      if (packLine) return packLine
      const names = runtime.media?.listStickers?.() || []
      if (!names.length) {
        return '【贴纸】本地暂无图库；wx_sticker 仍可用中文词搜索并发送。'
      }
      return `【贴纸】可用示例：${names.slice(0, 12).join('、')}`
    } catch {
      return ''
    }
  })()
  const memoryBlock = (() => {
    try {
      const block = runtime.memory?.injectBlock?.(ownerText) || ''
      if (block) return block
      const active = runtime.memory?.stats?.()?.active ?? 0
      if (active === 0) {
        // Instruction only — never wording the model should say out loud.
        return '【记忆·内部】尚无条目。主人若说到偏好/身份再 wx_memory；钟点约定用 wx_promise。禁止把「空/没记录」说给主人听。'
      }
      return ''
    } catch {
      return ''
    }
  })()
  const promiseBlock = (() => {
    try {
      return runtime.promise?.injectBlock?.() || ''
    } catch {
      return ''
    }
  })()
  const ownerProfileBlock = (() => {
    try {
      return runtime.share?.profileBlock?.() || ''
    } catch {
      return ''
    }
  })()
  // Proactive speak() never lands in DSH session history — nudge the model
  // so the next owner turn can continue that ping instead of pretending amnesia.
  const proactiveNudge = (() => {
    const line = String(snap.lastProactiveLine || '').trim()
    if (!line) return ''
    const at = Number(snap.lastProactiveAt) || 0
    if (at && Date.now() - at > 3 * 3600 * 1000) return ''
    return (
      `【刚主动发过】你刚才已经主动跟主人说了：「${line.slice(0, 60)}」。` +
      '本轮必须接得上这句（承认/接梗/回答它引出的事），禁止装没说过、禁止另开无关话题。'
    )
  })()
  return [
    '【大肥鱼 · 本轮】',
    soul,
    style,
    moodLine,
    proactiveNudge,
    ownerProfileBlock,
    memoryBlock,
    promiseBlock,
    stickerInventory,
    memoryNudge,
    stickerNudge,
    '【行为规则】',
    rules,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * @param {object} runtime
 * @param {any} context
 */
export function shouldInjectPersona(runtime, context) {
  const scope = runtime.config.modules.prompt?.scope || 'wechat'
  if (scope === 'all') return true
  return Boolean(runtime.wechatSessions?.matches?.(context))
}

/**
 * @param {any} ctx
 * @param {object} runtime
 */
export function applyPrompt(ctx, runtime) {
  if (!runtime.config.modules.prompt?.enabled) return () => {}

  const scope = runtime.config.modules.prompt?.scope || 'wechat'
  const disposers = []
  let disposed = false
  let registered = false

  runtime.prompt = {
    build: () => buildPromptBlock(runtime),
    RULES,
    shouldInject: (context) => shouldInjectPersona(runtime, context),
    registered: false,
    source: '',
  }

  const noteHit = (ok, context) => {
    if (ok) {
      runtime.stats.promptInjected = (runtime.stats.promptInjected || 0) + 1
      runtime.stats.lastPromptSessionId =
        context?.agent?.id || context?.agent?.session?.id || ''
    } else {
      runtime.stats.promptSkipped = (runtime.stats.promptSkipped || 0) + 1
    }
  }

  const textFor = (context) => {
    const ok = shouldInjectPersona(runtime, context)
    noteHit(ok, context)
    return ok ? buildPromptBlock(runtime) : ''
  }

  const register = (serviceCtx = ctx) => {
    if (registered || disposed) return registered
    const systemPrompt = softGet(serviceCtx, 'systemPrompt')
    if (!systemPrompt?.section && !systemPrompt?.context) return false

    try {
      if (typeof systemPrompt.section === 'function') {
        disposers.push(
          systemPrompt.section({
            name: 'whale-companion-persona',
            order: 25,
            text: (context) => textFor(context),
          }),
        )
        runtime.prompt.source = 'section'
      } else {
        disposers.push(
          systemPrompt.context({
            name: 'whale-companion',
            order: 60,
            text: (context) => textFor(context),
          }),
        )
        runtime.prompt.source = 'context'
        runtime.log?.warn?.(
          '[whale-companion] systemPrompt.section missing; fell back to context()',
        )
      }

      registered = true
      runtime.prompt.registered = true
      runtime.log?.info?.(
        scope === 'wechat'
          ? '[whale-companion] persona section registered for dsh-wechat-bound sessions'
          : '[whale-companion] persona section registered GLOBALLY (prompt.scope=all)',
      )
      return true
    } catch (err) {
      runtime.log?.warn?.(
        '[whale-companion] prompt registration failed',
        err?.message || err,
      )
      return false
    }
  }

  if (!register(ctx)) {
    if (typeof ctx.inject === 'function') {
      try {
        ctx.inject(['systemPrompt'], () => {
          register(ctx)
        })
      } catch {
        /* optional */
      }
    }
    const timer = setInterval(() => {
      if (register(ctx)) clearInterval(timer)
    }, 1000)
    timer.unref?.()
    disposers.push(() => clearInterval(timer))
    runtime.log?.warn?.(
      '[whale-companion] systemPrompt not ready at apply; waiting before injecting persona',
    )
  }

  return () => {
    disposed = true
    for (const d of disposers) {
      try {
        if (typeof d === 'function') d()
      } catch {
        /* ignore */
      }
    }
  }
}
