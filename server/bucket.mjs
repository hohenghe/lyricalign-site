/**
 * R2 → Postgres 适配层（只用于工单附件，最大 2 MB/个、5 MB/单）。
 *
 * Worker 版用 `env.BUCKET.put(key, bytes, { httpMetadata })` 与 `env.BUCKET.get(key)`。
 * 这里用一张 attachments 表顶上，接口形状保持一致：
 *   put(key, bytes, opts) -> { key }（不返回 R2 的 httpEtag，业务代码没用到）
 *   get(key)              -> { body: ReadableStream, size, httpEtag, range? }
 *
 * 安装包不走这里 —— 27 MB 放库不合适，直接由静态文件服务提供（带 Range）。
 */
export function makeBucket(pool) {
  return {
    async put(key, bytes, opts = {}) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
      const ct = (opts.httpMetadata && opts.httpMetadata.contentType) || "text/plain";
      await pool.query(
        `INSERT INTO attachments (key, body, size, name, content_type)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (key) DO UPDATE
           SET body = EXCLUDED.body, size = EXCLUDED.size, name = EXCLUDED.name`,
        [key, buf, buf.length, key.split("/").pop() || key, ct]
      );
      return { key, size: buf.length };
    },

    async get(key) {
      const r = await pool.query(
        `SELECT body, size, name, content_type FROM attachments WHERE key = $1`,
        [key]
      );
      if (!r.rows.length) return null;
      const row = r.rows[0];
      const buf = row.body;
      // 业务代码期望 obj.body 能直接塞进 Response
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(buf));
          controller.close();
        },
      });
      return {
        body: stream,
        size: row.size,
        httpEtag: `"${row.size}-${row.name.length}"`,
      };
    },

    async delete(key) {
      await pool.query(`DELETE FROM attachments WHERE key = $1`, [key]);
    },
  };
}
