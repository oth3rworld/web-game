const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const introScreen = document.getElementById("introScreen");
const gameScreen = document.getElementById("gameScreen");
const playButton = document.getElementById("playButton");
const tableColorInput = document.getElementById("tableColor");
const ballColorInput = document.getElementById("ballColor");
const playerPaddleInput = document.getElementById("playerPaddleColor");
const computerPaddleInput = document.getElementById("computerPaddleColor");

// Track keys for keyboard movement + rotation.
const keys = new Set();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

let audioContext;
let audioUnlocked = false;

// Game state for paddles, ball, and score.
const state = {
  playerScore: 0,
  comScore: 0,
  lastScorer: "player",
  colors: {
    table: "#07090b",
    ball: "#ffffff",
    playerPaddle: "#f1f1f1",
    computerPaddle: "#9de8ff",
  },
  player: {
    width: 18,
    height: 120,
    x: 70,
    y: canvas.height / 2,
    angle: 0,
    angleLimit: Math.PI / 4,
  },
  computer: {
    width: 18,
    height: 120,
    x: canvas.width - 70,
    y: canvas.height / 2,
    angle: 0,
    ai: {
      targetY: canvas.height / 2,
    },
  },
  ball: null,
};

// Mouse state for direct paddle positioning.
const mouse = {
  active: false,
  x: 0,
  y: 0,
};

// Court boundaries (both sides open for misses).
const boundaries = {
  top: 12,
  bottom: canvas.height - 12,
  rightOpen: canvas.width,
  leftOpen: 0,
};

const AI_DIFFICULTY = "medium";
const AI_SETTINGS = {
  easy: {
    reactionSpeed: 0.08,
    maxPaddleSpeed: 2.6,
    lookaheadFrames: 0,
  },
  medium: {
    reactionSpeed: 1,
    maxPaddleSpeed: 3.4,
    lookaheadFrames: 0,
  },
  hard: {
    reactionSpeed: 1,
    maxPaddleSpeed: 4.6,
    lookaheadFrames: 12,
  },
};

const currentAiSettings = AI_SETTINGS[AI_DIFFICULTY];

// Spawn a new ball with a slight angle toward the left.
function resetBall() {
  const serveOwner = state.lastScorer === "computer" ? "computer" : "player";
  const paddle = serveOwner === "computer" ? state.computer : state.player;
  const dir = serveOwner === "player" ? 1 : -1;
  const offset = paddle.width / 2 + 16;
  state.ball = {
    radius: 10,
    x: paddle.x + dir * offset,
    y: clamp(paddle.y, 40, canvas.height - 40),
    vx: 0,
    vy: 0,
    serveOwner,
    serveTimer: serveOwner === "computer" ? 30 : 0,
    delay: 0,
  };
}

// Draw court lines.
function drawCourt() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.fillStyle = state.colors.table;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 10]);
  ctx.beginPath();
  ctx.moveTo(canvas.width / 2, 0);
  ctx.lineTo(canvas.width / 2, canvas.height);
  ctx.stroke();
  ctx.restore();
}

// Draw paddle centered at paddle.x/y with rotation.
function drawPaddle(paddle, color) {
  ctx.save();
  ctx.translate(paddle.x, paddle.y);
  ctx.rotate(paddle.angle);
  ctx.fillStyle = color;
  ctx.fillRect(-paddle.width / 2, -paddle.height / 2, paddle.width, paddle.height);
  ctx.restore();
}

