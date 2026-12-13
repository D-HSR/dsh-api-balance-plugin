/**
 * API 余额查看 —— Host 半区（**针对本机账号登录适配** + 全自动刷新）。
 *
 * ── 为什么改数据源 ─────────────────────────────────────────────
 * WSL 原版读 `DEEPSEEK_API_KEY` 并请求 `https://api.deepseek.com/user/balance`。
 * 但本机 DSH 走的是**账号登录**（`deepseek-account-platform`，凭据为
 * `deepseek-account-platform/{device,default}` grant），本地**没有** API key，
 * 所以原版在这里只会返回「凭证未配置」。
 *
 * 本机账号体系自带余额接口（asar: dsh-deepseek-account-platform/README.md）：
 *   getProfile / getBalance → GET /api/v0/users/get_user_summary
 *   宿主投影出 normal_wallets / bonus_wallets 的 currency + balance
 * 对应宿主服务：
 *   ctx.deepseekAccount.getBalance({ version, locale, timezoneOffsetSeconds })
 *   → null | { status:'ready', value:[{currency,balance}], bonusWallets:[{currency,balance}] }
 *        | { status:'failed' }
 *
 * 因此本版默认走**账号服务**（无需任何 key），并保留 API key 路径作为可选回退。
 *
 * ── 自动刷新 ───────────────────────────────────────────────────
 * 宿主后台定时刷新（autoRefreshMs，默认 60 秒）：无论开几个会话/几个徽标，
 * 上游每分钟只被打一次；缓存窗口 cacheMs（默认 10 秒）吸收客户端高频读取；
 * 失败指数退避（上限 maxAutoRefreshMs）；启动即预热；客户端在
 * 挂载/打开面板/切回标签页/窗口聚焦时用 `?refresh=1` 强制取新值。
 *
 * 配置项：source / credentialRef / endpoint / route / timeoutMs / cacheMs /
 *         autoRefreshMs / maxAutoRefreshMs / clientVersion / locale
 *
 * @module @dsh-profile/api-balance
 */

import { credentialRef } from '@deepseek-ai/dsh-credentials'

/** 数据源：auto = 先账号、失败再 API key；account = 只用账号；apikey = 只用 API key。 */
const DEFAULT_SOURCE = 'auto'
/** API key 回退路径的默认凭证引用（本机未配置时该路径自动不可用）。 */
const DEFAULT_CREDENTIAL_REF = 'DEEPSEEK_API_KEY'
/** DeepSeek 官方余额端点（仅 API key 路径使用）。 */
const DEFAULT_ENDPOINT = 'https://api.deepseek.com/user/balance'
/** 精确路由路径。 */
const DEFAULT_ROUTE = '/api/api-balance'
/** 上游请求超时（API key 路径）。 */
const DEFAULT_TIMEOUT_MS = 10000
/** 成功结果缓存时长：客户端高频读取只命中缓存，真实上游由后台定时器负责。 */
const DEFAULT_CACHE_MS = 10000
/** 后台自动刷新周期。设 0 关闭。 */
const DEFAULT_AUTO_REFRESH_MS = 60000
/** 连续失败时退避的上限。 */
const DEFAULT_MAX_AUTO_REFRESH_MS = 180000
/** 账号平台请求需要的客户端元数据。 */
const DEFAULT_CLIENT_VERSION = '0.2.0'
const DEFAULT_LOCALE = 'zh_CN'
/** 单次返回最多上报几个币种账户。 */
const MAX_BALANCES = 8

/** 把任意上游值收敛为有限数字或 null。平台余额是十进制字符串，可能是 0E-16 这种。 */
function toAmount(value) {
  if (typeof value === 'string') {
    if (value.trim() === '') return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : null
}

/** 提取可安全展示的错误文案（可能来自 fetch 或上游响应）。 */
function messageOf(error) {
  if (error === undefined || error === null) return 'unknown error'
  if (typeof error === 'string') return error
  if (typeof error.message === 'string' && error.message !== '') return error.message
  return String(error)
}

/** 写出一个 JSON 响应并结束请求。 */
function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(text))
  res.end(text)
}

/** API key 路径：把 DeepSeek 余额响应规范化成本插件自有的最小结构。 */
function shapeApiKeyPayload(raw) {
  const infos = raw !== null && typeof raw === 'object' && Array.isArray(raw.balance_infos) ? raw.balance_infos : []
  const balances = []
  for (const info of infos) {
    if (balances.length >= MAX_BALANCES) break
    if (info === null || typeof info !== 'object') continue
    balances.push({
      currency: typeof info.currency === 'string' ? info.currency : '',
      totalBalance: toAmount(info.total_balance),
      grantedBalance: toAmount(info.granted_balance),
      toppedUpBalance: toAmount(info.topped_up_balance),
    })
  }
  return { isAvailable: raw !== null && typeof raw === 'object' && raw.is_available === true, balances }
}

