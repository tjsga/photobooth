# Photobooth Silent Print Server
# Upgraded for 100% zero-popup native background printing.

$port = 3000
$printerName = "DS-RX1"

# Required for background drawing APIs
Add-Type -AssemblyName System.Drawing

function Set-ZeroMargins {
    param([System.Drawing.Printing.PrintDocument]$PrintDocument)

    $PrintDocument.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
    $PrintDocument.OriginAtMargins = $false
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")
# $listener.Prefixes.Add("http://[::1]:$port/")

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

                # $divSize = $printDoc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName -eq "PR (2x6) x 2" }
                # if ($divSize) { $printDoc.DefaultPageSettings.PaperSize = $divSize }

                Set-ZeroMargins -PrintDocument $printDoc
                $printDoc.PrintController = New-Object System.Drawing.Printing.StandardPrintController

                # Debug: Save received image to local folder to verify what we're printing
                $debugDir = Join-Path $PSScriptRoot "debug_prints"
                if (-not (Test-Path $debugDir)) { New-Item -ItemType Directory -Path $debugDir | Out-Null }
                $debugPath = Join-Path $debugDir "last_print_$(Get-Date -Format 'HHmmss').jpg"
                $image.Save($debugPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
                Write-Host "Debug image saved: $debugPath" -ForegroundColor DarkGray

                # Define the drawing function
                $printDoc.add_PrintPage({
                        param($s, $e)
                        
                        # Draw the image across the full page bounds so it fills the paper edges
                        $destRect = $e.PageBounds
                        
                        # Maintain the image orientation and let the printer use its defaults
                        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                        $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                        $e.Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
                        $e.Graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
                        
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
#  $url = "http://localhost:3000/print"

# try {
#     # -Method Head only checks the headers, making the request incredibly fast
#     $response = Invoke-WebRequest -Uri $url -Method Head -TimeoutSec 5 -ErrorAction Stop
#     
#     if ($response.StatusCode -eq 200) {
#         Write-Host " Success: $url is ACTIVE and returning 200 OK." -ForegroundColor Green
#     } else {
#         Write-Host " Warning: Server responded, but with Status Code: $($response.StatusCode)" -ForegroundColor Yellow
#     }
# } 
# catch {
#     # Captures if the server is completely offline or if the route returns a 404/500 error
#     Write-Host " Inactive: Could not reach $url" -ForegroundColor Red
#     Write-Host "Details: $($_.Exception.Message)" -ForegroundColor DarkRed
# }
}
