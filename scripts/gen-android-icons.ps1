param(
  [string]$SourcePng = "$PSScriptRoot\..\src-tauri\icons\icon.png",
  [string]$ResDir = "$PSScriptRoot\..\android\app\src\main\res"
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $SourcePng)) {
  throw "Source icon not found: $SourcePng"
}
if (-not (Test-Path $ResDir)) {
  throw "Android res dir not found: $ResDir"
}

$srcImg = [System.Drawing.Image]::FromFile((Resolve-Path $SourcePng))

function Save-ResizedPng {
  param(
    [System.Drawing.Image]$Img,
    [int]$Width,
    [int]$Height,
    [double]$InnerScale,
    [System.Drawing.Color]$BgColor,
    [string]$OutPath
  )
  $dir = Split-Path -Parent $OutPath
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $bmp = New-Object System.Drawing.Bitmap($Width, $Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear($BgColor)

  $minDim = [Math]::Min($Width, $Height)
  $targetSize = [int][Math]::Round($minDim * $InnerScale)
  $x = [int](($Width - $targetSize) / 2)
  $y = [int](($Height - $targetSize) / 2)
  $g.DrawImage($Img, $x, $y, $targetSize, $targetSize)
  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$transparent = [System.Drawing.Color]::FromArgb(0, 0, 0, 0)
$canvasBg = [System.Drawing.Color]::FromArgb(255, 9, 9, 11)     # #09090b
$railBg = [System.Drawing.Color]::FromArgb(255, 17, 17, 20)     # #111114

$densities = @{
  'mdpi'    = @{ icon = 48;  fg = 108 }
  'hdpi'    = @{ icon = 72;  fg = 162 }
  'xhdpi'   = @{ icon = 96;  fg = 216 }
  'xxhdpi'  = @{ icon = 144; fg = 324 }
  'xxxhdpi' = @{ icon = 192; fg = 432 }
}

foreach ($d in $densities.Keys) {
  $spec = $densities[$d]
  $mipDir = Join-Path $ResDir "mipmap-$d"
  Save-ResizedPng -Img $srcImg -Width $spec.icon -Height $spec.icon -InnerScale 1.0 -BgColor $railBg -OutPath (Join-Path $mipDir 'ic_launcher.png')
  Save-ResizedPng -Img $srcImg -Width $spec.icon -Height $spec.icon -InnerScale 0.92 -BgColor $railBg -OutPath (Join-Path $mipDir 'ic_launcher_round.png')
  Save-ResizedPng -Img $srcImg -Width $spec.fg -Height $spec.fg -InnerScale 0.64 -BgColor $transparent -OutPath (Join-Path $mipDir 'ic_launcher_foreground.png')
}

# Adaptive background color + XML descriptors
New-Item -ItemType Directory -Force -Path (Join-Path $ResDir 'drawable') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $ResDir 'mipmap-anydpi-v26') | Out-Null

@"
<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#111114" />
</shape>
"@ | Set-Content -Encoding UTF8 (Join-Path $ResDir 'drawable\ic_launcher_background.xml')

$adaptiveXml = @"
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
"@
$adaptiveXml | Set-Content -Encoding UTF8 (Join-Path $ResDir 'mipmap-anydpi-v26\ic_launcher.xml')
$adaptiveXml | Set-Content -Encoding UTF8 (Join-Path $ResDir 'mipmap-anydpi-v26\ic_launcher_round.xml')

# Dark #0e0d0c Splash screens
$splashes = @(
  @{ dir = 'drawable';           w = 480;  h = 800;  scale = 0.34 },
  @{ dir = 'drawable-port-mdpi'; w = 320;  h = 480;  scale = 0.36 },
  @{ dir = 'drawable-port-hdpi'; w = 480;  h = 800;  scale = 0.34 },
  @{ dir = 'drawable-port-xhdpi'; w = 720; h = 1280; scale = 0.30 },
  @{ dir = 'drawable-port-xxhdpi'; w = 960; h = 1600; scale = 0.28 },
  @{ dir = 'drawable-port-xxxhdpi'; w = 1280; h = 1920; scale = 0.26 },
  @{ dir = 'drawable-land-mdpi'; w = 480;  h = 320;  scale = 0.36 },
  @{ dir = 'drawable-land-hdpi'; w = 800;  h = 480;  scale = 0.34 },
  @{ dir = 'drawable-land-xhdpi'; w = 1280; h = 720; scale = 0.32 }
)

foreach ($sp in $splashes) {
  Save-ResizedPng -Img $srcImg -Width $sp.w -Height $sp.h -InnerScale $sp.scale -BgColor $canvasBg -OutPath (Join-Path $ResDir "$($sp.dir)\splash.png")
}

$srcImg.Dispose()
Write-Host 'Generated Android adaptive icons and dark splash screens cleanly.'
