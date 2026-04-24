import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);

const WORLD = { width: 1200, height: 720 };
const PLAYER_RADIUS = 18;
const PLAYER_SPEED = 230;
const ROUND_RESET_MS = 2200;
const ABILITY_INVISIBLE_MS = 500;
const ABILITY_SPEED_MS = 500;
const ABILITY_COOLDOWN_MS = 2000;
const ABILITY_SPEED_MULTIPLIER = 1.45;
const JUMP_MS = 500;
const PRIMARY_GUNS = ["rifle", "shotgun", "machinegun", "sniper"];

const GUNS = {
  rifle: {
    name: "步枪",
    damage: 16,
    fireMs: 105,
    magSize: 18,
    reloadMs: 1350,
    moveSpread: 0.34,
    stillSpread: 0.035,
    range: 820
  },
  shotgun: {
    name: "散弹枪",
    damage: 12,
    closeDamage: 20,
    closeRange: 150,
    midRange: 300,
    fireMs: 760,
    magSize: 5,
    reloadMs: 1550,
    moveSpread: 0.52,
    stillSpread: 0.18,
    range: 430,
    pellets: 7,
    pelletSpread: 0.28
  },
  machinegun: {
    name: "机枪",
    damage: 9,
    fireMs: 72,
    magSize: 45,
    reloadMs: 1850,
    moveSpread: 0.48,
    stillSpread: 0.12,
    range: 760
  },
  sniper: {
    name: "狙击枪",
    damage: 85,
    fireMs: 920,
    magSize: 3,
    reloadMs: 1750,
    moveSpread: 0.55,
    stillSpread: 0.004,
    range: 1200
  }
};

const MAPS = [
  {
    name: "中心堡垒",
    obstacles: [
      { x: 555, y: 70, w: 90, h: 170 },
      { x: 555, y: 480, w: 90, h: 170 },
      { x: 395, y: 285, w: 120, h: 70 },
      { x: 685, y: 365, w: 120, h: 70 },
      { x: 565, y: 312, w: 70, h: 96 },
      { x: 235, y: 135, w: 105, h: 80 },
      { x: 860, y: 505, w: 105, h: 80 },
      { x: 235, y: 505, w: 105, h: 80 },
      { x: 860, y: 135, w: 105, h: 80 }
    ]
  },
  {
    name: "双巷交火",
    obstacles: [
      { x: 520, y: 52, w: 160, h: 76 },
      { x: 520, y: 592, w: 160, h: 76 },
      { x: 540, y: 252, w: 120, h: 216 },
      { x: 275, y: 150, w: 85, h: 250 },
      { x: 840, y: 320, w: 85, h: 250 },
      { x: 170, y: 495, w: 145, h: 70 },
      { x: 885, y: 155, w: 145, h: 70 }
    ]
  },
  {
    name: "斜线掩体",
    obstacles: [
      { x: 300, y: 94, w: 110, h: 86 },
      { x: 455, y: 205, w: 110, h: 86 },
      { x: 610, y: 316, w: 110, h: 86 },
      { x: 765, y: 427, w: 110, h: 86 },
      { x: 790, y: 94, w: 110, h: 86 },
      { x: 635, y: 205, w: 110, h: 86 },
      { x: 480, y: 427, w: 110, h: 86 },
      { x: 325, y: 538, w: 110, h: 86 }
    ]
  },
  {
    name: "四角压迫",
    obstacles: [
      { x: 210, y: 120, w: 120, h: 130 },
      { x: 870, y: 120, w: 120, h: 130 },
      { x: 210, y: 470, w: 120, h: 130 },
      { x: 870, y: 470, w: 120, h: 130 },
      { x: 510, y: 160, w: 70, h: 150 },
      { x: 620, y: 410, w: 70, h: 150 },
      { x: 430, y: 332, w: 340, h: 56 }
    ]
  }
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const clients = new Map();
const rooms = new Map();
let waitingClient = null;
let nextRoomId = 1;

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(publicDir, requested));

  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    res.writeHead(200, {
      "content-type": MIME[path.extname(filePath)] || "application/octet-stream",
      "cache-control": "no-store"
    });
    res.end(data);
  });
});

