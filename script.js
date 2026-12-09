// Initialize Lucide Icons Safely
if (typeof lucide !== 'undefined') {
  lucide.createIcons();
}

// ==================== SUPABASE CONFIGURATION ====================
const DEFAULT_BASE_URL = "https://qnnjfcdmeukjjixmcjax.supabase.co/rest/v1/Alpro%20IoT";
const DEFAULT_API_KEY  = "sb_publishable_p7hb0XCwCYgfuwNzCp4AHA_pGMfcnKc";

let supabaseBaseUrl = DEFAULT_BASE_URL;
let supabaseApiKey  = DEFAULT_API_KEY;

// Safe Operating Thresholds
const SAFE_LIMITS = {
  phMin: 6.0,
  phMax: 7.5,
  tdsMin: 300.0,
  tdsMax: 1000.0,
  airMax: 50.0
};

// Application State
let rawRecords = [];
let currentFilter = 'ALL';
let refreshTimer = null;
let isSimulationMode = false;
let simInterval = null;

// Chart.js Instances
let phTrendChart = null;
let tdsAreaChart = null;
let airScatterChart = null;
let bottomBarChart = null;

// Populate Config Inputs on Load
const urlInputEl = document.getElementById('inputSupabaseUrl');
const keyInputEl = document.getElementById('inputSupabaseKey');
if (urlInputEl) urlInputEl.value = supabaseBaseUrl;
if (keyInputEl) keyInputEl.value = supabaseApiKey;

// Live Header Clock (WIB)
setInterval(() => {
  const now = new Date();
  const clockEl = document.getElementById('headerClock');
  if (clockEl) {
    clockEl.textContent = now.toLocaleTimeString('id-ID') + ' WIB';
  }
}, 1000);

// ==================== UTILITY HELPERS ====================
function showToast(msg) {
  const box = document.getElementById('toastBox');
  const msgEl = document.getElementById('toastMessage');
  if (!box || !msgEl) return;
  msgEl.textContent = msg;
  box.classList.remove('toast-hidden');
  setTimeout(() => box.classList.add('toast-hidden'), 2800);
}

function formatTimestamp(row, fallbackIndex) {
  const rawTime = row.created_at || row.timestamp || row.waktu || row.inserted_at;
  if (rawTime) {
    const d = new Date(rawTime);
    if (!isNaN(d.getTime())) {
      const tgl = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
      const jam = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return { full: `${tgl} ${jam}`, short: jam };
    }
  }
  if (row.id !== undefined && row.id !== null) {
    return { full: `Log #${row.id}`, short: `#${row.id}` };
  }
  return { full: `Data #${fallbackIndex + 1}`, short: `#${fallbackIndex + 1}` };
}

function evaluateRowStatus(row) {
  const ph = parseFloat(row.PH ?? row.ph ?? 0);
  const tds = parseFloat(row.TDS ?? row.tds ?? 0);
  const rawStatus = (row.status || '').toString().trim().toUpperCase();

  const phBad = ph < SAFE_LIMITS.phMin || ph > SAFE_LIMITS.phMax;
  const tdsBad = tds < SAFE_LIMITS.tdsMin || tds > SAFE_LIMITS.tdsMax;

  if (rawStatus && rawStatus !== 'AMAN' && rawStatus !== 'NORMAL') {
    return { isCritical: true, label: rawStatus, reason: phBad ? 'PH' : 'TDS' };
  }
  if (phBad) return { isCritical: true, label: 'pH BURUK', reason: 'PH' };
  if (tdsBad) return { isCritical: true, label: 'TDS BURUK', reason: 'TDS' };
  return { isCritical: false, label: rawStatus || 'AMAN', reason: 'OK' };
}

