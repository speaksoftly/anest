import { readFileSync } from 'node:fs'
const file = f => readFileSync(new URL(f, import.meta.url), 'utf8')
const common = ' Read site-check/facts.md first: the site may claim nothing else. Plain static files in site/, in Chinese, no libraries, no fonts or files from other sites. The run of `node site-check/check.mjs` shows what is missing, but passing it is the minimum: it must look like the work of a good studio, read well on a phone and in dark mode, and use short, concrete sentences.'
const page = ' Every page has the same <nav> with links to index.html (首页), how.html (工作方式) and start.html (开始使用), aria-current="page" on its own link, one <h1>, <main>, a short <footer>, and only uses classes from style.css or a small <style> of its own.'
const gap = (key, title, spec, needs) => ({ key, title, spec: spec + common, check: `node site-check/check.mjs ${key}`, ...(needs ? { needs } : {}) })
console.log(JSON.stringify({
  title: 'Anest 官网', protect: ['site-check'],
  files: [{ path: 'site-check/facts.md', content: file('./facts.md') }, { path: 'site-check/check.mjs', content: file('./check.mjs') }],
  gaps: [
    gap('style', '全站样式', 'site/style.css: the look of the whole site. Colours as variables with a dark version, type scale, layout for nav, main, footer, headings, lists, pre, and the classes .button, .card, .steps. A calm light ground, near-black text, one strong green accent. Record in the shared memory which classes and variables exist and how to use them.'),
    gap('map', '目标地图演示的逻辑', 'site/map.js is a classic script without dependencies or exports, so that the page also works when it is opened as a file. It defines the global function createMap(gaps), gaps being {key, needs?}. state(key) is waiting (needs unfinished gaps), ready, working or done. claim(agent) takes the first ready gap in order and returns its key, or null. finish(key, passed) makes it done, or ready again. done() is true when every gap is done. When a document with the element #map exists it also starts the demo of how.html: gaps drawn as nodes with lines to what they need, three agents that claim, sometimes fail, and finish, with start, step and reset buttons.'),
    gap('home', '首页', 'site/index.html: the first screen says what Anest is, shows the install command and a button to start.html, beside a large inline SVG that shows gaps on a map being claimed by several agents. Below: the three steps, shared memory across vendors, what you decide yourself, and an honest line about the stress test with simulated agents.' + page, ['style']),
    gap('how', '工作方式', 'site/how.html explains the goal map: claiming, checks, hard gaps tried in several ways, the four kinds of memory. The demo is the centre: an element #map, buttons, a line with aria-live="polite" that says what just happened, and <script defer src="map.js">.' + page, ['style', 'map']),
    gap('start', '开始使用', 'site/start.html: what you need, then numbered steps from installing to opening the result and asking for a change, with the exact command, and a few answers to likely problems taken from the facts.' + page, ['style']),
    gap('all', '全站检查', 'All pages work together: every link leads somewhere, the navigation is the same everywhere. Open every page, read it as a first-time visitor, and fix what is unclear, repeated or uneven between pages.', ['home', 'how', 'start']),
  ],
}, null, 1))
