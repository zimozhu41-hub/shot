const canvas = document.querySelector("#game");
const ctx = canvas.getContext("2d");
const overlay = document.querySelector("#overlay");
const loadout = document.querySelector("#loadout");
const loadoutButtons = [...document.querySelectorAll(".loadout-option")];
const startMatchButton = document.querySelector("#startMatch");
const hpEl = document.querySelector("#hp");
const hpBar = document.querySelector("#hpBar");
const ammoEl = document.querySelector("#ammo");
const ammoLabel = document.querySelector("#ammoLabel");
const ammoBar = document.querySelector("#ammoBar");
const abilityEl = document.querySelector("#ability");
const abilityBar = document.querySelector("#abilityBar");
const blueScore = document.querySelector("#blueScore");
const redScore = document.querySelector("#redScore");

const COLORS = ["#50a7ff", "#ff626f"];
const state = {
  socket: null,
  connected: false,
  you: null,
  guns: {},
  world: { width: 1200, height: 720 },
  maps: [],
  mapIndex: 0,
  mapName: "",
  obstacles: [],
  players: [],
  shots: [],
  impacts: [],
  winner: null,
  heardShots: new Set(),
  seenImpacts: new Set(),
  mouse: { x: 600, y: 360 },
  keys: new Set(),
  fire: false,
  reload: false,
  ability: false,
  jump: false,
  primary: "rifle",
  loadoutLocked: false
};

bindInput();
syncLoadoutUi();
requestAnimationFrame(draw);
setInterval(sendInput, 1000 / 30);

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  state.socket = new WebSocket(`${protocol}//${location.host}`);

  state.socket.addEventListener("open", () => {
    state.connected = true;
    state.socket.send(JSON.stringify({ type: "loadout", primary: state.primary }));
  });

  state.socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    handleServerMessage(message);
  });

  state.socket.addEventListener("close", () => {
    state.connected = false;
    overlay.classList.remove("hidden");
    overlay.querySelector("strong").textContent = "服务器连接断开";
    overlay.querySelector("span").textContent = "稍等片刻会自动重连";
    setTimeout(connect, 1000);
  });
}

function handleServerMessage(message) {
  if (message.type === "hello") {
    state.guns = message.guns;
    state.world = message.world;
    state.maps = Array.isArray(message.maps) ? message.maps : [];
    state.obstacles = Array.isArray(state.maps[0]?.obstacles) ? state.maps[0].obstacles : [];
  }

  if (message.type === "waiting") {
    overlay.classList.remove("hidden");
    overlay.querySelector("strong").textContent = "等待第二名玩家加入";
    overlay.querySelector("span").textContent = "打开另一个浏览器窗口进入同一地址即可开始";
  }

  if (message.type === "match") {
    state.you = message.you;
    overlay.classList.add("hidden");
    playUi("match");
  }

  if (message.type === "state") {
    const previousPlayers = state.players;
    const previousWinner = state.winner;
    state.you = message.you;
    state.mapIndex = message.mapIndex ?? state.mapIndex;
    state.mapName = message.mapName || state.mapName;
    state.obstacles = Array.isArray(message.obstacles) ? message.obstacles : state.obstacles;
    state.players = message.players;
    state.winner = message.winner;
    state.shots = message.shots.map((shot) => {
      const soundKey = shot.soundId || shot.id;
      if (!state.heardShots.has(soundKey)) {
        state.heardShots.add(soundKey);
        playShot(shot.gun, shot.hit);
      }
      if (shot.hit && !state.seenImpacts.has(shot.id)) {
        state.seenImpacts.add(shot.id);
        addImpact(shot.x2, shot.y2);
      }
      return {
        ...shot,
        localAt: performance.now() - (shot.age || 0)
      };
    });
    if (state.heardShots.size > 200) state.heardShots.clear();
    if (state.seenImpacts.size > 200) state.seenImpacts.clear();

    for (const player of state.players) {
      const previous = previousPlayers[player.index];
      if (player.reloading && !previous?.reloading) playReload("start");
      if (!player.reloading && previous?.reloading) playReload("done");
      if (player.jumping && !previous?.jumping) playJump();
    }

    if (state.winner !== null && state.winner !== previousWinner) playUi("round");
    updateHud();
  }

  if (message.type === "roundOver") {
    playUi("round");
  }

  if (message.type === "opponentLeft") {
    overlay.classList.remove("hidden");
    overlay.querySelector("strong").textContent = "对手离开了房间";
    overlay.querySelector("span").textContent = "刷新页面可以重新匹配";
  }
}