/**
 * 账号路径：把 `getBalance` 的 value(充值) / bonusWallets(赠金) 按币种合并。
 * 客户端契约保持不变（totalBalance / grantedBalance / toppedUpBalance）。
 */
function shapeAccountPayload(details) {
  const normal = Array.isArray(details.value) ? details.value : []
  const bonus = Array.isArray(details.bonusWallets) ? details.bonusWallets : []
  /** @type {Map<string, {currency: string, toppedUpBalance: number|null, grantedBalance: number|null}>} */
  const merged = new Map()
  const touch = (currency) => {
    const key = typeof currency === 'string' ? currency : ''
    if (!merged.has(key)) merged.set(key, { currency: key, toppedUpBalance: null, grantedBalance: null })
    return merged.get(key)
  }
  for (const wallet of normal) {
    if (wallet === null || typeof wallet !== 'object') continue
    touch(wallet.currency).toppedUpBalance = toAmount(wallet.balance)
  }
  for (const wallet of bonus) {
    if (wallet === null || typeof wallet !== 'object') continue
    touch(wallet.currency).grantedBalance = toAmount(wallet.balance)
  }
  const balances = []
  for (const entry of merged.values()) {
    if (balances.length >= MAX_BALANCES) break
    const toppedUp = entry.toppedUpBalance === null ? 0 : entry.toppedUpBalance
    const granted = entry.grantedBalance === null ? 0 : entry.grantedBalance
    balances.push({
      currency: entry.currency,
      totalBalance: toppedUp + granted,
      grantedBalance: entry.grantedBalance,
      toppedUpBalance: entry.toppedUpBalance,
    })
  }
  return { isAvailable: balances.length > 0, balances }
}

export const name = 'api-balance'

/**
 * `webServer` 是硬依赖：没有它就没有承载路由的 HTTP 服务。
 * 账号服务与凭证服务都按需软取，缺失时返回可读错误而不是卡住。
 */
export const inject = ['webServer']

/**
 * 插件主体：装配余额读取（带缓存、并发合并与后台自动刷新）并注册路由。
 * @param ctx - Host 根上下文。
 * @param config - 行配置。
 */