// Draw the ball (ball.x/y is its center).
function drawBall() {
  const ball = state.ball;
  ctx.save();
  ctx.fillStyle = state.colors.ball;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Draw score readout.
function drawHud() {
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = "18px 'Space Grotesk', sans-serif";
  ctx.fillText(`Player: ${state.playerScore}`, 20, 30);
  ctx.fillText(`COM: ${state.comScore}`, 20, 52);
  ctx.restore();
}

// Move paddle from keyboard or mouse, clamp within allowed area.
function updatePlayer() {
  const paddle = state.player;
  const speed = 4;
  const rotationSpeed = 0.03;
  let dx = 0;
  let dy = 0;

  if (keys.has("ArrowUp") || keys.has("KeyW")) dy -= speed;
  if (keys.has("ArrowDown") || keys.has("KeyS")) dy += speed;
  if (keys.has("ArrowLeft") || keys.has("KeyA")) dx -= speed;
  if (keys.has("ArrowRight") || keys.has("KeyD")) dx += speed * 0.5;

  if (keys.has("KeyQ")) paddle.angle -= rotationSpeed;
  if (keys.has("KeyE")) paddle.angle += rotationSpeed;

  paddle.angle = clamp(paddle.angle, -paddle.angleLimit, paddle.angleLimit);
  if (mouse.active) {
    paddle.x = clamp(mouse.x, 40, canvas.width / 2 - 40);
    paddle.y = clamp(mouse.y, 40, canvas.height - 40);
  } else {
    paddle.x = clamp(paddle.x + dx, 40, canvas.width / 2 - 40);
    paddle.y = clamp(paddle.y + dy, 40, canvas.height - 40);
  }
}

// Simple AI to track the ball with smoothing.
function updateComputer() {
  const paddle = state.computer;
  const desiredY =
    state.ball.y + state.ball.vy * currentAiSettings.lookaheadFrames;
  const clampedDesiredY = clamp(desiredY, 40, canvas.height - 40);
  const reactionDelta = clampedDesiredY - paddle.ai.targetY;
  paddle.ai.targetY += reactionDelta * currentAiSettings.reactionSpeed;
  const maxStep = clamp(
    paddle.ai.targetY - paddle.y,
    -currentAiSettings.maxPaddleSpeed,
    currentAiSettings.maxPaddleSpeed
  );
  paddle.y = clamp(paddle.y + maxStep, 40, canvas.height - 40);
  paddle.x = clamp(paddle.x, canvas.width / 2 + 40, canvas.width - 40);
  paddle.angle = 0;
}

// Reflect the ball off the rotated paddle using local space collision.
function reflectBallOnPaddle(paddle, owner) {
  const ball = state.ball;

  const cosA = Math.cos(-paddle.angle);
  const sinA = Math.sin(-paddle.angle);
  const relX = ball.x - paddle.x;
  const relY = ball.y - paddle.y;
  const localX = relX * cosA - relY * sinA;
  const localY = relX * sinA + relY * cosA;

  const halfW = paddle.width / 2;
  const halfH = paddle.height / 2;
  const closestX = clamp(localX, -halfW, halfW);
  const closestY = clamp(localY, -halfH, halfH);
  const dx = localX - closestX;
  const dy = localY - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq > ball.radius * ball.radius) return;

  playSound(240, 0.08);

  const currentSpeed = Math.hypot(ball.vx, ball.vy);
  if (currentSpeed === 0) {
    const serveAngle = Math.random() * 0.5 - 0.25;
    const serveSpeed = 4.5;
    const dir = owner === "player" ? 1 : -1;
    ball.vx = Math.cos(serveAngle) * serveSpeed * dir;
    ball.vy = Math.sin(serveAngle) * serveSpeed;
    ball.x += dir * (ball.radius + 2);
    return;
  }

  const normalX = dx === 0 && dy === 0 ? 1 : dx / Math.sqrt(distSq);
  const normalY = dx === 0 && dy === 0 ? 0 : dy / Math.sqrt(distSq);

  const worldNX = normalX * cosA + normalY * sinA;
  const worldNY = -normalX * sinA + normalY * cosA;

  const dot = ball.vx * worldNX + ball.vy * worldNY;
  ball.vx -= 2 * dot * worldNX;
  ball.vy -= 2 * dot * worldNY;

  const maxSpeed = 7;
  const speed = Math.hypot(ball.vx, ball.vy);
  const target = clamp(speed + 0.4, 3, maxSpeed);
  const scale = target / speed;
  ball.vx *= scale;
  ball.vy *= scale;

  ball.x += worldNX * (ball.radius + 2);
  ball.y += worldNY * (ball.radius + 2);
}

// Create or resume audio context after user interaction.
function ensureAudio() {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioContext.state === "suspended") {
    audioContext.resume();
  }
  audioUnlocked = true;
}

// Play a short tone for collisions/score/miss.
function playSound(freq, duration) {
  if (!audioUnlocked) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.frequency.value = freq;
  oscillator.type = "sine";
  gain.gain.value = 0.08;
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + duration);
}

