// ============================================
// WARD 13 — Horror Hide & Seek
// 2D Top-down Horror Chase Game
// ============================================

const CONFIG = {
    PLAYER_SPEED: 1.0,
    PLAYER_SPRINT_SPEED: 1.65,
    PLAYER_RADIUS: 7,
    STAMINA_MAX: 100,
    STAMINA_DRAIN: 28,
    STAMINA_RESTORE: 22,
    STAMINA_COOLDOWN: 2.5,
    KILLER_PATROL_SPEED: 0.65,
    KILLER_CHASE_SPEED: 1.25,
    KILLER_RADIUS: 9,
    TAG_RADIUS: 5,
    KILLER_PATH_RECALC: 0.5,
    KILLER_PATROL_WAIT: 1.8,
    VISION_RADIUS: 190,
    SIGHT_RADIUS: 300,
    TORCH_COLOR: { r: 255, g: 160, b: 60 },
    SOUND_RANGE: 420,
    HEARTBEAT_RANGE: 370,
    CELL_SIZE: 12,
    CAMERA_ZOOM: 1.8,
    PLAYER_SPAWN: { x: 0.130, y: 0.080 },
    KILLER_SPAWN: { x: 0.508, y: 0.790 },
    KILLER_SPAWN_2: { x: 0.78, y: 0.32 },
    EXIT_POS: { x: 0.855, y: 0.695 },
    KEY_COUNT: 3,
    KEY_MIN_DIST: 0.33,
    KEY_RADIUS: 5,
    KEY_GLOW_R: 25,
    SURVIVAL_TIME: 180,
    EXIT_RADIUS: 28,
};

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function dist(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
}

const _NT = new Float32Array(256);
for (let i = 0; i < 256; i++) _NT[i] = Math.random();
function smoothNoise(t) {
    const i = Math.floor(t) & 255;
    const f = t - Math.floor(t);
    const u = f * f * (3 - 2 * f);
    return lerp(_NT[i], _NT[(i + 1) & 255], u);
}

function findNearestWalkable(x, y, col, entityRadius, maxR) {
    entityRadius = entityRadius || 10;
    maxR = maxR || 500;
    const rx = Math.round(x), ry = Math.round(y);
    if (col.canMove(rx, ry, entityRadius)) return { x: rx, y: ry };
    for (let r = 1; r <= maxR; r++) {
        for (let dx = -r; dx <= r; dx++) {
            const nx = rx + dx;
            if (col.canMove(nx, ry - r, entityRadius)) return { x: nx, y: ry - r };
            if (col.canMove(nx, ry + r, entityRadius)) return { x: nx, y: ry + r };
        }
        for (let dy = -r + 1; dy < r; dy++) {
            const ny = ry + dy;
            if (col.canMove(rx - r, ny, entityRadius)) return { x: rx - r, y: ny };
            if (col.canMove(rx + r, ny, entityRadius)) return { x: rx + r, y: ny };
        }
    }
    return { x: rx, y: ry };
}

function lineOfSight(x1, y1, x2, y2, col) {
    const dx = x2 - x1, dy = y2 - y1;
    const d = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.ceil(d / 3);
    for (let i = 0; i <= steps; i++) {
        const t = steps === 0 ? 0 : i / steps;
        if (!col.ok(Math.round(x1 + dx * t), Math.round(y1 + dy * t))) return false;
    }
    return true;
}

class Input {
    constructor() {
        this.k = {};
        window.addEventListener('keydown', e => { this.k[e.code] = true; e.preventDefault(); });
        window.addEventListener('keyup', e => { this.k[e.code] = false; });
    }
    dir() {
        let dx = 0, dy = 0;
        if (this.k['KeyW'] || this.k['ArrowUp']) dy -= 1;
        if (this.k['KeyS'] || this.k['ArrowDown']) dy += 1;
        if (this.k['KeyA'] || this.k['ArrowLeft']) dx -= 1;
        if (this.k['KeyD'] || this.k['ArrowRight']) dx += 1;
        if (dx && dy) { dx *= Math.SQRT1_2; dy *= Math.SQRT1_2; }
        return { dx, dy };
    }
    pressed(c) { return !!this.k[c]; }
}

