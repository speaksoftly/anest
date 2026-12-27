// The panel's words in Orca's language: Chinese or English.
import { env } from 'orca'

const EN = {
  newGoal: 'New goal', goalHint: 'What should exist when it is done?', plan: 'Plan it', planFailed: 'Planning did not work out', planGo: 'Plan and start', planned: 'An agent is planning it in a new terminal. The goal appears here when it is ready.', planGoes: 'An agent is planning it in a new terminal. The fleet starts by itself when the plan is ready.',
  noGoals: 'No goals yet', noGoalsHint: 'Write what you want. An agent plans it with tests, in pieces when it is big, and you press Start.',
  agents: 'Agents', agentsHint: 'A name and how many, such as claude:2 or claude:2,codex. They use your own accounts and allowance. The first one also plans.', start: 'Start', stop: 'Stop', stopping: 'Stopping…', gaveUp: 'The agents stopped because of an error', needsYou: 'Needs you', answer: 'Your answer', send: 'Send',
  done: 'done', complete: 'Complete', look: 'Open the result', memory: 'Shared memory', search: 'Search what agents recorded', nothing: 'Nothing recorded',
  tell: 'Tell every agent something', save: 'Save', project: 'the project', pieces: 'Open pieces', failed: 'failed', paused: 'waits for its plan to reset at',
  decided: 'Decided for you', decidedHint: 'To change one, write it under “Change or add something”.', last: 'A last full round of checks is due', more: 'Change or add something', moreHint: 'What should be different?', archive: 'Put away', recent: 'What happened', used: 'tokens used',
  all: 'Do every goal, one after the other',
  reached: 'The agents stopped where you wanted', line: 'When to stop', lineAt: 'Stops at: ', comma: ', ', space: ' ', past: 'Finished before', fiveHour: '5-hour limit', week: 'weekly limit', minutes: 'minutes', usedNow: 'plan used:',
  fiveHourLine: 'Used of the 5-hour limit (%)', weekLine: 'Used of the weekly limit (%)', minutesLine: 'Minutes at most',
  lineHint: 'Agents stop at the first one reached, also in the middle of work, and keep unfinished files. Planning counts too. Without a line, working agents leave the last 10% of your plan to you.',
  place: { result: 'You are looking at a result. A new goal starts from the main folder of the project, without it. To change the result, use “Change or add something”.', other: 'A new goal starts from what this workspace has now ($).' },
  opened: { new: 'Opened in a new workspace.', again: 'Its workspace is open again.', updated: 'Its workspace is open again, with the latest version.', beside: 'You changed the earlier workspace, so this version opened in a new one.' },
  page: 'To see it, double-click $ there.', served: '$ needs a web server: opened with a double-click, it does nothing. Ask under “Change or add something” for a page that opens with a double-click.', script: 'To see it, run $ in its terminal.',
  steps: { planning: 'Writing the plan', checking: 'Trying every check of the plan', correcting: 'Correcting the plan' }, since: ', $ min so far',
  always: 'For every project', alwaysHint: 'What you want of every agent, everywhere. Such as: use pnpm, write texts in German, keep pages under 100 KB.',
  events: { 'attempt.accepted': 'done', 'attempt.rejected': 'did not pass', 'attempt.expired': 'agent went silent', 'gap.forked': 'now tried in several ways at once', 'human.asked': 'asked you', 'human.answered': 'you answered', 'goal.paused': 'waits for its plan to reset', 'goal.extended': 'the goal was continued', 'gap.reopened': 'open again' } as Record<string, string>,
  state: { human: 'needs you', working: 'working', ready: 'ready', waiting: 'waiting' },
  noProject: 'Open a Git project', noProjectHint: 'Anest works in the project of the workspace you are looking at.',
  elsewhere: 'This workspace is on another machine', elsewhereHint: 'Anest works with projects on this computer for now.',
  joined: 'This folder works on another computer\'s map', joinedHint: 'Goals and questions are shown on that computer.',
  node: 'Anest needs Node.js 22.18 or newer', nodeHint: 'Install it, then restart Orca.',
}
const ZH: typeof EN = {
  newGoal: '新目标', goalHint: '做完以后应该是什么样？', plan: '开始规划', planFailed: '规划没有成功', planGo: '规划好就启动', planned: '智能体正在新终端里规划，完成后目标会出现在这里。', planGoes: '智能体正在新终端里规划，完成后会自动启动。',
  noGoals: '还没有目标', noGoalsHint: '写下你想要的结果。智能体会写好计划和测试，活大时拆成几块，你按“启动”即可。',
  agents: '智能体', agentsHint: '写名称和数量，比如 claude:2 是两个 Claude，也可以写 claude:2,codex。使用你自己的账号和额度，第一个也负责规划。', start: '启动', stop: '停止', stopping: '正在停止…', gaveUp: '智能体因为出错停下了', needsYou: '等你决定', answer: '你的回答', send: '发送',
  done: '已完成', complete: '全部完成', look: '打开成果', memory: '共享记忆', search: '搜索智能体的记录', nothing: '没有记录',
  tell: '告诉所有智能体一件事', save: '保存', project: '整个项目', pieces: '未完成的部分', failed: '次未通过', paused: '等额度恢复，直到',
  decided: '替你做的决定', decidedHint: '不合适的话，在“修改或补充”里写下来。', last: '还差最后一轮全量检查', more: '修改或补充', moreHint: '想改成什么样，或者再加什么？', archive: '收起', recent: '最近动态', used: 'tokens 已用',
  all: '依次做完所有目标',
  reached: '智能体按你的设定停下了', line: '停止条件', lineAt: '到这里就停：', comma: '，', space: '', past: '以前做完的', fiveHour: '5 小时额度', week: '每周额度', minutes: '分钟', usedNow: '已用',
  fiveHourLine: '5 小时额度用到（%）', weekLine: '每周额度用到（%）', minutesLine: '最多运行（分钟）',
  lineHint: '先到哪一条就停在哪一条，做到一半也停，没做完的文件会保留。规划也算在内。不设的话，干活的智能体会给你留下最后 10% 的额度。',
  place: { result: '你正在看一份成果。新目标会从项目的主文件夹开始，不带上它。想改这份成果，请用“修改或补充”。', other: '新目标会从这个工作区现在的内容（$）开始。' },
  opened: { new: '已在新工作区打开。', again: '已重新打开它的工作区。', updated: '已重新打开它的工作区，并更新到最新版。', beside: '你改过原来的工作区，所以这一版开在了新的工作区里。' },
  page: '双击里面的 $ 就能看。', served: '$ 要通过网页服务打开，直接双击没有反应。可以在“修改或补充”里要求改成双击就能打开。', script: '在它的终端里运行 $ 就能看。',
  steps: { planning: '正在写计划', checking: '正在试跑计划里的每个检查', correcting: '正在修改计划' }, since: '，已经 $ 分钟',
  always: '所有项目通用的要求', alwaysHint: '每个智能体在每个项目里都要遵守的事。比如：用 pnpm，文案用中文，网页不超过 100 KB。',
  events: { 'attempt.accepted': '完成', 'attempt.rejected': '未通过检查', 'attempt.expired': '智能体失去联系', 'gap.forked': '改为多个智能体同时尝试', 'human.asked': '向你提问', 'human.answered': '你已回答', 'goal.paused': '等额度恢复', 'goal.extended': '目标有了新内容', 'gap.reopened': '需要重新做' },
  state: { human: '等你决定', working: '进行中', ready: '可以开始', waiting: '等待前置' },
  noProject: '请打开一个 Git 项目', noProjectHint: 'Anest 在你当前查看的工作区所属的项目里工作。',
  elsewhere: '这个工作区在另一台机器上', elsewhereHint: '目前只支持这台电脑上的项目。',
  joined: '这个文件夹加入了另一台电脑的目标地图', joinedHint: '目标和问题请在那台电脑上查看。',
  node: '需要 Node.js 22.18 或更新版本', nodeHint: '安装后重启 Orca。',
}
export const words = () => env.locale.toLowerCase().startsWith('zh') ? ZH : EN

