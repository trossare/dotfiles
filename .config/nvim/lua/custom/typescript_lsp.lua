local root_markers = {
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  '.git',
}

local version_cache = {}

local function tsc_version(bin)
  if version_cache[bin] ~= nil then return version_cache[bin] or nil end

  local version
  if vim.fn.executable(bin) == 1 then
    local result = vim.system({ bin, '--version' }, { text = true }):wait()
    if result.code == 0 then version = vim.version.parse(result.stdout or '') end
  end

  version_cache[bin] = version or false
  return version
end

local function is_path_within(path, root)
  local separator = package.config:sub(1, 1)
  local prefix = root:sub(-1) == separator and root or root .. separator
  return path == root or path:sub(1, #prefix) == prefix
end

local function closest_workspace_tsc(bufnr, project_root)
  local filename = vim.api.nvim_buf_get_name(bufnr)
  local dir = filename ~= '' and vim.fs.dirname(filename) or project_root
  if not is_path_within(dir, project_root) then dir = project_root end

  while is_path_within(dir, project_root) do
    local bin = vim.fs.joinpath(dir, 'node_modules', '.bin', 'tsc')
    if vim.fn.executable(bin) == 1 then return bin, dir end
    if dir == project_root then break end
    dir = vim.fs.dirname(dir)
  end
end

local function selected_server(bufnr)
  local project_root = vim.fs.root(bufnr, root_markers) or vim.fn.getcwd()
  local workspace_tsc, install_root = closest_workspace_tsc(bufnr, project_root)

  -- TypeScript 7 added native LSP support. Use vtsls for older workspace
  -- versions, and the Mason-installed tsc when the project has no local tsc.
  if workspace_tsc then
    local version = tsc_version(workspace_tsc)
    if not version or version.major < 7 then return 'vtsls', install_root end
    return 'tsc', install_root
  end

  return 'tsc', project_root
end

local function root_dir_for(server)
  return function(bufnr, on_dir)
    local selected, root = selected_server(bufnr)
    if selected == server then on_dir(root) end
  end
end

return {
  tsc = {
    settings = {
      ['js/ts'] = {
        inlayHints = {
          parameterNames = {
            enabled = 'literals',
            suppressWhenArgumentMatchesName = true,
          },
          parameterTypes = { enabled = true },
          variableTypes = { enabled = true },
          propertyDeclarationTypes = { enabled = true },
          functionLikeReturnTypes = { enabled = true },
          enumMemberValues = { enabled = true },
        },
      },
    },
    cmd = function(dispatchers, config)
      local workspace_tsc = vim.fs.joinpath(config.root_dir, 'node_modules', '.bin', 'tsc')
      local cmd = tsc_version(workspace_tsc) and workspace_tsc or 'tsc'
      return vim.lsp.rpc.start({ cmd, '--lsp', '--stdio' }, dispatchers)
    end,
    filetypes = { 'javascript', 'javascriptreact', 'typescript', 'typescriptreact' },
    root_dir = root_dir_for 'tsc',
  },

  vtsls = {
    settings = {
      vtsls = {
        autoUseWorkspaceTsdk = true,
      },
      typescript = {
        tsserver = {
          pluginPaths = {
            './node_modules',
          },
        },
        inlayHints = {
          parameterNames = {
            enabled = 'literals',
          },
          parameterTypes = { enabled = true },
          variableTypes = { enabled = true },
          propertyDeclarationTypes = { enabled = true },
          functionLikeReturnTypes = { enabled = true },
          enumMemberValues = { enabled = true },
        },
      },
    },
    root_dir = root_dir_for 'vtsls',
  },
}