server.on("upgrade", (req, socket) => {
  if (req.headers.upgrade?.toLowerCase() !== "websocket") {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");

  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const client = {
    id: crypto.randomUUID(),
    socket,
    buffer: Buffer.alloc(0),
    roomId: null,
    playerIndex: -1,
    primary: null,
    alive: true
  };

  clients.set(client.id, client);
  send(client, { type: "hello", id: client.id, guns: GUNS, world: WORLD, maps: MAPS });

  socket.on("data", (chunk) => {
    client.buffer = Buffer.concat([client.buffer, chunk]);
    readFrames(client);
  });

  socket.on("close", () => disconnect(client));
  socket.on("error", () => disconnect(client));
});

server.listen(PORT, () => {
  console.log(`2D duel server running at http://localhost:${PORT}`);
});

setInterval(tickRooms, 1000 / 60);

function matchClient(client) {
  if (!client.primary) return;

  if (waitingClient && waitingClient.alive && clients.has(waitingClient.id)) {
    const roomId = `room-${nextRoomId++}`;
    const room = createRoom(roomId, waitingClient, client);
    rooms.set(roomId, room);
    waitingClient = null;
    sendRoom(room, { type: "match", roomId, players: room.players.map(publicPlayer) });
    return;
  }

  waitingClient = client;
  send(client, { type: "waiting" });
}

function createRoom(id, first, second) {
  first.roomId = id;
  second.roomId = id;
  first.playerIndex = 0;
  second.playerIndex = 1;

  return {
    id,
    mapIndex: 0,
    players: [
      makePlayer(first.id, 0, 145, WORLD.height / 2, 0, first.primary),
      makePlayer(second.id, 1, WORLD.width - 145, WORLD.height / 2, Math.PI, second.primary)
    ],
    inputs: [freshInput(), freshInput()],
    shots: [],
    shotSeq: 0,
    winner: null,
    resetAt: 0,
    lastTick: performance.now()
  };
}

function makePlayer(clientId, index, x, y, angle, primary = "rifle") {
  const ammo = {};
  for (const [key, gun] of Object.entries(GUNS)) ammo[key] = gun.magSize;

  return {
    id: clientId,
    index,
    primary,
    x,
    y,
    vx: 0,
    vy: 0,
    angle,
    hp: 100,
    gun: primary,
    ammo,
    reloadingSince: 0,
    reloadingUntil: 0,
    nextShotAt: 0,
    abilityReadyAt: 0,
    invisibleUntil: 0,
    speedBoostUntil: 0,
    jumpUntil: 0,
    alive: true,
    score: 0
  };
}

function freshInput() {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    fire: false,
    reload: false,
    gun: null,
    ability: false,
    jump: false,
    aimX: 0,
    aimY: 0
  };
}

function tickRooms() {
  const now = performance.now();
  for (const room of rooms.values()) {
    const dt = Math.min((now - room.lastTick) / 1000, 0.05);
    room.lastTick = now;

    if (room.winner !== null) {
      if (now >= room.resetAt) resetRound(room);
      broadcastState(room, now);
      continue;
    }

    for (let i = 0; i < room.players.length; i++) {
      updatePlayer(room, room.players[i], room.inputs[i], dt, now);
    }

    room.shots = room.shots.filter((shot) => now - shot.at < 140);
    broadcastState(room, now);
  }
}

function updatePlayer(room, player, input, dt, now) {
  if (!player.alive) return;

  if (input.ability && now >= player.abilityReadyAt) {
    player.abilityReadyAt = now + ABILITY_COOLDOWN_MS;
    player.invisibleUntil = now + ABILITY_INVISIBLE_MS;
    player.speedBoostUntil = now + ABILITY_SPEED_MS;
  }

  if (input.jump && now >= player.jumpUntil) {
    player.jumpUntil = now + JUMP_MS;
  }

  const dx = Number(input.right) - Number(input.left);
  const dy = Number(input.down) - Number(input.up);
  const length = Math.hypot(dx, dy) || 1;
  const speedMultiplier = now < player.speedBoostUntil ? ABILITY_SPEED_MULTIPLIER : 1;
  player.vx = (dx / length) * PLAYER_SPEED * speedMultiplier * Number(Boolean(dx || dy));
  player.vy = (dy / length) * PLAYER_SPEED * speedMultiplier * Number(Boolean(dx || dy));
  player.angle = Math.atan2(input.aimY - player.y, input.aimX - player.x);

  movePlayer(room, player, player.vx * dt, 0);
  movePlayer(room, player, 0, player.vy * dt);

  if (input.reload) startReload(player, now);
  finishReloadIfNeeded(player, now);

  if (input.fire) fire(room, player, now);
}

