"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getActiveRules = getActiveRules;
exports.getAllRules = getAllRules;
exports.getRuleById = getRuleById;
exports.createRule = createRule;
exports.updateRule = updateRule;
exports.toggleRuleStatus = toggleRuleStatus;
exports.deleteRule = deleteRule;
exports.reorderRule = reorderRule;
exports.formatRulesMessage = formatRulesMessage;
const db_1 = require("../../db");
/**
 * Get all active rules ordered by rule number
 */
async function getActiveRules() {
    return (0, db_1.queryMany)(`SELECT * FROM lobby_rules 
     WHERE is_active = true 
     ORDER BY rule_number ASC`);
}
/**
 * Get all rules (including inactive)
 */
async function getAllRules() {
    return (0, db_1.queryMany)(`SELECT * FROM lobby_rules 
     ORDER BY rule_number ASC`);
}
/**
 * Get rule by ID
 */
async function getRuleById(id) {
    return (0, db_1.queryOne)("SELECT * FROM lobby_rules WHERE id = $1", [id]);
}
/**
 * Create a new rule
 */
async function createRule(ruleNumber, icon, title, description) {
    const rule = await (0, db_1.queryOne)(`INSERT INTO lobby_rules (rule_number, icon, title, description)
     VALUES ($1, $2, $3, $4)
     RETURNING *`, [ruleNumber, icon, title, description]);
    if (!rule) {
        throw new Error(`Failed to create rule #${ruleNumber}: "${title}". ` +
            `Database returned null. Check constraints or duplicate rule number.`);
    }
    return rule;
}
/**
 * Update a rule
 */
async function updateRule(id, icon, title, description) {
    const rule = await (0, db_1.queryOne)(`UPDATE lobby_rules 
     SET icon = $1, title = $2, description = $3, updated_at = NOW()
     WHERE id = $4
     RETURNING *`, [icon, title, description, id]);
    if (!rule) {
        throw new Error("Rule not found");
    }
    return rule;
}
/**
 * Toggle rule active status
 */
async function toggleRuleStatus(id) {
    const rule = await (0, db_1.queryOne)(`UPDATE lobby_rules 
     SET is_active = NOT is_active, updated_at = NOW()
     WHERE id = $1
     RETURNING *`, [id]);
    if (!rule) {
        throw new Error("Rule not found");
    }
    return rule;
}
/**
 * Delete a rule
 */
async function deleteRule(id) {
    const result = await (0, db_1.query)("DELETE FROM lobby_rules WHERE id = $1", [id]);
    return (result.rowCount || 0) > 0;
}
/**
 * Reorder rules
 */
async function reorderRule(id, newRuleNumber) {
    await (0, db_1.query)(`UPDATE lobby_rules 
     SET rule_number = $1, updated_at = NOW()
     WHERE id = $2`, [newRuleNumber, id]);
}
/**
 * Format rules for display
 */
function formatRulesMessage(rules) {
    if (rules.length === 0) {
        return "📜 <b>No rules configured yet.</b>\n\nUse /editrules to add rules.";
    }
    let message = "📜 <b>Lobby Rules</b>\n\n";
    for (const rule of rules) {
        message += `${rule.icon} <b>${rule.title}</b>\n${rule.description}\n\n`;
    }
    message += "<i>Violations may result in warnings, kicks, or bans.</i>";
    return message;
}
