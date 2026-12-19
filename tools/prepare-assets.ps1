# Optimises the supplied ROVA photos into web-ready JPEGs inside ../images
Add-Type -AssemblyName System.Drawing

$root   = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'images'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$src = 'C:\Users\Ahmed\Downloads'

function Save-Jpeg {
    param(
        [string]$InPath,
        [string]$OutPath,
        [int]$MaxW,
        [int]$MaxH,
        [int]$Quality = 86
    )

    $img = [System.Drawing.Image]::FromFile($InPath)

    $scale = [Math]::Min(1.0, [Math]::Min($MaxW / $img.Width, $MaxH / $img.Height))
    $w = [int][Math]::Round($img.Width * $scale)
    $h = [int][Math]::Round($img.Height * $scale)

    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($img, 0, 0, $w, $h)
    $g.Dispose()

    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
             Where-Object { $_.MimeType -eq 'image/jpeg' }
    $params = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter(
        [System.Drawing.Imaging.Encoder]::Quality, [long]$Quality)

    $bmp.Save($OutPath, $codec, $params)
    $bmp.Dispose()
    $img.Dispose()

    $kb = [math]::Round((Get-Item $OutPath).Length / 1KB)
    Write-Host ("{0,-14} {1,5}x{2,-5} {3,5} KB" -f (Split-Path $OutPath -Leaf), $w, $h, $kb)
}

# Product shots (portrait 3:4)
Save-Jpeg -InPath (Join-Path $src 'Duo Parfums ROVA Noir.jpg') -OutPath (Join-Path $outDir 'noir.jpg') -MaxW 900 -MaxH 1200 -Quality 88
Save-Jpeg -InPath (Join-Path $src 'Duo Parfums ROVA blanc.jpg') -OutPath (Join-Path $outDir 'blanc.jpg') -MaxW 900 -MaxH 1200 -Quality 88

# Hero / lifestyle (square)
Save-Jpeg -InPath (Join-Path $src ([string]([char]0x00C9) + 'l' + [char]0x00E9 + 'gance ROVA en Noir et Blanc.png')) -OutPath (Join-Path $outDir 'hero.jpg') -MaxW 1400 -MaxH 1400 -Quality 86

# Duo / bundle shot (landscape)
Save-Jpeg -InPath (Join-Path $src 'Duo Parfums ROVA Noir et Blanc.png') -OutPath (Join-Path $outDir 'duo.jpg') -MaxW 1600 -MaxH 1200 -Quality 84

# Open Graph image: crop the campaign visual to 1200x630
$ogSrc = Join-Path $src ('Publicit' + [char]0x00E9 + ' parfum ROVA Noir et Blanc.png')
if (Test-Path -LiteralPath $ogSrc) {
    $img = [System.Drawing.Image]::FromFile($ogSrc)
    $targetRatio = 1200 / 630
    $cropW = $img.Width
    $cropH = [int]($cropW / $targetRatio)
    if ($cropH -gt $img.Height) { $cropH = $img.Height; $cropW = [int]($cropH * $targetRatio) }
    $sx = [int](($img.Width - $cropW) / 2)
    $sy = [int](($img.Height - $cropH) / 2)

    $bmp = New-Object System.Drawing.Bitmap(1200, 630)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, 1200, 630)),
                (New-Object System.Drawing.Rectangle($sx, $sy, $cropW, $cropH)),
                [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
             Where-Object { $_.MimeType -eq 'image/jpeg' }
    $params = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter(
        [System.Drawing.Imaging.Encoder]::Quality, [long]86)
    $bmp.Save((Join-Path $outDir 'og.jpg'), $codec, $params)
    $bmp.Dispose(); $img.Dispose()
    Write-Host ("{0,-14} {1,5}x{2,-5} {3,5} KB" -f 'og.jpg', 1200, 630, [math]::Round((Get-Item (Join-Path $outDir 'og.jpg')).Length / 1KB))
}

Write-Host 'Done.'
