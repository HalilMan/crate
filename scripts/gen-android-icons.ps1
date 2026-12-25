param(
  [string]$MobileIconsRoot = "C:\Users\roblo\Pictures\Crate Icons\mobile",
  [string]$ResDir = "$PSScriptRoot\..\android\app\src\main\res"
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $MobileIconsRoot)) {
  throw "Mobile icons root dir not found: $MobileIconsRoot"
}
if (-not (Test-Path $ResDir)) {
  throw "Android res dir not found: $ResDir"
}

function Save-SingleLayerPng {
  param(
    [System.Drawing.Image]$Img,
    [int]$Width,
    [int]$Height,
    [System.Drawing.Color]$ClearColor,
    [string]$OutPath
  )
  $dir = Split-Path -Parent $OutPath
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $bmp = New-Object System.Drawing.Bitmap($Width, $Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear($ClearColor)
  $g.DrawImage($Img, 0, 0, $Width, $Height)
  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Save-CompositeIconPng {
  param(
    [System.Drawing.Image]$Bg,
    [System.Drawing.Image]$Fg,
    [int]$Size,
    [bool]$RoundMask,
    [string]$OutPath
  )
  $dir = Split-Path -Parent $OutPath
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

  if ($RoundMask) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse(0, 0, $Size, $Size)
    $g.SetClip($path)
  }

  # Crop center 72/108 (safe adaptive viewport) from 108dp source layers so legacy icon fills cleanly
  $srcW = $Bg.Width
  $srcH = $Bg.Height
  $cropRatio = 72.0 / 108.0
  $cropW = [int][Math]::Round($srcW * $cropRatio)
  $cropH = [int][Math]::Round($srcH * $cropRatio)
  $cropX = [int](($srcW - $cropW) / 2)
  $cropY = [int](($srcH - $cropH) / 2)
  $srcRect = New-Object System.Drawing.Rectangle($cropX, $cropY, $cropW, $cropH)
  $dstRect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)

  $g.DrawImage($Bg, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)

  $fgSrcW = $Fg.Width
  $fgSrcH = $Fg.Height
  $fgCropW = [int][Math]::Round($fgSrcW * $cropRatio)
  $fgCropH = [int][Math]::Round($fgSrcH * $cropRatio)
  $fgCropX = [int](($fgSrcW - $fgCropW) / 2)
  $fgCropY = [int](($fgSrcH - $fgCropH) / 2)
  $fgSrcRect = New-Object System.Drawing.Rectangle($fgCropX, $fgCropY, $fgCropW, $fgCropH)
  $g.DrawImage($Fg, $dstRect, $fgSrcRect, [System.Drawing.GraphicsUnit]::Pixel)

  if ($RoundMask) {
    $g.ResetClip()
    $path.Dispose()
  }

  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Save-CompositeSplashPng {
  param(
    [System.Drawing.Image]$Bg,
    [System.Drawing.Image]$Fg,
    [int]$Width,
    [int]$Height,
    [double]$InnerScale,
    [System.Drawing.Color]$CanvasColor,
    [string]$OutPath
  )
  $dir = Split-Path -Parent $OutPath
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $bmp = New-Object System.Drawing.Bitmap($Width, $Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear($CanvasColor)

  $minDim = [Math]::Min($Width, $Height)
  $targetSize = [int][Math]::Round($minDim * $InnerScale)
  $x = [int](($Width - $targetSize) / 2)
  $y = [int](($Height - $targetSize) / 2)

  # Render rounded squircle badge of bg + fg on obsidian canvas
  $badge = New-Object System.Drawing.Bitmap($targetSize, $targetSize, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $bgG = [System.Drawing.Graphics]::FromImage($badge)
  $bgG.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $bgG.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $bgG.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $bgG.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))

  $r = [int][Math]::Round($targetSize * 0.22)
  $d = $r * 2
  $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
  $gp.AddArc(0, 0, $d, $d, 180, 90)
  $gp.AddArc($targetSize - $d, 0, $d, $d, 270, 90)
  $gp.AddArc($targetSize - $d, $targetSize - $d, $d, $d, 0, 90)
  $gp.AddArc(0, $targetSize - $d, $d, $d, 90, 90)
  $gp.CloseFigure()
  $bgG.SetClip($gp)

  $cropRatio = 72.0 / 108.0
  $bgRect = New-Object System.Drawing.Rectangle([int](($Bg.Width * (1 - $cropRatio)) / 2), [int](($Bg.Height * (1 - $cropRatio)) / 2), [int]($Bg.Width * $cropRatio), [int]($Bg.Height * $cropRatio))
  $fgRect = New-Object System.Drawing.Rectangle([int](($Fg.Width * (1 - $cropRatio)) / 2), [int](($Fg.Height * (1 - $cropRatio)) / 2), [int]($Fg.Width * $cropRatio), [int]($Fg.Height * $cropRatio))
  $dst = New-Object System.Drawing.Rectangle(0, 0, $targetSize, $targetSize)
  $bgG.DrawImage($Bg, $dst, $bgRect, [System.Drawing.GraphicsUnit]::Pixel)
  $bgG.DrawImage($Fg, $dst, $fgRect, [System.Drawing.GraphicsUnit]::Pixel)
  $bgG.ResetClip()
  $gp.Dispose()
  $bgG.Dispose()

  $g.DrawImage($badge, $x, $y, $targetSize, $targetSize)
  $badge.Dispose()
  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Write-AdaptiveXml {
  param(
    [string]$BaseName,
    [string]$AnyDpiDir
  )
  $xml = @"
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/${BaseName}_background" />
    <foreground android:drawable="@mipmap/${BaseName}_foreground" />
    <monochrome android:drawable="@mipmap/${BaseName}_monochrome" />
</adaptive-icon>
"@
  $xml | Set-Content -Encoding UTF8 (Join-Path $AnyDpiDir "${BaseName}.xml")
  $xml | Set-Content -Encoding UTF8 (Join-Path $AnyDpiDir "${BaseName}_round.xml")
}

$transparent = [System.Drawing.Color]::FromArgb(0, 0, 0, 0)
$canvasBg = [System.Drawing.Color]::FromArgb(255, 14, 13, 12) # #0e0d0c (@color/crateBackground)

$densities = @{
  'mdpi'    = @{ icon = 48;  layer = 108 }
  'hdpi'    = @{ icon = 72;  layer = 162 }
  'xhdpi'   = @{ icon = 96;  layer = 216 }
  'xxhdpi'  = @{ icon = 144; layer = 324 }
  'xxxhdpi' = @{ icon = 192; layer = 432 }
}

$anyDpiDir = Join-Path $ResDir 'mipmap-anydpi-v26'
New-Item -ItemType Directory -Force -Path $anyDpiDir | Out-Null

foreach ($idx in 1..4) {
  $variantDir = Join-Path $MobileIconsRoot "icon-$idx"
  $bgPath     = Join-Path $variantDir "icon-$idx-bg.png"
  $fgPath     = Join-Path $variantDir "icon-$idx-fg.png"
  $monoPath   = Join-Path $variantDir "icon-$idx-mono.png"

  foreach ($p in @($bgPath, $fgPath, $monoPath)) {
    if (-not (Test-Path $p)) {
      throw "Adaptive icon layer not found for icon-${idx}: $p"
    }
  }

  $bgImg   = [System.Drawing.Image]::FromFile((Resolve-Path $bgPath))
  $fgImg   = [System.Drawing.Image]::FromFile((Resolve-Path $fgPath))
  $monoImg = [System.Drawing.Image]::FromFile((Resolve-Path $monoPath))

  $baseName = "ic_launcher_icon$idx"

  foreach ($d in $densities.Keys) {
    $spec = $densities[$d]
    $mipDir = Join-Path $ResDir "mipmap-$d"

    # Variant legacy fallback icons
    Save-CompositeIconPng -Bg $bgImg -Fg $fgImg -Size $spec.icon -RoundMask $false -OutPath (Join-Path $mipDir "${baseName}.png")
    Save-CompositeIconPng -Bg $bgImg -Fg $fgImg -Size $spec.icon -RoundMask $true  -OutPath (Join-Path $mipDir "${baseName}_round.png")

    # Variant adaptive layers (background, foreground, monochrome)
    Save-SingleLayerPng -Img $bgImg   -Width $spec.layer -Height $spec.layer -ClearColor $transparent -OutPath (Join-Path $mipDir "${baseName}_background.png")
    Save-SingleLayerPng -Img $fgImg   -Width $spec.layer -Height $spec.layer -ClearColor $transparent -OutPath (Join-Path $mipDir "${baseName}_foreground.png")
    Save-SingleLayerPng -Img $monoImg -Width $spec.layer -Height $spec.layer -ClearColor $transparent -OutPath (Join-Path $mipDir "${baseName}_monochrome.png")

    # Keep base ic_launcher synced with icon-1 for default application icon & notifications
    if ($idx -eq 1) {
      Save-CompositeIconPng -Bg $bgImg -Fg $fgImg -Size $spec.icon -RoundMask $false -OutPath (Join-Path $mipDir 'ic_launcher.png')
      Save-CompositeIconPng -Bg $bgImg -Fg $fgImg -Size $spec.icon -RoundMask $true  -OutPath (Join-Path $mipDir 'ic_launcher_round.png')
      Save-SingleLayerPng -Img $bgImg   -Width $spec.layer -Height $spec.layer -ClearColor $transparent -OutPath (Join-Path $mipDir 'ic_launcher_background.png')
      Save-SingleLayerPng -Img $fgImg   -Width $spec.layer -Height $spec.layer -ClearColor $transparent -OutPath (Join-Path $mipDir 'ic_launcher_foreground.png')
      Save-SingleLayerPng -Img $monoImg -Width $spec.layer -Height $spec.layer -ClearColor $transparent -OutPath (Join-Path $mipDir 'ic_launcher_monochrome.png')
    }
  }

  Write-AdaptiveXml -BaseName $baseName -AnyDpiDir $anyDpiDir

  if ($idx -eq 1) {
    Write-AdaptiveXml -BaseName 'ic_launcher' -AnyDpiDir $anyDpiDir

    # Dark #0e0d0c Splash screens (1:1 centered badge, never stretched)
    $splashes = @(
      @{ dir = 'drawable';              w = 480;  h = 800;  scale = 0.34 },
      @{ dir = 'drawable-port-mdpi';    w = 320;  h = 480;  scale = 0.36 },
      @{ dir = 'drawable-port-hdpi';    w = 480;  h = 800;  scale = 0.34 },
      @{ dir = 'drawable-port-xhdpi';   w = 720;  h = 1280; scale = 0.30 },
      @{ dir = 'drawable-port-xxhdpi';  w = 960;  h = 1600; scale = 0.28 },
      @{ dir = 'drawable-port-xxxhdpi'; w = 1280; h = 1920; scale = 0.26 },
      @{ dir = 'drawable-land-mdpi';    w = 480;  h = 320;  scale = 0.36 },
      @{ dir = 'drawable-land-hdpi';    w = 800;  h = 480;  scale = 0.34 },
      @{ dir = 'drawable-land-xhdpi';   w = 1280; h = 720;  scale = 0.32 },
      @{ dir = 'drawable-land-xxhdpi';  w = 1600; h = 960;  scale = 0.30 },
      @{ dir = 'drawable-land-xxxhdpi'; w = 1920; h = 1280; scale = 0.28 }
    )

    foreach ($sp in $splashes) {
      Save-CompositeSplashPng -Bg $bgImg -Fg $fgImg -Width $sp.w -Height $sp.h -InnerScale $sp.scale -CanvasColor $canvasBg -OutPath (Join-Path $ResDir "$($sp.dir)\splash.png")
    }
  }

  $bgImg.Dispose()
  $fgImg.Dispose()
  $monoImg.Dispose()
}

Write-Host 'Generated Android adaptive icons for icon-1..icon-4 (bg/fg/mono), legacy fallbacks, and dark splash screens.'
