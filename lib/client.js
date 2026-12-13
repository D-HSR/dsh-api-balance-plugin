// API 余额查看 —— Client bundle（手写，__ModuleLoader__ 格式）。0.2.x 移植版 + 全自动刷新。
//
// 位置：`conversation.session.header.utilities`（会话头部右侧工具区，
// 与「在应用中打开」「后台任务」同排），order -20 使其排在该组最左侧、
// 最容易被看到。余额本体来自宿主半区的精确路由 `GET /api/api-balance`。
//
// ── 与 WSL 原版的差异（自动刷新）────────────────────────────────
// 原版：每 5 分钟拉一次；打开面板走宿主 30 秒缓存；只有点「刷新」才带 ?refresh=1。
// 结果就是模型跑完一轮后余额长时间停在旧值，用户得手动刷新。
// 本版：宿主负责真正的新鲜度（默认每 60 秒自动刷新一次上游），客户端只负责
//       "尽快看到"——常驻轮询读宿主缓存（很便宜），并在这些时机强制取新值：
//         · 组件挂载时
//         · 打开面板时（open 变化即重新触发）
//         · 从后台切回 / 窗口重新聚焦时
//      面板打开时轮询加密到 5 秒，并显示"更新于 … · N 秒前 · 每 60 秒自动更新"。
//      「刷新」按钮保留，但正常情况下不再需要它。
//
// 这里只用平台种子模块 `react`，不依赖任何宿主包，因此无需 dsh.client.inject。
window.__ModuleLoader__.load({
  id: '@dsh-profile/api-balance',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    var react = require('react');

    /** 宿主半区暴露的余额端点。 */
    var ENDPOINT = '/api/api-balance';
    /** 常驻轮询间隔：只读宿主缓存（真实上游由宿主后台定时器负责）。 */
    var POLL_MS = 15000;
    /** 面板打开时的轮询间隔：看得见的数字更新得更勤。 */
    var POLL_OPEN_MS = 5000;
    /** 强制刷新（绕过缓存）的最小间隔，防止聚焦抖动打爆上游。 */
    var FORCE_MIN_MS = 5000;
    /** 展示用时钟刷新间隔（"N 秒前"要跟着走）。 */
    var CLOCK_MS = 5000;

    var STYLE_ID = 'dsh-api-balance-style';

    var CSS = [
      '.dsh-api-balance{position:relative;display:inline-flex;align-items:center}',
      '.dsh-api-balance__trigger{display:inline-flex;align-items:center;gap:6px;min-height:28px;max-width:220px;padding:3px 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#666);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;cursor:pointer;white-space:nowrap}',
      '.dsh-api-balance__trigger:hover,.dsh-api-balance__trigger:focus-visible{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,#222)}',
      '.dsh-api-balance__dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#999)}',
      '.dsh-api-balance__trigger--ok .dsh-api-balance__dot{background:var(--dsw-alias-state-success-primary,#2ea043)}',
      '.dsh-api-balance__trigger--warn .dsh-api-balance__dot{background:var(--dsw-alias-state-warning-primary,#d29922)}',
      '.dsh-api-balance__trigger--error .dsh-api-balance__dot{background:var(--dsw-alias-state-error-primary,#d33)}',
      '.dsh-api-balance__trigger--error{color:var(--dsw-alias-state-error-primary,#d33)}',
      '.dsh-api-balance__dot--live{animation:dsh-api-balance-pulse 1s ease-in-out infinite}',
      '@keyframes dsh-api-balance-pulse{0%,100%{opacity:1}50%{opacity:.25}}',
      '.dsh-api-balance__value{font-weight:600}',
      '.dsh-api-balance__panel{position:absolute;top:calc(100% + 6px);right:0;z-index:120;box-sizing:border-box;width:264px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.3));border-radius:14px;background:var(--dsw-specific-menu,var(--dsw-alias-bg-overlay,#fff));box-shadow:var(--dsw-elevation-prominent,0 8px 28px rgba(0,0,0,.22));color:var(--dsw-alias-label-primary,#222);font-size:12.5px;text-align:left}',
      '.dsh-api-balance__head{display:flex;align-items:center;gap:8px}',
      '.dsh-api-balance__title{flex:1;font-weight:600;font-size:12.5px}',
      '.dsh-api-balance__refresh{flex:none;padding:2px 6px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#666);font-size:11.5px;line-height:16px;cursor:pointer}',
      '.dsh-api-balance__refresh:hover{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.12));border-color:var(--dsw-alias-border-l1,rgba(127,127,127,.3))}',
      '.dsh-api-balance__total{font-size:22px;font-weight:650;line-height:1.15;font-variant-numeric:tabular-nums}',
      '.dsh-api-balance__rows{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#666)}',
      '.dsh-api-balance__rows dt{margin:0}',
      '.dsh-api-balance__rows dd{margin:0;text-align:right;color:var(--dsw-alias-label-primary,#222);font-variant-numeric:tabular-nums}',
      '.dsh-api-balance__foot{font-size:11px;color:var(--dsw-alias-label-tertiary,#999);word-break:break-all}',
      '.dsh-api-balance__foot--stale{color:var(--dsw-alias-state-warning-primary,#d29922)}',
      '.dsh-api-balance__error{color:var(--dsw-alias-state-error-primary,#d33);font-size:11.5px;word-break:break-all}'
    ].join('\n');

    /** 简体中文词典（键集的事实来源）。 */
    var ZH = {
      'trigger.aria': 'API 余额 {value}',
      'trigger.title': '点击查看 API 余额详情',
      'state.loading': '余额读取中',
      'state.error': '余额不可用',
      'state.unavailable': '账户不可用',
      'state.empty': '无余额信息',
      'panel.title': 'API 余额',
      'panel.total': '总余额',
      'panel.currency': '币种',
      'panel.granted': '赠金',
      'panel.toppedUp': '充值余额',
      'panel.updated': '更新于 {time}',
      'panel.age': '{sec} 秒前',
      'panel.auto': '每 {sec} 秒自动更新',
      'panel.stale': '数据偏旧，正在自动重试',
      'panel.source': '来源 {source}',
      'panel.refresh': '刷新',
      'panel.refreshing': '刷新中',
      'panel.failed': '读取失败'
    };

    /** 英文词典，与中文键集一一对应。 */
    var EN = {
      'trigger.aria': 'API balance {value}',
      'trigger.title': 'Show API balance details',
      'state.loading': 'Loading balance',
      'state.error': 'Balance unavailable',
      'state.unavailable': 'Account unavailable',
      'state.empty': 'No balance reported',
      'panel.title': 'API balance',
      'panel.total': 'Total',
      'panel.currency': 'Currency',
      'panel.granted': 'Granted',
      'panel.toppedUp': 'Topped up',
      'panel.updated': 'Updated {time}',
      'panel.age': '{sec}s ago',
      'panel.auto': 'auto-refresh every {sec}s',
      'panel.stale': 'Data looks stale, retrying automatically',
      'panel.source': 'source {source}',
      'panel.refresh': 'Refresh',
      'panel.refreshing': 'Refreshing',
      'panel.failed': 'Read failed'
    };

    /** 纯文本兜底翻译（locale 服务缺席或命名空间未注册时使用）。 */
    function makeFallback() {
      return function translate(key, params) {
        var text = Object.prototype.hasOwnProperty.call(ZH, key) ? ZH[key] : key;
        if (params === undefined || params === null) return text;
        return text.replace(/\{(\w+)\}/g, function (match, name) {
          var value = params[name];
          return value === undefined || value === null ? match : String(value);
        });
      };
    }

    /** 注入本插件自己的样式表，返回清理函数。 */
    function insertStyles() {
      if (typeof document === 'undefined' || document.head === null) return function () {};
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(STYLE_ID) + ']') !== null) {
        return function () {};
      }
      var tag = document.createElement('style');
      tag.dataset.plugin = '@dsh-profile/api-balance';
      tag.dataset.pluginCss = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
      return function () {
        if (tag.parentNode !== null) tag.parentNode.removeChild(tag);
      };
    }

    /** 币种 → 符号；未知币种只显示代码。 */
    function symbolOf(currency) {
      if (currency === 'CNY') return '¥';
      if (currency === 'USD') return '$';
      if (currency === 'EUR') return '€';
      if (currency === 'JPY') return '¥';
      if (currency === 'HKD') return 'HK$';
      return '';
    }

    /** 金额 → 展示文本（保留两位小数）。 */
    function moneyOf(amount, currency) {
      if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
      var text = amount.toFixed(2);
      var symbol = symbolOf(currency);
      if (symbol !== '') return symbol + text;
      return currency ? text + ' ' + currency : text;
    }

    /** 时间戳 → 本地 HH:MM:SS。 */
    function clockOf(stamp) {
      if (typeof stamp !== 'number' || !Number.isFinite(stamp)) return '';
      var date = new Date(stamp);
      var pad = function (n) { return String(n).padStart(2, '0'); };
      return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
    }

    /** 从载荷中挑出主账户：优先人民币，其次第一项。 */
    function primaryOf(balances) {
      if (!Array.isArray(balances) || balances.length === 0) return null;
      for (var i = 0; i < balances.length; i += 1) {
        if (balances[i] && balances[i].currency === 'CNY') return balances[i];
      }
      return balances[0];
    }

    /**
     * 会话头部右侧的余额徽标：显示主账户余额，点击展开明细。
     * @param props - 槽位标准属性（会话作用域）+ 本命名空间的 t。
     */
    function ApiBalanceAction(props) {
      var t = typeof props.t === 'function' ? props.t : makeFallback();
      var stateRef = react.useState({ phase: 'loading', data: null, error: '', busy: false });
      var snapshot = stateRef[0];
      var setSnapshot = stateRef[1];
      var openRef = react.useState(false);
      var open = openRef[0];
      var setOpen = openRef[1];
      var clockRef = react.useState(Date.now());
      var now = clockRef[0];
      var setNow = clockRef[1];
      var rootRef = react.useRef(null);
      var lastForceRef = react.useRef(0);

      var pull = react.useCallback(function (force) {
        if (force === true) {
          var stamp = Date.now();
          if (stamp - lastForceRef.current < FORCE_MIN_MS) return;
          lastForceRef.current = stamp;
        }
        var url = force === true ? ENDPOINT + '?refresh=1' : ENDPOINT;
        setSnapshot(function (current) {
          return { phase: current.data === null ? 'loading' : current.phase, data: current.data, error: current.error, busy: true };
        });
        fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store' })
          .then(function (response) { return response.json(); })
          .then(function (body) {
            if (body === null || typeof body !== 'object' || body.ok !== true) {
              var message = body !== null && typeof body === 'object' && typeof body.message === 'string' ? body.message : '';
              setSnapshot({ phase: 'error', data: null, error: message, busy: false });
              return;
            }
            setSnapshot({ phase: 'ready', data: body, error: '', busy: false });
          })
          .catch(function (error) {
            setSnapshot({ phase: 'error', data: null, error: String((error && error.message) || error), busy: false });
          });
      }, []);

      // 展示用时钟：让"N 秒前"跟着走，也让过期提示能自己亮起来。
      react.useEffect(function () {
        var timer = setInterval(function () { setNow(Date.now()); }, CLOCK_MS);
        return function () { clearInterval(timer); };
      }, []);

      // 挂载即取新值；打开/关闭面板会重跑本效果，因此"打开"天然带一次强制刷新。
      // 面板打开时轮询加密（读宿主缓存，成本很低）。
      react.useEffect(function () {
        pull(true);
        var timer = setInterval(function () { pull(false); }, open ? POLL_OPEN_MS : POLL_MS);
        return function () { clearInterval(timer); };
      }, [pull, open]);

      // 从后台切回、或窗口重新聚焦时立刻取新值（防抖在 pull 里）。
      react.useEffect(function () {
        if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
        var onWake = function () {
          if (document.visibilityState === 'hidden') return;
          pull(true);
        };
        document.addEventListener('visibilitychange', onWake);
        window.addEventListener('focus', onWake);
        return function () {
          document.removeEventListener('visibilitychange', onWake);
          window.removeEventListener('focus', onWake);
        };
      }, [pull]);

      react.useEffect(function () {
        if (!open) return undefined;
        var onPointerDown = function (event) {
          var node = rootRef.current;
          if (node !== null && node !== undefined && !node.contains(event.target)) setOpen(false);
        };
        var onKeyDown = function (event) {
          if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        return function () {
          document.removeEventListener('pointerdown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
        };
      }, [open]);

      var data = snapshot.data;
      var primary = data !== null ? primaryOf(data.balances) : null;
      var ageSec = data !== null && typeof data.fetchedAt === 'number'
        ? Math.max(0, Math.round((now - data.fetchedAt) / 1000))
        : null;
      var autoMs = data !== null && typeof data.autoRefreshMs === 'number' ? data.autoRefreshMs : 0;
      var stale = ageSec !== null && autoMs > 0 && ageSec > Math.max(120, Math.round((autoMs / 1000) * 2.5));
      var tone = 'muted';
      var label;
      if (snapshot.phase === 'loading') {
        label = t('state.loading');
      } else if (snapshot.phase === 'error') {
        tone = 'error';
        label = t('state.error');
      } else if (data !== null && data.isAvailable === false) {
        tone = 'warn';
        label = t('state.unavailable');
      } else if (primary !== null) {
        tone = stale ? 'warn' : 'ok';
        label = moneyOf(primary.totalBalance, primary.currency);
      } else {
        label = t('state.empty');
      }

      var rows = [];
      if (primary !== null) {
        rows.push(react.createElement('dt', { key: 'currency' }, t('panel.currency')));
        rows.push(react.createElement('dd', { key: 'currency-v' }, primary.currency || '—'));
        rows.push(react.createElement('dt', { key: 'total' }, t('panel.total')));
        rows.push(react.createElement('dd', { key: 'total-v' }, moneyOf(primary.totalBalance, primary.currency)));
        rows.push(react.createElement('dt', { key: 'granted' }, t('panel.granted')));
        rows.push(react.createElement('dd', { key: 'granted-v' }, moneyOf(primary.grantedBalance, primary.currency)));
        rows.push(react.createElement('dt', { key: 'topped' }, t('panel.toppedUp')));
        rows.push(react.createElement('dd', { key: 'topped-v' }, moneyOf(primary.toppedUpBalance, primary.currency)));
      }

      var foot = [];
      if (data !== null && typeof data.fetchedAt === 'number') {
        var updated = t('panel.updated', { time: clockOf(data.fetchedAt) });
        if (ageSec !== null) updated += '（' + t('panel.age', { sec: ageSec }) + '）';
        foot.push(updated);
      }
      if (autoMs > 0) foot.push(t('panel.auto', { sec: Math.round(autoMs / 1000) }));
      if (data !== null && typeof data.credentialSource === 'string' && data.credentialSource !== '') {
        foot.push(t('panel.source', { source: data.credentialSource }));
      }

      var panel = null;
      if (open) {
        var body = [];
        body.push(react.createElement('div', { className: 'dsh-api-balance__head', key: 'head' },
          react.createElement('span', { className: 'dsh-api-balance__title' }, t('panel.title')),
          react.createElement('button', {
            type: 'button',
            className: 'dsh-api-balance__refresh',
            onClick: function () { pull(true); }
          }, snapshot.busy ? t('panel.refreshing') : t('panel.refresh'))
        ));
        if (snapshot.phase === 'error') {
          body.push(react.createElement('div', { className: 'dsh-api-balance__error', key: 'error' },
            t('panel.failed') + (snapshot.error ? '：' + snapshot.error : '')
          ));
        } else if (primary !== null) {
          body.push(react.createElement('div', { className: 'dsh-api-balance__total', key: 'total' },
            moneyOf(primary.totalBalance, primary.currency)
          ));
          body.push(react.createElement('dl', { className: 'dsh-api-balance__rows', key: 'rows' }, rows));
        } else {
          body.push(react.createElement('div', { className: 'dsh-api-balance__foot', key: 'empty' }, t('state.empty')));
        }
        if (stale) {
          body.push(react.createElement('div', { className: 'dsh-api-balance__foot dsh-api-balance__foot--stale', key: 'stale' }, t('panel.stale')));
        }
        if (foot.length > 0) {
          body.push(react.createElement('div', { className: 'dsh-api-balance__foot', key: 'foot' }, foot.join(' · ')));
        }
        panel = react.createElement('div', { className: 'dsh-api-balance__panel', role: 'dialog' }, body);
      }

      return react.createElement('div', { className: 'dsh-api-balance', ref: rootRef },
        react.createElement('button', {
          type: 'button',
          className: 'dsh-api-balance__trigger dsh-api-balance__trigger--' + tone,
          title: t('trigger.title') + (ageSec !== null ? '（' + t('panel.age', { sec: ageSec }) + '）' : ''),
          'aria-label': t('trigger.aria', { value: label }),
          'aria-expanded': open,
          onClick: function () {
            setOpen(!open);
            if (!open) pull(true);
          }
        },
          react.createElement('span', {
            className: 'dsh-api-balance__dot' + (snapshot.busy ? ' dsh-api-balance__dot--live' : '')
          }),
          react.createElement('span', { className: 'dsh-api-balance__value' }, label)
        ),
        panel
      );
    }

    /** 该插件需要的客户端服务。 */
    var inject = ['slots'];

    /**
     * 客户端插件主体：注册词典，并把余额徽标挂到会话头部工具区。
     * @param ctx - 客户端根上下文。
     */
    function apply(ctx) {
      ctx.effect(insertStyles, 'api-balance: styles');

      var locale = ctx.get('locale');
      if (locale !== undefined) {
        ctx.effect(function () {
          return locale.register('apiBalance', { zh: ZH, en: EN });
        }, 'api-balance: dictionaries');
      }

      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'api-balance',
          order: -20,
          locale: 'apiBalance'
        }, ApiBalanceAction);
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
