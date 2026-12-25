// 目标地图：上半是模型，不碰页面；下半是 how.html 里的演示。

/**
 * @param {{key: string, needs?: string[]}[]} gaps 按优先顺序排列的缺口
 */
function createMap(gaps) {
  const items = new Map()
  for (const { key, needs = [] } of gaps) {
    if (items.has(key)) throw new Error(`缺口重复：${key}`)
    items.set(key, { needs: [...needs], mark: 'open', agent: null })
  }
  for (const [key, { needs }] of items)
    for (const need of needs) if (!items.has(need)) throw new Error(`${key} 依赖的缺口不存在：${need}`)

  const get = key => {
    const item = items.get(key)
    if (!item) throw new Error(`没有这个缺口：${key}`)
    return item
  }
  const state = key => {
    const { mark, needs } = get(key)
    if (mark !== 'open') return mark
    return needs.every(need => get(need).mark === 'done') ? 'ready' : 'waiting'
  }

  return {
    state,
    /** 谁在做这个缺口；没人做时是 null。 */
    agent: key => get(key).agent,
    /** 认领第一个可以做的缺口，返回它的 key；没有就返回 null。 */
    claim(agent) {
      for (const [key, item] of items) {
        if (state(key) !== 'ready') continue
        item.mark = 'working'
        item.agent = agent
        return key
      }
      return null
    },
    /** 交出结果。没有人在做的缺口不受影响，所以迟到的结果改不了已完成的缺口。 */
    finish(key, passed) {
      const item = get(key)
      if (item.mark !== 'working') return
      item.mark = passed ? 'done' : 'open'
      item.agent = null
    },
    done: () => [...items.values()].every(item => item.mark === 'done'),
  }
}

// ---- 演示 ----

const WORDS = {
  zh: {
    goal: '目标：做一个记账网页',
    agents: ['甲', '乙', '丙'],
    agentsLabel: '三个智能体',
    gapsLabel: '目标地图上的缺口',
    titles: { look: '界面样式', store: '保存账目', form: '输入表单', list: '账目列表', add: '记一笔账', stats: '月度统计', export: '导出表格', whole: '整体试用' },
    needs: names => `要先完成：${names.join('、')}`,
    start: '开始', step: '走一步', reset: '重来', pause: '暂停', again: '再看一遍', resume: '继续',
    ready: start => `按“${start}”，看三个智能体自己认领缺口。`,
    claims: (agent, gap) => `${agent}认领了“${gap}”。`,
    retries: (agent, gap) => `${agent}再次认领“${gap}”，避开记下的死路，换一种做法。`,
    takesOver: (agent, gap, before) => `${agent}接手“${gap}”，先读${before}记下的死路，再换一种做法。`,
    fails: (agent, gap) => `${agent}做的“${gap}”没通过检查。死路记下来，缺口放回地图。`,
    allDone: (gap, total) => `“${gap}”通过检查。${total} 个缺口全部合并，可以打开成果了。`,
    merges: (agent, gap, opened) => `${agent}做完“${gap}”，检查通过，已合并。${opened.length ? `${opened.map(name => `“${name}”`).join('和')}可以认领了。` : ''}`,
    working: agent => `${agent}在做`, retry: '等人重试', open: '可认领', done: '已合并', waiting: '等待中', idle: '空闲',
    count: (done, total) => `已合并 ${done} / ${total}`,
  },
  en: {
    goal: 'Goal: a web page for household accounts',
    agents: ['A', 'B', 'C'],
    agentsLabel: 'Three agents',
    gapsLabel: 'Gaps on the goal map',
    titles: { look: 'Styles', store: 'Storage', form: 'Input form', list: 'Entry list', add: 'Add entry', stats: 'Totals', export: 'Export', whole: 'Full trial' },
    needs: names => `Needs first: ${names.join(', ')}`,
    start: 'Start', step: 'One step', reset: 'Reset', pause: 'Pause', again: 'Replay', resume: 'Resume',
    ready: start => `Press “${start}” and watch three agents claim gaps on their own.`,
    claims: (agent, gap) => `${agent} claims “${gap}”.`,
    retries: (agent, gap) => `${agent} claims “${gap}” again, avoids the recorded dead end and tries another way.`,
    takesOver: (agent, gap, before) => `${agent} takes over “${gap}”, reads the dead end ${before} recorded, and tries another way.`,
    fails: (agent, gap) => `“${gap}” by ${agent} fails its check. The dead end is recorded and the gap goes back on the map.`,
    allDone: (gap, total) => `“${gap}” passes its check. All ${total} gaps are merged, and the result is ready to open.`,
    merges: (agent, gap, opened) => `${agent} finishes “${gap}”. It passes its check and is merged.${opened.length ? ` ${opened.map(name => `“${name}”`).join(' and ')} can now be claimed.` : ''}`,
    working: agent => `${agent} is on it`, retry: 'try again', open: 'open', done: 'merged', waiting: 'waiting', idle: 'idle',
    count: (done, total) => `${done} / ${total} merged`,
  },
}
const SAY = typeof document !== 'undefined' && document.documentElement.lang === 'en' ? WORDS.en : WORDS.zh
const AGENTS = SAY.agents
const CLAIM = 420, WORK = 1250 // 自动播放时，认领和做完各等多少毫秒

