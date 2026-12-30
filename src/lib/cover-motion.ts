// 各层的起止时间（毫秒）。题字显完后，留一瞬空岸。
export const dawnTiming = {
  sun: [0, 600],
  far: [600, 1500],
  near: [1500, 2700],
  water: [2700, 3516],
  inscription: [3516, 4646.4],
  person: [4848, 6000],
} as const;

// 遮罩使用两幅原画各自的像素坐标。前一层显现后留在原处，下一层只改透明度。
function dawnMasks(width: number, height: number) {
  const tall = height > width;
  const sun = tall
    ? 'M590 1098 C586 1074 622 1073 619 1098 L619 1101 Q605 1103 590 1100 Z'
    : 'M841.5 553.5 C842.3 535.2 871 534.6 872.7 554.3 L872.2 560.7 Q854.5 558.1 841.5 553.5 Z';
  const sitter = tall
    ? 'M159 1470.7 Q169 1423 188 1423 Q205 1424 216 1472 L210 1472.2 L206 1471.8 L202 1472.3 L195 1472.1 L187 1472.8 L177 1471.6 L170 1471.9 L163 1470.8 Z'
    : 'M252 818.7 Q272 772 281 774 Q303 774 307 821.1 L299 821 L294 821.4 L288 820.9 L281 821.2 L275 820.7 L270 820.5 L264 819.5 L258 819 Z';
  const horizon = tall
    ? 'M385 930 L388 990 L400 1030 L448 1066 L486 1157 H960 V930 Z'
    : 'M488 385 L510 462 L538 502 L592 534 L647 598 H1800 V385 Z';
  const ridge = tall
    ? 'M-70 808 H250 L200 850 L174 886 L135 910 H-70 Z'
    : 'M-70 318 H350 L304 340 L270 373 L235 394 H-70 Z';
  const shore = tall
    ? 'M-8 -8 V1177 L325 1179 L440 1177 L544 1179 L625 1174 L860 1157 V-8 Z'
    : 'M-8 -8 V616 L493 617 L630 619 L690 616 L790 609 L1680 600 V-8 Z';

  const mask = (body: string) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  };
  return {
    sun: mask(`<path d="${sun}"/>`),
    far: mask(`
      <defs>
        <filter id="mist"><feGaussianBlur stdDeviation="12"/></filter>
        <linearGradient id="light"><stop stop-opacity=".31" offset=".6"/><stop stop-opacity="0" offset="1"/></linearGradient>
      </defs>
      <g filter="url(#mist)">
        <path d="${horizon}"/>
        <path d="${ridge}" fill="url(#light)"/>
        <path d="M-80 -80 H${width + 80} V${tall ? 787 : 298} H-80 Z" opacity=".112"/>
      </g>`),
    near: mask(`<filter id="shore"><feGaussianBlur stdDeviation="1.2"/></filter><path d="${shore}" filter="url(#shore)"/>`),
    water: mask(`<path fill-rule="evenodd" d="M0 0H${width}V${height}H0Z ${sitter}"/>`),
  };
}

/** 只增强首次直达首页的晨雾图。结束、跳过或加载失败时都回到原生 picture。 */
export async function playDawn(landing: HTMLElement) {
  const picture = landing.querySelector('.backdrop-mist picture')!;
  const original = picture.querySelector('img')!;
  const title = landing.querySelector<HTMLImageElement>('.inscription-mist')!;
  const layers: HTMLImageElement[] = [];
  const animations: Animation[] = [];
  const controller = new AbortController();
  const { signal } = controller;
  const finish = () => {
    controller.abort();
    delete landing.dataset.dawn;
    animations.forEach(animation => animation.cancel());
    layers.forEach(layer => layer.remove());
  };
  const align = () => {
    const position = getComputedStyle(original).objectPosition;
    layers.forEach(layer => { layer.style.maskPosition = position; });
  };
  const show = (node: Element, [delay, end]: readonly [number, number]) => {
    // 与预览的平滑曲线 3t² − 2t³ 一致。
    const animation = node.animate({ opacity: [0, 1] }, {
      delay, duration: end - delay, fill: 'backwards', easing: 'cubic-bezier(.33333, 0, .66667, 1)',
    });
    animations.push(animation);
    return animation;
  };

  for (const event of ['pointerdown', 'keydown', 'focusin', 'astro:before-swap']) {
    document.addEventListener(event, finish, { signal, capture: true });
  }
  window.addEventListener('pagehide', finish, { signal });
  window.addEventListener('scroll', finish, { signal, passive: true });
  window.addEventListener('resize', align, { signal });
  matchMedia(picture.querySelector('source')!.media).addEventListener('change', finish, { signal });
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', finish, { signal });

  try {
    await Promise.all([original.decode(), title.decode()]);
    if (signal.aborted || !landing.dataset.dawn || window.scrollY || landing.matches(':focus-within')) {
      finish();
      return;
    }
    const masks = dawnMasks(original.naturalWidth, original.naturalHeight);
    for (const key of ['sun', 'far', 'near', 'water'] as const) {
      const layer = original.cloneNode(false) as HTMLImageElement;
      layer.src = original.currentSrc;
      layer.alt = '';
      layer.style.maskImage = masks[key];
      picture.before(layer);
      layers.push(layer);
      const animation = show(layer, dawnTiming[key]);
      // 水面显完时导航开始显现，首次点击即可跟随链接。
      if (key === 'water') animation.addEventListener('finish', () => delete landing.dataset.dawn, { signal });
    }
    align();
    landing.dataset.dawn = 'painting';
    for (const node of [title, ...landing.querySelectorAll('.header-row, .choices-inner')]) {
      show(node, dawnTiming.inscription);
    }
    show(original, dawnTiming.person).onfinish = finish;
  } catch {
    finish();
  }
}
