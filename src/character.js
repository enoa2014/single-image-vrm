// 角色：VRM + 动作状态机（待机 / 走 / 跑 / 坐下）+ 键盘和点击寻路移动。
import * as THREE from 'three';

// 动作库人体（髋高 0.917 m）上量出来的数据，用时按 ratio 缩放
const SRC = {
  walkSpeed: 1.04,      // Walk_Loop 着地脚的后移速度
  jogSpeed: 2.5,        // Jog_Fwd_Loop：步幅 × 2 ÷ 周期
  sitHipsY: 0.542,      // 坐好后的髋高
  sitHipsBack: 0.331,   // 坐好后髋在脚后面多远
  hipToSeat: 0.1,       // 髋关节到椅面的距离
};
const SIT_RANGE = 1.3;  // 离能坐的边沿多近时可以按 E 坐下

const _v = new THREE.Vector3();

export class Character {
  /**
   * @param {{nav: import('./nav.js').NavGrid, seats: {nearest(x:number, z:number): {x:number,z:number,nx:number,nz:number,dist:number,h:number}|null}}} world
   */
  constructor(vrm, clips, ratio, world) {
    this.vrm = vrm;
    this.nav = world.nav;
    this.seats = world.seats;
    this.ratio = ratio;
    this.root = new THREE.Group();
    this.root.add(vrm.scene);
    this.walkSpeed = SRC.walkSpeed * ratio;
    this.jogSpeed = SRC.jogSpeed * ratio;
    this.speed = 0;
    this.heading = 0;           // 0 = 面朝 +Z（朝向镜头）
    this.path = null;
    this.state = 'move';        // move | approach | turnToSit | sitEnter | sit | sitExit
    this.seat = null;
    this.sitY = 0;
    this.pendingSit = false;

    this.mixer = new THREE.AnimationMixer(vrm.scene);
    const act = (name, once = false) => {
      const a = this.mixer.clipAction(clips[name]);
      if (once) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      return a;
    };
    this.a = {
      idle: act('Idle_Loop'), walk: act('Walk_Loop'), jog: act('Jog_Fwd_Loop'),
      sitEnter: act('Sitting_Enter', true), sitIdle: act('Sitting_Idle_Loop'), sitExit: act('Sitting_Exit', true),
    };
    for (const k of ['idle', 'walk', 'jog']) { this.a[k].play(); this.a[k].setEffectiveWeight(k === 'idle' ? 1 : 0); }
    this.mixer.addEventListener('finished', (e) => this.onFinished(e.action));

    this.blinkTimer = 2;
    this.lookTarget = new THREE.Object3D();
    vrm.lookAt && (vrm.lookAt.target = this.lookTarget);
  }

  setPosition(x, z) { this.root.position.set(x, 0, z); }
  get position() { return this.root.position; }

  /** 点击地面：寻路过去。 */
  goTo(x, z) {
    if (this.isSeated()) { this.standUp(); return; }
    if (this.state !== 'move') return;
    this.pendingSit = false;
    this.path = this.nav.findPath(this.position, { x, z });
  }

  /** 点击能坐的地方（树池）：走过去坐下。 */
  goSit(x, z) {
    if (this.state !== 'move') return;
    this.seat = this.computeSeat(x, z);
    if (!this.seat) return;
    this.path = this.nav.findPath(this.position, this.seat.approach);
    this.pendingSit = !!this.path;
  }

  /** E 键。 */
  interact() {
    if (this.isSeated()) { this.standUp(); return; }
    if (this.canSit()) { this.goSit(this.position.x, this.position.z); }
  }

  canSit() {
    if (this.state !== 'move') return false;
    return (this.seats.nearest(this.position.x, this.position.z)?.dist ?? Infinity) < SIT_RANGE;
  }
  isSeated() { return this.state === 'sit'; }

  computeSeat(x, z) {
    const e = this.seats.nearest(x, z);
    if (!e) return null;
    const back = SRC.sitHipsBack * this.ratio - 0.12;  // 让髋落在边沿往里 12 cm
    const spot = { x: e.x + e.nx * back, z: e.z + e.nz * back };
    return {
      spot,
      approach: { x: spot.x + e.nx * 0.35, z: spot.z + e.nz * 0.35 },
      heading: Math.atan2(e.nx, e.nz),
      h: e.h,
    };
  }

