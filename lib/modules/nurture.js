/**
 * diary / promise / tier / circadian + wx_* tools
 */
import {
  detectOwnerSleepAt,
  draftDiaryWithLlm,
  filterTurnsForDay,
  formatClock,
  isOwnerSleepText,
  shouldWriteDaily,
} from '../core/auto-diary.js'
import { hardAlarmLine } from '../core/proactive-draft.js'
import { parseDueAt } from '../core/parse-due.js'
import { STORE, bootStore, loadStore, saveStore } from '../core/stores.js'
import { registerTool } from '../core/tools.js'
import { affinityWord, moodWord } from './mood-words.js'
import { DEFAULT_TIME_ZONE, hourInTimeZone } from './proactive.js'

/**
 * @param {any} ctx
 * @param {object} runtime
 */
export function applyNurture(ctx, runtime) {
  const mods = runtime.config.modules
  const store = runtime.store
  const disposers = []

  // --- diary (default: after owner 晚安; optional late clock fallback) ---
  if (mods.diary?.enabled) {
    let diary = bootStore(store, STORE.DIARY, {
      entries: [],
      lastWrittenDay: '',
    }).data
    if (!Array.isArray(diary.entries)) diary.entries = []
    const persistDiary = () => saveStore(store, STORE.DIARY, diary, { debounce: true })
    const tz =
      runtime.config.modules.persona?.timeZone ||
      mods.diary?.timeZone ||
      DEFAULT_TIME_ZONE
    /** @type {Promise<any>|null} */
    let writing = null

    runtime.diary = {
      add(text, tags = [], day = '') {
        const entry = {
          at: Date.now(),
          day: day || undefined,
          text: String(text).slice(0, 900),
          tags,
        }
        diary.entries.unshift(entry)
        diary.entries = diary.entries.slice(0, 200)
        persistDiary()
        return diary.entries[0]
      },
      list(n = 10) {
        const lim = Number(n)
        return diary.entries.slice(
          0,
          Number.isFinite(lim) && lim > 0 ? Math.min(50, Math.floor(lim)) : 10,
        )
      },
      clear() {
        diary = { entries: [], lastWrittenDay: '' }
        saveStore(store, STORE.DIARY, diary)
        return { ok: true }
      },
      /**
       * Write a day's diary once (LLM summarize).
       * @param {number} [now]
       * @param {{
       *   reason?: 'goodnight'|'fallback'|'clock'|'retry',
       *   ownerText?: string,
       *   sleepAtMs?: number,
       *   day?: string,
       * }} [opts]
       */
      async writeNow(now = Date.now(), opts = {}) {
        if (writing) return writing
        writing = runtime.diary
          ._writeNowUnlocked(now, opts)
          .finally(() => {
            writing = null
          })
        return writing
      },
      async _writeNowUnlocked(now = Date.now(), opts = {}) {
        const cfg = mods.diary || {}
        if (cfg.auto === false) return { ok: false, skipped: 'disabled' }
        const reason = opts.reason || 'clock'
        const forcedDay = String(opts.day || '').trim()
        const ignoreClock = reason === 'goodnight' || reason === 'retry' || Boolean(forcedDay)
        const writeAt =
          reason === 'fallback' || reason === 'clock'
            ? String(cfg.writeAtFallback || cfg.writeAt || '').trim()
            : ''
        const gate = forcedDay
          ? diary.lastWrittenDay === forcedDay
            ? { ok: false, reason: 'done', day: forcedDay }
            : { ok: true, day: forcedDay }
          : shouldWriteDaily(now, {
              writeAt,
              lastWrittenDay: diary.lastWrittenDay,
              timeZone: tz,
              ignoreClock,
            })
        if (!gate.ok) return { ok: false, skipped: gate.reason, day: gate.day }

        const journal = loadStore(store, STORE.JOURNAL, { turns: [] }).data
        let turns = filterTurnsForDay(journal.turns || [], gate.day, tz)
        const ownerText = String(opts.ownerText || '').trim()
        const sleepAtMs = Number(opts.sleepAtMs) || 0
        if (
          ownerText &&
          !turns.some((t) => String(t.owner || '').trim() === ownerText)
        ) {
          turns = [
            ...turns,
            {
              at: sleepAtMs || now,
              owner: ownerText.slice(0, 120),
              assistant: '',
            },
          ]
        }
        const snap = runtime.persona?.snapshot?.() || {}
        const shareLog = (() => {
          try {
            return runtime.share?.getShareLog?.() || null
          } catch {
            return null
          }
        })()
        const shareHooks =
          shareLog && shareLog.day === gate.day
            ? (shareLog.entries || [])
                .map((e) => e.hook || e.line || '')
                .filter(Boolean)
                .slice(0, 6)
            : []
        const sleepAt =
          (sleepAtMs ? formatClock(sleepAtMs, tz) : '') ||
          detectOwnerSleepAt(turns, tz)
        const moodW = moodWord(snap.mood)
        const affW = affinityWord(snap.affinity)

        let text = ''
        let source = 'none'
        if (cfg.llm === false) {
          return { ok: false, skipped: 'llm_off', day: gate.day, sleepAt }
        }
        const draftOnce = async () =>
          draftDiaryWithLlm({
            ctx: runtime.ctx,
            day: gate.day,
            turns,
            timeZone: tz,
            moodWord: moodW,
            affinityWord: affW,
            shareHooks,
            sleepAt,
            timeoutMs: Number(cfg.llmTimeoutMs) || 20000,
            provider: cfg.llmProvider || undefined,
            model: cfg.llmModel || undefined,
          })
        for (let attempt = 0; attempt < 2 && !text; attempt++) {
          try {
            const drafted = await draftOnce()
            if (drafted?.text) {
              text = drafted.text
              source = drafted.source || 'dsh-llm'
              runtime.stats.diaryDraftRoute = drafted.route || ''
              if (attempt > 0) runtime.stats.diaryDraftRetry = true
            }
          } catch (err) {
            runtime.stats.diaryDraftError = String(err?.message || err).slice(0, 80)
            runtime.log?.warn?.(
              '[whale-companion] diary llm failed',
              runtime.stats.diaryDraftError,
            )
          }
        }
        if (!text) {
          diary.pendingDay = gate.day
          persistDiary()
          runtime.stats.diaryPendingDay = gate.day
          return { ok: false, skipped: 'diary_llm_empty', day: gate.day, sleepAt }
        }

        diary.entries = diary.entries.filter((e) => e.day !== gate.day)
        const entry = runtime.diary.add(text, ['daily'], gate.day)
        diary.lastWrittenDay = gate.day
        diary.pendingDay = ''
        persistDiary()
        runtime.stats.diaryDaily = (runtime.stats.diaryDaily || 0) + 1
        runtime.stats.diarySource = source
        runtime.stats.diarySleepAt = sleepAt || ''
        runtime.stats.diaryTrigger = reason
        runtime.stats.diaryPendingDay = ''
        runtime.share?.notifyDataChanged?.()
        runtime.log?.info?.(
          `[whale-companion] daily diary written for ${gate.day} source=${source} trigger=${reason}` +
            (sleepAt ? ` sleep=${sleepAt}` : ''),
        )
        return { ok: true, entry, source, sleepAt, reason }
      },
      /** Owner 晚安 → write today's diary (once). */
      maybeWriteOnGoodnight(text, opts = {}) {
        const cfg = mods.diary || {}
        const trigger = String(cfg.trigger || 'goodnight')
        if (trigger !== 'goodnight' && trigger !== 'both') {
          return Promise.resolve({ ok: false, skipped: 'trigger_off' })
        }
        if (!isOwnerSleepText(text)) {
          return Promise.resolve({ ok: false, skipped: 'not_goodnight' })
        }
        const now = Number(opts.now) || Date.now()
        return runtime.diary.writeNow(now, {
          reason: 'goodnight',
          ownerText: String(text || '').trim(),
          sleepAtMs: now,
        })
      },
      /** Timer tick: retry pending LLM diary; optional late clock fallback. */
      async tickDaily(now = Date.now()) {
        const cfg = mods.diary || {}
        if (cfg.auto === false) return { ok: false, skipped: 'disabled' }
        const pending = String(diary.pendingDay || '').trim()
        if (pending && diary.lastWrittenDay !== pending) {
          return runtime.diary.writeNow(now, { reason: 'retry', day: pending })
        }
        const trigger = String(cfg.trigger || 'goodnight')
        const fallbackAt = String(cfg.writeAtFallback || cfg.writeAt || '').trim()
        if (trigger === 'goodnight') {
          if (!fallbackAt) return { ok: false, skipped: 'await_goodnight' }
          return runtime.diary.writeNow(now, { reason: 'fallback' })
        }
        if (trigger === 'clock' || trigger === 'both') {
          return runtime.diary.writeNow(now, { reason: 'clock' })
        }
        return { ok: false, skipped: 'unknown_trigger' }
      },
    }
    disposers.push(
      registerTool(
        ctx,
        'wx_diary',
        {
          description:
            '小鲸鱼的日记本（主人说晚安后系统自动写一篇当日总结）。主人要看时用 action=list；一般不要 add。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['add', 'list'] },
              text: { type: 'string' },
              limit: { type: 'number' },
            },
            required: ['action'],
          },
        },
        async (args) => {
          if (args.action === 'list') return { entries: runtime.diary.list(args.limit || 10) }
          if (!args.text) return { error: 'text required' }
          return { ok: true, entry: runtime.diary.add(args.text, ['manual']) }
        },
        {
          onRegistered: (n) => {
            runtime.stats.toolsRegistered = { ...(runtime.stats.toolsRegistered || {}), [n]: true }
          },
        },
      ),
    )
  }

  // --- promise (约定 = 唯一到点任务通道) ---
  if (mods.promise?.enabled) {
    let promises = bootStore(store, STORE.PROMISES, { items: [] }).data
    if (!Array.isArray(promises.items)) promises.items = []
    // Clear stuck claims from older builds that saved _firing:true after fire.
    for (const it of promises.items) {
      if (it && it._firing) {
        delete it._firing
        delete it._firingAt
      }
    }
    saveStore(store, STORE.PROMISES, promises)

    const prunePromises = () => {
      const open = promises.items.filter((i) => !i.done)
      const done = promises.items.filter((i) => i.done).slice(-50)
      promises.items = [...open, ...done]
    }
    const promiseTheme = (text) => {
      const t = String(text || '')
      if (/打卡|下班/.test(t)) return 'punch'
      if (/起床|叫醒|闹钟|醒来|叫早|喊醒/.test(t)) return 'wake'
      if (/睡|晚安/.test(t)) return 'sleep'
      return t.replace(/\s+/g, '').slice(0, 24)
    }
    const sameClock = (a, b) => {
      const da = new Date(Number(a) || 0)
      const db = new Date(Number(b) || 0)
      return da.getUTCHours() === db.getUTCHours() && da.getUTCMinutes() === db.getUTCMinutes()
    }
    const findDup = (body, dueMs) => {
      const theme = promiseTheme(body)
      const daily = /每天|每日|天天/.test(body)
      return promises.items.find((i) => {
        if (i?.done) return false
        if (promiseTheme(i.text) !== theme) return false
        if (Math.abs(Number(i.dueAt) - dueMs) < 3 * 60 * 1000) return true
        if (daily && /每天|每日|天天/.test(String(i.text || '')) && sameClock(i.dueAt, dueMs)) {
          return true
        }
        return false
      })
    }

    const tzOf = () =>
      runtime.config.modules.persona?.timeZone || DEFAULT_TIME_ZONE

    /** Mirror open 约定 into fish-memory so she can answer「我们约了啥」. */
    const rememberPromise = (item) => {
      if (!item || item.done || !runtime.memory?.remember) return
      const tz = tzOf()
      const clock = formatClock(Number(item.dueAt) || Date.now(), tz)
      const theme = promiseTheme(item.text)
      const daily = /每天|每日|天天/.test(String(item.text || ''))
      const body = String(item.text || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80)
      const memText = daily ? `约定：每天${clock} ${body}` : `约定：${clock} ${body}`
      try {
        runtime.memory.remember(memText, {
          kind: 'fact',
          factKey: `主人.约定.${theme}`,
          importance: 0.9,
          tags: ['promise', theme],
        })
      } catch {
        /* ignore */
      }
    }

    runtime.promise = {
      add(text, dueAt, extra = {}) {
        const body = String(text || '').trim().slice(0, 300)
        if (!body) return { error: 'text required' }
        let dueMs = Number(dueAt)
        if (!(Number.isFinite(dueMs) && dueMs > 0)) {
          const parsed = parseDueAt(body, {
            timeZone: tzOf(),
          })
          if (parsed?.dueAt) dueMs = parsed.dueAt
        }
        if (Number.isFinite(dueMs) && dueMs > 0 && dueMs < 1e12) dueMs *= 1000
        if (!(Number.isFinite(dueMs) && dueMs > Date.now() - 60_000)) {
          return { error: 'dueAt required or unparseable time in text' }
        }
        const dup = findDup(body, dueMs)
        if (dup) {
          runtime.stats.promiseDedup = (runtime.stats.promiseDedup || 0) + 1
          rememberPromise(dup)
          return { ...dup, deduped: true }
        }
        const item = {
          id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          text: body,
          dueAt: dueMs,
          done: false,
          ...extra,
        }
        promises.items.push(item)
        prunePromises()
        saveStore(store, STORE.PROMISES, promises)
        rememberPromise(item)
        return item
      },
      /** Code fallback when owner asks for an alarm but model skipped the tool. */
      maybeAutoFromOwner(text) {
        const parsed = parseDueAt(text, {
          timeZone: tzOf(),
        })
        if (!parsed?.dueAt) return { ok: false, skipped: 'unparseable' }
        const item = runtime.promise.add(String(text).trim().slice(0, 300), parsed.dueAt, {
          auto: true,
        })
        if (item?.error) return { ok: false, error: item.error }
        if (item?.deduped) return { ok: true, item, label: parsed.label, deduped: true }
        runtime.stats.promiseAuto = (runtime.stats.promiseAuto || 0) + 1
        return { ok: true, item, label: parsed.label }
      },
      due(now = Date.now()) {
        return promises.items.filter((i) => !i.done && i.dueAt <= now)
      },
      list() {
        return promises.items
          .filter((i) => !i.done)
          .slice()
          .sort((a, b) => Number(a.dueAt) - Number(b.dueAt))
      },
      /** Prompt inject — open 约定 with local clock. */
      injectBlock() {
        const open = runtime.promise.list()
        if (!open.length) return ''
        const tz = tzOf()
        const lines = open.slice(0, 6).map((i) => {
          const clock = formatClock(Number(i.dueAt) || Date.now(), tz)
          const daily = /每天|每日|天天/.test(String(i.text || ''))
          const when = daily ? `每天${clock}` : clock
          return `- ${when}｜${String(i.text || '').slice(0, 48)}`
        })
        return (
          '【约定·内部】\n' +
          lines.join('\n') +
          '\n主人问起约定/几点喊你时按上面答；到点催促只由系统硬闹钟发，禁止你自己再连发。'
        )
      },
      complete(id) {
        const it = promises.items.find((i) => i.id === id)
        if (!it) return null
        // Daily reminders: roll to next day same clock instead of dying after one fire.
        if (/每天|每日|天天/.test(String(it.text || ''))) {
          let next = Number(it.dueAt) || Date.now()
          const dayMs = 24 * 3600 * 1000
          next += dayMs
          while (next <= Date.now() + 60_000) next += dayMs
          it.dueAt = next
          it.done = false
          rememberPromise(it)
        } else {
          it.done = true
        }
        delete it._firing
        delete it._firingAt
        it.lastFiredAt = Date.now()
        prunePromises()
        saveStore(store, STORE.PROMISES, promises)
        return it
      },
      clear() {
        promises = { items: [] }
        saveStore(store, STORE.PROMISES, promises)
        return { ok: true }
      },
    }

    // Memory module boots after nurture — defer backfill one tick.
    const backfill = setTimeout(() => {
      for (const it of promises.items) {
        if (!it?.done) rememberPromise(it)
      }
    }, 0)
    backfill.unref?.()
    disposers.push(() => clearTimeout(backfill))

    disposers.push(
      registerTool(
        ctx,
        'wx_promise',
        {
          description:
            '记下约定/闹钟：写入记忆供问起时回答，并登记到点任务（系统到点只发一条）。' +
            'action=add；优先 dueAt=Unix毫秒，也可 text 写「明天8点喊我」。' +
            'action=list 查看未完成约定。同主题同时段会复用。只口头说记下了不算数。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['add', 'due', 'list', 'complete'] },
              text: { type: 'string' },
              dueAt: {
                type: 'number',
                description: '到期 Unix 毫秒；也可用 text 里的自然语言时间',
              },
              id: { type: 'string' },
            },
            required: ['action'],
          },
        },
        async (args) => {
          if (args.action === 'add') {
            const r = runtime.promise.add(args.text, args.dueAt)
            if (r?.error) return { ok: false, error: r.error }
            return { ok: true, item: r, deduped: Boolean(r?.deduped) }
          }
          if (args.action === 'due') return { items: runtime.promise.due() }
          if (args.action === 'list') return { items: runtime.promise.list() }
          if (args.action === 'complete') {
            const item = runtime.promise.complete(args.id)
            return item ? { ok: true, item } : { ok: false, error: 'promise not found' }
          }
          return { error: 'unknown action' }
        },
        {
          onRegistered: (n) => {
            runtime.stats.toolsRegistered = { ...(runtime.stats.toolsRegistered || {}), [n]: true }
          },
        },
      ),
    )

    // Hard alarm: one fixed bubble, no LLM (LLM was multi-firing near-dup 打卡 lines).
    /** @type {Promise<void>|null} */
    let alarmRunning = null
    const FIRE_STALE_MS = 5 * 60 * 1000
    const tick = setInterval(() => {
      if (alarmRunning) return
      alarmRunning = (async () => {
        const due = runtime.promise?.due?.() || []
        if (!due.length || typeof runtime.speak !== 'function') return
        const item = due[0]
        const to = runtime.owner?.id || ''
        // Don't push a reminder before a WeChat peer is bound: the tool falls
        // back to the first known user and could message a stranger.
        if (!to) return
        const firingAt = Number(item._firingAt) || 0
        if (item._firing && firingAt && Date.now() - firingAt < FIRE_STALE_MS) return
        item._firing = true
        item._firingAt = Date.now()
        saveStore(store, STORE.PROMISES, promises)
        try {
          runtime.wechatSessions?.refresh?.()
          const bound = runtime.wechatSessions?.list?.()?.[0]
          const line = hardAlarmLine(item)
          const sendOpts = {
            to,
            agentId: bound?.sessionId || undefined,
            proactive: true,
          }
          const sent = await runtime.speak(line, sendOpts)
          // clock-dedup = another path already nagged this theme — still complete once.
          if (sent?.skipped === 'clock-dedup') {
            runtime.persona?.setAsleep?.(false)
            runtime.promise.complete(item.id)
            runtime.stats.promiseSent = (runtime.stats.promiseSent || 0) + 1
            runtime.stats.promiseLineSource = 'clock_dedup'
            return
          }
          if (!(sent?.sent > 0)) {
            throw new Error(sent?.reason || sent?.skipped || 'speak sent 0')
          }
          runtime.persona?.setAsleep?.(false)
          runtime.promise.complete(item.id)
          runtime.stats.promiseSent = (runtime.stats.promiseSent || 0) + 1
          runtime.stats.promiseLineSource = 'hard_alarm'
        } catch {
          item.dueAt = Date.now() + 30 * 60 * 1000
          item._firing = false
          delete item._firingAt
          saveStore(store, STORE.PROMISES, promises)
          runtime.stats.promiseSendFail = (runtime.stats.promiseSendFail || 0) + 1
        }
      })().finally(() => {
        alarmRunning = null
      })
    }, 60 * 1000)
    tick.unref?.()
    disposers.push(() => clearInterval(tick))
  }

  // --- tier (affinity stages) ---
  if (mods.tier?.enabled) {
    runtime.tier = {
      stage() {
        const a = runtime.persona?.snapshot?.()?.affinity ?? 0
        if (a < 10) return { id: 'stranger', label: '刚认识' }
        if (a < 30) return { id: 'acquaintance', label: '熟人' }
        if (a < 60) return { id: 'friend', label: '损友' }
        if (a < 85) return { id: 'close', label: '很熟' }
        return { id: 'bond', label: '羁绊' }
      },
    }
  }

  // --- circadian ---
  if (mods.circadian?.enabled) {
    let circ = bootStore(store, STORE.CIRCADIAN, { buckets: Array(24).fill(0) }).data
    if (!Array.isArray(circ.buckets) || circ.buckets.length !== 24) {
      circ.buckets = Array(24).fill(0)
      saveStore(store, STORE.CIRCADIAN, circ)
    }
    const tz =
      typeof mods.persona?.timeZone === 'string' && mods.persona.timeZone.trim()
        ? mods.persona.timeZone.trim()
        : DEFAULT_TIME_ZONE
    runtime.circadian = {
      touch(at = Date.now()) {
        const ms = Number(at)
        if (!Number.isFinite(ms) || ms <= 0) return
        const h = hourInTimeZone(ms, tz)
        circ.buckets[h] = (circ.buckets[h] || 0) + 1
        saveStore(store, STORE.CIRCADIAN, circ, { debounce: true })
      },
      /** Only hours with real activity — empty buckets must not gate proactive. */
      activeHours() {
        return circ.buckets
          .map((c, h) => ({ h, c }))
          .filter((x) => x.c > 0)
          .sort((a, b) => b.c - a.c)
          .slice(0, 5)
          .map((x) => x.h)
      },
      reset() {
        circ = { buckets: Array(24).fill(0) }
        saveStore(store, STORE.CIRCADIAN, circ)
        return { ok: true }
      },
    }
  }

  return () => {
    for (const d of disposers) {
      try {
        typeof d === 'function' && d()
      } catch {
        /* ignore */
      }
    }
  }
}
