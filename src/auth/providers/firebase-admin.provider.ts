import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const APP_NAME = 'dukaanhub-admin';

export type FirebaseIdentity = {
  uid: string;
  emailVerified: boolean;
  phoneNumber?: string;
};

/** Firebase Admin operations use a service account supplied through configuration. */
@Injectable()
export class FirebaseAdminProviderService {
  private readonly logger = new Logger(FirebaseAdminProviderService.name);

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.app());
  }

  /** Creates a verified Firebase identity; the app already verified the email. */
  async createVerifiedUser(email: string, password: string): Promise<string | undefined> {
    const app = this.app();
    if (!app) return undefined;
    try {
      const user = await getAuth(app).createUser({
        email,
        password,
        emailVerified: true,
      });
      return user.uid;
    } catch (error) {
      this.logger.warn(`Firebase createUser failed: ${this.describe(error)}`);
      return undefined;
    }
  }

  /** Mirrors a password reset into the bound Firebase identity. */
  async setPassword(email: string, password: string, uid?: string | null): Promise<void> {
    const app = this.app();
    if (!app) return;

    const auth = getAuth(app);
    let targetUid = uid ?? undefined;
    if (!targetUid) {
      try {
        targetUid = (await auth.getUserByEmail(email)).uid;
      } catch {
        // No Firebase identity exists yet; create one so both stores stay in sync.
        targetUid = await this.createVerifiedUser(email, password);
        return;
      }
    }
    if (!targetUid) return;
    await auth.updateUser(targetUid, { password });
  }

  /** Verifies the ID token returned by a real Firebase phone sign-in. */
  async verifyIdToken(idToken: string): Promise<FirebaseIdentity | undefined> {
    const app = this.app();
    if (!app) return undefined;
    try {
      const decoded = await getAuth(app).verifyIdToken(idToken, true);
      return {
        uid: decoded.uid,
        emailVerified: Boolean(decoded.email_verified),
        ...(decoded.phone_number ? { phoneNumber: decoded.phone_number } : {}),
      };
    } catch {
      return undefined;
    }
  }

  private app(): App | null {
    const existing = getApps().find((item) => item.name === APP_NAME);
    if (existing) return existing;

    const raw = this.config.get<string>('auth.firebaseServiceAccountJson');
    if (!raw?.trim()) return null;
    try {
      const serviceAccount = JSON.parse(raw) as ServiceAccount;
      return initializeApp({ credential: cert(serviceAccount) }, APP_NAME);
    } catch {
      this.logger.warn('Firebase admin credentials are invalid; Firebase features are disabled');
      return null;
    }
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
