// 目标地图：上半是模型，不碰页面；下半是 how.html 里的演示。

/**
 * @param {{key: string, needs?: string[]}[]} gaps 按优先顺序排列的缺口
 */
export function createMap(gaps) {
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

const GOAL = '做一个记账网页'
const AGENTS = ['甲', '乙', '丙']
const PACE = 1150 // 自动播放时，两步之间的毫秒数

// layer：第几层；lane：层内的位置，可以是半格。宽屏从左往右排，窄屏从上往下排。
const GAPS = [
  { key: 'look', title: '界面样式', layer: 0, lane: 0 },
  { key: 'store', title: '保存账目', layer: 0, lane: 1 },
  { key: 'form', title: '输入表单', layer: 0, lane: 2 },
  { key: 'list', title: '账目列表', layer: 1, lane: 0.5, needs: ['look', 'store'] },
  { key: 'add', title: '记一笔账', layer: 1, lane: 2, needs: ['store', 'form'] },
  { key: 'stats', title: '月度统计', layer: 2, lane: 0, needs: ['list'] },
  { key: 'export', title: '导出表格', layer: 2, lane: 1, needs: ['list'] },
  { key: 'whole', title: '整体试用', layer: 3, lane: 1, needs: ['stats', 'export', 'add'] },
]
const LAYERS = 4
const LANES = 3
const TITLE = Object.fromEntries(GAPS.map(gap => [gap.key, gap.title]))

const CSS = `
.am {
  --am-surface: var(--surface, #fff); --am-text: var(--ink, #2a211b); --am-muted: var(--muted, #6f635a);
  --am-line: var(--line-strong, #ddd3ca); --am-accent: var(--accent, #c2410c); --am-accent-text: var(--accent, #b43c0a);
  --am-on-accent: var(--on-accent, #fff); --am-bad: var(--warn, #b3261e);
  position: relative; color: var(--am-text); line-height: 1.4;
}
@media (prefers-color-scheme: dark) {
  .am {
    --am-surface: var(--surface, #211b17); --am-text: var(--ink, #f5ede6); --am-muted: var(--muted, #b8aba0);
    --am-line: var(--line-strong, #4a4039); --am-accent: var(--accent, #ff8a4c); --am-accent-text: var(--accent, #ffa270);
    --am-on-accent: var(--on-accent, #241004); --am-bad: var(--warn, #ff9d92);
  }
}
.am *, .am *::before { box-sizing: border-box; }
.am ul, .am ol, .am li, .am p { margin: 0; padding: 0; list-style: none; max-width: none; }
.am-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 12px; }
.am .am-goal { font-weight: 650; font-size: 1.0625rem; }
.am .am-count { font-size: .875rem; color: var(--am-muted); font-variant-numeric: tabular-nums; }
.am .am-dock { display: flex; gap: 12px 40px; margin: 20px 0 32px; }
.am .am-dock li { display: flex; align-items: center; gap: 8px; min-width: 112px; font-size: .875rem; color: var(--am-muted); }
.am .am-dock li.is-busy { color: var(--am-text); }
.am-dock span { white-space: nowrap; }
.am-slot, .am-token { width: 28px; height: 28px; border-radius: 50%; flex: none; display: grid; place-items: center; font-size: 13px; line-height: 1; }
.am-slot { border: 1px dashed var(--am-muted); color: var(--am-muted); }
.am-token {
  position: absolute; left: 0; top: 0; z-index: 2; pointer-events: none; font-weight: 650;
  background: var(--am-text); color: var(--am-surface); box-shadow: 0 0 0 3px var(--am-surface);
  transition: transform .65s cubic-bezier(.3, .9, .3, 1);
}
.am-stage { position: relative; }
.am-lines { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.am-lines path { fill: none; stroke: var(--am-line); stroke-width: 1.5; }
.am-lines path.am-flow { stroke: var(--am-accent); stroke-width: 2.5; stroke-dasharray: 1; stroke-dashoffset: 1; opacity: 0; }
.am-lines .is-met path.am-flow { stroke-dashoffset: 0; opacity: 1; transition: stroke-dashoffset .7s ease-out; }
.am .am-node {
  position: absolute; display: flex; flex-direction: column; justify-content: center; gap: 2px;
  padding: 0 14px; border-radius: 10px; overflow: hidden;
  border: 1.5px solid var(--am-line); background: var(--am-surface); color: var(--am-text);
  transition: background-color .35s, border-color .35s, color .35s;
}
.am-node b { font-weight: 650; font-size: .9375rem; white-space: nowrap; }
.am-node small { font-size: .8125rem; color: var(--am-muted); white-space: nowrap; }
.am .am-node[data-state=waiting] { border-style: dashed; color: var(--am-muted); }
.am .am-node[data-state=ready] { border-color: var(--am-accent); }
.am .am-node[data-state=ready] small { color: var(--am-accent-text); }
.am .am-node[data-state=working] { border-color: var(--am-accent); }
.am .am-node[data-state=working]::before {
  content: ""; position: absolute; left: 0; bottom: 0; width: 40%; height: 4px; border-radius: 2px;
  background: var(--am-accent); animation: am-work 1.5s ease-in-out infinite alternate;
}
.am .am-node[data-state=done] { background: var(--am-accent); border-color: var(--am-accent); color: var(--am-on-accent); }
.am .am-node[data-state=done] small { color: inherit; }
.am .am-node.is-failed { border-color: var(--am-bad); background: color-mix(in srgb, var(--am-bad) 9%, var(--am-surface)); }
.am .am-node.is-failed small { color: var(--am-bad); }
.am .am-status { margin-top: 24px; }
.am-controls { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.am.is-narrow .am-dock { justify-content: space-between; gap: 8px; }
.am.is-narrow .am-dock li { flex: 1; min-width: 0; gap: 6px; font-size: .8125rem; }
.am.is-narrow .am-node { padding: 0 10px; }
.am.is-narrow .am-node b { font-size: .875rem; }
.am.is-narrow .am-node small { font-size: .75rem; }
.am.is-still *, .am.is-still *::before { transition: none !important; }
@keyframes am-work { to { transform: translateX(150%); } }
@media (prefers-reduced-motion: reduce) {
  .am *, .am *::before { transition: none !important; animation: none !important; }
  .am .am-node[data-state=working]::before { width: 100%; }
}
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
  head.append(make('p', 'am-goal', `目标：${GOAL}`), count)

  const dock = make('ul', 'am-dock')
  dock.setAttribute('aria-label', '三个智能体')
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
    const paths = ['am-base', 'am-flow'].map(name => {
      const path = document.createElementNS(SVG, 'path')
      path.setAttribute('class', name)
      path.setAttribute('pathLength', '1')
      group.append(path)
      return path
    })
    return { from: GAPS.find(gap => gap.key === need), to, group, paths }
  }))
  lines.append(...edges.map(edge => edge.group))

  const list = make('ol')
  list.setAttribute('aria-label', '目标地图上的缺口')
  const nodes = new Map(GAPS.map(gap => {
    const box = make('li', 'am-node')
    const label = make('small')
    box.append(make('b', '', gap.title), label)
    if (gap.needs) box.title = `要先完成：${gap.needs.map(need => TITLE[need]).join('、')}`
    list.append(box)
    return [gap.key, { box, label }]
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
  const startButton = button('start', '开始')
  const stepButton = button('step', '走一步')
  const resetButton = button('reset', '重来')
  if (controls.childElementCount) root.append(controls)
  host.append(root)

  const startText = startButton.textContent
  let map, jobs, idle, failed, timer = null, begun

  function reset() {
    pause()
    map = createMap(GAPS)
    jobs = [] // 正在做的：{ agent, key, left, passes }
    idle = [...AGENTS] // 空闲最久的排在最前
    failed = new Map() // key → 上次没通过的智能体
    begun = false
    status.textContent = `按“${startText.trim()}”，看三个智能体自己认领缺口。`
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
    if (!failed.has(key)) return `${agent}认领了“${TITLE[key]}”。`
    return failed.get(key) === agent
      ? `${agent}再次认领“${TITLE[key]}”，避开记下的死路，换一种做法。`
      : `${agent}接手“${TITLE[key]}”，先读${failed.get(key)}记下的死路，再换一种做法。`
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
      return `${agent}做的“${TITLE[key]}”没通过检查。死路记下来，缺口放回地图。`
    }
    if (map.done()) return `“${TITLE[key]}”通过检查。${GAPS.length} 个缺口全部合并，可以打开成果了。`
    const opened = waiting.filter(gap => map.state(gap.key) === 'ready').map(gap => `“${gap.title}”`)
    return `${agent}做完“${TITLE[key]}”，检查通过，已合并。${opened.length ? `${opened.join('和')}可以认领了。` : ''}`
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
    timer = setInterval(step, PACE)
    step()
  }

  function pause() {
    clearInterval(timer)
    timer = null
  }

  function labelOf(key) {
    const state = map.state(key)
    if (state === 'working') return `${map.agent(key)}在做`
    if (state === 'ready') return failed.has(key) ? '等人重试' : '可认领'
    return state === 'done' ? '已合并' : '等待中'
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
      doing.textContent = job ? TITLE[job.key] : '空闲'
    }
    count.textContent = `已合并 ${GAPS.filter(gap => map.state(gap.key) === 'done').length} / ${GAPS.length}`
    startButton.textContent = timer ? '暂停' : map.done() ? '再看一遍' : begun ? '继续' : startText
    // 不用 disabled：键盘焦点停在按钮上时不会丢。
    stepButton.setAttribute('aria-disabled', String(map.done()))
    moveTokens()
  }

  function moveTokens() {
    const origin = root.getBoundingClientRect()
    for (const { name, slot, token } of agents) {
      const job = jobs.find(({ agent }) => agent === name)
      const at = (job ? nodes.get(job.key).box : slot).getBoundingClientRect()
      const x = at.left - origin.left + (job ? at.width - 19 : 0)
      const y = at.top - origin.top - (job ? 16 : 0)
      token.style.transform = `translate(${x}px, ${y}px)`
    }
  }

  function layout() {
    const width = root.clientWidth
    if (!width) return
    const narrow = width < 620
    root.classList.add('is-still')
    root.classList.toggle('is-narrow', narrow)
    status.style.minHeight = narrow ? '4.8em' : '3.2em' // 留够行数，换句子时按钮不跳

    const edge = 10 // 给探出节点的智能体留的边
    const w = narrow ? Math.min(150, (width - edge - 20) / LANES) : Math.min(176, Math.max(118, width * 0.19))
    const h = narrow ? 58 : 66
    const across = (width - edge - w) / ((narrow ? LANES : LAYERS) - 1)
    const down = narrow ? h + 40 : h + 34
    const place = ({ layer, lane }) => narrow ? { x: lane * across, y: layer * down } : { x: layer * across, y: lane * down }

    stage.style.height = `${((narrow ? LAYERS : LANES) - 1) * down + h}px`
    for (const gap of GAPS) {
      const { x, y } = place(gap)
      Object.assign(nodes.get(gap.key).box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
    }
    // 先沿自己的那一行直走，到目标前的空档再拐弯，这样不会穿过中间的节点。
    for (const { from, to, paths } of edges) {
      const a = place(from), b = place(to)
      let d
      if (narrow) {
        const x1 = a.x + w / 2, x2 = b.x + w / 2, turn = b.y - (down - h), mid = (turn + b.y) / 2
        d = `M${x1} ${a.y + h}V${turn}C${x1} ${mid} ${x2} ${mid} ${x2} ${b.y}`
      } else {
        const y1 = a.y + h / 2, y2 = b.y + h / 2, turn = b.x - (across - w), mid = (turn + b.x) / 2
        d = `M${a.x + w} ${y1}H${turn}C${mid} ${y1} ${mid} ${y2} ${b.x} ${y2}`
      }
      for (const path of paths) path.setAttribute('d', d)
    }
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