// ==================== FETCH SUPABASE DATA ====================
async function fetchSupabaseData(isManual = false) {
  if (isSimulationMode) return;

  const refreshIcon = document.getElementById('refreshIcon');
  if (isManual && refreshIcon) refreshIcon.classList.add('spin-fast');

  const headers = {
    'apikey': supabaseApiKey,
    'Authorization': `Bearer ${supabaseApiKey}`,
    'Content-Type': 'application/json'
  };

  const cleanBase = supabaseBaseUrl.split('?')[0];
  const queryCandidates = [
    `${cleanBase}?select=*&order=created_at.desc&limit=50`,
    `${cleanBase}?select=*&order=id.desc&limit=50`,
    `${cleanBase}?select=*&limit=50`
  ];

  let fetchedData = null;
  let lastErrorMsg = '';

  for (const url of queryCandidates) {
    try {
      const response = await fetch(url, { method: 'GET', headers });
      if (response.ok) {
        const json = await response.json();
        if (Array.isArray(json)) {
          fetchedData = json;
          break;
        }
      } else {
        const errText = await response.text();
        lastErrorMsg = `HTTP ${response.status}: ${errText || response.statusText}`;
        if (response.status !== 400) break;
      }
    } catch (err) {
      lastErrorMsg = err.message || 'Network error';
    }
  }

  if (refreshIcon) setTimeout(() => refreshIcon.classList.remove('spin-fast'), 400);

  if (fetchedData !== null) {
    fetchedData.sort((a, b) => {
      if (a.created_at && b.created_at) return new Date(b.created_at) - new Date(a.created_at);
      if (a.id !== undefined && b.id !== undefined) return Number(b.id) - Number(a.id);
      return 0;
    });

    rawRecords = fetchedData;
    updateConnectionUI('ONLINE');

    if (rawRecords.length === 0) {
      showBanner('warning', 'TABEL SUPABASE KOSONG (0 BARIS)', 'Koneksi berhasil, menunggu ESP32 mengirim data ke tabel Alpro IoT.');
    } else {
      hideBanner();
      renderDashboard();
      if (isManual) showToast('Telemetry berhasil disinkronkan');
    }
  } else {
    updateConnectionUI('ERROR');
    showBanner('error', 'KONEKSI SUPABASE TERPUTUS', `${lastErrorMsg}. Aktifkan Mode Simulasi untuk menguji tampilan Command Center.`);
  }
}

function updateConnectionUI(state) {
  const dot = document.getElementById('connectionDot');
  const text = document.getElementById('connectionText');
  if (!dot || !text) return;
  if (state === 'ONLINE') {
    dot.className = 'conn-dot dot-emerald live-ping';
    text.textContent = 'LIVE • SUPABASE';
  } else if (state === 'SIMULATION') {
    dot.className = 'conn-dot dot-amber live-ping';
    text.textContent = 'SIMULATION MODE';
  } else {
    dot.className = 'conn-dot dot-crimson';
    text.textContent = 'OFFLINE';
  }
}

function showBanner(type, title, desc) {
  const banner = document.getElementById('alertBanner');
  const box = document.getElementById('alertBannerBox');
  if (!banner || !box) return;
  banner.classList.remove('hidden');
  document.getElementById('alertBannerTitle').textContent = title;
  document.getElementById('alertBannerDesc').textContent = desc;

  if (type === 'sim') {
    box.className = 'alert-banner-box banner-sim';
    document.getElementById('btnEnableSim').classList.add('hidden');
    document.getElementById('btnDisableSim').classList.remove('hidden');
  } else {
    box.className = 'alert-banner-box banner-warn';
    document.getElementById('btnEnableSim').classList.remove('hidden');
    document.getElementById('btnDisableSim').classList.add('hidden');
  }
}

function hideBanner() {
  const banner = document.getElementById('alertBanner');
  if (banner) banner.classList.add('hidden');
}

