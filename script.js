/* AimBooster Pro 2.0 - Cleaned & Fixed
   - fixes: layout, chart sizing, selected-mode UI, final accuracy doughnut
   - storage keys: abp_settings, abp_sessions, abp_last_mode
*/

const STORE_SETTINGS = 'abp_settings';
const STORE_SESSIONS = 'abp_sessions';
const LAST_MODE = 'abp_last_mode';

const defaults = {
  theme: 'dark',
  targetShape: 'circle',
  targetColor: '#ff6b3d',
  targetSize: 40,
  sounds: 'on',
  missPenalty: 1,
  showMisses: 'on'
};

function loadSettings(){
  try{ const s = JSON.parse(localStorage.getItem(STORE_SETTINGS)); return Object.assign({}, defaults, s || {}); }
  catch(e){ return Object.assign({}, defaults); }
}
function saveSettings(obj){ localStorage.setItem(STORE_SETTINGS, JSON.stringify(obj)); }
function pushSession(session){
  const arr = JSON.parse(localStorage.getItem(STORE_SESSIONS) || '[]');
  arr.push(session);
  localStorage.setItem(STORE_SESSIONS, JSON.stringify(arr));
}

/* ---------------- index.html wiring ---------------- */
if(document.querySelectorAll('.mode-card').length){
  const cards = document.querySelectorAll('.mode-card');
  const last = localStorage.getItem(LAST_MODE);
  // reflect last mode visual
  cards.forEach(btn=>{
    if(btn.dataset.mode === last) btn.classList.add('selected');
    btn.addEventListener('click', ()=>{
      cards.forEach(b=>{ b.classList.remove('selected'); b.setAttribute('aria-pressed','false'); });
      btn.classList.add('selected'); btn.setAttribute('aria-pressed','true');
      document.getElementById('startBtn').dataset.mode = btn.dataset.mode;
      localStorage.setItem(LAST_MODE, btn.dataset.mode);
    });
  });

  // if user has last mode but didn't click, set start dataset
  if(last) document.getElementById('startBtn').dataset.mode = last;

  const startBtn = document.getElementById('startBtn');
  startBtn.addEventListener('click', (e)=>{
    e.preventDefault();
    const mode = startBtn.dataset.mode || localStorage.getItem(LAST_MODE) || 'speed';
    localStorage.setItem(LAST_MODE, mode);
    window.location.href = 'game.html?mode=' + encodeURIComponent(mode);
  });

  // theme toggle (cheap switch)
  const themeToggle = document.getElementById('themeToggle');
  if(themeToggle) themeToggle.addEventListener('click', ()=>{
    const s = loadSettings(); s.theme = s.theme === 'dark' ? 'neon' : 'dark'; saveSettings(s); location.reload();
  });
}

/* ---------------- settings.html wiring ---------------- */
if(document.getElementById('settingsForm')){
  const form = document.getElementById('settingsForm');
  const s = loadSettings();
  document.getElementById('theme').value = s.theme;
  document.getElementById('targetShape').value = s.targetShape;
  document.getElementById('targetColor').value = s.targetColor;
  document.getElementById('targetSize').value = s.targetSize;
  document.getElementById('sounds').value = s.sounds;
  document.getElementById('missPenalty').value = s.missPenalty;
  document.getElementById('showMisses').value = s.showMisses;

  form.addEventListener('submit', (e)=>{
    e.preventDefault();
    const ns = {
      theme: document.getElementById('theme').value,
      targetShape: document.getElementById('targetShape').value,
      targetColor: document.getElementById('targetColor').value,
      targetSize: +document.getElementById('targetSize').value,
      sounds: document.getElementById('sounds').value,
      missPenalty: +document.getElementById('missPenalty').value,
      showMisses: document.getElementById('showMisses').value
    };
    saveSettings(ns);
    alert('Settings saved');
  });

  document.getElementById('resetStorage').addEventListener('click', ()=>{
    if(confirm('Reset all saved data?')){ localStorage.removeItem(STORE_SETTINGS); localStorage.removeItem(STORE_SESSIONS); localStorage.removeItem(LAST_MODE); location.reload(); }
  });
}

