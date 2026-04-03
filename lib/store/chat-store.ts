import { create } from 'zustand';
import { createClient } from '@/lib/supabase/client';
import { EncryptionService } from '@/lib/encryption';
import { ProfileService } from '@/lib/services/profile-service';

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  encrypted_content: string;
  nonce: string;
  status: 'sent' | 'delivered' | 'read';
  created_at: string;
  updated_at: string;
  
  // Decrypted content (client-side only)
  decryptedContent?: string;
  sender?: {
    id: string;
    username: string;
    avatar_url: string | null;
  };
}

export interface Conversation {
  id: string;
  participant_ids: string[];
  created_at: string;
  updated_at: string;
  last_message_at: string;
  
  // Extended properties (client-side)
  participants?: Array<{
    id: string;
    username: string;
    avatar_url: string | null;
    last_seen: string;
    isOnline?: boolean;
  }>;
  lastMessage?: Message;
  unreadCount?: number;
}

interface ChatState {
  // State
  conversations: Conversation[];
  activeConversation: Conversation | null;
  messages: Record<string, Message[]>; // conversationId -> messages
  onlineUsers: Set<string>;
  typingUsers: Record<string, boolean>; // userId -> isTyping
  
  // Loading states
  isLoadingConversations: boolean;
  isLoadingMessages: boolean;
  isSendingMessage: boolean;
  
  // Errors
  error: string | null;
  
  // Actions
  setConversations: (conversations: Conversation[]) => void;
  setActiveConversation: (conversation: Conversation | null) => void;
  setMessages: (conversationId: string, messages: Message[]) => void;
  addMessage: (conversationId: string, message: Message) => void;
  updateMessage: (conversationId: string, messageId: string, updates: Partial<Message>) => void;
  setOnlineUsers: (userIds: string[]) => void;
  setTypingUser: (userId: string, isTyping: boolean) => void;
  setLoading: (type: 'conversations' | 'messages' | 'sending', isLoading: boolean) => void;
  setError: (error: string | null) => void;
  
  // Operations
  loadConversations: () => Promise<void>;
  loadMessages: (conversationId: string) => Promise<void>;
  sendMessage: (content: string, recipientId?: string) => Promise<void>;
  createConversation: (participantIds: string[]) => Promise<Conversation>;
  markAsRead: (conversationId: string) => Promise<void>;
  searchUsers: (query: string) => Promise<any[]>;
}

