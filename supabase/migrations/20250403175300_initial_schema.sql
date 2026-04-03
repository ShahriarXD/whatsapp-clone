-- WhatsApp Clone - Initial Database Schema
-- Includes tables, indexes, RLS policies, and functions

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. profiles table
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username VARCHAR(50) UNIQUE NOT NULL,
  avatar_url TEXT,
  public_key TEXT NOT NULL,
  last_seen TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for profiles
CREATE INDEX idx_profiles_username ON profiles(username);
CREATE INDEX idx_profiles_last_seen ON profiles(last_seen);
CREATE INDEX idx_profiles_created_at ON profiles(created_at);

-- 2. conversations table
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_ids UUID[] NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_message_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for conversations
CREATE INDEX idx_conversations_participant_ids ON conversations USING GIN (participant_ids);
CREATE INDEX idx_conversations_last_message_at ON conversations(last_message_at);
CREATE INDEX idx_conversations_updated_at ON conversations(updated_at);

-- 3. messages table
CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  encrypted_content TEXT NOT NULL,
  nonce TEXT NOT NULL,
  status VARCHAR(20) DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'read')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for messages
CREATE INDEX idx_messages_conversation_id ON messages(conversation_id);
CREATE INDEX idx_messages_created_at ON messages(created_at);
CREATE INDEX idx_messages_sender_id ON messages(sender_id);
CREATE INDEX idx_messages_status ON messages(status);

-- 4. message_status table (for read receipts)
CREATE TABLE message_status (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  read_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(message_id, user_id)
);

-- Indexes for message_status
CREATE INDEX idx_message_status_message_id ON message_status(message_id);
CREATE INDEX idx_message_status_user_id ON message_status(user_id);
CREATE INDEX idx_message_status_read_at ON message_status(read_at);

-- ============================================
-- ROW LEVEL SECURITY POLICIES
-- ============================================

-- 1. profiles table policies
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- Users can view all profiles (for searching/adding contacts)
CREATE POLICY "Users can view all profiles" 
  ON profiles FOR SELECT 
  USING (true);

-- Users can only update their own profile
CREATE POLICY "Users can update own profile" 
  ON profiles FOR UPDATE 
  USING (auth.uid() = id);

-- Users can insert their own profile (triggered after signup)
CREATE POLICY "Users can insert own profile" 
  ON profiles FOR INSERT 
  WITH CHECK (auth.uid() = id);

-- 2. conversations table policies
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;

-- Users can only see conversations they are a participant in
CREATE POLICY "Users can view conversations they participate in" 
  ON conversations FOR SELECT 
  USING (auth.uid() = ANY(participant_ids));

-- Users can only create conversations where they are a participant
CREATE POLICY "Users can create conversations" 
  ON conversations FOR INSERT 
  WITH CHECK (auth.uid() = ANY(participant_ids));

-- Users can only update conversations they participate in
CREATE POLICY "Users can update conversations they participate in" 
  ON conversations FOR UPDATE 
  USING (auth.uid() = ANY(participant_ids));

-- 3. messages table policies
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

-- Users can only view messages in conversations they participate in
CREATE POLICY "Users can view messages in their conversations" 
  ON messages FOR SELECT 
  USING (
    EXISTS (
      SELECT 1 FROM conversations 
      WHERE conversations.id = messages.conversation_id 
      AND auth.uid() = ANY(conversations.participant_ids)
    )
  );

-- Users can only send messages to conversations they participate in
CREATE POLICY "Users can insert messages in their conversations" 
  ON messages FOR INSERT 
  WITH CHECK (
    auth.uid() = sender_id AND
    EXISTS (
      SELECT 1 FROM conversations 
      WHERE conversations.id = conversation_id 
      AND auth.uid() = ANY(conversations.participant_ids)
    )
  );

-- Users can only update their own messages (for status updates)
CREATE POLICY "Users can update own messages" 
  ON messages FOR UPDATE 
  USING (auth.uid() = sender_id);

-- 4. message_status table policies
ALTER TABLE message_status ENABLE ROW LEVEL SECURITY;