// layer：第几层；lane：层内的位置，可以是半格。宽屏从左往右排，窄屏从上往下排。
const GAPS = [
  { key: 'look', layer: 0, lane: 0 },
  { key: 'store', layer: 0, lane: 1 },
  { key: 'form', layer: 0, lane: 2 },
  { key: 'list', layer: 1, lane: 0.5, needs: ['look', 'store'] },
  { key: 'add', layer: 1, lane: 2, needs: ['store', 'form'] },
  { key: 'stats', layer: 2, lane: 0, needs: ['list'] },
  { key: 'export', layer: 2, lane: 1, needs: ['list'] },
  { key: 'whole', layer: 3, lane: 1, needs: ['stats', 'export', 'add'] },
]
const LAYERS = 4
const LANES = 3
const TITLE = SAY.titles

const CSS = `
.am {
  --am-surface: var(--surface, #0e0e10); --am-text: var(--ink, #f1f2f4); --am-muted: var(--muted, #979aa1);
  --am-line: var(--line-strong, #5d6068); --am-accent: var(--accent, #ff5a2b);
  --am-on-accent: var(--on-accent, #0a0302); --am-bad: var(--warn, #ffb0a3);
  position: relative; color: var(--am-text); line-height: 1.4;
}
.am *, .am *::before { box-sizing: border-box; }
.am ul, .am ol, .am li, .am p { margin: 0; padding: 0; list-style: none; max-width: none; }
.am > :not(.am-light) { position: relative; z-index: 1; }
.am-light { position: absolute; pointer-events: none; }
.am-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 12px; }
.am .am-goal { font: 400 1.5rem/1.3 var(--display, inherit); }
.am .am-count { font: 400 1.5rem/1.3 var(--display, inherit); font-variant-numeric: tabular-nums; }
.am .am-dock { display: flex; gap: 12px 56px; margin: 28px 0 44px; }
.am .am-dock li { display: flex; align-items: center; gap: 24px; min-width: 150px; padding-left: 14px; font-size: .875rem; color: var(--am-muted); }
.am .am-dock li.is-busy { color: var(--am-text); }
.am-dock span { white-space: nowrap; }
.am-slot, .am-token { width: 28px; height: 28px; border-radius: 50%; flex: none; display: grid; place-items: center; font-size: 13px; line-height: 1; }
.am-slot { border: 1px dashed var(--am-line); color: var(--am-muted); }
.am .am-token {
  position: absolute; left: 0; top: 0; z-index: 2; pointer-events: none; font-weight: 600;
  background: var(--am-accent); color: var(--am-on-accent);
  transition: transform .7s cubic-bezier(.5, 0, .2, 1), opacity .4s;
}
.am-stage { position: relative; }
.am-lines { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.am-lines path { fill: none; stroke: var(--am-line); stroke-width: 1.5; }
.am-lines .is-met path { stroke: var(--am-accent); }
.am .am-node { position: absolute; display: flex; flex-direction: column; align-items: center; text-align: center; transition: opacity .5s; }
.am-box { display: block; border: 1px solid var(--am-line); background: var(--am-surface); }
.am-node b { margin-top: 12px; font-weight: 500; font-size: 1rem; line-height: 1.3; white-space: nowrap; }
.am-node small { font-size: .8125rem; color: var(--am-muted); white-space: nowrap; }
.am .am-node[data-state=waiting] { color: var(--am-muted); }
.am .am-node[data-state=waiting] .am-box { border-style: dashed; }
.am .am-node[data-state=ready] .am-box { border-color: var(--am-text); }
.am .am-node[data-state=working] .am-box { border-color: var(--am-accent); background: color-mix(in srgb, var(--am-accent) 25%, transparent); }
.am .am-node[data-state=working] small { color: var(--am-accent); }
.am .am-node[data-state=done] .am-box { background: var(--am-text); }
.am .am-node.is-failed small { color: var(--am-bad); }
.am .am-status { margin-top: 24px; }
.am-controls { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.am.is-narrow .am-dock { justify-content: space-between; gap: 8px; margin: 24px 0 36px; }
.am.is-narrow .am-dock li { flex: 1; min-width: 0; gap: 14px; padding-left: 8px; font-size: .75rem; }
.am.is-narrow .am-node b { margin-top: 8px; font-size: .875rem; }
.am.is-narrow .am-node small { font-size: .75rem; }
.am.is-light .am-lines { visibility: hidden; }
.am.is-light .am-node .am-box { border-color: transparent; background: none; }
.am.is-whole .am-node, .am.is-whole .am-token { opacity: 0; }
.am.is-still *, .am.is-still *::before { transition: none !important; }
@media (prefers-reduced-motion: reduce) { .am *, .am *::before { transition: none !important; animation: none !important; } }
`