function movePlayer(room, player, dx, dy) {
  if (dx === 0 && dy === 0) return;

  const oldX = player.x;
  const oldY = player.y;
  player.x = clamp(player.x + dx, PLAYER_RADIUS, WORLD.width - PLAYER_RADIUS);
  player.y = clamp(player.y + dy, PLAYER_RADIUS, WORLD.height - PLAYER_RADIUS);

  if (MAPS[room.mapIndex].obstacles.some((rect) => circleRect(player.x, player.y, PLAYER_RADIUS, rect))) {
    player.x = oldX;
    player.y = oldY;
  }
}

function startReload(player, now) {
  const gun = GUNS[player.gun];
  if (player.reloadingUntil || player.ammo[player.gun] === gun.magSize) return;
  player.reloadingSince = now;
  player.reloadingUntil = now + gun.reloadMs;
}

function finishReloadIfNeeded(player, now) {
  if (!player.reloadingUntil || now < player.reloadingUntil) return;
  player.ammo[player.gun] = GUNS[player.gun].magSize;
  player.reloadingSince = 0;
  player.reloadingUntil = 0;
}

function fire(room, player, now) {
  const gun = GUNS[player.gun];
  if (now < player.nextShotAt || player.reloadingUntil) return;
  if (player.ammo[player.gun] <= 0) {
    startReload(player, now);
    return;
  }

  player.nextShotAt = now + gun.fireMs;
  player.ammo[player.gun] -= 1;

  const soundId = `${room.id}-${room.shotSeq++}`;
  const pelletCount = gun.pellets || 1;
  const speed = Math.hypot(player.vx, player.vy);
  const baseSpread = speed > 20 ? gun.moveSpread : gun.stillSpread;

  for (let pellet = 0; pellet < pelletCount; pellet++) {
    const pelletOffset = pelletCount === 1 ? 0 : (Math.random() * 2 - 1) * gun.pelletSpread;
    fireRay(room, player, gun, now, soundId, baseSpread + pelletOffset, pellet);
  }
}

function fireRay(room, player, gun, now, soundId, spread, pellet) {
  const angle = player.angle + (Math.random() * 2 - 1) * spread;
  const origin = {
    x: player.x + Math.cos(angle) * (PLAYER_RADIUS + 7),
    y: player.y + Math.sin(angle) * (PLAYER_RADIUS + 7)
  };
  const maxEnd = {
    x: origin.x + Math.cos(angle) * gun.range,
    y: origin.y + Math.sin(angle) * gun.range
  };

  let best = { t: 1, x: maxEnd.x, y: maxEnd.y, target: null };

  for (const obstacle of MAPS[room.mapIndex].obstacles) {
    const hit = segmentRect(origin, maxEnd, obstacle);
    if (hit && hit.t < best.t) best = { ...hit, target: null };
  }

  for (const target of room.players) {
    if (target.index === player.index || !target.alive) continue;
    if (now < target.jumpUntil) continue;
    const hit = segmentCircle(origin, maxEnd, target.x, target.y, PLAYER_RADIUS);
    if (hit && hit.t < best.t) best = { ...hit, target };
  }

  if (best.target) {
    const damage = calculateDamage(gun, origin, best);
    best.target.hp = Math.max(0, best.target.hp - damage);
    if (best.target.hp <= 0) {
      best.target.alive = false;
      player.score += 1;
      room.winner = player.index;
      room.resetAt = now + ROUND_RESET_MS;
      sendRoom(room, { type: "roundOver", winner: player.index });
    }
  }

  room.shots.push({
    id: `${soundId}-${pellet}`,
    soundId,
    from: player.index,
    x1: origin.x,
    y1: origin.y,
    x2: best.x,
    y2: best.y,
    gun: player.gun,
    hit: Boolean(best.target),
    at: now
  });
}

