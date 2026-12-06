/**
 * 附件策略：只收"日志类纯文本"，不收任何可执行/压缩/文档。
 *
 * 拦截分三层（按顺序）：
 *   1) 扩展名白名单
 *   2) magic bytes —— 即使改名成 .txt，MZ/ELF/Mach-O/OLE/PDF/zip 也会被识破
 *   3) 内容体检 —— 含 NUL 或大量不可打印字节的当作二进制拒掉
 * 不上传杀毒引擎（Worker 里跑不了），所以策略是"只允许人类可读文本"，
 * 这样即便真有恶意载荷，也没有可执行的载体。
 */

export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;   // 2 MB
export const MAX_TOTAL_BYTES = 5 * 1024 * 1024;  // 5 MB

const EXT_OK = new Set([
  ".log", ".txt", ".json", ".jsonl", ".csv", ".tsv",
  ".yaml", ".yml", ".ini", ".cfg", ".conf", ".md",
]);

const MAGIC = [
  { sig: [0x4d, 0x5a], name: "Windows PE" },                       // MZ
  { sig: [0x7f, 0x45, 0x4c, 0x46], name: "ELF" },
  { sig: [0xca, 0xfe, 0xba, 0xbe], name: "Mach-O" },
  { sig: [0xcf, 0xfa, 0xed, 0xfe], name: "Mach-O" },
  { sig: [0x50, 0x4b, 0x03, 0x04], name: "ZIP/JAR/APK" },
  { sig: [0x25, 0x50, 0x44, 0x46], name: "PDF" },
  { sig: [0xd0, 0xcf, 0x11, 0xe0], name: "OLE (doc/xls)" },
  { sig: [0x1f, 0x8b], name: "gzip" },
  { sig: [0x37, 0x7a, 0xbc, 0xaf], name: "7z" },
  { sig: [0x52, 0x61, 0x72, 0x21], name: "RAR" },
  { sig: [0x89, 0x50, 0x4e, 0x47], name: "PNG" },
  { sig: [0xff, 0xd8, 0xff], name: "JPEG" },
];

export function safeName(name) {
  const base = String(name || "file")
    .replace(/[\\/]/g, "_")
    .replace(/[^\w.\-\u4e00-\u9fa5]/g, "_")
    .slice(-60);
  return base.replace(/^\.+/, "_") || "file";
}

export function sniffBinary(bytes) {
  for (const m of MAGIC) {
    if (m.sig.every((b, i) => bytes[i] === b)) return m.name;
  }
  return "";
}

/** 返回 { ok, reason } —— reason 直接给用户看，所以写人话。 */
export function inspectFile(name, bytes) {
  const lower = String(name).toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";

  if (!EXT_OK.has(ext)) {
    return {
      ok: false,
      reason: `只接受文本类日志（${[...EXT_OK].join(" ")}），收到的是 ${ext || "无扩展名"}`,
    };
  }
  if (bytes.byteLength === 0) return { ok: false, reason: "空文件" };
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, reason: `单个文件不能超过 ${MAX_FILE_BYTES / 1048576} MB` };
  }

  const head = bytes.slice(0, 16);
  const kind = sniffBinary(head);
  if (kind) {
    return { ok: false, reason: `内容是 ${kind} 二进制，不是日志文本` };
  }

  // 前 8KB 里出现 NUL 基本可以断定不是文本
  const probe = bytes.slice(0, Math.min(8192, bytes.byteLength));
  let nul = 0;
  let weird = 0;
  for (let i = 0; i < probe.length; i++) {
    const b = probe[i];
    if (b === 0) nul++;
    else if (b < 9 || (b > 13 && b < 32)) weird++;
  }
  if (nul > 0) return { ok: false, reason: "文件里有二进制 NUL 字节，不是纯文本" };
  if (weird / probe.length > 0.02) {
    return { ok: false, reason: "不可打印字符太多，不像日志文本" };
  }

  return { ok: true, reason: "" };
}

export async function putAttachment(env, ticket, index, fileName, bytes) {
  const key = `tickets/${ticket}/${index}-${safeName(fileName)}`;
  await env.BUCKET.put(key, bytes, {
    httpMetadata: { contentType: "text/plain; charset=utf-8" },
    customMetadata: { ticket, original: safeName(fileName), uploader: "public" },
  });
  return { key, name: safeName(fileName), size: bytes.byteLength };
}

/** 下载时永远当成附件，避免浏览器把它渲染成 HTML（XSS）。 */
export function attachmentHeaders(fileName) {
  return {
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename="${safeName(fileName)}"`,
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  };
}