-- Users can only view status for messages in their conversations
CREATE POLICY "Users can view message status in their conversations" 
  ON message_status FOR SELECT 
  USING (
    EXISTS (
      SELECT 1 FROM messages m
      JOIN conversations c ON m.conversation_id = c.id
      WHERE m.id = message_status.message_id
      AND auth.uid() = ANY(c.participant_ids)
    )
  );

-- Users can only insert/update their own read status
CREATE POLICY "Users can manage own message status" 
  ON message_status FOR ALL 
  USING (auth.uid() = user_id);

-- ============================================
-- DATABASE FUNCTIONS AND TRIGGERS
-- ============================================

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

-- Apply triggers to all tables
CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_conversations_updated_at BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_messages_updated_at BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Function to update conversation's last_message_at
CREATE OR REPLACE FUNCTION update_conversation_last_message()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE conversations 
  SET last_message_at = NEW.created_at,
      updated_at = NOW()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_conversation_on_message AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION update_conversation_last_message();

-- Function to create profile for new users
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, username, public_key)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'username', split_part(NEW.email, '@', 1)),
    '' -- Empty public key initially, will be set during security setup
  );
  RETURN NEW;
END;
$$ language 'plpgsql';

-- Trigger to create profile on user signup
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- ============================================
-- HELPER FUNCTIONS
-- ============================================

-- Function to get or create a conversation between two users
CREATE OR REPLACE FUNCTION get_or_create_conversation(user1_id UUID, user2_id UUID)
RETURNS UUID AS $$
DECLARE
  conversation_id UUID;
BEGIN
  -- Try to find existing conversation
  SELECT id INTO conversation_id
  FROM conversations
  WHERE participant_ids @> ARRAY[user1_id, user2_id]
    AND array_length(participant_ids, 1) = 2
  LIMIT 1;

  -- If not found, create new conversation
  IF conversation_id IS NULL THEN
    INSERT INTO conversations (participant_ids)
    VALUES (ARRAY[user1_id, user2_id])
    RETURNING id INTO conversation_id;
  END IF;

  RETURN conversation_id;
END;
$$ language 'plpgsql';

-- Function to mark messages as read
CREATE OR REPLACE FUNCTION mark_messages_as_read(conversation_id UUID, user_id UUID)
RETURNS VOID AS $$
BEGIN
  -- Update message status
  INSERT INTO message_status (message_id, user_id, read_at)
  SELECT m.id, user_id, NOW()
  FROM messages m
  WHERE m.conversation_id = mark_messages_as_read.conversation_id
    AND m.sender_id != user_id
    AND NOT EXISTS (
      SELECT 1 FROM message_status ms 
      WHERE ms.message_id = m.id AND ms.user_id = mark_messages_as_read.user_id
    )
  ON CONFLICT (message_id, user_id) DO UPDATE
  SET read_at = NOW();

  -- Update message status to 'read'
  UPDATE messages
  SET status = 'read'
  WHERE conversation_id = mark_messages_as_read.conversation_id
    AND sender_id != user_id
    AND status != 'read';
END;
$$ language 'plpgsql';

-- ============================================
-- COMMENTS
-- ============================================

COMMENT ON TABLE profiles IS 'User profiles with public keys for encryption';
COMMENT ON COLUMN profiles.public_key IS 'Base64 encoded public key for E2EE. Private key stored only in browser IndexedDB.';
COMMENT ON COLUMN profiles.last_seen IS 'Last time user was active';

COMMENT ON TABLE conversations IS 'Chat conversations between users';
COMMENT ON COLUMN conversations.participant_ids IS 'Array of user IDs participating in this conversation';

COMMENT ON TABLE messages IS 'Encrypted messages with metadata';
COMMENT ON COLUMN messages.encrypted_content IS 'Base64 encoded encrypted message content';
COMMENT ON COLUMN messages.nonce IS 'Base64 encoded nonce used for encryption/decryption';
COMMENT ON COLUMN messages.status IS 'Message delivery status: sent, delivered, read';

COMMENT ON TABLE message_status IS 'Tracks which users have read which messages for read receipts';