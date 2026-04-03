import { createClient } from '@/lib/supabase/client';
import { EncryptionService } from '@/lib/encryption';

export interface UserProfile {
  id: string;
  username: string;
  avatar_url: string | null;
  public_key: string;
  last_seen: string;
  created_at: string;
  updated_at: string;
}

export interface ProfileUpdate {
  username?: string;
  avatar_url?: string;
  public_key?: string;
}

export class ProfileService {
  private static supabase = createClient();

  // Get current user's profile
  static async getCurrentProfile(): Promise<UserProfile | null> {
    const { data: { user } } = await this.supabase.auth.getUser();
    
    if (!user) {
      return null;
    }

    const { data, error } = await this.supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single();

    if (error) {
      console.error('Error fetching profile:', error);
      return null;
    }

    return data as UserProfile;
  }

  // Update current user's profile
  static async updateProfile(updates: ProfileUpdate): Promise<UserProfile> {
    const { data: { user } } = await this.supabase.auth.getUser();
    
    if (!user) {
      throw new Error('User not authenticated');
    }

    const { data, error } = await this.supabase
      .from('profiles')
      .update(updates)
      .eq('id', user.id)
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to update profile: ${error.message}`);
    }

    return data as UserProfile;
  }

  // Get user's public key
  static async getPublicKey(userId: string): Promise<string> {
    const { data, error } = await this.supabase
      .from('profiles')
      .select('public_key')
      .eq('id', userId)
      .single();

    if (error) {
      throw new Error(`Failed to get public key: ${error.message}`);
    }

    if (!data.public_key) {
      throw new Error('User has not set up encryption yet');
    }

    return data.public_key;
  }

  // Set user's public key (after key generation)
  static async setPublicKey(publicKey: string): Promise<void> {
    const { data: { user } } = await this.supabase.auth.getUser();
    
    if (!user) {
      throw new Error('User not authenticated');
    }

    const { error } = await this.supabase
      .from('profiles')
      .update({ public_key: publicKey })
      .eq('id', user.id);

    if (error) {
      throw new Error(`Failed to set public key: ${error.message}`);
    }
  }

  // Search for users by username
  static async searchUsers(query: string, limit: number = 10): Promise<UserProfile[]> {
    const { data, error } = await this.supabase
      .from('profiles')
      .select('*')
      .ilike('username', `%${query}%`)
      .limit(limit);

    if (error) {
      console.error('Error searching users:', error);
      return [];
    }

    return data as UserProfile[];
  }

  // Get user by ID
  static async getUserById(userId: string): Promise<UserProfile | null> {
    const { data, error } = await this.supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) {
      console.error('Error fetching user:', error);
      return null;
    }

    return data as UserProfile;
  }

  // Get multiple users by IDs
  static async getUsersByIds(userIds: string[]): Promise<UserProfile[]> {
    if (userIds.length === 0) {
      return [];
    }

    const { data, error } = await this.supabase
      .from('profiles')
      .select('*')
      .in('id', userIds);

    if (error) {
      console.error('Error fetching users:', error);
      return [];
    }

    return data as UserProfile[];
  }

  // Update last seen timestamp
  static async updateLastSeen(): Promise<void> {
    const { data: { user } } = await this.supabase.auth.getUser();
    
    if (!user) {
      return;
    }

    await this.supabase
      .from('profiles')
      .update({ last_seen: new Date().toISOString() })
      .eq('id', user.id);
  }

  // Setup encryption for new user
  static async setupEncryption(): Promise<{
    publicKey: string;
    fingerprint: string;
  }> {
    const { data: { user } } = await this.supabase.auth.getUser();
    
    if (!user) {
      throw new Error('User not authenticated');
    }

    // Check if user already has encryption
    const profile = await this.getCurrentProfile();
    if (profile?.public_key) {
      throw new Error('Encryption already set up for this user');
    }

    // Generate and store encryption keys
    const { publicKey } = await EncryptionService.setupUserEncryption(user.id);
    
    // Store public key in database
    await this.setPublicKey(publicKey);

    // Get fingerprint for verification
    const fingerprint = EncryptionService.getMissingKeyMessage(); // This should be actual fingerprint

    return {
      publicKey,
      fingerprint: 'Key setup complete' // In real app, use actual fingerprint
    };
  }

  // Get encryption status
  static async getEncryptionStatus(): Promise<{
    hasPublicKey: boolean;
    hasPrivateKey: boolean;
    isSetupComplete: boolean;
  }> {
    const { data: { user } } = await this.supabase.auth.getUser();
    
    if (!user) {
      return { hasPublicKey: false, hasPrivateKey: false, isSetupComplete: false };
    }

    const profile = await this.getCurrentProfile();
    const encryptionStatus = await EncryptionService.getEncryptionStatus(user.id);

    return {
      hasPublicKey: !!profile?.public_key,
      hasPrivateKey: encryptionStatus.hasPrivateKey,
      isSetupComplete: !!profile?.public_key && encryptionStatus.hasPrivateKey,
    };
  }

  // Get online users (users active in last 5 minutes)
  static async getOnlineUsers(): Promise<UserProfile[]> {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    const { data, error } = await this.supabase
      .from('profiles')
      .select('*')
      .gte('last_seen', fiveMinutesAgo)
      .order('last_seen', { ascending: false });

    if (error) {
      console.error('Error fetching online users:', error);
      return [];
    }

    return data as UserProfile[];
  }
}