vim.pack.add { 'https://github.com/nvim-svelte/nvim-svelte-check' }
require('svelte-check').setup {
  command = 'pnpm check',
}

--- @return boolean
local function is_svelte_project()
  local uv = vim.uv
  local node_modules_dir = vim.fs.find('node_modules', {
    path = vim.fn.getcwd(),
    upward = true,
    type = 'directory',
    follow = true,
  })[1]

  if node_modules_dir == nil then return false end

  local stat = uv.fs_stat(vim.fs.joinpath(node_modules_dir, 'svelte'))
  if stat and stat.type == 'directory' then return true end

  return false
end

local function svelte_keymaps()
  local enabled = is_svelte_project()

  local modes = 'n'
  local lhs = '<leader>ccs'
  if enabled then
    vim.keymap.set(modes, lhs, '<cmd>SvelteCheck<CR>')
  else
    pcall(vim.keymap.del, modes, lhs)
  end
end

local group = vim.api.nvim_create_augroup('SvelteProject', {})

vim.api.nvim_create_autocmd('VimEnter', {
  group = group,
  callback = svelte_keymaps,
})

vim.api.nvim_create_autocmd('DirChanged', {
  group = group,
  callback = svelte_keymaps,
})
