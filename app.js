// Invisible Patient — Classic Bento UI + Secure Role Login + Rural Care Engine
(function () {
  'use strict';

  const STORAGE_KEY = 'invisible_patient_state_v2';
  const D = window.IP_DATA;

  const NEED_ICONS = {
    Nutrition: '🥣',
    Vaccination: '💉',
    Medicines: '💊',
    'Daily Care': '🤝',
  };

  const STATUS_ORDER = ['Registered', 'Matched', 'Accepted', 'Visited', 'Resolved'];

  const DEMO_USERS = {
    asha: { name: 'Sunita Devi', initials: 'SD', roleLabel: 'ASHA Worker · Rampur', id: 'sunita.asha@phc.gov.in' },
    officer: { name: 'Dr. Arvind Deshmukh', initials: 'AD', roleLabel: 'Block Health Officer · Wardha', id: 'arvind.bho@nhm.gov.in' },
    volunteer: { name: 'Ramesh Kulkarni', initials: 'RK', roleLabel: 'Community Volunteer · Kheda', id: 'ramesh.vol@carebridge.org' },
    guardian: { name: 'Priya Shinde', initials: 'PS', roleLabel: 'Guardian / Family · Rampur', id: '+91 98230 55412' },
  };

  // ---------- Helpers ----------
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function nowTime() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function defaultState() {
    return {
      user: null,
      lang: 'en',
      offline: false,
      activeView: 'overview',
      activeFunnelIdx: 2,
      insightIdx: 0,
      queueFilter: 'all',
      queueSearch: '',
      villageSort: 'severity',
      selectedFieldCaseId: D.seedCases[0].id,
      selectedElderId: D.seedElderlyCheckins[0].id,
      nextSeq: 2047,
      cases: clone(D.seedCases),
      elderlyCheckins: clone(D.seedElderlyCheckins),
      offlineQueue: [],
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return Object.assign(defaultState(), JSON.parse(raw));
    } catch {
      return defaultState();
    }
  }

  let state = loadState();
  let formDraft = { group: 'child', need: 'Nutrition' };
  let loginRole = 'asha';
  let loginMode = 'password';

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }

  function t(key) {
    const pack = D.i18n[state.lang] || D.i18n.en;
    return pack[key] || D.i18n.en[key] || key;
  }

  function getHelper(id) {
    return D.helpers.find((h) => h.id === id) || D.helpers[0];
  }

  function getMatchedHelper(village, group, need, escalated) {
    if (escalated) return D.helpers.find((h) => h.roleType === 'officer') || D.helpers[0];
    const sameVillage = D.helpers.filter((h) => h.roleType !== 'officer' && h.village === village);
    if (sameVillage.length) return sameVillage[0];
    if (group === 'child' || need === 'Vaccination') {
      return D.helpers.find((h) => h.roleType === 'asha') || D.helpers[0];
    }
    return D.helpers.find((h) => h.roleType === 'volunteer') || D.helpers[1];
  }

  function computeUrgency(payload) {
    let score = payload.group === 'elder' ? 36 : 32;
    const age = Number(payload.age) || 0;
    if (payload.group === 'child' && age <= 2) score += 14;
    if (payload.group === 'elder' && age >= 75) score += 16;

    if (payload.need === 'Vaccination') score += 10;
    if (payload.need === 'Medicines') score += 12;
    if (payload.need === 'Nutrition') score += 8;
    if (payload.need === 'Daily Care') score += 6;

    const weights = {
      missedVaccine: 16,
      malnutrition: 18,
      livesAlone: 15,
      chronic: 12,
      bedridden: 14,
      noMedicine: 16,
    };
    (payload.risks || []).forEach((r) => { score += weights[r] || 8; });

    score = Math.min(99, Math.max(25, score));
    const tier = score >= 78 ? 'critical' : score >= 58 ? 'high' : 'standard';
    const sla = tier === 'critical' ? '1 hr' : tier === 'high' ? '3 hrs' : '6 hrs';
    return { score, tier, sla };
  }

  function getEligibleSchemes(payload) {
    const safe = {
      group: payload.group,
      age: Number(payload.age) || 0,
      need: payload.need,
      risks: payload.risks || [],
    };
    return D.schemes.filter((s) => s.match(safe));
  }

  function tierLabel(tier) {
    return tier === 'critical' ? t('tierCritical') : tier === 'high' ? t('tierHigh') : t('tierStandard');
  }

  function tierBadgeClass(tier) {
    return tier === 'critical' ? 'badge-critical' : tier === 'high' ? 'badge-high' : 'badge-standard';
  }

  function statusLabel(st) {
    const map = {
      Registered: t('stRegistered'),
      Matched: t('stMatched'),
      Accepted: t('stAccepted'),
      Visited: t('stVisited'),
      Resolved: t('stResolved'),
    };
    return map[st] || st;
  }

  function needLabel(need) {
    const map = {
      Nutrition: t('needNutrition'),
      Vaccination: t('needVaccination'),
      Medicines: t('needMedicines'),
      'Daily Care': t('needDailyCare'),
    };
    return map[need] || need;
  }

  function sortedCases(list) {
    return [...list].sort((a, b) => {
      const aRes = a.status === 'Resolved' ? 1 : 0;
      const bRes = b.status === 'Resolved' ? 1 : 0;
      if (aRes !== bRes) return aRes - bRes;
      if (!!a.escalated !== !!b.escalated) return a.escalated ? -1 : 1;
      return (b.urgencyScore || 0) - (a.urgencyScore || 0);
    });
  }

  // ---------- Toast ----------
  function showToast(msg, type = 'normal') {
    const wrap = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const icon = type === 'success' ? '✅' : type === 'warn' ? '📡' : type === 'danger' ? '🚨' : '🔔';
    el.innerHTML = `<span>${icon}</span><span>${esc(msg)}</span>`;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3400);
  }

  // ---------- Auth Gate ----------
  function renderAuthGate() {
    const loginScreen = document.getElementById('loginScreen');
    const appShell = document.getElementById('appShellOuter');

    if (state.user) {
      loginScreen.classList.add('hidden');
      appShell.classList.remove('hidden');
      document.getElementById('userAvatarInitials').textContent = state.user.initials;
      document.getElementById('userMenuName').textContent = state.user.name;
      document.getElementById('userMenuRole').textContent = state.user.roleLabel;
    } else {
      loginScreen.classList.remove('hidden');
      appShell.classList.add('hidden');
    }
  }

  function signInAs(roleKey, customId) {
    const profile = DEMO_USERS[roleKey] || DEMO_USERS.asha;
    state.user = {
      role: roleKey,
      name: profile.name,
      initials: profile.initials,
      roleLabel: profile.roleLabel,
      id: customId || profile.id,
      signedInAt: new Date().toISOString(),
    };
    saveState();
    renderAuthGate();
    applyI18n();
    renderAll();
    showToast(`Signed in securely as ${profile.name}`, 'success');
  }

  // ---------- Speech Synthesis ----------
  function speakText(text) {
    if (!('speechSynthesis' in window)) {
      showToast('Voice playback not supported in this browser.', 'warn');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = D.speechLocales[state.lang] || 'en-IN';
      utter.rate = 0.94;
      window.speechSynthesis.speak(utter);
      showToast('Playing regional voice prompt…');
    } catch {
      showToast('Audio guidance unavailable.', 'warn');
    }
  }

  // ---------- i18n ----------
  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-lang') === state.lang);
    });
    document.documentElement.lang = state.lang;
    updateNetworkUI();
    renderVoiceSamples();
    updateRegisterPreview();
  }

  // ---------- Navigation ----------
  function switchView(viewId) {
    state.activeView = viewId;
    saveState();
    document.querySelectorAll('.view-panel').forEach((p) => p.classList.remove('active'));
    const target = document.getElementById(`view-${viewId}`);
    if (target) target.classList.add('active');
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.getAttribute('data-view') === viewId);
    });
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- Offline Mode ----------
  function updateNetworkUI() {
    const netBtn = document.getElementById('networkToggle');
    const banner = document.getElementById('offlineBanner');
    const syncBtn = document.getElementById('syncBtn');
    const qCount = document.getElementById('queueCount');
    const bCount = document.getElementById('offlineBannerCount');
    const submitTxt = document.getElementById('submitCaseText');

    if (netBtn) netBtn.classList.toggle('offline', state.offline);
    if (banner) banner.style.display = state.offline ? 'block' : 'none';
    if (qCount) qCount.textContent = String(state.offlineQueue.length);
    if (bCount) bCount.textContent = `${state.offlineQueue.length} queued`;
    if (syncBtn) syncBtn.style.display = state.offlineQueue.length > 0 && !state.offline ? 'inline-flex' : 'none';
    if (submitTxt) submitTxt.textContent = state.offline ? t('submitOffline') : t('submitCase');
  }

  function syncOfflineQueue() {
    if (!state.offlineQueue.length) return;
    const count = state.offlineQueue.length;
    state.offlineQueue.forEach((item) => {
      item.timeline.push({ time: nowTime(), text: 'Synced automatically after connectivity restored.', type: 'success' });
      state.cases.unshift(item);
    });
    state.offlineQueue = [];
    saveState();
    updateNetworkUI();
    renderAll();
    showToast(`${count} offline case(s) synced & helpers alerted!`, 'success');
  }

  // ---------- Village Metrics ----------
  function computeVillageMetrics() {
    const rows = D.villages.map((v) => {
      const vCases = state.cases.filter((c) => c.village === v.id);
      const openCases = vCases.filter((c) => c.status !== 'Resolved');
      const liveChildNut = openCases.filter((c) => c.group === 'child' && c.need === 'Nutrition').length;
      const liveMissedVax = openCases.filter((c) => c.group === 'child' && (c.need === 'Vaccination' || c.risks.includes('missedVaccine'))).length;
      const liveElderAlone = openCases.filter((c) => c.group === 'elder' && c.risks.includes('livesAlone')).length;
      const sosCount = state.elderlyCheckins.filter((e) => e.village === v.id && (e.status === 'sos' || e.status === 'missed')).length;
      const escalatedCount = openCases.filter((c) => c.escalated).length;

      const childNutrition = v.baseChildGaps + liveChildNut;
      const missedVaccines = v.baseMissedVax + liveMissedVax;
      const eldersAlone = v.baseElderAlone + liveElderAlone;
      const totalUnmet = childNutrition + missedVaccines + eldersAlone + sosCount * 2;
      const avgResponse = vCases.length
        ? +(vCases.reduce((s, c) => s + (c.responseHrs || 1.6), 0) / vCases.length).toFixed(1)
        : v.baseAvgHrs;

      const severityIndex = Math.min(100, Math.round(totalUnmet * 2.1 + sosCount * 10 + escalatedCount * 6 + avgResponse * 2.5));
      const severityTier = severityIndex >= 72 ? 'critical' : severityIndex >= 50 ? 'high' : 'moderate';

      return {
        ...v,
        childNutrition,
        missedVaccines,
        eldersAlone,
        openCount: openCases.length,
        sosCount,
        escalatedCount,
        totalUnmet,
        avgResponse,
        severityIndex,
        severityTier,
      };
    });

    if (state.villageSort === 'total') rows.sort((a, b) => b.totalUnmet - a.totalUnmet);
    else if (state.villageSort === 'response') rows.sort((a, b) => b.avgResponse - a.avgResponse);
    else rows.sort((a, b) => b.severityIndex - a.severityIndex);
    return rows;
  }

  // ---------- Badges ----------
  function renderBadges() {
    const activeCases = state.cases.filter((c) => c.status !== 'Resolved').length;
    const sosAlerts = state.elderlyCheckins.filter((e) => e.status === 'sos' || e.status === 'missed').length;
    const escalated = state.cases.filter((c) => c.escalated && c.status !== 'Resolved').length;

    document.getElementById('navQueueBadge').textContent = String(activeCases);
    const sosBadge = document.getElementById('navSosBadge');
    sosBadge.textContent = String(sosAlerts);
    sosBadge.style.display = sosAlerts > 0 ? 'inline-block' : 'none';
    document.getElementById('bellDot').style.display = (sosAlerts + escalated) > 0 ? 'block' : 'none';
  }

  // ---------- Render: Zentra-Style Bento Overview ----------
  function renderOverview() {
    const totalLive = state.cases.length + state.offlineQueue.length;
    const resolved = state.cases.filter((c) => c.status === 'Resolved').length;
    const active = state.cases.filter((c) => c.status !== 'Resolved').length;
    const escalated = state.cases.filter((c) => c.escalated && c.status !== 'Resolved').length;
    const sosActive = state.elderlyCheckins.filter((e) => e.status === 'sos' || e.status === 'missed').length;
    const totalReached = 142 + totalLive;

    // 1. Care Pipeline Stepped Funnel (Blue Diagonal Hatch Bars)
    const funnelStages = [
      { label: 'Cases Logged', val: 148 + totalLive, pct: 100, h: 136, conv: '100%', drop: '0%' },
      { label: 'Auto-Matched', val: 134 + totalLive, pct: 91, h: 112, conv: '91%', drop: '-9%' },
      { label: 'Helper Accepted', val: 118 + active + resolved, pct: 84, h: 90, conv: '84%', drop: '-7%' },
      { label: 'Home Visited', val: 96 + resolved, pct: 76, h: 68, conv: '76%', drop: '-8%' },
      { label: 'Follow-up Active', val: 84 + resolved, pct: 68, h: 50, conv: '68%', drop: '-8%' },
    ];
    const activeIdx = Math.min(funnelStages.length - 1, Math.max(0, state.activeFunnelIdx));
    const sel = funnelStages[activeIdx];

    document.getElementById('overviewFunnel').innerHTML = funnelStages.map((s, idx) => `
      <div class="funnel-col ${idx === activeIdx ? 'active' : ''}" data-funnel-idx="${idx}" title="Click to inspect stage">
        <div class="funnel-meta">
          <div class="funnel-stage-label">${esc(s.label)}</div>
          <div class="funnel-stage-val tabular">${s.val}</div>
        </div>
        ${idx === activeIdx ? `
          <div class="funnel-tooltip tabular">
            <strong>${s.val} cases</strong> | Conversion: <strong>${s.conv}</strong> | Gap: <strong>${s.drop}</strong>
          </div>
        ` : ''}
        <div class="funnel-bar-wrap">
          <div class="funnel-cap"></div>
          <div class="funnel-bar" style="height:${s.h}px;"></div>
        </div>
      </div>
    `).join('');

    // 2. Right Hero Card — Total Lives Reached (Green / Blue / Pink Hatched Bars)
    const resolvedDisplay = 94 + resolved;
    const matchedDisplay = 41 + active;
    const urgentDisplay = 7 + escalated + sosActive;
    const denom = Math.max(1, resolvedDisplay + matchedDisplay + urgentDisplay);

    document.getElementById('overviewVolumeCard').innerHTML = `
      <div>
        <div class="flex items-center justify-between">
          <h2 class="card-title">Lives Reached</h2>
          <button class="dots-menu" type="button" data-goto="impact" title="Open Villages dashboard">⋯</button>
        </div>
        <div class="big-metric-row">
          <span class="big-metric tabular">${totalReached}</span>
          <span class="delta-pill tabular">▲ 18%</span>
        </div>
      </div>

      <div>
        <div class="hatch-row">
          <div class="hatch-row-top">
            <span>✅ Resolved Care</span>
            <strong class="tabular">${resolvedDisplay}</strong>
          </div>
          <div class="hatch-track"><div class="hatch-fill green" style="width:${Math.round((resolvedDisplay / denom) * 100)}%;"></div></div>
        </div>
        <div class="hatch-row">
          <div class="hatch-row-top">
            <span>🧭 Active Matched</span>
            <strong class="tabular">${matchedDisplay}</strong>
          </div>
          <div class="hatch-track"><div class="hatch-fill blue" style="width:${Math.round((matchedDisplay / denom) * 100)}%;"></div></div>
        </div>
        <div class="hatch-row">
          <div class="hatch-row-top">
            <span>🆘 SOS &amp; Escalations</span>
            <strong class="tabular">${urgentDisplay}</strong>
          </div>
          <div class="hatch-track"><div class="hatch-fill pink" style="width:${Math.max(12, Math.round((urgentDisplay / denom) * 100))}%;"></div></div>
        </div>
      </div>
    `;

    // 3. Pink Stepped Retention Chart (SVG)
    const rPts = [
      { m: 'Jul', v: 46 }, { m: 'Aug', v: 58 }, { m: 'Sep', v: 64 },
      { m: 'Oct', v: 82 }, { m: 'Nov', v: 78 }, { m: 'Dec', v: 71 },
    ];
    const rw = 260, rh = 160, rPadB = 24, rTop = 32;
    const stepW = rw / rPts.length;
    let stepPath = `M 0 ${rh - rPadB}`;
    rPts.forEach((p, i) => {
      const y = rTop + (1 - p.v / 100) * (rh - rPadB - rTop);
      stepPath += ` L ${i * stepW} ${y} L ${(i + 1) * stepW} ${y}`;
    });
    const areaPath = `${stepPath} L ${rw} ${rh - rPadB} Z`;
    const linePath = stepPath.replace(`M 0 ${rh - rPadB} L `, 'M ');

    document.getElementById('retentionChartWrap').innerHTML = `
      <svg viewBox="0 0 ${rw} ${rh}" style="width:100%; height:auto; display:block;">
        <defs>
          <pattern id="pinkHatch" width="6" height="6" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#e45a9e" stroke-opacity="0.32" stroke-width="2" />
          </pattern>
        </defs>
        <path d="${areaPath}" fill="url(#pinkHatch)" />
        <path d="${linePath}" fill="none" stroke="#d63b84" stroke-width="2.2" />
        <rect x="128" y="4" width="44" height="20" rx="10" fill="#fff" stroke="#e6e8ee" />
        <text x="150" y="18" text-anchor="middle" font-size="11" font-weight="700" fill="#111318">82%</text>
        <circle cx="${3.5 * stepW}" cy="${rTop + (1 - 0.82) * (rh - rPadB - rTop)}" r="3.5" fill="#d63b84" />
        ${rPts.map((p, i) => `<text x="${i * stepW + stepW / 2}" y="${rh - 6}" text-anchor="middle" font-size="10.5" fill="#8b91a0" font-weight="500">${p.m}</text>`).join('')}
      </svg>
    `;

    // 4. Twin Dot-Matrix Cards (Green & Cobalt Blue)
    const childCols = [1, 2, 1, 3, 5, 3, 2, 1, 1];
    const elderCols = [1, 2, 2, 3, 4, 2, 3, 2, 1];
    const childCount = 64 + state.cases.filter((c) => c.group === 'child').length;
    const elderCount = 78 + state.cases.filter((c) => c.group === 'elder').length + state.elderlyCheckins.length;

    const buildDots = (cols, hex, lightHex, peakTxt) => `
      <div class="dot-matrix">
        <span class="dot-peak-pill">${peakTxt}</span>
        ${cols.map((n, idx) => `
          <div class="dot-col">
            ${Array.from({ length: n }).map((_, j) => `<span class="dot-sq" style="background:${idx === 4 ? hex : (j === 0 ? hex : lightHex)}; opacity:${idx === 4 ? 1 : 0.45 + (j * 0.14)};"></span>`).join('')}
          </div>
        `).join('')}
      </div>
    `;

    document.getElementById('childDotCard').innerHTML = `
      <div class="flex items-center justify-between">
        <span class="card-title" style="font-size:15px;">👶 Child Cases</span>
        <button class="dots-menu" type="button" data-goto="queue">⋯</button>
      </div>
      <div class="dot-card-body">
        <div class="dot-big-num tabular">${childCount}</div>
        ${buildDots(childCols, '#1ea849', '#7ad896', 'Peak: <strong>Thu</strong>')}
        <div style="text-align:right;">
          <div class="text-xs text-muted">vs last week</div>
          <div class="fw-700 tabular" style="font-size:14px;">+14</div>
        </div>
      </div>
    `;

    document.getElementById('elderDotCard').innerHTML = `
      <div class="flex items-center justify-between">
        <span class="card-title" style="font-size:15px;">🧓 Elder Check-ins</span>
        <button class="dots-menu" type="button" data-goto="elderly">⋯</button>
      </div>
      <div class="dot-card-body">
        <div class="dot-big-num tabular">${elderCount}</div>
        ${buildDots(elderCols, '#2366f5', '#8ab0ff', 'Highest: <strong>Today</strong>')}
        <div style="text-align:right;">
          <div class="text-xs text-muted">vs last week</div>
          <div class="fw-700 tabular" style="font-size:14px;">+28</div>
        </div>
      </div>
    `;

    // 5. Glassmorphic Gradient Insights Card (Click to cycle)
    const insights = [
      {
        stat: '89%',
        title: 'On-time ASHA response rose by 11% compared to last week.',
        desc: 'Voice reporting and auto-matching prevented 14 village escalations across Wardha & Sitapur.',
      },
      {
        stat: `${Math.max(1, escalated + sosActive)}`,
        title: 'Priority alerts require immediate volunteer confirmation.',
        desc: 'Click the SOS tab to review elderly check-ins or trigger an automatic Block Officer escalation.',
      },
      {
        stat: '7',
        title: 'Government schemes linked automatically at intake.',
        desc: 'Eligible patients are flagged for Poshan Abhiyaan, Mission Indradhanush, PM-JAY & IGNOAPS.',
      },
    ];
    const ins = insights[state.insightIdx % insights.length];
    document.getElementById('insightCard').innerHTML = `
      <div>
        <span class="insight-pill">💡 Insights</span>
        <div class="insight-big tabular">${esc(ins.stat)}</div>
        <h4 class="insight-title">${esc(ins.title)}</h4>
        <p class="insight-desc">${esc(ins.desc)}</p>
      </div>
      <div class="insight-dots">
        ${insights.map((_, idx) => `<span class="insight-seg ${idx === (state.insightIdx % insights.length) ? 'active' : ''}"></span>`).join('')}
      </div>
    `;

    // 6. Priority Active Cases Table
    const topCases = sortedCases(state.cases.filter((c) => c.status !== 'Resolved')).slice(0, 5);
    document.getElementById('overviewCasesBody').innerHTML = topCases.map((c) => {
      const h = getHelper(c.helperId);
      const grpSym = c.group === 'child' ? '👶' : '🧓';
      return `
        <tr data-open-case="${esc(c.id)}" style="cursor:pointer;">
          <td>
            <div class="fw-700">${grpSym} ${esc(c.name)}</div>
            <div class="text-xs text-muted">${esc(c.id)} · ${esc(c.age)} yrs</div>
          </td>
          <td>${NEED_ICONS[c.need] || '🩺'} ${esc(needLabel(c.need))}</td>
          <td>📍 ${esc(c.village)}</td>
          <td>
            <span class="badge ${tierBadgeClass(c.tier)}">${esc(tierLabel(c.tier))}</span>
            ${c.escalated ? '<span class="badge badge-critical" style="margin-left:3px;">⚠️</span>' : ''}
          </td>
          <td>
            <div class="text-sm fw-600">${esc(h.name)}</div>
            <div class="text-xs text-muted">${esc(h.role.split('(')[0].trim())}</div>
          </td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="5" class="text-muted" style="text-align:center; padding:24px;">All active cases resolved 🎉</td></tr>`;

    // 7. Top Unmet-Need Villages
    const villages = computeVillageMetrics().slice(0, 4);
    document.getElementById('overviewVillages').innerHTML = villages.map((v) => {
      const fillCol = v.severityTier === 'critical' ? 'var(--danger)' : v.severityTier === 'high' ? 'var(--amber)' : 'var(--blue)';
      return `
        <div style="margin-bottom:14px;">
          <div class="flex items-center justify-between">
            <div><span class="fw-700">🏘️ ${esc(v.name)}</span><span class="text-xs text-muted"> · ${esc(v.block)}</span></div>
            <span class="badge ${v.severityTier === 'critical' ? 'badge-critical' : v.severityTier === 'high' ? 'badge-high' : 'badge-teal'} tabular">${v.totalUnmet} unmet</span>
          </div>
          <div class="heat-bar"><div class="heat-fill" style="width:${v.severityIndex}%; background:${fillCol};"></div></div>
          <div class="village-stats-mini">
            <span>🥣 ${v.childNutrition}</span>
            <span>💉 ${v.missedVaccines}</span>
            <span>🧓 ${v.eldersAlone}</span>
            ${v.sosCount > 0 ? `<span style="background:var(--danger-soft); color:var(--danger);">🆘 ${v.sosCount}</span>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  // ---------- Register Form ----------
  function populateVillageSelect() {
    const sel = document.getElementById('inpVillage');
    sel.innerHTML = D.villages.map((v) => `<option value="${esc(v.id)}">${esc(v.name)} (${esc(v.block)})</option>`).join('');
  }

  function renderVoiceSamples() {
    const wrap = document.getElementById('voiceSamplesWrap');
    const samples = D.voiceSamples[state.lang] || D.voiceSamples.en;
    wrap.innerHTML = `<span class="text-xs text-muted" style="align-self:center;">${esc(t('trySample'))}</span>` +
      samples.map((s, idx) => `<button type="button" class="sample-chip" data-sample-idx="${idx}">🗣️ ${esc(s.label)}</button>`).join('');
  }

  function getFormDraftPayload() {
    const risks = Array.from(document.querySelectorAll('#riskGrid input:checked')).map((el) => el.value);
    return {
      group: formDraft.group,
      name: document.getElementById('inpName').value.trim(),
      age: Number(document.getElementById('inpAge').value) || (formDraft.group === 'child' ? 3 : 68),
      village: document.getElementById('inpVillage').value || D.villages[0].id,
      reporter: document.getElementById('inpReporter').value,
      need: formDraft.need,
      condition: document.getElementById('inpCondition').value.trim(),
      risks,
    };
  }

  function updateRegisterPreview() {
    const payload = getFormDraftPayload();
    const urg = computeUrgency(payload);
    const helper = getMatchedHelper(payload.village, payload.group, payload.need, false);
    const schemes = getEligibleSchemes(payload);

    const badge = document.getElementById('previewTierBadge');
    badge.className = `badge ${tierBadgeClass(urg.tier)}`;
    badge.textContent = tierLabel(urg.tier);

    const fill = document.getElementById('previewScoreFill');
    fill.style.width = `${urg.score}%`;
    fill.style.background = urg.tier === 'critical' ? 'var(--danger)' : urg.tier === 'high' ? 'var(--amber)' : 'var(--blue)';

    document.getElementById('previewScoreVal').textContent = String(urg.score);
    document.getElementById('previewSlaText').textContent = `SLA: ${urg.sla}`;

    document.getElementById('previewHelper').innerHTML = `
      <div class="avatar ${esc(helper.roleType)}">${esc(helper.initials)}</div>
      <div style="min-width:0;">
        <div class="fw-700">${esc(helper.name)}</div>
        <div class="text-xs text-secondary">${esc(helper.role)}</div>
        <div class="text-xs text-muted">📍 ${esc(helper.distanceKm)} km · ${esc(helper.languages.join(', '))}</div>
      </div>
    `;
    document.getElementById('previewSchemes').innerHTML = schemes.map((s) => `<span class="scheme-chip">${esc(s.icon)} ${esc(s.name)}</span>`).join('');
  }

  function applyVoicePatch(patch, transcriptText) {
    formDraft.group = patch.group;
    formDraft.need = patch.need;
    document.querySelectorAll('.group-option').forEach((b) => b.classList.toggle('selected', b.getAttribute('data-group') === patch.group));
    document.querySelectorAll('#needGrid .need-btn').forEach((b) => b.classList.toggle('selected', b.getAttribute('data-need') === patch.need));
    if (patch.name) document.getElementById('inpName').value = patch.name;
    if (patch.age != null) document.getElementById('inpAge').value = patch.age;
    if (patch.village) document.getElementById('inpVillage').value = patch.village;
    if (patch.condition) document.getElementById('inpCondition').value = patch.condition;
    document.getElementById('inpReporter').value = 'Voice Kiosk';
    document.querySelectorAll('#riskGrid input').forEach((chk) => {
      const checked = (patch.risks || []).includes(chk.value);
      chk.checked = checked;
      chk.closest('.check-pill').classList.toggle('checked', checked);
    });
    document.getElementById('voiceTranscriptText').textContent = `“${transcriptText}”`;
    document.getElementById('voiceTranscript').classList.add('show');
    updateRegisterPreview();
    showToast('Form auto-filled from voice input!', 'success');
  }

  function parseSpokenText(text) {
    const lower = text.toLowerCase();
    const patch = {
      group: /elder|grandm|grandf|dadi|dada|aaji|aajoba|paati|बुजुर्ग|दादी|आजी|பாட்டி/.test(lower) ? 'elder' : 'child',
      need: 'Daily Care',
      risks: [],
      condition: text,
      name: '',
      age: null,
      village: '',
    };
    if (/vaccin|polio|dpt|immun|टीका|लस|தடுப்பூசி/.test(lower)) { patch.need = 'Vaccination'; patch.risks.push('missedVaccine'); }
    else if (/food|nutri|hunger|weight|पोषण|भोजन|वजन|जेवण|உணவு/.test(lower)) { patch.need = 'Nutrition'; patch.risks.push('malnutrition'); }
    else if (/med|tablet|pill|bp|sugar|दवाई|औषध|மருந்து/.test(lower)) { patch.need = 'Medicines'; patch.risks.push('noMedicine', 'chronic'); }
    if (/alone|lonely|अकेल|एकट|தனி/.test(lower)) patch.risks.push('livesAlone');
    const ageMatch = text.match(/(\d{1,3})/);
    patch.age = ageMatch ? Math.min(105, Number(ageMatch[1])) : (patch.group === 'child' ? 2 : 72);
    const foundVillage = D.villages.find((v) => lower.includes(v.name.toLowerCase()));
    if (foundVillage) patch.village = foundVillage.id;
    patch.name = patch.group === 'child' ? 'Voice Reported Child' : 'Voice Reported Elder';
    return patch;
  }

  function triggerVoiceRecognition() {
    const micBtn = document.getElementById('micBtn');
    const statusEl = document.getElementById('voiceStatus');
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRec) {
      const sample = (D.voiceSamples[state.lang] || D.voiceSamples.en)[0];
      micBtn.classList.add('listening');
      statusEl.textContent = t('listening');
      setTimeout(() => {
        micBtn.classList.remove('listening');
        statusEl.textContent = t('voiceDesc');
        applyVoicePatch(sample.patch, sample.text);
      }, 950);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = D.speechLocales[state.lang] || 'en-IN';
      rec.interimResults = false;
      micBtn.classList.add('listening');
      statusEl.textContent = t('listening');
      rec.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        applyVoicePatch(parseSpokenText(transcript), transcript);
      };
      rec.onerror = () => {
        const sample = (D.voiceSamples[state.lang] || D.voiceSamples.en)[0];
        applyVoicePatch(sample.patch, sample.text);
      };
      rec.onend = () => { micBtn.classList.remove('listening'); statusEl.textContent = t('voiceDesc'); };
      rec.start();
    } catch {
      micBtn.classList.remove('listening');
      statusEl.textContent = t('voiceDesc');
    }
  }

  // ---------- Queue ----------
  function renderQueue() {
    const f = state.queueFilter;
    const q = state.queueSearch.trim().toLowerCase();
    const filtered = sortedCases(state.cases).filter((c) => {
      if (f === 'critical' && c.tier !== 'critical') return false;
      if (f === 'child' && c.group !== 'child') return false;
      if (f === 'elder' && c.group !== 'elder') return false;
      if (f === 'escalated' && !c.escalated) return false;
      if (f === 'resolved' && c.status !== 'Resolved') return false;
      if (q && !`${c.id} ${c.name} ${c.village} ${c.need} ${c.condition}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const listEl = document.getElementById('queueList');
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">No cases match this filter. Try clearing the search or register a new case.</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((c) => {
      const h = getHelper(c.helperId);
      const schemes = getEligibleSchemes(c).slice(0, 3);
      const cardCls = c.status === 'Resolved' ? 'resolved' : c.escalated ? 'escalated' : c.tier;
      return `
        <article class="case-card ${cardCls}">
          <div>
            <div class="case-top">
              <span class="case-id">${esc(c.id)}</span>
              <span class="badge ${tierBadgeClass(c.tier)}">${esc(tierLabel(c.tier))} · ${c.urgencyScore}</span>
              <span class="badge ${c.status === 'Resolved' ? 'badge-resolved' : 'badge-neutral'}">${esc(statusLabel(c.status))}</span>
              ${c.escalated && c.status !== 'Resolved' ? '<span class="badge badge-critical">⚠️ Escalated</span>' : ''}
            </div>
            <h3 class="case-name">${c.group === 'child' ? '👶' : '🧓'} ${esc(c.name)} <span class="text-sm text-muted" style="font-weight:500;">· ${esc(c.age)} yrs</span></h3>
            <div class="case-meta" style="margin-top:4px;">
              <span>${NEED_ICONS[c.need] || '🩺'} <strong>${esc(needLabel(c.need))}</strong></span>
              <span>📍 ${esc(c.village)}</span>
              <span>🤝 ${esc(h.name)} (${esc(h.distanceKm)} km)</span>
              <span>🕐 ${esc(c.createdAt)}</span>
            </div>
            <div class="text-sm text-secondary mb-12">${esc(c.condition)}</div>
            <div class="chip-row">${schemes.map((s) => `<span class="scheme-chip">${esc(s.icon)} ${esc(s.name)}</span>`).join('')}</div>
          </div>
          <div class="case-actions">
            <div class="sla-note ${c.status === 'Resolved' ? 'ok' : c.escalated ? 'urgent' : ''}">${esc(c.slaLabel)}</div>
            <button class="btn btn-soft btn-sm" type="button" data-open-case="${esc(c.id)}">View &amp; Act →</button>
            ${c.status !== 'Resolved' && !c.escalated ? `<button class="btn btn-danger-outline btn-sm" type="button" data-escalate-case="${esc(c.id)}">⚠️ Escalate Demo</button>` : ''}
          </div>
        </article>
      `;
    }).join('');
  }

  // ---------- Field Action ----------
  function renderFieldView() {
    const activeList = sortedCases(state.cases);
    document.getElementById('fieldCaseList').innerHTML = activeList.map((c) => `
      <button class="field-case-item ${c.id === state.selectedFieldCaseId ? 'active' : ''}" type="button" data-field-select="${esc(c.id)}">
        <div class="flex items-center justify-between gap-8">
          <span class="fw-700 text-sm">${c.group === 'child' ? '👶' : '🧓'} ${esc(c.name)}</span>
          <span class="badge ${c.status === 'Resolved' ? 'badge-resolved' : tierBadgeClass(c.tier)}" style="font-size:10px;">${esc(c.status === 'Resolved' ? statusLabel('Resolved') : tierLabel(c.tier))}</span>
        </div>
        <div class="text-xs text-muted" style="margin-top:4px;">${NEED_ICONS[c.need]} ${esc(needLabel(c.need))} · 📍 ${esc(c.village)}</div>
      </button>
    `).join('');

    const c = state.cases.find((x) => x.id === state.selectedFieldCaseId) || activeList[0];
    const panel = document.getElementById('fieldDetailPanel');
    if (!c) { panel.innerHTML = `<div class="empty-state">${esc(t('selectCaseHint'))}</div>`; return; }

    const helper = getHelper(c.helperId);
    const stepIdx = Math.max(0, STATUS_ORDER.indexOf(c.status));
    const checklistOptions = c.group === 'child'
      ? ['Growth check & MUAC tape', 'Nutrition kit delivered', 'Vaccine dose arranged', 'Poshan Abhiyaan enrolled']
      : ['BP & sugar check done', 'Essential medicines delivered', 'Companionship visit done', 'Pension / PM-JAY verified'];
    const schemes = getEligibleSchemes(c);

    panel.innerHTML = `
      <div class="flex items-center justify-between" style="flex-wrap:wrap; gap:10px;">
        <div>
          <div class="case-id">${esc(c.id)} · ${esc(c.village)}</div>
          <h2 class="page-title" style="font-size:22px; margin:2px 0;">${c.group === 'child' ? '👶' : '🧓'} ${esc(c.name)} (${esc(c.age)} yrs)</h2>
          <div class="text-sm text-secondary">${NEED_ICONS[c.need]} ${esc(needLabel(c.need))} — ${esc(c.condition)}</div>
        </div>
        <span class="badge ${tierBadgeClass(c.tier)}">${esc(tierLabel(c.tier))} · ${c.urgencyScore}</span>
      </div>

      <div class="stepper">
        ${STATUS_ORDER.map((st, idx) => {
          const cls = idx < stepIdx || c.status === 'Resolved' ? 'done' : idx === stepIdx ? 'current' : '';
          return `<div class="stepper-item ${cls}"><span class="stepper-dot">${cls === 'done' ? '✓' : idx + 1}</span><span>${esc(statusLabel(st))}</span></div>`;
        }).join('')}
      </div>

      <div class="match-box">
        <div class="flex items-center justify-between" style="flex-wrap:wrap; gap:10px;">
          <div class="helper-mini">
            <div class="avatar ${esc(helper.roleType)}">${esc(helper.initials)}</div>
            <div>
              <div class="fw-700">${esc(helper.name)}</div>
              <div class="text-xs text-secondary">${esc(helper.role)} · 📞 ${esc(helper.phone)}</div>
            </div>
          </div>
          <div class="flex gap-8" style="flex-wrap:wrap;">
            ${c.status === 'Matched' || c.status === 'Registered' ? `<button class="btn btn-primary btn-sm" type="button" data-accept-case="${esc(c.id)}">✓ ${esc(t('acceptCase'))}</button>` : ''}
            ${c.status !== 'Resolved' && !c.escalated ? `<button class="btn btn-danger-outline btn-sm" type="button" data-escalate-case="${esc(c.id)}">⚠️ ${esc(t('simulateBreach'))}</button>` : ''}
          </div>
        </div>
      </div>

      <div class="chip-row mb-16">${schemes.map((s) => `<span class="scheme-chip">${esc(s.icon)} ${esc(s.name)}</span>`).join('')}</div>

      <div class="form-grid mb-16">
        <div class="form-field full">
          <label class="form-label">✅ ${esc(t('visitChecklist'))}</label>
          <div class="check-grid" id="fieldChecklist">
            ${checklistOptions.map((opt) => {
              const checked = (c.checklist || []).includes(opt);
              return `<label class="check-pill ${checked ? 'checked' : ''}"><input type="checkbox" value="${esc(opt)}" ${checked ? 'checked' : ''} /><span>${esc(opt)}</span></label>`;
            }).join('')}
          </div>
        </div>
        <div class="form-field">
          <label class="form-label" for="fieldReminderDate">📅 ${esc(t('nextReminder'))}</label>
          <input class="input" id="fieldReminderDate" type="date" value="${esc(c.nextReminder || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="fieldNotes">🗒️ ${esc(t('visitNotes'))}</label>
          <input class="input" id="fieldNotes" type="text" value="${esc(c.notes || '')}" placeholder="e.g. Delivered kit, next visit booked" />
        </div>
      </div>

      <div class="flex gap-8 mb-16" style="flex-wrap:wrap;">
        ${c.status !== 'Resolved' ? `
          <button class="btn btn-soft" type="button" data-visit-case="${esc(c.id)}">🩺 ${esc(t('logVisit'))}</button>
          <button class="btn btn-primary" type="button" data-resolve-case="${esc(c.id)}">✅ ${esc(t('resolveCase'))}</button>
        ` : `<span class="badge badge-resolved">✅ Case Resolved — Follow-up reminder active</span>`}
      </div>

      <h4 class="card-title mb-12">🕒 ${esc(t('auditTimeline'))}</h4>
      <div class="timeline">
        ${(c.timeline || []).map((ev) => `
          <div class="timeline-item">
            <span class="timeline-dot ${ev.type === 'danger' ? 'danger' : ev.type === 'success' ? 'success' : ''}"></span>
            <div class="timeline-time">${esc(ev.time)}</div>
            <div class="timeline-text">${esc(ev.text)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  // ---------- Elderly SOS ----------
  function renderElderlyView() {
    const selected = state.elderlyCheckins.find((e) => e.id === state.selectedElderId) || state.elderlyCheckins[0];
    const helper = getHelper(selected.helperId);
    const statusMeta = {
      ok: { cls: 'ok', text: `✅ ${t('statusOk')}` },
      pending: { cls: 'pending', text: `⏳ ${t('statusPending')}` },
      missed: { cls: 'missed', text: `⚠️ ${t('statusMissed')}` },
      sos: { cls: 'sos', text: `🚨 ${t('statusSos')}` },
    }[selected.status] || { cls: 'pending', text: t('statusPending') };

    document.getElementById('elderlyPhoneCard').innerHTML = `
      <div class="checkin-header">
        <div>
          <div class="text-xs fw-700 text-muted">🧓 SENIOR ONE-TAP SCREEN</div>
          <div style="font-family:var(--font-display); font-size:19px; font-weight:700;">${esc(selected.name)} · ${esc(selected.age)}</div>
          <div class="text-xs text-secondary">📍 ${esc(selected.village)} · ${esc(selected.condition)}</div>
        </div>
        <span class="checkin-status-pill ${statusMeta.cls}">${esc(statusMeta.text)}</span>
      </div>

      <button class="big-okay-btn" type="button" id="tapOkayBtn">
        <span>✅ ${esc(t('imOkay'))}</span>
        <span class="big-okay-sub">${esc(t('imOkaySub'))}</span>
      </button>

      <button class="big-sos-btn ${selected.status === 'sos' ? 'active-alert' : ''}" type="button" id="tapSosBtn">
        <span class="sym-lg">🆘</span>
        <span>${esc(t('sosBtn'))}</span>
      </button>

      <div class="quick-sym-grid">
        <button class="quick-sym-btn" type="button" data-quick-need="Nutrition"><span class="sym">🥣</span><span>${esc(t('quickNeedFood'))}</span></button>
        <button class="quick-sym-btn" type="button" data-quick-need="Medicines"><span class="sym">💊</span><span>${esc(t('quickNeedMed'))}</span></button>
        <button class="quick-sym-btn" type="button" data-quick-need="Daily Care"><span class="sym">🩺</span><span>${esc(t('quickNeedDoc'))}</span></button>
        <button class="quick-sym-btn" type="button" data-quick-need="Call"><span class="sym">📞</span><span>${esc(t('quickNeedCall'))}</span></button>
      </div>

      <div class="elderly-meta-row">
        <div class="elderly-stat"><span class="text-xs text-muted">⏰ ${esc(t('deadlineLabel'))}</span><strong class="tabular">${esc(selected.deadline)}</strong></div>
        <div class="elderly-stat"><span class="text-xs text-muted">🔥 ${esc(t('streakLabel'))}</span><strong class="tabular">${selected.streak} days</strong></div>
        <div class="elderly-stat"><span class="text-xs text-muted">🤝 ${esc(t('helperLabel'))}</span><strong style="font-size:13px;">${esc(helper.name.split(' ')[0])}</strong></div>
      </div>

      <div class="mt-16 flex items-center justify-between gap-8" style="flex-wrap:wrap;">
        <span class="text-xs text-muted">Last check-in: <strong>${esc(selected.lastCheckIn)}</strong></span>
        <button class="btn btn-danger-outline btn-sm" type="button" id="simMissedBtn">⏰ ${esc(t('simulateMiss'))}</button>
      </div>
    `;

    document.getElementById('elderlyWatchlist').innerHTML = state.elderlyCheckins.map((e) => {
      const h = getHelper(e.helperId);
      const pillCls = e.status === 'ok' ? 'badge-resolved' : e.status === 'pending' ? 'badge-high' : 'badge-critical';
      const pillTxt = e.status === 'ok' ? '✅ OK' : e.status === 'pending' ? `⏳ Due ${e.deadline}` : e.status === 'sos' ? '🆘 SOS' : '⚠️ MISSED';
      return `
        <div class="checkin-member-row ${e.id === selected.id ? 'selected' : ''}" data-elder-select="${esc(e.id)}" style="cursor:pointer;">
          <div>
            <div class="fw-700">🧓 ${esc(e.name)} <span class="text-xs text-muted">(${esc(e.age)})</span></div>
            <div class="text-xs text-secondary">📍 ${esc(e.village)} · Helper: ${esc(h.name)}</div>
            <div class="text-xs text-muted">Deadline: ${esc(e.deadline)} · Streak: ${e.streak}d</div>
          </div>
          <span class="badge ${pillCls}">${esc(pillTxt)}</span>
        </div>
      `;
    }).join('');
  }

  function createAutoAlertCase(elder, reasonText, isSos) {
    const id = `IP-${state.nextSeq++}`;
    const helper = getHelper(elder.helperId);
    const newCase = {
      id,
      group: 'elder',
      name: elder.name,
      age: elder.age,
      gender: 'U',
      village: elder.village,
      reporter: isSos ? '🆘 Elderly SOS Button' : '⏰ Missed Daily Check-in',
      need: 'Daily Care',
      condition: reasonText,
      risks: ['livesAlone', 'chronic'],
      urgencyScore: isSos ? 98 : 90,
      tier: 'critical',
      status: 'Matched',
      escalated: true,
      slaLabel: isSos ? 'SOS EMERGENCY · Call immediately' : 'Missed Check-in · Volunteer pinged',
      helperId: helper.id,
      primaryHelperId: helper.id,
      createdAt: 'Just now',
      responseHrs: 0.2,
      nextReminder: new Date().toISOString().slice(0, 10),
      checklist: [],
      notes: '',
      timeline: [
        { time: nowTime(), text: reasonText, type: 'danger' },
        { time: nowTime(), text: `Instant SMS + voice ping sent to ${helper.name} (${helper.role}, ${helper.distanceKm} km).`, type: 'normal' },
      ],
    };

    if (state.offline) {
      state.offlineQueue.unshift(newCase);
      showToast(`Offline: ${isSos ? 'SOS' : 'Alert'} queued locally.`, 'warn');
    } else {
      state.cases.unshift(newCase);
      showToast(`${isSos ? 'SOS ACTIVE!' : 'Missed check-in!'} ${helper.name} pinged (${helper.distanceKm} km).`, 'danger');
    }
    state.selectedFieldCaseId = id;
    saveState();
    updateNetworkUI();
    renderAll();
  }

  // ---------- Impact Dashboard ----------
  function renderImpact() {
    const villages = computeVillageMetrics();
    document.getElementById('villageHeatmap').innerHTML = villages.map((v) => {
      const barCol = v.severityTier === 'critical' ? 'var(--danger)' : v.severityTier === 'high' ? 'var(--amber)' : 'var(--blue)';
      const badgeCls = v.severityTier === 'critical' ? 'badge-critical' : v.severityTier === 'high' ? 'badge-high' : 'badge-teal';
      const badgeTxt = v.severityTier === 'critical' ? 'Critical Zone' : v.severityTier === 'high' ? 'High Priority' : 'Stable';
      return `
        <div class="village-tile sev-${v.severityTier}">
          <div class="flex items-center justify-between gap-8">
            <div><div class="fw-700" style="font-size:15px;">🏘️ ${esc(v.name)}</div><div class="text-xs text-muted">${esc(v.block)} · Pop. ${esc(v.pop)}</div></div>
            <span class="badge ${badgeCls}">${esc(badgeTxt)}</span>
          </div>
          <div class="heat-bar"><div class="heat-fill" style="width:${v.severityIndex}%; background:${barCol};"></div></div>
          <div class="flex items-center justify-between text-xs mb-12">
            <span class="text-secondary">Unmet Index: <strong class="tabular">${v.severityIndex}/100</strong></span>
            <span class="text-muted">Avg: <strong class="tabular">${v.avgResponse}h</strong></span>
          </div>
          <div class="village-stats-mini">
            <span>🥣 ${v.childNutrition} nutrition</span>
            <span>💉 ${v.missedVaccines} vax</span>
            <span>🧓 ${v.eldersAlone} alone</span>
            ${v.sosCount ? `<span style="background:var(--danger-soft); color:var(--danger);">🆘 ${v.sosCount} SOS</span>` : ''}
          </div>
        </div>
      `;
    }).join('');

    document.getElementById('villageTableBody').innerHTML = villages.map((v) => `
      <tr>
        <td><div class="fw-700">🏘️ ${esc(v.name)}</div><div class="text-xs text-muted">${esc(v.phc)}</div></td>
        <td class="tabular fw-600">🥣 ${v.childNutrition}</td>
        <td class="tabular fw-600">💉 ${v.missedVaccines}</td>
        <td class="tabular fw-600">🧓 ${v.eldersAlone}</td>
        <td class="tabular"><strong>${v.openCount}</strong> open ${v.sosCount ? `<span class="badge badge-critical" style="margin-left:5px;">🆘 ${v.sosCount}</span>` : ''}</td>
        <td class="tabular">${v.avgResponse} hrs</td>
        <td><span class="badge ${v.severityTier === 'critical' ? 'badge-critical' : v.severityTier === 'high' ? 'badge-high' : 'badge-teal'}">${v.severityIndex}/100</span></td>
      </tr>
    `).join('');

    // Weekly SVG Chart (Cobalt Blue & Emerald Green)
    const trend = D.weeklyTrend;
    const maxVal = Math.max(...trend.map((d) => Math.max(d.opened, d.resolved)), 15);
    const w = 520, h = 210, padL = 32, padB = 28, padT = 14;
    const plotW = w - padL - 12, plotH = h - padB - padT, groupW = plotW / trend.length;

    const barsSvg = trend.map((d, i) => {
      const cx = padL + i * groupW + groupW / 2;
      const bw = 15;
      const oh = (d.opened / maxVal) * plotH;
      const rh = (d.resolved / maxVal) * plotH;
      return `
        <rect x="${cx - bw - 2}" y="${padT + plotH - oh}" width="${bw}" height="${oh}" rx="5" fill="#2366f5"/>
        <rect x="${cx + 2}" y="${padT + plotH - rh}" width="${bw}" height="${rh}" rx="5" fill="#1ea849"/>
        <text x="${cx}" y="${h - 8}" text-anchor="middle" font-size="11" fill="#5c6270" font-weight="600">${d.day}</text>
      `;
    }).join('');
    const gridSvg = [0, 0.5, 1].map((frac) => {
      const y = padT + plotH - frac * plotH;
      return `<line x1="${padL}" y1="${y}" x2="${w - 8}" y2="${y}" stroke="#e6e8ee" stroke-dasharray="${frac === 0 ? '' : '3 3'}"/><text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#8b91a0">${Math.round(frac * maxVal)}</text>`;
    }).join('');
    document.getElementById('weeklyChart').innerHTML = `<svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block;">${gridSvg}${barsSvg}</svg>`;

    // Breakdown Bars
    const totalCases = Math.max(1, state.cases.length);
    document.getElementById('needBreakdownBars').innerHTML = ['Nutrition', 'Vaccination', 'Medicines', 'Daily Care'].map((n) => {
      const count = state.cases.filter((c) => c.need === n).length;
      const pct = Math.round((count / totalCases) * 100);
      return `<div class="bar-row"><span class="bar-label">${NEED_ICONS[n]} ${esc(needLabel(n))}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(8, pct)}%;"></div></div><span class="bar-val tabular">${count}</span></div>`;
    }).join('');

    document.getElementById('roleResponseBars').innerHTML = [
      { label: '🩺 ASHA Worker', hrs: 1.3, pct: 38, col: '#1ea849' },
      { label: '🙋 Volunteer', hrs: 1.8, pct: 54, col: '#f08a24' },
      { label: '🤝 NGO Team', hrs: 2.3, pct: 70, col: '#2366f5' },
    ].map((r) => `<div class="bar-row"><span class="bar-label">${r.label}</span><div class="bar-track"><div class="bar-fill" style="width:${r.pct}%; background:${r.col};"></div></div><span class="bar-val tabular">${r.hrs}h</span></div>`).join('');

    document.getElementById('schemeSummaryGrid').innerHTML = D.schemes.map((s) => {
      const count = state.cases.filter((c) => s.match(c)).length;
      return `
        <div class="scheme-card">
          <div class="flex items-center justify-between gap-8" style="margin-bottom:6px;">
            <span class="sym">${esc(s.icon)}</span>
            <span class="badge badge-teal tabular">${count} eligible</span>
          </div>
          <h4 class="scheme-name">${esc(s.name)}</h4>
          <p class="scheme-desc">${esc(s.desc)}</p>
        </div>
      `;
    }).join('');
  }

  // ---------- Drawer ----------
  let drawerCaseId = null;
  function openCaseDrawer(id) {
    const c = state.cases.find((x) => x.id === id);
    if (!c) return;
    drawerCaseId = id;
    const h = getHelper(c.helperId);
    const schemes = getEligibleSchemes(c);

    document.getElementById('drawerCaseId').textContent = `${c.id} · ${c.village} · ${c.createdAt}`;
    document.getElementById('drawerTitle').textContent = `${c.group === 'child' ? '👶' : '🧓'} ${c.name} (${c.age} yrs)`;
    document.getElementById('drawerBody').innerHTML = `
      <div class="chip-row mb-16">
        <span class="badge ${tierBadgeClass(c.tier)}">${esc(tierLabel(c.tier))} · ${c.urgencyScore}/100</span>
        <span class="badge ${c.status === 'Resolved' ? 'badge-resolved' : 'badge-neutral'}">${esc(statusLabel(c.status))}</span>
        ${c.escalated && c.status !== 'Resolved' ? '<span class="badge badge-critical">⚠️ Escalated</span>' : ''}
      </div>
      <div class="match-box"><div class="text-xs fw-700 text-secondary mb-12">${NEED_ICONS[c.need]} ${esc(needLabel(c.need))} · Reported by ${esc(c.reporter)}</div><div class="text-sm">${esc(c.condition)}</div></div>
      <div class="match-box"><div class="text-xs fw-700 text-secondary mb-12">🤝 Assigned Helper</div><div class="helper-mini"><div class="avatar ${esc(h.roleType)}">${esc(h.initials)}</div><div><div class="fw-700">${esc(h.name)}</div><div class="text-xs text-secondary">${esc(h.role)} · ${esc(h.distanceKm)} km</div><div class="text-xs text-muted">📞 ${esc(h.phone)}</div></div></div></div>
      <div class="mb-16"><div class="text-xs fw-700 text-secondary mb-12">🏛️ Eligible Government Schemes</div><div class="chip-row">${schemes.map((s) => `<span class="scheme-chip">${esc(s.icon)} ${esc(s.name)}</span>`).join('')}</div></div>
      <div><div class="text-xs fw-700 text-secondary mb-12">🕒 Audit &amp; Escalation Timeline</div><div class="timeline">${(c.timeline || []).map((ev) => `<div class="timeline-item"><span class="timeline-dot ${ev.type === 'danger' ? 'danger' : ev.type === 'success' ? 'success' : ''}"></span><div class="timeline-time">${esc(ev.time)}</div><div class="timeline-text">${esc(ev.text)}</div></div>`).join('')}</div></div>
    `;
    document.getElementById('drawerFoot').innerHTML = `
      <button class="btn btn-primary btn-sm" type="button" data-open-field="${esc(c.id)}">🩺 Open in Field Action</button>
      ${c.status !== 'Resolved' && !c.escalated ? `<button class="btn btn-danger-outline btn-sm" type="button" data-escalate-case="${esc(c.id)}">⚠️ Escalate Now</button>` : ''}
      ${c.status !== 'Resolved' ? `<button class="btn btn-soft btn-sm" type="button" data-resolve-case="${esc(c.id)}">✅ Mark Resolved</button>` : ''}
    `;
    document.getElementById('caseDrawerBackdrop').classList.add('open');
  }

  function closeDrawer() {
    document.getElementById('caseDrawerBackdrop').classList.remove('open');
    drawerCaseId = null;
  }

  // ---------- Mutations ----------
  function escalateCase(id) {
    const c = state.cases.find((x) => x.id === id);
    if (!c) return;
    const officer = D.helpers.find((h) => h.roleType === 'officer') || D.helpers[0];
    c.escalated = true;
    c.tier = 'critical';
    c.urgencyScore = Math.max(c.urgencyScore, 91);
    c.helperId = officer.id;
    c.slaLabel = 'SLA breached · Escalated to Block Officer';
    c.timeline.push({ time: nowTime(), text: `Auto-escalated to ${officer.name} (Block Health Officer).`, type: 'danger' });
    saveState();
    renderAll();
    if (drawerCaseId === id) openCaseDrawer(id);
    showToast(`Case ${c.id} escalated to ${officer.name}!`, 'danger');
  }

  function acceptCase(id) {
    const c = state.cases.find((x) => x.id === id);
    if (!c) return;
    const h = getHelper(c.helperId);
    c.status = 'Accepted';
    c.slaLabel = 'Accepted · Home visit en route';
    c.timeline.push({ time: nowTime(), text: `${h.name} accepted the case and started home visit.`, type: 'success' });
    saveState();
    renderAll();
    showToast(`${h.name} accepted case ${c.id}.`, 'success');
  }

  function logVisit(id) {
    const c = state.cases.find((x) => x.id === id);
    if (!c) return;
    const checked = Array.from(document.querySelectorAll('#fieldChecklist input:checked')).map((i) => i.value);
    const rem = document.getElementById('fieldReminderDate')?.value || '';
    const notes = document.getElementById('fieldNotes')?.value.trim() || '';
    c.checklist = checked;
    c.nextReminder = rem;
    c.notes = notes;
    c.status = 'Visited';
    c.slaLabel = rem ? `Next reminder: ${rem}` : 'Visit logged';
    c.timeline.push({ time: nowTime(), text: `Home visit completed (${checked.length} action(s)).${rem ? ` Reminder: ${rem}.` : ''}`, type: 'success' });
    saveState();
    renderAll();
    showToast(`Visit saved for ${c.id}!`, 'success');
  }

  function resolveCase(id) {
    const c = state.cases.find((x) => x.id === id);
    if (!c) return;
    c.status = 'Resolved';
    c.escalated = false;
    c.slaLabel = `Resolved in ${c.responseHrs || 1.2} hrs`;
    c.timeline.push({ time: nowTime(), text: 'Case resolved and verified. Beneficiary stays enrolled in reminders.', type: 'success' });
    saveState();
    renderAll();
    if (drawerCaseId === id) closeDrawer();
    showToast(`Case ${c.id} marked resolved!`, 'success');
  }

  function renderAll() {
    renderBadges();
    renderOverview();
    renderQueue();
    renderFieldView();
    renderElderlyView();
    renderImpact();
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    // Login Role Selector
    document.querySelectorAll('#loginRolePills .role-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        loginRole = pill.getAttribute('data-role');
        document.querySelectorAll('#loginRolePills .role-pill').forEach((p) => p.classList.toggle('active', p === pill));
        document.getElementById('loginId').value = DEMO_USERS[loginRole].id;
      });
    });

    // Login Mode Tabs (Password vs OTP)
    document.querySelectorAll('.auth-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        loginMode = btn.getAttribute('data-authmode');
        document.querySelectorAll('.auth-mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('loginPwField').classList.toggle('hidden', loginMode !== 'password');
        document.getElementById('loginOtpField').classList.toggle('hidden', loginMode !== 'otp');
      });
    });

    document.getElementById('togglePwBtn').addEventListener('click', (e) => {
      const inp = document.getElementById('loginPassword');
      const showing = inp.type === 'text';
      inp.type = showing ? 'password' : 'text';
      e.target.textContent = showing ? 'Show' : 'Hide';
    });

    document.getElementById('sendOtpBtn').addEventListener('click', () => {
      document.getElementById('loginOtp').value = '4821';
      showToast('Demo OTP sent: 4821', 'success');
    });

    document.getElementById('loginForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = document.getElementById('loginId').value.trim();
      const err = document.getElementById('loginError');
      if (!id) {
        err.textContent = 'Please enter your mobile number or official ID.';
        err.classList.add('show');
        return;
      }
      if (loginMode === 'password') {
        const pw = document.getElementById('loginPassword').value.trim();
        if (pw.length < 4) {
          err.textContent = 'Please enter your password or demo PIN (care@2026).';
          err.classList.add('show');
          return;
        }
      } else {
        const otp = document.getElementById('loginOtp').value.trim();
        if (otp.length < 4) {
          err.textContent = 'Tap "Send OTP" or enter a 4-digit OTP code.';
          err.classList.add('show');
          return;
        }
      }
      err.classList.remove('show');
      signInAs(loginRole, id);
    });

    document.querySelectorAll('[data-quick-login]').forEach((btn) => {
      btn.addEventListener('click', () => signInAs(btn.getAttribute('data-quick-login')));
    });

    // User Menu & Logout
    document.getElementById('userMenuBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('userMenuDropdown').classList.toggle('open');
    });
    document.getElementById('logoutBtn').addEventListener('click', () => {
      state.user = null;
      document.getElementById('userMenuDropdown').classList.remove('open');
      saveState();
      renderAuthGate();
      showToast('Signed out securely.');
    });

    // Nav tabs
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchView(tab.getAttribute('data-view')));
    });
    document.getElementById('brandLink').addEventListener('click', (e) => { e.preventDefault(); switchView('overview'); });
    document.getElementById('sosBellBtn').addEventListener('click', () => switchView('elderly'));

    // Global delegated clicks
    document.body.addEventListener('click', (e) => {
      if (!e.target.closest('.user-menu-wrap')) {
        document.getElementById('userMenuDropdown')?.classList.remove('open');
      }

      const funnelCol = e.target.closest('[data-funnel-idx]');
      if (funnelCol) {
        state.activeFunnelIdx = Number(funnelCol.getAttribute('data-funnel-idx'));
        renderOverview();
        return;
      }

      if (e.target.closest('#insightCard')) {
        state.insightIdx = (state.insightIdx + 1) % 3;
        renderOverview();
        return;
      }

      const goto = e.target.closest('[data-goto]');
      if (goto) { switchView(goto.getAttribute('data-goto')); return; }

      const openCase = e.target.closest('[data-open-case]');
      if (openCase) { openCaseDrawer(openCase.getAttribute('data-open-case')); return; }

      const escBtn = e.target.closest('[data-escalate-case]');
      if (escBtn) { escalateCase(escBtn.getAttribute('data-escalate-case')); return; }

      const accBtn = e.target.closest('[data-accept-case]');
      if (accBtn) { acceptCase(accBtn.getAttribute('data-accept-case')); return; }

      const visBtn = e.target.closest('[data-visit-case]');
      if (visBtn) { logVisit(visBtn.getAttribute('data-visit-case')); return; }

      const resBtn = e.target.closest('[data-resolve-case]');
      if (resBtn) { resolveCase(resBtn.getAttribute('data-resolve-case')); return; }

      const openField = e.target.closest('[data-open-field]');
      if (openField) {
        state.selectedFieldCaseId = openField.getAttribute('data-open-field');
        closeDrawer();
        switchView('field');
        return;
      }

      const fieldSel = e.target.closest('[data-field-select]');
      if (fieldSel) { state.selectedFieldCaseId = fieldSel.getAttribute('data-field-select'); saveState(); renderFieldView(); return; }

      const elderSel = e.target.closest('[data-elder-select]');
      if (elderSel) { state.selectedElderId = elderSel.getAttribute('data-elder-select'); saveState(); renderElderlyView(); return; }

      const sampleBtn = e.target.closest('[data-sample-idx]');
      if (sampleBtn) {
        const s = (D.voiceSamples[state.lang] || D.voiceSamples.en)[Number(sampleBtn.getAttribute('data-sample-idx'))];
        if (s) applyVoicePatch(s.patch, s.text);
        return;
      }

      const quickSym = e.target.closest('[data-quick-need]');
      if (quickSym) {
        const selected = state.elderlyCheckins.find((x) => x.id === state.selectedElderId) || state.elderlyCheckins[0];
        const need = quickSym.getAttribute('data-quick-need');
        if (need === 'Call') {
          const h = getHelper(selected.helperId);
          showToast(`Calling ${h.name} (${h.phone})…`, 'success');
        } else {
          selected.status = 'sos';
          createAutoAlertCase(selected, `One-tap symbol request from ${selected.name}: needs ${need}.`, false);
        }
        return;
      }

      if (e.target.closest('#tapOkayBtn')) {
        const selected = state.elderlyCheckins.find((x) => x.id === state.selectedElderId) || state.elderlyCheckins[0];
        selected.status = 'ok';
        selected.streak = (selected.streak || 0) + 1;
        selected.lastCheckIn = `Today, ${nowTime()}`;
        saveState();
        renderAll();
        showToast(`${selected.name} checked in safely!`, 'success');
        return;
      }

      if (e.target.closest('#tapSosBtn')) {
        const selected = state.elderlyCheckins.find((x) => x.id === state.selectedElderId) || state.elderlyCheckins[0];
        selected.status = 'sos';
        selected.streak = 0;
        createAutoAlertCase(selected, `EMERGENCY SOS triggered by ${selected.name} (${selected.condition}). Immediate visit needed.`, true);
        return;
      }

      if (e.target.closest('#simMissedBtn')) {
        const selected = state.elderlyCheckins.find((x) => x.id === state.selectedElderId) || state.elderlyCheckins[0];
        selected.status = 'missed';
        selected.streak = 0;
        createAutoAlertCase(selected, `Missed ${selected.deadline} daily "I'm Okay" check-in by ${selected.name}. Nearest volunteer alerted.`, false);
        return;
      }
    });

    // Language switchers (login + app header)
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lang = btn.getAttribute('data-lang');
        saveState();
        applyI18n();
        renderAll();
        showToast(`Language: ${btn.textContent.trim()}`);
      });
    });

    // Network toggle & sync
    document.getElementById('networkToggle').addEventListener('click', () => {
      state.offline = !state.offline;
      saveState();
      updateNetworkUI();
      showToast(state.offline ? 'Offline mode ON — saving locally.' : 'Back online!', state.offline ? 'warn' : 'success');
    });
    document.getElementById('syncBtn').addEventListener('click', syncOfflineQueue);

    // Voice & Audio Guidance
    document.getElementById('micBtn').addEventListener('click', triggerVoiceRecognition);
    document.getElementById('micTextBtn').addEventListener('click', triggerVoiceRecognition);
    document.getElementById('readGuideBtn').addEventListener('click', () => speakText(t('guideSpeech')));
    document.getElementById('readElderlyBtn').addEventListener('click', () => speakText(t('elderlySpeech')));

    // Register form
    document.querySelectorAll('.group-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        formDraft.group = btn.getAttribute('data-group');
        document.querySelectorAll('.group-option').forEach((b) => b.classList.toggle('selected', b === btn));
        document.getElementById('inpAge').value = formDraft.group === 'child' ? 3 : 72;
        updateRegisterPreview();
      });
    });
    document.querySelectorAll('#needGrid .need-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        formDraft.need = btn.getAttribute('data-need');
        document.querySelectorAll('#needGrid .need-btn').forEach((b) => b.classList.toggle('selected', b === btn));
        updateRegisterPreview();
      });
    });
    document.getElementById('riskGrid').addEventListener('change', (e) => {
      if (e.target.type === 'checkbox') {
        e.target.closest('.check-pill').classList.toggle('checked', e.target.checked);
        updateRegisterPreview();
      }
    });
    document.body.addEventListener('change', (e) => {
      if (e.target.closest('#fieldChecklist') && e.target.type === 'checkbox') {
        e.target.closest('.check-pill').classList.toggle('checked', e.target.checked);
      }
    });
    ['inpName', 'inpAge', 'inpVillage', 'inpCondition'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateRegisterPreview);
      document.getElementById(id).addEventListener('change', updateRegisterPreview);
    });
    document.getElementById('gpsPinBtn').addEventListener('click', () => {
      const idx = Math.floor(Math.random() * D.villages.length);
      document.getElementById('inpVillage').value = D.villages[idx].id;
      updateRegisterPreview();
      showToast(`Pinned nearest village: ${D.villages[idx].name}`);
    });
    document.getElementById('registerForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = getFormDraftPayload();
      const name = payload.name || (payload.group === 'child' ? 'Unnamed Child' : 'Unnamed Elder');
      const urg = computeUrgency(payload);
      const helper = getMatchedHelper(payload.village, payload.group, payload.need, false);
      const id = `IP-${state.nextSeq++}`;

      const newCase = {
        id,
        group: payload.group,
        name,
        age: payload.age,
        gender: 'U',
        village: payload.village,
        reporter: payload.reporter,
        need: payload.need,
        condition: payload.condition || `${payload.need} support requested.`,
        risks: payload.risks,
        urgencyScore: urg.score,
        tier: urg.tier,
        status: 'Matched',
        escalated: false,
        slaLabel: `SLA remaining: ${urg.sla}`,
        helperId: helper.id,
        primaryHelperId: helper.id,
        createdAt: 'Just now',
        responseHrs: urg.tier === 'critical' ? 0.9 : urg.tier === 'high' ? 1.6 : 2.2,
        nextReminder: '',
        checklist: [],
        notes: '',
        timeline: [
          { time: nowTime(), text: `Registered by ${payload.reporter} (${state.offline ? 'saved offline' : 'live'}).`, type: 'normal' },
          { time: nowTime(), text: `Smart-matched to ${helper.name} (${helper.role}, ${helper.distanceKm} km).`, type: 'success' },
        ],
      };

      if (state.offline) {
        state.offlineQueue.unshift(newCase);
        saveState();
        updateNetworkUI();
        renderAll();
        showToast(`Saved offline (${id}). Will sync automatically.`, 'warn');
      } else {
        state.cases.unshift(newCase);
        state.selectedFieldCaseId = id;
        saveState();
        renderAll();
        showToast(`${id} logged! Alert sent to ${helper.name}.`, 'success');
        switchView('queue');
      }
      document.getElementById('registerForm').reset();
      document.getElementById('voiceTranscript').classList.remove('show');
      document.querySelectorAll('#riskGrid .check-pill').forEach((p) => p.classList.remove('checked'));
      document.getElementById('inpAge').value = formDraft.group === 'child' ? 3 : 72;
      updateRegisterPreview();
    });

    // Queue filters
    document.querySelectorAll('#queueFilters .filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        state.queueFilter = pill.getAttribute('data-filter');
        document.querySelectorAll('#queueFilters .filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
        renderQueue();
      });
    });
    document.getElementById('queueSearch').addEventListener('input', (e) => {
      state.queueSearch = e.target.value;
      renderQueue();
    });

    // Village sort
    document.getElementById('villageSort').addEventListener('change', (e) => {
      state.villageSort = e.target.value;
      renderImpact();
    });

    // Drawer
    document.getElementById('drawerCloseBtn').addEventListener('click', closeDrawer);
    document.getElementById('caseDrawerBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'caseDrawerBackdrop') closeDrawer();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

    // Reset Demo
    document.getElementById('resetDemoBtn').addEventListener('click', () => {
      const currentUser = state.user;
      localStorage.removeItem(STORAGE_KEY);
      state = defaultState();
      state.user = currentUser;
      saveState();
      applyI18n();
      switchView('overview');
      showToast('Demo data restored.');
    });
  }

  function init() {
    populateVillageSelect();
    bindEvents();
    renderAuthGate();
    applyI18n();
    switchView(state.activeView || 'overview');
  }

  init();
})();