// ==================== RENDER ENTIRE COMMAND CENTER ====================
function renderDashboard() {
  if (!rawRecords || rawRecords.length === 0) return;

  const latest = rawRecords[0];
  const ph = parseFloat(latest.PH ?? latest.ph ?? 0);
  const tds = parseFloat(latest.TDS ?? latest.tds ?? 0);
  const air = parseFloat(latest.Air ?? latest.air ?? 0);
  const evalSt = evaluateRowStatus(latest);
  const timeInfo = formatTimestamp(latest, 0);

  // 1. Center Hardware Callouts & SVG OLED Display
  document.getElementById('hudPhValue').textContent = ph.toFixed(2);
  document.getElementById('hudTdsValue').textContent = Math.round(tds);
  document.getElementById('hudAirValue').textContent = air.toFixed(1);
  document.getElementById('lastUpdateTime').textContent = timeInfo.short;

  document.getElementById('svgOledPh').textContent  = `pH : ${ph.toFixed(2)}`;
  document.getElementById('svgOledTds').textContent = `TDS: ${Math.round(tds)} ppm`;
  document.getElementById('svgOledAir').textContent = `AIR: ${air.toFixed(1)} cm`;

  // Center Status Flag & RGB LED Color
  const centerBadge = document.getElementById('centerSystemBadge');
  const hudAlertFlag = document.getElementById('hudAlertFlag');
  const hudFlagText = document.getElementById('hudFlagText');
  const svgRgbLed = document.getElementById('svgRgbLed');

  hudFlagText.textContent = evalSt.label;

  if (evalSt.isCritical) {
    centerBadge.textContent = `ALERT: ${evalSt.label}`;
    centerBadge.className = 'status-pill status-danger';
    hudAlertFlag.className = 'hud-flag flag-danger';
    svgRgbLed.setAttribute('fill', '#EF4444');
  } else {
    centerBadge.textContent = 'STATUS: AMAN';
    centerBadge.className = 'status-pill status-safe';
    hudAlertFlag.className = 'hud-flag flag-safe';
    svgRgbLed.setAttribute('fill', '#10B981');
  }

  // 2. Left Panel Bars (pH Spectrum, TDS, Water Level)
  document.getElementById('barPhVal').textContent = `${ph.toFixed(2)} pH`;
  const phPct = Math.max(0, Math.min(100, (ph / 14) * 100));
  document.getElementById('barPhMarker').style.left = `${phPct}%`;
  document.getElementById('phZoneMini').textContent = ph < 6.0 ? 'ASAM' : (ph > 7.5 ? 'BASA' : 'OPTIMAL');

  document.getElementById('barTdsVal').textContent = `${Math.round(tds)} ppm`;
  const tdsPct = Math.max(0, Math.min(100, (tds / 1500) * 100));
  document.getElementById('barTdsFill').style.width = `${tdsPct}%`;

  document.getElementById('barAirVal').textContent = `${air.toFixed(1)} cm`;
  const airPct = Math.max(0, Math.min(100, (air / SAFE_LIMITS.airMax) * 100));
  document.getElementById('barAirFill').style.width = `${airPct}%`;
  document.getElementById('barAirPct').textContent = `${Math.round(airPct)}% KAPASITAS`;

  // 3. Left Panel Donut Ring Ratios & Bottom Averages
  let amanCnt = 0, phBadCnt = 0, tdsBadCnt = 0;
  let sumPh = 0, sumTds = 0;

  rawRecords.forEach(r => {
    const rPh = parseFloat(r.PH ?? r.ph ?? 0);
    const rTds = parseFloat(r.TDS ?? r.tds ?? 0);
    sumPh += rPh;
    sumTds += rTds;

    const st = evaluateRowStatus(r);
    if (!st.isCritical) amanCnt++;
    else if (st.reason === 'PH') phBadCnt++;
    else tdsBadCnt++;
  });

  const total = rawRecords.length;
  const safePct = total > 0 ? Math.round((amanCnt / total) * 100) : 0;
  const circumference = 238.76;
  const dashOffset = circumference - (safePct / 100) * circumference;

  document.getElementById('donutArc').style.strokeDashoffset = dashOffset;
  document.getElementById('safeRatioPct').textContent = `${safePct}%`;
  document.getElementById('countAman').textContent = amanCnt;
  document.getElementById('countPhBad').textContent = phBadCnt;
  document.getElementById('countTdsBad').textContent = tdsBadCnt;
  document.getElementById('countTotal').textContent = total;

  document.getElementById('avgPhStat').textContent = (sumPh / total).toFixed(2);
  document.getElementById('avgTdsStat').textContent = Math.round(sumTds / total);

  // 4. Bottom Right 5 Hardware Module Cards
  document.getElementById('modPhVal').textContent = ph.toFixed(2);
  document.getElementById('modPhVal').className = (ph < 6.0 || ph > 7.5) ? 'text-crimson-light bold' : 'text-emerald bold';

  document.getElementById('modTdsVal').textContent = `${Math.round(tds)}`;
  document.getElementById('modTdsVal').className = (tds < 300 || tds > 1000) ? 'text-crimson-light bold' : 'text-emerald bold';

  document.getElementById('modAirVal').textContent = `${air.toFixed(1)}cm`;

  const modLedVal = document.getElementById('modLedVal');
  const modBuzzerVal = document.getElementById('modBuzzerVal');
  if (evalSt.isCritical) {
    modLedVal.textContent = 'MERAH';
    modLedVal.className = 'text-crimson-light bold';
    modBuzzerVal.textContent = '3x BIP';
    modBuzzerVal.className = 'text-crimson-light bold pulse-alert';
  } else {
    modLedVal.textContent = 'HIJAU';
    modLedVal.className = 'text-emerald bold';
    modBuzzerVal.textContent = 'STANDBY';
    modBuzzerVal.className = 'text-muted bold';
  }

  // 5. Render Mini Log Table & All 4 Charts
  renderMiniTable();
  renderAllCharts();
}

