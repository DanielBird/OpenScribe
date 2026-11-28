# Builds the language model engine the desktop app ships (Phase 40, DECISIONS.md D63), as src-tauri/llm-runtime.json
# defines it: llama.cpp at a pinned release tag, built for Vulkan with the speech engines' CPU flags (AVX2, FMA, F16C,
# BMI2; no AVX-512, AVX-VNNI or native tuning), one set of DLLs (no GGML_BACKEND_DL), no CUDA, and none of llama.cpp's
# server, tools, examples, tests or common library. Into src-tauri/llm-runtime/ (gitignored), which pack-desktop.mjs
# stages in llm\ beside describe.exe.
#
# Its own folder because its ggml*.dll are not the speech engines': NeMo-Speech.cpp pins an older llama.cpp, and DLLs
# of the same name must never meet in one process (Phase 37, Task 3). ggml.dll imports ggml-vulkan.dll, which imports
# the graphics driver's vulkan-1.dll (never shipped), so this engine loads only where Vulkan does.
#
# The folder also gets the MSVC and OpenMP runtimes the DLLs import (msvcp140, vcruntime140, vcruntime140_1, vcomp140;
# ggml-cpu needs vcomp140 while GGML_OPENMP is on), copied from Visual Studio's redistributable folder, and a
# built.json: each file's size and SHA-256, which pack-desktop.mjs checks before staging them. The script refuses a
# definition or a build whose CMake flags or DLL imports aren't what llm-runtime.json says.
#
# Needs: Visual Studio 2022 with the C++ tools, CMake, Ninja, git and the LunarG Vulkan SDK of the version
# llm-runtime.json names (reference/local-llm.md, The engine). The first build takes about 15 minutes, most of it
# compiling the Vulkan shaders.
#
# Usage: npm run desktop:llm-runtime                          (clones and builds in .llm-runtime-build/)
#        npm run desktop:llm-runtime -- -Clean                 (removes the build folder first)
#        npm run desktop:llm-runtime -- -From <bin folder>     (copies an existing build of the same commit instead of
#                                                               building; its flags are checked when its CMakeCache.txt
#                                                               is beside bin\)
param([string]$From, [switch]$Clean, [string]$Definition)

$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
if (-not $Definition) { $Definition = Join-Path $Root 'src-tauri\llm-runtime.json' }
$Spec = Get-Content $Definition -Raw | ConvertFrom-Json
$Out = Join-Path $Root 'src-tauri\llm-runtime'
$Work = Join-Path $Root '.llm-runtime-build'
$BuildDir = Join-Path $Work 'build-vulkan'

$MustBeOff = 'GGML_NATIVE', 'GGML_AVX512', 'GGML_AVX_VNNI', 'GGML_CUDA', 'GGML_BACKEND_DL', 'GGML_CPU_ALL_VARIANTS',
  'LLAMA_BUILD_COMMON', 'LLAMA_BUILD_TESTS', 'LLAMA_BUILD_TOOLS', 'LLAMA_BUILD_EXAMPLES', 'LLAMA_BUILD_SERVER',
  'LLAMA_BUILD_APP', 'LLAMA_OPENSSL'
$MustBeOn = 'GGML_VULKAN', 'GGML_OPENMP', 'BUILD_SHARED_LIBS'

# The definition itself, before anything is cloned or built: each flag that must be off is passed off, each that must
# be on is passed on, so a default that changes in a later llama.cpp can't turn one back.
foreach ($flag in $MustBeOff + $MustBeOn) {
  $passed = @($Spec.cmakeArgs | Where-Object { $_ -match "^-D${flag}(:[A-Z]+)?=" })
  if ($passed.Count -ne 1) { throw "llm-runtime.json must pass -D$flag exactly once (found $($passed.Count))." }
  $on = $passed[0] -match '=(ON|TRUE|1)$'
  if ($MustBeOff -contains $flag -and $on) { throw "llm-runtime.json turns on $flag; the engine must be built without it." }
  if ($MustBeOn -contains $flag -and -not $on) { throw "llm-runtime.json doesn't turn on $flag; the engine needs it." }
}

