// The panel's words in Orca's language: Chinese or English.
import { env } from 'orca'

const EN = {
  newGoal: 'New goal', goalHint: 'What should exist when it is done?', plan: 'Plan it', planFailed: 'Planning did not work out', planGo: 'Plan and start', planned: 'An agent is planning it in a new terminal. The goal appears here when it is ready.', planGoes: 'An agent is planning it in a new terminal. The fleet starts by itself when the plan is ready.',
  noGoals: 'No goals yet', noGoalsHint: 'Write what you want. An agent splits it into pieces with tests, and you press Start.',
  agents: 'Agents', agentsHint: 'They use your own accounts and allowance. The first one also plans.', start: 'Start', stop: 'Stop', stopping: 'Stopping…', gaveUp: 'The agents stopped because of an error', needsYou: 'Needs you', answer: 'Your answer', send: 'Send',
  done: 'done', complete: 'Complete', look: 'Open the result', memory: 'Shared memory', search: 'Search what agents recorded', nothing: 'Nothing recorded',
  tell: 'Tell every agent something', save: 'Save', project: 'the project', pieces: 'Open pieces', failed: 'failed', paused: 'waits for its plan to reset at',
  last: 'A last full round of checks is due', more: 'Change or add something', moreHint: 'What should be different?', archive: 'Put away', recent: 'What happened', used: 'tokens used',
  events: { 'attempt.accepted': 'done', 'attempt.rejected': 'did not pass', 'attempt.expired': 'agent went silent', 'gap.forked': 'now tried in several ways at once', 'human.asked': 'asked you', 'human.answered': 'you answered', 'goal.paused': 'waits for its plan to reset', 'goal.extended': 'the goal was continued', 'gap.reopened': 'open again' } as Record<string, string>,
  state: { human: 'needs you', working: 'working', ready: 'ready', waiting: 'waiting' },
  noProject: 'Open a Git project', noProjectHint: 'Anest works in the project of the workspace you are looking at.',
  elsewhere: 'This workspace is on another machine', elsewhereHint: 'Anest works with projects on this computer for now.',
  joined: 'This folder works on another computer\'s map', joinedHint: 'Goals and questions are shown on that computer.',
  node: 'Anest needs Node.js 22.18 or newer', nodeHint: 'Install it, then restart Orca.',
}
const ZH: typeof EN = {
  newGoal: '新目标', goalHint: '做完以后应该是什么样？', plan: '开始规划', planFailed: '规划没有成功', planGo: '规划好就启动', planned: '智能体正在新终端里规划，完成后目标会出现在这里。', planGoes: '智能体正在新终端里规划，完成后会自动启动。',
  noGoals: '还没有目标', noGoalsHint: '写下你想要的结果。智能体会把它拆成带测试的小块，你按“启动”即可。',
  agents: '智能体', agentsHint: '使用你自己的账号和额度，第一个也负责规划。', start: '启动', stop: '停止', stopping: '正在停止…', gaveUp: '智能体因为出错停下了', needsYou: '等你决定', answer: '你的回答', send: '发送',
  done: '已完成', complete: '全部完成', look: '打开成果', memory: '共享记忆', search: '搜索智能体的记录', nothing: '没有记录',
  tell: '告诉所有智能体一件事', save: '保存', project: '整个项目', pieces: '未完成的部分', failed: '次未通过', paused: '等额度恢复，直到',
  last: '还差最后一轮全量检查', more: '修改或补充', moreHint: '想改成什么样，或者再加什么？', archive: '收起', recent: '最近动态', used: 'tokens 已用',
  events: { 'attempt.accepted': '完成', 'attempt.rejected': '未通过检查', 'attempt.expired': '智能体失去联系', 'gap.forked': '改为多个智能体同时尝试', 'human.asked': '向你提问', 'human.answered': '你已回答', 'goal.paused': '等额度恢复', 'goal.extended': '目标有了新内容', 'gap.reopened': '需要重新做' },
  state: { human: '等你决定', working: '进行中', ready: '可以开始', waiting: '等待前置' },
  noProject: '请打开一个 Git 项目', noProjectHint: 'Anest 在你当前查看的工作区所属的项目里工作。',
  elsewhere: '这个工作区在另一台机器上', elsewhereHint: '目前只支持这台电脑上的项目。',
  joined: '这个文件夹加入了另一台电脑的目标地图', joinedHint: '目标和问题请在那台电脑上查看。',
  node: '需要 Node.js 22.18 或更新版本', nodeHint: '安装后重启 Orca。',
}
export const words = () => env.locale.toLowerCase().startsWith('zh') ? ZH : EN
