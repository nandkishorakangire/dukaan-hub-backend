import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';

import { FirebaseAdminProviderService } from './firebase-admin.provider';

export type PasswordCheckResult = {
  valid: boolean;
  /** Set when Firebase verified the password and the UID may be bound/backfilled. */
  firebaseUid?: string;
};

const FIREBASE_AUTH_BASE = 'https://identitytoolkit.googleapis.com/v1/accounts';

/** Firebase is preferred when configured; local bcrypt remains the fallback. */
@Injectable()
export class PasswordProviderService {
  constructor(
    private readonly config: ConfigService,
    private readonly firebaseAdmin: FirebaseAdminProviderService,
  ) {}

  private providers(): string[] {
    const configured = this.config.get<string>('auth.passwordProviders') ?? '';
    const providers = configured
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    return providers.length ? providers : ['firebase', 'local'];
  }

  async hash(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }

  /** Creates the Firebase identity when possible; local bcrypt is always stored as fallback. */
  async register(
    email: string,
    password: string,
  ): Promise<{ passwordHash: string; firebaseUid?: string }> {
    const firebaseUid = await this.firebaseAdmin.createVerifiedUser(email, password);
    return {
      passwordHash: await this.hash(password),
      ...(firebaseUid ? { firebaseUid } : {}),
    };
  }

  async verify(
    email: string,
    password: string,
    storedHash: string,
    boundUid?: string | null,
  ): Promise<PasswordCheckResult> {
    for (const provider of this.providers()) {
      if (provider === 'firebase') {
        if (!this.firebaseAdmin.isConfigured()) continue;
        const identity = await this.verifyFirebase(email, password);
        // A Firebase identity for a known email is only trusted when it is the
        // UID already bound to this local account and its email is verified.
        if (!identity?.emailVerified) continue;
        if (boundUid && identity.uid !== boundUid) continue;
        return { valid: true, firebaseUid: identity.uid };
      }
      if (provider === 'local' && (await bcrypt.compare(password, storedHash))) {
        return { valid: true };
      }
    }
    return { valid: false };
  }

  /** Mirrors reset passwords into Firebase when an Admin service account exists. */
  async setPassword(email: string, password: string, uid?: string | null): Promise<void> {
    await this.firebaseAdmin.setPassword(email, password, uid);
  }

  private async verifyFirebase(
    email: string,
    password: string,
  ): Promise<{ uid: string; emailVerified: boolean } | undefined> {
    const apiKey = this.config.get<string>('auth.firebaseWebApiKey');
    if (!apiKey) return undefined;

    try {
      const response = await fetch(
        `${FIREBASE_AUTH_BASE}:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, returnSecureToken: true }),
        },
      );
      if (!response.ok) return undefined;
      const body = (await response.json()) as {
        localId?: string;
        emailVerified?: boolean;
      };
      if (!body.localId || body.emailVerified !== true) return undefined;
      return { uid: body.localId, emailVerified: true };
    } catch {
      return undefined;
    }
  }
}
