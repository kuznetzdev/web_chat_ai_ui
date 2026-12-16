import { deflateRawSync } from 'node:zlib';

export function confluenceZip(entries) {
  const data = [];
  const directory = [];
  let offset = 0;
  for (const [path, html, options = {}] of entries) {
    const name = Buffer.from(path);
    const plain = Buffer.from(html);
    const compressed = options.stored ? plain : deflateRawSync(plain);
    const checksum = plain.reduce((crc, byte) => {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      return crc;
    }, -1);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(options.descriptor ? 0x0808 : 0x0800, 6);
    local.writeUInt16LE(options.stored ? 0 : 8, 8);
    local.writeUInt32LE(options.checksum ?? (~checksum >>> 0), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(options.size ?? plain.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    const descriptor = Buffer.alloc(options.descriptor ? 16 : 0);
    if (options.descriptor) {
      descriptor.writeUInt32LE(0x08074b50, 0);
      local.copy(descriptor, 4, 14, 26);
      local.fill(0, 14, 26);
    }
    data.push(local, name, compressed, descriptor);
    directory.push(central, name);
    offset += local.length + name.length + compressed.length + descriptor.length;
  }
  const archiveIndex = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(archiveIndex.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...data, archiveIndex, end]);
}

export const confluenceExport = () => confluenceZip([
  ['OPS/index.html', '<div class="wiki-content">индекснавигации</div>'],
  ['OPS/Восстановление_12.html', `<html><head><title>OPS : Восстановление &amp; проверка</title></head><body>
    <h1 id="title-heading"><span id="title-text">Восстановление &amp; проверка</span></h1>
    <div id="main-content" class="wiki-content group"><nav>частьнавигации</nav>
      <div class="toc-macro">дубльоглавления</div><p>Перед началом</p><h2>Команды &#x1F680;</h2>
      <p>Используйте <strong>резервмаркер</strong> и <a href="https://invalid.example/secret">инструкцию</a>.</p>
      <img src="https://invalid.example/image"><script>скрытыйскрипт</script><iframe>скрытыйфрейм</iframe>
      <h3>Контроль</h3><pre>ssh host\n  run check</pre></div><footer>подвалэкспорта</footer></body></html>`, { descriptor: true }],
  ['OPS/Cloud_19.html', '<title>Сетевые параметры</title><div class="ak-renderer-document"><h2>Прокси</h2><p>туннельмаркер</p></div>', { stored: true }],
  ['OPS/download/attachments/12/extra.html', '<div class="wiki-content">вложениемаркер</div>', { size: 0xffffffff }],
  ['OPS/download/attachments/12/report.pdf', 'binary'],
  ['OPS/help.html', '<h1>посторонняястраница</h1>'],
]);
