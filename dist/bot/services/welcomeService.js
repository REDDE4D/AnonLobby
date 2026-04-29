"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getActiveWelcomeMessage = getActiveWelcomeMessage;
exports.getAllWelcomeMessages = getAllWelcomeMessages;
exports.updateWelcomeMessage = updateWelcomeMessage;
exports.createWelcomeMessage = createWelcomeMessage;
exports.toggleWelcomeMessageStatus = toggleWelcomeMessageStatus;
exports.formatWelcomeMessage = formatWelcomeMessage;
const db_1 = require("../../db");
/**
 * Get the active welcome message
 */
async function getActiveWelcomeMessage() {
    return (0, db_1.queryOne)(`SELECT * FROM welcome_message 
     WHERE is_active = true 
     LIMIT 1`);
}
/**
 * Get all welcome messages (including inactive)
 */
async function getAllWelcomeMessages() {
    return (0, db_1.queryMany)(`SELECT * FROM welcome_message 
     ORDER BY created_at DESC`);
}
/**
 * Update the welcome message
 */
async function updateWelcomeMessage(id, message) {
    const welcomeMessage = await (0, db_1.queryOne)(`UPDATE welcome_message 
     SET message = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING *`, [message, id]);
    if (!welcomeMessage) {
        throw new Error("Welcome message not found");
    }
    return welcomeMessage;
}
/**
 * Create a new welcome message
 */
async function createWelcomeMessage(message) {
    // First, deactivate all existing welcome messages
    await (0, db_1.query)("UPDATE welcome_message SET is_active = false");
    const welcomeMessage = await (0, db_1.queryOne)(`INSERT INTO welcome_message (message)
     VALUES ($1)
     RETURNING *`, [message]);
    if (!welcomeMessage) {
        throw new Error(`Failed to create welcome message (length=${message.length}). ` +
            `Database returned null. Check constraints.`);
    }
    return welcomeMessage;
}
/**
 * Toggle welcome message active status
 */
async function toggleWelcomeMessageStatus(id) {
    const welcomeMessage = await (0, db_1.queryOne)(`UPDATE welcome_message 
     SET is_active = NOT is_active, updated_at = NOW()
     WHERE id = $1
     RETURNING *`, [id]);
    if (!welcomeMessage) {
        throw new Error("Welcome message not found");
    }
    return welcomeMessage;
}
/**
 * Format welcome message for display
 */
function formatWelcomeMessage(welcomeMessage) {
    if (!welcomeMessage) {
        return "👋 <b>Welcome!</b>\n\nNo custom welcome message configured yet.\n\nUse /editwelcome to add a welcome message.";
    }
    return `👋 <b>Welcome Message</b>\n\n${welcomeMessage.message}`;
}
