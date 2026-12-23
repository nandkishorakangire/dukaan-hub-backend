import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export interface FileTokenPayload {
  v: number;
  p: string;      // provider tag
  ts: number;     // timestamp
  uid?: string;   // creator id
  n?: string;     // original filename
  ext: string;    // extension with dot
  size: number;
  type?: string;  // mime
  kind: string;   // image/video/document
}

// Append-only: existing indices are part of the token format. The last three
// are reserved for providers without adapters yet (Cloudinary/ImageKit/Appwrite).
const P = ['local','s3','r2','b2','supabase','gcs','ut','cl','ik','aw'] as const;
const K = ['image','video','document'] as const;
const PROVIDER_ALIASES: Record<string,string> = { uploadthing:'ut', cloudinary:'cl', imagekit:'ik', appwrite:'aw' };
const pToC = (p:string)=>{const canonical = PROVIDER_ALIASES[p] ?? p; return P.indexOf(canonical as any)};
const cToP = (c:number)=>P[c] || 'local';
const kToC = (k:string)=>Math.max(0,K.indexOf(k as any));
const cToK = (c:number)=>K[c] || 'document';
const keyFromSecret = (s:string)=>createHash('sha256').update(String(s)).digest();
const b64u = (b:Buffer)=>b.toString('base64url');
const ub64 = (s:string)=>Buffer.from(s,'base64url');

function pack(payload: FileTokenPayload): Buffer {
  const uid = Buffer.from(payload.uid || '', 'utf8');
  const name = Buffer.from(payload.n || '', 'utf8');
  const ext = Buffer.from(payload.ext || '', 'utf8');
  const mime = Buffer.from(payload.type || '', 'utf8');
  const buf = Buffer.alloc(1+1+6+4+1+1+uid.length+1+name.length+1+ext.length+1+mime.length);
  let o=0;
  buf[o++]=1; // version
  buf[o++]=pToC(payload.p) & 0xff;
  buf.writeUIntBE(payload.ts, o, 6); o+=6;
  buf.writeUInt32BE(Math.min(payload.size, 0xffffffff), o); o+=4;
  buf[o++]=kToC(payload.kind) & 0xff;
  buf[o++]=uid.length; uid.copy(buf,o); o+=uid.length;
  buf[o++]=Math.min(name.length,255); name.subarray(0,255).copy(buf,o); o+=Math.min(name.length,255);
  buf[o++]=Math.min(ext.length,255); ext.subarray(0,255).copy(buf,o); o+=Math.min(ext.length,255);
  buf[o++]=Math.min(mime.length,255); mime.subarray(0,255).copy(buf,o); o+=Math.min(mime.length,255);
  return buf.subarray(0,o);
}

function unpack(buf: Buffer): FileTokenPayload | null {
  try {
    let o=0; const v=buf[o++]; if (v!==1) return null;
    const p=cToP(buf[o++]);
    const ts=buf.readUIntBE(o,6); o+=6;
    const size=buf.readUInt32BE(o); o+=4;
    const kind=cToK(buf[o++]);
    const uidLen=buf[o++]; const uid=buf.subarray(o,o+uidLen).toString('utf8'); o+=uidLen;
    const nLen=buf[o++]; const n=buf.subarray(o,o+nLen).toString('utf8'); o+=nLen;
    const eLen=buf[o++]; const ext=buf.subarray(o,o+eLen).toString('utf8'); o+=eLen;
    const mLen=buf[o++]; const type=buf.subarray(o,o+mLen).toString('utf8'); o+=mLen;
    return { v:1, p, ts, uid: uid||undefined, n:n||undefined, ext, size, type:type||undefined, kind };
  } catch { return null; }
}

const V1_HASH = 'O_wmlZTv'; // sha256('v1') base64url prefix

export function encodeFileToken(payload: FileTokenPayload, secret?: string): string {
  const sec = String(secret || payload.uid || '');
  if (!sec) throw new Error('File token secret (user id) is required');
  const key = keyFromSecret(sec);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const packed = pack(payload);
  const enc = Buffer.concat([cipher.update(packed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${V1_HASH}.${b64u(iv)}.${b64u(enc)}.${b64u(tag)}`;
}

export function decodeFileToken(token: string, secret?: string): FileTokenPayload | null {
  try {
    if (!secret) return null;
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== V1_HASH) return null;
    const [, ivB64, encB64, tagB64] = parts;
    const decipher = createDecipheriv('aes-256-gcm', keyFromSecret(secret), ub64(ivB64));
    decipher.setAuthTag(ub64(tagB64));
    const dec = Buffer.concat([decipher.update(ub64(encB64)), decipher.final()]);
    return unpack(dec);
  } catch { return null; }
}
