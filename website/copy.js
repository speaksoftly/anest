// 复制安装命令。不能写剪贴板时，改为选中命令。
const said = document.documentElement.lang === 'en'
  ? ['Copied. Paste it into your terminal.', 'Could not copy. The command is selected, so copy it by hand.']
  : ['已复制，到终端里粘贴。', '没能自动复制。命令已选中，请手动复制。']
for (const box of document.querySelectorAll('.command')) {
  const code = box.querySelector('code')
  const button = box.querySelector('button')
  const result = box.nextElementSibling
  button.hidden = false
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      result.textContent = said[0]
    } catch {
      getSelection().selectAllChildren(code)
      result.textContent = said[1]
    }
  })
}
