import { createClient } from '@/lib/supabase/client';
import { useChatStore } from '@/lib/store/chat-store';
import { ProfileService } from '@/lib/services/profile-service';
import { EncryptionService } from '@/lib/encryption';

export class RealtimeService {
  private static supabase = createClient();
  private static subscriptions: Map<string, any> = new Map();
  private static presenceChannel: any = null;
  private static messageChannel: any = null;

  // Subscribe to user's conversations for real-time updates
  static async subscribeToConversations(userId: string) {
    try {
      // Subscribe to new messages in user's conversations
      const channel = this.supabase
        .channel('conversations')
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `conversation_id=in.(${await this.getUserConversationIds(userId)})`
          },
          async (payload) => {
            await this.handleNewMessage(payload.new);
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'messages',
            filter: `conversation_id=in.(${await this.getUserConversationIds(userId)})`
          },
          async (payload) => {
            await this.handleMessageUpdate(payload.new);
          }
        )
        .subscribe();

      this.messageChannel = channel;
      console.log('Subscribed to conversations real-time updates');
    } catch (error) {
      console.error('Failed to subscribe to conversations:', error);
    }
  }

  // Subscribe to presence for online status
  static async subscribeToPresence(userId: string) {
    try {
      const channel = this.supabase.channel('online-users', {
        config: {
          presence: {
            key: userId
          }
        }
      });

      // Track presence state
      channel
        .on('presence', { event: 'sync' }, () => {
          const state = channel.presenceState();
          const onlineUserIds = Object.keys(state);
          
          // Update online users in chat store
          useChatStore.getState().setOnlineUsers(onlineUserIds);
          
          // Update conversations with online status
          this.updateConversationsOnlineStatus(onlineUserIds);
        })
        .on('presence', { event: 'join' }, ({ key }) => {
          console.log('User joined:', key);
        })
        .on('presence', { event: 'leave' }, ({ key }) => {
          console.log('User left:', key);
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            await channel.track({
              online_at: new Date().toISOString(),
              user_id: userId
            });
          }
        });

      this.presenceChannel = channel;
      console.log('Subscribed to presence channel');
    } catch (error) {
      console.error('Failed to subscribe to presence:', error);
    }
  }

  // Unsubscribe from all real-time channels
  static unsubscribeAll() {
    if (this.messageChannel) {
      this.supabase.removeChannel(this.messageChannel);
      this.messageChannel = null;
    }

    if (this.presenceChannel) {
      this.supabase.removeChannel(this.presenceChannel);
      this.presenceChannel = null;
    }

    this.subscriptions.clear();
    console.log('Unsubscribed from all real-time channels');
  }

  // Send typing indicator
  static async sendTypingIndicator(conversationId: string, userId: string, isTyping: boolean) {
    try {
      const channel = this.supabase.channel(`typing:${conversationId}`);
      
      await channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          channel.send({
            type: 'broadcast',
            event: 'typing',
            payload: {
              userId,
              isTyping,
              timestamp: new Date().toISOString()
            }
          });
        }
      });
    } catch (error) {
      console.error('Failed to send typing indicator:', error);
    }
  }

  // Subscribe to typing indicators in a conversation
  static async subscribeToTyping(conversationId: string) {
    try {
      const channel = this.supabase.channel(`typing:${conversationId}`);
      
      channel
        .on('broadcast', { event: 'typing' }, ({ payload }) => {
          const { userId, isTyping } = payload;
          
          // Update typing status in chat store
          useChatStore.getState().setTypingUser(userId, isTyping);
        })
        .subscribe();

      this.subscriptions.set(`typing:${conversationId}`, channel);
    } catch (error) {
      console.error('Failed to subscribe to typing indicators:', error);
    }
  }

  // Private helper methods

  private static async getUserConversationIds(userId: string): Promise<string> {
    const { data: conversations, error } = await this.supabase
      .from('conversations')
      .select('id')
      .contains('participant_ids', [userId]);

    if (error || !conversations) {
      console.error('Failed to get user conversations:', error);
      return '';
    }

    return conversations.map(c => c.id).join(',');
  }

  private static async handleNewMessage(message: any) {
    const chatStore = useChatStore.getState();
    const { user } = (await this.supabase.auth.getUser()).data;

    if (!user) return;

    try {
      // Get sender's public key
      const senderPublicKey = await ProfileService.getPublicKey(message.sender_id);
      
      // Decrypt message
      const decryptedContent = await EncryptionService.decryptReceivedMessage(
        { encryptedContent: message.encrypted_content, nonce: message.nonce },
        message.sender_id,
        user.id,
        senderPublicKey
      );

      // Get sender info
      const sender = await ProfileService.getUserById(message.sender_id);

      const enrichedMessage = {
        ...message,
        decryptedContent,
        sender: sender ? {
          id: sender.id,
          username: sender.username,
          avatar_url: sender.avatar_url
        } : undefined
      };

      // Add message to store
      chatStore.addMessage(message.conversation_id, enrichedMessage);

      // Update conversation's last message
      const updatedConversations = chatStore.conversations.map(conv =>
        conv.id === message.conversation_id
          ? { ...conv, last_message_at: message.created_at, lastMessage: enrichedMessage }
          : conv
      );

      chatStore.setConversations(updatedConversations);

      // If this is the active conversation, mark as read
      if (chatStore.activeConversation?.id === message.conversation_id) {
        await this.markMessageAsRead(message.id, user.id);
      }

    } catch (error) {
      console.error('Failed to handle new message:', error);
      
      // Add message with encrypted placeholder
      const placeholderMessage = {
        ...message,
        decryptedContent: EncryptionService.getMissingKeyMessage(),
        sender: { id: message.sender_id, username: 'Unknown', avatar_url: null }
      };

      chatStore.addMessage(message.conversation_id, placeholderMessage);
    }
  }

  private static async handleMessageUpdate(message: any) {
    const chatStore = useChatStore.getState();
    
    // Update message in store
    chatStore.updateMessage(
      message.conversation_id,
      message.id,
      { status: message.status }
    );
  }

  private static async updateConversationsOnlineStatus(onlineUserIds: string[]) {
    const chatStore = useChatStore.getState();
    
    const updatedConversations = chatStore.conversations.map(conv => ({
      ...conv,
      participants: conv.participants?.map(p => ({
        ...p,
        isOnline: onlineUserIds.includes(p.id)
      }))
    }));

    chatStore.setConversations(updatedConversations);
  }

  private static async markMessageAsRead(messageId: string, userId: string) {
    try {
      await this.supabase
        .from('message_status')
        .upsert({
          message_id: messageId,
          user_id: userId,
          read_at: new Date().toISOString()
        });

      // Update message status in database
      await this.supabase
        .from('messages')
        .update({ status: 'read' })
        .eq('id', messageId);
    } catch (error) {
      console.error('Failed to mark message as read:', error);
    }
  }

  // Subscribe to a specific conversation for real-time updates
  static async subscribeToConversation(conversationId: string) {
    try {
      const channel = this.supabase
        .channel(`conversation:${conversationId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'messages',
            filter: `conversation_id=eq.${conversationId}`
          },
          async (payload) => {
            if (payload.eventType === 'INSERT') {
              await this.handleNewMessage(payload.new);
            } else if (payload.eventType === 'UPDATE') {
              await this.handleMessageUpdate(payload.new);
            }
          }
        )
        .subscribe();

      this.subscriptions.set(`conversation:${conversationId}`, channel);
      console.log(`Subscribed to conversation ${conversationId}`);
    } catch (error) {
      console.error(`Failed to subscribe to conversation ${conversationId}:`, error);
    }
  }

  // Unsubscribe from a specific conversation
  static unsubscribeFromConversation(conversationId: string) {
    const key = `conversation:${conversationId}`;
    const channel = this.subscriptions.get(key);
    
    if (channel) {
      this.supabase.removeChannel(channel);
      this.subscriptions.delete(key);
      console.log(`Unsubscribed from conversation ${conversationId}`);
    }
  }

  // Initialize real-time subscriptions for a user
  static async initialize(userId: string) {
    try {
      // Subscribe to presence
      await this.subscribeToPresence(userId);
      
      // Subscribe to conversations
      await this.subscribeToConversations(userId);
      
      console.log('Real-time service initialized');
    } catch (error) {
      console.error('Failed to initialize real-time service:', error);
    }
  }

  // Cleanup real-time subscriptions
  static cleanup() {
    this.unsubscribeAll();
    console.log('Real-time service cleaned up');
  }
}