$vsPath = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * `
  -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) { throw 'Visual Studio with the C++ tools is needed (vswhere found none).' }
$toolsets = Get-ChildItem (Join-Path $vsPath 'VC\Tools\MSVC') -Directory | Sort-Object { [version]$_.Name } -Descending
$dumpbin = Join-Path $toolsets[0].FullName 'bin\Hostx64\x64\dumpbin.exe'
if (-not (Test-Path $dumpbin)) { throw "dumpbin isn't at $dumpbin; it checks the engine's imports." }

# The newest redistributable at least as new as the toolset the DLLs were built with.
$redist = Get-ChildItem (Join-Path $vsPath 'VC\Redist\MSVC') -Directory |
  Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $redist -or [version]$redist.Name -lt [version]"$($Spec.msvcRuntime.minimumVersion).0") {
  throw "Visual Studio's redistributable MSVC runtime $($Spec.msvcRuntime.minimumVersion) or newer is needed."
}
$runtimeFrom = @{
  'msvcp140.dll' = 'x64\Microsoft.VC143.CRT'
  'vcruntime140.dll' = 'x64\Microsoft.VC143.CRT'
  'vcruntime140_1.dll' = 'x64\Microsoft.VC143.CRT'
  'vcomp140.dll' = 'x64\Microsoft.VC143.OpenMP'
}

# The Vulkan SDK, before anything is built. Shells opened before the SDK was installed don't have VULKAN_SDK, so read
# it from this process, then the machine's and the user's environment.
function Get-VulkanSdk {
  $sdk = $env:VULKAN_SDK
  if (-not $sdk) { $sdk = [Environment]::GetEnvironmentVariable('VULKAN_SDK', 'Machine') }
  if (-not $sdk) { $sdk = [Environment]::GetEnvironmentVariable('VULKAN_SDK', 'User') }
  if (-not $sdk -or -not (Test-Path (Join-Path $sdk 'Bin\glslc.exe'))) { return $null }
  return $sdk
}
$wanted = $Spec.vulkanSdk
$vulkanSdk = $null
if (-not $From) {
  $sdk = Get-VulkanSdk
  if (-not $sdk) {
    throw "The engine needs the LunarG Vulkan SDK ${wanted}: winget install --id KhronosGroup.VulkanSDK -e " +
      "--version $wanted, then open a new terminal."
  }
  $vulkanSdk = Split-Path $sdk -Leaf
  if ($vulkanSdk -ne $wanted) {
    throw "VULKAN_SDK is $sdk ($vulkanSdk), but llm-runtime.json names $wanted. Install $wanted, or check what the " +
      'new SDK changes in the engine and its notices, then update vulkanSdk.'
  }
  $env:VULKAN_SDK = $sdk
}

# What CMake actually used: refuse a build that turned on anything the laptop lacks, or left out what the engine needs.
function Assert-CMakeFlags($cacheFile) {
  $cache = Get-Content $cacheFile
  foreach ($flag in $MustBeOff) {
    $line = $cache | Where-Object { $_ -match "^${flag}:[A-Z]+=" }
    if ($line -and $line -notmatch '=(OFF|FALSE|0)$') { throw "CMake used $line; the engine must be built without it" }
  }
  foreach ($flag in $MustBeOn) {
    $line = $cache | Where-Object { $_ -match "^${flag}:[A-Z]+=" }
    if (-not $line -or $line -notmatch '=(ON|TRUE|1)$') {
      throw "CMake didn't use ${flag}=ON ($line); the engine must be built with it"
    }
  }
  return $cache
}

# Each engine file's imports: in the folder, or Windows' own (System32 or an API set). The chain llama.dll → ggml.dll →
# ggml-vulkan.dll → vulkan-1.dll (the driver's), and ggml-cpu.dll → vcomp140.dll (OpenMP).
function Assert-Imports($dir) {
  $here = Get-ChildItem $dir -File -Filter *.dll | ForEach-Object { $_.Name.ToLower() }
  $imports = @{}
  foreach ($name in $Spec.engineFiles) {
    $lines = & $dumpbin /nologo /dependents (Join-Path $dir $name)
    if ($LASTEXITCODE -ne 0) { throw "dumpbin couldn't read $name ($LASTEXITCODE)" }
    $deps = @($lines | Where-Object { $_ -match '^\s{4}(\S+\.dll)\s*$' } | ForEach-Object { $Matches[1].ToLower() })
    $imports[$name] = $deps
    foreach ($dep in $deps) {
      $windows = $dep -match '^(api|ext)-ms-' -or (Test-Path (Join-Path $env:SystemRoot "System32\$dep"))
      if ($here -notcontains $dep -and -not $windows) {
        throw "$name imports $dep, which isn't in $dir or Windows. Add it to engineFiles in llm-runtime.json."
      }
    }
  }
  $chain = @(
    @('llama.dll', 'ggml.dll'),
    @('ggml.dll', 'ggml-vulkan.dll'),
    @('ggml.dll', 'ggml-cpu.dll'),
    @('ggml-vulkan.dll', 'vulkan-1.dll'),
    @('ggml-cpu.dll', 'vcomp140.dll')
  )
  foreach ($link in $chain) {
    if ($imports[$link[0]] -notcontains $link[1]) { throw "$($link[0]) doesn't import $($link[1])." }
  }
  return $imports
}

$usedSdk = $null
if ($From) {
  $bin = (Resolve-Path $From).Path
  $source = "copied from $bin"
  $cacheFile = Join-Path (Split-Path $bin -Parent) 'CMakeCache.txt'
  if (Test-Path $cacheFile) {
    $cache = Assert-CMakeFlags $cacheFile
    # The SDK the copied build used, from the paths CMake found in it.
    $paths = $cache | Where-Object { $_ -match '^Vulkan_(GLSLC_EXECUTABLE|INCLUDE_DIR):' }
    $usedSdk = $paths | Where-Object { $_ -match 'VulkanSDK[\\/]([\d.]+)[\\/]' } | ForEach-Object { $Matches[1] } |
      Select-Object -First 1
    if ($usedSdk -and $usedSdk -ne $wanted) {
      throw "$bin was built with the Vulkan SDK $usedSdk, but llm-runtime.json names $wanted."
    }
  } else {
    Write-Warning "No CMakeCache.txt beside $bin, so its build flags weren't checked."
  }
} else {
  # The source, at the pinned commit. ggml is in the tree, so there are no submodules.
  $src = Join-Path $Work 'llama.cpp'
  New-Item -ItemType Directory -Force -Path $Work | Out-Null
  if (-not (Test-Path $src)) {
    git clone --branch $Spec.tag --depth 1 "$($Spec.repository).git" $src
    if ($LASTEXITCODE -ne 0) { throw "git clone failed ($LASTEXITCODE)" }
  }
  $head = (git -C $src rev-parse HEAD).Trim()
  if ($head -ne $Spec.commit) { throw "$src is at $head, expected $($Spec.commit). Remove it to clone $($Spec.tag) again." }

  # The MSVC x64 environment, from the newest toolset (VS's pinned v143 default can be older than the redistributable).
  $toolset = $toolsets[0].Name
  $vcvars = Join-Path $vsPath 'VC\Auxiliary\Build\vcvars64.bat'
  Write-Host "==> MSVC toolset $toolset"
  $envLines = & cmd.exe /c "`"$vcvars`" -vcvars_ver=$toolset >nul && set"
  if ($LASTEXITCODE -ne 0) { throw "vcvars64.bat failed ($LASTEXITCODE)" }
  foreach ($line in $envLines) {
    if ($line -match '^([^=]+)=(.*)$') { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process') }
  }

  if ($Clean -and (Test-Path $BuildDir)) { Remove-Item -Recurse -Force $BuildDir }
  Write-Host "==> Configuring in $BuildDir"
  # CMAKE_PREFIX_PATH: ggml-vulkan finds SPIRV-Headers' CMake config in the SDK's Lib\cmake.
  & cmake -S $src -B $BuildDir -G Ninja @($Spec.cmakeArgs) "-DCMAKE_PREFIX_PATH=$env:VULKAN_SDK"
  if ($LASTEXITCODE -ne 0) { throw "CMake configure failed ($LASTEXITCODE)" }
  Assert-CMakeFlags (Join-Path $BuildDir 'CMakeCache.txt') | Out-Null
  Write-Host '==> Building'
  $started = Get-Date
  & cmake --build $BuildDir --config Release
  if ($LASTEXITCODE -ne 0) { throw "The build failed ($LASTEXITCODE)" }
  Write-Host "==> Built in $([math]::Round(((Get-Date) - $started).TotalMinutes, 1)) minutes"
  $bin = Join-Path $BuildDir 'bin'
  $source = "built from $($Spec.repository) $($Spec.tag) ($($Spec.commit))"
  $usedSdk = $vulkanSdk
}

