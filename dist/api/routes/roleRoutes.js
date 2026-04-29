"use strict";
/**
 * Role Management Routes
 * CRUD operations for the custom roles system
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const roleService_1 = require("../../bot/services/roleService");
const database_1 = require("../../types/database");
const router = (0, express_1.Router)();
// All routes require authentication
router.use(authMiddleware_1.requireAuthOrApiKey);
/**
 * GET /api/roles
 * List all roles with user counts
 */
router.get("/", async (_req, res) => {
    try {
        const roles = await (0, roleService_1.getAllRoles)();
        const userCounts = await (0, roleService_1.getRoleUserCounts)();
        const result = roles.map((role) => ({
            ...role,
            userCount: userCounts[role.id] || 0,
        }));
        res.json({ roles: result });
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing roles", { error });
        res.status(500).json({ error: "Failed to list roles" });
    }
});
/**
 * GET /api/roles/permissions
 * List all permission flags with group metadata
 */
router.get("/permissions", async (_req, res) => {
    try {
        res.json({ permissionGroups: database_1.PERMISSION_GROUPS });
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing permissions", { error });
        res.status(500).json({ error: "Failed to list permissions" });
    }
});
/**
 * GET /api/roles/:id
 * Get a single role
 */
router.get("/:id", async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) {
            res.status(400).json({ error: "Invalid role ID" });
            return;
        }
        const role = await (0, roleService_1.getRoleById)(id);
        if (!role) {
            res.status(404).json({ error: "Role not found" });
            return;
        }
        const userCounts = await (0, roleService_1.getRoleUserCounts)();
        res.json({ ...role, userCount: userCounts[role.id] || 0 });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting role", { error });
        res.status(500).json({ error: "Failed to get role" });
    }
});
/**
 * POST /api/roles
 * Create a new custom role
 */
router.post("/", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { name, display_tag, hierarchy_level, relay_priority, color, emoji, permissions, protect_content_exempt, can_post_links, can_post_usernames, bypass_maintenance, bypass_content_restrictions, bypass_weekly_quota, bypass_initial_quota, } = req.body;
        if (!name || typeof name !== "string") {
            res.status(400).json({ error: "Role name is required" });
            return;
        }
        // Validate name format (lowercase, no spaces, alphanumeric + underscores)
        if (!/^[a-z][a-z0-9_]{1,49}$/.test(name)) {
            res.status(400).json({
                error: "Role name must be lowercase, start with a letter, and contain only letters, numbers, and underscores (2-50 chars)",
            });
            return;
        }
        // Check for duplicate name
        const existing = roleService_1.roleCache.getByName(name);
        if (existing) {
            res.status(409).json({ error: `Role '${name}' already exists` });
            return;
        }
        const role = await (0, roleService_1.createRole)({
            name,
            display_tag: display_tag ?? null,
            hierarchy_level: hierarchy_level ?? 0,
            relay_priority: relay_priority ?? 100,
            color: color ?? null,
            emoji: emoji ?? null,
            permissions: permissions ?? {},
            protect_content_exempt: protect_content_exempt ?? false,
            can_post_links: can_post_links ?? false,
            can_post_usernames: can_post_usernames ?? false,
            bypass_maintenance: bypass_maintenance ?? false,
            bypass_content_restrictions: bypass_content_restrictions ?? false,
            bypass_weekly_quota: bypass_weekly_quota ?? false,
            bypass_initial_quota: bypass_initial_quota ?? false,
            created_by: req.user?.id ?? null,
        });
        res.status(201).json(role);
    }
    catch (error) {
        logger_1.logger.error("[API] Error creating role", { error });
        res.status(500).json({ error: "Failed to create role" });
    }
});
/**
 * PUT /api/roles/:id
 * Update a role (system roles: permissions editable, name/is_system locked)
 */
router.put("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) {
            res.status(400).json({ error: "Invalid role ID" });
            return;
        }
        const existing = await (0, roleService_1.getRoleById)(id);
        if (!existing) {
            res.status(404).json({ error: "Role not found" });
            return;
        }
        // System role restrictions: cannot change name or is_system flag
        if (existing.is_system) {
            if (req.body.name && req.body.name !== existing.name) {
                res
                    .status(400)
                    .json({ error: "Cannot rename system roles" });
                return;
            }
        }
        // Validate name format if being changed
        if (req.body.name && !/^[a-z][a-z0-9_]{1,49}$/.test(req.body.name)) {
            res.status(400).json({
                error: "Role name must be lowercase, start with a letter, and contain only letters, numbers, and underscores (2-50 chars)",
            });
            return;
        }
        // Check for duplicate name if changing
        if (req.body.name && req.body.name !== existing.name) {
            const dup = roleService_1.roleCache.getByName(req.body.name);
            if (dup) {
                res.status(409).json({ error: `Role '${req.body.name}' already exists` });
                return;
            }
        }
        const role = await (0, roleService_1.updateRole)(id, req.body);
        res.json(role);
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating role", { error });
        res.status(500).json({ error: "Failed to update role" });
    }
});
/**
 * DELETE /api/roles/:id
 * Delete a custom role (fails for system roles; reassigns users to 'user' role)
 */
router.delete("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) {
            res.status(400).json({ error: "Invalid role ID" });
            return;
        }
        const existing = await (0, roleService_1.getRoleById)(id);
        if (!existing) {
            res.status(404).json({ error: "Role not found" });
            return;
        }
        if (existing.is_system) {
            res.status(400).json({ error: "Cannot delete system roles" });
            return;
        }
        await (0, roleService_1.deleteRole)(id);
        res.json({ success: true, message: `Role '${existing.name}' deleted. Users reassigned to 'user' role.` });
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting role", { error });
        res.status(500).json({ error: "Failed to delete role" });
    }
});
exports.default = router;
