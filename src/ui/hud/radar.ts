import type { HudState } from '../../game/game';
import { coin } from '../ui-shared';
import type { UI } from '../ui';

export function drawRadar(ui: UI, hud: HudState): void {
  const canvas = ui.hudRefs.radar as HTMLCanvasElement | undefined;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = canvas.width;
  const c = size / 2;
  const r = size * 0.43;
  const range = 24;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(c, c);
  // body and rings
  ctx.fillStyle = 'rgba(15, 23, 21, 0.82)';
  ctx.beginPath();
  ctx.arc(0, 0, r + 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(243, 232, 213, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(243, 232, 213, 0.1)';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-r, 0); ctx.lineTo(r, 0);
  ctx.moveTo(0, -r); ctx.lineTo(0, r);
  ctx.stroke();
  // view cone (camera always looks north)
  const cone = ctx.createLinearGradient(0, 0, 0, -r);
  cone.addColorStop(0, 'rgba(243, 232, 213, 0.14)');
  cone.addColorStop(1, 'rgba(243, 232, 213, 0)');
  ctx.fillStyle = cone;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-r * 0.42, -r * 0.98);
  ctx.lineTo(r * 0.42, -r * 0.98);
  ctx.closePath();
  ctx.fill();
  // blips
  for (const b of hud.radar) {
    let dx = (b.x - hud.playerX) / range * r;
    let dz = (b.z - hud.playerZ) / range * r;
    const d = Math.hypot(dx, dz);
    let alpha = 1;
    if (d > r) {
      dx = (dx / d) * r;
      dz = (dz / d) * r;
      alpha = 0.42;
    }
    ctx.globalAlpha = alpha;
    if (b.kind === 'coin') {
      ctx.fillStyle = '#e6b548';
      ctx.beginPath();
      ctx.arc(dx, dz, 2.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.kind === 'boss') {
      ctx.fillStyle = '#ff6a4d';
      ctx.beginPath();
      ctx.arc(dx, dz, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f5e6cd';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(dx, dz, 8.5, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#e0523e';
      ctx.beginPath();
      ctx.arc(dx, dz, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  // player arrow
  ctx.rotate(-hud.playerAngle + Math.PI);
  ctx.fillStyle = '#f3efe4';
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(6.5, 7);
  ctx.lineTo(0, 3.5);
  ctx.lineTo(-6.5, 7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