class Sound {
    constructor() {
        this.ac = null;
        this.master = null;
        this.noiseBuf = null;
        this.ok = false;
        this.pFoot = 0; this.kFoot = 0; this.hbTimer = 0; this.hbInterval = 1.2;
        this.chaseGain = null; this.chasing = false;
    }
    init() {
        try {
            this.ac = new (window.AudioContext || window.webkitAudioContext)();
            this.master = this.ac.createGain();
            this.master.gain.value = 0.6;
            this.master.connect(this.ac.destination);
            this.noiseBuf = this._noise(2);
            this._ambient();
            this._initChase();
            this.ok = true;
        } catch (e) { console.warn('Audio unavailable', e); }
    }
    _noise(dur) {
        const sr = this.ac.sampleRate, n = sr * dur | 0;
        const b = this.ac.createBuffer(1, n, sr), d = b.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        return b;
    }
    _ambient() {
        const o = this.ac.createOscillator();
        o.type = 'sine'; o.frequency.value = 38;
        const lfo = this.ac.createOscillator(); lfo.frequency.value = 0.25;
        const lg = this.ac.createGain(); lg.gain.value = 4;
        lfo.connect(lg); lg.connect(o.frequency); lfo.start();
        const g = this.ac.createGain(); g.gain.value = 0.055;
        o.connect(g); g.connect(this.master); o.start();
    }
    _initChase() {
        const o = this.ac.createOscillator();
        o.type = 'sawtooth'; o.frequency.value = 55;
        const f = this.ac.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 100; f.Q.value = 5;
        this.chaseGain = this.ac.createGain(); this.chaseGain.gain.value = 0;
        o.connect(f); f.connect(this.chaseGain);
        this.chaseGain.connect(this.master); o.start();
    }
    _shot(pitch, bw, vol, dur) {
        if (!this.ok) return;
        const t = this.ac.currentTime;
        const s = this.ac.createBufferSource(); s.buffer = this.noiseBuf;
        const f = this.ac.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = pitch; f.Q.value = bw;
        const g = this.ac.createGain();
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        s.connect(f); f.connect(g); g.connect(this.master);
        s.start(t); s.stop(t + dur);
    }
    footstep() { this._shot(700 + Math.random() * 300, 3, 0.07, 0.06); }
    killerStep(v) { this._shot(350, 1.5, v, 0.11); }
    crackle(v) { this._shot(4000, 0.8, v, 0.04); }
    heartbeat(vol) {
        if (!this.ok) return;
        const t = this.ac.currentTime;
        const o1 = this.ac.createOscillator(); o1.type = 'sine'; o1.frequency.value = 60;
        const g1 = this.ac.createGain();
        g1.gain.setValueAtTime(0, t);
        g1.gain.linearRampToValueAtTime(vol, t + 0.02);
        g1.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        o1.connect(g1); g1.connect(this.master); o1.start(t); o1.stop(t + 0.12);
        const o2 = this.ac.createOscillator(); o2.type = 'sine'; o2.frequency.value = 48;
        const g2 = this.ac.createGain();
        g2.gain.setValueAtTime(0, t + 0.14);
        g2.gain.linearRampToValueAtTime(vol * 0.7, t + 0.16);
        g2.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
        o2.connect(g2); g2.connect(this.master); o2.start(t + 0.14); o2.stop(t + 0.26);
    }
    keyPickup() {
        if (!this.ok) return;
        const t = this.ac.currentTime;
        const o = this.ac.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(600, t);
        o.frequency.exponentialRampToValueAtTime(1200, t + 0.15);
        const g = this.ac.createGain();
        g.gain.setValueAtTime(0.25, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.3);
    }
    envBeep() {
        if (!this.ok) return;
        const t = this.ac.currentTime;
        const o = this.ac.createOscillator(); o.type = 'sine';
        o.frequency.value = 800 + Math.random() * 400;
        const g = this.ac.createGain();
        g.gain.setValueAtTime(0.015, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.25);
    }
    setChase(on) {
        if (!this.ok || this.chasing === on) return;
        this.chasing = on;
        this.chaseGain.gain.linearRampToValueAtTime(on ? 0.10 : 0, this.ac.currentTime + 0.5);
    }
    update(dt, kDist, pMoving, pSprinting, kMoving, kVisible) {
        if (!this.ok) return;
        if (pMoving) {
            this.pFoot -= dt;
            const interval = pSprinting ? 0.22 : 0.32;
            if (this.pFoot <= 0) { this.footstep(); this.pFoot = interval; }
        }
        if (kDist < CONFIG.SOUND_RANGE) {
            const vol = 0.22 * (1 - kDist / CONFIG.SOUND_RANGE);
            this.kFoot -= dt;
            if (this.kFoot <= 0) {
                this.killerStep(vol);
                this.kFoot = kMoving ? 0.42 : 0.75;
            }
        }
        if (kDist < CONFIG.HEARTBEAT_RANGE) {
            const prox = 1 - kDist / CONFIG.HEARTBEAT_RANGE;
            this.hbTimer -= dt;
            if (this.hbTimer <= 0) {
                this.heartbeat(0.15 + prox * 0.35);
                this.hbInterval = lerp(1.2, 0.35, prox);
                this.hbTimer = this.hbInterval;
            }
        }
        this.setChase(kVisible);
    }
}

class Collision {
    constructor() { this.d = null; this.w = 0; this.h = 0; }
    init(img) {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        const id = x.getImageData(0, 0, c.width, c.height);
        this.d = id.data; this.w = c.width; this.h = c.height;
    }
    ok(x, y) {
        x = Math.round(x); y = Math.round(y);
        if (x < 0 || x >= this.w || y < 0 || y >= this.h) return false;
        return this.d[(y * this.w + x) * 4] > 128;
    }
    canMove(cx, cy, r) {
        if (!this.ok(cx, cy)) return false;
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            if (!this.ok(cx + Math.cos(a) * r, cy + Math.sin(a) * r)) return false;
        }
        return true;
    }
}

