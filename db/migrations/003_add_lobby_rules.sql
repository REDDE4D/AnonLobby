-- Add lobby rules table for modular rules system
CREATE TABLE IF NOT EXISTS lobby_rules (
  id SERIAL PRIMARY KEY,
  rule_number INTEGER NOT NULL,
  icon TEXT NOT NULL DEFAULT '📌',
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Create indexes
CREATE INDEX IF NOT EXISTS idx_lobby_rules_active ON lobby_rules(is_active);
CREATE INDEX IF NOT EXISTS idx_lobby_rules_number ON lobby_rules(rule_number);

-- Insert default rules
INSERT INTO lobby_rules (rule_number, icon, title, description) VALUES
(1, '🤝', 'Be Respectful', 'No harassment, hate speech, or personal attacks'),
(2, '🚫', 'No Spam', 'Quality over quantity'),
(3, '📊', 'Meet Quotas', 'Stay active to remain in the lobby'),
(4, '✅', 'Appropriate Content', 'No illegal or explicit content'),
(5, '🔒', 'No Doxxing', 'Respect everyone''s anonymity')
ON CONFLICT DO NOTHING;
