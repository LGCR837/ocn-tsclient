import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { M } from "./methods.js";
export const PROXY_CHUNK_SIZE = 524288;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MIME_BY_EXT = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    amr: 'audio/amr',
    wav: 'audio/wav',
    mp4: 'video/mp4',
    webm: 'video/webm',
    pdf: 'application/pdf',
    zip: 'application/zip',
    txt: 'text/plain',
    json: 'application/json',
};
export function guessMime(filename, fallback = 'application/octet-stream') {
    const ext = path.extname(filename).slice(1).toLowerCase();
    return MIME_BY_EXT[ext] ?? fallback;
}
export class MediaUploader {
    constructor(rpc, chunkSize = PROXY_CHUNK_SIZE) {
        this.rpc = rpc;
        this.chunkSize = chunkSize;
    }
    async uploadFile(filePath, opts) {
        const data = fs.readFileSync(filePath);
        return this.uploadBytes(data, { filename: path.basename(filePath), ...opts });
    }
    async uploadBytes(data, opts) {
        const size = data.length;
        if (size <= 0)
            throw new Error('文件为空');
        if (size > MAX_FILE_BYTES)
            throw new Error('单个文件不能超过 50MB');
        const md5 = crypto.createHash('md5').update(data).digest('hex');
        const sha256 = crypto.createHash('sha256').update(data).digest('hex');
        const filename = opts.filename?.trim() || 'file.bin';
        const mime = opts.mime ?? guessMime(filename);
        const checked = await this.rpc.call(M.mediaCheck, { md5, sha256, size });
        if (checked.exists && Number(checked.media_id ?? 0) > 0) {
            opts.onProgress?.(100);
            const id = Number(checked.media_id);
            return { mediaId: id, mediaRef: `ocmedia://pub/${id}/orig`, url: '', deduped: true, mode: 'dedupe', size, raw: checked };
        }
        const initBody = { md5, sha256, size, mime, filename, accept_put: true };
        let init = await this.rpc.call(M.mediaUploadInit, initBody);
        if (init.exists && Number(init.media_id ?? 0) > 0) {
            opts.onProgress?.(100);
            const id = Number(init.media_id);
            return { mediaId: id, mediaRef: `ocmedia://pub/${id}/orig`, url: String(init.url ?? ''), deduped: true, mode: 'dedupe', size, raw: init };
        }
        let mode = init.mode ?? 'direct';
        if (mode === 'proxy') {
            await this.uploadViaProxy(data, String(init.upload_id ?? ''), opts.onProgress);
        }
        else {
            const ok = await this.uploadDirect(init, filename, mime, data, opts.onProgress);
            if (!ok) {
                init = await this.rpc.call(M.mediaUploadInit, { ...initBody, transport: 'proxy' });
                mode = 'proxy';
                await this.uploadViaProxy(data, String(init.upload_id ?? ''), opts.onProgress);
            }
        }
        const done = await this.rpc.call(M.mediaUploadComplete, {
            upload_id: String(init.upload_id ?? ''),
            ...(opts.width && opts.width > 0 ? { width: opts.width } : {}),
            ...(opts.height && opts.height > 0 ? { height: opts.height } : {}),
        });
        opts.onProgress?.(100);
        const mediaId = Number(done.media_id ?? 0);
        return {
            mediaId,
            mediaRef: String(done.media_ref ?? `ocmedia://pub/${mediaId}/orig`),
            url: String(done.url ?? ''),
            deduped: false,
            mode,
            size,
            raw: done,
        };
    }
    async uploadViaProxy(data, uploadId, onProgress) {
        if (!uploadId)
            throw new Error('uploadInit 未返回 upload_id');
        let offset = 0;
        while (offset < data.length) {
            const end = Math.min(offset + this.chunkSize, data.length);
            await this.rpc.call(M.mediaUploadChunk, {
                upload_id: uploadId,
                offset,
                data_b64: data.subarray(offset, end).toString('base64'),
            });
            offset = end;
            onProgress?.(Math.min(99, Math.floor((offset * 100) / data.length)));
        }
    }
    async uploadDirect(init, filename, mime, data, onProgress) {
        const method = (init.upload_method ?? 'POST').toUpperCase();
        const putUrl = init.put_url ?? '';
        try {
            if (method === 'PUT' && putUrl) {
                const res = await fetch(putUrl, {
                    method: 'PUT',
                    headers: { ...(init.put_headers ?? {}), ...(init.put_headers?.['Content-Type'] ? {} : { 'content-type': mime }) },
                    body: data,
                    signal: AbortSignal.timeout(120000),
                });
                onProgress?.(99);
                return res.ok;
            }
            const postUrl = init.post_url ?? '';
            if (!postUrl)
                return false;
            const form = new FormData();
            for (const [k, v] of Object.entries(init.form_fields ?? {}))
                form.append(k, String(v));
            form.append('file', new Blob([data], { type: mime }), filename);
            const res = await fetch(postUrl, { method: 'POST', body: form, signal: AbortSignal.timeout(120000) });
            onProgress?.(99);
            return res.ok;
        }
        catch {
            return false;
        }
    }
}