// Update ball motion, handle walls, goal, miss, and paddle collision.
function updateBall() {
  const ball = state.ball;
  if (ball.delay > 0) {
    ball.delay -= 1;
    return;
  }

  if (ball.vx === 0 && ball.vy === 0 && ball.serveOwner === "computer") {
    ball.serveTimer -= 1;
    if (ball.serveTimer <= 0) {
      const serveAngle = Math.random() * 0.5 - 0.25;
      const serveSpeed = 4.5;
      ball.vx = Math.cos(serveAngle) * serveSpeed * -1;
      ball.vy = Math.sin(serveAngle) * serveSpeed;
      playSound(240, 0.08);
    }
  }

  // Sub-step movement to avoid tunneling through the paddle.
  const speed = Math.hypot(ball.vx, ball.vy);
  const steps = Math.max(1, Math.ceil(speed / 4));

  for (let i = 0; i < steps; i += 1) {
    const stepX = ball.vx / steps;
    const stepY = ball.vy / steps;
    ball.x += stepX;
    ball.y += stepY;

    if (ball.y - ball.radius <= boundaries.top) {
      ball.y = boundaries.top + ball.radius;
      ball.vy *= -1;
    }
    if (ball.y + ball.radius >= boundaries.bottom) {
      ball.y = boundaries.bottom - ball.radius;
      ball.vy *= -1;
    }

    if (ball.x - ball.radius > boundaries.rightOpen) {
      // Ball escaped the right side (player scores).
      state.playerScore += 1;
      state.lastScorer = "player";
      playSound(520, 0.12);
      resetBall();
      return;
    }

    if (ball.x + ball.radius < boundaries.leftOpen) {
      // Ball escaped the left side (computer scores).
      state.comScore += 1;
      state.lastScorer = "computer";
      playSound(140, 0.15);
      resetBall();
      return;
    }

    reflectBallOnPaddle(state.player, "player");
    reflectBallOnPaddle(state.computer, "computer");
  }
}

// Main animation loop.
function loop() {
  updatePlayer();
  updateComputer();
  updateBall();
  drawCourt();
  drawPaddle(state.player, state.colors.playerPaddle);
  drawPaddle(state.computer, state.colors.computerPaddle);
  drawBall();
  drawHud();
  requestAnimationFrame(loop);
}

// Keyboard controls.
document.addEventListener("keydown", (event) => {
  ensureAudio();
  keys.add(event.code);
});
document.addEventListener("mousedown", ensureAudio);
document.addEventListener("keyup", (event) => {
  keys.delete(event.code);
});

// Mouse controls.
canvas.addEventListener("mousemove", (event) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((event.clientX - rect.left) / rect.width) * canvas.width;
  mouse.y = ((event.clientY - rect.top) / rect.height) * canvas.height;
  mouse.active = true;
});

canvas.addEventListener("mouseleave", () => {
  mouse.active = false;
});

function syncDefaultColors() {
  const rootStyles = getComputedStyle(document.documentElement);
  const table = rootStyles.getPropertyValue("--canvas-bg").trim() || state.colors.table;
  const border = rootStyles.getPropertyValue("--canvas-border").trim();
  const text = rootStyles.getPropertyValue("--text").trim();

  state.colors.table = table;
  state.colors.ball = state.colors.ball || "#ffffff";
  state.colors.playerPaddle = state.colors.playerPaddle || "#f1f1f1";
  state.colors.computerPaddle = state.colors.computerPaddle || "#9de8ff";

  tableColorInput.value = state.colors.table;
  ballColorInput.value = state.colors.ball;
  playerPaddleInput.value = state.colors.playerPaddle;
  computerPaddleInput.value = state.colors.computerPaddle;

  if (border) {
    canvas.style.borderColor = border;
  }
  if (text) {
    document.body.style.color = text;
  }
}

function applySettings() {
  state.colors.table = tableColorInput.value;
  state.colors.ball = ballColorInput.value;
  state.colors.playerPaddle = playerPaddleInput.value;
  state.colors.computerPaddle = computerPaddleInput.value;
  canvas.style.background = state.colors.table;
}

tableColorInput.addEventListener("input", applySettings);
ballColorInput.addEventListener("input", applySettings);
playerPaddleInput.addEventListener("input", applySettings);
computerPaddleInput.addEventListener("input", applySettings);

let gameStarted = false;
playButton.addEventListener("click", () => {
  if (gameStarted) return;
  ensureAudio();
  applySettings();
  introScreen.style.display = "none";
  gameScreen.setAttribute("aria-hidden", "false");
  resetBall();
  loop();
  gameStarted = true;
});

syncDefaultColors();
