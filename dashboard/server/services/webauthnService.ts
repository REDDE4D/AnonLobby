// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * WebAuthn/Passkey Service
 * Handles passkey registration and authentication using @simplewebauthn/server
 */

import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
  AuthenticatorTransport,
} from '@simplewebauthn/server';
import { config } from '../config.js';
import { WebAuthnCredentialModel, AdminMfaModel } from '../db/models.js';

// ============================================================================
// Configuration
// ============================================================================

function getRpId(): string {
  return config.webauthnRpId;
}

function getRpName(): string {
  return config.webauthnRpName;
}

function getOrigin(): string {
  return config.webauthnOrigin;
}

// ============================================================================
// Challenge Store (in-memory, short-lived)
// ============================================================================

const challengeStore = new Map<string, { challenge: string; expiresAt: number }>();

// Cleanup expired challenges every minute
setInterval(() => {
  const now = Date.now();
  for (const [key, data] of challengeStore) {
    if (data.expiresAt < now) challengeStore.delete(key);
  }
}, 60000);

function storeChallenge(key: string, challenge: string): void {
  challengeStore.set(key, { challenge, expiresAt: Date.now() + 5 * 60 * 1000 }); // 5 min
}

function consumeChallenge(key: string): string | null {
  const data = challengeStore.get(key);
  if (!data || data.expiresAt < Date.now()) {
    challengeStore.delete(key);
    return null;
  }
  challengeStore.delete(key);
  return data.challenge;
}

// ============================================================================
// Registration
// ============================================================================

/**
 * Generate registration options for a new passkey
 */
export async function getRegistrationOptions(telegramId: number, username: string) {
  // Get existing credentials to exclude
  const existingCredentials = await WebAuthnCredentialModel.find({ telegramId }).lean();

  const options = await generateRegistrationOptions({
    rpName: getRpName(),
    rpID: getRpId(),
    userName: username,
    attestationType: 'none',
    excludeCredentials: existingCredentials.map(cred => ({
      id: cred._id,
      transports: cred.transports as AuthenticatorTransport[],
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
  });

  // Store challenge for verification
  storeChallenge(`reg:${telegramId}`, options.challenge);

  return options;
}

/**
 * Verify registration response and save credential
 */
export async function completeRegistration(
  telegramId: number,
  response: RegistrationResponseJSON,
  friendlyName: string,
) {
  const expectedChallenge = consumeChallenge(`reg:${telegramId}`);
  if (!expectedChallenge) {
    return { verified: false, error: 'Registration challenge expired. Please try again.' };
  }

  try {
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: getOrigin(),
      expectedRPID: getRpId(),
    });

    if (!verification.verified || !verification.registrationInfo) {
      return { verified: false, error: 'Verification failed' };
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

    // Save credential to database
    await WebAuthnCredentialModel.create({
      _id: credential.id,
      telegramId,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      transports: credential.transports || [],
      friendlyName: friendlyName || 'Passkey',
      createdAt: Date.now(),
    });

    // Enable WebAuthn on the MFA record
    const now = Date.now();
    await AdminMfaModel.findOneAndUpdate(
      { _id: telegramId },
      { $set: { webauthnEnabled: true, updatedAt: now }, $setOnInsert: { createdAt: now, totpEnabled: false } },
      { upsert: true },
    );

    return { verified: true };
  } catch (error: any) {
    console.error('[WebAuthn] Registration verification error:', error);
    return { verified: false, error: error.message || 'Verification failed' };
  }
}

// ============================================================================
// Authentication
// ============================================================================

/**
 * Generate authentication options for passkey login
 */
export async function getAuthenticationOptions(telegramId: number) {
  const userCredentials = await WebAuthnCredentialModel.find({ telegramId }).lean();

  if (userCredentials.length === 0) {
    return null; // No passkeys registered
  }

  const options = await generateAuthenticationOptions({
    rpID: getRpId(),
    allowCredentials: userCredentials.map(cred => ({
      id: cred._id,
      transports: cred.transports as AuthenticatorTransport[],
    })),
  });

  // Store challenge for verification
  storeChallenge(`auth:${telegramId}`, options.challenge);

  return options;
}

/**
 * Verify authentication response
 */
export async function completeAuthentication(
  telegramId: number,
  response: AuthenticationResponseJSON,
) {
  const expectedChallenge = consumeChallenge(`auth:${telegramId}`);
  if (!expectedChallenge) {
    return { verified: false, error: 'Authentication challenge expired. Please try again.' };
  }

  // Find the credential being used
  const credential = await WebAuthnCredentialModel.findById(response.id).lean();
  if (!credential || credential.telegramId !== telegramId) {
    return { verified: false, error: 'Unknown credential' };
  }

  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: getOrigin(),
      expectedRPID: getRpId(),
      credential: {
        id: credential._id,
        publicKey: Buffer.from(credential.publicKey, 'base64url'),
        counter: credential.counter,
        transports: credential.transports as AuthenticatorTransport[],
      },
    });

    if (!verification.verified) {
      return { verified: false, error: 'Authentication failed' };
    }

    // Update counter and last used time
    await WebAuthnCredentialModel.updateOne(
      { _id: credential._id },
      { $set: { counter: verification.authenticationInfo.newCounter, lastUsedAt: Date.now() } },
    );

    return { verified: true };
  } catch (error: any) {
    console.error('[WebAuthn] Authentication verification error:', error);
    return { verified: false, error: error.message || 'Authentication failed' };
  }
}

// ============================================================================
// Credential Management
// ============================================================================

/**
 * List all credentials for a user
 */
export async function getCredentials(telegramId: number) {
  return WebAuthnCredentialModel.find(
    { telegramId },
    { publicKey: 0 }, // Don't expose public key in list
  ).lean();
}

/**
 * Delete a credential
 */
export async function deleteCredential(telegramId: number, credentialId: string) {
  const result = await WebAuthnCredentialModel.deleteOne({ _id: credentialId, telegramId });
  if (result.deletedCount === 0) return false;

  // Check if any credentials remain
  const remaining = await WebAuthnCredentialModel.countDocuments({ telegramId });
  if (remaining === 0) {
    await AdminMfaModel.updateOne(
      { _id: telegramId },
      { $set: { webauthnEnabled: false, updatedAt: Date.now() } },
    );
  }

  return true;
}

/**
 * Rename a credential
 */
export async function renameCredential(telegramId: number, credentialId: string, name: string) {
  const result = await WebAuthnCredentialModel.updateOne(
    { _id: credentialId, telegramId },
    { $set: { friendlyName: name } },
  );
  return result.modifiedCount > 0;
}

/**
 * Check if WebAuthn is enabled for a user
 */
export async function isWebAuthnEnabled(telegramId: number): Promise<boolean> {
  const mfa = await AdminMfaModel.findById(telegramId, { webauthnEnabled: 1 }).lean();
  return mfa?.webauthnEnabled === true;
}