class Pathfinder {
    constructor(col, cs) {
        this.cs = cs; this.col = col;
        this.cols = Math.ceil(col.w / cs);
        this.rows = Math.ceil(col.h / cs);
        this.g = new Uint8Array(this.cols * this.rows);
        const m = CONFIG.KILLER_RADIUS + 2;
        for (let y = 0; y < this.rows; y++) {
            for (let x = 0; x < this.cols; x++) {
                const wx = x * cs + cs / 2, wy = y * cs + cs / 2;
                let clear = col.ok(wx, wy);
                if (clear) {
                    for (let i = 0; i < 8; i++) {
                        const a = i * Math.PI / 4;
                        if (!col.ok(wx + Math.cos(a) * m, wy + Math.sin(a) * m)) {
                            clear = false; break;
                        }
                    }
                }
                this.g[y * this.cols + x] = clear ? 1 : 0;
            }
        }
    }
    w2g(x, y) { return { x: clamp(x / this.cs | 0, 0, this.cols - 1), y: clamp(y / this.cs | 0, 0, this.rows - 1) }; }
    g2w(gx, gy) { return { x: gx * this.cs + this.cs / 2, y: gy * this.cs + this.cs / 2 }; }
    _nearestCell(p) {
        if (this.g[p.y * this.cols + p.x]) return p;
        let best = null, bd = 1e9;
        for (let r = 1; r <= 15; r++) {
            for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
                if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                const nx = p.x + dx, ny = p.y + dy;
                if (nx >= 0 && nx < this.cols && ny >= 0 && ny < this.rows && this.g[ny * this.cols + nx]) {
                    const d2 = dx * dx + dy * dy;
                    if (d2 < bd) { bd = d2; best = { x: nx, y: ny }; }
                }
            }
            if (best) return best;
        }
        return null;
    }
    find(sx, sy, ex, ey) {
        let s = this.w2g(sx, sy), e = this.w2g(ex, ey);
        s = this._nearestCell(s);
        if (!s) return null;
        if (!this.g[e.y * this.cols + e.x]) {
            e = this._nearestCell(e);
            if (!e) return null;
        }
        const C = this.cols, R = this.rows;
        const vis = new Uint8Array(C * R);
        const pX = new Int16Array(C * R).fill(-1);
        const pY = new Int16Array(C * R).fill(-1);
        const q = [s]; let qi = 0;
        vis[s.y * C + s.x] = 1;
        const dirs = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
        let found = false;
        while (qi < q.length) {
            const c = q[qi++];
            if (c.x === e.x && c.y === e.y) { found = true; break; }
            for (const [ddx, ddy] of dirs) {
                const nx = c.x + ddx, ny = c.y + ddy;
                if (nx < 0 || nx >= C || ny < 0 || ny >= R) continue;
                const ni = ny * C + nx;
                if (vis[ni] || !this.g[ni]) continue;
                if (ddx && ddy && (!this.g[c.y * C + nx] || !this.g[ny * C + c.x])) continue;
                vis[ni] = 1; pX[ni] = c.x; pY[ni] = c.y;
                q.push({ x: nx, y: ny });
            }
        }
        if (!found) return null;
        const path = [];
        let cx = e.x, cy = e.y;
        while (cx !== s.x || cy !== s.y) {
            path.unshift(this.g2w(cx, cy));
            const i = cy * C + cx;
            const px = pX[i], py = pY[i];
            if (px < 0) break;
            cx = px; cy = py;
        }
        return path.length ? path : null;
    }
    randomWalkable() {
        for (let i = 0; i < 3000; i++) {
            const gx = Math.random() * this.cols | 0;
            const gy = Math.random() * this.rows | 0;
            if (this.g[gy * this.cols + gx]) return this.g2w(gx, gy);
        }
        return null;
    }
}