export const useChatStore = create<ChatState>((set, get) => ({
  // Initial state
  conversations: [],
  activeConversation: null,
  messages: {},
  onlineUsers: new Set(),
  typingUsers: {},
  
  isLoadingConversations: false,
  isLoadingMessages: false,
  isSendingMessage: false,
  
  error: null,

  // State setters
  setConversations: (conversations) => set({ conversations }),
  setActiveConversation: (conversation) => set({ activeConversation: conversation }),
  setMessages: (conversationId, messages) => 
    set((state) => ({ 
      messages: { ...state.messages, [conversationId]: messages } 
    })),
  addMessage: (conversationId, message) =>
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: [...(state.messages[conversationId] || []), message]
      }
    })),
  updateMessage: (conversationId, messageId, updates) =>
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: (state.messages[conversationId] || []).map(msg =>
          msg.id === messageId ? { ...msg, ...updates } : msg
        )
      }
    })),
  setOnlineUsers: (userIds) => set({ onlineUsers: new Set(userIds) }),
  setTypingUser: (userId, isTyping) =>
    set((state) => ({
      typingUsers: { ...state.typingUsers, [userId]: isTyping }
    })),
  setLoading: (type, isLoading) => {
    switch (type) {
      case 'conversations':
        set({ isLoadingConversations: isLoading });
        break;
      case 'messages':
        set({ isLoadingMessages: isLoading });
        break;
      case 'sending':
        set({ isSendingMessage: isLoading });
        break;
    }
  },
  setError: (error) => set({ error }),

  // Load user's conversations
  loadConversations: async () => {
    const supabase = createClient();
    set({ isLoadingConversations: true, error: null });

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      // Fetch conversations
      const { data: conversations, error } = await supabase
        .from('conversations')
        .select('*')
        .contains('participant_ids', [user.id])
        .order('last_message_at', { ascending: false });

      if (error) throw error;

      // Enrich conversations with participant details
      const enrichedConversations = await Promise.all(
        (conversations || []).map(async (conv) => {
          const participants = await ProfileService.getUsersByIds(conv.participant_ids);
          
          // Get last message
          const { data: lastMessage } = await supabase
            .from('messages')
            .select('*')
            .eq('conversation_id', conv.id)
            .order('created_at', { ascending: false })
            .limit(1)
            .single();

          return {
            ...conv,
            participants: participants.map(p => ({
              id: p.id,
              username: p.username,
              avatar_url: p.avatar_url,
              last_seen: p.last_seen,
              isOnline: get().onlineUsers.has(p.id)
            })),
            lastMessage: lastMessage || undefined,
            unreadCount: 0 // Would calculate based on message_status
          };
        })
      );

      set({ 
        conversations: enrichedConversations,
        isLoadingConversations: false 
      });
    } catch (error: any) {
      set({ 
        isLoadingConversations: false, 
        error: error.message || 'Failed to load conversations' 
      });
    }
  },

  // Load messages for a conversation
  loadMessages: async (conversationId: string) => {
    const supabase = createClient();
    const { user } = (await supabase.auth.getUser()).data;
    
    if (!user) {
      set({ error: 'Not authenticated' });
      return;
    }

    set({ isLoadingMessages: true, error: null });

    try {
      // Fetch messages
      const { data: messages, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true });

      if (error) throw error;

      // Decrypt messages
      const decryptedMessages = await Promise.all(
        (messages || []).map(async (msg) => {
          try {
            // Get sender's public key
            const senderPublicKey = await ProfileService.getPublicKey(msg.sender_id);
            
            // Decrypt message
            const decryptedContent = await EncryptionService.decryptReceivedMessage(
              { encryptedContent: msg.encrypted_content, nonce: msg.nonce },
              msg.sender_id,
              user.id,
              senderPublicKey
            );

            // Get sender info
            const sender = await ProfileService.getUserById(msg.sender_id);

            return {
              ...msg,
              decryptedContent,
              sender: sender ? {
                id: sender.id,
                username: sender.username,
                avatar_url: sender.avatar_url
              } : undefined
            };
          } catch (decryptError) {
            // If decryption fails, show encrypted placeholder
            return {
              ...msg,
              decryptedContent: EncryptionService.getMissingKeyMessage(),
              sender: { id: msg.sender_id, username: 'Unknown', avatar_url: null }
            };
          }
        })
      );

      set((state) => ({
        messages: { ...state.messages, [conversationId]: decryptedMessages },
        isLoadingMessages: false
      }));

      // Mark messages as read
      await get().markAsRead(conversationId);
    } catch (error: any) {
      set({ 
        isLoadingMessages: false, 
        error: error.message || 'Failed to load messages' 
      });
    }
  },

  // Send a message
  sendMessage: async (content: string, targetRecipientId?: string) => {
    const supabase = createClient();
    const { user } = (await supabase.auth.getUser()).data;
    
    if (!user) {
      set({ error: 'Not authenticated' });
      return;
    }

    set({ isSendingMessage: true, error: null });

    try {
      let conversationId: string;
      const state = get();

      if (targetRecipientId) {
        // Create or get existing conversation
        const { data: conversation, error } = await supabase.rpc(
          'get_or_create_conversation',
          { user1_id: user.id, user2_id: targetRecipientId }
        );

        if (error) throw error;
        conversationId = conversation;
      } else if (state.activeConversation) {
        conversationId = state.activeConversation.id;
      } else {
        throw new Error('No active conversation or recipient specified');
      }

      // Get recipient(s) public key(s)
      const { data: conversation } = await supabase
        .from('conversations')
        .select('participant_ids')
        .eq('id', conversationId)
        .single();

      if (!conversation) throw new Error('Conversation not found');

      const recipientIds = conversation.participant_ids.filter((id: string) => id !== user.id);
      
      // For now, handle single recipient (1:1 chat)
      if (recipientIds.length !== 1) {
        throw new Error('Group chats not yet implemented');
      }

      const recipientId = recipientIds[0];
      const recipientPublicKey = await ProfileService.getPublicKey(recipientId);

      // Encrypt message
      const encryptedMessage = await EncryptionService.prepareMessage(
        content,
        recipientId,
        user.id,
        recipientPublicKey
      );

      // Send message to Supabase
      const { data: message, error } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender_id: user.id,
          encrypted_content: encryptedMessage.encryptedContent,
          nonce: encryptedMessage.nonce,
          status: 'sent'
        })
        .select()
        .single();

      if (error) throw error;

      // Add to local state (optimistic update)
      const newMessage: Message = {
        ...message,
        decryptedContent: content,
        sender: {
          id: user.id,
          username: user.user_metadata?.username || user.email?.split('@')[0] || 'User',
          avatar_url: user.user_metadata?.avatar_url || null
        }
      };

      get().addMessage(conversationId, newMessage);

      // Update conversation last message
      const updatedConversations = state.conversations.map(conv =>
        conv.id === conversationId
          ? { ...conv, last_message_at: new Date().toISOString(), lastMessage: newMessage }
          : conv
      );

      set({ 
        conversations: updatedConversations,
        isSendingMessage: false 
      });

    } catch (error: any) {
      set({ 
        isSendingMessage: false, 
        error: error.message || 'Failed to send message' 
      });
      throw error;
    }
  },

  // Create a new conversation
  createConversation: async (participantIds: string[]): Promise<Conversation> => {
    const supabase = createClient();
    const { user } = (await supabase.auth.getUser()).data;
    
    if (!user) {
      throw new Error('Not authenticated');
    }

    // Include current user in participants
    const allParticipants = [...new Set([user.id, ...participantIds])];

    const { data: conversation, error } = await supabase
      .from('conversations')
      .insert({
        participant_ids: allParticipants
      })
      .select()
      .single();

    if (error) throw error;

    // Enrich with participant details
    const participants = await ProfileService.getUsersByIds(allParticipants);
    const enrichedConversation: Conversation = {
      ...conversation,
      participants: participants.map(p => ({
        id: p.id,
        username: p.username,
        avatar_url: p.avatar_url,
        last_seen: p.last_seen,
        isOnline: get().onlineUsers.has(p.id)
      }))
    };

    // Add to local state
    set((state) => ({
      conversations: [enrichedConversation, ...state.conversations]
    }));

    return enrichedConversation;
  },

  // Mark messages as read
  markAsRead: async (conversationId: string) => {
    const supabase = createClient();
    const { user } = (await supabase.auth.getUser()).data;
    
    if (!user) return;

    try {
      await supabase.rpc('mark_messages_as_read', {
        conversation_id: conversationId,
        user_id: user.id
      });

      // Update local message status
      set((state) => ({
        messages: {
          ...state.messages,
          [conversationId]: (state.messages[conversationId] || []).map(msg =>
            msg.sender_id !== user.id ? { ...msg, status: 'read' } : msg
          )
        }
      }));
    } catch (error) {
      console.error('Failed to mark messages as read:', error);
    }
  },

  // Search for users
  searchUsers: async (query: string) => {
    if (!query.trim()) return [];

    try {
      const users = await ProfileService.searchUsers(query);
      return users;
    } catch (error) {
      console.error('Failed to search users:', error);
      return [];
    }
  },
}));