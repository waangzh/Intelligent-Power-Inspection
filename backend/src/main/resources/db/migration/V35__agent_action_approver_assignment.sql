ALTER TABLE agent_actions ADD COLUMN assigned_approver_id VARCHAR(64);
ALTER TABLE agent_actions ADD COLUMN assigned_by_id VARCHAR(64);
ALTER TABLE agent_actions ADD COLUMN assigned_at TIMESTAMP NULL;

CREATE INDEX idx_agent_actions_assigned_approver ON agent_actions(assigned_approver_id);
