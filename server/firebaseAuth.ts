import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const BOOTSTRAPPED_ADMIN_EMAIL = 'surakshasinghvisen@gmail.com';

interface CachedCerts {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CachedCerts | null = null;
let cachedProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const parsed = JSON.parse(raw) as { projectId?: string };
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase projectId is not configured in firebase-applet-config.json');
  }
  cachedProjectId = parsed.projectId;
  return cachedProjectId;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    if (certCache) return certCache.certs;
    throw new Error(`Failed to fetch Firebase public keys (HTTP ${resp.status})`);
  }

  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;

  certCache = {
    certs,
    expiresAt: now + ttlSec * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const decoded = Buffer.from(padded, 'base64').toString('utf-8');
  return JSON.parse(decoded) as T;
}

function decodeBase64UrlBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  return Buffer.from(padded, 'base64');
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  isAdmin: boolean;
}

function getAllowedAdminEmails(): Set<string> {
  const set = new Set<string>([BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()]);
  const envList = (process.env.SENPAI_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  for (const email of envList) {
    set.add(email);
  }
  return set;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const token = idToken.trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string; typ?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm or missing key ID');
  }

  let certs = await fetchGooglePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('Unknown Firebase signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(pem, decodeBase64UrlBuffer(signatureB64));
  if (!isValidSig) {
    throw new Error('Invalid Firebase ID token signature');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  const projectId = getFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);
  const clockSkewSec = 120;

  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid token subject');
  }
  if (!payload.exp || payload.exp + clockSkewSec < nowSec) {
    throw new Error('Firebase ID token has expired');
  }
  if (!payload.iat || payload.iat - clockSkewSec > nowSec) {
    throw new Error('Invalid token issued-at timestamp');
  }

  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  const isAdmin = emailVerified && getAllowedAdminEmails().has(email);

  return {
    uid: payload.sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    isAdmin,
  };
}

export interface AuthenticatedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Authentication required. Please sign in to ANIKORA to use SENPAI.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({
      error: 'Invalid authentication token.',
      code: 'AUTH_INVALID',
    });
    return;
  }

  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.emailVerified) {
      res.status(403).json({
        error: 'A verified Google account email is required to use SENPAI.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }
    req.firebaseUser = verified;
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Session expired. Please refresh and sign in again.',
      code: 'AUTH_FAILED',
    });
  }
}

export function requirePlatformAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.firebaseUser?.isAdmin) {
    res.status(403).json({
      error: 'Administrator privileges are required for this endpoint.',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }
  next();
}