// ==================== MINI LOG TABLE ====================
function setTableFilter(filter) {
  currentFilter = filter;
  document.getElementById('filter-ALL').className = filter === 'ALL'
    ? 'filter-btn filter-active'
    : 'filter-btn';
  document.getElementById('filter-KRITIS').className = filter === 'KRITIS'
    ? 'filter-btn filter-active'
    : 'filter-btn';
  renderMiniTable();
}

function renderMiniTable() {
  const tbody = document.getElementById('miniLogBody');
  if (!tbody) return;
  const filtered = rawRecords.filter(row => {
    if (currentFilter === 'KRITIS') return evaluateRowStatus(row).isCritical;
    return true;
  }).slice(0, 15);

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">Tidak ada log</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((row, idx) => {
    const ph = parseFloat(row.PH ?? row.ph ?? 0);
    const tds = Math.round(parseFloat(row.TDS ?? row.tds ?? 0));
    const st = evaluateRowStatus(row);
    const t = formatTimestamp(row, idx).short;
    const stColor = st.isCritical ? 'text-crimson-light bold' : 'text-emerald';

    return `
      <tr>
        <td class="text-muted">${t}</td>
        <td class="text-white bold">${ph.toFixed(2)}</td>
        <td class="text-light">${tds}</td>
        <td class="text-right ${stColor}">${st.label}</td>
      </tr>`;
  }).join('');
}

