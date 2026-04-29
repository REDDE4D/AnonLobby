"use strict";
/**
 * Link Detection and Filtering Module
 *
 * Handles detection of links/URLs in messages and permission checking
 * for posting links (mod/admin-only feature).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.containsLinks = containsLinks;
exports.canPostLinks = canPostLinks;
const roleService_1 = require("../../services/roleService");
/**
 * Detect if a message contains links/URLs
 * Checks common URL patterns including http(s), www, and common TLDs
 */
function containsLinks(text) {
    if (!text)
        return false;
    // Match common URL patterns
    const urlPattern = /(?:https?:\/\/|www\.|t\.me\/)[^\s]+|(?:[a-zA-Z0-9-]+\.)+(?:com|org|net|edu|gov|io|co|info|biz|me|tv|app|dev|xyz|link|site|online|store|tech|pro|blog|news|ly|gl|gg|cc|sh|ai|to|it|us|uk|ca|de|fr|ru|cn|jp|br|au|in|es|nl|pl|se|no|dk|fi|be|at|ch|cz|gr|pt|ie|nz|za|il|tr|ar|cl|mx|sg|hk|tw|th|my|id|ph|vn|pk|bd|eg|ng|ke|gh|ug|tz|zm|zw)(?:\/[^\s]*)?/gi;
    return urlPattern.test(text);
}
/**
 * Check if user has permission to post links
 * Uses the can_post_links flag from the user's role
 */
function canPostLinks(user) {
    return (0, roleService_1.getUserRole)(user)?.can_post_links ?? false;
}