function bindInput() {
  for (const button of loadoutButtons) {
    button.addEventListener("click", () => {
      initAudio();
      if (state.loadoutLocked) return;
      state.primary = button.dataset.primary;
      syncLoadoutUi();
      playUi("select");
    });
  }

  startMatchButton.addEventListener("click", () => {
    initAudio();
    if (state.loadoutLocked) return;
    state.loadoutLocked = true;
    loadout.classList.add("hidden");
    overlay.classList.remove("hidden");
    overlay.querySelector("strong").textContent = "正在匹配";
    overlay.querySelector("span").textContent = "等待另一名玩家";
    connect();
  });

  window.addEventListener("keydown", (event) => {
    initAudio();
    const key = event.key.toLowerCase();
    if (["w", "a", "s", "d", "r", "q", " "].includes(key)) event.preventDefault();
    state.keys.add(key);

    if (key === "q") state.ability = true;
    if (key === " ") state.jump = true;
    if (key === "r") state.reload = true;
  });

  window.addEventListener("keyup", (event) => {
    state.keys.delete(event.key.toLowerCase());
  });

  canvas.addEventListener("mousemove", (event) => {
    const point = eventToWorld(event);
    state.mouse.x = point.x;
    state.mouse.y = point.y;
  });

  canvas.addEventListener("mousedown", (event) => {
    initAudio();
    if (event.button === 0) state.fire = true;
  });

  window.addEventListener("mouseup", () => {
    state.fire = false;
  });

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

}

function syncLoadoutUi() {
  for (const button of loadoutButtons) {
    button.classList.toggle("active", button.dataset.primary === state.primary);
  }
}

function sendInput() {
  if (!state.connected || state.socket.readyState !== WebSocket.OPEN) return;
  state.socket.send(
    JSON.stringify({
      type: "input",
      up: state.keys.has("w"),
      down: state.keys.has("s"),
      left: state.keys.has("a"),
      right: state.keys.has("d"),
      fire: state.fire,
      reload: state.reload,
      ability: state.ability,
      jump: state.jump,
      gun: state.primary,
      aimX: state.mouse.x,
      aimY: state.mouse.y
    })
  );
  state.reload = false;
  state.ability = false;
  state.jump = false;
}

function updateHud() {
  const you = state.players[state.you];
  if (!you) return;

  const gun = state.guns[you.gun];
  const hp = Math.max(0, Math.round(you.hp));
  hpEl.textContent = hp;
  hpBar.style.width = `${hp}%`;
  ammoLabel.textContent = you.reloading ? "RELOAD" : "AMMO";
  ammoEl.textContent = you.reloading ? "换弹中" : `${you.ammo} / ${you.magSize}`;
  ammoBar.style.width = you.reloading
    ? `${Math.max(4, you.reloadProgress * 100)}%`
    : `${Math.max(0, (you.ammo / you.magSize) * 100)}%`;
  abilityEl.textContent = you.speedBoost ? "加速" : you.invisible ? "隐身" : you.abilityCooldown > 0 ? `${Math.ceil(you.abilityCooldown * 2)}s` : "READY";
  abilityBar.style.width = you.invisible || you.speedBoost ? "100%" : you.abilityCooldown > 0 ? `${Math.max(8, you.abilityCooldown * 100)}%` : "0%";
  blueScore.textContent = state.players[0]?.score ?? 0;
  redScore.textContent = state.players[1]?.score ?? 0;
}

function draw() {
  requestAnimationFrame(draw);
  const { width, height } = state.world;
  ctx.clearRect(0, 0, width, height);
  drawFloor(width, height);
  drawObstacles();
  drawShots();
  drawPlayers();
  drawImpacts();
  drawCrosshair();
  drawRoundBanner();
}

function drawFloor(width, height) {
  ctx.fillStyle = "#111719";
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(255,255,255,0.035)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(113,219,145,0.18)";
  ctx.setLineDash([16, 16]);
  ctx.beginPath();
  ctx.moveTo(width / 2, 0);
  ctx.lineTo(width / 2, height);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawObstacles() {
  const obstacles = Array.isArray(state.obstacles) ? state.obstacles : [];
  for (const rect of obstacles) {
    ctx.fillStyle = "#334047";
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = "#20282d";
    ctx.fillRect(rect.x + 8, rect.y + 8, rect.w - 16, rect.h - 16);
    ctx.strokeStyle = "#60717b";
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);
  }
}