/** What the core says most often to a new user, in Chinese. The rest stays as it is. */
const SAID: [RegExp, string][] = [
  [/^This project has no commit yet\..*/, '这个项目还没有提交。请先提交一次，再添加目标。'],
  [/^Can't read "(.*)"\. Use something like .*/, '看不懂“$1”。请写成 claude:2,codex+low 这样的格式。'],
  [/^Say which agents to use first$/, '请先填写要用哪些智能体。'],
  [/"([^"]+)" can't be started\. Install it and sign in, or check that it is on your PATH\./, '无法启动 $1。请先安装并登录，或检查它是否在 PATH 里。'],
  [/^Stopped at your line: (\d+)% of the 5-hour limit of the (\S+) plan is used, and you allowed (\d+)%\./, '$2 的 5 小时额度已用 $1%，到了你设的 $3%。'],
  [/^Stopped at your line: (\d+)% of the weekly limit of the (\S+) plan is used, and you allowed (\d+)%\./, '$2 的每周额度已用 $1%，到了你设的 $3%。'],
  [/^Stopped: your (\S+) minutes are over\./, '你设的 $1 分钟到了。'],
  [/^Stopped: (\S+) did not say how much of the plan is used, so your line \(.*\) could not be kept\./, '$1 没有报告额度用了多少，没法守住你设的停止线，所以停下了。'],
  [/^(\S+) doesn't say how much of its plan is used, so agents could not stop at .*\. Nothing was started\./, '$1 不报告额度用量，没法按额度停止，所以没有启动。可以只设分钟数，或者换成 claude、codex。'],
  [/^"(.*)" is not a whole number from 1 to (\d+)$/, '“$1”要改成 1 到 $2 之间的整数。'],
  [/The free models of OpenCode are used up for now\. Try again in some hours, or use another agent\./, 'OpenCode 的免费额度暂时用完了。过几个小时再试，或者换一个智能体。'],
  [/ No goal was added\.$/, '目标还没有添加。'],
  [/(\S+) is not signed in\. Open it once, sign in, and start the agents again\. It said: /, '$1 还没有登录。请打开它登录一次，再重新启动智能体。原文：'],
]
export function say(text: string) {
  if (words() === ZH) for (const [en, zh] of SAID) text = text.replace(en, zh)
  return text
}
