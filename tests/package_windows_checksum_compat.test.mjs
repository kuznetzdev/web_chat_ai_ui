import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const scriptPath = resolve(root, 'tools/package-windows-app.ps1');
assert.equal(existsSync(scriptPath), true, 'Windows package script must exist');
const source = readFileSync(scriptPath, 'utf8').replace(/^\uFEFF/, '');

assert.doesNotMatch(source, /Get-FileHash/i, 'package checksum must not depend on the optional Get-FileHash cmdlet');
assert.match(source, /function Get-FileSha256[\s\S]*\[System\.Security\.Cryptography\.SHA256\]::Create\(\)/, 'package checksum must use the .NET SHA256 implementation');
assert.match(source, /function Get-FileSha256[\s\S]*\[System\.IO\.File\]::OpenRead\(\$Path\)/, 'package checksum must stream the file through .NET');
assert.match(source, /function Get-FileSha256[\s\S]*\.ComputeHash\(\$stream\)[\s\S]*\.Dispose\(\)/, 'package checksum must dispose both stream and hash algorithm');
assert.match(source, /Invoke-WebRequest[\s\S]*-TimeoutSec\s+\d+/, 'Node archive download must have a bounded timeout');
assert.match(source, /catch[\s\S]*Node\.js ZIP download failed/i, 'Node archive download failures must be reported explicitly');
assert.match(source, /Add-Type -AssemblyName System\.IO\.Compression\.FileSystem[\s\S]*\[System\.IO\.Compression\.ZipFile\]::ExtractToDirectory\(\$nodeZipPath,\s*\$extractRoot\)/, 'Node ZIP extraction must use the two-argument .NET Framework-compatible overload');
assert.doesNotMatch(source, /Expand-Archive/i, 'Node ZIP extraction must not depend on the PowerShell Archive module overload');

console.log(JSON.stringify({ ok: true, checks: ['PowerShell 5.1-compatible SHA-256', 'bounded Node archive download', 'Windows PowerShell/.NET Framework-compatible ZIP extraction'] }));
