import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function loadFilesModule({ createImageBitmapImpl = null } = {}) {
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage() {},
      };
    },
    toDataURL(mime) {
      if (mime === 'image/jpeg') {
        return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGfAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z';
      }
      return '';
    },
  };
  const document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return canvas;
    },
  };
  const window = {
    LocalChatAI: { constants: {} },
    createImageBitmap: createImageBitmapImpl,
    document,
  };
  const context = vm.createContext({
    window,
    document,
    globalThis: window,
    FileReader: class {
      readAsDataURL() {
        this.result = 'data:image/avif;base64,AAAA';
        queueMicrotask(() => this.onload?.());
      }
    },
    Image: class {
      set src(_v) {
        queueMicrotask(() => {
          this.naturalWidth = 2;
          this.naturalHeight = 2;
          this.width = 2;
          this.height = 2;
          this.onload?.();
        });
      }
    },
    uid: (p) => `${p}_1`,
    nowIso: () => '2026-07-16T00:00:00.000Z',
    bytesToHuman: (n) => `${n} B`,
    MAX_FILE_CHARS: 100000,
    MAX_TOTAL_FILE_CHARS: 200000,
    toast() {},
  });
  new vm.Script(readFileSync(resolve(root, 'src/app_files.js'), 'utf8'), { filename: 'src/app_files.js' }).runInContext(context);
  return context;
}

{
  const ctx = loadFilesModule({
    createImageBitmapImpl: async () => ({ width: 32, height: 24, close() {} }),
  });
  assert.equal(ctx.isConvertibleVisionMime('image/avif'), true);
  assert.equal(ctx.isConvertibleVisionMime('image/heic'), true);
  assert.equal(ctx.isConvertibleVisionMime('image/jpeg'), false);
  assert.equal(ctx.imageUnsupportedReason({ name: 'photo.avif', type: 'image/avif' }), '');
  assert.match(ctx.imageUnsupportedReason({ name: 'icon.svg', type: 'image/svg+xml' }), /SVG/);
}

{
  const ctx = loadFilesModule({
    createImageBitmapImpl: async () => ({ width: 64, height: 48, close() {} }),
  });
  const file = { name: 'shot.avif', type: 'image/avif', size: 1200 };
  const image = await ctx.prepareImageForVisionAttachment(file);
  assert.equal(image.unsupportedReason, '');
  assert.equal(image.sendMime, 'image/jpeg');
  assert.ok(String(image.dataUrl).startsWith('data:image/jpeg'));
  assert.equal(image.convertedFrom, 'image/avif');
  assert.equal(image.strippedMetadata, true);
}

{
  const ctx = loadFilesModule({
    createImageBitmapImpl: async () => {
      throw new Error('codec unavailable');
    },
  });
  const file = { name: 'phone.heic', type: 'image/heic', size: 900 };
  const image = await ctx.prepareImageForVisionAttachment(file);
  assert.match(image.unsupportedReason, /не смог конвертировать|HEIC|локально/i);
  assert.equal(image.dataUrl, '');
  assert.equal(image.sendMime, '');
}

console.log('avif_heic_convert.test.mjs: ok');
