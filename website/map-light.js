// “工作方式”页演示里的光点。map.js 说明每块在哪里、是什么状态，这里只负责画。
// 每个光点都被一根弹簧拉向自己该去的位置；状态一变，位置就变，光点自己飞过去。
// 没有 WebGL 时 lightMap 返回 null，map.js 会退回到普通方框。
function lightMap(root) {
  const BLEED = 48 // 画布比演示区多出的一圈，飞出去的光点不会被切掉
  const SIDE = 19, PER_NODE = SIDE * SIDE, PER_AGENT = 260, PER_EDGE = 80
  const WHITE = 0, ACCENT = 1, BAD = 2

  const canvas = document.createElement('canvas')
  canvas.className = 'am-light'
  canvas.setAttribute('aria-hidden', 'true')
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [type, code] of [[gl.VERTEX_SHADER, `
    attribute vec4 p; attribute float size; uniform vec2 box; uniform float dpr; varying vec4 color;
    void main() {
      gl_Position = vec4(p.x / box.x * 2. - 1., 1. - p.y / box.y * 2., 0., 1.);
      gl_PointSize = size * dpr;
      vec3 tint = p.z < .5 ? vec3(.93, .95, 1.) : p.z < 1.5 ? vec3(1., .32, .12) : vec3(1., .12, .2);
      color = vec4(tint, p.w);
    }`], [gl.FRAGMENT_SHADER, `
    precision mediump float; varying vec4 color;
    void main() { float k = color.a * smoothstep(1., .3, length(gl_PointCoord - .5) * 2.); gl_FragColor = vec4(color.rgb * k, k); }`]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, code); gl.compileShader(shader); gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  for (const [name, n, offset] of [['p', 4, 0], ['size', 1, 16]]) {
    const at = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, 20, offset)
  }
  root.prepend(canvas)

  const { sin, cos, PI, min, max, random, floor, sqrt } = Math
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  let scene = null, points = [], out, width, height, dpr
  let now = 0, last = 0, asked = 0, visible = true, finishedAt = null
  const mouse = { x: -9999, y: -9999 }

  /** 组里第 i 个光点该在哪里、多亮、什么颜色。写进 to，不新建对象。 */
  const to = { x: 0, y: 0, tone: WHITE, glow: 0, size: 1.7 }
  const aim = {
    node(q) {
      const { node, i } = q, { side } = scene, since = now - node.since
      const full = node.state === 'done' || (node.state === 'working' && (PER_NODE - i) / PER_NODE < min(.86, since / 3.2))
      if (full) {
        const gap = side / (SIDE - 1)
        to.x = node.x + (i % SIDE) * gap - side / 2; to.y = node.y + floor(i / SIDE) * gap - side / 2
      } else {
        const along = (i / PER_NODE * 4) % 4, edge = floor(along), v = (along - edge - .5) * side, w = side / 2
        to.x = node.x + (edge === 0 ? v : edge === 1 ? w : edge === 2 ? -v : -w)
        to.y = node.y + (edge === 0 ? -w : edge === 1 ? v : edge === 2 ? w : -v)
      }
      const flash = node.state === 'done' ? 1.4 * Math.exp(-since * 2.2) : 0
      const breath = .5 + .5 * sin(now * 2.6 - i / PER_NODE * PI * 8)
      to.tone = node.state === 'working' ? ACCENT : node.failed && since < 1.1 ? BAD : WHITE
      to.glow = node.state === 'done' ? .8 + flash : node.state === 'working' ? .95 : node.state === 'ready' ? .55 + .45 * breath : .3
      to.size = scene.side / 48 + .2 + flash
    },
    agent(q) {
      const { agent, seed, turn } = q
      const r = (agent.busy ? scene.side * (.3 + .55 * seed) : 19 + 9 * seed), a = turn + now * (agent.busy ? 3.2 : 1.1) * (.5 + seed)
      const x = r * cos(a), y = r * sin(a) * (agent.busy ? .3 + .7 * q.flat : 1), lean = q.lean + now * .4
      to.x = agent.x + x * cos(lean) - y * sin(lean); to.y = agent.y + x * sin(lean) + y * cos(lean)
      to.tone = ACCENT; to.glow = agent.busy ? .95 : .5; to.size = 1.8 + q.flat
    },
    edge(q) {
      const { edge } = q, { line } = edge
      const u = (q.i / PER_EDGE + (edge.met ? now * .22 : 0)) % 1, k = u * (line.length / 2 - 1), n = min(line.length / 2 - 2, floor(k)), f = k - n
      to.x = line[n * 2] * (1 - f) + line[n * 2 + 2] * f; to.y = line[n * 2 + 1] * (1 - f) + line[n * 2 + 3] * f
      to.tone = edge.met ? ACCENT : WHITE
      to.glow = edge.met ? .45 + .55 * (.5 + .5 * sin(u * PI * 4 - now * 3)) : .34
      to.size = edge.met ? 2.2 : 1.6
    },
  }

  /** 全部合并以后：所有光点合成一个转动的立方体，外面绕着光环。 */
  function aimWhole(q) {
    const t = now - finishedAt, spin = now * .55, size = min(scene.width * .3, scene.height * .29)
    let x, y, z
    if (q.kind === 'node') {
      const g = 14, k = (q.order * 5) % (g * g * g)
      x = (k % g) / (g - 1) * 2 - 1; y = (floor(k / g) % g) / (g - 1) * 2 - 1; z = floor(k / g / g) / (g - 1) * 2 - 1
      const rim = (Math.abs(x) > .99) + (Math.abs(y) > .99) + (Math.abs(z) > .99)
      to.tone = WHITE; to.glow = rim > 1 ? 1 : rim ? .55 : .16; to.size = rim > 1 ? 2.4 : 1.7
      to.glow += 1.2 * Math.exp(-max(0, t - 1) * 2)
    } else {
      const r = q.kind === 'agent' ? 2.05 + .12 * q.seed : 2.45 + .2 * q.seed, a = q.turn + now * (q.kind === 'agent' ? .9 : -.35)
      x = r * cos(a); z = r * sin(a); y = 0
      to.tone = ACCENT; to.glow = q.kind === 'agent' ? .95 : .45; to.size = 1.8
    }
    const x1 = x * cos(spin) + z * sin(spin), z1 = z * cos(spin) - x * sin(spin)
    const y1 = y * cos(.5) - z1 * sin(.5), depth = 5 / (5 - (y * sin(.5) + z1 * cos(.5)))
    to.x = scene.cx + x1 * size * .8 * depth; to.y = scene.cy + y1 * size * .8 * depth
  }

  function frame(ms) {
    asked = 0
    const dt = min(.033, (ms - last) / 1000 || .016); last = ms; now += dt
    if (!scene) return
    const whole = finishedAt !== null && now > finishedAt + .9
    root.classList.toggle('is-whole', whole)
    for (let n = 0; n < points.length; n++) {
      const q = points[n]
      if (whole) aimWhole(q); else aim[q.kind](q)
      if (still.matches) { q.x = to.x; q.y = to.y; q.vx = q.vy = 0 } else {
        const pull = q.pull * (whole ? .5 : 1), drag = 1.5 * sqrt(pull)
        q.vx += ((to.x - q.x) * pull - q.vx * drag) * dt; q.vy += ((to.y - q.y) * pull - q.vy * drag) * dt
        const dx = q.x - mouse.x, dy = q.y - mouse.y, d = dx * dx + dy * dy
        if (d < 4900) { const push = (1 - d / 4900) * 2600 * dt / (sqrt(d) + 1); q.vx += dx * push; q.vy += dy * push }
        q.x += q.vx * dt; q.y += q.vy * dt
      }
      q.glow += (to.glow - q.glow) * min(1, dt * 9)
      const o = n * 5, speed = min(1, (Math.abs(q.vx) + Math.abs(q.vy)) / 900)
      out[o] = q.x + BLEED; out[o + 1] = q.y + BLEED; out[o + 2] = to.tone; out[o + 3] = min(1, still.matches ? to.glow : q.glow + speed * .3); out[o + 4] = to.size
    }
    gl.uniform2f(gl.getUniformLocation(program, 'box'), width, height)
    gl.uniform1f(gl.getUniformLocation(program, 'dpr'), dpr)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bufferData(gl.ARRAY_BUFFER, out, gl.DYNAMIC_DRAW)
    gl.drawArrays(gl.POINTS, 0, points.length)
    if (!still.matches && visible) ask()
  }
  function ask() { asked ||= requestAnimationFrame(frame) }

  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) ask() }).observe(canvas)
  addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return
    const at = root.getBoundingClientRect(); mouse.x = event.clientX - at.left; mouse.y = event.clientY - at.top
  }, { passive: true })
  canvas.addEventListener('webglcontextlost', () => { root.classList.remove('is-light'); canvas.remove() })

  return {
    /** 位置：nodes [{x, y}]（方块中心）、edges [[x, y, x, y, …]]、方块边长，都以演示区左上角为原点。 */
    place({ nodes, edges, side, box }) {
      width = root.clientWidth + BLEED * 2; height = root.clientHeight + BLEED * 2
      dpr = min(devicePixelRatio || 1, 2)
      canvas.width = width * dpr; canvas.height = height * dpr
      Object.assign(canvas.style, { width: `${width}px`, height: `${height}px`, left: `${-BLEED}px`, top: `${-BLEED}px` })
      gl.viewport(0, 0, canvas.width, canvas.height)
      if (!scene) {
        scene = { nodes: nodes.map(() => ({ state: 'waiting', failed: false, since: -9 })), edges: edges.map(() => ({ met: false })), agents: [] }
        const add = (kind, count, more) => { for (let i = 0; i < count; i++) points.push({ kind, i, order: points.length, seed: random(), flat: random(), turn: random() * PI * 2, lean: random() * PI, pull: 22 + random() * 60, x: random() * width, y: random() * height, vx: 0, vy: 0, glow: 0, ...more }) }
        for (const node of scene.nodes) add('node', PER_NODE, { node })
        for (const edge of scene.edges) add('edge', PER_EDGE, { edge })
      }
      nodes.forEach((at, i) => Object.assign(scene.nodes[i], at))
      edges.forEach((line, i) => { scene.edges[i].line = line })
      Object.assign(scene, { side, width: box.width, height: box.height, cx: box.x + box.width / 2, cy: box.y + box.height / 2 })
      ask()
    },
    /** 状态：nodes [{state, failed}]、edges [是否已连通]、agents [{x, y, busy}]、finished 是否全部合并。 */
    show({ nodes, edges, agents, finished }) {
      if (!scene) return
      if (!scene.agents.length) {
        scene.agents = agents.map(() => ({}))
        for (const agent of scene.agents) for (let i = 0; i < PER_AGENT; i++) points.push({ kind: 'agent', agent, i, order: points.length, seed: random(), flat: random(), turn: random() * PI * 2, lean: random() * PI, pull: 14 + random() * 40, x: random() * width, y: 0, vx: 0, vy: 0, glow: 0 })
        out = new Float32Array(points.length * 5)
      }
      nodes.forEach(({ state, failed }, i) => {
        const node = scene.nodes[i]
        if (node.state === state) return
        // 没通过：炸开再缩回；通过：轻轻一震。
        const kick = state === 'done' ? 170 : node.state === 'working' && failed ? 620 : 0
        if (kick) for (const q of points) if (q.node === node) { const a = random() * PI * 2, v = kick * (.3 + random()); q.vx += v * cos(a); q.vy += v * sin(a) }
        Object.assign(node, { state, failed, since: now })
      })
      edges.forEach((met, i) => { scene.edges[i].met = met })
      agents.forEach((at, i) => Object.assign(scene.agents[i], at))
      if (!finished) finishedAt = null
      else finishedAt ??= now
      ask()
    },
  }
}
