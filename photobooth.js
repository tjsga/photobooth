// ────────────────────────────────────────────
// STATE
// ────────────────────────────────────────────
let countdownSeconds = 5;
let isShooting = false;
let printCount = 1;
let lastPhotoUrl = null;
let modalPhotoUrl = null;
let flipEnabled = true;
let autoPrint = true;
let liveViewEnabled = true;
let mediaStream = null;
let isAdmin = false;
const ADMIN_PASSWORD = "123"; // Default password

// ────────────────────────────────────────────
// INIT
// ────────────────────────────────────────────
window.addEventListener('load', () => {
    updateOverlayPreview();
    initCamera();
});

//test to make sure github works

// ────────────────────────────────────────────
// CAMERA INIT — pick digiCamControl Virtual Camera if available
// ────────────────────────────────────────────
async function initCamera() {
    const dot = document.getElementById('statusDot');
    const text = document.getElementById('statusText');

    try {
        // First request permission
        const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
        tempStream.getTracks().forEach(t => t.stop());

        // Enumerate devices and prefer digiCamControl Virtual Camera
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(d => d.kind === 'videoinput');

        const dcc = videoDevices.find(d =>
            d.label.toLowerCase().includes('digicam') ||
            d.label.toLowerCase().includes('virtual')
        );

        selectedDeviceId = dcc ? dcc.deviceId : videoDevices[0]?.deviceId;

        if (!selectedDeviceId) throw new Error('No camera found');

        await startStream(selectedDeviceId);

        dot.className = 'dot connected';
        text.textContent = dcc ? 'Canon (digiCamControl)' : (videoDevices[0]?.label || 'Camera connected');

        // Populate camera selector if multiple devices
        if (videoDevices.length > 1) buildCameraSelector(videoDevices, selectedDeviceId);

    } catch (err) {
        dot.className = 'dot error';
        text.textContent = 'No camera access';
        console.error(err);
        toast('Camera permission denied or no camera found', 'error');
    }
}

async function startStream(deviceId) {
    if (mediaStream) mediaStream.getTracks().forEach(t => t.stop());

    mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });

    const video = document.getElementById('livePreview');
    video.srcObject = mediaStream;
    video.style.display = 'block';
    video.style.transform = flipEnabled ? 'scaleX(-1)' : 'scaleX(1)';
    document.getElementById('placeholder').style.display = 'none';
}