function calculateDamage(gun, origin, hit) {
  if (!gun.closeDamage || !gun.closeRange || !gun.midRange) return gun.damage;

  const distance = Math.hypot(hit.x - origin.x, hit.y - origin.y);
  if (distance <= gun.closeRange) return gun.closeDamage;
  if (distance >= gun.midRange) return gun.damage;

  const falloff = (distance - gun.closeRange) / (gun.midRange - gun.closeRange);
  return gun.closeDamage + (gun.damage - gun.closeDamage) * falloff;
}

function resetRound(room) {
  const scores = room.players.map((player) => player.score);
  const primaries = room.players.map((player) => player.primary);
  room.mapIndex = (room.mapIndex + 1) % MAPS.length;
  room.players = [
    makePlayer(room.players[0].id, 0, 145, WORLD.height / 2, 0, primaries[0]),
    makePlayer(room.players[1].id, 1, WORLD.width - 145, WORLD.height / 2, Math.PI, primaries[1])
  ];
  room.players[0].score = scores[0];
  room.players[1].score = scores[1];
  room.inputs = [freshInput(), freshInput()];
  room.shots = [];
  room.winner = null;
  room.resetAt = 0;
}

function broadcastState(room, now) {
  sendRoom(room, {
    type: "state",
    now,
    you: null,
    winner: room.winner,
    mapIndex: room.mapIndex,
    mapName: MAPS[room.mapIndex].name,
    obstacles: MAPS[room.mapIndex].obstacles,
    players: room.players.map(publicPlayer),
    shots: room.shots.map((shot) => ({ ...shot, age: now - shot.at }))
  });
}

function publicPlayer(player) {
  const now = performance.now();
  const gun = GUNS[player.gun] || null;
  const reloadProgress =
    gun && player.reloadingUntil && player.reloadingSince
      ? clamp(1 - (player.reloadingUntil - now) / gun.reloadMs, 0, 1)
      : 0;
  const jumpProgress = clamp(1 - (player.jumpUntil - now) / JUMP_MS, 0, 1);

  return {
    index: player.index,
    primary: player.primary,
    x: player.x,
    y: player.y,
    vx: player.vx,
    vy: player.vy,
    angle: player.angle,
    hp: player.hp,
    gun: player.gun,
    ammo: gun ? player.ammo[player.gun] : 0,
    magSize: gun ? gun.magSize : 0,
    reloading: Boolean(player.reloadingUntil),
    reloadProgress,
    abilityCooldown: clamp((player.abilityReadyAt - now) / ABILITY_COOLDOWN_MS, 0, 1),
    invisible: now < player.invisibleUntil,
    speedBoost: now < player.speedBoostUntil,
    jumping: now < player.jumpUntil,
    jumpProgress,
    alive: player.alive,
    score: player.score
  };
}

function sendRoom(room, payload) {
  for (const player of room.players) {
    const client = clients.get(player.id);
    if (!client) continue;
    send(client, { ...payload, you: player.index });
  }
}

function disconnect(client) {
  if (!clients.has(client.id)) return;
  clients.delete(client.id);
  client.alive = false;

  if (waitingClient?.id === client.id) waitingClient = null;

  if (client.roomId && rooms.has(client.roomId)) {
    const room = rooms.get(client.roomId);
    sendRoom(room, { type: "opponentLeft" });
    rooms.delete(client.roomId);
  }
}