export function apply(ctx, config) {
  const settings = config !== null && typeof config === 'object' ? config : {}
  const source = typeof settings.source === 'string' && ['auto', 'account', 'apikey'].includes(settings.source)
    ? settings.source
    : DEFAULT_SOURCE
  const credentialRefName = typeof settings.credentialRef === 'string' && settings.credentialRef !== ''
    ? settings.credentialRef
    : DEFAULT_CREDENTIAL_REF
  const endpoint = typeof settings.endpoint === 'string' && settings.endpoint !== '' ? settings.endpoint : DEFAULT_ENDPOINT
  const route = typeof settings.route === 'string' && settings.route.startsWith('/') ? settings.route : DEFAULT_ROUTE
  const timeoutMs = Number.isFinite(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : DEFAULT_TIMEOUT_MS
  const cacheMs = Number.isFinite(settings.cacheMs) && settings.cacheMs >= 0 ? settings.cacheMs : DEFAULT_CACHE_MS
  const configuredAuto = Number.isFinite(settings.autoRefreshMs) && settings.autoRefreshMs >= 0
    ? settings.autoRefreshMs
    : DEFAULT_AUTO_REFRESH_MS
  const maxAutoRefreshMs = Number.isFinite(settings.maxAutoRefreshMs) && settings.maxAutoRefreshMs > 0
    ? settings.maxAutoRefreshMs
    : DEFAULT_MAX_AUTO_REFRESH_MS
  const clientVersion = typeof settings.clientVersion === 'string' && settings.clientVersion !== ''
    ? settings.clientVersion
    : DEFAULT_CLIENT_VERSION
  const locale = typeof settings.locale === 'string' && settings.locale !== '' ? settings.locale : DEFAULT_LOCALE

  let cached
  let pending
  let timer
  let currentInterval = configuredAuto

  /** 平台账号接口需要的客户端元数据（版本 / UI 语言 / UTC 偏移秒数）。 */
  function clientMetadata() {
    return {
      version: clientVersion,
      locale,
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    }
  }

  /** 走账号服务：无需 API key，用本机已登录的账号 grant。 */
  async function fetchAccountBalance() {
    const account = ctx.get('deepseekAccount')
    if (account === undefined || account === null || typeof account.getBalance !== 'function') {
      return { ok: false, code: 'account-unavailable', message: '账号服务不可用（当前组合未启用 deepseek-account）' }
    }
    let details
    try {
      details = await account.getBalance(clientMetadata())
    } catch (error) {
      return { ok: false, code: 'account-failed', message: messageOf(error) }
    }
    if (details === null || details === undefined) {
      return { ok: false, code: 'account-signed-out', message: '账号未登录' }
    }
    if (details.status === 'failed') {
      return { ok: false, code: 'account-failed', message: '账号余额查询失败（平台返回 failed）' }
    }
    if (details.status !== 'ready') {
      return { ok: false, code: 'account-unknown', message: `账号余额状态未知：${String(details.status)}` }
    }
    const shaped = shapeAccountPayload(details)
    return {
      ok: true,
      source: 'account',
      credentialSource: '账号登录',
      fetchedAt: Date.now(),
      isAvailable: shaped.isAvailable,
      balances: shaped.balances,
    }
  }

  /** 走 API key + 官方余额端点（WSL 原版路径，作为可选回退）。 */
  async function fetchApiKeyBalance() {
    const credentials = ctx.get('credentials')
    if (credentials === undefined) {
      return { ok: false, code: 'credentials-unavailable', message: '凭证服务不可用' }
    }
    let resolved
    try {
      resolved = await credentials.resolve(credentialRef(credentialRefName))
    } catch (error) {
      return { ok: false, code: 'credential-unreadable', message: messageOf(error) }
    }
    if (resolved === undefined || typeof resolved.value !== 'string' || resolved.value === '') {
      return { ok: false, code: 'credential-missing', message: `凭证 ${credentialRefName} 未配置` }
    }
    let response
    try {
      response = await fetch(endpoint, {
        method: 'GET',
        headers: { authorization: `Bearer ${resolved.value}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      return { ok: false, code: 'request-failed', message: messageOf(error) }
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      return {
        ok: false,
        code: `upstream-${response.status}`,
        message: detail === '' ? `上游返回 HTTP ${response.status}` : `上游返回 HTTP ${response.status}：${detail.slice(0, 300)}`,
      }
    }
    let raw
    try {
      raw = await response.json()
    } catch (error) {
      return { ok: false, code: 'bad-payload', message: messageOf(error) }
    }
    const shaped = shapeApiKeyPayload(raw)
    return {
      ok: true,
      source: 'apikey',
      credentialRef: credentialRefName,
      credentialSource: typeof resolved.source === 'string' && resolved.source !== '' ? resolved.source : credentialRefName,
      fetchedAt: Date.now(),
      isAvailable: shaped.isAvailable,
      balances: shaped.balances,
    }
  }

  /** 按 source 配置取一次余额；auto 模式下账号优先、失败回退 API key。 */
  async function fetchBalance() {
    if (source === 'account') return fetchAccountBalance()
    if (source === 'apikey') return fetchApiKeyBalance()
    const fromAccount = await fetchAccountBalance()
    if (fromAccount.ok === true) return fromAccount
    const fromKey = await fetchApiKeyBalance()
    if (fromKey.ok === true) return fromKey
    // 两条路都不通：优先报告账号侧的原因（本机主路径），并带上 key 侧的说明。
    return {
      ...fromAccount,
      fallback: { code: fromKey.code, message: fromKey.message },
    }
  }

  /**
   * 读取余额，`force` 跳过缓存。
   * @param force - true 时忽略缓存（聚焦/切回标签页/打开面板/手动刷新）。
   */
  async function readBalance(force) {
    if (force !== true && cached !== undefined && Date.now() - cached.at < cacheMs) return cached.payload
    if (pending !== undefined) return pending
    pending = fetchBalance()
      .then((payload) => {
        cached = { at: Date.now(), payload }
        return payload
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }

  /** 后台定时刷新：成功复位周期，失败指数退避。 */
  async function tick() {
    const payload = await readBalance(true)
    const next = payload !== null && payload !== undefined && payload.ok === true
      ? configuredAuto
      : Math.min(Math.max(currentInterval, configuredAuto) * 2, maxAutoRefreshMs)
    if (next !== currentInterval) currentInterval = next
    schedule()
  }

  function schedule() {
    if (configuredAuto <= 0) return
    timer = setTimeout(() => {
      timer = undefined
      tick().catch(() => { schedule() })
    }, currentInterval)
    if (typeof timer.unref === 'function') timer.unref()
  }

  /** 路由处理器：只读 GET/HEAD，JSON 输出。 */
  async function handleRoute(req, res) {
    const method = typeof req.method === 'string' ? req.method.toUpperCase() : 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { ok: false, code: 'method-not-allowed', message: '只支持 GET' })
      return
    }
    let force = false
    try {
      const url = new URL(req.url ?? route, 'http://localhost')
      force = url.searchParams.get('refresh') === '1'
    } catch {
      /* 查询串不可解析时按普通读取处理 */
    }
    const payload = await readBalance(force)
    const ageMs = cached !== undefined && cached.payload === payload ? Date.now() - cached.at : 0
    sendJson(res, payload.ok === true ? 200 : 502, {
      ...payload,
      ageMs,
      autoRefreshMs: configuredAuto,
    })
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: route, handler: handleRoute }), 'api-balance: balance route')

  ctx.effect(() => {
    currentInterval = configuredAuto
    readBalance(true).catch(() => {}).finally(() => { schedule() })
    return () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
  }, 'api-balance: auto refresh')
}