function drawPlayers() {
  for (const player of state.players) {
    const color = COLORS[player.index];
    const hiddenOpponent = player.invisible && player.index !== state.you;
    const alpha = hiddenOpponent ? 0.14 : player.invisible ? 0.48 : 1;
    const jumpHeight = player.jumping ? Math.sin((player.jumpProgress || 0) * Math.PI) : 0;
    const bodyScale = 1 + jumpHeight * 0.22;

    if (player.jumping) {
      ctx.save();
      ctx.globalAlpha = 0.28 + jumpHeight * 0.22;
      ctx.strokeStyle = "rgba(159, 200, 255, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 23, 18 + jumpHeight * 15, 7 + jumpHeight * 3, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(238, 246, 243, 0.34)";
      for (let i = 0; i < 4; i++) {
        const offset = (i - 1.5) * 8;
        ctx.beginPath();
        ctx.moveTo(player.x + offset, player.y + 28);
        ctx.lineTo(player.x + offset * 0.7, player.y + 42 + jumpHeight * 10);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(player.x, player.y);
    ctx.rotate(player.angle);
    ctx.scale(bodyScale, bodyScale);

    ctx.fillStyle = player.alive ? color : "#647075";
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#101316";
    ctx.fillRect(5, -5, 30, 10);
    ctx.fillStyle =
      player.gun === "sniper"
        ? "#f2c45b"
        : player.gun === "shotgun"
          ? "#ffb36b"
          : player.gun === "machinegun"
            ? "#9fc8ff"
            : "#edf4f2";
    ctx.fillRect(16, -2, player.gun === "rifle" ? 30 : player.gun === "shotgun" ? 24 : player.gun === "machinegun" ? 34 : 40, 4);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#11171a";
    ctx.fillRect(player.x - 24, player.y - 34, 48, 6);
    ctx.fillStyle = player.hp > 35 ? "#71db91" : "#ff626f";
    ctx.fillRect(player.x - 24, player.y - 34, 48 * (player.hp / 100), 6);
    ctx.strokeStyle = player.index === state.you ? "#ffffff" : "rgba(255,255,255,0.35)";
    ctx.lineWidth = player.index === state.you ? 3 : 1;
    ctx.beginPath();
    ctx.arc(player.x, player.y, 22 + jumpHeight * 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    if (player.reloading) {
      const progress = Math.max(0, Math.min(1, player.reloadProgress || 0));
      ctx.strokeStyle = "#f2c45b";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(player.x, player.y, 31, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.stroke();

      ctx.fillStyle = "rgba(242,196,91,0.18)";
      ctx.beginPath();
      ctx.arc(player.x, player.y, 27 + Math.sin(performance.now() / 70) * 2, 0, Math.PI * 2);
      ctx.fill();
    }

    if (player.speedBoost) {
      ctx.strokeStyle = "rgba(114,227,155,0.7)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(player.x, player.y, 34 + Math.sin(performance.now() / 55) * 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

function drawShots() {
  const now = performance.now();
  for (const shot of state.shots) {
    const alpha = Math.max(0, 1 - (now - shot.localAt) / 160);
    ctx.strokeStyle = shot.hit ? `rgba(255, 98, 111, ${alpha})` : `rgba(242, 196, 91, ${alpha})`;
    ctx.lineWidth = shot.gun === "sniper" ? 4 : shot.gun === "shotgun" ? 1.5 : 2;
    ctx.beginPath();
    ctx.moveTo(shot.x1, shot.y1);
    ctx.lineTo(shot.x2, shot.y2);
    ctx.stroke();

    if (shot.hit) {
      ctx.fillStyle = `rgba(255, 98, 111, ${alpha})`;
      ctx.beginPath();
      ctx.arc(shot.x2, shot.y2, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function addImpact(x, y) {
  const now = performance.now();
  const particles = [];
  for (let i = 0; i < 12; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 55 + Math.random() * 140;
    particles.push({
      angle,
      speed,
      size: 2 + Math.random() * 4
    });
  }
  state.impacts.push({ x, y, at: now, particles });
  state.impacts = state.impacts.filter((impact) => now - impact.at < 520).slice(-24);
}

function drawImpacts() {
  const now = performance.now();
  state.impacts = state.impacts.filter((impact) => now - impact.at < 520);
  for (const impact of state.impacts) {
    const age = now - impact.at;
    const t = age / 520;
    const alpha = Math.max(0, 1 - t);

    ctx.strokeStyle = `rgba(255, 98, 111, ${alpha * 0.8})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(impact.x, impact.y, 8 + t * 34, 0, Math.PI * 2);
    ctx.stroke();

    for (const particle of impact.particles) {
      const distance = particle.speed * t;
      const x = impact.x + Math.cos(particle.angle) * distance;
      const y = impact.y + Math.sin(particle.angle) * distance;
      ctx.fillStyle = `rgba(255, ${80 + Math.floor(90 * alpha)}, ${95 + Math.floor(60 * alpha)}, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, particle.size * alpha, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawCrosshair() {
  const you = state.players[state.you];
  if (!you) return;

  const moving = Math.hypot(you.vx, you.vy) > 20;
  const gun = state.guns[you.gun];
  const spread = moving ? 11 + (gun?.moveSpread || 0.3) * 48 : 6;
  const gap = moving ? 5 : 4;
  const arm = moving ? 10 : 7;
  const x = state.mouse.x;
  const y = state.mouse.y;

  ctx.save();
  ctx.strokeStyle = moving ? "rgba(255, 98, 111, 0.92)" : "rgba(114, 227, 155, 0.95)";
  ctx.lineWidth = 1.5;
  ctx.lineCap = "round";
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 3;
  ctx.beginPath();
  ctx.moveTo(x - spread - arm, y);
  ctx.lineTo(x - spread - gap, y);
  ctx.moveTo(x + spread + gap, y);
  ctx.lineTo(x + spread + arm, y);
  ctx.moveTo(x, y - spread - arm);
  ctx.lineTo(x, y - spread - gap);
  ctx.moveTo(x, y + spread + gap);
  ctx.lineTo(x, y + spread + arm);
  ctx.stroke();

  ctx.fillStyle = moving ? "rgba(255, 98, 111, 0.9)" : "rgba(238, 246, 243, 0.95)";
  ctx.beginPath();
  ctx.arc(x, y, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

let audioCtx = null;

function initAudio() {
  if (audioCtx) {
    if (audioCtx.state === "suspended") audioCtx.resume();
    return;
  }
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  audioCtx = new AudioContext();
}

function playShot(gun, hit) {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  const settings = {
    rifle: { freq: 620, dur: 0.035, gain: 0.06 },
    shotgun: { freq: 260, dur: 0.12, gain: 0.11 },
    machinegun: { freq: 700, dur: 0.026, gain: 0.045 },
    sniper: { freq: 190, dur: 0.16, gain: 0.12 }
  }[gun] || { freq: 420, dur: 0.06, gain: 0.07 };

  tone(settings.freq, settings.dur, "square", settings.gain, now);
  noise(settings.dur * 0.8, settings.gain * 0.7, now);
  if (hit) tone(920, 0.045, "triangle", 0.05, now + 0.025);
}

function playReload(kind) {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  if (kind === "start") {
    tone(220, 0.045, "triangle", 0.045, now);
    tone(155, 0.055, "triangle", 0.04, now + 0.07);
  } else {
    tone(360, 0.04, "triangle", 0.045, now);
    tone(520, 0.055, "triangle", 0.04, now + 0.055);
  }
}

function playJump() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  tone(240, 0.055, "sine", 0.04, now);
  tone(520, 0.08, "triangle", 0.045, now + 0.035);
  noise(0.06, 0.025, now + 0.015);
}

function playUi(kind) {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  if (kind === "round") {
    tone(180, 0.09, "sine", 0.06, now);
    tone(260, 0.12, "sine", 0.055, now + 0.08);
    return;
  }
  tone(kind === "match" ? 520 : 420, 0.035, "sine", 0.035, now);
}

function tone(freq, duration, type, gainValue, start) {
  const oscillator = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(audioCtx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

function noise(duration, gainValue, start) {
  const length = Math.max(1, Math.floor(audioCtx.sampleRate * duration));
  const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

  const source = audioCtx.createBufferSource();
  const gain = audioCtx.createGain();
  source.buffer = buffer;
  gain.gain.setValueAtTime(gainValue, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(gain);
  gain.connect(audioCtx.destination);
  source.start(start);
  source.stop(start + duration);
}

function drawRoundBanner() {
  if (state.winner === null || state.winner === undefined) return;
  ctx.fillStyle = "rgba(8, 11, 12, 0.55)";
  ctx.fillRect(0, 300, state.world.width, 120);
  ctx.fillStyle = COLORS[state.winner];
  ctx.font = "700 36px Inter, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`${state.winner === 0 ? "蓝方" : "红方"}获胜`, state.world.width / 2, 372);
  ctx.font = "16px Inter, sans-serif";
  ctx.fillStyle = "#edf4f2";
  ctx.fillText("准备下一回合", state.world.width / 2, 398);
}

function eventToWorld(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * state.world.width,
    y: ((event.clientY - rect.top) / rect.height) * state.world.height
  };
}
