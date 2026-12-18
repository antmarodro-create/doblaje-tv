// Almacenamiento de grabaciones sobre Workers KV (tier gratis, sin tarjeta).
//
// Límites KV: 25 MB por valor, 1 GB totales, 1000 escrituras/día (gratis).
// - Pistas de voz (≤ ~5 MB): valor único.
// - Vídeo final (puede superar 25 MB): se trocea en fragmentos de 4 MB
//   (`clave#0`, `clave#1`…) + manifiesto en la clave principal.
// - TTL de 30 días: todo se borra solo, así el uso gratis nunca se llena.

const CHUNK = 4 * 1024 * 1024; // 4 MB por fragmento
const TTL = 30 * 24 * 60 * 60; // 30 días en segundos
const MAX = 60 * 1024 * 1024; // tope por objeto (15 fragmentos)

/** Guarda un blob (ArrayBuffer) con su contentType. Idempotente. */
export async function putBlob(kv, key, buf, contentType = '') {
  if (buf.byteLength > MAX) throw new Error('too big');
  if (buf.byteLength <= CHUNK) {
    await kv.put(key, buf, {
      metadata: { contentType, chunks: 1 },
      expirationTtl: TTL
    });
    return;
  }
  const n = Math.ceil(buf.byteLength / CHUNK);
  // 1) fragmentos en paralelo
  await Promise.all(
    Array.from({ length: n }, (_, i) =>
      kv.put(`${key}#${i}`, buf.slice(i * CHUNK, Math.min((i + 1) * CHUNK, buf.byteLength)), {
        expirationTtl: TTL
      })
    )
  );
  // 2) manifiesto al final: solo entonces queda "completo"
  await kv.put(key, new ArrayBuffer(0), {
    metadata: { contentType, chunks: n },
    expirationTtl: TTL
  });
}

/** Lee un blob guardado con putBlob. Devuelve { body, contentType } o null. */
export async function getBlob(kv, key) {
  const head = await kv.getWithMetadata(key, 'arrayBuffer');
  const meta = head.metadata;
  if (!meta && head.value == null) return null;
  const contentType = (meta && meta.contentType) || '';
  const chunks = (meta && meta.chunks) || 1;
  if (chunks <= 1) {
    if (head.value == null) return null;
    return { body: head.value, contentType };
  }
  const parts = await Promise.all(
    Array.from({ length: chunks }, (_, i) => kv.get(`${key}#${i}`, 'arrayBuffer'))
  );
  if (parts.some((p) => p == null)) return null; // incompleto / expirado
  const all = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0));
  let off = 0;
  for (const p of parts) {
    all.set(new Uint8Array(p), off);
    off += p.byteLength;
  }
  return { body: all.buffer, contentType };
}

/** ¿Existe la clave? (sin descargar el valor — KV no tiene `head`). */
export async function exists(kv, key) {
  const r = await kv.list({ prefix: key, limit: 5 });
  return (r.keys || []).some((e) => e.name === key);
}
