# 本地（Windows）构建并推送到本机 Docker 私服 + 可选打包 ~/.insight_eye 数据
# 用法示例：
#   .\deploy\docker\build-and-pack.ps1 -RegistryHost 192.168.1.100:5000
#   .\deploy\docker\build-and-pack.ps1 -RegistryHost 192.168.1.100:5000 -Tag v2.1.0 -SkipData

param(
    [string]$RegistryHost = "localhost:5000",
    [string]$Tag = "latest",
    [switch]$SkipData
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path "$PSScriptRoot\..\..").Path
$OutDir = "$PSScriptRoot\output"
$ImageRef = "$RegistryHost/insight-aitest`:$Tag"

Write-Host "[1/3] 构建 Docker 镜像 (linux/amd64): $ImageRef ..." -ForegroundColor Cyan
Push-Location $RepoRoot
try {
    docker buildx build --platform linux/amd64 -f deploy/docker/Dockerfile -t $ImageRef --load .
    if ($LASTEXITCODE -ne 0) { throw "Docker 镜像构建失败" }
} finally {
    Pop-Location
}

Write-Host "[2/3] 推送镜像到本机私服: $ImageRef ..." -ForegroundColor Cyan
docker push $ImageRef
if ($LASTEXITCODE -ne 0) {
    throw "推送失败！请确认本机私服已启动 (deploy/docker/registry-compose.yml) 且 Docker Desktop 已配置 insecure-registries: [`"$RegistryHost`"]"
}

if ($SkipData) {
    Write-Host "[3/3] 已指定 -SkipData，跳过本地 ~/.insight_eye 数据打包。" -ForegroundColor Yellow
} else {
    Write-Host "[3/3] 同步并打包本地 ~/.insight_eye 数据..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
    $DataDir = Join-Path $env:USERPROFILE ".insight_eye"
    if (-not (Test-Path $DataDir)) {
        throw "未找到本地数据目录: $DataDir"
    }

    # 尝试把 SQLite WAL 日志刷回主库（请确保本地 Insight-AITest 服务已停止）
    $PyCmd = if (Get-Command python -ErrorAction SilentlyContinue) { "python" } elseif (Get-Command py -ErrorAction SilentlyContinue) { "py" } else { $null }
    if ($PyCmd) {
        & $PyCmd -c "import glob, sqlite3, os; [sqlite3.connect(f).execute('PRAGMA wal_checkpoint(TRUNCATE);').close() for f in glob.glob(os.path.expanduser('~/.insight_eye/*.db'))]"
    } else {
        Write-Warning "未检测到 python/py，跳过 WAL checkpoint，请确保本地服务已完全停止后再打包。"
    }

    $DataTar = "$OutDir\insight_eye_data.tar.gz"
    Push-Location $env:USERPROFILE
    try {
        tar --exclude="__pycache__" --exclude="*.pyc" -czvf $DataTar .insight_eye
        if ($LASTEXITCODE -ne 0) { throw "数据打包失败" }
    } finally {
        Pop-Location
    }
    Write-Host "  数据包位置: $DataTar"
}

Write-Host "`n完成！Ubuntu 服务器可执行以下操作拉取并重启：" -ForegroundColor Green
Write-Host "  cd /opt/insight-aitest && docker compose pull && docker compose up -d"