function readFrames(client) {
  while (client.buffer.length >= 2) {
    const first = client.buffer[0];
    const second = client.buffer[1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;

    if (length === 126) {
      if (client.buffer.length < offset + 2) return;
      length = client.buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (client.buffer.length < offset + 8) return;
      const bigLength = client.buffer.readBigUInt64BE(offset);
      if (bigLength > 1024n * 1024n) {
        client.socket.destroy();
        return;
      }
      length = Number(bigLength);
      offset += 8;
    }

    const maskLength = masked ? 4 : 0;
    if (client.buffer.length < offset + maskLength + length) return;

    const mask = masked ? client.buffer.subarray(offset, offset + 4) : null;
    offset += maskLength;
    const payload = Buffer.from(client.buffer.subarray(offset, offset + length));
    client.buffer = client.buffer.subarray(offset + length);

    if (opcode === 0x8) {
      client.socket.end();
      return;
    }

    if (opcode !== 0x1) continue;
    if (mask) {
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    }

    try {
      handleMessage(client, JSON.parse(payload.toString("utf8")));
    } catch {
      send(client, { type: "error", message: "Bad message" });
    }
  }
}

function handleMessage(client, message) {
  if (message.type === "loadout") {
    if (client.roomId || client.primary) return;
    client.primary = PRIMARY_GUNS.includes(message.primary) ? message.primary : "rifle";
    matchClient(client);
    return;
  }

  if (message.type !== "input" || !client.roomId || client.playerIndex < 0) return;
  const room = rooms.get(client.roomId);
  if (!room) return;
  const player = room.players[client.playerIndex];

  room.inputs[client.playerIndex] = {
    up: Boolean(message.up),
    down: Boolean(message.down),
    left: Boolean(message.left),
    right: Boolean(message.right),
    fire: Boolean(message.fire),
    reload: Boolean(message.reload),
    gun: player.primary,
    ability: Boolean(message.ability),
    jump: Boolean(message.jump),
    aimX: clamp(Number(message.aimX) || 0, 0, WORLD.width),
    aimY: clamp(Number(message.aimY) || 0, 0, WORLD.height)
  };
}

function send(client, payload) {
  if (client.socket.destroyed) return;
  client.socket.write(encodeFrame(JSON.stringify(payload)));
}

function encodeFrame(message) {
  const payload = Buffer.from(message);
  const header =
    payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : payload.length <= 0xffff
        ? Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff])
        : null;

  if (!header) throw new Error("Frame too large");
  return Buffer.concat([header, payload]);
}

function segmentCircle(a, b, cx, cy, radius) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - cx;
  const fy = a.y - cy;
  const aa = dx * dx + dy * dy;
  const bb = 2 * (fx * dx + fy * dy);
  const cc = fx * fx + fy * fy - radius * radius;
  const discriminant = bb * bb - 4 * aa * cc;
  if (discriminant < 0) return null;

  const root = Math.sqrt(discriminant);
  const t1 = (-bb - root) / (2 * aa);
  const t2 = (-bb + root) / (2 * aa);
  const t = t1 >= 0 && t1 <= 1 ? t1 : t2 >= 0 && t2 <= 1 ? t2 : null;
  if (t === null) return null;
  return { t, x: a.x + dx * t, y: a.y + dy * t };
}

function segmentRect(a, b, rect) {
  const candidates = [
    segmentSegment(a, b, { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y }),
    segmentSegment(a, b, { x: rect.x + rect.w, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }),
    segmentSegment(a, b, { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h }),
    segmentSegment(a, b, { x: rect.x, y: rect.y + rect.h }, { x: rect.x, y: rect.y })
  ].filter(Boolean);

  if (pointInRect(a, rect)) return { t: 0, x: a.x, y: a.y };
  if (!candidates.length) return null;
  return candidates.sort((one, two) => one.t - two.t)[0];
}

function segmentSegment(a, b, c, d) {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const denom = cross(r, s);
  if (Math.abs(denom) < 0.00001) return null;

  const u = cross({ x: c.x - a.x, y: c.y - a.y }, r) / denom;
  const t = cross({ x: c.x - a.x, y: c.y - a.y }, s) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, x: a.x + r.x * t, y: a.y + r.y * t };
}

function circleRect(cx, cy, radius, rect) {
  const nearestX = clamp(cx, rect.x, rect.x + rect.w);
  const nearestY = clamp(cy, rect.y, rect.y + rect.h);
  return Math.hypot(cx - nearestX, cy - nearestY) < radius;
}

function pointInRect(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
