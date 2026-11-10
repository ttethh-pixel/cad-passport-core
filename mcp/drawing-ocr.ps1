param([Parameter(Mandatory=$true)][string]$ImagePath, [ValidateSet('sheet','tiles','fragment','ink','overlay')][string]$Mode='tiles', [string]$Box,
    [ValidateSet('auto','windows','tesseract')][string]$Engine='auto')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing,System.Runtime.WindowsRuntime
if ($Mode -in @('ink','overlay')) {
    $original = [Drawing.Bitmap]::new($ImagePath)
    try {
        if ([long]$original.Width * $original.Height -gt 25000000) { throw 'Drawing exceeds 25 megapixels.' }
        $limit = if ($Mode -eq 'ink') { 220 } else { 1400 }
        $scale = [Math]::Min(1.0, $limit / [Math]::Max($original.Width,$original.Height))
        $preview = [Drawing.Bitmap]::new([Math]::Max(1,[int]($original.Width*$scale)),[Math]::Max(1,[int]($original.Height*$scale)))
        try {
            $graphics = [Drawing.Graphics]::FromImage($preview)
            try {
                $graphics.Clear([Drawing.Color]::White)
                $graphics.DrawImage($original,0,0,$preview.Width,$preview.Height)
                if ($Mode -eq 'overlay') {
                    $fill = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(65,255,120,0))
                    $pen = [Drawing.Pen]::new([Drawing.Color]::DarkOrange,3)
                    try {
                        foreach ($region in $Box.Split(';',[StringSplitOptions]::RemoveEmptyEntries)) {
                            $x,$y,$w,$h = $region.Split(',') | ForEach-Object { [single]([int]$_ * $scale) }
                            $graphics.FillRectangle($fill,$x,$y,$w,$h)
                            $graphics.DrawRectangle($pen,$x,$y,$w,$h)
                        }
                    } finally { $fill.Dispose(); $pen.Dispose() }
                }
            } finally { $graphics.Dispose() }
            if ($Mode -eq 'overlay') {
                $memory = [IO.MemoryStream]::new()
                try {
                    $preview.Save($memory,[Drawing.Imaging.ImageFormat]::Png)
                    [Convert]::ToBase64String($memory.ToArray())
                } finally { $memory.Dispose() }
            } else {
                $rows = [int[]]::new($preview.Height)
                $columns = [int[]]::new($preview.Width)
                $dark = @(
                    for ($y=0;$y -lt $preview.Height;$y++) {
                        for ($x=0;$x -lt $preview.Width;$x++) {
                            $pixel = $preview.GetPixel($x,$y)
                            if (([int]$pixel.R + $pixel.G + $pixel.B) -lt 500) {
                                $rows[$y]++; $columns[$x]++
                                ,@($x,$y)
                            }
                        }
                    }
                )
                $points = @(
                    foreach ($point in $dark) {
                        $x,$y = $point
                        $nx = ($x + 0.5)/$preview.Width
                        $ny = ($y + 0.5)/$preview.Height
                        if ([Math]::Min($nx,1-$nx) -lt .015 -or [Math]::Min($ny,1-$ny) -lt .015) { continue }
                        if ([Math]::Min($nx,1-$nx) -lt .08 -and $columns[$x] -gt .75*$preview.Height) { continue }
                        if ([Math]::Min($ny,1-$ny) -lt .08 -and $rows[$y] -gt .75*$preview.Width) { continue }
                        ,@([int]($nx*$original.Width),[int]($ny*$original.Height))
                    }
                )
                @{width=$original.Width;height=$original.Height;points=$points} | ConvertTo-Json -Depth 4 -Compress
            }
        } finally { $preview.Dispose() }
    } finally { $original.Dispose() }
    return
}
if ($Mode -eq 'fragment') {
    $x,$y,$w,$h = $Box.Split(',') | ForEach-Object { [int]$_ }
    $source = [Drawing.Bitmap]::new($ImagePath)
    try {
        if ($x -lt 0 -or $y -lt 0 -or $w -lt 1 -or $h -lt 1 -or $x+$w -gt $source.Width -or $y+$h -gt $source.Height -or [long]$w*$h -gt 4000000) {
            throw 'Fragment is outside the drawing or exceeds 4 megapixels.'
        }
        $crop = $source.Clone([Drawing.Rectangle]::new($x,$y,$w,$h), [Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $memory = [IO.MemoryStream]::new()
        try {
            $crop.Save($memory,[Drawing.Imaging.ImageFormat]::Png)
            [Convert]::ToBase64String($memory.ToArray())
        } finally { $crop.Dispose(); $memory.Dispose() }
    } finally { $source.Dispose() }
    return
}
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Result($operation, [type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}
$tesseract = $null
if ($Engine -ne 'windows') {
    $bundled = Join-Path $PSScriptRoot 'ocr-runtime\tesseract.exe'
    foreach ($candidate in @($env:TFLEX_TESSERACT_EXE, $bundled, (Join-Path $env:ProgramFiles 'Tesseract-OCR\tesseract.exe'))) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { $tesseract = $candidate; break }
    }
    if (!$tesseract) { $tesseract = (Get-Command tesseract.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
}
if ($Engine -eq 'tesseract' -and !$tesseract) { throw 'Tesseract was not found.' }
$winOcr = $null
if ($tesseract) {
    $available = & $tesseract --list-langs 2>$null
    $language = if ('rus' -in $available -and 'eng' -in $available) { 'rus+eng' } elseif ('eng' -in $available) { 'eng' } elseif ('rus' -in $available) { 'rus' } else { $null }
    if (!$language) { throw 'Tesseract needs eng.traineddata or rus.traineddata.' }
} else {
    $winOcr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (!$winOcr) { throw 'Windows OCR language is unavailable. Install an OCR language in Windows Settings.' }
    $language = $winOcr.RecognizerLanguage.LanguageTag
}
function Read-ImageWords($filePath) {
    if ($tesseract) {
        $output = $filePath + '.ocr'
        $ErrorActionPreference = 'Continue'
        & $tesseract $filePath $output -l $language --psm 11 -c tessedit_create_tsv=1 2>$null
        if ($LASTEXITCODE -or !(Test-Path -LiteralPath "$output.tsv")) { throw 'Tesseract recognition failed.' }
        $rows = Get-Content -LiteralPath "$output.tsv" -Encoding UTF8 -ErrorAction Stop
        foreach ($row in $rows) {
            $cells = $row -split "`t", 12
            if ($cells.Count -eq 12 -and $cells[0] -eq '5' -and $cells[11]) {
                @{text=$cells[11]; box=@([int]$cells[6],[int]$cells[7],[int]$cells[8],[int]$cells[9])}
            }
        }
        return
    }
    $file = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($filePath)) ([Windows.Storage.StorageFile])
    $stream = Wait-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $software = Wait-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try { $result = Wait-Result ($winOcr.RecognizeAsync($software)) ([Windows.Media.Ocr.OcrResult]) }
        finally { $software.Dispose() }
        foreach ($line in $result.Lines) {
            foreach ($word in $line.Words) {
                $box = $word.BoundingRect
                @{text=$word.Text;box=@($box.X,$box.Y,$box.Width,$box.Height)}
            }
        }
    } finally { $stream.Dispose() }
}
$source = [Drawing.Image]::FromFile($ImagePath)
$temp = Join-Path ([IO.Path]::GetTempPath()) ('tflex-drawing-' + [guid]::NewGuid())
try {
    if ([long]$source.Width * $source.Height -gt 25000000) { throw 'Drawing exceeds 25 megapixels.' }
    New-Item -ItemType Directory -Path $temp | Out-Null
    $count = if ($Mode -eq 'tiles') { 3 } else { 1 }
    $regions = @(
        for ($row=0; $row -lt $count; $row++) {
            for ($column=0; $column -lt $count; $column++) {
                $x = [int][Math]::Floor([Math]::Max(0, $column - 0.24) * $source.Width / $count)
                $y = [int][Math]::Floor([Math]::Max(0, $row - 0.24) * $source.Height / $count)
                $right = [int][Math]::Ceiling([Math]::Min($count, $column + 1.24) * $source.Width / $count)
                $bottom = [int][Math]::Ceiling([Math]::Min($count, $row + 1.24) * $source.Height / $count)
                $width = $right - $x
                $height = $bottom - $y
                $id = "r$row-$column"
                $words = @(
                    $angles = if ($Mode -eq 'tiles') { @(0,90,270) } else { @(0) }
                    foreach ($angle in $angles) {
                        $scale = [Math]::Min($(if ($Mode -eq 'tiles') { 2.5 } else { 1.0 }),
                            [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [Math]::Max($width,$height))
                        $pixelWidth = [Math]::Max(1,[int][Math]::Floor($width*$scale))
                        $pixelHeight = [Math]::Max(1,[int][Math]::Floor($height*$scale))
                        $bitmap = [Drawing.Bitmap]::new($pixelWidth,$pixelHeight)
                        $graphics = [Drawing.Graphics]::FromImage($bitmap)
                        $attributes = [Drawing.Imaging.ImageAttributes]::new()
                        try {
                            if ($Mode -eq 'tiles') {
                                $contrast = [Drawing.Imaging.ColorMatrix]::new()
                                $contrast.Matrix00 = 1.6; $contrast.Matrix11 = 1.6; $contrast.Matrix22 = 1.6
                                $contrast.Matrix40 = -0.35; $contrast.Matrix41 = -0.35; $contrast.Matrix42 = -0.35
                                $attributes.SetColorMatrix($contrast)
                            }
                            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                            $graphics.DrawImage($source, [Drawing.Rectangle]::new(0,0,$pixelWidth,$pixelHeight),
                                $x,$y,$width,$height,[Drawing.GraphicsUnit]::Pixel,$attributes)
                        } finally { $attributes.Dispose(); $graphics.Dispose() }
                        try {
                            if ($angle -eq 90) { $bitmap.RotateFlip([Drawing.RotateFlipType]::Rotate90FlipNone) }
                            if ($angle -eq 270) { $bitmap.RotateFlip([Drawing.RotateFlipType]::Rotate270FlipNone) }
                            $filePath = Join-Path $temp "$id-$angle.png"
                            $bitmap.Save($filePath,[Drawing.Imaging.ImageFormat]::Png)
                        } finally { $bitmap.Dispose() }
                        foreach ($word in (Read-ImageWords $filePath)) {
                                    $a,$b,$w,$h = $word.box
                                    if ($angle -eq 90) { $a,$b,$w,$h = $b,($pixelHeight-$a-$w),$h,$w }
                                    if ($angle -eq 270) { $a,$b,$w,$h = ($pixelWidth-$b-$h),$a,$h,$w }
                                    @{text=$word.Text; angle=$angle; box=@(
                                        ($x+$a*$width/$pixelWidth),($y+$b*$height/$pixelHeight),
                                        ($w*$width/$pixelWidth),($h*$height/$pixelHeight))}
                        }
                    }
                )
                @{id=$id; box=@($x,$y,$width,$height); words=$words}
            }
        }
    )
    $engineName = if ($tesseract) { 'tesseract' } else { 'windows' }
    @{width=$source.Width;height=$source.Height;language=$language;engine=$engineName;regions=$regions} |
        ConvertTo-Json -Depth 8 -Compress
} finally {
    $source.Dispose()
    if (Test-Path -LiteralPath $temp) {
        Get-ChildItem -LiteralPath $temp -File | Remove-Item
        Remove-Item -LiteralPath $temp
    }
}