/* ---------------- game.html engine ---------------- */
if(document.getElementById('gameArea')){
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || localStorage.getItem(LAST_MODE) || 'speed';
  const settings = loadSettings();

  // UI elements
  const area = document.getElementById('gameArea');
  const scoreEl = document.getElementById('score');
  const missEl = document.getElementById('miss');
  const accEl = document.getElementById('acc');
  const timeEl = document.getElementById('time');
  const modeLabel = document.getElementById('modeLabel');
  const backBtn = document.getElementById('backBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const exitBtn = document.getElementById('exitBtn');
  const resetBtn = document.getElementById('resetBtn');

  // modal elements
  const endModalEl = document.getElementById('endModal');
  const bsModal = new bootstrap.Modal(endModalEl, {keyboard:true});
  const finalScoreEl = document.getElementById('finalScore');
  const finalMissEl = document.getElementById('finalMiss');
  const finalAccEl = document.getElementById('finalAcc');
  const finalDurationEl = document.getElementById('finalDuration');

  modeLabel.textContent = mode.toUpperCase();

  // session vars
  let score = 0, miss = 0, hits = 0, totalClicks = 0;
  let running = true, timer = 0, intervalId = null;
  let targetEl = null;
  let sessionStart = Date.now();

  // chart (line)
  const chartCtx = document.getElementById('scoreChart').getContext('2d');
  const lineChart = new Chart(chartCtx, {
    type:'line',
    data:{ labels:[], datasets:[{label:'score', data:[], fill:false, tension:0.2, pointRadius:2}]},
    options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}}}
  });

  // for doughnut (created only at end)
  let doughnutChart = null;

  // best score display
  const bestKey = 'abp_best_' + mode;
  const best = localStorage.getItem(bestKey) || 0;

  // sound generator
  function playSound(type){
    if(settings.sounds !== 'on') return;
    try{
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      if(type === 'hit'){ o.frequency.value = 880; g.gain.value = 0.02; }
      if(type === 'miss'){ o.frequency.value = 220; g.gain.value = 0.04; }
      if(type === 'start'){ o.frequency.value = 440; g.gain.value = 0.03; }
      o.start(); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
      setTimeout(()=>{ try{o.stop(); ctx.close();}catch(e){} },250);
    } catch(e){}
  }

  // HUD update
  function updateHUD(){
    scoreEl.textContent = score;
    missEl.textContent = miss;
    const accuracy = totalClicks === 0 ? 100 : Math.max(0, Math.round((hits / totalClicks) * 100));
    accEl.textContent = accuracy + '%';
    timeEl.textContent = timer;
  }

  // spawn target
  function spawnTarget(){
    if(!running) return;
    if(targetEl) { try{ targetEl.remove(); }catch(e){} }

    const t = document.createElement('button');
    t.className = 'target';
    t.setAttribute('aria-label','target');
    t.setAttribute('type','button');
    const baseSize = settings.targetSize;
    let size = baseSize;

    // difficulty size changes
    if(mode === 'hard') size = Math.round(baseSize * 0.8);
    if(mode === 'ultra') size = Math.round(baseSize * 0.6);

    t.style.width = size + 'px';
    t.style.height = size + 'px';
    t.style.background = settings.targetColor;

    if(settings.targetShape === 'square') t.classList.add('square');
    if(settings.targetShape === 'glow') t.classList.add('glow');

    const parentRect = area.getBoundingClientRect();
    const maxX = Math.max(8, parentRect.width - size - 8);
    const maxY = Math.max(8, parentRect.height - size - 8);
    const x = Math.random() * maxX;
    const y = Math.random() * maxY;
    t.style.left = x + 'px';
    t.style.top = y + 'px';
    t.style.position = 'absolute';

    // movement
    if(mode === 'hard' || mode === 'ultra'){
      t.dataset.move = '1';
      t.dataset.vx = (Math.random()*2 - 1) * (mode==='ultra'?6:3);
      t.dataset.vy = (Math.random()*2 - 1) * (mode==='ultra'?6:3);
    }

    t.addEventListener('click', (e)=>{
      e.stopPropagation();
      const clickTime = performance.now();
      hits++;
      score += 1;
      totalClicks++;
      playSound('hit');
      showHitFeedback(e.clientX, e.clientY, '+1');
      lineChart.data.labels.push(lineChart.data.labels.length);
      lineChart.data.datasets[0].data.push(score);
      lineChart.update('none');
      // spawn next
      if(mode === 'reaction'){
        // in reaction we hide until next random delay
        try{ t.remove(); }catch(e){}
        targetEl = null;
        spawnReactionCycle();
      } else {
        spawnTarget();
      }
      updateHUD();
    });

    area.appendChild(t);
    targetEl = t;
  }

  // reaction cycle
  function spawnReactionCycle(){
    if(!running) return;
    const delay = Math.random()*1500 + 400; // 400-1900ms
    setTimeout(()=>{
      if(!running) return;
      spawnTarget();
    }, delay);
  }

  // hits/misses feedback
  function showHitFeedback(x,y,text){
    const p = document.createElement('div');
    p.className = 'hit-pop text-warning';
    p.style.left = x + 'px';
    p.style.top = y + 'px';
    p.textContent = text;
    document.body.appendChild(p);
    setTimeout(()=>{ try{ p.remove(); }catch(e){} },450);
  }

  // miss detection (click on area)
  area.addEventListener('mousedown', (e)=>{
    if(e.target === area){
      miss += settings.missPenalty;
      totalClicks++;
      playSound('miss');
      if(settings.showMisses === 'on') showHitFeedback(e.clientX, e.clientY, '-'+settings.missPenalty);
      updateHUD();
    }
  });

  // movement loop for moving targets
  function movementLoop(){
    const nodes = area.querySelectorAll('.target');
    const parent = area.getBoundingClientRect();
    nodes.forEach(n=>{
      if(n.dataset.move){
        const rect = n.getBoundingClientRect();
        let x = parseFloat(n.style.left || 0) + parseFloat(n.dataset.vx || 0);
        let y = parseFloat(n.style.top || 0) + parseFloat(n.dataset.vy || 0);
        if(x < 0 || x + rect.width > parent.width) n.dataset.vx = -n.dataset.vx;
        if(y < 0 || y + rect.height > parent.height) n.dataset.vy = -n.dataset.vy;
        n.style.left = Math.max(0, Math.min(parent.width - rect.width, x)) + 'px';
        n.style.top = Math.max(0, Math.min(parent.height - rect.height, y)) + 'px';
      }
    });
    requestAnimationFrame(movementLoop);
  }
  movementLoop();

  // session lifecycle
  function startSession(){
    playSound('start');
    sessionStart = Date.now();
    if(mode === 'speed'){ timer = 30; document.getElementById('timeDisplay').style.display='inline'; intervalId = setInterval(()=>{ timer--; updateHUD(); if(timer<=0) endSession(); },1000); }
    else if(mode === 'reaction'){ timer = 0; document.getElementById('timeDisplay').style.display='none'; spawnReactionCycle(); }
    else if(mode === 'free' || mode === 'accuracy'){ document.getElementById('timeDisplay').style.display='none'; spawnTarget(); }
    else if(mode === 'hard'){ timer = 30; document.getElementById('timeDisplay').style.display='inline'; intervalId = setInterval(()=>{ timer--; updateHUD(); if(timer<=0) endSession(); },1000); spawnTarget(); }
    else if(mode === 'ultra'){ timer = 20; document.getElementById('timeDisplay').style.display='inline'; intervalId = setInterval(()=>{ timer--; updateHUD(); if(timer<=0) endSession(); },1000); spawnTarget(); }
    if(mode === 'speed') spawnTarget();
    updateHUD();
  }

  function endSession(){
    running = false;
    if(intervalId) clearInterval(intervalId);
    if(targetEl) try{ targetEl.remove(); }catch(e){}
    // compute final
    const durationSec = Math.round((Date.now() - sessionStart) / 1000);
    const accuracy = totalClicks === 0 ? 100 : Math.max(0, Math.round((hits / totalClicks) * 100));
    // save session
    const sess = { mode, startedAt: sessionStart, endedAt: Date.now(), summary:{score, miss, hits, totalClicks, accuracy, durationSec}};
    pushSession(sess);
    // update best
    const prevBest = +localStorage.getItem(bestKey) || 0;
    if(score > prevBest) localStorage.setItem(bestKey, score);
    // populate modal
    finalScoreEl.textContent = score;
    finalMissEl.textContent = miss;
    finalAccEl.textContent = accuracy + '%';
    finalDurationEl.textContent = durationSec + 's';
    // draw doughnut
    const doughCtx = document.getElementById('accDoughnut').getContext('2d');
    if(doughnutChart) doughnutChart.destroy();
    doughnutChart = new Chart(doughCtx, {
      type:'doughnut',
      data:{ labels:['Hit','Miss/Other'], datasets:[{data:[accuracy, Math.max(0,100-accuracy)], backgroundColor:['#ff6b3d','#2b3440']}]},
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{position:'bottom'}}}
    });
    // refresh side best
    sideBest.textContent = localStorage.getItem(bestKey) || 0;
    // show modal
    bsModal.show();
  }

  // UI buttons
  backBtn.addEventListener('click', ()=>{ if(confirm('Exit to menu? Current run will be lost.')) window.location.href='index.html'; });
  resetBtn.addEventListener('click', ()=>{ if(confirm('Reset current session?')){ score=0; miss=0; hits=0; totalClicks=0; lineChart.data.labels=[]; lineChart.data.datasets[0].data=[]; lineChart.update(); updateHUD(); area.innerHTML=''; if(running) spawnTarget(); }});

  pauseBtn.addEventListener('click', ()=>{ running = !running; pauseBtn.textContent = running ? 'Pause' : 'Resume'; if(running && !targetEl) spawnTarget(); });

  // apply settings visuals
  (function applySettings(){
    document.documentElement.style.setProperty('--accent', settings.targetColor);
  })();

  // start session after small layout settle
  setTimeout(startSession, 150);
}
