param(
    [string]$SourceRoot = "C:\Users\roblo\Documents\PROJEKT CODE\crate-icons",
    [string]$OutDir = (Join-Path $PSScriptRoot "..\src-tauri\icons\variants")
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$pngMagic = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}
$resolvedOutDir = (Resolve-Path -LiteralPath $OutDir).Path

function Get-PngBytesForSize {
    param(
        [string]$VariantDir,
        [System.Drawing.Image]$MasterImage,
        [int]$Size
    )

    $exactPath = Join-Path $VariantDir "$Size px.png"
    if (Test-Path -LiteralPath $exactPath) {
        return ,([System.IO.File]::ReadAllBytes($exactPath))
    }

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.Clear([System.Drawing.Color]::Transparent)
            $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
            $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
            $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

            $attrs = New-Object System.Drawing.Imaging.ImageAttributes
            try {
                $attrs.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
                $destRect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)
                $g.DrawImage($MasterImage, $destRect, 0, 0, $MasterImage.Width, $MasterImage.Height, [System.Drawing.GraphicsUnit]::Pixel, $attrs)
            } finally {
                $attrs.Dispose()
            }
        } finally {
            $g.Dispose()
        }

        $ms = New-Object System.IO.MemoryStream
        try {
            $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            return ,($ms.ToArray())
        } finally {
            $ms.Dispose()
        }
    } finally {
        $bmp.Dispose()
    }
}

foreach ($n in 1..4) {
    $variantDir = Join-Path $SourceRoot "icon-$n"
    $masterPath = Join-Path $variantDir "1024 px.png"
    if (-not (Test-Path -LiteralPath $masterPath)) {
        throw "Missing master PNG: $masterPath"
    }

    $masterBytes = [System.IO.File]::ReadAllBytes($masterPath)
    $masterStream = New-Object System.IO.MemoryStream(,$masterBytes)
    try {
        $masterImg = [System.Drawing.Image]::FromStream($masterStream)
        try {
            $entries = New-Object System.Collections.Generic.List[object]
            foreach ($sz in $sizes) {
                $pngBytes = Get-PngBytesForSize -VariantDir $variantDir -MasterImage $masterImg -Size $sz
                if ($pngBytes.Length -lt 8) {
                    throw "PNG payload too small for icon$n ${sz}x${sz}"
                }
                for ($b = 0; $b -lt 8; $b++) {
                    if ($pngBytes[$b] -ne $pngMagic[$b]) {
                        throw "Invalid PNG signature for icon$n ${sz}x${sz}"
                    }
                }
                $entries.Add([PSCustomObject]@{
                    Size  = [int]$sz
                    Bytes = [byte[]]$pngBytes
                }) | Out-Null
            }
        } finally {
            $masterImg.Dispose()
        }
    } finally {
        $masterStream.Dispose()
    }

    $icoPath = Join-Path $resolvedOutDir "icon$n.ico"
    $outStream = New-Object System.IO.MemoryStream
    try {
        $bw = New-Object System.IO.BinaryWriter($outStream)
        try {
            # ICONDIR header (6 bytes)
            $bw.Write([uint16]0)
            $bw.Write([uint16]1)
            $bw.Write([uint16]$entries.Count)

            # ICONDIRENTRY array (16 bytes per entry)
            [uint32]$offset = 6 + (16 * $entries.Count)
            foreach ($entry in $entries) {
                [byte]$dim = if ($entry.Size -ge 256) { 0 } else { [byte]$entry.Size }
                [uint32]$len = [uint32]$entry.Bytes.Length

                $bw.Write($dim)          # bWidth
                $bw.Write($dim)          # bHeight
                $bw.Write([byte]0)       # bColorCount
                $bw.Write([byte]0)       # bReserved
                $bw.Write([uint16]0)     # wPlanes
                $bw.Write([uint16]32)    # wBitCount
                $bw.Write($len)          # dwBytesInRes
                $bw.Write($offset)       # dwImageOffset

                $offset += $len
            }
            $bw.Flush()

            # Write raw PNG payloads directly to the underlying stream
            foreach ($entry in $entries) {
                $outStream.Write($entry.Bytes, 0, $entry.Bytes.Length)
            }
            $outStream.Flush()

            $icoBytes = $outStream.ToArray()
            if ($icoBytes.Length -ne $offset) {
                throw "ICO length mismatch for icon${n}.ico: actual=$($icoBytes.Length) expected=$offset"
            }
            [System.IO.File]::WriteAllBytes($icoPath, $icoBytes)
        } finally {
            $bw.Dispose()
        }
    } finally {
        $outStream.Dispose()
    }

    # Verify generated ICO loads cleanly via System.Drawing.Icon
    $ico = [System.Drawing.Icon]::new($icoPath)
    try {
        Write-Host ("Generated {0} ({1} bytes, {2} sizes, System.Drawing.Icon OK: {3}x{4})" -f $icoPath, (Get-Item $icoPath).Length, $entries.Count, $ico.Width, $ico.Height)
    } finally {
        $ico.Dispose()
    }
}