// ==================== RENDER ALL 4 CHARTS ====================
function renderAllCharts() {
  if (typeof Chart === 'undefined') return;

  const sliceData = rawRecords.slice(0, 24).reverse();
  const labels = sliceData.map((r, i) => formatTimestamp(r, i).short);
  const phArr = sliceData.map(r => parseFloat(r.PH ?? r.ph ?? 0));
  const tdsArr = sliceData.map(r => parseFloat(r.TDS ?? r.tds ?? 0));
  const airArr = sliceData.map(r => parseFloat(r.Air ?? r.air ?? 0));

  const commonScaleX = {
    grid: { display: false },
    ticks: { color: '#64748B', font: { family: 'JetBrains Mono', size: 9 }, maxRotation: 0, autoSkipPadding: 14 }
  };
  const commonScaleY = {
    grid: { color: 'rgba(255,255,255,0.06)' },
    ticks: { color: '#64748B', font: { family: 'JetBrains Mono', size: 9 } }
  };

  // 1. Left Bottom: pH Trend Chart
  const phCanvas = document.getElementById('phTrendChart');
  if (phCanvas) {
    const ctxPh = phCanvas.getContext('2d');
    if (phTrendChart) phTrendChart.destroy();
    const gradPh = ctxPh.createLinearGradient(0, 0, 0, 150);
    gradPh.addColorStop(0, 'rgba(230, 46, 61, 0.35)');
    gradPh.addColorStop(1, 'rgba(230, 46, 61, 0.0)');

    phTrendChart = new Chart(ctxPh, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'pH Air',
            data: phArr,
            borderColor: '#E62E3D',
            backgroundColor: gradPh,
            borderWidth: 2,
            pointRadius: 2,
            pointBackgroundColor: '#FF5A65',
            fill: true,
            tension: 0.4
          },
          {
            label: 'Target Netral (7.0)',
            data: labels.map(() => 7.0),
            borderColor: '#F59E0B',
            borderWidth: 1,
            borderDash: [4, 4],
            pointRadius: 0,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: commonScaleX,
          y: { ...commonScaleY, min: 0, max: 14 }
        }
      }
    });
  }

  // 2. Right Top: TDS Smooth Area Chart
  const tdsCanvas = document.getElementById('tdsAreaChart');
  if (tdsCanvas) {
    const ctxTds = tdsCanvas.getContext('2d');
    if (tdsAreaChart) tdsAreaChart.destroy();
    const gradTds = ctxTds.createLinearGradient(0, 0, 0, 150);
    gradTds.addColorStop(0, 'rgba(230, 46, 61, 0.55)');
    gradTds.addColorStop(1, 'rgba(234, 88, 12, 0.02)');

    tdsAreaChart = new Chart(ctxTds, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'TDS (ppm)',
          data: tdsArr,
          borderColor: '#FF5A65',
          backgroundColor: gradTds,
          borderWidth: 2,
          pointRadius: 0,
          fill: true,
          tension: 0.45
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: commonScaleX,
          y: { ...commonScaleY, min: 0 }
        }
      }
    });
  }

  // 3. Right Middle: Water Level Scatter / Point Pulse Chart
  const airCanvas = document.getElementById('airScatterChart');
  if (airCanvas) {
    const ctxAir = airCanvas.getContext('2d');
    if (airScatterChart) airScatterChart.destroy();
    airScatterChart = new Chart(ctxAir, {
      type: 'line',
      data: {
        labels: labels.slice(-10),
        datasets: [
          {
            label: 'Tinggi Air (cm)',
            data: airArr.slice(-10),
            borderColor: 'rgba(230, 46, 61, 0.4)',
            borderWidth: 1.5,
            pointRadius: 4.5,
            pointBackgroundColor: '#E62E3D',
            pointBorderColor: '#FFFFFF',
            pointBorderWidth: 1,
            showLine: true
          },
          {
            label: 'Sisa Ruang Udara (cm)',
            data: airArr.slice(-10).map(v => Math.max(0, 50 - v)),
            borderColor: 'transparent',
            pointRadius: 3.5,
            pointBackgroundColor: '#F59E0B',
            showLine: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: commonScaleX,
          y: { ...commonScaleY, min: 0, max: 55 }
        }
      }
    });
  }

  // 4. Bottom Center: Grouped Bar Chart
  const barCanvas = document.getElementById('bottomBarChart');
  if (barCanvas) {
    const ctxBar = barCanvas.getContext('2d');
    if (bottomBarChart) bottomBarChart.destroy();
    const recent6 = sliceData.slice(-6);
    bottomBarChart = new Chart(ctxBar, {
      type: 'bar',
      data: {
        labels: recent6.map((r, i) => formatTimestamp(r, i).short),
        datasets: [
          {
            label: 'TDS (% Max)',
            data: recent6.map(r => Math.min(100, Math.round((parseFloat(r.TDS ?? 0) / 1000) * 100))),
            backgroundColor: '#E62E3D',
            borderRadius: 2,
            barPercentage: 0.55
          },
          {
            label: 'Air (% Max)',
            data: recent6.map(r => Math.min(100, Math.round((parseFloat(r.Air ?? 0) / 50) * 100))),
            backgroundColor: '#EA580C',
            borderRadius: 2,
            barPercentage: 0.55
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: commonScaleX,
          y: { ...commonScaleY, min: 0, max: 100 }
        }
      }
    });
  }
}

// ==================== EXPORT CSV ====================
function exportToCSV() {
  if (!rawRecords || rawRecords.length === 0) {
    showToast('Tidak ada data untuk diekspor');
    return;
  }
  const headers = ['Timestamp_ID', 'PH', 'TDS_ppm', 'Tinggi_Air_cm', 'Status'];
  const rows = rawRecords.map((row, idx) => [
    formatTimestamp(row, idx).full.replace(/,/g, ''),
    parseFloat(row.PH ?? row.ph ?? 0).toFixed(2),
    Math.round(parseFloat(row.TDS ?? row.tds ?? 0)),
    parseFloat(row.Air ?? row.air ?? 0).toFixed(1),
    evaluateRowStatus(row).label
  ].join(','));

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
  const link = document.createElement('a');
  link.setAttribute('href', encodeURI(csvContent));
  link.setAttribute('download', `aquaponik_command_log_${new Date().toISOString().slice(0,10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast('CSV berhasil diunduh');
}

// ==================== SIMULATION MODE ====================
function generateSampleRow(offsetMinutes = 0) {
  const d = new Date(Date.now() - offsetMinutes * 60000);
  const ph = +(6.3 + (Math.random() * 1.4 - 0.3)).toFixed(2);
  const tds = Math.round(480 + (Math.random() * 520 - 150));
  const air = +(35 + (Math.random() * 8 - 4)).toFixed(1);
  let status = 'AMAN';
  if (ph < 6.0 || ph > 7.5) status = 'pH BURUK';
  else if (tds < 300 || tds > 1000) status = 'TDS BURUK';

  return { created_at: d.toISOString(), PH: ph, TDS: tds, Air: air, status };
}

function activateSimulationMode() {
  isSimulationMode = true;
  updateConnectionUI('SIMULATION');
  showBanner('sim', 'MODE SIMULASI COMMAND CENTER AKTIF', 'Menampilkan aliran data telemetri simulasi secara real-time tiap 3 detik.');

  rawRecords = [];
  for (let i = 0; i < 24; i++) rawRecords.push(generateSampleRow(i));
  renderDashboard();

  if (simInterval) clearInterval(simInterval);
  simInterval = setInterval(() => {
    rawRecords.unshift(generateSampleRow(0));
    if (rawRecords.length > 50) rawRecords.pop();
    renderDashboard();
  }, 3000);
}

function disableSimulationMode() {
  isSimulationMode = false;
  if (simInterval) clearInterval(simInterval);
  hideBanner();
  fetchSupabaseData(true);
}

// ==================== CONTROLS & BOOTSTRAP ====================
function setupAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  const selectEl = document.getElementById('refreshInterval');
  if (!selectEl) return;
  const ms = parseInt(selectEl.value, 10);
  if (ms > 0) {
    refreshTimer = setInterval(() => {
      if (!isSimulationMode) fetchSupabaseData(false);
    }, ms);
  }
}

const refreshSelect = document.getElementById('refreshInterval');
if (refreshSelect) {
  refreshSelect.addEventListener('change', () => {
    setupAutoRefresh();
    const val = refreshSelect.value;
    showToast(val === '0' ? 'Auto-sync dimatikan' : `Auto-sync: ${val / 1000} detik`);
  });
}

function toggleConfigModal() {
  const modal = document.getElementById('configModal');
  if (modal) modal.classList.toggle('hidden');
}

function resetConfigDefault() {
  document.getElementById('inputSupabaseUrl').value = DEFAULT_BASE_URL;
  document.getElementById('inputSupabaseKey').value = DEFAULT_API_KEY;
}

function saveConfigAndFetch() {
  const newUrl = document.getElementById('inputSupabaseUrl').value.trim();
  const newKey = document.getElementById('inputSupabaseKey').value.trim();
  if (newUrl && newKey) {
    supabaseBaseUrl = newUrl;
    supabaseApiKey = newKey;
    toggleConfigModal();
    if (isSimulationMode) disableSimulationMode();
    else fetchSupabaseData(true);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  fetchSupabaseData(false);
  setupAutoRefresh();
});

// ==================== RESPONSIVE CHART RESIZE HANDLER ====================
let resizeTimeout = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    if (phTrendChart) phTrendChart.resize();
    if (tdsAreaChart) tdsAreaChart.resize();
    if (airScatterChart) airScatterChart.resize();
    if (bottomBarChart) bottomBarChart.resize();
  }, 150);
});