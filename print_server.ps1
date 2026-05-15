# Photobooth Silent Print Server
# Upgraded for 100% zero-popup native background printing.

$port = 3000
$printerName = "DS-RX1"

# Required for background drawing APIs
Add-Type -AssemblyName System.Drawing

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")

try {
    $listener.Start()
    Write-Host "--------------------------------------------------" -ForegroundColor Cyan
    Write-Host "Photobooth Silent Print Server Active!" -ForegroundColor Green
    Write-Host "Listening on: http://localhost:$port/"
    Write-Host "Target Printer: $printerName"
    Write-Host "Keep this window open to allow automatic printing."
    Write-Host "--------------------------------------------------" -ForegroundColor Cyan
}
catch {
    Write-Host "ERROR: Could not start listener. Make sure port $port is not in use." -ForegroundColor Red
    exit
}

while ($listener.IsListening) {
    $context = $listener.GetContext()
    $request = $context.Request
    $response = $context.Response

    # Add CORS headers so the browser allows the request
    $response.AddHeader("Access-Control-Allow-Origin", "*")
    $response.AddHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
    $response.AddHeader("Access-Control-Allow-Headers", "Content-Type")

    if ($request.HttpMethod -eq "OPTIONS") {
        $response.StatusCode = 200
        $response.Close()
        continue
    }

    if ($request.HttpMethod -eq "POST" -and $request.Url.AbsolutePath -eq "/print") {
        Write-Host "$(Get-Date -Format 'HH:mm:ss') - Received print request..." -ForegroundColor Yellow
        
        try {
            $reader = New-Object System.IO.StreamReader($request.InputStream)
            $body = $reader.ReadToEnd()
            
            # Extract base64 data
            if ($body -match 'base64,(.*)') {
                $base64 = $matches[1]
                $bytes = [System.Convert]::FromBase64String($base64)
                
                # Convert bytes to memory stream instead of saving files to disk (faster)
                $ms = New-Object System.IO.MemoryStream($bytes, 0, $bytes.Length)
                $image = [System.Drawing.Image]::FromStream($ms)

                # Initialize Silent Print Document
                Write-Host "Spooling image natively to: $printerName" -ForegroundColor DarkGray
                $printDoc = New-Object System.Drawing.Printing.PrintDocument
                $printDoc.PrinterSettings.PrinterName = $printerName
                
                if (-not $printDoc.PrinterSettings.IsValid) {
                    throw "Printer '$printerName' not found or invalid. Please check the name in the script."
                }

                # Force zero margins
                $printDoc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0,0,0,0)
                $printDoc.OriginAtMargins = $false
                $printDoc.PrintController = New-Object System.Drawing.Printing.StandardPrintController

                # --- NEW: Automatic Paper Size Selection ---
                $imgAspect = $image.Width / $image.Height
                $matches = @()
                
                foreach ($ps in $printDoc.PrinterSettings.PaperSizes) {
                    $psAspect = $ps.Width / $ps.Height
                    if ([Math]::Abs($psAspect - $imgAspect) -lt 0.05) {
                        $matches += $ps
                    }
                }
                
                if ($matches.Count -gt 0) {
                    $targetPaperSize = $matches[0]
                    Write-Host "PaperSize selected: $($targetPaperSize.PaperName) ($($targetPaperSize.Width)x$($targetPaperSize.Height))" -ForegroundColor Cyan
                    $printDoc.DefaultPageSettings.PaperSize = $targetPaperSize
                } else {
                    Write-Host "WARNING: No matching PaperSize found for aspect ratio $($imgAspect). Using printer default." -ForegroundColor Yellow
                }
                # -------------------------------------------

                # Debug: Save received image to local folder to verify what we're printing
                $debugDir = Join-Path $PSScriptRoot "debug_prints"
                if (-not (Test-Path $debugDir)) { New-Item -ItemType Directory -Path $debugDir | Out-Null }
                $debugPath = Join-Path $debugDir "last_print_$(Get-Date -Format 'HHmmss').jpg"
                $image.Save($debugPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
                Write-Host "Debug image saved: $debugPath" -ForegroundColor DarkGray

                # Define the drawing function
                $printDoc.add_PrintPage({
                        param($s, $e)
                        
                        # Explicitly set units to avoid DPI/Resolution confusion
                        $e.Graphics.PageUnit = [System.Drawing.GraphicsUnit]::Display # 1/100 inch
                        
                        # Use PageBounds as the destination
                        $destRect = $e.PageBounds
                    
                        # Handle rotation if necessary
                        $imageIsLandscape = $image.Width -gt $image.Height
                        $paperIsLandscape = $destRect.Width -gt $destRect.Height
                        
                        if ($imageIsLandscape -ne $paperIsLandscape) {
                            $image.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone)
                        }
                    
                        # High Quality Settings
                        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                        $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                        $e.Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
                        $e.Graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
                        
                        # Draw image to fill the entire page
                        $e.Graphics.DrawImage($image, $destRect)
                        $e.HasMorePages = $false
                    })

                # Send to spooler
                $printDoc.Print()
                
                # Clean up
                $image.Dispose()
                $ms.Dispose()
                $printDoc.Dispose()

                Write-Host "Print job sent successfully!" -ForegroundColor Green
                
                $buffer = [System.Text.Encoding]::UTF8.GetBytes("Success")
                $response.ContentLength64 = $buffer.Length
                $response.OutputStream.Write($buffer, 0, $buffer.Length)
            }
            else {
                throw "Invalid image data received"
            }
        }
        catch {
            Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
            $response.StatusCode = 500
            $buffer = [System.Text.Encoding]::UTF8.GetBytes("Error: $($_.Exception.Message)")
            $response.OutputStream.Write($buffer, 0, $buffer.Length)
        }
    }
    else {
        $response.StatusCode = 404
    }
    
    $response.Close()
}
