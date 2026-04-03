import nacl from 'tweetnacl';
import { encodeBase64, decodeBase64 } from 'tweetnacl-util';

export interface KeyPair {
  publicKey: string;  // Base64 encoded
  privateKey: string; // Base64 encoded
}

export class KeyManager {
  // Generate new key pair
  static generateKeyPair(): KeyPair {
    const keyPair = nacl.box.keyPair();
    return {
      publicKey: encodeBase64(keyPair.publicKey),
      privateKey: encodeBase64(keyPair.secretKey)
    };
  }

  // Validate key format
  static isValidPublicKey(key: string): boolean {
    try {
      const decoded = decodeBase64(key);
      return decoded.length === nacl.box.publicKeyLength;
    } catch {
      return false;
    }
  }

  // Validate private key format
  static isValidPrivateKey(key: string): boolean {
    try {
      const decoded = decodeBase64(key);
      return decoded.length === nacl.box.secretKeyLength;
    } catch {
      return false;
    }
  }

  // Get key bytes from Base64 strings
  static getPublicKeyBytes(publicKey: string): Uint8Array {
    return decodeBase64(publicKey);
  }

  static getPrivateKeyBytes(privateKey: string): Uint8Array {
    return decodeBase64(privateKey);
  }

  // Generate key fingerprint (short hash for verification)
  static generateFingerprint(publicKey: string): string {
    const bytes = decodeBase64(publicKey);
    // Simple fingerprint: first 8 bytes as hex
    return Array.from(bytes.slice(0, 8))
      .map(b => b.toString(16).padStart(2, '0'))
      .join(':')
      .toUpperCase();
  }
}