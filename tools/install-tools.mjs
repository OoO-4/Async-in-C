#!/usr/bin/env node
/**
 * tools/install-tools.mjs
 *
 * 便携式安装本项目的测试工具链到仓库下的 .tools/ 目录（不写注册表、不需要管理员权限）。
 * 支持断点重跑：已安装且冒烟测试通过的包会跳过；GitHub 下载支持 Range 续传。
 *
 * 用法：
 *   node tools/install-tools.mjs                          # 安装全部
 *   node tools/install-tools.mjs --only=qemu-arm,cmake    # 只装指定包
 *   node tools/install-tools.mjs --force                  # 强制重新安装
 *   node tools/install-tools.mjs --list                   # 只列出清单
 *
 * 安装完成后：
 *   . .\.tools\env.ps1    # 把工具加入当前 PowerShell 会话的 PATH
 *
 * 网络说明（本项目开发环境实测）：
 *   - 部分网络只放行 pypi / npm 镜像；github.com 会被重置，GitHub 资产下载被限速到 ~50-150KB/s。
 *   - 因此：GitHub 资产走 REST API + 302 + Range 续传；CMake/Ninja 优先走 pypi wheel；
 *     Zig（clang 交叉编译器，作为 arm-none-eabi-gcc 的快速替代）走 npm 国内镜像。
 */

import {
  mkdirSync,
  createWriteStream,
  existsSync,
  rmSync,
  writeFileSync,
  renameSync,
  statSync,
  readdirSync,
} from 'node:fs';
import { dirname, join, resolve, basename, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const TOOLS = join(ROOT, '.tools');
const DOWNLOADS = join(TOOLS, 'downloads');
const NPM_CACHE = join(TOOLS, 'npm-cache');
const TAR = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const FORCE = process.argv.includes('--force');
const LIST_ONLY = process.argv.includes('--list');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '')
  .slice('--only='.length)
  .split(',')
  .filter(Boolean);
const GH_API = 'https://api.github.com';
const UA = 'async-in-c-tools-installer';
const PROGRESS_STEP = 10 * 1024 * 1024;
const STALL_MS = 180000;
const MAX_ATTEMPTS = 30;

/**
 * kind:
 *   github — repo + match + extractDir + smoke
 *   pypi   — pypi + wheel(正则) + extractDir + smoke
 *   npm    — npm + registry + extractDir + smoke
 * smoke: [可执行文件路径(相对 extractDir), 参数数组]；若路径不存在会按文件名递归搜索
 */
const PKGS = [
  {
    id: 'qemu-arm',
    desc: 'QEMU 9.2.4（qemu-system-arm：Cortex-M 板级仿真）',
    kind: 'github',
    repo: 'xpack-dev-tools/qemu-arm-xpack',
    match: /win32-x64\.zip$/,
    extractDir: TOOLS,
    smoke: ['xpack-qemu-arm-9.2.4-1/bin/qemu-system-arm.exe', ['--version']],
  },
  {
    id: 'cmake',
    desc: 'CMake 4.5.1（构建系统）',
    kind: 'pypi',
    pypi: 'cmake',
    wheel: /-win_amd64\.whl$/,
    extractDir: join(TOOLS, 'cmake'),
    smoke: ['cmake/data/bin/cmake.exe', ['--version']],
  },
  {
    id: 'ninja',
    desc: 'Ninja 1.13.2（CMake 生成器）',
    kind: 'pypi',
    pypi: 'ninja',
    wheel: /-win_amd64\.whl$/,
    extractDir: join(TOOLS, 'ninja'),
    smoke: ['ninja-1.13.2.data/scripts/ninja.exe', ['--version']],
  },
  {
    id: 'zig',
    desc: 'Zig 0.14（clang 交叉编译器；arm-none-eabi-gcc 的网络受限替代）',
    kind: 'npm',
    npm: '@ryoppippi/zig-win32-x64',
    registry: 'https://registry.npmmirror.com',
    extractDir: join(TOOLS, 'zig'),
    smoke: ['node_modules/@ryoppippi/zig-win32-x64/zig.exe', ['version']],
  },
  {
    id: 'arm-none-eabi-gcc',
    desc: 'ARM GNU Toolchain 15.2.1（Cortex-M 裸机编译/链接/gdb；320MB，慢速网络需较久）',
    kind: 'github',
    repo: 'xpack-dev-tools/arm-none-eabi-gcc-xpack',
    match: /win32-x64\.zip$/,
    extractDir: TOOLS,
    smoke: ['xpack-arm-none-eabi-gcc-15.2.1-1.1/bin/arm-none-eabi-gcc.exe', ['--version']],
  },
  {
    id: 'openocd',
    desc: 'OpenOCD 0.12.0（真机 SWD 调试，可选）',
    kind: 'github',
    repo: 'xpack-dev-tools/openocd-xpack',
    match: /win32-x64\.zip$/,
    extractDir: TOOLS,
    smoke: ['xpack-openocd-0.12.0-7/bin/openocd.exe', ['--version']],
  },
];