function buildCameraSelector(devices, activeId) {
    // Add a small camera picker below the status pill
    const header = document.querySelector('header');
    if (document.getElementById('camSelect')) return;
    const sel = document.createElement('select');
    sel.id = 'camSelect';
    sel.style.cssText = 'background:#1a1a1a;color:#f0ece3;border:1px solid #333;border-radius:3px;padding:5px 10px;font-size:0.75rem;cursor:pointer;';
    devices.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Camera ${d.deviceId.slice(0, 6)}`;
        if (d.deviceId === activeId) opt.selected = true;
        sel.appendChild(opt);
    });
    sel.onchange = async () => {
        selectedDeviceId = sel.value;
        await startStream(selectedDeviceId);
    };
    header.appendChild(sel);
}

// ────────────────────────────────────────────
// CAPTURE — snapshot from video via canvas
// ────────────────────────────────────────────
async function startCapture() {
    if (isShooting || !mediaStream) return;
    isShooting = true;
    const btn = document.getElementById('captureBtn');
    btn.disabled = true;

    const frames = [];
    const numPhotos = 4;
    const video = document.getElementById('livePreview');
    const captureCanvas = document.getElementById('captureCanvas');
    const ctx = captureCanvas.getContext('2d');

    try {
        for (let i = 0; i < numPhotos; i++) {
            // Update button to show progress
            btn.innerHTML = `📸 PHOTO ${i + 1}/${numPhotos}`;

            // Show status toast
            toast(`Taking photo ${i + 1} of ${numPhotos}...`, 'info');

            // Countdown for each photo
            let currentCountdown = countdownSeconds;
            if (currentCountdown > 0) await runCountdown(currentCountdown);

            // Flash
            const flash = document.getElementById('flashOverlay');
            flash.classList.add('flash');
            setTimeout(() => flash.classList.remove('flash'), 150);

            // Optimized aspect ratio for 4-photo vertical stack on 2x6 strip
            // 1.4:1 provides a good balance between "vertical feel" and fitting the strip
            const videoW = video.videoWidth || 1920;
            const videoH = video.videoHeight || 1080;
            const targetAspect = 1.4/1; 
            
            const cropWidth = videoH * targetAspect;
            const cropHeight = videoH;
            const startX = (videoW - cropWidth) / 2;

            // Draw cropped frame to captureCanvas
            captureCanvas.width = cropWidth;
            captureCanvas.height = cropHeight;

            ctx.clearRect(0, 0, captureCanvas.width, captureCanvas.height);
            if (flipEnabled) {
                ctx.save();
                ctx.translate(captureCanvas.width, 0);
                ctx.scale(-1, 1);
                ctx.drawImage(video, startX, 0, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
                ctx.restore();
            } else {
                ctx.drawImage(video, startX, 0, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
            }

            // Save this frame
            frames.push(captureCanvas.toDataURL('image/jpeg', 0.9));

            // Wait a tiny bit for flash to clear
            await new Promise(r => setTimeout(r, 250));
        }

        btn.innerHTML = `⏳ PROCESSING...`;
        toast('Processing 4-photo strip...', 'info');

        // Create final layout based on setting
        const layoutType = document.getElementById('printLayout').value; // 'single' or 'double'
        const finalCanvas = document.createElement('canvas');
        
        const photoWidth = captureCanvas.width;
        const photoHeight = captureCanvas.height;

        // Tighter margins to maximize photo size
        const padding = Math.round(photoWidth * 0.02); 
        const textSpace = Math.round(photoHeight * 0.25);

        // Calculate total height
        const totalHeight = (photoHeight * numPhotos) + (padding * (numPhotos + 1)) + textSpace;
        
        // Single strip is 2x6 (ratio 0.33), Double is 4x6 (ratio 0.66)
        const targetAspectRatio = (layoutType === 'single') ? (2 / 6) : (4 / 6);
        const totalWidth = Math.round(totalHeight * targetAspectRatio);

        finalCanvas.width = totalWidth;
        finalCanvas.height = totalHeight;

        const fctx = finalCanvas.getContext('2d');
        const bgColor = document.getElementById('stripBgColorHex').value || '#ffffff';
        fctx.fillStyle = bgColor;
        fctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);

        const singleStripWidth = (layoutType === 'single') ? totalWidth : totalWidth / 2;
        const photoXOffset = (singleStripWidth - photoWidth) / 2;

        for (let i = 0; i < frames.length; i++) {
            const img = await loadImage(frames[i]);
            const y = padding + (i * (photoHeight + padding));

            // Draw left strip (always)
            fctx.drawImage(img, photoXOffset, y, photoWidth, photoHeight);
            
            // Draw right strip only if double layout
            if (layoutType === 'double') {
                fctx.drawImage(img, singleStripWidth + photoXOffset, y, photoWidth, photoHeight);
            }
        }

        // Draw text overlay onto strips
        const l1 = document.getElementById('overlayLine1').value.trim();
        const l2 = document.getElementById('overlayLine2').value.trim();
        const overlayText = [l1, l2].filter(Boolean).join('  ·  ');

        if (overlayText) {
            const fontSizeSetting = document.getElementById('overlayFontSize').value || 80;
            const fontFamilySetting = document.getElementById('overlayFontFamily').value || "'Bebas Neue', sans-serif";

            // Scale font size relative to strip width
            const fontSize = Math.round((singleStripWidth / 1000) * fontSizeSetting);
            fctx.font = `${fontSize}px ${fontFamilySetting}`;

            // Dynamic text color
            const hex = bgColor.replace('#', '');
            const r = parseInt(hex.substring(0, 2), 16) || 0;
            const g = parseInt(hex.substring(2, 4), 16) || 0;
            const b = parseInt(hex.substring(4, 6), 16) || 0;
            const brightness = (r * 299 + g * 587 + b * 114) / 1000;
            fctx.fillStyle = brightness > 128 ? '#1a1a1a' : '#ffffff';

            fctx.textAlign = 'center';
            const textY = finalCanvas.height - (textSpace / 2) + (fontSize / 3);

            // Left text
            fctx.fillText(overlayText, singleStripWidth / 2, textY);
            
            // Right text if double
            if (layoutType === 'double') {
                fctx.fillText(overlayText, singleStripWidth + (singleStripWidth / 2), textY);
            }
        }

        const dataUrl = finalCanvas.toDataURL('image/jpeg', 0.95);
        addPhotoToSession(dataUrl);
        toast('Photo strip saved!', 'success');

        if (autoPrint) printLastPhoto();

    } catch (err) {
        console.error('Capture failed:', err);
        toast('Capture failed: ' + err.message, 'error');
    } finally {
        isShooting = false;
        btn.innerHTML = `📸 &nbsp; TAKE PHOTO`;
        btn.disabled = false;
    }
}


function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}


function runCountdown(from) {
    return new Promise(resolve => {
        const overlay = document.getElementById('countdownOverlay');
        overlay.classList.add('active');
        let count = from;
        overlay.textContent = count;
        const tick = setInterval(() => {
            count--;
            if (count <= 0) {
                clearInterval(tick);
                overlay.classList.remove('active');
                resolve();
            } else {
                overlay.textContent = count;
            }
        }, 1000);
    });
}

// ────────────────────────────────────────────
// SESSION GALLERY
// ────────────────────────────────────────────
function addPhotoToSession(dataUrl) {
    lastPhotoUrl = dataUrl;
    document.getElementById('printBtn').disabled = false;

    const strip = document.getElementById('galleryStrip');
    const noPhotos = strip.querySelector('.no-photos');
    if (noPhotos) noPhotos.remove();

    const container = document.createElement('div');
    container.className = 'gallery-item';

    const thumb = document.createElement('img');
    thumb.className = 'gallery-thumb strip-thumb';
    thumb.src = dataUrl;
    thumb.alt = 'Photo Strip';
    thumb.onclick = () => openModal(dataUrl);

    container.appendChild(thumb);
    strip.prepend(container);
}


// ────────────────────────────────────────────
// PRINT
// ────────────────────────────────────────────
function printLastPhoto() {
    if (!lastPhotoUrl) return;
    printPhoto(lastPhotoUrl, printCount);
}

function printModalPhoto() {
    if (!modalPhotoUrl) return;
    printPhoto(modalPhotoUrl, printCount);
}

async function printPhoto(url, copies) {
    const overlay = document.getElementById('printingOverlay');
    overlay.classList.add('active');
    toast(`Preparing ${copies} copy(s) for printing...`, 'info');

    // Attempt to use the Local PowerShell Print Server
    try {
        const response = await fetch('http://localhost:3000/print', {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: url // This is the base64 dataUrl
        });

        if (response.ok) {
            // Handle multiple copies if the server doesn't support a 'copies' parameter yet
            if (copies > 1) {
                for (let i = 1; i < copies; i++) {
                    await new Promise(r => setTimeout(r, 2000)); // Delay between jobs
                    await fetch('http://localhost:3000/print', {
                        method: 'POST',
                        headers: { 'Content-Type': 'text/plain' },
                        body: url
                    });
                }
            }
            toast(`Successfully sent to printer via PowerShell!`, 'success');
            overlay.classList.remove('active');
            return; // Success, skip fallback
        }
    } catch (err) {
        console.warn('Local print server not detected, falling back to browser print.', err);
    }

    overlay.classList.remove('active');

    // FALLBACK: Standard browser printing (opens dialog)
    // Create a hidden iframe for printing
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    // Build the print document content
    const printDoc = `
      <!DOCTYPE html>
      <html>
        <head>
          <style>
            @page { 
              size: 4in 6in; 
              margin: 0; 
            }
            body { 
              margin: 0; 
              padding: 0; 
              display: flex;
              justify-content: center;
              align-items: center;
              background: #fff;
            }
            img { 
              width: 4in;
              height: 6in;
              object-fit: contain;
            }
          </style>
        </head>
        <body>
          <img src="${url}" id="printImg">
          <script>
            const img = document.getElementById('printImg');
            img.onload = () => {
              setTimeout(() => {
                window.print();
              }, 300);
            };
          </script>
        </body>
      </html>
    `;

    // Write content to iframe
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(printDoc);
    doc.close();

    if (copies > 1) {
        for (let i = 1; i < copies; i++) {
            setTimeout(() => {
                iframe.contentWindow.print();
            }, i * 1500);
        }
    }

    // Cleanup iframe after some time
    setTimeout(() => {
        document.body.removeChild(iframe);
        toast(`Sent ${copies} copy(s) to printer!`, 'success');
    }, Math.max(5000, copies * 1500));
}

// ────────────────────────────────────────────
// CONTROLS
// ────────────────────────────────────────────
function setCountdown(secs, btn) {
    countdownSeconds = secs;
    document.querySelectorAll('.countdown-options .option-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
}

function changePrintCount(delta) {
    printCount = Math.max(1, Math.min(10, printCount + delta));
    document.getElementById('printCountDisplay').textContent = printCount;
}

function updateOverlayPreview() {
    const l1 = document.getElementById('overlayLine1').value.trim();
    const l2 = document.getElementById('overlayLine2').value.trim();
    const overlay = document.getElementById('photoTextOverlay');
    overlay.textContent = [l1, l2].filter(Boolean).join('  ·  ');

    // Apply font settings to preview
    const size = document.getElementById('overlayFontSize').value || 80;
    const font = document.getElementById('overlayFontFamily').value || "'Bebas Neue', sans-serif";
    overlay.style.fontSize = (size / 50) + 'rem'; // scaled for preview
    overlay.style.fontFamily = font;
}

function toggleFlip(btn) {
    btn.classList.toggle('on');
    flipEnabled = btn.classList.contains('on');
    const video = document.getElementById('livePreview');
    video.style.transform = flipEnabled ? 'scaleX(-1)' : 'scaleX(1)';
}

function toggleAutoprint(btn) {
    btn.classList.toggle('on');
    autoPrint = btn.classList.contains('on');
}

// Ensure toggle reflects default state on load
window.addEventListener('load', () => {
    const autoPrintBtn = document.getElementById('autoPrintToggle');
    if (autoPrintBtn && autoPrint) autoPrintBtn.classList.add('on');
});

function toggleLiveView(btn) {
    btn.classList.toggle('on');
    liveViewEnabled = btn.classList.contains('on');
    const video = document.getElementById('livePreview');
    if (liveViewEnabled) {
        startStream(selectedDeviceId);
    } else {
        if (mediaStream) mediaStream.getTracks().forEach(t => t.stop());
        video.style.display = 'none';
    }
}

function toggleAdmin() {
    if (!isAdmin) {
        const pass = prompt("Enter Admin Password:");
        if (pass === ADMIN_PASSWORD) {
            isAdmin = true;
            document.body.classList.add('admin-mode');
            document.getElementById('adminBtn').textContent = '🔓 ADMIN';
            toast("Admin mode unlocked", "success");
        } else if (pass !== null) {
            toast("Incorrect password", "error");
        }
    } else {
        isAdmin = false;
        document.body.classList.remove('admin-mode');
        document.getElementById('adminBtn').textContent = '🔒 ADMIN';
        toast("Admin mode locked", "info");
    }
}
function openModal(url) {
    modalPhotoUrl = url;
    const img = document.getElementById('modalImg');
    img.src = url;
    img.style.transform = 'none'; // already baked in
    document.getElementById('photoModal').classList.add('open');
}

function closeModal() {
    document.getElementById('photoModal').classList.remove('open');
}

// ────────────────────────────────────────────
// TOAST
// ────────────────────────────────────────────
function toast(msg, type = '') {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast ' + type + ' show';
    setTimeout(() => el.className = 'toast ' + type, 3000);
}

// Keyboard shortcut: Space = capture
document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !isShooting) {
        e.preventDefault();
        startCapture();
    }
    if (e.code === 'Escape') closeModal();
});
