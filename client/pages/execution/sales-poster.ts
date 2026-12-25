import type { SalesInvitation } from '../../../shared/sales-publication.js';

type Translate = (key: string) => string;

export function invitationCopy(data: SalesInvitation, tr: Translate) {
  return [
    tr('invitationTitle') +
      ' · ' +
      data.product +
      ' ' +
      data.quantity +
      ' ' +
      data.unit,
    tr('listing') +
      ' #' +
      data.goodsId +
      '  |  ' +
      tr('m' + data.method) +
      ' · ' +
      tr('q' + data.scope),
    data.region && tr('invitationRegion') + '  ' + data.region,
    tr('end') + '  ' + data.close.slice(0, 16),
    tr(data.code ? 'invitationAction' : 'openListingCard'),
  ]
    .filter(Boolean)
    .join('\n');
}

function decode(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image unavailable'));
    img.src = src;
  });
}

// Render from the live order projection. Keep the entire WeChat image on a white background.
export async function salesPoster(data: SalesInvitation, tr: Translate) {
  if (!data.code) return null;
  const [code, photo] = await Promise.all([
    decode(data.code),
    data.photo ? decode(data.photo).catch(() => null) : null,
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 1320;
  const c = canvas.getContext('2d');
  if (!c) return null;
  const ink = '#0b2737',
    white = '#ffffff',
    mint = '#80f4c2';
  function box(
    color: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    c!.fillStyle = color;
    c!.fillRect(x, y, width, height);
  }
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    width: number,
    color = ink,
    weight = 600,
  ) {
    const ctx = c!;
    ctx.fillStyle = color;
    for (let px = size; px >= 25; px--) {
      ctx.font =
        weight + ' ' + px + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
      if (ctx.measureText(value).width <= width) break;
    }
    if (ctx.measureText(value).width > width) {
      const chars = Array.from(value);
      while (
        chars.length &&
        ctx.measureText(chars.join('') + '…').width > width
      )
        chars.pop();
      value = chars.join('') + '…';
    }
    ctx.fillText(value, x, y, width);
  }
  box(white, 0, 0, 960, 1320);
  box(ink, 0, 0, 960, 736);
  if (photo) {
    const scale = Math.max(960 / photo.naturalWidth, 736 / photo.naturalHeight);
    const w = photo.naturalWidth * scale,
      h = photo.naturalHeight * scale;
    c.save();
    c.beginPath();
    c.rect(0, 0, 960, 736);
    c.clip();
    c.drawImage(photo, (960 - w) / 2, (736 - h) / 2, w, h);
    c.restore();
  } else {
    // A geometric fallback for video-only listings.
    for (let i = 0; i < 7; i++) {
      c.beginPath();
      c.moveTo(120 + i * 115, 410);
      c.lineTo(650 + i * 115, 60);
      c.lineTo(750 + i * 115, 60);
      c.lineTo(220 + i * 115, 410);
      c.lineTo(220 + i * 115, 736);
      c.lineTo(120 + i * 115, 736);
      c.closePath();
      c.fillStyle = ['#1c5262', '#2c727c', '#37928f'][i % 3];
      c.fill();
    }
  }
  const shade = c.createLinearGradient(0, 0, 0, 736);
  shade.addColorStop(0, 'rgba(7,27,39,.72)');
  shade.addColorStop(0.39, 'rgba(7,27,39,.04)');
  shade.addColorStop(0.74, 'rgba(7,27,39,.83)');
  shade.addColorStop(1, ink);
  c.fillStyle = shade;
  c.fillRect(0, 0, 960, 736);
  box(mint, 60, 58, 10, 44);
  text(tr('invitationTitle'), 92, 96, 40, 492, white);
  text('#' + data.goodsId, 603, 95, 31, 298, white, 500);
  text(
    tr('m' + data.method) + '   /   ' + tr('q' + data.scope),
    60,
    490,
    34,
    839,
    mint,
  );
  text(data.product, 56, 593, 86, 850, white, 700);
  text(data.quantity + ' ' + data.unit, 60, 678, 52, 835, white);
  text(tr('end'), 60, 848, 30, 463, '#526979', 500);
  text(data.close.slice(0, 16), 58, 916, 44, 478);
  text(tr('invitationRegion'), 60, 1000, 30, 472, '#526979', 500);
  text(data.region || tr('seeOrder'), 60, 1060, 38, 470);
  c.drawImage(code, 562, 792, 344, 344);
  box('#d8e5e7', 60, 1170, 840, 2);
  text(tr('scanOffer'), 60, 1255, 39, 839);
  return canvas.toDataURL('image/png');
}