  standUp() {
    this.state = 'sitExit';
    this.a.sitIdle.fadeOut(0.25);
    this.a.sitExit.reset().fadeIn(0.25).play();
  }

  onFinished(action) {
    if (action === this.a.sitEnter) {
      this.state = 'sit';
      this.a.sitIdle.reset().play();
      this.a.sitIdle.crossFadeFrom(this.a.sitEnter, 0.3, false);
    } else if (action === this.a.sitExit) {
      this.state = 'move';
      this.speed = 0;
      for (const k of ['idle', 'walk', 'jog']) { this.a[k].stopFading(); this.a[k].enabled = true; this.a[k].play(); }
      this.updateLocomotionWeights();
      this.a.sitExit.fadeOut(0.35);
    }
  }

  /**
   * @param {number} dt
   * @param {{x:number,z:number,run:boolean}} input  键盘方向（世界坐标，已归一）
   */
  update(dt, input) {
    let dirX = 0, dirZ = 0, targetSpeed = 0;
    const keyboard = Math.hypot(input.x, input.z) > 0.01;

    if (this.state === 'move') {
      if (keyboard) { this.path = null; this.pendingSit = false; }
      if (keyboard) {
        dirX = input.x; dirZ = input.z;
        targetSpeed = input.run ? this.jogSpeed : this.walkSpeed;
      } else if (this.path && this.path.length) {
        const wp = this.path[0];
        const dx = wp.x - this.position.x, dz = wp.z - this.position.z, d = Math.hypot(dx, dz);
        if (d < 0.12) {
          this.path.shift();
          if (!this.path.length) {
            this.path = null;
            if (this.pendingSit) { this.state = 'approach'; }
          }
        } else {
          dirX = dx / d; dirZ = dz / d;
          const remaining = d + this.pathLengthAfterFirst();
          targetSpeed = input.run ? this.jogSpeed : this.walkSpeed;
          targetSpeed = Math.min(targetSpeed, remaining * 2.5 + 0.3);
        }
      }
      this.moveAndTurn(dt, dirX, dirZ, targetSpeed, true);
    } else if ((this.state === 'approach' || this.state === 'turnToSit') && keyboard) {
      this.state = 'move';   // 走过去坐的途中按了方向键：取消
      this.pendingSit = false;
    } else if (this.state === 'approach') {
      // 最后一小段：不管导航网格，直接走到坐的位置
      const s = this.seat.spot, dx = s.x - this.position.x, dz = s.z - this.position.z, d = Math.hypot(dx, dz);
      if (d < 0.04) { this.state = 'turnToSit'; this.speed = 0; }
      else this.moveAndTurn(dt, dx / d, dz / d, Math.min(this.walkSpeed * 0.6, d * 3 + 0.1), false);
    } else if (this.state === 'turnToSit') {
      this.speed = 0;
      this.updateLocomotionWeights();
      if (this.turnTowards(this.seat.heading, dt, 6)) this.beginSit();
    }

    // 坐下 / 起身时，按动作进度把角色抬到椅面的高度
    const animSeatY = (SRC.sitHipsY - SRC.hipToSeat) * this.ratio;
    const seatOffset = (this.seat?.h ?? animSeatY) - animSeatY;
    if (this.state === 'sitEnter') this.sitY = seatOffset * smooth(this.a.sitEnter.time / this.a.sitEnter.getClip().duration);
    else if (this.state === 'sit') this.sitY = seatOffset;
    else if (this.state === 'sitExit') this.sitY = seatOffset * (1 - smooth(this.a.sitExit.time / this.a.sitExit.getClip().duration));
    else this.sitY = 0;
    this.root.position.y = this.sitY;
    this.root.rotation.y = this.heading;

    this.mixer.update(dt);
    this.updateFace(dt);
  }

  pathLengthAfterFirst() {
    let len = 0;
    for (let i = 1; i < (this.path?.length ?? 0); i++) len += Math.hypot(this.path[i].x - this.path[i - 1].x, this.path[i].z - this.path[i - 1].z);
    return len;
  }

