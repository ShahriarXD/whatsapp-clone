import nacl from 'tweetnacl';
import { encodeBase64, decodeBase64 } from 'tweetnacl-util';

export interface EncryptedMessage {
  encryptedContent: string; // Base64 encoded
  nonce: string;           // Base64 encoded
}

export class MessageEncryptor {
  // Encrypt a message for a recipient
  static encryptMessage(
    message: string,
    recipientPublicKey: string,
    senderPrivateKey: string
  ): EncryptedMessage {
    // Convert keys to bytes
    const recipientPublicKeyBytes = decodeBase64(recipientPublicKey);
    const senderPrivateKeyBytes = decodeBase64(senderPrivateKey);
    
    // Generate random nonce
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    
    // Convert message to bytes
    const messageBytes = new TextEncoder().encode(message);
    
    // Encrypt the message
    const encryptedBytes = nacl.box(
      messageBytes,
      nonce,
      recipientPublicKeyBytes,
      senderPrivateKeyBytes
    );
    
    // Handle encryption failure
    if (!encryptedBytes) {
      throw new Error('Encryption failed');
    }
    
    return {
      encryptedContent: encodeBase64(encryptedBytes),
      nonce: encodeBase64(nonce)
    };
  }

  // Decrypt a message received from a sender
  static decryptMessage(
    encryptedMessage: EncryptedMessage,
    senderPublicKey: string,
    recipientPrivateKey: string
  ): string {
    // Convert keys to bytes
    const senderPublicKeyBytes = decodeBase64(senderPublicKey);
    const recipientPrivateKeyBytes = decodeBase64(recipientPrivateKey);
    
    // Convert encrypted data to bytes
    const encryptedBytes = decodeBase64(encryptedMessage.encryptedContent);
    const nonceBytes = decodeBase64(encryptedMessage.nonce);
    
    // Decrypt the message
    const decryptedBytes = nacl.box.open(
      encryptedBytes,
      nonceBytes,
      senderPublicKeyBytes,
      recipientPrivateKeyBytes
    );
    
    // Handle decryption failure
    if (!decryptedBytes) {
      throw new Error('Decryption failed - invalid key or corrupted message');
    }
    
    // Convert bytes back to string
    return new TextDecoder().decode(decryptedBytes);
  }

  // Encrypt a message for multiple recipients (for group chats)
  static encryptMessageForMultiple(
    message: string,
    recipientPublicKeys: string[],
    senderPrivateKey: string
  ): Record<string, EncryptedMessage> {
    const results: Record<string, EncryptedMessage> = {};
    
    for (const publicKey of recipientPublicKeys) {
      results[publicKey] = this.encryptMessage(
        message,
        publicKey,
        senderPrivateKey
      );
    }
    
    return results;
  }

  // Validate encrypted message structure
  static isValidEncryptedMessage(message: any): message is EncryptedMessage {
    return (
      message &&
      typeof message === 'object' &&
      typeof message.encryptedContent === 'string' &&
      typeof message.nonce === 'string' &&
      message.encryptedContent.length > 0 &&
      message.nonce.length > 0
    );
  }
}