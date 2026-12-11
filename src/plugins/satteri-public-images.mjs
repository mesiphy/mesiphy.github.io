import fs from 'node:fs';
import path from 'node:path';

/**
 * 同步读取 public/ 下常见光栅图（WebP / PNG / JPEG）的真实像素尺寸，
 * 用于在构建期为 Markdown 本地图片补齐 width / height，彻底消除长文 CLS。
 */
function readImageDimensions(filePath) {
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch {
    return undefined;
  }

  // PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20, big-endian)
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      return {
        width: 1 + buf.readUIntLE(24, 3),
        height: 1 + buf.readUIntLE(27, 3),
      };
    }
  }

  // JPEG: scan SOF0/SOF2 markers
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return undefined;
}

/**
 * 为 Markdown 正文中指向 public/ 的站内图片自动注入：
 * 1) 真实像素 width / height（零布局偏移 CLS）
 * 2) loading="lazy" 与 decoding="async"
 * 3) 外层包裹支持 ImageLightbox 无损缩放的触发链接
 */
export default function satteriPublicImages({ publicDir = 'public' } = {}) {
  const cache = new Map();

  function getSize(urlPath) {
    if (cache.has(urlPath)) return cache.get(urlPath);
    const fullPath = path.join(process.cwd(), publicDir, urlPath.replace(/^\/+/, ''));
    const dims = readImageDimensions(fullPath);
    cache.set(urlPath, dims);
    return dims;
  }

  return {
    name: 'public-images-dimensions-and-lightbox',
    element: {
      filter: ['img'],
      /** @param {any} node */
      visit(node) {
        const props = node.properties ?? {};
        const rawSrc = typeof props.src === 'string' ? props.src : '';
        if (!rawSrc.startsWith('/') || rawSrc.startsWith('//')) return;

        const cleanPath = decodeURI(rawSrc.split(/[?#]/)[0]);
        const dims = getSize(cleanPath);
        const nextProps = { ...props };

        if (dims) {
          if (!('width' in nextProps)) nextProps.width = dims.width;
          if (!('height' in nextProps)) nextProps.height = dims.height;
        }
        if (!('loading' in nextProps)) nextProps.loading = 'lazy';
        if (!('decoding' in nextProps)) nextProps.decoding = 'async';

        const altText = typeof nextProps.alt === 'string' ? nextProps.alt : '';
        const enhancedImg = { ...node, properties: nextProps };

        return {
          type: /** @type {'element'} */ ('element'),
          tagName: 'a',
          properties: {
            className: ['prose-zoom'],
            href: rawSrc,
            'data-lightbox': '',
            'data-lightbox-alt': altText,
            'data-lightbox-caption': altText || '点击空白处或按 ESC 关闭预览',
            title: '点击放大查看高清原图',
          },
          children: [enhancedImg],
        };
      },
    },
  };
}
