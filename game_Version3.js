// Molie — 2D canvas game with boss fight and powerups
(() => {
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const W = canvas.width, H = canvas.height;

  // HUD elements
  const scoreEl = document.getElementById('score');
  const livesEl = document.getElementById('lives');
  const bossHealthWrap = document.getElementById('bossHealth');
  const bossBarInner = document.getElementById('boss-bar-inner');
  const powerupWrap = document.getElementById('powerup');
  const powerupNameEl = document.getElementById('powerup-name');
  const overlay = document.getElementById('overlay');
  const startBtn = document.getElementById('start-btn');
  const resumeBtn = document.getElementById('resume-btn');
  const titleEl = document.getElementById('title');
  const messageEl = document.getElementById('message');

  // Game state
  let running = false;
  let paused = false;
  let lastTime = 0;
  let score = 0;
  let lives = 3;
  let difficultyTimer = 0;
  let spawnTimer = 0;
  let obstacles = [];
  let orbs = [];
  let particles = [];
  let powerups = [];

  // Boss state
  let boss = null;
  const BOSS_SPAWN_SCORE = 200; // score threshold to trigger boss fight
  let bossActive = false;

  // Active powerup state
  let activePowerup = null; // { type, expiresAt, extra (optional) }

  // Player (Molie)
  const player = {
    x: W/2,
    y: H/2,
    r: 14,
    baseSpeed: 220,
    speed: 220,
    vx: 0,
    vy: 0,
    color: '#ffd166',
    invulnerableUntil: 0 // timestamp in seconds
  };

  // Input
  const input = {
    left:false, right:false, up:false, down:false,
    targetX:null, targetY:null, touchActive:false
  };

  // Utilities
  function rnd(min, max){ return Math.random()*(max-min)+min; }
  function dist(ax,ay,bx,by){ return Math.hypot(ax-bx,ay-by); }
  function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }
  function now(){ return performance.now() / 1000; }

  // Update HUD
  function updateHUD(){
    scoreEl.textContent = `Score: ${score}`;
    livesEl.textContent = `Lives: ${lives}`;
    // boss bar visible when boss active
    if(bossActive && boss){
      bossHealthWrap.style.display = 'block';
      const pct = clamp(boss.hp / boss.maxHp, 0, 1);
      bossBarInner.style.width = `${Math.round(pct*100)}%`;
    } else {
      bossHealthWrap.style.display = 'none';
    }

    // powerup display
    if(activePowerup && activePowerup.expiresAt > now()){
      powerupWrap.style.display = 'block';
      const remaining = Math.max(0, Math.round((activePowerup.expiresAt - now())*10)/10);
      powerupNameEl.textContent = `${activePowerup.type} (${remaining}s)`;
    } else {
      powerupWrap.style.display = 'none';
      activePowerup = null;
      // ensure player stats reset
      player.speed = player.baseSpeed;
      player.invulnerableUntil = 0;
    }
  }

  // Spawning
  function spawnOrb(){
    orbs.push({
      x: rnd(40, W-40),
      y: rnd(40, H-40),
      r: 8,
      glow: rnd(0.6,1),
      t: Math.random()*Math.PI*2
    });
  }

  function spawnObstacle(){
    const side = Math.random();
    let x, y, vx, vy, size;
    size = rnd(18,36);
    // spawn from edges
    if(side < 0.25){
      x = -size; y = rnd(0,H); vx = rnd(60,150); vy = rnd(-50,50);
    } else if(side < 0.5){
      x = W+size; y = rnd(0,H); vx = -rnd(60,150); vy = rnd(-50,50);
    } else if(side < 0.75){
      x = rnd(0,W); y = -size; vx = rnd(-50,50); vy = rnd(60,150);
    } else {
      x = rnd(0,W); y = H+size; vx = rnd(-50,50); vy = -rnd(60,150);
    }
    obstacles.push({ x,y,vx,vy,size,spin: rnd(-2,2) });
  }

  // Powerup types:
  // - Shield: temporary invulnerability (duration)
  // - Speed: increases movement speed for a duration
  // - Double: double points for a duration
  // - Clear: immediate effect clearing nearby obstacles and homers
  const POWERUP_TYPES = ['Shield','Speed','Double','Clear'];

  function spawnPowerup(x = null, y = null){
    // random spawn somewhere, sometimes near center mid-game
    const px = x !== null ? x : rnd(60, W-60);
    const py = y !== null ? y : rnd(60, H-60);
    const type = POWERUP_TYPES[Math.floor(Math.random()*POWERUP_TYPES.length)];
    powerups.push({
      x: px,
      y: py,
      r: 12,
      type,
      t: Math.random()*Math.PI*2,
      float: rnd(0.6,1.2)
    });
  }

  // Particle effect
  function emit(x,y,color,count=10){
    for(let i=0;i<count;i++){
      const a = rnd(0,Math.PI*2);
      const s = rnd(30,140);
      particles.push({
        x,y,
        vx: Math.cos(a)*s,
        vy: Math.sin(a)*s,
        life: rnd(0.5,1.1),
        t:0,
        c: color,
        r: rnd(1.5,3.2)
      });
    }
  }

  // Boss constructor
  function createBoss(){
    // boss occupies top area and moves horizontally
    const b = {
      x: W/2,
      y: -120,
      targetY: 110,
      r: 86,
      maxHp: 800 + Math.floor(difficultyTimer*4), // scale with time
      hp: 800 + Math.floor(difficultyTimer*4),
      vx: 60,
      phase: 'enter', // enter, phase1, phase2, enraged, defeated
      timer: 0,
      attackTimer: 0,
      projTimer: 0,
      dashTimer: 0,
      homers: [],
      projectiles: [],
      invuln: 0,
      appearedAtScore: score
    };
    return b;
  }

  // Boss attacks
  function bossFireProjectile(b, angle, speed=180){
    const p = {
      x: b.x + Math.cos(angle)*(b.r+6),
      y: b.y + Math.sin(angle)*(b.r+6),
      vx: Math.cos(angle)*speed,
      vy: Math.sin(angle)*speed,
      r: 8,
      color: '#ff6b6b',
      friendly: false
    };
    b.projectiles.push(p);
  }

  function bossSpawnHoming(b){
    // spawn a homing mini that tries to follow player
    const h = {
      x: b.x + rnd(-b.r*0.6,b.r*0.6),
      y: b.y + b.r + 12,
      vx: 0,
      vy: 0,
      speed: 160 + rnd(0,40),
      r: 10,
      life: 6
    };
    b.homers.push(h);
  }

  // Start / reset
  function reset(){
    score = 0;
    lives = 3;
    obstacles = [];
    orbs = [];
    particles = [];
    powerups = [];
    player.x = W/2;
    player.y = H/2;
    player.vx = 0; player.vy = 0;
    player.speed = player.baseSpeed;
    player.invulnerableUntil = 0;
    difficultyTimer = 0;
    spawnTimer = 0;
    boss = null;
    bossActive = false;
    activePowerup = null;
    // prepopulate a few orbs and occasionally a powerup
    for(let i=0;i<3;i++) spawnOrb();
    if(Math.random() < 0.6) spawnPowerup();
    updateHUD();
  }

  // Apply a powerup to player (immediate or timed)
  function applyPowerup(pu){
    const t = now();
    if(pu.type === 'Shield'){
      activePowerup = { type: 'Shield', expiresAt: t + 6 };
      player.invulnerableUntil = t + 6;
      emit(player.x, player.y, '#bde0fe', 18);
    } else if(pu.type === 'Speed'){
      activePowerup = { type: 'Speed', expiresAt: t + 6 };
      player.speed = player.baseSpeed * 1.7;
      emit(player.x, player.y, '#c7f9cc', 14);
    } else if(pu.type === 'Double'){
      activePowerup = { type: 'Double', expiresAt: t + 10 };
      emit(player.x, player.y, '#fff3bf', 14);
    } else if(pu.type === 'Clear'){
      // immediate; clear nearby obstacles and boss homers/projectiles if boss present
      const cleared = [];
      for(let i=obstacles.length-1;i>=0;i--){
        if(dist(player.x,player.y,obstacles[i].x,obstacles[i].y) < 220){
          emit(obstacles[i].x,obstacles[i].y,'#ffdede',8);
          obstacles.splice(i,1);
        }
      }
      // clear boss homers and projectiles nearby
      if(bossActive && boss){
        for(let i=boss.homers.length-1;i>=0;i--){
          if(dist(player.x,player.y,boss.homers[i].x,boss.homers[i].y) < 260){
            boss.homers.splice(i,1);
          }
        }
        for(let i=boss.projectiles.length-1;i>=0;i--){
          if(dist(player.x,player.y,boss.projectiles[i].x,boss.projectiles[i].y) < 260){
            boss.projectiles.splice(i,1);
          }
        }
      }
      emit(player.x, player.y, '#ffd166', 32);
      // small score reward
      score += 20;
      updateHUD();
      // no persistent activePowerup for Clear (instant)
      activePowerup = null;
    }
    updateHUD();
  }

  // Boss update
  function updateBoss(dt){
    if(!boss) return;

    boss.timer += dt;
    boss.attackTimer += dt;
    boss.invuln = Math.max(0, boss.invuln - dt);

    // Entrance animation
    if(boss.phase === 'enter'){
      // glide down to targetY
      boss.y += (boss.targetY - boss.y) * Math.min(1, dt*2.2);
      // slight horizontal float
      boss.x += Math.sin(boss.timer*0.6) * 20 * dt;
      if(Math.abs(boss.y - boss.targetY) < 2){
        boss.phase = 'phase1';
        boss.attackTimer = 0;
      }
      return;
    }

    // movement: horizontal oscillation, attempt to keep in bounds
    boss.x += boss.vx * dt;
    boss.vx += Math.sin(boss.timer*0.3) * 8 * dt;
    if(boss.x < boss.r + 20 && boss.vx < 0) boss.vx = Math.abs(boss.vx);
    if(boss.x > W - boss.r - 20 && boss.vx > 0) boss.vx = -Math.abs(boss.vx);

    // Phase transitions by HP
    const hpPct = boss.hp / boss.maxHp;
    if(hpPct < 0.35 && boss.phase !== 'enraged' && boss.phase !== 'defeated'){
      boss.phase = 'enraged';
      boss.attackTimer = 0;
    } else if(hpPct < 0.65 && boss.phase === 'phase1'){
      boss.phase = 'phase2';
      boss.attackTimer = 0;
    }

    // Attacks based on phase
    if(boss.phase === 'phase1'){
      // radial volleys aimed at player occasionally
      boss.projTimer += dt;
      if(boss.projTimer > 1.2){
        boss.projTimer = 0;
        const bullets = 10;
        const base = Math.atan2(player.y - boss.y, player.x - boss.x);
        for(let i=0;i<bullets;i++){
          const angle = base + (i - bullets/2) * 0.12 + rnd(-0.06,0.06);
          bossFireProjectile(boss, angle, 180 + rnd(-20,20));
        }
      }
      // spawn homers occasionally
      if(boss.attackTimer > 3.0){
        boss.attackTimer = 0;
        bossSpawnHoming(boss);
      }
    } else if(boss.phase === 'phase2'){
      // faster volleys and homers
      boss.projTimer += dt;
      if(boss.projTimer > 0.9){
        boss.projTimer = 0;
        const bullets = 12;
        const base = Math.atan2(player.y - boss.y, player.x - boss.x);
        for(let i=0;i<bullets;i++){
          const angle = base + (i - bullets/2) * 0.1 + rnd(-0.08,0.08);
          bossFireProjectile(boss, angle, 200 + rnd(-30,30));
        }
      }
      // occasional dash
      boss.dashTimer += dt;
      if(boss.dashTimer > 4.0){
        boss.dashTimer = 0;
        const targetX = player.x;
        const dx = targetX - boss.x;
        const d = Math.hypot(dx) || 1;
        boss.vx = (dx/d) * 680;
      }
      // spawn homers more often
      if(boss.attackTimer > 2.2){
        boss.attackTimer = 0;
        bossSpawnHoming(boss);
      }
    } else if(boss.phase === 'enraged'){
      boss.projTimer += dt;
      if(boss.projTimer > 0.45){
        boss.projTimer = 0;
        const bullets = 16;
        const base = Math.atan2(player.y - boss.y, player.x - boss.x);
        for(let i=0;i<bullets;i++){
          const angle = base + (i - bullets/2) * 0.08 + rnd(-0.12,0.12);
          bossFireProjectile(boss, angle, 240 + rnd(-20,20));
        }
      }
      if(boss.attackTimer > 1.0){
        boss.attackTimer = 0;
        bossSpawnHoming(boss);
        bossSpawnHoming(boss); // spawn two
      }
      boss.x += Math.sin(boss.timer*8)*6*dt;
    }

    // Update projectiles
    for(let i=boss.projectiles.length-1;i>=0;i--){
      const p = boss.projectiles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      // fade or remove if off-screen
      if(p.x < -60 || p.x > W+60 || p.y < -60 || p.y > H+60) boss.projectiles.splice(i,1);
    }

    // Update homers (simple steering)
    for(let i=boss.homers.length-1;i>=0;i--){
      const h = boss.homers[i];
      const ax = player.x - h.x;
      const ay = player.y - h.y;
      const d = Math.hypot(ax,ay) || 1;
      const desiredVx = (ax/d) * h.speed;
      const desiredVy = (ay/d) * h.speed;
      // smooth steering
      h.vx += (desiredVx - h.vx) * Math.min(1, dt*2.5);
      h.vy += (desiredVy - h.vy) * Math.min(1, dt*2.5);
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.life -= dt;
      if(h.life <= 0 || h.x < -60 || h.x > W+60 || h.y < -60 || h.y > H+60) boss.homers.splice(i,1);
    }

    // collision: boss projectiles / homers with player
    for(let i=boss.projectiles.length-1;i>=0;i--){
      const p = boss.projectiles[i];
      if(dist(p.x,p.y,player.x,player.y) < p.r + player.r){
        // hit
        emit(player.x, player.y, '#ff9aa2', 10);
        boss.projectiles.splice(i,1);
        if(now() < player.invulnerableUntil) {
          // shielded - ignore damage
        } else {
          lives -= 1;
          updateHUD();
          if(lives <= 0){
            endGame();
            return;
          }
        }
      }
    }

    for(let i=boss.homers.length-1;i>=0;i--){
      const h = boss.homers[i];
      if(dist(h.x,h.y,player.x,player.y) < h.r + player.r){
        emit(player.x, player.y, '#ff9aa2', 12);
        boss.homers.splice(i,1);
        if(now() < player.invulnerableUntil) {
          // shielded - ignore
        } else {
          lives -= 1;
          updateHUD();
          if(lives <= 0){
            endGame();
            return;
          }
        }
      }
    }

    // collision: player attacking boss by touching its weak-spot (close ram) while not invulnerable
    if(boss.invuln <= 0){
      const d = dist(player.x, player.y, boss.x, boss.y);
      if(d < boss.r + player.r - 6){
        // player rams boss: both get feedback
        boss.hp -= 18;
        boss.invuln = 0.25;
        emit(player.x, player.y, '#ffd166', 20);
        // recoil player slightly
        const dx = player.x - boss.x, dy = player.y - boss.y; const dd = Math.hypot(dx,dy) || 1;
        player.vx += (dx/dd) * 160;
        player.vy += (dy/dd) * 160;
        if(boss.hp <= 0){
          boss.phase = 'defeated';
          boss.timer = 0;
          onBossDefeated();
        }
      }
    }

    // Keep boss within X bounds softly
    boss.x = clamp(boss.x, boss.r+12, W - boss.r - 12);
  }

  function onBossDefeated(){
    // reward and explosion
    if(!boss) return;
    const centerX = boss.x, centerY = boss.y;
    // big particle blast
    for(let i=0;i<60;i++) emit(centerX + rnd(-40,40), centerY + rnd(-40,40), '#ffd166', 4);
    score += 500 + Math.floor(difficultyTimer*2);
    bossActive = false;
    // clear boss attacks
    boss.projectiles.length = 0;
    boss.homers.length = 0;
    // drop some orbs and a guaranteed powerup where boss was
    for(let i=0;i<6;i++){
      orbs.push({ x: centerX + rnd(-80,80), y: centerY + rnd(-40,40), r: 10, glow: 1, t: Math.random()*Math.PI*2 });
    }
    spawnPowerup(centerX, centerY + 30);
    // schedule boss to be removed after short time
    setTimeout(()=>{
      boss = null;
      bossActive = false;
      updateHUD();
    }, 800);
    updateHUD();
  }

  // Update loop
  function update(dt){
    if(!running || paused) return;

    difficultyTimer += dt;
    spawnTimer += dt;

    // If boss is active, reduce normal spawn rate and avoid spawning obstacles that would clutter the fight
    const spawnLimit = bossActive ? Math.max(0.9, 1.6 - difficultyTimer*0.01) : Math.max(0.4, 1.3 - difficultyTimer*0.02);

    // Increase spawn frequency over time
    if(spawnTimer > spawnLimit){
      spawnTimer = 0;
      if(!bossActive && Math.random() < Math.min(0.85, 0.25 + difficultyTimer*0.03)) spawnObstacle();
      if(!bossActive && Math.random() < 0.6) spawnOrb();
      // occasionally spawn a powerup (rare)
      if(!bossActive && Math.random() < 0.08) spawnPowerup();
    }

    // Maybe spawn boss when score threshold reached and boss not yet spawned
    if(!bossActive && score >= BOSS_SPAWN_SCORE){
      boss = createBoss();
      bossActive = true;
      // clear some normal obstacles so the arena is cleaner
      obstacles = obstacles.filter(o => Math.random() < 0.25);
      // announce boss and pause briefly
      messageEl.textContent = 'Boss is approaching!';
      overlay.classList.remove('hidden');
      titleEl.textContent = 'Warning!';
      resumeBtn.classList.add('hidden');
      startBtn.classList.add('hidden');
      setTimeout(()=>{ overlay.classList.add('hidden'); }, 1000);
    }

    // Player movement: keyboard or touch target
    let targetVX = 0, targetVY = 0;
    if(input.left) targetVX -= 1;
    if(input.right) targetVX += 1;
    if(input.up) targetVY -= 1;
    if(input.down) targetVY += 1;

    if(input.touchActive && input.targetX !== null){
      const dx = input.targetX - player.x;
      const dy = input.targetY - player.y;
      const d = Math.hypot(dx,dy);
      if(d > 8){
        targetVX = dx / d;
        targetVY = dy / d;
      } else {
        input.touchActive = false;
      }
    }

    // Smooth velocity
    const accel = 12;
    player.vx += (targetVX*player.speed - player.vx) * Math.min(1, accel*dt);
    player.vy += (targetVY*player.speed - player.vy) * Math.min(1, accel*dt);

    player.x += player.vx * dt;
    player.y += player.vy * dt;

    // Keep inside
    player.x = Math.max(player.r, Math.min(W-player.r, player.x));
    player.y = Math.max(player.r, Math.min(H-player.r, player.y));

    // Update orbs (float)
    for(const orb of orbs){
      orb.t += dt*2;
      orb.y += Math.sin(orb.t)*0.2;
    }

    // Update obstacles
    for(const o of obstacles){
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      // slightly accelerate with difficulty
      o.vx *= 1 + dt*0.01;
      o.vy *= 1 + dt*0.01;
    }

    // Update powerups (float)
    for(const pu of powerups){
      pu.t += dt*2;
      pu.y += Math.sin(pu.t)*0.2 * pu.float;
    }

    // Collisions: player <-> orbs
    for(let i = orbs.length-1; i>=0; i--){
      const ob = orbs[i];
      if(dist(player.x,player.y,ob.x,ob.y) < player.r + ob.r){
        // collect
        const points = (activePowerup && activePowerup.type === 'Double' && activePowerup.expiresAt > now()) ? 20 : 10;
        score += points;
        emit(ob.x, ob.y, '#9ef0ff', 12);
        orbs.splice(i,1);
        updateHUD();
      }
    }

    // Collisions: player <-> powerups
    for(let i = powerups.length-1; i>=0; i--){
      const pu = powerups[i];
      if(dist(player.x,player.y,pu.x,pu.y) < player.r + pu.r){
        // pick up
        applyPowerup(pu);
        powerups.splice(i,1);
        updateHUD();
      }
    }

    // Collisions: player <-> obstacles
    for(let i = obstacles.length-1; i>=0; i--){
      const ob = obstacles[i];
      const rr = ob.size/2 + player.r;
      if(dist(player.x,player.y,ob.x,ob.y) < rr){
        // hit
        if(now() < player.invulnerableUntil){
          // shielded - destroy obstacle but no life lost
          emit(ob.x, ob.y, '#bde0fe', 12);
          obstacles.splice(i,1);
          score += 5;
          updateHUD();
        } else {
          emit(player.x, player.y, '#ff9aa2', 18);
          obstacles.splice(i,1);
          lives -= 1;
          updateHUD();
          if(lives <= 0){
            endGame();
            return;
          }
        }
      }
    }

    // Remove off-screen obstacles and award small score for dodging
    for(let i = obstacles.length-1; i>=0; i--){
      const o = obstacles[i];
      if(o.x < -100 || o.x > W+100 || o.y < -100 || o.y > H+100){
        // dodged
        score += 1;
        obstacles.splice(i,1);
        updateHUD();
      }
    }

    // Update particles
    for(let i = particles.length-1; i>=0; i--){
      const p = particles[i];
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.98;
      p.vy *= 0.98;
      if(p.t > p.life) particles.splice(i,1);
    }

    // Update boss if active
    if(bossActive && boss){
      updateBoss(dt);
      if(boss.phase === 'defeated'){
        boss.y += dt * 48; // sink down
      }
    }

    // Update active powerup expiry effects
    if(activePowerup && activePowerup.expiresAt <= now()){
      // expired; reset handled in updateHUD, make sure to clear any lingering values
      activePowerup = null;
      player.speed = player.baseSpeed;
      player.invulnerableUntil = 0;
      updateHUD();
    }

    updateHUD();
  }

  // Render
  function render(){
    // background
    ctx.fillStyle = '#071020';
    ctx.fillRect(0,0,W,H);

    // subtle grid
    ctx.strokeStyle = 'rgba(125,211,252,0.02)';
    ctx.lineWidth = 1;
    for(let x=0;x<W;x+=40){
      ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke();
    }
    for(let y=0;y<H;y+=40){
      ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke();
    }

    // orbs (glow)
    for(const ob of orbs){
      ctx.beginPath();
      const g = ctx.createRadialGradient(ob.x, ob.y, 0, ob.x, ob.y, ob.r*6);
      g.addColorStop(0, 'rgba(158,240,255,' + (0.75*ob.glow) + ')');
      g.addColorStop(0.4, 'rgba(96,165,250,' + (0.25*ob.glow) + ')');
      g.addColorStop(1, 'rgba(96,165,250,0)');
      ctx.fillStyle = g;
      ctx.arc(ob.x, ob.y, ob.r*6, 0, Math.PI*2);
      ctx.fill();

      ctx.beginPath();
      ctx.fillStyle = '#aee7ff';
      ctx.arc(ob.x, ob.y, ob.r, 0, Math.PI*2);
      ctx.fill();
    }

    // powerups
    for(const pu of powerups){
      // glow circle
      ctx.beginPath();
      const pg = ctx.createRadialGradient(pu.x, pu.y, 0, pu.x, pu.y, pu.r*5);
      if(pu.type === 'Shield') {
        pg.addColorStop(0, 'rgba(189,224,254,0.9)');
        pg.addColorStop(1, 'rgba(189,224,254,0)');
      } else if(pu.type === 'Speed'){
        pg.addColorStop(0, 'rgba(199,249,204,0.95)');
        pg.addColorStop(1, 'rgba(199,249,204,0)');
      } else if(pu.type === 'Double'){
        pg.addColorStop(0, 'rgba(255,243,191,0.95)');
        pg.addColorStop(1, 'rgba(255,243,191,0)');
      } else { // Clear
        pg.addColorStop(0, 'rgba(255,209,209,0.95)');
        pg.addColorStop(1, 'rgba(255,209,209,0)');
      }
      ctx.fillStyle = pg;
      ctx.arc(pu.x, pu.y, pu.r*5, 0, Math.PI*2);
      ctx.fill();

      // icon circle
      ctx.beginPath();
      ctx.fillStyle = '#ffffff';
      ctx.arc(pu.x, pu.y, pu.r, 0, Math.PI*2);
      ctx.fill();

      // draw small symbol
      ctx.fillStyle = '#06203a';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let sym = '?';
      if(pu.type === 'Shield') sym = 'S';
      if(pu.type === 'Speed') sym = '>>';
      if(pu.type === 'Double') sym = '2x';
      if(pu.type === 'Clear') sym = 'C';
      ctx.fillText(sym, pu.x, pu.y + 1);
    }

    // obstacles
    for(const o of obstacles){
      ctx.save();
      ctx.translate(o.x,o.y);
      ctx.rotate(o.spin * (Date.now()%10000)/1000);
      ctx.fillStyle = 'rgba(255,110,110,0.9)';
      ctx.beginPath();
      ctx.moveTo(-o.size/2, -o.size/2);
      ctx.lineTo(o.size/2, -o.size/3);
      ctx.lineTo(o.size/3, o.size/2);
      ctx.lineTo(-o.size/3, o.size/2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // boss rendering (behind player)
    if(bossActive && boss){
      // glow
      const grd = ctx.createRadialGradient(boss.x, boss.y - 10, 0, boss.x, boss.y - 10, boss.r*2.6);
      grd.addColorStop(0, 'rgba(255,120,120,0.18)');
      grd.addColorStop(0.6, 'rgba(255,80,80,0.06)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.arc(boss.x, boss.y, boss.r*2.2, 0, Math.PI*2);
      ctx.fill();

      // main body
      ctx.save();
      ctx.translate(boss.x, boss.y);
      // body
      const bodyGrad = ctx.createLinearGradient(-boss.r, -boss.r, boss.r, boss.r);
      bodyGrad.addColorStop(0, '#ffb5b5');
      bodyGrad.addColorStop(1, '#ff6b6b');
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, boss.r, boss.r*0.75, 0, 0, Math.PI*2);
      ctx.fill();

      // eyes (two)
      ctx.fillStyle = '#06203a';
      ctx.beginPath(); ctx.ellipse(-26, -8, 9, 11, -0.2, 0, Math.PI*2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(20, -10, 10, 12, 0.1, 0, Math.PI*2); ctx.fill();

      // pupils
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(-24, -10, 3.2, 0, Math.PI*2); ctx.fill();
      ctx.beginPath(); ctx.arc(22, -11, 2.6, 0, Math.PI*2); ctx.fill();

      // angry mouth when low HP
      if(boss.hp / boss.maxHp < 0.5){
        ctx.strokeStyle = '#06203a';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-28, 10); ctx.quadraticCurveTo(0, 20 + Math.sin(boss.timer*8)*2, 28, 10); ctx.stroke();
      }

      ctx.restore();

      // boss projectiles
      for(const p of boss.projectiles){
        ctx.beginPath();
        const gg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r*3);
        gg.addColorStop(0, 'rgba(255,110,110,0.95)');
        gg.addColorStop(1, 'rgba(255,110,110,0)');
        ctx.fillStyle = gg;
        ctx.arc(p.x, p.y, p.r*2.8, 0, Math.PI*2);
        ctx.fill();

        ctx.beginPath();
        ctx.fillStyle = p.color;
        ctx.arc(p.x, p.y, p.r, 0, Math.PI*2);
        ctx.fill();
      }

      // homers
      for(const h of boss.homers){
        ctx.beginPath();
        ctx.fillStyle = '#ffb3b3';
        ctx.arc(h.x, h.y, h.r, 0, Math.PI*2);
        ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = '#ff4d4d';
        ctx.arc(h.x + (Math.cos(Date.now()*0.005 + h.x) * 2), h.y, h.r*0.5, 0, Math.PI*2);
        ctx.fill();
      }
    }

    // player (Molie) with little face
    // shadow
    ctx.beginPath();
    ctx.fillStyle = 'rgba(2,6,12,0.6)';
    ctx.ellipse(player.x+6, player.y+10, player.r+6, player.r/2+4, 0, 0, Math.PI*2);
    ctx.fill();

    // if player is invulnerable show small shield outline
    if(now() < player.invulnerableUntil){
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(189,224,254,0.9)';
      ctx.lineWidth = 4;
      ctx.arc(player.x, player.y, player.r+8, 0, Math.PI*2);
      ctx.stroke();
    }

    ctx.beginPath();
    const pg = ctx.createRadialGradient(player.x-4, player.y-6, 2, player.x, player.y, player.r+8);
    pg.addColorStop(0, '#fff0c2');
    pg.addColorStop(1, '#ffd166');
    ctx.fillStyle = pg;
    ctx.arc(player.x, player.y, player.r, 0, Math.PI*2);
    ctx.fill();

    // eyes
    ctx.fillStyle = '#06203a';
    ctx.beginPath(); ctx.arc(player.x-4, player.y-2, 2.8, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(player.x+4, player.y-2, 2.2, 0, Math.PI*2); ctx.fill();

    // mouth
    ctx.strokeStyle = '#06203a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(player.x, player.y+3, 5, 0.15*Math.PI, 0.85*Math.PI);
    ctx.stroke();

    // particles
    for(const p of particles){
      const alpha = Math.max(0, 1 - p.t / p.life);
      // p.c might be like '#ffd166' so convert to rgba with alpha if needed
      let color = p.c;
      if(color.startsWith('#')){
        const hex = color.replace('#','');
        const r = parseInt(hex.substring(0,2),16);
        const g = parseInt(hex.substring(2,4),16);
        const b = parseInt(hex.substring(4,6),16);
        color = `rgba(${r},${g},${b},${alpha})`;
      } else {
        color = p.c;
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI*2);
      ctx.fill();
    }

    // subtle vignette
    const vig = ctx.createLinearGradient(0,0,0,H);
    vig.addColorStop(0, 'rgba(0,0,0,0.05)');
    vig.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = vig;
    ctx.fillRect(0,0,W,H);
  }

  function gameLoop(ts){
    if(!lastTime) lastTime = ts;
    const dt = Math.min(0.033, (ts - lastTime)/1000);
    lastTime = ts;

    update(dt);
    render();

    if(running && !paused) requestAnimationFrame(gameLoop);
  }

  // Game flow
  function startGame(){
    reset();
    overlay.classList.add('hidden');
    running = true;
    paused = false;
    lastTime = 0;
    requestAnimationFrame(gameLoop);
  }

  function pauseGame(){
    paused = true;
    resumeBtn.classList.remove('hidden');
    startBtn.classList.add('hidden');
    overlay.classList.remove('hidden');
    titleEl.textContent = 'Paused';
    messageEl.textContent = 'Game is paused.';
  }

  function endGame(){
    paused = true;
    running = false;
    overlay.classList.remove('hidden');
    resumeBtn.classList.add('hidden');
    startBtn.classList.remove('hidden');
    titleEl.textContent = 'Game Over';
    messageEl.textContent = `Final score: ${score}`;
  }

  // Input handlers
  window.addEventListener('keydown', (e)=>{
    if(e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') input.left = true;
    if(e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') input.right = true;
    if(e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') input.up = true;
    if(e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') input.down = true;
    if(e.key === 'p' || e.key === 'P') {
      if(!running) startGame();
      else {
        paused = !paused;
        if(paused) pauseGame();
        else {
          overlay.classList.add('hidden');
          lastTime = 0;
          requestAnimationFrame(gameLoop);
        }
      }
    }
  });
  window.addEventListener('keyup', (e)=>{
    if(e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') input.left = false;
    if(e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') input.right = false;
    if(e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') input.up = false;
    if(e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') input.down = false;
  });

  // Mouse / touch
  canvas.addEventListener('pointerdown', (ev)=>{
    const rect = canvas.getBoundingClientRect();
    input.targetX = (ev.clientX - rect.left) * (canvas.width / rect.width);
    input.targetY = (ev.clientY - rect.top) * (canvas.height / rect.height);
    input.touchActive = true;
  });
  canvas.addEventListener('pointermove', (ev)=>{
    if(ev.pressure && ev.pressure > 0 || ev.buttons){
      const rect = canvas.getBoundingClientRect();
      input.targetX = (ev.clientX - rect.left) * (canvas.width / rect.width);
      input.targetY = (ev.clientY - rect.top) * (canvas.height / rect.height);
      input.touchActive = true;
    }
  });
  canvas.addEventListener('pointerup', ()=>{ input.touchActive = false; });

  // Buttons
  startBtn.addEventListener('click', ()=> startGame());
  resumeBtn.addEventListener('click', ()=>{
    paused = false;
    overlay.classList.add('hidden');
    resumeBtn.classList.add('hidden');
    lastTime = 0;
    requestAnimationFrame(gameLoop);
  });

  // initial overlay
  overlay.classList.remove('hidden');
  resumeBtn.classList.add('hidden');
  messageEl.textContent = 'Collect the glowing orbs. Avoid obstacles. Press Start to play!';
  titleEl.textContent = 'Molie';

  // small accessibility: resize canvas to fit while keeping aspect
  function fitCanvas(){
    const scale = Math.min((window.innerWidth - 40)/W, (window.innerHeight - 40)/H, 1);
    canvas.style.width = Math.round(W*scale) + 'px';
    canvas.style.height = Math.round(H*scale) + 'px';
  }
  window.addEventListener('resize', fitCanvas);
  fitCanvas();
})();