class Player {
    constructor(x, y) {
        this.x = x; this.y = y;
        this.r = CONFIG.PLAYER_RADIUS;
        this.keys = 0;
        this.moving = false;
        this.angle = 0;
        this.stamina = CONFIG.STAMINA_MAX;
        this.sprinting = false;
        this.staminaCooldown = 0;
        this.smokePuffs = [];
        this.smokeTimer = 0;
    }
    update(inp, col, dt) {
        const { dx, dy } = inp.dir();
        this.moving = dx !== 0 || dy !== 0;
        // Can only sprint when moving, holding Space, has stamina, and not in cooldown
        this.sprinting = this.moving && inp.pressed('Space') && this.stamina >= 2 && this.staminaCooldown <= 0;
        if (this.sprinting) {
            this.stamina = Math.max(0, this.stamina - CONFIG.STAMINA_DRAIN * dt);
            if (this.stamina <= 0) this.staminaCooldown = CONFIG.STAMINA_COOLDOWN;
        } else {
            if (this.staminaCooldown > 0) {
                this.staminaCooldown = Math.max(0, this.staminaCooldown - dt);
            } else {
                this.stamina = Math.min(CONFIG.STAMINA_MAX, this.stamina + CONFIG.STAMINA_RESTORE * dt);
            }
        }
        const spd = this.sprinting ? CONFIG.PLAYER_SPRINT_SPEED : CONFIG.PLAYER_SPEED;
        if (this.moving) {
            this.angle = Math.atan2(dy, dx);
            if (this.sprinting) {
                this.smokeTimer += dt;
                if (this.smokeTimer > 0.03) {
                    this.smokeTimer = 0;
                    const a = this.angle + Math.PI;
                    this.smokePuffs.push({
                        x: this.x + Math.cos(a) * 6,
                        y: this.y + Math.sin(a) * 6,
                        life: 1,
                        size: 6 + Math.random() * 4
                    });
                }
            }
        } else this.smokeTimer = 0;
        this.smokePuffs = this.smokePuffs.filter(p => (p.life -= dt * 2.2) > 0).slice(-25);
        if (!this.moving) return;
        const nx = this.x + dx * spd;
        const ny = this.y + dy * spd;
        if (col.canMove(nx, ny, this.r)) { this.x = nx; this.y = ny; }
        else if (col.canMove(nx, this.y, this.r)) { this.x = nx; }
        else if (col.canMove(this.x, ny, this.r)) { this.y = ny; }
    }
    draw(ctx, cx, cy) {
        const sx = this.x - cx, sy = this.y - cy;
        // Sprint effect — smoke/dust puffs
        for (const p of this.smokePuffs) {
            const px = p.x - cx, py = p.y - cy;
            const alpha = p.life * 0.5;
            const r = p.size * p.life;
            const g = ctx.createRadialGradient(px, py, 0, px, py, r);
            g.addColorStop(0, `rgba(140,130,120,${alpha * 0.4})`);
            g.addColorStop(0.5, `rgba(100,95,90,${alpha * 0.2})`);
            g.addColorStop(1, 'rgba(80,75,70,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
        }
        if (this.sprinting) {
            ctx.save();
            ctx.globalAlpha = 0.35;
            ctx.strokeStyle = '#a09080';
            ctx.lineWidth = 1;
            const a = this.angle + Math.PI;
            for (let i = 0; i < 5; i++) {
                const o = (i - 2) * 0.12;
                const l = 10 + i * 2;
                ctx.beginPath();
                ctx.moveTo(sx, sy);
                ctx.lineTo(sx + Math.cos(a + o) * l, sy + Math.sin(a + o) * l);
                ctx.stroke();
            }
            ctx.restore();
        }
        ctx.fillStyle = '#c8a882';
        ctx.beginPath(); ctx.arc(sx, sy, this.r, 0, Math.PI * 2); ctx.fill();
        const ta = this.angle - 0.45;
        const td = this.r + 4;
        const tx = sx + Math.cos(ta) * td, ty = sy + Math.sin(ta) * td;
        ctx.fillStyle = '#ff9933';
        ctx.beginPath(); ctx.arc(tx, ty, 3, 0, Math.PI * 2); ctx.fill();
        const tg = ctx.createRadialGradient(tx, ty, 0, tx, ty, 9);
        tg.addColorStop(0, 'rgba(255,180,60,0.55)');
        tg.addColorStop(1, 'rgba(255,120,20,0)');
        ctx.fillStyle = tg;
        ctx.beginPath(); ctx.arc(tx, ty, 9, 0, Math.PI * 2); ctx.fill();
    }
}

const KS = { PATROL: 0, CHASE: 1 };

class Killer {
    constructor(x, y) {
        this.x = x; this.y = y;
        this.r = CONFIG.KILLER_RADIUS;
        this.state = KS.PATROL;
        this.path = null; this.pi = 0;
        this.ptimer = 0; this.waitT = 0;
        this.moving = false; this.vis = false;
    }
    update(dt, player, col, pf) {
        const d = dist(this.x, this.y, player.x, player.y);
        const inRange = d <= CONFIG.SIGHT_RADIUS;
        this.vis = inRange && lineOfSight(player.x, player.y, this.x, this.y, col);
        if (this.vis) this.state = KS.CHASE;
        else if (this.state === KS.CHASE) { this.state = KS.PATROL; this.path = null; }

        this.ptimer -= dt;
        if (this.ptimer <= 0) {
            this.ptimer = CONFIG.KILLER_PATH_RECALC;
            if (this.state === KS.CHASE) {
                this.path = pf.find(this.x, this.y, player.x, player.y);
                this.pi = 0;
            } else if (!this.path || this.pi >= (this.path ? this.path.length : 0)) {
                if (this.waitT <= 0) {
                    const t = pf.randomWalkable();
                    if (t) { this.path = pf.find(this.x, this.y, t.x, t.y); this.pi = 0; }
                }
            }
        }

        if (this.waitT > 0) { this.waitT -= dt; this.moving = false; return; }

        const spd = this.state === KS.CHASE ? CONFIG.KILLER_CHASE_SPEED : CONFIG.KILLER_PATROL_SPEED;
        const toPlayer = dist(this.x, this.y, player.x, player.y);

        // When chasing, move directly toward player (no pathfinding, can stack)
        if (this.state === KS.CHASE && toPlayer > 0.1) {
            const dx = (player.x - this.x) / toPlayer;
            const dy = (player.y - this.y) / toPlayer;
            const nx = this.x + dx * spd;
            const ny = this.y + dy * spd;
            if (col.canMove(nx, ny, this.r)) {
                this.x = nx; this.y = ny; this.moving = true;
            } else if (col.canMove(nx, this.y, this.r)) {
                this.x = nx; this.moving = true;
            } else if (col.canMove(this.x, ny, this.r)) {
                this.y = ny; this.moving = true;
            } else {
                this.moving = false;
            }
        } else if (this.path && this.pi < this.path.length) {
            const wp = this.path[this.pi];
            let dx = wp.x - this.x, dy = wp.y - this.y;
            let wd = Math.sqrt(dx * dx + dy * dy);

            if (wd < spd * 2) {
                this.pi++;
                if (this.pi >= this.path.length && this.state === KS.PATROL) {
                    this.waitT = CONFIG.KILLER_PATROL_WAIT;
                }
            } else {
                let avx = 0, avy = 0;
                const probe = this.r + 4;
                for (let i = 0; i < 8; i++) {
                    const a = i * Math.PI / 4;
                    const px = this.x + Math.cos(a) * probe;
                    const py = this.y + Math.sin(a) * probe;
                    if (!col.ok(px, py)) {
                        avx -= Math.cos(a) * 0.5;
                        avy -= Math.sin(a) * 0.5;
                    }
                }
                let mx = (dx / wd) + avx;
                let my = (dy / wd) + avy;
                const ml = Math.sqrt(mx * mx + my * my);
                if (ml > 0) { mx /= ml; my /= ml; }

                const nx = this.x + mx * spd;
                const ny = this.y + my * spd;

                if (col.canMove(nx, ny, this.r)) {
                    this.x = nx; this.y = ny; this.moving = true; this.stuckCount = 0;
                } else if (col.canMove(nx, this.y, this.r)) {
                    this.x = nx; this.moving = true; this.stuckCount = 0;
                } else if (col.canMove(this.x, ny, this.r)) {
                    this.y = ny; this.moving = true; this.stuckCount = 0;
                } else {
                    this.stuckCount = (this.stuckCount || 0) + 1;
                    if (this.stuckCount > 5) {
                        this.pi++;
                        this.stuckCount = 0;
                        if (this.pi >= this.path.length) { this.ptimer = 0; }
                    }
                    this.moving = false;
                }
            }
        } else { this.moving = false; }
    }
    draw(ctx, cx, cy) {
        if (!this.vis) return;
        const sx = this.x - cx, sy = this.y - cy;
        ctx.fillStyle = '#1a0808';
        ctx.beginPath(); ctx.arc(sx, sy, this.r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#cc0000';
        ctx.beginPath();
        ctx.arc(sx - 3, sy - 2, 1.8, 0, Math.PI * 2);
        ctx.arc(sx + 3, sy - 2, 1.8, 0, Math.PI * 2);
        ctx.fill();
        const au = ctx.createRadialGradient(sx, sy, this.r, sx, sy, this.r + 14);
        au.addColorStop(0, 'rgba(30,0,0,0.4)');
        au.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = au;
        ctx.beginPath(); ctx.arc(sx, sy, this.r + 14, 0, Math.PI * 2); ctx.fill();
    }
}

class Key {
    constructor(x, y) {
        this.x = x; this.y = y;
        this.taken = false;
        this.phase = Math.random() * 6.28;
    }
    draw(ctx, cx, cy) {
        if (this.taken) return;
        const sx = this.x - cx, sy = this.y - cy;
        this.phase += 0.04;
        const gr = CONFIG.KEY_GLOW_R + Math.sin(this.phase) * 6;
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, gr);
        g.addColorStop(0, 'rgba(255,220,80,0.45)');
        g.addColorStop(0.5, 'rgba(255,200,40,0.12)');
        g.addColorStop(1, 'rgba(255,180,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(sx, sy, gr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffd700';
        ctx.beginPath(); ctx.arc(sx, sy - 2, CONFIG.KEY_RADIUS, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 1;
        ctx.stroke();
        ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy + 3); ctx.lineTo(sx, sy + 11);
        ctx.moveTo(sx, sy + 7); ctx.lineTo(sx + 3, sy + 7);
        ctx.moveTo(sx, sy + 9); ctx.lineTo(sx + 2, sy + 9);
        ctx.stroke();
    }
}

const GS = { LOAD: 0, MENU: 1, PLAY: 2, OVER: 3, WIN: 4 };

class Game {
    constructor() {
        this.cvs = document.getElementById('gameCanvas');
        this.ctx = this.cvs.getContext('2d');
        this.loadDiv = document.getElementById('loading');
        this.loadTxt = document.getElementById('loadingText');
        this.state = GS.LOAD;
        this.dMap = null; this.cMap = null;
        this.col = new Collision();
        this.pf = null;
        this.inp = new Input();
        this.snd = new Sound();
        this.player = null; this.killers = [];
        this.keys = []; this.exitPos = { x: 0, y: 0 };
        this.ww = 0; this.wh = 0;
        this.time = 0; this.flick = 0; this.envT = 0;
        this.gameOverReason = 'caught';
        this.fogCvs = document.createElement('canvas');
        this.fogCtx = this.fogCvs.getContext('2d');
        this.lastTs = 0;
        this._resize();
        window.addEventListener('resize', () => this._resize());
    }
    _resize() {
        this.cvs.width = window.innerWidth;
        this.cvs.height = window.innerHeight;
        this.fogCvs.width = this.cvs.width;
        this.fogCvs.height = this.cvs.height;
    }
    async load() {
        const img = s => new Promise((ok, fail) => {
            const i = new Image();
            i.onload = () => ok(i);
            i.onerror = fail;
            i.src = s;
        });
        try {
            [this.dMap, this.cMap] = await Promise.all([
                img('assets/map_display.jpg'),
                img('assets/map_collision.png')
            ]);
            this.ww = this.cMap.width; this.wh = this.cMap.height;
            this.col.init(this.cMap);
            this.pf = new Pathfinder(this.col, CONFIG.CELL_SIZE);
            this.loadTxt.textContent = 'Click to Begin';
            this.state = GS.MENU;

            const go = () => {
                document.removeEventListener('click', go);
                document.removeEventListener('keydown', go);
                this._start();
            };
            document.addEventListener('click', go);
            document.addEventListener('keydown', go);
        } catch (e) {
            console.error(e);
            const isFileProto = window.location.protocol === 'file:';
            this.loadTxt.innerHTML = isFileProto
                ? 'Cannot read map data from file://.<br><br>Double-click <b style="color:#cc0">Start Game.command</b> in the game folder to play.'
                : 'Failed to load assets. Check the console for details.';
        }
    }
    _start() {
        this.loadDiv.style.display = 'none';
        this.snd.init();
        this._initEntities();
        this.state = GS.PLAY;
        this.lastTs = performance.now();
        requestAnimationFrame(t => this._loop(t));
    }
    _initEntities() {
        let ps = findNearestWalkable(
            CONFIG.PLAYER_SPAWN.x * this.ww, CONFIG.PLAYER_SPAWN.y * this.wh,
            this.col, CONFIG.PLAYER_RADIUS);
        if (!this.col.canMove(ps.x, ps.y, CONFIG.PLAYER_RADIUS)) {
            for (let i = 0; i < 200; i++) {
                const rnd = this.pf.randomWalkable();
                if (rnd && this.col.canMove(rnd.x, rnd.y, CONFIG.PLAYER_RADIUS)) {
                    ps = rnd; break;
                }
            }
        }
        this.player = new Player(ps.x, ps.y);

        let ks = findNearestWalkable(
            CONFIG.KILLER_SPAWN.x * this.ww, CONFIG.KILLER_SPAWN.y * this.wh,
            this.col, CONFIG.KILLER_RADIUS);
        if (!this.col.canMove(ks.x, ks.y, CONFIG.KILLER_RADIUS)) {
            for (let i = 0; i < 200; i++) {
                const rnd = this.pf.randomWalkable();
                if (rnd && this.col.canMove(rnd.x, rnd.y, CONFIG.KILLER_RADIUS)) {
                    ks = rnd; break;
                }
            }
        }
        this.killers = [new Killer(ks.x, ks.y)];

        let ks2 = findNearestWalkable(
            CONFIG.KILLER_SPAWN_2.x * this.ww, CONFIG.KILLER_SPAWN_2.y * this.wh,
            this.col, CONFIG.KILLER_RADIUS);
        if (!this.col.canMove(ks2.x, ks2.y, CONFIG.KILLER_RADIUS)) {
            for (let i = 0; i < 200; i++) {
                const rnd = this.pf.randomWalkable();
                if (rnd && this.col.canMove(rnd.x, rnd.y, CONFIG.KILLER_RADIUS)) {
                    ks2 = rnd; break;
                }
            }
        }
        this.killers.push(new Killer(ks2.x, ks2.y));

        let ep = findNearestWalkable(
            CONFIG.EXIT_POS.x * this.ww, CONFIG.EXIT_POS.y * this.wh,
            this.col, 5);
        if (!this.col.ok(ep.x, ep.y)) ep = this.pf.randomWalkable() || ep;
        this.exitPos = ep;

        this._placeKeys();
        this.time = 0; this.flick = 0; this.envT = 5 + Math.random() * 10;
    }
    _placeKeys() {
        this.keys = [];
        const diag = Math.sqrt(this.ww * this.ww + this.wh * this.wh);
        const minD = diag * CONFIG.KEY_MIN_DIST;
        let att = 0;
        while (this.keys.length < CONFIG.KEY_COUNT && att < 8000) {
            att++;
            const p = this.pf.randomWalkable();
            if (!p) continue;
            if (dist(p.x, p.y, this.player.x, this.player.y) < minD * 0.25) continue;
            let ok = true;
            for (const k of this.keys) { if (dist(p.x, p.y, k.x, k.y) < minD) { ok = false; break; } }
            if (!ok) continue;
            this.keys.push(new Key(p.x, p.y));
        }
        while (this.keys.length < CONFIG.KEY_COUNT) {
            const p = this.pf.randomWalkable();
            if (p) this.keys.push(new Key(p.x, p.y));
        }
    }
    _loop(ts) {
        const dt = Math.min((ts - this.lastTs) / 1000, 0.05);
        this.lastTs = ts;
        if (this.state === GS.PLAY) this._update(dt);
        this._render();
        requestAnimationFrame(t => this._loop(t));
    }
    _update(dt) {
        this.time += dt;
        this.flick += dt;

        this.player.update(this.inp, this.col, dt);
        for (const k of this.killers) k.update(dt, this.player, this.col, this.pf);

        for (const k of this.killers) {
            const kd = dist(this.player.x, this.player.y, k.x, k.y);
            if (kd < this.player.r + k.r + CONFIG.TAG_RADIUS) {
                this.gameOverReason = 'caught';
                this.state = GS.OVER; return;
            }
        }

        for (const k of this.keys) {
            if (k.taken) continue;
            if (dist(this.player.x, this.player.y, k.x, k.y) < this.player.r + CONFIG.KEY_RADIUS + 8) {
                k.taken = true; this.player.keys++; this.snd.keyPickup();
            }
        }

        if (this.player.keys >= CONFIG.KEY_COUNT &&
            dist(this.player.x, this.player.y, this.exitPos.x, this.exitPos.y) < CONFIG.EXIT_RADIUS) {
            this.state = GS.WIN; return;
        }

        if (this.time >= CONFIG.SURVIVAL_TIME) {
            this.gameOverReason = 'timeup';
            this.state = GS.OVER; return;
        }

        const nearestK = this.killers.reduce((a, k) => {
            const d = dist(this.player.x, this.player.y, k.x, k.y);
            return !a || d < dist(this.player.x, this.player.y, a.x, a.y) ? k : a;
        }, null);
        const kd = nearestK ? dist(this.player.x, this.player.y, nearestK.x, nearestK.y) : 9999;
        const kMoving = nearestK?.moving ?? false;
        const kVisible = this.killers.some(k => k.vis);
        this.snd.update(dt, kd, this.player.moving, this.player.sprinting, kMoving, kVisible);

        this.envT -= dt;
        if (this.envT <= 0) { this.snd.envBeep(); this.envT = 6 + Math.random() * 14; }
    }
    _render() {
        const ctx = this.ctx, c = this.cvs;
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
        if (this.state === GS.LOAD || this.state === GS.MENU) return;

        const zoom = CONFIG.CAMERA_ZOOM;
        const viewW = c.width / zoom;
        const viewH = c.height / zoom;
        const cx = clamp(this.player.x - viewW / 2, 0, Math.max(0, this.ww - viewW));
        const cy = clamp(this.player.y - viewH / 2, 0, Math.max(0, this.wh - viewH));
        const px = (this.player.x - cx) * zoom;
        const py = (this.player.y - cy) * zoom;

        ctx.save();
        ctx.scale(zoom, zoom);

        ctx.drawImage(this.dMap, -cx, -cy, this.ww, this.wh);
        this._drawExit(ctx, cx, cy);
        for (const k of this.keys) k.draw(ctx, cx, cy);
        for (const k of this.killers) k.draw(ctx, cx, cy);
        this.player.draw(ctx, cx, cy);

        ctx.restore();

        this._drawFog(px, py, zoom);
        this._tint(ctx, px, py, zoom);

        if (this.state === GS.PLAY) this._hud(ctx);
        else if (this.state === GS.OVER) this._overScreen(ctx);
        else if (this.state === GS.WIN) this._winScreen(ctx);
    }
    _drawExit(ctx, cx, cy) {
        const sx = this.exitPos.x - cx, sy = this.exitPos.y - cy;
        const all = this.player.keys >= CONFIG.KEY_COUNT;
        const pulse = Math.sin(this.time * 3) * 0.15 + 0.85;
        const glowA = all ? 0.45 * pulse : 0.10;
        const gr = CONFIG.EXIT_RADIUS + (all ? 18 * pulse : 5);

        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, gr);
        g.addColorStop(0, `rgba(0,255,80,${glowA})`);
        g.addColorStop(1, 'rgba(0,255,80,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(sx, sy, gr, 0, Math.PI * 2); ctx.fill();

        ctx.fillStyle = all ? '#00ff50' : '#004418';
        ctx.font = 'bold 11px monospace'; ctx.textAlign = 'center';
        ctx.fillText('EXIT', sx, sy + 4);
    }
    _drawFog(px, py, zoom) {
        const fc = this.fogCtx, fw = this.fogCvs.width, fh = this.fogCvs.height;
        fc.clearRect(0, 0, fw, fh);
        fc.fillStyle = 'rgba(0,0,0,0.97)';
        fc.fillRect(0, 0, fw, fh);

        const f1 = smoothNoise(this.flick * 3.2) * 2 - 1;
        const f2 = smoothNoise(this.flick * 7.5 + 99) * 2 - 1;
        let vr = (CONFIG.VISION_RADIUS + f1 * 16 + f2 * 9) * zoom;

        if (Math.random() < 0.003) {
            vr *= 0.65;
            this.snd.crackle(0.04);
        }

        fc.globalCompositeOperation = 'destination-out';
        const gr = fc.createRadialGradient(px, py, 0, px, py, vr);
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(0.35, 'rgba(255,255,255,0.92)');
        gr.addColorStop(0.65, 'rgba(255,255,255,0.38)');
        gr.addColorStop(0.85, 'rgba(255,255,255,0.08)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        fc.fillStyle = gr;
        fc.beginPath(); fc.arc(px, py, vr, 0, Math.PI * 2); fc.fill();
        fc.globalCompositeOperation = 'source-over';

        this.ctx.drawImage(this.fogCvs, 0, 0);
    }
    _tint(ctx, px, py, zoom) {
        const f = smoothNoise(this.flick * 4.3 + 50);
        const a = 0.07 + f * 0.04;
        const r = CONFIG.VISION_RADIUS * 0.75 * zoom;
        const { r: tr, g: tg, b: tb } = CONFIG.TORCH_COLOR;
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, `rgba(${tr},${tg},${tb},${a})`);
        g.addColorStop(0.6, `rgba(${tr},${tg - 30},${tb - 20},${a * 0.25})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    }
    _hud(ctx) {
        const w = this.cvs.width;
        ctx.fillStyle = '#777'; ctx.font = '16px "Courier New",monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`Keys: ${this.player.keys} / ${CONFIG.KEY_COUNT}`, 20, 30);

        const rem = Math.max(0, Math.ceil(CONFIG.SURVIVAL_TIME - this.time));
        const m = (rem / 60 | 0), s = rem % 60;
        ctx.textAlign = 'right';
        ctx.fillText(`${m}:${s.toString().padStart(2, '0')}`, w - 20, 30);

        // Stamina bar (top right, below timer)
        const barW = 80, barH = 6, barX = w - barW - 20, barY = 38;
        ctx.fillStyle = '#333';
        ctx.fillRect(barX, barY, barW, barH);
        if (this.player.staminaCooldown > 0) {
            ctx.fillStyle = '#555';
            ctx.fillRect(barX, barY, barW, barH);
            const cdPct = 1 - this.player.staminaCooldown / CONFIG.STAMINA_COOLDOWN;
            ctx.fillStyle = '#f80';
            ctx.fillRect(barX, barY, barW * cdPct, barH);
            ctx.strokeStyle = '#f80';
            ctx.lineWidth = 2;
            ctx.strokeRect(barX, barY, barW, barH);
            ctx.fillStyle = '#f80';
            ctx.font = 'bold 14px "Courier New",monospace';
            ctx.textAlign = 'center';
            ctx.fillText('COOLDOWN', w - 60, barY + barH + 16);
            const secLeft = Math.ceil(this.player.staminaCooldown);
            ctx.fillText(secLeft + 's', w - 60, barY + barH + 32);

            // Big center overlay
            ctx.fillStyle = 'rgba(80,40,0,0.4)';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#ff6600';
            ctx.font = 'bold 48px "Courier New",monospace';
            ctx.fillText('RECOVERING', w / 2, h / 2 - 10);
            ctx.font = 'bold 28px "Courier New",monospace';
            ctx.fillText(secLeft + ' sec', w / 2, h / 2 + 35);
        } else {
            ctx.fillStyle = this.player.stamina > 20 ? '#4a9' : '#c44';
            ctx.fillRect(barX, barY, barW * (this.player.stamina / CONFIG.STAMINA_MAX), barH);
            ctx.strokeStyle = '#555';
            ctx.lineWidth = 1;
            ctx.strokeRect(barX, barY, barW, barH);
        }
        ctx.textAlign = 'left';

        if (this.player.keys >= CONFIG.KEY_COUNT) {
            ctx.textAlign = 'center'; ctx.fillStyle = '#00ff50';
            ctx.font = '14px "Courier New",monospace';
            ctx.fillText('All keys collected — find the EXIT', w / 2, 30);
        }
    }
    _overScreen(ctx) {
        const w = this.cvs.width, h = this.cvs.height;
        ctx.fillStyle = 'rgba(80,0,0,0.55)'; ctx.fillRect(0, 0, w, h);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#cc0000'; ctx.font = 'bold 72px "Courier New",monospace';
        ctx.fillText(this.gameOverReason === 'timeup' ? "TIME'S UP" : 'CAUGHT', w / 2, h / 2 - 20);
        ctx.fillStyle = '#666'; ctx.font = '18px "Courier New",monospace';
        if (this.gameOverReason === 'timeup') ctx.fillText('You failed to escape in 3 minutes', w / 2, h / 2 + 25);
        ctx.fillText('Press R to restart', w / 2, h / 2 + (this.gameOverReason === 'timeup' ? 55 : 40));
        if (this.inp.pressed('KeyR')) this._restart();
    }
    _winScreen(ctx) {
        const w = this.cvs.width, h = this.cvs.height;
        ctx.fillStyle = 'rgba(0,30,0,0.55)'; ctx.fillRect(0, 0, w, h);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#00cc44'; ctx.font = 'bold 72px "Courier New",monospace';
        ctx.fillText('ESCAPED', w / 2, h / 2 - 20);
        ctx.fillStyle = '#666'; ctx.font = '18px "Courier New",monospace';
        const msg = 'You found the exit!';
        ctx.fillText(msg, w / 2, h / 2 + 25);
        ctx.fillText('Press R to play again', w / 2, h / 2 + 55);
        if (this.inp.pressed('KeyR')) this._restart();
    }
    _restart() {
        this._initEntities();
        this.state = GS.PLAY;
    }
}

window.addEventListener('load', () => {
    const game = new Game();
    game.load();
});