const SVG = 'http://www.w3.org/2000/svg'

function make(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function startDemo(host) {
  document.head.append(make('style', '', CSS))

  const root = make('div', 'am')
  const head = make('div', 'am-head')
  const count = make('p', 'am-count')
  head.append(make('p', 'am-goal', SAY.goal), count)

  const dock = make('ul', 'am-dock')
  dock.setAttribute('aria-label', SAY.agentsLabel)
  const agents = AGENTS.map(name => {
    const row = make('li')
    const slot = make('span', 'am-slot', name)
    const doing = make('span')
    const token = make('span', 'am-token', name)
    token.setAttribute('aria-hidden', 'true')
    row.append(slot, doing)
    dock.append(row)
    return { name, row, slot, doing, token }
  })

  const stage = make('div', 'am-stage')
  const lines = document.createElementNS(SVG, 'svg')
  lines.setAttribute('class', 'am-lines')
  lines.setAttribute('aria-hidden', 'true')
  const edges = GAPS.flatMap(to => (to.needs ?? []).map(need => {
    const group = document.createElementNS(SVG, 'g')
    const path = document.createElementNS(SVG, 'path')
    group.append(path)
    return { from: GAPS.find(gap => gap.key === need), to, group, path }
  }))
  lines.append(...edges.map(edge => edge.group))

  const list = make('ol')
  list.setAttribute('aria-label', SAY.gapsLabel)
  const nodes = new Map(GAPS.map(gap => {
    const box = make('li', 'am-node')
    const label = make('small')
    const square = make('i', 'am-box')
    square.setAttribute('aria-hidden', 'true')
    box.append(square, make('b', '', TITLE[gap.key]), label)
    if (gap.needs) box.title = SAY.needs(gap.needs.map(need => TITLE[need]))
    list.append(box)
    return [gap.key, { box, label, square }]
  }))
  stage.append(lines, list)
  root.append(head, dock, stage, ...agents.map(agent => agent.token))

  // 页面写了按钮和播报就用页面的，缺哪个补哪个。
  const find = name => document.querySelector(`[data-map="${name}"]`)
  const status = find('status') ?? root.appendChild(make('p', 'am-status'))
  status.setAttribute('aria-live', 'polite')
  const controls = make('div', 'am-controls')
  const button = (name, text) => {
    const found = find(name)
    if (found) return found
    const made = make('button', 'button', text)
    made.type = 'button'
    controls.append(made)
    return made
  }
  const startButton = button('start', SAY.start)
  const stepButton = button('step', SAY.step)
  const resetButton = button('reset', SAY.reset)
  if (controls.childElementCount) root.append(controls)
  host.append(root)
  const light = typeof lightMap === 'function' ? lightMap(root) : null
  root.classList.toggle('is-light', Boolean(light))

  const startText = startButton.textContent
  let map, jobs, idle, failed, timer = null, begun

  function reset() {
    pause()
    map = createMap(GAPS)
    jobs = [] // 正在做的：{ agent, key, left, passes }
    idle = [...AGENTS] // 空闲最久的排在最前
    failed = new Map() // key → 上次没通过的智能体
    begun = false
    status.textContent = SAY.ready(startText.trim())
    render()
  }

  // 每个缺口最多失败一次。前面都顺利的话，“导出表格”一定失败，每一遍都能看到缺口被放回。
  function willPass(key) {
    if (failed.has(key) || failed.size >= 2) return true
    if (key === 'export' && failed.size === 0) return false
    return Math.random() > 0.2
  }

  function claimNext() {
    const agent = idle[0]
    const key = agent && map.claim(agent)
    if (!key) return null
    idle.shift()
    jobs.push({ agent, key, left: 1 + Math.random() * 2, passes: willPass(key) })
    if (!failed.has(key)) return SAY.claims(agent, TITLE[key])
    return failed.get(key) === agent
      ? SAY.retries(agent, TITLE[key])
      : SAY.takesOver(agent, TITLE[key], failed.get(key))
  }

  function finishNext() {
    const job = jobs.reduce((first, other) => (other.left < first.left ? other : first))
    jobs = jobs.filter(other => other !== job)
    for (const other of jobs) other.left -= job.left
    const { agent, key, passes } = job
    const waiting = GAPS.filter(gap => map.state(gap.key) === 'waiting')
    map.finish(key, passes)
    idle.push(agent)
    if (!passes) {
      failed.set(key, agent)
      return SAY.fails(agent, TITLE[key])
    }
    if (map.done()) return SAY.allDone(TITLE[key], GAPS.length)
    const opened = waiting.filter(gap => map.state(gap.key) === 'ready').map(gap => TITLE[gap.key])
    return SAY.merges(agent, TITLE[key], opened)
  }

  function step() {
    if (map.done()) return
    begun = true
    status.textContent = claimNext() ?? finishNext()
    if (map.done()) pause()
    render()
  }

  function play() {
    if (map.done()) reset()
    const next = () => {
      const before = jobs.length
      timer = setTimeout(next, 0) // 占位，让 render 知道正在播放
      step()
      if (map.done()) return
      clearTimeout(timer)
      timer = setTimeout(next, jobs.length > before && idle.length ? CLAIM : WORK)
    }
    next()
  }

  function pause() {
    clearTimeout(timer)
    timer = null
  }

  function labelOf(key) {
    const state = map.state(key)
    if (state === 'working') return SAY.working(map.agent(key))
    if (state === 'ready') return failed.has(key) ? SAY.retry : SAY.open
    return state === 'done' ? SAY.done : SAY.waiting
  }

  function render() {
    for (const [key, { box, label }] of nodes) {
      const state = map.state(key)
      box.dataset.state = state
      box.classList.toggle('is-failed', state === 'ready' && failed.has(key))
      label.textContent = labelOf(key)
    }
    for (const { from, group } of edges) {
      const met = map.state(from.key) === 'done'
      // 移到最后画，亮线才不会被旁边的底线盖住。
      if (met && !group.classList.contains('is-met')) lines.append(group)
      group.classList.toggle('is-met', met)
    }
    for (const { name, row, doing } of agents) {
      const job = jobs.find(({ agent }) => agent === name)
      row.classList.toggle('is-busy', Boolean(job))
      doing.textContent = job ? TITLE[job.key] : SAY.idle
    }
    count.textContent = SAY.count(GAPS.filter(gap => map.state(gap.key) === 'done').length, GAPS.length)
    startButton.textContent = timer ? SAY.pause : map.done() ? SAY.again : begun ? SAY.resume : startText
    // 不用 disabled：键盘焦点停在按钮上时不会丢。
    stepButton.setAttribute('aria-disabled', String(map.done()))
    moveTokens()
  }

  function moveTokens() {
    const origin = root.getBoundingClientRect()
    const at = agents.map(({ name, slot, token }) => {
      const job = jobs.find(({ agent }) => agent === name)
      const box = (job ? nodes.get(job.key).square : slot).getBoundingClientRect()
      const x = box.left - origin.left + box.width / 2, y = box.top - origin.top + box.height / 2
      token.style.transform = `translate(${x - 14}px, ${y - 14}px)`
      return { x, y, busy: Boolean(job) }
    })
    light?.show({
      nodes: GAPS.map(({ key }) => ({ state: map.state(key), failed: failed.has(key) })),
      edges: edges.map(({ from }) => map.state(from.key) === 'done'),
      agents: at,
      finished: map.done(),
    })
  }

  function layout() {
    const width = root.clientWidth
    if (!width) return
    const narrow = width < 620
    root.classList.add('is-still')
    root.classList.toggle('is-narrow', narrow)
    status.style.minHeight = narrow ? '4.8em' : '3.2em' // 留够行数，换句子时按钮不跳

    // 一个节点是一个方块，名字和状态写在方块下面。
    const w = narrow ? (width - 16) / LANES : Math.min(176, width * 0.19)
    const side = narrow ? Math.min(72, w * 0.68) : Math.min(104, w * 0.62)
    const h = side + (narrow ? 46 : 56)
    const across = (width - w) / ((narrow ? LANES : LAYERS) - 1)
    const down = h + (narrow ? 34 : 30)
    const place = ({ layer, lane }) => narrow ? { x: lane * across, y: layer * down } : { x: layer * across, y: lane * down }

    stage.style.height = `${((narrow ? LAYERS : LANES) - 1) * down + h}px`
    for (const gap of GAPS) {
      const { x, y } = place(gap), { box, square } = nodes.get(gap.key)
      Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
      Object.assign(square.style, { width: `${side}px`, height: `${side}px` })
    }
    // 先沿自己的那一行直走，到目标前的空档再拐弯，这样不会穿过中间的节点。
    for (const { from, to, path } of edges) {
      const a = place(from), b = place(to)
      if (narrow) {
        const x1 = a.x + w / 2, x2 = b.x + w / 2, turn = b.y - (down - h), mid = (turn + b.y) / 2
        path.setAttribute('d', `M${x1} ${a.y + h}V${turn}C${x1} ${mid} ${x2} ${mid} ${x2} ${b.y}`)
      } else {
        const y1 = a.y + side / 2, y2 = b.y + side / 2, end = b.x + (w - side) / 2, turn = end - (across - side), mid = (turn + end) / 2
        path.setAttribute('d', `M${a.x + (w + side) / 2} ${y1}H${turn}C${mid} ${y1} ${mid} ${y2} ${end} ${y2}`)
      }
    }
    const top = stage.offsetTop
    light?.place({
      side,
      box: { x: 0, y: top, width, height: stage.offsetHeight },
      nodes: GAPS.map(gap => { const { x, y } = place(gap); return { x: x + w / 2, y: top + y + side / 2 } }),
      edges: edges.map(({ path }) => {
        const long = path.getTotalLength()
        return Array.from({ length: 33 }, (_, i) => path.getPointAtLength(long * i / 32)).flatMap(({ x, y }) => [x, top + y])
      }),
    })
    moveTokens()
    root.getBoundingClientRect() // 先落位，再恢复过渡
    root.classList.remove('is-still')
  }

  startButton.addEventListener('click', () => {
    if (timer) { pause(); render() } else play()
  })
  stepButton.addEventListener('click', () => { pause(); step(); render() })
  resetButton.addEventListener('click', reset)

  reset()
  layout()
  new ResizeObserver(layout).observe(root)
}

if (typeof document !== 'undefined') {
  const host = document.querySelector('#map')
  if (host) startDemo(host)
}