  moveAndTurn(dt, dirX, dirZ, targetSpeed, collide) {
    const accel = targetSpeed > this.speed ? 6 : 9;
    this.speed += Math.sign(targetSpeed - this.speed) * Math.min(Math.abs(targetSpeed - this.speed), accel * dt);
    if (dirX || dirZ) {
      this.turnTowards(Math.atan2(dirX, dirZ), dt, 10);
      this.moveDir = { x: dirX, z: dirZ };
    }
    if (this.speed > 0.001 && this.moveDir) {
      const step = this.speed * dt;
      const nx = this.position.x + this.moveDir.x * step, nz = this.position.z + this.moveDir.z * step;
      const nav = this.nav, px = this.position.x, pz = this.position.z;
      const t = collide && !nav.isWalkable(px, pz) && nav.nearestWalkable(px, pz);
      if (t) {
        // 人在可走区域外面（刚从座位上起身）：不管往哪走，先沿最短的方向挪回可走区域
        const k = Math.min(1, step / Math.hypot(t.x - px, t.z - pz));
        this.position.x += (t.x - px) * k;
        this.position.z += (t.z - pz) * k;
      } else if (!collide || nav.isWalkable(nx, nz)) this.position.set(nx, this.position.y, nz);
      else if (nav.isWalkable(nx, this.position.z)) this.position.x = nx;      // 贴着障碍滑过去
      else if (nav.isWalkable(this.position.x, nz)) this.position.z = nz;
      else this.speed = 0;
    }
    this.updateLocomotionWeights();
  }

  /** 转向目标朝向，转到了返回 true。 */
  turnTowards(target, dt, rate) {
    let diff = target - this.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const step = Math.sign(diff) * Math.min(Math.abs(diff), rate * dt);
    this.heading += step;
    return Math.abs(diff) < 0.03;
  }

  updateLocomotionWeights() {
    const s = this.speed;
    let wIdle = 0, wWalk = 0, wJog = 0;
    if (s <= this.walkSpeed) { const t = s / this.walkSpeed; wIdle = 1 - t; wWalk = t; }
    else { const t = Math.min(1, (s - this.walkSpeed) / (this.jogSpeed - this.walkSpeed)); wWalk = 1 - t; wJog = t; }
    this.a.idle.setEffectiveWeight(wIdle);
    this.a.walk.setEffectiveWeight(wWalk);
    this.a.jog.setEffectiveWeight(wJog);
    // 速度没到满速时放慢步频，脚不打滑
    this.a.walk.timeScale = s < this.walkSpeed ? Math.max(0.5, s / this.walkSpeed) : 1;
  }

  beginSit() {
    this.state = 'sitEnter';
    this.speed = 0;
    for (const k of ['idle', 'walk', 'jog']) this.a[k].fadeOut(0.3);
    this.a.sitEnter.reset().fadeIn(0.3).play();
  }

  updateFace(dt) {
    const em = this.vrm.expressionManager;
    if (!em) return;
    this.blinkTimer -= dt;
    let blink = 0;
    if (this.blinkTimer < 0.15) blink = Math.sin((Math.max(0, this.blinkTimer) / 0.15) * Math.PI);
    if (this.blinkTimer < 0) this.blinkTimer = 2 + Math.random() * 3;
    em.setValue('blink', blink);
    const relaxedTarget = this.state === 'sit' ? 0.6 : 0;
    this.relaxed = (this.relaxed ?? 0) + (relaxedTarget - (this.relaxed ?? 0)) * Math.min(1, dt * 3);
    em.setValue('relaxed', this.relaxed);
  }

  /** 视线看向镜头（只在大致朝向镜头时生效，VRM 自己会限制角度）。 */
  setLookAt(cameraPos) {
    this.lookTarget.position.copy(cameraPos);
    this.lookTarget.updateMatrixWorld();
  }

  /** 胸口位置（镜头跟随用）。动作库人体胸高约 1.25 m。 */
  chestWorld(out = _v) {
    return out.set(this.position.x, this.root.position.y + 1.25 * this.ratio, this.position.z);
  }
}

const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