const pathDirs = [];
const log = (msg) => console.log(`[install-tools] ${msg}`);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ensureDir = (dir) => mkdirSync(dir, { recursive: true });

const SKIP_SCAN = new Set(['tmp', 'downloads', 'npm-cache', 'zig-cache-global', 'zig-cache-local']);

function findExecutable(dir, relPath) {
  const direct = join(dir, relPath);
  if (existsSync(direct)) return direct;
  const wanted = basename(relPath).toLowerCase();
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      continue; // 无权限/已删除的临时目录直接跳过
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (cur === dir && SKIP_SCAN.has(entry.name)) continue;
        stack.push(join(cur, entry.name));
      } else if (entry.name.toLowerCase() === wanted) {
        return join(cur, entry.name);
      }
    }
  }
  return null;
}

function run(cmd, args, cwd, env) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: env ? { ...process.env, ...env } : process.env });
  return r.status === 0;
}

/* ------------------------------ GitHub ------------------------------ */

async function ghJson(path) {
  const res = await fetch(`${GH_API}${path}`, {
    headers: { 'user-agent': UA, accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}`);
  return res.json();
}

async function resolveAsset(repo, match) {
  const rel = await ghJson(`/repos/${repo}/releases/latest`);
  const asset = (rel.assets || []).find((a) => match.test(a.name));
  if (!asset) throw new Error(`release ${rel.tag_name} 中找不到匹配 ${match} 的资产`);
  log(`  资产: ${asset.name} (${(asset.size / 1048576).toFixed(1)} MB)`);
  return { name: asset.name, url: `${GH_API}/repos/${repo}/releases/assets/${asset.id}` };
}

async function resolveSignedUrl(assetApiUrl) {
  const res = await fetch(assetApiUrl, {
    headers: { 'user-agent': UA, accept: 'application/octet-stream' },
    redirect: 'manual',
    signal: AbortSignal.timeout(60000),
  });
  if (res.status >= 300 && res.status < 400 && res.headers.get('location')) return res.headers.get('location');
  if (res.status === 200) return assetApiUrl;
  throw new Error(`资产解析失败: HTTP ${res.status}`);
}

/** Range 续传 + 停滞检测 + 重连 */
async function downloadResumable(assetApiUrl, dest) {
  const part = dest + '.part';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const have = existsSync(part) ? statSync(part).size : 0;
    try {
      const signed = await resolveSignedUrl(assetApiUrl);
      const headers = { 'user-agent': UA };
      if (have > 0) headers.range = `bytes=${have}-`;
      const ctl = new AbortController();
      let lastData = Date.now();
      const watchdog = setInterval(() => {
        if (Date.now() - lastData > STALL_MS) ctl.abort();
      }, 5000);
      let res;
      try {
        res = await fetch(signed, { headers, redirect: 'follow', signal: ctl.signal });
      } finally {
        clearInterval(watchdog);
      }
      const append = have > 0 && res.status === 206;
      if (have > 0 && !append && res.status === 200) rmSync(part, { force: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length') || 0) + (append ? have : 0);
      let received = append ? have : 0;
      let lastReport = received;
      const out = createWriteStream(part, append ? { flags: 'a' } : undefined);
      try {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          lastData = Date.now();
          received += value.length;
          if (!out.write(value)) await new Promise((ok) => out.once('drain', ok));
          if (received - lastReport > PROGRESS_STEP) {
            lastReport = received;
            const pct = total ? ((received / total) * 100).toFixed(0) + '%' : `${(received / 1048576).toFixed(0)}MB`;
            log(`  下载 ${pct} (${(received / 1048576).toFixed(1)} MB)`);
          }
        }
      } finally {
        await new Promise((ok) => out.end(ok));
      }
      renameSync(part, dest);
      return received;
    } catch (err) {
      const haveNow = existsSync(part) ? statSync(part).size : 0;
      log(`  下载中断（已 ${(haveNow / 1048576).toFixed(2)} MB，第 ${attempt}/${MAX_ATTEMPTS} 次重连）: ${err.message}`);
      if (attempt === MAX_ATTEMPTS) throw err;
      await sleep(3000);
    }
  }
  throw new Error('下载失败');
}

async function installGithub(pkg) {
  const asset = await resolveAsset(pkg.repo, pkg.match);
  const archive = join(DOWNLOADS, asset.name);
  if (!existsSync(archive)) {
    log(`  下载 ${asset.name}`);
    const bytes = await downloadResumable(asset.url, archive);
    log(`  下载完成 ${(bytes / 1048576).toFixed(1)} MB`);
  } else {
    log(`  复用已下载的 ${asset.name}`);
  }
  log(`  解压到 ${pkg.extractDir}`);
  if (!run(TAR, ['-xf', archive, '-C', pkg.extractDir], pkg.extractDir)) throw new Error(`解压失败: ${archive}`);
  rmSync(archive, { force: true });
}

/* ------------------------------- PyPI ------------------------------- */

async function downloadStream(url, dest) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const out = createWriteStream(dest + '.part');
  for await (const chunk of res.body) {
    if (!out.write(chunk)) await new Promise((ok) => out.once('drain', ok));
  }
  await new Promise((ok) => out.end(ok));
  renameSync(dest + '.part', dest);
}

async function installPypi(pkg) {
  const meta = await (await fetch(`https://pypi.org/pypi/${pkg.pypi}/json`, { headers: { 'user-agent': UA } })).json();
  const wheel = (meta.urls || []).find((u) => pkg.wheel.test(u.filename));
  if (!wheel) throw new Error(`PyPI 上找不到匹配 ${pkg.wheel} 的 wheel`);
  log(`  wheel: ${wheel.filename} (${(wheel.size / 1048576).toFixed(1)} MB)`);
  const file = join(DOWNLOADS, wheel.filename);
  ensureDir(DOWNLOADS);
  if (!existsSync(file)) await downloadStream(wheel.url, file);
  if (!run(TAR, ['-xf', file, '-C', pkg.extractDir], pkg.extractDir)) throw new Error(`解压失败: ${file}`);
  rmSync(file, { force: true });
}

/* -------------------------------- npm ------------------------------- */

function installNpm(pkg) {
  ensureDir(TOOLS);
  ensureDir(join(TOOLS, 'tmp'));
  const ok = run(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['install', '--prefix', pkg.extractDir, '--cache', NPM_CACHE, '--registry', pkg.registry,
      '--no-save', '--no-audit', '--no-fund', pkg.npm],
    ROOT,
    { TMP: join(TOOLS, 'tmp'), TEMP: join(TOOLS, 'tmp') },
  );
  if (!ok) throw new Error('npm install 失败');
}

/* ------------------------------ 统一流程 ----------------------------- */

async function installOne(pkg) {
  const exe = findExecutable(pkg.extractDir, pkg.smoke[0]);
  if (!FORCE && exe && run(exe, pkg.smoke[1], pkg.extractDir)) {
    log(`✔ ${pkg.id} 已安装，跳过`);
    pathDirs.push(dirname(exe));
    return true;
  }
  log(`→ 安装 ${pkg.id}：${pkg.desc}`);
  ensureDir(pkg.extractDir);
  try {
    if (pkg.kind === 'github') await installGithub(pkg);
    else if (pkg.kind === 'pypi') await installPypi(pkg);
    else if (pkg.kind === 'npm') installNpm(pkg);
    else throw new Error(`未知 kind: ${pkg.kind}`);
  } catch (err) {
    log(`✘ ${pkg.id} 失败: ${err.message}`);
    return false;
  }
  const installed = findExecutable(pkg.extractDir, pkg.smoke[0]);
  if (!installed) {
    log(`✘ ${pkg.id} 安装后找不到 ${basename(pkg.smoke[0])}`);
    return false;
  }
  const ok = run(installed, pkg.smoke[1], pkg.extractDir);
  log(ok ? `✔ ${pkg.id} 冒烟测试通过` : `✘ ${pkg.id} 冒烟测试失败`);
  if (ok) pathDirs.push(dirname(installed));
  return ok;
}

function writeEnv() {
  // 无论本次 --only 装了哪些，env.ps1 都汇总所有已安装工具
  const dirs = [
    ...new Set(
      PKGS.map((pkg) => findExecutable(pkg.extractDir, pkg.smoke[0]))
        .filter(Boolean)
        .map((exe) => dirname(exe)),
    ),
  ];
  writeFileSync(
    join(TOOLS, 'env.ps1'),
    [
      '# Generated by tools/install-tools.mjs',
      '# Usage: . .\\.tools\\env.ps1',
      '$toolsRoot = $PSScriptRoot',
      '$env:PATH = (@(',
      dirs
        .map((d) => `  (Join-Path $toolsRoot '${relative(TOOLS, d).replace(/'/g, "''")}')`)
        .join(',\n'),
      ") -join ';') + ';' + $env:PATH",
      '',
    ].join('\n'),
    'utf8',
  );
  log(`已生成 ${join(TOOLS, 'env.ps1')}`);
  const report = ['# 本地测试工具链（.tools/，已 gitignore）', ''];
  for (const pkg of PKGS) report.push(`- **${pkg.id}** — ${pkg.desc}`);
  report.push('', '重新安装/修复: `node tools/install-tools.mjs --force`');
  writeFileSync(join(TOOLS, 'TOOLCHAIN.md'), report.join('\n'), 'utf8');
}

async function main() {
  log(`仓库: ${ROOT}`);
  log(`工具目录: ${TOOLS}`);
  if (LIST_ONLY) {
    for (const pkg of PKGS) log(`- ${pkg.id}: ${pkg.desc}`);
    return 0;
  }
  ensureDir(TOOLS);
  ensureDir(join(TOOLS, 'tmp'));
  const targets = ONLY.length ? PKGS.filter((p) => ONLY.includes(p.id)) : PKGS;
  const results = [];
  for (const pkg of targets) results.push([pkg.id, await installOne(pkg)]);
  writeEnv();
  log('');
  log('==== 安装结果 ====');
  for (const [id, ok] of results) log(`${ok ? '✔' : '✘'} ${id}`);
  const failed = results.filter(([, ok]) => !ok).map(([id]) => id);
  if (failed.length) {
    log(`失败: ${failed.join(', ')}`);
    return 1;
  }
  log('完成。执行 `. .\\.tools\\env.ps1` 后即可使用。');
  return 0;
}

main().then((code) => process.exit(code));