if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
foreach ($name in $Spec.engineFiles) {
  $file = Join-Path $bin $name
  if (-not (Test-Path $file)) { throw "$name isn't in $bin" }
  Copy-Item $file $Out
}
foreach ($name in $Spec.msvcRuntime.files) {
  Copy-Item (Join-Path $redist.FullName (Join-Path $runtimeFrom[$name] $name)) $Out
}
$imports = Assert-Imports $Out

$files = Get-ChildItem $Out -File -Filter *.dll | Sort-Object Name | ForEach-Object {
  [ordered]@{ name = $_.Name; bytes = $_.Length; sha256 = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() }
}
$built = [ordered]@{
  name = $Spec.name
  version = $Spec.version
  commit = $Spec.commit
  backend = 'vulkan'
  source = $source
  msvcRuntime = $redist.Name
  vulkanSdk = if ($usedSdk) { $usedSdk } else { 'unknown' }
  builtAt = (Get-Date).ToString('o')
  files = $files
}
$built | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $Out 'built.json')

foreach ($name in $Spec.engineFiles) { Write-Host "$name imports $($imports[$name] -join ', ')" }
$total = ($files | ForEach-Object { $_.bytes } | Measure-Object -Sum).Sum
Write-Host "$($files.Count) files in src-tauri\llm-runtime, $([math]::Round($total / 1MB, 1)) MB ($source)"
Write-Host "MSVC runtime $($redist.Name), Vulkan SDK $($built.vulkanSdk)."
