import { KeyManager, KeyPair } from './keys';
import { MessageEncryptor, EncryptedMessage } from './encrypt';
import { KeyStorage } from './storage';

export { KeyManager, MessageEncryptor, KeyStorage };
export type { KeyPair, EncryptedMessage };

export class EncryptionService {
  // Generate and store new key pair for user
  static async setupUserEncryption(userId: string): Promise<{
    publicKey: string;
    keyPairGenerated: boolean;
  }> {
    // Check if IndexedDB is supported
    if (!KeyStorage.isSupported()) {
      throw new Error('IndexedDB is not supported in this browser. Encryption cannot be set up.');
    }

    // Check if user already has keys
    const hasExistingKey = await KeyStorage.hasPrivateKey(userId);
    
    if (hasExistingKey) {
      // User already has keys, retrieve public key would be fetched from server
      throw new Error('User already has encryption keys. Please sign out and sign in again to regenerate.');
    }
    
    // Generate new key pair
    const keyPair = KeyManager.generateKeyPair();
    
    // Validate keys
    if (!KeyManager.isValidPublicKey(keyPair.publicKey) || !KeyManager.isValidPrivateKey(keyPair.privateKey)) {
      throw new Error('Generated keys are invalid. Please try again.');
    }
    
    // Store private key locally
    await KeyStorage.storePrivateKey(userId, keyPair.privateKey);
    
    // Also cache the public key locally for self-reference
    await KeyStorage.cachePublicKey(userId, keyPair.publicKey);
    
    return {
      publicKey: keyPair.publicKey,
      keyPairGenerated: true
    };
  }

  // Get user's public key (from cache or generate new)
  static async getUserPublicKey(userId: string): Promise<string> {
    const cached = await KeyStorage.getCachedPublicKey(userId);
    if (cached) {
      return cached;
    }
    
    // If not cached, we would need to fetch from server
    // For now, throw error - the public key should be fetched from Supabase
    throw new Error('Public key not found in cache. Please fetch from server.');
  }

  // Encrypt and prepare message for sending
  static async prepareMessage(
    message: string,
    recipientUserId: string,
    senderUserId: string,
    recipientPublicKey: string // Fetched from server
  ): Promise<EncryptedMessage> {
    // Validate message
    if (!message || message.trim().length === 0) {
      throw new Error('Message cannot be empty');
    }

    if (message.length > 10000) {
      throw new Error('Message is too long (max 10,000 characters)');
    }

    // Get sender's private key from storage
    const senderPrivateKey = await KeyStorage.getPrivateKey(senderUserId);
    
    if (!senderPrivateKey) {
      throw new Error('Sender private key not found. Please set up encryption first.');
    }

    // Validate recipient's public key
    if (!KeyManager.isValidPublicKey(recipientPublicKey)) {
      throw new Error('Recipient public key is invalid');
    }

    // Cache recipient's public key for future use
    await KeyStorage.cachePublicKey(recipientUserId, recipientPublicKey);
    
    // Encrypt the message
    return MessageEncryptor.encryptMessage(
      message,
      recipientPublicKey,
      senderPrivateKey
    );
  }

  // Decrypt received message
  static async decryptReceivedMessage(
    encryptedMessage: EncryptedMessage,
    senderUserId: string,
    recipientUserId: string,
    senderPublicKey: string // Fetched from server
  ): Promise<string> {
    // Validate encrypted message
    if (!MessageEncryptor.isValidEncryptedMessage(encryptedMessage)) {
      throw new Error('Invalid encrypted message format');
    }

    // Get recipient's private key from storage
    const recipientPrivateKey = await KeyStorage.getPrivateKey(recipientUserId);
    
    if (!recipientPrivateKey) {
      throw new Error('Private key not found. Cannot decrypt message.');
    }

    // Validate sender's public key
    if (!KeyManager.isValidPublicKey(senderPublicKey)) {
      throw new Error('Sender public key is invalid');
    }

    // Cache sender's public key for future use
    await KeyStorage.cachePublicKey(senderUserId, senderPublicKey);
    
    try {
      // Decrypt the message
      return MessageEncryptor.decryptMessage(
        encryptedMessage,
        senderPublicKey,
        recipientPrivateKey
      );
    } catch (error) {
      console.error('Decryption error:', error);
      throw new Error('Failed to decrypt message. The message may be corrupted or the key is incorrect.');
    }
  }

  // Handle missing private key scenario
  static getMissingKeyMessage(): string {
    return '🔒 Message Encrypted - Private Key Missing';
  }

  // Get encryption status for user
  static async getEncryptionStatus(userId: string): Promise<{
    hasPrivateKey: boolean;
    isSupported: boolean;
    fingerprint?: string;
  }> {
    const isSupported = KeyStorage.isSupported();
    
    if (!isSupported) {
      return { hasPrivateKey: false, isSupported: false };
    }

    const hasPrivateKey = await KeyStorage.hasPrivateKey(userId);
    
    if (!hasPrivateKey) {
      return { hasPrivateKey: false, isSupported: true };
    }

    // Try to get public key to generate fingerprint
    try {
      const publicKey = await this.getUserPublicKey(userId);
      const fingerprint = KeyManager.generateFingerprint(publicKey);
      return { hasPrivateKey: true, isSupported: true, fingerprint };
    } catch {
      return { hasPrivateKey: true, isSupported: true };
    }
  }

  // Backup private key (export for user to save securely)
  static async exportPrivateKey(userId: string): Promise<string> {
    const privateKey = await KeyStorage.getPrivateKey(userId);
    
    if (!privateKey) {
      throw new Error('No private key found to export');
    }

    // In a real app, you might want to encrypt this backup with a user-provided password
    return privateKey;
  }

  // Restore private key from backup
  static async importPrivateKey(userId: string, privateKey: string): Promise<void> {
    // Validate the private key
    if (!KeyManager.isValidPrivateKey(privateKey)) {
      throw new Error('Invalid private key format');
    }

    // Store the imported key
    await KeyStorage.storePrivateKey(userId, privateKey);
  }

  // Clear all encryption data (for logout or account deletion)
  static async clearUserEncryption(userId: string): Promise<void> {
    await KeyStorage.deletePrivateKey(userId);
    // Note: We keep cached public keys for other users as they're not sensitive
  }
}